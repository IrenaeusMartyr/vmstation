// /datum/species (modules/mob/living/carbon/human/species.dm): what a human is made of. Each mob has its own species
// datum, made from a /datum/species type whose vars come from the typetree; the procs are below, and the species types
// override them in classes of their own, registered by type
import { NOT_FLYING } from "./living";
import { COMBAT_MESSAGE_RANGE } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Human, SlotName } from "./human";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Living, DamageKind } from "./living";
import type { Projectile } from "../combat/weapons";
import type { Reagent } from "../reagents/reagent";
import type { GasMixture } from "../atmos/gas";
import { Stat, Intent } from "../../engine/mob";
import { escapeHtml as e, ON_BORDER_1 } from "../../engine/atom";
import { BodyCover, FlagsInv, SLOT_BACK, SLOT_BELT, SLOT_EARS, SLOT_EYES, SLOT_FEET, SLOT_GLOVES, SLOT_HEAD, SLOT_ICLOTHING, SLOT_ID, SLOT_MASK, SLOT_NECK, SLOT_OCLOTHING, SLOT_POCKET, SLOT_DENYPOCKET, WEIGHT_CLASS_SMALL, WEIGHT_CLASS_BULKY } from "../../engine/item";
import { NODROP } from "../../engine/mob";
import { MovementType } from "../../engine/movable";
import { world } from "../../engine/world";
import { subtypesOf, resolvedVars, typeExists, parentOf } from "../../engine/typetree";
import { hasIconState } from "../../engine/iconpaths";
import { Trait, SPECIES_TRAIT } from "../../engine/traits";
import { CARDINALS, dirTo, turnAround } from "@vmstation/shared";
import { log, LogCategory } from "../../log";
import { settings } from "../../config";
import { pick, prob, pTheir, rand } from "../util";
import { namesFile } from "../strings";
import { getLumcount } from "../lighting";
import { spriteAccessory, ColorSrc } from "./appearance_data";
import { MobLayer, overlayLayer } from "./mob_layers";
import { SpeciesTrait, MOVESPEED_ID_SPECIES, BulletAct, BODYTEMP_NORMAL, NUTRITION_LEVEL_FAT, NUTRITION_LEVEL_FULL, NUTRITION_LEVEL_ALMOST_FULL, NUTRITION_LEVEL_FED, NUTRITION_LEVEL_HUNGRY, NUTRITION_LEVEL_STARVING } from "./species_defines";
import { BODYPART_ORGANIC, BODYPART_ROBOTIC, FULL_DIGITIGRADE, SQUISHED_DIGITIGRADE, checkZone, ranZone, healOverallDamage, takeOverallDamage, healBodypartDamage, digitigradeLegSwap, type Bodypart } from "./bodyparts";
import { randomBloodType, randomUniqueName, randomUniqueLizardName, lizardName, randomUniquePlasmamanName, plasmamanName, randomUniqueSquidName, squidName } from "./names";
export { NUTRITION_LEVEL_FAT, NUTRITION_LEVEL_FULL, NUTRITION_LEVEL_ALMOST_FULL, NUTRITION_LEVEL_FED, NUTRITION_LEVEL_HUNGRY, NUTRITION_LEVEL_STARVING } from "./species_defines";

// ---- defines ----
/** DWARFISM: the inert mutation species have unless they say otherwise */
const DWARFISM = "/datum/mutation/human/dwarfism";
/** HUNGER_FACTOR: nutrition lost each tick */
export const HUNGER_FACTOR = 0.1;
/** MAX_SATIETY */
const MAX_SATIETY = 600;
/** SANITY_DISTURBED */
const SANITY_DISTURBED = 50;
/** BLOOD_VOLUME_MAXIMUM */
const BLOOD_VOLUME_MAXIMUM = 2000;
/** REAGENTS_METABOLISM */
const REAGENTS_METABOLISM = 0.4;
// Radiation (__DEFINES/radiation.dm)
const RAD_MOB_KNOCKDOWN = 2000;
const RAD_MOB_KNOCKDOWN_PROB = 1;
const RAD_MOB_KNOCKDOWN_AMOUNT = 3;
const RAD_MOB_VOMIT = 2000;
const RAD_MOB_VOMIT_PROB = 1;
const RAD_MOB_MUTATE = 1250;
const RAD_MOB_HAIRLOSS = 800;
/** genetics quality flags (POSITIVE, NEGATIVE, MINOR_NEGATIVE) */
const POSITIVE = 1;
const NEGATIVE = 2;
const MINOR_NEGATIVE = 4;
// Movement (__DEFINES/atmospherics.dm and the movement defines)
const STANDARD_GRAVITY = 1;
const COLD_SLOWDOWN_FACTOR = 20;
const ETHEREAL_CHARGE_NORMAL = 50;
// Temperature and pressure (__DEFINES/atmospherics.dm)
const BODYTEMP_COLD_DIVISOR = 6;
const BODYTEMP_HEAT_DIVISOR = 15;
const BODYTEMP_COOLING_MAX = -100;
export const BODYTEMP_HEATING_MAX = 30;
export const BODYTEMP_HEAT_DAMAGE_LIMIT = BODYTEMP_NORMAL + 50;
export const BODYTEMP_COLD_DAMAGE_LIMIT = BODYTEMP_NORMAL - 50;
const COLD_DAMAGE_LEVEL_1 = 0.5;
const COLD_DAMAGE_LEVEL_2 = 1.5;
const COLD_DAMAGE_LEVEL_3 = 3;
const HAZARD_HIGH_PRESSURE = 550;
const WARNING_HIGH_PRESSURE = 325;
const WARNING_LOW_PRESSURE = 50;
const HAZARD_LOW_PRESSURE = 20;
const PRESSURE_DAMAGE_COEFFICIENT = 4;
const MAX_HIGH_PRESSURE_DAMAGE = 4;
const LOW_PRESSURE_DAMAGE = 4;
export const FIRE_SUIT_MAX_TEMP_PROTECT = 30000;
export const FIRE_IMMUNITY_MAX_TEMP_PROTECT = 35000;
// Attacks (combat.dm)
const ATTACK_EFFECT_KICK = "kick";
const ATTACK_EFFECT_PUNCH = "punch";
const ATTACK_EFFECT_SLASH = "slash";
const ATTACK_EFFECT_CLAW = "claw";
const ATTACK_EFFECT_SMASH = "smash";
const ATTACK_EFFECT_DISARM = "disarm";
const SHOVE_KNOCKDOWN_SOLID = 30;
const SHOVE_KNOCKDOWN_HUMAN = 30;
const SHOVE_KNOCKDOWN_TABLE = 30;
const SHOVE_KNOCKDOWN_COLLATERAL = 10;
const SHOVE_CHAIN_PARALYZE = 40;
const SHOVE_SLOWDOWN_LENGTH = 30;
const SHOVE_SLOWDOWN_STRENGTH = 0.85;
/** MOVESPEED_ID_SHOVE */
export const MOVESPEED_ID_SHOVE = "SHOVE";
/** GLOB.shove_disarming_types */
const SHOVE_DISARMING_TYPE = "/obj/item/gun";
/** GLOB.hit_appends: what a stun punch knocks out of someone mid-sentence */
export const HIT_APPENDS = ["-OOF", "-ACK", "-UGH", "-HRNK", "-HURGH", "-GLORF"];

/** The slot numbers no_equip lists (SLOT_* in __DEFINES/inventory.dm) */
const SLOT_NAMES: Readonly<Record<number, SlotName>> = {
  1: "back", 2: "wear_mask", 3: "handcuffed", 5: "belt", 6: "wear_id", 7: "ears", 8: "glasses", 9: "gloves", 10: "neck", 11: "head",
  12: "shoes", 13: "wear_suit", 14: "w_uniform", 15: "l_store", 16: "r_store", 17: "s_store", 19: "legcuffed",
};
/** The slots can_equip() knows that aren't worn slots */
export type EquipSlot = SlotName | "hands" | "in_backpack";

/** A typepath out of a var the typetree gives as a path or a { $type } */
const pathOf = (v: unknown): string | null => (typeof v === "string" ? v || null : ((v as { $type?: string } | null)?.$type ?? null));
const pathsOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(pathOf).filter((p): p is string => !!p) : []);
const num = (v: unknown, d: number) => (typeof v === "number" ? v : d);
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
/** The /obj/item/clothing vars species.dm reads off what's worn */
type WornClothing = Item & { dynamicHairSuffix: string; dynamicFhairSuffix: string; clothingFlags: number };

/** Procs of modules that import the mobs, filled in by them */
export const speciesHooks = {
  /** SEND_SIGNAL(COMSIG_ADD_MOOD_EVENT) */
  addMoodEvent: (_m: Mob, _category: string, _type: string) => {},
  /** SEND_SIGNAL(COMSIG_CLEAR_MOOD_EVENT) */
  clearMoodEvent: (_m: Mob, _category: string) => {},
  /** the mood component's sanity, when there is one */
  sanity: (_m: Mob): number | null => null,
  /** easy_randmut() */
  easyRandmut: (_H: Human, _quality: number) => {},
  /** randmuti() */
  randmuti: (_H: Human) => {},
  /** domutcheck() */
  domutcheck: (_H: Human) => {},
  /** on_species_loss(): the inert mutation swapped in the mutation index */
  swapInertMutation: (_H: Human, _from: string, _to: string) => {},
  /** cure() every disease */
  cureDiseases: (_H: Human) => {},
  /** equipOutfit() */
  equipOutfit: (_H: Human, _path: string, _visualsOnly: boolean) => {},
  /** the rev datum's remove_revolutionary() for a blow to the head */
  deconvertRevolutionary: (_H: Human, _user: Mob) => {},
  /** gain_trauma() */
  gainTrauma: (_H: Human, _type: string) => {},
  /** loc.return_air() */
  environment: (_H: Human): GasMixture | null => null,
  /** add_mob_blood() */
  addMobBlood: (_a: Atom, _M: Living) => {},
  /** get_dismemberment_chance() */
  dismembermentChance: (_I: Item, _affecting: Bodypart): number => 0,
  /** get_dismember_sound() */
  dismemberSound: (_I: Item): string => "",
  /** the abductor data HUD */
  abductorHud: (_H: Human, _add: boolean) => {},
};

/** A species type's class */
export type SpeciesClass = new (type: string) => Species;
/** The classes, by /datum/species type */
const CLASSES = new Map<string, SpeciesClass>();
/** Species types the original didn't have, made in this port */
const PORT_TYPES: string[] = [];
/** Give a /datum/species type (and its subtypes without classes of their own) a class */
export function registerSpecies(type: string, cls: SpeciesClass, portOnly = false) {
  CLASSES.set(type, cls);
  if (portOnly && !PORT_TYPES.includes(type)) PORT_TYPES.push(type);
  prototypes = null;
}
/** The class of the nearest type up from this one that has one */
function classOf(type: string): SpeciesClass {
  for (let t: string | null = type; t; t = parentOf(t)) {
    const cls = CLASSES.get(t);
    if (cls) return cls;
    if (t === "/datum/species") break;
  }
  return Species;
}

