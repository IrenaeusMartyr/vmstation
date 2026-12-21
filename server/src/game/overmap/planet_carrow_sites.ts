// The six places of Carrow's city (a departure, docs/2026-12-21-frontier.md), dealt to six quarters every round. Each
// is drawn with its door on the right (planet_carrow_draw.ts), 35 tiles by 23. What the Builders wrote is on glass;
// what the Meridian Society's expedition made of it is on paper, and stops.
//
//   the Archive        stacks of glass tablets off a nave, a reading room, and a stack that is still minded
//   the Amphitheatre   six rings of steps round the star-engine, which is dead, or very nearly
//   the Foundry        sentinels on their racks, a casting floor, and a store behind three gates on two levers
//   the Cistern        a street's worth of sky, frozen in a basin, and a causeway over it
//   the Necropolis     aisles of niches, all of them empty but one
//   the Keepers' House where somebody lived: the beds are made
import { PlanetGrid } from "./planet_builder";
import { many, named, o } from "./drafting";
import type { MapAtom } from "../../engine/world";
import { paper } from "./planet_parts";
import * as P from "./planet_carrow_parts";
import { tablet } from "./planet_carrow_parts";
import { Site, SITE_W, SITE_H, floor, oldColumn, within, type Pt } from "./planet_carrow_draw";
import { TENDER, WARDEN } from "./planet_carrow_life";
import { pick, prob, rand, shuffle } from "../util";

/** A chest of theirs, and what is in it */
export const coffer = (...what: (string | MapAtom)[]): (string | MapAtom)[] => [named("/obj/structure/closet/crate/goldcrate", "bronze coffer", "A bronze chest with a lamp on the lid. It isn't locked. Nothing here was ever locked, only minded."), ...what];
const stack = (type: string, amount: number) => o(type, { amount });
const GOLD = "/obj/item/stack/sheet/mineral/gold";
const SILVER = "/obj/item/stack/sheet/mineral/silver";
const DIAMOND = "/obj/item/stack/sheet/mineral/diamond";
const TITANIUM = "/obj/item/stack/sheet/mineral/titanium";
const BLUESPACE = "/obj/item/stack/sheet/bluespace_crystal";
const BRONZE = "/obj/item/stack/tile/bronze/thirty";
const O2 = "/obj/item/tank/internals/oxygen";
const spread = <T,>(cs: number[], rs: number[], f: (c: number, r: number) => T) => cs.flatMap((c) => rs.map((r) => f(c, r)));
const grid = (cs: number[], rs: number[]): Pt[] => spread(cs, rs, (c, r) => [c, r] as Pt);

/** The forecourt every house has: paving out to the street, two lamps, and columns if there is room */
function forecourt(S: Site, from = 30) {
  S.fill(from, 6, SITE_W - 1, 16, P.SLAB, P.OUT, 0.3);
  S.strips("vein", [[from - 1, 11], [SITE_W - 1, 11]]);
  S.stand(from + 1, 8, P.LAMP_LIT, "lamp_out").stand(from + 1, 14, prob(60) ? P.LAMP_LIT : P.LAMP_OUT, "lamp_out");
  for (const r of [6, 16]) S.stand(from + 3, r, P.column(oldColumn()), "column_whole");
}
/** The bronze line that follows the walls of a room, a step in from them */
const border = (S: Site, c0: number, r0: number, c1: number, r1: number, kind: "inlay" | "vein" = "inlay") => S.strips(kind, [[c0, r0], [c1, r0], [c1, r1], [c0, r1], [c0, r0]]);

