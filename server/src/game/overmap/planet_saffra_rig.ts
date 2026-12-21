// The harvester rig Golden Mean (a departure, docs/2026-12-20-space.md), drawn deck by deck in layers (drafting.ts).
// She is a spice harvester of an independent charter: a hull the size of a warehouse on four crawler tracks, with a
// scoop in her bow that planed the top off a dune, a throat of sifting screens behind it, a mill, a hopper, and
// quarters for the dozen who worked her. A carryall set her down on a blow and was to lift her off again when the
// worm came. On the thirty-third day it dropped her, and its lifting frame with her. She was nine miles of plasma
// from the landing shelf, which is eleven miles off, and by then nobody aboard much wanted to go.
//
// She lies bow east, as she was working. The wind has been at her from the west since: her stern is stove in and
// full of sand, and a dune has climbed over the first of her tracks. Her isotope cells are good for a century, and
// the mill deck is still under power.
import { EAST, NORTH, WEST } from "@vmstation/shared";
import { defineType } from "../../engine/typetree";
import type { PlanetGrid, Legend } from "./planet_builder";
import { A } from "./planet_parts";
import { Draft, at, bulb, light, many, mount, named, o, paper, type Mark, type Obj } from "./drafting";
import { CABLE, DECK, DECK_DARK, LUG, MARK, PLATE, SCOOP, SHALLOW, SIEVE, STACK, STACK_TOP, TRACK, TRACK_L, TRACK_R } from "./planet_saffra_parts";

const SPICE = "/obj/item/reagent_containers/food/snacks/spice";
const RUIN = `${A("desert")}/ruin`;
const LIVE = `${A("desert")}/building`;

/** Charter harvesters are painted the colour of what they dig, so that the sand shows less */
const HULL = "/turf/closed/wall/mineral/titanium/saffra_rig";
defineType(HULL, "/turf/closed/wall/mineral/titanium", { name: "harvester hull", desc: "Plate as thick as your hand, painted ochre once. The windward side is bare bright metal now, and pitted like a thimble.", color: "#c79a48" });
const BULK = `${HULL}/inner`;
defineType(BULK, HULL, { name: "harvester bulkhead", desc: "An inner wall of the rig, with the charter's stencil on it every few yards: GOLDEN MEAN. FAIR SHARES.", color: "#9a8256" });

/** A row of a layer in the widths of the rooms it crosses, so that a slip of one character is caught where it is */
const cut = (...widths: number[]) => (...parts: string[]) => {
  if (parts.length !== widths.length) throw new Error(`Golden Mean: a row of ${parts.length} parts where ${widths.length} go`);
  parts.forEach((p, i) => {
    if ([...p].length !== widths[i]) throw new Error(`Golden Mean: '${p}' is not ${widths[i]} wide`);
  });
  return parts.join("");
};
//               out hull engine wall hopper wall lock wall bunks wall mess wall cab  hull out
const north = cut(2, 1, 6, 1, 10, 1, 3, 1, 6, 1, 4, 1, 4, 1, 2);
//               out hull engine wall gangway hull out
const mid = cut(2, 1, 6, 1, 31, 1, 2);
//               out hull engine wall stores wall lock wall mill wall throat hull out
const south = cut(2, 1, 6, 1, 10, 1, 3, 1, 10, 1, 5, 1, 2);
const whole = cut(44);
const none = (n: number) => ".".repeat(n);
/** A run of nothing with a few things in it */
const run = (n: number, things: Record<number, string>) => [...none(n)].map((c, i) => things[i] ?? c).join("");

export const RIG_W = 44;
export const RIG_H = 17;
/** Where her south hatch is, counted from her bottom left corner */
export const RIG_HATCH = 22;

