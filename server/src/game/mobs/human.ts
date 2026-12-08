// /mob/living/carbon and /mob/living/carbon/human. The main character of ss13.
// a fleshy bag of organs in a jumpsuit, holding a toolbox, about to make poor decisions
import type { Mind } from "../mind";
import type { HudPacket, HudSlot, Overlay } from "@vmstation/shared";
import { dirTo, ALL_DIRS } from "@vmstation/shared";
import { Living, HEALTH_THRESHOLD_CRIT, GRAB_AGGRESSIVE, type AnimalAttackerLiving, type DamageKind } from "./living";
import { Mob, Stat, Intent, NODROP, CLICK_CD_MELEE, type ClickParams } from "../../engine/mob";
import type { Gloves } from "../items/items";
import { Item, ABSTRACT, SLOT_BACK, SLOT_BELT, SLOT_EARS, SLOT_EYES, SLOT_FEET, SLOT_GLOVES, SLOT_HEAD, SLOT_ICLOTHING, SLOT_ID, SLOT_MASK, SLOT_NECK, SLOT_OCLOTHING, SLOT_POCKET, SLOT_DENYPOCKET, WEIGHT_CLASS_SMALL, WEIGHT_CLASS_BULKY, TRIGGER_GUARD_NORMAL, type AttackType } from "../../engine/item";
import { Movable, MovementType, type ThrownThing } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { ArmorType } from "../../engine/obj";
import { edgeTarget } from "../effects/edge";
import { loadCorpseRot } from "../components/rot";
import { registerType } from "../../engine/registry";
import { dmiPath } from "../../engine/iconpaths";
import { world } from "../../engine/world";
import { subtypesOf, resolvedVars, define } from "../../engine/typetree";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { skinToneHex, hairState, facialHairState, underwearState, accessories, randomSkinTone, randomHairStyle, randomFacialHairStyle } from "./appearance_data";
import { getSpecies, DEFAULT_FEATURES, mutantParts, type Species } from "./species";
import { namesFile } from "../strings";
import { talkIntoRadio } from "../radio";
import { Reagents } from "../reagents/holder";
import { resistRestraints } from "../combat/weapons";
import { Trait, SPECIES_TRAIT } from "../../engine/traits";
import { BODY_ZONE_CHEST, Bodypart, createBodyparts, getBodypart, checkZone, ranZone, takeOverallDamage, takeBodypartDamage, healOverallDamage, regenerateLimbs, damageOverlays, BODYPART_ORGANIC, BODYPART_ROBOTIC } from "./bodyparts";

/** Weighted pick from {thing: weight} */
function pickWeighted(w: Record<string, number>): string {
  let r = Math.random() * Object.values(w).reduce((a, b) => a + b, 0);
  for (const [k, n] of Object.entries(w)) if ((r -= n) <= 0) return k;
  return Object.keys(w)[0];
}

/** adjustEarDamage() on a carbon's ears, if it has any */
export function adjustEarDamageOf(C: Carbon, ddmg: number, ddeaf: number) {
  (Carbon.earsOf?.(C) as { adjustEarDamage?(a: number, b: number): void } | null)?.adjustEarDamage?.(ddmg, ddeaf);
}

export type SlotName =
  | "back" | "wear_mask" | "neck" | "handcuffed" | "belt" | "wear_id" | "ears" | "glasses" | "gloves"
  | "head" | "shoes" | "wear_suit" | "w_uniform" | "l_store" | "r_store" | "s_store" | "legcuffed";

/** slot -> which item slot_flags bit lets you put stuff there */
/** BLOODCULT_EYE: the eye colour a risen cult gives */
export const BLOODCULT_EYE = "#ff0000";
/** initial(eye_color) */
export const INITIAL_EYE_COLOR = "#000000";

export const SLOT_FLAG: Partial<Record<SlotName, number>> = {
  back: SLOT_BACK, wear_mask: SLOT_MASK, neck: SLOT_NECK, belt: SLOT_BELT, wear_id: SLOT_ID, ears: SLOT_EARS,
  glasses: SLOT_EYES, gloves: SLOT_GLOVES, head: SLOT_HEAD, shoes: SLOT_FEET, wear_suit: SLOT_OCLOTHING, w_uniform: SLOT_ICLOTHING,
};

/** Where worn sprites come from by default. Items can override with alternateWornIcon */
const WORN_ICON: Partial<Record<SlotName, string>> = {
  back: "icons/mob/back", wear_mask: "icons/mob/mask", neck: "icons/mob/neck", belt: "icons/mob/belt", wear_id: "icons/mob/mob",
  ears: "icons/mob/ears", glasses: "icons/mob/eyes", gloves: "icons/mob/hands", head: "icons/mob/head", shoes: "icons/mob/feet",
  wear_suit: "icons/mob/suit", w_uniform: "icons/mob/uniform", s_store: "icons/mob/belt_mirror",
  handcuffed: "icons/mob/mob", legcuffed: "icons/mob/mob",
};

/** Draw order of worn stuff, low = under */
const WORN_LAYER: Partial<Record<SlotName, number>> = {
  w_uniform: 4, wear_id: 5, gloves: 6, shoes: 7, ears: 8, wear_suit: 9, glasses: 10, belt: 11, s_store: 12,
  back: 13, neck: 13.5, wear_mask: 15, head: 16, handcuffed: 17, legcuffed: 17,
};

export const ALL_SLOTS: SlotName[] = ["w_uniform", "wear_suit", "shoes", "gloves", "ears", "glasses", "wear_mask", "head", "neck", "back", "belt", "wear_id", "l_store", "r_store", "s_store", "handcuffed", "legcuffed"];

// ---- carbon ----
/** DISGUST_LEVEL_MAXEDOUT */
const DISGUST_LEVEL_MAXEDOUT = 150;

export class Carbon extends Living {
  /** last_mind: the last mind to control this body, for blood-based cloning */
  lastMind: Mind | null = null;
  /** attack_drone(): so we don't call the carbon's attack_hand() */
  override attackDrone(_user: Mob) {}

  /** attackby(): the surgery under way takes a help or disarm click first */
  override attackBy(I: Item, user: Mob): boolean | Promise<boolean> {
    if (Living.surgeryStep(user, this, () => void super.attackBy(I, user))) return true;
    return super.attackBy(I, user);
  }

  /** attack_hand(): the surgery under way takes a help or disarm click */
  override attackHand(user: Mob): boolean {
    return Living.surgeryStep(user, this, () => {});
  }

  /** The changeling's chosen sting, if this carbon's mind has one ready; set by antag/changeling.ts */
  static chosenStingOf: (C: Carbon) => { tryToSting(user: Mob, target: Mob): Promise<void> } | null = () => null;

  /** A changeling with a sting ready stings another carbon on a middle or alt click */
  private stingClick(A: Atom): boolean {
    if (this.stat || !this.mind || !(A instanceof Carbon) || A === this) return false;
    const sting = Carbon.chosenStingOf(this);
    if (!sting) return false;
    void sting.tryToSting(this, A);
    this.nextClick = Date.now() + 500;
    return true;
  }

  /** MiddleClickOn(): sting, or swap hands */
  override middleClickOn(A: Atom) {
    if (this.stingClick(A)) return;
    this.swapHand();
  }

  /** AltClickOn(): sting, or the usual alt click */
  override altClickOn(A: Atom) {
    if (this.stingClick(A)) return;
    super.altClickOn(A);
  }

