// What a frontier ship is fitted with (a departure, docs/2026-12-21-frontier.md): the type of every machine, console,
// shell and marker the rules and the ship drawings share, with its name and sprite. What each does is in the file for
// its system: systems.ts (reactor, shields, sensors, consoles), combat.ts (guns, shells, boarding pods), trade.ts (the
// cargo pad, requisitions, contracts), markers.ts and discoveries.ts (what stands on the worlds).
//
// Sprites: tools/scripts/art/make_frontier_ship_icons.py.
import { defineType } from "../../engine/typetree";

/** 32 by 32: consoles' screens (four directions), shells, racks, pads, the field scanner, survey markers */
export const SHIP_PARTS = "icons/vm/space/ship_parts";
/** 64 by 64, their tile in the middle (pixelX and pixelY -16): the reactor, the shield generator, guns in four directions */
export const SHIP_BIG = "icons/vm/space/ship_big";

// ---- consoles ----
export const SHIP_CONSOLE = "/obj/machinery/computer/ship";
export const SENSORS = `${SHIP_CONSOLE}/sensors`;
export const TACTICAL = `${SHIP_CONSOLE}/tactical`;
export const ENGINEERING = `${SHIP_CONSOLE}/engineering`;
export const REQUISITIONS = `${SHIP_CONSOLE}/requisitions`;
export const CONTRACTS = `${SHIP_CONSOLE}/contracts`;
/** Whose worlds are whose, on a wall-sized chart anyone may read */
export const WAR_TABLE = "/obj/structure/reach_table";
defineType(SHIP_CONSOLE, "/obj/machinery/computer", { name: "ship console", desc: "It runs some part of the ship.", iconKeyboard: "tech_key", lightColor: "#7DE1E1" });
defineType(SENSORS, SHIP_CONSOLE, { name: "sensors station", desc: "The ship's eyes: what is out there, what it is, and a dish to look closer with." });
defineType(TACTICAL, SHIP_CONSOLE, { name: "tactical station", desc: "Shields, guns and boarding pods, under one large red cover.", lightColor: "#ff7a5a", iconKeyboard: "security_key" });
defineType(ENGINEERING, SHIP_CONSOLE, { name: "engineering station", desc: "Where the reactor's power goes, and what is broken.", lightColor: "#ffd27a", iconKeyboard: "power_key" });
defineType(REQUISITIONS, SHIP_CONSOLE, { name: "requisitions console", desc: "The faction's purse, and a catalogue of what it will buy. Orders come down on the ship's cargo pad.", lightColor: "#c8a878" });
defineType(CONTRACTS, SHIP_CONSOLE, { name: "contracts board", desc: "Work posted by Candlewick and whoever drinks there. Take it, do it, get paid.", lightColor: "#ffb84a" });
defineType(WAR_TABLE, "/obj/structure", { name: "chart of the Reach", desc: "Every world round the Lantern, in light, in the colours of whoever holds it.", icon: SHIP_PARTS, iconState: "reach_table", anchored: true, density: true, lightRange: 2, lightPower: 0.8, lightColor: "#9fd8ff" });

// ---- machines ----
export const SHIP_MACHINE = "/obj/machinery/ship";
export const REACTOR = `${SHIP_MACHINE}/reactor`;
export const SHIELD_GENERATOR = `${SHIP_MACHINE}/shield_generator`;
export const SENSOR_ARRAY = `${SHIP_MACHINE}/sensor_array`;
export const CARGO_PAD = `${SHIP_MACHINE}/cargo_pad`;
export const POD_TUBE = `${SHIP_MACHINE}/pod_tube`;
export const GUN = `${SHIP_MACHINE}/gun`;
const big = { icon: SHIP_BIG, pixelX: -16, pixelY: -16 };
defineType(SHIP_MACHINE, "/obj/machinery", { name: "ship machine", desc: "Part of the ship.", icon: SHIP_PARTS, anchored: true, density: true, maxIntegrity: 200, idlePowerUsage: 0, usePower: 0 });
defineType(REACTOR, SHIP_MACHINE, { name: "ship's reactor", desc: "A caged star the size of a fist. It lights the whole ship, and what is left over goes to her engines, shields, guns and sensors.", ...big, iconState: "reactor", maxIntegrity: 400, lightRange: 4, lightPower: 1, lightColor: "#8fe8ff" });
defineType(SHIELD_GENERATOR, SHIP_MACHINE, { name: "shield generator", desc: "It hums at a pitch you feel in your teeth. While it does, most of what is thrown at the ship stops short of her.", ...big, iconState: "shield", maxIntegrity: 300, lightRange: 2, lightPower: 0.7, lightColor: "#6fa8ff" });
defineType(SENSOR_ARRAY, SHIP_MACHINE, { name: "sensor array", desc: "The works of the ship's dish. Knock it out of true and she is flying blind.", iconState: "sensor_array", lightRange: 1, lightPower: 0.5, lightColor: "#7dffb0" });
defineType(CARGO_PAD, SHIP_MACHINE, { name: "cargo pad", desc: "Orders come down on it, and goods set on it can be sold from the requisitions console.", iconState: "cargo_pad", density: false, layer: 2.45 });
defineType(POD_TUBE, SHIP_MACHINE, { name: "boarding pod", desc: "A tube with a hatch, four straps and a cutting ring at the front. It goes one way.", ...big, iconState: "pod_tube", maxIntegrity: 300 });

