// The Syndicate's survey vessel "SSV Long Division" (a departure, docs/2026-12-20-space.md), drawn in layers
// (drafting.ts). She is a covert ship, and built like one: black plastitanium with shutters over every port, lit red
// so that nothing shows from outside. Her bridge is in the prow, with a listening post, a burn bin and a chart of who
// has filed on which world. Behind it two wings stand out from a spine of a corridor: the crew's quarters to port,
// where three explorers sleep between surveys, and to starboard a lab for the orange compound, with what the last crew
// left of it under glass and an observation cell nobody likes to talk about. At her waist are the mess and the sick
// bay; then the hold, as wide as she goes, with the arms and suit room at one end and the lock at the other; and a
// forked tail of two engine pods either side of her reactor, three thrusters a side fed through a fuel port in each
// pod. One tank in the stern feeds a main up her spine, and a vent off it in every room.
// In a frontier round (docs/2026-12-21-frontier.md) she is the company's cutter: nobody sleeps in her, so the sleepers
// are bunks, her doors answer to the Syndicate's cards, a reactor stands in the stern where the generator did, a shield
// generator where the rover was parked, a cannon looks out of the arms room, half the marked deck in the hold is a
// cargo pad, and the bridge has a sensors and a tactical station.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { world, type MapJson } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Sign } from "../objects/signs";
import { sectors } from "./overmap";
import { claims } from "./claims";
import { pick } from "../util";
import { defineType } from "../../engine/typetree";
import { Draft, at, many, mount, named, o, paper, type Mark, type Mount } from "./drafting";
import { HELM } from "./helm";
import { FUEL_PORT } from "./engines";
import { PORT } from "./ships";
import { isFrontier } from "../frontier/mode";
import { shipAccess } from "../frontier/access";
import * as FR from "../frontier/parts";

const AREA = "/area/shuttle/syndicate_explorer";
defineType(AREA, "/area/shuttle", { name: "SSV Long Division", blobAllowed: false, ambientsounds: ["sound/ambience/ambidanger.ogg", "sound/ambience/ambitech.ogg"] });
const SURVEYORS = "syndicate_explorers";

// ---- what she is made of ----
const HULL = "/turf/closed/wall/mineral/plastitanium";
const BULKHEAD = "/turf/closed/wall/mineral/plastitanium/nodiagonal";
const PORT_GLASS = "/obj/effect/spawner/structure/window/plastitanium";
const BLACK = "/turf/open/floor/mineral/plastitanium";
const RED = "/turf/open/floor/mineral/plastitanium/red";
const DARK = "/turf/open/floor/plasteel/dark";
const WHITE = "/turf/open/floor/plasteel/white";
const PLATING = "/turf/open/floor/plating";
const HATCH = "/obj/machinery/door/airlock/hatch";
/** The ship runs dark: her lamps are red, except where somebody has to read a label */
const DIM = "#ff7a66";
/** One button on the bridge drops the shutters over every port she has */
const SHUTTERS = "long_division_ports";

