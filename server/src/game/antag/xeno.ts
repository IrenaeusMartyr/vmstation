// Xenomorphs (mob/living/carbon/alien): carbons with alien organs and bodyparts. A larva grows by gaining plasma
// and over time, then evolves into a hunter, sentinel or drone; a drone becomes the praetorian and the praetorian the
// queen, who lays the eggs. They breathe plasma, heal and regrow plasma on weeds, burn easily, and talk on the
// hivemind (:a) through their hive nodes. They fight with claws (attack_alien and attack_larva below). The organs and
// powers are in xeno_organs.ts, the hive's structures and the facehugger in xeno_structures.ts.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Mob, Stat, Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import type { HudPacket } from "@vmstation/shared";
import { dirTo, turnDir } from "@vmstation/shared";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SimpleAnimal } from "../mobs/simple";
import { Silicon, Cyborg, AI } from "../mobs/silicon";
import { Organ, getOrgan, getOrganByType, organs } from "../medical/organs";
import { getBodypart, ranZone } from "../mobs/bodyparts";
import { airOf } from "../atmos/air";
import { R_IDEAL_GAS_EQUATION, type GasMixture } from "../atmos/gas";
import { BREATH_VOLUME } from "../medical/internal_organs/lungs";
import { antiMagicCheck } from "../combat/anti_magic";
import { followLink } from "../mobs/observer";
import { registerEvent } from "../events/events";
import { priorityAnnounce, messageAdmins } from "../announce";
import { stationName } from "../station_name";
import { pollGhosts } from "../ghost_poll";
import { runTimedEvent } from "../events/round_event";
import type { ClickParams } from "../click";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, shuffle } from "../util";
import { hasGravity } from "../power/gravity";
import { SSticker } from "../ticker";
import {
  POWERS, addAbility, getPlasma, adjustPlasma, hivecheck, HiveNode, infectionStateFor, xenoAsk, type AlienPower,
} from "./xeno_organs";
import { getAlienType, Facehugger } from "./xeno_structures";

const BODYTEMP_NORMAL = 310.15;
const BODYTEMP_HEAT_DAMAGE_LIMIT = BODYTEMP_NORMAL + 50;
const BODYTEMP_HEAT_DIVISOR = 6;
const BODYTEMP_HEATING_MAX = 30;
const HEAT_DAMAGE_LEVEL_1 = 2, HEAT_DAMAGE_LEVEL_2 = 3, HEAT_DAMAGE_LEVEL_3 = 8;
const ALIEN_NAME_REGEX = /alien (larva|sentinel|drone|hunter|praetorian|queen)( \(\d+\))?/;

// ---- /mob/living/carbon/alien ----

export class Alien extends Carbon {
  override type = "/mob/living/carbon/alien";
  hasFineManipulation = false;
  /** Never actually applied to movement in the original, but stuns still add to it */
  moveDelayAdd = 0;
  heatProtection = 0.5;
  leaping = false;
  faction = ["alien"];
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

