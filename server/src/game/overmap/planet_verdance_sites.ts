// What is out in Verdance's woods (a departure, docs/2026-12-20-space.md). Ten stretches of wild land take one site
// each, dealt out anew every round: the lander Acorn where it ploughed in, the woodcutters' camp, the ring of
// standing stones, a still pool, the meadow where the first colonists buried their dead, and smaller things: the
// homestead that burned the first winter, a hunter's hide, a ring of mushrooms, a survey cairn. The bears' cave is
// somewhere under the ridge. Trails join them to the colony's roads, and odds and ends lie between.
import { EAST, WEST } from "@vmstation/shared";
import type { Legend } from "./planet_builder";
import { ROCK, ORE_ROCK, PLANET_SIZE, cave, named, o, paper, spotIn, type Zone } from "./planet_parts";
import { Draft, at, many } from "./drafting";
import { Land, OUT, RUIN, CAVE, HOUSE, GRASS, DIRT, BOARDS, RINGSTONE, FOREST, MEADOW, GRAVEL, PATH, FIELD, WATER, SHALLOWS, LAMP, HAY, FINGERPOST, HEADSTONE, CROSS, WOODPILE, BENCH, BASKET, LILIES, STEPPING, MUSHROOMS, CART, RAIL, isWild, isWater } from "./planet_verdance_parts";
import { pick, rand, shuffle } from "../util";

const FOOD = "/obj/item/reagent_containers/food/snacks";
const CRATE = "/obj/structure/closet/crate/wooden";
const TABLE = "/obj/structure/table/wood";
const wild = (turf: string, vars?: Record<string, unknown>): Legend => ({ turf, turfVars: vars, area: OUT, clear: true });

/** A stretch of wild land, and the place on a trail that its own path sets out from */
interface Stretch extends Zone {
  from: [number, number];
}

export function sites(land: Land, ridge: (x: number) => number) {
  const { g } = land;
  const stones = (x: number, y: number) => {
    g.setTurf(x, y, SHALLOWS);
    g.add(x, y, STEPPING);
    land.keep(x, y);
  };
  // The trails the sites hang off: along the north side of the ridge both ways from the pass, out east past the farm
  // pond, and south-east from the field shed
  const north = Math.round(ridge(76)) + 9;
  land.road([[76, north], [58, north + 1], [40, north - 1], [22, north + 1], [10, north]], PATH, { wobble: 2, over: stones, alt: "path2" });
  land.road([[76, north], [94, north + 1], [112, north - 1], [129, north]], PATH, { wobble: 2, alt: "path2" });
  land.road([[118, 72], [126, 73]], PATH, { wobble: 1, alt: "path2" });
  land.road([[126, 73], [126, 80]], PATH, { wobble: 1, alt: "path2" });
  land.road([[101, 38], [109, 36], [111, 26]], PATH, { wobble: 1.5, alt: "path2" });
  land.road([[14, 70], [12, 82]], PATH, { wobble: 1.5, alt: "path2" });
  land.put(77, north + 1, named(FINGERPOST, "fingerpost", "Two boards, pointing either way along the far side of the ridge. Whatever was painted on them has weathered off, which tells you how often anyone comes."));

  const stretches: Stretch[] = shuffle([
    { x0: 7, y0: 42, x1: 25, y1: 63, from: [27, 55] },
    { x0: 7, y0: 84, x1: 26, y1: 98, from: [12, 82] },
    { x0: 7, y0: north + 3, x1: 24, y1: 133, from: [14, north] },
    { x0: 40, y0: north + 3, x1: 66, y1: 133, from: [52, north] },
    { x0: 82, y0: north + 3, x1: 106, y1: 133, from: [94, north] },
    { x0: 110, y0: north + 3, x1: 133, y1: 133, from: [120, north] },
    { x0: 119, y0: 82, x1: 134, y1: 97, from: [126, 80] },
    { x0: 100, y0: 7, x1: 132, y1: 23, from: [111, 26] },
    { x0: 114, y0: 28, x1: 133, y1: 46, from: [109, 36] },
    { x0: 121, y0: 44, x1: 134, y1: 61, from: [126, 72] },
  ]);
  const major = [lander, woodcutters, standingStones, stillPool, gravesMeadow];
  const minor = shuffle([homestead, hide, fairyRing, cairn, beeTree]);
  // The narrow stretch east of the farm pond only has room for a small thing
  const small = stretches.findIndex((z) => z.x0 === 121);
  if (small < major.length) [stretches[small], stretches[stretches.length - 1]] = [stretches[stretches.length - 1], stretches[small]];
  stretches.forEach((z, i) => {
    const site = i < major.length ? major[i] : minor[i - major.length];
    const door = site(land, z);
    land.road([door, z.from], PATH, { wobble: 1.5, over: stones, alt: "path2" });
  });
  bearCave(land, ridge);
  oddments(land);
}

