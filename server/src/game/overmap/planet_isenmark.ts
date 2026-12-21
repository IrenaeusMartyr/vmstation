// Isenmark (a departure, docs/2026-12-20-space.md): a frozen, wooded world, and on it Holdfast, three igloos of free
// settlers who speak only Sol Common. The village lives off the land: a hunter's, an elder's and a fisher's igloo
// round a fire that never goes out, a smokehouse, a workshop, a stall where they trade, and the lake they fish
// through the ice of. Out in the snow are the dropship that brought them, a penguin rookery, a bear's den, the
// survey post Nanotrasen gave up on, a hot spring, something the Syndicate left behind, and a barrow of ice that
// was old when the first tree here was a seed.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { defineType } from "../../engine/typetree";
import { SPACE_MOBS } from "./sprites";
import { PlanetGrid, fbm, type Legend } from "./planet_builder";
import { A, F, ROCK, PLAIN_ROCK, ORE_ROCK, HEART, PAD, PAD_X, PAD_Y, cave, clearFor, edges, hills, landingPad, middle, named, o, paper, path, scatter, spawner, spotIn, sprinkle, zones, type Zone } from "./planet_parts";
import { pick } from "../util";

const GROUP = "isenmark_settlers";
const snow = F("snow");
const ice = F("ice");
const area = A("tundra");
const house = `${area}/building`;
const ruin = `${area}/ruin`;
const isGround = (t: string) => t === snow;

defineType("/mob/living/simple_animal/pet/fox/snow", "/mob/living/simple_animal/pet/fox", {
  name: "snow fox",
  desc: "A fox gone white for a winter that never ends. The settlers feed them, and they keep the mice out of the smokehouse.",
  icon: SPACE_MOBS,
  iconState: "snowfox",
  iconLiving: "snowfox",
  iconDead: "snowfox_dead",
  minbodytemp: 0,
  weatherImmunities: ["snow"],
});

export function buildIsenmark(g: PlanetGrid, seed: number) {
  edges(g, seed, "/turf/closed/indestructible/rock/snow", PLAIN_ROCK("tundra"));
  hills(g, seed, ROCK("tundra"), 0.75, isGround);
  // Frozen lakes
  for (let y = 4; y <= g.h - 3; y++) for (let x = 4; x <= g.w - 3; x++) if (g.getTurf(x, y) === snow && fbm(x, y, 16, seed + 21) < 0.27) g.setTurf(x, y, ice);
  const forest = (x: number, y: number) => fbm(x, y, 16, seed + 13);
  scatter(g, isGround, (x, y) => (forest(x, y) > 0.5 ? 0.3 : 0.02), () => pick(["/obj/structure/flora/tree/pine", "/obj/structure/flora/tree/pine", "/obj/structure/flora/tree/dead"]));
  scatter(g, isGround, () => 0.05, () => pick(["/obj/structure/flora/grass/both", "/obj/structure/flora/grass/brown", "/obj/structure/flora/grass/green", "/obj/structure/flora/rock/icy", "/obj/structure/flora/rock/pile/icy", "/obj/structure/flora/stump"]));

  landingPad(g, F("tundra_pad"), "isenmark_pad", "Isenmark landing field", area);
  // Holdfast north of the field, its lake to the east of it, and the trodden path between field and fire
  const [vx, vy] = [HEART.x0, HEART.y0];
  clearFor(g, vx, vy, 34, 27, snow, area);
  village(g, vx, vy);
  lake(g, vx + 44, vy + 12, seed);
  path(g, PAD_X, PAD_Y + PAD.height + 2, PAD_X, vy, F("tundra_stone"), isGround);
  g.add(PAD_X + 1, PAD_Y + PAD.height + 3, "/obj/structure/sign/warning/securearea", { name: "carved post", desc: "A pine post with words cut into it in Sol Common, and under them, smaller, in careful Galactic Common: HOLDFAST. FREE PEOPLE. WE TRADE. WE DO NOT SELL THE LAND." });

  const [zShip, zRookery, zDen, zPost, zBarrow, zSpring, zCache] = zones();
  dropship(g, zShip);
  rookery(g, zRookery, seed);
  bearDen(g, zDen, seed);
  surveyPost(g, zPost);
  barrow(g, zBarrow);
  hotSpring(g, zSpring, seed);
  cache(g, zCache);

  // What walks the woods
  sprinkle(g, 3, isGround, () => o("/mob/living/simple_animal/hostile/bear/snow", { name: "snow bear", desc: "White as the drifts until it moves." }));
  sprinkle(g, 6, isGround, () => "/mob/living/simple_animal/pet/fox/snow");
  sprinkle(g, 4, isGround, () => named("/obj/structure/statue/snow/snowman", "snowman", "Somebody built it a long way from the village. It is facing the landing field."));
}

