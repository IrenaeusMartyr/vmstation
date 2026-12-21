// Vesper Extraction Site 9 (a departure, docs/2026-12-20-space.md): Nanotrasen's works on Vesper IX, as the day
// shift left it. A fenced compound laid out along its process. The trunk line from the wells comes in over the north
// fence to the pump house; from there raw plasma went east to the tank farm and south into the refinery hall, where
// one line cooled it into canisters and the other pressed the ore into sheet. Canisters went to the shed by the east
// fence, sheet to the loading yard, and both down the road through the gate to the pad. West of the road is where
// the people were: the habitat block (control room, infirmary, bunks, suit room, mess), the garage, and in the far
// corner, behind walls a metre thick, the vault where the director locked the thing the night shift carried up.
//
// Nothing here is sealed any more and none of it has power. Every floor holds the planet's own air.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { PlanetGrid, fbm } from "./planet_builder";
import { F, named, o, paper } from "./planet_parts";
import { Draft, light, bulb, mount, many } from "./drafting";
import * as P from "./planet_vesper_parts";
import { V, CRYSTAL, AREA, RUIN, MINER, DRILLER, CANISTER, EMPTY_CANISTER, PUMP, WALL, RWALL, BONES, DEAD, DIRT, OIL, OLD_BLOOD, Pipeline, type Pt, type Rect } from "./planet_vesper_parts";
import { rand, prob, pick } from "../util";

/** Extraction Site 9, fence to fence */
export const SITE: Rect = { x0: 42, y0: 54, x1: 99, y1: 95 };
/** The ways out through the fence: each is the first tile outside */
export interface SiteGates {
  south: Pt;
  mine: Pt;
  river: Pt;
  north: Pt;
}

type Thing = string | { type: string; vars?: Record<string, unknown> };
const room = (turf: string, ...objs: Thing[]) => ({ turf, area: RUIN, clear: true, objs });
const wall = { turf: WALL, area: RUIN, clear: true };
const rwall = { turf: RWALL, area: RUIN, clear: true };
const win = { turf: P.PLATING, area: RUIN, clear: true, objs: ["/obj/effect/spawner/structure/window/reinforced"] };
/** A hole the night shift picked through a wall */
const hole = { turf: P.PLATING, area: RUIN, clear: true, objs: ["/obj/structure/girder/displaced", "/obj/item/stack/sheet/metal", DIRT] as Thing[] };
const door = (type: string, name: string, turf = P.TILE) => room(turf, named(`/obj/machinery/door/airlock/${type}`, name));
const deadLight = () => mount("/obj/machinery/light/broken", "light");
const deadBulb = () => mount("/obj/machinery/light/small/broken", "light");
const sign = (type: string, name: string, desc: string) => mount(`/obj/structure/sign/${type}`, "sign", { name, desc });
const blank = (w: number, h: number, rows: Record<number, string>) => Array.from({ length: h }, (_, r) => (rows[r] ?? "").padEnd(w, " "));

export function buildSite(g: PlanetGrid, seed: number, mine: number): SiteGates {
  ground(g, seed);
  gatehouse(g);
  garage(g);
  habitat(g);
  vault(g);
  pumpHouse(g);
  refinery(g);
  tankFarm(g);
  canisterShed(g);
  powerShed(g);
  yard(g);
  fence(g, mine);
  const west: Pt = [SITE.x0 - 1, 64];
  const east: Pt = [SITE.x1 + 1, 68];
  return { south: [70, SITE.y0 - 1], mine: mine < 0 ? west : east, river: mine < 0 ? east : west, north: [73, SITE.y1 + 2] };
}

// ---- the ground inside the fence ----
/** The slabs they poured: the roads and the yards */
const PAVED: Rect[] = [
  { x0: 61, y0: 55, x1: 89, y1: 72 }, // the loading yard and the road in
  { x0: 57, y0: 55, x1: 62, y1: 94 }, // the lane past the garage and the habitat
  { x0: 43, y0: 64, x1: 60, y1: 65 }, // out to the west gate
  { x0: 55, y0: 85, x1: 98, y1: 86 }, // between the refinery and the pump house
  { x0: 88, y0: 60, x1: 89, y1: 86 }, // down past the canister shed
  { x0: 88, y0: 67, x1: 98, y1: 69 }, // out to the east gate
  { x0: 62, y0: 94, x1: 77, y1: 94 }, // behind the pump house
];
function ground(g: PlanetGrid, seed: number) {
  for (let y = SITE.y0 - 3; y <= SITE.y1 + 1; y++) {
    for (let x = SITE.x0 - 1; x <= SITE.x1 + 1; x++) {
      const inside = x > SITE.x0 && x < SITE.x1 && y > SITE.y0 && y < SITE.y1;
      const road = Math.abs(x - 70) <= 1 && y <= SITE.y0;
      if (!inside && !road && (y < SITE.y0 || !g.getTurf(x, y)?.startsWith("/turf/closed/mineral"))) {
        if (y >= SITE.y0 || road) g.clearObjs(x, y);
        continue;
      }
      g.clearObjs(x, y);
      g.setArea(x, y, AREA);
      const n = fbm(x, y, 5, seed + 140);
      const paved = road || PAVED.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
      // The road in from the gate is never under the dust: the night shift still walks it
      const main = Math.abs(x - 70) <= 1 && y <= 72;
      if (paved && (main || n < 0.63)) g.setTurf(x, y, n > 0.6 ? P.PLATING : P.CONCRETE, n > 0.6 ? { iconState: `platingdmg${rand(1, 3)}` } : undefined);
      else g.setTurf(x, y, n < 0.4 ? V("dark") : !paved && fbm(x, y, 3, seed + 141) > 0.62 ? V("spoil") : F("ash"));
    }
  }
}

