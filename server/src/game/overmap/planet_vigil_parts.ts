// What the Vigil is made of (a departure, docs/2026-12-21-frontier.md): the dark outside her, her decks and walls,
// what a hundred generations of people left standing about in her, and the areas that say which of her rooms still hold
// air. The sprites are drawn by tools/scripts/art/make_space_vigil_icons.py into icons/vm/space/vigil*.
//
// Outside is space, and it behaves as space does: no weight, no air, and whoever steps off drifts until they meet
// something. Nobody is lost by it, though. The wreck has a pull of its own, and whatever nears the edge of its
// neighbourhood is turned round and sent back. Everything with a floor has weight, the walks between the hulls too.
import type { Overlay } from "@vmstation/shared";
import { dirTo } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { spaceIconState } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { MineralDoor } from "../objects/furniture";
import { Living } from "../mobs/living";
import { Floor, Space } from "../turfs/turfs";
import { A, planetAreas, RUIN_SOUNDS } from "./planet_parts";

const sheet = (n: string) => `icons/vm/space/vigil${n}`;
export const ICON = sheet("");
export const FLOORS = sheet("_floor");
export const BIGS = sheet("_big");
const T = (path: string) => ({ $type: path });

/** What the survey calls her air */
export const VIGIL_AIR = "n2=0;TEMP=2.7";
const NOTHING = "TEMP=2.7";
const KEPT = "o2=22;n2=82;TEMP=289";

// ================= outside =================
export const VOID = "/turf/open/space/vigil";
defineType(VOID, "/turf/open/space", { name: "space", desc: "The Lantern on one side of it and nothing at all on the other.", baseturfs: T(VOID) });
/** How near the end of the map a drifting thing is sent back */
const TURN_BACK = 4;
const TURNED = [
  "The wreck has a little weight of its own, after all this time, and it has decided that you are part of it. You begin, very slowly, to fall back.",
  "You drift out as far as the last of the wreckage, and stop, and start to come back. She doesn't lose people easily.",
];
class VigilVoid extends Space {
  override type = VOID;
  override entered(AM: Movable, old: Atom | null) {
    super.entered(AM, old);
    if (AM.loc !== this) return;
    const x = this.x <= TURN_BACK ? 1 : this.x > SIZE - TURN_BACK ? -1 : 0;
    const y = this.y <= TURN_BACK ? 1 : this.y > SIZE - TURN_BACK ? -1 : 0;
    if (!x && !y) return;
    // Back towards the middle, once this step is over
    const back = dirTo(this.x, this.y, this.x + x, this.y + y);
    AM.addTimer(() => {
      if (AM.loc !== this) return;
      AM.newtonianMove(back);
      if (AM instanceof Living && AM.client) AM.toChat(`<span class='notice'><i>${TURNED[(this.x + this.y) % TURNED.length]}</i></span>`);
    }, 2);
  }
}
registerType(VOID, VigilVoid);
export const SIZE = 140;

