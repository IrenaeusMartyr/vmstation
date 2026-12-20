// /mob/living/carbon and /mob/living/carbon/human. The main character of ss13.
// a fleshy bag of organs in a jumpsuit, holding a toolbox, about to make poor decisions
import { settings } from "../../config";
import { BulletAct, REFLECT_NORMAL, EmpProtect } from "../../engine/atom";
import { BLOOD_VOLUME_NORMAL, BLOOD_VOLUME_SAFE, BLOOD_VOLUME_OKAY, BLOOD_VOLUME_BAD, BLOOD_VOLUME_SURVIVE, type BloodData } from "../reagents/blood_types";
import type { Projectile } from "../combat/weapons";
import { STAGE_THREE } from "../../engine/singularity_stage";
import type { Mecha } from "../mecha/mecha";
import { hotspotExpose } from "../atmos/air";
import { Fullscreen } from "../../engine/fullscreen";
import type { Mind } from "../mind";
import type { HudPacket, HudSlot, Overlay } from "@vmstation/shared";
import { dirTo, ALL_DIRS, EAST, NORTH, SOUTH, WEST, maskedIcon } from "@vmstation/shared";
import { NO_FEMALE_UNIFORM, FEMALE_UNIFORM_FULL } from "../items/clothing_defines";
import { HumanRide } from "./riding";
import { Living, HEALTH_THRESHOLD_DEAD, GRAB_AGGRESSIVE, COMBAT_MESSAGE_RANGE, type AlertEntry, type AnimalAttackerLiving, type DamageKind } from "./living";
import { uiStyle2Icon } from "../../net/player";
import { StatusFlag, Mob, Stat, Intent, NODROP, BEING_REMOVED, CLICK_CD_BREAKOUT, CLICK_CD_MELEE, CLICK_CD_RANGE, type ClickParams, whileEquipping } from "../../engine/mob";
import type { Clothing, Gloves, IdCard, Shoes } from "../items/items";
import type { Cleanable } from "../effects/effects";
import { BLOOD_LOSS_IN_SPREAD, BLOOD_LOSS_PER_STEP } from "../blood_states";
import type { Pda } from "../items/pda";
import { Item, ABSTRACT, SLOT_BACK, SLOT_BELT, SLOT_EARS, SLOT_EYES, SLOT_FEET, SLOT_GLOVES, SLOT_HEAD, SLOT_ICLOTHING, SLOT_ID, SLOT_MASK, SLOT_NECK, SLOT_OCLOTHING, TRIGGER_GUARD_NORMAL, BodyCover, FlagsInv, type AttackType } from "../../engine/item";
import { Movable, MovementType, type ThrownThing } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Atom, escapeHtml, ColourPriority } from "../../engine/atom";
import { type ArmorType, UNACIDABLE } from "../../engine/obj";
import { doSparks } from "../effects/effects";
import type { Slime } from "./slime";
import { edgeTarget } from "../effects/edge";
import { loadCorpseRot } from "../components/rot";
import { registerType } from "../../engine/registry";
import { dmiPath } from "../../engine/iconpaths";
import { world } from "../../engine/world";
import { resolvedVars, define, initial } from "../../engine/typetree";
import { log, LogCategory } from "../../log";
import { HULK, TK, STONER } from "../genetics/mutation";
import { tkMaxRangeCheck } from "../telekinesis";
import { openUI, closeUIFor } from "../ui";
import type { Tank } from "../items/tanks";
import { aAn, capitalize, theName, displayTimeText, pAre, pDo, pHave, pick, prob, pS, pTheir, pThem, pThey, rand, shuffle } from "../util";
import { ghostOf } from "./observer";
import { accessories, randomSkinTone, randomHairStyle, randomFacialHairStyle } from "./appearance_data";
import { newSpecies, speciesHooks, type Species } from "./species";
import { Physiology } from "./physiology";
import { addBloodDNA, addFingerprint, returnBloodDNA } from "../forensics";
import { ENVIROSUIT, PLASMAMAN_TANK, SpeciesTrait, BODYTEMP_NORMAL, NUTRITION_LEVEL_FULL, NUTRITION_LEVEL_WELL_FED, NUTRITION_LEVEL_FED, NUTRITION_LEVEL_HUNGRY, NUTRITION_LEVEL_STARVING, NUTRITION_LEVEL_FAT } from "./species_defines";
import { MobLayer, overlayLayer } from "./mob_layers";
import { randomBloodType, randomFeatures } from "./names";
import { SSblackbox, FeedbackType } from "../blackbox";
import { ETHEREAL_COLOR_LIST } from "./ethereal_charge";
import { namesFile } from "../strings";
import { Headset } from "../radio";
import { RADIO_CHANNELS } from "../communications";
import { livingRadio, MODE_DEPARTMENT, MODE_HEADSET } from "../speech";
import { ITALICS, REDUCE_RANGE } from "../../engine/item";
import { Reagents } from "../reagents/holder";
import type { Reagent } from "../reagents/reagent";
import type { Account } from "../economy";
import { getAccount } from "../bank_accounts";
import { Trait, EYES_COVERED } from "../../engine/traits";
import { DAMAGE_PRECISION, BODY_ZONE_CHEST, Bodypart, createBodyparts, getBodypart, getMissingLimbs, checkZone, hasHandForHeldIndex, ranZone, takeOverallDamage, takeBodypartDamage, healOverallDamage, regenerateLimbs, damageOverlays, parseZone, BODYPART_ORGANIC, BODYPART_ROBOTIC } from "./bodyparts";
import { honkify } from "../cluwne";
import { sleep, globalProc } from "../../engine/datum";
export { NUTRITION_LEVEL_FULL } from "./species_defines";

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

/** The overlay layer each worn slot is drawn on */
const WORN_LAYER: Partial<Record<SlotName, MobLayer>> = {
  w_uniform: MobLayer.Uniform, wear_id: MobLayer.Id, gloves: MobLayer.Gloves, shoes: MobLayer.Shoes, ears: MobLayer.Ears, wear_suit: MobLayer.Suit,
  glasses: MobLayer.Glasses, belt: MobLayer.Belt, s_store: MobLayer.SuitStore, back: MobLayer.Back, neck: MobLayer.Neck, wear_mask: MobLayer.Facemask,
  head: MobLayer.Head, handcuffed: MobLayer.Handcuff, legcuffed: MobLayer.Legcuff,
};
/** The worn sprite's state, as each update_inv_*() picks it: gloves, the belt and suit storage draw the item_state
 *  (or the icon_state without one), the ID slot the item_state alone ("card-id" for every card), every other slot the
 *  icon_state */
function wornStateOf(item: Item, slot: SlotName): string {
  if (slot === "wear_id") return item.itemState ?? "";
  if (slot === "gloves" || slot === "belt" || slot === "s_store") return item.itemState || item.iconState;
  return item.iconState;
}
/** GLOB.limb_icon_cache: the limbs drawn for each render key */
/** Only for telling who's so close to death that they hear the other side */
const HEALTH_THRESHOLD_NEARDEATH = -90;
const LIMB_ICON_CACHE = new Map<string, Overlay[]>();
/** The slot each flags_inv bit hides, for check_obscured_slots() */
const OBSCURING_FLAGS: readonly (readonly [FlagsInv, SlotName])[] = [
  [FlagsInv.HideNeck, "neck"], [FlagsInv.HideMask, "wear_mask"], [FlagsInv.HideEyes, "glasses"], [FlagsInv.HideEars, "ears"], [FlagsInv.HideGloves, "gloves"],
  [FlagsInv.HideJumpsuit, "w_uniform"], [FlagsInv.HideShoes, "shoes"], [FlagsInv.HideSuitStorage, "s_store"],
];
/** The species' offset_features key (OFFSET_*) each worn slot is moved by */
const WORN_OFFSET: Partial<Record<SlotName, string>> = {
  w_uniform: "uniform", wear_id: "id", gloves: "gloves", glasses: "glasses", ears: "ears", shoes: "shoes", s_store: "s_store", wear_mask: "mask",
  head: "head", belt: "belt", back: "back", wear_suit: "suit", neck: "neck",
};

/** get_body_slots()'s order */
const HUMAN_BODY_SLOTS: SlotName[] = ["back", "s_store", "handcuffed", "legcuffed", "wear_suit", "gloves", "shoes", "belt", "wear_id", "l_store", "r_store", "w_uniform"];
/** get_head_slots()'s order */
const HUMAN_HEAD_SLOTS: SlotName[] = ["head", "wear_mask", "neck", "glasses", "ears"];
/** get_storage_slots() */
const HUMAN_STORAGE_SLOTS: SlotName[] = ["back", "belt", "l_store", "r_store", "s_store"];
export const ALL_SLOTS: SlotName[] = ["w_uniform", "wear_suit", "shoes", "gloves", "ears", "glasses", "wear_mask", "head", "neck", "back", "belt", "wear_id", "l_store", "r_store", "s_store", "handcuffed", "legcuffed"];

// ---- carbon ----
// Body temperature (__DEFINES/atmospherics.dm)
const BODYTEMP_HEAT_DAMAGE_LIMIT = BODYTEMP_NORMAL + 50;
const BODYTEMP_COLD_DAMAGE_LIMIT = BODYTEMP_NORMAL - 50;
// Radiation (__DEFINES/radiation.dm)
const RAD_LOSS_PER_TICK = 0.5;
/** RAD_TOX_COEFFICIENT: the toxin damage per tick is log(radiation - RAD_MOB_SAFE) times this */
const RAD_TOX_COEFFICIENT = 0.08;
/** RAD_MOB_SAFE: the radiation a mob can take without the toxin damage */
const RAD_MOB_SAFE = 500;
/** BODYTEMP_AUTORECOVERY_DIVISOR: the bigger this is, the slower the body recovers its own temperature */
const BODYTEMP_AUTORECOVERY_DIVISOR = 11;
/** BODYTEMP_AUTORECOVERY_MINIMUM: the minimum the body changes its own temperature by, per tick */
const BODYTEMP_AUTORECOVERY_MINIMUM = 12;
/** DISGUST_LEVEL_* */
export const DISGUST_LEVEL_MAXEDOUT = 150;
export const DISGUST_LEVEL_DISGUSTED = 75;
export const DISGUST_LEVEL_VERYGROSS = 50;
export const DISGUST_LEVEL_GROSS = 25;

/** GLOB.hit_appends: what a stun punch knocks out of someone mid-sentence */
export const HIT_APPENDS = ["-OOF", "-ACK", "-UGH", "-HRNK", "-HURGH", "-GLORF"];

/** How cuff_resist() gets them off: worked off over their breakout time, broken in five seconds, or broken at once */
export enum CuffBreak {
  None = 0,
  Fast = 1,
  Instant = 2,
}

/** The parts of an internal organ a carbon reaches for (medical/organs.ts imports this module) */
interface CarbonOrgan {
  type: string;
  name: string;
  slot: string;
  decoyOverride?: boolean;
  isType(path: string): boolean;
  remove(M: Carbon, special?: boolean, noIdTransfer?: boolean): void;
  qdel(): void;
  damage: number;
  lowThreshold: number;
  failing: boolean;
  brainDeath?: boolean;
  applyDamage(d: number, maximum?: number): void;
  setDamage(d: number): void;
}

/** CHANGELING_DRAIN: the source of an absorbed victim's husking and ruined DNA */
const CHANGELING_DRAIN = "drain";

/** SCAN_REAGENTS in clothing_flags (items.ts ClothingFlag.ScanReagents) */
const SCAN_REAGENTS = 1 << 9;
/** CRAWLING_ADD_SLOWDOWN and SOFTCRIT_ADD_SLOWDOWN */
const CRAWLING_ADD_SLOWDOWN = 4;
const SOFTCRIT_ADD_SLOWDOWN = 2;

