// The after piece of the Vigil (a departure, docs/2026-12-21-frontier.md): shops forward, where she tore; a narrow
// waist with the berths in it, forty lids and one light; the reactor hall, with the drive that was never lit; the
// lading hall, where the Boatswain is still on duty; and the hold, with what the ship was built round.
import { EAST } from "@vmstation/shared";
import { o, paper } from "./planet_parts";
import { sym } from "./planet_vigil_bow";
import { Hull, type Wreck } from "./planet_vigil_kit";
import * as L from "./planet_vigil_life";
import * as V from "./planet_vigil_parts";
import { BONES, crate, find, marker, stack } from "./planet_vigil_street";

const half = (y: number) => (y < 6 ? -1 : y < 11 ? 11 + (y - 6) : y < 53 ? 16 : y < 69 ? 13 : 15);

export function stern(W: Wreck, aired: boolean) {
  const { dice } = W;
  const H = new Hull(W, 102, 42, 33, 88, "the stern", (x, y) => Math.abs(x - 16) <= half(y), V.STERN, "stern");
  H.put(6, 2, V.NOZZLE).put(16, 1, V.NOZZLE).put(26, 2, V.NOZZLE);

  // ---- the shops ----
  const spine = H.room("the after passage", 15, 69, 3, 17, V.PLATE);
  const cross = H.room("the lower passage", 5, 68, 23, 2, V.PLATE);
  H.floor(16, 70, 1, 16, V.GRATE);
  const shops = dice.shuffle([
    { name: "the machine shop", floor: V.GRATE, rows: ["TTT.dd.WW.G", "...........", ".l..l..l...", "...........", "...........", "w.w.w.w..C?", "..........."] },
    { name: "the joiner's shop", floor: V.BOARDS, rows: ["TT.S.d.O.HH", "...........", ".w..w..h...", "...........", "l........cp", "?.w..w...cp", "..........."] },
    { name: "the lagging gang's store", floor: V.PLATE, rows: ["PPPPv.S.LLL", "...........", "..BB...BB..", "...........", "pp.....?.DD", "pp..b.b..DD", "..........."] },
    { name: "the paint shop", floor: V.TILE, rows: ["SS.SS..M.kk", "...........", ".9..9..9...", "...........", "..t..n.....", "D.D.D...?.p", "..........."] },
  ]);
  const legend = {
    T: V.TOOLWALL, d: V.DRILL, W: V.LOCKERS, G: V.GAUGES, l: V.LATHE, w: V.WORKBENCH, C: V.COILS, S: V.SHELF, O: V.BOOKS, H: V.WARDROBE, h: V.HORSE, c: V.CRATE_OLD[0], p: V.CRATE_OLD[1], P: V.PIPES, v: V.VALVE, L: V.LOCKERS, B: V.PIPES, D: V.DRUMS, b: V.STOOL, M: V.BLACKBOARD, k: V.SINK, t: V.TABLE, 9: V.WASHING,
    n: [V.TABLE, paper("a card of blues", "<b>BLUES FOR THE STREET</b><br><br>No. 1: My gran's. Don't touch it.<br>No. 4: More green than I'd like. People love it.<br>No. 7: Says he's never seen a sky, same as the rest of us, but <i>this</i> is it.<br>No. 9: I put a bit of white in and moved the brush about. A little girl looked at it for an hour.")],
  };
  const spare = dice.shuffle([
    [crate("machinist's box", "Turned brass, sorted by nothing.", "/obj/structure/closet/crate/engineering"), stack("/obj/item/stack/sheet/plasteel", 10), "/obj/item/weldingtool/largetank", "/obj/item/storage/belt/utility"],
    [crate("copper stores", "Wire, by the mile.", "/obj/structure/closet/crate/engineering/electrical"), "/obj/item/stack/cable_coil", stack("/obj/item/stack/sheet/mineral/gold", 5), "/obj/item/stock_parts/cell/high"],
    [crate("ship's timber", "Apple wood, seasoned a thousand years or so.", "/obj/structure/closet/crate/wooden"), stack("/obj/item/stack/sheet/mineral/wood", 40)],
    [crate("hull patches", "Bone white, more or less.", "/obj/structure/closet/crate/engineering"), stack("/obj/item/stack/sheet/mineral/titanium", 25)],
  ]);
  const rooms = ([[3, 71], [19, 71], [3, 79], [19, 79]] as const).map(([x, y], i) => {
    const S = shops[i];
    const R = H.room(S.name, x, y, 11, 7, S.floor);
    H.door(x < 10 ? 14 : 18, y + 3, V.PLATE, V.HATCH).fit(x, y, S.rows, legend, S.name);
    H.put(x < 10 ? 4 : 28, y, ...spare[i]);
    return R;
  });

  // ---- the berths ----
  const side = H.room("the berth passage", 5, 53, 3, 15, V.PLATE);
  const at = aired ? V.KEPTROOM : V.STERN;
  const vault = H.room("the cold berths", 9, 53, 19, 14, V.TILE, at);
  H.lock(8, 59, EAST, aired, at, [7, 60]).hang(7, 57, V.SIGN("berths"), 28);
  H.fit(9, 53, [
    "PdPddPd.dPdPd.PddPd",
    "...................",
    "...................",
    "....dPdd.PdPd.dPdP.",
    "...................",
    "...................",
    "....PdPd.dPPd.ddPd.",
    "...................",
    "...................",
    "....u.u............",
    "...................",
    "dPdPd.dP.....PdPdPd",
    "...................",
    "s.?..t..u.....u.b.s",
  ], {
    P: V.POD, d: V.POD_DARK, u: V.PODPUMP, s: V.STOOL, b: V.BENCH,
    t: [V.TABLE, paper("the berth list", "<b>TURNS.</b> A year each. Wake the next, wipe it down, put the card over.<br><br>. . . 37, Orrin. Slept badly, sorry about the pillow.<br>38, Bex. Lit.<br>39, the doctor. Lit. Went for a walk round the Street after. It's still very nice.<br>40, Teck's youngest. <i>There is nobody written under this.</i><br><br><i>On the back:</i> She's the last, and she doesn't know it. I couldn't find the way to say. I told her somebody would be along.")],
  }, "the cold berths");
  H.must(20, 55, L.SLEEPER).must(20, 54, o("/obj/effect/turf_decal/vigil", { iconState: "frost0" }));
  H.must(16, 57, find(5, "The Berths Kept Warm", "Forty berths among four hundred, a year at a time, for as long as there was anybody to wake. Every pillow has been turned. Each of them, getting up, wrote the same word on the glass with a finger before going to wake the next: lit."));

  // ---- the reactor hall ----
  const hall = H.room("the reactor hall", 2, 28, 29, 22, V.GRATE, V.REACTOR);
  for (const y of [50, 51, 52]) H.door(6, y, V.PLATE, y === 51 ? V.HATCH : null);
  H.floor(11, 36, 11, 11, V.HOLDFLOOR).floor(15, 28, 3, 20, V.PLATE).floor(5, 38, 23, 2, V.PLATE).floor(5, 28, 3, 22, V.PLATE);
  for (const [x, y] of [[8, 32], [23, 32], [8, 45], [23, 45]]) H.wall(x, y, 2, 2);
  for (const x of [10, 22]) H.put(x, 41, V.CONDENSER).put(x - 1, 41, V.BULK).put(x + 1, 41, V.BULK);
  H.fit(2, 28, [
    sym("gG..G.PPvP....", "."),
    sym("..............", "."),
    sym("..............", "."),
    sym("p...........C.", "."),
    sym("p.............", "."),
    sym("P........D....", "."),
    sym("P.........h...", "."),
    sym("..............", "."),
    sym("..........G..#", "R"),
    sym("..............", "."),
    sym("..............", "."),
    sym("..............", "."),
    sym("P.........h...", "."),
    sym("P.............", "."),
    sym("p..........v..", "."),
    sym("..............", "."),
    sym("..........C..#", "X"),
    sym("..............", "."),
    sym("D.........C...", "."),
    sym("DD............", "."),
    sym("DDC....?......", "."),
    sym("..............", "."),
  ], { g: V.GAUGES, G: V.GAUGES, P: V.PIPES, p: V.PIPES, v: V.VALVE, C: V.COILS, D: V.DRUMS, h: V.STOOL, "#": V.BULK, R: V.REACTOR_CORE, X: V.DRIVE }, "the reactor hall");
  H.pipe([10, 43], [16, 43], [16, 34]).pipe([22, 43], [17, 43]).pipe([10, 43], [10, 36], [14, 36]).pipe([22, 43], [22, 36], [18, 36]);
  H.must(12, 49, o(L.BOARD, { section: "stern", need: 2, name: "after board" }));
  H.must(20, 40, marker("the Reactor Hall", "fuel"));
  H.must(13, 31, find(10, "The Drive That Was Never Lit", "She could have gone anywhere. The drive is whole, and new, and has a ribbon across it, and the wax on the seal has a thumbprint three thousand years old. She was given a way out along with everything else, and she stayed where she could see to the lamp."));
  H.must(18, 30, paper("card on the ribbon", "<b>TO BE CUT WHEN WE GO.</b><br><br>The scissors are in the top drawer. They've been sharpened every spring, to be fair to people who come after and might feel differently."));
  H.must(21, 37, paper("reactor hand's note", "It ran on a splinter of the same stuff that they put in the star, no bigger than a tooth. They gave us the splinter so we shouldn't be cold.<br><br>When the star took its breath, so did this.<br><br>The board here wants <b>two</b> jars, not one: the hold doors are heavy. Jars are up forward and on the Street. People kept them by the bed."));
  H.hang(15, 28, V.SIGN("hold"), 28);

  // ---- the lading hall ----
  const lading = H.room("the lading hall", 2, 17, 29, 10, V.HOLDFLOOR, V.HOLD);
  H.door(16, 27, V.HOLDFLOOR, V.portal("vigil_stern", "hold bulkhead"));
  H.floor(13, 17, 7, 10, V.PLATE);
  H.fit(2, 17, [
    sym("AbA.aA........", "."),
    sym("cA.b..........", "."),
    sym("..............", "."),
    sym("A.......a.....", "."),
    sym("b.......A.....", "."),
    sym("..............", "."),
    sym("..............", "."),
    sym("A..c..........", "."),
    sym("bAb.a.........", "."),
    sym("..............", "."),
  ], { A: V.CRATE_STACK, a: V.CRATE_OLD[0], b: V.CRATE_OLD[1], c: V.CRATE_OLD[2] }, "the lading hall");
  H.must(16, 21, L.BOATSWAIN).put(12, 24, BONES).put(11, 23, "/obj/item/clothing/shoes/magboots", paper("harness tag", "PASK, FAIR SHARES. If found, return to barge. <i>In pencil:</i> Only the right boot. It can keep it."));
  H.put(21, 25, paper("child's drawing", "<i>A big yellow and white thing with a smile, holding hands with eleven small things. Underneath:</i> MY FREND THE BOSON. IT LETS US RIDE ON THE HOOK."));

  // ---- the hold ----
  const hold = H.room("the hold", 2, 8, 29, 8, V.HOLDFLOOR, V.HOLD);
  for (const x of [15, 16, 17]) H.door(x, 16, V.HOLDFLOOR, null, V.HOLD);
  H.shut(lading).shut(hold).floor(11, 8, 11, 8, V.KEELSTONE);
  H.paint("seal", 16, 11, 9, 7).must(16, 11, V.PILLAR).put(15, 11, V.BULK).put(17, 11, V.BULK);
  H.must(16, 9, find(20, "The Tenth Pillar", "Nine pillars stand on nine worlds, and the Vigil was laid down round the tenth. It was the first of them. The others say what was done. This one says who by: there is a sixth circle, inside the four, up against the lamp, and in it a hand held out. Not taking. The Builders asked at ten doors, and at nine there was only ground. At the nearest there were people, and they said yes."));
  H.must(19, 10, paper("what is cut at the foot of the pillar", "<i>In a small, plain, careful alphabet, under the circles:</i><br><br>WE HAD THE COAT.<br><br><i>And under that, in a taller, stranger one, with six strokes to every letter, which somebody has written out again in pencil so that it could be read:</i><br><br>WE WILL NOT FORGET IT. TELL THEM NOT TO MIND. TELL THEM IT IS WARM."));
  const best: [number, number, ...Parameters<Hull["put"]>[2][]][] = [
    [6, 13, crate("the town's silver", "Spoons, mostly. Christening cups. A very ugly teapot that somebody couldn't leave behind.", "/obj/structure/closet/crate/secure/loot"), "/obj/item/clothing/accessory/medal/gold"],
    [26, 13, crate("the splinter's box", "Lead, a foot thick, and a space in the middle no bigger than a tooth. They packed round it with whatever else was precious.", "/obj/structure/closet/crate/engineering"), stack("/obj/item/stack/sheet/mineral/diamond", 6), stack("/obj/item/stack/sheet/mineral/uranium", 15), stack("/obj/item/stack/sheet/mineral/gold", 15)],
    [7, 10, crate("landing stores: plasma", "For the first winter.", "/obj/structure/closet/crate/engineering"), stack("/obj/item/stack/sheet/mineral/plasma", 30), stack("/obj/item/stack/sheet/plasteel", 20)],
    [25, 10, crate("landing stores: the master's chest", "To be opened on the first evening ashore.", "/obj/structure/closet/crate/wooden"), o("/obj/item/stack/spacecash/c1000", { amount: 3 }), "/obj/item/reagent_containers/food/drinks/bottle/champagne", "/obj/item/stock_parts/cell/bluespace", "/obj/item/clothing/head/hats/caphat"],
  ];
  for (const [x, y, ...objs] of best) H.put(x, y, ...objs);
  H.fit(2, 8, [
    sym("....A.bA......", "."),
    sym("..............", "."),
    sym("...b..........", "."),
    sym("........k.....", "."),
    sym("...A..........", "."),
    sym("..............", "."),
    sym("....a.A.k.....", "."),
    sym("..............", "."),
  ], { A: V.CRATE_STACK, a: V.CRATE_OLD[0], b: V.CRATE_OLD[1], k: V.CANDLES }, "the hold");

  // ---- and how she broke ----
  W.tear(109, 130, 7, 4.2);
  W.tear(127, 131, 8, 5);
  W.tear(118, 131, 6, 2.6);
  W.tear(102, 87, 4.5, 3.2);
  const [tx, ty, rx, ry] = dice.pick([[135, 80, 5, 5], [134, 72, 5, 4], [104, 114, 4, 4], [133, 116, 4, 4]] as const);
  W.tear(tx, ty, rx, ry);
  for (const R of [spine, cross, side, ...rooms]) H.light(R, 5).age(R, 0.22);
  H.light(vault, 5, aired ? { lit: true } : {}).age(vault, aired ? 0.06 : 0.3);
  H.light(hall, 6).age(hall, 0.12).light(lading, 7).age(lading, 0.12).light(hold, 7);
  return { H, foes: [spine, side, hall, hall, cross] };
}
