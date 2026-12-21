// Gloam (a departure, docs/2026-12-21-frontier.md): a world that keeps one face to the Lantern, and this is the other
// one. Nothing has ever risen here. What grows, grows on what fell before it, and makes its own light.
//
// The land. Black loam between ribs of rock, with meadows of glow moss, mats of bare mycelium, still pools lit from the
// bottom, and one stream that comes in over the edge of the world and goes down the sinkhole. Great caps stand over it
// in groves of their own kinds: teal skylights by the water, parasols on the moss, violet ones where the threads come
// up, and the red ones by themselves. Everything outdoors is dark but for what glows, and the wickstalkers know it.
//
// The places (planet_gloam_sites.ts, planet_gloam_village.ts). The landing slab, and north of it Tallowmere, the
// village of the lamp-makers, round the Mother Lamp. From its gates the lamp ways go out to seven places dealt to the
// seven quarters of the world anew every round: the Builders' orrery, which still turns; the sinkhole, down three
// ledges; the choir grove; the Table, a fallen cap as wide as a house; Field Station Umbra, which its people never
// left; the Last Match, a Snuffer ship that came to put the lights out; and the Larder, where the light is a lure.
//
// The story. The Builders wound the orrery and the mycelium keeps it wound. The lamp-makers took their light from the
// same root, and one of their lamps is the one that burns on Candlewick. Then somebody counted the notes the grove
// hums, and found out what the empty socket next to the Lantern was for.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { initial } from "../../engine/typetree";
import { fbm, valueNoise, type PlanetGrid } from "./planet_builder";
import { PAD, PAD_X, PAD_Y, PLANET_SIZE, ROCK, o, paper, type Obj, type PlanetDef, type Zone } from "./planet_parts";
import * as P from "./planet_gloam_parts";
import { G, OUT, WATER, piece } from "./planet_gloam_parts";
import { buildVillage } from "./planet_gloam_village";
import { SITES, type Site } from "./planet_gloam_sites";
import { pick, prob, rand, shuffle } from "../util";

const SIZE = PLANET_SIZE;
const N = SIZE + 3;
const EDGE = "/turf/closed/indestructible/rock";
export const LOAM = G("");
export type Pt = [number, number];
/** The grounds that run into the loam, corner by corner: a tile takes its picture from which of its four corners are it */
export type Cover = "pool" | "way" | "web" | "moss";


/** How far outside a box a tile is, below 0 inside it, as if its corners were round and its edge had been weathered */
function roughBox(z: Zone, x: number, y: number, seed: number) {
  const R = Math.min(9, (z.x1 - z.x0) / 2, (z.y1 - z.y0) / 2);
  const qx = Math.max(z.x0 + R - x, x - (z.x1 - R));
  const qy = Math.max(z.y0 + R - y, y - (z.y1 - R));
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R + (fbm(x, y, 6, seed + 95) - 0.5) * 7;
}

/** The land as it is being drawn: the grid, the four covers, and where nothing may grow */
export class Gloaming {
  readonly cover: Record<Cover, Uint8Array> = { pool: new Uint8Array(N * N), way: new Uint8Array(N * N), web: new Uint8Array(N * N), moss: new Uint8Array(N * N) };
  /** 1 where nothing tall may stand, 2 where nothing may */
  private readonly bare = new Uint8Array(N * N);
  constructor(readonly g: PlanetGrid, readonly seed: number) {}

  keep(x: number, y: number, how = 2) {
    if (this.g.inside(x, y) && this.bare[y * N + x] < how) this.bare[y * N + x] = how;
  }
  keepBox(x0: number, y0: number, x1: number, y1: number, margin = 2) {
    for (let y = y0 - margin - 2; y <= y1 + margin; y++) for (let x = x0 - margin; x <= x1 + margin; x++) this.keep(x, y, x >= x0 && x <= x1 && y >= y0 && y <= y1 ? 2 : 1);
  }
  kept(x: number, y: number) {
    return this.g.inside(x, y) ? this.bare[y * N + x] : 2;
  }
  inland(x: number, y: number, d = 4) {
    return x >= d && y >= d && x <= SIZE + 1 - d && y <= SIZE + 1 - d;
  }

  /** Covers a disc of ground, ragged at the edge */
  disc(c: Cover, cx: number, cy: number, r: number, rag = 0.35, squash = 1) {
    for (let y = Math.floor(cy - r - 2); y <= cy + r + 3; y++) {
      for (let x = Math.floor(cx - r - 2); x <= cx + r + 3; x++) {
        if (x < 1 || y < 1 || x >= N || y >= N) continue;
        const d = Math.hypot(x - 0.5 - cx, (y - 0.5 - cy) * squash) / r + (fbm(x, y, 5, this.seed + 91) - 0.5) * rag * 2;
        if (d < 1) this.cover[c][y * N + x] = 1;
      }
    }
  }
  box(c: Cover, x0: number, y0: number, x1: number, y1: number) {
    for (let y = y0; y <= y1 + 1; y++) for (let x = x0; x <= x1 + 1; x++) if (x > 0 && y > 0 && x < N && y < N) this.cover[c][y * N + x] = 1;
  }
  clearCover(x0: number, y0: number, x1: number, y1: number, ...cs: Cover[]) {
    for (const c of cs) for (let y = y0; y <= y1 + 1; y++) for (let x = x0; x <= x1 + 1; x++) if (x > 0 && y > 0 && x < N && y < N) this.cover[c][y * N + x] = 0;
  }
  has(c: Cover, x: number, y: number) {
    return x > 0 && y > 0 && x < N && y < N && !!this.cover[c][y * N + x];
  }

