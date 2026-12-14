// Lavaland's terrain at boot, ported from game/turfs/simulated/river.dm (spawn_rivers and Spread) and the cave
// turfs in floor/plating/asteroid.dm. Like SSmapping, after the ruins: lava rivers snake between waypoints in the
// unexplored wastes, then every random rock that rolled a cave digs tunnels, and the tunnels fill with ash flora,
// monsters, tendrils and, in the dangerous parts, megafauna
import { world, type Level } from "../../engine/world";
import { ChangeTurfFlag, type Turf } from "../../engine/turf";
import { typeExists, isSubtype } from "../../engine/typetree";
import { Mineral } from "../turfs/turfs";
import { prob, pick, rand, pickWeight } from "../util";
import { log, LogCategory } from "../../log";

// BYOND dirs and angles
const DIR_ANGLE: Record<number, number> = { 1: 0, 5: 45, 4: 90, 6: 135, 2: 180, 10: 225, 8: 270, 9: 315 };
const ANGLE_DIR: Record<number, number> = Object.fromEntries(Object.entries(DIR_ANGLE).map(([d, a]) => [a, Number(d)]));
const ALLDIRS = [1, 2, 4, 8, 5, 6, 9, 10];
const CARDINALS = [1, 2, 4, 8];
const angle2dir = (a: number) => ANGLE_DIR[((Math.round(a / 45) * 45) % 360 + 360) % 360];
const dir2angle = (d: number) => DIR_ANGLE[d] ?? 0;
const turn = (d: number, a: number) => angle2dir(dir2angle(d) - a);
function step(t: Turf, dir: number): Turf | null {
  const dx = dir & 4 ? 1 : dir & 8 ? -1 : 0;
  const dy = dir & 1 ? 1 : dir & 2 ? -1 : 0;
  return world.turfAt(t.x + dx, t.y + dy, t.z);
}
function dirTo(a: Turf, b: Turf) {
  let d = 0;
  if (b.y > a.y) d |= 1;
  else if (b.y < a.y) d |= 2;
  if (b.x > a.x) d |= 4;
  else if (b.x < a.x) d |= 8;
  return d;
}
const inArea = (t: Turf | null, area: string) => !!t && (t.area.type === area || t.area.type.startsWith(`${area}/`));
/** pickweight(): an entry weighted nothing is given a weight of one, in the list itself */
function pickweight(L: Record<string, number>): string {
  for (const item of Object.keys(L)) if (!L[item]) L[item] = 1;
  return pickWeight(L)!;
}
function rangeTurfs(t: Turf, r: number): Turf[] {
  const out: Turf[] = [];
  for (let x = t.x - r; x <= t.x + r; x++) for (let y = t.y - r; y <= t.y + r; y++) {
    const n = world.turfAt(x, y, t.z);
    if (n) out.push(n);
  }
  return out;
}

/** NO_LAVA_GEN_1 / NO_RUINS_1: ruins are off limits to rivers */
export const NO_LAVA_GEN = new Set<string>();

// ---- rivers ----
const LAVA = "/turf/open/lava/smooth/lava_land_surface";

/** turf/Spread(): the river widens, less likely the further it goes */
function spread(t: Turf, probability: number, loss: number, whitelist: string) {
  if (probability <= 0) return;
  const cardinal: Turf[] = [];
  const diagonal: Turf[] = [];
  let loggedTurfType: string | null = null;
  for (const n of rangeTurfs(t, 1)) {
    if (n === t) continue;
    if ((n.density && !(n instanceof Mineral)) || n.isType("/turf/open/indestructible") || !inArea(n, whitelist) || NO_LAVA_GEN.has(`${n.x},${n.y},${n.z}`)) continue;
    if (!loggedTurfType && n instanceof Mineral) loggedTurfType = n.turfType;
    if (Math.abs(n.x - t.x) + Math.abs(n.y - t.y) === 1) cardinal.push(n);
    else diagonal.push(n);
  }
  const baseturfs = () => (Array.isArray(t.baseturfs) ? [...t.baseturfs] : t.baseturfs);
  // cardinal turfs are always changed but don't always spread
  for (const was of cardinal) {
    // what is there now: an earlier spread may have changed it
    const n = world.turfAt(was.x, was.y, was.z)!;
    if (loggedTurfType && n.isType(loggedTurfType)) continue;
    const c = n.changeTurf(t.type, undefined, ChangeTurfFlag.IgnoreAir, baseturfs());
    if (prob(probability)) spread(c, probability - loss, loss, whitelist);
  }
  // diagonal turfs only sometimes change, but will always spread if changed
  for (const was of diagonal) {
    const n = world.turfAt(was.x, was.y, was.z)!;
    if (!(loggedTurfType && n.isType(loggedTurfType)) && prob(probability)) {
      const c = n.changeTurf(t.type, undefined, ChangeTurfFlag.IgnoreAir, baseturfs());
      spread(c, probability - loss, loss, whitelist);
    } else if (n instanceof Mineral && !n.destroyed) n.changeTurf(n.turfType, undefined, ChangeTurfFlag.IgnoreAir, Array.isArray(n.baseturfs) ? [...n.baseturfs] : n.baseturfs);
  }
}

