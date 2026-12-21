// The two visiting ships that are new (a departure, docs/2026-12-20-space.md), drawn here room by room and made into
// shuttle templates at boot: the Lizard Empire's scout "Sees-Far-Horizons" and the Syndicate's survey vessel "Long
// Division". Each is a working ship: a bridge with a helm, quarters with its crew asleep in them, a galley, a sick
// bay, a hold with the tools of its trade, a two-door airlock for worlds whose air kills, and two engine rooms. The
// thrusters burn plasma from the heaters behind them (engines.ts), fed through the fuel port in each engine room,
// where a spare canister already sits on the port waiting for a wrench.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import type { MapAtom, MapJson } from "../../engine/world";
import { defineType } from "../../engine/typetree";
import { PlanetGrid, type Legend } from "./planet_builder";
import { HELM } from "./helm";
import { FUEL_PORT } from "./engines";

export type Obj = string | MapAtom;
export const o = (type: string, vars: Record<string, unknown>): MapAtom => ({ type, vars });
export const paper = (name: string, info: string) => o("/obj/item/paper", { name, info });
export const light = (dir: number) => o("/obj/machinery/light/small", { dir });

export interface Hull {
  area: string;
  wall: string;
  floor: string;
  window: string;
  door: string;
  port: Record<string, unknown>;
}