/** Where a trail comes to a site: the middle of whichever side of its clearing is nearest the trail */
const side = (z: Zone, x0: number, y0: number, w: number, h: number): [number, number] => nearest(z, [x0 + (w >> 1), y0 - 2], [x0 + (w >> 1), y0 + h + 1], [x0 - 2, y0 + (h >> 1)], [x0 + w + 1, y0 + (h >> 1)]);
/** The ground a site is cleared to: what grows there already stays, and rock and water become this */
const soft = (land: Land, fallback: string) => (x: number, y: number) => {
  const t = land.g.getTurf(x, y)!;
  return isWild(t) ? t : fallback;
};
/** The one of these places nearest the trail */
const nearest = (z: Zone, ...points: [number, number][]): [number, number] => {
  const from = (z as Stretch).from ?? [70, 70];
  return points.reduce((a, b) => (Math.hypot(a[0] - from[0], a[1] - from[1]) <= Math.hypot(b[0] - from[0], b[1] - from[1]) ? a : b));
};

// ---- the lander ----
/** NTSV Acorn: she came in from the west with nothing in her heaters, ploughed a furrow and stopped. Her crew camped
 *  beside her until they didn't */
function lander(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 15, 9);
  land.clear(x0, y0, 15, 9, soft(land, GRASS));
  const hull = "/turf/closed/wall/mineral/titanium";
  const deck: Legend = { turf: "/turf/open/floor/planetary/terran_pad", turfVars: { name: "deck plating", desc: "A lander's deck, buckled along the keel." }, area: RUIN, clear: true };
  const scorch = wild(DIRT, { name: "scorched earth", desc: "Ploughed up and burned black, years ago. Grass is only now coming back at its edges." });
  const d = new Draft(land.g, x0, y0, [
    "               ",
    "ee     xXXXXX  ",
    "eeee  E------W ",
    " eeeeeEx-----XW",
    "eeee  E------W ",
    "ee  e  XXDXxX  ",
    "       cceec   ",
    "      ccccec   ",
    "               ",
  ], "the lander Acorn");
  d.lay({
    X: { turf: hull, area: RUIN, clear: true },
    x: { ...deck, objs: ["/obj/structure/girder"] },
    W: { ...deck, objs: ["/obj/structure/grille/broken", "/obj/item/shard"] },
    "-": deck,
    E: { ...deck, objs: [o("/obj/structure/shuttle/engine/heater", { dir: WEST, name: "engine heater", desc: "The gauge on it reads empty. It read empty on the way down, too." })] },
    D: { ...deck, objs: [o("/obj/machinery/door/airlock/external", { name: "lander hatch" })] },
    e: scorch,
    c: wild(PATH),
  });
  d.lay({
    // The cockpit: she never left her seat
    P: [o("/obj/structure/chair/comfy/shuttle", { dir: EAST }), "/obj/effect/decal/remains/human", "/obj/item/clothing/head/helmet/space/eva", paper("black box transcript", "<b>NTSV ACORN, SURVEY LANDER, FLIGHT RECORDER</b><br><br>...heaters reading empty on the way down, repeat, <i>empty</i>. We burned everything braking. Nobody told us lifting off a planet costs three times what a dock does.<br><br>Day 3. Air is good. Water is good. There is nothing to put in the heaters and the nearest plasma is a world away.<br><br>Day 11. Oduya found worked stone in the woods north of here. Laid in a ring. Not ours, and older than the trees on it.<br><br>Day 30. Bears.<br><br>Day 31. To whoever finds this: <b>check your fuel before you land.</b> And leave the stones alone.")],
    C: named("/obj/structure/frame/computer", "dead helm", "The lander's flight console, cracked across. A dial under the glass still points at EMPTY."),
    b: ["/obj/structure/bed", "/obj/item/bedsheet/brown"],
    B: ["/obj/structure/bed", "/obj/effect/decal/cleanable/cobweb"],
    r: ["/obj/structure/rack", "/obj/item/tank/internals/emergency_oxygen/empty", "/obj/item/tank/internals/plasma/empty", "/obj/item/clothing/suit/space/eva"],
    l: [named("/obj/structure/closet/crate", "survey stores"), "/obj/item/gps", "/obj/item/t_scanner/adv_mining_scanner/lesser", "/obj/item/storage/box/donkpockets", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/stack/sheet/mineral/titanium"],
    w: ["/obj/effect/decal/cleanable/cobweb"],
    s: ["/obj/effect/decal/cleanable/ash", "/obj/item/stack/rods"],
    // The engine she shed on the way in
    T: [o("/obj/structure/shuttle/engine/propulsion/burst", { dir: WEST, name: "torn-off thruster", desc: "It came off when she hit, and went on a little way by itself.", anchored: false })],
    a: "/obj/effect/decal/cleanable/ash",
    g: ["/obj/structure/girder/displaced"],
    // The camp her crew made
    f: named("/obj/structure/bonfire", "cold fire", "A ring of stones and wet ash. Nobody has lit it in fifteen years."),
    k: ["/obj/item/bedsheet/brown", at("/obj/item/reagent_containers/food/drinks/flask", 6, -4)],
    j: BENCH,
    q: [named(CRATE, "ration crate"), ...many(`${FOOD}/donkpocket`, 2), "/obj/item/reagent_containers/glass/bottle", "/obj/item/reagent_containers/glass/bottle"],
    v: ["/obj/item/shovel", paper("torn page", "...buried him by the others' meadow, because Reyes says the ground by the ship is poisoned and Reyes is usually right.<br><br>Oduya has gone north again to draw her stones. She says they are a map. I say a map of what, and she says <i>of here, and three other places.</i>")],
  }, [
    "               ",
    "a              ",
    ".a.a   wb.bl.  ",
    " T.a.a  s...CP ",
    "a.a.   rB..... ",
    ".a  g          ",
    "       jf.kq   ",
    "      v..j..   ",
    "               ",
  ], "the lander's wreckage");
  return side(z, x0, y0, 15, 9);
}

