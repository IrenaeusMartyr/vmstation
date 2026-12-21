// Carrow (a departure, docs/2026-12-21-frontier.md): a dead world with no air on it, and the one city the Builders
// left. The Great Lamp in the middle of it gives the Lantern Reach its name.
//
// The land. Grey regolith under a black sky, darker in the lowlands and pale where something has struck it, with
// craters of every size and old hills round the edge. The Lantern is low in the west and there is no air to soften
// it, so whatever stands up throws a hard slant of ink.
//
// The city. A processional avenue runs north from the landing ground between broken colossi, to a round court with
// nine worlds let into its floor and the Lamp in the middle. The colossus at each corner of the court bears one of the
// four signs, and has a stone with that sign at its feet: trodden in the order of a keeper's day (the archive says
// which), they open the keepers' store. North of the court is the Gate, which opens nowhere. The six places of the
// city (planet_carrow_sites.ts) stand on two streets either side, dealt to different quarters every round, and so are
// the four squares along the avenue, the camp and the quarry (planet_carrow_wilds.ts).
//
// Who minds it (planet_carrow_life.ts). Tenders, which clean; and wardens, which stand on floors of dark glass with a
// green square in every slab and leave alone anybody who keeps off them. Two stand at the head of the avenue, where
// nobody can miss the lesson. No way to anywhere crosses a ward.
import { NORTH } from "@vmstation/shared";
import { PlanetGrid, fbm } from "./planet_builder";
import { ROCK, PAD, PAD_X, PAD_Y, PLANET_SIZE, edges, scatter, type PlanetDef } from "./planet_parts";
import * as P from "./planet_carrow_parts";
import { Site, Strips, SITE_H, fixed, floor, isDust, oldColumn, put, shadows, stand, street, within, worn, type Pt, type Rect } from "./planet_carrow_draw";
import { dealPlaces, keepersStore } from "./planet_carrow_sites";
import { camp, quarry } from "./planet_carrow_wilds";
import { carrowMarks } from "./planet_carrow_marks";
import { TENDER, WARDEN } from "./planet_carrow_life";
import { pick, prob, rand, shuffle } from "../util";

const SIZE = PLANET_SIZE;
const CX = PAD_X;
/** The Lamp, and so the middle of the city */
const LAMP: Pt = [CX, 92];
const PADR: Rect = { x0: PAD_X - PAD.dwidth, y0: PAD_Y, x1: PAD_X - PAD.dwidth + PAD.width - 1, y1: PAD_Y + PAD.height - 1 };
/** The row the city wall stands on */
const WALL_Y = 51;
/** The bottom left corners of the six quarters: three down the west, three down the east */
const QUARTERS: [number, number, boolean][] = [[8, 54, false], [8, 81, false], [8, 109, false], [99, 54, true], [99, 81, true], [99, 109, true]];
const mirror = (x: number) => SIZE + 1 - x;

function buildCarrow(g: PlanetGrid, seed: number) {
  land(g, seed);
  const west = prob(50);
  const wild: Pt = [23, 26];
  const [campAt, quarryAt]: Pt[] = west ? [wild, [mirror(24), 25]] : [[mirror(wild[0]), wild[1]], [24, 25]];
  craters(g, seed, [campAt, quarryAt]);
  streets(g, seed);
  cityWall(g, seed);
  court(g);
  avenue(g, seed);
  gateCourt(g, seed);
  dealPlaces().forEach(([, build], i) => {
    const [x0, y0, flip] = QUARTERS[i];
    // The ground each stands on: old paving, gone under at the edges
    for (let y = y0 - 1; y <= y0 + SITE_H; y++) for (let x = x0 - 1; x <= x0 + 35; x++) if (!fixed(g.getTurf(x, y)) && g.getTurf(x, y)!.startsWith("/turf/closed")) clear(g, x, y);
    build(new Site(g, x0, y0, flip, seed));
  });
  camp(g, seed, campAt, west ? 1 : -1);
  quarry(g, seed, quarryAt, west ? -1 : 1);
  roads(g, seed, campAt, quarryAt);
  pad(g, seed);
  stones(g, seed);
  closePockets(g);
  shadows(g, { x0: PADR.x0, y0: PADR.y0, x1: PADR.x1, y1: PADR.y1 });
  carrowMarks(g);
}