// ================= the Archive =================
export function archive(S: Site) {
  S.room(0, 0, 29, 22, P.DARK);
  S.wall(1, 8, 28, 8).wall(1, 14, 28, 14).wall(14, 1, 14, 7).wall(14, 15, 14, 21);
  S.fill(1, 9, 28, 13, P.DARK);
  forecourt(S);
  S.door(29, 11).door(7, 8).door(21, 8).door(21, 14);
  // The nave: a green line down it from the door, and a lectern at every other column
  S.strips("vein", [[28, 11], [5, 11]], [[7, 11], [7, 8]], [[21, 14], [21, 8]], [[7, 11], [7, 14]]);
  S.strips("inlay", [[1, 9], [28, 9]], [[1, 13], [28, 13]]);
  S.each([[25, 9], [17, 9], [12, 9], [25, 13], [17, 13], [12, 13]], P.LECTERN);
  S.each([[27, 9], [27, 13], [14, 9], [14, 13], [1, 9], [1, 13]], P.BOWL);
  // The index, at the head of the nave
  S.fill(1, 10, 5, 12, P.PLATE);
  border(S, 1, 10, 4, 12);
  S.add(3, 11, o(P.LECTERN, { name: "the Index", desc: "One sheet of glass the size of a door, laid flat. The names of everything in the building are on it, and when you lean over it, some of them get brighter.", inscription: "The last entry, in the same hand as all the others: THIS TABLET. SHELVED BY THE READER." }));
  // Two public stacks
  for (const [c0, how] of [[2, "full"], [16, "half"]] as const) {
    S.fill(c0 - 1, 1, c0 + 11, 7, P.BOARD);
    for (const [c, r] of grid([0, 1, 3, 4, 6, 7, 9, 10].map((c) => c + c0), [3, 6])) if (!(r === 6 && Math.abs(c - (c0 === 2 ? 7 : 21)) < 1)) S.add(c, r, P.TABLET_CASE(prob(70) ? how : pick(["full", "half", "bare"] as const)));
    S.litter(c0, 1, c0 + 10, 7, 5, () => P.SHARDS);
  }
  // The reading room
  S.fill(15, 15, 28, 21, P.BOARD);
  border(S, 16, 16, 27, 20);
  S.each([[19, 18], [25, 18]], P.GIANT_TABLE).each([[17, 18], [22, 18], [27, 18]], P.GIANT_CHAIR);
  S.each([[15, 15], [28, 15], [15, 21], [28, 21]], P.BOWL);
  S.add(23, 20, "/obj/structure/table/survival_pod", paper("reading room notes, I. Aldane", "<b>Day 41.</b> Wren reads it the way you'd read a paper over breakfast. I get perhaps one word in five.<br><br>It is not a library. It's a <b>log</b>. Three thousand years of a ship's log, kept by people who weren't on a ship. Every tablet is one day: who trimmed the lamp, how high it burned, what they had for supper. <i>Bread from the green world. Slept well, by the grace of the white.</i><br><br>All four of the other worlds are in it, on every page, like the names of family. They were not colonies. They were the <b>kitchen</b>, the <b>bedroom</b>, the <b>lungs</b> and the <b>window</b>, and all of it, five worlds of it, was one house, and the house was for keeping a light on."), "/obj/item/pen");
  S.add(17, 20, tablet("tablet: a keeper's day", "<i>From the reading room table. The translation is Dr Wren's.</i><br><br>So a keeper's day goes, and so the stones are trodden in the Court:<br><br>first <b>bread</b>, because nobody tends a fire hungry;<br>then <b>rest</b>, because nobody tends it tired;<br>then <b>breath</b>, slowly, on the glass, to see that it is clean;<br>and last <b>sight</b>: look at the light, and let it look at you.<br><br>Then the house is open to you, and what is in it is yours."));
  // The stack that is minded: the reckoning, and what went with it
  S.fill(1, 15, 13, 21, P.WARD_FLOOR, P.WARD).door(7, 14, null, P.DARK);
  S.each([[2, 17], [3, 17], [11, 17], [12, 17], [2, 20], [3, 20], [11, 20], [12, 20]], () => P.TABLET_CASE("full"));
  S.add(7, 18, WARDEN).each([[5, 21], [9, 21], [1, 15], [13, 15]], P.BOWL);
  S.add(7, 21, ...coffer(stack(DIAMOND, 4), stack(BLUESPACE, 3), "/obj/item/disk/tech_disk", tablet("tablet: the reckoning", "<i>From the minded stack. Pencilled on the back in a shaking hand.</i><br><br>On the first day the star was going out, and we were eleven thousand.<br><br>We made an engine to turn it over, as one turns over a log on a fire. We made a lamp to keep its fire in while the work was done. It takes a long time to mend a star. We made bread, and rest, and breath, and sight, so that somebody might always be awake.<br><br>The star is mended. The engine is spent. It was a good fire. There is one thing left to do with a lamp when the morning comes, and we have talked about it, and <b>none of us wants to</b>.")));
  S.add(4, 15, P.SHARDS).add(10, 16, P.SHARDS);
  // One of the expedition's sample cases, half filled, in the nave
  S.add(23, 12, P.SAMPLES_OPEN).add(22, 13, P.STAKE);
  S.add(10, 11, TENDER);
  if (prob(60)) S.breach(28, 1, 3);
  else S.breach(1, 1, 3);
}

