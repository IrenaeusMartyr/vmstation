// species. Humans, lizards, plasmamen, the works. Ported from code/modules/mob/living/carbon/human/species_types
// each species is a plain object with some numbers and a couple hooks. No 40-level inheritance tree today
import type { Overlay } from "@vmstation/shared";
import type { Human, SlotName } from "./human";
import type { Item } from "../../engine/item";
import { accessories } from "./appearance_data";
import { Trait } from "../../engine/traits";
import { namesFile } from "../strings";
import { pick } from "../util";
import { settings } from "../../config";

export interface Species {
  id: string;
  name: string;
  /** Prefix for limb sprites in human_parts(_greyscale).dmi */
  limbsId: string;
  /** Limbs are greyscale and get tinted */
  greyscale: boolean;
  useSkinTone: boolean;
  fixedColor?: string;
  /** Has male/female body sprites */
  sexes: boolean;
  hasHair: boolean;
  hasEyes: boolean;
  /** languages this species knows on top of the mob's language holder (Galactic Common) */
  languages: string[];
  /** Language selected by default, like the ashwalker spawner selecting Draconic */
  defaultLanguage?: string;
  attackVerb: string;
  attackSounds: string[];
  missSound: string;
  punchDamageLow: number;
  punchDamageHigh: number;
  punchStunThreshold: number;
  speedMod: number;
  /** Damage multipliers */
  bruteMod: number;
  burnMod: number;
  noUniformNeeded?: boolean;
  traits: Trait[];
  /** Body tinted with the player's mutant colour instead of a skin tone (lizards) */
  useMutantColor?: boolean;
  /** Stuff they can't wear (lizards with digitigrade legs and shoes etc) */
  canWear(slot: SlotName, item: Item): boolean;
  extraOverlays?(h: Human): Overlay[];
  onGain?(h: Human): void;
  /** on_species_loss() */
  onLose?(h: Human): void;
  /** spec_death(): return true if the body is gone (sand, glass) */
  onDeath?(h: Human): boolean | void;
  /** deathsound: played with the death gasp */
  deathsound?: string;
  /** The species' own armour, on every zone (golems) */
  armor?: number;
  life?(h: Human, seconds: number): void;
  /** Vertical sprite scale */
  scaleY?: number;
  /** Sheet the limb sprites come from, when it isn't human_parts(_greyscale) (lava dwarfs) */
  limbsIcon?: string;
  /** The limb sheet has no separate hand sprites, the arms include them */
  noHandSprites?: boolean;
  /** face_y_offset / hair_y_offset: eyes and lips, hair and beards sit lower on short bodies. The original left beards
   * where they were, which floats them above a dwarf's head, so beards take the hair offset here */
  faceYOffset?: number;
  hairYOffset?: number;
  /** NO_UNDERWEAR */
  noUnderwear?: boolean;
  /** coldmod / heatmod: temperature damage multipliers */
  coldMod?: number;
  heatMod?: number;
  /** mutant_organs: extra organs the species grows (the lava dwarf's alcohol vessel) */
  mutantOrgans?: string[];
  /** A line under the name when someone examines one (lava dwarfs) */
  examineText?: string;
  /** mutanteyes: the eyes a body of this species gets */
  mutantEyes?: string;
  /** Text shown in the char setup */
  /** Original special_step_sounds: footsteps that replace the floor's */
  stepSounds?: string[];
  /** May be a head of staff when enforceHumanAuthority is on (species/qualifies_for_rank) */
  qualifiesForCommand?: boolean;
  /** Original random_name: species with their own naming scheme */
  randomName?(gender: string): string;
  /** attack_type: what their punches do (ethereals burn) */
  attackType?: "brute" | "burn";
  /** siemens_coeff: how much of a shock gets through */
  siemensCoeff?: number;
  /** mutantstomach: the stomach a body of this species gets */
  mutantStomach?: string;
  /** The body colour, when it isn't fixed or the mutant colour (an ethereal's glow) */
  bodyColor?(h: Human): string | undefined;
  /** COMSIG_ATOM_EMP_ACT on the body */
  onEmp?(h: Human, severity: number): void;
  /** COMSIG_ATOM_EMAG_ACT on the body: return true if something happened */
  onEmag?(h: Human, user: import("../../engine/mob").Mob | null): boolean;
}

const PUNCH_SOUNDS = ["sound/weapons/punch1.ogg", "sound/weapons/punch2.ogg", "sound/weapons/punch3.ogg", "sound/weapons/punch4.ogg"];

