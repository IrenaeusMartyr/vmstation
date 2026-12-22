// Achene, the Dandelion's hauler (a departure, docs/2026-12-21-frontier.md): 15 by 18, bow to the north. The achene is
// the hard little fruit at the bottom of a dandelion's umbrella: the part with everything in it. She is a farm lorry
// that has been taught to fly. The cab sits forward to port, in tractor green; beside it is an open porch with a hay
// crane, for what is lashed on outside; behind both is the deck, with four pads under a travelling hoist, a town in
// crates tied down beside them, and two goats. Her stern is split, an engine pod a side, and the ramp comes down
// between them.
//
// She is drawn in layers (overmap/drafting.ts). Her sprites: tools/scripts/art/make_frontier_landers_icons.py.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { defineType } from "../../../engine/typetree";
import { world, type MapJson } from "../../../engine/world";
import { Structure } from "../../objects/structures";
import { pick } from "../../util";
import { HELM } from "../../overmap/helm";
import { FUEL_PORT } from "../../overmap/engines";
import { PORT, SHIP_TEMPLATES } from "../../overmap/ships";
import { Draft, at, many, mount, named, o, paper, type Obj } from "../../overmap/drafting";
import type { Legend } from "../../overmap/planet_builder";
import { shipAccess } from "../access";
import * as FR from "../parts";
import { LANDER_ICONS, PATCHES, STRAPS, landerSign } from "./pappus";
import { F, HEATER, Rooms, TANK, VENT, pipe, rack, scrubberPipes, seat, sheets, table } from "./perihelion";

const ID = "lander_achene";
const NAME = "Achene";
const A = shipAccess("settlers");

// ---- her areas ----
const AREA = "/area/shuttle/lander_achene";
defineType(AREA, "/area/shuttle", { name: NAME, requiresPower: true, blobAllowed: false, canSmoothWithAreas: AREA });
const deck = (id: string, name: string) => {
  defineType(`${AREA}/${id}`, AREA, { name: `${NAME}: ${name}`, canSmoothWithAreas: AREA });
  return `${AREA}/${id}`;
};
const CAB = deck("cab", "Cab");
const HOLD = deck("deck", "The Deck");
const STERN = deck("engineering", "Engine Pods");

