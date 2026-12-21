// What is out among Merrow's islands (a departure, docs/2026-12-21-frontier.md). The four corners of the sea take the
// four large sites in a different order every round: the light, on its rock; the tide cave, in a reef of its own; the
// fall, where a whale came down; and the kelp farm. Beside each are two of eight smaller things: a mangrove hermit's
// platform, a claims camp, the clam beds, a drowned ring of listeners, a lifeboat's landing, a rookery, a wrecked
// skiff, and a midden older than the village.
import type { Legend } from "./planet_builder";
import { named, o, paper } from "./planet_parts";
import { Draft, at, many } from "./drafting";
import { DISCOVERY, SURVEY_MARKER } from "../frontier/parts";
import { BIG, BOARDS, BUOY, BWALL, CAVE, CAVEFLOOR, COLUMN, CORAL, DEAD_CORAL, DEEP, DRIFTWOOD, DUNE, FLOATS, H, HOUSE, INDOORS, INLAY, KELPRACK, LAGOON, LAMP, LAMP_DEAD, LIFEBOAT, LISTENER, MANGROVE, MUD, NETPOLE, NOTICE, PALM, PEW, PILE, POT, REEF, RIB, RUIN, SAND, SEAGRASS, SEASHELLS, SHALLOW, SHELLS, SKULL, SLAB, STARFISH, SUITCASE, TIMBER, VEIN, VERTEBRA, WETSLAB, WRACK, isReef, isWater, oreFor, thing, type Pt, type Sea } from "./planet_merrow_parts";
import { CLAM, FISH, GREAT_LAMP, HERON, HORN, JELLY, KELP, KELP_ITEM, LAMPCRAB, LAMPMAW, OYSTER, PEARL, REEFBACK, SKIFF } from "./planet_merrow_life";
import { pick, prob, rand, shuffle } from "../util";

const FOOD = "/obj/item/reagent_containers/food";
const TABLE = "/obj/structure/table/wood";
const CRATE = "/obj/structure/closet/crate/wooden";
const DEAD = "/obj/effect/decal/remains/human";
const SKIFF_WRECK = thing("skiff_wrecked", "wrecked skiff", "Holed on something, dragged up here, and never mended.", "skiff_wrecked", { icon: BIG, density: true, pixelX: -16, pixelY: -16 });

/** One corner of the sea: where its large site goes, its two small ones, and where the way in from the middle starts */
interface Quarter {
  big: Pt;
  small: [Pt, Pt];
  from: Pt;
  /** Which side of it is toward the middle of the map: 1 east, -1 west */
  side: 1 | -1;
}
const QUARTERS: Quarter[] = [
  { big: [24, 120], small: [[14, 99], [38, 98]], from: [30, 92], side: 1 },
  { big: [115, 120], small: [[100, 99], [126, 100]], from: [76, 93], side: -1 },
  { big: [21, 21], small: [[13, 44], [32, 47]], from: [42, 30], side: 1 },
  { big: [118, 21], small: [[104, 44], [127, 46]], from: [97, 30], side: -1 },
];

type Site = (sea: Sea, cx: number, cy: number, side: 1 | -1) => void;
const BIGS: { raise: (sea: Sea, cx: number, cy: number, side: 1 | -1) => void; draw: Site }[] = [
  { raise: (s, x, y) => s.island(x, y, 13, 11, 1, 101), draw: light },
  { raise: (s, x, y, d) => (s.island(x, y, 16, 13, 1.75, 102, 0.5), s.island(x + d * 14, y - 4, 7, 6, 0.8, 103)), draw: tideCave },
  { raise: (s, x, y) => s.island(x, y, 17, 10, 0.72, 104, 0.9), draw: whaleFall },
  { raise: (s, x, y) => (s.level(x - 13, y - 9, x + 13, y + 9, H.lagoon + 0.02, H.flat - 0.02), s.island(x, y - 11, 7, 4, 0.8, 105)), draw: kelpFarm },
];
const SMALLS: { raise: (sea: Sea, cx: number, cy: number) => void; draw: Site }[] = [
  { raise: (s, x, y) => s.island(x, y, 8, 6, 0.56, 111), draw: hermit },
  { raise: (s, x, y) => s.island(x, y, 7, 6, 0.95, 112), draw: camp },
  { raise: (s, x, y) => s.island(x, y, 7, 6, 0.5, 113), draw: clamBed },
  { raise: (s, x, y) => s.island(x, y, 7, 6, 0.52, 114), draw: drownedRing },
  { raise: (s, x, y) => s.island(x, y, 7, 6, 0.9, 115), draw: lifeboatLanding },
  { raise: (s, x, y) => s.island(x, y, 7, 6, 1.05, 116), draw: rookery },
  { raise: (s, x, y) => s.island(x, y, 6, 5, 0.72, 117), draw: castaway },
  { raise: (s, x, y) => s.island(x, y, 7, 5, 0.74, 118), draw: midden },
];