  /** Loam in place of whatever rock is there */
  open(x: number, y: number, r = 0) {
    for (let dy = -Math.ceil(r); dy <= r; dy++) {
      for (let dx = -Math.ceil(r); dx <= r; dx++) {
        if (Math.hypot(dx, dy) > r + 0.3 || !this.inland(x + dx, y + dy)) continue;
        if (this.g.getTurf(x + dx, y + dy) === ROCK("gloam")) this.g.setTurf(x + dx, y + dy, LOAM);
      }
    }
  }
  /** Loam over a stretch of ground, its corners rounded off and its edge as rough as any other */
  openBox(x0: number, y0: number, x1: number, y1: number, ragged = 0) {
    for (let y = y0 - ragged - 2; y <= y1 + ragged + 2; y++) {
      for (let x = x0 - ragged - 2; x <= x1 + ragged + 2; x++) {
        if (!this.inland(x, y) || roughBox({ x0, y0, x1, y1 }, x, y, this.seed) > ragged - 1) continue;
        if (this.g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) this.g.setTurf(x, y, LOAM);
      }
    }
  }

  put(x: number, y: number, ...objs: Obj[]) {
    this.open(x, y);
    for (const ob of objs) typeof ob === "string" ? this.g.add(x, y, ob) : this.g.add(x, y, ob.type, ob.vars);
    this.keep(x, y);
  }
  /** Open ground outdoors with nothing on it */
  free(x: number, y: number) {
    const t = this.g.getTurf(x, y);
    return !!t && t.startsWith("/turf/open/floor/planetary/gloam") && !this.g.objsAt(x, y).length && !this.kept(x, y);
  }

  /** A way from place to place, wandering as it goes, with lamps along it: `lit` is how many of them still burn */
  way(from: Pt, to: Pt, opts: { width?: number; amp?: number; lit?: number; lamps?: boolean; tarred?: boolean } = {}) {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (len < 1) return;
    const amp = opts.amp ?? 4;
    const w = opts.width ?? 1.25;
    const [nx, ny] = [-(to[1] - from[1]) / len, (to[0] - from[0]) / len];
    const k = from[0] * 7 + to[1] * 13;
    let next = rand(4, 6);
    let side = pick([-1, 1]);
    for (let s = 0; s <= len; s += 0.5) {
      const t = s / len;
      const off = (valueNoise(s, k, 11, this.seed + 200) - 0.5) * 2 * amp * Math.sin(Math.PI * t);
      const cx = from[0] + (to[0] - from[0]) * t + nx * off;
      const cy = from[1] + (to[1] - from[1]) * t + ny * off;
      const [X, Y] = [Math.round(cx), Math.round(cy)];
      this.open(X, Y, 2.3);
      for (let y = Y - 2; y <= Y + 3; y++) for (let x = X - 2; x <= X + 3; x++) if (Math.hypot(x - 0.5 - cx, y - 0.5 - cy) <= w && this.inland(x, y)) this.cover.way[y * N + x] = 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) this.keep(X + dx, Y + dy);
      if (opts.lamps !== false && s >= next && s < len - 3) {
        const [lx, ly] = [Math.round(cx + nx * 2.6 * side), Math.round(cy + ny * 2.6 * side)];
        if (this.g.getTurf(lx, ly) === LOAM && !this.g.objsAt(lx, ly).length && !this.has("way", lx, ly) && !this.has("way", lx + 1, ly + 1)) {
          this.put(lx, ly, opts.tarred ? (prob(70) ? P.LAMPPOST_OUT : P.LAMPPOST_BROKEN) : prob(opts.lit ?? 75) ? P.LAMPPOST : pick([P.LAMPPOST_OUT, P.LAMPPOST_BROKEN]));
          this.keep(lx, ly + 1, 1);
        }
        next = s + rand(7, 10);
        side = -side;
      }
    }
  }
}

// ================= the land =================
/** Rock at the edges of the world, and ribs of it across the middle that the ways cut through */
function relief(L: Gloaming, keep: Zone[]) {
  const { g, seed } = L;
  for (let y = 1; y <= SIZE; y++) {
    for (let x = 1; x <= SIZE; x++) {
      const d = Math.min(x - 1, y - 1, SIZE - x, SIZE - y);
      if (d < 3) {
        g.setTurf(x, y, EDGE);
        continue;
      }
      const near = keep.some((r) => roughBox(r, x, y, seed) < 1);
      const rib = 1 - Math.abs(2 * fbm(x, y, 24, seed + 60) - 1);
      let h = fbm(x, y, 12, seed + 50) * 0.5 + Math.max(0, rib - 0.8) * 2.1 + Math.max(0, 1 - (d - 3) / 9) * 0.42;
      if (near) h -= 0.6;
      if (h > 0.52) g.setTurf(x, y, ROCK("gloam"));
    }
  }
}

