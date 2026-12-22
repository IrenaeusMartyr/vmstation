// Pappus, the Dandelion's people carrier (a departure, docs/2026-12-21-frontier.md): 15 by 19, bow to the north. The
// pappus is the white umbrella a dandelion seed comes down under, and she is drawn as one: a round crown with everybody
// in it, tapering to a stem with three thrusters on the end. Inside is the assembly hall of the town the settlers left,
// as much of it as would fit: its pews, its stove, its bell and the carpet down the middle. A doctor's corner and a
// store of flags and hand tools are behind it, and the engine room is behind those. People leave by the porch hatch to
// port, or one lock at a time to starboard.
//
// She is drawn in layers (overmap/drafting.ts). Her sprites: tools/scripts/art/make_frontier_landers_icons.py.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { defineType } from "../../../engine/typetree";
import { world, type MapJson } from "../../../engine/world";
import { Structure } from "../../objects/structures";
import { HELM } from "../../overmap/helm";
import { FUEL_PORT } from "../../overmap/engines";
import { PORT, SHIP_TEMPLATES } from "../../overmap/ships";
import { Draft, at, many, mount, named, o, paper, type Obj } from "../../overmap/drafting";
import type { Legend } from "../../overmap/planet_builder";
import { shipAccess } from "../access";
import * as FR from "../parts";
import { F, HEATER, Rooms, TANK, VENT, comp, pipe, plant, rack, scrubberPipes, seat, sheets, table, wood } from "./perihelion";

const ID = "lander_pappus";
const NAME = "Pappus";
const A = shipAccess("settlers");

// ---- her areas ----
const AREA = "/area/shuttle/lander_pappus";
defineType(AREA, "/area/shuttle", { name: NAME, requiresPower: true, blobAllowed: false, canSmoothWithAreas: AREA });
const deck = (id: string, name: string) => {
  defineType(`${AREA}/${id}`, AREA, { name: `${NAME}: ${name}`, canSmoothWithAreas: AREA });
  return `${AREA}/${id}`;
};
const COCKPIT = deck("cockpit", "Cockpit");
const HALL = deck("hall", "The Hall");
const DOCTOR = deck("doctor", "Doctor's Corner");
const STERN = deck("engineering", "Engine Room");

// ---- what both landers are fitted with ----
export const LANDER_ICONS = "icons/vm/space/landers";
const fixture = (id: string, name: string, desc: string, vars: Record<string, unknown> = {}) => {
  const type = `/obj/structure/lander_${id}`;
  defineType(type, "/obj/structure", { name, desc, icon: LANDER_ICONS, iconState: id, anchored: true, density: true, maxIntegrity: 200, ...vars });
  return type;
};
export const landerSign = (id: string, name: string, desc: string) => {
  const type = `/obj/structure/sign/lander_${id}`;
  defineType(type, "/obj/structure/sign", { name, desc, icon: LANDER_ICONS, iconState: id, buildableSign: 0 });
  return type;
};
export const STRAPS = landerSign("straps", "crash straps", "Two straps and a buckle on a rail, for whoever didn't get a seat. Put an arm through each and think about something else.");
export const PATCHES = {
  tray: landerSign("patch_tray", "hull patch", "A plate over a hole. It is a tea tray, and a good one."),
  boards: landerSign("patch_boards", "hull patch", "Boards over a plate over a hole. They were the back of a pew. Somebody has cut their initials in one, a long time ago and a long way away."),
  plate: landerSign("patch_plate", "hull patch", "A plate over a hole. It was a tractor's bonnet, and it has kept half the maker's name."),
  tin: landerSign("patch_tin", "hull patch", "A plate over a hole, and a smaller plate over the hole in that."),
};