// ---- what she is fitted with ----
const RAMP = "/obj/effect/turf_decal/lander_ramp";
for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) defineType(`${RAMP}/r${r}c${c}`, "/obj/effect/turf_decal", { icon: LANDER_ICONS, iconState: `ramp_${r}_${c}` });
const TIE = "/obj/effect/turf_decal/lander_tie_down";
defineType(TIE, "/obj/effect/turf_decal", { icon: LANDER_ICONS, iconState: "tie_down" });
/** The hoist runs over the deck, above whoever is standing there */
const BEAM = "/obj/structure/lander_beam";
defineType(BEAM, "/obj/structure", { name: "hoist girder", desc: "It runs the width of the deck, on a rail along each wall. Mind your head. Then mind it again on the way back.", icon: LANDER_ICONS, iconState: "beam_m", anchored: true, density: false, layer: 5.2, mouseOpacity: 0, maxIntegrity: 400 });
defineType(`${BEAM}/port`, BEAM, { iconState: "beam_l" });
defineType(`${BEAM}/starboard`, BEAM, { iconState: "beam_r" });
defineType(`${BEAM}/hoist`, BEAM, { name: "travelling hoist", desc: "Three falls of chain and a hook. It has lifted a well-head, a chapel roof and, for a bet, the Burdock's cook.", iconState: "hoist", mouseOpacity: 1 });
const TROUGH = "/obj/structure/reagent_dispensers/watertank/lander_trough";
defineType(TROUGH, "/obj/structure/reagent_dispensers/watertank", { name: "goats' trough", desc: "Half an oil drum. There are teeth marks in the rim, which is steel.", icon: LANDER_ICONS, iconState: "trough" });
const BATH = "/obj/structure/lander_tin_bath";
defineType(BATH, "/obj/structure", { name: "tin bath", desc: "Full of what people said they could manage without: a clock, a lampshade, somebody's good ladle. It has come down on every trip so far.", icon: LANDER_ICONS, iconState: "tin_bath", anchored: false, density: true, maxIntegrity: 120 });
const DOOR = "/obj/structure/lander_front_door";
defineType(DOOR, "/obj/structure", { name: "front door", desc: "Number 1. It goes up first, before the walls. It doesn't keep anything out yet, but people wipe their feet.", icon: LANDER_ICONS, iconState: "front_door", anchored: false, density: true, maxIntegrity: 150 });
/** Somebody always knocks */
class FrontDoor extends Structure {
  override type = DOOR;
  override anchored = false;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.rested) return true;
    this.rested = world.time + 30;
    this.playSound("sound/effects/glassknock.ogg", 40, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} knocks at the front door.</span>`, `<span class='notice'>You knock. ${pick(["Nobody is in yet.", "You wait a polite length of time.", "You could walk round it. You find that you don't want to.", "Something bleats, but not from inside."])}</span>`);
    return true;
  }
}
registerType(DOOR, FrontDoor);
const PEN_SIGN = landerSign("pen_sign", "pen sign", "GOATS. The exclamation mark was added later. The corner was removed later still.");
const BOARD = landerSign("board_achene", "ship's name board", "ACHENE, on a tailboard. Under it, small: 'The part with everything in it.'");
const MARK = landerSign("seed_achene", "painted seed", "The bottom half of a dandelion seed, brown on green. The other half is painted on the Pappus, where it has a better view.");

// ---- what is written aboard her ----
const DASH = "<b>To whoever is driving</b><br><br>1. She is not a ship. She is a lorry that falls slowly.<br>2. Four thrusters, two a side. If she pulls, one side is hungry: there is a fuel port in <i>each</i> pod.<br>3. Set her down with room <b>behind</b>. The ramp needs it, and so do I.<br>4. Porch gate, tail gate, both shut, before you lift. Lean out and <b>look</b>. The buttons lie.<br>5. A load that is heavier than you were told is normal. A load that is <i>lighter</i> has got out.<br><br><i>No guns. If somebody wants what we are carrying, they are welcome to carry it.</i>";
const LEDGER = "<b>ONE TOWN, IN PIECES</b><br><br><b>First trip:</b> floors, walls, a door. People will stand in a field quite happily if there is a door in it.<br><b>Second trip:</b> the generator, the lamps, the solar kit.<br><b>Third trip:</b> seed. Then spades. We did it the other way round once and got a very tidy field of nothing.<br><b>Fourth trip:</b> goats. Not before there is a fence. <b>Not before there is a fence.</b><br><b>Fifth trip:</b> whatever they said they could manage without.<br><br>Four pads. What stands on them can be sold, and what is ordered comes down on them, so <u>nobody parks a goat there</u> again. It took three days to buy Alderman back, and he had gone up.";
const TIES = "<b>Tying down</b><br><br>Two straps, crossed. A ring at each corner. Pull until it sings, then one more.<br><br>If you can move it with your hand, the ship can move it with yours.<br><br>Anything on the porch is <i>outside</i>. It will be cold, it will have no air, and it will arrive before you do if the knot is bad.";
const GOATS = "<b>THE GOATS</b><br><br><b>Alderman</b> (the one looking at you). Does not like hats.<br><b>The Clerk</b> (the one eating). Likes hats.<br><br>Water twice a day. Hay when they shout. They count as crew for the purposes of air, and as cargo for the purposes of blame.<br><br>They will not hurt you unless you start it. Alderman's idea of starting it is <i>broad</i>.";
const PODS = "<b>PORT POD:</b> reactor, dish, fuel.<br><b>STARBOARD POD:</b> air, shields, fuel.<br><br>To get from one to the other you walk across the deck, past the goats, with whatever you need in your hands. <i>Whoever drew her had never met a goat.</i><br><br>The reactor is sealed and wants nothing. The canisters stand on the fuel ports: wrench them down before a long day.<br><br>The shield generator is out of the same museum as the Pappus's. Ours still had the rope round it.";

function achene(): MapJson {
  const D = Draft.ship(NAME, [
    ".gGGGGg........",
    "gGccccGgxx.....",
    "gccccccgxxxx...",
    "Gccccccgxxxxx..",
    "%gwDwgg%#SSS###",
    "#ffffsssssffff#",
    "%ffffsssssffffG",
    "#ffffsssssffff%",
    "#eeefsssssffffG",
    "#eeefsssssff###",
    "%eeefsssssffIl<",
    "#ffffsssssff#%#",
    "##3#%TTTTT#4###",
    "#ooo#vvvvv%aaa#",
    "Gooo#vvvvv#aaaG",
    "%ooo%vvvvv#aaa%",
    "##HH#vvvvv#HH##",
    ".iEE.vvvvv.EE..",
  ]);
  const R = new Rooms(D, NAME);
  const PLATING = "/turf/open/floor/plating";
  const AIRLESS = "/turf/open/floor/plating/airless";
  const STEEL = "/turf/open/floor/plasteel";
  const floor = (turf: string, area: string, ...objs: (Obj | Obj[])[]): Legend => ({ turf, area, objs: objs.flat() });
  const door = (type: string, name: string, ...access: number[]): Obj[] => [o(`/obj/machinery/door/airlock/${type}`, access.length ? { name, reqAccess: access } : { name }), "/obj/machinery/door/firedoor"];
  const lock = (name: string, inward: number): Obj[] => [o("/obj/machinery/door/airlock/external", { name, reqAccess: [A.crew] }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: inward })];
  const gate = (id: string, name: string): Obj[] => [o("/obj/machinery/door/poddoor/shutters", { id, name }), "/obj/structure/holosign/barrier/atmos"];
  const GLASS = "/obj/effect/spawner/structure/window/reinforced";
  D.lay({
    "#": { turf: "/turf/closed/wall", area: AREA },
    "%": { turf: "/turf/closed/wall/rust", area: AREA },
    g: { turf: "/turf/closed/wall/mineral/titanium", turfVars: { name: "tractor-green wall", desc: "Steel in the green that tractors are. It came in one size of tin, and there was a lot of ship left when it ran out.", color: "#8fd06c" }, area: AREA },
    G: floor(PLATING, AREA, GLASS),
    w: floor(PLATING, CAB, GLASS),
    c: floor("/turf/open/floor/plasteel/dark", CAB),
    D: floor("/turf/open/floor/plasteel/dark", CAB, door("mining/glass", "Cab", A.crew)),
    x: floor(AIRLESS, AREA),
    f: floor(PLATING, HOLD),
    s: floor(STEEL, HOLD),
    e: floor("/turf/open/floor/grass", HOLD),
    S: floor(PLATING, HOLD, gate("achene_porch", "porch gate")),
    T: floor(PLATING, HOLD, gate("achene_tail", "tail gate")),
    v: floor(AIRLESS, AREA),
    I: floor(PLATING, HOLD, lock("inner hatch", EAST)),
    l: floor(PLATING, HOLD),
    "<": floor(PLATING, HOLD, lock("outer hatch", WEST), o("/obj/docking_port/mobile", { ...PORT, id: ID, name: NAME })),
    3: floor(PLATING, STERN, door("engineering/glass", "Port Pod", A.engineering)),
    4: floor(PLATING, STERN, door("engineering/glass", "Starboard Pod", A.engineering)),
    o: floor(PLATING, STERN),
    a: floor(PLATING, STERN),
    H: floor(PLATING, STERN, HEATER),
    E: floor(AIRLESS, STERN, "/obj/structure/shuttle/engine/propulsion/burst"),
    i: floor(AIRLESS, STERN),
  });
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) D.put(5 + c, 13 + r, `${RAMP}/r${r}c${c}`);
  D.trim("c", "green");

  const crate = (kind: string, name: string, ...objs: Obj[]): Obj[] => [o(`/obj/structure/closet/crate${kind}`, { name }), ...objs];
  R.room("the cab", 1, 1, {
    T: o(FR.SENSORS, { dir: SOUTH }), H: o(HELM, { dir: SOUTH }), E: o(FR.ENGINEERING, { dir: SOUTH }), t: o(FR.TACTICAL, { dir: SOUTH }),
    n: [table, at("/obj/item/radio", -6, 6, { name: "cab radio" }), paper("to whoever is driving", DASH)],
    m: [table, at("/obj/item/storage/firstaid/regular", -3, 6), at("/obj/item/reagent_containers/food/drinks/mug/coco", 8, 0)],
    "<": seat(NORTH, "mate's seat"), c: seat(NORTH, "driver's seat"), ">": seat(NORTH, "engineer's seat"),
    b: [named("/obj/structure/bed", "driver's bunk", "Behind the seats, as in any lorry. There is a photograph of a different lorry over the pillow."), "/obj/item/bedsheet/green"],
    x: ["/obj/structure/closet/emcloset", "/obj/item/storage/toolbox/emergency"],
  }, " THEt ", "n<c> m", "b    x");

  // ================= the deck =================
  const load = (...objs: Obj[]): Obj[] => [TIE, ...objs];
  R.room("the deck", 1, 5, {
    // Seed, by the cab, where it is warm
    s: crate("/hydroponics", "seed box: things to eat", ...many("/obj/item/seeds/wheat", 3), ...many("/obj/item/seeds/potato", 3), ...many("/obj/item/seeds/corn", 2), "/obj/item/seeds/carrot", "/obj/item/seeds/tomato"),
    S: crate("/hydroponics", "seed box: things to look at", "/obj/item/seeds/sunflower", "/obj/item/seeds/poppy", "/obj/item/seeds/apple", "/obj/item/seeds/apple", "/obj/item/seeds/tower"),
    r: [rack, at("/obj/item/shovel/spade", -7, 2), at("/obj/item/cultivator", 0, 2), at("/obj/item/hatchet", 7, 2), "/obj/item/storage/bag/plants"],
    Q: o(FR.REQUISITIONS, { dir: SOUTH }),
    l: [table, at("/obj/item/clipboard", -7, 5), paper("one town, in pieces", LEDGER)],
    // The pen
    a: o("/mob/living/simple_animal/hostile/retaliate/goat", { name: "Alderman", desc: "A goat. He has held the position for six years, unopposed." }),
    k: o("/mob/living/simple_animal/hostile/retaliate/goat", { name: "the Clerk", desc: "A goat. She is eating the minutes." }),
    w: TROUGH, h: [o("/obj/structure/closet/crate/wooden", { name: "hay box" }), ...many("/obj/item/reagent_containers/food/snacks/grown/wheat", 5), paper("the goats", GOATS)],
    // What is tied down
    1: load(o("/obj/structure/closet/crate/large", { name: "four walls and a roof" }), sheets("/obj/item/stack/sheet/metal", 50), sheets("/obj/item/stack/sheet/metal", 50), sheets("/obj/item/stack/sheet/glass", 50), sheets("/obj/item/stack/rods", 50), sheets("/obj/item/stack/sheet/mineral/wood", 50)),
    2: load(o("/obj/machinery/power/port_gen/pacman", { name: "town generator", desc: "It runs on plasma sheets, and it has never once been the thing that went wrong. Undo the straps before you ask it to come with you.", anchored: false })),
    3: load(...crate("/engineering", "solar kit", ...many("/obj/item/solar_assembly", 6), sheets("/obj/item/stack/sheet/glass", 30), "/obj/item/electronics/tracker", "/obj/item/circuitboard/computer/solar_control", ...many("/obj/item/stack/cable_coil", 2), sheets("/obj/item/stack/sheet/mineral/plasma", 15))),
    4: load(...crate("/engineering", "doors, lamps and what goes in walls", ...many("/obj/item/electronics/airlock", 2), "/obj/item/electronics/apc", "/obj/item/electronics/airalarm", "/obj/item/stock_parts/cell/high", ...many("/obj/item/wallframe/light_fixture", 3), "/obj/item/wallframe/apc", "/obj/item/storage/box/lights/mixed", "/obj/item/storage/toolbox/mechanical")),
    g: FR.CARGO_PAD, "<": seat(WEST, "loader's seat"),
    B: BATH, D: DOOR,
    f: "/obj/structure/closet/firecloset",
    v: ["/obj/vehicle/ridden/atv", "/obj/item/key"],
    W: "/obj/structure/reagent_dispensers/fueltank",
    y: [rack, at("/obj/item/stack/cable_coil", -5, 3), at("/obj/item/crowbar/large", 5, 2), at("/obj/item/clothing/head/hardhat", -4, -5), paper("tying down", TIES)],
    u: "/obj/machinery/suit_storage_unit/standard_unit",
    e: [o("/obj/structure/closet", { name: "suits and boots" }), "/obj/item/clothing/suit/space/eva", "/obj/item/clothing/head/helmet/space/eva", "/obj/item/clothing/shoes/magboots", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/breath"],
    o: "/obj/structure/tank_dispenser/oxygen", F: [rack, at("/obj/item/claim_flag/settlers", -5, 2), at("/obj/item/claim_flag/settlers", 4, 2), at("/obj/item/extinguisher", 0, -5)],
  },
    "s  QlyW     f",
    "S     gg  1 <",
    "r     gg  2 <",
    " a B     D34<",
    "w k       v  ",
    "h  o         ",
    "u  F     e   ",
  );
  // Greenhouse glass round the pen, and a gate
  const pane = (dir: number) => o("/obj/structure/window/reinforced", { dir, name: "pen glass", desc: "Out of a greenhouse. The goats can see through it, and they take notes." });
  for (const c of [1, 2, 3]) D.put(c, 8, pane(NORTH)).put(c, 10, pane(SOUTH));
  for (const r of [8, 10]) D.put(3, r, pane(EAST));
  D.put(3, 9, o("/obj/machinery/door/window/eastright", { name: "pen gate", dir: EAST }));
  // The hoist, over the pads
  for (let c = 1; c <= 13; c++) D.put(c, 7, c === 1 ? `${BEAM}/port` : c === 13 ? `${BEAM}/starboard` : c === 8 ? `${BEAM}/hoist` : BEAM);

  // Room on the lane for one more, and fencing, which goes down before the goats do
  D.put(9, 10, TIE).put(5, 10, TIE, o("/obj/structure/closet/crate/large", { name: "a fence", desc: "It says NOT BEFORE on it, twice. You'll need a crowbar to get it open, and you should do that first." }), sheets("/obj/item/stack/sheet/mineral/wood", 50), sheets("/obj/item/stack/rods", 50)).put(7, 9, "/obj/machinery/light/floor");

  // ================= the porch: what is lashed on outside, and the hay crane =================
  D.put(8, 3, o("/obj/structure/farm_crane", { name: "hay crane", desc: "The Burdock has the other one. They were a pair, and stood either side of a barn door. When this one is oiled, that one stops squeaking." }));
  for (const [c, r] of [[8, 1], [11, 2], [12, 3]]) D.put(c, r, "/obj/structure/lashed_load", "/obj/effect/turf_decal/bot");
  D.put(9, 1, "/obj/structure/ore_box");
  D.stripes("x", D.plan.map((row) => row.replace(/[^x]/g, " ")), "white");

  // ================= the pods =================
  R.room("the port pod", 1, 13, {
    R: o(FR.REACTOR, { name: "the Achene's reactor", desc: "A sealed unit, in a cage made from a cattle crush. It is the only thing aboard that nobody has ever had to hit." }),
    a: FR.SENSOR_ARRAY,
    P: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
    L: [o("/obj/structure/closet/toolcloset", { name: "pod locker" }), "/obj/item/storage/belt/utility/full", "/obj/item/clothing/gloves/color/yellow", "/obj/item/clothing/head/welding", "/obj/item/weldingtool/largetank", paper("the two pods", PODS)],
  }, "   ", " R ", "aLP");
  R.room("the starboard pod", 11, 13, {
    G: o(FR.SHIELD_GENERATOR, { desc: "It hums at a pitch you feel in your teeth. A length of red velvet rope is still tied round the base." }),
    P: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"], o: "/obj/machinery/portable_atmospherics/canister/oxygen", c: "/obj/structure/closet/radiation",
  }, "   ", " Gc", " Po");

  // ================= the marks on her decks =================
  R.stripes("", 5, 5, "xxxxx", "xxxxx", "xxxxx", "xxxxx", "xxxxx", "xxxxx", "xxxxx").stripes("white", 7, 6, "xx", "xx").stripes("", 9, 5, "xxx").stripes("", 13, 10, "x");
  R.stripes("", 2, 14, "x").stripes("", 12, 14, "x").stripes("", 3, 15, "x").stripes("", 12, 15, "x");
  R.mark("/obj/effect/turf_decal/arrows", { dir: SOUTH }, 7, 10, "x", "x").mark("/obj/effect/turf_decal/bot", undefined, 11, 9, "x");
  R.mark("/obj/effect/decal/cleanable/dirt", undefined, 1, 5, " x   x  x x  ", "  x       x ", " x x x   x   ", "   x x x     ", "     x x x x ", "    x  x    ", " x  x x x x ");
  R.mark("/obj/effect/decal/cleanable/oil", undefined, 6, 10, "  x", "x").mark("/obj/effect/decal/cleanable/oil", undefined, 3, 14, "x");

  // ================= what hangs on her walls =================
  R.hang(F.light, SOUTH, [1, 3], [5, 3], [10, 11], [1, 11]).hang(F.light, NORTH, [2, 5], [6, 5], [13, 5]).hang(F.light, SOUTH, [13, 8]).hang(F.bulb, NORTH, [13, 10], [3, 13], [13, 13]).hang(F.bulb, WEST, [1, 15], [11, 15], [1, 7]);
  R.hang(F.apc, WEST, [1, 2], [1, 11]).hang(F.apc, EAST, [3, 13]).hang(F.alarm, EAST, [6, 2], [11, 11]).hang(F.alarm, WEST, [1, 13], [11, 14]);
  R.hang(F.fire, SOUTH, [6, 3]).hang(F.fire, WEST, [1, 5]).hang(F.intercom, SOUTH, [5, 3], [10, 11]).hang(F.cabinet, SOUTH, [12, 8], [1, 11]);
  R.hang(F.sign(STRAPS), EAST, [13, 5], [13, 7]).hang(F.sign(PEN_SIGN), WEST, [1, 9]).hang(F.sign(BOARD), NORTH, [7, 5]).hang(F.sign("/obj/structure/sign/warning/vacuum/external"), NORTH, [12, 5]).hang(F.sign("/obj/structure/sign/warning/radiation"), SOUTH, [3, 11]);
  R.hang((s) => mount("/obj/machinery/button/door", "button", { id: "achene_porch", name: "porch gate" }, s), NORTH, [8, 5]);
  R.hang((s) => mount("/obj/machinery/button/door", "button", { id: "achene_tail", name: "tail gate" }, s), SOUTH, [4, 11]);
  D.put(7, 1, MARK).put(0, 7, PATCHES.boards).put(14, 13, PATCHES.plate).put(0, 15, PATCHES.tin).put(14, 9, PATCHES.tray).put(10, 15, PATCHES.tin);

  // ================= her power and her air =================
  D.cables(pipe(D).v(2, 11, 14).h(1, 3, 11).h(2, 3, 13).v(3, 2, 11).h(1, 3, 2).rows());
  D.pipes(
    pipe(D).h(11, 12, 13).v(11, 6, 13).h(4, 11, 9).v(4, 4, 13).dot("T", [13, 13]).dot("v", [4, 3], [5, 8], [11, 5], [3, 13], [11, 14]).rows(),
    { v: VENT, T: TANK },
  );
  scrubberPipes(D, pipe(D).v(5, 4, 11).h(1, 12, 11).v(1, 11, 16).dot("-", [12, 12]).dot("O", [1, 17]).dot("s", [5, 3], [6, 9], [2, 13], [10, 10], [12, 13]).rows());
  return D.toMap();
}
SHIP_TEMPLATES[ID] = achene;