/** The stream: in over the edge of the world, and on to wherever the ground goes down */
function stream(L: Gloaming, to: Pt) {
  const { seed } = L;
  const west = to[0] < SIZE / 2;
  let [x, y]: Pt = [west ? 5 : SIZE - 4, Math.max(8, Math.min(SIZE - 8, to[1] + pick([-1, 1]) * rand(28, 40)))];
  for (let i = 0; i < 260; i++) {
    const a = Math.atan2(to[1] - y, to[0] - x) + (valueNoise(i, 3, 9, seed + 310) - 0.5) * 2.6;
    x += Math.cos(a) * 0.8;
    y += Math.sin(a) * 0.8;
    if (!L.inland(Math.round(x), Math.round(y), 5)) {
      x = Math.max(6, Math.min(SIZE - 5, x));
      y = Math.max(6, Math.min(SIZE - 5, y));
    }
    if (Math.hypot(to[0] - x, to[1] - y) < 16) break;
    if (L.kept(Math.round(x), Math.round(y)) === 2 && !L.has("way", Math.round(x), Math.round(y))) continue;
    L.open(Math.round(x), Math.round(y), 2.6);
    L.disc("pool", x, y, 1.7 + valueNoise(i, 8, 14, seed + 311) * 1.3, 0.2);
  }
}

/** Pools, thread mats and moss, wherever nothing has been laid */
function covers(L: Gloaming) {
  const { g, seed } = L;
  for (let i = 0, tries = 0; i < 11 && tries < 300; tries++) {
    const [x, y] = [rand(9, SIZE - 8), rand(9, SIZE - 8)];
    if (g.getTurf(x, y) !== LOAM || L.kept(x, y)) continue;
    const r = rand(20, 46) / 10;
    // Never over anything a site has put down
    if ([...Array(121).keys()].some((i) => L.g.objsAt(x - 5 + (i % 11), y - 5 + Math.floor(i / 11)).length)) continue;
    L.disc("pool", x, y, r, 0.45, pick([1, 1.35]));
    i++;
  }
  for (let y = 1; y < N; y++) {
    for (let x = 1; x < N; x++) {
      if (fbm(x, y, 17, seed + 71) > 0.63) L.cover.web[y * N + x] = 1;
      if (fbm(x, y, 13, seed + 72) > 0.53) L.cover.moss[y * N + x] = 1;
    }
  }
}

/** Gives every tile of loam its picture, and its light. Two covers never meet: there is always loam between */
function paint(L: Gloaming) {
  const { g } = L;
  const order: Cover[] = ["way", "pool", "web", "moss"];
  const none = (x: number, y: number) => {
    const t = g.getTurf(x, y);
    return !t || !(t === LOAM || t.startsWith("/turf/closed/mineral"));
  };
  // No water under anything that was built or beside it
  for (let y = 2; y < SIZE; y++) for (let x = 2; x < SIZE; x++) if (none(x, y)) for (const c of ["pool", "web", "moss"] as Cover[]) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) L.cover[c][(y + dy) * N + x + dx] = 0;
  for (let k = 1; k < order.length; k++) {
    const mine = L.cover[order[k]];
    const over = new Uint8Array(mine);
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        if (!mine[y * N + x]) continue;
        for (let j = 0; j < k; j++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (L.cover[order[j]][(y + dy) * N + x + dx]) over[y * N + x] = 0;
      }
    }
    mine.set(over);
  }
  const look: Record<Cover, [string, string, string, string]> = { way: [G("way"), "way", G("way"), "wayside"], pool: [WATER, "pool", G("shore"), "shore"], web: [G("web"), "web", LOAM, "webby"], moss: [G("moss"), "moss", LOAM, "mossy"] };
  for (let y = 1; y <= SIZE; y++) {
    for (let x = 1; x <= SIZE; x++) {
      if (g.getTurf(x, y) !== LOAM) continue;
      let done = false;
      for (const c of order) {
        const m = (L.has(c, x, y + 1) ? 1 : 0) | (L.has(c, x + 1, y + 1) ? 2 : 0) | (L.has(c, x, y) ? 4 : 0) | (L.has(c, x + 1, y) ? 8 : 0);
        if (!m) continue;
        const [full, fs, part, ps] = look[c];
        const vars: Record<string, unknown> = m === 15 ? piece(fs, x, y) : piece(`${ps}_${m}`, x, y);
        // The light in the ground itself: a tile here and there shines for the ones round it
        if (c === "pool" && m === 15 && (x + 2 * y) % 4 === 0) Object.assign(vars, { lightRange: 3, lightPower: 0.55, lightColor: "#38d8e8" });
        if (c === "web" && m === 15 && (2 * x + y) % 5 === 0) Object.assign(vars, { lightRange: 2.6, lightPower: 0.42, lightColor: "#a48cf0" });
        if (c === "moss" && m === 15 && (x + 3 * y) % 7 === 0) Object.assign(vars, { lightRange: 2.8, lightPower: 0.36, lightColor: "#50e0a8" });
        if (c === "pool" && m !== 15 && (x + 2 * y) % 5 === 0) Object.assign(vars, { lightRange: 2.4, lightPower: 0.45, lightColor: "#38d8e8" });
        g.setTurf(x, y, m === 15 ? full : part, vars);
        done = true;
        break;
      }
      if (!done) g.setTurf(x, y, LOAM, piece("loam", x, y));
    }
  }
}