// ---- Holdfast ----
function village(g: PlanetGrid, x0: number, y0: number) {
  const wall = "/turf/closed/wall/mineral/snow";
  const wood = "/turf/open/floor/wood";
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: wood, area: house, clear: true, objs });
  const yard = (objs: Legend["objs"] = []): Legend => ({ turf: snow, clear: true, objs });
  const door = (name: string) => inside([o("/obj/structure/mineral_door/wood", { name })]);
  const settler = inside([spawner("/obj/effect/mob_spawn/human/tundra_settler", GROUP)]);
  const common: Record<string, Legend> = {
    "#": { turf: wall, area: house, clear: true },
    _: inside(),
    S: settler,
    b: inside(["/obj/structure/bed", "/obj/item/bedsheet/brown"]),
    h: inside(["/obj/structure/fireplace"]),
    c: inside(["/obj/structure/chair/stool"]),
  };
  const igloo = ["..###..", ".#k_w#.", "#b_S__#", "#_____#", "#m_h_c#", ".#___#.", "..#D#.."];

  // The hunter's
  g.stamp(x0 + 2, y0 + 17, igloo, {
    ...common,
    D: door("the hunter's igloo"),
    k: inside([named("/obj/structure/closet/crate/wooden", "hunter's chest"), "/obj/item/gun/ballistic/rifle/boltaction", "/obj/item/ammo_box/a762", "/obj/item/ammo_box/a762", "/obj/item/restraints/legcuffs/bola", "/obj/item/restraints/legcuffs/bola", "/obj/item/restraints/legcuffs/beartrap", "/obj/item/restraints/legcuffs/beartrap", "/obj/item/twohanded/binoculars"]),
    w: inside(["/obj/structure/rack", "/obj/item/twohanded/spear", "/obj/item/twohanded/spear", "/obj/item/twohanded/bonespear", "/obj/item/kitchen/knife/butcher"]),
    m: inside(["/obj/structure/table/wood", o("/obj/item/stack/sheet/animalhide/generic", { amount: 4 }), o("/obj/item/stack/sheet/sinew", { amount: 3 }), "/obj/item/kitchen/knife/combat/survival"]),
  });
  // The elder's: the compact everyone put a mark to, and the songs
  g.stamp(x0 + 14, y0 + 20, igloo, {
    ...common,
    D: door("the elder's igloo"),
    k: inside([named("/obj/structure/closet/crate/wooden", "elder's chest"), "/obj/item/instrument/accordion", "/obj/item/storage/fancy/candle_box", "/obj/item/toy/cards/deck", "/obj/item/reagent_containers/food/drinks/bottle/vodka", "/obj/item/claim_flag/settlers", "/obj/item/claim_flag/settlers", "/obj/item/radio/off"]),
    w: inside(["/obj/structure/bookcase/random"]),
    m: inside(["/obj/structure/table/wood", "/obj/item/pen", "/obj/item/candle", paper("the Holdfast Compact", "<i>Written in Sol Common, in three different hands.</i><br><br><center><b>THE HOLDFAST COMPACT</b></center><br>We came on the <i>Ansgar's Promise</i> and we burned the last of her plasma setting her down, so that none of us could change our minds.<br><br><b>One.</b> Nobody owns the land. Nobody sells it. Not to the company, not to the lizards, not for any price.<br><b>Two.</b> The fire in the middle does not go out. Whoever sees it low feeds it.<br><b>Three.</b> What is hunted is shared. What is traded is shared. What is found in the barrow stays in the barrow.<br><b>Four.</b> Strangers are fed once. After that they work or they leave.<br><b>Five.</b> We speak the tongue of home. If the company wants to talk, the company can learn it.<br><br><i>Three marks, and under them a fourth, crossed out.</i>")]),
  });
  // The fisher's
  g.stamp(x0 + 26, y0 + 17, igloo, {
    ...common,
    D: door("the fisher's igloo"),
    k: inside([named("/obj/structure/closet/crate/freezer", "fisher's ice chest"), "/obj/item/reagent_containers/food/snacks/icefish", "/obj/item/reagent_containers/food/snacks/icefish", "/obj/item/reagent_containers/food/snacks/icefish", "/obj/item/reagent_containers/food/snacks/icefish"]),
    w: inside(["/obj/structure/rack", "/obj/item/twohanded/spear", "/obj/item/hatchet", "/obj/item/reagent_containers/glass/bucket", "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern"]),
    m: inside(["/obj/structure/table/wood", "/obj/item/kitchen/knife", "/obj/item/reagent_containers/food/snacks/icefish", "/obj/item/reagent_containers/food/drinks/mug/coco"]),
  });

  // The smokehouse and the workshop, their doors to the fire
  g.stamp(x0 + 1, y0 + 5, [
    "...#D#...",
    ".##___##.",
    "#r_____s#",
    "#r__f__s#",
    "#z_____t#",
    ".#######.",
  ], {
    ...common,
    D: door("smokehouse"),
    r: inside(["/obj/machinery/smartfridge/drying_rack"]),
    s: inside(["/obj/structure/kitchenspike"]),
    f: inside(["/obj/structure/bonfire/prelit"]),
    z: inside([named("/obj/structure/closet/crate/freezer", "winter meat"), "/obj/item/reagent_containers/food/snacks/meat/slab/bear", "/obj/item/reagent_containers/food/snacks/meat/slab/bear", "/obj/item/reagent_containers/food/snacks/meat/slab/bear", "/obj/item/reagent_containers/food/snacks/meat/slab/penguin", "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/item/reagent_containers/food/snacks/sausage", "/obj/item/reagent_containers/food/snacks/sausage"]),
    t: inside(["/obj/structure/table/wood", "/obj/item/kitchen/knife/butcher", "/obj/item/reagent_containers/food/condiment/saltshaker", "/obj/item/reagent_containers/food/condiment/saltshaker", "/obj/item/storage/box/matches"]),
  });
  g.stamp(x0 + 24, y0 + 5, [
    "...#D#...",
    ".##___##.",
    "#a_____l#",
    "#R__h__L#",
    "#y_____q#",
    ".#######.",
  ], {
    ...common,
    D: door("workshop"),
    a: inside([named("/obj/machinery/autolathe", "salvaged fabricator", "The dropship's fabricator, carried here on a sled and coaxed back to life. It is the most valuable thing in Holdfast, and the settlers know it.")]),
    R: inside(["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/belt/utility", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/hatchet", "/obj/item/hatchet", "/obj/item/shovel", "/obj/item/shovel"]),
    y: inside(["/obj/structure/rack", "/obj/item/pickaxe", "/obj/item/pickaxe", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner", "/obj/item/flashlight/lantern", "/obj/item/clothing/glasses/meson"]),
    l: inside([named("/obj/structure/closet/crate/wooden", "timber and snow"), "/obj/item/stack/sheet/mineral/wood/fifty", "/obj/item/stack/sheet/mineral/wood/fifty", o("/obj/item/stack/sheet/mineral/snow", { amount: 50 }), o("/obj/item/stack/sheet/mineral/snow", { amount: 50 })]),
    L: inside([named("/obj/structure/closet/crate/wooden", "ship's salvage"), "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/rods/fifty", "/obj/item/stack/cable_coil", "/obj/item/stack/sheet/mineral/titanium"]),
    q: inside([named("/obj/structure/closet/crate/wooden", "furs"), "/obj/item/clothing/under/furs", "/obj/item/clothing/under/furs", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/head/ushanka", "/obj/item/clothing/neck/scarf", o("/obj/item/stack/sheet/leather", { amount: 6 })]),
  });

  // The fire in the middle, the flag, the woodpile and the trading stall
  g.stamp(x0 + 11, y0, [
    ".....F.....",
    "...........",
    "....c.c....",
    "...c.O.c...",
    "....c.c....",
    "..l.....x..",
    "...........",
    ".....,.....",
    "...TtUu....",
    ".....,.....",
  ], {
    F: yard(["/obj/structure/claim_flag/settlers"]),
    O: yard([named("/obj/structure/bonfire/prelit", "the fire", "The fire in the middle of Holdfast. The Compact says it does not go out, and in all the winters since the landing it hasn't.")]),
    c: yard(["/obj/structure/chair/stool"]),
    l: yard(["/obj/item/grown/log/tree", "/obj/item/grown/log/tree", "/obj/item/grown/log/tree", "/obj/item/grown/log/tree", "/obj/item/grown/log/tree", "/obj/item/grown/log/tree", "/obj/item/hatchet"]),
    x: yard(["/obj/structure/statue/snow/snowman"]),
    ",": { turf: F("tundra_stone"), clear: true },
    T: yard(["/obj/structure/table/wood", o("/obj/item/stack/sheet/animalhide/generic", { amount: 5 }), o("/obj/item/stack/sheet/leather", { amount: 5 })]),
    t: yard(["/obj/structure/table/wood", "/obj/item/reagent_containers/food/snacks/icefish", "/obj/item/reagent_containers/food/snacks/icefish", "/obj/item/reagent_containers/food/snacks/sausage"]),
    U: yard(["/obj/structure/table/wood", "/obj/item/twohanded/bonespear", o("/obj/item/stack/sheet/bone", { amount: 6 })]),
    u: yard(["/obj/structure/table/wood", paper("trading tally", "<i>Scratched in Sol Common, with pictures beside each line for those who can't read it.</i><br><br><b>We have:</b> furs, leather, smoked meat, lake fish, bone work, timber.<br><b>We want:</b> metal, glass, medicine, seed that grows in the cold, plasma for the fabricator's cell.<br><b>We do not want:</b> money. Flags. Contracts."), "/obj/item/pen"]),
  });
  g.add(x0 + 15, y0 + 14, "/mob/living/simple_animal/pet/fox/snow", { name: "Ember", desc: "The village's fox. She sleeps closest to the fire." });
}

/** The lake the village fishes: holes cut through the ice, a stool, and the rack the catch dries on */
function lake(g: PlanetGrid, cx: number, cy: number, seed: number) {
  for (let y = cy - 8; y <= cy + 8; y++) {
    for (let x = cx - 9; x <= cx + 9; x++) {
      const d = ((x - cx) / 8) ** 2 + ((y - cy) / 6) ** 2 + (fbm(x, y, 4, seed + 5) - 0.5) * 0.5;
      if (d >= 1.3) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, d < 1 ? ice : snow);
      g.setArea(x, y, area);
    }
  }
  g.add(cx - 2, cy + 1, "/obj/structure/ice_hole");
  g.add(cx + 3, cy - 1, "/obj/structure/ice_hole");
  g.add(cx - 3, cy + 1, "/obj/structure/chair/stool");
  g.add(cx - 3, cy + 1, "/obj/item/twohanded/spear");
  g.add(cx - 2, cy + 2, "/obj/item/reagent_containers/glass/bucket", { name: "bait bucket" });
  g.add(cx + 4, cy - 1, "/obj/item/flashlight/lantern");
}

// ---- out in the snow ----
/** The ship that brought them. They burned her dry on purpose, and have been taking her apart ever since */
function dropship(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 16, 9);
  clearFor(g, x0, y0, 16, 9, snow, area);
  const deck = F("tundra_pad");
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: deck, area: ruin, clear: true, objs });
  g.stamp(x0, y0, [
    "....#g##g###....",
    "e.##__s____c##..",
    "eh#___________g.",
    "..g__r___L____D,",
    "eh#___________#.",
    "e.##b_b__t_k##..",
    "....###g##g#....",
    ".......x........",
  ], {
    "#": { turf: "/turf/closed/wall/mineral/titanium", area: ruin, clear: true },
    g: inside(["/obj/structure/girder"]),
    _: inside(),
    ",": { turf: snow, clear: true },
    D: inside([o("/obj/machinery/door/airlock/titanium", { name: "Ansgar's Promise" })]),
    e: { turf: snow, clear: true, objs: ["/obj/structure/shuttle/engine/propulsion/burst"] },
    h: inside(["/obj/structure/shuttle/engine/heater"]),
    c: inside(["/obj/structure/frame/computer"]),
    s: inside([o("/obj/structure/chair/comfy/shuttle", { dir: EAST })]),
    r: inside([paper("ship's log, last page", "<i>In Sol Common.</i><br><br><b>SFS ANSGAR'S PROMISE</b><br><br>Heaters at four parts in a hundred when we broke atmosphere. We voted on the way down. I vented the rest myself once the skids were on the snow, and I held the valve open until the gauge read nothing.<br><br>A ship with fuel in her is a way back, and a way back is a thing people fight over in the third winter. Now there is no way back. There is only here.<br><br>If you are reading this and you are not one of us: the hull is ours, the fabricator is ours, and the land is nobody's. The fuel port still works. We just have no reason to feed it.<br><br><i>Capt. Ingrid Solheim</i>")]),
    L: inside([named("/obj/structure/closet/crate/large", "colony stores"), "/obj/item/seeds/potato", "/obj/item/seeds/cabbage", "/obj/item/seeds/carrot", "/obj/item/seeds/wheat", "/obj/item/storage/firstaid/regular", "/obj/item/storage/box/survival", "/obj/item/stack/sheet/metal/fifty"]),
    b: inside(["/obj/structure/bed", "/obj/item/bedsheet"]),
    t: inside(["/obj/structure/table", "/obj/item/wrench", "/obj/item/crowbar", "/obj/item/tank/internals/plasma"]),
    k: inside(["/obj/machinery/space_heater"]),
    x: { turf: snow, clear: true, objs: [named("/obj/structure/statue/snow/snowman", "cairn of packed snow", "A marker at the head of a grave. A captain's cap has been frozen onto it. Cut into a board in Sol Common: INGRID SOLHEIM. SHE HELD THE VALVE.")] },
  });
}

/** Penguins, on a world with no sea. Somebody was watching them */
function rookery(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  for (let y = cy - 8; y <= cy + 8; y++) {
    for (let x = cx - 10; x <= cx + 10; x++) {
      const d = ((x - cx) / 9) ** 2 + ((y - cy) / 6) ** 2 + (fbm(x, y, 4, seed + 15) - 0.5) * 0.5;
      if (d >= 1.3) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, d < 1 ? ice : snow);
      g.setArea(x, y, area);
    }
  }
  const here = { x0: cx - 8, y0: cy - 5, x1: cx + 8, y1: cy + 5 };
  const onIce = (t: string) => t === ice;
  sprinkle(g, 6, onIce, () => "/mob/living/simple_animal/pet/penguin/emperor", here);
  sprinkle(g, 5, onIce, () => "/mob/living/simple_animal/pet/penguin/baby", here);
  sprinkle(g, 4, onIce, () => "/obj/structure/flora/rock/pile/icy", here);
  // The hide
  g.stamp(cx - 2, cy + 8, ["###", "#n#", ".,."], {
    "#": { turf: "/turf/closed/wall/mineral/snow", clear: true },
    ",": { turf: snow, clear: true },
    n: { turf: snow, clear: true, objs: ["/obj/structure/chair/stool", "/obj/item/camera", "/obj/item/twohanded/binoculars", paper("field notes", "<b>NT Xenobiology, field notes, Isenmark</b><br><br>Emperor penguins. Unmistakable. Breeding colony of forty or so, on a lake, on a planet with <i>no ocean</i> and nothing for them to eat that I can find.<br><br>They are not native. Neither are the pines. Neither, I am starting to think, is anything here: the bears, the foxes, the fish under the ice. Every one of them is an Earth species or close enough to pass.<br><br>Somebody stocked this world. Like a larder. Like a garden left to keep.<br><br>The settlers say there's a mound of ice to the north of here with a door in it, and that they leave it alone. I'm going to go and look.")] },
  });
}

