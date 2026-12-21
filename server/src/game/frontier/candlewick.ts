// Candlewick, the neutral port in the middle of the Reach (a departure, docs/2026-12-21-frontier.md): an asteroid
// hollowed out by miners who found a lamp burning at the bottom of it, and built a harbour to have an excuse for
// keeping it lit. Ships land inside: four great bays for the factions' ships and four berths for their cutters, two of
// each to a side, shut from space by doors that open for nobody on foot. Between them is the port. The great lamp
// stands in the middle of a round market, with a shop in each quarter of the wheel about it and a street, the Round,
// about those; off the Round are the bunkhouse, the harbourmaster, the clinic, the chapel, a gaming room and an alley
// that isn't on the plan. North, a tower looks out over the way in; south, a walk under trees ends in a gallery of
// glass. Behind the bays, in the rock, are the plants that keep it all breathing, a bonded warehouse and the old mine.
//
// This file lays out the rock, the harbour, the streets and the market. The rooms are in candlewick_rooms.ts, the
// people in candlewick_people.ts, what it is all made of in candlewick_parts.ts and the tools in candlewick_build.ts.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { MapJson } from "../../engine/world";
import { PlanetGrid, fbm } from "../overmap/planet_builder";
import { mount, o } from "../overmap/drafting";
import { Port } from "./candlewick_build";
import { AREAS, BANNERS, FLOOR_ICONS, HARBOUR_DOOR, LAMP, LAMP_STRING, PLINTH, SIGNS, STALLS, STRONG_WALL, THINGS, WALL, awning, type AreaId } from "./candlewick_parts";
import { PEOPLE } from "./candlewick_people";
import * as rooms from "./candlewick_rooms";
import { WAR_TABLE } from "./parts";

const W = 192;
const H = 168;
/** The lamp's own tile, and the middle of everything */
const CX = 96;
const CY = 84;
const STEEL = "/turf/open/floor/plasteel";
const DARK = "/turf/open/floor/plasteel/dark";
const WOOD = "/turf/open/floor/wood";
const PLATING = "/turf/open/floor/plating";
const CARPET = "/turf/open/floor/carpet";

/** A great bay's pad takes any of the factions' ships: hers may reach 24 west of her port, 23 east, 17 north, 18 south */
const BAY = { width: 48, height: 36, dwidth: 24, dheight: 18 };
/** A berth takes a cutter with her port amidships or in her east side: 24 west, 13 east, 17 north, 14 south */
const BERTH = { width: 38, height: 32, dwidth: 24, dheight: 14 };

interface Dock {
  id: string;
  area: AreaId;
  name: string;
  /** The bottom left corner of its walls */
  x: number;
  y: number;
  pad: typeof BAY;
  /** Floor between the pad and the walls */
  apron: number;
  /** Which wall opens on space */
  mouth: number;
}
const DOCKS: Dock[] = [
  { id: "candlewick_1", area: "bay1", name: "Great Bay One", x: 6, y: 84, pad: BAY, apron: 2, mouth: WEST },
  { id: "candlewick_2", area: "bay2", name: "Great Bay Two", x: 133, y: 84, pad: BAY, apron: 2, mouth: EAST },
  { id: "candlewick_3", area: "bay3", name: "Great Bay Three", x: 6, y: 42, pad: BAY, apron: 2, mouth: WEST },
  { id: "candlewick_4", area: "bay4", name: "Great Bay Four", x: 133, y: 42, pad: BAY, apron: 2, mouth: EAST },
  { id: "berth_nanotrasen", area: "berth_nanotrasen", name: "Company Berth", x: 48, y: 126, pad: BERTH, apron: 1, mouth: NORTH },
  { id: "berth_settlers", area: "berth_settlers", name: "Colonies' Berth", x: 103, y: 126, pad: BERTH, apron: 1, mouth: NORTH },
  { id: "berth_syndicate", area: "berth_syndicate", name: "Syndicate Berth", x: 48, y: 6, pad: BERTH, apron: 1, mouth: SOUTH },
  { id: "berth_lizard", area: "berth_lizard", name: "Imperial Berth", x: 103, y: 6, pad: BERTH, apron: 1, mouth: SOUTH },
];