// ---- the woodcutters' camp ----
function woodcutters(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 13, 9);
  land.clear(x0, y0, 13, 9, soft(land, GRASS));
  const d = new Draft(land.g, x0, y0, [
    "ggggggggggggg",
    "g#####ggggggg",
    "g#___=ggeeegg",
    "g#___#geeeeeg",
    "g##D##geeeeeg",
    "ggpppgggeeegg",
    "ggggtgggggggg",
    "ggggttttggggg",
    "ggggggggggggg",
  ], "the woodcutters' camp");
  d.lay({
    "#": { turf: "/turf/closed/wall/mineral/wood", area: HOUSE, clear: true },
    "=": { turf: BOARDS, area: HOUSE, clear: true, objs: ["/obj/structure/window/fulltile"] },
    D: { turf: BOARDS, area: HOUSE, clear: true, objs: [o("/obj/structure/mineral_door/wood", { name: "woodcutter's hut" })] },
    _: { turf: BOARDS, area: HOUSE, clear: true },
    p: wild(BOARDS, { name: "porch" }),
    g: { area: OUT },
    e: wild(PATH, { name: "sawdust", desc: "Trodden earth, pale with sawdust and chips.", iconState: "path2" }),
    t: wild(PATH),
  });
  d.lay({
    s: "/obj/structure/flora/stump",
    S: [named("/obj/structure/flora/stump", "chopping block", "A stump with a thousand cuts in the top of it."), at("/obj/item/hatchet", 2, 6)],
    w: WOODPILE,
    l: [at("/obj/item/grown/log", -6, 4), at("/obj/item/grown/log", 4, -2), at("/obj/item/grown/log", 0, 8)],
    L: [at("/obj/item/grown/log", 0, 0), at("/obj/item/grown/log", 6, 6)],
    f: "/obj/structure/bonfire/prelit",
    j: BENCH,
    C: [CART, at("/obj/item/grown/log", 0, 8), at("/obj/item/grown/log", 3, 5)],
    h: [TABLE, at("/obj/item/twohanded/fireaxe", 0, 2), at("/obj/item/stack/sheet/mineral/wood", -6, -4, { amount: 12 })],
    k: [at("/obj/item/reagent_containers/glass/bucket/wooden", -4, 0), at("/obj/item/reagent_containers/food/drinks/mug/coco", 8, 4)],
    // Inside the hut
    q: ["/obj/structure/bed", "/obj/item/bedsheet/brown"],
    T: [TABLE, at("/obj/item/flashlight/lantern", -6, 4), at(`${FOOD}/store/bread/plain`, 5, 0), paper("tally stick notes", "Oak for the mill's pit wheel: 2 lengths, seasoned. <i>Oak</i>, the miller says, underlined.<br>Coffin boards for the chapel, 1 more set, though nobody is ill.<br><br>We do not cut north of the ridge. The trees up there are older than they should be for their girth, and the saw comes back blunt.")],
    c: [named(CRATE, "woodcutters' box"), "/obj/item/hatchet", "/obj/item/clothing/gloves/botanic_leather", "/obj/item/clothing/head/hardhat", "/obj/item/storage/firstaid/regular", "/obj/item/reagent_containers/food/drinks/beer"],
    p: LAMP,
    x: "/obj/structure/flora/ausbushes/fernybush",
  }, [
    "s.....w...s..",
    ".        ww.s",
    ". qT.   lS.. ",
    ". ..c   .hL. ",
    ".       ..l..",
    ".p...j..... s",
    "s....fk.C....",
    "....j........",
    ".x....s....x.",
  ], "the camp's things");
  return side(z, x0, y0, 13, 9);
}

