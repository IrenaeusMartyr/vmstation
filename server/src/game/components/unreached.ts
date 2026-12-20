// Three components the original defines but attaches to nothing: magnetic catch (magnetic_catch.dm), beetlejuice
// (beetlejuice.dm) and archaeology (archaeology.dm). They are here for whatever attaches them: the component
// injector mapping helper, or code of the port's own.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { resolvedVars } from "../../engine/typetree";
import { STAGE_FIVE, STAGE_FOUR, STAGE_THREE } from "../../engine/singularity_stage";
import { Living } from "../mobs/living";
import { doTeleport } from "../effects/teleport";
import { prob } from "../util";

// ---- magnetic catch: nothing resting on it (or in it) can be thrown ----
const magnetic = new Set<Atom>();

/** AddComponent(/datum/component/magnetic_catch) */
export function addMagneticCatch(parent: Atom) {
  magnetic.add(parent);
}
export function removeMagneticCatch(parent: Atom) {
  magnetic.delete(parent);
}
/** Whether a throw of `thing` is stopped: it shares a turf with a catch that can move, or it is inside one that can't */
function caught(thing: Movable): boolean {
  for (const parent of magnetic) {
    if (parent.destroyed) {
      magnetic.delete(parent);
      continue;
    }
    if (parent === thing) continue;
    if (parent instanceof Movable ? !!thing.loc && thing.loc === parent.loc && thing.loc.isType("/turf") : thing.loc === parent) return true;
  }
  return false;
}
world.events.on("movablePreThrow", (thing: Movable, _target: Atom, pre: { cancel: boolean }) => {
  if (magnetic.size && caught(thing)) pre.cancel = true;
});
world.events.on("examineExtra", (A: Atom, _user: Mob, lines: string[]) => {
  if (magnetic.has(A)) lines.push("It has been installed with inertia dampening to prevent coffee spills.");
});

// ---- beetlejuice: said three times in three seconds, it appears beside whoever said it ----
export class Beetlejuice {
  keyword: string;
  firstHeard = new Map<Mob, number>();
  count = new Map<Mob, number>();
  /** How fast they need to be said */
  maxDelay = 30;
  minCount = 3;
  /** Delay between teleports */
  cooldown = 300;
  active = true;
  caseSensitive = false;

  constructor(readonly parent: Movable) {
    this.keyword = parent instanceof Mob ? parent.realName || parent.name : parent.name;
  }

  /** say_react() */
  sayReact(speaker: Mob, message: string) {
    if (!message || !this.active || !this.keyword) return;
    const haystack = this.caseSensitive ? message : message.toLowerCase();
    const needle = this.caseSensitive ? this.keyword : this.keyword.toLowerCase();
    const occurences = haystack.split(needle).length - 1;
    if (!occurences) return;
    const first = this.firstHeard.get(speaker);
    if (first === undefined || first + this.maxDelay < world.time) {
      this.firstHeard.set(speaker, world.time);
      this.count.set(speaker, 0);
    }
    const said = (this.count.get(speaker) ?? 0) + occurences;
    this.count.set(speaker, said);
    if (said >= this.minCount) {
      this.firstHeard.delete(speaker);
      this.count.delete(speaker);
      this.apport(speaker);
    }
  }

  /** apport() */
  apport(target: Atom) {
    const T = target.getTurf();
    if (T) doTeleport(this.parent, T);
    this.active = false;
    this.parent.addTimer(() => (this.active = true), this.cooldown);
  }
}
const beetlejuices = new Map<Movable, Beetlejuice>();

/** AddComponent(/datum/component/beetlejuice) */
export function addBeetlejuice(parent: Movable): Beetlejuice {
  let B = beetlejuices.get(parent);
  if (!B) beetlejuices.set(parent, (B = new Beetlejuice(parent)));
  return B;
}
export function beetlejuiceOf(parent: Movable) {
  return beetlejuices.get(parent) ?? null;
}
// COMSIG_GLOB_LIVING_SAY_SPECIAL: what the living say, once it has been heard
world.events.on("hear", (speaker: Atom, message: string) => {
  if (!beetlejuices.size || !(speaker instanceof Living)) return;
  for (const [parent, B] of beetlejuices) {
    if (parent.destroyed) beetlejuices.delete(parent);
    else B.sayReact(speaker, message);
  }
});

