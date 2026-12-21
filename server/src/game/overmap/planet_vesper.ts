// Vesper IX (a departure, docs/2026-12-20-space.md): a world under a sky of plasma. Nothing here burns, because
// there is no oxygen to burn it with, and everything a ship needs to fly grows out of the ground.
//
// The land. Violet dust between scarps and mesas of ore-bearing rock, drifted pale where the crystal grows and packed
// dark where it doesn't, with canyons worn through the rock. A river of liquid plasma comes down one side of the world
// and widens into a lake beside the works; on the other side is the country Nanotrasen dug up: an open pit cut down
// in benches with a sump at the bottom, a field of wells, spoil heaps, and the trunk pipeline and its pylons running
// back round the fence to the pump house. Crystal comes up along seams, thickest at the seam itself. Geysers breathe
// where the crust is thin. Which side the river is on, and so everything else, changes from round to round.
//
// The places. Nanotrasen's pad, striped and cracked and half under the dust, with its control hut. Extraction Site 9
// (planet_vesper_site.ts) north of it: a fenced works laid out along its process, and the block its people lived in.
// The Halls of the plasmamen (planet_vesper_halls.ts), built round the Heart, at the end of a processional way. And
// out in the dust, dealt to a different quarter every round: the great seam, shaft 3 where the miners broke a wall
// that was meant to stay whole, the evacuation shuttle that got four miles, and the marker that says the lizards
// were here before any of them. Between them, the small things people left where they stopped.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { PlanetGrid, fbm, valueNoise } from "./planet_builder";
import { F, ROCK, PLAIN_ROCK, ORE_ROCK, PAD, PAD_X, PAD_Y, PLANET_SIZE, cave, named, o, paper, type Zone } from "./planet_parts";
import { Draft, mount, type Mark } from "./drafting";
import * as P from "./planet_vesper_parts";
import { V, CRYSTAL, CRYSTAL_TALL, CRYSTAL_CLUSTER, LIQUID, AREA, RUIN, CAVE, MINER, DRILLER, CANISTER, BONES, DEAD, DIRT, OIL, OLD_BLOOD, Pipeline, compass, within, type Pt, type Rect } from "./planet_vesper_parts";
import { buildSite, SITE } from "./planet_vesper_site";
import { buildHalls, HALLS_W, HALLS_H, WAY } from "./planet_vesper_halls";
import { rand, pick, prob, shuffle } from "../util";
import { vesperMarks } from "./planet_vesper_marks";

const ash = F("ash");
const SIZE = PLANET_SIZE;
const DUSTS = new Set([ash, V("pale"), V("dark"), V("slag"), V("scree"), V("spoil"), V("shore"), V("bench"), V("floor")]);
/** Open ground that nobody laid: where the crystal and the rocks may stand */
const isGround = (t: string | null) => !!t && DUSTS.has(t);
const isRock = (t: string | null) => !!t && t.startsWith("/turf/closed/mineral");
const fixed = (t: string | null) => !t || t.startsWith("/turf/closed/indestructible");
/** Whether all that stands on a tile grew or fell there: a road or a pipe may sweep it away */
const wild = (g: PlanetGrid, x: number, y: number) => g.objsAt(x, y).every((a) => a.type.startsWith("/obj/structure/flora") || a.type.startsWith(CRYSTAL) || a.type === P.SHARDS || a.type === P.SHARDS_PALE);
const free = (g: PlanetGrid, x: number, y: number) => isGround(g.getTurf(x, y)) && !g.objsAt(x, y).length;
const stripe = (dir: number) => o("/obj/effect/turf_decal/stripes/line", { dir });

/** The pad's own rectangle: nothing may stand in it */
const PADR: Rect = { x0: PAD_X - PAD.dwidth, y0: PAD_Y, x1: PAD_X - PAD.dwidth + PAD.width - 1, y1: PAD_Y + PAD.height - 1 };
/** The pad's control hut, east of the slab */
const HUT: Rect = { x0: 98, y0: 26, x1: 104, y1: 32 };

/** What this round's world is: where the river runs, and which quarter each place was dealt */
interface World {
  seed: number;
  riverEast: boolean;
  /** -1 where the mined country is west of the works, 1 where it is east */
  mine: number;
  mineMid: Zone;
  halls: Pt;
  hallsIn: Zone;
  shaft: Zone;
  seam: Zone;
  wreck: Zone;
  marker: Zone;
  /** Where nothing of the land's own may be put: the places take these */
  taken: Rect[];
}

function deal(seed: number): World {
  const riverEast = prob(50);
  const flip = (z: Zone): Zone => (riverEast ? z : { x0: SIZE + 1 - z.x1, y0: z.y0, x1: SIZE + 1 - z.x0, y1: z.y1 });
  // Drawn for a river in the east, and turned over for one in the west
  const mineMid = flip({ x0: 6, y0: 52, x1: 38, y1: 95 });
  const mineS = flip({ x0: 8, y0: 8, x1: 40, y1: 46 });
  const mineN = flip({ x0: 8, y0: 101, x1: 42, y1: 133 });
  const riverS = flip({ x0: 100, y0: 7, x1: 118, y1: 46 });
  const riverN = flip({ x0: 99, y0: 101, x1: 118, y1: 133 });
  const north: Zone = { x0: 48, y0: 101, x1: 92, y1: 133 };
  const hallsIn = prob(50) ? north : mineN;
  const [shaft, seam] = shuffle([north, mineN, mineS].filter((z) => z !== hallsIn));
  const [wreck, marker] = shuffle([riverS, riverN]);
  const hx = hallsIn === north ? rand(52, 56) : hallsIn.x0 + rand(0, hallsIn.x1 - hallsIn.x0 + 1 - HALLS_W);
  const halls: Pt = [hx, 134 - HALLS_H];
  return { seed, riverEast, mine: riverEast ? -1 : 1, mineMid, halls, hallsIn, shaft, seam, wreck, marker, taken: [] };
}

export function buildVesper(g: PlanetGrid, seed: number) {
  const W = deal(seed);
  const hallsRect: Rect = { x0: W.halls[0] - 3, y0: W.halls[1] - WAY - 2, x1: W.halls[0] + HALLS_W + 2, y1: W.halls[1] + HALLS_H + 1 };
  const keep: Rect[] = [{ x0: PADR.x0 - 4, y0: PADR.y0 - 4, x1: PADR.x1 + 4, y1: PADR.y1 + 4 }, { x0: SITE.x0 - 3, y0: SITE.y0 - 4, x1: SITE.x1 + 3, y1: SITE.y1 + 4 }, { x0: HUT.x0 - 1, y0: HUT.y0 - 1, x1: HUT.x1 + 1, y1: HUT.y1 + 1 }, W.mineMid, hallsRect];
  W.taken.push(keep[0], keep[1], keep[2], hallsRect);

  relief(g, seed, keep);
  dust(g, seed);
  const river = plasmaRiver(g, seed, W.riverEast);
  const lakeAt = lake(g, seed, W.riverEast, river);
  const seams = crystalSeams(g, W);
  growth(g, seed, seams);

  // The works, and the country it dug up
  const gates = buildSite(g, seed, W.mine);
  const mines = mineCountry(g, W);
  // The Halls
  const door = buildHalls(g, W.halls[0], W.halls[1]);
  hallsGarden(g, W);
  // What is out in the dust
  const vault: Pt = [SITE.x0 + 7, SITE.y1 - 5];
  const heart: Pt = [W.halls[0] + 16, W.halls[1] + 11];
  const adit = shaft3(g, W, compass(middleOf(W.shaft), heart));
  greatSeam(g, W);
  const furrow = secondShift(g, W);
  const scoutsWay = bronzeMarker(g, W);
  const jetty = lakeside(g, W, lakeAt, compass(lakeAt, heart));
  geyserFields(g, W, river);

  // The roads: from the works to the pit and the wells, on to shaft 3, down to the lake, and the path the night shift
  // wore to the Halls, to see what the lights were
  const mineGate = gates.mine;
  track(g, W, mineGate, mines.ramp, 2, 3);
  track(g, W, [mineGate[0] + W.mine * 4, mineGate[1]], mines.wells, 2, 2);
  track(g, W, adit[1] < 60 ? mines.ramp : mines.wells, adit, 2, 5);
  if (jetty) track(g, W, gates.river, jetty, 1, 2);
  const wayFoot: Pt = [door[0], door[1] - WAY - 1];
  const from: Pt = W.hallsIn.x0 === 48 ? gates.north : mines.wells;
  track(g, W, from, wayFoot, 1, 4, V("dark"));
  // And two that nobody built: the way the scouts came up from where the pad is now, and the line worn by the ones
  // who walked back from the wreck
  const riverSide = W.riverEast ? 1 : -1;
  const out = (p: Pt): Pt => (p[1] < 50 ? [PAD_X + riverSide * 28, 40] : [gates.river[0] + riverSide * 2, gates.river[1]]);
  track(g, W, scoutsWay, out(scoutsWay), 1, 3, V("dark"));
  track(g, W, furrow, out(furrow), 1, 3, V("dark"));

  pad(g, seed);
  padHut(g);
  discoveries(g, W, compass(vault, heart));
  lostShift(g, W);
  vesperMarks(g);
}

const middleOf = (z: Zone): Pt => [Math.round((z.x0 + z.x1) / 2), Math.round((z.y0 + z.y1) / 2)];

// ================= the land =================
/** The scarps at the edge of the world, the mesas and ridges inside it and the canyons through them, with scree at
 *  their feet */
