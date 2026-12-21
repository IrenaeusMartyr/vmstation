// The Halls of the plasmamen (a departure, docs/2026-12-20-space.md): older than the works, older than the company,
// built round the Heart of Vesper by the people the planet made to keep it. Walls of plasma glass a metre thick; nine
// chambers in a square, and the Sleepers' apse on the north side of it. In the middle is the Court of the Heart,
// paved in stars, with lit channels running in along the four ways to the Heart on its floor of clear crystal. West
// of the court are the Tablets, where what the keepers know is cut in glass; east, the Works, where they mend what
// they need. North, past the watch of grown figures, the Sleepers: a row of stasis pods, all but two long empty.
// The ossuary holds the ones who did not wake. South is the way in: a vestibule with basins to wash the hands of
// oxygen, the Trade Room where strangers are met, and the store of what the Halls give away. Outside, a processional
// way runs south between columns and lamps.
//
// Two keepers wake here (the planet's ghost role), with breath to trade and the tools to keep the Heart.
import type { PlanetGrid } from "./planet_builder";
import { named, o, paper, spawner } from "./planet_parts";
import { Draft, many, mount } from "./drafting";
import * as P from "./planet_vesper_parts";
import { GROUP, HALLS, AREA, CANISTER, PUMP, KEEPER_STATUE, V, type Pt } from "./planet_vesper_parts";

export const HALLS_W = 33;
export const HALLS_H = 27;
/** How long the processional way is, south of the door */
export const WAY = 8;

type Thing = string | { type: string; vars?: Record<string, unknown> };
/** A layer of the Halls from a list of [column, row, character] */
function sparse(marks: [number, number, string][]): string[] {
  const rows = Array.from({ length: HALLS_H }, () => new Array<string>(HALLS_W).fill(" "));
  for (const [c, r, ch] of marks) rows[r][c] = ch;
  return rows.map((r) => r.join(""));
}
const inside = (turf: string, ...objs: Thing[]) => ({ turf, area: HALLS, clear: true, objs });

