// The working half of Highstay (a departure, docs/2026-12-21-frontier.md): the gas works with its flare, the winch
// house over the skyhook's hole, the Row where three hundred people slept in shifts, and the counting house with three
// hundred and twelve pay packets in its vault. Each is drawn on a platform of its own (planet_vane_kit.ts), wherever
// planet_vane.ts deals it.
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { DISCOVERY, SURVEY_MARKER } from "../frontier/parts";
import { mount } from "./drafting";
import type { Dice, Pt, Site } from "./planet_vane_kit";
import { named, o, paper } from "./planet_parts";
import * as V from "./planet_vane_parts";
import { Pipeline } from "./planet_vesper_parts";

export const marker = (markerName: string, pays: string) => o(SURVEY_MARKER, { markerName, pays });
export const find = (worth: 5 | 10 | 20, title: string, note: string) => o(DISCOVERY, { title, note, worth });
export const TABLE = "/obj/structure/table";
export const WTABLE = "/obj/structure/table/wood";
export const CHAIR = (dir: number) => o("/obj/structure/chair/wood", { dir });
export const STOOL = "/obj/structure/chair/stool";
export const BED = "/obj/structure/bed";
export const SHEET = (c = "") => `/obj/item/bedsheet${c}`;
export const DIRT = "/obj/effect/decal/cleanable/dirt";
export const OIL = "/obj/effect/decal/cleanable/oil";
export const WEB = "/obj/effect/decal/cleanable/cobweb";
export const RUBBISH = [0, 1, 2].map((v) => o(V.DECAL, { iconState: `rubbish${v}` }));
export const LICHEN = [0, 1, 2].map((v) => o(V.DECAL, { iconState: `lichen${v}` }));
export const door = (name: string, type = "/obj/machinery/door/airlock/maintenance") => o(type, { name });
export const shackDoor = (name: string) => o("/obj/structure/mineral_door/wood", { name });
export const crate = (name: string, desc: string, type = "/obj/structure/closet/crate") => named(type, name, desc);
export const stack = (type: string, amount: number) => o(type, { amount });
const TOXINS = "/obj/machinery/portable_atmospherics/canister/toxins";
const PLASMA = "/obj/item/stack/sheet/mineral/plasma";

/** Paint on the deck round somewhere to be kept clear */
export function keepClear(S: Site, x: number, y: number, w: number, h: number) {
  const line = (i: number, j: number, dir: number) => S.deckTiles.has(`${S.x0 + i},${S.y0 + j}`) && S.put(i, j, o("/obj/effect/turf_decal/stripes/line", { dir }));
  for (let i = x; i < x + w; i++) line(i, y, SOUTH), line(i, y + h - 1, NORTH);
  for (let j = y; j < y + h; j++) line(x, j, WEST), line(x + w - 1, j, EAST);
}

/** Dirt, litter and lichen, the way years of nobody sweeping leave it */
export function weather(S: Site, dice: Dice, much = 0.12) {
  for (const k of S.deckTiles) {
    const [x, y] = k.split(",").map(Number);
    if (S.g.objsAt(x, y).length) continue;
    const r = dice.next();
    if (r < much * 0.35) S.g.add(x, y, V.DECAL, { iconState: `lichen${dice.int(0, 2)}` });
    else if (r < much * 0.6) S.g.add(x, y, V.DECAL, { iconState: `rubbish${dice.int(0, 2)}` });
    else if (r < much) S.g.add(x, y, DIRT);
  }
}

