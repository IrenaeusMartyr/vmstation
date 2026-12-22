// The rim of the Dandelion's head (a departure, docs/2026-12-21-frontier.md): the bridge in the bow, and the rest of the
// ship's work round Ring Street from it, with a gate to the valley on each side. Clockwise from the bow: bridge, chart
// room, starboard bow battery, naturalists, marshal and armoury, the Morning Room, boarding pods, starboard beams,
// shield works, bunkhouse, muster hall, laundry, galley, port beams, sensor works, waking room, officers' cabins, sick
// bay and surgery, port bow battery, and the captain's cabin, next door to the bridge again.
import { HELM } from "../../overmap/helm";
import { NT_BUNK } from "../ships/perihelion";
import { A, EAST, F, FLAG, FR, NORTH, NOTE, SOUTH, WEST, armchair, at, bed, big, books, box, chair, closet, comp, crate, crewLocker, cupboard, glass, greenLamp, lampOn, locker, many, mug, named, o, rack, seat, snack, start, stool, suit, table, tea, wallmed, with_, wood } from "./common";
import { airlock } from "./doors";
import type { Keel } from "./kit";
import { BULKHEAD, CLOCKLAMP, EMBLEM, HULL, PAVING, POD_OPEN, SAMPLES, SKEP, WAY } from "./parts";

const WOOD = "/turf/open/floor/wood";
const CARPET = "/turf/open/floor/carpet";
const DARK = "/turf/open/floor/plasteel/dark";
const WHITE = "/turf/open/floor/plasteel/white";
const BLUE = "/turf/open/floor/mineral/titanium/blue";

