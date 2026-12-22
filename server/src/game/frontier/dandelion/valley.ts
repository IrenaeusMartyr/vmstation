// The valley the Dandelion carries (a departure, docs/2026-12-21-frontier.md): seventy-seven tiles of ground from one
// painted sky to the other. A road comes in at each side to a green with a bandstand on it. The hall is north of the
// green, the school, the barn, the bakery and the shop to the east, the tavern and the smithy south of them, and the
// meeting house, the clinic and most of the cottages along the south road. A river rises under the hill where the
// graves are, goes round the wood and under two bridges to the mill pond, and is let down a sluice and pumped back.
import { fbm, valueNoise } from "../../overmap/planet_builder";
import { BASKET, BENCH, BOAT, CART, FINGERPOST, GATE, HAY, LILIES, MUSHROOMS, RAIL, SCARECROW, SUNDIAL, TROUGH, WOODPILE } from "../../overmap/planet_verdance_parts";
import { A, EAST, FR, NORTH, NOTE, SOUTH, WEST, armchair, at, bed, box, crate, cupboard, glass, lampOn, many, mug, named, o, plant, rack, seedsOf, snack, table, tea, with_, wood, type Mark, type Obj } from "./common";
import { airlock, cottageDoor } from "./doors";
import { dice, DIRS, along, type Keel, type Spot } from "./kit";
import { APPLE, BANDROOF, BANK, BEAN, BED, BELL, BIRCH, BLOSSOM, BOARDS, BUNTING, CABBAGE, CARROT, CLOCKLAMP, COBBLE, DESK, DRAWERS, FIELD, FIR, FIRST_STONE, FLAGS, FOREST, GRASS, GRAVE, GRAVEL, HOUSEWALL, LINE_L, LINE_M, LINE_N, LINE_R, LOAVES, MEADOW, MILLSTONES, MILLWHEEL, MOWN, NOTICE, OAK, OILED, OVEN, PALE, PATH, POND, POST, PUMP, RAIL_H, RAIL_V, SIGNS, SKEP, SKYLAMP, SLATE_L, SLATE_R, SQUASH, STREAM, SUNFLOWER, THICKET, WHEAT, type Room } from "./parts";
import { PEOPLE } from "./people";
import { far, H, W } from "./shell";

const WINDOW = "/obj/structure/window/fulltile";
const FLORA = "/obj/structure/flora/";
const BUSH = `${FLORA}ausbushes/`;
const soil = "/obj/machinery/hydroponics/soil";
const grow = (crop: string, name?: string): Obj => o(BED, { crop: `/obj/item/seeds/${crop}`, ...(name ? { name } : {}) });
const inValley = (c: number, r: number, edge = 38.5) => far(c, r) < edge;

/** Boards run in rows that don't quite match */
const grain = (floor: string, c: number, r: number) => (floor === BOARDS || floor === PALE ? { iconState: `${floor === PALE ? "pale" : "boards"}_${(c + r) % 2}` } : undefined);

/** A building, drawn as it stands: # wall, O window, everything else a floor with what the legend puts on it */
function house(D: Keel, room: Room, name: string, c0: number, r0: number, floor: string, legend: Record<string, Mark>, rows: string[]) {
  rows.forEach((row, i) =>
    [...row].forEach((ch, j) => {
      if (ch === " ") return;
      D.set(c0 + j, r0 + i, ch === "#" ? HOUSEWALL : floor, room, ch === "#" ? undefined : grain(floor, c0 + j, r0 + i));
      if (ch === "O") D.put(c0 + j, r0 + i, WINDOW);
    }),
  );
  D.furnish(name, c0, r0, { O: [], ...with_(legend) }, rows);
}

