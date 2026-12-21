// The Drowned Cloister (a departure, docs/2026-12-21-frontier.md): what the Builders' causeway on Merrow goes to. A
// porch, and past it a square court with an arcade round it, under a foot of water but for the crossing paths and the
// wheel in the middle. Rooms down both sides: a scriptorium and cells to the west, a gauge room, a refectory and a
// flooded store the sea has got into to the east. North of the court, behind leaves of stone, is the Listening Room.
// It lies below the level of the sea and is perfectly dry. The Low Bell hangs in it, and beside the bell is a door
// that stands by itself, and in front of the door are the boots of everybody who lived in Slackwater.
import type { Legend } from "./planet_builder";
import { named, o, paper } from "./planet_parts";
import { Draft, at, many, type Obj } from "./drafting";
import { DISCOVERY, SURVEY_MARKER } from "../frontier/parts";
import { BOOTS, BWALL, CLOISTER, COLUMN, COLUMN_BROKEN, CORAL, GAUGE, INLAY, LISTENER, PEW, SEAGRASS, SLAB, SLATE_DOOR, STARFISH, TABLET, WALL_LAMP, WETSLAB, WHEEL, onWall, type Sea } from "./planet_merrow_parts";
import { BELL, DOOR, PEARL } from "./planet_merrow_life";
import { pick } from "../util";

/** Its door is over the causeway: this many columns in */
export const CLOISTER_DOOR = 18;

const PLAN = [
  ".........###################.........",
  ".........#_________________#.........",
  ".........#_________________#.........",
  ".........#________|________#.........",
  "..########________|________########..",
  "..#______#________|________#______#..",
  "..#______#--------+--------#______#..",
  "..#______#________|________#______#..",
  "..#______#________|________#______#..",
  "..#______D________|________D______#..",
  "..#______#________|________#______#..",
  "..###D############D############D###..",
  "..#______#________|________#______#..",
  "..#______#__~~~~~_|_~~~~~__#______#..",
  "..#______#__~~~~~_|_~~~~~__#______#..",
  "..#______D__~~~~_____~~~~__D______#..",
  "..#______#__~~~~_____~~~~__#______#..",
  "..########-------___-------########..",
  "..#______#__~~~~_____~~~~__#~~~~~~#..",
  "..#______D__~~~~_____~~~~__D~~~~~~#..",
  "..#______#__~~~~~_|_~~~~~__#~~~~~~~..",
  "..#______#__~~~~~_|_~~~~~__#~~~~~~~..",
  "..#______#________|________#~~~~~~#..",
  "..################D################..",
  "........#_________|_________#........",
  "........#_________|_________#........",
  "........#_________|_________#........",
  "........#####_____|_____#####........",
  "............#_____|_____#............",
  "............#_____|_____#............",
  "............#####_|_#####............",
];

