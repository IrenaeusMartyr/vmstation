// The other half of Highstay (a departure, docs/2026-12-21-frontier.md): the airship that didn't get away, the
// observatory where somebody worked out why, the chapel under its balloon, the smugglers' float, the Catch where
// everything that falls ends up, and in the middle of it all the Main Anchor, which the whole town was hung from and
// told not to ask about.
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { SHELL } from "../frontier/parts";
import { fbm, type PlanetGrid } from "./planet_builder";
import { Site, isSky, type Dice, type Pt } from "./planet_vane_kit";
import { named, o, paper } from "./planet_parts";
import * as V from "./planet_vane_parts";
import { BED, CHAIR, DIRT, OIL, RUBBISH, SHEET, STOOL, TABLE, WTABLE, crate, door, find, marker, shackDoor, stack, weather } from "./planet_vane_town";

const BONES = "/obj/effect/decal/remains/human";

// ================= the airship Fair Dealing =================
/** Her envelope, as make_space_vane_icons.py draws it: 38 tiles by 19, blunt at the nose and long in the tail */
const ENV_W = 38;
const ENV_H = 19;
/** Where she has split, on her own rigging: x, y, across, up. The icon script draws the same list */
const TEARS = [[8, 14, 4, 3], [20, 14, 6, 3], [21, 2, 5, 3], [27, 3, 3, 2], [2, 8, 3, 3]];
const inEnvelope = (px: number, py: number, slack: number) => {
  const u = (px - ENV_W / 2) / (ENV_W / 2);
  const half = (u < 0 ? 1 - Math.abs(u) ** 3.2 : 1 - Math.abs(u) ** 2.1) * (ENV_H / 2 - 0.19) - slack;
  return half > 0 && Math.abs(py - ENV_H / 2) < half;
};
export function airship(S: Site, dice: Dice) {
  const oy = 11;
  // The mast's own platform, and the gangway off it
  S.deck(0, 0, 16, 8, V.PLATE, 2).deck(12, 7, 3, 6, V.GRATE);
  S.put(4, 3, V.MAST).put(8, 5, V.LAMP).put(1, 5, V.CABLE_DRUM).put(8, 1, V.TROLLEY).put(9, 1, V.TROLLEY).put(11, 1, V.TROLLEY).put(14, 5, V.SIGN("warn")).put(6, 1, V.BENCH);
  S.put(10, 4, paper("boarding list", "THE <i>FAIR DEALING</i>. Directors. Directors' families. Directors' furniture. Books of account (11 cases).<br><br>There is a line under this, and then, in red: <i>Full.</i>"));
  const tears = dice.shuffle([...TEARS]).slice(0, 3);
  for (let y = 0; y < ENV_H; y++) {
    for (let x = 0; x < ENV_W; x++) {
      const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].filter(([i, j]) => inEnvelope(x + i, y + j, 0.15)).length;
      const torn = tears.some(([tx, ty, w, h]) => x >= tx && x < tx + w && y >= ty && y < ty + h);
      const state = `${torn ? "torn" : "env"}_${x}_${y}`;
      if (corners === 4 && !torn) S.turf(x, y + oy, V.CANVAS, V.OUT, { iconState: state });
      else if (corners > 0 && isSky(S.g.getTurf(S.x0 + x, S.y0 + y + oy))) S.put(x, y + oy, o(V.DECAL, { icon: "icons/vm/space/vane_ship", iconState: state }));
    }
  }
  // Nobody hangs a bridge from canvas
  for (const k of [...S.deckTiles]) if (Number(k.split(",")[1]) >= S.y0 + oy) S.deckTiles.delete(k);

  // The car: bridge, saloon, cabins, engines
  S.room(6, 17, 26, 7, V.W_SHIP, V.BOARDS);
  S.wall(11, 18, 11, 22, V.W_SHIP).wall(19, 18, 19, 22, V.W_SHIP).wall(25, 18, 25, 22, V.W_SHIP);
  S.floor(12, 18, 7, 5, V.CARPET).floor(26, 18, 5, 5, V.GRATE);
  S.door(14, 17, V.BOARDS, door("Fair Dealing", "/obj/machinery/door/airlock/wood")).door(11, 20, V.BOARDS, door("Bridge", "/obj/machinery/door/airlock/wood")).door(19, 20, V.BOARDS, door("Staterooms", "/obj/machinery/door/airlock/wood")).door(25, 20, V.GRATE, door("Engine Car"));
  S.windows([[6, 19], [6, 20], [6, 21], [8, 17], [9, 17], [8, 23], [9, 23], [13, 23], [14, 23], [16, 23], [17, 23], [17, 17], [21, 23], [23, 23], [21, 17], [23, 17]]);
  S.put(7, 20, named("/obj/machinery/computer/monitor", "helm", "The ship's wheel and her dials. The course is laid in. The air speed is nought and the engines are full ahead.")).put(8, 20, o("/obj/structure/chair/comfy/brown", { dir: WEST })).put(7, 22, V.BAROMETER).put(10, 22, V.CHART_TABLE).put(10, 18, WTABLE, paper("log of the Fair Dealing", "<b>Day 211, 2100.</b> Cast off from the mast. Director and party aboard, eleven cases, all of the brandy.<br><b>2104.</b> Full ahead. Not making way.<br><b>2130.</b> Full ahead. Mate has been over the side with a lamp. The mast cable is off. There is a chain on the keel. It's one of the black ones. Nobody put it there.<br><b>2200.</b> She is being drawn back in, about as fast as a man walks, and as gently as you'd bring in a kite. Marrick is shouting at it.<br><b>2215.</b> Alongside. Envelope fouled on the mast. Nobody hurt. The town is empty, and somebody has left the lights on for us.<br><b>2300.</b> The party has voted to see where the others went. Marrick is taking a chair.")).lights([7, 18, WEST]).put(9, 21, DIRT);
  S.put(8, 18, find(10, "The Fair Dealing", "She cast off with the directors and the ledgers and ran her engines at full for an hour, a hundred yards out, on the end of a chain nobody had fastened. Then it brought her back to the mast and laid her down without cracking a window."));
  S.each([[13, 21], [16, 21]], "/obj/structure/table/wood/fancy").each([[12, 21], [15, 21]], CHAIR(EAST)).each([[14, 21], [17, 21]], CHAIR(WEST)).put(18, 18, "/obj/structure/table/wood/bar", "/obj/item/reagent_containers/food/drinks/bottle/whiskey", "/obj/item/reagent_containers/food/drinks/bottle/wine").put(17, 18, "/obj/structure/table/wood/bar", "/obj/item/storage/box/drinkingglasses").put(12, 18, "/obj/structure/piano").put(16, 21, "/obj/item/reagent_containers/food/drinks/bottle/champagne").lights([15, 22, NORTH], [18, 22, EAST]);
  S.put(20, 22, BED, SHEET("/hop")).put(24, 22, BED, SHEET("/captain")).put(20, 18, "/obj/structure/closet/cabinet", "/obj/item/clothing/head/bowler", "/obj/item/clothing/suit/hooded/wintercoat").put(24, 18, "/obj/structure/safe", stack("/obj/item/stack/spacecash/c1000", 2), "/obj/item/clothing/accessory/medal/silver").put(22, 18, crate("books of account, 11 cases", "Eleven cases of ledgers, in a hurry. They balance, if you don't mind how."), stack("/obj/item/stack/sheet/mineral/gold", 5), stack("/obj/item/stack/spacecash/c500", 3)).put(22, 22, V.DESK).lights([20, 21, WEST]);
  S.put(27, 22, V.MANIFOLD).put(28, 22, V.MANIFOLD).put(30, 22, "/obj/machinery/portable_atmospherics/canister/toxins").put(30, 21, "/obj/machinery/portable_atmospherics/canister/toxins").put(30, 18, "/obj/structure/closet/crate/engineering", "/obj/item/tank/jetpack/oxygen", "/obj/item/storage/toolbox/mechanical").put(26, 18, named("/obj/structure/closet/crate/secure/weapon", "ship's magazine", "For raiders, and for the staff."), `${SHELL}/slug`, `${SHELL}/slug`, `${SHELL}/breacher`).put(28, 19, OIL).put(27, 20, OIL).lights([28, 18, SOUTH]);
  S.put(34, 14, V.FIN).put(34, 22, V.FIN).put(33, 20, V.HOOKWING).put(5, 20, V.HOOKWING);
  weather(S, dice, 0.1);
}