/** /datum/species */
export class Species {
  /** The /datum/species type */
  readonly type: string;
  /** The type's vars, for the ones a subtype adds */
  protected readonly vars: Readonly<Record<string, unknown>>;
  /** if the game needs to manually check your race to do something not included in a proc here, it will use this */
  id: string;
  /** this is used if you want to use a different species limb sprites */
  limbsId: string;
  /** the fluff name */
  name: string;
  /** if alien colors are disabled, this is the color that will be used by that race */
  defaultColor: string;
  /** whether or not the race has sexual characteristics */
  sexes: boolean;
  /** pixel offsets of the worn items and the face, by OFFSET_* */
  offsetFeatures: Readonly<Record<string, readonly [number, number]>>;
  /** specific hair colours: null uses the mob's, "mutcolor" its mutant colour */
  hairColor: string | null;
  /** the alpha used by the hair */
  hairAlpha: number;
  /** does it use skintones or not */
  useSkintones: boolean;
  /** what it bleeds instead of blood */
  exoticBlood: string;
  /** a non standard bloodtype */
  exoticBloodtype: string;
  /** What the species drops on gibbing */
  meat: string | null;
  skinnedType: string | null;
  likedFood: number;
  dislikedFood: number;
  toxicFood: number;
  /** slots the race can't equip stuff to */
  noEquip: SlotName[];
  /** lets you equip stuff that usually needs jumpsuits without one */
  nojumpsuit: boolean;
  /** affects the speech message */
  sayMod: string;
  /** Default mutant bodyparts for this species */
  defaultFeatures: Record<string, string>;
  /** Visible CURRENT bodyparts that are unique to a species */
  mutantBodyparts: string[];
  /** Internal organs that are unique to this race */
  mutantOrgans: string[];
  /** positive numbers make it move slower, negative numbers make it move faster */
  speedmod: number;
  /** overall defense for the race */
  armor: number;
  brutemod: number;
  burnmod: number;
  coldmod: number;
  heatmod: number;
  stunmod: number;
  /** Type of damage attack does */
  attackType: DamageKind;
  /** lowest possible punch damage. if this is set to 0, punches will always miss */
  punchdamagelow: number;
  punchdamagehigh: number;
  /** damage at which punches from this race will stun */
  punchstunthreshold: number;
  /** base electrocution coefficient */
  siemensCoeff: number;
  /** what kind of damage overlays (if any) appear on our species when wounded */
  damageOverlayType: string;
  /** to use MUTCOLOR with a fixed color that's independent of dna.feature["mcolor"] */
  fixedMutColor: string;
  /** special mutation that can be found in the genepool */
  inertMutation: string;
  deathsound: string | null;
  /** Sounds to override barefeet walking */
  specialStepSounds: string[] | null;
  /** Special sound for grabbing */
  grabSound: string | null;
  /** an outfit important for species life */
  outfitImportantForLife: string | null;
  /** species-only traits */
  speciesTraits: SpeciesTrait[];
  /** generic traits tied to having the species */
  inherentTraits: Trait[];
  inherentBiotypes: string[];
  /** punch-specific attack verb */
  attackVerb: string;
  attackSound: string;
  missSound: string;
  /** mob types that will ignore this species */
  ignoredBy: string[];
  mutantlungs: string | null;
  breathid: string;
  mutantBrain: string;
  mutantHeart: string;
  mutanteyes: string;
  mutantears: string;
  mutanthands: string | null;
  mutanttongue: string;
  mutanttail: string | null;
  mutantliver: string | null;
  mutantstomach: string | null;
  overrideFloat: boolean;
  /** what in game ways can select this species as a spawnable source */
  changesourceFlags: number;
  /** The greyscale limb icon file, for this port's species drawn from their own (the lava dwarfs) */
  limbsIcon: string | null = null;
  /** The languages a body of this species is granted (this port's Sol Common and Squipple) */
  languages: readonly string[] = [];

  constructor(type: string) {
    this.type = type;
    const v = typeExists(type) ? resolvedVars(type) : resolvedVars("/datum/species");
    this.vars = v;
    this.id = str(v.id);
    this.name = str(v.name);
    // if we havent set a limbs id to use, just use our own id
    this.limbsId = str(v.limbsId) || this.id;
    this.defaultColor = str(v.defaultColor, "#FFF");
    this.sexes = !!v.sexes;
    this.offsetFeatures = (v.offsetFeatures as Record<string, [number, number]> | undefined) ?? {};
    this.hairColor = typeof v.hairColor === "string" ? v.hairColor : null;
    this.hairAlpha = num(v.hairAlpha, 255);
    this.useSkintones = !!v.useSkintones;
    this.exoticBlood = pathOf(v.exoticBlood) ?? "";
    this.exoticBloodtype = str(v.exoticBloodtype);
    this.meat = pathOf(v.meat);
    this.skinnedType = pathOf(v.skinnedType);
    this.likedFood = num(v.likedFood, 0);
    this.dislikedFood = num(v.dislikedFood, 0);
    this.toxicFood = num(v.toxicFood, 0);
    this.noEquip = (Array.isArray(v.noEquip) ? v.noEquip : []).map((s) => SLOT_NAMES[Number(s)]).filter((s): s is SlotName => !!s);
    this.nojumpsuit = !!v.nojumpsuit;
    this.sayMod = str(v.sayMod, "says");
    this.defaultFeatures = { ...((v.defaultFeatures && !Array.isArray(v.defaultFeatures) ? v.defaultFeatures : {}) as Record<string, string>) };
    this.mutantBodyparts = Array.isArray(v.mutantBodyparts) ? v.mutantBodyparts.map(String) : [];
    this.mutantOrgans = pathsOf(v.mutantOrgans);
    this.speedmod = num(v.speedmod, 0);
    this.armor = num(v.armor, 0);
    this.brutemod = num(v.brutemod, 1);
    this.burnmod = num(v.burnmod, 1);
    this.coldmod = num(v.coldmod, 1);
    this.heatmod = num(v.heatmod, 1);
    this.stunmod = num(v.stunmod, 1);
    this.attackType = str(v.attackType, "brute") as DamageKind;
    this.punchdamagelow = num(v.punchdamagelow, 1);
    this.punchdamagehigh = num(v.punchdamagehigh, 10);
    this.punchstunthreshold = num(v.punchstunthreshold, 10);
    this.siemensCoeff = num(v.siemensCoeff, 1);
    this.damageOverlayType = str(v.damageOverlayType);
    this.fixedMutColor = str(v.fixedMutColor);
    this.inertMutation = pathOf(v.inertMutation) ?? DWARFISM;
    this.deathsound = typeof v.deathsound === "string" ? v.deathsound : null;
    this.specialStepSounds = Array.isArray(v.specialStepSounds) ? v.specialStepSounds.map(String) : null;
    this.grabSound = typeof v.grabSound === "string" ? v.grabSound : null;
    this.outfitImportantForLife = pathOf(v.outfitImportantForLife);
    this.speciesTraits = Array.isArray(v.speciesTraits) ? v.speciesTraits.filter((t): t is number => typeof t === "number") : [];
    this.inherentTraits = Array.isArray(v.inherentTraits) ? (v.inherentTraits.map(String) as Trait[]) : [];
    this.inherentBiotypes = Array.isArray(v.inherentBiotypes) ? v.inherentBiotypes.map(String) : ["organic", "humanoid"];
    this.attackVerb = str(v.attackVerb, "punch");
    this.attackSound = str(v.attackSound, "sound/weapons/punch1.ogg");
    this.missSound = str(v.missSound, "sound/weapons/punchmiss.ogg");
    this.ignoredBy = pathsOf(v.ignoredBy);
    this.mutantlungs = pathOf(v.mutantlungs);
    this.breathid = str(v.breathid, "o2");
    this.mutantBrain = pathOf(v.mutantBrain) ?? "/obj/item/organ/brain";
    this.mutantHeart = pathOf(v.mutantHeart) ?? "/obj/item/organ/heart";
    this.mutanteyes = pathOf(v.mutanteyes) ?? "/obj/item/organ/eyes";
    this.mutantears = pathOf(v.mutantears) ?? "/obj/item/organ/ears";
    this.mutanthands = pathOf(v.mutanthands);
    this.mutanttongue = pathOf(v.mutanttongue) ?? "/obj/item/organ/tongue";
    this.mutanttail = pathOf(v.mutanttail);
    this.mutantliver = pathOf(v.mutantliver);
    this.mutantstomach = pathOf(v.mutantstomach);
    this.overrideFloat = !!v.overrideFloat;
    this.changesourceFlags = num(v.changesourceFlags, 0);
  }

  /** (X in species_traits) */
  has(trait: SpeciesTrait): boolean {
    return this.speciesTraits.includes(trait);
  }

  /** check_roundstart_eligible() */
  checkRoundstartEligible(): boolean {
    return settings.game.roundstartRaces.includes(this.id);
  }

  /** random_name() */
  randomName(gender: string, unique = false, lastname: string | null = null): string {
    if (unique) return randomUniqueName(gender);
    let randname = pick(namesFile(gender === "male" ? "first_male" : "first_female"));
    randname += lastname ? ` ${lastname}` : ` ${pick(namesFile("last"))}`;
    return randname;
  }

  /** copy_properties_from(): called when cloning, copies some vars that should be kept */
  copyPropertiesFrom(_oldSpecies: Species) {}

  /** qualifies_for_rank(): override locally to decide what rank a species may hold when human authority is enforced */
  qualifiesForRank(rank: string, _features: Record<string, string>, commandPositions: readonly string[]): boolean {
    return !commandPositions.includes(rank);
  }

  /** regenerate_organs(): will regenerate missing organs */
  regenerateOrgans(C: Human, oldSpecies: Species | null = null, replaceCurrent = true) {
    const shouldHave: [slot: string, should: boolean, path: string | null][] = [
      ["heart", !this.has(SpeciesTrait.Noblood), this.mutantHeart],
      ["lungs", !this.inherentTraits.includes(Trait.NoBreath), this.mutantlungs ?? "/obj/item/organ/lungs"],
      ["liver", !this.inherentTraits.includes(Trait.NoMetabolism), this.mutantliver ?? "/obj/item/organ/liver"],
      ["stomach", !this.has(SpeciesTrait.Nostomach), this.mutantstomach ?? "/obj/item/organ/stomach"],
      ["appendix", !this.inherentTraits.includes(Trait.NoHunger), "/obj/item/organ/appendix"],
      ["tail", !!this.mutanttail, this.mutanttail],
    ];
    for (const [slot, should, path] of shouldHave) {
      let O = C.getOrganSlot(slot);
      if (O && (!should || replaceCurrent)) {
        O.remove(C, true);
        O.qdel();
        O = null;
      }
      if (should && !O && path) C.insertNewOrgan(path);
    }
    if (C.getBodypart("head")) {
      const brain = C.getOrganSlot("brain");
      if (brain && (replaceCurrent || false) && !brain.decoyOverride) {
        // Just keep it if it's fake
        brain.remove(C, true, true);
        brain.qdel();
      }
      if (!C.getOrganSlot("brain")) C.insertNewOrgan(this.mutantBrain, true, true);
      for (const [slot, path] of [["eye_sight", this.mutanteyes], ["ears", this.mutantears], ["tongue", this.mutanttongue]] as const) {
        let O = C.getOrganSlot(slot);
        if (O && replaceCurrent) {
          O.remove(C, true);
          O.qdel();
          O = null;
        }
        if (!O) C.insertNewOrgan(path);
      }
    }
    if (oldSpecies) {
      for (const mutantorgan of oldSpecies.mutantOrgans) {
        const I = C.getOrgan(mutantorgan);
        if (I) {
          I.remove(C);
          I.qdel();
        }
      }
    }
    for (const path of this.mutantOrgans) C.insertNewOrgan(path);
  }

  /** on_species_gain() */
  onSpeciesGain(C: Human, oldSpecies: Species | null, _prefLoad = false) {
    // Drop the items the new species can't wear
    if (this.has(SpeciesTrait.Agender)) C.gender = "plural";
    for (const slot of this.noEquip) {
      const thing = C.slots[slot];
      if (thing && (!thing.speciesException || !thing.speciesException.some((t) => this.isType(t)))) C.dropItemToGround(thing);
    }
    C.updateHud();
    // this needs to be FIRST because qdel calls update_body which checks if we have DIGITIGRADE legs or not and if not then removes DIGITIGRADE from species_traits
    if (C.species.mutantBodyparts.includes("legs") && C.features.legs === "Digitigrade Legs") this.speciesTraits.push(SpeciesTrait.Digitigrade);
    if (this.has(SpeciesTrait.Digitigrade)) digitigradeLegSwap(C, false);
    C.mobBiotypes = [...this.inherentBiotypes];
    this.regenerateOrgans(C, oldSpecies);
    if (this.exoticBloodtype && C.bloodType !== this.exoticBloodtype) C.bloodType = this.exoticBloodtype;
    if (oldSpecies?.mutanthands) {
      for (const I of [...C.held]) if (I?.isType(oldSpecies.mutanthands)) I.qdel();
    }
    if (this.mutanthands) {
      // Drop items in hands. If you're lucky enough to have a TRAIT_NODROP item, then it stays
      for (let i = 0; i < C.held.length; i++) {
        const I = C.held[i];
        if (I) C.dropItemToGround(I);
        else C.putInHand(world.spawn<Item>(this.mutanthands, null), i);
      }
    }
    for (const X of this.inherentTraits) C.traits.add(X, SPECIES_TRAIT);
    if (this.inherentTraits.includes(Trait.VirusImmune)) speciesHooks.cureDiseases(C);
    if (this.inherentTraits.includes(Trait.ToxImmune)) C.setToxLoss(0, true, true);
    if (this.inherentTraits.includes(Trait.NoMetabolism)) C.reagents.endMetabolization(C, true);
    C.addMovespeedModifier(MOVESPEED_ID_SPECIES, this.speedmod, NOT_FLYING);
    world.events.emit("speciesGain", C, this, oldSpecies);
  }

