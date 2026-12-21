// Merrow (a departure, docs/2026-12-21-frontier.md): an ocean, and in the part of it anybody has charted a ring of
// reef with the breakers standing on it, and inside the ring islands, bars, mangroves and green water. The sea goes
// out over the flats and comes back every few minutes, and now and then a good deal further.
//
// The Builders laid a landing here and a road from it, north across the water on a line you could rule, to a cloister
// that is half drowned (planet_merrow_cloister.ts). Long after them forty-one people put a village on stilts in the
// lee of the road (planet_merrow_town.ts) and a lamp in an old tower; and a year or so after those had gone, a liner
// steered for the village's lights and broke her back (planet_merrow_liner.ts). The rest, in the four corners of the
// sea, is dealt out afresh every round (planet_merrow_sites.ts). Every bit of it can be walked or waded to; a skiff
// is quicker, and there are things in the deep parts.
import { NORTH } from "@vmstation/shared";
import type { PlanetGrid } from "./planet_builder";
import { PAD, PAD_X, PAD_Y, PLANET_SIZE, o, paper, type PlanetDef } from "./planet_parts";
import { DISCOVERY } from "../frontier/parts";
import { ANEMONE, BUOY, COLUMN, COLUMN_BROKEN, CORAL, DEAD_CORAL, DEEP, DRIFTWOOD, DUNE, FLAT, H, INLAY, LAGOON, LISTENER, MANGROVE, MERROW_AIR, MUD, NOTICE, OUT, PALM, PEW, REEF, SAND, SEAGRASS, SEASHELLS, SHALLOW, SHELLS, SLAB, STARFISH, Sea, VEIN, WETSLAB, WRACK, isReef, isWater, oreFor } from "./planet_merrow_parts";
import { CLAM, EEL, HERON, JELLY, LAMPCRAB, RAY, REEFBACK, TIDE } from "./planet_merrow_life";
import { CLOISTER_DOOR, cloister } from "./planet_merrow_cloister";
import { slackwater } from "./planet_merrow_town";
import { halcyonDays } from "./planet_merrow_liner";
import { raiseSites } from "./planet_merrow_sites";
import { pick, prob, rand } from "../util";

const X0 = PAD_X - PAD.dwidth;
const X1 = X0 + PAD.width - 1;
const Y0 = PAD_Y;
const Y1 = PAD_Y + PAD.height - 1;
/** The causeway: its middle, and how far it runs */
const ROAD = PAD_X;
const CLOISTER_X = ROAD - CLOISTER_DOOR;
const CLOISTER_Y = 98;
/** The two halves of the liner: bottom left corners */
const STERN: [number, number] = [90, 60];
const BOW: [number, number] = [114, 65];

function buildMerrow(g: PlanetGrid, seed: number) {
  const sea = new Sea(g, seed);
  const drawSites = seabed(sea);
  sea.pour();
  mangroves(sea);
  landing(sea);
  causeway(sea);
  cloister(sea, CLOISTER_X, CLOISTER_Y);
  slackwater(sea, ROAD - 2);
  halcyonDays(sea, ...STERN, ...BOW);
  drawSites();
  reef(sea);
  shores(sea);
  life(sea);
  g.add(5, 5, TIDE);
  sea.finish();
}