// ================= decks =================
const DECK = "/turf/open/floor/planetary/vigil";
defineType(DECK, "/turf/open/floor/plating/beach", { name: "deck", desc: "Deck.", icon: FLOORS, iconState: "deck0", initialGasMix: NOTHING, planetaryAtmos: true, baseturfs: T(VOID), footstep: "plating", barefootstep: "hardbarefoot", clawfootstep: "hardclaw", heavyfootstep: "heavy" });
class VigilDeck extends Floor {
  override type = DECK;
  override breakTile() {}
  override burnTile() {}
}
registerType(DECK, VigilDeck);
/** How many ways each deck is drawn: its state, and the number */
export const LOOKS: Record<string, [string, number]> = {};
/** Each comes twice: open to the dark, and in a room that still has its air */
function deck(id: string, n: number, name: string, desc: string, vars: Record<string, unknown> = {}): string {
  const t = `${DECK}/${id}`;
  defineType(t, DECK, { name, desc, iconState: `${id}0`, ...vars });
  defineType(`${t}/kept`, t, { initialGasMix: KEPT, planetaryAtmos: false });
  LOOKS[t] = LOOKS[`${t}/kept`] = [id, n];
  return t;
}
/** The same floor where there is air */
export const kept = (t: string) => (t.endsWith("/kept") ? t : `${t}/kept`);
export const PLATE = deck("deck", 4, "deck plate", "Blue enamel on steel, worn through to the metal down the middle by a great many people walking the same way for a very long time.");
export const STREET = deck("brick", 4, "street brick", "Real brick, thumbprints and all. Somebody aboard thought a street ought to have bricks, and somebody else must have agreed to carry the weight.");
export const MAT = deck("mat", 3, "woven matting", "Rushes, dyed and woven. It has been mended so often that there may be none of the first one left.", { footstep: "carpet", barefootstep: "carpetbarefoot" });
export const TILE = deck("tile", 3, "glazed tile", "Pale green tile, easy to wash. The grout is very clean.", { footstep: "floor" });
export const BOARDS = deck("board", 3, "apple-wood boards", "Boards, on a ship. Every one of them came out of the orchard, when a tree was done with it.", { footstep: "wood", barefootstep: "woodbarefoot" });
export const STARS = deck("star", 4, "watch deck", "Dark enamel with the stars let into it in white metal, as they stood on the first night. They have moved a little since. The stars, not the metal.", { footstep: "floor" });
export const GRATE = deck("grate", 2, "engine grating", "You can see the keel through it, a long way down, and frost on the keel.");
export const HOLDFLOOR = deck("hold", 2, "hold deck", "Two inches thick, and dished where the heavy things stood.");
export const SOIL = deck("soil", 3, "soil", "Black soil, deep enough to put your arm in. It was the first thing they brought aboard.", { footstep: "sand" });
export const GRASS = deck("grass", 3, "grass", "Grass, cropped short by something.", { footstep: "grass", barefootstep: "grass" });
export const DEADGRASS = deck("deadgrass", 3, "frozen grass", "It froze standing up. It rings, very faintly, when you walk through it.", { footstep: "grass" });
export const SKIN = deck("skin", 5, "outer hull", "Bone-white plate, pitted all over by dust. You are standing on the outside of her.");
export const BUCKLED = deck("buckled", 4, "buckled plate", "It was a floor. It has been thinking about being something else.");
export const POND = deck("pond", 1, "pond", "Clear, cold, and up to your knee. There are frogs in it, and opinions about you.", { slowdown: 1, footstep: "water", barefootstep: "water" });
export const KEELSTONE = deck("stone", 2, "black stone", "One black slab, laid into her keel before there was any more of her. There is a line of light in it as fine as a hair.");
export const BARGE = deck("barge", 4, "barge deck", "Checker plate, red lead and old chewing tobacco. After the Vigil it is a comfort.");
/** A walk across the open: the dark, with something laid over it (the decal), and weight enough to stand on */
export const SPAN = `${DECK}/span`;
defineType(SPAN, DECK, { name: "walk", desc: "It gives a little. Beyond it on both sides is a very great deal of nothing.", icon: "icons/turf/space", iconState: "0" });
class VigilSpan extends VigilDeck {
  override type = SPAN;
  override initialize() {
    super.initialize();
    this.iconState = spaceIconState(this);
    this.plane = -95;
    this.layer = 1.8;
  }
}
registerType(SPAN, VigilSpan);

// ================= walls =================
const WALLS = "/turf/closed/wall/mineral/titanium/vigil";
const wall = (id: string, name: string, desc: string, vars: Record<string, unknown> = {}) => {
  const t = `${WALLS}_${id}`;
  defineType(t, "/turf/closed/wall/mineral/titanium", { name, desc, icon: sheet(`_wall_${id}`), iconState: "whole", smooth: 1, canSmoothWith: ["hull", "inner", "glass"].map((k) => T(`${WALLS}_${k}`)), baseturfs: T(PLATE), initialGasMix: NOTHING, ...vars });
  return t;
};
export const HULL = wall("hull", "hull", "Bone-white plate over ribs as thick as a leg. No two plates are quite the same white: she was patched for longer than most nations last.", { hardness: 20, slicingDuration: 300 });
export const INNER = wall("inner", "bulkhead", "Blue enamel, with a rail along it at the height of your hand. The rail is worn to a waist. Whoever they were, their hands were where yours are.");
export const GLASS = wall("glass", "dome glass", "Glass a hand thick, in white ribs. There are fingerprints all along it at the height of a small child.", { opacity: false, hardness: 20 });
export const BARGEWALL = wall("barge", "deckhouse wall", "Red lead over rust over red lead. Somebody has scratched a height chart into it, for a dog.", { canSmoothWith: [T(`${WALLS}_barge`)] });
/** Between the hulls, where nobody went but the lagging gang */
export const HOLLOW = "/turf/closed/indestructible/vigil_hollow";
defineType(HOLLOW, "/turf/closed/indestructible", { name: "between the hulls", desc: "Ribs, lagging, pipes and dark. The lagging gang went in there on their stomachs, by the look of it, and signed their names.", icon: sheet("_hollow"), iconState: "hollow_0_0", initialGasMix: NOTHING });