/** Cuts through to any stretch of ground the rock has shut in, from the slab outwards */
const isTree = (a: { type: string }) => a.type.startsWith("/obj/structure/flora/tree/gloam");
/** The shortest way from a shut-in place to the rest, through open ground, rock and great caps, and never through what was built */
function wayOut(L: Gloaming, pocket: Pt[], main: Pt[], open: (x: number, y: number) => boolean): Pt[] {
  const { g } = L;
  const goal = new Uint8Array(N * N);
  for (const [x, y] of main) goal[y * N + x] = 1;
  const from = new Int32Array(N * N).fill(-1);
  const queue: Pt[] = [...pocket];
  for (const [x, y] of pocket) from[y * N + x] = y * N + x;
  for (let i = 0; i < queue.length; i++) {
    const [x, y] = queue[i];
    if (goal[y * N + x]) {
      const out: Pt[] = [];
      for (let k = y * N + x; ; k = from[k]) {
        out.push([k % N, Math.floor(k / N)]);
        if (from[k] === k) return out;
      }
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [qx, qy] = [x + dx, y + dy];
      const k = qy * N + qx;
      if (!L.inland(qx, qy) || from[k] >= 0) continue;
      const cuttable = g.getArea(qx, qy) === OUT && (g.getTurf(qx, qy) === ROCK("gloam") || (g.objsAt(qx, qy).some(isTree) && !L.kept(qx, qy)));
      if (!cuttable && !open(qx, qy)) continue;
      from[k] = y * N + x;
      queue.push([qx, qy]);
    }
  }
  return [];
}
function connect(L: Gloaming) {
  const { g } = L;
  const seen = new Uint8Array(N * N);
  const open = (x: number, y: number) => {
    const t = g.getTurf(x, y);
    return !!t && t.startsWith("/turf/open") && !g.objsAt(x, y).some((a) => (a.vars?.density ?? initial(a.type, "density")) && !a.type.startsWith("/obj/structure/mineral_door") && !a.type.startsWith("/obj/machinery/door") && !a.type.startsWith("/mob"));
  };
  const flood = (from: Pt): Pt[] => {
    const out: Pt[] = [from];
    seen[from[1] * N + from[0]] = 1;
    for (let i = 0; i < out.length; i++) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [x, y] = [out[i][0] + dx, out[i][1] + dy];
        if (!L.inland(x, y) || seen[y * N + x] || !open(x, y)) continue;
        seen[y * N + x] = 1;
        out.push([x, y]);
      }
    }
    return out;
  };
  const main = flood([PAD_X, PAD_Y + 5]);
  for (let y = 4; y <= SIZE - 3; y++) {
    for (let x = 4; x <= SIZE - 3; x++) {
      if (g.getArea(x, y) !== OUT || seen[y * N + x] || !open(x, y)) continue;
      const pocket = flood([x, y]);
      if (pocket.length < 25) {
        for (const [px, py] of pocket) {
          if (g.getTurf(px, py) !== LOAM || L.kept(px, py)) continue;
          g.clearObjs(px, py);
          g.setTurf(px, py, ROCK("gloam"));
        }
        continue;
      }
      for (const [px, py] of wayOut(L, pocket, main, open)) {
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) {
          const [qx, qy] = [px + dx, py + dy];
          if (!L.inland(qx, qy) || g.getArea(qx, qy) !== OUT) continue;
          if (g.getTurf(qx, qy) === ROCK("gloam")) {
            g.setTurf(qx, qy, LOAM, piece("loam", qx, qy));
            // What hung on the face of it goes with it
            if (g.objsAt(qx, qy - 1).some((a) => /\/(lichen|shelf)\d$/.test(a.type))) g.clearObjs(qx, qy - 1);
          }
          if (g.objsAt(qx, qy).some(isTree)) g.clearObjs(qx, qy);
          seen[qy * N + qx] = 1;
        }
      }
      main.push(...pocket);
    }
  }
  // A great cap with rock all round it had no business growing there
  for (let y = 4; y <= SIZE - 3; y++) {
    for (let x = 4; x <= SIZE - 3; x++) {
      if (seen[y * N + x] || L.kept(x, y) || !g.objsAt(x, y).some(isTree) || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => seen[(y + dy) * N + x + dx])) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, ROCK("gloam"));
    }
  }
}