const BELL = fixture("bell", "hall bell", "It called people to meetings for a hundred and ten years, and never once got them there on time. Now it is rung when she is about to land. Everybody is always on time for that.");
/** Rung by hand: anybody in the ship hears it */
class HallBell extends Structure {
  override type = BELL;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.rested) return true;
    this.rested = world.time + 60;
    this.flick("bell_ring");
    this.playSound("sound/effects/gong.ogg", 45, false, 8);
    user.visibleMessage(`<span class='notice'>${e(user.name)} rings the hall bell.</span>`, "<span class='notice'>You ring the hall bell. Along the pews, people reach for their straps without knowing why.</span>");
    return true;
  }
}
registerType(BELL, HallBell);
const STOVE = fixture("stove", "hall stove", "Pot-bellied, black, and bolted to the deck with eight bolts, because the first landing was done with four. The kettle is on. The kettle is always on.", { lightRange: 3, lightPower: 0.8, lightColor: "#ff9a4a" });
const CHUTE = fixture("flag_chute", "flag chute", "Three slots: FLAGS, TOOLS, SEED. You reach in as you go out, and whatever comes to hand is your job.", { density: false });
const SONGS = landerSign("song_board", "song board", "It gave out the numbers of the songs. It gives out landings now: this one, and the last one. The last one has a pink card, because the three came off.");
const DRAWING = landerSign("drawing", "child's drawing", "The Pappus, in crayon, smiling. Everybody is waving. One of them has been waving from slightly under the ship.");
const BOARD = landerSign("board_pappus", "ship's name board", "PAPPUS, on a plank. It is the fluffy part, the board adds, lower down, for those who ask.");
const FOLD = "Folded out of the wall on a pair of hinges, with a lap strap for each person, and a rack for song books that holds sick bags. The seat is worn to the shape of somebody else's grandmother.";
const PEW = "/obj/structure/chair/pew/lander";
defineType(PEW, "/obj/structure/chair/pew", { name: "folding pew", desc: FOLD, icon: LANDER_ICONS, iconState: "pew_m" });
defineType(`${PEW}/port`, PEW, { iconState: "pew_l" });
defineType(`${PEW}/starboard`, PEW, { iconState: "pew_r" });
/** Over everybody's heads, and in nobody's way */
const BUNTING = "/obj/structure/lander_bunting";
defineType(BUNTING, "/obj/structure", { name: "bunting", desc: "From the dance. Nobody has liked to take it down.", icon: LANDER_ICONS, iconState: "bunting_m", anchored: true, density: false, layer: 5.2, mouseOpacity: 0, maxIntegrity: 20 });
defineType(`${BUNTING}/port`, BUNTING, { iconState: "bunting_l" });
defineType(`${BUNTING}/starboard`, BUNTING, { iconState: "bunting_r" });
const MARK = landerSign("seed_pappus", "painted seed", "The top half of a dandelion seed, white on blue. The other half is painted on the Achene. They were done on the same afternoon, with an argument about who got which.");

// ---- what is written aboard her ----
const DASH = "<b>To the pilot</b><br><br>1. Ring for the bell <i>before</i> you start down, not during.<br>2. There are twelve people behind that glass, and they can see your face in it. Arrange your face.<br>3. Three thrusters. Two moles each to set down, twelve each to leave a world. <b>Look at the gauge while you still have a choice.</b><br>4. Porch hatch shut before you lift. The light at the hatch only means somebody has thought about it.<br>5. No guns. If you are shot at, you are in the wrong place: go to a different one.<br><br><i>She handles like a hall. She was one.</i>";
const WORDS = "<center><b>Words before a landing</b></center><br>Good morning. You have been asleep for some time.<br><br>The bump will be the ground. The noise before the bump is normal. The noise after the bump is usually somebody's saucepans.<br><br>When the hatch opens, go down it one behind another. On the way, put a hand in the chute and take what comes. If it is a flag, look for a steel post. If it is a spade, dig where somebody is pointing. If it is seed, wait for the spade.<br><br>You don't have to be brave. You only have to go after the person in front.<br><br><i>(Leave a pause here. Someone always claps.)</i>";
const SEATS = "<b>PEWS</b><br><br>Front, port: the Orchard Street lot.<br>Front, starboard: whoever gets sick. (Bucket.)<br>Back, port: the choir. No singing under thrust.<br>Back, starboard: <s>the choir</s> no. We agreed.<br><br>Pews fold up against the wall when the hall is wanted for a dance. In twelve landings the hall has been wanted for a dance <b>once</b>, and it was very good.";
const DOCTOR_NOTE = "<b>Bringing a sleeper down</b><br><br>They will be cold, thirsty, and certain that it is Tuesday. Agree with them.<br><br><b>1.</b> Roller bed, blanket, one hand on the shoulder.<br><b>2.</b> Water. Then broth. Not the other way about.<br><b>3.</b> Tell them where they are. Then tell them again.<br><b>4.</b> If they ask how long, look it up. Don't guess: one of them did the sum.<br><br>The sleeper bay is for people who are hurt. It is <i>not</i> for people who would rather not get off yet. That is what the back pew is for.";
const ENGINE = "<b>The reactor</b> is a sealed unit. There is nothing to do to it but leave it alone. This is the best thing anybody has ever given me.<br><br><b>Fuel port:</b> aft, by the window onto the heaters. The canister stands on it. Wrench it down before you need it.<br><br><b>Shields:</b> yes, really. Small ones. They came out of a museum, with the card still on. The card said PLEASE DO NOT OPERATE.<br><br>If the lights dip when you raise them, that's the stove's fan. <i>The stove was not in the drawings.</i>";
const TEA = "TEA MONEY<br><br>There is no money yet. Write down what you owe, and when we have invented some we will settle up.<br><br><i>Below, in many hands, four hundred and six cups. One entry is just a drawing of a biscuit.</i>";

