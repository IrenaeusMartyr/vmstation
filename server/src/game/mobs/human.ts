// /mob/living/carbon and /mob/living/carbon/human. The main character of ss13.
// a fleshy bag of organs in a jumpsuit, holding a toolbox, about to make poor decisions
import { Fullscreen } from "../../engine/fullscreen";
import type { Mind } from "../mind";
import type { HudPacket, HudSlot, Overlay } from "@vmstation/shared";
import { dirTo, ALL_DIRS, CARDINALS, turnAround } from "@vmstation/shared";
import { Living, GRAB_AGGRESSIVE, COMBAT_MESSAGE_RANGE, type AnimalAttackerLiving, type DamageKind } from "./living";
import { Mob, Stat, Intent, NODROP, BEING_REMOVED, CLICK_CD_BREAKOUT, CLICK_CD_MELEE, CLICK_CD_RANGE, type ClickParams } from "../../engine/mob";
import type { Gloves, IdCard } from "../items/items";
import type { Pda } from "../items/pda";
import { Item, ABSTRACT, SLOT_BACK, SLOT_BELT, SLOT_EARS, SLOT_EYES, SLOT_FEET, SLOT_GLOVES, SLOT_HEAD, SLOT_ICLOTHING, SLOT_ID, SLOT_MASK, SLOT_NECK, SLOT_OCLOTHING, SLOT_POCKET, SLOT_DENYPOCKET, WEIGHT_CLASS_SMALL, WEIGHT_CLASS_BULKY, TRIGGER_GUARD_NORMAL, type AttackType } from "../../engine/item";
import { Movable, MovementType, type ThrownThing } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { escapeHtml, ColourPriority, ON_BORDER_1 } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { ArmorType } from "../../engine/obj";
import { doSparks } from "../effects/effects";
import type { Slime } from "./slime";
import { edgeTarget } from "../effects/edge";
import { loadCorpseRot } from "../components/rot";
import { registerType } from "../../engine/registry";
import { dmiPath } from "../../engine/iconpaths";
import { world } from "../../engine/world";
import { subtypesOf, resolvedVars, define, initial } from "../../engine/typetree";
import { log, LogCategory } from "../../log";
import { HULK, TK, STONER } from "../genetics/mutation";
import { tkMaxRangeCheck } from "../telekinesis";
import { aAn, displayTimeText, pick, prob, pTheir, pThem, rand, shuffle } from "../util";
import { skinToneHex, hairState, facialHairState, underwearState, accessories, randomSkinTone, randomHairStyle, randomFacialHairStyle } from "./appearance_data";
import { getSpecies, DEFAULT_FEATURES, mutantParts, type Species } from "./species";
import { ETHEREAL_COLOR_LIST } from "./ethereal_charge";
import { namesFile } from "../strings";
import { Headset } from "../radio";
import { RADIO_CHANNELS } from "../communications";
import { livingRadio, MODE_DEPARTMENT, MODE_HEADSET } from "../speech";
import { ITALICS, REDUCE_RANGE } from "../../engine/item";
import { Reagents } from "../reagents/holder";
import { Trait, SPECIES_TRAIT } from "../../engine/traits";
import { BODY_ZONE_CHEST, Bodypart, createBodyparts, getBodypart, checkZone, ranZone, takeOverallDamage, takeBodypartDamage, healOverallDamage, regenerateLimbs, damageOverlays, parseZone, BODYPART_ORGANIC, BODYPART_ROBOTIC } from "./bodyparts";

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

/** ATTACK_EFFECT_KICK: the verb and the animation for a blow at someone on the floor */
const ATTACK_EFFECT_KICK = "kick";
/** GLOB.hit_appends: what a stun punch knocks out of someone mid-sentence */
export const HIT_APPENDS = ["-OOF", "-ACK", "-UGH", "-HRNK", "-HURGH", "-GLORF"];
// The shove (combat.dm), in deciseconds
const SHOVE_KNOCKDOWN_SOLID = 30;
const SHOVE_KNOCKDOWN_HUMAN = 30;
const SHOVE_KNOCKDOWN_TABLE = 30;
const SHOVE_KNOCKDOWN_COLLATERAL = 10;
const SHOVE_CHAIN_PARALYZE = 40;
const SHOVE_SLOWDOWN_LENGTH = 30;
/** a multiplier */
const SHOVE_SLOWDOWN_STRENGTH = 0.85;
const MOVESPEED_ID_SHOVE = "SHOVE";
/** GLOB.shove_disarming_types: what a second shove knocks out of someone's hand */
const SHOVE_DISARMING_TYPE = "/obj/item/gun";
/** BLOCKS_SHOVE_KNOCKDOWN: clothing that keeps a shove against something solid from knocking the wearer down */
const BLOCKS_SHOVE_KNOCKDOWN = 1 << 10;

/** How cuff_resist() gets them off: worked off over their breakout time, broken in five seconds, or broken at once */
export enum CuffBreak {
  None = 0,
  Fast = 1,
  Instant = 2,
}

