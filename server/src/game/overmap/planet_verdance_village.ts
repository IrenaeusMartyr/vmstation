// Tillerman's Rest (a departure, docs/2026-12-20-space.md): the colony on Verdance, laid out round a green. North of
// the green are the mayor's hall and the chapel with its churchyard; west, the tavern, the mill on its race, and over
// the bridge the weaver's cottage; east, the bunkhouse, the barn and paddock, and past them the fields, the farm pond
// that waters them, and the orchard with the hives. South, on the street down to the landing field, the storehouse
// and the workshop with its smithy yard; beside the field its shed, and on the lake a jetty and the fisher's hut.
// Each building is drawn in layers with the Draft kit (drafting.ts).
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { fbm, type Legend } from "./planet_builder";
import { PAD, PAD_X, PAD_Y, named, o, paper, spawner } from "./planet_parts";
import { Draft, at, bulb, light, mount, many } from "./drafting";
import { Land, OUT, HOUSE, GRASS, DIRT, BOARDS, OILED, FLAGS, RUG, COBBLE, PATH, GRAVEL, FIELD, MEADOW, WATER, SHALLOWS, DITCH, LAMP, WELL, SCARECROW, HAY, FINGERPOST, TAVERN_BOARD, HEADSTONE, CROSS, WATERWHEEL, BOAT, TROUGH, CART, WOODPILE, BENCH, BASKET, SUNDIAL, LILIES, isWater } from "./planet_verdance_parts";
import { pick, rand } from "../util";

const GROUP = "verdance_colony";
const WALL = "/turf/closed/wall/mineral/wood";
const WINDOW = "/obj/structure/window/fulltile";
const DOOR = "/obj/structure/mineral_door/wood";
const TABLE = "/obj/structure/table/wood";
const CHAIR = "/obj/structure/chair/wood";
const FOOD = "/obj/item/reagent_containers/food/snacks";
const GROWN = `${FOOD}/grown`;
const DRINK = "/obj/item/reagent_containers/food/drinks";
const CRATE = "/obj/structure/closet/crate/wooden";
const SOIL = "/obj/machinery/hydroponics/soil";

const room = (turf: string, vars?: Record<string, unknown>): Legend => ({ turf, turfVars: vars, area: HOUSE, clear: true });
const yard = (turf: string, vars?: Record<string, unknown>): Legend => ({ turf, turfVars: vars, area: OUT, clear: true });
const chair = (dir: number, type = CHAIR) => o(type, { dir });

/** A building: its walls, windows, floors and doors from the plan, and the ground round it kept clear of trees */
function building(land: Land, x0: number, y0: number, name: string, plan: string[], door: string): Draft {
  const d = new Draft(land.g, x0, y0, plan, name);
  d.lay({
    "#": room(WALL),
    "=": { ...room(BOARDS), objs: [WINDOW] },
    D: { ...room(BOARDS), objs: [o(DOOR, { name: door })] },
    d: { ...room(BOARDS), objs: [o(DOOR, { name: "door" })] },
    _: room(BOARDS),
    ",": room(OILED),
    ":": room(FLAGS),
    r: room(RUG),
    "~": room(DIRT, { name: "earth floor", desc: "Beaten earth with straw trodden into it." }),
    p: yard(BOARDS, { name: "porch", desc: "Boards under an overhang, with a boot scraper." }),
    c: yard(COBBLE),
    g: yard(GRASS),
    e: yard(DIRT),
    t: yard(PATH),
    v: yard(GRAVEL, { name: "yard", desc: "River gravel, raked now and then, black with charcoal round the forge." }),
  });
  land.keepBox(x0, y0, d.w, d.h, 2);
  // The meadow round a house is trodden down to plain grass, further on the sides people walk
  for (let y = y0 - 3; y < y0 + d.h + 3; y++) {
    for (let x = x0 - 3; x < x0 + d.w + 3; x++) {
      const out = Math.max(x0 - x, x - (x0 + d.w - 1), y0 - y, y - (y0 + d.h - 1));
      if (out < 1 || land.g.getTurf(x, y) !== MEADOW) continue;
      if (out === 1 || fbm(x, y, 3, land.seed + 62) > 0.36 + out * 0.08) land.g.setTurf(x, y, GRASS);
    }
  }
  return d;
}

export function village(land: Land) {
  green(land);
  hall(land);
  chapel(land);
  tavern(land);
  bunkhouse(land);
  storehouse(land);
  workshop(land);
  mill(land);
  cottage(land);
  barn(land);
  fields(land);
  orchard(land);
  fieldShed(land);
  lakeside(land);
  dressing(land);
}

// ---- between the buildings ----
/** What makes a street of it: the links from each door to the road, a market under a tree, shade trees, lamps, beds
 *  of flowers under windows, and the fences people lean on */
function dressing(land: Land) {
  const { g } = land;
  const cob = { alt: "cobble2" };
  land.road([[57, 69], [57, 69]], COBBLE, cob);
  land.road([[56, 69], [58, 69]], COBBLE, cob);
  land.road([[61, 63], [63, 63], [64, 65]], COBBLE, cob);
  land.road([[84, 71], [86, 71]], COBBLE, cob);
  land.road([[44, 72], [46, 72]], COBBLE, cob);
  // The market: two trestles under the lime tree, where the colony sells to whoever lands
  land.put(65, 58, named("/obj/structure/flora/tree/jungle/small", "market lime", "The stalls go up under it on ship days. Its lowest branch is worn smooth where the awning rope goes."));
  const TABLE = "/obj/structure/table/wood";
  land.put(66, 61, TABLE, at(`${GROWN}/apple`, -6, 4), at(`${GROWN}/apple`, 2, 6), at(`${GROWN}/carrot`, 6, -4), at(`${GROWN}/potato`, -5, -5));
  land.put(67, 61, TABLE, at("/obj/item/reagent_containers/honeycomb", -5, 3), at(`${FOOD}/store/cheesewheel`, 5, 0));
  land.put(66, 59, TABLE, at(`${FOOD}/store/bread/plain`, 0, 4), at(`${FOOD}/egg`, -6, -4), at(`${FOOD}/egg`, 5, -5));
  land.put(67, 59, TABLE, named("/obj/item/storage/box", "honesty box", "PAY WHAT IT SAYS ON THE SLATE. A slot is cut in the lid. It rattles."), at("/obj/item/coin/iron", 8, -6), paper("the slate", "<b>SHIP DAY PRICES</b><br>Apples, a credit the handful.<br>Bread, two.<br>Honey, five, and worth it.<br>Cheese: ask at the tavern.<br><br>No plasma taken in trade. We have nowhere to put it."));
  land.put(66, 60, o("/obj/structure/chair/stool", {}));
  land.put(68, 60, BASKET, at(`${GROWN}/cabbage`, 0, 5));
  // Shade trees
  for (const [x, y, name] of [[54, 75, "chestnut"], [47, 69, "alder"], [93, 69, "ash tree"], [76, 61, "plum tree"], [84, 78, "elder"]] as [number, number, string][]) land.put(x, y, named("/obj/structure/flora/tree/jungle/small", name));
  // Lamps down the street and along the roads
  for (const [x, y] of [[67, 52], [72, 57], [48, 73], [54, 68], [87, 75], [86, 70], [73, 88], [68, 92]]) if (land.kept(x, y) < 2 && !g.objsAt(x, y).length) land.put(x, y, LAMP);
  // Flower beds under the windows
  const beds: [number, number, number][] = [[53, 81, 4], [63, 81, 4], [74, 82, 2], [81, 82, 2], [52, 68, 2], [80, 60, 4], [87, 60, 4], [59, 57, 3]];
  for (const [x0, y, n] of beds) {
    for (let x = x0; x < x0 + n; x++) {
      if (!isOpenGround(g.getTurf(x, y)!) || g.objsAt(x, y).length) continue;
      g.add(x, y, pick(["/obj/structure/flora/ausbushes/ppflowers", "/obj/structure/flora/ausbushes/ywflowers", "/obj/structure/flora/ausbushes/brflowers", "/obj/structure/flora/ausbushes/lavendergrass", "/obj/structure/flora/ausbushes/sunnybush"]));
      land.keep(x, y);
    }
  }
  // A rail along the street where the field begins, and the hedge that keeps the west road out of the hall's lawn
  land.fence([[62, 48], [66, 48]], {});
  land.fence([[73, 48], [78, 48]], {});
  land.fence([[49, 73], [59, 73]], { hedge: true, gates: [[55, 73]], skip: (x, y) => !isOpenGround(g.getTurf(x, y)!) || g.objsAt(x, y).some((a) => !a.type.startsWith("/obj/structure/flora/ausbushes")) });
  land.fence([[82, 75], [84, 75]], { hedge: true, skip: (x, y) => !isOpenGround(g.getTurf(x, y)!) });
  // Somebody's barrow, somebody's bench
  land.put(76, 66, BENCH);
  land.put(63, 68, BENCH);
  land.put(88, 74, CART, at(`${GROWN}/wheat`, 0, 6));
  land.put(56, 78, named(TROUGH, "horse trough", "There has never been a horse on Verdance. The first mayor built it anyway, for when."));
}
const isOpenGround = (t: string) => t === GRASS || t === MEADOW;


