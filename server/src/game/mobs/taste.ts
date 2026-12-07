// Tasting (modules/mob/living/taste.dm): whatever a living mob swallows, it tastes, unless it has no tongue or
// ageusia. The same taste is not repeated for ten seconds, and nothing at all is tasted twice within five.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Trait } from "../../engine/traits";
import type { Reagents } from "../reagents/holder";
import { getOrgan } from "../medical/organs";
import { Tongue } from "../medical/internal_organs/tongue";
import { Living } from "./living";
import { Carbon } from "./human";
import { pick, prob } from "../util";

/** DEFAULT_TASTE_SENSITIVITY */
const DEFAULT_TASTE_SENSITIVITY = 15;
/** Past this, nothing can be tasted */
const NO_TASTE = 101;
/** The hallucinated tastes */
const HALLUCINATED_TASTES = [
  "spiders", "dreams", "nightmares", "the future", "the past", "victory", "defeat", "pain", "bliss", "revenge", "poison", "time", "space", "death",
  "life", "truth", "lies", "justice", "memory", "regrets", "your soul", "suffering", "music", "noise", "blood", "hunger", "the american way",
];

/** last_taste_time and last_taste_text */
const lastTaste = new WeakMap<Living, { time: number; text: string }>();

/** get_taste_sensitivity(): lower is more sensitive */
function getTasteSensitivity(L: Living): number {
  if (!(L instanceof Carbon)) return DEFAULT_TASTE_SENSITIVITY;
  const tongue = getOrgan(L, "tongue");
  return tongue instanceof Tongue && !L.hasTrait("ageusia" as Trait) ? tongue.tasteSensitivity : NO_TASTE;
}

/** taste(): non-destructively tastes a reagent container */
function taste(L: Living, from: Reagents): void {
  const now = Date.now();
  const last = lastTaste.get(L);
  if (last && last.time + 5000 >= now) return;
  let textOutput = from.tasteMessage(getTasteSensitivity(L));
  if (L.hallucination > 50 && prob(25)) textOutput = pick(HALLUCINATED_TASTES);
  // Not the same message over and over again: give it a bit of a buffer
  if (!last || textOutput !== last.text || last.time + 10_000 < now) {
    L.toChat(`<span class='notice'>You can taste ${escapeHtml(textOutput)}.</span>`);
    lastTaste.set(L, { time: now, text: textOutput });
  }
}

world.events.on("taste", (L: unknown, from: Reagents) => {
  if (L instanceof Living) taste(L, from);
});
