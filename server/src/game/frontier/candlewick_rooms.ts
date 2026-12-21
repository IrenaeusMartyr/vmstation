// The rooms of Candlewick, one by one (a departure, docs/2026-12-21-frontier.md): what stands in each, what is written
// down in it, and who keeps it. candlewick.ts lays out the rock, the harbour and the streets these open off, and
// candlewick_build.ts lights them and gives them air.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { at, many, mount, named, o, paper, type Mark, type Mount, type Obj } from "../overmap/drafting";
import { prob } from "../util";
import type { Port } from "./candlewick_build";
import { ASSAY, BANNERS, ICONS, LAMP_STRING, NEON, OLD_BANK, PIGEONHOLES, PORT_FALSE_WALL, RULES_SIGN, SIGNS, SLIPS, STAFF, STALLS, TALLIES, THINGS, TIMBER, TIMBERS, grime } from "./candlewick_parts";
import { PEOPLE } from "./candlewick_people";
import { CONTRACTS, CREW_ARRIVAL, DISCOVERY, SHELL_RACK, WAR_TABLE } from "./parts";

const WOOD = "/turf/open/floor/wood";
const STEEL = "/turf/open/floor/plasteel";
const DARK = "/turf/open/floor/plasteel/dark";
const WHITE = "/turf/open/floor/plasteel/white";
const PLATING = "/turf/open/floor/plating";
const ROCK = "/turf/open/floor/plating/asteroid";
const GRASS = "/turf/open/floor/grass";
const CARPET = "/turf/open/floor/carpet";
const BLACK = "/turf/open/floor/carpet/black";

const TABLE = "/obj/structure/table/wood";
const STEEL_TABLE = "/obj/structure/table/reinforced";
const F_ = "/obj/item/reagent_containers/food/snacks/";
const D_ = "/obj/item/reagent_containers/food/drinks/";
const PLANT = "/obj/item/twohanded/required/kirbyplants/random";
const LAMP_ON_TABLE = at("/obj/item/flashlight/lamp/green", 4, 8);
const sign = (type: string, vars?: Record<string, unknown>): Mount => mount(type, "sign", vars);
const poster = () => sign("/obj/structure/sign/poster/random");
const crate = (type: string, name: string, ...inside: Obj[]): Obj[] => [o(`/obj/structure/closet/crate${type}`, { name }), ...inside];
const find = (title: string, note: string, worth: number) => o(DISCOVERY, { title, note, worth });
const seat = (dir: number, type = "/obj/structure/chair") => o(type, { dir });

// ================= the Last Inch =================
export function tavern(P: Port) {
  const drink = (type: string, x: number, y: number) => at(D_ + type, x, y);
  const L: Record<string, Mark> = {
    1: [TABLE, drink("beer", -7, 6), drink("mug", 7, 2), at("/obj/item/toy/cards/deck", 0, -4), at("/obj/item/candle/infinite", 0, 9)],
    2: [TABLE, at(`${F_}soup/stew`, -4, 3), at(`${F_}breadslice/plain`, 8, 0), at("/obj/item/candle/infinite", 2, 11)],
    3: [TABLE, drink("ale", 6, 5), drink("drinkingglass/shotglass", -6, 1), drink("drinkingglass/shotglass", -2, -3), at("/obj/item/candle/infinite", 0, 10)],
    4: [TABLE, at("/obj/item/storage/pill_bottle/dice", 0, 0), drink("bottle/rum", 6, 8), at("/obj/item/stack/spacecash/c10", -7, -2)],
    c: "/obj/structure/chair/wood",
    s: "/obj/structure/chair/stool/bar",
    B: ["/obj/structure/table/wood/fancy/black"],
    b: ["/obj/structure/table/wood/fancy/black", drink("mug", -6, 4), at("/obj/item/reagent_containers/glass/rag", 6, 2)],
    n: ["/obj/structure/table/wood/fancy/black", drink("drinkingglass", 4, 6), drink("drinkingglass", -4, 6), at("/obj/item/candle/infinite", 0, 12)],
    m: ["/obj/structure/table/wood/fancy/black", at(`${F_}pie/meatpie`, 0, 4), at("/obj/item/kitchen/knife", 9, 0)],
    "%": o("/obj/machinery/door/window/westleft", { name: "bar flap" }),
    k: THINGS.cask,
    K: o("/obj/structure/reagent_dispensers/beerkeg", { anchored: true }),
    D: [TABLE, "/obj/machinery/chem_dispenser/drinks/beer"],
    d: [TABLE, "/obj/machinery/chem_dispenser/drinks"],
    V: o("/obj/machinery/vending/boozeomat", { onstationOverride: true, reqAccess: null, reqAccessTxt: "0" }),
    R: "/obj/structure/closet/secure_closet/freezer/fridge/open",
    G: [TABLE, "/obj/machinery/microwave"],
    F: "/obj/structure/fireplace",
    J: "/obj/machinery/jukebox",
    H: o("/obj/structure/piano", { anchored: true }),
    P: PLANT,
    q: ["/obj/structure/chair/comfy/brown"],
    C: THINGS.candles2,
    h: PEOPLE.barkeep,
    z: [o("/obj/structure/chair/comfy/brown", { dir: EAST }), PEOPLE.drifter],
    y: "/mob/living/simple_animal/pet/cat",
    r: "/obj/structure/bookcase/random/fiction",
  };
  P.furnish(71, 109, L, [
    "PF.Cc1c...BVdDGRKkKkkP",
    "..q.......B...........",
    "...q.y....B..h........",
    "..........%...........",
    "c2c..c3c..BbBnBBmBnBbB",
    "...........s.s.s..s.s.",
    ".c...c................",
    ".4c.c1c...c2c..c4c....",
    ".c.........c.......c1c",
    "P...................  ",
    "r..c3c...c1c.....     ",
    "r...............      ",
    "...c2c...c3c...       ",
    "P............         ",
    "c1c......c2c.         ",
    "............          ",
    "H.........C           ",
    "c.........            ",
    "...c3c....            ",
    "J.........            ",
    "z4c....k.             ",
    "P.....kk.             ",
  ], "the Last Inch");
  P.add(75, 107, at("/obj/item/instrument/guitar", 0, 0));
  P.add(82, 105, paper("the slate", "<b>THE SLATE</b><br>Tolliver, 4<br>Pinch, 11<br>The red gentlemen: <i>paid, in advance, in cash, with a tip. Watch them.</i><br>His Excellency the Scale-Commodore: <i>says to send it to the Empire</i><br>Cap. Oake: 31 and a <s>ship</s> <i>no. H.M.</i>"));
  P.hang(78, 109, NORTH, sign(BANNERS.candlewick)).hang(71, 101, WEST, poster()).hang(71, 94, WEST, poster()).hang(71, 105, WEST, sign("/obj/structure/sign/map/left", { icon: ICONS, iconState: "slips", name: "wall of faces", desc: "Pictures of crews, four deep. In the oldest ones the bar is a plank." }));
}

// ================= Needle & Vacuum, and the chandlery =================
export function outfitter(P: Port) {
  const rack = (...things: string[]): Obj[] => ["/obj/structure/rack", ...things.map((t, i) => at(`/obj/item/clothing/${t}`, i * 6 - 6, 3 - i * 3))];
  P.fill(103, 102, 118, 106, "/turf/open/floor/carpet/black");
  P.furnish(100, 109, {
    w: STALLS.wardrobe,
    u: STALLS.suits,
    1: rack("suit/hooded/wintercoat", "shoes/winterboots", "neck/scarf"),
    2: rack("suit/jacket/leather", "gloves/color/black", "head/fedora"),
    3: rack("suit/poncho", "suit/poncho/red", "head/ushanka"),
    4: rack("shoes/jackboots", "shoes/workboots", "shoes/cowboy"),
    5: rack("suit/jacket/puffer", "head/beret", "under/color/random"),
    T: "/obj/structure/table/wood/fancy",
    t: ["/obj/structure/table/wood/fancy", at("/obj/item/stack/sheet/cloth", -5, 4), at("/obj/item/stack/sheet/leather", 6, 0)],
    p: ["/obj/structure/table/wood/fancy", paper("measurements", "Quill: <i>as before. The coat, not her, has given.</i><br>Sskel: tail, 71. Asked for it to be written as 80.<br>Four suits for a crew of the Company's: <i>they asked if I also do the Empire's. I said yes, and in the same green.</i><br>The Lampkeeper: a robe, no pockets. \"Nothing to put in them.\""), at("/obj/item/pen", 8, 6)],
    h: PEOPLE.outfitter,
    d: "/obj/structure/dresser",
    k: ["/obj/structure/curtain", { type: "/obj/structure/chair/stool", vars: {} }],
    L: "/obj/structure/closet/cabinet",
    l: "/obj/structure/loom",
    P: PLANT,
    "|": { turf: TIMBER },
    b: seat(SOUTH, "/obj/structure/chair/comfy/brown"),
  }, [
    "wwP1.2.3....5.4.1.Puuu",
    "......................",
    "...4.5.........2.3....",
    "......................",
    "......................",
    ".........h............",
    "..3...TTtTpTTT...4....",
    "......................",
    "..............1.5.....",
    "  .d..b.b.d.....|k|k|k",
    "     ..........L|.|.|.",
  ], "Needle & Vacuum");
}