function relief(g: PlanetGrid, seed: number, keep: Rect[]) {
  const rock = ROCK("toxic");
  // Mesas: a few flat-topped masses standing alone in the plain, wherever they fall
  const mesas: [number, number, number][] = [];
  for (let i = 0; i < 7; i++) mesas.push([rand(10, SIZE - 10), rand(10, SIZE - 10), rand(4, 8)]);
  for (let y = 1; y <= SIZE; y++) {
    for (let x = 1; x <= SIZE; x++) {
      const d = Math.min(x - 1, y - 1, SIZE - x, SIZE - y);
      if (d < 3) {
        g.setTurf(x, y, "/turf/closed/indestructible/rock");
        continue;
      }
      const edge = Math.max(0, 1 - (d - 3) / 11);
      const kept = keep.some((r) => within(r, x, y));
      const big = fbm(x, y, 22, seed + 50);
      const fine = fbm(x, y, 6, seed + 51);
      // Ridges: long walls of rock that wander across the plain
      const ridge = 1 - Math.abs(2 * fbm(x, y, 30, seed + 60) - 1);
      // Canyons: the same, cut out of whatever rock they cross
      const canyon = 1 - Math.abs(2 * fbm(x, y, 26, seed + 61) - 1);
      let h = big * 0.66 + fine * 0.24 + Math.max(0, ridge - 0.88) * 2.6;
      for (const [mx, my, mr] of mesas) h += Math.max(0, 1 - Math.hypot(x - mx, (y - my) * 1.3) / mr) * 0.45;
      if (canyon > 0.9 && d > 7) h -= 0.3;
      h += edge * 0.5;
      if (kept) h = Math.min(h, edge > 0.55 ? h : 0);
      if (h > 0.535) g.setTurf(x, y, rock);
      else if (h > 0.5) g.setTurf(x, y, V("scree"));
    }
  }
}

/** The dust: packed dark in the hollows, drifted pale in long streaks the way the wind goes */
function dust(g: PlanetGrid, seed: number) {
  for (let y = 4; y <= SIZE - 3; y++) {
    for (let x = 4; x <= SIZE - 3; x++) {
      if (g.getTurf(x, y) !== ash) continue;
      const hollow = fbm(x, y, 18, seed + 7);
      // Stretched east to west: drifts
      const drift = fbm(x * 0.35, y * 1.4, 7, seed + 8);
      if (hollow < 0.38) g.setTurf(x, y, V("dark"));
      else if (drift > 0.6) g.setTurf(x, y, V("pale"));
    }
  }
}

/** The river of liquid plasma, down one side of the world; where it is at each row */
function plasmaRiver(g: PlanetGrid, seed: number, east: boolean): number[] {
  const base = east ? 126 : 15;
  const at: number[] = [];
  let x = base + rand(-2, 2);
  for (let y = SIZE - 2; y >= 3; y--) {
    const want = base + Math.round((valueNoise(0, y, 17, seed + 3) - 0.5) * 12 + (valueNoise(9, y, 6, seed + 4) - 0.5) * 4);
    x += Math.sign(want - x);
    x = Math.max(base - 5, Math.min(base + 5, x));
    at[y] = x;
    const half = valueNoise(5, y, 11, seed + 5) > 0.62 ? 2 : 1;
    for (let dx = -half - 3; dx <= half + 3; dx++) {
      const X = x + dx;
      const t = g.getTurf(X, y);
      if (fixed(t)) continue;
      const a = Math.abs(dx);
      if (a <= half) g.setTurf(X, y, LIQUID);
      else if (a <= half + 1 || (a === half + 2 && fbm(X, y, 3, seed + 6) > 0.45)) {
        if (t !== LIQUID) g.setTurf(X, y, V("shore"));
      } else if (isRock(t) && fbm(X, y, 3, seed + 6) > 0.5) g.setTurf(X, y, V("scree"));
    }
  }
  return at;
}

/** The lake the river widens into beside the works: three pools run together, with islands and a shore; its middle */
function lake(g: PlanetGrid, seed: number, east: boolean, river: number[]): Pt {
  const cy = rand(66, 78);
  const s = east ? -1 : 1;
  const cx = river[cy] + s * 7;
  // Each pool: where, and how big
  const pools: [number, number, number, number][] = [
    [cx, cy, 8, 9],
    [cx + s * rand(-1, 3), cy + rand(8, 11), 6, 6],
    [cx + s * rand(1, 4), cy - rand(8, 11), 7, 5],
  ];
  for (let y = cy - 22; y <= cy + 22; y++) {
    for (let x = cx - 18; x <= cx + 18; x++) {
      const t = g.getTurf(x, y);
      if (fixed(t) || within(SITE, x, y, 3)) continue;
      let d = 9;
      for (const [px, py, rx, ry] of pools) d = Math.min(d, ((x - px) / rx) ** 2 + ((y - py) / ry) ** 2);
      d += (fbm(x, y, 5, seed + 71) - 0.5) * 0.8;
      // Islands of rock the plasma hasn't eaten yet
      const land = fbm(x, y, 4, seed + 72);
      const isle = land > 0.63 && d > 0.12 && d < 0.85;
      if (d < 1 && !isle) g.setTurf(x, y, LIQUID);
      else if (d < 1 && isle) g.setTurf(x, y, land > 0.7 ? PLAIN_ROCK("toxic") : V("shore"));
      else if (d < 1.4) {
        if (t !== LIQUID) g.setTurf(x, y, V("shore"));
      } else if (d < 1.8 && isRock(t)) g.setTurf(x, y, V("scree"));
    }
  }
  return [cx, cy];
}

// ================= what grows =================
/** The seams the crystal comes up along: the great one through its quarter, and a lesser one wherever it falls */
function crystalSeams(g: PlanetGrid, W: World): Pt[][] {
  const seams: Pt[][] = [];
  const line = (from: Pt, ang: number, len: number, k: number) => {
    const pts: Pt[] = [];
    let [x, y] = from;
    for (let i = 0; i < len; i++) {
      const a = ang + (valueNoise(i, k, 9, W.seed + 300) - 0.5) * 1.6;
      x += Math.cos(a);
      y += Math.sin(a);
      if (x < 6 || y < 6 || x > SIZE - 5 || y > SIZE - 5) break;
      pts.push([Math.round(x), Math.round(y)]);
    }
    return pts;
  };
  const [sx, sy] = middleOf(W.seam);
  const ang = Math.random() * Math.PI;
  seams.push([...line([sx, sy], ang, 26, 1), ...line([sx, sy], ang + Math.PI, 26, 2)]);
  seams.push(line([rand(20, 120), rand(50, 100)], Math.random() * Math.PI * 2, 30, 3));
  seams.push(line([rand(20, 120), rand(10, 130)], Math.random() * Math.PI * 2, 18, 4));
  return seams;
}

function growth(g: PlanetGrid, seed: number, seams: Pt[][]) {
  const pts = seams.flat();
  for (let y = 4; y <= SIZE - 3; y++) {
    for (let x = 4; x <= SIZE - 3; x++) {
      const t = g.getTurf(x, y);
      if (!isGround(t) || g.objsAt(x, y).length || within(PADR, x, y, 3) || within(SITE, x, y, 1)) continue;
      let d = 99;
      for (const [px, py] of pts) d = Math.min(d, Math.abs(px - x) + Math.abs(py - y) * 1.2);
      d += (fbm(x, y, 4, seed + 44) - 0.5) * 3;
      const r = Math.random();
      if (d < 5.5 && t !== V("shore")) {
        // Along a seam: rime underfoot and crystal standing in it, the bigger the nearer
        if (t !== V("scree")) g.setTurf(x, y, V("pale"));
        if (d < 1.6) {
          if (r < 0.5) g.add(x, y, pick([CRYSTAL_TALL, CRYSTAL_CLUSTER, CRYSTAL, CRYSTAL]));
        } else if (d < 3.4) {
          if (r < 0.26) g.add(x, y, pick([CRYSTAL, CRYSTAL, CRYSTAL_CLUSTER, P.SHARDS]));
        } else if (r < 0.14) g.add(x, y, pick([CRYSTAL, P.SHARDS, P.SHARDS, P.SHARDS_PALE]));
        continue;
      }
      if (t === V("scree")) {
        if (r < 0.2) g.add(x, y, pick(["/obj/structure/flora/rock", "/obj/structure/flora/rock/pile", "/obj/structure/flora/rock/pile"]));
      } else if (t === V("shore")) {
        if (r < 0.09) g.add(x, y, pick([CRYSTAL, P.SHARDS, P.SHARDS]));
      } else if (t === V("pale")) {
        if (r < 0.06) g.add(x, y, P.SHARDS_PALE);
        else if (r < 0.072) g.add(x, y, CRYSTAL);
      } else if (r < 0.016) g.add(x, y, pick(["/obj/structure/flora/rock", "/obj/structure/flora/rock/pile"]));
      else if (r < 0.021) g.add(x, y, P.SHARDS);
    }
  }
}

// ================= roads =================
/** A road or a path from one place to another, wandering as the ground lets it: it cuts through rock and leaves a
 *  canyon, bridges liquid plasma on a catwalk, and stops at anything that was built */