export function speciesBase(over: Partial<Species> & { id: string; name: string }): Species {
  return base(over);
}
/** Other modules add species of their own (golems) */
export function addSpecies(s: Species) {
  SPECIES[s.id] = s;
}
function base(over: Partial<Species> & { id: string; name: string }): Species {
  return {
    limbsId: over.id,
    greyscale: true,
    useSkinTone: false,
    sexes: true,
    hasHair: false,
    hasEyes: true,
    languages: [],
    attackVerb: "punch",
    attackSounds: PUNCH_SOUNDS,
    missSound: "sound/weapons/punchmiss.ogg",
    punchDamageLow: 1,
    punchDamageHigh: 10,
    punchStunThreshold: 9,
    speedMod: 0,
    bruteMod: 1,
    burnMod: 1,
    traits: [],
    canWear: () => true,
    ...over,
  };
}

const SPECIES: Record<string, Species> = {};
function add(s: Species) {
  SPECIES[s.id] = s;
}

add(base({
  id: "human",
  qualifiesForCommand: true,
  name: "Human",
  useSkinTone: true,
  hasHair: true,
  // Humans get sol common, the language of earth. Nobody else gets it, very exclusive club
  languages: ["sol_common"],
}));

add(base({
  id: "lizard",
  name: "Lizardperson",
  deathsound: "sound/voice/lizard/deathsound.ogg",
  fixedColor: "#66cc66",
  useMutantColor: true,
  sexes: true,
  hasHair: false,
  languages: ["draconic"],
  attackVerb: "slash",
  attackSounds: ["sound/weapons/slash.ogg"],
  missSound: "sound/weapons/slashmiss.ogg",
  traits: [],
  // Lizard parts from the char setup (issue #25: the original char creator mangled these)
  extraOverlays: (h) => lizardParts(h),
  life: (h) => {
    // Cold blooded: they get slow in the cold. The original made this way too harsh, this is chill ()
    if (h.bodytemperature < 280) h.confused = Math.max(h.confused, 1);
  },
}));

add(base({
  id: "squid",
  languages: ["squipple"],
  name: "Squidperson",
  fixedColor: "#b8dfda",
  useMutantColor: true,
  hasHair: false,
  // Original squidpeople: tentacles instead of feet, so no shoes, and wet floors don't bother them
  traits: [Trait.NoSlipWater],
  stepSounds: ["sound/effects/footstep/squidwalk1.ogg", "sound/effects/footstep/squidwalk2.ogg"],
  canWear: (slot) => slot !== "shoes",
  randomName: (gender) => {
    const n = gender === "female" ? namesFile("squid_female") : namesFile("squid_male");
    return `${pick(n)}-${pick(n)}`.replace(/^./, (c) => c.toUpperCase());
  },
}));

add(base({
  id: "plasmaman",
  name: "Plasmaman",
  greyscale: false,
  sexes: false,
  hasEyes: false,
  languages: [],
  traits: [Trait.NoHunger, Trait.RadImmune],
  bruteMod: 1.5,
  // Plasmaman QoL (issue #3): the envirosuit puts you out when you catch fire, a few times per suit
  life: (h) => {
    const suit = h.slots.w_uniform as any;
    if (h.onFire && suit?.isType?.("/obj/item/clothing/under/plasmaman")) {
      suit.extinguishesLeft = suit.extinguishesLeft ?? 5;
      if (suit.extinguishesLeft > 0) {
        suit.extinguishesLeft--;
        h.extinguish();
        h.visibleMessage(`<span class='warning'>${h.name}'s suit automatically extinguishes them!</span>`);
      }
    }
  },
}));

add(base({
  id: "fly",
  name: "Flyperson",
  greyscale: false,
  sexes: false,
  hasHair: false,
  languages: [],
}));

add(base({
  id: "pod",
  name: "Podperson",
  fixedColor: "#59ce00",
  hasHair: true,
  languages: [],
  life: (h, seconds) => {
    // Photosynthesis! Heal a bit in the light. Lighting is client side so we use the area lights
    const t = h.getTurf();
    if (t && t.area.lightswitch && t.area.powerLight) {
      h.nutrition = Math.min(450, h.nutrition + 1 * seconds);
      if (h.nutrition > 400) {
        h.adjustBruteLoss(-0.5 * seconds);
        h.adjustFireLoss(-0.5 * seconds);
        h.adjustToxLoss(-0.5 * seconds);
        h.adjustOxyLoss(-0.5 * seconds);
      }
    } else if (h.nutrition < 200) h.adjustBruteLoss(1);
  },
}));

add(base({
  id: "skeleton",
  name: "Skeleton",
  greyscale: false,
  sexes: false,
  hasEyes: false,
  traits: [Trait.NoBreath, Trait.NoHunger, Trait.RadImmune, Trait.PiercImmune],
  languages: [],
}));

