// Bodyparts (code/modules/surgery/bodyparts: bodyparts.dm, dismemberment.dm, head.dm, helpers.dm, robot_bodyparts.dm)
// and the carbon damage procs that sit on them (mob/living/carbon/damage_procs.dm). A carbon's chest, head, arms and
// legs are real objects. Each holds its own brute, burn and stamina damage up to its maximum; the mob's brute and
// burn are the sums over its limbs. General damage is spread over the limbs that can still take it, and general
// healing only mends organic limbs. A limb at full damage is disabled until it is healed below half. Limbs can be
// cut off (taking their organs with them, the head its brain and the person in it) and put back on.
import type { ThrownThing } from "../../engine/movable";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { pick, prob, rand } from "../util";
import { CARDINALS, SOUTH, type Overlay } from "@vmstation/shared";
import { MobLayer, overlayLayer } from "./mob_layers";
import type { Species } from "./species";
import { SpeciesTrait } from "./species_defines";
import { spriteAccessory } from "./appearance_data";
import { ghostOf } from "./observer";
import { log, LogCategory } from "../../log";
import { messageAdmins } from "../announce";

/** DAMAGE_PRECISION */
export const DAMAGE_PRECISION = 0.1;
/** Milliseconds after a blow to the stamina before it starts to come back */
const STAMINA_REGEN_BLOCK_TIME = 10 * 1000;
export const BODYPART_ORGANIC = 1;
export const BODYPART_ROBOTIC = 2;
export const BODYPART_NOT_DISABLED = 0;
export const BODYPART_DISABLED_DAMAGE = 1;
export const BODYPART_DISABLED_PARALYSIS = 2;

export const BODY_ZONE_HEAD = "head";
export const BODY_ZONE_CHEST = "chest";
export const BODY_ZONE_L_ARM = "l_arm";
export const BODY_ZONE_R_ARM = "r_arm";
export const BODY_ZONE_L_LEG = "l_leg";
export const BODY_ZONE_R_LEG = "r_leg";
/** Every zone a carbon has a bodypart for, in the original's creation order */
export const BODY_ZONES = [BODY_ZONE_CHEST, BODY_ZONE_HEAD, BODY_ZONE_L_ARM, BODY_ZONE_R_ARM, BODY_ZONE_R_LEG, BODY_ZONE_L_LEG] as const;

/** The owner's brain-based paralysis trait for each limb */
export const PARALYSIS_TRAITS: Readonly<Record<string, Trait>> = {
  [BODY_ZONE_L_ARM]: Trait.ParalysisLArm,
  [BODY_ZONE_R_ARM]: Trait.ParalysisRArm,
  [BODY_ZONE_L_LEG]: Trait.ParalysisLLeg,
  [BODY_ZONE_R_LEG]: Trait.ParalysisRLeg,
};

/** DEFAULT_BODYPART_ICON_ORGANIC / DEFAULT_BODYPART_ICON_ROBOTIC */
const DEFAULT_BODYPART_ICON_ORGANIC = "icons/mob/human_parts";
const DEFAULT_BODYPART_ICON_ROBOTIC = "icons/mob/augmentation/augments";
/** The animal_origin values */
export const MONKEY_BODYPART = "monkey";
export const ALIEN_BODYPART = "alien";
export const LARVA_BODYPART = "larva";
export const DEVIL_BODYPART = "devil";
/** use_digitigrade */
export const NOT_DIGITIGRADE = 0;
export const FULL_DIGITIGRADE = 1;
export const SQUISHED_DIGITIGRADE = 2;
const HEALTH_THRESHOLD_DEAD = -100;

/** "#" + a colour the original keeps without one (this port's may already have it) */
const hashed = (c: string) => (c.startsWith("#") ? c : `#${c}`);

/** dropItemToGround(): worn or held, whatever kind of carbon it is */
function dropItemToGround(C: Mob, I: Item) {
  const D = C as Mob & { dropItemToGround?(I: Item): boolean };
  if (D.dropItemToGround) D.dropItemToGround(I);
  else C.dropItem(I);
}

/** The uniform's adjusted styles (inventory.dm) */
const NORMAL_STYLE = 0;
const DIGITIGRADE_STYLE = 2;

/** skintone2hex(): a skin tone's colour, without the hash; 0 for one it doesn't know */
const SKINTONE_HEX: Readonly<Record<string, string>> = {
  caucasian1: "ffe0d1", caucasian2: "fcccb3", caucasian3: "e8b59b", latino: "d9ae96", mediterranean: "c79b8b", asian1: "ffdeb3",
  asian2: "e3ba84", arab: "c4915e", indian: "b87840", african1: "754523", african2: "471c18", albino: "fff4e6", simpson: "fed90f",
  orange: "ffc905",
};
export function skintone2hex(skinTone: string): string | 0 {
  return SKINTONE_HEX[skinTone] ?? 0;
}

/** round(x, DAMAGE_PRECISION) */
const roundP = (x: number) => Math.round(x * 10) / 10;

/** check_zone(): the precise zones (eyes, mouth, hands, feet, groin) belong to a bodypart */
export function checkZone(zone: string | null | undefined): string {
  switch (zone) {
    case "eyes":
    case "mouth":
      return BODY_ZONE_HEAD;
    case "l_hand":
      return BODY_ZONE_L_ARM;
    case "r_hand":
      return BODY_ZONE_R_ARM;
    case "l_foot":
      return BODY_ZONE_L_LEG;
    case "r_foot":
      return BODY_ZONE_R_LEG;
    case "groin":
      return BODY_ZONE_CHEST;
  }
  return zone ?? BODY_ZONE_CHEST;
}

/** ran_zone(): usually the zone aimed at, otherwise a random one weighted towards the chest */
export function ranZone(zone: string | null | undefined, probability = 80): string {
  if (zone && Math.random() * 100 < probability) return checkZone(zone);
  const t = rand(1, 18);
  if (t <= 6) return BODY_ZONE_CHEST;
  if (t <= 9) return BODY_ZONE_HEAD;
  if (t <= 11) return BODY_ZONE_L_ARM;
  if (t <= 13) return BODY_ZONE_R_ARM;
  if (t <= 15) return BODY_ZONE_L_LEG;
  return BODY_ZONE_R_LEG;
}

/** parse_zone(): a zone's name in a sentence */
export function parseZone(zone: string): string {
  switch (zone) {
    case "r_hand":
      return "right hand";
    case "l_hand":
      return "left hand";
    case BODY_ZONE_L_ARM:
      return "left arm";
    case BODY_ZONE_R_ARM:
      return "right arm";
    case BODY_ZONE_L_LEG:
      return "left leg";
    case BODY_ZONE_R_LEG:
      return "right leg";
    case "l_foot":
      return "left foot";
    case "r_foot":
      return "right foot";
  }
  return zone;
}

/** What a carbon needs from the mob side to own bodyparts */
export interface BodypartOwner extends Mob {
  bodyparts: Bodypart[];
  health: number;
  updateHealth(): void;
  updateStamina(): void;
  stamRegenStartTime: number;
  updateMobility(): void;
  updateIcon(): void;
  updateHud(): void;
  hasTrait(t: Trait): boolean;
  emote(act: string, intentional?: boolean): void;
  held: (Item | null)[];
  realName: string;
  runArmorCheck(defZone: string | null, attackFlag: string): number;
  hasEmbeddedObjects(): boolean;
  clearAlert(category: string): void;
}