  /** toggle_throw_mode(): not while out cold or dead */
  toggleThrowMode() {
    if (this.stat) return;
    if (this.throwMode) this.throwModeOff();
    else this.throwModeOn();
  }
  /** throw_mode_off() */
  throwModeOff() {
    this.throwMode = false;
    this.updateHud();
  }
  /** throw_mode_on() */
  throwModeOn() {
    this.throwMode = true;
    this.updateHud();
  }
  /** throw_impact(): thrown into a wall, or into someone, hurts (not when an unhacked cyborg did the throwing) */
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const result = super.throwImpact(hitAtom, TT);
    const thrower = TT?.thrower as (Atom & { emagged?: boolean }) | null;
    const hurt = !(thrower?.isType("/mob/living/silicon/robot") && !thrower.emagged);
    if (hitAtom.density && hitAtom.isType("/turf") && hurt) {
      this.paralyze(20);
      takeBodypartDamage(this, 10, 0, 0, true, null, true);
    }
    if (hitAtom instanceof Carbon && hitAtom !== this) {
      if (hitAtom.movementType & MovementType.Flying) return result;
      if (hurt) {
        takeBodypartDamage(hitAtom, 10, 0, 0, true, null, true);
        takeBodypartDamage(this, 10, 0, 0, true, null, true);
        hitAtom.paralyze(20);
        this.paralyze(20);
        this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} crashes into ${escapeHtml(hitAtom.name)}, knocking them both over!</span>`, `<span class='userdanger'>You violently crash into ${escapeHtml(hitAtom.name)}!</span>`);
      }
      this.playSound("sound/weapons/punch1.ogg", 50, true);
    }
    return result;
  }

  /** throw_item(): throw what's in hand, or whoever is held in an aggressive grab */
  override throwItem(target: Atom | null) {
    super.throwItem(target);
    this.throwModeOff();
    if (!target || !this.loc?.isType("/turf")) return;
    if (target.isType("/obj/screen")) return;
    let thrownThing: Movable | null = null;
    const I = this.getActiveHeld();
    if (!I) {
      if (this.pulling instanceof Living && this.grabState >= GRAB_AGGRESSIVE) {
        const throwableMob = this.pulling;
        if (!throwableMob.buckledTo) {
          thrownThing = throwableMob;
          this.stopPulling();
          // The pacifist lets go gently, and throws them anyway
          if (this.hasTrait(Trait.Pacifism)) this.toChat(`<span class='notice'>You gently let go of ${escapeHtml(throwableMob.name)}.</span>`);
          const startT = this.getTurf(), endT = target.getTurf();
          if (startT && endT) log(LogCategory.Attack, `${this.ckey ?? "npc"}/${this.name} has thrown ${throwableMob.ckey ?? "npc"}/${throwableMob.name} (grab) from (${startT.x},${startT.y},${startT.z}) towards (${endT.x},${endT.y},${endT.z})`);
        }
      }
    } else if (!(I.itemFlags & ABSTRACT) && !(I.itemFlags & NODROP)) {
      thrownThing = I;
      this.dropItem(I);
      if (this.hasTrait(Trait.Pacifism) && I.throwforce) {
        this.toChat(`<span class='notice'>You set ${escapeHtml(I.name)} down gently on the ground.</span>`);
        return;
      }
    }
    if (!thrownThing) return;
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} throws ${escapeHtml(thrownThing.name)}.</span>`, `<span class='danger'>You throw ${escapeHtml(thrownThing.name)}.</span>`);
    log(LogCategory.Attack, `${this.ckey ?? "npc"}/${this.name} has thrown ${thrownThing.name}`);
    this.newtonianMove(dirTo(target.x, target.y, this.x, this.y));
    thrownThing.safeThrowAt(target, thrownThing.throwRange, thrownThing.throwSpeed, this, false, false, null, this.moveForce);
  }

  /** can_catch_item(): throw mode on, an empty hand, and free to move */
  canCatchItem(skipThrowModeCheck = false): boolean {
    if (!skipThrowModeCheck && !this.throwMode) return false;
    if (this.getActiveHeld()) return false;
    if (!this.canMove()) return false;
    return !this.restrained();
  }

  /** hitby(): a thrown item lying in reach of an empty hand gets caught instead */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (!skipcatch && this.canCatchItem() && AM instanceof Item && AM.loc?.isType("/turf")) {
      AM.attackHand(this);
      if (this.getActiveHeld() === AM) {
        this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} catches ${escapeHtml(AM.name)}!</span>`, `<span class='userdanger'>You catch ${escapeHtml(AM.name)} in mid-air!</span>`);
        this.throwModeOff();
        return true;
      }
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  /** handle_breathing() does anything at all */
  needsToBreathe(): boolean {
    return true;
  }
  /** flash_act(): the eyes take damage from a flash they aren't protected against */
  /** carbon/death(): breathing stops, and the death gasp unless gibbed */
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    this.silent = 0;
    this.losebreath = 0;
    if (!gibbed) this.emote("deathgasp", false);
    super.death(gibbed);
  }
  override flashAct(intensity = 1, overrideBlindnessCheck = false, affectSilicon = false, visual = false): boolean {
    const C = this as unknown as Human;
    if (C.species?.traits?.includes?.("noflash" as Trait) || this.hasTrait("noflash" as Trait)) return false;
    const eyes = this.contents.find((o) => (o as Item & { slot?: string; owner?: unknown }).slot === "eye_sight" && (o as Item & { owner?: unknown }).owner === this) as (Item & { damage: number; maxHealth: number; applyDamage(n: number): void }) | undefined;
    // Can't flash what can't see
    if (!eyes) return false;
    const flashed = super.flashAct(intensity, overrideBlindnessCheck, affectSilicon, visual);
    const damage = intensity - this.flashProtection();
    if (flashed) {
      if (visual) return true;
      if (damage === 1) {
        this.toChat("<span class='warning'>Your eyes sting a little.</span>");
        if (Math.random() < 0.4) eyes.applyDamage(1);
      } else if (damage === 2) {
        this.toChat("<span class='warning'>Your eyes burn.</span>");
        eyes.applyDamage(2 + Math.floor(Math.random() * 3));
      } else if (damage >= 3) {
        this.toChat("<span class='warning'>Your eyes itch and burn severely!</span>");
        eyes.applyDamage(12 + Math.floor(Math.random() * 5));
      }
      if (eyes.damage > 10) {
        this.eyeBlind = Math.max(this.eyeBlind, damage);
        this.blurEyes(damage * (3 + Math.floor(Math.random() * 4)));
        if (eyes.damage > 20) {
          if (Math.random() * 100 < eyes.damage - 20) {
            if (!this.hasTrait("nearsight" as Trait)) this.toChat("<span class='warning'>Your eyes start to burn badly!</span>");
            this.becomeNearsighted("eye_damage");
          } else if (Math.random() * 100 < eyes.damage - 25) {
            if (!this.hasTrait(Trait.Blind)) this.toChat("<span class='warning'>You can't see anything!</span>");
            eyes.applyDamage(eyes.maxHealth);
          }
        } else this.toChat("<span class='warning'>Your eyes are really starting to hurt. This can't be good for you!</span>");
      }
      // A light-bane devil's spells go back to cooldown
      world.events.emit("eyesFlashed", this, damage, -500);
      return true;
    }
    if (damage === 0) {
      // Just enough protection
      if (Math.random() < 0.2) this.toChat("<span class='notice'>Something bright flashes in the corner of your vision!</span>");
      world.events.emit("eyesFlashed", this, 0, 0);
    }
    return false;
  }

  /** soundbang_act(): ear protection (and earmuffs and the like) take some of the bang; the rest stuns and deafens */
  override soundbangAct(intensity = 1, stunPwr = 20, damagePwr = 5, deafenPwr = 15): number {
    // COMSIG_CARBON_SOUNDBANG: the earprotection component on worn gear
    const reflist = { intensity };
    world.events.emit("carbonSoundbang", this, reflist);
    intensity = reflist.intensity;
    const earSafety = this.getEarProtection();
    const ears = this.contents.find((o) => (o as Item & { slot?: string; owner?: unknown }).slot === "ears" && (o as Item & { owner?: unknown }).owner === this) as (Item & { damage: number; maxHealth: number; adjustEarDamage(a: number, b: number): void }) | undefined;
    const effectAmount = intensity - earSafety;
    if (effectAmount > 0) {
      if (stunPwr) this.paralyze(stunPwr * effectAmount);
      if (ears && (deafenPwr || damagePwr)) {
        ears.adjustEarDamage(damagePwr * effectAmount, deafenPwr * effectAmount);
        if (ears.damage >= 15) {
          this.toChat("<span class='warning'>Your ears start to ring badly!</span>");
          if (Math.random() * 100 < ears.damage - 5) {
            this.toChat("<span class='userdanger'>You can't hear anything!</span>");
            // Earmuffs, inacusiate, or a replacement
            ears.damage = Math.min(ears.damage, ears.maxHealth);
          }
        } else if (ears.damage >= 5) this.toChat("<span class='warning'>Your ears start to ring!</span>");
        this.client?.sendSound({ file: "sound/weapons/flash_ring.ogg", volume: 100 });
      }
      return effectAmount;
    }
    return 0;
  }

  /** get_ear_protection(): no ears, nothing to hurt */
  override getEarProtection(): number {
    const E = this.contents.find((o) => (o as Item & { slot?: string; owner?: unknown }).slot === "ears" && (o as Item & { owner?: unknown }).owner === this) as (Item & { bangProtect?: number }) | undefined;
    if (!E) return Infinity;
    return super.getEarProtection() + (E.bangProtect ?? 0);
  }
  override type = "/mob/living/carbon";

  // ---- bodyparts (carbon.dm create_bodyparts, damage_procs.dm) ----
  /** The carbon's limbs. Its brute, burn and stamina damage live on them */
  private _bodyparts: Bodypart[] = [];
  get bodyparts(): Bodypart[] {
    return this._bodyparts;
  }
  /** The typetree's list of bodypart paths shares the name; only real limbs are taken */
  set bodyparts(v: Bodypart[]) {
    if (Array.isArray(v) && v.every((B) => B instanceof Bodypart)) this._bodyparts = v;
  }

  override initialize() {
    // create_bodyparts(): the typetree lists the limbs this kind of carbon is made with
    const raw = resolvedVars(this.type).bodyparts;
    const paths = (Array.isArray(raw) ? raw : []).map((x) => (typeof x === "string" ? x : (x as { $type?: string })?.$type)).filter((x): x is string => !!x);
    this.bodyparts = [];
    createBodyparts(this, paths);
    super.initialize();
  }

  /** The zones (head, arms and legs) this carbon has no limb in. A view: change limbs with the bodypart procs */
  get missingLimbs(): ReadonlySet<string> {
    const have = new Set(this.bodyparts.map((B) => B.bodyZone));
    return new Set(["head", "l_arm", "r_arm", "l_leg", "r_leg"].filter((z) => !have.has(z)));
  }
  /** The zones with a robotic limb in them. A view: change limbs with the bodypart procs */
  get roboticLimbs(): ReadonlySet<string> {
    return new Set(this.bodyparts.filter((B) => B.status === BODYPART_ROBOTIC).map((B) => B.bodyZone));
  }
  override getNumLegs(checkDisabled = true) {
    return this.bodyparts.filter((B) => (B.bodyZone === "l_leg" || B.bodyZone === "r_leg") && (!checkDisabled || !B.disabled)).length;
  }
  override getNumArms(checkDisabled = true) {
    return this.bodyparts.filter((B) => (B.bodyZone === "l_arm" || B.bodyZone === "r_arm") && (!checkDisabled || !B.disabled)).length;
  }
  /** update_mobility(): no arms and no legs, no moving */
  override canMove() {
    return super.canMove() && (this.getLegIgnore() || this.getNumArms() > 0 || this.getNumLegs() > 0);
  }
  /** get_bodypart() */
  getBodypart(zone: string): Bodypart | null {
    return getBodypart(this, zone);
  }

  override getBruteLoss() {
    let amount = 0;
    for (const BP of this.bodyparts) amount += BP.bruteDam;
    return Math.round(amount * 10) / 10;
  }
  override getFireLoss() {
    let amount = 0;
    for (const BP of this.bodyparts) amount += BP.burnDam;
    return Math.round(amount * 10) / 10;
  }
  override getStaminaLoss() {
    let amount = 0;
    for (const BP of this.bodyparts) amount += Math.round(BP.staminaDam * BP.stamDamageCoeff * 10) / 10;
    return Math.round(amount * 10) / 10;
  }
  /** adjustBruteLoss(): damage spreads over the limbs; healing mends only organic limbs unless told otherwise */
  override adjustBruteLoss(amount: number, update = true, forced = false, requiredStatus: number | null = null) {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    if (amount > 0) takeOverallDamage(this, amount, 0, 0, update, requiredStatus);
    else healOverallDamage(this, -amount, 0, 0, requiredStatus ?? BODYPART_ORGANIC, update);
    return amount;
  }
  override adjustFireLoss(amount: number, update = true, forced = false, requiredStatus: number | null = null) {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    if (amount > 0) takeOverallDamage(this, 0, amount, 0, update, requiredStatus);
    else healOverallDamage(this, 0, -amount, 0, requiredStatus ?? BODYPART_ORGANIC, update);
    return amount;
  }
  override adjustStaminaLoss(amount: number, update = true, forced = false) {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    if (amount > 0) takeOverallDamage(this, 0, 0, amount, update);
    else healOverallDamage(this, 0, 0, -amount, null, update);
    return amount;
  }
  /** setStaminaLoss() */
  setStaminaLoss(amount: number) {
    const diff = amount - this.getStaminaLoss();
    if (diff) this.adjustStaminaLoss(diff);
  }
  /** apply_damage(): brute, burn and stamina land on the limb aimed at (a random one if none) */
  override applyDamage(amount: number, kind: DamageKind = "brute", zone: string | null = null, blocked = 0): number {
    if (kind !== "brute" && kind !== "burn" && kind !== "fire" && kind !== "stamina") return super.applyDamage(amount, kind, zone, blocked);
    const hitPercent = (100 - Math.min(100, blocked)) / 100;
    if (!amount || hitPercent <= 0) return 0;
    let BP = this.bodyparts.length ? getBodypart(this, checkZone(zone ?? ranZone(null))) : null;
    if (!BP && this.bodyparts.length) BP = this.bodyparts[0];
    const dmg = amount * hitPercent;
    if (BP) {
      if (kind === "brute") BP.receiveDamage(dmg, 0);
      else if (kind === "stamina") BP.receiveDamage(0, 0, dmg);
      else BP.receiveDamage(0, dmg);
      this.updateIcon();
    } else if (kind === "brute") this.adjustBruteLoss(dmg);
    else if (kind === "stamina") this.adjustStaminaLoss(dmg);
    else this.adjustFireLoss(dmg);
    world.events.emit("damageApplied", this, kind, dmg, zone);
    return dmg;
  }
  /** fully_heal(): every limb mended; an admin heal grows back lost limbs too */
  override fullyHeal(admin = false) {
    if (admin) regenerateLimbs(this);
    for (const BP of this.bodyparts) BP.healDamage(Infinity, Infinity, Infinity, null, false);
    super.fullyHeal(admin);
  }

  /** carbon/electrocute_act: shocks pass along grabs, stun, jitter, then a second stun */
  override electrocuteAct(shockDamage: number, source: { name: string } | string, siemensCoeff = 1, safety = false, override = false, teslaShock = false, illusion = false, stun = true): number | false {
    const dealt = super.electrocuteAct(shockDamage, source, siemensCoeff, safety, override, teslaShock, illusion, stun);
    if (!dealt) return dealt;
    if (this.pulling instanceof Carbon && !illusion && source !== this.pulling) this.pulling.electrocuteAct(shockDamage * 0.75, this, 1, false, override, false, illusion, stun);
    if (this.pulledBy instanceof Carbon && !illusion && source !== this.pulledBy) this.pulledBy.electrocuteAct(shockDamage * 0.75, this, 1, false, override, false, illusion, stun);
    const shouldStun = (!teslaShock || siemensCoeff > 0.5) && stun;
    if (shouldStun) this.paralyze(40);
    this.jitteriness += 1000;
    this.stuttering += 2;
    this.addTimer(() => {
      this.jitteriness = Math.max(this.jitteriness - 990, 10);
      if (shouldStun) this.paralyze(60);
    }, 20);
    return dealt;
  }
  override dextrous = true;
  handcuffed: Item | null = null;
  legcuffed: Item | null = null;
  /** uncuff(): handcuffs and legcuffs fall to the floor */
  uncuff(): void {
    for (const cuffs of [this.handcuffed, this.legcuffed]) {
      if (!cuffs) continue;
      this.unequip(cuffs, true);
      cuffs.forceMove(this.getTurf());
    }
  }
  /** Breath stuff */
  losebreath = 0;
  /** failed_last_breath: breathe again next tick rather than waiting four */
  failedLastBreath = false;
  /** co2overloadtime: when they started breathing too much carbon dioxide */
  co2overloadtime = 0;
  /** update_sight(): set by medical/internal_organs/eyes.ts */
  static updateSightHook: ((C: Carbon) => void) | null = null;
  override updateSight() {
    Carbon.updateSightHook?.(this);
  }
  /** handle_organs(): set by medical/organs.ts */
  static handleOrgansHook: ((C: Carbon) => void) | null = null;
  /** Set by antag/changeling.ts: handle_changeling() */
  static handleChangelingHook: ((c: Carbon, seconds: number) => void) | null = null;
  /** The carbon's ears, set by medical/internal_organs/ears.ts: deafness is theirs */
  static earsOf: ((C: Carbon) => { deaf: number } | null) | null = null;
  /** can_hear(): only with ears that aren't deafened. No ears, no hearing */
  override get earDeaf() {
    if (!Carbon.earsOf) return this._earDeaf;
    return Carbon.earsOf(this)?.deaf ?? 1;
  }
  override set earDeaf(v: number) {
    const E = Carbon.earsOf?.(this);
    if (E) E.deaf = Math.max(0, v);
    else this._earDeaf = v;
  }
  override tickDeafness() {}
  /** The internals tank we're breathing from */
  internal: Item | null = null;
  /** What's in your bloodstream (and stomach, the original didn't bother separating them in 2019 either) */
  reagents = new Reagents(1000, this);
  /** metabolism_efficiency: how fast reagents are used up; medicines stay longer with a better metabolism */
  metabolismEfficiency = 1;
  /** Gets added to by gross food. Too much = puke */
  disgust = 0;
  /** How high this carbon is */
  druggy = 0;
  /** blood_volume, in cl: 560 is normal */
  bloodVolume = 560;

  /** adjust_drugginess() */
  override adjustDrugginess(amount: number) {
    this.druggy = Math.max(this.druggy + amount, 0);
    if (this.druggy) {
      this.throwAlert("high", "/obj/screen/alert/high");
      world.events.emit("moodEvent", this, "high", "high");
    } else {
      this.clearAlert("high");
      world.events.emit("clearMoodEvent", this, "high");
    }
  }
  /** set_drugginess() */
  override setDrugginess(amount: number) {
    this.druggy = Math.max(amount, 0);
    if (this.druggy) this.throwAlert("high", "/obj/screen/alert/high");
    else this.clearAlert("high");
  }
  /** adjust_disgust() */
  adjustDisgust(amount: number) {
    this.disgust = Math.min(Math.max(this.disgust + amount, 0), DISGUST_LEVEL_MAXEDOUT);
  }
  /** set_disgust() */
  setDisgust(amount: number) {
    this.disgust = Math.min(Math.max(amount, 0), DISGUST_LEVEL_MAXEDOUT);
  }

  /** carbon/could_speak_in_language: the tongue decides; without one only TONGUELESS_SPEECH languages work */
  override couldSpeakLanguage(id: string): boolean {
    // undefined: this body has no organ tracking, so assume its natural tongue. null: the tongue is gone
    let tongue = Carbon.tongueOf?.(this);
    if (tongue === undefined) tongue = this.isType("/mob/living/carbon/alien") ? "/obj/item/organ/tongue/alien" : "/obj/item/organ/tongue";
    if (tongue) return Carbon.tongueRule?.(tongue, id) ?? true;
    return ((Movable.languageInfo?.flags(id) ?? 0) & 2) !== 0;
  }
  /** Set by game/languages.ts and medical/organs.ts to avoid import cycles */
  static tongueRule: ((tongueType: string, language: string) => boolean) | null = null;
  static tongueOf: ((c: Carbon) => string | null | undefined) | null = null;

  /** blob_act() */
  override blobAct(_B: Atom | null): unknown {
    if (this.stat === Stat.Dead) return undefined;
    this.toChat("<span class='userdanger'>The blob attacks!</span>");
    this.adjustBruteLoss(10);
    return undefined;
  }

  /**
   * carbon/Life(): the organs first (the liver metabolizes reagents, the stomach digests, the heart beats), then
   * the living Life() with breathing and the environment
   */
  override life(seconds: number) {
    const inStasis = !!(this as Carbon & { stasisFrom?: unknown }).stasisFrom;
    if (!inStasis && this.stat !== Stat.Dead) Carbon.handleOrgansHook?.(this);
    super.life(seconds);
    if (this.destroyed) return;
    if (this.stat === Stat.Dead) loadCorpseRot(this);
    // handle_changeling(): a changeling's chemicals come back, dead or alive
    Carbon.handleChangelingHook?.(this, seconds);
    if (this.stat === Stat.Dead) return;
    // handle_status_effects(): drowsiness wears off faster while resting
    if (this.drowsyness) {
      const restingpwr = 1 + 4 * (this.resting ? 1 : 0);
      this.drowsyness = Math.max(this.drowsyness - restingpwr * (seconds / 2), 0);
      this.blurEyes(2);
      if (prob(5 * (seconds / 2))) {
        this.sleeping(20 + this.amountSleeping());
        this.unconscious(100);
      }
    }
    // Per-life effects that other modules hang off the carbon's Life() (hallucinations, banes, holy water)
    world.events.emit("metabolize", this, seconds);
  }

  override hasHands() {
    return true;
  }
  override restrained(ignoreGrab = false) {
    return !!this.handcuffed || (!ignoreGrab && this.pulledBy instanceof Living && this.pulledBy.grabState >= GRAB_AGGRESSIVE);
  }

  /** The internals button. Hooks a tank up to your breath mask (or sealed helmet) */
  toggleInternals() {
    if (this.internal) {
      this.internal = null;
      this.toChat("<span class='notice'>You are no longer running on internals.</span>");
      this.updateHud();
      return;
    }
    const h = this as unknown as Human;
    const mask = h.slots?.wear_mask as any;
    const helmet = h.slots?.head as any;
    // MASKINTERNALS = 8, STOPSPRESSUREDAMAGE = 2 (original clothing_flags)
    if (!((mask?.clothingFlags & 8) || (helmet?.clothingFlags & 2) || this.contents.some((o) => o.isType("/obj/item/organ/cyberimp/mouth/breathing_tube")))) {
      this.toChat("<span class='warning'>You are not wearing an internals mask!</span>");
      return;
    }
    // Hands first, then back, belt, suit storage, pockets. Same order as the original
    const candidates = [this.getActiveHeld(), this.getInactiveHeld(), h.slots?.back, h.slots?.belt, h.slots?.s_store, h.slots?.l_store, h.slots?.r_store];
    const tank = candidates.find((i) => i && (i as any).air && i.isType("/obj/item/tank"));
    if (!tank) {
      this.toChat("<span class='warning'>You don't have a tank!</span>");
      return;
    }
    this.internal = tank;
    this.toChat(`<span class='notice'>You are now running on internals from ${escapeHtml(tank.name)}.</span>`);
    this.updateHud();
  }

  /** carbon/gib(): whatever's inside bursts out first */
  override gib(noBrain = false, noOrgans = false, noBodyparts = false) {
    const Tsec = this.getTurf();
    for (const M of [...this.contents]) {
      if (!(M instanceof Mob)) continue;
      M.forceMove(Tsec);
      this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} bursts out of ${escapeHtml(this.name)}!</span>`);
    }
    super.gib(noBrain, noOrgans, noBodyparts);
  }
  /** Every internal organ, without importing the organs module */
  private internalOrgans(): (Item & { slot: string; zone: string; remove(C: Carbon): void })[] {
    return this.contents.filter((c) => c.isType("/obj/item/organ") && (c as Item & { owner?: unknown }).owner === this) as (Item & { slot: string; zone: string; remove(C: Carbon): void })[];
  }
  /** carbon/harvest(): butchering pulls out about half the organs */
  override harvest(user: Atom | null) {
    if (this.destroyed) return;
    let organsAmt = 0;
    for (const O of this.internalOrgans()) {
      if (!prob(50)) continue;
      organsAmt++;
      O.remove(this);
      O.forceMove(this.getTurf());
    }
    if (organsAmt && user instanceof Mob) user.toChat(`<span class='notice'>You retrieve some of ${escapeHtml(this.name)}'s internal organs!</span>`);
  }
  /** spew_organ(): organs thrown up and out the way they're facing */
  spewOrgan(power = 5, amt = 1) {
    for (let i = 0; i < amt; i++) {
      const organs = this.internalOrgans();
      // Out of organs
      if (!organs.length) break;
      const guts = pick(organs);
      const T = this.getTurf();
      guts.remove(this);
      guts.forceMove(T);
      guts.throwAt(edgeTarget(guts, this.dir), power, 4, this);
    }
  }
  /**
   * carbon/spill_organs(): with the limbs flying, only the chest's and groin's organs spill (the rest go with their
   * limbs); with no limbs to fly, every organ does. no_brain and no_organs delete them instead
   */
  override spillOrgans(noBrain = false, noOrgans = false, noBodyparts = false) {
    const Tsec = this.getTurf();
    const fling = (O: Item & { remove(C: Carbon): void }) => {
      O.remove(this);
      O.forceMove(Tsec);
      O.throwAt(edgeTarget(this, pick(ALL_DIRS)), rand(1, 3), 5);
    };
    const isBrain = (O: Item) => O.isType("/obj/item/organ/brain");
    if (!noBodyparts) {
      if (noOrgans) {
        // So the organs don't get transferred inside the bodyparts we'll drop
        for (const O of this.internalOrgans()) if (noBrain || !isBrain(O)) O.qdel();
      } else {
        // Every bodypart but the chest drops, so only the organs in it need spilling
        for (const O of this.internalOrgans()) {
          if (noBrain && isBrain(O)) {
            // So the brain isn't transferred to the head when the head drops
            O.qdel();
            continue;
          }
          if (checkZone(O.zone) === BODY_ZONE_CHEST) fling(O);
        }
      }
      return;
    }
    for (const O of this.internalOrgans()) {
      if ((noBrain && isBrain(O)) || (noOrgans && !isBrain(O))) {
        O.qdel();
        continue;
      }
      fling(O);
    }
  }
  /** carbon/spread_bodyparts(): every limb drops off and flies a few tiles */
  override spreadBodyparts() {
    for (const BP of [...this.bodyparts]) {
      BP.dropLimb();
      BP.throwAt(edgeTarget(this, pick(ALL_DIRS)), rand(1, 3), 5);
    }
  }

  /** carbon/damage_clothes(): half the damage to the outermost thing on the head */
  damageClothes(damageAmount: number, damageType: "brute" | "burn" = "brute", damageFlag: ArmorType = "melee", defZone: string | null = null) {
    if (damageType !== "brute" && damageType !== "burn") return;
    damageAmount *= 0.5;
    if (!defZone || defZone === "head") {
      const slots = (this as Carbon & { slots?: Record<string, Item | null | undefined> }).slots ?? {};
      const hitClothes = slots.head ?? slots.neck ?? slots.wear_mask ?? null;
      hitClothes?.takeDamage(damageAmount, damageType, damageFlag, false);
    }
  }

  /** carbon/get_permeability_protection(): the best cover on each body zone, averaged over the zones */
  override getPermeabilityProtection(): number {
    const zones = ["HANDS", "CHEST", "GROIN", "LEGS", "FEET", "ARMS", "HEAD"].map((z) => define<number>(z) ?? 0);
    const tally = new Map<number, number>();
    const slots = (this as Carbon & { slots?: Record<string, Item | null | undefined> }).slots ?? {};
    for (const I of Object.values(slots)) {
      if (!I) continue;
      for (const zone of zones) if (I.bodyPartsCovered & zone) tally.set(zone, Math.max(1 - I.permeabilityCoefficient, tally.get(zone) ?? 0));
    }
    let protection = 0;
    for (const v of tally.values()) protection += v;
    return protection / zones.length;
  }

  /** is_mouth_covered(): a helmet or mask over the mouth */
  isMouthCovered(headOnly = false, maskOnly = false): boolean {
    const MASKCOVERSMOUTH = 1 << 3, HEADCOVERSMOUTH = 1 << 4;
    const S = (this as Carbon & { slots?: Record<string, Item | null> }).slots;
    const head = S?.head ?? null;
    const mask = S?.wear_mask ?? (this as Carbon & { wearMask?: Item | null }).wearMask ?? null;
    return (!maskOnly && !!head && !!(head.flagsCover & HEADCOVERSMOUTH)) || (!headOnly && !!mask && !!(mask.flagsCover & MASKCOVERSMOUTH));
  }

  /** is_eyes_covered(): the helmet, mask or glasses over the eyes, if any */
  isEyesCovered(checkGlasses = true, checkHead = true, checkMask = true): Item | null {
    const GLASSESCOVERSEYES = 1 << 0, MASKCOVERSEYES = 1 << 1, HEADCOVERSEYES = 1 << 2;
    const S = (this as Carbon & { slots?: Record<string, Item | null> }).slots;
    const head = S?.head ?? null;
    const mask = S?.wear_mask ?? null;
    const glasses = S?.glasses ?? null;
    if (checkHead && head && head.flagsCover & HEADCOVERSEYES) return head;
    if (checkMask && mask && mask.flagsCover & MASKCOVERSEYES) return mask;
    if (checkGlasses && glasses && glasses.flagsCover & GLASSESCOVERSEYES) return glasses;
    return null;
  }

  /**
   * carbon/vomit(): throw up, `distance` tiles ahead (projectile vomiting). With an empty stomach it is only dry
   * heaving; with the mouth covered it goes all over yourself. Vomiting blood hurts unless `harm` is off.
   */
  vomit(lostNutrition = 10, blood = false, stun = true, distance = 1, message = true, toxic = false, harm = true, force = false): boolean {
    void toxic;
    if ((this.hasTrait(Trait.NoHunger) || this.hasTrait("toxinlover" as Trait)) && !force) return true;
    const self = this as Carbon & { nutrition?: number };
    if ((self.nutrition ?? 400) < 100 && !blood) {
      if (message) this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} dry heaves!</span>`, "<span class='userdanger'>You try to throw up, but there's nothing in your stomach!</span>");
      if (stun) this.paralyze(200);
      return true;
    }
    if (this.isMouthCovered()) {
      if (message) {
        this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} throws up all over ${pThem(this)}self!</span>`, "<span class='userdanger'>You throw up all over yourself!</span>");
        world.events.emit("vomited", this, true);
      }
      distance = 0;
    } else if (message) {
      this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} throws up!</span>`, "<span class='userdanger'>You throw up!</span>");
      world.events.emit("vomited", this, false);
    }
    if (stun) this.paralyze(80);
    this.getTurf()?.playSound("sound/effects/splat.ogg", 50, true);
    let T = this.getTurf();
    if (!blood) {
      if (self.nutrition !== undefined) self.nutrition = Math.max(0, self.nutrition - lostNutrition);
      this.adjustToxLoss(-3);
    }
    for (let i = 0; i <= distance; i++) {
      if (blood) {
        if (T) world.events.emit("addSplatterFloor", this, T, false);
        if (harm) this.adjustBruteLoss(3);
      } else if (this.reagents.has("/datum/reagent/consumable/ethanol/blazaam")) {
        if (T) world.events.emit("addVomitFloor", T, this, VOMIT_PURPLE);
      } else if (T) {
        // The original always passes VOMIT_TOXIC here, whatever the toxic argument says
        world.events.emit("addVomitFloor", T, this, VOMIT_TOXIC);
      }
      T = T?.getStep(this.dir) ?? null;
      if (!T || isBlockedTurf(T)) break;
    }
    return true;
  }
}

/** p_them() */
function pThem(A: Atom): string {
  const g = (A as Atom & { gender?: string }).gender;
  return g === "male" ? "him" : g === "female" ? "her" : g === "neuter" ? "it" : "them";
}
/** add_vomit_floor() looks */
export const VOMIT_TOXIC = 1, VOMIT_PURPLE = 2;
/** is_blocked_turf(): a dense turf, or anything dense on it */
export function isBlockedTurf(T: Turf, excludeMobs = false): boolean {
  if (T.density) return true;
  for (const A of T.contents) if (A.density && (!excludeMobs || !(A instanceof Mob))) return true;
  return false;
}

// ---- human ----
/** FIRE_SUIT_MAX_TEMP_PROTECT and FIRE_HELM_MAX_TEMP_PROTECT: the heat firesuits and fire helmets are rated to */
const FIRE_SUIT_MAX_TEMP_PROTECT = 30000;
const FIRE_HELM_MAX_TEMP_PROTECT = 30000;
/** THERMAL_PROTECTION_HEAD: the head's share of the body */
const THERMAL_PROTECTION_HEAD = 0.3;

export class Human extends Carbon {
  override isLiterate(): boolean {
    return true;
  }
  override canHoldItems() {
    return true;
  }
  override isAdvancedToolUser() {
    return !this.hasTrait(Trait.MonkeyLike);
  }
  /** can_use_guns(): fingers that fit the trigger guard, and the will to fire */
  override canUseGuns(G: Item): boolean {
    const ok = super.canUseGuns(G);
    if (G.triggerGuard === TRIGGER_GUARD_NORMAL && this.hasTrait(Trait.ChunkyFingers)) {
      this.toChat("<span class='warning'>Your meaty finger is much too large for the trigger guard!</span>");
      return false;
    }
    if (this.hasTrait(Trait.NoGuns)) {
      this.toChat("<span class='warning'>You can't bring yourself to use a ranged weapon!</span>");
      return false;
    }
    return ok;
  }
  /** handle_heart(): set by medical/internal_organs/heart.ts */
  static handleHeartHook: ((H: Human) => void) | null = null;
  /** Crossed(): a MULEbot driving onto someone runs them over */
  override crossed(AM: Movable, oldLoc: Atom | null) {
    const MB = AM as Atom & { runOver?(H: Human): void };
    if (AM.isType("/mob/living/simple_animal/bot/mulebot") && MB.runOver) MB.runOver(this);
    super.crossed(AM, oldLoc);
  }
  /** blob_act(): a hit on the chest, a hand or a leg, through melee armor */
  override blobAct(_B: Atom | null): unknown {
    if (this.stat === Stat.Dead) return undefined;
    this.toChat("<span class='userdanger'>The blob attacks you!</span>");
    const zone = ranZone(pick(["chest", "l_hand", "r_hand", "l_leg", "r_leg"]));
    this.applyDamage(5, "brute", zone, this.getArmor(zone, "melee"));
    return undefined;
  }

  /** The /datum/species type of this human's species */
  speciesPath() {
    return speciesPath(this.speciesId);
  }
  /** get_leg_ignore(): a flying or floating human doesn't need legs */
  override getLegIgnore() {
    return !!(this.movementType & MovementType.Flying);
  }
  /** human/experience_pressure_difference(): the wind howls; no-slip shoes keep you planted */
  override experiencePressureDifference(pressureDifference: number, direction: number, pressureResistanceProbDelta = 0) {
    this.playSound("sound/effects/space_wind.ogg", 50, true);
    const S = this.slots.shoes as (Item & { clothingFlags?: number }) | null;
    if (S && S.isType("/obj/item/clothing") && Number(S.clothingFlags ?? 0) & 16) return;
    super.experiencePressureDifference(pressureDifference, direction, pressureResistanceProbDelta);
  }
  override type = "/mob/living/carbon/human";

  /** physiology.siemens_coeff: how well electricity goes through them (teslium doubles it) */
  siemensMod = 1;

  /** human/electrocute_act: the gloves (and for tesla bolts, the suit) decide the siemens coefficient */
  override electrocuteAct(shockDamage: number, source: { name: string } | string, siemensCoeff = 1, safety = false, override = false, teslaShock = false, illusion = false, stun = true): number | false {
    const gloves = this.slots.gloves as (Item & { siemensCoefficient: number }) | null | undefined;
    const suit = this.slots.wear_suit as (Item & { siemensCoefficient: number }) | null | undefined;
    if (teslaShock) {
      if (gloves && gloves.siemensCoefficient <= 0) siemensCoeff -= 0.5;
      if (suit) {
        if (suit.siemensCoefficient === -1) siemensCoeff -= 1;
        else if (suit.siemensCoefficient <= 0) siemensCoeff -= 0.95;
      }
      siemensCoeff = Math.max(siemensCoeff, 0);
    } else if (!safety && gloves) siemensCoeff *= gloves.siemensCoefficient;
    siemensCoeff *= this.siemensMod;
    siemensCoeff *= this.species.siemensCoeff ?? 1;
    return super.electrocuteAct(shockDamage, source, siemensCoeff, safety, override, teslaShock, illusion, stun);
  }

  gender: "male" | "female" | "plural" = "male";
  age = 30;
  speciesId = "human";
  species: Species = getSpecies("human");
  skinTone = "caucasian1";
  hairStyle = "Bald";
  hairColor = "#000000";
  /** handle_hair() and handle_mutant_bodyparts() with a forced colour: the revenant's blight tints hair and mutant parts until it is cured */
  forcedColour: string | null = null;
  facialHairStyle = "Shaved";
  facialHairColor = "#000000";
  eyeColor = INITIAL_EYE_COLOR;
  underwear = "Nude";
  undershirt = "Nude";
  socks = "Nude";
  /** Lizard bits (issue #25). Mutant colour tints the body + parts */
  /** player-picked body colour for mutant-coloured species; null = the species default */
  mutantColor: string | null = null;
  features: Record<string, string> = { ...DEFAULT_FEATURES };
  /** dna.species.mutant_bodyparts on this body, once an organ has changed it (null: the species' own) */
  mutantBodyparts: Set<string> | null = null;
  /** hunger. 400 = fed, 0 = starving */
  nutrition = 400;
  /** adjust_nutrition() */
  adjustNutrition(change: number) {
    this.nutrition = Math.max(0, this.nutrition + change);
  }
  /** set_nutrition() */
  setNutrition(change: number) {
    this.nutrition = Math.max(0, change);
  }
  /** makeup. Original lip_style ("lipstick", "spray_face"...) and lip_color */
  lipStyle: string | null = null;
  lipColor: string | null = null;
  /** random_blood_type() */
  bloodType = randomBloodType();
  /** species.exotic_blood, kept per body (an abductor gland can change it): what this body bleeds instead of blood */
  exoticBlood: string | null = null;
  /** get_blood_id() */
  override getBloodId(): string | null {
    if (this.husked) return null;
    if (this.noBlood()) return null;
    if (this.exoticBlood) return this.exoticBlood;
    const v = resolvedVars(this.speciesPath() ?? "/datum/species").exoticBlood;
    const sp = typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null;
    return sp || "/datum/reagent/blood";
  }
  /** job title, set by SSjob */
  job: string | null = null;
  /** account_id: the bank account opened for their job */
  accountId: number | null = null;
  mindRole: string | null = null;
  /** The stuff we're wearing */
  slots: Partial<Record<SlotName, Item | null>> = {};
  /** DNA unique enzymes, for forensics and cloning */
  dnaUE = "";
  fingerprint = "";
  /** quirk names this mob has (roundstart_quirks), see game/quirks.ts */
  quirks: string[] = [];
  /** species liked_food / disliked_food / toxic_food foodtype flags (quirks change these) */
  likedFood = 0;
  dislikedFood = 1024;
  toxicFood = 2048;
  /** set by game/status_effects.ts: the alerts for status effects and traumas */
  static statusAlerts: ((h: Human) => { id: string; icon: string; state: string; name: string; desc: string; dir?: number }[]) | null = null;
  /** set by game/mood.ts: someone's sanity, for the Empath quirk */
  static sanityOf: ((h: Human) => number | undefined) | null = null;
  /** set by game/mood.ts: the mood + sanity HUD icons */
  static moodHud: ((h: Human) => { state: string; color?: string; sanity: string } | null) | null = null;
  /** for the "Unknown" thing when your face is covered */
  faceHidden = false;
  /** Humans who are husked/disfigured */
  husked = false;

  override initialize() {
    super.initialize();
    if (!this.realName || this.realName === "Unknown") this.realName = this.name === "Unknown" ? randomName(this.gender) : this.name;
    this.name = this.realName;
    if (!this.dnaUE) this.dnaUE = randomHex(32);
    if (!this.fingerprint) this.fingerprint = randomHex(32);
    for (const id of this.species.languages) this.grantLanguage(id);
    this.resetFoodPrefs();
    // Organs and anything else that wants to set up a fresh body (medical/organs.ts)
    world.events.emit("humanCreated", this);
    this.updateIcon();
  }

  /** check_weakness(): the species' weakness on top */
  override checkWeakness(weapon: Item, attacker: Mob): number {
    return super.checkWeakness(weapon, attacker) + (this.species?.checkSpeciesWeakness?.(weapon, attacker) ?? 0);
  }
  /** deathsound: set_species() gives the body its species' death sound, played with the death gasp */
  get deathsound(): string | null {
    return this.species?.deathsound ?? null;
  }
  setSpecies(id: string) {
    // species languages are extras on top of what the mob knows; swap the old species' set for the new one
    for (const l of this.species.languages) if (!getSpecies(id).languages.includes(l)) this.removeLanguage(l);
    this.species.onLose?.(this);
    const old = this.species;
    const oldPath = speciesPath(this.speciesId);
    // The species' inherent traits come and go with it
    for (const t of this.species.traits) if (!getSpecies(id).traits.includes(t)) this.traits.delete(t, SPECIES_TRAIT);
    this.speciesId = id;
    this.species = getSpecies(id);
    // A new species brings its own mutant bodyparts; its organs add theirs again
    this.mutantBodyparts = null;
    for (const t of this.species.traits) this.traits.add(t, SPECIES_TRAIT);
    this.species.onGain?.(this);
    for (const l of this.species.languages) this.grantLanguage(l);
    if (this.species.defaultLanguage) this.selectedLanguage = this.species.defaultLanguage;
    this.resetFoodPrefs();
    this.scaleY = this.species.scaleY ?? 1;
    // regenerate_organs(): the species' own eyes and extra organs (medical/organs.ts)
    world.events.emit("speciesChanged", this, old, oldPath);
    this.updateIcon();
  }

  override empAct(severity: number) {
    super.empAct(severity);
    this.species.onEmp?.(this, severity);
  }
  override emagAct(user: Mob | null): boolean {
    return this.species.onEmag?.(this, user) ?? super.emagAct(user);
  }

  /** The DNA vault's per-person changes to species values (S.burnmod, S.armor) */
  burnModOverride: number | null = null;
  /** An ethereal's charge-dependent brutemod */
  bruteModOverride: number | null = null;
  speciesArmorOverride: number | null = null;
  /** physiology.brute_mod */
  bruteMod = 1;
  /** physiology.burn_mod (Fiery Sweat halves it) */
  burnMod = 1;
  /** physiology.damage_resistance, in percent */
  damageResistance = 0;
  /** species/apply_damage: the species' brute and burn modifiers, and the physiology's */
  override applyDamage(amount: number, kind: DamageKind = "brute", zone: string | null = null, blocked = 0): number {
    amount = (amount * (100 - this.damageResistance)) / 100;
    if (kind === "brute") amount *= (this.bruteModOverride ?? this.species.bruteMod) * this.bruteMod;
    else if (kind === "burn" || kind === "fire") amount *= (this.burnModOverride ?? this.species.burnMod) * this.burnMod;
    const dealt = super.applyDamage(amount, kind, zone, blocked);
    if (dealt > 0) world.events.emit("mobDamaged", this, dealt, kind);
    return dealt;
  }

  /** the species' food likes from its /datum/species type (liked_food etc.) */
  resetFoodPrefs() {
    const path = speciesPath(this.speciesId);
    const v = path ? resolvedVars(path) : resolvedVars("/datum/species");
    const num = (x: unknown, d: number) => (typeof x === "number" ? x : x === null ? 0 : d);
    this.likedFood = num(v.likedFood, 0);
    this.dislikedFood = num(v.dislikedFood, 1024);
    this.toxicFood = num(v.toxicFood, 2048);
    world.events.emit("foodPrefsReset", this);
  }

  /** pAI glasses with the universal translator understand everything */
  override understands(language: string | null): boolean {
    return super.understands(language) || !!(this.slots.glasses as { translates?: boolean } | null)?.translates;
  }

  /** Get whatever's in a slot (hands included) */
  getSlot(slot: string): Item | null {
    if (slot === "l_hand") return this.held[0];
    if (slot === "r_hand") return this.held[1];
    return this.slots[slot as SlotName] ?? null;
  }

  override isEquipped(thing: Movable): boolean {
    return thing instanceof Item && this.slotOf(thing) !== null;
  }
  slotOf(item: Item): string | null {
    const hi = this.held.indexOf(item);
    if (hi >= 0) return this.handSlotName(hi);
    for (const s of ALL_SLOTS) if (this.slots[s] === item) return s;
    return null;
  }

  /** All worn + held items */
  allItems(): Item[] {
    const out: Item[] = [];
    for (const h of this.held) if (h) out.push(h);
    for (const s of ALL_SLOTS) {
      const i = this.slots[s];
      if (i) out.push(i);
    }
    return out;
  }

  /** Can this item go in that slot right now? Checks flags, sizes and dependencies */
  canEquip(item: Item, slot: SlotName, silent = false): boolean {
    if (this.slots[slot]) return false;
    const flag = SLOT_FLAG[slot];
    if (!this.species.canWear(slot, item)) return false;
    // species/can_equip: clothing made for, or not for, certain species
    const fit = item as Item & { speciesClothingBlacklist?: string[] | null; speciesClothingWhitelist?: string[] | null };
    if (fit.speciesClothingBlacklist) {
      if (fit.speciesClothingBlacklist.includes(this.speciesId)) return false;
    } else if (fit.speciesClothingWhitelist && !fit.speciesClothingWhitelist.includes(this.speciesId)) return false;
    switch (slot) {
      case "l_store":
      case "r_store":
        if (!this.slots.w_uniform) {
          if (!silent) this.toChat("<span class='warning'>You need a jumpsuit before you can attach this pocket!</span>");
          return false;
        }
        if (item.slotFlags & SLOT_DENYPOCKET) return false;
        return item.wClass <= WEIGHT_CLASS_SMALL || (item.slotFlags & SLOT_POCKET) !== 0;
      case "s_store": {
        const suit = this.slots.wear_suit;
        if (!suit) {
          if (!silent) this.toChat("<span class='warning'>You need a suit before you can attach this item!</span>");
          return false;
        }
        if (item.wClass > WEIGHT_CLASS_BULKY) return false;
        return !!suit.allowedItems?.some((t) => item.isType(t));
      }
      case "wear_id":
      case "belt":
        if (!this.slots.w_uniform && !this.species.noUniformNeeded) {
          if (!silent) this.toChat(`<span class='warning'>You need a jumpsuit before you can attach this ${escapeHtml(item.name)}!</span>`);
          return false;
        }
        return !!flag && (item.slotFlags & flag) !== 0;
      case "handcuffed":
      case "legcuffed":
        return false;
      default:
        return !!flag && (item.slotFlags & flag) !== 0 && item.mobCanEquip(this, slot);
    }
  }

  /** Put an item into a slot. It has to be in our hands or nowhere. Returns success */
  equipToSlot(item: Item, slot: SlotName, force = false): boolean {
    if (!force && !this.canEquip(item, slot)) return false;
    if (this.slots[slot]) return false;
    if (this.isHolding(item)) this.unequip(item, true);
    else if (item.holder === this) this.unequip(item, true);
    item.forceMove(this);
    this.slots[slot] = item;
    item.layer = 20;
    item.equipped(this, slot);
    world.events.emit("itemEquipped", item, this, slot);
    if (slot === "handcuffed") this.handcuffed = item;
    if (slot === "legcuffed") this.legcuffed = item;
    world.events.emit("equipChanged", this);
    this.updateIcon();
    this.updateHud();
    return true;
  }

  /** ; and :e prefixes end up here. See radio.ts */
  talkIntoRadio(text: string, key: string, language: string): boolean {
    return talkIntoRadio(this, text, key, language);
  }

  /** Dragging an item onto a hud slot */
  equipFromDrag(item: Item, slot: string) {
    if (!this.isHolding(item) && item.loc !== this) return;
    if (slot === "l_hand" || slot === "r_hand") {
      const hand = slot === "l_hand" ? 0 : 1;
      if (this.held[hand]) return;
      if (this.slotOf(item)) this.unequip(item, true);
      this.putInHand(item, hand);
      return;
    }
    this.equipToSlot(item, slot as SlotName);
  }

  /** Tries every slot until one works. Used by outfits and "equip" hotkey */
  equipToAppropriateSlot(item: Item): boolean {
    const order: SlotName[] = ["back", "wear_id", "w_uniform", "wear_suit", "wear_mask", "head", "neck", "shoes", "gloves", "ears", "glasses", "belt", "s_store", "l_store", "r_store"];
    for (const s of order) if (this.canEquip(item, s, true) && this.equipToSlot(item, s)) return true;
    return false;
  }

  override unequip(item: Item, silent = false): string | null {
    if (!item) return null;
    const res = { blocked: false };
    world.events.emit("tryUnequip", this, item, res);
    if (res.blocked && !this.destroyed) return null;
    const handSlot = super.unequip(item, silent);
    if (handSlot) return handSlot;
    for (const s of ALL_SLOTS) {
      if (this.slots[s] === item) {
        this.slots[s] = null;
        if (s === "handcuffed") this.handcuffed = null;
        if (s === "legcuffed") this.legcuffed = null;
        if (!silent) item.dropped(this);
        world.events.emit("itemUnequipped", item, this);
        world.events.emit("equipChanged", this);
        // Taking off your jumpsuit drops the stuff that clips onto it. Tg did this too
        if (s === "w_uniform") {
          for (const dep of ["l_store", "r_store", "wear_id", "belt"] as SlotName[]) {
            const d = this.slots[dep];
            if (d) {
              this.unequip(d);
              d.forceMove(this.getTurf());
            }
          }
        }
        if (s === "wear_suit" && this.slots.s_store) {
          const d = this.slots.s_store;
          this.unequip(d);
          d.forceMove(this.getTurf());
        }
        this.updateIcon();
        this.updateHud();
        return s;
      }
    }
    return null;
  }

  /** Take something off and drop it at our feet */
  dropFromSlot(slot: SlotName) {
    const item = this.slots[slot];
    if (!item) return;
    this.unequip(item);
    const t = this.getTurf();
    if (t) item.forceMove(t);
    item.layer = 3;
  }

  // ---- id and access ----
  getIdCard(): any | null {
    for (const i of [this.slots.wear_id, this.getActiveHeld(), this.getInactiveHeld()]) {
      const id = (i as any)?.getId?.();
      if (id) return id;
    }
    return null;
  }

  override getAccess(): number[] {
    const out = { access: this.getIdCard()?.access ?? [] };
    // extra access from inside (subdermal ID nanites)
    world.events.emit("mobAccess", this, out);
    return out.access;
  }
  override canInject(user: Mob | null, errorMsg = false, zone?: string, penetrateThick = false): boolean {
    let ok = true;
    const z = zone ?? user?.zoneSelected ?? "chest";
    const aboveNeck = z === "head" || z === "mouth" || z === "eyes";
    if (this.hasTrait(Trait.PiercImmune)) ok = false;
    if (!penetrateThick) {
      const cover = aboveNeck ? this.slots.head : this.slots.wear_suit;
      if (cover?.isType("/obj/item/clothing") && ((cover as Item & { clothingFlags?: number }).clothingFlags ?? 0) & THICKMATERIAL) ok = false;
    }
    if (!ok && errorMsg && user) user.toChat(`<span class='alert'>There is no exposed flesh or thin material ${aboveNeck ? `on ${this.gender === "female" ? "her" : this.gender === "male" ? "his" : "their"} head` : `on ${this.gender === "female" ? "her" : this.gender === "male" ? "his" : "their"} body`}.</span>`);
    return ok;
  }
  /** COMSIG_MOB_ALLOWED: something lets us through every door (the abductors' access gland) */
  override hasUnlimitedAccess(): boolean {
    const out = { allowed: false };
    world.events.emit("mobAllowed", this, out);
    return out.allowed;
  }

  /** what name shows up when someone looks at you. id name if face is hidden */
  visibleName(): string {
    if (this.nameOverride) return this.nameOverride;
    const face = this.isFaceVisible();
    const id = this.slots.wear_id ? (this.slots.wear_id as any).getId?.() : null;
    if (face) {
      if (id && id.registeredName && id.registeredName !== this.realName) return `${this.realName} (as ${id.registeredName})`;
      return this.realName;
    }
    if (id?.registeredName) return id.registeredName;
    return "Unknown";
  }

  isFaceVisible(): boolean {
    const HIDEFACE = 128; // Same bits as the original flags_inv
    if (this.husked) return false;
    if (this.slots.wear_mask && this.slots.wear_mask.flagsInv & HIDEFACE) return false;
    if (this.slots.head && this.slots.head.flagsInv & HIDEFACE) return false;
    return true;
  }

  /** Set by the Voice Change symptom (human_defines.dm special_voice) */
  specialVoice = "";
  setSpecialVoice(newVoice: string) {
    if (newVoice) this.specialVoice = newVoice;
  }
  unsetSpecialVoice() {
    this.specialVoice = "";
  }
  getSpecialVoice() {
    return this.specialVoice;
  }
  /** human/GetVoice(): a voice-changing chameleon mask speaks with the ID's name, then the special voice */
  override getVoice(): string {
    const mask = this.slots.wear_mask as (Item & { vchange?: number }) | null;
    if (mask && mask.isType("/obj/item/clothing/mask/chameleon")) {
      const id = this.slots.wear_id ? (this.slots.wear_id as any).getId?.() : null;
      if (mask.vchange && this.slots.wear_id) return id ? id.registeredName ?? this.realName : this.realName;
      return this.realName;
    }
    for (const override of Human.voiceOverrides) {
      const voice = override(this);
      if (voice) return voice;
    }
    if (this.getSpecialVoice()) return this.getSpecialVoice();
    return this.realName;
  }
  /** Voices other modules put on a human before the special voice (a changeling's Mimic Voice) */
  static readonly voiceOverrides: ((H: Human) => string | null)[] = [];
  /** human/get_alt_name() */
  override getAltName(): string {
    if (this.name !== this.getVoice()) return ` (as ${this.getIdName("Unknown")})`;
    return "";
  }
  /** get_id_name(): the name on the worn ID */
  getIdName(ifNoId = "Unknown"): string {
    const id = this.slots.wear_id ? (this.slots.wear_id as any).getId?.() : null;
    return id?.registeredName || ifNoId;
  }

  /** Update the name label people see */
  updateName() {
    this.name = this.visibleName();
  }

  /** get_eye_protection(): the eyes' own protection (no eyes, nothing to flash) and the gear's */
  override flashProtection(): number {
    const E = this.contents.find((o) => (o as Item & { slot?: string; owner?: unknown }).slot === "eye_sight" && (o as Item & { owner?: unknown }).owner === this) as (Item & { flashProtect?: number }) | undefined;
    if (!E) return Infinity;
    let p = E.flashProtect ?? 0;
    for (const i of [this.slots.glasses, this.slots.head, this.slots.wear_mask] as any[]) if (i?.flashProtect) p += i.flashProtect;
    return p;
  }

  /** Cuffed? Resisting means wriggling out of them (takes a minute) */
  override resist() {
    if ((this.handcuffed || this.legcuffed) && this.canClick()) {
      this.changeNextMove(20);
      void resistRestraints(this);
      return;
    }
    super.resist();
  }

  override isBlind() {
    // become_blind(EYES_COVERED): a tint of 3 or more (blindfolds) blinds you
    return this.eyeBlind > 0 || this.hasTrait(Trait.Blind) || this.blindSources.size > 0 || this.totalTint() >= 3;
  }

  // ---- appearance ----
  /** name_override: what everyone sees instead of our name (the abductor agent vest's disguise) */
  nameOverride: string | null = null;
  /** A copied look drawn in place of our own body and clothes, with whatever we hold on top */
  disguiseOverlays: Overlay[] | null = null;
  override buildOverlays(): Overlay[] {
    if (this.disguiseOverlays) {
      const d = [...this.disguiseOverlays];
      for (const lh of this.held[0]?.inhandOverlays("l") ?? []) d.push({ ...lh, layer: 20 });
      for (const rh of this.held[1]?.inhandOverlays("r") ?? []) d.push({ ...rh, layer: 20.1 });
      return d;
    }
    const o: Overlay[] = [];
    const sp = this.species;
    const skin = sp.bodyColor ? sp.bodyColor(this) : sp.useSkinTone ? skinToneHex(this.skinTone) : sp.useMutantColor ? (this.mutantColor ?? sp.fixedColor) : (sp.fixedColor ?? undefined);
    const g = this.gender === "female" && sp.sexes ? "f" : "m";
    if (this.husked) {
      o.push({ icon: "icons/mob/human", state: "husk", layer: 1 });
    } else {
      const parts = ["chest", "head", "l_arm", "r_arm", "l_leg", "r_leg", "l_hand", "r_hand"];
      for (const part of parts) {
        if (sp.noHandSprites && (part === "l_hand" || part === "r_hand")) continue;
        // Lost limbs don't get drawn (hands go with their arm), robot limbs use the augment sprites
        const limb = part === "l_hand" ? "l_arm" : part === "r_hand" ? "r_arm" : part;
        if (this.missingLimbs.has(limb)) continue;
        if (this.roboticLimbs.has(limb)) {
          const st = part === "chest" || part === "head" ? `${part}_${g}` : part;
          const BP = this.getBodypart(limb);
          o.push({ icon: BP && !String(BP.icon).startsWith("icons/mob/augmentation/augments") ? String(BP.icon).replace(/\.dmi$/, "") : "icons/mob/augmentation/augments", state: st, layer: 1 });
          continue;
        }
        const gendered = part === "chest" || part === "head";
        const state = `${sp.limbsId}_${part}${gendered ? (sp.sexes ? `_${g}` : "") : ""}`;
        o.push({ icon: sp.limbsIcon ?? (sp.greyscale ? "icons/mob/human_parts_greyscale" : "icons/mob/human_parts"), state, layer: 1, color: sp.greyscale ? skin : undefined });
      }
    }
    // underwear goes under clothes
    if (!sp.noUnderwear) {
      const uw = underwearState(this.underwear);
      if (uw) o.push({ icon: "icons/mob/underwear", state: uw, layer: 2 });
      const us = underwearState(this.undershirt);
      if (us) o.push({ icon: "icons/mob/underwear", state: us, layer: 2.1 });
      const so = underwearState(this.socks);
      if (so) o.push({ icon: "icons/mob/underwear", state: so, layer: 2.2 });
    }
    // update_damage_overlays(): cuts and burns on each limb, over the underwear
    for (const d of damageOverlays(this)) o.push({ icon: d.icon, state: d.state, layer: 2.5 });
    const facePy = sp.faceYOffset || undefined;
    const hairPy = sp.hairYOffset || undefined;
    if (!this.husked && sp.hasEyes && !this.missingLimbs.has("head")) o.push({ icon: "icons/mob/human_face", state: "eyes", layer: 3, color: this.eyeColor, py: facePy });
    // Lipstick (original lip_style/lip_color)
    if (this.lipStyle && !this.husked && !this.missingLimbs.has("head")) o.push({ icon: "icons/mob/human_face", state: `lips_${this.lipStyle}`, layer: 3.1, color: this.lipColor ?? undefined, py: facePy });
    for (const extra of sp.extraOverlays?.(this) ?? []) o.push(extra);
    // Mutant bodyparts an organ gave a species without its own (a cat tail on a human)
    if (this.mutantBodyparts && !sp.extraOverlays) for (const extra of mutantParts(this)) o.push(extra);
    // Things that hang about a body without being worn (the cult's halos)
    world.events.emit("humanOverlays", this, o);

    // worn stuff
    for (const slot of ALL_SLOTS) {
      const item = this.slots[slot];
      if (!item || slot === "l_store" || slot === "r_store") continue;
      const layer = WORN_LAYER[slot] ?? 10;
      if (slot === "handcuffed") {
        o.push({ icon: "icons/mob/mob", state: "handcuff1", layer });
        continue;
      }
      if (slot === "legcuffed") {
        o.push({ icon: "icons/mob/mob", state: "legcuff1", layer });
        continue;
      }
      if (slot === "wear_id") {
        o.push({ icon: "icons/mob/mob", state: "id", layer });
        continue;
      }
      // worn_overlays(): extra layers an item draws on top of itself (the cult's shield aura)
      for (const extra of (item as Item & { wornOverlays?(): Overlay[] }).wornOverlays?.() ?? []) o.push(extra);
      const worn = item.wornOverlay(dmiPath((item as any).alternateWornIcon || WORN_ICON[slot] || "icons/mob/mob"), layer);
      if (slot === "w_uniform") {
        // item_color (or the icon state), with _d when it's worn rolled down
        const base = (item as any).wornIconState ?? (item as any).itemColor ?? worn.state;
        worn.state = (item as Item & { uniformState?(b: string): string }).uniformState?.(base) ?? base;
      }
      o.push(worn);
    }

    // Hair, unless a hat eats it. HIDEHAIR = 256, HIDEFACIALHAIR = 512 in the original flags_inv
    const hidesHair = [this.slots.head, this.slots.wear_mask, this.slots.wear_suit].some((i) => i && i.flagsInv & 256);
    const hidesFacial = [this.slots.head, this.slots.wear_mask].some((i) => i && i.flagsInv & 512);
    if (!this.husked && sp.hasHair && !this.missingLimbs.has("head")) {
      const fh = facialHairState(this.facialHairStyle);
      if (fh && !hidesFacial) o.push({ icon: "icons/mob/human_face", state: fh, layer: 14, color: this.forcedColour ?? this.facialHairColor, py: hairPy });
      const h = hairState(this.hairStyle);
      if (h && !hidesHair) o.push({ icon: "icons/mob/human_face", state: h, layer: 14.1, color: this.forcedColour ?? this.hairColor, py: hairPy });
    }

    // Stuff in hands
    for (const l of this.held[0]?.inhandOverlays("l") ?? []) o.push({ ...l, layer: 20 });
    for (const r of this.held[1]?.inhandOverlays("r") ?? []) o.push({ ...r, layer: 20.1 });
    if (this.onFire) o.push({ icon: "icons/mob/onfire", state: "Standing", layer: 25 });
    if (this.typing && this.stat === Stat.Conscious) o.push({ icon: "icons/mob/talk", state: "default0", layer: 30, dir: 2 });
    return o;
  }

  override updateIconState() {
    this.icon = "icons/mob/human";
    this.iconState = "";
  }

  /** check_block(): the mind's art, a roll at its block chance, and throw mode, while able (a grab doesn't stop it) */
  override checkBlock(): boolean {
    const art = this.mind?.martialArt;
    return !!art && prob(art.blockChance) && art.canUse(this) && this.throwMode && !this.incapacitated(false, true);
  }

  /** check_shields(): each held item, then the suit and the uniform, gets a hit_reaction() with its block chance less the
   *  armour penetration it doesn't match and a third of the damage; a shield that blocks may yet break (on_shield_block) */
  override checkShields(by: Atom, damage: number, text = "the attack", kind: AttackType = "melee", armourPenetration = 0): boolean {
    const modifier = Math.round(damage / -3);
    const finalChance = (I: Item) => I.blockChance - Math.max(0, Math.min(100, (armourPenetration - I.armourPenetration) / 2)) + modifier;
    for (const I of this.held) {
      if (!I || I.isType("/obj/item/clothing")) continue;
      if (I.hitReaction(this, by, text, finalChance(I), damage, kind)) {
        const S = I as Item & { onShieldBlock?(owner: Human, by: Atom, text: string, damage: number, kind: AttackType): boolean };
        if (I.isType("/obj/item/shield") && S.onShieldBlock) return S.onShieldBlock(this, by, text, damage, kind);
        return true;
      }
    }
    for (const worn of [this.slots.wear_suit, this.slots.w_uniform]) if (worn && worn.hitReaction(this, by, text, finalChance(worn), damage, kind)) return true;
    return false;
  }
  /** check_reflect(): the suit, then anything held, may turn an energy projectile back */
  override checkReflect(defZone: string | null): boolean {
    if (this.slots.wear_suit?.isReflect(defZone)) return true;
    for (const I of this.held) if (I?.isReflect(defZone)) return true;
    return false;
  }

  // ---- interaction (being clicked by someone with an empty hand) ----
  /** CtrlClick(): another human standing next to us grabs us the species' way (a block, their art's grab, or a pull) */
  override ctrlClick(user: Mob) {
    if (!(user instanceof Human) || !this.adjacent(user) || user.incapacitated()) return super.ctrlClick(user);
    if (Date.now() < user.nextMove) return;
    const ma = { handled: false };
    world.events.emit("martialAttack", user, this, Intent.Grab, ma);
    if (!ma.handled) user.startPulling(this);
    user.changeNextMove(CLICK_CD_MELEE);
  }

  /** attack_animal(): past the shields, a bite to the chest, a hand or a leg, through armour */
  override attackAnimal(M: AnimalAttackerLiving): boolean {
    if (!super.attackAnimal(M)) return false;
    const damage = rand(M.meleeDamageLower, M.meleeDamageUpper);
    if (this.checkShields(M, damage, `the ${escapeHtml(M.name)}`, "melee", M.armourPenetration)) return false;
    const damZone = pick([BODY_ZONE_CHEST, "l_hand", "r_hand", "l_leg", "r_leg"]);
    const affecting = this.getBodypart(ranZone(damZone)) ?? this.getBodypart(BODY_ZONE_CHEST);
    const zone = affecting?.bodyZone ?? BODY_ZONE_CHEST;
    const armor = this.runArmorCheck(zone, "melee", null, null, M.armourPenetration);
    this.applyDamage(damage, M.meleeDamageType, zone, armor);
    return true;
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (!(user instanceof Living)) return false;
    if (user === this) {
      this.checkSelf();
      return true;
    }
    // Martial arts get first dibs on help-less intents (combat/martial.ts)
    if (user.intent !== Intent.Help) {
      if (this.checkShields(user, 0, escapeHtml(user.name), "unarmed")) {
        this.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} attempted to touch ${escapeHtml(this.name)}!</span>`);
        return true;
      }
      const ma = { handled: false };
      world.events.emit("martialAttack", user, this, user.intent, ma);
      if (ma.handled) return true;
    }
    switch (user.intent) {
      case Intent.Help:
        return this.helpedBy(user);
      case Intent.Grab:
        user.startPulling(this);
        return true;
      case Intent.Disarm:
        return this.disarmedBy(user);
      case Intent.Harm:
        // attack_paw(): monkeys bite (and pass on whatever they've got)
        if (user.isType("/mob/living/carbon/monkey")) {
          this.attackedUnarmed(user, rand(1, 3), "bites", "sound/weapons/bite.ogg");
          world.events.emit("monkeyBite", user, this);
          return true;
        }
        return this.punchedBy(user);
    }
    return false;
  }

  /** Clicking yourself on help intent: check for injuries */
  checkSelf() {
    const lines = [`<span class='notice'>You check yourself for injuries.</span>`];
    const describe = (amt: number, what: string) => (amt > 40 ? `<span class='danger'>${what} heavily</span>` : amt > 10 ? `<span class='warning'>${what}</span>` : amt > 0 ? `<span class='notice'>${what} slightly</span>` : "");
    const b = describe(this.getBruteLoss(), "bruised");
    const f = describe(this.getFireLoss(), "burned");
    if (!b && !f) lines.push("<span class='notice'>You feel fine.</span>");
    // TRAIT_SELF_AWARE: you know exactly how hurt you are
    const exact = this.hasTrait("self_aware" as Trait);
    if (b) lines.push(`Your body is ${b}${exact ? ` (${Math.round(this.getBruteLoss())} brute)` : ""}.`);
    if (f) lines.push(`Your body is ${f}${exact ? ` (${Math.round(this.getFireLoss())} burn)` : ""}.`);
    if (exact && this.toxLoss > 0) lines.push(`<span class='warning'>You feel sick (${Math.round(this.toxLoss)} toxin).</span>`);
    if (exact && this.oxyLoss > 0) lines.push(`<span class='warning'>You feel faint (${Math.round(this.oxyLoss)} suffocation).</span>`);
    if (this.bloodVolume < 500) lines.push("<span class='warning'>You feel lightheaded.</span>");
    this.toChat(lines.join("<br>"));
  }

  helpedBy(user: Living): boolean {
    if (this.stat === Stat.Dead) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is dead. Shaking them won't help.</span>`);
      return true;
    }
    if (this.health <= HEALTH_THRESHOLD_CRIT && this.stat !== Stat.Conscious) {
      this.performCPR(user);
      return true;
    }
    if (this.onFire) {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} tries to put out the fire on ${escapeHtml(this.name)}!</span>`);
      if (prob(30)) this.adjustFireStacks(-0.5);
      return true;
    }
    if (this.lying) {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} shakes ${escapeHtml(this.name)} trying to get them up!</span>`);
      this.knockdownUntil = Math.max(Date.now(), this.knockdownUntil - 3000);
      if (this.resting) this.setResting(false, true);
      this.updateMobility();
    } else if (user.zoneSelected === "head") {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} gives ${escapeHtml(this.name)} a pat on the head to make them feel better!</span>`);
    } else {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} hugs ${escapeHtml(this.name)} to make them feel better!</span>`);
      world.events.emit("hugged", this, user);
    }
    this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
    return true;
  }

  async performCPR(user: Living) {
    if (user.doAfters.length) return;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} is trying to perform CPR on ${escapeHtml(this.name)}!</span>`);
    if (!(await user.doAfter(30, this, { needHands: false }))) return;
    if (this.stat === Stat.Dead) return;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} performs CPR on ${escapeHtml(this.name)}!</span>`);
    this.adjustOxyLoss(-Math.min(this.oxyLoss, 7));
    this.toChat("<span class='unconscious'>You feel a breath of fresh air enter your lungs... It feels good...</span>");
    log(LogCategory.Attack, `${user.ckey} did CPR on ${this.ckey ?? "npc"}/${this.name}`);
  }

  disarmedBy(user: Living): boolean {
    user.doAttackAnimation(this);
    user.changeNextMove(8);
    log(LogCategory.Attack, `${user.ckey}/${user.name} disarmed ${this.ckey ?? "npc"}/${this.name}`);
    // 2019 tg disarm: 25% (well, randn <= 25) to shove them over, otherwise knock stuff out of their hand
    const randn = rand(1, 100);
    if (randn <= 25) {
      this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
      this.knockdown(40);
      this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} has pushed ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} has pushed you!</span>`, undefined, this);
      return true;
    }
    if (randn <= 60) {
      const item = this.getActiveHeld();
      if (item && this.dropItem(item)) {
        this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} has disarmed ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} has disarmed you!</span>`, undefined, this);
        this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
        return true;
      }
    }
    this.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
    this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempted to disarm ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} attempted to disarm you!</span>`, undefined, this);
    return true;
  }

  punchedBy(user: Living): boolean {
    if (user.hasTrait(Trait.Pacifism)) {
      user.toChat("<span class='warning'>You don't want to hurt anyone!</span>");
      return true;
    }
    const sp = user instanceof Human ? user.species : this.species;
    const verb = sp.attackVerb;
    let damage = rand(sp.punchDamageLow, sp.punchDamageHigh);
    // Missing a punch. lying targets are easier to hit
    const missChance = this.lying ? 0 : sp.punchDamageLow > 0 ? 10 : 100;
    if (!damage || prob(missChance)) {
      user.doAttackAnimation(this);
      user.changeNextMove(8);
      this.playSound(sp.missSound, 25, true, -1);
      this.visibleMessage(`<span class='warning'>${escapeHtml(user.name)}'s ${verb} misses ${escapeHtml(this.name)}!</span>`);
      log(LogCategory.Attack, `${user.ckey}/${user.name} missed a punch on ${this.ckey ?? "npc"}/${this.name}`);
      return true;
    }
    this.attackedUnarmed(user, damage, `has ${verb}ed`, pick(sp.attackSounds), sp.attackType ?? "brute");
    // spec_unarmedattacked() and friends (golems: game/mobs/golems.ts)
    if (user instanceof Human) world.events.emit("humanPunched", user, this);
    if (damage >= sp.punchStunThreshold && this.stat !== Stat.Dead) {
      this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} has knocked ${escapeHtml(this.name)} down!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} has knocked you down!</span>`, undefined, this);
      this.knockdown(damage * 10);
    }
    return true;
  }

  /** checkarmor(): the armour of everything worn (but the pockets) that covers a body part, and the physiology's */
  checkArmor(BP: Bodypart, dType: string): number {
    if (!dType) return 0;
    let protection = 0;
    for (const s of ["head", "wear_mask", "wear_suit", "w_uniform", "back", "gloves", "shoes", "belt", "s_store", "glasses", "ears", "wear_id"] as SlotName[]) {
      const C = this.slots[s];
      if (!C || !C.isType("/obj/item/clothing")) continue;
      if (C.bodyPartsCovered & BP.bodyPart) protection += (C.armor as Record<string, number> | null)?.[dType] ?? 0;
    }
    protection += this.armorMods[dType] ?? 0;
    return protection;
  }
  /** getarmor(null, type): the armour averaged over every body part */
  getArmorAverage(dType: string): number {
    let armorval = 0;
    let organnum = 0;
    for (const BP of this.bodyparts) {
      armorval += this.checkArmor(BP, dType);
      organnum++;
    }
    return armorval / Math.max(organnum, 1);
  }
  /** damage_clothes(): half the damage to what's worn on the zone (or every zone), the outermost layer of each */
  override damageClothes(damageAmount: number, damageType: "brute" | "burn" = "brute", damageFlag: ArmorType = "melee", defZone: string | null = null) {
    if (damageType !== "brute" && damageType !== "burn") return;
    damageAmount *= 0.5;
    const torn = new Set<Item>();
    const s = this.slots;
    const covers = (I: Item | null | undefined, ...parts: string[]) => !!I && parts.some((p) => I.bodyPartsCovered & (define<number>(p) ?? 0));
    if (!defZone || defZone === "head") {
      const headClothes = s.head ?? s.neck ?? s.wear_mask ?? s.glasses ?? null;
      if (headClothes) torn.add(headClothes);
      else if (s.ears) torn.add(s.ears);
    }
    if (!defZone || defZone === "chest") {
      const chestClothes = s.wear_suit ?? s.w_uniform ?? null;
      if (chestClothes) torn.add(chestClothes);
    }
    if (!defZone || defZone === "l_arm" || defZone === "r_arm") {
      let armClothes = s.gloves ?? null;
      if (covers(s.w_uniform, "HANDS", "ARMS")) armClothes = s.w_uniform!;
      if (covers(s.wear_suit, "HANDS", "ARMS")) armClothes = s.wear_suit!;
      if (armClothes) torn.add(armClothes);
    }
    if (!defZone || defZone === "l_leg" || defZone === "r_leg") {
      let legClothes = s.shoes ?? null;
      if (covers(s.w_uniform, "FEET", "LEGS")) legClothes = s.w_uniform!;
      if (covers(s.wear_suit, "FEET", "LEGS")) legClothes = s.wear_suit!;
      if (legClothes) torn.add(legClothes);
    }
    for (const I of torn) if (I.isType("/obj/item")) I.takeDamage(damageAmount, damageType, damageFlag, false);
  }

  /**
   * human/ex_act(): devastation gibs you unless your bomb armour saves you (then it throws you and wrecks your
   * clothes), a heavy blast burns and batters you, a light one batters you; both hurt your ears (unless you wear
   * earmuffs) and may knock you out. Then arms and legs may be torn off: up to four of them at the worst.
   */
  override exAct(severity: number, target?: Atom) {
    super.exAct(severity, target);
    if (!severity || this.destroyed) return;
    let bLoss = 0;
    let fLoss = 0;
    const bombArmor = this.getArmorAverage("bomb");
    const earmuffs = !!this.slots.ears?.isType("/obj/item/clothing/ears/earmuffs");
    switch (severity) {
      case 1:
        if (prob(bombArmor)) {
          bLoss = 500;
          const T = this.getTurf();
          const throwTarget = T ? edgeTarget(this, pick([1, 2, 4, 8, 5, 6, 9, 10])) : null;
          if (throwTarget) this.throwAt(throwTarget, 200, 4, null);
          this.damageClothes(400 - bombArmor, "brute", "bomb");
        } else {
          for (const A of [...this.contents]) if (!A.destroyed) A.exAct(severity);
          this.gib();
          return;
        }
        break;
      case 2:
        bLoss = 60;
        fLoss = 60;
        if (bombArmor) {
          bLoss = 30 * (2 - Math.round((bombArmor * 0.01) / 0.05) * 0.05);
          fLoss = bLoss;
        }
        this.damageClothes(200 - bombArmor, "brute", "bomb");
        if (!earmuffs) adjustEarDamageOf(this, 30, 120);
        if (prob(Math.max(70 - bombArmor * 0.5, 0))) this.unconscious(200);
        break;
      case 3:
        bLoss = 30;
        if (bombArmor) bLoss = 15 * (2 - Math.round((bombArmor * 0.01) / 0.05) * 0.05);
        this.damageClothes(Math.max(50 - bombArmor, 0), "brute", "bomb");
        if (!earmuffs) adjustEarDamageOf(this, 15, 60);
        if (prob(Math.max(50 - bombArmor * 0.5, 0))) this.unconscious(160);
        break;
    }
    takeOverallDamage(this, bLoss, fLoss);
    // Dismemberment
    if (severity <= 2 || !bombArmor) {
      // So you don't lose four limbs at severity 3
      let maxLimbLoss = Math.floor(4 / severity);
      for (const BP of [...this.bodyparts]) {
        if (prob(50 / severity) && !prob(this.checkArmor(BP, "bomb")) && BP.bodyZone !== "head" && BP.bodyZone !== "chest") {
          BP.bruteDam = BP.maxDamage;
          BP.dismember();
          maxLimbLoss--;
          if (!maxLimbLoss) break;
        }
      }
    }
  }

  /** get_thermal_protection(): a rough measure of the heat a firesuit and fire helmet keep off */
  getThermalProtection(): number {
    let thermalProtection = 0;
    const suit = this.slots.wear_suit as { maxHeatProtectionTemperature?: number } | null;
    const head = this.slots.head as { maxHeatProtectionTemperature?: number } | null;
    if (suit && (suit.maxHeatProtectionTemperature ?? 0) >= FIRE_SUIT_MAX_TEMP_PROTECT) thermalProtection += suit.maxHeatProtectionTemperature! * 0.7;
    if (head && (head.maxHeatProtectionTemperature ?? 0) >= FIRE_HELM_MAX_TEMP_PROTECT) thermalProtection += head.maxHeatProtectionTemperature! * THERMAL_PROTECTION_HEAD;
    return Math.floor(thermalProtection);
  }

  override getArmor(zone: string | null, kind: string): number {
    // No zone: every bodypart's protection, averaged
    if (!zone) {
      const parts = this.bodyparts;
      return parts.reduce((a, BP) => a + this.getArmor(BP.bodyZone, kind), 0) / Math.max(parts.length, 1);
    }
    // add up armor from everything covering that zone. Close enough to tg's checkarmor
    const COVER: Record<string, number> = { head: 1, eyes: 1, mouth: 1, chest: 2, groin: 4, l_leg: 8, r_leg: 16, l_arm: 32, r_arm: 64, l_hand: 128, r_hand: 256, l_foot: 512, r_foot: 1024 };
    const bit = COVER[zone] ?? 2;
    let total = 0;
    for (const s of ["head", "wear_mask", "wear_suit", "w_uniform", "gloves", "shoes", "neck"] as SlotName[]) {
      const i = this.slots[s];
      if (i && i.bodyPartsCovered & bit) total += (i.armor as any)?.[kind] ?? 0;
    }
    return total + (this.armorMods[kind] ?? 0) + (kind !== "bio" && kind !== "rad" ? this.speciesArmorOverride ?? this.species.armor ?? 0 : 0);
  }

  override movementDelay() {
    let d = super.movementDelay();
    if (!this.hasTrait(Trait.IgnoreSlowdown)) {
      for (const i of this.allItems()) d += i.slowdown;
      if (this.nutrition < 50) d += 1;
    }
    if (this.legcuffed) d += 7;
    d += this.species.speedMod;
    if (this.hasTrait(Trait.Cluwne)) d += 2;
    // Missing legs and such (mobs/limbs.ts)
    // MOVESPEED_ID_SANITY: low sanity drags your feet (game/mood.ts)
    d += (this as { sanitySlowdown?: number }).sanitySlowdown ?? 0;
    const out = { delay: d };
    world.events.emit("humanMovementDelay", this, out);
    return out.delay;
  }

  override theyAre() {
    return this.gender === "female" ? "She is" : this.gender === "male" ? "He is" : "They are";
  }

  /** dna.check_mutation() for code that can't import the genetics module */
  hasMutation(type: string): boolean {
    const out = { has: false };
    world.events.emit("checkMutation", this, type, out);
    return out.has;
  }

  /** attack_hulk(): smashed or pummelled for fifteen brute, unless a shield takes it */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    const hulkVerb = Math.random() < 0.5 ? "smash" : "pummel";
    if (this.checkShields(user, 15, `the ${hulkVerb}ing`, "melee")) return false;
    super.attackHulk(user, true);
    const sounds = (user as Human).species?.attackSounds ?? [];
    this.playSound(sounds[0] ?? "punch", 25, true, -1);
    const message = `${escapeHtml(user.name)} has ${hulkVerb}ed ${escapeHtml(this.name)}!`;
    this.visibleMessage(`<span class='danger'>${message}</span>`, `<span class='userdanger'>${message}</span>`);
    this.adjustBruteLoss(15);
    return true;
  }
  /** UnarmedAttack(): no attack without a hand; then the gloves' Touch() (the ninja's drain), the mutations (a hulk's
   *  smash), and the hand */
  override unarmedAttack(A: Atom, proximity: boolean) {
    // Can't attack without a hand
    if (this.missingLimbs.has(this.activeHand === 0 ? "l_arm" : "r_arm")) {
      this.toChat("<span class='notice'>You look at your arm and sigh.</span>");
      return;
    }
    const G = this.slots.gloves as Gloves | null;
    const touched = proximity && G?.isType("/obj/item/clothing/gloves") ? G.touch(A, true) : false;
    if (touched instanceof Promise) {
      void touched.then((ended) => {
        if (!ended && !this.destroyed && !A.destroyed) this.unarmedAttackHand(A, proximity);
      });
      return;
    }
    if (touched) return;
    this.unarmedAttackHand(A, proximity);
  }
  /** The rest of UnarmedAttack(), past the gloves */
  private unarmedAttackHand(A: Atom, proximity: boolean) {
    const out = { override: 0 };
    world.events.emit("mutationsAttackHand", this, A, proximity, out);
    if (out.override) return;
    // COMSIG_HUMAN_MELEE_UNARMED_ATTACK
    world.events.emit("humanMeleeUnarmedAttack", this, A);
    if (A.attackHandSignal(this)) return;
    A.attackHand(this);
  }
  /** RangedAttack(): the gloves' Touch() from afar, the mutations' ranged powers (laser eyes, telekinesis), then
   *  dragging what you pull */
  override rangedAttack(A: Atom, params: ClickParams) {
    super.rangedAttack(A, params);
    const G = this.slots.gloves as Gloves | null;
    if (G?.isType("/obj/item/clothing/gloves") && G.touch(A, false) === true) return;
    world.events.emit("mutationsRangedAttack", this, A, params);
    const T = this.getTurf();
    if (A.isTurf() && T && Math.max(Math.abs(A.x - T.x), Math.abs(A.y - T.y)) <= 1) world.events.emit("movePulled", this, A);
  }

  override examine(user: Mob): string[] {
    const he = this.gender === "female" ? "She" : this.gender === "male" ? "He" : "They";
    const plural = he === "They";
    const is = plural ? "are" : "is";
    const has = plural ? "have" : "has";
    const their = this.gender === "female" ? "her" : this.gender === "male" ? "his" : "their";
    // TRAIT_PROSOPAGNOSIA: every face is a stranger's
    const obscure = user instanceof Living && user.hasTrait("prosopagnosia" as Trait);
    const lines: string[] = [`This is <b>${escapeHtml(obscure ? "Unknown" : this.visibleName())}</b>!`];
    if (this.species.examineText) lines.push(this.species.examineText);
    const worn: [SlotName, string][] = [
      ["w_uniform", `${he} ${is} wearing`], ["head", `${he} ${is} wearing`], ["wear_suit", `${he} ${is} wearing`],
      ["back", `${he} ${has} on ${their} back`], ["gloves", `${he} ${has} on ${their} hands`], ["belt", `${he} ${has} on ${their} belt`],
      ["shoes", `${he} ${is} wearing`], ["wear_mask", `${he} ${has} on ${their} face`], ["neck", `${he} ${is} wearing around ${their} neck`],
      ["glasses", `${he} ${has} covering ${their} eyes`], ["ears", `${he} ${has} on ${their} ears`], ["wear_id", `${he} ${is} wearing`],
    ];
    for (const [slot, prefix] of worn) {
      const i = this.slots[slot];
      if (i) lines.push(`${prefix} ${escapeHtml(i.name)}.`);
      // iscultist(): a risen cultist's eyes show when nothing covers them
      else if (slot === "glasses" && this.eyeColor === BLOODCULT_EYE && this.mind?.antagDatums.some((A) => A.isType("/datum/antagonist/cult")) && this.hasTrait(Trait.CultEyes)) {
        lines.push(`<span class='warning'><B>${their[0].toUpperCase()}${their.slice(1)} eyes are glowing an unnatural red!</B></span>`);
      }
    }
    for (let h = 0; h < 2; h++) {
      const i = this.held[h];
      if (i) lines.push(`${he} ${is} holding ${escapeHtml(i.name)} in ${their} ${h === 0 ? "left" : "right"} hand.`);
    }
    if (this.handcuffed) lines.push(`<span class='warning'>${he} ${is} handcuffed!</span>`);
    if (this.stat === Stat.Dead) {
      lines.push(`<span class='deadsay'>${he} ${is} limp and unresponsive; there are no signs of life${this.client || !this.ckey ? "" : " and their soul has departed"}...</span>`);
    } else {
      if (this.getBruteLoss() >= 25) lines.push(`<span class='warning'>${he} ${is} ${this.getBruteLoss() >= 50 ? "<b>severely</b> " : ""}bruised.</span>`);
      if (this.getFireLoss() >= 25) lines.push(`<span class='warning'>${he} ${is} ${this.getFireLoss() >= 50 ? "<b>severely</b> " : ""}burned.</span>`);
      if (this.onFire) lines.push(`<span class='warning'>${he} ${is} on fire!</span>`);
      if (this.stat === Stat.Unconscious || this.stat === Stat.SoftCrit) lines.push(`${he} ${is}n't responding to anything around ${plural ? "them" : this.gender === "female" ? "her" : "him"} and seems to be asleep.`);
      if (!this.client && this.ckey) lines.push(`${he} ${has} a blank, absent-minded stare and appears completely unresponsive to anything. ${he} may snap out of it soon.`);
      if (this.digitalCamo) lines.push(`<span class='warning'>${he} ${is} moving ${plural ? "their" : this.gender === "female" ? "her" : "his"} body in an unnatural and blatantly inhuman manner.</span>`);
    }
    // blood.dm: pale from blood loss, bandaged, or bleeding
    if (!this.noBlood()) {
      if (this.bloodVolume < BLOOD_VOLUME_SAFE) lines.push(`${he} ${has} pale skin.`);
      if (this.bleedsuppress) lines.push(`${he} ${is} bandaged with something.`);
      else if (this.bleedRate) lines.push(this.reagents.has("/datum/reagent/toxin/heparin") ? `<b>${he} ${is} bleeding uncontrollably!</b>` : `<b>${he} ${is} bleeding!</b>`);
    }
    // TRAIT_EMPATH reads people
    if (this !== user && user instanceof Living && user.hasTrait("empath" as Trait)) {
      const seem = plural ? "seem" : "seems";
      if (this.intent !== Intent.Help) lines.push(`${he} ${seem} to be on guard.`);
      if (this.oxyLoss >= 10) lines.push(`${he} ${seem} winded.`);
      if (this.toxLoss >= 10) lines.push(`${he} ${seem} sickly.`);
      if (Human.sanityOf?.(this) !== undefined && Human.sanityOf!(this)! <= 75) {
        lines.push(`${he} ${seem} distressed.`);
        world.events.emit("moodEvent", user, "empath", "sad_empath", this);
      }
      if (this.hasTrait(Trait.Blind)) lines.push(`${he} ${plural ? "appear" : "appears"} to be staring off into space.`);
      if (this.hasTrait("deaf" as Trait)) lines.push(`${he} ${plural ? "appear" : "appears"} to not be responding to noises.`);
    }
    world.events.emit("examineLiving", this, lines);
    if (this.quirks.length && (user as any).hasMedHud?.()) lines.push(`<span class='notice'>Medical record: ${escapeHtml(this.quirks.join(", "))}</span>`);
    return lines;
  }

  // ---- hud ----
  override hudData(): HudPacket {
    const slots: HudSlot[] = [];
    const add = (slot: string, item: Item | null | undefined) => {
      slots.push({ slot, item: item ? item.hudItem() : undefined });
    };
    add("l_hand", this.held[0]);
    add("r_hand", this.held[1]);
    for (const s of ALL_SLOTS) if (s !== "handcuffed" && s !== "legcuffed") add(s, this.slots[s]);
    // Things that show in a slot without being there (a hallucinated revolver)
    world.events.emit("humanHudSlots", this, slots);
    return {
      kind: "human",
      slots,
      storage: this.storageView(),
      activeHand: this.activeHand === 0 ? "l" : "r",
      intent: this.intent,
      health: this.healthHud(),
      pulling: !!this.pulling,
      resting: this.resting,
      zone: this.zoneSelected,
      moveIntent: this.moveIntent,
      throwMode: this.throwMode,
      internals: !!this.internal,
      alerts: this.alerts(),
      screens: this.screens(),
      mood: Human.moodHud?.(this) ?? null,
      actions: this.actionButtons(),
      screenObjs: this.providedScreenObjs(),
    };
  }

  alerts() {
    const out: NonNullable<HudPacket["alerts"]> = [];
    if (this.nutrition < 150) out.push({ id: "nutrition", icon: "icons/mob/screen_alert", state: this.nutrition < 50 ? "starving" : "hungry", name: this.nutrition < 50 ? "Starving" : "Hungry", desc: "Some food would be good right about now." });
    if (this.onFire) out.push({ id: "fire", icon: "icons/mob/screen_alert", state: "fire", name: "On Fire", desc: "You're on fire. Stop, drop and roll (click resist)." });
    if (this.handcuffed) out.push({ id: "handcuffed", icon: "icons/mob/screen_alert", state: "handcuffed", name: "Handcuffed", desc: "You're handcuffed and can't act. Click to resist." });
    if (this.buckledTo) out.push({ id: "buckled", icon: "icons/mob/screen_alert", state: "buckled", name: "Buckled", desc: "You've been buckled to something. Click to unbuckle." });
    for (const a of (this as any).extraAlerts ?? []) out.push(a);
    out.push(...this.thrownAlerts());
    for (const a of Human.statusAlerts?.(this) ?? []) out.push(a);
    world.events.emit("humanAlerts", this, out);
    return out;
  }

  /**
   * The fullscreen overlays (client.screen fullscreens), as "name" or "name:severity" for the client to draw from
   * screen_full.dmi. The dead keep only what's show_when_dead (reload_fullscreen), which is none of these: a corpse
   * sees the world, darkness and all, through the human HUD's see_through_darkness glow
   */
  screens(): string[] {
    const out: string[] = [];
    if (this.stat !== Stat.Dead) {
      if (this.stat === Stat.Unconscious || this.isBlind()) out.push("blind");
      // update_damage_hud()
      const h = this.health;
      if (h <= this.critThreshold) {
        const sev = h >= -20 && h <= -10 ? 1 : h >= -30 && h <= -20 ? 2 : h >= -40 && h <= -30 ? 3 : h >= -50 && h <= -40 ? 4 : h >= -60 && h <= -50 ? 6 : h >= -70 && h <= -60 ? 7 : h >= -90 && h <= -70 ? 8 : h >= -95 && h <= -90 ? 9 : h < -95 ? 10 : 0;
        // Not in full crit yet: the edges close in (crit/vision)
        if (!(h <= -30 && this.stat >= Stat.Unconscious)) {
          const vsev = h >= -8 && h <= -4 ? 5 : h >= -12 && h <= -8 ? 6 : h >= -16 && h <= -12 ? 7 : h >= -20 && h <= -16 ? 8 : h >= -24 && h <= -20 ? 9 : h < -24 ? 10 : 4;
          out.push(`critvision:${vsev}`);
        }
        out.push(`crit:${sev}`);
      }
      const oxy = this.oxyLoss;
      if (oxy) out.push(`oxy:${oxy >= 10 && oxy <= 20 ? 1 : oxy <= 25 && oxy > 20 ? 2 : oxy <= 30 && oxy > 25 ? 3 : oxy <= 35 && oxy > 30 ? 4 : oxy <= 40 && oxy > 35 ? 5 : oxy <= 45 && oxy > 40 ? 6 : oxy > 45 ? 7 : 0}`);
      const hurt = this.getBruteLoss() + this.getFireLoss();
      if (hurt) out.push(`brute:${hurt >= 5 && hurt <= 15 ? 1 : hurt <= 30 && hurt > 15 ? 2 : hurt <= 45 && hurt > 30 ? 3 : hurt <= 70 && hurt > 45 ? 4 : hurt <= 85 && hurt > 70 ? 5 : hurt > 85 ? 6 : 0}`);
      // update_tint(): a welding visor down darkens everything but a slit
      const tint = this.totalTint();
      if (tint >= 2 && tint < 3) out.push("impaired:2");
      // set_drugginess()
      if (((this as Human & { druggy?: number }).druggy ?? 0) > 0) out.push("high");
    }
    if (this.eyeBlurry) out.push(`blurry:${this.eyeBlurry}`);
    if (this.drunkenness > 20) out.push("drunk");
    // Weather overhead and friends (game/weather.ts)
    world.events.emit("humanScreens", this, out);
    return out;
  }

  /** get_total_tint(): head, mask and glasses */
  totalTint() {
    let t = 0;
    for (const slot of ["head", "wear_mask", "glasses"] as const) t += Number((this.slots[slot] as (Item & { tint?: number }) | null)?.tint ?? 0);
    return t;
  }

  override statTabs() {
    const tabs = super.statTabs();
    const status: [string, string][] = [];
    status.push(["Intent", this.intent.toUpperCase()]);
    status.push(["Move Mode", this.moveIntent.toUpperCase()]);
    if (this.internal) status.push(["Internal Atmosphere Info", this.internal.name]);
    tabs.unshift({ name: "Status", lines: status });
    return tabs;
  }

  override say(message: string) {
    if (this.hasTrait(Trait.Cluwne)) {
      // Cluwnes can't talk. Only honk. Forever (or until the ban expires)
      message = message.replace(/[^\s]+/g, () => pick(["HONK", "HOOOONK", "HONK!", "HOOOOOOONK!!"]));
    }
    super.say(message);
  }

  override possessedBy() {
    this.updateHud();
  }

  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    // human/death(): the heart stops, and with it the heartbeat in your ears
    this.client?.sendSound({ file: "sound/health/slowbeat", volume: 0, channel: "heartbeat", stop: true });
    super.death(gibbed);
    // ismecha(loc): the pilot's body comes out
    const mech = this.loc as (typeof this.loc & { pilot?: unknown; eject?(): void }) | null;
    if (mech && mech.pilot === this) mech.eject?.();
    world.events.emit("humanDeath", this);
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead) return;
    // life ticks every 2 seconds in the original; these handlers run once per original tick
    const ticks = seconds / 2;
    // handle_digestion() is the stomach's (medical/internal_organs/stomach.ts)
    if (this.nutrition <= 0 && prob(5)) this.adjustToxLoss(1);
    this.handleBlood(ticks);
    // Heart attack stuff
    if ((this.stat as Stat) !== Stat.Dead) Human.handleHeartHook?.(this);
    this.species.life?.(this, seconds);
  }

  // ---- species.dm handle_digestion ----
  /** How long this person has been overeating (mob_defines.dm overeatduration) */
  overeatduration = 0;
  satiety = 0;
  /** physiology.hunger_mod */
  hungerMod = 1;
  handleDigestion(ticks: number) {
    if (this.hasTrait(Trait.NoHunger)) return;
    // TRAIT_FAT comes and goes with overeating
    if (this.hasTrait(Trait.Fat)) {
      if (this.overeatduration < 100) {
        this.toChat("<span class='notice'>You feel fit again!</span>");
        this.traits.delete(Trait.Fat);
        this.updateIcon();
      }
    } else if (this.overeatduration >= 100) {
      this.toChat("<span class='danger'>You suddenly feel blubbery!</span>");
      this.traits.add(Trait.Fat);
      this.updateIcon();
    }
    if (this.nutrition > 0 && !this.hasTrait(Trait.Fasting)) {
      let hungerRate = HUNGER_FACTOR;
      const sanity = Human.sanityOf?.(this);
      if (sanity !== undefined && sanity > SANITY_DISTURBED) hungerRate *= Math.max(0.5, 1 - 0.002 * sanity);
      if (this.satiety > MAX_SATIETY) this.satiety = MAX_SATIETY;
      else if (this.satiety > 0) this.satiety--;
      else if (this.satiety < -MAX_SATIETY) this.satiety = -MAX_SATIETY;
      else if (this.satiety < 0) {
        this.satiety++;
        if (prob(Math.round(-this.satiety / 40))) this.jitteriness = Math.max(this.jitteriness, 5);
        hungerRate = 3 * HUNGER_FACTOR;
      }
      hungerRate *= this.hungerMod;
      this.nutrition = Math.max(0, this.nutrition - hungerRate * ticks);
    }
    if (this.nutrition > NUTRITION_LEVEL_FULL) {
      if (this.overeatduration < 600) this.overeatduration += ticks;
    } else if (this.overeatduration > 1) this.overeatduration = Math.max(0, this.overeatduration - 2 * ticks);
  }

  // ---- blood.dm ----
  /** How fast we're losing blood, per tick */
  bleedRate = 0;
  /** A bandage is holding the bleeding back */
  bleedsuppress = false;
  /** physiology.bleed_mod (vein threading) */
  bleedMod = 1;
  /** suppress_bloodloss(): gauze and the like stop the bleeding for a while */
  suppressBloodloss(ds: number) {
    if (this.bleedsuppress) return;
    this.bleedsuppress = true;
    this.addTimer(() => {
      this.bleedsuppress = false;
      if (this.stat !== Stat.Dead && this.bleedRate) this.toChat("<span class='warning'>The blood soaks through your bandage.</span>");
    }, ds);
  }
  /** NOBLOOD in species_traits */
  noBlood() {
    const path = speciesPath(this.speciesId);
    const traits = path ? resolvedVars(path).speciesTraits : null;
    return Array.isArray(traits) && traits.includes(NOBLOOD);
  }
  /** handle_blood(): regeneration from food, the effects of blood loss, and bleeding from wounds */
  handleBlood(ticks: number) {
    if (this.noBlood()) {
      this.bleedRate = 0;
      return;
    }
    if (this.bodytemperature < TCRYO || this.husked) return;
    if (this.bloodVolume < BLOOD_VOLUME_NORMAL && !this.hasTrait(Trait.NoHunger)) {
      const n = this.nutrition;
      let ratio = n < NUTRITION_LEVEL_STARVING ? 0.2 : n < NUTRITION_LEVEL_HUNGRY ? 0.4 : n < NUTRITION_LEVEL_FED ? 0.6 : n < NUTRITION_LEVEL_WELL_FED ? 0.8 : 1;
      if (this.satiety > 80) ratio *= 1.25;
      this.nutrition = Math.max(0, this.nutrition - ratio * HUNGER_FACTOR * ticks);
      this.bloodVolume = Math.min(BLOOD_VOLUME_NORMAL, this.bloodVolume + 0.5 * ratio * ticks);
    }
    const word = pick(["dizzy", "woozy", "faint"]);
    const v = this.bloodVolume;
    if (v >= BLOOD_VOLUME_OKAY && v < BLOOD_VOLUME_SAFE) {
      if (prob(5)) this.toChat(`<span class='warning'>You feel ${word}.</span>`);
      this.adjustOxyLoss(Math.round((BLOOD_VOLUME_NORMAL - v) * 0.01) * ticks);
    } else if (v >= BLOOD_VOLUME_BAD && v < BLOOD_VOLUME_OKAY) {
      this.adjustOxyLoss(Math.round((BLOOD_VOLUME_NORMAL - v) * 0.02) * ticks);
      if (prob(5)) {
        this.eyeBlurry = Math.max(this.eyeBlurry, 6);
        this.toChat(`<span class='warning'>You feel very ${word}.</span>`);
      }
    } else if (v >= BLOOD_VOLUME_SURVIVE && v < BLOOD_VOLUME_BAD) {
      this.adjustOxyLoss(5 * ticks);
      if (prob(15)) {
        this.unconscious(rand(20, 60));
        this.toChat(`<span class='warning'>You feel extremely ${word}.</span>`);
      }
    } else if (v < BLOOD_VOLUME_SURVIVE && !this.hasTrait(Trait.NoDeath)) {
      this.death();
      return;
    }
    // Bleeding out: embedded objects and badly bruised limbs
    let tempBleed = 0;
    for (const BP of this.bodyparts) {
      tempBleed += 0.5 * (Human.embeddedCount?.(this, BP.bodyZone) ?? 0);
      if (BP.bruteDam >= 20) tempBleed += BP.bruteDam * 0.013;
    }
    this.bleedRate = Math.max(this.bleedRate - 0.5 * ticks, tempBleed);
    if (this.bleedRate && !this.bleedsuppress && !this.hasTrait(Trait.FakeDeath)) this.bleed(this.bleedRate * ticks);
  }
  /** bleed(): leak blood, leaving a splatter or a drip */
  bleed(amt: number) {
    amt *= this.bleedMod;
    if (this.noBlood() || !this.bloodVolume) return;
    this.bloodVolume = Math.max(this.bloodVolume - amt, 0);
    const t = this.loc;
    if (t?.isTurf()) world.events.emit("addSplatterFloor", this, t, amt < 10);
  }
  /** restore_blood() */
  restoreBlood() {
    this.bloodVolume = BLOOD_VOLUME_NORMAL;
    this.bleedRate = 0;
  }
  /** Set by embedding.ts (it imports us) */
  static embeddedCount: ((h: Human, part: string) => number) | null = null;
  override gibAnimation() {
    world.spawn("/obj/effect/temp_visual/gib_animation", this.loc, { iconState: "gibbed-h" });
  }
  override spawnGibs(withBodyparts = false) {
    world.spawn(withBodyparts ? "/obj/effect/gibspawner/human" : "/obj/effect/gibspawner/human/bodypartless", this.getTurf(), { sourceMob: this, diseasesFromSource: true });
  }
  override dustAnimation() {
    world.spawn("/obj/effect/temp_visual/dust_animation", this.loc, { iconState: "dust-h" });
  }
  override spawnDust(justAsh = false) {
    if (this.loc) world.spawn(justAsh ? "/obj/effect/decal/cleanable/ash" : "/obj/effect/decal/remains/human", this.loc);
  }

  /** restrained(): a suit you have to break out of (the straitjacket) counts too */
  override restrained(ignoreGrab = false) {
    return !!this.slots.wear_suit?.breakouttime || super.restrained(ignoreGrab);
  }

  /** The embedding roll of hitby(), set by mobs/embedding.ts: whether the item stuck */
  static tryEmbed: ((h: Human, item: Item, speed: number) => boolean) | null = null;

  /** hitby(): the species reacts first, then a shield may block it, or it may stick in a limb */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    world.events.emit("speciesHitby", this, AM);
    let throwpower = 30;
    const I = AM instanceof Item ? AM : null;
    if (I) {
      throwpower = I.throwforce;
      // No throwing stuff at yourself to trigger hit reactions
      if (I.thrownBy === this) return super.hitby(AM, skipcatch, hitpush, blocked, TT);
    }
    if (this.checkShields(AM, throwpower, `the ${escapeHtml(AM.name)}`, "thrown")) {
      hitpush = false;
      skipcatch = true;
      blocked = true;
    } else if (I && Human.tryEmbed?.(this, I, TT ? TT.speed : I.throwSpeed)) {
      hitpush = false;
      // can't catch the now embedded item
      skipcatch = true;
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  /** A mime's vow of silence (mind.miming) */
  miming = false;
  override canSpeak() {
    if (this.miming) return false;
    if (this.slots.wear_mask && (this.slots.wear_mask as any).muzzle) return false;
    if (this.hasTrait(Trait.Mute)) return false; // Mute gene, vow of silence
    return super.canSpeak();
  }

  /** You start pulling with ctrl click, upgrading needs the grab intent */
  override startPulling(target: any, silent = false) {
    const ok = super.startPulling(target, silent);
    if (ok && this.pulling === target && this.grabState >= GRAB_AGGRESSIVE) this.stun(0);
    return ok;
  }
}

