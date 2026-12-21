// Isenmark (a departure, docs/2026-12-20-space.md): a frozen, wooded world, and on it Holdfast, three igloos of free
// settlers who speak only Sol Common. A glacier stands along the north, and a river comes out from under it, runs
// down past the village to the lake the settlers fish through the ice of, and on south past the landing field. The
// forest is thick to the west and south, and thins to drifts and wind-scoured rock in the north east. Holdfast lives
// off the land: a hunter's, an elder's and a fisher's igloo joined by tunnels of snow, round a fire that never goes
// out, with a smokehouse, a workshop built of their dropship's hull, a sweat house, a goat pen, a stall where they
// trade, and a wall of snow blocks to the windward. Tracks beaten in the snow, marked with poles, go to where the
// settlers go. Out in the snow (planet_isenmark_sites.ts) are the dropship that brought them, a bears' den, the
// survey post Nanotrasen gave up on, a hot spring, something the Syndicate dropped, and a barrow of ice that was old
// when the first tree here was a seed.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { PlanetGrid, fbm } from "./planet_builder";
import { ROCK, PLAIN_ROCK, PAD, PAD_X, PAD_Y, edges, named, o, paper, scatter, type Obj } from "./planet_parts";
import { Draft, at, many } from "./drafting";
import { pick, prob, rand } from "../util";
import { ice, soot, GLACIER_BLUE, BEAR, BLOCKS, CAIRN, CARVED_POST, DRIFT, FIELD_FLAG, FISH_RACK, FLARE_POT, FOX, FUR_BED, GLACIER, GOAT, HIDE_DOOR, HIDE_FRAME, HIDE_WALL, ICE_RIDGE, ICE_SHARD, IGLOO, LAMP, LOG_BENCH, NEST, PELT, PELT_BROWN, PIT, SLED, SLED_LOADED, SNOW_BLOCKS, STEAM, WAY_POLE, WIND_FENCE, WIND_FENCE_V, WOODPILE, add, area, ash, blackIce, clearing, deck, den, drift, earth, field, house, isIce, isLand, isSnow, lakeIce, onlyFlora, packed, patch, river, riverIce, rows, scour, sleeper, snow, track, wood } from "./planet_isenmark_parts";
import { discoveries, sites } from "./planet_isenmark_sites";
import { isenmarkMarks } from "./planet_isenmark_marks";

const FISH = "/obj/item/reagent_containers/food/snacks/icefish";
const HIDE = "/obj/item/stack/sheet/animalhide/generic";
const LANTERN = "/obj/item/flashlight/lantern";
const SPEAR = "/obj/item/twohanded/spear";
const TABLE = "/obj/structure/table/wood";
const CRATE = "/obj/structure/closet/crate/wooden";
const LOG = "/obj/item/grown/log/tree";
const PINE = "/obj/structure/flora/tree/pine";
const DEAD = "/obj/structure/flora/tree/dead";
const WOOD_WALL = "/turf/closed/wall/mineral/wood";
/** The middle of Holdfast, and the fire a little south of it */
const VX = 69;
const VY = 73;
const FIRE: [number, number] = [VX, VY - 2];
/** The ways out of the village: to the field, the lake, the woods and the river */
const GATES: [number, number][] = [[VX, VY - 17], [VX + 25, VY - 1], [VX - 25, VY], [VX + 12, VY + 16]];
/** The lake's middle and its reach */
const LX = 111;
const LY = 71;

export function buildIsenmark(g: PlanetGrid, seed: number) {
  edges(g, seed, "/turf/closed/indestructible/rock/snow", PLAIN_ROCK("tundra"));
  land(g, seed);
  scree(g, seed);
  const mouth = glacier(g, seed);
  const toRookery = lake(g, seed);
  rivers(g, seed, mouth);
  forest(g, seed);

  landingField(g, seed);
  holdfast(g, seed);
  fishingCamp(g);
  rookery(g, seed, toRookery);
  const found = sites(g, seed);

  // The tracks: field to fire, fire to lake and to the water hole, and out to where the settlers go
  track(g, [[PAD_X, PAD_Y + PAD.height + 1], [PAD_X + 1, PAD_Y + PAD.height + 5], GATES[0]], seed + 1, { wide: true });
  track(g, [GATES[1], [VX + 28, VY - 2], [LX - 12, LY]], seed + 2, { wide: true });
  waterHole(g, seed);
  const gateFor = ([x, y]: [number, number]) => GATES.reduce((a, b) => (Math.hypot(a[0] - x, a[1] - y) <= Math.hypot(b[0] - x, b[1] - y) ? a : b));
  track(g, [gateFor(found.ship), found.ship], seed + 4, { wide: true, poles: 8 });
  track(g, [gateFor(found.spring), found.spring], seed + 5, { poles: 9 });
  // Nobody walks to the barrow. Somebody did once, and the poles they set stop short of it at a cairn
  const [bx, by] = found.barrow;
  const [gx, gy] = gateFor(found.barrow);
  const short: [number, number] = [Math.round(gx + (bx - gx) * 0.72), Math.round(gy + (by - gy) * 0.72)];
  track(g, [[gx, gy], short], seed + 6, { broken: true, poles: 6 });
  if (isLand(g.getTurf(...short) ?? "") && onlyFlora(g, ...short)) {
    g.clearObjs(...short);
    add(g, ...short, named(CAIRN, "warning cairn", "A cairn at the end of the poles, with a broken spear laid across the top of it, point toward the village. It means: this far."), "/obj/item/candle");
  }
  // The company's track from the field to its post: beacons, most of them dark, and a rut the snow is taking back
  const corner: [number, number] = [found.post[0] < PAD_X ? PAD_X - PAD.dwidth - 4 : PAD_X + PAD.dwidth + 6, found.post[1] > PAD_Y + PAD.height ? PAD_Y + PAD.height + 3 : PAD_Y + 6];
  track(g, [corner, found.post], seed + 7, { broken: true });
  for (let i = 1; i < 9; i++) {
    const [x, y] = [Math.round(corner[0] + ((found.post[0] - corner[0]) * i) / 9), Math.round(corner[1] + ((found.post[1] - corner[1]) * i) / 9) + 1];
    if (isLand(g.getTurf(x, y) ?? "") && onlyFlora(g, x, y)) {
      g.clearObjs(x, y);
      g.add(x, y, "/obj/structure/marker_beacon", { name: "survey beacon", desc: "One of a line of Nanotrasen marker beacons between the landing field and the survey post. Its cell is nearly flat." });
    }
  }

  discoveries(g, (x, y) => Math.hypot(x - VX, (y - VY) * 1.4) > 34 && !(y < PAD_Y + PAD.height + 8 && Math.abs(x - PAD_X) < PAD.dwidth + 8));
  wildlife(g);
  isenmarkMarks(g);
}

