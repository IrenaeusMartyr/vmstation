// IHS Ninth Noon, the Lizard Empire's war galleon (a departure, docs/2026-12-21-frontier.md), drawn in layers
// (overmap/drafting.ts), bow to the north. She is named for the noon after the last: the Empire has eight worlds, and
// she was launched for the ninth. Two horns run forward from her bow, a missile rack in one and the works of the dish in
// the other, with the sun bridge between them behind a wall of amber glass. Under it is the hearth hall, where the
// whole crew eats round a fire that has crossed eight skies; everything they care about opens off it: the star-readers'
// observatory and the captain's cabin, the ancestors' shrine and the trophy hall, the basking room and the armoury. A
// gun deck runs down either side, three cannon each and a boarding pod. A gallery from lock to lock divides her, and
// aft of it are the bone-menders' tent, the galley with its hens, the hold, the hatchlings' nests, and the forge, which
// has a smithy, the reactor, the air plant and an engine room a side.
//
// Her furniture that no other ship has is drawn by tools/scripts/art/make_frontier_lizard_icons.py.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { world, type MapJson } from "../../../engine/world";
import { registerType } from "../../../engine/registry";
import { defineType } from "../../../engine/typetree";
import { Structure } from "../../objects/structures";
import { Draft, at, bulb, light, many, mount, named, o, paper, type Mark, type Mount, type Obj } from "../../overmap/drafting";
import type { Legend } from "../../overmap/planet_builder";
import { FUEL_PORT } from "../../overmap/engines";
import { HELM } from "../../overmap/helm";
import { PORT, SHIP_TEMPLATES } from "../../overmap/ships";
import { BANNER, BRAZIER, BULKHEAD, DRUM, HATCH, HULL, LAMP, NEST, ORRERY, PORT_SPAWNER, RUG, SKULL } from "../../overmap/ship_scout";
import { shipAccess } from "../access";
import * as FR from "../parts";
import type { PostId } from "../factions";

const ID = "ninth_noon";
const NAME = "IHS Ninth Noon";
const A = shipAccess("lizard");

// ---- her decks ----
const AREA = "/area/shuttle/ninth_noon";
defineType(AREA, "/area/shuttle", { name: NAME, blobAllowed: false, canSmoothWithAreas: AREA, ambientsounds: ["sound/ambience/ambigen10.ogg", "sound/ambience/ambigen12.ogg", "sound/ambience/ambimystery.ogg"] });
const DECK = (id: string, name: string) => {
  const type = `${AREA}/${id}`;
  defineType(type, AREA, { name: `${NAME}: ${name}`, canSmoothWithAreas: AREA });
  return type;
};
const K = {
  hall: DECK("hall", "Hearth Hall"),
  bridge: DECK("bridge", "Sun Bridge"),
  observatory: DECK("observatory", "Observatory"),
  cabin: DECK("cabin", "Noon-Captain's Cabin"),
  shrine: DECK("shrine", "Ancestors' Shrine"),
  trophies: DECK("trophies", "Trophy Hall"),
  basking: DECK("basking", "Basking Room"),
  armoury: DECK("armoury", "Armoury"),
  port_guns: DECK("port_guns", "Port Gun Deck"),
  starboard_guns: DECK("starboard_guns", "Starboard Gun Deck"),
  menders: DECK("menders", "Bone-Menders' Tent"),
  galley: DECK("galley", "Galley and Larder"),
  hold: DECK("hold", "Hoard"),
  nests: DECK("nests", "Hatchlings' Nests"),
  forge: DECK("forge", "Forge"),
};

// ---- what she is furnished with ----
const ICONS = "icons/vm/space/fr_lizard";
const BIG = "icons/vm/space/fr_lizard_big";
const furnish = (path: string, iconState: string, name: string, desc: string, more: Record<string, unknown> = {}) => {
  defineType(path, "/obj/structure", { name, desc, icon: ICONS, iconState, anchored: true, density: true, ...more });
  return path;
};
const hanging = (path: string, iconState: string, name: string, desc: string) => {
  defineType(path, "/obj/structure/sign", { name, desc, icon: ICONS, iconState, buildableSign: 0 });
  return path;
};
const HEARTH = furnish("/obj/structure/great_hearth", "hearth", "great hearth", "A fire three strides across, in a kerb of stone from all eight worlds. It was carried aboard as a coal from the hearth of the ship before her, as that one's was. The ancestors are in it, and are to be spoken to politely.", { icon: BIG, lightRange: 7, lightPower: 1.1, lightColor: "#FFA850", layer: 2.9 });
/** The rest of the hearth's nine tiles: its kerb, which the fire's own sprite covers */
const KERB = furnish("/obj/structure/hearth_kerb", "pillar", "kerb of the great hearth", "Stone from eight worlds, and a gap where the ninth will go.", { alpha: 0 });
const PILLAR = furnish("/obj/structure/gilded_pillar", "pillar", "storied pillar", "Bronze bands round carved stone. If you walk round it the right way the little hunters catch the beast; if you walk round it the other way it catches them.");
const GONG = furnish("/obj/structure/noon_gong", "gong", "noon gong", "Struck at noon by the ship's reckoning, once for each world the Empire holds. There is a ninth mark on the striker, not yet worn.");
const SPEARS = furnish("/obj/structure/spear_stand", "spear_stand", "standing spears", "Five spears of the ship's founders, blades up. They are not for use. They are sharpened every week.");
const TUSKS = furnish("/obj/structure/great_tusks", "tusks", "great tusks", "A pair of tusks taller than whoever took them. The bronze foot has a name on it, and under the name, how long it took.");
const FORGE = furnish("/obj/structure/forge_fire", "forge_fire", "forge", "Coals in a stone bed, with a pipe of plasma-warmed air under them. The reactor could melt anything this can, but it can't be hit with a hammer.", { lightRange: 4, lightPower: 1, lightColor: "#FF8A3C" });
const ANVIL = furnish("/obj/structure/ship_anvil", "anvil", "ship's anvil", "Older than the ship. The face is polished flat, and there is a dent in the horn that everybody has a different story about.");
const QUENCH = furnish("/obj/structure/quench_trough", "quench", "quenching trough", "Water, oil on top of it, and something long and hot left in it for the morning.");
const CLUTCH = furnish("/obj/structure/egg_clutch", "clutch", "ship's clutch", "Four eggs in warm sand. Whoever has the watch turns them. They will hatch under the ninth sun, everybody says, and their names have been argued over for a year.", { lightRange: 2, lightPower: 0.5, lightColor: "#FFC98A" });
const URNS = furnish("/obj/structure/ancestor_urns", "urns", "ancestors' shelf", "Ashes, in five urns, with a small light before each. Their names are on the lids, and what they were doing when they died, which in every case was their duty.", { lightRange: 2, lightPower: 0.5, lightColor: "#FFC060" });
const MEAT = furnish("/obj/structure/hanging_meat", "drying_meat", "hanging meat", "Four sides of something, going dark. It is ready when it is ready.");
const TELESCOPE = furnish("/obj/structure/brass_telescope", "telescope", "star-reader's telescope", "A long glass on three legs. The dish sees farther. The dish has never once said that anything was beautiful.");
const GLOBE = furnish("/obj/structure/star_globe", "star_globe", "star globe", "The sky as it is seen from the first world, on the inside of your head and the outside of the ball. It turns by itself.", { lightRange: 2, lightPower: 0.4, lightColor: "#8FB0FF" });
const HIDES = furnish("/obj/structure/tent_hide", "hide_wall", "tent wall", "Painted hide laced to poles. A bone-mender works in a tent, whatever ship the tent is in.", { opacity: true });
defineType(`${NEST}/green`, NEST, { iconState: "nest_green" });
defineType(`${NEST}/red`, NEST, { name: "officer's nest", desc: "The same bronze bowl everyone else has, with better hides.", iconState: "nest_red" });
const HORNS = hanging("/obj/structure/sign/horned_head", "horned_head", "horned head", "It looks more surprised than fierce.");
const JAW = hanging("/obj/structure/sign/worm_jaw", "worm_jaw", "sandworm's mouth", "The ring of teeth out of a young one. There is a bootprint worn into the bottom lip, from somebody who didn't stop to think.");
const DIAL = hanging("/obj/structure/sign/noon_dial", "noon_dial", "dial of the noons", "Nine suns on a bronze plate, one for each world. Eight are gilded. The hand points at the ninth.");
const TAPESTRY = hanging("/obj/structure/sign/sun_tapestry", "tapestry_0", "tapestry of the going-out", "The first fleet leaves the sun, sewn in gold on red.");
const TAPESTRY_2 = "/obj/structure/sign/sun_tapestry/landfall";
defineType(TAPESTRY_2, TAPESTRY, { name: "tapestry of the landfall", desc: "The fleet comes to a green world and plants the standard. The embroiderer has made the standard bigger than the ships.", iconState: "tapestry_1" });
const BELL = hanging("/obj/structure/sign/deck_bell", "deck_bell", "deck bell", "Two for guns, three for fire, one long one for somebody coming home.");
/** Sand over a laid floor, where a beach's would show the pipes under it */
const SAND = "/turf/open/floor/plasteel/basking_sand";
defineType(SAND, "/turf/open/floor/plasteel", { name: "warm sand", desc: "Sieved by hand, and warm a claw's depth down. It gets everywhere. It is meant to.", icon: "icons/misc/beach", iconState: "sand", iconRegularFloor: "sand" });
/** The sun with nine rays let into the deck before the helm: nine tiles, the top row first */
const SUN = "/obj/effect/turf_decal/ninth_sun";
defineType(SUN, "/obj/effect/turf_decal", { name: "the ninth noon", icon: ICONS, iconState: "sun_4" });