/** /obj/item/bodypart */
export class Bodypart extends Item {
  override type = "/obj/item/bodypart";
  /** blob_act(): a severed limb is worn down rather than eaten */
  override blobAct() {
    this.takeDamage(this.maxDamage);
    return undefined;
  }
  owner: BodypartOwner | null = null;
  originalOwner: BodypartOwner | null = null;
  status = BODYPART_ORGANIC;
  needsProcessing = false;
  bodyZone = "";
  auxZone: string | null = null;
  auxLayer = 0;
  bodyPart = 0;
  useDigitigrade = 0;
  embeddedObjects: Item[] = [];
  heldIndex = 0;
  /** For limbs that don't really exist, like chainsaw arms */
  isPseudopart = false;
  disabled = BODYPART_NOT_DISABLED;
  /** The share of the limb's damage that counts against the mob */
  bodyDamageCoeff = 1;
  stamDamageCoeff = 0.75;
  brutestate = 0;
  burnstate = 0;
  bruteDam = 0;
  burnDam = 0;
  staminaDam = 0;
  maxStaminaDamage = 0;
  maxDamage = 0;
  /** Burning at full damage builds this up; at 100 the limb is destroyed */
  cremationProgress = 0;
  /** Subtracted from each brute and burn hit */
  bruteReduction = 0;
  burnReduction = 0;
  // Colouring and the dropped icon
  skinTone = "";
  bodyGender = "";
  speciesId = "";
  shouldDrawGender = false;
  shouldDrawGreyscale = false;
  /** The species' own greyscale limb icon, if it has one */
  limbsIcon: string | null = null;
  speciesColor = "";
  mutationColor = "";
  noUpdate = false;
  /** For a nonhuman bodypart ("monkey", "alien", "devil", "larva") */
  animalOrigin: string | null = null;
  /** Whether a weapon can cut it off */
  dismemberable = true;
  pxX = 0;
  pxY = 0;
  /** species_flags_list: the owner's species traits when it was last updated (a dropped head's debrained look) */
  speciesFlagsList: readonly SpeciesTrait[] = [];
  /** The damage overlay set drawn when it is bruised or burned */
  dmgOverlayType: string | null = null;
  // The words help_shake_act() uses for its damage
  lightBruteMsg = "bruised";
  mediumBruteMsg = "battered";
  heavyBruteMsg = "mangled";
  lightBurnMsg = "numb";
  mediumBurnMsg = "blistered";
  heavyBurnMsg = "peeling away";

