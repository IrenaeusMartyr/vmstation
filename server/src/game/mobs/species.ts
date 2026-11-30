// species. humans, lizards, plasmamen, the works. ported from code/modules/mob/living/carbon/human/species_types
// each species is a plain object with some numbers and a couple hooks. no 40-level inheritance tree today
import type { Overlay } from "@vmstation/shared";
import type { Human, SlotName } from "./human";
import type { Item } from "../../engine/item";
import { accessories } from "./appearance_data";
import { Trait } from "../../engine/traits";
import { namesFile } from "../strings";
import { pick } from "../util";

export interface Species {
  id: string;
  name: string;
  /** prefix for limb sprites in human_parts(_greyscale).dmi */
  limbsId: string;
  /** limbs are greyscale and get tinted */
  greyscale: boolean;
  useSkinTone: boolean;
  fixedColor?: string;
  /** has male/female body sprites */
  sexes: boolean;
  hasHair: boolean;
  hasEyes: boolean;
  roundstart: boolean;
  languages: string[];
  attackVerb: string;
  attackSounds: string[];
  missSound: string;
  punchDamageLow: number;
  punchDamageHigh: number;
  punchStunThreshold: number;
  speedMod: number;
  /** damage multipliers */
  bruteMod: number;
  burnMod: number;
  noUniformNeeded?: boolean;
  traits: Trait[];
  /** body tinted with the player's mutant colour instead of a skin tone (lizards) */
  useMutantColor?: boolean;
  /** stuff they can't wear (lizards with digitigrade legs and shoes etc) */
  canWear(slot: SlotName, item: Item): boolean;
  extraOverlays?(h: Human): Overlay[];
  onGain?(h: Human): void;
  life?(h: Human, seconds: number): void;
  /** vertical sprite scale. dwarves are short */
  scaleY?: number;
  /** text shown in the char setup */
  blurb: string;
  /** og special_step_sounds: footsteps that replace the floor's */
  stepSounds?: string[];
  /** og random_name: species with their own naming scheme */
  randomName?(gender: string): string;
}

const PUNCH_SOUNDS = ["sound/weapons/punch1.ogg", "sound/weapons/punch2.ogg", "sound/weapons/punch3.ogg", "sound/weapons/punch4.ogg"];

function base(over: Partial<Species> & { id: string; name: string }): Species {
  return {
    limbsId: over.id,
    greyscale: true,
    useSkinTone: false,
    sexes: true,
    hasHair: false,
    hasEyes: true,
    roundstart: true,
    languages: ["galactic_common"],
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
    blurb: "",
    ...over,
  };
}

const SPECIES: Record<string, Species> = {};
function add(s: Species) {
  SPECIES[s.id] = s;
}

add(base({
  id: "human",
  name: "Human",
  useSkinTone: true,
  hasHair: true,
  // humans get sol common, the language of earth. nobody else gets it, very exclusive club
  languages: ["galactic_common", "sol_common"],
  blurb: "Humans. They're everywhere. Some of them even do their jobs.",
}));

add(base({
  id: "lizard",
  name: "Lizardperson",
  fixedColor: "#66cc66",
  useMutantColor: true,
  sexes: true,
  hasHair: false,
  languages: ["galactic_common", "draconic"],
  attackVerb: "slash",
  attackSounds: ["sound/weapons/slash.ogg"],
  missSound: "sound/weapons/slashmiss.ogg",
  traits: [],
  blurb: "Scaly, cold blooded and absolutely not just here for the warm floor tiles.",
  // lizard parts from the char setup (issue #25: the og char creator mangled these)
  extraOverlays: (h) => lizardParts(h),
  life: (h) => {
    // cold blooded: they get slow in the cold. the og made this way too harsh, this is chill (heh)
    if (h.bodytemperature < 280) h.confused = Math.max(h.confused, 1);
  },
}));

add(base({
  id: "squid",
  name: "Squidperson",
  fixedColor: "#b8dfda",
  useMutantColor: true,
  hasHair: false,
  // og squidpeople: tentacles instead of feet, so no shoes, and wet floors don't bother them
  traits: [Trait.NoSlipWater],
  stepSounds: ["sound/effects/footstep/squidwalk1.ogg", "sound/effects/footstep/squidwalk2.ogg"],
  canWear: (slot) => slot !== "shoes",
  randomName: (gender) => {
    const n = gender === "female" ? namesFile("squid_female") : namesFile("squid_male");
    return `${pick(n)}-${pick(n)}`.replace(/^./, (c) => c.toUpperCase());
  },
  blurb: "Squishy, cheerful and very much at home on a wet floor. They can't wear shoes, but they never slip in a puddle.",
}));