/** A den in the rock: two bears, and the surveyor who went in after the ore */
function bearDen(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  cave(g, cx, cy, 7, 5, snow, ROCK("tundra"), `${area}/cave`, seed + 77);
  for (let y = cy - 12; y <= cy - 4; y++) for (const x of [cx, cx + 1]) if (g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) g.setTurf(x, y, snow);
  for (const [dx, dy, ore] of [[-6, 3, "silver"], [5, -3, "titanium"], [-4, -4, "iron"], [6, 2, "diamond"], [0, 5, "plasma"]] as const) g.setTurf(cx + dx, cy + dy, ORE_ROCK(ore, "tundra"));
  const bear = { name: "snow bear", desc: "It was asleep. It isn't now." };
  g.add(cx - 2, cy + 1, "/mob/living/simple_animal/hostile/bear/snow", bear);
  g.add(cx + 3, cy, "/mob/living/simple_animal/hostile/bear/snow", bear);
  for (const what of ["/obj/effect/decal/remains/human", "/obj/item/clothing/suit/hooded/wintercoat/miner", "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/gps", "/obj/item/pickaxe/drill", "/obj/item/card/id"]) g.add(cx + 1, cy - 2, what);
  g.add(cx + 1, cy - 2, "/obj/item/paper", { name: "surveyor's orders", info: "<b>NANOTRASEN SURVEY DIVISION</b><br><br>Plant the company's marker on open ground at Isenmark and hold it until relieved. The inhabitants have no registered claim and no standing.<br><br>You are advised that they pulled up the last one. You are further advised not to take it personally.<br><br><i>Pencilled under it:</i> Titanium in the hills east of the village. Silver too. Going in to take samples before the weather turns." });
  g.add(cx - 4, cy - 1, "/obj/item/stack/sheet/bone", { amount: 3 });
}