  /** on_species_loss() */
  onSpeciesLoss(C: Human, newSpecies: Species, _prefLoad = false) {
    if (C.species.exoticBloodtype) C.bloodType = randomBloodType();
    if (this.has(SpeciesTrait.Digitigrade)) digitigradeLegSwap(C, true);
    for (const X of this.inherentTraits) C.traits.delete(X, SPECIES_TRAIT);
    // If their inert mutation is not the same, swap it out
    if (this.inertMutation !== newSpecies.inertMutation) speciesHooks.swapInertMutation(C, this.inertMutation, newSpecies.inertMutation);
    C.removeMovespeedModifier(MOVESPEED_ID_SPECIES);
    world.events.emit("speciesLoss", C, this);
  }

  /** istype(src, type) */
  isType(type: string): boolean {
    for (let t: string | null = this.type; t; t = parentOf(t)) if (t === type) return true;
    return false;
  }

  // ---- appearance ----
  /** handle_hair(): the hair and facial hair, by what's worn on the head and face */
  handleHair(H: Human, forcedColour: string | null = H.forcedColour): Overlay[] {
    const HD = H.getBodypart("head");
    // Decapitated
    if (!HD) return [];
    if (H.hasTrait(Trait.Husk)) return [];
    const standing: Overlay[] = [];
    let hairHidden = false;
    let facialhairHidden = false;
    let dynamicHairSuffix = "";
    let dynamicFhairSuffix = "";
    // for augmented heads
    if (HD.status === BODYPART_ROBOTIC) return [];
    const head = H.slots.head;
    const mask = H.slots.wear_mask;
    // we check if our hat or helmet hides our facial hair
    if (head) {
      if (head.isType("/obj/item/clothing")) dynamicFhairSuffix = (head as WornClothing).dynamicFhairSuffix;
      if (head.flagsInv & FlagsInv.HideFacialHair) facialhairHidden = true;
    }
    if (mask) {
      // mask > head in terms of facial hair
      dynamicFhairSuffix = (mask as WornClothing).dynamicFhairSuffix ?? "";
      if (mask.flagsInv & FlagsInv.HideFacialHair) facialhairHidden = true;
    }
    const colour = (own: string) => (forcedColour ? forcedColour : this.hairColor ? (this.hairColor === "mutcolor" ? `#${H.features.mcolor ?? ""}` : `#${this.hairColor}`) : own);
    const layer = overlayLayer(MobLayer.Hair);
    if (H.facialHairStyle && this.has(SpeciesTrait.Facehair) && (!facialhairHidden || dynamicFhairSuffix)) {
      const S = spriteAccessory("facial_hair", H.facialHairStyle);
      if (S) {
        // Is hair+dynamic_fhair_suffix a valid iconstate?
        let fhairState = S.iconState;
        let fhairFile = S.icon;
        if (hasIconState("icons/mob/facialhair_extensions", fhairState + dynamicFhairSuffix)) {
          fhairState += dynamicFhairSuffix;
          fhairFile = "icons/mob/facialhair_extensions";
        }
        standing.push({ icon: fhairFile, state: fhairState, layer, color: colour(H.facialHairColor), alpha: this.hairAlpha });
      }
    }
    if (head) {
      if (head.isType("/obj/item/clothing")) dynamicHairSuffix = (head as WornClothing).dynamicHairSuffix;
      if (head.flagsInv & FlagsInv.HideHair) hairHidden = true;
    }
    if (mask) {
      // head > mask in terms of head hair
      if (!dynamicHairSuffix) dynamicHairSuffix = (mask as WornClothing).dynamicHairSuffix ?? "";
      if (mask.flagsInv & FlagsInv.HideHair) hairHidden = true;
    }
    if (!hairHidden || dynamicHairSuffix) {
      let hair: Overlay | null = null;
      if (!hairHidden && !H.getOrgan("/obj/item/organ/brain")) {
        // Applies the debrained overlay if there is no brain
        if (!this.has(SpeciesTrait.Noblood)) hair = { icon: "icons/mob/human_face", state: "debrained", layer };
      } else if (H.hairStyle && this.has(SpeciesTrait.Hair)) {
        const S = spriteAccessory("hair", H.hairStyle);
        if (S) {
          let hairState = S.iconState;
          let hairFile = S.icon;
          if (hasIconState("icons/mob/hair_extensions", hairState + dynamicHairSuffix)) {
            hairState += dynamicHairSuffix;
            hairFile = "icons/mob/hair_extensions";
          }
          hair = { icon: hairFile, state: hairState, layer, color: colour(H.hairColor), alpha: this.hairAlpha };
          // the lava dwarf's hair_y_offset (tgstation PR #27761) sits apart from its face; everyone else's follows the face
          const face = this.offsetFeatures.hair ?? this.offsetFeatures.face;
          if (face) {
            hair.px = face[0];
            hair.py = face[1];
          }
        }
      }
      if (hair) standing.push(hair);
    }
    return standing;
  }

  /** The lips and the eyes on the head, if there is one to put them on */
  handleFace(H: Human): Overlay[] {
    const standing: Overlay[] = [];
    if (!H.getBodypart("head") || H.hasTrait(Trait.Husk)) return standing;
    const layer = overlayLayer(MobLayer.Body);
    const face = this.offsetFeatures.face;
    const offset = (o: Overlay): Overlay => (face ? { ...o, px: (o.px ?? 0) + face[0], py: (o.py ?? 0) + face[1] } : o);
    // lipstick
    if (H.lipStyle && this.has(SpeciesTrait.Lips)) standing.push(offset({ icon: "icons/mob/human_face", state: `lips_${H.lipStyle}`, layer, color: H.lipColor ?? undefined }));
    // eyes
    if (!this.has(SpeciesTrait.Noeyesprites)) {
      const E = H.getOrganSlot("eye_sight") as { eyeIconState: string } | null;
      const eye: Overlay = { icon: "icons/mob/human_face", state: E ? E.eyeIconState : "eyes_missing", layer };
      if (this.has(SpeciesTrait.Eyecolor) && E) eye.color = H.eyeColor;
      standing.push(offset(eye));
    }
    return standing;
  }

  /** handle_body(): lipstick, eyes, underwear, undershirt and socks */
  handleBody(H: Human): Overlay[] {
    const standing = this.handleFace(H);
    const layer = overlayLayer(MobLayer.Body);
    // Underwear, Undershirts & Socks
    if (!this.has(SpeciesTrait.NoUnderwear)) {
      if (H.underwear) {
        const underwear = spriteAccessory("underwear", H.underwear);
        if (underwear) standing.push({ icon: underwear.icon, state: underwear.iconState, layer });
      }
      if (H.undershirt) {
        const undershirt = spriteAccessory("undershirt", H.undershirt);
        if (undershirt) standing.push({ icon: undershirt.icon, state: undershirt.iconState, layer });
      }
      if (H.socks && H.getNumLegs(false) >= 2 && !this.has(SpeciesTrait.Digitigrade)) {
        const socks = spriteAccessory("socks", H.socks);
        if (socks) standing.push({ icon: socks.icon, state: socks.iconState, layer });
      }
    }
    return standing;
  }

  /** handle_mutant_bodyparts(): the mutant bodyparts, behind, adjacent to and in front of the body, by layer */
  handleMutantBodyparts(H: Human, forcedColour: string | null = H.forcedColour): Map<MobLayer, Overlay[]> {
    const out = new Map<MobLayer, Overlay[]>();
    const bodypartsToAdd = [...this.mutantBodyparts];
    const remove = (x: string) => {
      const i = bodypartsToAdd.indexOf(x);
      if (i >= 0) bodypartsToAdd.splice(i, 1);
    };
    const has = (x: string) => this.mutantBodyparts.includes(x);
    const HD = H.getBodypart("head");
    const suit = H.slots.wear_suit;
    const head = H.slots.head;
    const mask = H.slots.wear_mask;
    const suitHides = !!suit && !!(suit.flagsInv & FlagsInv.HideJumpsuit);
    const noFeature = (f: string) => !H.features[f] || H.features[f] === "None";
    const headless = !HD || HD.status === BODYPART_ROBOTIC;
    const suitExcepts = !!suit?.speciesException?.some((t) => this.isType(t));
    if (has("tail_lizard") && suitHides) remove("tail_lizard");
    if (has("waggingtail_lizard")) {
      if (suitHides) remove("waggingtail_lizard");
      else if (has("tail_lizard")) remove("waggingtail_lizard");
    }
    if (has("tail_human") && suitHides) remove("tail_human");
    if (has("waggingtail_human")) {
      if (suitHides) remove("waggingtail_human");
      else if (has("tail_human")) remove("waggingtail_human");
    }
    if (has("spines") && (noFeature("spines") || suitHides)) remove("spines");
    if (has("waggingspines")) {
      if (noFeature("spines") || suitHides) remove("waggingspines");
      else if (has("tail")) remove("waggingspines");
    }
    // Take a closer look at that snout!
    if (has("snout") && ((mask && mask.flagsInv & FlagsInv.HideFace) || (head && head.flagsInv & FlagsInv.HideFace) || headless)) remove("snout");
    if (has("frills") && (noFeature("frills") || (head && head.flagsInv & FlagsInv.HideEars) || headless)) remove("frills");
    if (has("horns") && (noFeature("horns") || (head && head.flagsInv & FlagsInv.HideHair) || (mask && mask.flagsInv & FlagsInv.HideHair) || headless)) remove("horns");
    if (has("ears") && (noFeature("ears") || (head && head.flagsInv & FlagsInv.HideHair) || (mask && mask.flagsInv & FlagsInv.HideHair) || headless)) remove("ears");
    if (has("wings") && (noFeature("wings") || (suitHides && !suitExcepts))) remove("wings");
    if (has("wings_open")) {
      if (suitHides && !suitExcepts) remove("wings_open");
      else if (has("wings")) remove("wings_open");
    }
    // Digitigrade legs are stuck in the phantom zone between true limbs and mutant bodyparts
    let updateNeeded = false;
    let notDigitigrade = true;
    for (const O of H.bodyparts) {
      if (!O.useDigitigrade) continue;
      notDigitigrade = false;
      // Someone cut off a digitigrade leg and tacked it on
      if (!this.has(SpeciesTrait.Digitigrade)) this.speciesTraits.push(SpeciesTrait.Digitigrade);
      const uniform = H.slots.w_uniform;
      const shouldBeSquished = (!!suit && (suitHides || !!(suit.bodyPartsCovered & BodyCover.Legs))) || (!!uniform && !!(uniform.bodyPartsCovered & BodyCover.Legs));
      if (O.useDigitigrade === FULL_DIGITIGRADE && shouldBeSquished) {
        O.useDigitigrade = SQUISHED_DIGITIGRADE;
        updateNeeded = true;
      } else if (O.useDigitigrade === SQUISHED_DIGITIGRADE && !shouldBeSquished) {
        O.useDigitigrade = FULL_DIGITIGRADE;
        updateNeeded = true;
      }
    }
    if (updateNeeded) H.updateIcon();
    // Curse is lifted
    if (notDigitigrade && this.has(SpeciesTrait.Digitigrade)) this.speciesTraits.splice(this.speciesTraits.indexOf(SpeciesTrait.Digitigrade), 1);
    const g = H.gender === "female" ? "f" : "m";
    for (const layer of [MobLayer.BodyBehind, MobLayer.BodyAdj, MobLayer.BodyFront]) {
      const layertext = mutantBodypartsLayertext(layer);
      const standing: Overlay[] = [];
      for (const part of bodypartsToAdd) {
        const S = mutantBodypartAccessory(part, H.features);
        if (!S || S.iconState === "none") continue;
        // A little rename so we don't have to use tail_lizard or tail_human when naming the sprites
        const bodypart = part === "tail_lizard" || part === "tail_human" ? "tail" : part === "waggingtail_lizard" || part === "waggingtail_human" ? "waggingtail" : part;
        const prefix = S.genderSpecific ? g : "m";
        const overlay: Overlay = { icon: S.icon, state: `${prefix}_${bodypart}_${S.iconState}_${layertext}`, layer: overlayLayer(layer) };
        if (S.center) centerImage(overlay, S.dimensionX, S.dimensionY);
        if (!H.hasTrait(Trait.Husk)) {
          if (!forcedColour) {
            switch (S.colorSrc) {
              case ColorSrc.Mutcolors:
                overlay.color = this.fixedMutColor ? `#${this.fixedMutColor}` : `#${H.features.mcolor ?? ""}`;
                break;
              case ColorSrc.Hair:
                overlay.color = this.hairColor === "mutcolor" ? `#${H.features.mcolor ?? ""}` : H.hairColor;
                break;
              case ColorSrc.Facehair:
                overlay.color = H.facialHairColor;
                break;
              case SpeciesTrait.Eyecolor:
                overlay.color = H.eyeColor;
                break;
            }
          } else overlay.color = forcedColour;
        }
        standing.push(overlay);
        if (S.hasinner) {
          const inner: Overlay = { icon: S.icon, state: `${prefix}_${bodypart}inner_${S.iconState}_${layertext}`, layer: overlayLayer(layer) };
          if (S.center) centerImage(inner, S.dimensionX, S.dimensionY);
          standing.push(inner);
        }
      }
      out.set(layer, standing);
    }
    return out;
  }

