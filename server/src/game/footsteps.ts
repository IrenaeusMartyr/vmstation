// footsteps. Ported from the original /datum/component/footstep and code/__DEFINES/footsteps.dm.
// Every living mob has one: carbons at full volume, everything else at half. Every second step
// plays the sound for the turf's footstep category, picked by what kind of feet the mob has
import { MovementType } from "../engine/movable";
import { Trait } from "../engine/traits";
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import type { Turf } from "../engine/turf";
import { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { define } from "../engine/typetree";
import { Living } from "./mobs/living";
import { Carbon, Human } from "./mobs/human";
import { hasGravity } from "./power/gravity";
import { pick } from "./util";

type StepSet = [files: string[], volume: number, extraRange: number];
const set = (name: string, n: number, volume: number, range: number, seq?: number[]): StepSet => [
  (seq ?? Array.from({ length: n }, (_, i) => i + 1)).map((i) => `sound/effects/footstep/${name}${i}.ogg`), volume, range,
];

// GLOB.footstep, GLOB.barefootstep, GLOB.clawfootstep, GLOB.heavyfootstep
const SAND = set("asteroid", 5, 75, 0), GRASS = set("grass", 4, 75, 0), WATER = set("water", 4, 100, 1), LAVA = set("lava", 3, 100, 0);
const CARPET_BAREFOOT = set("carpetbarefoot", 5, 75, -2);
export const FOOTSTEP: Record<string, StepSet> = {
  wood: set("wood", 5, 100, 0), floor: set("floor", 5, 75, -1), plating: set("plating", 5, 100, 1), carpet: set("carpet", 5, 75, -1),
  sand: SAND, grass: GRASS, water: WATER, lava: LAVA,
};
export const BAREFOOTSTEP: Record<string, StepSet> = {
  woodbarefoot: set("woodbarefoot", 5, 80, -1), hardbarefoot: set("hardbarefoot", 5, 80, -1), carpetbarefoot: CARPET_BAREFOOT,
  sand: SAND, grass: GRASS, water: WATER, lava: LAVA,
};
export const CLAWFOOTSTEP: Record<string, StepSet> = {
  woodclaw: set("woodclaw", 3, 90, 1, [1, 2, 3, 2, 1]), hardclaw: set("hardclaw", 4, 90, 1, [1, 2, 3, 4, 1]), carpetbarefoot: CARPET_BAREFOOT,
  sand: SAND, grass: GRASS, water: WATER, lava: LAVA,
};
export const HEAVYFOOTSTEP: Record<string, StepSet> = {
  heavy: set("heavy", 2, 100, 2), water: [WATER[0], 100, 2], lava: LAVA,
};

// GLOB.shoefootmob etc (is_helpers.dm)
const SHOEFOOT = ["/mob/living/carbon/human", "/mob/living/simple_animal/cow", "/mob/living/simple_animal/hostile/cat_butcherer", "/mob/living/simple_animal/hostile/faithless",
  "/mob/living/simple_animal/hostile/nanotrasen", "/mob/living/simple_animal/hostile/pirate", "/mob/living/simple_animal/hostile/russian", "/mob/living/simple_animal/hostile/syndicate",
  "/mob/living/simple_animal/hostile/wizard", "/mob/living/simple_animal/hostile/zombie", "/mob/living/simple_animal/hostile/retaliate/clown", "/mob/living/simple_animal/hostile/retaliate/spaceman",
  "/mob/living/simple_animal/hostile/retaliate/nanotrasenpeace", "/mob/living/simple_animal/hostile/retaliate/goat", "/mob/living/carbon/true_devil"];
const CLAWFOOT = ["/mob/living/carbon/alien/humanoid", "/mob/living/simple_animal/hostile/alien", "/mob/living/simple_animal/pet/cat", "/mob/living/simple_animal/pet/dog",
  "/mob/living/simple_animal/pet/fox", "/mob/living/simple_animal/chicken", "/mob/living/simple_animal/hostile/bear", "/mob/living/simple_animal/hostile/jungle/mega_arachnid"];
const BAREFOOT = ["/mob/living/carbon/monkey", "/mob/living/simple_animal/pet/penguin", "/mob/living/simple_animal/hostile/gorilla", "/mob/living/simple_animal/hostile/jungle/mook"];
const HEAVYFOOT = ["/mob/living/simple_animal/hostile/megafauna", "/mob/living/simple_animal/hostile/jungle/leaper"];
const isIn = (m: Mob, list: string[]) => list.some((p) => m.type === p || m.type.startsWith(p + "/"));

const steps = new WeakMap<Mob, number>();
let FEET = 0;

function play(t: Turf, s: StepSet | undefined, v: number, e: number) {
  if (s) t.playSound(pick(s[0]), s[1] * v, true, s[2] + e);
}

/** Original play_footstep(). Exported for tests */
export function playFootstep(m: Living) {
  const t = m.loc as Turf | null;
  if (!t?.isTurf() || !t.isType("/turf/open")) return;
  // Original: AddComponent(/datum/component/footstep) on living (0.5, -1), carbon overrides with (1, 2)
  let v = m instanceof Carbon ? 1 : 0.5;
  let e = m instanceof Carbon ? 2 : -1;
  const flying = !!(m.movementType & (MovementType.Flying | MovementType.Ventcrawling));
  if (!t.footstep || m.buckledTo || m.lying || m.stat !== Stat.Conscious || m.incapacitated() || m.throwing || flying) {
    if (m.lying && !m.buckledTo && t.footstep && !flying) t.playSound("sound/effects/footstep/crawl1.ogg", 15 * v);
    return;
  }
  if (m instanceof Carbon && m instanceof Human) {
    if (m.missingLimbs.has("l_leg") && m.missingLimbs.has("r_leg")) return;
    if (m.moveIntent === "walk") {
      v /= 2;
      e -= 5;
    }
  }
  let n = (steps.get(m) ?? 0) + 1;
  if (n >= 6) n = 0;
  steps.set(m, n);
  if (n % 2) return;
  if (!hasGravity(t) && n !== 0) return; // Don't need to step as often when you hop around

  if (isIn(m, BAREFOOT)) return play(t, BAREFOOTSTEP[t.barefootstep ?? ""], v, e);
  if (isIn(m, CLAWFOOT)) {
    if (m.isType("/mob/living/carbon/alien/humanoid")) {
      // Xenos are stealthy and get quieter footsteps
      v /= 3;
      e -= 5;
    }
    return play(t, CLAWFOOTSTEP[t.clawfootstep ?? ""], v, e);
  }
  if (isIn(m, HEAVYFOOT)) return play(t, HEAVYFOOTSTEP[t.heavyfootstep ?? ""], v, e);
  if (m.isType("/mob/living/simple_animal/slime")) return t.playSound("sound/effects/footstep/slime1.ogg", 15 * v);
  if (!isIn(m, SHOEFOOT)) return;
  if (!(m instanceof Human)) return play(t, FOOTSTEP[t.footstep], v, e);
  FEET ||= define<number>("FEET");
  const covered = (i: Atom | null) => !!i && ((i as any).bodyPartsCovered & FEET) !== 0;
  const shod = !!m.getSlot("shoes") || covered(m.getSlot("wear_suit")) || covered(m.getSlot("w_uniform"));
  if (shod) return play(t, FOOTSTEP[t.footstep], v, e);
  if (m.species.specialStepSounds) return t.playSound(pick(m.species.specialStepSounds), 50, true);
  play(t, BAREFOOTSTEP[t.barefootstep ?? ""], v, e);
}

world.events.on("mobMoved", (m: Mob) => {
  if (!(m instanceof Living) || m.destroyed) return;
  playFootstep(m);
  // gibs/Crossed(): squelch
  const t = m.loc as Turf | null;
  if (t?.isTurf() && hasGravity(t) && t.contents.some((c) => c.isType("/obj/effect/decal/cleanable/blood/gibs"))) t.playSound("sound/effects/gib_step.ogg", m.hasTrait(Trait.LightStep) ? 20 : 50, true);
});
