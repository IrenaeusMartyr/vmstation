// The simple rotation component (datums/components/rotation.dm): alt-click turns a thing clockwise, and the verbs on its
// right-click menu turn it either way or flip it, as long as whoever does it can use it and it isn't fastened down
import { turnDir } from "@vmstation/shared";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";

/** ROTATION_CLOCKWISE, ROTATION_COUNTERCLOCKWISE and ROTATION_FLIP */
export enum Rotation {
  Clockwise = "clockwise",
  CounterClockwise = "counterclockwise",
  Flip = "flip",
}

const DEGREES: Record<Rotation, number> = { [Rotation.Clockwise]: 90, [Rotation.CounterClockwise]: -90, [Rotation.Flip]: 180 };
const VERB_LABELS: Record<Rotation, string> = {
  [Rotation.Clockwise]: "Rotate Clockwise",
  [Rotation.CounterClockwise]: "Rotate Counter-Clockwise",
  [Rotation.Flip]: "Flip",
};
const VERB_PREFIX = "rotate_";

export interface RotationOptions {
  /** ROTATION_VERBS: the turns offered on the right-click menu */
  verbs?: readonly Rotation[];
  /** can_be_rotated: unless given, anything that isn't anchored */
  canBeRotated?(user: Mob, rotation: Rotation): boolean;
  /** can_user_rotate: unless given, anyone living who can use it from where they are, dextrous or not */
  canUserRotate?(user: Mob, rotation: Rotation): boolean;
  /** after_rotation: unless given, the user is told */
  afterRotation?(user: Mob | null, rotation: Rotation): void;
}

const rotatable = new WeakMap<Atom, RotationOptions>();

/** AddComponent(/datum/component/simple_rotation, ROTATION_ALTCLICK | ...) */
export function addSimpleRotation(AM: Movable, options: RotationOptions = {}) {
  rotatable.set(AM, options);
}

/** BaseRot(): turns it without asking */
export function baseRotate(AM: Movable, user: Mob | null, rotation: Rotation) {
  const options = rotatable.get(AM);
  if (!options) return;
  AM.dir = turnDir(AM.dir, DEGREES[rotation]);
  if (options.afterRotation) options.afterRotation(user, rotation);
  else user?.toChat(`<span class='notice'>You ${rotation === Rotation.Flip ? "flip" : "rotate"} ${escapeHtml(AM.name)}.</span>`);
}

/** HandRot() */
export function handRotate(AM: Movable, user: Mob, rotation: Rotation) {
  const options = rotatable.get(AM);
  if (!options) return;
  const canBeRotated = options.canBeRotated ? options.canBeRotated(user, rotation) : !AM.anchored;
  if (!canBeRotated) return;
  const canUserRotate = options.canUserRotate ? options.canUserRotate(user, rotation) : user instanceof Living && user.canUseTopic(AM, true, true);
  if (!canUserRotate) return;
  baseRotate(AM, user, rotation);
}

world.events.on("preAltClick", (A: Atom, user: Mob) => {
  if (rotatable.has(A)) handRotate(A as Movable, user, Rotation.Clockwise);
});
world.events.on("examineExtra", (A: Atom, _user: Mob, lines: string[]) => {
  if (rotatable.has(A)) lines.push("<span class='notice'>Alt-click to rotate it clockwise.</span>");
});
// set src in oview(1)
world.events.on("contextVerbs", (A: Atom, user: Mob, verbs: { name: string; label: string }[]) => {
  if (!user.adjacent(A)) return;
  for (const rotation of rotatable.get(A)?.verbs ?? []) verbs.push({ name: VERB_PREFIX + rotation, label: VERB_LABELS[rotation] });
});
world.events.on("runContextVerb", (A: Atom, user: Mob, name: string) => {
  const rotation = rotatable.get(A)?.verbs?.find((r) => VERB_PREFIX + r === name);
  if (rotation && user.adjacent(A)) handRotate(A as Movable, user, rotation);
});