// ================= the gas works =================
export function gasWorks(S: Site, dice: Dice) {
  S.deck(0, 3, 36, 21, V.PLATE, 3).deck(24, 22, 9, 8, V.GRATE, 1).deck(5, 0, 12, 4, V.PLATE, 1);
  // The bund round the spheres, and the walk to the stills
  S.deck(2, 4, 13, 7, V.GRATE, 1).deck(27, 9, 8, 7, V.GRATE, 1);

  // Control
  S.room(2, 15, 11, 8, V.W_WORKS, V.TILE_DARK);
  S.door(7, 15, V.TILE_DARK, door("Control", "/obj/machinery/door/airlock/engineering/glass"));
  S.windows([[4, 15], [5, 15], [9, 15], [10, 15], [2, 18], [2, 19]]);
  S.put(4, 21, "/obj/machinery/computer/atmos_alert").put(5, 21, "/obj/machinery/computer/monitor").put(6, 21, "/obj/machinery/computer/station_alert");
  S.put(5, 20, o("/obj/structure/chair/office", { dir: NORTH })).put(8, 21, V.GAUGE).put(9, 21, V.GAUGE).put(10, 21, V.MANIFOLD).put(11, 21, "/obj/structure/closet/toolcloset");
  S.put(11, 18, V.DESK, paper("works shift book", "The last filled page, in a square hand.<br><br><b>Day 198.</b> Flare burning with all three feeds shut. Checked it by hand, twice. Whatever it is burning, it isn't ours.<br><b>Day 203.</b> Followed the riser down with a lamp on a line. The gas comes up the outside of the Main Anchor. It is very clean. It smells of nothing at all, and the lads who breathed it slept like babies for a day.<br><b>Day 209.</b> Told Marrick. Marrick says bottle it and stop asking.<br><b>Day 211.</b> Bottled it. Stopped asking. Left the flare on, so that people can find their way back."));
  S.put(11, 17, o("/obj/structure/chair/office", { dir: NORTH })).put(3, 16, "/obj/structure/closet/emcloset").put(11, 16, "/obj/machinery/space_heater").put(9, 18, "/obj/item/clothing/head/hardhat/orange", OIL).put(3, 21, WEB);
  S.lights([5, 21, NORTH], [9, 21, NORTH], [11, 19, EAST]).hang(7, 21, mount("/obj/structure/sign/warning/nosmoking", "sign", undefined, NORTH));

  // The filling shed
  S.room(15, 15, 12, 8, V.W_WORKS, V.GRATE);
  S.door(20, 15, V.GRATE, door("Filling Shed", "/obj/machinery/door/airlock/engineering")).door(21, 15, V.GRATE, door("Filling Shed", "/obj/machinery/door/airlock/engineering")).door(26, 18, V.GRATE, door("Filling Shed"));
  S.windows([[17, 15], [18, 15], [23, 15], [24, 15]]);
  S.each([[16, 21], [17, 21], [18, 21]], TOXINS).each([[20, 21], [21, 21]], V.BOTTLES).each([[23, 21], [24, 21]], V.BOTTLES_SPENT).each([[16, 16], [17, 16]], V.MANIFOLD);
  S.put(25, 21, "/obj/structure/tank_dispenser/plasma").put(25, 16, TABLE, stack(PLASMA, 20), "/obj/item/wrench").put(24, 16, TABLE, "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full");
  S.put(16, 18, crate("fuel cut, best", "Stencilled MERIDIAN No. 1. SHIPS' USE. It is heavier than it looks.", "/obj/structure/closet/crate/secure/plasma"), stack(PLASMA, 25)).put(19, 18, V.TROLLEY_WASH, OIL).put(22, 19, OIL);
  S.lights([18, 21, NORTH], [23, 21, NORTH], [16, 19, WEST]);

  // The spheres and the stills
  for (const x of [5, 11]) S.put(x, 6, V.SPHERE, V.BULK).put(x - 1, 6, V.BULK).put(x + 1, 6, V.BULK);
  S.put(8, 6, V.MANIFOLD).put(2, 7, V.GAUGE).put(30, 12, V.STILL[0]).put(33, 12, V.STILL[1]).put(28, 12, V.GAUGE);
  const line = new Pipeline();
  const at = (...p: Pt[]) => p.map(([x, y]): Pt => [S.x0 + x, S.y0 + y]);
  line.run(...at([5, 5], [5, 4], [16, 4], [16, 11], [30, 11], [30, 12])).run(...at([11, 5], [11, 4])).run(...at([33, 12], [33, 11], [30, 11])).run(...at([27, 11], [27, 24], [29, 24], [29, 26])).run(...at([16, 11], [16, 14]));
  line.place(S.g, () => true);
  // Vesper's trunk line, under another flag
  for (let y = S.y0; y < S.y0 + S.h; y++) for (let x = S.x0; x < S.x0 + S.w; x++) for (const a of S.g.objsAt(x, y)) if (a.type.includes("/vesper/pipeline")) a.vars = { ...a.vars, name: "gas main", desc: "A main as thick as a man's body, MERIDIAN cast into every flange. It is faintly warm, and something is moving in it.", color: "#c8e0d0" };
  S.put(29, 26, V.FLARE).put(28, 24, find(5, "The Flare That Won't Go Out", "Every feed to the stack has been shut for years, and it burns as high as ever on gas that rises along the spire. It leans a few degrees out of true, at the same angle all day, and the angle points at Candlewick."));

  // The yard
  keepClear(S, 18, 7, 7, 4), keepClear(S, 18, 13, 6, 2);
  S.put(21, 8, marker("the Gas Works", "fuel")).put(19, 13, V.LAMP).put(24, 13, V.LAMP).put(1, 12, V.LAMP).put(33, 18, V.LAMP).put(25, 28, V.LAMP_DEAD);
  S.put(23, 5, V.BOTTLES).put(24, 5, V.BOTTLES).put(26, 6, V.CABLE_DRUM).put(28, 6, crate("spares", "Valve wheels, mostly.", "/obj/structure/closet/crate/engineering"), "/obj/item/stack/cable_coil", stack("/obj/item/stack/sheet/metal", 30), "/obj/item/weldingtool");
  S.put(18, 6, V.SIGN("warn")).put(7, 1, TOXINS).put(8, 1, TOXINS).put(10, 1, V.TROLLEY).put(13, 1, V.CABLE_DRUM).put(14, 2, V.LAMP).put(6, 2, V.HOOK);
  S.put(31, 19, named("/obj/effect/decal/remains/human", "remains of a stoker", "Sitting with his back against the shed, facing the flare, with his boots off. He looks to have been comfortable."), "/obj/item/clothing/mask/gas", "/obj/item/reagent_containers/food/drinks/flask");
  S.put(dice.int(28, 31), 28, V.HOOKWING).put(25, 25, V.HOOKWING);
  weather(S, dice);
}