// ---- the green ----
function green(land: Land) {
  const { g } = land;
  // The oak the colony was planted round: it was here first
  land.put(65, 73, named("/obj/structure/flora/tree/jungle", "the Tillerman oak", "It was the only tree on the hill when the first ship came down, and the first mayor would not have it cut. Everything else was built round it."));
  land.put(71, 72, named(WELL, "village well", "Stone to the waist, a windlass, and a long way down to cold water. The first thing the colony built, before a roof."));
  land.put(71, 71, "/obj/item/reagent_containers/glass/bucket/wooden");
  land.put(70, 68, SUNDIAL);
  // The colony's claim, where every ship that lands can see it
  land.put(70, 75, "/obj/structure/claim_flag/nanotrasen");
  for (const [x, y] of [[69, 75], [71, 75], [70, 76], [69, 76], [71, 76]]) g.add(x, y, pick(["/obj/structure/flora/ausbushes/ppflowers", "/obj/structure/flora/ausbushes/ywflowers", "/obj/structure/flora/ausbushes/brflowers"]));
  // The fire pit and its seats
  land.put(75, 71, "/obj/structure/bonfire");
  for (const [x, y] of [[74, 73], [76, 73], [77, 71], [75, 69]]) land.put(x, y, BENCH);
  land.put(76, 70, at("/obj/item/grown/log", -6, 4), at("/obj/item/grown/log", 5, -3));
  for (const [x, y] of [[66, 70], [67, 76], [72, 69]]) land.put(x, y, BENCH);
  land.put(67, 70, named("/mob/living/simple_animal/pet/dog/corgi", "Biscuit", "The colony's dog. Nobody owns him and everybody feeds him."), o("/obj/structure/bed/dogbed", { name: "Biscuit's bed" }));
  // Lamps where the roads come in, and the post that says where they go
  for (const [x, y] of [[67, 64], [72, 64], [60, 73], [60, 68], [80, 75], [80, 70], [68, 80], [73, 80]]) land.put(x, y, LAMP);
  land.put(72, 62, named(FINGERPOST, "fingerpost", "Four boards on a post. SOUTH: THE FIELD (SHIPS). WEST: MILL, BRIDGE, THE OLD WOODS. EAST: FARM. NORTH: THE PASS, and under that, in different paint, BEARS."));
}

// ---- the mayor's hall ----
function hall(land: Land) {
  const d = building(land, 51, 82, "the mayor's hall", [
    "####=###==###=###",
    "#,,,,#:____:#,,,#",
    "=,,,,#______#,,,=",
    "#,,,,d_rrrr_d,,,#",
    "##d###_rrrr_##d##",
    "#____#_rrrr_#:::#",
    "=____d_rrrr_d:::#",
    "#____#______#:::#",
    "######______#####",
    "     #==DD==#    ",
    "     ppppppp     ",
  ], "hall door");
  d.lay({
    // The mayor's room
    B: spawner("/obj/effect/mob_spawn/human/colonist/mayor", GROUP),
    n: [TABLE, at("/obj/item/candle", -6, 6), at("/obj/item/storage/fancy/candle_box", 4, 0), at("/obj/item/megaphone", 0, -6)],
    w: [named("/obj/structure/closet/cabinet", "mayor's wardrobe"), "/obj/item/clothing/under/homespun", "/obj/item/clothing/under/dress/homespun", "/obj/item/clothing/shoes/workboots", "/obj/item/clothing/suit/hooded/wintercoat/hydro"],
    m: "/obj/structure/dresser",
    q: ["/obj/structure/bed", "/obj/item/bedsheet/green"],
    // The hall
    H: "/obj/structure/fireplace",
    C: chair(EAST),
    c: chair(WEST),
    h: chair(SOUTH),
    T: TABLE,
    1: [TABLE, at(`${FOOD}/store/bread/plain`, 0, 4), at("/obj/item/kitchen/knife", 8, -4)],
    2: [TABLE, at("/obj/item/candle", 0, 8), at(`${DRINK}/bottle/wine`, -7, 0), at(`${DRINK}/drinkingglass`, 6, -2)],
    3: [TABLE, at(`${FOOD}/cheesewedge`, -5, 2), at(`${GROWN}/apple`, 6, 5), at(`${GROWN}/apple`, 3, -4)],
    4: [TABLE, at("/obj/item/storage/bag/tray", 0, 0), at(`${FOOD}/pie/applepie`, 0, 3)],
    5: [TABLE, at(`${DRINK}/drinkingglass`, -6, 4), at(`${DRINK}/drinkingglass`, 6, -3)],
    6: [TABLE, at("/obj/item/candle", 0, 6), at("/obj/item/toy/cards/deck", 2, -5)],
    L: "/obj/item/twohanded/required/kirbyplants/random",
    b: WOODPILE,
    // The office
    t: [TABLE, at("/obj/item/pen", 8, -2), named("/obj/item/stamp", "colony mayor's rubber stamp"), paper("colony charter", "<center><b>NANOTRASEN AGRICULTURAL COLONY VERDANCE-1</b><br><i>\"Tillerman's Rest\"</i></center><br>Chartered to feed Space Station 13 and to hold this world for the company.<br><br><b>The mayor</b> speaks for the colony, keeps its stamp and its strongbox, and answers to Central Command when Central Command remembers we exist.<br><b>The colonists</b> work the fields, keep the stock and raise what the colony needs.<br><br>The reactor under the hall is sealed and will outlast all of us: do not dig under the hall.<br><br>Produce goes out by whatever ship lands. Get a receipt.")],
    u: [TABLE, at("/obj/item/radio", -6, 4), paper("the ledger", "<b>Owed to the colony</b><br>Station cargo: 3 crates wheat, 1 crate honey. Unpaid since the spring.<br>The trader: says he'll pay in plasma next time. He said that last time.<br><br><b>Owed by the colony</b><br>Nothing. Keep it that way.<br><br><b>Notes</b><br>Bears in the cave again. Nobody goes for ore alone.<br>The stones in the woods: the old survey says they were there before us. So who cut them?<br>Something big landed on the white world last winter. Not ours.")],
    s: chair(NORTH, "/obj/structure/chair/comfy/brown"),
    k: "/obj/structure/bookcase/random/reference",
    f: "/obj/structure/filingcabinet",
    // The strongroom and the colony's stores
    K: [named("/obj/structure/closet/secure_closet/personal", "colony strongbox"), "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c500", "/obj/item/gps", "/obj/item/twohanded/binoculars", "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/gun/ballistic/shotgun/doublebarrel", "/obj/item/storage/box/beanbag"],
    M: [named(CRATE, "medicine chest"), "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/fire", "/obj/item/storage/firstaid/toxin", "/obj/item/reagent_containers/glass/bottle/epinephrine", "/obj/item/stack/medical/gauze"],
    R: ["/obj/structure/rack", "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare"],
    E: [named(CRATE, "seed corn"), ...many("/obj/item/seeds/wheat", 4), ...many("/obj/item/seeds/potato", 2), ...many("/obj/item/seeds/apple", 2)],
    // The parlour
    a: chair(EAST, "/obj/structure/chair/comfy/brown"),
    A: chair(WEST, "/obj/structure/chair/comfy/brown"),
    o: [TABLE, at("/obj/item/book/manual/hydroponics_pod_people", 0, 3), at("/obj/item/clothing/glasses/regular", 2, -6)],
    x: "/obj/structure/bookcase/random/fiction",
    y: "/obj/structure/bookcase/random/nonfiction",
    P: "/obj/structure/piano",
    // The porch
    j: BENCH,
    l: "/obj/item/twohanded/required/kirbyplants/random",
  }, [
    "                 ",
    " Bn.w ..hH.. ktk ",
    " q... .C12c. .s. ",
    " m...  C34c  f.u ",
    "                 ",
    " xy.P  C56c  KME ",
    " a.A.  ....  ... ",
    " .o.. L....L R.. ",
    "      b.....     ",
    "                 ",
    "     j.....l     ",
  ], "the hall's furniture");
  d.hang({
    i: light(),
    s: mount("/obj/structure/sign/nanotrasen", "sign", { name: "colony seal", desc: "The company's mark in enamel, shipped out with the charter. Somebody has hung a horseshoe over it." }),
    n: mount("/obj/structure/noticeboard", "sign"),
  }, [
    "                 ",
    " i..i s....i i.. ",
    "                 ",
    "                 ",
    "                 ",
    " i... .....  i.. ",
    "                 ",
    "            .    ",
    "      n....i     ",
    "                 ",
    "                 ",
  ]);
  // The path from its door to the green
  land.road([[59, 81], [62, 79], [64, 78]], COBBLE, { width: 2, alt: "cobble2" });
  land.put(56, 80, LAMP);
  land.put(64, 81, LAMP);
  // The mayor's kitchen garden behind, hedged
  land.fence([[50, 94], [68, 94], [68, 93]], { hedge: true });
  for (let x = 52; x <= 66; x++) {
    if (x % 5 === 0) continue;
    land.g.setTurf(x, 93, FIELD);
    land.g.clearObjs(x, 93);
    land.keep(x, 93);
    if (x % 2) land.g.add(x, 93, pick(["/obj/structure/flora/ausbushes/ppflowers", "/obj/structure/flora/ausbushes/ywflowers", "/obj/structure/flora/ausbushes/brflowers", "/obj/structure/flora/ausbushes/lavendergrass"]));
  }
}