// ================= areas =================
planetAreas("vigil", "The Vigil", ["sound/ambience/ambispace.ogg", "sound/ambience/ambispace2.ogg", "sound/ambience/ambimystery.ogg"], ["sound/ambience/ambinice.ogg", "sound/ambience/shipambience.ogg"]);
export const OUT = A("vigil");
export const DEAD = `${OUT}/ruin`;
export const KEPTAREA = `${OUT}/building`;
// It is dark in her: what can be seen indoors is what something shines on. Outside there is the Lantern
defineType(DEAD, OUT, { name: "The Vigil", outdoors: false, dynamicLighting: 1, ambientsounds: [...RUIN_SOUNDS, "sound/ambience/shipambience.ogg", "sound/vm/space/hull_groan.ogg"] });
defineType(KEPTAREA, OUT, { name: "The Vigil, where there is air", outdoors: false, dynamicLighting: 1, requiresPower: false, alwaysUnpowered: false, powerEnviron: true, powerEquip: true, powerLight: true, ambientsounds: ["sound/ambience/shipambience.ogg", "sound/ambience/ambinice.ogg"] });
const area = (id: string, name: string, parent: string, vars: Record<string, unknown> = {}) => {
  defineType(`${parent}/${id}`, parent, { name, ...vars });
  return `${parent}/${id}`;
};
const HOLY = { ambientsounds: ["sound/ambience/ambiholy.ogg", "sound/ambience/ambiholy2.ogg", "sound/ambience/ambimystery.ogg"] };
export const BOW = area("bow", "The Vigil, forward", DEAD);
export const WATCH = area("watch", "The Watch Room", DEAD, HOLY);
export const CHAPEL = area("chapel", "The Chapel of the Watch", DEAD, HOLY);
export const RING = area("ring", "The Vigil, the Street", DEAD);
export const THEATRE = area("theatre", "The Playhouse", DEAD, { ambientsounds: ["sound/ambience/ambimo1.ogg", "sound/ambience/ambimystery.ogg"] });
export const STERN = area("stern", "The Vigil, aft", DEAD);
export const REACTOR = area("reactor", "The Reactor Hall", DEAD, { ambientsounds: ["sound/ambience/ambifailure.ogg", "sound/vm/space/hull_groan.ogg", "sound/ambience/ambiruin5.ogg"] });
export const HOLD = area("hold", "The Hold", DEAD, { ambientsounds: ["sound/ambience/ambidanger.ogg", "sound/ambience/ambidanger2.ogg", "sound/vm/space/hull_groan.ogg"] });
export const ORCHARD = area("orchard", "The Orchard", KEPTAREA);
export const KEPTROOM = area("room", "The Vigil, a room with air", KEPTAREA);
export const CABIN = area("barge", "The barge Fair Shares", KEPTAREA, { ambientsounds: ["sound/ambience/shipambience.ogg"] });

// ================= what is painted on, or lies on nothing =================
export const PAINT = sheet("_paint");
/** How many tiles wide each of those pictures is */
export const PAINTED: Record<string, number> = { orrery: 13, seal: 9 };
export const DECAL = "/obj/effect/turf_decal/vigil";
defineType(DECAL, "/obj/effect/turf_decal", { icon: FLOORS, iconState: "dust0" });
/** Things adrift, and things hung overhead: they belong to no deck */
const ALOFT = "/obj/effect/abstract/vigil";
defineType(ALOFT, "/obj/effect/abstract", { name: "wreckage", anchored: true, density: false, layer: 3.1 });
const aloft = (id: string, name: string, desc: string, vars: Record<string, unknown>) => {
  defineType(`${ALOFT}/${id}`, ALOFT, { name, desc, iconState: id, ...vars });
  return `${ALOFT}/${id}`;
};
const DRIFT_WORDS: [string, string][] = [
  ["drifting chair", "A kitchen chair, turning over once every four minutes."],
  ["drifting plate", "Hull plate, with half of a painted number on it."],
  ["drifting book", "It is open. The pages are standing straight out. You can't reach it, and it would be rude."],
  ["drifting apples", "Eleven apples, frozen, in something very like an orbit."],
  ["drifting glove", "A pressure glove. It is waving, but then so would you be."],
  ["drifting pipe", "A length of pipe with the valve still shut. Conscientious."],
  ["drifting kettle", "Its lid is keeping it company, a yard away."],
  ["drifting lamp", "A street lamp, whole, going somewhere at about the pace of a stroll."],
];
export const DRIFTING = DRIFT_WORDS.map(([n, d], i) => aloft(`drift${i}`, n, d, { icon: ICON }));
export const SHARDS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => aloft(`shard${i}`, "scraps", ["Hull plate, in flakes.", "Something's casing.", "Blue enamel.", "Hull plate.", "Part of a chair, or a door, or a horse.", "A bracket, still holding a bit of what it held.", "Hull plate, bent like a playing card.", "Bricks, in a loose sort of wall."][i], { icon: ICON, layer: 2.9 }));
export const CHUNKS = [0, 1, 2, 3].map((i) => aloft(`chunk${i}`, "wreckage", ["A piece of the hull the size of a house, with a window in it. The curtains are drawn.", "Ribs, with a little of her still on them.", "Plate, rolled up like a blind.", "Somebody's wall. The wallpaper is on the outside now."][i], { icon: BIGS, pixelX: -32, layer: 2.1 }));
export const NOZZLE = aloft("nozzle", "engine bell", "You could moor a cutter inside it. The bell is as bright as a new pan. Nothing has ever come out of it.", { icon: BIGS, pixelX: -32, layer: 3.4 });
export const LEAVES = aloft("leaves", "falling leaves", "A few leaves, coming down. There is a fan somewhere.", { icon: ICON, layer: 4.7, mouseOpacity: 0 });
export const PAPERSTARS = aloft("paperstars", "paper stars", "Cut from old log paper and hung on thread, by people with round-ended scissors.", { icon: ICON, layer: 4.7 });

