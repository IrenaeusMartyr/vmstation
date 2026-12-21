// Saffra (a departure, docs/2026-12-20-space.md): a deep desert, streaked with the orange spice that opens the mind.
//
// The wind is from the west, always, and everything here is its work. It piles the sand into dune seas whose crests
// run north and south, scours the hollows between them down to hard clay, and lays the spice out in tails to the
// east of the blows where it comes up. Under the sand is red shield rock: it shows as a shelf under the southern
// wall, where the first comers marked out a place to land, as mesas, as skerries, and as the row of fangs called the
// Teeth. A river ran here once, and its bed still goes from the wall to the white floor of the lake it filled.
//
// Open sand belongs to what swims under it (planet_life.ts). Rock, clay, salt and sand too thin to swim in do not,
// and every site out here is on one of those or beside one: an oasis and the hermit who kept it, the strip on the
// salt where the smugglers load, a storm shelter down a slot in a mesa, the burrows of the goldgrubs, the bones of a
// great worm, a ring of the blue-eyed dead, and a shrine with an eye over its door. Which is where changes every
// round. In the middle lies the harvester rig Golden Mean (planet_saffra_rig.ts), where her carryall dropped her.
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { PlanetGrid, fbm, type Legend } from "./planet_builder";
import { A, PAD, PAD_X, PAD_Y, PLANET_SIZE, middle, type Zone } from "./planet_parts";
import { Draft, at, many, named, o, paper, type Obj } from "./drafting";
import { BEACON, BEACON_TOP, BLOCK, CABLE, CAIRN, CAP, DEW, Dice, EYE, FLAGS, GRAVEL, MARK, ORES, PAN, PLANKS, RIB, RIB_TOP, RIM, ROVER_L, ROVER_R, SALT, SAND, SHALLOW, SINTER, SKULL, SLICK, STAKE, STONE, TENT_L, TENT_R, THOPTER, THUMPER, VARIANTS, VEIN, VERTEBRA, VERTEBRA_SMALL, WIND_WALL } from "./planet_saffra_parts";
import { RIG_H, RIG_HATCH, RIG_W, goldenMean } from "./planet_saffra_rig";
import { saffraMarks } from "./planet_saffra_marks";

const W = PLANET_SIZE;
const H = PLANET_SIZE;
const AREA = A("desert");
const RUIN = `${AREA}/ruin`;
const CAVE = `${AREA}/cave`;
const WATER = "/turf/open/water/planetary/oasis";
const SPICE = "/obj/item/reagent_containers/food/snacks/spice";
const BLOOM = "/obj/structure/spice_deposit";
const REMAINS = "/obj/effect/decal/remains/human";
const spice = (n: number) => many(SPICE, n);
const mark = (state: string, dir?: number): Obj => o(MARK, dir ? { iconState: state, dir } : { iconState: state });

/** Where the rig lies: bow east, her south hatch in line with the middle of the landing shelf */
const RIG_X = PAD_X - RIG_HATCH;
const RIG_Y = 70;

// ---- the land, as it is being made ----
class Land {
  /** Tiles a set piece owns: the passes that shape and dress the land leave their ground and what is on them be */
  readonly lock = new Uint8Array(W * H);
  /** How much spice lies in the sand of each tile, 0 to 1: it colours it */
  readonly orange = new Float32Array(W * H);
  /** The places worth walking to, for the notes that point at them */
  readonly places: Record<string, [number, number]> = {};
  constructor(readonly g: PlanetGrid, readonly seed: number, readonly D: Dice) {}

  i(x: number, y: number) {
    return (y - 1) * W + (x - 1);
  }
  /** Inside the wall of the world */
  inside(x: number, y: number) {
    return x >= 4 && y >= 4 && x <= W - 3 && y <= H - 3;
  }
  t(x: number, y: number) {
    return this.g.getTurf(x, y) ?? RIM;
  }
  sand(x: number, y: number) {
    return this.g.getTurf(x, y) === SAND;
  }
  closed(x: number, y: number) {
    return this.t(x, y).startsWith("/turf/closed");
  }
  open(x: number, y: number) {
    return this.inside(x, y) && !this.closed(x, y) && this.t(x, y) !== WATER;
  }
  bare(x: number, y: number) {
    return !this.g.objsAt(x, y).some((a) => a.type !== MARK);
  }
  locked(x: number, y: number) {
    return !this.inside(x, y) || !!this.lock[this.i(x, y)];
  }
  noise(x: number, y: number, scale: number, off: number) {
    return fbm(x, y, scale, this.seed + off);
  }
  /** Ground laid where no set piece has been */
  set(x: number, y: number, turf: string, area?: string) {
    if (this.locked(x, y)) return;
    this.g.setTurf(x, y, turf);
    if (area) this.g.setArea(x, y, area);
  }
  add(x: number, y: number, ...objs: Obj[]) {
    for (const ob of objs) typeof ob === "string" ? this.g.add(x, y, ob) : this.g.add(x, y, ob.type, ob.vars);
  }
  claim(x0: number, y0: number, x1: number, y1: number) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (this.inside(x, y)) this.lock[this.i(x, y)] = 1;
  }
  claimDraft(d: Draft) {
    d.each(d.plan, (_ch, x, y) => {
      if (this.inside(x, y)) this.lock[this.i(x, y)] = 1;
    });
  }
  /** Every tile of a ragged ellipse, with how far out it is: under 1 is inside */
  blob(cx: number, cy: number, rx: number, ry: number, rag: number, off: number, fn: (x: number, y: number, d: number) => void, reach = 1.6) {
    const mx = Math.ceil(rx * reach) + 2;
    const my = Math.ceil(ry * reach) + 2;
    for (let y = Math.round(cy) - my; y <= Math.round(cy) + my; y++) {
      for (let x = Math.round(cx) - mx; x <= Math.round(cx) + mx; x++) {
        if (!this.inside(x, y)) continue;
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + (this.noise(x, y, 6, off) - 0.5) * rag;
        if (d < reach * reach) fn(x, y, d);
      }
    }
  }
  /** A mesa: red rock standing, with a skirt of bare shield round its foot */
  massif(cx: number, cy: number, rx: number, ry: number, off: number) {
    this.blob(cx, cy, rx, ry, 0.75, off, (x, y, d) => {
      if (d < 1) this.set(x, y, STONE);
      else if (d < 1.32 && !this.closed(x, y)) this.set(x, y, SLICK);
    });
  }
  /** Tiles along a line, a step at a time */
  line(x0: number, y0: number, x1: number, y1: number, fn: (x: number, y: number, t: number) => void) {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) * 2));
    for (let k = 0; k <= n; k++) fn(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, k / n);
  }
  /** Which way one place is from another, as a walker would say it */
  bearing(x0: number, y0: number, to: string): string {
    const p = this.places[to];
    if (!p) return "somewhere out there";
    const a = (Math.atan2(p[1] - y0, p[0] - x0) * 180) / Math.PI;
    return ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"][((Math.round(a / 45) % 8) + 8) % 8];
  }
  /** How far it is, as a walker would say it */
  walk(x0: number, y0: number, to: string): string {
    const p = this.places[to];
    const d = p ? Math.hypot(p[0] - x0, p[1] - y0) : 99;
    return d < 25 ? "an hour" : d < 50 ? "half a day" : d < 80 ? "a day" : "two days";
  }
}

// ---- where everything goes ----
const ZONES: Record<string, Zone> = {
  SW: { x0: 8, y0: 8, x1: 40, y1: 44 },
  W: { x0: 8, y0: 50, x1: 38, y1: 88 },
  NW: { x0: 8, y0: 96, x1: 44, y1: 132 },
  N: { x0: 50, y0: 98, x1: 90, y1: 132 },
  NE: { x0: 96, y0: 96, x1: 132, y1: 132 },
  E: { x0: 102, y0: 50, x1: 132, y1: 88 },
  SE: { x0: 100, y0: 8, x1: 132, y1: 44 },
};
/** The zones in the order they lie round the map, from the south-west corner to the south-east: the river runs from
 *  one to its neighbour, never across the landing shelf */
const ROUND = ["SW", "W", "NW", "N", "NE", "E", "SE"];
type Site = "oasis" | "strip" | "shelter" | "burrows" | "bones" | "circle" | "shrine";