// ---- the chapel and its yard ----
function chapel(land: Land) {
  const d = building(land, 74, 83, "the chapel", [
    "###===###",
    "#:::::::#",
    "#:rrrrr:#",
    "=:::r:::=",
    "#:::r:::#",
    "=:::r:::=",
    "#:::r:::#",
    "=:::r:::=",
    "#:::r:::#",
    "#:::r:::#",
    "####D####",
    "   ppp   ",
  ], "chapel door");
  d.lay({
    A: [named("/obj/structure/table/wood/fancy", "altar", "A table of the hill's own oak, under a cloth somebody embroidered through a whole winter."), at("/obj/item/storage/book/bible", 0, 2), at("/obj/item/candle", -10, 6), at("/obj/item/candle", 10, 6)],
    L: "/obj/structure/chair/pew/left",
    R: "/obj/structure/chair/pew/right",
    o: named("/obj/structure/closet/crate/coffin", "empty coffin", "Made ahead of need by the woodcutters, which is either prudence or a bad joke."),
    f: "/obj/item/twohanded/required/kirbyplants/random",
    b: [TABLE, at("/obj/item/storage/fancy/candle_box", -4, 2), at("/obj/item/lighter", 6, -2), paper("burial book", "<b>Buried from this chapel</b><br><br>Hanne Brandt, of the fever, in the sixth year.<br>Josep Marek, who went under the ice of the mill pond, in the ninth.<br>The pilot who would not give a name, of age.<br>An infant of the colony, nine days.<br><br><i>Oduya, Reyes and the one from the lander lie where the first colonists put them, in the meadow. We did not think it ours to move them.</i>")],
    c: "/obj/item/candle",
    v: "/obj/item/instrument/violin",
  }, [
    "         ",
    " f.cAc.f ",
    " .     . ",
    " LR . LR ",
    "         ",
    " LR . LR ",
    "         ",
    " LR . LR ",
    "         ",
    " bv.   o ",
    "         ",
    "         ",
  ], "the chapel's furniture");
  d.hang({ i: bulb() }, [
    "         ",
    " i.....i ",
    "         ",
    "         ",
    " i     i ",
    "         ",
    "         ",
    "         ",
    " i     i ",
    "         ",
    "         ",
    "         ",
  ]);
  land.road([[78, 82], [77, 80], [76, 78]], COBBLE, { alt: "cobble2" });
  // The churchyard, east of the chapel
  const { g } = land;
  land.clear(85, 84, 10, 10, GRASS, 0);
  land.fence([[84, 83], [95, 83], [95, 94], [84, 94], [84, 83]], { gates: [[84, 88]] });
  land.road([[83, 88], [86, 88], [93, 88]], PATH, { alt: "path2" });
  const stones: [number, number, string, string][] = [
    [87, 91, HEADSTONE, "HANNE BRANDT. THE FEVER, YEAR SIX. SHE NURSED THE REST OF US THROUGH IT."],
    [90, 91, HEADSTONE, "JOSEP MAREK. THE MILL POND, YEAR NINE. THE ICE WAS NOT AS THICK AS HE SAID."],
    [93, 91, CROSS, "THE PILOT. HE STAYED."],
    [87, 86, CROSS, "INFANT OF THE COLONY. NINE DAYS."],
  ];
  for (const [x, y, type, who] of stones) {
    land.put(x, y, o(type, { desc: `Cut on it: ${who}` }));
    g.add(x, y - 1, pick(["/obj/structure/flora/ausbushes/ppflowers", "/obj/structure/flora/ausbushes/brflowers"]));
  }
  land.put(91, 86, named("/obj/structure/flora/tree/jungle/small", "yew", "Planted the day the churchyard was fenced. It is taking its time."));
  land.put(93, 86, BENCH);
  land.put(90, 85, "/obj/item/shovel/spade");
}