/** spawn_rivers()'s bounds: RANDOM_LOWER_X and the rest by default */
interface RiverBounds {
  minX?: number;
  minY?: number;
  maxX?: number;
  maxY?: number;
}

/** spawn_rivers(): waypoints in the wastes (four by default), joined by wandering rivers of lava */
export function spawnRivers(lvl: Level, nodes = 4, turfType = LAVA, whitelist = "/area/lavaland/surface/outdoors/unexplored", bounds: RiverBounds = {}) {
  const minX = bounds.minX ?? 50, minY = bounds.minY ?? 50, maxX = Math.min(bounds.maxX ?? 200, lvl.width), maxY = Math.min(bounds.maxY ?? 200, lvl.height);
  const possible: Turf[] = [];
  for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) {
    const t = world.turfAt(x, y, lvl.z);
    if (t) possible.push(t);
  }
  // a turf that will do stays in the list, so two waypoints can share one
  const waypoints: { x: number; y: number; connected: boolean }[] = [];
  while (waypoints.length < nodes && possible.length) {
    const T = pick(possible);
    if (!inArea(T, whitelist) || NO_LAVA_GEN.has(`${T.x},${T.y},${T.z}`)) possible.splice(possible.indexOf(T), 1);
    else waypoints.push({ x: T.x, y: T.y, connected: false });
  }
  for (const w of waypoints) {
    if (w.connected) continue;
    w.connected = true;
    let cur = world.turfAt(w.x, w.y, lvl.z)!.changeTurf(turfType, undefined, ChangeTurfFlag.IgnoreAir);
    const others = waypoints.filter((o) => o !== w);
    if (!others.length) break;
    const other = pick(others);
    const target = world.turfAt(other.x, other.y, lvl.z)!;
    let detouring = false;
    let dir = dirTo(cur, target);
    for (let guard = 0; guard < 2000 && (cur.x !== target.x || cur.y !== target.y); guard++) {
      if (detouring) {
        if (prob(20)) {
          detouring = false;
          dir = dirTo(cur, target);
        }
      } else if (prob(20)) {
        detouring = true;
        dir = turn(dir, prob(50) ? 45 : -45);
      } else dir = dirTo(cur, target);
      const next = step(cur, dir);
      if (!next) break;
      cur = next;
      // Rivers skip ruins
      if (!inArea(cur, whitelist) || NO_LAVA_GEN.has(`${cur.x},${cur.y},${cur.z}`)) {
        detouring = false;
        dir = dirTo(cur, target);
        cur = step(cur, dir) ?? cur;
        continue;
      }
      const river = cur.changeTurf(turfType, undefined, ChangeTurfFlag.IgnoreAir);
      spread(river, 25, 11, whitelist);
      cur = river;
    }
  }
  log(LogCategory.Game, `lavaland rivers: ${waypoints.length} waypoints`);
}

// ---- caves ----
/** Random rocks that rolled a cave turf (minerals.dm), and which cave. They dig after the ruins and rivers */
export const PENDING_CAVES: { turf: Turf; caveType: string }[] = [];

const SPAWN_MEGAFAUNA = "megafauna";
/** SPAWN_BUBBLEGUM */
const SPAWN_BUBBLEGUM = 6;
const CAVE = "/turf/open/floor/plating/asteroid/airless/cave";
const VOLCANIC_CAVE = "/turf/open/floor/plating/asteroid/airless/cave/volcanic";

/** /turf/open/floor/plating/asteroid/airless/cave: digs tunnels out of the rock about it, then becomes a floor */
class Cave {
  length = 100;
  mobSpawnList: Record<string, number>;
  megafaunaSpawnList: Record<string, number>;
  floraSpawnList: Record<string, number>;
  terrainSpawnList: Record<string, number>;
  sanity = true;
  forwardCaveDir = 1;
  backwardCaveDir = 2;
  goingBackwards = true;
  /** where the cave turf is (src) */
  readonly origin: Turf;
  readonly volcanic: boolean;
  /** turf_type: what it and its tunnels become */
  readonly turfType: string;

