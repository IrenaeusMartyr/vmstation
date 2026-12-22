// What came off the Vigil when she broke, and has kept her company since (a departure, docs/2026-12-21-frontier.md):
// six small pieces, each with something of its own, dealt out round her every time.
import { paper, type Obj } from "./planet_parts";
import { Hull, type Pieces, type Pt, type Wreck } from "./planet_vigil_kit";
import * as L from "./planet_vigil_life";
import * as V from "./planet_vigil_parts";
import { BONES, crate, stack } from "./planet_vigil_street";

/** A ragged round shape, `rx` by `ry` */
const lump = (W: Wreck, cx: number, cy: number, rx: number, ry: number, square = 2) => {
  const bumps = Array.from({ length: 7 }, () => (square > 2 ? W.dice.int(5, 60) : W.dice.int(-10, 10)) / 100);
  return (x: number, y: number) => {
    const a = ((Math.atan2(y - cy, x - cx) / Math.PI + 1) / 2) * 7;
    const i = Math.floor(a) % 7;
    const b = bumps[i] + (bumps[(i + 1) % 7] - bumps[i]) * (a - Math.floor(a));
    return (Math.abs(x - cx) / rx) ** square + (Math.abs(y - cy) / ry) ** square <= 1 + b;
  };
};
/** A piece with nothing over it: a deck, and whatever stands on it */
class Raft {
  constructor(readonly W: Wreck, readonly x0: number, readonly y0: number, w: number, h: number, floor: (x: number, y: number) => string | null) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const f = floor(x, y);
      if (f) W.g.setTurf(x0 + x, y0 + y, f), W.g.setArea(x0 + x, y0 + y, V.OUT);
    }
  }
  fit(rows: string[], pieces: Pieces, where: string) {
    rows.forEach((row, r) => [...row].forEach((ch, c) => {
      const [x, y] = [this.x0 + c, this.y0 + rows.length - 1 - r];
      if (ch === "." || !this.W.g.getTurf(x, y)?.includes("/planetary/vigil")) return;
      if (ch === "?") return void this.W.hides.push({ x, y, where });
      const P: Obj | Obj[] = pieces[ch];
      for (const a of Array.isArray(P) ? P : [P]) typeof a === "string" ? this.W.g.add(x, y, a) : this.W.g.add(x, y, a.type, a.vars);
    }));
    return this;
  }
}