export function buildSaffra(g: PlanetGrid, seed: number) {
  const D = new Dice(seed);
  const L = new Land(g, seed, D);

  // The deal: the oasis and the strip are neighbours, because the river that waters the one ends on the other's salt
  const where = {} as Record<Site, [number, number]>;
  const first = D.int(0, 6);
  const second = first === 0 ? 1 : first === 6 ? 5 : first + (D.chance(0.5) ? 1 : -1);
  const rest = D.shuffle(ROUND.filter((_, k) => k !== first && k !== second));
  const spot = (z: string): [number, number] => {
    const [mx, my] = middle(ZONES[z]);
    return [mx + D.int(-3, 3), my + D.int(-3, 3)];
  };
  where.oasis = spot(ROUND[first]);
  where.strip = spot(ROUND[second]);
  (["shelter", "burrows", "bones", "circle", "shrine"] as Site[]).forEach((s, k) => (where[s] = spot(rest[k])));
  Object.assign(L.places, where, { rig: [RIG_X + RIG_W / 2, RIG_Y + Math.floor(RIG_H / 2)], shelf: [PAD_X, PAD_Y + PAD.height] });

  wall(L);
  pans(L);
  skerries(L, where);
  shelf(L);
  teeth(L);
  // What each site stands on, then the river through it, then the site itself
  saltFlat(L, ...where.strip);
  L.massif(...where.shelter, 12, 10, 300);
  L.massif(...where.burrows, 13, 10, 320);
  L.blob(...where.shrine, 13, 11, 0.5, 340, (x, y, d) => d < 1 && L.set(x, y, SLICK));
  L.blob(...where.circle, 5.5, 5, 0.4, 360, (x, y, d) => d < 1 && L.set(x, y, SLICK));
  L.blob(...where.bones, 19, 8, 0.3, 380, (x, y, d) => d < 1 && L.set(x, y, SAND));
  L.blob(RIG_X + RIG_W / 2, RIG_Y + RIG_H / 2 + 1, RIG_W / 2 + 5, RIG_H / 2 + 6, 0.2, 400, (x, y, d) => d < 1.3 && L.set(x, y, SAND));
  wadi(L, where.oasis, where.strip);

  pad(L);
  goldenMean(g, RIG_X, RIG_Y, () => D.next());
  L.claim(RIG_X, RIG_Y, RIG_X + RIG_W - 1, RIG_Y + RIG_H - 1);
  L.claim(RIG_X + 23, RIG_Y + RIG_H + 1, RIG_X + 37, RIG_Y + RIG_H + 3);
  oasis(L, ...where.oasis);
  strip(L, ...where.strip);
  shelter(L, ...where.shelter);
  burrows(L, ...where.burrows);
  bones(L, ...where.bones);
  circle(L, ...where.circle);
  shrine(L, ...where.shrine);

  trail(L);
  finds(L);
  thin(L);
  blows(L);
  prove(L);
  seams(L);
  dress(L);
  saffraMarks(g);
}

// ================= the lie of the land =================
/** The wall of the world, and the red rock that stands out from its foot */
function wall(L: Land) {
  for (let y = 1; y <= H; y++) {
    for (let x = 1; x <= W; x++) {
      const d = Math.min(x - 1, y - 1, W - x, H - y);
      if (d < 3) L.g.setTurf(x, y, RIM);
      else if (d < 10 && L.noise(x, y, 9, 50) > 0.4 + (d / 10) * 0.32) L.g.setTurf(x, y, STONE);
      else if (d < 12 && L.noise(x, y, 9, 50) > 0.37 + (d / 12) * 0.32) L.g.setTurf(x, y, SLICK);
    }
  }
}

/** The hollows between the dune seas, scoured down to clay */
function pans(L: Land) {
  for (let y = 4; y <= H - 3; y++) {
    for (let x = 4; x <= W - 3; x++) {
      if (!L.sand(x, y)) continue;
      const n = L.noise(x, y, 26, 140);
      if (n > 0.65) L.set(x, y, PAN);
    }
  }
}

/** Islets of shield rock standing out of the sand: somewhere to run to. None where the rig, the bones or the salt are */
function skerries(L: Land, where: Record<Site, [number, number]>) {
  const keepOff: [number, number, number][] = [[RIG_X + RIG_W / 2, RIG_Y + RIG_H / 2, 30], [where.bones[0], where.bones[1], 20], [where.strip[0], where.strip[1], 17], [where.oasis[0], where.oasis[1], 12]];
  for (let y = 4; y <= H - 3; y++) {
    for (let x = 4; x <= W - 3; x++) {
      if (L.closed(x, y)) continue;
      if (keepOff.some(([cx, cy, r]) => Math.hypot(x - cx, (y - cy) * 1.4) < r)) continue;
      const n = L.noise(x, y, 14, 90);
      if (n > 0.725) L.set(x, y, n > 0.76 && L.noise(x, y, 5, 95) > 0.42 ? STONE : SLICK);
    }
  }
}

/** The Teeth: a row of fangs between the shelf and the rig, each one somewhere to stand */
function teeth(L: Land) {
  const D = L.D;
  for (const x of [51, 62, 78, 89]) {
    const cx = x + D.int(-2, 2);
    const cy = 60 + D.int(-2, 2);
    const ry = 1.6 + D.next() * 1.6;
    L.blob(cx, cy, 1.3 + D.next() * 0.8, ry, 0.5, 420 + x, (tx, ty, d) => {
      if (d < 1) L.set(tx, ty, STONE);
      else if (d < 1.9) L.set(tx, ty, SLICK);
    }, 1.5);
  }
}

/** The white floor of a dead lake */
function saltFlat(L: Land, cx: number, cy: number) {
  L.blob(cx, cy, 15, 9.5, 0.45, 200, (x, y, d) => {
    if (d < 1) L.set(x, y, SALT);
    else if (d < 1.3) L.set(x, y, PAN);
  });
}

/** The dry river: out of the wall, down through the oasis, and out onto the salt */
function wadi(L: Land, oasisAt: [number, number], stripAt: [number, number]) {
  // It rises at the wall behind the oasis, on the side away from the middle of the map
  const [ox, oy] = oasisAt;
  const away = Math.atan2(oy - H / 2, ox - W / 2);
  let [sx, sy] = [ox, oy];
  while (L.inside(Math.round(sx), Math.round(sy)) && Math.min(sx - 1, sy - 1, W - sx, H - sy) > 5) {
    sx += Math.cos(away);
    sy += Math.sin(away);
  }
  const bed = (x0: number, y0: number, x1: number, y1: number, swing: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const [nx, ny] = [-(y1 - y0) / len, (x1 - x0) / len];
    L.line(x0, y0, x1, y1, (px, py, t) => {
      const m = Math.sin(t * len * 0.33) * swing * Math.sin(t * Math.PI);
      const [cx, cy] = [px + nx * m, py + ny * m];
      for (let y = Math.floor(cy - 4); y <= Math.ceil(cy + 4); y++) {
        for (let x = Math.floor(cx - 4); x <= Math.ceil(cx + 4); x++) {
          const d = Math.hypot(x - cx, y - cy) + (L.noise(x, y, 4, 220) - 0.5) * 1.2;
          const here = L.t(x, y);
          if (here === RIM || here === SALT) continue;
          if (d < 1.25) L.set(x, y, GRAVEL);
          else if (d < 2.5 && here !== GRAVEL && !L.closed(x, y)) L.set(x, y, PAN);
          else if (d < 2.1 && L.closed(x, y)) L.set(x, y, PAN);
        }
      }
    });
  };
  bed(sx, sy, ox, oy, 2.2);
  bed(ox, oy, stripAt[0], stripAt[1], 3.2);
}

// ================= the landing shelf =================
/** A shelf of shield rock under the southern wall. Whoever came first marked a field out on it in white, stood
 *  beacons at its corners and piled a wall of cut stone along its windward side. Drive flame has glazed its middle */
function shelf(L: Land) {
  const x0 = PAD_X - PAD.dwidth;
  const [x1, y0, y1] = [x0 + PAD.width - 1, PAD_Y, PAD_Y + PAD.height - 1];
  // The shelf runs out past the field as far as the rock happens to: further to the sides than toward the dunes
  for (let y = 4; y <= y1 + 12; y++) {
    for (let x = x0 - 16; x <= x1 + 16; x++) {
      const out = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1) * (y > y1 ? 1.7 : 1));
      const edge = 3.5 + L.noise(x, y, 9, 60) * 10;
      if (out < edge) L.set(x, y, SLICK);
      else if (out < edge + 1.3 && L.sand(x, y)) L.set(x, y, PAN);
    }
  }
  // The cliff it stands under
  for (let x = 30; x <= 110; x++) for (let y = 4; y <= 5 + Math.round(L.noise(x, 4, 5, 62) * 4.4); y++) L.set(x, y, STONE);
  // Tongues of sand the wind has run out across the rock
  for (let y = y0 - 4; y <= y1 + 6; y++) for (let x = x0 - 12; x <= x1 + 12; x++) if (L.t(x, y) === SLICK && L.noise(x / 3.2, y, 4, 70) > 0.69) L.set(x, y, SHALLOW);
  // Glass where the ships sit: burnt on in patches, thickest in the middle of the field
  for (let y = y0 + 1; y <= y1 - 1; y++) {
    for (let x = x0 + 1; x <= x1 - 1; x++) {
      const inset = Math.min(x - x0, x1 - x, y - y0, y1 - y);
      if (L.noise(x, y, 8, 64) + Math.min(0.14, inset * 0.014) > 0.6) L.set(x, y, SINTER);
    }
  }
  // Boulders left standing round the field, where nobody needed them moved
  for (let y = 8; y <= y1 + 8; y++) {
    for (let x = x0 - 14; x <= x1 + 14; x++) {
      const out = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
      if (out < 3.5 || L.t(x, y) !== SLICK || (y > y1 && Math.abs(x - PAD_X) < 13)) continue;
      if (L.noise(x, y, 4, 75) > 0.69) L.set(x, y, STONE);
    }
  }
}

