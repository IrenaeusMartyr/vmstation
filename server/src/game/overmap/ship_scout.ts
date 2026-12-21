// The Lizard Empire's scout "Sees-Far-Horizons" (a departure, docs/2026-12-20-space.md), drawn in layers (drafting.ts).
// She is a hunting ship built to be away for years: a gilded wedge of a hull with amber ports, the bridge in her snout,
// a shrine to the Sun and an armoury behind it, a den where the three of her crew sleep round a basking pit of hot
// sand, a sick bay, a galley with the larder alive in a pen, a hold with the standards they came to plant, and in her
// stern the reactor, the air plant and an engine room a side. Every room has its air from the one tank, its lights,
// its alarm, and the marks on its deck that say what it is for.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { world, type MapJson } from "../../engine/world";
import { defineType } from "../../engine/typetree";
import { Draft, at, bulb, light, many, mount, named, o, paper, type Mount, type Obj } from "./drafting";
import type { Legend } from "./planet_builder";
import { HELM } from "./helm";
import { FUEL_PORT } from "./engines";
import { PORT } from "./ships";
import { sectors } from "./overmap";
import { claims } from "./claims";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { isFrontier } from "../frontier/mode";
import { shipAccess } from "../frontier/access";
import * as FR from "../frontier/parts";

const AREA = "/area/shuttle/lizard_scout";
defineType(AREA, "/area/shuttle", { name: "Sees-Far-Horizons", blobAllowed: false, ambientsounds: ["sound/ambience/ambigen10.ogg", "sound/ambience/ambigen12.ogg", "sound/ambience/ambimystery.ogg"] });
const LIZARDS = "lizard_scouts";

// ---- what she is made of ----
/** The Empire gilds its hulls: titanium under a skin of bronze, with ports of amber glass */
export const HULL = "/turf/closed/wall/mineral/titanium/imperial";
defineType(HULL, "/turf/closed/wall/mineral/titanium", { name: "gilded hull", desc: "Shuttle titanium under a skin of beaten bronze. The Empire does not send plain ships.", color: "#d9a441" });
export const BULKHEAD = "/turf/closed/wall/mineral/titanium/imperial/inner";
defineType(BULKHEAD, HULL, { name: "bronzed bulkhead", desc: "An inner wall, darker than the hull and worn smooth at shoulder height by scaled hides.", color: "#a97a2b" });
const PORT_GLASS = "/obj/structure/window/shuttle/imperial";
defineType(PORT_GLASS, "/obj/structure/window/shuttle", { name: "amber port", desc: "Thick amber glass in a gilded frame. Everything outside looks like late afternoon.", color: "#ffc766" });
export const PORT_SPAWNER = "/obj/effect/spawner/structure/window/shuttle/imperial";
defineType(PORT_SPAWNER, "/obj/effect/spawner/structure/window/shuttle", { spawnList: [{ $type: "/obj/structure/grille" }, { $type: PORT_GLASS }] });
export const HATCH = "/obj/machinery/door/airlock/gold";