// ---- the land ----
/** Drifts where the wind drops its snow, bare rock where it takes it, and outcrops standing out of both */
function land(g: PlanetGrid, seed: number) {
  for (let y = 4; y <= g.h - 3; y++) {
    for (let x = 4; x <= g.w - 3; x++) {
      if (g.getTurf(x, y) !== snow) continue;
      const h = fbm(x, y, 13, seed + 90);
      // The north east is open to the wind off the glacier
      const bare = fbm(x, y, 21, seed + 47) + ((x + y) / 280 - 0.5) * 0.35;
      if (h > 0.745) g.setTurf(x, y, ROCK("tundra"));
      else if (h > 0.715 || bare > 0.8) g.setTurf(x, y, scour);
      else {
        // The wind comes off the glacier from the north west, and lays its drifts in long streaks down the wind
        const along = (x - y) * 0.22;
        const across = x + y;
        if (fbm(x, y, 8, seed + 31) > 0.64 || fbm(along, across, 5, seed + 33) > 0.66) g.setTurf(x, y, drift);
      }
    }
  }
}

/** Scree at the foot of every rock face: frost-split stone, and the boulders that came down with it */
function scree(g: PlanetGrid, seed: number) {
  const foot: [number, number][] = [];
  for (let y = 4; y <= g.h - 3; y++) {
    for (let x = 4; x <= g.w - 3; x++) {
      if (!isSnow(g.getTurf(x, y)!)) continue;
      let near = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (g.getTurf(x + dx, y + dy)?.startsWith("/turf/closed")) near = Math.max(near, 3 - Math.max(Math.abs(dx), Math.abs(dy)));
      if (near && fbm(x, y, 3, seed + 95) > (near > 1 ? 0.48 : 0.68)) foot.push([x, y]);
    }
  }
  for (const [x, y] of foot) g.setTurf(x, y, scour);
}

/** The glacier along the north: a face of blue ice with cracks in it, shards fallen from it, and the cave the river
 *  comes out of. Returns where that is */
function glacier(g: PlanetGrid, seed: number): [number, number] {
  const front = (x: number) => Math.round(126 + (fbm(x, 3, 11, seed + 5) - 0.5) * 9);
  for (let x = 4; x <= g.w - 3; x++) {
    const f = front(x);
    for (let y = f - 4; y <= g.h - 3; y++) {
      if (y >= f) {
        g.clearObjs(x, y);
        // Crevasses: a walker can go a little way in along some of them
        const crack = Math.abs(fbm(x, y, 7, seed + 77) - 0.5) < 0.028 && y < g.h - 5;
        g.setTurf(x, y, crack ? blackIce : fbm(x, y, 9, seed + 78) > 0.6 ? GLACIER_BLUE : GLACIER);
        if (crack) g.setArea(x, y, den);
      } else {
        // What has come off the face lies in front of it
        const t = g.getTurf(x, y)!;
        if (!isLand(t)) continue;
        const n = fbm(x, y, 4, seed + 6);
        g.setTurf(x, y, n > 0.6 ? scour : n < 0.38 ? ice : drift);
        if (prob(y >= f - 2 ? 16 : 6)) g.add(x, y, ICE_SHARD);
      }
    }
  }
  const mx = 47;
  const my = front(mx);
  patch(g, mx, my + 3, 4.5, 4, seed + 8, (x, y) => {
    g.clearObjs(x, y);
    g.setTurf(x, y, riverIce);
    g.setArea(x, y, den);
  }, 0.3);
  // The Listening Place: the settlers come here to hear the ice move
  add(g, mx - 2, my + 4, LOG_BENCH);
  add(g, mx + 2, my + 5, named("/obj/item/candle", "offering candle", "Left in the mouth of the glacier, for whatever is under the ice."));
  add(g, mx + 1, my + 6, ICE_SHARD, paper("what the ice says", "<i>In Sol Common, cut small with the point of a knife into a strip of bark.</i><br><br>Sit. Put your ear to it.<br><br>That is the river, still running under.<br>That deeper one is the ice, walking. A hand a year. It was walking before the pines.<br><br>And that one, the slow one, like breath: the elder says it is the wind in the cracks.<br>The elder did not sit here as long as I did.<br><br><i>M.</i>"));
  add(g, mx - 1, my + 6, ICE_SHARD);
  return [mx, my];
}

/** The lake Holdfast fishes: grey ice with a ragged shore, black ice over the deep middle, an island, and ridges where
 *  the ice has cracked and shoved. Returns the bearing from its middle to the rookery, which moves round the far shore */
function lake(g: PlanetGrid, seed: number): number {
  const theta = (rand(-55, 60) * Math.PI) / 180;
  patch(g, LX, LY, 15.5, 14, seed + 5, (x, y, d) => {
    if (!onlyFlora(g, x, y) && d > 0.85) return;
    g.clearObjs(x, y);
    g.setArea(x, y, area);
    if (d > 0.86) return g.setTurf(x, y, fbm(x, y, 3, seed + 12) > 0.62 ? scour : snow);
    g.setTurf(x, y, d < 0.42 && fbm(x, y, 5, seed + 14) > 0.4 ? blackIce : lakeIce);
  }, 0.45);
  // The island, between the middle and the rookery: the hide is on it
  const [ix, iy] = [LX + Math.cos(theta) * 4.5, LY + Math.sin(theta) * 4];
  patch(g, ix, iy, 3.4, 2.8, seed + 15, (x, y, d) => {
    g.setTurf(x, y, d > 0.7 ? scour : snow);
    if (d < 0.75 && prob(30)) g.add(x, y, pick([PINE, DEAD, "/obj/structure/flora/rock/pile/icy", "/obj/structure/flora/grass/both"]));
  }, 0.4);
  // Pressure ridges, across the lake from north to south, west of the island: there are ways through
  let rx = LX - 3.5;
  for (let y = LY + 11; y >= LY - 11; y--) {
    rx += (fbm(7, y, 4, seed + 16) - 0.5) * 2.4;
    const x = Math.round(rx);
    if (!isIce(g.getTurf(x, y) ?? "") || g.objsAt(x, y).length) continue;
    if (fbm(3, y, 3, seed + 17) > 0.36) g.add(x, y, prob(70) ? ICE_RIDGE : ICE_SHARD);
    if (prob(35) && isIce(g.getTurf(x + 1, y) ?? "")) g.add(x + 1, y, ICE_SHARD);
  }
  return theta;
}

/** The river: out of the glacier, south, east along the north of the village and into the lake; and out of the lake's
 *  south west corner, south past the landing field and off the edge of the map */
function rivers(g: PlanetGrid, seed: number, [mx, my]: [number, number]) {
  river(g, [[mx, my + 1], [mx - 1, 118], [mx + 1, 108], [mx - 1, 100], [mx + 3, 95.5], [60, 95], [76, 96], [90, 95], [96, 90], [99.5, 84], [102, 80]], 2.6, seed + 20);
  river(g, [[103, 63], [99.5, 58], [97, 51], [97.5, 40], [96.6, 28], [97.6, 16], [97, 4]], 2.2, seed + 21);
  // Rapids, frozen as they fell
  for (const [x, y] of [[mx, 112], [68, 95], [97, 45]] as const) for (let dx = -2; dx <= 2; dx++) for (let dy = -1; dy <= 1; dy++) if (g.getTurf(x + dx, y + dy) === riverIce && prob(40)) g.add(x + dx, y + dy, ICE_SHARD);
}