function track(g: PlanetGrid, W: World, a: Pt, b: Pt, width: number, amp: number, turf = V("track")) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1) return;
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  const k = a[0] * 7 + b[1] * 13;
  for (let s = 0; s <= len; s += 0.5) {
    const t = s / len;
    const off = (valueNoise(s, k, 9, W.seed + 200) - 0.5) * 2 * amp * Math.sin(Math.PI * t);
    const cx = Math.round(a[0] + (b[0] - a[0]) * t + nx * off);
    const cy = Math.round(a[1] + (b[1] - a[1]) * t + ny * off);
    for (let dy = 0; dy < width; dy++) for (let dx = 0; dx < width; dx++) pave(g, cx + dx, cy + dy, turf);
    // Along a haul road: marker lamps every so often, and what fell off the back of things
    if (width > 1 && Math.round(s * 2) % 18 === 9) {
      const [rx, ry] = [Math.round(cx + nx * 2 + (nx < 0 ? 0 : 1)), Math.round(cy + ny * 2 + (ny < 0 ? 0 : 1))];
      if (free(g, rx, ry) && !W.taken.some((r) => within(r, rx, ry))) {
        const left = pick<(string | { type: string; vars?: Record<string, unknown> })[]>([[P.FLOODLIGHT_DEAD], ["/obj/item/flashlight/lantern"], [P.BARREL], [o("/obj/item/stack/ore/plasma", { amount: rand(3, 9) })], ["/obj/structure/fence/post"], ["/obj/structure/fence/post"], [P.FLOODLIGHT]]);
        for (const ob of left) typeof ob === "string" ? g.add(rx, ry, ob) : g.add(rx, ry, ob.type, ob.vars);
      }
    }
  }
}
function pave(g: PlanetGrid, x: number, y: number, turf: string) {
  const t = g.getTurf(x, y);
  if (fixed(t) || within(PADR, x, y, 3) || within(SITE, x, y)) return;
  if (t === LIQUID) {
    g.setTurf(x, y, P.PLATING);
    g.add(x, y, "/obj/structure/lattice/catwalk");
    return;
  }
  if (!(isRock(t) || isGround(t)) || t === V("floor") || t === V("bench") || !wild(g, x, y)) return;
  const cut = isRock(t);
  g.clearObjs(x, y);
  g.setTurf(x, y, turf);
  // A cutting: the rock beside it is broken back
  if (cut) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (isRock(g.getTurf(x + dx, y + dy)) && !fixed(g.getTurf(x + dx, y + dy)) && prob(55)) g.setTurf(x + dx, y + dy, V("scree"));
}

/** Sweeps a patch for something to be built on: the rock goes, and whatever grew there */
function level(g: PlanetGrid, r: Rect, turf: string | null = null) {
  for (let y = r.y0; y <= r.y1; y++) {
    for (let x = r.x0; x <= r.x1; x++) {
      const t = g.getTurf(x, y);
      if (fixed(t)) continue;
      g.clearObjs(x, y);
      if (turf) g.setTurf(x, y, turf);
      else if (isRock(t) || t === LIQUID) g.setTurf(x, y, ash);
    }
  }
}

// ================= the pad =================
const NINE = [".###.", "#...#", "#...#", ".####", "....#", "#...#", ".###."];
function pad(g: PlanetGrid, seed: number) {
  const { x0, y0, x1, y1 } = PADR;
  const slab = (x: number, y: number) => g.getTurf(x, y) === P.CONCRETE;
  // The slab, with an apron three tiles wide round it; the dust has come back in over the edges
  for (let y = y0 - 3; y <= y1 + 3; y++) {
    for (let x = x0 - 3; x <= x1 + 3; x++) {
      const e = Math.min(x - (x0 - 3), y - (y0 - 3), x1 + 3 - x, y1 + 3 - y);
      g.clearObjs(x, y);
      g.setArea(x, y, AREA);
      const n = fbm(x, y, 6, seed + 31);
      // The road in from the works is kept swept
      const road = Math.abs(x - PAD_X) <= 2 && y > y1 - 2;
      const buried = !road && n > 0.52 + e * 0.04;
      if (buried) g.setTurf(x, y, n > 0.66 ? V("pale") : ash);
      else if (e < 1 && !road) g.setTurf(x, y, ash);
      else g.setTurf(x, y, P.CONCRETE);
    }
  }
  // Cracks: a few that wander right across the slab, down to the plating
  for (let i = 0; i < 5; i++) {
    let x = rand(x0, x1);
    let y = pick([y0 - 2, y1 + 2]);
    const dy = y < y0 ? 1 : -1;
    let lean = pick([-1, 1]);
    for (let n = rand(10, 30); n > 0; n--) {
      if (slab(x, y)) g.setTurf(x, y, P.PLATING, { iconState: `platingdmg${rand(1, 3)}` });
      prob(30) ? (x += lean) : (y += dy);
      if (prob(12)) lean = -lean;
    }
  }
  // Paint. The edge of the landing rectangle in hazard stripes, and its corners boxed in white
  for (let x = x0; x <= x1; x++) {
    if (slab(x, y0)) g.add(x, y0, "/obj/effect/turf_decal/stripes/line");
    if (slab(x, y1)) g.add(x, y1, "/obj/effect/turf_decal/stripes/line", { dir: NORTH });
  }
  for (let y = y0; y <= y1; y++) {
    if (slab(x0, y)) g.add(x0, y, "/obj/effect/turf_decal/stripes/line", { dir: WEST });
    if (slab(x1, y)) g.add(x1, y, "/obj/effect/turf_decal/stripes/line", { dir: EAST });
  }
  const full = (x: number, y: number, colour: string) => {
    if (!slab(x, y)) return;
    for (const d of [NORTH, SOUTH, EAST, WEST]) g.add(x, y, `/obj/effect/turf_decal/tile/${colour}`, d === SOUTH ? undefined : { dir: d });
  };
  // White brackets inside each corner of the rectangle
  for (const [bx, by, sx, sy] of [[x0 + 2, y0 + 2, 1, 1], [x1 - 2, y0 + 2, -1, 1], [x0 + 2, y1 - 2, 1, -1], [x1 - 2, y1 - 2, -1, -1]]) {
    for (let i = 0; i < 4; i++) {
      if (slab(bx + sx * i, by)) g.add(bx + sx * i, by, "/obj/effect/turf_decal/stripes/white/line", { dir: sy > 0 ? SOUTH : NORTH });
      if (slab(bx, by + sy * i)) g.add(bx, by + sy * i, "/obj/effect/turf_decal/stripes/white/line", { dir: sx > 0 ? WEST : EAST });
    }
  }
  // The touchdown ring, and the pad's number in the middle of it, twice life size
  const [cx, cy] = [PAD_X, PAD_Y + PAD.dheight];
  for (let y = y0 + 1; y < y1; y++) {
    for (let x = x0 + 1; x < x1; x++) {
      const d = Math.hypot(x - cx + 0.5, y - cy + 0.5);
      if (Math.abs(d - 15) < 0.55) full(x, y, "neutral");
      // The four ticks of the ring's cross
      else if (d > 16 && d < 20 && (Math.abs(x - cx + 0.5) < 1 || Math.abs(y - cy + 0.5) < 1)) full(x, y, "neutral");
    }
  }
  NINE.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch !== "#") return;
      for (const dx of [0, 1]) for (const dy of [0, 1]) full(cx - 5 + c * 2 + dx, cy + 6 - r * 2 + dy, "yellow");
    });
  });
  // Taxi lines out to the road, and the stand where the bowser waits
  for (let y = cy + 21; y <= y1 + 3; y++) for (const x of [PAD_X - 2, PAD_X + 2]) if (slab(x, y)) g.add(x, y, "/obj/effect/turf_decal/stripes/white/line", { dir: x < PAD_X ? WEST : EAST });
  for (let y = y1 + 1; y <= y1 + 3; y++) if (slab(PAD_X, y)) g.add(PAD_X, y, "/obj/effect/turf_decal/arrows", { dir: SOUTH });
  // Lights let into the apron all the way round, most of them dark, and a mast at each corner
  for (let x = x0 + 1; x <= x1; x += 5) for (const y of [y0 - 1, y1 + 1]) if (slab(x, y) && Math.abs(x - PAD_X) > 2) g.add(x, y, "/obj/machinery/light/floor");
  for (let y = y0 + 2; y <= y1; y += 5) for (const x of [x0 - 1, x1 + 1]) if (slab(x, y)) g.add(x, y, "/obj/machinery/light/floor");
  const masts: [number, number, boolean][] = [[x0 - 2, y0 - 2, false], [x1 + 2, y0 - 2, true], [x0 - 2, y1 + 2, true], [x1 + 2, y1 + 2, false]];
  for (const [x, y, lit] of masts) {
    g.setTurf(x, y, P.CONCRETE);
    g.add(x, y, lit ? P.FLOODLIGHT : P.FLOODLIGHT_DEAD);
  }
  g.add(PAD_X, PAD_Y + PAD.dheight, "/obj/docking_port/stationary", { id: "vesper_pad", name: "Extraction Site 9 landing pad", dir: NORTH, ...PAD });

  // What was left at the edge of the apron: outbound freight on the west side, never loaded
  const freight: [number, number, Mark][] = [
    [x0 - 2, cy + 3, named("/obj/structure/closet/crate/large", "outbound shipment")],
    [x0 - 2, cy + 2, [named("/obj/structure/closet/crate/engineering", "refined plasma, lot 9-0412"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 40 })]],
    [x0 - 3, cy + 2, "/obj/structure/closet/crate"],
    [x0 - 2, cy, [P.BARRELS]],
    [x0 - 3, cy - 2, ["/obj/vehicle/ridden/atv", OIL]],
    [x0 - 2, cy - 3, [P.CABLE_DRUM]],
    [x0 - 2, cy - 6, [BONES, "/obj/item/clothing/head/hardhat/orange", "/obj/item/clipboard"]],
  ];
  for (const [x, y, m] of freight) {
    if (!g.getTurf(x, y)?.startsWith("/turf/open") || g.getTurf(x, y) === LIQUID) continue;
    for (const ob of Array.isArray(m) ? m : [m]) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, (ob as { type: string }).type, (ob as { vars?: Record<string, unknown> }).vars);
  }
  // The signs by the road in from the works
  g.add(PAD_X + 3, y1 + 3, "/obj/structure/sign/nanotrasen", { name: "VESPER EXTRACTION SITE 9", desc: "NANOTRASEN PLASMA DIVISION. 0 DAYS SINCE LAST INCIDENT. The 0 has been there a long time." });
  g.add(PAD_X - 3, y1 + 3, "/obj/structure/sign/warning/fire", { name: "ATMOSPHERE WARNING", desc: "THE AIR IS FUEL. There is no oxygen out here, so nothing burns. Bring oxygen and you are the spark: check your seals, and never vent a tank." });
  g.add(x1 + 2, y0 + 6, P.WINDSOCK);
}

