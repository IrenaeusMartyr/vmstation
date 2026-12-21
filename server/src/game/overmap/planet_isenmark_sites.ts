// What is out in Isenmark's snow (a departure, docs/2026-12-20-space.md), dealt to a different part of the map each
// round: the dropship Ansgar's Promise and her captain's grave, the bears' den and the surveyor who went into it,
// Survey Post Isenmark-2, the hot spring, the Syndicate's drop pod and what its rider buried, and the barrow of ice.
// Between them are smaller things a walker comes on: a hunter's blind, a trap line, a camp gone cold, a traveller
// who sat down. Each site says where a track to it should arrive.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { defineType } from "../../engine/typetree";
import { PlanetGrid, fbm } from "./planet_builder";
import { F, ROCK, ORE_ROCK, TUNDRA_AIR, cave, named, o, paper, spotIn, type Zone } from "./planet_parts";
import { Draft, at, many } from "./drafting";
import { pick, prob, rand } from "../util";
import { BEAR, CAIRN, DRIFT, FOX, GRAVE_BOARD, HIDE_WALL, ICE_SHARD, LOG_BENCH, PELT_BROWN, PIT, SLED, SLED_LOADED, SNOW_BLOCKS, STEAM, WAY_POLE, WOODPILE, add, area, ash, clearing, deck, den, drift, earth, denFloor, findSpot, ice, isLand, onlyFlora, packed, patch, rows, ruin, scorch, scour, snow, spring, flag } from "./planet_isenmark_parts";

type At = [number, number];
const TITANIUM = "/turf/closed/wall/mineral/titanium";
const PINE = "/obj/structure/flora/tree/pine";
const DEAD = "/obj/structure/flora/tree/dead";
const STUMP = "/obj/structure/flora/stump";
const SNOWMAN = "/obj/structure/statue/snow/snowman";
const aDrift = () => o(DRIFT, { iconState: pick(["drift", "drift2", "drift3"]) });
/** Warm ground by the spring, where things are green */
const moss = F("isen_moss");
defineType(moss, "/turf/open/floor/grass", { name: "moss", desc: "Green, and warm underfoot. The only green ground on Isenmark that isn't a pine.", initialGasMix: TUNDRA_AIR, planetaryAtmos: true, baseturfs: { $type: F("snow") }, color: "#b9d6a8" });

