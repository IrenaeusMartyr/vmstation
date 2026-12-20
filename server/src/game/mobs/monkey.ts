// Monkeys. Ported from modules/mob/living/carbon/monkey/{monkey,combat,life}.dm: they wander about, get into
// mischief (picking things up, snatching them out of people's hands), and remember who hurt them. An angry
// monkey screeches, recruits its friends, grabs the best weapon it can find, disarms or mauls its attacker,
// and runs away when it's badly hurt. Aggressive monkeys (jungle fever) go after everyone
import { BulletAct } from "../../engine/atom";
import { Trait } from "../../engine/traits";
import type { Projectile } from "../combat/weapons";
import { world } from "../../engine/world";
import type { Movable, ThrownThing } from "../../engine/movable";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, Intent, CLICK_CD_BREAKOUT, NODROP, type Mob } from "../../engine/mob";
import { Item, ABSTRACT, FlagsInv, SLOT_BACK, SLOT_HEAD, SLOT_MASK, SLOT_NECK } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { addVerb } from "../verb_registry";
import { Subsystem, Master } from "../../controllers/master";
import { Carbon, Human, adjustEarDamageOf, type SlotName } from "./human";
import { MobLayer, overlayLayer } from "./mob_layers";
import { BODY_ZONE_CHEST, damageOverlays, ranZone, takeOverallDamage } from "./bodyparts";
import { Living, COMBAT_MESSAGE_RANGE, type AnimalAttackerLiving } from "./living";
import { CARDINALS, type HudPacket, type HudSlot, type Overlay } from "@vmstation/shared";
import { pick, prob, rand, roman } from "../util";
import { TCRYO } from "../atmos/gas";
import { BLOOD_VOLUME_NORMAL, BLOOD_VOLUME_OKAY } from "../reagents/blood_types";
import { UNACIDABLE } from "../../engine/obj";
import { typeExists } from "../../engine/typetree";
import { readNpcSave, writeNpcSave } from "../npc_saves";
import { SSticker } from "../ticker";
import type { Slime } from "./slime";
import { gameOptions } from "../gamemodes/game_options";
import { RAD_MOB_KNOCKDOWN, RAD_MOB_KNOCKDOWN_AMOUNT, RAD_MOB_KNOCKDOWN_PROB, RAD_MOB_MUTATE, RAD_MOB_VOMIT, RAD_MOB_VOMIT_PROB } from "./species_defines";
import { gorillize } from "./gorillize";
import { MINOR_NEGATIVE, NEGATIVE } from "../genetics/mutation";
import { domutcheck, easyRandmut } from "../genetics/dna";

/** The slots a monkey has besides its hands, and what fits in each */
const MONKEY_SLOTS: Partial<Record<SlotName, number>> = { wear_mask: SLOT_MASK, neck: SLOT_NECK, head: SLOT_HEAD, back: SLOT_BACK };
/** MOVESPEED_ID_MONKEY_* */
const enum Movespeed {
  Reagent = "monkey_reagent",
  Health = "monkey_health",
  Temperature = "monkey_temperature",
}
/** Below this the cold slows them (50 degrees Fahrenheit) */
const COLD_SLOWDOWN_TEMPERATURE = 283.222;

/** SSmobs.cubemonkeys: the monkeys monkey cubes have made */
export const CUBEMONKEYS = new Set<Monkey>();

const e = escapeHtml;
const enum Mode { Idle, Hunt, Flee, Dispose }
const FLEE_HEALTH = 50, ENEMY_VISION = 9, FLEE_VISION = 4, ITEM_SNATCH_DELAY = 2500, SHENANIGAN_PROB = 5;
const ATTACK_DISARM_PROB = 50, WEAPON_PROB = 20, RECRUIT_PROB = 25, SWITCH_TARGET_PROB = 25;
const RETALIATE_HARM_PROB = 95, RETALIATE_DISARM_PROB = 20, FRUSTRATION_LIMIT = 8, DISPOSE_FRUSTRATION_LIMIT = 16;
const RESIST_PROB = 50, PULL_AGGRO_PROB = 5, HATRED_AMOUNT = 4, HATRED_REDUCTION_PROB = 25, BATTLE_SCREECH_COOLDOWN = 5000;