/** Nanotrasen's survey post: a prefabricated hut, given up after one winter */
function surveyPost(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 15, 10);
  clearFor(g, x0, y0, 15, 10, snow, area);
  const floor = F("tundra_pad");
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: floor, area: ruin, clear: true, objs });
  const out = (objs: Legend["objs"] = []): Legend => ({ turf: snow, clear: true, objs });
  g.stamp(x0, y0, [
    "..#########....",
    "..#c_t_b_b#.A..",
    "..#_______#....",
    "..#H_____k#.f..",
    "..#p_w___s#....",
    "..####D####.Y..",
    "......,........",
    "..N...,....q...",
  ], {
    "#": { turf: "/turf/closed/wall", area: ruin, clear: true },
    _: inside(),
    ",": out(),
    D: inside([o("/obj/machinery/door/airlock/mining", { name: "Survey Post Isenmark-2" })]),
    c: inside(["/obj/structure/frame/computer", "/obj/item/shard"]),
    t: inside(["/obj/structure/table", "/obj/item/taperecorder", "/obj/item/folder/blue", paper("post log", "<b>SURVEY POST ISENMARK-2</b><br><br>Week 1. Planted the marker. Locals watched. Nobody said anything we could understand.<br>Week 2. Marker gone. Replanted. Blizzard: forty minutes of it, and they come every half hour or so. You do not want to be outside.<br>Week 4. Marker gone. Found it in our woodpile, cut to length.<br>Week 6. Tried to buy the lake. They laughed. I think they laughed.<br>Week 9. Heater cell is flat and the generator is drinking plasma faster than the shuttle brings it. Requested relief.<br>Week 12. No relief. Hollis went into the hills for ore and hasn't come back.<br>Week 13. Closing the post. <b>Recommendation: send somebody who speaks Sol Common, or send nobody.</b>")]),
    b: inside(["/obj/structure/bed", "/obj/item/bedsheet"]),
    H: inside(["/obj/machinery/space_heater"]),
    p: inside(["/obj/machinery/power/port_gen/pacman", o("/obj/item/stack/sheet/mineral/plasma", { amount: 5 })]),
    w: inside([named("/obj/structure/closet/wardrobe/mixed", "cold weather locker"), "/obj/item/clothing/suit/hooded/wintercoat/miner", "/obj/item/clothing/suit/hooded/wintercoat/miner", "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/gloves/color/black", "/obj/item/clothing/mask/gas/explorer"]),
    k: inside([named("/obj/structure/closet/crate/secure/gear", "survey equipment"), "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/gps", "/obj/item/mining_scanner", "/obj/item/stack/marker_beacon/ten", "/obj/item/storage/firstaid/regular"]),
    s: inside(["/obj/structure/rack", "/obj/item/storage/toolbox/emergency", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/storage/box/donkpockets"]),
    A: out(["/obj/vehicle/ridden/atv", "/obj/item/key"]),
    f: out(["/obj/structure/reagent_dispensers/fueltank"]),
    Y: out([named("/obj/structure/closet/crate/wooden", "firewood")]),
    q: out(["/obj/structure/flora/stump"]),
    N: out([o("/obj/structure/sign/nanotrasen", { name: "SURVEY POST ISENMARK-2", desc: "PROPERTY OF NANOTRASEN. Somebody has cut a line through it with a hatchet, quite neatly." })]),
  });
}

/** The barrow: a mound of ice with a door in it. The settlers leave it alone, and the dead in it would rather they did */
function barrow(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 15, 13);
  clearFor(g, x0, y0, 15, 13, snow, area);
  const stone = F("tundra_stone");
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: stone, area: ruin, clear: true, objs });
  const coffin = (...loot: string[]) => inside(["/obj/structure/closet/crate/coffin", o("/obj/effect/decal/remains/human", { color: "#72e4fa" }), ...loot]);
  g.stamp(x0, y0, [
    "....#######....",
    "..###1_A_2###..",
    ".##___I_I___##.",
    ".#3__#####__4#.",
    ".#___#o_T#___#.",
    ".#i__#___#__i#.",
    ".#___##d##___#.",
    ".##____E____##.",
    "..###_____###..",
    "....###D###....",
    "......s,s......",
  ], {
    "#": { turf: "/turf/closed/wall/ice", area: ruin, clear: true },
    _: inside(),
    ",": { turf: stone, clear: true },
    s: { turf: snow, clear: true, objs: [named("/obj/structure/statue/snow/snowlegion", "ice figure", "A shape in old ice either side of the door, worn smooth. It has too many faces.")] },
    D: inside([o("/obj/structure/mineral_door/transparent/diamond", { name: "door of clear ice", desc: "A slab of ice so clear it might be glass, on a pivot of stone. It still turns." })]),
    d: inside([o("/obj/structure/mineral_door/silver", { name: "inner door" })]),
    1: coffin("/obj/item/stack/sheet/mineral/silver", "/obj/item/coin/silver"),
    2: coffin("/obj/item/coin/gold", "/obj/item/coin/gold"),
    3: coffin("/obj/item/stack/sheet/mineral/diamond"),
    4: coffin("/obj/item/twohanded/bonespear", "/obj/item/coin/silver"),
    A: inside([named("/obj/structure/fluff/iced_abductor", "sleeper in the ice", "Somebody is in there. Tall, narrow, long in the hands, laid out with care and frozen clear through. They do not look dead. They look like they are waiting.")]),
    I: inside([o("/mob/living/simple_animal/hostile/skeleton/ice", { name: "barrow guard" })]),
    i: inside([o("/mob/living/simple_animal/hostile/skeleton/eskimo", { name: "barrow wight", desc: "One of the ones who came to look, long ago, and stayed." })]),
    E: inside([o("/mob/living/simple_animal/hostile/skeleton/ice", { name: "barrow guard" })]),
    o: inside([named("/obj/structure/builders_pillar/isenmark", "pillar of blue ice", "A pillar that gives off a little light and no warmth at all. Four circles are cut into it round a fifth. The one with the six-pointed flake is worn deepest.")]),
    T: inside([named("/obj/structure/table/wood/fancy", "bier", "A slab of dark stone with nothing on it but frost and a sheet of somebody's notes."), paper("tablet rubbing (white world)", "<i>A rubbing in charcoal, in a xenobiologist's neat hand. The last lines are not neat.</i><br><br>Four circles round a fifth, as on the green world.<br>Here the flake is cut deepest: <b>rest</b>.<br><br>Under it, rows of small figures lying down, hundreds of them, and above them the pines and the bears and the birds that walk, each drawn with a line to a figure, as if to say: <i>these are kept for these</i>.<br><br>It's a larder. The whole planet. Stocked and frozen and left for the ones asleep in here, for when they wake.<br><br>One of them moved."), "/obj/item/camera", "/obj/item/card/id"]),
  });
}

