// Procedural mapping (modules/procedural_mapping): map generators fill a region of turfs by running their modules over
// it in order. A module changes turfs and places atoms by chance, optionally refusing to put a thing near things like
// it (or unlike it). There are generators for nature, asteroid rooms, cult and clockwork rooms, lavaland ground, ores
// and lava rivers, shuttle and syndicate rooms, repairs (floors, walls, restored air, mass deletion and reloading part
// of the station from its map), and cellular automata for caves and mazes. They are run by the mapGenerator landmark
// and the Test Nature Map Generator debug verb.
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import { ChangeTurfFlag, type Turf } from "../engine/turf";
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { registerType } from "../engine/registry";
import { isSubtype, subtypesOf } from "../engine/typetree";
import { Movable } from "../engine/movable";
import { OpenTurf, Space } from "./turfs/turfs";
import { Landmark } from "./effects/effects";
import { SSair, copyFromTurf, immediateCalculateAdjacentTurfs } from "./atmos/air";
import { spawnRivers } from "./mining/lavaland_gen";
import { isStationLevel } from "./levels";
import { SSmapping } from "./map_config";
import { addVerb } from "./verb_registry";
import { prompts } from "./input";
import { R_DEBUG } from "../admin/rights";
import type { Player } from "../net/player";
import { prob, rand } from "./util";

/** clusterCheckFlags: what a module won't place near (all within clusterMin to clusterMax tiles) */
enum ClusterCheck {
  /** No checks are done, cluster as much as possible */
  None = 0,
  /** Don't let turfs of DIFFERENT types cluster */
  DifferentTurfs = 1 << 1,
  /** Don't let atoms of DIFFERENT types cluster */
  DifferentAtoms = 1 << 2,
  /** Don't let turfs of the SAME type cluster */
  SameTurfs = 1 << 3,
  /** Don't let atoms of the SAME type cluster */
  SameAtoms = 1 << 4,
  /** Don't let any of the same type cluster */
  Sames = 24,
  /** Don't let any of different types cluster */
  Differents = 6,
  /** Don't let ANY turfs cluster, same and different types */
  AllTurfs = 10,
  /** Don't let ANY atoms cluster, same and different types */
  AllAtoms = 20,
  /** Don't let anything cluster, like, at all */
  All = 30,
}

/** A spawnable list: type path to its percent chance */
type Spawnables = Record<string, number>;

/** The turf at a turf's spot now: a module may have changed it since the region was defined */
const current = (T: Turf) => world.turfAt(T.x, T.y, T.z);
const spotKey = (T: Turf) => `${T.x},${T.y},${T.z}`;

// ---- modules (mapGeneratorModule.dm) ----

/** /datum/mapGeneratorModule */
class MapGeneratorModule {
  protected mother: MapGenerator | null = null;
  protected spawnableAtoms: Spawnables = {};
  protected spawnableTurfs: Spawnables = {};
  protected clusterMax = 5;
  protected clusterMin = 1;
  clusterCheckFlags: number = ClusterCheck.SameAtoms;
  protected allowAtomsOnSpace = false;

  /** sync(): syncs the module up with its mother */
  sync(mum: MapGenerator | null) {
    this.mother = mum;
  }

  /** generate(): place its spawnable atoms and turfs over the whole region */
  generate() {
    if (!this.mother) return;
    for (const T of this.mother.turfs()) this.place(T);
  }

  /** place(): a spawnable atom or turf on this turf */
  place(T: Turf | null): boolean {
    if (!T) return false;
    let clustering = 0;
    // Turfs don't care whether atoms can be placed here
    for (const [turfPath, chance] of Object.entries(this.spawnableTurfs)) {
      if (this.clusterMax && this.clusterMin) {
        // You're the same as me? I hate you I'm going home
        if (this.clusterCheckFlags & ClusterCheck.SameTurfs) {
          clustering = rand(this.clusterMin, this.clusterMax);
          if ([...world.turfsInRange(T, clustering)].some((F) => F.isType(turfPath))) continue;
        }
        // You're DIFFERENT to me? I hate you I'm going home
        if (this.clusterCheckFlags & ClusterCheck.DifferentTurfs) {
          clustering = rand(this.clusterMin, this.clusterMax);
          if ([...world.turfsInRange(T, clustering)].some((F) => !F.isType(turfPath))) continue;
        }
      }
      // Success!
      if (prob(chance)) T = T.changeTurf(turfPath);
    }
    // Atoms DO care whether atoms can be placed here
    if (this.checkPlaceAtom(T)) {
      for (const [atomPath, chance] of Object.entries(this.spawnableAtoms)) {
        if (this.clusterMax && this.clusterMin) {
          if (this.clusterCheckFlags & ClusterCheck.SameAtoms) {
            clustering = rand(this.clusterMin, this.clusterMax);
            if (movablesInRange(T, clustering).some((M) => M.isType(atomPath))) continue;
          }
          // You're DIFFERENT from me? I hate you I'm going home
          if (this.clusterCheckFlags & ClusterCheck.DifferentAtoms) {
            clustering = rand(this.clusterMin, this.clusterMax);
            if (movablesInRange(T, clustering).some((M) => !M.isType(atomPath))) continue;
          }
        }
        if (prob(chance)) world.spawn(atomPath, T);
      }
    }
    return true;
  }