/** The islands they stand on, and the bars that join them up, before the sea is poured. Gives back what draws them */
export function raiseSites(sea: Sea): () => void {
  const big = shuffle([...BIGS]);
  const small = shuffle([...SMALLS]);
  const draw: (() => void)[] = [];
  QUARTERS.forEach((Q, i) => {
    const [bx, by] = [Q.big[0] + rand(-1, 1), Q.big[1] + rand(-1, 1)];
    big[i].raise(sea, bx, by, Q.side);
    draw.push(() => big[i].draw(sea, bx, by, Q.side));
    Q.small.forEach(([sx, sy], k) => {
      const S = small[i * 2 + k];
      const [x, y] = [sx + rand(-2, 2), sy + rand(-1, 1)];
      S.raise(sea, x, y);
      sea.bar([Q.from, [x, y]], 1.2, 5, 130 + i * 4 + k);
      draw.push(() => S.draw(sea, x, y, Q.side));
    });
    sea.bar([Q.from, [bx + Q.side * 14, by - 4]], 1.4, 5, 150 + i);
    if (big[i].draw !== tideCave) sea.bar([[bx + Q.side * 14, by - 4], [bx + Q.side * 5, by - 5]], 1.3, 1, 160 + i);
  });
  return () => draw.forEach((f) => f());
}

const on = (turf: string, area: string, ...objs: Legend["objs"] & object): Legend => ({ turf, area, clear: true, objs });
/** A drawing with its middle here, whose every tile is then taken */
function drawn(sea: Sea, cx: number, cy: number, plan: string[], legend: Record<string, Legend>, name: string): Draft {
  const w = [...plan[0]].length;
  const d = new Draft(sea.g, cx - (w >> 1), cy - (plan.length >> 1), plan, name);
  d.lay(legend);
  d.each(plan, (_c, x, y) => sea.build(x, y));
  return d;
}
/** Tiles round a place that somebody could stand on or wade, nearest first, each used once */
function round(sea: Sea, cx: number, cy: number, r: number, ok: (t: string) => boolean): Pt[] {
  const out: Pt[] = [];
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if (sea.inside(x, y) && ok(sea.t(x, y)) && !sea.lock[sea.i(x, y)] && !sea.g.objsAt(x, y).length && Math.hypot(x - cx, y - cy) <= r) out.push([x, y]);
  return out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
}
const take = (list: Pt[], n: number): Pt[] => shuffle([...list]).slice(0, n);
const dryLand = (t: string) => t === SAND || t === DUNE || t === SHELLS;