const HUNGER_FACTOR = 0.1;
const MAX_SATIETY = 600;
const SANITY_DISTURBED = 75;
const NUTRITION_LEVEL_FULL = 550;
const NUTRITION_LEVEL_WELL_FED = 450;
const NUTRITION_LEVEL_FED = 350;
const NUTRITION_LEVEL_HUNGRY = 250;
const NUTRITION_LEVEL_STARVING = 150;
export const BLOOD_VOLUME_NORMAL = 560;
export const BLOOD_VOLUME_SAFE = 475;
export const BLOOD_VOLUME_OKAY = 336;
export const BLOOD_VOLUME_BAD = 224;
export const BLOOD_VOLUME_SURVIVE = 122;
/** TCRYO: below this the blood doesn't flow (cryo) */
const TCRYO = 225;
const NOBLOOD = 6;
const THICKMATERIAL = 1 << 5;

/** random_blood_type() */
export function randomBloodType(): string {
  return pickWeighted({ "O-": 4, "O+": 36, "A-": 3, "A+": 28, "B-": 1, "B+": 20, "AB-": 1, "AB+": 5 });
}
/** random_eye_color() */
export function randomEyeColor(): string {
  const digits = "0123456789".split("");
  switch (pickWeighted({ brown: 20, hazel: 20, grey: 20, blue: 15, green: 15, amber: 1, albino: 1 })) {
    case "brown": return "#663300";
    case "hazel": return "#554422";
    case "grey": return `#${pick(["666", "777", "888", "999", "aaa", "bbb", "ccc"]).split("").map((c) => c + c).join("")}`;
    case "blue": return "#3366cc";
    case "green": return "#006600";
    case "amber": return "#ffcc00";
    case "albino": return `#${[pick(["c", "d", "e", "f"]), pick(digits), pick(digits)].map((c) => c + c).join("")}`;
  }
  return "#000000";
}
/** random_short_color(): three hex digits */
export function randomShortColor(): string {
  const hex = "0123456789abcdef";
  return `#${Array.from({ length: 3 }, () => hex[Math.floor(Math.random() * 16)]).map((c) => c + c).join("")}`;
}
/** randomize_human() (admin/create_mob.dm) */
export function randomizeHuman(H: Human) {
  H.gender = pick(["male", "female"]) as Human["gender"];
  H.realName = H.name = randomName(H.gender);
  const under = accessories("underwear").filter((a) => !a.gender || a.gender === H.gender);
  if (under.length) H.underwear = pick(under).name;
  H.skinTone = randomSkinTone();
  H.hairStyle = randomHairStyle(H.gender);
  H.facialHairStyle = randomFacialHairStyle(H.gender);
  H.hairColor = randomShortColor();
  H.facialHairColor = H.hairColor;
  H.eyeColor = randomEyeColor();
  H.bloodType = randomBloodType();
  // Mutant randomizing, which only shows on the matching mutant
  H.mutantColor = randomShortColor();
  const pickAcc = (kind: string) => {
    const l = accessories(kind);
    return l.length ? pick(l).name : "None";
  };
  H.features = { ...H.features, tail: pickAcc("tails/lizard"), snout: pickAcc("snouts"), horns: pickAcc("horns"), frills: pickAcc("frills"), spines: pickAcc("spines"), body_markings: pickAcc("body_markings"), moth_wings: pickAcc("moth_wings") };
  H.updateIcon();
}