const PLAN = [
  whole("          ========)   _ (=============)     "),
  whole(` T${"#".repeat(20)}D${"#".repeat(14)}WWWW#  `),
  north(" S", "#", "eeeeee", "%", "hhhhhhhhhh", "%", "vvv", "%", "bbbbbb", "%", "mmmm", "%", "kkkk", "W", "  "),
  north(" n", "#", "eeeeee", "%", "hhhhhhhhhh", "%", "vvv", "%", "bbbbbb", "%", "mmmm", "%", "kkkk", "W", "  "),
  north("  ", "g", "seeeee", "%", "hhhhhhhhhh", "%", "vvv", "%", "bbbbbb", "%", "mmmm", "%", "kkkk", "W", "  "),
  north(" n", "#", "eeeeee", "%", "hhhhhhhhhh", "%", "vvv", "%", "bbbbbb", "%", "mmmm", "%", "kkkk", "W", "  "),
  north("  ", "#", "eeeeee", "%", "%%%%%H%%%%", "%", "%d%", "%", "%%B%%%", "%", "%M%%", "%", "%K%%", "#", "  "),
  mid("  ", "g", "sseeee", "%", "c".repeat(31), "W", "  "),
  mid("  ", "g", "ssseee", "E", "c".repeat(31), "W", "  "),
  south("  ", "#", "sseeee", "%", "%%%%Y%%%%%", "%", "%d%", "%", "%%%%P%%%%%", "%", "%%I%%", "#", "  "),
  south(" n", "#", "eeeeee", "%", "tttttttttt", "%", "vvv", "%", "pppppppppp", "%", "iiiii", "#", "  "),
  south("  ", "#", "eeeeee", "%", "tttttttttt", "%", "vvv", "%", "pppppppppp", "%", "iiiss", "O", "1 "),
  south(" n", "#", "eeeeee", "%", "tttttttttt", "%", "vvv", "%", "pppppppppp", "F", "iisss", "O", "2 "),
  south(" T", "#", "eeeeee", "%", "tttttttttt", "%", "vvv", "%", "pppppppppp", "%", "iiiss", "O", "3 "),
  south(" S", "#", "eeeeee", "%", "tttttttttt", "%", "vvv", "%", "pppppppppp", "%", "iiiii", "#", "  "),
  whole(`  ${"#".repeat(20)}D${"#".repeat(19)}  `),
  whole("    (=============)   _ (=============)     "),
];

// ---- what is aboard ----
const FURNITURE = [
  whole(none(44)),
  whole(none(44)),
  north("..", ".", "..RR.x", ".", "KKkKK.KKKK", ".", "r.C", ".", "X.B.X.", ".", "fOs.", ".", "oUo.", ".", ".."),
  north("..", ".", "H.....", ".", "KK.KK.jKKk", ".", "...", ".", "L....t", ".", "....", ".", ".m.e", ".", ".."),
  north("..", ".", "....Z.", ".", "......j...", ".", "n.A", ".", "L.....", ".", "TTa.", ".", "...o", ".", ".."),
  north("..", ".", "H...Z.", ".", "KKKk..KKKK", ".", "...", ".", "B..X.B", ".", "....", ".", "i...", ".", ".."),
  whole(none(44)),
  mid("..", ".", "..G...", ".", run(31, { 3: "j", 11: "u", 24: "j" }), ".", ".."),
  mid("..", ".", "...y..", ".", run(31, { 1: "u", 18: "v" }), ".", ".."),
  south("..", ".", "....z.", ".", none(10), ".", "...", ".", none(10), ".", ".....", ".", ".."),
  south("..", ".", "H.....", ".", "WW......PP", ".", "...", ".", "11...232.5", ".", "S...S", ".", ".."),
  south("..", ".", "..qq..", ".", "........P.", ".", "A.r", ".", "....6.6.6.", ".", ".....", ".", ".."),
  south("..", ".", "H....q", ".", "V........Q", ".", "...", ".", "8777777777", "7", "77777", ".", ".."),
  south("..", ".", "......", ".", "........II", ".", "n.n", ".", "..........", ".", ".....", ".", ".."),
  south("..", ".", "..R..w", ".", "JJ.....NNN", ".", "...", ".", "5.9..4...5", ".", "S.0.S", ".", ".."),
  whole(none(44)),
  whole(none(44)),
];