// ================= the observatory =================
export function observatory(S: Site, dice: Dice) {
  S.disc(12, 11, 10.6, V.PLATE).disc(12, 11, 10.6 - 2.4, V.GRATE);
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 24; x++) {
      const d = Math.hypot(x - 12, y - 13);
      if (d <= 6.4) S.turf(x, y, d > 5.35 ? V.W_BRASS : V.BOARDS, V.LIT);
    }
  }
  S.door(12, 7, V.BOARDS, door("Observatory", "/obj/machinery/door/airlock/glass"));
  S.windows([[10, 7], [14, 7], [6, 12], [6, 14], [18, 12], [18, 14], [11, 19], [13, 19]]);
  // The refractor, and the hole cut for it to look down through
  S.turf(12, 13, V.SKY, V.LIT);
  S.put(12, 14, V.TELESCOPE, V.BULK).put(11, 14, V.BULK).put(13, 14, V.BULK);
  S.put(8, 14, V.CHART_TABLE).put(8, 12, V.DESK_FILES, paper("wind tables, abstract", "The gas at our height goes round the world in nine hours. The town ought to go with it. It has not moved one yard in six years.<br><br>The Company says this is because of its patent anchor. An anchor has to be stuck in something. There is nothing down there to stick it in: this world is weather all the way to the middle.<br><br><i>I. Valcourt</i>")).put(9, 12, CHAIR(WEST)).put(16, 15, V.BAROMETER).put(16, 11, V.DESK, paper("Dr Valcourt's last sheet", "I have it. I had the question upside down.<br><br>You don't anchor a thing to <i>hold the anchor</i>. You do it to hold the ship. So: what is on the other end?<br><br>I put Vane into the tables as a weight on a string, and turned the handle. Take it away and Verdance freezes in forty years, Isenmark falls into the star, the other two wander off. Leave it in, and all four go round like the works of a clock, for ever, in the light of the Lantern, at just the distance somebody chose for each.<br><br>We're not tied to the anchor. We <i>are</i> the anchor: this whole world is. The spire is only the shackle. And it has started taking in chain.")).put(15, 11, CHAIR(EAST));
  S.put(9, 16, "/obj/structure/bookcase/random/reference").put(10, 17, "/obj/structure/bookcase/random/nonfiction").put(14, 17, BED, SHEET("/rd")).put(14, 9, crate("instruments", "Packed in straw by somebody who meant to come back for them.", "/obj/structure/closet/crate/science"), "/obj/item/analyzer", "/obj/item/twohanded/binoculars", "/obj/item/relic", "/obj/item/stack/ore/bluespace_crystal", "/obj/item/stack/ore/bluespace_crystal").put(10, 9, "/obj/item/twohanded/required/kirbyplants/dead").lights([9, 9, SOUTH], [15, 9, SOUTH], [12, 18, NORTH]);
  S.put(10, 12, find(10, "The Observatory Tables", "Take Vane out of the sums and the other four worlds come apart: one freezes, one burns, two are lost. The Builders set a giant swinging on purpose, as a weight, so that bread, rest, breath and sight would each keep its place about the light."));
  // The instruments outside
  S.put(3, 11, V.ANEMOMETER).put(21, 11, V.ANEMOMETER).put(12, 2, marker("the Observatory", "science")).put(6, 5, V.LAMP).put(18, 5, V.LAMP).put(5, 7, V.BOTTLES).put(19, 7, V.BOTTLES_SPENT).put(8, 3, V.BENCH).put(16, 3, V.BAROMETER).put(4, 15, V.GAUGE).put(20, 15, V.CABLE_DRUM).put(12, 21, V.LAMP_DEAD);
  S.put(17, 19, V.DRIFTER).put(6, 18, V.DRIFTER);
  weather(S, dice, 0.08);
}

