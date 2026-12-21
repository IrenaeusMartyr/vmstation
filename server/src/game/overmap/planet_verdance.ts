// Verdance (a departure, docs/2026-12-20-space.md): a temperate world of woods and a stream, and on it Tillerman's
// Rest, a Nanotrasen farming colony of four with a mayor. The colony is a working one: a hall, a bunkhouse, a
// kitchen, a barn with stock in the paddock, fenced fields with a water tank and beehives, and a workshop with a
// lathe and everything a building needs. Out in the woods are the lander the first survey came down in and never
// left, a bear's cave, a woodcutter's camp, a pond, and a ring of stones nobody on the colony's rolls put there.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { PlanetGrid, fbm, valueNoise, type Legend } from "./planet_builder";
import { A, F, ROCK, ORE_ROCK, HEART, PAD, PAD_X, PAD_Y, cave, clearFor, edges, hills, landingPad, middle, named, o, paper, path, scatter, spawner, spotIn, sprinkle, zones, type Zone } from "./planet_parts";
import { rand, pick } from "../util";

const GROUP = "verdance_colony";
const grass = F("grass");
const dirt = F("dirt");
const water = "/turf/open/water/planetary";
const area = A("terran");
const house = `${area}/building`;
const ruin = `${area}/ruin`;
const isGround = (t: string) => t === grass || t === dirt;

export function buildVerdance(g: PlanetGrid, seed: number) {
  edges(g, seed, "/turf/closed/indestructible/rock", ROCK("terran"));
  hills(g, seed, ROCK("terran"), 0.74, isGround);
  // Dirt in the open, where the grass thins
  for (let y = 4; y <= g.h - 3; y++) for (let x = 4; x <= g.w - 3; x++) if (g.getTurf(x, y) === grass && fbm(x, y, 7, seed + 7) < 0.3) g.setTurf(x, y, dirt);
  // The stream, wandering down the west side of the colony from the north edge to the south
  let sx = rand(24, 38);
  const streamAt: number[] = [];
  for (let y = g.h - 3; y >= 4; y--) {
    sx += Math.round((valueNoise(0, y, 9, seed + 3) - 0.5) * 3);
    sx = Math.max(14, Math.min(40, sx));
    streamAt[y] = sx;
    const width = 2 + (valueNoise(5, y, 13, seed + 4) > 0.6 ? 1 : 0);
    for (let dx = -1; dx <= width; dx++) {
      const x = sx + dx;
      if (dx === -1 || dx === width) {
        if (isGround(g.getTurf(x, y) ?? "") || g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) g.setTurf(x, y, dirt);
      } else g.setTurf(x, y, water);
    }
  }
  // The woods: trees thick where the noise says forest, bushes and flowers everywhere, reeds by the water
  const forest = (x: number, y: number) => fbm(x, y, 18, seed + 11);
  scatter(g, isGround, (x, y) => (forest(x, y) > 0.55 ? 0.35 : 0.015), () => pick(["/obj/structure/flora/tree/jungle/small", "/obj/structure/flora/tree/pine", "/obj/structure/flora/tree/jungle/small"]));
  scatter(g, isGround, () => 0.08, () => pick(["/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/fullgrass", "/obj/structure/flora/ausbushes/brflowers", "/obj/structure/flora/ausbushes/ppflowers", "/obj/structure/flora/ausbushes/ywflowers", "/obj/structure/flora/ausbushes/leafybush", "/obj/structure/flora/ausbushes/fernybush", "/obj/structure/flora/ausbushes/sunnybush", "/obj/structure/flora/rock/pile"]));
  scatter(g, (t) => t === dirt, (x, y) => (Math.abs(x - (streamAt[y] ?? -99)) <= 3 ? 0.3 : 0), () => "/obj/structure/flora/ausbushes/reedbush");

  landingPad(g, F("terran_pad"), "verdance_pad", "Tillerman's Rest landing pad", area);
  // The colony north of the pad, and the road between them, with a bridge wherever a path meets the stream
  const [cx, cy] = [HEART.x0 + 2, HEART.y0];
  clearFor(g, cx, cy, 48, 34, grass, area);
  colony(g, cx, cy);
  const bridge = (t: string) => (t === water ? F("terran_wood") : null);
  path(g, PAD_X, PAD_Y + PAD.height + 2, PAD_X, cy - 1, dirt, isGround, bridge);
  // A sign where the road leaves the pad
  g.add(PAD_X + 1, PAD_Y + PAD.height + 2, "/obj/structure/sign/nanotrasen", { name: "TILLERMAN'S REST", desc: "NANOTRASEN AGRICULTURAL COLONY VERDANCE-1. Pop. 4. Visitors report to the mayor. Please shut the paddock gate." });

  // What's out in the woods, dealt out to the zones round the colony
  const [zLander, zCave, zCamp, zStones, zPond, zOrchard] = zones();
  lander(g, zLander);
  bearCave(g, zCave, seed);
  woodcutters(g, zCamp);
  standingStones(g, zStones);
  pond(g, zPond, seed);
  meadow(g, zOrchard);
  // Paths out to the two the colonists walk to
  const [sx1, sy1] = middle(zCamp);
  path(g, cx, cy + 14, sx1, sy1, dirt, isGround, bridge);

  // Wildlife
  sprinkle(g, 14, isGround, () => "/mob/living/simple_animal/butterfly");
  sprinkle(g, 4, isGround, () => "/mob/living/simple_animal/pet/fox");
  sprinkle(g, 6, isGround, () => "/mob/living/simple_animal/mouse");
  sprinkle(g, 5, (t) => t === dirt, () => "/mob/living/simple_animal/hostile/retaliate/frog", { x0: 12, y0: 8, x1: 44, y1: 130 });
  sprinkle(g, 4, (t) => t === dirt, () => "/mob/living/simple_animal/crab", { x0: 12, y0: 8, x1: 44, y1: 130 });
}