/** The asteroid: a blunt lump of poor ore, with a ragged edge */
function rock(g: PlanetGrid) {
  for (let y = 2; y < H; y++)
    for (let x = 2; x < W; x++) {
      const d = Math.abs((x - 96.5) / 94) ** 6 + Math.abs((y - 84) / 82.5) ** 6;
      if (d + (fbm(x, y, 9, 77) - 0.5) * 0.5 > 1) continue;
      g.setTurf(x, y, fbm(x, y, 14, 5) > 0.62 ? "/turf/closed/mineral/random/low_chance" : "/turf/closed/mineral");
      g.setArea(x, y, AREAS.rock);
    }
}

function dock(P: Port, D: Dock) {
  const { g } = P;
  const big = D.pad === BAY;
  const x1 = D.x + D.pad.width + D.apron * 2 + 1;
  const y1 = D.y + D.pad.height + D.apron * 2 + 1;
  P.fill(D.x, D.y, x1, y1, STRONG_WALL, D.area);
  P.fill(D.x + 1, D.y + 1, x1 - 1, y1 - 1, STEEL, D.area);
  const [px, py] = [D.x + 1 + D.apron, D.y + 1 + D.apron];
  const [qx, qy] = [px + D.pad.width - 1, py + D.pad.height - 1];
  // The pad: dark plate in panels, with the bare seams between them that the clamps come up through
  for (let y = py; y <= qy; y++)
    for (let x = px; x <= qx; x++) {
      const [c, r] = [x - px, y - py];
      const seam = c % 12 === 5 || r % 12 === 5;
      g.setTurf(x, y, seam ? "/turf/open/floor/engine" : DARK);
      P.keepOff.add(y * 1000 + x);
    }
  P.stripes(px, py, qx, qy);
  P.stripes(px + 3, py + 3, qx - 3, qy - 3, "white");
  // Corners picked out in red, or in a berth's own colours, and arrows in from the mouth
  const colour = { berth_nanotrasen: "blue", berth_lizard: "yellow", berth_syndicate: "red", berth_settlers: "green" }[D.id] ?? "red";
  for (const [ax, ay, sx, sy] of [[px, py, 1, 1], [qx, py, -1, 1], [px, qy, 1, -1], [qx, qy, -1, -1]])
    for (let i = 0; i < 4; i++) {
      P.paint(ax + sx * i, ay, colour);
      if (i) P.paint(ax, ay + sy * i, colour);
    }
  const [mx, my] = [Math.floor((px + qx) / 2), Math.floor((py + qy) / 2)];
  const sideways = D.mouth === WEST || D.mouth === EAST;
  const inward = { [NORTH]: SOUTH, [SOUTH]: NORTH, [EAST]: WEST, [WEST]: EAST }[D.mouth]!;
  for (let i = 0; i < 3; i++)
    for (const k of [-9, -6, 6, 9]) {
      const [ax, ay] = sideways ? [D.mouth === WEST ? px + 5 + i * 3 : qx - 5 - i * 3, my + k] : [mx + k, D.mouth === SOUTH ? py + 5 + i * 3 : qy - 5 - i * 3];
      P.add(ax, ay, o("/obj/effect/turf_decal/arrows/white", { dir: inward }));
    }
  // A great bay's number, twelve tiles high
  if (big) {
    const n = D.id.slice(-1);
    for (let r = 0; r < 12; r++) for (let c = 0; c < 10; c++) P.add(mx - 4 + c, my + 6 - r, o("/obj/effect/turf_decal", { icon: FLOOR_ICONS, iconState: `n${n}_${c}_${r}` }));
    for (let i = -6; i <= 7; i++) P.add(mx + i, my + 8, o("/obj/effect/turf_decal/stripes/white/line", { dir: NORTH })).add(mx + i, my - 7, "/obj/effect/turf_decal/stripes/white/line");
  }
  // A berth has its tenant's device
  else for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) P.add(mx - 3 + c, my + 4 - r, o("/obj/effect/turf_decal", { icon: FLOOR_ICONS, iconState: `${D.id}_${c}_${r}` }));
  // The mouth: a door in stripes, and the cut beyond it out to space
  const half = sideways ? 12 : 13;
  const mid = sideways ? my : mx;
  for (let i = mid - half; i <= mid + half; i++) {
    const [x, y] = sideways ? [D.mouth === WEST ? D.x : x1, i] : [i, D.mouth === SOUTH ? D.y : y1];
    g.setTurf(x, y, HARBOUR_DOOR);
    const [dx, dy] = sideways ? [D.mouth === WEST ? -1 : 1, 0] : [0, D.mouth === SOUTH ? -1 : 1];
    for (let k = 1; g.inside(x + dx * k, y + dy * k); k++) {
      g.setTurf(x + dx * k, y + dy * k, "/turf/open/space");
      g.setArea(x + dx * k, y + dy * k, "/area/space");
    }
  }
  // The apron's furniture: lamps at the pad's corners and along it, and against the walls whatever a dock collects.
  // Two tiles of apron leave one to walk on past it; one tile leaves none, so a berth has only its lamps and lines
  const edge: [number, number][] = [];
  for (let x = px - 1; x <= qx + 1; x += 1) edge.push([x, py - 1], [x, qy + 1]);
  for (let y = py; y <= qy; y += 1) edge.push([px - 1, y], [qx + 1, y]);
  for (const [x, y] of edge) {
    const corner = (x === px - 1 || x === qx + 1) && (y === py - 1 || y === qy + 1);
    const along = x === px - 1 || x === qx + 1 ? y - py : x - px;
    if (corner || along % 12 === 5) P.add(x, y, THINGS.padLamp);
    else if (along % 12 === 11) P.add(x, y, THINGS.cleat);
  }
  P.trim(D.area, big ? "yellow" : "neutral", STEEL);
  if (big) {
    // Bollards and crates by the north and south walls, in clumps with ways between; gantries over the side walls' lines
    const clumps: [number, string[]][] = [
      [3, [THINGS.bollard, "", "/obj/structure/closet/crate/engineering"]],
      [13, ["/obj/structure/closet/crate", "/obj/structure/closet/crate/large", THINGS.rope]],
      [30, ["/obj/structure/reagent_dispensers/watertank", THINGS.bollard]],
      [38, ["/obj/structure/closet/crate/internals", "/obj/structure/closet/crate/large", "/obj/structure/closet/crate"]],
      [45, [THINGS.bollard, "", THINGS.rope]],
    ];
    for (const [at, things] of clumps)
      things.forEach((t, i) => {
        if (!t) return;
        P.add(px + at + i, y1 - 1, t);
        P.add(px + ((at + 7) % 44) + i, D.y + 1, t);
      });
    for (const y of [py + 8, py + 26]) {
      P.add(px - 2, y, THINGS.bollard).add(qx + 2, y, "/obj/structure/closet/crate/large");
    }
    for (const y of [D.y + 2, y1 - 2])
      for (const at of [8, 34]) {
        P.add(px + at, y, THINGS.gantryL);
        for (let i = 1; i < 6; i++) P.add(px + at + i, y, i === 3 ? THINGS.gantryHook : THINGS.gantryM);
        P.add(px + at + 6, y, THINGS.gantryR);
      }
  }
  g.add(px + D.pad.dwidth, py + D.pad.dheight, "/obj/docking_port/stationary", { id: D.id, name: `Candlewick, ${D.name}`, dir: NORTH, ...D.pad });
}