/** The six parts of the map the sites are dealt to: the field, the village, the lake and the glacier have the rest */
function zones(): Zone[] {
  const all: Zone[] = [
    { x0: 9, y0: 9, x1: 40, y1: 44 },
    { x0: 103, y0: 9, x1: 131, y1: 44 },
    { x0: 9, y0: 50, x1: 38, y1: 90 },
    { x0: 9, y0: 98, x1: 42, y1: 120 },
    { x0: 53, y0: 101, x1: 92, y1: 120 },
    { x0: 99, y0: 97, x1: 131, y1: 120 },
  ];
  for (let i = all.length - 1; i > 0; i--) {
    const j = rand(0, i);
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all;
}

export function sites(g: PlanetGrid, seed: number) {
  const [zShip, zDen, zPost, zBarrow, zSpring, zCache] = zones();
  const found = { ship: dropship(g, zShip, seed), den: bearDen(g, zDen, seed), post: surveyPost(g, zPost, seed), barrow: barrow(g, zBarrow, seed), spring: hotSpring(g, zSpring, seed), cache: dropPod(g, zCache, seed) };
  return found;
}

// ---- the dropship ----
/** The ship that brought them. They burned her dry on purpose, lived in her hold the first winter, and have been
 *  taking her apart ever since: the plating goes to the workshop a sled at a time */
function dropship(g: PlanetGrid, z: Zone, seed: number): At {
  const [x0, y0] = spotIn(z, 24, 12);
  clearing(g, x0 - 9, y0, 33, 11, seed + 100, 2);
  // The furrow she ploughed coming down, from the west: the trees along it never grew back
  for (let x = x0 - 10; x <= x0 + 2; x++) {
    for (let dy = -2; dy <= 2; dy++) {
      const y = y0 + 6 + dy;
      if (!isLand(g.getTurf(x, y) ?? "") && !g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) continue;
      g.clearObjs(x, y);
      // It narrows away from her, and the snow has taken some of it back
      if (Math.abs(dy) === 1 && (x < x0 - 6 || fbm(x, y, 2, seed + 102) > 0.55)) continue;
      if (!dy && x < x0 - 7 && fbm(x, y, 2, seed + 103) > 0.6) continue;
      g.setTurf(x, y, Math.abs(dy) < 2 ? (x > x0 - 3 && fbm(x, y, 3, seed + 101) > 0.45 ? scorch : earth) : snow);
      g.setArea(x, y, area);
      if (Math.abs(dy) === 2 && prob(35)) g.add(x, y, pick([STUMP, DEAD, STUMP]));
    }
  }
  const d = new Draft(g, x0, y0, rows(
    "....TTgTTTTgTTTTT....",
    "e.TT____T_______TTT..",
    "ehT_____T_______T__W.",
    "..g_____D_______D__W.",
    "ehT_____T_______T__W.",
    "e.TT____T_______TTT..",
    "....TTgTTTTATgTTT....",
    "..........,,,........",
    "..........,,,........",
  ), "Ansgar's Promise");
  const hull = { turf: deck, area: ruin, clear: true };
  const outside = { turf: packed, clear: true };
  d.lay({
    T: { turf: TITANIUM, area: ruin, clear: true },
    g: { ...hull, objs: ["/obj/structure/girder"] },
    _: hull,
    ",": outside,
    D: { ...hull, objs: [o("/obj/machinery/door/airlock/titanium", { name: "Ansgar's Promise" })] },
    A: { ...hull, objs: [o("/obj/machinery/door/airlock/titanium", { name: "Ansgar's Promise", desc: "The dropship's side hatch. A ramp of packed snow has been built up to it." })] },
    W: { ...hull, objs: ["/obj/structure/grille", "/obj/structure/window/shuttle"] },
    e: { turf: scorch, clear: true, objs: [o("/obj/structure/shuttle/engine/propulsion/burst", { dir: WEST })] },
    h: { ...hull, objs: [o("/obj/structure/shuttle/engine/heater", { dir: WEST })] },
  });
  d.lay({
    v: [named("/obj/machinery/atmospherics/components/binary/valve", "vent valve", "The valve that dumps the heaters to the outside. It is open, and frozen open, and there is the print of a glove in the frost on the wheel.")],
    n: [named("/obj/machinery/portable_atmospherics/canister", "empty plasma canister", "The gauge reads nothing. Somebody has scratched a line under the needle, to be sure.")],
    t: ["/obj/structure/table", at("/obj/item/wrench", -6, 4), at("/obj/item/crowbar", 4, 0), at("/obj/item/tank/internals/plasma", 8, -6)],
    k: ["/obj/machinery/space_heater"],
    x: ["/obj/effect/decal/cleanable/oil"],
    b: ["/obj/structure/bed", "/obj/item/bedsheet/brown"],
    B: ["/obj/structure/bed", "/obj/item/bedsheet", named("/obj/item/toy/figure/assistant", "carved settler", "Whittled from a pine knot the first winter, when there was nothing to do but whittle.")],
    s: [o("/obj/structure/chair/comfy/shuttle", { dir: EAST })],
    S: [o("/obj/structure/chair/comfy/shuttle", { dir: WEST })],
    L: [named("/obj/structure/closet/crate/large", "colony stores"), "/obj/item/seeds/potato", "/obj/item/seeds/cabbage", "/obj/item/seeds/carrot", "/obj/item/seeds/wheat", "/obj/item/storage/firstaid/regular", "/obj/item/storage/box/survival", "/obj/item/stack/sheet/metal/fifty"],
    f: [named("/obj/structure/bonfire", "old hearth", "A ring of deck plates with ash in it, under a hole cut in the roof. They wintered in here, the first year."), "/obj/effect/decal/cleanable/ash"],
    c: ["/obj/structure/frame/computer", "/obj/item/shard"],
    C: [o("/obj/structure/frame/computer", { name: "helm" }), paper("ship's log, last page", "<i>In Sol Common.</i><br><br><b>SFS ANSGAR'S PROMISE</b><br><br>Heaters at four parts in a hundred when we broke atmosphere. We voted on the way down. I vented the rest myself once the skids were on the snow, and I held the valve open until the gauge read nothing.<br><br>A ship with fuel in her is a way back, and a way back is a thing people fight over in the third winter. Now there is no way back. There is only here.<br><br>If you are reading this and you are not one of us: the hull is ours, the fabricator is ours, and the land is nobody's. The fuel port still works. We just have no reason to feed it.<br><br><i>Capt. Ingrid Solheim</i>")],
    p: [named("/obj/effect/decal/cleanable/dirt", "bolt holes", "Four holes in the deck where the pilot's seat was. It is in the workshop now.")],
    r: ["/obj/structure/rack", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen"],
    w: ["/obj/item/stack/cable_coil/cut", "/obj/effect/decal/cleanable/robot_debris"],
    q: PELT_BROWN,
    l: [named("/obj/structure/closet/emcloset", "emptied locker", "The door is off it. The door is a sled runner now.")],
    j: [named("/obj/structure/closet/crate", "empty crate", "COLONY STORES 4 OF 9. Whatever was in it was eaten six winters ago.")],
    y: ["/obj/structure/reagent_dispensers/watertank", "/obj/effect/decal/cleanable/dirt"],
    z: ["/obj/item/stack/cable_coil/cut", "/obj/item/shard"],
    u: named("/obj/effect/decal/cleanable/dirt", "seat bolts", "Rows of bolt holes in the deck. There were forty seats. There are four."),
  }, rows(
    ".....................",
    "....vn...bBbq.Ll.....",
    "...x.z..w..u.....rc..",
    "...t.......f.....pC..",
    "...k.j...u.....s.....",
    "....xy...s.s.Sj......",
    ".....................",
    ".....................",
    ".....................",
  ), "the dropship's things");
  // Six winters of snow against her windward side
  for (let c = 3; c <= 18; c++) {
    const [x, y] = d.xy(c, 0);
    for (const dy of [1, 2]) {
      if (!isLand(g.getTurf(x, y + dy) ?? "") || (dy === 2 && prob(50))) continue;
      g.setTurf(x, y + dy, drift);
      if (prob(dy === 1 ? 60 : 25) && onlyFlora(g, x, y + dy)) add(g, x, y + dy, aDrift());
    }
  }
  // What is being taken off her, at the foot of the ramp
  d.put(13, 7, o(SLED_LOADED, { name: "loaded sled", desc: "Hull plating, unbolted and roped down for the haul to the workshop." }), o("/obj/item/stack/sheet/mineral/titanium", { amount: 8 }));
  d.put(9, 8, "/obj/item/weldingtool", "/obj/item/clothing/head/welding");
  d.put(14, 8, named("/obj/structure/reagent_dispensers/fueltank", "welding fuel", "Nearly empty. The trader brings another when the furs are good."));
  d.put(7, 7, o("/obj/item/stack/sheet/mineral/titanium", { amount: 3 }), "/obj/item/wrench");
  // The captain's grave, on the rise by the nose, where the first light comes
  const [gx, gy] = d.xy(20, 0);
  for (const [dx, dy] of [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [1, 2]]) {
    g.clearObjs(gx + dx, gy + dy);
    g.setTurf(gx + dx, gy + dy, dy === 0 ? scour : snow);
  }
  add(g, gx + 1, gy + 1, named(GRAVE_BOARD, "grave board", "A board of hull plating at the head of a mound of stones, with a captain's cap frozen to the top of it. Cut into it in Sol Common: INGRID SOLHEIM. SHE HELD THE VALVE."), "/obj/item/clothing/head/caphat");
  add(g, gx + 1, gy, named(CAIRN, "grave mound", "River stones, carried a long way and piled with care."), named("/obj/item/candle", "grave candle", "Somebody comes out here to light it."));
  add(g, gx + 2, gy, "/obj/item/reagent_containers/food/snacks/grown/poppy");
  add(g, gx, gy, o(LOG_BENCH, { dir: EAST }));
  return [x0 + 11, y0 - 1];
}

// ---- the bears' den ----
/** A den in the rock: two bears, the ore the surveyor came for, and the surveyor. His last camp is outside, and the
 *  way he was dragged in is easy to follow */
function bearDen(g: PlanetGrid, z: Zone, seed: number): At {
  const cx = rand(z.x0 + 11, z.x1 - 11);
  // The camp and the cleft are south of the cave: in a shallow zone the cave goes to the top of it
  const cy = rand(z.y0 + 13, Math.max(z.y0 + 13, z.y1 - 9));
  cave(g, cx, cy, 7, 5, denFloor, ROCK("tundra"), den, seed + 77);
  // The mouth: a cleft down the south side
  for (let y = cy - 10; y <= cy - 3; y++) {
    for (const x of [cx, cx + 1, cx + (y % 3 ? 0 : -1)]) {
      if (!g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) continue;
      g.setTurf(x, y, y > cy - 8 ? denFloor : snow);
      g.setArea(x, y, y > cy - 8 ? den : area);
    }
  }
  for (const [dx, dy, ore] of [[-6, 3, "silver"], [-7, 2, "silver"], [5, -3, "titanium"], [6, -2, "titanium"], [-4, -4, "iron"], [6, 2, "diamond"], [0, 5, "plasma"], [1, 5, "plasma"]] as const) g.setTurf(cx + dx, cy + dy, ORE_ROCK(ore, "tundra"));
  const inCave = (dx: number, dy: number, ...objs: Parameters<typeof add>[3][]) => {
    if (g.getTurf(cx + dx, cy + dy) === denFloor) add(g, cx + dx, cy + dy, ...objs);
  };
  const bear = { name: "snow bear", desc: "It was asleep. It isn't now." };
  inCave(-2, 1, o(BEAR, bear), PELT_BROWN);
  inCave(3, 0, o(BEAR, bear));
  inCave(-3, 2, named("/obj/structure/bed/dogbed", "bears' bed", "A hollow lined with pine boughs and shed fur. Two shapes are pressed into it."));
  inCave(1, -2, "/obj/effect/decal/remains/human", "/obj/item/clothing/suit/hooded/wintercoat/miner", "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/gps", "/obj/item/pickaxe/drill", "/obj/item/card/id", paper("surveyor's orders", "<b>NANOTRASEN SURVEY DIVISION</b><br><br>Plant the company's marker on open ground at Isenmark and hold it until relieved. The inhabitants have no registered claim and no standing.<br><br>You are advised that they pulled up the last one. You are further advised not to take it personally.<br><br><i>Pencilled under it:</i> Titanium in the hills east of the village. Silver too. Going in to take samples before the weather turns."));
  inCave(-4, -1, o("/obj/item/stack/sheet/bone", { amount: 3 }));
  inCave(4, 2, o("/obj/item/stack/sheet/bone", { amount: 2 }), "/obj/effect/decal/remains/human");
  inCave(2, 3, "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/effect/decal/cleanable/blood/old");
  inCave(-1, -3, "/obj/effect/decal/cleanable/blood/old", "/obj/item/flashlight/lantern");
  inCave(5, 1, o("/obj/item/stack/ore/titanium", { amount: 4 }));
  for (let y = cy - 10; y <= cy - 4; y += 2) if (isLand(g.getTurf(cx, y) ?? "")) g.add(cx, y, "/obj/effect/decal/cleanable/blood/old", { name: "drag mark", desc: "Old blood, in a long smear, going uphill." });
  // Hollis's last camp, below the cleft
  const [hx, hy] = [cx - 3, cy - 13];
  clearing(g, hx, hy, 8, 4, seed + 78, 1);
  const camp = new Draft(g, hx, hy, rows("hh......", "h.b.f.s.", "..t..c.."), "the surveyor's camp");
  camp.lay({
    h: HIDE_WALL,
    b: ["/obj/structure/bed/roller", "/obj/item/bedsheet/blue"],
    f: [named("/obj/structure/bonfire", "cold campfire", "Laid and lit and burnt out, once. Nobody came back to it.")],
    s: [SLED, named("/obj/structure/closet/crate/miningcar", "sample crate"), o("/obj/item/stack/ore/silver", { amount: 6 }), o("/obj/item/stack/ore/titanium", { amount: 8 }), "/obj/item/mining_scanner"],
    t: ["/obj/item/storage/backpack/satchel/explorer", "/obj/item/reagent_containers/food/snacks/cannedpeaches", "/obj/item/storage/box/matches"],
    c: ["/obj/item/clothing/head/soft", "/obj/item/pickaxe/mini"],
  });
  for (const [dx, dy] of [[-3, -9], [3, -9], [-5, -11], [6, -12]]) if (g.free(cx + dx, cy + dy, isLand)) g.add(cx + dx, cy + dy, DEAD, { name: "clawed pine", desc: "Dead, and the bark is off it in long strips higher than you can reach." });
  return [hx + 4, hy - 1];
}

// ---- the survey post ----
/** Nanotrasen's survey post: a prefabricated hut, given up after one winter and half under the snow since */
function surveyPost(g: PlanetGrid, z: Zone, seed: number): At {
  const [x0, y0] = spotIn(z, 21, 13);
  clearing(g, x0, y0, 21, 11, seed + 110, 2);
  const d = new Draft(g, x0, y0, rows(
    ".~~~~~~~~~~~~~~......",
    "~~WWWWWWWWWWW~.,.,...",
    "~~W___W_____W.,,,,,..",
    "~~W___W_____G,,.,,...",
    "~~W___W_____W,,,,....",
    "~~WWdWWWdWWWW,,,,,,..",
    "~~W______W__W,,,,,,,.",
    ".~G______d__W,,.,,,,.",
    ".~W______W__W,,,,,,..",
    "..WWWWAWWWWWW,,,,,...",
    ".....,,,,.,,,,..,....",
  ), "Survey Post Isenmark-2");
  const inside = { turf: deck, area: ruin, clear: true };
  d.lay({
    W: { turf: "/turf/closed/wall", area: ruin, clear: true },
    _: inside,
    G: { ...inside, objs: ["/obj/structure/grille", "/obj/structure/window/reinforced/fulltile"] },
    d: { ...inside, objs: ["/obj/machinery/door/airlock/maintenance"] },
    A: { ...inside, objs: [o("/obj/machinery/door/airlock/mining", { name: "Survey Post Isenmark-2" })] },
    ",": { turf: packed, clear: true },
    // The windward side, where a winter's snow has drifted to the eaves
    "~": { turf: drift, clear: true },
  });
  d.lay({
    b: ["/obj/structure/bed", "/obj/item/bedsheet"],
    B: ["/obj/structure/bed", "/obj/item/bedsheet/blue", named("/obj/item/photo", "photograph", "Two people in company jackets outside a prefab hut, squinting. One is holding a flag. On the back: 'Hollis and me, wk 1. Still think this is a holiday.'")],
    w: [named("/obj/structure/closet/wardrobe/mixed", "cold weather locker"), "/obj/item/clothing/suit/hooded/wintercoat/miner", "/obj/item/clothing/suit/hooded/wintercoat/miner", "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/shoes/winterboots", "/obj/item/clothing/gloves/color/black", "/obj/item/clothing/mask/gas/explorer"],
    c: ["/obj/structure/frame/computer", "/obj/item/shard"],
    t: ["/obj/structure/table", at("/obj/item/taperecorder", -6, 4), at("/obj/item/folder/blue", 6, 2), paper("post log", "<b>SURVEY POST ISENMARK-2</b><br><br>Week 1. Planted the marker. Locals watched. Nobody said anything we could understand.<br>Week 2. Marker gone. Replanted. Blizzard: forty minutes of it, and they come every half hour or so. You do not want to be outside.<br>Week 4. Marker gone. Found it in our woodpile, cut to length.<br>Week 6. Tried to buy the lake. They laughed. I think they laughed.<br>Week 9. Heater cell is flat and the generator is drinking plasma faster than the shuttle brings it. Requested relief.<br>Week 12. No relief. Hollis went into the hills for ore and hasn't come back.<br>Week 13. Closing the post. <b>Recommendation: send somebody who speaks Sol Common, or send nobody.</b>")],
    T: ["/obj/structure/table", at("/obj/item/pen", 6, 4), named("/obj/item/paper/crumpled", "crumpled form", "REQUEST FOR RELIEF, in triplicate, the third copy unsent.")],
    s: [o("/obj/structure/chair/office", { dir: NORTH })],
    F: ["/obj/structure/filingcabinet"],
    k: [named("/obj/structure/closet/crate/secure/gear", "survey equipment"), "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen", "/obj/item/gps", "/obj/item/mining_scanner", "/obj/item/stack/marker_beacon/ten", "/obj/item/storage/firstaid/regular"],
    H: ["/obj/machinery/space_heater"],
    m: ["/obj/structure/table", "/obj/machinery/microwave"],
    M: ["/obj/structure/table", at("/obj/item/storage/box/donkpockets", 0, 4), at("/obj/item/reagent_containers/food/drinks/mug/coco", 8, -6), at("/obj/item/toy/cards/deck", -8, -4)],
    h: [o("/obj/structure/chair", { dir: NORTH })],
    R: ["/obj/structure/rack", "/obj/item/storage/toolbox/emergency", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/shovel"],
    p: ["/obj/machinery/power/port_gen/pacman", o("/obj/item/stack/sheet/mineral/plasma", { amount: 5 })],
    f: [named("/obj/structure/reagent_dispensers/fueltank", "generator fuel"), "/obj/effect/decal/cleanable/oil"],
    x: ["/obj/effect/decal/cleanable/dirt"],
    // The yard
    Y: ["/obj/vehicle/ridden/atv", "/obj/item/key"],
    U: "/obj/structure/reagent_dispensers/fueltank",
    S: [named("/obj/machinery/power/solar", "frosted solar panel", "Rimed white. Isenmark's sun is a rumour for half the year.")],
    D: [named("/obj/machinery/power/tracker", "weather mast", "It is still turning to face a sun it can't see.")],
    N: [o("/obj/structure/sign/nanotrasen", { name: "SURVEY POST ISENMARK-2", desc: "PROPERTY OF NANOTRASEN. Somebody has cut a line through it with a hatchet, quite neatly." })],
    O: [named(WOODPILE, "the post's woodpile", "Pine, and in among it, lengths of aluminium pole with company paint on them.")],
    o: [named("/obj/item/stack/rods", "flagpole, cut to length", "The company's marker pole, sawn into pieces the right size for a stove. The saw cuts are very clean."), "/obj/item/stack/rods"],
    e: [named(STUMP, "empty socket", "A hole in the frozen ground, sleeved with pipe, where a marker pole stood. Twice.")],
    y: aDrift(),
    Q: SNOW_BLOCKS,
  }, rows(
    "...y....y............",
    ".y...................",
    "...b.B.c.tF....S.S...",
    ".y.....s...T.........",
    "...w...k.............",
    "...............D.....",
    "...H.mM...p..Yx..U...",
    ".y....h.x..f.........",
    "...R......x....Oo....",
    ".............N....e..",
    "...y.................",
  ), "the post's things");
  return [x0 + 7, y0 - 1];
}

// ---- the barrow ----
/** The barrow: a mound of ice with a door in it. The settlers leave it alone, and the dead in it would rather they did */
function barrow(g: PlanetGrid, z: Zone, seed: number): At {
  const [x0, y0] = spotIn(z, 21, 19);
  // The mound: old ice, bare of trees, with shards standing round it that nobody set there
  patch(g, x0 + 10, y0 + 10, 14, 12, seed + 120, (x, y, d) => {
    g.clearObjs(x, y);
    g.setArea(x, y, area);
    g.setTurf(x, y, d < 0.8 ? ice : fbm(x, y, 3, seed + 121) > 0.62 ? scour : drift);
    if (d > 0.82 && d < 0.95 && prob(22)) add(g, x, y, named(ICE_SHARD, "standing shard", "A blade of blue ice on end. There is a ring of them round the mound, evenly spaced, and no reason for them."));
  }, 0.3);
  const d = new Draft(g, x0, y0, rows(
    "......IIIIIIIII......",
    "....III_______III....",
    "...II___________II...",
    "..II___IIIIIII___II..",
    "..I___II_____II___I..",
    "..I___I_______I___I..",
    "..I___I_______I___I..",
    "..I___II_____II___I..",
    "..II___IIIdIII___II..",
    "...II___________II...",
    "....III_______III....",
    "......IIIIdIIII......",
    "........I___I........",
    "........I___I........",
    "........IIDII........",
    ".........,,,.........",
    ".........,,,.........",
    ".........,,,.........",
  ), "the barrow");
  const inside = { turf: flag, area: ruin, clear: true };
  d.lay({
    I: { turf: "/turf/closed/wall/ice", area: ruin, clear: true },
    _: inside,
    ",": { turf: flag, clear: true },
    D: { ...inside, objs: [o("/obj/structure/mineral_door/transparent/diamond", { name: "door of clear ice", desc: "A slab of ice so clear it might be glass, on a pivot of stone. It still turns." })] },
    d: { ...inside, objs: [o("/obj/structure/mineral_door/silver", { name: "inner door" })] },
  });
  const coffin = (...loot: string[]) => ["/obj/structure/closet/crate/coffin", o("/obj/effect/decal/remains/human", { color: "#72e4fa" }), ...loot];
  const guard = o("/mob/living/simple_animal/hostile/skeleton/ice", { name: "barrow guard" });
  const wight = o("/mob/living/simple_animal/hostile/skeleton/eskimo", { name: "barrow wight", desc: "One of the ones who came to look, long ago, and stayed." });
  d.lay({
    1: coffin("/obj/item/stack/sheet/mineral/silver", "/obj/item/coin/silver"),
    2: coffin("/obj/item/coin/gold", "/obj/item/coin/gold"),
    3: coffin("/obj/item/stack/sheet/mineral/diamond"),
    4: coffin("/obj/item/twohanded/bonespear", "/obj/item/coin/silver"),
    5: coffin("/obj/item/coin/silver", "/obj/item/coin/silver"),
    6: coffin("/obj/item/stack/sheet/mineral/gold"),
    A: [named("/obj/structure/fluff/iced_abductor", "sleeper in the ice", "Somebody is in there. Tall, narrow, long in the hands, laid out with care and frozen clear through. They do not look dead. They look like they are waiting.")],
    G: guard,
    i: wight,
    o: [named("/obj/structure/builders_pillar/isenmark", "pillar of blue ice", "A pillar that gives off a little light and no warmth at all. Four circles are cut into it round a fifth. The one with the six-pointed flake is worn deepest.")],
    T: [named("/obj/structure/table/wood/fancy", "bier", "A slab of dark stone with nothing on it but frost and a sheet of somebody's notes."), paper("tablet rubbing (white world)", "<i>A rubbing in charcoal, in a xenobiologist's neat hand. The last lines are not neat.</i><br><br>Four circles round a fifth, as on the green world.<br>Here the flake is cut deepest: <b>rest</b>.<br><br>Under it, rows of small figures lying down, hundreds of them, and above them the pines and the bears and the birds that walk, each drawn with a line to a figure, as if to say: <i>these are kept for these</i>.<br><br>It's a larder. The whole planet. Stocked and frozen and left for the ones asleep in here, for when they wake.<br><br>One of them moved."), "/obj/item/camera", "/obj/item/card/id"],
    s: [named("/obj/structure/statue/snow/snowlegion", "ice figure", "A shape in old ice, worn smooth. It has too many faces.")],
    h: named(ICE_SHARD, "icicle", "Hanging from the roof to the floor, as thick as an arm."),
    c: named("/obj/item/candle", "burnt-down candle", "A settler's candle, set down just inside the door and left to burn out. It is a long way from the village to bring a candle."),
    l: ["/obj/item/flashlight/lantern", named("/obj/item/clothing/neck/scarf", "frozen scarf", "Goat wool, off the elder's loom, stiff with rime. The mark worked into the end of it is the one crossed out on the Compact.")],
    r: named("/obj/effect/decal/cleanable/dirt", "worn groove", "The floor is worn in a ring round the middle chamber, a finger deep, as if by a very long time of slow walking."),
  }, rows(
    ".....................",
    ".......1.h.r.h.2.....",
    ".....r...G...G..r....",
    ".....................",
    "...3....h.A.h....4...",
    "...r.............r...",
    "...r....o...T....r...",
    "...5.............6...",
    ".....................",
    "......i..r.r..i......",
    ".........hGh.........",
    ".....................",
    ".........c.l.........",
    ".........s.s.........",
    ".....................",
    ".....................",
    "........s...s........",
    ".....................",
  ), "what is in the barrow");
  return [x0 + 10, y0 - 2];
}

// ---- the hot spring ----
/** Hot water from deep under the ice: three pools down a slope, the green things that grow nowhere else, and the
 *  shelter the settlers change in. The one warm place on Isenmark */
function hotSpring(g: PlanetGrid, z: Zone, seed: number): At {
  const cx = rand(z.x0 + 10, z.x1 - 10);
  const cy = rand(z.y0 + 9, z.y1 - 9);
  const pools: [number, number, number, number][] = [[cx, cy, 4.6, 3.4], [cx + 6, cy - 4, 2.4, 1.9], [cx - 5, cy - 5, 1.9, 1.6]];
  // Warm ground first, then stone round each pool, then the water
  patch(g, cx, cy - 1, 11, 9, seed + 130, (x, y, d) => {
    g.clearObjs(x, y);
    g.setArea(x, y, area);
    g.setTurf(x, y, d < 0.72 ? moss : fbm(x, y, 3, seed + 131) > 0.5 ? scour : snow);
    if (d < 0.7 && prob(18)) g.add(x, y, pick(["/obj/structure/flora/ausbushes/fernybush", "/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/lavendergrass", "/obj/structure/flora/ausbushes/brflowers", "/obj/structure/flora/ausbushes/leafybush"]));
    else if (d > 0.8 && prob(12)) g.add(x, y, "/obj/structure/flora/rock/icy");
  }, 0.4);
  pools.forEach(([px, py, rx, ry], i) => {
    patch(g, px, py, rx + 0.9, ry + 0.9, seed + 132 + i, (x, y) => {
      g.clearObjs(x, y);
      g.setTurf(x, y, scour);
    }, 0.3);
    patch(g, px, py, rx, ry, seed + 135 + i, (x, y) => {
      g.setTurf(x, y, spring);
      if (prob(38)) g.add(x, y, STEAM);
    }, 0.35);
  });
  // The overflow runs off south and freezes where the warmth gives out
  for (let i = 0; i < 9; i++) {
    const [x, y] = [cx + 1 + Math.round(Math.sin(i * 0.9) * 1.2), cy - 5 - i];
    if (g.getTurf(x, y) === spring || !g.inside(x, y)) continue;
    g.clearObjs(x, y);
    g.setTurf(x, y, i < 4 ? spring : ice);
    if (i < 4 && prob(50)) g.add(x, y, STEAM);
  }
  // The changing shelter, upwind
  const sx = cx - 3;
  const sy = cy + 5;
  const d = new Draft(g, sx, sy, rows("hhhhhh", "h,,,,.", ",,,,,."), "the spring shelter");
  d.lay({ h: { turf: scour, clear: true, objs: [HIDE_WALL] }, ",": { turf: scour, clear: true } });
  d.lay({
    b: LOG_BENCH,
    B: [LOG_BENCH, "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/shoes/winterboots"],
    r: ["/obj/structure/rack", "/obj/item/clothing/under/furs", "/obj/item/clothing/head/ushanka", "/obj/item/soap"],
    t: "/obj/structure/fluff/beach_towel",
    v: ["/obj/item/reagent_containers/food/drinks/bottle/vodka", "/obj/item/reagent_containers/food/drinks/mug/coco"],
    c: [named("/obj/item/candle", "offering candle", "Left on the bank by a settler, for whatever keeps the water warm."), named(CAIRN, "spring cairn", "Every stone in it was carried here by somebody who came to get warm, and left one for thanks.")],
  }, rows("......", ".bBr..", "t.v..c"), "the shelter's things");
  add(g, cx + 5, cy + 2, "/obj/structure/fluff/beach_towel");
  add(g, cx - 6, cy + 1, o("/obj/structure/chair/wood", { dir: EAST }));
  if (g.free(cx + 9, cy - 1, (t) => t === moss || isLand(t))) g.add(cx + 9, cy - 1, FOX, { name: "snow fox", desc: "It comes to the spring to drink. It is not afraid of you: nobody hunts here." });
  return [sx + 3, sy + 4];
}

// ---- the drop pod ----
/** What came down last winter: a Syndicate pod in the crater it made, its rider frozen where he sat, and what he was
 *  sent to hide, under a plate of the pod's hull a little way off where three dead pines stand together */
function dropPod(g: PlanetGrid, z: Zone, seed: number): At {
  const [x0, y0] = spotIn(z, 16, 12);
  const [cx, cy] = [x0 + 4, y0 + 6];
  patch(g, cx, cy, 7.5, 6.5, seed + 140, (x, y, dd) => {
    g.clearObjs(x, y);
    g.setArea(x, y, area);
    g.setTurf(x, y, dd < 0.5 ? scorch : dd < 0.72 ? (fbm(x, y, 2, seed + 141) > 0.45 ? earth : scorch) : dd < 0.86 ? ash : snow);
    if (dd > 0.74 && prob(26)) g.add(x, y, pick([STUMP, DEAD, STUMP, "/obj/effect/decal/cleanable/ash"]));
  }, 0.45);
  const d = new Draft(g, cx - 3, cy - 2, [".PPP..", "P___P.", "D___g,", "P___P.", ".PgP.."], "the drop pod");
  const inside = { turf: deck, area: ruin, clear: true };
  d.lay({
    P: { turf: "/turf/closed/wall/mineral/plastitanium", area: ruin, clear: true },
    _: inside,
    g: { ...inside, objs: ["/obj/structure/girder"] },
    ",": { turf: scorch, clear: true, objs: [named("/obj/item/stack/sheet/mineral/plastitanium", "torn hull plate")] },
    D: { ...inside, objs: [o("/obj/machinery/door/airlock/hatch", { name: "drop pod" })] },
  });
  d.lay({
    r: [o("/obj/structure/chair/comfy/shuttle", { dir: SOUTH }), "/obj/effect/decal/remains/human", "/obj/item/clothing/head/helmet/space/syndicate", paper("sealed orders", "<b>CYBERSUN SURVEY GROUP, EYES ONLY</b><br><br>Put down on the white world. Bury the cache where the company won't look, which is anywhere: they gave this rock up.<br><br>The <i>Long Division</i> will come for it when she has finished with the orange world. <b>The orange world is the prize.</b> The powder in its sand does things to a mind that our people would pay a fleet for, and Nanotrasen does not yet know what it is sitting next to.<br><br>Mark anything unclaimed with our colours. A claim is only a flag until somebody argues, and then it is a flag and a gun.<br><br>Do not talk to the locals. They don't speak Common anyway.")],
    k: [named("/obj/machinery/space_heater", "dead heater", "Its cell is flat. That was the last thing that went wrong.")],
    t: ["/obj/structure/table", at("/obj/item/radio/off", -6, 4), at("/obj/item/twohanded/binoculars", 6, -2)],
    s: ["/obj/structure/rack", "/obj/item/clothing/suit/space/syndicate", "/obj/item/tank/internals/emergency_oxygen", "/obj/item/tank/internals/plasma/full"],
    m: [named("/obj/item/paper/crumpled", "pencilled map", "A sketch: the crater, an arrow, 'three dead trees together, 9 paces', and a cross."), "/obj/effect/decal/cleanable/dirt"],
  }, rows("......", ".r.k..", "..m...", ".t.s..", "......"), "the pod's things");
  // The cache, where the map says
  const [kx, ky] = [x0 + 13, y0 + rand(3, 9)];
  clearing(g, kx - 1, ky - 1, 3, 3, seed + 142, 0);
  for (const [dx, dy] of [[-1, 1], [1, 1], [0, -1]]) {
    g.clearObjs(kx + dx, ky + dy);
    if (isLand(g.getTurf(kx + dx, ky + dy) ?? "")) g.add(kx + dx, ky + dy, DEAD, { name: "dead pine", desc: "One of three standing close together. There is a fresh blaze cut in the bark at shoulder height." });
  }
  g.clearObjs(kx, ky);
  g.setTurf(kx, ky, earth);
  add(g, kx, ky, named(PIT, "buried cache", "A pit under a plate of pod hull, with snow kicked over it by somebody in a hurry."), "/obj/item/claim_flag/syndicate", "/obj/item/claim_flag/syndicate", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/ammo_box/magazine/m10mm", "/obj/item/stack/spacecash/c1000", "/obj/item/storage/toolbox/syndicate", "/obj/item/encryptionkey/syndicate");
  add(g, kx + 1, ky, o("/obj/item/shovel", { name: "entrenching tool", desc: "Left standing in the snow beside the hole it dug." }));
  for (let i = 1; i < 5; i++) {
    const [x, y] = [Math.round(cx + 3 + ((kx - cx - 3) * i) / 5), Math.round(cy + ((ky - cy) * i) / 5)];
    if (isLand(g.getTurf(x, y) ?? "") && onlyFlora(g, x, y)) g.setTurf(x, y, packed);
  }
  return [cx, cy - 8];
}

// ---- small things, between ----
type Find = { w: number; h: number; make: (g: PlanetGrid, x: number, y: number) => void };
const FINDS: Find[] = [
  // A hunter's blind: blocks to lie behind, a trap set downwind
  { w: 5, h: 4, make: (g, x, y) => {
    add(g, x, y + 2, SNOW_BLOCKS);
    add(g, x + 1, y + 3, SNOW_BLOCKS);
    add(g, x + 2, y + 3, SNOW_BLOCKS);
    add(g, x + 1, y + 2, PELT_BROWN, "/obj/item/twohanded/spear", "/obj/item/reagent_containers/food/snacks/sausage");
    add(g, x + 4, y, o("/obj/item/restraints/legcuffs/beartrap", { armed: true }), "/obj/item/reagent_containers/food/snacks/meat/slab");
  } },
  // A trap line: three poles, three traps, one of them sprung on nothing
  { w: 9, h: 2, make: (g, x, y) => {
    for (const dx of [0, 4, 8]) {
      add(g, x + dx, y + 1, WAY_POLE);
      add(g, x + dx, y, dx === 4 ? "/obj/item/restraints/legcuffs/beartrap" : o("/obj/item/restraints/legcuffs/beartrap", { armed: true }));
    }
    add(g, x + 4, y, "/obj/effect/decal/cleanable/blood/old", o("/obj/item/stack/sheet/animalhide/generic", { name: "tuft of white fur", amount: 1 }));
  } },
  // A camp gone cold
  { w: 4, h: 3, make: (g, x, y) => {
    add(g, x + 1, y + 1, named("/obj/structure/bonfire", "cold campfire", "A ring of stones and a black heart. A day old, or a year: the cold keeps things."), "/obj/effect/decal/cleanable/ash");
    add(g, x, y + 1, o(LOG_BENCH, { dir: EAST }));
    add(g, x + 2, y + 2, "/obj/item/reagent_containers/food/drinks/bottle/vodka", "/obj/item/trash/can");
    add(g, x + 3, y, WOODPILE);
  } },
  // The traveller who sat down
  { w: 3, h: 3, make: (g, x, y) => {
    add(g, x + 1, y + 2, DEAD);
    add(g, x + 1, y + 1, aDrift(), "/obj/effect/decal/remains/human", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/storage/backpack/satchel/leather", "/obj/item/flashlight/lantern", paper("last page of a journal", "<i>In Sol Common, the letters getting larger and looser down the page.</i><br><br>Third day of the white. Lost the poles on the second. I can hear the fire, I swear I can hear it, people talking round it, but the wind moves it about.<br><br>Not cold now. That is a bad sign, I know it is a bad sign. I will sit a minute out of the wind under this pine and then go on.<br><br>Tell them at Holdfast: put the poles closer."));
  } },
  // The company's flag, where it was thrown
  { w: 3, h: 2, make: (g, x, y) => {
    add(g, x + 1, y, aDrift(), "/obj/item/claim_flag/nanotrasen");
    add(g, x, y + 1, named(STUMP, "stump", "Cut clean. Somebody sat on it afterwards, by the look of the snow, and had a smoke."), "/obj/item/cigbutt");
  } },
  // Foxes
  { w: 4, h: 3, make: (g, x, y) => {
    add(g, x + 1, y + 1, named("/obj/structure/flora/rock/pile/icy", "fox den", "A hollow under the stones, and the smell of fox."));
    add(g, x + 2, y + 1, FOX);
    add(g, x, y, FOX);
    add(g, x + 3, y + 2, o("/obj/item/stack/sheet/bone", { amount: 2 }), "/obj/item/reagent_containers/food/snacks/icefish");
  } },
  // Where the wood is cut
  { w: 6, h: 4, make: (g, x, y) => {
    for (const [dx, dy] of [[0, 3], [2, 2], [5, 3], [4, 0], [1, 0]]) add(g, x + dx, y + dy, STUMP);
    add(g, x + 2, y + 1, WOODPILE);
    add(g, x + 3, y + 1, o(SLED_LOADED, { name: "wood sled", desc: "Loaded with split pine and left for the morning." }), ...many("/obj/item/grown/log/tree", 5));
    add(g, x + 3, y + 2, "/obj/item/hatchet");
  } },
  // A cairn with something in it for whoever needs it
  { w: 3, h: 3, make: (g, x, y) => {
    g.setTurf(x + 1, y + 1, scour);
    add(g, x + 1, y + 1, named(CAIRN, "cache cairn", "A cairn with a hollow in the side of it. The settlers leave these a day's walk apart."), "/obj/item/storage/box/matches", "/obj/item/reagent_containers/food/snacks/sausage", "/obj/item/reagent_containers/food/snacks/sausage", "/obj/item/flashlight/flare", "/obj/item/candle");
    add(g, x + 2, y + 1, WAY_POLE);
  } },
  // A snowman, a long way from anywhere
  { w: 2, h: 2, make: (g, x, y) => add(g, x, y, named(SNOWMAN, "snowman", "Somebody built it a long way from the village. It is facing the landing field.")) },
  // A pine somebody carved
  { w: 3, h: 3, make: (g, x, y) => {
    add(g, x + 1, y + 1, o(PINE, { name: "carved pine", desc: "A face has been cut into the trunk, long-jawed and narrow, with its eyes shut. The cuts are old, and the bark has grown back round them. The settlers have been here six winters." }));
    add(g, x + 1, y, "/obj/item/candle", o("/obj/item/stack/sheet/bone", { amount: 1 }));
  } },
  // A tarn in the woods, with a hole somebody keeps open
  { w: 7, h: 6, make: (g, x, y) => {
    patch(g, x + 3, y + 2.5, 3, 2.4, x * 31 + y, (px, py) => {
      g.clearObjs(px, py);
      g.setTurf(px, py, ice);
    }, 0.4);
    g.setTurf(x + 3, y + 2, ice);
    add(g, x + 3, y + 2, "/obj/structure/ice_hole");
    add(g, x + 2, y + 2, "/obj/structure/chair/stool");
  } },
];

/** The small things: each kind once or twice, wherever there is open snow far enough from anything else */
export function discoveries(g: PlanetGrid, away: (x: number, y: number) => boolean) {
  const whole = { x0: 8, y0: 8, x1: g.w - 8, y1: 118 };
  const placed: At[] = [];
  const kinds = [...FINDS, FINDS[0], FINDS[2], FINDS[7], FINDS[7], FINDS[8], FINDS[8], FINDS[10]];
  for (const f of kinds) {
    for (let tries = 0; tries < 12; tries++) {
      const spot = findSpot(g, whole, f.w, f.h);
      if (!spot) break;
      const [x, y] = spot;
      if (!away(x, y) || placed.some(([px, py]) => Math.hypot(px - x, py - y) < 14)) continue;
      for (let yy = y; yy < y + f.h; yy++) for (let xx = x; xx < x + f.w; xx++) g.clearObjs(xx, yy);
      f.make(g, x, y);
      placed.push([x, y]);
      break;
    }
  }
}