/** What every ship is made of: hull, glass, doors, the airlock, the engines and their fuel ports */
export function hull(H: Hull, rooms: Record<string, { floor?: string; objs: Obj[] }>): Record<string, Legend> {
  const at = (objs: Obj[] = [], floor = H.floor): Legend => ({ turf: floor, area: H.area, objs });
  const L: Record<string, Legend> = {
    W: { turf: H.wall, area: H.area },
    G: { turf: "/turf/open/floor/plating", area: H.area, objs: [H.window] },
    _: at(),
    "+": at([H.door]),
    // The airlock: an inner door, a chamber and the outer door, which is the ship's docking port
    I: at([o("/obj/machinery/door/airlock/external", { name: "inner airlock" }), "/obj/effect/mapping_helpers/airlock/cyclelink_helper"], "/turf/open/floor/plating"),
    "=": at([light(NORTH), "/obj/structure/sign/warning/vacuum/external"], "/turf/open/floor/plating"),
    O: at([o("/obj/machinery/door/airlock/external", { name: "outer airlock" }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: WEST }), o("/obj/docking_port/mobile", H.port)], "/turf/open/floor/plating"),
    // Engines: the heater behind its window, the thruster outside, and in the engine room the fuel port with a full
    // canister standing on it, not yet wrenched on
    h: at(["/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })], "/turf/open/floor/plating"),
    e: at(["/obj/structure/shuttle/engine/propulsion/burst"], "/turf/open/floor/plating/airless"),
    P: at([o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"], "/turf/open/floor/plating"),
    p: at([], "/turf/open/floor/plating"),
    Q: at([light(NORTH)], "/turf/open/floor/plating"),
    "^": at([light(NORTH)]),
    "<": at([light(WEST)]),
    ">": at([light(EAST)]),
    v: at([light(SOUTH)]),
  };
  for (const [k, R] of Object.entries(rooms)) L[k] = at(R.objs, R.floor);
  return L;
}

export function build(name: string, rows: string[], legend: Record<string, Legend>): MapJson {
  const w = rows[0].length;
  for (const r of rows) if (r.length !== w) throw new Error(`${name}: a row is ${r.length} wide, not ${w}: ${r}`);
  const g = new PlanetGrid(w, rows.length, "/turf/template_noop", "/area/template_noop");
  g.stamp(1, 1, rows, legend);
  return g.toMap(name);
}

export const PORT = { dir: NORTH, portDirection: EAST, preferredDirection: NORTH, callTime: 150, ignitionTime: 50, movementForce: { KNOCKDOWN: 0, THROW: 0 } };

// ================= the Lizard Empire's scout =================
defineType("/area/shuttle/lizard_scout", "/area/shuttle", { name: "Sees-Far-Horizons", blobAllowed: false });
const LIZARDS = "lizard_scouts";
const scout = (type: string) => o(type, { budgetGroup: LIZARDS });

function lizardScout(): MapJson {
  const L = hull(
    {
      area: "/area/shuttle/lizard_scout",
      wall: "/turf/closed/wall/mineral/bronze",
      floor: "/turf/open/floor/plasteel/dark",
      window: "/obj/effect/spawner/structure/window/shuttle",
      door: "/obj/machinery/door/airlock/hatch",
      port: { ...PORT, id: "lizard_scout", name: "Sees-Far-Horizons" },
    },
    {
      // ---- bridge ----
      H: { objs: [o(HELM, { dir: SOUTH })] },
      c: { objs: [o("/obj/structure/chair/comfy/shuttle", { dir: NORTH })] },
      n: {
        objs: [
          "/obj/structure/table/reinforced", "/obj/item/twohanded/binoculars", "/obj/item/camera", "/obj/item/camera_film",
          paper("star chart, annotated", "<b>Sector 9-Gamma, as the long eyes see it.</b><br><br>One station of the warm-bloods' company, with a burning world beside it that they dig in.<br>Four worlds uncharted. The priests want the green one. The quartermaster wants the purple one: it is made of ship fuel.<br><br>Fly to each. Plant the standard. Photograph everything. <i>Come home.</i>"),
        ],
      },
      T: {
        objs: [
          "/obj/structure/table/reinforced", "/obj/item/gps", o("/obj/item/radio", { name: "ship's radio" }),
          paper("orders of the Voice-of-Fleets", "<center><b>BY THE WILL OF THE EMPIRE</b></center><br>To the three of the <i>Sees-Far-Horizons</i>:<br><br>1. Chart the worlds of this sector and plant the standard on every one you can stand on.<br>2. Learn the strength of the Nanotrasen station: its ships, its guns, how many it holds. Do not let them count you.<br>3. The ship drinks plasma. There is a world here that is made of it. Find it before you need it.<br>4. You are scouts, not raiders. If the warm-bloods attack, show them why they should not have. Otherwise, leave them their pride.<br><br>A standard pulled down is an insult to the Empire. Answer it as you see fit."),
        ],
      },
      // ---- the den ----
      S: { objs: [scout("/obj/effect/mob_spawn/human/lizard_scout")] },
      b: { objs: [o("/obj/machinery/space_heater", { name: "basking lamp", desc: "A heater turned up as far as it goes, over a flat warm stone. The crew sleep better for an hour under it." }), light(NORTH)] },
      k: { objs: ["/obj/structure/closet", "/obj/item/clothing/suit/hooded/cloak/goliath", "/obj/item/clothing/suit/hooded/cloak/goliath", "/obj/item/clothing/suit/hooded/cloak/goliath", "/obj/item/clothing/under/color/darkgreen", "/obj/item/clothing/shoes/jackboots", "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern"] },
      // ---- armoury and sick bay ----
      a: { objs: ["/obj/structure/rack", "/obj/item/twohanded/spear", "/obj/item/twohanded/spear", "/obj/item/twohanded/spear", "/obj/item/restraints/legcuffs/bola", "/obj/item/restraints/legcuffs/bola"] },
      A: { objs: ["/obj/structure/closet/crate/secure/weapon", "/obj/item/shield/riot/roman", "/obj/item/shield/riot/roman", "/obj/item/shield/riot/roman", "/obj/item/clothing/head/helmet/roman/legionnaire", "/obj/item/clothing/head/helmet/roman", "/obj/item/clothing/head/helmet/roman", "/obj/item/clothing/suit/armor/bone", "/obj/item/clothing/suit/armor/bone", "/obj/item/clothing/suit/armor/bone", "/obj/item/gun/energy/laser"] },
      m: { objs: ["/obj/structure/table/reinforced", "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/brute", "/obj/item/stack/medical/gauze", "/obj/item/reagent_containers/hypospray/medipen"] },
      M: { objs: [o("/obj/machinery/sleeper", { dir: WEST })] },
      j: { objs: ["/obj/structure/rack", "/obj/item/pickaxe", "/obj/item/pickaxe", "/obj/item/shovel", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner", "/obj/item/clothing/glasses/meson"] },
      // ---- the hold: galley, suits, stores ----
      g: { objs: ["/obj/structure/closet/secure_closet/freezer/meat", "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/item/reagent_containers/food/snacks/meat/slab"] },
      f: { objs: ["/obj/structure/table/reinforced", "/obj/item/kitchen/knife", "/obj/item/reagent_containers/food/snacks/meat/steak/plain", "/obj/item/reagent_containers/food/snacks/sosjerky", "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/reagent_containers/food/drinks/bottle/rum"] },
      w: { objs: ["/obj/machinery/microwave"] },
      u: { objs: ["/obj/structure/rack", "/obj/item/tank/jetpack/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/gas", "/obj/item/clothing/mask/gas", "/obj/item/clothing/mask/gas"] },
      U: { objs: ["/obj/machinery/suit_storage_unit/standard_unit"] },
      x: { objs: ["/obj/structure/closet/emcloset"] },
      y: { objs: ["/obj/structure/closet/firecloset"] },
      o: { objs: ["/obj/structure/ore_box"] },
      q: { objs: ["/obj/structure/reagent_dispensers/watertank"] },
      // The standards they came to plant
      F: {
        objs: [
          o("/obj/structure/closet/crate", { name: "crate of imperial standards" }),
          "/obj/item/claim_flag/lizard", "/obj/item/claim_flag/lizard", "/obj/item/claim_flag/lizard", "/obj/item/claim_flag/lizard", "/obj/item/claim_flag/lizard",
        ],
      },
      C: { objs: [o("/obj/structure/closet/crate", { name: "ship's stores" }), "/obj/item/storage/box/survival", "/obj/item/storage/box/survival", "/obj/item/storage/box/survival", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/gps", "/obj/item/gps", "/obj/item/radio", "/obj/item/radio", "/obj/item/radio", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty"] },
      // ---- engine rooms ----
      t: {
        floor: "/turf/open/floor/plating",
        objs: ["/obj/structure/rack", "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full", "/obj/item/wrench", "/obj/item/storage/toolbox/mechanical", "/obj/item/analyzer", paper("engineer's scratchings", "PORT and STARBOARD drink apart. If one side runs dry the ship still flies, at half the push.<br><br>Wrench the can onto the port. Watch the gauge. When the can is empty, <b>take it to the purple world and fill it from the air</b>: the port keeps the plasma and throws the rest away.<br><br>Lifting off a world costs three times what leaving a dock costs. Count before you land.")],
      },
      r: { floor: "/turf/open/floor/plating", objs: ["/obj/structure/rack", o("/obj/item/stack/sheet/mineral/plasma", { amount: 25 }), "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/extinguisher", "/obj/machinery/portable_atmospherics/pump"] },
    },
  );
  return build("Sees-Far-Horizons", [
    ".....WGGGGGW.....",
    "....WW_^H^_WW....",
    "...WW_n_c_T_WW...",
    "...W_________W...",
    "...WWWWW+WWWWW...",
    "..WWb__W_W_^_WW..",
    "..WS___+_+_a_AW..",
    "..WS__kW_W_m_MW..",
    "..WS___W_W_j__W..",
    "..WWWWWW_WWWWWW..",
    ".WWgwf_^____uUW..",
    ".Wo_________xWW..",
    ".Wo_F_C_____I=O..",
    ".Wq_________yWW..",
    ".WWWW+WWWWW+WWW..",
    "..WPQ_tWWWr_QPW..",
    "..WhhWW...WWhhW..",
    "...ee.......ee...",
  ], L);
}

// ================= the Syndicate's survey vessel =================
defineType("/area/shuttle/syndicate_explorer", "/area/shuttle", { name: "SSV Long Division", blobAllowed: false, ambientsounds: ["sound/ambience/ambidanger.ogg", "sound/ambience/ambitech.ogg"] });
const SURVEYORS = "syndicate_explorers";

function syndicateSurveyor(): MapJson {
  const L = hull(
    {
      area: "/area/shuttle/syndicate_explorer",
      wall: "/turf/closed/wall/mineral/plastitanium",
      floor: "/turf/open/floor/mineral/plastitanium",
      window: "/obj/effect/spawner/structure/window/plastitanium",
      door: "/obj/machinery/door/airlock/hatch",
      port: { ...PORT, id: "syndicate_explorer", name: "SSV Long Division" },
    },
    {
      // ---- bridge ----
      H: { objs: [o(HELM, { dir: SOUTH })] },
      c: { objs: [o("/obj/structure/chair/comfy/shuttle", { dir: NORTH })] },
      n: { objs: ["/obj/structure/table/reinforced", "/obj/item/twohanded/binoculars", "/obj/item/camera", "/obj/item/camera_film", "/obj/item/gps/science"] },
      T: {
        objs: [
          "/obj/structure/table/reinforced", "/obj/item/pen", "/obj/item/folder/syndicate",
          paper("survey brief LD-7", "<b>SSV LONG DIVISION &mdash; SURVEY BRIEF</b><br><br>Nanotrasen is surveying this sector. So are we, and we were not invited.<br><br><b>1.</b> Chart all four worlds. Plant a claim marker on each: every marker is a filing with the Sol trade courts that NT will spend a year contesting.<br><b>2.</b> The desert world shows an organic compound we have no name for. Bring back samples. Do <i>not</i> sample it personally, whatever the last crew's logs say.<br><b>3.</b> The purple world is plasma all the way up. Fill the spare canisters from the air: the fuel port filters it.<br><b>4.</b> You are a survey crew. The station is not your objective and nobody is coming for you if you make it one.<br><br>Bring the ship back. It is worth more than you are."),
        ],
      },
      // ---- quarters ----
      S: { objs: [o("/obj/effect/mob_spawn/human/syndicate_explorer", { budgetGroup: SURVEYORS })] },
      k: { objs: ["/obj/structure/closet/syndicate", "/obj/item/clothing/suit/hooded/explorer", "/obj/item/clothing/suit/hooded/explorer", "/obj/item/clothing/suit/hooded/explorer", "/obj/item/clothing/mask/gas/syndicate", "/obj/item/clothing/mask/gas/syndicate", "/obj/item/clothing/mask/gas/syndicate", "/obj/item/clothing/under/syndicate/tacticool"] },
      V: { objs: ["/obj/machinery/vending/cigarette/syndicate"] },
      // ---- lab and workshop ----
      l: { floor: "/turf/open/floor/plasteel/white", objs: ["/obj/machinery/autolathe"] },
      L: { floor: "/turf/open/floor/plasteel/white", objs: ["/obj/machinery/reagentgrinder"] },
      d: {
        floor: "/turf/open/floor/plasteel/white",
        objs: ["/obj/structure/table/reinforced", "/obj/item/storage/box/beakers", "/obj/item/reagent_containers/dropper", "/obj/item/storage/box/syringes", paper("sample log", "<b>Sample 1</b> (basalt, burning world): nothing we don't already sell.<br><b>Sample 2</b> (ice core): water. Somebody write that down.<br><b>Sample 3</b> (orange particulate, desert world): the grinder returns a compound the database has never seen. Dr. Achterberg tasted it 'for calibration' and has been answering questions before I ask them. Recommend we bring back as much as the hold takes.<br><br><i>Addendum: his eyes are blue now. They were brown.</i>")],
      },
      i: { floor: "/turf/open/floor/plasteel/white", objs: ["/obj/structure/table/reinforced", "/obj/machinery/recharger", "/obj/item/t_scanner/adv_mining_scanner", "/obj/item/analyzer"] },
      // ---- sick bay ----
      M: { floor: "/turf/open/floor/plasteel/white", objs: [o("/obj/machinery/sleeper/syndie", { dir: WEST })] },
      m: { floor: "/turf/open/floor/plasteel/white", objs: ["/obj/structure/table/reinforced", "/obj/item/storage/firstaid/tactical", "/obj/item/storage/firstaid/toxin", "/obj/item/storage/firstaid/fire", "/obj/item/reagent_containers/hypospray/medipen/survival"] },
      // ---- the hold ----
      g: { objs: ["/obj/structure/closet/secure_closet/freezer/fridge", "/obj/item/storage/box/donkpockets", "/obj/item/storage/box/donkpockets", "/obj/item/reagent_containers/food/snacks/syndicake", "/obj/item/reagent_containers/food/snacks/syndicake", "/obj/item/reagent_containers/glass/beaker/waterbottle/large", "/obj/item/reagent_containers/glass/beaker/waterbottle/large"] },
      w: { objs: ["/obj/machinery/microwave"] },
      U: { objs: ["/obj/machinery/suit_storage_unit/syndicate"] },
      u: { objs: ["/obj/structure/rack", "/obj/item/tank/jetpack/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/glasses/meson", "/obj/item/clothing/glasses/meson", "/obj/item/clothing/glasses/meson"] },
      a: { objs: ["/obj/structure/closet/crate/secure/weapon", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/ammo_box/magazine/m10mm", "/obj/item/ammo_box/magazine/m10mm", "/obj/item/ammo_box/magazine/m10mm", "/obj/item/kitchen/knife/combat/survival"] },
      K: { objs: ["/obj/structure/rack", "/obj/item/gun/energy/kinetic_accelerator", "/obj/item/gun/energy/kinetic_accelerator", "/obj/item/pickaxe/drill", "/obj/item/pickaxe/drill", "/obj/item/storage/bag/ore", "/obj/item/storage/bag/ore", "/obj/item/resonator"] },
      o: { objs: ["/obj/structure/ore_box"] },
      x: { objs: ["/obj/structure/closet/emcloset"] },
      y: { objs: ["/obj/structure/closet/firecloset"] },
      F: {
        objs: [
          o("/obj/structure/closet/crate", { name: "claim markers" }),
          "/obj/item/claim_flag/syndicate", "/obj/item/claim_flag/syndicate", "/obj/item/claim_flag/syndicate", "/obj/item/claim_flag/syndicate", "/obj/item/claim_flag/syndicate",
        ],
      },
      C: { objs: [o("/obj/structure/closet/crate", { name: "sample crate" }), "/obj/item/storage/box/beakers", "/obj/item/storage/bag/plants", "/obj/item/shovel", "/obj/item/shovel", "/obj/item/gps/mining", "/obj/item/gps/mining", "/obj/item/flashlight/seclite", "/obj/item/flashlight/seclite", "/obj/item/flashlight/seclite", "/obj/item/storage/box/survival", "/obj/item/storage/box/survival", "/obj/item/storage/box/survival"] },
      Z: { objs: ["/obj/machinery/portable_atmospherics/canister/toxins"] },
      z: { objs: ["/obj/machinery/portable_atmospherics/pump"] },
      // ---- engine rooms ----
      t: { floor: "/turf/open/floor/plating", objs: ["/obj/structure/rack", "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full", "/obj/item/wrench", "/obj/item/storage/toolbox/syndicate", "/obj/item/analyzer"] },
      r: {
        floor: "/turf/open/floor/plating",
        objs: ["/obj/structure/rack", o("/obj/item/stack/sheet/mineral/plasma", { amount: 30 }), "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/extinguisher", paper("fuel discipline", "Three thrusters a side. Each side has its own heaters and its own port.<br><br><b>Costs, the whole ship:</b> lift-off from a dock 24 mol, from a planet 72. A second at full burn 12. Landing 12. Coasting costs nothing, so burn once and wait.<br><br>The spare can in the hold is full. The portable pump fills it again from the air on the plasma world.<br><br>If the helm says <i>fuel low</i>, it means it.")],
      },
    },
  );
  return build("SSV Long Division", [
    "......WGGGGGGGW......",
    ".....WW_^_H_^_WW.....",
    "....WW_n__c__T_WW....",
    "....W___________W....",
    "....WWWWWW+WWWWWW....",
    "...WW^__VW_Wl_L^WW...",
    "...WS____+_+____dW...",
    "...WS___kW_Wi___MW...",
    "...WS____W_W___m_W...",
    "...WWWWWWW_WWWWWWW...",
    "..WWgw__^___^__uUWW..",
    "..Wo_____________xWW.",
    "..Wo_F_C__Z_z_a__I=O.",
    "..WK_____________yWW.",
    "..WWWW+WWWWWWW+WWWW..",
    "...WPQ__tWWWr__QPW...",
    "...WhhhWW...WWhhhW...",
    "....eee.......eee....",
  ], L);
}

/** The templates, by the name setup.ts loads them under */
export const SHIP_TEMPLATES: Record<string, () => MapJson> = {
  lizard_scout: lizardScout,
  syndicate_explorer: syndicateSurveyor,
};
