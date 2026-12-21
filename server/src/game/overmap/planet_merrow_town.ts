// Slackwater (a departure, docs/2026-12-21-frontier.md): forty-one people on stilts in the lee of the Builders'
// causeway, who fished, cut kelp and dived for pearl. One evening eleven years ago the bell rang, and they got up from
// supper and walked out along the stones, and left the lamps lit. A deck in the middle where the whole village ate; a
// row of houses north of it and a row south, dealt out in a different order every round; a jetty to the west with
// skiffs at it. Every door is on the latch.
import type { Legend } from "./planet_builder";
import { named, o, paper } from "./planet_parts";
import { Draft, at, many, type Mark } from "./drafting";
import { DISCOVERY, SURVEY_MARKER } from "../frontier/parts";
import { BOARDS, BOWL, BUOY, FISHRACK, HOUSE, INDOORS, KELPRACK, LAGOON, LAMP, LAMP_DEAD, NETPOLE, NOTICE, PILE, POT, ROPE, TIMBER, isReef, isWater, type Sea } from "./planet_merrow_parts";
import { FISH, HORN, KELP_ITEM, LAMPCRAB, PEARL, SKIFF } from "./planet_merrow_life";
import { shuffle } from "../util";

const TABLE = "/obj/structure/table/wood";
const STOOL = "/obj/structure/chair/stool";
const FOOD = "/obj/item/reagent_containers/food";
const CRATE = "/obj/structure/closet/crate/wooden";
const BED = (sheet = "blue"): Mark => ["/obj/structure/bed", `/obj/item/bedsheet/${sheet}`];

/** A house: five by four inside, as rows with its back wall first and its door side last */
interface House {
  name: string;
  rows: string[];
  things: Record<string, Mark>;
}
const HOUSES: House[] = [
  {
    // The Pells': the last thing written here is a shopping list
    name: "the Pells' house",
    rows: ["bcB.w", ".....", "..tst", "d...."],
    things: {
      b: BED("blue"), B: BED("orange"), c: ["/obj/structure/bed", "/obj/item/bedsheet/yellow", at("/obj/item/toy/plush/carpplushie", 4, 6)], w: ["/obj/structure/closet/cabinet", "/obj/item/clothing/under/misc/overalls", "/obj/item/clothing/suit/hooded/wintercoat"],
      t: [TABLE, at(BOWL, 0, 4)], s: STOOL, d: ["/obj/structure/dresser", paper("child's copybook", "<i>Write six sentences about where you live.</i><br><br>I live in Slack Water. It is called that because the tide is slow. There are 41 peple and one is me. My job is to feed the lamp crabs. Mr Quill lives in the light and he has one short leg. At night if you put your ear on the floor you can hear <b>the lady humming</b>.<br><br><i>Six is very good. There is no lady, Wren. It is the tide in the piles.</i>")],
    },
  },
  {
    name: "the headwoman's house",
    rows: ["b.k.c", ".....", "o.TSp", "....."],
    things: {
      b: BED("purple"), k: "/obj/structure/bookcase/random/nonfiction", c: ["/obj/structure/closet/cabinet", "/obj/item/clothing/suit/toggle/chef", "/obj/item/storage/firstaid/regular", HORN], o: "/obj/item/radio/off",
      T: [TABLE, at("/obj/item/pen", 9, 2), paper("village book, last page", "<b>Slackwater. Sela Pell, for the village.</b><br><br><b>4th.</b> Kelp in. Nine loads. Pots poor on the south side again.<br><b>5th.</b> The water was a hand below the lowest mark at slack. Old Tam says he has seen it once before, as a boy, and won't say what came after.<br><b>6th.</b> Two hands. You can see the tops of the drowned stones from the deck, all the way out. The children want to walk on them.<br><b>7th.</b> Out of sight. It has gone out <i>past the reef</i>. There is no sound at all. I never knew how much noise it made.<br><br>Supper on the deck tonight, all of us, and nobody is to go down the ladders. I'll see everyone in their beds my")],
      S: "/obj/structure/chair/wood", p: [TABLE, at(BOWL, 0, 4)],
    },
  },
  {
    name: "the net loft",
    rows: ["nnn.r", ".....", "g...v", "g.x.."],
    things: {
      n: ["/obj/structure/rack", "/obj/item/stack/sheet/cloth", "/obj/item/restraints/legcuffs/bola"], r: ["/obj/structure/rack", "/obj/item/oar", "/obj/item/oar"], g: POT, v: [CRATE, "/obj/item/twohanded/spear", "/obj/item/twohanded/spear", "/obj/item/stack/cable_coil"], x: [STOOL, at("/obj/item/kitchen/knife", 4, 2)],
    },
  },
  {
    name: "the smokehouse",
    rows: ["fffff", ".....", "h.B.k", "....."],
    things: { f: FISHRACK, h: ["/obj/structure/closet/crate/freezer", ...many(FISH, 5)], B: "/obj/structure/bonfire", k: [CRATE, ...many(FISH, 3), ...many(KELP_ITEM, 3)] },
  },
  {
    // What the village was for, once you got it to Candlewick
    name: "the pearl house",
    rows: ["TTT.s", "...S.", "l....", "l...c"],
    things: {
      T: [TABLE, at("/obj/item/reagent_containers/food/snacks/merrow_oyster", -4, 2), at("/obj/item/kitchen/knife", 6, 0)], S: STOOL,
      s: ["/obj/structure/closet/crate/secure/loot"], l: ["/obj/structure/rack", "/obj/item/tank/internals/emergency_oxygen/engi", "/obj/item/clothing/mask/breath"], c: [named(CRATE, "sorted pearl"), ...many(PEARL, 5), paper("buyer's docket", "CANDLEWICK, the Exchange. To Slackwater, Merrow.<br><br>Seed pearl by the ounce, <i>as last season</i>.<br>Rounds, white, 40 each, no limit.<br><b>Rounds that hum: not wanted. Please do not send us any more of those.</b>")],
    },
  },
  {
    name: "the schoolroom",
    rows: [".BBB.", ".....", "s.s.s", "s.s.k"],
    things: { B: [TABLE, at("/obj/item/storage/crayons", 0, 2)], s: STOOL, k: ["/obj/structure/bookcase/random/fiction"] },
  },
  {
    name: "the still",
    rows: ["KK.bb", ".....", "ts..t", "..s.."],
    things: { K: "/obj/structure/reagent_dispensers/beerkeg", b: ["/obj/structure/rack", `${FOOD}/drinks/bottle/rum`, `${FOOD}/drinks/bottle/rum`], t: [TABLE, at(`${FOOD}/drinks/drinkingglass/shotglass`, -5, 4), at(`${FOOD}/drinks/drinkingglass/shotglass`, 6, 1)], s: STOOL },
  },
  {
    name: "the sick house",
    rows: ["b.b.m", ".....", "x...T", "s...."],
    things: {
      b: BED("medical"), m: ["/obj/structure/closet/crate/medical", "/obj/item/storage/firstaid/brute", "/obj/item/storage/firstaid/toxin", "/obj/item/stack/medical/gauze"], x: "/obj/structure/sink", s: STOOL,
      T: [TABLE, paper("day book", "Three more with the ringing in the ears. No fever, no swelling. All three say it is a <i>low</i> note, and all three hum the same one when asked.<br><br>I hum it too. I noticed while I was writing this.")],
    },
  },
];

