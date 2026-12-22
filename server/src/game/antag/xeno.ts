// Xenomorphs (mob/living/carbon/alien): carbons with alien organs and bodyparts. A larva grows by gaining plasma
// and over time, then evolves into a hunter, sentinel or drone; a drone becomes the praetorian and the praetorian the
// queen, who lays the eggs. They breathe plasma, heal and regrow plasma on weeds, burn easily, and talk on the
// hivemind (:a) through their hive nodes. They fight with claws (attack_alien and attack_larva below). The organs and
// powers are in xeno_organs.ts, the hive's structures and the facehugger in xeno_structures.ts.
import { stage } from "../events/stage";
import { addFingerprint } from "../forensics";
import type { ThrownThing } from "../../engine/movable";
import { world } from "../../engine/world";
import { initial } from "../../engine/typetree";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Mob, Stat, Intent, type ClickParams } from "../../engine/mob";
import { Item } from "../../engine/item";
import { create, registerType } from "../../engine/registry";
import { SmallSpriteAction } from "../small_sprite";
import { createSpell, addSpell } from "../spells/spell";
import { Trait } from "../../engine/traits";
import type { HudPacket } from "@vmstation/shared";
import { dirTo } from "@vmstation/shared";
import { Carbon, CuffBreak, Human, POCKET_STRIP_DELAY, adjustEarDamageOf, heldIndexName, stripLink } from "../mobs/human";
import { takeOverallDamage } from "../mobs/bodyparts";
import type { Overlay } from "@vmstation/shared";
import { Living, type AnimalAttackerLiving } from "../mobs/living";
import { MobLayer, overlayLayer } from "../mobs/mob_layers";
import { SimpleAnimal } from "../mobs/simple";
import { Silicon, Cyborg, AI } from "../mobs/silicon";
import { Organ, getOrgan, getOrganByType } from "../medical/organs";
import { getBodypart, ranZone } from "../mobs/bodyparts";
import { airOf } from "../atmos/air";
import { R_IDEAL_GAS_EQUATION, type GasMixture } from "../atmos/gas";
import { BREATH_VOLUME } from "../medical/internal_organs/lungs";
import { followLink } from "../mobs/observer";
import { registerEvent } from "../events/events";
import { priorityAnnounce, messageAdmins, messageAdminsHtml } from "../announce";
import { stationName } from "../station_name";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { AntagDatum, AntagTeam, allAntags, printPlayerList, registerAntag } from "./antag";
import type { Mind } from "../mind";
import { isStationLevel } from "../levels";
import { VentPump } from "../atmos/unary_devices";

import { log, LogCategory } from "../../log";
import { pick, pickNTake, prob, rand } from "../util";
import { hasGravity } from "../power/gravity";
import { SSticker } from "../ticker";
import {
  POWERS, addAbility, getPlasma, adjustPlasma, hivecheck, HiveNode, infectionStateFor, xenoAsk, type AlienPower,
} from "./xeno_organs";
import { getAlienType, Facehugger } from "./xeno_structures";

const BODYTEMP_NORMAL = 310.15;
const BODYTEMP_HEAT_DAMAGE_LIMIT = BODYTEMP_NORMAL + 50;
const BODYTEMP_HEAT_DIVISOR = 15;
const BODYTEMP_HEATING_MAX = 30;
const HEAT_DAMAGE_LEVEL_1 = 2, HEAT_DAMAGE_LEVEL_2 = 3, HEAT_DAMAGE_LEVEL_3 = 8;
const ALIEN_NAME_REGEX = /alien (larva|sentinel|drone|hunter|praetorian|queen)( \(\d+\))?/;

// ---- the antagonist (antagonists/xeno/xeno.dm) ----

/** /datum/team/xeno: every alien of the round, listed at its end */
export class XenoTeam extends AntagTeam {
  override type = "/datum/team/xeno";
  override name = "Aliens";
  override roundendReport(): string {
    return `<div class='panel redborder'><span class='header'>The ${e(this.name)} were:</span><br>${printPlayerList(this.members)}</div>`;
  }
}

/** /datum/antagonist/xeno: anyone whose mind is in an alien */
export class XenoAntag extends AntagDatum {
  override type = "/datum/antagonist/xeno";
  override name = "Xenomorph";
  override jobRank = SpecialRole.Alien;
  override preventRoundtypeConversion = false;
  private team: XenoTeam | null = null;
  override createTeam(team: AntagTeam | null): void {
    const other = allAntags.find((A): A is XenoAntag => A instanceof XenoAntag && !!A.owner && !!A.team);
    this.team = team instanceof XenoTeam ? team : other?.team ?? new XenoTeam();
  }
  override getTeam(): XenoTeam | null {
    return this.team;
  }
}

registerAntag(XenoAntag);

/** alien/mind_initialize() */
world.events.on("mindInitialize", (mob: Mob, mind: Mind) => {
  if (mob instanceof Alien && !mind.hasAntagDatum(XenoAntag)) mind.addAntagDatum(new XenoAntag());
});

// ---- /mob/living/carbon/alien ----

