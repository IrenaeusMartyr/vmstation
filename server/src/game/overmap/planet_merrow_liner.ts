// The Halcyon Days (a departure, docs/2026-12-21-frontier.md): a passenger liner out of Candlewick, built to come down
// on water so that two hundred people could dance on it. She had called at Merrow the season before and bought a
// souvenir. The next time she came in the light was out, because the souvenir was its lens, and she laid herself over
// a reef and broke in two. The stern half has her ballroom, galley and purser's office; the bow half, thrown round to
// the north, her cabins, her smoking room, where the lens is still on show, and her foredeck.
import type { Legend } from "./planet_builder";
import { named, o, paper } from "./planet_parts";
import { Draft, at, many, mount, type Mark } from "./drafting";
import { DISCOVERY, SURVEY_MARKER } from "../frontier/parts";
import { BRASS, CARPET, CHANDELIER, CORAL, FUNNEL, HULL, LIFERING, LINER, LOUNGER, LOUNGER_TIPPED, PARQUET, PLATE, PORTHOLE, PORTHOLE_LIT, SEAGRASS, SHALLOW, SUITCASE, TEAK, TILE, TORN, WRACK, isWater, type Sea } from "./planet_merrow_parts";
import { LENS } from "./planet_merrow_life";
import { pick, prob } from "../util";

const FOOD = "/obj/item/reagent_containers/food";
const DEAD = "/obj/effect/decal/remains/human";

const STERN = [
  "...###############x...",
  "..##ttttttttttttttx...",
  ".##tt##w##w##w##ttt...",
  "##ttt#ppppppppp#tttx..",
  "#tttt#ppppppppp#ttt...",
  "#tttt#ppppppppp#%%x...",
  "#ttttDpppppppppD%%%x..",
  "#tttt#ppppppppp#%%....",
  "#tttt###D###D###ttt...",
  "##ttt#kkkkk#ccc#ttx...",
  ".##tt#kkkkk#ccc#ttt...",
  "..##t###########tt....",
  "...###############x...",
];
const BOW = [
  "..x###########......",
  "..ttttttttttt##.....",
  ".xtt#########tt##...",
  "..tt#cc#cc#cc#ttt##.",
  ".ttt#cc#cc#cc#tttt#.",
  "xttt##D##D##D#ttttt#",
  "..%%cccccccccDttttt#",
  ".%%%#####D####ttttt#",
  "x%%%#hhhhhhhh#tttt#.",
  "..tt#hhhhhhhh#ttt##.",
  ".ttt##########tt##..",
  "xttttttttttttt##....",
  "..############......",
];
const PLANS: Record<string, Legend> = {
  "#": { turf: HULL, area: LINER, clear: true },
  t: { turf: TEAK, area: LINER, clear: true },
  p: { turf: PARQUET, area: LINER, clear: true },
  k: { turf: TILE, area: LINER, clear: true },
  c: { turf: CARPET, area: LINER, clear: true },
  h: { turf: CARPET, area: LINER, clear: true },
  "%": { turf: PLATE, area: LINER, clear: true },
  x: { turf: SHALLOW, area: LINER, clear: true, objs: [TORN[0]] },
  w: { turf: PARQUET, area: LINER, clear: true, objs: ["/obj/structure/grille", "/obj/structure/window/reinforced/fulltile"] },
  D: { turf: TEAK, area: LINER, clear: true, objs: [o("/obj/structure/mineral_door/wood", { name: "saloon door", desc: "Mahogany and brass. A plate says MIND THE STEP." })] },
};
const TABLE = "/obj/structure/table/wood/fancy";
const dinner = (...more: Mark[]): Mark => [TABLE, at(`${FOOD}/drinks/drinkingglass`, -8, 6), at("/obj/item/trash/plate", 4, 2), ...(more as never[])];

