// Gibs. The spawners a gibbed mob leaves behind (effects/spawners/gibspawner.dm): each throws its kinds of gib decal
// about, carrying the mob's blood DNA (or a stand-in mob's, or a random blood type) and its contagious diseases. The
// gib decals themselves (decals/cleanable/humans.dm, aliens.dm, robots.dm) streak a few tiles leaving splatters or
// oil behind; bloody gibs hold liquid gibs and start to rot two minutes after they land.
import { ALL_DIRS, turnDir } from "@vmstation/shared";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { hasGravity } from "../power/gravity";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Effect, Cleanable, TempVisual, doSparks } from "./effects";
import { Living } from "../mobs/living";
import { addBloodDNA, bloodOf } from "../forensics";
const bloodReplaceDecal = (..._a: unknown[]) => {};
import { randomBloodType } from "../mobs/names";
import { addInfective, getStaticViruses, infectiveDiseases } from "../disease/infective";
import { DISEASE_SPREAD_CONTACT_FLUIDS, type Disease } from "../disease/disease";
import { addRot, MIASMA_GIBS_MOLES } from "../components/rot";
import { pick, pickWeight, prob } from "../util";

const NORTH = 1, SOUTH = 2, EAST = 4, WEST = 8;
const NORTHEAST = 5, SOUTHEAST = 6, NORTHWEST = 9, SOUTHWEST = 10;
const ALLDIRS = [NORTH, SOUTH, EAST, WEST, NORTHEAST, SOUTHEAST, NORTHWEST, SOUTHWEST];
const UP = [NORTH, NORTHEAST, NORTHWEST], DOWN = [SOUTH, SOUTHEAST, SOUTHWEST];
const LEFT = [WEST, NORTHWEST, SOUTHWEST], RIGHT = [EAST, NORTHEAST, SOUTHEAST];

/** Each spawner's gibdirections, set in its Initialize(): one list of directions per gib type */
const GIB_DIRECTIONS: Record<string, number[][]> = {
  "/obj/effect/gibspawner/generic": [[WEST, NORTHWEST, SOUTHWEST, NORTH], [EAST, NORTHEAST, SOUTHEAST, SOUTH], []],
  "/obj/effect/gibspawner/human": [UP, DOWN, LEFT, RIGHT, ALLDIRS, ALLDIRS, []],
  "/obj/effect/gibspawner/human/bodypartless": [UP, DOWN, LEFT, RIGHT, ALLDIRS, []],
  "/obj/effect/gibspawner/xeno": [UP, DOWN, LEFT, RIGHT, ALLDIRS, ALLDIRS, []],
  "/obj/effect/gibspawner/xeno/bodypartless": [UP, DOWN, LEFT, RIGHT, ALLDIRS, []],
  "/obj/effect/gibspawner/larva": [UP, DOWN, [], ALLDIRS],
  "/obj/effect/gibspawner/larva/bodypartless": [UP, DOWN, []],
  "/obj/effect/gibspawner/robot": [UP, DOWN, LEFT, RIGHT, ALLDIRS, ALLDIRS],
};

const typePath = (v: unknown): string | null => (typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null));

/** The cleanable's Initialize(): only diseases that spread through contact with fluids come along */
function infect(decal: Atom, diseases: Disease[]) {
  const toAdd = diseases.filter((D) => D.spreadFlags & DISEASE_SPREAD_CONTACT_FLUIDS);
  if (toAdd.length) addInfective(decal, toAdd);
}

/** /obj/effect/gibspawner */
export class GibSpawner extends Effect {
  override type = "/obj/effect/gibspawner";
  /** Whether sparks spread */
  sparks = 0;
  gibMobType: unknown = null;
  soundToPlay: string | null = "sound/effects/blobattack.ogg";
  soundVol = 60;
  /** Typepaths of the gib decals to spawn */
  gibtypes: unknown[] = [];
  /** How many of each */
  gibamounts: number[] = [];
  /** The mob gibbed, and its diseases: Initialize(mapload, source_mob, diseases) */
  sourceMob: Living | null = null;
  /** get_static_viruses() of the source: the spawners of mobs that carry blood-borne diseases pass them on */
  diseasesFromSource = false;