// ================= the Amphitheatre =================
export const THEATRE: Pt = [13, 11];
export function amphitheatre(S: Site) {
  const [cx, cy] = S.xy(...THEATRE);
  // Its floor is one picture, 25 tiles across: it is never turned over, only set down
  for (let y = cy - 11; y <= cy + 11; y++) {
    for (let x = cx - 13; x <= cx + 13; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > 12.95) continue;
      S.g.clearObjs(x, y);
      S.g.setArea(x, y, P.OUT);
      const [i, j] = [x - cx + 12, cy - y + 12];
      if (i >= 0 && i < 25 && j >= 0 && j < 25) S.g.setTurf(x, y, P.TIER, { iconState: `tier_${i}_${j}` });
    }
  }
  S.fill(26, 9, SITE_W - 1, 13, P.SLAB, P.OUT, 0.35);
  S.strips("vein", [[26, 11], [SITE_W - 1, 11]]);
  for (const [c, r] of [[28, 8], [28, 14], [32, 8], [32, 14]] as Pt[]) S.stand(c, r, r === 8 ? P.LAMP_LIT : P.LAMP_OUT, "lamp_out");
  for (let r = 0; r < SITE_H; r++) for (const c of [30, 33]) if ((r < 7 || r > 15) && r % 3 === 1) S.fill(c, r, c, r, P.SLAB, P.OUT).stand(c, r, P.column(oldColumn()), "column_whole");
  // The engine, over the middle
  P.STAR_ENGINE.forEach((t, k) => S.g.add(cx, cy - 1 + k, t));
  for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy; y++) S.g.add(x, y, P.FOOT, { name: "the engine's footing", desc: "A cone of white stone, crazed all over with fine black lines." });
  S.g.add(cx, cy - 1, P.cast("engine").type, P.cast("engine").vars);
  // Columns on the top step, between the stairs, and what has fallen down the seats
  for (let k = 0; k < 12; k++) {
    if (k % 3 === 0) continue;
    const a = (k * Math.PI) / 6;
    const [x, y] = [Math.round(cx + Math.cos(a) * 11.4), Math.round(cy + Math.sin(a) * 10.8)];
    put1(S.g, x, y, P.column(oldColumn()), "column_whole");
  }
  const seat = (a: number, d: number): Pt => [Math.round(cx + Math.cos(a) * d), Math.round(cy + Math.sin(a) * d)];
  const drop = (a: number, d: number, ...obs: (string | MapAtom)[]) => {
    const [x, y] = seat(a, d);
    if (!S.g.objsAt(x, y).length) for (const ob of obs) typeof ob === "string" ? S.g.add(x, y, ob) : S.g.add(x, y, ob.type, ob.vars);
  };
  drop(0.8, 8, P.DRUM(0));
  drop(3.8, 9, P.DRUM(1));
  for (let k = 0; k < 14; k++) drop(Math.random() * 6.28, rand(6, 10), P.RUBBLE(rand(2, 4)));
  // Where the audience was: a lamp to a seat. And the one who came to look, four months ago
  for (const a of [0.4, 1.1, 2.1, 2.7, 3.5, 4.2, 5.2, 5.9]) drop(a, 7, prob(40) ? P.BOWL : P.BOWL_OUT);
  drop(5.6, 5, P.TRIPOD);
  drop(5.35, 5, paper("engine notes, M. Sollis", "<b>Day 52.</b> Engineer's opinion, for what it's worth: it is not a weapon and not a drive. It's a <b>poker</b>.<br><br>The rings hold something very small and very heavy. You'd aim it at the star and stir. The scorching all points outward from the cage, so it burst after the job, not during; the seats are clean behind every place somebody was sitting. Three rings of clean seats, Odile. <b>They came to watch it go, and they stayed in their seats.</b><br><br>The cinder is still hot. I make it four hundred degrees, and it hasn't cooled a hair in six weeks. There'd be fuel in that for anyone with a long spoon."));
  drop(5.85, 4, P.SAMPLES);
  drop(2.4, 4, "/obj/item/stack/ore/uranium", "/obj/item/stack/ore/uranium", "/obj/item/stack/ore/plasma", "/obj/item/stack/ore/plasma", "/obj/item/stack/ore/plasma");
  drop(4.0, 5, stack("/obj/item/stack/sheet/mineral/plasma", 15));
  S.add(20, 11, TENDER);
}
function put1(g: PlanetGrid, x: number, y: number, ob: MapAtom, shadow: string) {
  if (g.objsAt(x, y).length) return;
  const c = P.cast(shadow);
  g.add(x, y, c.type, c.vars);
  g.add(x, y, ob.type, ob.vars);
}