// ================= what stands in her =================
export const PROP = "/obj/structure/vigil";
defineType(PROP, "/obj/structure", { name: "relic of the Vigil", icon: ICON, iconState: "table", anchored: true, density: false, maxIntegrity: 300, resistanceFlags: 64, top: null, big: null, section: "", says: "" });
export class VigilProp extends Structure {
  override type = PROP;
  /** The half of it drawn on the tile above */
  top: string | null = null;
  /** The large picture that stands on this tile and spreads over those beside and above it */
  big: string | null = null;
  /** Which part of the ship's wiring it hangs on */
  section = "";
  /** What is written on it */
  says = "";
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    if (this.big) return [{ icon: BIGS, state: this.big, px: -32, over: 4.8 }];
    return this.top ? [{ icon: ICON, state: this.top, py: 32, over: 4.6 }] : [];
  }
  override examine(user: Mob): string[] {
    const l = super.examine(user);
    if (this.says) l.push(`<i>${this.says}</i>`);
    return l;
  }
  /** The current has come back to its section */
  powered() {}
}
registerType(PROP, VigilProp);
const solid = { density: true };
export function prop(id: string, name: string, desc: string, vars: Record<string, unknown> = {}) {
  defineType(`${PROP}/${id}`, PROP, { name, desc, iconState: vars.big ? "blank" : id, ...vars });
  return `${PROP}/${id}`;
}
/** One that is two tiles high */
const tall = (id: string, name: string, desc: string, vars: Record<string, unknown> = {}) => prop(id, name, desc, { ...solid, top: `${id}_top`, ...vars });
export const glow = (range: number, power: number, color: string) => ({ lightRange: range, lightPower: power, lightColor: color });
export const AMBER = "#ffc070";
export const COLD = "#8fb8ff";
export const GREEN = "#7dffb0";
export const BULK = prop("blank", "ironwork", "Part of something larger.", { ...solid, mouseOpacity: 0 });

// ---- homes ----
export const TABLE = prop("table", "table", "Apple wood. There are rings on it from cups.", solid);
export const TABLE_LAID = prop("table_laid", "laid table", "Set for supper. The soup has frozen in the bowls with the spoons standing up in it.", solid);
export const TABLE_GAME = prop("table_game", "games table", "A game with black and white counters, left in the middle. White has it in three.", solid);
export const STOOL = prop("stool", "stool", "Three legs. The deck wasn't always level, then.");
export const ARMCHAIR = prop("armchair", "armchair", "It still has the shape of somebody in it.");
export const BUNK = tall("bunk", "bunks", "Two bunks, one over the other. The top one has a rope and a flag on it, and is a ship.", {});
export const BED = prop("bed", "bed", "Made. The corners are tucked in.");
export const CRADLE = prop("cradle", "cradle", "Empty. It would be a strange place to leave one, and nobody did.", solid);
export const SHELF = tall("shelf", "shelves", "Jars, string, a tin of buttons, a jug with no handle. Nobody throws a thing away when there's nowhere to throw it to.");
export const BOOKS = tall("books", "bookshelf", "Handmade books in handmade covers. Half of them are cookery and the other half are poems about weather.");
export const STOVE = tall("stove", "stove", "A small iron stove with a kettle on it. The kettle is full, and quite solid.");
export const WARDROBE = tall("wardrobe", "wardrobe", "Coats, in order of size. The smallest has been let down twice.");
export const CLOCK = tall("clock", "long clock", "It has stopped. They have all stopped, all over the ship, at eleven minutes past four.");
export const PLANT = prop("plant", "dead house plant", "It leans to where the lamp was.");
export const HORSE = prop("horse", "wooden horse", "On wheels. It has been painted by at least five generations, and none of them had seen one.");
export const LOOM = prop("loom", "sewing table", "Half a blue coat. The needle is still in the seam.", solid);
export const SINK = prop("sink", "basin", "There is a cake of soap with a thumbprint in it.", solid);
export const PORTRAIT = prop("portrait", "family wall", "Pencil portraits in a row, going back and back. They all have somebody's nose.", solid);
export const RUG = prop("rug", "rag rug", "Every rag in it was somebody's shirt.", { layer: 2.2 });