// ================= the chapel =================
export function chapel(S: Site, dice: Dice) {
  S.disc(12, 8, 8.2, V.PLANKS);
  S.deck(8, 0, 9, 3, V.PLANKS);
  S.room(6, 6, 13, 10, V.W_CANVAS, V.BOARDS, V.LIT, 1);
  S.door(12, 6, V.BOARDS, shackDoor("chapel door"));
  S.windows([[9, 6], [15, 6], [6, 9], [6, 12], [18, 9], [18, 12]], "/obj/effect/spawner/structure/window");
  S.floor(12, 7, 1, 6, V.CARPET);
  S.put(12, 14, V.ALTAR);
  for (const y of [8, 9, 10, 11]) for (const [x, s] of [[8, "left"], [9, ""], [10, "right"], [14, "left"], [15, ""], [16, "right"]] as [number, string][]) S.put(x, y, o(`/obj/structure/chair/pew${s ? `/${s}` : ""}`, { dir: NORTH }));
  S.put(8, 13, "/obj/structure/bookcase/random/religion").put(16, 13, "/obj/structure/closet/cabinet", "/obj/item/clothing/suit/hooded/wintercoat").put(10, 14, WTABLE, "/obj/item/storage/fancy/candle_box", "/obj/item/lighter").put(14, 14, WTABLE, "/obj/item/reagent_containers/food/drinks/bottle/holywater", paper("Brother Amory's sermon", "You ask me what we are praying to. I'll tell you what I tell the children.<br><br>When you were small and it was dark, and you woke, you put your hand out for the edge of the bed. Not to climb out. Only to know it was there.<br><br>There is something under this town with its hand out. I don't think it's reaching for us in particular. But I have put mine down to it, off the end of the walk, and I am not afraid of the dark any more.<br><br><i>Collection on Sunday, for rope.</i>"));
  S.put(16, 8, "/obj/item/storage/book/bible").put(9, 10, "/obj/item/clothing/head/flatcap").put(14, 9, "/obj/item/toy/plush/carpplushie").lights([9, 14, NORTH], [15, 14, NORTH]).bulbs([7, 10, WEST], [17, 10, EAST]);
  S.put(12, 16, V.CHAPEL_BALLOON);
  // Outside: the bell, and the link they were given to cut up and wouldn't
  S.put(5, 4, V.BELL).put(6, 3, find(5, "The Bell That Rings Itself", "It sounds once every eleven days with nobody near the rope, and the whole town swings by the width of a hand. The clapper isn't moved by wind. It is the shock, coming up the chain, of a link going home."));
  S.put(19, 4, V.LINK).put(18, 3, "/obj/item/candle/infinite").put(18, 5, "/obj/item/candle/infinite").put(9, 2, V.LAMP).put(15, 2, V.LAMP).put(10, 0, V.BENCH).put(14, 0, V.BENCH).each([[10, 3], [14, 3]], V.BUNTING);
  S.put(4, 9, named(BONES, "remains of a chapel-keeper", "Lying at the very edge of the boards, on his front, with one arm over. The rail has been taken off its hooks here and put neatly to one side."), "/obj/item/clothing/head/beanie");
  S.put(21, 9, V.DRIFTER).put(2, 6, V.DRIFTER).put(11, 1, V.DRIFTER);
  weather(S, dice, 0.07);
}