export class Alien extends Carbon {
  /** get_standard_pixel_y_offset(): not lowered lying down */
  override getStandardPixelYOffset(_lying = 0): number {
    return Number(initial(this.type, "pixelY") ?? 0);
  }
  /** getTrail(): green trails; the second of each pair is named without its underscore in the original, and so draws nothing */
  override getTrail(): string {
    return this.getBruteLoss() < 200 ? pick(["xltrails_1", "xltrails2"]) : pick(["xttrails_1", "xttrails2"]);
  }
  override type = "/mob/living/carbon/alien";
  /** What's in their claws, and the flames when they're alight */
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), ...this.heldOverlays(), ...this.fireOverlay()];
  }

  /** UnarmedAttack(): attack_alien() */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    attackAlien(A, this);
  }

  /** attack_slime(): 5-35 (10-40 from an adult) straight off the health */
  override attackSlime(M: Slime): boolean {
    if (!super.attackSlime(M)) return false;
    this.adjustBruteLoss(M.isAdult ? rand(10, 40) : rand(5, 35));
    log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} attacked ${this.userkey ?? "npc"}/${this.name}`);
    return true;
  }

  /** attack_animal(): the bite's damage, of its type, straight off the health */
  override attackAnimal(M: AnimalAttackerLiving): boolean {
    if (!super.attackAnimal(M)) return false;
    this.applyDamage(rand(M.meleeDamageLower, M.meleeDamageUpper), M.meleeDamageType);
    return true;
  }
  override spawnDust() {
    if (this.loc) world.spawn("/obj/effect/decal/remains/xeno", this.loc);
  }
  override dustAnimation() {
    world.spawn("/obj/effect/temp_visual/dust_animation", this.loc, { iconState: "dust-a" });
  }
  override spawnGibs(withBodyparts = false) {
    world.spawn(withBodyparts ? "/obj/effect/gibspawner/xeno" : "/obj/effect/gibspawner/xeno/bodypartless", this.getTurf(), { sourceMob: this });
  }
  override gibAnimation() {
    world.spawn("/obj/effect/temp_visual/gib_animation", this.loc, { iconState: "gibbed-a" });
  }
  hasFineManipulation = false;
  /** Never actually applied to movement in the original, but stuns still add to it */
  moveDelayAdd = 0;
  heatProtection = 0.5;
  leaping = false;
  override faction = ["alien"];
  override ventcrawler = 2;
  /** All xenos are girls */
  gender = "female";

  override initialize() {
    super.initialize();
    // SEE_MOBS
    this.sight |= 4;
    this.seeInDark = 4;
    for (const path of this.internalOrganPaths()) world.spawn<Organ>(path, null).insert(this, true);
    this.realName = this.name;
  }

  /** create_internal_organs(): the caste's organs, then everyone's */
  internalOrganPaths(): string[] {
    return ["/obj/item/organ/brain/alien", "/obj/item/organ/alien/hivenode", "/obj/item/organ/tongue/alien", "/obj/item/organ/eyes/night_vision/alien", "/obj/item/organ/liver/alien", "/obj/item/organ/ears"];
  }

  /** can_hold_items() */
  override canHoldItems() {
    return this.hasFineManipulation;
  }
  override isAdvancedToolUser() {
    return this.hasFineManipulation;
  }

  /** handle_environment(): weak to fire */
  override handleEnvironment(_seconds: number) {
    const env = airOf(this.getTurf());
    if (!env) return;
    const locTemp = env.temperature;
    if (!this.onFire) {
      if (locTemp > this.bodytemperature) {
        const thermalProtection = this.heatProtection;
        if (thermalProtection < 1) this.bodytemperature += (1 - thermalProtection) * ((locTemp - this.bodytemperature) / BODYTEMP_HEAT_DIVISOR);
      } else this.bodytemperature += (locTemp - this.bodytemperature) / BODYTEMP_HEAT_DIVISOR;
    }
    if (this.bodytemperature > BODYTEMP_HEAT_DAMAGE_LIMIT) {
      this.throwAlert("alien_fire", "/obj/screen/alert/alien_fire");
      if (this.bodytemperature >= 460) this.applyDamage(this.onFire ? HEAT_DAMAGE_LEVEL_3 : HEAT_DAMAGE_LEVEL_2, "burn");
      else if (this.bodytemperature >= 400) this.applyDamage(HEAT_DAMAGE_LEVEL_2, "burn");
      else if (this.bodytemperature >= 360) this.applyDamage(HEAT_DAMAGE_LEVEL_1, "burn");
    } else this.clearAlert("alien_fire");
  }

  /** check_breath(): aliens breathe in vacuum, and turn plasma into oxygen and their own plasma */
  alienCheckBreath(breath: GasMixture | null) {
    if (this.hasTrait(Trait.Godmode)) return;
    if (!breath || breath.totalMoles() === 0) return;
    const breathPressure = (breath.totalMoles() * R_IDEAL_GAS_EQUATION * breath.temperature) / BREATH_VOLUME;
    const toxinsPp = (breath.get("plasma") / breath.totalMoles()) * breathPressure;
    let toxinsUsed = 0;
    if (toxinsPp > 0.02) {
      adjustPlasma(this, breath.get("plasma") * 250);
      this.throwAlert("alien_tox", "/obj/screen/alert/alien_tox");
      toxinsUsed = breath.get("plasma");
    } else this.clearAlert("alien_tox");
    // Breathe in plasma and out oxygen
    breath.add("plasma", -toxinsUsed);
    breath.add("o2", toxinsUsed);
    breath.garbageCollect();
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed || this.stat === Stat.Dead) return;
    if (this.moveDelayAdd > 0) this.moveDelayAdd = Math.max(0, this.moveDelayAdd - rand(1, 2));
    // handle_fire(): burning heats them up
    if (this.onFire) this.bodytemperature += BODYTEMP_HEATING_MAX;
  }

  // Immune to toxins and stamina damage
  override adjustToxLoss(_amount: number, _forced = false) {
    return 0;
  }
  /** alien/update_stamina() */
  override updateStamina() {}
  override adjustStaminaLoss(_amount: number) {
    return 0;
  }
  override stun(ds: number, ignoreCanstun = false) {
    super.stun(ds, ignoreCanstun);
    this.moveDelayAdd = Math.min(this.moveDelayAdd + Math.floor(ds / 2), 10);
  }

  /** get_eye_protection(): cybernetic implants plus natural protection */
  override flashProtection() {
    return super.flashProtection() + 2;
  }
  /** get_ear_protection(): no ears */
  override getEarProtection() {
    return 2;
  }
  /** soundbang_act(): aliens shrug off loud bangs */
  override soundbangAct() {
    return 0;
  }
  /** acid_act(): aliens are immune to acid */
  override acidAct(): boolean {
    return false;
  }
  /** alien/ex_act(): devastation gibs it; a heavy blast burns and batters it, a light one batters it; both hurt its ears */
  override exAct(severity: number, target?: Atom) {
    super.exAct(severity, target);
    switch (severity) {
      case 1:
        this.gib();
        return;
      case 2:
        takeOverallDamage(this, 60, 60);
        adjustEarDamageOf(this, 30, 120);
        break;
      case 3:
        takeOverallDamage(this, 30, 0);
        if (prob(50)) this.unconscious(20);
        adjustEarDamageOf(this, 15, 60);
        break;
    }
  }

  /** alien_evolve(): into the new form, mind and all */
  alienEvolve(newXeno: Alien) {
    this.toChat("<span class='noticealien'>You begin to evolve!</span>");
    this.visibleMessage(`<span class='alertalien'>${e(this.name)} begins to twist and contort!</span>`);
    newXeno.dir = this.dir;
    if (!ALIEN_NAME_REGEX.test(this.name)) {
      newXeno.name = this.name;
      newXeno.realName = this.realName;
    }
    const p = this.client;
    if (p) p.setMob(newXeno);
    else newXeno.userkey = this.userkey;
    log(LogCategory.Game, `${this.userkey ?? "npc"} evolved from ${this.type} into ${newXeno.type}`);
    this.qdel();
  }

  /** findQueen(): the direction and distance to the queen, for the HUD */
  queenFinderState(): { state: string; dir: number } | null {
    const queen = getAlienType("/mob/living/carbon/alien/humanoid/royal/queen");
    if (!queen) return null;
    const Q = queen.getTurf(), A = this.getTurf();
    if (!Q || !A || Q.z !== A.z) return null;
    const dist = Math.max(Math.abs(Q.x - A.x), Math.abs(Q.y - A.y));
    const state = dist >= 21 ? "finder_far" : dist >= 8 ? "finder_med" : dist >= 2 ? "finder_near" : "finder_center";
    return { state, dir: dirTo(A.x, A.y, Q.x, Q.y) };
  }

  override statTabs() {
    const tabs = super.statTabs();
    let status = tabs.find((t) => t.name === "Status");
    if (!status) tabs.push((status = { name: "Status", lines: [] }));
    status.lines.push(["Intent", this.intent]);
    return tabs;
  }

  /** The original's alien HUD: hands, intents, health, plasma, and the queen sense */
  override hudData(): HudPacket {
    const slot = (s: "l_hand" | "r_hand", i: number) => {
      const it = this.held[i];
      return { slot: s, item: it ? it.hudItem() : undefined };
    };
    const screenObjs: NonNullable<HudPacket["screenObjs"]> = [];
    if (getOrganByType(this, "/obj/item/organ/alien/plasmavessel") && !this.isType("/mob/living/carbon/alien/larva")) {
      screenObjs.push({ id: "plasma", icon: "icons/mob/screen_gen", state: "power_display2", loc: "EAST,CENTER-2:15", name: "plasma stored", text: String(Math.floor(getPlasma(this))), textColor: "#ff00ff" });
    }
    if (!this.isType("/mob/living/carbon/alien/humanoid/royal/queen")) {
      screenObjs.push({ id: "queen_finder", icon: "icons/mob/screen_alien", state: "queen_finder", loc: "EAST,CENTER-3:15", name: "queen sense", desc: "Allows you to sense the general direction of your Queen." });
      const f = this.queenFinderState();
      if (f) screenObjs.push({ id: "queen_finder_eye", icon: "icons/mob/screen_alien", state: f.state, loc: "EAST,CENTER-3:15", name: "queen sense" });
    }
    if (this instanceof AlienHunter) screenObjs.push({ id: "leap", icon: "icons/mob/screen_alien", state: `leap_${this.leapOnClick ? "on" : "off"}`, loc: "CENTER+1:18,SOUTH:5", name: "toggle leap", clickable: true });
    return {
      kind: this.isType("/mob/living/carbon/alien/larva") ? "larva" : "alien",
      slots: this.isType("/mob/living/carbon/alien/larva") ? [] : [slot("l_hand", 0), slot("r_hand", 1)],
      activeHand: this.activeHand === 0 ? "l" : "r",
      ...this.handSlotOverlays(),
      intent: this.intent,
      health: this.alienHealthHud(),
      pulling: !!this.pulling,
      zone: this.zoneSelected,
      throwMode: this.throwMode,
      alerts: this.thrownAlerts(),
      screenObjs,
      actions: this.actionButtons(),
    };
  }
  /** healths/alien: icons/mob/screen_alien health0-6 */
  alienHealthHud(): { state: string; value: number } {
    if (this.stat === Stat.Dead) return { state: "health7", value: 0 };
    const pct = (this.health / this.maxHealth) * 100;
    const n = pct >= 100 ? 0 : pct > 75 ? 1 : pct > 50 ? 2 : pct > 25 ? 3 : pct > 0 ? 4 : this.health > -this.maxHealth ? 5 : 6;
    return { state: `health${n}`, value: Math.max(0, pct) };
  }
  override useAction(id: string) {
    if (id === "leap" && this instanceof AlienHunter) return this.toggleLeap();
    super.useAction(id);
  }

  /** attack_hand(): what a human's empty hand does to an alien */
  override attackHand(user: Mob): boolean {
    const r = { handled: false };
    world.events.emit("alienAttackedByHand", this, user, r);
    return r.handled || super.attackHand(user);
  }
}

// ---- humanoids ----

/** alt_icon: the pounce's own sprites */
const LEAP_ICON = "icons/mob/alienleap";

export class AlienHumanoid extends Alien {
  /** do_attack_animation(): claws, unless it's shown as something else */
  override doAttackAnimation(target: Atom, item: Item | null = null, visualEffectIcon: string | null = "claw") {
    super.doAttackAnimation(target, item, visualEffectIcon);
  }
  /** get_standard_pixel_x_offset(): pouncing, a tile to the left */
  override getStandardPixelXOffset(lying = 0): number {
    return this.leaping ? -32 : super.getStandardPixelXOffset(lying);
  }
  /** get_standard_pixel_y_offset(): pouncing, a tile lower */
  override getStandardPixelYOffset(lying = 0): number {
    return this.leaping ? -32 : super.getStandardPixelYOffset(lying);
  }
  /** show_inv(): the hands, the pouches and the cuffs */
  protected override stripPanelHtml(_user: Mob): string {
    const empty = "<font color=grey>Empty</font>";
    let dat = `<HR><span class='big bold'>${e(this.name)}</span><HR>`;
    for (let i = 1; i <= this.held.length; i++) {
      dat += `<BR><B>${heldIndexName(i)}:</B>${stripLink("item", { slot: "hands", hand_index: i }, this.stripName(this.held[i - 1], empty))}`;
    }
    dat += `<BR>${stripLink("pouches", {}, "Empty Pouches")}`;
    if (this.handcuffed) dat += `<BR>${stripLink("item", { slot: "handcuffed" }, "Handcuffed")}`;
    if (this.legcuffed) dat += `<BR>${stripLink("item", { slot: "legcuffed" }, "Legcuffed")}`;
    return dat + `<BR><BR>${stripLink("mach_close", {}, "Close")}`;
  }
  /** Topic(): emptying the pouches takes half as long as a pocket */
  override async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (action === "pouches" && user instanceof Living && user.canUseTopic(this, true, true)) {
      this.visibleMessage(`<span class='danger'>${e(user.name)} tries to empty ${e(this.name)}'s pouches.</span>`, `<span class='userdanger'>${e(user.name)} tries to empty your pouches.</span>`);
      if (await user.doMob(this, POCKET_STRIP_DELAY * 0.5)) {
        for (const slot of ["r_store", "l_store"]) {
          const I = this.getSlot(slot);
          if (I) this.dropItemToGround(I);
        }
      }
    }
    return super.uiAct(user, action, params);
  }

  /** cuff_resist(): an alien hisses and breaks them at once */
  override cuffResist(I: Item, _cuffBreak: CuffBreak = CuffBreak.None): Promise<boolean> {
    this.playSound("sound/voice/hiss5.ogg", 40, true, 1);
    return super.cuffResist(I, CuffBreak.Instant);
  }

  /** resist_grab(): any grip is broken at once */
  override resistGrab(_movingResist = false): boolean {
    const puller = this.pulledBy as Living;
    if (puller.grabState) this.visibleMessage(`<span class='danger'>${e(this.name)} breaks free of ${e(puller.name)}'s grip!</span>`, `<span class='danger'>You break free of ${e(puller.name)}'s grip!</span>`);
    puller.stopPulling();
    return false;
  }

  /** attack_hulk(): fifteen brute, and anything smaller than large is knocked back two steps */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    super.attackHulk(user, true);
    this.adjustBruteLoss(15);
    let hitverb = "punches";
    if (this.mobSize < 3) {
      const away = () => {
        const U = user.getTurf();
        const T = this.getTurf();
        if (U && T) this.step(dirTo(U.x, U.y, T.x, T.y));
      };
      away();
      this.addTimer(away, 1);
      hitverb = "slams";
    }
    this.playSound("punch", 25, true, -1);
    this.visibleMessage(`<span class='danger'>${e(user.name)} ${hitverb} ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} ${hitverb} you!</span>`);
    return true;
  }
  override type = "/mob/living/carbon/alien/humanoid";
  deathsound: string | null = null;
  caste = "";
  altIcon = LEAP_ICON;
  leapOnClick = false;
  pounceCooldown = 0;
  pounceCooldownTime = 30;
  sneaking = false;
  drooling = false;
  override restrained() {
    return !!this.handcuffed;
  }
  /** get_permeability_protection() */
  override getPermeabilityProtection() {
    return 0.8;
  }
  override alienEvolve(newXeno: Alien) {
    this.dropAllHeld();
    super.alienEvolve(newXeno);
  }
  /** check_breath(): hissing as they breathe, unless sneaking */
  override alienCheckBreath(breath: GasMixture | null) {
    if (breath && breath.totalMoles() > 0 && !this.sneaking) this.getTurf()?.playSound(pick(["sound/voice/lowHiss2.ogg", "sound/voice/lowHiss3.ogg", "sound/voice/lowHiss4.ogg"]), 50, false, -5);
    super.alienCheckBreath(breath);
  }
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    super.death(gibbed);
    this.updateIcon();
  }
  /** update_icons() */
  override updateIconState() {
    const asleep = this.isSleeping();
    if (this.stat === Stat.Dead) this.iconState = this.getFireLoss() > 125 ? `alien${this.caste}_husked` : `alien${this.caste}_dead`;
    else if ((this.stat === Stat.Unconscious && !asleep) || this.stat === Stat.SoftCrit || this.isParalyzed()) this.iconState = `alien${this.caste}_unconscious`;
    else if (this.leapOnClick) this.iconState = `alien${this.caste}_pounce`;
    else if (this.lying) this.iconState = `alien${this.caste}_sleep`;
    else this.iconState = `alien${this.caste}`;
    // The leap is drawn on a canvas of its own (alt_icon), three tiles across
    if (this.leaping !== (this.altIcon !== LEAP_ICON)) [this.icon, this.altIcon] = [this.altIcon, this.icon];
    if (this.leaping) this.iconState = `alien${this.caste}_leap`;
    this.pixelX = this.getStandardPixelXOffset(this.lying);
    this.pixelY = this.getStandardPixelYOffset(this.lying);
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    const large = this.mobSize >= 3;
    if (this.stat !== Stat.Dead && !this.lying && this.drooling) o.push({ icon: this.icon, state: large ? `alienspit_${this.caste}` : "alienspit", layer: 5 });
    if (this.handcuffed) o.push({ icon: large ? "icons/mob/alienqueen" : "icons/mob/alien", state: large ? `aliencuff_${this.caste}` : "aliencuff", layer: overlayLayer(MobLayer.Handcuff) });
    return o;
  }
  /** humanoid/update_transform(): lying any other way looks silly */
  override updateTransform() {
    if (this.lying) this.lying = 90;
    super.updateTransform();
    this.updateIcon();
  }
}