/** What stands on it. The great caps keep to groves of their own kind, by what is underfoot */
function growth(L: Gloaming) {
  const { g, seed } = L;
  const tall = new Set<string>();
  const crowded = (x: number, y: number, r: number) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (tall.has(`${x + dx},${y + dy}`)) return true;
    return false;
  };
  for (let y = SIZE - 3; y >= 4; y--) {
    for (let x = 4; x <= SIZE - 3; x++) {
      const t = g.getTurf(x, y);
      if (!t || g.objsAt(x, y).length || L.kept(x, y) === 2) continue;
      const r = Math.random();
      if (t === WATER) {
        if (r < 0.05) g.add(x, y, P.DRIFT);
        continue;
      }
      if (t === G("shore")) {
        if (r < 0.3) g.add(x, y, P.REEDS);
        else if (r < 0.42) g.add(x, y, pick([P.CAPS_TEAL, P.CAPS_TEAL, ...P.FERNS]));
        continue;
      }
      if (!t.startsWith("/turf/open/floor/planetary/gloam")) continue;
      const wood = fbm(x, y, 11, seed + 80);
      const kind = fbm(x, y, 26, seed + 81);
      const wet = [[3, 0], [-3, 0], [0, 3], [0, -3]].some(([dx, dy]) => g.getTurf(x + dx, y + dy) === WATER);
      const state = String((g.turfVars[(y - 1) * SIZE + x - 1] ?? {}).iconState ?? "");
      const onWeb = state.startsWith("web");
      const onMoss = state.startsWith("moss");
      const dense = Math.max(0, wood - 0.42);
      if (L.kept(x, y) === 0 && r < dense * 0.55 && !crowded(x, y, 2) && !(tall.has(`${x},${y - 3}`))) {
        const cap = wet ? pick(P.SKYLIGHTS) : onWeb ? pick([P.PARASOLS[1], P.PARASOLS[1], ...P.TRUNKS]) : kind > 0.6 ? pick([P.PARASOLS[0], P.PARASOLS[2], P.HONEYCAP]) : kind < 0.36 && prob(35) ? pick(P.HEARTHCAPS) : pick([...P.SKYLIGHTS, P.PARASOLS[1], ...P.TRUNKS, P.PARASOLS[0]]);
        g.add(x, y, cap);
        tall.add(`${x},${y}`);
        // Under a red one, what didn't get away
        if (P.HEARTHCAPS.includes(cap)) for (const [dx, dy] of [[1, -1], [-1, 0], [0, -1]]) if (L.free(x + dx, y + dy) && prob(55)) L.put(x + dx, y + dy, pick(["/obj/effect/decal/remains/human", "/obj/effect/decal/cleanable/dirt", P.SNARE, P.CORALS[0]]));
        continue;
      }
      const q = Math.random();
      if (onMoss) {
        if (q < 0.05) g.add(x, y, pick(P.FERNS));
        else if (q < 0.085) g.add(x, y, pick([P.CAPS_TEAL, P.CAPS_TEAL, P.CAPS_AMBER]));
        else if (q < 0.095) g.add(x, y, P.DRIFT);
      } else if (onWeb) {
        if (q < 0.05) g.add(x, y, pick(P.ROOTS));
        else if (q < 0.1) g.add(x, y, pick([P.CAPS_VIOLET, P.CAPS_VIOLET, P.CORALS[1]]));
        else if (q < 0.13) g.add(x, y, P.THREADS);
        else if (q < 0.134) g.add(x, y, pick(P.COCOONS));
      } else if (q < 0.022 + dense * 0.2) g.add(x, y, pick([P.CAPS_TEAL, P.CAPS_TEAL, P.CAPS_VIOLET, P.CAPS_AMBER, P.FERNS[0], P.FERNS[1], P.FERNS[2], P.CORALS[0], P.CORALS[1]]));
      else if (q < 0.034 + dense * 0.24) g.add(x, y, pick([P.PUFFS, P.PUFFS, P.PUFFS_BURST, ...P.ROOTS, "/obj/structure/flora/rock/pile"]));
      else if (q < 0.04 + dense * 0.24) g.add(x, y, P.DRIFT);
    }
  }
  // Lichen and brackets on the faces of the rock, where somebody walking by would see them
  for (let y = 5; y < SIZE - 3; y++) {
    for (let x = 4; x <= SIZE - 3; x++) {
      if (g.getTurf(x, y) === ROCK("gloam") && g.getTurf(x, y - 1)?.startsWith("/turf/open") && prob(15)) g.add(x, y - 1, prob(70) ? pick(P.LICHENS) : pick(P.SHELVES), { pixelY: 26 });
    }
  }
}