// ================= the winch house =================
export function winchHouse(S: Site, dice: Dice) {
  S.deck(0, 4, 34, 21, V.PLATE, 3).deck(24, 5, 10, 18, V.FROST, 1).deck(11, 2, 11, 3, V.GRATE, 1);
  // The house, open to the south, and the hole the cable goes down
  S.room(9, 14, 15, 11, V.W_WORKS, V.GRATE);
  S.floor(14, 14, 5, 1, V.GRATE);
  S.hole(15, 7, 3, 5).turf(15, 7, V.PLATE);
  S.turf(17, 7, V.PLATE);
  S.put(16, 7, V.GALLOWS).put(15, 7, V.BULK).put(17, 7, V.BULK);
  keepClear(S, 13, 5, 7, 8);
  S.put(16, 18, V.WINCH, V.BULK).put(15, 18, V.BULK).put(17, 18, V.BULK);
  S.put(12, 18, V.GAUGE).put(20, 18, V.MANIFOLD).put(22, 23, V.BOTTLES).put(10, 23, "/obj/structure/closet/toolcloset").put(11, 23, "/obj/structure/closet/firecloset").put(22, 20, V.HAMMOCK[1]).put(10, 20, V.CABLE_DRUM);
  S.put(22, 15, WTABLE, paper("winchman's log", "<b>D. Quill, winchman.</b><br><br><b>Day 190.</b> Night gang took the hook down past the four mile mark. Cable went slack, as if somebody had stood it on a floor.<br><b>Day 196.</b> Marrick wants the anchor chain cut and sold off for scrap. Took a gang nine weeks to get one link out of it. By morning there was a new one.<br><b>Day 207.</b> Sent down the canteen with soup for the cutting gang. It came up with all the mugs washed, and stacked, and still warm. I don't have a gang down there. I have never had a gang down there.<br><b>Day 211.</b> Everybody who is going is going. Forty to a hook, singing. I will bring the hook up after the last of them, and then I'll go down by the ladder, I suppose, since somebody must work the winch."), "/obj/item/reagent_containers/food/drinks/mug");
  S.put(21, 15, STOOL).put(13, 16, OIL).put(19, 16, OIL).put(16, 16, o("/obj/effect/turf_decal/caution/stand_clear", {}));
  S.lights([12, 23, NORTH], [20, 23, NORTH], [10, 17, WEST], [22, 17, EAST]);
  S.put(16, 5, named("/obj/structure/closet/crate", "canteen on the hook", "Four miles of cable, wound in, clean and dry, with a canteen on the hook. There are forty mugs in it, washed and stacked, and if you put your palm to the last of them it is warm."));
  S.put(18, 5, "/obj/structure/closet/crate/internals").put(13, 10, V.SIGN("warn")).put(19, 10, V.LAMP).put(13, 6, V.LAMP).put(11, 9, V.TROLLEY).put(13, 3, V.BENCH).put(19, 3, V.BENCH);

  // The assay office
  S.room(1, 14, 7, 8, V.W_SHACK, V.BOARDS);
  S.door(7, 17, V.BOARDS, shackDoor("assay office"));
  S.windows([[4, 14]]);
  S.put(2, 20, "/obj/machinery/autolathe").put(3, 20, V.HAILSTONE).put(5, 20, WTABLE, stack("/obj/item/stack/ore/gold", 8), stack("/obj/item/stack/ore/diamond", 2)).put(6, 20, WTABLE, stack("/obj/item/stack/ore/titanium", 12), "/obj/item/pickaxe/mini").put(2, 17, V.DESK_FILES, paper("assay notes", "Stone 4417, 80 lb. Rings: 1,104. Ice, iron, ice, iron, and a skin of plasma every eleventh ring.<br><br>Every stone out of the storm is the same. They fall, they are carried up, they take on a ring, they fall. I counted back. All of them began inside the same week, eleven hundred years ago. Something down there was <i>switched on</i>.<br><br>P.S. Drill the middles. That's where the good stuff is."));
  S.put(2, 16, CHAIR(NORTH)).put(2, 15, "/obj/structure/ore_box").put(6, 15, "/obj/structure/closet/crate/miningcar", stack("/obj/item/stack/ore/silver", 14)).bulbs([4, 20, NORTH]);

  // The hail yard: stones in their nets, too big to bring indoors
  const rocks: [number, number, number][] = [[28, 19, 2.3], [31, 14, 1.8], [26, 9, 1.5], [31, 7, 1.6]];
  for (const [cx, cy, r] of rocks) {
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (Math.hypot(x - cx, y - cy) > r || x > 32 || y > 22) continue;
        S.turf(x, y, dice.chance(0.5) ? V.HAIL[0] : dice.pick(V.HAIL));
      }
    }
  }
  S.put(28, 11, marker("the Hail Yard", "ore")).each([[25, 14], [25, 16], [31, 10], [24, 6]], V.HAILSTONE).put(28, 14, V.HOOK).put(26, 12, "/obj/item/pickaxe").put(24, 19, "/obj/structure/rack", "/obj/item/pickaxe/drill", "/obj/item/clothing/head/hardhat/orange", "/obj/item/storage/bag/ore").put(25, 21, V.LAMP).put(24, 11, V.LAMP).put(29, 5, V.CABLE_DRUM);
  S.put(3, 11, V.BENCH).put(5, 8, V.TROLLEY_WASH).put(4, 6, V.LAMP).put(8, 11, V.CABLE_DRUM).put(7, 6, V.BOTTLES_SPENT);
  S.put(3, 9, V.HOOKWING);
  weather(S, dice);
}