function pad(L: Land) {
  const g = L.g;
  const x0 = PAD_X - PAD.dwidth;
  const [x1, y0, y1] = [x0 + PAD.width - 1, PAD_Y, PAD_Y + PAD.height - 1];
  // Nothing stands on the field itself
  for (let y = y0 - 2; y <= y1 + 2; y++) {
    for (let x = x0 - 2; x <= x1 + 2; x++) {
      g.clearObjs(x, y);
      if (L.closed(x, y)) g.setTurf(x, y, SLICK);
      g.setArea(x, y, AREA);
    }
  }
  L.claim(x0 - 2, y0 - 2, x1 + 2, y1 + 2);
  g.add(PAD_X, PAD_Y + PAD.dheight, "/obj/docking_port/stationary", { id: "saffra_pad", name: "Saffra landing shelf", dir: NORTH, ...PAD });
  // The white lines, worn through where the wind gets at them
  const worn = (x: number, y: number) => L.noise(x, y, 3, 66) > 0.68;
  for (let x = x0; x <= x1; x++) {
    if (!worn(x, y0)) L.add(x, y0, mark("mark", SOUTH));
    if (!worn(x, y1)) L.add(x, y1, mark("mark", NORTH));
  }
  for (let y = y0; y <= y1; y++) {
    if (!worn(x0, y)) L.add(x0, y, mark("mark", WEST));
    if (!worn(x1, y)) L.add(x1, y, mark("mark", EAST));
  }
  for (const [x, y] of [[x0 + 11, y0 + 8], [x1 - 11, y0 + 8], [x0 + 11, y1 - 8], [x1 - 11, y1 - 8], [PAD_X, PAD_Y + PAD.dheight]]) L.add(x, y, mark("mark_x"));
  // A centre line of ticks, north and south of the cross
  for (let y = y0 + 2; y <= y1 - 2; y += 3) if (Math.abs(y - (PAD_Y + PAD.dheight)) > 2) L.add(PAD_X, y, mark("mark", WEST));
  // A beacon at each corner, and one halfway up the lee side
  for (const [x, y] of [[x0 - 2, y0 - 2], [x1 + 2, y0 - 2], [x0 - 2, y1 + 2], [x1 + 2, y1 + 2], [x1 + 2, PAD_Y + PAD.dheight]]) {
    L.add(x, y, BEACON);
    L.add(x, y + 1, BEACON_TOP);
    L.claim(x, y, x, y + 1);
  }
  // The wind wall: cut stone piled dry along the windward side, bowed into the wind, with the dune it has caught
  // lying against it and a gap or two where it has come down
  for (let y = y0 + 1; y <= y1 - 1; y++) {
    const wx = x0 - 4 - Math.round(1.6 * Math.sin((Math.PI * (y - y0)) / (y1 - y0)));
    const gap = y % 13 === 5 || y % 13 === 6;
    if (!gap) {
      g.clearObjs(wx, y);
      g.setTurf(wx, y, WIND_WALL);
    } else if (y % 13 === 5) L.add(wx, y, o("/obj/structure/flora/rock/pile", { name: "fallen stones", color: "#e3c58f" }));
    L.claim(wx, y, wx, y);
    for (let x = wx - 6; x < wx; x++) {
      if (L.closed(x, y) || L.locked(x, y)) continue;
      if (wx - x <= 1.5 + L.noise(x, y, 5, 68) * 4.5) L.g.setTurf(x, y, SHALLOW);
    }
  }
  // The first comers' camp, at the head of the field where the trail starts
  const camp = new Draft(g, PAD_X - 10, y1 + 3, [
    "_tT___d___.",
    "_bc_f___B__",
    ".__________",
  ], "the shelf camp");
  const here = (...objs: Obj[]): Legend => ({ turf: SLICK, area: AREA, clear: true, objs });
  camp.lay({
    _: here(),
    t: here(TENT_L),
    T: here(TENT_R),
    b: here("/obj/structure/bed", "/obj/item/bedsheet/brown"),
    c: here(named("/obj/structure/closet/crate/wooden", "left for the next", "A crate with a rope handle and a rule chalked inside the lid: TAKE WHAT YOU NEED. LEAVE WHAT YOU CAN."), "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/clothing/mask/bandana/gold", "/obj/item/clothing/mask/bandana/gold", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/shovel"),
    f: here("/obj/structure/bonfire"),
    d: here(DEW),
    B: here(o("/obj/structure/sign/warning", { name: "hand-painted board", desc: "NO WATER. NO SHADE. NO LAW. Walk soft and dig once. If the sand hums, RUN FOR ROCK. Under it, in another hand and orange paint: it is worth it." })),
  });
  L.claimDraft(camp);
}

/** Cairns from the shelf to the rig, past the Teeth: the way the crews walked it, a few yards apart, out of step */
function trail(L: Land) {
  let side = 1;
  for (let y = PAD_Y + PAD.height + 7; y <= RIG_Y - 3; y += 3) {
    const x = PAD_X + side * 2;
    if (L.open(x, y) && L.bare(x, y)) L.add(x, y, CAIRN);
    side = -side;
  }
}

// ================= out in the dunes =================
const dirt = (turf: string, ...objs: Obj[]): Legend => ({ turf, area: AREA, clear: true, objs });

/** Water, shade, and the old man who kept both */
function oasis(L: Land, cx: number, cy: number) {
  const D = L.D;
  const banks: [number, number, number][] = [];
  L.blob(cx, cy, 6.5, 4.3, 0.5, 500, (x, y, d) => {
    if (d < 0.62) L.g.setTurf(x, y, WATER);
    else if (d < 1.15) L.g.setTurf(x, y, PAN);
    else if (d < 2.0 && !L.closed(x, y) && L.t(x, y) !== GRAVEL) L.g.setTurf(x, y, SHALLOW);
    else return;
    L.g.clearObjs(x, y);
    L.g.setArea(x, y, AREA);
    L.lock[L.i(x, y)] = 1;
    if (d >= 0.62) banks.push([x, y, d]);
  }, 1.5);
  for (const [x, y, d] of banks) {
    const wet = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => L.t(x + dx, y + dy) === WATER);
    if (wet && D.chance(0.4)) L.add(x, y, "/obj/structure/flora/ausbushes/reedbush");
    else if (d < 1.6 && D.chance(0.17)) L.add(x, y, "/obj/structure/flora/tree/palm");
    else if (D.chance(0.12)) L.add(x, y, D.pick(["/obj/structure/flora/ausbushes/sunnybush", "/obj/structure/flora/ausbushes/fernybush", "/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/stalkybush"]));
  }
  // Two palms at least, whatever the dice said
  for (const [dx, dy] of [[-7, 2], [6, -3]]) if (L.open(cx + dx, cy + dy)) L.add(cx + dx, cy + dy, "/obj/structure/flora/tree/palm");
  const frogs = banks.filter(([x, y]) => L.bare(x, y));
  for (let k = 0; k < 3 && frogs.length; k++) {
    const [x, y] = frogs.splice(D.int(0, frogs.length - 1), 1)[0];
    L.add(x, y, "/mob/living/simple_animal/hostile/retaliate/frog");
  }
  // The man the smugglers lost to it: he is not dead, their list says. He was not, then
  L.add(cx - 6, cy - 1, o("/obj/structure/chair/stool", { name: "upturned bucket" }), o(REMAINS, { name: "smiling man", desc: "Sitting by the water with his hands on his knees. There is not much left of his face, and what there is of it is smiling." }), "/obj/item/clothing/mask/bandana/black");
  // The hermit's camp, on a ledge of rock on the lee bank
  const camp = new Draft(L.g, cx + 9, cy - 3, [
    ".______.",
    "_tT_d__g",
    "_b_f_c_g",
    "_k_w____",
    "..____..",
  ], "the hermit's camp");
  const ledge = (...objs: Obj[]) => dirt(SLICK, ...objs);
  camp.lay({
    _: ledge(),
    t: ledge(TENT_L),
    T: ledge(TENT_R),
    d: ledge(DEW),
    b: ledge("/obj/structure/bed", "/obj/item/bedsheet/brown", o(REMAINS, { name: "the hermit", desc: "On his back with a strip of cloth over his eyes, where he lay down one evening. The cloth is a kindness to whoever finds him: what was under it would be blue." }), "/obj/item/clothing/suit/hooded/chaplainsuit/monkfrock", "/obj/item/clothing/glasses/blindfold"),
    f: ledge("/obj/structure/bonfire"),
    c: ledge(o("/obj/structure/chair/wood", { dir: WEST })),
    k: ledge(named("/obj/structure/closet/crate/wooden", "hermit's box"), ...spice(4), "/obj/item/reagent_containers/glass/bucket", "/obj/item/reagent_containers/glass/bucket", "/obj/item/seeds/lavaland/cactus", "/obj/item/kitchen/knife", "/obj/item/flashlight/lantern"),
    w: ledge("/obj/structure/table/wood", paper("the hermit's sayings", "<i>Written small, on both sides, by somebody with a great deal of time.</i><br><br>I came for the powder like the rest. I stayed for the quiet.<br><br>They ask how I have lived here eleven years when the rig's crew lasted a season. It is simple. <b>I never dig twice in the same hour.</b> The old one under the sand keeps count. One scoop is the wind. Two is an animal. Four, five, six in a minute is a meal ringing a bell.<br><br>My eyes went blue in the third year. All of them, even the white. After that I could feel it turning in its sleep, miles off, and I stopped being afraid.<br><br>There is a house of stone out in the dunes with an eye cut over the door. I went once. The crates in it are not all crates.<br><br>If you take the powder, take a little. A pinch and you hear your neighbour thinking. A handful and you can lift a cup without touching it. Three handfuls and your voice has weight, and men do what it says. More than that and you see everything at once, and it is too much, and that is how the rig's crew died smiling.")),
    g: ledge(named("/obj/machinery/hydroponics/soil", "garden bed", "River silt carried up in a bucket and walled in with stones. Something spiny is doing well in it.")),
  });
  L.claimDraft(camp);
}