export class AlienDrone extends AlienHumanoid {
  override type = "/mob/living/carbon/alien/humanoid/drone";
  override caste = "d";
  override initialize() {
    super.initialize();
    addAbility(this, evolvePower("Evolve to Praetorian", "Praetorian", 500, "alien_evolve_drone", (user) => evolveDrone(user)));
  }
  override internalOrganPaths() {
    return ["/obj/item/organ/alien/plasmavessel/large", "/obj/item/organ/alien/resinspinner", "/obj/item/organ/alien/acid", ...super.internalOrganPaths()];
  }
}

const MAX_ALIEN_LEAP_DIST = 7;
export class AlienHunter extends AlienHumanoid {
  override type = "/mob/living/carbon/alien/humanoid/hunter";
  override caste = "h";
  override internalOrganPaths() {
    return ["/obj/item/organ/alien/plasmavessel/small", ...super.internalOrganPaths()];
  }
  toggleLeap(message = true) {
    this.leapOnClick = !this.leapOnClick;
    this.updateIcon();
    this.updateHud();
    if (message) this.toChat(`<span class='noticealien'>You will now ${this.leapOnClick ? "leap at" : "slash at"} enemies!</span>`);
  }
  /** ClickOn(): with leaping on, any click is a pounce */
  override clickOn(A: Atom, params: ClickParams) {
    this.faceAtom(A);
    if (this.leapOnClick) this.leapAt(A);
    else super.clickOn(A, params);
  }
  leapAt(A: Atom) {
    if (this.lying || !this.canMove() || this.leaping) return;
    if (this.pounceCooldown > world.time) return void this.toChat("<span class='alertalien'>You are too fatigued to pounce right now!</span>");
    const here = this.getTurf(), there = A.getTurf();
    if (!here || !there || !hasGravityHere(here) || !hasGravityHere(there)) return void this.toChat("<span class='alertalien'>It is unsafe to leap without gravity!</span>");
    this.leaping = true;
    this.traits.add(Trait.Lavaproof, "leap");
    this.updateIcon();
    this.throwAt(there, MAX_ALIEN_LEAP_DIST, 1, this);
  }
  leapEnd() {
    this.leaping = false;
    this.traits.delete(Trait.Lavaproof, "leap");
    this.updateIcon();
    this.updateMobility();
  }
  /** throw_impact(): a pounce on someone, or a smash into something solid; the leap ends wherever it lands */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (!this.leaping) return super.throwImpact(hit, TT);
    this.pounceCooldown = world.time + this.pounceCooldownTime;
    if (hit instanceof Living) {
      let blocked = false;
      if (hit instanceof Human && hit.checkShields(this, 0, `the ${e(this.name)}`, "thrown")) blocked = true;
      if (!blocked) {
        hit.visibleMessage(`<span class='danger'>${e(this.name)} pounces on ${e(hit.name)}!</span>`, `<span class='userdanger'>${e(this.name)} pounces on you!</span>`);
        hit.paralyze(100);
        this.addTimer(() => {
          const T = hit.getTurf();
          if (T && !this.destroyed) this.step(dirTo(this.x, this.y, T.x, T.y));
        }, 2);
      } else this.paralyze(40);
      this.toggleLeap(false);
    } else if (hit.density && !hit.canPass(this, hit.getTurf()!, this.getTurf())) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} smashes into ${e(hit.name)}!</span>`, `<span class='alertalien'>${e(this.name)} smashes into ${e(hit.name)}!</span>`);
      this.paralyze(40);
    }
    if (this.leaping) this.leapEnd();
    return false;
  }
}
const hasGravityHere = (T: Turf) => hasGravity(T);

export class AlienSentinel extends AlienHumanoid {
  override type = "/mob/living/carbon/alien/humanoid/sentinel";
  override caste = "s";
  override initialize() {
    super.initialize();
    addAbility(this, POWERS.sneak());
  }
  override internalOrganPaths() {
    return ["/obj/item/organ/alien/plasmavessel", "/obj/item/organ/alien/acid", "/obj/item/organ/alien/neurotoxin", ...super.internalOrganPaths()];
  }
}

/** Praetorian and queen: big, slow to push around, too fat for vents */
export class AlienRoyal extends AlienHumanoid {
  override type = "/mob/living/carbon/alien/humanoid/royal";
  override ventcrawler = 0;
  altInhandsFile = "icons/mob/alienqueen";
  /** update_inv_hands(): royals have bigger sprites, so what they hold is drawn from their own file */
  protected override heldOverlays(): Overlay[] {
    const layer = overlayLayer(MobLayer.Hands);
    return this.held.flatMap((I, i) => (I ? [{ icon: this.altInhandsFile, state: `${I.itemState || I.iconState}${this.caste}_${i % 2 ? "r" : "l"}`, layer }] : []));
  }
  override initialize() {
    super.initialize();
    this.mobSize = 3;
    this.layer = 4.1;
    this.pixelX = -16;
    // The queen's and the praetorian's Tail Sweep
    addSpell(this, createSpell("/obj/effect/proc_holder/spell/aoe_turf/repulse/xeno"));
  }
  /** can_inject(): nothing gets through that hide */
  override canInject() {
    return false;
  }
}

export class AlienPraetorian extends AlienRoyal {
  override type = "/mob/living/carbon/alien/humanoid/royal/praetorian";
  override caste = "p";
  override initialize() {
    super.initialize();
    this.realName = this.name;
    addAbility(this, evolvePower("Evolve", "Produce an internal egg sac capable of spawning children. Only one queen can exist at a time.", 500, "alien_evolve_praetorian", (user) => evolvePraetorian(user)));
  }
  override internalOrganPaths() {
    return ["/obj/item/organ/alien/plasmavessel/large", "/obj/item/organ/alien/resinspinner", "/obj/item/organ/alien/acid", "/obj/item/organ/alien/neurotoxin", ...super.internalOrganPaths()];
  }
}

export class AlienQueen extends AlienRoyal {
  override type = "/mob/living/carbon/alien/humanoid/royal/queen";
  override caste = "q";
  override initialize() {
    // There should only be one queen
    for (const Q of world.mobs) {
      if (!(Q instanceof AlienQueen) || Q === this || Q.stat === Stat.Dead) continue;
      if (Q.client) {
        this.name = `alien princess (${rand(1, 999)})`;
        break;
      }
    }
    super.initialize();
    this.realName = this.name;
    addAbility(this, evolvePower("Create Royal Parasite", "Produce a royal parasite to grant one of your children the honor of being your Praetorian.", 500, "alien_queen_promote", (user) => promote(user)));
    create<SmallSpriteAction>("/datum/action/small_sprite/queen").grant(this);
  }
  override internalOrganPaths() {
    return ["/obj/item/organ/alien/plasmavessel/large/queen", "/obj/item/organ/alien/resinspinner", "/obj/item/organ/alien/acid", "/obj/item/organ/alien/neurotoxin", "/obj/item/organ/alien/eggsac", ...super.internalOrganPaths()];
  }
  override queenFinderState() {
    return null;
  }
  /** death(): every alien pays the price for letting her die */
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    for (const C of world.mobs) {
      if (C === this || !(C instanceof Carbon) || C.stat === Stat.Dead) continue;
      const node = getOrganByType(C, "/obj/item/organ/alien/hivenode");
      if (node instanceof HiveNode) node.queenDeath();
    }
    super.death(gibbed);
  }
}

// ---- the larva (larva.dm, powers.dm) ----

export class Larva extends Alien {
  override getArmIgnore() {
    return true;
  }
  /** show_inv(): nothing to show */
  override showInv(_user: Mob) {}
  override async stripPanelUnequip(_what: Item, _who: Mob, _slot: string, _hand: number | null): Promise<void> {
    this.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
  }
  override async stripPanelEquip(_who: Mob, _slot: string, _hand: number | null): Promise<void> {
    this.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
  }
  /** do_attack_animation(): teeth, unless it's shown as something else */
  override doAttackAnimation(target: Atom, item: Item | null = null, visualEffectIcon: string | null = "bite") {
    super.doAttackAnimation(target, item, visualEffectIcon);
  }
  /** UnarmedAttack(): attack_larva() */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    attackLarva(A, this);
  }
  override dustAnimation() {
    world.spawn("/obj/effect/temp_visual/dust_animation", this.loc, { iconState: "dust-l" });
  }
  override spawnGibs(withBodyparts = false) {
    world.spawn(withBodyparts ? "/obj/effect/gibspawner/larva" : "/obj/effect/gibspawner/larva/bodypartless", this.getTurf(), { sourceMob: this });
  }
  override gibAnimation() {
    world.spawn("/obj/effect/temp_visual/gib_animation", this.loc, { iconState: "gibbed-l" });
  }
  /** attack_hulk(): a few brute, and a forced flight away from the hulk */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    super.attackHulk(user, true);
    this.adjustBruteLoss(5 + 1 + Math.floor(Math.random() * 9));
    // forced_movement towards get_step_away(user, src, 30), one step a tick
    const U = user.getTurf();
    const T = this.getTurf();
    const target = U && T ? U.getStep(dirTo(T.x, T.y, U.x, U.y)) : null;
    if (target) {
      const tryMove = () => {
        const here = this.getTurf();
        if (this.destroyed || !here || here === target || here.z !== target.z) return;
        if (this.step(dirTo(here.x, here.y, target.x, target.y))) this.addTimer(tryMove, 1);
      };
      tryMove();
    }
    return true;
  }
  override type = "/mob/living/carbon/alien/larva";
  amountGrown = 0;
  maxGrown = 100;
  timeOfBirth = world.time;
  override initialize() {
    super.initialize();
    this.mobSize = 1;
    this.density = false;
    addAbility(this, hidePower());
    addAbility(this, evolvePower("Evolve", "Evolve into a higher alien caste.", 0, "alien_evolve_larva", (user) => larvaEvolve(user)));
  }
  override internalOrganPaths() {
    return ["/obj/item/organ/alien/plasmavessel/small/tiny", ...super.internalOrganPaths()];
  }
  override restrained() {
    return false;
  }
  override hasHands() {
    return false;
  }
  override startPulling(_target: unknown) {
    return false;
  }
  override statTabs() {
    const tabs = super.statTabs();
    const status = tabs.find((t) => t.name === "Status");
    status?.lines.push(["Progress", `${this.amountGrown}/${this.maxGrown}`]);
    return tabs;
  }
  /** Life(): grow */
  override life(seconds: number) {
    if (this.notransform) return;
    super.life(seconds);
    if (this.destroyed || this.stat === Stat.Dead || (this as Larva & { stasisFrom?: unknown }).stasisFrom) return;
    if (this.amountGrown < this.maxGrown) {
      this.amountGrown++;
      this.updateIcon();
    }
  }
  /** update_stat(): dies at -maxHealth or without a brain */
  override updateStat() {
    if (this.hasTrait(Trait.Godmode)) return;
    if (this.stat !== Stat.Dead && (this.health <= -this.maxHealth || !getOrgan(this, "brain"))) return void this.death();
    super.updateStat();
  }
  override updateIconState() {
    const state = this.amountGrown > 80 ? 2 : this.amountGrown > 50 ? 1 : 0;
    if (this.stat === Stat.Dead) this.iconState = `larva${state}_dead`;
    else if (this.handcuffed || this.legcuffed) this.iconState = `larva${state}_cuff`;
    else if (this.lying) this.iconState = `larva${state}_sleep`;
    else if (this.stunnedUntil > world.time) this.iconState = `larva${state}_stun`;
    else this.iconState = `larva${state}`;
  }
  override rotateOnLying = false;
  override updateTransform() {
    super.updateTransform();
    this.updateIcon();
  }
}

// ---- the caste powers ----

function evolvePower(name: string, desc: string, cost: number, icon: string, fire: (u: Carbon) => boolean | Promise<boolean>): AlienPower {
  return { id: icon, name, desc, plasmaCost: cost, checkTurf: false, icon, fire };
}
function hidePower(): AlienPower {
  return { id: "hide", name: "Hide", desc: "Allows aliens to hide beneath tables or certain items. Toggled on or off.", plasmaCost: 0, checkTurf: false, icon: "alien_hide",
    fire(user) {
      if (user.stat !== Stat.Conscious) return false;
      // ABOVE_NORMAL_TURF_LAYER
      if (user.layer !== 2.01) {
        user.layer = 2.01;
        user.visibleMessage(`<span class='name'>${e(user.name)} scurries to the ground!</span>`, "<span class='noticealien'>You are now hiding.</span>");
      } else {
        user.layer = 4;
        user.visibleMessage(`${e(user.name)} slowly peeks up from the ground...`, "<span class='noticealien'>You stop hiding.</span>");
      }
      return true;
    } };
}

function evolveDrone(user: Carbon): boolean {
  const node = getOrganByType(user, "/obj/item/organ/alien/hivenode") as HiveNode | null;
  if (!node) return void user.toChat("<span class='danger'>Without the hivemind, you can't possibly hold the responsibility of leadership!</span>"), false;
  if (node.recentQueenDeath) return void user.toChat("<span class='danger'>Your thoughts are still too scattered to take up the position of leadership.</span>"), false;
  if (!user.loc?.isTurf()) return void user.toChat("<span class='warning'>You can't evolve here!</span>"), false;
  if (!getAlienType("/mob/living/carbon/alien/humanoid/royal")) {
    (user as Alien).alienEvolve(world.spawn<Alien>("/mob/living/carbon/alien/humanoid/royal/praetorian", user.loc));
    return true;
  }
  user.toChat("<span class='notice'>We already have a living royal!</span>");
  return false;
}
function evolvePraetorian(user: Carbon): boolean {
  const node = getOrganByType(user, "/obj/item/organ/alien/hivenode") as HiveNode | null;
  if (!node) return void user.toChat("<span class='danger'>Without the hivemind, you would be unfit to rule as queen!</span>"), false;
  if (node.recentQueenDeath) return void user.toChat("<span class='danger'>You are still too burdened with guilt to evolve into a queen.</span>"), false;
  if (!getAlienType("/mob/living/carbon/alien/humanoid/royal/queen")) {
    (user as Alien).alienEvolve(world.spawn<Alien>("/mob/living/carbon/alien/humanoid/royal/queen", user.loc));
    return true;
  }
  user.toChat("<span class='notice'>We already have an alive queen.</span>");
  return false;
}
/** promote: a royal parasite in the active hand, or discarding one already held */
function promote(user: Carbon): boolean {
  if (getAlienType("/mob/living/carbon/alien/humanoid/royal/praetorian")) return void user.toChat("<span class='noticealien'>You already have a Praetorian!</span>"), false;
  const held = user.contents.find((c) => c.isType("/obj/item/queenpromote"));
  if (held) {
    user.toChat(`<span class='noticealien'>You discard ${e(held.name)}.</span>`);
    held.qdel();
    return false;
  }
  const prom = world.spawn<Item>("/obj/item/queenpromote", user.loc);
  if (!user.putInHand(prom, user.activeHand)) {
    prom.qdel();
    user.toChat("<span class='warning'>You must empty your hands before preparing the parasite.</span>");
    return false;
  }
  user.toChat("<span class='noticealien'>Use the royal parasite on one of your children to promote her to Praetorian!</span>");
  return false;
}
async function larvaEvolve(user: Carbon): Promise<boolean> {
  if (!(user instanceof Larva)) return false;
  const L = user;
  if (L.handcuffed || L.legcuffed) return void L.toChat("<span class='warning'>You cannot evolve when you are cuffed!</span>"), false;
  if (L.amountGrown < L.maxGrown) return void L.toChat("<span class='warning'>You are not fully grown!</span>"), false;
  L.toChat("<span class='name'>You are growing into a beautiful alien! It is time to choose a caste.</span>");
  L.toChat("<span class='info'>There are three to choose from:</span>");
  L.toChat("<span class='name'>Hunters</span> <span class='info'>are the most agile caste, tasked with hunting for hosts. They are faster than a human and can even pounce, but are not much tougher than a drone.</span>");
  L.toChat("<span class='name'>Sentinels</span> <span class='info'>are tasked with protecting the hive. With their ranged spit, invisibility, and high health, they make formidable guardians and acceptable secondhand hunters.</span>");
  L.toChat("<span class='name'>Drones</span> <span class='info'>are the weakest and slowest of the castes, but can grow into a praetorian and then queen if no queen exists, and are vital to maintaining a hive with their resin secretion abilities.</span>");
  const caste = await xenoAsk.askChoice(L, "Please choose which alien caste you shall belong to.", ["Hunter", "Sentinel", "Drone"]);
  // Something happened while choosing
  if (L.incapacitated() || L.destroyed) return false;
  const path = caste === "Hunter" ? "/mob/living/carbon/alien/humanoid/hunter" : caste === "Sentinel" ? "/mob/living/carbon/alien/humanoid/sentinel" : caste === "Drone" ? "/mob/living/carbon/alien/humanoid/drone" : null;
  if (!path) return false;
  L.alienEvolve(world.spawn<Alien>(path, L.loc));
  return false;
}

// ---- attack_alien and attack_larva ----

/** /mob/living/attack_alien(): help caresses, grab grabs; harm and disarm go on to the target's own handling */
function livingAttackAlien(L: Living, M: Alien): boolean {
  switch (M.intent) {
    case Intent.Help:
      L.visibleMessage(`<span class='notice'>${e(M.name)} caresses ${e(L.name)} with its scythe-like arm.</span>`, `<span class='notice'>${e(M.name)} caresses you with its scythe-like arm.</span>`);
      return false;
    case Intent.Grab:
      void L.grabbedBy(M);
      return false;
    case Intent.Harm:
      if (M.hasTrait(Trait.Pacifism)) {
        M.toChat("<span class='warning'>You don't want to hurt anyone!</span>");
        return false;
      }
      M.doAttackAnimation(L);
      return true;
    case Intent.Disarm:
      M.doAttackAnimation(L, null, "disarm");
      return true;
  }
  return false;
}

/** attack_alien() on a simple animal */
function simpleAttackAlien(A: SimpleAnimal, M: Alien) {
  if (!livingAttackAlien(A, M)) return;
  if (M.intent === Intent.Disarm) {
    A.playSound("sound/weapons/pierce.ogg", 25, true, -1);
    const verb = (A as SimpleAnimal & { responseDisarm?: string }).responseDisarm ?? "shoves";
    A.visibleMessage(`<span class='danger'>${e(M.name)} ${verb} ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} ${verb} you!</span>`);
  } else {
    const damage = rand(15, 30);
    A.visibleMessage(`<span class='danger'>${e(M.name)} slashes at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} slashes at you!</span>`);
    A.playSound("sound/weapons/slice.ogg", 25, true, -1);
    A.attackThresholdCheck(damage);
  }
  // slime/attack_alien(): harm or disarm, it's been attacked and disciplined
  if (A.isType("/mob/living/simple_animal/slime")) {
    const S = A as Slime;
    S.attacked += 10;
    S.disciplineSlime(M);
  }
}

/** attack_alien(): what an alien's claws do to each kind of thing */
export function attackAlien(A: Atom, M: Alien) {
  if (A instanceof Alien) return alienAttackAlien(A, M);
  if (A instanceof Human) {
    if (A.checkShields(M, 0, "the M.name", "melee")) {
      A.visibleMessage(`<span class='danger'>${e(M.name)} attempts to touch ${e(A.name)}!</span>`, `<span class='danger'>${e(M.name)} attempts to touch you!</span>`);
      return;
    }
    if (!livingAttackAlien(A, M)) return;
    if (M.intent === Intent.Harm) {
      if (A.slots.w_uniform) addFingerprint(A.slots.w_uniform, M);
      const damage = prob(90) ? 20 : 0;
      if (!damage) {
        A.playSound("sound/weapons/slashmiss.ogg", 50, true, -1);
        A.visibleMessage(`<span class='danger'>${e(M.name)} lunges at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} lunges at you!</span>`);
        return;
      }
      let zone = ranZone(M.zoneSelected);
      if (!getBodypart(A, zone)) zone = "chest";
      const armorBlock = A.runArmorCheck(zone, "melee", "", "", 10);
      A.playSound("sound/weapons/slice.ogg", 25, true, -1);
      A.visibleMessage(`<span class='danger'>${e(M.name)} slashes at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} slashes at you!</span>`);
      log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} slashed ${A.userkey ?? "npc"}/${A.name}`);
      // Dismemberment successful
      if (!A.dismemberingStrike(M, M.zoneSelected)) return;
      A.applyDamage(damage, "brute", zone, armorBlock);
    } else if (M.intent === Intent.Disarm) {
      // Always drop the item in hand; with no item, get tackled instead
      const I = A.getActiveHeld();
      if (I && A.dropItem(I)) {
        A.playSound("sound/weapons/slash.ogg", 25, true, -1);
        A.visibleMessage(`<span class='danger'>${e(M.name)} disarms ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} disarms you!</span>`);
      } else {
        A.playSound("sound/weapons/pierce.ogg", 25, true, -1);
        A.paralyze(100);
        log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} tackled ${A.userkey ?? "npc"}/${A.name}`);
        A.visibleMessage(`<span class='danger'>${e(M.name)} tackles ${e(A.name)} down!</span>`, `<span class='userdanger'>${e(M.name)} tackles you down!</span>`);
      }
    }
    return;
  }
  if (A instanceof Carbon && A.isType("/mob/living/carbon/monkey")) {
    if (!livingAttackAlien(A, M)) return;
    if (M.intent === Intent.Harm) {
      if (prob(95) && A.health > 0) {
        A.playSound("sound/weapons/slice.ogg", 25, true, -1);
        let damage = rand(15, 30);
        if (damage >= 25) {
          damage = rand(20, 40);
          if ((A.unconsciousUntil - world.time) < 300) A.unconscious(rand(200, 300));
          A.visibleMessage(`<span class='danger'>${e(M.name)} wounds ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} wounds you!</span>`);
        } else A.visibleMessage(`<span class='danger'>${e(M.name)} slashes ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} slashes you!</span>`);
        let zone = ranZone(M.zoneSelected);
        if (!getBodypart(A, zone)) zone = "chest";
        if (!A.dismemberingStrike(M, zone)) return;
        A.applyDamage(damage, "brute", zone);
      } else {
        A.playSound("sound/weapons/slashmiss.ogg", 25, true, -1);
        A.visibleMessage(`<span class='danger'>${e(M.name)}'s lunge misses ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)}'s lunge misses you!</span>`);
      }
    }
    if (M.intent === Intent.Disarm) {
      A.playSound("sound/weapons/pierce.ogg", 25, true, -1);
      if (prob(95)) {
        A.paralyze(20);
        A.visibleMessage(`<span class='danger'>${e(M.name)} tackles ${e(A.name)} down!</span>`, `<span class='userdanger'>${e(M.name)} tackles you down!</span>`);
      } else {
        const I = A.getActiveHeld();
        if (I && A.dropItem(I)) A.visibleMessage(`<span class='danger'>${e(M.name)} disarms ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} disarms you!</span>`);
      }
    }
    return;
  }
  if (A instanceof SimpleAnimal) {
    simpleAttackAlien(A, M);
    // The secbot's attack_alien() override: the alien becomes its target
    A.afterAttackAlien(M);
    return;
  }
  if (A instanceof Cyborg && M.intent === Intent.Disarm) {
    if (!A.lying) {
      M.doAttackAnimation(A, null, "disarm");
      const I = A.getActiveHeld();
      if (I) {
        A.uneqActive();
        A.visibleMessage(`<span class='danger'>${e(M.name)} disarmed ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} has disabled ${e(A.name)}'s active module!</span>`);
      } else {
        A.stun(40);
        A.step(dirTo(M.x, M.y, A.x, A.y));
        A.visibleMessage(`<span class='danger'>${e(M.name)} has forced back ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} has forced back ${e(A.name)}!</span>`);
      }
      A.playSound("sound/weapons/pierce.ogg", 50, true, -1);
    }
    return;
  }
  if (A instanceof Silicon) {
    if (A instanceof AI && SSticker.phase !== "playing") return void M.toChat("You cannot attack people before the game has started.");
    if (!livingAttackAlien(A, M)) return;
    if (prob(90)) {
      A.playSound("sound/weapons/slash.ogg", 25, true, -1);
      A.visibleMessage(`<span class='danger'>${e(M.name)} slashes at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} slashes at you!</span>`);
      if (prob(8)) A.flashAct(1, false, true);
      A.adjustBruteLoss(20);
    } else {
      A.playSound("sound/weapons/slashmiss.ogg", 25, true, -1);
      A.visibleMessage(`<span class='danger'>${e(M.name)}'s swipe misses ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)}'s swipe misses you!</span>`);
    }
    return;
  }
  if (A instanceof Living) return void livingAttackAlien(A, M);
  // Objects
  if (A instanceof Facehugger) return void A.attackHand(M);
  if (A.isType("/obj/structure/alien/egg")) return void (A as Atom & { attackHand(u: Mob): boolean }).attackHand(M);
  if (A.isType("/obj/structure/bed/nest") && M.intent !== Intent.Harm) return void (A as Atom & { attackHand(u: Mob): boolean }).attackHand(M);
  if (A instanceof Item) {
    // No fine manipulation: an item stuck in their pockets falls out
    if (!M.hasFineManipulation) {
      if (A.loc === M) M.dropItem(A);
      M.toChat("<span class='warning'>Your claws aren't capable of such fine manipulation!</span>");
      return;
    }
    return;
  }
  // attack_alien() of their own: airlocks, firelocks and grilles
  if (A.isType("/obj/machinery/door/airlock") || A.isType("/obj/machinery/door/firedoor") || A.isType("/obj/structure/grille")) return void A.attackAlien(M);
  if (A.isType("/obj/machinery/atmospherics/components/unary/vent_pump") || A.isType("/obj/machinery/atmospherics/components/unary/vent_scrubber")) return void clawVent(A as VentLike, M);
  if (A.isType("/obj/mecha")) {
    A.playSound("sound/weapons/slash.ogg", 100, true);
    (A as Atom & { takeDamage(n: number, t: "brute", f: "melee", s: boolean): number }).takeDamage(15, "brute", "melee", false);
    return;
  }
  if (A.isType("/turf/closed/mineral")) return void digRock(A as Turf, M);
  // /obj/attack_alien(): attack_generic(user, 60, BRUTE, "melee", 0)
  if (A.isType("/obj")) {
    const dealt = (A as Atom & { takeDamage(n: number, t: "brute", f: "melee", s: boolean): number }).takeDamage(60, "brute", "melee", false);
    if (dealt) A.playSound("sound/weapons/slash.ogg", 100, true);
  }
}