// ================= the Row =================
/** What there is in a cabin, five tiles by four: `x` and `y` are its south-west floor tile, and `out` the way its door
 *  is, which is on its second row */
type Cabin = (S: Site, x: number, y: number, dice: Dice) => void;
const CABINS: Cabin[] = [
  // Three shifts, three hammocks
  (S, x, y) => void S.put(x, y + 3, V.HAMMOCK[0]).put(x + 2, y + 3, V.HAMMOCK[1]).put(x + 4, y + 3, V.HAMMOCK[2]).put(x, y, "/obj/structure/closet/cabinet").put(x + 4, y, WTABLE, "/obj/item/toy/cards/deck", stack("/obj/item/stack/spacecash/c10", 3)).put(x + 3, y, STOOL).put(x + 2, y + 1, "/obj/item/clothing/shoes/workboots"),
  // A family's
  (S, x, y) => void S.put(x, y + 3, BED, SHEET("/patriot")).put(x + 1, y + 3, BED, SHEET("/green")).put(x + 4, y + 3, V.HAMMOCK[2]).put(x + 3, y + 3, "/obj/item/toy/plush/carpplushie").put(x, y, "/obj/structure/dresser").put(x + 2, y, WTABLE, paper("a child's drawing", "A town on strings. Every string goes to the same place. At the bottom there is a very large person, drawn in black crayon, holding all of them, and smiling."), "/obj/item/toy/crayon/purple").put(x + 3, y, STOOL),
  // The still
  (S, x, y) => void S.put(x, y + 3, "/obj/structure/fermenting_barrel").put(x + 1, y + 3, "/obj/structure/fermenting_barrel").put(x + 2, y + 3, V.BOTTLES_SPENT).put(x + 4, y + 3, V.GAUGE).put(x, y, WTABLE, "/obj/item/reagent_containers/food/drinks/bottle/gin", "/obj/item/reagent_containers/food/drinks/bottle/gin").put(x + 1, y, WTABLE, "/obj/item/reagent_containers/food/drinks/drinkingglass").put(x + 4, y, crate("empties", "For return. There was a deposit."), "/obj/item/reagent_containers/food/drinks/bottle/rum", "/obj/item/lighter"),
  // The nurse's
  (S, x, y) => void S.put(x, y + 3, BED, SHEET("/medical")).put(x + 2, y + 3, BED, SHEET("/medical")).put(x + 4, y + 3, TABLE, "/obj/item/storage/firstaid/o2", "/obj/item/storage/firstaid/regular").put(x, y, "/obj/structure/closet/crate/medical", "/obj/item/stack/medical/gauze", "/obj/item/stack/medical/ointment").put(x + 4, y, V.DESK, paper("sick list", "Falls, 14. Falls, 9. Falls, 17. Frostbite, 3. Thin chest, 22.<br><br>Then, from Day 180: Slept well, 40. Slept well, 71. Slept well, 160. <i>Everybody tells me the same dream and they are all pleased about it. A long stair, and somebody at the bottom putting a kettle on.</i>")),
  // The regatta captain's
  (S, x, y) => void S.put(x, y + 3, BED, SHEET("/captain")).put(x + 2, y + 3, WTABLE, "/obj/item/reagent_containers/food/drinks/trophy").put(x + 3, y + 3, WTABLE, "/obj/item/twohanded/binoculars").put(x + 4, y + 3, "/obj/structure/closet/cabinet").put(x, y, V.CABLE_DRUM).put(x + 2, y, V.WASHING[1]).put(x + 4, y, "/obj/item/tank/jetpack/oxygen", "/obj/item/clothing/head/flatcap"),
  // The tally room
  (S, x, y) => void S.put(x, y + 3, V.DESK_FILES).put(x + 1, y + 3, V.DESK_FILES).put(x + 4, y + 3, V.BAROMETER).put(x + 2, y, find(5, "The Tally on the Wall", "Two hundred and eleven strokes in pencil, one a day, and beside every eleventh the height of the town by a plumb line. It had come down by one chain link each time. The last line says: nobody hurt by it. it only wants us closer.")).put(x, y, STOOL).put(x + 4, y, WTABLE, "/obj/item/pen", paper("letter, not sent", "Dear Mam, the pay is late again but I am well and it is quieter here than you'd think. We are to go down and see the bottom. All the shift is going, and Ma Penhallow has packed sandwiches. They say it is warm. I will write from there if there is a post.")),
];
export const CABIN_KINDS = CABINS.length;