/** Somebody else's landing strip, on the salt: lights for ten minutes, a cache in the rock, and a price list */
function strip(L: Land, cx: number, cy: number) {
  const g = L.g;
  // The strip itself: two worn white lines along the salt, and a light on a stake every few yards
  for (let x = cx - 10; x <= cx + 10; x++) {
    for (const [y, d] of [[cy + 1, NORTH], [cy - 1, SOUTH]]) if (g.getTurf(x, y) === SALT && L.noise(x, y, 3, 230) < 0.7) L.add(x, y, o(MARK, { iconState: "mark", dir: d, color: "#8a6f52" }));
    if ((x - cx) % 5 === 0) {
      for (const y of [cy + 3, cy - 3]) {
        if (!L.open(x, y)) continue;
        L.add(x, y, named("/obj/structure/marker_beacon", "strip light", "A marker light on a stake, so that a ship coming in low and dark can find the strip. Ten minutes, the price list says, and no longer."));
        L.lock[L.i(x, y)] = 1;
      }
    }
  }
  L.add(cx, cy, o(MARK, { iconState: "mark_x", color: "#8a6f52" }));
  L.claim(cx - 11, cy - 1, cx + 11, cy + 1);
  // The cache, dug into a knoll at the north side of the flat
  const [kx, ky] = [cx - 1, cy + 12];
  L.blob(kx, ky + 0.5, 7, 4.2, 0.5, 240, (x, y, d) => {
    if (d < 1) g.setTurf(x, y, STONE);
    else if (d < 1.4 && !L.closed(x, y) && L.t(x, y) !== SALT) g.setTurf(x, y, SLICK);
  }, 1.25);
  const cache = new Draft(g, kx - 4, ky - 3, [
    "RRRRRRRRR",
    "RkK_w_J_R",
    "R__t_c__R",
    "RRR__RRRR",
    ".s.__.su.",
    "...__...T",
  ], "the smugglers' cache");
  const den = (...objs: Obj[]): Legend => ({ turf: SLICK, area: CAVE, clear: true, objs });
  cache.lay({
    R: { turf: STONE, area: CAVE, clear: true },
    _: den(),
    k: den(named("/obj/structure/closet/crate/secure/weapon", "locked crate"), "/obj/item/gun/ballistic/shotgun/doublebarrel", "/obj/item/storage/box/beanbag", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/ammo_box/magazine/m10mm"),
    K: den(named("/obj/structure/closet/crate/large", "outbound orange"), ...spice(8), "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c500"),
    w: den(named("/obj/structure/closet/crate/internals", "water and air"), "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/reagent_containers/glass/beaker/waterbottle", "/obj/item/clothing/mask/bandana/black", "/obj/item/clothing/mask/bandana/black"),
    J: den(named("/obj/structure/closet/crate", "ship's plasma"), "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full"),
    t: den("/obj/structure/table", at("/obj/item/radio/off", -6, 4), at("/obj/item/twohanded/binoculars", 6, 2), paper("price list", "<b>ORANGE, PER HANDFUL</b><br><br>Station cargo, through the export scanner, no questions: <b>250</b>.<br>The trader at the dock: 300 if he's sober.<br>The red ships: 500 and they want the map. Don't give them the map.<br>The lizards: won't touch it. Say it's blasphemy. Say the worm is holy.<br><br>Crates go out on the dark of the storm. Strip lights on for ten minutes, no longer.<br><br><b>DO NOT SAMPLE THE CARGO.</b> We lost Marek to it. He's not dead. He just sits by the water and smiles.")),
    c: den(o("/obj/structure/chair/stool", {})),
    s: dirt(PAN, "/obj/structure/barricade/sandbags"),
    u: dirt(PAN, "/obj/structure/fluff/beach_umbrella/syndi", o("/obj/structure/chair/stool", { name: "lookout's stool" })),
    T: dirt(PAN, THUMPER),
  });
  // Lit, when anybody was home
  cache.put(4, 2, "/obj/item/flashlight/lantern");
  L.claimDraft(cache);
  L.claim(kx - 6, ky - 2, kx + 6, ky + 4);
}

/** A mesa with a slot down into it, and a room at the bottom of the slot: the one place on Saffra to sit out a
 *  storm, or a worm */
function shelter(L: Land, cx: number, cy: number) {
  const g = L.g;
  // The slot: in at the south foot of the mesa, and never straight for long, so the wind can't follow
  const turns: [number, number][] = [[cx, cy - 3], [cx, cy - 5], [cx + 3, cy - 5], [cx + 3, cy - 8], [cx + 1, cy - 8], [cx + 1, cy - 15]];
  for (let k = 0; k + 1 < turns.length; k++) {
    L.line(...turns[k], ...turns[k + 1], (x, y) => {
      const [tx, ty] = [Math.round(x), Math.round(y)];
      if (!L.inside(tx, ty)) return;
      g.clearObjs(tx, ty);
      g.setTurf(tx, ty, FLAGS);
      g.setArea(tx, ty, AREA);
      L.lock[L.i(tx, ty)] = 1;
    });
  }
  const room = new Draft(g, cx - 4, cy - 2, [
    "RRRRRRRRR",
    "Rb_r_K_dR",
    "R___t___R",
    "Rb_f__s_R",
    "RRRR_RRRR",
  ], "the storm shelter");
  const in_ = (turf: string, ...objs: Obj[]): Legend => ({ turf, area: CAVE, clear: true, objs });
  room.lay({
    R: { turf: STONE, area: CAVE, clear: true },
    _: in_(FLAGS),
    b: in_(PLANKS, "/obj/structure/bed", "/obj/item/bedsheet/brown"),
    r: in_(FLAGS, "/obj/structure/rack", at("/obj/item/shovel", -4, 2), at("/obj/item/pickaxe", 4, 0), "/obj/item/storage/bag/ore", "/obj/item/flashlight/lantern"),
    K: in_(FLAGS, named("/obj/structure/closet/crate/internals", "storm stores"), "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/storage/box/donkpockets", "/obj/item/storage/firstaid/regular", "/obj/item/clothing/mask/bandana/gold", "/obj/item/clothing/mask/bandana/gold", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare"),
    d: in_(FLAGS, named("/obj/structure/reagent_dispensers/watertank", "cistern", "A tank somebody carried here in pieces and welded up in the dark. What the dew collectors on the mesa make runs down a pipe into it.")),
    t: in_(PLANKS, "/obj/structure/table/wood", at("/obj/item/candle", 7, 6), paper("carved into the table", "STORM: stay in. It passes in a minute or two and the dunes are orange after.<br>WORM: stay in. It will not come onto rock. It forgets you in a while.<br>BOTH: you should have stayed home.<br><br>Leave the stores as you found them. Somebody left them for you.")),
    f: in_(FLAGS, "/obj/structure/bonfire"),
    s: in_(PLANKS, o("/obj/structure/chair/stool", {})),
  });
  L.claimDraft(room);
  // The way in, marked for whoever is running
  const [mx, my] = turns[turns.length - 1];
  L.add(mx, my + 3, o("/obj/structure/sign/warning/securearea", { name: "SHELTER", desc: "An arrow, and the word, on a board wedged into the mouth of the slot.", pixelX: -10 }));
  for (const [dx, dy] of [[-1, 0], [2, 1]]) if (L.open(mx + dx, my + dy) && !L.locked(mx + dx, my + dy)) L.add(mx + dx, my + dy, CAIRN);
}

/** Where the goldgrubs live, and the gold they haven't eaten yet */
function burrows(L: Land, cx: number, cy: number) {
  const g = L.g;
  const D = L.D;
  const dig = (x: number, y: number, r: number) => {
    for (let ty = Math.floor(y - r); ty <= Math.ceil(y + r); ty++) {
      for (let tx = Math.floor(x - r); tx <= Math.ceil(x + r); tx++) {
        if (!L.inside(tx, ty) || Math.hypot(tx - x, ty - y) > r || !L.closed(tx, ty)) continue;
        g.setTurf(tx, ty, SLICK);
        g.setArea(tx, ty, CAVE);
        L.lock[L.i(tx, ty)] = 1;
      }
    }
  };
  // Three chambers, and the runs between them and out to the sand: grubs dig like a drunk walks
  const rooms: [number, number][] = [[cx - 6 + D.int(-1, 1), cy + 2 + D.int(-1, 1)], [cx + 5 + D.int(-1, 1), cy - 2 + D.int(-1, 1)], [cx + D.int(-1, 1), cy + 4]];
  const a = D.next() * 6.28;
  const mouths: [number, number][] = [[cx + Math.cos(a) * 19, cy + Math.sin(a) * 15], [cx - Math.cos(a + 0.9) * 19, cy - Math.sin(a + 0.9) * 15]];
  const runs: [[number, number], [number, number]][] = [[mouths[0], rooms[1]], [rooms[1], rooms[2]], [rooms[2], rooms[0]], [rooms[0], mouths[1]], [rooms[1], [cx + 2, cy - 6]]];
  runs.forEach(([p, q], k) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    L.line(...p, ...q, (x, y, t) => {
      const m = Math.sin(t * len * 0.5 + k) * 1.6 * Math.sin(t * Math.PI);
      dig(x - ((q[1] - p[1]) / len) * m, y + ((q[0] - p[0]) / len) * m, 0.8);
    });
  });
  for (const [x, y] of rooms) for (let k = 0; k < 6; k++) dig(x + D.int(-2, 2), y + D.int(-1, 1), 1.5);
  // Gold in the walls of the chambers: what they haven't got to yet
  const ores = ["gold", "gold", "gold", "gold", "gold", "gold", "gold", "uranium", "diamond", "silver"];
  let laid = 0;
  for (let tries = 0; tries < 400 && laid < ores.length; tries++) {
    const [rx, ry] = D.pick(rooms);
    const [x, y] = [rx + D.int(-5, 5), ry + D.int(-4, 4)];
    if (!L.closed(x, y) || L.t(x, y) === RIM || L.locked(x, y)) continue;
    if (![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g.getArea(x + dx, y + dy) === CAVE)) continue;
    g.setTurf(x, y, VEIN(ores[laid++]));
  }
  const free = (x: number, y: number) => g.getArea(x, y) === CAVE && L.open(x, y) && L.bare(x, y);
  const place = (near: [number, number], ...objs: Obj[]) => {
    for (let tries = 0; tries < 80; tries++) {
      const [x, y] = [near[0] + D.int(-2, 2), near[1] + D.int(-2, 2)];
      if (!free(x, y)) continue;
      L.add(x, y, ...objs);
      return;
    }
    L.add(near[0], near[1], ...objs);
  };
  for (const r of [rooms[0], rooms[0], rooms[1], rooms[2]]) place(r, "/mob/living/simple_animal/hostile/asteroid/goldgrub");
  // The prospector, at the end of the one run that goes nowhere
  place([cx + 2, cy - 6], REMAINS, "/obj/item/pickaxe/drill", o("/obj/item/stack/sheet/mineral/gold", { amount: 8 }), "/obj/item/flashlight/lantern", paper("prospector's tally", "<b>Day 1.</b> Colour in the pan. Gold, and plenty, in the red mesa.<br><b>Day 2.</b> Found out what else likes gold. Fat grey things the size of a dog. They eat the ore, squeal and run.<br><b>Day 3.</b> One ran out onto the sand and something took it, sand and all. I am staying on the rock.<br><b>Day 5.</b> They have eaten the vein out behind me and the roof with it. Lamp's low.<br><br>If you want the gold, it's in them."));
  place(rooms[1], named("/obj/structure/closet/crate/miningcar", "ore sledge", "A mine car with its wheels taken off and runners bolted on, to drag over sand."), o("/obj/item/stack/ore/gold", { amount: 6 }));
}

/** The bones of a great worm: ribs like the frames of a ship, and somebody who came to take a tooth */
function bones(L: Land, cx: number, cy: number) {
  const D = L.D;
  const g = L.g;
  const lay = (x: number, y: number, ...objs: Obj[]) => {
    g.clearObjs(x, y);
    g.setTurf(x, y, SAND);
    g.setArea(x, y, AREA);
    L.add(x, y, ...objs);
    L.lock[L.i(x, y)] = 1;
  };
  // It lies head to the east, as if it died going downwind, with one bend in it: the spine whole from the skull to
  // the tail, and a pair of ribs to every second knuckle of the trunk. Some have fallen, and lie as shards
  const sag = (x: number) => (x < cx - 5 ? -1 : 0);
  for (let x = cx - 15; x <= cx + 9; x++) {
    const y = cy + sag(x);
    if (x < cx - 12 && D.chance(0.35)) continue;
    lay(x, y, x < cx - 9 ? VERTEBRA_SMALL : VERTEBRA);
    if (x < cx - 8 || x > cx + 7 || (x - cx) % 2 === 0) continue;
    if (D.chance(0.85)) {
      lay(x, y + 1, RIB("l"));
      lay(x, y + 2, RIB_TOP("l"));
    } else lay(x, y + 1, o("/obj/item/stack/sheet/bone", { amount: 2 }));
    if (D.chance(0.85)) {
      lay(x, y - 2, RIB("r"));
      lay(x, y - 1, RIB_TOP("r"));
    } else lay(x, y - 2, o("/obj/item/stack/sheet/bone", { amount: 2 }));
  }
  const [sx, sy] = [cx + 10, cy + sag(cx + 9)];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) lay(sx + c, sy + 1 - r, SKULL(r, c));
  // The tooth hunter, who got it
  lay(sx + 3, sy - 1, o(REMAINS, { name: "tooth hunter", desc: "What is left of somebody in an explorer's suit, under the worm's jaw, with one arm stretched toward the rock they didn't reach." }), "/obj/item/kitchen/knife/wormtooth", "/obj/item/clothing/suit/hooded/explorer", "/obj/item/crowbar", paper("tooth hunter's note", "Got it. Took all day with a crowbar.<br><br>It's not a fossil. The bone's still greasy in the middle. This one died maybe ten years back, and it died <i>old</i>. So there are young ones.<br><br>The sand's humming. I've been hammering on a skull all day like a dinner gong.<br><br>Oh."));
  lay(sx + 4, sy + 1, named("/obj/structure/closet/crate/wooden", "tooth hunter's kit"), "/obj/item/hatchet", "/obj/item/reagent_containers/glass/beaker/waterbottle", "/obj/item/stack/sheet/animalhide/goliath_hide", "/obj/item/flashlight/flare");
}