// ================= the light =================
function light(sea: Sea, cx: number, cy: number) {
  // A round tower of the Builders' stone, with a keeper's cottage put up against it by somebody shorter
  const d = drawn(sea, cx, cy, [
    "....#####......",
    "..##__|__##....",
    ".##___|___##...",
    ".#____|____#...",
    "##____|____####",
    "#_____|_____f_#",
    "#-----+-----ff#",
    "#_____|____#ff#",
    "##____|____#ff#",
    ".#____|____#ff#",
    ".##___|___##D##",
    "..##_____##.s..",
    "....##D##......",
    ".....sss.......",
    "....ss.ss......",
  ], {
    "#": on(BWALL, HOUSE),
    _: on(SLAB, HOUSE),
    "|": { ...on(INLAY, HOUSE), turfVars: { iconState: "inlay_ns" } },
    "-": { ...on(INLAY, HOUSE), turfVars: { iconState: "inlay_ew" } },
    "+": { ...on(INLAY, HOUSE), turfVars: { iconState: "inlay_x" } },
    f: on(INDOORS, HOUSE),
    s: on(SLAB, RUIN.replace("/ruin", "")),
    D: on(SLAB, HOUSE, o("/obj/structure/mineral_door/wood", { name: "tower door" })),
  }, "the light");
  d.lay({
    L: [GREAT_LAMP],
    m: o(SURVEY_MARKER, { markerName: "Merrow Light", pays: "credits" }),
    v: o(DISCOVERY, { title: "Merrow Light", worth: 10, note: "A Builders' tower with a human lamp in it: three long and one short, for Candlewick. It has been dark since its lens was sold to a passing liner, which came back the next year and couldn't find the reef." }),
    b: ["/obj/structure/bed", "/obj/item/bedsheet/brown"],
    t: [TABLE, at("/obj/item/reagent_containers/food/drinks/mug/coco", -7, 6), paper("light log, the last book", "<b>MERROW LIGHT. A. Quill, keeper.</b><br><br>Lit 1912. Out 0540. Clear.<br>Lit 1910. Out 0541. Rain, S.W.<br>Lit 1909. <b>2140, the sea has gone.</b> I don't have another way to write it. The reef is standing up out of the ground like a wall. Village on the move, all of them, on foot, east then north by the old road.<br>2215, forty-one lanterns at the cloister. Counted twice.<br>2220, no lanterns.<br>0100, sea back. No noise at all: it just came up, like a bath.<br>Out 0542.<br><br>Lit 1906. Village lamps still burning. I'll go over in the morning and see to them."), at("/obj/item/pen", 9, -4)],
    c: "/obj/structure/chair/wood",
    k: ["/obj/structure/closet/cabinet", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/gloves/color/fyellow", "/obj/item/storage/toolbox/mechanical/old", HORN],
    s: "/obj/structure/sink",
    o: [named(CRATE, "lamp oil"), ...many("/obj/item/flashlight/flare", 4), "/obj/item/stack/sheet/mineral/plasma", "/obj/item/stack/sheet/mineral/plasma"],
    B: "/obj/structure/bookcase/random/reference",
    l: LISTENER[1],
    C: COLUMN,
    w: PEW,
    // Where the keeper really lived, once the cottage got too quiet
    h: [TABLE, at("/obj/item/flashlight/lantern", -8, 8), paper("chart of the reef", "Merrow Reef, drawn and corrected by hand over twenty years. The causeway is a ruled line. Slackwater is forty-one small dots.<br><br>South-east of it, in new ink: <b>wreck</b>, a date, and <i>five not found. They had good shoes on. I followed the prints as far as the stones.</i>")],
    y: "/obj/structure/chair/wood",
    e: [named(CRATE, "winding gear"), "/obj/item/stack/rods", "/obj/item/stack/cable_coil", "/obj/item/wrench", "/obj/item/stack/sheet/mineral/titanium"],
    n: ["/obj/structure/bed", "/obj/item/bedsheet/grey"],
    P: POT,
    g: ["/obj/structure/rack", "/obj/item/storage/toolbox/electrical", "/obj/item/crowbar", "/obj/item/screwdriver"],
    p: [TABLE, paper("a letter, not sent", "To the Harbourmaster, Candlewick.<br><br>I have sold the lens to a cruise ship. It was that or start talking to it. There is nobody here to keep off the rocks, and nobody has raised the light from the sea in fourteen months.<br><br>If I am wrong and somebody does come, <b>tell them it's only the lens that's wanting.</b> I have left the clockwork wound. The village lamps aren't the light, and they mustn't steer by them.<br><br>A.Q.")],
  }, [
    "...............",
    "....w...w......",
    "...l.....l.....",
    "...............",
    "...C.....C.....",
    "..o.........bk.",
    ".............t.",
    ".o..........B..",
    "...C.....C..s..",
    "..e......nh..p.",
    "...Pg...By.....",
    ".....m.v.......",
    "...............",
    "...............",
    "...............",
  ], "the light's things");
  d.put(6, 6, GREAT_LAMP);
  for (const [x, y] of take(round(sea, cx, cy, 13, dryLand), 7)) sea.put(x, y, pick([PALM, DRIFTWOOD[0], SEASHELLS, LAMP]));
  sea.places.light = [cx, cy];
}

// ================= the tide cave =================
function tideCave(sea: Sea, cx: number, cy: number, side: 1 | -1) {
  const { g } = sea;
  // Three chambers down through the reef, each lower and wetter than the last; the lamp you can see is in the third
  const mx = cx + side * 15;
  const rooms: [number, number, number, number][] = [[cx + side * 8, cy - 4, 4, 3], [cx, cy + 3, 4.5, 3.2], [cx - side * 8, cy - 2, 5.5, 4.5]];
  const inCave = (x: number, y: number) => {
    for (const [rx, ry, a, b] of rooms) if (((x - rx) / a) ** 2 + ((y - ry) / b) ** 2 + (sea.noise(x, y, 4, 171) - 0.5) * 0.6 < 1) return true;
    return false;
  };
  const dig = (x: number, y: number) => {
    if (!sea.inside(x, y)) return;
    g.clearObjs(x, y);
    sea.build(x, y, CAVEFLOOR, undefined, CAVE);
  };
  for (let y = cy - 15; y <= cy + 15; y++) for (let x = cx - 18; x <= cx + 18; x++) if (inCave(x, y)) dig(x, y);
  // The passages between, and the mouth
  const pass = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2;
    for (let s = 0; s <= n; s++) {
      const x = Math.round(ax + ((bx - ax) * s) / n);
      const y = Math.round(ay + ((by - ay) * s) / n);
      for (const [px, py] of [[x, y], [x + 1, y], [x, y + 1]]) if (isReef(sea.t(px, py))) dig(px, py);
    }
  };
  pass(mx, cy - 4, rooms[0][0], rooms[0][1]);
  pass(rooms[0][0], rooms[0][1], rooms[1][0], rooms[1][1]);
  pass(rooms[1][0], rooms[1][1], rooms[2][0], rooms[2][1]);
  // Rock round all of it, so that it is a cave
  for (let y = cy - 14; y <= cy + 14; y++) {
    for (let x = cx - 17; x <= cx + 17; x++) {
      if (!sea.inside(x, y) || sea.t(x, y) === CAVEFLOOR || Math.abs(x - mx) < 3) continue;
      const near = [-2, -1, 0, 1, 2].some((dx) => [-2, -1, 0, 1, 2].some((dy) => sea.t(x + dx, y + dy) === CAVEFLOOR));
      if (near) {
        g.clearObjs(x, y);
        sea.build(x, y, REEF);
      }
    }
  }
  const [r1, r2, r3] = rooms;
  // Its pool, which is why it is here
  for (let y = r3[1] - 3; y <= r3[1] + 3; y++) for (let x = Math.round(r3[0]) - 3; x <= Math.round(r3[0]) + 3; x++) if (sea.t(x, y) === CAVEFLOOR && Math.hypot(x - r3[0], (y - r3[1]) * 1.2) < 2.9) g.setTurf(x, y, SHALLOW, { name: "tide pool", desc: "Black water, dead still, with a lamp shining on it from above." });
  const put = (x: number, y: number, ...what: Parameters<Sea["put"]> extends [number, number, ...infer R] ? R : never) => {
    if (sea.t(Math.round(x), Math.round(y)).startsWith("/turf/open")) sea.put(Math.round(x), Math.round(y), ...what);
  };
  put(r1[0], r1[1] + 1, LAMP);
  put(r1[0] - side * 2, r1[1] - 1, DEAD, at("/obj/item/clothing/head/hardhat", 6, 6), paper("tally board", "TIDE CAVE. Good clams at the back. <b>Go in on the ebb, be out by the turn.</b><br><br>Tam: 14<br>Aldous: 9<br>Aldous: 11<br>Tam: <i>there's a lamp in the end chamber. Who's leaving a lamp in there?</i><br>Aldous: <i>not me</i><br>Aldous: <i>went to fetch it in</i>"));
  put(r1[0] + side * 2, r1[1], POT, at("/obj/item/twohanded/spear", 0, 6));
  put(r2[0], r2[1] + 1, LAMP);
  put(r2[0] - 2, r2[1] - 1, CLAM);
  put(r2[0] + 2, r2[1] + 1, CLAM);
  put(r2[0] + 1, r2[1] - 2, DEAD, SEASHELLS);
  put(r2[0] - 3, r2[1], DEAD_CORAL);
  put(r3[0], r3[1], LAMPMAW, o(DISCOVERY, { title: "The Lamp at the Back of the Cave", worth: 10, note: "It has learned what a lamp means to people. The light on its stalk is the colour, height and brightness of a Slackwater door lamp, and it holds it perfectly still." }));
  put(r3[0] - side * 4, r3[1], "/obj/structure/closet/crate/necropolis", ...many(PEARL, 4), "/obj/item/stack/ore/bluespace_crystal", "/obj/item/stack/ore/gold", "/obj/item/stack/ore/gold");
  put(r3[0] - side * 3, r3[1] + 2, DEAD, "/obj/item/clothing/head/hardhat", "/obj/item/tank/internals/emergency_oxygen/double", at("/obj/item/pickaxe", 4, 0));
  put(r3[0], r3[1] - 4, DEAD, SKULL);
  put(r3[0] + side * 3, r3[1] + 3, CLAM);
  put(mx, cy - 2, o(NOTICE, { name: "painted board", desc: "TIDE CAVE. In on the ebb, out by the turn. Underneath, in chalk, gone over many times: WE HAVE NO LAMPS IN HERE." }));
  // Ore in the walls: it was a volcano before it was a reef
  for (let y = cy - 16; y <= cy + 16; y++) for (let x = cx - 18; x <= cx + 18; x++) if (sea.t(x, y) === REEF && sea.noise(x, y, 4, 175) > 0.6 && prob(55)) g.setTurf(x, y, VEIN(oreFor(Math.random())));
  sea.places.cave = [cx, cy];
}