// ---- the lie of the sea floor ----
function seabed(sea: Sea): () => void {
  const N = PLANET_SIZE;
  for (let y = 1; y <= N; y++) {
    for (let x = 1; x <= N; x++) {
      const edge = Math.min(x - 1, y - 1, N - x, N - y);
      const n = sea.noise(x, y, 22, 1) * 0.6 + sea.noise(x, y, 9, 2) * 0.4;
      // Shoals and lagoons where the noise is high, and the ring of the reef inside the breakers
      let h = (n - 0.44) * 1.7;
      if (edge < 13) h = Math.max(h, 0.4 - Math.abs(edge - 5) * 0.045 + (sea.noise(x, y, 6, 3) - 0.5) * 0.7);
      if (edge < 12 && sea.noise(x, y, 7, 4) > 0.68) h = Math.max(h, 1.32);
      sea.h[sea.i(x, y)] = h;
    }
  }
  // The Strand, which the landing is on: the biggest dry ground there is
  sea.island(PAD_X, 29, 36, 25, 1.02, 11, 0.5);
  sea.level(X0 - 3, Y0 - 3, X1 + 3, Y1 + 3, H.sand + 0.02, 1.1);
  // The lagoon the village stands in, and the reef the liner lies on
  sea.level(3, 50, 55, 92, 0.1, H.flat - 0.02, 7);
  sea.island(111, 69, 27, 14, 0.56, 12, 0.6);
  // The bank the cloister's builders built on, and the water either side of their road
  sea.island(ROAD, CLOISTER_Y + 14, 25, 21, 0.6, 13, 0.5);
  sea.level(ROAD - 9, 52, ROAD + 9, 97, 0.05, H.flat - 0.02, 6);
  // Ways on foot: to the liner from the Strand and from the road, and from the village north to the outer islands
  sea.bar([[90, 47], [101, 53], [110, 62]], 1.6, 3, 21);
  sea.bar([[ROAD + 1, 64], [82, 57], [101, 53]], 1.2, 3, 23);
  sea.bar([[31, 81], [30, 92]], 1.1, 1, 25);
  sea.bar([[ROAD + 1, 93], [77, 93]], 1.2, 1, 26);
  sea.bar([[125, 78], [126, 92]], 1.1, 3, 27);
  return raiseSites(sea);
}

/** Mud and trees where the west side's shoals are quietest */
function mangroves(sea: Sea) {
  const { g } = sea;
  for (let y = 5; y <= PLANET_SIZE - 4; y++) {
    for (let x = 5; x <= 56; x++) {
      const h = sea.h[sea.i(x, y)];
      if (h < 0.38 || h > 0.84 || (y > 52 && y < 90)) continue;
      const n = sea.noise(x, y, 12, 71);
      if (n > 0.6 && !isReef(sea.t(x, y))) g.setTurf(x, y, sea.noise(x, y, 3, 72) > 0.4 ? MUD : SHALLOW);
    }
  }
}

// ---- the landing ----
/** The Builders' quay: slabs by the acre, with sand blown over them, lit channels to steer down on, and nothing at all
 *  standing on it. Columns and buoys are round the outside */
function landing(sea: Sea) {
  const { g } = sea;
  const midY = PAD_Y + PAD.dheight;
  for (let y = Y0 - 2; y <= Y1 + 2; y++) {
    for (let x = X0 - 2; x <= X1 + 2; x++) {
      const inside = x >= X0 && x <= X1 && y >= Y0 && y <= Y1;
      const edge = Math.min(x - X0, X1 - x, y - Y0, Y1 - y);
      const drift = sea.noise(x, y, 9, 81) * 0.6 + sea.noise(x, y, 4, 82) * 0.4 + (edge < 5 ? 0.05 : -0.05);
      if (!inside) {
        if (sea.noise(x, y, 3, 83) > 0.5) sea.build(x, y, SLAB);
        else sea.build(x, y, SAND);
        continue;
      }
      sea.build(x, y, drift > 0.58 ? SAND : SLAB);
      // The channels: a cross through the middle, and a box round it the size of a ship
      const box = (Math.abs(x - PAD_X) === 10 && Math.abs(y - midY) <= 8) || (Math.abs(y - midY) === 8 && Math.abs(x - PAD_X) <= 10);
      if (box || x === PAD_X || y === midY) {
        const ns = x === PAD_X || (Math.abs(x - PAD_X) === 10 && Math.abs(y - midY) < 8);
        const ew = y === midY || (Math.abs(y - midY) === 8 && Math.abs(x - PAD_X) < 10);
        const corner = Math.abs(x - PAD_X) === 10 && Math.abs(y - midY) === 8;
        if (drift < 0.64 || (ns && ew) || corner) sea.build(x, y, INLAY, { iconState: corner || (ns && ew) ? "inlay_x" : ns ? "inlay_ns" : "inlay_ew" });
      }
    }
  }
  g.add(PAD_X, midY, "/obj/docking_port/stationary", { id: "merrow_pad", name: "Merrow, the Builders' landing", dir: NORTH, ...PAD });
  for (const x of [X0 - 2, X0 + 11, X1 - 11, X1 + 2]) for (const y of [Y0 - 2, Y1 + 2]) sea.put(x, y, x === X1 - 11 && y < 20 ? COLUMN_BROKEN : COLUMN);
  for (const x of [X0 - 2, X1 + 2]) sea.put(x, midY, LISTENER[0]);
  sea.put(PAD_X + 3, Y1 + 3, o(NOTICE, { name: "weathered board", desc: "MERROW. Slackwater, 41 souls, by the causeway and left. The Light. Pearls, kelp, dried fish. PLEASE DO NOT LAND ON THE CHILDREN. The last line has been painted out, and then, much later and by a shakier hand, painted in again." }));
  sea.put(PAD_X - 4, Y1 + 3, PEW);
}