/** What hangs on her walls */
const FITTINGS = [
  whole(none(44)),
  whole(none(44)),
  north("..", ".", "..l...", ".", "..l....l..", ".", "...", ".", ".l..l.", ".", "...l", ".", "....", ".", ".."),
  north("..", ".", "......", ".", "..........", ".", "s..", ".", "......", ".", "....", ".", "....", ".", ".."),
  whole(none(44)),
  whole(none(44)),
  whole(none(44)),
  mid("..", ".", "......", ".", run(31, { 2: "l", 7: "x", 9: "l", 15: "l", 20: "l", 25: "x", 26: "l" }), ".", ".."),
  whole(none(44)),
  whole(none(44)),
  south("..", ".", "......", ".", "..........", ".", "...", ".", "..L....L..", ".", ".....", ".", ".."),
  whole(none(44)),
  south("..", ".", "......", ".", "..........", ".", "..s", ".", "..........", ".", ".....", ".", ".."),
  whole(none(44)),
  south("..", ".", "..l...", ".", "...l..l...", ".", "...", ".", "..L....L..", ".", "..l..", ".", ".."),
  whole(none(44)),
  whole(none(44)),
];

const DISCIPLINE = "Stencilled on a steel plate.<br><br><b>SAND DISCIPLINE</b><br>1. Mask on before the hatch opens.<br>2. Walk, don't march. Break step on open sand.<br>3. One scoop to a bloom, then move on.<br>4. A hum underfoot means RUN: for the rig, or for rock.<br>5. The thumper crew goes out first and comes back last.";

const crate = (n: number): Obj[] => [named("/obj/structure/closet/crate", "sealed spice crate", "A charter crate, banded and wax-sealed, with a lot number in orange paint. It smells of cinnamon through the lid."), ...many(SPICE, n)];