// ---- the tavern ----
function tavern(land: Land) {
  const d = building(land, 49, 58, "the Last Furrow", [
    "   pppppppp ",
    "##=####=D=##",
    "#::::#_____#",
    "#::::d_rrr_=",
    "=::::#_rrr_#",
    "#::::#_____D",
    "###d##_____#",
    "#~~~~#_rrr_=",
    "D~~~~d_rrr_#",
    "#~~~~#_____#",
    "######==####",
  ], "tavern door");
  d.lay({
    // The kitchen
    m: "/obj/machinery/microwave",
    f: "/obj/machinery/deepfryer",
    p: "/obj/machinery/processor",
    s: [TABLE, at("/obj/item/kitchen/rollingpin", -4, 4), at("/obj/item/kitchen/knife", 6, -2), at("/obj/item/reagent_containers/food/condiment/flour", 0, 8)],
    e: [TABLE, at(`${FOOD}/egg`, -6, 3), at(`${FOOD}/egg`, 2, 6), at(`${GROWN}/potato`, 6, -4), at(`${GROWN}/carrot`, -4, -5)],
    z: [TABLE, at("/obj/item/reagent_containers/food/condiment/saltshaker", -6, 6), at("/obj/item/reagent_containers/food/condiment/peppermill", 2, 6), at("/obj/item/reagent_containers/glass/bowl", 2, -4)],
    F: [named("/obj/structure/closet/crate/freezer", "cold box"), ...many(`${FOOD}/meat/slab`, 3), ...many(`${FOOD}/carpmeat`, 2), "/obj/item/reagent_containers/food/condiment/milk", "/obj/item/reagent_containers/food/condiment/milk"],
    k: "/obj/structure/kitchenspike",
    S: "/obj/structure/reagent_dispensers/watertank",
    // The brewhouse
    b: "/obj/structure/fermenting_barrel",
    B: "/obj/machinery/brewing_barrel",
    g: "/obj/structure/reagent_dispensers/beerkeg",
    h: [named(CRATE, "hop sack"), ...many(`${GROWN}/wheat`, 4), ...many("/obj/item/reagent_containers/food/condiment/sugar", 2)],
    // The taproom
    T: TABLE,
    1: [TABLE, at(`${DRINK}/drinkingglass`, -6, 4), at(`${DRINK}/drinkingglass`, 5, -2)],
    2: [TABLE, at(`${DRINK}/bottle/ale`, 0, 6), at("/obj/item/toy/cards/deck", 0, -4)],
    3: [TABLE, at(`${FOOD}/store/cheesewheel`, 0, 2), at("/obj/item/kitchen/knife", 9, 0)],
    4: [TABLE, at(`${DRINK}/beer`, -6, 4), at(`${DRINK}/beer`, 0, 6), at(`${DRINK}/beer`, 6, 3), at("/obj/item/dice/d6", 4, -6), at("/obj/item/dice/d6", -3, -5)],
    5: [TABLE, at(`${FOOD}/soup/stew`, 0, 2), at("/obj/item/kitchen/fork", 8, 0)],
    6: [TABLE, at("/obj/item/candle", 0, 6), at("/obj/item/coin/silver", -4, -4), at("/obj/item/coin/iron", 4, -2)],
    t: "/obj/structure/chair/stool/bar",
    N: chair(SOUTH),
    U: chair(NORTH),
    C: chair(EAST),
    c: chair(WEST),
    H: "/obj/structure/fireplace",
    G: [at("/obj/item/instrument/guitar", 0, 0)],
    j: BENCH,
    l: LAMP,
    w: WOODPILE,
  }, [
    "   j..l..j  ",
    "            ",
    " msf. 1t... ",
    " e... 2t.C5 ",
    " z..F 3t.C6 ",
    " k..S ..... ",
    "            ",
    " bbBg .N.N. ",
    " ....  4T.G ",
    " hbbg .U.UH ",
    "            ",
  ], "the tavern's furniture");
  d.hang({
    i: bulb(),
    s: mount(TAVERN_BOARD, "sign", { name: "The Last Furrow", desc: "A board on the wall by the door: a plough, a sunset, and a tankard somebody added later in different paint." }, SOUTH),
  }, [
    "          s ",
    "            ",
    " i... i...i ",
    "            ",
    "            ",
    "            ",
    "            ",
    " i... ..... ",
    "            ",
    " .... i...i ",
    "            ",
  ]);
  // The yard behind: hens, the kitchen garden, the washing
  const { g } = land;
  land.clear(42, 58, 6, 9, GRASS, 0);
  land.fence([[41, 57], [48, 57], [48, 58]], {});
  land.fence([[41, 57], [41, 67], [48, 67]], { gates: [[45, 67]] });
  for (let y = 59; y <= 61; y++) {
    for (let x = 42; x <= 44; x++) {
      g.setTurf(x, y, FIELD);
      g.add(x, y, SOIL);
    }
  }
  land.put(46, 59, named("/obj/structure/reagent_dispensers/watertank", "rain butt"));
  land.put(46, 61, BASKET, at(`${GROWN}/cabbage`, 0, 4), at(`${GROWN}/carrot`, 4, 0));
  land.put(42, 65, named(CRATE, "hen coop", "A box on legs with a ramp. The hens go in at dusk on their own, which is more than can be said for the colonists."), `${FOOD}/egg`, `${FOOD}/egg`);
  for (const [x, y] of [[43, 64], [45, 63], [46, 65]]) g.add(x, y, "/mob/living/simple_animal/chicken");
  g.add(44, 65, "/mob/living/simple_animal/chick");
  land.put(47, 63, WOODPILE);
  land.put(47, 62, at("/obj/item/hatchet", 0, 0), "/obj/structure/flora/stump");
  land.road([[47, 56], [47, 52], [50, 49]], PATH, { wobble: 1, alt: "path2" });
}

// ---- the bunkhouse ----
function bunkhouse(land: Land) {
  const d = building(land, 80, 61, "the bunkhouse", [
    "    ppp     ",
    "####=D=#####",
    "#,,,,_,,,#:#",
    "=,,,,_,,,d:#",
    "#,,,,_,,,###",
    "#,,,,_,,,,,=",
    "=,,rrrrr,,,#",
    "#,,rrrrr,,,#",
    "#,,,,,,,,,,#",
    "###==##==###",
  ], "bunkhouse door");
  const footlocker = (who: string, ...things: string[]) => [named("/obj/structure/closet/crate/wooden", `${who} footlocker`), ...things];
  d.lay({
    S: spawner("/obj/effect/mob_spawn/human/colonist", GROUP),
    1: footlocker("first", "/obj/item/clothing/head/rice_hat", "/obj/item/storage/fancy/cigarettes", "/obj/item/lighter", "/obj/item/book/manual/hydroponics_pod_people"),
    2: footlocker("second", "/obj/item/instrument/harmonica", "/obj/item/toy/cards/deck", "/obj/item/reagent_containers/food/drinks/flask"),
    3: footlocker("third", "/obj/item/camera", "/obj/item/storage/photo_album", "/obj/item/clothing/neck/scarf/green"),
    w: [named("/obj/structure/closet/wardrobe/mixed", "work clothes"), "/obj/item/clothing/under/homespun", "/obj/item/clothing/under/homespun", "/obj/item/clothing/under/dress/homespun", "/obj/item/clothing/under/dress/homespun", "/obj/item/clothing/suit/apron/overalls", "/obj/item/clothing/suit/apron/overalls", "/obj/item/clothing/suit/apron/overalls", "/obj/item/clothing/head/hardhat", "/obj/item/clothing/head/hardhat", "/obj/item/clothing/shoes/workboots", "/obj/item/clothing/shoes/workboots", "/obj/item/clothing/gloves/botanic_leather", "/obj/item/clothing/gloves/botanic_leather", "/obj/item/clothing/suit/hooded/wintercoat/hydro"],
    h: "/obj/machinery/space_heater",
    T: TABLE,
    4: [TABLE, at(`${DRINK}/mug/tea`, -6, 4), at("/obj/item/toy/cards/deck", 4, -2)],
    5: [TABLE, at(`${FOOD}/store/bread/plain`, 0, 4), at(`${FOOD}/cheesewedge`, 6, -4)],
    6: [TABLE, at("/obj/item/candle", 0, 6), at("/obj/item/paper_bin", -4, -2), at("/obj/item/pen", 6, -4)],
    N: chair(SOUTH),
    U: chair(NORTH),
    C: chair(EAST),
    c: chair(WEST),
    k: "/obj/structure/bookcase/random/fiction",
    b: [named("/obj/structure/rack", "boot rack"), "/obj/item/clothing/shoes/galoshes", "/obj/item/clothing/shoes/workboots"],
    t: "/obj/structure/toilet",
    s: ["/obj/machinery/shower", "/obj/item/soap"],
    a: chair(WEST, "/obj/structure/chair/comfy/brown"),
    g: "/obj/item/instrument/guitar",
    f: "/obj/item/twohanded/required/kirbyplants/random",
    j: BENCH,
    v: "/obj/structure/reagent_dispensers/water_cooler",
  }, [
    "    j.f     ",
    "            ",
    " S1.. .kw s ",
    " ...  ..b t ",
    " S2..       ",
    " ...  .. hga",
    " S3.N5N. .. ",
    " ...C46c ..f",
    " v...U.. .. ",
    "            ",
  ], "the bunkhouse's furniture");
  d.hang({ i: bulb(), m: mount("/obj/structure/mirror", "mirror") }, [
    "            ",
    "            ",
    " i..i ..i i ",
    "            ",
    "            ",
    "            ",
    " i         i",
    "            ",
    " ..i.. .i.. ",
    "            ",
  ]);
  // A line of washing, and the path round to the workshop
  land.put(93, 66, named("/obj/structure/rack", "drying rack"), "/obj/item/bedsheet", "/obj/item/clothing/under/homespun");
  land.put(93, 64, "/obj/structure/reagent_dispensers/watertank", "/obj/item/reagent_containers/glass/bucket/wooden");
  land.road([[86, 60], [86, 59], [88, 58]], PATH, { alt: "path2" });
}