/** Seven who took the spice together, to see where it led. They are still sitting there, on a table of rock */
function circle(L: Land, cx: number, cy: number) {
  const g = L.g;
  const on = (dx: number, dy: number, ...objs: Obj[]) => {
    const [x, y] = [cx + dx, cy + dy];
    g.clearObjs(x, y);
    g.setTurf(x, y, SLICK);
    g.setArea(x, y, AREA);
    L.add(x, y, ...objs);
    L.lock[L.i(x, y)] = 1;
  };
  const seats: [number, number][] = [[0, 3], [2, 2], [3, -1], [1, -3], [-1, -3], [-3, -1], [-2, 2]];
  seats.forEach(([dx, dy], k) => on(dx, dy, o(REMAINS, { name: "seated remains", desc: "Cross-legged, back straight, facing the bowl. Nothing has disturbed them. Nothing out here comes onto rock." }), "/obj/item/clothing/suit/hooded/chaplainsuit/monkfrock", SPICE, ...(k % 2 ? ["/obj/item/candle"] : [])));
  on(0, 0, named("/obj/structure/closet/crate/wooden", "offering bowl", "A crate lid set on stones for a table, and a crate under it. Everything they hadn't taken yet went into it."), ...spice(10), "/obj/item/reagent_containers/glass/bowl");
  on(0, -5, o(REMAINS, { name: "the one who wrote", desc: "A little apart from the ring, bent forward over a board on the knees." }), "/obj/item/pen", paper("what we saw", "<i>The handwriting starts neat and does not stay that way.</i><br><br>Seven of us, three handfuls each, at sunset. I am to write it down.<br><br>We see the four worlds and the thread between them. We see who strung them: tall, narrow, long in the hands. They made a garden to eat from and a cold room to sleep in and a sky to burn. And here, last, they made an <b>eye</b>.<br><br>The powder is not a mineral. It is what the old one under the sand leaves behind it. They bred the worm to make the powder, and they took the powder to see <i>ahead</i>, so that they would know when to wake.<br><br>We can see ahead now too. We see the ships coming. Red ones, grey ones, ones like bronze knives. We see flags going up on all four worlds and coming down again.<br><br>We see the sleepers in the white world open their eyes.<br><br>We are not going to get up. There is no need. It is all already"));
  // Stones stood at the four quarters by whoever chose the place
  for (const [dx, dy] of [[5, 0], [-5, 0], [0, 5], [-4, -4], [4, -4]]) if (L.open(cx + dx, cy + dy)) on(dx, dy, named(CAIRN, "standing stone", "A slab of the red rock, stood on end and wedged. There is one at each quarter of the table."));
  for (const [dx, dy] of [[1, 1], [-1, 0], [0, -1], [2, 0], [-1, 2]]) L.add(cx + dx, cy + dy, mark(`streak${(dx + dy + 4) % 3}`));
}