/** The pad's control hut: one room with a window on the slab, and the bowser that fuelled what landed */
function padHut(g: PlanetGrid) {
  level(g, { x0: HUT.x0 - 1, y0: HUT.y0 - 2, x1: HUT.x1 + 1, y1: HUT.y1 + 1 }, null);
  const room = (...objs: (string | { type: string; vars?: Record<string, unknown> })[]) => ({ turf: P.DARK, area: RUIN, clear: true, objs });
  const yard = (...objs: (string | { type: string; vars?: Record<string, unknown> })[]) => ({ turf: P.CONCRETE, clear: true, objs });
  const d = new Draft(g, HUT.x0, HUT.y0 - 1, [
    "#####y,",
    "W___#y,",
    "W___#B,",
    "W___D,,",
    "#___#C,",
    "##D##y,",
    ",,,,,,,",
  ], "the pad's control hut");
  d.lay({
    "#": { turf: P.WALL, area: RUIN, clear: true },
    W: { turf: P.PLATING, area: RUIN, clear: true, objs: ["/obj/effect/spawner/structure/window/reinforced"] },
    _: room(),
    D: room(named("/obj/machinery/door/airlock/mining/glass", "Pad Control")),
    ",": yard(),
    y: yard(),
    B: yard(named("/obj/structure/reagent_dispensers/fueltank", "pad bowser", "A wheeled tank with a hose, for topping up whatever landed. The gauge reads a quarter full. On Vesper the fuel was never the hard part."), "/obj/effect/turf_decal/bot"),
    C: yard(CANISTER, "/obj/effect/turf_decal/bot"),
  });
  d.lay({
    c: "/obj/structure/frame/computer",
    k: [o("/obj/structure/chair/office", { dir: WEST }), BONES, "/obj/item/clothing/suit/hazardvest", "/obj/item/radio"],
    t: ["/obj/structure/table/reinforced", paper("pad log", "<b>SITE 9 PAD CONTROL, MOVEMENTS</b><br><br>D228 0610 arr. NTS <i>Haulier Brandt</i>, empties. dep. 1140, full.<br>D231 0600 arr. NTS <i>Haulier Brandt</i>. dep. 1100, full. Pilot asks why night shift is standing in the yard.<br>D234 0615 arr. NTS <i>Haulier Brandt</i>. Told to hold on the pad. Nobody came to load.<br>D234 0940 dep. <i>Haulier Brandt</i>, empty. Pilot refuses further runs.<br>D237 0412 dep. NTS <i>Second Shift</i>, 31 aboard. No flight plan filed. Heading wrong for orbit.<br>D237 0419 <i>Second Shift</i> off the scope.<br><br><i>Nothing is written after that. The pen is still in the book.</i>"), "/obj/item/pen"],
    T: ["/obj/structure/table/reinforced", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/gps"],
    r: ["/obj/structure/rack", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/breath", "/obj/item/wrench"],
    x: DIRT,
  }, [
    "       ",
    " ct    ",
    " ck    ",
    " T x   ",
    " r     ",
    "       ",
    "       ",
  ], "the hut's furniture");
  d.stripes("y", [
    "     y ",
    "     y ",
    "     y ",
    "       ",
    "     y ",
    "     y ",
    "       ",
  ]);
  d.hang({ s: mount("/obj/structure/sign/warning/docking", "sign", { name: "PAD CONTROL", desc: "Report here before loading. Nobody has, for a long time." }) }, [
    "       ",
    "       ",
    "       ",
    "       ",
    "       ",
    "       ",
    " s     ",
  ]);
}

// ================= the mined country =================
/** The open pit, the wellfield and the trunk line home; where the pit's ramp comes out, and the wells' yard */
function mineCountry(g: PlanetGrid, W: World): { ramp: Pt; wells: Pt } {
  const Z = W.mineMid;
  const m = W.mine;
  const seed = W.seed;
  // The ground they stripped: spoil where they tipped it, and rock glassed by the cutters
  for (let y = Z.y0; y <= Z.y1; y++) {
    for (let x = Z.x0; x <= Z.x1; x++) {
      const t = g.getTurf(x, y);
      if (!isGround(t) || t === V("shore")) continue;
      g.clearObjs(x, y);
      const n = fbm(x, y, 7, seed + 90);
      g.setTurf(x, y, n > 0.56 ? V("spoil") : n < 0.4 ? V("dark") : ash);
    }
  }
  // ---- the pit ----
  const cx = m < 0 ? Z.x0 + 15 : Z.x1 - 15;
  const cy = rand(64, 66);
  const [rx, ry] = [13, 10.5];
  // The ramps: the upper one faces the works, the lower one is round the other side of the bench
  const a1 = m < 0 ? 0.15 : Math.PI - 0.15;
  const a2 = a1 + Math.PI * 0.75;
  const gap = (ang: number, at: number, w: number) => Math.abs(Math.atan2(Math.sin(ang - at), Math.cos(ang - at))) < w;
  for (let y = cy - 14; y <= cy + 14; y++) {
    for (let x = cx - 17; x <= cx + 17; x++) {
      const t = g.getTurf(x, y);
      if (fixed(t)) continue;
      const ang = Math.atan2((y - cy) / ry, (x - cx) / rx);
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry) + (fbm(x, y, 4, seed + 91) - 0.5) * 0.1;
      if (d > 1.16) continue;
      g.clearObjs(x, y);
      if (d > 1.0) g.setTurf(x, y, V("spoil"));
      else if (d > 0.84) g.setTurf(x, y, gap(ang, a1, 0.2) ? V("track") : PLAIN_ROCK("toxic"));
      else if (d > 0.6) g.setTurf(x, y, V("bench"));
      else if (d > 0.46) g.setTurf(x, y, gap(ang, a2, 0.3) ? V("track") : fbm(x, y, 2, seed + 92) > 0.55 ? ORE_ROCK("plasma", "toxic") : PLAIN_ROCK("toxic"));
      else if (d > 0.16) g.setTurf(x, y, V("floor"));
      else g.setTurf(x, y, d > 0.1 ? V("shore") : LIQUID);
    }
  }
  const on = (ang: number, d: number): Pt => [Math.round(cx + Math.cos(ang) * rx * d), Math.round(cy + Math.sin(ang) * ry * d)];
  const set = (p: Pt, ...objs: (string | { type: string; vars?: Record<string, unknown> })[]) => {
    if (!g.getTurf(p[0], p[1])?.startsWith("/turf/open") || g.getTurf(p[0], p[1]) === LIQUID) return;
    for (const ob of objs) typeof ob === "string" ? g.add(p[0], p[1], ob) : g.add(p[0], p[1], ob.type, ob.vars);
  };
  // On the bench: the haulers' leavings. On the floor: the last face they were working, and who is still working it
  set(on(a1 + 0.9, 0.72), "/obj/structure/closet/crate/miningcar", o("/obj/item/stack/ore/plasma", { amount: 25 }));
  set(on(a1 + 1.3, 0.72), "/obj/structure/closet/crate/miningcar");
  set(on(a1 - 1.0, 0.72), "/obj/structure/ore_box", o("/obj/item/stack/ore/plasma", { amount: 40 }));
  set(on(a1 - 1.6, 0.74), P.FLOODLIGHT_DEAD);
  set(on(a1 + 2.2, 0.72), P.BARRELS);
  set(on(a1 + 2.6, 0.7), BONES, "/obj/item/pickaxe", "/obj/item/clothing/head/hardhat/orange");
  set(on(a2 + 1.2, 0.3), MINER);
  set(on(a2 - 1.4, 0.36), MINER);
  set(on(a2 + 2.6, 0.32), DRILLER);
  set(on(a2 + 2.2, 0.38), "/obj/structure/closet/crate/miningcar", o("/obj/item/stack/ore/plasma", { amount: 30 }));
  set(on(a2 - 2.4, 0.34), named("/obj/structure/mecha_wreckage/ripley", "wrecked pit loader", "A loader that went over the bench and landed on its back. The pilot's harness is cut, from the inside."), OIL);
  set(on(a2 - 0.5, 0.33), P.FLOODLIGHT);
  set(on(a2 + 0.6, 0.3), P.CORE_RACK);
  set(on(a2 + 3.1, 0.24), named("/obj/structure/sign/warning", "SUMP", "DO NOT DRINK. Somebody has added: DO NOT ANYTHING."));
  // Spoil heaps along the far rim
  for (let i = 0; i < 9; i++) set(on(a1 + Math.PI + (i - 4) * 0.22 + Math.random() * 0.1, 1.06 + Math.random() * 0.08), P.SPOIL_HEAP);
  const rampOut = on(a1, 1.2);

  // ---- the wellfield: two rows of four, a collector between them, and the line home ----
  const wx = (i: number) => (m < 0 ? Z.x0 + 6 + i * 6 : Z.x1 - 6 - i * 6);
  const [rowS, rowN, mainY] = [83, 89, 86];
  const pipes = new Pipeline();
  const dead = new Set(shuffle([0, 1, 2, 3, 4, 5, 6, 7]).slice(0, 3));
  for (let i = 0; i < 4; i++) {
    for (const [n, y] of [[i, rowS], [i + 4, rowN]] as const) {
      const x = wx(i);
      level(g, { x0: x - 1, y0: y - 1, x1: x + 1, y1: y + 1 });
      for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) g.setTurf(x + dx, y + dy, dx || dy ? P.PLATING : P.REINFORCED, !dx && !dy ? undefined : prob(25) ? { iconState: `platingdmg${rand(1, 3)}` } : undefined);
      g.add(x, y, dead.has(n) ? P.WELLHEAD_DEAD : P.WELLHEAD);
      g.add(x - 1, y, stripe(WEST).type, stripe(WEST).vars);
      g.add(x + 1, y, stripe(EAST).type, stripe(EAST).vars);
      if (dead.has(n)) for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1]]) if (prob(60)) g.add(x + dx, y + dy, pick([CRYSTAL, P.SHARDS]));
      pipes.run([x, y === rowS ? y + 1 : y - 1], [x, mainY]);
    }
  }
  // The trunk: along the collector, out to the corner of the fence, north round it and in over the top
  const turnX = m < 0 ? SITE.x0 - 3 : SITE.x1 + 3;
  const [inX, overY] = [SITE.x0 + 27, SITE.y1 + 3];
  pipes.run([wx(3), mainY], [wx(0), mainY]);
  pipes.run([wx(0), mainY], [turnX, mainY], [turnX, overY], [inX, overY], [inX, SITE.y1 - 1]);
  pipes.place(g, (x, y) => {
    const t = g.getTurf(x, y);
    if (fixed(t) || t === LIQUID) return false;
    if (isRock(t)) g.setTurf(x, y, V("scree"));
    if (wild(g, x, y)) g.clearObjs(x, y);
    return true;
  });
  // Where the trunk let go: a split flange on the long run, the ground glassed under it, and crystal come up since
  const bx = inX + m * rand(8, 18);
  for (let dy = -2; dy <= 1; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const [x, y] = [bx + dx, overY + dy];
      const t = g.getTurf(x, y);
      if (!isGround(t) || Math.abs(dx) + Math.abs(dy) > 3) continue;
      g.setTurf(x, y, V("slag"));
      if (dy && !g.objsAt(x, y).length && prob(45)) g.add(x, y, pick([P.SHARDS, CRYSTAL, CRYSTAL_CLUSTER]));
    }
  }
  if (isGround(g.getTurf(bx, overY - 1)) && !g.objsAt(bx, overY - 1).some((a) => a.type.startsWith(CRYSTAL))) g.add(bx, overY - 1, "/obj/effect/decal/cleanable/plasma");
  // Valves where the collector meets the trunk, and the pylons that carried power out along it
  const vx = wx(0) - m * 2;
  g.add(vx, mainY + 1, P.VALVE);
  g.add(vx, mainY - 1, "/obj/structure/sign/warning/nosmoking", { name: "COLLECTOR 9-A", desc: "RAW PLASMA UNDER PRESSURE. The gauge beside it reads zero, and has a crack across the glass." });
  const pylon = (x: number, y: number) => {
    const t = g.getTurf(x, y);
    if (fixed(t) || t === LIQUID || !wild(g, x, y)) return;
    if (isRock(t)) g.setTurf(x, y, V("scree"));
    g.clearObjs(x, y);
    g.add(x, y, P.PYLON);
  };
  for (let x = inX + m * 4; m < 0 ? x > turnX : x < turnX; x += m * 8) pylon(x, overY + 1);
  for (let y = mainY + 3; y < overY; y += 6) pylon(turnX + m, y);
  for (let i = 0; i < 4; i += 1) pylon(wx(i) + 3, rowN + 3);
  // The wells' yard: where the crews parked, and what they left
  const yard: Pt = [wx(0) - m * 3, mainY - 6];
  const litter: [number, number, (string | { type: string; vars?: Record<string, unknown> })[]][] = [
    [wx(1) + 3, mainY + 1, [P.BARREL]],
    [wx(2) + 3, mainY - 1, [P.CABLE_DRUM]],
    [wx(3) - 3, rowS - 2, [P.DERRICK]],
    [wx(3) - 3, rowS - 3, [P.CORE_RACK]],
    [wx(2) - 2, rowS - 3, ["/obj/structure/closet/crate/engineering", "/obj/item/stack/rods", "/obj/item/wrench", "/obj/item/stack/cable_coil"]],
    [wx(1), rowN + 3, [BONES, "/obj/item/wrench", "/obj/item/clothing/head/hardhat/orange"]],
    [wx(0) + m, rowN + 2, [P.FLOODLIGHT]],
    [wx(3) - m, mainY + 1, [MINER]],
  ];
  for (const [x, y, objs] of litter) if (free(g, x, y)) for (const ob of objs) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
  return { ramp: rampOut, wells: yard };
}