// ---- what only she carries: sprites of their own, tools/scripts/art/make_space_surveyor_icons.py ----
const ICONS = "icons/vm/space/surveyor";
const INTERCEPT = "/obj/structure/intercept_set";
defineType(INTERCEPT, "/obj/structure", { name: "intercept set", desc: "A cabinet of receivers wired to the whip aerial on the prow, with two reels that never stop. It is tuned to every frequency Nanotrasen uses and one that nobody will admit to.", icon: ICONS, iconState: "intercept_set", anchored: true, density: true, lightRange: 2, lightPower: 0.6, lightColor: "#5DFC8A" });
/** What the set has on its reels, a line at a time */
const HEARD = [
  "Station cargo, asking its bridge where the mining shuttle has got to.",
  "A carrier in Draconic, close, counting something off.",
  "Two of Nanotrasen's survey channels, both open, neither saying a word. They are listening too.",
  "A farm report from the green world, read out slowly by somebody who has all day.",
  "Nothing from the white world. There is never anything from the white world.",
  "A station doctor, paging somebody who is not going to answer.",
  "Under the static, on no band the set has a name for, something that keeps time.",
];
/** /obj/structure/intercept_set: a hand on the headset, and you hear what it is hearing */
class InterceptSet extends Structure {
  override type = INTERCEPT;
  private quiet = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.quiet) return true;
    this.quiet = world.time + 30;
    this.playSound("sound/machines/terminal_prompt.ogg", 20, true);
    const charted = [...sectors.values()].filter((S) => S.known).length;
    user.toChat(`<span class='notice'>You hold one side of the headset to your ear.</span> <i>${pick(HEARD)}</i>`);
    if (charted) user.toChat(`<span class='notice'>The tally taped to the cabinet says ${charted} sector${charted === 1 ? " has" : "s have"} been named on the air so far.</span>`);
    return true;
  }
}
registerType(INTERCEPT, InterceptSet);
const CAGE = "/obj/structure/sample_cage";
defineType(CAGE, "/obj/structure", { name: "sample 3", desc: "A lab cage, welded shut and tagged LD-7/3. The tag says forty grams. The bottle holds a finger's width of something orange, which is brighter than the lamp over it.", icon: ICONS, iconState: "sample_cage", anchored: true, density: true, lightRange: 2, lightPower: 0.7, lightColor: "#FF8A1F" });
/** /obj/structure/sample_cage: welded shut, and warm */
class SampleCage extends Structure {
  override type = CAGE;
  private still = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.still) return true;
    this.still = world.time + 20;
    user.toChat("<span class='notice'>The glass is warm under your hand. In the bottle, the orange leans toward it.</span>");
    return true;
  }
}
registerType(CAGE, SampleCage);
const CHART = "/obj/structure/sign/claims_chart";
defineType(CHART, "/obj/structure/sign", { name: "claims chart", desc: "Four worlds and a station on a board, with red string run from pin to pin and a ring drawn round the station. The note pinned under it says: they file on Thursdays.", icon: ICONS, iconState: "claims_chart", buildableSign: 0 });
/** /obj/structure/sign/claims_chart: its pins say which worlds are charted, and whose markers stand on them */
class ClaimsChart extends Sign {
  override type = CHART;
  override examine(user: Mob) {
    const l = super.examine(user);
    for (const [id, pin] of [["verdance", "green"], ["isenmark", "white"], ["vesper", "violet"], ["saffra", "orange"]]) {
      const S = sectors.get(id);
      if (!S) continue;
      const flags = claims(S);
      const ours = flags.get("syndicate") ?? 0;
      const theirs = Math.max(0, ...[...flags].filter(([side]) => side !== "syndicate").map(([, n]) => n));
      if (!S.known) l.push(`The ${pin} pin has no name under it. Nobody aboard has charted that world yet.`);
      else if (ours > theirs) l.push(`The ${pin} pin is <b>${e(S.name)}</b>, and a red flag stands in it: filed, and the Syndicate's until a court says otherwise.`);
      else if (ours) l.push(`The ${pin} pin is <b>${e(S.name)}</b>. The marker is down, and <span class='warning'>so is somebody else's</span>: that is a year in court.`);
      else if (theirs) l.push(`The ${pin} pin is <b>${e(S.name)}</b>, and <span class='warning'>somebody has filed there first</span>.`);
      else l.push(`The ${pin} pin is <b>${e(S.name)}</b>: charted, and nobody's yet.`);
    }
    return l;
  }
}
registerType(CHART, ClaimsChart);
const BURN = "/obj/structure/burn_bin";
defineType(BURN, "/obj/structure", { name: "burn bin", desc: "A steel drum with holes punched in it, kept alight. Drafts of filings go in, and anything with a real name on it.", icon: ICONS, iconState: "burn_bin", anchored: true, density: true, lightRange: 2, lightPower: 0.7, lightColor: "#FAA019" });
/** /obj/structure/burn_bin: paper, folders and photographs put in it are gone */
class BurnBin extends Structure {
  override type = BURN;
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.isType("/obj/item/paper") || item.isType("/obj/item/folder") || item.isType("/obj/item/photo")) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} drops ${e(item.name)} into ${e(this.name)}. It curls, and is gone.</span>`, `<span class='notice'>You drop ${e(item.name)} into ${e(this.name)}. Whatever it said, it never said it.</span>`);
      this.playSound("sound/items/welder.ogg", 25, true);
      item.qdel();
      return true;
    }
    return super.attackBy(item, user, params);
  }
}
registerType(BURN, BurnBin);

export function syndicateSurveyor(): MapJson {
  const F = isFrontier();
  /** What a frontier round has, or what the station's has */
  const fr = <A, B>(frontier: A, station: B) => (F ? frontier : station);
  const access = shipAccess("syndicate");
  const plan = [
    "........##GGG##.........",
    ".......##bbbbb##........",
    "......#GbBBBBBbG#.......",
    ".....##bbBBBBBbb##......",
    ".....#bbbbbbbbbbb#......",
    "...####%%%%1%%%%####....",
    "..#qqqqqqq%c%lllll%%#...",
    ".Gqqqqqqqq%c%lllllRii#..",
    ".#%%%qqqqq2c3lllll6iiG..",
    ".#ww9qQQQQ%c%lllllRii#..",
    ".#ww%qQQQQ%c%lllll%ii#..",
    ".####%%%%%%c%%%%%%####..",
    "....#ggggg%c%mmmmm#.....",
    "....Gggggg4c5mmmmmG.....",
    "....#ggggg%c%mmmmm#.....",
    ".####%%%%%%7%%%%%%####..",
    ".#aaaa%hhhhhhhhhhhhhh###",
    ".#aaaa8hhhhhhkkkkkkhhIxO",
    ".#aaaa%hhhhhhkkkkkkhh###",
    ".#aaaa%hhhhhhhhhhhhhh#..",
    "###A%%%%%%%0%%%%%%%Z###.",
    "#eeeee%%rrrrrrr%%eeeee#.",
    "#eeeee%%rrrrrrr%%eeeee#.",
    "#eeeee#%%%G#G%%%#eeeee#.",
    "##HHH##....#....##HHH##.",
    "..EEE......#......EEE...",
  ];
  const D = Draft.ship("SSV Long Division", plan);
  const floor = (turf: string, ...objs: Mark[]): Mark => ({ turf, area: AREA, objs: objs.flat() as never });
  const door = (name: string, type = HATCH, under = BLACK, opens = access.crew) => floor(under, o(type, fr({ name, reqAccess: [opens] }, { name })), "/obj/machinery/door/firedoor");
  D.lay({
    "#": { turf: HULL, area: AREA },
    "%": { turf: BULKHEAD, area: AREA },
    G: floor(PLATING, PORT_GLASS, o("/obj/machinery/door/poddoor/shutters/preopen", { id: SHUTTERS, name: "port shutter" })),
    R: floor(PLATING, "/obj/effect/spawner/structure/window/reinforced"),
    b: floor(BLACK),
    B: floor(RED),
    c: floor(RED),
    q: floor(DARK),
    Q: floor("/turf/open/floor/carpet/black"),
    w: floor("/turf/open/floor/plasteel/freezer"),
    l: floor(WHITE),
    g: floor("/turf/open/floor/plasteel/checker"),
    m: floor(WHITE),
    i: floor("/turf/open/floor/plasteel/showroomfloor"),
    a: floor(BLACK),
    h: floor(DARK),
    k: floor(RED),
    e: floor(PLATING),
    r: floor(PLATING),
    1: door("Bridge", "/obj/machinery/door/airlock/command/glass", RED, access.command),
    2: door("Crew Quarters"),
    3: door("Compound Lab", "/obj/machinery/door/airlock/research/glass"),
    4: door("Mess", "/obj/machinery/door/airlock/glass"),
    5: door("Sick Bay", "/obj/machinery/door/airlock/medical/glass"),
    6: floor(PLATING, o("/obj/machinery/door/airlock/highsecurity", { name: "Observation" })),
    7: door("Hold", "/obj/machinery/door/airlock/mining/glass", RED),
    8: door("Arms and Suits", "/obj/machinery/door/airlock/security", BLACK, access.security),
    9: floor("/turf/open/floor/plasteel/freezer", o("/obj/machinery/door/airlock", { name: "Head" })),
    A: door("Port Engine Pod", "/obj/machinery/door/airlock/engineering", PLATING),
    Z: door("Starboard Engine Pod", "/obj/machinery/door/airlock/engineering", PLATING),
    0: door("Reactor", "/obj/machinery/door/airlock/engineering/glass", PLATING),
    // The lock: an inner door, the chamber and the outer door, which is where she docks
    I: floor(PLATING, o("/obj/machinery/door/airlock/external", fr({ name: "inner lock", reqAccess: [access.crew] }, { name: "inner lock" })), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: EAST })),
    x: floor(PLATING),
    O: floor(PLATING, o("/obj/machinery/door/airlock/external", fr({ name: "outer lock", reqAccess: [access.crew] }, { name: "outer lock" })), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: WEST }), o("/obj/docking_port/mobile", { ...PORT, id: "syndicate_explorer", name: fr("SV Long Division", "SSV Long Division") })),
    H: floor(PLATING, "/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })),
    E: floor("/turf/open/floor/plating/airless", "/obj/structure/shuttle/engine/propulsion/burst"),
  });

  // ---- the paint on her decks ----
  D.trim("b", "red").trim("q", "neutral").trim("l", "purple").trim("m", "blue").trim("h", "red").trim("a", "red");
  D.stripes("B", plan).stripes("k", plan, "red");

  const explorer = () => o("/obj/effect/mob_spawn/human/syndicate_explorer", { budgetGroup: SURVEYORS });
  const table = "/obj/structure/table/reinforced";
  const glass = "/obj/structure/table/glass";
  const rack = "/obj/structure/rack";
  const crate = (name: string, ...objs: Mark[]) => [o("/obj/structure/closet/crate", { name }), ...(objs.flat() as never[])];
  const locker = (name: string, ...objs: string[]) => [named("/obj/structure/closet/syndicate/personal", name), ...objs];

  // ---- what stands in her ----
  D.lay(
    {
      // ---- the bridge ----
      H: o(HELM, { dir: SOUTH }),
      P: o("/obj/structure/chair/comfy/shuttle", { dir: NORTH, name: "pilot's seat" }),
      n: [table, at("/obj/item/twohanded/binoculars", -5, 5), at("/obj/item/camera", 6, 0), "/obj/item/camera_film", at("/obj/item/gps/science", -2, -6)],
      T: [
        table, at("/obj/item/pen", 8, -4), at("/obj/item/folder/syndicate", -3, 2),
        paper("survey brief LD-7", "<b>SSV LONG DIVISION &mdash; SURVEY BRIEF</b><br><br>Nanotrasen is surveying this sector. So are we, and we were not invited.<br><br><b>1.</b> Chart all four worlds. Plant a claim marker on each: every marker is a filing with the Sol trade courts that NT will spend a year contesting.<br><b>2.</b> The desert world shows an organic compound we have no name for. Bring back samples. Do <i>not</i> sample it personally, whatever the last crew's logs say.<br><b>3.</b> The purple world is plasma all the way up. Fill the spare canisters from the air: the fuel port filters it.<br><b>4.</b> You are a survey crew. The station is not your objective and nobody is coming for you if you make it one.<br><br>Bring the ship back. It is worth more than you are."),
      ],
      C: o("/obj/machinery/computer/crew/syndie", { dir: SOUTH, name: "crew monitor" }),
      t: [table, "/obj/item/flashlight/lamp", at("/obj/item/folder/syndicate/red", 6, -4), at("/obj/item/stamp/denied", -7, -5)],
      // The listening post: a set tuned to the station, and what it has heard
      j: [
        table, at("/obj/item/radio", -5, 4, { name: "intercept handset", desc: "A handheld radio wired into the intercept set. Somebody has taped a list of Nanotrasen's frequencies to the back." }), at("/obj/item/taperecorder", 6, -2),
        paper("intercept log", "<b>0412</b> Station cargo, to somebody called 'the mayor': the wheat is late. So they have people on the green world, and those people answer a radio.<br><b>0530</b> Station science asking its bridge for a long-range scan. Granted. They chart one world for every three minutes of waiting. <i>We chart one for every flight.</i><br><b>0655</b> A carrier in a language the translator calls Draconic, close. A scout, by the size. They plant standards. We file markers. Whoever counts last wins.<br><b>0701</b> Nothing from the white world, ever, on any band. Somebody lives there: the cache team saw smoke.<br><b>0940</b> Something under the desert, on no band at all. The set shook on the table."),
      ],
      "<": o("/obj/structure/chair/office/light", { dir: WEST, name: "listener's chair" }),
      ">": o("/obj/structure/chair/office/light", { dir: EAST }),
      J: o("/obj/machinery/computer/secure_data/syndie", { dir: WEST, name: "court filings terminal" }),
      f: ["/obj/structure/filingcabinet", "/obj/item/folder/syndicate/mining", "/obj/item/folder/syndicate/blue", named("/obj/item/storage/bag/trash", "burn bag", "For whatever the court must never see. It smells of old smoke."), "/obj/item/lighter/greyscale"],
      y: [named("/obj/item/twohanded/required/kirbyplants/dead", "the ship's plant", "It was alive when the last crew signed for it. It is on the manifest, so it stays.")],
      // ---- crew quarters ----
      S: fr<Mark, Mark>(["/obj/structure/bed", "/obj/item/bedsheet/syndie"], explorer()),
      u: locker("explorer's locker", "/obj/item/clothing/suit/hooded/explorer", "/obj/item/clothing/mask/gas/syndicate", "/obj/item/clothing/under/syndicate/tacticool", "/obj/item/storage/fancy/cigarettes/cigpack_syndicate"),
      V: "/obj/machinery/vending/cigarette/syndicate",
      d: [named("/obj/structure/table/wood", "card table"), at("/obj/item/toy/cards/deck/syndicate", -5, 3), at("/obj/item/reagent_containers/food/drinks/bottle/vodka", 8, 6), at("/obj/item/storage/fancy/cigarettes/cigpack_syndicate", 3, -5), at("/obj/item/lighter", -8, -6)],
      D: [named("/obj/structure/table/wood", "card table"), at("/obj/item/toy/figure/syndie", 0, 4), paper("the pool", "<b>WHAT IS UNDER THE DESERT</b><br>Okafor: a machine. 20 cr.<br>Lindqvist: nothing, the seismograph is broken. 20 cr.<br>Brandt: an animal. 5 cr, because nobody takes that bet.<br><br><i>Winner collects when somebody sees it. Seeing it and not coming back does not count.</i>")],
      s: o("/obj/structure/chair/stool", {}),
      // ---- the head ----
      "~": o("/obj/structure/toilet", { dir: EAST }),
      "^": o("/obj/machinery/shower", { dir: EAST }),
      // ---- the compound lab ----
      a: "/obj/machinery/autolathe",
      L: "/obj/machinery/reagentgrinder",
      M: "/obj/machinery/chem_master",
      F: [named("/obj/machinery/smartfridge/chemistry", "sample fridge")],
      v: [
        glass, at("/obj/item/storage/box/beakers", -6, 6), at("/obj/item/reagent_containers/dropper", 7, 2), at("/obj/item/storage/box/syringes", 2, -5),
        paper("sample log", "<b>Sample 1</b> (basalt, burning world): nothing we don't already sell.<br><b>Sample 2</b> (ice core): water. Somebody write that down.<br><b>Sample 3</b> (orange particulate, desert world): the grinder returns a compound the database has never seen. Dr. Achterberg tasted it 'for calibration' and has been answering questions before I ask them. Recommend we bring back as much as the hold takes.<br><br><i>Addendum: his eyes are blue now. They were brown.</i>"),
      ],
      // Sample 3 itself, what is left of it, under glass
      X: CAGE,
      ι: INTERCEPT,
      Δ: BURN,
      K: [glass, at("/obj/machinery/recharger", -5, 4), at("/obj/item/t_scanner/adv_mining_scanner", 7, -2), at("/obj/item/analyzer", -4, -6)],
      k: [glass, at("/obj/item/reagent_containers/glass/beaker/large", -6, 4), at("/obj/item/reagent_containers/glass/beaker/large", 5, 5), at("/obj/item/stack/ore/glass", 0, -4, { name: "sand, desert world" }), at("/obj/item/storage/bag/chemistry", 8, -6)],
      z: [named("/obj/structure/closet/l3closet", "containment suits")],
      Z: [named("/obj/structure/closet/crate/secure/science", "samples 1 and 2"), "/obj/item/stack/ore/iron", "/obj/item/stack/ore/glass", "/obj/item/reagent_containers/glass/bottle", "/obj/item/reagent_containers/glass/bottle"],
      Y: ["/obj/structure/filingcabinet/chestdrawer", paper("filing LD-7/A, draft", "<center><b>IN THE SOL TRADE COURT</b></center><br>The undersigned, master of the independent survey vessel <i>Long Division</i>, gives notice of claim by first marking upon the body provisionally designated ____________, a marker having been planted thereon at ____________ hours.<br><br><i>Fill in the blanks <b>after</b> the marker is in the ground. The court checks.</i>")],
      ",": o("/obj/structure/chair/office/light", { dir: NORTH }),
      // ---- the mess ----
      g: ["/obj/structure/closet/secure_closet/freezer/fridge", "/obj/item/storage/box/donkpockets", "/obj/item/storage/box/donkpockets", ...many("/obj/item/reagent_containers/food/snacks/syndicake", 2), ...many("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 2)],
      w: "/obj/machinery/microwave",
      c: [table, at("/obj/item/kitchen/knife", -6, 2), at("/obj/item/reagent_containers/food/condiment/saltshaker", 6, 6), at("/obj/item/reagent_containers/food/condiment/peppermill", 10, 2), at("/obj/item/storage/box/donkpockets", 0, -4)],
      b: "/obj/machinery/vending/boozeomat/syndicate_access",
      "@": "/obj/machinery/vending/coffee",
      m: [table, at("/obj/item/reagent_containers/food/snacks/syndicake", -6, 3), at("/obj/item/reagent_containers/food/drinks/coffee", 7, 5)],
      N: [table, at("/obj/item/reagent_containers/food/snacks/donkpocket/warm", 4, 2), at("/obj/item/kitchen/fork", -7, 0), at("/obj/item/trash/syndi_cakes", -2, -7)],
      "$": "/obj/structure/closet/crate/bin",
      "&": o("/obj/machinery/computer/arcade", { dir: NORTH }),
      // ---- the sick bay and the cell ----
      e: o("/obj/machinery/sleeper/syndie", { dir: EAST }),
      Q: [table, at("/obj/item/storage/firstaid/tactical", -5, 5), at("/obj/item/storage/firstaid/toxin", 5, 1), at("/obj/item/storage/firstaid/fire", -3, -5), "/obj/item/reagent_containers/hypospray/medipen/survival"],
      "+": "/obj/machinery/iv_drip",
      U: ["/obj/structure/table/optable", "/obj/item/storage/backpack/duffelbag/syndie/surgery"],
      p: [named("/obj/structure/closet/secure_closet/medical1", "medicine locker")],
      r: ["/obj/structure/bed/roller"],
      // The cell: whoever was kept in it was let write
      "=": ["/obj/structure/bed", "/obj/item/bedsheet/syndie"],
      "?": [
        at("/obj/item/taperecorder", 6, -6), at("/obj/item/pen", -8, 4),
        paper("page, torn from a lab book", "They put me in here on the second day. I told them they would, on the first.<br><br>It is not sight. It is closer to <i>remembering</i>, except forwards. I remember the next crew reading this: three of you, and one of you is standing in the door with a hand on the frame.<br><br>Take the compound home if you like. They will pay. But do not dig for it twice in the same place, and <b>do not dig at all when the sand hums</b>.<br><br>I was taken off at the last port. I do not remember anything after that, which I am trying not to think about.<br><br>&mdash; W. Achterberg"),
      ],
      "!": o("/obj/structure/toilet", { dir: WEST }),
      // ---- arms and suits ----
      "1": "/obj/machinery/suit_storage_unit/syndicate",
      "2": "/obj/structure/tank_dispenser/oxygen",
      "3": [rack, at("/obj/item/tank/jetpack/oxygen", 0, 4), ...many("/obj/item/tank/internals/oxygen", 3), at("/obj/item/clothing/glasses/meson", -6, -4), at("/obj/item/clothing/glasses/meson", 6, -4), "/obj/item/clothing/glasses/meson"],
      "4": [named("/obj/structure/closet/crate/secure/weapon", "sidearms"), ...many("/obj/item/gun/ballistic/automatic/pistol", 3), ...many("/obj/item/ammo_box/magazine/m10mm", 3), "/obj/item/kitchen/knife/combat/survival"],
      "5": [rack, at("/obj/item/gun/energy/kinetic_accelerator", 0, 6), at("/obj/item/gun/energy/kinetic_accelerator", 0, -4), at("/obj/item/resonator", 8, 0)],
      "6": [rack, at("/obj/item/pickaxe/drill", -4, 3), at("/obj/item/pickaxe/drill", 4, -3), at("/obj/item/storage/bag/ore", -6, -6), "/obj/item/storage/bag/ore"],
      "7": [named("/obj/structure/closet/syndicate", "field kit"), ...many("/obj/item/clothing/suit/hooded/explorer", 3), ...many("/obj/item/clothing/mask/gas/syndicate", 3), "/obj/item/clothing/under/syndicate/tacticool"],
      "8": [table, at("/obj/machinery/recharger", -5, 3), at("/obj/item/flashlight/seclite", 7, 5), at("/obj/item/flashlight/seclite", 7, -3)],
      "9": [named("/obj/item/target/syndicate", "practice target", "Three tight holes in the head, and a great many nowhere near it.")],
      // ---- the hold ----
      o: "/obj/structure/ore_box",
      "*": [...crate("claim markers", ...many("/obj/item/claim_flag/syndicate", 5))],
      "%": [...crate("sample crate", "/obj/item/storage/box/beakers", "/obj/item/storage/bag/plants", "/obj/item/shovel", "/obj/item/shovel", "/obj/item/gps/mining", "/obj/item/gps/mining", ...many("/obj/item/flashlight/seclite", 3), ...many("/obj/item/storage/box/survival", 3))],
      "#": [named("/obj/structure/closet/crate/large", "court exhibits"), ...many("/obj/item/folder/syndicate", 2), "/obj/item/camera", "/obj/item/camera_film", "/obj/item/camera_film", "/obj/item/storage/photo_album"],
      i: "/obj/machinery/portable_atmospherics/canister/toxins",
      I: "/obj/machinery/portable_atmospherics/pump",
      x: "/obj/structure/closet/emcloset",
      W: "/obj/structure/closet/firecloset",
      R: "/obj/vehicle/ridden/atv",
      h: [rack, at("/obj/item/shovel", -5, 0), at("/obj/item/pickaxe", 4, 2), "/obj/item/mining_scanner", "/obj/item/storage/bag/ore", "/obj/item/key"],
      l: [table, at("/obj/item/clipboard", -4, 2), at("/obj/item/hand_labeler", 7, 4), paper("hold manifest", "<b>IN</b><br>Claim markers, 5. One a world and a spare.<br>Sample crates, empty: 2.<br>Canister, plasma, full: 1. Pump: 1.<br>Rover: 1. It is not a toy.<br><br><b>OUT, last voyage</b><br>Sample 3, orange: 40 handfuls logged. 31 delivered.<br><i>Nobody has explained the nine.</i>")],
      G: "/obj/structure/reagent_dispensers/watertank",
      B: "/obj/structure/reagent_dispensers/fueltank",
      "}": [rack, ...many("/obj/item/clothing/mask/gas", 3), ...many("/obj/item/tank/internals/emergency_oxygen/engi", 3), at("/obj/item/flashlight/flare", -6, -4), at("/obj/item/flashlight/flare", 6, -4)],
      // ---- the stern ----
      "(": [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
      "[": [rack, ...many("/obj/item/tank/internals/plasma/full", 2), at("/obj/item/wrench", -6, -4), at("/obj/item/storage/toolbox/syndicate", 2, 4), "/obj/item/analyzer"],
      "]": [
        rack, o("/obj/item/stack/sheet/mineral/plasma", { amount: 30 }), at("/obj/item/weldingtool/largetank", -5, 3), at("/obj/item/clothing/head/welding", 5, -3), "/obj/item/extinguisher",
        paper("fuel discipline", "Three thrusters a side. Each side has its own heaters and its own port.<br><br><b>Costs, the whole ship:</b> lift-off from a dock 24 mol, from a planet 72. A second at full burn 12. Landing 12. Coasting costs nothing, so burn once and wait.<br><br>The spare can in the hold is full. The portable pump fills it again from the air on the plasma world.<br><br>If the helm says <i>fuel low</i>, it means it."),
      ],
      "{": "/obj/machinery/portable_atmospherics/scrubber",
      "|": [o("/obj/item/stack/sheet/mineral/plasma", { amount: 10 }), "/obj/item/stack/cable_coil", "/obj/structure/rack", "/obj/item/multitool", "/obj/item/clothing/gloves/color/yellow", "/obj/item/t_scanner"],
      "/": o("/obj/machinery/power/port_gen/pacman", { anchored: true }),
      "\\": o("/obj/machinery/power/smes/engineering", { charge: 2e6 }),
      ":": o("/obj/machinery/computer/monitor", { dir: NORTH, name: "reactor monitor" }),
      ";": "/obj/machinery/portable_atmospherics/canister/air",
      O: [
        "/obj/structure/dresser", at("/obj/item/instrument/harmonica", 7, 9),
        paper("letter, unsent", "Mara,<br><br>The contract says six weeks and a bonus for every world. It doesn't say which worlds, and I have stopped asking.<br><br>If the pay comes through under another name, it is still me. Don't write back to this address. There isn't one."),
      ],
      ρ: [rack, at("/obj/item/clothing/shoes/jackboots", -6, 4), at("/obj/item/clothing/shoes/jackboots", 6, 4), at("/obj/item/storage/backpack/duffelbag/syndie", 0, -5)],
      _: [named("/obj/structure/closet/crate", "cover identities"), ...many("/obj/item/clothing/under/rank/cargo/tech", 3), ...many("/obj/item/clothing/head/soft", 3), "/obj/item/claim_flag/nanotrasen", paper("cover story", "If hailed, we are the <b>NTSV Remainder</b>, a Nanotrasen survey tender out of a yard nobody can check.<br><br>Wear the browns. Fly their flag where they can see it and <i>ours where the court can</i>.<br><br>The flag in this crate came out of the ground on the last voyage. Nanotrasen has not noticed it is gone. Put it back somewhere it will embarrass them.")],
      "-": [named("/obj/structure/closet/crate/freezer", "field rations"), ...many("/obj/item/storage/box/donkpockets", 3), ...many("/obj/item/reagent_containers/food/snacks/syndicake", 3), ...many("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 3)],
      "`": [named("/obj/structure/closet/crate/miningcar", "sample cart"), "/obj/item/storage/bag/ore", "/obj/item/shovel"],
      "'": [named("/obj/machinery/portable_atmospherics/canister", "empty canister", "An empty canister, waiting for the purple world.")],
      Ω: [named("/obj/structure/closet/crate/engineering", "marker spares"), ...many("/obj/item/stack/rods/ten", 2), "/obj/item/stack/cable_coil", "/obj/item/assembly/signaler", "/obj/item/assembly/signaler", "/obj/item/stock_parts/cell/high"],
      ψ: "/obj/structure/punching_bag",
      α: [table, at("/obj/item/storage/toolbox/electrical", -3, 5), at("/obj/item/clothing/glasses/welding", 6, -3), at("/obj/item/stack/cable_coil", -7, -6)],
      β: [table, at("/obj/item/stack/sheet/metal/twenty", -4, 4), at("/obj/item/stack/sheet/glass", 5, 0, { amount: 20 }), at("/obj/item/stack/rods/ten", 0, -6)],
      A: "/obj/structure/closet/toolcloset",
      E: "/obj/structure/closet/radiation",
      q: [table, at("/obj/machinery/cell_charger", 0, 4), at("/obj/item/stock_parts/cell/high", -6, -6), at("/obj/item/stock_parts/cell/high", 6, -6)],
      "0": "/obj/machinery/space_heater",
      ")": o("/obj/machinery/computer/operating", { dir: NORTH }),
      // ---- what only a frontier round has ----
      σ: o(FR.SENSORS, { dir: SOUTH }),
      τ: o(FR.TACTICAL, { dir: SOUTH }),
      π: o("/obj/structure/chair/comfy/shuttle", { dir: NORTH }),
      λ: FR.REACTOR,
      ε: o(FR.ENGINEERING, { dir: NORTH }),
      ζ: FR.SHIELD_GENERATOR,
      γ: o(`${FR.GUN}/cannon`, { dir: WEST, name: "breech cannon 'Remainder'" }),
      μ: `${FR.SHELL_RACK}/slug`,
      φ: FR.CARGO_PAD,
    },
    [
      "                        ",
      fr("         σCHTτ          ", "         nCHTt          "),
      fr("        jπ P π          ", "        j  P            "),
      "       ι<     >J        ",
      fr("      fΔtn      y       ", "      fΔ        y       "),
      "                        ",
      "   SuSuSuV   aLvMF      ",
      "  O              ,  =   ",
      "     ρ         X        ",
      "  ~    ss      s        ",
      "  ^  ψsdDs   zZkKY ?!   ",
      "                        ",
      "     gwcb@   eQ+p       ",
      "     $ss                ",
      "     &mN     r U)       ",
      "                        ",
      "  1236 oo*    %#iI xW   ",
      fr("  γ          _-φφφ      ", "  9             _-      "),
      fr("    8μ   ζ   RΩφφφ      ", "  8      R     Ω        "),
      "  5 74 ` hl      GB }   ",
      "                        ",
      fr(" [   B  |λ    {  0   ]  ", " [   B  /\\    {  0   ]  "),
      fr(" A   '     ε: ;  αs  E  ", " A   '  |q:   ;  αs  E  "),
      "   ( '           β (    ",
      "                        ",
      "                        ",
    ],
    "the furniture",
  );

  // ---- what three people leave lying about ----
  const butt = (px: number, py: number) => at("/obj/item/cigbutt", px, py);
  D.lay(
    {
      c: [butt(-8, -6), butt(5, -9)],
      C: [butt(7, 4)],
      o: "/obj/effect/decal/cleanable/oil",
      d: "/obj/effect/decal/cleanable/dirt",
      m: at("/obj/item/paper/crumpled", 6, -6),
      n: at("/obj/item/trash/can", -8, -4),
      z: [named("/obj/item/restraints/handcuffs/cable/zipties/used", "cut zipties", "Cut from the inside, by the look of the ends.")],
      t: at("/obj/item/storage/toolbox/mechanical", -4, 2),
    },
    [
      "                        ",
      "                        ",
      "                        ",
      "                        ",
      "              m         ",
      "                        ",
      "                        ",
      "                        ",
      "                 m      ",
      "     c              z   ",
      "                        ",
      "                        ",
      "                        ",
      "         n              ",
      "                        ",
      "                        ",
      "                        ",
      "        d          d    ",
      "          d             ",
      "                        ",
      "                        ",
      "   t               C    ",
      "   o               o    ",
      "                        ",
      "                        ",
      "                        ",
    ],
    "the litter",
  );

  // ---- what hangs on her walls ----
  const sign = (type: string, side?: number, vars?: Record<string, unknown>) => mount(type, "sign", vars, side);
  const red = (side?: number) => mount("/obj/machinery/light", "light", { bulbColour: DIM, brightness: 6 }, side);
  const redBulb = (side?: number) => mount("/obj/machinery/light/small", "light", { bulbColour: DIM }, side);
  const fittings: Record<string, Mount | Mount[]> = {
    K: red(),
    k: red(SOUTH),
    r: redBulb(),
    L: mount("/obj/machinery/light", "light"),
    l: mount("/obj/machinery/light/small", "light"),
    A: mount("/obj/machinery/airalarm/syndicate", "alarm"),
    a: mount("/obj/machinery/airalarm/syndicate", "alarm", undefined, SOUTH),
    F: mount("/obj/machinery/firealarm", "fire"),
    X: mount("/obj/structure/extinguisher_cabinet", "cabinet"),
    I: mount("/obj/item/radio/intercom", "intercom", { name: "ship's intercom" }),
    B: mount("/obj/machinery/button/door", "button", { id: SHUTTERS, name: "port shutters", desc: "Drops the shutters over every port on the ship. From outside she is then a black shape with no lights." }),
    V: sign("/obj/structure/sign/warning/vacuum/external", EAST),
    E: sign("/obj/structure/sign/departments/engineering", SOUTH),
    b: sign("/obj/structure/sign/warning/biohazard"),
    M: sign("/obj/structure/sign/departments/medbay/alt", EAST),
    s: sign("/obj/structure/sign/warning/securearea"),
    f: sign("/obj/structure/sign/warning/fire"),
    e: sign("/obj/structure/sign/warning/electricshock"),
    p: sign("/obj/structure/sign/poster/contraband/random"),
    P: sign("/obj/structure/sign/poster/contraband/syndicate_recruitment"),
    g: sign("/obj/structure/sign/poster/contraband/syndicate_pistol"),
    Y: mount("/obj/machinery/power/apc/syndicate", "apc", { name: "Long Division APC" }),
    w: mount("/obj/machinery/vending/wallmed", "mirror"),
    S: [mount("/obj/structure/sink", "sink", undefined, EAST), mount("/obj/structure/mirror", "mirror", undefined, EAST)],
    n: mount("/obj/structure/sink/kitchen", "sink", { name: "galley sink" }),
    N: sign("/obj/structure/sign/plaques", SOUTH, { name: "builder's plate", desc: "LONG DIVISION, in letters stamped deep. Under that, ground off and stamped over, an older name; and under that one, another. Whoever built her did not call her a survey ship." }),
    x: sign("/obj/structure/sign/warning/xeno_mining", EAST, { name: "observation warning", desc: "A sign for dangerous alien life, hung by the door of a cell that held one of the crew." }),
    R: sign("/obj/structure/noticeboard", undefined, { name: "galley board" }),
    C: sign(CHART),
  };
  D.hang(fittings, [
    "                        ",
    "         K   K          ",
    "        A     I         ",
    "                        ",
    "       BF     X C       ",
    "                        ",
    "      K  A   L A L      ",
    "           r F     l    ",
    "     p                  ",
    "  l          b          ",
    "   S     r r   L x      ",
    "                        ",
    "      KR A M  L  w      ",
    "                        ",
    "     P  Fn r    a       ",
    "                        ",
    "   Ks    KA   KF  K V   ",
    "                        ",
    "  g                 V   ",
    "        Ek   IX k N     ",
    "                        ",
    " r   f   KY e    f   r  ",
    " X   r           r   X  ",
    "                        ",
    "                        ",
    "                        ",
  ]);

  // ---- the marks on her decks ----
  D.stripes("s", [
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                    s   ",
    "        sss         s   ",
    "        sss         s   ",
    "                        ",
    "                        ",
    "        ss              ",
    "                        ",
    " sssss           sssss  ",
    "                        ",
    "                        ",
  ]);
  D.stripes("s", [
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "               s        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
  ], "red");
  D.decal("b", [
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "       bbb    bbbb bb   ",
    "                        ",
    "                        ",
    "       b b b     bb b   ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
  ], "/obj/effect/turf_decal/bot");

  // ---- her power: a generator and a cell bank in the stern ----
  D.cables([
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
    "        ---             ",
    "                        ",
    "                        ",
    "                        ",
    "                        ",
  ]);

  // ---- her air: one tank in the stern, a main up her spine, and a vent off it in every room ----
  D.pipes(
    [
      "                        ",
      "                        ",
      "                        ",
      "         v--            ",
      "           -            ",
      "           -            ",
      "           -            ",
      "       v   -            ",
      "     --------------v    ",
      "   v--     -  v         ",
      "           -            ",
      "           -            ",
      "           -            ",
      "        v-----v         ",
      "           -            ",
      "           -            ",
      "           -            ",
      "    v-------            ",
      "           -------v     ",
      "           -            ",
      "           -            ",
      "    v--------------v    ",
      "             T          ",
      "                        ",
      "                        ",
      "                        ",
    ],
    { v: "/obj/machinery/atmospherics/components/unary/vent_pump/on", T: "/obj/machinery/atmospherics/components/unary/tank/air" },
  );
  return D.toMap();
}
