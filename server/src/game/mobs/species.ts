// species. humans, lizards, plasmamen, the works. ported from code/modules/mob/living/carbon/human/species_types
// each species is a plain object with some numbers and a couple hooks. no 40-level inheritance tree today
import type { Overlay } from "@vmstation/shared";
import type { Human, SlotName } from "./human";
import type { Item } from "../../engine/item";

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
  traits: string[];
  /** stuff they cant wear (lizards with digitigrade legs and shoes etc) */
  canWear(slot: SlotName, item: Item): boolean;
  extraOverlays?(h: Human): Overlay[];
  onGain?(h: Human): void;
  life?(h: Human, seconds: number): void;
  /** text shown in the char setup */
  blurb: string;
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
  sexes: true,
  hasHair: false,
  languages: ["galactic_common", "draconic"],
  attackVerb: "slash",
  attackSounds: ["sound/weapons/slash.ogg"],
  missSound: "sound/weapons/slashmiss.ogg",
  traits: [],
  blurb: "Scaly, cold blooded and absolutely not just here for the warm floor tiles.",
  extraOverlays: (h) => [
    { icon: "icons/mob/mutant_bodyparts", state: `m_tail_smooth_BEHIND`, layer: 0.5, color: h.hairColor !== "#000000" ? h.hairColor : "#66cc66" },
    { icon: "icons/mob/mutant_bodyparts", state: `m_snout_round_ADJ`, layer: 3.5, color: h.hairColor !== "#000000" ? h.hairColor : "#66cc66" },
  ],
  life: (h) => {
    // cold blooded: they get slow in the cold. the og made this way too harsh, this is chill (heh)
    if (h.bodytemperature < 280) h.confused = Math.max(h.confused, 1);
  },
}));

add(base({
  id: "plasmaman",
  name: "Plasmaman",
  greyscale: false,
  sexes: false,
  hasEyes: false,
  languages: ["galactic_common", "calcic"],
  traits: ["nohunger", "radimmune"],
  bruteMod: 1.5,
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
  traits: ["nobreath", "nohunger", "radimmune", "piercimmune"],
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
  traits: ["nobreath", "nocritdamage", "nodeath"],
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
  useSkinTone: true,
  hasHair: true,
  roundstart: false,
  languages: ["galactic_common", "dwarvish"],
  // lava dwarfs! ported from tg. short, angry, and they love a good drink
  traits: ["dwarf", "alcohol_tolerance", "resistheat"],
  punchDamageLow: 3,
  punchDamageHigh: 11,
  burnMod: 0.8,
  blurb: "Stout folk from the lava planet. Immune to the heat, love their beards, love their beer even more.",
  onGain: (h) => {
    if (h.facialHairStyle === "Shaved") h.facialHairStyle = "Beard (Dwarf)";
  },
}));

export function getSpecies(id: string): Species {
  return SPECIES[id] ?? SPECIES.human;
}

export function allSpecies(): Species[] {
  return Object.values(SPECIES);
}