// ================= the Halls' grounds =================
/** Crystal the keepers tended, in three rings round the Halls with the way left open through them, and their
 *  boundary stones */
function hallsGarden(g: PlanetGrid, W: World) {
  const [hx, hy] = W.halls;
  const body: Rect = { x0: hx + 2, y0: hy, x1: hx + 30, y1: hy + HALLS_H - 1 };
  const cx = hx + 16;
  for (let y = body.y0 - 11; y <= body.y1 + 9; y++) {
    for (let x = body.x0 - 10; x <= body.x1 + 10; x++) {
      const t = g.getTurf(x, y);
      if (fixed(t) || t === LIQUID || within(SITE, x, y, 2)) continue;
      // How far out from the walls
      const k = Math.max(body.x0 - x, x - body.x1, body.y0 - y, y - body.y1, 0);
      if (k > 8 + (fbm(x, y, 4, W.seed + 120) - 0.5) * 5) continue;
      if (isRock(t)) g.setTurf(x, y, V("scree"));
      else if (t === ash || t === V("dark") || t === V("slag")) g.setTurf(x, y, V("pale"));
      if (!free(g, x, y) || (Math.abs(x - cx) <= 4 && y < body.y0)) continue;
      const beat = (x + y) % 3 === 0;
      if (k === 3 && beat && prob(85)) g.add(x, y, CRYSTAL_TALL);
      else if (k === 5 && (x + y) % 3 === 1 && prob(75)) g.add(x, y, CRYSTAL_CLUSTER);
      else if (k === 7 && beat && prob(60)) g.add(x, y, pick([CRYSTAL, CRYSTAL_TALL, P.SHARDS]));
      else if (k > 0 && prob(4)) g.add(x, y, P.SHARDS_PALE);
    }
  }
  for (const [x, y] of [[body.x0 - 9, body.y0 - 6], [body.x1 + 9, body.y0 - 6], [body.x0 - 9, hy + 13], [body.x1 + 9, hy + 13]] as Pt[]) {
    const t = g.getTurf(x, y);
    if (fixed(t) || !t?.startsWith("/turf/open") || t === LIQUID || !wild(g, x, y) || within(SITE, x, y, 1)) continue;
    g.clearObjs(x, y);
    g.add(x, y, P.HALL_STELE, { name: "boundary stele", desc: "A slab of dark glass standing alone in the dust. Four circles round a fifth, and under them one line of strokes, cut deeper than the rest. A surveyor has chalked under it: KEEP OUT??" });
  }
}

// ================= out in the dust =================
/** A place of w by h in a quarter, clear of the river and of everything already built: its bottom left corner */
function spot(g: PlanetGrid, W: World, z: Zone, w: number, h: number): Pt {
  let best: Pt = [z.x0, z.y0];
  let bestBad = Infinity;
  for (let i = 0; i < 80; i++) {
    const x0 = rand(z.x0, Math.max(z.x0, z.x1 - w + 1));
    const y0 = rand(z.y0, Math.max(z.y0, z.y1 - h + 1));
    let bad = 0;
    for (let y = y0; y < y0 + h; y += 2) {
      for (let x = x0; x < x0 + w; x += 2) {
        const t = g.getTurf(x, y);
        if (fixed(t) || t === LIQUID) bad += 4;
        else if (!isGround(t) && !isRock(t)) bad += 6;
        if (W.taken.some((r) => within(r, x, y, 1))) bad += 8;
      }
    }
    if (bad < bestBad) [best, bestBad] = [[x0, y0], bad];
    if (!bad) break;
  }
  W.taken.push({ x0: best[0], y0: best[1], x1: best[0] + w - 1, y1: best[1] + h - 1 });
  return best;
}

/** Shaft 3: the headworks, the way down, the gallery where the night shift is still digging, and the wall they
 *  broke. Its mouth faces the mined country, north or south as that lies. Where its road ends */