// ================= the slab =================
const PADR: Zone = { x0: PAD_X - PAD.dwidth, y0: PAD_Y, x1: PAD_X - PAD.dwidth + PAD.width - 1, y1: PAD_Y + PAD.height - 1 };
const TEN = ["#..####", "#..#..#", "#..#..#", "#..#..#", "#..#..#", "#..#..#", "#..####"];
function pad(L: Gloaming) {
  const { g, seed } = L;
  const { x0, y0, x1, y1 } = PADR;
  const slab = G("slab");
  const laid = (x: number, y: number) => g.getTurf(x, y) === slab;
  for (let y = y0 - 3; y <= y1 + 3; y++) {
    for (let x = x0 - 3; x <= x1 + 3; x++) {
      g.clearObjs(x, y);
      g.setArea(x, y, OUT);
      const e = Math.min(x - (x0 - 3), y - (y0 - 3), x1 + 3 - x, y1 + 3 - y);
      // Moss has the edges of it back, but not the ways off it
      const exit = Math.abs(x - PAD_X) <= 2 || (Math.abs(y - (PAD_Y + PAD.dheight)) <= 2);
      const over = !exit && fbm(x, y, 6, seed + 31) > 0.55 + e * 0.045;
      g.setTurf(x, y, over ? LOAM : slab);
      if (over) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) L.cover.moss[(y + dy) * N + x + dx] = 1;
      L.keep(x, y);
    }
  }
  const line = (x: number, y: number, dir: number, kind = "") => laid(x, y) && g.add(x, y, `/obj/effect/turf_decal/stripes${kind}/line`, dir === SOUTH ? undefined : { dir });
  for (let x = x0; x <= x1; x++) {
    line(x, y0, SOUTH);
    line(x, y1, NORTH);
  }
  for (let y = y0; y <= y1; y++) {
    line(x0, y, WEST);
    line(x1, y, EAST);
  }
  const full = (x: number, y: number, colour: string) => {
    if (laid(x, y)) for (const d of [NORTH, SOUTH, EAST, WEST]) g.add(x, y, `/obj/effect/turf_decal/tile/${colour}`, d === SOUTH ? undefined : { dir: d });
  };
  const [cx, cy] = [PAD_X, PAD_Y + PAD.dheight];
  for (let y = y0 + 1; y < y1; y++) {
    for (let x = x0 + 1; x < x1; x++) {
      const d = Math.hypot(x - cx + 0.5, y - cy + 0.5);
      if (Math.abs(d - 14) < 0.55 || (Math.abs(d - 10) < 0.5 && (x + y) % 2)) full(x, y, "neutral");
    }
  }
  // Tenth world out by the lamp-makers' reckoning, who counted the empty one
  TEN.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === "#") for (const dx of [0, 1]) for (const dy of [0, 1]) full(cx - 7 + c * 2 + dx, cy + 6 - r * 2 + dy, "yellow");
    });
  });
  for (let y = cy + 9; y <= y1 + 3; y++) for (const x of [PAD_X - 2, PAD_X + 2]) line(x, y, x < PAD_X ? WEST : EAST, "/white");
  for (let y = y1 + 1; y <= y1 + 3; y++) if (laid(PAD_X, y)) g.add(PAD_X, y, "/obj/effect/turf_decal/arrows", { dir: SOUTH });
  // Landing lights, and lamps the villagers set round it afterwards because they thought it looked sad
  for (let x = x0 + 1; x <= x1; x += 5) for (const y of [y0 - 1, y1 + 1]) if (laid(x, y) && Math.abs(x - PAD_X) > 2) g.add(x, y, P.PADLIGHT);
  for (let y = y0 + 2; y <= y1; y += 5) for (const x of [x0 - 1, x1 + 1]) if (laid(x, y) && Math.abs(y - cy) > 2) g.add(x, y, P.PADLIGHT);
  // The middle of it shines by itself, from under the slab
  for (let x = x0 + 6; x < x1; x += 7) for (let y = y0 + 5; y < y1; y += 5) if (laid(x, y)) g.setTurf(x, y, slab, { lightRange: 6, lightPower: 0.6, lightColor: "#bff4ff" });
  for (const [x, y] of [[x0 - 2, y0 - 2], [x1 + 2, y0 - 2], [x0 - 2, y1 + 2], [x1 + 2, y1 + 2], [PAD_X - 4, y1 + 2], [PAD_X + 4, y1 + 2], [x0 - 2, cy + 4], [x1 + 2, cy + 4]] as Pt[]) {
    g.clearObjs(x, y);
    g.setTurf(x, y, slab);
    g.add(x, y, P.LAMPPOST);
  }
  g.add(PAD_X, cy, "/obj/docking_port/stationary", { id: "gloam_pad", name: "Tallowmere landing slab", dir: NORTH, ...PAD });
  // At the north edge, where the way begins
  g.add(PAD_X + 3, y1 + 3, "/obj/structure/sign/directions", { name: "TALLOWMERE", desc: "A painted board: TALLOWMERE, STRAIGHT ON. LAMPS MADE AND MENDED. Underneath, in another hand: <i>keep to the way. If you see one lamp by itself, moving, that isn't us.</i>" });
  g.add(PAD_X - 3, y1 + 3, "/obj/structure/noticeboard", { name: "travellers' board" });
  g.add(PAD_X - 3, y1 + 3, ...asPlaced(paper("to whoever lands", "<b>TO WHOEVER LANDS</b><br><br>It is always this dark. It isn't a storm and it won't pass.<br><br>1. Take a lantern. There are three on the crate and they will see you right for a hundred years.<br>2. Keep to the pale way. Every way goes somewhere, and comes back to the Mother.<br>3. The caps by the way are good to eat, the red ones are not, and the red ones know it.<br>4. When the caps lift their rims, cover your mouth.<br>5. The walker with the lamp on its nose will not come into good light. So stay in good light.<br><br>If the village is empty when you come to it, we have only gone. Look after her, would you.<br><br><i>- the keepers of Tallowmere</i>")));
  g.add(PAD_X - 4, y1 + 3, "/obj/structure/closet/crate/wooden", { name: "travellers' crate" });
  for (let i = 0; i < 3; i++) g.add(PAD_X - 4, y1 + 3, P.LANTERN, { on: true });
  g.add(PAD_X - 4, y1 + 3, "/obj/item/clothing/mask/breath");
  g.add(PAD_X - 4, y1 + 3, "/obj/item/clothing/mask/breath");
  // Freight that was waiting for a ship
  for (const [dx, dy, ob] of [[-2, 5, P.GLOBES], [-2, 7, o("/obj/structure/closet/crate/wooden", { name: "lamps for the port" })], [-2, 8, "/obj/structure/closet/crate/wooden"], [-3, 7, P.VAT]] as [number, number, Obj][]) {
    const [x, y] = [x0 + dx, cy + dy];
    if (g.objsAt(x, y).length) continue;
    g.setTurf(x, y, slab);
    typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
  }
  for (let i = 0; i < 2; i++) g.add(x0 - 2, cy + 7, P.LANTERN);
  g.add(x0 - 2, cy + 7, P.JAR_TEAL);
}
const asPlaced = (ob: ReturnType<typeof o>): [string, Record<string, unknown> | undefined] => [ob.type, ob.vars];