/** Slackwater, with its supper deck here, joined to the causeway at this column */
export function slackwater(sea: Sea, causeway: number) {
  const { g } = sea;
  const lamp = (x: number, y: number, dead = false) => sea.put(x, y, dead ? LAMP_DEAD : LAMP);
  // ---- the ways ----
  sea.walk(causeway, 70, 8, 70, 2);
  sea.walk(14, 80, 48, 80);
  sea.walk(14, 61, 48, 61);
  for (const x of [21, 39]) sea.walk(x, 61, x, 80, 2);
  sea.walk(47, 61, 47, 80, 2);
  // The deck
  for (let y = 65; y <= 76; y++) {
    for (let x = 25; x <= 36; x++) {
      sea.build(x, y, BOARDS, { iconState: (x * 3 + y) % 5 ? "boards" : "boards2" });
      g.clearObjs(x, y);
    }
  }
  sea.walk(30, 77, 30, 79);
  sea.walk(30, 62, 30, 64);

  // ---- the houses ----
  const deal = shuffle([...HOUSES]);
  const slots: [number, boolean][] = [[14, true], [23, true], [32, true], [41, true], [14, false], [23, false], [32, false], [41, false]];
  slots.forEach(([x0, north], i) => {
    const H = deal[i];
    const wall: Legend = { turf: TIMBER, area: HOUSE, clear: true };
    const floor: Legend = { turf: INDOORS, area: HOUSE, clear: true };
    const window: Legend = { turf: INDOORS, area: HOUSE, clear: true, objs: ["/obj/structure/grille", "/obj/structure/window/fulltile"] };
    const shell = ["#######", "#.....#", "#.....#", "#.....#", "w.....w", "###D###"].map((r) => r.replace(/\./g, "_"));
    const plan = north ? shell : [...shell].reverse();
    const y0 = north ? 81 : 55;
    const d = new Draft(g, x0, y0, plan, H.name);
    d.lay({ "#": wall, _: floor, w: window, D: { ...floor, objs: [o("/obj/structure/mineral_door/wood", { name: `door of ${H.name}` })] } });
    d.each(plan, (_c, x, y) => sea.build(x, y));
    const inner = ["       ", ...H.rows.map((r) => ` ${r.replace(/\./g, " ")} `), "       "];
    d.lay(H.things, north ? inner : [...inner].reverse(), "the furniture");
    // A light over the table that nobody has turned off
    const [lx, ly] = d.xy(5, north ? 1 : 4);
    g.add(lx, ly, "/obj/item/flashlight/lantern", { pixelX: 8, pixelY: 12, on: true });
  });

  // ---- supper on the deck: two long tables, forty-one bowls and one stool pushed back ----
  const deck = new Draft(g, 25, 65, Array<string>(12).fill("............"), "the supper deck");
  let bowls = 0;
  const place = (x: number) => (bowls < 41 ? (bowls++, at(BOWL, x, 4)) : at(`${FOOD}/snacks/store/bread/plain`, x, 4));
  for (const r of [3, 8]) {
    for (let c = 1; c <= 10; c++) {
      if (c === 5 || c === 6) continue;
      deck.put(c, r, TABLE, place(-7), place(7));
      if (c !== 9 || r !== 3) deck.put(c, r - 1, at(STOOL, 0, -4));
      deck.put(c, r + 1, at(STOOL, 0, 4));
    }
  }
  while (bowls < 41) deck.put(bowls % 2 ? 2 : 9, bowls % 3 ? 3 : 8, place(0));
  deck.put(9, 1, o(STOOL, { name: "tipped stool", desc: "It went over backwards. It's the only one that did.", dir: 4 }));
  deck.put(5, 5, o(SURVEY_MARKER, { markerName: "Slackwater", pays: "food" }));
  deck.put(6, 5, o(DISCOVERY, { title: "Supper at Slackwater", worth: 10, note: "Forty-one bowls of stew with one mouthful gone from each, under lamps that somebody filled two years after everyone had left. The stools on the seaward side are all pushed back at the same angle." }));
  deck.put(4, 9, at("/obj/item/instrument/accordion", 0, 0));
  deck.put(7, 6, "/obj/structure/bonfire");
  for (const [c, r] of [[0, 0], [11, 0], [0, 11], [11, 11]] as [number, number][]) deck.put(c, r, LAMP);
  deck.put(1, 11, o(NOTICE, { name: "village board", desc: "SLACKWATER. 41 SOULS. Kelp: Pells and Aldous. Pots: Tam. LAMPS: everyone does their own!! Under that, in a different hand, small: <i>All filled. A.Q.</i> And the same again, and again, in a column, a hundred and four times." }));

  // ---- lamps, nets, pots and the jetty ----
  for (const [x, y] of [[62, 72], [55, 72], [50, 69], [22, 82], [31, 82], [40, 82], [13, 80], [49, 80], [49, 61], [13, 61], [22, 60], [40, 60], [31, 60], [18, 72]] as [number, number][]) {
    if (isWater(sea.t(x, y))) sea.build(x, y, BOARDS);
    if (!g.objsAt(x, y).length) lamp(x, y, (x * 7 + y) % 11 === 3);
  }
  for (const [x, y] of [[23, 72], [44, 72], [43, 69]] as [number, number][]) {
    sea.build(x, y, BOARDS);
    sea.put(x, y, NETPOLE);
  }
  for (const [x, y] of [[42, 72], [42, 69], [24, 69]] as [number, number][]) {
    sea.build(x, y, BOARDS);
    sea.put(x, y, KELPRACK);
  }
  for (const [x, y] of [[17, 72], [16, 72], [16, 69], [45, 69]] as [number, number][]) {
    sea.build(x, y, BOARDS);
    sea.put(x, y, POT);
  }
  // The jetty, and what is still tied up at it: nobody took the boats
  for (let y = 62; y <= 80; y++) for (let x = 4; x <= 13; x++) if (isReef(sea.t(x, y))) g.setTurf(x, y, LAGOON);
  sea.walk(9, 64, 9, 77, 2);
  for (const y of [64, 67, 74, 77]) {
    sea.put(8, y, PILE);
    sea.put(11, y, PILE);
  }
  sea.put(7, 65, o(SKIFF, { dir: 1 }));
  sea.put(12, 75, o(SKIFF, { dir: 1 }));
  sea.put(12, 65, o(SKIFF, { dir: 2 }));
  sea.put(9, 77, "/obj/item/oar");
  sea.put(10, 64, "/obj/item/oar", at("/obj/item/oar", 4, 4));
  sea.put(10, 77, CRATE);
  sea.put(10, 77, "/obj/item/stack/sheet/mineral/wood", ...many(KELP_ITEM, 2));
  lamp(9, 78);
  sea.put(5, 71, BUOY);
  // Rails where a walk has deep water beside it, on the way out to the stones
  for (let x = 50; x < causeway - 1; x++) {
    if (x % 9 === 0) continue;
    if (isWater(sea.t(x, 69))) g.add(x, 70, ROPE("s"));
    if (isWater(sea.t(x, 72))) g.add(x, 71, ROPE("n"));
  }
  for (const [x, y] of [[26, 74], [35, 67], [22, 75], [47, 64], [30, 62], [40, 66]] as [number, number][]) g.add(x, y, LAMPCRAB);
  sea.places.slackwater = [30, 70];
}