function shaft3(g: PlanetGrid, W: World, heartward: string): Pt {
  const [x0, y0] = spot(g, W, W.shaft, 27, 24);
  // Drawn with its mouth to the south, and turned over where the road comes from the north
  const u = W.shaft.y0 < 50 ? -1 : 1;
  const Y = (dy: number) => (u > 0 ? y0 + dy : y0 + 23 - dy);
  const [cx, cy] = [x0 + 13, Y(15)];
  const rock = ROCK("toxic");
  type Thing = string | { type: string; vars?: Record<string, unknown> };
  const put = (x: number, y: number, objs: Thing[]) => {
    for (const ob of objs) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
  };
  cave(g, cx, cy, 10, 6, V("floor"), rock, CAVE, W.seed + 81);
  // The yard at its mouth, and the adit: a propped way in under the hill
  level(g, { x0: cx - 6, y0: Math.min(Y(0), Y(6)), x1: cx + 5, y1: Math.max(Y(0), Y(6)) }, V("spoil"));
  for (let dy = 0; dy <= 11; dy++) {
    const y = Y(dy);
    const under = dy > 6;
    for (const x of [cx - 1, cx]) {
      g.clearObjs(x, y);
      g.setTurf(x, y, under ? P.PLATING : V("track"), under && prob(30) ? { iconState: `platingdmg${rand(1, 3)}` } : undefined);
      if (under) g.setArea(x, y, CAVE);
    }
    if (under) for (const x of [cx - 2, cx + 1]) if (!isRock(g.getTurf(x, y)) && g.getTurf(x, y) !== V("floor")) g.setTurf(x, y, PLAIN_ROCK("toxic"));
    if (under && dy % 2 === 1) g.add(cx - 1, y, "/obj/structure/girder/displaced", { name: "pit prop", desc: "A steel prop holding the roof of the adit up. It has been dressed with a pick, absent-mindedly, many times." });
  }
  const yard: [number, number, Thing[]][] = [
    [2, 5, [P.DERRICK]],
    [-3, 6, [P.FLOODLIGHT_DEAD]],
    [1, 6, [o("/obj/structure/sign/warning/xeno_mining", { name: "SHAFT 3", desc: "CLOSED BY ORDER OF THE SITE DIRECTOR. Under it, in marker: WE ARE STILL ON SHIFT." })]],
    [-2, 6, ["/obj/structure/barricade/wooden"]],
    [-1, 6, ["/obj/structure/barricade/wooden", "/obj/item/stack/sheet/mineral/wood"]],
    [3, 2, ["/obj/structure/closet/crate/miningcar", o("/obj/item/stack/ore/plasma", { amount: 40 })]],
    [4, 2, ["/obj/structure/closet/crate/miningcar"]],
    [-4, 3, [P.SPOIL_HEAP]],
    [-5, 1, [P.SPOIL_HEAP]],
    [-5, 5, [P.SPOIL_HEAP]],
    [-3, 2, [P.BARRELS]],
    [4, 4, [P.CABLE_DRUM]],
    [-2, 3, [BONES, "/obj/item/clothing/head/hardhat/orange", "/obj/item/flashlight/lantern"]],
    [2, 3, ["/obj/structure/ore_box"]],
    [3, 5, [named("/obj/structure/closet/crate", "shot-firer's box"), "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/clothing/glasses/meson", "/obj/item/pickaxe"]],
    [-4, 0, [P.CORE_RACK]],
  ];
  for (const [dx, dy, objs] of yard) put(cx + dx, Y(dy), objs);
  // The gallery: ore in the walls, cars on the floor, and the night shift
  for (const [dx, dy] of [[-9, 2], [-8, -3], [8, 3], [9, -2], [-4, 5], [5, -5], [-6, -4], [6, 5], [-10, 0], [10, 1]]) if (isRock(g.getTurf(cx + dx, cy + dy))) g.setTurf(cx + dx, cy + dy, ORE_ROCK("plasma", "toxic"));
  const inCave = (dx: number, dy: number, ...objs: Thing[]) => {
    const [x, y] = [cx + dx, cy + u * dy];
    if (g.getTurf(x, y) === V("floor") && !g.objsAt(x, y).length) put(x, y, objs);
  };
  inCave(-5, 1, MINER);
  inCave(4, 2, MINER);
  inCave(-3, -2, MINER);
  inCave(7, -1, MINER);
  inCave(2, 0, DRILLER);
  inCave(-6, -1, "/obj/structure/ore_box");
  inCave(5, 0, "/obj/structure/closet/crate/miningcar", o("/obj/item/stack/ore/plasma", { amount: 40 }));
  inCave(-3, 2, P.FLOODLIGHT);
  inCave(3, -3, "/obj/item/pickaxe", BONES);
  inCave(-7, 1, "/obj/item/flashlight/lantern");
  inCave(-2, 1, P.SHARDS);
  inCave(6, 2, CRYSTAL);
  inCave(6, -2, P.BARREL);
  inCave(-8, 0, "/obj/structure/closet/crate/miningcar");
  inCave(2, 3, DIRT, "/obj/item/shard/plasma");
  inCave(-1, 3, "/obj/effect/decal/cleanable/glass/plasma");
  // The wall they broke, and the chamber behind it
  const inside = (...objs: Thing[]) => ({ turf: P.HALL_FLAG, area: RUIN, clear: true, objs });
  const plan = [
    ".#######.",
    "##t_N_k##",
    "#L__~__L#",
    "#e__~__e#",
    "###b~b###",
  ];
  const d = new Draft(g, cx - 4, u > 0 ? cy + 4 : cy - 8, u > 0 ? plan : [...plan].reverse(), "the chamber under shaft 3");
  d.lay({
    "#": { turf: P.HALL_WALL, area: RUIN, clear: true },
    _: inside(),
    "~": { turf: P.HALL_VEIN, area: RUIN, clear: true },
    b: inside("/obj/structure/girder", "/obj/item/shard/plasma", "/obj/effect/decal/cleanable/glass/plasma"),
    L: inside(P.HALL_LAMP),
    e: inside(P.HALL_URN),
    N: inside(named("/obj/structure/builders_pillar/vesper", "violet pillar", "A pillar that gives off light. Four circles are cut into it round a fifth, and the one with the flame in it is worn deepest. There is a socket at its foot, the size of the stone in the site vault.")),
    t: inside("/obj/structure/table/glass", "/obj/item/paper/crumpled", paper("scrawled note", `it isnt a sickness<br><br>it is the planet doing what it was made to do. making breath. making the ones who keep the breath. we came down here full of the wrong air and it is <i>fixing</i> us<br><br>i can feel the heart from here. ${heartward}. it wants its stone back<br><br>still on shift. still on shift. still on`)),
    k: inside("/obj/structure/closet/crate/necropolis/tendril"),
  });
  put(cx, cy + u * 4, ["/obj/item/pickaxe"]);
  return [cx - 1, Y(-1)];
}

/** The great seam: where the crystal grows thickest, round an outcrop of ore, and the prospector who found it */
function greatSeam(g: PlanetGrid, W: World) {
  const [cx, cy] = middleOf(W.seam);
  for (let y = cy - 11; y <= cy + 11; y++) {
    for (let x = cx - 14; x <= cx + 14; x++) {
      const t = g.getTurf(x, y);
      if (fixed(t) || t === LIQUID || W.taken.some((r) => within(r, x, y))) continue;
      const d = ((x - cx) / 13) ** 2 + ((y - cy) / 10) ** 2 + (fbm(x, y, 4, W.seed + 61) - 0.5) * 0.6;
      if (d >= 1) continue;
      g.clearObjs(x, y);
      if (d < 0.1) g.setTurf(x, y, ORE_ROCK("plasma", "toxic"));
      else {
        g.setTurf(x, y, d < 0.5 ? V("pale") : fbm(x, y, 3, W.seed + 62) > 0.5 ? V("pale") : V("dark"));
        const r = Math.random();
        if (d < 0.3) {
          if (r < 0.55) g.add(x, y, pick([CRYSTAL_TALL, CRYSTAL_TALL, CRYSTAL_CLUSTER, CRYSTAL]));
        } else if (d < 0.65) {
          if (r < 0.34) g.add(x, y, pick([CRYSTAL, CRYSTAL, CRYSTAL_CLUSTER, CRYSTAL_TALL]));
        } else if (r < 0.2) g.add(x, y, pick([CRYSTAL, P.SHARDS, P.SHARDS]));
      }
    }
  }
  // The prospector's camp at the edge of it: a bedroll, a cold fire, the cores he pulled, and him
  const [px, py] = [cx + 9, cy - 5];
  level(g, { x0: px - 2, y0: py - 2, x1: px + 2, y1: py + 1 });
  const camp: [number, number, (string | { type: string; vars?: Record<string, unknown> })[]][] = [
    [px, py, [DEAD, "/obj/item/pickaxe", "/obj/item/storage/bag/ore", o("/obj/item/paper", { name: "prospector's tally", info: "Crystal breaks up into sheet with a pickaxe: four, five sheets a spar. A sheet in the heater is ten moles. A thruster eats two a second under burn.<br><br>So one spar is twenty seconds of burn. This field is a round trip to anywhere.<br><br>Why did the company ever ship fuel <i>to</i> this place?" })]],
    [px - 1, py - 1, ["/obj/structure/bonfire"]],
    [px + 1, py - 1, ["/obj/item/bedsheet/orange", "/obj/item/storage/backpack/satchel/explorer"]],
    [px - 2, py, [P.CORE_RACK]],
    [px + 2, py + 1, [named("/obj/structure/closet/crate", "prospector's crate"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 22 }), "/obj/item/mining_scanner", "/obj/item/flashlight/lantern", "/obj/item/tank/internals/oxygen"]],
    [px - 2, py + 1, ["/obj/item/claim_flag/nanotrasen"]],
  ];
  for (const [x, y, objs] of camp) if (g.getTurf(x, y)?.startsWith("/turf/open")) for (const ob of objs) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
}