/** Both halves of her: the stern's bottom left corner, and the bow's */
export function halcyonDays(sea: Sea, sx: number, sy: number, bx: number, by: number) {
  const { g } = sea;
  const stern = new Draft(g, sx, sy, STERN, "the liner's stern").lay(PLANS);
  const bow = new Draft(g, bx, by, BOW, "the liner's bow").lay(PLANS);
  for (const d of [stern, bow]) d.each(d.plan, (_c, x, y) => sea.build(x, y));

  stern.lay({
    l: LOUNGER, L: LOUNGER_TIPPED, F: FUNNEL,
    // The ballroom, the night it stopped
    a: dinner(at("/obj/item/candle", 9, 8)), b: dinner(at(`${FOOD}/drinks/bottle/champagne`, 8, 6)), e: dinner(paper("dance card", "<b>HALCYON DAYS: The Farewell Dinner</b><br><br>1. Waltz: <i>Mr. Ferrant</i><br>2. Foxtrot: <i>Mr. Ferrant</i><br>3. Waltz: <i>the second officer!!</i><br>4. <i>Captain Voss says there'll be a surprise at eleven, and to come out on deck for it: THE LAMPS</i><br>5.")),
    s: "/obj/structure/chair/comfy/brown", H: CHANDELIER, P: ["/obj/structure/piano"], i: "/obj/structure/chair/stool",
    j: "/obj/machinery/jukebox", d: [DEAD, at("/obj/item/clothing/under/suit/black", 3, 2)], v: ["/obj/item/instrument/violin"],
    B: [named("/obj/structure/table/wood/fancy", "the bar", "Forty feet of it, before the wreck. This is the end that had the good bottles."), at(`${FOOD}/drinks/bottle/wine`, -6, 6), at(`${FOOD}/drinks/bottle/rum`, 5, 6)],
    // The galley
    o: "/obj/machinery/microwave", f: ["/obj/structure/closet/crate/freezer", ...many(`${FOOD}/snacks/meat/slab`, 3), `${FOOD}/snacks/store/cheesewheel`], T: ["/obj/structure/table", at("/obj/item/kitchen/knife", 0, 2), at("/obj/item/kitchen/rollingpin", 4, -4)], q: "/obj/structure/closet/secure_closet/freezer/fridge/open",
    // The purser
    S: ["/obj/structure/safe", ...many("/obj/item/stack/spacecash/c200", 3), "/obj/item/stack/sheet/mineral/diamond", "/obj/item/clothing/neck/necklace/dope"],
    C: ["/obj/structure/table/wood", paper("purser's ledger", "<b>HALCYON DAYS. Purser's sundries, last season, Merrow call.</b><br><br>Shells, assorted, for the gift counter: 14 cr.<br>Hire of one skiff and an old man to row it: 6 cr.<br><b>One antique lens, brass-mounted, off the same old man, who said nobody was looking at it any more. For display in the smoking room: 90 cr.</b><br><br>He asked would we be coming back this way. I said every year.")],
    G: ["/obj/structure/filingcabinet"], w: SEAGRASS[0], y: WRACK[0], u: SUITCASE, r: CORAL[0],
  }, [
    "                      ",
    "    l l l  F      u   ",
    "                 r    ",
    "  l   a s   jv  y     ",
    " l    s   d   s       ",
    "      b  H  a s       ",
    "         i       w    ",
    " L    BB P    e s     ",
    "  l               y   ",
    "  l   oT  f  SC  u    ",
    "    l T   q   G   r   ",
    "                 y    ",
    "                      ",
  ].map((r) => r.padEnd(22, " ").slice(0, 22)), "the stern's things");
  stern.put(10, 4, o(DISCOVERY, { title: "The Last Waltz", worth: 10, note: "Tables laid for two hundred, and a band that left its instruments where it stood. All eight lifeboats got away; two hundred and nine of two hundred and fourteen were counted aboard the tug." }));

  bow.lay({
    b: ["/obj/structure/bed", "/obj/item/bedsheet/captain"], m: ["/obj/structure/bed", "/obj/item/bedsheet/blue"], u: SUITCASE,
    1: [SUITCASE, "/obj/item/clothing/under/dress/redeveninggown", "/obj/item/stack/spacecash/c100", "/obj/item/lipstick"],
    2: [SUITCASE, "/obj/item/clothing/under/suit/black", "/obj/item/clothing/head/that", "/obj/item/storage/fancy/cigarettes/cigars", "/obj/item/stack/spacecash/c200"],
    3: ["/obj/structure/closet/cabinet", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", paper("captain's order book", "<b>Master: L. Voss.</b> Standing orders for the Merrow approach.<br><br>1. Raise the light at forty miles. Three long, one short.<br>2. Keep it fine on the port bow until the village lamps open to the right of it.<br>3. The passengers are to be brought on deck for the lamps. They look very well from the water.<br><br><i>2210. No light yet. Village lamps in plain sight, dead ahead and very pretty. Second officer uneasy. Have told the second officer that a village does not sit up with the lamps lit if there is anything the matter.</i>")],
    // The smoking room
    s: "/obj/structure/chair/comfy/brown", t: [TABLE, at("/obj/item/storage/fancy/cigarettes/cigars", 0, 2)], K: "/obj/structure/bookcase/random/fiction",
    E: o("/obj/structure/displaycase", { name: "smoking room curio", desc: "A card in the case: LENS OF A PRIMITIVE BEACON. Merrow, Lantern Reach. A gift of the islanders.", startShowpieceType: { $type: LENS } }),
    V: ["/obj/structure/table/wood", at(`${FOOD}/drinks/bottle/whiskey`, -5, 6), at(`${FOOD}/drinks/drinkingglass`, 6, 2)],
    // The foredeck
    l: LOUNGER, L: LOUNGER_TIPPED, c: ["/obj/structure/closet/crate/engineering", "/obj/item/storage/toolbox/mechanical", "/obj/item/stack/sheet/plasteel", "/obj/item/stack/sheet/mineral/titanium", "/obj/item/weldingtool/largetank"], h: ["/obj/structure/closet/crate/internals", "/obj/item/tank/internals/emergency_oxygen/double", "/obj/item/clothing/mask/breath"],
    y: WRACK[1], r: CORAL[7], g: SEAGRASS[1], d: DEAD,
    f: ["/obj/structure/closet/crate/secure/plasma", ...many("/obj/item/stack/sheet/mineral/plasma", 3)],
  }, [
    "                    ",
    "    l  L    l       ",
    "  y                 ",
    "     1   b 3m       ",
    "      m 2       f    ",
    "  r             h   ",
    "       d            ",
    " g                  ",
    "  y  KsEs tV   L    ",
    "     K  s  s   c    ",
    "  u           l     ",
    "     L   l    y     ",
    "                    ",
  ].map((r) => r.padEnd(20, " ").slice(0, 20)), "the bow's things");
  bow.put(16, 6, o(SURVEY_MARKER, { markerName: "Wreck of the Halcyon Days", pays: "ore" }));

  // On the bulkheads. Half the lights still work: her cells were good ones
  const fit = { p: mount(PORTHOLE_LIT, "sign", undefined, 1), n: mount(PORTHOLE, "sign", undefined, 1), r: mount(LIFERING, "sign", undefined, 1), l: mount("/obj/machinery/light/small", "light") };
  for (const m of [fit.p, fit.n, fit.r]) Object.assign(m, { vars: {} });
  stern.hang(fit, [
    "                      ",
    "    n  r n  p         ",
    "                      ",
    "                      ",
    "                      ",
    "      l       l       ",
    "                      ",
    "                      ",
    "                      ",
    "      l     l         ",
    "                      ",
    "                      ",
    "                      ",
  ]);
  bow.hang(fit, [
    "                    ",
    "   n r p n          ",
    "                    ",
    "     p  n  p        ",
    "                    ",
    "                    ",
    "                    ",
    "                    ",
    "      p    n        ",
    "     l      l       ",
    "                    ",
    "     p  r  n        ",
    "                    ",
  ]);
  // Brass along the open decks, where it hasn't been torn away
  for (let c = 1; c < 5; c++) if (STERN[6][c] === "t" && c % 2) stern.put(c, 6, BRASS("n"));
  // What came out of her when she broke lies between the halves and along the reef
  for (let y = sy - 3; y <= by + 15; y++) {
    for (let x = sx + 16; x <= bx + 5; x++) {
      if (!isWater(sea.t(x, y)) || sea.lock[sea.i(x, y)] || !prob(16)) continue;
      sea.put(x, y, pick([TORN[0], TORN[1], TORN[1], SUITCASE, LOUNGER_TIPPED, "/obj/item/stack/rods", "/obj/item/stack/sheet/metal", "/obj/item/stack/sheet/mineral/titanium", WRACK[0], "/obj/item/clothing/head/that", DEAD]));
    }
  }
  sea.places.liner = [sx + 20, sy + 5];
}