export class Carbon extends Living {
  /** movement_delay(): a tighter grab, missing legs (and then arms), leg cuffs, crawling and soft crit all slow them down */
  override movementDelay(): number {
    const flightpack = (this.getSlot("back") as (Item & { flight?: boolean }) | null)?.flight;
    let d = super.movementDelay() + this.grabState * (flightpack ? 3 : 1);
    if (!this.getLegIgnore()) {
      const legs = this.getNumLegs();
      d += 6 - 3 * legs;
      // Crawling is harder with fewer arms
      if (!legs) d += 6 - 3 * this.getNumArms();
      const cuffs = this.getSlot("legcuffed");
      if (cuffs) d += cuffs.slowdown;
    }
    if (this.lying) d += CRAWLING_ADD_SLOWDOWN;
    if (this.stat === Stat.SoftCrit) d += SOFTCRIT_ADD_SLOWDOWN;
    return d;
  }
  /** fall(): it's the turf's handle_fall(), so it doesn't call the mob's, which does nothing */
  override fall(forced: boolean) {
    (this.loc as Turf | null)?.handleFall?.(this, forced);
  }
  /** rotate_on_lying: alien larvae and humanoids have sprites for lying down instead */
  rotateOnLying = true;
  /** carbon/update_transform(): turned to the angle they lie at, a little lower, and on their side rather than their face */
  override updateTransform() {
    if (this.lying === this.lyingPrev || !this.rotateOnLying) return;
    this.turn = (this.turn + this.lying - this.lyingPrev + 360) % 360;
    this.pixelY = this.getStandardPixelYOffset(this.lying);
    if (this.lying && !this.lyingPrev && this.dir & (EAST | WEST)) this.dir = pick([NORTH, SOUTH]);
  }
  override canMobAutoclick(object: Atom, params: Record<string, number>): number {
    return this.getActiveHeld()?.canItemAutoclick(object, params) ?? 0;
  }
  override canMobMousedown(object: Atom | null, params: Record<string, number>): Item | null {
    return this.getActiveHeld()?.canItemMouseDown(object, params) ?? null;
  }
  /** attacked_by(): the limb that was hit, which may bleed on what's worn on the head, and may come off */
  override attackedBy(I: Item, user: Mob) {
    const aimed = checkZone(user.zoneSelected);
    // missing limb? we select the first bodypart (you can never have zero, because of chest)
    const affecting = this.getBodypart(user === this ? aimed : ranZone(user.zoneSelected)) ?? this.bodyparts[0];
    this.lastAttacker = user.userkey;
    log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} attacked ${this.userkey ?? "npc"}/${this.name} with ${I.name} (${I.force} ${I.damtype}, ${affecting.bodyZone})`);
    this.sendItemAttackMessage(I, user, affecting.name);
    if (!I.force) return;
    this.applyDamage(I.force, I.damtype as DamageKind, affecting.bodyZone);
    if (I.damtype === "brute" && affecting.status === BODYPART_ORGANIC && prob(33)) {
      this.bloodyMeleeHit(I, user);
      if (affecting.bodyZone === "head") {
        for (const slot of ["wear_mask", "neck", "head"] as const) {
          const worn = this.getSlot(slot);
          if (worn) world.events.emit("addMobBlood", worn, this);
        }
        this.updateIcon();
      }
    }
    // dismemberment
    if (prob(speciesHooks.dismembermentChance(I, affecting)) && affecting.dismember(I.damtype)) {
      world.events.emit("addMobBlood", I, this);
      this.getTurf()?.playSound(speciesHooks.dismemberSound(I), 80, true);
    }
    world.events.emit("meleeHit", this, I, user, affecting.bodyZone);
  }
  /** check_limb_hit(): when a limb is missing the damage is actually passed to the chest */
  override checkLimbHit(hitZone: string): string | null {
    return this.getBodypart(hitZone) ? hitZone : "chest";
  }
  /** check_projectile_dismemberment(): a limb already within the round's bonus of its limit comes off. damtype is the
   *  projectile's item damtype, which is never set off BRUTE */
  override checkProjectileDismemberment(P: Projectile, defZone: string | null) {
    const affecting = defZone ? this.getBodypart(defZone) : null;
    if (affecting && affecting.dismemberable && affecting.getDamage() >= affecting.maxDamage - P.dismemberment) affecting.dismember("brute");
  }
  /** last_mind: the last mind to control this body, for blood-based cloning */
  lastMind: Mind | null = null;
  /** do_after_coefficent(): how sane you are alters the delay (only carbons have moods) */
  override doAfterCoefficient(): number {
    let c = super.doAfterCoefficient();
    const sanity = Human.sanityOf?.(this);
    if (sanity !== undefined) {
      if (sanity <= SANITY_DISTURBED) c *= 1.25;
      else if (sanity >= SANITY_NEUTRAL) c *= 0.9;
    }
    return c;
  }
  /** carbon take_bodypart_damage(): one random limb that can still take it */
  override takeBodypartDamage(brute = 0, burn = 0, stamina = 0, updatingHealth = true, requiredStatus: number | null = null, checkArmor = false) {
    takeBodypartDamage(this, brute, burn, stamina, updatingHealth, requiredStatus, checkArmor);
  }
  /** carbon take_overall_damage(): spread over the bodyparts */
  override takeOverallDamage(brute = 0, burn = 0, stamina = 0, updatingHealth = true) {
    takeOverallDamage(this, brute, burn, stamina, updatingHealth);
  }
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
  /** getorgan(): the first organ of a type */
  getOrgan(path: string) {
    return Carbon.internalOrgans?.(this).find((o) => o.isType(path)) ?? null;
  }
  /** new path(); Insert(): set by medical/organs.ts */
  static newOrgan: ((C: Carbon, path: string, special: boolean, dropIfReplaced: boolean) => void) | null = null;
  /** A new organ of a type put in */
  insertNewOrgan(path: string, special = false, dropIfReplaced = true) {
    Carbon.newOrgan?.(this, path, special, dropIfReplaced);
  }
  /** carbon/regenerate_organs(): without a species, the lungs, heart, tongue, eyes and ears it's missing */
  regenerateOrgans() {
    for (const [slot, path] of [["lungs", "/obj/item/organ/lungs"], ["heart", "/obj/item/organ/heart"], ["tongue", "/obj/item/organ/tongue"], ["eye_sight", "/obj/item/organ/eyes"], ["ears", "/obj/item/organ/ears"]] as const) {
      if (!this.getOrganSlot(slot)) this.insertNewOrgan(path);
    }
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
    this.lastSpecial = world.time + CLICK_CD_BREAKOUT;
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
    await sleep(30);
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
    this.lastSpecial = world.time + cd;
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

  /**
   * update_handcuffed() and update_inv_legcuffed()'s alerts, thrown with the restraints as new_master: the "template"
   * of the player's UI style with the cuffs drawn on it. Worked out from what is on, however it came off
   */
  override thrownAlerts(): AlertEntry[] {
    const out = super.thrownAlerts();
    for (const [id, I] of [["handcuffed", this.handcuffed], ["legcuffed", this.legcuffed]] as const) {
      if (!I) continue;
      const v = resolvedVars(`/obj/screen/alert/restrained/${id}`);
      const color = typeof I.color === "string" && I.color.startsWith("#") ? I.color : undefined;
      out.push({ id, icon: uiStyle2Icon(this.client?.prefs.uiStyle), state: "template", name: String(v.name ?? ""), desc: String(v.desc ?? ""), image: [{ icon: I.icon, state: I.iconState, color }] });
    }
    return out;
  }

  /** /obj/screen/inventory/hand/update_icon(): the hand slots show the cuffs, and the hands that are gone */
  handSlotOverlays(): Pick<HudPacket, "handcuffed" | "blockedHands"> {
    return { handcuffed: !!this.handcuffed, blockedHands: (["l", "r"] as const).filter((_, i) => !hasHandForHeldIndex(this, i + 1)) };
  }

  /** Cuffed (update_handcuffed()): the hands empty and let go of whatever they were pulling */
  cuffHands(cuffs: Item) {
    this.equipToSlot(cuffs, "handcuffed", true);
    this.dropAllHeld();
    this.stopPulling();
  }
  /** The handcuffs are off, and whatever only holds the cuffed lets go */
  uncuffed() {
    this.handcuffed = null;
    world.events.emit("clearMoodEvent", this, "handcuffed");
    if (this.buckledTo?.buckleRequiresRestraints) this.buckledTo.unbuckleMob(this);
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
    if (wasHandcuffs) this.uncuffed();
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
        doSparks(5, true, this);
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
    return !!this.getSlot("wear_mask")?.isType("/obj/item/clothing/mask/muzzle");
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
    this.nextClick = world.time + 5;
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
    if (!I || I === this.heldGrab) {
      if (this.pulling instanceof Living && this.grabState >= GRAB_AGGRESSIVE) {
        const throwableMob = this.pulling;
        if (!throwableMob.buckledTo) {
          thrownThing = throwableMob;
          this.stopPulling();
          // The pacifist lets go gently, and throws them anyway
          if (this.hasTrait(Trait.Pacifism)) this.toChat(`<span class='notice'>You gently let go of ${escapeHtml(throwableMob.name)}.</span>`);
          const startT = this.getTurf(), endT = target.getTurf();
          if (startT && endT) log(LogCategory.Attack, `${this.userkey ?? "npc"}/${this.name} has thrown ${throwableMob.userkey ?? "npc"}/${throwableMob.name} (grab) from (${startT.x},${startT.y},${startT.z}) towards (${endT.x},${endT.y},${endT.z})`);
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
    log(LogCategory.Attack, `${this.userkey ?? "npc"}/${this.name} has thrown ${thrownThing.name}`);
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
    if (C.species?.has(SpeciesTrait.Noflash)) return false;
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
            if (!this.hasTrait(Trait.Nearsight)) this.toChat("<span class='warning'>Your eyes start to burn badly!</span>");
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
  /** get_arm_ignore(): those who can be cuffed without two arms */
  getArmIgnore() {
    return false;
  }
  /** update_mobility(): no arms and no legs, no moving */
  override canMove() {
    return super.canMove() && (this.getLegIgnore() || this.getNumArms() > 0 || this.getNumLegs() > 0);
  }
  /** get_bodypart() */
  getBodypart(zone: string): Bodypart | null {
    return getBodypart(this, zone);
  }
  /** get_holding_bodypart_of_item(): the hand (hand_bodyparts[index]) holding it */
  getHoldingBodypartOfItem(I: Item): Bodypart | null {
    const index = this.held.indexOf(I) + 1;
    return (index && this.bodyparts.find((BP) => BP.heldIndex === index)) || null;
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
  /** stam_regen_start_time: after a blow to its stamina, the world.time a carbon starts to recover */
  stamRegenStartTime = 0;
  /** stam_paralyzed: too exhausted to keep going */
  stamParalyzed = false;
  override isParalyzed(includeStamcrit = true): boolean {
    return super.isParalyzed() || (includeStamcrit && this.stamParalyzed);
  }
  override updateStamina() {
    const stam = this.getStaminaLoss();
    if (stam > DAMAGE_PRECISION && this.maxHealth - stam <= this.critThreshold && !this.stat) this.enterStamcrit();
    else if (this.stamParalyzed) this.stamParalyzed = false;
    else return;
    this.updateMobility();
  }
  private enterStamcrit() {
    if (!(this.statusFlags & StatusFlag.CanKnockdown) || this.hasTrait(Trait.StunImmune)) return;
    // continuous effect, so we don't want it to increment the stuns absorbed
    if (this.absorbStun(0)) return;
    if (!this.isParalyzed()) this.toChat("<span class='notice'>You're too exhausted to keep going...</span>");
    this.stamParalyzed = true;
  }
  /** handle_bodyparts(): the limbs recover from exhaustion */
  private handleBodyparts() {
    const regen = this.stamRegenStartTime <= world.time;
    // make sure we remove the stamcrit
    let update = regen && this.stamParalyzed;
    for (const BP of this.bodyparts) if (BP.needsProcessing && BP.onLife(regen)) update = true;
    if (!update) return;
    this.updateStamina();
    this.updateHealth();
  }
  /** setStaminaLoss() */
  override setStaminaLoss(amount: number) {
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
  /** Drain(): an absorbed body is husked, its DNA ruined and its blood gone */
  drain(): boolean {
    this.becomeHusk(CHANGELING_DRAIN);
    this.traits.add(Trait.BadDna, CHANGELING_DRAIN);
    this.bloodVolume = 0;
    return true;
  }

  /** updatehealth(): a body dead and burnt past the dead threshold is husked */
  override updateHealth() {
    super.updateHealth();
    if (this.maxHealth - this.getFireLoss() < HEALTH_THRESHOLD_DEAD && this.stat === Stat.Dead) this.becomeHusk("burn");
  }

  /** fully_heal(): clean blood, sound organs and an untroubled mind; an admin's replaces what's missing and frees it */
  override fullyHeal(adminRevive = false) {
    const R = this.reagents;
    R?.clear();
    for (const addiction of [...(R?.addictionList ?? [])]) R?.removeAddiction(addiction);
    for (const O of Carbon.internalOrgans?.(this) ?? []) O.setDamage(0);
    const B = this.getOrganSlot("brain");
    if (B) B.brainDeath = false;
    if (adminRevive) {
      regenerateLimbs(this);
      this.regenerateOrgans();
      for (const I of this.contents.filter((c): c is Item => c.isType("/obj/item/restraints"))) {
        this.unequip(I, true);
        I.qdel();
      }
    }
    // The diseases (but for the good ones) and the brain's traumas
    world.events.emit("carbonFullyHeal", this);
    this.setDisgust(0);
    super.fullyHeal(adminRevive);
    // Ears after the traits, since they check whether we're deaf
    world.events.emit("restoreEars", this);
  }
  protected override healAllDamage() {
    for (const BP of this.bodyparts) BP.healDamage(Infinity, Infinity, Infinity, null, false);
    super.healAllDamage();
  }

  /** Set by antag/changeling.ts: changelings don't need their brains */
  static livesWithoutBrain: ((C: Carbon) => boolean) | null = null;
  /** carbon/can_be_revived(): not without a brain, unless it's a changeling */
  override canBeRevived() {
    return super.canBeRevived() && (!!this.getOrganSlot("brain") || !!Carbon.livesWithoutBrain?.(this));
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
  /** pick_list_replacements(BRAIN_DAMAGE_FILE, "brain_damage"), set by medical/traumas.ts */
  static brainDamageLine: (() => string) | null = null;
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

  /** handle_mutations_and_radiation(): the DNA's temporary changes wear off (genetics/dna.ts), and rads decay, poisoning above the safe level */
  override handleMutationsAndRadiation() {
    world.events.emit("carbonMutations", this);
    this.radiation -= Math.min(this.radiation, RAD_LOSS_PER_TICK);
    if (this.radiation > RAD_MOB_SAFE) this.adjustToxLoss(Math.log(this.radiation - RAD_MOB_SAFE) * RAD_TOX_COEFFICIENT);
  }

  /** natural_bodytemperature_stabilization(): how far the body pulls itself back toward normal this tick */
  naturalBodytemperatureStabilization(): number {
    const bodyTemperatureDifference = BODYTEMP_NORMAL - this.bodytemperature;
    // Cold damage limit is 50 below the default, the temperature where you start to feel effects
    if (this.bodytemperature <= BODYTEMP_COLD_DAMAGE_LIMIT) return Math.max((bodyTemperatureDifference * this.metabolismEfficiency) / BODYTEMP_AUTORECOVERY_DIVISOR, BODYTEMP_AUTORECOVERY_MINIMUM);
    if (this.bodytemperature <= BODYTEMP_NORMAL) return Math.max((bodyTemperatureDifference * this.metabolismEfficiency) / BODYTEMP_AUTORECOVERY_DIVISOR, Math.min(bodyTemperatureDifference, BODYTEMP_AUTORECOVERY_MINIMUM / 4));
    // Heat damage limit is 50 above the default, the temperature where you start to feel effects
    if (this.bodytemperature <= BODYTEMP_HEAT_DAMAGE_LIMIT) return Math.min((bodyTemperatureDifference * this.metabolismEfficiency) / BODYTEMP_AUTORECOVERY_DIVISOR, Math.max(bodyTemperatureDifference, -BODYTEMP_AUTORECOVERY_MINIMUM / 4));
    // We're dealing with negative numbers
    return Math.min(bodyTemperatureDifference / BODYTEMP_AUTORECOVERY_DIVISOR, -BODYTEMP_AUTORECOVERY_MINIMUM);
  }
  /** Gets added to by gross food. Too much = puke */
  disgust = 0;
  /** blood_volume, in cl: 560 is normal */
  bloodVolume = 560;
  /** carbon/get_blood_data(): the donor, their diseases and antibodies, DNA, trace chemicals, mind and who they are */
  override getBloodData(bloodId: string): BloodData | null {
    if (bloodId !== "/datum/reagent/blood") return null; // actual blood reagent
    const self = this as Carbon & { dnaUE?: string; bloodType?: string; features?: Record<string, string>; quirks?: string[] };
    const data: BloodData = { donor: this, viruses: [] };
    // copies of their diseases and their resistances (disease/virology.ts)
    world.events.emit("bloodData", this, data);
    data.bloodDNA = self.dnaUE ?? null;
    data.traceChem = this.reagents.list.map((R) => `${encodeURIComponent(R.type)}=${R.volume}`).join("&");
    if (this.mind) data.mind = this.mind;
    else if (this.lastMind) data.mind = this.lastMind;
    if (this.userkey) data.userkey = this.userkey;
    else if (this.lastMind) data.userkey = this.lastMind.userkey?.toLowerCase().replace(/[^a-z0-9@]/g, "") ?? null;
    if (!this.suiciding) data.cloneable = 1;
    data.bloodType = self.bloodType ?? null;
    data.gender = (this as Carbon & { gender?: string }).gender ?? null;
    data.realName = this.realName;
    data.features = self.features ?? null;
    data.factions = this.faction;
    data.quirks = [...(self.quirks ?? [])];
    return data;
  }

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
    // Someone so close to death hears the other side
    const nearDeath = this.stat === Stat.Unconscious && settings.game.nearDeathExperience && this.health <= HEALTH_THRESHOLD_NEARDEATH && !this.hasTrait(Trait.NoDeath);
    if (nearDeath) this.traits.add(Trait.SixthSense, "near-death");
    else this.traits.delete(Trait.SixthSense, "near-death");
  }
  protected override suffocated() {
    return this.getOxyLoss() > 50;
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
    if (!inStasis && this.stat !== Stat.Dead) this.handleBodyparts();
    if (!inStasis && this.stat !== Stat.Dead) Carbon.handleBrainDamageHook?.(this);
    if (this.stat === Stat.Dead) loadCorpseRot(this);
    this.checkCremation();
    if (this.destroyed) return;
    // handle_changeling(): a changeling's chemicals come back, dead or alive
    Carbon.handleChangelingHook?.(this, seconds);
    if (this.stat === Stat.Dead) return;
    // Per-life effects that other modules hang off the carbon's Life() (hallucinations, banes, holy water)
    world.events.emit("metabolize", this, seconds);
  }

  /** carbon/examine(): monkeys and xenomorphs; people have a fuller one of their own */
  override examine(user: Mob): string[] {
    const They = pThey(this, true);
    const Their = pTheir(this, true);
    const their = pTheir(this);
    const are = pAre(this);
    const s = pS(this);
    const ex = (I: Item) => I.getExamineString(user);
    const { handcuffed, head, wear_mask: mask, neck, back } = this.slots as Partial<Record<SlotName, Item | null>>;
    const obscured = this.checkObscuredSlots();
    const out = [`<span class='info'>*---------*\nThis is ${this.iconHtml()} ${/^[A-Z]/.test(this.name) ? "" : /^[aeiou]/i.test(this.name) ? "an " : "a "}<EM>${escapeHtml(this.name)}</EM>!`];
    if (handcuffed) out.push(`<span class='warning'>${They} ${are} ${handcuffed.iconHtml()} handcuffed!</span>`);
    if (head) out.push(`${They} ${are} wearing ${ex(head)} on ${their} head. `);
    if (mask && !obscured.includes("wear_mask")) out.push(`${They} ${are} wearing ${ex(mask)} on ${their} face.`);
    if (neck && !obscured.includes("neck")) out.push(`${They} ${are} wearing ${ex(neck)} around ${their} neck.`);
    this.held.forEach((I, i) => {
      if (I && !(I.itemFlags & ABSTRACT)) out.push(`${They} ${are} holding ${ex(I)} in ${their} ${heldIndexName(i + 1)}.`);
    });
    if (back) out.push(`${They} ${pHave(this)} ${ex(back)} on ${their} back.`);
    const dead = this.stat === Stat.Dead;
    if (dead) {
      if (this.getOrganSlot("brain")) out.push(`<span class='deadsay'>${They} ${are} limp and unresponsive, with no signs of life.</span>`);
      else if (this.getBodypart("head")) out.push(`<span class='deadsay'>It appears that ${their} brain is missing...</span>`);
    }
    for (const zone of ["head", "chest", "r_arm", "l_arm", "r_leg", "l_leg"]) {
      if (!this.getBodypart(zone)) out.push(`<span class='${zone === "head" ? "deadsay" : "warning"}'><B>${Their} ${parseZone(zone)} is missing!</B></span>`);
    }

    const msg: string[] = [];
    const degree = (amount: number, minor: string, moderate: string, severe: string) => {
      if (amount) msg.push(amount < 25 ? `${minor}\n` : amount < 50 ? `${moderate}\n` : `<B>${severe}</B>\n`);
    };
    // fake healthy
    if (!(user === this && this.screwyHud === "healthy")) {
      const have = `${They} ${pHave(this)}`;
      degree(this.getBruteLoss(), `${have} minor bruising.`, `${have} <b>moderate</b> bruising!`, `${have} severe bruising!`);
      degree(this.getFireLoss(), `${have} minor burns.`, `${have} <b>moderate</b> burns!`, `${have} severe burns!`);
      degree(this.getCloneLoss(), `${They} ${are} slightly deformed.`, `${They} ${are} <b>moderately</b> deformed!`, `${They} ${are} severely deformed!`);
    }
    if (this.hasTrait(Trait.Dumb)) msg.push(`${They} seem${s} to be clumsy and unable to think.\n`);
    if (this.fireStacks > 0) msg.push(`${They} ${are} covered in something flammable.\n`);
    if (this.fireStacks < 0) msg.push(`${They} look${s} a little soaked.\n`);
    const puller = this.pulledBy as Living | null;
    if (puller?.grabState) msg.push(`${They} ${are} restrained by ${escapeHtml(puller.name)}'s grip.\n`);
    if (msg.length) out.push(`<span class='warning'>${msg.join("")}</span>`);

