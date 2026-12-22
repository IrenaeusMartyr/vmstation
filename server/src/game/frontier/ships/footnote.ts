// NTV Footnote, the Perihelion's survey cutter (a departure, docs/2026-12-21-frontier.md): the ship that goes where
// the flagship won't fit. A cockpit with the whole bow for a window, four bunks and a galley either side of the
// passage, a bay with a ramp each side, one gun, a two-by-two cargo pad, and an engine room with everything in reach.
// Her docking port is amidships. Her fittings are the Perihelion's (perihelion.ts).
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { MapJson } from "../../../engine/world";
import { defineType } from "../../../engine/typetree";
import { HELM } from "../../overmap/helm";
import { FUEL_PORT } from "../../overmap/engines";
import { PORT, SHIP_TEMPLATES } from "../../overmap/ships";
import { Draft, at, many, mount, named, o, paper, type Obj } from "../../overmap/drafting";
import type { Legend } from "../../overmap/planet_builder";
import * as FR from "../parts";
import { A, F, FLAG, HEATER, NT_BUNK, NT_SIGNS, PLASMA, Rooms, TANK, VENT, comp, crate, door, layRunner, lock, pipe, plant, rack, scrubberPipes, seat, sheets, stool, table } from "./perihelion";

const NAME = "NTV Footnote";
const AREA = "/area/shuttle/footnote";
defineType(AREA, "/area/shuttle", { name: NAME, requiresPower: true, canSmoothWithAreas: AREA });

const PILOT = "<b>Footnote: read before flying</b><br><br>She pulls to port. She has always pulled to port. Do not file it again.<br><br>She sets down on anything flat and most things that aren't. <b>Look first</b>: the binoculars are on the dash because the last crew landed on a cow.<br><br>Two moles a thruster to land, twelve to leave. Six thrusters. Do the sum <i>before</i> the door opens and everyone gets excited about rocks.";
const ROUNDS = "<b>Ground party, the short version</b><br>1. Flag in the marker. Marker is steel, chest high, not ours.<br>2. Scanner on anything that ticks.<br>3. Drill anything that glitters.<br>4. Back aboard with everybody you left with.<br><br><i>Added in pencil:</i> 5. If the pillar is warm, don't sit against it. I dreamed the same dream as the pilot.";
const ENGINE = "Reactor on the left, shields on the right, tea on neither.<br><br>If the lights go, it's the breaker by the door. If the gravity goes, it's the pilot.<br><br>There are four bunks and the ship logs five breaths. The Perihelion's does it too. Systems say it's a rounding error. <b>We round differently.</b>";
const HISTORY = "<b>Why Footnote</b><br><br>The company named her <i>Survey Tender 2</i>. The first captain's report on her ran to one line, at the bottom of a page about something else.<br><br>Every world the Division has ever filed, she touched first. It says so at the bottom of the page.";