/** The gong and the hearth, which answer to a hand */
class NoonGong extends Structure {
  override type = GONG;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.rested) return true;
    this.rested = world.time + 50;
    this.playSound("sound/effects/bang.ogg", 60, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} strikes ${e(this.name)}.</span>`, "<span class='notice'>You strike the gong. Every deck hears it.</span>");
    return true;
  }
}
registerType(GONG, NoonGong);
class Hearth extends Structure {
  override type = HEARTH;
  override attackHand(user: Mob): boolean {
    user.visibleMessage(`<span class='notice'>${e(user.name)} holds their hands out to ${e(this.name)}.</span>`, "<span class='notice'>You warm your hands, and say the names you know. The fire settles.</span>");
    return true;
  }
}
registerType(HEARTH, Hearth);
/** A hand held out over the kerb is held out to the fire */
class HearthKerb extends Structure {
  override type = KERB;
  override attackHand(user: Mob): boolean {
    for (const T of world.turfsInRange(this.getTurf()!, 1)) for (const a of T.contents) if (a instanceof Hearth) return a.attackHand(user);
    return super.attackHand(user);
  }
}
registerType(KERB, HearthKerb);

// ---- the drawing ----
const COLS = 47;
const ROWS = 36;
const blank = () => Array.from({ length: ROWS }, () => new Array<string>(COLS).fill(" "));
/** A layer that is blank but for one room, its top left corner at a column and row */
const room = (c: number, r: number, ...lines: string[]): string[] => {
  const g = blank();
  lines.forEach((line, i) => [...line].forEach((ch, j) => (g[r + i][c + j] = ch)));
  return g.map((row) => row.join(""));
};
/** A layer given by its tiles: each character, and the "column,row" of every place it goes */
const spots = (where: Record<string, string>): string[] => {
  const g = blank();
  for (const [ch, list] of Object.entries(where))
    for (const place of list.split(" ")) {
      const [c, r] = place.split(",").map(Number);
      if (g[r][c] !== " ") throw new Error(`${NAME}: '${ch}' and '${g[r][c]}' are both at ${place}`);
      g[r][c] = ch;
    }
  return g.map((row) => row.join(""));
};
/** A layer drawn by its lines: pipes and cables */
class Lines {
  private g = blank();
  h(c0: number, c1: number, r: number): this {
    for (let c = c0; c <= c1; c++) this.g[r][c] = "-";
    return this;
  }
  v(c: number, r0: number, r1: number): this {
    for (let r = r0; r <= r1; r++) this.g[r][c] = "-";
    return this;
  }
  end(ch: string, ...places: [number, number][]): this {
    for (const [c, r] of places) this.g[r][c] = ch;
    return this;
  }
  rows(): string[] {
    return this.g.map((row) => row.join(""));
  }
}

function ninthNoon(): MapJson {
  const D = Draft.ship(NAME, [
    ".............###...............###.............",
    "............#mmm#.............#nnn#............",
    "............#mmm#.............#nnn#............",
    "............Gmmm##GGGGGGGGGGG##nnnG............",
    "............Gmmm%bbbbbbbbbbbbb%nnnG............",
    "............#mmmBbbbbbbbbbbbbbCnnn#............",
    "............#mmm%bbbbbbbbbbbbb%nnn#............",
    "......#######%%%%bbbbbbbbbbbbb%%%%#######......",
    "......#ooooooooo%bbbbbbbbbbbbb%kkkkkkkkk#......",
    "......Gooooooooo%bbbbbbbbbbbbb%kkkkkkkkkG......",
    "......Gooooooooo%%%%%%%A%%%%%%%kkkkkkkkkG......",
    ".######oooooooooDhhhhhhhhhhhhhEkkkkkkkkk######.",
    "#ggggg%%%%%%%%%%%hhhhhhhhhhhhh%%%%%%%%%%%fffff#",
    "Gggggg%sssssssss%hhhhhhhhhhhhh%ttttttttt%fffffG",
    "#ggggg%sssssssssFhhhhhhhhhhhhhIttttttttt%fffff#",
    "Gggggg%sssssssss%hhhhhhhhhhhhh%ttttttttt%fffffG",
    "#ggggg%%%%%%%%%%%hhhhhhhhhhhhh%%%%%%%%%%%fffff#",
    "Gggggg%ddddddddd%hhhhhhXhhhhhh%aaaaaaaaa%fffffG",
    "#ggggg%dddddddddJhhhhhhhhhhhhhKaaaaaaaaaLfffff#",
    "#ggggg%ddddddddd%hhhhhhhhhhhhh%aaaaaaaaa%fffff#",
    "#%%M%%%%%%%%%%%%%%%%%%OOO%%%%%%%%%%%%%%%%%%N%%#",
    "123ccccccccccccccccccccccccccccccccccccccccc456",
    "#%%ccccccccccccccccccccccccccccccccccccccccc%%#",
    "#%%%%%P%%%%%%%%Q%%%%%%RRR%%%%%%%%%%%%%%%S%%%%%#",
    "#eeeeeeeeee%lllllll%ppppppppppppppp%qqqqqqqqqq#",
    "Geeeeeeeeee%lllllll%ppppppppppppppp%qqqqqqqqqqG",
    "#eeeeeeeeee%lllllll%ppppppppppppppp%qqqqqqqqqq#",
    "Geeeeeeeeee%lllllll%ppppppppppppppp%qqqqqqqqqqG",
    "#eeeeeeeeee%lllllll%ppppppppppppppp%qqqqqqqqqq#",
    ".###%%%%%%%%%%%%%%%%%%%U%%%%%%%%%%%%%%%%%%%###.",
    "...#wwwwwwwww%rrrrrrrrrrrrrrrrrrr%xxxxxxxxx#...",
    "...#wwwwwwwwwVrrrrrrrrrrrrrrrrrrrWxxxxxxxxx#...",
    "...#wwwwwwwww%rrrrrrrrrrrrrrrrrrr%xxxxxxxxx#...",
    "...#wwwwwwwww%rrrrrrrrrrrrrrrrrrr%xxxxxxxxx#...",
    "...##HHHHH#########rrrrrrrrr#########HHHHH##...",
    ".....TTTTT.v......##GGGGGGG##......v.TTTTT.....",
  ]);
  const BRONZE = "/turf/open/floor/bronze";
  const DARK = "/turf/open/floor/plasteel/dark";
  const STEEL = "/turf/open/floor/plasteel";
  const WOOD = "/turf/open/floor/wood";
  const PLATING = "/turf/open/floor/plating";
  const POD = "/turf/open/floor/pod/dark";
  const floor = (turf: string, area: string, ...objs: Obj[]): Legend => ({ turf, area, objs });
  const door = (name: string, area: string, access: number, type = HATCH) => floor(DARK, area, o(type, { name, reqAccess: [access] }), "/obj/machinery/door/firedoor");
  const lock = (name: string, dir: number) => floor(PLATING, K.hall, o("/obj/machinery/door/airlock/external", { name, reqAccess: [A.crew] }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir }));
  const AIRLOCK = "/obj/machinery/door/airlock";
  D.lay({
    "#": { turf: HULL, area: K.hall },
    "%": { turf: BULKHEAD, area: K.hall },
    G: floor(PLATING, K.hall, PORT_SPAWNER),
    m: floor(DARK, K.bridge),
    n: floor(POD, K.bridge),
    b: floor(DARK, K.bridge),
    o: floor("/turf/open/floor/carpet/black", K.observatory),
    k: floor("/turf/open/floor/carpet", K.cabin),
    h: floor(WOOD, K.hall),
    s: floor(DARK, K.shrine),
    t: floor(WOOD, K.trophies),
    d: floor(SAND, K.basking),
    a: floor(DARK, K.armoury),
    g: floor(DARK, K.port_guns),
    f: floor(DARK, K.starboard_guns),
    c: floor(POD, K.hall),
    e: floor("/turf/open/floor/plasteel/white", K.menders),
    l: floor("/turf/open/floor/plasteel/cafeteria", K.galley),
    p: floor(STEEL, K.hold),
    q: floor(WOOD, K.nests),
    r: floor(DARK, K.forge),
    w: floor(PLATING, K.forge),
    x: floor(PLATING, K.forge),
    A: door("Sun Bridge", K.bridge, A.command, `${AIRLOCK}/command/glass`),
    B: door("Missile Rack", K.bridge, A.security, `${AIRLOCK}/security`),
    C: door("Array", K.bridge, A.command),
    D: door("Observatory", K.observatory, A.crew),
    E: door("Noon-Captain", K.cabin, A.command, `${AIRLOCK}/command`),
    F: door("Shrine", K.shrine, A.crew),
    I: door("Trophy Hall", K.trophies, A.crew),
    J: door("Basking Room", K.basking, A.crew),
    K: door("Armoury", K.armoury, A.security, `${AIRLOCK}/security`),
    L: door("Armoury", K.armoury, A.security, `${AIRLOCK}/security`),
    M: door("Port Guns", K.port_guns, A.security, `${AIRLOCK}/security/glass`),
    N: door("Starboard Guns", K.starboard_guns, A.security, `${AIRLOCK}/security/glass`),
    O: floor(BRONZE, K.hall, "/obj/machinery/door/firedoor"),
    P: door("Bone-Menders", K.menders, A.crew, `${AIRLOCK}/medical/glass`),
    Q: door("Galley", K.galley, A.crew, `${AIRLOCK}/glass`),
    R: door("Hoard", K.hold, A.crew, `${AIRLOCK}/mining/glass`),
    S: door("Nests", K.nests, A.crew),
    U: door("Forge", K.forge, A.engineering, `${AIRLOCK}/engineering/glass`),
    V: door("Port Engine", K.forge, A.engineering, `${AIRLOCK}/engineering`),
    W: door("Starboard Engine", K.forge, A.engineering, `${AIRLOCK}/engineering`),
    1: lock("port lock", EAST),
    2: floor(PLATING, K.hall),
    3: lock("port inner lock", WEST),
    4: lock("starboard inner lock", EAST),
    5: floor(PLATING, K.hall),
    6: lock("starboard lock", WEST),
    H: floor(PLATING, K.forge, "/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })),
    T: floor("/turf/open/floor/plating/airless", K.forge, "/obj/structure/shuttle/engine/propulsion/burst"),
    v: floor("/turf/open/floor/plating/airless", K.forge),
    X: floor(WOOD, K.hall, o("/obj/docking_port/mobile", { ...PORT, id: ID, name: NAME, callTime: 250, ignitionTime: 100 })),
  });

  // ================= the paint on her decks =================
  D.trim("m", "red").trim("b", "yellow").trim("n", "green").trim("o", "blue").trim("k", "yellow").trim("s", "yellow").trim("a", "red").trim("gf", "red").trim("c", "yellow").trim("e", "red").trim("p", "brown").trim("r", "yellow");
  // The bridge: bronze round the sun, and up to the helm
  D.lay({ b: { turf: BRONZE } }, room(20, 4, "  bbb  ", "  bbb  ", "bbbbbbb", "bbbbbbb", "bbbbbbb", "  bbb  "), "the bridge's floor");
  // The hall: planks, with a road of bronze from the bridge to the hold, and a ring of it round the fire
  D.lay({ b: { turf: BRONZE } }, room(17, 11, "     bbb     ", "     bbb     ", "    bbbbb    ", "    bbbbb    ", "    bbbbb    ", "    bbbbb    ", "    bbbbb    ", "     bbb     ", "     bbb     "), "the hall's floor");
  D.lay({ b: { turf: BRONZE } }, room(22, 21, "bbb", "bbb"), "the gallery's crossing");
  D.lay({ b: { turf: BRONZE } }, room(7, 13, "         ", "bbbbbbbbb", "         "), "the shrine's aisle");
  D.lay({ b: { turf: BRONZE } }, room(31, 13, "         ", "bbbbbbbbb", "         "), "the trophy hall's aisle");
  D.lay({ s: { turf: "/turf/open/floor/pod/dark" } }, room(15, 17, "s", "s", "s"), "where the sand stops");
  D.lay({ s: { turf: SAND } }, room(39, 27, "sss", "sss"), "the clutch's sand");
  D.lay({ s: { turf: SAND } }, room(12, 27, "sss", "sss"), "the pen's floor");
  D.lay({ e: { turf: "/turf/open/floor/engine" } }, room(21, 31, "eeeeeeee", "eeeeeeee", "eeeeeeee"), "the reactor's floor and the shield generator's");
  for (let i = 0; i < 9; i++) D.put(22 + (i % 3), 6 + Math.floor(i / 3), o(SUN, { iconState: `sun_${i}` }));

  // ================= what stands in her =================
  const table = "/obj/structure/table/reinforced";
  const bronze = "/obj/structure/table/bronze";
  const wood = "/obj/structure/table/wood";
  const rack = "/obj/structure/rack";
  const crate = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate", { name }), ...objs];
  const chest = (name: string, ...objs: Obj[]): Obj[] => [named("/obj/structure/closet/crate/wooden", name), ...objs];
  const locker = (name: string, access: number, look: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/secure_closet", { name, reqAccess: [access], iconState: look }), ...objs];
  const seat = (dir: number, name: string) => o("/obj/structure/chair/bronze", { dir, name });
  const stool = named("/obj/structure/chair/stool", "carved stool");
  const start = (post: PostId) => o(FR.CREW_START, { post });
  const gun = (kind: FR.GunKind, dir: number, name: string, desc?: string) => o(`${FR.GUN}/${kind}`, desc ? { dir, name, desc } : { dir, name });
  const flags = (n: number) => many("/obj/item/claim_flag/lizard", n);
  const plant = "/obj/item/twohanded/required/kirbyplants/random";
  const cactus = named("/obj/structure/flora/ash/cacti", "potted cactus", "From home, in a bronze pot. It has been to more worlds than most admirals.");
  const spacesuit: Obj[] = ["/obj/machinery/suit_storage_unit/standard_unit"];
  const eva = (n: number): Obj[] => [...many("/obj/item/clothing/suit/space/eva", n), ...many("/obj/item/clothing/head/helmet/space/eva", n), ...many("/obj/item/clothing/mask/breath", n), ...many("/obj/item/tank/internals/oxygen", n)];
  const put = (legend: Record<string, Mark>, c: number, r: number, what: string, ...lines: string[]) => D.lay(legend, room(c, r, ...lines), what);

  put(
    {
      G: gun("missile", NORTH, "the Long Word", "Two rails and a loading arm in the ship's right horn. The Empire considers a missile a form of address."),
      M: `${FR.SHELL_RACK}/missile`,
      r: [rack, at("/obj/item/storage/toolbox/mechanical", 0, 4), at("/obj/item/extinguisher", 6, -4)],
      p: [table, paper("how to speak the Long Word", "Rail clear. Arm back. <b>Tail out of the arc.</b><br>Load. Say what it is for. (The Thunder-Keeper says this is not in the manual. It is in my manual.)<br>Shut the door behind you before the bridge is told."), at("/obj/item/clothing/ears/earmuffs", 6, 6)],
    },
    13, 1, "the missile rack",
    " G ", "   ", "M M", "M M", "   ", "r p",
  );
  put(
    {
      A: FR.SENSOR_ARRAY,
      g: GLOBE,
      t: [table, at("/obj/item/storage/toolbox/electrical", -4, 4), at("/obj/item/multitool", 7, -4), "/obj/item/stack/cable_coil"],
      n: [table, paper("wind-reader's notes", "The dish hears best with nothing burning. Ask the Forge for power to it <b>before</b> you go looking, not after.<br><br>Candlewick talks all night. Under the talk there is a tick, very slow, from further out. I have written it down for forty nights. It has not missed one.")],
      r: [rack, "/obj/item/stock_parts/cell/high", at("/obj/item/analyzer", 6, 0)],
    },
    31, 1, "the array",
    " A ", "   ", "t g", "r n",
  );
  put(
    {
      H: o(HELM, { dir: SOUTH }),
      S: o(FR.SENSORS, { dir: SOUTH }),
      T: o(FR.TACTICAL, { dir: SOUTH }),
      E: o("/obj/machinery/computer/crew", { dir: SOUTH }),
      A: o("/obj/machinery/computer/station_alert", { dir: SOUTH }),
      P: [seat(NORTH, "Wind-Reader's seat"), start("helm")],
      3: seat(NORTH, "sensors seat"),
      4: [seat(NORTH, "Thunder-Keeper's seat"), start("gunner")],
      C: [o("/obj/structure/chair/comfy/brown", { dir: NORTH, name: "the Noon Seat", desc: "Carved from one piece of something's jaw. The arms are worn to a shine by every captain the ship has had, which is two." }), start("mate")],
      n: [bronze, at("/obj/item/twohanded/binoculars", -4, 4), at("/obj/item/gps", 6, -2)],
      N: [bronze, at("/obj/item/radio", -5, 4, { name: "ship's radio" }), at("/obj/item/megaphone/command", 6, 0)],
      O: ORRERY,
      W: FR.WAR_TABLE,
      G: GONG,
      D: DRUM,
      B: BRAZIER,
      c: cactus,
      "[": [bronze, paper("orders of the Emperor's Voice", "<center><b>BY THE WILL OF THE EMPIRE</b></center><br>To the <i>Ninth Noon</i>, at the Lantern:<br><br>1. There are worlds here and there is no ninth sun over us yet. Correct this.<br>2. Plant the standard where it will be seen, and stand by it until it is.<br>3. The company, the colonists and the red-eyed ones want the same worlds. Be better than they are at it. If they fire, be better at that.<br>4. What the Star-Readers find, write down. The Emperor reads all of it.<br><br><i>Where the sun stands, we stand.</i>"), at("/obj/item/stamp", 8, 6, { name: "seal of the Ninth Noon" })],
      "]": [bronze, at("/obj/item/paper_bin", -6, 4), at("/obj/item/pen", 6, 2), paper("bridge log", "<b>First watch.</b> The Lantern, dead ahead. It is a very old star and it looks at you.<br><b>Second watch.</b> Four ships that are not ours. Beat the drum. They did not beat one back.<br><b>Third watch.</b> A hatchling asked what we do if there is no ninth world. Gave them the brass to polish.<br><b>Fourth watch.</b> All the brass is polished.")],
      l: locker("bridge locker", A.command, "cap", ...flags(3), "/obj/item/gun/energy/laser", "/obj/item/flashlight/seclite", "/obj/item/restraints/handcuffs", "/obj/item/camera"),
      f: [rack, at(FR.FIELD_SCANNER, -5, 3), at(FR.FIELD_SCANNER, 5, 3), "/obj/item/flashlight/lantern"],
    },
    17, 4, "the bridge",
    "c AS nHN TE c",
    "    3 P 4    ",
    "B           B",
    "  O       W  ",
    "D     C     G",
    "l[         ]f",
  );
  put(
    {
      T: TELESCOPE,
      G: GLOBE,
      B: "/obj/structure/bookcase/random/reference",
      b: "/obj/structure/bookcase/random/nonfiction",
      d: "/obj/machinery/chem_dispenser",
      m: o("/obj/machinery/chem_master", {}),
      h: [table, "/obj/machinery/chem_heater"],
      j: [table, at("/obj/item/storage/box/beakers", -5, 4), at("/obj/item/reagent_containers/glass/beaker/large", 7, 0), "/obj/item/reagent_containers/dropper"],
      s: [bronze, at(FR.FIELD_SCANNER, -7, 6), at(FR.FIELD_SCANNER, 7, 6), at(FR.FIELD_SCANNER, 0, -2), paper("star-reader's counsel", "Three of the ticking boxes. Carry one down to every world.<br><br>Stand within two paces of a thing nobody has written of and use the box on it. The first ship to log a thing is the ship it was found by, for ever. So walk faster than the company does.<br><br>Look for what was <b>made</b>. Look for what is <b>odd</b>. Look for what the ground is doing when it thinks it is alone.")],
      S: [bronze, paper("sky-book, ninth volume", "<b>The green world.</b> Water in the air. Something built a road there.<br><b>The white world.</b> Smoke, one column, and it is a cooking fire.<br><b>The purple world.</b> It is ship fuel. All of it.<br><b>The gold world.</b> It hums, and stops when you listen.<br><b>The dark one, far out.</b> I will write about it when I have slept."), at("/obj/item/pen", 9, -4), at("/obj/item/flashlight/lamp/green", -9, 6)],
      l: locker("star-readers' locker", A.medical, "med", ...many("/obj/item/clothing/glasses/science", 2), ...many("/obj/item/camera", 2), "/obj/item/camera_film", ...many("/obj/item/storage/bag/ore", 2), "/obj/item/storage/box/syringes", "/obj/item/gps/science"),
      o: [seat(WEST, "star-reader's seat"), start("surveyor")],
      i: [seat(EAST, "star-reader's seat"), start("surveyor")],
      R: RUG,
      c: [rack, "/obj/item/stack/sheet/glass/fifty", at("/obj/item/storage/toolbox/electrical", 0, -4)],
      z: { objs: [named("/obj/structure/displaycase/trophy", "case of small wonders"), "/obj/item/crusher_trophy/watcher_wing"] },
    },
    7, 8, "the observatory",
    "GlB b dmh",
    "To  R   j",
    "    Si   ",
    "zc  s    ",
  );
  put(
    {
      N: [`${NEST}/red`, start("captain")],
      l: locker("Noon-Captain's locker", A.command, "cap", ...flags(2), "/obj/item/gun/energy/laser/captain", "/obj/item/clothing/suit/armor/bone", "/obj/item/tank/jetpack/oxygen", ...eva(1)),
      D: [bronze, paper("captain's letter, sealed and opened again", "To the Emperor, under the first sun:<br><br>We have the ship you gave us and the fire you gave us. The crew is young. They have grown up on eight noons and they think a ninth is owed to them. I have not told them otherwise.<br><br>If we take a world here I will send you a stone from it for the hearth. If we do not, I will send you the hearth."), at("/obj/item/stamp", 9, 6, { name: "captain's seal" }), at("/obj/item/pen", -8, -2)],
      d: [bronze, at("/obj/item/storage/fancy/candle_box", 0, 6), at("/obj/item/reagent_containers/food/drinks/trophy/gold_cup", 7, 0)],
      s: seat(EAST, "captain's seat"),
      R: RUG,
      b: "/obj/structure/bookcase/random/fiction",
      B: "/obj/structure/bookcase/random/nonfiction",
      L: LAMP,
      F: "/obj/structure/fireplace",
      g: named("/obj/structure/statue/gold", "gilded ancestor", "Somebody's great-grandmother, in gold, with a spear. Everybody aboard claims to be descended from her."),
      w: named("/obj/structure/closet/cabinet", "cloak press"),
      t: [wood, at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", -5, 6), at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 6, 4), at("/obj/item/toy/cards/deck", 0, -5)],
      h: "/obj/structure/displaycase/captain",
      P: SPEARS,
      c: cactus,
      o: stool,
      m: [`${NEST}/red`, named("/obj/item/bedsheet/red", "First Claw's blanket")],
    },
    31, 8, "the captain's cabin",
    "gbB w  NL",
    "    R   l",
    "  ot  sDd",
    " c o  mwP",
  );
  // ---- the hearth hall ----
  put(
    {
      F: HEARTH,
      k: KERB,
      P: PILLAR,
      t: [wood, at("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", -7, 8), at("/obj/item/reagent_containers/food/snacks/kebab/monkey", 5, 2)],
      T: [wood, at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 6, 8), at("/obj/item/reagent_containers/food/snacks/meat/steak/plain", -4, 0)],
      u: [wood, at("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", 6, 6), at("/obj/item/toy/cards/deck", -5, 0)],
      U: [wood, at("/obj/item/reagent_containers/food/snacks/soup/stew", 0, 6), at("/obj/item/kitchen/fork", 9, 0)],
      s: stool,
      B: BRAZIER,
      D: DRUM,
      i: ["/obj/structure/table/wood/fancy", at("/obj/item/instrument/recorder", -4, 4), at("/obj/item/instrument/violin", 4, -2)],
      S: SPEARS,
      j: [named("/obj/structure/displaycase/trophy", "founder's case"), "/obj/item/crusher_trophy/demon_claws"],
      J: [named("/obj/structure/displaycase/trophy", "founder's case"), "/obj/item/crusher_trophy/watcher_wing"],
      x: chest("hall chest", ...many("/obj/item/candle", 6), "/obj/item/storage/box/matches", ...many("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", 4)),
      X: chest("games chest", "/obj/item/toy/cards/deck", ...many("/obj/item/toy/sword", 2), "/obj/item/instrument/harmonica"),
      G: { objs: [named("/obj/structure/reagent_dispensers/beerkeg", "victory keg", "Not to be opened until there is a victory. It is lighter than it should be.")] },
      c: cactus,
    },
    17, 11, "the hearth hall",
    "  B       B  ",
    "S P       P S",
    "  t  kkk  U  ",
    " sTs kkk sus ",
    " sus Fkk sTs ",
    "j U       t J",
    "  P       P  ",
    "             ",
    "cDx       XiG",
  );
  // ---- the shrine and the trophies ----
  put(
    {
      U: URNS,
      "*": named("/obj/structure/fluff/drake_statue", "the First Drake", "Black stone, wings half open. The Empire says it hunted the first noon out of the dark and brought it back in its mouth."),
      S: [named("/obj/structure/table/wood/fancy", "altar of the ancestors", "Red cloth, gold thread, and scorch marks from nine generations of careless candles."), at("/obj/item/candle/infinite", -9, 6), at("/obj/item/candle/infinite", 9, 6), at("/obj/item/reagent_containers/food/drinks/trophy/gold_cup", 0, 2, { name: "offering cup" })],
      B: BRAZIER,
      m: named("/obj/structure/hide_rug", "kneeling hide", "Worn bald in two places, a knee's width apart."),
      R: chest("reliquary", ...many("/obj/item/candle", 4), "/obj/item/storage/box/matches", ...many("/obj/item/clothing/accessory/talisman", 3), paper("words for the fire", "<i>You who were warm before us,<br>be warm with us.<br>You who stood under the first noon<br>and the second, and all the eight,<br>stand with us under the one that has no name yet.</i><br><br>Said at the great hearth, before a standard is carried off the ship. Then say who you are. They like to know.")),
      p: PILLAR,
    },
    7, 13, "the shrine",
    "BUU p UU ",
    "*S m m   ",
    "BUU p UR ",
  );
  put(
    {
      t: TUSKS,
      s: SPEARS,
      j: [named("/obj/structure/displaycase/trophy", "trophy case"), "/obj/item/crusher_trophy/legion_skull"],
      J: [named("/obj/structure/displaycase/trophy", "trophy case"), "/obj/item/crusher_trophy/tail_spike"],
      p: named("/obj/structure/headpike/bone", "trophy pike", "A skull on a spear of bone. The label has been scratched out and rewritten twice."),
      R: RUG,
      b: stool,
      d: [bronze, paper("roll of the hunts", "<b>The horned one over the door:</b> Talon Sskarra, alone, with a spear, in the rain. (Sskarra's account.)<br><b>The same:</b> four Talons and a truck. (Everyone else's account.)<br><b>The worm:</b> it was asleep.<br><b>The tusks:</b> nobody living. Dust them.<br><b>The empty hook:</b> for the Reach. Bring something."), at("/obj/item/pen", 8, 6)],
      g: named("/obj/structure/statue/silver", "silver hunter", "A Talon of the third noon, caught by the sculptor in the act of missing."),
    },
    31, 13, "the trophy hall",
    "p j t J s",
    "    R   g",
    "p b d b t",
  );
  // ---- the basking room and the armoury ----
  put(
    {
      L: LAMP,
      "^": named("/obj/structure/flora/rock/pile", "basking stones", "Flat stones, warm right through."),
      c: "/obj/structure/flora/ash/cacti",
      n: `${NEST}/green`,
      t: [wood, at("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", -6, 8), at("/obj/item/bedsheet/green", 5, 0, { name: "warm towel", desc: "It has been on the stones all morning." })],
      R: RUG,
      w: ["/obj/structure/closet/cabinet", ...many("/obj/item/clothing/suit/hooded/cloak/goliath", 2), ...many("/obj/item/bedsheet/green", 2)],
      a: FR.CREW_ARRIVAL,
    },
    7, 17, "the basking room",
    "nL^c^ Lnw",
    "  a R a  ",
    "nL^ c Lnt",
  );
  put(
    {
      s: [rack, at("/obj/item/twohanded/spear", -5, 0), "/obj/item/twohanded/spear", at("/obj/item/twohanded/spear", 5, 0)],
      x: [rack, at("/obj/item/twohanded/fireaxe", -3, 0, { name: "boarding axe", desc: "A heavy axe with a spike on the back for doors. The notches in the haft are doors." }), at("/obj/item/twohanded/fireaxe", 4, 0, { name: "boarding axe", desc: "A heavy axe with a spike on the back for doors." })],
      h: [rack, at("/obj/item/shield/riot/roman", -6, 0), "/obj/item/shield/riot/roman", at("/obj/item/shield/riot/roman", 6, 0)],
      b: [rack, at("/obj/item/clothing/suit/armor/bone", -4, 2), at("/obj/item/clothing/suit/armor/bone", 4, 2), ...many("/obj/item/clothing/gloves/bracer", 3)],
      g: locker("gun chest", A.security, "sec", ...many("/obj/item/gun/energy/laser", 3), ...many("/obj/item/restraints/handcuffs", 3), "/obj/item/storage/box/flashbangs"),
      r: locker("long guns", A.security, "sec", ...many("/obj/item/gun/ballistic/rifle/boltaction", 2), ...many("/obj/item/ammo_box/a762", 6), "/obj/item/gun/ballistic/shotgun/riot", ...many("/obj/item/storage/box/lethalshot", 2)),
      B: [rack, at("/obj/item/gun/ballistic/automatic/speargun/crossbow", 0, 3), ...many("/obj/item/ammo_casing/caseless/crossbow", 6), at("/obj/item/restraints/legcuffs/bola", -7, -5), at("/obj/item/restraints/legcuffs/bola", 7, -5)],
      R: [table, "/obj/machinery/recharger"],
      t: [table, at("/obj/item/sharpener", -6, 4), at("/obj/item/stack/sheet/bone", 6, 0), paper("armourer's rule", "A spear is counted out and counted in.<br>An axe is for doors. If you must use it on the person behind the door, clean it.<br>The boarding pods go <b>one way</b>. Take a mender with you, and a flag, and something to come home in.")],
      P: named("/obj/structure/punching_bag", "sparring post", "A post wrapped in old hide, scored all the way round at throat height."),
      e: locker("boarding suits", A.security, "sec", ...eva(3), ...many("/obj/item/storage/firstaid/brute", 1)),
      m: start("marine"),
    },
    31, 17, "the armoury",
    "ssxxhb rg",
    "   m m m ",
    "BtR P  ee",
  );
  // ---- the gun decks ----
  const decks = (dir: number, names: string[]): Record<string, Mark> => ({
    P: o(FR.POD_TUBE, { dir }),
    1: gun("cannon", dir, names[0]),
    2: gun("cannon", dir, names[1]),
    3: gun("cannon", dir, names[2]),
    s: `${FR.SHELL_RACK}/slug`,
    b: `${FR.SHELL_RACK}/breacher`,
    i: `${FR.SHELL_RACK}/ion`,
    x: "/obj/structure/closet/firecloset",
    e: "/obj/structure/closet/emcloset",
    k: [rack, at("/obj/item/clothing/ears/earmuffs", -5, 4), at("/obj/item/clothing/ears/earmuffs", 5, 4), at("/obj/item/storage/toolbox/mechanical", 0, -4)],
    w: "/obj/structure/reagent_dispensers/watertank",
    l: [at(`${FR.SHELL}/slug`, -5, 2), at(`${FR.SHELL}/slug`, 6, -4)],
    m: at(`${FR.SHELL}/breacher`, 2, 0),
  });
  put(decks(WEST, ["First Tooth", "Second Tooth", "Grandmother"]), 1, 12, "the port guns", "x  Pw", "    s", "1 l s", "    b", "2 m b", "    i", "3 l  ", "e   k");
  put(decks(EAST, ["Left Hand", "Loud Hand", "The Apology"]), 41, 12, "the starboard guns", "wP  x", "s    ", "s l 1", "b    ", "b m 2", "     ", "  l 3", "k   e");
  // ---- the gallery ----
  put(
    {
      s: spacesuit,
      e: "/obj/structure/closet/emcloset",
      p: plant,
      c: cactus,
      b: named("/obj/structure/chair/stool", "gallery stool"),
      a: FR.CREW_ARRIVAL,
      f: [rack, at("/obj/item/claim_flag/lizard", 0, 0), "/obj/item/claim_flag/lizard", at("/obj/item/flashlight/lantern", -8, -4)],
      j: [rack, "/obj/item/tank/jetpack/oxygen", ...many("/obj/item/tank/internals/oxygen", 2), ...many("/obj/item/clothing/mask/breath", 2)],
      P: PILLAR,
      B: BRAZIER,
      S: SPEARS,
    },
    3, 21, "the gallery",
    "   S ss e j c B b P   P b B c f e ss S   ",
    "a                                        ",
  );
  // ---- the bone-menders ----
  put(
    {
      H: HIDES,
      O: "/obj/structure/table/optable",
      C: o("/obj/machinery/computer/operating", { dir: EAST }),
      T: [table, at("/obj/item/storage/backpack/duffelbag/med/surgery", 0, 4), "/obj/item/clothing/mask/surgical"],
      L: LAMP,
      S: o("/obj/machinery/sleeper", { dir: WEST }),
      r: ["/obj/structure/bed/roller", "/obj/item/bedsheet/medical"],
      B: "/obj/machinery/stasis",
      I: "/obj/machinery/iv_drip",
      d: "/obj/machinery/chem_dispenser",
      m: "/obj/machinery/chem_master",
      l: locker("bone-menders' chest", A.medical, "med", ...many("/obj/item/storage/firstaid/regular", 2), "/obj/item/storage/firstaid/brute", "/obj/item/storage/firstaid/fire", "/obj/item/storage/firstaid/toxin", "/obj/item/storage/firstaid/o2", "/obj/item/defibrillator/loaded", ...many("/obj/item/healthanalyzer", 2)),
      F: [named("/obj/structure/closet/crate/freezer", "blood, cold-blooded"), ...many("/obj/item/reagent_containers/blood/lizard", 5)],
      t: [table, at("/obj/item/reagent_containers/glass/bottle/epinephrine", -7, 6), at("/obj/item/reagent_containers/glass/bottle/charcoal", 0, 6), at("/obj/item/stack/medical/gauze", 6, -2), paper("bone-mender's teaching", "Bones first: they are what the rest hangs on.<br>Then blood. <b>Ours is in the cold chest.</b> The warm kind will not do, and neither will theirs in us.<br>Then the tail. It grows back. Tell them so before they ask.<br><br>A patient under the lamp heals faster. This is not in the company's books. The company's patients are the wrong temperature.")],
      M: start("surgeon"),
      s: stool,
    },
    1, 24, "the bone-menders' tent",
    "CO  H mdtl",
    "TL  H M  F",
    "HH HH   B ",
    "I       Ss",
    "rrM L   SI",
  );
  // ---- the galley ----
  const pane = (dir: number) => o("/obj/structure/window/reinforced", { dir });
  put(
    {
      f: ["/obj/structure/closet/secure_closet/freezer/meat/open", ...many("/obj/item/reagent_containers/food/snacks/meat/slab", 6), ...many("/obj/item/reagent_containers/food/snacks/meat/slab/goliath", 3)],
      F: ["/obj/structure/closet/secure_closet/freezer/fridge/open"],
      M: MEAT,
      k: "/obj/structure/kitchenspike",
      g: "/obj/machinery/processor",
      w: [table, "/obj/machinery/microwave"],
      c: [table, at("/obj/item/kitchen/knife/butcher", -6, 2), at("/obj/item/kitchen/rollingpin", 5, 4), at("/obj/item/reagent_containers/food/condiment/saltshaker", 9, -6)],
      C: [table, at("/obj/item/reagent_containers/glass/bowl", -5, 4), at("/obj/item/reagent_containers/food/snacks/egg", 6, 0), paper("galley rule", "The hens have names. This is why there is also meat in the cold chest.<br>Whoever eats the last of the stew washes the pot.<br>The company's ration bars are for emergencies. An emergency is when there is nothing else, <b>including the boot</b>.")],
      D: "/obj/machinery/deepfryer",
      "1": [pane(NORTH), "/mob/living/simple_animal/chicken", "/obj/item/reagent_containers/food/snacks/grown/wheat"],
      "2": o("/obj/machinery/door/window/northleft", { name: "hen pen" }),
      "3": [pane(NORTH), pane(EAST), "/mob/living/simple_animal/chicken"],
      "4": ["/mob/living/simple_animal/chicken", "/obj/item/reagent_containers/food/snacks/egg"],
      "5": ["/mob/living/simple_animal/chick"],
      "6": [pane(EAST), named("/obj/structure/reagent_dispensers/watertank", "hens' water")],
      h: start("hand"),
    },
    12, 24, "the galley",
    "fF    M",
    "   cC M",
    "    h  ",
    "123   w",
    "456kgDc",
  );
  // ---- the hold ----
  put(
    {
      R: o(FR.REQUISITIONS, { dir: SOUTH }),
      C: o(FR.CONTRACTS, { dir: SOUTH }),
      o: FR.CARGO_PAD,
      q: start("quartermaster"),
      l: locker("Hoard-Keeper's locker", A.stores, "qm", ...flags(2), "/obj/item/gps/mining", "/obj/item/clipboard", "/obj/item/hand_labeler", "/obj/item/stack/spacecash/c200", "/obj/item/megaphone/cargo"),
      1: [named("/obj/structure/closet/crate/large", "building stock"), ...many("/obj/item/stack/sheet/metal/fifty", 3), ...many("/obj/item/stack/sheet/glass/fifty", 2), "/obj/item/stack/sheet/plasteel/twenty", "/obj/item/stack/rods/fifty"],
      2: [named("/obj/structure/closet/crate/large", "timber, from the second world"), ...many("/obj/item/stack/sheet/mineral/wood/fifty", 2), ...many("/obj/item/stack/sheet/animalhide/goliath_hide", 3)],
      3: crate("landing stores", ...many("/obj/item/storage/box/survival", 4), ...many("/obj/item/flashlight/flare", 4), ...many("/obj/item/gps", 2), "/obj/item/storage/firstaid/regular"),
      4: "/obj/structure/ore_box",
      5: [rack, at("/obj/item/pickaxe", -4, 2), at("/obj/item/pickaxe", 4, 2), "/obj/item/shovel", ...many("/obj/item/storage/bag/ore", 2), "/obj/item/mining_scanner"],
      6: "/obj/structure/reagent_dispensers/watertank",
      7: "/obj/structure/reagent_dispensers/fueltank",
      8: [`${FR.SHELL_RACK}/slug`],
      9: ["/obj/vehicle/ridden/atv", "/obj/item/key"],
      g: [named("/obj/structure/closet/crate/goldcrate", "the hoard", "It is traditional for a ship to have one. This one is mostly for show, and mostly gold."), o("/obj/item/stack/sheet/mineral/gold", { amount: 10 }), o("/obj/item/stack/sheet/mineral/silver", { amount: 10 }), "/obj/item/coin/gold", "/obj/item/coin/gold"],
      t: [table, at("/obj/item/clipboard", -6, 4), at("/obj/item/storage/toolbox/mechanical", 5, 4), paper("tally of the hoard", "Standards: eight and spares. <b>Count them back in.</b> The colonists' look good over a fire and I do not want to hear that ours do.<br>Pad: keep it clear. What is on it when the order lands is under the order.<br>The rover does not like sand.<br>The gold is counted every week by me and every night by somebody else. I know who you are.")],
      e: crate("power fittings", ...many("/obj/item/stack/cable_coil", 3), ...many("/obj/item/stock_parts/cell/high", 2), "/obj/item/electronics/apc", "/obj/item/electronics/airalarm", "/obj/item/storage/box/lights/mixed"),
      s: crate("seeds and soil", "/obj/item/seeds/wheat", "/obj/item/seeds/potato", "/obj/item/seeds/tomato", ...many("/obj/item/cultivator", 1), "/obj/item/reagent_containers/glass/bucket", "/obj/item/shovel/spade"),
      h: start("hand"),
      b: `${FR.SHELL_RACK}/breacher`,
      w: [named("/obj/structure/closet/crate/large", "trade goods"), ...many("/obj/item/stack/sheet/animalhide/goliath_hide", 3), ...many("/obj/item/reagent_containers/food/drinks/bottle/lizardwine", 4)],
      m: [named("/obj/structure/closet/crate/medical", "menders' reserve"), "/obj/item/storage/firstaid/regular", "/obj/item/storage/firstaid/brute", "/obj/item/storage/firstaid/fire", ...many("/obj/item/stack/medical/gauze", 2)],
      k: crate("standards of the ninth noon", ...flags(8)),
      c: [named("/obj/structure/closet/crate/critter", "snare crate"), ...many("/obj/item/restraints/legcuffs/beartrap", 2), ...many("/obj/item/restraints/legcuffs/bola", 2)],
      v: [named("/obj/structure/closet/crate/engineering", "ship's plasma"), o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 })],
    },
    20, 24, "the hold",
    "12     tRC l5g8",
    "3      oooq  h ",
    "e      ooo  w 4",
    "s  h   ooo  m94",
    "67    8b    kcv",
  );
  // ---- the hatchlings' nests ----
  put(
    {
      n: [NEST, start("hand")],
      N: NEST,
      m: `${NEST}/green`,
      a: [`${NEST}/green`, FR.CREW_ARRIVAL],
      E: CLUTCH,
      L: LAMP,
      s: stool,
      R: RUG,
      t: [named(wood, "low table"), at("/obj/item/toy/cards/deck", -6, 2), at("/obj/item/reagent_containers/food/drinks/trophy/bronze_cup", 7, 4), at("/obj/item/toy/plush/carpplushie", 0, 8)],
      w: ["/obj/structure/closet/cabinet", ...many("/obj/item/clothing/under/lizard_crew", 2), ...many("/obj/item/clothing/suit/hooded/cloak/goliath", 2)],
      c: chest("hatchlings' sea chest", ...many("/obj/item/flashlight/lantern", 2), "/obj/item/instrument/harmonica", "/obj/item/storage/box/matches", "/obj/item/clothing/accessory/talisman"),
      C: chest("hatchlings' sea chest", "/obj/item/toy/figure/assistant", "/obj/item/lighter", paper("letter home, third try", "Clutch-mother,<br><br>The ship is very big and I have polished all of it.<br>There is a sun here that is nobody's. At dinner the captain said it might be ours, and everybody beat the tables, and I did too, but quietly I thought: what if it likes being nobody's?<br><br>I am eating well. I turned the eggs twice today. Tell everyone I am very brave."), "/obj/item/pen"),
      p: cactus,
      d: "/obj/structure/dresser",
    },
    36, 24, "the nests",
    "ncN  wn m ",
    "          ",
    "n R   st a",
    "   L L    ",
    "Cnp E  dnm",
  );
  // ---- the forge ----
  put(
    {
      A: "/obj/machinery/portable_atmospherics/canister/air",
      O: "/obj/machinery/portable_atmospherics/canister/oxygen",
      u: "/obj/machinery/portable_atmospherics/scrubber",
      v: "/obj/machinery/portable_atmospherics/pump",
      R: o(FR.REACTOR, { name: "the Small Noon", desc: "The ship's reactor. The forge calls it the Small Noon, bows to it going on watch, and swears at it coming off." }),
      S: FR.SHIELD_GENERATOR,
      E: o(FR.ENGINEERING, { dir: NORTH }),
      P: o("/obj/machinery/computer/station_alert", { dir: NORTH }),
      1: [seat(SOUTH, "Forge-Elder's seat"), start("chief")],
      2: seat(SOUTH, "watch seat"),
      F: FORGE,
      N: ANVIL,
      q: QUENCH,
      a: "/obj/machinery/autolathe",
      b: [rack, "/obj/item/stack/sheet/metal/fifty", at("/obj/item/twohanded/spear", 5, 0), at("/obj/item/hatchet", -6, 2)],
      k: locker("Forge-Elder's locker", A.engineering, "eng", "/obj/item/storage/belt/utility/full", "/obj/item/clothing/suit/space/hardsuit/engine", "/obj/item/clothing/shoes/magboots", "/obj/item/construction/rcd/loaded", "/obj/item/clothing/glasses/meson/engine"),
      l: locker("forge stores", A.engineering, "eng", ...many("/obj/item/storage/toolbox/mechanical", 2), "/obj/item/storage/toolbox/electrical", ...many("/obj/item/clothing/gloves/color/yellow", 2), ...many("/obj/item/clothing/head/welding", 2), ...many("/obj/item/weldingtool/largetank", 2), ...many("/obj/item/stack/cable_coil", 2)),
      f: [rack, o("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), ...many("/obj/item/tank/internals/plasma/full", 2), "/obj/item/wrench"],
      t: [table, at("/obj/item/multitool", -7, 4), at("/obj/item/t_scanner", 7, 4), paper("forge standing orders", "<b>The Small Noon</b> lights the ship first. What is over goes where the station says: engines, shields, guns, dish. It will not feed all four at once, and neither would you.<br><br><b>In a fight:</b> shields until the Thunder-Keeper shouts, then guns.<br><b>Running:</b> engines, and no shame in it.<br><br><b>Fuel</b> is plasma, a port in each engine room, two to a side. Lifting off a world costs three times what leaving a dock does.<br><b>The hearth is not to be connected to the plasma main.</b> Again.")],
      g: start("engineer"),
      w: "/obj/structure/reagent_dispensers/watertank",
      x: "/obj/structure/closet/radiation",
    },
    14, 30, "the forge",
    "AOu kl      t  Fqa ",
    "                   ",
    " g       R   S  N g",
    "f     x 1 2     b f",
    "     vt E P wb     ",
  );
  // ---- the engine rooms ----
  const engine: Record<string, Mark> = {
    X: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
    T: "/obj/machinery/portable_atmospherics/canister/toxins",
    r: [rack, ...many("/obj/item/tank/internals/plasma/full", 2), "/obj/item/wrench", "/obj/item/analyzer"],
    e: [rack, at("/obj/item/extinguisher", -4, 0), at("/obj/item/extinguisher", 4, 0), "/obj/item/clothing/head/hardhat/red"],
    x: "/obj/structure/closet/firecloset",
    f: "/obj/structure/reagent_dispensers/fueltank",
    s: spacesuit,
    g: named("/obj/machinery/power/port_gen/pacman", "the Smaller Noon", "A generator, for the day the Small Noon goes out. It is kept fuelled, and nobody says why out loud."),
    h: "/obj/machinery/space_heater",
    c: crate("spare parts", ...many("/obj/item/stack/rods/fifty", 1), "/obj/item/stack/sheet/plasteel/twenty", "/obj/item/stack/cable_coil"),
  };
  put(engine, 4, 30, "the port engine room", "rTT ex sf", "         ", "   g   cc", "cX   X   ");
  put(engine, 34, 30, "the starboard engine room", "fs xe TTr", "         ", "cc   h   ", "   X   Xc");

  // ================= what hangs on her walls =================
  const sign = (type: string, side?: number) => mount(type, "sign", undefined, side);
  const fittings = (side: number): Record<string, Mount | Mount[]> => ({
    L: light(side),
    l: bulb(side),
    A: mount("/obj/machinery/airalarm/all_access", "alarm", undefined, side),
    F: mount("/obj/machinery/firealarm", "fire", undefined, side),
    P: mount("/obj/machinery/power/apc", "apc", undefined, side),
    X: mount("/obj/structure/extinguisher_cabinet", "cabinet", undefined, side),
    I: mount("/obj/item/radio/intercom", "intercom", { name: "ship's intercom" }, side),
    B: sign(BANNER, side),
    K: sign(SKULL, side),
    H: sign(HORNS, side),
    J: sign(JAW, side),
    D: sign(DIAL, side),
    1: sign(TAPESTRY, side),
    2: sign(TAPESTRY_2, side),
    b: sign(BELL, side),
    V: sign("/obj/structure/sign/warning/vacuum/external", side),
    f: sign("/obj/structure/sign/warning/fire", side),
    Z: sign("/obj/structure/sign/warning/electricshock", side),
    R: sign("/obj/structure/sign/warning/radiation", side),
    S: sign("/obj/structure/sign/warning/securearea", side),
    k: mount("/obj/structure/sink/kitchen", "sink", { name: "galley sink" }, side),
    s: mount("/obj/structure/sink", "sink", undefined, side),
    W: mount("/obj/machinery/vending/wallmed", "mirror", undefined, side),
    m: mount("/obj/structure/mirror", "mirror", undefined, side),
  });
  D.hang(fittings(NORTH), spots({
    L: "9,8 13,8 33,8 37,8 19,11 27,11 9,13 13,13 33,13 37,13 11,17 33,17 37,17 8,21 14,21 19,21 27,21 32,21 38,21 4,24 9,24 14,24 21,24 26,24 32,24 38,24 43,24 17,30 27,30 7,30 39,30",
    l: "2,12 44,12",
    A: "12,8 32,8 20,11 12,13 38,13 13,17 34,17 4,12 5,24 13,24 25,24 41,24 18,30 11,21",
    F: "14,8 35,8 26,11 8,13 34,13 10,17 36,17 7,24 17,24 29,24 42,24 21,30 35,21",
    P: "18,11 15,13 31,13 14,17 32,17 10,24 12,24 20,24 37,24 16,30",
    X: "7,8 24,30 36,21 34,24",
    I: "38,8 21,11 28,30 16,24",
    B: "22,11 24,11 8,17 35,17 21,21 25,21 8,24 27,24",
    D: "10,8", K: "35,13 39,13", H: "36,8", J: "34,8",
    1: "10,13 30,24 16,21 29,21", 2: "11,13 31,24 17,21 30,21",
    b: "28,11", V: "4,21 42,21", f: "30,30", Z: "20,30", R: "22,30",
  }), "the fittings on north walls");
  D.hang(fittings(SOUTH), spots({
    L: "18,9 28,9 9,11 36,11 18,19 28,19 9,15 13,15 33,15 36,15 9,19 13,19 33,19 38,19 11,22 29,22 35,22 3,28 8,28 16,28 22,28 32,28 38,28 43,28 16,33 30,33",
    l: "13,6 33,6 10,33 36,33",
    A: "27,9", F: "25,9", P: "19,9 14,11 32,11", I: "29,9", X: "15,33",
    B: "26,19 20,19 28,22 18,22", K: "39,15", H: "31,15 37,15", J: "38,15",
    b: "2,19 44,19", s: "7,28", k: "17,28", m: "42,28", D: "25,28 11,15", S: "37,19", Z: "18,33", W: "10,28",
  }), "the fittings on south walls");
  D.hang(fittings(WEST), spots({ P: "41,17", A: "41,15", L: "41,13 19,34", l: "4,31 17,6", F: "41,16 13,3", B: "17,13 17,16", V: "3,22", K: "1,24" }), "the fittings on west walls");
  D.hang(fittings(EAST), spots({ P: "5,18", A: "33,4", L: "5,14 27,34", l: "42,31 29,6", F: "5,16", B: "29,13 29,16", V: "43,22", W: "10,26", X: "29,8" }), "the fittings on east walls");

  // ================= the marks on her decks =================
  const BOT = "/obj/effect/turf_decal/bot";
  D.stripes("s", room(27, 25, "sss", "sss", "sss"));
  D.stripes("s", spots({ s: "1,14 1,16 1,18 45,14 45,16 45,18 14,1 4,12 42,12" }), "red");
  D.stripes("s", spots({ s: "1,21 45,21" }));
  D.stripes("s", spots({ s: "5,33 9,33 37,33 41,33 23,32 27,32" }));
  D.decal("b", spots({ b: "20,24 21,24 20,25 20,26 20,27 20,28 21,28 34,26 34,27 33,27 34,24 5,30 6,30 40,30 41,30 14,30 15,30 16,30" }), BOT);
  D.decal("d", spots({ d: "2,14 2,16 2,18" }), "/obj/effect/turf_decal/arrows", { dir: WEST });
  D.decal("d", spots({ d: "44,14 44,16 44,18" }), "/obj/effect/turf_decal/arrows", { dir: EAST });
  D.decal("d", spots({ d: "22,24 23,24 24,24" }), "/obj/effect/turf_decal/arrows", { dir: SOUTH });
  D.decal("d", spots({ d: "4,21 42,21" }), "/obj/effect/turf_decal/loading_area", { dir: EAST });

  // ================= her power: the reactor, a trunk up her middle, and a breaker to a deck =================
  D.cables(
    new Lines().v(23, 9, 32).h(19, 23, 9).h(14, 23, 11).h(23, 32, 11).h(15, 23, 13).h(23, 31, 13).h(14, 23, 17).h(23, 32, 17).h(5, 14, 18).h(32, 41, 17).h(10, 23, 24).h(23, 37, 24).h(16, 23, 30).rows(),
  );

  // ================= her air =================
  const VENT = "/obj/machinery/atmospherics/components/unary/vent_pump/on";
  const SCRUBBER = "/obj/machinery/atmospherics/components/unary/vent_scrubber/on/layer1";
  // The plant, in plain sight: two tanks and a port on a header, and the pump that lifts it into the main
  D.pipes(new Lines().h(15, 18, 32).end("T", [16, 33], [17, 33]).end("C", [18, 33]).rows(), { T: "/obj/machinery/atmospherics/components/unary/tank/air", C: "/obj/machinery/atmospherics/components/unary/portables_connector/visible" }, { visible: true });
  D.put(18, 32, "/obj/machinery/meter");
  D.put(19, 32, o("/obj/machinery/atmospherics/components/binary/pump/on", { dir: EAST, name: "air plant to main" }));
  // The supply main goes up the port side of her middle, with a branch to a deck
  D.pipes(
    new Lines()
      .h(20, 22, 32).v(22, 5, 31)
      .h(15, 21, 5).h(23, 31, 5)
      .h(13, 21, 9).h(23, 33, 9)
      .h(12, 21, 14).h(23, 34, 14)
      .h(5, 21, 18).h(23, 41, 18)
      .h(10, 21, 21).h(23, 36, 21)
      .h(7, 21, 25).h(23, 39, 25)
      .h(9, 21, 31).h(23, 36, 31)
      .end("v", [14, 5], [32, 5], [22, 4], [12, 9], [34, 9], [11, 14], [35, 14], [21, 12], [27, 19], [4, 18], [42, 18], [9, 17], [35, 19], [9, 21], [37, 21], [6, 25], [15, 26], [25, 26], [32, 26], [40, 25], [8, 31], [37, 31], [18, 30], [29, 32])
      .rows(),
    { v: VENT },
  );
  // The waste main comes back down the starboard side, on the lower layer so that the two may cross
  const before = new Set<unknown>();
  for (const list of D.g.objs.values()) for (const a of list) before.add(a);
  D.pipes(
    new Lines()
      .v(24, 6, 33).h(11, 23, 33).v(11, 34, 34)
      .h(15, 23, 6).h(25, 31, 6)
      .h(13, 23, 10).h(25, 33, 10)
      .h(12, 23, 15).h(25, 34, 15)
      .h(5, 23, 19).h(25, 41, 19)
      .h(14, 23, 22).h(25, 32, 22)
      .h(5, 23, 27).h(25, 41, 27)
      .h(25, 37, 33)
      .end("s", [14, 6], [32, 6], [24, 5], [12, 10], [34, 10], [11, 15], [35, 15], [19, 18], [26, 18], [4, 19], [42, 19], [12, 18], [37, 18], [13, 22], [33, 22], [4, 27], [7, 26], [17, 26], [31, 28], [42, 27], [10, 33], [38, 33], [20, 34], [30, 32])
      .end("O", [11, 35])
      .rows(),
    { s: SCRUBBER, O: "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer1" },
    { colour: "scrubbers" },
  );
  for (const list of D.g.objs.values()) for (const a of list) if (!before.has(a) && a.type.startsWith("/obj/machinery/atmospherics/pipe/")) a.type += "/layer1";

  // The Small Noon's keep, the star-reader's bench, and the ship's voice
  D.put(21, 30, o(FR.COOLANT_TANK, { name: "the Cold Sister", desc: "The coolant tank. The forge says the Small Noon would burn the ship down for the asking, and that this is who tells it no." })).put(20, 30, at(FR.COOLANT_DRUM, -4, 0), at(FR.COOLANT_DRUM, 6, -4)).put(25, 30, FR.ROD_RACK);
  D.put(10, 8, o(FR.ASSAY_BENCH, { name: "star-reader's bench", desc: "Lenses in bronze, and a dish for whatever is to be asked. It answers questions, if they are the right ones." })).put(18, 4, FR.SIGNAL_RACK);
  // The original's own science and medicine, for whoever knows how: research, and people grown again
  D.put(22, 28, "/obj/machinery/rnd/production/circuit_imprinter").put(24, 28, "/obj/machinery/rnd/production/protolathe").put(25, 28, o("/obj/machinery/computer/rdconsole/core", { name: "artificer's console", dir: NORTH })).put(25, 27, "/obj/machinery/rnd/destructive_analyzer").put(17, 30, o("/obj/machinery/rnd/server", { name: "memory chest", desc: "It hums, and is warm on top. A hatchling has scratched a face on it." }));
  D.put(26, 9, o(FR.CREW_START, { post: "mind" })).put(27, 30, "/obj/machinery/recharge_station", o(FR.CREW_START, { post: "unit" }));
  D.put(6, 28, o("/obj/machinery/clonepod", { name: "second egg", desc: "Nobody aboard likes the name, and nobody has thought of a better one." })).put(7, 28, o("/obj/machinery/computer/cloning", { name: "second hatching console", dir: NORTH })).put(8, 28, "/obj/machinery/dna_scannernew").put(8, 27, o("/obj/machinery/computer/scan_consolenew", { name: "bloodline console", dir: WEST }));
  return D.toMap();
}
SHIP_TEMPLATES[ID] = ninthNoon;