/** The Second Shift: the shuttle the day shift left on. It had fuel for a year. It got four miles */
function secondShift(g: PlanetGrid, W: World): Pt {
  const [x0, y0] = spot(g, W, W.wreck, 11, 27);
  // The furrow it ploughed coming down, glassed, with what came off it along the way
  for (let y = y0; y < y0 + 14; y++) {
    const w = y - y0 > 9 ? 2 : 1;
    for (let x = x0 + 5 - w; x <= x0 + 5 + w; x++) {
      const t = g.getTurf(x, y);
      if (fixed(t) || t === LIQUID) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, V("slag"));
    }
    for (const x of [x0 + 4 - w, x0 + 6 + w]) if (isGround(g.getTurf(x, y)) && prob(40)) g.add(x, y, pick(["/obj/structure/flora/rock/pile", P.SHARDS]));
  }
  const debris: [number, number, (string | { type: string; vars?: Record<string, unknown> })[]][] = [
    [x0 + 5, y0 + 2, ["/obj/structure/shuttle/engine/propulsion/burst", "/obj/effect/decal/cleanable/molten_object"]],
    [x0 + 4, y0 + 6, ["/obj/item/stack/rods", "/obj/effect/decal/cleanable/robot_debris"]],
    [x0 + 6, y0 + 9, ["/obj/structure/girder/displaced"]],
    [x0 + 5, y0 + 11, ["/obj/item/shard", "/obj/effect/decal/cleanable/ash"]],
    [x0 + 3, y0 + 12, [o("/obj/structure/chair/comfy/shuttle", { dir: EAST }), BONES]],
  ];
  for (const [x, y, objs] of debris) if (g.getTurf(x, y)?.startsWith("/turf/open") && g.getTurf(x, y) !== LIQUID) for (const ob of objs) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
  level(g, { x0: x0, y0: y0 + 13, x1: x0 + 10, y1: y0 + 26 });
  const inside = (...objs: (string | { type: string; vars?: Record<string, unknown> })[]) => ({ turf: P.PLATING, area: RUIN, clear: true, objs });
  const deck = (...objs: (string | { type: string; vars?: Record<string, unknown> })[]) => ({ turf: P.POD, area: RUIN, clear: true, objs });
  const seat = (dir: number) => deck(o("/obj/structure/chair/comfy/shuttle", { dir }), pick([BONES, DEAD, "/obj/item/clothing/head/hardhat/orange", "/obj/item/clothing/suit/hazardvest", BONES]));
  const d = new Draft(g, x0 + 1, y0 + 13, [
    "...#w#...",
    ".##oso##.",
    ".#__n__#.",
    ".#a_r_b#.",
    "g___,___#",
    ".#a_,_b#.",
    ".#a_M_b#.",
    ".#__,__g.",
    ".#C_L_C#.",
    ".##_,_##.",
    ".#h#A#h#.",
    ".e.,,,.e.",
  ], "the Second Shift");
  d.lay({
    "#": { turf: "/turf/closed/wall/mineral/titanium", area: RUIN, clear: true },
    w: { turf: P.PLATING, area: RUIN, clear: true, objs: ["/obj/structure/grille/broken", "/obj/item/shard"] },
    g: inside("/obj/structure/girder"),
    _: deck(),
    ",": inside(),
    A: inside(named("/obj/machinery/door/airlock/external", "Second Shift")),
    e: { turf: V("slag"), clear: true, objs: ["/obj/structure/shuttle/engine/propulsion/burst"] },
    h: inside("/obj/structure/shuttle/engine/heater"),
    a: seat(EAST),
    b: seat(WEST),
    C: inside(CANISTER),
    M: inside(MINER),
    o: deck("/obj/structure/frame/computer", "/obj/item/shard"),
    s: deck(o("/obj/structure/chair/comfy/shuttle", { dir: NORTH }), DEAD, "/obj/item/clothing/suit/space/orange"),
    n: deck(named("/obj/structure/table/reinforced", "navigation table"), "/obj/item/gps"),
    r: inside(BONES, OLD_BLOOD, paper("flight recorder", "<b>NTS SECOND SHIFT, COCKPIT VOICE RECORDER</b><br><br>...heaters full, thrusters green, we are go. Lifting.<br><br>Somebody tell Dabrowski to sit down.<br><br>Dabrowski. <i>Sit down.</i><br><br>Why is he... oh God, look at his hands. Look at his <i>hands</i>, it's under the gloves, he came up from shaft 3 on Tuesday and he never said...<br><br>Get him off the... no. No, don't touch the...<br><br><i>(The recording runs for another nineteen minutes. Nobody speaks. Something works steadily at a bulkhead with a pick.)</i>")),
    L: inside(named("/obj/structure/closet/crate/secure/gear", "evacuation crate"), "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/fire", "/obj/item/storage/box/survival", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/stack/spacecash/c500", "/obj/item/gps"),
  });
  d.lay({ x: DIRT, b: OLD_BLOOD, p: ["/obj/item/pickaxe", OLD_BLOOD], s: "/obj/item/shard" }, [
    "         ",
    "         ",
    "  x   b  ",
    "         ",
    " s x  p  ",
    "   b     ",
    "         ",
    "  x   s  ",
    "         ",
    "   x     ",
    "         ",
    "         ",
  ], "the wreck's mess");
  d.stripes("A", [
    "         ",
    "         ",
    "         ",
    "         ",
    "         ",
    "         ",
    "         ",
    "         ",
    "         ",
    "   AAA   ",
    "         ",
    "         ",
  ]);
  return [x0 + 5, y0 - 1];
}

/** A marker of bronze, and a standard that has flown here longer than the company has had a name */
function bronzeMarker(g: PlanetGrid, W: World): Pt {
  const [x0, y0] = spot(g, W, W.marker, 13, 13);
  level(g, { x0, y0, x1: x0 + 12, y1: y0 + 12 });
  type Thing = string | { type: string; vars?: Record<string, unknown> };
  const bronze = (...objs: Thing[]) => ({ turf: F("toxic_bronze"), clear: true, objs });
  const dust = (...objs: Thing[]) => ({ turf: V("pale"), clear: true, objs });
  const spear = o("/obj/item/twohanded/spear", { name: "offering spear", desc: "Driven point-down into the bronze, so long ago that the dust has set round it." });
  const cairn = named("/obj/structure/flora/rock/pile", "cairn", "Stones stacked by claws, one for each of the ship's company that did not go home. Somebody counted the cairns once and chalked a number on the largest: 12.");
  // A round dais in three steps, a ring of cairns about it, and the way up to it from the south
  new Draft(g, x0, y0, [
    "....o.,.o....",
    "..o,,,,,,,o..",
    ".,,,__s__,,,.",
    ".,,_______,,.",
    "o,___===___,o",
    ".,__=====__,.",
    ",,s_==tF=_s,,",
    ".,__=====__,.",
    "o,___===___,o",
    ".,,___.___,,.",
    ".,,,__.__,,,.",
    "..o,,...,,o..",
    "....o...o....",
  ], "the bronze marker").lay({
    _: bronze(),
    "=": { turf: "/turf/open/floor/planetary/toxic_bronze", clear: true, objs: ["/obj/effect/turf_decal/tile/yellow", o("/obj/effect/turf_decal/tile/yellow", { dir: NORTH })] },
    ",": dust(),
    o: dust(cairn),
    s: bronze(spear),
    t: { turf: F("toxic_bronze"), clear: true, objs: ["/obj/structure/table/bronze", "/obj/item/clothing/head/helmet/skull", paper("bronze plate (translated)", "<i>Stamped into a plate in Draconic. A scout has pencilled the Common under it.</i><br><br>IN THE REIGN OF THE NINTH EMPRESS, THE SHIP <b>SEES-BEYOND-THE-EDGE</b> CAME TO THIS WORLD AND CLAIMED IT, AND ITS SKY, AND ALL THAT BURNS IN IT, FOR THE EMPIRE.<br><br>WE COULD NOT STAY. THE SKY EATS OUR ARMOUR. BUT IT IS OURS.<br><br>WHOEVER COMES AFTER: THE CLAIM STANDS WHILE THE STANDARD STANDS.")] },
    F: bronze("/obj/structure/claim_flag/lizard"),
  });
  // Time has had the edge of it, and crystal has come up where the bronze gave
  for (let i = 0; i < 10; i++) {
    const [x, y] = [x0 + rand(2, 10), y0 + rand(2, 10)];
    if (g.getTurf(x, y) === F("toxic_bronze") && !g.objsAt(x, y).length && Math.hypot(x - x0 - 6, y - y0 - 6) > 3.2) {
      g.setTurf(x, y, V("pale"));
      if (prob(40)) g.add(x, y, pick([P.SHARDS, CRYSTAL]));
    }
  }
  for (const [dx, dy] of [[0, 0], [12, 0], [0, 12], [12, 12]]) if (free(g, x0 + dx, y0 + dy)) g.add(x0 + dx, y0 + dy, CRYSTAL_TALL);
  return [x0 + 6, y0 - 1];
}

/** The lake's near shore: the sampling jetty, the outfall, and a sign. Where the path to it ends */
function lakeside(g: PlanetGrid, W: World, lakeAt: Pt, heartward: string): Pt | null {
  const s = W.riverEast ? 1 : -1;
  const y = Math.max(SITE.y0 + 6, Math.min(SITE.y1 - 6, lakeAt[1]));
  // Out from the fence until the plasma
  let x = W.riverEast ? SITE.x1 + 3 : SITE.x0 - 3;
  while (g.getTurf(x, y) !== LIQUID && Math.abs(x - lakeAt[0]) > 1) x += s;
  if (g.getTurf(x, y) !== LIQUID) return null;
  const shore = x - s;
  for (let i = -2; i < 7; i++) {
    const X = shore + s * i;
    if (fixed(g.getTurf(X, y))) break;
    g.clearObjs(X, y);
    g.setTurf(X, y, P.PLATING, prob(20) ? { iconState: `platingdmg${rand(1, 3)}` } : undefined);
    if (i >= 0) g.add(X, y, "/obj/structure/lattice/catwalk");
  }
  const end = shore + s * 6;
  g.add(end, y, P.EMPTY_CANISTER);
  g.add(end - s, y, "/obj/item/reagent_containers/glass/beaker/large");
  g.add(end - s, y, "/obj/item/paper", { name: "sample notes", info: `Liquid at ambient. It should have boiled off a million years ago. Something keeps this whole planet at exactly the temperature and pressure where plasma is easiest to pump.<br><br>Wade in and it will take the suit off you and then the skin. The plasmamen in the ${heartward} walk through it like a puddle.` });
  g.add(end - s * 3, y, P.PUMP);
  // The sampling station on the shore, on a shelf cut for it
  for (let dy = -3; dy <= 2; dy++) for (let dx = 1; dx <= 6; dx++) if (isRock(g.getTurf(shore - s * dx, y + dy)) && !fixed(g.getTurf(shore - s * dx, y + dy))) g.setTurf(shore - s * dx, y + dy, V("scree"));
  const put = (dx: number, dy: number, ...objs: (string | { type: string; vars?: Record<string, unknown> })[]) => {
    const [X, Y] = [shore - s * dx, y + dy];
    const t = g.getTurf(X, Y);
    if (!t?.startsWith("/turf/open") || t === LIQUID || !wild(g, X, Y)) return;
    g.clearObjs(X, Y);
    for (const ob of objs) typeof ob === "string" ? g.add(X, Y, ob) : g.add(X, Y, ob.type, ob.vars);
  };
  put(2, 1, o("/obj/structure/sign/warning", { name: "DO NOT WADE", desc: "Liquid plasma. It is not water, and it is not warm." }));
  put(3, -1, "/obj/structure/table", "/obj/item/reagent_containers/glass/beaker/large", "/obj/item/reagent_containers/syringe", "/obj/item/analyzer");
  put(4, -1, "/obj/structure/table", "/obj/item/clipboard", "/obj/item/pen");
  put(4, -2, o("/obj/structure/chair/stool", {}), BONES, "/obj/item/clothing/suit/hazardvest");
  put(2, -2, named("/obj/structure/closet/crate/science", "sample crate"), "/obj/item/reagent_containers/glass/beaker/large", "/obj/item/reagent_containers/glass/beaker/large", "/obj/item/tank/internals/plasma/full");
  put(5, 1, P.FLOODLIGHT_DEAD);
  put(1, 2, "/obj/vehicle/ridden/lavaboat", "/obj/item/oar");
  // The refinery's outfall: a waste line from the fence to the shore, and what set where it ran out
  const oy = y + (y + 7 <= SITE.y1 ? 6 : -6);
  let ox = W.riverEast ? SITE.x1 + 1 : SITE.x0 - 1;
  const line = new Pipeline();
  const start = ox;
  while (g.getTurf(ox + s, oy) !== LIQUID && g.getTurf(ox + s, oy) !== V("shore") && Math.abs(ox - start) < 14) ox += s;
  if (ox !== start) {
    line.run([start, oy], [ox, oy]);
    line.place(g, (X, Y) => {
      if (fixed(g.getTurf(X, Y)) || !wild(g, X, Y)) return false;
      if (isRock(g.getTurf(X, Y))) g.setTurf(X, Y, V("scree"));
      g.clearObjs(X, Y);
      return true;
    });
    if (g.getTurf(ox + s, oy)?.startsWith("/turf/open")) {
      g.clearObjs(ox + s, oy);
      g.add(ox + s, oy, P.OUTFALL, s < 0 ? { dir: WEST } : undefined);
      for (const [dx, dy] of [[2, 0], [2, 1], [3, 0], [2, -1], [3, 1]]) if (isGround(g.getTurf(ox + s * dx, oy + dy))) g.setTurf(ox + s * dx, oy + dy, V("slag"));
    }
  }
  return [shore - s * 3, y];
}