  /** Initialize(): every cave turf has lists of its own */
  constructor(origin: Turf, volcanic: boolean) {
    this.origin = origin;
    this.volcanic = volcanic;
    this.turfType = volcanic ? "/turf/open/floor/plating/asteroid/basalt/lava_land_surface" : "/turf/open/floor/plating/asteroid/airless";
    this.mobSpawnList = volcanic
      ? {
          "/mob/living/simple_animal/hostile/asteroid/goliath/beast/random": 50, "/obj/structure/spawner/lavaland/goliath": 3,
          "/mob/living/simple_animal/hostile/asteroid/basilisk/watcher/random": 40, "/obj/structure/spawner/lavaland": 2,
          "/mob/living/simple_animal/hostile/asteroid/hivelord/legion/random": 30, "/obj/structure/spawner/lavaland/legion": 3,
          [SPAWN_MEGAFAUNA]: 6, "/mob/living/simple_animal/hostile/asteroid/goldgrub": 10,
        }
      : {
          "/mob/living/simple_animal/hostile/asteroid/goldgrub": 1, "/mob/living/simple_animal/hostile/asteroid/goliath": 5,
          "/mob/living/simple_animal/hostile/asteroid/basilisk": 4, "/mob/living/simple_animal/hostile/asteroid/hivelord": 3,
        };
    this.megafaunaSpawnList = {
      "/mob/living/simple_animal/hostile/megafauna/dragon": 4, "/mob/living/simple_animal/hostile/megafauna/colossus": 2,
      "/mob/living/simple_animal/hostile/megafauna/bubblegum": SPAWN_BUBBLEGUM,
    };
    this.floraSpawnList = {
      "/obj/structure/flora/ash/leaf_shroom": 2, "/obj/structure/flora/ash/cap_shroom": 2, "/obj/structure/flora/ash/stem_shroom": 2,
      "/obj/structure/flora/ash/cacti": 1, "/obj/structure/flora/ash/tall_shroom": 2,
    };
    this.terrainSpawnList = { "/obj/structure/geyser/random": 1 };
  }

  /** get_cave_data() */
  getCaveData(setLength = 0, excludeDir = -1) {
    this.length = setLength || rand(25, 50);
    this.forwardCaveDir = pick(ALLDIRS.filter((d) => d !== excludeDir));
    this.backwardCaveDir = angle2dir(dir2angle(this.forwardCaveDir) + 180);
  }

  /** produce_tunnel_from_data(): the tunnels, then the cave turf itself becomes a floor */
  produceTunnelFromData(tunnelLength = 0, excludedDir = -1) {
    this.getCaveData(tunnelLength, excludedDir);
    this.makeTunnel(this.forwardCaveDir);
    if (this.goingBackwards) this.makeTunnel(this.backwardCaveDir);
    this.spawnFloor(this.origin);
  }

  /** make_tunnel(). Its setDir() turns the cave turf, not the tunnel's dir argument, so tunnels run straight */
  makeTunnel(dir: number) {
    let tunnel: Turf | null = this.origin;
    let nextAngle = pick([45, -45]);
    for (let i = 0; i < this.length; i++) {
      if (!this.sanity) break;
      // We're going at an angle and we want thick angled tunnels
      const L = [45];
      if (dir2angle(dir) % 2) L.push(-45);
      // Expand the edges of our tunnel
      for (const edgeAngle of L) {
        const edge = tunnel ? step(tunnel, angle2dir(dir2angle(dir) + edgeAngle)) : null;
        if (edge instanceof Mineral) this.spawnFloor(edge);
      }
      if (!this.sanity) break;
      // Move our tunnel forward
      tunnel = tunnel ? step(tunnel, dir) : null;
      if (!(tunnel instanceof Mineral)) break;
      // Small chance to have forks in our tunnel; otherwise dig our tunnel
      if (i > 3 && prob(20)) {
        if (tunnel.area.type.startsWith("/area/mine/explored") || (inArea(tunnel, "/area/lavaland/surface/outdoors") && !inArea(tunnel, "/area/lavaland/surface/outdoors/unexplored"))) {
          this.sanity = false;
          break;
        }
        const C = new Cave(world.changeTurf(tunnel, `${this.volcanic ? VOLCANIC_CAVE : CAVE}/has_data`, undefined, ChangeTurfFlag.IgnoreAir), this.volcanic);
        C.goingBackwards = false;
        C.produceTunnelFromData(rand(10, 15), dir);
      } else this.spawnFloor(tunnel);
      // Chance to change our direction left or right
      if (i > 2 && prob(33)) {
        // We can't go a full loop though
        nextAngle = -nextAngle;
        this.origin.dir = angle2dir(dir2angle(dir)) + nextAngle;
      }
    }
  }