// ================= the fall =================
function whaleFall(sea: Sea, cx: number, cy: number, side: 1 | -1) {
  // Head to the open sea. It lies along the bar with its ribs fallen open either side, like the frames of a boat
  const at0 = (k: number) => cx - side * k;
  const lay = (x: number, y: number, ...objs: Parameters<Sea["put"]>[2][]) => {
    if (sea.t(x, y) === DEEP || sea.t(x, y) === LAGOON) sea.g.setTurf(x, y, SHALLOW);
    if (isReef(sea.t(x, y))) sea.g.setTurf(x, y, SAND);
    sea.put(x, y, ...objs);
  };
  for (let y = cy - 4; y <= cy + 5; y++) for (let x = cx - 14; x <= cx + 14; x++) if (sea.t(x, y) === DEEP || sea.t(x, y) === LAGOON || sea.t(x, y) === DUNE) sea.g.setTurf(x, y, y > cy + 3 || y < cy - 2 ? SHALLOW : SAND);
  lay(at0(12), cy, SKULL);
  for (let k = 9; k >= -13; k--) lay(at0(k), cy + (k < -8 ? -1 : 0), o(VERTEBRA, k < -9 ? { name: "tail vertebra", desc: "A knuckle of the tail, no bigger than a loaf." } : {}));
  const back = side === 1 ? "e" : "w";
  for (let k = 8; k >= -6; k -= 2) {
    lay(at0(k), cy + 1, RIB("u", back));
    lay(at0(k), cy - 2, RIB("d", back));
  }
  lay(at0(1), cy + 1, o(DISCOVERY, { title: "The Fall", worth: 10, note: "Ninety feet of whale on a world with no whales. The bones are Earth stock, and the carbon says they were laid down two thousand years before anyone from Earth had a ship." }));
  lay(at0(5), cy - 1, "/obj/structure/table", at("/obj/item/healthanalyzer", -5, 2), paper("field sheet, bone 14", "Balaenoptera. <i>Balaenoptera musculus</i>, to be exact about it, and I have been exact about it six times.<br><br>There are no whales on Merrow. There is nothing on Merrow with a backbone longer than my arm. There is a scar on the ninth rib from a harpoon, and the harpoon is <b>iron</b>.<br><br>It didn't evolve here. It came through something. It came through something <i>big enough for a whale</i>, that was under water at the time."));
  lay(at0(3), cy + 1, "/obj/structure/closet/crate/science", "/obj/item/stack/sheet/bone", "/obj/item/stack/sheet/bone", "/obj/item/stack/sheet/bone", "/obj/item/storage/firstaid/regular", "/obj/item/t_scanner/adv_mining_scanner/lesser");
  lay(at0(3), cy - 1, "/obj/structure/chair/stool", at("/obj/item/twohanded/bonespear", 6, 0));
  for (const [x, y] of take(round(sea, cx, cy, 10, (t) => t === SHALLOW || t === SAND), 16)) sea.put(x, y, pick([STARFISH, SEASHELLS, WRACK[0], DEAD_CORAL, SEAGRASS[0], ...CORAL.slice(0, 3)]));
  for (let i = 0; i < 2; i++) sea.g.add(at0(6 - i * 9), cy + (i ? 4 : -4), REEFBACK);
  for (let i = 0; i < 3; i++) sea.g.add(at0(rand(-6, 8)), cy + pick([-1, 1]), LAMPCRAB);
  sea.places.fall = [cx, cy];
}