// ================= the Foundry =================
export function foundry(S: Site) {
  S.room(0, 0, 29, 22, P.DARK);
  forecourt(S);
  S.door(29, 11);
  S.fill(1, 1, 28, 6, P.BOARD).fill(9, 8, 21, 14, P.PLATE).fill(12, 9, 18, 13, P.GRATE);
  border(S, 10, 8, 20, 14);
  S.strips("inlay", [[20, 11], [24, 11], [24, 5], [2, 5]], [[10, 11], [6, 11], [6, 5]], [[15, 8], [15, 5]]);
  S.strips("vein", [[28, 11], [26, 11]]);
  // The racks, along the north wall, a stage further on in each
  [2, 5, 8, 11, 14, 17, 20, 23, 26].forEach((c, i) => S.add(c, 3, P.rack(([0, 1, 1, 2, 2, 3, 3, 4, 0] as const)[i])));
  S.each([[3, 6], [12, 6], [21, 6]], P.BOWL);
  S.add(26, 6, P.HEADS).add(18, 6, P.ARMS).add(9, 6, P.CORES);
  // The casting floor
  S.each([[11, 11], [19, 11]], P.LADLE);
  S.each([[13, 14], [15, 14], [17, 14]], P.MOULD).each([[13, 8], [17, 8]], P.MOULD_FULL);
  // West: patterns, benches, and the last one's work left out
  S.fill(1, 8, 7, 14, P.BOARD);
  S.each([[1, 8], [1, 14]], P.BOWL).each([[3, 9], [5, 9]], P.ARMS).add(3, 13, P.HEADS).add(5, 13, P.MOULD_FULL).add(2, 11, P.GIANT_TABLE);
  S.add(4, 11, P.BENCH, tablet("tablet: a pattern", "<i>A drawing, not writing: a sentinel, taken apart, every piece numbered. Down the margin runs a list in the short script. Dr Wren's translation is on the back.</i><br><br>The eyes to be <b>green</b>.<br>It is to be patient.<br>It is to clean what it stands beside.<br>It is to know a guest from a thief, and it is to know that by <b>where he puts his feet</b>, since that is all it will ever see of him.<br>It is not to be told that we are not coming back.<br><br><i>The last line is in another hand.</i> It asked. I told it."));
  // The store: one passage, three gates, two levers and the same two again where they are needed
  const A = "carrow_weight_a";
  const B = "carrow_weight_b";
  S.wall(1, 16, 21, 22).fill(1, 17, 8, 21, P.BOARD).fill(9, 19, 21, 19, P.DARK).fill(13, 18, 15, 20, P.DARK);
  S.add(20, 19, P.gate(A)).add(17, 19, P.gate(B)).add(10, 19, P.gate(A, true));
  const same = "The chain of this one runs under the floor both ways: towards you, and away.";
  S.add(23, 17, P.lever(A, `A bronze lever in a stone post. The sign on it is one weight hung between two gates, one up and one down. ${same}`));
  S.add(23, 21, P.lever(B, "A bronze lever in a stone post. The sign on it is one weight and one gate."));
  S.add(14, 18, P.lever(A, `A bronze lever in a stone post. One weight, two gates. ${same}`)).add(8, 17, P.lever(A, "A bronze lever in a stone post, for whoever is on the wrong side of it."));
  S.add(26, 19, P.LECTERN).each([[27, 16], [27, 21]], P.BOWL);
  S.add(25, 17, paper("note taped to the floor", "H. here. Two levers, three gates, I've had it open.<br><br>One of them works <b>two</b> gates at once, one up when the other's down. So you go in, and it's shut in front of you, and you feel a fool, and then you look round and there's <b>another lever</b>.<br><br>Put it back how you found it. They like that."));
  border(S, 2, 18, 7, 20, "vein");
  S.add(2, 17, P.CORES).add(4, 17, P.rack(4)).add(1, 21, ...coffer(P.LAMP_CELL, P.LAMP_CELL, BRONZE, BRONZE)).add(4, 21, ...coffer(stack(TITANIUM, 30), stack(GOLD, 15), P.ADZE)).add(7, 21, ...coffer(stack(SILVER, 20), stack("/obj/item/stack/sheet/plasteel", 20), P.WICK_IRON));
  S.each([[1, 19], [8, 20]], P.BOWL);
  S.add(25, 13, P.SAMPLES).add(22, 9, TENDER).add(8, 13, TENDER);
  S.litter(1, 7, 28, 15, 5, () => P.RUBBLE(rand(3, 4)));
  if (prob(50)) S.breach(28, 21, 2);
  S.breach(29, 3, 2);
}