/** Pines, thick in the west and south and thin to nothing in the north east; what grows under them; stones on the
 *  bare rock, and the wind's own heaps on the drifts */
function forest(g: PlanetGrid, seed: number) {
  const wooded = (x: number, y: number) => fbm(x, y, 16, seed + 13) + 0.2 * (1 - x / g.w) + 0.12 * (1 - y / g.h) - 0.1;
  scatter(g, isSnow, (x, y) => (wooded(x, y) > 0.56 ? 0.38 : wooded(x, y) > 0.5 ? 0.13 : 0.01) * (g.getTurf(x, y) === drift ? 0.4 : 1), () => pick([PINE, PINE, PINE, PINE, DEAD]));
  scatter(g, isSnow, (x, y) => (wooded(x, y) > 0.5 ? 0.1 : 0.02), () => pick(["/obj/structure/flora/grass/both", "/obj/structure/flora/grass/brown", "/obj/structure/flora/grass/green", "/obj/structure/flora/bush", "/obj/structure/flora/bush", "/obj/structure/flora/stump"]));
  scatter(g, (t) => t === scour, () => 0.09, () => pick(["/obj/structure/flora/rock/icy", "/obj/structure/flora/rock/pile/icy", "/obj/structure/flora/rock/pile/icy"]));
  scatter(g, (t) => t === snow, (x, y) => (wooded(x, y) < 0.42 ? 0.012 : 0), () => pick(["/obj/structure/flora/rock/icy", "/obj/structure/flora/rock/pile/icy", DEAD, "/obj/structure/flora/grass/brown"]));
  scatter(g, (t) => t === drift, () => 0.14, () => o(DRIFT, { iconState: pick(["drift", "drift2", "drift3"]) }));
}

// ---- the landing field ----
/** Packed snow, not plating: the village stamps it flat after every storm, rakes ash into it in a ring and a mark
 *  for the middle, and keeps flags and flare pots round its edge. Nothing stands on the field itself */
function landingField(g: PlanetGrid, seed: number) {
  const x0 = PAD_X - PAD.dwidth;
  const y0 = PAD_Y;
  const [w, h] = [PAD.width, PAD.height];
  for (let y = y0 - 4; y < y0 + h + 4; y++) {
    for (let x = x0 - 5; x < x0 + w + 4; x++) {
      if (!g.inside(x, y) || x < 4 || y < 4) continue;
      const [lx, ly] = [x - x0, y - y0];
      const inField = lx >= 0 && ly >= 0 && lx < w && ly < h;
      if (!inField) {
        // The ground round it: trodden near the edge, the land's own further out
        const out = Math.max(-lx, lx - w + 1, -ly, ly - h + 1);
        if (out > 2 && fbm(x, y, 4, seed + 60) > 0.45) continue;
        if (isIce(g.getTurf(x, y)!)) continue;
        g.clearObjs(x, y);
        g.setTurf(x, y, out === 1 || fbm(x, y, 3, seed + 61) > 0.5 ? packed : snow);
        g.setArea(x, y, area);
        continue;
      }
      g.clearObjs(x, y);
      g.setArea(x, y, area);
      const r = Math.hypot(lx - (w - 1) / 2, ly - (h - 1) / 2);
      const edge = Math.min(lx, ly, w - 1 - lx, h - 1 - ly);
      const ring = edge === 2 && (lx + ly) % 5 !== 0;
      const target = Math.abs(r - 8) < 0.55 || ((Math.abs(lx - (w - 1) / 2) < 1 || Math.abs(ly - (h - 1) / 2) < 1) && r > 9 && r < 13) || r < 1.2;
      const burnt = edge > 3 && r > 3 && fbm(x, y, 5, seed + 62) > 0.72;
      g.setTurf(x, y, ring || target ? ash : burnt ? soot : edge === 0 && fbm(x, y, 3, seed + 63) > 0.5 ? snow : field);
    }
  }
  g.add(PAD_X, PAD_Y + PAD.dheight, "/obj/docking_port/stationary", { id: "isenmark_pad", name: "Isenmark landing field", dir: NORTH, ...PAD });
  // Flare pots at the corners and the middle of each side, flags between them
  const [xa, xb, ya, yb] = [x0 - 1, x0 + w, y0 - 1, y0 + h];
  for (const [x, y] of [[xa, ya], [xb, ya], [xa, yb], [xb, yb], [PAD_X - 4, ya], [PAD_X + 4, yb], [PAD_X - 4, yb], [xa, y0 + h / 2], [xb, y0 + h / 2]]) g.add(x, y, FLARE_POT);
  for (let x = x0 + 5; x < x0 + w - 2; x += 6) for (const y of [ya, yb]) if (!g.objsAt(x, y).length && Math.abs(x - PAD_X) > 1) g.add(x, y, FIELD_FLAG);
  for (let y = y0 + 4; y < y0 + h - 2; y += 6) for (const x of [xa, xb]) if (!g.objsAt(x, y).length) g.add(x, y, FIELD_FLAG);
  // The wind fence along the windward side, and what it has made the wind drop
  for (let y = y0 + 1; y < y0 + h - 1; y++) {
    if (y % 9 === 4) continue;
    g.add(xa - 2, y, WIND_FENCE_V);
    for (const dx of [-3, -4]) {
      if (!isLand(g.getTurf(xa + dx, y) ?? "")) continue;
      g.setTurf(xa + dx, y, drift);
      if (prob(45)) g.add(xa + dx, y, DRIFT, { iconState: pick(["drift", "drift2", "drift3"]) });
    }
  }
  // The way up to the village: no rock in it, so the gate can be seen from the field
  clearing(g, PAD_X - 13, yb + 1, 24, 6, seed + 64, 1);
  // The fieldkeeper's lean-to, north of the field beside the track: somewhere to wait for a ship out of the wind
  const k = new Draft(g, PAD_X - 11, yb + 2, rows("hhhhh.", "h,,,,.", "h,,,,p"), "the fieldkeeper's lean-to");
  k.lay({ h: { turf: packed, clear: true, objs: [HIDE_WALL] }, ",": { turf: packed, clear: true }, p: { turf: packed, clear: true, objs: [FLARE_POT] } });
  k.lay({
    b: LOG_BENCH,
    s: [SLED, o("/obj/item/stack/sheet/mineral/wood", { amount: 10 })],
    c: [named(CRATE, "fieldkeeper's box", "Kept at the field for whoever has the watch."), "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/storage/box/matches", "/obj/item/twohanded/binoculars", "/obj/item/reagent_containers/food/snacks/sausage", "/obj/item/bikehorn/airhorn"],
    r: [o("/obj/item/shovel", { name: "ash rake", desc: "A shovel that has spent six winters spreading ash on a landing field." }), o("/obj/item/reagent_containers/glass/bucket", { name: "ash bucket" })],
  }, rows("......", ".bb.c.", "..s.r."), "the lean-to's things");
  g.add(PAD_X + 3, yb + 3, CARVED_POST);
  g.add(PAD_X + 6, yb + 4, "/obj/structure/statue/snow/snowman", { name: "snowman", desc: "Built at the end of the track, facing the landing field. It has a pilot's cap of bark. It is waving." });
}