  // ---- life ----
  /** spec_life() */
  specLife(H: Human) {
    if (H.hasTrait(Trait.NoBreath)) {
      H.setOxyLoss(0);
      H.losebreath = 0;
      const takesCritDamage = !H.hasTrait(Trait.NoCritDamage);
      if (H.health < H.critThreshold && takesCritDamage) H.adjustBruteLoss(1);
    }
  }

  /** spec_death() */
  specDeath(_gibbed: boolean, _H: Human) {}

  /** auto_equip(): handles the equipping of species-specific gear */
  autoEquip(_H: Human) {}

  /** can_equip() */
  canEquip(I: Item, slot: EquipSlot, disableWarning: boolean, H: Human): boolean {
    if ((this.noEquip as string[]).includes(slot) && (!I.speciesException || !I.speciesException.some((t) => this.isType(t)))) return false;
    const numArms = H.getNumArms(false);
    const numLegs = H.getNumLegs(false);
    const warn = (msg: string) => {
      if (!disableWarning) H.toChat(msg);
    };
    const needJumpsuit = (zone: string) => {
      const O = H.getBodypart(zone);
      if (!H.slots.w_uniform && !this.nojumpsuit && (!O || O.status !== BODYPART_ROBOTIC)) {
        warn(`<span class='warning'>You need a jumpsuit before you can attach this ${e(I.name)}!</span>`);
        return true;
      }
      return false;
    };
    switch (slot) {
      case "hands":
        return H.held.some((x) => !x);
      case "wear_mask":
        return !H.slots.wear_mask && !!(I.slotFlags & SLOT_MASK) && !!H.getBodypart("head");
      case "neck":
        return !H.slots.neck && !!(I.slotFlags & SLOT_NECK);
      case "back":
        return !H.slots.back && !!(I.slotFlags & SLOT_BACK);
      case "wear_suit":
        return !H.slots.wear_suit && !!(I.slotFlags & SLOT_OCLOTHING);
      case "gloves":
        return !H.slots.gloves && !!(I.slotFlags & SLOT_GLOVES) && numArms >= 2;
      case "shoes":
        if (H.slots.shoes || !(I.slotFlags & SLOT_FEET) || numLegs < 2) return false;
        if (this.has(SpeciesTrait.Digitigrade)) {
          warn("<span class='warning'>The footwear around here isn't compatible with your feet!</span>");
          return false;
        }
        return true;
      case "belt":
        if (H.slots.belt || needJumpsuit("chest")) return false;
        return !!(I.slotFlags & SLOT_BELT);
      case "glasses": {
        if (H.slots.glasses || !(I.slotFlags & SLOT_EYES) || !H.getBodypart("head")) return false;
        const E = H.getOrganSlot("eye_sight") as { noGlasses?: boolean } | null;
        return !E?.noGlasses;
      }
      case "head":
        return !H.slots.head && !!(I.slotFlags & SLOT_HEAD) && !!H.getBodypart("head");
      case "ears":
        return !H.slots.ears && !!(I.slotFlags & SLOT_EARS) && !!H.getBodypart("head");
      case "w_uniform":
        return !H.slots.w_uniform && !!(I.slotFlags & SLOT_ICLOTHING);
      case "wear_id":
        if (H.slots.wear_id || needJumpsuit("chest")) return false;
        return !!(I.slotFlags & SLOT_ID);
      case "l_store":
      case "r_store":
        // Pockets aren't visible, so you can't move TRAIT_NODROP items into them
        if (I.itemFlags & NODROP || H.slots[slot]) return false;
        if (needJumpsuit(slot === "l_store" ? "l_leg" : "r_leg")) return false;
        if (I.slotFlags & SLOT_DENYPOCKET) return false;
        return I.wClass <= WEIGHT_CLASS_SMALL || !!(I.slotFlags & SLOT_POCKET);
      case "s_store": {
        if (I.itemFlags & NODROP || H.slots.s_store) return false;
        const suit = H.slots.wear_suit;
        if (!suit) {
          warn(`<span class='warning'>You need a suit before you can attach this ${e(I.name)}!</span>`);
          return false;
        }
        if (!suit.allowedItems) {
          warn("You somehow have a suit with no defined allowed items for suit storage, stop that.");
          return false;
        }
        if (I.wClass > WEIGHT_CLASS_BULKY) {
          warn(`The ${e(I.name)} is too big to attach.`);
          return false;
        }
        return I.isType("/obj/item/pda") || I.isType("/obj/item/pen") || suit.allowedItems.some((t) => I.isType(t));
      }
      case "handcuffed":
        return !H.handcuffed && I.isType("/obj/item/restraints/handcuffs") && numArms >= 2;
      case "legcuffed":
        return !H.legcuffed && I.isType("/obj/item/restraints/legcuffs") && numLegs >= 2;
      case "in_backpack":
        // SEND_SIGNAL(H.back, COMSIG_TRY_STORAGE_CAN_INSERT, I, H, TRUE)
        return !!(H.slots.back as (Item & { canInsert?(item: Item, user: Mob | null, silent: boolean): boolean }) | null)?.canInsert?.(I, H, true);
    }
    return false;
  }

  /** before_equip_job() */
  beforeEquipJob(_jobTitle: string | null, _H: Human, _visualsOnly = false) {}

  /** after_equip_job() */
  afterEquipJob(_jobTitle: string | null, H: Human) {
    H.updateIcon();
  }

  /** handle_chemicals(): true when the species dealt with the reagent itself */
  handleChemicals(chem: Reagent, H: Human): boolean {
    if (chem.type === this.exoticBlood) {
      H.bloodVolume = Math.min(H.bloodVolume + Math.round(chem.volume * 10) / 10, BLOOD_VOLUME_MAXIMUM);
      H.reagents.delReagent(chem.type);
      return true;
    }
    return false;
  }

  /** check_species_weakness(): not a boolean, it's added onto the mob's weakness multiplier for the item */
  checkSpeciesWeakness(_weapon: Item, _attacker: Mob): number {
    return 0;
  }

  /** give_important_for_life(): equip the outfit required for life, replacing items currently worn */
  giveImportantForLife(H: Human) {
    if (!this.outfitImportantForLife) return;
    speciesHooks.equipOutfit(H, this.outfitImportantForLife, false);
  }

  /** handle_digestion() */
  handleDigestion(H: Human) {
    // hunger is for BABIES (the original asks the species datum, which never has the trait)
    if (this.hasTrait(Trait.NoHunger)) return;
    // The fucking TRAIT_FAT mutation is the dumbest shit ever. It makes the code so difficult to work with
    if (H.hasTrait(Trait.Fat)) {
      if (H.overeatduration < 100) {
        H.toChat("<span class='notice'>You feel fit again!</span>");
        H.traits.delete(Trait.Fat, OBESITY);
        H.updateIcon();
      }
    } else if (H.overeatduration >= 100) {
      H.toChat("<span class='danger'>You suddenly feel blubbery!</span>");
      H.traits.add(Trait.Fat, OBESITY);
      H.updateIcon();
    }
    // nutrition decrease and satiety
    if (H.nutrition > 0 && H.stat !== Stat.Dead && !H.hasTrait(Trait.NoHunger)) {
      // THEY HUNGER
      let hungerRate = HUNGER_FACTOR;
      const sanity = speciesHooks.sanity(H);
      if (sanity !== null && sanity > SANITY_DISTURBED) hungerRate *= Math.max(0.5, 1 - 0.002 * sanity);
      // Whether we cap off our satiety or move it towards 0
      if (H.satiety > MAX_SATIETY) H.satiety = MAX_SATIETY;
      else if (H.satiety > 0) H.satiety--;
      else if (H.satiety < -MAX_SATIETY) H.satiety = -MAX_SATIETY;
      else if (H.satiety < 0) {
        H.satiety++;
        if (prob(Math.round(-H.satiety / 40))) H.jitter(5);
        hungerRate = 3 * HUNGER_FACTOR;
      }
      hungerRate *= H.physiology.hungerMod;
      H.adjustNutrition(-hungerRate);
    }
    if (H.nutrition > NUTRITION_LEVEL_FULL) {
      // capped so people don't take forever to unfat
      if (H.overeatduration < 600) H.overeatduration++;
    } else if (H.overeatduration > 1) H.overeatduration -= 2;
    // metabolism change
    if (H.nutrition > NUTRITION_LEVEL_FAT) H.metabolismEfficiency = 1;
    else if (H.nutrition > NUTRITION_LEVEL_FED && H.satiety > 80) {
      if (H.metabolismEfficiency !== 1.25 && !H.hasTrait(Trait.NoHunger)) {
        H.toChat("<span class='notice'>You feel vigorous.</span>");
        H.metabolismEfficiency = 1.25;
      }
    } else if (H.nutrition < NUTRITION_LEVEL_STARVING + 50) {
      if (H.metabolismEfficiency !== 0.8) H.toChat("<span class='notice'>You feel sluggish.</span>");
      H.metabolismEfficiency = 0.8;
    } else {
      if (H.metabolismEfficiency === 1.25) H.toChat("<span class='notice'>You no longer feel vigorous.</span>");
      H.metabolismEfficiency = 1;
    }
    // The switch's ranges overlap at their ends; the first that matches wins
    if (H.nutrition >= NUTRITION_LEVEL_FULL) H.throwAlert("nutrition", "/obj/screen/alert/fat");
    else if (H.nutrition >= NUTRITION_LEVEL_HUNGRY) H.clearAlert("nutrition");
    else if (H.nutrition >= NUTRITION_LEVEL_STARVING) H.throwAlert("nutrition", "/obj/screen/alert/hungry");
    else if (H.nutrition >= 0) H.throwAlert("nutrition", "/obj/screen/alert/starving");
  }

  /** HAS_TRAIT(src, ...) on the species datum, which never has traits */
  protected hasTrait(_trait: Trait): boolean {
    return false;
  }

  /** update_health_hud(): true when the species drew it */
  updateHealthHud(_H: Human): boolean {
    return false;
  }

  /** handle_mutations_and_radiation(): true when the carbon's own handling is skipped */
  handleMutationsAndRadiation(H: Human): boolean {
    const radiation = H.radiation;
    if (H.hasTrait(Trait.RadImmune)) return true;
    if (radiation > RAD_MOB_KNOCKDOWN && prob(RAD_MOB_KNOCKDOWN_PROB)) {
      if (H.paralyzedUntil <= Date.now()) H.emote("collapse");
      H.paralyze(RAD_MOB_KNOCKDOWN_AMOUNT);
      H.toChat("<span class='danger'>You feel weak.</span>");
    }
    if (radiation > RAD_MOB_VOMIT && prob(RAD_MOB_VOMIT_PROB)) H.vomit(10, true);
    if (radiation > RAD_MOB_MUTATE && prob(1)) {
      H.toChat("<span class='danger'>You mutate!</span>");
      speciesHooks.easyRandmut(H, NEGATIVE + MINOR_NEGATIVE);
      H.emote("gasp");
      speciesHooks.domutcheck(H);
    }
    if (radiation > RAD_MOB_HAIRLOSS && prob(15) && H.hairStyle !== "Bald" && this.has(SpeciesTrait.Hair)) {
      H.toChat("<span class='danger'>Your hair starts to fall out in clumps...</span>");
      H.addTimer(() => this.goBald(H), 50);
    }
    return false;
  }

  /** go_bald() */
  goBald(H: Human) {
    // may be called from a timer
    if (H.destroyed) return;
    H.facialHairStyle = "Shaved";
    H.hairStyle = "Bald";
    H.updateIcon();
  }