type VentLike = Atom & { welded: boolean; updateIcon(): void };
async function clawVent(V: VentLike, user: Alien) {
  if (!V.welded || !(await user.doAfter(20, V))) return;
  user.visibleMessage(`${e(user.name)} furiously claws at ${e(V.name)}!`, "You manage to clear away the stuff blocking the vent");
  V.welded = false;
  V.updateIcon();
  V.playSound("sound/weapons/bladeslice.ogg", 100, true);
}
async function digRock(T: Turf, user: Alien) {
  user.toChat("<span class='notice'>You start digging into the rock...</span>");
  T.playSound("sound/effects/break_stone.ogg", 50, true);
  if (await user.doAfter(40, T)) {
    user.toChat("<span class='notice'>You tunnel into the rock.</span>");
    (T as Turf & { getsDrilled?(u: Mob): void }).getsDrilled?.(user);
  }
}

/** /mob/living/carbon/alien/attack_alien(): aliens nuzzle, grab or nibble each other */
function alienAttackAlien(T: Alien, M: Alien) {
  if (T.loc?.isTurf() && T.getTurf()?.area.isType("/area/start")) return void M.toChat("No attacking people at spawn, you jackass.");
  switch (M.intent) {
    case Intent.Help:
      T.setResting(false, true);
      for (const k of ["stunnedUntil", "knockdownUntil", "immobilizedUntil", "paralyzedUntil", "unconsciousUntil"] as const) T[k] = Math.max(0, T[k] - 6000);
      T.sleepingUntil = Math.max(0, T.sleepingUntil - 100);
      T.updateMobility();
      T.visibleMessage(`<span class='notice'>${e(M.name)} nuzzles ${e(T.name)} trying to wake ${pronounThem(T)} up!</span>`);
      return;
    case Intent.Grab:
      void T.grabbedBy(M);
      return;
    default:
      if (T.health > 0) {
        M.doAttackAnimation(T, null, "bite");
        T.playSound("sound/weapons/bite.ogg", 50, true, -1);
        T.visibleMessage(`<span class='danger'>${e(M.name)} bites ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} bites you!</span>`);
        T.adjustBruteLoss(1);
        log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} bit ${T.userkey ?? "npc"}/${T.name}`);
      } else M.toChat(`<span class='warning'>${e(T.name)} is too injured for that.</span>`);
  }
}
const pronounThem = (_A: Atom) => "her";

/** attack_larva(): a larva bites, and grows from biting people */
export function attackLarva(A: Atom, L: Larva) {
  if (A instanceof Alien) return alienAttackAlien(A, L);
  if (!(A instanceof Living)) return;
  if (A instanceof Silicon) return A.attackLarva(L);
  // /mob/living/attack_larva()
  let bit = false;
  if (L.intent === Intent.Help) A.visibleMessage(`<span class='notice'>${e(L.name)} rubs its head against ${e(A.name)}.</span>`, `<span class='notice'>${e(L.name)} rubs its head against you.</span>`);
  else if (L.hasTrait(Trait.Pacifism)) L.toChat("<span class='warning'>You don't want to hurt anyone!</span>");
  else {
    L.doAttackAnimation(A);
    bit = prob(90);
    if (bit) {
      log(LogCategory.Attack, `${L.userkey ?? "npc"}/${L.name} bit ${A.userkey ?? "npc"}/${A.name}`);
      A.visibleMessage(`<span class='danger'>${e(L.name)} bites ${e(A.name)}!</span>`, `<span class='userdanger'>${e(L.name)} bites you!</span>`);
      A.playSound("sound/weapons/bite.ogg", 50, true, -1);
    } else A.visibleMessage(`<span class='danger'>${e(L.name)}'s bite misses ${e(A.name)}!</span>`, `<span class='userdanger'>${e(L.name)}'s bite misses you!</span>`);
  }
  if (!bit) return;
  if (A instanceof Human) {
    const damage = rand(1, 3);
    if (A.checkShields(L, damage, `the ${e(L.name)}`, "melee")) return;
    if (A.stat !== Stat.Dead) {
      L.amountGrown = Math.min(L.amountGrown + damage, L.maxGrown);
      let zone = ranZone(L.zoneSelected);
      if (!getBodypart(A, zone)) zone = "chest";
      A.applyDamage(damage, "brute", zone, A.runArmorCheck(zone, "melee"));
    }
  } else if (A instanceof SimpleAnimal) {
    if (A.stat !== Stat.Dead) {
      const damage = rand(5, 10);
      if (A.attackThresholdCheck(damage)) {
        L.amountGrown = Math.min(L.amountGrown + damage, L.maxGrown);
        // slime/attack_larva(): a successful bite
        if (A.isType("/mob/living/simple_animal/slime")) (A as Slime).attacked += 10;
      }
    }
  } else if (A instanceof Carbon && A.isType("/mob/living/carbon/monkey")) {
    const damage = rand(1, 3);
    if (A.stat !== Stat.Dead) {
      L.amountGrown = Math.min(L.amountGrown + damage, L.maxGrown);
      A.applyDamage(damage, "brute", ranZone(L.zoneSelected));
    }
  }
}

// When a human attacks an alien with an empty hand (alien/attack_hand, humanoid/attack_hand, larva/attack_hand)
world.events.on("alienAttackedByHand", (T: Alien, M: Living, result: { handled: boolean }) => {
  if (!(M instanceof Human)) return;
  result.handled = true;
  if (M.intent === Intent.Help) return void T.helpShakeAct(M);
  if (M.intent === Intent.Grab) return void T.grabbedBy(M);
  M.doAttackAnimation(T, null, M.intent === Intent.Harm ? "punch" : "disarm");
  if (T instanceof Larva) {
    const damage = rand(1, 9);
    if (prob(90)) {
      T.playSound("punch", 25, true, -1);
      T.visibleMessage(`<span class='danger'>${e(M.name)} kicks ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} kicks you!</span>`);
      if (T.stat !== Stat.Dead && damage > 4.9) T.unconscious(rand(100, 200));
      T.applyDamage(damage, "brute", ranZone(M.zoneSelected));
    } else {
      T.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
      T.visibleMessage(`<span class='danger'>${e(M.name)}'s kick misses ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)}'s kick misses you!</span>`);
    }
    return;
  }
  if (M.intent === Intent.Harm) {
    const damage = rand(1, 9);
    if (prob(90)) {
      T.playSound("punch", 25, true, -1);
      T.visibleMessage(`<span class='danger'>${e(M.name)} punches ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} punches you!</span>`);
      // Regular humans have a very small chance of knocking an alien down
      if (T.stat !== Stat.Dead && (damage > 9 || prob(5))) {
        T.unconscious(40);
        T.visibleMessage(`<span class='danger'>${e(M.name)} knocks ${e(T.name)} down!</span>`, `<span class='userdanger'>${e(M.name)} knocks you down!</span>`);
      }
      T.applyDamage(damage, "brute", ranZone(M.zoneSelected));
      log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} punched ${T.userkey ?? "npc"}/${T.name}`);
    } else {
      T.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
      T.visibleMessage(`<span class='danger'>${e(M.name)}'s punch misses ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)}'s punch misses you!</span>`);
    }
  } else if (M.intent === Intent.Disarm) {
    if (T.lying) {
      if (prob(5)) {
        T.unconscious(40);
        T.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
        T.visibleMessage(`<span class='danger'>${e(M.name)} pushed ${e(T.name)} down!</span>`, `<span class='userdanger'>${e(M.name)} pushed you down!</span>`);
      } else if (prob(50)) {
        const I = T.getActiveHeld();
        if (I) T.dropItem(I);
        T.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
        T.visibleMessage(`<span class='danger'>${e(M.name)} disarms ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} disarms you!</span>`);
      } else {
        T.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
        T.visibleMessage(`<span class='danger'>${e(M.name)} fails to disarm ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} fails to disarm you!</span>`);
      }
    }
  }
});