  /** IsAdvancedToolUser() and can_hold_items() */
  canHoldItems() {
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
  override adjustStaminaLoss(_amount: number) {
    return 0;
  }
  override stun(ds: number) {
    super.stun(ds);
    this.moveDelayAdd = Math.min(this.moveDelayAdd + Math.round(ds / 2), 10);
  }

  /** get_eye_protection() and get_ear_protection() */
  override flashProtection() {
    return super.flashProtection() + 2;
  }
  /** acid_act(): aliens are immune to acid */
  override acidAct(): boolean {
    return false;
  }
  override exAct(severity: number) {
    super.exAct(severity);
    if (severity === 1) return void this.gib();
    if (severity === 2) {
      this.adjustBruteLoss(60);
      this.adjustFireLoss(60);
    } else if (severity === 3) {
      this.adjustBruteLoss(30);
      if (prob(50)) this.unconscious(20);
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
    else newXeno.ckey = this.ckey;
    log(LogCategory.Game, `${this.ckey ?? "npc"} evolved from ${this.type} into ${newXeno.type}`);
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
      return { slot: s, item: it ? { id: it.id, name: it.name, icon: it.icon, state: it.iconState, overlays: it.overlays.length ? it.overlays : undefined } : undefined };
    };
    const screenObjs: NonNullable<HudPacket["screenObjs"]> = [];
    if (getOrganByType(this, "/obj/item/organ/alien/plasmavessel") && !this.isType("/mob/living/carbon/alien/larva")) {
      screenObjs.push({ id: "plasma", icon: "icons/mob/screen_gen", state: "power_display2", loc: "EAST,CENTER-2:15", name: "plasma stored", text: String(Math.round(getPlasma(this))), textColor: "#ff00ff" });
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

  /** ClickOn(): empty claws attack what is next to them (UnarmedAttack) */
  customClickOn(A: Atom, params: ClickParams): boolean {
    if (params.shift || params.ctrl || params.alt || params.button === "middle") return false;
    if (this.stat !== Stat.Conscious || !this.canClick()) return false;
    if (this.getActiveHeld()) return false;
    if (!this.adjacent(A) && !(A.loc === this)) return false;
    this.faceAtom(A);
    this.changeNextMove(8);
    if (this.isType("/mob/living/carbon/alien/larva")) attackLarva(A, this as unknown as Larva);
    else attackAlien(A, this);
    return true;
  }
}

// ---- humanoids ----

export class AlienHumanoid extends Alien {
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
  caste = "";
  altIcon = "icons/mob/alienleap";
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
    if (breath && breath.totalMoles() > 0 && !this.sneaking) this.getTurf()?.playSound(pick(["sound/voice/lowHiss2.ogg", "sound/voice/lowHiss3.ogg", "sound/voice/lowHiss4.ogg"]), 50, false);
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
    else if ((this.stat === Stat.Unconscious && !asleep) || this.stat === Stat.SoftCrit || this.paralyzedUntil > Date.now()) this.iconState = `alien${this.caste}_unconscious`;
    else if (this.leapOnClick) this.iconState = `alien${this.caste}_pounce`;
    else if (this.lying) this.iconState = `alien${this.caste}_sleep`;
    else this.iconState = `alien${this.caste}`;
    if (this.leaping) this.iconState = `alien${this.caste}_leap`;
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    const large = this.mobSize >= 3;
    if (this.stat !== Stat.Dead && !this.lying && this.drooling) o.push({ icon: this.icon, state: large ? `alienspit_${this.caste}` : "alienspit", layer: 5 });
    if (this.handcuffed) o.push({ icon: large ? "icons/mob/alienqueen" : "icons/mob/alien", state: large ? `aliencuff_${this.caste}` : "aliencuff", layer: 6 });
    return o;
  }
  /** Alien humanoids don't turn sideways when lying; they have sprites for it */
  override updateMobility() {
    super.updateMobility();
    this.turn = 0;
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
  override customClickOn(A: Atom, params: ClickParams): boolean {
    if (params.shift || params.ctrl || params.alt || params.button === "middle") return false;
    this.faceAtom(A);
    if (this.leapOnClick) {
      this.leapAt(A);
      return true;
    }
    return super.customClickOn(A, params);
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
  /** The leap ends wherever it lands */
  landed() {
    if (!this.leaping) return;
    this.leapEnd();
  }
  leapEnd() {
    this.leaping = false;
    this.traits.delete(Trait.Lavaproof, "leap");
    this.updateIcon();
    this.updateMobility();
  }
  /** throw_impact(): a pounce on someone, or a smash into something solid */
  throwImpact(hit: Atom) {
    if (!this.leaping) return;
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
    } else if (hit.density) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} smashes into ${e(hit.name)}!</span>`, `<span class='alertalien'>${e(this.name)} smashes into ${e(hit.name)}!</span>`);
      this.paralyze(40);
    }
    if (this.leaping) this.leapEnd();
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
  override initialize() {
    super.initialize();
    this.mobSize = 3;
    this.layer = 4.1;
    this.pixelX = -16;
    addAbility(this, tailSweepPower());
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
    this.addAction({ id: "small_sprite", name: "Toggle Giant Sprite", icon: "icons/mob/actions/actions_xeno", state: "smallqueen", use: () => this.toChat("<span class='notice'>Your view of yourself shifts.</span>") });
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
  timeOfBirth = Date.now();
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
    else if (this.stunnedUntil > Date.now()) this.iconState = `larva${state}_stun`;
    else this.iconState = `larva${state}`;
  }
  override updateMobility() {
    super.updateMobility();
    this.turn = 0;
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
/** spell/aoe_turf/repulse/xeno: a sweep of the tail throws everything back */
function tailSweepPower(): AlienPower {
  let readyAt = 0;
  return { id: "tailsweep", name: "Tail Sweep", desc: "Throw back attackers with a sweep of your tail.", plasmaCost: 0, checkTurf: false, icon: "tailsweep",
    fire(user) {
      if (world.time < readyAt) {
        user.toChat("<span class='notice'>Tail Sweep is still recharging.</span>");
        return false;
      }
      readyAt = world.time + 150;
      user.getTurf()?.playSound("sound/voice/hiss5.ogg", 80, true);
      user.getTurf()?.playSound("sound/magic/tail_swing.ogg", 50, true);
      for (let i = 0; i < 6; i++) user.addTimer(() => (user.dir = turnDir(user.dir, 90)), i);
      const here = user.getTurf();
      if (!here) return true;
      for (const AM of [...world.inRange(user, 2)]) {
        if (AM === user || AM.isTurf() || AM.isType("/area") || (AM as Atom & { anchored?: boolean }).anchored) continue;
        if (AM instanceof Mob && antiMagicCheck(AM, true, false)) continue;
        const dist = Math.max(Math.abs(AM.x - here.x), Math.abs(AM.y - here.y));
        if (dist === 0) {
          if (AM instanceof Living) {
            AM.paralyze(100);
            AM.adjustBruteLoss(5);
            AM.toChat(`<span class='userdanger'>You're slammed into the floor by ${e(user.name)}!</span>`);
          }
          continue;
        }
        world.spawn("/obj/effect/temp_visual/dir_setting/tailsweep", AM.getTurf(), { dir: dirTo(here.x, here.y, AM.x, AM.y) });
        if (AM instanceof Living) {
          AM.paralyze(60);
          AM.toChat(`<span class='userdanger'>You're thrown back by ${e(user.name)}!</span>`);
        }
        const range = Math.max(3, Math.min(5, 5 - Math.max(0, Math.min(dist - 2, dist))));
        const dx = Math.sign(AM.x - here.x), dy = Math.sign(AM.y - here.y);
        const dest = world.turfAt(AM.x + dx * 255, AM.y + dy * 255, AM.z) ?? edgeTurf(AM, dx, dy);
        if (dest) (AM as Atom & { throwAt?(t: Turf, r: number, s: number, th: Atom): void }).throwAt?.(dest, range, 1, user);
      }
      return true;
    } };
}
/** get_edge_target_turf(): the edge of the map in that direction */
function edgeTurf(A: Atom, dx: number, dy: number): Turf | null {
  const lvl = world.level(A.z);
  if (!lvl) return null;
  const x = dx > 0 ? lvl.width : dx < 0 ? 1 : A.x;
  const y = dy > 0 ? lvl.height : dy < 0 ? 1 : A.y;
  return world.turfAt(x, y, A.z);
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

/** dismembering_strike(): an alien takes off the most damaged limb that can't take more */
function dismemberingStrike(C: Carbon, attacker: Mob, zone: string): string | null {
  let affecting = attacker.client ? getBodypart(C, ranZone(zone)) : null;
  if (!attacker.client) {
    for (const B of shuffle([...C.bodyparts])) {
      if (B.bodyZone === "head" || B.bodyZone === "chest") continue;
      if (!affecting || affecting.getDamage() / affecting.maxDamage < B.getDamage() / B.maxDamage) affecting = B;
    }
  }
  if (affecting) {
    if (affecting.getDamage() >= affecting.maxDamage) {
      affecting.dismember();
      return null;
    }
    return affecting.bodyZone;
  }
  return zone;
}

/** /mob/living/attack_alien(): help caresses, grab grabs; harm and disarm go on to the target's own handling */
function livingAttackAlien(L: Living, M: Alien): boolean {
  switch (M.intent) {
    case Intent.Help:
      L.visibleMessage(`<span class='notice'>${e(M.name)} caresses ${e(L.name)} with its scythe-like arm.</span>`, `<span class='notice'>${e(M.name)} caresses you with its scythe-like arm.</span>`);
      return false;
    case Intent.Grab:
      M.startPulling(L);
      return false;
    case Intent.Harm:
      if (M.hasTrait("pacifism" as Trait)) {
        M.toChat("<span class='warning'>You don't want to hurt anyone!</span>");
        return false;
      }
      return true;
    case Intent.Disarm:
      return true;
  }
  return false;
}

/** attack_alien() on a simple animal */
function simpleAttackAlien(A: SimpleAnimal, M: Alien) {
  if (!livingAttackAlien(A, M)) return;
  if (M.intent === Intent.Disarm) {
    A.playSound("sound/weapons/pierce.ogg", 25, true);
    const verb = (A as SimpleAnimal & { responseDisarm?: string }).responseDisarm ?? "shoves";
    A.visibleMessage(`<span class='danger'>${e(M.name)} ${verb} ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} ${verb} you!</span>`);
  } else {
    const damage = rand(15, 30);
    A.visibleMessage(`<span class='danger'>${e(M.name)} slashes at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} slashes at you!</span>`);
    A.playSound("sound/weapons/slice.ogg", 25, true);
    attackThresholdCheck(A, damage);
    if (A.isType("/mob/living/simple_animal/slime")) {
      const S = A as SimpleAnimal & { attacked?: number; discipline?(by: Mob): void };
      S.attacked = (S.attacked ?? 0) + 10;
      S.discipline?.(M);
    }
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
      const damage = prob(90) ? 20 : 0;
      if (!damage) {
        A.playSound("sound/weapons/slashmiss.ogg", 50, true);
        A.visibleMessage(`<span class='danger'>${e(M.name)} lunges at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} lunges at you!</span>`);
        return;
      }
      let zone = ranZone(M.zoneSelected);
      if (!getBodypart(A, zone)) zone = "chest";
      const armorBlock = A.getArmor(zone, "melee");
      A.playSound("sound/weapons/slice.ogg", 25, true);
      A.visibleMessage(`<span class='danger'>${e(M.name)} slashes at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} slashes at you!</span>`);
      log(LogCategory.Attack, `${M.ckey ?? "npc"}/${M.name} slashed ${A.ckey ?? "npc"}/${A.name}`);
      // Dismemberment successful
      if (!dismemberingStrike(A, M, M.zoneSelected)) return;
      A.applyDamage(damage, "brute", zone, armorBlock);
    } else if (M.intent === Intent.Disarm) {
      // Always drop the item in hand; with no item, get tackled instead
      const I = A.getActiveHeld();
      if (I && A.dropItem(I)) {
        A.playSound("sound/weapons/slash.ogg", 25, true);
        A.visibleMessage(`<span class='danger'>${e(M.name)} disarms ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} disarms you!</span>`);
      } else {
        A.playSound("sound/weapons/pierce.ogg", 25, true);
        A.paralyze(100);
        log(LogCategory.Attack, `${M.ckey ?? "npc"}/${M.name} tackled ${A.ckey ?? "npc"}/${A.name}`);
        A.visibleMessage(`<span class='danger'>${e(M.name)} tackles ${e(A.name)} down!</span>`, `<span class='userdanger'>${e(M.name)} tackles you down!</span>`);
      }
    }
    return;
  }
  if (A instanceof Carbon && A.isType("/mob/living/carbon/monkey")) {
    if (!livingAttackAlien(A, M)) return;
    if (M.intent === Intent.Harm) {
      if (prob(95) && A.health > 0) {
        A.playSound("sound/weapons/slice.ogg", 25, true);
        let damage = rand(15, 30);
        if (damage >= 25) {
          damage = rand(20, 40);
          if ((A.unconsciousUntil - Date.now()) / 100 < 300) A.unconscious(rand(200, 300));
          A.visibleMessage(`<span class='danger'>${e(M.name)} wounds ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} wounds you!</span>`);
        } else A.visibleMessage(`<span class='danger'>${e(M.name)} slashes ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} slashes you!</span>`);
        let zone = ranZone(M.zoneSelected);
        if (!getBodypart(A, zone)) zone = "chest";
        if (!dismemberingStrike(A, M, zone)) return;
        A.applyDamage(damage, "brute", zone);
      } else {
        A.playSound("sound/weapons/slashmiss.ogg", 25, true);
        A.visibleMessage(`<span class='danger'>${e(M.name)}'s lunge misses ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)}'s lunge misses you!</span>`);
      }
    }
    if (M.intent === Intent.Disarm) {
      A.playSound("sound/weapons/pierce.ogg", 25, true);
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
      const I = A.getActiveHeld();
      if (I) {
        (A as Cyborg & { uneqActive?(): void }).uneqActive?.();
        A.visibleMessage(`<span class='danger'>${e(M.name)} disarmed ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} has disabled ${e(A.name)}'s active module!</span>`);
      } else {
        A.stun(40);
        A.step(dirTo(M.x, M.y, A.x, A.y));
        A.visibleMessage(`<span class='danger'>${e(M.name)} has forced back ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} has forced back ${e(A.name)}!</span>`);
      }
      A.playSound("sound/weapons/pierce.ogg", 50, true);
    }
    return;
  }
  if (A instanceof Silicon) {
    if (A instanceof AI && SSticker.phase !== "playing") return void M.toChat("You cannot attack people before the game has started.");
    if (!livingAttackAlien(A, M)) return;
    if (prob(90)) {
      A.playSound("sound/weapons/slash.ogg", 25, true);
      A.visibleMessage(`<span class='danger'>${e(M.name)} slashes at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(M.name)} slashes at you!</span>`);
      if (prob(8)) A.flash(1, 10);
      A.adjustBruteLoss(20);
    } else {
      A.playSound("sound/weapons/slashmiss.ogg", 25, true);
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
  if (A.isType("/obj/machinery/door/airlock")) return void pryAirlock(A as AirlockLike, M);
  if (A.isType("/obj/machinery/door/firedoor")) {
    const F = A as Atom & { welded?: boolean; open(): unknown };
    if (F.welded) return void M.toChat(`<span class='warning'>${e(A.name)} refuses to budge!</span>`);
    F.open();
    return;
  }
  if (A.isType("/obj/structure/grille")) {
    M.changeNextMove(8);
    M.visibleMessage(`<span class='warning'>${e(M.name)} mangles ${e(A.name)}.</span>`);
    const G = A as Atom & { shock?(u: Living, chance: number): boolean; takeDamage(n: number, t: "brute", f: "melee", s: boolean): number };
    if (!G.shock?.(M, 70)) G.takeDamage(20, "brute", "melee", true);
    return;
  }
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

type AirlockLike = Atom & { density: boolean; locked: boolean; welded: boolean; isElectrified(): boolean; shock(u: Living, chance: number): boolean; hasPower(): boolean; open(forced?: boolean | number): boolean };
async function pryAirlock(D: AirlockLike, user: Alien) {
  if (D.isElectrified()) {
    // Mmm, fried xeno!
    D.shock(user, 100);
    return;
  }
  if (!D.density) return;
  if (D.locked || D.welded) return void user.toChat(`<span class='warning'>${e(D.name)} refuses to budge!</span>`);
  user.visibleMessage(`<span class='warning'>${e(user.name)} begins prying open ${e(D.name)}.</span>`, `<span class='noticealien'>You begin digging your claws into ${e(D.name)} with all your might!</span>`);
  let timeToOpen = 5;
  if (D.hasPower()) {
    // Powered airlocks take longer to open, and are loud
    timeToOpen = 50;
    D.playSound("sound/machines/airlock_alien_prying.ogg", 100, true);
  }
  if (await user.doAfter(timeToOpen, D)) {
    if (D.density && !D.open(2)) user.toChat(`<span class='warning'>Despite your efforts, ${e(D.name)} managed to resist your attempts to open it!</span>`);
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
      T.sleepingUntil = Math.max(0, T.sleepingUntil - 10000);
      T.updateMobility();
      T.visibleMessage(`<span class='notice'>${e(M.name)} nuzzles ${e(T.name)} trying to wake ${pronounThem(T)} up!</span>`);
      return;
    case Intent.Grab:
      M.startPulling(T);
      return;
    default:
      if (T.health > 0) {
        T.playSound("sound/weapons/bite.ogg", 50, true);
        T.visibleMessage(`<span class='danger'>${e(M.name)} bites ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} bites you!</span>`);
        T.adjustBruteLoss(1);
        log(LogCategory.Attack, `${M.ckey ?? "npc"}/${M.name} bit ${T.ckey ?? "npc"}/${T.name}`);
      } else M.toChat(`<span class='warning'>${e(T.name)} is too injured for that.</span>`);
  }
}
const pronounThem = (_A: Atom) => "her";

/** attack_larva(): a larva bites, and grows from biting people */
export function attackLarva(A: Atom, L: Larva) {
  if (A instanceof Alien) return alienAttackAlien(A, L);
  if (!(A instanceof Living)) return;
  // /mob/living/attack_larva()
  let bit = false;
  if (L.intent === Intent.Help) A.visibleMessage(`<span class='notice'>${e(L.name)} rubs its head against ${e(A.name)}.</span>`, `<span class='notice'>${e(L.name)} rubs its head against you.</span>`);
  else if (L.hasTrait("pacifism" as Trait)) L.toChat("<span class='warning'>You don't want to hurt anyone!</span>");
  else if (prob(90)) {
    log(LogCategory.Attack, `${L.ckey ?? "npc"}/${L.name} bit ${A.ckey ?? "npc"}/${A.name}`);
    A.visibleMessage(`<span class='danger'>${e(L.name)} bites ${e(A.name)}!</span>`, `<span class='userdanger'>${e(L.name)} bites you!</span>`);
    A.playSound("sound/weapons/bite.ogg", 50, true);
    bit = true;
  } else A.visibleMessage(`<span class='danger'>${e(L.name)}'s bite misses ${e(A.name)}!</span>`, `<span class='userdanger'>${e(L.name)}'s bite misses you!</span>`);
  if (!bit) return;
  if (A instanceof Human) {
    const damage = rand(1, 3);
    if (A.checkShields(L, damage, `the ${e(L.name)}`, "melee")) return;
    if (A.stat !== Stat.Dead) {
      L.amountGrown = Math.min(L.amountGrown + damage, L.maxGrown);
      let zone = ranZone(L.zoneSelected);
      if (!getBodypart(A, zone)) zone = "chest";
      A.applyDamage(damage, "brute", zone, A.getArmor(zone, "melee"));
    }
  } else if (A instanceof SimpleAnimal) {
    if (A.stat !== Stat.Dead) attackThresholdCheck(A, rand(5, 10));
  } else if (A instanceof Carbon && A.isType("/mob/living/carbon/monkey")) {
    const damage = rand(1, 3);
    if (A.stat !== Stat.Dead) {
      L.amountGrown = Math.min(L.amountGrown + damage, L.maxGrown);
      A.applyDamage(damage, "brute", ranZone(L.zoneSelected));
    }
  } else if (A instanceof Silicon) {
    const damage = rand(5, 10);
    A.adjustBruteLoss(damage);
  }
}

// When a human attacks an alien with an empty hand (alien/attack_hand, humanoid/attack_hand, larva/attack_hand)
world.events.on("alienAttackedByHand", (T: Alien, M: Living, result: { handled: boolean }) => {
  if (!(M instanceof Human)) return;
  result.handled = true;
  if (M.intent === Intent.Help) return void helpShakeAct(T, M);
  if (M.intent === Intent.Grab) return void M.startPulling(T);
  if (T instanceof Larva) {
    if (M.intent !== Intent.Harm && M.intent !== Intent.Disarm) return;
    const damage = rand(1, 9);
    if (prob(90)) {
      T.playSound("punch", 25, true);
      T.visibleMessage(`<span class='danger'>${e(M.name)} kicks ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} kicks you!</span>`);
      if (T.stat !== Stat.Dead && damage > 4.9) T.unconscious(rand(100, 200));
      T.applyDamage(damage, "brute", ranZone(M.zoneSelected));
    } else {
      T.playSound("sound/weapons/punchmiss.ogg", 25, true);
      T.visibleMessage(`<span class='danger'>${e(M.name)}'s kick misses ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)}'s kick misses you!</span>`);
    }
    return;
  }
  if (M.intent === Intent.Harm) {
    const damage = rand(1, 9);
    if (prob(90)) {
      T.playSound("punch", 25, true);
      T.visibleMessage(`<span class='danger'>${e(M.name)} punches ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} punches you!</span>`);
      // Regular humans have a very small chance of knocking an alien down
      if (T.stat !== Stat.Dead && (damage > 9 || prob(5))) {
        T.unconscious(40);
        T.visibleMessage(`<span class='danger'>${e(M.name)} knocks ${e(T.name)} down!</span>`, `<span class='userdanger'>${e(M.name)} knocks you down!</span>`);
      }
      T.applyDamage(damage, "brute", ranZone(M.zoneSelected));
      log(LogCategory.Attack, `${M.ckey ?? "npc"}/${M.name} punched ${T.ckey ?? "npc"}/${T.name}`);
    } else {
      T.playSound("sound/weapons/punchmiss.ogg", 25, true);
      T.visibleMessage(`<span class='danger'>${e(M.name)}'s punch misses ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)}'s punch misses you!</span>`);
    }
  } else if (M.intent === Intent.Disarm) {
    if (T.lying) {
      if (prob(5)) {
        T.unconscious(40);
        T.playSound("sound/weapons/thudswoosh.ogg", 50, true);
        T.visibleMessage(`<span class='danger'>${e(M.name)} pushed ${e(T.name)} down!</span>`, `<span class='userdanger'>${e(M.name)} pushed you down!</span>`);
      } else if (prob(50)) {
        const I = T.getActiveHeld();
        if (I) T.dropItem(I);
        T.playSound("sound/weapons/thudswoosh.ogg", 50, true);
        T.visibleMessage(`<span class='danger'>${e(M.name)} disarms ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} disarms you!</span>`);
      } else {
        T.playSound("sound/weapons/punchmiss.ogg", 25, true);
        T.visibleMessage(`<span class='danger'>${e(M.name)} fails to disarm ${e(T.name)}!</span>`, `<span class='userdanger'>${e(M.name)} fails to disarm you!</span>`);
      }
    }
  }
});

/** attack_threshold_check(): a simple animal shrugs off hits below its force threshold */
function attackThresholdCheck(A: SimpleAnimal, damage: number) {
  const S = A as SimpleAnimal & { damageCoeff?: Record<string, number>; forceThreshold?: number };
  const coeff = S.damageCoeff?.brute ?? 1;
  const temp = coeff ? damage * coeff : 0;
  if (temp >= 0 && temp <= (S.forceThreshold ?? 0)) {
    A.visibleMessage(`<span class='warning'>${e(A.name)} looks unharmed.</span>`);
    return false;
  }
  A.applyDamage(damage, "brute", "chest", A.getArmor("chest", "melee"));
  return true;
}

/** carbon/help_shake_act(): a shake to get them up, or a hug */
function helpShakeAct(T: Carbon, M: Living) {
  if (T.onFire) return void M.toChat(`<span class='warning'>You can't put ${pronounThem(T)} out with just your bare hands!</span>`);
  if (T.lying) {
    if (T.buckledTo) return void M.toChat(`<span class='warning'>You need to unbuckle ${e(T.name)} first to do that!</span>`);
    M.visibleMessage(`<span class='notice'>${e(M.name)} shakes ${e(T.name)} trying to get ${pronounThem(T)} up!</span>`, `<span class='notice'>You shake ${e(T.name)} trying to get ${pronounThem(T)} up!</span>`);
  } else {
    M.visibleMessage(`<span class='notice'>${e(M.name)} hugs ${e(T.name)} to make ${pronounThem(T)} feel better!</span>`, `<span class='notice'>You hug ${e(T.name)} to make ${pronounThem(T)} feel better!</span>`);
    world.events.emit("hugged", T, M);
  }
  const now = Date.now();
  for (const k of ["stunnedUntil", "knockdownUntil", "unconsciousUntil", "paralyzedUntil", "immobilizedUntil"] as const) T[k] = Math.max(now, T[k] - 6000);
  T.sleepingUntil = Math.max(now, T.sleepingUntil - 10000);
  T.setResting(false, true);
  T.updateMobility();
  T.playSound("sound/weapons/thudswoosh.ogg", 50, true);
}

// ---- the hivemind (say.dm, saymode xeno) ----

/** alien_talk(): to everyone with a working hive node, and the dead */
export function alienTalk(user: Living, message: string, shownName = user.realName) {
  log(LogCategory.Say, `${user.ckey ?? "npc"}/${user.name} (hivemind): ${message}`);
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
extraHudOverlays.push((viewer, target) => {
  const state = infectionStateFor(viewer, target);
  return state ? { icon: "icons/mob/alien", state, layer: 40.4 } : null;
});

// ---- the infestation event (events/alien_infestation.dm) ----

registerEvent({ id: "alien_infestation", name: "Alien Infestation", path: "/datum/round_event_control/alien_infestation", fallbackWeight: 5, minPlayers: 10,
  // canSpawnEvent(): never while a living alien has a player
  canSpawn: () => ![...world.mobs].some((A) => A instanceof Alien && A.client && A.stat !== Stat.Dead),
  run: () => void (async () => {
    let spawncount = 1;
    if (prob(50)) spawncount++;
    const announceAt = rand(400, 450);
    const vents = [...world.atoms.values()].filter((v) => v.isType("/obj/machinery/atmospherics/components/unary/vent_pump") && !(v as Atom & { welded?: boolean }).welded && world.levelsWithTrait("station").some((l) => l.z === v.z) && ((v as Atom & { networkSize?(): number }).networkSize?.() ?? 21) > 20);
    if (!vents.length) return void messageAdmins("An event attempted to spawn an alien but no suitable vents were found. Shutting down.");
    const candidates = (await pollGhosts("Do you want to play as an alien larva?", 30)).filter((p) => !p.roleBans.has("alien"));
    if (!candidates.length) return;
    while (spawncount > 0 && vents.length && candidates.length) {
      const vent = vents.splice(Math.floor(Math.random() * vents.length), 1)[0];
      const C = candidates.splice(Math.floor(Math.random() * candidates.length), 1)[0];
      const newXeno = world.spawn<Larva>("/mob/living/carbon/alien/larva", vent.loc);
      const old = C.mob;
      C.setMob(newXeno);
      if (old && old !== newXeno && old.isType("/mob/dead")) old.qdel();
      spawncount--;
      messageAdmins(`${e(C.ckey)} has been made into an alien by an event.`);
      log(LogCategory.Game, `${C.ckey} was spawned as an alien by an event.`);
    }
    runTimedEvent({ announceWhen: announceAt / 2, announce: () => {
      // Only announced while aliens live
      if ([...world.mobs].some((A) => A instanceof Alien && A.client && A.stat !== Stat.Dead)) priorityAnnounce(`Unidentified lifesigns detected coming aboard ${stationName()}. Secure any exterior access, including ducting and ventilation.`, "Lifesign Alert", "sound/ai/aliens");
    } });
  })() });

registerType("/mob/living/carbon/alien", Alien);
registerType("/mob/living/carbon/alien/humanoid", AlienHumanoid);
registerType("/mob/living/carbon/alien/humanoid/drone", AlienDrone);
registerType("/mob/living/carbon/alien/humanoid/hunter", AlienHunter);
registerType("/mob/living/carbon/alien/humanoid/sentinel", AlienSentinel);
registerType("/mob/living/carbon/alien/humanoid/royal", AlienRoyal);
registerType("/mob/living/carbon/alien/humanoid/royal/praetorian", AlienPraetorian);
registerType("/mob/living/carbon/alien/humanoid/royal/queen", AlienQueen);
registerType("/mob/living/carbon/alien/larva", Larva);

void organs;
void (null as Turf | null);
