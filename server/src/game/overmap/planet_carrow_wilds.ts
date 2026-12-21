// The country round Carrow's city (a departure, docs/2026-12-21-frontier.md), on either side of the landing ground:
// the Meridian Society's camp, with its dome still holding air, its rover, its cairns and its papers; and the
// quarry the colossi came out of, with one of them still in it.
import type { MapAtom } from "../../engine/world";
import { fbm, type PlanetGrid } from "./planet_builder";
import { Draft, at, light, bulb, many, mount, named, o, paper } from "./drafting";
import { ORE_ROCK, ROCK, TERRAN_AIR, planetFloor, F, spawner } from "./planet_parts";
import * as P from "./planet_carrow_parts";
import { tablet } from "./planet_carrow_parts";
import { fixed, floor, put, stand, type Pt } from "./planet_carrow_draw";
import { coffer } from "./planet_carrow_sites";
import { EXPEDITION, SURVEYOR, TENDER } from "./planet_carrow_life";
import { pick, prob, rand } from "../util";

/** The dome's floor holds the expedition's air, not the planet's */
planetFloor("carrow_dome", "/turf/open/floor/pod", TERRAN_AIR, { name: "dome floor", desc: "Padded deck, scuffed to the weave between the door and the kettle.", planetaryAtmos: false, baseturfs: { $type: P.DUST } });
planetFloor("carrow_dome_dark", "/turf/open/floor/pod/dark", TERRAN_AIR, { name: "dome floor", planetaryAtmos: false, baseturfs: { $type: P.DUST } });
const HULL = "/turf/closed/wall/mineral/titanium/survival/pod";
const PORTHOLE = "/obj/effect/spawner/structure/window/reinforced";
const TABLE = "/obj/structure/table/survival_pod";

const FIRST = paper("Meridian Society: Carrow expedition, orders", "<center><b>THE MERIDIAN SOCIETY</b><br>for the Drawing of Unmapped Places</center><br>Dr O. WREN, leading. M. SOLLIS, engineer. I. ALDANE, survey. T. RENN, stores and air. H. BRANDT and P. COSTE, everything else.<br><br>You will draw the city. You will not dig it, sell it, or fall in love with it. Relief ship in <b>ninety days</b>.<br><br><i>Written across the bottom in pencil:</i> 90. 97. 104. 118.");
const LOG = paper("expedition log", "<b>Day 1.</b> Down. Nobody speaks for an hour. You can see the Lamp from the pad.<br><b>Day 9.</b> The brass ones have started polishing the rover.<br><b>Day 33.</b> <b>Rule: keep off the green squares.</b> Aldane threw a boot onto one. The big ones look at the boot. They look at Aldane. That's all. It was enough.<br><b>Day 74.</b> Aldane needed one more rubbing from the minded stack. She ran. She was very nearly fast enough. It carried her out afterwards and laid her at the door and went back to its place.<br><b>Day 90.</b> No ship.<br><b>Day 97.</b> No ship. Sollis has taken the rover's cells out for the scrubber.<br><b>Day 104.</b> Sollis went up the mast to turn the dish by hand. The strap was old.<br><b>Day 111.</b> Drew lots for the two berths. Odile held the straws, and I saw her look first.<br><b>Day 112.</b> Renn has gone to the Cistern with a bucket and a stove. Says he'll be back with <i>air</i>.");
const LAST = paper("last sheet on the clipboard", "To the relief ship, if there is one.<br><br>Brandt and Coste are in the berths. They will be cross. Be kind.<br><br>The drawings are finished. All of them: I am rather proud. They are in the white cases, and they belong to anybody who will look at them.<br><br>I have left the kettle full and the light on. I'm going for a walk.<br><br><i>O.W., day 119</i>");
const RELAY = paper("relay printout", "OUTGOING, REPEATING, DAY 90 ONWARD:<br>MERIDIAN CARROW TO ANY SHIP. SIX SOULS. AIR FOR TWENTY DAYS.<br><br>INCOMING, ONE, DAY 121:<br>MERIDIAN CARROW THIS IS RELIEF. DIVERTED CANDLEWICK, ENGINE FAULT, THEN IMPOUNDED FOR THE BERTH FEES. VERY SORRY. ON OUR WAY NOW. PLEASE CONFIRM SIX FOR DINNER.<br><br><i>There is nothing after that.</i>");