  /** movement_delay() */
  movementDelay(H: Human): number {
    let delay = 0;
    const flight = H.movementType & MovementType.Flying ? 1 : 0;
    const F = getFlightpack(H);
    const flightpack = !!F?.flight;
    const gravity = H.mobHasGravity();
    if (flightpack && F!.boost) delay -= F!.boostSpeed;
    else if (flightpack && F!.brake) delay += 1;
    if (!H.hasTrait(Trait.IgnoreSlowdown) && !flightpack && gravity) {
      if (H.slots.wear_suit) delay += H.slots.wear_suit.slowdown;
      if (H.slots.shoes) delay += H.slots.shoes.slowdown;
      if (H.slots.back) delay += H.slots.back.slowdown;
      for (const I of H.held) if (I && I.itemFlags & SLOWS_WHILE_IN_HAND) delay += I.slowdown;
      if (!H.hasTrait(Trait.IgnoreDamageSlowdown)) {
        const healthDeficiency = Math.max(H.maxHealth - H.health, H.getStaminaLoss());
        if (healthDeficiency >= 40) delay += flight ? healthDeficiency / 75 : healthDeficiency / 25;
      }
      if (settings.game.disableHumanMood) {
        if (!H.hasTrait(Trait.NoHunger)) {
          // So overeat would be 100 and default level would be 80
          const hungry = (500 - H.nutrition) / 5;
          // Being hungry will still allow you to use a flightsuit/wings
          if (hungry >= 70 && !flight) delay += hungry / 50;
        } else if (H.species.id === "ethereal") {
          const charge = H.species.getCharge(H);
          if (charge <= ETHEREAL_CHARGE_NORMAL) delay += 1.5 * (1 - charge / 100);
        }
      }
      // Moving in high gravity is very slow (Flying too)
      if (gravity > STANDARD_GRAVITY) {
        const gravForce = Math.min(gravity - STANDARD_GRAVITY, 3);
        delay += 1 + gravForce;
      }
      if (H.hasTrait(Trait.Fat)) delay += 1.5 - flight;
      if (H.bodytemperature < BODYTEMP_COLD_DAMAGE_LIMIT && !H.hasTrait(Trait.ResistCold)) delay += (BODYTEMP_COLD_DAMAGE_LIMIT - H.bodytemperature) / COLD_SLOWDOWN_FACTOR;
    }
    return delay;
  }

  /** get_charge(): only an ethereal's stomach holds one */
  getCharge(_H: Human): number {
    return 0;
  }

  // ---- attack procs ----
  /** spec_updatehealth() */
  specUpdatehealth(_H: Human) {}

  /** spec_fully_heal() */
  specFullyHeal(_H: Human) {}

  /** The target's block and the attacker's martial art before a grab, punch or shove; true when one dealt with it */
  private preempted(user: Human, target: Human, intent: Intent): boolean {
    const out = { handled: false };
    world.events.emit("martialAttack", user, target, intent, out);
    return out.handled;
  }

  /** help(): a shake, or CPR for someone down and dying (or faking it) */
  help(user: Human, target: Human): boolean {
    if (!((target.health < 0 || target.hasTrait(Trait.FakeDeath)) && target.lying)) {
      target.helpShakeAct(user);
      if (target !== user) logCombat(user, target, "shaken");
      return true;
    }
    const weBreathe = !user.hasTrait(Trait.NoBreath);
    const weLung = user.getOrganSlot("lungs");
    if (weBreathe && weLung) void user.doCpr(target);
    else if (weBreathe && !weLung) user.toChat("<span class='warning'>You have no lungs to breathe with, so you cannot perform CPR!</span>");
    else user.toChat("<span class='warning'>You do not breathe, so you cannot perform CPR!</span>");
    return false;
  }

  /** grab(): blocked, their art's grab, or grabbedby() */
  grab(user: Human, target: Human): boolean {
    if (this.preempted(user, target, Intent.Grab)) return false;
    void target.grabbedBy(user);
    return true;
  }