// ================= the kelp farm =================
function kelpFarm(sea: Sea, cx: number, cy: number, side: 1 | -1) {
  const { g } = sea;
  for (let y = cy - 8; y <= cy + 9; y++) {
    for (let x = cx - 12; x <= cx + 12; x++) {
      if (!sea.inside(x, y)) continue;
      const line = (y - cy + 40) % 4;
      const end = Math.abs(x - cx) >= 11;
      if (line === 1 && !end && Math.abs(x - cx) > 1) {
        if (isWater(sea.t(x, y))) {
          g.setTurf(x, y, LAGOON);
          sea.put(x, y, FLOATS);
          if (prob(62)) sea.put(x, y, pick(KELP));
        }
      } else if (line === 1 && end) sea.put(x, y, (x + y) % 3 ? PILE : BUOY);
      else if (isWater(sea.t(x, y))) g.setTurf(x, y, LAGOON);
    }
  }
  // A walk down the middle to the drying floor, and the hut on it
  for (let y = cy - 11; y <= cy + 9; y++) {
    for (const x of [cx, cx + 1]) {
      g.clearObjs(x, y);
      sea.build(x, y, BOARDS, { iconState: "boards" });
    }
  }
  const d = drawn(sea, cx + side * 7, cy - 11, [
    "bbbbbbbbbbb",
    "bb#####bbbb",
    "bb#___wbbbb",
    "bb#___Dbbbb",
    "bb#####bbbb",
    "bbbbbbbbbbb",
  ], { b: on(BOARDS, HOUSE.replace("/building", "")), "#": on(TIMBER, HOUSE), _: on(INDOORS, HOUSE), w: on(INDOORS, HOUSE, "/obj/structure/grille", "/obj/structure/window/fulltile"), D: on(INDOORS, HOUSE, o("/obj/structure/mineral_door/wood", { name: "kelp hut" })) }, "the kelp hut");
  d.lay({
    r: KELPRACK, n: NETPOLE, l: LAMP, c: [CRATE, ...many(KELP_ITEM, 6)], C: [CRATE, ...many(KELP_ITEM, 4), "/obj/item/hatchet", "/obj/item/reagent_containers/glass/bottle/nutrient/ez"],
    b: ["/obj/structure/bed", "/obj/item/bedsheet/green"], t: [TABLE, paper("farm slate", "Lines 1 to 4, cut and regrown. Line 5 let go to seed.<br><br>It's not that it grows fast. <b>It grows <i>toward</i>.</b> Every line on this farm leans, and it isn't the current, because I've watched the current go the other way. Set a compass by it. It's pointing at the old stones.<br><br>Told Sela. She says don't tell the buyers.")], s: "/obj/structure/chair/stool",
    v: o(DISCOVERY, { title: "The Leaning Kelp", worth: 5, note: "Eleven years untended, and the lines are still straight. Every plant in them leans a few degrees out of true, against the current, toward the cloister." }),
  }, [
    "l.r.r.r...l",
    "...........",
    "...bt....c.",
    "...s.....c.",
    ".........C.",
    "n..r.r.r..v",
  ], "the hut's things");
  g.add(cx - side * 4, cy + 3, SKIFF, { dir: side > 0 ? 4 : 8 });
  sea.put(cx, cy + 9, "/obj/item/oar");
  for (let i = 0; i < 3; i++) g.add(cx + pick([-6, -4, 5, 8]), cy + pick([-5, -1, 3, 7]), JELLY);
  sea.places.farm = [cx, cy];
}