  /** checkPlaceAtom(): no atoms on dense turfs, next to dense things, or in space unless allowed */
  protected checkPlaceAtom(T: Turf | null): boolean {
    if (!T) return false;
    if (T.density) return false;
    if (T.contents.some((A) => A.density)) return false;
    return this.allowAtomsOnSpace || !(T instanceof Space);
  }
}

/** range(): the movables on the turfs in range */
function movablesInRange(T: Turf, r: number): Movable[] {
  return [...world.turfsInRange(T, r)].flatMap((F) => F.contents.filter((c): c is Movable => c instanceof Movable));
}

/** /datum/mapGeneratorModule/bottomLayer: a turf over the whole region, like a fill colour on a bottom layer */
class BottomLayer extends MapGeneratorModule {
  override clusterCheckFlags: number = ClusterCheck.None;
}

/** /datum/mapGeneratorModule/splatterLayer: turfs and atoms over SOME of the region */
class SplatterLayer extends MapGeneratorModule {
  override clusterCheckFlags: number = ClusterCheck.All;
}

/** /datum/mapGeneratorModule/denseLayer: turfs and atoms over a lot of the region, like a dense forest */
class DenseLayer extends MapGeneratorModule {
  override clusterCheckFlags: number = ClusterCheck.None;
}

// ---- helper modules (mapGeneratorModules/helpers.dm) ----

/** repressurize: restores the air, in case it was run in space */
class Repressurize extends BottomLayer {
  override generate() {
    if (!this.mother) return;
    const map = this.mother.turfs();
    for (const T of map) SSair.removeFromActive(T);
    for (const T of map) {
      if (!(T instanceof OpenTurf)) continue;
      if (T.air) copyFromTurf(T.air, T);
      SSair.addToActive(T);
    }
  }
}

/** massdelete: everything on the region goes. Its deleteturfs reads backwards: with it the turfs are kept, without
 * it they are made afresh */
class MassDelete extends BottomLayer {
  protected deleteturfs = true;
  protected ignoreTypes: string[] = [];

  override generate() {
    if (!this.mother) return;
    for (const T of this.mother.turfs()) emptyTurf(T, this.deleteturfs ? null : T.type, this.ignoreTypes, ChangeTurfFlag.ForceOp);
  }
}
class MassDeleteNoMobs extends MassDelete {
  protected override ignoreTypes = ["/mob"];
}
class MassDeleteLeaveTurfs extends MassDelete {
  protected override deleteturfs = false;
}
class MassDeleteRegeneration extends MassDelete {
  protected override deleteturfs = false;
  protected override ignoreTypes = ["/mob"];
}

/** Never deleted by turf/empty() */
const EMPTY_IGNORED = ["/mob/dead", "/obj/effect/landmark", "/obj/docking_port"];

/** turf/empty(): delete everything here but ghosts, landmarks and docking ports (and what the ignore list keeps, with
 * what is inside it), then change the turf if given one */
function emptyTurf(T: Turf, turfType: string | null, ignoreTypes: string[], flags: number) {
  const contents: Atom[] = [];
  const processing: Atom[] = [T];
  for (let i = 0; i < processing.length; i++) {
    const A = processing[i];
    if (ignoreTypes.some((t) => A.isType(t))) continue;
    processing.push(...A.contents);
    contents.push(A);
  }
  for (const thing of contents) if (thing !== T && !EMPTY_IGNORED.some((t) => thing.isType(t))) thing.qdel();
  if (turfType) {
    const newT = T.changeTurf(turfType, undefined, flags);
    SSair.removeFromActive(newT);
    immediateCalculateAdjacentTurfs(newT);
    SSair.addToActive(newT, true);
  }
}

/** border: only places atoms and turfs on the region's edge */
class Border extends MapGeneratorModule {
  override clusterCheckFlags: number = ClusterCheck.None;

  override generate() {
    if (!this.mother) return;
    for (const T of this.mother.turfs()) if (this.isBorder(T)) this.place(T);
  }

  /** is_border() */
  private isBorder(T: Turf): boolean {
    for (const direction of [SOUTH, EAST, WEST, NORTH]) {
      const S = T.getStep(direction);
      if (S && this.mother!.contains(S)) continue;
      return true;
    }
    return false;
  }
}

// ---- nature (mapGeneratorModules/nature.dm) ----

