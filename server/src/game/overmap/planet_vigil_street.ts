// The middle of the Vigil (a departure, docs/2026-12-21-frontier.md): the Street, a square of brick with front doors
// on it, going all the way round the orchard and the playhouse. The orchard is under glass, and alive. What is behind
// the other doors is dealt out afresh every round: three rows of homes, no two alike, a school, a hospital, a
// cookhouse, the baths and a clockmaker's. And the barge Fair Shares, which came to break her up, and didn't.
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { DISCOVERY, FIELD_SCANNER, SURVEY_MARKER } from "../frontier/parts";
import { PAD, PAD_X, PAD_Y, named, o, paper, type Obj } from "./planet_parts";
import { Hull, isVoid, isWall, type Pieces, type Pt, type Wreck } from "./planet_vigil_kit";
import * as L from "./planet_vigil_life";
import * as V from "./planet_vigil_parts";

export const marker = (markerName: string, pays: string) => o(SURVEY_MARKER, { markerName, pays });
export const find = (worth: 5 | 10 | 20, title: string, note: string) => o(DISCOVERY, { title, note, worth });
export const stack = (type: string, amount: number) => o(type, { amount });
export const crate = (name: string, desc: string, type = "/obj/structure/closet/crate") => named(type, name, desc);
export const BONES = "/obj/effect/decal/remains/human";
const TABLE = "/obj/structure/table";

// ================= behind the front doors =================
/** Homes, seven tiles by three, with the front door in the middle of the right-hand end */
const HOMES: { rows: string[]; pieces: Pieces }[] = [
  { rows: ["BSkK.w.", "B.rr...", "c.t?..C"], pieces: { B: V.BUNK, S: V.SHELF, k: V.STOVE, K: V.SINK, w: V.WARDROBE, r: V.RUG, c: V.CRADLE, t: V.TABLE_LAID, C: V.CLOCK } },
  { rows: ["OO.PLs.", "..rr...", "b.a?.p."], pieces: { O: V.BOOKS, P: V.PORTRAIT, L: V.LOOM, s: V.STOOL, r: V.RUG, b: V.BED, a: V.ARMCHAIR, p: V.PLANT } },
  { rows: ["B.B.kK.", "..h....", "?rr.gs."], pieces: { B: V.BUNK, h: V.HORSE, k: V.STOVE, K: V.SINK, r: V.RUG, g: V.TABLE_GAME, s: V.STOOL } },
  { rows: ["w.CO.S.", "b.....", "b.?.ap."], pieces: { w: V.WARDROBE, C: V.CLOCK, O: V.BOOKS, S: V.SHELF, b: V.BED, a: V.ARMCHAIR, p: V.PLANT } },
  { rows: ["kKStSk.", "...s...", "p.?..tt"], pieces: { k: V.STOVE, K: V.SINK, S: V.SHELF, t: [V.TABLE, paper("a letter, propped on the jug", "Dear whoever has the house next,<br><br>The tap wants a quarter turn past shut. The third board sings; we never found out why, and by now it would be missed.<br><br>We were very happy here. I don't say it to boast. I only think that a house ought to be told.")], s: V.STOOL, p: V.PLANT } },
  { rows: ["Bw.PP..", "...rr..", "c?.ag.."], pieces: { B: V.BUNK, w: V.WARDROBE, P: V.PORTRAIT, r: V.RUG, c: V.CRADLE, a: V.ARMCHAIR, g: V.TABLE_GAME } },
  { rows: ["OOOO.C.", ".a.t...", "b.?..O."], pieces: { O: V.BOOKS, C: V.CLOCK, a: V.ARMCHAIR, b: V.BED, t: [V.TABLE, paper("pages in several hands", "<b>THINGS WE ARE FAIRLY SURE A SKY WAS</b><br><br>1. Blue. (My nan's nan.)<br>2. Bigger than the Street. (Agreed.)<br>3. Wet, sometimes. (Disputed.)<br>4. You could see it without going anywhere.<br>5. It didn't belong to anybody.<br><br><i>Under this, very small:</i> 6. You'd miss it.")] } },
  { rows: ["LLw.k..", "s..rr..", "b.?t.p."], pieces: { L: V.LOOM, w: V.WARDROBE, k: V.STOVE, s: V.STOOL, r: V.RUG, b: V.BED, t: V.TABLE_LAID, p: V.PLANT } },
  { rows: ["B.SkKC.", "h..r...", "h?.gs.."], pieces: { B: V.BUNK, S: V.SHELF, k: V.STOVE, K: V.SINK, C: V.CLOCK, h: V.HORSE, r: V.RUG, g: V.TABLE_GAME, s: V.STOOL } },
  { rows: ["WPw.O..", "..r....", "b?.at.."], pieces: { W: V.CLOCKWALL, P: V.PORTRAIT, w: V.WARDROBE, O: V.BOOKS, r: V.RUG, b: V.BED, a: V.ARMCHAIR, t: [V.TABLE, "/obj/item/reagent_containers/food/drinks/bottle/wine"] } },
];