function pappus(): MapJson {
  const D = Draft.ship(NAME, [
    "....=GGGGG=....",
    "...=ccccccc=...",
    "..GcccccccccG..",
    ".===wwwDwww===.",
    ".=hhhhkkkhhhh=.",
    "GhhhhhkkkhhhhhG",
    "=hhhhhkkkhhhhh=",
    "ShhhhhkkkhhhhhG",
    "Shhhhhkkkhhhhh=",
    "=owwoodddooo===",
    "Gmmmm2ppppppIl<",
    "=mmmmoppppsss==",
    ".=mmmoppposss=.",
    ".=====oNo=====.",
    "...=rrrrrrr=...",
    "...GrrrrrrrG...",
    "...=rrrrrrr=...",
    "....==HHH==....",
    ".....iEEE......",
  ]);
  const R = new Rooms(D, NAME);
  const PLATING = "/turf/open/floor/plating";
  const AIRLESS = "/turf/open/floor/plating/airless";
  const STEEL = "/turf/open/floor/plasteel";
  const PLANKS = "/turf/open/floor/wood";
  const WHITE = "/turf/open/floor/plasteel/white";
  const floor = (turf: string, area: string, ...objs: (Obj | Obj[])[]): Legend => ({ turf, area, objs: objs.flat() });
  const door = (type: string, name: string, ...access: number[]): Obj[] => [o(`/obj/machinery/door/airlock/${type}`, access.length ? { name, reqAccess: access } : { name }), "/obj/machinery/door/firedoor"];
  const lock = (name: string, inward: number): Obj[] => [o("/obj/machinery/door/airlock/external", { name, reqAccess: [A.crew] }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: inward })];
  D.lay({
    "=": { turf: "/turf/closed/wall/mineral/titanium", turfVars: { name: "whitewashed hull", desc: "Hull plate under eleven coats of whitewash. It is done every spring. There has not been a spring for some time, and it has been done anyway.", color: "#f2dfb6" }, area: AREA },
    o: { turf: "/turf/closed/wall/mineral/wood", turfVars: { name: "panelled wall", desc: "The hall's own panelling, cut down to fit. The darker squares are where the pictures were." }, area: AREA },
    G: floor(PLATING, AREA, "/obj/effect/spawner/structure/window/shuttle"),
    w: floor(PLATING, AREA, "/obj/effect/spawner/structure/window/reinforced"),
    c: floor("/turf/open/floor/plasteel/dark", COCKPIT),
    D: floor("/turf/open/floor/plasteel/dark", COCKPIT, door("command/glass", "Cockpit", A.crew)),
    h: floor(PLANKS, HALL),
    k: floor("/turf/open/floor/carpet", HALL),
    d: floor(PLANKS, HALL, "/obj/machinery/door/firedoor"),
    S: floor(PLATING, HALL, o("/obj/machinery/door/poddoor/shutters", { id: "pappus_porch", name: "porch hatch" }), "/obj/structure/holosign/barrier/atmos"),
    p: floor(STEEL, HALL),
    s: floor(PLANKS, HALL),
    m: floor(WHITE, DOCTOR),
    2: floor(WHITE, DOCTOR, door("medical/glass", "Doctor's Corner")),
    I: floor(PLATING, HALL, lock("inner hatch", EAST)),
    l: floor(PLATING, HALL),
    "<": floor(PLATING, HALL, lock("outer hatch", WEST), o("/obj/docking_port/mobile", { ...PORT, id: ID, name: NAME })),
    N: floor(PLATING, STERN, door("engineering/glass", "Engine Room", A.engineering)),
    r: floor(PLATING, STERN),
    H: floor(PLATING, STERN, HEATER),
    E: floor(AIRLESS, STERN, "/obj/structure/shuttle/engine/propulsion/burst"),
    i: floor(AIRLESS, STERN),
  });
  D.trim("c", "blue").trim("m", "blue").trim("p", "neutral").trim("r", "yellow");

  R.room("the cockpit", 3, 1, {
    T: o(FR.SENSORS, { dir: SOUTH }), t: o(FR.TACTICAL, { dir: SOUTH }), H: o(HELM, { dir: SOUTH }), E: o(FR.ENGINEERING, { dir: SOUTH }), M: comp("crew", "who has got off"),
    n: [table, at("/obj/item/twohanded/binoculars", -5, 6), paper("to the pilot", DASH)],
    m: [table, at("/obj/item/radio", -6, 5, { name: "cab radio" }), at("/obj/item/reagent_containers/food/drinks/mug/tea", 6, 3)],
    "<": seat(NORTH, "lookout's seat"), c: seat(NORTH, "pilot's seat"), ">": seat(NORTH, "engineer's seat"),
    x: ["/obj/structure/closet/emcloset", "/obj/item/storage/toolbox/emergency"], g: [rack, at("/obj/item/extinguisher", -5, 2), at("/obj/item/megaphone", 6, 2)],
  }, " nTtHEMm", "x < c>  g");

  R.room("the hall", 1, 4, {
    "(": o(`${PEW}/port`, { dir: NORTH }), "-": o(PEW, { dir: NORTH }), ")": o(`${PEW}/starboard`, { dir: NORTH }),
    b: BELL, S: STOVE,
    B: [named("/obj/structure/bookcase", "hall library", "Nineteen books and a jigsaw. The jigsaw is of a place none of them will see again, and it has a piece missing."), "/obj/item/book/manual/wiki/engineering_construction", "/obj/item/book/manual/wiki/barman_recipes"],
    L: [wood, at("/obj/item/flashlight/lamp/green", -6, 8), paper("words before a landing", WORDS)],
    W: o("/obj/structure/chair/wood/normal", { dir: SOUTH, name: "warden's chair" }),
    // The children's corner
    t: [wood, at("/obj/item/storage/crayons", -5, 2), at("/obj/item/toy/figure/borg", 6, 7, { name: "wooden robot", desc: "Carved from a pew end, with one arm longer than the other. It has been to four worlds, which is more than most." }), at("/obj/item/paper", 2, -3)],
    T: [named("/obj/structure/closet/crate/wooden", "toy box", "Painted with planets. There are nine, and one of them is a face."), "/obj/item/toy/cards/deck", "/obj/item/toy/crayon/blue", "/obj/item/toy/spinningtoy", "/obj/item/storage/pill_bottle/dice"],
    y: o("/obj/structure/chair/stool", { name: "very small stool" }),
    // Coats, and air for everybody who sits here
    C: [o("/obj/structure/closet/cabinet", { name: "coats" }), ...many("/obj/item/clothing/suit/hooded/wintercoat", 3), ...many("/obj/item/clothing/under/colony", 2), "/obj/item/clothing/shoes/workboots"],
    A: [o("/obj/structure/closet/crate/internals", { name: "air for twelve", desc: "Masks and small tanks, one to a seat and none over. Take one, sit down, and then help the person beside you." }), ...many("/obj/item/clothing/mask/breath", 12), ...many("/obj/item/tank/internals/emergency_oxygen", 12)],
    U: [wood, at("/obj/item/reagent_containers/food/drinks/mug/tea", -8, 7), at("/obj/item/reagent_containers/food/drinks/mug/tea", 0, 9), at("/obj/item/reagent_containers/food/drinks/mug", 8, 7), paper("tea money", TEA)],
    P: plant, g: FR.CARGO_PAD, Q: o(FR.REQUISITIONS, { dir: NORTH }),
  },
    " BS b   LWtT ",
    "C (-)   (-) y",
    "           . ",
    "  (-)   (-) P",
    "  gg    Q UA ",
  );
  // What people have left on their seats, and what they hung up for the dance
  D.put(4, 5, paper("who sits where", SEATS)).put(9, 5, at("/obj/item/reagent_containers/glass/bucket", 0, 2)).put(11, 7, at("/obj/item/toy/plush/carpplushie", 0, 4, { name: "somebody's fish", desc: "It has the window seat. There isn't a window. It hasn't complained." })).put(3, 7, at("/obj/item/instrument/violin", 0, 4)).put(13, 6, at("/obj/item/storage/backpack/duffelbag", 2, 2, { name: "somebody's whole house", desc: "It weighs what you would expect." }));
  for (let c = 2; c <= 12; c++) D.put(c, 6, c === 2 ? `${BUNTING}/port` : c === 12 ? `${BUNTING}/starboard` : BUNTING);

  R.room("the doctor's corner", 1, 10, {
    S: o("/obj/machinery/sleeper", { dir: EAST, name: "sleeper bay", desc: "One of the Dandelion's, with the front taken off. It mends people now instead of keeping them." }),
    b: ["/obj/structure/bed/roller", "/obj/item/bedsheet/medical"], v: "/obj/machinery/iv_drip",
    k: [table, at("/obj/item/storage/firstaid/regular", -4, 6), at("/obj/item/storage/firstaid/o2", 5, 2), at("/obj/item/storage/firstaid/fire", -2, -4)],
    c: [o("/obj/structure/closet/crate/medical", { name: "blankets and broth" }), ...many("/obj/item/bedsheet/brown", 4), ...many("/obj/item/roller", 2), "/obj/item/storage/firstaid/toxin", "/obj/item/stack/medical/gauze", "/obj/item/reagent_containers/blood/OMinus"],
    n: [table, at("/obj/item/healthanalyzer", -6, 5), at("/obj/item/clothing/neck/stethoscope", 6, 3), paper("bringing a sleeper down", DOCTOR_NOTE)],
  }, "Sv  ", "b  k", " bcn");

  R.room("the passage and the stores", 6, 10, {
    F: [CHUTE, at("/obj/item/claim_flag/settlers", -10, 7), at("/obj/item/claim_flag/settlers", -7, 7), at("/obj/item/claim_flag/settlers", -4, 7), at("/obj/item/shovel/spade", 1, 8), at("/obj/item/seeds/wheat", 9, 7), at("/obj/item/seeds/potato", 6, 7)],
    r: [rack, at("/obj/item/pickaxe", -5, 3), at("/obj/item/shovel", 4, 3), at("/obj/item/cultivator", 0, -2), at(FR.FIELD_SCANNER, 6, -5)],
    h: [o("/obj/structure/closet/crate", { name: "first night", desc: "What goes down the hatch before anybody sits down." }), "/obj/item/survivalcapsule", sheets("/obj/item/stack/sheet/mineral/wood", 50), sheets("/obj/item/stack/sheet/metal", 30), "/obj/item/storage/box/lights/mixed", "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern", "/obj/item/stack/marker_beacon/ten", "/obj/item/hatchet"],
    u: "/obj/machinery/suit_storage_unit/standard_unit",
    e: [o("/obj/structure/closet", { name: "suits, assorted", desc: "Two suits. They fit two people. Nobody has yet met the second." }), ...many("/obj/item/clothing/suit/space/eva", 2), ...many("/obj/item/clothing/head/helmet/space/eva", 2)],
    o: "/obj/structure/tank_dispenser/oxygen", ">": seat(EAST, "doctor's jump seat"),
  }, "", ">     F", "e o rhu");

  R.room("the engine room", 4, 14, {
    m: comp("monitor", "power monitor"), a: FR.SENSOR_ARRAY,
    R: o(FR.REACTOR, { name: "the Pappus's reactor", desc: "A sealed unit, about right for a hall. Somebody has knitted it a cosy for the outer cage, and somebody sensible has hung the cosy on the wall." }),
    G: o(FR.SHIELD_GENERATOR, { desc: "It hums at a pitch you feel in your teeth. There is a brass card on it: PLEASE DO NOT OPERATE." }),
    P: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
    t: [table, at("/obj/item/storage/toolbox/mechanical", -4, 6), at("/obj/item/weldingtool", 7, 2), paper("the engine room", ENGINE)],
    L: [o("/obj/structure/closet/toolcloset", { name: "engine locker" }), "/obj/item/storage/belt/utility/full", "/obj/item/clothing/gloves/color/yellow", "/obj/item/clothing/head/welding", "/obj/item/wrench", ...many("/obj/item/tank/internals/plasma/full", 2)],
    o: "/obj/machinery/portable_atmospherics/canister/oxygen", c: "/obj/structure/closet/radiation",
  }, " m   tL", "aR    G", "o   P c");

  // ================= the marks on her decks =================
  R.stripes("", 1, 7, "xx", "xx").stripes("white", 3, 8, "xx").stripes("", 5, 15, "x").stripes("", 10, 15, "x").stripes("", 8, 16, "x").stripes("", 13, 10, "x");
  R.mark("/obj/effect/turf_decal/arrows", { dir: WEST }, 2, 7, "x", "x");
  R.mark("/obj/effect/decal/cleanable/dirt", undefined, 1, 4, "", "    ", "x    x   x ", " x x      x", "x    x     ", "", "     x x x", "      x  x", "     x");
  R.mark("/obj/effect/decal/cleanable/oil", undefined, 6, 15, "x", "x");

  // ================= what hangs on her walls =================
  R.hang(F.light, NORTH, [2, 4], [12, 4], [10, 10], [4, 10], [10, 14]).hang(F.light, SOUTH, [3, 2], [11, 2], [4, 8], [11, 8]).hang(F.light, WEST, [1, 6]).hang(F.light, EAST, [13, 6]);
  R.hang(F.bulb, SOUTH, [2, 12], [11, 12], [6, 12]).hang(F.bulb, WEST, [4, 16]).hang(F.bulb, EAST, [10, 16]).hang(F.bulb, NORTH, [13, 10], [4, 14]);
  R.hang(F.apc, WEST, [4, 1]).hang(F.apc, SOUTH, [9, 8]).hang(F.apc, EAST, [4, 11]).hang(F.apc, NORTH, [9, 14]);
  R.hang(F.alarm, EAST, [10, 1]).hang(F.alarm, WEST, [1, 6]).hang(F.alarm, SOUTH, [4, 12]).hang(F.alarm, NORTH, [6, 14]);
  R.hang(F.fire, EAST, [13, 8]).hang(F.fire, NORTH, [5, 14]).hang(F.cabinet, EAST, [13, 6]).hang(F.cabinet, EAST, [12, 11]).hang(F.intercom, WEST, [6, 12]);
  R.hang(F.sign(SONGS), NORTH, [3, 4]).hang(F.sign("/obj/structure/sign/colony_banner"), NORTH, [11, 4]).hang(F.sign(DRAWING), NORTH, [12, 4]);
  R.hang(F.sign(STRAPS), SOUTH, [4, 8], [5, 8], [10, 8]).hang(F.sign("/obj/structure/sign/warning/vacuum/external"), NORTH, [11, 10]).hang(F.sign("/obj/structure/sign/warning/radiation"), SOUTH, [8, 12]);
  R.hang((s) => mount("/obj/machinery/button/door", "button", { id: "pappus_porch", name: "porch hatch" }, s), SOUTH, [1, 8]);
  R.hang((s) => mount("/obj/machinery/vending/wallmed", "mirror", undefined, s), WEST, [1, 11]).hang((s) => mount("/obj/structure/sink", "sink", undefined, s), WEST, [2, 12]);
  // Her name, her half of the seed, and where she has been holed
  D.put(2, 13, BOARD).put(12, 13, MARK).put(1, 3, PATCHES.tray).put(13, 4, PATCHES.boards).put(3, 14, PATCHES.tin).put(13, 12, PATCHES.plate);

  // ================= her power and her air =================
  D.cables(pipe(D).h(5, 7, 15).v(7, 2, 15).h(7, 9, 14).h(7, 9, 8).h(4, 7, 11).h(4, 7, 2).dot("-", [4, 1]).rows());
  D.pipes(
    pipe(D).h(5, 8, 14).v(8, 2, 14).dot("T", [4, 14]).dot("v", [9, 2], [10, 6], [3, 10], [8, 15]).dot("-", [9, 6]).h(4, 8, 10).rows(),
    { v: VENT, T: TANK },
  );
  scrubberPipes(D, pipe(D).v(6, 2, 16).dot("-", [5, 16], [5, 17], [5, 2], [5, 6]).h(4, 6, 11).dot("O", [5, 18]).dot("s", [4, 2], [4, 6], [3, 11], [7, 12], [7, 15]).rows());
  return D.toMap();
}
SHIP_TEMPLATES[ID] = pappus;
