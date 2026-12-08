// /obj/effect - decals, landmarks, spawners, blood, sparks. Stuff that isn't really "stuff"
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { resolvedVars, typeExists } from "../../engine/typetree";
import type { Movable } from "../../engine/movable";
import { OpenTurf } from "../turfs/turfs";
import { Reagents } from "../reagents/holder";
import { pick, prob, rand } from "../util";
import { isStationLevel } from "../levels";
import { SSblackbox, FeedbackType } from "../blackbox";

export class Effect extends Obj {
  /** ConveyorMove(): belts don't carry effects */
  override conveyorMove(_movedir: number) {}
  /** attack_hulk(): effects aren't smashed */
  override attackHulk(_user: import("../../engine/mob").Mob, _doesAttackAnimation = false): boolean {
    return false;
  }
  override type = "/obj/effect";
  override anchored = true;
  override density = false;

  override takeDamage() {
    return 0;
  }
  /** ex_act(): whatever set the blast off goes, anything else may be blown away */
  override exAct(severity: number, target?: import("../../engine/atom").Atom): void {
    if (target === this) {
      this.qdel();
      return;
    }
    if (severity === 1 || (severity === 2 && prob(60)) || (severity === 3 && prob(25))) this.qdel();
  }
  /** blob_act(): effects are left alone, but decals (except chem puffs) under a blob are eaten */
  override blobAct(B: import("../../engine/atom").Atom | null): unknown {
    if (this.isType("/obj/effect/decal") && !this.isType("/obj/effect/decal/chempuff") && B && B.loc === this.loc) this.qdel();
    return undefined;
  }
  /** Effects aren't blown about by spacewind */
  override experiencePressureDifference() {}
}

/** Floor decals. They paint themselves onto the turf and then vanish, like the original element did */
export class TurfDecal extends Effect {
  override type = "/obj/effect/turf_decal";
  override initialize() {
    super.initialize();
    const t = this.loc;
    if (t instanceof OpenTurf) {
      t.decals.push({ icon: this.icon, state: this.iconState, dir: this.dir, color: this.color ?? undefined, alpha: this.alpha !== 255 ? this.alpha : undefined, layer: 0.1 + t.decals.length * 0.001 });
      t.updateIcon();
    }
    this.qdel();
  }
}

/** Invisible markers. Job spawns, carp spawns, the lot */
export class Landmark extends Effect {
  override type = "/obj/effect/landmark";
  override exAct() {}
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
}

/** /obj/effect/landmark/start: where a job's crew stand at round start; most are deleted once the round starts */
export class StartLandmark extends Landmark {
  override type = "/obj/effect/landmark/start";
  /** used: someone has started here */
  used = false;

  /** jobspawn_override: the job always starts on one of these */
  get jobspawnOverride(): boolean {
    return !!resolvedVars(this.type).jobspawnOverride;
  }

  get deleteAfterRoundstart(): boolean {
    return !!resolvedVars(this.type).deleteAfterRoundstart;
  }

  /** after_round_start() */
  afterRoundStart(): void {
    if (this.deleteAfterRoundstart) this.qdel();
  }
}

/** Spawners pick random loot from a weighted list then delete themselves. Maint loot lives here */
export class LootSpawner extends Effect {
  override type = "/obj/effect/spawner/lootdrop";
  loot: Record<string, number> | string[] = {};
  lootcount = 1;
  lootdoubles = true;
  fanOut = false;

  override initialize() {
    super.initialize();
    const t = this.getTurf();
    const entries: [string, number][] = Array.isArray(this.loot) ? this.loot.map((p) => [p, 1]) : Object.entries(this.loot ?? {}).map(([p, w]) => [p, Number(w) || 1]);
    const pool = entries.filter(([p]) => p === "" || p === "null" || typeExists(p));
    for (let i = 0; i < this.lootcount && pool.length && t; i++) {
      const total = pool.reduce((a, [, w]) => a + w, 0);
      let r = Math.random() * total;
      let chosen = pool[0];
      for (const e of pool) {
        r -= e[1];
        if (r <= 0) {
          chosen = e;
          break;
        }
      }
      if (!this.lootdoubles) pool.splice(pool.indexOf(chosen), 1);
      if (chosen[0] && chosen[0] !== "null") {
        const thing = world.spawn<Movable>(chosen[0], t);
        if (this.fanOut) {
          thing.pixelX = rand(-8, 8);
          thing.pixelY = rand(-8, 8);
        }
      }
    }
    this.qdel();
  }
}

/** /obj/effect/spawner/structure (window spawners on maps). spawn the list and go */
export class StructureSpawner extends Effect {
  override type = "/obj/effect/spawner/structure";
  spawnList: string[] = [];
  override initialize() {
    super.initialize();
    const t = this.getTurf();
    for (const p of this.spawnList ?? []) if (typeExists(p) && t) world.spawn(p, t, { dir: this.dir });
    this.qdel();
  }
}

/** /obj/effect/abstract: effects that are part of something else, untouched by explosions */
export class AbstractEffect extends Effect {
  override type = "/obj/effect/abstract";
  override exAct() {}
}