// ---- Holdfast ----
function holdfast(g: PlanetGrid, seed: number) {
  // The yard: trees and rock off it, snow trodden hard round the fire and thinner toward the edges
  patch(g, VX, VY, 27, 19, seed + 30, (x, y, d) => {
    g.clearObjs(x, y);
    g.setArea(x, y, area);
    const t = g.getTurf(x, y)!;
    if (isIce(t)) return;
    const near = Math.hypot(x - FIRE[0], y - FIRE[1]);
    g.setTurf(x, y, near < 5.5 || (d < 0.8 && fbm(x, y, 4, seed + 31) > 0.52) ? packed : snow);
  }, 0.25);
  // The windbreak: a wall of snow blocks round the north and west, where the wind comes off the glacier, with the
  // drifts it has caught on its far side. There are gaps for the river track, the west track and the lake track
  for (let deg = 14; deg <= 206; deg += 0.4) {
    if ((deg > 54 && deg < 62) || (deg > 174 && deg < 187)) continue;
    const a = (deg * Math.PI) / 180;
    const [x, y] = [Math.round(VX + Math.cos(a) * 24.4), Math.round(VY + Math.sin(a) * 16.4)];
    g.clearObjs(x, y);
    g.setTurf(x, y, BLOCKS);
    for (const k of [1.4, 2.6, 3.6]) {
      const [dx, dy] = [Math.round(VX + Math.cos(a) * (24.4 + k)), Math.round(VY + Math.sin(a) * (16.4 + k))];
      if (!isLand(g.getTurf(dx, dy) ?? "") || (k > 2 && fbm(dx, dy, 3, seed + 32) < 0.5)) continue;
      g.setTurf(dx, dy, drift);
      if (!g.objsAt(dx, dy).length && prob(30)) g.add(dx, dy, DRIFT, { iconState: pick(["drift", "drift2", "drift3"]) });
    }
  }
  // Blocks cut and stacked where the wall is being raised
  for (const deg of [16, 52, 64, 172, 189, 204]) add(g, Math.round(VX + Math.cos((deg * Math.PI) / 180) * 23), Math.round(VY + Math.sin((deg * Math.PI) / 180) * 15), SNOW_BLOCKS);

  igloos(g);
  smokehouse(g);
  workshop(g);
  sweatHouse(g);
  stall(g);
  pen(g);
  fourthIgloo(g);
  yard(g);

  // The ways people walk: every door to the fire, the fire to every gate
  const doors: [number, number][] = [[57, 75], [69, 74], [81, 75], [58, 69], [79, 68], [88, 73], [69, 62], [59, 61]];
  doors.forEach((d, i) => track(g, [d, FIRE], seed + 40 + i));
  GATES.forEach((d, i) => track(g, [d, FIRE], seed + 50 + i, { wide: i < 2 }));
}

const IGLOO_PLAN = { "#": { turf: IGLOO, area: house, clear: true }, _: { turf: packed, area: house, clear: true } };
const flap = (name: string) => ({ turf: packed, area: house, clear: true, objs: [o(HIDE_DOOR, { name })] });

/** Three igloos in a row under the lee of the wall, the elder's in the middle and the largest, joined by tunnels so
 *  that nobody need go out in a storm. Each has a porch tunnel to the south with a hide across its mouth */
