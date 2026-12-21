// Vane (a departure, docs/2026-12-21-frontier.md): a gas giant with a town on it, or rather over it. Highstay hangs in
// the eye of a storm at the cloud tops: rigs, gantries, balloons and cable bridges, three hundred and twelve people's
// worth, left with the lamps lit.
//
// The sky. Gold cloud under the town, with the catch nets in it: a fall there ends in the Catch, sore. Violet deep in
// the Drop at the middle and out by the storm wall, where a fall doesn't end. Nothing is under the landing stage but
// steel, and every rail round it is whole; further out they aren't.
//
// The places. The landing stage in the south, and from it a causeway to the Round, the street about the Drop, where
// the Main Anchor stands on its black stone with the town's eight chains made fast to it (planet_vane_sites.ts). Round
// that, dealt out differently every round: the gas works, the winch house, the Row, the counting house
// (planet_vane_town.ts) and the airship Fair Dealing, and nearer the stage the chapel, the observatory, the smugglers'
// float and the Catch. The bridges between them are found once they are down (planet_vane_kit.ts).
//
// The story. The Company found an anchor in the sky and hung a town on it to save the price of balloons. It was not
// for holding towns. All of Vane is a weight, set swinging to keep four other worlds in their places round the
// Lantern; the spire is the shackle on it; and lately it has begun to take in chain.
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { mount } from "./drafting";
import { fbm, type PlanetGrid } from "./planet_builder";
import { PAD, PAD_X, PAD_Y, PLANET_SIZE, o, paper, type PlanetDef, type Zone } from "./planet_parts";
import { Dice, Site, balloons, bridge, clouds, dress, furnish, isBridge, isSky } from "./planet_vane_kit";
import * as V from "./planet_vane_parts";
import { airship, chapel, mainAnchor, observatory, theCatch, theFloat, DROP } from "./planet_vane_sites";
import { DIRT, OIL, TABLE, crate, countingHouse, door, gasWorks, stack, theRow, weather, winchHouse } from "./planet_vane_town";

const SIZE = PLANET_SIZE;
/** The Main Anchor */
const CX = 70;
const CY = 76;
const PADR: Zone = { x0: PAD_X - PAD.dwidth, y0: PAD_Y, x1: PAD_X - PAD.dwidth + PAD.width - 1, y1: PAD_Y + PAD.height - 1 };
const within = (z: Zone, x: number, y: number, pad = 0) => x >= z.x0 - pad && x <= z.x1 + pad && y >= z.y0 - pad && y <= z.y1 + pad;

interface Plan {
  name: string;
  w: number;
  h: number;
  build: (S: Site, dice: Dice) => void;
  /** What its bridges are made of */
  way: "plank" | "steel";
  balloons: number;
}
const LARGE: Plan[] = [
  { name: "the gas works", w: 36, h: 30, build: gasWorks, way: "steel", balloons: 3 },
  { name: "the winch house", w: 34, h: 25, build: winchHouse, way: "steel", balloons: 4 },
  { name: "the Row", w: 36, h: 32, build: theRow, way: "plank", balloons: 6 },
  { name: "the counting house", w: 32, h: 26, build: countingHouse, way: "steel", balloons: 4 },
  { name: "the Fair Dealing", w: 38, h: 31, build: airship, way: "plank", balloons: 2 },
];
const SMALL: Plan[] = [
  { name: "the chapel", w: 24, h: 23, build: chapel, way: "plank", balloons: 2 },
  { name: "the observatory", w: 24, h: 23, build: observatory, way: "steel", balloons: 3 },
];