// ================= the Cistern =================
export function cistern(S: Site) {
  S.room(0, 0, 29, 22, P.SLAB);
  forecourt(S);
  S.door(29, 11, null, P.SLAB);
  // The basin, its corners cut, with a causeway to the pump house in the middle of it
  for (let r = 3; r <= 19; r++) for (let c = 3; c <= 26; c++) if (Math.min(c - 3, 26 - c) + Math.min(r - 3, 19 - r) >= 3) S.fill(c, r, c, r, P.FROZEN);
  S.fill(17, 10, 26, 12, P.PLATE).fill(11, 8, 17, 14, P.PLATE);
  border(S, 11, 8, 17, 14);
  S.strips("vein", [[28, 11], [16, 11]]);
  border(S, 1, 1, 28, 21);
  // Columns standing in it, frozen in to the knee
  S.each(grid([6, 10, 18, 22], [5, 17]), () => P.column(pick(["whole", "whole", "tall", "mid"] as const)));
  S.each([[5, 11], [8, 8], [8, 14]], () => P.column(oldColumn()));
  // The pump, and what it said when it stopped
  S.add(14, 11, o(P.LADLE, { name: "the lung", desc: "A bronze vessel slung between two posts. It took the city's air in and gave it out again. A rime of blue ice has set in the bottom of it.", inscription: "Round the lip: BREATHE OUT." }));
  S.each([[11, 8], [17, 8], [11, 14], [17, 14]], P.BOWL).each([[24, 9], [24, 13]], P.LAMP_LIT);
  S.add(12, 11, ...coffer(stack(SILVER, 15), stack(DIAMOND, 2), P.HAND_LAMP));
  S.add(16, 9, tablet("tablet: the last breath", "<i>Hung on the lung by a bronze chain. Translation on the back.</i><br><br>We have let the air down. It will keep.<br><br>We thought of sending it off into the dark, and could not. It has been in every one of us. It has carried every word that was said here.<br><br>If you are cold, and it is late, and you have nothing left: there is a breath of ours in this for each of you. You need only warm it."));
  // The one who came for it
  S.add(20, 14, "/obj/effect/decal/remains/human", "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/tank/internals/oxygen/empty", "/obj/item/pickaxe", paper("T. Renn, last page", "Four hundred tonnes of air. I worked it out. Four hundred tonnes, and it's a <b>solid</b>.<br><br>The heater ran down at noon. I have a bucket of it between my knees and my hands round the bucket. It doesn't need to be warm. Only warmer.<br><br>One of the little brass ones has come and sat by me. It's put its lamp up against the bucket.<br><br>It's smoking. It <b>is</b>. It's actually"));
  S.add(19, 13, named(TENDER, "Renn's tender", "This one sits a little apart from its work. It has a dent in its pot the shape of a gloved hand. Its lamp is turned up as high as it will go."));
  S.add(2, 2, O2, O2, P.SAMPLES_OPEN).add(27, 20, P.STAKE_TORN);
  S.each([[1, 21], [28, 1], [28, 21]], P.BOWL);
  S.litter(1, 1, 2, 21, 2, () => P.BENCH);
  S.litter(5, 5, 25, 17, 15, () => P.SPIRE(rand(0, 2)));
  if (prob(70)) S.breach(pick([4, 12, 21]), pick([0, 22]), 2);
}