// ================= the float =================
export function theFloat(S: Site, dice: Dice) {
  S.deck(0, 0, 15, 11, V.PLANKS, 2);
  S.room(4, 4, 8, 6, V.W_SHACK, V.BOARDS, V.DARK);
  S.door(7, 4, V.BOARDS, shackDoor("a door with no number"), V.DARK);
  S.put(5, 8, crate("machine parts", "It says MACHINE PARTS. It clinks."), "/obj/item/reagent_containers/food/drinks/bottle/absinthe", "/obj/item/reagent_containers/food/drinks/bottle/cognac", "/obj/item/reagent_containers/food/drinks/bottle/rum").put(6, 8, named("/obj/structure/closet/crate/secure/weapon", "more machine parts", "It says MORE MACHINE PARTS."), "/obj/item/gun/ballistic/doublebarrel", "/obj/item/storage/box/lethalshot", `${SHELL}/missile`).put(10, 8, BED, SHEET("/black")).put(10, 5, WTABLE, stack("/obj/item/stack/spacecash/c200", 4), paper("price list", "Rum, 40. Ship shells, ask. Fuel cut (company's), 60. Fuel cut (ours, same barrel), 45.<br><br>Lifts off-world for families: <b>nothing</b>. Say Dorrit sent you. We go on a dark night with the lamps out, and we don't write anybody down.<br><br><i>9 trips. 61 out. Then the chain found us, and that was that.</i>")).put(9, 5, STOOL).bulbs([8, 8, NORTH]).put(5, 5, RUBBISH[2]);
  S.put(2, 2, V.LAMP_DEAD).put(12, 2, V.BOTTLES).put(13, 5, V.CABLE_DRUM).put(2, 7, V.TROLLEY).put(10, 1, V.HOOKWING);
  weather(S, dice, 0.15);
}