function igloos(g: PlanetGrid) {
  // The hunter's: what kills, and what is made of what was killed
  const hunter = new Draft(g, VX - 15, VY + 3, ["..###..", ".#___#.", "#_____#", "#______", "#_____#", ".#___#.", "..#_#..", "..#_#..", "..#D#.."], "the hunter's igloo");
  hunter.lay({ ...IGLOO_PLAN, D: flap("the hunter's igloo") });
  hunter.lay({
    p: PELT,
    q: PELT_BROWN,
    L: LAMP,
    b: [FUR_BED, sleeper()],
    k: [named(CRATE, "hunter's chest"), "/obj/item/gun/ballistic/rifle/boltaction", "/obj/item/ammo_box/a762", "/obj/item/ammo_box/a762", "/obj/item/restraints/legcuffs/bola", "/obj/item/restraints/legcuffs/bola", "/obj/item/restraints/legcuffs/beartrap", "/obj/item/restraints/legcuffs/beartrap", "/obj/item/twohanded/binoculars"],
    w: ["/obj/structure/rack", at(SPEAR, -6, 0), at(SPEAR, 0, 0), at("/obj/item/twohanded/bonespear", 6, 0), "/obj/item/kitchen/knife/butcher"],
    m: [TABLE, at(HIDE, -4, 4, { amount: 4 }), at("/obj/item/stack/sheet/sinew", 6, -2, { amount: 3 }), at("/obj/item/kitchen/knife/combat/survival", 0, -6)],
    t: [PELT_BROWN, named("/obj/item/clothing/head/helmet/skull", "bear skull", "The first bear the hunter took on Isenmark. It hangs by the door, and gets a nod on the way out."), "/obj/item/restraints/legcuffs/beartrap"],
    s: [PELT, "/obj/structure/chair/stool", "/obj/item/clothing/shoes/winterboots"],
    c: [PELT_BROWN, o("/obj/item/stack/sheet/bone", { amount: 4 }), "/obj/item/hatchet"],
  }, rows(".......", "..kwm..", ".b.p.t.", ".p.L.q.", ".q.p.s.", "..c.p..", ".......", "...q...", "......."), "the hunter's things");

  // The elder's: the Compact everyone put a mark to, the songs, the loom, and room for the village to sit
  const elder = new Draft(g, VX - 4, VY + 2, ["...###...", ".##___##.", ".#_____#.", "#_______#", "_________", "#_______#", ".#_____#.", ".##___##.", "...#_#...", "...#_#...", "...#D#..."], "the elder's igloo");
  elder.lay({ ...IGLOO_PLAN, D: flap("the elder's igloo") });
  elder.lay({
    p: PELT,
    q: PELT_BROWN,
    L: [PELT, LAMP],
    b: [FUR_BED, sleeper()],
    c: [PELT_BROWN, "/obj/structure/chair/stool"],
    k: [named(CRATE, "elder's chest"), "/obj/item/instrument/accordion", "/obj/item/storage/fancy/candle_box", "/obj/item/toy/cards/deck", "/obj/item/reagent_containers/food/drinks/bottle/vodka", "/obj/item/claim_flag/settlers", "/obj/item/claim_flag/settlers", "/obj/item/radio/off"],
    B: "/obj/structure/bookcase/random",
    w: [named("/obj/structure/loom", "loom", "Goat wool goes in. Everything Holdfast wears that isn't fur comes out.")],
    m: [TABLE, at("/obj/item/pen", 8, 4), at("/obj/item/candle", -8, 6), paper("the Holdfast Compact", "<i>Written in Sol Common, in three different hands.</i><br><br><center><b>THE HOLDFAST COMPACT</b></center><br>We came on the <i>Ansgar's Promise</i> and we burned the last of her plasma setting her down, so that none of us could change our minds.<br><br><b>One.</b> Nobody owns the land. Nobody sells it. Not to the company, not to the lizards, not for any price.<br><b>Two.</b> The fire in the middle does not go out. Whoever sees it low feeds it.<br><b>Three.</b> What is hunted is shared. What is traded is shared. What is found in the barrow stays in the barrow.<br><b>Four.</b> Strangers are fed once. After that they work or they leave.<br><b>Five.</b> We speak the tongue of home. If the company wants to talk, the company can learn it.<br><br><i>Three marks, and under them a fourth, crossed out.</i>")],
    h: [named("/obj/structure/closet/crate/freezer", "medicine box", "What the dropship's sick bay had left, and what the elder has learned to make since."), "/obj/item/storage/firstaid/regular", "/obj/item/stack/medical/gauze", "/obj/item/stack/medical/bruise_pack", "/obj/item/reagent_containers/glass/bottle/charcoal", "/obj/item/reagent_containers/food/snacks/grown/mushroom/reishi"],
    y: [PELT, o("/obj/item/stack/sheet/cloth", { amount: 6 }), "/obj/item/bedsheet/brown"],
  }, rows(".........", "...kBw...", "..b.p.m..", ".p.c.c.h.", "..qcLcq..", ".y.c.c.p.", "..p.q.p..", "...p.p...", ".........", "....q....", "........."), "the elder's things");

  // The fisher's: lines, lanterns, and the lake's char on ice
  const fisher = new Draft(g, VX + 9, VY + 3, ["..###..", ".#___#.", "#_____#", "______#", "#_____#", ".#___#.", "..#_#..", "..#_#..", "..#D#.."], "the fisher's igloo");
  fisher.lay({ ...IGLOO_PLAN, D: flap("the fisher's igloo") });
  fisher.lay({
    p: PELT,
    q: PELT_BROWN,
    L: LAMP,
    b: [FUR_BED, sleeper()],
    k: [named("/obj/structure/closet/crate/freezer", "fisher's ice chest"), ...many(FISH, 5)],
    w: ["/obj/structure/rack", at(SPEAR, -5, 0), at("/obj/item/hatchet", 4, 2), LANTERN, LANTERN],
    m: [TABLE, at("/obj/item/kitchen/knife", -6, 2), at(FISH, 4, 4), at("/obj/item/reagent_containers/food/drinks/mug/coco", 8, -6)],
    t: [PELT_BROWN, o("/obj/item/reagent_containers/glass/bucket", { name: "bait bucket" }), o("/obj/item/stack/cable_coil", { name: "coil of fishing line", desc: "Wire from the dropship's looms, stripped fine. Nothing on Isenmark has broken it yet.", amount: 15 })],
    s: [PELT, "/obj/structure/chair/stool", "/obj/item/clothing/gloves/fingerless"],
    c: [PELT, "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/suit/hooded/wintercoat"],
  }, rows(".......", "..mwk..", ".t.p.b.", ".q.L.p.", ".s.p.q.", "..p.c..", ".......", "...q...", "......."), "the fisher's things");

  // The tunnels between them, a hide hung in each
  for (const [x0, name] of [[VX - 8, "the hunter's tunnel"], [VX + 5, "the fisher's tunnel"]] as const) {
    const t = new Draft(g, x0, VY + 7, ["####", "_D__", "####"], name);
    t.lay({ ...IGLOO_PLAN, D: flap(name) });
    t.put(3, 1, PELT_BROWN);
  }
}

const TIMBER = { H: { turf: WOOD_WALL, area: house, clear: true }, w: { turf: wood, area: house, clear: true } };
const woodDoor = (name: string) => ({ turf: wood, area: house, clear: true, objs: [o("/obj/structure/mineral_door/wood", { name })] });

/** Where the meat and the fish are smoked for the winter that is always here */
function smokehouse(g: PlanetGrid) {
  const d = new Draft(g, VX - 20, VY - 7, ["HHHHHHHHH", "HwwwwwwwH", "HwwwwwwwH", "Hwwwwwwwd", "HwwwwwwwH", "HwwwwwwwH", "HHHHHHHHH"], "the smokehouse");
  d.lay({ ...TIMBER, d: woodDoor("smokehouse") });
  d.lay({
    r: "/obj/machinery/smartfridge/drying_rack",
    f: [named("/obj/structure/bonfire/prelit", "smoke fire", "Green pine and juniper, kept smouldering and never let blaze."), "/obj/effect/decal/cleanable/ash"],
    s: "/obj/structure/kitchenspike",
    z: [named("/obj/structure/closet/crate/freezer", "winter meat"), ...many("/obj/item/reagent_containers/food/snacks/meat/slab/bear", 3), "/obj/item/reagent_containers/food/snacks/meat/slab/penguin", ...many("/obj/item/reagent_containers/food/snacks/meat/slab", 2), ...many("/obj/item/reagent_containers/food/snacks/sausage", 2)],
    t: [TABLE, at("/obj/item/kitchen/knife/butcher", -4, 2), at("/obj/item/reagent_containers/food/condiment/saltshaker", 8, 6), at("/obj/item/reagent_containers/food/condiment/saltshaker", 10, 0), at("/obj/item/storage/box/matches", 0, -8)],
    T: [TABLE, at("/obj/item/reagent_containers/food/snacks/sausage", -6, 4), at("/obj/item/reagent_containers/food/snacks/sausage", 0, 0), at(FISH, 6, -4)],
    b: [named("/obj/structure/fermenting_barrel", "brine barrel", "Char in salt and juniper. Give it a month.")],
    l: [...many(LOG, 4), "/obj/item/hatchet"],
    a: "/obj/effect/decal/cleanable/ash",
  }, rows(".........", ".rrr.s.z.", "...a.....", "..afa....", "...a.....", ".bl..tTs.", "........."), "the smokehouse's things");
  // Under its eaves: fish racks to the south, a stretching frame, and the store pit
  add(g, VX - 19, VY - 8, FISH_RACK);
  add(g, VX - 17, VY - 8, FISH_RACK);
  add(g, VX - 15, VY - 8, FISH_RACK);
  add(g, VX - 13, VY - 8, HIDE_FRAME);
  add(g, VX - 10, VY - 6, named(PIT, "store pit"), ...many("/obj/item/reagent_containers/food/snacks/grown/potato", 6), ...many("/obj/item/reagent_containers/food/snacks/grown/cabbage", 4), ...many("/obj/item/reagent_containers/food/snacks/grown/carrot", 4), ...many(FISH, 4), "/obj/item/reagent_containers/food/drinks/bottle/vodka", "/obj/item/seeds/potato", "/obj/item/seeds/cabbage");
}