/** Whether a tile is in the market, in its wall, or in the wall where a quarter's shop opens on it */
function marketAt(x: number, y: number): "hall" | "wall" | "arch" | null {
  const r = Math.hypot(x - CX, y - CY);
  if (r <= 15.5) return "hall";
  if (r > 17) return null;
  const a = ((Math.atan2(y - CY, x - CX) * 180) / Math.PI + 360) % 90;
  return Math.abs(a - 45) < 6 ? "arch" : "wall";
}

/** The streets: the wheel of the market, its four spokes, the Round about it, and the ways out to the berths */
function streets(P: Port) {
  P.fill(60, 42, 132, 125, WALL, "ring");
  // The Round, four tiles wide
  P.fill(66, 54, 126, 57, STEEL);
  P.fill(66, 111, 126, 114, STEEL);
  P.fill(66, 58, 69, 110, STEEL);
  P.fill(123, 58, 126, 110, STEEL);
  // Down to the berths
  for (const x of [67, 122]) {
    P.fill(x, 115, x + 3, 125, STEEL, "ring");
    P.fill(x, 42, x + 3, 53, STEEL, "ring");
  }
  for (const D of DOCKS.slice(4)) {
    const x = D.x === 48 ? 68 : 123;
    const y = D.y === 126 ? 126 : 41;
    const side = D.y === 126 ? NORTH : SOUTH;
    for (const gx of [x, x + 1]) P.gap(gx, y, STEEL, D.area, o("/obj/machinery/door/airlock/external/glass", { name: D.name, reqAccess: null, reqAccessTxt: "0" }));
    const inside = D.y === 126 ? 125 : 42;
    const flag = BANNERS[D.id.replace("berth_", "") as keyof typeof BANNERS];
    P.hang(x - 1, inside, side, mount(flag, "sign")).hang(x + 2, inside, side, mount(flag, "sign"));
    // The same flag again at the corner where the way turns off the Round
    const turn = D.y === 126 ? 117 : 51;
    P.hang(x - 1, turn, WEST, mount(flag, "sign")).hang(x + 2, turn, EAST, mount(flag, "sign"));
    for (let i = 0; i < 3; i++) P.add(x, D.y === 126 ? 118 + i * 3 : 49 - i * 3, o("/obj/effect/turf_decal/arrows/white", { dir: side })).add(x + 1, D.y === 126 ? 118 + i * 3 : 49 - i * 3, o("/obj/effect/turf_decal/arrows/white", { dir: side }));
    P.add(x - 1, D.y === 126 ? 121 : 46, "/obj/item/twohanded/required/kirbyplants/random").add(x + 2, D.y === 126 ? 121 : 46, "/obj/item/twohanded/required/kirbyplants/random");
  }
  // The four quarters of the wheel, each with its shops, inside the Round
  const quarters: [number, number, AreaId, string][] = [[71, 88, "tavern", WOOD], [100, 88, "chandler", STEEL], [71, 59, "tallow", WOOD], [100, 59, "gunsmith", DARK]];
  for (const [x0, y0, area, floor] of quarters)
    for (let y = y0; y < y0 + 22; y++)
      for (let x = x0; x < x0 + 22; x++) if (!marketAt(x, y) && Math.hypot(x - CX, y - CY) > 17) P.fill(x, y, x, y, floor, area);
  // Two of them hold two shops, with a wall across
  P.fill(106, 98, 121, 98, WALL);
  P.fill(100, 99, 121, 109, WOOD, "outfitter");
  P.fill(106, 70, 121, 70, WALL);
  P.fill(100, 59, 121, 69, STEEL, "assay");
  P.fill(71, 70, 86, 70, WALL);
  P.fill(71, 59, 92, 69, WOOD, "exchange");
  // The market, with a wall round it, and the four spokes
  for (let y = CY - 17; y <= CY + 17; y++)
    for (let x = CX - 17; x <= CX + 17; x++) {
      const m = marketAt(x, y);
      if (m) P.fill(x, y, x, y, m === "wall" ? WALL : DARK, "market");
    }
  P.fill(94, 98, 98, 110, DARK, "market");
  P.fill(94, 58, 98, 70, DARK, "market");
  P.fill(70, 82, 82, 86, DARK, "market");
  P.fill(110, 82, 122, 86, DARK, "market");
  // A runner down each
  P.fill(96, 100, 96, 110, CARPET);
  P.fill(96, 58, 96, 68, CARPET);
  P.fill(70, 84, 80, 84, CARPET);
  P.fill(112, 84, 122, 84, CARPET);

  // ---- doors ----
  const glass = "/obj/machinery/door/airlock/public/glass";
  const wood = "/obj/machinery/door/airlock/wood/glass";
  P.gap(80, 110, WOOD, "tavern", o(wood, { name: "The Last Inch" }));
  P.gap(75, 87, WOOD, "tavern", o(wood, { name: "The Last Inch" }));
  P.gap(111, 110, WOOD, "outfitter", o(glass, { name: "Needle & Vacuum" }));
  P.gap(99, 104, WOOD, "outfitter", o(glass, { name: "Needle & Vacuum" }));
  P.gap(122, 92, STEEL, "chandler", o(glass, { name: "Ship's Chandlery" }));
  P.gap(122, 76, DARK, "gunsmith", o(glass, { name: "Fairweather Arms" }));
  P.gap(111, 58, STEEL, "assay", o(glass, { name: "Assay Office" }));
  P.gap(99, 65, STEEL, "assay", o(glass, { name: "Assay Office" }));
  P.gap(80, 58, WOOD, "exchange", o(glass, { name: "Contracts Exchange" }));
  P.gap(75, 81, WOOD, "tallow", o(wood, { name: "Tallow Workshop" }));
  for (let y = 61; y <= 66; y++) P.gap(93, y, WOOD, "exchange");
  // Shop windows on the Round and the spokes
  const span = (from: number, to: number, y: number): [number, number][] => Array.from({ length: to - from + 1 }, (_, i) => [from + i, y]);
  const rise = (from: number, to: number, x: number): [number, number][] => Array.from({ length: to - from + 1 }, (_, i) => [x, from + i]);
  P.window(PLATING, "tavern", ...span(75, 77, 110), ...rise(100, 103, 93), ...rise(96, 99, 70), ...rise(90, 92, 70));
  P.window(PLATING, "outfitter", ...span(103, 108, 110), ...span(114, 118, 110), ...rise(101, 102, 99), ...rise(106, 107, 99), ...rise(101, 105, 122));
  P.window(PLATING, "chandler", ...rise(94, 96, 122), ...rise(89, 90, 122));
  P.window(PLATING, "gunsmith", ...rise(78, 79, 122), ...rise(72, 74, 122));
  P.window(PLATING, "assay", ...rise(62, 63, 99), ...rise(62, 66, 122), ...span(102, 105, 58));
  P.window(PLATING, "exchange", ...span(73, 76, 58), ...span(84, 89, 58), ...rise(63, 67, 70));
  P.window(PLATING, "tallow", ...rise(73, 75, 70), ...rise(77, 78, 70));
  P.gap(80, 115, WOOD, "bunkhouse", o(wood, { name: "Bunkhouse" }));
  for (const x of [95, 97]) P.gap(x, 115, WOOD, "harbourmaster", o(glass, { name: "Harbourmaster" }));
  for (const x of [111, 112]) P.gap(x, 115, "/turf/open/floor/plasteel/white", "clinic", o("/obj/machinery/door/airlock/medical/glass", { name: "Open Clinic", reqAccess: null, reqAccessTxt: "0" }));
  for (const x of [80, 81]) P.gap(x, 53, DARK, "chapel", o("/obj/machinery/door/airlock/wood", { name: "Chapel of the Spare Light" }));
  for (const x of [95, 97]) P.gap(x, 53, STEEL, "walk", o(glass, { name: "The Long Walk" }));
  P.gap(111, 53, CARPET, "parlour", o(wood, { name: "The Short Straw" }));
}