/** Whole rooms, eleven tiles by seven, with their way in at the middle of the top */
interface Trade {
  name: string;
  floor: string;
  rows: string[];
  pieces: Pieces;
  /** Whether it could have kept its air */
  keeps: boolean;
}
const TRADES: Trade[] = [
  {
    name: "the hospital", floor: V.TILE, keeps: true,
    rows: ["mm.s...s.mm", "d..c...c..?", "c.s.....s.c", "...........", "c.s.u.c.s.c", "d.........d", "S.c.w.t.c.x"],
    pieces: {
      m: V.MEDCASE, s: V.SCREEN, d: V.DRIP, c: V.COT, u: V.COT_USED, S: V.SINK, w: V.SHELF, x: [crate("dressings", "Boiled, rolled, and sewn into packets of ten.", "/obj/structure/closet/crate/medical"), "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/o2", "/obj/item/stack/medical/gauze", "/obj/item/reagent_containers/hypospray/medipen"],
      t: [V.TABLE, paper("ward book, last pages", "<b>Second week.</b> Sixty in, eleven out on their feet. Lagging gang bring lamps down off the Street without being asked.<br><b>Fifth week.</b> Air good on three decks. Nobody new in. I keep looking at the door.<br><b>Ninth week.</b> Went to Teck about the berths. Forty. I said I'd go last, being the doctor, and Teck said that's what everybody has said, there's quite a queue for last.<br><br>Swept up. Left the doors on the latch.")],
    },
  },
  {
    name: "the cookhouse", floor: V.TILE, keeps: false,
    rows: ["RR.k...k.RS", "..?.......b", "C.CBC.CBC.b", "...........", ".LLLL.LLLL.", ".ffff.ffff.", "p...t.....p"],
    pieces: {
      R: V.RANGE, k: V.SINK, S: V.SHELF, b: V.DRUMS, C: V.COUNTER, B: V.COUNTER_BREAD, L: V.LONGTABLE, f: V.FORM, p: V.PLANT,
      t: [V.TABLE, "/obj/item/reagent_containers/glass/bowl", paper("cookhouse rota", "Mon: soup. Tue: the other soup. Wed: apples. Thu: apples, but hot. Fri: ask Bex.<br><br><b>LIGHT NIGHT:</b> everything. Get the long table out on the Street. Nine chairs to be left empty along the one side, as usual, and somebody say what for, there's new children.")],
    },
  },
  {
    name: "the baths", floor: V.TILE, keeps: false,
    rows: ["HH.......HH", "..U.....U.?", "U.s.....s.U", "...........", "U.w.w.w.w.U", "...........", "l.lbl.lbl.P"],
    pieces: { H: V.COPPER, U: V.TUB, s: V.SCREEN, w: V.WASHING, l: V.LOCKERS, b: V.BENCH, P: V.PIPES },
  },
  {
    name: "the clockmaker's", floor: V.BOARDS, keeps: true,
    rows: ["WWW.....WWW", "..........?", "B.s.....B.W", "...........", "CC..n.n..CC", "............", "S.B.sWB.s.O"].map((r) => r.slice(0, 11)),
    pieces: {
      W: V.CLOCKWALL, B: V.CLOCKBENCH, s: V.STOOL, C: V.CLOCK, S: V.SHELF, O: V.BOOKS,
      n: [V.TABLE, paper("card in the window", "<b>CLOCKS SET BY THE WATCH ROOM, DAILY.</b><br><br>There's no need for them to agree. I only like it when they do.<br><br><i>On the back:</i> They all stopped together. I've had every one of them open, and there is nothing the matter. I think they were being polite.")],
    },
  },
  {
    name: "the wash house", floor: V.PLATE, keeps: false,
    rows: ["HH.......TT", "...........", "w.w.w.w.w.w", "?..........", "w.w.w.w.w.w", "...........", "Tl.L.s.L.lT"],
    pieces: { H: V.COPPER, T: V.TUB, w: V.WASHING, l: V.WARDROBE, L: V.LOOM, s: V.STOOL },
  },
];

const SCHOOL: Pieces = {
  B: V.BLACKBOARD, F: V.FRIEZE, G: V.GLOBE, d: V.DESK_SMALL, s: V.STOOL, h: V.HORSE, b: V.BOOKS, r: V.RUG, S: V.PAPERSTARS, P: V.PLANT,
  T: [V.TABLE, paper("composition, aged nine", "<i>What I would do if we landed.</i><br><br>I would get out and go a long way in one direction and see if it came round again like the Street does. If it did not I would come back and tell Mam.<br><br>Then I would look after the light, because even if we landed SOMEBODY HAS TO.<br><br><i>Ten out of ten. But who would you leave the light with, while you were out walking?</i>")],
};