/** The workshop: two walls of it are the dropship's hull plates, and so is everything in it that isn't wood */
function workshop(g: PlanetGrid) {
  const d = new Draft(g, VX + 11, VY - 8, ["TTTTGTTTHH", "TppppppwwH", "TppppppwwH", "dppppppwwH", "TppppppwwH", "TppppppwwH", "TTTHHHHHHH"], "the workshop");
  const plate = { turf: deck, area: house, clear: true };
  d.lay({ ...TIMBER, T: { turf: "/turf/closed/wall/mineral/titanium", area: house, clear: true }, p: plate, G: { ...plate, objs: ["/obj/structure/grille", "/obj/structure/window/shuttle"] }, d: { ...plate, objs: [o("/obj/machinery/door/airlock/titanium", { name: "workshop", desc: "The dropship's aft hatch, hung in a wall of her own plating. It still says CARGO on it." })] } });
  d.lay({
    a: [named("/obj/machinery/autolathe", "salvaged fabricator", "The dropship's fabricator, carried here on a sled and coaxed back to life. It is the most valuable thing in Holdfast, and the settlers know it.")],
    R: ["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/belt/utility", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/hatchet", "/obj/item/hatchet", "/obj/item/shovel", "/obj/item/shovel"],
    y: ["/obj/structure/rack", "/obj/item/pickaxe", "/obj/item/pickaxe", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner", LANTERN, "/obj/item/clothing/glasses/meson"],
    l: [named(CRATE, "timber and snow"), "/obj/item/stack/sheet/mineral/wood/fifty", "/obj/item/stack/sheet/mineral/wood/fifty", o("/obj/item/stack/sheet/mineral/snow", { amount: 50 }), o("/obj/item/stack/sheet/mineral/snow", { amount: 50 })],
    L: [named(CRATE, "ship's salvage"), "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/rods/fifty", "/obj/item/stack/cable_coil", "/obj/item/stack/sheet/mineral/titanium"],
    q: [named(CRATE, "furs"), "/obj/item/clothing/under/furs", "/obj/item/clothing/under/furs", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/head/ushanka", "/obj/item/clothing/neck/scarf", o("/obj/item/stack/sheet/leather", { amount: 6 })],
    W: ["/obj/structure/table/reinforced", at("/obj/item/wrench", -6, 4), at("/obj/item/screwdriver", 4, 6), at("/obj/item/stack/sheet/bone", 6, -4, { amount: 5 })],
    V: ["/obj/structure/table/reinforced", at("/obj/item/twohanded/bonespear", 0, 2), at("/obj/item/stack/sheet/sinew", -8, -6, { amount: 2 }), paper("what the fabricator wants", "<i>In Sol Common, with a drawing of the machine and an arrow.</i><br><br>It eats metal and glass and gives back tools. It will not eat bone. We tried.<br><br>Its cell is from the ship and holds less every winter. <b>Plasma</b> for the little generator, when a trader has it: that is worth ten furs, and say twelve.<br><br>Do not let the company's people see it. They will say it is theirs. Everything is theirs, to hear them.")],
    c: [named("/obj/structure/chair/comfy/shuttle", "pilot's seat", "Captain Solheim's seat, out of the dropship. Whoever is mending something sits in it."), PELT_BROWN],
    S: [named("/obj/machinery/power/port_gen/pacman", "little generator", "It runs the fabricator when there is plasma to give it, which is not often.")],
    E: [named("/obj/structure/shuttle/engine/propulsion/burst", "engine bell", "One of the dropship's thrusters, unbolted and dragged here. It makes a good forge hood."), "/obj/effect/decal/cleanable/ash"],
    h: ["/obj/machinery/space_heater"],
    o: "/obj/effect/decal/cleanable/oil",
  }, rows("..........", ".aRy...lL.", "..o.....q.", "....WV....", ".....c..h.", ".S.o...E..", ".........."), "the workshop's things");
  d.decal("p", rows("..........", ".pppppp...", ".p....p...", ".p....p...", ".p....p...", ".pppppp...", ".........."), "/obj/effect/turf_decal/stripes/line");
  // The sled yard, south of it: runners up for waxing, one loaded for the lake
  add(g, VX + 12, VY - 10, SLED);
  add(g, VX + 14, VY - 10, o(SLED_LOADED, { name: "loaded sled", desc: "Roped down and ready: hull plating from the dropship, for the workshop." }), o("/obj/item/stack/sheet/mineral/titanium", { amount: 6 }), o("/obj/item/stack/sheet/metal", { amount: 10 }));
  add(g, VX + 17, VY - 10, SLED);
  add(g, VX + 19, VY - 9, WOODPILE);
  add(g, VX + 20, VY - 9, WOODPILE);
  add(g, VX + 16, VY - 11, o("/obj/item/stack/sheet/sinew", { amount: 2 }), "/obj/item/hatchet");
}

/** The sweat house: stones on a fire, water on the stones, and then out into the snow */
function sweatHouse(g: PlanetGrid) {
  const d = new Draft(g, VX + 17, VY, ["HHHHH", "HwwwH", "HwwwH", "HwwwH", "HHdHH"], "the sweat house");
  d.lay({ ...TIMBER, d: woodDoor("sweat house") });
  d.lay({
    f: [named("/obj/structure/bonfire/prelit", "hot stones", "River stones on a bed of coals. Throw water on them and the room goes white."), STEAM],
    b: LOG_BENCH,
    B: [LOG_BENCH, "/obj/structure/fluff/beach_towel"],
    w: [o("/obj/item/reagent_containers/glass/bucket", { name: "water pail" }), STEAM],
    s: STEAM,
  }, rows(".....", ".bfB.", ".s.s.", ".b.w.", "....."), "the sweat house's things");
  add(g, VX + 21, VY - 1, o(DRIFT, { name: "rolled-in snow", desc: "A drift with the shapes of several people in it.", iconState: "drift2" }));
}

/** The stall by the south gate, where the track from the field comes in: hides behind it against the wind, and the
 *  tally of what Holdfast has and wants */
function stall(g: PlanetGrid) {
  const d = new Draft(g, VX - 5, VY - 14, rows(".hhhhhhhhh.", "L,b,,b,,,cL", ".TtUuV,,,,."), "the trading stall");
  d.lay({ h: { turf: packed, clear: true, objs: [HIDE_WALL] }, ",": { turf: packed, clear: true }, b: { turf: packed, clear: true, objs: [LOG_BENCH] }, L: { turf: packed, clear: true, objs: [FLARE_POT] }, c: { turf: packed, clear: true, objs: [named(CRATE, "trade goods"), o(HIDE, { amount: 6 }), o("/obj/item/stack/sheet/leather", { amount: 6 }), ...many("/obj/item/reagent_containers/food/snacks/sausage", 4), "/obj/item/clothing/under/furs", "/obj/item/clothing/head/ushanka"] }, T: { turf: packed, clear: true, objs: [TABLE, at(HIDE, -4, 4, { amount: 5 }), at("/obj/item/stack/sheet/leather", 6, -2, { amount: 5 })] }, t: { turf: packed, clear: true, objs: [TABLE, at(FISH, -6, 4), at(FISH, 2, 0), at("/obj/item/reagent_containers/food/snacks/sausage", 8, -6)] }, U: { turf: packed, clear: true, objs: [TABLE, at("/obj/item/twohanded/bonespear", 0, 2), at("/obj/item/stack/sheet/bone", 8, -6, { amount: 6 })] }, u: { turf: packed, clear: true, objs: [TABLE, at("/obj/item/clothing/head/ushanka", -4, 4), at("/obj/item/clothing/neck/scarf", 6, -4)] }, V: { turf: packed, clear: true, objs: [TABLE, at("/obj/item/pen", 10, 2), paper("trading tally", "<i>Scratched in Sol Common, with pictures beside each line for those who can't read it.</i><br><br><b>We have:</b> furs, leather, smoked meat, lake fish, bone work, timber.<br><b>We want:</b> metal, glass, medicine, seed that grows in the cold, plasma for the fabricator's cell.<br><b>We do not want:</b> money. Flags. Contracts.")] } });
}

/** The goats' pen: slats against the wind, a shelter of blocks, fodder under a hide */
function pen(g: PlanetGrid) {
  const d = new Draft(g, VX - 19, VY - 15, ["ffffffff", "v::::::v", "v::::::v", "v::::::G", "v::::::v", "ffffffff"], "the pen");
  const ground = { turf: earth, clear: true };
  d.lay({ ":": ground, f: { ...ground, objs: [WIND_FENCE] }, v: { ...ground, objs: [o(WIND_FENCE_V, { density: true })] }, G: { ...ground, objs: [o("/obj/structure/mineral_door/wood", { name: "pen gate" })] } });
  d.lay({
    g: GOAT,
    k: o(GOAT, { name: "Old Nan", desc: "The last goat that remembers the dropship. She has outlived two bears and holds a low opinion of the third." }),
    B: SNOW_BLOCKS,
    h: [named(SLED_LOADED, "fodder under a hide", "Cut grass and lichen, dried in the smokehouse loft, roped under a hide."), ...many("/obj/item/reagent_containers/food/snacks/grown/wheat", 5)],
    w: [o("/obj/item/reagent_containers/glass/bucket", { name: "meltwater pail" })],
    m: [o("/obj/item/reagent_containers/glass/bucket", { name: "milking pail" }), "/obj/structure/chair/stool"],
    s: PELT_BROWN,
  }, rows("........", ".BB..h..", ".sB.g...", "...k..w.", ".m..g...", "........"), "the pen's things");
}

/** The fourth igloo: begun, never roofed, and filling with snow. The fourth mark on the Compact is crossed out */
function fourthIgloo(g: PlanetGrid) {
  const d = new Draft(g, VX - 22, VY + 2, [".##..", "#__#.", "#___.", ".__#.", "..#.."], "the fourth igloo");
  d.lay({ "#": { turf: IGLOO, clear: true }, _: { turf: drift, clear: true } });
  d.put(1, 1, o(DRIFT, { iconState: "drift2" }));
  d.put(2, 2, named(CRATE, "what Marit left", "A chest with a mark burnt into the lid: the fourth mark, the one crossed out on the Compact. Nobody has moved it. Nobody has opened it either, to look at them."), "/obj/item/clothing/neck/scarf", "/obj/item/clothing/under/furs", "/obj/item/toy/figure/assistant", "/obj/item/camera", paper("note, pinned with a bone needle", "<i>In Sol Common.</i><br><br>I have sat at the glacier and I have listened and I know what I heard.<br><br>It is not the wind. There is a door in the ice, north of the lake or west of it, the poles go most of the way. Something behind it is breathing, slowly, the way the bears do in the deep of winter.<br><br>The Compact says what is in the barrow stays in the barrow. It does not say we may not look.<br><br>Don't feed the fire for me. I'll be back before it wants it.<br><br><i>M.</i>"));
  d.put(4, 2, SNOW_BLOCKS);
  d.put(3, 4, SNOW_BLOCKS);
  d.put(1, 3, o("/obj/item/hatchet", { name: "snow knife", desc: "For cutting blocks. Left standing in the last one cut." }));
}

/** The middle of the village: the fire and the flag, and what stands about between the houses */
function yard(g: PlanetGrid) {
  const [fx, fy] = FIRE;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) g.setTurf(fx + dx, fy + dy, dx || dy ? packed : earth);
  add(g, fx, fy, named("/obj/structure/bonfire/prelit", "the fire", "The fire in the middle of Holdfast. The Compact says it does not go out, and in all the winters since the landing it hasn't."));
  for (const [dx, dy, dir] of [[-2, 1, EAST], [-2, -1, EAST], [2, 1, WEST], [2, -1, WEST], [-1, -2, NORTH], [1, -2, NORTH], [0, 2, SOUTH]] as const) add(g, fx + dx, fy + dy, o(LOG_BENCH, { dir }));
  add(g, fx - 2, fy, "/obj/item/reagent_containers/food/snacks/soup/stew");
  add(g, fx + 3, fy - 2, WOODPILE);
  add(g, fx + 4, fy - 2, WOODPILE);
  add(g, fx + 4, fy - 3, named("/obj/structure/flora/stump", "chopping block"), "/obj/item/hatchet", LOG, LOG);
  // The flag, on its mound of packed snow north of the fire where every door can see it
  add(g, fx + 3, fy + 3, "/obj/structure/claim_flag/settlers");
  add(g, fx - 1, fy + 2, o(FOX, { name: "Ember", desc: "The village's fox. She sleeps closest to the fire." }), PELT_BROWN);
  add(g, fx - 5, fy + 3, named("/obj/structure/statue/snow/snowman", "snowman", "It has a spear of kindling, and somebody's second-best scarf."));
  // Hides stretching and fish drying, by the doors of those who see to them
  add(g, VX - 17, VY + 1, HIDE_FRAME);
  add(g, VX - 15, VY + 1, HIDE_FRAME);
  add(g, VX - 9, VY + 1, o(SLED, { name: "hunter's sled" }), "/obj/item/restraints/legcuffs/beartrap");
  add(g, VX + 14, VY + 1, FISH_RACK);
  add(g, VX + 15, VY + 1, FISH_RACK);
  add(g, VX + 8, VY + 1, o(SLED_LOADED, { name: "fisher's sled", desc: "Loaded for the lake: an ice chisel, lines, a lantern and a hide to sit on." }), LANTERN, "/obj/item/hatchet");
  add(g, VX + 4, VY + 3, LANTERN);
  add(g, VX - 3, VY + 1, WAY_POLE);
  add(g, GATES[0][0] - 2, GATES[0][1] + 1, FLARE_POT);
  add(g, GATES[0][0] + 3, GATES[0][1] + 1, FLARE_POT);
}

// ---- the lake ----
/** The fishing camp on the ice off the west shore: holes kept open, a windbreak of hides, a rack for the catch */
function fishingCamp(g: PlanetGrid) {
  const d = new Draft(g, LX - 11, LY - 3, rows("..hhh...", ".h...O..", ".h.b....", "...L..O.", ".O...r.."), "the fishing camp");
  for (let r = 0; r < d.h; r++) for (let c = 0; c < d.w; c++) {
    const [x, y] = d.xy(c, r);
    g.clearObjs(x, y);
    if (!isIce(g.getTurf(x, y)!)) g.setTurf(x, y, lakeIce);
  }
  d.lay({
    h: HIDE_WALL,
    O: "/obj/structure/ice_hole",
    b: [LOG_BENCH, PELT_BROWN, at(SPEAR, 4, 0), o("/obj/item/reagent_containers/glass/bucket", { name: "bait bucket" })],
    L: [LAMP, at(FISH, 8, -8)],
    r: [FISH_RACK],
  });
  d.put(2, 1, o(SLED, { name: "fisher's sled" }), named("/obj/structure/closet/crate/freezer", "the day's catch"), FISH, FISH, FISH);
  d.put(4, 2, "/obj/structure/chair/stool", "/obj/item/hatchet");
  d.put(6, 4, WAY_POLE);
  // A line of poles from the shore out to the camp, for the walk back in a whiteout
  for (let x = LX - 16; x < LX - 11; x += 2) if (!g.objsAt(x, LY + 1).length) g.add(x, LY + 1, WAY_POLE);
}

/** The village's water: a hole chopped in the river ice north of the wall */
function waterHole(g: PlanetGrid, seed: number) {
  const [gx, gy] = GATES[3];
  for (let y = gy + 2; y < gy + 14; y++) {
    if (g.getTurf(gx - 2, y) !== riverIce || g.getTurf(gx - 2, y + 1) !== riverIce) continue;
    track(g, [[gx, gy], [gx - 1, gy + 3], [gx - 2, y - 1]], seed + 3);
    add(g, gx - 2, y + 1, named("/obj/structure/ice_hole", "water hole", "Chopped through the river ice and chopped again every morning. The village drinks from it, and the char come up to it for the light."));
    add(g, gx - 1, y, o("/obj/item/reagent_containers/glass/bucket", { name: "water pail" }), "/obj/item/hatchet");
    add(g, gx - 3, y, o(SLED, { name: "water sled", desc: "A sled with a barrel lashed to it." }), "/obj/structure/reagent_dispensers/watertank");
    return;
  }
}

/** Penguins, on a world with no sea: a beach of bare rock on the far shore, nests of pebbles, and on the island a
 *  hide where somebody was watching them */
function rookery(g: PlanetGrid, seed: number, theta: number) {
  const [cx, cy] = [LX + Math.cos(theta) * 14, LY + Math.sin(theta) * 12.5];
  patch(g, cx, cy, 6.5, 6, seed + 70, (x, y, d) => {
    const t = g.getTurf(x, y)!;
    if (isIce(t) || t.startsWith("/turf/closed/indestructible")) return;
    g.clearObjs(x, y);
    g.setTurf(x, y, d < 0.75 || fbm(x, y, 3, seed + 71) > 0.45 ? scour : snow);
    g.setArea(x, y, area);
  }, 0.5);
  const here = { x0: Math.round(cx - 7), y0: Math.round(cy - 7), x1: Math.round(cx + 7), y1: Math.round(cy + 7) };
  const some = (n: number, ok: (t: string) => boolean, what: () => Obj) => {
    for (let i = 0; i < n; i++) {
      for (let tries = 0; tries < 50; tries++) {
        const [x, y] = [rand(here.x0, here.x1), rand(here.y0, here.y1)];
        if (!g.inside(x, y) || !ok(g.getTurf(x, y)!) || g.objsAt(x, y).length || Math.hypot(x - cx, y - cy) > 7.5) continue;
        add(g, x, y, what());
        break;
      }
    }
  };
  some(7, (t) => t === scour, () => NEST);
  some(5, (t) => t === scour, () => "/mob/living/simple_animal/pet/penguin/emperor");
  some(4, isIce, () => "/mob/living/simple_animal/pet/penguin/emperor");
  some(5, (t) => t === scour || isIce(t), () => "/mob/living/simple_animal/pet/penguin/baby");
  some(4, (t) => t === scour, () => "/obj/structure/flora/rock/pile/icy");
  some(3, isIce, () => o(FISH, { name: "dropped char", desc: "A fish on the ice with one bite out of it. Something was interrupted." }));

  // The hide on the island: a wall of blocks to watch over, and the watcher's notes
  const [ix, iy] = [Math.round(LX + Math.cos(theta) * 4.5), Math.round(LY + Math.sin(theta) * 4)];
  for (const [dx, dy] of [[1, 1], [1, 0], [1, -1]]) {
    g.clearObjs(ix + dx, iy + dy);
    g.setTurf(ix + dx, iy + dy, dy ? BLOCKS : snow);
  }
  add(g, ix + 1, iy, HIDE_WALL);
  for (const [dx, dy] of [[0, 0], [-1, 0], [0, 1], [0, -1]]) {
    g.clearObjs(ix + dx, iy + dy);
    g.setTurf(ix + dx, iy + dy, snow);
  }
  add(g, ix, iy, "/obj/structure/chair/stool", "/obj/item/camera", "/obj/item/twohanded/binoculars", paper("field notes", "<b>NT Xenobiology, field notes, Isenmark</b><br><br>Emperor penguins. Unmistakable. Breeding colony of forty or so, on a lake, on a planet with <i>no ocean</i> and nothing for them to eat that I can find.<br><br>They are not native. Neither are the pines. Neither, I am starting to think, is anything here: the bears, the foxes, the fish under the ice. Every one of them is an Earth species or close enough to pass.<br><br>Somebody stocked this world. Like a larder. Like a garden left to keep.<br><br>The settlers say there's a mound of ice out past the end of their poles with a door in it, and that they leave it alone. I'm going to go and look."));
  add(g, ix - 1, iy, PELT_BROWN, "/obj/item/storage/backpack/satchel/explorer", "/obj/item/reagent_containers/food/drinks/mug/coco", "/obj/item/photo");
  add(g, ix, iy - 1, named("/obj/structure/bonfire", "cold campfire", "Burnt down to nothing, and snowed on since."));
}

/** What walks the woods: bears, a long way from the fire, and foxes anywhere */
function wildlife(g: PlanetGrid) {
  const far = (x: number, y: number) => Math.hypot(x - VX, y - VY) > 38 && Math.hypot(x - PAD_X, y - (PAD_Y + 18)) > 36;
  let bears = 0;
  let foxes = 0;
  for (let tries = 0; tries < 400 && (bears < 3 || foxes < 6); tries++) {
    const [x, y] = [rand(8, g.w - 8), rand(8, 118)];
    if (!g.free(x, y, isSnow) || g.getArea(x, y) !== area) continue;
    if (bears < 3 && far(x, y)) {
      g.add(x, y, BEAR, { name: "snow bear", desc: "White as the drifts until it moves." });
      bears++;
    } else if (foxes < 6) {
      g.add(x, y, FOX);
      foxes++;
    }
  }
}