export function theRow(S: Site, dice: Dice) {
  S.deck(7, 0, 3, 32, V.PLANKS).deck(26, 0, 3, 32, V.PLANKS).deck(10, 9, 16, 3, V.PLANKS).deck(10, 21, 16, 3, V.PLANKS);
  S.deck(10, 2, 16, 5, V.PLATE).deck(10, 26, 16, 5, V.PLANKS);
  // Eight cabins, hung either side: each found its own walls
  const kinds = dice.shuffle([0, 1, 2, 3, 4, 5, 0, 1]);
  const walls = [V.W_SHACK, V.W_SHACK, V.W_WORKS, V.W_CANVAS];
  const floors = [V.BOARDS, V.BOARDS, V.LINO, V.CARPET];
  let n = 0;
  for (const y of [1, 9, 17, 25]) {
    for (const x of [0, 29]) {
      const west = x === 0;
      S.room(x, y, 7, 6, dice.pick(walls), dice.pick(floors));
      S.door(west ? 6 : 29, y + 2, V.BOARDS, shackDoor(`Number ${n + 1}, the Row`));
      S.windows([[west ? 6 : 29, y + 4]]);
      CABINS[kinds[n]](S, x + 1, y + 1, dice);
      S.bulbs([west ? 1 : 34, y + 3, west ? WEST : EAST]);
      n++;
    }
  }
  // The galley
  S.room(12, 12, 12, 9, V.W_SHACK, V.LINO);
  S.door(18, 12, V.LINO, shackDoor("Penhallow's")).door(17, 20, V.LINO, shackDoor("Penhallow's"));
  S.windows([[15, 12], [21, 12], [14, 20], [21, 20]]);
  S.each([[13, 16], [14, 16], [15, 16], [16, 16]], "/obj/structure/table/wood/bar").put(14, 18, "/obj/machinery/microwave").put(13, 19, "/obj/structure/closet/chefcloset").put(16, 19, "/obj/structure/closet/crate/freezer", "/obj/item/reagent_containers/food/snacks/carpmeat", "/obj/item/reagent_containers/food/snacks/carpmeat").put(13, 18, "/obj/structure/sink/kitchen");
  S.each([[15, 15], [13, 15]], "/obj/structure/chair/stool/bar").each([[20, 17], [21, 14], [14, 14]], "/obj/structure/table/wood").each([[19, 17], [20, 14], [13, 14]], CHAIR(EAST)).each([[21, 17], [22, 14], [15, 14]], CHAIR(WEST)).put(22, 19, "/obj/machinery/jukebox");
  S.put(20, 17, paper("Penhallow's slate", "<b>OWING.</b> Everybody.<br><br>Soup, 2. Soup with something in it, 3. <s>Meat</s>.<br><br><b>DAY 211: ALL SLATES WIPED.</b> Kitchen closed. Gone down with the rest. Help yourself, and wash up after.")).put(21, 14, "/obj/item/reagent_containers/food/drinks/britcup").put(14, 14, "/obj/item/kitchen/fork").put(13, 16, "/obj/item/reagent_containers/food/drinks/mug").put(16, 16, "/obj/item/kitchen/knife");
  S.lights([14, 19, NORTH], [20, 19, NORTH], [22, 15, EAST]).put(18, 15, DIRT);
  // The gardens, below, under a cracked gutter
  for (let i = 0; i < 6; i++) S.put(12 + i * 2, 5, V.TRAY[i % 3]).put(12 + i * 2, 3, V.TRAY[(i + 1) % 3]);
  S.put(10, 6, "/obj/structure/reagent_dispensers/watertank").put(25, 6, "/obj/structure/closet/crate/hydroponics", "/obj/item/seeds/tomato", "/obj/item/seeds/wheat", "/obj/item/seeds/potato", "/obj/item/cultivator").put(25, 2, V.LAMP);
  // The top deck, where there was a regatta
  S.each([[11, 30], [13, 30], [15, 30], [17, 30], [19, 30], [21, 30], [23, 30]], V.BUNTING).put(12, 28, V.KIOSK[0]).put(23, 28, V.KIOSK[2]).each([[15, 27], [20, 27]], V.BENCH).put(17, 28, "/obj/structure/piano").put(18, 26, V.LAMP);
  S.put(8, 7, V.WASHING[0]).put(27, 7, V.WASHING[1]).put(8, 15, V.WASHING[2]).put(27, 23, V.WASHING[0]).put(9, 24, V.LAMP).put(26, 16, V.LAMP).put(9, 0, V.LAMP_DEAD).put(11, 10, V.TROLLEY_WASH).put(24, 22, crate("mission crate", "WARM THINGS FOR THE CHILDREN OF THE SKY. The coats in it are all one size, and it is a large size."), "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/shoes/winterboots");
  S.put(20, 28, V.DRIFTER).put(13, 23, V.DRIFTER);
  weather(S, dice, 0.16);
}

