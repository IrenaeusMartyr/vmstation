// Vesper IX (a departure, docs/2026-12-20-space.md): a world under a sky of plasma. Nothing here burns, because
// there is no oxygen to burn it with, and everything a ship needs to fly grows out of the ground. Nanotrasen's
// Extraction Site 9 stands empty north of the pad: bunks, a control room, a refinery, a vault, a garage, and a shed
// of full canisters nobody came back for. Its miners are still on shift. Far off are the Halls, where two
// plasmamen sleep beside the Heart their people kept, with the tools to keep it and the fuel to trade. In the dust
// between: fields of plasma crystal, a lake of the stuff, geysers, the shuttle that didn't get away, the shaft where
// the miners broke the wall, and a marker that says the lizards were here before any of them.
import { EAST, WEST } from "@vmstation/shared";
import { PlanetGrid, fbm, type Legend } from "./planet_builder";
import { A, F, ROCK, ORE_ROCK, HEART, PAD, PAD_X, PAD_Y, cave, clearFor, edges, hills, landingPad, middle, named, o, paper, path, scatter, spawner, spotIn, sprinkle, zones, type Zone } from "./planet_parts";
import { pick } from "../util";

const GROUP = "vesper_plasmamen";
const ash = F("ash");
const plating = F("toxic_plating");
const tiles = F("toxic_floor");
const area = A("toxic");
const halls = `${area}/building`;
const ruin = `${area}/ruin`;
const isGround = (t: string) => t === ash;
const CRYSTAL = "/obj/structure/plasma_crystal";
const MINER = "/mob/living/simple_animal/hostile/skeleton/plasmaminer";
const CANISTER = "/obj/machinery/portable_atmospherics/canister/toxins";

export function buildVesper(g: PlanetGrid, seed: number) {
  edges(g, seed, "/turf/closed/indestructible/rock", ROCK("toxic"), 16);
  hills(g, seed, ROCK("toxic"), 0.68, isGround);
  scatter(g, isGround, () => 0.03, () => pick(["/obj/structure/flora/rock", "/obj/structure/flora/rock/pile"]));
  // Crystal comes up in clumps wherever the ground is richest
  const rich = (x: number, y: number) => fbm(x, y, 10, seed + 41);
  scatter(g, isGround, (x, y) => (rich(x, y) > 0.66 ? 0.22 : 0.003), () => CRYSTAL);

  landingPad(g, F("toxic_pad"), "vesper_pad", "Extraction Site 9 landing pad", area);
  const [sx, sy] = [HEART.x0, HEART.y0];
  clearFor(g, sx, sy, 50, 24, ash, area);
  site9(g, sx, sy);
  path(g, PAD_X, PAD_Y + PAD.height + 2, PAD_X, sy + 5, plating, isGround);
  g.add(PAD_X + 1, PAD_Y + PAD.height + 3, "/obj/structure/sign/nanotrasen", { name: "VESPER EXTRACTION SITE 9", desc: "NANOTRASEN PLASMA DIVISION. 0 DAYS SINCE LAST INCIDENT. The 0 has been there a long time." });
  g.add(PAD_X - 1, PAD_Y + PAD.height + 3, "/obj/structure/sign/warning/fire", { name: "ATMOSPHERE WARNING", desc: "THE AIR IS FUEL. There is no oxygen out here, so nothing burns. Bring oxygen and you are the spark: check your seals, and never vent a tank." });

  const [zHalls, zField, zLake, zGeysers, zWreck, zShaft, zMarker] = zones();
  const [hx, hy] = hallsOf(g, zHalls);
  crystalField(g, zField, seed);
  plasmaLake(g, zLake, seed);
  geysers(g, zGeysers);
  evacWreck(g, zWreck);
  shaft(g, zShaft, seed);
  marker(g, zMarker);
  // The old road from the works to the Halls: the miners walked it once, to see what the lights were
  path(g, sx + 25, sy + 23, hx, hy, ash, isGround);
  sprinkle(g, 10, isGround, () => "/obj/effect/decal/remains/plasma");
}