  /** The zone this limb belongs in */
  get limb(): string {
    return this.bodyZone;
  }
  /** Whether it is a robotic limb */
  get robotic(): boolean {
    return this.status === BODYPART_ROBOTIC;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.bruteDam > DAMAGE_PRECISION) l.push(`<span class='warning'>This limb has ${this.bruteDam > 30 ? "severe" : "minor"} bruising.</span>`);
    if (this.burnDam > DAMAGE_PRECISION) l.push(`<span class='warning'>This limb has ${this.burnDam > 30 ? "severe" : "minor"} burns.</span>`);
    return l;
  }

  override destroy() {
    if (this.owner) {
      const i = this.owner.bodyparts.indexOf(this);
      if (i >= 0) this.owner.bodyparts.splice(i, 1);
      this.owner = null;
    }
    super.destroy();
  }

  /** attack(): with the limb attachment trait, a limb can be jammed into its own empty socket */
  override attack(C: Mob, user: Mob) {
    const H = C as unknown as BodypartOwner & { isType(p: string): boolean };
    if (H.isType("/mob/living/carbon/human") && H.hasTrait(Trait.LimbAttachment) && !getBodypart(H, this.bodyZone) && !this.animalOrigin) {
      if (H === (user as unknown)) H.visibleMessage(`<span class='warning'>${escapeHtml(H.name)} jams ${escapeHtml(this.name)} into their empty socket!</span>`, `<span class='notice'>You force ${escapeHtml(this.name)} into your empty socket, and it locks into place!</span>`);
      else H.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} jams ${escapeHtml(this.name)} into ${escapeHtml(H.name)}'s empty socket!</span>`, `<span class='notice'>${escapeHtml(user.name)} forces ${escapeHtml(this.name)} into your empty socket, and it locks into place!</span>`);
      user.unequip(this, true);
      this.attachLimb(H);
      return true;
    }
    return super.attack(C, user);
  }

  /** attackby(): a sharp tool cuts out whatever is inside */
  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    if (!(W.sharpness > 0)) return super.attackBy(W, user);
    if (!this.contents.length) {
      user.toChat(`<span class='warning'>There is nothing left inside ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    this.playSound("sound/weapons/slice.ogg", 50, true, -1);
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} begins to cut open ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You begin to cut open ${escapeHtml(this.name)}...</span>`);
    if (await user.doAfter(5400, this)) this.dropOrgans(user, true);
    return true;
  }

  /** throw_impact() */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    super.throwImpact(hit, TT);
    if (this.status !== BODYPART_ROBOTIC) this.getTurf()?.playSound("sound/misc/splort.ogg", 50, true, -1);
    this.pixelX = rand(-3, 3);
    this.pixelY = rand(-3, 3);
    return false;
  }

  /** drop_organs(): everything inside falls out */
  dropOrgans(_user: Mob | null = null, _violentRemoval = false) {
    const T = this.getTurf();
    if (this.status !== BODYPART_ROBOTIC) this.playSound("sound/misc/splort.ogg", 50, true, -1);
    for (const I of [...this.contents]) if (I instanceof Item) I.forceMove(T);
  }

  /** consider_processing() */
  considerProcessing() {
    this.needsProcessing = this.staminaDam > DAMAGE_PRECISION;
    return this.needsProcessing;
  }

  /** on_life(): stamina damage regenerates; returns true if the mob's health should update */
  onLife(stamRegen: boolean) {
    if (this.staminaDam > DAMAGE_PRECISION && stamRegen) {
      this.healDamage(0, 0, Infinity, null, false);
      return true;
    }
    return false;
  }

  /**
   * receive_damage(): brute, burn and stamina, reduced by armour (blocked) and the limb's own reductions, never past
   * max_damage. Returns true if the damage overlay changed.
   */
  receiveDamage(brute = 0, burn = 0, stamina = 0, blocked = 0, updatingHealth = true, requiredStatus: number | null = null): boolean {
    const hitPercent = (100 - blocked) / 100;
    if ((!brute && !burn && !stamina) || hitPercent <= 0) return false;
    if (this.owner?.hasTrait(Trait.Godmode)) return false;
    if (requiredStatus && this.status !== requiredStatus) return false;
    const dmgMlt = hitPercent;
    brute = roundP(Math.max(brute * dmgMlt, 0));
    burn = roundP(Math.max(burn * dmgMlt, 0));
    stamina = roundP(Math.max(stamina * dmgMlt, 0));
    brute = Math.max(0, brute - this.bruteReduction);
    burn = Math.max(0, burn - this.burnReduction);
    if (!brute && !burn && !stamina) return false;
    // Aliens take double burn
    if (this.animalOrigin === "alien" || this.animalOrigin === "larva") burn *= 2;
    const canInflict = this.maxDamage - this.getDamage();
    if (canInflict <= 0) return false;
    const totalDamage = brute + burn;
    if (totalDamage > canInflict) {
      brute = roundP(brute * (canInflict / totalDamage));
      burn = roundP(burn * (canInflict / totalDamage));
    }
    this.bruteDam = roundP(this.bruteDam + brute);
    this.burnDam = roundP(this.burnDam + burn);
    // The physical damage is dealt; stamina damage takes whatever room is left
    this.staminaDam += roundP(Math.max(0, Math.min(stamina, this.maxStaminaDamage - this.staminaDam)));
    let changed = false;
    if (this.owner && updatingHealth) {
      this.owner.updateHealth();
      if (stamina > DAMAGE_PRECISION) {
        this.owner.updateStamina();
        this.owner.stamRegenStartTime = world.time + STAMINA_REGEN_BLOCK_TIME;
        changed = true;
      }
    }
    this.considerProcessing();
    this.updateDisabled();
    return this.updateBodypartDamageState() || changed;
  }

  /** heal_damage(): never below zero; only limbs of the required status when one is given */
  healDamage(brute: number, burn: number, stamina: number, requiredStatus: number | null = null, updatingHealth = true): boolean {
    if (requiredStatus && this.status !== requiredStatus) return false;
    this.bruteDam = roundP(Math.max(this.bruteDam - brute, 0));
    this.burnDam = roundP(Math.max(this.burnDam - burn, 0));
    this.staminaDam = roundP(Math.max(this.staminaDam - stamina, 0));
    if (this.owner && updatingHealth) this.owner.updateHealth();
    this.considerProcessing();
    this.updateDisabled();
    this.cremationProgress = Math.min(0, this.cremationProgress - (this.bruteDam + this.burnDam) * (100 / this.maxDamage));
    return this.updateBodypartDamageState();
  }

  /** get_damage() */
  getDamage(includeStamina = false) {
    let total = this.bruteDam + this.burnDam;
    if (includeStamina) total = Math.max(total, this.staminaDam);
    return total;
  }

  /** update_disabled() */
  updateDisabled() {
    this.setDisabled(this.isDisabled());
  }

  /** is_disabled(): damage past the maximum disables it until it is healed below half (inertia) */
  isDisabled(): number {
    if (this.owner && this.paralysed()) return BODYPART_DISABLED_PARALYSIS;
    if (this.canDismember() && this.owner && !this.owner.hasTrait(Trait.NoLimbDisable)) {
      const dmg = this.getDamage(true);
      if (dmg >= this.maxDamage || (this.owner.hasTrait(Trait.EasyLimbDisable) && dmg >= this.maxDamage * 0.6)) return BODYPART_DISABLED_DAMAGE;
      if (this.disabled && dmg <= this.maxDamage * 0.5) return BODYPART_NOT_DISABLED;
      return this.disabled;
    }
    return BODYPART_NOT_DISABLED;
  }
  /** TRAIT_PARALYSIS on the limb, or the owner's paralysis trait for this arm or leg */
  paralysed() {
    const O = this.owner;
    if (!O) return false;
    const t = PARALYSIS_TRAITS[this.bodyZone];
    return !!t && O.hasTrait(t);
  }

  /** set_disabled(): returns true if it changed */
  setDisabled(newDisabled: number): boolean {
    if (this.disabled === newDisabled) return false;
    this.disabled = newDisabled;
    const O = this.owner;
    if (!O) return true;
    O.updateHud();
    O.updateIcon();
    O.updateMobility();
    // Arms let go of what they hold
    if (this.heldIndex) {
      if (this.disabled === BODYPART_DISABLED_DAMAGE) {
        if (O.stat < Stat.Unconscious) O.emote("scream");
        if (O.stat < Stat.Dead) O.toChat(`<span class='userdanger'>Your ${escapeHtml(this.name)} is too damaged to function!</span>`);
        this.dropHeld();
      } else if (this.disabled === BODYPART_DISABLED_PARALYSIS && O.stat < Stat.Dead) {
        O.toChat(`<span class='userdanger'>You can't feel your ${escapeHtml(this.name)}!</span>`);
        this.dropHeld();
      }
    } else if (this.bodyZone === BODY_ZONE_L_LEG || this.bodyZone === BODY_ZONE_R_LEG) {
      if (this.disabled === BODYPART_DISABLED_DAMAGE) {
        if (O.stat < Stat.Unconscious) O.emote("scream");
        if (O.stat < Stat.Dead) O.toChat(`<span class='userdanger'>Your ${escapeHtml(this.name)} is too damaged to function!</span>`);
      } else if (this.disabled === BODYPART_DISABLED_PARALYSIS && O.stat < Stat.Dead) O.toChat(`<span class='userdanger'>You can't feel your ${escapeHtml(this.name)}!</span>`);
    }
    return true;
  }
  private dropHeld() {
    const O = this.owner;
    if (!O) return;
    const I = O.held[this.heldIndex - 1];
    if (I) O.dropItem(I);
  }

  /** update_bodypart_damage_state(): the brute and burn overlay levels (0-3); true if either changed */
  updateBodypartDamageState(): boolean {
    const tbrute = Math.round((this.bruteDam / this.maxDamage) * 3);
    const tburn = Math.round((this.burnDam / this.maxDamage) * 3);
    if (tbrute !== this.brutestate || tburn !== this.burnstate) {
      this.brutestate = tbrute;
      this.burnstate = tburn;
      return true;
    }
    return false;
  }

  /** change_bodypart_status(): organic or robotic, optionally healed and with the default icon */
  changeBodypartStatus(newLimbStatus: number, healLimb = false, changeIconToDefault = false) {
    this.status = newLimbStatus;
    if (healLimb) {
      this.burnDam = this.bruteDam = 0;
      this.brutestate = this.burnstate = 0;
    }
    if (changeIconToDefault) {
      if (this.status === BODYPART_ORGANIC) this.icon = DEFAULT_BODYPART_ICON_ORGANIC;
      else if (this.status === BODYPART_ROBOTIC) this.icon = DEFAULT_BODYPART_ICON_ROBOTIC;
    }
    if (this.owner) {
      this.owner.updateHealth();
      this.owner.updateIcon();
    }
  }

  /** is_organic_limb() */
  isOrganicLimb() {
    return this.status === BODYPART_ORGANIC;
  }

  /** can_dismember() */
  canDismember(_I?: Item): boolean {
    return this.dismemberable;
  }

  /**
   * update_limb(): take the owner's (or a source mob's) looks. A dropped limb stops following its owner, and a foreign
   * limb keeps the looks it came with.
   */
  updateLimb(droppingLimb = false, source: BodypartOwner | null = null) {
    let C: BodypartOwner | null;
    if (source) {
      C = source;
      if (!this.originalOwner) this.originalOwner = source;
    } else if (this.originalOwner && this.owner !== this.originalOwner) {
      // A foreign limb: the original goes on with no mob to read, and HAS_TRAIT() on nothing ends the proc
      this.noUpdate = true;
      return;
    } else {
      C = this.owner;
      this.noUpdate = false;
    }
    if (!C) return;
    if (C.hasTrait(Trait.Husk) && this.isOrganicLimb()) {
      this.speciesId = "husk";
      this.dmgOverlayType = "";
      this.shouldDrawGender = false;
      this.shouldDrawGreyscale = false;
      this.noUpdate = true;
    }
    if (this.noUpdate) return;
    if (!this.animalOrigin) {
      const H = C as BodypartOwner & { species?: Species; skinTone?: string; gender?: string; features?: Record<string, string>; hasMutation?(id: string): boolean };
      const S = H.species;
      this.shouldDrawGreyscale = false;
      if (S) {
        this.speciesId = S.limbsId;
        this.limbsIcon = S.limbsIcon;
        this.speciesFlagsList = S.speciesTraits;
        if (S.useSkintones) {
          this.skinTone = H.skinTone ?? "";
          this.shouldDrawGreyscale = true;
        } else this.skinTone = "";
        this.bodyGender = H.gender ?? "";
        this.shouldDrawGender = S.sexes;
        if (S.has(SpeciesTrait.Mutcolors) || S.has(SpeciesTrait.Dyncolors)) {
          this.speciesColor = S.fixedMutColor || (H.features?.mcolor ?? "");
          this.shouldDrawGreyscale = true;
        } else this.speciesColor = "";
        this.mutationColor = !droppingLimb && H.hasMutation?.("/datum/mutation/human/hulk") ? "00aa00" : "";
        this.dmgOverlayType = S.damageOverlayType;
      }
    } else if (this.animalOrigin === "monkey") this.dmgOverlayType = this.animalOrigin;
    if (this.status === BODYPART_ROBOTIC) this.dmgOverlayType = "robotic";
    // When attached, the limb won't follow its owner's appearance changes
    if (droppingLimb) this.noUpdate = true;
  }

  /** update_icon_dropped(): the limb drawn on its own, from its parts, when it isn't on a mob */
  updateIconDropped() {
    this.cutOverlays();
    const standing = this.getLimbIcon(true);
    if (!standing.length) {
      // no overlays found, we default back to initial icon
      this.iconState = String(resolvedVars(this.type).iconState ?? "");
      return;
    }
    for (const I of standing) {
      I.px = this.pxX;
      I.py = this.pxY;
    }
    this.addedOverlays.push(...standing);
    this.updateIcon();
  }

  /** get_limb_icon(): the limb as overlays alone, facing south on its own when dropped */
  getLimbIcon(dropped = false): Overlay[] {
    // to erase the default sprite, we're building the visual aspects of the bodypart through overlays alone
    this.iconState = "";
    const out: Overlay[] = [];
    const imageDir = dropped ? SOUTH : 0;
    if (dropped && this.dmgOverlayType) {
      if (this.brutestate) out.push({ icon: "icons/mob/dam_mob", state: `${this.dmgOverlayType}_${this.bodyZone}_${this.brutestate}0`, layer: overlayLayer(MobLayer.Damage), dir: imageDir });
      if (this.burnstate) out.push({ icon: "icons/mob/dam_mob", state: `${this.dmgOverlayType}_${this.bodyZone}_0${this.burnstate}`, layer: overlayLayer(MobLayer.Damage), dir: imageDir });
    }
    const limb: Overlay = { icon: "", state: "", layer: overlayLayer(MobLayer.Bodyparts), dir: imageDir };
    let aux: Overlay | null = null;
    out.push(limb);
    if (this.animalOrigin) {
      if (this.isOrganicLimb()) {
        limb.icon = "icons/mob/animal_parts";
        limb.state = this.speciesId === "husk" ? `${this.animalOrigin}_husk_${this.bodyZone}` : `${this.animalOrigin}_${this.bodyZone}`;
      } else {
        limb.icon = "icons/mob/augmentation/augments";
        limb.state = `${this.animalOrigin}_${this.bodyZone}`;
      }
      return out;
    }
    // gender of the icon, if applicable
    const iconGender = this.bodyGender === "female" ? "f" : "m";
    if (this.bodyZone !== BODY_ZONE_HEAD && this.bodyZone !== BODY_ZONE_CHEST) this.shouldDrawGender = false;
    if (this.isOrganicLimb()) {
      if (this.shouldDrawGreyscale) {
        limb.icon = this.limbsIcon ?? "icons/mob/human_parts_greyscale";
        if (this.shouldDrawGender) limb.state = `${this.speciesId}_${this.bodyZone}_${iconGender}`;
        else if (this.useDigitigrade) limb.state = `digitigrade_${this.useDigitigrade}_${this.bodyZone}`;
        else limb.state = `${this.speciesId}_${this.bodyZone}`;
      } else {
        limb.icon = "icons/mob/human_parts";
        limb.state = this.shouldDrawGender ? `${this.speciesId}_${this.bodyZone}_${iconGender}` : `${this.speciesId}_${this.bodyZone}`;
      }
      if (this.auxZone) {
        aux = { icon: limb.icon, state: `${this.speciesId}_${this.auxZone}`, layer: overlayLayer(this.auxLayer), dir: imageDir };
        out.push(aux);
      }
    } else {
      limb.icon = String(this.icon).replace(/\.dmi$/, "");
      limb.state = this.shouldDrawGender ? `${this.bodyZone}_${iconGender}` : this.bodyZone;
      if (this.auxZone) out.push({ icon: limb.icon, state: this.auxZone, layer: overlayLayer(this.auxLayer), dir: imageDir });
      return out;
    }
    if (this.shouldDrawGreyscale) {
      const drawColor = this.mutationColor || this.speciesColor || (this.skinTone && skintone2hex(this.skinTone));
      if (drawColor) {
        limb.color = hashed(drawColor);
        if (aux) aux.color = hashed(drawColor);
      }
    }
    return out;
  }

  /** deconstruct() */
  override deconstruct(_disassembled = true) {
    this.dropOrgans();
    this.qdel();
  }

  // ---- dismemberment.dm ----

  /**
   * dismember(): the limb comes off violently, hurting the chest; burns leave ash, anything else throws the limb
   * and sprays blood.
   */
  dismember(damType = "brute"): boolean {
    const C = this.owner;
    if (!C || !this.dismemberable) return false;
    if (C.hasTrait(Trait.Godmode) || C.hasTrait(Trait.NoDismember)) return false;
    const affecting = getBodypart(C, BODY_ZONE_CHEST);
    // The chest takes damage based on the limb's own
    affecting?.receiveDamage(Math.max(15, Math.min(50, (this.bruteDam / 2) * affecting.bodyDamageCoeff)), Math.max(0, Math.min(50, (this.burnDam / 2) * affecting.bodyDamageCoeff)));
    C.visibleMessage(`<span class='danger'><B>${escapeHtml(C.name)}'s ${escapeHtml(this.name)} has been violently dismembered!</B></span>`);
    C.emote("scream");
    world.events.emit("addMoodEvent", C, "dismembered", "/datum/mood_event/dismembered");
    this.dropLimb();
    if (damType === "burn" || damType === "fire") {
      this.burn();
      return true;
    }
    world.events.emit("addMobBlood", this, C);
    if (C.loc?.isTurf()) world.events.emit("addSplatterFloor", C, C.loc, false);
    const direction = pick(CARDINALS);
    const tRange = rand(2, Math.max(Math.floor(this.throwRange / 2), 2));
    let targetTurf = this.getTurf();
    for (let i = 1; i < tRange && targetTurf; i++) {
      const next = targetTurf.getStep(direction);
      if (!next) break;
      targetTurf = next;
      if (next.density) break;
    }
    if (targetTurf) this.throwAt(targetTurf, this.throwRange, this.throwSpeed, null);
    return true;
  }


  /**
   * drop_limb(): the limb leaves its owner. Its hand drops what it holds, the organs in it go with it, and it stops
   * following its owner's looks. `special` is for replacements, which skip the side effects.
   */
  dropLimb(special = false) {
    const C = this.owner;
    if (!C) return;
    const Tsec = C.dropLocation();
    this.updateLimb(true);
    const i = C.bodyparts.indexOf(this);
    if (i >= 0) C.bodyparts.splice(i, 1);
    if (this.heldIndex) {
      const I = C.held[this.heldIndex - 1];
      if (I) dropItemToGround(C, I);
    }
    this.owner = null;
    // If we had an ongoing surgery on that limb, we stop it
    world.events.emit("bodypartDropped", C, this);
    for (const I of [...this.embeddedObjects]) {
      this.embeddedObjects.splice(this.embeddedObjects.indexOf(I), 1);
      I.forceMove(this);
    }
    if (!C.hasEmbeddedObjects()) {
      C.clearAlert("embeddedobject");
      world.events.emit("clearMoodEvent", C, "embedded");
    }
    if (!special) {
      // Some mutations require having specific limbs to be kept
      world.events.emit("limbReqLost", C, this.bodyZone);
      // Internal organs inside the dismembered limb are dropped
      const out = { organs: [] as Item[] };
      world.events.emit("organsInZone", C, this.bodyZone, out);
      for (const O of out.organs) this.receiveOrganFrom(C, O);
    }
    this.updateIconDropped();
    C.updateHud();
    C.updateIcon();
    C.updateMobility();
    // Tsec = null happens when a "dummy human" used for rendering icons on prefs screen gets its limbs replaced
    if (!Tsec) {
      this.qdel();
      return;
    }
    if (this.isPseudopart) {
      // Pseudoparts shouldn't have organs, but just in case
      this.dropOrgans(C);
      this.qdel();
      return;
    }
    this.forceMove(Tsec);
  }

  /** transfer_to_limb(): an organ leaving with this limb */
  receiveOrganFrom(C: BodypartOwner, O: Item) {
    world.events.emit("organTransferToLimb", C, O, this);
    if (O.loc !== this) O.forceMove(this);
  }

  /** replace_limb(): swap out whatever is in this zone for this limb */
  replaceLimb(C: BodypartOwner, special = false) {
    const O = getBodypart(C, this.bodyZone);
    if (O) O.dropLimb(true);
    this.attachLimb(C, special);
  }

  /** attach_limb(): the limb goes on, its organs are put back in, and the owner is redrawn */
  attachLimb(C: BodypartOwner, special = false) {
    this.forceMove(null);
    this.owner = C;
    C.bodyparts.push(this);
    // If we had an ongoing surgery to attach a new limb, we stop it
    if (special) world.events.emit("bodypartAttachedSpecial", C, this);
    // The organs inside go back in
    for (const O of [...this.contents]) if (O.isType("/obj/item/organ")) world.events.emit("organInsertFromLimb", C, O, this);
    this.updateBodypartDamageState();
    C.updateHealth();
    C.updateIcon();
    C.updateMobility();
  }
}