export function rim(D: Keel) {
  // ================= the bridge =================
  D.door(55, 10, "bridge", BLUE, ...airlock("command/glass", "Bridge", A.command)).door(56, 10, "bridge", BLUE, ...airlock("command/glass", "Bridge", A.command));
  D.cover(52, 4, 59, 7, DARK).fill(54, 8, 57, 9, CARPET);
  D.furnish("the bridge", 44, 1, with_({
    A: start("mind"),
    H: o(HELM, { dir: SOUTH }), S: o(FR.SENSORS, { dir: SOUTH }), T: o(FR.TACTICAL, { dir: SOUTH }), N: o(FR.ENGINEERING, { dir: SOUTH }), C: o(FR.CONTRACTS, { dir: SOUTH }),
    c: comp("crew", "who is where"), a: comp("station_alert", "ship's alarms"), o: comp("communications", "communications console"), m: comp("monitor", "power monitor"),
    W: FR.WAR_TABLE, K: [seat(NORTH, "captain's chair"), start("captain")], M: [seat(NORTH, "mate's chair"), start("mate")],
    P: [seat(NORTH, "pilot's seat"), start("helm")], G: [seat(NORTH, "marshal's seat"), start("gunner")],
    1: [glass, at("/obj/item/twohanded/binoculars", -5, 5), NOTE("standing orders for the watch", "<b>THE WATCH</b>", "", "<b>Helm:</b> she weighs what a town weighs. Decide where you want to be, then decide it again an hour sooner.", "<b>Sensors:</b> look at a world before anybody falls in love with it.", "<b>Guns:</b> both beam batteries, three cannon, one missile tube. Ask nicely first. Then ask loudly.", "<b>Everyone:</b> she does not land. People will ask you to land her. <i>She does not land.</i>")],
    2: [glass, at("/obj/item/megaphone", -5, 6), at(tea, 7, 2)],
    3: [glass, at("/obj/item/folder/blue", -4, 3), at("/obj/item/pen", 5, 0), NOTE("reckoning", "<b>Day 14,611.</b> Forty years and eleven days.", "", "Course made good: near enough.", "Speed: sufficient.", "Passengers: two hundred asleep, sixty-one awake, one on the way (the baker's).", "", "The Reach is off the bow and it is <b>full of people</b>. Nobody told us there would be people. We have put the kettle on.")],
    4: [glass, at("/obj/item/gps", -6, 4), at("/obj/item/clipboard", 5, 3)],
    5: [glass, at("/obj/item/toy/figure/captain", -4, 8, { name: "small painted captain", desc: "Every captain has been given one by the school. This is the fifth. The hat comes off." }), at(mug, 7, 4)],
    j: "/obj/structure/filingcabinet/chestdrawer", f: "/obj/structure/filingcabinet", D: "/obj/machinery/holopad",
    g: o("/obj/structure/table/glass", { name: "log table" }),
    L: books("bridge shelf", "Eleven volumes of ship's log, one a captain and then some. The last is open at today.", "engineering_guide"),
    i: "/obj/structure/closet/firecloset", z: [rack, "/obj/item/extinguisher", "/obj/item/crowbar", "/obj/item/flashlight", "/obj/item/flashlight"],
    r: [rack, FLAG, FLAG, "/obj/item/stack/marker_beacon/ten"], t: "/obj/machinery/light/floor",
  }), [
    "##p.<..............>.p##",
    "...t................t...",
    ".1....................3.",
    "..<..Sa1oTmH2CNc3...>...",
    ".....^...G.P.^^.........",
    "p......................p",
    "L...A....K.W.M.........j",
    "L...........t...........",
    "zr.<4...D.........5>.if.",
    "..p.E..##########..X.p..",
  ]);

  // ================= the captain's cabin =================
  D.door(35, 15, "captain", WOOD, ...airlock("wood", "Captain's Cabin", A.command)).door(43, 8, "captain", WOOD, ...airlock("wood", "Captain's Private Door", A.command));
  D.cover(33, 8, 39, 11, CARPET);
  D.furnish("the captain's cabin", 31, 2, with_({
    b: bed("captain", "captain's bunk", "Box-built, narrow, with a rail. All five captains have fallen out of it once."),
    d: "/obj/structure/dresser", t: [wood, greenLamp(), NOTE("private log", "I was four when we left. I remember a gate, and somebody's coat.", "", "I am asked if I am sorry to have spent my life in the middle of somebody else's journey. I tell them that everybody does. It is only that ours has a hull.", "", "There are four other flags out there and each of them thinks it was first. I have told the crew: we didn't come to be first. We came to <b>stay</b>. That's harder, and nobody gives you a medal for it.")],
    T: [wood, at("/obj/item/paper_bin", -6, 4), at("/obj/item/stamp", 7, 6), at("/obj/item/pen", 0, -3)], u: [wood, snack("cookie", -4, 5), at(tea, 6, 4)],
    A: armchair(EAST), B: armchair(WEST), D: "/obj/structure/fireplace",
    k: locker("captain's locker", A.command, "cap", "/obj/item/clothing/under/colony", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/suit/armor/vest", "/obj/item/card/id/gold", FLAG, FLAG, "/obj/item/megaphone"),
    L: books("captain's shelf", "Tide tables for a sea none of them has seen, a cookery book with one page worn through, and a novel with the last chapter cut out, marked: DON'T.", "cooking_to_serve_man", "barman_recipes"),
    m: named("/obj/item/twohanded/required/kirbyplants/random", "captain's lemon tree", "From a pip. From a lemon. From home. It has had one lemon, in the year nineteen, and they drew lots."),
    C: named("/obj/structure/closet/crate/wooden", "sea chest", "Nobody aboard has seen a sea. It came with the bunk."), G: o("/obj/structure/toilet", { dir: EAST }),
    n: [glass, at("/obj/item/toy/figure/borg", 0, 6, { name: "ship in a bottle", desc: "The Dandelion, seven centimetres long. If you hold it to your ear you can hear your own pulse, and the third captain swore it was engines." })],
  }), [
    "###########C",
    "########nLL.",
    "#####b...Lk.",
    "###bd.......",
    "#m.b...A.D.m",
    "............",
    "d...tT..A.B.",
    "....h....u..",
    "p...........",
    "L..........p",
    "Lu.B......##",
    "........####",
    ".s.p.#######",
    "...#########",
    "p.##########",
  ]);

  // ================= the chart room =================
  D.door(76, 15, "charts", WOOD, ...airlock("wood/glass", "Chart Room")).door(68, 8, "charts", WOOD, ...airlock("command/glass", "Bridge", A.command));
  D.cover(71, 7, 76, 10, "/turf/open/floor/carpet/black");
  D.furnish("the chart room", 69, 2, with_({
    W: "/obj/structure/holo_chart", c: comp("ship_registry", "register of ships"),
    t: [wood, greenLamp(), NOTE("on arriving", "The founders' chart has the Reach as one line and the word <b>soil?</b>", "", "We now have: eight worlds, a sun that somebody lit, a port in a rock, three rivals and a filing cabinet with opinions.", "", "I have kept the question mark. It has been right more often than any of us.")],
    T: [wood, at("/obj/item/paper_bin", -6, 3), at("/obj/item/pen", 6, 2), at("/obj/item/folder/blue", 0, -3)],
    u: [wood, at("/obj/item/twohanded/binoculars", 0, 5)], b: "/obj/structure/bookcase/random/reference",
    B: books("pilot books", "How to come into harbours that are forty years behind. Somebody is keeping them up to date from memory.", "detective", "engineering_hacking"),
    f: "/obj/structure/filingcabinet", j: "/obj/structure/filingcabinet/chestdrawer", y: start("mate"), n: [rack, "/obj/item/gps", "/obj/item/gps", "/obj/item/camera", FLAG, "/obj/item/stack/marker_beacon/ten"],
    q: [wood, at("/obj/item/toy/cards/deck", -5, 4), at(mug, 6, 4), NOTE("under the biscuit tin", "WHAT WE CALLED THE WORLDS BEFORE WE KNEW THEIR NAMES<br><br>The Green One. The White One. The One That's On Fire. Gerald. The Wet One. The Dark One. The Quiet One. <b>Not That One.</b>")],
    a: armchair(EAST), A: armchair(WEST), i: "/obj/machinery/photocopier", O: "/obj/machinery/light/floor",
  }), [
    "b###########",
    "bBu.########",
    "....B..#####",
    "f..O...jc###",
    "f..........#",
    "......p.O..n",
    "...ThW.t...n",
    "...h...h...j",
    "p..a.q.A...b",
    "...........b",
    "##.O....p.u.",
    "####...h.T..",
    "#######.....",
    "#########.i.",
    "##########.p",
  ]);

  // ================= the bow batteries =================
  const drill = (side: string) => [table, at("/obj/item/clothing/ears/earmuffs", -6, 4), at("/obj/item/clothing/ears/earmuffs", 6, 4), NOTE(`gun drill, ${side}`, "<b>THE DRILL</b>", "", "1. Is it pirates? <i>Look again.</i> It was the milk run last time.", "2. Open the breech. Shell in, sharp end out.", "3. Close the breech. Count your fingers. Report the count.", "4. Say READY into the wall.", "", "She was built to carry people. Everything in this room came later, one bad week at a time. Keep it clean anyway.")];
  const kit = { t: drill("bow"), s: `${FR.SHELL_RACK}/slug`, b: `${FR.SHELL_RACK}/breacher`, i: `${FR.SHELL_RACK}/ion`, m: `${FR.SHELL_RACK}/missile`, W: "/obj/structure/reagent_dispensers/watertank", x: [rack, "/obj/item/storage/toolbox/mechanical", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/extinguisher"], o: named("/obj/structure/closet/crate/secure/weapon", "ready shells"), k: closet("gun crew's locker", ...many("/obj/item/clothing/suit/armor/vest", 2), ...many("/obj/item/clothing/head/helmet", 2), "/obj/item/radio"), c: comp("security", "outside cameras"), u: stool(NORTH), H: start("hand"), e: [table, "/obj/machinery/cell_charger"], B: "/obj/structure/punching_bag", z: "/obj/structure/weightmachine" };
  D.door(29, 19, "gun_nw", DARK, ...airlock("engineering/glass", "Port Bow Battery", A.crew)).door(82, 19, "gun_ne", DARK, ...airlock("engineering/glass", "Starboard Bow Battery", A.crew));
  D.furnish("the port bow battery", 15, 8, with_({ ...kit, C: o(`${FR.GUN}/cannon`, { dir: NORTH, name: "Good Morning", desc: "A slug cannon. GOOD MORNING is painted along it, because she is the first thing you hear." }), M: o(`${FR.GUN}/missile`, { dir: NORTH, name: "The Last Word", desc: "A missile tube, bought at Candlewick from somebody who was very glad to see it go. Nobody aboard likes it. Everybody aboard has asked if it still works." }), n: [table, at("/obj/item/reagent_containers/food/drinks/mug", -5, 4), at("/obj/item/toy/cards/deck", 5, 2)] }), [
    "#############..",
    "############..b",
    "##########C...s",
    "#########.....i",
    "#######M......s",
    "######.........",
    "#####....u..n..",
    "####........s..",
    "###.........x..",
    "##..........t..",
    "#..........W.E.",
    "mm.o.Bz.kk...##",
    "#######...X.###",
  ]);
  D.furnish("the starboard bow battery", 82, 8, with_({ ...kit, C: o(`${FR.GUN}/cannon`, { dir: NORTH, name: "Good Night", desc: "A slug cannon. GOOD NIGHT is painted along it, in the same hand as her sister, with more feeling." }), D: o(`${FR.GUN}/cannon`, { dir: NORTH, name: "Pardon", desc: "A slug cannon off an old customs boat. PARDON, it says, and the paint is always fresh." }), n: [table, at("/obj/item/toy/figure", 4, 6, { name: "wooden gunner", desc: "Carved in a quiet week. There have been a lot of quiet weeks. There were eleven of these." }), at(mug, -6, 3)] }), [
    "..#############",
    "b..############",
    "s...C##########",
    "i.....#########",
    "s......D#######",
    ".........######",
    "..n.......#####",
    ".s.s.......####",
    ".x..........###",
    ".t...........##",
    ".E.W..........#",
    "##...kk.c.o.bss",
    "###.X...#######",
  ]);

  // ================= the naturalists' room =================
  D.door(91, 28, "science", WHITE, ...airlock("research/glass", "Naturalists' Room")).door(95, 34, "science", WHITE, ...airlock("research/glass", "Naturalists' Room"));
  D.cover(100, 32, 106, 35, "/turf/open/floor/grass");
  D.furnish("the naturalists' room", 86, 21, with_({
    B: FR.ASSAY_BENCH, C: o(FR.ASSAY_BENCH, { name: "second assay bench", desc: "It was the kitchen table of the first ship's naturalist. You can still see the breadboard." }), R: FR.SIGNAL_RACK,
    S: SAMPLES, k: "/obj/structure/closet/specimen_cabinet", f: "/obj/structure/filingcabinet", L: "/obj/structure/bookcase/random/reference",
    1: [table, at(FR.FIELD_SCANNER, -6, 4), at(FR.FIELD_SCANNER, 6, 4), at(FR.FIELD_SCANNER, 0, -4)], 2: [table, at(FR.SAMPLE_CASE, -5, 3), at(FR.SAMPLE_CASE, 6, 3), NOTE("how to use a sample case", "Open it <i>on</i> the world, not in the lander. Put in a bit of what interests you. Shut it. <b>Shut it.</b>", "", "Bring it to a bench. A reading is a fact, and a sample is three facts and a lie. Find the lie.", "", "Right answers make papers. Papers make the ship better. Nobody has ever been able to explain this to the captain, but she signs for the coffee.")],
    3: [table, at("/obj/item/reagent_containers/glass/beaker/large", -6, 5), at("/obj/item/reagent_containers/glass/beaker", 4, 7), at("/obj/item/healthanalyzer", 6, -2)], 4: [table, lampOn(), at("/obj/item/folder/white", 4, 2), NOTE("letter, unposted", "Dear Professor,", "", "You asked me to write when we found soil. You will have been dead some time. We found soil.", "", "It was brown.", "", "I cried like a tap. Yours, etc.")],
    5: [table, at("/obj/item/analyzer", -5, 3), at("/obj/item/hand_labeler", 6, 4)], 6: [table, at("/obj/item/camera", -4, 3), at("/obj/item/camera_film", 7, 2), at(tea, 2, 9)],
    y: [stool(NORTH), start("surveyor")], u: stool(NORTH), g: "/obj/machinery/reagentgrinder", e: "/obj/machinery/seed_extractor", b: "/obj/machinery/biogenerator",
    r: [rack, "/obj/item/pickaxe/mini", "/obj/item/shovel/spade", "/obj/item/shovel/spade", "/obj/item/gps", "/obj/item/mining_scanner", FLAG],
    K: locker("naturalists' locker", A.medical, "science", ...many("/obj/item/clothing/under/colony", 2), ...many("/obj/item/clothing/suit/hooded/wintercoat", 2), "/obj/item/storage/backpack/satchel", "/obj/item/storage/firstaid/regular", FR.FIELD_SCANNER),
    a: "/obj/structure/algae_tank", c: comp("crew", "field party monitor"), H: SKEP, F: "/obj/structure/flora/ausbushes/ppflowers", G: "/obj/structure/flora/ausbushes/fernybush", J: "/obj/structure/flora/ausbushes/lavendergrass", O: "/mob/living/simple_animal/hostile/retaliate/frog",
    q: [wood, at("/obj/item/reagent_containers/glass/beaker", -5, 5), snack("grown/apple", 6, 4)],
  }), [
    "k.kSSSLLf....########",
    "#............########",
    "##...........K#######",
    "###.B3.1C....K#######",
    "####.y...y.....######",
    "#####......2...r#####",
    "######.5....1..R.####",
    "######...........####",
    "#######.6u..34...c###",
    "########....uu....###",
    "########..........g##",
    "#########.p....FG.J##",
    "##########.b..JO.FG.#",
    "##########.e...G.aHF#",
    "###########q.p.F.GaJG",
  ]);

  // ================= the marshal and the armoury =================
  D.door(98, 42, "marshal", DARK, ...airlock("security/glass", "Marshal's Office")).door(104, 44, "armoury", DARK, ...airlock("highsecurity", "Armoury", A.security));
  D.furnish("the marshal's office", 97, 37, with_({
    d: [wood, lampOn(), at("/obj/item/folder/red", 5, 2), NOTE("the law, all of it", "<b>1.</b> Don't.", "<b>2.</b> If you did, say so.", "<b>3.</b> Then help mend it.", "", "There is a cell. It has a rug, a window and a kettle, and in forty years four people have asked to stay on.")],
    c: comp("secure_data", "the book of names", SOUTH), C: comp("security", "cameras", SOUTH), y: [armchair(NORTH, "teal")], m: start("marine"), r: [table, "/obj/machinery/recharger"], l: "/obj/machinery/vending/security", f: "/obj/structure/filingcabinet",
    b: [NT_BUNK, "/obj/item/bedsheet/green"], t: "/obj/structure/toilet", k: crewLocker("deputies' locker", A.security, "sec", ...many("/obj/item/clothing/suit/armor/vest", 3), ...many("/obj/item/clothing/head/helmet", 3), ...many("/obj/item/restraints/handcuffs", 3), "/obj/item/melee/classic_baton"),
    q: [wood, at("/obj/item/toy/cards/deck", -4, 4), at(mug, 6, 5)], g: "/obj/structure/punching_bag",
  }), [
    "f.cC.d..kb##",
    "#....y..k.t#",
    "#m.........#",
    "##.......g.#",
    "##.m..q..r..",
    "##...s.s.l..",
    "##.....m.p.E",
  ]);
  D.furnish("the armoury", 100, 45, with_({
    e: [rack, at("/obj/item/gun/energy/laser", 0, 5), at("/obj/item/gun/energy/laser", 0, 0), at("/obj/item/gun/energy/e_gun", 0, -5)], g: [rack, at("/obj/item/gun/ballistic/shotgun/riot", 0, 4), at("/obj/item/gun/ballistic/shotgun/riot", 0, -2), at("/obj/item/storage/box/rubbershot", -6, 0), at("/obj/item/storage/box/lethalshot", 6, 0)],
    a: [rack, ...many("/obj/item/clothing/suit/armor/riot", 2), ...many("/obj/item/clothing/head/helmet/riot", 2), "/obj/item/shield/riot"], S: `${suit}/security`,
    r: [table, at("/obj/machinery/recharger", -4, 2), at("/obj/item/storage/box/handcuffs", 8, 4)], n: [table, at("/obj/item/storage/box/flashbangs", -4, 4), NOTE("armoury book", "<b>SIGN IT OUT. SIGN IT IN.</b>", "", "Shotgun 1: out, foxes. In.", "Shotgun 2: out, foxes. In. <i>It was the vicar.</i>", "Laser 3: out, birthday candles. <b>No.</b>", "Baton: out. Not in. Cedric, we know.")],
    q: crate("powder and shot", ...many("/obj/item/storage/box/lethalshot", 2), "/obj/item/storage/box/rubbershot"), k: [rack, "/obj/item/twohanded/spear", "/obj/item/twohanded/spear", "/obj/item/melee/classic_baton"],
  }), [
    "eeg..gaaSS",
    "..........",
    "...rn....k",
    "...s.....k",
    "..........",
    "#qqX...pE.",
  ]);

  // ================= the Morning Room: the starboard gate opens across the street from it =================
  D.door(100, 54, "view", WOOD, ...airlock("wood/glass", "The Morning Room")).door(100, 55, "view", WOOD, ...airlock("wood/glass", "The Morning Room"));
  D.cover(103, 53, 107, 57, CARPET);
  D.furnish("the Morning Room", 100, 52, with_({
    a: armchair(EAST, "teal"), A: armchair(WEST), t: [wood, at(tea, -6, 4), at(tea, 6, 4), snack("cookie", 0, -2)], T: [wood, at("/obj/item/twohanded/binoculars", -5, 5), NOTE("visitors' book", "<i>Lovely. Dark.</i>", "<i>Saw a star.</i>", "<i>Saw the same star.</i>", "<i>There's a whole WORLD out there and it's GREEN and I am SEVEN AND A HALF.</i>", "<i>Sat with Mum. She said what's that. I said I think that's it, Mum. I think that's where.</i>")],
    P: "/obj/structure/piano", L: "/obj/structure/bookcase/random/fiction", c: "/obj/machinery/vending/coffee", D: "/obj/structure/fireplace", b: "/obj/structure/chair/stool", R: "/mob/living/simple_animal/pet/cat",
    q: [wood, at("/obj/item/toy/figure/chaplain", -5, 6, { name: "chess bishop", desc: "It has been missing its queen since the year twelve. It has not remarried." }), at("/obj/item/toy/cards/deck", 6, 2)],
  }), [
    "#L.p...L.p#",
    "#......a...",
    "#..at.A..>.",
    "#....R...>.",
    "#..at.A....",
    "#.........#",
    "#D..q...a.#",
    "#..s.s..T.#",
    "Pb......A.#",
    "p.c....p.L#",
  ]);

  // ================= the boarding pods =================
  D.door(98, 67, "pods", DARK, ...airlock("security/glass", "Boarding Pods", A.crew));
  D.furnish("the boarding pods", 98, 63, with_({
    T: o(FR.POD_TUBE, { dir: EAST, name: "boarding pod" }), r: [rack, ...many("/obj/item/clothing/mask/gas", 3), ...many("/obj/item/tank/internals/emergency_oxygen/engi", 3), "/obj/item/crowbar", "/obj/item/crowbar"], d: "/obj/structure/tank_dispenser/oxygen",
    k: crewLocker("boarders' locker", A.security, "sec", ...many("/obj/item/clothing/suit/armor/vest", 2), ...many("/obj/item/clothing/head/helmet", 2), "/obj/item/storage/firstaid/regular"),
    n: [table, NOTE("over the hatch", "FOUR SEATS. ONE WAY.", "", "Take: a friend, a crowbar, a way of saying sorry.", "Drop their shields first. If you have not dropped their shields first you are a <b>firework</b>.", "", "The pods were lifeboats. They still have the biscuits in.")], m: start("marine"), b: "/obj/structure/chair/stool",
  }), [
    "##r.kn...rr.",
    "##..........",
    "##.........#",
    "#..m......T#",
    "#..........#",
    "#..........#",
    "#d.......p##",
    "EX...s....##",
  ]);

  // ================= the beam batteries =================
  D.door(18, 78, "gun_w", DARK, ...airlock("engineering/glass", "Port Beam Battery", A.crew)).door(93, 78, "gun_e", DARK, ...airlock("engineering/glass", "Starboard Beam Battery", A.crew));
  D.furnish("the port beam battery", 5, 72, with_({ ...kit, L: o(`${FR.GUN}/laser`, { dir: WEST, name: "the Kettle, port", desc: "A beam projector. It takes a minute to warm up, and it whistles." }), d: "/obj/structure/closet/radiation", V: [rack, "/obj/item/stock_parts/cell/high", "/obj/item/stock_parts/cell/high", "/obj/item/multitool", "/obj/item/stack/cable_coil"] }), [
    "eV..kx...X#####",
    "L.........#####",
    "..........#####",
    "#......t...####",
    "#......s...####",
    "##..........###",
    "##L.........###",
    "###..........##",
    "###....c...B..#",
    "####E.W....z...",
  ]);
  D.furnish("the starboard beam battery", 92, 72, with_({ ...kit, L: o(`${FR.GUN}/laser`, { dir: EAST, name: "the Kettle, starboard", desc: "A beam projector. Its partner is to port. The gun crews have a competition, and there is a trophy, and the trophy is a kettle." }), d: "/obj/structure/closet/radiation", V: [rack, "/obj/item/stock_parts/cell/high", "/obj/item/stock_parts/cell/high", "/obj/item/multitool", "/obj/item/stack/cable_coil"], K: [table, at("/obj/item/reagent_containers/glass/bucket", 0, 6, { name: "the Kettle Cup", desc: "A kettle with handles soldered on. PORT 19, STARBOARD 19. There is going to be a decider." })] }), [
    "#####X..xkeV...",
    "#####.........L",
    "#####..........",
    "####..t.......#",
    "####..s.......#",
    "###..........##",
    "##..........L##",
    "##...K......###",
    "#..z.......p###",
    "...W..c..E.####",
  ]);

  // ================= the shield works, in the starboard quarter =================
  D.set(83, 89, PAVING, "street").set(84, 90, HULL, "shields").door(84, 89, "shields", DARK, ...airlock("engineering/glass", "Shield Works", A.engineering));
  D.furnish("the shield works", 84, 83, with_({
    G: o(FR.SHIELD_GENERATOR, { name: "shield generator", desc: "It came out of a lighthouse. It still thinks it is keeping ships off the rocks, and nobody has told it." }), g: o(FR.SHIELD_GENERATOR, { name: "second shield generator", desc: "It came with a card: SPARE. It has been running since the year nine." }),
    p: "/obj/structure/coolant_pylon", h: "/obj/machinery/space_heater", c: comp("station_alert", "shield alarms"), n: o(FR.ENGINEERING, { dir: SOUTH }), y: [stool(NORTH), start("engineer")],
    r: [rack, "/obj/item/storage/toolbox/electrical", "/obj/item/multitool", "/obj/item/stack/cable_coil", "/obj/item/clothing/gloves/color/yellow"], f: "/obj/structure/reagent_dispensers/fueltank",
    t: [table, at("/obj/item/storage/belt/utility/full", -4, 6), NOTE("shield log", "<b>Hits taken, forty years:</b>", "", "Dust: 11,402", "Ice: 806", "A rock we should have seen: 1", "Somebody's washing machine: 1", "Shots fired in anger: 0, until this year.", "", "<i>I preferred the washing machine.</i>")],
    k: `${suit}/engine`, q: "/obj/structure/closet/radiation", b: bed("orange", "off-watch cot", "Somebody sleeps here because of the hum. They say they can't sleep without it now. This is a medical matter."), l: "/obj/structure/closet/toolcloset", C: "/mob/living/simple_animal/pet/cat",
  }), [
    "#######rr.l..k.q..",
    "######...........#",
    "#####............#",
    "####......p.p...##",
    "###...p........###",
    "##......G......###",
    "#.............####",
    "..........p..#####",
    ".....p......######",
    "...........#######",
    "...g....C.########",
    ".........#########",
    "..p..p..##########",
    "nct....###########",
    "y.....############",
    "..b.##############",
    "f..###############",
    "h#################",
  ]);

  // ================= the bunkhouse =================
  D.door(73, 95, "bunks", WOOD, ...airlock("public/glass", "Bunkhouse")).door(74, 95, "bunks", WOOD, ...airlock("public/glass", "Bunkhouse"));
  D.cover(73, 98, 79, 100, CARPET);
  const quilts = ["patriot", "green", "blue", "yellow", "purple", "brown"];
  const bunk = (n: number) => [named("/obj/structure/bed", `bunk ${n}`, ["The name on the end has been changed six times.", "It creaks in E flat.", "There is a drawing of a horse on the underside of the shelf. Nobody aboard has seen a horse.", "Somebody has cut forty notches in the rail. The last few are smaller."][n % 4]), `/obj/item/bedsheet/${quilts[n % quilts.length]}`];
  D.furnish("the bunkhouse", 70, 91, with_({
    1: bunk(1), 2: bunk(2), 3: bunk(3), 4: bunk(4), 5: bunk(5), 6: bunk(6), 7: bunk(7), 8: bunk(8), 9: bunk(9), H: start("hand"),
    k: closet("kit locker", "/obj/item/clothing/under/colony", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/storage/box/survival", "/obj/item/clothing/shoes/workboots"), t: [wood, lampOn(), at("/obj/item/toy/cards/deck", 6, 2)],
    T: [wood, at(mug, -6, 4), NOTE("bunkhouse rules", "<b>ONE.</b> Boots off.", "<b>TWO.</b> The person above you is not a noise, they are a neighbour.", "<b>THREE.</b> If you can't sleep, go and sit in the wheat. Everybody does. Nobody will mention it.", "<b>FOUR.</b> Whoever has the accordion: no.")],
    d: "/obj/structure/dresser", q: "/obj/machinery/computer/arcade/orion_trail", l: "/obj/structure/bookcase/random/fiction", A: armchair(WEST), a: armchair(EAST),
  }), [
    "############k",
    "###########..",
    "#########2..3",
    "########.k..k",
    "######4k....5",
    "###.......k.k",
    "#...........6",
    "d.....H....k.",
    "l...aTA......",
    ".....t...H..7",
    "p..H..s....k.",
    "8k.......k.d#",
    ".....H..9.###",
    ".k..qp.k#####",
    ".s....#######",
    "p..##########",
  ]);

  // ================= the muster hall =================
  for (const c of [54, 55, 56, 57]) D.door(c, 99, "muster", WOOD, ...airlock("public/glass", "Muster Hall"));
  // Open to the stem at both corners, with only a firelock between
  for (const c of [43, 44, 45, 66, 67, 68]) D.door(c, 109, "muster", WOOD, "/obj/machinery/door/firedoor");
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) D.put(53 + x, 101 + y, `${EMBLEM}/e_${x}_${y}`);
  D.furnish("the muster hall", 43, 98, with_({
    b: o("/obj/structure/chair/pew", { dir: NORTH }), "(": o("/obj/structure/chair/pew/left", { dir: NORTH }), ")": o("/obj/structure/chair/pew/right", { dir: NORTH }), V: FR.CREW_ARRIVAL, H: start("hand"),
    t: [wood, at("/obj/item/paper_bin", -6, 4), NOTE("order of landing", "<b>LANDING PARTIES</b>", "", "1. Naturalist goes first. If they stop, <b>stop</b>.", "2. Deputies next, looking dangerous. (Cedric: try.)", "3. Flag. Whoever has the flag is not to run.", "4. Everybody else, with a crate each. Nobody walks off a lander empty-handed.", "", "Come home for dinner. If you can't come home for dinner, say so <i>before</i> dinner.")],
    f: [named("/obj/structure/closet/crate/secure/gear", "claim flags", "One for each world, and one over, for luck."), ...many(FLAG, 6), "/obj/item/stack/marker_beacon/ten"], j: "/obj/machinery/jukebox", c: "/obj/machinery/vending/cola", C: "/obj/machinery/vending/snack", l: CLOCKLAMP, D: "/obj/machinery/holopad",
    k: cupboard("coats", ...many("/obj/item/clothing/suit/hooded/wintercoat", 4)), y: "/obj/structure/closet/crate/bin", M: o("/obj/structure/statue/gold/ce", { name: "the Woman With The Spade", desc: "Brass over plaster. She is the first of the founders to have said yes. The spade is real, and is borrowed every spring, and put back." }), q: [wood, at("/obj/item/instrument/violin", -3, 4), at("/obj/item/instrument/guitar", 5, 1)], P: "/obj/structure/piano", s: "/obj/structure/chair/stool",
  }), [
    "p.######################.p",
    "k.P.s..q##########f.f.t..j",
    "..l....................l..",
    "....(b)............(b)...c",
    "...V..................V..C",
    "....(b)............(b)....",
    "..H.....................H.",
    "....(b)............(b)....",
    "....V................V....",
    "....(b)............(b)....",
    "......l..y..M...D..l......",
  ]);

  // ================= the laundry and the baths =================
  D.door(37, 95, "laundry", "/turf/open/floor/plasteel/freezer", ...airlock("public", "Laundry and Baths")).door(38, 95, "laundry", "/turf/open/floor/plasteel/freezer", ...airlock("public", "Laundry and Baths"));
  for (let r = 98; r <= 104; r++) if (r !== 100) D.set(35, r, BULKHEAD, "laundry");
  D.put(35, 100, "/obj/structure/curtain");
  D.cover(29, 99, 31, 101, "/turf/open/water/dandelion_pond", undefined, { name: "the big bath", desc: "Hot. It is on the cooling loop. The captain has asked for this not to be put in writing.", slowdown: 1 });
  D.furnish("the laundry and the baths", 29, 91, with_({
    W: "/obj/machinery/washing_machine", b: "/obj/structure/bedsheetbin", r: [table, at("/obj/item/clothing/under/colony", -5, 3), at("/obj/item/clothing/under/colony", 5, 3)], S: o("/obj/machinery/shower", { dir: SOUTH }), t: o("/obj/structure/toilet", { dir: EAST }), B: [named("/obj/structure/chair/stool", "bath stool")],
    c: cupboard("towels", ...many("/obj/item/bedsheet", 4)), d: ["/obj/item/bikehorn/rubberducky"], k: box("lost socks", ...many("/obj/item/clothing/shoes/sandal", 3)), n: [table, NOTE("the sock agreement", "Any sock not claimed in a year belongs to the ship.", "", "The ship has four hundred and nine socks.", "", "The ship has <b>plans</b>.")], M: "/obj/structure/janitorialcart",
    l: "/obj/structure/closet/jcloset", o: "/obj/machinery/light/floor",
  }), [
    "p############",
    "t.###########",
    "....#########",
    "t....########",
    "....SSS######",
    "..........###",
    "............#",
    "..B...#p...WW",
    "......#....WW",
    "...B.....r..W",
    "......#..nr..",
    "#c..o.#....bb",
    "###...#k.l...",
    "#####.#M.....",
    "#######.h..p.",
    "##########.X.",
  ]);

  // ================= the galley and the mess, in the port quarter =================
  D.set(28, 89, PAVING, "street").set(27, 90, HULL, "galley").door(27, 89, "galley", "/turf/open/floor/plasteel/cafeteria", ...airlock("public/glass", "Galley and Mess"));
  D.cover(10, 83, 21, 86, "/turf/open/floor/plasteel/cafeteria");
  const place = (x: Parameters<typeof at>[0], y: Parameters<typeof at>[0]) => [wood, at(x, -5, 5), at(y, 6, 3)];
  D.furnish("the galley and the mess", 10, 83, with_({
    f: "/obj/structure/closet/secure_closet/freezer/fridge", z: locker("cold store", A.crew, "freezer", "/obj/item/storage/fancy/egg_box", ...many("/obj/item/reagent_containers/food/snacks/meat/slab", 6), "/obj/item/reagent_containers/food/condiment/enzyme"), m: [table, "/obj/machinery/microwave"], P: "/obj/machinery/processor", d: "/obj/machinery/deepfryer", g: "/obj/machinery/deepfryer", v: "/obj/machinery/vending/dinnerware",
    c: [table, at("/obj/item/kitchen/knife", -6, 4), at("/obj/item/kitchen/rollingpin", 4, 0), at("/obj/item/reagent_containers/food/condiment/flour", 8, 8)], C: [table, at("/obj/item/reagent_containers/food/condiment/saltshaker", -5, 5), snack("grown/tomato", 4, 4), snack("grown/carrot", 7, -2)],
    "-": [table, at("/obj/item/reagent_containers/food/snacks/breadslice/plain", -5, 5), at(mug, 6, 4)], n: [table, at("/obj/item/storage/box/donkpockets", 4, 6), NOTE("the board", "<b>TODAY</b>", "Porridge. Then, for lunch, regret.<br><b>TOMORROW</b>", "Goat (not Millicent).<br><b>THURSDAY</b>", "Everybody brings something. Not everybody brings <i>beans</i>.", "", "Food for landing parties: ask the night before. You will get a pie. The pie is not negotiable.")],
    1: place("/obj/item/reagent_containers/food/snacks/pie/applepie", mug), 2: place("/obj/item/toy/cards/deck", mug), 3: place("/obj/item/reagent_containers/food/snacks/soup/stew", "/obj/item/reagent_containers/food/snacks/breadslice/plain"), H: start("hand"),
    b: "/obj/machinery/vending/boozeomat", o: "/obj/machinery/smartfridge/food", K: "/obj/structure/kitchenspike", l: CLOCKLAMP, s: "/obj/structure/chair/stool",
  }), [
    "fzKo.mmPv..#######",
    "#..........g######",
    "#...CcC....d.#####",
    "##.....H.....p####",
    "###--n---.....w###",
    "###.s.s.s.......##",
    "####.............#",
    "#####..s....s.....",
    "######s1s..s2s....",
    "#######s....s.....",
    "########...s....s.",
    "#########.s3s.....",
    "##########.s....l.",
    "###########....s2s",
    "############p...s.",
    "##############....",
    "###############bp.",
    "#################.",
  ]);

  // ================= the sensor works =================
  D.door(13, 67, "sensors", DARK, ...airlock("engineering/glass", "Sensor Works", A.crew));
  D.furnish("the sensor works", 2, 63, with_({
    S: FR.SENSOR_ARRAY, R: FR.SIGNAL_RACK, c: comp("ship/sensors", "listening desk"), p: "/obj/structure/coolant_pylon", y: [stool(NORTH), start("engineer")], a: comp("communications", "long-range set"),
    t: [table, at("/obj/item/radio", -5, 5), at(mug, 6, 4), NOTE("what we have heard", "<b>Year 3:</b> music, faint. <b>Year 4:</b> the same music, fainter.", "<b>Year 11:</b> somebody counting.", "<b>Year 26:</b> <i>Milkweed</i>, our sister, clear as you like: WE'RE DOWN. IT'S LOVELY. BRING JAM.", "<b>Year 27 on:</b> nothing.", "<b>Year 40:</b> four tones, a gap, and a fifth. Every day. A little earlier each day.", "", "We have the jam. <b>We still have the jam.</b>")],
    r: [rack, "/obj/item/storage/toolbox/electrical", "/obj/item/multitool", "/obj/item/stack/cable_coil"], j: "/obj/structure/filingcabinet", b: box("twelve dozen jars of jam", ...many("/obj/item/reagent_containers/food/condiment/enzyme", 0), ...many("/obj/item/reagent_containers/food/snacks/grown/berries", 6)),
  }), [
    "r.Rca.t.jj##",
    "...y......##",
    "#........X##",
    "#...S......#",
    "#..........#",
    "#p.......p.#",
    "##...S.....#",
    "##p.....pbbE",
  ]);

  // ================= the waking room: where sleepers and stragglers find out where they are =================
  D.door(11, 54, "wake", WOOD, ...airlock("wood/glass", "Waking Room")).door(11, 55, "wake", WOOD, ...airlock("wood/glass", "Waking Room"));
  D.cover(3, 53, 8, 57, CARPET);
  D.furnish("the waking room", 1, 52, with_({
    O: POD_OPEN, V: FR.CREW_ARRIVAL, a: armchair(EAST, "beige"), A: armchair(WEST, "beige"), t: [wood, at(tea, -6, 5), snack("soup/tomato", 5, 3)], b: bed("medical"),
    n: [wood, at("/obj/item/paper_bin", -7, 3), NOTE("to whoever has just woken", "Good morning. <b>It is not Tuesday.</b>", "", "You are aboard the Dandelion. You have been asleep for somewhere between a month and forty years. The person with the soup knows which, and will tell you when you have finished the soup.", "", "Through the glass doors, across the street and through the gate there is a village. Go and stand in it. It helps.", "", "Then come back, and find out what you're for.")],
    k: closet("things you brought", "/obj/item/clothing/under/colony", "/obj/item/clothing/shoes/workboots", "/obj/item/storage/backpack"), L: "/obj/structure/bookcase/random/fiction", m: "/obj/machinery/vending/wallmed", r: "/obj/structure/bed/roller", D: "/obj/structure/fireplace", w: "/obj/structure/reagent_dispensers/water_cooler", i: comp("crew", "who else is up"),
  }), [
    "#OOOO.kkk.#",
    "..V..V....#",
    "..at..A...#",
    ".V...V....#",
    "..at..A...#",
    "#...V...V.#",
    "#D..t..Aw.#",
    "#a........#",
    "#.....np.b.",
    "#L.p.....r.",
  ]);

  // ================= the officers' cabins =================
  D.fill(3, 46, 11, 46, BULKHEAD, "cabins").set(2, 46, BULKHEAD, "cabins");
  D.door(13, 43, "cabins", WOOD, ...airlock("wood", "Mate's Cabin", A.command)).door(12, 48, "cabins", WOOD, ...airlock("wood", "Chief's and Doctor's Cabin", A.crew));
  D.furnish("the mate's cabin", 2, 41, with_({
    b: bed("hop", "mate's bunk"), d: "/obj/structure/dresser", t: [wood, greenLamp(), NOTE("mate's list", "- the goat", "- the other goat", "- ask chief why the bath is hot", "- <s>ask captain about landing</s>", "- tell captain about bath", "- eleven kittens", "- who is teaching the parrot", "- there is no parrot. Then <i>who is it</i>", "- the end of the world? (ask naturalists)", "- the goat")],
    k: locker("mate's locker", A.command, "hop", "/obj/item/clothing/under/colony", "/obj/item/megaphone", "/obj/item/clothing/suit/armor/vest", "/obj/item/storage/box/ids", FLAG, "/obj/item/gps"), L: "/obj/structure/bookcase/random/fiction", T: [wood, at("/obj/item/stamp", -5, 4), at("/obj/item/clipboard", 5, 3)], c: comp("card", "crew papers", SOUTH), a: armchair(WEST),
  }), [
    "#db.cT..Lk.",
    "#...hh.....",
    "#t......p..",
    "#h...a...s#",
    "p.......L.#",
  ]);
  D.furnish("the chief's and the doctor's cabin", 2, 47, with_({
    b: bed("ce", "chief's bunk", "There is a spanner under the pillow. There has always been a spanner under the pillow."), B: bed("cmo", "doctor's bunk", "Made so tightly that it has to be opened."), t: [wood, lampOn(), at("/obj/item/toy/cards/deck", 6, 3), NOTE("the line", "This is <b>THE LINE</b>.", "", "Everything on the port side of the line is clean.", "", "<i>(In another hand:)</i> define clean", "<i>(In the first hand:)</i> NOT WARM TO THE TOUCH")], d: "/obj/structure/dresser", L: "/obj/structure/bookcase/random/reference", k: cupboard("shared cupboard", ...many("/obj/item/clothing/under/colony", 2), "/obj/item/storage/firstaid/regular", "/obj/item/storage/toolbox/mechanical"),
  }), ["b..t.k.B.#", "...h......#", "d.......L.#", "p.L.s..p.##"]);

  // ================= sick bay and surgery =================
  D.door(14, 27, "surgery", "/turf/open/floor/plasteel/freezer", ...airlock("medical", "Surgery", A.medical)).door(15, 36, "sickbay", WHITE, ...airlock("medical/glass", "Sick Bay")).door(15, 37, "sickbay", WHITE, ...airlock("medical/glass", "Sick Bay"));
  D.furnish("the surgery", 10, 21, with_({
    O: "/obj/structure/table/optable", c: comp("operating", "operating computer", SOUTH), i: ["/obj/machinery/iv_drip", "/obj/item/reagent_containers/blood/OMinus"], t: [glass, "/obj/item/storage/backpack/duffelbag/med/surgery", at("/obj/item/storage/box/gloves", 6, 6)], u: [glass, at("/obj/item/storage/box/masks", -4, 6), at("/obj/item/reagent_containers/glass/bottle/morphine", 6, 2), NOTE("over the table", "WASH. Count. Cut. Count. Sew. <b>Count.</b>", "", "The doctor before last left a watch in somebody. They were always on time after that, and sent flowers.")],
    M: "/obj/structure/bodycontainer/morgue", f: [named("/obj/structure/closet/crate/freezer/blood", "blood freezer"), ...many("/obj/item/reagent_containers/blood/OMinus", 3)], o: "/obj/machinery/smartfridge/organ", s: start("surgeon"), b: "/obj/structure/closet/crate/bin", k: "/obj/machinery/stasis",
  }), [
    "###tu.f.o.M....M",
    "###............#",
    "##...c.......b##",
    "#....O.i....k###",
    "#....s......####",
    "E........p.#####",
  ]);
  D.furnish("the sick bay", 4, 28, with_({
    b: ["/obj/structure/bed", "/obj/item/bedsheet/medical"], G: comp("scan_consolenew", "gene bench", SOUTH), D: "/obj/machinery/dna_scannernew", C: comp("cloning", "the sowing desk", SOUTH), O: o("/obj/machinery/clonepod", { name: "nursery pod", desc: "One of the travelling pods, taught to run backwards. The Dandelion doesn't like to lose people." }), S: o("/obj/machinery/sleeper", { dir: SOUTH }), Z: "/obj/machinery/stasis", i: "/obj/machinery/iv_drip", m: "/obj/machinery/vending/medical", x: "/obj/machinery/chem_dispenser", X: "/obj/machinery/chem_master", c: comp("med_data", "medical records", SOUTH), l: named("/obj/structure/curtain", "ward curtain"),
    n: [glass, at("/obj/item/healthanalyzer", -4, 4), at(tea, 6, 4), NOTE("ward book", "<b>Bed 1.</b> Fell off the barn. Says there was a view.", "<b>Bed 2.</b> Bees.", "<b>Bed 3.</b> Also bees. Was helping bed 2.", "<b>Bed 4.</b> Perfectly well. Likes the soup. <i>Discharge gently.</i>")], t: [glass, at("/obj/item/storage/firstaid/fire", -6, 6), at("/obj/item/storage/firstaid/brute", 2, 2), at("/obj/item/storage/firstaid/o2", 8, -4)], d: [glass, "/obj/item/defibrillator/loaded", at("/obj/item/stack/medical/gauze", 8, 6)],
    k: locker("doctors' locker", A.medical, "med", "/obj/item/clothing/suit/toggle/labcoat", "/obj/item/storage/firstaid/advanced", "/obj/item/storage/box/bodybags", "/obj/item/storage/box/syringes", "/obj/item/storage/box/beakers", "/obj/item/reagent_containers/hypospray"), s: start("surgeon"), y: stool(NORTH), r: "/obj/structure/bed/roller", q: "/obj/structure/reagent_dispensers/water_cooler",
  }), [
    "#####mxXtdGDCOkk",
    "####...........#",
    "####..........##",
    "###S........c.##",
    "###........y.###",
    "##S....s....####",
    "##.l........####",
    "#bn......r.#####",
    "#..........#####",
    "#bl........#####",
    "..n.....q.######",
    "bibl.Z..p.######",
  ]);
}