// ---- the street ----
export const LAMPPOST = tall("lamppost", "street lamp", "It burns very low, off something in the keel that has never gone out. It would be brighter if there were current.", { ...glow(3.4, 0.75, COLD) });
export const LAMPPOST_DEAD = tall("lamppost_dead", "street lamp", "Out.", {});
export const BENCH = prop("bench", "street bench", "Names are cut all along the back. The oldest are worn almost flat, and the same names come round again.");
export const STALL = [0, 1, 2].map((v) => tall(`stall${v}`, ["seed stall", "mending stall", "apple stall"][v], ["Paper packets, all labelled, all in the same hand. TAKE TWO, BRING BACK TWENTY.", "Boots on the left, waiting. Boots on the right, done. There are more on the right.", "The honesty box is full. There's nothing on the stall but frost."][v]));
export const NOTICES = tall("notices", "notice board", "Lost, found, wanted, swapped. The newest says: ALL HANDS TO THE STREET AT SUNDOWN TO SEE THE LIGHT TURNED UP. BRING A CHAIR.");
export const CART = prop("cart", "handcart", "Milk, by the churns. Nobody has collected the empties.", solid);
export const TUBPLANT = prop("tubplant", "tub of dead flowers", "They were red. They are still red, if you breathe on them, and you can't.", solid);
export const POSTBOX = prop("postbox", "letter box", "Next collection: AT CHANGE OF WATCH.", solid);

// ---- school, hospital, cookhouse, baths, clockmaker, laundry ----
export const DESK_SMALL = prop("desk_small", "school desk", "An inkwell, a slate, and a great deal of carving.", solid);
export const BLACKBOARD = tall("blackboard", "blackboard", "It says, in a beautiful hand: <i>If you were cold, and your neighbour had a coat, what would you say? If you had the coat, what would you say?</i>");
export const FRIEZE = tall("frieze", "children's frieze", "Ten worlds cut out of coloured paper and stuck up round a sun, with faces on. The nearest one has been drawn waving. Under it: <i>OURS. IT WENT IN TO KEEP THE OTHERS WARM.</i>");
export const GLOBE = prop("globe", "globe", "A globe of a world that isn't on any chart: two seas, a long green coast, and a town marked with a pin. The pinhole has been touched so often that the paint has gone.", solid);
export const COT = prop("cot", "hospital cot", "Stripped, folded, and squared off at the foot.");
export const COT_USED = prop("cot_used", "hospital cot", "Not stripped.");
export const DRIP = tall("drip", "drip stand", "The bag has burst, very neatly, along the seam.");
export const MEDCASE = tall("medcase", "medicine case", "Glass doors, labelled in brown ink. Willow, foxglove, honey, thread.");
export const SCREEN = tall("screen", "folding screen", "Embroidered, by patients. You can tell who was getting better.");
export const RANGE = tall("range", "cooking range", "Six rings and two ovens. The rota is chalked on the hood, and every name on it is crossed off but one.");
export const COUNTER = prop("counter", "counter", "Scrubbed white.", solid);
export const COUNTER_BREAD = prop("counter_bread", "counter", "Loaves, forty of them, as hard as paving. It must have been a baking day.", solid);
export const LONGTABLE = prop("longtable", "long table", "One table, the width of the room. You sat where there was a place, and passed things along.", solid);
export const FORM = prop("form", "bench", "It would seat four, or six who got on.");
export const TUB = prop("tub", "bath", "Full to the brim, and frozen. There is a toy boat in the ice.", solid);
export const COPPER = tall("copper", "copper boiler", "Hot water for a street of forty doors, by turns, Tuesdays and Fridays.");
export const WASHING = prop("washing", "washing line", "Sheets. They froze mid-billow.", { layer: 4.5 });
export const CLOCKWALL = tall("clockwall", "wall of clocks", "Thirty clocks and one time.");
export const CLOCKBENCH = prop("clockbench", "clockmaker's bench", "A watch the size of a plate, in pieces, in order.", solid);