// ---- the fence ----
function fence(g: PlanetGrid, mine: number) {
  const { x0, y0, x1, y1 } = SITE;
  /** Where the fence is open: the gates, the line coming in, and where it has been cut */
  const open = new Map<string, Thing | null>();
  const gap = (x: number, y: number, what: Thing | null = null) => open.set(`${x},${y}`, what);
  for (const x of [69, 70, 71]) gap(x, y0);
  gap(x0, 64);
  gap(x0, 65);
  gap(x1, 67, mine > 0 ? null : o("/obj/structure/fence/door", { dir: EAST }));
  gap(x1, 68, mine > 0 ? null : "/obj/structure/fence/post");
  if (mine > 0) gap(x1, 69);
  gap(69, y1);
  gap(73, y1, o("/obj/structure/fence/door/opened", { dir: SOUTH }));
  // Cut through from the inside, by people who had forgotten what gates were for
  gap(x0, 80, o("/obj/structure/fence/cut/large", { dir: EAST }));
  gap(x0, 79, o("/obj/structure/fence/cut/medium", { dir: EAST }));
  gap(84, y1, o("/obj/structure/fence/cut/large", { dir: SOUTH }));
  gap(x1, 88, o("/obj/structure/fence/cut/medium", { dir: EAST }));
  gap(52, y0, o("/obj/structure/fence/cut/large", { dir: SOUTH }));
  const post = (x: number, y: number, type: string, dir: number) => {
    const k = `${x},${y}`;
    g.clearObjs(x, y);
    if (g.getTurf(x, y)?.startsWith("/turf/closed/mineral")) g.setTurf(x, y, F("ash"));
    if (open.has(k)) {
      const w = open.get(k);
      if (w) typeof w === "string" ? g.add(x, y, w) : g.add(x, y, w.type, w.vars);
      return;
    }
    g.add(x, y, type, { dir });
  };
  for (let x = x0 + 1; x < x1; x++) {
    post(x, y0, "/obj/structure/fence", SOUTH);
    post(x, y1, "/obj/structure/fence", SOUTH);
  }
  for (let y = y0 + 1; y < y1; y++) {
    post(x0, y, "/obj/structure/fence", EAST);
    post(x1, y, "/obj/structure/fence", EAST);
  }
  post(x0, y0, "/obj/structure/fence/corner", EAST);
  post(x1, y0, "/obj/structure/fence/corner", NORTH);
  post(x0, y1, "/obj/structure/fence/corner", SOUTH);
  post(x1, y1, "/obj/structure/fence/corner", WEST);
  // The gateposts, and what is written on them
  for (const x of [68, 72]) {
    g.clearObjs(x, y0);
    g.add(x, y0, "/obj/structure/fence/post");
  }
  g.add(72, y0, "/obj/structure/sign/warning/securearea", { name: "SITE 9", desc: "NANOTRASEN PLASMA DIVISION. AUTHORISED PERSONNEL. ALL VEHICLES STOP. The barrier arm is lying in the dust beside the road." });
  g.add(68, y0, "/obj/structure/sign/warning/nosmoking", { name: "NO NAKED OXYGEN", desc: "PAST THIS POINT: suits sealed, tanks checked, no venting. Somebody has scratched a tally of days into the paint under it, and then stopped." });
}

// ---- the gatehouse ----
function gatehouse(g: PlanetGrid) {
  const d = new Draft(g, 64, 55, [
    "#####",
    "#___W",
    "#___D",
    "#___W",
    "#####",
  ], "Site 9's gatehouse");
  d.lay({ "#": wall, W: win, _: room(P.DARK), D: door("security/glass", "Gatehouse", P.DARK) });
  d.lay({
    c: ["/obj/structure/frame/computer", "/obj/item/shard"],
    t: ["/obj/structure/table/reinforced", paper("gate standing orders", "<b>GATE, STANDING ORDERS</b><br><br>1. Every vehicle stops. Every one.<br>2. Count heads out to the pit and count them back.<br>3. Nobody through after 2200. This includes night shift. <b>Especially</b> night shift.<br>4. If the count is over, do not open the gate. Ring Control.<br><br><i>Pencilled at the bottom:</i> count was over by six on 235. Rang Control. Nobody picked up."), "/obj/item/clipboard", "/obj/item/pen"],
    k: [o("/obj/structure/chair/office", { dir: NORTH }), BONES, "/obj/item/clothing/head/hardhat/orange", "/obj/item/flashlight"],
    r: ["/obj/structure/rack", "/obj/item/clothing/mask/gas", "/obj/item/tank/internals/oxygen", "/obj/item/flashlight/flare", "/obj/item/flashlight/flare", "/obj/item/radio"],
    x: DIRT,
  }, [
    "     ",
    " ct  ",
    " k x ",
    " r   ",
    "     ",
  ], "the gatehouse's furniture");
  d.hang({ l: deadBulb() }, ["     ", "  l  ", "     ", "     ", "     "]);
  d.trim("_", "red");
}

