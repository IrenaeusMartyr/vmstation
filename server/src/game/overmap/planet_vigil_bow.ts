// The forward piece of the Vigil (a departure, docs/2026-12-21-frontier.md): the long rounded prow, on one straight
// passage. Aft, where she tore, the watch's mess and the boat suits. Then the chapel, whose window looks at the star,
// and the chart room, which has a chart of everywhere she could have gone. Then the master's and mate's cabins and the
// log room, with a million nights in it; then the bridge, never used; and in the very bow, under glass, the watch room,
// which was used every night there was.
import { EAST } from "@vmstation/shared";
import { o, paper } from "./planet_parts";
import { Hull, type Wreck } from "./planet_vigil_kit";
import * as L from "./planet_vigil_life";
import * as V from "./planet_vigil_parts";
import { crate, find, marker } from "./planet_vigil_street";

/** A row of a room that is the same on both sides, from its left half and its middle */
export const sym = (left: string, mid = "") => left + mid + [...left].reverse().join("");
const HALF = (y: number) => (y < 36 ? 16 : 16 * Math.sqrt(1 - ((y - 36) / 36.6) ** 2));

export function bow(W: Wreck, aired: boolean) {
  const { dice } = W;
  const H = new Hull(W, 5, 58, 33, 72, "the bow", (x, y) => Math.abs(x - 16) <= HALF(y), V.BOW, "bow");
  const spine = H.room("the long passage", 15, 2, 3, 33, V.PLATE);
  const cross = H.room("the cross passage", 2, 24, 29, 2, V.PLATE);
  H.floor(16, 2, 1, 33, V.MAT);
  // Out through the side, toward the Street
  for (const x of [31, 32]) for (const y of [24, 25]) H.turf(x, y, V.PLATE);
  H.sign(28, 25, "street");

  const mess = H.room("the watch mess", 19, 3, 12, 9, V.TILE);
  H.door(18, 7, V.PLATE, V.HATCH).fit(19, 4, [
    "RRk.S.O.C.PP",
    "..........?.",
    ".tttttttt...",
    ".ffffffff...",
    "............",
    ".ffffffff.g.",
    ".tttttttt.s.",
    "............",
  ], {
    R: V.RANGE, k: V.SINK, S: V.SHELF, O: V.BOOKS, C: V.CLOCK, P: V.PORTRAIT, t: V.LONGTABLE, f: V.FORM, s: V.STOOL,
    g: [V.TABLE_GAME, paper("score, kept over the games table", "<b>FIRST WATCH v. LAST WATCH</b><br><br>First: 41,877<br>Last: 41,876<br><br><i>Under this:</i> Best of eighty-four thousand?")],
  }, "the watch mess");
  const suits = H.room("the suit room", 2, 3, 12, 9, V.PLATE);
  H.door(14, 7, V.PLATE, V.HATCH).fit(2, 4, [
    "TTTT.UUU.LLL",
    "............",
    ".b.b....b.b.",
    "............",
    "............",
    "LL.LL..LL.LL",
    "............",
    "x..?....w.D.",
  ], {
    T: V.SUITRACK, U: V.LOCKERS, L: V.LOCKERS, b: V.FORM, D: V.DRUMS,
    w: [V.WORKBENCH, paper("how to go outside", "1. Two and two. Always.<br>2. Clip on BEFORE you unclip.<br>3. If the suit is walking and you aren't, that is all right, let it. It knows the round.<br>4. If the suit is walking and there's nobody in it, somebody has left it switched on <b>again</b>.")],
    x: [crate("suit spares", "Patches, seals, and a small knitted hat for under the helmet.", "/obj/structure/closet/crate/internals"), "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/breath", "/obj/item/stack/medical/gauze"],
  }, "the suit room");

  const chapel = H.room("the chapel of the watch", 2, 13, 12, 10, V.BOARDS, V.CHAPEL);
  H.wall(1, 15, 1, 6, V.GLASS).floor(2, 17, 12, 2, V.MAT);
  H.door(14, 17, V.PLATE, null).door(14, 18, V.PLATE, null).fit(2, 13, [
    "Nk.k.kk.k.kN",
    "............",
    "...p.p.p.p..",
    "...p.p.p.p..",
    "............",
    ".L.....m....",
    "............",
    "...p.p.p.p..",
    "?..p.p.p.p..",
    "k..........k",
  ], {
    N: V.BANNER, k: V.CANDLES, p: V.PEW, L: V.LECTERN,
    m: paper("order for the change of watch", "<i>The one going off says:</i> Is it lit?<br><i>The one coming on looks, and says:</i> It's lit.<br><i>The one going off says:</i> Is all well?<br><i>The one coming on says:</i> All's well. Go to bed.<br><br>There is no more to it than that. It is not to be sung."),
  }, "the chapel");

  const at = aired ? V.KEPTROOM : V.BOW;
  const charts = H.room("the chart room", 19, 13, 12, 10, V.BOARDS, at);
  H.lock(18, 18, EAST, aired, at, [17, 19]).fit(19, 13, [
    "KKK.KK.KK.KK",
    "............",
    "...cc...cc..",
    "............",
    "............",
    "......G.....",
    "............",
    "...cc...cm.?",
    "............",
    "s.O..s..OO.s",
  ], {
    K: V.CHARTCASE, c: V.CHARTS, G: V.GLOBE, s: V.STOOL, O: V.BOOKS,
    m: [V.CHARTS, "/obj/item/twohanded/binoculars", paper("minute of the yearly vote", "<b>WHERE SHALL WE GO?</b><br><br>Forty-one stars proposed, with drawings. The one with two moons was thought very pretty.<br><br>For going: 3.<br>For staying where we can see to the lamp: 11,204.<br>For cake now and voting after: 11,207.<br><br>Carried.")],
  }, "the chart room");

  const master = H.room("the master's cabin", 2, 27, 7, 8, V.MAT);
  const mate = H.room("the mate's cabin", 10, 27, 4, 8, V.BOARDS);
  H.door(6, 26, V.PLATE, V.HATCH).door(12, 26, V.PLATE, V.HATCH);
  H.fit(2, 27, ["bwOOCkK", ".......", "..rr...", "a.rr..P", "......P", "?.tt...", ".......", "p.....p"], {
    b: V.BED, w: V.WARDROBE, O: V.BOOKS, C: V.CLOCK, k: V.STOVE, K: V.SINK, r: V.RUG, a: V.ARMCHAIR, P: V.PORTRAIT, p: V.PLANT,
    t: [V.TABLE, paper("master's standing orders", "I have been master of this ship for thirty-one years and have not once touched the wheel. Nor did my mother.<br><br>People ask what a master is for, in that case. I tell them: to be woken.<br><br><b>If the star does anything, wake me. If it doesn't, wake the next watch, gently, and give them something hot.</b>")],
  }, "the master's cabin").fit(10, 27, ["BSwK", "....", "....", "P..a", "...t", "?...", "....", "O..."], { B: V.BUNK, S: V.SHELF, w: V.WARDROBE, K: V.SINK, P: V.PORTRAIT, a: V.STOOL, t: V.TABLE_GAME, O: V.BOOKS }, "the mate's cabin");

  const logs = H.room("the log room", 19, 27, 12, 8, V.BOARDS);
  H.door(18, 30, V.PLATE, V.HATCH).fit(19, 27, [
    "010.1001.110",
    "............",
    "01.0....1.01",
    "............",
    "............",
    ".10.01..10.0",
    "............",
    "?..s.t..s.l.",
  ], { 0: V.LOGS[0], 1: V.LOGS[1], s: V.STOOL, t: V.TABLE, l: V.LADDER }, "the log room");
  H.must(24, 31, L.READER).must(24, 30, o("/obj/effect/turf_decal/vigil", { iconState: "dust0" }));
  H.must(28, 31, find(10, "A Million Nights", "One line for every night, in nine hundred hands: Lit, and all's well. There are a little over a million of them, and no gaps. The last but one is timed at eleven minutes past four, and is one word long. After it there are two hundred more, one to a year, each in different writing, and they all say the same as the first."));
  H.must(21, 28, paper("log keeper's note", "The voice plates of the log are blue, the size of a saucer, and there should be <b>five</b> in the rack.<br><br>They've been lent. People take them home to listen to in the bath. I'm not going to chase anybody. Whoever wants them can look where <i>you</i> would keep a thing you were fond of: on the Street, at the back of a shop, down by the berths."));

  const bridge = H.room("the bridge", 2, 36, 29, 14, V.PLATE);
  for (const [k, d] of H.depth) { const [x, y] = k.split(",").map(Number); if (d === 2 && y >= 39 && y <= 46) H.wall(x, y, 1, 1, V.GLASS); }
  H.floor(9, 36, 15, 14, V.MAT).floor(12, 41, 9, 4, V.STARS).door(16, 35, V.PLATE, V.HATCH).door(16, 50, V.PLATE, V.portal("vigil_bow", "watch room door"));
  H.fit(2, 36, [
    sym("K.LL.N.G......", "."),
    sym("..............", "."),
    sym("........01.2..", "."),
    sym(".......0..h...", "."),
    sym("..2...1.......", "."),
    sym("..1h..h.......", "."),
    sym("..0...........", "C"),
    sym("..............", "."),
    sym("..........cc..", "."),
    sym("....2h........", "."),
    sym("....1.........", "."),
    sym("..............", "."),
    sym("?......b......", "."),
    sym("UU.K.O.....N..", "."),
  ], { K: V.CHARTCASE, L: V.LOCKERS, N: V.BANNER, G: V.GAUGES, 0: V.CONSOLE[0], 1: V.CONSOLE[1], 2: V.CONSOLE[2], h: V.CHAIR, C: V.CAPCHAIR, c: V.CHARTS, U: V.SUITRACK, O: V.BOOKS, b: V.BENCH }, "the bridge");
  H.must(20, 49, o(L.BOARD, { section: "bow", need: 1, name: "forward board" }));
  H.must(18, 42, paper("card tied to the wheel", "<b>TO WHOEVER TAKES HER OUT.</b><br><br>Nobody has. If you are reading this you must be the first, and will want to know that she pulls a little to the left. We worked it out on paper.<br><br>Mind the lamp.<br><br><i>It is signed by the builders of the bridge, with a drawing of a hand. The hand has six fingers.</i>"));

  const watch = H.room("the watch room", 2, 51, 29, 20, V.STARS, V.WATCH);
  for (const [k, d] of H.depth) { const [x, y] = k.split(",").map(Number); if (d === 2 && y >= 54) H.wall(x, y, 1, 1, V.GLASS); }
  H.shut(watch).fit(4, 51, [
    sym("............", "."),
    sym("........h...", "."),
    sym(".....h......", "."),
    sym("............", "."),
    sym("..h.........", "."),
    sym("............", "."),
    sym(".......c....", "."),
    sym("............", "."),
    sym("............", "."),
    sym(".N.01.kk.01.", "."),
  ], { h: V.CHAIR, c: V.CHARTS, N: V.BANNER, 0: V.LOGS[0], 1: V.LOGS[1], k: V.CANDLES }, "the watch room");
  H.paint("orrery", 16, 60, 13, 13).must(16, 56, L.BELL).must(16, 64, L.WATCHLAMP);
  H.must(11, 62, marker("the Watch Room", "science")).must(21, 62, find(5, "The Answering Lamp", "The lamp is laid on Carrow, and the brass under it is worn where it was never moved. A slate beside it has two columns, SHOWN and ANSWERED, and they are the same length until the last night. Somebody has gone on filling in the first."));
  H.must(18, 60, paper("slate, last lines", "SHOWN. ANSWERED.<br>SHOWN. ANSWERED.<br>SHOWN.<br>SHOWN.<br>SHOWN.<br><br><i>And at the bottom, small:</i> They may only have lost their matches."));

  // How she looks after it all: the aft end is gone, and one bite from her side
  W.tear(13, 57, 7, 4.4);
  W.tear(28, 58, 7.5, 3.6);
  W.tear(38, 83, 3, 2.4);
  const [tx, ty, rx, ry] = dice.pick([[5, 90, 5, 4], [38, 95, 5, 4], [6, 104, 5, 4], [37, 70, 4, 5]] as const);
  W.tear(tx, ty, rx, ry);
  for (const R of [spine, cross]) H.light(R, 6).age(R, 0.25);
  for (const R of [mess, suits, master, mate, logs]) H.light(R, 5).age(R, 0.2);
  H.light(chapel, 5).age(chapel, 0.12).light(charts, 5, aired ? { lit: true } : {}).age(charts, aired ? 0.05 : 0.2);
  H.light(bridge, 6).age(bridge, 0.16).light(watch, 6).age(watch, 0.08);
  return { H, foes: [spine, cross, bridge, bridge, chapel] };
}