// ---- the playhouse ----
export const SEAT = prop("seat", "playhouse seat", "Red plush, worn through on both arms by two different people.");
export const CURTAIN = tall("curtain", "curtain", "Red, and heavier than you are.", { density: false, layer: 4.4 });
export const FOOTLIGHT = prop("footlight", "footlights", "Out.", { layer: 2.6 });
export const FOOTLIGHT_LIT = prop("footlight_lit", "footlights", "Low and gold. Everybody looks well by them.", { layer: 2.6, ...glow(2.6, 0.8, AMBER) });
export const BASKET = prop("basket", "property basket", "Nine hats, nine scarves, and a big orange cloth on two poles for the fire.", solid);

// ---- the bow ----
export const CONSOLE = [0, 1, 2].map((v) => prop(`console${v}`, ["helm desk", "sounding desk", "signals desk"][v], ["Wheel, throttle, trim. The wheel is stiff. The throttle still has its wax seal on it.", "Glasses for reading the star by. They are smoked nearly black, and worn at the eyepiece.", "One key, one lamp, and a card: SHOW A LIGHT. IF THEY SHOW ONE BACK, WRITE IT DOWN."][v], { ...solid }));
export const CHAIR = prop("chair", "watch chair", "Bolted down, and turned to face the star.");
export const CAPCHAIR = tall("capchair", "master's chair", "There is a cushion on it, and the cushion is embroidered: YOU ARE NOT DRIVING.", { density: false });
export const CHARTS = prop("charts", "chart table", "A chart of the Reach with ten circles on it. A course is laid in from where she is to where she is.", solid);
export const CHARTCASE = tall("chartcase", "chart case", "Pigeonholes, each with a roll of paper in it. A chart of every star they could have gone to, brought up to date once a year, and never drawn on.");
export const PEW = prop("pew", "bench", "Low, plain, and facing a window instead of an altar.");
export const CANDLES = tall("candles", "candle stand", "One holder for every night of the year. The one for the last night has not been used.");
export const LECTERN = tall("lectern", "lectern", "The book on it is open at a page with one line on it. <i>We did not lose it. We gave it. Say it that way round.</i>");
export const BANNER = tall("banner", "watch banner", "An open hand, palm up, on dark blue. There's a small orange sun in the palm.", { density: false });
export const LOGS = [0, 1].map((v) => tall(`logs${v}`, "watch logs", ["Log books, spine out, floor to roof. Every line in every one of them is the same line.", "Log books. The bindings go from skin to cloth to paper, and the handwriting from one person to nine hundred."][v]));
export const LOCKERS = tall("lockers", "suit lockers", "Names on strips of tape, over names on strips of tape.");
export const SUITRACK = tall("suitrack", "suit rack", "Pressure suits, patched and patched. They stand up very straight, for empty ones.");