  override initialize() {
    super.initialize();
    const gibtypes = this.gibtypes.map(typePath);
    const gibamounts = [...this.gibamounts];
    const gibdirections = this.gibDirections(gibamounts);
    if (gibtypes.length !== gibamounts.length || gibamounts.length !== gibdirections.length) {
      this.qdel();
      return;
    }
    if (this.soundToPlay) this.playSound(this.soundToPlay, this.soundVol, true);
    if (this.sparks) doSparks(2, true, this);
    // The DNA to pass to the gibs: the mob's, a stand-in's of the right kind, or some random blood
    let dnaToAdd: Map<string, string>;
    if (this.sourceMob) dnaToAdd = bloodOf(this.sourceMob);
    else if (typePath(this.gibMobType)) {
      const temp = world.spawn<Living>(typePath(this.gibMobType)!, this);
      dnaToAdd = bloodOf(temp);
      temp.qdel();
    } else dnaToAdd = new Map([["Non-human DNA", randomBloodType()]]);
    const diseases = this.diseasesFromSource && this.sourceMob ? getStaticViruses(this.sourceMob) : [];
    const loc = this.loc;
    for (let i = 0; i < gibtypes.length; i++) {
      const path = gibtypes[i];
      if (!path) continue;
      for (let j = 0; j < gibamounts[i]; j++) {
        const gib = world.spawn(path, loc);
        infect(gib, diseases);
        addBloodDNA(gib, dnaToAdd);
        const directions = gibdirections[i];
        if (loc?.isTurf() && directions.length && gib instanceof Gibs) gib.streak(directions);
      }
    }
    this.qdel();
  }

  /** The directions each kind of gib may streak in; the robot spawner also picks how many limbs come off */
  private gibDirections(gibamounts: number[]): number[][] {
    let base = this.type;
    while (!(base in GIB_DIRECTIONS) && base.includes("/", 1)) base = base.slice(0, base.lastIndexOf("/"));
    if (this.isType("/obj/effect/gibspawner/robot")) gibamounts[5] = pick([0, 1, 2]);
    return GIB_DIRECTIONS[base] ?? [];
  }
}

/** The three kinds of gib decal: they don't merge, shrug off explosions, and streak away from where they land */
export abstract class Gibs extends Cleanable {
  override exAct() {}
  /** streak(): a few tiles in one of the directions, leaving a trail */
  streak(directions: readonly number[]) {
    const direction = pick(directions);
    const steps = this.streakLength();
    const diseases = this.trailDiseases();
    void (async () => {
      for (let i = 0; i < steps; i++) {
        await new Promise<void>((r) => this.addTimer(r, 200));
        if (this.destroyed) return;
        if (i > 0) this.leaveTrail(diseases);
        if (!this.step(direction, true)) break;
      }
    })();
  }
  /** pipe_eject(): blood and robot gibs spray out the way they came, or any way at all */
  protected streakFrom(direction: number) {
    this.streak(direction ? [direction, turnDir(direction, -45), turnDir(direction, 45)] : ALL_DIRS);
  }
  /** How many times it tries to move */
  protected abstract streakLength(): number;
  /** COMSIG_GIBS_STREAK: what the trail carries */
  protected trailDiseases(): Disease[] {
    return [];
  }
  protected abstract leaveTrail(diseases: Disease[]): void;
}