// ================= the whole =================
/** The village, in the middle; and the seven quarters round it */
const CENTRE: Zone = { x0: 48, y0: 53, x1: 93, y1: 98 };
const QUARTERS: Record<string, Zone> = {
  southwest: { x0: 5, y0: 7, x1: 39, y1: 45 },
  southeast: { x0: 102, y0: 7, x1: 136, y1: 45 },
  west: { x0: 5, y0: 53, x1: 41, y1: 93 },
  east: { x0: 100, y0: 53, x1: 136, y1: 93 },
  northwest: { x0: 5, y0: 101, x1: 43, y1: 136 },
  north: { x0: 49, y0: 104, x1: 92, y1: 136 },
  northeast: { x0: 98, y0: 101, x1: 136, y1: 136 },
};

function deal(): [string, Site][] {
  for (;;) {
    const names = shuffle(Object.keys(QUARTERS));
    const out = SITES.map((s, i) => [names[i], s] as [string, Site]);
    if (out.every(([q, s]) => s.w <= QUARTERS[q].x1 - QUARTERS[q].x0 + 1 && s.h <= QUARTERS[q].y1 - QUARTERS[q].y0 + 1 && !s.never?.includes(q))) return out;
  }
}

export function buildGloam(g: PlanetGrid, seed: number) {
  const L = new Gloaming(g, seed);
  const dealt = deal();
  const placed = dealt.map(([q, s]) => {
    const z = QUARTERS[q];
    return { q, s, x0: rand(z.x0, z.x1 - s.w + 1), y0: rand(z.y0, z.y1 - s.h + 1) };
  });
  relief(L, [{ x0: PADR.x0 - 5, y0: PADR.y0 - 5, x1: PADR.x1 + 5, y1: PADR.y1 + 7 }, CENTRE, ...placed.map((p) => ({ x0: p.x0, y0: p.y0, x1: p.x0 + p.s.w - 1, y1: p.y0 + p.s.h - 1 }))]);
  L.keepBox(PADR.x0 - 3, PADR.y0 - 3, PADR.x1 + 3, PADR.y1 + 3, 1);
  const gates = buildVillage(L);
  const middle = (p: (typeof placed)[number]): Pt => [p.x0 + Math.floor(p.s.w / 2), p.y0 + Math.floor(p.s.h / 2)];
  const where = Object.fromEntries(placed.map((p) => [p.s.id, p.q]));
  let sink: Pt = [70, 100];
  for (const p of placed) {
    // The ways: the two by the slab have theirs off its sides, the others from the village
    const cy = PAD_Y + PAD.dheight;
    const gate: Pt = p.q === "southwest" ? [PADR.x0 - 3, cy] : p.q === "southeast" ? [PADR.x1 + 3, cy] : p.q === "north" ? gates.north : p.q.endsWith("west") ? gates.west : gates.east;
    const from: Pt = p.q === "northwest" ? [45, 97] : p.q === "northeast" ? [96, 97] : gate;
    const opts = { lit: p.s.id === "orrery" ? 90 : 65, tarred: p.s.id === "hideout" };
    if (from !== gate) L.way(gate, from, { lit: 65, amp: 2 });
    const mouth = p.s.build(L, p.x0, p.y0, { quarter: p.q, where, from });
    if (p.s.id === "sink") sink = middle(p);
    // Round the corner of the place, where the straight line would go through the middle of it
    const inside = (t: number) => {
      const [x, y] = [from[0] + (mouth[0] - from[0]) * t, from[1] + (mouth[1] - from[1]) * t];
      return x > p.x0 + 1 && x < p.x0 + p.s.w - 2 && y > mouth[1] + 1 && y < p.y0 + p.s.h - 1;
    };
    if (!["sink", "grove"].includes(p.s.id) && [0.3, 0.45, 0.6, 0.7, 0.8, 0.9].some(inside)) {
      const corner: Pt = [from[0] > mouth[0] ? Math.min(p.x0 + p.s.w + 1, SIZE - 5) : Math.max(p.x0 - 2, 6), mouth[1]];
      L.way(from, corner, opts);
      L.way(corner, mouth, { ...opts, amp: 1 });
    } else L.way(from, mouth, opts);
  }
  L.way([PAD_X, PADR.y1 + 4], gates.south, { lit: 100, amp: 1, width: 1.6 });
  // One that joins the west quarters to the slab, so that nobody has to go round by the village
  L.way([PADR.x0 - 3, PAD_Y + PAD.dheight], gates.west, { lit: 45, amp: 5 });
  stream(L, sink);
  covers(L);
  pad(L);
  paint(L);
  growth(L);
  connect(L);
  finds(L);
  life(L);
}