export class Monkey extends Carbon {
  override type = "/mob/living/carbon/monkey";
  override life(seconds: number) {
    super.life(seconds);
    if (!this.destroyed && !this.stasisFrom && this.stat !== Stat.Dead) this.handleBlood();
  }
  /** handle_mutations_and_radiation(): like a human's, but a monkey that mutates badly enough becomes a gorilla */
  override handleMutationsAndRadiation() {
    const { radiation } = this;
    if (radiation > RAD_MOB_KNOCKDOWN && prob(RAD_MOB_KNOCKDOWN_PROB)) {
      if (!this.isParalyzed()) this.emote("collapse");
      this.paralyze(RAD_MOB_KNOCKDOWN_AMOUNT);
      this.toChat("<span class='danger'>You feel weak.</span>");
    }
    if (radiation > RAD_MOB_MUTATE && prob(1)) {
      this.toChat("<span class='danger'>You mutate!</span>");
      easyRandmut(this, NEGATIVE + MINOR_NEGATIVE);
      this.emote("gasp");
      domutcheck(this);
      if (this.destroyed) return;
      if (radiation > RAD_MOB_MUTATE * 2 && prob(50)) {
        gorillize(this);
        return;
      }
    }
    if (radiation > RAD_MOB_VOMIT && prob(RAD_MOB_VOMIT_PROB)) this.vomit(10, true);
    super.handleMutationsAndRadiation();
  }
  /** handle_blood(): blood comes back very slowly, and too little of it suffocates */
  private handleBlood() {
    // cryosleep or husked people do not pump the blood
    if (this.bodytemperature < TCRYO || this.hasTrait(Trait.Husk) || this.bloodVolume >= BLOOD_VOLUME_NORMAL) return;
    this.bloodVolume += 0.1;
    if (this.bloodVolume < BLOOD_VOLUME_OKAY) this.adjustOxyLoss(Math.round((BLOOD_VOLUME_NORMAL - this.bloodVolume) * 0.02));
  }
  /** bullet_act(): a beam or bullet that does real harm, and it can take, sets it on whoever fired */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (P.isType("/obj/item/projectile/beam") || P.isType("/obj/item/projectile/bullet")) {
      if (P.damageType === "fire" || P.damageType === "brute") {
        if (!P.nodamage && P.damage < this.health && P.firer instanceof Living) this.retaliate(P.firer);
      }
    }
    return super.bulletAct(P, defZone);
  }
  /** can_equip(): an empty hand takes anything; a monkey's head, face, neck and back take what's made for them */
  override canEquip(item: Item, slot: string): boolean {
    if (slot === "hands") return this.held.includes(null);
    const flag = MONKEY_SLOTS[slot as SlotName];
    return !!flag && !this.getSlot(slot) && !!(item.slotFlags & flag) && item.mobCanEquip(this, slot);
  }
  /** IsVocal(): not without lungs */
  override isVocal() {
    return !!this.getOrganSlot("lungs");
  }

  // ---- speed ----
  /** on_reagent_change(): morphine and Nuka Cola quicken them */
  onReagentChange() {
    if (this.reagents.has("/datum/reagent/medicine/morphine") || this.reagents.has("/datum/reagent/consumable/nuka_cola")) this.addMovespeedModifier(Movespeed.Reagent, -1);
    else this.removeMovespeedModifier(Movespeed.Reagent);
  }
  /** updatehealth(): slowed by anything worse than a scratch */
  override updateHealth() {
    super.updateHealth();
    const deficiency = this.hasTrait(Trait.IgnoreDamageSlowdown) ? 0 : this.maxHealth - this.health;
    this.addMovespeedModifier(Movespeed.Health, deficiency >= 45 ? deficiency / 25 : 0);
  }
  /** adjust_bodytemperature(): and by the cold */
  override adjustBodytemperature(amount: number, minTemp = 0, maxTemp = Infinity) {
    super.adjustBodytemperature(amount, minTemp, maxTemp);
    this.addMovespeedModifier(Movespeed.Temperature, this.bodytemperature < COLD_SLOWDOWN_TEMPERATURE ? ((COLD_SLOWDOWN_TEMPERATURE - this.bodytemperature) / 10) * 1.75 : 0);
  }

  // ---- appearance (monkey/update_icons.dm) ----
  override buildOverlays(): Overlay[] {
    this.updateBodyParts();
    return [...super.buildOverlays(), ...this.bodypartsStanding, ...damageOverlays(this), ...this.brainlessOverlay(), ...this.wornOverlays(), ...this.heldOverlays(), ...this.fireOverlay("Monkey_burning")];
  }
  /** update_hair(): the only hair a monkey has is the hole where its brain was */
  private brainlessOverlay(): Overlay[] {
    if (!this.getBodypart("head") || this.hasTrait(Trait.Husk) || this.getOrganSlot("brain")) return [];
    if (((this.slots.head?.flagsInv ?? 0) | (this.slots.wear_mask?.flagsInv ?? 0)) & FlagsInv.HideHair) return [];
    return [{ icon: "icons/mob/human_face", state: "debrained", layer: overlayLayer(MobLayer.Hair) }];
  }
  protected override wornOverlaysOf(slot: SlotName, item: Item): Overlay[] {
    const o = super.wornOverlaysOf(slot, item);
    return slot === "legcuffed" ? o.map((l) => ({ ...l, py: 8 })) : o;
  }

  /** datum/hud/monkey */
  override hudData(): HudPacket {
    const slots: HudSlot[] = [];
    for (const slot of ["l_hand", "r_hand", ...Object.keys(MONKEY_SLOTS)]) slots.push({ slot, item: this.getSlot(slot)?.hudItem() });
    return {
      ...this.livingHudFields(),
      kind: "monkey",
      slots,
      storage: this.storageView(),
      activeHand: this.activeHand === 0 ? "l" : "r",
      ...this.handSlotOverlays(),
      throwMode: this.throwMode,
      mouseDown: !!this.canMobMousedown(null, {}) || !!this.getActiveHeld()?.canItemAutoclick(null, {}),
      internals: !!this.internal,
      alerts: this.thrownAlerts(),
      eyeBlur: this.eyeBlurry,
    };
  }
  /** IsAdvancedToolUser(): only in monkey mode */
  override isAdvancedToolUser() {
    return !!this.mind?.antagDatums.some((d) => d.type === "/datum/antagonist/monkey" || d.type.startsWith("/datum/antagonist/monkey/"));
  }
  /** can_use_guns(): monkeys always can */
  override canUseGuns(): boolean {
    return true;
  }
  override getBloodId(): string | null {
    if (!this.hasTrait(Trait.Husk)) return "/datum/reagent/blood";
    return null;
  }

  /** help_shake_act(): a human gives a dying monkey CPR rather than a shake */
  override helpShakeAct(M: Carbon): void {
    if (this.health < 0 && M instanceof Human) void M.doCpr(this);
    else super.helpShakeAct(M);
  }

  /** attack_paw(): another monkey's bite lands on the chest, a hand or a leg */
  override attackPaw(M: Mob): boolean {
    this.provoked(M);
    if (!super.attackPaw(M)) return false;
    const damZone = pick([BODY_ZONE_CHEST, "l_hand", "r_hand", "l_leg", "r_leg"]);
    const affecting = this.getBodypart(ranZone(damZone)) ?? this.getBodypart(BODY_ZONE_CHEST);
    const zone = affecting?.bodyZone ?? BODY_ZONE_CHEST;
    if (M instanceof Living && M.limbDestroyer) this.dismemberingStrike(M, zone);
    if (this.stat !== Stat.Dead) this.applyDamage(rand(1, 5), "brute", zone);
    return true;
  }

  /** UnarmedAttack(): a monkey's paw */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    A.attackPaw(this);
  }

  /** resist_restraints(): handcuffs or legcuffs alike take the breakout cooldown */
  override resistRestraints() {
    const I = this.handcuffed ?? this.legcuffed;
    if (!I) return;
    this.changeNextMove(CLICK_CD_BREAKOUT);
    this.lastSpecial = world.time + CLICK_CD_BREAKOUT;
    void this.cuffResist(I);
  }

  /** attack_slime(): 5-35 (20-40 from an adult) to any limb, with no armour check */
  override attackSlime(M: Slime): boolean {
    if (!super.attackSlime(M)) return false;
    const damage = M.isAdult ? rand(20, 40) : rand(5, 35);
    const damZone = this.dismemberingStrike(M, pick(["head", BODY_ZONE_CHEST, "l_arm", "r_arm", "l_leg", "r_leg"]));
    // Dismemberment successful
    if (!damZone) return true;
    const affecting = this.getBodypart(ranZone(damZone)) ?? this.getBodypart(BODY_ZONE_CHEST);
    this.applyDamage(damage, "brute", affecting?.bodyZone ?? BODY_ZONE_CHEST);
    return true;
  }

  /** attack_animal(): a bite to the chest, a hand or a leg, with no armour check */
  override attackAnimal(M: AnimalAttackerLiving): boolean {
    if (!super.attackAnimal(M)) return false;
    const damage = rand(M.meleeDamageLower, M.meleeDamageUpper);
    const damZone = this.dismemberingStrike(M, pick([BODY_ZONE_CHEST, "l_hand", "r_hand", "l_leg", "r_leg"]));
    // Dismemberment successful
    if (!damZone) return true;
    const affecting = this.getBodypart(ranZone(damZone)) ?? this.getBodypart(BODY_ZONE_CHEST);
    this.applyDamage(damage, M.meleeDamageType, affecting?.bodyZone ?? BODY_ZONE_CHEST);
    return true;
  }
  override gibAnimation() {
    world.spawn("/obj/effect/temp_visual/gib_animation", this.loc, { iconState: "gibbed-m" });
  }
  override dustAnimation() {
    world.spawn("/obj/effect/temp_visual/dust_animation", this.loc, { iconState: "dust-m" });
  }
  /** acid_act(): a mask, or else a hat, takes a splash on the head for us; otherwise a limb burns */
  override acidAct(acidpwr: number, acidVolume: number, bodyzoneHit: string | null = null): boolean {
    if (!bodyzoneHit || bodyzoneHit === "head") {
      const mask = this.getSlot("wear_mask");
      if (mask) {
        if (!(mask.resistanceFlags & UNACIDABLE)) mask.acidAct(acidpwr, acidVolume);
        else this.toChat("<span class='warning'>Your mask protects you from the acid.</span>");
        return true;
      }
      const head = this.getSlot("head");
      if (head) {
        if (!(head.resistanceFlags & UNACIDABLE)) head.acidAct(acidpwr, acidVolume);
        else this.toChat("<span class='warning'>Your hat protects you from the acid.</span>");
        return true;
      }
    }
    this.takeBodypartDamage(acidpwr * Math.min(0.6, acidVolume * 0.1));
    return true;
  }
  /** monkey/ex_act(): devastation gibs it; a heavy blast burns and batters it, a light one batters it; both hurt its ears and may knock it out */
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    super.exAct(severity, target);
    switch (severity) {
      case 1:
        this.gib();
        return;
      case 2:
        takeOverallDamage(this, 60, 60);
        this.damageClothes(200, "brute", "bomb");
        adjustEarDamageOf(this, 30, 120);
        if (prob(70)) this.unconscious(20000);
        break;
      case 3:
        takeOverallDamage(this, 30, 0);
        this.damageClothes(50, "brute", "bomb");
        adjustEarDamageOf(this, 15, 60);
        if (prob(50)) this.unconscious(16000);
        break;
    }
  }
  mode = Mode.Idle;
  target: Living | null = null;
  grudges = new Map<Living, number>();
  pickupTarget: Item | null = null;
  pickupTimer = 0;
  blacklist = new WeakMap<Item, number>();
  frustration = 0;
  lastDist = 0;
  pickpocketing = false;
  aggressive = false;
  bestForce = 0;
  /** MONKEY_DISPOSE: the bin a downed enemy is going into */
  bodyDisposal: Atom | null = null;
  disposingBody = false;
  private resisting = false;
  /** Initialize(mapload, cubespawned, spawner): made by a monkey cube, and whose fingerprints were last on it */
  cubespawned = false;
  spawner: Mob | null = null;
  gender: "male" | "female" | "neuter" = "neuter";
  override initialize() {
    if (this.uniqueName) this.gender = pick(["male", "female"]);
    super.initialize();
    this.realName = this.name;
    // create_internal_organs() (medical/organs.ts)
    world.events.emit("monkeyCreated", this);
    if (this.cubespawned) {
      const cap = gameOptions.monkeycap;
      if (CUBEMONKEYS.size > cap) {
        this.spawner?.toChat(`<span class='warning'>Bluespace harmonics prevent the spawning of more than ${cap} monkeys on the station at one time!</span>`);
        // INITIALIZE_HINT_QDEL
        this.qdel();
        return;
      }
      CUBEMONKEYS.add(this);
    }
  }
  override destroy() {
    CUBEMONKEYS.delete(this);
    super.destroy();
  }
  dist(a: Atom) {
    return a.z === this.z ? Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y)) : Infinity;
  }
  /** walk2derpless(): walk_to(src, target, 0, 5), a step every half second until the next Life() decides again */
  stepToward(a: Atom) {
    if (this.adjacent(a)) return;
    this.walkTo(a, 0, 250);
  }
  shouldTarget(l: Living) {
    if (l === this || l.stat === Stat.Dead) return false;
    if (this.aggressive && !(l instanceof Monkey)) return true;
    return this.grudges.has(l);
  }
  private nextBattleScreech = 0;
  battleScreech() {
    if (this.nextBattleScreech >= world.time) return;
    this.emote(pick(["roar", "screech"]), false);
    for (const M of world.mobsInView(this, 7)) if (M instanceof Monkey) M.nextBattleScreech = world.time + BATTLE_SCREECH_COOLDOWN;
  }
  /** retaliate(): after them, with that much more hatred to work off */
  retaliate(l: Living) {
    this.mode = Mode.Hunt;
    this.target = l;
    if (l !== this) this.grudges.set(l, (this.grudges.get(l) ?? 0) + HATRED_AMOUNT);
    if (this.intent !== Intent.Harm) {
      this.battleScreech();
      this.intent = Intent.Harm;
    }
  }
  /** IsDeadOrIncap() */
  private isDeadOrIncap(): boolean {
    return this.health <= 0 || this.incapacitated(true);
  }
  /** grabbedby(): being pulled along is nothing to it, but tightening the grip may be, and always is mid-fight */
  override grabbedBy(user: Living, supressMessage = false): boolean | Promise<boolean> {
    const grabbed = super.grabbedBy(user, supressMessage);
    const puller = this.pulledBy;
    if (puller instanceof Living && !this.isDeadOrIncap() && (this.mode !== Mode.Idle || prob(PULL_AGGRO_PROB)) && this.adjacent(puller)) {
      this.intent = Intent.Disarm;
      this.monkeyAttack(puller);
      this.retaliate(puller);
      return true;
    }
    return grabbed;
  }
  backToIdle() {
    if (this.pulling) this.stopPulling();
    this.walkTo(null);
    this.mode = Mode.Idle;
    this.target = null;
    this.intent = Intent.Help;
    this.frustration = 0;
    this.bodyDisposal = null;
  }
  /** equip_item(): nothing weaker than the best weapon it has had in its hands will do */
  equipItem(i: Item): boolean {
    if (i.loc === this) return true;
    if (!i.anchored && !i.destroyed && i.force >= this.bestForce && this.putInHands(i, false)) {
      this.bestForce = i.force;
      return true;
    }
    this.blacklist.set(i, (this.blacklist.get(i) ?? 0) + 1);
    return false;
  }
  async pickpocket(m: Mob) {
    const item = this.pickupTarget;
    if (!item) return;
    if ((await this.doMob(m, ITEM_SNATCH_DELAY)) && item.loc === m && this.pickupTarget === item) {
      m.visibleMessage(`<span class='danger'>${e(this.name)} snatches ${e(item.name)} from ${e(m.name)}.</span>`, `<span class='userdanger'>${e(this.name)} snatched ${e(item.name)}!</span>`);
      if (item.itemFlags & NODROP) m.visibleMessage(`<span class='danger'>${e(this.name)} tried to snatch ${e(item.name)} from ${e(m.name)}, but failed!</span>`, `<span class='userdanger'>${e(this.name)} tried to grab ${e(item.name)}!</span>`);
      else {
        m.unequip(item);
        item.forceMove(this.getTurf());
        this.equipItem(item);
      }
    }
    this.pickpocketing = false;
    this.pickupTarget = null;
    this.pickupTimer = 0;
  }
  /** monkey_attack(): hit them with whatever we're holding, or our paw, which works off some of the hatred */
  monkeyAttack(t: Living) {
    const weapon = this.held.find((x): x is Item => !!x);
    if (weapon) void t.attackBy(weapon, this);
    else t.attackPaw(this);
    if (this.aggressive) return;
    const hatred = this.grudges.get(t);
    if (!hatred) {
      // recruited against someone it has nothing against itself
      if (this.target === t && prob(HATRED_REDUCTION_PROB)) this.backToIdle();
      return;
    }
    const left = hatred - (prob(HATRED_REDUCTION_PROB) ? 1 : 0);
    if (left > 0) return void this.grudges.set(t, left);
    this.grudges.delete(t);
    if (this.target === t) this.backToIdle();
  }
  handleCombat() {
    if (this.pickupTarget) {
      const p = this.pickupTarget;
      if (this.stat !== Stat.Conscious || this.restrained() || (this.blacklist.get(p) ?? 0) > 0 || p.destroyed || p.itemFlags & NODROP) this.pickupTarget = null;
      else if (++this.pickupTimer >= 4) {
        this.blacklist.set(p, (this.blacklist.get(p) ?? 0) + 1);
        this.pickupTarget = null;
        this.pickupTimer = 0;
      } else {
        this.stepToward(p.loc?.isTurf() ? p : (p.loc as Atom) ?? p);
        if (this.adjacent(p) || (p.loc && this.adjacent(p.loc))) {
          for (const h of [...this.held]) if (h) this.dropItem(h);
          if (p.loc?.isTurf()) {
            this.equipItem(p);
            this.pickupTarget = null;
            this.pickupTimer = 0;
          } else if (p.loc && (p.loc as Atom & { isMob?(): boolean }).isMob?.() && !this.pickpocketing) {
            const m = p.loc as Mob;
            this.pickpocketing = true;
            m.visibleMessage(`${e(this.name)} starts trying to take ${e(p.name)} from ${e(m.name)}`, `${e(this.name)} tries to take ${e(p.name)}!`);
            void this.pickpocket(m);
          }
        }
        return true;
      }
    }
    switch (this.mode) {
      case Mode.Idle: {
        const around = world.mobsInView(this, ENEMY_VISION);
        for (const l of around) {
          if (!(l instanceof Living) || l === this) continue;
          // should_target(): enemies, conscious or not
          if (!this.grudges.has(l) && !(this.aggressive && !(l instanceof Monkey))) continue;
          if (l.stat === Stat.Conscious) {
            this.battleScreech();
            this.retaliate(l);
            return true;
          }
          // an enemy who's down: into the disposals with them
          const bin = [...world.inRange(this, ENEMY_VISION)].find((a) => a.isType("/obj/machinery/disposal") && world.inView(this, a, ENEMY_VISION));
          if (bin) {
            this.target = l;
            this.bodyDisposal = bin;
            this.mode = Mode.Dispose;
            return true;
          }
        }
        if (!this.pickupTarget) {
          const near = [...world.inRange(this, 2)].find((a): a is Item => a instanceof Item && a.loc?.isTurf() === true && !a.anchored && !(this.blacklist.get(a) ?? 0) && world.inView(this, a, 2));
          if (near) this.pickupTarget = near;
          else {
            const h = world.mobsInView(this, 2).find((m): m is Human => m instanceof Human && m !== (this as Mob));
            const it = h ? [h.getActiveHeld(), h.getInactiveHeld()].find((x): x is Item => !!x) : null;
            if (it) this.pickupTarget = it;
          }
        }
        return false;
      }
      case Mode.Hunt: {
        if (this.health < FLEE_HEALTH) {
          this.mode = Mode.Flee;
          return true;
        }
        const t = this.target;
        if (!t || t.destroyed || t.stat !== Stat.Conscious) return this.backToIdle(), true;
        // Grab a better weapon now and then
        if (!this.pickupTarget && prob(WEAPON_PROB)) {
          if (!this.held.some(Boolean)) this.bestForce = 0;
          const w = [...world.inRange(this, 2)].find((a): a is Item => a instanceof Item && a.loc?.isTurf() === true && a.force > this.bestForce && !(this.blacklist.get(a) ?? 0));
          if (w) this.pickupTarget = w;
        }
        for (const m of world.mobsInView(this, ENEMY_VISION)) {
          if (m instanceof Monkey && m !== this && m.mode === Mode.Idle && prob(RECRUIT_PROB)) {
            m.battleScreech();
            m.target = t;
            m.mode = Mode.Hunt;
          } else if (m instanceof Living && m !== t && this.shouldTarget(m) && m.stat === Stat.Conscious && prob(SWITCH_TARGET_PROB)) {
            this.target = m;
            return true;
          }
        }
        if (this.frustration >= FRUSTRATION_LIMIT) return this.backToIdle(), true;
        if (this.adjacent(t) && t.loc?.isTurf()) {
          // if the target has a weapon, chance to disarm them
          const W = t.held.find((I): I is Item => !!I && !(I.itemFlags & ABSTRACT)) ?? null;
          if (W && prob(ATTACK_DISARM_PROB)) {
            this.pickupTarget = W;
            this.intent = Intent.Disarm;
          } else this.intent = Intent.Harm;
          this.monkeyAttack(t);
          return true;
        }
        const d = this.dist(t);
        this.frustration = d >= this.lastDist ? this.frustration + 1 : 0;
        this.lastDist = d;
        this.stepToward(t);
        return true;
      }
      case Mode.Dispose: {
        const t = this.target;
        const bin = this.bodyDisposal;
        if (!t || t.destroyed || !bin || bin.destroyed || this.frustration >= DISPOSE_FRUSTRATION_LIMIT) return this.backToIdle(), true;
        if (t.pulledBy !== this && !(t.pulledBy instanceof Monkey)) {
          // go get the body
          if (this.adjacent(t) && t.loc?.isTurf()) {
            this.intent = Intent.Grab;
            void t.grabbedBy(this);
          } else {
            const d = this.dist(t);
            this.frustration = d >= this.lastDist ? this.frustration + 1 : 0;
            this.lastDist = d;
            this.stepToward(t);
          }
        } else if (!this.disposingBody) {
          // drag it to the bin and stuff it in
          if (this.adjacent(bin)) {
            this.disposingBody = true;
            this.addTimer(() => {
              if (this.target && this.bodyDisposal && this.adjacent(this.bodyDisposal)) void (this.bodyDisposal as Atom & { mouseDrop(d: Atom, u: Mob): Promise<boolean> }).mouseDrop(this.target, this);
              this.disposingBody = false;
              this.backToIdle();
            }, 500);
          } else {
            const d = this.dist(bin);
            this.frustration = d >= this.lastDist ? this.frustration + 1 : 0;
            this.lastDist = d;
            this.stepToward(bin);
          }
        }
        return true;
      }
      case Mode.Flee: {
        const threats = world.mobsInView(this, FLEE_VISION).filter((m): m is Living => m instanceof Living && this.grudges.has(m));
        if (!threats.length) return this.backToIdle(), true;
        // walk_away(src, target, MONKEY_ENEMY_VISION, 5)
        this.walkAway(threats[0], ENEMY_VISION, 250);
        return true;
      }
    }
    return false;
  }
  /** Life()'s AI, once a Life() tick (every 2 seconds) as in the original; walking carries on between ticks */
  aiTick() {
    if (this.client || this.destroyed) return;
    if (this.stat !== Stat.Conscious || this.incapacitated(true)) return void this.walkTo(null);
    if (this.onFire || this.buckledTo || this.restrained()) {
      if (!this.resisting && prob(RESIST_PROB)) {
        this.resisting = true;
        this.walkTo(null);
        this.resist();
      }
      return;
    }
    if (this.resisting) return void (this.resisting = false);
    // Left alone, it only now and then looks around for mischief or for those it remembers
    const leftAlone = this.mode === Mode.Idle && !this.pickupTarget && !prob(SHENANIGAN_PROB);
    if (!leftAlone && this.handleCombat()) return;
    if (prob(25) && !this.pulledBy && !this.incapacitated() && this.loc?.isTurf()) {
      this.glideMs = 200;
      this.step(pick(CARDINALS));
    } else if (prob(1)) this.emote(pick(["scratch", "jump", "roll", "tail"]), false);
  }
  /** Hit it and it'll probably hit back (combat.dm's attack_hand and attack_paw) */
  private provoked(user: Mob) {
    if (!(user instanceof Living)) return;
    if (user.intent === Intent.Harm && prob(RETALIATE_HARM_PROB)) this.retaliate(user);
    else if (user.intent === Intent.Disarm && prob(RETALIATE_DISARM_PROB)) this.retaliate(user);
  }
  /** attack_hand(): past the surgery, help shakes, grab grabs, harm punches (and may knock it out), disarm pushes it
   *  down or takes what it holds */
  override attackHand(user: Mob) {
    this.provoked(user);
    if (super.attackHand(user)) return true;
    if (!(user instanceof Living)) return false;
    switch (user.intent) {
      case Intent.Help:
        if (user instanceof Carbon) this.helpShakeAct(user);
        break;
      case Intent.Grab:
        void this.grabbedBy(user);
        break;
      case Intent.Harm:
        user.doAttackAnimation(this, null, "punch");
        if (prob(75)) {
          this.visibleMessage(`<span class='danger'>${e(user.name)} punches ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} punches you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
          this.playSound("punch", 25, true, -1);
          let damage = rand(5, 10);
          if (prob(40)) {
            damage = rand(10, 15);
            if (this.unconsciousUntil - world.time < 10000 && this.health > 0) {
              this.unconscious(rand(200, 300) * 100);
              this.visibleMessage(`<span class='danger'>${e(user.name)} knocks ${e(this.name)} out!</span>`, `<span class='userdanger'>${e(user.name)} knocks you out!</span>`, undefined, undefined, 5);
            }
          }
          const affecting = this.getBodypart(ranZone(user.zoneSelected)) ?? this.getBodypart(BODY_ZONE_CHEST);
          this.applyDamage(damage, "brute", affecting?.bodyZone ?? BODY_ZONE_CHEST);
        } else {
          this.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
          this.visibleMessage(`<span class='danger'>${e(user.name)}'s punch misses ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)}'s punch misses you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        }
        break;
      case Intent.Disarm:
        if (this.unconsciousUntil > world.time) break;
        user.doAttackAnimation(this, null, "disarm");
        if (prob(25)) {
          this.paralyze(4000);
          this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
          this.visibleMessage(`<span class='danger'>${e(user.name)} pushes ${e(this.name)} down!</span>`, `<span class='userdanger'>${e(user.name)} pushes you down!</span>`);
        } else if (this.dropItem(this.getActiveHeld())) {
          this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
          this.visibleMessage(`<span class='danger'>${e(user.name)} disarms ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} disarms you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        }
        break;
    }
    return false;
  }
  /** attackby(): anything that does harm sets it on whoever holds it, unless it's after someone already */
  override attackBy(item: Item, user: Mob): boolean | Promise<boolean> {
    const handled = super.attackBy(item, user);
    if (item.force && !this.target && item.damtype !== "stamina" && user instanceof Living) this.retaliate(user);
    return handled;
  }
  /** hitby(): and so does having something thrown at it */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Item && AM.throwforce < this.health && AM.thrownBy instanceof Human) this.retaliate(AM.thrownBy);
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }
}

class MonkeySubsystem extends Subsystem {
  override name = "monkeys";
  /** SSmobs' wait: the AI runs in Life() */
  override wait = 2000;
  override priority = 33;
  override fire() {
    for (const m of world.mobs) if (m instanceof Monkey) m.aiTick();
  }
}
Master.add(new MonkeySubsystem());

/** The aggressive ones; one in ten has got away with an alarm on its head */
export class AngryMonkey extends Monkey {
  override type = "/mob/living/carbon/monkey/angry";

  override initialize() {
    super.initialize();
    if (this.destroyed || !prob(10)) return;
    const helmet = world.spawn<Item>("/obj/item/clothing/head/helmet/justice/escape", this);
    if (this.equipToSlot(helmet, "head")) void helmet.attackSelf(this);
    else helmet.qdel();
  }
}

const PET_MONKEY_SAVE = "Punpun";

/** Pun Pun: the barman's monkey, or whoever took over from it, in its hat and mask from the round before */
export class PunPun extends Monkey {
  override type = "/mob/living/carbon/monkey/punpun";
  ancestorName: string | null = null;
  ancestorChain = 1;
  memorySaved = false;
  petMonkeyNames: string[] = [];
  rarePetMonkeyNames: string[] = [];

  override initialize() {
    const memory = readNpcSave(PET_MONKEY_SAVE);
    if (typeof memory?.ancestor_name === "string") {
      this.ancestorName = memory.ancestor_name;
      this.ancestorChain = Number(memory.ancestor_chain) || 1;
      this.name = this.ancestorName + (this.ancestorChain > 1 ? ` ${roman(this.ancestorChain)}` : "");
    } else {
      this.name = pick(prob(5) ? this.rarePetMonkeyNames : this.petMonkeyNames);
      this.gender = pick(["male", "female"]);
    }
    super.initialize();
    // Read_Memory() takes both from relic_hat, so last round's mask is never seen again
    this.wearRelic(memory?.relic_hat, "head");
    this.wearRelic(memory?.relic_hat, "wear_mask");
  }
  private wearRelic(path: unknown, slot: SlotName) {
    if (typeof path !== "string" || !typeExists(path)) return;
    const I = world.spawn(path, this);
    if (!(I instanceof Item) || !this.equipToSlot(I, slot)) I.qdel();
  }

  /** At the round's end, alive, it's the same monkey next time */
  override life(seconds: number) {
    if (!this.stat && SSticker.phase === "ending" && !this.memorySaved) {
      this.writeMemory(false, false);
      this.memorySaved = true;
    }
    super.life(seconds);
  }
  override death(gibbed = false) {
    if (this.stat !== Stat.Dead && !this.memorySaved) this.writeMemory(true, gibbed);
    super.death(gibbed);
  }
  private writeMemory(dead: boolean, gibbed: boolean) {
    writeNpcSave(
      PET_MONKEY_SAVE,
      gibbed
        ? { ancestor_name: null, ancestor_chain: null, relic_hat: null, relic_mask: null }
        : {
            ancestor_name: this.ancestorName ?? this.name,
            ancestor_chain: dead ? this.ancestorChain + 1 : this.ancestorChain,
            relic_hat: this.slots.head?.type ?? null,
            relic_mask: this.slots.wear_mask?.type ?? null,
          },
    );
  }
}

registerType("/mob/living/carbon/monkey", Monkey);

/** removeinternal(): a player monkey's way to stop breathing from its tank */
addVerb({ name: "monkey_remove_internals", label: "Remove Internals", category: "IC", available: (p) => p.mob instanceof Monkey, run: (p) => {
  (p.mob as Monkey).internal = null;
} });
registerType("/mob/living/carbon/monkey/angry", AngryMonkey);
registerType("/mob/living/carbon/monkey/punpun", PunPun);