// ================= the Necropolis =================
export function necropolis(S: Site) {
  S.room(0, 0, 29, 22, P.DARK);
  forecourt(S);
  S.door(29, 11);
  S.fill(7, 10, 28, 12, P.BOARD);
  S.strips("vein", [[28, 11], [6, 11]]);
  // Aisle on aisle of niches, with a cross way through the middle and one at each end
  const cols = [9, 10, 11, 12, 13, 14, 18, 19, 20, 21, 22, 23, 24, 25];
  const rows = [3, 6, 9, 15, 18, 21];
  const kit = pick([[25, 3], [9, 21], [25, 21]] as Pt[]);
  for (const [c, r] of grid(cols, rows)) S.add(c, r, c === kit[0] && r === kit[1] ? P.NICHES_KIT : prob(4) ? P.NICHES_LIT : P.NICHES);
  S.each(grid([16, 27, 7], [2, 5, 8, 14, 17, 20]).filter(() => prob(55)), P.BOWL);
  S.each([[16, 11], [27, 13]], P.BENCH);
  S.strips("inlay", [[16, 1], [16, 21]], [[7, 1], [7, 21]], [[27, 1], [27, 21]]);
  // The head of it: the roll of names, on the wardens' ground
  S.fill(1, 1, 5, 21, P.WARD_FLOOR, P.WARD).wall(6, 1, 6, 8).wall(6, 14, 6, 21);
  S.each([[2, 3], [4, 3], [2, 19], [4, 19]], () => P.column("whole"));
  S.add(3, 11, o(P.LECTERN, { name: "the Roll", desc: "Names, in short strokes, from the floor to as high as you can read and then on. Each has a small round hole drilled beside it, and a spark of green glass set in the hole.", inscription: "ELEVEN THOUSAND ONE HUNDRED AND TWELVE. OUT: NONE. IN: ALL BUT ONE." }));
  S.add(4, 14, WARDEN).each([[1, 8], [1, 14], [5, 1], [5, 21]], P.BOWL);
  S.add(2, 6, ...coffer(stack(GOLD, 25), stack(DIAMOND, 3), P.HAND_LAMP)).add(2, 16, ...coffer(stack(BLUESPACE, 4), P.WATCHER_EYE, stack(SILVER, 15)));
  // What the expedition made of it
  S.add(17, 13, "/obj/structure/table/survival_pod", paper("necropolis survey, I. Aldane", "<b>Day 60.</b> Counted the niches. There are galleries under this one, and galleries under those. <b>11,112.</b><br><br>Eleven thousand one hundred and twelve niches with a name and a lamp in each, and not one grain of ash. Not robbed: there's no wear on the sills. They were cut, and named, and swept, and <b>never used</b>. You don't build a graveyard for everybody you know and then not die.<br><br>Odile has started counting the sparks in the Lamp. She says somebody has to.<br><br><b>Day 61.</b> She makes it 11,111.")).add(18, 13, P.TRIPOD);
  S.add(15, 7, P.STAKE).add(24, 13, TENDER);
  S.add(...kit, paper("O. Wren, to whoever comes", "<b>Day 119.</b> Everybody who is going to be buried is buried. Brandt and Coste are in the berths. There is air for one person for nine days, and I find I don't want it.<br><br>I've been wrong about this place. I kept asking what became of them, as if something had. They lit a lamp to mend a star by. When the star was mended there was nobody to need the lamp, and it would have gone out, and they couldn't have that. A fire wants feeding. So they each took their name down off the wall, and tidied their room, and <b>went in</b>.<br><br>One of them didn't. I think there had to be one to shut the door. I wonder where it went. Somewhere cold, I should think, to wait.<br><br>I have left my helmet here because it seems to be what one does. The Lamp is quite warm close to. There is a place in it. I counted.<br><br><i>Under this, small and neat and in no hurry at all:</i> <b>11,112.</b>"));
  if (prob(60)) S.breach(pick([12, 21]), 0, 2);
  S.breach(29, 21, 2);
}