function clear(g: PlanetGrid, x: number, y: number) {
  if (fixed(g.getTurf(x, y))) return;
  g.clearObjs(x, y);
  g.setTurf(x, y, P.DUST);
  g.setArea(x, y, P.OUT);
}

// ================= the land =================
function land(g: PlanetGrid, seed: number) {
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      const n = fbm(x, y, 22, seed) + (fbm(x, y, 2, seed + 5) - 0.5) * 0.12;
      g.setTurf(x, y, n > 0.6 ? P.MARE : n < 0.36 ? P.PALE : P.DUST);
    }
  }
  edges(g, seed, P.EDGE, ROCK("carrow"), 12);
  // Hills in the wild country, and nowhere else
  for (let y = 4; y < WALL_Y - 2; y++) for (let x = 4; x <= g.w - 3; x++) if (!within(PADR, x, y, 6) && fbm(x, y, 9, seed + 40) > 0.69) g.setTurf(x, y, ROCK("carrow"));
}

/** Struck ground: the big ones first, each with its ring of pale stuff, none on top of another */
function craters(g: PlanetGrid, seed: number, sites: Pt[]) {
  const set: [number, number, number][] = [];
  const open = (x: number, y: number, r: number) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (Math.hypot(dx, dy) <= r && !isDust(g.getTurf(x + dx, y + dy))) return false;
    return true;
  };
  for (const [size, n] of [[224, 3], [160, 5], [96, 12], [64, 24], [32, 46]] as const) {
    const r = size / 64;
    let left: number = n;
    for (let tries = 0; tries < 300 && left > 0; tries++) {
      const x = rand(7, SIZE - 6);
      const y = rand(6, SIZE - 6);
      if (within(PADR, x, y, 1 + Math.ceil(r))) continue;
      // Big ones only out in the country; the city has had small ones
      if (size > 64 && y > WALL_Y - 4 - r) continue;
      if (sites.some(([sx, sy]) => Math.hypot((sx - x) / (18 + r), (sy - y) / (18 + r)) < 1)) continue;
      if (set.some(([a, b, q]) => Math.hypot(a - x, b - y) < (q + r) * 0.8) || !open(x, y, Math.ceil(r))) continue;
      set.push([x, y, r]);
      left--;
      if (size > 64) for (let dy = -r * 2; dy <= r * 2; dy++) for (let dx = -r * 2; dx <= r * 2; dx++) if (Math.hypot(dx, dy) < r * (1.1 + fbm(x + dx, y + dy, 3, seed) * 0.9) && isDust(g.getTurf(x + Math.round(dx), y + Math.round(dy)))) g.setTurf(x + Math.round(dx), y + Math.round(dy), P.PALE);
      put(g, x, y, P.crater(size));
    }
  }
}

/** Boulders and chips where nobody has built */
function stones(g: PlanetGrid, seed: number) {
  scatter(g, isDust, (x, y) => (within(PADR, x, y, 2) || (y < 50 && Math.abs(x - CX) < 9) ? 0 : fbm(x, y, 8, seed + 12) > 0.6 ? 0.05 : 0.012), () => P.BOULDER(rand(0, 4)));
}

/** Hollows in the hills that nothing leads to are hills as well */
function closePockets(g: PlanetGrid) {
  const seen = new Set<number>();
  const queue: Pt[] = [[PAD_X, PAD_Y + PAD.dheight]];
  while (queue.length) {
    const [x, y] = queue.pop()!;
    const k = y * 1000 + x;
    const t = g.getTurf(x, y);
    if (seen.has(k) || !t || !t.startsWith("/turf/open")) continue;
    seen.add(k);
    queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      if (seen.has(y * 1000 + x) || !isDust(g.getTurf(x, y)) || g.getArea(x, y) !== P.OUT) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, ROCK("carrow"));
    }
  }
}