// ---- the storehouse ----
function storehouse(land: Land) {
  const d = building(land, 58, 49, "the storehouse", [
    "##########",
    "#::::::::#",
    "#::::::::=",
    "#::::::::D",
    "#::::::::=",
    "#::::::::#",
    "####DD####",
    "   cccc   ",
  ], "storehouse door");
  const sack = (name: string, what: string, n: number) => [named(CRATE, name), ...many(what, n)];
  d.lay({
    w: sack("wheat, for the station", `${GROWN}/wheat`, 8),
    W: sack("wheat, for the station", `${GROWN}/wheat`, 8),
    h: [named(CRATE, "honey, for the station"), ...many("/obj/item/reagent_containers/honeycomb", 6)],
    p: sack("potatoes", `${GROWN}/potato`, 8),
    a: sack("apples", `${GROWN}/apple`, 8),
    c: sack("cabbages", `${GROWN}/cabbage`, 6),
    f: [named("/obj/structure/closet/crate", "flour"), ...many("/obj/item/reagent_containers/food/condiment/flour", 5)],
    m: [named("/obj/structure/closet/crate/freezer", "salt meat"), ...many(`${FOOD}/meat/slab`, 5)],
    b: "/obj/structure/fermenting_barrel",
    k: "/obj/structure/reagent_dispensers/beerkeg",
    r: ["/obj/structure/rack", "/obj/item/storage/bag/plants", "/obj/item/storage/bag/plants", "/obj/item/stack/packageWrap", "/obj/item/hand_labeler"],
    R: ["/obj/structure/rack", o("/obj/item/stack/sheet/cloth", { amount: 10 }), o("/obj/item/stack/sheet/leather", { amount: 5 }), o("/obj/item/stack/rods", { amount: 20 })],
    t: [TABLE, at("/obj/item/clipboard", -4, 2), at("/obj/item/pen", 6, 0), paper("tally", "<b>In store, for the next ship</b><br>Wheat, 2 crates. Honey, 1. Apples, 1, going soft.<br>Potatoes and cabbage are ours. So is the beer.<br><br>Whoever loads: <b>get a receipt</b>. The mayor will ask.")],
    s: "/obj/machinery/computer/cargo/request",
    C: CART,
    H: HAY,
  }, [
    "          ",
    " wWh..RrH ",
    " w.....   ",
    " p......  ",
    " a.....t  ",
    " cfm.bbkH ",
    "          ",
    "  C       ",
  ], "the storehouse's stores");
  d.hang({ i: bulb() }, [
    "          ",
    " i......i ",
    "          ",
    "          ",
    "          ",
    "          ",
    "          ",
    "          ",
  ]);
  land.road([[68, 53], [68, 53]], COBBLE);
  land.put(67, 57, WOODPILE);
}