// ================= the Keepers' House =================
export function house(S: Site) {
  S.room(0, 0, 29, 22, P.BOARD);
  forecourt(S);
  S.door(29, 11);
  S.wall(1, 7, 28, 7).wall(1, 15, 28, 15).wall(9, 1, 9, 6).wall(19, 1, 19, 6).wall(15, 16, 15, 21).wall(9, 8, 9, 14).wall(20, 8, 20, 14);
  for (const [c, r] of [[5, 7], [14, 7], [24, 7], [12, 15], [18, 15], [9, 11], [20, 11]] as Pt[]) S.door(c, r, P.DOOR, P.BOARD);
  // Three bedrooms: the beds are made
  for (const [c0, c1] of [[1, 8], [10, 18], [20, 28]]) {
    border(S, c0, 1, c1, 6);
    S.add(c0 + 2, 3, P.GIANT_BED).add(c1 - 2, 3, P.GIANT_BED).each([[c0, 1], [c1, 1]], P.BOWL);
    S.add(c0 + 2, 5, P.BENCH);
  }
  S.add(26, 5, tablet("tablet: by a bed", "<i>It was on the pillow. Translation on the back, in pencil, much rubbed out.</i><br><br>Dear small one,<br><br>It does not hurt. It is like coming in from the cold. Bring nothing. Your grandmother is already there, and she says it is <b>full of talk</b>.<br><br>I have left the door on the latch."));
  // A court open to the sky, with a garden in it that wanted water
  S.fill(10, 8, 19, 14, P.SLAB, P.OUT, 0.25);
  for (let r = 10; r <= 12; r++) for (let c = 13; c <= 16; c++) S.g.setTurf(...S.xy(c, r), P.MARE);
  border(S, 12, 9, 17, 13);
  for (const [c, r] of [[13, 10], [16, 12], [15, 10]] as Pt[]) S.add(c, r, named("/obj/structure/flora/ausbushes/stalkybush", "dead plant", "A plant from the green world, dead, dry, and still standing, because nothing has ever come along to knock it over."));
  S.add(14, 12, named("/obj/structure/flora/rock", "garden stone", "A pebble the size of a pony, chosen by somebody with a good eye."));
  for (const c of [10, 19]) for (const r of [8, 14]) S.stand(c, r, P.LAMP_LIT, "lamp_out");
  // Vestibule and pantry
  S.fill(21, 8, 28, 14, P.DARK).fill(1, 8, 8, 14, P.DARK);
  S.strips("vein", [[28, 11], [21, 11]]);
  S.each([[22, 8], [27, 8], [22, 14], [27, 14]], P.BOWL).each([[24, 14], [26, 14]], P.BENCH);
  S.add(26, 8, o(P.LECTERN, { name: "a row of pegs", desc: "A stone rail at the height of your head, with nine bronze pegs in it. A long green coat still hangs on the last one. The other eight are empty, and shine where the coats rubbed.", iconState: "bench" }));
  S.add(2, 9, ...coffer(...many("/obj/item/reagent_containers/food/snacks/grown/wheat", 4), stack(GOLD, 6))).add(2, 13, ...coffer(stack(SILVER, 12), "/obj/item/reagent_containers/food/condiment/milk", P.HAND_LAMP)).add(6, 13, P.GIANT_TABLE).add(5, 9, P.LADLE).add(8, 8, P.BOWL);
  // The long table, laid
  border(S, 1, 16, 14, 21, "vein");
  S.each([[3, 19], [7, 19], [11, 19]], P.GIANT_TABLE).each([[3, 17], [7, 17], [11, 17]], P.GIANT_CHAIR).each([[1, 16], [14, 16], [1, 21], [14, 21]], P.BOWL);
  S.add(9, 21, paper("supper, H. Brandt", "Two bowls to a table. Three tables. Clean, and set out. Aldane says that's ritual. Aldane never had a mother.<br><br>Somebody washed up. They knew they weren't coming back and they <b>washed up</b>."));
  // The loom, and the only untidy thing in the city
  S.fill(16, 16, 28, 21, P.DARK);
  border(S, 17, 17, 27, 20);
  S.add(21, 19, P.LOOM).add(25, 19, P.LOOM).add(22, 20, named("/obj/item/crowbar/carrow", "bronze shuttle", "It is lying on the floor where it was dropped. It is the length of your arm, and it fits a doorframe nicely.")).add(18, 17, P.BENCH).each([[16, 16], [28, 16], [28, 21], [16, 21]], P.BOWL);
  S.add(17, 20, ...coffer(stack("/obj/item/stack/sheet/cloth", 20), stack(DIAMOND, 1), P.WATCHER_EYE));
  S.add(15, 13, TENDER).add(26, 12, TENDER);
  if (prob(65)) S.breach(1, pick([1, 21]), 2);
}