export function valley(D: Keel) {
  const roll = dice(14611);
  // Nothing grows here: roads, buildings and doorsteps
  const kept = new Set<string>();
  const keep = (c: number, r: number) => kept.add(`${c},${r}`);
  const isKept = (c: number, r: number) => kept.has(`${c},${r}`);
  const lay = (turf: string, tiles: Spot[], vars?: (c: number, r: number) => Record<string, unknown>) => {
    for (const [c, r] of tiles) if (inValley(c, r)) D.set(c, r, turf, "valley", vars?.(c, r)), keep(c, r);
  };
  const block = (c0: number, r0: number, c1: number, r1: number) => {
    const out: Spot[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push([c, r]);
    return out;
  };
  const cobble = (c: number, r: number) => ({ iconState: (c * 5 + r * 3) % 7 < 2 ? "cobble2" : "cobble" });

  // ================= the lie of the land =================
  const land = (c: number, r: number) => fbm(c, r, 11, 40);
  const flowers = (c: number, r: number) => valueNoise(c, r, 5, 41);
  for (let r = 16; r <= 93; r++)
    for (let c = 17; c <= 94; c++) {
      if (!inValley(c, r) || D.turf(c, r) !== GRASS) continue;
      if (land(c, r) <= 0.56) D.set(c, r, GRASS, undefined, { iconState: `grass_${(c * 7 + r * 5 + ((c * r) % 7)) % 4}` });
      else D.set(c, r, MEADOW, undefined, { iconState: (c + r) % 2 ? "meadow" : "meadow2" });
    }
  // The wood, west, between the hill and the road
  const wood_ = (c: number, r: number) => ((c - 24) / 9) ** 2 + ((r - 42) / 10.5) ** 2 + (flowers(c, r) - 0.5) * 0.5 < 1;
  for (let r = 28; r <= 53; r++) for (let c = 17; c <= 34; c++) if (inValley(c, r) && wood_(c, r)) D.set(c, r, FOREST, undefined, { iconState: (c * 3 + r) % 4 ? "forest" : "forest2" });

  // ================= the river =================
  const river = along([42, 25], [41, 30], [38, 34], [37, 40], [35, 46], [35, 54], [34, 60], [31, 66]);
  const out = along([33, 78], [37, 83], [40, 88]);
  const wet = new Set<string>();
  for (const [c, r] of river) for (const [a, b] of [[0, 0], [1, 0]]) wet.add(`${c + a},${r + b}`);
  for (const [c, r] of out) for (const [a, b] of [[0, 0], [1, 0]]) wet.add(`${c + a},${r + b}`);
  for (let r = 64; r <= 81; r++) for (let c = 21; c <= 36; c++) if (((c - 29) / 6.6) ** 2 + ((r - 72) / 7.4) ** 2 + (flowers(c + 40, r) - 0.5) * 0.35 < 1) wet.add(`${c},${r}`);
  for (const k of wet) {
    const [c, r] = k.split(",").map(Number);
    if (!inValley(c, r, 37.5)) continue;
    const deep = r > 64 && r < 80 && c < 36 && ((c - 29) / 6.6) ** 2 + ((r - 72) / 7.4) ** 2 < 0.62;
    D.set(c, r, deep ? POND : STREAM, "valley");
    keep(c, r);
  }
  // Gravel where the water has been, and reeds in the wet corners
  for (const k of wet) {
    const [c, r] = k.split(",").map(Number);
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = `${c + dc},${r + dr}`;
      if (wet.has(n) || !inValley(c + dc, r + dr) || isKept(c + dc, r + dr) || D.turf(c + dc, r + dr) === GRAVEL) continue;
      const x = roll();
      if (x < 0.42) D.set(c + dc, r + dr, GRAVEL);
      else if (x < 0.62) D.put(c + dc, r + dr, `${BUSH}reedbush`), keep(c + dc, r + dr);
    }
  }
  for (const [c, r] of [[27, 75], [30, 76], [32, 73], [26, 70]] as Spot[]) D.put(c, r, LILIES);
  D.put(26, 72, o(BOAT, { name: "the Sandbank", desc: "The first captain's rowing boat. She was run aground in it, and so it was named. It is kept pointing the other way." }));

  // ================= roads =================
  lay(COBBLE, [...block(55, 16, 56, 29), ...block(45, 29, 66, 30), ...block(45, 31, 46, 46), ...block(65, 31, 66, 46), ...block(55, 58, 56, 93), ...block(17, 54, 46, 55), ...block(65, 54, 94, 55), ...block(65, 44, 88, 45)], cobble);
  const oval = (rx: number, ry: number) => (c: number, r: number) => ((c - 55.5) / rx) ** 2 + ((r - 51.5) / ry) ** 2 < 1;
  const green = oval(9, 6.4);
  const ring = oval(11.4, 8.8);
  for (const [c, r] of block(42, 42, 69, 61)) {
    if (green(c, r)) D.set(c, r, MOWN, undefined, { iconState: (c + r) % 4 < 2 ? "mown_a" : "mown_b" }), keep(c, r);
    else if (ring(c, r)) lay(COBBLE, [[c, r]], cobble);
  }
  // Paths: trodden, one wide, and never quite straight
  const path = (...p: Spot[]) => lay(PATH, along(...p).filter(([c, r]) => !isKept(c, r)), (c, r) => ({ iconState: (c + r) % 3 ? "path" : "path2" }));
  // The road's own bridge, and the footbridge by the wood
  const bridge = (tiles: Spot[], name: string, desc: string) => {
    for (const [c, r] of tiles) D.set(c, r, BOARDS, "valley", { name, desc }), keep(c, r);
  };
  bridge(block(34, 54, 37, 55), "road bridge", "Oak, forty tonnes, and one initial for every couple who has ever stood on it.");
  for (const c of [34, 35, 36, 37]) D.put(c, 54, o("/obj/structure/railing", { dir: NORTH })).put(c, 55, o("/obj/structure/railing", { dir: SOUTH }));
  bridge(block(36, 39, 39, 39), "footbridge", "Two planks and a rope. The troll is painted on the underside, for the benefit of anybody small enough to look.");

  // ================= the hall =================
  const bench = o("/obj/structure/chair/pew", { dir: NORTH });
  house(D, "hall", "the hall", 48, 32, OILED, {
    D: cottageDoor("hall door", "Twice as high as it needs to be. They wanted it to look like a hall, and it does."),
    C: { turf: "/turf/open/floor/carpet" }, b: bench, l: o("/obj/structure/chair/pew/left", { dir: NORTH }), r: o("/obj/structure/chair/pew/right", { dir: NORTH }),
    S: PEOPLE.speaker, t: ["/obj/structure/table/wood/fancy", at("/obj/item/gavelhammer", 5, 5), NOTE("minutes", "<b>MEETING 14,602</b>", "", "1. Biscuits. Carried.", "2. That we land. <i>She does not land.</i> That we <b>send somebody</b>. Carried, loudly.", "3. Who. (Everybody stood up. Adjourned to count.)", "4. Kittens. Deferred.", "5. Mr. Pocket asks that whoever is painting faces on the turnips either stop or do more of them. More: carried.")],
    T: ["/obj/structure/table/wood/fancy", at("/obj/item/paper_bin", -4, 4), at("/obj/item/pen", 6, 2)], h: o("/obj/structure/chair/comfy/brown", { dir: SOUTH, name: "speaker's chair" }),
    B: "/obj/structure/bookcase/random/reference", f: "/obj/structure/fireplace", p: plant, P: "/obj/structure/piano", c: o(FR.CONTRACTS, { dir: SOUTH, name: "the hall's telegraph" }), k: cupboard("everybody's coats", ...many("/obj/item/clothing/suit/hooded/wintercoat", 5)), x: [wood, at("/obj/item/storage/crayons", -4, 4), snack("cookie", 5, 4), snack("cookie", 7, 0)],
    m: o("/obj/structure/statue/gold/hos", { name: "the Founders", desc: "Eleven people on one plinth, holding up a dandelion. The sculptor ran out of plaster, so three of them share a coat." }),
  }, [
    "####O######O####",
    "#BBp..hT..f.pBc#",
    "#.....St.......#",
    "O..............O",
    "#lbbr..CC..lbbr#",
    "#......CC......#",
    "Olbbr..CC..lbbrO",
    "#......CC......#",
    "#Pmx.p.CC.p..kk#",
    "###O###DD###O###",
  ]);
  D.put(57, 43, BELL).hang(53, 42, NORTH, SIGNS.hall).hang(58, 42, NORTH, NOTICE);

  // ================= the school =================
  house(D, "school", "the school", 69, 35, PALE, {
    D: cottageDoor("school door", "The handle is at two heights."), d: DESK, s: "/obj/structure/chair/stool", T: PEOPLE.teacher, y: PEOPLE.scarf,
    t: [wood, at("/obj/item/reagent_containers/food/snacks/grown/apple", -6, 6), at("/obj/item/pen/red", 4, 4), NOTE("composition: My World", "<b>MY WORLD</b> <i>by Wick Tuft, 7 1/2</i>", "", "My world is round. It has a sky and you can touch it. It has 11 goats and 1 fox and 61 awake people and 1 pond.", "", "When it is night they turn it down. It is never really night because people are working.", "", "Soon we will have another one and that one is <b>too big</b> and there are no sides. I will take a string so I can find the ship.", "", "<b>9/10. Lovely. Do take the string.</b>")],
    n: [glass, at("/obj/item/toy/plush/carpplushie", -5, 5), NOTE("nature table", "Please touch <b>gently</b>:", "a pine cone. A feather (hen). A tooth (Wick). A shell, from Home.", "", "Please do NOT touch:", "whatever is in the jar.")], N: [glass, at("/obj/item/reagent_containers/glass/beaker/large", 0, 4, { name: "jar", desc: "There is something in the jar. It is having a better day than you." })],
    B: "/obj/structure/bookcase/random/fiction", c: box("dressing-up box", "/obj/item/clothing/head/pirate", "/obj/item/clothing/head/crown/fancy", "/obj/item/bedsheet/rainbow", "/obj/item/toy/sword"), p: plant, g: named("/obj/structure/table/wood/fancy", "globe", "A planet, in papier mache. It is a guess. The children have been adding to it."), k: cupboard("coat pegs, low", ...many("/obj/item/clothing/suit/hooded/wintercoat", 3)),
  }, [
    "####O#O####",
    "#gt..T..cB#",
    "O..d.d.d..O",
    "#..s.s.s..#",
    "#B.d.d.d..#",
    "O..s.sys..O",
    "#nN......p#",
    "#k........#",
    "#####D#O###",
  ]);
  D.hang(71, 36, NORTH, SLATE_L).hang(72, 36, NORTH, SLATE_R).hang(75, 44, NORTH, SIGNS.school);

  // ================= the barn =================
  house(D, "barn", "the barn", 81, 35, BOARDS, {
    D: [o("/obj/structure/mineral_door/wood", { name: "barn door", desc: "Generally open. There is a saying about it." })], h: HAY, H: [HAY, "/mob/living/simple_animal/pet/cat"], c: "/mob/living/simple_animal/cow", e: "/mob/living/simple_animal/chicken", t: TROUGH, f: [rack, "/obj/item/cultivator", "/obj/item/shovel/spade", "/obj/item/hatchet", "/obj/item/storage/bag/plants"], b: crate("feed", ...many("/obj/item/reagent_containers/food/snacks/grown/wheat", 8)), k: box("eleven kittens (this way up)", "/obj/item/bedsheet/brown"), K: "/mob/living/simple_animal/pet/cat/kitten", w: "/obj/structure/reagent_dispensers/watertank", C: CART, s: "/obj/structure/chair/stool", n: [wood, NOTE("egg rota", "Mon: Bryony<br>Tue: Bryony<br>Wed: Bryony<br>Thu: (somebody else)<br>Fri: Bryony<br><br><i>somebody else has not been seen</i>")],
  }, [
    "####O#####",
    "#hhH..Kk.#",
    "#hh....K.#",
    "O........#",
    "#c..t.c..O",
    "#........#",
    "#e.w..Cfb#",
    "#..e...sn#",
    "###DD#O###",
  ]);

  // ================= the bakery =================
  house(D, "bakery", "the bakery", 69, 47, FLAGS, {
    D: cottageDoor("bakery door", "It sticks. Everybody has learned to come in shoulder first, smiling."), V: OVEN, b: PEOPLE.baker, l: LOAVES, c: [wood, at("/obj/item/reagent_containers/food/snacks/store/bread/plain", -4, 6), snack("bun", 7, 4)], C: [wood, at("/obj/item/reagent_containers/food/snacks/pie/applepie", 0, 6), NOTE("bakery slate", "<b>TODAY</b><br>Cob. Long. The other one.<br><br><b>ON ACCOUNT</b><br>Hall: 40 biscuits (again)<br>Goats: 1 cob (not on purpose)<br><br><b>THE LANDING LOAF</b> goes down with every first party. Break it on the ground. Say something. Eat it quick, there may be birds.")], f: [table, at("/obj/item/reagent_containers/food/condiment/flour", -5, 6), at("/obj/item/kitchen/rollingpin", 4, 2)], s: crate("flour, from the mill", ...many("/obj/item/reagent_containers/food/condiment/flour", 6)), m: [table, "/obj/machinery/microwave"], z: "/obj/structure/closet/secure_closet/freezer/fridge", y: bed("yellow", "baker's bed", "Up at three. Every day. There is no three, out here. He gets up at it."), Y: "/obj/structure/chair/stool", q: named("/obj/structure/closet/crate/wooden", "a cradle, not quite finished", "Pine, with a dandelion cut in the end. It rocks if you touch it."),
  }, [
    "####D#O###",
    "#l..Y...l#",
    "O.......lO",
    "#ccC.cc..#",
    "#..b....y#",
    "#Vfmfs.zq#",
    "####O#####",
  ]);
  D.hang(74, 46, SOUTH, SIGNS.bakery);

  // ================= the shop =================
  house(D, "shop", "the shop", 81, 47, BOARDS, {
    D: cottageDoor("shop door", "There is a bell on a spring, and Mr. Pocket says WITH YOU IN A MOMENT whether he is or not."), S: PEOPLE.storekeeper, c: [wood, at("/obj/item/hand_labeler", -6, 4), at("/obj/item/paper_bin", 5, 3)], C: [wood, NOTE("prices", "String: a joke.<br>Nails: a true story.<br>Lamp oil: news.<br>A coat: a secret (small).<br>Boots: a secret (<b>not</b> small).<br>The jar on the high shelf: take it. <i>Please.</i>")],
    a: [rack, "/obj/item/storage/toolbox/mechanical", "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern", "/obj/item/stack/cable_coil"], b: [rack, "/obj/item/clothing/shoes/workboots", "/obj/item/clothing/shoes/workboots", "/obj/item/clothing/gloves/botanic_leather", "/obj/item/clothing/head/rice_hat"], d: [rack, "/obj/item/storage/backpack/satchel", "/obj/item/storage/backpack/satchel", "/obj/item/camera"], e: [rack, ...seedsOf("carrot", "tomato", "sunflower", "potato"), "/obj/item/reagent_containers/glass/bucket"], f: [rack, "/obj/item/toy/cards/deck", "/obj/item/storage/crayons", "/obj/item/toy/plush/carpplushie", "/obj/item/instrument/harmonica"], g: DRAWERS, h: "/obj/structure/chair/stool", j: [rack, at("/obj/item/reagent_containers/glass/beaker/large", 0, 6, { name: "the jar from the high shelf", desc: "It was on the high shelf." }), "/obj/item/reagent_containers/food/snacks/candy"], B: BASKET, k: cupboard("coats, second-hand", ...many("/obj/item/clothing/suit/hooded/wintercoat", 3), "/obj/item/clothing/suit/poncho"),
  }, [
    "###D#O###",
    "#ef..d.a#",
    "O.B.....#",
    "#e....daO",
    "#gcCc.bk#",
    "#g.S..jb#",
    "###O#O###",
  ]);
  D.hang(83, 46, SOUTH, SIGNS.shop);

  // ================= the Lead Balloon =================
  const tableOf = (...x: Obj[]) => [wood, ...x];
  house(D, "tavern", "the Lead Balloon", 69, 57, OILED, {
    D: cottageDoor("tavern door", "It has never been locked. Nobody can find the key, or remember there being a lock."), B: "/obj/structure/chair/stool/bar", b: [wood, at(mug, -5, 6), at("/obj/item/reagent_containers/food/drinks/drinkingglass", 6, 4)], S: PEOPLE.taverner, k: "/obj/structure/reagent_dispensers/beerkeg", v: "/obj/machinery/vending/boozeomat", f: "/obj/structure/fireplace", h: "/obj/structure/chair/wood/normal", t: tableOf(at("/obj/item/toy/cards/deck", -5, 5), at(mug, 6, 4)), T: tableOf(at("/obj/item/reagent_containers/food/snacks/pie/meatpie", 0, 5), at(mug, 8, 6)),
    n: tableOf(NOTE("the wager", "<b>WHAT WILL THE FIRST THING WE FIND DOWN THERE BE?</b>", "", "Grass - 14<br>Sand - 9<br>Somebody else's washing - 3<br>Soup (Barney) - 1<br>Us, but older - 2<br>Nothing - 0", "", "<i>All bets to be paid in the first tavern on the ground, by the last person to buy a round in this one.</i>")), P: "/obj/structure/piano", a: armchair(EAST), A: armchair(WEST), d: "/obj/structure/closet/crate/bin", c: "/mob/living/simple_animal/pet/dog/pug", j: "/obj/structure/fermenting_barrel", z: "/obj/structure/closet/secure_closet/freezer/fridge", m: [table, "/obj/machinery/microwave"], w: "/obj/structure/dresser", y: bed("green", "guest bed", "One night only, says the card. It has been one night for eleven years. His name is Barney."), E: "/obj/machinery/computer/arcade/orion_trail", g: { turf: "/turf/open/floor/carpet" },
  }, [
    "###O#DD#O####",
    "#P..g..g..af#",
    "#...........#",
    "#tht..n..T.AO",
    "#h.h..h..h..#",
    "O......c....#",
    "#.BBBB...hth#",
    "#.bbbb.#D####",
    "#.Svjk.#.yzm#",
    "####O####O###",
  ]);
  D.hang(76, 56, SOUTH, SIGNS.tavern);

  // ================= the smithy =================
  house(D, "smithy", "the smithy", 83, 57, FLAGS, {
    D: { turf: FLAGS }, A: "/obj/machinery/anvil", F: o(OVEN, { name: "forge", desc: "Charcoal, bellows, and a heat you can lean on." }), S: PEOPLE.smith, t: [table, at("/obj/item/weldingtool/largetank", -4, 2), at("/obj/item/clothing/head/welding", 6, 6)], T: [table, at("/obj/item/storage/toolbox/mechanical", 0, 5), NOTE("jobs", "- bell clapper (it will <i>not</i> be louder)<br>- goat-shoes, 4<br>- hinge. hinge. hinge.<br>- crown, small<br>- 200 nails for the first house on the ground. Done. <b>Done every one of them by hand.</b>")], m: crate("bar iron", ...many("/obj/item/stack/sheet/metal/fifty", 2), "/obj/item/stack/rods/fifty"), w: "/obj/structure/reagent_dispensers/watertank", r: [rack, "/obj/item/hatchet", "/obj/item/pickaxe", "/obj/item/shovel", "/obj/item/kitchen/knife"], z: "/obj/machinery/autolathe", g: "/obj/structure/girder", W: WOODPILE, c: "/obj/structure/closet/toolcloset",
  }, [
    "##DDD##O#",
    "#.......#",
    "O.A.S..t#",
    "#......T#",
    "#F..r..z#",
    "#FW.wmcm#",
    "####O####",
  ]);
  D.hang(88, 56, SOUTH, SIGNS.smithy);

  // ================= the meeting house =================
  house(D, "meeting", "the meeting house", 44, 63, PALE, {
    D: cottageDoor("meeting house door", "Plain. It opens inward, on purpose."), l: o("/obj/structure/chair/pew/left", { dir: NORTH }), b: bench, r: o("/obj/structure/chair/pew/right", { dir: NORTH }), C: { turf: "/turf/open/floor/carpet" },
    a: [named("/obj/structure/table/wood/fancy", "the plain table", "A jug of water, a bowl of earth and a candle. Water from the river, earth from home, and the candle is just nice."), at("/obj/item/candle", 0, 8), at("/obj/item/reagent_containers/glass/bowl", -7, 2)], p: plant, L: greenBook(), P: "/obj/structure/piano", t: [wood, NOTE("order of quiet", "Come in. Sit down. Be quiet for a bit.", "", "If you have something to say, say it. If it is about the bassoon, say it <b>outside</b>.", "", "Names are read on the last day of the month. If you would like a name read that nobody here knew, write it down. We have been reading some of them for forty years. We feel we know them now."), at("/obj/item/pen", 6, 4)], k: [wood, at("/obj/item/storage/fancy/candle_box", 0, 4)], H: CLOCKLAMP,
  }, [
    "####OO####",
    "#Lp.aa.pL#",
    "#...CC...#",
    "OlbrCClbrO",
    "#...CC...#",
    "#lbrCClbr#",
    "O...CC...O",
    "#lbrCClbr#",
    "#k..CC..t#",
    "#P..CC..p#",
    "####DD####",
  ]);
  D.hang(51, 74, NORTH, SIGNS.meeting);

  // ================= the clinic =================
  house(D, "clinic", "the clinic", 59, 63, "/turf/open/floor/plasteel/white", {
    D: cottageDoor("clinic door", "There is a small rail at the bottom, for paws."), S: PEOPLE.doctor, b: bed("medical"), m: "/obj/machinery/vending/wallmed", t: [glass, at("/obj/item/storage/firstaid/regular", -5, 4), at("/obj/item/healthanalyzer", 6, 4)], T: [glass, at("/obj/item/reagent_containers/food/snacks/lollipop", -6, 5), at("/obj/item/reagent_containers/food/snacks/lollipop", 2, 6), NOTE("clinic day book", "Bees. Bees. Ankle. Bees.", "Goat (kicked by). Goat (kicked). Both doing well.", "Homesick, for a place she has never been. Prescribed: the Morning Room, twice a day, and somebody to go with.", "Mrs. Crumb: <b>any day now</b>.", "Bees.")], c: "/obj/structure/curtain", s: "/obj/structure/chair/stool", k: cupboard("linen", ...many("/obj/item/bedsheet/medical", 3)), i: "/obj/machinery/iv_drip", f: "/obj/structure/filingcabinet", p: plant,
  }, [
    "###O##O#",
    "#tb.cbi#",
    "O...c..O",
    "#s..cs.#",
    "D..S...#",
    "#T..cc.#",
    "#fpk.b.#",
    "##O##O##",
  ]);
  D.hang(58, 66, EAST, SIGNS.clinic);

  // ================= the mill =================
  house(D, "mill", "the mill", 36, 67, BOARDS, {
    D: cottageDoor("mill door", "Low. There is a dent in the lintel at one height, and forty years of heads have made it deeper."), M: MILLSTONES, G: PEOPLE.miller, s: crate("flour sacks", ...many("/obj/item/reagent_containers/food/condiment/flour", 8)), h: named("/obj/structure/closet/crate/bin", "hopper", "Wheat goes in. After that it is between the wheat and the stones."), y: bed("brown", "miller's cot", "He says it is the noise that sends him off."), t: [wood, lampOn(), NOTE("mill book", "Ground: 14,009 sacks.<br>Heads bumped: 14,010.<br><br>If the wheel stops, look for the <b>otter</b>. We don't have an otter. Look for whatever it is.")], x: "/obj/structure/chair/stool", c: "/mob/living/simple_animal/pet/cat", w: BASKET, k: "/obj/structure/dresser",
  }, [
    "###O###",
    "#s.hss#",
    "#..M..O",
    "O.G...D",
    "#.c..x#",
    "#yk.wt#",
    "###O###",
  ]);
  D.put(35, 70, MILLWHEEL).hang(43, 71, WEST, SIGNS.mill);

  // ================= the cottages =================
  const C: Record<string, Mark> = { D: cottageDoor("cottage door", "Green paint, one brass knob, and a scratch at the height of a cat."), f: "/obj/structure/fireplace", d: "/obj/structure/dresser", h: "/obj/structure/chair/wood/normal", B: "/obj/structure/bookcase/random/fiction", z: "/obj/structure/closet/secure_closet/freezer/fridge", R: { turf: "/turf/open/floor/carpet" }, k: cupboard("cupboard", "/obj/item/clothing/under/colony", "/obj/item/clothing/suit/hooded/wintercoat") };
  // Five Tufts, one table
  house(D, "cottages", "the Tufts' cottage", 59, 72, BOARDS, { ...C, b: bed("rainbow", "bunk", "Two to a bunk, top to tail."), g: bed("purple"), t: [wood, snack("breadslice/plain", -6, 5), at(mug, 6, 5), at("/obj/item/toy/crayon/blue", 0, -4)], T: [wood, NOTE("on the table, in crayon", "RULES OF THE HOUSE<br>1. No goat indoors<br>2. NOT EVEN MILLICENT<br>3. If you tell Mum you have to tell Mum all of it"), at("/obj/item/toy/plush", 6, 4)], L: "/obj/structure/loom" }, [
    "###O#O##", "#bb.k.g#", "#...R.d#", "D..RR.LO", "#htTh..#", "#f.z..b#", "####O###",
  ]);
  // A long marriage
  house(D, "cottages", "the Quinces' cottage", 45, 76, PALE, { ...C, b: bed("blue", "his bed"), g: bed("red", "her bed"), t: [wood, at(tea, -7, 4), at(tea, 7, 4), NOTE("a note, on the line", "There is a chalk line across this cottage. Mr. and Mrs. Quince have not spoken since the year nineteen, on account of the lemon.", "", "<i>(in one hand)</i> Tell her the kettle's on.<br><i>(in another)</i> Tell him I know. I put it on.<br><i>(in the first)</i> Tell her thank you.")], a: armchair(EAST), A: armchair(WEST) }, [
    "##O##O##", "#bd..dg#", "#.a..A.#", "O..tk..D", "#f....f#", "#B.zz.B#", "###OO###",
  ]);
  // Ready for whoever is next
  house(D, "cottages", "the empty cottage", 45, 84, PALE, { ...C, b: bed("yellow", "a made bed", "The corner is turned down."), t: [wood, at("/obj/item/reagent_containers/food/snacks/store/bread/plain", -4, 5), at("/obj/item/candle", 7, 6), NOTE("to whoever comes", "This one is kept ready. It has always been kept ready. Somebody lights the fire on Sundays and changes the bread.", "", "If you have come back up from down there and you don't know where to put yourself: <b>here</b>. The kettle is blue. The cat is not ours, but it comes with the house.")], c: "/mob/living/simple_animal/pet/cat", a: armchair(WEST), p: plant }, [
    "##O##O##",
    "#bp..kd#",
    "#..RR..#",
    "O.htR..D",
    "#..RR.a#",
    "#B.c.f.#",
    "###OO###",
  ]);
  // An inventor's
  house(D, "cottages", "Widdershins's cottage", 59, 81, BOARDS, { ...C, b: bed("orange"), t: [table, at("/obj/item/multitool", -5, 5), at("/obj/item/screwdriver", 5, 2), NOTE("list of inventions", "1. Rain machine. (Flood.)<br>2. Smaller rain machine. (Flood, but polite.)<br>3. A bed that makes itself. (Would not stop.)<br>4. A goat alarm. (It is a <b>goat</b>.)<br>5. An umbrella, for down there. <b>Works.</b> I am insufferable about it.")], T: [table, "/obj/machinery/cell_charger"], r: [rack, "/obj/item/storage/toolbox/electrical", "/obj/item/stack/cable_coil", "/obj/item/stock_parts/cell/high"], g: "/obj/structure/girder", y: "/mob/living/simple_animal/bot/cleanbot", P: "/obj/structure/reagent_dispensers/watertank" }, [
    "##O##O##", "#b.krrT#", "#d....t#", "D...y.hO", "#...g..#", "#zfPB..#", "###O####",
  ]);
  // The beekeeper's
  house(D, "cottages", "the beekeeper's cottage", 59, 19, BOARDS, { ...C, b: bed("yellow"), t: [wood, at("/obj/item/reagent_containers/food/condiment/enzyme", -5, 6, { name: "honey", desc: "Clover, apple, and something from the wood that hasn't got a name." }), NOTE("told to the bees", "Year 1: that we had gone.<br>Year 14: that Captain Tenpenny had died.<br>Year 26: that the <i>Milkweed</i> was down.<br>Year 27: <s>that</s> &nbsp;I didn't know how to put it.<br>Year 40: that there is a light ahead, and it isn't a star.<br><br><i>They went very quiet, and then they all went out at once and had a look at the sky.</i>")], s: SKEP, w: BASKET }, [
    "##O##O##",
    "#bd..kB#",
    "#...RR.#",
    "D..Rhts#",
    "#f..RR.#",
    "#z.w.s.#",
    "###O####",
  ]);
  // The woodcutter's, and nobody is quite sure that they are in
  house(D, "cottages", "the woodcutter's cottage", 21, 58, BOARDS, { ...C, b: bed("brown", "a bed of sorts", "Blankets, bracken and one very good pillow."), t: [wood, at("/obj/item/hatchet", 0, 4), NOTE("pinned under a hatchet", "Gone in. Back by supper.<br><br><i>It isn't dated. The ink is brown. The fire is lit.</i>")], W: WOODPILE, m: MUSHROOMS, x: "/mob/living/simple_animal/pet/fox" }, [
    "###O##D#",
    "#bk....#",
    "#...R..#",
    "O.htR..O",
    "#..x..W#",
    "#f.m.BW#",
    "###OO###",
  ]);

  // ================= doorsteps =================
  path([60, 80], [60, 79]);
  path([58, 75], [57, 75]), path([58, 84], [57, 84]), path([53, 79], [54, 79]), path([53, 87], [54, 87]), path([58, 67], [57, 67]);
  path([48, 74], [48, 75], [54, 75]), path([49, 74], [49, 75]), path([49, 62], [49, 61]);
  path([74, 44], [74, 43]), path([73, 46], [73, 45]), path([84, 46], [84, 45]), path([84, 44], [85, 44]);
  path([74, 56], [74, 55]), path([75, 56], [75, 55]), path([85, 56], [85, 55]), path([86, 56], [86, 55]), path([87, 56], [87, 55]);
  path([58, 22], [57, 22]);
  path([43, 70], [43, 75], [48, 75]), path([43, 70], [43, 62], [44, 56]);
  path([27, 57], [27, 56]);
  // Up the hill, and into the wood
  path([44, 30], [43, 32], [35, 32], [33, 31]);
  path([44, 40], [40, 39]), path([35, 39], [30, 40], [28, 44], [24, 43], [22, 47], [25, 50], [27, 53]);
  path([28, 44], [27, 37], [30, 34], [32, 32]);
  // Round the pond to the sluice
  path([36, 56], [38, 62], [40, 66]), path([26, 56], [23, 66]);
  path([54, 90], [44, 91], [40, 90]);
  // The orchard, the fields, the pasture
  path([54, 24], [45, 24]), path([67, 38], [68, 33], [68, 28]), path([68, 28], [82, 28]);
  path([67, 56], [67, 68], [70, 70]);

  // ================= the green =================
  D.fill(54, 50, 56, 52, BOARDS, undefined, { name: "bandstand", desc: "Boards, sprung a little in the middle, where people have stamped." });
  for (const [c, r] of [[54, 50], [56, 50], [54, 52], [56, 52]] as Spot[]) D.put(c, r, POST);
  D.put(55, 50, RAIL_H).put(54, 51, RAIL_V).put(56, 51, RAIL_V);
  D.put(55, 51, PEOPLE.fiddler, BANDROOF);
  for (const [c, r, what] of [[50, 48, CLOCKLAMP], [61, 48, CLOCKLAMP], [50, 55, CLOCKLAMP], [61, 55, CLOCKLAMP], [59, 53, SUNDIAL], [52, 55, BENCH], [59, 55, BENCH], [52, 47, BENCH], [59, 47, BENCH], [48, 51, BENCH], [62, 51, PUMP]] as [number, number, string][]) D.put(c, r, what);
  D.put(51, 51, named("/obj/structure/table/wood", "picnic table", "Everybody has carved something on it, except one person, who has carved: EVERYBODY HAS CARVED SOMETHING ON THIS.")).put(51, 51, snack("breadslice/plain", -5, 4), at(mug, 6, 4)).put(50, 51, o("/obj/structure/chair/wood/normal", { dir: EAST })).put(52, 51, o("/obj/structure/chair/wood/normal", { dir: WEST }));
  D.put(57, 47, PEOPLE.pigtails);
  for (const c of [49, 52, 58, 61]) D.put(c, 45, BUNTING);
  for (const [c, r] of [[54, 57], [44, 53], [67, 53], [54, 31]] as Spot[]) D.put(c, r, FINGERPOST), keep(c, r);
  for (const [c, r] of [[57, 62], [54, 71], [57, 80], [54, 89], [70, 53], [80, 56], [40, 53], [24, 53], [54, 19], [57, 27], [67, 43], [80, 43], [92, 53], [47, 31], [64, 31]] as Spot[]) if (!D.busy(c, r) && !D.wall(c, r)) D.put(c, r, CLOCKLAMP), keep(c, r);

  // ================= washing day =================
  [LINE_L, LINE_M, LINE_N, LINE_R].forEach((t, i) => (D.put(59 + i, 80, t), keep(59 + i, 80)));
  D.put(64, 80, PEOPLE.weaver).put(63, 80, BASKET);

  // ================= the hill =================
  for (const [c, r] of block(26, 21, 41, 34)) {
    if (!inValley(c, r) || isKept(c, r) || ((c - 34) / 6.5) ** 2 + ((r - 28) / 5.5) ** 2 >= 1) continue;
    D.set(c, r, MOWN, undefined, { iconState: "mown_b" }), keep(c, r);
    for (const [s, dc, dr] of [["n", 0, -1], ["s", 0, 1], ["e", 1, 0], ["w", -1, 0]] as const) if (((c + dc - 34) / 6.5) ** 2 + ((r + dr - 28) / 5.5) ** 2 >= 1 && !D.turf(c + dc, r + dr)?.includes("path")) D.put(c, r, BANK(s));
  }
  D.put(34, 24, FIRST_STONE).put(33, 24, SUNFLOWER).put(35, 24, SUNFLOWER);
  const graves = ["<b>THADDEUS WREN</b>, year 3. HE SAID IT WOULD HOLD.", "<b>NELL HOLLIN</b>, year 9. Under it: SHE PLANTED THE WOOD. IT WAS KNEE HIGH.", "<b>GRANDFATHER GRIST</b>, year 12. MIND YOUR HEAD.", "<b>CAPTAIN ISOBEL MARSH</b>, second captain, year 22. KEPT GOING.", "<b>A FOX</b>, year 17. Somebody comes and leaves an egg.", "<b>PRUDENCE AND ARTHUR LIDGATE</b>, year 30, a week apart. He was never any good on his own.", "<b>DR. SALVE</b>, year 24. PLEASE COUNT THE INSTRUMENTS.", "<b>NOT YET</b>, it says, and there is nobody under it. Ambrose cut it for himself, to see how it looked."];
  [[31, 26], [33, 27], [35, 27], [37, 26], [31, 29], [33, 30], [35, 30], [37, 29]].forEach(([c, r], i) => D.put(c, r, o(GRAVE, { desc: graves[i] })).put(c, r + 1, i % 2 ? `${BUSH}ywflowers` : SUNFLOWER));
  D.put(39, 28, PEOPLE.sexton).put(30, 28, BENCH).put(34, 23, BLOSSOM);
  D.put(41, 25, `${FLORA}rock/jungle`).put(44, 25, `${FLORA}rock/jungle`).put(42, 24, `${FLORA}rock/pile/largejungle`);
  for (const [c, r] of [[41, 25], [44, 25], [42, 24], [43, 24]] as Spot[]) keep(c, r);

  // ================= the orchard, and the bees =================
  for (const c of [45, 48, 51]) for (const r of [20, 22, 26]) if (inValley(c, r, 37)) D.put(c, r, (c + r) % 3 === 1 ? BLOSSOM : APPLE), keep(c, r);
  for (const [c, r, crop] of [[46, 22, "apple"], [49, 22, "cherry"], [52, 22, "orange"], [46, 26, "apple"], [49, 26, "lemon"], [52, 26, "apple"], [49, 20, "berry"], [52, 20, "berry"]] as [number, number, string][]) D.put(c, r, grow(crop, "sapling bed")), keep(c, r);
  for (const [c, r, what] of [[47, 28, SKEP], [49, 28, "/obj/structure/beebox/premade/random"], [51, 28, SKEP], [53, 28, "/obj/structure/beebox/premade/random"], [53, 21, BASKET], [44, 23, CART]] as [number, number, string][]) D.put(c, r, what), keep(c, r);
  D.put(52, 24, PEOPLE.beekeeper);

  // ================= the fields =================
  for (const [c, r] of block(69, 17, 92, 33)) {
    if (!inValley(c, r, 36.6) || isKept(c, r)) continue;
    keep(c, r);
    if (r <= 27 && c <= 82) D.set(c, r, WHEAT, "valley", { iconState: `wheat_${(c + r) % 2}` });
    else if (r === 28) D.set(c, r, PATH, "valley", { iconState: "path" });
    else if (c <= 72) D.set(c, r, CABBAGE, "valley");
    else if (c <= 76) D.set(c, r, CARROT, "valley");
    else if (c <= 80) D.set(c, r, r < 31 ? BEAN : SQUASH, "valley");
    else D.set(c, r, FIELD, "valley");
  }
  D.put(75, 23, SCARECROW).put(71, 29, o(SCARECROW, { name: "second scarecrow", desc: "He is wearing the captain's old coat. The hens salute him." })).put(82, 29, CART);
  const CROPS = ["potato", "tomato", "corn", "cotton", "tea", "whitebeet", "onion", "soya", "pumpkin", "watermelon", "poppy", "garlic"];
  let k = 0;
  for (const r of [30, 32]) for (let c = 81; c <= 91; c++) if (D.turf(c, r) === FIELD && c % 4 !== 1) D.put(c, r, k % 4 === 3 ? soil : grow(CROPS[Math.floor(k / 2) % CROPS.length])), k++;
  for (const [c, r] of block(69, 17, 82, 27)) if (D.turf(c, r) === WHEAT && (c * 7 + r * 5) % 19 === 0) D.put(c, r, grow("wheat", "standing wheat"));
  // Cottage gardens
  for (const [c, r, crop] of [[60, 88, "tomato"], [62, 88, "sunflower"], [64, 88, "carrot"], [67, 74, "potato"], [67, 76, "cabbage"], [43, 78, "chili"], [43, 80, "poppy"], [43, 86, "tea"], [43, 88, "sunflower"], [67, 20, "harebell"], [29, 60, "pumpkin"], [29, 62, "potato"], [42, 74, "berry"], [58, 70, "tea"]] as [number, number, string][]) if (inValley(c, r, 37) && !D.wall(c, r) && !isKept(c, r)) D.put(c, r, grow(crop)), keep(c, r);

  // ================= the pasture =================
  const fence = new Set<string>();
  const inside = (c: number, r: number) => ((c - 79) / 9.5) ** 2 + ((r - 74) / 6.2) ** 2 < 1 && inValley(c, r, 36.8);
  for (const [c, r] of block(66, 66, 92, 84)) if (inside(c, r) && DIRS.some(([, dc, dr]) => !inside(c + dc, r + dr))) fence.add(`${c},${r}`);
  // Corners joined square, so that the rails meet
  for (const [c, r] of block(66, 66, 92, 84)) if (inside(c, r) && !fence.has(`${c},${r}`)) for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if (!inside(c + a, r + b) && fence.has(`${c + a},${r}`) && fence.has(`${c},${r + b}`)) fence.add(`${c},${r}`);
  for (const key of fence) {
    const [c, r] = key.split(",").map(Number);
    keep(c, r);
    if (c === Math.min(...[...fence].filter((q) => q.endsWith(",74")).map((q) => Number(q.split(",")[0]))) && r === 74) {
      D.put(c, r, GATE);
      continue;
    }
    const s = ["n", "s", "e", "w"].filter((d) => fence.has(`${c + (d === "e" ? 1 : d === "w" ? -1 : 0)},${r + (d === "s" ? 1 : d === "n" ? -1 : 0)}`)).join("");
    D.put(c, r, o(RAIL, { iconState: s === "ns" ? "rail_ns" : s === "ew" ? "rail_ew" : s ? `rail_${s}` : "rail_post" }));
  }
  path([69, 74], [67, 72]);
  for (const [c, r, what] of [[76, 72, "/mob/living/simple_animal/hostile/retaliate/goat"], [80, 75, "/mob/living/simple_animal/hostile/retaliate/goat"], [83, 73, "/mob/living/simple_animal/cow"], [77, 77, "/mob/living/simple_animal/cow"], [79, 71, "/mob/living/simple_animal/hostile/retaliate/goat"], [73, 74, PEOPLE.shepherd], [83, 75, TROUGH], [75, 70, HAY], [81, 77, HAY], [80, 70, OAK]] as [number, number, string][]) D.put(c, r, what === "/mob/living/simple_animal/hostile/retaliate/goat" && c === 76 ? o(what, { name: "Millicent", desc: "She has looked at you, and has made a decision, and will tell you what it was in her own time." }) : what), keep(c, r);
  for (const [c, r] of [[68, 63], [71, 68], [66, 60]] as Spot[]) D.put(c, r, "/mob/living/simple_animal/chicken");

  // The beer garden, behind the Balloon
  for (const [c, r] of [[84, 66], [87, 66]] as Spot[]) if (inValley(c, r, 37)) D.put(c, r, wood, at(mug, -4, 4)).put(c - 1, r, o("/obj/structure/chair/wood/normal", { dir: EAST })).put(c + 1, r, o("/obj/structure/chair/wood/normal", { dir: WEST })), [c - 1, c, c + 1].forEach((x) => keep(x, r));

  // ================= the sluice =================
  D.put(40, 88, o("/obj/structure/grille", { name: "sluice", desc: "The river goes down here, through a filter, up eleven decks and out of the hill. Children post boats into it. The boats come back." }));

  // ================= the wood, and everything that seeds itself =================
  const clear = (c: number, r: number) => !isKept(c, r) && !D.wall(c, r) && !D.busy(c, r) && D.area(c, r)!.endsWith("/valley") && !D.turf(c, r)!.startsWith("/turf/open/water");
  const beside = (c: number, r: number) => DIRS.some(([, dc, dr]) => D.wall(c + dc, r + dr) && !D.sky(c + dc, r + dr));
  for (let r = 16; r <= 93; r++)
    for (let c = 17; c <= 94; c++) {
      if (!inValley(c, r) || !clear(c, r)) continue;
      const x = roll();
      const t = D.turf(c, r);
      if (t === FOREST) {
        const near = DIRS.some(([, dc, dr]) => D.turf(c + dc, r + dr) === PATH);
        if (x < 0.15) D.put(c, r, x < 0.06 ? FIR : x < 0.1 ? BIRCH : OAK);
        else if (x < (near ? 0.24 : 0.36)) D.put(c, r, THICKET);
        else if (x < 0.5) D.put(c, r, `${BUSH}fernybush`);
        else if (x < 0.56) D.put(c, r, MUSHROOMS);
        else if (x < 0.62) D.put(c, r, `${BUSH}leafybush`);
        continue;
      }
      if (beside(c, r)) {
        if (x < 0.4) D.put(c, r, x < 0.14 ? `${BUSH}lavendergrass` : x < 0.27 ? `${BUSH}ppflowers` : `${BUSH}ywflowers`);
        continue;
      }
      const rim = far(c, r) > 36;
      if (rim && x < 0.24) D.put(c, r, x < 0.05 ? OAK : x < 0.1 ? BIRCH : x < 0.14 ? FIR : `${BUSH}sunnybush`);
      else if (t === MEADOW) {
        if (x < 0.1) D.put(c, r, `${BUSH}ywflowers`);
        else if (x < 0.18) D.put(c, r, `${BUSH}ppflowers`);
        else if (x < 0.23) D.put(c, r, `${BUSH}brflowers`);
        else if (x < 0.3) D.put(c, r, `${BUSH}fullgrass`);
        else if (x < 0.32) D.put(c, r, BIRCH);
      } else if (t === GRASS) {
        if (x < 0.05) D.put(c, r, `${BUSH}sparsegrass`);
        else if (x < 0.065) D.put(c, r, x < 0.057 ? OAK : BLOSSOM);
        else if (x < 0.085) D.put(c, r, `${BUSH}sunnybush`);
        else if (x < 0.1) D.put(c, r, `${BUSH}ywflowers`);
      }
    }
  for (const [c, r] of [[24, 41], [26, 47]] as Spot[]) if (!D.busy(c, r)) D.put(c, r, "/mob/living/simple_animal/pet/fox");
  for (const [c, r] of [[50, 45], [44, 60], [85, 31], [72, 80]] as Spot[]) if (!D.wall(c, r)) D.put(c, r, "/mob/living/simple_animal/butterfly");
  for (const [c, r] of [[30, 66], [34, 77]] as Spot[]) D.put(c, r, "/mob/living/simple_animal/hostile/retaliate/frog");

  // Four suns, on a rail
  for (const [c, r] of [[43, 47], [75, 25], [79, 80], [28, 73]] as Spot[]) D.put(c, r, o(SKYLAMP, { name: "sky lamp", desc: "One of four suns, on a rail. This is the one that flickers when somebody runs a bath." }));

  // ================= the gates =================
  const gate = (tiles: Spot[], doors: Spot[], name: string) => {
    for (const [c, r] of tiles) D.set(c, r, COBBLE, "valley", cobble(c, r));
    for (const [c, r] of doors) D.put(c, r, ...airlock("public/glass", name));
  };
  gate(block(55, 14, 56, 16), [[55, 14], [56, 14], [55, 16], [56, 16]], "Bow Gate");
  gate(block(55, 93, 56, 95), [[55, 93], [56, 93], [55, 95], [56, 95]], "Stern Gate");
  gate(block(15, 54, 17, 55), [[15, 54], [15, 55], [17, 54], [17, 55]], "Port Gate");
  gate(block(94, 54, 96, 55), [[94, 54], [94, 55], [96, 54], [96, 55]], "Starboard Gate");
  small(D, 26, 1, "Field Door", cobble);
  small(D, 82, -1, "Sluice Door", cobble);
  clearing(D);
}
const greenBook = (): Mark => ["/obj/structure/bookcase/random/religion"];