export function chandler(P: Port) {
  P.furnish(100, 97, {
    1: ["/obj/structure/rack", at("/obj/item/stack/sheet/metal", -6, 2), at("/obj/item/stack/rods", 6, 0)],
    2: ["/obj/structure/rack", at("/obj/item/stack/cable_coil", -5, 4), at("/obj/item/weldingtool", 5, -2), at("/obj/item/wrench", 0, 6)],
    3: ["/obj/structure/rack", at("/obj/item/flashlight/lantern", -6, 2), at("/obj/item/extinguisher", 6, 2)],
    V: STALLS.chandlery,
    T: STEEL_TABLE,
    t: [STEEL_TABLE, at("/obj/item/hand_labeler", -5, 2), at("/obj/item/clipboard", 6, 3), paper("on tick", "Things sold on tick, and to whom:<br>Hatch seal, 2: the grey ship. <i>Went out Tuesday.</i><br>Hatch seal, 1: the grey ship. <i>Went out Wednesday.</i><br>Hatch: the grey ship.")],
    h: PEOPLE.chandler,
    r: THINGS.rope,
    c: THINGS.cask,
    f: "/obj/structure/reagent_dispensers/fueltank",
    w: "/obj/structure/reagent_dispensers/watertank",
    p: ["/obj/machinery/portable_atmospherics/canister/toxins"],
    o: "/obj/machinery/portable_atmospherics/canister/oxygen",
    C: crate("/engineering", "hull patches", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/rods", "/obj/item/weldingtool"),
    D: crate("/internals", "spare air", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/breath"),
    m: THINGS.model,
    S: `${SHELL_RACK}/slug`,
    d: "/obj/structure/tank_dispenser/oxygen",
  }, [
    "       r.123.V.V.321.c",
    "         ............c",
    "         .............",
    "          ....h.....m.",
    "           TTTtTTT...C",
    "            ..........",
    "            ..12.23..D",
    "            .r........",
    "             ..31.12.d",
    "             Sfw..pp.o",
  ], "the chandlery");
  P.trim("chandler", "yellow", STEEL);
}

// ================= Fairweather Arms, and the assay office =================
export function gunsmith(P: Port) {
  P.furnish(100, 80, {
    V: STALLS.arms,
    g: "/obj/structure/displaycase/trophy",
    T: STEEL_TABLE,
    t: [STEEL_TABLE, at("/obj/item/screwdriver", -4, 2), at("/obj/item/gun/ballistic/shotgun/doublebarrel", 0, 6, { name: "somebody's shotgun, in for a new spring", desc: "It has a tag on it, and a name on the tag." })],
    p: [STEEL_TABLE, paper("for the wall", "I am asked if it bothers me.<br><br>I sold the Company forty rifles and the Empire forty rifles, and the spring they were all bought in, nobody on either side fired one. Each had counted the other's.<br><br>I put an ordinary price on them. I put the screws in properly. <b>I ask people to take them somewhere else.</b><br><i>M. Fairweather</i>"), at("/obj/item/pen", 9, 2)],
    h: PEOPLE.gunsmith,
    1: ["/obj/structure/rack", at("/obj/item/storage/box/rubbershot", -5, 3), at("/obj/item/storage/box/beanbag", 6, 0)],
    2: ["/obj/structure/rack", at("/obj/item/clothing/suit/armor/vest", -4, 0), at("/obj/item/clothing/glasses/welding", 6, 3)],
    X: "/obj/structure/target_stake",
    c: crate("/secure/weapon", "in for repair"),
    s: "/obj/structure/chair/stool",
    L: "/obj/machinery/autolathe",
    R: "/obj/machinery/recharger",
    r: [STEEL_TABLE, "/obj/machinery/recharger"],
    P: PLANT,
  }, [
    "             g.g.....X",
    "             .........",
    "            ..........",
    "            ..........",
    "            .s.s......",
    "           .TTtpTrT...",
    "          ............",
    "         ......h......",
    "         P...........L",
    "       12.V.2.V..1cc.P",
  ], "Fairweather Arms");
  P.trim("gunsmith", "red", DARK);
}

export function assay(P: Port) {
  P.fill(105, 64, 118, 68, "/turf/open/floor/carpet/black");
  P.furnish(100, 69, {
    A: ASSAY,
    T: "/obj/structure/table/wood/fancy/black",
    "%": o("/obj/machinery/door/window/northleft", { name: "assay flap", reqAccess: STAFF }),
    t: ["/obj/structure/table/wood/fancy/black", at("/obj/item/paper_bin", -4, 4), at("/obj/item/stamp", 6, 2)],
    p: ["/obj/structure/table/wood/fancy/black", paper("assayer's daybook", "Four lots before noon. All honest, or honestly weighed.<br>One stone, clear, warm in the hand, the size of an egg. The seller would not say from where. <b>It weighed nothing.</b> I put it on the pan twice.<br>I gave it back. I ought to have bought it. I have been thinking about it since, and in my thoughts it is lit."), LAMP_ON_TABLE],
    h: PEOPLE.assayer,
    s: seat(EAST),
    S: "/obj/structure/safe",
    f: "/obj/structure/filingcabinet",
    o: "/obj/structure/ore_box",
    B: crate("", "samples", "/obj/item/stack/ore/iron", "/obj/item/stack/ore/silver", "/obj/item/stack/ore/gold"),
    b: "/obj/structure/bookcase/random/reference",
    c: seat(NORTH, "/obj/structure/chair/comfy/black"),
    P: PLANT,
    r: "/obj/structure/chair/stool",
    g: ["/obj/structure/displaycase/trophy"],
    O: "/obj/machinery/mineral/ore_redemption",
  }, [
    "     P...s.s.s...P.b.b",
    "  ....................",
    "g.....................",
    "........g...g...g.....",
    "......................",
    ".....r.r.r.r.r.r......",
    "g.....TATTTATTTATTT%TT",
    "......T...........h...",
    "P.....T.c...c.........",
    "......T.t...p......fff",
    "Poo...TB...........SbS",
  ], "the assay office");
  P.trim("assay", "brown", STEEL);
}

// ================= the contracts exchange, and the tallow workshop =================
export function exchange(P: Port) {
  P.fill(71, 63, 77, 67, CARPET);
  P.fill(80, 63, 90, 67, CARPET);
  P.furnish(71, 69, {
    K: o(CONTRACTS, { dir: SOUTH }),
    k: o(CONTRACTS, { dir: SOUTH }),
    T: TABLE,
    t: [TABLE, at("/obj/item/paper_bin", -4, 4), at("/obj/item/pen", 6, 2)],
    p: [TABLE, paper("how it works", "<b>NEW CREWS, READ THIS</b><br>1. The <b>boards</b> have the work: what, where, how much.<br>2. Any officer may take a job for their ship.<br>3. Do it. The boards know when it's done. We don't ask how they know.<br>4. The money goes to your side's purse.<br><br>We post for all four. If the crew at the next table took the opposite job, that's a coincidence, and you should both leave by different doors.")],
    c: "/obj/structure/chair/wood",
    q: "/obj/structure/chair/comfy/brown",
    P: PLANT,
    W: "/obj/structure/reagent_dispensers/water_cooler",
    N: "/obj/machinery/vending/coffee",
    n: "/obj/machinery/vending/cigarette",
    h: PEOPLE.clerk,
    b: "/obj/structure/table/wood/fancy/black",
    "%": o("/obj/machinery/door/window/eastleft", { name: "clerk's flap" }),
    d: ["/obj/structure/table/wood/fancy/black", at("/obj/item/folder/red", -4, 0), at("/obj/item/folder/blue", 4, 3), LAMP_ON_TABLE],
    f: "/obj/structure/filingcabinet",
    m: THINGS.model,
    M: [TABLE, at(`${D_}mug/coco`, -4, 4), at("/obj/item/newspaper", 6, 0)],
    s: STALLS.charts,
    u: [TABLE, at(`${D_}beer`, -5, 6), at("/obj/item/toy/cards/deck", 5, 0), at("/obj/item/candle/infinite", 0, 10)],
  }, [
    "P..K...K..P..m...     ",
    "....................  ",
    "......................",
    "..c.c......c.....c....",
    ".cTpTc....ctc...cuc...",
    "..c.c......c.....c....",
    "......................",
    "bbd.......c......q..q.",
    "..%......cTc.....qM.q.",
    "h.b.......c......q..q.",
    "f.b.WNn.s..........PPP",
  ], "the contracts exchange");
  for (const x of [73, 76, 80]) P.hang(x, 69, NORTH, sign(SLIPS));
}

export function tallow(P: Port) {
  P.furnish(71, 80, {
    V: named("/obj/structure/reagent_dispensers/watertank", "tallow vat", "Hot, white and slow. It smells of every birthday you ever had."),
    T: TABLE,
    t: [TABLE, ...[-9, -3, 3, 9].map((x) => at("/obj/item/candle", x, 4))],
    u: [TABLE, at("/obj/item/storage/fancy/candle_box", -5, 2), at("/obj/item/storage/box/matches", 6, 0)],
    p: [TABLE, paper("order book", "Tall white, 40: the Lampkeeper. <i>\"For reading.\"</i><br>Red, 200: the tavern.<br>Plain, 60: the chapel. No charge.<br>Black, 1: a gentleman in a red tie, who said it was a joke, and paid for it as if it wasn't.<br>Birthday, 9: Mother Hessian. <i>Whose birthday? She won't say. Nine every month.</i>"), at("/obj/item/pen", 8, 8)],
    h: PEOPLE.candlemaker,
    1: THINGS.candles1,
    2: THINGS.candles2,
    3: THINGS.candles3,
    w: THINGS.wax1,
    W: THINGS.wax2,
    x: THINGS.wax3,
    r: ["/obj/structure/rack", ...[-8, 0, 8].map((x) => at("/obj/item/candle", x, 2))],
    B: "/obj/structure/bed",
    b: ["/obj/structure/bed", "/obj/item/bedsheet/brown"],
    k: "/obj/structure/bookcase/random/fiction",
    c: "/obj/structure/chair/wood",
    C: crate("", "wick"),
    "|": { turf: TIMBER },
  }, [
    "bk1.t.t.t             ",
    "...w.....             ",
    "||.......r            ",
    "V..W.....r            ",
    "V....x...r            ",
    "...w.......           ",
    "V..h........          ",
    "V..W...tut..x         ",
    ".........c...         ",
    "CC3.cpT.....r.2       ",
  ], "the tallow workshop");
}

// ================= the bunkhouse =================
export function bunkhouse(P: Port) {
  P.room("bunkhouse", 72, 116, 89, 125, WOOD);
  P.fill(85, 116, 89, 119, "/turf/open/floor/plasteel/freezer");
  P.fill(84, 116, 84, 120, TIMBER);
  P.fill(84, 120, 89, 120, TIMBER);
  P.gap(86, 120, "/turf/open/floor/plasteel/freezer", "bunkhouse", o("/obj/machinery/door/airlock/wood", { name: "Washroom" }));
  P.fill(74, 119, 81, 119, CARPET);
  P.fill(74, 118, 81, 118, CARPET);
  P.furnish(72, 125, {
    b: ["/obj/structure/bed", "/obj/item/bedsheet/brown"],
    B: ["/obj/structure/bed", "/obj/item/bedsheet/blue"],
    g: ["/obj/structure/bed", "/obj/item/bedsheet/green"],
    t: [TABLE, LAMP_ON_TABLE],
    T: [TABLE, at("/obj/item/book", -3, 2), at("/obj/item/candle/infinite", 6, 8)],
    "|": { turf: TIMBER },
    c: "/obj/structure/curtain",
    a: CREW_ARRIVAL,
    L: "/obj/structure/closet/cabinet",
    q: seat(SOUTH, "/obj/structure/chair/comfy/brown"),
    u: seat(NORTH, "/obj/structure/chair/comfy/brown"),
    m: [TABLE, at(`${D_}mug/tea`, -6, 4), at(`${D_}mug/coco`, 6, 2), paper("welcome to Candlewick", "<b>So you've woken up here.</b><br><br>You're in the port in the middle of the Reach. Nobody owns it. Your ship may already be in one of the bays: look for your flag by a door, or ask at the harbourmaster's, two doors along.<br><br>If there's no ship, there's work, and there's always somebody short of a hand.<br><br>The first night is free.<br><i>Mother Hessian</i>")],
    k: "/obj/structure/bookcase/random/adult",
    f: "/obj/structure/fireplace",
    h: PEOPLE.bunkkeeper,
    d: [TABLE, at("/obj/item/paper_bin", -4, 4), at("/obj/item/bedsheet/green", 5, 2)],
    D: TABLE,
    w: o("/obj/machinery/washing_machine", {}),
    s: "/obj/machinery/shower",
    o: o("/obj/structure/toilet", { dir: WEST }),
    P: PLANT,
    x: "/obj/structure/closet/crate/bin",
  }, [
    "bt|Bt|gt|bt|Bt|gtL",
    "a.|..|a.|..|a.|.a.",
    "c.|c.|c.|c.|c.|c..",
    "..................",
    "....q..q..P.....DT",
    "k...........      ",
    "k...mTm..... .s.ss",
    "....u..u..D. ....o",
    "P........hd. .....",
    "P.........D. w.x.o",
  ], "the bunkhouse");
  P.hang(85, 117, WEST, mount("/obj/structure/sink", "sink")).hang(85, 118, WEST, mount("/obj/structure/sink", "sink"));
}

// ================= the harbourmaster, and the tower over the north berths =================
export function harbourmaster(P: Port) {
  // Reception, off the Round
  P.room("harbourmaster", 91, 116, 101, 125, WOOD);
  P.fill(95, 116, 97, 125, CARPET);
  P.furnish(91, 125, {
    P: PLANT,
    c: seat(SOUTH, "/obj/structure/chair/wood"),
    C: seat(EAST, "/obj/structure/chair/wood"),
    B: BELL_TYPE,
    q: PLANT,
  }, [
    "P.........P",
    "C..........",
    "C..........",
    "...........",
    "B..........",
    "...........",
    "C..........",
    "C..........",
    "...........",
    "P.........P",
  ], "the harbourmaster's hall");
  P.hang(93, 125, NORTH, sign(RULES_SIGN)).hang(99, 125, NORTH, sign(RULES_SIGN)).hang(101, 121, EAST, sign(PIGEONHOLES)).hang(101, 120, EAST, sign(PIGEONHOLES)).hang(101, 119, EAST, sign(PIGEONHOLES)).hang(91, 121, WEST, sign(BANNERS.candlewick));
  // The registry
  P.room("harbourmaster", 90, 127, 102, 137, WOOD);
  for (const x of [95, 96, 97]) P.gap(x, 126, CARPET, "harbourmaster", ...(x === 96 ? [o("/obj/machinery/door/airlock/public/glass", { name: "Registry" })] : ["/obj/effect/spawner/structure/window/reinforced"]));
  P.furnish(90, 137, {
    f: "/obj/structure/filingcabinet",
    b: "/obj/structure/bookcase/random/reference",
    d: ["/obj/structure/table/wood/fancy", at("/obj/item/paper_bin", -5, 4), at("/obj/item/stamp", 6, 3), at("/obj/item/stamp/denied", 6, -5)],
    D: "/obj/structure/table/wood/fancy",
    e: ["/obj/structure/table/wood/fancy", LAMP_ON_TABLE, paper("berths", "<b>GREAT BAYS</b>, let by the day:<br>One, north-west. Two, north-east. Three, south-west. Four, south-east.<br><b>BERTHS</b>, let by the year:<br>North-west, to the Company. North-east, to the Free Colonies.<br>South-west, to Messrs. Ledger & Bracket, <i>filing cabinets</i>. South-east, to the Empire.<br><br>Boats only in the berths. If it has guns that need a ladder, it goes in a bay.")],
    g: ["/obj/structure/table/wood/fancy", paper("complaints, this month", "The Empire: that the Company's flag is bigger. <i>Measured. It isn't.</i><br>The Company: that the Empire's flag is <b>brighter</b>. <i>It is. Declined.</i><br>The Colonies: none. <i>They sent a cake.</i><br>Ledger & Bracket: that somebody has been counting their crates. <i>Nobody had been. We have started.</i>"), at("/obj/item/folder/red", 7, 0)],
    m: PEOPLE.harbourmaster,
    c: seat(SOUTH, "/obj/structure/chair/comfy/brown"),
    s: seat(NORTH, "/obj/structure/chair/wood"),
    P: PLANT,
    x: "/obj/machinery/photocopier",
    S: "/obj/structure/safe",
  }, [
    "bbff.....ffbb",
    ".............",
    "S.....m.....x",
    "....dDeDg....",
    ".............",
    ".....s.s.....",
    ".............",
    "P...........P",
    "ff.........ff",
    ".............",
    "P...........P",
  ], "the registry");
  P.fill(95, 127, 97, 131, CARPET);
  P.hang(90, 133, WEST, sign("/obj/structure/sign/map/left")).hang(102, 133, EAST, sign(BANNERS.candlewick)).hang(90, 130, WEST, sign(PIGEONHOLES));
  // Harbour control, with a window on what is coming in
  P.room("tower", 90, 139, 102, 157, DARK);
  P.gap(96, 138, DARK, "tower", o("/obj/machinery/door/airlock/command/glass", { name: "Harbour Control", reqAccess: STAFF }));
  const glass = "/obj/effect/spawner/structure/window/reinforced";
  for (let x = 90; x <= 102; x++) {
    P.fill(x, 158, x, 158, PLATING);
    P.add(x, 158, glass);
  }
  P.fill(90, 146, 102, 146, "/turf/closed/wall/candlewick", "tower");
  P.window(PLATING, "tower", [91, 146], [92, 146], [93, 146], [99, 146], [100, 146], [101, 146]);
  P.gap(96, 146, DARK, "tower", o("/obj/machinery/door/airlock/command/glass", { name: "Watch Floor", reqAccess: STAFF }));
  P.fill(92, 141, 100, 144, CARPET);
  P.fill(93, 149, 99, 152, "/turf/open/floor/circuit/off");
  P.furnish(90, 157, {
    a: o("/obj/machinery/computer/communications", { dir: NORTH, name: "traffic console", desc: "It talks to whatever is coming in. It has been locked to the harbour's own channel since somebody ordered forty pizzas on it.", reqAccess: STAFF }),
    b: o("/obj/machinery/computer/monitor", { dir: NORTH }),
    t: [STEEL_TABLE, at("/obj/item/megaphone", 0, 4)],
    u: [STEEL_TABLE, at("/obj/item/twohanded/binoculars", -3, 4), at(`${D_}mug/coco`, 8, 0)],
    c: seat(NORTH, "/obj/structure/chair/office/light"),
    W: o(WAR_TABLE, {}),
    p: [STEEL_TABLE, paper("tower log", "0410 Something large and unlit, well out. Did not answer.<br>0412 Not there.<br>0655 Company ship, Bay One. Good landing.<br>0702 Empire ship, Bay Four. <i>Better</i> landing. They'd been watching.<br>0940 Lamp flickered. Checked: ours is fine. <b>It was the other one.</b><br>0941 Nobody else on shift saw it. Writing it down anyway."), at("/obj/item/pen", 8, 6)],
    f: "/obj/structure/filingcabinet",
    e: "/obj/structure/closet/emcloset",
    g: o("/obj/machinery/computer/atmos_alert", { dir: EAST }),
    T: THINGS_TELESCOPE,
    P: PLANT,
    r: ["/obj/structure/rack", at("/obj/item/flashlight/flare", -4, 2), at("/obj/item/radio", 5, 2)],
    L: "/obj/machinery/light/floor",
    s: "/obj/structure/bookcase/random/reference",
    S: "/obj/structure/filingcabinet",
    n: THINGS.charts,
    m: THINGS.model,
    k: "/obj/structure/chair/wood",
    C: [TABLE, at("/obj/item/twohanded/binoculars", 0, 2)],
    D: [TABLE, paper("a chart, and what is on it", "Nine worlds, inked. Round the edge, in pencil, a tenth: rubbed out. Drawn again, somewhere else. Rubbed out.<br><br>In the margin: <i>It is only ever where nobody is looking. I have started sleeping in shifts with myself.</i>"), LAMP_ON_TABLE],
    E: [TABLE, at("/obj/item/pen", -4, 0), at("/obj/item/paper_bin", 5, 3)],
  }, [
    "T...........T",
    "..tatbtabu...",
    "...c.c.c.c...",
    ".............",
    "L...........L",
    "g...........p",
    "g.....W.....f",
    "g...........f",
    ".............",
    "e.L.......L.r",
    ".............",
    "             ",
    "PsS..n.n..SsP",
    ".............",
    "...kCk.kCk...",
    "...kDk.kEk...",
    ".............",
    "m...........m",
    "P.s.......s.P",
  ], "harbour control");
  P.trim("tower", "blue", DARK);
  P.hang(90, 153, WEST, sign("/obj/structure/sign/warning/docking")).hang(102, 153, EAST, sign("/obj/structure/sign/warning/docking"));
}

// ================= the clinic =================
export function clinic(P: Port) {
  P.room("clinic", 103, 116, 120, 125, WHITE);
  P.furnish(103, 125, {
    b: ["/obj/structure/bed/roller"],
    B: ["/obj/structure/bed", "/obj/item/bedsheet/medical"],
    i: "/obj/machinery/iv_drip",
    c: "/obj/structure/curtain",
    "|": { turf: "/turf/closed/wall/candlewick" },
    o: "/obj/structure/table/optable",
    t: ["/obj/structure/table/glass", at("/obj/item/scalpel", -6, 4), at("/obj/item/hemostat", 0, 4), at("/obj/item/retractor", 6, 4), at("/obj/item/cautery", -3, -4), at("/obj/item/surgical_drapes", 6, -4)],
    s: o("/obj/machinery/sleeper", { dir: EAST }),
    V: o("/obj/machinery/vending/medical", { name: "clinic cabinet", onstationOverride: true, reqAccess: null, reqAccessTxt: "0" }),
    T: ["/obj/structure/table/glass", at("/obj/item/storage/firstaid/regular", -3, 5), at("/obj/item/storage/firstaid/fire", 3, -1)],
    u: ["/obj/structure/table/glass", at("/obj/item/stack/medical/gauze", -5, 3), at("/obj/item/stack/medical/bruise_pack", 5, 3), at("/obj/item/stack/medical/ointment", 0, -5)],
    p: ["/obj/structure/table/glass", at("/obj/item/healthanalyzer", -7, 2), paper("over the desk", "<b>ORDER OF SERVICE</b><br>Not breathing. Then bleeding. Then burning. Then everybody else, by who has waited.<br><br>Rank is not on this list. Neither is flag. Neither, Commodore, is <i>\"do you know who I am\"</i>. If you don't, that's a head injury, and you go under <b>everybody else</b>.")],
    h: PEOPLE.doctor,
    r: "/obj/structure/closet/crate/freezer/blood",
    f: ["/obj/structure/closet/crate/freezer/blood"],
    q: "/obj/structure/chair",
    P: PLANT,
    x: "/obj/structure/closet/crate/bin",
    d: ["/obj/structure/table/glass"],
    m: "/obj/machinery/defibrillator_mount/loaded",
  }, [
    "Bi|Bi|Bi|Bi|t..|sP",
    "..|..|..|..|.o.|..",
    "c.|c.|c.|c.|...|..",
    "..................",
    "..................",
    "...............s..",
    "P...pdu....TT.....",
    "q..h........V....f",
    "q................f",
    "q.P...........P..x",
  ], "the clinic");
  P.fill(114, 122, 118, 122, WHITE);
  P.hang(103, 120, WEST, mount("/obj/structure/sink", "sink"));
  P.trim("clinic", "blue");
}

// ================= the chapel =================
export function chapel(P: Port) {
  P.room("chapel", 72, 42, 89, 52, DARK, "/turf/closed/wall/candlewick");
  P.fill(79, 44, 82, 52, "/turf/open/floor/carpet/black");
  P.fill(77, 42, 84, 44, "/turf/open/floor/carpet/black");
  P.furnish(72, 52, {
    "[": seat(SOUTH, "/obj/structure/chair/pew/left"),
    "-": seat(SOUTH, "/obj/structure/chair/pew"),
    "]": seat(SOUTH, "/obj/structure/chair/pew/right"),
    F: "/obj/structure/candlewick/spare_flame",
    1: THINGS.candles1,
    2: THINGS.candles2,
    3: THINGS.candles3,
    w: THINGS.wax1,
    x: THINGS.wax2,
    T: [TABLE, at("/obj/item/storage/fancy/candle_box", -4, 2), at("/obj/item/storage/box/matches", 6, 4)],
    p: [TABLE, paper("what is said here", "Not much. That's the point of it.<br><br>But if you've brought somebody with you and need words, these are the ones we use:<br><br><i>You went out by a light. Here is a light.<br>We don't know which way you went. It can be seen from all of them.</i>")],
    v: PEOPLE.verger,
    P: PLANT,
    b: "/obj/structure/bookcase/random/religion",
    d: ["/obj/structure/dresser"],
    H: "/obj/structure/piano/unanchored",
  }, [
    "P1..............2P",
    "..................",
    ".[--]........[--].",
    "..................",
    ".[--]........[--].",
    "..................",
    ".[--]........[--].",
    "...........v......",
    "2...............T.",
    "b..1.w......x.3.pT",
    "b.23.1..F..321.2.H",
  ], "the chapel");
  P.hang(77, 42, SOUTH, sign(BANNERS.candlewick)).hang(84, 42, SOUTH, sign(BANNERS.candlewick));
}

// ================= the Long Walk, and the gallery at the end of it =================
export function walk(P: Port) {
  // The way in, off the Round
  P.room("walk", 91, 42, 101, 52, STEEL);
  P.fill(93, 44, 99, 50, DARK);
  P.trim("walk", "brown", STEEL);
  P.furnish(91, 52, {
    P: PLANT,
    K: THINGS.keeper,
    q: seat(EAST, "/obj/structure/chair/comfy/brown"),
    e: seat(WEST, "/obj/structure/chair/comfy/brown"),
    1: THINGS.candles1,
    3: THINGS.candles3,
    w: THINGS.wax3,
  }, [
    "P.........P",
    "...........",
    "q.........e",
    "q.........e",
    "....w1.3...",
    ".....K.....",
    "...3..1w...",
    "q.........e",
    "q.........e",
    "...........",
    "P.........P",
  ], "the First Keeper");
  // An avenue under glass lamps, planted by people who missed it
  P.room("walk", 90, 23, 102, 40, GRASS);
  P.fill(95, 23, 97, 40, WOOD);
  for (const y of [28, 36]) P.fill(92, y, 100, y, WOOD);
  for (const x of [95, 96, 97]) P.gap(x, 41, WOOD, "walk", ...(x === 96 ? [o("/obj/machinery/door/airlock/public/glass", { name: "The Long Walk" })] : ["/obj/effect/spawner/structure/window/reinforced"]));
  P.furnish(90, 40, {
    T: "/obj/structure/flora/tree/jungle/small",
    f: "/obj/structure/flora/ausbushes/ppflowers",
    y: "/obj/structure/flora/ausbushes/ywflowers",
    g: "/obj/structure/flora/ausbushes/fullgrass",
    s: "/obj/structure/flora/ausbushes/sparsegrass",
    u: "/obj/structure/flora/ausbushes/sunnybush",
    b: "/obj/structure/flora/ausbushes/lavendergrass",
    q: seat(EAST, "/obj/structure/chair/wood"),
    e: seat(WEST, "/obj/structure/chair/wood"),
    L: "/obj/machinery/light/floor",
    v: "/mob/living/simple_animal/butterfly",
    1: THINGS.candles1,
    B: "/obj/structure/beebox",
    r: "/obj/structure/flora/rock/pile",
  }, [
    "gyu.b...u.fgs",
    "sT.f.....T.bg",
    "f..s.....s..y",
    "u.b.g...g.f.u",
    "q...........e",
    "g.v.f...b..gs",
    "sf.u.....y.T.",
    "T..b.....g..f",
    "y.g.s...s..by",
    "u.f.L...L.u.g",
    "gb.........ys",
    "s.y.f...v.b.r",
    "q...........e",
    "f.g.b...y.s.f",
    "bT.s.....g.Tu",
    "...f.....u...",
    "gyu.L...L.fbg",
    "sbg.1...1.gys",
  ], "the Long Walk");
  // The gallery: glass on three sides, and the whole Reach
  P.room("gallery", 90, 8, 102, 21, DARK);
  P.gap(96, 22, DARK, "gallery", o("/obj/machinery/door/airlock/public/glass", { name: "Lantern Gallery" }));
  P.fill(94, 9, 98, 21, BLACK);
  for (let x = 90; x <= 102; x++) {
    P.fill(x, 7, x, 7, PLATING, "gallery");
    P.add(x, 7, "/obj/effect/spawner/structure/window/reinforced");
  }
  P.furnish(90, 21, {
    P: PLANT,
    q: seat(SOUTH, "/obj/structure/chair/comfy/brown"),
    Q: seat(SOUTH, "/obj/structure/chair/comfy/black"),
    t: [TABLE, at(`${D_}bottle/wine`, -4, 6), at(`${D_}drinkingglass`, 5, 2), at(`${D_}drinkingglass`, 8, 6)],
    T: THINGS_TELESCOPE,
    p: [TABLE, at("/obj/item/pen", 7, 7), paper("visitors' book", "<i>First time out. It's so much bigger than the window at home. A., the Dandelion</i><br><br><i>Counted nine worlds. Told the kids ten. P. Oake</i><br><br><i>Adequate. For the Empire.</i><br><br><i>It moved. I sat here a whole watch. The Lantern goes round nothing, everybody knows that, and I am telling you <b>it moved</b>.</i><br><br><i>no it didnt</i><br><br><i>it did tho</i>")],
    L: "/obj/machinery/light/floor",
    1: THINGS.candles2,
  }, [
    "P...........P",
    ".............",
    "L...........L",
    ".............",
    ".qtq.....qtq.",
    ".............",
    "p............",
    ".............",
    ".QQQ.....QQQ.",
    ".............",
    "L...........L",
    ".............",
    "T.....T.....T",
    ".1.........1.",
  ], "the gallery");
}

// ================= the Short Straw =================
export function parlour(P: Port) {
  P.room("parlour", 103, 42, 120, 52, CARPET);
  P.furnish(103, 52, {
    S: "/obj/machinery/computer/slot_machine",
    A: "/obj/machinery/computer/arcade",
    G: "/obj/structure/table/wood/poker",
    g: ["/obj/structure/table/wood/poker", at("/obj/item/toy/cards/deck", 0, 2), at("/obj/item/stack/spacecash/c10", 8, -2)],
    d: ["/obj/structure/table/wood/poker", at("/obj/item/dice/d20", 4, 2), at("/obj/item/storage/pill_bottle/dice", -5, 4)],
    p: ["/obj/structure/table/wood/poker", paper("house rules", "The house takes a tenth.<br>No stake you can't hand over the table. <b>No ships.</b> Not since Tuesday.<br>No looking at the lizard's cards because \"it's all the same suit\".<br>If the straw's short, it's short.")],
    s: "/obj/structure/chair/stool/bar",
    c: "/obj/structure/chair/comfy/black",
    V: "/obj/machinery/vending/cigarette",
    C: "/obj/machinery/vending/cola",
    N: "/obj/machinery/vending/games",
    P: PLANT,
  }, [
    "SSSS.........PVCNP",
    "ssss..............",
    "..................",
    "....c....c....c..A",
    "...cgc..cGGc.cdc..",
    "....c...cpGc..c..A",
    ".........cc.......",
    "..................",
    "....c.....c...c...",
    "P..cgc...cgc.cdc.P",
    "P...c.....c...c..P",
  ], "the Short Straw");
}

// ================= odd corners off the Round =================
export function corners(P: Port) {
  // Lost property, north-west
  P.room("lost", 60, 116, 65, 125, STEEL);
  P.gap(63, 115, STEEL, "lost", o("/obj/machinery/door/airlock/public", { name: "Lost Property" }));
  const shelf = (...t: [string, number, number][]): Obj[] => ["/obj/structure/rack", ...t.map(([p, x, y]) => at(p, x, y))];
  P.furnish(60, 125, {
    1: shelf(["/obj/item/clothing/head/ushanka", -6, 3], ["/obj/item/clothing/gloves/color/black", 5, 0]),
    2: shelf(["/obj/item/toy/plush/carpplushie", 0, 2]),
    3: shelf(["/obj/item/storage/backpack/satchel", -5, 0], ["/obj/item/clothing/neck/scarf", 6, 4]),
    4: shelf(["/obj/item/instrument/accordion", 0, 2]),
    5: shelf(["/obj/item/clothing/shoes/cowboy", 0, 0], ["/obj/item/lighter/greyscale", 9, 6]),
    C: crate("", "left in Bay Two", "/obj/item/clothing/suit/hazardvest", "/obj/item/flashlight", "/obj/effect/spawner/lootdrop/maintenance"),
    c: crate("", "left in the tavern", "/obj/item/clothing/head/bowler", "/obj/item/clothing/head/bowler", "/obj/item/clothing/head/bowler"),
    t: [TABLE, paper("found", "Hat, 14.<br>Boot, left, 9. Boot, right, 2.<br>Leg, left, 1. <i>Artificial. We think.</i><br>Prosthetic eye. <i>It follows you about the room. Moved to drawer.</i><br>One (1) dog, answers to nothing.<br>Child's drawing of a ship with six people on it. <b>Do not throw this away.</b>")],
    b: "/obj/structure/closet/cabinet",
    d: "/mob/living/simple_animal/pet/dog/pug",
    L: LAMP_STRING,
  }, [
    "123.45",
    "......",
    "1....C",
    "3....c",
    "......",
    "2.d..5",
    "4....1",
    "......",
    "bt...b",
    "......",
  ], "lost property");
  // The wash house, north-east
  P.room("baths", 127, 116, 132, 125, "/turf/open/floor/plasteel/freezer");
  P.gap(129, 115, "/turf/open/floor/plasteel/freezer", "baths", o("/obj/machinery/door/airlock/public", { name: "Wash House" }));
  P.furnish(127, 125, {
    s: "/obj/machinery/shower",
    c: "/obj/structure/curtain",
    w: "/obj/machinery/washing_machine",
    t: [STEEL_TABLE, at("/obj/item/bedsheet", 0, 4), at("/obj/item/soap", 6, -4)],
    b: "/obj/structure/chair/stool",
    o: o("/obj/structure/toilet", { dir: WEST }),
    "|": { turf: "/turf/closed/wall/candlewick" },
    x: "/obj/structure/closet/crate/bin",
    r: "/obj/item/bikehorn/rubberducky",
  }, [
    "s.s.s.",
    "c.c.c.",
    "......",
    "b..b..",
    ".....o",
    ".....|",
    ".....o",
    "......",
    "www.tx",
    "......",
  ], "the wash house");
  P.hang(127, 119, WEST, mount("/obj/structure/sink", "sink")).hang(127, 120, WEST, mount("/obj/structure/sink", "sink"));
  // The cooper's cellar, south-west: casks, and what is behind them
  P.room("cellar", 60, 43, 65, 52, PLATING);
  P.gap(63, 53, PLATING, "cellar", o("/obj/machinery/door/airlock/wood", { name: "Cooper's Cellar" }));
  P.furnish(60, 52, {
    k: THINGS.cask,
    b: "/obj/structure/reagent_dispensers/beerkeg",
    f: "/obj/structure/fermenting_barrel",
    t: [TABLE, at("/obj/item/hatchet", -4, 2), at(`${D_}bottle/whiskey`, 7, 6), paper("cellar card", "Beer. Beer. Beer.<br>Third rack: <b>NOT beer.</b><br>The brown one: ask Hob.<br>The one that hums: ask nobody. Turn it a quarter, every tenth day, and say good evening.")],
    "%": PORT_FALSE_WALL,
    "|": { turf: "/turf/closed/wall/candlewick" },
    s: ["/obj/structure/closet/crate/secure/loot"],
    c: THINGS.candles1,
    m: [TABLE, at("/obj/item/stack/spacecash/c200", 0, 2), paper("a note, folded small", "H. If they ever do find this, it was me, not you. Tell Tansy I said so. Tell her about the harbour door as well, she'll laugh.<br>There's enough here to buy a boat. Buy a boat.")],
    d: "/obj/effect/decal/cleanable/cobweb",
  }, [
    "kkk...",
    "k.....",
    "k....f",
    "..t..f",
    "k.....",
    "kb...b",
    "|||%||",
    "d.....",
    "m..c.s",
    "......",
  ], "the cellar");
  P.fill(63, 46, 63, 46, PLATING);
  // The wall of names, south-east
  P.room("names", 127, 43, 132, 52, DARK);
  P.gap(129, 53, DARK, "names", o("/obj/machinery/door/airlock/wood", { name: "The Wall of Names" }));
  P.furnish(127, 52, {
    1: THINGS.candles1,
    2: THINGS.candles2,
    3: THINGS.candles3,
    w: THINGS.wax1,
    x: THINGS.wax2,
    q: seat(SOUTH, "/obj/structure/chair/pew"),
    P: PLANT,
    t: [TABLE, at("/obj/item/storage/fancy/candle_box", -5, 2), at("/obj/item/pen", 8, 6), paper("the last page of the book", "<b>FCV Tansy's Hope</b>, eleven<br><b>ISV Morning Without End</b>, sixty<br><b>NSV Quarterly</b>, twenty-six<br><b>the red ship that never said its name</b>, <i>nobody would tell us how many. We lit thirty.</i><br><br>All on one day. They'd been fighting. Then they'd stopped, the tower says, all four, and turned the same way, as if something had called them.")],
  }, [
    "......",
    "......",
    ".qqq..",
    "......",
    ".qqq..",
    "......",
    "w...x.",
    "2.x..t",
    "13..w2",
    "321231",
  ], "the wall of names");
  for (const x of [127, 128, 129, 130, 131, 132]) P.hang(x, 43, SOUTH, sign("/obj/structure/sign/plaques/kiddie", { name: "wall of names", desc: "Ships, and under each the people aboard her. The oldest are worn almost smooth. The newest are still sharp." }));
}

// ================= Snuff Alley =================
export function alley(P: Port) {
  P.room("alley", 60, 67, 64, 100, PLATING);
  P.gap(65, 84, PLATING, "alley", o("/obj/machinery/door/airlock/maintenance", { name: "Snuff Alley" }));
  // The room at the north end is behind a wall that isn't one
  P.fill(60, 94, 64, 94, "/turf/closed/wall/candlewick");
  P.fill(62, 94, 62, 94, PLATING);
  P.fill(60, 95, 64, 100, "/turf/open/floor/carpet/black");
  P.furnish(60, 100, {
    f: PEOPLE.fence,
    U: STALLS.under,
    t: ["/obj/structure/table/wood/fancy/black", at("/obj/item/stack/spacecash/c100", -5, 2), LAMP_ON_TABLE],
    l: ["/obj/structure/table/wood/fancy/black", paper("a ledger, in cipher", "<tt>4 x TURNIP to L&B, night.<br>1 x TURNIP (large) from the Empire's man. He cried.<br>2 x TURNIP from Lost Property. <b>AGAIN.</b> Tell P. to stop.<br>Whse. rent: paid. Whse. manifest: <i>see fireplace.</i><br>For T.Q.: usual envelope. RETURNED. Usual cake, then.</tt>")],
    S: ["/obj/structure/safe", "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c500", "/obj/item/coin/gold", "/obj/item/coin/gold"],
    C: ["/obj/structure/closet/crate/secure/loot"],
    q: seat(SOUTH, "/obj/structure/chair/comfy/black"),
    "%": PORT_FALSE_WALL,
    c: ["/obj/structure/closet/crate"],
    d: crate("/bin", "bin", "/obj/effect/spawner/lootdrop/maintenance", "/obj/item/trash/raisins"),
    m: "/obj/effect/spawner/lootdrop/maintenance",
    k: THINGS.cask,
    g: "/obj/effect/decal/cleanable/dirt",
    o: "/obj/effect/decal/cleanable/oil",
    w: "/obj/effect/decal/cleanable/cobweb",
    x: "/obj/structure/barricade/wooden",
    b: ["/obj/structure/bed", "/obj/item/bedsheet/brown"],
    B: "/obj/structure/bonfire/prelit",
    r: "/mob/living/simple_animal/mouse",
    p: [TABLE, at(`${D_}bottle/whiskey`, 0, 6), paper("scrawl", "went to look for the door behind the neon. there isnt one. <br>there IS one. you push the <i>wall</i>. you have to mean it")],
    v: "/obj/structure/grille/broken",
    s: "/obj/structure/chair/stool",
    P: "/obj/structure/reagent_dispensers/watertank",
    F: "/obj/structure/reagent_dispensers/fueltank",
    T: ["/obj/structure/rack", "/obj/effect/spawner/lootdrop/maintenance", "/obj/effect/spawner/lootdrop/maintenance"],
    n: THINGS.candles1,
  }, [
    "SC.UC",
    ".....",
    "tq.f.",
    "l....",
    "C...n",
    ".....",
    "  %  ",
    "....w",
    "d..kk",
    ".g..k",
    "....o",
    "T...T",
    "..g..",
    "P...d",
    "....g",
    "c.m..",
    ".....",
    ".g...",
    "d....",
    "..o.c",
    "....c",
    "F.g..",
    "T....",
    "....x",
    "xx..x",
    "..g..",
    "w....",
    "T..m.",
    ".....",
    "s.g.b",
    ".B...",
    "s...b",
    "p.r..",
    "kk.wg",
  ], "Snuff Alley");
  P.hang(63, 93, NORTH, sign(NEON)).hang(64, 88, EAST, sign("/obj/structure/sign/poster/contraband/random")).hang(60, 86, WEST, sign("/obj/structure/sign/poster/contraband/random")).hang(60, 76, WEST, poster()).hang(64, 72, EAST, sign("/obj/structure/sign/poster/contraband/random"));
}

// ================= the terrace gardens =================
export function garden(P: Port) {
  P.room("garden", 128, 67, 132, 100, STEEL);
  P.gap(127, 84, STEEL, "garden", o("/obj/machinery/door/airlock/public/glass", { name: "Terrace Gardens" }));
  const soil: Mark = { turf: GRASS, objs: ["/obj/machinery/hydroponics/soil"] };
  const grass = (...objs: Obj[]): Mark => ({ turf: GRASS, objs });
  P.furnish(128, 100, {
    A: grass("/obj/structure/flora/tree/jungle/small"),
    a: grass(at(`${F_}grown/apple`, 6, -4)),
    g: grass("/obj/structure/flora/ausbushes/fullgrass"),
    f: grass("/obj/structure/flora/ausbushes/ppflowers"),
    y: grass("/obj/structure/flora/ausbushes/sunnybush"),
    ",": grass(),
    s: soil,
    h: "/obj/machinery/hydroponics/constructable",
    H: PEOPLE.gardener,
    V: o("/obj/machinery/vending/hydroseeds", { onstationOverride: true }),
    N: o("/obj/machinery/vending/hydronutrients", { onstationOverride: true }),
    B: "/obj/machinery/biogenerator",
    X: "/obj/machinery/seed_extractor",
    t: [TABLE, at("/obj/item/cultivator", -6, 3), at("/obj/item/shovel/spade", 5, 3), at("/obj/item/reagent_containers/glass/bucket", 0, -4)],
    p: [TABLE, paper("planting book", "Row 1: tomato. <i>Vain.</i><br>Row 2: beans. <i>Listening.</i><br>Row 3: a seed from the Dandelion's people. Won't say what it is. Came up blue.<br>Row 4: nothing, on purpose. Everybody needs a rest.<br>End bed: <b>HER.</b> Seventy-one rings. The port's a year older than that. Do not lean on her.")],
    w: "/obj/structure/reagent_dispensers/watertank/high",
    q: seat(WEST, "/obj/structure/chair/wood"),
    b: grass("/mob/living/simple_animal/butterfly"),
    e: grass("/obj/structure/beebox"),
    C: crate("/hydroponics", "seed potatoes, from the Colonies", ...many(`${F_}grown/potato`, 6)),
    c: "/mob/living/simple_animal/chicken",
  }, [
    "gyfg,",
    ",,A,f",
    "y,,ag",
    ",b,,,",
    "....q",
    ".....",
    "ss.ss",
    "ss.ss",
    ".....",
    "ss.ss",
    "ss.ss",
    ".....",
    "t...N",
    "....V",
    "..H..",
    "p...w",
    ".....",
    "....B",
    "....X",
    "C....",
    ".....",
    "h...h",
    "h...h",
    "h...h",
    ".....",
    "h...h",
    "h...h",
    "h...h",
    ".....",
    "f,,,g",
    ",c,c,",
    "e,b,y",
    "g,,,f",
    "yfg,g",
  ], "the gardens");
}

// ================= the gates: what every crew walks through =================
export function gates(P: Port) {
  for (const west of [true, false]) {
    const [x0, x1] = west ? [60, 64] : [128, 132];
    const id = west ? "customs_west" : "customs_east";
    // One gatehouse to each bay: the northern pair and the southern, each open to the Round
    for (const [y0, y1, bay] of [[102, 107, west ? 1 : 2], [60, 65, west ? 3 : 4]] as const) {
      P.room(id, x0, y0, x1, y1, STEEL);
      const mid = y0 + 1;
      for (let y = mid; y < mid + 4; y++) {
        P.gap(west ? 59 : 133, y, STEEL, id, o("/obj/machinery/door/airlock/public/glass", { name: `Great Bay ${["One", "Two", "Three", "Four"][bay - 1]}` }));
        P.fill(west ? 65 : 127, y, west ? 65 : 127, y, STEEL, id);
        for (const x of [west ? 61 : 131, west ? 63 : 129]) P.add(x, y, o("/obj/effect/turf_decal/arrows/white", { dir: west ? EAST : WEST }));
      }
      const inner = west ? x1 : x0;
      const outer = west ? x0 : x1;
      P.add(inner, y1, PLANT).add(inner, y0, bay === 1 || bay === 4 ? "/obj/machinery/vending/coffee" : PLANT);
      P.add(outer, y1, STEEL_TABLE, at("/obj/item/stamp", -4, 4), at("/obj/item/clipboard", 5, 2));
      P.add(outer, y0, "/obj/structure/closet/emcloset");
      P.hang(west ? 62 : 130, y1, NORTH, sign(RULES_SIGN));
      P.hang(west ? 63 : 129, y1, NORTH, sign(BANNERS.candlewick)).hang(west ? 61 : 131, y1, NORTH, sign(BANNERS.candlewick));
      P.hang(west ? 62 : 130, y0, SOUTH, sign(SIGNS.customs));
    }
  }
  P.add(61, 65, o(PEOPLE.customs, { dir: SOUTH })).add(131, 107, o(PEOPLE.warden, { dir: SOUTH }));
  P.trim("customs_west", "yellow").trim("customs_east", "yellow");
  // What is left of the strips, above and below the gates: open bays off the Round with something useful in each
  const nook = (x0: number, y0: number, y1: number, rows: string[], legend: Record<string, Mark>) => {
    P.fill(x0, y0, x0 + 4, y1, STEEL, "ring");
    P.furnish(x0, y1, legend, rows, "a nook off the Round");
  };
  const useful: Record<string, Mark> = {
    P: PLANT,
    a: "/obj/machinery/computer/arcade",
    s: "/obj/machinery/vending/snack",
    c: "/obj/machinery/vending/cola",
    q: "/obj/structure/chair/comfy/brown",
    t: [TABLE, at("/obj/item/toy/cards/deck", 0, 2)],
    e: "/obj/structure/closet/firecloset",
    E: "/obj/structure/closet/emcloset",
    w: "/obj/structure/reagent_dispensers/water_cooler",
    m: "/obj/machinery/washing_machine",
    r: "/obj/machinery/recharge_station",
    d: o("/mob/living/simple_animal/pet/fox", { name: "Snuffle", desc: "The port's fox. Nobody brought it. It has a berth." }),
    k: "/obj/structure/janitorialcart",
    b: "/obj/structure/mopbucket",
    x: "/obj/structure/closet/crate/bin",
    j: "/obj/structure/closet/jcloset",
  };
  nook(60, 109, 114, ["PqqP.", "t....", "q....", ".....", "s....", "c...."], useful);
  nook(128, 109, 114, [".PqqP", "....t", "....q", ".d...", "....c", "....s"], useful);
  nook(60, 54, 58, ["Ee...", ".....", "r....", ".....", "jkb.."], useful);
  nook(128, 54, 58, ["...eE", ".....", "....w", ".....", ".Pqqx"], useful);
  // Those four open straight onto the Round
  for (const [x, y0, y1] of [[65, 109, 114], [127, 109, 114], [65, 54, 58], [127, 54, 58]] as const) P.fill(x, y0 + 1, x, y1 - 1, STEEL, "ring");
}

// ================= behind the bays: the plants, the store and the mine =================
export function power(P: Port) {
  P.room("power", 149, 127, 172, 140, DARK);
  P.fill(160, 129, 170, 138, PLATING);
  P.gap(161, 126, DARK, "power", o("/obj/machinery/door/airlock/engineering", { name: "Power Plant", reqAccess: STAFF }));
  P.gap(161, 125, DARK, "bay2");
  P.furnish(149, 140, {
    M: OLD_BANK,
    R: o("/obj/machinery/power/rtg/advanced", { name: "isotope cell", desc: "It ticks." }),
    S: o("/obj/machinery/power/smes/engineering", { charge: 4e6, outputLevel: 60000 }),
    T: o("/obj/machinery/power/terminal", { dir: NORTH }),
    m: o("/obj/machinery/computer/monitor", { dir: SOUTH }),
    h: PEOPLE.engineer,
    d: [STEEL_TABLE, at("/obj/item/storage/toolbox/electrical", 0, 4), at("/obj/item/multitool", 9, -3)],
    p: [STEEL_TABLE, paper("plant log", "Isotope cells: ticking.<br>Banks: full.<br>The Old Bank: <b>full</b>. It is always full. I have run the whole port off it for a week with the cells shut down, and at the end of the week it was full.<br>I put my ear to it. It sounds like the lamp does.<br><i>D.V.</i>"), LAMP_ON_TABLE],
    c: seat(NORTH, "/obj/structure/chair/office/light"),
    l: "/obj/structure/closet/secure_closet/engineering_electrical",
    t: "/obj/structure/closet/toolcloset",
    g: "/obj/machinery/power/port_gen/pacman",
    f: "/obj/structure/reagent_dispensers/fueltank",
    w: crate("/engineering", "cable", ...many("/obj/item/stack/cable_coil", 5)),
    r: "/obj/structure/closet/radiation",
    o: "/obj/machinery/light/floor",
  }, [
    "tl.m.m.dd...............",
    ".....................R..",
    "...c.c......S..S........",
    ".......h....T..T...R..R.",
    "........................",
    ".....................R..",
    "o.........o.............",
    "........................",
    "...............M........",
    "p.......................",
    "g...................o...",
    "g.......................",
    "fw......................",
    "f.......r.............rr",
  ], "the power plant");
  P.stripes(162, 130, 166, 134, "red");
  // The cells' own line, as far as the banks' terminals; what the banks give out goes round the other side of them
  for (let x = 161; x <= 171; x++) P.add(x, 136, "/obj/structure/cable");
  for (const [x, y] of [[161, 137], [164, 137], [168, 137], [171, 137], [170, 135], [170, 137], [170, 138], [170, 139]]) P.add(x, y, "/obj/structure/cable");
  for (const [x, y] of [[161, 138], [164, 138], [168, 137], [171, 137], [170, 135], [170, 139]]) P.add(x, y, "/obj/effect/turf_decal/bot");
  P.trim("power", "yellow", DARK);
  P.hang(159, 127, SOUTH, sign("/obj/structure/sign/warning/electricshock")).hang(172, 134, EAST, sign("/obj/structure/sign/warning/radiation")).hang(149, 134, WEST, sign("/obj/structure/sign/warning/nosmoking"));
}

export function air(P: Port) {
  P.room("air", 20, 27, 43, 40, STEEL);
  P.gap(31, 41, STEEL, "air", o("/obj/machinery/door/airlock/atmos", { name: "Air Plant", reqAccess: STAFF }));
  P.gap(31, 42, STEEL, "bay3");
  // The chute the bad air goes out by, open to space at the bottom
  P.fill(20, 23, 24, 25, "/turf/open/floor/plating/airless", "rock");
  P.fill(20, 1, 24, 22, "/turf/open/space");
  for (let y = 1; y <= 22; y++) for (let x = 20; x <= 24; x++) P.g.setArea(x, y, "/area/space");
  P.furnish(20, 40, {
    a: o("/obj/machinery/computer/atmos_alert", { dir: SOUTH }),
    m: o("/obj/machinery/computer/monitor", { dir: SOUTH }),
    h: PEOPLE.airman,
    o: "/obj/machinery/portable_atmospherics/canister/oxygen",
    n: "/obj/machinery/portable_atmospherics/canister/nitrogen",
    A: "/obj/machinery/portable_atmospherics/canister/air",
    p: "/obj/machinery/portable_atmospherics/pump",
    s: "/obj/machinery/portable_atmospherics/scrubber",
    d: [STEEL_TABLE, at("/obj/item/analyzer", -5, 3), at("/obj/item/wrench", 5, 0), at(`${D_}mug/tea`, 9, 8)],
    e: [STEEL_TABLE, paper("breathing, a reckoning", "People: 200, near enough. Say a breath every four seconds.<br>That's three thousand breaths a minute and every one of them mine.<br>The garden makes about a tenth. Old Lichen says a fifth. Old Lichen is counting the beans.<br>The rest is tanks. Tanks come on ships. <b>Ships come because we're neutral.</b><br>So there you are. That's what we breathe.")],
    c: seat(NORTH, "/obj/structure/chair/office/light"),
    l: "/obj/structure/closet/secure_closet/atmospherics",
    f: "/obj/structure/closet/firecloset",
    H: "/obj/machinery/space_heater",
    x: "/obj/structure/tank_dispenser",
    w: "/obj/structure/reagent_dispensers/watertank/high",
    L: "/obj/machinery/light/floor",
    G: "/obj/structure/algae_tank",
    r: ["/obj/structure/rack", "/obj/item/pipe_dispenser", at("/obj/item/clothing/mask/gas", 5, 3)],
  }, [
    "lf.a.m..de.......ooo.nnn",
    "........................",
    "...c.c.h.........oo..nn.",
    "........................",
    "x........G.G.G....AAAA..",
    "........................",
    "L.......LG.G.G..L......L",
    "........................",
    "H.......................",
    "H.......................",
    "r.......................",
    "........................",
    "pp......................",
    "ss.....................w",
  ], "the air plant");
  P.trim("air", "blue");
  P.stripes(25, 29, 33, 31);
  P.fill(28, 33, 34, 37, DARK);
  P.stripes(28, 33, 34, 37, "white");
  for (const [x, y] of [[37, 40], [38, 40], [39, 40], [37, 38], [38, 38], [41, 40], [42, 40], [43, 40], [41, 38], [42, 38], [38, 36], [39, 36], [40, 36], [41, 36]]) P.add(x, y, "/obj/effect/turf_decal/bot");
  // The reservoir: a room of breathing kept for a bad day, behind glass
  for (let x = 36; x <= 41; x++) for (const y of [28, 32]) P.window(PLATING, "air", [x, y]);
  for (let y = 29; y <= 31; y++) P.window(PLATING, "air", [36, y], [41, y]);
  P.fill(37, 29, 40, 31, "/turf/open/floor/circuit/green/anim");
  P.add(38, 30, "/obj/machinery/portable_atmospherics/canister/air").add(39, 30, "/obj/machinery/portable_atmospherics/canister/air");
  P.hang(43, 34, EAST, sign("/obj/structure/sign/warning/nosmoking"));
}

export function warehouse(P: Port) {
  P.room("warehouse", 149, 25, 172, 40, STEEL);
  P.gap(161, 41, STEEL, "warehouse", o("/obj/machinery/door/airlock/mining", { name: "Bonded Warehouse", reqAccess: STAFF }));
  P.gap(161, 42, STEEL, "bay4");
  const box = (name: string, ...inside: Obj[]) => crate("", name, ...inside);
  P.furnish(149, 40, {
    L: "/obj/structure/closet/crate/large",
    c: "/obj/structure/closet/crate",
    1: box("filing cabinets, assorted", "/obj/item/folder/red", "/obj/item/folder/red", "/obj/item/clothing/mask/gas"),
    2: box("turnips", `${F_}grown/potato`, `${F_}grown/potato`, "/obj/item/grenade/smokebomb"),
    3: crate("/medical", "clinic, spring order", "/obj/item/storage/firstaid/regular", "/obj/item/stack/medical/gauze"),
    4: crate("/freezer", "fish", `${F_}fishfingers`, `${F_}fishfingers`),
    5: crate("/hydroponics", "earth, from Earth", "/obj/item/stack/ore/glass", "/obj/item/shovel/spade"),
    6: crate("/engineering", "hatch seals, grey ship, UNCOLLECTED", "/obj/item/stack/sheet/plasteel", "/obj/item/stack/sheet/metal"),
    S: "/obj/structure/closet/crate/secure/loot",
    T: ["/obj/structure/rack", "/obj/effect/spawner/lootdrop/maintenance", "/obj/effect/spawner/lootdrop/maintenance"],
    d: [STEEL_TABLE, at("/obj/item/clipboard", -4, 2), at("/obj/item/hand_labeler", 6, 2), paper("warehouse count", "Crates in, this month: 61.<br>Crates out, this month: 61.<br>Crates here: <b>58.</b><br><i>Count again. T.Q.</i><br>Counted again. 57.<br><i>Stop counting. T.Q.</i>")],
    h: PEOPLE.docker,
    r: THINGS.rope,
    k: THINGS.cask,
    "|": { turf: "/turf/closed/wall/candlewick" },
    "%": PORT_FALSE_WALL,
    g: "/obj/effect/decal/cleanable/dirt",
    b: ["/obj/structure/bed", "/obj/item/bedsheet/brown"],
    n: THINGS.candles3,
    p: [TABLE, at("/obj/item/stack/spacecash/c100", 6, 0), paper("the way in", "From the Empire's berth, east wall, the one that sounds wrong. Along the old drain. Knock first: it's somebody's bedroom now.<br><br><b>P.</b>")],
    R: "/obj/structure/closet/cabinet",
  }, [
    "TT.LL.cc.....cc.LL.TTTTT",
    ".....................g..",
    "...g.....h..............",
    "LL.34..d.......56.LL..cc",
    "LL.c1..........2c.LL..c4",
    "....................g...",
    "........................",
    "cc.LL..rk......LL..cc..L",
    "1c.LL..kk......LL..5c..L",
    "...g....................",
    "|||||||.................",
    "Rb....|..cc.LL..cc.LL...",
    "...n..|..c6.LL..3c.LL.TT",
    "......%......g..........",
    "S....p|.................",
    "SS...S|kk.cc.LL.S.cc.TTT",
  ], "the bonded warehouse");
  P.trim("warehouse", "brown", STEEL);
  for (const [x0, y0, x1, y1] of [[152, 36, 155, 38], [163, 36, 166, 38], [157, 31, 158, 33]]) P.stripes(x0, y0, x1, y1);
  for (let x = 150; x <= 171; x += 3) P.add(x, 35, o("/obj/effect/turf_decal/arrows/white", { dir: EAST })).add(x, 30, o("/obj/effect/turf_decal/arrows/white", { dir: WEST }));
  P.fill(155, 27, 155, 27, PLATING);
  for (let y = 25; y <= 29; y++) P.fill(149, y, 154, y, PLATING);
  // The old drain, from the Empire's berth to somebody's bedroom
  P.fill(145, 27, 148, 27, PLATING, "warehouse");
  P.add(144, 27, PORT_FALSE_WALL);
  P.fill(144, 27, 144, 27, PLATING);
  P.add(148, 27, "/obj/structure/barricade/wooden").add(146, 27, "/obj/effect/decal/cleanable/cobweb");
}

/** Old Number One: the first hole anybody dug here. What it holds is worth going down for */
export function mine(P: Port) {
  const cave: Mark = { turf: ROCK, area: "/area/candlewick/mine" };
  const c = (...objs: Obj[]): Mark => ({ ...(cave as object), objs });
  const seam = (ore: string): Mark => ({ turf: `/turf/closed/mineral/${ore}`, area: "/area/candlewick/mine" });
  P.furnish(16, 150, {
    ",": cave,
    "|": c(THINGS.railV),
    "=": c(THINGS.railH),
    t: c(TIMBERS),
    T: c(THINGS.railV, TIMBERS),
    l: c("/obj/item/flashlight/lantern"),
    o: c("/obj/machinery/light/small"),
    O: c(THINGS.lens, find("The Found Lens", "A lens with no mark of a tool on it, standing in solid rock at the foot of the first shaft on Candlewick. It holds light with no source. The great lamp in the market is of the same glass.", 20)),
    C: c(THINGS.railH, THINGS.cart, find("The Last Cart", "The last load from Old Number One, never tipped. Under the ore there are flowers, pressed flat between two sheets of slate: no plant that grows on any world in the Reach.", 10)),
    M: c(find("The Shift That Stayed", "Tallies cut by the last shift, for four hundred and six days after the roof came down. They had air, and something to drink, and light. Then they stop, neatly, with a drawing of a lamp.", 5)),
    m: c(PEOPLE.oldminer),
    b: c("/obj/structure/ore_box"),
    r: c("/obj/structure/flora/rock/pile"),
    R: c("/obj/structure/flora/rock"),
    s: c("/obj/structure/chair/stool"),
    k: c("/obj/structure/rack", at("/obj/item/pickaxe", -3, 2), at("/obj/item/clothing/head/hardhat/orange", 6, 4)),
    e: c("/obj/structure/closet/crate/miningcar"),
    H: c("/obj/effect/decal/remains/human"),
    n: c(THINGS.candles1),
    N: c(THINGS.candles3),
    x: c("/obj/structure/barricade/wooden"),
    p: c(TABLE, paper("shift boss's book, the last page", "Broke through at the bottom, eleven at night. <b>There's a room.</b> There's no room on the survey. The walls are smooth, and it's light in there.<br>Cobb's gone up with his cough.<br>Hessian says it's singing. I can't hear it, but the lamps lean.<br>I'm going to go and put my hand on it.")),
    g: seam("gold"),
    v: seam("silver"),
    P: seam("plasma"),
    i: seam("iron"),
    d: seam("diamond"),
  }, [
    "...............ii...............",
    "......,,,,......i.....,,,.......",
    "....,,r,,,,,.......,,,,,,,,.....",
    "...g,,,,,,HM,.....,,,R,,,,,,d...",
    "..gg,,n,,,,,,,,,,,,,,,,,,,,,,...",
    "....,,,,,s,,,,,t,,,,,,NON,,,,...",
    ".....,,,,,,,,......,,,,,,,,,,...",
    "...v...,,,,........,,r,,,,,,....",
    "...vv..,,,...P......,,,,,,R.....",
    "......,,,...PP........,,,.......",
    "......,t,....P..................",
    "......,,,,......................",
    ".....,,,,,,,,,,,r...............",
    ".....,,==C====,,,,..............",
    ".....r,,,,,,,|,t,,,,......i.....",
    ".......,,,...|,,,,,,,,...ii.....",
    ".............|.....,,,,...i.....",
    "............,|,......,,,........",
    "..........,,,|,,......,,r.......",
    "..........k,,|,,,....,,,........",
    "..........p,,|,,,,,,,,,.........",
    ".........bs,,Tm,,,,,,...........",
    ".........e,,,|,,,...............",
    "...........,,|,.................",
    "...........,,|,.................",
  ], "Old Number One");
  // The way in from the bay
  P.fill(28, 126, 30, 126, ROCK, "mine");
  P.add(29, 126, THINGS.railV);
  P.fill(28, 125, 30, 125, PLATING, "bay1");
}
/** What the mine's walls have on them once the rock round them is there */
export function mineWalls(P: Port) {
  const lamp = (x: number, y: number) => {
    for (const [side, dx, dy] of [[NORTH, 0, 1], [WEST, -1, 0], [EAST, 1, 0], [SOUTH, 0, -1]] as const)
      if (P.wall(x + dx, y + dy)) {
        P.hang(x, y, side, { type: "/obj/machinery/light/small", fit: "light" });
        return;
      }
  };
  for (const [x, y] of [[27, 129], [32, 131], [36, 132], [21, 138], [31, 138], [24, 141], [23, 146], [40, 143], [27, 147], [39, 135]]) lamp(x, y);
  P.hang(28, 147, NORTH, sign(TALLIES));
}

/** Dust where a broom doesn't get to */
export function dust(P: Port) {
  for (const id of ["alley", "cellar", "warehouse"] as const)
    for (const [x, y] of P.tiles(id)) if (!P.g.objsAt(x, y).length && prob(14)) P.add(x, y, grime());
}
const BELL_TYPE = "/obj/structure/candlewick/bell";
const THINGS_TELESCOPE = "/obj/structure/candlewick/telescope";