/** A house of stone with an eye over the door, on a terrace of the shield. Not all of its crates are crates */
function shrine(L: Land, cx: number, cy: number) {
  const statue = named("/obj/structure/statue/sandstone/venus", "figure in sandstone", "Tall, narrow, long in the hands. The face has been worn off by the wind, all but the eyes, which are inlaid with something blue.");
  const S = new Draft(L.g, cx - 8, cy - 5, [
    "..#############..",
    "..#c_m#_N_#M_C#..",
    "..#___d___d___#..",
    "..#_p_#_T_#_p_#..",
    "..###_#b_b#_###..",
    "....#__p_p__#....",
    "....#_______#....",
    "....#p_____p#....",
    "....####D####....",
    "...S...,,,...S...",
    ".......,,,.......",
    "...S...,,,...S...",
  ], "the shrine");
  const inside = (...objs: Obj[]): Legend => ({ turf: FLAGS, area: RUIN, clear: true, objs });
  const out = (...objs: Obj[]): Legend => ({ turf: FLAGS, area: AREA, clear: true, objs });
  S.lay({
    "#": { turf: BLOCK, area: RUIN, clear: true },
    _: inside(),
    ",": out(),
    d: inside(o("/obj/structure/mineral_door/sandstone", { name: "chapel door" })),
    D: inside(o("/obj/structure/mineral_door/sandstone", { name: "door under the eye", desc: "A slab of sandstone on a pivot. Over it an open eye is cut into the lintel, a hand across, and inlaid with blue." }), o(EYE, { pixelY: 10 })),
    S: out(statue),
    p: inside(statue),
    b: inside(named("/obj/item/reagent_containers/glass/bowl", "offering dish", "A shallow dish of fired clay with orange dust in the bottom.")),
    N: inside(named("/obj/structure/builders_pillar/saffra", "obelisk", "A pillar that gives off a little light. Four circles are cut into it round a fifth, and the one with the open eye is worn deepest.")),
    T: inside(named("/obj/structure/table/wood/fancy", "offering table", "A block of sandstone with a shallow dish worn into it. There is orange dust in the dish."), SPICE, SPICE, paper("tablet rubbing (orange world)", "<i>A rubbing in orange dust and spit, on the back of a cargo manifest.</i><br><br>Four circles round a fifth.<br>Here the fourth is cut deepest, the open eye: <b>sight</b>.<br><br>Under it the long thing with the round mouth, drawn again and again, and from its tail a line of dots that the small figures gather up and put to their faces. Above each figure that has done so, the eye, open.<br><br>And the fifth circle, the one in the middle of the others, that none of the four worlds is: on this stone alone it is not empty. There is a star in it, and beside the star a small square thing with rings round it, drawn in a different hand, much later, by somebody who had looked up and seen <b>the station</b>.")),
    c: inside(named("/obj/structure/closet/crate/goldcrate", "votive chest"), "/obj/item/coin/gold", "/obj/item/coin/gold", "/obj/item/coin/gold", "/obj/item/stack/sheet/mineral/gold"),
    C: inside(named("/obj/structure/closet/crate/silvercrate", "votive chest"), "/obj/item/coin/silver", "/obj/item/coin/silver", "/obj/item/coin/diamond", "/obj/item/clothing/glasses/sunglasses"),
    m: inside("/mob/living/simple_animal/hostile/mimic/crate"),
    M: inside("/mob/living/simple_animal/hostile/mimic/crate"),
  });
  // Somebody came for the chests before you did
  S.put(6, 6, o(REMAINS, { name: "remains of a pilgrim", desc: "Just inside the door, pointing the way out. Something with a lid took a piece out of the pack and the back together." }), "/obj/item/storage/backpack/satchel/explorer", "/obj/item/flashlight/lantern");
  S.put(8, 3, at("/obj/item/candle", -9, 8), at("/obj/item/candle", 9, 8));
  L.claimDraft(S);
}

// ================= small finds =================
function finds(L: Land) {
  const D = L.D;
  const g = L.g;
  /** Somewhere a thing this big fits: every tile of the right ground, bare, and no set piece's */
  const room = (w: number, h: number, ok: (t: string) => boolean, near?: [number, number, number]): [number, number] | null => {
    for (let tries = 0; tries < 500; tries++) {
      const x = near ? Math.round(near[0] + (D.next() - 0.5) * 2 * near[2]) : D.int(8, W - 8 - w);
      const y = near ? Math.round(near[1] + (D.next() - 0.5) * 2 * near[2]) : D.int(8, H - 8 - h);
      let fits = true;
      for (let dy = -1; dy <= h && fits; dy++) for (let dx = -1; dx <= w && fits; dx++) fits = !L.locked(x + dx, y + dy) && ok(L.t(x + dx, y + dy)) && L.bare(x + dx, y + dy);
      if (fits) return [x, y];
    }
    return null;
  };
  /** The same, but off by itself: not on a site's doorstep, and not beside another find */
  const found: [number, number][] = [];
  const alone = (ok: (t: string) => boolean, apart = 16): [number, number] | null => {
    for (let tries = 0; tries < 40; tries++) {
      const at_ = room(1, 1, ok);
      if (!at_) return null;
      if ([...Object.values(L.places), ...found].some(([px, py]) => Math.hypot(px - at_[0], py - at_[1]) < apart)) continue;
      found.push(at_);
      return at_;
    }
    return null;
  };
  const isSand = (t: string) => t === SAND;
  const soft = (t: string) => t === SAND || t === SHALLOW || t === PAN;
  const hard = (t: string) => t === SLICK || t === PAN;
  const hold = (x0: number, y0: number, w: number, h: number) => L.claim(x0, y0, x0 + w - 1, y0 + h - 1);

  // The scout flier that went for fuel: down between the rig and the strip, on glass of its own making
  const [rx, ry] = L.places.rig;
  const [sx, sy] = L.places.strip;
  const f = 0.45 + D.next() * 0.2;
  const wreck = room(5, 4, soft, [rx + (sx - rx) * f, ry + (sy - ry) * f, 9]);
  if (wreck) {
    const [x, y] = wreck;
    for (let dy = -1; dy <= 3; dy++) for (let dx = -1; dx <= 4; dx++) if (Math.hypot(dx - 1.5, (dy - 1) * 1.3) < 2.9 + D.next() * 0.6) g.setTurf(x + dx, y + dy, SINTER);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) L.add(x + c, y + 1 - r, THOPTER(r, c));
    L.add(x + 3, y, o(REMAINS, { name: "remains of a pilot", desc: "Propped against the skid with one leg splinted to a length of wing spar." }), "/obj/item/clothing/glasses/sunglasses", "/obj/item/flashlight/flare", paper("pilot's slate", `Oduya. Flier log, such as it is.<br><br>The strip is real. I saw the lights for ten minutes, the way they say. I also saw the storm, later than I should have. The wing went at two hundred feet.<br><br>Leg's broken. The crate isn't, which is funny. I can hear them thinking at the strip from here. They are counting, and not one of them is thinking of coming to look.<br><br>Brandt: the fuel is ${L.walk(x, y, "strip")} further ${L.bearing(x, y, "strip")} than I got. Sorry.`));
    L.add(x + 3, y + 2, named("/obj/structure/closet/crate", "sealed spice crate", "A charter crate, banded and wax-sealed. One corner is stove in and it has leaked a fan of orange onto the glass."), ...spice(3));
    L.add(x + 4, y + 2, mark("streak1"));
    hold(x - 1, y - 1, 6, 5);
  }

  // A survey rover, drowned in a dune. Its load says where the gold is
  const rover = room(2, 1, isSand);
  if (rover) {
    const [x, y] = rover;
    L.add(x, y, ROVER_L);
    L.add(x + 1, y, ROVER_R, "/obj/item/gps", "/obj/item/twohanded/binoculars", "/obj/item/stack/marker_beacon/ten", "/obj/item/reagent_containers/glass/beaker/waterbottle/large", paper("survey ticket", `<b>Mineral survey, traverse 6.</b><br><br>Assay of float in the wash: <b>gold</b>, heavy, and pitchblende with it. Source is the red mesa ${L.walk(x, y, "burrows")} to the <b>${L.bearing(x, y, "burrows")}</b>. The mesa is holed like a cheese: something lives in it.<br><br>Rover bogged to the axles in a slip face that was not there at breakfast. Walking back to the shelf along rock where I can.`));
    hold(x - 1, y - 1, 4, 3);
  }

  // Thumper posts, each on a pad of tamped clay out in the sand: one the rig's crew set, the others older
  for (const near of [[rx - 30, ry + 14, 6], [rx + 34, ry - 6, 8], undefined] as ([number, number, number] | undefined)[]) {
    const at_ = room(3, 3, isSand, near);
    if (!at_) continue;
    const [x, y] = at_;
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) if (dx === 1 || dy === 1 || D.chance(0.6)) g.setTurf(x + dx, y + dy, PAN);
    L.add(x + 1, y + 1, THUMPER);
    hold(x, y, 3, 3);
  }

  // Dew collectors on the skerries, where the night wind comes off the rock
  for (let k = 0; k < 6; k++) {
    const at_ = alone((t) => t === SLICK);
    if (at_) L.add(...at_, DEW), hold(...at_, 1, 1);
  }

  // Cairns with a word left under the top stone, for whoever comes after
  const words: [string, (x: number, y: number) => string][] = [
    ["note under a stone", (x, y) => `SHELTER: ${L.bearing(x, y, "shelter")}, ${L.walk(x, y, "shelter")}. Look for the split in the south face of the mesa and go in sideways. There is water.`],
    ["note under a stone", (x, y) => `Water and palms ${L.walk(x, y, "oasis")} to the ${L.bearing(x, y, "oasis")}. The old man there doesn't mind company. He doesn't mind anything any more.`],
    ["note under a stone", (x, y) => `If you are walking to the stone house in the ${L.bearing(x, y, "shrine")}: count the chests before you open one. Then count them again.`],
    ["note under a stone", (x, y) => `Big bones ${L.walk(x, y, "bones")} ${L.bearing(x, y, "bones")}. Teeth worth a fortune. Don't hammer.`],
    ["note under a stone", () => "Rock to rock. Never more than a hundred paces of sand without rock in sight. I have crossed this whole basin that way, twice."],
  ];
  for (const [name, text] of words) {
    const at_ = alone(hard);
    if (!at_) continue;
    L.add(...at_, CAIRN, paper(name, text(...at_)));
    hold(...at_, 1, 1);
  }

  // The carryall went away east, low, trailing three cables: what it dropped on the way
  const [fx, fy] = [RIG_X + RIG_W + 4, RIG_Y + RIG_H + 2];
  for (const [dx, dy, what] of [[3, 0, 0], [9, -2, 1], [15, -1, 2], [22, -3, 0], [28, -2, 1]] as const) {
    const [x, y] = [fx + dx, fy + dy + D.int(-1, 1)];
    if (!L.open(x, y) || L.locked(x, y) || !L.bare(x, y)) continue;
    if (what === 2) L.add(x, y, named("/obj/structure/closet/crate", "dropped spice crate", "A charter crate, half in the sand at the end of a long furrow. It fell from high enough to split."), SPICE, SPICE);
    else L.add(x, y, CABLE(what as 0 | 1));
    hold(x, y, 1, 1);
  }

  // Those who didn't find rock in time, and what they were carrying
  const lost: Obj[][] = [
    [REMAINS, "/obj/item/shovel", SPICE],
    [REMAINS, "/obj/item/storage/backpack/satchel/explorer", "/obj/item/reagent_containers/glass/beaker/waterbottle"],
    [REMAINS, "/obj/item/clothing/mask/bandana/gold", "/obj/item/flashlight/flare"],
    [REMAINS, "/obj/item/storage/bag/plants", SPICE, SPICE],
    [REMAINS, "/obj/item/pickaxe", "/obj/item/stack/ore/gold"],
    [REMAINS, "/obj/item/twohanded/binoculars"],
  ];
  for (const what of lost) {
    const at_ = alone((t) => t === SHALLOW || t === PAN, 12);
    if (at_) L.add(...at_, ...what), hold(...at_, 1, 1);
  }
}