// ================= the counting house =================
export function countingHouse(S: Site, dice: Dice) {
  S.deck(0, 0, 32, 26, V.PLATE, 2);
  S.room(2, 6, 28, 18, V.W_OFFICE, V.TILE);
  S.wall(3, 14, 28, 14, V.W_OFFICE).wall(11, 7, 11, 13, V.W_OFFICE).wall(20, 7, 20, 13, V.W_OFFICE);
  S.floor(3, 15, 7, 8, V.CARPET).floor(22, 15, 7, 8, V.BOARDS).floor(3, 7, 8, 7, V.LINO).floor(21, 7, 8, 7, V.LINO);
  S.room(10, 14, 12, 10, V.W_VAULT, V.VAULT);
  const glass = "/obj/machinery/door/airlock/public/glass";
  S.door(15, 6, V.TILE, door("Meridian Lift & Gas", glass)).door(16, 6, V.TILE, door("Meridian Lift & Gas", glass)).door(11, 9, V.TILE, door("Clerks", glass)).door(20, 9, V.TILE, door("Records")).door(6, 14, V.CARPET, door("Director", "/obj/machinery/door/airlock/wood")).door(25, 14, V.BOARDS, door("Board Room", "/obj/machinery/door/airlock/wood")).door(15, 14, V.VAULT, door("Pay Vault", "/obj/machinery/door/airlock/vault"));
  S.windows([[13, 6], [18, 6], [5, 6], [6, 6], [8, 6], [23, 6], [25, 6], [26, 6], [2, 10], [29, 10], [2, 19], [29, 19], [5, 23], [6, 23], [25, 23], [26, 23]]);
  // The hall, and the pay windows
  S.each([[12, 11], [13, 11], [14, 11], [15, 11], [16, 11], [17, 11]], "/obj/structure/table/reinforced").put(13, 11, V.PAY_PACKETS).put(16, 11, "/obj/item/stamp", paper("pay window notice", "By order: wages are payable only to the person named on the packet, on presentation of that person. Packets may not be collected by wives, brothers, creditors or the dead.<br><br>Automatic auditors have been engaged and will enforce this.<br><br><i>Y. Marrick, Director</i>")).each([[13, 12], [16, 12]], o("/obj/structure/chair/office", { dir: SOUTH })).each([[12, 8], [19, 8]], V.BENCH);
  S.lights([13, 13, NORTH], [18, 13, NORTH], [12, 7, WEST], [19, 11, EAST]).put(19, 7, "/obj/item/twohanded/required/kirbyplants/dead").put(12, 13, "/obj/structure/filingcabinet/chestdrawer").put(14, 9, RUBBISH[0]).put(17, 8, RUBBISH[2]);
  // The clerks
  for (const [x, y] of [[4, 12], [7, 12], [4, 9], [7, 9]] as Pt[]) S.put(x, y, dice.chance(0.5) ? V.DESK : V.DESK_FILES).put(x, y - 1, o("/obj/structure/chair/office", { dir: NORTH }));
  S.put(10, 13, "/obj/structure/reagent_dispensers/water_cooler").put(3, 13, "/obj/structure/filingcabinet").put(9, 7, "/obj/machinery/photocopier").lights([5, 13, NORTH], [9, 13, NORTH], [3, 8, WEST]).put(5, 10, RUBBISH[1]);
  // Records
  for (const y of [8, 10, 12]) S.each([[23, y], [24, y], [26, y], [27, y]], y === 10 ? "/obj/structure/filingcabinet" : "/obj/structure/bookcase/random/reference");
  S.put(21, 13, V.DESK_FILES).put(22, 13, "/obj/structure/filingcabinet/chestdrawer", paper("mooring account", "<b>LIFT.</b> Balloons to hold the town level against the wind, per year: 41,000.<br><b>ALTERNATIVE.</b> One anchor, found on site. Eight chains, found on site, already attached to it. Cost: nil.<br><br>Resolved: that the town be made fast to it by night, that it be called a Meridian Patent, and that it be painted.<br><br>In another hand: <i>and what was it for, before it was ours?</i><br>In the first hand: <i>Not minuted.</i>")).lights([24, 13, NORTH], [28, 9, EAST]).put(22, 8, V.AUDITOR);
  // The director's room
  S.put(5, 20, V.DESK, paper("Director Marrick, private", "They can keep the town. I have had the books weighed and they will fit in the airship; the staff will not.<br><br>It has taken in nineteen links. Valcourt says that an anchor does not take in chain unless somebody means to go somewhere, and looked at me as if I should be able to say who.<br><br>I leave by the <i>Fair Dealing</i> tonight. If she is held at the mast by a trifle of wind I shall be extremely angry with the wind.")).put(5, 21, o("/obj/structure/chair/comfy/brown", { dir: SOUTH })).put(3, 22, "/obj/structure/safe", stack("/obj/item/stack/spacecash/c1000", 2), stack("/obj/item/stack/sheet/mineral/gold", 5), "/obj/item/clothing/accessory/medal/gold").put(9, 22, "/obj/structure/bookcase/random/nonfiction").put(8, 22, "/obj/structure/bookcase/random/fiction").put(9, 16, WTABLE, "/obj/item/reagent_containers/food/drinks/bottle/cognac").put(3, 16, "/obj/item/twohanded/required/kirbyplants/dead").lights([7, 22, NORTH], [3, 18, WEST]);
  // The board room
  S.each([[24, 18], [25, 18], [26, 18], [24, 19], [25, 19], [26, 19]], "/obj/structure/table/wood/fancy/black").each([[24, 20], [26, 20]], o("/obj/structure/chair/comfy/black", { dir: SOUTH })).each([[24, 17], [26, 17]], o("/obj/structure/chair/comfy/black", { dir: NORTH })).put(25, 19, "/obj/item/reagent_containers/food/drinks/bottle/champagne").put(24, 18, paper("minutes", "Item 1. The town continues steady.<br>Item 2. The town continues steady <i>because it is tied down</i> (Dr Valcourt, from the floor. Dr Valcourt was asked to leave the floor).<br>Item 3. Wages. Deferred.")).put(28, 22, "/obj/structure/closet/cabinet").put(22, 22, V.CHART_TABLE).lights([27, 22, NORTH], [28, 16, EAST]);
  // The vault
  S.each([[12, 21], [13, 21], [14, 21], [17, 21], [18, 21], [19, 21], [12, 18], [13, 18], [18, 18], [19, 18]], V.PAY_PACKETS).each([[12, 22], [19, 22]], "/obj/structure/safe", stack("/obj/item/stack/spacecash/c1000", 3)).each([[11, 16], [20, 16]], TABLE, stack("/obj/item/stack/spacecash/c500", 4)).put(15, 22, TABLE, stack("/obj/item/stack/sheet/mineral/gold", 10)).put(16, 22, TABLE, stack("/obj/item/stack/sheet/mineral/silver", 20)).put(11, 19, crate("wages, three quarters", "Coin, by weight. It would take four people to lift and one to explain.", "/obj/structure/closet/crate/goldcrate"), stack("/obj/item/stack/spacecash/c200", 10), stack("/obj/item/stack/sheet/mineral/gold", 5));
  S.put(16, 19, find(10, "The Payroll", "Three hundred and twelve packets, made up to the penny, dated for a Friday on which there was nobody left to be paid. One has been opened after all, from the inside of the vault: the money is untouched, and somebody has signed for it with a small circle with a line through it.")).put(14, 17, V.AUDITOR).put(18, 20, V.AUDITOR).lights([14, 22, NORTH], [17, 22, NORTH]);
  // The forecourt
  S.put(16, 3, marker("the Counting House", "credits")).put(11, 4, V.SIGN("pay")).put(6, 4, V.LAMP).put(25, 4, V.LAMP).put(9, 2, V.BENCH).put(21, 2, V.BENCH).put(20, 4, V.TROLLEY).put(4, 3, V.TROLLEY).put(27, 3, V.KIOSK[1]).put(1, 20, V.CABLE_DRUM).put(30, 12, V.LAMP);
  weather(S, dice, 0.09);
}