/** The middle hull. `keepsAir` says whether her school and one of her shops kept their air. Her west and east ends are where the other two were torn from her */
export function street(W: Wreck, keepsAir: boolean[]): { H: Hull; west: Pt; east: Pt } {
  const { dice } = W;
  const H = new Hull(W, 45, 64, 51, 51, "the Street", (x, y) => Math.min(x, 50 - x) + Math.min(y, 50 - y) >= 9, V.RING, "ring");
  const round = (x: number, y: number) => Math.max(Math.abs(x - 25), Math.abs(y - 25));
  const S = H.room("the Street", 10, 10, 31, 31, V.STREET, V.RING, (x, y) => round(x, y) >= 13);

  // ---- the gates: where the passage through the ship used to run ----
  const gates = [H.room("the west gate", 2, 23, 8, 5, V.PLATE), H.room("the east gate", 41, 23, 8, 5, V.PLATE), H.room("the south gate", 22, 2, 7, 8, V.PLATE)];
  H.sign(3, 27, "bow").sign(47, 27, "stern").sign(12, 22, "street").sign(38, 22, "street").sign(20, 12, "street");
  H.each([[7, 23], [7, 27], [43, 23], [43, 27], [22, 7], [28, 7]], V.LAMPPOST).put(22, 4, V.CART).put(28, 4, V.POSTBOX);

  // ---- homes and the school, up and down the two sides ----
  const homes = dice.shuffle([...HOMES]);
  let front = dice.int(0, 8);
  const sides = dice.shuffle<"homes" | "school">(["homes", "homes", "homes", "school"]);
  ([[2, 10, EAST], [2, 29, EAST], [42, 10, WEST], [42, 29, WEST]] as [number, number, number][]).forEach(([x, y, way], i) => {
    const wallX = way === EAST ? 9 : 41;
    const turn = (r: string) => (way === EAST ? r : [...r].reverse().join(""));
    const outside: Pt = [way === EAST ? 10 : 40, 0];
    if (sides[i] === "homes") {
      const rows: [number, number][] = y < 20 ? [[10, 4], [15, 3], [19, 3]] : [[29, 3], [33, 3], [37, 4]];
      for (const [ry, rh] of rows) {
        const h = homes.pop()!;
        const R = H.room("a house on the Street", x, ry, 7, rh, dice.pick([V.MAT, V.BOARDS, V.MAT]));
        H.door(wallX, ry + 1, V.STREET, homeDoorOf(front++));
        H.fit(x, ry, h.rows.map((r) => turn(r.padEnd(7, "."))), h.pieces, "a house on the Street");
        H.light(R, 6).age(R, 0.16);
      }
    } else {
      const held = keepsAir[0];
      const at = held ? V.KEPTROOM : V.RING;
      const R = H.room("the school", x, y, 7, 12, V.BOARDS, at);
      H.lock(wallX, y + 5, way === EAST ? WEST : EAST, held, at, [outside[0], y + 6]);
      H.fit(x, y, ["BB.FF.G", ".......", "d.d.d..", "s.s.s..", "d.d.dS.", "s.s.s..", ".......", "d.d.d..", "s.s.s..", "h.S...b", "r....Tb", "b.?..P."].map(turn), SCHOOL, "the school");
      H.light(R, 5, held ? { lit: true } : {}).age(R, held ? 0.05 : 0.2);
      if (held) W.vital.add(`${45 + x + 3},${64 + y + 5}`);
    }
  });

  // ---- a trade at each end of the other two ----
  const trades = dice.shuffle([...TRADES]);
  // One of them went with whatever was between her pieces
  const lost = trades.find((t) => !t.keeps);
  const open = trades.filter((t) => t !== lost);
  let airs = keepsAir[1] ? 1 : 0;
  ([[10, 2, SOUTH], [30, 2, SOUTH], [10, 42, NORTH], [30, 42, NORTH]] as [number, number, number][]).forEach(([x, y, way], i) => {
    const t = open[i];
    const held = t.keeps && airs-- > 0;
    const at = held ? V.KEPTROOM : V.RING;
    const R = H.room(t.name, x, y, 11, 7, t.floor, at);
    const doorY = way === SOUTH ? 9 : 41;
    if (t.keeps) H.lock(x + 5, doorY, way, held, at, [x + 6, way === SOUTH ? 10 : 40]);
    else H.door(x + 5, doorY, V.STREET, V.HATCH);
    H.fit(x, y, way === SOUTH ? t.rows : [...t.rows].reverse(), t.pieces, t.name);
    H.light(R, 5, held ? { lit: true } : {}).age(R, held ? 0.05 : 0.2);
  });

  // ---- the four corners: cupboards, of the kind every street has ----
  const cupboards = dice.shuffle<Pieces>([
    { a: V.LAMPPOST_DEAD, b: V.CRATE_OLD[0], c: [crate("lamp store", "Wicks, glasses, and one lamplighter's hat."), "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern", "/obj/item/clothing/head/flatcap"] },
    { a: V.DRUMS, b: V.PIPES, c: [crate("somebody's still", "It says VINEGAR. It is not vinegar."), "/obj/item/reagent_containers/food/drinks/bottle/wine", "/obj/item/reagent_containers/food/drinks/bottle/rum"] },
    { a: V.SHELF, b: V.CRATE_OLD[1], c: [crate("toolbox, street gang's", "Every tool has a name burned into the handle, and the names are of tools."), "/obj/item/storage/toolbox/mechanical", "/obj/item/crowbar/large", stack("/obj/item/stack/rods", 30)] },
    { a: V.WARDROBE, b: V.CRATE_OLD[2], c: [crate("best coats", "For Light Night only."), "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/instrument/violin"] },
  ]);
  const bare = (x: number, y: number) => { const t = H.g.getTurf(45 + x, 64 + y); return !isWall(t) && !isVoid(t) && !W.sealed.has(`${45 + x},${64 + y}`) && !H.g.objsAt(45 + x, 64 + y).length; };
  ([[4, 4], [42, 4], [4, 42], [42, 42]] as Pt[]).forEach(([x, y], i) => {
    const R = H.room("a corner cupboard", x, y, 5, 5, V.PLATE);
    const rows = y < 20 ? ["ab.a.", "...?.", "..c..", "...b.", "....."] : ["..b..", ".a...", "..c..", ".?..a", "..b.."];
    H.fit(x, y, x > 20 ? rows.map((r) => [...r].reverse().join("")) : rows, cupboards[i], "a cupboard on the Street");
    // Its door is into the shop beside it, or a house, or wherever isn't holding air
    const [wx, ox] = x < 20 ? [9, 10] : [41, 40];
    const [wy, oy] = y < 20 ? [9, 10] : [41, 40];
    const ways: [number, number, number, number, number, number][] = [];
    for (let j = y; j < y + 5; j++) ways.push([wx, j, ox, j, wx * 2 - ox, j]);
    for (let j = x; j < x + 5; j++) ways.push([j, wy, j, oy, j, wy * 2 - oy]);
    const way = ways.find(([, , a, b, c, d]) => bare(a, b) && bare(c, d));
    if (way) H.door(way[0], way[1], V.PLATE, V.HATCH);
    H.age(R, 0.3);
  });

  // ---- the board for the Street, and what it locks up ----
  const pump = H.room("the pump room", 22, 42, 7, 3, V.GRATE);
  const store = H.room("the Street store", 22, 46, 7, 3, V.HOLDFLOOR);
  H.door(25, 41, V.GRATE, V.HATCH).door(25, 45, V.HOLDFLOOR, V.portal("vigil_ring", "Street store"));
  H.must(27, 44, o(L.BOARD, { section: "ring", need: 1, name: "Street board" })).put(22, 44, V.GAUGES).put(23, 44, V.PIPES).put(22, 42, V.VALVE).put(28, 42, V.PODPUMP);
  H.fit(22, 46, ["AxC.yBC", "...g...", "B.....z"], {
    A: V.CRATE_STACK, B: V.CRATE_OLD[0], C: V.CRATE_OLD[2],
    x: [crate("Light Night box", "Everything for one good evening a year.", "/obj/structure/closet/crate/wooden"), stack("/obj/item/stack/sheet/mineral/silver", 10), "/obj/item/reagent_containers/food/drinks/bottle/champagne", "/obj/item/storage/fancy/candle_box"],
    y: [crate("street fund", "For whoever is short. Take what you need. The last line in the book is <i>paid in, 40</i>.", "/obj/structure/closet/crate/secure/loot")],
    z: [crate("repair stores", "Plate and glass, cut to size for a street with a hole in it.", "/obj/structure/closet/crate/engineering"), stack("/obj/item/stack/sheet/plasteel", 15), stack("/obj/item/stack/sheet/mineral/titanium", 20)],
    g: paper("pinned inside the door", "If the current's off, the jars are where they always are, which is wherever somebody last wanted to read in bed."),
  }, "the Street store");
  H.shut(store).light(pump, 4).light(store, 4);

  // ---- the middle of it all ----
  const up = dice.chance(0.5);
  orchard(H, up ? 24 : 14, dice.chance(0.5) ? EAST : WEST);
  playhouse(H, up ? 14 : 28);

  // ---- and the Street itself ----
  const lampAt: Pt[] = [];
  for (let i = 0; i < 31; i += 6) lampAt.push([10 + i, 12], [10 + i, 38], [12, 10 + i], [38, 10 + i]);
  for (const [x, y] of lampAt) if (round(x, y) >= 13 && !H.g.objsAt(45 + x, 64 + y).length && !nearDoor(H, x, y)) H.put(x, y, dice.chance(0.72) ? V.LAMPPOST : V.LAMPPOST_DEAD);
  const wares = dice.shuffle([V.STALL[0], V.STALL[1], V.STALL[2], V.NOTICES, V.CART, V.BENCH, V.BENCH, V.BENCH, V.BENCH, V.TUBPLANT, V.TUBPLANT, V.TUBPLANT, V.TUBPLANT, V.POSTBOX, V.TABLE_GAME, V.HORSE]);
  const kerb: Pt[] = [];
  for (let i = 11; i < 40; i++) kerb.push([i, 10], [i, 40], [10, i], [40, i]);
  const taken: Pt[] = [];
  for (const [x, y] of dice.shuffle(kerb)) {
    if (!wares.length) break;
    if (H.g.objsAt(45 + x, 64 + y).length || nearDoor(H, x, y) || taken.some(([a, b]) => Math.hypot(a - x, b - y) < 5) || Math.abs(x - 25) < 5 && y < 12 || Math.abs(y - 25) < 4) continue;
    taken.push([x, y]);
    H.put(x, y, wares.pop()!);
  }
  const corner = dice.pick<Pt>([[11, 11], [39, 11], [11, 39], [39, 39]]);
  H.must(...corner, marker("the Street", "credits"));
  const by: Pt = [corner[0] < 25 ? 14 : 36, corner[1]];
  H.must(...by, find(5, "Nine Blues", "There are nine blues on the front doors of the Street, and every one of them was mixed by somebody who had been told about a sky and never seen it. The oldest is the nearest to right, and after that they get kinder."));
  H.age(S, 0.2);
  for (const R of gates) H.age(R, 0.25).light(R, 6);

  // The tears: both ends, the way in from the barge, and one more, wherever it was unlucky
  W.tear(45, 89, 4.5, 4);
  W.tear(95, 89, 4.5, 4);
  W.tear(70, 64, 4, 2.6);
  const [ux, uy] = dice.pick<Pt>([[49, 72], [91, 72], [49, 106], [91, 106], [60, 112], [80, 112]]);
  W.tear(ux, uy, dice.int(4, 6), dice.int(4, 5));
  return { H, west: [46, 89], east: [94, 89] };
}
const homeDoorOf = (n: number) => { const d = V.homeDoor(n); return o(d.type, {}); };
function nearDoor(H: Hull, x: number, y: number) {
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (H.g.objsAt(H.x0 + x + i, H.y0 + y + j).some((a) => a.type.includes("door") || a.type.includes("sign_"))) return true;
  return false;
}