export function buildVane(g: PlanetGrid, seed: number) {
  const dice = new Dice(seed);
  theSky(g, seed);
  const stage = landingStage(g, dice);
  const round = mainAnchor(g, CX, CY, dice.chance(0.5) ? 1 : -1, dice);
  for (let y = 53; y <= CY - DROP - 2; y++) for (let x = 68; x <= 73; x++) if (isSky(g.getTurf(x, y))) stage.turf(x - stage.x0, y - stage.y0, V.PLATE);

  // Who is where this time
  const place = (P: Plan, z: Zone): Site => {
    const S = new Site(g, dice.int(z.x0, Math.max(z.x0, z.x1 - P.w + 1)), dice.int(z.y0, Math.max(z.y0, z.y1 - P.h + 1)), P.w, P.h, P.name);
    P.build(S, dice);
    return S;
  };
  const big = dice.shuffle([...LARGE]);
  const [west, north, east, nw, ne] = big;
  const small = dice.shuffle([...SMALL]);
  const W = place(west, { x0: 7, y0: 60, x1: 45, y1: 94 });
  const E = place(east, { x0: 95, y0: 60, x1: 133, y1: 94 });
  const N = place(north, { x0: 51, y0: 98, x1: 89, y1: 133 });
  const NW = place(nw, { x0: 7, y0: 100, x1: 45, y1: 133 });
  const NE = place(ne, { x0: 95, y0: 100, x1: 133, y1: 133 });
  const SW = place(small[0], { x0: 8, y0: 30, x1: 37, y1: 54 });
  const SE = place(small[1], { x0: 104, y0: 30, x1: 132, y1: 54 });
  // The nets on one side of the stage and the float on the other
  const netsWest = dice.chance(0.5);
  const nets = new Site(g, netsWest ? 7 : 103, 9, 31, 13, "the Catch");
  theCatch(nets, dice);
  const float = new Site(g, netsWest ? dice.int(106, 114) : dice.int(12, 20), dice.int(11, 14), 15, 11, "the float");
  theFloat(float, dice);

  // The bridges
  const off: Zone[] = [{ x0: CX - DROP, y0: CY - DROP, x1: CX + DROP, y1: CY + DROP }, { x0: PADR.x0 - 4, y0: 53, x1: PADR.x1 + 4, y1: 55 }];
  const way = (a: Site, b: Site, kind: "plank" | "steel") => {
    if (!bridge(g, a, b, kind, off, dice)) throw new Error(`Vane: no way from ${a.name} to ${b.name}`);
  };
  way(round, W, west.way);
  way(round, E, east.way);
  way(round, N, north.way);
  way(W, NW, nw.way);
  way(E, NE, ne.way);
  way(N, dice.chance(0.5) ? NW : NE, "plank");
  way(stage, SW, small[0].way);
  way(stage, SE, small[1].way);
  way(SW, W, "plank");
  way(SE, E, "plank");
  way(stage, nets, "plank");
  way(netsWest ? SE : SW, float, "plank");

  furnish(stage, dice, 34, (x, y) => within(PADR, x, y, 2));
  furnish(round, dice, 26);
  for (const S of [W, E, N, NW, NE]) furnish(S, dice, 22);
  for (const S of [SW, SE, float]) furnish(S, dice, 40);

  dress(g, seed, dice, {
    safe: (x, y) => within(PADR, x, y, 9) || Math.hypot(x - CX, y - CY) < DROP + 5 || (x >= 66 && x <= 75 && y < 62),
    bare: (x, y) => g.getTurf(x, y) === V.CANVAS,
  });
  // What holds it all up, as far as anybody was told
  const up: Zone[] = [];
  for (const P of [[SW, small[0]], [SE, small[1]]] as [Site, Plan][]) if (P[1].build === chapel) up.push({ x0: P[0].x0 + 9, y0: P[0].y0 + 16, x1: P[0].x0 + 15, y1: P[0].y0 + 23 });
  balloons(g, stage, 9, dice, up);
  balloons(g, round, 6, dice, up);
  for (const [S, P] of [[W, west], [E, east], [N, north], [NW, nw], [NE, ne], [SW, small[0]], [SE, small[1]]] as [Site, Plan][]) balloons(g, S, P.balloons, dice, up);
  balloons(g, float, 2, dice, up);
  life(g, dice);
  clouds(g, dice);
}

/** Gold where the nets are, violet where they aren't, and the storm the town hangs in the eye of */
function theSky(g: PlanetGrid, seed: number) {
  for (let y = 1; y <= SIZE; y++) {
    for (let x = 1; x <= SIZE; x++) {
      const d = Math.min(x - 1, y - 1, SIZE - x, SIZE - y);
      const billow = fbm(x, y, 11, seed + 50);
      if (d < 3 || d < 1 + billow * 8) g.setTurf(x, y, V.STORM);
      else if (d < 3 + fbm(x, y, 9, seed + 51) * 11) g.setTurf(x, y, V.ABYSS);
    }
  }
}