/** What is out in the streets: signs over the doors, awnings, stalls, benches, lamps on strings, and the lamp */
function market(P: Port) {
  // The rose let into the floor round the lamp
  for (let r = 0; r < 31; r++)
    for (let c = 0; c < 31; c++) {
      const [x, y] = [CX - 15 + c, CY + 15 - r];
      if (ROSE[r][c] === "#" && marketAt(x, y) === "hall") P.add(x, y, o("/obj/effect/turf_decal", { icon: FLOOR_ICONS, iconState: `rose_${c}_${r}` }));
    }
  P.add(CX, CY - 1, LAMP);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy !== -1) P.add(CX + dx, CY + dy, PLINTH);
  for (const [dx, dy, t] of [[-2, -2, THINGS.candles1], [2, -2, THINGS.candles2], [-1, -2, THINGS.wax1], [1, -2, THINGS.wax2], [2, 0, THINGS.candles3], [-2, 1, THINGS.wax3], [2, 1, THINGS.candles1], [-2, -1, THINGS.candles3], [0, -3, THINGS.wax2]] as const) P.add(CX + dx, CY + dy, t);
  P.add(CX - 3, CY - 1, o(PEOPLE.lampkeeper, { dir: EAST }));
  P.add(CX, CY - 4, "/obj/effect/landmark/observer_start");
  // Stalls in a ring, each with its goods about it and some of them with a keeper
  const stalls: [number, number, string, string | null, string | null][] = [
    [89, 94, STALLS.fruit, THINGS.crateFruit, "/obj/structure/closet/crate/hydroponics"],
    [103, 94, STALLS.candles, THINGS.candles2, THINGS.pots],
    [85, 90, STALLS.noodles, PEOPLE.cook, THINGS.fish],
    [107, 90, STALLS.charts, THINGS.charts, PEOPLE.charts],
    [85, 78, STALLS.relics, THINGS.model, THINGS.cloth],
    [107, 78, STALLS.rope, THINGS.rope, PEOPLE.stevedore],
  ];
  for (const [x, y, stall, left, right] of stalls) {
    P.add(x, y, stall);
    if (left) P.add(x - 1, y, left);
    if (right) P.add(x + 1, y, right);
    for (let i = -2; i <= 2; i++) if (marketAt(x + i, y + 1) === "hall") P.add(x + i, y + 1, LAMP_STRING);
  }
  // Lamp posts at the points of the rose, somewhere to eat the noodles, and somebody with a guitar and a box to stand on
  for (const [x, y] of [[88, 84], [104, 84], [96, 92], [91, 76], [101, 76]]) P.add(x, y, THINGS.lampPost);
  const TABLE = "/obj/structure/table/wood";
  for (const [x, y, what] of [[90, 88, "/obj/item/reagent_containers/food/snacks/soup/stew"], [102, 88, "/obj/item/reagent_containers/food/snacks/fries"], [90, 80, "/obj/item/toy/cards/deck"], [102, 80, "/obj/item/reagent_containers/food/drinks/mug/tea"], [86, 87, "/obj/item/reagent_containers/food/snacks/spaghetti/pastatomato"]] as const) {
    P.add(x, y, TABLE, "/obj/item/candle/infinite", what);
    P.add(x - 1, y, "/obj/structure/chair/wood").add(x + 1, y, "/obj/structure/chair/wood");
  }
  P.add(91, 72, "/obj/structure/closet/crate/large").add(90, 73, "/obj/item/instrument/guitar").add(101, 72, THINGS.cask).add(102, 73, THINGS.cask).add(103, 73, THINGS.crateFruit);
  P.add(CX, CY - 9, WAR_TABLE);
  P.add(CX - 3, CY + 13, "/obj/structure/candlewick/bell");
  for (const [x, y] of [[84, 88], [108, 88], [84, 80], [108, 80], [92, 97], [100, 97]]) P.add(x, y, "/obj/item/twohanded/required/kirbyplants/random");
  for (const [x, y, d] of [[82, 88, EAST], [110, 88, WEST], [82, 80, EAST], [110, 80, WEST]] as const) P.add(x, y, o("/obj/structure/chair/comfy/brown", { dir: d }));
  // Awnings over the market's northern shopfronts, a colour to a quarter
  for (let y = CY + 1; y <= CY + 15; y++)
    for (const [x0, x1, colour] of [[CX - 15, CX - 4, "red"], [CX + 4, CX + 15, "teal"]] as const) {
      const run: number[] = [];
      const lay = () => {
        if (run.length > 1) run.forEach((x, i) => P.add(x, y, awning(colour, i === 0 ? "l" : i === run.length - 1 ? "r" : "m")));
        run.length = 0;
      };
      for (let x = x0; x <= x1; x++) marketAt(x, y) === "hall" && marketAt(x, y + 1) === "wall" && P.wall(x, y + 1) ? run.push(x) : lay();
      lay();
    }
  // Lamps on strings across the spokes and the Round
  for (const y of [101, 105, 109, 60, 64, 67]) for (let x = 94; x <= 98; x++) P.add(x, y, LAMP_STRING);
  for (const x of [80, 112]) for (const y of [112]) for (let i = -2; i <= 2; i++) P.add(x + i, y, LAMP_STRING);
  // Signs over doors: on the wall beside each, where a sign can be seen from the street
  const sign = (x: number, y: number, side: number, type: string) => P.hang(x, y, side, mount(type, "sign"));
  sign(79, 111, SOUTH, SIGNS.snuffer);
  sign(74, 86, NORTH, SIGNS.snuffer);
  sign(112, 111, SOUTH, SIGNS.outfitter);
  sign(98, 105, EAST, SIGNS.outfitter);
  sign(123, 93, WEST, SIGNS.chandler);
  sign(123, 77, WEST, SIGNS.gunsmith);
  sign(112, 57, NORTH, SIGNS.assay);
  sign(98, 66, EAST, SIGNS.assay);
  sign(81, 57, NORTH, SIGNS.contracts);
  sign(94, 67, WEST, SIGNS.contracts);
  sign(74, 82, SOUTH, SIGNS.tallow);
  sign(79, 114, NORTH, SIGNS.bunkhouse);
  sign(94, 114, NORTH, SIGNS.harbourmaster);
  sign(98, 114, NORTH, SIGNS.harbourmaster);
  sign(113, 114, NORTH, SIGNS.clinic);
  sign(79, 54, SOUTH, SIGNS.chapel);
  sign(82, 54, SOUTH, SIGNS.chapel);
  sign(94, 54, SOUTH, SIGNS.gallery);
  sign(98, 54, SOUTH, SIGNS.gallery);
  sign(126, 85, EAST, SIGNS.garden);
  // The Round: a kerb, a worn way down the middle, and somewhere to sit
  P.trim("ring", "brown");
  for (let x = 67; x <= 125; x++) for (const y of [55, 56, 112, 113]) P.paint(x, y, "neutral", "checker");
  for (let y = 57; y <= 111; y++) for (const x of [67, 68, 124, 125]) P.paint(x, y, "neutral", "checker");
  const PLANT = "/obj/item/twohanded/required/kirbyplants/random";
  for (const [x, y] of [[74, 114], [86, 114], [104, 114], [118, 114], [74, 54], [87, 54], [105, 54], [118, 54], [66, 72], [66, 96], [126, 72], [126, 96], [92, 111], [100, 111], [92, 57], [100, 57]]) P.add(x, y, PLANT);
  for (const [x, y, d] of [[76, 114, SOUTH], [77, 114, SOUTH], [84, 114, SOUTH], [83, 114, SOUTH], [106, 114, SOUTH], [107, 114, SOUTH], [76, 54, NORTH], [85, 54, NORTH], [107, 54, NORTH], [116, 54, NORTH], [66, 74, EAST], [66, 75, EAST], [66, 93, EAST], [66, 94, EAST], [126, 74, WEST], [126, 75, WEST], [126, 93, WEST], [126, 94, WEST]] as const) P.add(x, y, o("/obj/structure/chair/wood", { dir: d }));
  for (const [x, y, d] of [[69, 88, EAST], [123, 80, WEST], [102, 111, SOUTH], [90, 57, NORTH]] as const) P.hang(x, y, d, mount("/obj/machinery/newscaster", "mirror"));
  for (const [x, y, d] of [[69, 100, EAST], [69, 68, EAST], [123, 100, WEST], [123, 68, WEST], [94, 104, WEST], [94, 60, WEST], [98, 60, EAST], [80, 86, NORTH], [112, 86, NORTH], [80, 82, SOUTH], [112, 82, SOUTH]] as const) P.hang(x, y, d, mount(BANNERS.candlewick, "sign"));
}
/** Which tiles of the market the rose is drawn on: its sheet has none where there is nothing to draw */
const ROSE = [
  "............#######............",
  ".........#############.........",
  ".......#################.......",
  "......###################......",
  ".....#######...#....######.....",
  "....#####......#......#####....",
  "...#####...#########...#####...",
  "..#####..###..###.####..#####..",
  "..####..##....###....##..####..",
  ".####..####..#####..####..####.",
  ".####..#.#############.#..####.",
  ".###..##..###########..##.####.",
  "####..##..###########...#..####",
  "####..#..######.######..#..####",
  "####..########...########..####",
  "#############.....#############",
  "####..########...########..####",
  "####..#..######.######..#..####",
  "####..#...###########..##..####",
  ".####.##..###########..##..###.",
  ".####..#.#############.#..####.",
  ".####..####..#####..####..####.",
  "..####..##....###....##..####..",
  "..#####..###..###..###..#####..",
  "...#####...#########...#####...",
  "....#####......#......#####....",
  ".....######....#...#######.....",
  "......###################......",
  ".......#################.......",
  ".........#############.........",
  "............#######............",
];