/** Vents where the crust is thin: beside the river, and wherever else the dice say */
function geyserFields(g: PlanetGrid, W: World, river: number[]) {
  const s = W.riverEast ? -1 : 1;
  const fields: Pt[] = [];
  for (const y of shuffle([rand(49, 53), rand(96, 100), rand(20, 40), rand(105, 125)]).slice(0, 2)) fields.push([river[y] + s * rand(7, 10), y]);
  fields.push([W.mine < 0 ? rand(12, 36) : rand(104, 128), pick([rand(47, 50), rand(97, 99)])]);
  fields.forEach(([cx, cy], n) => {
    const vents: Pt[] = [];
    for (let y = cy - 5; y <= cy + 5; y++) {
      for (let x = cx - 6; x <= cx + 6; x++) {
        const t = g.getTurf(x, y);
        if (!isGround(t) || t === V("floor") || t === V("bench") || W.taken.some((r) => within(r, x, y, 1)) || within(W.mineMid, x, y)) continue;
        const d = ((x - cx) / 6) ** 2 + ((y - cy) / 4.5) ** 2 + (fbm(x, y, 3, W.seed + 130 + n) - 0.5) * 0.7;
        if (d > 1 || !wild(g, x, y)) continue;
        g.clearObjs(x, y);
        g.setTurf(x, y, d < 0.45 ? V("slag") : V("shore"));
        if (d < 0.6 && (x + y * 3) % 4 === 0) vents.push([x, y]);
        else if (prob(8)) g.add(x, y, pick([P.SHARDS, CRYSTAL]));
      }
    }
    for (const [x, y] of shuffle(vents).slice(0, rand(3, 5))) g.add(x, y, "/obj/structure/geyser/random");
    if (n === 0 && free(g, cx + 2, cy + 1)) {
      g.add(cx + 2, cy + 1, "/obj/structure/closet/crate/science", { name: "survey crate" });
      g.add(cx + 2, cy + 1, "/obj/item/analyzer");
      g.add(cx + 2, cy + 1, "/obj/item/paper", { name: "vent survey", info: "<b>VENT FIELD B</b><br><br>They do not vent what is under them. I have had the probe down four of them and there is nothing under them but more rock.<br><br>They vent on a count. Forty-one seconds, then nineteen, then forty-one. All of them. Field A is on the same count and it is six miles off.<br><br>It is not geology. It is a pulse." });
    }
  });
}

// ================= the small things =================
/** What people left where they stopped: a different handful every round */
function discoveries(g: PlanetGrid, W: World, heartward: string) {
  type Thing = string | { type: string; vars?: Record<string, unknown> };
  /** Each is a few tiles of things round a middle: [across, up, what] */
  const finds: [number, number, Thing[]][][] = [
    // A survey station nobody collected
    [[0, 0, [P.CORE_RACK]], [1, 0, [named("/obj/structure/closet/crate/science", "survey crate"), "/obj/item/t_scanner/adv_mining_scanner", "/obj/item/stack/rods"]], [0, 1, ["/obj/item/claim_flag/nanotrasen"]], [-1, 0, [P.DERRICK]]],
    // A hauler that ran out of road
    [[0, 0, ["/obj/vehicle/ridden/atv", OIL]], [-1, 0, ["/obj/structure/closet/crate/miningcar", o("/obj/item/stack/ore/plasma", { amount: 20 })]], [1, -1, [BONES, "/obj/item/clothing/head/hardhat/orange"]]],
    // A keeper who stopped walking
    [[0, 0, [P.KEEPER_STATUE]], [0, -1, [P.SHARDS]], [1, 0, ["/obj/item/twohanded/spear"]]],
    [[0, 0, [P.KEEPER_STATUE]], [-1, 1, [CRYSTAL]], [1, 1, [CRYSTAL]]],
    // A work light, left where the job stopped
    [[0, 0, [P.FLOODLIGHT]], [1, 0, [P.CABLE_DRUM]], [-1, 0, [P.BARREL]], [0, -1, ["/obj/item/storage/toolbox/mechanical", DIRT]]],
    // An air drop that missed
    [[0, 0, [named("/obj/structure/closet/crate/internals", "air drop"), "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/breath", "/obj/item/storage/firstaid/regular"]], [1, 1, ["/obj/item/flashlight/flare"]]],
    // A scout's cairn, older than the works
    [[0, 0, [named("/obj/structure/flora/rock/pile", "scout's cairn", "Stones stacked by claws, with a spearhead laid on top pointing at the sky.")]], [0, -1, [o("/obj/item/twohanded/spear", { name: "offering spear" })]]],
    // Somebody who nearly made the pad
    [[0, 0, [DEAD, "/obj/item/clothing/suit/space/orange", "/obj/item/tank/internals/oxygen"]], [1, 0, [paper("torn page", `...so I am going the long way round, away from the ${heartward}. They only ever walk one way. Toward it, and then back to the works when it sends them.<br><br>If I keep it behind me I can`)]]],
    // A tipped car
    [[0, 0, ["/obj/structure/closet/crate/miningcar", o("/obj/item/stack/ore/plasma", { amount: 35 })]], [1, 0, [o("/obj/item/stack/ore/plasma", { amount: 8 })]], [0, 1, [P.SHARDS]]],
    // A lone derrick over a dry hole
    [[0, 0, [P.DERRICK]], [1, 0, [P.BARRELS]], [-1, -1, [o("/obj/structure/sign/warning", { name: "TEST BORE 14", desc: "DRY. Under that, smaller: not dry. Sealed. Don't ask." })]]],
    // A stele the dust has half taken
    [[0, 0, [P.HALL_STELE]], [1, 0, [CRYSTAL_CLUSTER]], [-1, 0, [P.SHARDS]]],
    // A dead wellhead out on its own
    [[0, 0, [P.WELLHEAD_DEAD]], [1, -1, [P.VALVE]], [-1, 0, [CRYSTAL]]],
  ];
  const ok = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!free(g, x + dx, y + dy)) return false;
    return !W.taken.some((r) => within(r, x, y, 3)) && !within(W.mineMid, x, y);
  };
  for (const find of shuffle(finds).slice(0, 9)) {
    for (let tries = 0; tries < 200; tries++) {
      const [x, y] = [rand(8, SIZE - 8), rand(8, SIZE - 8)];
      if (!ok(x, y)) continue;
      for (const [dx, dy, objs] of find) for (const ob of objs) typeof ob === "string" ? g.add(x + dx, y + dy, ob) : g.add(x + dx, y + dy, ob.type, ob.vars);
      W.taken.push({ x0: x - 6, y0: y - 6, x1: x + 6, y1: y + 6 });
      break;
    }
  }
  // Bones in the dust, all over
  for (let i = 0, tries = 0; i < 10 && tries < 400; tries++) {
    const [x, y] = [rand(8, SIZE - 8), rand(8, SIZE - 8)];
    if (!free(g, x, y) || within(PADR, x, y, 3)) continue;
    g.add(x, y, BONES);
    if (prob(40)) g.add(x, y, pick(["/obj/item/pickaxe", "/obj/item/clothing/head/hardhat/orange", "/obj/item/flashlight/lantern"]));
    i++;
  }
}

/** The ones who walked out of the works and are still walking */
function lostShift(g: PlanetGrid, W: World) {
  for (let i = 0, tries = 0; i < 4 && tries < 400; tries++) {
    const [x, y] = [rand(10, SIZE - 10), rand(52, SIZE - 10)];
    if (!free(g, x, y) || within(SITE, x, y, 2) || W.taken.slice(3).some((r) => within(r, x, y))) continue;
    g.add(x, y, MINER);
    i++;
  }
}