// ---- the standing stones ----
function standingStones(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 13, 13);
  land.clear(x0, y0, 13, 13, soft(land, GRASS));
  const flag = (objs: Legend["objs"] = []): Legend => ({ turf: RINGSTONE, area: OUT, clear: true, objs });
  const stone = named("/obj/structure/builders_pillar/verdance", "standing stone", "A slab of pale stone twice your height, cut square and set upright. The carving on it has weathered to a suggestion: four circles, and lines between them.");
  const d = new Draft(land.g, x0, y0, [
    "     S.S     ",
    "   S.....S   ",
    "  ..,,,,,..  ",
    " S.,,___,,.S ",
    " .,,_____,,. ",
    "S.,___A___,.S",
    " .,,_____,,. ",
    " S.,,___,,.F ",
    "  ..,,_,,..  ",
    "   S.._..S   ",
    "     ._.     ",
    "    m._.m    ",
    "     ._.     ",
  ], "the standing stones");
  d.lay({
    S: { ...wild(GRASS), objs: [stone] },
    F: { ...wild(GRASS), objs: [named("/obj/structure/flora/rock/pile/largejungle", "fallen stone", "One of the ring, on its face in the grass. The moss on it is the same age as the moss on the others. It fell a very long time ago, and nothing has grown over the ring since.")] },
    m: { ...wild(GRASS), objs: [named("/obj/structure/flora/rock/jungle", "marker stone", "A lesser stone, waist high, one of a pair either side of the way in.")] },
    ",": flag(),
    _: flag(),
    A: flag([named("/obj/structure/table/wood/fancy", "altar stone", "A block of the same pale stone, worn into a hollow on top by more hands than this world has ever held."), paper("tablet rubbing (green world)", "<i>A rubbing in charcoal, taken from the altar stone.</i><br><br>Four circles round a fifth.<br>The first is drawn with a leaf in it: <b>bread</b>.<br>The second with a six-pointed flake: <b>rest</b>.<br>The third with a flame that has no fuel under it: <b>breath</b>.<br>The fourth with an open eye: <b>sight</b>.<br><br>Under the eye, cut deeper than the rest, a long thing with a round mouth, and a small figure standing on its back."), "/obj/item/stack/sheet/mineral/silver"]),
  });
  d.lay({
    // What the colonists have left here, not all of them admitting it
    c: [at("/obj/item/candle", -6, 2), at("/obj/item/candle", 6, -2)],
    f: "/obj/structure/flora/ausbushes/ppflowers",
    w: [at(`${FOOD}/grown/wheat`, 0, 0), at("/obj/item/coin/silver", 8, -6)],
    e: [named("/obj/structure/easel", "surveyor's easel", "Left standing where she drew from. The canvas rotted off it years ago."), at("/obj/item/pen", 6, -8)],
    b: "/obj/structure/flora/ausbushes/fernybush",
    x: "/obj/structure/flora/ausbushes/sparsegrass",
    y: "/obj/structure/flora/ausbushes/ywflowers",
  }, [
    "             ",
    "      b      ",
    "   f     y   ",
    "    x        ",
    "         x   ",
    "     c w     ",
    "   y         ",
    "       x     ",
    "   e      f  ",
    "             ",
    "             ",
    "             ",
    "             ",
  ], "the offerings");
  return side(z, x0, y0, 13, 13);
}

