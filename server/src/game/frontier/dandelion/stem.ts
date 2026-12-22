// The stem of the Dandelion (a departure, docs/2026-12-21-frontier.md): two passages run aft from the muster hall, one
// each side of the sleepers' vault and the seed vault, past the library, the registry, a still and a small school for
// landing in, to the great hold. Hangars open off the hold to port and starboard; engineering is behind it, and thirty
// thrusters are behind that. The doors between the vault and the hangars are two wide or more, for sleepers' pods.
import { FUEL_PORT } from "../../overmap/engines";
import { PORT } from "../../overmap/ships";
import { FLOOR_ICONS, THINGS } from "../candlewick_parts";
import { A, EAST, FLAG, FR, HEATER, NORTH, NOTE, PLASMA, SOUTH, WEST, armchair, at, bed, big, books, box, closet, comp, crate, cupboard, glass, lampOn, greenLamp, locker, many, mug, named, o, paper, rack, seat, seedsOf, sheets, snack, start, stool, suit, table, tea, with_, wood, type Mark, type Obj } from "./common";
import { airlock, FIRE, hatch, PANE, PORTHOLE_PANE } from "./doors";
import type { Keel } from "./kit";
import { BUNTING, CABINET, CLOCKLAMP, DESK, DRAWERS, FLYBOARD, FROST, FROST_LANE, HANGARLAMP, HANGARPLATE, HOSEPOST, LETTER, NOTICE, POD, POD_GREEN, POD_OPEN, SLATE_L, SLATE_R, WAY } from "./parts";

const WOOD = "/turf/open/floor/wood";
const CARPET = "/turf/open/floor/carpet";
const PLATING = "/turf/open/floor/plating";
const AIRLESS = "/turf/open/floor/plating/airless";
const DARK = "/turf/open/floor/plasteel/dark";
const WHITE = "/turf/open/floor/mineral/titanium/white";
const BOT = "/obj/effect/turf_decal/bot";

/** Two hundred people, in the order they were put to bed */
function sleepers(): string {
  const first = "Ada Bram Cissy Dov Elspeth Fenn Greta Hob Ines Joss Kestrel Linus Mabel Ned Oona Percy Quill Rosa Silas Tamsin Ulla Vesper Wynn Yarrow Zeb Agnes Boaz Clover Dilys Ezra".split(" ");
  const last = "Ashby Barleymow Coppice Dunnock Eddowes Fallowfield Gantry Hollin Inchbold Juniper Kettlewell Larkrise Millrace Nettleship Orchard Plumtree Quickset Rushworth Sedgewick Tillotson Underhill Verrall Whin Yarborough Zennor".split(" ");
  const out: string[] = [];
  for (let i = 0; i < 200; i++) out.push(`${i + 1}. ${first[(i * 7 + Math.floor(i / 30)) % first.length]} ${last[(i * 11 + Math.floor(i / 25)) % last.length]}`);
  return `<center><b>THE SLEEPERS</b></center><br>${out.join("<br>")}<br><br><i>Twenty-four are in this hall. The rest are in the racks behind the walls, and come forward as there is room. Nobody is a number. The number is so that we can find them.</i>`;
}

