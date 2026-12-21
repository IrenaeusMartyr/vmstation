// Tallowmere (a departure, docs/2026-12-21-frontier.md): the village of the lamp-makers, on Gloam, empty for sixty
// years. The Mother Lamp stands in the middle on her steps, and is still burning. Round her: the blowing house where the
// glass was made and the vat house where the light was grown; the hall, where they counted, and argued, and voted; four
// houses grown rather than built, each a stem hollowed out in a ring; the lamp beds, the pond, the market, and the
// keepers' graves, each with its lamp let go out. Which side is which, and who lived where, changes every round.
import { WEST } from "@vmstation/shared";
import { DISCOVERY, FIELD_SCANNER, SURVEY_MARKER } from "../frontier/parts";
import { Draft, at, type Mark } from "./drafting";
import { named, o, paper, type Obj } from "./planet_parts";
import * as P from "./planet_gloam_parts";
import { G, VILLAGE, TRUNK, piece } from "./planet_gloam_parts";
import type { Gloaming, Pt } from "./planet_gloam";
import { pick, prob, shuffle } from "../util";

const FOOD = "/obj/item/reagent_containers/food/snacks";
const TABLE = "/obj/structure/table/wood";
const CRATE = "/obj/structure/closet/crate/wooden";
const DOOR = "/obj/structure/mineral_door/wood";
const DIRT = "/obj/effect/decal/cleanable/dirt";
const WEB = "/obj/effect/decal/cleanable/cobweb";

/** Gives the boards and flags laid in a box the piece of their picture that belongs on each tile */
export function grain(L: Gloaming, x0: number, y0: number, x1: number, y1: number) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const t = L.g.getTurf(x, y);
      for (const k of ["plank", "flag"]) if (t === G(k)) L.g.setTurf(x, y, t, piece(k, x, y));
    }
  }
}

/** A building of trunk wall and boards. `#` is wall, `D` a door, `.` nothing, and anything else is floor */
export function trunkHouse(L: Gloaming, x0: number, y0: number, plan: string[], things: Record<string, Mark>, area: string, door: string): Draft {
  // A blank in a plan is bare floor, which a Draft would leave as the ground outside
  const d = new Draft(L.g, x0, y0, plan.map((row) => row.replaceAll(" ", "_")), door);
  const chars = new Set(plan.join("").replaceAll(" ", "_"));
  const legend: Record<string, Mark> = {
    "#": { turf: TRUNK, area, clear: true },
    D: { turf: G("plank"), area, clear: true, objs: [named(DOOR, door, "A slab of stem-wood on leather hinges. There is a lamp hook on the outside, at the height of a child.")] },
  };
  for (const c of chars) {
    if (c === "#" || c === "D" || c === "." || c === " ") continue;
    const t = things[c];
    const objs: Obj[] = t === undefined ? [] : typeof t === "string" ? [t] : Array.isArray(t) ? t : [t as Obj];
    legend[c] = { turf: G("plank"), area, clear: true, objs };
  }
  d.lay(legend);
  grain(L, x0, y0, x0 + d.w - 1, y0 + d.h - 1);
  L.keepBox(x0, y0, x0 + d.w - 1, y0 + d.h - 1, 1);
  return d;
}