/** /obj/item/bodypart/chest */
export class ChestPart extends Bodypart {
  override type = "/obj/item/bodypart/chest";
  cavityItem: Item | null = null;
  /** can_dismember(): only off someone dead or in full critical condition */
  override canDismember(I?: Item) {
    const O = this.owner as (BodypartOwner & { health: number }) | null;
    if (O && !(O.stat === Stat.Dead || O.stat === Stat.Unconscious)) return false;
    return super.canDismember(I);
  }
  override destroy() {
    this.cavityItem?.qdel();
    this.cavityItem = null;
    super.destroy();
  }
  override dropOrgans(user: Mob | null = null, violentRemoval = false) {
    if (this.cavityItem) {
      this.cavityItem.forceMove(this.getTurf());
      this.cavityItem = null;
    }
    super.dropOrgans(user, violentRemoval);
  }
  /** dismember(): the chest itself doesn't come off; its organs spill out instead */
  override dismember(_damType = "brute"): boolean {
    const C = this.owner;
    if (!C || !this.dismemberable || C.hasTrait(Trait.NoDismember)) return false;
    const T = C.getTurf();
    if (T) world.events.emit("addSplatterFloor", C, T, false);
    C.playSound("sound/misc/splort.ogg", 80, true);
    const out = { organs: [] as Item[] };
    world.events.emit("organsInZone", C, BODY_ZONE_CHEST, out);
    let spilled = out.organs.length > 0;
    for (const O of out.organs) {
      world.events.emit("organRemoveFor", C, O);
      O.forceMove(T);
    }
    if (this.cavityItem) {
      this.cavityItem.forceMove(T);
      this.cavityItem = null;
      spilled = true;
    }
    if (spilled) C.visibleMessage(`<span class='danger'><B>${escapeHtml(C.name)}'s internal organs spill out onto the floor!</B></span>`);
    return true;
  }
  /** drop_limb(): only as a replacement */
  override dropLimb(special = false) {
    if (special) super.dropLimb(special);
  }
}