class PineTrees extends MapGeneratorModule {
  protected override spawnableAtoms = { "/obj/structure/flora/tree/pine": 30 };
}
class DeadTrees extends MapGeneratorModule {
  protected override spawnableAtoms = { "/obj/structure/flora/tree/dead": 10 };
}
/** A random assortment of bushes */
class RandBushes extends MapGeneratorModule {
  constructor() {
    super();
    this.spawnableAtoms = {};
    for (const t of ["/obj/structure/flora/ausbushes", ...subtypesOf("/obj/structure/flora/ausbushes")]) this.spawnableAtoms[t] = 20;
  }
}
/** A random assortment of rocks and rockpiles */
class RandRocks extends MapGeneratorModule {
  protected override spawnableAtoms = { "/obj/structure/flora/rock": 40, "/obj/structure/flora/rock/pile": 20 };
}
class GrassTurfs extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/grass": 100 };
}
/** Grass tufts with a high spawn chance */
class GrassTufts extends DenseLayer {
  protected override spawnableTurfs = {};
  protected override spawnableAtoms = { "/obj/structure/flora/ausbushes/grassybush": 75 };
}

// ---- Cabin.dm's forest, removed from the new cabin map ----

/** /datum/mapGeneratorModule/snow: atoms only on snow */
class SnowModule extends MapGeneratorModule {
  protected override checkPlaceAtom(T: Turf | null): boolean {
    if (T?.isType("/turf/open/floor/plating/asteroid/snow")) return super.checkPlaceAtom(T);
    return false;
  }
}
class SnowBottomLayer extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/plating/asteroid/snow/atmosphere": 100 };
}
class SnowPineTrees extends SnowModule {
  protected override spawnableAtoms = { "/obj/structure/flora/tree/pine": 30 };
}
class SnowDeadTrees extends SnowModule {
  protected override spawnableAtoms = { "/obj/structure/flora/tree/dead": 10 };
}
class SnowRandBushes extends SnowModule {
  constructor() {
    super();
    this.spawnableAtoms = {};
    for (const t of ["/obj/structure/flora/ausbushes", ...subtypesOf("/obj/structure/flora/ausbushes")]) this.spawnableAtoms[t] = 1;
  }
}
class SnowBunnies extends SnowModule {
  protected override spawnableAtoms = { "/mob/living/simple_animal/chicken/rabbit": 0.5 };
}
class SnowRandIceRocks extends SnowModule {
  protected override spawnableAtoms = { "/obj/structure/flora/rock/icy": 5, "/obj/structure/flora/rock/pile/icy": 5 };
}

// ---- asteroid ----

class AsteroidTurfs extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/plating/asteroid": 100 };
}
class AsteroidWallsFill extends BottomLayer {
  protected override spawnableTurfs = { "/turf/closed/mineral": 100 };
}
class AsteroidWallsBorder extends Border {
  protected override spawnableTurfs = { "/turf/closed/mineral": 100 };
}
class AsteroidWallsSplatter extends SplatterLayer {
  override clusterCheckFlags: number = ClusterCheck.None;
  protected override spawnableTurfs = { "/turf/closed/mineral": 30 };
}
/** tgstation PR #27761 (the lava dwarfs) raised each from 10 to 25 */
class AsteroidMonsters extends SplatterLayer {
  protected override spawnableAtoms = {
    "/mob/living/simple_animal/hostile/asteroid/basilisk": 25,
    "/mob/living/simple_animal/hostile/asteroid/hivelord": 25,
    "/mob/living/simple_animal/hostile/asteroid/goliath": 25,
  };
}

// ---- cult and clockwork ----

class CultFloor extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/engine/cult": 100 };
}
class CultWalls extends Border {
  protected override spawnableTurfs = { "/turf/closed/wall/mineral/cult": 100 };
}
class ClockFloor extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/clockwork": 100 };
}
class ClockWalls extends Border {
  protected override spawnableTurfs = { "/turf/closed/wall/clockwork": 100 };
}

// ---- lavaland ----

class LavalandDefault extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/plating/asteroid/basalt/lava_land_surface": 100 };
}
class LavalandMineral extends BottomLayer {
  protected override spawnableTurfs: Spawnables = { "/turf/closed/mineral/random/volcanic": 100 };
}
class LavalandMineralDense extends LavalandMineral {
  protected override spawnableTurfs = { "/turf/closed/mineral/random/high_chance/volcanic": 100 };
}

/** river: lava rivers across the lavaland generator's region */
class River extends MapGeneratorModule {
  private riverType = "/turf/open/lava/smooth";
  private riverNodes = 4;

  override generate() {
    const L = this.mother;
    if (!(L instanceof LavalandGenerator)) return;
    const level = world.level(L.startZ);
    if (!level) return;
    spawnRivers(level, this.riverNodes, this.riverType, undefined, { minX: L.minX, minY: L.minY, maxX: L.maxX, maxY: L.maxY });
  }
}

// ---- repair ----

class RepairFloorPlasteel extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/plasteel": 100 };
  protected ignoreWall = false;
  protected override allowAtomsOnSpace = true;

  override place(T: Turf | null): boolean {
    if (T?.isType("/turf/closed") && !this.ignoreWall) return false;
    return super.place(T);
  }
}
class RepairFloorFlatten extends RepairFloorPlasteel {
  protected override ignoreWall = true;
}
class NormalWalls extends Border {
  protected override spawnableTurfs = { "/turf/closed/wall": 100 };
  protected override allowAtomsOnSpace = true;
}

