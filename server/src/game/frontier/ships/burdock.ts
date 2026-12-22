// FCV Burdock, the Free Colonies' tender (a departure, docs/2026-12-21-frontier.md): 25 by 22, bow to the north, and
// built by hand. A tug's nose is the cockpit; behind it a nook of bunks and a galley; then the bed of a farm truck,
// roofed over, with a load gate a side, a hen run, trays of seedlings, a cargo pad and one breech cannon; and in the
// stern the reactor between a workshop and the air plant. Outside the bed a deck a side carries what is lashed to
// her, and the crane. Her hull is plain steel gone to rust, with plates put on wherever something has come through.
// She is drawn in layers (overmap/drafting.ts). Her sprites: tools/scripts/art/make_frontier_settlers_icons.py.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { defineType } from "../../../engine/typetree";
import type { MapJson } from "../../../engine/world";
import { PORT, SHIP_TEMPLATES } from "../../overmap/ships";
import { Draft, at, bulb, light, many, mount, named, o, paper, type Mount, type Obj } from "../../overmap/drafting";
import type { Legend } from "../../overmap/planet_builder";
import { HELM } from "../../overmap/helm";
import { FUEL_PORT } from "../../overmap/engines";
import { shipAccess } from "../access";
import * as FR from "../parts";

const ID = "burdock";
const NAME = "FCV Burdock";
const COLS = 25;
const ROWS = 22;
const A = shipAccess("settlers");

// ---- her areas ----
const AREA = "/area/shuttle/burdock";
defineType(AREA, "/area/shuttle", { name: NAME, blobAllowed: false, ambientsounds: ["sound/ambience/ambitech.ogg", "sound/ambience/ambigen10.ogg"] });
const deck = (id: string, name: string) => {
  defineType(`${AREA}/${id}`, AREA, { name: `${NAME}: ${name}`, canSmoothWithAreas: AREA });
  return `${AREA}/${id}`;
};
const COCKPIT = deck("cockpit", "Cockpit");
const CABIN = deck("cabin", "Cabin");
const BED = deck("bed", "The Bed");
const STERN = deck("engineering", "Engine Room");

// ---- what she is fitted with ----
const ICONS = "icons/vm/space/fr_settlers";
const PATCH = "/obj/structure/sign/hull_patch";
defineType(PATCH, "/obj/structure/sign", { name: "hull patch", desc: "A plate over a hole. The rivets are neat and the plate used to be something else.", icon: ICONS, iconState: "patch_1", buildableSign: 0 });
defineType(`${PATCH}/warning`, PATCH, { desc: "A plate over a hole. It used to be a road sign, and it still means it.", iconState: "patch_2" });
defineType(`${PATCH}/barn`, PATCH, { desc: "A plate over a hole. It used to be part of a barn door.", iconState: "patch_3" });
const BOARD = "/obj/structure/sign/burdock_board";
defineType(BOARD, "/obj/structure/sign", { name: "ship's name board", desc: "FCV BURDOCK, burnt into a plank with a hot iron, and a burr painted beside it. Under that, smaller: 'She holds on to things.'", icon: ICONS, iconState: "burdock_sign", buildableSign: 0 });
const BURR = "/obj/structure/sign/burr";
defineType(BURR, "/obj/structure/sign", { name: "painted burr", desc: "The tender's mark. Somebody has added a tally of landings under it, and somebody else has crossed two of them out.", icon: ICONS, iconState: "burr", buildableSign: 0 });
const HEN = "/obj/item/toy/dash_hen";
defineType(HEN, "/obj/item/toy", { name: "dashboard hen", desc: "A china hen on a spring. She nods at every burn. The pilots say she has never been wrong about a landing, but only because she nods at all of them.", icon: ICONS, iconState: "dash_hen", wClass: 1 });
const LOAD = "/obj/structure/lashed_load";
defineType(LOAD, "/obj/structure", { name: "lashed load", desc: "Something under a green tarpaulin, roped down hard. The knots are better than the tarpaulin.", icon: ICONS, iconState: "lashed_load", anchored: true, density: true, maxIntegrity: 150 });
const CRANE = "/obj/structure/farm_crane";
defineType(CRANE, "/obj/structure", { name: "farm crane", desc: "It lifted hay for thirty years before anybody asked it to lift a reactor. The jib swings in over the load gate. The hook swings wherever it likes.", icon: "icons/vm/space/fr_settlers_big", iconState: "crane", anchored: true, density: true, maxIntegrity: 400, layer: 4.6 });