/** Small things somebody left, between the places */
function finds(L: Gloaming) {
  const { g } = L;
  const list: [number, number, Obj[]][][] = [
    // Somebody who went after a light
    [[0, 0, ["/obj/effect/decal/remains/human", "/obj/item/flashlight", paper("note in a glove", "Saw a lamp between the trunks. Somebody from the slab, I think, come to find me. Going over to meet them.")]], [1, 0, [P.CAPS_AMBER]], [0, 1, ["/obj/item/storage/backpack/satchel/leather"]]],
    // A culture-cutter's bench
    [[0, 0, [P.VAT]], [1, 0, [P.BEDLAMPS]], [0, -1, ["/obj/item/hatchet", P.JAR_TEAL]]],
    // A grave by itself, facing the wrong way
    [[0, 0, [P.EFFIGY]], [1, 0, [P.CAPS_VIOLET]], [0, -1, [paper("grave tag", "Wren Tallow, keeper. Asked to face the dark side of the sky, 'so as to see them if they come back.'")]]],
    // A standing stone, alone
    [[0, 0, [P.TABLET2]], [1, -1, [P.ROOTS[0]]], [-1, 0, [P.CAPS_TEAL]]],
    // A stash under a dead lamp
    [[0, 0, [P.LAMPPOST_OUT]], [1, 0, ["/obj/structure/closet/crate/secure/loot"]]],
    // A cairn of glass
    [[0, 0, [P.GLOBES]], [0, -1, ["/obj/item/shard", "/obj/item/coin/silver", "/obj/item/coin/silver"]]],
    // Prospectors', from years back
    [[0, 0, ["/obj/structure/ore_box"]], [1, 0, ["/obj/item/pickaxe", "/obj/item/stack/ore/uranium", o("/obj/item/stack/ore/gold", { amount: 6 })]], [0, 1, ["/obj/item/flashlight/flare", "/obj/item/tank/internals/emergency_oxygen"]]],
    // A moth roost
    [[0, 0, [P.HONEYCAP]], [1, 0, [P.MOTHS[2]]], [-1, 0, [P.MOTHS[0]]], [0, -1, [P.MOTHS[1]]]],
    // Two shrouds, side by side
    [[0, 0, [P.COCOONS[1]]], [0, 1, [P.COCOONS[1]]], [1, 0, ["/obj/item/clothing/head/hardhat/orange", "/obj/item/stack/spacecash/c200"]]],
  ];
  for (const find of shuffle(list).slice(0, 8)) {
    for (let tries = 0; tries < 300; tries++) {
      const [x, y] = [rand(8, SIZE - 8), rand(8, SIZE - 8)];
      let ok = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!L.free(x + dx, y + dy)) ok = false;
      if (!ok) continue;
      for (const [dx, dy, objs] of find) L.put(x + dx, y + dy, ...objs);
      for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) L.keep(x + dx, y + dy, 1);
      break;
    }
  }
}

function life(L: Gloaming) {
  const { g } = L;
  const loose = (n: number, ok: (x: number, y: number) => boolean, what: () => string) => {
    for (let i = 0, tries = 0; i < n && tries < 900; tries++) {
      const [x, y] = [rand(6, SIZE - 6), rand(6, SIZE - 6)];
      if (!L.g.getTurf(x, y)?.startsWith("/turf/open") || g.objsAt(x, y).length || L.kept(x, y) === 2 || !ok(x, y)) continue;
      g.add(x, y, what());
      i++;
    }
  };
  const wild = (x: number, y: number) => g.getArea(x, y) === OUT;
  const far = (x: number, y: number) => wild(x, y) && Math.hypot(x - 70, y - 76) > 30 && !(x > PADR.x0 - 12 && x < PADR.x1 + 12 && y < PADR.y1 + 12);
  loose(26, wild, () => pick(P.MOTHS));
  loose(12, wild, () => P.SNAIL);
  // Mosshorns go in twos and threes, on the moss
  for (let h = 0, tries = 0; h < 3 && tries < 400; tries++) {
    const [x, y] = [rand(10, SIZE - 10), rand(10, SIZE - 10)];
    if (g.getTurf(x, y) !== G("moss") || !far(x, y)) continue;
    let n = 0;
    for (const [dx, dy] of [[0, 0], [2, 1], [-2, 1], [1, -2]]) if (n < 3 && L.free(x + dx, y + dy)) n += (g.add(x + dx, y + dy, P.MOSSHORN), 1);
    if (n) h++;
  }
  loose(6, far, () => P.STALKER);
  loose(9, (x, y) => far(x, y) && g.getTurf(x, y) === LOAM, () => P.SNARE);
}

export const GLOAM: PlanetDef = {
  id: "gloam",
  name: "Gloam",
  desc: "A world that never turns its face to the Lantern. There are lights on the dark side.",
  color: "#4fd0c0",
  symbol: "&#9681;",
  atmos: P.GLOAM_AIR,
  ground: LOAM,
  area: OUT,
  build: buildGloam,
  survey: [
    "Breathable atmosphere, cool and damp, with a heavy load of living spores: a mask of any kind is advised when it thickens.",
    "Tidally locked. The mapped region has never had a sunrise. Bring lights, and keep to lit ground.",
    "Fungal forest, luminous. The mycelium under it is one organism, and answers a sounding with nine evenly spaced pulses.",
    "Structures: an abandoned village of lamp-makers; a Nanotrasen field station, silent; a black stone rotunda with something turning in it.",
  ],
  weather: P.SPOREFALL,
};