/** The keepers' own store, north of the Court: the gate on it opens to the four stones (planet_carrow_parts.ts) */
export function keepersStore(g: PlanetGrid, x0: number, y0: number, doorRight: boolean) {
  // Nine by nine, the gate in the middle of the side that faces the Gate's court
  const at = (c: number, r: number): Pt => [doorRight ? x0 + c : x0 + 8 - c, y0 + 8 - r];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const [x, y] = at(c, r);
      g.clearObjs(x, y);
      const wall = r === 0 || r === 8 || c === 0 || c === 8;
      const door = c === 8 && r === 4;
      g.setArea(x, y, P.INSIDE);
      if (wall && !door) g.setTurf(x, y, P.WALL);
      else floor(g, x, y, door ? P.PLATE : r === 4 || c === 4 ? P.DARK : P.PLATE);
    }
  }
  const add = (c: number, r: number, ...obs: (string | MapAtom)[]) => obs.forEach((ob) => (typeof ob === "string" ? g.add(...at(c, r), ob) : g.add(...at(c, r), ob.type, ob.vars)));
  add(8, 4, P.gate(P.KEEPERS));
  for (const [c, r] of [[1, 1], [7, 1], [1, 7], [7, 7]]) add(c, r, P.BOWL);
  add(3, 1, ...coffer(stack(GOLD, 40), stack(DIAMOND, 6)));
  add(5, 1, ...coffer(stack(BLUESPACE, 8), P.LAMP_CELL, P.LAMP_CELL));
  add(3, 7, ...coffer(P.ADZE, P.WICK_IRON, stack(TITANIUM, 25)));
  add(5, 7, ...coffer(P.HAND_LAMP, P.HAND_LAMP, P.WATCHER_EYE, stack(SILVER, 30)));
  add(1, 4, P.LECTERN, tablet("tablet: to a guest", "<i>There is no translation gummed to this one. You find that you can read it.</i><br><br>You trod the stones, so you are a guest, and we keep a good house.<br><br>Take what is here. We made it for use. Take the tablets, if they please you, and the lamps, and tell the brass ones they have done well, for we never did and it troubles us.<br><br>Leave the Lamp.<br><br>There are nine worlds and the night is very long. <b>Somebody has to be in.</b>"));
  add(4, 4, P.CORES);
}

/** The six, in the order they were dealt */
export const PLACES: [string, (S: Site) => void][] = [["archive", archive], ["amphitheatre", amphitheatre], ["foundry", foundry], ["cistern", cistern], ["necropolis", necropolis], ["house", house]];
export const dealPlaces = () => shuffle([...PLACES]);
export { within };