// ================= the city's bones =================
function streets(g: PlanetGrid, seed: number) {
  const pave = (x0: number, y0: number, x1: number, y1: number, keep = 0) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) street(g, seed, x, y, keep);
  };
  for (const x of [46, mirror(49)]) pave(x, WALL_Y, x + 3, 131);
  for (const [, y0] of QUARTERS.slice(0, 3)) for (const [a, b] of [[43, 45], [mirror(45), mirror(43)]]) pave(a, y0 + 6, b, y0 + 16);
  pave(8, 78, mirror(8), 79);
  pave(8, 105, mirror(8), 107);
  pave(50, 64, 91, 66, 0.08);
  pave(50, 91, 91, 93, 0.12);
  pave(50, 108, 91, 112, 0.05);
  // The lit lines, from the Lamp to every door
  const S = new Strips();
  for (const x of [47, mirror(47)]) S.run([x, 54], [x, 120]);
  for (const y of [65, 92, 120]) for (const s of [1, -1]) S.run(s > 0 ? [43, y] : [mirror(43), y], s > 0 ? [47, y] : [mirror(47), y]);
  S.run([47, 92], [57, 92]).run([mirror(47), 92], [mirror(57), 92]).run([47, 65], [mirror(47), 65]).run([47, 110], [mirror(47), 110]);
  S.run([CX, 52], [CX, 78]).run([CX, 106], [CX, 112]);
  S.lay(g, "vein");
  for (const x of [46, 49, mirror(46), mirror(49)]) for (const y of [57, 73, 84, 100, 114, 128]) if (prob(80)) stand(g, x, y, prob(55) ? P.LAMP_LIT : P.LAMP_OUT, "lamp_out");
  put(g, 48, 97, TENDER);
  put(g, mirror(48), 70, TENDER);
}

/** The wall on the landing side: gaps for the avenue and the two streets, and whatever time has made */
function cityWall(g: PlanetGrid, seed: number) {
  const block = (x: number, y: number) => {
    if (fixed(g.getTurf(x, y))) return;
    g.clearObjs(x, y);
    g.setArea(x, y, P.OUT);
    g.setTurf(x, y, P.WALL);
  };
  const gaps: [number, number][] = [[62, 78], [46, 49], [mirror(49), mirror(46)]];
  for (let x = 7; x <= mirror(7); x++) {
    if (gaps.some(([a, b]) => x >= a && x <= b)) continue;
    if (fbm(x, 3, 6, seed + 21) > 0.62) {
      clear(g, x, WALL_Y);
      if (prob(75)) put(g, x, WALL_Y, P.RUBBLE(rand(0, 4)));
      if (prob(35) && g.free(x, WALL_Y - 1, isDust)) put(g, x, WALL_Y - 1, P.RUBBLE(rand(2, 4)));
    } else block(x, WALL_Y);
  }
  // A tower either side of each way in
  for (const [a, b] of gaps) for (const x of [a - 2, b + 1]) for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) block(x + dx, WALL_Y + dy - (a === 62 ? 0 : 1));
}

/** The Lamp Court, whose floor is one picture (make_space_carrow_icons.py), 27 tiles across */
function court(g: PlanetGrid) {
  const [cx, cy] = LAMP;
  for (let j = 0; j < 27; j++) {
    for (let i = 0; i < 27; i++) {
      if (Math.hypot(i - 13, j - 13) > 14.2) continue;
      const [x, y] = [cx - 13 + i, cy + 13 - j];
      g.clearObjs(x, y);
      g.setArea(x, y, P.OUT);
      g.setTurf(x, y, P.COURT, { iconState: `court_${i}_${j}` });
    }
  }
  P.GREAT_LAMP.forEach((t, k) => g.add(cx, cy - 1 + k, t));
  for (let x = cx - 2; x <= cx + 2; x++) for (let y = cy - 1; y <= cy + 1; y++) g.add(x, y, P.FOOT);
  // The four signs, going round as the sun does from the south-east, and the one who bears each behind it
  const corners: [P.Sign, number, number][] = [["bread", 1, -1], ["rest", -1, -1], ["breath", -1, 1], ["sight", 1, 1]];
  for (const [sign, sx, sy] of corners) {
    put(g, cx + sx * 9, cy + sy * 9, P.signStone(sign));
    const [x, y] = [cx + sx * 12, cy + sy * 11];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) floor(g, x + dx, y + dy, P.SLAB, 0.2);
    stand(g, x, y, P.colossus(sign, pick(["whole", "whole", "cracked"])), "colossus_whole");
  }
  // A ring of columns, open at the four ways in
  for (let k = 0; k < 32; k++) {
    const a = ((k + 0.5) * Math.PI) / 16;
    const [x, y] = [Math.round(cx + Math.cos(a) * 14.6), Math.round(cy + Math.sin(a) * 14)];
    if (Math.min(Math.abs(x - cx), Math.abs(y - cy)) < 3 || g.objsAt(x, y).length || corners.some(([, sx, sy]) => Math.max(Math.abs(cx + sx * 12 - x), Math.abs(cy + sy * 11 - y)) < 2)) continue;
    floor(g, x, y, P.SLAB, 0.3);
    stand(g, x, y, P.column(oldColumn()), "column_whole");
  }
  for (const [dx, dy] of [[-4, -11], [4, -11], [-4, 11], [4, 11], [-11, 4], [-11, -4], [11, 4], [11, -4]]) put(g, cx + dx, cy + dy, P.BOWL);
  put(g, cx - 6, cy + 3, TENDER);
  put(g, cx + 5, cy - 6, TENDER);
  put(g, cx + 5, cy + 7, P.TRIPOD);
}