/** The camp: `mid` is the middle of its dome, `side` 1 where the city's road is to the right of it, -1 to the left */
export function camp(g: PlanetGrid, seed: number, mid: Pt, side: number) {
  const [mx, my] = mid;
  // Ground trodden flat by six people for a hundred and nineteen days
  for (let y = my - 15; y <= my + 14; y++) {
    for (let x = mx - 16; x <= mx + 16; x++) {
      const d = Math.hypot((x - mx) / 16, (y - my) / 14.5) + (fbm(x, y, 6, seed + 9) - 0.5) * 0.5;
      if (d > 1 || fixed(g.getTurf(x, y))) continue;
      g.clearObjs(x, y);
      g.setArea(x, y, P.OUT);
      g.setTurf(x, y, d < 0.62 ? P.MARE : P.DUST);
    }
  }
  const D = new Draft(g, mx - 9, my - 7, [
    "......#WW#WW#......",
    "....##ccccccc##....",
    "...#ccccccccccc#...",
    "..#bbbbbcccccccc#..",
    ".#bbbbbbb,,,,,,,,#.",
    ".Wbbbbbb,,,,,,,,,W.",
    ".Wbbbbb,,,,,,,,,,W.",
    ".#######,,,,,,,,,#.",
    ".Wlllll#,,,,,,,,,W.",
    ".Wlllll#,,,,,,,,,W.",
    "..#lllll,,,,,,,,#..",
    "...#lll#,,,,,,,#...",
    "....####A######....",
    ".......#,#.........",
    ".......#A#.........",
  ], "the dome");
  const dome = (turf: string, ...objs: (string | MapAtom)[]) => ({ turf, area: P.CAMP, clear: true, objs });
  const lock = (name: string) => dome(F("carrow_dome_dark"), named("/obj/machinery/door/airlock/survival_pod/glass", name));
  D.lay({
    "#": dome(HULL),
    W: dome(F("carrow_dome_dark"), PORTHOLE),
    b: dome(F("carrow_dome")),
    c: dome(F("carrow_dome_dark")),
    l: dome(F("carrow_dome")),
    ",": dome(F("carrow_dome")),
    A: lock("dome airlock"),
  });
  const bed = (sheet: string) => ["/obj/structure/bed/pod", `/obj/item/bedsheet/${sheet}`];
  D.lay({
    // North: the cold-berths under the long window, the relay and the air
    S: spawner(SURVEYOR, EXPEDITION),
    r: [TABLE, at("/obj/item/radio", -6, 4), RELAY],
    G: "/obj/structure/tank_dispenser/oxygen",
    a: "/obj/machinery/portable_atmospherics/canister/air",
    // West: four bunks, two of them stripped
    1: bed("orange"),
    2: bed("green"),
    3: "/obj/structure/bed/pod",
    f: ["/obj/structure/closet/crate/internals", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/breath"],
    // The drawing room
    d: [TABLE, FIRST, at("/obj/item/pen", 7, 6)],
    e: "/obj/structure/easel",
    t: [TABLE, tablet("tablet: a children's rhyme", "<i>Half translated. Wren has written the English out twice, trying to make it scan.</i><br><br>Four in the kitchen and one in the hall,<br>nine at the window and night over all.<br>Who's got the matches? Who's got the key?<br>Who'll stay and mind it? <b>Not me. Not me. Me.</b>"), at("/obj/item/taperecorder", 8, -4)],
    s: ["/obj/structure/closet/crate/science", "/obj/item/relic", "/obj/item/disk/tech_disk", tablet("tablet: a chart", "<i>Not writing: nine rings, nine discs, and in the middle, where the star should be, a small drawing of a lamp. An arrow runs from the lamp to a speck by the star. Under it, four words. Translation on the back.</i><br><br>For the harbour. Matches.")],
    // The table where they ate
    m: [TABLE, LOG, at("/obj/item/reagent_containers/food/snacks/spacetwinkie", -7, 6)],
    n: [TABLE, "/obj/item/clipboard", LAST],
    k: [TABLE, "/obj/machinery/microwave"],
    h: "/obj/structure/chair/stool",
    x: ["/obj/structure/closet/crate/secure/loot"],
    q: "/obj/machinery/power/port_gen/pacman",
    p: "/obj/structure/filingcabinet",
    y: ["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/firstaid/regular", "/obj/item/claim_flag/settlers"],
  }, [
    "                   ",
    "      S  r  S      ",
    "    G         a    ",
    "   1    3      q   ",
    "                k  ",
    "  2     3          ",
    "  f        hmh     ",
    "           hnh     ",
    "  d   p            ",
    "  t             y  ",
    "   e  s        x   ",
    "                   ",
    "                   ",
    "                   ",
    "                   ",
  ], "the dome's furniture");
  D.hang({ L: light(), B: bulb(), s: mount("/obj/structure/sign/mining/survival", "sign") }, [
    "                   ",
    "       L   L       ",
    "                   ",
    "                   ",
    "                   ",
    "                   ",
    "                   ",
    "                L  ",
    "     B             ",
    "                   ",
    "                   ",
    "         L    s    ",
    "                   ",
    "                   ",
    "                   ",
  ], "the dome's lights");
  // Outside: the mast, the sun's panels, the rover where it stopped, cases that were never sent
  const X = (d: number) => mx + d * side;
  const out = (dx: number, dy: number, ...obs: (string | MapAtom)[]) => {
    const [x, y] = [X(dx), my + dy];
    if (!fixed(g.getTurf(x, y)) && !g.getTurf(x, y)!.startsWith("/turf/closed")) put(g, x, y, ...obs);
  };
  stand(g, X(11), my + 7, P.MAST, "mast");
  for (const [dx, dy] of [[-12, 5], [-12, 3], [-12, 1], [-10, 7], [-10, 9]] as Pt[]) out(dx, dy, prob(70) ? P.SOLAR : P.SOLAR_BROKEN);
  out(11, -6, P.ROVER);
  // Its last drive, in from the city
  for (let k = 13; k < 22; k++) out(k, -6, P.TRACK("wheels", "ew"));
  // The way everybody walked
  for (let k = 8; k < 15; k++) put(g, mx - 1, my - k, P.TRACK("boots", "ns"));
  for (let k = 0; k < 22; k++) if (k !== 11 - 11 && (k > 13 || k < 9)) out(k, -13, P.TRACK("boots", "ew"));
  for (const [dx, dy] of [[5, -10], [6, -10], [5, -12]] as Pt[]) out(dx, dy, P.SAMPLES);
  out(7, -12, P.SAMPLES_OPEN);
  out(4, -9, P.TRIPOD);
  // Two cairns, and a place marked out for a third
  out(-8, -11, o(P.GRAVE, { name: "I. Aldane", desc: "Grey stones with a helmet on top. A glass tablet is propped against it. Somebody has polished the visor, and it wasn't one of the expedition." }));
  out(-10, -11, o(P.GRAVE, { name: "M. Sollis", desc: "Grey stones with a helmet on top. A spanner has been laid across them, very straight." }));
  out(-12, -11, P.STAKE_TORN);
  out(-9, -13, named(TENDER, "tender", "It sweeps round the cairns, stops, and sweeps round them again. The dust in front of them is combed like a garden."));
  for (const [dx, dy] of [[13, 0], [14, -10], [-14, -6], [0, 11], [-6, 10]] as Pt[]) out(dx, dy, P.STAKE);
  out(8, 9, ...many("/obj/item/stack/ore/iron", 3), "/obj/item/stack/ore/titanium", "/obj/item/stack/ore/titanium");
}

/** The quarry: a square cut into the hill, open on the road's side, with its last piece of work still in it */
export function quarry(g: PlanetGrid, seed: number, mid: Pt, side: number) {
  const [mx, my] = mid;
  const X = (d: number) => mx + d * side;
  const [W, H] = [14, 12];
  for (let dy = -H - 3; dy <= H + 3; dy++) {
    for (let dx = -W - 3; dx <= W + 3; dx++) {
      const [x, y] = [X(dx), my + dy];
      if (fixed(g.getTurf(x, y)) || x < 4 || y < 4) continue;
      // Cut in steps: the corners go down in squares, as blocks were taken
      const e = Math.max(Math.abs(Math.floor(dx / 3) * 3 + 1) / W, Math.abs(Math.floor(dy / 3) * 3 + 1) / H);
      const cornered = Math.abs(dx) + Math.abs(dy) > W + H - 7 + (fbm(Math.floor(x / 3), Math.floor(y / 3), 2, seed) - 0.5) * 8;
      const mouth = dx > W - 5 && Math.abs(dy + 4) < 5;
      const inside = (e <= 1 && !cornered) || mouth;
      // The hill it is cut into: ragged on its far side, and only as much of it as the cut needs
      const hill = Math.hypot(dx / (W + 3), dy / (H + 3)) + (fbm(x, y, 5, seed + 4) - 0.5) * 0.7 < 1.08;
      if (!inside && !hill) continue;
      g.clearObjs(x, y);
      g.setArea(x, y, P.OUT);
      if (inside) {
        // Benches: the floor steps down in squares towards the middle
        const deep = Math.max(Math.abs(dx) / W, Math.abs(dy) / H);
        const block = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0;
        if (deep < 0.55 && !mouth) floor(g, x, y, P.SLAB, 0.45);
        else g.setTurf(x, y, deep < 0.8 && block ? P.PALE : P.DUST);
      } else g.setTurf(x, y, prob(14) ? ORE_ROCK(pick(["iron", "titanium", "silver", "gold", "uranium"]), "carrow") : ROCK("carrow"));
    }
  }
  const free = (x: number, y: number) => !!g.getTurf(x, y)?.startsWith("/turf/open") && !g.objsAt(x, y).length;
  const out = (dx: number, dy: number, ...obs: (string | MapAtom)[]) => {
    const [x, y] = [X(dx), my + dy];
    if (free(x, y)) put(g, x, y, ...obs);
  };
  // The unfinished one, in the bed it was cut from
  const [ux, uy] = [mx, my + 3];
  P.UNFINISHED.forEach((t, k) => g.add(ux, uy + k, t));
  for (let dx = -2; dx <= 3; dx++) for (let dy = 0; dy <= 1; dy++) g.add(ux + dx, uy + dy, P.FOOT, { name: "quarry bed", desc: "The rock the colossus lies in. Bronze wedges are still set along the line where it was to be split off." });
  stand(g, X(-7), my + 6, P.CRANE, "crane");
  stand(g, X(8), my - 7, P.LAMP_OUT, "lamp_out");
  stand(g, X(10), my + 1, P.LAMP_LIT, "lamp_out");
  // Blocks squared and waiting, in rows; and spoil
  for (const [dx, dy] of [[-8, -4], [-8, -6], [-6, -6], [-6, -4], [-4, -6]] as Pt[]) out(dx, dy, o(P.BENCH, { name: "squared block", desc: "A block of the city, cut and never carried. There is a mason's mark on the end of it: a small, pleased-looking face.", density: true }));
  out(5, -5, P.DRUM(0));
  out(-9, 1, P.HAND);
  out(6, 8, P.HEAD);
  for (let k = 0; k < 16; k++) out(rand(-W, W), rand(-H, H), P.RUBBLE(rand(2, 4)));
  for (let k = 0; k < 6; k++) out(rand(-W, W), rand(-H, H), P.BOULDER(rand(0, 4)));
  out(-2, 0, P.ADZE, tablet("tablet: the masons' tally", "<i>Wedged under the colossus's elbow, where the dust couldn't get at it. Translation on the back.</i><br><br>Sixth day. The face is done. It isn't anybody. They wanted it to be somebody, and we said, put anybody up there and everybody else will feel left out.<br><br>Seventh day. We were going to do the sign today: which of the four, nobody has said. My daughter says there ought to be a fifth, for the ones who mind the house while the rest are out.<br><br>Eighth day. They are ringing the bell. We will finish it aft"));
  out(-4, 8, ...coffer({ type: "/obj/item/stack/sheet/mineral/titanium", vars: { amount: 20 } }, { type: "/obj/item/stack/sheet/mineral/silver", vars: { amount: 15 } }, "/obj/item/pickaxe/drill"));
  for (let k = 0; k < 5; k++) out(rand(-9, 9), rand(-9, 9), pick(["/obj/item/stack/ore/titanium", "/obj/item/stack/ore/gold", "/obj/item/stack/ore/silver"]), "/obj/item/stack/ore/iron");
  out(3, -8, named(TENDER, "tender", "It has been stacking the chips from the unfinished colossus by size, smallest to largest, for three thousand years. There is one it can't decide about."));
  out(7, -3, P.STAKE);
}