  /** harm(): this proc handles punching damage. Our owner is the TARGET and not the USER in this proc */
  harm(user: Human, target: Human): boolean {
    if (this.preempted(user, target, Intent.Harm)) return false;
    const sp = user.species;
    let atkVerb = sp.attackVerb;
    if (target.lying) atkVerb = ATTACK_EFFECT_KICK;
    // this code is really stupid but some genius apparently made "claw" and "slash" two attack types but also the same one so it's needed i guess
    switch (atkVerb) {
      case ATTACK_EFFECT_KICK:
        user.doAttackAnimation(target, null, ATTACK_EFFECT_KICK);
        break;
      // ATTACK_EFFECT_SLASH || ATTACK_EFFECT_CLAW is only ever "slash"
      case ATTACK_EFFECT_SLASH:
        user.doAttackAnimation(target, null, ATTACK_EFFECT_CLAW);
        break;
      case ATTACK_EFFECT_SMASH:
        user.doAttackAnimation(target, null, ATTACK_EFFECT_SMASH);
        break;
      default:
        user.doAttackAnimation(target, null, ATTACK_EFFECT_PUNCH);
    }
    const damage = rand(sp.punchdamagelow, sp.punchdamagehigh);
    const affecting = target.getBodypart(ranZone(user.zoneSelected));
    // calculate the odds that a punch misses entirely; punches miss by default to prevent weird cases
    let missChance = 100;
    if (sp.punchdamagelow) {
      // kicks never miss (provided your species deals more than 0 damage)
      if (atkVerb === ATTACK_EFFECT_KICK) missChance = 0;
      else missChance = Math.min(sp.punchdamagehigh / sp.punchdamagelow + user.getStaminaLoss() + user.getBruteLoss() * 0.5, 100);
    }
    if (!damage || !affecting || prob(missChance)) {
      target.getTurf()?.playSound(sp.missSound, 25, true, -1);
      target.visibleMessage(`<span class='danger'>${e(user.name)}'s ${atkVerb} misses ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)}'s ${atkVerb} misses you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      logCombat(user, target, "attempted to punch");
      return false;
    }
    const armorBlock = target.runArmorCheck(affecting.bodyZone, "melee");
    target.getTurf()?.playSound(sp.attackSound, 25, true, -1);
    target.visibleMessage(`<span class='danger'>${e(user.name)} ${atkVerb}ed ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)} ${atkVerb}ed you!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    target.lastAttacker = user.userkey;
    sp.specUnarmedattacked(user, target);
    if (user.limbDestroyer) target.dismemberingStrike(user, affecting.bodyZone);
    if (atkVerb === ATTACK_EFFECT_KICK) {
      // kicks deal 1.5x raw damage
      target.applyDamage(damage * 1.5, sp.attackType, affecting.bodyZone, armorBlock);
      logCombat(user, target, "kicked");
    } else {
      // other attacks deal full raw damage + 1.5x in stamina damage
      target.applyDamage(damage, sp.attackType, affecting.bodyZone, armorBlock);
      target.applyDamage(damage * 1.5, "stamina", affecting.bodyZone, armorBlock);
      logCombat(user, target, "punched");
    }
    if (target.stat !== Stat.Dead && damage >= sp.punchstunthreshold) {
      target.visibleMessage(`<span class='danger'>${e(user.name)} knocked ${e(target.name)} down!</span>`, `<span class='userdanger'>${e(user.name)} knocked you down!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      // 50 total damage = 40 base stun + 40 stun modifier = 80 stun duration, which is the old base duration
      const knockdownDuration = 40 + (target.getStaminaLoss() + target.getBruteLoss() * 0.5) * 0.8;
      applyEffectKnockdown(target, knockdownDuration, armorBlock);
      void target.forcesay(HIT_APPENDS);
      logCombat(user, target, "got a stun punch with their previous punch");
    } else if (target.lying) void target.forcesay(HIT_APPENDS);
    return true;
  }

  /** spec_unarmedattacked() */
  specUnarmedattacked(_user: Human, _target: Human) {}

  /** disarm(): the shove */
  disarm(user: Human, target: Human): boolean {
    if (this.preempted(user, target, Intent.Disarm)) return false;
    if (user.resting || user.knockdownUntil > Date.now()) return false;
    if (user === target) return false;
    if (user.loc === target.loc) return false;
    user.doAttackAnimation(target, null, ATTACK_EFFECT_DISARM);
    target.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
    if (target.slots.w_uniform) world.events.emit("touched", target.slots.w_uniform, user, null);
    world.events.emit("humanDisarmHit", target, user, user.zoneSelected);
    const targetOldturf = target.loc as Turf | null;
    if (!targetOldturf?.isTurf() || !user.loc) return false;
    const shoveDir = dirTo(user.loc.x, user.loc.y, targetOldturf.x, targetOldturf.y);
    const targetShoveTurf = targetOldturf.getStep(shoveDir);
    let targetCollateralHuman: Human | null = null;
    let targetTable: Atom | null = null;
    let targetDisposalBin: Atom | null = null;
    // Used to check if a shove is blocked so that if it is knockdown logic can be applied
    let shoveBlocked = false;
    // Thank you based whoneedsspace
    targetCollateralHuman = (targetShoveTurf?.contents.find((a) => a.isType("/mob/living/carbon/human")) as Human | undefined) ?? null;
    if (targetCollateralHuman) shoveBlocked = true;
    else {
      target.step(shoveDir);
      if (target.getTurf() === targetOldturf) {
        targetTable = targetShoveTurf?.contents.find((a) => a.isType("/obj/structure/table")) ?? null;
        targetDisposalBin = targetShoveTurf?.contents.find((a) => a.isType("/obj/machinery/disposal/bin")) ?? null;
        shoveBlocked = true;
      }
    }
    if (target.knockdownUntil > Date.now() && target.paralyzedUntil <= Date.now()) {
      target.paralyze(SHOVE_CHAIN_PARALYZE);
      target.visibleMessage(`<span class='danger'>${e(user.name)} kicks ${e(target.name)} onto their side!</span>`, `<span class='danger'>${e(user.name)} kicks you onto your side!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      target.addTimer(() => target.setKnockdown(0), SHOVE_CHAIN_PARALYZE);
      logCombat(user, target, "kicks", "onto their side (paralyzing)");
    }
    if (shoveBlocked && !target.isShoveKnockdownBlocked() && !target.buckledTo) {
      let directionalBlocked = false;
      // Directional checks to make sure that we're not shoving through a windoor or something like that
      if ((CARDINALS as readonly number[]).includes(shoveDir)) {
        const targetTurf = target.getTurf();
        const blocks = (T: Turf | null | undefined, dir: number) => !!T?.contents.some((O) => O.isType("/obj") && O.flags1 & ON_BORDER_1 && O.dir === dir && O.density);
        directionalBlocked = blocks(targetTurf, shoveDir);
        // Make sure that we don't run the exact same check twice on the same tile
        if (!directionalBlocked && targetTurf !== targetShoveTurf) directionalBlocked = blocks(targetShoveTurf, turnAround(shoveDir));
      }
      if ((!targetTable && !targetCollateralHuman) || directionalBlocked) {
        target.knockdown(SHOVE_KNOCKDOWN_SOLID);
        user.visibleMessage(`<span class='danger'>${e(user.name)} shoves ${e(target.name)}, knocking them down!</span>`, `<span class='danger'>You shove ${e(target.name)}, knocking them down!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        logCombat(user, target, "shoved", "knocking them down");
      } else if (targetTable) {
        target.knockdown(SHOVE_KNOCKDOWN_TABLE);
        user.visibleMessage(`<span class='danger'>${e(user.name)} shoves ${e(target.name)} onto the ${e(targetTable.name)}!</span>`, `<span class='danger'>You shove ${e(target.name)} onto the ${e(targetTable.name)}!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        // 1 speed throws with no spin are basically just forcemoves with a hard collision check
        target.throwAt(targetTable, 1, 1, null, false);
        logCombat(user, target, "shoved", `onto ${targetTable.name} (table)`);
      } else if (targetCollateralHuman) {
        target.knockdown(SHOVE_KNOCKDOWN_HUMAN);
        targetCollateralHuman.knockdown(SHOVE_KNOCKDOWN_COLLATERAL);
        user.visibleMessage(`<span class='danger'>${e(user.name)} shoves ${e(target.name)} into ${e(targetCollateralHuman.name)}!</span>`, `<span class='danger'>You shove ${e(target.name)} into ${e(targetCollateralHuman.name)}!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        logCombat(user, target, "shoved", `into ${targetCollateralHuman.name}`);
      } else if (targetDisposalBin) {
        target.knockdown(SHOVE_KNOCKDOWN_SOLID);
        target.forceMove(targetDisposalBin);
        user.visibleMessage(`<span class='danger'>${e(user.name)} shoves ${e(target.name)} into the ${e(targetDisposalBin.name)}!</span>`, `<span class='danger'>You shove ${e(target.name)} into the ${e(targetDisposalBin.name)}!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
        logCombat(user, target, "shoved", `into ${targetDisposalBin.name} (disposal bin)`);
      }
      return true;
    }
    user.visibleMessage(`<span class='danger'>${e(user.name)} shoves ${e(target.name)}!</span>`, `<span class='danger'>You shove ${e(target.name)}!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    let targetHeldItem = target.getActiveHeld();
    let knockedItem = false;
    if (!targetHeldItem?.isType(SHOVE_DISARMING_TYPE)) targetHeldItem = null;
    if (!target.movespeedModifiers.has(MOVESPEED_ID_SHOVE)) {
      target.addMovespeedModifier(MOVESPEED_ID_SHOVE, SHOVE_SLOWDOWN_STRENGTH);
      if (targetHeldItem) target.visibleMessage(`<span class='danger'>${e(target.name)}'s grip on the ${e(targetHeldItem.name)} loosens!</span>`, `<span class='danger'>Your grip on the ${e(targetHeldItem.name)} loosens!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
      target.addTimer(() => target.clearShoveSlowdown(), SHOVE_SLOWDOWN_LENGTH);
    } else if (targetHeldItem) {
      target.dropItemToGround(targetHeldItem);
      knockedItem = true;
      target.visibleMessage(`<span class='danger'>${e(target.name)} drops the ${e(targetHeldItem.name)}!!</span>`, `<span class='danger'>You drop the ${e(targetHeldItem.name)}!!</span>`, undefined, undefined, COMBAT_MESSAGE_RANGE);
    }
    const appendMessage = targetHeldItem ? (knockedItem ? `causing them to drop ${targetHeldItem.name}` : `loosening their grip on ${targetHeldItem.name}`) : "";
    logCombat(user, target, "shoved", appendMessage);
    return true;
  }

  /** spec_hitby(): true when the species dealt with what was thrown */
  specHitby(_AM: Atom, _H: Human): boolean {
    return false;
  }

  /** spec_attack_hand(): shields turn away anything but a helping hand, then the intent decides */
  specAttackHand(M: Human, H: Human) {
    if (M !== H && M.intent !== Intent.Help && H.checkShields(M, 0, e(M.name), "unarmed")) {
      logCombat(M, H, "attempted to touch");
      H.visibleMessage(`<span class='warning'>${e(M.name)} attempts to touch ${e(H.name)}!</span>`, `<span class='userdanger'>${e(M.name)} attempts to touch you!</span>`);
      return;
    }
    world.events.emit("mobAttackHand", M, H);
    switch (M.intent) {
      case Intent.Help:
        this.help(M, H);
        break;
      case Intent.Grab:
        this.grab(M, H);
        break;
      case Intent.Harm:
        this.harm(M, H);
        break;
      case Intent.Disarm:
        this.disarm(M, H);
        break;
    }
  }

  /** spec_attacked_by(): item-specific reactions based on species */
  specAttackedBy(I: Item, user: Living, affecting: Bodypart | null, H: Human): boolean {
    if (user !== H && H.checkShields(I, I.force, `the ${e(I.name)}`, "melee", I.armourPenetration)) return false;
    if (H.checkBlock()) {
      H.visibleMessage(`<span class='warning'>${e(H.name)} blocks ${e(I.name)}!</span>`, `<span class='userdanger'>You block ${e(I.name)}!</span>`);
      return false;
    }
    // Something went wrong. Maybe the limb is missing?
    if (!affecting) affecting = H.bodyparts[0];
    const hitArea = affecting.name;
    const defZone = affecting.bodyZone;
    let armorBlock = H.runArmorCheck(defZone, "melee", `<span class='notice'>Your armor has protected your ${hitArea}!</span>`, `<span class='warning'>Your armor has softened a hit to your ${hitArea}!</span>`, I.armourPenetration);
    // cap damage reduction at 90%
    armorBlock = Math.min(90, armorBlock);
    // to avoid runtimes on the forcesay checks at the bottom. Some items might delete themselves if you drop them
    const Iforce = I.force;
    const weakness = H.checkWeakness(I, user);
    this.applyDamage(I.force * weakness, I.damtype as DamageKind, defZone, armorBlock, H);
    H.sendItemAttackMessage(I, user, hitArea);
    // item force is zero
    if (!I.force) return false;
    // dismemberment, tried twice
    const probability = speciesHooks.dismembermentChance(I, affecting);
    if (prob(probability) || (H.hasTrait(Trait.EasyDismember) && prob(probability))) {
      if (affecting.dismember(I.damtype)) {
        speciesHooks.addMobBlood(I, H);
        H.getTurf()?.playSound(speciesHooks.dismemberSound(I), 80, true);
      }
    }
    let bloody = false;
    if (I.damtype === "brute" && I.force && prob(25 + I.force * 2)) {
      if (affecting.status === BODYPART_ORGANIC) {
        // Make the weapon bloody, not the person
        speciesHooks.addMobBlood(I, H);
        // blood spatter!
        if (prob(I.force * 2)) {
          bloody = true;
          const location = H.loc;
          if (location?.isTurf()) world.events.emit("addSplatterFloor", H, location, false);
          // people with TK won't get smeared with blood
          if (getDist(user, H) <= 1) speciesHooks.addMobBlood(user, H);
        }
      }
      // The original switches on the limb's name, which is never a zone: none of this ever happens
      switch (hitArea) {
        case "head":
          this.bluntHeadTrauma(I, user, H, armorBlock, bloody);
          break;
        case "chest":
          this.bluntChestTrauma(I, H, armorBlock, bloody);
          break;
      }
      if (Iforce > 10 || (Iforce >= 5 && prob(33))) void H.forcesay(HIT_APPENDS);
    }
    return true;
  }

  /** spec_attacked_by(): a blow to the head */
  private bluntHeadTrauma(I: Item, user: Living, H: Human, armorBlock: number, bloody: boolean) {
    if (!I.sharpness && armorBlock < 50) {
      if (prob(I.force)) {
        H.adjustOrganLoss("brain", 20);
        if (H.stat === Stat.Conscious) {
          H.visibleMessage(`<span class='danger'>${e(H.name)} is knocked senseless!</span>`, "<span class='userdanger'>You're knocked senseless!</span>");
          H.confused = Math.max(H.confused, 20);
          H.adjustBlurriness(10);
        }
        if (prob(10)) speciesHooks.gainTrauma(H, "/datum/brain_trauma/mild/concussion");
      } else H.adjustOrganLoss("brain", I.force * 0.2);
      // rev deconversion through blunt trauma
      if (H.mind && H.stat === Stat.Conscious && H !== user && prob(I.force + (100 - H.health) * 0.5)) speciesHooks.deconvertRevolutionary(H, user);
    }
    if (bloody) {
      if (H.slots.wear_mask) speciesHooks.addMobBlood(H.slots.wear_mask, H);
      if (H.slots.head) speciesHooks.addMobBlood(H.slots.head, H);
      if (H.slots.glasses && prob(33)) speciesHooks.addMobBlood(H.slots.glasses, H);
      H.updateIcon();
    }
  }

  /** spec_attacked_by(): a blow to the chest */
  private bluntChestTrauma(I: Item, H: Human, armorBlock: number, bloody: boolean) {
    if (H.stat === Stat.Conscious && !I.sharpness && armorBlock < 50 && prob(I.force)) {
      H.visibleMessage(`<span class='danger'>${e(H.name)} is knocked down!</span>`, "<span class='userdanger'>You're knocked down!</span>");
      applyEffectKnockdown(H, 60, armorBlock);
    }
    if (bloody) {
      if (H.slots.wear_suit) speciesHooks.addMobBlood(H.slots.wear_suit, H);
      if (H.slots.w_uniform) speciesHooks.addMobBlood(H.slots.w_uniform, H);
      H.updateIcon();
    }
  }

  /** apply_damage(): the species' and the physiology's modifiers, on a bodypart */
  applyDamage(damage: number, damagetype: DamageKind = "brute", defZone: string | Bodypart | null = null, blocked = 0, H: Human, forced = false, spreadDamage = false): boolean {
    world.events.emit("damageApplied", H, damagetype, damage, defZone);
    let hitPercent = (100 - (blocked + this.armor)) / 100;
    hitPercent = (hitPercent * (100 - H.physiology.damageResistance)) / 100;
    if (!damage || (!forced && hitPercent <= 0)) return false;
    let BP: Bodypart | null = null;
    if (!spreadDamage) {
      if (defZone && typeof defZone !== "string") BP = defZone;
      else {
        BP = H.getBodypart(checkZone(defZone ?? ranZone(null)));
        if (!BP) BP = H.bodyparts[0] ?? null;
      }
    }
    const P = H.physiology;
    const amount = (mod: number) => (forced ? damage : damage * hitPercent * mod);
    switch (damagetype) {
      case "brute": {
        H.damageoverlaytemp = 20;
        const damageAmount = amount(this.brutemod * P.bruteMod);
        if (BP) {
          if (BP.receiveDamage(damageAmount, 0)) H.updateIcon();
        } else H.adjustBruteLoss(damageAmount);
        break;
      }
      case "fire":
      case "burn": {
        H.damageoverlaytemp = 20;
        const damageAmount = amount(this.burnmod * P.burnMod);
        if (BP) {
          if (BP.receiveDamage(0, damageAmount)) H.updateIcon();
        } else H.adjustFireLoss(damageAmount);
        break;
      }
      case "tox":
        H.adjustToxLoss(amount(P.toxMod));
        break;
      case "oxy":
        H.adjustOxyLoss(amount(P.oxyMod));
        break;
      case "clone":
        H.adjustCloneLoss(amount(P.cloneMod));
        break;
      case "stamina": {
        const damageAmount = amount(P.staminaMod);
        if (BP) {
          if (BP.receiveDamage(0, 0, damageAmount)) H.updateStamina();
        } else H.adjustStaminaLoss(damageAmount);
        break;
      }
      case "brain":
        H.adjustOrganLoss("brain", amount(P.brainMod));
        break;
    }
    return true;
  }

  /** on_hit(): called when hit by a projectile */
  onHit(P: Projectile, H: Human) {
    // overwritten by plants/pods
    if (P.type === "/obj/item/projectile/energy/floramut" || P.type === "/obj/item/projectile/energy/florayield") H.showMessage("<span class='notice'>The radiation beam dissipates harmlessly through your body.</span>");
  }

  /** bullet_act(): called before a projectile hit */
  bulletAct(_P: Projectile, _H: Human): BulletAct | null {
    return null;
  }


  // ---- breathing ----
  /** breathe(): true when the species breathes for itself */
  breathe(H: Human): boolean {
    return H.hasTrait(Trait.NoBreath);
  }

  /** handle_environment() */
  handleEnvironment(environment: { temperature: number; pressure(): number } | null, H: Human) {
    if (!environment) return;
    if (H.loc?.isType("/obj/machinery/atmospherics/components/unary/cryo_cell")) return;
    const locTemp = H.getTemperature(environment);
    // Body temperature is adjusted in two parts: first there your body tries to naturally preserve homeostasis
    // (shivering/sweating), then it reacts to the surrounding environment
    // If you're on fire, you do not heat up or cool down based on surrounding gases
    if (!H.onFire) {
      const natural = H.stat !== Stat.Dead ? H.naturalBodytemperatureStabilization() : 0;
      let thermalProtection = 1;
      // Place is colder than we are
      if (locTemp < H.bodytemperature) {
        thermalProtection -= H.getColdProtection(locTemp);
        // we're cold, insulation helps us retain body heat and will reduce the heat we lose to the environment
        if (H.bodytemperature < BODYTEMP_NORMAL) H.adjustBodytemperature((thermalProtection + 1) * natural + Math.max((thermalProtection * (locTemp - H.bodytemperature)) / BODYTEMP_COLD_DIVISOR, BODYTEMP_COOLING_MAX));
        // we're sweating, insulation hinders our ability to reduce heat - and it will reduce the amount of cooling you get from the environment
        else H.adjustBodytemperature(natural * (1 / (thermalProtection + 1)) + Math.max((thermalProtection * (locTemp - H.bodytemperature) + BODYTEMP_NORMAL - H.bodytemperature) / BODYTEMP_COLD_DIVISOR, BODYTEMP_COOLING_MAX));
      }
    }
    // Place is hotter than we are
    if (locTemp > H.bodytemperature) {
      const natural = H.stat !== Stat.Dead ? H.naturalBodytemperatureStabilization() : 0;
      const thermalProtection = 1 - H.getHeatProtection(locTemp);
      // and we're cold, insulation enhances our ability to retain body heat but reduces the heat we get from the environment
      if (H.bodytemperature < BODYTEMP_NORMAL) H.adjustBodytemperature((thermalProtection + 1) * natural + Math.min((thermalProtection * (locTemp - H.bodytemperature)) / BODYTEMP_HEAT_DIVISOR, BODYTEMP_HEATING_MAX));
      // we're sweating, insulation hinders out ability to reduce heat - but will reduce the amount of heat we get from the environment
      else H.adjustBodytemperature(natural * (1 / (thermalProtection + 1)) + Math.min((thermalProtection * (locTemp - H.bodytemperature)) / BODYTEMP_HEAT_DIVISOR, BODYTEMP_HEATING_MAX));
    }
    // +/- 50 degrees from 310K is the 'safe' zone, where no damage is dealt
    if (H.bodytemperature > BODYTEMP_HEAT_DAMAGE_LIMIT && !H.hasTrait(Trait.ResistHeat)) {
      // Body temperature is too hot
      speciesHooks.clearMoodEvent(H, "cold");
      speciesHooks.addMoodEvent(H, "hot", "/datum/mood_event/hot");
      let burnDamage: number;
      let firemodifier = H.fireStacks / 50;
      if (H.onFire) burnDamage = Math.max(logBase(2 - firemodifier, H.bodytemperature - BODYTEMP_NORMAL) - 5, 0);
      else {
        firemodifier = Math.min(firemodifier, 0);
        // this can go below 5 at log 2.5
        burnDamage = Math.max(logBase(2 - firemodifier, H.bodytemperature - BODYTEMP_NORMAL) - 5, 0);
      }
      if (burnDamage) {
        if (burnDamage <= 2) H.throwAlert("temp", "/obj/screen/alert/hot", 1);
        else if (burnDamage <= 4) H.throwAlert("temp", "/obj/screen/alert/hot", 2);
        else H.throwAlert("temp", "/obj/screen/alert/hot", 3);
      }
      burnDamage = burnDamage * this.heatmod * H.physiology.heatMod;
      // 40% for level 3 damage on humans; the original divides the prob() result, so it screams whenever the roll lands
      if (H.stat < Stat.Unconscious && (Number(prob(burnDamage)) * 10) / 4) H.emote("scream");
      H.applyDamage(burnDamage, "burn", null, 0, false, true);
    } else if (H.bodytemperature < BODYTEMP_COLD_DAMAGE_LIMIT && !H.hasTrait(Trait.ResistCold)) {
      speciesHooks.clearMoodEvent(H, "hot");
      speciesHooks.addMoodEvent(H, "cold", "/datum/mood_event/cold");
      const coldmod = this.coldmod * H.physiology.coldMod;
      if (H.bodytemperature >= 200) {
        H.throwAlert("temp", "/obj/screen/alert/cold", 1);
        H.applyDamage(COLD_DAMAGE_LEVEL_1 * coldmod, "burn");
      } else if (H.bodytemperature >= 120) {
        H.throwAlert("temp", "/obj/screen/alert/cold", 2);
        H.applyDamage(COLD_DAMAGE_LEVEL_2 * coldmod, "burn");
      } else {
        H.throwAlert("temp", "/obj/screen/alert/cold", 3);
        H.applyDamage(COLD_DAMAGE_LEVEL_3 * coldmod, "burn");
      }
    } else {
      H.clearAlert("temp");
      speciesHooks.clearMoodEvent(H, "cold");
      speciesHooks.clearMoodEvent(H, "hot");
    }
    const pressure = environment.pressure();
    // Returns how much pressure actually affects the mob
    const adjustedPressure = H.calculateAffectingPressure(pressure);
    if (adjustedPressure >= HAZARD_HIGH_PRESSURE) {
      if (!H.hasTrait(Trait.ResistHighPressure)) {
        H.adjustBruteLoss(Math.min((adjustedPressure / HAZARD_HIGH_PRESSURE - 1) * PRESSURE_DAMAGE_COEFFICIENT, MAX_HIGH_PRESSURE_DAMAGE) * H.physiology.pressureMod);
        H.throwAlert("pressure", "/obj/screen/alert/highpressure", 2);
      } else H.clearAlert("pressure");
    } else if (adjustedPressure >= WARNING_HIGH_PRESSURE) H.throwAlert("pressure", "/obj/screen/alert/highpressure", 1);
    else if (adjustedPressure >= WARNING_LOW_PRESSURE) H.clearAlert("pressure");
    else if (adjustedPressure >= HAZARD_LOW_PRESSURE) H.throwAlert("pressure", "/obj/screen/alert/lowpressure", 1);
    else if (H.hasTrait(Trait.ResistLowPressure)) H.clearAlert("pressure");
    else {
      H.adjustBruteLoss(LOW_PRESSURE_DAMAGE * H.physiology.pressureMod);
      H.throwAlert("pressure", "/obj/screen/alert/lowpressure", 2);
    }
  }

  // ---- fire ----
  /** handle_fire(): true when the fire doesn't touch them */
  handleFire(H: Human, noProtection = false): boolean {
    if (!this.canIgniteMob(H)) return true;
    if (!H.onFire) return false;
    // the fire tries to damage the exposed clothes and items
    const burningItems: Item[] = [];
    const obscured = H.checkObscuredSlots(true);
    const S = H.slots;
    // HEAD
    if (S.glasses && !obscured.includes("glasses")) burningItems.push(S.glasses);
    if (S.wear_mask && !obscured.includes("wear_mask")) burningItems.push(S.wear_mask);
    if (S.neck && !obscured.includes("neck")) burningItems.push(S.neck);
    if (S.ears && !obscured.includes("ears")) burningItems.push(S.ears);
    if (S.head) burningItems.push(S.head);
    // CHEST
    if (S.w_uniform && !obscured.includes("w_uniform")) burningItems.push(S.w_uniform);
    if (S.wear_suit) burningItems.push(S.wear_suit);
    // ARMS & HANDS
    let armClothes: Item | null = null;
    if (S.gloves && !obscured.includes("gloves")) armClothes = S.gloves;
    else if (S.wear_suit && (S.wear_suit.bodyPartsCovered & BodyCover.Hands || S.wear_suit.bodyPartsCovered & BodyCover.Arms)) armClothes = S.wear_suit;
    else if (S.w_uniform && (S.w_uniform.bodyPartsCovered & BodyCover.Hands || S.w_uniform.bodyPartsCovered & BodyCover.Arms)) armClothes = S.w_uniform;
    if (armClothes && !burningItems.includes(armClothes)) burningItems.push(armClothes);
    // LEGS & FEET
    let legClothes: Item | null = null;
    if (S.shoes && !obscured.includes("shoes")) legClothes = S.shoes;
    else if (S.wear_suit && (S.wear_suit.bodyPartsCovered & BodyCover.Feet || S.wear_suit.bodyPartsCovered & BodyCover.Legs)) legClothes = S.wear_suit;
    else if (S.w_uniform && (S.w_uniform.bodyPartsCovered & BodyCover.Feet || S.w_uniform.bodyPartsCovered & BodyCover.Legs)) legClothes = S.w_uniform;
    if (legClothes && !burningItems.includes(legClothes)) burningItems.push(legClothes);
    // damage taken is reduced to 2% of this value by fire_act()
    for (const I of burningItems) I.fireAct(H.fireStacks * 50, 0);
    const thermalProtection = H.getThermalProtection();
    if (thermalProtection >= FIRE_IMMUNITY_MAX_TEMP_PROTECT && !noProtection) return false;
    if (thermalProtection >= FIRE_SUIT_MAX_TEMP_PROTECT && !noProtection) H.adjustBodytemperature(11);
    else {
      H.adjustBodytemperature(BODYTEMP_HEATING_MAX + H.fireStacks * 12);
      speciesHooks.addMoodEvent(H, "on_fire", "/datum/mood_event/on_fire");
    }
    return false;
  }

  /** CanIgniteMob() */
  canIgniteMob(H: Human): boolean {
    return !H.hasTrait(Trait.NoFire);
  }

  /** ExtinguishMob(): true when the species put them out itself */
  extinguishMob(_H: Human): boolean {
    return false;
  }

  // ---- stun ----
  /** spec_stun() */
  specStun(H: Human, amount: number): number {
    return this.stunmod * H.physiology.stunMod * amount;
  }

  // ---- space move ----
  /** space_move() */
  spaceMove(_H: Human): boolean {
    return false;
  }

  /** negates_gravity() */
  negatesGravity(_H: Human): boolean {
    return false;
  }

  // ---- tail wagging ----
  /** can_wag_tail() */
  canWagTail(_H: Human): boolean {
    return false;
  }

  /** is_wagging_tail() */
  isWaggingTail(_H: Human): boolean {
    return false;
  }

  /** start_wagging_tail() */
  startWaggingTail(_H: Human) {}

  /** stop_wagging_tail() */
  stopWaggingTail(_H: Human) {}

  // ---- signals the species registers on its body ----
  /** COMSIG_ATOM_EMP_ACT */
  onEmp(_H: Human, _severity: number) {}

  /** COMSIG_ATOM_EMAG_ACT: true when it did something */
  onEmag(_H: Human, _user: Mob | null): boolean {
    return false;
  }
}

/** OBESITY: the source of the fat trait */
const OBESITY = "obesity";
/** SLOWS_WHILE_IN_HAND */
const SLOWS_WHILE_IN_HAND = 1 << 10;

/** carbon/get_flightpack(): the flightpack on their back */
function getFlightpack(C: Human) {
  const F = C.slots.back;
  return F?.isType("/obj/item/flightpack") ? (F as Item & { flight: boolean; boost: boolean; brake: boolean; boostSpeed: number }) : null;
}

/** apply_effect(effect, EFFECT_KNOCKDOWN, blocked) */
function applyEffectKnockdown(L: Living, effect: number, blocked: number) {
  const hitPercent = (100 - blocked) / 100;
  if (!effect || hitPercent <= 0) return;
  L.knockdown(effect * hitPercent);
}

/** get_dist() */
function getDist(a: Atom, b: Atom): number {
  const A = a.getTurf();
  const B = b.getTurf();
  if (!A || !B || A.z !== B.z) return Infinity;
  return Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y));
}

/** log(base, x) */
function logBase(base: number, x: number) {
  return Math.log(x) / Math.log(base);
}

/** log_combat() */
function logCombat(user: Mob, target: Mob, what: string, addition = "") {
  log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} ${what} ${target.userkey ?? "npc"}/${target.name}${addition ? ` ${addition}` : ""}`);
}

/** mutant_bodyparts_layertext(): sprite accessories are per-layer without that layer's number in their sprite name */
function mutantBodypartsLayertext(layer: MobLayer) {
  switch (layer) {
    case MobLayer.BodyBehind:
      return "BEHIND";
    case MobLayer.BodyAdj:
      return "ADJ";
    default:
      return "FRONT";
  }
}

/** The sprite accessory list each mutant bodypart is drawn from, and the feature it's chosen by */
const MUTANT_BODYPART_LISTS: Readonly<Record<string, readonly [kind: string, feature: string]>> = {
  tail_lizard: ["tails/lizard", "tail_lizard"],
  waggingtail_lizard: ["tails_animated/lizard", "tail_lizard"],
  tail_human: ["tails/human", "tail_human"],
  waggingtail_human: ["tails_animated/human", "tail_human"],
  spines: ["spines", "spines"],
  waggingspines: ["spines_animated", "spines"],
  snout: ["snouts", "snout"],
  frills: ["frills", "frills"],
  horns: ["horns", "horns"],
  ears: ["ears", "ears"],
  body_markings: ["body_markings", "body_markings"],
  wings: ["wings", "wings"],
  wingsopen: ["wings_open", "wings"],
  legs: ["legs", "legs"],
  caps: ["caps", "caps"],
};
/** The sprite accessory a mutant bodypart is drawn with */
function mutantBodypartAccessory(bodypart: string, features: Record<string, string>) {
  const list = MUTANT_BODYPART_LISTS[bodypart];
  return list ? spriteAccessory(list[0], features[list[1]]) : null;
}
/** The sprite accessory list a feature is chosen from in character setup */
export function featureAccessoryKind(feature: string): string | null {
  return MUTANT_BODYPART_LISTS[feature]?.[0] ?? null;
}

/** center_image(): an image bigger than a tile, centred on it */
function centerImage(o: Overlay, x: number, y: number) {
  if (x !== 32) o.px = (o.px ?? 0) - (x - 32) / 2;
  if (y !== 32) o.py = (o.py ?? 0) - (y - 32) / 2;
}

// ---- the registry ----
/** One of each species type, for what asks about a species without a body (character setup, the mirrors) */
let prototypes: Map<string, Species> | null = null;
function speciesPrototypes(): Map<string, Species> {
  if (!prototypes) {
    prototypes = new Map();
    for (const type of [...subtypesOf("/datum/species"), ...PORT_TYPES]) prototypes.set(type, new (classOf(type))(type));
  }
  return prototypes;
}
/** The /datum/species types */
export function speciesTypes(): string[] {
  return [...speciesPrototypes().keys()];
}
/** The species type with this id (the first, for ids subtypes share) */
export function speciesTypeOf(id: string): string | null {
  for (const [type, S] of speciesPrototypes()) if (S.id === id) return type;
  return null;
}
/** new /datum/species/X: a species datum for a body, by type or by id */
export function newSpecies(typeOrId: string): Species {
  const type = typeOrId.startsWith("/datum/species") ? typeOrId : (speciesTypeOf(typeOrId) ?? "/datum/species/human");
  return new (classOf(type))(type);
}
/** A species by id, not for a body */
export function getSpecies(id: string): Species {
  const type = speciesTypeOf(id) ?? "/datum/species/human";
  return speciesPrototypes().get(type)!;
}
/** Every species, one per type */
export function allSpecies(): Species[] {
  return [...speciesPrototypes().values()];
}
/** GLOB.roundstart_races: every species type that passes check_roundstart_eligible(), humans if none */
export function roundstartRaces(): Species[] {
  const list = allSpecies().filter((S) => S.checkRoundstartEligible());
  return list.length ? list : [getSpecies("human")];
}
export function isRoundstartRace(id: string) {
  return roundstartRaces().some((s) => s.id === id);
}

// ---- species_types/humans.dm ----
/** /datum/species/human */
export class HumanSpecies extends Species {
  override languages = ["sol_common"];
  /** Pure humans are always allowed in all roles */
  override qualifiesForRank(): boolean {
    return true;
  }
}
registerSpecies("/datum/species/human", HumanSpecies);

// ---- species_types/lizardpeople.dm ----
/** /datum/species/lizard */
export class LizardSpecies extends Species {
  override afterEquipJob(jobTitle: string | null, H: Human) {
    super.afterEquipJob(jobTitle, H);
    H.grantLanguage("draconic");
  }
  override randomName(gender: string, unique = false, lastname: string | null = null): string {
    if (unique) return randomUniqueLizardName(gender);
    let randname = lizardName(gender);
    if (lastname) randname += ` ${lastname}`;
    return randname;
  }
  /** I wag in death */
  override specDeath(_gibbed: boolean, H: Human) {
    if (H) this.stopWaggingTail(H);
  }
  override specStun(H: Human, amount: number): number {
    if (H) this.stopWaggingTail(H);
    return super.specStun(H, amount);
  }
  override canWagTail(_H: Human): boolean {
    return this.mutantBodyparts.includes("tail_lizard") || this.mutantBodyparts.includes("waggingtail_lizard");
  }
  override isWaggingTail(_H: Human): boolean {
    return this.mutantBodyparts.includes("waggingtail_lizard");
  }
  override startWaggingTail(H: Human) {
    if (this.mutantBodyparts.includes("tail_lizard")) {
      this.removeBodypart("tail_lizard", "spines");
      this.addBodypart("waggingtail_lizard", "waggingspines");
    }
    H.updateIcon();
  }
  override stopWaggingTail(H: Human) {
    if (this.mutantBodyparts.includes("waggingtail_lizard")) {
      this.removeBodypart("waggingtail_lizard", "waggingspines");
      this.addBodypart("tail_lizard", "spines");
    }
    H.updateIcon();
  }
  /** mutant_bodyparts -= */
  protected removeBodypart(...parts: string[]) {
    this.mutantBodyparts = this.mutantBodyparts.filter((p) => !parts.includes(p));
  }
  /** mutant_bodyparts |= */
  protected addBodypart(...parts: string[]) {
    for (const p of parts) if (!this.mutantBodyparts.includes(p)) this.mutantBodyparts.push(p);
  }
}
registerSpecies("/datum/species/lizard", LizardSpecies);

// ---- species_types/squidpeople.dm ----
/** /datum/species/squid */
class SquidSpecies extends Species {
  override languages = ["squipple"];
  override qualifiesForRank(): boolean {
    return true;
  }
  override randomName(gender: string, unique = false, lastname: string | null = null): string {
    if (unique) return randomUniqueSquidName(gender);
    let randname = squidName(gender);
    if (lastname) randname += ` ${lastname}`;
    return randname;
  }
}
registerSpecies("/datum/species/squid", SquidSpecies);

// ---- species_types/plasmamen.dm ----
/** The envirosuit outfit each job gets (before_equip_job()) */
const PLASMAMAN_OUTFITS: Readonly<Record<string, string>> = {
  Chaplain: "chaplain", Curator: "curator", Janitor: "janitor", Botanist: "botany", Bartender: "bar", Lawyer: "bar", Cook: "chef",
  "Security Officer": "security", Detective: "detective", Warden: "warden", "Cargo Technician": "cargo", Quartermaster: "cargo",
  "Shaft Miner": "mining", "Medical Doctor": "medical", Chemist: "chemist", Geneticist: "genetics", Roboticist: "robotics",
  Virologist: "viro", Scientist: "science", "Station Engineer": "engineering", "Atmospheric Technician": "atmospherics", Mime: "mime", Clown: "clown",
};
/** /datum/species/plasmaman */
class PlasmamanSpecies extends Species {
  /** If the bones themselves are burning clothes won't help you much */
  internalFire = false;
  override specLife(H: Human) {
    const environment = speciesHooks.environment(H);
    let atmosSealed = false;
    const suit = H.slots.wear_suit;
    const head = H.slots.head;
    if (suit && head && suit.isType("/obj/item/clothing") && head.isType("/obj/item/clothing") && (suit as WornClothing).clothingFlags & (head as WornClothing).clothingFlags & STOPSPRESSUREDAMAGE) atmosSealed = true;
    if ((!H.slots.w_uniform?.isType("/obj/item/clothing/under/plasmaman") || !head?.isType("/obj/item/clothing/head/helmet/space/plasmaman")) && !atmosSealed) {
      // Same threshhold that extinguishes fire
      if (environment && environment.totalMoles() && environment.get("o2") >= 1) {
        H.adjustFireStacks(0.5);
        if (!H.onFire && H.fireStacks > 0) H.visibleMessage(`<span class='danger'>${e(H.name)}'s body reacts with the atmosphere and bursts into flames!</span>`, "<span class='userdanger'>Your body reacts with the atmosphere and bursts into flame!</span>");
        H.igniteMob();
        this.internalFire = true;
      }
    } else if (H.fireStacks) {
      const P = H.slots.w_uniform as (Item & { autoExtinguish?(H: Human): void }) | null;
      if (P?.isType("/obj/item/clothing/under/plasmaman")) {
        P.autoExtinguish?.(H);
        this.internalFire = false;
      }
    } else this.internalFire = false;
    H.updateIcon();
  }
  override handleFire(H: Human, noProtection = false): boolean {
    if (this.internalFire) noProtection = true;
    return super.handleFire(H, noProtection);
  }
  override beforeEquipJob(jobTitle: string | null, H: Human, visualsOnly = false) {
    const sub = jobTitle ? PLASMAMAN_OUTFITS[jobTitle] : undefined;
    speciesHooks.equipOutfit(H, sub ? `/datum/outfit/plasmaman/${sub}` : "/datum/outfit/plasmaman", visualsOnly);
    H.internal = H.held[1];
    H.updateHud();
  }
  override randomName(_gender: string, unique = false, lastname: string | null = null): string {
    if (unique) return randomUniquePlasmamanName();
    let randname = plasmamanName();
    if (lastname) randname += ` ${lastname}`;
    return randname;
  }
  override handleChemicals(chem: Reagent, H: Human): boolean {
    super.handleChemicals(chem, H);
    if (chem.type === "/datum/reagent/consumable/milk") {
      if (chem.volume >= 6) {
        H.reagents.remove(chem.type, chem.volume - 5);
        H.toChat("<span class='warning'>The excess milk is dripping off your bones!</span>");
      }
      healBodypartDamage(H, 1.5, 0, 0);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    if (chem.type === "/datum/reagent/toxin/bonehurtingjuice") {
      H.adjustBruteLoss(0.5, false);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    return false;
  }
}
/** STOPSPRESSUREDAMAGE */
const STOPSPRESSUREDAMAGE = 1 << 1;
registerSpecies("/datum/species/plasmaman", PlasmamanSpecies);

// ---- species_types/flypeople.dm ----
/** /datum/species/fly */
class FlySpecies extends Species {
  /** The second handle_chemicals() replaces the first, so pest killer is like any other reagent */
  override handleChemicals(chem: Reagent, H: Human): boolean {
    if (chem.isType("/datum/reagent/consumable") && (chem as Reagent & { nutrimentFactor: number }).nutrimentFactor > 0) {
      const pos = H.getTurf();
      H.vomit(0, false, false, 2, true);
      pos?.playSound("sound/effects/splat.ogg", 50, true);
      H.visibleMessage(`<span class='danger'>${e(H.name)} vomits on the floor!</span>`, "<span class='userdanger'>You throw up on the floor!</span>");
    }
    return super.handleChemicals(chem, H);
  }
  override checkSpeciesWeakness(weapon: Item): number {
    // Flyswatters deal 30x damage to flypeople
    return weapon.isType("/obj/item/melee/flyswatter") ? 29 : 0;
  }
}
registerSpecies("/datum/species/fly", FlySpecies);

// ---- species_types/podpeople.dm ----
/** /datum/species/pod */
class PodSpecies extends Species {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    for (const f of ["plants", "vines"]) if (!C.faction.includes(f)) C.faction.push(f);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    C.faction = C.faction.filter((f) => f !== "plants" && f !== "vines");
  }
  override specLife(H: Human) {
    if (H.stat === Stat.Dead) return;
    // how much light there is in the place, affects receiving nutrition and healing; else, there's considered to be no light
    if (H.loc?.isTurf()) {
      const T = H.loc as Turf;
      const lightAmount = Math.min(1, getLumcount(T)) - 0.5;
      H.adjustNutrition(lightAmount * 10);
      if (H.nutrition > NUTRITION_LEVEL_ALMOST_FULL) H.setNutrition(NUTRITION_LEVEL_ALMOST_FULL);
      // if there's enough light, heal
      if (lightAmount > 0.2) {
        healOverallDamage(H, 1, 1, 0, BODYPART_ORGANIC);
        H.adjustToxLoss(-1);
        H.adjustOxyLoss(-1);
      }
    }
    if (H.nutrition < NUTRITION_LEVEL_STARVING + 50) takeOverallDamage(H, 2, 0);
  }
  override handleChemicals(chem: Reagent, H: Human): boolean {
    if (chem.type === "/datum/reagent/toxin/plantbgone") {
      H.adjustToxLoss(3);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    return false;
  }
  override onHit(P: Projectile, H: Human) {
    if (P.type === "/obj/item/projectile/energy/floramut") {
      if (prob(15)) {
        H.radAct(rand(30, 80));
        H.paralyze(100);
        H.visibleMessage(`<span class='warning'>${e(H.name)} writhes in pain as ${pTheir(H)} vacuoles boil.</span>`, "<span class='userdanger'>You writhe in pain as your vacuoles boil!</span>", "<span class='italics'>You hear the crunching of leaves.</span>");
        if (prob(80)) speciesHooks.easyRandmut(H, NEGATIVE + MINOR_NEGATIVE);
        else speciesHooks.easyRandmut(H, POSITIVE);
        speciesHooks.randmuti(H);
        speciesHooks.domutcheck(H);
      } else {
        H.adjustFireLoss(rand(5, 15));
        H.showMessage("<span class='userdanger'>The radiation beam singes you!</span>");
      }
    } else if (P.type === "/obj/item/projectile/energy/florayield") H.setNutrition(Math.min(H.nutrition + 30, NUTRITION_LEVEL_FULL));
  }
}
registerSpecies("/datum/species/pod", PodSpecies);

// ---- species_types/skeletons.dm ----
/** Halloween: the skeletons and zombies may be picked */
export const holidayHooks = {
  isHalloween: () => false,
};
/** /datum/species/skeleton */
class SkeletonSpecies extends Species {
  override checkRoundstartEligible(): boolean {
    return holidayHooks.isHalloween() || super.checkRoundstartEligible();
  }
  /** Can still metabolize milk through meme magic */
  override handleChemicals(chem: Reagent, H: Human): boolean {
    super.handleChemicals(chem, H);
    if (chem.type === "/datum/reagent/consumable/milk") {
      if (chem.volume >= 6) {
        H.reagents.remove(chem.type, chem.volume - 5);
        H.toChat("<span class='warning'>The excess milk is dripping off your bones!</span>");
      }
      healBodypartDamage(H, 1, 1, 0);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    if (chem.type === "/datum/reagent/toxin/bonehurtingjuice") {
      H.adjustBruteLoss(0.5, false);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    return false;
  }
}
registerSpecies("/datum/species/skeleton", SkeletonSpecies);

// ---- species_types/zombies.dm ----
/** /datum/species/zombie */
export class ZombieSpecies extends Species {
  override checkRoundstartEligible(): boolean {
    return holidayHooks.isHalloween() || super.checkRoundstartEligible();
  }
}
registerSpecies("/datum/species/zombie", ZombieSpecies);

// ---- species_types/abductors.dm ----
/** /datum/species/abductor */
class AbductorSpecies extends Species {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    speciesHooks.abductorHud(C, true);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    speciesHooks.abductorHud(C, false);
  }
}
registerSpecies("/datum/species/abductor", AbductorSpecies);