/** The orchard: twenty-three tiles by thirteen under glass, with the last breathable afternoon of a whole world in it */
function orchard(H: Hull, y0: number, side: number) {
  const { W } = H;
  const { dice } = W;
  const R = H.room("the orchard", 14, y0, 23, 13, V.GRASS, V.ORCHARD);
  for (let y = y0 - 1; y <= y0 + 13; y++) for (let x = 13; x <= 37; x++) if (x === 13 || x === 37 || y === y0 - 1 || y === y0 + 13) H.wall(x, y, 1, 1, V.GLASS);
  const dy = y0 + 6;
  H.lock(side === EAST ? 13 : 37, dy, side, true, V.ORCHARD, [side === EAST ? 12 : 38, dy + 1]);
  // A path round and one across, a pond, and beds
  H.floor(17, y0 + 6, 17, 1, V.BOARDS).floor(25, y0 + 2, 1, 9, V.BOARDS);
  const flip = dice.chance(0.5);
  const px = flip ? 28 : 18;
  H.floor(px, y0 + 8, 5, 3, V.POND).floor(px + 1, y0 + 7, 3, 1, V.POND).floor(px + 1, y0 + 11, 3, 1, V.POND);
  const wx = flip ? 17 : 27;
  H.floor(wx, y0 + 8, 7, 3, V.SOIL);
  const rows = [
    "....T...t....t...T.....",
    ".l.....................",
    "....................v..",
    "...T.....T......T...v..",
    "..............b........",
    ".b..h..........h.....b.",
  ];
  const legend: Pieces = { T: L.APPLE_TREE, t: V.LIVE_TREE, l: V.LADDER, v: V.ROOTBED, b: V.BENCH, h: V.LEAVES };
  H.fit(14, y0, flip ? rows.map((r) => [...r].reverse().join("")) : rows, legend, "the orchard");
  for (let j = 0; j < 3; j++) for (let i = 0; i < 7; i++) if (!(j === 1 && i === 3)) H.put(wx + i, y0 + 8 + j, V.WHEAT);
  H.put(flip ? 33 : 23, y0 + 9, V.PUMP);
  H.each(flip ? [[34, y0 + 12], [35, y0 + 11]] : [[15, y0 + 12], [16, y0 + 11]], V.HIVE).put(flip ? 26 : 24, y0 + 12, V.LIVE_TREE);
  H.must(25, y0 + 9, marker("the Orchard", "food"));
  H.must(wx + 3, y0 + 9, find(10, "The Orchard Under Glass", "The wheat in the middle bed is the wheat that grows wild on Verdance, where it has no wild ancestor. It had one here. Bread did not begin on the green world: it was carried there, from the only garden left of a place that nobody can go back to."));
  H.must(24, y0 + 5, paper("orchard book", "<b>THE ORCHARD.</b> Rules.<br><br>1. A tree that is done is boards. Say thank you.<br>2. Take from low down. Leave the top for the top.<br>3. The wheat was theirs as much as ours: they asked for a sackful, to start the green one with, and brought the sack back <i>washed</i>.<br>4. If there is ever only air for one room, it is this one. Nobody argue.<br><br><i>Last line, in a different ink:</i> Nobody did."));
  for (let i = 0; i < 4; i++) {
    const [x, y] = [dice.int(16, 34), y0 + dice.pick([1, 4, 6, 7])];
    H.put(x, y, L.CAT);
  }
  H.light(R, 5, { lit: true });
}