/** Hot water from under the ice: the one warm place on Isenmark */
function hotSpring(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  const spring = "/turf/open/water/planetary/hotspring";
  for (let y = cy - 6; y <= cy + 6; y++) {
    for (let x = cx - 7; x <= cx + 7; x++) {
      const d = ((x - cx) / 5) ** 2 + ((y - cy) / 4) ** 2 + (fbm(x, y, 4, seed + 25) - 0.5) * 0.6;
      if (d >= 1.6) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, d < 1 ? spring : F("tundra_stone"));
      g.setArea(x, y, area);
    }
  }
  const bank = (t: string) => t === F("tundra_stone");
  const here = { x0: cx - 7, y0: cy - 6, x1: cx + 7, y1: cy + 6 };
  sprinkle(g, 2, bank, () => o("/obj/structure/chair/wood", { dir: pick([NORTH, SOUTH, EAST, WEST]) }), here);
  sprinkle(g, 2, bank, () => "/obj/structure/fluff/beach_towel", here);
  sprinkle(g, 1, bank, () => "/obj/item/reagent_containers/food/drinks/bottle/vodka", here);
  sprinkle(g, 1, bank, () => named("/obj/item/candle", "offering candle", "Left on the bank by a settler, for whatever keeps the water warm."), here);
  sprinkle(g, 3, bank, () => "/obj/structure/flora/rock/icy", here);
  path(g, cx, cy - 12, cx, cy - 6, F("tundra_stone"), isGround);
}