/** The arms: their drop_limb() also drops handcuffs and gloves */
export class ArmPart extends Bodypart {
  override dropLimb(special = false) {
    const C = this.owner as (BodypartOwner & { handcuffed?: Item | null; slots?: Record<string, Item | null>; unequip?(i: Item, force?: boolean): unknown }) | null;
    super.dropLimb(special);
    if (!C || special) return;
    if (C.handcuffed) {
      const cuffs = C.handcuffed;
      C.handcuffed = null;
      world.events.emit("clearMoodEvent", C, "handcuffed");
      cuffs.forceMove(this.getTurf());
    }
    const gloves = C.slots?.gloves;
    if (gloves) {
      C.unequip?.(gloves, true);
      gloves.forceMove(C.getTurf());
    }
    C.updateIcon();
  }
}
export class LeftArm extends ArmPart {
  override type = "/obj/item/bodypart/l_arm";
}
export class RightArm extends ArmPart {
  override type = "/obj/item/bodypart/r_arm";
}

/** The legs: their drop_limb() also drops legcuffs and shoes */
export class LegPart extends Bodypart {
  override dropLimb(special = false) {
    const C = this.owner as (BodypartOwner & { legcuffed?: Item | null; slots?: Record<string, Item | null>; unequip?(i: Item, force?: boolean): unknown }) | null;
    if (C && !special) {
      if (C.legcuffed) {
        const cuffs = C.legcuffed;
        C.legcuffed = null;
        cuffs.forceMove(C.getTurf());
      }
      const shoes = C.slots?.shoes;
      if (shoes) {
        C.unequip?.(shoes, true);
        shoes.forceMove(C.getTurf());
      }
    }
    super.dropLimb(special);
  }
}
export class LeftLeg extends LegPart {
  override type = "/obj/item/bodypart/l_leg";
}
export class RightLeg extends LegPart {
  override type = "/obj/item/bodypart/r_leg";
}

/**
 * /obj/item/bodypart/head (head.dm). A dropped head carries the brain (and the person in it), the eyes, ears and
 * tongue, the hair and the owner's name.
 */
export class HeadPart extends Bodypart {
  override type = "/obj/item/bodypart/head";
  /** The current occupant */
  brainmob: (Mob & { container?: unknown; health?: number; suiciding?: boolean }) | null = null;
  /** The brain organ */
  brain: (Item & { brainmob: Mob | null; suicided?: boolean; brainDeath?: boolean; decoyOverride?: boolean; maxHealth: number; setDamage(d: number): void }) | null = null;
  eyes: (Item & { eyeIconState?: string; eyeColor?: string }) | null = null;
  ears: Item | null = null;
  tongue: Item | null = null;
  // Limb appearance info
  /** Replacement name */
  realName = "";
  hairColor = "000";
  hairStyle = "Bald";
  hairAlpha = 255;
  facialHairColor = "000";
  facialHairStyle = "Shaved";
  lipStyle: string | null = null;
  lipColor = "white";

  override destroy() {
    // order is sensitive, see the warning in handle_atom_del()
    this.brainmob?.qdel();
    this.brainmob = null;
    this.brain?.qdel();
    this.brain = null;
    this.eyes?.qdel();
    this.eyes = null;
    this.ears?.qdel();
    this.ears = null;
    this.tongue?.qdel();
    this.tongue = null;
    super.destroy();
  }