// ---- the stern ----
export const WORKBENCH = prop("workbench", "workbench", "A vice, a file, and a row of files each a little finer than the last.", solid);
export const LATHE = prop("lathe", "lathe", "There is a chair leg in it, turned as far as the second ring.", solid);
export const DRILL = tall("drill", "pillar drill", "Older than anything else in the shop. It has been oiled more recently than you'd think.");
export const TOOLWALL = tall("toolwall", "tool wall", "Each tool has its outline painted behind it, so that you'd know. Nothing is missing.");
export const PIPES = prop("pipes", "pipework", "Lagged in cloth, painted, lagged again.", solid);
export const VALVE = prop("valve", "valve wheel", "OPEN is that way. An arrow, a date and an apology have been added in chalk.", solid);
export const GAUGES = tall("gauges", "gauge board", "Forty dials. Every needle lies on its pin except one, marked KEEL, which is trembling.");
export const DRUMS = prop("drums", "fuel drums", "Plasma, sealed in the first year. The seals have been checked every year since, and nobody ever needed it.", solid);
export const COILS = prop("coils", "coil", "Copper, new, wound by hand, never fitted.", solid);
export const CRATE_OLD = [0, 1, 2].map((v) => prop(`crate_old${v}`, "ship's crate", ["Stencilled with an open hand. LANDING STORES. TENTS, 400.", "Stencilled with an open hand. LANDING STORES. PLOUGHS.", "Stencilled with an open hand. LANDING STORES. DO NOT OPEN UNTIL THERE IS SOMEWHERE TO LAND."][v], solid));
export const CRATE_STACK = tall("crate_stack", "stacked crates", "LANDING STORES, to the roof. A hundred generations walked past these on the way to work.");
export const POD = tall("pod", "cold berth", "Open, wiped down, and turned back like a bed. A card hangs on the handle: YOUR TURN.", {});
export const POD_DARK = tall("pod_dark", "cold berth", "Shut, and dark. There is somebody in it. There is no hurry about it.", {});
export const PODPUMP = prop("podpump", "berth pump", "It fed forty berths. It is trying to feed one.", solid);
export const REACTOR_CORE = prop("reactor", "the reactor", "Cold. It ran on a sliver of something they were given, and it ran for longer than most stars are named. The case is split from top to bottom on the side toward the Lantern.", { ...solid, big: "reactor", ...glow(2.5, 0.5, COLD) });
export const DRIVE = prop("drive", "the drive", "The thing that would have taken her to another star. It has a brass plate, a wax seal, and a ribbon across it for somebody to cut.", { ...solid, big: "drive" });
export const CONDENSER = prop("condenser", "condenser", "Three great copper pots and a gauge. The hot water for the Street came off these, and somebody has painted on the plate: BATHS TUES. & FRI., DO NOT TOUCH VALVE.", { ...solid, big: "condenser" });
export const PILLAR = prop("pillar", "the tenth pillar", "Black stone, twice your height, and it stands in her keel like a tree in the ground. Four circles round a fifth, as on all the others; and here, inside the four and close against the lamp, one more. There is a hand in it, held out, palm up. It is worn deepest of them all.", { ...solid, big: "pillar", ...glow(6, 1, AMBER) });
export const FROZEN_TREE = [0, 1].map((v) => prop(`tree_frozen${v}`, "frozen apple tree", "It was in leaf. It still is.", { ...solid, big: `tree_frozen${v}` }));
export const LIVE_TREE = prop("tree_live", "apple tree", "Old, propped, and in very good heart.", { ...solid, big: "tree_live" });

// ---- the orchard ----
export const HIVE = prop("hive", "hive", "Straw, under a tin hat. It is busy.", solid);
export const WHEAT = prop("wheat", "wheat", "Knee high and nearly ripe. It seeds itself, and the cats keep off it, mostly.");
export const PUMP = prop("pump", "pond pump", "It goes round once a minute. It has never been told that anything happened.", solid);
export const ROOTBED = prop("rootbed", "vegetable bed", "Gone wild, and doing well on it.");
export const LADDER = prop("ladder", "orchard ladder", "Leaning on nothing, about where a tree was.", { layer: 4.2 });

// ---- outside, and the barge ----
export const LOTS = [0, 1, 2, 3].map((v) => tall(`lot${v}`, "salvor's tag", ["LOT 3. Hull plate, white, about 90 tons. <i>Fair.</i>", "LOT 9. Lamps, street. <i>Leave one for the street.</i>", "LOT 14. School fittings. This one has been crossed out. <i>I'm not doing it, you do it. - K.</i>", "LOT 22. One kettle. Under it, in the same hand: <i>Returned.</i>"][v], { density: false }));
export const FLOOD = tall("flood", "work light", "The barge's. It hums, and it is exactly as cheerful as it needs to be.", { ...glow(6, 1, "#fff0d0") });
export const WINCH = prop("winch", "deck winch", "Four hundred feet of wire, wound on tidily.", solid);
export const BOTTLES = prop("bottles", "gas bottles", "Cutting gas. The regulator is shut and the hose is coiled.", solid);
export const PLATES = prop("plates", "stacked hull plate", "Bone-white plate, cut in squares, waiting for a buyer.", solid);
export const CAPSTAN = prop("capstan", "bollard", "The barge's lines go from here to the wreck. They have been made fast by somebody who meant to stay.", solid);
export const CRANE = prop("crane", "salvage crane", "The jib is lowered and pinned. FAIR SHARES, says the plate, CANDLEWICK, and under that a list of nine names with ticks against them.", { ...solid, big: "crane" });
export const BUOY = tall("buoy", "wreck buoy", "It says, to anyone who will listen, that there is a wreck here, that there may be people in it, and to go gently.", { ...glow(3, 0.8, "#ff6048") });
export const DISH = tall("dish", "signal dish", "It is pointed at Carrow.");
export const BOAT = prop("boat", "Boat Nine", "The last of nine. The straps are done up, the water is full, and a card on every seat says whose it is. All of the names are children's.", { ...solid, big: "boat", });
export const SWING = prop("swing", "swing", "It is moving. There isn't any wind. Then again there isn't anything to stop it.");
export const SLIDE = prop("slide", "slide", "Polished by three thousand years of trousers.", solid);