// ================= the avenue =================
function avenue(g: PlanetGrid, seed: number) {
  for (let y = 48; y <= 77; y++) for (let x = CX - 6; x <= CX + 6; x++) street(g, seed, x, y, Math.abs(x - CX) < 4 ? 0.12 : 0.04);
  const S = new Strips().run([CX, 48], [CX, 78]);
  S.lay(g, "vein");
  new Strips().run([CX - 4, 48], [CX - 4, 78]).lay(g, "inlay");
  new Strips().run([CX + 4, 48], [CX + 4, 78]).lay(g, "inlay");
  // The lesson: a warden either side, each on a ward three tiles square that anybody can see the edge of
  for (const s of [-1, 1]) {
    const x = CX + s * 6;
    for (let dx = -1; dx <= 1; dx++) {
      for (let y = 53; y <= 55; y++) {
        g.clearObjs(x + dx, y);
        floor(g, x + dx, y, P.WARD_FLOOR);
        g.setArea(x + dx, y, P.WARD);
      }
    }
    put(g, x, 54, WARDEN);
    for (const y of [52, 56]) put(g, x + s, y, P.BOWL);
  }
  put(g, CX - 3, 52, { type: P.STAKE, vars: { name: "warning stake", desc: "An orange pennant, and a card on it in block capitals: KEEP OFF THE GREEN SQUARES. THEY DON'T MIND YOU. THEY MIND THE FLOOR. - ALDANE" } });
  // The colossi, in the order of the signs, whole or not
  const signs = P.SIGNS;
  [58, 62, 69, 73].forEach((y, i) => {
    for (const s of [-1, 1]) stand(g, CX + s * 7, y, P.colossus(signs[s < 0 ? i : 3 - i], worn()), "colossus_whole");
  });
  for (const y of [60, 71, 76]) for (const s of [-1, 1]) stand(g, CX + s * 6, y, prob(65) ? P.LAMP_LIT : P.LAMP_OUT, "lamp_out");
  for (let k = 0; k < 9; k++) {
    const x = CX + pick([-5, -4, 4, 5]);
    const y = rand(57, 77);
    if (!g.objsAt(x, y).some((a) => !a.type.startsWith("/obj/effect/turf_decal"))) put(g, x, y, P.RUBBLE(rand(3, 4)));
  }
  // Four squares off it, a different thing in each
  const squares: Rect[] = [{ x0: 51, y0: 54, x1: 61, y1: 63 }, { x0: 80, y0: 54, x1: 90, y1: 63 }, { x0: 51, y0: 67, x1: 61, y1: 76 }, { x0: 80, y0: 67, x1: 90, y1: 76 }];
  shuffle([pillars, fallen, benches, stump]).forEach((build, i) => {
    for (let y = squares[i].y0; y <= squares[i].y1; y++) for (let x = squares[i].x0; x <= squares[i].x1; x++) street(g, seed, x, y, -0.04);
    build(g, squares[i]);
  });
}