/** What came down last winter: a Syndicate pod, its rider frozen where he sat, and what he was sent to hide */
function cache(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 9, 7);
  clearFor(g, x0, y0, 9, 7, snow, area);
  const deck = F("tundra_pad");
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: deck, area: ruin, clear: true, objs });
  g.stamp(x0, y0, [
    "..###....",
    ".#r_k#...",
    ".D___g.c.",
    ".#t_s#...",
    "..#g#....",
  ], {
    "#": { turf: "/turf/closed/wall/mineral/plastitanium", area: ruin, clear: true },
    g: inside(["/obj/structure/girder"]),
    _: inside(),
    D: inside([o("/obj/machinery/door/airlock/hatch", { name: "drop pod" })]),
    r: inside([o("/obj/structure/chair/comfy/shuttle", { dir: SOUTH }), "/obj/effect/decal/remains/human", "/obj/item/clothing/head/helmet/space/syndicate", paper("sealed orders", "<b>CYBERSUN SURVEY GROUP, EYES ONLY</b><br><br>Put down on the white world. Bury the cache where the company won't look, which is anywhere: they gave this rock up.<br><br>The <i>Long Division</i> will come for it when she has finished with the orange world. <b>The orange world is the prize.</b> The powder in its sand does things to a mind that our people would pay a fleet for, and Nanotrasen does not yet know what it is sitting next to.<br><br>Mark anything unclaimed with our colours. A claim is only a flag until somebody argues, and then it is a flag and a gun.<br><br>Do not talk to the locals. They don't speak Common anyway.")]),
    k: inside([named("/obj/structure/closet/crate/secure/weapon", "buried cache"), "/obj/item/claim_flag/syndicate", "/obj/item/claim_flag/syndicate", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/ammo_box/magazine/m10mm", "/obj/item/stack/spacecash/c1000", "/obj/item/storage/toolbox/syndicate", "/obj/item/encryptionkey/syndicate"]),
    t: inside(["/obj/structure/table", "/obj/item/radio/off", "/obj/item/twohanded/binoculars"]),
    s: inside(["/obj/structure/rack", "/obj/item/clothing/suit/space/syndicate", "/obj/item/tank/internals/emergency_oxygen", "/obj/item/tank/internals/plasma/full"]),
    c: { turf: snow, clear: true, objs: ["/obj/structure/flora/tree/dead"] },
  });
}
