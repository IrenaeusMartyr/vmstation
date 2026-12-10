// Lavaland's terrain at boot, ported from game/turfs/simulated/river.dm (spawn_rivers and Spread) and the cave
// turfs in floor/plating/asteroid.dm. Like SSmapping, after the ruins: lava rivers snake between waypoints in the
// unexplored wastes, then every random rock that rolled a cave digs tunnels, and the tunnels fill with ash flora,
// monsters, tendrils and, in the dangerous parts, megafauna
import { world, type Level } from "../../engine/world";
import type { Turf } from "../../engine/turf";
import { typeExists } from "../../engine/typetree";
import { Mineral } from "../turfs/turfs";
import { prob, pick } from "../util";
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
function pickWeight<T>(list: [T, number][]): T {
  const total = list.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [v, w] of list) {
    r -= w;
    if (r <= 0) return v;
  }
  return list[list.length - 1][0];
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
  for (const n of cardinal) {
    if (loggedTurfType && n.isType(loggedTurfType)) continue;
    const c = world.changeTurf(n, t.type);
    if (prob(probability)) spread(c, probability - loss, loss, whitelist);
  }
  for (const n of diagonal) {
    if (!(loggedTurfType && n.isType(loggedTurfType)) && prob(probability)) {
      const c = world.changeTurf(n, t.type);
      spread(c, probability - loss, loss, whitelist);
    } else if (n instanceof Mineral && !n.destroyed) world.changeTurf(n, n.turfType);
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
    if (t && inArea(t, whitelist) && !NO_LAVA_GEN.has(`${x},${y},${lvl.z}`)) possible.push(t);
  }
  const waypoints: { t: Turf; connected: boolean }[] = [];
  while (waypoints.length < nodes && possible.length) waypoints.push({ t: possible.splice(Math.floor(Math.random() * possible.length), 1)[0], connected: false });
  for (const w of waypoints) {
    if (w.connected) continue;
    w.connected = true;
    let cur = world.changeTurf(w.t, turfType);
    const others = waypoints.filter((o) => o !== w);
    if (!others.length) break;
    const target = world.turfAt(pick(others).t.x, pick(others).t.y, lvl.z)!;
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
      const river = world.changeTurf(cur, turfType);
      spread(river, 25, 11, whitelist);
      cur = river;
    }
  }
  log(LogCategory.Game, `lavaland rivers: ${waypoints.length} waypoints`);
}

// ---- caves ----
/** Random rocks that rolled /turf/open/floor/plating/asteroid/airless/cave (minerals.dm). They dig after the rivers */
export const PENDING_CAVES: Turf[] = [];

const SPAWN_MEGAFAUNA = "megafauna";
const VOLCANIC_MOBS: [string, number][] = [
  ["/mob/living/simple_animal/hostile/asteroid/goliath/beast/random", 50], ["/obj/structure/spawner/lavaland/goliath", 3],
  ["/mob/living/simple_animal/hostile/asteroid/basilisk/watcher/random", 40], ["/obj/structure/spawner/lavaland", 2],
  ["/mob/living/simple_animal/hostile/asteroid/hivelord/legion/random", 30], ["/obj/structure/spawner/lavaland/legion", 3],
  [SPAWN_MEGAFAUNA, 6], ["/mob/living/simple_animal/hostile/asteroid/goldgrub", 10],
];
const FLORA: [string, number][] = [
  ["/obj/structure/flora/ash/leaf_shroom", 2], ["/obj/structure/flora/ash/cap_shroom", 2], ["/obj/structure/flora/ash/stem_shroom", 2],
  ["/obj/structure/flora/ash/cacti", 1], ["/obj/structure/flora/ash/tall_shroom", 2],
];
const CAVE_FLOOR = "/turf/open/floor/plating/asteroid/basalt/lava_land_surface";