export function stem(D: Keel) {
  // ================= the two passages =================
  for (const c of [43, 44, 45, 66, 67, 68]) D.put(c, 137, FIRE);
  for (const [lamp, seatAt, other] of [[43, 45, 1], [68, 66, -1]] as const) {
    for (const r of [112, 119, 132]) D.put(lamp, r, CLOCKLAMP);
    D.put(lamp, 122, "/obj/item/twohanded/required/kirbyplants/random").put(lamp, 135, "/obj/structure/closet/emcloset").put(lamp, 129, "/obj/structure/closet/firecloset");
    for (const r of [115, 116]) D.put(seatAt, r - 1 + 6, o("/obj/structure/chair/comfy/teal", { dir: other > 0 ? WEST : EAST }));
    for (const r of [111, 124, 130, 136]) D.put(44 + (lamp === 68 ? 23 : 0), r, o("/obj/effect/turf_decal/arrows", { dir: SOUTH }));
  }
  D.hang(43, 110, WEST, WAY.stern).hang(68, 110, EAST, WAY.stern).hang(45, 124, EAST, WAY.vault).hang(66, 124, WEST, WAY.vault).hang(45, 130, EAST, WAY.seed).hang(66, 130, WEST, WAY.seed).hang(43, 133, WEST, WAY.boats).hang(68, 133, EAST, WAY.boats);

  // ================= the sleepers' vault =================
  for (const c of [55, 56]) {
    D.door(c, 109, "vault", FROST_LANE, ...airlock("vault", "Sleepers' Vault")).door(c, 125, "vault", FROST_LANE, ...airlock("vault", "Sleepers' Vault"));
    for (let r = 110; r <= 124; r++) D.set(c, r, FROST_LANE);
  }
  D.tiles("vault").forEach(([c, r]) => (c * 5 + r * 3) % 4 === 0 && c !== 55 && c !== 56 && D.set(c, r, FROST, undefined, { iconState: "frost_1" }));
  const who = [
    ["Ada Ashby, baker", "She asked to be woken when there was an oven. She will be furious to learn that there has been one the whole time."],
    ["Old Hob Coppice, well-digger", "Eighty when he lay down. He said there was no sense in digging twice."],
    ["Dilys Orchard, and Orchard's cat", "The cat was not declared. The cat is on the manifest now, as a deputy."],
    ["Boaz Kettlewell, surveyor", "He has drawn a map of the inside of his pod, on the inside of his pod."],
    ["Tamsin Larkrise, midwife", "The card on the lid says WAKE ME FIRST. All the cards say that. Hers is the one they will go by."],
    ["Linus Gantry, bell-founder", "Smiling. He has been smiling for forty years. The doctors have checked."],
    ["Rosa Plumtree, teacher", "There is an apple in the drawer. It was a joke, from her last class. It is still perfectly good."],
    ["Ezra Whin, no trade given", "Under TRADE he has written: <i>willing</i>."],
    ["Oona Underhill, stonemason", "Her chisel is in with her. She would not have it in the hold with the others."],
    ["Percy Quickset, hedger and ditcher", "He lay down in his boots. They tried."],
    ["Agnes Zennor, weaver", "The blanket is her own work. So, it turns out, is everybody else's."],
    ["Ned Tillotson, aged nine", "He is nine. He will still be nine. His sister was eleven, and is the ship's doctor."],
  ];
  const asleep = (n: number): Obj => o(n % 5 === 3 ? POD_GREEN : POD, { name: `pod: ${who[n % who.length][0]}`, desc: who[n % who.length][1] });
  let n = 0;
  for (const c of [47, 49, 51, 53, 58, 60, 62, 64]) D.put(c, 110, n === 5 ? POD_OPEN : asleep(n)), n++;
  for (const c of [47, 64]) for (const r of [113, 116, 119, 122]) D.put(c, r, asleep(n++ + 1));
  for (const c of [47, 64]) for (const r of [111, 114, 117, 120]) D.put(c, r, "/obj/structure/coolant_pylon");
  for (const c of [48, 52, 59, 63]) D.put(c, 110, `/obj/effect/turf_decal/rime/f${2 + (c % 2)}`);
  D.furnish("the vault's desk", 47, 123, with_({
    n: [glass, lampOn(), o("/obj/item/paper", { name: "the two hundred", info: sleepers() })], c: comp("crew", "vault monitor", SOUTH), y: stool(NORTH), b: bed("medical", "waking couch", "Wide, low and warmed. Somebody has embroidered THERE YOU ARE on the pillow."), k: cupboard("blankets", ...many("/obj/item/bedsheet/medical", 3), ...many("/obj/item/clothing/suit/hooded/wintercoat", 3)),
    q: [glass, at(tea, -6, 4), at(tea, 4, 6), NOTE("how to wake somebody", "1. Take the pod where it is warm. They are on wheels. <b>Mind the door frames.</b>", "2. Open it. Wait. They will say something. It is usually a name.", "3. Say the name of the place, and that there is tea.", "4. <b>Do not</b> say how long.", "", "A town on the ground wakes them best: they like to open their eyes on a ceiling that somebody built for them.")], H: "/obj/machinery/space_heater", W: "/obj/machinery/vending/wallmed",
  }), [
    "...ync......b.H...",
    ".k.q..........bk..",
  ]);
  D.hang(54, 110, NORTH, "/obj/structure/sign/seed_memorial").hang(57, 110, NORTH, "/obj/structure/sign/voyage_clock");

  // ================= the crossing =================
  for (let c = 46; c <= 65; c++) if (c % 5 === 3) D.put(c, 126, o("/obj/effect/turf_decal/arrows", { dir: c < 56 ? WEST : EAST }));
  D.fill(51, 126, 60, 127, CARPET);
  D.hang(52, 126, NORTH, "/obj/structure/sign/dandelion_plaque").hang(59, 126, NORTH, "/obj/structure/sign/colonies_charter").hang(49, 127, SOUTH, "/obj/structure/sign/colony_banner").hang(62, 127, SOUTH, "/obj/structure/sign/colony_banner");

  // ================= the seed vault =================
  for (const c of [55, 56]) D.door(c, 128, "seeds", FROST, ...airlock("vault", "Seed Vault", A.crew));
  D.furnish("the seed vault", 47, 129, with_({
    a: CABINET, b: o(CABINET, { iconState: "cabinet_1", name: "seed cabinet: grains and grasses" }), c: o(CABINET, { iconState: "cabinet_2", name: "seed cabinet: trees, slow", desc: "Oak, ash, walnut. Whoever plants these will not sit under them. Every drawer in the row has been signed for all the same." }),
    B: "/obj/structure/seed_bank", D: DRAWERS, d: o(DRAWERS, { iconState: "drawers_1", desc: "One drawer has been left open. It is labelled WEEDS (JUST IN CASE)." }), e: "/obj/machinery/seed_extractor", P: "/obj/structure/coolant_pylon",
    t: [glass, at("/obj/item/hand_labeler", -6, 4), at("/obj/item/storage/bag/plants", 5, 3), NOTE("the rule of the vault", "<b>TAKE ONE, WRITE IT DOWN, BRING BACK TEN.</b>", "", "Overdue:", "- 1 pkt runner beans (yr 6)", "- 1 pkt runner beans (yr 7)", "- all the runner beans", "- 1 oak (allowed)")],
    1: crate("bread and beer", ...seedsOf("wheat", "wheat", "wheat/oat", "wheat/rice", "corn", "corn", "potato", "potato", "sugarcane")), 2: crate("roots and greens", ...seedsOf("carrot", "carrot", "onion", "garlic", "cabbage", "cabbage", "whitebeet", "tomato", "soya", "pumpkin", "chili", "eggplant")), 3: crate("orchard", ...seedsOf("apple", "apple", "cherry", "orange", "lemon", "berry", "grape", "watermelon")), 4: crate("cloth, cups and corners of the garden", ...seedsOf("cotton", "cotton", "tea", "coffee", "tobacco", "sunflower", "sunflower", "poppy", "harebell", "tower", "tower")),
    r: [rack, "/obj/item/cultivator", "/obj/item/cultivator", "/obj/item/shovel/spade", "/obj/item/reagent_containers/glass/bucket", "/obj/item/reagent_containers/glass/bucket"], k: cupboard("vault coats", ...many("/obj/item/clothing/suit/hooded/wintercoat", 3)), y: "/obj/machinery/light/floor", s: stool(SOUTH),
  }), [
    "abcaPb.k..k.bPcbac",
    "..................",
    "b.acab......bacb.a",
    "..................",
    "c.DdD.B.tt.B.DdD.c",
    "...........s......",
    "e.1.2..r..r..3.4.e",
    "abcabcPa..cPbacbab",
  ]);

  // ================= the library and the registry =================
  D.door(42, 115, "library", WOOD, ...airlock("wood/glass", "Ship's Library")).door(69, 115, "registry", WOOD, ...airlock("wood/glass", "Registry of Settlers"));
  D.fill(39, 113, 40, 118, CARPET);
  D.furnish("the library", 38, 110, with_({
    1: books("shelf: how to", "How to build a bridge, set a leg, deliver a calf, dig a well. All of them end the same way: ask somebody who has done it.", "engineering_construction", "medicine", "surgery"), 2: books("shelf: how not to", "Much the most borrowed.", "engineering_singulo_tesla", "toxins", "grenades"), 3: "/obj/structure/bookcase/random/fiction", 4: "/obj/structure/bookcase/random/reference", 5: "/obj/structure/bookcase/random/religion", 6: "/obj/structure/bookcase/random/adult",
    a: armchair(SOUTH), A: armchair(NORTH), t: [wood, greenLamp(), snack("cookie", 6, 2)], T: [wood, NOTE("library notice", "Overdue books may be returned to any planet.", "", "Would whoever keeps moving <i>THE HISTORY OF THE VOYAGE, VOL. 41</i> to the fiction shelf please stop. It isn't written yet. That's not the same thing."), at("/obj/item/pen", 6, 4)], q: comp("libraryconsole", "library desk", EAST), C: "/mob/living/simple_animal/pet/cat",
  }), ["1234", "....", "2..5", "..a.", "4.tt", "..A.", "....", "3C.6", "T...", "qh.4", "....", "1p.3"]);
  D.furnish("the registry", 70, 110, with_({
    c: comp("ship_registry", "registry of settlers"), d: comp("card", "papers"), f: "/obj/structure/filingcabinet", j: "/obj/structure/filingcabinet/chestdrawer", P: "/obj/machinery/photocopier", y: stool(NORTH),
    t: [wood, at("/obj/item/paper_bin", -6, 4), at("/obj/item/stamp", 7, 5), NOTE("the form", "<b>NAME:</b><br><b>WHAT YOU DID AT HOME:</b><br><b>WHAT YOU WOULD RATHER DO:</b><br><b>CAN YOU MEND A FENCE:</b> yes / you will", "", "<i>There used to be a box for REASON FOR LEAVING. We took it out. People cried on it, and it was hard to file.</i>")],
    T: [wood, lampOn(), at("/obj/item/folder/blue", 4, 2), at("/obj/item/folder/yellow", 7, -2)], i: [rack, "/obj/item/storage/box/ids", "/obj/item/storage/box/ids", "/obj/item/hand_labeler"], b: armchair(SOUTH), m: named("/obj/structure/table/wood", "map table"),
    M: [wood, NOTE("plots", "Every settler is owed a plot, a gate and a view.", "", "Plots: we are working on it.<br>Gates: 200, in the hold, flat.<br>Views: see the Morning Room.")],
  }), ["cd.f", "yy.j", "...f", "t..j", "tyb.", "....", "...P", "b..f", ".M.j", "...f", "T.i.", "Ty.p"]);

  // ================= the moorings =================
  D.door(42, 126, "suits_w", WHITE, ...airlock("public/glass", "Port Mooring")).door(69, 126, "suits_e", WHITE, ...airlock("public/glass", "Starboard Mooring"));
  D.door(37, 126, "suits_w", PLATING, ...airlock("glass", "Port Mooring Arm")).door(31, 126, "suits_w", PLATING, ...hatch("port mooring, inner hatch", WEST));
  D.door(27, 126, "suits_w", PLATING, ...hatch("port mooring, outer hatch", EAST), o("/obj/docking_port/mobile", { ...PORT, id: "dandelion_ship", name: "FCV Dandelion", callTime: 250, ignitionTime: 100 }));
  D.door(74, 126, "suits_e", PLATING, ...hatch("starboard mooring, inner hatch", EAST)).door(77, 126, "suits_e", PLATING, ...hatch("starboard mooring, outer hatch", WEST));
  for (const c of [33, 34, 35]) for (const r of [125, 127]) D.door(c, r, "suits_w", PLATING, PORTHOLE_PANE);
  const mooring = (side: string, words: Obj): Record<string, Mark> => with_({
    S: `${suit}/standard_unit`, V: `${suit}/mining/eva`, d: "/obj/structure/tank_dispenser/oxygen", b: "/obj/structure/chair/stool", t: [table, at("/obj/item/twohanded/binoculars", -5, 4), words],
    r: [rack, ...many("/obj/item/clothing/mask/gas", 3), ...many("/obj/item/tank/internals/emergency_oxygen/engi", 3), "/obj/item/flashlight"], l: [named("/obj/structure/closet/crate", `${side} mooring stores`), "/obj/item/stack/cable_coil", "/obj/item/extinguisher", "/obj/item/crowbar", "/obj/item/crowbar"],
  });
  D.furnish("the port mooring", 38, 123, mooring("port", NOTE("mooring rules, port side", "Cutters lie here, wings folded if you please.", "", "Wipe your feet. There are <i>children</i> aboard, and a carpet.", "If you have come to rob us, take a leaflet. If you have come to stay, take two.")), ["SSVd", "....", "....", "....", "....", "t..b", "rl.E"]);
  D.furnish("the starboard mooring", 70, 123, mooring("starboard", NOTE("mooring rules, starboard side", "Visitors: a cup of tea is not a claim of sovereignty.", "", "Weapons in the rack. Tempers in the rack. If there is no room in the rack, go round again.")), ["dSVS", "....", "....", "....", "....", "b..t", "E.lr"]);

  // ================= the still room and the landing school =================
  D.door(42, 134, "brew", DARK, ...airlock("wood", "Still Room")).door(69, 134, "classroom", WOOD, ...airlock("wood/glass", "Landing School"));
  D.furnish("the still room", 38, 131, with_({
    f: "/obj/structure/fermenting_barrel", D: "/obj/structure/reagent_dispensers/beerkeg", c: "/obj/machinery/chem_heater", t: [table, at("/obj/item/reagent_containers/glass/beaker/large", -5, 5), NOTE("still book", "Batch 114: cloudy.<br>Batch 115: clear. Too clear.<br>Batch 116: <b>do not store beside batch 115</b>.<br>Batch 117: for the landing. Hands off.<br>Batch 118: also for the landing. <i>We didn't keep our hands off.</i>")],
    r: [rack, ...many("/obj/item/reagent_containers/food/drinks/bottle/whiskey", 2), ...many("/obj/item/reagent_containers/food/drinks/bottle/wine", 2)], K: box("empties", ...many("/obj/item/reagent_containers/food/drinks/drinkingglass", 5)),
  }), ["ffDf", "....", "c..r", "t...", "s..D", "fKff"]);
  D.furnish("the landing school", 70, 131, with_({ d: DESK, t: [wood, at(FLAG, 0, 6), NOTE("lesson one", "<b>HOW TO CLAIM A WORLD</b>", "", "Find the steel marker. Hold the flag <i>this</i> way up. Stand where you are until it is done.", "", "If somebody else's flag is there: be polite, be brief, be <b>four people</b>.", "", "<b>Homework:</b> put up a tent in the dark. Next week: take it down in the dark. There were six of us last week.")], g: "/obj/structure/target_stake" }), ["....", ".t..", "....", ".d.d", ".s.s", "p..d"]);
  D.hang(71, 131, NORTH, SLATE_L).hang(72, 131, NORTH, SLATE_R);

  hold(D);
  engineering(D);
  hangar(D, 1);
  hangar(D, 2);
  // Her name, down each side of the stem
  for (const c of [37, 74]) [..."DANDELION"].forEach((ch, i) => D.put(c, 111 + i, LETTER(ch)));
}