/** The tug's nose was painted once, barn red, by somebody with a lot of barn paint left */
const PAINTED = "/turf/closed/wall/barn_red";
defineType(PAINTED, "/turf/closed/wall", { name: "painted wall", desc: "Steel under a thick coat of barn red. It has been touched up with whatever red was nearest.", color: "#ff8470", canSmoothWith: ["/turf/closed/wall", "/turf/closed/wall/rust", "/turf/closed/wall/barn_red"] });

// ---- what is written aboard her ----
const ON_THE_DASH = "<b>To whoever has the seat</b><br><br>1. She pulls to port. She has always pulled to port. Lean.<br>2. Say hello to the hen before a burn. It costs nothing.<br>3. Look at the plasma before you look at the view.<br>4. Shut both gates. <b>Then look at both gates.</b><br>5. You are lighter than anyone you will meet out here. That means you can leave. Leave early.<br><br><i>I built half of this ship. The other half was already like that.</i>";
const GUNNER = "<b>The gun.</b> There is one, it points to starboard, and it does not turn. The pilot turns. <i>So talk to the pilot.</i><br><br>Slugs for holes, breachers for bigger holes. Racks are beside it. One person loads, one person sits up here, and nobody stands on the red deck.<br><br>If it comes to shooting we have already made a mistake. Shields up, call the Dandelion, go home.";
const THE_BED = "<b>THE BED: how it works</b><br><br><b>Gates.</b> A button by each. There's a skin of light inside the gate that keeps the air in; walk through it, it doesn't mind. If it goes out, shut the gate and put another up.<br><b>The pad.</b> Four tiles. Goods stand on it to be sold and orders come down on it. Off the pad means ours.<br><b>The hens</b> are crew.<br><b>The seedlings</b> are for whichever world takes us. Water them.<br><b>The crane</b> will lift anything you can get a rope round, once.<br><br>If it isn't tied down, it's yours to find after the burn.";
const STERN_NOTES = "<b>The reactor</b> came out of an ice hauler and is too good for us. Everything else back here is worth less than the thing you'd fix it with.<br><br><b>Shares.</b> There's enough for engines and one other thing. Running: engines and shields. Looking: engines and sensors. Shooting: don't.<br><br><b>Fuel.</b> A port each side, a canister standing on each. Eight thrusters. The fourth from the left is off a different ship and doesn't know it.<br><br><b>If it rattles,</b> that's normal. If it <i>stops</i> rattling, run.";
const FRIDGE = "WHOSE TURN<br><br>Mon: whoever burned the porridge<br>Tue: whoever said it was fine<br>Wed: pilot<br>Thu: <s>pilot</s> hens (eggs)<br>Fri: Candlewick, somebody else's cooking<br>Sat: pilot<br>Sun: nobody, eat an apple";

const blank = " ".repeat(COLS);
const from = (top: number, ...lines: string[]): string[] => [...new Array<string>(top).fill(blank), ...lines, ...new Array<string>(ROWS - top - lines.length).fill(blank)];
const pick = (rows: Record<number, string>): string[] => Array.from({ length: ROWS }, (_, r) => rows[r] ?? blank);
/** A layer drawn by its lines, for pipes and cables */
class Lines {
  private g = Array.from({ length: ROWS }, () => new Array<string>(COLS).fill(" "));
  h(c0: number, c1: number, r: number): this {
    for (let c = c0; c <= c1; c++) this.g[r][c] = "-";
    return this;
  }
  v(c: number, r0: number, r1: number): this {
    for (let r = r0; r <= r1; r++) this.g[r][c] = "-";
    return this;
  }
  dot(c: number, r: number, ch: string): this {
    this.g[r][c] = ch;
    return this;
  }
  rows(): string[] {
    return this.g.map((r) => r.join(""));
  }
}

