// Verdance (a departure, docs/2026-12-20-space.md): a temperate world, and on it Tillerman's Rest, a Nanotrasen
// farming colony of four with a mayor. The land has a shape: a ridge across the north with one pass through it and a
// gorge where the river comes down, old forest beyond the river and the ridge, and open meadow in the middle where
// the colony cleared it. The river turns the colony's mill, goes under its bridge and over a ford, and ends in a
// lake with a jetty. The village stands round a green (planet_verdance_village.ts), its fields and stock to the
// east, and south of it the landing field: mown grass with chalk lines, because nobody was going to pour concrete.
// Out in the woods, dealt out differently every round (planet_verdance_sites.ts): the lander the first survey came
// down in, the bears' cave, the woodcutters' camp, a still pool, the graves in the meadow, and the ring of stones
// nobody on the colony's rolls put there.
import { NORTH, EAST, WEST } from "@vmstation/shared";
import { PlanetGrid, fbm } from "./planet_builder";
import { ROCK, PAD, PAD_X, PAD_Y, PLANET_SIZE, named, o } from "./planet_parts";
import { at } from "./drafting";
import { Land, OUT, GRASS, DIRT, BOARDS, WATER, SHALLOWS, COBBLE, PATH, MOWN, FOREST, MEADOW, GRAVEL, CHALK, CHALK_CORNER, CHALK_CROSS, RAIL, BEACON, WINDSOCK, LAMP, BENCH, HAY, CART, FINGERPOST, LILIES, STEPPING, MUSHROOMS, isWild, isWater } from "./planet_verdance_parts";
import { village } from "./planet_verdance_village";
import { sites } from "./planet_verdance_sites";
import { rand, pick } from "../util";
import { verdanceMarks } from "./planet_verdance_marks";

const EDGE = "/turf/closed/indestructible/rock";
const STONE = ROCK("terran");
/** Where the road goes through the ridge */
const PASS_X = 74;

export function buildVerdance(g: PlanetGrid, seed: number) {
  const land = new Land(g, seed);
  const ridge = terrain(land);
  water(land);
  roads(land, ridge);
  landingField(land);
  village(land);
  sites(land, ridge);
  growth(land);
  wildlife(land);
  verdanceMarks(g);
}

// ---- the lie of the land ----
/** How wooded a tile is: the middle, where the colony is, was cleared; west of the river and north of the ridge
 *  never were */
function woods(x: number, y: number, seed: number) {
  const n = fbm(x, y, 26, seed + 7) * 0.65 + fbm(x, y, 8, seed + 8) * 0.35;
  const heart = Math.max(0, 1 - Math.hypot((x - 76) / 44, (y - 62) / 40));
  let bias = -heart * 0.55;
  if (x < 30) bias += 0.1;
  if (y > 112) bias += 0.12;
  if (x > 104 && y < 52) bias += 0.14;
  return n + bias;
}

export type Ridge = (x: number) => number;
/** Ground everywhere, the mountains at the edge, and the ridge. Gives back where the ridge's crest is */
function terrain(land: Land): Ridge {
  const { g, seed } = land;
  const phase = seed % 23;
  const crest: Ridge = (x) => 108 + 3.2 * Math.sin((x + phase) / 13) + (fbm(x, 3, 18, seed + 3) - 0.5) * 7;
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      g.setArea(x, y, OUT);
      const d = Math.min(x - 1, y - 1, g.w - x, g.h - y);
      if (d < 3) {
        g.setTurf(x, y, EDGE);
        continue;
      }
      const w = woods(x, y, seed);
      const odd = fbm(x, y, 2.5, seed + 11) > 0.6;
      if (w > 0.5) g.setTurf(x, y, FOREST, odd ? { iconState: "forest2" } : undefined);
      else if (w > 0.41) g.setTurf(x, y, GRASS);
      else g.setTurf(x, y, MEADOW, odd ? { iconState: "meadow2" } : undefined);
      // Mountains at the world's edge
      if (d < 11 && fbm(x, y, 9, seed + 50) > 0.36 + (d / 11) * 0.32) g.setTurf(x, y, STONE);
      // The ridge, with the pass left open
      const half = 2.4 + fbm(x, 60, 10, seed + 4) * 2.8 + (fbm(x, y, 4, seed + 5) - 0.5) * 2;
      const off = Math.abs(y - crest(x));
      const inPass = Math.abs(x - PASS_X - (y - 108) * 0.25) < 2.2;
      if (off < half) {
        if (inPass) g.setTurf(x, y, GRAVEL);
        else g.setTurf(x, y, STONE);
      } else if (off < half + 2.5 && fbm(x, y, 3, seed + 6) > 0.66 && !inPass) {
        // Boulders and scree at its feet
        g.setTurf(x, y, fbm(x, y, 2, seed + 9) > 0.5 ? STONE : GRAVEL);
      } else if (w > 0.56 && fbm(x, y, 11, seed + 90) > 0.77) {
        // Tors in the deep woods
        g.setTurf(x, y, STONE);
      }
    }
  }
  return crest;
}