// ---- the still pool ----
/** A pool the river doesn't reach, deep in the middle, with a flat rock to sit on and a way across */
function stillPool(land: Land, z: Zone): [number, number] {
  const { g, seed } = land;
  const [x0, y0] = spotIn(z, 15, 11);
  const cx = x0 + 7;
  const cy = y0 + 5;
  land.clear(x0, y0, 15, 11, soft(land, GRASS));
  for (let y = y0; y < y0 + 11; y++) {
    for (let x = x0; x < x0 + 15; x++) {
      const d = ((x - cx) / 6.2) ** 2 + ((y - cy) / 4.2) ** 2 + (((x * 31 + y * 17 + seed) % 7) / 7 - 0.5) * 0.25;
      if (d < 0.5) g.setTurf(x, y, WATER, { name: "still pool", desc: "Dark, cold and deeper than a pool this size should be." });
      else if (d < 1) g.setTurf(x, y, SHALLOWS);
      else if (d < 1.35) g.setTurf(x, y, (x + y) % 3 ? GRAVEL : GRASS);
      if (d < 1 && d >= 0.5 && Math.random() < 0.22) g.add(x, y, pick([LILIES, LILIES, "/obj/structure/flora/ausbushes/reedbush"]));
      if (d >= 1 && d < 1.5 && Math.random() < 0.3) g.add(x, y, "/obj/structure/flora/ausbushes/reedbush");
    }
  }
  // Stepping stones across the narrow end, and the things somebody left on the bank
  for (let x = x0; x < x0 + 15; x++) if (isWater(g.getTurf(x, cy + 3)!)) {
    g.clearObjs(x, cy + 3);
    g.setTurf(x, cy + 3, SHALLOWS);
    g.add(x, cy + 3, STEPPING);
  }
  const bank = (dx: number, dy: number, ...objs: (string | { type: string; vars?: Record<string, unknown> })[]) => {
    const x = cx + dx;
    const y = cy + dy;
    if (isWater(g.getTurf(x, y)!)) g.setTurf(x, y, GRAVEL);
    g.clearObjs(x, y);
    for (const ob of objs) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
  };
  bank(-6, -4, named("/obj/structure/flora/rock/pile/largejungle", "sitting rock", "Flat on top and warm in the afternoon. Somebody has scratched a tally into it: forty-one fish, and then a gap, and then one more."));
  bank(-5, -5, BENCH);
  bank(-4, -5, at("/obj/item/reagent_containers/glass/bucket/wooden", -4, 2), at(`${FOOD}/carpmeat`, 8, -4));
  bank(6, -4, named("/obj/structure/flora/tree/jungle/small", "willow", "It leans out over the water as though it had dropped something in."));
  bank(5, 5, BASKET, at("/obj/item/clothing/shoes/sandal", 0, -8));
  bank(4, 5, at("/obj/item/bedsheet/yellow", 0, 0), at("/obj/item/reagent_containers/food/drinks/bottle/wine", 8, 4), paper("note under a stone", "Same time next rest day. Don't tell the mayor. Don't tell the <i>miller</i>, he tells the mayor."));
  for (const [dx, dy] of [[-2, 1], [2, -1], [0, 2]]) if (g.getTurf(cx + dx, cy + dy) === SHALLOWS) g.add(cx + dx, cy + dy, "/mob/living/simple_animal/hostile/retaliate/frog");
  g.add(cx, cy, "/mob/living/simple_animal/hostile/carp", { name: "the old pike", desc: "As long as your leg and older than the colony. It has been hooked forty-one times.", faction: ["neutral"], wander: 0 });
  return nearest(z, [cx, y0 - 1], [cx, y0 + 11], [x0 - 1, cy], [x0 + 15, cy]);
}

// ---- the meadow with the graves ----
function gravesMeadow(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 11, 9);
  land.clear(x0, y0, 11, 9, (x, y) => (Math.hypot((x - x0 - 5) / 6.4, (y - y0 - 4) / 5.2) < 1 ? MEADOW : soft(land, MEADOW)(x, y)));
  const grave = (who: string, marker = HEADSTONE): Legend => ({ area: OUT, objs: [named(marker, "grave marker", `A river stone set on end by people who had other things to do and did this first. Scratched on it: ${who}`)] });
  const d = new Draft(land.g, x0, y0, [
    "mmmmmmmmmmm",
    "mmmmmmmmmmm",
    "mm1mm2mm3mm",
    "mmemmemmemm",
    "mmmmmmmmmmm",
    "mmmmmmmmmmm",
    "mmmmtttmmmm",
    "mmmmmtmmmmm",
    "mmmmmtmmmmm",
  ], "the graves in the meadow");
  d.lay({
    m: { area: OUT },
    t: wild(PATH),
    e: wild(FIELD, { name: "grave", desc: "A mound the length of a person, sunk a little in the middle, with flowers that somebody planted and that have since seeded themselves." }),
    1: grave("OLUWASEUN ODUYA, SURVEYOR. SHE FOUND THE STONES."),
    2: grave("TOMAS REYES, FIRST MAYOR. THE FIRST WINTER."),
    3: grave("UNKNOWN. CAME DOWN IN THE LANDER.", CROSS),
  });
  d.lay({
    p: "/obj/structure/flora/ausbushes/ppflowers",
    y: "/obj/structure/flora/ausbushes/ywflowers",
    b: "/obj/structure/flora/ausbushes/brflowers",
    j: BENCH,
    T: named("/obj/structure/flora/tree/jungle/small", "rowan", "Planted at the head of the graves the first spring. It has berries the birds won't touch."),
    c: [at("/obj/item/candle", 0, 0)],
    s: [at("/obj/item/twohanded/binoculars", 0, 0), paper("left on the surveyor's grave", "They still argue about your stones. I drew them again this year. There are more lines on the fourth one than in your drawing, and I do not think you drew it wrong.")],
    h: [at("/obj/item/clothing/head/hardhat", 0, 4)],
    r: RAIL,
  }, [
    "     T     ",
    " y p   b y ",
    "  .  .  .  ",
    "  s  h  c  ",
    " p b y p b ",
    "           ",
    "  j     j  ",
    " b       y ",
    "           ",
  ], "the flowers on the graves");
  return side(z, x0, y0, 11, 9);
}