// ---- the garage ----
function garage(g: PlanetGrid) {
  const d = new Draft(g, 44, 56, [
    "#############",
    "#___________#",
    "#___________S",
    "#__m________S",
    "#___________#",
    "#___________S",
    "#___________#",
    "#############",
  ], "Site 9's garage");
  d.lay({
    "#": wall,
    _: room(P.PLATING),
    m: room(P.MECHBAY, "/obj/structure/mecha_wreckage/ripley", OIL),
    S: room(P.PLATING, "/obj/machinery/door/poddoor/shutters/preopen"),
  });
  d.lay({
    y: ["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/wrench", "/obj/item/crowbar"],
    T: ["/obj/structure/table", "/obj/item/stack/cable_coil", "/obj/item/stack/rods", "/obj/item/storage/box/lights/mixed"],
    t: ["/obj/structure/table", paper("work order 9-331", "<b>GARAGE</b><br><br>Loader 2: left arm actuator, again. It is not the actuator. Koval drives it like he hates it.<br>Hauler 4: tyres. The dust eats them.<br>Loader 1: <i>do not release.</i> Night shift brought it back with the cab full of crystal. Growing out of the seat. I am not cleaning that. I am not going near that."), "/obj/item/pen"],
    p: "/obj/machinery/mech_bay_recharge_port",
    c: "/obj/structure/frame/computer",
    d: "/obj/structure/reagent_dispensers/fueltank",
    u: ["/obj/structure/closet/crate/internals", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/plasma/full", "/obj/item/tank/internals/plasma/full", "/obj/item/clothing/mask/breath"],
    n: "/obj/structure/ore_box",
    J: DRILLER,
    A: ["/obj/vehicle/ridden/atv", OIL],
    B: ["/obj/vehicle/ridden/atv"],
    o: OIL,
    x: DIRT,
    b: P.BARRELS,
    k: [P.CABLE_DRUM],
    r: [BONES, "/obj/item/wrench", OLD_BLOOD],
    L: "/obj/structure/closet/toolcloset",
  }, [
    "             ",
    " yTt_c_L__du ",
    "    o        ",
    " p    x  A   ",
    "       r     ",
    "  x   J  B o ",
    " nb_k_______ ",
    "             ",
  ].map((r) => r.replace(/_/g, " ")), "the garage's furniture");
  d.stripes("s", [
    "             ",
    "             ",
    "           s ",
    "           s ",
    "             ",
    "           s ",
    "             ",
    "             ",
  ]);
  d.stripes("s", blank(13, 8, { 2: "  sss", 3: "  sss", 4: "  sss" }));
  d.decal("b", blank(13, 8, { 3: "         b", 5: "         b" }), "/obj/effect/turf_decal/bot");
  d.hang({ l: deadLight(), L: light(), s: sign("warning/enginesafety", "GARAGE", "CHOCK YOUR WHEELS. NO LOADER LEAVES WITHOUT A SIGNATURE.") }, blank(13, 8, { 1: "    l     L", 6: "      s" }));
}

// ---- the habitat block ----
function habitat(g: PlanetGrid) {
  const d = new Draft(g, 44, 66, [
    "#################",
    "#ccccc#::#wwwwww#",
    "#ccccc#::#wwwwww#",
    "#cccccC::Iwwwwww#",
    "#ccccc#::#wwwwww#",
    "#ccccc#::#wwwwww#",
    "###h###::########",
    "#bbbbb#::#ssssss#",
    "#bbbbb#::#ssssss#",
    "#bbbbbB::SssssssE",
    "#bbbbb#::#ssssss#",
    "#bbbbb#::#ssssss#",
    "####h##::########",
    "#mmmmm#::#fff#pp#",
    "#mmmmmM::Ffff#pp#",
    "#mmmmm#::#fffPpp#",
    "#mmmmm#::#fff#pp#",
    "#mmmmm#::#fff#pp#",
    "#################",
  ], "Site 9's habitat block");
  d.lay({
    "#": wall,
    h: hole,
    ":": room(P.TILE),
    c: room(P.DARK),
    w: room(P.WHITE),
    b: room(P.GRIMY),
    s: room(P.TILE),
    m: room(P.CAFE),
    f: room(P.FREEZER),
    p: room(P.PLATING),
    C: door("command", "Site Control", P.DARK),
    I: door("medical/glass", "Infirmary", P.WHITE),
    B: door("mining", "Bunks"),
    S: door("mining/glass", "Suit Room"),
    E: door("external", "Habitat"),
    M: door("mining/glass", "Mess"),
    F: door("maintenance", "Washroom"),
    P: door("maintenance", "Stores", P.PLATING),
  });
  const bed = ["/obj/structure/bed", "/obj/item/bedsheet/orange"];
  d.lay({
    // Site Control
    o: ["/obj/structure/frame/computer", "/obj/item/shard"],
    O: ["/obj/structure/table/reinforced", "/obj/item/taperecorder", "/obj/item/folder/blue", paper("site director's log", "<b>VESPER EXTRACTION SITE 9, DIRECTOR'S LOG</b><br><br><b>Day 212.</b> Quota met for the ninth month running. You don't mine plasma here so much as pick it up.<br><b>Day 230.</b> Shaft 3 hit a wall. Not rock: plasma glass, a metre thick, dressed and fitted. Survey says it's older than the company. Older than a lot of things.<br><b>Day 231.</b> Central's reply, in full: \"Proceed. Report contents.\"<br><b>Day 233.</b> We're through. There's a hall behind it. There are lights in the hall. Nobody put them there.<br><b>Day 236.</b> Night shift came up wrong. Suits fused to them, bone showing violet through the gaps. They don't answer. They keep working. They've started on the bunkhouse wall.<br><b>Day 237.</b> Sealed the vault with the thing they carried up. Evacuating on the <i>Second Shift</i>. If you are reading this, the canisters in the shed are full and they are yours. Take them and go.<br><br><b>Do not go and look at the lights.</b>")],
    d: [o("/obj/structure/chair/office", { dir: NORTH }), DEAD, "/obj/item/clothing/suit/hazardvest", "/obj/item/card/id", "/obj/item/pda"],
    F: "/obj/structure/filingcabinet",
    R: ["/obj/structure/table/reinforced", "/obj/item/radio", "/obj/item/reagent_containers/food/drinks/coffee"],
    Q: ["/obj/structure/table/reinforced", named("/obj/item/paper", "shift roster"), "/obj/item/hand_labeler"],
    H: "/obj/machinery/photocopier",
    // The infirmary
    "+": ["/obj/structure/bed/roller", BONES, OLD_BLOOD],
    "-": ["/obj/structure/bed/roller"],
    Z: "/obj/machinery/sleeper",
    i: "/obj/machinery/iv_drip",
    e: ["/obj/structure/table/glass", "/obj/item/storage/firstaid/toxin", "/obj/item/storage/firstaid/fire", "/obj/item/reagent_containers/syringe", paper("infirmary notes", "<b>Kowalczyk, T., night shift.</b> Presented with \"itching under the suit\". Suit will not come off. It is not stuck. It has <i>grown on.</i><br><br>Skin under the collar seal is gone. What is there instead is hard, and violet, and warm. He says it does not hurt. He says he would like to go back down now, please.<br><br>Bloods: no oxygen carried. None. He is breathing the yard air through a cracked visor and he is <b>fine</b>.<br><br>Four more this morning. I have stopped writing them up.")],
    q: "/obj/structure/closet/secure_closet/medical1",
    l: "/obj/structure/closet/l3closet",
    // The bunks
    a: bed,
    r: [BONES, "/obj/item/clothing/head/hardhat/orange", paper("safety memo 9-14", "<b>TO ALL SHIFTS, FROM THE SITE DIRECTOR</b><br><br>Once more, because Kowalczyk has now done it twice:<br><br>The NO SMOKING signs are not about smoking. There is no oxygen on Vesper. You could strike a match in the yard all day and get nothing.<br><br>The air out there is two thirds plasma. <b>The only thing on this planet that can make it burn is the oxygen you brought with you.</b> A leaking suit does not suffocate you here. It lights you, from the collar down.<br><br>Check your seals. Do not vent tanks outdoors. Do not open the habitation airlocks both at once.<br><br>And stay out of shaft 3 until Survey has looked at that wall.")],
    D: "/obj/structure/dresser",
    j: ["/obj/structure/table/wood", "/obj/item/toy/cards/deck", "/obj/item/reagent_containers/food/drinks/bottle/vodka", "/obj/item/storage/fancy/cigarettes"],
    N: MINER,
    // The suit room
    L: named("/obj/structure/closet/secure_closet/miner", "miner's locker"),
    U: "/obj/machinery/suit_storage_unit",
    W: ["/obj/structure/rack", "/obj/item/clothing/mask/gas", "/obj/item/clothing/mask/gas", "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/suit/space/orange", "/obj/item/clothing/head/helmet/space/orange", "/obj/item/extinguisher"],
    Y: "/obj/structure/closet/emcloset",
    y: "/obj/structure/closet/firecloset",
    n: ["/obj/structure/chair/stool", "/obj/item/clothing/head/hardhat/orange"],
    // The mess
    K: ["/obj/structure/table", "/obj/machinery/microwave"],
    k: ["/obj/structure/table", "/obj/item/reagent_containers/food/snacks/donkpocket", "/obj/item/kitchen/knife", "/obj/item/trash/plate"],
    z: "/obj/structure/closet/secure_closet/freezer/kitchen",
    V: "/obj/machinery/vending/coffee",
    v: "/obj/machinery/vending/snack",
    T: ["/obj/structure/table", "/obj/item/trash/plate", "/obj/item/kitchen/fork"],
    t: ["/obj/structure/table", "/obj/item/reagent_containers/food/drinks/coffee", "/obj/item/trash/can"],
    "<": o("/obj/structure/chair", { dir: EAST }),
    ">": [o("/obj/structure/chair", { dir: WEST }), BONES],
    "]": o("/obj/structure/chair", { dir: WEST }),
    // The washroom and the stores
    "!": o("/obj/machinery/shower", { dir: SOUTH }),
    "?": "/obj/structure/toilet",
    1: [named("/obj/structure/closet/crate/freezer", "ration crate"), ...many("/obj/item/reagent_containers/food/snacks/donkpocket", 4)],
    2: ["/obj/structure/closet/crate", "/obj/item/storage/box/lights/mixed", "/obj/item/soap", "/obj/item/stack/cable_coil"],
    3: ["/obj/structure/rack", "/obj/item/storage/box/survival", "/obj/item/storage/box/survival", "/obj/item/flashlight/lantern", "/obj/item/extinguisher"],
    4: [named("/obj/structure/closet/crate/internals", "spare air"), "/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/breath", "/obj/item/clothing/mask/breath"],
  }, [
    "                 ",
    " oOo F    +i- Zq ",
    "  d              ",
    "                 ",
    "                 ",
    " RQ  H    e    l ",
    "                 ",
    " a a D    L L LL ",
    "   N           n ",
    " a r             ",
    "                 ",
    " a a j    U W Yy ",
    "                 ",
    " KkzV     ! !  1 ",
    "               2 ",
    " <T>             ",
    " <t]           3 ",
    "    v     ? ?  4 ",
    "                 ",
  ], "the habitat's furniture");
  // How it was left: tracked dust, old blood, and the corridor the night shift walked up and down
  d.lay({ x: DIRT, b: OLD_BLOOD, g: "/obj/effect/decal/cleanable/glass", s: "/obj/item/shard", c: "/obj/item/cigbutt", t: "/obj/item/light/tube/broken", M: MINER, p: ["/obj/item/pickaxe", DIRT], h: ["/obj/item/clothing/head/hardhat/orange", DIRT] }, [
    "                 ",
    "    x  x         ",
    "   b    x  x     ",
    "    x  x     b   ",
    "  x     t        ",
    "       x    x    ",
    "   p   xx        ",
    "    x  x         ",
    "  x     x   x    ",
    "       xM  x  x  ",
    "   b   x     h   ",
    "        x        ",
    "    p  x         ",
    "       x    x    ",
    "   c   xx        ",
    "        x        ",
    "     x x   b     ",
    "  x     x        ",
    "                 ",
  ], "the habitat's mess");
  d.trim(":", "brown").trim("c", "blue").paint("w", "blue", "checker").trim("s", "yellow").trim("m", "bar").trim("b", "neutral");
  d.stripes("E", blank(17, 19, { 9: "               E" }));
  d.hang({
    l: deadLight(),
    L: light(),
    b: deadBulb(),
    a: mount("/obj/machinery/airalarm", "alarm"),
    f: mount("/obj/structure/extinguisher_cabinet", "cabinet"),
    m: mount("/obj/structure/mirror", "mirror"),
    k: mount("/obj/structure/sink", "sink"),
    n: mount("/obj/structure/noticeboard", "sign"),
    1: sign("departments/medbay/alt", "INFIRMARY", "Report all suit breaches. Report all itching."),
    2: sign("warning/vacuum/external", "HABITAT AIRLOCK", "DO NOT OPEN BOTH DOORS AT ONCE. Both doors are open."),
    3: sign("poster/official/safety_internals", "CHECK YOUR SEALS", "A poster of a smiling miner giving a thumbs up beside a pressure gauge. Somebody has drawn the gauge's needle in the red."),
    4: sign("poster/official/work_for_a_future", "WORK FOR A FUTURE", "NINE MONTHS OVER QUOTA. A banner pinned across the corner reads: THANK YOU, NIGHT SHIFT!"),
  }, [
    "                 ",
    "   l   L    l    ",
    " a             f ",
    "                 ",
    "        1        ",
    "                 ",
    "                 ",
    "  b        3 l   ",
    "               a ",
    "                 ",
    "       l         ",
    " n             2 ",
    "                 ",
    "   l   L  b   b  ",
    " 4               ",
    "                 ",
    "          m k    ",
    " f      l        ",
    "                 ",
  ], "the habitat's fittings");
}

// ---- the vault ----
function vault(g: PlanetGrid) {
  const d = new Draft(g, 44, 86, [
    "###########",
    "#vvvvv#aaa#",
    "#vcccv#aaa#",
    "#vcccvVaaaD",
    "#vcccv#aaa#",
    "#vvvvv#aaa#",
    "#vvvvv#aaa#",
    "###########",
  ], "Site 9's vault");
  d.lay({
    "#": rwall,
    v: room(P.VAULT),
    c: room(P.CIRCUIT),
    a: room(P.DARK),
    V: room(P.DARK, named("/obj/machinery/door/airlock/vault", "Site Vault"), o("/obj/structure/barricade/wooden", { name: "nailed-up doorway", desc: "Planks across the vault door, hammered in from this side by somebody in a hurry. They have been worked at from this side since, patiently, with a pick." })),
    D: room(P.DARK, named("/obj/machinery/door/airlock/highsecurity", "Strongroom")),
  });
  d.lay({
    A: [o("/obj/structure/fluff/divine/conduit", { name: "the thing from shaft 3", desc: "A stone the night shift carried up out of the hall behind the wall. It is warm, and it leans very slightly toward the Heart, wherever in this building you stand it. The director locked it in here and left." }), OLD_BLOOD],
    k: [named("/obj/structure/closet/crate/secure/gear", "site strongbox"), "/obj/item/stack/spacecash/c1000", "/obj/item/stack/spacecash/c1000", "/obj/item/stack/sheet/mineral/diamond", "/obj/item/stack/sheet/mineral/diamond", "/obj/item/claim_flag/nanotrasen", "/obj/item/claim_flag/nanotrasen"],
    j: ["/obj/structure/rack", "/obj/item/pickaxe/drill/jackhammer", "/obj/item/gun/energy/kinetic_accelerator", "/obj/item/t_scanner/adv_mining_scanner", "/obj/item/clothing/glasses/meson"],
    G: [named("/obj/structure/closet/crate/engineering", "refined plasma, bonded"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 })],
    S: "/obj/structure/safe",
    f: "/obj/structure/filingcabinet",
    b: OLD_BLOOD,
    // The strongroom: where the last of the day shift held the door
    s: "/obj/structure/barricade/sandbags",
    t: ["/obj/structure/table/reinforced", paper("vault register", "<b>D237 0340.</b> Deposited by order of the Director: one (1) artefact, stone, ex shaft 3. Carried here by four of night shift, who did not want to let go of it.<br><br>They have not left. They are standing at the outer door. They are not doing anything. They are just <i>facing</i> it.<br><br><b>0355.</b> Director says nail it shut and come to the pad.<br><br><b>0358.</b> Nailed. Going."), "/obj/item/pen"],
    h: ["/obj/item/crowbar", "/obj/item/stack/sheet/mineral/wood", DIRT],
    d: [DEAD, "/obj/item/clothing/suit/armor/vest", "/obj/item/flashlight/seclite"],
    M: MINER,
    x: DIRT,
  }, [
    "           ",
    " k   S  f  ",
    "  b        ",
    " j A    hs ",
    "         s ",
    " G     M   ",
    "     b td  ",
    "           ",
  ].map((r) => r.replace(/_/g, " ")), "the vault's contents");
  d.stripes("c", d.plan.map((r) => r.replace(/[^c]/g, " ")), "red");
  d.trim("a", "red");
  d.hang({ l: deadBulb(), L: bulb(), s: sign("warning/securearea", "SITE VAULT", "BONDED STORE. TWO SIGNATURES. Under it, gouged into the wall with something hard: GIVE IT BACK.") }, blank(11, 8, { 1: "   L    l", 6: "        s" }));
}