/** /obj/effect/decal/cleanable/blood/gibs */
export class BloodGibs extends Gibs {
  override type = "/obj/effect/decal/cleanable/blood/gibs";
  /** Crossed(): a squelch underfoot */
  override crossed(L: Movable, oldLoc: Atom | null) {
    if (L instanceof Living && hasGravity(this.loc as Turf | null)) this.loc?.playSound("sound/effects/gib_step.ogg", L.hasTrait(Trait.LightStep) ? 20 : 50, true);
    super.crossed(L, oldLoc);
  }
  override pipeEject(direction: number) {
    this.streakFrom(direction);
  }
  /** blood/replace_decal(): gibs are cleanable/blood too */
  override replaceDecal(C: Cleanable): boolean {
    bloodReplaceDecal(this, C);
    return super.replaceDecal(C);
  }
  alreadyRotting = false;
  override initialize() {
    super.initialize();
    if (this.destroyed) return;
    this.reagents.add("/datum/reagent/liquidgibs", 5);
    if (this.alreadyRotting) this.startRotting(false);
    else this.addTimer(() => this.startRotting(), 2 * 60 * 1000);
  }
  /** start_rotting() */
  startRotting(rename = true) {
    if (rename) {
      this.name = `rotting ${initial<string>(this.type, "name") ?? this.name}`;
      this.desc += " They smell terrible.";
    }
    addRot(this, MIASMA_GIBS_MOLES);
  }
  /** Zero to two splatters behind it: pick(0, 200; 1, 150; 2, 50) more steps after the first */
  protected streakLength() {
    return 1 + Number(pickWeight({ 0: 200, 1: 150, 2: 50 }));
  }
  /** The infective component hands its diseases to the splatters */
  protected override trailDiseases(): Disease[] {
    return infectiveDiseases(this);
  }
  protected leaveTrail(diseases: Disease[]) {
    const S = world.spawn("/obj/effect/decal/cleanable/blood/splatter", this.loc);
    infect(S, diseases);
  }
}

/** /obj/effect/decal/cleanable/blood/gibs/old: already rotting, some random blood on it */
export class OldBloodGibs extends BloodGibs {
  override type = "/obj/effect/decal/cleanable/blood/gibs/old";
  override initialize() {
    super.initialize();
    if (this.destroyed) return;
    this.dir = pick([1, 2, 4, 8]);
    this.iconState += "-old";
    addBloodDNA(this, new Map([["Non-human DNA", randomBloodType()]]));
  }
}

/** /obj/effect/decal/cleanable/xenoblood/xgibs */
export class XenoGibs extends Gibs {
  override type = "/obj/effect/decal/cleanable/xenoblood/xgibs";
  /** for (i = 0, i < pick(1, 200; 2, 150; 3, 50), i++) */
  protected streakLength() {
    return Number(pickWeight({ 1: 200, 2: 150, 3: 50 }));
  }
  protected leaveTrail() {
    world.spawn("/obj/effect/decal/cleanable/xenoblood/xsplatter", this.loc);
  }
}

/** /obj/effect/decal/cleanable/robot_debris: oil, now and then a spark */
export class RobotDebris extends Gibs {
  override type = "/obj/effect/decal/cleanable/robot_debris";
  override pipeEject(direction: number) {
    if (this.isType("/obj/effect/decal/cleanable/robot_debris/gib")) this.streakFrom(direction);
  }
  protected streakLength() {
    return Number(pickWeight({ 1: 200, 2: 150, 3: 50 }));
  }
  protected leaveTrail() {
    if (prob(40)) world.spawn("/obj/effect/decal/cleanable/oil/streak", this.loc);
    else if (prob(10)) doSparks(3, true, this);
  }
}

/** /obj/effect/temp_visual/gib_animation: the body bursting, flicked for a second and a half */
export class GibAnimation extends TempVisual {
  override type = "/obj/effect/temp_visual/gib_animation";
  override duration = 1500;
}

registerType("/obj/effect/gibspawner", GibSpawner);
registerType("/obj/effect/decal/cleanable/blood/gibs", BloodGibs);
registerType("/obj/effect/decal/cleanable/blood/gibs/old", OldBloodGibs);
registerType("/obj/effect/decal/cleanable/xenoblood/xgibs", XenoGibs);
registerType("/obj/effect/decal/cleanable/robot_debris", RobotDebris);
registerType("/obj/effect/temp_visual/gib_animation", GibAnimation);