function footnote(): MapJson {
  const D = Draft.ship(NAME, [
    "......#GGGGGGG#......",
    "....#GkkkkkkkkkG#....",
    "...#kkkkkkkkkkkkk#...",
    "...GkkkkkkkkkkkkkG...",
    ".####%%%WWBWW%%%####.",
    ".#uuuu%ccccccc%llll#.",
    ".Guuuu1ccccccc2llllG.",
    ".#uuuu%ccccccc%llll#.",
    "##%%%%%%%CCC%%%%%%%##",
    "#gggg%hhhhhhhhhhhhhh#",
    "#gggg3hhhhXhhhhhhhhhG",
    "#gggg%hhhhhhhhhhhhhh#",
    "#%%%%%hhhhhhhhh%%%%%#",
    "<iiiiIhhhhhhhhhYiiii>",
    "#%%%%%%%%%N%%%%%%%%%#",
    ".#pppp%rrrrrrr%ffff#.",
    ".#pppp4rrrrrrr5ffff#.",
    ".#pppp%rrrrrrr%ffff#.",
    ".#ZZZ#%rrrrrrr%#ZZZ#.",
    "..EEEv##VVVVV##.EEE..",
  ]);
  const R = new Rooms(D, NAME);
  const HULL = "/turf/closed/wall/mineral/titanium";
  const WHITE = "/turf/open/floor/mineral/titanium/white";
  const BLUE = "/turf/open/floor/mineral/titanium/blue";
  const PLATING = "/turf/open/floor/plating";
  const AIRLESS = "/turf/open/floor/plating/airless";
  const DARK = "/turf/open/floor/plasteel/dark";
  const STEEL = "/turf/open/floor/plasteel";
  const floor = (turf: string, ...objs: (Obj | Obj[])[]): Legend => ({ turf, area: AREA, objs: objs.flat() });
  D.lay({
    "#": floor(HULL),
    "%": floor(`${HULL}/nodiagonal`),
    G: floor(PLATING, "/obj/effect/spawner/structure/window/shuttle"),
    V: floor(PLATING, "/obj/effect/spawner/structure/window/shuttle"),
    W: floor(PLATING, "/obj/effect/spawner/structure/window/reinforced"),
    k: floor(BLUE),
    B: floor(BLUE, door("command/glass", "Cockpit", A.crew)),
    c: floor(WHITE),
    C: floor(DARK, "/obj/machinery/door/firedoor"),
    u: floor("/turf/open/floor/wood"),
    1: floor("/turf/open/floor/wood", door("public", "Bunks")),
    l: floor("/turf/open/floor/plasteel/cafeteria"),
    2: floor("/turf/open/floor/plasteel/cafeteria", door("public/glass", "Galley")),
    h: floor(STEEL),
    X: floor(STEEL, o("/obj/docking_port/mobile", { ...PORT, id: "footnote", name: NAME })),
    g: floor(DARK),
    3: floor(DARK, door("engineering/glass", "Gun Bay", A.crew)),
    i: floor(PLATING),
    "<": floor(PLATING, lock("port ramp", EAST)),
    I: floor(PLATING, lock("port inner hatch", WEST)),
    Y: floor(PLATING, lock("starboard inner hatch", EAST)),
    ">": floor(PLATING, lock("starboard ramp", WEST)),
    N: floor(DARK, door("engineering/glass", "Engine Room", A.crew)),
    r: floor("/turf/open/floor/engine"),
    p: floor(PLATING),
    f: floor(PLATING),
    4: floor(PLATING, door("engineering", "Port Engine", A.crew)),
    5: floor(PLATING, door("engineering", "Starboard Engine", A.crew)),
    Z: floor(PLATING, HEATER),
    E: floor(AIRLESS, "/obj/structure/shuttle/engine/propulsion/burst"),
    v: floor(AIRLESS),
  });
  D.trim("k", "blue").trim("c", "blue").trim("g", "red").trim("h", "brown").trim("r", "yellow");
  layRunner(D, new Set([5, 6, 7].map((r) => `10,${r}`)));

  R.room("the cockpit", 4, 1, {
    H: o(HELM, { dir: SOUTH }), S: o(FR.SENSORS, { dir: SOUTH }), T: o(FR.TACTICAL, { dir: SOUTH }), E: o(FR.ENGINEERING, { dir: SOUTH }), c: comp("crew", "ground party monitor"),
    b: [table, at("/obj/item/twohanded/binoculars", -6, 4), paper("read before flying", PILOT)], g: [table, at("/obj/item/gps", -6, 4), at("/obj/item/radio", 6, 2)],
    s: seat(NORTH, "pilot's seat"), "<": seat(NORTH, "sensors seat"), ">": seat(NORTH, "gunner's seat"), j: seat(EAST, "jump seat"), J: seat(WEST, "jump seat"),
    p: plant, x: "/obj/structure/closet/emcloset", f: "/obj/structure/closet/firecloset", w: FR.WAR_TABLE,
    m: [table, at("/obj/item/reagent_containers/food/drinks/mug", -5, 5), at("/obj/item/toy/figure/borg", 6, 4, { name: "dashboard robot", desc: "Its head nods whenever she pulls to port. It nods a great deal." })],
  },
    "  cbSHTgE  ",
    "p   < s > w p",
    "xj         Jf",
  );
  D.put(14, 1, table).put(14, 1, at("/obj/item/toy/figure/borg", 0, 5, { name: "dashboard robot", desc: "Its head nods whenever she pulls to port. It nods a great deal." }));
  R.room("the bunks", 2, 5, {
    b: [NT_BUNK, "/obj/item/bedsheet/blue"],
    k: [o("/obj/structure/closet", { name: "kit locker" }), "/obj/item/clothing/under/survey", "/obj/item/clothing/under/survey", ...many("/obj/item/clothing/suit/hooded/wintercoat", 2), "/obj/item/storage/box/survival", "/obj/item/storage/box/survival"],
    t: ["/obj/structure/table/wood", at("/obj/item/flashlight/lamp", -4, 6), paper("why Footnote", HISTORY)],
  }, "btbk", "    ", "b  b");
  R.room("the galley", 15, 5, {
    m: ["/obj/structure/table", "/obj/machinery/microwave"], f: "/obj/machinery/vending/snack", c: "/obj/machinery/vending/coffee",
    t: ["/obj/structure/table", at("/obj/item/storage/box/donkpockets", 0, 6)], y: "/obj/structure/chair/stool",
    a: ["/obj/structure/table", at("/obj/item/storage/firstaid/regular", 0, 4)],
  }, "mtcf", "", " yta");
  R.room("the passage", 7, 5, {
    s: "/obj/machinery/suit_storage_unit/standard_unit", e: "/obj/machinery/suit_storage_unit/mining/eva", o: "/obj/structure/tank_dispenser/oxygen",
    r: ["/obj/structure/bed/roller"], S: "/obj/machinery/sleeper", b: seat(EAST, "bench"), B: seat(WEST, "bench"),
  }, "s     o", "       ", "e     S");
  R.room("the gun bay", 1, 9, {
    C: o(`${FR.GUN}/cannon`, { dir: WEST, name: "the Asterisk", desc: "The Footnote's one gun. It draws the reader's attention to something." }),
    s: `${FR.SHELL_RACK}/slug`, b: `${FR.SHELL_RACK}/breacher`, e: [table, at("/obj/item/clothing/ears/earmuffs", 0, 4), at("/obj/item/extinguisher", 6, -4)],
  }, "  es", "C   ", "   b");
  // The bay: a bench down each side of the way through, stores to port, the pad and the drill to starboard
  R.room("the bay", 6, 9, {
    P: FR.CARGO_PAD, b: seat(SOUTH, "bench"),
    d: [rack, "/obj/item/pickaxe/drill", "/obj/item/pickaxe/drill", "/obj/item/pickaxe", "/obj/item/shovel", "/obj/item/storage/bag/ore", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner"],
    s: [rack, at(FR.FIELD_SCANNER, -6, 2), at(FR.FIELD_SCANNER, 6, 2), at("/obj/item/camera", 0, -6), paper("ground party", ROUNDS)],
    f: [o("/obj/structure/closet/crate/secure/gear", { name: "claim flags", reqAccess: [A.crew] }), FLAG, FLAG, FLAG, "/obj/item/stack/marker_beacon/ten"],
    m: crate("outpost in a box", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/cable_coil", "/obj/item/stock_parts/cell/high", "/obj/item/survivalcapsule", "/obj/item/storage/toolbox/mechanical", "/obj/item/electronics/airlock"),
    x: "/obj/structure/ore_box", v: "/obj/vehicle/ridden/atv", a: [named("/obj/structure/closet/crate/medical", "field medicine"), "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/toxin", "/obj/item/storage/firstaid/o2", "/obj/item/stack/medical/gauze"],
    q: [named("/obj/structure/closet/crate/secure/weapon", "spare shells"), ...many(`${FR.SHELL}/slug`, 2), `${FR.SHELL}/ion`], R: o(FR.REQUISITIONS, { dir: SOUTH }), B: seat(NORTH, "bench"),
  },
    "sd    bbmfR   ",
    "           PP ",
    "        ax PPq",
    "v       ",
    "     BB ",
  );
  R.room("the engine room", 7, 15, {
    R: o(FR.REACTOR, { name: "the Footnote's reactor", desc: "Half the size of the flagship's and twice as proud." }), G: o(FR.SHIELD_GENERATOR, {}),
    m: comp("monitor", "power monitor"), E: o(FR.ENGINEERING, { dir: SOUTH }), y: stool(NORTH), t: [table, at("/obj/item/storage/belt/utility/full", 0, 6), paper("engine room", ENGINE)],
    w: "/obj/structure/reagent_dispensers/fueltank", c: "/obj/structure/closet/radiation",
    r: [rack, "/obj/item/storage/toolbox/electrical", "/obj/item/stack/cable_coil", "/obj/item/multitool", "/obj/item/clothing/gloves/color/yellow"],
  }, "mE   tr", " y     ", " R   G ", "w     c");
  R.room("the port engine", 2, 15, {
    F: [FUEL_PORT, "/obj/machinery/portable_atmospherics/canister/toxins"], a: "/obj/machinery/portable_atmospherics/canister/air",
  }, "  a ", "", "F   ");
  R.room("the starboard engine", 15, 15, {
    F: [FUEL_PORT, "/obj/machinery/portable_atmospherics/canister/toxins"], A: FR.SENSOR_ARRAY, p: [o("/obj/structure/closet/crate/secure", { name: "plasma sheets", reqAccess: [A.crew] }), sheets(PLASMA, 40)],
    t: [rack, "/obj/item/wrench", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/extinguisher"],
  }, "tp A", "", "  F ");

  R.mark("/obj/effect/turf_decal/bot", undefined, 6, 9, "xx      xx");
  R.stripes("", 17, 10, "xx", "xx").stripes("red", 1, 9, "xx", "xx", "xx").stripes("", 7, 16, "xxx", "xxx", "xxx").stripes("", 11, 16, "xxx", "xxx", "xxx");
  R.mark("/obj/effect/turf_decal/delivery", undefined, 1, 13, "x                 x").mark("/obj/effect/turf_decal/arrows", { dir: WEST }, 7, 13, "x").mark("/obj/effect/turf_decal/arrows", { dir: EAST }, 13, 13, "x");

  R.hang(F.light, NORTH, [8, 5], [12, 5], [4, 5], [16, 5], [2, 9], [7, 9], [14, 9], [18, 9], [11, 15]).hang(F.light, SOUTH, [5, 3], [14, 3], [8, 13], [13, 13]).hang(F.light, WEST, [7, 17]).hang(F.light, EAST, [13, 17]);
  R.hang(F.bulb, NORTH, [3, 15], [16, 15], [3, 13], [17, 13]);
  R.hang(F.apc, NORTH, [12, 9]).hang(F.alarm, NORTH, [6, 9], [9, 15], [5, 5], [18, 5], [4, 9], [4, 15], [15, 15]).hang(F.alarm, SOUTH, [6, 3]).hang(F.fire, NORTH, [8, 9], [12, 15]).hang(F.fire, SOUTH, [15, 3]);
  R.hang(F.cabinet, NORTH, [13, 9]).hang(F.cabinet, WEST, [7, 7]).hang(F.cabinet, SOUTH, [11, 13]).hang(F.intercom, SOUTH, [7, 13], [13, 3], [3, 11]).hang(F.intercom, NORTH, [13, 15]);
  R.hang(F.sign(NT_SIGNS.BANNER), NORTH, [7, 5]).hang(F.sign(NT_SIGNS.POSTER_SIGN), SOUTH, [14, 13]).hang(F.sign(NT_SIGNS.POSTER_FILE), NORTH, [16, 9]).hang(F.sign(NT_SIGNS.POSTER_SMILE), SOUTH, [3, 7]);
  R.hang((s) => mount("/obj/structure/sink/kitchen", "sink", { pixelY: 28 }, s), NORTH, [17, 5]);
  D.put(10, 2, "/obj/machinery/light/floor");

  D.cables(pipe(D).v(10, 8, 17).h(8, 10, 17).h(10, 12, 9).rows());
  D.pipes(
    pipe(D).h(3, 9, 16).v(9, 4, 16).dot("T", [2, 16]).dot("v", [9, 3])
      .h(4, 8, 6).dot("v", [3, 6]).h(10, 15, 6).dot("v", [16, 6]).dot("v", [8, 12]).h(3, 8, 11).dot("v", [2, 11]).h(10, 15, 11).dot("v", [16, 11])
      .dot("v", [9, 17], [5, 15]).h(10, 15, 16).dot("v", [16, 16]).rows(),
    { v: VENT, T: TANK },
  );
  scrubberPipes(
    D,
    pipe(D).v(11, 4, 17).dot("s", [11, 3]).h(4, 10, 7).dot("s", [3, 7]).h(12, 15, 7).dot("s", [16, 7]).dot("s", [12, 12])
      .h(3, 10, 10).dot("s", [2, 10]).h(12, 14, 10).dot("s", [15, 10]).h(5, 10, 17).v(5, 17, 18).dot("O", [5, 19]).dot("s", [4, 17], [12, 16]).h(12, 15, 17).dot("s", [16, 17]).rows(),
  );
  D.put(8, 5, FR.ASSAY_BENCH).put(13, 1, FR.SIGNAL_RACK);
  return D.toMap();
}
SHIP_TEMPLATES.footnote = footnote;