/** The parts of an internal organ a carbon reaches for (medical/organs.ts imports this module) */
interface CarbonOrgan {
  name: string;
  slot: string;
  damage: number;
  lowThreshold: number;
  failing: boolean;
  brainDeath?: boolean;
  applyDamage(d: number, maximum?: number): void;
  setDamage(d: number): void;
}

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

  /** cpr_time: when someone last breathed into this body */
  cprTime = 1;
  /** internal_organs, set by medical/organs.ts (it imports us) */
  static internalOrgans: ((C: Carbon) => readonly CarbonOrgan[]) | null = null;
  /** getorganslot(): set by medical/organs.ts */
  getOrganSlot(slot: string) {
    return Carbon.internalOrgans?.(this).find((o) => o.slot === slot) ?? null;
  }
  /** adjustOrganLoss(): hurt the organ in a slot, if there is one and they aren't in godmode */
  override adjustOrganLoss(slot: string, amount: number, maximum = 500) {
    const O = this.getOrganSlot(slot);
    if (O && !this.hasTrait(Trait.Godmode)) O.applyDamage(amount, maximum);
  }
  /** setOrganLoss(): set its damage, which can also set or clear its failing */
  override setOrganLoss(slot: string, amount: number) {
    const O = this.getOrganSlot(slot);
    if (O && !this.hasTrait(Trait.Godmode)) O.setDamage(amount);
  }
  /** getOrganLoss(): the damage of the organ in a slot */
  override getOrganLoss(slot: string) {
    return this.getOrganSlot(slot)?.damage ?? 0;
  }

  /** resist_buckle(): restrained, it takes the cuffs' breakout time (a minute without) to get unbuckled */
  override resistBuckle() {
    if (!this.restrained()) return super.resistBuckle();
    this.changeNextMove(CLICK_CD_BREAKOUT);
    this.lastSpecial = Date.now() + CLICK_CD_BREAKOUT * 100;
    const buckleCd = this.handcuffed ? this.handcuffed.breakouttime : 600;
    const minutes = Math.round(buckleCd / 600);
    this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} attempts to unbuckle ${pThem(this)}self!</span>`, `<span class='notice'>You attempt to unbuckle yourself... (This will take around ${minutes} minute${minutes === 1 ? "" : "s"}, and you need to stay still.)</span>`);
    void this.doAfter(buckleCd, this, { needHands: false }).then((ok) => {
      if (ok) {
        if (!this.buckledTo) return;
        super.resistBuckle();
      } else if (this.buckledTo) this.toChat("<span class='warning'>You fail to unbuckle yourself!</span>");
    });
  }

  /** resist_fire(): stop, drop, and roll; five fire stacks off, and out if that was all of them three seconds later */
  override async resistFire() {
    this.adjustFireStacks(-5);
    this.paralyze(60);
    this.spin(32, 2);
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} rolls on the floor, trying to put ${pThem(this)}self out!</span>`, "<span class='notice'>You stop, drop, and roll!</span>");
    await new Promise((r) => setTimeout(r, 3000));
    if (this.destroyed || this.fireStacks > 0) return;
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} has successfully extinguished ${pThem(this)}self!</span>`, "<span class='notice'>You extinguish yourself.</span>");
    this.extinguish();
  }

  /** resist_restraints(): the handcuffs first, then the legcuffs */
  override resistRestraints() {
    const I = this.handcuffed ?? this.legcuffed;
    if (!I) return;
    const cd = I === this.handcuffed ? CLICK_CD_BREAKOUT : CLICK_CD_RANGE;
    this.changeNextMove(cd);
    this.lastSpecial = Date.now() + cd * 100;
    void this.cuffResist(I);
  }

  /** cuff_resist(): worked out of over their breakout time, or broken (five seconds, or at once) */
  async cuffResist(I: Item, cuffBreak: CuffBreak = CuffBreak.None): Promise<boolean> {
    if (I.itemFlags & BEING_REMOVED) {
      this.toChat(`<span class='warning'>You're already attempting to remove ${escapeHtml(I.name)}!</span>`);
      return false;
    }
    I.itemFlags |= BEING_REMOVED;
    let result = false;
    if (cuffBreak === CuffBreak.None) {
      const breakouttime = I.breakouttime;
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} attempts to remove ${escapeHtml(I.name)}!</span>`);
      this.toChat(`<span class='notice'>You attempt to remove ${escapeHtml(I.name)}... (This will take around ${displayTimeText(breakouttime)} and you need to stand still.)</span>`);
      if (await this.doAfter(breakouttime, this, { needHands: false })) result = this.clearCuffs(I, cuffBreak);
      else this.toChat(`<span class='warning'>You fail to remove ${escapeHtml(I.name)}!</span>`);
    } else if (cuffBreak === CuffBreak.Fast) {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} is trying to break ${escapeHtml(I.name)}!</span>`);
      this.toChat(`<span class='notice'>You attempt to break ${escapeHtml(I.name)}... (This will take around 5 seconds and you need to stand still.)</span>`);
      if (await this.doAfter(50, this, { needHands: false })) result = this.clearCuffs(I, cuffBreak);
      else this.toChat(`<span class='warning'>You fail to break ${escapeHtml(I.name)}!</span>`);
    } else result = this.clearCuffs(I, cuffBreak);
    I.itemFlags &= ~BEING_REMOVED;
    return result;
  }

  /** clear_cuffs(): only handcuffs or legcuffs, and not while buckled; broken ones are gone, removed ones drop */
  clearCuffs(I: Item, cuffBreak: CuffBreak): boolean {
    if (!I.loc || this.buckledTo) return false;
    if (I !== this.handcuffed && I !== this.legcuffed) return false;
    const verb = cuffBreak ? "break" : "remove";
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} manages to ${verb} ${escapeHtml(I.name)}!</span>`);
    this.toChat(`<span class='notice'>You successfully ${verb} ${escapeHtml(I.name)}.</span>`);
    const wasHandcuffs = I === this.handcuffed;
    this.unequip(I, true);
    if (wasHandcuffs) this.handcuffed = null;
    else this.legcuffed = null;
    this.updateHud();
    if (cuffBreak) {
      I.qdel();
      return true;
    }
    const T = this.getTurf();
    if (T) I.forceMove(T);
    I.dropped(this);
    return true;
  }

  /** dismembering_strike(): a limb destroyer goes for the chosen limb (a player) or the most hurt arm or leg (the AI),
   *  taking it off if it's already at its limit; null when it did, otherwise the zone to hit */
  dismemberingStrike(attacker: Living, damZone: string | null): string | null {
    if (!attacker.limbDestroyer) return damZone;
    let affecting: Bodypart | null = null;
    if (damZone && attacker.client) affecting = this.getBodypart(ranZone(damZone));
    else {
      for (const B of shuffle([...this.bodyparts])) {
        if (B.bodyZone === "head" || B.bodyZone === BODY_ZONE_CHEST) continue;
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
    return damZone;
  }

  /** attack_hand(): skin contact passes diseases both ways, then the surgery under way takes a help or disarm click */
  override attackHand(user: Mob): boolean {
    if (user instanceof Living) world.events.emit("livingSkinContact", this, user);
    return Living.surgeryStep(user, this, () => {});
  }

  /** attack_slime(): a charged slime's glomp may shock, three power levels a time */
  override attackSlime(M: Slime): boolean {
    if (!super.attackSlime(M)) return false;
    if (M.powerlevel > 0) {
      // 17 at level 1, 80 at level 10
      const stunprob = M.powerlevel * 7 + 10;
      if (prob(stunprob)) {
        M.powerlevel -= 3;
        if (M.powerlevel < 0) M.powerlevel = 0;
        this.visibleMessage(`<span class='danger'>The ${escapeHtml(M.name)} has shocked ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>The ${escapeHtml(M.name)} has shocked you!</span>`);
        doSparks(5, this);
        const power = M.powerlevel + rand(0, 3);
        this.paralyze(power * 20);
        if (this.stuttering < power) this.stuttering = power;
        if (prob(stunprob) && M.powerlevel >= 8) this.adjustFireLoss(M.powerlevel * rand(6, 10));
      }
    }
    return true;
  }

  /** attack_paw(): a monkey's touch passes diseases (theirs only if it gets through to the skin), help intent shakes,
   *  and a bite forces their diseases on us */
  override attackPaw(M: Mob): boolean {
    if (!(M instanceof Living)) return super.attackPaw(M);
    // disease/disease.ts: ours reach the monkey (mostly) only through skin it can get at; its reach us
    world.events.emit("pawContact", this, M, this.canInject(M, true));
    if (M.intent === Intent.Help) {
      if (M instanceof Carbon) this.helpShakeAct(M);
      return false;
    }
    if (super.attackPaw(M)) {
      world.events.emit("monkeyBite", M, this);
      return true;
    }
    return false;
  }

  /** is_muzzled() */
  override isMuzzled(): boolean {
    const C = this as Carbon & { slots?: Record<string, Item | null>; wearMask?: Item | null };
    return !!(C.slots?.wear_mask ?? C.wearMask)?.isType("/obj/item/clothing/mask/muzzle");
  }

  /** help_shake_act(): shaking someone up off the floor, or a hug, either of which brings them round a little */
  helpShakeAct(M: Carbon): void {
    if (this.onFire) return void M.toChat(`<span class='warning'>You can't put ${pThem(this)} out with just your bare hands!</span>`);
    if (this.lying) {
      if (this.buckledTo) return void M.toChat(`<span class='warning'>You need to unbuckle ${escapeHtml(this.name)} first to do that!</span>`);
      M.visibleMessage(`<span class='notice'>${escapeHtml(M.name)} shakes ${escapeHtml(this.name)} trying to get ${pThem(this)} up!</span>`, `<span class='notice'>You shake ${escapeHtml(this.name)} trying to get ${pThem(this)} up!</span>`);
    } else {
      M.visibleMessage(`<span class='notice'>${escapeHtml(M.name)} hugs ${escapeHtml(this.name)} to make ${pThem(this)} feel better!</span>`, `<span class='notice'>You hug ${escapeHtml(this.name)} to make ${pThem(this)} feel better!</span>`);
      // the hug mood (the Friendly quirk's better ones) and the brain traumas' on_hug
      world.events.emit("hugged", this, M);
    }
    this.adjustStun(-60);
    this.adjustKnockdown(-60);
    this.adjustUnconscious(-60);
    this.adjustSleeping(-100);
    this.adjustParalyzed(-60);
    this.adjustImmobilized(-60);
    this.setResting(false);
    this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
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
    Carbon.traumasOnDeathHook?.(this);
  }
  override flashAct(intensity = 1, overrideBlindnessCheck = false, affectSilicon = false, visual = false, type = Fullscreen.Flash): boolean {
    const C = this as unknown as Human;
    if (C.species?.traits?.includes?.("noflash" as Trait) || this.hasTrait("noflash" as Trait)) return false;
    const eyes = this.contents.find((o) => (o as Item & { slot?: string; owner?: unknown }).slot === "eye_sight" && (o as Item & { owner?: unknown }).owner === this) as (Item & { damage: number; maxHealth: number; applyDamage(n: number): void }) | undefined;
    // Can't flash what can't see
    if (!eyes) return false;
    const flashed = super.flashAct(intensity, overrideBlindnessCheck, affectSilicon, visual, type);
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
        this.blindEyes(damage);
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
  /** has_embedded_objects() */
  hasEmbeddedObjects(): boolean {
    return this.bodyparts.some((L) => L.embeddedObjects.length > 0);
  }
  /** remove_all_embedded_objects(): everything stuck in every limb falls to the floor */
  removeAllEmbeddedObjects() {
    const T = this.getTurf();
    for (const L of this.bodyparts) {
      for (const I of [...L.embeddedObjects]) {
        L.embeddedObjects.splice(L.embeddedObjects.indexOf(I), 1);
        I.forceMove(T);
      }
    }
    this.clearAlert("embeddedobject");
    world.events.emit("clearMoodEvent", this, "embedded");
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
    for (const O of Carbon.internalOrgans?.(this) ?? []) O.setDamage(0);
    const B = this.getOrganSlot("brain");
    if (B) B.brainDeath = false;
    if (admin) regenerateLimbs(this);
    if (this instanceof Human) this.removeAllEmbeddedObjects();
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
  /** update_tint() (medical/internal_organs/eyes.ts) */
  static updateTintHook: ((C: Carbon) => void) | null = null;
  /** head_update(): headgear changed; a tinted one changes the tint */
  headUpdate(I: Item, _forced = false) {
    if (I.isType("/obj/item/clothing")) {
      if (Number((I as Item & { tint?: number }).tint ?? 0) || Number(initial(I.type, "tint") ?? 0)) Carbon.updateTintHook?.(this);
      this.updateSight();
    }
    this.updateIcon();
  }
  override updateSight() {
    Carbon.updateSightHook?.(this);
  }
  /** handle_organs(): set by medical/organs.ts */
  static handleOrgansHook: ((C: Carbon) => void) | null = null;
  /** handle_brain_damage(): each brain trauma's on_life(), set by medical/traumas.ts */
  static handleBrainDamageHook: ((C: Carbon) => void) | null = null;
  /** Each brain trauma's on_death(), set by medical/traumas.ts */
  static traumasOnDeathHook: ((C: Carbon) => void) | null = null;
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
  /** blood_volume, in cl: 560 is normal */
  bloodVolume = 560;

  /** adjust_drugginess() */
  override adjustDrugginess(amount: number) {
    this.druggy = Math.max(this.druggy + amount, 0);
    if (this.druggy) {
      this.overlayFullscreen("high", Fullscreen.High);
      this.throwAlert("high", "/obj/screen/alert/high");
      world.events.emit("moodEvent", this, "high", "high");
    } else {
      this.clearFullscreen("high");
      this.clearAlert("high");
      world.events.emit("clearMoodEvent", this, "high");
    }
  }
  /** set_drugginess() */
  override setDrugginess(amount: number) {
    this.druggy = Math.max(amount, 0);
    if (this.druggy) {
      this.overlayFullscreen("high", Fullscreen.High);
      this.throwAlert("high", "/obj/screen/alert/high");
    } else {
      this.clearFullscreen("high");
      this.clearAlert("high");
    }
  }

  /** damageoverlaytemp: extra hurt on the brute overlay until the next Life() (pepper spray, the cold) */
  damageoverlaytemp = 0;

  /** update_damage_hud() */
  override updateDamageHud() {
    if (!this.client) return;
    const h = this.health;
    if (h <= this.critThreshold) {
      // The ranges overlap, and the first that matches wins, as in the switch()
      const severity = h >= -20 && h <= -10 ? 1 : h >= -30 && h <= -20 ? 2 : h >= -40 && h <= -30 ? 3 : h >= -50 && h <= -40 ? 4 : h >= -60 && h <= -50 ? 6 : h >= -70 && h <= -60 ? 7 : h >= -90 && h <= -70 ? 8 : h >= -95 && h <= -90 ? 9 : h <= -95 ? 10 : 0;
      if (!this.inFullCritical()) {
        const visionseverity = h >= -8 && h <= -4 ? 5 : h >= -12 && h <= -8 ? 6 : h >= -16 && h <= -12 ? 7 : h >= -20 && h <= -16 ? 8 : h >= -24 && h <= -20 ? 9 : h <= -24 ? 10 : 4;
        this.overlayFullscreen("critvision", Fullscreen.CritVision, visionseverity);
      } else this.clearFullscreen("critvision");
      this.overlayFullscreen("crit", Fullscreen.Crit, severity);
    } else {
      this.clearFullscreen("crit");
      this.clearFullscreen("critvision");
    }
    // Oxygen damage overlay
    const oxy = this.oxyLoss;
    if (oxy) {
      const severity = oxy >= 10 && oxy <= 20 ? 1 : oxy >= 20 && oxy <= 25 ? 2 : oxy >= 25 && oxy <= 30 ? 3 : oxy >= 30 && oxy <= 35 ? 4 : oxy >= 35 && oxy <= 40 ? 5 : oxy >= 40 && oxy <= 45 ? 6 : oxy >= 45 ? 7 : 0;
      this.overlayFullscreen("oxy", Fullscreen.Oxy, severity);
    } else this.clearFullscreen("oxy");
    // Fire and Brute damage overlay (BSSR)
    const hurtdamage = this.getBruteLoss() + this.getFireLoss() + this.damageoverlaytemp;
    if (hurtdamage) {
      const severity = hurtdamage >= 5 && hurtdamage <= 15 ? 1 : hurtdamage >= 15 && hurtdamage <= 30 ? 2 : hurtdamage >= 30 && hurtdamage <= 45 ? 3 : hurtdamage >= 45 && hurtdamage <= 70 ? 4 : hurtdamage >= 70 && hurtdamage <= 85 ? 5 : hurtdamage >= 85 ? 6 : 0;
      this.overlayFullscreen("brute", Fullscreen.Brute, severity);
    } else this.clearFullscreen("brute");
  }

  /** carbon/update_stat(): out cold is blind, waking up starts to see again */
  override updateStat() {
    super.updateStat();
    if (this.stat === Stat.Dead || this.hasTrait(Trait.Godmode)) return;
    if (this.stat === Stat.Unconscious) this.blindEyes(1);
    else this.adjustBlindness(-1);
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
    if (this.damageoverlaytemp) {
      this.damageoverlaytemp = 0;
      this.updateDamageHud();
    }
    const inStasis = !!(this as Carbon & { stasisFrom?: unknown }).stasisFrom;
    if (!inStasis && this.stat !== Stat.Dead) Carbon.handleOrgansHook?.(this);
    super.life(seconds);
    if (this.destroyed) return;
    if (!inStasis && this.stat !== Stat.Dead) Carbon.handleBrainDamageHook?.(this);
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
  internalOrgans(): (Item & { slot: string; zone: string; remove(C: Carbon): void })[] {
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
  override isMouthCovered(headOnly = false, maskOnly = false): boolean {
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
    if ((this.hasTrait(Trait.NoHunger) || this.hasTrait(Trait.ToxinLover)) && !force) return true;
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
  /** The species' inherent_biotypes */
  private speciesBiotypes(): string[] {
    const b = resolvedVars(this.speciesPath() ?? "/datum/species").inherentBiotypes;
    return Array.isArray(b) ? b.map(String) : ["organic", "humanoid"];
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
    const dealt = super.electrocuteAct(shockDamage, source, siemensCoeff, safety, override, teslaShock, illusion, stun);
    // Don't go further if the shock was blocked/too weak
    if (!dealt) return dealt;
    // A heart in cardiac arrest may start again (medical/internal_organs/heart.ts)
    world.events.emit("humanShocked", this, shockDamage, siemensCoeff, illusion);
    this.electrocutionAnimation(40);
    return dealt;
  }

  /** electrocution_animation(): blacked out with the skeleton showing through */
  electrocutionAnimation(animDuration: number) {
    this.addAtomColour("#000000", ColourPriority.Temporary);
    const anim = { icon: "icons/mob/human", state: "electrocuted_base", layer: 30 };
    this.addOverlay(anim);
    this.addTimer(() => {
      this.removeAtomColour(ColourPriority.Temporary, "#000000");
      this.cutOverlay(anim);
    }, animDuration);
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
  /** backbag: the bag a job outfit gives (the preference copy_to() sets) */
  backbag: string = "Department Backpack";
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

  /** get_equipped_items(): the carbon's back, head, mask and neck, then the rest of what's worn, pockets if asked */
  getEquippedItems(includePockets = false): Item[] {
    const order: SlotName[] = ["back", "head", "wear_mask", "neck", "belt", "ears", "glasses", "gloves", "shoes", "wear_id", "wear_suit", "w_uniform"];
    if (includePockets) order.push("l_store", "r_store", "s_store");
    const items: Item[] = [];
    for (const slot of order) {
      const I = this.slots[slot];
      if (I) items.push(I);
    }
    return items;
  }

  override unequipEverything() {
    for (const I of this.getEquippedItems(true)) this.dropItemToGround(I);
    super.unequipEverything();
  }

  /** ExtinguishMob(): the acid washes off what we're wearing and it goes out too */
  override extinguish() {
    for (const I of this.getEquippedItems()) {
      I.acidLevel = 0;
      I.extinguish();
    }
    super.extinguish();
  }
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
    this.mobBiotypes = this.speciesBiotypes();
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
  /** human/adjust_drugginess(): high, you talk like a beach bum, unless you're one already (the stoner mutation) */
  override adjustDrugginess(amount: number) {
    super.adjustDrugginess(amount);
    if (!this.hasMutation(STONER)) {
      if (this.druggy) this.grantLanguage("beachbum");
      else this.removeLanguage("beachbum");
    }
  }
  /** human/set_drugginess() */
  override setDrugginess(amount: number) {
    super.setDrugginess(amount);
    if (!amount) this.removeLanguage("beachbum");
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
    // on_species_gain(): C.mob_biotypes = inherent_biotypes
    this.mobBiotypes = this.speciesBiotypes();
    this.species.onGain?.(this);
    for (const l of this.species.languages) this.grantLanguage(l);
    if (this.species.defaultLanguage) this.getLanguageHolder().selectedDefaultLanguage = this.species.defaultLanguage;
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
    // species apply_damage(): the hurt shows on the brute overlay until the next Life()
    if (kind === "brute" || kind === "burn" || kind === "fire") this.damageoverlaytemp = 20;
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
    // Prescription lenses
    if (slot === "glasses" && Number(initial(item.type, "visionCorrection") ?? 0)) {
      this.clearFullscreen("nearsighted");
      this.clearFullscreen("eye_damage");
    }
    // when equipping a straightjacket, you can't pull if restrained
    if (slot === "wear_suit" && item.breakouttime) this.stopPulling();
    world.events.emit("equipChanged", this);
    this.updateIcon();
    this.updateHud();
    return true;
  }

  /** binarycheck(): a headset that translates binary */
  binarycheck(): boolean {
    const ears = this.slots.ears;
    if (ears) {
      if (!(ears instanceof Headset)) return false;
      if (ears.translateBinary) return true;
    }
    return false;
  }

  /** human/radio(): the headset modes go into the ears, whether or not there's anything there */
  radioSay(message: string, mode: string | null, spans: string[], language: string | null): number {
    const r = livingRadio(this, message, mode, spans, language);
    if (r !== 0) return r;
    const ears = this.slots.ears as Item | null;
    switch (mode) {
      case MODE_HEADSET:
        ears?.talkInto(this, message, null, spans, language);
        return ITALICS | REDUCE_RANGE;
      case MODE_DEPARTMENT:
        ears?.talkInto(this, message, mode, spans, language);
        return ITALICS | REDUCE_RANGE;
    }
    if (mode !== null && mode in RADIO_CHANNELS && ears) {
      ears.talkInto(this, message, mode, spans, language);
      return ITALICS | REDUCE_RANGE;
    }
    return 0;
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
        if (s === "glasses" && Number(initial(item.type, "visionCorrection") ?? 0) && this.hasTrait(Trait.Nearsight)) this.overlayFullscreen("nearsighted", Fullscreen.Impaired, 1);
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
        // when unequipping a straightjacket, the suit was restraining
        if (s === "wear_suit" && item.breakouttime) this.dropAllHeld();
        this.updateIcon();
        this.updateHud();
        return s;
      }
    }
    return null;
  }

  /** dropItemToGround(): anything held or worn, unless it's stuck on; true when it came off */
  dropItemToGround(item: Item): boolean {
    if (this.isHolding(item)) return this.dropItem(item);
    if (item.loc !== this || item.itemFlags & NODROP) return false;
    if (!this.unequip(item, true)) return false;
    const t = this.getTurf();
    if (t) item.forceMove(t);
    item.layer = 3;
    item.dropped(this);
    return true;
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

  /** get_idcard(): the card in either hand, then the worn ID (or, with no worn ID, the belt); hand_first returns
   * the held card straight away, otherwise a worn one wins over it */
  getIdcard(handFirst = true): IdCard | null {
    const idOf = (I: Item | null | undefined): IdCard | null => (I as (Item & { getId?(): IdCard | null }) | null | undefined)?.getId?.() ?? null;
    let card = idOf(this.getActiveHeld()) ?? idOf(this.getInactiveHeld());
    let held: IdCard | null = null;
    if (card) {
      if (handFirst) return card;
      held = card;
    }
    if (this.slots.wear_id) {
      card = idOf(this.slots.wear_id);
      if (card) return card;
    } else if (this.slots.belt) {
      card = idOf(this.slots.belt);
      if (card) return card;
    }
    return held;
  }
  /** get_assignment(): the job on the ID, or the worn PDA's */
  getAssignment(ifNoId = "No id", ifNoJob = "No job", handFirst = true): string {
    const id = this.getIdcard(handFirst);
    let job: string | null;
    if (id) job = id.assignment;
    else {
      const pda = this.slots.wear_id;
      if (!pda?.isType("/obj/item/pda")) return ifNoId;
      job = (pda as Pda).ownjob;
    }
    return job || ifNoJob;
  }
  /** get_authentification_name(): the name on the ID (worn first), or on the worn PDA */
  getAuthentificationName(ifNoId = "Unknown"): string | null {
    const id = this.getIdcard(false);
    if (id) return id.registeredName;
    const pda = this.slots.wear_id;
    if (pda?.isType("/obj/item/pda")) return (pda as Pda).owner;
    return ifNoId;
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

  /** cuff_resist(): a hulk roars and breaks them in five seconds; whatever came off is dropped */
  override async cuffResist(I: Item, cuffBreak: CuffBreak = CuffBreak.None): Promise<boolean> {
    if (this.hasMutation(HULK)) {
      this.say(pick([";RAAAAAAAARGH!", ";HNNNNNNNNNGGGGGGH!", ";GWAAAAAAAARRRHHH!", "NNNNNNNNGGGGGGGGHH!", ";AAAAAAARRRGH!"]));
      cuffBreak = CuffBreak.Fast;
    }
    const removed = await super.cuffResist(I, cuffBreak);
    if (removed) this.dropItemToGround(I);
    return removed;
  }

  /** resist_restraints(): a suit you have to break out of (the straightjacket) before any cuffs */
  override resistRestraints() {
    const suit = this.slots.wear_suit;
    if (suit?.breakouttime) {
      this.changeNextMove(CLICK_CD_BREAKOUT);
      this.lastSpecial = Date.now() + CLICK_CD_BREAKOUT * 100;
      void this.cuffResist(suit);
      return;
    }
    super.resistRestraints();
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
    this.speciesGrab(user);
    user.changeNextMove(CLICK_CD_MELEE);
  }

  /** attack_slime(): past the shields, 5-25 (10-35 from an adult) to any limb through armour */
  override attackSlime(M: Slime): boolean {
    if (!super.attackSlime(M)) return false;
    const damage = M.isAdult ? rand(10, 35) : rand(5, 25);
    if (this.checkShields(M, damage, `the ${escapeHtml(M.name)}`)) return false;
    const damZone = this.dismemberingStrike(M, pick(["head", BODY_ZONE_CHEST, "l_arm", "r_arm", "l_leg", "r_leg"]));
    // Dismemberment successful
    if (!damZone) return true;
    const zone = (this.getBodypart(ranZone(damZone)) ?? this.getBodypart(BODY_ZONE_CHEST))?.bodyZone ?? BODY_ZONE_CHEST;
    this.applyDamage(damage, "brute", zone, this.runArmorCheck(zone, "melee"));
    return true;
  }

  /** attack_animal(): past the shields, a bite to the chest, a hand or a leg, through armour */
  override attackAnimal(M: AnimalAttackerLiving): boolean {
    if (!super.attackAnimal(M)) return false;
    const damage = rand(M.meleeDamageLower, M.meleeDamageUpper);
    if (this.checkShields(M, damage, `the ${escapeHtml(M.name)}`, "melee", M.armourPenetration)) return false;
    const damZone = this.dismemberingStrike(M, pick([BODY_ZONE_CHEST, "l_hand", "r_hand", "l_leg", "r_leg"]));
    // Dismemberment successful
    if (!damZone) return true;
    const affecting = this.getBodypart(ranZone(damZone)) ?? this.getBodypart(BODY_ZONE_CHEST);
    const zone = affecting?.bodyZone ?? BODY_ZONE_CHEST;
    const armor = this.runArmorCheck(zone, "melee", null, null, M.armourPenetration);
    this.applyDamage(damage, M.meleeDamageType, zone, armor);
    return true;
  }

  /** attack_hand(): past the carbon's surgery, another human's empty hand goes through their species (spec_attack_hand) */
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (user instanceof Human) this.specAttackHand(user);
    return false;
  }

  /** spec_attack_hand(): shields turn away anything but a helping hand, then the intent decides */
  private specAttackHand(M: Human) {
    if (M !== this && M.intent !== Intent.Help && this.checkShields(M, 0, escapeHtml(M.name), "unarmed")) {
      log(LogCategory.Attack, `${M.ckey ?? "npc"}/${M.name} attempted to touch ${this.ckey ?? "npc"}/${this.name}`);
      this.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} attempts to touch ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} attempts to touch you!</span>`);
      return;
    }
    switch (M.intent) {
      case Intent.Help:
        return this.speciesHelp(M);
      case Intent.Grab:
        return this.speciesGrab(M);
      case Intent.Harm:
        return this.speciesHarm(M);
      case Intent.Disarm:
        return this.speciesDisarm(M);
    }
  }

  /** The pacifist's restraint, the target's block and the attacker's martial art, before a grab, punch or shove
   *  (combat/martial.ts); true when one of them dealt with it */
  private preempted(user: Human, intent: Intent): boolean {
    const out = { handled: false };
    world.events.emit("martialAttack", user, this, intent, out);
    return out.handled;
  }

  /** species help(): a shake or a hug, or CPR for someone down and dying (or faking it) */
  private speciesHelp(user: Human) {
    if (!((this.health < 0 || this.hasTrait(Trait.FakeDeath)) && this.lying)) {
      this.helpShakeAct(user);
      if (this !== user) log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} shook ${this.ckey ?? "npc"}/${this.name}`);
      return;
    }
    const weBreathe = !user.hasTrait(Trait.NoBreath);
    const weLung = user.getOrganSlot("lungs");
    if (weBreathe && weLung) void user.doCpr(this);
    else if (weBreathe) user.toChat("<span class='warning'>You have no lungs to breathe with, so you cannot perform CPR!</span>");
    else user.toChat("<span class='warning'>You do not breathe, so you cannot perform CPR!</span>");
  }

  /** species grab(): blocked, their art's grab, or grabbedby() */
  speciesGrab(user: Human) {
    if (this.preempted(user, Intent.Grab)) return;
    void this.grabbedBy(user);
  }

  /** species harm(): a punch, or a kick at someone on the floor, missing more the more hurt and tired the puncher is;
   *  a hard enough one knocks them down */
  private speciesHarm(user: Human) {
    if (this.preempted(user, Intent.Harm)) return;
    const sp = user.species;
    let atkVerb = sp.attackVerb;
    if (this.lying) atkVerb = ATTACK_EFFECT_KICK;
    // The original's switch tests ATTACK_EFFECT_SLASH || ATTACK_EFFECT_CLAW, which is only ever "slash"
    const effect = atkVerb === ATTACK_EFFECT_KICK ? ATTACK_EFFECT_KICK : atkVerb === "slash" ? "claw" : atkVerb === "smash" ? "smash" : "punch";
    user.doAttackAnimation(this, null, effect);
    const damage = rand(sp.punchDamageLow, sp.punchDamageHigh);
    const affecting = this.getBodypart(ranZone(user.zoneSelected));
    // punches miss by default, so a species that does no damage never lands one; kicks never miss
    let missChance = 100;
    if (sp.punchDamageLow) missChance = atkVerb === ATTACK_EFFECT_KICK ? 0 : Math.min(sp.punchDamageHigh / sp.punchDamageLow + user.getStaminaLoss() + user.getBruteLoss() * 0.5, 100);
    if (!damage || !affecting || prob(missChance)) {
      this.playSound(sp.missSound, 25, true, -1);
      this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)}'s ${atkVerb} misses ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)}'s ${atkVerb} misses you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} attempted to punch ${this.ckey ?? "npc"}/${this.name}`);
      return;
    }
    const zone = affecting.bodyZone;
    const armorBlock = this.runArmorCheck(zone, "melee");
    this.playSound(sp.attackSound, 25, true, -1);
    this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} ${atkVerb}ed ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} ${atkVerb}ed you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    this.lastAttacker = user.ckey;
    // spec_unarmedattacked() (golems: game/mobs/golems.ts)
    world.events.emit("humanPunched", user, this);
    const type = sp.attackType ?? "brute";
    if (atkVerb === ATTACK_EFFECT_KICK) {
      this.applyDamage(damage * 1.5, type, zone, armorBlock);
      log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} kicked ${this.ckey ?? "npc"}/${this.name}`);
    } else {
      this.applyDamage(damage, type, zone, armorBlock);
      this.applyDamage(damage * 1.5, "stamina", zone, armorBlock);
      log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} punched ${this.ckey ?? "npc"}/${this.name}`);
    }
    if (this.stat !== Stat.Dead && damage >= sp.punchStunThreshold) {
      this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} knocked ${escapeHtml(this.name)} down!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} knocked you down!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      // 50 total damage = 40 base stun + 40 stun modifier = 80 stun duration, which is the old base duration
      const knockdownDuration = 40 + (this.getStaminaLoss() + this.getBruteLoss() * 0.5) * 0.8;
      // apply_effect(): the armour that blocked the blow shortens it
      const hitPercent = (100 - armorBlock) / 100;
      if (hitPercent > 0) this.knockdown(knockdownDuration * hitPercent);
      world.events.emit("forcesay", this, HIT_APPENDS);
      log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} got a stun punch on ${this.ckey ?? "npc"}/${this.name}`);
    } else if (this.lying) world.events.emit("forcesay", this, HIT_APPENDS);
  }

  /** species disarm(): the shove. Into a wall, a table, someone else or a disposal bin it knocks them down; in the
   *  open it slows them and loosens their grip on a gun, and a second shove makes them drop it. Someone already down
   *  is kicked onto their side */
  private speciesDisarm(user: Human) {
    if (this.preempted(user, Intent.Disarm)) return;
    if (user.resting || user.knockdownUntil > Date.now()) return;
    if (user === this || user.loc === this.loc) return;
    user.doAttackAnimation(this, null, "disarm");
    this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
    if (this.slots.w_uniform) world.events.emit("touched", this.slots.w_uniform, user, null);
    world.events.emit("humanDisarmHit", this, user, user.zoneSelected);
    const oldTurf = this.loc;
    if (!oldTurf?.isTurf() || !user.loc) return;
    const shoveDir = dirTo(user.loc.x, user.loc.y, oldTurf.x, oldTurf.y);
    const shoveTurf = (oldTurf as Turf).getStep(shoveDir);
    let collateral: Human | null = null;
    let table: Atom | null = null;
    let bin: Atom | null = null;
    let shoveBlocked = false;
    // Thank you based whoneedsspace
    collateral = (shoveTurf?.contents.find((a) => a instanceof Human) as Human | undefined) ?? null;
    if (collateral) shoveBlocked = true;
    else {
      this.step(shoveDir);
      if (this.getTurf() === oldTurf) {
        table = shoveTurf?.contents.find((a) => a.isType("/obj/structure/table")) ?? null;
        bin = shoveTurf?.contents.find((a) => a.isType("/obj/machinery/disposal/bin")) ?? null;
        shoveBlocked = true;
      }
    }
    const now = Date.now();
    if (this.knockdownUntil > now && this.paralyzedUntil <= now) {
      this.paralyze(SHOVE_CHAIN_PARALYZE);
      this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} kicks ${escapeHtml(this.name)} onto their side!</span>`, `<span class='danger'>${escapeHtml(user.name)} kicks you onto your side!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      this.addTimer(() => this.setKnockdown(0), SHOVE_CHAIN_PARALYZE);
      log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} kicks ${this.ckey ?? "npc"}/${this.name} onto their side (paralyzing)`);
    }
    if (shoveBlocked && !this.isShoveKnockdownBlocked() && !this.buckledTo) {
      let directionalBlocked = false;
      // Directional checks to make sure that we're not shoving through a windoor or something like that
      if ((CARDINALS as readonly number[]).includes(shoveDir)) {
        const targetTurf = this.getTurf();
        const blocks = (T: Turf | null | undefined, dir: number) => !!T?.contents.some((O) => O.isType("/obj") && O.flags1 & ON_BORDER_1 && O.dir === dir && O.density);
        directionalBlocked = blocks(targetTurf, shoveDir) || (targetTurf !== shoveTurf && blocks(shoveTurf, turnAround(shoveDir)));
      }
      if ((!table && !collateral) || directionalBlocked) {
        this.knockdown(SHOVE_KNOCKDOWN_SOLID);
        user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} shoves ${escapeHtml(this.name)}, knocking them down!</span>`, `<span class='danger'>You shove ${escapeHtml(this.name)}, knocking them down!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} shoved ${this.ckey ?? "npc"}/${this.name}, knocking them down`);
      } else if (table) {
        this.knockdown(SHOVE_KNOCKDOWN_TABLE);
        user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} shoves ${escapeHtml(this.name)} onto the ${escapeHtml(table.name)}!</span>`, `<span class='danger'>You shove ${escapeHtml(this.name)} onto the ${escapeHtml(table.name)}!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        // 1 speed throws with no spin are basically just forcemoves with a hard collision check
        this.throwAt(table, 1, 1, null, false);
        log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} shoved ${this.ckey ?? "npc"}/${this.name} onto ${table.name} (table)`);
      } else if (collateral) {
        this.knockdown(SHOVE_KNOCKDOWN_HUMAN);
        collateral.knockdown(SHOVE_KNOCKDOWN_COLLATERAL);
        user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} shoves ${escapeHtml(this.name)} into ${escapeHtml(collateral.name)}!</span>`, `<span class='danger'>You shove ${escapeHtml(this.name)} into ${escapeHtml(collateral.name)}!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} shoved ${this.ckey ?? "npc"}/${this.name} into ${collateral.name}`);
      } else if (bin) {
        this.knockdown(SHOVE_KNOCKDOWN_SOLID);
        this.forceMove(bin);
        user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} shoves ${escapeHtml(this.name)} into the ${escapeHtml(bin.name)}!</span>`, `<span class='danger'>You shove ${escapeHtml(this.name)} into the ${escapeHtml(bin.name)}!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} shoved ${this.ckey ?? "npc"}/${this.name} into ${bin.name} (disposal bin)`);
      }
      return;
    }
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} shoves ${escapeHtml(this.name)}!</span>`, `<span class='danger'>You shove ${escapeHtml(this.name)}!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    let held = this.getActiveHeld();
    let knockedItem = false;
    if (!held?.isType(SHOVE_DISARMING_TYPE)) held = null;
    if (!this.movespeedModifiers.has(MOVESPEED_ID_SHOVE)) {
      this.addMovespeedModifier(MOVESPEED_ID_SHOVE, SHOVE_SLOWDOWN_STRENGTH);
      if (held) this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)}'s grip on the ${escapeHtml(held.name)} loosens!</span>`, `<span class='danger'>Your grip on the ${escapeHtml(held.name)} loosens!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      this.addTimer(() => this.clearShoveSlowdown(), SHOVE_SLOWDOWN_LENGTH);
    } else if (held) {
      this.dropItem(held);
      knockedItem = true;
      this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} drops the ${escapeHtml(held.name)}!!</span>`, `<span class='danger'>You drop the ${escapeHtml(held.name)}!!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    }
    const append = held ? (knockedItem ? ` causing them to drop ${held.name}` : ` loosening their grip on ${held.name}`) : "";
    log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} shoved ${this.ckey ?? "npc"}/${this.name}${append}`);
  }

  /** is_shove_knockdown_blocked(): anything worn (but the pockets) with BLOCKS_SHOVE_KNOCKDOWN */
  isShoveKnockdownBlocked(): boolean {
    for (const s of ["head", "wear_mask", "wear_suit", "w_uniform", "back", "gloves", "shoes", "belt", "s_store", "glasses", "ears", "wear_id"] as SlotName[]) {
      const C = this.slots[s] as (Item & { clothingFlags?: number }) | null;
      if (C?.isType("/obj/item/clothing") && (C.clothingFlags ?? 0) & BLOCKS_SHOVE_KNOCKDOWN) return true;
    }
    return false;
  }
  /** clear_shove_slowdown() */
  clearShoveSlowdown() {
    this.removeMovespeedModifier(MOVESPEED_ID_SHOVE);
    const active = this.getActiveHeld();
    if (active?.isType(SHOVE_DISARMING_TYPE)) this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} regains their grip on the ${escapeHtml(active.name)}!</span>`, `<span class='warning'>You regain your grip on the ${escapeHtml(active.name)}</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
  }

  /** attack_paw(): help shakes; disarm always drops what's held, or (for a monkey with no player, or now and then)
   *  tackles or pins; a bite only gets through what can be injected through, and past the shields */
  override attackPaw(M: Mob): boolean {
    if (!(M instanceof Living)) return false;
    const damZone = pick([BODY_ZONE_CHEST, "l_hand", "r_hand", "l_leg", "r_leg"]);
    const affecting = this.getBodypart(ranZone(damZone)) ?? this.getBodypart(BODY_ZONE_CHEST);
    if (M.intent === Intent.Help) {
      super.attackPaw(M);
      return false;
    }
    if (M.intent === Intent.Disarm) {
      const I = this.getActiveHeld();
      if (I && this.dropItem(I)) {
        this.playSound("sound/weapons/slash.ogg", 25, true, -1);
        this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} disarmed ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} disarmed you!</span>`);
      } else if (!M.client || prob(5)) {
        // only natural monkeys get to stun reliably, (they only do it occasionaly)
        this.playSound("sound/weapons/pierce.ogg", 25, true, -1);
        const now = Date.now();
        if (this.knockdownUntil > now && this.paralyzedUntil <= now) {
          this.paralyze(40);
          log(LogCategory.Attack, `${M.ckey ?? "npc"}/${M.name} pinned ${this.ckey ?? "npc"}/${this.name}`);
          this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} has pinned ${escapeHtml(this.name)} down!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} has pinned you down!</span>`);
        } else {
          this.knockdown(30);
          log(LogCategory.Attack, `${M.ckey ?? "npc"}/${M.name} tackled ${this.ckey ?? "npc"}/${this.name}`);
          this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} has tackled ${escapeHtml(this.name)} down!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} has tackled you down!</span>`);
        }
      }
    }
    const zone = affecting?.bodyZone ?? BODY_ZONE_CHEST;
    // Thick suits can stop monkey bites
    if (this.canInject(M, true, zone)) {
      // a successful bite, which handles the disease contraction
      if (super.attackPaw(M)) {
        const damage = rand(1, 3);
        if (this.checkShields(M, damage, `the ${escapeHtml(M.name)}`)) return false;
        if (this.stat !== Stat.Dead) this.applyDamage(damage, "brute", zone, this.runArmorCheck(zone, "melee"));
      }
      return true;
    }
    return false;
  }

  /** help_shake_act(): on yourself, checking yourself over; on someone else, your
   *  prints on their outermost clothes as you shake or hug them */
  override helpShakeAct(M: Carbon): void {
    if (!(M instanceof Carbon)) return;
    if (this === M) {
      // the durathread strand comes off instead of the check
      if (!Human.removeOwnStrand?.(this)) this.checkSelfForInjuries();
      return;
    }
    const worn = this.slots.wear_suit ?? this.slots.w_uniform;
    if (worn) world.events.emit("touched", worn, M, null);
    super.helpShakeAct(M);
  }
  /** Takes off the durathread strand around your own neck, if there is one (status_effects.ts) */
  static removeOwnStrand: ((H: Human) => boolean) | null = null;
  /** Cuts the durathread strand from around someone's neck, if there is one (status_effects.ts) */
  static cutStrand: ((C: Carbon, user: Mob) => boolean) | null = null;
  /** handle_embedded_objects() and the removal link check_self_for_injuries() gives, set by embedding.ts (it imports us) */
  static handleEmbeddedObjects: ((H: Human) => void) | null = null;
  static embeddedObjectLink: ((H: Human, L: Bodypart, I: Item) => string) | null = null;

  /** check_self_for_injuries(): each limb's state in words (or numbers, if self-aware; hallucinations make it look
   *  worse), what's stuck in it, what's missing, bleeding, fatigue, hunger, hurt organs and quirks */
  checkSelfForInjuries() {
    this.visibleMessage(`${escapeHtml(this.name)} examines ${pThem(this)}self.`, "<span class='notice'>You check yourself for injuries.</span>");
    const selfAware = this.hasTrait(Trait.SelfAware);
    const missing = ["head", "chest", "l_arm", "r_arm", "l_leg", "r_leg"];
    for (const LB of this.bodyparts) {
      const at = missing.indexOf(LB.bodyZone);
      if (at >= 0) missing.splice(at, 1);
      // don't show injury text for fake bodyparts; ie chainsaw arms or synthetic armblades
      if (LB.isPseudopart) continue;
      const max = LB.maxDamage;
      let status = "";
      let brute = LB.bruteDam;
      let burn = LB.burnDam;
      if (this.hallucination) {
        if (prob(30)) brute += rand(30, 40);
        if (prob(30)) burn += rand(30, 40);
      }
      if (selfAware) {
        status = `${brute} brute damage and ${burn} burn damage`;
        if (!brute && !burn) status = "no damage";
      } else {
        if (brute > 0) status = LB.lightBruteMsg;
        if (brute > max * 0.4) status = LB.mediumBruteMsg;
        if (brute > max * 0.8) status = LB.heavyBruteMsg;
        if (brute > 0 && burn > 0) status += " and ";
        if (burn > max * 0.8) status += LB.heavyBurnMsg;
        else if (burn > max * 0.2) status += LB.mediumBurnMsg;
        else if (burn > 0) status += LB.lightBurnMsg;
        if (status === "") status = "OK";
      }
      const noDamage = status === "OK" || status === "no damage";
      this.toChat(`\t <span class='${noDamage ? "notice" : "warning"}'>Your ${escapeHtml(LB.name)} ${selfAware ? "has" : "is"} ${status}.</span>`);
      for (const I of LB.embeddedObjects) this.toChat(`\t ${Human.embeddedObjectLink?.(this, LB, I) ?? ""}`);
    }
    for (const t of missing) this.toChat(`<span class='boldannounce'>Your ${parseZone(t)} is missing!</span>`);
    if (this.bleedRate) this.toChat("<span class='danger'>You are bleeding!</span>");
    const stamina = this.getStaminaLoss();
    if (stamina) this.toChat(stamina > 30 ? "<span class='info'>You're completely exhausted.</span>" : "<span class='info'>You feel fatigued.</span>");
    // The original tests the mildest threshold first, so only it is ever reached
    if (selfAware) {
      if (this.toxLoss > 10) this.toChat("<span class='danger'>You feel sick.</span>");
      if (this.oxyLoss > 10) this.toChat("<span class='danger'>You feel lightheaded.</span>");
    }
    if (!this.hasTrait(Trait.NoHunger)) {
      const n = this.nutrition;
      if (n >= NUTRITION_LEVEL_FULL) this.toChat("<span class='info'>You're completely stuffed!</span>");
      else if (n >= NUTRITION_LEVEL_WELL_FED) this.toChat("<span class='info'>You're well fed!</span>");
      else if (n >= NUTRITION_LEVEL_FED) this.toChat("<span class='info'>You're not hungry.</span>");
      else if (n >= NUTRITION_LEVEL_HUNGRY) this.toChat("<span class='info'>You could use a bite to eat.</span>");
      else if (n >= NUTRITION_LEVEL_STARVING) this.toChat("<span class='info'>You feel quite hungry.</span>");
      else if (n >= 0) this.toChat("<span class='danger'>You're starving!</span>");
    }
    // the damaged and broken organs, listed with the original's grammar
    const broken: string[] = [];
    const damaged: string[] = [];
    for (const organ of Carbon.internalOrgans?.(this) ?? []) {
      if (organ.failing) {
        if (broken.length) broken.push(", ");
        broken.push(organ.name);
      } else if (organ.damage > organ.lowThreshold) {
        if (damaged.length) damaged.push(", ");
        damaged.push(organ.name);
      }
    }
    const listed = (list: string[]): [string, boolean] => {
      let plural = false;
      if (list.length > 1) {
        list.splice(list.length - 1, 0, "and ");
        plural = true;
      } else if (list[0].endsWith("s")) plural = true;
      return [list.join(""), plural];
    };
    if (broken.length) {
      const [msg, plural] = listed(broken);
      this.toChat(`<span class='warning'> Your ${escapeHtml(msg)} ${plural ? "are" : "is"} non-functional!</span>`);
    }
    if (damaged.length) {
      const [msg, plural] = listed(damaged);
      this.toChat(`<span class='info'>Your ${escapeHtml(msg)} ${plural ? "are" : "is"} hurt.</span>`);
    }
    if (this.quirks.length) this.toChat(`<span class='notice'>You have these quirks: ${escapeHtml(this.quirks.join(", "))}.</span>`);
  }

  /** do_cpr(): with both mouths uncovered, three seconds of breaths for someone in crit, at most once every three
   *  seconds; air only helps those with lungs who breathe */
  async doCpr(C: Carbon) {
    if (C.stat === Stat.Dead || C.hasTrait(Trait.FakeDeath)) return void this.toChat(`<span class='warning'>${escapeHtml(C.name)} is dead!</span>`);
    if (this.isMouthCovered()) return void this.toChat("<span class='warning'>Remove your mask first!</span>");
    // the original names the rescuer's pronoun here, not the patient's
    if (C.isMouthCovered()) return void this.toChat(`<span class='warning'>Remove ${pTheir(this)} mask first!</span>`);
    if (C.cprTime >= world.time + 30) return;
    this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} is trying to perform CPR on ${escapeHtml(C.name)}!</span>`, `<span class='notice'>You try to perform CPR on ${escapeHtml(C.name)}... Hold still!</span>`);
    if (!(await this.doAfter(30, C, { needHands: false }))) return void this.toChat(`<span class='warning'>You fail to perform CPR on ${escapeHtml(C.name)}!</span>`);
    const theyBreathe = !C.hasTrait(Trait.NoBreath);
    const theyLung = C.getOrganSlot("lungs");
    if (C.health > C.critThreshold) return;
    this.visibleMessage(`${escapeHtml(this.name)} performs CPR on ${escapeHtml(C.name)}!`, `<span class='notice'>You perform CPR on ${escapeHtml(C.name)}.</span>`);
    world.events.emit("performedCpr", this);
    C.cprTime = world.time;
    log(LogCategory.Attack, `${this.ckey ?? "npc"}/${this.name} CPRed ${C.ckey ?? "npc"}/${C.name}`);
    if (theyBreathe && theyLung) {
      C.adjustOxyLoss(-Math.min(C.getOxyLoss(), 7));
      C.updateHealth();
      C.toChat("<span class='unconscious'>You feel a breath of fresh air enter your lungs... It feels good...</span>");
    } else if (theyBreathe) C.toChat("<span class='unconscious'>You feel a breath of fresh air... but you don't feel any better...</span>");
    else C.toChat("<span class='unconscious'>You feel a breath of fresh air... which is a sensation you don't recognise...</span>");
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
    this.playSound((user as Human).species.attackSound, 25, true, -1);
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
  /** canUseTopic(): able to use interfaces, and next to it (or holding it) when it must be, unless telekinesis reaches */
  override canUseTopic(M: Atom, beClose = false, _noDextery = false, noTk = false): boolean {
    if (!this.mobilityUi) {
      this.toChat("<span class='warning'>You can't do that right now!</span>");
      return false;
    }
    if (!this.adjacent(M) && M.loc !== this) {
      if (!beClose || (!noTk && this.hasMutation(TK) && tkMaxRangeCheck(this, M))) return true;
      this.toChat("<span class='warning'>You are too far away!</span>");
      return false;
    }
    return true;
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
    for (const BP of this.bodyparts) for (const I of BP.embeddedObjects) lines.push(`<B>${he} ${has} ${aAn(I.name)} embedded in ${their} ${escapeHtml(BP.name)}!</B>`);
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
      eyeBlur: this.eyeBlurry,
      weather: Human.weatherOverhead?.(this) ?? null,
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

  /** The weather overhead, for the view's weather overlay (game/weather.ts) */
  static weatherOverhead: ((h: Human) => string | null) | null = null;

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
    // Stuff jammed in your limbs hurts
    if ((this.stat as Stat) !== Stat.Dead) Human.handleEmbeddedObjects?.(this);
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
  /** makeTrail(): nothing without blood, or while not bleeding, or bandaged */
  override makeTrail(targetTurf: Turf | null, start: Atom | null, direction: number) {
    if (this.noBlood() || !this.bleedRate || this.bleedsuppress) return;
    super.makeTrail(targetTurf, start, direction);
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
      BP.embeddedObjects = BP.embeddedObjects.filter((I) => I);
      tempBleed += 0.5 * BP.embeddedObjects.length;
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
  /** IsVocal(): no lungs, no voice (unless the species never breathes), and a mime keeps quiet */
  override isVocal() {
    if (!this.species.traits.includes(Trait.NoBreath) && !this.contents.some((o) => (o as Atom & { slot?: string; owner?: unknown }).slot === "lungs" && (o as Atom & { owner?: unknown }).owner === this)) return false;
    if (this.mind) return !this.miming;
    return true;
  }
  override canSpeak() {
    if (this.miming) return false;
    if (this.slots.wear_mask && (this.slots.wear_mask as any).muzzle) return false;
    if (this.hasTrait(Trait.Mute)) return false; // Mute gene, vow of silence
    return super.canSpeak();
  }

}

const HUNGER_FACTOR = 0.1;
const MAX_SATIETY = 600;
const SANITY_DISTURBED = 75;
export const NUTRITION_LEVEL_FULL = 550;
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
  H.features = { ...H.features, ethcolor: ETHEREAL_COLOR_LIST[pick(Object.keys(ETHEREAL_COLOR_LIST))], tail_lizard: pickAcc("tails/lizard"), snout: pickAcc("snouts"), horns: pickAcc("horns"), frills: pickAcc("frills"), spines: pickAcc("spines"), body_markings: pickAcc("body_markings"), moth_wings: pickAcc("moth_wings") };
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