/** A hall that was all columns */
function pillars(g: PlanetGrid, R: Rect) {
  for (let y = R.y0 + 1; y <= R.y1; y += 3) for (let x = R.x0 + 1; x <= R.x1; x += 3) (x + y) % 5 ? stand(g, x, y, P.column(oldColumn()), "column_whole") : put(g, x, y, P.RUBBLE(rand(0, 2)));
  put(g, R.x0 + 5, R.y0 + 5, TENDER);
}
/** A colossus that came down all in one piece, more or less */
function fallen(g: PlanetGrid, R: Rect) {
  put(g, R.x0 + 2, R.y0 + 6, P.HEAD);
  put(g, R.x0 + 5, R.y0 + 5, P.TORSO);
  put(g, R.x0 + 7, R.y0 + 2, P.HAND);
  stand(g, R.x0 + 9, R.y0 + 7, P.colossus(pick([...P.SIGNS]), "feet"), "colossus_feet");
  for (let k = 0; k < 9; k++) {
    const [x, y] = [rand(R.x0, R.x1), rand(R.y0, R.y1)];
    if (!g.objsAt(x, y).length) put(g, x, y, P.RUBBLE(rand(0, 4)));
  }
  put(g, R.x0 + 4, R.y0 + 3, P.WATCHER_EYE);
}
/** Somewhere to sit and watch the procession, with a lamp to each bench */
function benches(g: PlanetGrid, R: Rect) {
  const S = new Strips().run([R.x0 + 1, R.y0 + 1], [R.x1 - 1, R.y0 + 1], [R.x1 - 1, R.y1 - 1], [R.x0 + 1, R.y1 - 1], [R.x0 + 1, R.y0 + 1]);
  S.lay(g, "inlay");
  for (const y of [R.y0 + 2, R.y0 + 5, R.y0 + 8]) for (const x of [R.x0 + 2, R.x0 + 4, R.x0 + 6, R.x0 + 8]) put(g, x, y, P.BENCH);
  for (const x of [R.x0 + 3, R.x0 + 7]) for (const y of [R.y0 + 4, R.y0 + 7]) put(g, x, y, prob(60) ? P.BOWL : P.BOWL_OUT);
  put(g, R.x0 + 5, R.y0 + 9, { type: P.LECTERN, vars: { name: "order of procession", inscription: "First those who bake. Then those who make the beds. Then those who mind the air, and those who keep the watch. Last, carrying nothing, whoever was up all night." } });
}
/** One of the small stars that fell, and what it fell on */
function stump(g: PlanetGrid, R: Rect) {
  const [x, y] = [R.x0 + 5, R.y0 + 5];
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (Math.hypot(dx, dy) < 3.4 + Math.random() * 1.2) clear(g, x + dx, y + dy);
  put(g, x, y, P.crater(160));
  for (const [dx, dy] of [[-4, 2], [4, -3], [-3, -4], [4, 3], [0, 5]]) put(g, x + dx, y + dy, P.RUBBLE(rand(0, 2)));
  stand(g, R.x0 + 1, R.y1 - 1, P.column("stub"), "column_stub");
  put(g, R.x1 - 2, R.y1 - 1, P.DRUM(1));
  put(g, x, y - 1, "/obj/item/stack/ore/bluespace_crystal", "/obj/item/stack/ore/diamond", "/obj/item/stack/ore/iron");
}