/** The playhouse: a stage with its machinery still in it, and seats for a hundred and twelve */
function playhouse(H: Hull, y0: number) {
  const R = H.room("the playhouse", 14, y0, 23, 9, V.MAT, V.THEATRE);
  H.floor(19, y0 + 6, 13, 3, V.BOARDS);
  H.door(13, y0 + 4, V.STREET, V.HATCH, V.THEATRE).door(37, y0 + 4, V.STREET, V.HATCH, V.THEATRE);
  H.fit(14, y0, [
    ".......................",
    "O..k.CCCC.#s#.CCCC..W.O",
    "....................p..",
    "......fffffffffff......",
    ".......................",
    ".P.aaaaaaa...aaaaaaa.P.",
    "...aaa?aaa...aaaaaaa...",
    "...aaaaaaa.n.aaaa?aa...",
    ".......................",
  ], {
    O: V.CANDLES, k: V.BASKET, C: V.CURTAIN, "#": V.BULK, s: L.STAGE, W: V.WARDROBE, p: L.PROMPTER, f: V.FOOTLIGHT, a: V.SEAT, P: V.PLANT,
    n: [V.TABLE, paper("programme", "<b>THE NEAREST OF TEN</b><br>a play in one act, as given every year<br><br>THE FIRE . . . . . . . . . two poles and the orange cloth<br>NINE NEIGHBOURS . . . . . . hats<br>THE NEAREST . . . . . . . . <i>whoever is youngest and can keep a straight face</i><br><br>The audience is asked to stand for the house going on, and to sit down again afterwards, as there is cake.")],
  }, "the playhouse");
  H.must(25, y0 + 4, find(5, "The Nearest of Ten", "The same play every year for longer than most languages last: ten neighbours, and a fire going out. In the last act the nearest one goes indoors, and comes out again, and puts the house on. The seats are all worn at the front edge, where a full house stood up."));
  H.light(R, 6).age(R, 0.1);
}