function hold(D: Keel) {
  // What the first winter needs, twice over, so that losing one bay loses nothing outright
  const stock = (what: string) => big(what, ...many("/obj/item/stack/sheet/metal/fifty", 4), ...many("/obj/item/stack/sheet/glass/fifty", 2), "/obj/item/stack/sheet/plasteel/twenty", "/obj/item/stack/rods/fifty");
  const timber = (what: string) => big(what, ...many("/obj/item/stack/sheet/mineral/wood/fifty", 4));
  const L = with_({
    a: stock("walls, north and south"), b: stock("walls, east and west"), c: timber("floors"), d: timber("floors, and one very long shelf"),
    e: crate("lights and what works them", ...many("/obj/item/stack/cable_coil", 5), ...many("/obj/item/stock_parts/cell/high", 2), ...many("/obj/item/electronics/apc", 2), ...many("/obj/item/wallframe/apc", 2), "/obj/item/storage/box/lights/mixed"),
    f: crate("doors, handles, hinges", ...many("/obj/item/electronics/airlock", 4), "/obj/item/electronics/airalarm", "/obj/item/storage/toolbox/electrical", "/obj/item/storage/toolbox/mechanical"),
    g: crate("picks and shovels", ...many("/obj/item/pickaxe", 3), "/obj/item/pickaxe/drill", ...many("/obj/item/shovel", 3), ...many("/obj/item/storage/bag/ore", 3), "/obj/item/mining_scanner"),
    i: [named("/obj/structure/closet/crate/medical", "field hospital"), ...["regular", "fire", "toxin", "o2", "brute"].map((k) => `/obj/item/storage/firstaid/${k}`), "/obj/item/stack/medical/gauze", "/obj/item/storage/backpack/duffelbag/med/surgery"],
    j: [named("/obj/structure/closet/crate/freezer", "food for a hard month"), ...many("/obj/item/storage/box/donkpockets", 3), ...many("/obj/item/storage/box/survival", 3)],
    k: [named("/obj/structure/closet/crate/hydroponics", "seed for a first field"), ...seedsOf("wheat", "wheat", "potato", "potato", "tomato", "corn", "cabbage", "apple", "tower"), "/obj/item/cultivator", "/obj/item/reagent_containers/glass/bucket"],
    l: crate("roofs, for now", ...many("/obj/item/survivalcapsule", 3), ...many("/obj/item/clothing/suit/hooded/wintercoat", 4), ...many("/obj/item/flashlight", 2)),
    m: crate("the schoolroom", ...many("/obj/item/storage/crayons", 3), "/obj/item/toy/figure/borg", "/obj/item/toy/cards/deck", "/obj/item/paper_bin", NOTE("packing slip", "One schoolroom.<br><br>Contents: slates, chalk, a globe of the wrong planet, twenty-six wooden letters (Q is a duck).")),
    n: crate("instruments, various", "/obj/item/instrument/violin", "/obj/item/instrument/guitar", "/obj/item/instrument/accordion", "/obj/item/instrument/trumpet", "/obj/item/instrument/harmonica"),
    o: [o("/obj/structure/closet/crate/secure/gear", { name: "claim flags", reqAccess: [A.crew] }), ...many(FLAG, 8), ...many("/obj/item/stack/marker_beacon/ten", 2)], q: [named("/obj/structure/closet/crate/secure/weapon", "spare shells"), ...many(`${FR.SHELL}/slug`, 4), ...many(`${FR.SHELL}/breacher`, 2), `${FR.SHELL}/ion`, `${FR.SHELL}/missile`],
    u: [o("/obj/structure/closet/crate/secure", { name: "refuelling plasma", reqAccess: [A.crew] }), sheets(PLASMA, 50), sheets(PLASMA, 40)], x: big("gates, flat, two hundred", ...many("/obj/item/stack/sheet/mineral/wood/fifty", 2), "/obj/item/stack/rods/fifty"),
    P: FR.CARGO_PAD, R: o(FR.REQUISITIONS, { dir: SOUTH }), C: o(FR.CONTRACTS, { dir: SOUTH }), y: [stool(NORTH), start("quartermaster")], H: start("hand"),
    T: [table, at("/obj/item/paper_bin", -6, 4), at("/obj/item/stamp", 8, 6), NOTE("the storekeeper's ledger", "Everything here is <b>the colony's</b>. That is why one person holds the pen.", "", "<b>Port side:</b> walls, floors, roofs. <b>Starboard:</b> things that eat, are eaten, or make a noise.", "<b>The pads:</b> eight. Orders come down on them, goods go up. Nothing is to be <i>left</i> on them. Not even for a minute. <b>Especially not lunch.</b>", "<b>Aft, port:</b> the town. It took eleven people a year to pack. Please do not unpack it to see.", "<b>Aft, starboard:</b> vehicles. Keys are under the visor. There is no visor. Keys are in the ignition.")],
    U: [table, lampOn(), at("/obj/item/clipboard", 5, 3), at(mug, 7, -4)], K: locker("storekeeper's locker", A.stores, "qm", "/obj/item/clothing/under/colony", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen", "/obj/item/gps", FLAG, "/obj/item/megaphone"), z: "/obj/machinery/autolathe", F: "/obj/structure/filingcabinet",
    1: "/obj/structure/ore_box", 2: "/obj/structure/reagent_dispensers/watertank", 3: "/obj/structure/reagent_dispensers/fueltank", V: "/obj/vehicle/ridden/atv", W: o("/obj/vehicle/ridden/bicycle", { name: "delivery bicycle" }), S: "/obj/vehicle/ridden/scooter",
    "4": THINGS.cask, "5": named("/obj/structure/closet/crate", "empty crate"), O: { turf: "/turf/open/floor/mech_bay_recharge_floor", objs: [o("/obj/mecha/working/ripley", { name: "Uncle Barnaby", desc: "The loader. A tonne and a half of yellow patience, with a straw hat welded on." })] },
    // The pen, at the after end, where the smell goes out with the exhaust
    M: { turf: "/turf/open/floor/grass", objs: ["/mob/living/simple_animal/chicken/rabbit/normal"] }, N: { turf: "/turf/open/floor/grass" }, B: "/obj/structure/railing",
  });
  D.furnish("the hold", 38, 138, L, [
    "abcde......FKzRCTU.y.4122.......jkjmnp",
    "abcd.......4..yy.......3........jk.i.n",
    "................PPPP................",
    "gfe...H.........PPPP..........H..ilk",
    "gfab...............................nm",
    "ouqb...............................kx",
    "ou.x..............5.5..............xx",
    "....................................",
  ].map((r) => r.padEnd(36, ".").slice(0, 36)));
  // The town, in crates
  D.furnish("the town in crates", 45, 150, { h: BOT, H: [BOT, "/obj/item/town_kit/house"], M: [BOT, "/obj/item/town_kit/hall"], W: [BOT, "/obj/item/town_kit/works"], P: [BOT, "/obj/item/town_kit/physic"], q: [named("/obj/structure/table/wood/fancy", "the bells' table", "Nothing else is ever put down here."), "/obj/item/bedsheet/patriot", at("/obj/item/town_bell", -4, 4), at("/obj/item/town_bell", 6, 6)], n: [table, NOTE("a town, some assembly required", "<center><b>ONE TOWN</b></center>", "", "4 houses. 1 hall. 1 works. 1 physic's. 2 bells (in the quilt; the quilt is my grandmother's; the quilt comes <b>back</b>).", "", "Take a crate down in a lander. Set it on flat ground, clear, near the marker. Stand back. Stand further back.", "", "Hang the bell first. A place with a bell is a town that hasn't been built yet. A place without one is a camp.")], b: BUNTING }, [
    ".........",
    "HHMWqP.HH",
    "bbb...bbb",
    "...n.....",
  ]);
  D.stripes(45, 150, 53, 153, "white").stripes(54, 140, 57, 141);
  // Loaders, rovers, and whatever else goes
  D.furnish("the vehicle bay", 58, 151, L, ["..........MNM...", "V.V.W.S.........", "2.............O."].map((r) => r.slice(0, 16)));
  for (let c = 58; c <= 66; c += 2) D.put(c, 152, o("/obj/effect/turf_decal/delivery", {}));
  for (const c of [38, 73]) for (let r = 146; r <= 149; r++) D.put(c, r, o("/obj/effect/turf_decal/arrows", { dir: c === 38 ? WEST : EAST }));
  D.hang(52, 138, NORTH, NOTICE).hang(48, 138, NORTH, WAY.boats).hang(46, 153, SOUTH, "/obj/structure/sign/colony_banner").hang(52, 153, SOUTH, "/obj/structure/sign/colony_banner").hang(62, 138, NORTH, FLYBOARD);
}

function engineering(D: Keel) {
  D.door(42, 154, "air", DARK, ...airlock("atmos/glass", "Air Plant", A.engineering));
  for (const c of [55, 56]) D.door(c, 154, "reactor", DARK, ...airlock("engineering/glass", "Reactor Hall", A.engineering)).door(c, 163, "engines", PLATING, ...airlock("engineering", "Engine Room", A.engineering));
  for (const c of [69, 70]) D.door(c, 154, "workshop", DARK, ...airlock("engineering/glass", "Machine Shop"));
  D.door(47, 159, "reactor", DARK, ...airlock("atmos/glass", "Air Plant", A.engineering)).door(64, 159, "reactor", DARK, ...airlock("engineering/glass", "Machine Shop", A.engineering));
  D.door(42, 163, "engines", PLATING, ...airlock("engineering", "Port Engine Room", A.engineering)).door(69, 163, "engines", PLATING, ...airlock("engineering", "Starboard Engine Room", A.engineering));
  D.furnish("the air plant", 38, 155, with_({
    a: "/obj/machinery/portable_atmospherics/canister/air", o: "/obj/machinery/portable_atmospherics/canister/oxygen", n: "/obj/machinery/portable_atmospherics/canister/nitrogen", S: "/obj/machinery/portable_atmospherics/scrubber", P: "/obj/machinery/portable_atmospherics/pump", c: comp("atmos_alert", "air plant alarms"), y: stool(NORTH), k: `${suit}/atmos`,
    t: [table, NOTE("how we breathe", "The valley breathes for us, mostly. Four thousand paces of grass, a wood, and sixty people who talk too much: it comes out about even.", "", "The tanks are for when it doesn't.", "", "If the light on the north wall goes red, it is a hole. If it goes amber, it is the <b>goats</b>.")], G: "/obj/structure/algae_tank", V: "/obj/structure/reagent_dispensers/watertank",
  }), ["aon.....k", "a.......k", "c.......X", "y.......t", "G........", "G.......S", "G.......P", "........."]);
  D.furnish("the reactor hall", 48, 155, with_({
    R: o(FR.REACTOR, { name: "the Old Lady", desc: "The Dandelion's reactor. She was second-hand when the ship was new. She has been running for forty years without stopping, and the engineers say good night to her by name." }), n: o(FR.ENGINEERING, { dir: SOUTH }), m: comp("monitor", "power monitor"), P: "/obj/machinery/power/port_gen/pacman", y: [stool(NORTH), start("chief")], e: start("engineer"), C: o(FR.COOLANT_TANK, { name: "coolant tank" }), r: FR.ROD_RACK, D: [at(FR.COOLANT_DRUM, -6, 0), at(FR.COOLANT_DRUM, 6, -4)],
    t: [table, at("/obj/item/storage/belt/utility/full", 0, 6), NOTE("handover", "<b>The Old Lady</b> takes rods in the front and coolant in the side, like a horse. Three dials. Turn them until she purrs. You'll know.", "", "<b>Two trunks</b> run forward, one under each passage, and they meet again under Ring Street. A hole in one is an inconvenience. A hole in both is a <i>story</i>.", "", "<b>Engines:</b> three rooms, ten a side, two fuel ports a room, a canister on each. <b>Wrench it down.</b>", "", "<b>The bath</b> is hot because I am a person who understands plumbing. The captain doesn't need to know.")],
    k: locker("chief's locker", A.engineering, "ce", "/obj/item/clothing/under/colony", "/obj/item/clothing/suit/space/hardsuit/engine", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/shoes/magboots", "/obj/item/construction/rcd/loaded", "/obj/item/multitool", FLAG), v: "/obj/machinery/vending/engivend", V: "/obj/machinery/vending/tool", q: "/obj/structure/closet/radiation", S: `${suit}/engine`,
    c: ["/obj/structure/table", "/obj/machinery/cell_charger"], b: [rack, "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/toolbox/electrical", "/obj/item/stack/cable_coil", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty"], Q: "/mob/living/simple_animal/pet/cat", B: "/obj/structure/bed/dogbed",
  }), [
    "nmt.k......vVqqS",
    "y..............S",
    "............b...",
    "P..............b",
    ".......R........",
    "P...........e...",
    "C.............Dc",
    "C.DrBQ.....X..Eb",
  ]);
  D.furnish("the machine shop", 65, 155, with_({
    z: "/obj/machinery/autolathe", L: "/obj/machinery/rnd/production/protolathe", r: o("/obj/machinery/computer/rdconsole/core", { name: "tinkers' console", dir: SOUTH }), i: "/obj/machinery/rnd/production/circuit_imprinter", d: "/obj/machinery/rnd/destructive_analyzer", U: ["/obj/machinery/recharge_station", start("unit")], V: o("/obj/machinery/rnd/server", { name: "the almanac", desc: "Forty years of what worked and what didn't, on spinning platters. It is dusted on Sundays." }), l: "/obj/structure/closet/toolcloset", f: "/obj/structure/reagent_dispensers/fueltank", t: [table, at("/obj/item/storage/toolbox/mechanical", 0, 4)], T: [table, at("/obj/item/weldingtool/largetank", -4, 2), at("/obj/item/clothing/head/welding", 5, 6)], u: [table, NOTE("over the lathe", "<b>MEASURE TWICE.</b>", "Cut once.", "Say the word.", "Measure again.", "", "Jobs waiting: hinge (school). Hinge (tavern). Hinge (school, again). One (1) very small crown, for a goat.")], g: "/obj/structure/girder",
    m: crate("stock", ...many("/obj/item/stack/sheet/metal/fifty", 3), ...many("/obj/item/stack/sheet/glass/fifty", 2), "/obj/item/stack/sheet/plasteel/twenty"), A: "/obj/machinery/anvil", e: start("engineer"), w: "/obj/structure/reagent_dispensers/watertank",
  }), ["zLm....ll", "........t", "ird.....T", "f.......u", ".....e..p", "w.......m", "mVU.....X", "ttT....Am"]);

  // ---- three engine rooms: ten heaters each, touching, and two ports that fill them ----
  for (const [c0, h0, side] of [[38, 38, "port"], [50, 51, "centre"], [63, 64, "starboard"]] as const) {
    for (let i = 0; i < 10; i++) {
      D.door(h0 + i, 169, "engines", PLATING, ...HEATER).door(h0 + i, 170, "engines", AIRLESS, "/obj/structure/shuttle/engine/propulsion/burst");
      D.put(h0 + i, 168, o("/obj/effect/turf_decal/stripes/line", { dir: SOUTH }));
    }
    for (const i of [2, 7]) D.put(h0 + i, 168, FUEL_PORT, "/obj/machinery/portable_atmospherics/canister/toxins");
    D.furnish(`the ${side} engine room`, c0, 164, with_({
      p: [o("/obj/structure/closet/crate/secure", { name: "plasma sheets", reqAccess: [A.engineering] }), sheets(PLASMA, 40)], f: "/obj/structure/reagent_dispensers/fueltank", t: [rack, "/obj/item/wrench", "/obj/item/weldingtool/largetank", "/obj/item/extinguisher", "/obj/item/tank/internals/plasma"], S: `${suit}/engine`, c: "/obj/machinery/portable_atmospherics/canister/toxins", g: named("/obj/structure/table/reinforced", "ear defenders, hung on a nail that is on a table"),
      n: [table, at("/obj/item/clothing/ears/earmuffs", -5, 4), at("/obj/item/clothing/ears/earmuffs", 5, 4), NOTE("written on the wall, and copied out", side === "port" ? "Ten to port. They are called after the founders' children. <b>Number four sulks.</b> Talk to her." : side === "centre" ? "Ten amidships. If all ten are lit at once the soup in the mess leans aft. Cook asks for <i>notice</i>." : "Ten to starboard. We do not talk about number nine. We talk <b>to</b> number nine, and only kindly.")],
    }), side === "centre" ? ["Sp..n....tcf"] : side === "port" ? ["Spt.....ncf"] : ["fcn.....tpS"]);
    D.put(c0 + 10, 167, "/obj/structure/closet/firecloset");
  }
  // Where the bad air goes
  D.set(49, 170, AIRLESS, "engines");
}

function hangar(D: Keel, n: 1 | 2) {
  const room = n === 1 ? "hangar1" : "hangar2";
  /** Hangar two is hangar one in a mirror */
  const m = (c: number) => (n === 1 ? c : 111 - c);
  const outer = n === 1 ? WEST : EAST;
  const inner = n === 1 ? EAST : WEST;
  const name = n === 1 ? "Hangar One" : "Hangar Two";
  for (let r = 146; r <= 149; r++) D.door(m(37), r, room, HANGARPLATE, ...airlock("engineering/glass", name));
  // The floor a lander comes down on, its number, and lamps round it
  const x0 = Math.min(m(13), m(29));
  D.stripes(x0, 144, x0 + 16, 164);
  for (let r = 0; r < 12; r++) for (let c = 0; c < 10; c++) D.put(x0 + 4 + c, 149 + r, o("/obj/effect/turf_decal", { icon: FLOOR_ICONS, iconState: `n${n}_${c}_${r}` }));
  for (const c of [2, 8, 14]) for (const r of [147, 154, 161]) D.set(x0 + c, r, HANGARLAMP);
  for (const c of [12, 30]) for (const r of [143, 148, 154, 160, 165]) D.put(m(c), r, o("/obj/machinery/light/floor", { name: "launch lamp" }));
  for (let r = 146; r <= 162; r++) D.put(m(9), r, o("/obj/effect/turf_decal/stripes/red/line", { dir: outer }));
  // The control booth, in the forward corner by the stem
  for (const c of [32, 33, 34, 35, 36]) if (c !== 34) D.door(m(c), 144, room, DARK, PANE);
  for (const r of [141, 142, 143]) D.door(m(32), r, room, DARK, PANE).fill(Math.min(m(33), m(36)), r, Math.max(m(33), m(36)), r, DARK);
  D.door(m(34), 144, room, DARK, ...airlock("engineering/glass", `${name} Control`));
  const flip = (rows: string[]) => (n === 1 ? rows : rows.map((r) => [...r].reverse().join("")));
  const left = (c: number, w: number) => (n === 1 ? c : 111 - c - w + 1);
  const party = (what: string) => crate(what, ...many(FLAG, 3), ...many(FR.FIELD_SCANNER, 2), ...many(FR.SAMPLE_CASE, 2), "/obj/item/stack/marker_beacon/ten");
  const L = with_({
    c: comp("crew", "who is down there"), C: comp("ship/sensors", "approach"), F: comp("communications", "lander wireless"), y: seat(NORTH), t: [table, at("/obj/item/megaphone", -5, 5), n === 1
      ? NOTE("Hangar One: the Pappus", "<b>THE PAPPUS</b> carries people.", "", "Before she goes: count heads. Count them again when they've stopped moving about.", "Doors to the hold shut. Doors to the <i>sky</i> open by themselves; they've known her a long time.", "", "When she comes back: count heads. If the number is <b>higher</b>, ring the clinic.")
      : NOTE("Hangar Two: the Achene", "<b>THE ACHENE</b> carries things.", "", "Before she goes: is it tied down? Is <i>that</i> tied down? Who tied it?", "", "Things that have come back in her uninvited: sand. More sand. A fox (we kept it). Something that hums (naturalists have it). A very nice chair.")],
    H: o(HOSEPOST, {}), a: "/obj/machinery/portable_atmospherics/canister/toxins", f: "/obj/structure/reagent_dispensers/fueltank", W: "/obj/structure/reagent_dispensers/watertank", S: `${suit}/standard_unit`, V: `${suit}/mining/eva`, d: "/obj/structure/tank_dispenser/oxygen",
    1: party("landing party stores"), 2: crate("lost on landing", ...many("/obj/item/survivalcapsule", 2), "/obj/item/storage/firstaid/regular", ...many("/obj/item/flashlight", 3), "/obj/item/gps", "/obj/item/gps"),
    r: [rack, at(FR.FIELD_SCANNER, -6, 4), at(FR.FIELD_SCANNER, 6, 4), at(FR.FIELD_SCANNER, 0, -4), "/obj/item/gps"], q: [rack, at(FR.SAMPLE_CASE, -5, 3), at(FR.SAMPLE_CASE, 6, -2)], g: [rack, at(FLAG, -4, 4), at(FLAG, 4, 0), at(FLAG, 0, -4)],
    k: closet("landing kit", "/obj/item/clothing/under/colony", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/shoes/workboots", "/obj/item/storage/box/survival", "/obj/item/tank/internals/emergency_oxygen/engi", "/obj/item/clothing/mask/gas"),
    l: "/obj/structure/closet/toolcloset", T: [table, at("/obj/item/storage/toolbox/mechanical", -4, 6), at("/obj/item/weldingtool/largetank", 6, 0)], e: [table, "/obj/machinery/cell_charger"], u: [table, at(tea, -6, 4), snack("grown/apple", 5, 5), NOTE(n === 1 ? "hatch duty" : "loaders' tally", n === 1 ? "HAVE YOU GOT:<br>- your scanner<br>- your coat<br>- a flag<br>- somebody else<br><br><i>If you have not got somebody else, wait. Somebody else will be along.</i>" : "Crates out: 114. Crates back: 9. Crates back with something else in: 3.<br><br><b>We are getting better at this.</b>")],
    b: "/obj/structure/chair/stool", R: named("/obj/structure/rack", "coil of hose"), "+": "/obj/structure/holosign/barrier", z: "/obj/item/twohanded/required/kirbyplants/random", h: start("hand"),
  });
  D.furnish(`${name}: control`, left(33, 4), 141, L, flip(["CcFt", ".yy.", "...."]));
  D.furnish(`${name}: the forward wall`, left(14, 18), 141, L, flip(["Ha.H..f.W..H.a.l.X"]));
  D.furnish(`${name}: the after wall`, left(14, 23), 167, L, flip(["H.a.f..H..2.1..H.E.TeTl"]));
  D.furnish(`${name}: the apron`, left(32, 5), 150, L, flip(["....d", "...kk", "br..S", "uq..S", "bg..V", "....V", "....k", "r1..k", "q...k", "...h.", "u2..S", "b...S", "....p"]));
  D.hang(m(36), 164, inner, FLYBOARD);
}