// ================= the small ones =================
/** Somebody lived in the mangroves, and not with the village */
function hermit(sea: Sea, cx: number, cy: number) {
  const { g } = sea;
  for (let y = cy - 7; y <= cy + 7; y++) {
    for (let x = cx - 9; x <= cx + 9; x++) {
      if (!sea.inside(x, y) || Math.hypot((x - cx) / 9, (y - cy) / 7) + (sea.noise(x, y, 4, 181) - 0.5) * 0.6 > 1) continue;
      if (sea.t(x, y) !== DEEP) g.setTurf(x, y, sea.noise(x, y, 3, 182) > 0.42 ? MUD : SHALLOW);
    }
  }
  const d = drawn(sea, cx, cy, ["bbbbbbb", "b_____b", "b_____b", "bbbbbbb", "...b..."], { b: on(BOARDS, HOUSE), _: on(INDOORS, HOUSE) }, "the hermit's platform");
  d.lay({
    b: ["/obj/structure/bed", "/obj/item/bedsheet/rainbow"], t: [TABLE, paper("page from a hymnal", "I came here because it was quiet, and I'll tell you what I found. <b>It isn't.</b><br><br>They hear it in the village, some of them, and think it's the tide. The keeper doesn't hear it, he's in that tower with his clock. I have put wax in my ears and wool over the wax and I still know when it is about to ring, the way you know a step in the dark.<br><br>It asked me first. I should like that known. It asked me, and I was <i>busy.</i>"), at("/obj/item/candle/infinite", 8, 6)],
    s: "/obj/structure/chair/stool", c: [CRATE, "/obj/item/clothing/ears/earmuffs", "/obj/item/clothing/ears/earmuffs", "/obj/item/storage/book/bible", `${FOOD}/drinks/bottle/rum`], l: LAMP_DEAD, k: "/obj/structure/bonfire", p: POT,
  }, ["l.....l", ".bt..c.", ".s...k.", "p......", "......."], "the hermit's things");
  for (const [x, y] of take(round(sea, cx, cy, 8, (t) => t === MUD || t === SHALLOW), 13)) {
    if (Math.abs(x - cx) < 5 && y < cy && y > cy - 5) continue;
    sea.put(x, y, pick(MANGROVE));
  }
  g.add(cx + 5, cy - 3, HERON);
}