  /** SpawnFloor(): flora and a monster, then the floor */
  spawnFloor(T: Turf) {
    for (const NT of rangeTurfs(this.origin, 1)) {
      if (NT.isType("/turf/open/space") || NT.area.type.startsWith("/area/mine/explored") || (inArea(NT, "/area/lavaland/surface/outdoors") && !inArea(NT, "/area/lavaland/surface/outdoors/unexplored"))) {
        this.sanity = false;
        break;
      }
    }
    if (!this.sanity || T.destroyed) return;
    this.spawnFlora(T);
    this.spawnMonster(T);
    world.changeTurf(T, this.turfType, undefined, ChangeTurfFlag.IgnoreAir);
  }

  /** SpawnMonster() */
  spawnMonster(T: Turf) {
    if (!prob(30)) return;
    const loc = this.origin.area;
    if (loc.type.startsWith("/area/mine/explored") || !inArea(this.origin, "/area/lavaland/surface/outdoors/unexplored")) return;
    let randumb = pickweight(this.mobSpawnList);
    while (randumb === SPAWN_MEGAFAUNA) {
      // this is danger. it's boss time.
      if (inArea(this.origin, "/area/lavaland/surface/outdoors/unexplored/danger")) {
        const maybeBoss = pickweight(this.megafaunaSpawnList);
        if (this.megafaunaSpawnList[maybeBoss]) {
          randumb = maybeBoss;
          // there can be only one bubblegum, so don't waste spawns on it
          if (isSubtype(maybeBoss, "/mob/living/simple_animal/hostile/megafauna/bubblegum")) this.megafaunaSpawnList[maybeBoss] = 0;
        }
      } else randumb = pickweight(this.mobSpawnList);
    }
    // prevents mob clumps
    for (const NT of rangeTurfs(T, 12)) {
      for (const H of NT.contents) {
        if (!H.isType("/mob/living/simple_animal/hostile")) continue;
        const dist = Math.max(Math.abs(H.x - this.origin.x), Math.abs(H.y - this.origin.y));
        if ((isSubtype(randumb, "/mob/living/simple_animal/hostile/megafauna") || H.isType("/mob/living/simple_animal/hostile/megafauna")) && dist <= 7) return;
        if (isSubtype(randumb, "/mob/living/simple_animal/hostile/asteroid") || H.isType("/mob/living/simple_animal/hostile/asteroid")) return;
        if ((isSubtype(randumb, "/obj/structure/spawner/lavaland") || H.isType("/obj/structure/spawner/lavaland")) && dist <= 2) return;
      }
    }
    if (typeExists(randumb)) world.spawn(randumb, T);
  }

  /** SpawnFlora(): growing patches, not ridiculous stacks */
  spawnFlora(T: Turf) {
    if (!prob(12)) return;
    if (this.origin.area.type.startsWith("/area/mine/explored") || inArea(this.origin, "/area/lavaland/surface/outdoors/explored")) return;
    const randumb = pickweight(this.floraSpawnList);
    for (const NT of rangeTurfs(T, 4)) for (const F of NT.contents) if (F.isType("/obj/structure/flora/ash") && !F.isType(randumb)) return;
    if (typeExists(randumb)) world.spawn(randumb, T);
  }

  /** SpawnTerrain(): geysers (SpawnFloor has it commented out) */
  spawnTerrain(T: Turf) {
    if (!prob(2)) return;
    if (this.origin.area.type.startsWith("/area/mine/explored") || inArea(this.origin, "/area/lavaland/surface/outdoors/explored")) return;
    const randumb = pickweight(this.terrainSpawnList);
    for (const NT of rangeTurfs(T, 7)) for (const F of NT.contents) if (F.isType("/obj/structure/geyser") && F.isType(randumb)) return;
    if (typeExists(randumb)) world.spawn(randumb, T);
  }
}

/** Every cave the random rocks rolled, in turn, each a cave turf with lists of its own */
export function digCaves(lvl: Level) {
  let dug = 0;
  for (const { turf: t, caveType } of PENDING_CAVES.splice(0)) {
    // A ruin landed on it since
    if (t.destroyed || t.z !== lvl.z || world.turfAt(t.x, t.y, t.z) !== t) continue;
    const T = world.changeTurf(t, caveType, undefined, ChangeTurfFlag.IgnoreAir);
    new Cave(T, isSubtype(caveType, VOLCANIC_CAVE)).produceTunnelFromData();
    dug++;
  }
  log(LogCategory.Game, `lavaland caves: ${dug}`);
}