// ---- the causeway ----
/** Three slabs wide and dead straight, with columns in pairs. The sea has got over it in two places */
function causeway(sea: Sea) {
  const { g } = sea;
  for (let y = Y1 + 1; y < CLOISTER_Y; y++) {
    const sunk = (y >= 57 && y <= 60) || (y >= 83 && y <= 87);
    for (let x = ROAD - 1; x <= ROAD + 1; x++) {
      const worn = x !== ROAD && !sunk && sea.noise(x * 2, y, 4, 91) > 0.67;
      g.clearObjs(x, y);
      if (sunk || worn) sea.build(x, y, WETSLAB);
      else if (x === ROAD) sea.build(x, y, INLAY, { iconState: y === 70 ? "inlay_x" : "inlay_ns" });
      else sea.build(x, y, SLAB);
    }
    // Footings, where the sea hasn't had them
    if ((y - Y1) % 7 === 5 && !sunk) {
      for (const x of [ROAD - 2, ROAD + 2]) {
        if (y >= 69 && y <= 72 && x < ROAD) continue;
        g.clearObjs(x, y);
        sea.build(x, y, SLAB);
        sea.put(x, y, prob(24) ? COLUMN_BROKEN : COLUMN);
      }
    }
  }
  sea.put(ROAD + 2, 76, o(PEW, { name: "halfway stone", desc: "A bench facing west, over the village. Somebody has cut a row of small neat notches in the arm: forty-one, and a gap, and one." }));
  sea.build(ROAD + 2, 76, SLAB);
  sea.put(ROAD - 1, 78, o(DISCOVERY, { title: "The Straight Road", worth: 5, note: "Half a mile of paving laid on open water, and over all of it the level doesn't change by the thickness of a coin. The wear is in one direction only: out." }));
  sea.put(ROAD + 1, 55, paper("page in a bottle", "If you have come for the lamps, they're real, and they are only lamps. <b>Don't go to them by water after dark.</b> They stand behind a reef.<br><br>If you have come for <i>us</i>: thank you. It was kind. We aren't lost.<br><br>S. Pell, for the village"), o("/obj/item/reagent_containers/glass/bottle", { pixelX: 8, pixelY: -4 }));
}

// ---- what the land and the water are dressed with ----
/** Whether something here could shut off a way: the narrow bars are left clear */
function narrow(sea: Sea, x: number, y: number) {
  let open = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!isReef(sea.t(x + dx, y + dy)) && sea.t(x + dx, y + dy) !== DEEP) open++;
  return open < 8;
}

/** Coral in gardens, grass in meadows, and ore in the old dead reef */
function reef(sea: Sea) {
  const { g } = sea;
  for (let y = 4; y <= PLANET_SIZE - 3; y++) {
    for (let x = 4; x <= PLANET_SIZE - 3; x++) {
      const t = sea.t(x, y);
      if (t === REEF && sea.noise(x, y, 4, 51) > 0.64 && prob(50)) g.setTurf(x, y, VEIN(oreFor(Math.random())));
      if (sea.lock[sea.i(x, y)] || g.objsAt(x, y).length || (t !== SHALLOW && t !== LAGOON)) continue;
      const garden = sea.noise(x, y, 8, 52);
      const r = Math.random();
      if (garden > 0.6 && r < 0.3 && !narrow(sea, x, y)) {
        // Each garden is mostly of two or three kinds
        const k = Math.floor(sea.noise(x, y, 16, 53) * 24);
        g.add(x, y, CORAL[(k + pick([0, 0, 3, 7])) % CORAL.length]);
      } else if (garden > 0.54 && r < 0.12) g.add(x, y, pick([ANEMONE, STARFISH, SEASHELLS]));
      else if (sea.noise(x, y, 7, 54) > 0.55 && r < 0.42) g.add(x, y, pick(SEAGRASS));
      else if (r < 0.006 && !narrow(sea, x, y)) g.add(x, y, CLAM);
      else if (r < 0.014) g.add(x, y, pick([STARFISH, DEAD_CORAL]));
    }
  }
  // Buoys along the edge of the deep, that the village put down to find its way home by
  for (const [x, y] of [[4, 58], [6, 84], [56, 66], [60, 78], [84, 78], [88, 56]] as [number, number][]) if (isWater(sea.t(x, y)) && !g.objsAt(x, y).length) sea.put(x, y, BUOY);
}