/** Builds it with its bottom left corner here */
export function cloister(sea: Sea, x0: number, y0: number) {
  const { g } = sea;
  const on = (turf: string, turfVars?: Record<string, unknown>, ...objs: Obj[]): Legend => ({ turf, turfVars, area: CLOISTER, clear: true, objs });
  const d = new Draft(g, x0, y0, PLAN, "the cloister");
  d.lay({
    "#": on(BWALL),
    _: on(SLAB),
    "~": on(WETSLAB),
    "|": on(INLAY, { iconState: "inlay_ns" }),
    "-": on(INLAY, { iconState: "inlay_ew" }),
    "+": on(INLAY, { iconState: "inlay_x" }),
    D: on(SLAB, undefined, o(SLATE_DOOR, {})),
  });
  d.each(PLAN, (_ch, x, y) => sea.build(x, y));

  // ---- the Listening Room ----
  const bootPair = () => pick([BOOTS[0], BOOTS[0], BOOTS[1], BOOTS[1], BOOTS[2]]);
  const [bx, by] = d.xy(14, 4);
  g.add(bx, by, BELL);
  g.add(bx, by, DISCOVERY, { title: "The Low Bell", worth: 20, note: "A bell in a dry room below the level of the sea, and a door beside it that goes somewhere else. Forty-seven pairs of shoes are set in front of it with their toes to the sill, and none of them are facing back." });
  // The piers of the bell's frame are solid as well
  for (const c of [13, 15]) d.put(c, 4, o("/obj/structure/merrow/column_broken", { name: "pier of the bell", desc: "One of the two piers the bell's beam rests on.", icon: null, lightRange: 0 }));
  const [dx, dy] = d.xy(22, 4);
  g.add(dx, dy, DOOR);
  for (const c of [21, 23]) d.put(c, 4, o("/obj/structure/merrow/column_broken", { name: "jamb of the door", desc: "Cold stone, a yard thick, holding up nothing.", icon: null, lightRange: 0 }));
  // Forty-seven pairs, in rows, as you'd leave them outside a mosque or a swimming bath
  const rows: [number, number][] = [];
  for (const r of [5, 7]) for (let c = 19; c <= 25; c++) rows.push([c, r]);
  for (const [c, r] of rows) d.put(c, r, at(bootPair(), -8, 6), at(bootPair(), 8, 6), at(bootPair(), 0, -8));
  d.put(19, 8, at(BOOTS[3], -8, 0), at(BOOTS[3], 8, 0));
  d.put(20, 8, at(BOOTS[3], -8, 0), at(BOOTS[3], 8, 0));
  d.put(21, 8, at(BOOTS[3], 0, 0));
  d.put(25, 8, o(BOOTS[0], { name: "pair of old sea boots", desc: "Set down a little apart from the rest, and much later: there is no dust on them. One heel is built up an inch, for a short leg." }), at("/obj/item/flashlight/lantern", 10, 6), paper("note under a boot", "The lamps are filled. I've done every one, and at the rate they burn there is thirty years in them.<br><br>I have no lens and no village and my leg hurts. I was the only one who didn't hear it, that night. I was up the tower with the clockwork going. By the time I had the shutters open they were half a mile out along the stones, all of them, walking, in a line, with their lanterns, and the sea was gone.<br><br>I shouted. The Pell girl waved.<br><br>It has taken me two years to be sure I'm not going because I am lonely. I'm going because it rang again this morning, and <i>I heard it.</i><br><br>A. Quill, keeper"));
  d.lay({
    C: COLUMN,
    c: COLUMN_BROKEN,
    0: LISTENER[0],
    1: LISTENER[1],
    2: LISTENER[2],
    P: PEW,
    G: GAUGE,
    // The robing room, and the way the Builders kept their things
    r: ["/obj/structure/rack", o("/obj/item/clothing/suit/hooded/cultrobes/alt", { name: "grey robe", desc: "Cloth that isn't woven. It was made for somebody a head taller than anyone you know." })],
    s: "/obj/structure/closet/crate/necropolis",
    k: [named("/obj/structure/table/optable", "stone slab", "A bed, if you were very tall and didn't dream."), at("/obj/item/bedsheet/grey", 0, 0)],
    // The scriptorium: somebody has been at work in here, and recently
    t: ["/obj/structure/table/reinforced", at("/obj/item/paper_bin", -6, 2), at("/obj/item/pen", 8, 0)],
    n: ["/obj/structure/table/reinforced", paper("rubbings, sheet 9", "Dr. I. Oduya-Marsh, private notes. <i>Not for the company.</i><br><br>My aunt drew the stones on Verdance as four circles round a fifth, and spent her life looking for the four. Here is why she never finished: <b>there are eight.</b><br><br>The inner four they lived on, or left somebody on, and on each there is a pillar still lit. The outer four they only scratched. I think those four were not places they went <i>to</i>. I think they are ways they went <i>out</i>.<br><br>Merrow's has a wave in it. The others I can't read.<br><br>The lamp in the middle is the colour of the Lantern. It is not a picture of the Lantern. It is a diagram of <i>how it was lit</i>.")],
    m: ["/obj/structure/table/reinforced", paper("rubbings, sheet 14", "The figures lean. All of them, everywhere in the building, by the same eleven degrees. I took it for subsidence until I laid a level on the floor.<br><br>They are leaning <i>toward the bell</i>. They are not praying. They've a hand up to the ear.<br><br>It isn't for calling anyone. It's for <b>answering</b>. They built it and then they sat down in rows and waited to be rung."), at("/obj/item/flashlight/lantern", 9, 6), at("/obj/item/reagent_containers/food/drinks/mug/tea", -9, 4)],
    b: ["/obj/structure/bed", "/obj/item/bedsheet/green", at("/obj/item/storage/backpack/satchel/leather", 6, 8)],
    x: ["/obj/structure/closet/crate/science", "/obj/item/t_scanner/adv_mining_scanner/lesser", "/obj/item/storage/box/donkpockets", "/obj/item/camera", "/obj/item/reagent_containers/hypospray/medipen/survival"],
    // The refectory: bowls for nobody
    T: named("/obj/structure/table/reinforced", "long table", "One stone, forty feet of it, with places worn in both sides."),
    u: [named("/obj/structure/table/reinforced", "long table", "One stone, forty feet of it, with places worn in both sides."), at("/obj/item/reagent_containers/glass/bowl", 0, 4)],
    // The sea's own room
    a: SEAGRASS[0],
    f: STARFISH,
    q: pick(CORAL),
    w: CORAL[4],
    h: ["/obj/structure/closet/crate/necropolis", ...many(PEARL, 3), "/obj/item/stack/sheet/mineral/gold", "/obj/item/stack/sheet/mineral/gold"],
  }, [
    ".....................................",
    "..........0...............0..........",
    "..........C...............C..........",
    ".....................................",
    ".....................................",
    "...rr.sr..C...............C..GG.GG...",
    ".....................................",
    ".....................................",
    "..........C...............C..........",
    "...r.........................G..G....",
    "..........0..PPP..............G......",
    ".....................................",
    "...t.n.m..C...............C.TuTuT....",
    ".................................P...",
    "..........2...............1.P........",
    "..............................uT.....",
    "...P.b..x....................P.......",
    ".....................................",
    "...k..k......................a..q....",
    "...............................f.....",
    "..........1...............0.w...a....",
    "...k..k......................h.......",
    "...s......C...............C...q.a....",
    ".....................................",
    ".........C..P.........P..C...........",
    ".....................................",
    ".........C..P.........P..c...........",
    ".....................................",
    ".............1.........1.............",
    ".....................................",
    ".....................................",
  ], "the cloister's things");
  // The wheel, and the marker beside it
  d.put(18, 16, WHEEL);
  d.put(18, 15, o(SURVEY_MARKER, { markerName: "The Cloister", pays: "science" }));
  d.put(16, 18, "/obj/effect/decal/remains/human", at("/obj/item/clothing/suit/space/eva", 4, 4), paper("torn log page", "...the third day in here. The others have gone back for the boat and I said I'd hold the claim.<br><br>It's not that it is quiet. I could stand quiet. It's that it is quiet <i>like somebody about to speak.</i>"));

  // On the walls: lamps, and what is cut there
  const wall = (c: number, r: number, type: string) => {
    const [x, y] = d.xy(c, r);
    if (!sea.t(x, y + 1).startsWith(BWALL)) throw new Error(`the cloister: nothing for ${type} to hang on at ${c}, ${r}`);
    g.add(x, y, type, onWall(type) instanceof Object ? (onWall(type) as { vars: Record<string, unknown> }).vars : undefined);
  };
  for (const c of [12, 24]) wall(c, 1, WALL_LAMP);
  for (const c of [5, 31]) wall(c, 5, WALL_LAMP);
  for (const [c, r] of [[14, 12], [22, 12], [4, 12], [32, 12], [6, 18], [11, 24], [25, 24]] as [number, number][]) wall(c, r, WALL_LAMP);
  for (const [c, r, n] of [[18, 1, 3], [16, 12, 1], [20, 12, 2], [12, 12, 0], [24, 12, 3], [6, 12, 0], [8, 12, 2], [14, 24, 2], [22, 24, 0]] as [number, number, number][]) wall(c, r, TABLET[n]);
}