// ================= the Gate =================
function gateCourt(g: PlanetGrid, seed: number) {
  for (let y = 113; y <= 131; y++) for (let x = 61; x <= 79; x++) street(g, seed, x, y, y < 123 ? 0.1 : -0.12);
  for (let j = 0; j < 9; j++) for (let i = 0; i < 15; i++) g.setTurf(CX - 7 + i, 121 - j, P.THRESHOLD, { iconState: `gate_${i}_${j}` });
  const y = 122;
  put(g, CX, y, P.cast("gate"));
  P.GATE.forEach((t, k) => g.add(CX, y + k, t));
  // Room to walk through the middle of it, and stone either side
  for (let dx = -2; dx <= 2; dx++) {
    for (const dy of [0, 1]) {
      floor(g, CX + dx, y + dy, P.SLAB, 0);
      if (Math.abs(dx) === 2) put(g, CX + dx, y + dy, { type: P.FOOT, vars: { name: "foot of the Gate", desc: "White stone, warm on the side that faces you." } });
    }
    if (Math.abs(dx) < 2) put(g, CX + dx, y, P.SILL);
  }
  for (const s of [-1, 1]) {
    for (const [dx, dy] of [[9, 114], [9, 118], [9, 122]]) stand(g, CX + s * dx, dy, dy === 118 ? P.LAMP_LIT : P.column(oldColumn()), dy === 118 ? "lamp_out" : "column_whole");
    put(g, CX + s * 5, 124, P.BOWL_OUT);
  }
  put(g, CX + 6, 115, P.LECTERN, P.tablet("tablet: on the Gate", "<i>Left on the lectern, as if for the next in line. The translation is Dr Wren's, and she has underlined nothing.</i><br><br>We made it to go on by. Everybody makes one, in the end; every people that gets this far has somewhere it is going.<br><br>We opened it, and went through to look, and it was very fine there, and we stood about. And somebody said: <i>who's got the lamp?</i><br><br>So we came home."));
  put(g, CX - 5, 116, P.STAKE);
  put(g, CX - 2, 127, { type: P.STAKE_TORN, vars: { name: "survey stake", desc: "The pennant says: WALKED THROUGH 40 TIMES. NOTHING. Under that, in the same hand: 41 GOING IN. 40 COMING OUT? COUNT AGAIN - T.R." } });
  // The keepers' store on one side; on the other, a garden of small stones, combed by nobody you will see
  const left = prob(50);
  keepersStore(g, left ? 52 : mirror(60), 116, left);
  for (const x of left ? [61] : [mirror(61)]) put(g, x, 122, P.BOWL);
  const gx = left ? mirror(60) : 52;
  for (let y1 = 115; y1 <= 126; y1++) for (let x = gx; x <= gx + 8; x++) {
    clear(g, x, y1);
    g.setTurf(x, y1, P.PALE);
  }
  for (const [dx, dy, n] of [[2, 3, 0], [6, 8, 3], [6, 2, 1], [1, 9, 4]]) put(g, gx + dx, 115 + dy, P.BOULDER(n));
  put(g, gx + 4, 121, P.BENCH);
  put(g, gx + 3, 118, { type: TENDER, vars: { name: "gardener", desc: "A tender with a rake where its brush should be. It draws the same nine rings round the same stone, and never steps on a line." } });
}

// ================= the ways in =================
/** Two worn tracks from the landing ground out to the camp and the quarry, and the apron joined to the avenue */
function roads(g: PlanetGrid, seed: number, campAt: Pt, quarryAt: Pt) {
  const walk = (from: Pt, to: Pt, marks: "boots" | "wheels" | null) => {
    let [x, y] = from;
    const spot = (px: number, py: number) => {
      const t = g.getTurf(px, py);
      if (!t || fixed(t)) return;
      if (t.startsWith("/turf/closed/mineral") || (isDust(t) && g.objsAt(px, py).some((a) => a.type.startsWith("/obj/structure/carrow/boulder")))) clear(g, px, py);
    };
    while (x !== to[0] || y !== to[1]) {
      const alongX = Math.abs(to[0] - x) > Math.abs(to[1] - y);
      for (let d = -1; d <= 1; d++) alongX ? spot(x, y + d) : spot(x + d, y);
      if (marks && isDust(g.getTurf(x, y)) && !within(PADR, x, y)) g.add(x, y, P.TRACK(marks, alongX ? "ew" : "ns"));
      alongX ? (x += Math.sign(to[0] - x)) : (y += Math.sign(to[1] - y));
    }
  };
  const s = campAt[0] < CX ? -1 : 1;
  const edge = (side: number): number => (side < 0 ? PADR.x0 - 2 : PADR.x1 + 2);
  walk([edge(s), campAt[1] - 6], [campAt[0] - s * 15, campAt[1] - 6], "wheels");
  walk([edge(-s), quarryAt[1] - 4], [quarryAt[0] + s * 12, quarryAt[1] - 4], "boots");
  // Up both sides of the landing ground to the wall, and in by the streets
  for (const side of [-1, 1]) {
    const x = side < 0 ? 42 : mirror(42);
    walk([x, side === s ? campAt[1] - 6 : quarryAt[1] - 4], [x, 49], side === s ? "wheels" : "boots");
    walk([x, 49], [side < 0 ? 47 : mirror(47), 49], null);
    walk([side < 0 ? 47 : mirror(47), 48], [side < 0 ? 47 : mirror(47), 53], null);
  }
}