type Site = (W: Wreck, x: number, y: number) => void;
/** Each is drawn from its bottom left corner, and none is more than twenty by thirteen */
const boatNine: Site = (W, x, y) => {
  // The cradle: two arms and a deck, and the boat still between them
  new Raft(W, x, y, 19, 12, (i, j) => (j <= 2 && i >= 2 && i <= 16 ? (j === 0 && (i + j) % 5 === 0 ? null : V.PLATE) : i <= 3 && i >= 1 && j <= 10 ? V.GRATE : i >= 15 && i <= 17 && j <= 9 ? V.GRATE : j >= 3 && j <= 8 && i >= 6 && i <= 12 ? V.HOLDFLOOR : null)).fit([
    "...................",
    "..G................",
    "................G..",
    ".C.....p...p...v...",
    "...................",
    "........#B#........",
    "...................",
    "..p...w.......?.C..",
    "...................",
    "....w....b....w....",
    "..LL..m...x.a.LL...",
    ".....d.......D.....",
  ], {
    G: V.GAUGES, C: V.COILS, v: V.VALVE, L: V.LOCKERS, B: V.BOAT, "#": V.BULK, p: V.CAPSTAN, w: V.WINCH, b: V.FORM, a: V.CRATE_OLD[0], d: V.DRIFTING[4], D: V.CRATE_OLD[1],
    m: paper("boat drill, Boat Nine", "<b>BOAT NINE IS THE CHILDREN'S BOAT.</b> Thirty places, and one grown-up, who is to be somebody that knows songs.<br><br>It was not launched. Boats One to Eight weren't either. In the last hour four hundred people came down here, looked at the boats, looked at the hole in the side of the ship, and went back in to see to each other.<br><br><i>Every one of the thirty is on the berth list afterwards.</i>"),
    x: [crate("boat stores", "Barley sugar, blankets, and a tin whistle.", "/obj/structure/closet/crate/internals"), "/obj/item/tank/internals/oxygen", "/obj/item/tank/jetpack/oxygen", "/obj/item/storage/firstaid/o2"],
  }, "Boat Nine's cradle");
};
const nursery: Site = (W, x, y) => {
  const H = new Hull(W, x, y, 19, 13, "the nursery", lump(W, 9, 6, 9, 6, 3), V.DEAD, "");
  const R = H.room("the nursery", 2, 2, 15, 9, V.MAT);
  H.floor(5, 3, 4, 5, V.DEADGRASS).floor(4, 4, 6, 3, V.DEADGRASS).fit(2, 2, [
    "..FF.F..FF.F...",
    "...*....*...*..",
    ".s.s....h......",
    "..........cc...",
    "....l..........",
    "..*....g...h...",
    "...........cc..",
    ".?.b....*......",
    "...............",
  ], { F: V.FRIEZE, "*": V.PAPERSTARS, s: V.SWING, h: V.HORSE, c: V.CRADLE, l: V.SLIDE, b: V.BOOKS, g: [V.RUG, "/obj/item/toy/plush/carpplushie", paper("bedtime, the nursery", "<i>They like the one about the lamp.</i><br><br>Once there were ten houses round a fire, and the fire was going out. So the nearest house said, 'I'm nearest,' and went in.<br><br><i>And then?</i><br><br>And then it was warm, and everybody could see everybody, and it was time for bed.")] }, "the nursery");
  W.tear(x + (W.dice.chance(0.5) ? 2 : 16), y + 2, 4, 4);
  H.light(R, 5).age(R, 0.2);
};
const dome: Site = (W, x, y) => {
  const inside = lump(W, 9, 6, 9, 6);
  const H = new Hull(W, x, y, 19, 13, "the other dome", inside, V.DEAD, "");
  const R = H.room("the other dome", 2, 2, 15, 9, V.DEADGRASS);
  for (const [k, d] of H.depth) if (d === 2) { const [i, j] = k.split(",").map(Number); H.wall(i, j, 1, 1, V.GLASS); }
  H.floor(2, 6, 15, 1, V.BOARDS).floor(9, 3, 4, 3, V.SOIL).fit(2, 2, [
    "...............",
    "....t....T.....",
    "..h............",
    "............t..",
    "...............",
    "..T....b....?..",
    ".......m.......",
    "....t.....l.h..",
    "...............",
  ], { t: V.FROZEN_TREE[0], T: V.FROZEN_TREE[1], h: V.HIVE, b: V.BENCH, l: V.LADDER, m: [crate("picking crate", "Apples, frozen as they were packed, each one in paper.", "/obj/structure/closet/crate/wooden"), ...Array<string>(6).fill("/obj/item/reagent_containers/food/snacks/grown/apple"), paper("tied to the crate", "<b>THE OTHER ORCHARD.</b> There were two, and a wind between them, off the fans, that smelled of both.<br><br>This one had the pears.")] }, "the other orchard");
  W.tear(x + 9 + (W.dice.chance(0.5) ? 8 : -8), y + 8, 4.5, 4);
  H.age(R, 0.12);
};
const mast: Site = (W, x, y) => {
  // A cross of gantries with a platform at the crossing
  new Raft(W, x + 2, y, 15, 13, (i, j) => (Math.abs(i - 7) + Math.abs(j - 6) <= 4 ? V.GRATE : i === 7 || (j === 6 && i > 0 && i < 14) ? V.SKIN : null)).fit([
    ".......b.......",
    "...............",
    "...............",
    "........D......",
    ".....c...G.....",
    "...............",
    ".b..o........b.",
    "......?........",
    "........xo.....",
    "...............",
    "...............",
    "...............",
    "...............",
  ], {
    b: V.BUOY, D: V.DISH, c: V.CONSOLE[2], G: V.GAUGES, o: L.MOTH,
    x: [BONES, "/obj/item/twohanded/binoculars", "/obj/item/stock_parts/cell/high", paper("signaller's pad", "Been out here four days. The mast came away with me on it, and my line's not long enough by about the width of the Street, which is funny.<br><br>I can see everybody's lamps. They're waving. I'm waving back.<br><br>Dish still turns, so I've put it on Carrow and keyed <b>LIT, ALL'S WELL</b> till the jar ran down. It's true, too. You get a very good view of it from here.")],
  }, "the signal mast");
};
const cut: Site = (W, x, y) => {
  // Where the barge's people began, and stopped
  const H = new Hull(W, x, y, 19, 13, "the salvors' cut", (i, j) => i >= 1 && i <= 17 && j >= 1 && j <= 11 && i + j > 4 && i - j < 14, V.DEAD, "");
  const R = H.room("the salvors' cut", 3, 3, 13, 7, V.PLATE);
  H.fit(3, 3, [
    "KK.OO.C..SwW.",
    ".............",
    "..q.q.q......",
    "........f....",
    ".q.q.....n...",
    "..........?..",
    "x...g..g.....",
  ], {
    K: V.LOCKERS, O: V.BOOKS, C: V.CLOCK, S: V.SHELF, w: V.STOVE, W: V.WARDROBE, q: V.PLATES, f: V.FLOOD, g: V.BOTTLES,
    n: [V.LOTS[2], paper("cutter's note", "Took the end off this one easy enough. Then you're standing in somebody's front room.<br><br>The kettle was on. I mean it had been. Two cups.<br><br>I've told Marl my torch is bust. It isn't. I've put it in the box, and I've put the kettle back where it was.<br><br><i>K.</i>")],
    x: [crate("cutting gear", "In perfect working order.", "/obj/structure/closet/crate/engineering"), "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", stack("/obj/item/stack/sheet/mineral/titanium", 20), "/obj/item/crowbar/large"],
  }, "the salvors' cut");
  // They cut straight: one whole side of it has gone
  for (let i = 5; i < 14; i++) for (let j = 1; j <= 2; j++) if (H.depth.has(`${i},${j}`)) H.turf(i, j, j === 2 ? V.PLATE : V.BUCKLED, V.OUT);
  H.light(R, 6).age(R, 0.15);
};
const hut: Site = (W, x, y) => {
  const H = new Hull(W, x, y, 19, 12, "the lagging gang's hut", lump(W, 9, 5.5, 9, 5.5, 4), V.DEAD, "");
  const A = H.room("the hut", 2, 2, 8, 8, V.BOARDS);
  const B = H.room("the crawlway", 11, 2, 6, 8, V.GRATE);
  H.door(10, 5, V.GRATE, V.HATCH).fit(2, 2, ["BBkSC...", "........", "..rr....", "..rrg...", ".....s..", "?.......", "O.......", "........"], {
    B: V.BUNK, k: V.STOVE, S: V.SHELF, C: V.CLOCK, r: V.RUG, s: V.STOOL, O: V.LOCKERS,
    g: [V.TABLE_GAME, "/obj/item/toy/cards/deck", paper("wall of the hut, copied out", "<b>LAGGING GANG. WE KEEP YOU WARM.</b><br><br>We go in on our stomachs, so there is no such thing as rank.<br><br>Names go on the inside, where nobody'll see them. That's the point of the names.<br><br><i>There are nine hundred and six names. The last has been written by somebody quite small, with help.</i>")],
  }, "the lagging gang's hut").fit(11, 2, ["PPv.GP", "......", "P.PP.P", "P....P", "......", ".PP.P.", "..c.x.", "......"], {
    P: V.PIPES, v: V.VALVE, G: V.GAUGES, c: V.COILS,
    x: [crate("lagging", "Wool, felt, and forty years of tea.", "/obj/structure/closet/crate/wooden"), stack("/obj/item/stack/sheet/cloth", 20), stack("/obj/item/stack/sheet/mineral/silver", 8)],
  }, "a crawlway");
  W.tear(x + 17, y + 2, 4, 3.4);
  H.light(A, 5).light(B, 5).age(A, 0.2);
};

/** The bottom left corners they are dealt among */
const SLOTS: Pt[] = [[10, 8], [18, 34], [108, 7], [103, 27], [46, 119], [73, 121]];
export function sites(W: Wreck) {
  const dealt = W.dice.shuffle([boatNine, nursery, dome, mast, cut, hut]);
  SLOTS.forEach(([x, y], i) => dealt[i](W, x + W.dice.int(-2, 2), y + W.dice.int(-1, 1)));
}