    if (!dead) {
      if (this.stat === Stat.Unconscious) out.push(`${They} ${are}n't responding to anything around ${pThem(this)} and seems to be asleep.`);
      else if (this.inCritical()) out.push(`${Their} breathing is shallow and labored.`);
      if (this.digitalCamo) out.push(`${They} ${are} moving ${their} body in an unnatural and blatantly unsimian manner.`);
    }
    const traitExam = this.commonTraitExamine();
    if (traitExam !== null) out.push(traitExam);
    out.push("*---------*</span>");
    return out;
  }
  /** common_trait_examine() */
  commonTraitExamine(): string | null {
    if (this.hasTrait(Trait.Dissected)) return "<span class='notice'>This body has been dissected and analyzed. It is no longer worth experimenting on.</span><br>";
    return null;
  }

  /** The drunkenness in handle_status_effects(), set by medical/drunkenness.ts */
  static handleDrunkennessHook: ((C: Carbon) => void) | null = null;
  /** carbon/handle_status_effects(): drugs, drink, dizziness, jitters and the rest. Lying down helps against some */
  override handleStatusEffects(ticks: number) {
    super.handleStatusEffects(ticks);
    const resting = (1 + (this.resting ? 4 : 0)) * ticks;
    if (this.dizziness) {
      this.swayView();
      this.dizziness = Math.max(this.dizziness - resting, 0);
    }
    if (this.drowsyness) {
      this.drowsyness = Math.max(this.drowsyness - resting, 0);
      this.blurEyes(2);
      if (prob(5)) {
        this.adjustSleeping(20);
        this.unconscious(100);
      }
    }
    if (this.jitteriness) {
      this.doJitterAnimation(this.jitteriness);
      this.jitteriness = Math.max(this.jitteriness - resting, 0);
      world.events.emit("moodEvent", this, "jittery", "jittery");
    } else world.events.emit("clearMoodEvent", this, "jittery");
    if (this.stuttering) this.stuttering = Math.max(this.stuttering - ticks, 0);
    if (this.slurring) this.slurring = Math.max(this.slurring - ticks, 0);
    if (this.cultslurring) this.cultslurring = Math.max(this.cultslurring - ticks, 0);
    if (this.silent) this.silent = Math.max(this.silent - ticks, 0);
    if (this.druggy) this.adjustDrugginess(-1);
    if (this.drunkenness) Carbon.handleDrunkennessHook?.(this);
  }
  /** Dizziness: the view lurches twice, three deciseconds each, further the dizzier they are, then back */
  private swayView() {
    const C = this.client;
    if (!C) return;
    const { dizziness } = this;
    const degrees = Math.PI / 180;
    const amplitude = dizziness * (Math.sin(dizziness * world.time * degrees) + 1);
    let swayedX = 0;
    let swayedY = 0;
    const lurch = () => {
      const x = amplitude * Math.sin(dizziness * world.time * degrees);
      const y = amplitude * Math.cos(dizziness * world.time * degrees);
      swayedX += x;
      swayedY += y;
      C.pixelX += x;
      C.pixelY += y;
    };
    // On the clock rather than on us: the view comes back even if we are gone by then
    lurch();
    globalProc.addTimer(lurch, 3);
    globalProc.addTimer(() => {
      C.pixelX -= swayedX;
      C.pixelY -= swayedY;
    }, 6);
  }

  /** check_cremation(): burning with the chest at full damage, the limbs go one by one, then the head, then the rest to ash */
  checkCremation() {
    // Only cremate while actively on fire
    if (!this.onFire) return;
    // Only starts when the chest has taken full damage
    const chest = this.getBodypart(BODY_ZONE_CHEST);
    if (!chest || !(chest.getDamage() >= chest.maxDamage)) return;
    // Burn off limbs one by one
    let stillHasLimbs = false;
    for (const zone of ["l_arm", "r_arm", "l_leg", "r_leg"]) {
      const limb = this.getBodypart(zone);
      if (!limb) continue;
      stillHasLimbs = true;
      if (limb.getDamage() >= limb.maxDamage) {
        limb.cremationProgress += rand(2, 5);
        if (limb.cremationProgress >= 100) this.cremateLimb(limb, limb.name);
      }
    }
    if (stillHasLimbs) return;
    // Burn the head last
    const head = this.getBodypart("head");
    if (head) {
      if (head.getDamage() >= head.maxDamage) {
        head.cremationProgress += rand(2, 5);
        if (head.cremationProgress >= 100) this.cremateLimb(head, "head");
      }
      return;
    }
    // Nothing left: dust the body, drop the items (if they're flammable they'll burn on their own)
    chest.cremationProgress += rand(2, 5);
    if (chest.cremationProgress >= 100) {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)}'s body crumbles into a pile of ash!</span>`);
      this.dust(true, true);
    }
  }
  /** A limb burnt through: organic ones crumble, the rest just come off */
  private cremateLimb(limb: Bodypart, name: string) {
    limb.dropLimb();
    // Non-organic limbs don't burn
    if (limb.status === BODYPART_ORGANIC) {
      limb.visibleMessage(`<span class='warning'>${escapeHtml(this.name)}'s ${escapeHtml(name)} crumbles into ash!</span>`);
      limb.qdel();
    } else limb.visibleMessage(`<span class='warning'>${escapeHtml(this.name)}'s ${escapeHtml(name)} detaches from ${pTheir(this)} body!</span>`);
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
    const mask = this.slots.wear_mask as any;
    const helmet = this.slots.head as any;
    // MASKINTERNALS = 8, STOPSPRESSUREDAMAGE = 2 (original clothing_flags)
    if (!((mask?.clothingFlags & 8) || (helmet?.clothingFlags & 2) || this.contents.some((o) => o.isType("/obj/item/organ/cyberimp/mouth/breathing_tube")))) {
      this.toChat("<span class='warning'>You are not wearing an internals mask!</span>");
      return;
    }
    // Hands first, then back, belt, suit storage, pockets. Same order as the original
    const candidates = [this.getActiveHeld(), this.getInactiveHeld(), this.slots.back, this.slots.belt, this.slots.s_store, this.slots.l_store, this.slots.r_store];
    const tank = candidates.find((i) => i && (i as any).air && i.isType("/obj/item/tank"));
    if (!tank) {
      this.toChat("<span class='warning'>You don't have a tank!</span>");
      return;
    }
    this.internal = tank;
    this.toChat(`<span class='notice'>You are now running on internals from ${escapeHtml(tank.name)}.</span>`);
    this.updateHud();
  }

  /** get_standard_pixel_y_offset(): a little lower lying down */
  override getStandardPixelYOffset(lying = 0): number {
    return lying ? -6 : super.getStandardPixelYOffset(lying);
  }

  // ---- what we wear ----
  /** The stuff we're wearing. can_equip() says which slots a kind of carbon has */
  slots: Partial<Record<SlotName, Item | null>> = {};

  /** get_item_by_slot(), hands included */
  override getSlot(slot: string): Item | null {
    if (slot === "l_hand") return this.held[0];
    if (slot === "r_hand") return this.held[1];
    if (slot === "handcuffed") return this.handcuffed;
    if (slot === "legcuffed") return this.legcuffed;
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

  /** Put an item into a slot. It has to be in our hands or nowhere. Returns success */
  override equipToSlot(item: Item, slot: SlotName, force = false): boolean {
    if (!force && !this.canEquip(item, slot)) return false;
    if (this.slots[slot]) return false;
    if (this.isHolding(item)) this.unequip(item, true);
    else if (item.holder === this) this.unequip(item, true);
    item.forceMove(this);
    this.slots[slot] = item;
    item.layer = 20;
    whileEquipping(item, () => item.equipped(this, slot));
    world.events.emit("itemEquipped", item, this, slot);
    if (slot === "handcuffed") {
      this.handcuffed = item;
      world.events.emit("moodEvent", this, "handcuffed", "handcuffed");
    }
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

  /** Dragging an item onto a hud slot */
  equipFromDrag(item: Item, slot: string) {
    if (!this.isHolding(item) && item.loc !== this) return;
    if (slot === "l_hand" || slot === "r_hand") {
      const hand = slot === "l_hand" ? 0 : 1;
      if (this.held[hand]) return;
      if (!item.allowMouseDropToHand(this)) return;
      if (this.slotOf(item)) this.unequip(item, true);
      this.putInHand(item, hand);
      return;
    }
    void this.putOn(item, slot as SlotName);
  }

  /** Putting something on by hand, in this slot or the first that takes it: an item with an equip_delay_self, like a
   * straight jacket, takes its time (equip_delay_self_check()) */
  async putOn(item: Item, slot?: SlotName): Promise<boolean> {
    const target = slot ?? ALL_SLOTS.find((s) => this.canEquip(item, s, true));
    if (item.equipDelaySelf && target && this.canEquip(item, target)) {
      this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} start putting on ${escapeHtml(item.name)}...</span>`, `<span class='notice'>You start putting on ${escapeHtml(item.name)}...</span>`);
      if (!(await this.doAfter(item.equipDelaySelf, this)) || !this.isHolding(item)) return false;
    }
    return slot ? this.equipToSlot(item, slot) : this.equipToAppropriateSlot(item);
  }

  /**
   * What suit storage hangs on: the exosuit, or without one a plasmaman's envirosuit, which holds only a plasma
   * internals tank. The envirosuit's slot is a departure from the original, where suit storage needs an exosuit
   */
  get suitStorageHolder(): Item | null {
    if (this.slots.wear_suit) return this.slots.wear_suit;
    const U = this.slots.w_uniform;
    return U?.isType(ENVIROSUIT) ? U : null;
  }

  /** Tries every slot until one works. Used by outfits and "equip" hotkey */
  equipToAppropriateSlot(item: Item): boolean {
    const order: SlotName[] = ["back", "wear_id", "w_uniform", "wear_suit", "wear_mask", "head", "neck", "shoes", "gloves", "ears", "glasses", "belt", "s_store", "l_store", "r_store"];
    const priority = (item.slotEquipmentPriority() as SlotName[] | null) ?? order;
    for (const s of priority) if (this.canEquip(item, s, true) && this.equipToSlot(item, s)) return true;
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
        if (s === "handcuffed") this.uncuffed();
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
        // Suit storage falls with what it hangs on; a plasma tank stays on the envirosuit when the exosuit comes off
        const stored = this.slots.s_store;
        if ((s === "wear_suit" || s === "w_uniform") && stored && !(this.suitStorageHolder && (this.slots.wear_suit || stored.isType(PLASMAMAN_TANK)))) {
          this.unequip(stored);
          stored.forceMove(this.getTurf());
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
  override dropItemToGround(item: Item): boolean {
    if (this.isHolding(item)) return this.dropItem(item);
    if (item.loc !== this || item.itemFlags & NODROP) return false;
    if (!this.unequip(item, true)) return false;
    const t = this.getTurf();
    if (t) item.forceMove(t);
    item.resetLayer();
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
    item.resetLayer();
  }

  override unequipEverything() {
    for (const I of this.getEquippedItems(true)) this.dropItemToGround(I);
    super.unequipEverything();
  }

  /** get_equipped_items(): the back, head, mask and neck */
  getEquippedItems(_includePockets = false): Item[] {
    const items: Item[] = [];
    for (const slot of ["back", "head", "wear_mask", "neck"]) {
      const I = this.getSlot(slot);
      if (I) items.push(I);
    }
    return items;
  }

  /** check_obscured_slots(): the slots something worn hides (or, with transparentProtection, merely covers) */
  checkObscuredSlots(transparentProtection = false): SlotName[] {
    let hiddenSlots = 0;
    for (const I of this.getEquippedItems()) {
      hiddenSlots |= I.flagsInv;
      if (transparentProtection) hiddenSlots |= I.transparentProtection;
    }
    const obscured: SlotName[] = [];
    for (const [flag, slot] of OBSCURING_FLAGS) if (hiddenSlots & flag) obscured.push(slot);
    return obscured;
  }

  // ---- appearance (carbon/update_icons.dm) ----
  /** icon_render_key: the look of the limbs last drawn */
  protected iconRenderKey = "";
  /** overlays_standing[BODYPARTS_LAYER] */
  protected bodypartsStanding: Overlay[] = [];
  /** update_body_parts(): the limbs, redrawn (or taken from the cache) only when the render key changes */
  protected updateBodyParts() {
    const oldkey = this.iconRenderKey;
    this.iconRenderKey = this.generateIconRenderKey();
    if (oldkey === this.iconRenderKey) return;
    this.bodypartsStanding = [];
    for (const BP of this.bodyparts) BP.updateLimb();
    const cached = LIMB_ICON_CACHE.get(this.iconRenderKey);
    if (cached) {
      this.bodypartsStanding = cached;
      return;
    }
    const newLimbs: Overlay[] = [];
    for (const BP of this.bodyparts) newLimbs.push(...BP.getLimbIcon());
    if (newLimbs.length) {
      this.bodypartsStanding = newLimbs;
      LIMB_ICON_CACHE.set(this.iconRenderKey, newLimbs);
    }
  }
  /** generate_icon_render_key() */
  protected generateIconRenderKey(): string {
    let key = "";
    for (const BP of this.bodyparts) {
      key += `-${BP.bodyZone}`;
      if (BP.useDigitigrade) key += `-digitigrade${BP.useDigitigrade}`;
      if (BP.animalOrigin) key += `-${BP.animalOrigin}`;
      key += BP.status === BODYPART_ORGANIC ? "-organic" : "-robotic";
    }
    if (this.hasTrait(Trait.Husk)) key += "-husk";
    return key;
  }
  /** An item as it looks worn in a slot */
  protected wornOverlaysOf(slot: SlotName, item: Item): Overlay[] {
    const layer = overlayLayer(WORN_LAYER[slot] ?? MobLayer.Uniform);
    if (slot === "handcuffed") return [{ icon: "icons/mob/mob", state: "handcuff1", layer }];
    if (slot === "legcuffed") return [{ icon: "icons/mob/mob", state: "legcuff1", layer }];
    // build_worn_icon(): alternate_worn_layer over the slot's own
    const wornLayer = item.alternateWornLayer ? overlayLayer(item.alternateWornLayer) : layer;
    // worn_overlays(): extra layers an item draws on top of itself (damage, blood, the cult's shield aura)
    const o: Overlay[] = [...((item as Item & { wornOverlays?(layer: number): Overlay[] }).wornOverlays?.(wornLayer) ?? [])];
    o.push(item.wornOverlay(dmiPath((item as any).alternateWornIcon || WORN_ICON[slot] || "icons/mob/mob"), wornLayer, wornStateOf(item, slot)));
    return o;
  }
  /** Whether a worn slot is drawn: nothing on a head that's gone, or under what covers it */
  protected showsWorn(slot: SlotName): boolean {
    if (slot === "l_store" || slot === "r_store") return false;
    if (slot === "head" || slot === "wear_mask") {
      if (!this.getBodypart("head")) return false;
    }
    return (slot !== "wear_mask" && slot !== "neck") || !this.checkObscuredSlots().includes(slot);
  }
  protected wornOverlays(): Overlay[] {
    const o: Overlay[] = [];
    for (const slot of ALL_SLOTS) {
      const item = this.getSlot(slot);
      if (item && this.showsWorn(slot)) o.push(...this.wornOverlaysOf(slot, item));
    }
    return o;
  }
  /** update_inv_hands() */
  protected heldOverlays(): Overlay[] {
    const layer = overlayLayer(MobLayer.Hands);
    return this.held.flatMap((I, i) => (I?.inhandOverlays(i % 2 ? "r" : "l") ?? []).map((o) => ({ ...o, layer })));
  }
  /** fakefire(): looks on fire without burning */
  private fakeBurning = false;
  override fakeFire() {
    this.fakeBurning = true;
    this.updateIcon();
  }
  /** fakefireextinguish() */
  override fakeFireExtinguish() {
    this.fakeBurning = false;
    this.updateIcon();
  }
  /** update_fire() */
  protected fireOverlay(state = "Generic_mob_burning"): Overlay[] {
    return this.onFire || this.fakeBurning ? [{ icon: "icons/mob/onfire", state, layer: overlayLayer(MobLayer.Fire) }] : [];
  }

  // ---- the strip panel (carbon.dm show_inv and Topic) ----
  uiKind = "browse";
  uiSize: [number, number] = [325, 500];
  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    return { html: this.stripPanelHtml(user) };
  }
  /** The window stays while they're next to us (usr.machine == src and Adjacent) */
  uiCanUse(user: Mob) {
    return user.adjacent(this);
  }
  /** Refreshed when someone acts in it, as the original's browse() */
  uiAutoUpdate() {
    return false;
  }
  override showInv(user: Mob) {
    user.setMachine(this);
    openUI(user, this);
  }
  /** What's in a slot as the strip panel shows it: abstract things (hand auras, grabs) aren't there */
  protected stripName(I: Item | null, empty: string): string {
    return I && !(I.itemFlags & ABSTRACT) ? escapeHtml(I.name) : empty;
  }
  protected stripPanelHtml(_user: Mob): string {
    const nothing = "Nothing";
    let dat = `<HR><B><FONT size=3>${escapeHtml(this.name)}</FONT></B><HR><BR><B>Head:</B> ${stripLink("item", { slot: "head" }, this.stripName(this.getSlot("head"), nothing))}`;
    const obscured = this.checkObscuredSlots();
    if (obscured.includes("neck")) dat += "<BR><B>Neck:</B> Obscured";
    else dat += `<BR><B>Neck:</B> ${stripLink("item", { slot: "neck" }, this.stripName(this.getSlot("neck"), nothing))}`;
    if (obscured.includes("wear_mask")) dat += "<BR><B>Mask:</B> Obscured";
    else dat += `<BR><B>Mask:</B> ${stripLink("item", { slot: "wear_mask" }, this.stripName(this.getSlot("wear_mask"), nothing))}`;
    for (let i = 1; i <= this.held.length; i++) {
      dat += `<BR><B>${heldIndexName(i)}:</B> </td><td>${stripLink("item", { slot: "hands", hand_index: i }, this.stripName(this.held[i - 1], nothing))}`;
    }
    const back = this.getSlot("back");
    dat += `<BR><B>Back:</B> ${stripLink("item", { slot: "back" }, back ? escapeHtml(back.name) : nothing)}`;
    if (this.getSlot("wear_mask")?.isType("/obj/item/clothing/mask") && back?.isType("/obj/item/tank")) dat += `<BR>${stripLink("internal", { slot: "back" }, this.internal ? "Disable Internals" : "Set Internals")}`;
    if (this.handcuffed) dat += `<BR>${stripLink("item", { slot: "handcuffed" }, "Handcuffed")}`;
    if (this.legcuffed) dat += `<BR>${stripLink("item", { slot: "legcuffed" }, "Legcuffed")}`;
    return dat + `<BR><BR>${stripLink("mach_close", {}, "Close")}`;
  }
  /** Topic(): the strip panel's links */
  async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (action === "mach_close") {
      user.unsetMachine();
      closeUIFor(user, this);
      return false;
    }
    // mob/Topic(): take what's there, or put what we hold there
    if (action === "item" && user instanceof Living && user.canUseTopic(this, true, true)) {
      const slot = String(params.slot);
      const handIndex = Number(params.hand_index) || 0;
      const hand = handIndex ? handIndex - 1 : null;
      const what = hand !== null ? this.held[hand] ?? null : this.getSlot(slot);
      if (what) {
        if (!(what.itemFlags & ABSTRACT)) await user.stripPanelUnequip(what, this, slot, hand);
      } else await user.stripPanelEquip(this, slot, hand);
    }
    if (action === "internal" && user instanceof Living && user.canUseTopic(this, true, true)) {
      const ITEM = this.getSlot(String(params.slot));
      const mask = this.getSlot("wear_mask");
      if (ITEM?.isType("/obj/item/tank") && mask && clothingFlagsOf(mask) & MASKINTERNALS) {
        this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} tries to ${this.internal ? "close" : "open"} the valve on ${escapeHtml(this.name)}'s ${escapeHtml(ITEM.name)}.</span>`, `<span class='userdanger'>You try to ${this.internal ? "close" : "open"} the valve on ${escapeHtml(this.name)}'s ${escapeHtml(ITEM.name)}.</span>`);
        if (await user.doMob(this, POCKET_STRIP_DELAY)) {
          if (this.internal) {
            this.internal = null;
            this.updateHud();
          } else if (ITEM.isType("/obj/item/tank")) {
            const wornMask = this.getSlot("wear_mask");
            if ((wornMask && clothingFlagsOf(wornMask) & MASKINTERNALS) || this.getOrganSlot("breathing_tube")) {
              this.internal = ITEM;
              this.updateHud();
            }
          }
          this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} ${this.internal ? "opens" : "closes"} the valve on ${escapeHtml(this.name)}'s ${escapeHtml(ITEM.name)}.</span>`, `<span class='userdanger'>You ${this.internal ? "open" : "close"} the valve on ${escapeHtml(this.name)}'s ${escapeHtml(ITEM.name)}.</span>`);
        }
      }
    }
    // the window refreshes for whoever is still using it
    if (user.machine === this) {
      if (this.adjacent(user)) this.showInv(user);
      else closeUIFor(user, this);
    }
    return false;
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
      const slots = this.slots;
      const hitClothes = slots.head ?? slots.neck ?? slots.wear_mask ?? null;
      hitClothes?.takeDamage(damageAmount, damageType, damageFlag, false);
    }
  }

  /** carbon/get_permeability_protection(): the best cover on each body zone, averaged over the zones */
  override getPermeabilityProtection(): number {
    const zones = ["HANDS", "CHEST", "GROIN", "LEGS", "FEET", "ARMS", "HEAD"].map((z) => define<number>(z) ?? 0);
    const tally = new Map<number, number>();
    const slots = this.slots;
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
    const head = this.getSlot("head");
    const mask = this.getSlot("wear_mask");
    return (!maskOnly && !!head && !!(head.flagsCover & HEADCOVERSMOUTH)) || (!headOnly && !!mask && !!(mask.flagsCover & MASKCOVERSMOUTH));
  }

  /** is_eyes_covered(): the helmet, mask or glasses over the eyes, if any */
  isEyesCovered(checkGlasses = true, checkHead = true, checkMask = true): Item | null {
    const GLASSESCOVERSEYES = 1 << 0, MASKCOVERSEYES = 1 << 1, HEADCOVERSEYES = 1 << 2;
    const S = this.slots;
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
    if (this.nutrition < 100 && !blood) {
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
      this.adjustNutrition(-lostNutrition);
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
// The share of the body each part's insulation covers, for get_heat_protection() and get_cold_protection()
const THERMAL_PROTECTION_HEAD = 0.3;
const THERMAL_PROTECTION_PARTS: readonly (readonly [BodyCover, number])[] = [
  [BodyCover.Head, THERMAL_PROTECTION_HEAD], [BodyCover.Chest, 0.15], [BodyCover.Groin, 0.15], [BodyCover.LegLeft, 0.075], [BodyCover.LegRight, 0.075],
  [BodyCover.FootLeft, 0.025], [BodyCover.FootRight, 0.025], [BodyCover.ArmLeft, 0.075], [BodyCover.ArmRight, 0.075], [BodyCover.HandLeft, 0.025],
  [BodyCover.HandRight, 0.025],
];
/** The worn slots get_heat_protection_flags() and get_cold_protection_flags() look at, in order */
const INSULATING_SLOTS: readonly SlotName[] = ["head", "wear_suit", "w_uniform", "shoes", "gloves", "wear_mask"];
/** ONE_ATMOSPHERE */
const ONE_ATMOSPHERE = 101.325;
/** STOPSPRESSUREDAMAGE */
const STOPSPRESSUREDAMAGE = 1 << 1;

/** HUMAN_CARRY_SLOWDOWN */
const HUMAN_CARRY_SLOWDOWN = 0.35;
/** can_ride_typecache */
const CAN_RIDE_HUMAN = ["/mob/living/carbon/human", "/mob/living/simple_animal/slime", "/mob/living/simple_animal/parrot"];
/** How someone is carried: the angle they lie at, and the hands it takes on either side */
interface CarryOptions {
  lying?: number;
  handsNeeded?: number;
  targetHandsNeeded?: number;
}

export class Human extends Carbon {
  /** forcesay(): whatever they were typing into the say verb is blurted out, with one of the appends tacked on */
  async forcesay(append: readonly string[] | null = null) {
    if (this.stat !== Stat.Conscious || !this.client) return;
    const C = this.client;
    let temp = (await C.wingetInputText()) ?? "";
    const trimLeft = (t: string) => t.replace(/^\s+/, "");
    // case sensitive
    const at = temp.indexOf('Say "');
    if (!(at >= 0 && at <= 1 && temp.length > 5)) return;
    // has the text been modified yet?
    let virgin = true;
    // general radio
    temp = temp.replace(/;/g, "");
    // dept radio
    if (trimLeft(temp).charAt(5) === ":") {
      temp = trimLeft(temp).slice(7);
      virgin = false;
    }
    // normal speech
    if (virgin) temp = trimLeft(temp).slice(5);
    // dept radio again (necessary)
    while (trimLeft(temp).charAt(0) === ":") temp = trimLeft(temp).slice(2);
    // emotes
    if (temp.charAt(0) === "*") return;
    const trimmed = trimLeft(temp);
    if (trimmed.length) {
      if (append) temp += pick([...append]);
      this.say(temp);
    }
    C.winsetInputText("");
  }

  /** do_after_coefficent(): and the physiology's do_after_speed */
  override doAfterCoefficient(): number {
    return super.doAfterCoefficient() * this.physiology.doAfterSpeed;
  }
  /** human_defense.dm mech_melee_attack(): a hit on the chest (three times in four) or the head */
  override mechMeleeAttack(M: Mecha): unknown {
    const pilot = M.occupant;
    if (pilot?.intent !== Intent.Harm) return super.mechMeleeAttack(M);
    M.doAttackAnimation(this);
    if (M.damtype === "brute") this.stepAway(M, 15);
    const temp = this.getBodypart(pick([BODY_ZONE_CHEST, BODY_ZONE_CHEST, BODY_ZONE_CHEST, "head"]));
    if (temp) {
      let update = false;
      const dmg = rand(M.force / 2, M.force);
      switch (M.damtype) {
        case "brute":
          if (M.force > 20) this.unconscious(20);
          update = temp.receiveDamage(dmg, 0) || update;
          this.playSound("sound/weapons/punch4.ogg", 50, true);
          break;
        case "fire":
          update = temp.receiveDamage(0, dmg) || update;
          this.playSound("sound/items/welder.ogg", 50, true);
          break;
        case "tox":
          M.mechToxinDamage(this);
          break;
        default:
          return undefined;
      }
      if (update) this.updateIcon();
      this.updateHealth();
    }
    this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} hits ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} hits you!</span>`);
    log(LogCategory.Attack, `${pilot.userkey ?? pilot.name} attacked ${this.userkey ?? this.name} with ${M.name} (INTENT: ${pilot.intent.toUpperCase()}) (DAMTYPE: ${M.damtype.toUpperCase()})`);
    return undefined;
  }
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

  /** The species' inherent_biotypes */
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
    siemensCoeff *= this.physiology.siemensCoeff;
    siemensCoeff *= this.species.siemensCoeff;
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
  /** dna.species */
  species: Species = newSpecies("/datum/species/human");
  /** dna.species.id */
  get speciesId(): string {
    return this.species.id;
  }
  /** physiology: modifiers kept whatever the species */
  physiology = new Physiology();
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
  /** dna.features: the mutant colour ("mcolor", hex without the #) and the mutant parts, random_features() to start */
  features: Record<string, string> = randomFeatures();
  /** makeup. Original lip_style ("lipstick", "spray_face"...) and lip_color */
  lipStyle: string | null = null;
  lipColor: string | null = null;
  /** random_blood_type() */
  bloodType = randomBloodType();
  /** species.exotic_blood, kept per body (an abductor gland can change it): what this body bleeds instead of blood */
  exoticBlood: string | null = null;
  /** get_blood_id() */
  override getBloodId(): string | null {
    if (this.hasTrait(Trait.Husk)) return null;
    if (this.exoticBlood) return this.exoticBlood;
    if (this.species.exoticBlood) return this.species.exoticBlood;
    if (this.noBlood()) return null;
    return "/datum/reagent/blood";
  }
  /** DRINKSBLOOD in species_traits: blood drunk tops them up */
  drinksBlood(): boolean {
    return this.species.has(SpeciesTrait.Drinksblood);
  }
  /** job title, set by SSjob */
  job: string | null = null;
  /** account_id: the bank account opened for their job */
  accountId: number | null = null;
  mindRole: string | null = null;
  /** get_equipped_items(): the carbon's back, head, mask and neck, then the rest of what's worn, pockets if asked */
  override getEquippedItems(includePockets = false): Item[] {
    const order: SlotName[] = ["back", "head", "wear_mask", "neck", "belt", "ears", "glasses", "gloves", "shoes", "wear_id", "wear_suit", "w_uniform"];
    if (includePockets) order.push("l_store", "r_store", "s_store");
    const items: Item[] = [];
    for (const slot of order) {
      const I = this.slots[slot];
      if (I) items.push(I);
    }
    return items;
  }

  // ---- the strip panel (human.dm show_inv and Topic) ----
  override uiSize: [number, number] = [440, 510];
  protected override stripPanelHtml(_user: Mob): string {
    const empty = "<font color=grey>Empty</font>";
    const hasBreathableMask = !!this.slots.wear_mask?.isType("/obj/item/clothing/mask");
    const obscured = this.checkObscuredSlots();
    const item = (slot: SlotName) => stripLink("item", { slot }, this.stripName(this.slots[slot] ?? null, empty));
    const internals = (slot: SlotName) => `&nbsp;${stripLink("internal", { slot }, this.internal ? "Disable Internals" : "Set Internals")}`;
    const row = (label: string, slot: SlotName) =>
      obscured.includes(slot) ? `<tr><td><font color=grey><B>${label}:</B></font></td><td><font color=grey>Obscured</font></td></tr>` : `<tr><td><B>${label}:</B></td><td>${item(slot)}</td></tr>`;
    let dat = "<table>";
    for (let i = 1; i <= this.held.length; i++) {
      dat += `<tr><td><B>${heldIndexName(i)}:</B></td><td>${stripLink("item", { slot: "hands", hand_index: i }, this.stripName(this.held[i - 1], empty))}</td></tr>`;
    }
    dat += "<tr><td>&nbsp;</td></tr>";
    dat += `<tr><td><B>Back:</B></td><td>${item("back")}`;
    if (hasBreathableMask && this.slots.back?.isType("/obj/item/tank")) dat += internals("back");
    dat += "</td></tr><tr><td>&nbsp;</td></tr>";
    dat += `<tr><td><B>Head:</B></td><td>${item("head")}</td></tr>`;
    dat += row("Mask", "wear_mask") + row("Neck", "neck") + row("Eyes", "glasses") + row("Ears", "ears");
    dat += "<tr><td>&nbsp;</td></tr>";
    dat += `<tr><td><B>Exosuit:</B></td><td>${item("wear_suit")}</td></tr>`;
    if (this.suitStorageHolder) {
      if (obscured.includes("s_store")) dat += "<tr><td><font color=grey>&nbsp;&#8627;<B>Suit Storage:</B></font></td></tr>";
      else {
        dat += `<tr><td>&nbsp;&#8627;<B>Suit Storage:</B></td><td>${item("s_store")}`;
        if (hasBreathableMask && this.slots.s_store?.isType("/obj/item/tank")) dat += internals("s_store");
        dat += "</td></tr>";
      }
    } else dat += "<tr><td><font color=grey>&nbsp;&#8627;<B>Suit Storage:</B></font></td></tr>";
    dat += row("Shoes", "shoes") + row("Gloves", "gloves") + row("Uniform", "w_uniform");
    if ((!this.slots.w_uniform && !this.species.nojumpsuit) || obscured.includes("w_uniform")) {
      dat += "<tr><td><font color=grey>&nbsp;&#8627;<B>Pockets:</B></font></td></tr>";
      dat += "<tr><td><font color=grey>&nbsp;&#8627;<B>ID:</B></font></td></tr>";
      dat += "<tr><td><font color=grey>&nbsp;&#8627;<B>Belt:</B></font></td></tr>";
    } else {
      dat += `<tr><td>&nbsp;&#8627;<B>Belt:</B></td><td>${item("belt")}`;
      if (hasBreathableMask && this.slots.belt?.isType("/obj/item/tank")) dat += internals("belt");
      dat += "</td></tr>";
      const full = (I: Item | null | undefined) => !!I && !(I.itemFlags & ABSTRACT);
      dat += `<tr><td>&nbsp;&#8627;<B>Pockets:</B></td><td>${stripLink("pockets", { side: "left" }, full(this.slots.l_store) ? "Left (Full)" : "<font color=grey>Left (Empty)</font>")}`;
      dat += `&nbsp;${stripLink("pockets", { side: "right" }, full(this.slots.r_store) ? "Right (Full)" : "<font color=grey>Right (Empty)</font>")}</td></tr>`;
      dat += `<tr><td>&nbsp;&#8627;<B>ID:</B></td><td>${item("wear_id")}</td></tr>`;
    }
    if (this.handcuffed) dat += `<tr><td><B>Handcuffed:</B> ${stripLink("item", { slot: "handcuffed" }, "Remove")}</td></tr>`;
    if (this.legcuffed) dat += `<tr><td>${stripLink("item", { slot: "legcuffed" }, "Legcuffed")}</td></tr>`;
    return dat + `</table>${stripLink("mach_close", {}, "Close")}`;
  }
  /** Topic(): a covered slot can't be reached; the pockets are searched (or filled four times faster) without showing what's in them */
  override async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (action === "item" && this.checkObscuredSlots(true).includes(String(params.slot) as SlotName)) {
      user.toChat("<span class='warning'>You can't reach that! Something is covering it.</span>");
      return false;
    }
    if (action === "pockets" && user instanceof Living && user.canUseTopic(this, true, true)) {
      const pocketSide = params.side === "right" ? "right" : "left";
      const pocketId: SlotName = pocketSide === "right" ? "r_store" : "l_store";
      const pocketItem = this.slots[pocketId] ?? null;
      // Item to place in the pocket, if it's empty
      const placeItem = user.getActiveHeld();
      let delayDenominator = 1;
      if (pocketItem && !(pocketItem.itemFlags & ABSTRACT)) {
        if (pocketItem.itemFlags & NODROP) user.toChat(`<span class='warning'>You try to empty ${escapeHtml(this.name)}'s ${pocketSide} pocket, it seems to be stuck!</span>`);
        user.toChat(`<span class='notice'>You try to empty ${escapeHtml(this.name)}'s ${pocketSide} pocket.</span>`);
      } else if (placeItem && this.canEquip(placeItem, pocketId, true) && !(placeItem.itemFlags & ABSTRACT)) {
        user.toChat(`<span class='notice'>You try to place ${escapeHtml(placeItem.name)} into ${escapeHtml(this.name)}'s ${pocketSide} pocket.</span>`);
        delayDenominator = 4;
      } else return false;
      // placing an item into the pocket is 4 times faster
      if (await user.doMob(this, POCKET_STRIP_DELAY / delayDenominator)) {
        if (pocketItem) {
          // item still in the pocket we search
          if (pocketItem === this.slots[pocketId]) this.dropItemToGround(pocketItem);
        } else if (placeItem && this.canEquip(placeItem, pocketId, true)) {
          // temporarilyRemoveItemFromInventory()
          user.unequip(placeItem);
          this.equipToSlot(placeItem, pocketId, true);
        }
      } else {
        // Display a warning if the user mocks up
        this.toChat(`<span class='warning'>You feel your ${pocketSide} pocket being fumbled with!</span>`);
      }
    }
    return super.uiAct(user, action, params);
  }

  /** ExtinguishMob(): the acid washes off what we're wearing and it goes out too */
  override extinguish() {
    if (this.species.extinguishMob(this)) return;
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
  static sanityOf: ((h: Carbon) => number | undefined) | null = null;
  /** set by game/mood.ts: the mood + sanity HUD icons */
  static moodHud: ((h: Human) => { state: string; color?: string; sanity: string } | null) | null = null;
  /** for the "Unknown" thing when your face is covered */
  faceHidden = false;
  /** accident(): a dropped item goes somewhere it shouldn't */
  accident(I: Item | null) {
    if (!I || I.itemFlags & ABSTRACT || I.itemFlags & NODROP) return;
    this.dropItemToGround(I);
    let modifier = 0;
    // Clumsy people are more likely to hit themselves -Honk!
    if (this.hasTrait(Trait.Clumsy)) modifier -= 40;
    // 91-100=Nothing special happens
    const roll = rand(1, 100) + modifier;
    if (roll <= 0) {
      // attack yourself
      I.attack(this, this);
    } else if (roll <= 30) {
      // throw it at yourself
      I.throwImpact(this, null);
    } else if (roll <= 60) {
      // Throw object in facing direction
      let target = this.loc?.getTurf() ?? null;
      const range = rand(2, I.throwRange);
      for (let i = 1; i < range && target; i++) {
        const newTurf = target.getStep(this.dir);
        target = newTurf;
        if (!newTurf || newTurf.density) break;
      }
      I.throwAt(target, I.throwRange, I.throwSpeed, this);
    } else if (roll <= 90) {
      // throw it down to the floor
      I.safeThrowAt(this.loc?.getTurf() ?? null, I.throwRange, I.throwSpeed, this, true, false, null, this.moveForce);
    }
  }

  /** OpenWings() */
  openWings() {
    const parts = this.species.mutantBodyparts;
    if (parts.includes("wings")) {
      parts.splice(parts.indexOf("wings"), 1);
      if (!parts.includes("wingsopen")) parts.push("wingsopen");
    }
    this.updateIcon();
  }

  /** CloseWings() */
  closeWings() {
    const parts = this.species.mutantBodyparts;
    if (parts.includes("wingsopen")) {
      parts.splice(parts.indexOf("wingsopen"), 1);
      if (!parts.includes("wings")) parts.push("wings");
    }
    this.updateIcon();
    if (this.loc?.isTurf()) this.loc.entered(this, this.loc);
  }

  /** set_cloned_appearance() */
  setClonedAppearance() {
    if (this.gender === "male") this.facialHairStyle = "Full Beard";
    else this.facialHairStyle = "Shaved";
    this.hairStyle = pick(["Bedhead", "Bedhead 2", "Bedhead 3"]);
    this.underwear = "Nude";
    this.updateIcon();
  }

  /** become_husk(): skeletons shouldn't be husks */
  override becomeHusk(source: string): boolean {
    if (this.species.isType("/datum/species/skeleton")) {
      this.cureHusk();
      return false;
    }
    return super.becomeHusk(source);
  }

  override initialize() {
    super.initialize();
    if (!this.realName || this.realName === "Unknown") this.realName = this.name === "Unknown" ? randomName(this.gender) : this.name;
    this.name = this.realName;
    if (!this.dnaUE) this.dnaUE = randomHex(32);
    if (!this.fingerprint) this.fingerprint = randomHex(32);
    // set_species(dna.species.type): the species' organs, traits and the rest, on a fresh datum of the same type
    this.setSpecies(this.species.type);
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
  /** set_species(): a new species datum, by type or id; the old one's losses, then the new one's gains */
  setSpecies(mrace: string | Species, iconUpdate = true, prefLoad = false) {
    const newRace = typeof mrace === "string" ? newSpecies(mrace) : mrace;
    // species languages are extras on top of what the mob knows; swap the old species' set for the new one
    for (const l of this.species.languages) if (!newRace.languages.includes(l)) this.removeLanguage(l);
    this.species.onSpeciesLoss(this, newRace, prefLoad);
    const oldSpecies = this.species;
    this.species = newRace;
    this.species.onSpeciesGain(this, oldSpecies, prefLoad);
    for (const l of this.species.languages) this.grantLanguage(l);
    this.resetFoodPrefs();
    world.events.emit("speciesChanged", this, oldSpecies);
    if (iconUpdate) this.updateIcon();
  }

  /** emp_act(): robotic limbs overload */
  override empAct(severity: number): number | void {
    const protection = super.empAct(severity) ?? 0;
    this.species.onEmp?.(this, severity);
    if (protection & EmpProtect.Contents) return protection;
    const robotic = this.bodyparts.filter((L) => L.status === BODYPART_ROBOTIC);
    if (robotic.length) this.toChat("<span class='userdanger'>You feel a sharp pain as your robotic limbs overload.</span>");
    for (const L of robotic) {
      L.receiveDamage(0, 10 / severity);
      this.paralyze(200 / severity);
    }
    return protection;
  }
  override emagAct(user: Mob | null): boolean {
    return this.species.onEmag?.(this, user) ?? super.emagAct(user);
  }

  /** Stun(): the species' spec_stun() first */
  override stun(ds: number, ignoreCanstun = false) {
    super.stun(this.species.specStun(this, ds), ignoreCanstun);
  }
  /** Knockdown() */
  override knockdown(ds: number) {
    super.knockdown(this.species.specStun(this, ds));
  }
  /** Paralyze() */
  override paralyze(ds: number, ignoreCanstun = false) {
    super.paralyze(this.species.specStun(this, ds), ignoreCanstun);
  }
  /** Immobilize() */
  override immobilize(ds: number, ignoreCanstun = false) {
    super.immobilize(this.species.specStun(this, ds), ignoreCanstun);
  }
  /** Unconscious(): TRAIT_HEAVY_SLEEPER makes it 25-30% longer */
  override unconscious(ds: number) {
    ds = this.species.specStun(this, ds);
    if (this.hasTrait(Trait.HeavySleeper)) ds *= 1.25 + Math.random() * 0.05;
    super.unconscious(ds);
  }
  /** Sleeping() */
  override sleeping(ds: number, ignoreCanstun = false) {
    if (this.hasTrait(Trait.HeavySleeper)) ds *= 1.25 + Math.random() * 0.05;
    super.sleeping(ds, ignoreCanstun);
  }

  /** reagent_check(): true when the species deals with the reagent itself */
  reagentCheck(R: Reagent): boolean {
    return this.species.handleChemicals(R, this);
  }
  /** mob_negates_gravity(): the shoes (magboots set TRAIT_NEGATES_GRAVITY here), or the species */
  override mobNegatesGravity(): boolean {
    return super.mobNegatesGravity() || this.species.negatesGravity(this);
  }

  /** singularity_pull(): from STAGE_THREE it tears what you hold out of your hands, and it irradiates you */
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_THREE) {
      for (const hand of [...this.held]) {
        if (hand && prob(currentSize * 5) && hand.wClass >= (11 - currentSize) / 2 && this.dropItemToGround(hand)) {
          hand.stepTowards(this);
          this.toChat(`<span class='warning'>${escapeHtml(capitalize(theName(S.name)))} pulls ${escapeHtml(theName(hand.name))} from your grip!</span>`);
        }
      }
    }
    this.radAct(currentSize * 3);
  }
  /** regenerate_organs(): the species decides which */
  override regenerateOrgans() {
    this.species.regenerateOrgans(this);
  }
  /** fully_heal(): the species' own healing first, then what's stuck in it, its heart, the drink and the bad mutations */
  override fullyHeal(adminRevive = false) {
    this.species.specFullyHeal(this);
    this.removeAllEmbeddedObjects();
    world.events.emit("setHeartattack", this, false);
    this.drunkenness = 0;
    world.events.emit("humanFullyHeal", this);
    this.restoreBlood();
    super.fullyHeal(adminRevive);
  }
  /** handle_mutations_and_radiation(): the species may take it over */
  override handleMutationsAndRadiation() {
    if (!this.species.handleMutationsAndRadiation(this)) super.handleMutationsAndRadiation();
  }
  /** updatehealth(): the species reacts */
  override updateHealth() {
    super.updateHealth();
    this.species?.specUpdatehealth(this);
  }

  /** handle_fire(): living/handle_fire(), then our species' */
  override handleFire(_seconds: number): boolean {
    // If we've doused ourselves in water to avoid fire, dry off slowly
    if (this.fireStacks < 0) this.fireStacks = Math.min(0, this.fireStacks + 1);
    // the mob is no longer on fire, no need to do the rest
    if (!this.onFire) return true;
    // the fire is slowly consumed
    if (this.fireStacks > 0) this.adjustFireStacks(-0.1);
    else {
      this.extinguish();
      return true;
    }
    // Check if we're standing in an oxygenless environment
    const G = speciesHooks.environment(this);
    if (!G || G.get("o2") < 1) {
      // If there's no oxygen in the tile we're on, put out the fire
      this.extinguish();
      return true;
    }
    const location = this.getTurf();
    if (location) hotspotExpose(location, 700, 50, true);
    // do special handling based on the mob's species. TRUE = they are immune to the effects of the fire
    return this.species.handleFire(this);
  }
  /** IgniteMob(): only if the species can burn */
  override igniteMob() {
    if (this.species.canIgniteMob(this)) return super.igniteMob();
    return false;
  }
  /** handle_environment(): the species decides */
  override handleEnvironment(seconds: number) {
    super.handleEnvironment(seconds);
    this.species.handleEnvironment(speciesHooks.environment(this), this);
  }

  /** apply_damage(): the species decides */
  override applyDamage(amount: number, kind: DamageKind = "brute", zone: string | Bodypart | null = null, blocked = 0, forced = false, spreadDamage = false): number {
    return this.species.applyDamage(amount, kind, zone, blocked, this, forced, spreadDamage) ? amount : 0;
  }

  /** the species' food likes from its /datum/species type (liked_food etc.) */
  resetFoodPrefs() {
    this.likedFood = this.species.likedFood;
    this.dislikedFood = this.species.dislikedFood;
    this.toxicFood = this.species.toxicFood;
    world.events.emit("foodPrefsReset", this);
  }

  /** get_all_slots(): the head's slots, then the body's (dependent slots first) */
  getAllSlots(): Item[] {
    return [...new Set([...this.getHeadSlots(), ...this.getBodySlots()])];
  }
  /** get_body_slots() */
  getBodySlots(): Item[] {
    return HUMAN_BODY_SLOTS.map((s) => this.slots[s]).filter((I): I is Item => !!I);
  }
  /** get_head_slots() */
  getHeadSlots(): Item[] {
    return HUMAN_HEAD_SLOTS.map((s) => this.slots[s]).filter((I): I is Item => !!I);
  }
  /** get_storage_slots() */
  getStorageSlots(): Item[] {
    return HUMAN_STORAGE_SLOTS.map((s) => this.slots[s]).filter((I): I is Item => !!I);
  }
  /** delete_equipment(): delete all equipment without dropping anything */
  deleteEquipment() {
    // order matters, dependant slots go first
    for (const I of this.getAllSlots()) I.qdel();
    for (const I of this.held) I?.qdel();
  }

  /** can_equip(): the species decides, and the item may object (mob_can_equip()) */
  override canEquip(item: Item, slot: SlotName, silent = false): boolean {
    // Clothing made for, or not for, certain species (the lava dwarfs' gear)
    const fit = item as Item & { speciesClothingBlacklist?: string[] | null; speciesClothingWhitelist?: string[] | null };
    if (fit.speciesClothingBlacklist) {
      if (fit.speciesClothingBlacklist.includes(this.speciesId)) return false;
    } else if (fit.speciesClothingWhitelist && !fit.speciesClothingWhitelist.includes(this.speciesId)) return false;
    return this.species.canEquip(item, slot, silent, this) && item.mobCanEquip(this, slot);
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

  // ---- id and access ----
  getIdCard(): any | null {
    for (const i of [this.slots.wear_id, this.getActiveHeld(), this.getInactiveHeld()]) {
      const id = (i as any)?.getId?.();
      if (id) return id;
    }
    return null;
  }

  /** can_see_reagents(): science goggles, and anything else on the face or head that scans reagents */
  override canSeeReagents(): boolean {
    if (super.canSeeReagents()) return true;
    for (const I of [this.slots.glasses, this.slots.head, this.slots.wear_mask]) {
      if (I?.isType("/obj/item/clothing") && (I as Clothing).clothingFlags & SCAN_REAGENTS) return true;
    }
    return false;
  }
  /** get_bank_account(): the account registered to the card get_idcard() finds, or false */
  getBankAccount(): Account | false {
    const I = this.getIdcard();
    return getAccount(I?.account) || false;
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
    return this.getIdCard()?.access ?? [];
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
  /** get_visible_name(): the face, with the ID's name when it differs; the ID alone with no face to see */
  visibleName(): string {
    const faceName = this.getFaceName("");
    const idName = this.getIdName("");
    if (this.nameOverride) return this.nameOverride;
    if (faceName) {
      if (idName && idName !== faceName) return `${faceName} (as ${idName})`;
      return faceName;
    }
    if (idName) return idName;
    return "Unknown";
  }

  /** get_face_name(): our real name, unless a mask or hat hides the face or it's disfigured past recognition */
  getFaceName(ifNoFace = "Unknown"): string {
    // Wearing a mask which hides our face, use id-name if possible
    if (this.slots.wear_mask && this.slots.wear_mask.flagsInv & FlagsInv.HideFace) return ifNoFace;
    // Likewise for hats
    if (this.slots.head && this.slots.head.flagsInv & FlagsInv.HideFace) return ifNoFace;
    const O = this.getBodypart("head");
    // disfigured. use id-name if possible
    if (!O || this.hasTrait(Trait.Disfigured) || O.brutestate + O.burnstate > 2 || this.cloneLoss > 50 || !this.realName) return ifNoFace;
    return this.realName;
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
  /** get_id_name(): the name on the worn ID (or a wallet's front one), or a worn PDA's owner; the ID inside a PDA
   *  doesn't matter */
  getIdName(ifNoId = "Unknown"): string {
    const W = this.slots.wear_id;
    let name: string | null = null;
    const id = W?.isType("/obj/item/storage/wallet") ? (W as Item & { getId(): IdCard | null }).getId() : W?.isType("/obj/item/card/id") ? (W as IdCard) : null;
    if (id) name = id.registeredName;
    else if (W?.isType("/obj/item/pda")) name = (W as Pda).owner;
    // to prevent null-names making the mob unclickable
    return name || ifNoId;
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
      this.lastSpecial = world.time + CLICK_CD_BREAKOUT;
      void this.cuffResist(suit);
      return;
    }
    super.resistRestraints();
  }

  // ---- appearance ----
  /** generate_icon_render_key() */
  protected override generateIconRenderKey(): string {
    const sp = this.species;
    let key = sp.limbsId;
    if (this.hasMutation(HULK)) key += "-coloured-hulk";
    else if (sp.useSkintones) key += `-coloured-${this.skinTone}`;
    else if (sp.fixedMutColor) key += `-coloured-${sp.fixedMutColor}`;
    else if (this.features.mcolor) key += `-coloured-${this.features.mcolor}`;
    else key += "-not_coloured";
    key += `-${this.gender}`;
    for (const BP of this.bodyparts) {
      key += `-${BP.bodyZone}`;
      key += BP.status === BODYPART_ORGANIC ? "-organic" : "-robotic";
      if (BP.useDigitigrade) key += `-digitigrade${BP.useDigitigrade}`;
      if (BP.dmgOverlayType) key += `-${BP.dmgOverlayType}`;
    }
    if (this.hasTrait(Trait.Husk)) key += "-husk";
    return key;
  }

  /** name_override: what everyone sees instead of our name (the abductor agent vest's disguise) */
  nameOverride: string | null = null;
  /** A copied look drawn in place of our own body and clothes, with whatever we hold on top */
  disguiseOverlays: Overlay[] | null = null;
  /** The species' offsets, and the uniform's own styles and cuts */
  protected override wornOverlaysOf(slot: SlotName, item: Item): Overlay[] {
    const o = super.wornOverlaysOf(slot, item);
    if (slot === "handcuffed" || slot === "legcuffed" || slot === "wear_id") return o;
    const sp = this.species;
    const worn = o[o.length - 1];
    if (slot === "w_uniform") {
      // item_color (or the icon state), with _d when it's worn rolled down
      const base = (item as any).wornIconState ?? (item as any).itemColor ?? worn.state;
      worn.state = (item as Item & { uniformState?(b: string): string }).uniformState?.(base) ?? base;
      // wear_female_version(): a sexed species' women wear it cut to female_full or female_top
      const fitted = (item as Item & { fitted?: number }).fitted ?? NO_FEMALE_UNIFORM;
      if (sp.sexes && this.gender === "female" && fitted !== NO_FEMALE_UNIFORM) worn.icon = maskedIcon(worn.icon, worn.state, "icons/mob/uniform", fitted === FEMALE_UNIFORM_FULL ? "female_full" : "female_top");
    }
    const offset = sp.offsetFeatures[WORN_OFFSET[slot] ?? ""];
    if (offset) {
      worn.px = (worn.px ?? 0) + offset[0];
      worn.py = (worn.py ?? 0) + offset[1];
    }
    return o;
  }
  /** Each update_inv_*(): what the suit, hat or mask covers up isn't drawn */
  protected override showsWorn(slot: SlotName): boolean {
    const { head, wear_mask: mask, wear_suit: suit } = this.slots;
    if (slot === "w_uniform") return !(suit && suit.flagsInv & FlagsInv.HideJumpsuit);
    if (slot === "glasses") return !!this.getBodypart("head") && !(((head?.flagsInv ?? 0) | (mask?.flagsInv ?? 0)) & FlagsInv.HideEyes);
    if (slot === "ears") return !!this.getBodypart("head");
    return super.showsWorn(slot);
  }
  /** Locked in the guillotine's stocks, only the head is seen */
  headOnly = false;
  /** update_body_parts_head_only() */
  private headOverlays(): Overlay[] {
    const HD = this.getBodypart("head");
    if (!HD) return [];
    HD.updateLimb();
    const o = [...HD.getLimbIcon(), ...damageOverlays(this), ...this.species.handleFace(this), ...this.species.handleHair(this)];
    for (const slot of ["head", "wear_mask"] as const) {
      const item = this.slots[slot];
      if (item) o.push(...this.wornOverlaysOf(slot, item));
    }
    return o;
  }
  override buildOverlays(): Overlay[] {
    if (this.disguiseOverlays) {
      const d = [...this.disguiseOverlays];
      return [...d, ...this.heldOverlays()];
    }
    if (this.headOnly) return this.headOverlays();
    const o: Overlay[] = [];
    const sp = this.species;
    // update_mutant_bodyparts(), before the limbs it may change
    for (const parts of sp.handleMutantBodyparts(this).values()) o.push(...parts);
    // update_body_parts()
    this.updateBodyParts();
    o.push(...this.bodypartsStanding);
    // update_body(): handle_body()
    o.push(...sp.handleBody(this));
    // update_damage_overlays()
    o.push(...damageOverlays(this));
    // update_hair()
    o.push(...sp.handleHair(this));
    // Things that hang about a body without being worn (the cult's halos, the mutations)
    world.events.emit("humanOverlays", this, o);

    o.push(...this.wornOverlays());

    // update_inv_gloves(): bare hands show the blood on them
    if (!this.slots.gloves && this.bloodyHands) {
      let state = "bloodyhands";
      if (this.getNumArms(false) < 2) {
        if (this.getBodypart("l_arm")) state = "bloodyhands_left";
        else if (this.getBodypart("r_arm")) state = "bloodyhands_right";
      }
      o.push({ icon: "icons/effects/blood", state, layer: overlayLayer(MobLayer.Gloves) });
    }

    o.push(...this.heldOverlays(), ...this.fireOverlay("Standing"));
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
    const modifier = Math.floor(damage / -3);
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
  /** human_defense.dm on_hit(): the species' reaction to having been shot */
  /** singularity_act(): engineers taste better, and the clown is a gamble */
  override singularityAct(): number {
    let gain = 20;
    const mind = this.mind;
    if (mind) {
      if (mind.assignedRole === "Station Engineer" || mind.assignedRole === "Chief Engineer") gain = 100;
      if (mind.assignedRole === "Clown") gain = rand(-1000, 1000);
    }
    // Called afterwards because getting the mind after getting gibbed is sketchy
    super.singularityAct();
    return gain;
  }

  override onHit(P: Projectile) {
    this.species.onHit(P, this);
  }

  /** set by combat/martial.ts: the martial art's on_projectile_hit(), if it can be used */
  static martialProjectileHit: (h: Human, P: Projectile, defZone: string | null) => BulletAct = () => BulletAct.Hit;

  /** bullet_act(): the species, the martial art, a reflection or a shield first */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const specReturn = this.species.bulletAct(P, this);
    if (specReturn) return specReturn;
    // MARTIAL ART STUFF: some martial arts users can deflect projectiles!
    if (this.mind) {
      const martialArtResult = Human.martialProjectileHit(this, P, defZone);
      if (martialArtResult !== BulletAct.Hit) return martialArtResult;
    }
    // can't block or reflect when shooting yourself
    if (!(P.original === this && P.firer === this)) {
      if (P.reflectable & REFLECT_NORMAL) {
        // Checks if you've passed a reflection% check
        if (this.checkReflect(defZone)) {
          this.visibleMessage(`<span class='danger'>The ${escapeHtml(P.name)} gets reflected by ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>The ${escapeHtml(P.name)} gets reflected by ${escapeHtml(this.name)}!</span>`);
          // Open canopy mech (ripley) check: the thing we're in passed the bullet to us. Pass it back, and tell it to take the damage
          if (!this.loc?.isTurf()) {
            P.forceHit = true;
            this.loc?.bulletAct(P);
            return BulletAct.Hit;
          }
          // Find a turf near or on the original location to bounce to
          if (P.starting) {
            const newX = P.starting.x + pick([0, 0, 0, 0, 0, -1, 1, -2, 2]);
            const newY = P.starting.y + pick([0, 0, 0, 0, 0, -1, 1, -2, 2]);
            const curloc = this.getTurf();
            // redirect the projectile
            P.original = world.turfAt(newX, newY, P.z);
            P.starting = curloc;
            P.firer = this;
            let newAngle = P.angle + rand(120, 240);
            // Translate to regular projectile degrees
            while (newAngle > 180) newAngle -= 360;
            P.setAngle(newAngle);
          }
          // complete projectile permutation
          return BulletAct.ForcePierce;
        }
      }
      if (this.checkShields(P, P.damage, `the ${escapeHtml(P.name)}`, "projectile", P.armourPenetration)) {
        P.onHit(this, 100);
        return BulletAct.Hit;
      }
    }
    return super.bulletAct(P, defZone);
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
    if (world.time < user.nextMove) return;
    user.species.grab(user, this);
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

  /** attack_hand(): past the carbon's surgery, another human's empty hand goes through our species (spec_attack_hand) */
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (user instanceof Human) this.species.specAttackHand(user, this);
    return false;
  }

  /** attacked_by(): the limb hit, then our species' spec_attacked_by() */
  override attackedBy(I: Item, user: Mob) {
    if (!(user instanceof Living)) return;
    // stabbing yourself always hits the right target
    const affecting = user === this ? getBodypart(this, checkZone(user.zoneSelected)) : getBodypart(this, ranZone(user.zoneSelected));
    // our intended target
    const targetArea = parseZone(checkZone(user.zoneSelected));
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "item_used_for_combat", 1, [String(I.force), I.type]);
    SSblackbox.recordFeedback(FeedbackType.Tally, "zone_targeted", 1, targetArea);
    this.lastAttacker = user.userkey;
    this.species.specAttackedBy(I, user, affecting, this);
    log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} attacked ${this.userkey ?? "npc"}/${this.name} with ${I.name} (INTENT: ${String(user.intent).toUpperCase()}) (DAMTYPE: ${String(I.damtype).toUpperCase()})`);
    world.events.emit("meleeHit", this, I, user, affecting?.bodyZone ?? checkZone(user.zoneSelected));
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
        const now = world.time;
        if (this.knockdownUntil > now && !this.isParalyzed()) {
          this.paralyze(40);
          log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} pinned ${this.userkey ?? "npc"}/${this.name}`);
          this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} has pinned ${escapeHtml(this.name)} down!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} has pinned you down!</span>`);
        } else {
          this.knockdown(30);
          log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} tackled ${this.userkey ?? "npc"}/${this.name}`);
          this.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} has tackled ${escapeHtml(this.name)} down!</span>`, `<span class='userdanger'>${escapeHtml(M.name)} has tackled you down!</span>`);
        }
      }
    }
    const zone = affecting?.bodyZone ?? BODY_ZONE_CHEST;
    if (M.limbDestroyer) this.dismemberingStrike(M, zone);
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
    // A departure: the original tests the mildest threshold first, so only "sick" and "lightheaded" are ever reached
    if (selfAware) {
      const tox = this.toxLoss, oxy = this.oxyLoss;
      if (tox > 40) this.toChat("<span class='danger'>You feel very unwell!</span>");
      else if (tox > 20) this.toChat("<span class='danger'>You feel nauseated.</span>");
      else if (tox > 10) this.toChat("<span class='danger'>You feel sick.</span>");
      if (oxy > 30) this.toChat("<span class='danger'>You're choking!</span>");
      else if (oxy > 20) this.toChat("<span class='danger'>Your thinking is clouded and distant.</span>");
      else if (oxy > 10) this.toChat("<span class='danger'>You feel lightheaded.</span>");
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
    if (!(await this.doMob(C))) return void this.toChat(`<span class='warning'>You fail to perform CPR on ${escapeHtml(C.name)}!</span>`);
    const theyBreathe = !C.hasTrait(Trait.NoBreath);
    const theyLung = C.getOrganSlot("lungs");
    if (C.health > C.critThreshold) return;
    this.visibleMessage(`${escapeHtml(this.name)} performs CPR on ${escapeHtml(C.name)}!`, `<span class='notice'>You perform CPR on ${escapeHtml(C.name)}.</span>`);
    world.events.emit("performedCpr", this);
    C.cprTime = world.time;
    log(LogCategory.Attack, `${this.userkey ?? "npc"}/${this.name} CPRed ${C.userkey ?? "npc"}/${C.name}`);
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
  /**
   * Move(): a standing step in bloody shoes leaves footprints (unless the same kind are already there), each step
   * leaving less; then the shoes take the step (step_action())
   */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.buckledMobs.length) this.ride.onMoved();
    const shoes = this.slots.shoes;
    if (!shoes?.isType("/obj/item/clothing/shoes") || this.lying || !this.loc) return;
    if (!Atom.gravityLevelOf(this.loc)) return;
    const S = shoes as Shoes;
    // Bloody footprints
    const T = this.getTurf();
    if (T && S.bloodyShoes[S.bloodState]) {
      for (const oldFP of T.contents) {
        if (oldFP.isType("/obj/effect/decal/cleanable/blood/footprints") && (oldFP as unknown as Cleanable).bloodState === S.bloodState) return;
      }
      // No oldFP or they're all a different kind of blood
      S.bloodyShoes[S.bloodState] = Math.max(0, S.bloodyShoes[S.bloodState] - BLOOD_LOSS_PER_STEP);
      if (S.bloodyShoes[S.bloodState] > BLOOD_LOSS_IN_SPREAD) {
        const FP = world.spawn<Atom & { enteredDirs: number }>("/obj/effect/decal/cleanable/blood/footprints", T, { bloodState: S.bloodState, bloodiness: S.bloodyShoes[S.bloodState] - BLOOD_LOSS_IN_SPREAD });
        if (!FP.destroyed) {
          FP.enteredDirs |= this.dir;
          addBloodDNA(FP, returnBloodDNA(S));
          FP.updateIcon();
        }
      }
      this.updateIcon();
    }
    // End bloody footprints
    S.stepAction();
  }

  /** grippedby(): the grabber's prints go on the jumpsuit */
  override grippedBy(user: Living, instant = false): Promise<boolean> {
    const uniform = this.slots.w_uniform;
    if (uniform) addFingerprint(uniform, user);
    return super.grippedBy(user, instant);
  }

  /**
   * acid_act(): each zone splashed (or all of them) eats the outermost clothing over it, which may be acid-proof;
   * bare zones burn (a bare face may be disfigured), and what's worn outside the clothes melts regardless
   */
  override acidAct(acidpwr: number, acidVolume: number, bodyzoneHit: string | null = null): boolean {
    const damaged: Bodypart[] = [];
    const inventoryItemsToKill: Item[] = [];
    const acidity = acidpwr * Math.min(acidVolume * 0.005, 0.1);
    const s = this.slots;
    const covers = (I: Item | null | undefined, part: string) => !!I && !!(I.bodyPartsCovered & (define<number>(part) ?? 0));
    const melt = (clothes: Item, protects: string) => {
      if (!(clothes.resistanceFlags & UNACIDABLE)) {
        clothes.acidAct(acidpwr, acidVolume);
        this.updateIcon();
      } else this.toChat(`<span class='notice'>Your ${escapeHtml(clothes.name)} protects your ${protects} from the acid!</span>`);
    };
    const bare = (zone: string) => {
      const BP = this.getBodypart(zone);
      if (BP) damaged.push(BP);
    };
    // HEAD: only if we didn't specify a zone or if that zone is the head.
    if (!bodyzoneHit || bodyzoneHit === "head") {
      const headClothes = s.head ?? s.neck ?? s.wear_mask ?? s.glasses ?? null;
      if (headClothes) melt(headClothes, "head and face");
      else {
        bare("head");
        if (s.ears) inventoryItemsToKill.push(s.ears);
      }
    }
    // CHEST
    if (!bodyzoneHit || bodyzoneHit === "chest") {
      const chestClothes = s.wear_suit ?? s.w_uniform ?? null;
      if (chestClothes) melt(chestClothes, "body");
      else {
        bare("chest");
        for (const I of [s.wear_id, s.r_store, s.l_store, s.s_store]) if (I) inventoryItemsToKill.push(I);
      }
    }
    // ARMS & HANDS
    if (!bodyzoneHit || bodyzoneHit === "l_arm" || bodyzoneHit === "r_arm") {
      let armClothes = s.gloves ?? null;
      if (covers(s.w_uniform, "HANDS") || covers(s.w_uniform, "ARMS")) armClothes = s.w_uniform!;
      if (covers(s.wear_suit, "HANDS") || covers(s.wear_suit, "ARMS")) armClothes = s.wear_suit!;
      if (armClothes) melt(armClothes, "arms and hands");
      else {
        bare("r_arm");
        bare("l_arm");
      }
    }
    // LEGS & FEET
    if (!bodyzoneHit || bodyzoneHit === "l_leg" || bodyzoneHit === "r_leg" || bodyzoneHit === "feet") {
      let legClothes = s.shoes ?? null;
      if (covers(s.w_uniform, "FEET") || (bodyzoneHit !== "feet" && covers(s.w_uniform, "LEGS"))) legClothes = s.w_uniform!;
      if (covers(s.wear_suit, "FEET") || (bodyzoneHit !== "feet" && covers(s.wear_suit, "LEGS"))) legClothes = s.wear_suit!;
      if (legClothes) melt(legClothes, "legs and feet");
      else {
        bare("r_leg");
        bare("l_leg");
      }
    }
    // DAMAGE
    for (const affecting of damaged) {
      affecting.receiveDamage(acidity, 2 * acidity);
      // the limb's name, as the original compares it
      if (affecting.name === "head") {
        // Applies disfigurement
        if (prob(Math.min((acidpwr * acidVolume) / 10, 90))) {
          affecting.receiveDamage(acidity, 2 * acidity);
          void this.emote("scream");
          this.facialHairStyle = "Shaved";
          this.hairStyle = "Bald";
          this.traits.add(Trait.Disfigured, "generic");
        }
      }
      this.updateIcon();
    }
    // MELTING INVENTORY ITEMS: these items are all outside of armour visually, so melt regardless.
    if (!bodyzoneHit) {
      if (s.back) inventoryItemsToKill.push(s.back);
      if (s.belt) inventoryItemsToKill.push(s.belt);
      for (const I of this.held) if (I) inventoryItemsToKill.push(I);
    }
    for (const I of inventoryItemsToKill) I.acidAct(acidpwr, acidVolume);
    return true;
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
    const suit = this.slots.wear_suit;
    const head = this.slots.head;
    if (suit && suit.maxHeatProtectionTemperature >= FIRE_SUIT_MAX_TEMP_PROTECT) thermalProtection += suit.maxHeatProtectionTemperature * 0.7;
    if (head && head.maxHeatProtectionTemperature >= FIRE_HELM_MAX_TEMP_PROTECT) thermalProtection += head.maxHeatProtectionTemperature * THERMAL_PROTECTION_HEAD;
    return Math.floor(thermalProtection);
  }

  /** get_heat_protection_flags(): the body parts insulated against this temperature */
  private getHeatProtectionFlags(temperature: number): number {
    let flags = 0;
    for (const slot of INSULATING_SLOTS) {
      const I = this.slots[slot];
      if (I?.maxHeatProtectionTemperature && I.maxHeatProtectionTemperature >= temperature) flags |= I.heatProtection;
    }
    return flags;
  }
  /** get_heat_protection(): the share of the body insulated against this temperature */
  getHeatProtection(temperature: number): number {
    const flags = this.getHeatProtectionFlags(temperature);
    let thermalProtection = 0;
    for (const [part, share] of THERMAL_PROTECTION_PARTS) if (flags & part) thermalProtection += share;
    return Math.min(1, thermalProtection);
  }
  /** get_cold_protection_flags() */
  private getColdProtectionFlags(temperature: number): number {
    let flags = 0;
    for (const slot of INSULATING_SLOTS) {
      const I = this.slots[slot];
      if (I?.minColdProtectionTemperature && I.minColdProtectionTemperature <= temperature) flags |= I.coldProtection;
    }
    return flags;
  }
  /** get_cold_protection() */
  getColdProtection(temperature: number): number {
    // Space's temperature is 2.7K and most suits that are intended to protect against any cold, protect down to 2.0K
    temperature = Math.max(temperature, 2.7);
    const flags = this.getColdProtectionFlags(temperature);
    let thermalProtection = 0;
    for (const [part, share] of THERMAL_PROTECTION_PARTS) if (flags & part) thermalProtection += share;
    return Math.min(1, thermalProtection);
  }
  /** calculate_affecting_pressure(): a sealed suit and helmet keep it at one atmosphere */
  calculateAffectingPressure(pressure: number): number {
    const CS = this.slots.wear_suit as (Item & { clothingFlags?: number }) | null;
    const CH = this.slots.head as (Item & { clothingFlags?: number }) | null;
    if (CS && CH && CS.isType("/obj/item/clothing") && CH.isType("/obj/item/clothing") && (CS.clothingFlags ?? 0) & (CH.clothingFlags ?? 0) & STOPSPRESSUREDAMAGE) return ONE_ATMOSPHERE;
    return pressure;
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
    return total + (this.armorMods[kind] ?? 0) + (kind !== "bio" && kind !== "rad" ? this.species.armor : 0);
  }

  // ---- carrying people (human.dm) ----
  /** The riding/human component */
  readonly ride = new HumanRide(this);

  /** MouseDrop_T(): with someone in an aggressive grab, they can drag themselves onto your back, or you can lift them */
  override mouseDrop(dropped: Atom, user: Mob): boolean | Promise<boolean> {
    if (this.pulling === dropped && this.grabState >= GRAB_AGGRESSIVE && this.stat === Stat.Conscious) {
      if (user === dropped && this.canPiggyback(dropped)) {
        void this.piggyback(dropped);
        return true;
      }
      if (user !== dropped && this.canBeFiremanned(dropped)) {
        void this.firemanCarry(dropped);
        return true;
      }
    }
    return super.mouseDrop(dropped, user);
  }
  /** can_piggyback() */
  canPiggyback(target: Atom): target is Carbon {
    return target instanceof Carbon && target.stat === Stat.Conscious;
  }
  /** can_be_firemanned() */
  canBeFiremanned(target: Atom): target is Human {
    return target instanceof Human && !!target.lying;
  }
  /** fireman_carry() */
  async firemanCarry(target: Carbon) {
    const us = escapeHtml(this.name), them = escapeHtml(target.name);
    if (!this.canBeFiremanned(target)) return this.toChat(`<span class='warning'>You can't fireman carry ${them} while they're standing!</span>`);
    this.visibleMessage(`<span class='notice'>${us} starts lifting ${them} onto their back...</span>`, `<span class='notice'>You start lifting ${them} onto your back...</span>`);
    // Second check to make sure they're still valid to be carried
    if ((await this.doAfter(50, target)) && this.canBeFiremanned(target) && !this.incapacitated(false, true)) {
      this.buckleMob(target, true, true, null, { lying: 90, handsNeeded: 1 });
      return;
    }
    this.visibleMessage(`<span class='warning'>${us} fails to fireman carry ${them}!</span>`);
  }
  /** piggyback() */
  async piggyback(target: Carbon) {
    const us = escapeHtml(this.name), them = escapeHtml(target.name);
    if (!this.canPiggyback(target)) return (target as Mob).toChat(`<span class='warning'>You can't piggyback ride ${us} right now!</span>`);
    this.visibleMessage(`<span class='notice'>${them} starts to climb onto ${us}...</span>`);
    if (!(await target.doAfter(15, this))) return this.visibleMessage(`<span class='warning'>${them} fails to climb onto ${us}!</span>`);
    if (!this.canPiggyback(target)) return;
    if (target.incapacitated(false, true) || this.incapacitated(false, true)) return target.visibleMessage(`<span class='warning'>${them} can't hang onto ${us}!</span>`);
    this.buckleMob(target, true, true, null, { targetHandsNeeded: 2 });
  }
  /** buckle_mob(): humans are only meant to be ridden through piggybacking and special cases */
  override buckleMob(target: Mob, force = false, checkLoc = true, user: Mob | null = null, { lying = 0, handsNeeded = 0, targetHandsNeeded = 0 }: CarryOptions = {}): boolean {
    if (!force) return false;
    const us = escapeHtml(this.name), them = escapeHtml(target.name);
    if (!CAN_RIDE_HUMAN.some((p) => target.isType(p))) {
      target.visibleMessage(`<span class='warning'>${them} really can't seem to mount ${us}...</span>`);
      return false;
    }
    if (this.buckledMobs.length >= this.maxBuckledMobs || this.buckledTo) return false;
    const rider = target as Living;
    this.buckleLying = lying;
    this.ride.riderHolds = targetHandsNeeded > 0;
    // The arm that has hold of them is the one that carries them
    if (handsNeeded && this.heldGrab && this.pulling === target) this.stopPulling();
    if (handsNeeded && !this.ride.equipInhands(this, handsNeeded, rider)) {
      this.visibleMessage(`<span class='warning'>${us} can't get a grip on ${them} because their hands are full!</span>`, `<span class='warning'>You can't get a grip on ${them} because your hands are full!</span>`);
      return false;
    }
    if (targetHandsNeeded && !this.ride.equipInhands(rider, targetHandsNeeded, rider)) {
      target.visibleMessage(`<span class='warning'>${them} can't get a grip on ${us} because their hands are full!</span>`, `<span class='warning'>You can't get a grip on ${us} because your hands are full!</span>`);
      return false;
    }
    this.stopPulling();
    if (super.buckleMob(target, force, checkLoc, user)) return true;
    this.ride.unequipInhands(this);
    this.ride.unequipInhands(target);
    return false;
  }
  override postBuckleMob(M: Mob) {
    super.postBuckleMob(M);
    this.ride.onBuckle(M);
    this.ride.handleLayer();
  }
  override postUnbuckleMob(M: Mob) {
    this.ride.onUnbuckle(M);
    this.ride.unequipInhands(this);
    super.postUnbuckleMob(M);
  }

  /** movement_delay(): the species' on top */
  override movementDelay() {
    const d = super.movementDelay() + this.species.movementDelay(this);
    // MOVESPEED_ID_HUMAN_CARRYING
    return this.buckledMobs.length ? d + HUMAN_CARRY_SLOWDOWN : d;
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
    // riding/human on_host_unarmed_melee(): a disarm on your rider pushes them off
    if (this.intent === Intent.Disarm && A instanceof Living && this.buckledMobs.includes(A)) this.ride.forceDismount(A);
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

  /** examine.dm: what they wear and hold, how they look, and the HUD's record links */
  override examine(user: Mob): string[] {
    const tHe = pThey(this, true);
    const tHis = pTheir(this, true);
    const tHis_ = pTheir(this);
    const tHim = pThem(this);
    const tHas = pHave(this);
    const tIs = pAre(this);
    const s = pS(this);
    // TRAIT_PROSOPAGNOSIA: every face is a stranger's
    const obscureName = user instanceof Living && user.hasTrait(Trait.Prosopagnosia);
    const out: string[] = [`<span class='info'>*---------*\nThis is <EM>${escapeHtml(!obscureName ? this.name : "Unknown")}</EM>!`];
    // isdwarf(): the lava dwarfs (tgstation PR #27761)
    if (this.speciesId === "dwarf") out.push("A short, sturdy creature fond of drink and industry.");
    const obscured = this.checkObscuredSlots();
    const wearMask = this.slots.wear_mask;
    const head = this.slots.head;
    const skipface = (!!wearMask && !!(wearMask.flagsInv & FlagsInv.HideFace)) || (!!head && !!(head.flagsInv & FlagsInv.HideFace));
    const ex = (I: Item) => I.getExamineString(user);

    // uniform
    const uniform = this.slots.w_uniform;
    if (uniform && !obscured.includes("w_uniform")) {
      // accessory
      let accessoryMsg = "";
      const acc = uniform.isType("/obj/item/clothing/under") ? (uniform as Clothing).attachedAccessory : null;
      if (acc) accessoryMsg += ` with ${acc.iconHtml()} ${aAn(acc.name)}`;
      out.push(`${tHe} ${tIs} wearing ${ex(uniform)}${accessoryMsg}.`);
    }
    // head
    if (head) out.push(`${tHe} ${tIs} wearing ${ex(head)} on ${tHis_} head.`);
    // suit/armor
    const suit = this.slots.wear_suit;
    if (suit) {
      out.push(`${tHe} ${tIs} wearing ${ex(suit)}.`);
      // suit/armor storage
    }
    // suit/armor storage, or the envirosuit's
    const sStore = this.slots.s_store;
    const holder = this.suitStorageHolder;
    if (sStore && holder && !obscured.includes("s_store")) out.push(`${tHe} ${tIs} carrying ${ex(sStore)} on ${tHis_} ${escapeHtml(holder.name)}.`);
    // back
    if (this.slots.back) out.push(`${tHe} ${tHas} ${ex(this.slots.back)} on ${tHis_} back.`);
    // Hands
    this.held.forEach((I, i) => {
      if (I && !(I.itemFlags & ABSTRACT)) out.push(`${tHe} ${tIs} holding ${ex(I)} in ${tHis_} ${heldIndexName(i + 1)}.`);
    });
    // gloves
    const gloves = this.slots.gloves;
    if (gloves && !obscured.includes("gloves")) out.push(`${tHe} ${tHas} ${ex(gloves)} on ${tHis_} hands.`);
    else if (Living.bloodDnaOnBody(this)) {
      const handNumber = this.getNumArms(false);
      if (handNumber) out.push(`<span class='warning'>${tHe} ${tHas} ${handNumber > 1 ? "" : "a"} blood-stained hand${handNumber > 1 ? "s" : ""}!</span>`);
    }
    // handcuffed?
    if (this.handcuffed) {
      if (this.handcuffed.isType("/obj/item/restraints/handcuffs/cable")) out.push(`<span class='warning'>${tHe} ${tIs} ${this.handcuffed.iconHtml()} restrained with cable!</span>`);
      else out.push(`<span class='warning'>${tHe} ${tIs} ${this.handcuffed.iconHtml()} handcuffed!</span>`);
    }
    // belt
    if (this.slots.belt) out.push(`${tHe} ${tHas} ${ex(this.slots.belt)} about ${tHis_} waist.`);
    // shoes
    if (this.slots.shoes && !obscured.includes("shoes")) out.push(`${tHe} ${tIs} wearing ${ex(this.slots.shoes)} on ${tHis_} feet.`);
    // mask
    if (wearMask && !obscured.includes("wear_mask")) out.push(`${tHe} ${tHas} ${ex(wearMask)} on ${tHis_} face.`);
    if (this.slots.neck && !obscured.includes("neck")) out.push(`${tHe} ${tIs} wearing ${ex(this.slots.neck)} around ${tHis_} neck.`);
    // eyes
    if (!obscured.includes("glasses")) {
      if (this.slots.glasses) out.push(`${tHe} ${tHas} ${ex(this.slots.glasses)} covering ${tHis_} eyes.`);
      else if (this.eyeColor === BLOODCULT_EYE && this.mind?.antagDatums.some((A) => A.isType("/datum/antagonist/cult")) && this.hasTrait(Trait.CultEyes)) {
        out.push(`<span class='warning'><B>${tHis} eyes are glowing an unnatural red!</B></span>`);
      }
    }
    // ears
    if (this.slots.ears && !obscured.includes("ears")) out.push(`${tHe} ${tHas} ${ex(this.slots.ears)} on ${tHis_} ears.`);
    // ID
    if (this.slots.wear_id) out.push(`${tHe} ${tIs} wearing ${ex(this.slots.wear_id)}.`);

    // Status effects
    const statusExamines = this.statusEffectExamines();
    if (statusExamines) out.push(statusExamines);

    // Jitters
    const jitter = this.jitteriness;
    if (jitter >= 300) out.push(`<span class='warning'><B>${tHe} ${tIs} convulsing violently!</B></span>`);
    else if (jitter >= 200) out.push(`<span class='warning'>${tHe} ${tIs} extremely jittery.</span>`);
    else if (jitter >= 100) out.push(`<span class='warning'>${tHe} ${tIs} twitching ever so slightly.</span>`);

    let appearsDead = false;
    if (this.stat === Stat.Dead || this.hasTrait(Trait.FakeDeath)) {
      appearsDead = true;
      if (this.suiciding) out.push(`<span class='warning'>${tHe} appear${s} to have committed suicide... there is no hope of recovery.</span>`);
      const hell = { hellbound: false };
      world.events.emit("hellboundCheck", this, hell);
      if (hell.hellbound) out.push(`<span class='warning'>${tHis} soul seems to have been ripped out of ${tHis_} body.  Revival is impossible.</span>`);
      out.push("");
      if (this.getOrganSlot("brain") && !this.userkey && !ghostOf(this, true)) out.push(`<span class='deadsay'>${tHe} ${tIs} limp and unresponsive; there are no signs of life and ${tHis_} soul has departed...</span>`);
      else out.push(`<span class='deadsay'>${tHe} ${tIs} limp and unresponsive; there are no signs of life...</span>`);
    }

    if (this.getBodypart("head") && !this.getOrganSlot("brain")) out.push(`<span class='deadsay'>It appears that ${tHis_} brain is missing...</span>`);

    let temp = this.getBruteLoss(); // no need to calculate each of these twice
    const msg: string[] = [];
    const missing = ["head", "chest", "l_arm", "r_arm", "l_leg", "r_leg"];
    const disabled: Bodypart[] = [];
    for (const BP of this.bodyparts) {
      if (BP.disabled) disabled.push(BP);
      const i = missing.indexOf(BP.bodyZone);
      if (i >= 0) missing.splice(i, 1);
      for (const I of BP.embeddedObjects) msg.push(`<B>${tHe} ${tHas} a ${I.iconHtml()} ${escapeHtml(I.name)} embedded in ${tHis_} ${escapeHtml(BP.name)}!</B>\n`);
    }
    for (const BP of disabled) {
      // Stamina is disabling the limb
      const damageText = !(BP.getDamage(false) >= BP.maxDamage) ? "limp and lifeless" : BP.bruteDam >= BP.burnDam ? BP.heavyBruteMsg : BP.heavyBurnMsg;
      msg.push(`<B>${capitalize(tHis_)} ${escapeHtml(BP.name)} is ${damageText}!</B>\n`);
    }
    // stores missing limbs
    let lLimbsMissing = 0;
    let rLimbsMissing = 0;
    for (const t of missing) {
      if (t === "head") {
        msg.push(`<span class='deadsay'><B>${tHis} ${parseZone(t)} is missing!</B><span class='warning'>\n`);
        continue;
      }
      if (t === "l_arm" || t === "l_leg") lLimbsMissing++;
      else if (t === "r_arm" || t === "r_leg") rLimbsMissing++;
      msg.push(`<B>${capitalize(tHis_)} ${parseZone(t)} is missing!</B>\n`);
    }
    if (lLimbsMissing >= 2 && rLimbsMissing === 0) msg.push(`${tHe} look${s} all right now.\n`);
    else if (lLimbsMissing === 0 && rLimbsMissing >= 2) msg.push(`${tHe} really keeps to the left.\n`);
    else if (lLimbsMissing >= 2 && rLimbsMissing >= 2) msg.push(`${tHe} ${pDo(this)}n't seem all there.\n`);

    // fake healthy
    if (!(user === this && this.screwyHud === "healthy")) {
      if (temp) {
        if (temp < 25) msg.push(`${tHe} ${tHas} minor bruising.\n`);
        else if (temp < 50) msg.push(`${tHe} ${tHas} <b>moderate</b> bruising!\n`);
        else msg.push(`<B>${tHe} ${tHas} severe bruising!</B>\n`);
      }
      temp = this.getFireLoss();
      if (temp) {
        if (temp < 25) msg.push(`${tHe} ${tHas} minor burns.\n`);
        else if (temp < 50) msg.push(`${tHe} ${tHas} <b>moderate</b> burns!\n`);
        else msg.push(`<B>${tHe} ${tHas} severe burns!</B>\n`);
      }
      temp = this.getCloneLoss();
      if (temp) {
        if (temp < 25) msg.push(`${tHe} ${tHas} minor cellular damage.\n`);
        else if (temp < 50) msg.push(`${tHe} ${tHas} <b>moderate</b> cellular damage!\n`);
        else msg.push(`<b>${tHe} ${tHas} severe cellular damage!</b>\n`);
      }
    }

    if (this.fireStacks > 0) msg.push(`${tHe} ${tIs} covered in something flammable.\n`);
    if (this.fireStacks < 0) msg.push(`${tHe} look${s} a little soaked.\n`);

    const puller = this.pulledBy as Living | null;
    if (puller && puller.grabState) msg.push(`${tHe} ${tIs} restrained by ${escapeHtml(puller.name)}'s grip.\n`);

    if (this.nutrition < NUTRITION_LEVEL_STARVING - 50) msg.push(`${tHe} ${tIs} severely malnourished.\n`);
    else if (this.nutrition >= NUTRITION_LEVEL_FAT) {
      if ((user as Mob & { nutrition?: number }).nutrition! < NUTRITION_LEVEL_STARVING - 50) msg.push(`${tHe} ${tIs} plump and delicious looking - Like a fat little piggy. A tasty piggy.\n`);
      else msg.push(`${tHe} ${tIs} quite chubby.\n`);
    }
    if (this.disgust >= DISGUST_LEVEL_DISGUSTED) msg.push(`${tHe} look${s} extremely disgusted.\n`);
    else if (this.disgust >= DISGUST_LEVEL_VERYGROSS) msg.push(`${tHe} look${s} really grossed out.\n`);
    else if (this.disgust >= DISGUST_LEVEL_GROSS) msg.push(`${tHe} look${s} a bit grossed out.\n`);

    if (this.bloodVolume < BLOOD_VOLUME_SAFE) msg.push(`${tHe} ${tHas} pale skin.\n`);

    if (this.bleedsuppress) msg.push(`${tHe} ${tIs} bandaged with something.\n`);
    else if (this.bleedRate) {
      if (this.reagents.has("/datum/reagent/toxin/heparin", 0, true)) msg.push(`<b>${tHe} ${tIs} bleeding uncontrollably!</b>\n`);
      else msg.push(`<B>${tHe} ${tIs} bleeding!</B>\n`);
    }

    if (this.reagents.has("/datum/reagent/teslium", 0, true)) msg.push(`${tHe} ${tIs} emitting a gentle blue glow!\n`);

    const now = world.time;
    for (const a of this.stunAbsorption.values()) if (a.endTime > now && a.examine) msg.push(`${tHe} ${tIs}${a.examine}\n`);

    if (!appearsDead) {
      // Drunkenness; the .01s are used in case drunkenness ends up to be a small decimal
      const d = this.drunkenness;
      if (d && !skipface) {
        if (d > 91) msg.push(`${tHe} ${tIs} a shitfaced, slobbering wreck.\n`);
        else if (d > 61) msg.push(`${tHe} look${s} like a drunken mess.\n`);
        else if (d > 51) msg.push(`${tHe} ${tIs} very flushed and ${tHis_} movements jerky, with breath reeking of alcohol.\n`);
        else if (d > 41) msg.push(`${tHe} ${tIs} quite flushed and ${tHis_} breath smells of alcohol.\n`);
        else if (d > 21) msg.push(`${tHe} ${tIs} flushed.\n`);
        else if (d >= 11) msg.push(`${tHe} ${tIs} slightly flushed.\n`);
      }

      if (this !== user) {
        if (user instanceof Living && user.hasTrait(Trait.Empath)) {
          if (this.intent !== Intent.Help) msg.push(`${tHe} seem${s} to be on guard.\n`);
          if (this.getOxyLoss() >= 10) msg.push(`${tHe} seem${s} winded.\n`);
          if (this.getToxLoss() >= 10) msg.push(`${tHe} seem${s} sickly.\n`);
          const sanity = Human.sanityOf?.(this);
          if (sanity !== undefined && sanity <= SANITY_DISTURBED) {
            msg.push(`${tHe} seem${s} distressed.\n`);
            world.events.emit("moodEvent", user, "empath", "sad_empath", this);
          }
          if (this.hasTrait(Trait.Blind)) msg.push(`${tHe} appear${s} to be staring off into space.\n`);
          if (this.hasTrait(Trait.Deaf)) msg.push(`${tHe} appear${s} to not be responding to noises.\n`);
        }
        msg.push("</span>");
        if (user instanceof Living && user.hasTrait(Trait.Spiritual) && this.mind?.isHoly) {
          msg.push(`${tHe} ${tHas} a holy aura about ${tHim}.\n`);
          world.events.emit("moodEvent", user, "religious_comfort", "religiously_comforted");
        }
      }

      if (this.stat === Stat.Unconscious) msg.push(`${tHe} ${tIs}n't responding to anything around ${tHim} and seem${s} to be asleep.\n`);
      else {
        if (this.hasTrait(Trait.Dumb)) msg.push(`${tHe} ${tHas} a stupid expression on ${tHis_} face.\n`);
        if (this.inCritical()) msg.push(`${tHe} ${tIs} barely conscious.\n`);
      }
      if (this.getOrganSlot("brain")) {
        if (!this.userkey) msg.push(`<span class='deadsay'>${tHe} ${tIs} totally catatonic. The stresses of life in deep-space must have been too much for ${tHim}. Any recovery is unlikely.</span>\n`);
        else if (!this.client) msg.push(`${tHe} ${tHas} a blank, absent-minded stare and appears completely unresponsive to anything. ${tHe} may snap out of it soon.\n`);
      }
      if (this.digitalCamo) msg.push(`${tHe} ${tIs} moving ${tHis_} body in an unnatural and blatantly inhuman manner.\n`);
    }

    if (msg.length) out.push(`<span class='warning'>${msg.join("")}</span>`);

    const traitExam = this.commonTraitExamine();
    if (traitExam !== null) out.push(traitExam);

    // The HUD's rank, photos, implants, statuses and security record links (mobs/human_hud.ts)
    world.events.emit("humanExamineHud", this, user, out, this.getTraitString());
    out.push("*---------*</span>");
    return out;
  }

  /** get_trait_string(): the quirks by name, or "None" */
  getTraitString(): string {
    return this.quirks.length ? this.quirks.join(", ") : "None";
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
      ...this.handSlotOverlays(),
      intent: this.intent,
      health: this.healthHud(),
      healthDoll: this.healthDoll(),
      pulling: !!this.pulling,
      resting: this.resting,
      zone: this.zoneSelected,
      moveIntent: this.moveIntent,
      throwMode: this.throwMode,
      mouseDown: !!this.canMobMousedown(null, {}) || !!this.getActiveHeld()?.canItemAutoclick(null, {}),
      internals: !!this.internal,
      alerts: this.alerts(),
      eyeBlur: this.eyeBlurry,
      mood: Human.moodHud?.(this) ?? null,
      actions: this.actionButtons(),
      screenObjs: this.providedScreenObjs(),
    };
  }

  /** Bump(): a flight pack on the back crashes into what we ran into (items/flightsuit.ts) */
  override bump(A: Atom): boolean {
    const r = super.bump(A);
    world.events.emit("humanBump", this, A, dirTo(this.x, this.y, A.x, A.y));
    return r;
  }

  /** update_gravity(): the species decides whether to float (prevents a runtime while a human is being monkeyfied) */
  override updateGravity(gravity: number, _override = false) {
    super.updateGravity(gravity, this.species.overrideFloat);
  }

  /** update_health_hud(): the health shown counts stamina damage too */
  override healthHud(): { state: string; value: number } {
    return super.healthHud(Math.min(this.health, this.maxHealth - this.getStaminaLoss()));
  }

  /** update_health_hud(): the health doll, each limb shaded by its damage, missing limbs and disabled ones marked */
  healthDoll(): NonNullable<HudPacket["healthDoll"]> {
    if (this.stat === Stat.Dead) return { state: "healthdoll_DEAD", overlays: [] };
    const overlays: string[] = [];
    for (const BP of this.bodyparts) {
      const damage = BP.burnDam + BP.bruteDam;
      const comparison = BP.maxDamage / 5;
      let iconNum = 0;
      if (damage) iconNum = 1;
      if (damage > comparison) iconNum = 2;
      if (damage > comparison * 2) iconNum = 3;
      if (damage > comparison * 3) iconNum = 4;
      if (damage > comparison * 4) iconNum = 5;
      if (this.screwyHud === "healthy") iconNum = 0;
      if (iconNum) overlays.push(`${BP.bodyZone}${iconNum}`);
    }
    // Missing limbs
    for (const t of getMissingLimbs(this)) overlays.push(`${t}6`);
    // Disabled limbs
    for (const t of ["head", "chest", "r_arm", "l_arm", "r_leg", "l_leg"]) if (this.getBodypart(t)?.disabled) overlays.push(`${t}7`);
    return { state: "healthdoll_OVERLAY", overlays };
  }

  alerts() {
    const out: NonNullable<HudPacket["alerts"]> = [];
    if (this.nutrition < 150) out.push({ id: "nutrition", icon: "icons/mob/screen_alert", state: this.nutrition < 50 ? "starving" : "hungry", name: this.nutrition < 50 ? "Starving" : "Hungry", desc: "Some food would be good right about now." });
    if (this.onFire) out.push({ id: "fire", icon: "icons/mob/screen_alert", state: "fire", name: "On Fire", desc: "You're on fire. Stop, drop and roll (click resist)." });
    if (this.buckledTo) out.push({ id: "buckled", icon: "icons/mob/screen_alert", state: "buckled", name: "Buckled", desc: "You've been buckled to something. Click the alert to unbuckle unless you're handcuffed." });
    for (const a of (this as any).extraAlerts ?? []) out.push(a);
    out.push(...this.thrownAlerts());
    for (const a of Human.statusAlerts?.(this) ?? []) out.push(a);
    world.events.emit("humanAlerts", this, out);
    return out;
  }

  /** get_total_tint(): head, mask and glasses */
  totalTint() {
    let t = 0;
    for (const slot of ["head", "wear_mask", "glasses"] as const) t += Number((this.slots[slot] as (Item & { tint?: number }) | null)?.tint ?? 0);
    return t;
  }

  /** Stat(): intent, move mode and internals; changelings add their chemicals and DNA, a ninja's suit its SpiderOS panel */
  override statTabs() {
    const tabs = super.statTabs();
    const status: [string, string][] = [];
    status.push(["", `Intent: ${this.intent}`]);
    status.push(["", `Move Mode: ${this.moveIntent}`]);
    const internal = this.internal as Tank | null;
    if (internal) {
      if (!internal.air) internal.qdel();
      else {
        status.push(["Internal Atmosphere Info", internal.name]);
        status.push(["Tank Pressure", String(internal.air.pressure())]);
        status.push(["Distribution Pressure", String(internal.distributePressure)]);
      }
    }
    tabs.unshift({ name: "Status", lines: status });
    world.events.emit("humanStat", this, status, tabs);
    return tabs;
  }

  override say(message: string) {
    if (this.hasTrait(Trait.Cluwne)) {
      // Cluwnes can't talk. Only honk. Forever (or until the ban expires)
      message = honkify(message);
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
    this.species.specDeath(gibbed, this);
    world.events.emit("humanDeath", this);
  }

  /** human/handle_traits(): covering your eyes heals blindness faster; heavy brain damage makes you feel it */
  override handleTraits() {
    if (this.eyeBlind) this.adjustBlindness(this.traits.hasFrom(Trait.Blind, EYES_COVERED) ? -3 : -1);
    else if (this.eyeBlurry) this.adjustBlurriness(-1);
    if (this.getOrganLoss("brain") >= 60) world.events.emit("moodEvent", this, "brain_damage", "brain_damage", Carbon.brainDamageLine?.());
    else world.events.emit("clearMoodEvent", this, "brain_damage");
  }
  /** creamed: to use with creampie overlays */
  creamed = false;
  /** wash_cream(): the creampie overlay comes off */
  washCream() {
    if (!this.creamed) return;
    this.creamed = false;
    this.updateIcon();
  }
  /** lastpuke: builds toward the next toxin vomit */
  lastpuke = 0;
  /** handle_random_events(): puke if toxloss is too high */
  override handleRandomEvents() {
    if (this.stat) return;
    if (this.getToxLoss() >= 45 && this.nutrition > 20) {
      this.lastpuke += prob(50) ? 1 : 0;
      // about 25 second delay I guess
      if (this.lastpuke >= 50) {
        this.vomit(20, false, true, 1, true, true);
        this.lastpuke = 0;
      }
    }
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead) return;
    // life ticks every 2 seconds in the original; these handlers run once per original tick
    const ticks = seconds / 2;
    // handle_digestion() is the stomach's (medical/internal_organs/stomach.ts)
    this.handleBlood(ticks);
    // Heart attack stuff
    if ((this.stat as Stat) !== Stat.Dead) Human.handleHeartHook?.(this);
    // Stuff jammed in your limbs hurts
    if ((this.stat as Stat) !== Stat.Dead) Human.handleEmbeddedObjects?.(this);
    // for mutantraces
    this.species.specLife(this);
  }

  // ---- species.dm handle_digestion ----
  /** How long this person has been overeating (mob_defines.dm overeatduration) */
  overeatduration = 0;
  satiety = 0;

  // ---- blood.dm ----
  /** How fast we're losing blood, per tick */
  bleedRate = 0;
  /** A bandage is holding the bleeding back */
  bleedsuppress = false;
  /** bloody_hands: how many more things bare bloody hands will stain */
  bloodyHands = 0;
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
    return this.species.has(SpeciesTrait.Noblood);
  }
  /** handle_blood(): regeneration from food, the effects of blood loss, and bleeding from wounds */
  handleBlood(ticks: number) {
    if (this.noBlood()) {
      this.bleedRate = 0;
      return;
    }
    if (this.bodytemperature < TCRYO || this.hasTrait(Trait.Husk)) return;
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
    amt *= this.physiology.bleedMod;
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
    if (this.species.specHitby(AM, this)) return true;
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
    if (!this.species.inherentTraits.includes(Trait.NoBreath) && !this.contents.some((o) => (o as Atom & { slot?: string; owner?: unknown }).slot === "lungs" && (o as Atom & { owner?: unknown }).owner === this)) return false;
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
const SANITY_DISTURBED = 75;
const SANITY_NEUTRAL = 100;
export { BLOOD_VOLUME_NORMAL, BLOOD_VOLUME_SAFE, BLOOD_VOLUME_OKAY, BLOOD_VOLUME_BAD, BLOOD_VOLUME_SURVIVE } from "../reagents/blood_types";
/** TCRYO: below this the blood doesn't flow (cryo) */
const TCRYO = 225;
const THICKMATERIAL = 1 << 5;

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
  const pickAcc = (kind: string) => {
    const l = accessories(kind);
    return l.length ? pick(l).name : "None";
  };
  H.features = { ...H.features, mcolor: randomShortColor().slice(1), ethcolor: ETHEREAL_COLOR_LIST[pick(Object.keys(ETHEREAL_COLOR_LIST))], tail_lizard: pickAcc("tails/lizard"), snout: pickAcc("snouts"), horns: pickAcc("horns"), frills: pickAcc("frills"), spines: pickAcc("spines"), body_markings: pickAcc("body_markings"), moth_wings: pickAcc("moth_wings") };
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

/** /mob/living/carbon/human/species: a human made as a set species (race), e.g. the admin spawn list's species/ethereal */
class SpeciesHuman extends Human {
  race: string | null = null;
  override initialize() {
    super.initialize();
    if (this.race) this.setSpecies(this.race);
  }
}
registerType("/mob/living/carbon/human/species", SpeciesHuman);

/** POCKET_STRIP_DELAY: time taken (in deciseconds) to search somebody's pockets */
export const POCKET_STRIP_DELAY = 40;
/** MASKINTERNALS: a mask a tank can be hooked up to */
const MASKINTERNALS = 8;
/** clothing_flags of what's worn */
const clothingFlagsOf = (I: Item) => (I as Item & { clothingFlags?: number }).clothingFlags ?? 0;
/** A strip panel link: Topic()'s href as the window's action and parameters */
export const stripLink = (act: string, params: Record<string, unknown>, label: string) => `<a href='#' data-act='${act}' data-p='${escapeHtml(JSON.stringify(params))}'>${label}</a>`;
/** get_held_index_name(): left and right hands, the upper ones numbered past the first pair */
export function heldIndexName(i: number): string {
  let hand = i > 2 ? "upper " : "";
  let num: number;
  if (!(i % 2)) {
    num = i - 2;
    hand += "right hand";
  } else {
    num = i - 1;
    hand += "left hand";
  }
  num -= num * 0.5;
  // "upper left hand #1" seems weird, but "upper left hand #2" is A-ok
  if (num > 1) hand += ` #${num}`;
  return hand;
}