export function buildCandlewick(): MapJson {
  const g = new PlanetGrid(W, H, "/turf/open/space", "/area/space");
  const P = new Port(g);
  rock(g);
  for (const D of DOCKS) dock(P, D);
  streets(P);
  rooms.tavern(P);
  rooms.outfitter(P);
  rooms.chandler(P);
  rooms.gunsmith(P);
  rooms.assay(P);
  rooms.exchange(P);
  rooms.tallow(P);
  rooms.bunkhouse(P);
  rooms.harbourmaster(P);
  rooms.clinic(P);
  rooms.chapel(P);
  rooms.walk(P);
  rooms.parlour(P);
  rooms.corners(P);
  rooms.alley(P);
  rooms.garden(P);
  rooms.gates(P);
  rooms.power(P);
  rooms.air(P);
  rooms.warehouse(P);
  rooms.mine(P);
  rooms.mineWalls(P);
  market(P);
  rooms.dust(P);
  // Glass to the south, and the north tower's window, look straight out: the rock before them is gone
  for (const [y0, step] of [[6, -1], [159, 1]])
    for (let y = y0, k = 0; g.inside(1, y); y += step, k++)
      for (let x = 90 - Math.min(k, 12); x <= 102 + Math.min(k, 12); x++) {
        if (g.getArea(x, y) !== AREAS.rock) continue;
        g.setTurf(x, y, "/turf/open/space");
        g.setArea(x, y, "/area/space");
      }

  // ---- fitting out ----
  P.seat();
  for (const id of ["bay1", "bay2", "bay3", "bay4"] as const) P.equip(id, { lights: 9, air: 420 });
  for (const id of ["berth_nanotrasen", "berth_settlers", "berth_syndicate", "berth_lizard"] as const) P.equip(id, { lights: 8, air: 400 });
  P.equip("market", { lights: 7, air: 120 }).equip("ring", { lights: 7, air: 110 });
  for (const id of ["tavern", "exchange", "outfitter", "assay", "chandler", "gunsmith", "bunkhouse", "harbourmaster", "tower", "clinic", "gallery", "walk", "parlour", "lost", "baths", "garden", "customs_west", "customs_east", "power", "air"] as const) P.equip(id);
  for (const id of ["tallow", "chapel", "cellar", "names", "alley", "warehouse"] as const) P.equip(id, { dim: true, lights: 5 });
  // The mine has a few old bulbs, on the same line as everything else
  P.equip("mine", { lights: 0, air: 160, intercom: false });

  // ---- the mains, round under the Round ----
  const round = (i: number) => {
    const out: [number, number][] = [];
    for (let x = 66 + i; x <= 126 - i; x++) out.push([x, 54 + i], [x, 114 - i]);
    for (let y = 55 + i; y <= 113 - i; y++) out.push([66 + i, y], [126 - i, y]);
    return out;
  };
  // From the banks: along behind them, down the west side of the hall and out by the door
  const feed: [number, number][] = [[161, 138], [164, 138], [160, 127], [161, 127], [161, 126]];
  for (let x = 159; x <= 164; x++) feed.push([x, 139]);
  for (let y = 127; y <= 138; y++) feed.push([159, y]);
  P.cable(round(1), feed, [161, 125], [[164, 132]]);
  const tank = { type: "/obj/machinery/atmospherics/components/unary/tank/air", vars: { pipingLayer: 1 } };
  P.pipe("supply", round(1), [{ x: 26, y: 30, ...tank }, { x: 28, y: 30, ...tank }, { x: 30, y: 30, ...tank }, { x: 32, y: 30, ...tank }]);
  P.pipe("waste", round(2), [{ x: 22, y: 25, type: "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer3" }]);
  return g.toMap("Candlewick");
}