  /** handle_atom_del() */
  override handleAtomDel(A: Atom) {
    if (A === this.brain) {
      this.brain = null;
      this.updateIconDropped();
      // this shouldn't happen without badminnery
      if (this.brainmob && !this.brainmob.destroyed) {
        const where = this.getTurf();
        const m = `Brainmob: (${this.brainmob.userkey ?? this.brainmob.name}) was left stranded in ${this.name} at (${where?.x},${where?.y},${where?.z}) without a brain!`;
        messageAdmins(m);
        log(LogCategory.Game, m);
      }
    }
    if (A === this.brainmob) this.brainmob = null;
    if (A === this.eyes) {
      this.eyes = null;
      this.updateIconDropped();
    }
    if (A === this.ears) this.ears = null;
    if (A === this.tongue) this.tongue = null;
    super.handleAtomDel(A);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.status !== BODYPART_ORGANIC) return l;
    const rn = escapeHtml(this.realName);
    if (!this.brain) l.push(`<span class='info'>The brain has been removed from ${escapeHtml(this.name)}.</span>`);
    else if (this.brain.suicided || this.brainmob?.suiciding) l.push(`<span class='info'>There's a pretty dumb expression on ${rn}'s face; they must have really hated life. There is no hope of recovery.</span>`);
    else if (this.brain.brainDeath || (this.brainmob?.health ?? Infinity) <= HEALTH_THRESHOLD_DEAD) l.push("<span class='info'>It seems to be leaking some kind of... clear fluid? The brain inside must be in pretty bad shape... There is no coming back from that.</span>");
    else if (this.brainmob) {
      if (ghostOf(this.brainmob, true)) l.push("<span class='info'>Its muscles are still twitching slightly... It still seems to have a bit of life left to it.</span>");
      else l.push("<span class='info'>It seems seems particularly lifeless. Perhaps there'll be a chance for them later.</span>");
    } else if (this.brain.decoyOverride) l.push("<span class='info'>It seems particularly lifeless. Perhaps there'll be a chance for them later.</span>");
    else l.push("<span class='info'>It seems completely devoid of life.</span>");
    if (!this.eyes) l.push(`<span class='info'>${rn}'s eyes appear to have been removed.</span>`);
    if (!this.ears) l.push(`<span class='info'>${rn}'s ears appear to have been removed.</span>`);
    if (!this.tongue) l.push(`<span class='info'>${rn}'s tongue appears to have been removed.</span>`);
    return l;
  }

  /** can_dismember(): only off someone dead or in full critical condition */
  override canDismember(I?: Item) {
    const O = this.owner as (BodypartOwner & { inFullCritical(): boolean }) | null;
    if (O && !(O.stat === Stat.Dead || O.inFullCritical())) return false;
    return super.canDismember(I);
  }

  /** drop_organs(): the brain comes out with the person in it, and ghetto surgery can damage it */
  override dropOrgans(user: Mob | null = null, violentRemoval = false) {
    const T = this.getTurf();
    if (this.status !== BODYPART_ROBOTIC) T?.playSound("sound/misc/splort.ogg", 50, true, -1);
    for (const I of [...this.contents]) {
      if (!(I instanceof Item)) continue;
      if (I === this.brain) {
        const brain = this.brain;
        if (user) user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} saws ${escapeHtml(this.name)} open and pulls out a brain!</span>`, `<span class='notice'>You saw ${escapeHtml(this.name)} open and pull out a brain.</span>`);
        if (this.brainmob) {
          this.brainmob.container = null;
          this.brainmob.forceMove(brain);
          brain.brainmob = this.brainmob;
          this.brainmob = null;
        }
        // ghetto surgery can damage the brain
        if (violentRemoval && prob(rand(80, 100))) {
          user?.toChat(`<span class='warning'>${escapeHtml(brain.name)} was damaged in the process!</span>`);
          brain.setDamage(brain.maxHealth);
        }
        brain.forceMove(T);
        this.brain = null;
        this.updateIconDropped();
      } else I.forceMove(T);
    }
    this.eyes = null;
    this.ears = null;
    this.tongue = null;
  }

  /** update_limb(): the head also takes its owner's name, hair, beard and lipstick as the species shows them */
  override updateLimb(droppingLimb = false, source: BodypartOwner | null = null) {
    const C = (source ?? this.owner) as (BodypartOwner & { hairStyle?: string; hairColor?: string; facialHairStyle?: string; facialHairColor?: string; lipStyle?: string | null; lipColor?: string | null; features?: Record<string, string>; species?: Species }) | null;
    if (!C) return;
    this.realName = C.realName;
    if (C.hasTrait(Trait.Husk)) {
      this.realName = "Unknown";
      this.hairStyle = "Bald";
      this.facialHairStyle = "Shaved";
      this.lipStyle = null;
    } else if (!this.animalOrigin) {
      const S = C.species;
      // H.dna.species on a carbon with no DNA (the plain alien a xeno gibspawner makes) runtimes, ending update_limb here
      if (!S) return;
      const traits = S.speciesTraits;
      const speciesHairColor = S.hairColor ?? "";
      const speciesHairAlpha = S.hairAlpha;
      // Facial hair
      if (C.facialHairStyle && traits.includes(SpeciesTrait.Facehair)) {
        this.facialHairStyle = C.facialHairStyle;
        if (speciesHairColor) this.facialHairColor = speciesHairColor === "mutcolor" ? (C.features?.mcolor ?? "") : speciesHairColor;
        else this.facialHairColor = C.facialHairColor ?? "";
        this.hairAlpha = speciesHairAlpha;
      } else {
        this.facialHairStyle = "Shaved";
        this.facialHairColor = "000";
        this.hairAlpha = 255;
      }
      // Hair
      if (C.hairStyle && traits.includes(SpeciesTrait.Hair)) {
        this.hairStyle = C.hairStyle;
        if (speciesHairColor) this.hairColor = speciesHairColor === "mutcolor" ? (C.features?.mcolor ?? "") : speciesHairColor;
        else this.hairColor = C.hairColor ?? "";
        this.hairAlpha = speciesHairAlpha;
      } else {
        this.hairStyle = "Bald";
        this.hairColor = "000";
        this.hairAlpha = 255;
      }
      // lipstick
      if (C.lipStyle && traits.includes(SpeciesTrait.Lips)) {
        this.lipStyle = C.lipStyle;
        this.lipColor = C.lipColor ?? "white";
      } else {
        this.lipStyle = null;
        this.lipColor = "white";
      }
    }
    super.updateLimb(droppingLimb, source);
  }

  /** update_icon_dropped(): the head keeps what it's drawn with until get_limb_icon() cuts it */
  override updateIconDropped() {
    const standing = this.getLimbIcon(true);
    if (!standing.length) {
      // no overlays found, we default back to initial icon
      this.iconState = String(resolvedVars(this.type).iconState ?? "");
      return;
    }
    for (const I of standing) {
      I.px = this.pxX;
      I.py = this.pxY;
    }
    this.addedOverlays.push(...standing);
    this.updateIcon();
  }

  /** get_limb_icon(): a dropped head also shows its beard, hair (or the hole where the brain was), lipstick and eyes */
  override getLimbIcon(dropped = false): Overlay[] {
    this.addedOverlays = [];
    const out = super.getLimbIcon(dropped);
    // certain overlays only appear when the limb is being detached from its owner
    if (!dropped) return out;
    // having a robotic head hides certain features
    if (this.status !== BODYPART_ROBOTIC) {
      // facial hair
      if (this.facialHairStyle) {
        const S = spriteAccessory("facial_hair", this.facialHairStyle);
        if (S) out.push({ icon: S.icon, state: S.iconState, layer: overlayLayer(MobLayer.Hair), dir: SOUTH, color: hashed(this.facialHairColor), alpha: this.hairAlpha });
      }
      // Applies the debrained overlay if there is no brain
      if (!this.brain) {
        const debrain: Overlay = { icon: "", state: "", layer: overlayLayer(MobLayer.Hair), dir: SOUTH };
        if (this.animalOrigin === ALIEN_BODYPART) {
          debrain.icon = "icons/mob/animal_parts";
          debrain.state = "debrained_alien";
        } else if (this.animalOrigin === LARVA_BODYPART) {
          debrain.icon = "icons/mob/animal_parts";
          debrain.state = "debrained_larva";
        } else if (!this.speciesFlagsList.includes(SpeciesTrait.Noblood)) {
          debrain.icon = "icons/mob/human_face";
          debrain.state = "debrained";
        }
        out.push(debrain);
      } else {
        const S2 = spriteAccessory("hair", this.hairStyle);
        if (S2) out.push({ icon: S2.icon, state: S2.iconState, layer: overlayLayer(MobLayer.Hair), dir: SOUTH, color: hashed(this.hairColor), alpha: this.hairAlpha });
      }
    }
    // lipstick
    if (this.lipStyle) out.push({ icon: "icons/mob/human_face", state: `lips_${this.lipStyle}`, layer: overlayLayer(MobLayer.Body), dir: SOUTH, color: this.lipColor });
    // eyes
    const eyesOverlay: Overlay = { icon: "icons/mob/human_face", state: "eyes_missing", layer: overlayLayer(MobLayer.Body), dir: SOUTH };
    out.push(eyesOverlay);
    if (this.eyes) {
      eyesOverlay.state = this.eyes.eyeIconState ?? "eyes";
      if (this.eyes.eyeColor) eyesOverlay.color = hashed(this.eyes.eyeColor);
    }
    return out;
  }

  /** drop_limb(): worn things on the head come off, and the head is named for its owner */
  override dropLimb(special = false) {
    const C = this.owner as (BodypartOwner & { slots?: Record<string, Item | null>; getOrganSlot?(slot: string): Item | null }) | null;
    if (!C) return;
    if (!special) {
      // Drop all worn head items
      for (const slot of ["glasses", "ears", "wear_mask", "head"]) {
        const I = C.slots?.[slot];
        if (I) dropItemToGround(C, I);
      }
    }
    (C as BodypartOwner & { washCream?(): void }).washCream?.(); // clean creampie overlay
    // Handle dental implants
    const M = C as unknown as Mob;
    for (const AP of [...M.actions].filter((a) => a.id.startsWith("pill_"))) {
      M.removeAction(AP.id);
      const pill = M.contents.find((c) => `pill_${c.id}` === AP.id);
      if (pill) pill.forceMove(this);
    }
    // Make sure de-zombification happens before organ removal instead of during it
    const ooze = C.getOrganSlot?.("zombie_infection");
    if (ooze) this.receiveOrganFrom(C, ooze);
    this.name = `${C.realName}'s head`;
    super.dropLimb(special);
  }

  /** replace_limb(): a head never replaces another unless forced */
  override replaceLimb(C: BodypartOwner, special = false) {
    const O = getBodypart(C, this.bodyZone);
    if (O) {
      if (!special) return;
      O.dropLimb(true);
    }
    this.attachLimb(C, special);
  }

  /** attach_limb(): the brain goes back in with the person, and the body takes the head's hair and name */
  override attachLimb(C: BodypartOwner, special = false) {
    // Transfer some head appearance vars over
    if (this.brain) {
      const brain = this.brain;
      if (this.brainmob) {
        // Reset brainmob head var
        this.brainmob.container = null;
        // Throw mob into brain
        this.brainmob.forceMove(brain);
        brain.brainmob = this.brainmob;
        this.brainmob = null;
      }
      // Now insert the brain proper
      world.events.emit("organInsertFromLimb", C, brain, this);
      this.brain = null;
    }
    this.tongue = null;
    this.ears = null;
    this.eyes = null;
    const H = C as BodypartOwner & { hairColor?: string; hairStyle?: string; facialHairColor?: string; facialHairStyle?: string; lipStyle?: string | null; lipColor?: string | null; isType(p: string): boolean };
    if (H.isType("/mob/living/carbon/human")) {
      H.hairColor = this.hairColor;
      H.hairStyle = this.hairStyle;
      H.facialHairColor = this.facialHairColor;
      H.facialHairStyle = this.facialHairStyle;
      H.lipStyle = this.lipStyle;
      H.lipColor = this.lipColor;
    }
    if (this.realName) C.realName = this.realName;
    this.realName = "";
    this.name = String(resolvedVars(this.type).name ?? "head");
    super.attachLimb(C, special);
  }
}

// ---- robot_bodyparts.dm ----