/** The landing ground: the Builders', since there was nowhere better to put a ship down, and there still isn't */
function pad(g: PlanetGrid, seed: number) {
  const { x0, y0, x1, y1 } = PADR;
  const [cx, cy] = [PAD_X, PAD_Y + PAD.dheight];
  for (let y = y0 - 2; y <= y1 + 2; y++) {
    for (let x = x0 - 2; x <= x1 + 2; x++) {
      const e = Math.min(x - x0 + 2, y - y0 + 2, x1 + 2 - x, y1 + 2 - y);
      const n = fbm(x, y, 7, seed + 31);
      const d = Math.hypot(x - cx + 0.5, y - cy + 0.5);
      g.clearObjs(x, y);
      g.setArea(x, y, P.OUT);
      const road = Math.abs(x - PAD_X) <= 5 && y > cy + 10;
      if (!road && n > 0.57 + Math.min(e, 6) * 0.02 + (d < 8 ? 0.2 : 0)) g.setTurf(x, y, n > 0.7 ? P.PALE : P.DUST);
      else if (d < 5.2) floor(g, x, y, P.DARK);
      else if (d < 6.2 || Math.abs(d - 15.5) < 0.6) floor(g, x, y, P.PLATE);
      else if (d > 6.2 && d < 15 && (Math.abs(x - cx + 0.5) < 1 || Math.abs(y - cy + 0.5) < 1)) floor(g, x, y, P.DARK);
      else floor(g, x, y, P.SLAB, n > 0.5 ? 0.6 : 0.16);
      if (!road && n > 0.53 && n <= 0.57 + Math.min(e, 6) * 0.02 && g.getTurf(x, y) === P.SLAB) g.setTurf(x, y, P.SLAB, { iconState: `slab_drift${rand(0, 5)}` });
    }
  }
  // A line of bronze round the clear ground, and one of light from the middle of it to the Lamp
  new Strips().run([x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]).lay(g, "inlay");
  new Strips().run([CX, cy + 16], [CX, 49]).lay(g, "vein");
  for (const x of [x0 - 1, x1 + 1]) for (const y of [y0 - 1, y1 + 1]) stand(g, x, y, P.LAMP_LIT, "lamp_out");
  for (let x = x0 + 5; x < x1; x += 6) if (Math.abs(x - CX) > 7) put(g, x, y1 + 2, prob(70) ? P.BOWL : P.BOWL_OUT);
  for (const x of [x0 + 8, x1 - 8]) put(g, x, y0 - 2, P.STAKE);
  g.add(PAD_X, cy, "/obj/docking_port/stationary", { id: "carrow_pad", name: "Carrow landing ground", dir: NORTH, ...PAD });
}

export const CARROW: PlanetDef = {
  id: "carrow",
  name: "Carrow",
  desc: "A dead world, airless and grey. There is one light on it, and it is very old.",
  color: "#cfcab8",
  symbol: "&#9679;",
  atmos: P.CARROW_AIR,
  ground: P.DUST,
  area: P.OUT,
  build: buildCarrow,
  weather: P.CARROW_WEATHER,
  survey: [
    "No atmosphere to speak of, and bitterly cold: pressure suits and internals required. The dust rises at times. It is harmless.",
    "Cratered regolith over old lava. Titanium and silver in the hills; worked bronze and glass in quantity.",
    "Structures: one city, not human, three thousand years old or near it, without damage by fire or war. Parts of it are lit.",
    "Structures: one pressurised dome of the Meridian Society. Its relay is still calling for a ship.",
    "Something at the middle of the city is burning. It has the spectrum of a star.",
    "Movement: machines, slow, on regular rounds. They do not answer hails, but they stop what they are doing to listen.",
  ],
};