/** /datum/species/human/random_name(): a first name, and a random last name unless one is given */
export function randomName(gender: string, lastname: string | null = null) {
  const first = gender === "female" ? namesFile("first_female") : namesFile("first_male");
  return `${pick(first)} ${lastname ?? pick(namesFile("last"))}`;
}

export function randomHex(n: number) {
  let s = "";
  for (let i = 0; i < n; i++) s += "0123456789ABCDEF"[Math.floor(Math.random() * 16)];
  return s;
}

registerType("/mob/living/carbon", Carbon);
registerType("/mob/living/carbon/human", Human);

/** our species id -> the original /datum/species type with that id */
const SPECIES_PATHS = new Map<string, string | null>();
export function speciesPath(id: string): string | null {
  if (!SPECIES_PATHS.has(id)) {
    const want = id === "ashwalker" ? "ashlizard" : id;
    SPECIES_PATHS.set(id, subtypesOf("/datum/species").find((p) => resolvedVars(p).id === want) ?? null);
  }
  return SPECIES_PATHS.get(id)!;
}
/** The species id for an original /datum/species type, the inverse of speciesPath() */
export function speciesIdOf(path: string): string {
  const id = String(resolvedVars(path).id ?? "");
  return id === "ashlizard" ? "ashwalker" : id;
}