/** What a wall says to somebody deciding whether to take their helmet off */
const SIGN_WORDS: Record<string, [string, string]> = {
  air: ["air plate", "A green eye lit over an enamel plate. AIR HERE. One door at a time, please: shut the first before you open the second."],
  noair: ["air plate", "The green eye over the plate is out. AIR HERE, says the plate. It doesn't know."],
  street: ["street sign", "THE STREET. Orchard, Playhouse, Baths. Walk on the left. Children have right of way."],
  bow: ["deck sign", "FORWARD. Chapel, Charts, Logs, Watch Room. Quiet, please: somebody is always asleep and somebody is always awake."],
  stern: ["deck sign", "AFT. Shops, Berths, Reactor, Hold. Hats."],
  hold: ["hold notice", "NOBODY PAST THIS LINE until the watch is relieved. ASK THE BOATSWAIN. In chalk, by a later hand: <i>don't</i>."],
  wreck: ["salvor's notice", "FAIR SHARES, Candlewick. Wreck under salvage. <b>Boots on, lines on, two and two.</b> No air but where there's a green eye. If something with a lamp comes round, let it go by."],
  berths: ["berth notice", "FORTY LIT. FOUR HUNDRED OF US. A YEAR EACH. Wipe it down for the next one."],
};
export type SignKind = keyof typeof SIGN_WORDS;
for (const [k, [name, desc]] of Object.entries(SIGN_WORDS)) prop(`sign_${k}`, name, desc, { layer: 3.2, ...(k === "air" ? glow(2, 0.7, GREEN) : {}) });
export const SIGN = (k: string) => `${PROP}/sign_${k}`;

// ================= lamps on the walls =================
/** A bulkhead lamp. On a section with no current it is a blue bead; with current it is a lamp */
export const LAMP = `${PROP}/lamp`;
defineType(LAMP, PROP, { name: "bulkhead lamp", desc: "A glass bead with a blue spark in it. Every lamp in the ship keeps one, off something in the keel, so that nobody should have to find the door in the dark.", iconState: "lamp", layer: 3.3, lit: false, dead: false, ...glow(2.6, 0.55, COLD) });
export class VigilLamp extends VigilProp {
  override type = LAMP;
  lit = false;
  dead = false;
  override initialize() {
    super.initialize();
    this.shine();
  }
  private shine() {
    if (this.dead) {
      this.lightRange = 0;
      this.desc = "Not even the spark.";
    } else if (this.lit) {
      this.lightRange = 6;
      this.lightPower = 0.95;
      this.lightColor = AMBER;
      this.desc = "A bulkhead lamp, lit, the colour of a kitchen window seen from outside.";
    }
    this.iconState = this.dead ? "lamp_dead" : this.lit ? "lamp_lit" : "lamp";
    this.updateIcon();
    this.changed();
  }
  override powered() {
    if (this.dead) return;
    this.lit = true;
    this.shine();
  }
}
registerType(LAMP, VigilLamp);

// ================= doors =================
/** A hatch, worked by hand, as nearly every door in her is. The homes' are each a different blue */
export const HATCH = "/obj/structure/mineral_door/vigil";
defineType(HATCH, "/obj/structure/mineral_door", { name: "hatch", desc: "A steel hatch on a wheel. It turns as if it had been greased last week.", icon: ICON, iconState: "hatch", openSound: "sound/machines/airlockforced.ogg", closeSound: "sound/machines/airlockforced.ogg", maxIntegrity: 400, sheetType: T("/obj/item/stack/sheet/metal") });
class VigilHatch extends MineralDoor {
  override type = HATCH;
}
registerType(HATCH, VigilHatch);
const BLUES = ["harbour blue", "blue of a cup", "blue that is nearly green", "washed blue", "thunder blue", "blue of a vein", "egg blue", "ink", "blue with a cloud in it"];
/** Somebody's front door */
export const homeDoor = (n: number) => ({ type: `${HATCH}/home${n % 9}`, vars: {} as Record<string, unknown> });
BLUES.forEach((b, i) => defineType(`${HATCH}/home${i}`, HATCH, { name: "front door", desc: `A front door, painted ${b}. There are nine blues on the Street, and each of them is what somebody thought a sky was like.`, iconState: `home${i}` }));
export const PORTAL = "/obj/machinery/door/poddoor/vigil";
defineType(PORTAL, "/obj/machinery/door/poddoor", { name: "bulkhead door", desc: "A slab on a rack and pinion. It wants current, and there isn't any.", icon: ICON, iconState: "closed", maxIntegrity: 5000, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1 });
export const portal = (id: string, name: string) => ({ type: PORTAL, vars: { id, name } });
export const LOCK = "/obj/machinery/door/airlock/external";