/** GLOB.reloading_map: a reload is under way (build mode won't start another) */
let reloadingMap = false;
export const isReloadingMap = () => reloadingMap;

/** reload_station_map: the station's map loaded again over the region */
class ReloadStationMap extends MapGeneratorModule {
  override generate() {
    const mother = this.mother;
    if (!(mother instanceof ReloadStationMapGenerator)) return;
    reloadingMap = true;
    // This is kind of finicky on multi-Z maps, but the reader would need changing to allow Z cropping
    let zOffset = world.levelsWithTrait("station")[0]?.z ?? world.stationZ;
    zOffset += world.reloadRegion(SSmapping.config.stationJson(), zOffset, mother.xLow, mother.yLow, mother.xHigh, mother.yHigh);
    reloadingMap = false;
  }
}

// ---- shuttle and syndicate ----

class ShuttleFloor extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/plasteel/shuttle": 100 };
}
class ShuttleWalls extends Border {
  protected override spawnableTurfs = { "/turf/closed/wall/mineral/titanium": 100 };
}
class SyndieFloor extends BottomLayer {
  protected override spawnableTurfs = { "/turf/open/floor/plasteel/shuttle/red/syndicate": 100 };
}
class SyndieWalls extends Border {
  protected override spawnableTurfs = { "/turf/closed/wall/r_wall": 100 };
}
class SyndieFurniture extends MapGeneratorModule {
  override clusterCheckFlags: number = ClusterCheck.All;
  protected override spawnableAtoms = {
    "/obj/structure/table": 20, "/obj/structure/chair": 15, "/obj/structure/chair/stool": 10, "/obj/structure/frame/computer": 15,
    "/obj/item/storage/toolbox/syndicate": 15, "/obj/structure/closet/syndicate": 25, "/obj/machinery/suit_storage_unit/syndicate": 15,
  };
}
class SyndieMobs extends SplatterLayer {
  protected override spawnableAtoms = {
    "/mob/living/simple_animal/hostile/syndicate": 30, "/mob/living/simple_animal/hostile/syndicate/melee": 20,
    "/mob/living/simple_animal/hostile/syndicate/ranged": 20, "/mob/living/simple_animal/hostile/viscerator": 30,
  };
}

// ---- generators (mapGenerator.dm) ----

type ModuleClass = new () => MapGeneratorModule;

/** /datum/mapGenerator */
export class MapGenerator {
  /** The region, by spot */
  private map = new Map<string, Turf>();
  protected modules: MapGeneratorModule[] = [];
  buildmodeName = "Undocumented";

  constructor(readonly type: string, moduleTypes: ModuleClass[] = [], buildmodeName?: string) {
    if (buildmodeName) this.buildmodeName = buildmodeName;
    // "/datum/mapGenerator/" is twenty characters, and copytext() starts from the last of them
    if (this.buildmodeName === "Undocumented") this.buildmodeName = type.slice(19);
    this.initialiseModules(moduleTypes);
  }

  /** The turfs of the region, as they are now */
  turfs(): Turf[] {
    return [...this.map.values()].map(current).filter((T): T is Turf => !!T);
  }

  contains(T: Turf) {
    return this.map.has(spotKey(T));
  }

  get moduleList(): readonly MapGeneratorModule[] {
    return this.modules;
  }

  /** defineRegion(): the box between two corners */
  defineRegion(Start: Turf | null, End: Turf | null, replace = false): Turf[] | false {
    if (!this.checkRegion(Start, End)) return false;
    if (replace) this.undefineRegion();
    for (const T of block(Start!, End!)) this.map.set(spotKey(T), T);
    return this.turfs();
  }

  /** defineCircularRegion(): as a circle, or a sphere over several levels */
  defineCircularRegion(Start: Turf | null, End: Turf | null, replace = false): Turf[] | false {
    if (!this.checkRegion(Start, End)) return false;
    const centerX = Math.max(Math.abs((End!.x + Start!.x) / 2), 1);
    const centerY = Math.max(Math.abs((End!.y + Start!.y) / 2), 1);
    const lilZ = Math.min(Start!.z, End!.z);
    const bigZ = Math.max(Start!.z, End!.z);
    // Spherical maps! woo!
    const sphereMagic = Math.max(Math.abs(bigZ - lilZ / 2), 1);
    // The biggest displacement is the radius
    const radius = Math.abs(Math.max(centerX, centerY));
    if (replace) this.undefineRegion();
    // Even sphere correction engage
    const offByOneOffset = bigZ % 2 === 0 ? 0 : 1;
    for (let i = lilZ; i <= bigZ + offByOneOffset; i++) {
      const theRadius = i !== sphereMagic ? Math.max(radius / Math.max(2 * Math.abs(sphereMagic - i), 1), 1) : radius;
      const center = world.turfAt(Math.trunc(centerX), Math.trunc(centerY), i);
      if (center) for (const T of circlerange(center, theRadius)) this.map.set(spotKey(T), T);
    }
    return this.turfs();
  }