/** A small door through the sky, on one row, from the street to the grass */
function small(D: Keel, r: number, way: 1 | -1, name: string, cobble: (c: number, r: number) => Record<string, unknown>) {
  let c = way > 0 ? 60 : 51;
  while (!D.wall(c, r) || !D.sky(c, r)) c += way;
  const cut: Spot[] = [];
  for (; D.wall(c, r); c += way) cut.push([c, r]);
  for (const [x, y] of cut) D.set(x, y, COBBLE, "valley", cobble(x, y));
  const [x, y] = cut[cut.length - 1];
  D.put(x, y, ...airlock("public", name));
}

/** Anywhere shut in by trees is let out again: a bush or a tree goes for each */
function clearing(D: Keel) {
  const plants = (c: number, r: number) => D.has(c, r, FLORA) || D.has(c, r, THICKET);
  const dense = (c: number, r: number) => D.wall(c, r) || D.space(c, r) || D.things(c, r).some((a) => a.type.startsWith(`${FLORA}tree`) || a.type.startsWith(`${FLORA}rock`) || a.type === THICKET || a.type === RAIL);
  for (let pass = 0; pass < 60; pass++) {
    const seen = new Set<string>(["55,60"]);
    const queue: Spot[] = [[55, 60]];
    while (queue.length) {
      const [c, r] = queue.pop()!;
      for (const [, dc, dr] of DIRS) {
        const key = `${c + dc},${r + dr}`;
        if (seen.has(key) || dense(c + dc, r + dr) || !inValley(c + dc, r + dr)) continue;
        seen.add(key), queue.push([c + dc, r + dr]);
      }
    }
    let cut = 0;
    for (let r = 16; r <= 93; r++)
      for (let c = 17; c <= 94; c++) {
        if (!inValley(c, r) || dense(c, r) || seen.has(`${c},${r}`) || D.area(c, r) !== D.area(55, 60)) continue;
        for (const [, dc, dr] of DIRS) {
          if (!plants(c + dc, r + dr) || !dense(c + dc, r + dr)) continue;
          D.g.clearObjs(c + dc + 1, H - r - dr);
          cut++;
          break;
        }
      }
    if (!cut) return;
  }
}