/** /obj/item/bodypart/chest/robot: room for a power cell, and it needs wiring */
export class RobotChest extends ChestPart {
  override type = "/obj/item/bodypart/chest/robot";
  wired = false;
  cell: Item | null = null;
  override handleAtomDel(A: Atom) {
    if (A === this.cell) this.cell = null;
    super.handleAtomDel(A);
  }
  override destroy() {
    this.cell?.qdel();
    this.cell = null;
    super.destroy();
  }
  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    if (W.isType("/obj/item/stock_parts/cell")) {
      if (this.cell) user.toChat("<span class='warning'>You have already inserted a cell!</span>");
      else if (user.transferItemTo(W, this)) {
        this.cell = W;
        user.toChat("<span class='notice'>You insert the cell.</span>");
      }
      return true;
    }
    if (W.isType("/obj/item/stack/cable_coil")) {
      if (this.wired) return user.toChat("<span class='warning'>You have already inserted wire!</span>"), true;
      if ((W as Item & { use(n: number): boolean }).use(1)) {
        this.wired = true;
        user.toChat("<span class='notice'>You insert the wire.</span>");
      } else user.toChat("<span class='warning'>You need one length of coil to wire it!</span>");
      return true;
    }
    return super.attackBy(W, user);
  }
  override wirecutterAct(user: Mob, I: Item) {
    if (!this.wired) return false;
    I.playToolSound(this);
    user.toChat(`<span class='notice'>You cut the wires out of ${escapeHtml(this.name)}.</span>`);
    world.spawn("/obj/item/stack/cable_coil", this.getTurf(), { amount: 1 });
    this.wired = false;
    return true;
  }
  override screwdriverAct(user: Mob, I: Item) {
    if (!this.cell) {
      user.toChat(`<span class='warning'>There's no power cell installed in ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    I.playToolSound(this);
    user.toChat(`<span class='notice'>Remove ${escapeHtml(this.cell.name)} from ${escapeHtml(this.name)}.</span>`);
    this.cell.forceMove(this.getTurf());
    this.cell = null;
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.cell ? `It has a ${escapeHtml(this.cell.name)} inserted.\n<span class='info'>You can use a <b>screwdriver</b> to remove ${escapeHtml(this.cell.name)}.</span>` : "<span class='info'>It has an empty port for a <b>power cell</b>.</span>");
    l.push(this.wired ? `Its all wired up${this.cell ? " and ready for usage" : ""}.\n<span class='info'>You can use <b>wirecutters</b> to remove the wiring.</span>` : "<span class='info'>It has a couple spots that still need to be <b>wired</b>.</span>");
    return l;
  }
  override dropOrgans(user: Mob | null = null, violentRemoval = false) {
    if (this.wired) {
      world.spawn("/obj/item/stack/cable_coil", this.getTurf(), { amount: 1 });
      this.wired = false;
    }
    if (this.cell) {
      this.cell.forceMove(this.getTurf());
      this.cell = null;
    }
    super.dropOrgans(user, violentRemoval);
  }
}

/** /obj/item/bodypart/head/robot: two flashes for eyes */
export class RobotHead extends HeadPart {
  override type = "/obj/item/bodypart/head/robot";
  flash1: Item | null = null;
  flash2: Item | null = null;
  override handleAtomDel(A: Atom) {
    if (A === this.flash1) this.flash1 = null;
    if (A === this.flash2) this.flash2 = null;
    super.handleAtomDel(A);
  }
  override destroy() {
    this.flash1?.qdel();
    this.flash2?.qdel();
    this.flash1 = this.flash2 = null;
    super.destroy();
  }
  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    if (W.isType("/obj/item/assembly/flash/handheld")) {
      const F = W as Item & { burntOut?: boolean };
      if (this.flash1 && this.flash2) user.toChat(`<span class='warning'>You have already inserted the eyes!</span>`);
      else if (F.burntOut) user.toChat("<span class='warning'>You can't use a broken flash!</span>");
      else if (user.transferItemTo(F, this)) {
        if (this.flash1) this.flash2 = F;
        else this.flash1 = F;
        user.toChat(`<span class='notice'>You insert the flash into the eye socket.</span>`);
      }
      return true;
    }
    return super.attackBy(W, user);
  }
  override crowbarAct(user: Mob, I: Item) {
    if (!this.flash1 && !this.flash2) {
      user.toChat(`<span class='warning'>There is no flash to remove from ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    I.playToolSound(this);
    user.toChat(`<span class='notice'>You remove the flash from ${escapeHtml(this.name)}.</span>`);
    for (const F of [this.flash1, this.flash2]) F?.forceMove(this.getTurf());
    this.flash1 = this.flash2 = null;
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.flash1 && !this.flash2) l.push("<span class='info'>It has two empty eye sockets for <b>flashes</b>.</span>");
    else {
      const single = !this.flash1 || !this.flash2;
      l.push(single ? "One of its eye sockets is currently occupied by a flash.\n<span class='info'>It has an empty eye socket for another <b>flash</b>.</span>" : "It has two eye sockets occupied by flashes.");
      l.push(`<span class='notice'>You can remove the seated flash${single ? "" : "es"} with a <b>crowbar</b>.</span>`);
    }
    return l;
  }
  override dropOrgans(user: Mob | null = null, violentRemoval = false) {
    for (const F of [this.flash1, this.flash2]) F?.forceMove(this.getTurf());
    this.flash1 = this.flash2 = null;
    super.dropOrgans(user, violentRemoval);
  }
}

// ---- helpers.dm and the carbon side ----

/** get_bodypart(): the limb in a zone, if the mob has one */
export function getBodypart(C: { bodyparts?: Bodypart[] }, zone: string): Bodypart | null {
  zone = checkZone(zone);
  return C.bodyparts?.find((B) => B.bodyZone === zone) ?? null;
}

/**
 * newBodyPart(): a fresh limb for a zone, used by the augment code; monkeys get monkey limbs, larvae only a head and
 * chest, and alien humanoids alien limbs
 */
export function newBodyPart(C: BodypartOwner & { isType(p: string): boolean }, zone: string, robotic = false, fixedIcon = false): Bodypart | null {
  let suffix = "";
  if (C.isType("/mob/living/carbon/monkey")) suffix = "/monkey";
  else if (C.isType("/mob/living/carbon/alien/larva")) {
    if (zone !== BODY_ZONE_HEAD && zone !== BODY_ZONE_CHEST) return null;
    suffix = "/larva";
  } else if (C.isType("/mob/living/carbon/alien/humanoid")) suffix = "/alien";
  if (!(BODY_ZONES as readonly string[]).includes(zone)) return null;
  const L = world.spawn<Bodypart>(`/obj/item/bodypart/${zone}${suffix}`, null);
  L.updateLimb(fixedIcon, C);
  if (robotic) L.changeBodypartStatus(BODYPART_ROBOTIC);
  return L;
}

/** has_hand_for_held_index(): the hand's bodypart, if it's there and works */
export function hasHandForHeldIndex(C: BodypartOwner, i: number): Bodypart | null {
  if (!i) return null;
  const L = C.bodyparts.find((B) => B.heldIndex === i);
  return L && !L.disabled ? L : null;
}
/** has_left_hand(): any odd-numbered hand (a larva always has one) */
export function hasLeftHand(C: BodypartOwner & { isType(p: string): boolean }, checkDisabled = true): boolean {
  if (C.isType("/mob/living/carbon/alien/larva")) return true;
  return C.bodyparts.some((L) => L.heldIndex && L.heldIndex % 2 && (!checkDisabled || !L.disabled));
}
/** has_right_hand(): any even-numbered hand */
export function hasRightHand(C: BodypartOwner & { isType(p: string): boolean }, checkDisabled = true): boolean {
  if (C.isType("/mob/living/carbon/alien/larva")) return true;
  return C.bodyparts.some((L) => L.heldIndex && !(L.heldIndex % 2) && (!checkDisabled || !L.disabled));
}
/** get_disabled_limbs(): the zones (a larva's head and chest only) whose limb is there but disabled */
export function getDisabledLimbs(C: BodypartOwner & { isType(p: string): boolean }): string[] {
  const full = C.isType("/mob/living/carbon/alien/larva") ? [BODY_ZONE_HEAD, BODY_ZONE_CHEST] : [BODY_ZONE_HEAD, BODY_ZONE_CHEST, BODY_ZONE_R_ARM, BODY_ZONE_L_ARM, BODY_ZONE_R_LEG, BODY_ZONE_L_LEG];
  return full.filter((zone) => !!getBodypart(C, zone)?.disabled);
}