  /** undefineRegion(): empties the map list, he's dead jim */
  undefineRegion() {
    this.map.clear();
  }

  /** checkRegion(): rejects bad region coordinates */
  protected checkRegion(Start: Turf | null, End: Turf | null): boolean {
    if (!Start || !End) return false;
    const maxx = Math.max(...world.levels.map((l) => l.width));
    const maxy = Math.max(...world.levels.map((l) => l.height));
    const maxz = world.levels.length;
    return !(Start.x > maxx || End.x > maxx || Start.y > maxy || End.y > maxy || Start.z > maxz || End.z > maxz);
  }

  /** generate(): every module (re)generates, in order */
  generate() {
    this.syncModules();
    for (const mod of this.modules) mod.generate();
  }

  /** generateOneTurf(): every module places on just this turf */
  generateOneTurf(T: Turf | null) {
    if (!T) return;
    this.syncModules();
    for (const mod of this.modules) mod.place(T);
  }

  /** initialiseModules() */
  private initialiseModules(moduleTypes: ModuleClass[]) {
    for (const M of moduleTypes) this.modules.push(new M());
    this.syncModules();
  }

  /** syncModules() */
  protected syncModules() {
    for (const mod of this.modules) mod.sync(this);
  }
}

/** block(): every turf in the box between two corners, over every level between them */
export function block(A: Turf, B: Turf): Turf[] {
  const out: Turf[] = [];
  for (let z = Math.min(A.z, B.z); z <= Math.max(A.z, B.z); z++) {
    for (let y = Math.min(A.y, B.y); y <= Math.max(A.y, B.y); y++) {
      for (let x = Math.min(A.x, B.x); x <= Math.max(A.x, B.x); x++) {
        const T = world.turfAt(x, y, z);
        if (T) out.push(T);
      }
    }
  }
  return out;
}

/** circlerange(): the turfs within a radius, rounder than a square */
function circlerange(center: Turf, radius: number): Turf[] {
  const rsq = radius * (radius + 0.5);
  return [...world.turfsInRange(center, Math.floor(radius))].filter((T) => (T.x - center.x) ** 2 + (T.y - center.y) ** 2 <= rsq);
}

/** /datum/mapGenerator/lavaland: remembers its region for the rivers */
class LavalandGenerator extends MapGenerator {
  startZ = 0;
  minX = 0;
  minY = 0;
  maxX = 0;
  maxY = 0;

  override defineRegion(Start: Turf | null, End: Turf | null, replace = false) {
    // The original reads the corners before checking them
    if (!Start || !End) return false;
    this.startZ = Start.z;
    this.minX = Math.min(Start.x, End.x);
    this.minY = Math.min(Start.y, End.y);
    this.maxX = Math.max(Start.x, End.x);
    this.maxY = Math.max(Start.y, End.y);
    return super.defineRegion(Start, End, replace);
  }
}

/** /datum/mapGenerator/repair/reload_station_map: only over the station */
export class ReloadStationMapGenerator extends MapGenerator {
  xLow = 0;
  xHigh = 0;
  yLow = 0;
  yHigh = 0;
  z = 0;
  private loader: ReloadStationMap | null = null;

  constructor(type: string, moduleTypes: ModuleClass[], buildmodeName: string, private readonly cleanload: boolean) {
    super(type, moduleTypes, buildmodeName);
  }

  override defineRegion(start: Turf | null, end: Turf | null, replace = false) {
    const r = super.defineRegion(start, end, replace);
    if (!start || !end || !isStationLevel(start.z) || !isStationLevel(end.z)) return r;
    this.xLow = Math.min(start.x, end.x);
    this.yLow = Math.min(start.y, end.y);
    this.xHigh = Math.max(start.x, end.x);
    this.yHigh = Math.max(start.y, end.y);
    this.z = world.levelsWithTrait("station")[0]?.z ?? world.stationZ;
    return r;
  }

  /** generate(): the mass deletion first if it's a clean load, then the reload */
  override generate() {
    this.loader ??= new ReloadStationMap();
    // Trigger mass deletion
    if (this.cleanload) super.generate();
    if (!this.modules.includes(this.loader)) this.modules.push(this.loader);
    this.syncModules();
    this.loader.generate();
  }
}

/** /datum/mapGenerator/ca: very simple cellular automata, mostly for better caves */
class CellularGenerator extends MapGenerator {
  /** 0 -> 1, 1 -> 1 */
  protected bRule: number[] = [];
  /** 0 -> 0, 1 -> 1 */
  protected sRule: number[] = [];
  protected iterations = 1;
  protected loopEdges = false;
  /** if loop_edges is off */
  protected edgeValue = 1;
  private oldState: number[][] = [];
  private currentState: number[][] = [];
  private width = 10;
  private height = 10;
  protected typeMap = ["/turf/open/floor/plating", "/turf/closed/wall"];
  private start: Turf | null = null;