// ---- what she is furnished with: sprites of their own, tools/scripts/art/make_space_scout_icons.py ----
const SCOUT_ICONS = "icons/vm/space/scout";
export const BANNER = "/obj/structure/sign/sun_banner";
defineType(BANNER, "/obj/structure/sign", { name: "banner of the Sun", desc: "The Empire's sign on green cloth: a gold sun, and a talon laid across it. Wherever one hangs is the Empire, as far as its crew are concerned.", icon: SCOUT_ICONS, iconState: "sun_banner", buildableSign: 0 });
export const SKULL = "/obj/structure/sign/wall_skull";
defineType(SKULL, "/obj/structure/sign", { name: "mounted skull", desc: "A horned skull on a plaque of dark wood. Whatever it was, it was bigger than the one who killed it.", icon: SCOUT_ICONS, iconState: "wall_skull", buildableSign: 0 });
export const LAMP = "/obj/structure/basking_lamp";
defineType(LAMP, "/obj/structure", { name: "basking lamp", desc: "A heat lamp on a bronze stand, turned up as far as it goes. The crew sleep better for an hour under it.", icon: SCOUT_ICONS, iconState: "basking_lamp", anchored: true, density: true, lightRange: 3, lightPower: 0.9, lightColor: "#FFB45A" });
export const BRAZIER = "/obj/structure/brazier";
defineType(BRAZIER, "/obj/structure", { name: "bronze brazier", desc: "A bowl of coals on three legs. It has not been let go out since the ship was launched, and the air plant has never forgiven it.", icon: SCOUT_ICONS, iconState: "brazier", anchored: true, density: true, lightRange: 3, lightPower: 0.8, lightColor: "#FAA019" });
export const RUG = "/obj/structure/hide_rug";
defineType(RUG, "/obj/structure", { name: "goliath hide", desc: "The plated hide of a goliath, laid flat for a rug. Warm underfoot, if your feet are the right kind.", icon: SCOUT_ICONS, iconState: "hide_rug", anchored: true, density: false, layer: 2.45 });
export const DRUM = "/obj/structure/war_drum";
defineType(DRUM, "/obj/structure", { name: "war drum", desc: "Hide stretched over a bronze-banded shell. It is beaten at landfall, and when the standard goes in.", icon: SCOUT_ICONS, iconState: "war_drum", anchored: true, density: true });
/** /obj/structure/war_drum: beaten with an open hand, and heard through the ship */
class WarDrum extends Structure {
  override type = DRUM;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.rested) return true;
    this.rested = world.time + 8;
    this.playSound("sound/effects/woodhit.ogg", 70, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} beats ${e(this.name)}.</span>`, "<span class='notice'>You beat the drum. The deck carries it.</span>");
    return true;
  }
}
registerType(DRUM, WarDrum);
export const ORRERY = "/obj/structure/orrery";
defineType(ORRERY, "/obj/structure", { name: "orrery of the Ninth Sector", desc: "A lit sun of gold glass on a bronze stand, and four worlds on two rings going round it. The Empire's scouts engrave a world when they find it, and pin it when they have planted a standard there.", icon: SCOUT_ICONS, iconState: "orrery", anchored: true, density: true, lightRange: 2, lightPower: 0.7, lightColor: "#F2CF4A" });
/** /obj/structure/orrery: its four worlds say what the scouts have found and what the Empire holds */
class Orrery extends Structure {
  override type = ORRERY;
  override examine(user: Mob) {
    const l = super.examine(user);
    for (const [id, ball] of [["verdance", "green"], ["isenmark", "white"], ["vesper", "violet"], ["saffra", "amber"]]) {
      const S = sectors.get(id);
      if (!S) continue;
      const flags = claims(S);
      const ours = flags.get("lizard") ?? 0;
      const theirs = Math.max(0, ...[...flags].filter(([side]) => side !== "lizard").map(([, n]) => n));
      if (!S.known) l.push(`The ${ball} ball is smooth. Nobody has engraved it yet.`);
      else if (ours > theirs) l.push(`The ${ball} ball is engraved <b>${e(S.name)}</b>, and a gold pin stands in it: the Empire holds it.`);
      else if (ours) l.push(`The ${ball} ball is engraved <b>${e(S.name)}</b>. Its pin is there, and <span class='warning'>crowded by other flags</span>.`);
      else l.push(`The ${ball} ball is engraved <b>${e(S.name)}</b>, and has no pin in it.`);
    }
    return l;
  }
}
registerType(ORRERY, Orrery);

/** What the Empire sleeps in, on its frontier ships (its sprite is with the Ninth Noon's: make_frontier_lizard_icons.py) */
export const NEST = "/obj/structure/bed/lizard_nest";
defineType(NEST, "/obj/structure/bed", { name: "sleeping nest", desc: "A bronze bowl as wide as you are tall with your tail round you, padded with hides and warmed from under.", icon: "icons/vm/space/fr_lizard", iconState: "nest_hide", anchored: true });

const BRONZE = "/turf/open/floor/bronze";
const DARK = "/turf/open/floor/plasteel/dark";
const PLATING = "/turf/open/floor/plating";

/**
 * In a frontier round (docs/2026-12-21-frontier.md) she is one of the Empire's ships and not a berth for ghosts: nests
 * where the scouts slept, the imperial crews' access on her doors, sensors and a tactical station on the bridge, a
 * cannon and a cargo pad in the hold, and a reactor and a shield generator in the stern where the generator and its
 * cells were. `fr` picks between the two
 */
export function lizardScout(): MapJson {
  const F = isFrontier();
  const fr = <A, B>(frontier: A, station: B) => (F ? frontier : station);
  const A = shipAccess("lizard");
  const D = Draft.ship("Sees-Far-Horizons", [
    "........##GGG##........",
    ".......##bbbbb##.......",
    "......#GbbbbbbbG#......",
    ".....##bbbbbbbbb##.....",
    ".....#bbbbbbbbbbb#.....",
    ".....####%%1%%####.....",
    "....#ttttt%c%aaaaa#....",
    "....Gttttt2c3aaaaaG....",
    "....#ttttt%c%aaaaa#....",
    "...##%%%%%%c%%%%%%##...",
    "...#dddddd%c%mmmmmm#...",
    "...Gdddddd%c5mmmmmmG...",
    "...#dddddd4c%%%%%%%#...",
    "...Gdddddd%c6ggggggG...",
    "...#dddddd%c%gggggg#...",
    "..##%%%%%%%7%%%%%%%##..",
    "..#hhhhhhhhhhhhhhhhh###",
    "..GhhhhhhhhhhhhhhhhhIxO",
    "..Ghhhhhhhhhhhhhhhhh###",
    "..#hhhhhhhhhhhhhhhhh#..",
    ".####8%%%%%9%%%%%0####.",
    ".##eeee%rrrrrrr%eeee##.",
    ".##eeee%rrrrrrr%eeee##.",
    ".###HH#%%%GGG%%%#HH###.",
    "....EE..#######..EE....",
  ]);
  const floor = (turf: string, ...objs: Obj[]): Legend => ({ turf, area: AREA, objs });
  const door = (name: string, type = HATCH, access = A.crew) => floor(DARK, o(type, fr({ name, reqAccess: [access] }, { name })), "/obj/machinery/door/firedoor");
  const lock = (name: string) => o("/obj/machinery/door/airlock/external", fr({ name, reqAccess: [A.crew] }, { name }));
  D.lay({
    "#": { turf: HULL, area: AREA },
    "%": { turf: BULKHEAD, area: AREA },
    G: floor(PLATING, PORT_SPAWNER),
    b: floor(BRONZE),
    c: floor("/turf/open/floor/pod/dark"),
    t: floor("/turf/open/floor/carpet"),
    a: floor(DARK),
    d: floor(DARK),
    m: floor("/turf/open/floor/plasteel/white"),
    g: floor("/turf/open/floor/plasteel/cafeteria"),
    h: floor("/turf/open/floor/plasteel"),
    e: floor(PLATING),
    r: floor("/turf/open/floor/engine"),
    1: door("Bridge", "/obj/machinery/door/airlock/command/glass", A.command),
    2: door("Shrine of the Sun"),
    3: door("Armoury", "/obj/machinery/door/airlock/security", A.security),
    4: door("The Den"),
    5: door("Sick Bay", "/obj/machinery/door/airlock/medical/glass"),
    6: door("Galley", "/obj/machinery/door/airlock/glass"),
    7: door("Hold", "/obj/machinery/door/airlock/mining/glass"),
    8: door("Port Engine", "/obj/machinery/door/airlock/engineering", A.engineering),
    9: door("Reactor", "/obj/machinery/door/airlock/engineering/glass", A.engineering),
    0: door("Starboard Engine", "/obj/machinery/door/airlock/engineering", A.engineering),
    // The lock: an inner door, the chamber and the outer door, which is where she docks
    I: floor(PLATING, lock("inner lock"), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: EAST })),
    x: floor(PLATING),
    O: floor(PLATING, lock("outer lock"), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: WEST }), o("/obj/docking_port/mobile", { ...PORT, id: "lizard_scout", name: "Sees-Far-Horizons" })),
    H: floor(PLATING, "/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })),
    E: floor("/turf/open/floor/plating/airless", "/obj/structure/shuttle/engine/propulsion/burst"),
  });

  // ---- the paint on her decks ----
  D.trim("c", "yellow").trim("b", "yellow").trim("a", "red").trim("d", "brown").trim("m", "blue").trim("h", "yellow").trim("g", "green");

  const scout = () => fr<Obj, Obj>(NEST, o("/obj/effect/mob_spawn/human/lizard_scout", { budgetGroup: LIZARDS }));
  const table = "/obj/structure/table/reinforced";
  const bronze = "/obj/structure/table/bronze";
  const rack = "/obj/structure/rack";
  const crate = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate", { name }), ...objs];
  const pike = named("/obj/structure/headpike/bone", "trophy pike", "A skull on a spear of bone. The scouts do not say what it was, only where they killed it.");
  const sand = "/turf/open/floor/plating/beach/sand";

  // ---- what stands in her ----
  D.lay(
    {
      // ---- the bridge ----
      H: o(HELM, { dir: SOUTH }),
      P: o("/obj/structure/chair/bronze", { dir: NORTH, name: "the Far-Seer's seat", desc: "A seat of cast bronze with a notch cut in its back for a tail. Whoever sits in it flies the ship." }),
      n: [bronze, at("/obj/item/twohanded/binoculars", -4, 4), at("/obj/item/camera", 6, -2), "/obj/item/camera_film"],
      N: [bronze, paper("star chart, annotated", "<b>Sector 9-Gamma, as the long eyes see it.</b><br><br>One station of the warm-bloods' company, with a burning world beside it that they dig in.<br>Four worlds uncharted. The priests want the green one. The quartermaster wants the purple one: it is made of ship fuel.<br><br>Fly to each. Plant the standard. Photograph everything. <i>Come home.</i>"), at("/obj/item/pen", 8, -6), at("/obj/item/flashlight/lamp/green", -8, 6)],
      T: [bronze, at("/obj/item/gps", -6, 2), at("/obj/item/radio", 6, 4, { name: "ship's radio" })],
      t: [bronze, paper("orders of the Voice-of-Fleets", "<center><b>BY THE WILL OF THE EMPIRE</b></center><br>To the three of the <i>Sees-Far-Horizons</i>:<br><br>1. Chart the worlds of this sector and plant the standard on every one you can stand on.<br>2. Learn the strength of the Nanotrasen station: its ships, its guns, how many it holds. Do not let them count you.<br>3. The ship drinks plasma. There is a world here that is made of it. Find it before you need it.<br>4. You are scouts, not raiders. If the warm-bloods attack, show them why they should not have. Otherwise, leave them their pride.<br><br>A standard pulled down is an insult to the Empire. Answer it as you see fit."), at("/obj/item/stamp", 8, 6, { name: "seal of the Voice-of-Fleets" })],
      "<": o("/obj/structure/chair/comfy/shuttle", { dir: NORTH, name: "port watch seat" }),
      ">": o("/obj/structure/chair/comfy/shuttle", { dir: NORTH, name: "starboard watch seat" }),
      w: [bronze, at("/obj/item/paper_bin", -6, 4), paper("watch log", "<b>First watch.</b> Nothing. Stars.<br><b>Second watch.</b> The warm-bloods' station talks all day on every band and says nothing.<br><b>Third watch.</b> A very large ship came out of the dark near one of the uncharted worlds and stopped. No engines burning. Old. It has not hailed anyone.<br><b>Fourth watch.</b> Sleeps-In-Sun says the desert world hums. I told him the heater hums. He says it is not the heater.")],
      W: [bronze, "/obj/machinery/recharger", at("/obj/item/gun/energy/laser", 0, 8, { name: "the Far-Seer's laser", desc: "The ship's one energy weapon, kept on the bridge. Its grip is wrapped in hide." })],
      y: "/obj/item/twohanded/required/kirbyplants/random",
      "`": ORRERY,
      // ---- the shrine of the Sun ----
      "*": named("/obj/structure/fluff/drake_statue", "the First Drake", "Black stone, wings half open, older than the ship by a long way. Every scout of the Empire is said to hunt in its shadow."),
      S: [named("/obj/structure/table/wood/fancy", "altar of the Sun", "A low altar draped in red. The Empire's sun is worked into the cloth in gold thread: a disc, and a talon across it."), at("/obj/item/candle/infinite", -9, 6), at("/obj/item/candle/infinite", 9, 6), at("/obj/item/reagent_containers/food/drinks/trophy/gold_cup", 0, 2, { name: "offering cup" })],
      K: [named("/obj/structure/closet/crate/wooden", "reliquary"), ...many("/obj/item/candle", 4), "/obj/item/storage/box/matches", ...many("/obj/item/clothing/accessory/talisman", 3), "/obj/item/reagent_containers/food/drinks/bottle/lizardwine", paper("the Sun-prayer", "<i>Sun that warmed the first egg,<br>warm the hull that carries us.<br>Where we plant your sign, be seen.<br>Where we fall, be the last thing seen.</i><br><br>Said at every landfall, before the standard goes in. A standard planted without it does not count, whatever the Voice-of-Fleets says.")],
      j: [named("/obj/structure/displaycase/trophy", "trophy case"), "/obj/item/crusher_trophy/legion_skull"],
      J: [rack, at("/obj/item/crusher_trophy/watcher_wing", -4, 4), at("/obj/item/crusher_trophy/goliath_tentacle", 5, -2), "/obj/item/stack/sheet/animalhide/goliath_hide", "/obj/item/stack/sheet/bone"],
      "'": pike,
      // ---- the armoury ----
      a: [rack, at("/obj/item/twohanded/spear", -5, 0), "/obj/item/twohanded/spear", at("/obj/item/twohanded/spear", 5, 0)],
      A: [rack, at("/obj/item/shield/riot/roman", -6, 0), "/obj/item/shield/riot/roman", at("/obj/item/shield/riot/roman", 6, 0)],
      q: [rack, at("/obj/item/clothing/head/helmet/roman/legionnaire", 0, 6), at("/obj/item/clothing/head/helmet/roman", -6, -2), at("/obj/item/clothing/head/helmet/roman", 6, -2)],
      Q: [rack, at("/obj/item/clothing/suit/armor/bone", -4, 2), at("/obj/item/clothing/suit/armor/bone", 4, 2), "/obj/item/clothing/suit/armor/bone", ...many("/obj/item/clothing/gloves/bracer", 2)],
      z: [rack, at("/obj/item/restraints/legcuffs/bola", -6, 4), at("/obj/item/restraints/legcuffs/bola", 6, 4), at("/obj/item/kitchen/knife/combat/bone", 0, -4), "/obj/item/kitchen/knife/combat/bone"],
      Z: [named("/obj/structure/closet/crate/secure/weapon", "hunt-master's chest"), "/obj/item/gun/ballistic/automatic/speargun/crossbow", ...many("/obj/item/ammo_casing/caseless/crossbow", 3), "/obj/item/grenade/flashbang", "/obj/item/grenade/smokebomb"],
      x: named("/obj/structure/punching_bag", "sparring post", "A post wrapped in old hide, scored all the way round at throat height."),
      "#": [table, at("/obj/item/hatchet", -6, 2), at("/obj/item/sharpener", 6, 4), at("/obj/item/stack/sheet/bone", 0, -6), paper("armourer's rule", "A spear is counted out and counted in.<br>The laser stays on the bridge. It is the Far-Seer's, and there is one.<br>Bone armour is mended the night it is torn, not the morning it is needed.<br>Traps are for beasts. If you set one for a warm-blood, do not let me hear of it.")],
      // ---- the den ----
      B: scout(),
      h: LAMP,
      "_": RUG,
      "-": DRUM,
      "~": { turf: sand },
      "^": { turf: sand, objs: [named("/obj/structure/flora/rock/pile", "basking stones", "Flat stones, warm right through.")] },
      l: [named("/obj/structure/closet/cabinet", "cloak press"), ...many("/obj/item/clothing/suit/hooded/cloak/goliath", 3), "/obj/item/clothing/under/color/darkgreen", "/obj/item/clothing/shoes/jackboots", "/obj/item/clothing/head/lizard"],
      L: [named("/obj/structure/closet/crate/wooden", "sea chest"), ...many("/obj/item/flashlight/lantern", 2), "/obj/item/toy/cards/deck", "/obj/item/reagent_containers/food/drinks/bottle/lizardwine", "/obj/item/storage/fancy/cigarettes/cigars", "/obj/item/lighter"],
      R: [named("/obj/structure/closet/crate/wooden", "sea chest"), "/obj/item/instrument/harmonica", "/obj/item/storage/box/matches", "/obj/item/stack/sheet/animalhide/lizard", "/obj/item/clothing/accessory/talisman", paper("letter, unsent", "Clutch-mother,<br><br>The ship is small and the Far-Seer snores. We have seen four worlds that nobody owns and one station that thinks it owns all of them.<br><br>I have stood on none of them yet. When I do I will put the standard in myself, and I will say the prayer properly, the way you taught it, not the way the priests shorten it.<br><br>Keep my place by the sand warm.")],
      u: [named("/obj/structure/table/wood", "low table"), at("/obj/item/toy/cards/deck", -6, 2), at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 8, 8), at("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", 0, -4)],
      i: "/obj/structure/chair/stool",
      D: "/obj/structure/dresser",
      Y: named("/obj/structure/flora/ash/cacti", "potted cactus", "Somebody brought it from home. It is doing better than the crew."),
      // ---- the sick bay ----
      M: o("/obj/machinery/sleeper", { dir: EAST }),
      e: [table, at("/obj/item/storage/firstaid/regular", -4, 4), at("/obj/item/storage/firstaid/brute", 4, 0), "/obj/item/stack/medical/gauze", "/obj/item/reagent_containers/hypospray/medipen"],
      E: [table, at("/obj/item/storage/firstaid/fire", -4, 4), at("/obj/item/reagent_containers/glass/bottle/charcoal", 8, 2), at("/obj/item/reagent_containers/syringe", 0, -6), "/obj/item/healthanalyzer"],
      r: ["/obj/structure/bed/roller", "/obj/item/bedsheet/medical"],
      I: "/obj/machinery/iv_drip",
      F: [named("/obj/structure/closet/crate/freezer", "blood, cold-blooded"), ...many("/obj/item/reagent_containers/blood/lizard", 3)],
      // ---- the galley ----
      f: ["/obj/structure/closet/secure_closet/freezer/meat", ...many("/obj/item/reagent_containers/food/snacks/meat/slab", 4), ...many("/obj/item/reagent_containers/food/snacks/meat/slab/goliath", 2)],
      c: [table, "/obj/machinery/microwave", at("/obj/item/kitchen/knife/butcher", -10, -6)],
      C: [table, at("/obj/item/reagent_containers/glass/beaker/waterbottle/large", -6, 6), at("/obj/item/reagent_containers/food/drinks/bottle/rum", 6, 8), at("/obj/item/reagent_containers/food/snacks/meat/steak/plain", -5, -4), at("/obj/item/reagent_containers/food/snacks/kebab/tail", 5, -6, { name: "something on a stick", desc: "Nobody aboard will say whose." }), "/obj/item/reagent_containers/food/snacks/sosjerky"],
      $: "/obj/structure/kitchenspike",
      // The larder is alive, in a pen the width of one hen
      ";": ["/mob/living/simple_animal/chicken", o("/obj/structure/window/reinforced", { dir: WEST }), "/obj/item/reagent_containers/food/snacks/grown/wheat"],
      "!": [o("/obj/machinery/door/window/westleft", { name: "larder pen" }), ...many("/mob/living/simple_animal/chicken", 2)],
      ",": BRAZIER,
      // ---- the hold ----
      1: crate("crate of imperial standards", ...many("/obj/item/claim_flag/lizard", 5)),
      2: crate("ship's stores", ...many("/obj/item/storage/box/survival", 3), ...many("/obj/item/flashlight/flare", 3), "/obj/item/gps", "/obj/item/gps", ...many("/obj/item/radio", 3), "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty"),
      3: "/obj/structure/ore_box",
      4: [rack, at("/obj/item/pickaxe", -4, 2), at("/obj/item/pickaxe", 4, 2), "/obj/item/shovel", "/obj/item/storage/bag/ore", "/obj/item/mining_scanner", "/obj/item/clothing/glasses/meson"],
      5: "/obj/machinery/suit_storage_unit/standard_unit",
      6: [rack, "/obj/item/tank/jetpack/oxygen", ...many("/obj/item/tank/internals/oxygen", 3), ...many("/obj/item/clothing/mask/gas", 3)],
      7: "/obj/structure/closet/emcloset",
      8: "/obj/structure/closet/firecloset",
      9: "/obj/structure/reagent_dispensers/watertank",
      0: "/obj/structure/reagent_dispensers/fueltank",
      "&": [named("/obj/structure/closet/crate/large", "trade goods"), ...many("/obj/item/stack/sheet/animalhide/goliath_hide", 2), "/obj/item/stack/sheet/mineral/gold", "/obj/item/stack/sheet/mineral/silver", ...many("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 3)],
      "@": [named("/obj/structure/closet/crate/critter", "snare crate"), ...many("/obj/item/restraints/legcuffs/beartrap", 2), "/obj/item/restraints/legcuffs/bola"],
      "+": ["/obj/vehicle/ridden/atv", "/obj/item/key"],
      "=": [table, at("/obj/item/storage/toolbox/mechanical", 0, 4), at("/obj/item/clipboard", 4, -6), paper("hold tally", "5 standards. <b>5.</b> Count them back in.<br>Ore boxes: empty. Fill them or explain why not.<br>The rover is for the white world. It does not like sand. It likes the purple world less.<br>Chickens: 3. They are not rations until I say so.")],
      // By the lock: what each of the three takes down to a world, and the meat of the last one drying
      k: [named(rack, "landing kit", "One scout's kit for a world nobody has stood on: a pack, a light, something to throw and something to burn."), "/obj/item/reagent_containers/food/snacks/sosjerky", "/obj/item/flashlight/flare", at("/obj/item/storage/backpack/explorer", 0, 4), at("/obj/item/flashlight/lantern", -8, -4), at("/obj/item/restraints/legcuffs/bola", 8, -4)],
      d: named("/obj/machinery/smartfridge/drying_rack", "drying rack", "Strips of something from the white world, going dark. The galley says it is not ready and has said so for a week."),
      "{": crate("sample crate, empty"),
      "}": [named("/obj/structure/closet/crate/large", "specimen crate", "Air holes down one side. Something has scratched at the inside of them."), "/obj/item/stack/sheet/bone"],
      "%": [table, at("/obj/item/storage/box/lights/mixed", -6, 4), at("/obj/item/stack/cable_coil", 6, 0), at("/obj/item/flashlight/seclite", 0, -6)],
      // ---- the stern ----
      X: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
      s: [rack, ...many("/obj/item/tank/internals/plasma/full", 2), "/obj/item/wrench", "/obj/item/storage/toolbox/mechanical", "/obj/item/analyzer", paper("engineer's scratchings", "PORT and STARBOARD drink apart. If one side runs dry the ship still flies, at half the push.<br><br>Wrench the can onto the port. Watch the gauge. When the can is empty, <b>take it to the purple world and fill it from the air</b>: the port keeps the plasma and throws the rest away.<br><br>Lifting off a world costs three times what leaving a dock costs. Count before you land.")],
      U: [rack, o("/obj/item/stack/sheet/mineral/plasma", { amount: 25 }), "/obj/item/weldingtool/largetank", "/obj/item/clothing/head/welding", "/obj/item/extinguisher"],
      "?": "/obj/machinery/portable_atmospherics/pump",
      g: o("/obj/machinery/power/port_gen/pacman", { anchored: true }),
      G: o("/obj/machinery/power/smes/engineering", { charge: 2e6 }),
      O: "/obj/machinery/portable_atmospherics/scrubber",
      m: [rack, o("/obj/item/stack/sheet/mineral/uranium", { amount: 10 }), "/obj/item/stack/cable_coil", "/obj/item/multitool", "/obj/item/clothing/gloves/color/yellow", "/obj/item/t_scanner"],
      o: "/obj/machinery/portable_atmospherics/canister/air",
    },
    [
      "                       ",
      fr("         n H t         ", "         nNHTt         "),
      "           P           ",
      fr("           `           ", "       <   `   >       "),
      fr("      wyN     T W      ", "      wy       yW      "),
      "                       ",
      "     j   J   aAqQz     ",
      "     ' *       x '     ",
      "     K,S,'    #  Z     ",
      "                       ",
      "    B hDhl   MIeE F    ",
      "    L ^~~         r    ",
      "    B ~~^              ",
      "    R__  Y     fc$;    ",
      "    B iui-   C    !    ",
      "                       ",
      fr("   12& 33 4     9056   ", "   12& 33 4   = 9056   "),
      "    +  {}              ",
      "                       ",
      fr("      @ 8%  kkk7   d   ", "   78 @  %  kkk33  d   "),
      "                       ",
      fr("   s  U         U  s   ", "   s  U g G   O U  s   "),
      "   ?X   m     o   X?   ",
      "                       ",
      "                       ",
    ],
    "the furniture",
  );
  if (F) {
    D.lay(
      {
        S: o(FR.SENSORS, { dir: SOUTH }),
        T: o(FR.TACTICAL, { dir: SOUTH }),
        "<": o("/obj/structure/chair/comfy/shuttle", { dir: NORTH, name: "sensors seat" }),
        ">": o("/obj/structure/chair/comfy/shuttle", { dir: NORTH, name: "tactical seat" }),
        A: FR.SENSOR_ARRAY,
        G: o(`${FR.GUN}/cannon`, { dir: WEST, name: "Sharp Word", desc: "A breech cannon where a scout ship was never meant to have one. The deck round it has been strengthened twice, once before it was fired and once after." }),
        s: `${FR.SHELL_RACK}/slug`,
        p: FR.CARGO_PAD,
        Q: o(FR.REQUISITIONS, { dir: SOUTH }),
        R: o(FR.REACTOR, { name: "scout's reactor" }),
        Z: FR.SHIELD_GENERATOR,
        E: o(FR.ENGINEERING, { dir: EAST }),
        f: at(FR.FIELD_SCANNER, 0, -8),
      },
      [
        "                       ",
        "         fS T          ",
        "          < >          ",
        "                       ",
        "               A       ",
        "                       ",
        "                       ",
        "                       ",
        "                       ",
        "                       ",
        "                       ",
        "                       ",
        "                       ",
        "                       ",
        "                       ",
        "                       ",
        "             Q         ",
        "            ppp        ",
        "            ppp        ",
        "   Gs                  ",
        "                       ",
        "        E              ",
        "         R   Z         ",
        "                       ",
        "                       ",
      ],
      "the frontier's fittings",
    );
  }

  // ---- what hangs on her walls ----
  const sign = (type: string, vars?: Record<string, unknown>, side?: number) => mount(type, "sign", vars, side);
  const fittings: Record<string, Mount | Mount[]> = {
    L: light(),
    l: bulb(),
    N: light(SOUTH),
    n: bulb(SOUTH),
    w: bulb(WEST),
    e: bulb(EAST),
    A: mount("/obj/machinery/airalarm/all_access", "alarm"),
    a: mount("/obj/machinery/airalarm/all_access", "alarm", undefined, SOUTH),
    F: mount("/obj/machinery/firealarm", "fire"),
    X: mount("/obj/structure/extinguisher_cabinet", "cabinet"),
    I: mount("/obj/item/radio/intercom", "intercom", { name: "ship's intercom" }),
    V: sign("/obj/structure/sign/warning/vacuum/external"),
    f: sign("/obj/structure/sign/warning/fire"),
    z: sign("/obj/structure/sign/warning/electricshock"),
    S: sign("/obj/structure/sign/warning/securearea", undefined, EAST),
    P: mount("/obj/machinery/power/apc", "apc", { name: "Sees-Far-Horizons APC" }),
    m: mount("/obj/structure/mirror", "mirror"),
    k: mount("/obj/structure/sink/kitchen", "sink", { name: "galley sink" }, SOUTH),
    W: mount("/obj/machinery/vending/wallmed", "mirror"),
    B: sign(BANNER),
    b: sign(BANNER, undefined, SOUTH),
    K: sign(SKULL),
  };
  D.hang(fittings, [
    "                       ",
    "         L   L         ",
    "        A     I        ",
    "                       ",
    "      n   F     n      ",
    "                       ",
    "      l  l w L  l      ",
    "                       ",
    "       n   S           ",
    "                       ",
    "     L  F  e L W       ",
    "                       ",
    "                       ",
    "         m   L   l     ",
    "    n      w   k       ",
    "                       ",
    "    L A      L  F  L   ",
    "                     V ",
    "                       ",
    "        X N   I   N    ",
    "                       ",
    "    l f  LP  z  f  l   ",
    "                       ",
    "                       ",
    "                       ",
  ]);
  D.hang({ a: fittings.a, B: fittings.B, b: fittings.b, K: fittings.K }, [
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "              b        ",
    "                       ",
    "      B B              ",
    "                       ",
    "         a   a  K      ",
    "                       ",
    "       K               ",
    "                 a     ",
    "                       ",
    "                       ",
    "       b a    a        ",
    "                       ",
    "        B              ",
    "                       ",
    "                       ",
    "            K          ",
    "                       ",
    "                       ",
    "             a         ",
    "                       ",
    "                       ",
  ]);

  // ---- the marks on her decks ----
  D.stripes("s", [
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                   s   ",
    "    ss             s   ",
    "    ss             s   ",
    "                       ",
    "                       ",
    "                       ",
    "    ss           ss    ",
    "                       ",
    "                       ",
  ]);
  D.decal("b", [
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "   bbb bb b     bbb    ",
    "       bb              ",
    "       bb              ",
    "   bb b        bb      ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
  ], "/obj/effect/turf_decal/bot");
  // The reactor's cans stand on marked squares, the tank behind a line, and the heaters' window is not to be leaned on
  for (const [c, r] of [[14, 21], [14, 22], [3, 22], [19, 22]]) D.put(c, r, "/obj/effect/turf_decal/delivery");
  D.put(12, 22, "/obj/effect/turf_decal/stripes/full");
  for (const c of [11, 13]) D.put(c, 22, o("/obj/effect/turf_decal/stripes/line", { dir: c === 11 ? EAST : WEST }));
  for (const c of [9, 10, 11, 12, 13]) D.put(c, 21, o("/obj/effect/turf_decal/tile/yellow", { dir: NORTH }), o("/obj/effect/turf_decal/tile/yellow", { dir: EAST }));
  D.put(19, 17, o("/obj/effect/turf_decal/loading_area", { dir: EAST }));
  D.put(11, 16, o("/obj/effect/turf_decal/arrows", { dir: SOUTH }));
  D.put(20, 17, "/obj/effect/turf_decal/stripes/full");

  // ---- her power: the generator, the cells, and the cable between them ----
  D.cables([
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "                       ",
    "        ---            ",
    fr("         -             ", "                       "),
    "                       ",
    "                       ",
  ]);

  // ---- her air: one tank in the stern, and a vent in every room ----
  D.pipes(
    [
      "                       ",
      "                       ",
      "                       ",
      "           -v          ",
      "           -           ",
      "           -           ",
      "           -           ",
      "       v---------v     ",
      "           -           ",
      "           -           ",
      "           -           ",
      "         v--------v    ",
      "           -           ",
      "           -           ",
      "           -----v      ",
      "           -           ",
      "           -           ",
      "     v-----------v     ",
      "           -           ",
      "           -           ",
      "           -           ",
      "    v-------------v    ",
      "            T          ",
      "                       ",
      "                       ",
    ],
    { v: "/obj/machinery/atmospherics/components/unary/vent_pump/on", T: "/obj/machinery/atmospherics/components/unary/tank/air" },
  );
  return D.toMap();
}