// ---- the workshop and the smithy yard ----
function workshop(land: Land) {
  const d = building(land, 73, 50, "the workshop", [
    "#####==######ggggggg",
    "#::::::::::#:vvvvvvv",
    "=::::::::::D:vvvvvvv",
    "#::::::::::#:vvvvvvv",
    "D::::::::::=:vvvvvvv",
    "#::::::::::#:vvvvvvv",
    "#::::::::::#:vvvvvvv",
    "#::::::::::#:vvvvvvv",
    "###==##==###ggggggg ",
  ], "workshop door");
  d.lay({
    A: "/obj/machinery/autolathe",
    X: "/obj/machinery/seed_extractor",
    G: "/obj/machinery/biogenerator",
    P: "/obj/machinery/power/port_gen/pacman",
    1: [TABLE, at("/obj/item/storage/toolbox/mechanical", 0, 4), at("/obj/item/wrench", 6, -4)],
    2: [TABLE, at("/obj/item/weldingtool", -6, 2), at("/obj/item/clothing/head/welding", 6, 4)],
    3: [TABLE, at("/obj/item/hatchet", -4, 2), at("/obj/item/stack/sheet/mineral/wood", 4, -2, { amount: 10 })],
    4: [TABLE, at("/obj/item/storage/toolbox/electrical", 0, 3), at("/obj/item/multitool", 8, -5), at("/obj/item/stack/cable_coil", -8, -5)],
    r: ["/obj/structure/rack", "/obj/item/construction/rcd/loaded", "/obj/item/rcd_ammo", "/obj/item/rcd_ammo"],
    R: ["/obj/structure/rack", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/sheet/mineral/wood/fifty"],
    m: ["/obj/structure/rack", "/obj/item/pickaxe", "/obj/item/pickaxe", "/obj/item/shovel", "/obj/item/storage/bag/ore", "/obj/item/flashlight/lantern", "/obj/item/t_scanner/adv_mining_scanner/lesser"],
    f: ["/obj/structure/rack", "/obj/item/hatchet", "/obj/item/scythe", "/obj/item/cultivator", "/obj/item/cultivator", "/obj/item/shovel/spade", "/obj/item/shovel/spade", "/obj/item/reagent_containers/glass/bucket", "/obj/item/reagent_containers/glass/bucket"],
    s: [named(CRATE, "seed box"), ...many("/obj/item/seeds/wheat", 3), ...many("/obj/item/seeds/potato", 2), ...many("/obj/item/seeds/carrot", 2), ...many("/obj/item/seeds/cabbage", 2), ...many("/obj/item/seeds/tomato", 2), "/obj/item/seeds/apple", "/obj/item/seeds/corn", "/obj/item/seeds/pumpkin", "/obj/item/seeds/tower"],
    n: [named(CRATE, "plant food"), ...many("/obj/item/reagent_containers/glass/bottle/nutrient/ez", 4), ...many("/obj/item/reagent_containers/glass/bottle/nutrient/rh", 2), "/obj/item/reagent_containers/spray/plantbgone", "/obj/item/plant_analyzer"],
    l: "/obj/structure/loom",
    c: [named("/obj/structure/closet/crate", "spares"), "/obj/item/stock_parts/cell/high", "/obj/item/stock_parts/cell/high", "/obj/item/stack/cable_coil", "/obj/item/light/bulb", "/obj/item/light/bulb", "/obj/item/light/tube"],
    t: "/obj/structure/chair/stool",
    F: "/obj/structure/reagent_dispensers/fueltank",
    // The smithy yard
    a: "/obj/machinery/anvil",
    S: "/obj/machinery/smelter",
    h: [TABLE, at("/obj/item/smith_hammer", 0, 2), at("/obj/item/stack/sheet/metal", 6, -4, { amount: 5 })],
    T: TROUGH,
    w: WOODPILE,
    o: [named(CRATE, "ore box"), o("/obj/item/stack/ore/iron", { amount: 12 }), o("/obj/item/stack/ore/silver", { amount: 3 }), o("/obj/item/stack/ore/glass", { amount: 8 })],
    C: CART,
    b: "/obj/structure/bonfire",
  }, [
    "                    ",
    " AXG..rRm..  w.S..o ",
    " ..........  ...b.. ",
    " 1t......f.  .a.... ",
    " .........s  ..h..T ",
    " 2t......n.  ...... ",
    " ....34....  C....w ",
    " lc..tt..PF  ...... ",
    "                    ",
  ], "the workshop's benches");
  d.hang({ i: light() }, [
    "                    ",
    " i...i...i.         ",
    "                    ",
    "                    ",
    "                    ",
    "                    ",
    "                    ",
    " ...i...i..         ",
    "                    ",
  ]);
  land.fence([[85, 58], [92, 58], [93, 58], [93, 50], [85, 50]], { gates: [[93, 54], [89, 50]] });
  land.road([[71, 54], [72, 54]], COBBLE);
  land.road([[94, 54], [96, 56]], PATH, { alt: "path2" });
}

// ---- the mill ----
function mill(land: Land) {
  const d = building(land, 42, 73, "the mill", [
    "###=###",
    "#:::::#",
    "#:::::=",
    "#:::::#",
    "#:::::#",
    "#:::::#",
    "###D###",
    "  ccc  ",
  ], "mill door");
  d.lay({
    M: named("/obj/machinery/processor", "millstones", "Two stones off the ridge, cut by hand, turned by the wheel outside through a shaft and a wooden gear with three teeth missing."),
    g: named("/obj/machinery/reagentgrinder", "quern", "For what the big stones would only bruise."),
    w: [named(CRATE, "grain bin"), ...many(`${GROWN}/wheat`, 10)],
    f: [named(CRATE, "flour bin"), ...many("/obj/item/reagent_containers/food/condiment/flour", 6)],
    s: [at("/obj/item/reagent_containers/food/condiment/flour", -6, 3), at("/obj/item/reagent_containers/food/condiment/flour", 5, -2)],
    t: [TABLE, at("/obj/item/reagent_containers/glass/bowl", -4, 4), at("/obj/item/kitchen/rollingpin", 4, -4), paper("miller's slate", "Wheel greased. Race cleared of weed <i>again</i>.<br>Third tooth gone off the pit wheel. Ask the workshop for oak, not pine, this time.<br><br>The pond was low this morning and nobody had opened the sluice. Something is drinking a lot of water upstream, or the bears have taken up swimming.")],
    b: ["/obj/item/reagent_containers/glass/bucket/wooden"],
    c: named("/mob/living/simple_animal/pet/cat", "Groats", "The mill cat. Fat on mice, and on the flour the mice were fat on."),
    k: "/obj/structure/closet/crate",
  }, [
    "       ",
    " M.g.w ",
    " ....w ",
    " b...  ",
    " s..c  ",
    " f..tk ",
    "       ",
    "       ",
  ], "the mill's works");
  d.hang({ i: bulb() }, [
    "       ",
    " i...i ",
    "       ",
    "       ",
    "       ",
    "       ",
    "       ",
    "       ",
  ]);
  land.put(41, 76, WATERWHEEL);
  land.put(49, 74, CART, at("/obj/item/reagent_containers/food/condiment/flour", 0, 6));
  land.put(49, 78, WOODPILE);
  land.put(40, 80, BENCH);
  // A sluice board at the head of the race
  land.put(41, 79, named("/obj/structure/barricade/wooden", "sluice gate", "A board in a slot. Up for the mill, down for the pond."));
}

// ---- the weaver's cottage, over the bridge on the old woods' side ----
function cottage(land: Land) {
  const d = building(land, 18, 73, "the weaver's cottage", [
    "###==### ggggg",
    "#,,,,,,# ggggg",
    "=,rrr,,# ggggg",
    "#,rrr,,= ggggg",
    "#,,,,,,# ggggg",
    "#,,,,,,# ggggg",
    "##D#=###      ",
    " ppp          ",
  ], "cottage door");
  d.lay({
    l: "/obj/structure/loom",
    q: ["/obj/structure/bed", "/obj/item/bedsheet/patriot"],
    c: [named(CRATE, "wool and thread"), o("/obj/item/stack/sheet/cloth", { amount: 20 }), o("/obj/item/stack/sheet/cotton", { amount: 10 }), o("/obj/item/stack/sheet/durathread", { amount: 4 })],
    T: [TABLE, at("/obj/item/reagent_containers/glass/mortar", -5, 3), at("/obj/item/pestle", 6, 2), at(`${GROWN}/poppy`, 0, -5)],
    t: [TABLE, at("/obj/item/storage/firstaid/regular", 0, 2), at("/obj/item/stack/medical/gauze", 6, -5), at("/obj/item/reagent_containers/glass/bottle/epinephrine", -8, -4)],
    d: "/obj/structure/dresser",
    r: ["/obj/machinery/smartfridge/drying_rack"],
    a: chair(SOUTH, "/obj/structure/chair/comfy/brown"),
    H: "/obj/structure/fireplace",
    k: "/obj/structure/bookcase/random/nonfiction",
    j: BENCH,
    b: BASKET,
    // The physic garden
    s: { turf: FIELD, objs: [SOIL] },
    f: "/obj/structure/flora/ausbushes/ppflowers",
    y: "/obj/structure/flora/ausbushes/ywflowers",
    v: "/obj/structure/flora/ausbushes/lavendergrass",
    w: named("/obj/structure/reagent_dispensers/watertank", "rain butt"),
    x: SCARECROW,
  }, [
    "              ",
    " ql.H.k  fs.sv",
    " ....rc  ys.sy",
    " d..a..  .s.s.",
    " .....T  vs.sf",
    " ...b.t  w..x.",
    "              ",
    " j..          ",
  ], "the cottage's things");
  d.hang({ i: bulb() }, [
    "              ",
    " i....i       ",
    "              ",
    "              ",
    "              ",
    "              ",
    "              ",
    "              ",
  ]);
  land.fence([[26, 74], [26, 81], [32, 81], [32, 74], [26, 74]], { gates: [[29, 74]] });
  land.road([[20, 72], [20, 71]], PATH);
  land.road([[29, 73], [29, 72]], PATH);
  land.put(23, 72, LAMP);
}

// ---- the barn and the paddock ----
function barn(land: Land) {
  const { g } = land;
  const d = building(land, 86, 76, "the barn", [
    "###########",
    "#~~~~~~~~~#",
    "#~~~~~~~~~=",
    "#~~~~~~~~~D",
    "#~~~~~~~~~D",
    "#~~~~~~~~~=",
    "#~~~~~~~~~#",
    "####DD#####",
  ], "barn door");
  d.lay({
    H: HAY,
    h: [HAY, at("/obj/item/cultivator", 0, 0)],
    F: [named(CRATE, "feed bin"), "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/carrot", "/obj/item/reagent_containers/food/snacks/grown/carrot"],
    k: "/obj/structure/kitchenspike",
    T: TROUGH,
    b: ["/obj/item/reagent_containers/glass/bucket/wooden", "/obj/item/reagent_containers/glass/bucket/wooden"],
    c: "/mob/living/simple_animal/cow",
    C: CART,
    r: ["/obj/structure/rack", "/obj/item/scythe", "/obj/item/shovel", "/obj/item/hatchet", o("/obj/item/stack/rods", { amount: 10 })],
    s: [named("/obj/structure/rack", "saddle rack"), o("/obj/item/stack/sheet/leather", { amount: 4 }), "/obj/item/stack/cable_coil"],
    n: named(CRATE, "nest box"),
    e: "/obj/item/reagent_containers/food/snacks/egg",
    y: "/mob/living/simple_animal/chicken",
    m: [named("/obj/structure/closet/crate", "milk churns"), ...many("/obj/item/reagent_containers/food/condiment/milk", 4)],
    l: "/obj/item/flashlight/lantern",
  }, [
    "           ",
    " HHh..Fk.r ",
    " HH....... ",
    " ..c.....b ",
    " ......... ",
    " T...T..y. ",
    " m.C..nel. ",
    "           ",
  ], "the barn's stalls");
  d.hang({ i: bulb() }, [
    "           ",
    " i...i...i ",
    "           ",
    "           ",
    "           ",
    "           ",
    "           ",
    "           ",
  ]);
  // The paddock east of it
  land.clear(98, 76, 15, 9, (x, y) => (fbm(x, y, 3, land.seed + 77) > 0.63 ? PATH : GRASS), 0);
  land.fence([[97, 75], [113, 75], [113, 85], [97, 85], [97, 84]], { gates: [[105, 75], [108, 85]] });
  land.fence([[97, 75], [97, 78]], {});
  land.fence([[97, 81], [97, 84]], {});
  land.put(99, 83, TROUGH);
  land.put(100, 83, TROUGH);
  land.put(111, 77, HAY);
  land.put(111, 78, HAY);
  land.put(110, 77, HAY);
  land.put(104, 82, named("/obj/structure/flora/tree/jungle/small", "shade tree", "Left standing in the paddock so the cows have somewhere to be at noon."));
  for (const [x, y] of [[101, 79], [106, 78], [109, 82]]) g.add(x, y, "/mob/living/simple_animal/cow");
  g.add(103, 77, "/mob/living/simple_animal/hostile/retaliate/goat");
  for (const [x, y] of [[100, 77], [107, 81], [111, 80]]) g.add(x, y, "/mob/living/simple_animal/chicken");
  g.add(108, 80, "/mob/living/simple_animal/chick");
  land.road([[90, 75], [90, 74]], COBBLE, { width: 2 });
  land.put(93, 74, LAMP);
  land.put(96, 74, named(FINGERPOST, "fingerpost", "One board, pointing at the paddock: PLEASE SHUT THE GATE. It has been repainted more often than anything else in the colony."));
}

// ---- the fields ----
function fields(land: Land) {
  const { g, seed } = land;
  // The farm pond, dug where a spring comes up, and the head ditch that takes its water west along the fields' top
  for (let y = 63; y <= 71; y++) {
    for (let x = 116; x <= 124; x++) {
      const dd = ((x - 120) / 3.6) ** 2 + ((y - 67) / 3.2) ** 2;
      if (dd < 1.5) g.clearObjs(x, y);
      if (dd < 0.55) g.setTurf(x, y, WATER);
      else if (dd < 1) g.setTurf(x, y, SHALLOWS);
      if (dd < 1.5) land.keep(x, y, dd < 1 ? 2 : 1);
    }
  }
  land.put(121, 67, LILIES);
  land.put(119, 66, LILIES);
  for (const [x, y] of [[118, 70], [122, 64]]) g.add(x, y, "/obj/structure/flora/ausbushes/reedbush");
  g.add(120, 68, "/mob/living/simple_animal/hostile/retaliate/frog");
  const X0 = 97;
  const X1 = 115;
  const Y0 = 53;
  const Y1 = 68;
  for (let y = Y0 - 1; y <= Y1 + 1; y++) {
    for (let x = X0 - 1; x <= X1 + 1; x++) {
      g.clearObjs(x, y);
      g.setArea(x, y, OUT);
      land.keep(x, y, 2, 2);
      const edge = x < X0 || x > X1 || y < Y0 || y > Y1;
      g.setTurf(x, y, edge ? GRASS : FIELD);
    }
  }
  // Ditches: one along the top from the pond, and one down between each pair of beds
  for (let x = X0; x <= 117; x++) g.setTurf(x, Y1, DITCH);
  const strips: [number, string][] = [[98, "wheat"], [99, "wheat"], [102, "potato"], [103, "carrot"], [106, "cabbage"], [107, "tomato"], [110, "fallow"], [111, "fallow"], [114, "hay"], [115, "hay"]];
  for (const xd of [100, 104, 108, 112]) for (let y = Y0 + 1; y < Y1; y++) g.setTurf(xd, y, DITCH);
  for (const [x, crop] of strips) {
    for (let y = Y0 + 1; y < Y1 - 1; y++) {
      if (crop === "fallow") {
        if (fbm(x, y, 2, seed + 80) > 0.6) g.add(x, y, pick(["/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/ywflowers"]));
      } else if (crop === "hay") {
        g.setTurf(x, y, MEADOW, { iconState: "meadow2" });
        if ((y + x) % 4 === 0) g.add(x, y, HAY);
      } else if (y % 2 === 0) g.add(x, y, SOIL);
      else if (crop === "wheat") g.add(x, y, "/obj/structure/flora/ausbushes/fullgrass", { name: "stubble", desc: "What the scythe left." });
    }
  }
  // The headland path, the gate onto the road, and a hedge round three sides with a windbreak of trees to the east
  land.fence([[X0 - 2, Y1 + 2], [X0 - 2, Y0 - 2], [X1 + 2, Y0 - 2], [X1 + 2, Y1 - 1]], { hedge: true, gates: [[X0 - 2, 60], [106, Y0 - 2]] });
  land.fence([[X0 - 2, Y1 + 2], [X1 + 2, Y1 + 2]], { gates: [[101, Y1 + 2]], skip: (x) => x >= 116 });
  for (let y = Y0 - 1; y <= Y1 - 8; y += 3) land.put(X1 + 4 + (y % 2), y, "/obj/structure/flora/tree/jungle/small");
  land.put(105, 61, named(SCARECROW, "Old Reyes", "A survey jumpsuit stuffed with straw, on a cross of poles. The colonists named it for the first mayor, fondly, and the birds sit on it."));
  land.put(101, 53, named("/obj/structure/reagent_dispensers/watertank/high", "field tank", "For the dry weeks, when the ditch is mud."));
  land.put(109, 53, CART, at(`${GROWN}/potato`, -4, 6), at(`${GROWN}/potato`, 5, 4));
  land.put(113, 53, BASKET, at(`${GROWN}/tomato`, 0, 5));
  land.put(97, 53, at("/obj/item/cultivator", 0, 0), at("/obj/item/reagent_containers/glass/bucket/wooden", 8, -4));
  land.road([[101, 71], [101, 70]], PATH);
  land.road([[95, 60], [92, 58]], PATH, { alt: "path2" });
}

// ---- the orchard and the hives ----
function orchard(land: Land) {
  const { g } = land;
  land.clear(99, 88, 17, 11, GRASS, 0);
  land.fence([[98, 87], [116, 87], [116, 99], [98, 99], [98, 87]], { hedge: true, gates: [[102, 87]] });
  for (let y = 90; y <= 97; y += 3) {
    for (let x = 100; x <= 114; x += 3) {
      if (x === 109 && y === 90) continue;
      g.add(x, y, "/obj/structure/flora/tree/jungle/small", { name: "apple tree", desc: "Grown from pips that came out in somebody's pocket. The apples are small, hard and sharper than the ones on the box." });
      if ((x + y) % 2) g.add(x + 1, y - 1, `${GROWN}/apple`, { pixelX: rand(-8, 8), pixelY: rand(-8, 8) });
    }
  }
  // The hives along the south hedge, where the morning sun gets at them
  for (const x of [105, 107, 111, 113]) g.add(x, 88, "/obj/structure/beebox/premade/random");
  g.add(109, 88, CRATE, { name: "beekeeper's box" });
  for (const t of ["/obj/item/clothing/head/beekeeper_head", "/obj/item/clothing/suit/beekeeper_suit", "/obj/item/honey_frame", "/obj/item/honey_frame", "/obj/item/queen_bee/bought"]) g.add(109, 88, t);
  g.add(109, 90, BENCH);
  g.add(103, 92, BASKET);
  g.add(103, 92, `${GROWN}/apple`, { pixelY: 5 });
  g.add(112, 95, "/obj/structure/ladder/unbreakable", { name: "orchard ladder", desc: "Leant in the fork of a tree. It goes up to apples and nowhere else." });
  land.road([[102, 86], [102, 85]], PATH);
  land.road([[102, 86], [96, 86], [95, 84]], PATH, { alt: "path2" });
}

// ---- beside the landing field ----
function fieldShed(land: Land) {
  const x0 = PAD_X + PAD.dwidth + 3;
  const d = building(land, x0, PAD_Y + 26, "the field shed", [
    "ccccccc",
    "#####cc",
    "#:::#cc",
    "#:::Dcc",
    "#:::#cc",
    "##=##cc",
  ], "field shed");
  d.lay({
    F: "/obj/structure/reagent_dispensers/fueltank",
    r: ["/obj/structure/rack", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/radio", "/obj/item/clothing/suit/hazardvest", "/obj/item/wrench"],
    t: [TABLE, at("/obj/item/clipboard", 0, 2), at("/obj/item/pen", 7, -2), paper("field book", "<b>Ships in</b><br>The station's cargo tug: twice this year. Took wheat. Left a receipt, once.<br>The trader: when he likes.<br>A gold ship with a sun on it, low over the east woods, not landing. Told the mayor. The mayor said write it down, so: written down.<br><br><b>To whoever lands</b><br>Set her down on the cross. Keep off the stripes with your jets if you can. The mower takes all day.<br>Lifting off a world costs three times what leaving a dock does. The lander in the woods found that out for all of us.")],
    c: [named(CRATE, "outbound"), ...many(`${GROWN}/wheat`, 6)],
    C: [named(CRATE, "outbound"), ...many("/obj/item/reagent_containers/honeycomb", 4)],
    k: CART,
    m: named("/obj/item/scythe", "the mower", "A scythe with a blade as long as your arm, and a whetstone tied to the snath. It takes all day to do the field, and it is never the same person twice."),
    s: "/obj/structure/chair/stool",
  }, [
    "..cC...",
    "     k.",
    " Fr  ..",
    " ..  ..",
    " ts  .m",
    "       ",
  ], "the shed's things");
  d.hang({ i: bulb() }, [
    "       ",
    "       ",
    " i..   ",
    "       ",
    "       ",
    "       ",
  ]);
  land.road([[x0 + 6, PAD_Y + 32], [x0 + 4, PAD_Y + 38], [PAD_X + 1, PAD_Y + 38]], PATH, { alt: "path2" });
}

// ---- the lake ----
/** The jetty and its boat, the fisher's hut on the shore, nets drying */
function lakeside(land: Land) {
  const { g } = land;
  // The jetty runs west from the shore until it has four tiles of water under it
  let x = 44;
  while (x > 26 && !isWater(g.getTurf(x, 22)!)) x--;
  const shore = x;
  for (let i = 0; i < 5; i++) {
    g.clearObjs(shore - i, 22);
    g.setTurf(shore - i, 22, BOARDS, { name: "jetty", desc: "Planks on piles, grey with weather. They give a little." });
    land.keep(shore - i, 22);
  }
  land.put(shore - 3, 23, BOAT);
  land.put(shore - 4, 22, at("/obj/item/reagent_containers/glass/bucket/wooden", -6, 2), at(`${FOOD}/carpmeat`, 6, -2));
  land.put(shore - 5, 21, LILIES);
  const d = building(land, shore + 3, 24, "the fisher's hut", [
    "#####",
    "#___=",
    "#___#",
    "##D##",
    " ppp ",
  ], "hut door");
  d.lay({
    q: ["/obj/structure/bed", "/obj/item/bedsheet/blue"],
    t: [TABLE, at("/obj/item/kitchen/knife", -4, 2), at(`${FOOD}/carpmeat`, 4, -2), paper("fisher's tally", "Char in the lake, and something bigger that takes the char off the line.<br>Net torn twice. Not by fish.<br><br>The water comes down colder than it used to. Ask the mill if the pond is low too.")],
    r: [named("/obj/structure/rack", "net rack"), "/obj/item/restraints/legcuffs/bola", "/obj/item/stack/cable_coil", "/obj/item/twohanded/spear"],
    j: BENCH,
    b: BASKET,
  }, [
    "     ",
    " qtr ",
    " ... ",
    "     ",
    " j.b ",
  ], "the hut's things");
  land.put(shore + 2, 21, WOODPILE);
  // The island: a tree, a nest, and what somebody rowed out to hide
  for (let y = 19; y <= 24; y++) {
    for (let x = 17; x <= 22; x++) {
      const dd = Math.hypot(x - 19.5, (y - 21.5) * 1.2);
      if (dd < 1.6) g.setTurf(x, y, GRASS);
      else if (dd < 2.5 && isWater(g.getTurf(x, y)!)) g.setTurf(x, y, SHALLOWS);
      if (dd < 2.5) {
        g.clearObjs(x, y);
        land.keep(x, y);
      }
    }
  }
  g.add(19, 22, "/obj/structure/flora/tree/jungle/small", { name: "island willow", desc: "The only tree on the island, and the herons' by right." });
  g.add(20, 21, CRATE, { name: "buried box", desc: "Tarred canvas over a box, under a stone, on an island. Somebody did not want this in the strongbox." });
  for (const t of ["/obj/item/stack/spacecash/c200", "/obj/item/reagent_containers/food/drinks/bottle/rum", "/obj/item/coin/gold", "/obj/item/coin/gold"]) g.add(20, 21, t);
  g.add(20, 21, "/obj/item/paper", { name: "IOU", info: "I owe the colony strongbox two hundred credits, borrowed against the honey money, to be put back before the mayor counts it. <i>Unsigned.</i>" });
  g.add(19, 21, "/obj/structure/flora/ausbushes/reedbush");
  g.add(21, 20, LILIES);
  g.add(18, 23, LILIES);
  land.put(shore + 1, 24, "/obj/structure/bonfire");
  land.put(shore + 2, 23, named(FINGERPOST, "fingerpost", "A board on a post at the water's edge: BOAT IS THE COLONY'S. BAIL IT BEFORE YOU SWEAR AT IT."));
  land.road([[shore + 1, 22], [shore + 5, 22], [38, 24]], PATH, { alt: "path2" });
}