  override defineRegion(Start: Turf | null, End: Turf | null, replace = false) {
    const r = super.defineRegion(Start, End, replace);
    if (!Start || !End) return r;
    const minX = Math.min(Start.x, End.x);
    const maxX = Math.max(Start.x, End.x);
    const minY = Math.min(Start.y, End.y);
    const maxY = Math.max(Start.y, End.y);
    this.width = maxX - minX;
    this.height = maxY - minY;
    // We assume 2D everywhere anyway
    this.start = world.turfAt(minX, minY, Start.z);
    return r;
  }

  /** initialize(): random cells. The current state is a shallow copy, so both share their columns */
  private initialiseState() {
    this.oldState = [];
    for (let i = 0; i < this.width; i++) {
      this.oldState[i] = [];
      for (let j = 0; j < this.height; j++) this.oldState[i][j] = rand(0, 1);
    }
    this.currentState = [...this.oldState];
  }

  /** generate(): abandon all hope for efficiency all who enter here */
  override generate() {
    this.initialiseState();
    for (let generation = 0; generation < this.iterations; generation++) {
      for (let i = 1; i <= this.width; i++) for (let j = 1; j <= this.height; j++) this.currentState[i - 1][j - 1] = this.applyRule(i, j);
      // Copy the state over
      this.oldState = [...this.currentState];
    }
    const start = this.start;
    if (!start) return;
    for (let i = 1; i <= this.width; i++) {
      for (let j = 1; j <= this.height; j++) {
        const T = world.turfAt(start.x + i - 1, start.y + j - 1, start.z);
        T?.changeTurf(this.typeMap[this.currentState[i - 1][j - 1]]);
      }
    }
  }

  /** apply_rule() */
  private applyRule(i: number, j: number): number {
    let value = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        let nX = i + dx;
        let nY = j + dy;
        if (nX < 1 || nX > this.width || nY < 1 || nY > this.height) {
          if (this.loopEdges) {
            if (nX < 1) nX = this.width;
            else if (nX > this.width) nX = 1;
            if (nY < 1) nY = this.height;
            else if (nY > this.height) nY = 1;
          } else {
            value += this.edgeValue;
            continue;
          }
        }
        value += this.oldState[nX - 1][nY - 1];
      }
    }
    value -= this.oldState[i - 1][j - 1];
    if (this.bRule.includes(value)) return 1;
    if (this.sRule.includes(value)) return this.oldState[i - 1][j - 1];
    return 0;
  }
}

class CavesGenerator extends CellularGenerator {
  protected override bRule = [5, 6, 7, 8];
  protected override sRule = [4];
  protected override typeMap = ["/turf/open/floor/plating/asteroid/basalt", "/turf/closed/mineral/volcanic"];
  protected override iterations = 5;
}

class MazeGenerator extends CellularGenerator {
  protected override bRule = [3];
  protected override sRule = [1, 2, 3, 4, 5];
  protected override iterations = 20;
  protected override edgeValue = 0;
}

// ---- the generators by type ----