// ---- archaeology: dig it up once, with a shovel, a bomb or a singularity, for what is buried there ----
export interface ArchDrop {
  /** ARCH_PROB: the chance of each one, in percent */
  prob?: number;
  /** ARCH_MAXDROP: how many may come up */
  maxDrop?: number;
}
export class Archaeology {
  dug = false;
  constructor(readonly parent: Atom, public archdrops: Record<string, ArchDrop> = {}, public callback: (() => void) | null = null) {
    for (const drop of Object.values(archdrops)) {
      drop.maxDrop ??= 1;
      drop.prob ??= 100;
    }
  }

  /** Dig(): true is COMPONENT_NO_AFTERATTACK */
  dig(I: Item, user: Mob): boolean {
    if (this.dug) {
      user.toChat("<span class='notice'>Looks like someone has dug here already.</span>");
      return false;
    }
    if (!user.loc?.isType("/turf")) return false;
    if (I.toolBehaviour !== "shovel" && I.toolBehaviour !== "mining") return false;
    user.toChat("<span class='notice'>You start digging...</span>");
    void I.useTool(this.parent, user, 40, 50).then((done) => {
      if (!done || this.parent.destroyed) return;
      user.toChat("<span class='notice'>You dig a hole.</span>");
      this.getsDug();
    });
    return true;
  }

  /** gets_dug() */
  getsDug() {
    if (this.dug) return;
    const OT = this.parent.getTurf();
    if (OT) {
      for (const [thing, drop] of Object.entries(this.archdrops)) {
        // can't win them all!
        for (let i = 0; i < (drop.maxDrop ?? 1); i++) if (prob(drop.prob ?? 100)) world.spawn(thing, OT);
      }
      if (OT.isType("/turf/open")) {
        const v = resolvedVars(OT.type);
        const turf = OT as typeof OT & { iconPlating?: string; environmentType?: string };
        if (v.postdigIconChange) {
          if (OT.isType("/turf/open/floor/plating/asteroid") && !v.postdigIcon) {
            turf.iconPlating = turf.iconState = `${turf.environmentType ?? "asteroid"}_dug`;
          } else if (OT.isType("/turf/open/floor/plating")) {
            turf.iconPlating = turf.iconState = String(v.postdigIcon ?? "");
          }
          OT.changed();
        }
        // Things like snow slow you down until you dig them
        if (OT.slowdown) OT.slowdown = 0;
      }
    }
    this.dug = true;
    this.callback?.();
  }

  /** SingDig() */
  singDig(currentSize: number) {
    if (currentSize === STAGE_THREE) {
      if (prob(30)) this.getsDug();
    } else if (currentSize === STAGE_FOUR) {
      if (prob(50)) this.getsDug();
    } else if (currentSize >= STAGE_FIVE && prob(70)) this.getsDug();
  }

  /** BombDig() */
  bombDig(severity: number) {
    if (severity === 2) {
      if (prob(20)) this.getsDug();
    } else if (severity === 1) this.getsDug();
  }
}
const digs = new Map<Atom, Archaeology>();

/** AddComponent(/datum/component/archaeology, archdrops, callback): one per atom; a second adds its drops to the first */
export function addArchaeology(parent: Atom, archdrops: Record<string, ArchDrop> = {}, callback: (() => void) | null = null): Archaeology {
  const have = digs.get(parent);
  if (!have) {
    const A = new Archaeology(parent, archdrops, callback);
    digs.set(parent, A);
    return A;
  }
  // InheritComponent()
  for (const [thing, drop] of Object.entries(archdrops)) {
    const mine = have.archdrops[thing];
    if (!mine) have.archdrops[thing] = { prob: drop.prob ?? 100, maxDrop: drop.maxDrop ?? 1 };
    else {
      mine.prob = (mine.prob ?? 100) + (drop.prob ?? 100);
      mine.maxDrop = (mine.maxDrop ?? 1) + (drop.maxDrop ?? 1);
    }
  }
  return have;
}
export function archaeologyOf(parent: Atom) {
  return digs.get(parent) ?? null;
}
world.events.on("itemUsedOn", (I: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (digs.size && digs.get(target)?.dig(I, user)) out.handled = true;
});
world.events.on("atomExAct", (A: Atom, severity: number) => {
  if (digs.size) digs.get(A)?.bombDig(severity);
});
world.events.on("singularityPull", (A: Atom, _S: Atom, currentSize: number) => {
  if (digs.size) digs.get(A)?.singDig(currentSize);
});