// ---- the pump house ----
function pumpHouse(g: PlanetGrid) {
  const d = new Draft(g, 63, 87, [
    "#############",
    "#eeeeeeeeeee#",
    "#eeeeeeeeeee#",
    "#___eeeee___#",
    "D___eeeee___D",
    "#___________#",
    "#############",
  ], "Site 9's pump house");
  d.lay({ "#": wall, e: room(P.REINFORCED), _: room(P.DARK), D: door("engineering", "Pump House", P.DARK) });
  d.pipes([
    "             ",
    "  T T - T T  ",
    "  ---------  ",
    "      P      ",
    "      -      ",
    "      -      ",
    "             ",
  ], { T: "/obj/machinery/atmospherics/components/unary/tank/toxins", P: named("/obj/machinery/atmospherics/components/binary/pump", "trunk pump") }, { colour: "general", visible: true });
  d.lay({
    c: "/obj/structure/frame/computer",
    C: ["/obj/structure/frame/computer", "/obj/item/shard"],
    t: ["/obj/structure/table/reinforced", paper("pump log", "<b>PUMP HOUSE, TRUNK 9-A</b><br><br>D229. Wells 1 to 8 nominal. Line pressure nominal. Nothing ever goes wrong with this job.<br>D233. Pressure up a quarter on all eight. Nobody touched anything.<br>D234. Up again. It comes in beats. I put my hand on the trunk and counted: forty-one, nineteen, forty-one.<br>D235. Three wells seized overnight. Went out to look. The bores are full of crystal to the collar. It was not there yesterday.<br>D236. The other five are still pumping and I have not got them switched on."), "/obj/item/wrench", "/obj/item/analyzer"],
    k: [o("/obj/structure/chair/office", { dir: WEST }), "/obj/item/clothing/head/hardhat/orange"],
    v: P.VALVE,
    m: "/obj/machinery/meter",
    y: "/obj/structure/closet/firecloset",
    r: ["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/pipe_dispenser", "/obj/item/clothing/glasses/meson"],
    M: MINER,
    x: DIRT,
    o: OIL,
    b: [BONES, "/obj/item/wrench"],
  }, [
    "             ",
    "             ",
    "             ",
    " cC  v m v y ",
    " tk       M  ",
    " r  x o  b x ",
    "             ",
  ], "the pump house's furniture");
  d.stripes("e", d.plan.map((r) => r.replace(/[^e]/g, " ")));
  d.trim("_", "yellow");
  d.hang({ l: deadLight(), L: light(), s: sign("warning/nosmoking", "TRUNK 9-A", "RAW PLASMA, EIGHT WELLS. ISOLATE BEFORE YOU OPEN ANYTHING."), a: mount("/obj/machinery/airalarm", "alarm") }, blank(13, 7, { 1: "   l     L", 5: "  s      a" }));
}