/** Draws her with her bottom left corner at (x0, y0), over whatever was there */
export function goldenMean(g: PlanetGrid, x0: number, y0: number, roll: () => number) {
  const D = new Draft(g, x0, y0, PLAN, "the Golden Mean");
  const deck = (turf: string, area = RUIN): Legend => ({ turf, area, clear: true });
  const door = (name: string, type = "/obj/machinery/door/airlock/maintenance"): Legend => ({ turf: PLATE, area: LIVE, clear: true, objs: [o(type, { name })] });
  const outside = (...objs: Obj[]): Legend => ({ turf: SHALLOW, clear: true, objs });
  D.lay({
    "#": { turf: HULL, area: RUIN, clear: true },
    "%": { turf: BULK, area: RUIN, clear: true },
    W: { turf: PLATE, area: RUIN, clear: true, objs: ["/obj/effect/spawner/structure/window/shuttle"] },
    // Where the stern is stove in, and what has come through it
    g: { turf: SHALLOW, area: RUIN, clear: true, objs: [named("/obj/structure/girder/displaced", "sprung frame", "A frame of the stern, sprung out of true when she was dropped. The plate it held is somewhere under the dune.")] },
    s: deck(SHALLOW),
    e: deck(PLATE),
    h: deck(DECK_DARK),
    v: deck(PLATE),
    b: deck(DECK),
    m: deck(DECK),
    k: deck(DECK_DARK),
    c: deck(DECK),
    t: deck(PLATE),
    p: deck(DECK_DARK, LIVE),
    i: deck(PLATE),
    O: deck(SHALLOW),
    F: { turf: PLATE, area: LIVE, clear: true, objs: ["/obj/structure/plasticflaps"] },
    _: { turf: PLATE, clear: true },
    D: door("Golden Mean", "/obj/machinery/door/airlock/external"),
    d: door("Sand Lock"),
    H: door("Hopper", "/obj/machinery/door/airlock/mining"),
    B: door("Crew Deck"),
    M: door("Galley"),
    K: door("Cab", "/obj/machinery/door/airlock/command"),
    E: door("Drive Room", "/obj/machinery/door/airlock/engineering"),
    Y: door("Stores"),
    P: door("Mill Deck", "/obj/machinery/door/airlock/mining"),
    I: door("Screens", "/obj/machinery/door/airlock/mining"),
    "=": outside(TRACK),
    "(": outside(TRACK_L),
    ")": outside(TRACK_R),
    n: outside(o("/obj/structure/shuttle/engine/propulsion/burst", { name: "drive unit", desc: "One of the rig's four crawler drives, sanded to bare metal on the windward side. It would turn over tomorrow, given plasma.", dir: WEST })),
    S: outside(STACK),
    T: { clear: true, objs: [STACK_TOP] },
    1: outside(SCOOP("t")),
    2: outside(SCOOP("m")),
    3: outside(SCOOP("b")),
  });

  const bed = (sheet = "/obj/item/bedsheet/yellow"): Obj[] => ["/obj/structure/bed", sheet];
  const dead = (...with_: Obj[]): Obj[] => [...bed(), named("/obj/effect/decal/remains/human", "remains", "Lying straight, hands folded, in a bunk made up as if for inspection. Whoever this was went to bed and didn't mind."), ...with_];
  const furniture: Record<string, Mark> = {
    // The drive room
    H: o("/obj/structure/shuttle/engine/heater", { name: "drive heater", desc: "It takes plasma in at one end and puts fire out at the other, by way of the drive unit through the wall. The gauge on it reads EMPTY in three languages.", dir: WEST }),
    R: named("/obj/machinery/power/rtg", "isotope cell", "One of the rig's power cells: a slug of something that will be warm for a century, in a jacket of fins. It ticks as it works. It is still working."),
    Z: "/obj/machinery/power/smes",
    x: ["/obj/structure/closet/toolcloset"],
    G: named("/obj/structure/girder", "fallen frame", "A frame member, down across the deck where the stern gave."),
    y: ["/obj/structure/table", at("/obj/item/wrench", -6, 3), at("/obj/item/weldingtool", 6, -2), at("/obj/item/stock_parts/cell/high", 0, 8)],
    z: [named("/obj/effect/decal/remains/human", "remains in a boiler suit", "Sitting against the number two heater with a tin mug in what was a hand."), "/obj/item/clothing/head/hardhat/weldhat/orange", "/obj/item/reagent_containers/food/drinks/flask", paper("drive log", "<b>DRIVE LOG, G.M.</b> T. Brandt, chief.<br><br><b>Day 31.</b> Carryall set us down on the new blow at dawn and went back up for the relief crew. Good colour. Master says forty crates and we lift.<br><br><b>Day 33.</b> Storm, and wormsign in it. Carryall came in under the weather to pull us, and the number three shackle let go with the rig a man's height off the sand. We came down level. The lifting frame came down along the north side. The carryall I did not see come down: it went away east, low, trailing the other three cables.<br><br><b>Day 34.</b> Tracks sound. Drives sound. Plasma for nine miles, and the shelf is eleven. I told the master. She laughed.<br><br><b>Day 40.</b> Nobody has asked me about fuel for a week. Fen has stopped cooking. They sit in the hopper with the lids off.<br><br><b>Day 46.</b> Oduya took the scout flier to find the strip the smugglers use, with a crate to buy fuel. I watched her go. She flew as if she could see the wind.<br><br><b>Day 52.</b> I had some. I see why nobody asked.<br><br>The cells are good for a hundred years. Somebody should keep the mill turning. It seems to matter that it keeps turning.")],
    q: named("/obj/machinery/portable_atmospherics/canister", "fuel canister", "A plasma canister in the charter's ochre. The needle is on the pin. There are three of them, and all three are like this."),
    w: [named("/obj/structure/closet/crate/engineering", "drive spares"), "/obj/item/stack/cable_coil", "/obj/item/stock_parts/cell/high", "/obj/item/stack/sheet/metal", "/obj/item/storage/toolbox/mechanical"],
    // The hopper: forty crates, near enough. What has been opened has been opened carefully
    K: [],
    k: [named("/obj/structure/closet/crate", "opened spice crate", "The seal is cut, neatly, and the lid set back on. It is a third empty. Somebody was taking it a little at a time."), SPICE],
    j: [at(SPICE, -5, 4), at(SPICE, 6, -3), named("/obj/item/reagent_containers/glass/bowl", "tin dish", "A mess tin with orange dust in the corners.")],
    // The sand locks
    r: ["/obj/structure/rack", at("/obj/item/shovel", -4, 2), at("/obj/item/shovel", 4, 0), "/obj/item/storage/bag/plants", "/obj/item/storage/bag/plants"],
    C: ["/obj/structure/closet", "/obj/item/clothing/suit/hooded/explorer", "/obj/item/clothing/mask/gas/explorer", "/obj/item/clothing/shoes/workboots/mining", "/obj/item/storage/backpack/duffelbag"],
    n: [o("/obj/structure/chair", { dir: EAST })],
    A: ["/obj/structure/rack", at("/obj/item/clothing/mask/bandana/gold", -5, 3), at("/obj/item/clothing/mask/bandana/gold", 5, 3), at("/obj/item/clothing/mask/bandana/gold", 0, -3), at("/obj/item/clothing/glasses/sunglasses", 0, 6), "/obj/item/gps"],
    // The crew deck
    B: bed(),
    X: dead(),
    L: ["/obj/structure/closet/cabinet", "/obj/item/clothing/glasses/sunglasses", "/obj/item/storage/backpack/duffelbag"],
    t: ["/obj/structure/table", at("/obj/item/toy/cards/deck", -5, 2), at("/obj/item/reagent_containers/food/drinks/bottle/rum", 7, 5), at(SPICE, 2, -5)],
    // The galley
    f: [named("/obj/structure/closet/crate/freezer", "cold box", "The rig's cold box. It has not been cold for years."), named("/obj/item/reagent_containers/food/snacks/grown/ash_flora/cactus_fruit", "tin of peaches", "Not peaches, when you look. Somebody relabelled a tin of pickled cactus so that there would be peaches."), "/obj/item/storage/box/donkpockets"],
    O: ["/obj/structure/table", "/obj/machinery/microwave"],
    s: ["/obj/structure/sink"],
    T: ["/obj/structure/table", at("/obj/item/trash/plate", -4, 3), at("/obj/item/kitchen/fork", 7, 0)],
    a: [o("/obj/structure/chair", { dir: NORTH })],
    // The cab
    o: "/obj/structure/frame/computer",
    U: ["/obj/structure/table", named("/obj/item/key", "rover key", "A key on a loop of orange tape. The fob says STORES."), paper("harvest plot", "<i>A plotting sheet under a scratched perspex cover, inked over many times.</i><br><br>The blows are ringed in orange grease pencil and dated. No ring is older than a season: they move. Each has a tail drawn from it, always to the east, the way the wind lays the colour down.<br><br>Lanes are ruled across the tails, never the heads. In the margin: <b>STAKE THE TAIL. LEAVE THE HEAD ALONE. THE HEAD IS WHERE IT COMES UP TO BREATHE.</b><br><br>Rock is hatched in red and every patch of it has a name. The Shelf. The Teeth. Some have a second name written under the first, in another hand: SAFE.")],
    m: [o("/obj/structure/chair/comfy/shuttle", { dir: NORTH }), named("/obj/effect/decal/remains/human", "remains of the rig master", "In the master's chair, facing the glass and the dunes beyond it, boots up on the console frame."), "/obj/item/clothing/head/hardhat/orange", paper("rig master's last entry", "<b>HARVESTER RIG GOLDEN MEAN, INDEPENDENT CHARTER</b><br><br>For whoever finds her.<br><br>The hopper is full. Forty crates, near enough. One crate is a year's pay on any dock in the sector, and the company would give a fleet for the map of where it came from.<br><br>We are not going to sell it. We stopped wanting to round about the second week. You will understand when you have had some.<br><br><b>What we learned, so you live longer than the first crew did:</b><br>1. Cover your face when the wind gets up. The sand takes skin.<br>2. After a storm the dunes are orange again. It comes up from below. Something down there <i>makes</i> it.<br>3. That something hears digging. Scoop once and walk on, and it sleeps. Scoop and scoop and scoop in one place and the sand starts to hum. When it hums you have a minute and a half.<br>4. It does not come onto rock. It does not come onto steel. Stand on the rig.<br><br>The drives are sound. She only wants fuel. We just never fed her again.")],
    e: [o("/obj/structure/chair/comfy/shuttle", { dir: NORTH })],
    i: ["/obj/structure/table", "/obj/item/claim_flag/settlers", "/obj/item/claim_flag/settlers", at("/obj/item/radio", -6, 4), at("/obj/item/flashlight/flare", 5, 2), at("/obj/item/flashlight/flare", 8, -2)],
    // The gangway
    u: ["/obj/effect/decal/cleanable/dirt"],
    v: [at("/obj/item/shovel", 3, -4), "/obj/effect/decal/cleanable/dirt"],
    // Stores
    W: named("/obj/structure/reagent_dispensers/watertank", "water tank", "The rig's water. The crew were careful with it to the end: it is two thirds full."),
    P: ["/obj/structure/rack", "/obj/item/stack/sheet/metal", "/obj/item/stack/rods", "/obj/item/stack/cable_coil"],
    V: named("/obj/vehicle/ridden/atv", "sand rover", "A four-wheeled runabout for staking lanes, with balloon tyres. It has been sat here on its stand since before the drop. The key is not in it."),
    Q: [named("/obj/structure/closet/crate/engineering", "lane kit"), "/obj/item/stack/marker_beacon/ten", "/obj/item/twohanded/binoculars", "/obj/item/gps", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare"],
    I: ["/obj/item/stack/sheet/plasteel", "/obj/item/stack/sheet/metal"],
    J: named(TRACK, "spare track link", "A spare link, chocked against the bulkhead. It weighs as much as the rover."),
    N: [named("/obj/structure/closet/crate", "empty spice crate", "Banded, lined and never filled.")],
    // The mill deck: under power still, and everything a harvest needs
    1: [named("/obj/structure/closet/crate", "empty spice crates", "A nest of charter crates, never sealed."), "/obj/item/storage/bag/plants", "/obj/item/storage/bag/plants", "/obj/item/storage/backpack/duffelbag"],
    2: ["/obj/structure/table", at("/obj/item/reagent_containers/glass/beaker/large", -6, 4), at("/obj/item/reagent_containers/glass/beaker/large", 6, 4), at("/obj/item/reagent_containers/glass/beaker", 0, -4)],
    3: "/obj/machinery/chem_master",
    4: ["/obj/structure/table", at("/obj/item/storage/pill_bottle", -6, 3), at("/obj/item/storage/pill_bottle", 5, 0), "/obj/item/storage/box/beakers"],
    5: "/obj/machinery/smartfridge/drying_rack",
    6: "/obj/machinery/reagentgrinder",
    7: o("/obj/machinery/conveyor", { dir: WEST }),
    8: [named("/obj/structure/closet/crate", "crate at the belt's end", "Open under the end of the belt, half full, as it was left. The belt stopped. The mill didn't."), ...many(SPICE, 3)],
    9: ["/obj/structure/table", at("/obj/item/pen", 6, -3), paper("assay sheet", "<b>ASSAY, LOT 40</b><br><br>Moisture: nil.<br>Grit after second screen: under one part in fifty.<br>Colour: deep orange, even.<br>Milled fine and pressed, it holds its strength. Left in the handful it keeps for years.<br><br><i>The ruled columns stop here. The rest goes round the edge of the sheet, and the page has been turned as it was written.</i><br><br>one handful and you hear them. two and the hands. three and the voice. past that the eye opens and it does not shut. Lindqvist says the mill sings in the same key as the thing under the sand and I have listened and she is right")],
    // The screens
    S: SIEVE,
    0: [named("/obj/effect/decal/remains/human", "remains by the screens", "Face down beside a rake, as if resting between passes."), "/obj/item/cultivator", "/obj/item/clothing/mask/bandana/gold"],
  };
  // The hopper's crates hold what they hold: no two alike
  const rows = FURNITURE.map((r) => [...r]);
  D.lay(furniture, FURNITURE, "the furniture");
  rows.forEach((row, r) => row.forEach((ch, c) => ch === "K" && D.put(c, r, ...crate(roll() < 0.3 ? 3 : roll() < 0.55 ? 2 : 1))));

  D.hang({
    l: bulb(),
    L: light(),
    x: mount("/obj/structure/extinguisher_cabinet", "cabinet"),
    s: mount("/obj/structure/sign/warning", "sign", { name: "SAND DISCIPLINE", desc: DISCIPLINE }),
  }, FITTINGS);
  D.trim("p", "yellow").trim("h", "brown").trim("b", "neutral").trim("m", "bar").trim("k", "blue");

  // The galley's rota, pinned where everybody would see it
  D.put(34, 4, paper("galley rota", "<b>GALLEY ROTA</b><br><br><b>Week 5:</b> Fen / Brandt / Oduya / Sato / Fen / Lindqvist / Brandt<br><b>Week 6:</b> Fen / <s>Oduya</s> / Sato / Fen / Fen / <s>Lindqvist</s> / Fen<br><b>Week 7:</b> Fen / Fen / Fen /<br><br><i>Across the bottom, in grease pencil:</i> nobody is hungry. there is a tin of peaches in the cold box for whoever comes. F."));
  // One of the dead kept a journal (spice.ts)
  D.put(25, 2, "/obj/item/paper/spice_journal", "/obj/item/clothing/glasses/sunglasses");
  // Chalked on the hopper's wall
  D.hang({ c: mount("/obj/structure/sign/warning", "sign", { name: "chalked tally", desc: "Strokes in fives, thirty-nine of them, and under them in capitals: FORTY. LIFT TOMORROW. Under that, smaller, in another hand: what for?" }, NORTH) }, PLAN.map((_, r) => (r === 2 ? run(44, { 15: "c" }) : none(44))));
  // Sand through the gangway from the stern, and oil where the drives stood
  for (const [c, r] of [[10, 7], [11, 8], [12, 8], [10, 8]]) D.put(c, r, o(MARK, { iconState: "drift", dir: EAST }));
  for (const [c, r] of [[6, 4], [5, 11], [7, 13]]) D.put(c, r, "/obj/effect/decal/cleanable/oil");

  // The lifting lugs at her four corners, and what is left of the cables
  for (const [c, r] of [[2, 1], [41, 1], [2, 15], [41, 15]]) D.put(c, r, LUG);
  D.put(42, 1, CABLE(0));
  D.put(43, 0, CABLE(1));

  // The carryall's lifting frame, lying along her north side where it fell
  const F = new Draft(g, x0 + 23, y0 + RIG_H + 1, [
    "g--g--g--g.....",
    "|.....|..~.....",
    "g--g..g~~~.L...",
  ], "the lifting frame");
  const beam = named("/obj/structure/lattice", "lifting frame", "A truss of the carryall's lifting frame, as long as the rig is wide. It was never meant to touch the ground.");
  F.lay({
    g: [named("/obj/structure/girder", "lifting frame node", "Where four trusses of the lifting frame met. The hook block that hung under this one is a few yards off, with its shackle pin sheared.")],
    "-": [beam],
    "|": [beam],
    "~": [CABLE(0)],
    L: [LUG, CABLE(1)],
  });
}