/** A smooth line through points */
function spline(pts: [number, number][], per = 10): [number, number][] {
  const out: [number, number][] = [];
  const P = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    for (let s = 0; s < per; s++) {
      const t = s / per;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** The river from the north edge down to the lake, its mill pond and race, and the lake */
function water(land: Land) {
  const { g, seed } = land;
  const j = () => rand(-2, 2);
  const [j1, j2, j3, j4] = [j(), j(), j(), j()];
  const course = spline([[30 + j1, 139], [31 + j1, 127], [33 + j2, 117], [34, 108], [35 + j3, 99], [37, 90], [38, 84], [38, 79], [38, 75], [39, 70], [38, 63], [36, 56], [33 + j4, 48], [29 + j4, 40], [26, 33], [25, 28]], 14);
  const dist = new Float32Array((PLANET_SIZE + 2) * (PLANET_SIZE + 2)).fill(99);
  const at: number[] = [];
  for (const [fx, fy] of course) {
    at[Math.round(fy)] = fx;
    for (let y = Math.floor(fy) - 5; y <= Math.ceil(fy) + 5; y++) {
      for (let x = Math.floor(fx) - 5; x <= Math.ceil(fx) + 5; x++) {
        if (!g.inside(x, y)) continue;
        const k = y * (PLANET_SIZE + 2) + x;
        dist[k] = Math.min(dist[k], Math.hypot(x - fx, y - fy));
      }
    }
  }
  const lake = (x: number, y: number) => ((x - 24) / 12.5) ** 2 + ((y - 21.5) / 8.5) ** 2 + (fbm(x, y, 6, seed + 21) - 0.5) * 0.45;
  const pond = (x: number, y: number) => ((x - 36.5) / 6.4) ** 2 + ((y - 80.5) / 4.6) ** 2 + (fbm(x, y, 4, seed + 22) - 0.5) * 0.3;
  for (let y = 4; y <= g.h - 3; y++) {
    for (let x = 4; x <= g.w - 3; x++) {
      const d = dist[y * (PLANET_SIZE + 2) + x];
      const wide = 0.75 + fbm(3, y, 7, seed + 23) * 0.6;
      const L = Math.min(lake(x, y), pond(x, y));
      const rough = fbm(x, y, 2.2, seed + 24);
      if (d < wide || L < 0.62) g.setTurf(x, y, WATER);
      else if (d < wide + 0.95 || L < 1) g.setTurf(x, y, rough > 0.34 ? SHALLOWS : WATER);
      else if (d < wide + 1.9 || L < 1.3) g.setTurf(x, y, rough > 0.5 ? GRAVEL : GRASS);
      else continue;
      land.keep(x, y, 1);
    }
  }
  // Rapids where it comes down through the ridge
  for (let y = 100; y <= 118; y++) {
    const rx = Math.round(at[y] ?? 34);
    let walled = false;
    for (let x = rx - 6; x <= rx + 6; x++) if (g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) walled = true;
    if (!walled) continue;
    for (let x = rx - 3; x <= rx + 3; x++) {
      if (!isWater(g.getTurf(x, y)!)) continue;
      g.setTurf(x, y, SHALLOWS, { name: "rapids", desc: "White water over black rock. It is louder than it looks." });
      if ((x * 3 + y * 5) % 4 === 0) g.add(x, y, "/obj/structure/flora/rock/pile", { name: "river rock", density: false });
      land.keep(x, y);
    }
  }
  // The mill race: cut from the pond past the mill's wheel and back into the river below the weir
  for (let y = 73; y <= 78; y++) {
    g.setTurf(41, y, WATER);
    land.keep(41, y, 2, 1);
  }
  g.setTurf(40, 73, WATER);
  // The weir that holds the pond up
  for (let x = 34; x <= 41; x++) if (isWater(g.getTurf(x, 75)!) && x !== 41) {
    g.setTurf(x, 75, SHALLOWS);
    g.add(x, 75, "/obj/structure/flora/rock/pile", { name: "weir", desc: "River stones piled across the stream to hold the mill pond up. The water goes over the top in a sheet.", density: false });
    land.keep(x, 75);
  }
  // The lake drains west, under the mountain
  for (let x = 4; x <= 14; x++) {
    const y = 19 + Math.round((fbm(x, 0, 5, seed + 25) - 0.5) * 3);
    g.setTurf(x, y, x < 6 ? SHALLOWS : WATER);
    if (!isWater(g.getTurf(x, y + 1)!)) g.setTurf(x, y + 1, GRAVEL);
    if (!isWater(g.getTurf(x, y - 1)!)) g.setTurf(x, y - 1, GRAVEL);
  }
}

// ---- the ways ----
function roads(land: Land, ridge: Ridge) {
  const { g } = land;
  const plank = (x: number, y: number) => {
    g.setTurf(x, y, BOARDS, { name: "bridge planking", desc: "Oak planks on oak piles. They drum under a cart." });
    land.keep(x, y, 2, 1);
  };
  const stones = (x: number, y: number) => {
    g.setTurf(x, y, SHALLOWS);
    g.add(x, y, STEPPING);
    land.keep(x, y);
  };
  // The street from the landing field up to the green, and round it
  land.road([[69, 48], [69, 64]], COBBLE, { width: 2, alt: "cobble2" });
  for (let y = 62; y <= 82; y++) {
    for (let x = 58; x <= 82; x++) {
      const d = Math.hypot((x - 70) / 9.4, (y - 72) / 7.2);
      if (d < 1 && d >= 0.74) {
        g.setTurf(x, y, COBBLE, fbm(x, y, 2, land.seed + 61) > 0.62 ? { iconState: "cobble2" } : undefined);
        land.keep(x, y, 2, 1);
      } else if (d < 0.74) {
        g.setTurf(x, y, GRASS);
        land.keep(x, y, 1);
      }
    }
  }
  // West to the mill and over the bridge; east to the farm; north to the pass
  land.road([[61, 70], [42, 70]], COBBLE, { width: 2, alt: "cobble2" });
  land.road([[42, 70], [30, 70]], PATH, { width: 2, over: plank, alt: "path2" });
  for (let x = 30; x <= 46; x++) {
    if (g.getTurf(x, 70) !== BOARDS) continue;
    for (const y of [69, 72]) if (isWater(g.getTurf(x, y)!)) {
      g.add(x, y, RAIL, { iconState: "rail_ew", name: "bridge rail", desc: "A rail to lean on and watch the water go under." });
      land.keep(x, y);
    }
  }
  land.road([[79, 72], [99, 72]], COBBLE, { width: 2, alt: "cobble2" });
  land.road([[99, 72], [118, 72]], PATH, { wobble: 1, alt: "path2" });
  land.road([[70, 79], [70, 96]], COBBLE, { width: 2, alt: "cobble2" });
  land.road([[70, 96], [72, 102], [PASS_X, Math.round(ridge(PASS_X)) - 3], [PASS_X + 1, Math.round(ridge(PASS_X)) + 5], [76, 118]], PATH, { width: 2, wobble: 1.2, alt: "path2" });
  // Footpaths: over the bridge into the west woods, down to the ford, and along the river to the lake
  land.road([[30, 70], [22, 70], [14, 70]], PATH, { wobble: 1, alt: "path2" });
  land.road([[50, 56], [44, 55], [27, 55]], PATH, { wobble: 1.5, over: stones, alt: "path2" });
  land.road([[45, 49], [41, 40], [39, 30], [38, 24]], PATH, { wobble: 2, alt: "path2" });
  // What stands along them
  const top = Math.round(ridge(PASS_X));
  land.put(PASS_X - 3, top - 5, named(FINGERPOST, "fingerpost", "At the foot of the pass. One board points up it: THE PASS. BEYOND: OLD WOODS. Somebody has added underneath, with a knife: the stones are not ours. leave them be."));
  land.put(PASS_X + 4, top + 6, named("/obj/structure/flora/rock/pile/largejungle", "pass cairn", "Everyone who comes over the pass puts a stone on it. Nobody remembers who said to."));
  land.put(PASS_X + 5, top + 5, BENCH);
  land.put(43, 72, LAMP);
  land.put(31, 72, LAMP);
  land.put(34, 68, BENCH, at("/obj/item/reagent_containers/glass/bucket/wooden", 8, 0));
  land.put(43, 57, named(FINGERPOST, "fingerpost", "By the ford. A board: FORD. NOT IN SPATE. And a notch cut in the post at knee height, with HERE burned beside it."));
  land.put(42, 35, BENCH);
  land.put(43, 35, named("/obj/structure/flora/tree/jungle/small", "lakeside birch", "Somebody put the bench where the tree would shade it by afternoon."));
  // A hedge along the south side of the field, with a stile, and the hay meadow east of it
  land.fence([[44, 8], [96, 8]], { hedge: true, gates: [[70, 8]], skip: (x, y) => !isWild(g.getTurf(x, y)!) });
  for (const [x, y] of [[99, 30], [101, 30], [103, 30], [99, 27], [101, 27], [100, 24], [102, 24]]) {
    if (isWild(g.getTurf(x, y)!)) land.put(x, y, HAY);
  }
  land.put(104, 27, CART, at("/obj/item/scythe", 0, 4));
  land.put(98, 25, at("/obj/item/reagent_containers/food/drinks/flask", 0, 0), at("/obj/item/clothing/head/rice_hat", 8, -6));
}

// ---- the landing field ----
/** Mown grass in stripes, chalked: the edge of the field, a box and a cross where a ship should put its middle.
 *  Nothing stands on the field itself. Beacons, the wind sock and the shed are outside it */
function landingField(land: Land) {
  const { g } = land;
  const x0 = PAD_X - PAD.dwidth;
  const x1 = x0 + PAD.width - 1;
  const y0 = PAD_Y;
  const y1 = PAD_Y + PAD.height - 1;
  for (let y = y0 - 2; y <= y1 + 2; y++) {
    for (let x = x0 - 2; x <= x1 + 2; x++) {
      const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
      // The mower didn't keep to a ruler at the edges
      if (!inside && fbm(x, y, 3, land.seed + 70) > 0.58) {
        if (!isWild(g.getTurf(x, y)!)) g.setTurf(x, y, GRASS);
        g.clearObjs(x, y);
        land.keep(x, y, 2);
        continue;
      }
      g.clearObjs(x, y);
      g.setTurf(x, y, MOWN, Math.floor((x - x0 + 30) / 3) % 2 ? { iconState: "mown_b" } : undefined);
      g.setArea(x, y, OUT);
      land.keep(x, y, 2, 2);
    }
  }
  land.keepBox(x0 - 2, y0 - 2, PAD.width + 4, PAD.height + 4, 3);
  g.add(PAD_X, PAD_Y + PAD.dheight, "/obj/docking_port/stationary", { id: "verdance_pad", name: "Tillerman's Rest landing pad", dir: NORTH, ...PAD });
  // The chalk: round the edge
  const box = (ax: number, ay: number, bx: number, by: number, dashed = false) => {
    for (let x = ax; x <= bx; x++) {
      if (dashed && (x - ax) % 3 === 2) continue;
      if (x > ax && x < bx) {
        g.add(x, ay, CHALK);
        g.add(x, by, CHALK, { dir: NORTH });
      }
    }
    for (let y = ay; y <= by; y++) {
      if (dashed && (y - ay) % 3 === 2) continue;
      if (y > ay && y < by) {
        g.add(ax, y, CHALK, { dir: WEST });
        g.add(bx, y, CHALK, { dir: EAST });
      }
    }
    g.add(ax, ay, CHALK_CORNER);
    g.add(bx, by, CHALK_CORNER, { dir: NORTH });
    g.add(bx, ay, CHALK_CORNER, { dir: EAST });
    g.add(ax, by, CHALK_CORNER, { dir: WEST });
  };
  box(x0, y0, x1, y1);
  // A box for the ship's middle, and a cross in it; a line of crosses up the middle for the approach
  box(PAD_X - 8, PAD_Y + PAD.dheight - 6, PAD_X + 8, PAD_Y + PAD.dheight + 6, true);
  for (let y = y0 + 2; y <= y1 - 2; y += 4) g.add(PAD_X, y, CHALK_CROSS);
  for (let x = x0 + 4; x <= x1 - 4; x += 4) if (x !== PAD_X) g.add(x, PAD_Y + PAD.dheight, CHALK_CROSS);
  // Beacons at the corners and halfway along, outside the field
  for (const [x, y] of [[x0 - 1, y0 - 1], [x1 + 1, y0 - 1], [x0 - 1, y1 + 1], [x1 + 1, y1 + 1], [x0 - 1, PAD_Y + PAD.dheight], [x1 + 1, PAD_Y + PAD.dheight], [PAD_X - 12, y0 - 1], [PAD_X + 12, y0 - 1], [PAD_X - 12, y1 + 1], [PAD_X + 12, y1 + 1]]) g.add(x, y, BEACON);
  land.put(x0 - 2, y1 + 2, WINDSOCK);
  land.put(PAD_X + 2, y1 + 3, o("/obj/structure/sign/nanotrasen", { name: "TILLERMAN'S REST", desc: "NANOTRASEN AGRICULTURAL COLONY VERDANCE-1. Pop. 4. Visitors report to the mayor. Please shut the paddock gate." }));
}

// ---- what grows ----
const TREES = ["/obj/structure/flora/tree/jungle", "/obj/structure/flora/tree/jungle/small", "/obj/structure/flora/tree/jungle/small"];
const UNDERGROWTH = ["/obj/structure/flora/ausbushes/fernybush", "/obj/structure/flora/ausbushes/fernybush", "/obj/structure/flora/junglebush", "/obj/structure/flora/junglebush/b", "/obj/structure/flora/junglebush/c", "/obj/structure/flora/ausbushes/leafybush", "/obj/structure/flora/grass/jungle", "/obj/structure/flora/grass/jungle/b", "/obj/structure/flora/ausbushes/palebush"];
const BUSHES = ["/obj/structure/flora/ausbushes/grassybush", "/obj/structure/flora/ausbushes/genericbush", "/obj/structure/flora/ausbushes/sunnybush", "/obj/structure/flora/ausbushes/pointybush", "/obj/structure/flora/ausbushes/stalkybush"];
const FLOWERS = ["/obj/structure/flora/ausbushes/ppflowers", "/obj/structure/flora/ausbushes/ywflowers", "/obj/structure/flora/ausbushes/brflowers", "/obj/structure/flora/ausbushes/lavendergrass"];
const GRASSES = ["/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/fullgrass", "/obj/structure/flora/ausbushes/sparsegrass"];

/** Trees thick in the forest and thin at its edge, undergrowth under them, flowers in the meadow in drifts, reeds
 *  and lilies at the water */
function growth(land: Land) {
  const { g, seed } = land;
  for (let y = 4; y <= g.h - 3; y++) {
    for (let x = 4; x <= g.w - 3; x++) {
      const t = g.getTurf(x, y)!;
      const kept = land.kept(x, y);
      if (kept === 2 || g.objsAt(x, y).length) continue;
      const r = Math.random();
      if (t === SHALLOWS) {
        if (r < 0.05 && !kept) g.add(x, y, LILIES);
        else if (r < 0.16) g.add(x, y, "/obj/structure/flora/ausbushes/reedbush");
        continue;
      }
      if (t === GRAVEL || t === DIRT) {
        if (r < 0.1) g.add(x, y, pick(["/obj/structure/flora/ausbushes/reedbush", "/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/rock/pile"]));
        continue;
      }
      if (!isWild(t)) continue;
      const drift = fbm(x, y, 5, seed + 40);
      if (t === FOREST) {
        const deep = woods(x, y, seed);
        if (!kept && r < 0.07 + Math.min(0.07, (deep - 0.5) * 0.5)) g.add(x, y, pick(TREES));
        else if (r < 0.26) g.add(x, y, pick(UNDERGROWTH));
        else if (r < 0.275) g.add(x, y, MUSHROOMS);
        else if (r < 0.285) g.add(x, y, pick(["/obj/structure/flora/rock/jungle", "/obj/structure/flora/rock/pile/largejungle", "/obj/structure/flora/stump"]));
      } else if (t === GRASS) {
        if (!kept && r < 0.022) g.add(x, y, pick(TREES));
        else if (r < 0.07) g.add(x, y, pick(BUSHES));
        else if (r < 0.12) g.add(x, y, pick(GRASSES));
        else if (r < 0.14) g.add(x, y, pick(FLOWERS));
      } else {
        if (!kept && r < 0.004) g.add(x, y, "/obj/structure/flora/tree/jungle/small");
        else if (r < (drift > 0.56 ? 0.3 : 0.04)) g.add(x, y, drift > 0.66 ? FLOWERS[0] : drift > 0.6 ? FLOWERS[1] : pick(FLOWERS));
        else if (r < 0.2) g.add(x, y, pick(GRASSES));
        else if (r < 0.215) g.add(x, y, pick(BUSHES));
      }
    }
  }
}

function wildlife(land: Land) {
  const { g } = land;
  const onPad = (x: number, y: number) => x >= PAD_X - PAD.dwidth - 1 && x <= PAD_X + PAD.dwidth && y >= PAD_Y - 1 && y <= PAD_Y + PAD.height;
  const loose = (n: number, where: (t: string) => boolean, what: () => string | { type: string; vars?: Record<string, unknown> }) => {
    for (let i = 0; i < n; i++) {
      for (let tries = 0; tries < 80; tries++) {
        const x = rand(6, PLANET_SIZE - 6);
        const y = rand(6, PLANET_SIZE - 6);
        if (onPad(x, y) || !where(g.getTurf(x, y)!) || g.objsAt(x, y).some((a) => !a.type.startsWith("/obj/structure/flora/ausbushes") && !a.type.startsWith("/obj/structure/flora/grass"))) continue;
        const w = what();
        typeof w === "string" ? g.add(x, y, w) : g.add(x, y, w.type, w.vars);
        break;
      }
    }
  };
  loose(16, (t) => t === MEADOW, () => "/mob/living/simple_animal/butterfly");
  loose(5, (t) => t === FOREST, () => named("/mob/living/simple_animal/pet/fox", "fox", "Red, quick, and watching you from further off than you'd think."));
  loose(8, (t) => t === FOREST || t === GRASS, () => "/mob/living/simple_animal/mouse");
  loose(7, (t) => t === SHALLOWS || t === GRAVEL, () => "/mob/living/simple_animal/hostile/retaliate/frog");
  loose(5, (t) => t === GRAVEL || t === SHALLOWS, () => "/mob/living/simple_animal/crab");
}
