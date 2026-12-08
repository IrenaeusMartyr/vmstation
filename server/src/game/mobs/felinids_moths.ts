// Felinids and mothmen, from species_types/felinid.dm and mothmen.dm. Felinids are humans with cat ears and a tail
// they can wag (purrbation turns humans into them and back). Moths have wings that let them fly about without
// gravity as long as there's air to fly in, at least until a fire burns the wings off, and pest killer poisons them.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Human } from "./human";
import { addSpecies, speciesBase, mutantParts } from "./species";
import { EMOTE_HOOKS } from "../emotes";
import { airOf } from "../atmos/air";
import { namesFile } from "../strings";
import { pick } from "../util";

// ---- felinids ----
const hasCatTail = (h: Human) => h.contents.some((c) => c.isType("/obj/item/organ/tail/cat"));
type Wagger = Human & { wagging?: boolean };
/** start_wagging_tail() / stop_wagging_tail() */
export function setWagging(h: Human, on: boolean) {
  const w = h as Wagger;
  if (!!w.wagging === on) return;
  w.wagging = on;
  h.updateIcon();
}

addSpecies(speciesBase({
  id: "felinid",
  name: "Felinid",
  limbsId: "human",
  useSkinTone: true,
  hasHair: true,
  languages: ["sol_common"],
  // qualifies_for_rank(): always
  qualifiesForCommand: true,
  mutantEars: "/obj/item/organ/ears/cat",
  mutantOrgans: ["/obj/item/organ/tail/cat"],
  extraOverlays: (h) => mutantParts(h),
  canWag: (h) => hasCatTail(h),
  // Curiosity killed the cat's wagging tail
  onDeath: (h) => setWagging(h, false),
  onLose: (h) => setWagging(h, false),
}));

world.events.on("mobStunned", (m: Mob) => {
  if (m instanceof Human && (m as Wagger).wagging) setWagging(m, false);
});

// The wag emote: only with a tail to wag, and stopping is silent
EMOTE_HOOKS.set("/datum/emote/living/carbon/human/wag", {
  can: (m) => m instanceof Human && !!m.species.canWag?.(m),
  run: (m) => {
    const h = m as Wagger;
    setWagging(h, !h.wagging);
    return h.wagging;
  },
});

/** purrbation_apply() / purrbation_remove(): the admin cat toggle */
export function purrbationToggle(h: Human, silent = false): boolean | null {
  if (h.speciesId === "felinid") {
    h.setSpecies("human");
    if (!silent) h.toChat("You are no longer a cat.");
    return false;
  }
  if (h.speciesId !== "human") return null;
  h.setSpecies("felinid");
  if (!silent) {
    h.toChat("Something is nya~t right.");
    h.playSound("sound/effects/meow1.ogg", 50, true, -1);
  }
  return true;
}
/** mass_purrbation() / mass_remove_purrbation() */
export function massPurrbation(on: boolean) {
  for (const m of [...world.mobs]) {
    if (!(m instanceof Human)) continue;
    if (on ? m.speciesId === "human" : m.speciesId === "felinid") purrbationToggle(m);
  }
}

// ---- moths ----
const ONE_ATMOSPHERE = 101.325;
addSpecies(speciesBase({
  id: "moth",
  name: "Mothman",
  // Flyswatters deal 10x damage to moths
  checkSpeciesWeakness: (weapon) => (weapon.isType("/obj/item/melee/flyswatter") ? 9 : 0),
  greyscale: false,
  sayMod: "flutters",
  // NOEYESPRITES
  hasEyes: false,
  attackVerb: "slash",
  attackSounds: ["sound/weapons/slash.ogg"],
  missSound: "sound/weapons/slashmiss.ogg",
  mutantEyes: "/obj/item/organ/eyes/moth",
  extraOverlays: (h) => mutantParts(h),
  randomName: () => `${pick(namesFile("moth_first"))} ${pick(namesFile("moth_last"))}`,
  life: (h) => {
    // handle_fire(): do not go into the extremely hot light
    if (h.features.moth_wings !== "Burnt Off" && h.onFire && h.bodytemperature >= 800 && h.fireStacks > 0 && !h.hasTrait(Trait.ResistHeat) && !h.hasTrait(Trait.NoFire)) {
      h.toChat("<span class='danger'>Your precious wings burn to a crisp!</span>");
      h.features.moth_wings = "Burnt Off";
      h.updateIcon();
    }
    // handle_chemicals(): pest killer is poison to them
    const pest = h.reagents?.get("/datum/reagent/toxin/pestkiller");
    if (pest && h.stat !== Stat.Dead) {
      h.adjustToxLoss(3);
      h.reagents.remove("/datum/reagent/toxin/pestkiller", 0.4);
    }
  },
  // space_move(): flight, given wings and reasonable pressure
  spaceMove: (h) => {
    const t = h.getTurf();
    if (!t || t.isType("/turf/open/space") || h.features.moth_wings === "Burnt Off") return false;
    return (airOf(t)?.pressure() ?? 0) >= ONE_ATMOSPHERE * 0.85;
  },
}));