/** The landing stage: the pad, a walk all round it, and the harbour master's */
function landingStage(g: PlanetGrid, dice: Dice): Site {
  const S = new Site(g, PADR.x0 - 5, PADR.y0 - 4, PAD.width + 10, PAD.height + 14, "the landing stage");
  const [w, h] = [PAD.width + 10, PAD.height + 9];
  S.deck(0, 0, w, h, V.PLATE, 3);
  // A bay for the harbour master and one for freight, up at the town end
  S.deck(3, h - 2, 17, 7, V.PLATE, 2).deck(w - 20, h - 2, 17, 7, V.PLATE, 2);
  for (let y = PADR.y0; y <= PADR.y1; y++) for (let x = PADR.x0; x <= PADR.x1; x++) S.turf(x - S.x0, y - S.y0, V.PADDECK);
  // The pad itself: nothing on it but paint, the Company's mark in the middle of it
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) g.add(PAD_X - 6 + x, PAD_Y + 12 + y, V.DECAL, { icon: "icons/vm/space/vane_paint", iconState: `mark_${x}_${y}` });
  const mark = (x: number, y: number, type: string, dir?: number) => g.add(x, y, type, dir ? { dir } : undefined);
  const LINE = "/obj/effect/turf_decal/stripes/line";
  for (let x = PADR.x0; x <= PADR.x1; x++) mark(x, PADR.y0 - 1, LINE, NORTH), mark(x, PADR.y1 + 1, LINE, SOUTH);
  for (let y = PADR.y0; y <= PADR.y1; y++) mark(PADR.x0 - 1, y, LINE, EAST), mark(PADR.x1 + 1, y, LINE, WEST);
  for (let x = PADR.x0 + 4; x <= PADR.x1 - 4; x++) if (x % 4 < 2) for (const y of [PADR.y0 + 4, PADR.y1 - 4]) mark(x, y, "/obj/effect/turf_decal/stripes/white/line", y === PADR.y0 + 4 ? NORTH : SOUTH);
  for (const [x, y] of [[PADR.x0 + 2, PADR.y0 + 2], [PADR.x1 - 2, PADR.y0 + 2], [PADR.x0 + 2, PADR.y1 - 2], [PADR.x1 - 2, PADR.y1 - 2]]) mark(x, y, "/obj/effect/turf_decal/bot_white");
  g.add(PAD_X, PAD_Y + PAD.dheight, "/obj/docking_port/stationary", { id: "vane_pad", name: "Highstay landing stage", dir: NORTH, ...PAD });

  // Along the walk
  for (const x of [8, 20, w - 21, w - 9]) S.put(x, 1, V.LAMP);
  for (const y of [9, 20, 31]) S.put(1, y, V.LAMP).put(w - 2, y, V.LAMP);
  S.put(27, 1, V.SIGN("warn")).put(24, h - 2, V.SIGN("town")).put(33, h - 2, V.SIGN("warn")).put(2, 14, V.SIGN("warn")).put(w - 3, 14, V.SIGN("warn"));
  S.put(14, 1, V.BOTTLES).put(15, 1, V.BOTTLES).put(38, 1, V.CABLE_DRUM).put(1, 26, V.TROLLEY).put(w - 2, 25, V.CABLE_DRUM).put(w - 2, 26, V.BOTTLES_SPENT).put(1, 6, V.BENCH).put(w - 2, 6, V.BENCH);
  S.each([[22, h - 2], [26, h - 2], [31, h - 2], [35, h - 2]], V.BUNTING).put(21, h - 3, V.BENCH).put(36, h - 3, V.BENCH);

  // The harbour master's
  const hx = 5;
  const hy = h - 2;
  S.room(hx, hy, 11, 6, V.W_WORKS, V.LINO);
  S.door(hx + 5, hy, V.LINO, door("Harbour Master", "/obj/machinery/door/airlock/public/glass"));
  S.windows([[hx + 2, hy], [hx + 3, hy], [hx + 7, hy], [hx + 8, hy]]);
  S.put(hx + 1, hy + 4, "/obj/machinery/computer/monitor").put(hx + 2, hy + 4, V.DESK, paper("landing orders", "<b>TO ALL MASTERS OF VESSELS.</b><br><br>1. The air is thin, cold, and no use to you. Masks on before the hatch.<br>2. GOLD cloud has nets under it. If you go over, you will land in the Catch, and it will hurt, and there's a bridge back.<br>3. VIOLET has no nets. Don't.<br>4. Rails are kept up on this stage. They are <i>not</i> kept up everywhere.<br>5. When the cables change their note, get under a roof. It hails sideways.<br>6. Wages: apply to the counting house.<br><br>And added at the foot, in chalk: <i>All gone down. Lamps left lit. Tie up anywhere.</i>")).put(hx + 2, hy + 3, o("/obj/structure/chair/office", { dir: NORTH })).put(hx + 4, hy + 4, V.GAUGE).put(hx + 6, hy + 4, "/obj/structure/closet/emcloset").put(hx + 7, hy + 4, "/obj/structure/tank_dispenser/oxygen").put(hx + 9, hy + 4, "/obj/structure/rack", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/head/hardhat").put(hx + 9, hy + 1, TABLE, "/obj/item/storage/firstaid/regular", "/obj/item/twohanded/binoculars").put(hx + 1, hy + 1, "/obj/machinery/space_heater").put(hx + 6, hy + 2, DIRT);
  S.lights([hx + 3, hy + 4, NORTH], [hx + 8, hy + 4, NORTH]).hang(hx + 5, hy + 4, mount("/obj/structure/sign/warning/docking", "sign", undefined, NORTH));
  // Freight
  const fx = w - 18;
  S.put(fx, hy + 2, crate("goods inward", "Tea, mostly. Three hundred and twelve people get through a lot of tea."), "/obj/item/reagent_containers/food/drinks/bottle/orangejuice", "/obj/item/storage/box/donkpockets").put(fx + 1, hy + 2, crate("rope, best", "For the chapel fund.", "/obj/structure/closet/crate/wooden"), "/obj/item/stack/cable_coil", "/obj/item/stack/cable_coil").put(fx, hy + 3, V.CABLE_DRUM).put(fx + 3, hy + 3, V.TROLLEY).put(fx + 4, hy + 3, V.TROLLEY).put(fx + 6, hy + 1, V.HOOK).put(fx + 8, hy + 3, "/obj/structure/reagent_dispensers/fueltank").put(fx + 9, hy + 3, V.BOTTLES).put(fx + 11, hy + 1, V.LAMP).put(fx + 6, hy + 3, crate("plate", "Deck plate, two gross.", "/obj/structure/closet/crate/engineering"), stack("/obj/item/stack/sheet/metal", 40), stack("/obj/item/stack/rods", 30)).put(fx + 7, hy + 1, OIL);
  // Nothing settles on the pad: ships come down on it
  for (const k of [...S.deckTiles]) {
    const [x, y] = k.split(",").map(Number);
    if (within(PADR, x, y)) S.deckTiles.delete(k);
  }
  weather(S, dice, 0.05);
  return S;
}