/** Somebody else's claim, from before the four powers came in earnest */
function camp(sea: Sea, cx: number, cy: number) {
  const clear = (x: number, y: number) => {
    sea.g.clearObjs(x, y);
    if (!dryLand(sea.t(x, y))) sea.g.setTurf(x, y, SAND);
  };
  for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 4; x <= cx + 4; x++) clear(x, y);
  sea.put(cx - 3, cy + 1, "/obj/structure/bed", "/obj/item/bedsheet/syndie");
  sea.put(cx - 1, cy + 1, "/obj/structure/bed", "/obj/item/bedsheet/black");
  sea.put(cx + 2, cy + 1, "/obj/structure/table", at("/obj/item/radio/off", -4, 4), paper("claims memorandum", "MERROW: <b>unsuitable</b>.<br><br>No labour. A settlement is present and in good repair, with lighting, and is <u>unoccupied</u>. No party has contested the claim. No party has contested <i>anything</i>. We have stood in the main thoroughfare and shouted.<br><br>Assayer reports pearl in quantity and requests transfer.<br>Second assayer has been told to put his boots back on."));
  sea.put(cx + 3, cy + 1, "/obj/structure/chair/stool");
  sea.put(cx, cy - 1, "/obj/structure/bonfire");
  sea.put(cx + 3, cy - 1, "/obj/structure/closet/crate/engineering", "/obj/item/storage/toolbox/syndicate", "/obj/item/pickaxe/mini", "/obj/item/stack/sheet/mineral/plasma", "/obj/item/stack/sheet/mineral/plasma", "/obj/item/gps");
  sea.put(cx - 3, cy - 1, "/obj/structure/closet/crate/internals", "/obj/item/tank/internals/emergency_oxygen/double", "/obj/item/reagent_containers/hypospray/medipen/survival");
  sea.put(cx - 4, cy + 2, PALM);
  sea.put(cx + 4, cy + 2, PALM);
}

function clamBed(sea: Sea, cx: number, cy: number) {
  const spots = round(sea, cx, cy, 6, isWater).filter(([x, y]) => sea.t(x, y) !== DEEP);
  const clams = take(spots, 5);
  for (const [x, y] of clams) sea.put(x, y, CLAM);
  for (const [x, y] of take(round(sea, cx, cy, 7, isWater), 22)) sea.put(x, y, pick([...CORAL, ...SEAGRASS, STARFISH]));
  sea.put(cx, cy, o(BUOY, { name: "diver's buoy", desc: "A buoy with a slate tied to it. ONE EACH. IT KNOWS HOW MANY YOU TOOK." }));
}

/** The same figures as in the cloister, out here on their own in the water, all leaning the same way */
function drownedRing(sea: Sea, cx: number, cy: number) {
  for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) if (Math.hypot(x - cx, y - cy) < 4.6) {
    sea.g.clearObjs(x, y);
    sea.build(x, y, Math.hypot(x - cx, y - cy) < 1.5 ? SLAB : WETSLAB);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 2 * Math.PI;
    sea.put(cx + Math.round(Math.cos(a) * 3.4), cy + Math.round(Math.sin(a) * 3.4), o(LISTENER[i % 3 === 1 ? 1 : i === 6 ? 2 : 0], { desc: "A hooded figure, waist deep, with a hand to one ear. Lay a hand on it, and all eight of them are humming." }));
  }
  sea.put(cx, cy, at(PEARL, 6, 4, { amount: 2 }));
}