function burdock(): MapJson {
  const D = Draft.ship(NAME, [
    "........%=GGGGG==........",
    ".......%=ccccccc==.......",
    ".......GcccccccccG.......",
    ".......=ccccccccc%.......",
    ".....===%===C==%====.....",
    "....#%bbbb#sss#kkkk##....",
    "....Gbbbbb%sss#kkkkkG....",
    "....#bbbbb1sss2kkkkk%....",
    "...##%#####wDw###%####...",
    ".xx<lIfffffffffffffff#xx.",
    "xxx#%#fffffffffffffff%xxx",
    "xxxSfffffffffffffffffZxxx",
    "xxxSffffffffpffffffffZxxx",
    "xxxSfffffffffffffffffZxxx",
    "xxx%fffffffffffffffff#xxx",
    "##%#########d######%#####",
    "#oooooo#rrrrrrrrr#aaaaaa#",
    "Goooooo3rrrrrrrrr4aaaaaaG",
    "%oooooo#rrrrrrrrr#aaaaaa#",
    "#oooooo%rrrrrrrrr#aaaaaa%",
    "##HHHH###GGGGGGG%##HHHH##",
    "..EEEe.......i.....EEEE..",
  ]);
  const PLATING = "/turf/open/floor/plating";
  const AIRLESS = "/turf/open/floor/plating/airless";
  const STEEL = "/turf/open/floor/plasteel";
  const DARK = "/turf/open/floor/plasteel/dark";
  const WOOD = "/turf/open/floor/wood";
  const floor = (turf: string, area: string, ...objs: (Obj | Obj[])[]): Legend => ({ turf, area, objs: objs.flat() });
  const door = (type: string, name: string, ...access: number[]): Obj[] => [o(type, access.length ? { name, reqAccess: access } : { name }), "/obj/machinery/door/firedoor"];
  const cycle = (dir: number) => o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir });
  const GLASS = "/obj/effect/spawner/structure/window/reinforced";
  const HEATER: Obj[] = ["/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })];
  const gate = (id: string, name: string): Obj[] => [o("/obj/machinery/door/poddoor/shutters", { id, name }), "/obj/structure/holosign/barrier/atmos"];
  D.lay({
    "#": { turf: "/turf/closed/wall", area: AREA },
    "%": { turf: "/turf/closed/wall/rust", area: AREA },
    "=": { turf: PAINTED, area: AREA },
    G: floor(PLATING, AREA, GLASS),
    c: floor(DARK, COCKPIT),
    C: floor(DARK, COCKPIT, door("/obj/machinery/door/airlock/command/glass", "Cockpit", A.crew)),
    b: floor(WOOD, CABIN),
    s: floor(STEEL, CABIN),
    k: floor("/turf/open/floor/plasteel/cafeteria", CABIN),
    1: floor(WOOD, CABIN, door("/obj/machinery/door/airlock/wood", "Bunks")),
    2: floor(STEEL, CABIN, door("/obj/machinery/door/airlock/public/glass", "Galley")),
    w: floor(PLATING, CABIN, GLASS),
    D: floor(STEEL, CABIN, door("/obj/machinery/door/airlock/mining/glass", "The Bed")),
    f: floor(STEEL, BED),
    p: floor(STEEL, BED, o("/obj/docking_port/mobile", { ...PORT, id: ID, name: NAME })),
    "<": floor(PLATING, BED, o("/obj/machinery/door/airlock/external", { name: "outer hatch", reqAccess: [A.crew] }), cycle(EAST)),
    l: floor(PLATING, BED),
    I: floor(PLATING, BED, o("/obj/machinery/door/airlock/external", { name: "inner hatch", reqAccess: [A.crew] }), cycle(WEST)),
    S: floor(PLATING, BED, gate("burdock_port", "port load gate")),
    Z: floor(PLATING, BED, gate("burdock_starboard", "starboard load gate")),
    // The open decks either side of the bed
    x: floor(AIRLESS, AREA),
    d: floor(DARK, STERN, door("/obj/machinery/door/airlock/engineering/glass", "Engine Room", A.engineering)),
    o: floor(PLATING, STERN),
    r: floor(DARK, STERN),
    a: floor(PLATING, STERN),
    3: floor(PLATING, STERN, door("/obj/machinery/door/airlock/engineering/glass", "Workshop", A.engineering)),
    4: floor(PLATING, STERN, door("/obj/machinery/door/airlock/atmos/glass", "Air and Fuel", A.engineering)),
    H: floor(PLATING, STERN, HEATER),
    i: floor(AIRLESS, STERN),
    // Eight thrusters, and the fourth from the left is off a different ship
    E: floor(AIRLESS, STERN, "/obj/structure/shuttle/engine/propulsion/burst"),
    e: floor(AIRLESS, STERN, o("/obj/structure/shuttle/engine/propulsion/burst", { name: "borrowed burst engine", desc: "It is a hand shorter than the others and a different grey. It was somebody else's.", color: "#d8b48a" })),
  });

  const table = "/obj/structure/table";
  const wood = "/obj/structure/table/wood";
  const steel = "/obj/structure/table/reinforced";
  const rack = "/obj/structure/rack";
  const plant = "/obj/item/twohanded/required/kirbyplants/random";
  const seat = (dir: number, name: string) => o("/obj/structure/chair/comfy/shuttle", { dir, name });
  const crate = (kind: string, name: string, ...objs: Obj[]): Obj[] => [o(`/obj/structure/closet/crate${kind}`, { name }), ...objs];
  const sheets = (type: string, amount: number) => o(type, { amount });

  // ================= the cockpit =================
  D.lay(
    {
      T: o(FR.SENSORS, { dir: SOUTH }),
      H: o(HELM, { dir: SOUTH }),
      t: o(FR.TACTICAL, { dir: SOUTH }),
      n: [table, at(HEN, 0, 8), paper("note taped to the dash", ON_THE_DASH), at("/obj/item/twohanded/binoculars", -6, -2)],
      m: [table, at("/obj/item/reagent_containers/food/drinks/mug/coco", -7, 5), at("/obj/item/radio", 6, 4, { name: "cab radio" }), paper("about the gun", GUNNER)],
      j: [table, at("/obj/item/flashlight/lamp", -4, 8), at("/obj/item/gps", 7, 0), at("/obj/item/pen", -6, -6), at("/obj/item/paper_bin", 2, -4)],
      J: [table, at("/obj/item/storage/fancy/cigarettes", -6, 2), at("/obj/item/lighter", 6, 0), at("/obj/item/toy/cards/deck", 0, 8)],
      "<": seat(NORTH, "spotter's seat"),
      c: seat(NORTH, "pilot's seat"),
      ">": seat(NORTH, "gunner's seat"),
      k: ["/obj/structure/closet/emcloset", "/obj/item/storage/toolbox/emergency"],
      y: plant,
      f: [rack, at("/obj/item/claim_flag/settlers", -5, 2), at("/obj/item/claim_flag/settlers", 5, 2), at("/obj/item/megaphone", 0, -6)],
      s: [rack, at("/obj/item/storage/firstaid/regular", -4, 4), at("/obj/item/extinguisher", 7, 0)],
    },
    from(1, "         JTnHmtj         ", "        k < c > y        ", "        s       f        "),
    "the cockpit",
  );

  // ================= the bunks, the way through and the galley =================
  const bunk = (sheet: string): Obj[] => ["/obj/structure/bed", `/obj/item/bedsheet/${sheet}`];
  D.lay(
    {
      1: bunk("brown"),
      2: bunk("green"),
      3: bunk("rainbow"),
      n: [wood, at("/obj/item/flashlight/lamp/green", -4, 8), at("/obj/item/storage/photo_album", 6, -2, { name: "album: ships I have mended", desc: "Mostly the same ship." })],
      D: ["/obj/structure/dresser"],
      L: [o("/obj/structure/closet/cabinet", { name: "shared wardrobe" }), "/obj/item/clothing/under/colony", "/obj/item/clothing/under/colony", "/obj/item/clothing/shoes/workboots", "/obj/item/clothing/head/hardhat", "/obj/item/storage/backpack/duffelbag"],
      t: [wood, at("/obj/item/instrument/guitar", 0, 6), at("/obj/item/storage/pill_bottle/dice", 6, -6)],
      h: o("/obj/structure/chair/wood/normal", { dir: WEST }),
      // The way through
      u: "/obj/machinery/suit_storage_unit/standard_unit",
      p: plant,
      // The galley
      F: [o("/obj/structure/closet/crate/freezer", { name: "cold box" }), ...many("/obj/item/reagent_containers/food/snacks/grown/apple", 4), ...many("/obj/item/reagent_containers/food/snacks/grown/potato", 6), "/obj/item/storage/fancy/egg_box", "/obj/item/reagent_containers/food/condiment/milk"],
      M: [table, at("/obj/machinery/microwave", 0, 5)],
      C: [table, at("/obj/item/kitchen/knife", 7, 2), at("/obj/item/kitchen/rollingpin", -5, 6), at("/obj/item/reagent_containers/food/condiment/flour", 1, 4)],
      y: "/obj/machinery/deepfryer",
      T: [wood, at("/obj/item/reagent_containers/food/drinks/mug", -6, 6), at("/obj/item/reagent_containers/food/drinks/mug/coco", 6, 2), paper("rota on the galley table", FRIDGE)],
      U: [wood, at("/obj/item/reagent_containers/food/snacks/grown/apple", -4, 6), at("/obj/item/toy/cards/deck", 6, 0)],
      s: "/obj/structure/chair/stool",
    },
    from(5, "      1nL  u p FMCy      ", "     3            sT     ", "     2th          sU     "),
    "the cabin",
  );

  // ================= the bed =================
  const GRASS = "/turf/open/floor/grass";
  // Planks down the middle, as a farm truck's bed has
  D.lay({ w: { turf: WOOD } }, from(10, "        wwwwwwww         ", "        wwwwwwww         ", "        wwwwwwww         ", "        wwwwwwww         ", "        wwwwwwww         "));
  D.lay(
    {
      // Tools and seedlings along the front, to port
      r: [rack, at("/obj/item/shovel/spade", -7, 2), at("/obj/item/cultivator", 0, 2), at("/obj/item/hatchet", 7, 2), "/obj/item/scythe"],
      e: "/obj/machinery/seed_extractor",
      v: o("/obj/machinery/hydroponics/constructable", { name: "seedling tray" }),
      w: named("/obj/structure/reagent_dispensers/watertank", "rain butt", "It has never seen rain. It lives in hope."),
      b: [table, at("/obj/item/reagent_containers/glass/bucket", -5, 4), at("/obj/item/storage/bag/plants", 6, 2), paper("chalked on a board", THE_BED)],
      S: crate("/hydroponics", "seed crate", "/obj/item/seeds/wheat", "/obj/item/seeds/wheat", "/obj/item/seeds/potato", "/obj/item/seeds/potato", "/obj/item/seeds/corn", "/obj/item/seeds/corn", "/obj/item/seeds/apple"),
      a: ["/obj/vehicle/ridden/atv", "/obj/item/key"],
      // The hen run
      g: { turf: GRASS },
      h: { turf: GRASS, objs: ["/mob/living/simple_animal/chicken"] },
      H: { turf: GRASS, objs: crate("/wooden", "nest box", "/obj/item/storage/fancy/egg_box", ...many("/obj/item/reagent_containers/food/snacks/grown/wheat", 4)) },
      // The gun and what feeds it
      G: o(`${FR.GUN}/cannon`, { dir: EAST, name: "the Burdock's gun", desc: "A breech cannon off a scrapped picket, bolted to a tractor's rear axle. 'STAY OFF MY LAND' is painted along the barrel in a careful hand." }),
      1: `${FR.SHELL_RACK}/slug`,
      2: `${FR.SHELL_RACK}/breacher`,
      Q: o(FR.REQUISITIONS, { dir: SOUTH }),
      // What she carries
      B: crate("/large", "building stock", sheets("/obj/item/stack/sheet/metal", 50), sheets("/obj/item/stack/sheet/glass", 50), sheets("/obj/item/stack/sheet/mineral/wood", 50)),
      K: crate("/engineering", "patching kit", sheets("/obj/item/stack/sheet/plasteel", 20), sheets("/obj/item/stack/rods", 50), "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/crowbar/large"),
      O: "/obj/structure/ore_box",
      P: crate("", "prospecting gear", "/obj/item/pickaxe/mini", "/obj/item/pickaxe/mini", "/obj/item/storage/bag/ore", "/obj/item/flashlight/seclite", FR.FIELD_SCANNER),
      A: crate("/internals", "air for four", ...many("/obj/item/tank/internals/oxygen", 4), ...many("/obj/item/clothing/mask/breath", 4)),
      E: ["/obj/structure/closet/crate", ...many("/obj/item/clothing/suit/space/eva", 2), ...many("/obj/item/clothing/head/helmet/space/eva", 2)],
      f: "/obj/structure/closet/firecloset",
    },
    from(9,
      "       reb     Q 12 G    ",
      "               O         ",
      "       a      BK         ",
      "         gHg             ",
      "         ghh             ",
      "    vvvwSghg  PEA fB     ",
    ),
    "the bed",
  );
  // The run is fenced with glass, with a gate to the aisle
  const pane = (dir: number) => o("/obj/structure/window/reinforced", { dir });
  for (const c of [9, 10, 11]) D.put(c, 12, pane(NORTH));
  for (const r of [12, 13, 14]) D.put(9, r, pane(WEST));
  for (const r of [12, 14]) D.put(11, r, pane(EAST));
  D.put(11, 13, o("/obj/machinery/door/window/eastright", { name: "hen run", dir: EAST }));
  for (const [c, r] of [[16, 12], [17, 12], [16, 13], [17, 13]]) D.put(c, r, FR.CARGO_PAD);
  D.put(12, 10, FR.CREW_ARRIVAL).put(13, 10, FR.CREW_ARRIVAL);

  // ================= the open decks: what is lashed to her, and the crane =================
  D.put(2, 13, CRANE);
  for (const [c, r] of [[1, 9], [1, 11], [0, 12], [0, 14], [23, 10], [24, 10], [24, 12], [22, 14], [24, 13]]) D.put(c, r, LOAD, "/obj/effect/turf_decal/bot");
  D.put(1, 14, "/obj/structure/closet/crate/large").put(22, 9, "/obj/structure/ore_box").put(23, 14, "/obj/structure/reagent_dispensers/watertank").put(23, 9, "/obj/structure/reagent_dispensers/fueltank");
  // White line round the edge of each, so that nobody walks off in the dark
  D.stripes("x", D.plan.map((row, r) => (r < 9 || r > 14 ? blank : row.replace(/[^x]/g, " "))), "white");

  // ================= the stern =================
  D.lay(
    {
      // The workshop
      A: "/obj/machinery/autolathe",
      T: ["/obj/structure/closet/toolcloset", "/obj/item/storage/belt/utility/full"],
      b: [steel, at("/obj/item/storage/toolbox/mechanical", -4, 4), at("/obj/item/weldingtool", 8, 0), at("/obj/item/multitool", 6, 8)],
      B: [steel, at("/obj/item/stock_parts/cell/high", -6, 4), at("/obj/item/stack/cable_coil", 6, 0), at("/obj/item/assembly/igniter", 0, -6)],
      c: [steel, at("/obj/machinery/cell_charger", 0, 4)],
      w: "/obj/structure/reagent_dispensers/fueltank",
      k: [rack, at("/obj/item/extinguisher", -6, 2), at("/obj/item/clothing/head/welding", 5, 4), sheets("/obj/item/stack/sheet/metal", 30)],
      s: o("/obj/structure/chair/stool", { name: "milking stool" }),
      j: [rack, at("/obj/item/tank/internals/plasma/full", -6, 2), at("/obj/item/tank/internals/plasma/full", 6, 2), "/obj/item/wrench"],
      P: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
      // The engine room
      L: [o("/obj/structure/closet/secure_closet", { name: "engine locker", reqAccess: [A.engineering], iconState: "eng" }), "/obj/item/clothing/suit/space/hardsuit/engine", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/gloves/color/yellow", "/obj/item/clothing/shoes/magboots"],
      S: o("/obj/machinery/power/smes/engineering", { charge: 2e6 }),
      t: o("/obj/machinery/power/terminal", { dir: NORTH }),
      R: o(FR.REACTOR, { name: "the Burdock's reactor", desc: "It came out of an ice hauler, and it is worth more than the ship round it. A horseshoe is welded to the cage." }),
      G: FR.SHIELD_GENERATOR,
      Y: FR.SENSOR_ARRAY,
      4: o(FR.ENGINEERING, { dir: SOUTH }),
      M: o("/obj/machinery/computer/monitor", { name: "power monitor", dir: SOUTH }),
      n: [steel, at("/obj/item/geiger_counter", -7, 6), at("/obj/item/reagent_containers/food/drinks/mug", 7, 6), paper("read this first", STERN_NOTES)],
      r: "/obj/structure/closet/radiation",
      x: "/obj/structure/closet/firecloset",
      // Air and fuel
      a: "/obj/machinery/portable_atmospherics/canister/air",
      o: "/obj/machinery/portable_atmospherics/canister/oxygen",
      z: "/obj/machinery/portable_atmospherics/scrubber",
      u: "/obj/machinery/suit_storage_unit/engine",
      p: [steel, at("/obj/item/analyzer", -6, 2), at("/obj/item/pipe_dispenser", 4, 2), at("/obj/item/wrench", 0, -6)],
    },
    from(16,
      " ATbBc  LS     4M  uao z ",
      " w s     t              p",
      " k      x   R  G         ",
      " j  P w Yn      r   Pj k ",
    ),
    "the stern",
  );
  D.lay({ P: { turf: "/turf/open/floor/circuit" } }, from(18, "           PPP           ", "           PPP           "));

  // ================= what hangs on her walls =================
  const sign = (type: string, side?: number) => mount(type, "sign", undefined, side);
  const fittings = (side?: number): Record<string, Mount | Mount[]> => ({
    L: light(side),
    l: bulb(side),
    A: mount("/obj/machinery/airalarm/all_access", "alarm", undefined, side),
    F: mount("/obj/machinery/firealarm", "fire", undefined, side),
    P: mount("/obj/machinery/power/apc", "apc", undefined, side),
    X: mount("/obj/structure/extinguisher_cabinet", "cabinet", undefined, side),
    I: mount("/obj/item/radio/intercom", "intercom", { name: "ship's intercom" }, side),
    N: sign(BOARD, side),
    B: sign(BURR, side),
    V: sign("/obj/structure/sign/warning/vacuum/external", side),
    R: sign("/obj/structure/sign/warning/radiation", side),
    Q: sign("/obj/structure/sign/poster/contraband/random", side),
    k: mount("/obj/structure/sink/kitchen", "sink", { name: "galley sink" }, side),
    m: mount("/obj/structure/mirror", "mirror", undefined, side),
    W: mount("/obj/machinery/vending/wallmed", "mirror", undefined, side),
    1: mount("/obj/machinery/button/door", "button", { id: "burdock_port", name: "port load gate" }, side),
    2: mount("/obj/machinery/button/door", "button", { id: "burdock_starboard", name: "starboard load gate" }, side),
  });
  D.hang(fittings(), pick({
    5: "       L        L W      ",
    9: "      LIN A   P L F      ",
    16: "   L  F  RAL FPX   L  F  ",
  }), "the fittings on north walls");
  D.hang(fittings(SOUTH), pick({
    3: "         LAP FL          ",
    7: "      L        I L       ",
    14: "    LI  X       LAQ L    ",
    19: "  l   l           l l    ",
  }), "the fittings on south walls");
  D.hang(fittings(WEST), new Lines().dot(11, 5, "l").dot(11, 6, "A").dot(5, 7, "Q").dot(4, 10 + 4, "1").dot(1, 18, "l").rows(), "the fittings on west walls");
  D.hang(fittings(EAST), new Lines().dot(13, 6, "P").dot(13, 5, "B").dot(9, 5, "m").dot(19, 7, "Q").dot(20, 14, "2").dot(20, 10, "V").dot(16, 18, "L").dot(23, 18, "A").dot(6, 18, "A").dot(16, 19, "I").rows(), "the fittings on east walls");
  // Where she has been holed, and what was put over it
  const patches: [number, number, string][] = [[8, 0, ""], [17, 3, "/warning"], [5, 4, "/barn"], [21, 7, ""], [3, 10, ""], [21, 10, "/barn"], [21, 14, "/warning"], [0, 18, "/barn"], [24, 19, ""], [2, 15, "/warning"], [20, 15, ""], [7, 19, ""]];
  for (const [c, r, kind] of patches) D.put(c, r, `${PATCH}${kind}`);

  // ================= the marks on her decks =================
  D.stripes("s", pick({ 11: "    ss             ss    ", 12: "    ss             ss    ", 13: "    ss             ss    " }));
  D.stripes("s", pick({ 12: "                ss       ", 13: "                ss       " }), "white");
  D.stripes("s", pick({ 9: "                   ss    ", 10: "                   ss    " }), "red");
  D.stripes("s", from(18, "           sss           ", "           sss           "));
  D.stripes("s", pick({ 19: "    s               s    " }));
  D.decal("b", pick({ 10: "               b         ", 11: "       b      bb         ", 14: "        b     bbb  b     " }), "/obj/effect/turf_decal/bot");
  D.trim("k", "green").trim("c", "red").trim("r", "yellow");
  // She is a working ship, and nobody has mopped since the last landing
  D.decal("d", from(5, "            d            ", "                 d       ", "           d             ", blank, "        d     d          ", "      d    d       d     ", "       d    d     d      ", "     d  d   d     d      ", "      d      d d    d    ", "            d       d    ", blank, "    d      d         d   ", "     d    d   d    d     ", "  d d         d      d   ", "     d    d            d "), "/obj/effect/decal/cleanable/dirt");
  D.decal("o", from(9, blank, "          o              ", "              o          ", blank, blank, blank, blank, blank, "    o                    ", "      o                  "), "/obj/effect/decal/cleanable/oil");

  // ================= her power =================
  D.cables(new Lines().h(9, 12, 18).dot(9, 17, "-").h(9, 14, 16).v(12, 3, 16).h(11, 12, 3).dot(13, 6, "-").h(12, 14, 9).rows());

  // ================= her air =================
  const VENT = "/obj/machinery/atmospherics/components/unary/vent_pump/on";
  const SCRUBBER = "/obj/machinery/atmospherics/components/unary/vent_scrubber/on/layer1";
  D.pipes(new Lines().h(21, 22, 18).dot(23, 18, "T").dot(22, 19, "T").rows(), { T: "/obj/machinery/atmospherics/components/unary/tank/air" }, { visible: true });
  D.put(21, 18, "/obj/machinery/meter").put(20, 18, o("/obj/machinery/atmospherics/components/binary/pump/on", { dir: WEST, name: "air to main" }));
  D.pipes(
    new Lines()
      .h(11, 19, 18).v(11, 3, 18)
      .dot(10, 3, "v").h(8, 10, 6).dot(7, 6, "v").dot(12, 7, "v").h(12, 16, 6).dot(17, 6, "v")
      .h(7, 10, 11).dot(6, 11, "v").h(12, 18, 11).dot(19, 11, "v")
      .dot(10, 17, "v").h(5, 10, 18).dot(4, 18, "v").dot(19, 17, "v")
      .rows(),
    { v: VENT },
  );
  const before = new Set<unknown>();
  for (const list of D.g.objs.values()) for (const a of list) before.add(a);
  D.pipes(
    new Lines()
      .v(13, 3, 20).dot(13, 21, "O")
      .dot(14, 3, "s").h(9, 12, 5).dot(8, 5, "s").h(14, 15, 7).dot(16, 7, "s").dot(12, 6, "s")
      .h(8, 12, 10).dot(7, 10, "s").h(14, 17, 10).dot(18, 10, "s")
      .dot(14, 17, "s").h(6, 12, 17).dot(5, 17, "s").h(14, 21, 16).dot(22, 16, "s")
      .rows(),
    { s: SCRUBBER, O: "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer1" },
    { colour: "scrubbers" },
  );
  for (const list of D.g.objs.values()) for (const a of list) if (!before.has(a) && a.type.startsWith("/obj/machinery/atmospherics/pipe/")) a.type += "/layer1";

  D.put(10, 9, o(FR.ASSAY_BENCH, { name: "assay bench", desc: "It was a butcher's block. The lenses came later, and the block has never quite got over it." })).put(15, 3, FR.SIGNAL_RACK);
  return D.toMap();
}
SHIP_TEMPLATES[ID] = burdock;