// ---- the refinery hall ----
function refinery(g: PlanetGrid) {
  const d = new Draft(g, 63, 73, [
    "#########################",
    "#eeeeeeeeeeeeeeeeeeeeeee#",
    "#eeeeeeeeeeeeeeeeeeeeeee#",
    "#:::::::::::::::::::::::#",
    "#:::::::::::::::::::::::#",
    "D:::::::::::::::::::::::#",
    "#:::::::::::::::::::::::D",
    "#_______________::::::::#",
    "#_______________::::::::#",
    "#_______________::::::::#",
    "#_______________::::::::#",
    "#######D######h##########",
  ], "Site 9's refinery");
  d.lay({
    "#": wall,
    h: hole,
    e: room(P.REINFORCED),
    ":": room(P.TILE),
    _: room(P.PLATING),
    D: door("mining/glass", "Refinery"),
  });
  // The liquid line along the north wall: in from the pump house, through four chillers, out into canisters
  d.pipes([
    "                         ",
    " ----------------------  ",
    "   F  F  F  F    C C C   ",
    "                         ",
    "                         ",
    "                         ",
    "                         ",
    "                         ",
    "                         ",
    "                         ",
    "                         ",
    "                         ",
  ], {
    F: named("/obj/machinery/atmospherics/components/unary/thermomachine/freezer", "plasma chiller"),
    C: named("/obj/machinery/atmospherics/components/unary/portables_connector", "filling point"),
  }, { colour: "general", visible: true });
  const frame = named("/obj/structure/frame/machine", "stripped press", "The frame of an ore press. Everything that could be unbolted from it has been, and carried off somewhere, carefully.");
  d.lay({
    // The filling points: one full, one that was never filled, one gone
    f: CANISTER,
    n: EMPTY_CANISTER,
    v: P.VALVE,
    m: "/obj/machinery/meter",
    // The solids line along the south wall: ore in at the west end, sheet out at the east
    B: ["/obj/structure/ore_box", o("/obj/item/stack/ore/plasma", { amount: 30 })],
    U: "/obj/machinery/mineral/unloading_machine",
    ">": o("/obj/machinery/conveyor", { dir: EAST }),
    X: "/obj/machinery/mineral/processing_unit",
    K: "/obj/machinery/mineral/stacking_machine",
    R: [named("/obj/structure/closet/crate/engineering", "refined plasma"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), o("/obj/item/stack/sheet/mineral/plasma", { amount: 30 })],
    O: [o("/obj/item/stack/ore/plasma", { amount: 12 }), DIRT],
    p: frame,
    q: ["/obj/structure/closet/crate/miningcar", o("/obj/item/stack/ore/plasma", { amount: 20 })],
    r: ["/obj/structure/rack", "/obj/item/pickaxe", "/obj/item/storage/bag/ore", "/obj/item/clothing/glasses/meson"],
    // The foreman's end
    c: "/obj/structure/frame/computer",
    T: ["/obj/structure/table/reinforced", paper("production board", "<b>REFINERY, WEEK 34</b><br><br>Mon: 212 sheet, 40 canisters.<br>Tue: 208 sheet, 41 canisters.<br>Wed: 0 sheet. Night shift took the presses apart. Neatly. The parts are stacked by size. They will not say why.<br>Thu: 0 sheet. Canister line still running. Nobody is running it.<br>Fri:"), "/obj/item/clipboard"],
    t: ["/obj/structure/table/reinforced", "/obj/item/reagent_containers/food/drinks/coffee", "/obj/item/radio"],
    k: [o("/obj/structure/chair/office", { dir: SOUTH }), BONES, "/obj/item/clothing/suit/hazardvest"],
    L: "/obj/structure/closet/secure_closet/miner",
    y: "/obj/structure/closet/firecloset",
    s: [named("/obj/structure/closet/crate", "press parts, sorted"), "/obj/item/stack/sheet/metal", "/obj/item/stack/rods", "/obj/item/stock_parts/manipulator", "/obj/item/stock_parts/matter_bin", "/obj/item/stock_parts/micro_laser"],
    M: MINER,
    J: DRILLER,
    x: DIRT,
    o: OIL,
    b: [BONES, "/obj/item/pickaxe"],
  }, [
    "                         ",
    "                         ",
    "                 f n     ",
    "  v     m     v      m   ",
    "     x          M   x    ",
    "   x       o       x     ",
    "         x    b          ",
    "     p   p   p   ckc     ",
    " BU>>>X>>>K>R    TtT     ",
    "   O   x     J           ",
    " qq r  s   p    L L y    ",
    "                         ",
  ], "the refinery's machines");
  d.stripes("e", d.plan.map((r) => r.replace(/[^e]/g, " ")));
  d.stripes("_", d.plan.map((r) => r.replace(/[^_]/g, " ")));
  d.decal("b", blank(25, 12, { 2: "                 b b b" }), "/obj/effect/turf_decal/bot");
  d.trim(":", "brown");
  d.decal("a", blank(25, 12, { 9: "       a", 10: "       a" }), "/obj/effect/turf_decal/arrows", { dir: SOUTH });
  d.hang({
    l: deadLight(),
    L: light(),
    a: mount("/obj/machinery/airalarm", "alarm"),
    f: mount("/obj/structure/extinguisher_cabinet", "cabinet"),
    1: sign("warning/nosmoking", "CANISTER LINE", "FILL TO THE MARK AND NO FURTHER. ROLL, DO NOT DRAG."),
    2: sign("poster/official/safety_eye_protection", "EYES", "A poster about goggles. The eyes on it have been coloured in violet, with care."),
    3: sign("warning/enginesafety", "PRESS LINE", "LOCK OUT BEFORE YOU REACH IN. The lock-out tags are all still hanging on their hooks."),
  }, blank(25, 12, { 1: "    l      L       l  1", 4: " f", 5: "                       a", 10: "      l  3      l     2" }), "the refinery's fittings");
}