// ---- smaller things ----
/** The first homestead: it burned in the first winter, and nobody built on the spot again */
function homestead(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 9, 8);
  land.clear(x0, y0, 9, 8, soft(land, GRASS));
  const burnt: Legend = { turf: GRAVEL, turfVars: { name: "ash and cinders", desc: "A floor, once. What the fire left of it has been rained on for fifteen years.", color: "#9c9590" }, area: RUIN, clear: true };
  const d = new Draft(land.g, x0, y0, [
    "ggggggggg",
    "g#x##x#gg",
    "g#____xgg",
    "gx_____gg",
    "g#____#gg",
    "g#x_#x#gg",
    "ggggeeggg",
    "ggggggggg",
  ], "the burnt homestead");
  d.lay({
    "#": { turf: "/turf/closed/wall/mineral/wood", turfVars: { name: "charred wall", color: "#9a8a80" }, area: RUIN, clear: true },
    x: { ...burnt, objs: ["/obj/structure/barricade/wooden/crude"] },
    _: burnt,
    g: { area: OUT },
    e: wild(PATH),
  });
  d.lay({
    H: named("/obj/structure/fireplace", "chimney breast", "The one thing that didn't burn, since it was what did the burning."),
    a: "/obj/effect/decal/cleanable/ash",
    b: ["/obj/structure/bed", "/obj/effect/decal/cleanable/ash"],
    t: [named("/obj/structure/table/wood", "scorched table"), at("/obj/item/reagent_containers/glass/bowl", 0, 2)],
    d: [at("/obj/item/toy/plush/carpplushie", 0, 0), paper("child's drawing", "<i>Crayon, browned at the edges.</i> A house with smoke coming out of the chimney. Four people. A very big tree. In the corner, in an adult's hand: <b>Tillerman's Rest, first autumn.</b>")],
    w: "/obj/effect/decal/cleanable/cobweb",
    s: "/obj/structure/flora/ausbushes/fernybush",
    k: [named(CRATE, "root cellar hatch", "A trapdoor that outlived the house. There's still something in it."), "/obj/item/reagent_containers/food/drinks/bottle/wine", "/obj/item/seeds/pumpkin", "/obj/item/seeds/tower", "/obj/item/coin/gold"],
    f: "/obj/structure/flora/ausbushes/ppflowers",
  }, [
    "    f    ",
    "         ",
    "  wHa.   ",
    "  b.t.a  ",
    "  a.d.   ",
    "   .     ",
    " s  .. k ",
    "         ",
  ], "what's left of the homestead");
  return side(z, x0, y0, 9, 8);
}

/** A hunter's hide at the edge of the trees */
function hide(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 7, 6);
  land.clear(x0, y0, 7, 6, soft(land, FOREST));
  const d = new Draft(land.g, x0, y0, [
    ".......",
    ".ww.w..",
    ".w__...",
    ".w__...",
    "...e...",
    ".......",
  ], "the hunter's hide");
  d.lay({
    w: { turf: PATH, area: OUT, clear: true, objs: [named("/obj/structure/barricade/wooden/crude", "hide wall", "Branches woven between stakes, with a slot at eye height.")] },
    _: wild(PATH, { name: "trodden earth" }),
    e: wild(PATH),
  });
  d.lay({
    s: [named("/obj/structure/rack", "game rack"), `${FOOD}/meat/slab`, `${FOOD}/meat/slab`, "/obj/item/stack/sheet/animalhide/generic"],
    b: ["/obj/item/bedsheet/brown", at("/obj/item/twohanded/spear", 4, 4)],
    t: "/obj/item/restraints/legcuffs/beartrap",
    f: named("/obj/structure/bonfire", "smoking fire", "Banked low under green wood, to cure what hangs over it."),
    k: [at("/obj/item/kitchen/knife", 0, 0), at("/obj/item/reagent_containers/food/drinks/flask", 8, 4), paper("hunter's count", "Foxes: plenty, and too clever.<br>Bears: three now. The big one has a white ear.<br><br>Found a snare of mine pulled up and laid on the path with the loop cut. Cut <i>clean</i>. Bears don't carry knives and nobody in the colony comes out this far.")],
    T: "/obj/structure/target_stake",
  }, [
    "      t",
    "       ",
    "  bk   ",
    "  s.  T",
    "    f  ",
    " t     ",
  ], "the hide's things");
  return side(z, x0, y0, 7, 6);
}