/** 32 by 48: the coolant tank, the rod rack, the assay bench, the signal rack, and the faults a ship gets
 *  (make_frontier_plant_icons.py) */
export const SHIP_PLANT = "icons/vm/space/ship_plant";
/** 32 by 32: rods, drums, sample jars and what else those use */
export const SHIP_STORES = "icons/vm/space/ship_stores";
/** What keeps a flagship's reactor cool. A cutter's reactor is a sealed unit and has none (reactor.ts) */
export const COOLANT_TANK = `${SHIP_MACHINE}/coolant_tank`;
/** Where samples from the worlds are taken apart (lab.ts) */
export const ASSAY_BENCH = `${SHIP_MACHINE}/assay_bench`;
/** The ship's radio room, in one cabinet: it carries her faction's channels (signals_rack.ts) */
export const SIGNAL_RACK = `${SHIP_MACHINE}/signal_rack`;
defineType(COOLANT_TANK, SHIP_MACHINE, { name: "coolant tank", desc: "Something blue and very cold goes round in it, through the reactor and out along the hull. When it stops going round, there is a short time in which to do something about it.", icon: SHIP_PLANT, iconState: "coolant_tank", maxIntegrity: 200, lightRange: 1, lightPower: 0.6, lightColor: "#6fd8ff" });
defineType(ASSAY_BENCH, SHIP_MACHINE, { name: "assay bench", desc: "Lenses, reagents and a drawer for the sample. It answers questions, if they are the right ones.", icon: SHIP_PLANT, iconState: "assay_bench", lightRange: 1, lightPower: 0.7, lightColor: "#b8ffd8" });
defineType(SIGNAL_RACK, SHIP_MACHINE, { name: "signal rack", desc: "The ship's voice: a cabinet of relays that carries her crew's channel across the Reach. Headsets far from it hear static.", icon: SHIP_PLANT, iconState: "signal_rack", lightRange: 1, lightPower: 0.5, lightColor: "#ffcf6a" });
/** Fuel rods, for a flagship's reactor: four burn at a time, and the rack holds the spares */
export const FUEL_ROD = "/obj/item/fuel_rod";
export const COOLANT_DRUM = "/obj/item/coolant_drum";
export const ROD_RACK = "/obj/structure/rod_rack";
defineType(FUEL_ROD, "/obj/item", { name: "fuel rod", desc: "Glass, lead and a thread of something bright. Four of them light a ship for an hour.", icon: SHIP_STORES, iconState: "fuel_rod", itemState: "rods", wClass: 3, force: 8, throwforce: 8, charge: 1 });
defineType(COOLANT_DRUM, "/obj/item", { name: "coolant drum", desc: "Blue, heavy, and so cold that it smokes. Empty it into the ship's coolant tank.", icon: SHIP_STORES, iconState: "coolant_drum", itemState: "oxygen_tank", wClass: 4, force: 8, throwforce: 10, throwRange: 3 });
defineType(ROD_RACK, "/obj/structure", { name: "rod rack", desc: "A lead-lined rack for the reactor's fuel rods. It holds eight.", icon: SHIP_PLANT, iconState: "rod_rack", anchored: true, density: true, maxIntegrity: 250, rods: 4 });

/** What comes back from the worlds for the assay bench, and what it comes back in (lab.ts) */
export const SAMPLE = "/obj/item/frontier_sample";
export const SAMPLE_CASE = "/obj/item/sample_case";
defineType(SAMPLE, "/obj/item", { name: "sample", desc: "A stoppered jar with a label on it.", icon: SHIP_STORES, iconState: "sample_mineral", itemState: "beaker", wClass: 1, throwforce: 1, force: 1 });
defineType(SAMPLE_CASE, "/obj/item", { name: "sample case", desc: "Foam, twelve stoppered jars, and a pencil on a string. Point it at whatever a world is made of; use it in your hand to take the air.", icon: SHIP_STORES, iconState: "sample_case", itemState: "firstaid", wClass: 3, force: 5, slotFlags: 512 });

/** What a surgeon takes ashore (ailments.ts) */
export const PHYSIC_CASE = "/obj/item/physic_case";
/** And a hand (mess.ts), and a surveyor (trig.ts) */
export const BILLY_CAN = "/obj/item/billy_can";
export const SURVEY_SLATE = "/obj/item/survey_slate";