// ================= the sand itself =================
/** Sand too thin to swim in. Round the foot of all rock the sand lies shallow, and so does any tongue of it too
 *  narrow for a worm to turn in: what is left is open sand, in seas wide enough to mean it */
function thin(L: Land) {
  const g = L.g;
  // Round the foot of the rock
  const foot: [number, number][] = [];
  for (let y = 4; y <= H - 3; y++) {
    for (let x = 4; x <= W - 3; x++) {
      if (!L.sand(x, y) || L.locked(x, y)) continue;
      // Not where the dune has climbed the rig's stern and her windward quarter: there the sand is as deep as anywhere
      if (x < RIG_X + 12 && x > RIG_X - 14 && y > RIG_Y + 5 && y < RIG_Y + RIG_H + 8) continue;
      let near = 9;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const t = L.t(x + dx, y + dy);
          if (t === SLICK || t === SINTER || t.startsWith("/turf/closed")) near = Math.min(near, Math.max(Math.abs(dx), Math.abs(dy)));
        }
      }
      if (near === 1 || (near === 2 && L.noise(x, y, 4, 600) > 0.62)) foot.push([x, y]);
    }
  }
  for (const [x, y] of foot) g.setTurf(x, y, SHALLOW);

  // Open sand is sand with room: every tile of it lies in some square of sand five across
  const K = 5;
  const sum = new Int32Array((W + 1) * (H + 1));
  for (let y = 1; y <= H; y++) for (let x = 1; x <= W; x++) sum[y * (W + 1) + x] = (L.sand(x, y) ? 1 : 0) + sum[(y - 1) * (W + 1) + x] + sum[y * (W + 1) + x - 1] - sum[(y - 1) * (W + 1) + x - 1];
  const full = (x: number, y: number) => x >= 1 && y >= 1 && x + K - 1 <= W && y + K - 1 <= H && sum[(y + K - 1) * (W + 1) + x + K - 1] - sum[(y - 1) * (W + 1) + x + K - 1] - sum[(y + K - 1) * (W + 1) + x - 1] + sum[(y - 1) * (W + 1) + x - 1] === K * K;
  const keep = new Uint8Array(W * H);
  for (let y = 1; y <= H; y++) for (let x = 1; x <= W; x++) if (full(x, y)) for (let dy = 0; dy < K; dy++) for (let dx = 0; dx < K; dx++) keep[L.i(x + dx, y + dy)] = 1;
  for (let y = 4; y <= H - 3; y++) for (let x = 4; x <= W - 3; x++) if (L.sand(x, y) && !keep[L.i(x, y)]) g.setTurf(x, y, SHALLOW);

  // And a pool of it cut off from the rest is no sea at all
  const seen = new Uint8Array(W * H);
  for (let y = 4; y <= H - 3; y++) {
    for (let x = 4; x <= W - 3; x++) {
      if (!L.sand(x, y) || seen[L.i(x, y)]) continue;
      const pool: [number, number][] = [[x, y]];
      seen[L.i(x, y)] = 1;
      for (let k = 0; k < pool.length; k++) {
        const [px, py] = pool[k];
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const [nx, ny] = [px + dx, py + dy];
          if (!L.sand(nx, ny) || seen[L.i(nx, ny)]) continue;
          seen[L.i(nx, ny)] = 1;
          pool.push([nx, ny]);
        }
      }
      if (pool.length < 110) for (const [px, py] of pool) g.setTurf(px, py, SHALLOW);
    }
  }

}

/** The first open sand a walker comes to north of the Teeth is open in earnest: room to the east of it, nothing
 *  standing in it but spice, and more sand a long stone's throw off */
function prove(L: Land) {
  const clean = (x: number, y: number) => L.sand(x, y) && !L.g.objsAt(x, y).some((a) => a.type !== MARK && a.type !== BLOOM);
  for (let tries = 0; tries < 200; tries++) {
    let found: [number, number] | null = null;
    for (let y = 61; y < 120 && !found; y++) for (let x = 21; x < 120 && !found; x++) if (L.sand(x, y) && !L.g.objsAt(x, y).length) found = [x, y];
    if (!found) break;
    const [x, y] = found;
    let clear = true;
    for (let dx = 0; dx <= 5 && clear; dx++) clear = clean(x + dx, y);
    let far = 0;
    for (let dy = -13; dy <= 13; dy++) for (let dx = -13; dx <= 13; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) >= 9 && L.sand(x + dx, y + dy)) far++;
    if (clear && far > 40) break;
    L.g.setTurf(x, y, SHALLOW);
  }
}

/** The spice. It comes up in blows, where what is under the sand comes up to breathe, and the wind lays it out to
 *  the east of each in a tail. A few lie by the rig, which is why the rig is there */
function blows(L: Land) {
  const D = L.D;
  // How deep in the sand a tile is: steps to the nearest tile that isn't sand
  const depth = new Uint8Array(W * H);
  for (let y = 1; y <= H; y++) for (let x = 1; x <= W; x++) depth[L.i(x, y)] = L.sand(x, y) ? 99 : 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < W * H; k++) {
      const n = pass ? W * H - 1 - k : k;
      if (!depth[n]) continue;
      const [x, y] = [(n % W) + 1, Math.floor(n / W) + 1];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const [nx, ny] = [x + dx, y + dy];
        const d = nx < 1 || ny < 1 || nx > W || ny > H ? 0 : depth[L.i(nx, ny)];
        if (d + 1 < depth[n]) depth[n] = d + 1;
      }
    }
  }
  const heads: [number, number][] = [];
  const far = (x: number, y: number, r: number) => heads.every(([hx, hy]) => Math.hypot(hx - x, hy - y) > r);
  const head = (zone: Zone, deep: number, apart: number) => {
    for (let tries = 0; tries < 300; tries++) {
      const [x, y] = [D.int(zone.x0, zone.x1), D.int(zone.y0, zone.y1)];
      if (depth[L.i(x, y)] < deep || L.locked(x, y) || !far(x, y, apart)) continue;
      // Not on the landing shelf's doorstep
      if (y < PAD_Y + PAD.height + 6 && Math.abs(x - PAD_X) < 40) continue;
      heads.push([x, y]);
      return;
    }
  };
  // Three within sight of the rig, then the rest wherever the sand is deep
  const [rx, ry] = L.places.rig;
  for (const z of [{ x0: rx - 30, y0: ry + 9, x1: rx - 8, y1: ry + 24 }, { x0: rx + 4, y0: ry + 12, x1: rx + 30, y1: ry + 24 }, { x0: rx - 34, y0: ry - 14, x1: rx - 22, y1: ry + 4 }]) head(z, 3, 14);
  for (let k = 0; k < 11; k++) head({ x0: 8, y0: 8, x1: W - 8, y1: H - 8 }, 4, 17);

  const bloom = (x: number, y: number, p: number) => {
    if (!L.sand(x, y) || L.locked(x, y) || !L.bare(x, y) || !D.chance(p)) return;
    L.add(x, y, BLOOM);
  };
  const stain = (x: number, y: number, v: number) => {
    if (L.inside(x, y)) L.orange[L.i(x, y)] = Math.max(L.orange[L.i(x, y)], v);
  };
  heads.forEach(([hx, hy], k) => {
    const size = 2.2 + D.next() * 1.6;
    // The head: thick with it
    L.blob(hx, hy, size, size * 0.85, 0.7, 700 + k * 7, (x, y, d) => {
      if (d >= 2.4) return;
      stain(x, y, d < 1 ? 1 : Math.max(0, 1 - (d - 1) / 1.4) * 0.8);
      bloom(x, y, d < 1 ? 0.5 : d < 1.7 ? 0.14 : 0.03);
    }, 1.6);
    // The tail: downwind, swinging a little, thinning as it goes
    const len = 12 + D.int(0, 12);
    const swing = (D.next() - 0.5) * 0.5;
    for (let t = 0; t <= len; t += 0.5) {
      const cx = hx + size * 0.6 + t;
      const cy = hy + Math.sin(t * 0.22 + k) * 1.6 + t * swing;
      const wide = (1.7 + size * 0.35) * (1 - (t / len) * 0.75);
      for (let y = Math.floor(cy - wide - 1); y <= Math.ceil(cy + wide + 1); y++) {
        const x = Math.round(cx);
        const off = Math.abs(y - cy) / wide + (L.noise(x, y, 3, 720 + k) - 0.5) * 0.7;
        if (off > 1) continue;
        stain(x, y, (1 - t / len) * (1 - off * 0.6) * 0.75);
        if (Number.isInteger(t)) bloom(x, y, 0.1 * (1 - t / len) + 0.015);
      }
    }
    // A lane the harvester crews staked across the tail, and never ran
    if (k < 3) {
      const lx = hx + Math.round(size) + 5 + k;
      for (let y = hy - 5; y <= hy + 5; y += 2) if (L.sand(lx, y) && L.bare(lx, y) && !L.locked(lx, y) && Math.hypot(lx - L.places.bones[0], (y - L.places.bones[1]) * 2) > 22) L.add(lx, y, STAKE);
    }
  });
  // And a bloom here and there in the open sand, alone
  for (let y = 4; y <= H - 3; y++) for (let x = 4; x <= W - 3; x++) if (depth[L.i(x, y)] >= 2) bloom(x, y, 0.0045);
}