/** Palms and grass on the high sand, and along the edge of the water what the last tide left */
function shores(sea: Sea) {
  const { g } = sea;
  for (let y = 4; y <= PLANET_SIZE - 3; y++) {
    for (let x = 4; x <= PLANET_SIZE - 3; x++) {
      if (sea.lock[sea.i(x, y)] || g.objsAt(x, y).length) continue;
      const t = sea.t(x, y);
      const r = Math.random();
      if (t === DUNE) {
        if (r < 0.1 && !narrow(sea, x, y)) g.add(x, y, PALM);
        else if (r < 0.2) g.add(x, y, pick(["/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/fernybush", "/obj/structure/flora/ausbushes/ywflowers", "/obj/structure/flora/ausbushes/palebush"]));
      } else if (t === SAND) {
        const atWater = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => isWater(sea.t(x + dx, y + dy)));
        if (atWater && r < 0.16) g.add(x, y, pick([...WRACK, ...WRACK, SEASHELLS, DRIFTWOOD[0], DRIFTWOOD[1], STARFISH]));
        else if (r < 0.012 && !narrow(sea, x, y)) g.add(x, y, PALM);
        else if (r < 0.03) g.add(x, y, pick([SEASHELLS, "/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/rock/pile"]));
      } else if (t === SHELLS && r < 0.12) g.add(x, y, SEASHELLS);
      else if (t === MUD && r < 0.34 && !narrow(sea, x, y)) g.add(x, y, pick(MANGROVE));
      else if (t === MUD && r < 0.45) g.add(x, y, pick([WRACK[0], "/obj/structure/flora/ausbushes/reedbush"]));
      else if (t === FLAT && r < 0.03) g.add(x, y, pick([STARFISH, SEASHELLS]));
    }
  }
}

function life(sea: Sea) {
  const { g } = sea;
  const near = (x: number, y: number) => x >= X0 - 6 && x <= X1 + 6 && y >= Y0 - 6 && y <= Y1 + 8;
  const loose = (n: number, what: string, where: (t: string) => boolean, calm = true) => {
    for (let i = 0; i < n; i++) {
      for (let tries = 0; tries < 120; tries++) {
        const x = rand(6, PLANET_SIZE - 6);
        const y = rand(6, PLANET_SIZE - 6);
        if (!where(sea.t(x, y)) || g.objsAt(x, y).length || (!calm && near(x, y))) continue;
        g.add(x, y, what);
        break;
      }
    }
  };
  const swum = (t: string) => t === DEEP || t === LAGOON;
  loose(14, LAMPCRAB, (t) => t === SAND || t === FLAT || t === SHELLS);
  loose(12, HERON, (t) => t === SHALLOW || t === FLAT || t === MUD);
  loose(12, RAY, swum);
  loose(10, JELLY, swum);
  loose(9, EEL, (t) => t === DEEP, false);
  loose(4, REEFBACK, (t) => t === FLAT || t === SHELLS || t === SHALLOW, false);
  loose(3, "/mob/living/simple_animal/crab", (t) => t === SAND);
}

export const MERROW: PlanetDef = {
  id: "merrow",
  name: "Merrow",
  desc: "An ocean world of reefs and sandbars. There are lamps lit on it, and nobody home.",
  color: "#3fc4c0",
  symbol: "&#9679;",
  atmos: MERROW_AIR,
  ground: DEEP,
  area: OUT,
  build: buildMerrow,
  survey: [
    "Breathable atmosphere, warm, saturated. Squalls. Tides irregular: at times the sea withdraws much further than the moonless sky accounts for.",
    "Ocean, with one charted reef: sandbars, mangrove, tidal flats. Deep water is swimmable for short distances only.",
    "Settlement: Slackwater, registered population 41. Its lamps are lit. It does not answer hails.",
    "Structures: a paved causeway and a partly submerged building, both older than any survey; a lighthouse, dark; the wreck of the liner Halcyon Days, broken-backed on the eastern reef.",
  ],
  weather: "/datum/weather/rain/merrow",
};