// ---- the tank farm ----
function tankFarm(g: PlanetGrid) {
  const [x0, y0, x1, y1] = [78, 87, 97, 93];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      g.clearObjs(x, y);
      g.setTurf(x, y, P.DARK);
      if (y === y0) g.add(x, y, "/obj/effect/turf_decal/stripes/line");
      if (y === y1) g.add(x, y, "/obj/effect/turf_decal/stripes/line", { dir: NORTH });
      if (x === x0) g.add(x, y, "/obj/effect/turf_decal/stripes/line", { dir: WEST });
      if (x === x1) g.add(x, y, "/obj/effect/turf_decal/stripes/line", { dir: EAST });
    }
  }
  const tank = (x: number, y: number, kind: string) => {
    for (const [q, dx, dy] of [["sw", 0, 0], ["se", 1, 0], ["nw", 0, 1], ["ne", 1, 1]] as const) g.add(x + dx, y + dy, P.TANK(q, kind));
  };
  // Two rows of three, with the header between them
  const line = new Pipeline();
  line.run([76, 90], [95, 90]);
  [80, 86, 92].forEach((x, i) => {
    tank(x, 87, i === 1 ? "tank_burst" : "tank");
    tank(x, 91 + 1, "tank");
    line.run([x, 90], [x, 91]);
    line.run([x, 90], [x, 89]);
  });
  line.place(g, (x, y) => y === 90 || y === 89 || y === 91);
  // What the burst one let go: set hard across the bund, and growing
  for (const [x, y] of [[84, 87], [85, 87], [85, 88], [84, 88], [85, 89], [84, 89], [83, 87], [88, 87], [88, 88]]) {
    g.setTurf(x, y, V("slag"));
    if (prob(45)) g.add(x, y, pick([P.SHARDS, CRYSTAL, P.SHARDS]));
  }
  g.add(96, 90, P.VALVE);
  g.add(96, 92, "/obj/structure/sign/warning/nosmoking", { name: "TANK FARM", desc: "SIX TANKS, REFINED. NO NAKED OXYGEN INSIDE THE BUND. Tank 2 has been crossed out." });
  g.add(96, 88, P.FLOODLIGHT_DEAD);
  g.add(79, 90, BONES);
  g.add(79, 90, "/obj/item/analyzer");
}