// ---- the hivemind (say.dm, saymode xeno) ----

/** alien_talk(): to everyone with a working hive node, and the dead */
export function alienTalk(user: Living, message: string, shownName = user.realName) {
  log(LogCategory.Say, `${user.userkey ?? "npc"}/${user.name} (hivemind): ${message}`);
  message = message.trim();
  if (!message) return;
  if (user instanceof AlienQueen) shownName = `<FONT size = 3>${e(user.name)}</FONT>`;
  else shownName = e(shownName);
  const rendered = `<i><span class='alien'>Hivemind, <span class='name'>${shownName}</span> <span class='message'>hisses, "${e(message)}"</span></span></i>`;
  for (const S of world.mobs) {
    if (!S.client) continue;
    if (!S.stat && hivecheck(S)) S.toChat(rendered);
    if (S.isType("/mob/dead")) S.toChat(`${followLink(user)} ${rendered}`);
  }
}
world.events.on("hivemindSay", (m: Mob, text: string, result: { handled: boolean }, channel?: string) => {
  if (channel && channel !== "alien") return;
  if (!(m instanceof Living)) return;
  // The xeno saymode is always taken, even without a hive node to speak through
  if (!(m instanceof Carbon) || !getOrganByType(m, "/obj/item/organ/alien/hivenode")) return;
  result.handled = true;
  if (hivecheck(m)) alienTalk(m, text);
});