// ================= the Catch =================
/** The nets, and what has come down into them. Whoever falls off the town lands here */
export function theCatch(S: Site, dice: Dice) {
  const cx = S.w / 2 - 0.5;
  const cy = S.h / 2 - 0.5;
  // The deep shows all round it
  for (let y = -3; y < S.h + 3; y++) for (let x = -3; x < S.w + 3; x++) if (isSky(S.g.getTurf(S.x0 + x, S.y0 + y)) && Math.hypot((x - cx) / (cx + 3), (y - cy) / (cy + 3)) < 1 + fbm(x + S.x0, y, 5, S.y0 + 3) * 0.2) S.turf(x, y, V.ABYSS);
  for (let y = 0; y < S.h; y++) for (let x = 0; x < S.w; x++) if (Math.hypot((x - cx) / (cx + 0.4), (y - cy) / (cy + 0.4)) + (fbm(x + S.x0, y + S.y0, 4, S.x0 + 5) - 0.5) * 0.5 < 0.98) S.turf(x, y, V.NET);
  // Bits of town that came down whole
  S.deck(5, 5, 5, 3, V.PLATE, 1).deck(21, 4, 6, 4, V.PLANKS, 1);
  S.turf(14, 6, V.PLATE);
  const land: Pt[] = [[12, 7], [15, 4], [17, 8], [11, 4], [19, 6], [14, 8]];
  for (const p of land) S.put(...p, V.NET_MARK);
  S.put(14, 6, V.SIGN("warn")).put(7, 7, named("/obj/structure/closet/crate/trashcart", "netman's barrow", "FINDER'S BOX. Hats on the left, teeth on the right."), "/obj/item/clothing/head/flatcap", "/obj/item/clothing/head/bowler", "/obj/item/clothing/head/fedora", "/obj/item/storage/wallet", "/obj/item/twohanded/binoculars").put(6, 6, V.LAMP).put(9, 6, V.BENCH);
  S.put(8, 5, paper("netman's tally", "<b>THIS MONTH.</b> Hats, 31. Spanners, 12. Dogs, 1 (returned). Persons, 9 (returned, billed).<br><br>Nets sit on the Company's chains, same as everything. Been down here twenty years, so I'll say it: the chains come up <i>under</i> the nets. They were here first. We only hung a town on them, like washing."));
  S.put(16, 6, find(5, "The Catch", "Twenty years of hats, spanners and people, all of them carefully put back. The nets are knotted onto chains that rise from the dark already in place, spaced to the yard for a town that hadn't been thought of yet."));
  S.put(24, 6, V.KIOSK[1]).put(22, 5, V.TROLLEY).put(25, 5, V.HAILSTONE).put(23, 7, crate("fallen freight", "Burst at one corner, and otherwise as sent."), stack("/obj/item/stack/sheet/mineral/titanium", 15), stack("/obj/item/stack/sheet/mineral/plasma", 10)).put(27, 8, BONES, "/obj/item/tank/internals/oxygen", "/obj/item/pickaxe").put(4, 9, TABLE).put(19, 10, "/obj/item/clothing/shoes/workboots").put(9, 9, "/obj/item/storage/toolbox/mechanical").put(13, 3, "/obj/item/clothing/head/hardhat").put(16, 10, "/obj/item/reagent_containers/food/drinks/britcup").put(3, 6, "/obj/item/toy/beach_ball");
  S.put(19, 3, V.HOOKWING).put(26, 8, V.HOOKWING);
  void dice;
}

// ================= the Main Anchor =================
export const DROP = 14;
/** The Round, the street that goes about the Drop, and the spire standing in the middle of it on its own black stone.
 *  `side` is the way the second walk out to it goes; the first is always from the south */