/** The guns: each fires out of the ship the way it faces, from one tile inside her hull */
export const GUN_KINDS = ["laser", "cannon", "missile"] as const;
export type GunKind = (typeof GUN_KINDS)[number];
defineType(GUN, SHIP_MACHINE, { name: "ship's gun", desc: "It points outwards. Keep it that way.", ...big, iconState: "gun_cannon", maxIntegrity: 250 });
defineType(`${GUN}/laser`, GUN, { name: "beam projector", desc: "It wants no shells, only power, and it wants a lot of that. Good at bringing shields down; not much use against a hull.", iconState: "gun_laser" });
defineType(`${GUN}/cannon`, GUN, { name: "breech cannon", desc: "Open the breech, put in a shell, shut it, and stand clear of the rail. The tactical station does the rest.", iconState: "gun_cannon" });
defineType(`${GUN}/missile`, GUN, { name: "missile rack", desc: "Two rails and a loading arm. What it throws finds its own way there.", iconState: "gun_missile" });

// ---- shells ----
export const SHELL = "/obj/item/ship_shell";
export const SHELL_KINDS = ["slug", "breacher", "ion", "missile"] as const;
export type ShellKind = (typeof SHELL_KINDS)[number];
defineType(SHELL, "/obj/item", { name: "ship shell", desc: "Heavy. Don't drop it.", icon: SHIP_PARTS, iconState: "shell_slug", itemState: "shell", wClass: 4, force: 10, throwforce: 12, throwRange: 2, throwSpeed: 1 });
defineType(`${SHELL}/slug`, SHELL, { name: "iron slug", desc: "Forty kilos of iron for a breech cannon. It goes through things.", iconState: "shell_slug" });
defineType(`${SHELL}/breacher`, SHELL, { name: "breaching shell", desc: "A cannon shell with a charge behind the point. It opens a compartment to space.", iconState: "shell_breacher" });
defineType(`${SHELL}/ion`, SHELL, { name: "ion shell", desc: "A cannon shell full of bad weather. It stops machines and leaves people standing.", iconState: "shell_ion" });
defineType(`${SHELL}/missile`, SHELL, { name: "ship missile", desc: "For a missile rack. It has a small brain and one idea.", iconState: "shell_missile" });
export const SHELL_RACK = "/obj/structure/shell_rack";
defineType(SHELL_RACK, "/obj/structure", { name: "shell rack", desc: "Shells, chained in. It holds eight.", icon: SHIP_PARTS, iconState: "shell_rack", anchored: true, density: true, maxIntegrity: 250, shells: "slug", count: 8 });
for (const k of SHELL_KINDS) defineType(`${SHELL_RACK}/${k}`, SHELL_RACK, { shells: k });

// ---- where the crew begin ----
/** A place somebody of a post starts, on the ship it is drawn in: its `post` is a PostId (factions.ts) */
export const CREW_START = "/obj/effect/landmark/crew_start";
defineType(CREW_START, "/obj/effect/landmark", { name: "crew start", post: "hand" });
/** Where late crew come aboard: a transit capsule in the wall of the ship's lock, or a cot; anywhere aboard without one */
export const CREW_ARRIVAL = "/obj/effect/landmark/crew_arrival";
defineType(CREW_ARRIVAL, "/obj/effect/landmark", { name: "crew arrival" });

// ---- what stands on the worlds ----
/** A steel standing stone: the claim flag planted in it holds the ground round it. `markerName` names the place,
 *  `pays` is what holding it brings in: credits, ore, fuel, food or science */
export const SURVEY_MARKER = "/obj/structure/survey_marker";
defineType(SURVEY_MARKER, "/obj/structure", { name: "survey marker", desc: "A steel post as high as your chest, driven deep, with a socket in the top for a flagstaff. Whoever put these down is long gone. Everyone still uses them.", icon: SHIP_PARTS, iconState: "marker", anchored: true, density: false, layer: 4.05, maxIntegrity: 100000, resistanceFlags: 64, markerName: "", pays: "credits" });
/** Something worth writing down, on the tile of whatever it is: a field scanner within two tiles logs it. `title` and
 *  `note` are what goes in the log, `worth` its influence (5 a curiosity, 10 a find, 20 the heart of a world) */
export const DISCOVERY = "/obj/effect/landmark/discovery";
defineType(DISCOVERY, "/obj/effect/landmark", { name: "discovery", title: "", note: "", worth: 5 });
export const FIELD_SCANNER = "/obj/item/field_scanner";
defineType(FIELD_SCANNER, "/obj/item", { name: "field scanner", desc: "It ticks faster near anything nobody has written down. Use it in your hand to look round, or on something to log it.", icon: SHIP_PARTS, iconState: "field_scanner", itemState: "analyzer", lefthandFile: "icons/mob/inhands/equipment/tools_lefthand.dmi", righthandFile: "icons/mob/inhands/equipment/tools_righthand.dmi", wClass: 2, slotFlags: 512 });