// ---- Tillerman's Rest ----
function colony(g: PlanetGrid, x0: number, y0: number) {
  const wall = "/turf/closed/wall/mineral/wood";
  const wood = "/turf/open/floor/wood";
  const inside = (objs: Legend["objs"] = [], turf = wood): Legend => ({ turf, area: house, clear: true, objs });
  const yard = (objs: Legend["objs"] = [], turf = dirt): Legend => ({ turf, clear: true, objs });
  const door = (name: string) => inside([o("/obj/structure/mineral_door/wood", { name })]);
  const fence = (dir: number) => yard([o("/obj/structure/fence", { dir })], grass);
  const L: Record<string, Legend> = {
    "#": { turf: wall, area: house, clear: true },
    _: inside(),
    ",": yard(),
    "'": yard([], grass),
    // ---- the hall ----
    1: door("colony hall"),
    M: inside([spawner("/obj/effect/mob_spawn/human/colonist/mayor", GROUP)]),
    t: inside(["/obj/structure/table/wood", "/obj/item/pen", named("/obj/item/stamp", "colony mayor's rubber stamp"), paper("colony charter", "<center><b>NANOTRASEN AGRICULTURAL COLONY VERDANCE-1</b><br><i>\"Tillerman's Rest\"</i></center><br>Chartered to feed Space Station 13 and to hold this world for the company.<br><br><b>The mayor</b> speaks for the colony, keeps its stamp and its strongbox, and answers to Central Command when Central Command remembers we exist.<br><b>The colonists</b> work the fields, keep the stock and raise what the colony needs.<br><br>The reactor under the hall is sealed and will outlast all of us: do not dig under the hall.<br><br>Produce goes out by whatever ship lands. Get a receipt.")]),
    T: inside(["/obj/structure/table/wood", "/obj/item/megaphone", "/obj/item/radio", paper("the ledger", "<b>Owed to the colony</b><br>Station cargo: 3 crates wheat, 1 crate honey. Unpaid since the spring.<br>The trader: says he'll pay in plasma next time. He said that last time.<br><br><b>Owed by the colony</b><br>Nothing. Keep it that way.<br><br><b>Notes</b><br>Bears in the cave again. Nobody goes for ore alone.<br>The stones in the woods: the old survey says they were there before us. So who cut them?<br>Something big landed on the white world last winter. Not ours.")]),
    c: inside([o("/obj/structure/chair/wood", { dir: NORTH })]),
    C: inside([o("/obj/structure/chair/wood", { dir: SOUTH })]),
    B: inside(["/obj/structure/bookcase/random/nonfiction"]),
    K: inside([named("/obj/structure/closet/secure_closet/personal", "colony strongbox"), "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c500", "/obj/item/gps", "/obj/item/twohanded/binoculars", "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/gun/ballistic/shotgun/doublebarrel", "/obj/item/storage/box/beanbag"]),
    I: inside([o("/obj/item/radio/intercom", { name: "colony intercom", pixelY: 28 })]),
    // ---- the bunkhouse ----
    2: door("bunkhouse"),
    S: inside([spawner("/obj/effect/mob_spawn/human/colonist", GROUP)]),
    b: inside(["/obj/structure/bed", "/obj/item/bedsheet/brown"]),
    d: inside(["/obj/structure/dresser"]),
    h: inside(["/obj/structure/fireplace"]),
    w: inside([named("/obj/structure/closet/wardrobe/mixed", "work clothes"), "/obj/item/clothing/under/homespun", "/obj/item/clothing/under/homespun", "/obj/item/clothing/under/dress/homespun", "/obj/item/clothing/under/dress/homespun", "/obj/item/clothing/suit/apron/overalls", "/obj/item/clothing/suit/apron/overalls", "/obj/item/clothing/suit/apron/overalls", "/obj/item/clothing/head/hardhat", "/obj/item/clothing/head/hardhat", "/obj/item/clothing/shoes/workboots", "/obj/item/clothing/shoes/workboots", "/obj/item/clothing/gloves/botanic_leather", "/obj/item/clothing/gloves/botanic_leather", "/obj/item/clothing/suit/hooded/wintercoat/hydro"]),
    // ---- the kitchen ----
    3: door("kitchen"),
    m: inside(["/obj/machinery/microwave"]),
    r: inside(["/obj/structure/closet/secure_closet/freezer/fridge", "/obj/item/reagent_containers/food/condiment/milk", "/obj/item/reagent_containers/food/condiment/milk", "/obj/item/reagent_containers/food/snacks/egg", "/obj/item/reagent_containers/food/snacks/egg", "/obj/item/reagent_containers/food/snacks/egg", "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/item/reagent_containers/food/snacks/meat/slab"]),
    q: inside(["/obj/machinery/processor"]),
    Q: inside(["/obj/machinery/reagentgrinder"]),
    k: inside(["/obj/structure/table/wood", "/obj/item/kitchen/knife", "/obj/item/kitchen/rollingpin", "/obj/item/reagent_containers/food/condiment/flour", "/obj/item/reagent_containers/food/condiment/flour", "/obj/item/reagent_containers/food/condiment/sugar", "/obj/item/reagent_containers/food/condiment/saltshaker", "/obj/item/reagent_containers/food/condiment/enzyme"]),
    e: inside(["/obj/structure/table/wood", "/obj/item/reagent_containers/food/snacks/store/bread/plain", "/obj/item/reagent_containers/food/snacks/grown/apple", "/obj/item/reagent_containers/food/snacks/grown/apple", "/obj/item/reagent_containers/food/drinks/bottle/wine"]),
    s: yard(["/obj/structure/sink/puddle"]),
    // ---- the workshop ----
    4: door("workshop"),
    a: inside(["/obj/machinery/autolathe"]),
    x: inside(["/obj/machinery/seed_extractor"]),
    G: inside(["/obj/machinery/biogenerator"]),
    R: inside(["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/toolbox/electrical", "/obj/item/storage/belt/utility", "/obj/item/storage/belt/utility", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/stack/cable_coil", "/obj/item/construction/rcd/loaded", "/obj/item/rcd_ammo", "/obj/item/rcd_ammo"]),
    l: inside([named("/obj/structure/closet/crate/wooden", "building stock"), "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/sheet/mineral/wood/fifty", "/obj/item/stack/sheet/mineral/wood/fifty", "/obj/item/stack/rods/fifty", "/obj/item/stack/sheet/mineral/sandstone"]),
    f: inside(["/obj/structure/rack", "/obj/item/cultivator", "/obj/item/cultivator", "/obj/item/hatchet", "/obj/item/hatchet", "/obj/item/shovel/spade", "/obj/item/shovel/spade", "/obj/item/scythe", "/obj/item/storage/bag/plants", "/obj/item/storage/bag/plants", "/obj/item/reagent_containers/glass/bucket", "/obj/item/reagent_containers/glass/bucket", "/obj/item/plant_analyzer", "/obj/item/reagent_containers/spray/plantbgone", "/obj/item/reagent_containers/spray/pestspray"]),
    z: inside(["/obj/structure/table/wood", "/obj/item/seeds/wheat", "/obj/item/seeds/wheat", "/obj/item/seeds/potato", "/obj/item/seeds/carrot", "/obj/item/seeds/tomato", "/obj/item/seeds/corn", "/obj/item/seeds/apple", "/obj/item/seeds/cabbage", "/obj/item/seeds/pumpkin", "/obj/item/seeds/sugarcane", "/obj/item/seeds/cotton", "/obj/item/reagent_containers/glass/bottle/nutrient/ez", "/obj/item/reagent_containers/glass/bottle/nutrient/ez", "/obj/item/reagent_containers/glass/bottle/nutrient/rh"]),
    y: inside(["/obj/structure/rack", "/obj/item/pickaxe", "/obj/item/pickaxe", "/obj/item/shovel", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner", "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern"]),
    // ---- the barn and the paddock ----
    5: door("barn"),
    H: inside([named("/obj/structure/closet/crate/wooden", "feed bin"), "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/carrot", "/obj/item/reagent_containers/food/snacks/grown/carrot"], dirt),
    u: inside(["/obj/item/reagent_containers/glass/bucket", "/obj/structure/kitchenspike"], dirt),
    n: inside([], dirt),
    W: yard(["/mob/living/simple_animal/cow"], grass),
    X: yard(["/mob/living/simple_animal/chicken"], grass),
    Y: yard(["/mob/living/simple_animal/chick"], grass),
    g: yard(["/mob/living/simple_animal/hostile/retaliate/goat"], grass),
    "-": fence(SOUTH),
    "|": fence(EAST),
    "+": yard([o("/obj/structure/fence/corner", { dir: SOUTH })], grass),
    "=": yard([o("/obj/structure/fence/door", { dir: SOUTH })], grass),
    // ---- the fields ----
    p: yard(["/obj/machinery/hydroponics/soil"]),
    v: yard(["/obj/structure/reagent_dispensers/watertank/high"]),
    j: yard(["/obj/structure/beebox/premade/random"], grass),
    J: yard([named("/obj/structure/closet/crate/wooden", "beekeeper's box"), "/obj/item/clothing/head/beekeeper_head", "/obj/item/clothing/suit/beekeeper_suit", "/obj/item/honey_frame", "/obj/item/honey_frame", "/obj/item/queen_bee/bought"], grass),
    // ---- the green ----
    F: yard(["/obj/structure/claim_flag/nanotrasen"], grass),
    O: yard(["/obj/structure/bonfire"]),
    L: yard([o("/obj/structure/chair/wood", { dir: EAST })]),
    P: yard([o("/obj/structure/chair/wood", { dir: WEST })]),
    E: yard([named("/obj/structure/closet/crate/large", "produce for export"), "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/reagent_containers/food/snacks/grown/potato", "/obj/item/reagent_containers/food/snacks/grown/potato", "/obj/item/reagent_containers/food/snacks/grown/corn", "/obj/item/reagent_containers/food/snacks/grown/apple", "/obj/item/reagent_containers/honeycomb"]),
    U: yard(["/obj/structure/reagent_dispensers/fueltank"]),
  };
  g.stamp(x0, y0, [
    "..#########......................#########......",
    "..#S_b_d_w#......,,,,,,,,,,,,....#a_R_l_y#......",
    "..#_______#......,pppp,pppp,v....#_______#......",
    "..#S_b___h#......,pppp,pppp,,....#x______4,,....",
    "..#_______#......,pppp,pppp,,....#G_f_z__#.,....",
    "..#S_b_d__#......,pppp,pppp,,....#########.,....",
    "..####2####......,,,,,,,,,,,,..............,....",
    "......,..........,.j.j.J....,..............,....",
    "......,..........,..........,..............,....",
    ".,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,....",
    ".,....,......F.....LOP.......,........,.........",
    ".,.#######...'.......,.......,....+---=----+....",
    ".,.#B_M_I#...........,...#####3##.|''''''''|....",
    ".,.#_____#...........,...#r_m_q_#.|'W''''X'|....",
    ".,.#Ct___#...........,...#______#.|''''g'''|....",
    ".,.#_T_c_#...........,...#Q_k_e_#.|'W''X'Y'|....",
    ".,.#_____1,,,,,,,,,,,,...########.|''''''''|....",
    ".,.#K____#...........,......s.....###5#####+....",
    ".,.#######...........,.E..........#H_n_n_u#.....",
    ".,...................,.E.U........#########.....",
    ".,,,,,,,,,,,,,,,,,,,,,,,,.......................",
  ], L);
}

// ---- out in the woods ----
/** The lander the first survey came down in: it never lifted again, and neither did its crew */
function lander(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 13, 9);
  clearFor(g, x0, y0, 13, 9, grass, area);
  const hull = "/turf/closed/wall/mineral/titanium";
  const deck = F("terran_pad");
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: deck, area: ruin, clear: true, objs });
  g.stamp(x0, y0, [
    "...##g###....",
    "..#c_o__k#...",
    ".#___r____g..",
    "e#h__L__s_D,,",
    ".#___b____#..",
    "..#m__t_j#...",
    "...###g##....",
  ], {
    "#": { turf: hull, area: ruin, clear: true },
    g: inside(["/obj/structure/girder"]),
    _: inside(),
    ",": { turf: dirt, clear: true },
    D: inside([o("/obj/machinery/door/airlock/external", { name: "lander hatch" })]),
    e: { turf: dirt, clear: true, objs: ["/obj/structure/shuttle/engine/propulsion/burst"] },
    h: inside(["/obj/structure/shuttle/engine/heater"]),
    c: inside(["/obj/structure/frame/computer", "/obj/item/shard"]),
    o: inside([o("/obj/structure/chair/comfy/shuttle", { dir: WEST }), "/obj/effect/decal/remains/human"]),
    r: inside(["/obj/effect/decal/remains/human", "/obj/item/clothing/head/helmet/space/eva", paper("black box transcript", "<b>NTSV ACORN, SURVEY LANDER, FLIGHT RECORDER</b><br><br>...heaters reading empty on the way down, repeat, <i>empty</i>. We burned everything braking. Nobody told us lifting off a planet costs three times what a dock does.<br><br>Day 3. Air is good. Water is good. There is nothing to put in the heaters and the nearest plasma is a world away.<br><br>Day 11. Oduya found worked stone in the woods north of here. Laid in a ring. Not ours, and older than the trees on it.<br><br>Day 30. Bears.<br><br>Day 31. To whoever finds this: <b>check your fuel before you land.</b> And leave the stones alone.")]),
    L: inside([named("/obj/structure/closet/crate/secure/gear", "survey equipment"), "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/gps", "/obj/item/twohanded/binoculars", "/obj/item/camera", "/obj/item/mining_scanner"]),
    s: inside(["/obj/structure/rack", "/obj/item/clothing/suit/space/eva", "/obj/item/tank/internals/oxygen", "/obj/item/storage/firstaid/regular"]),
    k: inside(["/obj/structure/closet/emcloset"]),
    b: inside(["/obj/structure/bed", "/obj/item/bedsheet"]),
    m: inside(["/obj/structure/table", "/obj/item/storage/box/survival", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare"]),
    t: inside(["/obj/structure/table", "/obj/item/storage/toolbox/emergency", "/obj/item/wrench"]),
    j: inside(["/obj/item/tank/internals/plasma", "/obj/effect/decal/cleanable/oil"]),
  });
}

/** A cave in a knot of rock: ore in the walls, and the bears whose cave it is */
function bearCave(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  const den = `${area}/cave`;
  cave(g, cx, cy, 7, 5, dirt, ROCK("terran"), den, seed + 77);
  // The way in, from the south
  for (let y = cy - 12; y <= cy - 4; y++) for (const x of [cx, cx + 1]) if (g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) g.setTurf(x, y, dirt);
  for (const [dx, dy, ore] of [[-6, 3, "gold"], [5, -3, "silver"], [-4, -4, "iron"], [6, 2, "diamond"], [0, 5, "iron"]] as const) g.setTurf(cx + dx, cy + dy, ORE_ROCK(ore, "terran"));
  g.add(cx - 2, cy + 1, "/mob/living/simple_animal/hostile/bear", { name: "brown bear", desc: "It lives here. You don't." });
  g.add(cx + 3, cy, "/mob/living/simple_animal/hostile/bear", { name: "brown bear", desc: "It lives here. You don't." });
  g.add(cx + 1, cy - 2, "/obj/effect/decal/remains/human");
  g.add(cx + 1, cy - 2, "/obj/item/pickaxe");
  g.add(cx + 1, cy - 2, "/obj/item/stack/sheet/mineral/gold", { amount: 6 });
  g.add(cx + 1, cy - 2, "/obj/item/paper", { name: "prospector's note", info: "Gold in the back wall, and a seam of something that sparkles. The mayor says nobody goes alone. The mayor isn't getting a share." });
  g.add(cx - 4, cy - 1, "/obj/item/stack/sheet/bone", { amount: 3 });
  g.add(cx, cy - 13, "/obj/structure/sign/warning/securearea", { name: "BEARS", desc: "Painted on a board in red, by someone in a hurry." });
}

/** Where the colony cuts its timber */
function woodcutters(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 11, 8);
  clearFor(g, x0, y0, 11, 8, grass, area);
  const yard = (objs: Legend["objs"] = []): Legend => ({ turf: dirt, clear: true, objs });
  g.stamp(x0, y0, [
    "..###......",
    "..#b#..s.s.",
    "..#_D,,,,..",
    "..###.,f,l.",
    "....t.,,,l.",
    "...........",
  ], {
    "#": { turf: "/turf/closed/wall/mineral/wood", area: house, clear: true },
    _: { turf: "/turf/open/floor/wood", area: house, clear: true, objs: ["/obj/structure/rack", "/obj/item/hatchet", "/obj/item/twohanded/fireaxe", "/obj/item/restraints/legcuffs/beartrap", "/obj/item/restraints/legcuffs/beartrap"] },
    b: { turf: "/turf/open/floor/wood", area: house, clear: true, objs: ["/obj/structure/bed", "/obj/item/bedsheet/brown"] },
    D: { turf: "/turf/open/floor/wood", area: house, clear: true, objs: [o("/obj/structure/mineral_door/wood", { name: "woodcutter's hut" })] },
    ",": yard(),
    f: yard(["/obj/structure/bonfire"]),
    s: yard(["/obj/structure/flora/stump"]),
    l: yard([o("/obj/item/grown/log/tree", {}), o("/obj/item/grown/log/tree", {}), o("/obj/item/grown/log/tree", {}), o("/obj/item/stack/sheet/mineral/wood", { amount: 20 })]),
    t: yard(["/obj/machinery/smartfridge/drying_rack"]),
  });
}

/** A ring of worked stone nobody on the colony's rolls put there */
function standingStones(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 11, 11);
  clearFor(g, x0, y0, 11, 11, grass, area);
  const stone = F("terran_stone");
  const flag = (objs: Legend["objs"] = []): Legend => ({ turf: stone, clear: true, objs });
  g.stamp(x0, y0, [
    "....S.S....",
    "..S.....S..",
    "...,,,,,...",
    ".S,,___,,S.",
    "..,_____,..",
    ".S,__A__,S.",
    "..,_____,..",
    ".S,,___,,S.",
    "...,,,,,...",
    "..S.....S..",
    "....S.S....",
  ], {
    S: { turf: grass, clear: true, objs: [named("/obj/structure/builders_pillar/verdance", "standing stone", "A slab of pale stone twice your height, cut square and set upright. The carving on it has weathered to a suggestion: four circles, and lines between them.")] },
    ",": flag(),
    _: flag(["/obj/structure/stone_tile/slab"]),
    A: flag(["/obj/structure/stone_tile/center", named("/obj/structure/table/wood/fancy", "altar stone", "A block of the same pale stone, worn into a hollow on top by more hands than this world has ever held."), paper("tablet rubbing (green world)", "<i>A rubbing in charcoal, taken from the altar stone.</i><br><br>Four circles round a fifth.<br>The first is drawn with a leaf in it: <b>bread</b>.<br>The second with a six-pointed flake: <b>rest</b>.<br>The third with a flame that has no fuel under it: <b>breath</b>.<br>The fourth with an open eye: <b>sight</b>.<br><br>Under the eye, cut deeper than the rest, a long thing with a round mouth, and a small figure standing on its back."), "/obj/item/stack/sheet/mineral/silver"]),
  });
}

/** A pond the stream doesn't reach, and what drinks at it */
function pond(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  for (let y = cy - 7; y <= cy + 7; y++) {
    for (let x = cx - 9; x <= cx + 9; x++) {
      const d = ((x - cx) / 7) ** 2 + ((y - cy) / 5) ** 2 + (fbm(x, y, 4, seed + 5) - 0.5) * 0.6;
      if (d < 1) {
        g.clearObjs(x, y);
        g.setTurf(x, y, water);
      } else if (d < 1.5 && g.getTurf(x, y) !== water) {
        g.clearObjs(x, y);
        g.setTurf(x, y, dirt);
        if (Math.random() < 0.4) g.add(x, y, "/obj/structure/flora/ausbushes/reedbush");
      }
    }
  }
  const shore = (t: string) => t === dirt;
  const here = { x0: cx - 10, y0: cy - 8, x1: cx + 10, y1: cy + 8 };
  sprinkle(g, 3, shore, () => "/mob/living/simple_animal/hostile/retaliate/frog", here);
  sprinkle(g, 2, shore, () => "/mob/living/simple_animal/crab", here);
  sprinkle(g, 1, shore, () => "/obj/structure/fluff/beach_umbrella", here);
  sprinkle(g, 1, shore, () => o("/obj/structure/chair/wood", { dir: EAST }), here);
  sprinkle(g, 1, shore, () => named("/obj/item/reagent_containers/glass/bucket", "somebody's bait bucket"), here);
}

/** A sunny meadow: flowers, wild hives, and the colony's dead */
function meadow(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 12, 8);
  clearFor(g, x0, y0, 12, 8, grass, area);
  const turf = (objs: Legend["objs"] = []): Legend => ({ turf: grass, clear: true, objs });
  const grave = (who: string) => turf([named("/obj/structure/statue/sandstone/assistant", "grave marker", `A figure cut from soft stone by someone who wasn't a sculptor. Scratched on the base: ${who}`), "/obj/structure/flora/ausbushes/ppflowers"]);
  g.stamp(x0, y0, [
    "f.f..f.f.f.f",
    ".1.2.3......",
    "f..........f",
    "..j....j....",
    "f.f.f.f.f.f.",
  ], {
    f: turf([pick(["/obj/structure/flora/ausbushes/ywflowers", "/obj/structure/flora/ausbushes/brflowers", "/obj/structure/flora/ausbushes/ppflowers"])]),
    1: grave("OLUWASEUN ODUYA, SURVEYOR. SHE FOUND THE STONES."),
    2: grave("TOMAS REYES, FIRST MAYOR. THE FIRST WINTER."),
    3: grave("UNKNOWN. CAME DOWN IN THE LANDER."),
    j: turf(["/obj/structure/beebox/premade/random"]),
  });
}