/** /obj/effect/decal: anything an explosion reaches is wiped away */
export class Decal extends Effect {
  override type = "/obj/effect/decal";
  override exAct(_severity?: number) {
    this.qdel();
  }
}

/** Blood, vomit, oil, dirt. Janitors exist for these */
export class Cleanable extends Decal {
  override type = "/obj/effect/decal/cleanable";
  randomIconStates: string[] | null = null;
  bloodState = "";
  /** What can be scooped up off the floor */
  reagents!: Reagents;
  override initialize() {
    super.initialize();
    if (this.randomIconStates?.length) this.iconState = pick(this.randomIconStates);
    this.reagents = new Reagents(300, this);
    // One splat of the same kind per tile is enough
    const t = this.getTurf();
    if (t) for (const c of t.contents) if (c !== this && c.type === this.type && !c.destroyed && !this.isType("/obj/effect/decal/cleanable/blood/gibs")) {
      this.qdel();
      return;
    }
    if (t && isStationLevel(t.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_created", 1, this.name);
  }
  override destroy() {
    const T = this.getTurf();
    if (T && isStationLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_destroyed", 1, this.name);
    super.destroy();
  }
  /** The reagents react to the blast (black powder goes off) before the decal is wiped away */
  override exAct(severity?: number) {
    for (const R of [...this.reagents.list]) R.onExAct(0);
    super.exAct(severity);
  }
}

export class GibSpawner extends Effect {
  override type = "/obj/effect/gibspawner";
  override initialize() {
    super.initialize();
    const t = this.getTurf();
    if (t) {
      for (let i = 0; i < 3; i++) {
        const g = world.spawn("/obj/effect/decal/cleanable/blood/gibs", t);
        g.pixelX = rand(-10, 10);
        g.pixelY = rand(-10, 10);
      }
      world.spawn("/obj/effect/decal/cleanable/blood", t);
    }
    this.qdel();
  }
}

/** Sparks! from welders, emags, broken machines. Purely visual, deletes itself */
export class Sparks extends Effect {
  override type = "/obj/effect/particle_effect/sparks";
  override initialize() {
    super.initialize();
    this.playSound(pick(["sound/effects/sparks1.ogg", "sound/effects/sparks2.ogg", "sound/effects/sparks3.ogg", "sound/effects/sparks4.ogg"]), 50, true);
    this.addTimer(() => this.qdel(), 10);
  }
}

/** do_sparks(), or a spark_spread of another kind of sparks (the quantum ones) */
export function doSparks(n: number, loc: import("../../engine/atom").Atom, sparkType = "/obj/effect/particle_effect/sparks") {
  const t = loc.getTurf();
  if (!t) return;
  for (let i = 0; i < Math.min(n, 3); i++) {
    const s = world.spawn(sparkType, t);
    if (prob(50)) {
      s.pixelX = rand(-8, 8);
      s.pixelY = rand(-8, 8);
    }
  }
}

/** temp_visual: a short-lived effect that clears itself up after `duration` deciseconds, facing a random way */
export class TempVisual extends Effect {
  override type = "/obj/effect/temp_visual";
  duration = 10;
  randomdir = true;
  override exAct() {}
  override initialize() {
    super.initialize();
    if (this.randomdir) this.dir = pick([1, 2, 4, 8]);
    // A duration of 0 means the effect manages its own lifetime
    if (this.duration > 0) this.addTimer(() => this.destroyed || this.qdel(), this.duration);
  }
}

registerType("/obj/effect", Effect);
registerType("/obj/effect/temp_visual", TempVisual);
registerType("/obj/effect/turf_decal", TurfDecal);
registerType("/obj/effect/landmark", Landmark);
registerType("/obj/effect/landmark/start", StartLandmark);
registerType("/obj/effect/spawner/lootdrop", LootSpawner);
registerType("/obj/effect/spawner/structure", StructureSpawner);
/** Gibs, glowing goo, robot debris and alien gibs survive the blast that made them */
class ExplosionProofCleanable extends Cleanable {
  override exAct() {}
}
/** /obj/effect/decal/cleanable/shreds: only a devastating blast clears them, so the shreds it makes stay */
class Shreds extends Cleanable {
  override type = "/obj/effect/decal/cleanable/shreds";
  override exAct(severity?: number) {
    if (severity === 1) this.qdel();
  }
}

registerType("/obj/effect/abstract", AbstractEffect);
registerType("/obj/effect/decal", Decal);
registerType("/obj/effect/decal/cleanable", Cleanable);
for (const path of ["/obj/effect/decal/cleanable/blood/gibs", "/obj/effect/decal/cleanable/greenglow", "/obj/effect/decal/cleanable/robot_debris", "/obj/effect/decal/cleanable/xenoblood/xgibs"]) registerType(path, ExplosionProofCleanable);
registerType("/obj/effect/decal/cleanable/shreds", Shreds);
registerType("/obj/effect/gibspawner", GibSpawner);
registerType("/obj/effect/particle_effect/sparks", Sparks);
registerType("/obj/effect/particle_effect/sparks/quantum", Sparks);