// The infection icons aliens see over hosts (AddInfectionImages)
import { extraHudOverlays } from "../huds";
import type { Slime } from "../mobs/slime";
extraHudOverlays.push((viewer, target) => {
  const state = infectionStateFor(viewer, target);
  return state ? { icon: "icons/mob/alien", state, layer: 40.4 } : null;
});

// ---- the infestation event (events/alien_infestation.dm) ----

/** A living alien with a player behind it (an alien in GLOB.player_list that isn't dead) */
const livingAliens = () => [...world.mobs].some((A) => A instanceof Alien && A.client && A.stat !== Stat.Dead);

class AlienInfestation extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/alien_infestation";
  override announceWhen = 400;
  override minimumRequired = 1;
  override roleName = "alien larva";
  override fakeable = true;
  /** 50% chance of being incremented by one */
  spawncount = 1;

  override setup() {
    this.announceWhen = rand(this.announceWhen, this.announceWhen + 50);
    if (prob(50)) this.spawncount++;
  }

  override announce(fake: boolean) {
    if (livingAliens() || fake) priorityAnnounce(`Unidentified lifesigns detected coming aboard ${stationName()}. Secure any exterior access, including ducting and ventilation.`, "Lifesign Alert", "sound/ai/aliens");
  }

  protected override async spawnRole(): Promise<SpawnStatus> {
    const vents: VentPump[] = [];
    for (const tempVent of world.instancesOf(VentPump)) {
      if (tempVent.destroyed || !(stage()?.has(tempVent) ?? isStationLevel(tempVent.z)) || tempVent.welded) continue;
      const tempVentParent = tempVent.parents[0];
      // No parent vent
      if (!tempVentParent) continue;
      // Stops aliens getting stuck in small networks, like security's and virology's
      if (tempVentParent.otherAtmosmch.size > (stage()?.floors() ? 5 : 20)) vents.push(tempVent);
    }
    if (!vents.length) {
      messageAdmins("An event attempted to spawn an alien but no suitable vents were found. Shutting down.");
      return SpawnStatus.MapError;
    }
    const candidates = await this.getCandidates(SpecialRole.Alien, SpecialRole.Alien);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    while (this.spawncount > 0 && vents.length && candidates.length) {
      const vent = pickNTake(vents)!;
      const C = pickNTake(candidates)!;
      const newXeno = world.spawn<Larva>("/mob/living/carbon/alien/larva", vent.loc);
      C.setMob(newXeno);
      this.spawncount--;
      messageAdminsHtml(`${e(C.userkey)} has been made into an alien by an event.`);
      log(LogCategory.Game, `${C.userkey} was spawned as an alien by an event.`);
      this.spawnedMobs.push(newXeno);
    }
    return SpawnStatus.Successful;
  }
}

registerEvent({ id: "alien_infestation", name: "Alien Infestation", path: "/datum/round_event_control/alien_infestation", fallbackWeight: 5, minPlayers: 10, event: AlienInfestation,
  // canSpawnEvent(): never while a living alien has a player
  canSpawn: () => !livingAliens() });

registerType("/mob/living/carbon/alien", Alien);
registerType("/mob/living/carbon/alien/humanoid", AlienHumanoid);
registerType("/mob/living/carbon/alien/humanoid/drone", AlienDrone);
registerType("/mob/living/carbon/alien/humanoid/hunter", AlienHunter);
registerType("/mob/living/carbon/alien/humanoid/sentinel", AlienSentinel);
registerType("/mob/living/carbon/alien/humanoid/royal", AlienRoyal);
registerType("/mob/living/carbon/alien/humanoid/royal/praetorian", AlienPraetorian);
registerType("/mob/living/carbon/alien/humanoid/royal/queen", AlienQueen);
registerType("/mob/living/carbon/alien/larva", Larva);