add(base({
  id: "zombie",
  name: "High-Functioning Zombie",
  greyscale: false,
  sexes: false,
  hasEyes: false,
  traits: [Trait.NoBreath, Trait.NoCritDamage, Trait.NoDeath],
  speedMod: 1.6,
  punchDamageLow: 4,
  punchDamageHigh: 12,
}));

add(base({
  id: "ashwalker",
  name: "Ash Walker",
  limbsId: "lizard",
  fixedColor: "#a06850",
  languages: ["draconic"],
  defaultLanguage: "draconic",
  attackVerb: "slash",
  attackSounds: ["sound/weapons/slash.ogg"],
  missSound: "sound/weapons/slashmiss.ogg",
  // Ashwalker balance (from the issue list): they used to be weaker than a normal lizard which made no sense
  // for lavaland natives. They're now a bit tougher to burns and slightly faster on foot
  burnMod: 0.9,
  speedMod: -0.1,
}));

// Lava dwarfs, from tgstation PR #27761 (species_types/dwarf.dm). Short, sturdy, slow, they see in the dark and
// run on booze: the alcohol vessel (mining/dwarves.ts) heals them while it's full and makes them miserable when
// it's empty. Not playable from character setup, only through the strange portal in their fortress
add(base({
  id: "dwarf",
  name: "Dwarf",
  limbsIcon: "icons/vm/dwarf/mob/human_parts_greyscale",
  noHandSprites: true,
  useSkinTone: true,
  hasHair: true,
  languages: ["dwarvish"],
  traits: [Trait.NoBreath],
  noUnderwear: true,
  faceYOffset: -3,
  hairYOffset: -4,
  speedMod: 1,
  bruteMod: 0.9,
  coldMod: 0.85,
  punchDamageHigh: 11,
  mutantOrgans: ["/obj/item/organ/alcoholvessel"],
  mutantEyes: "/obj/item/organ/eyes/night_vision",
  examineText: "A short, sturdy creature fond of drink and industry.",
  onGain: (h) => {
    h.facialHairStyle = pick(["Beard (Dwarf)", "Beard (Very Long)", "Beard (Full)"]);
  },
  randomName: () => `${pick(namesFile("dwarf_first"))} ${pick(namesFile("dwarf_last"))}`,
}));

add(base({
  id: "abductor",
  name: "Abductor",
  greyscale: false,
  sexes: false,
  hasHair: false,
  // They don't talk, they think at each other (antag/abductor.ts)
  languages: [],
  traits: [Trait.NoHunger, Trait.NoBreath],
}));

/** Lizard tail/snout/horns/frills/spines from the sprite_accessory datums (mutant_bodyparts.dmi) */
export const LIZARD_PARTS: Record<string, { kind: string; layer: string; z: number }> = {
  tail: { kind: "tails/lizard", layer: "BEHIND", z: 0.5 },
  spines: { kind: "spines", layer: "BEHIND", z: 0.6 },
  snout: { kind: "snouts", layer: "ADJ", z: 3.5 },
  horns: { kind: "horns", layer: "ADJ", z: 3.6 },
  frills: { kind: "frills", layer: "ADJ", z: 3.7 },
};
export function lizardOptions(part: string): { name: string; state: string }[] {
  const def = LIZARD_PARTS[part];
  return [{ name: "None", state: "" }, ...accessories(def.kind)];
}
function lizardParts(h: Human): Overlay[] {
  const out: Overlay[] = [];
  for (const [part, def] of Object.entries(LIZARD_PARTS)) {
    const pick = lizardOptions(part).find((o) => o.name === h.features[part]);
    if (!pick?.state) continue;
    const short = part === "tail" ? "tail" : part;
    out.push({ icon: "icons/mob/mutant_bodyparts", state: `m_${short}_${pick.state}_${def.layer}`, layer: def.z, color: h.mutantColor ?? h.species.fixedColor });
  }
  return out;
}

export function getSpecies(id: string): Species {
  return SPECIES[id] ?? SPECIES.human;
}

export function allSpecies(): Species[] {
  return Object.values(SPECIES);
}

/** check_roundstart_eligible() overrides: a species that's selectable for its own reasons (zombies on Halloween) */
export const roundstartOverrides: Record<string, () => boolean> = {};
/** check_roundstart_eligible(): listed in VMSTATION_ROUNDSTART_RACES, or its override says so */
export function checkRoundstartEligible(s: Species) {
  return !!roundstartOverrides[s.id]?.() || settings.game.roundstartRaces.includes(s.id);
}
/** GLOB.roundstart_races: the species you can pick in character setup. Never empty: humans if nothing else */
export function roundstartRaces(): Species[] {
  const list = allSpecies().filter(checkRoundstartEligible);
  return list.length ? list : [SPECIES.human];
}
export function isRoundstartRace(id: string) {
  return roundstartRaces().some((s) => s.id === id);
}