const REPAIR_FLOOR: ModuleClass[] = [RepairFloorPlasteel, Repressurize];
const GENERATORS = new Map<string, () => MapGenerator>();
/** subtypesof(/datum/mapGenerator) that can be made */
export const mapGeneratorTypes = () => [...GENERATORS.keys()].filter((t) => t !== "/datum/mapGenerator");
function addGenerator(type: string, modules: ModuleClass[], name?: string) {
  GENERATORS.set(type, () => new MapGenerator(type, modules, name));
}
addGenerator("/datum/mapGenerator/repressurize", [Repressurize], "Block: Restore Roundstart Air Contents");
addGenerator("/datum/mapGenerator/massdelete", [MassDelete], "Block: Full Mass Deletion");
addGenerator("/datum/mapGenerator/massdelete/nomob", [MassDeleteNoMobs], "Block: Mass Deletion - Leave Mobs");
addGenerator("/datum/mapGenerator/massdelete/noturf", [MassDeleteLeaveTurfs], "Block: Mass Deletion - Leave Turfs");
addGenerator("/datum/mapGenerator/massdelete/regen", [MassDeleteRegeneration], "Block: Mass Deletion - Leave Mobs and Turfs");
addGenerator("/datum/mapGenerator/asteroid/hollow", [AsteroidTurfs, AsteroidWallsBorder], "Pattern: Asteroid Room [AIRLESS!]");
addGenerator("/datum/mapGenerator/asteroid/hollow/random", [AsteroidTurfs, AsteroidWallsBorder, AsteroidWallsSplatter], "Pattern: Asteroid Room: Splatter Walls [AIRLESS!]");
addGenerator("/datum/mapGenerator/asteroid/hollow/random/monsters", [AsteroidTurfs, AsteroidWallsBorder, AsteroidWallsSplatter, AsteroidMonsters], "Pattern: Asteroid Room: Splatter Walls + Monsters [AIRLESS!]");
addGenerator("/datum/mapGenerator/asteroid/filled", [AsteroidWallsFill], "Block: Asteroid Walls");
addGenerator("/datum/mapGenerator/cult", [CultFloor, CultWalls, Repressurize], "Pattern: Cult Room");
addGenerator("/datum/mapGenerator/clock", [ClockFloor, ClockWalls, Repressurize], "Pattern: Clockwork Room");
addGenerator("/datum/mapGenerator/cult/floor", [CultFloor, Repressurize], "Block: Cult Floor");
addGenerator("/datum/mapGenerator/clock/floor", [ClockFloor, Repressurize], "Block: Clockwork Floor");
GENERATORS.set("/datum/mapGenerator/lavaland", () => new LavalandGenerator("/datum/mapGenerator/lavaland", [River], "Pattern: Lava Rivers"));
GENERATORS.set("/datum/mapGenerator/lavaland/ground_only", () => new LavalandGenerator("/datum/mapGenerator/lavaland/ground_only", [LavalandDefault], "Block: Lavaland Floor"));
GENERATORS.set("/datum/mapGenerator/lavaland/dense_ores", () => new LavalandGenerator("/datum/mapGenerator/lavaland/dense_ores", [LavalandMineralDense], "Block: Lavaland Ores: Dense"));
GENERATORS.set("/datum/mapGenerator/lavaland/normal_ores", () => new LavalandGenerator("/datum/mapGenerator/lavaland/normal_ores", [LavalandMineral], "Block: Lavaland Ores"));
addGenerator("/datum/mapGenerator/nature", [GrassTurfs, PineTrees, DeadTrees, RandBushes, RandRocks, GrassTufts], "Pattern: Nature");
addGenerator("/datum/mapGenerator/snowy", [SnowBottomLayer, SnowPineTrees, SnowDeadTrees, SnowRandBushes, SnowRandIceRocks, SnowBunnies]);
addGenerator("/datum/mapGenerator/repair", REPAIR_FLOOR, "Repair: Floor");
addGenerator("/datum/mapGenerator/repair/delete_walls", [RepairFloorFlatten, Repressurize], "Repair: Floor: Flatten Walls");
addGenerator("/datum/mapGenerator/repair/enclose_room", [RepairFloorFlatten, NormalWalls, Repressurize], "Repair: Generate Aired Room");
GENERATORS.set("/datum/mapGenerator/repair/reload_station_map", () => new ReloadStationMapGenerator("/datum/mapGenerator/repair/reload_station_map", [MassDeleteNoMobs], "Repair: Reload Block [DO NOT USE]", false));
GENERATORS.set("/datum/mapGenerator/repair/reload_station_map/clean", () => new ReloadStationMapGenerator("/datum/mapGenerator/repair/reload_station_map/clean", [MassDeleteNoMobs], "Repair: Reload Block - Mass Delete", true));
GENERATORS.set("/datum/mapGenerator/repair/reload_station_map/clean/in_place", () => new ReloadStationMapGenerator("/datum/mapGenerator/repair/reload_station_map/clean/in_place", [MassDeleteRegeneration], "Repair: Reload Block - Mass Delete - In Place", true));
addGenerator("/datum/mapGenerator/shuttle/full", [ShuttleFloor, ShuttleWalls, Repressurize], "Pattern: Shuttle Room");
addGenerator("/datum/mapGenerator/shuttle/floor", [ShuttleFloor], "Block: Shuttle Floor");
addGenerator("/datum/mapGenerator/syndicate/empty", [SyndieFloor, SyndieWalls, Repressurize], "Pattern: Shuttle Room: Syndicate");
addGenerator("/datum/mapGenerator/syndicate/mobsonly", [SyndieFloor, SyndieWalls, SyndieMobs, Repressurize], "Pattern: Shuttle Room: Syndicate: Mobs");
addGenerator("/datum/mapGenerator/syndicate/furniture", [SyndieFloor, SyndieWalls, SyndieFurniture, Repressurize], "Pattern: Shuttle Room: Syndicate: Furniture");
addGenerator("/datum/mapGenerator/syndicate/full", [SyndieFloor, SyndieWalls, SyndieFurniture, SyndieMobs, Repressurize], "Pattern: Shuttle Room: Syndicate: All");
GENERATORS.set("/datum/mapGenerator/ca/caves", () => new CavesGenerator("/datum/mapGenerator/ca/caves"));
GENERATORS.set("/datum/mapGenerator/ca/maze", () => new MazeGenerator("/datum/mapGenerator/ca/maze"));
GENERATORS.set("/datum/mapGenerator/ca", () => new CellularGenerator("/datum/mapGenerator/ca"));
// The parent types the rest are made from, which have no modules of their own
for (const type of ["/datum/mapGenerator", "/datum/mapGenerator/asteroid", "/datum/mapGenerator/shuttle", "/datum/mapGenerator/syndicate"]) addGenerator(type, []);