// ================= how it looks =================
/** The dunes: where the crest of each runs, how high they stand hereabouts, and the light on them. The wind is
 *  from the west: a long slope up to each crest, and a slip face down its east side */
const SPAN = 9;
const CREST = 0.7;
function dune(L: Land, x: number, y: number) {
  const phase = (x + 2.6 * Math.sin(y / 7 + L.noise(x, y, 44, 7) * 5) + 7 * L.noise(x, y, 38, 9)) / SPAN;
  const t = phase - Math.floor(phase);
  const tall = Math.min(1, Math.max(0, (L.noise(x, y, 30, 11) - 0.38) / 0.14));
  return { phase, t, tall };
}
const hex = (r: number, gr: number, b: number) => `#${[r, gr, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

const rocky = (t: string) => t.startsWith("/turf/closed/mineral") || t === RIM;

/** Ore in the rock: a seam here and there, a few tiles long, and nothing on the face of it to say so */
function seams(L: Land) {
  const D = L.D;
  const total = ORES.reduce((n, [, w]) => n + w, 0);
  for (let y = 4; y <= H - 3; y++) {
    for (let x = 4; x <= W - 3; x++) {
      if (L.t(x, y) !== STONE || L.locked(x, y) || !D.chance(0.012)) continue;
      let roll = D.next() * total;
      const ore = (ORES.find(([, w]) => (roll -= w) < 0) ?? ORES[0])[0];
      let [sx, sy] = [x, y];
      for (let k = D.int(2, 6); k > 0; k--) {
        if (L.t(sx, sy) === STONE && !L.locked(sx, sy)) L.g.setTurf(sx, sy, VEIN(ore));
        const [dx, dy] = D.pick([[1, 0], [-1, 0], [0, 1], [0, -1]]);
        [sx, sy] = [sx + dx, sy + dy];
      }
    }
  }
}

/** How high each tile of rock stands: the foot of a mesa, its shoulder, or its top. The further into the rock,
 *  the higher, by steps as ragged as the rock is */
function tiers(L: Land): Uint8Array {
  const deep = new Uint8Array(W * H);
  for (let y = 1; y <= H; y++) for (let x = 1; x <= W; x++) deep[L.i(x, y)] = rocky(L.t(x, y)) ? 20 : 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < W * H; k++) {
      const n = pass ? W * H - 1 - k : k;
      if (!deep[n]) continue;
      const [x, y] = [(n % W) + 1, Math.floor(n / W) + 1];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const [nx, ny] = [x + dx, y + dy];
        if (nx < 1 || ny < 1 || nx > W || ny > H) continue;
        if (deep[L.i(nx, ny)] + 1 < deep[n]) deep[n] = deep[L.i(nx, ny)] + 1;
      }
    }
  }
  const tier = new Uint8Array(W * H);
  for (let y = 1; y <= H; y++) {
    for (let x = 1; x <= W; x++) {
      const d = deep[L.i(x, y)];
      if (!d) continue;
      const h = d + (L.noise(x, y, 5, 900) - 0.5) * 2.6;
      tier[L.i(x, y)] = h >= 6.4 ? 3 : h >= 2.9 ? 2 : 1;
    }
  }
  return tier;
}
const TIER_SHADE = ["", "#e6d2c0", "#f6ece2", ""];

function dress(L: Land) {
  const g = L.g;
  const D = L.D;
  const tier = tiers(L);
  for (let y = 1; y <= H; y++) {
    for (let x = 1; x <= W; x++) {
      const t = L.t(x, y);
      if (t === SAND) {
        const here = dune(L, x, y);
        const east = dune(L, x + 1, y);
        // A shadow down the slip face, two tiles deep, and the troughs a shade duller than the slopes
        const past = (here.t - CREST) * SPAN;
        const dark = Math.round(here.tall * (past >= 0 ? Math.max(0, 1 - past / 2.6) : 0) * 4) / 4;
        const low = Math.round(here.tall * (past >= 0 ? Math.min(1, past / 2.6) : Math.max(0, 1 - here.t / 0.3)) * 2) / 2;
        const or = Math.round(Math.min(1, Math.max(0, L.orange[L.i(x, y)] + (L.orange[L.i(x, y)] > 0.04 ? (L.noise(x, y, 1.6, 800) - 0.5) * 0.45 : 0))) * 5) / 5;
        const [r, gr, b] = [255 * (1 - 0.15 * dark - 0.03 * low) * (1 - 0.03 * or), 255 * (1 - 0.22 * dark - 0.045 * low) * (1 - 0.3 * or), 255 * (1 - 0.37 * dark - 0.09 * low) * (1 - 0.64 * or)];
        if (dark > 0 || low > 0 || or > 0) g.setTurf(x, y, SAND, { color: hex(r, gr, b) });
        const crest = Math.floor(east.phase - CREST) > Math.floor(here.phase - CREST);
        if (crest && here.tall > 0.3 && L.sand(x + 1, y)) {
          // Which way the crest goes as it runs north: with it, the drawing that leans that way
          const north = dune(L, x, y + 1);
          const lean = -(north.phase - here.phase) / Math.max(0.02, east.phase - here.phase);
          L.add(x + 1, y, mark(lean > 0.45 ? "crest_r" : lean < -0.45 ? "crest_l" : "crest"));
        } else if (here.tall < 0.5 && D.chance(0.09)) L.add(x, y, mark(`ripple${D.int(0, 1)}`));
        if (or >= 0.2 && D.chance(or * 0.6)) L.add(x, y, mark(`streak${D.int(0, 2)}`));
        continue;
      }
      const variant = VARIANTS[t];
      if (variant) {
        const k = D.int(0, variant[1] - 1);
        if (k) g.setTurf(x, y, t, { iconState: `${variant[0]}${k}` });
      }
      if (L.closed(x, y)) {
        // Rock wears its caprock, and a cliff down each side that has no more rock beyond it
        if (!rocky(t)) continue;
        const mine = tier[L.i(x, y)];
        const more = (dx: number, dy: number) => !L.g.inside(x + dx, y + dy) || tier[L.i(x + dx, y + dy)] >= mine;
        const mask = (more(0, 1) ? 1 : 0) | (more(0, -1) ? 2 : 0) | (more(1, 0) ? 4 : 0) | (more(-1, 0) ? 8 : 0);
        const state = `mesa_${mask}${mask === 15 ? D.pick(["", "", "b", "b", "c", "d"]) : D.pick(["", "b"])}`;
        L.add(x, y, o(CAP, TIER_SHADE[mine] ? { iconState: state, color: TIER_SHADE[mine] } : { iconState: state }));
        continue;
      }
      if (t === WATER) continue;
      // Sand blown in over the edge of rock, glass, salt and steel. Clay and gravel have ragged edges of their own
      if (t !== SHALLOW && t !== PAN && t !== GRAVEL) {
        for (const [d, dx, dy] of [[NORTH, 0, 1], [SOUTH, 0, -1], [EAST, 1, 0], [WEST, -1, 0]]) {
          const n = L.t(x + dx, y + dy);
          if (n === SAND || n === SHALLOW) L.add(x, y, mark("drift", d));
        }
      }
      if (L.locked(x, y) || !L.bare(x, y)) continue;
      // What grows and lies about, each on its own ground
      if (t === PAN && D.chance(0.02)) L.add(x, y, D.pick(["/obj/structure/flora/ash/cacti", "/obj/structure/flora/ash/cacti", "/obj/structure/flora/ausbushes/stalkybush", "/obj/structure/flora/tree/dead"]));
      else if (t === GRAVEL && D.chance(0.07)) L.add(x, y, D.pick(["/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/stalkybush", "/obj/structure/flora/rock/pile", "/obj/structure/flora/tree/dead"]));
      else if (t === SLICK && D.chance(0.012)) L.add(x, y, o("/obj/structure/flora/rock/pile", { color: "#e0a070" }));
      else if (t === SHALLOW && D.chance(0.012)) L.add(x, y, D.pick<Obj>([o("/obj/structure/flora/rock/pile", { color: "#e0a070" }), "/obj/structure/flora/ash/cacti", o("/obj/item/stack/sheet/bone", { amount: 1 })]));
    }
  }
}