/** A ring of mushrooms round a stone nobody set there */
function fairyRing(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 7, 7);
  land.clear(x0, y0, 7, 7, soft(land, FOREST));
  const d = new Draft(land.g, x0, y0, [
    "..mmm..",
    ".m...m.",
    "m.....m",
    "m..S..m",
    "m.....m",
    ".m...m.",
    "..m.m..",
  ], "the mushroom ring");
  d.lay({
    m: { ...wild(FOREST), objs: [MUSHROOMS] },
    S: { turf: RINGSTONE, area: OUT, clear: true, objs: [named("/obj/structure/flora/rock/jungle", "small pale stone", "The same stone as the ring in the woods, a hand high, sunk in the moss. Nothing grows inside the circle of mushrooms but the mushrooms."), at("/obj/item/coin/silver", 8, -8), at("/obj/item/reagent_containers/food/snacks/grown/mushroom/glowshroom", -8, -6)] },
  });
  return side(z, x0, y0, 7, 7);
}

/** The survey's cairn, on the highest dry ground they could find */
function cairn(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 5, 5);
  land.clear(x0, y0, 5, 5, (x, y) => (Math.hypot(x - x0 - 2, y - y0 - 2) < 2.3 ? GRAVEL : soft(land, GRASS)(x, y)));
  land.put(x0 + 2, y0 + 2, named("/obj/structure/flora/rock/pile/largejungle", "survey cairn", "Stones piled chest high round a steel stake. A plate on the stake: NT SURVEY, VERDANCE, DATUM 1. Somebody has scratched under it: WE WERE HERE FIRST. Somebody else has scratched under that: NO."));
  land.put(x0 + 1, y0 + 2, "/obj/item/beacon");
  land.put(x0 + 3, y0 + 1, named(CRATE, "survey cache"), "/obj/item/gps", "/obj/item/twohanded/binoculars", "/obj/item/flashlight/flare", "/obj/item/storage/box/donkpockets", "/obj/item/claim_flag/nanotrasen");
  land.put(x0 + 3, y0 + 3, BENCH);
  return side(z, x0, y0, 5, 5);
}

/** A hollow tree the wild bees have, and what the colony's beekeeper left there to tempt a swarm */
function beeTree(land: Land, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 6, 6);
  land.clear(x0, y0, 6, 6, soft(land, MEADOW));
  land.put(x0 + 3, y0 + 3, named("/obj/structure/flora/tree/jungle", "bee tree", "Hollow from the fork down, and humming. Honey has run out of a split in the bark and set like amber."));
  land.put(x0 + 1, y0 + 2, "/obj/structure/beebox/premade/random");
  land.put(x0 + 4, y0 + 1, named(CRATE, "bait hive"), "/obj/item/honey_frame", "/obj/item/reagent_containers/honeycomb", "/obj/item/clothing/head/beekeeper_head");
  for (const [dx, dy] of [[0, 4], [2, 1], [5, 3], [1, 5], [4, 5]]) land.g.add(x0 + dx, y0 + dy, pick(["/obj/structure/flora/ausbushes/ppflowers", "/obj/structure/flora/ausbushes/ywflowers", "/obj/structure/flora/ausbushes/lavendergrass"]));
  land.g.add(x0 + 2, y0 + 4, "/mob/living/simple_animal/butterfly");
  return side(z, x0, y0, 6, 6);
}

// ---- the bears ----
/** A cave under the ridge's south face, its mouth looking down at the colony. Gold in the back wall is why anyone
 *  goes in */