// ---- the canister shed ----
function canisterShed(g: PlanetGrid) {
  const d = new Draft(g, 90, 70, [
    "########",
    "#p_pp_p#",
    "#______#",
    "#p____p#",
    "#______#",
    "#______#",
    "D______#",
    "#______#",
    "#p____p#",
    "#______#",
    "#p____p#",
    "#______#",
    "###D####",
  ], "Site 9's canister shed");
  d.lay({ "#": wall, _: room(P.DARK), p: room(P.PLATING, "/obj/effect/turf_decal/bot"), D: door("external", "Canister Shed", P.DARK) });
  d.lay({
    C: CANISTER,
    E: EMPTY_CANISTER,
    P: PUMP,
    r: ["/obj/structure/rack", "/obj/item/wrench", "/obj/item/wrench", "/obj/item/analyzer", "/obj/item/tank/internals/plasma/full"],
    t: ["/obj/structure/table", paper("fuel store ledger", "<b>CANISTER SHED</b><br><br>In: 6 full, off the line, D236.<br>Out: none. No ship.<br>Empties: 2. Pumps: 2, both serviceable.<br><br>Every red canister in here is ship fuel. Roll one to a fuel port, wrench it down, and the port takes what the heaters will hold.<br><br><i>In another hand:</i> they are yours. Take them and go."), "/obj/item/pen"],
    x: DIRT,
    b: [BONES, "/obj/item/clothing/head/hardhat/orange"],
  }, [
    "        ",
    " C CC C ",
    "    x   ",
    " C    C ",
    "        ",
    "   x    ",
    "     b  ",
    "        ",
    " E    P ",
    "  x     ",
    " E    P ",
    " r    t ",
    "        ",
  ], "the canister shed's stock");
  d.trim("_", "red");
  d.hang({
    l: deadLight(),
    L: light(),
    s: sign("warning/nosmoking", "FUEL STORE", "Every red canister in this shed is ship fuel: roll one to a fuel port, wrench it down, and the port takes what the heaters will hold. The white ones are empty. Run a pump into one out in the yard and you are bottling sky: two thirds of it is plasma, and the port takes only the plasma."),
    f: mount("/obj/structure/extinguisher_cabinet", "cabinet"),
  }, blank(8, 13, { 1: "  s", 5: " L", 7: "      l", 11: "    f" }), "the canister shed's fittings");
}

// ---- the power shed ----
function powerShed(g: PlanetGrid) {
  const d = new Draft(g, 90, 60, [
    "########",
    "#______#",
    "#______#",
    "D______#",
    "#______#",
    "#______h",
    "########",
  ], "Site 9's power shed");
  d.lay({ "#": wall, h: hole, _: room(P.PLATING), D: door("engineering", "Generators", P.PLATING) });
  d.lay({
    G: "/obj/machinery/power/port_gen/pacman",
    S: "/obj/machinery/power/smes",
    c: "/obj/structure/frame/computer",
    t: ["/obj/structure/table", o("/obj/item/stack/sheet/mineral/plasma", { amount: 12 }), "/obj/item/stack/cable_coil", "/obj/item/clothing/gloves/color/yellow"],
    k: P.CABLE_DRUM,
    b: P.BARREL,
    o: OIL,
    x: DIRT,
    M: MINER,
  }, [
    "        ",
    " G G  S ",
    "  o     ",
    "    x   ",
    "     M  ",
    " tc  kb ",
    "        ",
  ], "the power shed's machines");
  d.cables(blank(8, 7, { 2: " ------", 3: "------", 1: "      -" }));
  d.hang({ l: deadBulb(), s: sign("warning/electricshock", "GENERATORS", "The fuel for these was never short. The will to keep feeding them was.") }, blank(8, 7, { 1: "    l", 5: "   s" }));
}