add(base({
  id: "plasmaman",
  name: "Plasmaman",
  greyscale: false,
  sexes: false,
  hasEyes: false,
  languages: ["galactic_common", "calcic"],
  traits: [Trait.NoHunger, Trait.RadImmune],
  bruteMod: 1.5,
  // plasmaman QoL (issue #3): the envirosuit puts you out when you catch fire, a few times per suit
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
  blurb: "Walking skeletons full of plasma. Please keep away from oxygen. And fire. And especially both.",
}));

add(base({
  id: "fly",
  name: "Flyperson",
  greyscale: false,
  sexes: false,
  hasHair: false,
  roundstart: false,
  languages: ["galactic_common", "buzzwords"],
  blurb: "Bzzz. A teleporter accident waiting to happen.",
}));

add(base({
  id: "pod",
  name: "Podperson",
  fixedColor: "#59ce00",
  hasHair: true,
  languages: ["galactic_common", "sylvan"],
  blurb: "Plant people. They photosynthesize and they're very weak to weed killer.",
  life: (h, seconds) => {
    // photosynthesis! heal a bit in the light. lighting is client side so we use the area lights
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
  roundstart: false,
  traits: [Trait.NoBreath, Trait.NoHunger, Trait.RadImmune, Trait.PiercImmune],
  languages: ["galactic_common", "calcic"],
  blurb: "Spooky scary.",
}));

add(base({
  id: "zombie",
  name: "High-Functioning Zombie",
  greyscale: false,
  sexes: false,
  hasEyes: false,
  roundstart: false,
  traits: [Trait.NoBreath, Trait.NoCritDamage, Trait.NoDeath],
  speedMod: 1.6,
  punchDamageLow: 4,
  punchDamageHigh: 12,
  blurb: "BRAAAAINS.",
}));

add(base({
  id: "ashwalker",
  name: "Ash Walker",
  limbsId: "lizard",
  fixedColor: "#a06850",
  roundstart: false,
  languages: ["draconic"],
  attackVerb: "slash",
  attackSounds: ["sound/weapons/slash.ogg"],
  missSound: "sound/weapons/slashmiss.ogg",
  // ashwalker balance (from the issue list): they used to be weaker than a normal lizard which made no sense
  // for lavaland natives. they're now a bit tougher to burns and slightly faster on foot
  burnMod: 0.9,
  speedMod: -0.1,
  blurb: "Lavaland natives who worship the Necropolis tendril. Do not make them angry.",
}));

add(base({
  id: "dwarf",
  name: "Lava Dwarf",
  // og dwarves are humans with dwarfism: human limbs, squished (scaleY). there are no dwarf_* body sprites
  limbsId: "human",
  useSkinTone: true,
  hasHair: true,
  roundstart: true,
  languages: ["galactic_common", "dwarvish"],
  // lava dwarfs, the full tg treatment (issue #54): short, lavaproof, dwarvish, and they run on booze.
  // a sober dwarf is a sad dwarf, and a sad dwarf eventually gets alcohol withdrawal
  traits: [Trait.Dwarf, Trait.AlcoholTolerance, Trait.ResistHeat, Trait.Lavaproof],
  scaleY: 0.8,
  punchDamageLow: 3,
  punchDamageHigh: 11,
  burnMod: 0.8,
  speedMod: 0.1,
  blurb: "Stout folk from the lava planet. Lava doesn't bother them, they love their beards, and they need a steady supply of booze to function.",
  onGain: (h) => {
    if (h.facialHairStyle === "Shaved") h.facialHairStyle = "Beard (Dwarf)";
  },
  life: (h, seconds) => {
    const d = h as Human & { dwarfSober?: number; dwarfNag?: number };
    if (h.drunkenness >= 5) {
      // a well-oiled dwarf patches up on its own
      d.dwarfSober = 0;
      h.adjustBruteLoss(-0.2 * seconds);
      h.adjustFireLoss(-0.2 * seconds);
      return;
    }
    d.dwarfSober = (d.dwarfSober ?? 0) + seconds;
    if (d.dwarfSober < 600) return;
    d.dwarfNag = (d.dwarfNag ?? 0) + seconds;
    if (d.dwarfNag < 60) return;
    d.dwarfNag = 0;
    if (d.dwarfSober < 1200) h.toChat("<span class='warning'>Your beard itches. You could really go for a drink right now.</span>");
    else {
      h.toChat("<span class='danger'>Your hands are shaking. You NEED a drink!</span>");
      h.adjustToxLoss(2);
      h.jitteriness = Math.max(h.jitteriness, 10);
    }
  },
}));

add(base({
  id: "abductor",
  name: "Abductor",
  greyscale: false,
  sexes: false,
  hasHair: false,
  roundstart: false,
  // they don't talk, they think at each other (antag/abductor.ts)
  languages: [],
  traits: [Trait.NoHunger, Trait.NoBreath],
  blurb: "Grey, quiet, curious. Very curious. Uncomfortably curious.",
}));

/** lizard tail/snout/horns/frills/spines from the sprite_accessory datums (mutant_bodyparts.dmi) */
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