function lifeboatLanding(sea: Sea, cx: number, cy: number) {
  sea.put(cx, cy + 1, LIFEBOAT);
  sea.put(cx - 2, cy - 1, SUITCASE);
  sea.put(cx + 2, cy - 1, "/obj/structure/bonfire");
  sea.put(cx + 3, cy, SUITCASE);
  sea.g.add(cx + 3, cy, "/obj/item/clothing/head/that");
  sea.put(cx + 1, cy - 2, paper("back of a menu", "Boat 4. Twenty-six of us, and everybody is being <i>marvellous.</i><br><br>We can see the village from here. It's all lit up. Mr. Ferrant and the second officer and three of the band have gone along the old stone road to ask for a doctor and some blankets.<br><br><b>Tug is here. Mr. F's party not back.</b> The tug's captain says she won't wait after dark, and that nobody has lived in that village for a year. But one can <i>see</i> them. There are five more lamps than there were."), at("/obj/item/pen", 8, 6));
  sea.put(cx - 1, cy - 2, "/obj/structure/closet/crate/medical", "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/fire", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare");
  for (const [x, y] of take(round(sea, cx, cy, 6, dryLand), 4)) sea.put(x, y, PALM);
}

function rookery(sea: Sea, cx: number, cy: number) {
  for (const [x, y] of take(round(sea, cx, cy, 6, dryLand), 9)) sea.put(x, y, pick([DRIFTWOOD[0], DRIFTWOOD[1], PALM, named("/obj/structure/merrow/driftwood", "heron's nest", "Sticks, weed and somebody's shoelace. There are three eggs in it and an opinion standing over them.")]));
  for (const [x, y] of take(round(sea, cx, cy, 7, (t) => dryLand(t) || t === SHALLOW), 8)) sea.g.add(x, y, HERON);
  sea.put(cx, cy, `${FOOD}/snacks/egg`, at(`${FOOD}/snacks/egg`, 6, 3), at("/obj/item/clothing/neck/necklace/dope", -5, -4));
}

function castaway(sea: Sea, cx: number, cy: number) {
  sea.put(cx, cy, SKIFF_WRECK);
  sea.put(cx + 3, cy - 1, DEAD, at("/obj/item/clothing/head/pirate", 0, 8), at("/obj/item/melee/transforming/energy/sword/pirate", 8, 0));
  sea.put(cx - 3, cy + 1, "/obj/structure/closet/crate/secure/loot");
  sea.put(cx - 2, cy - 2, paper("tally, scratched on a plank", "They SAID there was pearls and nobody minding them. There's pearls all right.<br><br>Took a sackful off a table in the pearl house. Boat went down in FLAT WATER, a hundred yards off, like something had asked for it.<br><br>I put them back. I swam back and I PUT THEM BACK and it still won't"));
  sea.put(cx + 1, cy + 2, PALM);
  sea.g.add(cx - 4, cy - 2, REEFBACK);
}

function midden(sea: Sea, cx: number, cy: number) {
  for (const [x, y] of round(sea, cx, cy, 5, (t) => t !== DEEP).filter(([x, y]) => Math.hypot((x - cx) / 5, (y - cy) / 3.4) < 1)) sea.g.setTurf(x, y, SHELLS);
  sea.put(cx, cy, at(OYSTER, 6, 2), at(PEARL, -6, 4));
  sea.put(cx + 2, cy + 1, named("/obj/structure/merrow/pew", "worn stone", "A block of Builders' stone, dragged a long way from its wall to be a seat with a view of the sea. Somebody sat here every day for about nine hundred years, eating shellfish. The dent would fit two of you side by side."));
  sea.put(cx - 2, cy - 1, "/obj/structure/closet/crate/necropolis", ...many(PEARL, 2), "/obj/item/stack/sheet/mineral/silver", "/obj/item/stack/sheet/mineral/silver");
  for (const [x, y] of take(round(sea, cx, cy, 6, dryLand), 7)) sea.put(x, y, pick([SEASHELLS, DRIFTWOOD[1], WRACK[1], FISH]));
}