// ---- who lived where ----
const ROUND = (a: string, b: string, c: string, d: string, e: string) => [".#####.", "##" + a + "##", "#" + b + "#", "#" + c + "#", "#" + d + "#", "##" + e + "##", ".##D##."];
interface Home {
  door: string;
  plan: string[];
  things: Record<string, Mark>;
}
const HOMES: Home[] = [
  {
    door: "Wick's house",
    plan: ROUND("blc", "t   w", "s   r", "k   d", "  p"),
    things: {
      b: P.MOSSBED, l: o(P.LANTERN, { on: true }), c: [CRATE, "/obj/item/toy/plush/carpplushie", "/obj/item/toy/crayon/spraycan"], t: [TABLE, at("/obj/item/toy/crayon/blue", 6, 4), paper("a child's drawing", "<i>In wax crayon: a big yellow lamp with a face. Nine people round it holding hands, and one a long way off, drawn very small, next to the sun. An arrow points to the small one.</i><br><br><b>THIS ONE WENT TO KEEP IT WARM</b>")],
      s: "/obj/structure/chair/stool", w: ["/obj/structure/closet/cabinet"], r: P.MOTHS[2], k: [named(P.MOSSBED, "very small moss bed")], d: "/obj/structure/dresser", p: "/obj/item/toy/cards/deck",
    },
  },
  {
    door: "the counting house",
    plan: ROUND("ttt", "k   b", "c   b", "x   m", "  g"),
    things: {
      t: [TABLE, "/obj/item/paper_bin"], c: ["/obj/structure/filingcabinet", paper("the count, year 151", "<b>THE COUNT, KEPT BY HESPER TALLOW</b><br><br>I have counted the grove every night since I was nine, as my aunt did.<br><br>Year 112: nine notes in 61 beats.<br>Year 130: nine notes in 61 beats.<br>Year 139: 62.<br>Year 144: 64.<br>Year 151: 68.<br><br>It is not the caps that are slow. I went to the black house and put my hand on the bronze, and that is slow by the same.<br><br>In 139 we sent the Big Daughter to the port. In 144, forty lamps for their streets. I have laid the two lists side by side and I wish I hadn't.<br><br>The light doesn't come <i>from</i> the root. The light <i>is</i> the root. Every lamp we sell is a yard of the spring that turns that thing, cut off and carried away.")],
      k: [TABLE, at("/obj/item/flashlight/lamp/green", 0, 6), "/obj/item/pen"], b: "/obj/structure/bookcase/random/reference", x: P.MOSSBED, m: ["/obj/structure/closet/cabinet", "/obj/item/stack/spacecash/c500", "/obj/item/coin/gold", "/obj/item/coin/gold"], g: DIRT,
    },
  },
  {
    door: "the tar house",
    plan: ROUND("sxs", "d   w", "t   b", "k   d", "  o"),
    things: {
      s: P.SNUFFER_SIGN, x: ["/obj/structure/closet/crate/secure/loot"], d: P.DEAD_LAMPS, w: P.WAKING_LAMPS, t: [TABLE, "/obj/item/lighter", paper("what we agreed", "<b>WHAT WE AGREED, IN THE DARK, WITH THE LAMPS OUT</b><br><br>That Hesper's count is right.<br>That the light has to go back where it was cut from, or the wheel stops, and then somebody has to be fed to the star again, and it won't be the ones who made it.<br>That a lamp put out properly, with tar, dies back to the root. That we have tested this. That the count got better by a beat.<br>That nobody at the port will ever agree to it.<br>That we will be hated, and should pick a name for it before they do.<br><br><i>Eleven thumbprints, in tar.</i>")],
      b: P.MOSSBED, k: ["/obj/item/storage/toolbox/mechanical", "/obj/item/clothing/mask/bandana/black"], o: "/obj/effect/decal/cleanable/oil",
    },
  },
  {
    door: "the glassblower's house",
    plan: ROUND("gbg", "t   v", "c   l", "f   w", "  m"),
    things: {
      g: P.GLOBES, b: P.MOSSBED, t: [TABLE, at(P.JAR_AMBER, -5, 4), at(P.JAR_TEAL, 6, 2)], v: P.VAT, c: "/obj/structure/chair/wood",
      l: [TABLE, paper("letter, not sent", "Corrie,<br><br>They have lit her. I had it from the mate of the supply boat. They hung the Big Daughter at the very top of the port in a cage of bronze, and the first night, he says, eleven ships came in that had been given up.<br><br>I know what Hesper counted. I taught Hesper to count. But I blew that glass, and I have thought about those eleven ships every day since.<br><br>So when they ask us, tar or port, I am for the port. If the wheel is going to stop, then let there be somebody out there with a light on when it does, to come and do something about it.<br><br>Come with me.")],
      f: "/obj/structure/fireplace", w: ["/obj/structure/closet/cabinet", "/obj/item/clothing/suit/hooded/wintercoat"], m: WEB,
    },
  },
];