// ---- the yards ----
function yard(g: PlanetGrid) {
  const put = (x: number, y: number, ...objs: Thing[]) => {
    for (const ob of objs) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
  };
  const slab = (x: number, y: number) => g.getTurf(x, y) === P.CONCRETE;
  // The road in: edged in white from the gate to the refinery door, with the stop line at the gatehouse
  for (let y = SITE.y0 - 3; y <= 72; y++) {
    if (slab(69, y)) g.add(69, y, "/obj/effect/turf_decal/stripes/white/line", { dir: WEST });
    if (slab(71, y)) g.add(71, y, "/obj/effect/turf_decal/stripes/white/line", { dir: EAST });
  }
  for (const x of [69, 70, 71]) if (slab(x, 58)) g.add(x, 58, "/obj/effect/turf_decal/stripes/line", { dir: NORTH });
  put(73, 56, named("/obj/structure/barricade/security", "barrier arm", "The gate's barrier, off its post and lying beside the road."));
  // The loading yard: bays marked out east of the road, freight in some of them
  for (const [bx, by] of [[74, 62], [78, 62], [82, 62], [74, 67], [78, 67], [82, 67]]) {
    for (let y = by; y < by + 3; y++) {
      for (let x = bx; x < bx + 3; x++) {
        if (!slab(x, y)) continue;
        if (y === by) g.add(x, y, "/obj/effect/turf_decal/stripes/line");
        if (y === by + 2) g.add(x, y, "/obj/effect/turf_decal/stripes/line", { dir: NORTH });
        if (x === bx) g.add(x, y, "/obj/effect/turf_decal/stripes/line", { dir: WEST });
        if (x === bx + 2) g.add(x, y, "/obj/effect/turf_decal/stripes/line", { dir: EAST });
      }
    }
  }
  put(75, 63, named("/obj/structure/closet/crate/large", "outbound shipment"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 40 }));
  put(75, 64, named("/obj/structure/closet/crate/large", "outbound shipment"));
  put(76, 63, "/obj/structure/closet/crate/engineering");
  put(79, 63, P.BARRELS);
  put(80, 64, P.BARREL);
  put(83, 68, "/obj/vehicle/ridden/atv", OIL);
  put(79, 68, "/obj/structure/closet/crate/miningcar", o("/obj/item/stack/ore/plasma", { amount: 30 }));
  put(75, 68, named("/obj/structure/closet/crate", "empties"), "/obj/item/tank/internals/plasma", "/obj/item/tank/internals/plasma");
  put(86, 70, P.CABLE_DRUM);
  put(86, 61, P.SPOIL_HEAP);
  // The night shift, standing in the yard
  put(66, 66, MINER);
  put(73, 70, MINER);
  put(64, 62, "/obj/item/claim_flag/nanotrasen", BONES);
  put(67, 69, BONES, "/obj/item/pickaxe");
  put(81, 59, CRYSTAL);
  put(66, 61, P.SHARDS);
  put(72, 65, DIRT);
  put(68, 63, OIL);
  // Work lights at the corners of the yard, and the ones along the lanes
  put(62, 60, P.FLOODLIGHT);
  put(87, 72, P.FLOODLIGHT_DEAD);
  put(87, 56, P.FLOODLIGHT);
  put(57, 85, P.FLOODLIGHT_DEAD);
  put(43, 94, P.FLOODLIGHT);
  put(98, 56, P.FLOODLIGHT_DEAD);
  // The lines out of the pump house: down into the refinery's north wall, and round to the west for the flare stub
  const line = new Pipeline();
  line.run([69, 86], [69, 85]);
  line.run([62, 90], [59, 90], [59, 87]);
  line.place(g, () => true);
  put(59, 86, P.OUTFALL, o("/obj/structure/sign/warning/fire", { name: "RELIEF VENT", desc: "STAND CLEAR. This is where the pump house let go of whatever it couldn't hold. The ground round it is glass." }));
  for (const [x, y] of [[59, 86], [58, 86], [59, 85], [60, 86], [58, 85]]) g.setTurf(x, y, V("slag"));
  // Along the west fence, behind the habitat: where they tipped what they didn't want
  put(43, 70, P.BARRELS);
  put(43, 72, P.BARREL);
  put(43, 76, P.SPOIL_HEAP);
  put(43, 82, "/obj/structure/closet/crate/trashcart");
  put(43, 79, DIRT, "/obj/item/pickaxe");
  put(56, 86, P.CORE_RACK);
  put(56, 88, P.CORE_RACK);
  put(57, 92, named("/obj/structure/closet/crate/science", "survey's crate"), "/obj/item/mining_scanner", paper("survey report, shaft 3", "<b>TO THE DIRECTOR, FROM SURVEY</b><br><br>You asked what the wall is. It is plasma glass, cast in one piece, a metre thick and something over two hundred metres long. We cannot date it. The crystal growing <i>on</i> it is older than anything we can date.<br><br>You asked what it is for. A wall is for keeping something in or keeping something out. There is nothing on our side of it.<br><br>You asked whether it is safe to cut. <b>No.</b><br><br><i>Stamped across it:</i> NOTED. PROCEED."));
  // Behind the tank farm and the shed: the laydown
  put(98, 84, P.CABLE_DRUM);
  put(98, 83, P.BARREL);
  put(93, 57, "/obj/structure/closet/crate/engineering/electrical");
  put(95, 57, P.BARRELS);
  put(91, 56, named("/obj/structure/reagent_dispensers/watertank", "wash-down tank"));
  put(98, 62, MINER);
}