function bearCave(land: Land, ridge: (x: number) => number) {
  const { g, seed } = land;
  const cx = pick([rand(46, 60), rand(80, 90), rand(120, 127)]);
  const cy = Math.round(ridge(cx)) + 1;
  cave(g, cx, cy, 6, 3, DIRT, ROCK("terran"), CAVE, seed + 31);
  // The mouth: down through the south face
  let y = cy - 3;
  for (; y > cy - 12 && !(isWild(g.getTurf(cx, y)!) || g.getTurf(cx, y) === PATH); y--) {
    for (const x of [cx, cx + 1]) {
      g.clearObjs(x, y);
      g.setTurf(x, y, y > cy - 5 ? DIRT : GRAVEL);
      g.setArea(x, y, y > cy - 5 ? CAVE : OUT);
    }
  }
  land.keepBox(cx - 8, cy - 8, 17, 14, 0);
  for (const dx of [-2, -1, 0, 1, 2]) if (g.getTurf(cx + dx, cy + 3)?.startsWith("/turf/closed/mineral")) g.setTurf(cx + dx, cy + 3, ORE_ROCK("gold", "terran"));
  g.setTurf(cx - 5, cy + 1, ORE_ROCK("silver", "terran"));
  g.add(cx - 2, cy + 1, "/mob/living/simple_animal/hostile/bear", { name: "brown bear", desc: "It lives here. You don't." });
  g.add(cx + 3, cy, "/mob/living/simple_animal/hostile/bear", { name: "brown bear", desc: "It lives here. You don't." });
  g.add(cx + 1, cy - 1, "/obj/effect/decal/remains/human");
  g.add(cx + 1, cy - 1, "/obj/item/pickaxe");
  g.add(cx + 1, cy - 1, "/obj/item/storage/bag/ore");
  g.add(cx + 1, cy - 2, "/obj/item/paper", { name: "prospector's note", info: "Gold in the back wall, and a seam of something that sparkles. The mayor says nobody goes alone. The mayor isn't getting a share." });
  g.add(cx - 3, cy, HAY, { name: "bear's bed", desc: "Bracken and dry grass, trodden into a hollow the size of a cart.", density: false });
  g.add(cx - 4, cy - 1, "/obj/effect/decal/remains/xeno");
  g.add(cx + 4, cy + 1, `${FOOD}/carpmeat`);
  g.add(cx + 2, cy + 1, "/obj/item/flashlight/lantern");
  g.add(cx - 1, cy - 1, "/obj/item/stack/ore/gold", { amount: 3 });
  // Outside: the sign, and what the last visitor dropped running
  land.put(cx + 2, y, o("/obj/structure/sign/warning/securearea", { name: "BEARS", desc: "Painted on a board in red, by someone in a hurry." }));
  land.put(cx - 1, y - 1, at("/obj/item/clothing/shoes/workboots", 0, 0));
  land.put(cx - 1, y + 1, named("/obj/structure/flora/stump", "clawed stump", "Raked from as high as you can reach down to the roots."));
  land.road([[cx, y], [cx + (cx < 72 ? 6 : -6), y - 4], [72, 100]], PATH, { wobble: 1.5, alt: "path2" });
}

// ---- odds and ends ----
/** Small things to find between the sites: each on a wild tile somewhere, a different scatter every round */
function oddments(land: Land) {
  const { g } = land;
  const finds: (() => (string | { type: string; vars?: Record<string, unknown> })[])[] = [
    () => [named("/obj/structure/flora/stump", "notched stump", "Somebody has cut a tally in it: five strokes and a bar, over and over."), at("/obj/item/hatchet", 2, 8)],
    () => ["/obj/item/restraints/legcuffs/beartrap"],
    () => [BASKET, MUSHROOMS],
    () => [named("/obj/structure/flora/rock/pile", "little cairn", "Three stones, one on another. A way-mark, for somebody who knew the way.")],
    () => ["/obj/effect/decal/remains/human", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/emergency_oxygen/empty"],
    () => [at("/obj/item/clothing/shoes/workboots", 0, 0)],
    () => [at("/obj/item/honey_frame", 0, 0), "/obj/structure/flora/ausbushes/ppflowers"],
    () => [named(CRATE, "weathered crate", "Company stencil, mostly gone. It fell off something, a long time ago."), "/obj/item/stack/sheet/metal/twenty", "/obj/item/flashlight/flare", "/obj/item/reagent_containers/food/drinks/flask"],
    () => [at(`${FOOD}/egg`, -4, 0), at(`${FOOD}/egg`, 4, 2), named("/obj/structure/flora/ausbushes/grassybush", "nest", "A bowl of woven grass in the brush.")],
    () => [named(FINGERPOST, "old survey stake", "A stake with a number burned into it. The first survey drove one every thousand paces and gave up after forty.")],
    () => [at("/obj/item/twohanded/spear", 0, 0), "/obj/effect/decal/cleanable/blood/old"],
    () => [BENCH, at("/obj/item/reagent_containers/food/drinks/flask", 6, 8)],
    () => [named("/obj/structure/flora/tree/jungle/small", "carved tree", "Cut into the bark, grown wide with the years: T.R. + O.O. and under it, cut later and neater, a ring of small circles.")],
    () => [at("/obj/item/coin/silver", 0, 0), named("/obj/structure/flora/rock/jungle", "pale stone", "The ring's stone, a lump of it, a long way from the ring.")],
    () => ["/obj/structure/flora/stump", at("/obj/item/grown/log", 6, -4), at("/obj/item/grown/log", -4, 4)],
    () => [named(HAY, "forgotten hay", "A bale that fell off the cart and was never worth going back for."), "/mob/living/simple_animal/mouse"],
  ];
  for (const find of shuffle(finds).slice(0, 12)) {
    for (let tries = 0; tries < 200; tries++) {
      const x = rand(7, PLANET_SIZE - 7);
      const y = rand(7, PLANET_SIZE - 7);
      if (!isWild(g.getTurf(x, y)!) || land.kept(x, y) || g.objsAt(x, y).length) continue;
      // Not in sight of the green: these are for whoever goes looking
      if (Math.hypot(x - 72, y - 70) < 34) continue;
      land.put(x, y, ...find());
      break;
    }
  }
}