/** new path(): a map generator by its type */
export function newMapGenerator(type: string): MapGenerator | null {
  if (GENERATORS.has(type)) return GENERATORS.get(type)!();
  // A subtype only defined in a map
  for (let p = type; p.startsWith("/datum/mapGenerator"); p = p.slice(0, p.lastIndexOf("/"))) {
    if (GENERATORS.has(p) && isSubtype(type, p)) return GENERATORS.get(p)!();
  }
  return null;
}

// ---- the landmark (mapGeneratorObj.dm) ----

/** /obj/effect/landmark/mapGenerator: runs its generator over its box as it's made */
class MapGeneratorLandmark extends Landmark {
  override type = "/obj/effect/landmark/mapGenerator";
  startTurfX = 0;
  startTurfY = 0;
  startTurfZ = -1;
  endTurfX = 0;
  endTurfY = 0;
  endTurfZ = -1;
  mapGeneratorType = "/datum/mapGenerator/nature";
  private mapGenerator: MapGenerator | null = null;

  override initialize() {
    super.initialize();
    if (this.startTurfZ < 0) this.startTurfZ = this.z;
    if (this.endTurfZ < 0) this.endTurfZ = this.z;
    this.mapGenerator = newMapGenerator(this.mapGeneratorType);
    this.mapGenerator?.defineRegion(world.turfAt(this.startTurfX, this.startTurfY, this.startTurfZ), world.turfAt(this.endTurfX, this.endTurfY, this.endTurfZ));
    this.mapGenerator?.generate();
  }
}
registerType("/obj/effect/landmark/mapGenerator", MapGeneratorLandmark);

// ---- the debug verb ----

const CLUSTER_CHOICES: Record<string, number> = {
  None: ClusterCheck.None, All: ClusterCheck.All, Sames: ClusterCheck.Sames, Differents: ClusterCheck.Differents,
  "Same turfs": ClusterCheck.SameTurfs, "Same atoms": ClusterCheck.SameAtoms, "Different turfs": ClusterCheck.DifferentTurfs,
  "Different atoms": ClusterCheck.DifferentAtoms, "All turfs": ClusterCheck.AllTurfs, "All atoms": ClusterCheck.AllAtoms,
};

/** debugNatureMapGenerator(): the nature generator over the box an admin types */
async function debugNatureMapGenerator(p: Player) {
  const N = newMapGenerator("/datum/mapGenerator/nature")!;
  const asker = p.mob ?? p;
  const maxx = Math.max(...world.levels.map((l) => l.width));
  const maxy = Math.max(...world.levels.map((l) => l.height));
  const startInput = await prompts.text(asker, "Map Gen Settings", "Start turf of Map, (X;Y;Z)", 64, "1;1;1");
  // maxx, maxy and the current z, so a mistake only covers one entire z level instead of the entire universe
  const endInput = await prompts.text(asker, "Map Gen Settings", "End turf of Map (X;Y;Z)", 64, `${maxx};${maxy};${p.mob ? p.mob.z : 1}`);
  if (!startInput || !endInput) return p.toChat("Missing Input");
  const startCoords = startInput.split(";");
  const endCoords = endInput.split(";");
  const coord = (c: string[], i: number) => Number.parseFloat(c[i] ?? "");
  const Start = world.turfAt(coord(startCoords, 0), coord(startCoords, 1), coord(startCoords, 2));
  const End = world.turfAt(coord(endCoords, 0), coord(endCoords, 1), coord(endCoords, 2));
  if (!Start || !End) {
    p.toChat("Invalid Turfs");
    p.toChat(`Start Coords: ${startCoords[0]} - ${startCoords[1]} - ${startCoords[2]}`);
    p.toChat(`End Coords: ${endCoords[0]} - ${endCoords[1]} - ${endCoords[2]}`);
    return;
  }
  // Cancelled is null, which isn't "None" and has no flags, so it stops here
  const moduleClusters = await prompts.choose(asker, "Cluster Flags (Cancel to leave unchanged from defaults)", Object.keys(CLUSTER_CHOICES));
  let theCluster: number = ClusterCheck.None;
  if (moduleClusters !== "None") {
    if (!moduleClusters || !CLUSTER_CHOICES[moduleClusters]) return p.toChat("Invalid Cluster Flags");
    theCluster = CLUSTER_CHOICES[moduleClusters];
  }
  if (theCluster) for (const M of N.moduleList) M.clusterCheckFlags = theCluster;
  p.toChat("Defining Region");
  N.defineRegion(Start, End);
  p.toChat("Region Defined");
  p.toChat("Generating Region");
  N.generate();
  p.toChat("Generated Region");
}
addVerb({ name: "debugNatureMapGenerator", label: "Test Nature Map Generator", category: "Debug", rights: R_DEBUG, run: (p) => debugNatureMapGenerator(p) });