/** The Halls, with their bottom left corner here; where the door is */
export function buildHalls(g: PlanetGrid, x0: number, y0: number): Pt {
  // The ground they stand on, swept
  for (let y = y0 - WAY - 2; y <= y0 + HALLS_H; y++) {
    for (let x = x0 - 2; x <= x0 + HALLS_W + 1; x++) {
      const t = g.getTurf(x, y);
      if (!t || t.startsWith("/turf/closed/indestructible")) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, V("pale"));
      g.setArea(x, y, AREA);
    }
  }
  const d = new Draft(g, x0, y0, [
    ".........###############.........",
    ".........#sssssssssssss#.........",
    ".........#sssssssssssss#.........",
    "..########sssssssssssss########..",
    "..#ooooooo#kkkkkkkkkkk#ccccccc#..",
    "..#ooooooo#kkkkkkkkkkk#ccccccc#..",
    "..#oooooooDkkkkkkkkkkkDccccccc#..",
    "..#ooooooo#kkkkkkkkkkk#ccccccc#..",
    "..#ooooooo#kkkkkkkkkkk#ccccccc#..",
    "..##############D##############..",
    "..#ttttttt#*****~*****#wwwwwww#..",
    "..#ttttttt#*****~*****#wwwwwww#..",
    "..#ttttttt#*****~*****#wwwwwww#..",
    "..#ttttttt#*****~*****#wwwwwww#..",
    "..#ttttttt#****:::****#wwwwwww#..",
    "..#tttttttD~~~~:::~~~~Dwwwwwww#..",
    "..#ttttttt#****:::****#wwwwwww#..",
    "..#ttttttt#*****~*****#wwwwwww#..",
    "..#ttttttt#*****~*****#wwwwwww#..",
    "..#ttttttt#*****~*****#wwwwwww#..",
    "..#ttttttt#*****~*****#wwwwwww#..",
    "..##############D##############..",
    "..#rrrrrrr#vvvvv~vvvvv#ggggggg#..",
    "..#rrrrrrrDvvvvv~vvvvv#ggggggg#..",
    "..#rrrrrrr#vvvvv~vvvvvDggggggg#..",
    "..#rrrrrrr#vvvvv~vvvvv#ggggggg#..",
    "..##############D##############..",
  ], "the Halls");
  const door = (name: string) => inside(P.HALL_FLAG, o("/obj/structure/mineral_door/transparent/plasma", { name }));
  d.lay({
    "#": { turf: P.HALL_WALL, area: HALLS, clear: true },
    s: inside(P.HALL_FLAG),
    k: inside(P.HALL_FLAG),
    o: inside(P.HALL_FLAG),
    c: inside(P.HALL_FLAG),
    t: inside(P.HALL_FLAG),
    w: inside(P.HALL_FLAG),
    r: inside(P.HALL_FLAG),
    g: inside(P.HALL_FLAG),
    v: inside(P.HALL_FLAG),
    "*": inside(P.HALL_STAR),
    "~": inside(P.HALL_VEIN),
    ":": inside(P.HALL_GLASS),
    D: door("door of the Halls"),
  });
  // Paving: stars let into the flags where it matters, and the lit channels carried through the rooms
  d.lay({ "*": { turf: P.HALL_STAR }, "~": { turf: P.HALL_VEIN }, ":": { turf: P.HALL_GLASS } }, [
    "                                 ",
    "          * * * * * * *          ",
    "                                 ",
    "          ~~~~~~~~~~~~~          ",
    "   *****       ~       *****     ",
    "   *   *    *  ~  *    *   *     ",
    "   * * *       ~       * * *     ",
    "   *   *    *  ~  *    *   *     ",
    "   *****       ~       *****     ",
    "                                 ",
    "   ~   ~                ~   ~    ",
    "   ~   ~                ~   ~    ",
    "   ~   ~                ~~~~~    ",
    "   ~   ~                         ",
    "   ~   ~                  *      ",
    "   ~~~~~                 ***     ",
    "   ~   ~                  *      ",
    "   ~   ~                         ",
    "   ~   ~                ~~~~~    ",
    "   ~   ~                ~   ~    ",
    "   ~   ~                ~   ~    ",
    "                                 ",
    "    * * *              * * *     ",
    "                                 ",
    "    * * *              * * *     ",
    "                                 ",
    "                                 ",
  ].map((r) => r.padEnd(33, " ")), "the Halls' paving");

  const pod = named("/obj/structure/fluff/empty_cryostasis_sleeper", "empty stasis pod", "Crusted shut with crystal. Whoever slept in it woke a long time ago, and did not stay.");
  const stone = named("/obj/structure/fluff/divine/conduit", "listening stone", "A stone set beside the Heart. Its twin is missing from the other side... no, there it is. They lean toward each other.");
  d.lay({
    // The Sleepers
    S: spawner("/obj/effect/mob_spawn/human/plasmaman_native", GROUP),
    b: pod,
    K: KEEPER_STATUE,
    l: P.HALL_LAMP,
    n: P.HALL_BENCH,
    // The ossuary
    u: P.HALL_URN,
    U: [P.HALL_URN, o("/obj/item/paper", { name: "urn tally", info: "<i>Cut into a strip of glass and laid against the largest urn. The translation is pencilled on the back.</i><br><br>Here are the ones who slept and did not wake. We do not count them. The Heart counts them.<br><br>Here also are the first of the orange-suited ones, who came to the door and asked us, in their own mouths still, to end it. We did. They are keepers now, as much as any." })],
    e: P.HALL_STELE,
    // The cold store
    m: [named("/obj/structure/closet/secure_closet/freezer/fridge", "cold store"), ...many("/obj/item/reagent_containers/food/condiment/milk", 4), "/obj/item/reagent_containers/food/condiment/soymilk"],
    R: [named("/obj/structure/closet/crate/secure/plasma", "travelling gear"), "/obj/item/clothing/under/plasmaman", "/obj/item/clothing/under/plasmaman", "/obj/item/clothing/head/helmet/space/plasmaman", "/obj/item/clothing/head/helmet/space/plasmaman", "/obj/item/tank/internals/plasmaman/belt/full", "/obj/item/tank/internals/plasmaman/belt/full", "/obj/item/tank/internals/plasmaman/full", "/obj/item/tank/internals/plasmaman/full", "/obj/item/gps"],
    g: ["/obj/structure/table/glass", "/obj/item/reagent_containers/food/condiment/milk", "/obj/item/reagent_containers/glass/beaker/large"],
    // The Tablets
    t: ["/obj/structure/table/glass", paper("tablet of the keepers", "<i>Cut into plasma glass in a script of short strokes. Somebody has pencilled a translation between the lines.</i><br><br>We were not made here. We were <b>left</b> here, to keep the Heart beating until those who lit it return.<br><br>The Heart is breath. While it beats the sky stays as it is: thick, and sweet, and safe. If it stops, the other air comes, the thin sharp air of the green world and the white, and in that air we burn.<br><br>So: one sleeps and one wakes, and the Heart is never alone.")],
    T: ["/obj/structure/table/glass", paper("tablet rubbing (violet world)", "<i>A rubbing, taken long ago by a keeper and kept with the tablets.</i><br><br>Four circles round a fifth.<br>Here the third is cut deepest, the flame with no fuel under it: <b>breath</b>.<br><br>From it a line runs out to each of the others, and along each line small ships are drawn, nose to tail, like beads. Every one of them has a flame behind it of the same shape.<br><br><i>The pencilled note:</i> They burned what we breathe. The whole sky of this world is a fuel tank, and somebody filled it."), "/obj/item/pen"],
    y: ["/obj/structure/table/glass", paper("tablet of the wall", "<i>The newest of the tablets: the strokes are still sharp.</i><br><br>The ones in orange broke the wall of the under-hall, which was not ours to open and was not theirs.<br><br>What was behind it was the Heart's <b>hand</b>: the stone it reaches with. They carried it up into their iron house and shut it in a box, and now the Heart reaches and finds nothing, and beats harder, and the sky thickens.<br><br>Their own it has begun to make over. It is not cruelty. It is the only thing the Heart knows how to do with something that breathes wrong.<br><br>Bring the stone home. The pillar under the hill has a place for it.")],
    // The Works
    A: "/obj/machinery/autolathe",
    W: ["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/wrench", "/obj/item/weldingtool", "/obj/item/analyzer", "/obj/item/extinguisher", "/obj/item/extinguisher", "/obj/item/radio", "/obj/item/radio"],
    d: "/obj/structure/tank_dispenser/plasma",
    f: PUMP,
    G: [named("/obj/structure/closet/crate", "delving gear"), "/obj/item/pickaxe", "/obj/item/pickaxe", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner", "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern", "/obj/item/twohanded/spear", "/obj/item/twohanded/spear"],
    q: ["/obj/structure/table/glass", o("/obj/item/stack/sheet/mineral/plasma", { amount: 20 }), "/obj/item/stack/sheet/metal", "/obj/item/stack/sheet/glass"],
    // The Court
    H: "/obj/structure/vesper_heart",
    s: stone,
    C: P.HALL_COLUMN,
    B: P.HALL_BRAZIER,
    // The Trade Room and the store
    c: CANISTER,
    k: [named("/obj/structure/closet/crate", "the keepers' trade"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), paper("the keepers' tally", "<b>What the Halls give:</b> breath for ships. A full canister for whoever asks with respect; sheets for whoever brings something worth having.<br><b>What the Halls want:</b> milk. Tools. News of the other three worlds.<br><b>What the Halls do not allow:</b> oxygen past the door. A hand raised to the Heart. The orange-suited ones from the works: they are not who they were, and they are to be put down, gently.")],
    j: ["/obj/structure/table/glass", "/obj/item/wrench", "/obj/item/analyzer"],
    h: o("/obj/structure/chair/stool", { name: "guest's stool", desc: "The only thing in the Halls made for someone with flesh to sit on. It has not been used much." }),
    E: P.EMPTY_CANISTER,
  }, sparse([
    // The Sleepers' apse, and the watch before it
    [10, 1, "b"], [11, 1, "S"], [12, 1, "b"], [14, 1, "b"], [16, 1, "l"], [18, 1, "b"], [20, 1, "b"], [21, 1, "S"], [22, 1, "b"], [10, 3, "n"], [22, 3, "n"],
    [11, 4, "K"], [21, 4, "K"], [11, 6, "K"], [21, 6, "K"], [11, 8, "K"], [21, 8, "K"], [14, 4, "l"], [18, 4, "l"], [14, 8, "n"], [18, 8, "n"],
    // The ossuary
    [3, 4, "u"], [5, 4, "u"], [7, 4, "u"], [9, 4, "u"], [3, 6, "u"], [5, 6, "e"], [7, 6, "U"], [3, 8, "u"], [5, 8, "u"], [7, 8, "u"], [9, 8, "l"],
    // The cold store
    [23, 4, "l"], [25, 4, "m"], [27, 4, "g"], [29, 4, "R"], [29, 6, "n"], [23, 8, "u"], [26, 8, "n"], [29, 8, "l"],
    // The Tablets
    [3, 10, "e"], [7, 10, "e"], [9, 10, "l"], [3, 12, "t"], [5, 12, "n"], [3, 15, "T"], [5, 16, "n"], [3, 18, "y"], [5, 18, "n"], [3, 20, "e"], [7, 20, "e"], [9, 20, "l"], [9, 13, "u"], [9, 17, "u"],
    // The Court of the Heart
    [11, 10, "l"], [21, 10, "l"], [12, 11, "C"], [20, 11, "C"], [12, 19, "C"], [20, 19, "C"], [16, 15, "H"], [15, 17, "s"], [17, 17, "s"], [11, 20, "l"], [21, 20, "l"], [11, 13, "n"], [21, 13, "n"], [11, 17, "n"], [21, 17, "n"], [14, 13, "B"], [18, 13, "B"],
    // The Works
    [23, 10, "l"], [25, 10, "A"], [27, 10, "W"], [29, 10, "d"], [29, 13, "j"], [29, 15, "q"], [23, 13, "n"], [29, 18, "E"], [29, 19, "f"], [25, 20, "G"], [27, 20, "c"], [23, 20, "l"],
    // The vestibule
    [11, 22, "B"], [21, 22, "B"], [11, 25, "l"], [21, 25, "l"], [14, 25, "K"], [18, 25, "K"], [13, 22, "n"], [19, 22, "n"],
    // The Trade Room and the store
    [3, 22, "c"], [5, 22, "c"], [7, 22, "c"], [9, 22, "l"], [3, 24, "k"], [6, 24, "h"], [3, 25, "j"], [8, 25, "n"],
    [23, 22, "l"], [25, 22, "c"], [27, 22, "c"], [29, 22, "c"], [29, 24, "n"], [25, 25, "c"], [27, 25, "u"], [29, 25, "l"],
  ]), "what is in the Halls");
  // Reliefs on the walls, and what has been left lying
  d.hang({ r: mount(P.HALL_RELIEF, "sign") }, sparse([[13, 1, "r"], [19, 1, "r"], [5, 4, "r"], [26, 4, "r"], [5, 10, "r"], [14, 10, "r"], [18, 10, "r"], [26, 10, "r"], [14, 22, "r"], [18, 22, "r"], [6, 22, "r"], [26, 22, "r"], [3, 13, "r"], [29, 17, "r"]]), "the Halls' reliefs");
  d.lay({
    x: "/obj/effect/decal/cleanable/glass/plasma",
    p: "/obj/item/paper/crumpled",
    o: o("/obj/item/clothing/head/hardhat/orange", { name: "miner's hard hat", desc: "Orange, cracked across the crown. It was laid here, not dropped." }),
  }, sparse([[7, 7, "o"], [6, 14, "p"], [26, 16, "x"]]), "what was left in the Halls");

  // The processional way: star paving three wide between columns and lamps, down to a basin where it begins
  const cx = x0 + 16;
  for (let i = 1; i <= WAY; i++) {
    const y = y0 - i;
    for (let dx = -2; dx <= 2; dx++) {
      g.clearObjs(cx + dx, y);
      g.setTurf(cx + dx, y, Math.abs(dx) === 2 ? P.HALL_FLAG : dx === 0 ? P.HALL_VEIN : P.HALL_STAR);
    }
    if (i % 3 === 2) for (const dx of [-2, 2]) g.add(cx + dx, y, P.HALL_COLUMN);
    else if (i % 3 === 0) for (const dx of [-2, 2]) g.add(cx + dx, y, P.HALL_LAMP);
  }
  for (const dx of [-3, 3]) {
    g.clearObjs(cx + dx, y0 - WAY);
    g.add(cx + dx, y0 - WAY, P.HALL_STELE);
    g.clearObjs(cx + dx, y0 - 1);
    g.add(cx + dx, y0 - 1, KEEPER_STATUE.type, KEEPER_STATUE.vars);
  }
  return [cx, y0];
}