// ---- Extraction Site 9 ----
function site9(g: PlanetGrid, x0: number, y0: number) {
  const wall = "/turf/closed/wall/r_wall";
  const room = (objs: Legend["objs"] = [], turf = tiles): Legend => ({ turf, area: ruin, clear: true, objs });
  const yard = (objs: Legend["objs"] = [], turf = ash): Legend => ({ turf, clear: true, objs });
  const door = (type: string, name: string) => room([o(type, { name })]);
  const dirt = "/obj/effect/decal/cleanable/dirt";
  const base: Record<string, Legend> = {
    "#": { turf: wall, area: ruin, clear: true },
    g: room(["/obj/structure/girder/reinforced"], plating),
    _: room(),
    ",": yard([], plating),
    "'": yard(),
    x: room([dirt]),
  };

  // Habitation: the bunks, the lockers, and the control room
  g.stamp(x0 + 1, y0 + 15, [
    "####g#######g######",
    "#b_b_b#L_w_L#o_t_o#",
    "#x____#_____#_____g",
    "#b_r_b#__M__#__s__#",
    "#_____D__x__D_____#",
    "###1######2#####3##",
    "...,......,.....,..",
  ], {
    ...base,
    1: door("/obj/machinery/door/airlock/mining", "Bunks"),
    2: door("/obj/machinery/door/airlock/mining", "Suit Room"),
    3: door("/obj/machinery/door/airlock/command", "Site Control"),
    D: door("/obj/machinery/door/airlock/mining/glass", "Habitation"),
    b: room(["/obj/structure/bed", "/obj/item/bedsheet/orange"]),
    r: room(["/obj/effect/decal/remains/plasma", "/obj/item/clothing/head/hardhat/orange", paper("safety memo 9-14", "<b>TO ALL SHIFTS, FROM THE SITE DIRECTOR</b><br><br>Once more, because Kowalczyk has now done it twice:<br><br>The NO SMOKING signs are not about smoking. There is no oxygen on Vesper. You could strike a match in the yard all day and get nothing.<br><br>The air out there is two thirds plasma. <b>The only thing on this planet that can make it burn is the oxygen you brought with you.</b> A leaking suit does not suffocate you here. It lights you, from the collar down.<br><br>Check your seals. Do not vent tanks outdoors. Do not open the habitation airlocks both at once.<br><br>And stay out of shaft 3 until Survey has looked at that wall.")]),
    L: room([named("/obj/structure/closet/secure_closet/miner", "miner's locker")]),
    w: room(["/obj/structure/rack", "/obj/item/clothing/mask/gas", "/obj/item/clothing/mask/gas", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/suit/space/orange", "/obj/item/clothing/head/helmet/space/orange", "/obj/item/extinguisher"]),
    M: room([MINER]),
    o: room(["/obj/structure/frame/computer", "/obj/item/shard"]),
    t: room(["/obj/structure/table/reinforced", "/obj/item/taperecorder", "/obj/item/folder/blue", paper("site director's log", "<b>VESPER EXTRACTION SITE 9, DIRECTOR'S LOG</b><br><br><b>Day 212.</b> Quota met for the ninth month running. You don't mine plasma here so much as pick it up.<br><b>Day 230.</b> Shaft 3 hit a wall. Not rock: plasma glass, a metre thick, dressed and fitted. Survey says it's older than the company. Older than a lot of things.<br><b>Day 231.</b> Central's reply, in full: \"Proceed. Report contents.\"<br><b>Day 233.</b> We're through. There's a hall behind it. There are lights in the hall. Nobody put them there.<br><b>Day 236.</b> Night shift came up wrong. Suits fused to them, bone showing violet through the gaps. They don't answer. They keep working. They've started on the bunkhouse wall.<br><b>Day 237.</b> Sealed the vault with the thing they carried up. Evacuating on the <i>Second Shift</i>. If you are reading this, the canisters in the shed are full and they are yours. Take them and go.<br><br><b>Do not go and look at the lights.</b>")]),
    s: room([o("/obj/structure/chair/office", { dir: WEST }), "/obj/effect/decal/remains/human", "/obj/item/clothing/suit/hazardvest", "/obj/item/card/id", "/obj/item/pda"]),
  });

  // The works: refinery, vault, and the canister shed
  g.stamp(x0 + 24, y0 + 14, [
    "#####g########g########",
    "#m__m__m#k_A_j#C_C_C_C#",
    "#_x_____#_____#_______#",
    "g__M____D_____V_C_C_E_g",
    "#_____x_#_____#_______#",
    "#m__K__R#######_P_P_E_#",
    "####1#######g####2#####",
    "....,............,.....",
  ], {
    ...base,
    1: door("/obj/machinery/door/airlock/mining/glass", "Refinery"),
    2: door("/obj/machinery/door/airlock/external", "Canister Shed"),
    D: door("/obj/machinery/door/airlock/vault", "Site Vault"),
    V: room([o("/obj/structure/barricade/wooden", { name: "nailed-up doorway", desc: "Planks across the way from the shed to the vault, hammered in from this side by somebody in a hurry." })]),
    m: room(["/obj/structure/frame/machine"], plating),
    M: room([MINER]),
    K: room(["/obj/structure/ore_box", o("/obj/item/stack/ore/plasma", { amount: 30 })]),
    R: room([named("/obj/structure/closet/crate/engineering", "refined plasma"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), o("/obj/item/stack/sheet/mineral/plasma", { amount: 30 })]),
    k: room([named("/obj/structure/closet/crate/secure/gear", "site strongbox"), "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c1000", "/obj/item/stack/sheet/mineral/diamond", "/obj/item/stack/sheet/mineral/diamond", "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen"]),
    A: room([named("/obj/structure/fluff/divine/conduit", "the thing from shaft 3", "A stone the night shift carried up out of the hall behind the wall. It is warm, and it leans very slightly toward the east, where the lights are. The director locked it in here and left."), "/obj/effect/decal/cleanable/blood/old"]),
    j: room(["/obj/structure/rack", "/obj/item/pickaxe/drill/jackhammer", "/obj/item/gun/energy/kinetic_accelerator", "/obj/item/t_scanner/adv_mining_scanner", "/obj/item/clothing/glasses/meson"]),
    C: room([CANISTER], plating),
    E: room(["/obj/machinery/portable_atmospherics/canister"], plating),
    P: room(["/obj/machinery/portable_atmospherics/pump"], plating),
  });
  g.add(x0 + 42, y0 + 15, "/obj/structure/sign/warning/nosmoking", { name: "FUEL STORE", desc: "Every red canister in this shed is ship fuel: roll one to a fuel port, wrench it down, and the port takes what the heaters will hold. The white ones are empty. Run a pump into one out in the yard and you are bottling sky: two thirds of it is plasma, and the port takes only the plasma." });

  // The garage, down by the road
  g.stamp(x0 + 5, y0 + 4, [
    "####SSS####",
    "#y_______d#",
    "#____W___u#",
    "#n___x___J#",
    "#####g#####",
  ], {
    ...base,
    S: room(["/obj/machinery/door/poddoor/shutters/preopen"], plating),
    W: room(["/obj/structure/mecha_wreckage/ripley", "/obj/effect/decal/cleanable/oil"], plating),
    y: room(["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/wrench", "/obj/item/crowbar"], plating),
    d: room(["/obj/structure/reagent_dispensers/fueltank"], plating),
    u: room(["/obj/structure/closet/crate/internals", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full", "/obj/item/clothing/mask/breath"], plating),
    n: room(["/obj/structure/ore_box"], plating),
    J: room([`${MINER}/jackhammer`], plating),
  });

  // The yard: the fallen marker, what's left of the day shift, and a tripod the survey never collected
  g.stamp(x0 + 20, y0 + 5, [
    ",,,,,,,,,,,,,,,,,,,,,",
    ",'''''''f''''''''''',",
    ",'''r'''''''''c''''',",
    ",''''''''''''''''b'',",
    ",,,,,,,,,,,,,,,,,,,,,",
  ], {
    ...base,
    f: yard(["/obj/item/claim_flag/nanotrasen", "/obj/effect/decal/remains/plasma"]),
    r: yard(["/obj/effect/decal/remains/plasma", "/obj/item/pickaxe"]),
    c: yard([CRYSTAL]),
    b: yard([named("/obj/structure/closet/crate/large", "outbound shipment"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 40 })]),
  });
  for (let y = y0 + 9; y <= y0 + 14; y++) for (const x of [x0 + 4, x0 + 11, x0 + 17, x0 + 28, x0 + 41]) if (g.getTurf(x, y) === ash) g.setTurf(x, y, plating);
}

// ---- the Halls ----
/** The plasmamen's halls, built round the Heart; where its south door is */
function hallsOf(g: PlanetGrid, z: Zone): [number, number] {
  const [x0, y0] = spotIn(z, 27, 14);
  clearFor(g, x0, y0, 27, 14, ash, area);
  const floor = F("toxic_plasmafloor");
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: floor, area: halls, clear: true, objs });
  const door = (name: string) => inside([o("/obj/structure/mineral_door/transparent/plasma", { name })]);
  const keeper = named("/obj/structure/statue/plasma/scientist", "keeper in crystal", "A figure of solid plasma, standing watch along the hall. Looked at closely, it is not carved. It grew.");
  g.stamp(x0, y0, [
    "....###################....",
    "..###S_b#t_T_t#L_L#w_m###..",
    ".##_____#_____#___#____a##.",
    ".#S_b___d_____d___d_____R#.",
    ".####1#####2#########3####.",
    ".#c_____p_______p_____k__#.",
    ".#c__p_______________p_K_#.",
    ".#_________sHs___________D,",
    ".#c__p_______________p_f_#.",
    ".#c_____p_______p_____F__#.",
    ".##_____________________##.",
    "..###_______________####...",
    "....#######D#######........",
    "...........,...............",
  ], {
    "#": { turf: "/turf/closed/wall/mineral/plasma", area: halls, clear: true },
    _: inside(),
    ",": { turf: ash, clear: true },
    D: door("the Halls"),
    d: door("inner door"),
    1: door("the Sleepers"),
    2: door("the Tablets"),
    3: door("the Works"),
    S: inside([spawner("/obj/effect/mob_spawn/human/plasmaman_native", GROUP)]),
    b: inside([named("/obj/structure/fluff/empty_cryostasis_sleeper", "empty stasis pod", "Crusted shut with crystal. Whoever slept in it woke a long time ago, and did not stay.")]),
    t: inside(["/obj/structure/table/glass", paper("tablet of the keepers", "<i>Cut into plasma glass in a script of short strokes. Somebody has pencilled a translation between the lines.</i><br><br>We were not made here. We were <b>left</b> here, to keep the Heart beating until those who lit it return.<br><br>The Heart is breath. While it beats the sky stays as it is: thick, and sweet, and safe. If it stops, the other air comes, the thin sharp air of the green world and the white, and in that air we burn.<br><br>So: one sleeps and one wakes, and the Heart is never alone.")]),
    T: inside(["/obj/structure/table/glass", paper("tablet rubbing (violet world)", "<i>A rubbing, taken long ago by a keeper and kept with the tablets.</i><br><br>Four circles round a fifth.<br>Here the third is cut deepest, the flame with no fuel under it: <b>breath</b>.<br><br>From it a line runs out to each of the others, and along each line small ships are drawn, nose to tail, like beads. Every one of them has a flame behind it of the same shape.<br><br><i>The pencilled note:</i> They burned what we breathe. The whole sky of this world is a fuel tank, and somebody filled it."), "/obj/item/pen"]),
    L: inside([CANISTER]),
    w: inside(["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/wrench", "/obj/item/weldingtool", "/obj/item/analyzer", "/obj/item/extinguisher", "/obj/item/extinguisher", "/obj/item/radio", "/obj/item/radio"]),
    m: inside([named("/obj/structure/closet/secure_closet/freezer/fridge", "cold store"), "/obj/item/reagent_containers/food/condiment/milk", "/obj/item/reagent_containers/food/condiment/milk", "/obj/item/reagent_containers/food/condiment/milk", "/obj/item/reagent_containers/food/condiment/milk", "/obj/item/reagent_containers/food/condiment/soymilk"]),
    a: inside(["/obj/machinery/autolathe"]),
    R: inside([named("/obj/structure/closet/crate/secure/plasma", "travelling gear"), "/obj/item/clothing/under/plasmaman", "/obj/item/clothing/under/plasmaman", "/obj/item/clothing/head/helmet/space/plasmaman", "/obj/item/clothing/head/helmet/space/plasmaman", "/obj/item/tank/internals/plasmaman/belt/full", "/obj/item/tank/internals/plasmaman/belt/full", "/obj/item/tank/internals/plasmaman/full", "/obj/item/tank/internals/plasmaman/full", "/obj/item/gps"]),
    c: inside([CANISTER]),
    p: inside([keeper]),
    k: inside(["/obj/structure/tank_dispenser/plasma"]),
    K: inside([named("/obj/structure/closet/crate", "the keepers' trade"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), paper("the keepers' tally", "<b>What the Halls give:</b> breath for ships. A full canister for whoever asks with respect; sheets for whoever brings something worth having.<br><b>What the Halls want:</b> milk. Tools. News of the other three worlds.<br><b>What the Halls do not allow:</b> oxygen past the door. A hand raised to the Heart. The orange-suited ones from the works: they are not who they were, and they are to be put down, gently.")]),
    f: inside(["/obj/machinery/portable_atmospherics/pump"]),
    F: inside([named("/obj/structure/closet/crate", "delving gear"), "/obj/item/pickaxe", "/obj/item/pickaxe", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner", "/obj/item/flashlight/lantern", "/obj/item/flashlight/lantern", "/obj/item/twohanded/spear", "/obj/item/twohanded/spear"]),
    H: inside(["/obj/structure/vesper_heart"]),
    s: inside([named("/obj/structure/fluff/divine/conduit", "listening stone", "A stone set beside the Heart. Its twin is missing from the other side... no, there it is. They lean toward each other.")]),
  });
  return [x0 + 11, y0];
}

// ---- out in the dust ----
/** Where the crystal grows thickest, with plasma ore standing in the middle of it */
function crystalField(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  for (let y = cy - 9; y <= cy + 9; y++) {
    for (let x = cx - 11; x <= cx + 11; x++) {
      const d = ((x - cx) / 10) ** 2 + ((y - cy) / 8) ** 2 + (fbm(x, y, 4, seed + 61) - 0.5) * 0.6;
      if (d >= 1 || !g.inside(x, y)) continue;
      g.clearObjs(x, y);
      if (d < 0.12) g.setTurf(x, y, ORE_ROCK("plasma", "toxic"));
      else {
        g.setTurf(x, y, ash);
        if (Math.random() < 0.38 * (1 - d)) g.add(x, y, CRYSTAL);
      }
    }
  }
  g.add(cx + 4, cy - 3, "/obj/effect/decal/remains/human");
  g.add(cx + 4, cy - 3, "/obj/item/pickaxe");
  g.add(cx + 4, cy - 3, "/obj/item/storage/bag/ore");
  g.add(cx + 4, cy - 3, "/obj/item/paper", { name: "prospector's tally", info: "Crystal breaks up into sheet with a pickaxe: four, five sheets a spar. A sheet in the heater is ten moles. A thruster eats two a second under burn.<br><br>So one spar is twenty seconds of burn. This field is a round trip to anywhere.<br><br>Why did the company ever ship fuel <i>to</i> this place?" });
}

/** A lake of liquid plasma, violet and perfectly still */
function plasmaLake(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  const liquid = "/turf/open/lava/plasma/planetary";
  for (let y = cy - 8; y <= cy + 8; y++) {
    for (let x = cx - 10; x <= cx + 10; x++) {
      const d = ((x - cx) / 8) ** 2 + ((y - cy) / 6) ** 2 + (fbm(x, y, 4, seed + 71) - 0.5) * 0.6;
      if (d >= 1.5 || !g.inside(x, y)) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, d < 1 ? liquid : ash);
      if (d >= 1 && Math.random() < 0.25) g.add(x, y, CRYSTAL);
    }
  }
  // A jetty, and what the sampling team left on it
  for (let x = cx - 12; x <= cx - 5; x++) {
    g.clearObjs(x, cy);
    g.setTurf(x, cy, plating);
  }
  g.add(cx - 5, cy, "/obj/machinery/portable_atmospherics/canister");
  g.add(cx - 6, cy, "/obj/item/reagent_containers/glass/beaker/large");
  g.add(cx - 6, cy, "/obj/item/paper", { name: "sample notes", info: "Liquid at ambient. It should have boiled off a million years ago. Something keeps this whole planet at exactly the temperature and pressure where plasma is easiest to pump.<br><br>Wade in and it will take the suit off you and then the skin. The plasmamen in the east walk through it like a puddle." });
  g.add(cx - 12, cy + 1, "/obj/structure/sign/warning", { name: "DO NOT WADE", desc: "Liquid plasma. It is not water, and it is not warm." });
}

/** Vents in the dust that breathe out whatever is under this world */
function geysers(g: PlanetGrid, z: Zone) {
  const here = { x0: z.x0 + 4, y0: z.y0 + 4, x1: z.x1 - 4, y1: z.y1 - 4 };
  sprinkle(g, 6, isGround, () => "/obj/structure/geyser/random", here);
  sprinkle(g, 8, isGround, () => CRYSTAL, here);
  sprinkle(g, 1, isGround, () => named("/obj/structure/closet/crate/science", "survey crate"), here);
}

/** The Second Shift: the shuttle the day shift left on. It had fuel for a year. It got four miles */
function evacWreck(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 17, 9);
  clearFor(g, x0, y0, 17, 9, ash, area);
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: plating, area: ruin, clear: true, objs });
  g.stamp(x0, y0, [
    "....##g#####g#...",
    "e.##c_c__c_c_##..",
    "eh#___________#g.",
    "..g_M__r__L___so,",
    "eh#___________#..",
    "e.##c_c__C_C_##..",
    "....###g##g###...",
  ], {
    "#": { turf: "/turf/closed/wall/mineral/titanium", area: ruin, clear: true },
    g: inside(["/obj/structure/girder"]),
    _: inside(),
    ",": { turf: ash, clear: true },
    e: { turf: ash, clear: true, objs: ["/obj/structure/shuttle/engine/propulsion/burst"] },
    h: inside(["/obj/structure/shuttle/engine/heater"]),
    c: inside([o("/obj/structure/chair/comfy/shuttle", { dir: EAST }), pick(["/obj/effect/decal/remains/plasma", "/obj/effect/decal/remains/human", "/obj/item/clothing/head/hardhat/orange"])]),
    C: inside([CANISTER]),
    M: inside([MINER]),
    r: inside(["/obj/effect/decal/remains/plasma", "/obj/effect/decal/cleanable/blood/old", paper("flight recorder", "<b>NTS SECOND SHIFT, COCKPIT VOICE RECORDER</b><br><br>...heaters full, thrusters green, we are go. Lifting.<br><br>Somebody tell Dabrowski to sit down.<br><br>Dabrowski. <i>Sit down.</i><br><br>Why is he... oh God, look at his hands. Look at his <i>hands</i>, it's under the gloves, he came up from shaft 3 on Tuesday and he never said...<br><br>Get him off the... no. No, don't touch the...<br><br><i>(The recording runs for another nineteen minutes. Nobody speaks. Something works steadily at a bulkhead with a pick.)</i>")]),
    L: inside([named("/obj/structure/closet/crate/secure/gear", "evacuation crate"), "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/fire", "/obj/item/storage/box/survival", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/stack/spacecash/c500", "/obj/item/gps"]),
    s: inside([o("/obj/structure/chair/comfy/shuttle", { dir: WEST }), "/obj/effect/decal/remains/human", "/obj/item/clothing/suit/space/orange"]),
    o: inside(["/obj/structure/frame/computer", "/obj/item/shard"]),
  });
}

/** Shaft 3: where they dug, what they dug into, and who is still digging */
function shaft(g: PlanetGrid, z: Zone, seed: number) {
  const [cx, cy] = middle(z);
  const den = `${area}/cave`;
  cave(g, cx, cy, 9, 6, ash, ROCK("toxic"), den, seed + 81);
  for (let y = cy - 13; y <= cy - 5; y++) for (const x of [cx, cx + 1]) if (g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) g.setTurf(x, y, plating);
  for (const [dx, dy] of [[-8, 2], [-7, -3], [7, 3], [8, -2], [-3, 6], [4, -6], [0, 6]]) g.setTurf(cx + dx, cy + dy, ORE_ROCK("plasma", "toxic"));
  for (const [dx, dy] of [[-4, 1], [3, 2], [-1, -3], [6, -1]]) g.add(cx + dx, cy + dy, MINER);
  g.add(cx + 2, cy - 1, `${MINER}/jackhammer`);
  g.add(cx - 5, cy - 2, "/obj/structure/ore_box");
  g.add(cx + 5, cy + 1, "/obj/structure/closet/crate/miningcar");
  g.add(cx + 5, cy + 1, "/obj/item/stack/ore/plasma", { amount: 40 });
  g.add(cx, cy - 14, "/obj/structure/sign/warning/xeno_mining", { name: "SHAFT 3", desc: "CLOSED BY ORDER OF THE SITE DIRECTOR. Under it, in marker: WE ARE STILL ON SHIFT." });
  // The wall they broke, and the little chamber behind it
  const inside = (objs: Legend["objs"] = []): Legend => ({ turf: F("toxic_plasmafloor"), area: ruin, clear: true, objs });
  g.stamp(cx - 3, cy + 5, [
    "#######",
    "#t_N_k#",
    "#_____#",
    "##b_b##",
  ], {
    "#": { turf: "/turf/closed/wall/mineral/plasma", area: ruin, clear: true },
    _: inside(),
    b: inside(["/obj/structure/girder", "/obj/item/shard/plasma"]),
    N: inside([named("/obj/structure/builders_pillar/vesper", "violet pillar", "A pillar that gives off light. Four circles are cut into it round a fifth, and the one with the flame in it is worn deepest. There is a socket at its foot, the size of the stone in the site vault.")]),
    t: inside(["/obj/structure/table/glass", "/obj/item/paper/crumpled", paper("scrawled note", "it isnt a sickness<br><br>it is the planet doing what it was made to do. making breath. making the ones who keep the breath. we came down here full of the wrong air and it is <i>fixing</i> us<br><br>i can feel the heart from here. east. it wants its stone back<br><br>still on shift. still on shift. still on")]),
    k: inside(["/obj/structure/closet/crate/necropolis/tendril"]),
  });
}

/** A marker of bronze, and a standard that has flown here longer than the company has had a name */
function marker(g: PlanetGrid, z: Zone) {
  const [x0, y0] = spotIn(z, 7, 7);
  clearFor(g, x0, y0, 7, 7, ash, area);
  const flag = (objs: Legend["objs"] = []): Legend => ({ turf: F("toxic_bronze"), clear: true, objs });
  g.stamp(x0, y0, [
    "..___..",
    ".__s__.",
    "__t_F__",
    ".__s__.",
    "..___..",
  ], {
    _: flag(),
    F: flag(["/obj/structure/claim_flag/lizard"]),
    s: flag([o("/obj/item/twohanded/spear", { name: "offering spear", desc: "Driven point-down into the bronze, so long ago that the dust has set round it." })]),
    t: flag(["/obj/structure/table/bronze", "/obj/item/clothing/head/helmet/skull", paper("bronze plate (translated)", "<i>Stamped into a plate in Draconic. A scout has pencilled the Common under it.</i><br><br>IN THE REIGN OF THE NINTH EMPRESS, THE SHIP <b>SEES-BEYOND-THE-EDGE</b> CAME TO THIS WORLD AND CLAIMED IT, AND ITS SKY, AND ALL THAT BURNS IN IT, FOR THE EMPIRE.<br><br>WE COULD NOT STAY. THE SKY EATS OUR ARMOUR. BUT IT IS OURS.<br><br>WHOEVER COMES AFTER: THE CLAIM STANDS WHILE THE STANDARD STANDS.")]),
  });
}