export function mainAnchor(g: PlanetGrid, cx: number, cy: number, side: 1 | -1, dice: Dice): Site {
  const r = DROP + 4;
  const S = new Site(g, cx - r, cy - r, r * 2 + 1, r * 2 + 1, "the Round");
  S.disc(r, r, r - 0.6, V.PLATE);
  for (let y = 0; y <= 2 * r; y++) for (let x = 0; x <= 2 * r; x++) if (Math.hypot(x - r, y - r) < DROP - 0.4) S.turf(x, y, V.ABYSS);
  S.disc(r, r, 4, V.BUILT);
  for (const [x, y] of [[0, -3], [3, 0], [-3, 0], [0, 3]] as Pt[]) S.turf(r + x, r + y, V.BUILT_STAR);
  // Two walks the Company put in, for its own use
  const walk = (x: number, y: number) => isSky(g.getTurf(S.x0 + x, S.y0 + y)) && S.turf(x, y, V.GRATE);
  for (let i = 4; i <= DROP; i++) {
    walk(r, r - i), walk(r + 1, r - i);
    walk(r + side * i, r);
  }
  // The chains: every way there isn't a walk, and one ring of the hull of the world to each
  for (let i = 4; i <= DROP; i++) {
    const put = (x: number, y: number, t: string) => isSky(g.getTurf(S.x0 + x, S.y0 + y)) && S.put(x, y, t);
    put(r, r + i, V.CHAIN_NS), put(r - side * i, r, V.CHAIN_EW);
  }
  for (let i = 3; i <= Math.ceil(DROP / Math.SQRT2); i++) for (const [sx, sy] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) if (isSky(g.getTurf(cx + sx * i, cy + sy * i))) S.put(r + sx * i, r + sy * i, sx === sy ? V.CHAIN_NE : V.CHAIN_NW);
  S.put(r, r - 1, V.SPIRE, V.BULK).put(r - 1, r - 1, V.BULK).put(r + 1, r - 1, V.BULK);
  S.put(r - 1, r - 3, find(20, "The Shackle", "Bread, rest, breath and sight are the four circles on every pillar in the Reach, and here at last is what keeps them round the fifth: weight. All of Vane is ballast, hung on this spire like a stone on a string to hold four worlds in step about the Lantern, and it has begun, one link at a time, to make ready."));
  S.put(r + 2, r - 3, paper("a note under a stone", "To whoever comes next.<br><br>It isn't a drop, once you're on the ladder. It's a stair. It was always a stair, only nobody had walked on it for a while.<br><br>We thought it was pulling the town down. It was laying a place for us. There's work here, and it's the good kind. Something big is getting ready to move, or to hold still while everything else does, and it is short of hands.<br><br>We've left the lamps lit. Mind the violet.<br><br><i>312 names, in 312 hands. The last three are the directors'.</i>")).put(r + 3, r - 2, "/obj/item/flashlight/lantern").put(r - 3, r - 1, "/obj/item/clothing/head/hardhat/orange").put(r + 3, r + 1, "/obj/item/stack/ore/bluespace_crystal").put(r - 2, r + 2, "/obj/item/stack/ore/bluespace_crystal").put(r + 2, r + 2, "/obj/item/pickaxe/silver");
  // What the Company would rather nobody looked at
  for (const [dx, v] of [[-6, 0], [-5, 1], [-4, 0], [-3, 0], [-2, 2], [3, 1], [4, 0], [5, 2], [6, 0]] as [number, number][]) S.put(r + dx, r - DROP - (Math.abs(dx) > 3 ? 0 : 0), V.HOARDING[v]);
  S.put(r - 1, r - DROP - 1, V.SIGN("keep")).put(r + 3, r - DROP - 1, OIL);
  // The street
  const on = (deg: number, d: number): Pt => [Math.round(r + Math.cos((deg * Math.PI) / 180) * d), Math.round(r + Math.sin((deg * Math.PI) / 180) * d)];
  for (const a of [22, 67, 112, 157, 202, 240, 300, 337]) S.put(...on(a, DROP + 0.6), dice.chance(0.8) ? V.LAMP : V.LAMP_DEAD);
  const wares = dice.shuffle([V.KIOSK[0], V.KIOSK[1], V.KIOSK[2], V.TROLLEY, V.TROLLEY_WASH, V.SIGN("town"), V.CABLE_DRUM, V.BOTTLES]);
  [35, 52, 80, 100, 128, 145, 215, 325].forEach((a, i) => S.put(...on(a, DROP + 1), wares[i]));
  for (const a of [40, 60, 75, 105, 120, 140, 165, 195, 225, 315, 345, 15]) S.put(...on(a, DROP + 1.6), dice.chance(0.5) ? V.BUNTING : V.BENCH);
  S.put(...on(88, DROP + 2), paper("the Highstay Intelligencer", "<b>TOWN STEADY FOR SIXTH YEAR.</b> Director credits patent.<br><br><b>LETTERS.</b> Sir, I dropped my hat in the Drop on Tuesday. On Friday it was on my gatepost, brushed. Who should I thank?<br><br><b>WEATHER.</b> Gold, with violet in the middle.<br><br><b>SITUATIONS VACANT.</b> <i>All of them, from Monday.</i>"));
  weather(S, dice, 0.1);
  return S;
}