/** Draws the village; where its four gates are */
export function buildVillage(L: Gloaming): Record<"north" | "south" | "east" | "west", Pt> {
  const { g } = L;
  const flipped = prob(50);
  const [X, Y] = [70, 76];
  const fx = (x: number) => (flipped ? 2 * X - x : x);
  /** A box's left edge, turned over with the village */
  const bx = (x: number, w: number) => (flipped ? 2 * X - x - w + 1 : x);
  L.openBox(50, 55, 90, 96, 2);
  // The green, and the ways across it
  L.disc("way", X, Y, 7.2, 0.12);
  const link = (a: Pt, b: Pt, w = 1.2) => L.way([fx(a[0]), a[1]], [fx(b[0]), b[1]], { lamps: false, amp: 0.8, width: w });
  link([70, 76], [70, 54], 1.7);
  link([70, 76], [70, 99], 1.4);
  link([70, 76], [47, 76], 1.4);
  link([70, 76], [93, 76], 1.4);

  for (const [x, y] of [[73, 57], [67, 60], [73, 64], [52, 78], [58, 74], [82, 78], [90, 73], [68, 86]] as Pt[]) L.put(fx(x), y, P.LAMPPOST);

  // ---- the Mother Lamp ----
  L.put(X, Y, P.MOTHER, o(DISCOVERY, { title: "The Mother Lamp", note: "Bronze, glass and a living culture two centuries old, still burning with nobody to tend it. The lamp in the lighthouse at Candlewick was grown from a cutting of this one.", worth: 10 }));
  L.put(X, Y - 2, o(SURVEY_MARKER, { markerName: "The Mother Lamp", pays: "credits" }));
  for (const [dx, dy] of [[-3, 0], [3, 0], [0, 3]]) L.put(X + dx, Y + dy, "/obj/structure/chair/pew", o(P.LAMPSTRING, { pixelY: 18 }));
  for (const [dx, dy] of [[-6, 3], [6, 3], [-6, -4], [6, -4]] as Pt[]) L.put(X + dx, Y + dy, P.LAMPPOST);
  L.put(X - 2, Y - 3, "/obj/effect/decal/cleanable/ash", "/obj/item/candle/infinite");
  L.put(X + 2, Y - 3, "/obj/item/candle/infinite", paper("left at her foot", "Lit for the two halves of us. If you are reading this and you are from the port: she is well. If you are reading this and you have tar on your hands: so are you.<br><br><i>- O.</i>"));

  // ---- the blowing house ----
  const [ax, ay] = [bx(52, 11), 81];
  trunkHouse(L, ax, ay, [
    "###########",
    "#KKK##gggr#",
    "#   #    s#",
    "#t       t#",
    "#t  p b  t#",
    "#         #",
    "#cc     hh#",
    "#####D#####",
  ], {
    K: pick([P.KILN, P.KILN_LIT]), g: P.GLOBES, r: ["/obj/structure/rack", "/obj/item/crowbar", "/obj/item/clothing/gloves/color/black"], s: "/obj/structure/reagent_dispensers/watertank",
    t: [TABLE, o(P.LANTERN, { on: true })], p: [named("/obj/structure/table/reinforced", "marver", "A slab of iron, polished by a hundred years of hot glass."), "/obj/item/stack/sheet/glass"], b: "/obj/structure/chair/stool", c: [CRATE, o("/obj/item/stack/ore/glass", { amount: 20 })], h: [CRATE, o("/obj/item/stack/sheet/glass", { amount: 25 })],
    " ": [],
  }, VILLAGE, "the blowing house");
  L.put(ax + 3, ay + 3, paper("pinned over the bench", "<b>GLASS FOR LAMPS</b><br>Thin as a breath. If you can't read the count through it, it goes back in the pot.<br><br><b>GLASS FOR THE BIG DAUGHTER</b><br>One gather. Four blowers. Nobody speaks until it is down.<br><i>(Done! Second try! It rang like a bell and it has not cracked!)</i>"));
  link([ax + 5 > X ? 2 * X - (ax + 5) : ax + 5, 80], [65, 78]);

  // ---- the vat house ----
  const [vx, vy] = [bx(78, 11), 81];
  trunkHouse(L, vx, vy, [
    "###########",
    "#V V V V V#",
    "#         #",
    "#V V   V V#",
    "#       j #",
    "#k  B B  j#",
    "#kc     mm#",
    "#####D#####",
  ], {
    V: P.VAT, B: P.BEDLAMPS, j: [TABLE, at(P.JAR_TEAL, -5, 3), at(P.JAR_TEAL, 6, 0)], k: [TABLE, "/obj/item/reagent_containers/glass/bucket/wooden", "/obj/item/cultivator"], c: "/obj/structure/chair/wood", m: ["/obj/structure/rack", "/obj/item/reagent_containers/glass/bottle/epinephrine", "/obj/item/seeds/tower"], " ": [],
  }, VILLAGE, "the vat house");
  L.put(vx + 5, vy + 4, paper("rules of the vat house", "<b>RULES OF THE VAT HOUSE</b><br><br>1. Wash.<br>2. Never below the line.<br>3. Speak to her or don't, but don't lie to her.<br>4. A cutting is <i>cut</i>. It bleeds a bit. Hold it until it stops.<br>5. Every cutting is written down: <u>where to</u>, and <u>how long</u>.<br><br>The big one for the port was written down as 'one lamp, large'. It was eleven yards of root."));
  link([vx + 5 < X ? 2 * X - (vx + 5) : vx + 5, 80], [75, 78]);

  // ---- the hall ----
  trunkHouse(L, 63, 88, [
    "###############",
    "#hoT  ttt  ToE#",
    "#h    ccc    E#",
    "#m           m#",
    "#p p p   p p p#",
    "#p p p   p p p#",
    "#n     x     g#",
    "#######D#######",
  ], {
    h: "/obj/structure/bookcase/random/nonfiction", o: DIRT, T: P.BEDLAMPS, t: [TABLE, P.CAP_AMBER], c: "/obj/structure/chair/wood", E: P.EFFIGY, p: "/obj/structure/chair/pew", n: P.CAPS_AMBER, m: P.CAPS_TEAL, x: P.MOTHS[2], g: [CRATE, FIELD_SCANNER, "/obj/item/twohanded/binoculars", "/obj/item/stack/sheet/mineral/gold"], " ": [],
  }, VILLAGE, "the hall");
  L.put(69, 94, at("/obj/item/flashlight/lamp/green", 0, 8));
  L.put(70, 94, paper("minutes of the last meeting", "<b>TALLOWMERE. THE LAST MEETING.</b><br><br>Hesper Tallow gave the count: nine notes in 74 beats. No one disputed it.<br><br>Hesper then read from the stones by the black house. They have been read a hundred times and always taken for a hymn. <i>There were ten. The lamp burned low. The nearest went in to mend it.</i> Hesper says it is not a hymn. It is a work order.<br><br>Hesper says the wheel is there to tell them when it is needed again, and which is next.<br><br><u>For the tar</u>: eleven.<br><u>For the port</u>: thirty.<br><u>For staying</u>: one, Osk, who says somebody ought to be in.<br><br>There being no way to do both we shall do both. Boats at the next supply. The hall to be left tidy."));
  L.put(71, 94, "/obj/item/pen", at("/obj/item/megaphone", 6, 6));

  // ---- the four houses ----
  const homes = shuffle([...HOMES]);
  for (const [i, [hx, hy]] of ([[51, 63], [83, 63], [58, 55], [76, 55]] as Pt[]).entries()) {
    const H = homes[i];
    const x0 = bx(hx, 7);
    trunkHouse(L, x0, hy, H.plan, { " ": [], ...H.things }, VILLAGE, H.door);
    const out: Pt = [x0 + 3, hy - 1];
    const lx = flipped ? 2 * X - out[0] : out[0];
    if (hy > 60) link([lx, out[1]], [lx < X ? 62 : 78, 74], 1);
    else {
      L.openBox(x0, hy - 3, x0 + 6, hy, 1);
      link([lx, out[1] - 1], [70, 54], 1);
    }
    L.put(x0 + (x0 < X ? 6 : 0), hy - 1, P.LAMPPOST);
  }

  // ---- the graves, the beds, the pond, the market ----
  for (let i = 0; i < 8; i++) L.put(fx(82 + (i % 4) * 2), 70 + Math.floor(i / 4) * 2 + 2, P.EFFIGY);
  L.put(fx(84), 73, paper("on a small stone", "HESPER TALLOW<br>keeper of the count<br><i>came back at the end, with tar on both hands, and sat with the Mother till morning</i>"));
  for (let i = 0; i < 6; i++) L.put(fx(51 + (i % 3) * 2), 72 + Math.floor(i / 3) * 2 - 1, P.BEDLAMPS);
  L.put(fx(57), 72, o("/obj/item/cultivator", {}), "/obj/item/reagent_containers/glass/bucket/wooden");
  L.disc("pool", fx(64), 66.5, 2.9, 0.2);
  for (let y = 62; y <= 71; y++) for (let x = 60; x <= 68; x++) L.keep(fx(x), y, 1);
  L.put(fx(75), 65, TABLE, P.LANTERN, at(P.CAP_AMBER, -7, 0));
  L.put(fx(76), 65, TABLE, at(P.CAP_TEAL, 5, 3), at(P.CAP_VIOLET, -5, 2));
  L.put(fx(78), 65, CRATE, "/obj/item/stack/sheet/cloth", `${FOOD}/store/bread/plain`);
  L.put(fx(75), 67, o("/obj/structure/chair/stool", {}), o(P.LAMPSTRING, { pixelY: 14 }));
  L.put(fx(76), 67, o(P.LAMPSTRING, { pixelY: 14 }));
  L.put(fx(77), 67, o(P.LAMPSTRING, { pixelY: 14 }));
  for (const [x, y] of [[66, 82], [74, 82], [62, 86], [78, 91], [61, 92], [56, 79], [84, 79], [80, 62], [60, 63], [88, 78], [53, 90], [87, 91]] as Pt[]) if (L.free(fx(x), y)) L.put(fx(x), y, pick([P.CAPS_AMBER, P.CAPS_TEAL, P.CAPS_AMBER, ...P.FERNS]));
  for (const [x, y] of [[54, 92], [86, 92], [60, 98], [80, 98], [50, 82], [90, 82]] as Pt[]) if (L.free(fx(x), y)) L.put(fx(x), y, pick([P.HONEYCAP, P.PARASOLS[0], P.SKYLIGHTS[0]]));
  L.put(fx(66), 72, P.MOTHS[2]);
  L.put(fx(74), 72, P.MOTHS[0]);
  // Nothing tall comes up on the green, the graves, the beds or the market: somebody still sweeps, or the root knows better
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) if (Math.hypot(dx, dy) < 6.5) L.keep(X + dx, Y + dy);
  for (const [x0, x1, y0, y1] of [[80, 90, 70, 75], [50, 58, 70, 74], [73, 80, 63, 69]]) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) L.keep(fx(x), y);
  void WEST;
  return { north: [70, 99], south: [70, 53], east: [94, 76], west: [46, 76] };
}