/** Digitigrade_Leg_Swap(): plain legs for digitigrade ones (or back); the uniform is adjusted and shoes come off */
export function digitigradeLegSwap(C: BodypartOwner & { isType(p: string): boolean; slots?: Record<string, Item | null> }, swapBack: boolean) {
  let bodyPlanChanged = false;
  for (const O of [...C.bodyparts]) {
    let N: Bodypart | null = null;
    if ((!O.useDigitigrade && !swapBack) || (O.useDigitigrade && swapBack)) {
      if (O.bodyZone === BODY_ZONE_L_LEG) N = world.spawn<Bodypart>(swapBack ? "/obj/item/bodypart/l_leg" : "/obj/item/bodypart/l_leg/digitigrade", null);
      else if (O.bodyZone === BODY_ZONE_R_LEG) N = world.spawn<Bodypart>(swapBack ? "/obj/item/bodypart/r_leg" : "/obj/item/bodypart/r_leg/digitigrade", null);
    }
    if (!N) continue;
    bodyPlanChanged = true;
    O.dropLimb(true);
    O.qdel();
    N.attachLimb(C);
  }
  if (bodyPlanChanged && C.isType("/mob/living/carbon/human")) {
    const U = C.slots?.w_uniform as (Item & { mutantraceVariation?: boolean; adjusted?: number }) | null | undefined;
    if (U?.mutantraceVariation) {
      U.adjusted = swapBack ? NORMAL_STYLE : DIGITIGRADE_STYLE;
      C.updateIcon();
    }
    const shoes = C.slots?.shoes;
    if (shoes && !swapBack) dropItemToGround(C, shoes);
  }
}

/** create_bodyparts(): a new carbon's limbs, from its type's bodypart list */
export function createBodyparts(C: BodypartOwner, paths: readonly string[]) {
  for (const path of paths) {
    const O = world.spawn<Bodypart>(path, null);
    O.owner = C;
    C.bodyparts.push(O);
  }
  for (const B of C.bodyparts) B.updateLimb(false, C);
}

/** get_damaged_bodyparts() */
export function getDamagedBodyparts(C: BodypartOwner, brute = false, burn = false, stamina = false, status: number | null = null): Bodypart[] {
  return C.bodyparts.filter((BP) => (!status || BP.status === status) && ((brute && BP.bruteDam) || (burn && BP.burnDam) || (stamina && BP.staminaDam)));
}
/** get_damageable_bodyparts() */
export function getDamageableBodyparts(C: BodypartOwner, status: number | null = null): Bodypart[] {
  return C.bodyparts.filter((BP) => (!status || BP.status === status) && BP.bruteDam + BP.burnDam < BP.maxDamage);
}

/** heal_bodypart_damage(): one random damaged limb */
export function healBodypartDamage(C: BodypartOwner, brute = 0, burn = 0, stamina = 0, updatingHealth = true, requiredStatus: number | null = null) {
  const parts = getDamagedBodyparts(C, !!brute, !!burn, !!stamina, requiredStatus);
  if (!parts.length) return;
  if (pick(parts).healDamage(brute, burn, stamina, requiredStatus, updatingHealth)) C.updateIcon();
}

/** take_bodypart_damage(): one random limb that can still take it */
export function takeBodypartDamage(C: BodypartOwner, brute = 0, burn = 0, stamina = 0, _updatingHealth = true, requiredStatus: number | null = null, checkArmor = false) {
  const parts = getDamageableBodyparts(C, requiredStatus);
  if (!parts.length) return;
  const picked = pick(parts);
  const blocked = checkArmor ? C.runArmorCheck(picked.bodyZone, brute ? "melee" : burn ? "fire" : stamina ? "bullet" : "") : 0;
  if (picked.receiveDamage(brute, burn, stamina, blocked)) C.updateIcon();
}

/** heal_overall_damage(): healing spread over the damaged limbs */
export function healOverallDamage(C: BodypartOwner, brute = 0, burn = 0, stamina = 0, requiredStatus: number | null = null, updatingHealth = true) {
  const parts = getDamagedBodyparts(C, !!brute, !!burn, !!stamina, requiredStatus);
  let update = false;
  while (parts.length && (brute > 0 || burn > 0 || stamina > 0)) {
    const picked = pick(parts);
    const bruteWas = picked.bruteDam, burnWas = picked.burnDam, staminaWas = picked.staminaDam;
    update = picked.healDamage(brute, burn, stamina, requiredStatus, false) || update;
    brute = roundP(brute - (bruteWas - picked.bruteDam));
    burn = roundP(burn - (burnWas - picked.burnDam));
    stamina = roundP(stamina - (staminaWas - picked.staminaDam));
    parts.splice(parts.indexOf(picked), 1);
  }
  if (updatingHealth) {
    C.updateHealth();
    C.updateStamina();
  }
  if (update) C.updateIcon();
}

/** take_overall_damage(): damage spread over the limbs that can still take it */
export function takeOverallDamage(C: BodypartOwner, brute = 0, burn = 0, stamina = 0, updatingHealth = true, requiredStatus: number | null = null) {
  if (C.hasTrait(Trait.Godmode)) return;
  const parts = getDamageableBodyparts(C, requiredStatus);
  let update = false;
  while (parts.length && (brute > 0 || burn > 0 || stamina > 0)) {
    const picked = pick(parts);
    const brutePerPart = roundP(brute / parts.length);
    const burnPerPart = roundP(burn / parts.length);
    const staminaPerPart = roundP(stamina / parts.length);
    const bruteWas = picked.bruteDam, burnWas = picked.burnDam, staminaWas = picked.staminaDam;
    update = picked.receiveDamage(brutePerPart, burnPerPart, staminaPerPart, 0, false, requiredStatus) || update;
    brute = roundP(brute - (picked.bruteDam - bruteWas));
    burn = roundP(burn - (picked.burnDam - burnWas));
    stamina = roundP(stamina - (picked.staminaDam - staminaWas));
    parts.splice(parts.indexOf(picked), 1);
  }
  if (updatingHealth) C.updateHealth();
  if (update) C.updateIcon();
  C.updateStamina();
}

/** get_missing_limbs(): the body zones with no limb in them */
export function getMissingLimbs(C: { bodyparts?: Bodypart[] }): string[] {
  return [BODY_ZONE_HEAD, BODY_ZONE_CHEST, BODY_ZONE_L_ARM, BODY_ZONE_R_ARM, BODY_ZONE_L_LEG, BODY_ZONE_R_LEG].filter((z) => !getBodypart(C, z));
}

/** regenerate_limb(): a fresh limb in an empty zone; returns whether one was made */
export function regenerateLimb(C: BodypartOwner & { isType(p: string): boolean }, zone: string, noheal = false): boolean {
  if (getBodypart(C, zone)) return false;
  const L = newBodyPart(C, zone, false, false);
  if (!L) return false;
  if (!noheal) {
    L.bruteDam = L.burnDam = 0;
    L.brutestate = L.burnstate = 0;
  }
  L.attachLimb(C, true);
  return true;
}
/** regenerate_limbs() */
export function regenerateLimbs(C: BodypartOwner & { isType(p: string): boolean }, noheal = false, excluded: string[] = []): number {
  let n = 0;
  for (const Z of [BODY_ZONE_HEAD, BODY_ZONE_CHEST, BODY_ZONE_R_ARM, BODY_ZONE_L_ARM, BODY_ZONE_R_LEG, BODY_ZONE_L_LEG]) {
    if (excluded.includes(Z)) continue;
    if (regenerateLimb(C, Z, noheal)) n++;
  }
  return n;
}

/** The damage overlays for a carbon's limbs (update_damage_overlays) */
export function damageOverlays(C: BodypartOwner): { icon: string; state: string; layer: number }[] {
  const o: { icon: string; state: string; layer: number }[] = [];
  for (const BP of C.bodyparts) {
    if (!BP.dmgOverlayType) continue;
    if (BP.brutestate) o.push({ icon: "icons/mob/dam_mob", state: `${BP.dmgOverlayType}_${BP.bodyZone}_${BP.brutestate}0`, layer: overlayLayer(MobLayer.Damage) });
    if (BP.burnstate) o.push({ icon: "icons/mob/dam_mob", state: `${BP.dmgOverlayType}_${BP.bodyZone}_0${BP.burnstate}`, layer: overlayLayer(MobLayer.Damage) });
  }
  return o;
}

registerType("/obj/item/bodypart", Bodypart);
registerType("/obj/item/bodypart/chest", ChestPart);
registerType("/obj/item/bodypart/l_arm", LeftArm);
registerType("/obj/item/bodypart/r_arm", RightArm);
registerType("/obj/item/bodypart/l_leg", LeftLeg);
registerType("/obj/item/bodypart/r_leg", RightLeg);
registerType("/obj/item/bodypart/head", HeadPart);
registerType("/obj/item/bodypart/chest/robot", RobotChest);
registerType("/obj/item/bodypart/head/robot", RobotHead);