/** What lives over the cloud, and under the decks */
function life(g: PlanetGrid, dice: Dice) {
  const put = (what: string, n: number, far: number, open: number) => {
    for (let tries = 0; n > 0 && tries < 4000; tries++) {
      const [x, y] = [dice.int(8, SIZE - 8), dice.int(8, SIZE - 8)];
      if (!isSky(g.getTurf(x, y)) || within(PADR, x, y, far) || g.objsAt(x, y).some((a) => !a.type.startsWith(V.DECAL))) continue;
      let clear = true;
      for (let dy = -open; dy <= open && clear; dy++) for (let dx = -open; dx <= open && clear; dx++) clear = isSky(g.getTurf(x + dx, y + dy)) || isBridge(g.getTurf(x + dx, y + dy));
      if (!clear) continue;
      g.add(x, y, what);
      n--;
    }
  };
  put(V.RAY, 5, 7, 2);
  put(V.DRIFTER, 9, 5, 1);
  // They roost on the bridges, well away from the stage
  const roosts: [number, number][] = [];
  for (let y = 8; y <= SIZE - 8; y++) for (let x = 8; x <= SIZE - 8; x++) if (isBridge(g.getTurf(x, y)) && !within(PADR, x, y, 24)) roosts.push([x, y]);
  for (const [x, y] of dice.shuffle(roosts).slice(0, 4)) g.add(x, y, V.HOOKWING);
}

export const VANE: PlanetDef = {
  id: "vane",
  name: "Vane",
  desc: "A banded gas giant, gold and violet. There is a town hung in the cloud tops, with its lamps lit.",
  color: "#e8b45a",
  symbol: "&#9679;",
  atmos: V.VANE_AIR,
  ground: V.SKY,
  area: V.OUT,
  build: buildVane,
  weather: V.GALE,
  survey: [
    "Gas giant. Thin, cold, unbreathable at the cloud tops: internals and warm clothing required. Hail gales.",
    "No surface. A landing stage is moored at one bar, and does not drift, which it should.",
    "Structures: Highstay, a Meridian Lift &amp; Gas mining town, 312 registered. Gas works still burning. Nobody answers.",
    "Hazard: open sky between platforms. Gold cloud is netted. Violet is not.",
    "Anomaly: one mass at the centre of the town extends downwards. Sounding lost at four thousand miles.",
  ],
};