// ================= the barge =================
/** The pad: the deck of the barge Fair Shares, lashed alongside. Drawn on the level itself, the same way round always */
export const PADR = { x0: PAD_X - PAD.dwidth, y0: PAD_Y, x1: PAD_X - PAD.dwidth + PAD.width - 1, y1: PAD_Y + PAD.height - 1 };
export function barge(W: Wreck) {
  const { g, dice } = W;
  // She is square in the stern and blunt in the bow, like all of them
  const [x0, y0, x1, y1] = [PADR.x0 - 4, PADR.y0 - 3, PADR.x1 + 4, PADR.y1 + 9];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (Math.min(x - x0, x1 - x) + Math.min(y - y0, y1 - y) >= 3) g.setTurf(x, y, V.BARGE);
  const put = (x: number, y: number, ...objs: Obj[]) => { for (const a of objs) typeof a === "string" ? g.add(x, y, a) : g.add(x, y, a.type, a.vars); };
  const LINE = "/obj/effect/turf_decal/stripes/line";
  for (let x = PADR.x0; x <= PADR.x1; x++) put(x, PADR.y0 - 1, o(LINE, { dir: NORTH })), put(x, PADR.y1 + 1, o(LINE, { dir: SOUTH }));
  for (let y = PADR.y0; y <= PADR.y1; y++) put(PADR.x0 - 1, y, o(LINE, { dir: EAST })), put(PADR.x1 + 1, y, o(LINE, { dir: WEST }));
  // Her cargo hatches, dogged down flush, and the lip round the deck
  for (const [hx, hy] of [[2, 3], [35, 3], [2, 23], [35, 23]]) for (let j = 0; j < 10; j++) for (let i = 0; i < 11; i++) {
    const side = `${j === 9 ? "n" : j === 0 ? "s" : ""}${i === 0 ? "w" : i === 10 ? "e" : ""}` || "c";
    put(PADR.x0 + hx + i, PADR.y0 + hy + j, o(V.DECAL, { iconState: `cover_${side}` }));
  }
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g.getTurf(x, y) === V.BARGE) for (const [dx, dy, s] of [[0, 1, "n"], [0, -1, "s"], [1, 0, "e"], [-1, 0, "w"]] as const) if (g.getTurf(x + dx, y + dy) === V.VOID) put(x, y, o(V.DECAL, { iconState: `gun_${s}` }));
  for (let y = 0; y < 2; y++) for (let x = 0; x < 14; x++) put(PAD_X - 7 + x, PAD_Y + 9 + y, o(V.DECAL, { icon: V.PAINT, iconState: `name_${x}_${y}` }));
  // On the pad itself only paint: a big pair of scales, and marks for the feet of a ship
  for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) put(PAD_X - 5 + x, PAD_Y + 14 + y, o(V.DECAL, { icon: V.PAINT, iconState: `scales_${x}_${y}` }));
  for (const [x, y] of [[PADR.x0 + 3, PADR.y0 + 3], [PADR.x1 - 3, PADR.y0 + 3], [PADR.x0 + 3, PADR.y1 - 3], [PADR.x1 - 3, PADR.y1 - 3]]) put(x, y, "/obj/effect/turf_decal/bot_white");
  put(PAD_X, PAD_Y + PAD.dheight, o("/obj/docking_port/stationary", { id: "vigil_pad", name: "the barge Fair Shares", dir: NORTH, ...PAD }));

  // The deckhouse, forward, with its own air
  const north = PADR.y1 + 2;
  const flip = dice.chance(0.5);
  const hx = flip ? PADR.x1 - 15 : PADR.x0 + 1;
  for (let y = north; y <= north + 6; y++) for (let x = hx; x < hx + 15; x++) {
    const edge = x === hx || x === hx + 14 || y === north || y === north + 6;
    g.setTurf(x, y, edge ? V.BARGEWALL : V.kept(V.BARGE));
    g.setArea(x, y, V.CABIN);
    W.sealed.add(`${x},${y}`);
  }
  const door = (x: number, y: number, vars: Record<string, unknown>, dir?: number) => {
    g.setTurf(x, y, V.kept(V.BARGE));
    put(x, y, o(V.LOCK, vars));
    if (dir) put(x, y, o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir }));
  };
  // The lock is the west or the east end of it: two doors and a tile
  const lx = flip ? hx : hx + 14;
  const into = flip ? 1 : -1;
  for (const s of [1, 2, 4, 5]) g.setTurf(lx + into * 2, north + s, V.BARGEWALL), g.setTurf(lx + into, north + s, V.BARGEWALL);
  door(lx, north + 3, { name: "deckhouse" }, flip ? EAST : WEST);
  door(lx + into * 2, north + 3, { name: "deckhouse" }, flip ? WEST : EAST);
  const cx = (c: number) => (flip ? hx + 14 - c : hx + c);
  const cabin: [number, number, Obj[]][] = [
    [1, 5, [V.BUNK]], [2, 5, [V.BUNK]], [3, 5, [V.STOVE]], [4, 5, [V.SINK]], [6, 5, ["/obj/structure/tank_dispenser/oxygen"]], [7, 5, ["/obj/structure/closet/emcloset"]], [8, 5, [V.SUITRACK]], [10, 5, [V.BOOKS]],
    [1, 1, [V.BUNK]], [2, 1, [V.BUNK]],
    [4, 3, [V.LONGTABLE]], [5, 3, [V.LONGTABLE, paper("the barge's book", "<b>BARGE FAIR SHARES.</b> Nine hands, equal shares.<br><br><b>Day 1.</b> Made fast. Ninety thousand tons if she's an ounce, and not a mark on any chart. We are all going to be rich.<br><b>Day 3.</b> Lots 1 to 13 chalked. Good white plate. Kell found the school and came back quiet.<br><b>Day 5.</b> Lot 14, school fittings. Kell won't. Asked Bram. Bram won't.<br><b>Day 8.</b> There's empty suits walking about in there. They don't chase. They just do their round, and you're in the way of it.<br><b>Day 9.</b> Pask went to see the hold. We have Pask's left boot. Pask has asked me to put down that the rest of Pask is quite well, and in the top bunk, and not going back.")]],
    [6, 3, [V.LONGTABLE, "/obj/item/reagent_containers/food/drinks/mug", "/obj/item/dice/d6"]], [4, 2, [V.STOOL]], [6, 2, [V.STOOL]], [5, 4, [V.STOOL]],
    [8, 1, [TABLE, FIELD_SCANNER, "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern"]], [9, 1, [TABLE, "/obj/item/crowbar/large", "/obj/item/storage/firstaid/regular", "/obj/item/tank/internals/emergency_oxygen/engi"]],
    [10, 1, [crate("deck gear", "For going over the side in. Bring it back.", "/obj/structure/closet/crate/internals"), "/obj/item/tank/jetpack/oxygen", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/clothing/mask/breath", "/obj/item/tank/internals/oxygen"]],
    [6, 1, [paper("the barge's book, last page", "<b>Day 12.</b> Put it to the vote. All nine for going home. Put it to the vote what we'd tell the harbour, and all nine for <i>nothing there, bad reading, sorry to have troubled you</i>.<br><br>We've had one kettle. We have put it back.<br><br>I'm leaving them the barge. A wreck like that ought to have somewhere for people to tie up, and I can't look at her without seeing it full of white plate.<br><br>To whoever's next: the green eyes mean air. The jars run the boards. There's a thing in the hold, and I don't think it's angry. I think it's <i>waiting</i>.<br><br><i>D. Marl, for nine</i>")]],
  ];
  for (const [c, r, objs] of cabin) put(cx(c), north + r, ...objs);
  for (const [c, r, dir, px, py] of [[5, 5, NORTH, 0, 26], [9, 5, NORTH, 0, 26], [3, 1, SOUTH, 0, -8]] as number[][]) put(cx(c), north + r, o(V.LAMP, { dir, pixelX: px, pixelY: py, lit: true }));
  put(lx - into, north + 4, o(V.SIGN("air"), { pixelX: into * 28 }));

  // The working deck beside it: the crane, what they cut, and what they meant to cut
  const sx = flip ? PADR.x0 + 2 : PADR.x0 + 20;
  const yard = (c: number) => (flip ? sx + 24 - c : sx + c);
  put(yard(5), north + 2, V.CRANE), put(yard(4), north + 2, V.BULK), put(yard(6), north + 2, V.BULK);
  for (const [c, r, ...objs] of [
    [1, 1, V.PLATES], [2, 1, V.PLATES], [1, 3, V.PLATES], [9, 1, V.LOTS[0]], [11, 3, V.BOTTLES], [12, 3, V.BOTTLES], [10, 5, V.WINCH], [14, 1, V.PLATES], [15, 1, V.LOTS[1]], [17, 4, V.CART], [0, 5, V.FLOOD], [19, 1, V.FLOOD], [21, 3, V.CRATE_OLD[1]], [22, 3, V.CRATE_OLD[0]], [22, 2, V.LOTS[3]], [18, 1, V.SIGN("wreck") as Obj],
    [3, 5, V.PLATES], [4, 5, V.PLATES], [10, 1, V.COILS], [16, 4, V.PIPES], [16, 5, V.PIPES], [20, 5, V.DRUMS], [19, 5, V.DRUMS], [22, 5, V.CRATE_STACK], [21, 5, V.CRATE_OLD[2]], [12, 1, V.BENCH], [8, 3, V.WORKBENCH, "/obj/item/stack/rods/ten"], [2, 5, V.WINCH],
    [13, 5, crate("cut plate", "For the breakers at Candlewick. It never went.", "/obj/structure/closet/crate/engineering"), stack("/obj/item/stack/sheet/metal", 40), stack("/obj/item/stack/sheet/mineral/titanium", 15), "/obj/item/weldingtool/largetank"],
    [7, 5, crate("cells", "One good one, and a gap the shape of another.", "/obj/structure/closet/crate/engineering/electrical"), "/obj/item/stock_parts/cell/high", "/obj/item/multitool", "/obj/item/storage/toolbox/electrical"],
  ] as [number, number, ...Obj[]][]) put(yard(c), north + r, ...objs);
  // Round the pad, where there's room to walk
  for (const [x, y] of [[x0 + 1, y0 + 6], [x1 - 1, y0 + 6], [x0 + 1, y0 + 20], [x1 - 1, y0 + 20], [x0 + 12, y0 + 1], [x1 - 12, y0 + 1], [x0 + 1, y0 + 34], [x1 - 1, y0 + 34]]) put(x, y, V.CAPSTAN);
  for (const [x, y] of [[x0 + 1, y0 + 13], [x1 - 1, y0 + 27], [x0 + 24, y0 + 1]]) put(x, y, V.FLOOD);
  put(x0 + 34, y0 + 1, V.WINCH), put(x1 - 1, y0 + 12, V.BOTTLES), put(x0 + 1, y0 + 27, V.PLATES), put(x0 + 1, y0 + 28, V.PLATES);
}

/** What else is found at the back of a drawer */
export const DRIFTS: { type: string; vars?: Record<string, unknown> }[] = [
  { type: "/obj/item/stack/spacecash/c200", vars: { name: "housekeeping", desc: "It was in a tea caddy, with a list." } },
  { type: "/obj/item/stack/spacecash/c200", vars: { name: "savings", desc: "In a sock. Labelled: BICYCLE. There is a note asking what a bicycle is." } },
  { type: "/obj/item/stack/spacecash/c100", vars: { name: "jam jar money" } },
  { type: "/obj/item/stack/sheet/mineral/silver", vars: { amount: 5 } },
  { type: "/obj/item/stack/sheet/mineral/gold", vars: { amount: 4 } },
  { type: "/obj/item/storage/firstaid/regular" },
  { type: "/obj/item/tank/internals/oxygen" },
  { type: "/obj/item/reagent_containers/hypospray/medipen" },
  { type: "/obj/item/flashlight/lantern" },
  { type: "/obj/item/reagent_containers/food/drinks/bottle/wine", vars: { name: "apple wine", desc: "Orchard, second pressing. It has kept." } },
  { type: "/obj/item/stock_parts/cell/high" },
  { type: "/obj/item/toy/plush/carpplushie", vars: { name: "knitted fish", desc: "By somebody who had had a fish described to them." } },
];