class Cave {
  sanity = true;
  length = 100;
  forward = 1;
  backward = 2;
  goingBackwards = true;
  origin: Turf;
  megafauna: [string, number][];
  constructor(origin: Turf, megafauna: [string, number][]) {
    this.origin = origin;
    this.megafauna = megafauna;
  }
  /** get_cave_data() */
  data(setLength?: number, exclude = -1) {
    this.length = setLength ?? 25 + Math.floor(Math.random() * 26);
    this.forward = pick(ALLDIRS.filter((d) => d !== exclude));
    this.backward = angle2dir(dir2angle(this.forward) + 180);
  }
  /** produce_tunnel_from_data() */
  produce(len?: number, exclude = -1) {
    this.data(len, exclude);
    this.tunnel(this.forward);
    if (this.goingBackwards) this.tunnel(this.backward);
    this.spawnFloor(this.origin);
  }
  /** make_tunnel() */
  tunnel(dir: number) {
    let t: Turf | null = this.origin;
    let nextAngle = pick([45, -45]);
    for (let i = 0; i < this.length && this.sanity && t; i++) {
      // Thick angled tunnels
      const edges = [45];
      if (dir2angle(dir) % 90 !== 0) edges.push(-45);
      for (const a of edges) {
        const edge = step(t, angle2dir(dir2angle(dir) + a));
        if (edge instanceof Mineral) this.spawnFloor(edge);
      }
      if (!this.sanity) break;
      t = step(t, dir);
      if (!(t instanceof Mineral)) break;
      if (i > 3 && prob(20)) {
        // A fork
        if (t.area.type.startsWith("/area/mine/explored") || (inArea(t, "/area/lavaland/surface/outdoors") && !inArea(t, "/area/lavaland/surface/outdoors/unexplored"))) {
          this.sanity = false;
          break;
        }
        const fork = new Cave(t, this.megafauna);
        fork.goingBackwards = false;
        fork.produce(10 + Math.floor(Math.random() * 6), dir);
      } else this.spawnFloor(t);
      if (i > 2 && prob(33)) {
        nextAngle = -nextAngle;
        dir = angle2dir(dir2angle(dir) + nextAngle);
      }
    }
  }
  /** SpawnFloor(): flora, a monster, and open floor */
  spawnFloor(t: Turf) {
    for (const n of rangeTurfs(this.origin, 1)) {
      if (n.isType("/turf/open/space") || n.area.type.startsWith("/area/mine/explored") || (inArea(n, "/area/lavaland/surface/outdoors") && !inArea(n, "/area/lavaland/surface/outdoors/unexplored"))) {
        this.sanity = false;
        return;
      }
    }
    if (t.destroyed) return;
    const floor = world.changeTurf(t, CAVE_FLOOR);
    this.spawnFlora(floor);
    this.spawnMonster(floor);
  }
  spawnFlora(t: Turf) {
    if (!prob(12)) return;
    if (this.origin.area.type.startsWith("/area/mine/explored") || inArea(this.origin, "/area/lavaland/surface/outdoors/explored")) return;
    const pickFlora = pickWeight(FLORA);
    // Patches, not stacks
    for (const n of rangeTurfs(t, 4)) for (const c of n.contents) if (c.isType("/obj/structure/flora/ash") && !c.isType(pickFlora)) return;
    if (typeExists(pickFlora)) world.spawn(pickFlora, t);
  }
  spawnMonster(t: Turf) {
    if (!prob(30)) return;
    if (!inArea(this.origin, "/area/lavaland/surface/outdoors/unexplored")) return;
    let pickMob = pickWeight(VOLCANIC_MOBS);
    let tries = 0;
    while (pickMob === SPAWN_MEGAFAUNA && tries++ < 50) {
      // This is danger: it's boss time. Anywhere else, something smaller
      if (inArea(this.origin, "/area/lavaland/surface/outdoors/unexplored/danger")) {
        const boss = pickWeight(this.megafauna);
        if (this.megafauna.find(([p]) => p === boss)![1] > 0) {
          pickMob = boss;
          // There can be only one bubblegum
          if (boss.endsWith("/bubblegum")) this.megafauna.find(([p]) => p === boss)![1] = 0;
        }
      } else pickMob = pickWeight(VOLCANIC_MOBS);
    }
    if (pickMob === SPAWN_MEGAFAUNA) return;
    const isMega = pickMob.startsWith("/mob/living/simple_animal/hostile/megafauna");
    const isTendril = pickMob.startsWith("/obj/structure/spawner/lavaland");
    // No clumps: no megafauna within 7, no other asteroid mob within 12, no tendril within 2
    for (const n of rangeTurfs(t, 12)) {
      for (const c of n.contents) {
        const d = Math.max(Math.abs(n.x - t.x), Math.abs(n.y - t.y));
        const hostile = c.isType("/mob/living/simple_animal/hostile");
        if (hostile && (isMega || c.isType("/mob/living/simple_animal/hostile/megafauna")) && d <= 7) return;
        if (hostile && (pickMob.startsWith("/mob/living/simple_animal/hostile/asteroid") || c.isType("/mob/living/simple_animal/hostile/asteroid"))) return;
        if ((isTendril || c.isType("/obj/structure/spawner/lavaland")) && d <= 2) return;
      }
    }
    if (typeExists(pickMob)) world.spawn(pickMob, t);
  }
}

/** Every cave the random rocks rolled, in turn. One megafauna table for the whole level, so only one bubblegum */
export function digCaves(lvl: Level) {
  const megafauna: [string, number][] = [["/mob/living/simple_animal/hostile/megafauna/dragon", 4], ["/mob/living/simple_animal/hostile/megafauna/colossus", 2], ["/mob/living/simple_animal/hostile/megafauna/bubblegum", 6]];
  let dug = 0;
  for (const t of PENDING_CAVES.splice(0)) {
    // A ruin landed on it since
    if (t.destroyed || t.z !== lvl.z || world.turfAt(t.x, t.y, t.z) !== t) continue;
    new Cave(t, megafauna).produce();
    dug++;
  }
  log(LogCategory.Game, `lavaland caves: ${dug}`);
}
