// What the Dandelion is made of (a departure, docs/2026-12-21-frontier.md): her areas, the ground of the valley she
// carries, the deck plates of her rim and her stem, and the things her people have built in forty years that the game
// had no sprite for. All of them are drawn by tools/scripts/art/make_frontier_dandelion_icons.py; some of the ground
// and the fences are Verdance's (overmap/planet_verdance_parts.ts), with ship's air over them in place of a planet's.
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { defineType } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import type { Seed } from "../../botany/seeds";
import { HydroTray } from "../../botany/hydroponics";
import { Structure } from "../../objects/structures";
import { ICON as VERDANCE } from "../../overmap/planet_verdance_parts";
import { shipAccess } from "../access";

export const NAME = "FCV Dandelion";
export const A = shipAccess("settlers");
const SHEET = (n: string) => `icons/vm/space/${n}`;
const SMALL = SHEET("dandelion");
const TALL = SHEET("dandelion_tall");
const BIG = SHEET("dandelion_big");
const GROUND = SHEET("dandelion_ground");

// ================= areas =================
export const AREA = "/area/shuttle/dandelion";
defineType(AREA, "/area/shuttle", { name: `${NAME}: Ring Street`, requiresPower: true, blobAllowed: false, canSmoothWithAreas: AREA, ambientsounds: ["sound/ambience/ambigen10.ogg", "sound/ambience/ambigen12.ogg", "sound/ambience/ambitech.ogg"] });
const area = (id: string, name: string, vars: Record<string, unknown> = {}) => {
  defineType(`${AREA}/${id}`, AREA, { name: `${NAME}: ${name}`, canSmoothWithAreas: AREA, ...vars });
  return `${AREA}/${id}`;
};
const QUIET = { ambientsounds: ["sound/ambience/ambigen10.ogg", "sound/ambience/ambicha1.ogg", "sound/ambience/ambicha3.ogg"] };
const WORKS = { ambientsounds: ["sound/ambience/ambitech.ogg", "sound/ambience/ambitech2.ogg", "sound/ambience/ambitech3.ogg", "sound/vm/space/reactor_hum.ogg"] };
const COLD = { ambientsounds: ["sound/ambience/ambinice.ogg", "sound/ambience/ambiatmos.ogg", "sound/ambience/ambimystery.ogg"] };
const VILLAGE = { ambientsounds: ["sound/vm/space/world_verdance.ogg", "sound/ambience/ambicha2.ogg"] };
export const K = {
  street: AREA,
  bridge: area("bridge", "Bridge"),
  charts: area("charts", "Chart Room", QUIET),
  captain: area("captain", "Captain's Cabin", QUIET),
  gun_nw: area("gun_nw", "Bow Battery, Port"),
  gun_ne: area("gun_ne", "Bow Battery, Starboard"),
  gun_w: area("gun_w", "Beam Battery, Port"),
  gun_e: area("gun_e", "Beam Battery, Starboard"),
  science: area("science", "Naturalists' Room"),
  marshal: area("marshal", "Marshal's Office"),
  armoury: area("armoury", "Armoury"),
  view: area("view", "Morning Room", QUIET),
  pods: area("pods", "Boarding Pods"),
  shields: area("shields", "Shield Works", WORKS),
  sensors: area("sensors", "Sensor Works", WORKS),
  bunks: area("bunks", "Bunkhouse", QUIET),
  galley: area("galley", "Galley and Mess"),
  laundry: area("laundry", "Laundry and Baths"),
  wake: area("wake", "Waking Room", QUIET),
  sickbay: area("sickbay", "Sick Bay"),
  surgery: area("surgery", "Surgery"),
  cabins: area("cabins", "Officers' Cabins", QUIET),
  muster: area("muster", "Muster Hall", QUIET),
  spine_w: area("spine_w", "Stem, Port Passage"),
  spine_e: area("spine_e", "Stem, Starboard Passage"),
  vault: area("vault", "Sleepers' Vault", COLD),
  crossing: area("crossing", "The Crossing"),
  suits_w: area("suits_w", "Port Mooring"),
  suits_e: area("suits_e", "Starboard Mooring"),
  library: area("library", "Ship's Library", QUIET),
  brew: area("brew", "Still Room"),
  registry: area("registry", "Registry of Settlers", QUIET),
  classroom: area("classroom", "Landing School"),
  seeds: area("seeds", "Seed Vault", COLD),
  hold: area("hold", "Great Hold"),
  hangar1: area("hangar_1", "Hangar One", WORKS),
  hangar2: area("hangar_2", "Hangar Two", WORKS),
  reactor: area("reactor", "Reactor Hall", WORKS),
  air: area("air", "Air Plant", WORKS),
  workshop: area("workshop", "Machine Shop", WORKS),
  engines: area("engines", "Engine Rooms", WORKS),
  // The valley has no dark corners by day, and it has been day for forty years
  valley: area("valley", "The Valley", { ...VILLAGE, dynamicLighting: 0 }),
  hall: area("hall", "The Hall", VILLAGE),
  school: area("school", "The School", VILLAGE),
  bakery: area("bakery", "The Bakery", VILLAGE),
  shop: area("shop", "The Shop", VILLAGE),
  tavern: area("tavern", "The Lead Balloon", VILLAGE),
  smithy: area("smithy", "The Smithy", VILLAGE),
  meeting: area("meeting", "The Meeting House", { ambientsounds: ["sound/ambience/ambiholy.ogg", "sound/ambience/ambicha2.ogg", "sound/ambience/ambicha4.ogg"] }),
  clinic: area("clinic", "The Clinic", VILLAGE),
  mill: area("mill", "The Mill", VILLAGE),
  barn: area("barn", "The Barn", VILLAGE),
  cottages: area("cottages", "The Cottages", VILLAGE),
};
export type Room = keyof typeof K;

// ================= the ground =================
const F = "/turf/open/floor/";
const GRASSY = { footstep: "grass", barefootstep: "grass", clawfootstep: "grass", heavyfootstep: "heavy" };
const turf = (id: string, parent: string, name: string, desc: string, icon: string, iconState: string, vars: Record<string, unknown> = {}) => {
  const type = `${parent}/dandelion_${id}`;
  defineType(type, parent, { name, desc, icon, iconState, ...vars });
  return type;
};
const EARTH = { footstep: "sand", barefootstep: "sand", clawfootstep: "sand" };
export const PAVING = turf("paving", `${F}plasteel`, "brick paving", "Biscuit-coloured brick, fired in the ship's own kiln and laid by volunteers. It took eleven years to get all the way round, and by then the first of it wanted doing again.", GROUND, "paving_0");
export const PAVING_SEED = turf("paving_seed", `${F}plasteel`, "paving stone", "One dandelion seed in pale stone, let into the brick. There is one for each year out. Children are told not to step on them, and hop.", GROUND, "paving_seed");
export const GRASS = turf("grass", `${F}grass`, "grass", "Real grass, in real earth, a metre and a half deep. Under that is the ship.", GROUND, "grass_0", GRASSY);
export const MOWN = turf("mown", `${F}grass`, "mown grass", "Cut in stripes on Saturdays. There are three people who believe they are the one who does it.", VERDANCE, "mown_a", GRASSY);
export const MEADOW = turf("meadow", `${F}grass`, "meadow", "Long grass with flowers in it. There is no wind to bend it but what the vents make, so it all leans aft.", VERDANCE, "meadow", GRASSY);
export const FOREST = turf("forest", `${F}grass`, "forest floor", "Leaf mould and moss. The first of it came aboard in sacks.", VERDANCE, "forest", GRASSY);
export const COBBLE = turf("cobble", `${F}plasteel`, "cobbles", "Round stones brought from a river nobody here has seen, forty years downstream.", VERDANCE, "cobble");
export const PATH = turf("path", `${F}grass`, "footpath", "Earth trodden hard. Somebody walks this way often enough that nothing grows on it.", VERDANCE, "path", EARTH);
export const FLAGS = turf("flags", `${F}plasteel`, "flagstones", "Flat stones, worn in the middle, laid for a floor that can be swilled down.", VERDANCE, "cobble2");
export const GRAVEL = turf("gravel", `${F}grass`, "river gravel", "Pebbles washed round and round. The river has been past them some four hundred thousand times.", VERDANCE, "gravel", EARTH);
export const FIELD = turf("field", `${F}grass`, "tilled earth", "Dark soil turned in furrows. Whoever ploughed this looked back only once, about halfway.", GROUND, "field", EARTH);
export const WHEAT = turf("wheat", `${F}grass`, "standing wheat", "Up to the waist, and the colour of toast. It feeds two hundred and is the only thing aboard that everybody has an opinion about.", GROUND, "wheat_0", { ...GRASSY, slowdown: 0.4 });
export const CABBAGE = turf("cabbage", `${F}grass`, "cabbages", "In rows, like a congregation.", GROUND, "cabbage", EARTH);
export const CARROT = turf("carrot", `${F}grass`, "carrots", "The tops are up. What is underneath will be carrots, or a surprise.", GROUND, "carrot", EARTH);
export const BEAN = turf("bean", `${F}grass`, "runner beans", "They go up the poles anticlockwise. On the last ship, they say, it was clockwise, and look what happened.", GROUND, "bean", EARTH);
export const SQUASH = turf("squash", `${F}grass`, "squash", "Orange, low and spreading. They have crossed two fences and are thought to have plans.", GROUND, "squash", EARTH);
const SHIP_WATER = { planetaryAtmos: false, initialGasMix: "o2=22;n2=82;TEMP=293.15", baseturfs: { $type: `${F}plating` } };
export const STREAM = turf("stream", "/turf/open/water", "the river", "Cold, clear to the stones, and to the knee. It comes up out of the hill, goes under two bridges and through the mill, and is pumped round to the hill again. Nobody calls it a loop in front of the children.", VERDANCE, "shallows", { ...SHIP_WATER, slowdown: 0.6 });
export const POND = turf("pond", "/turf/open/water", "the mill pond", "Deep in the middle. Something in it is older than most of the crew.", GROUND, "pond", { ...SHIP_WATER, slowdown: 2 });
export const BOARDS = turf("boards", `${F}wood`, "floorboards", "Oak, scrubbed on Saturdays. It was all one tree, and the tree is in the ship's log.", GROUND, "boards_0");
export const PALE = turf("pale", `${F}wood`, "pale floorboards", "Ash boards, sanded so often that the nails have started to look out.", GROUND, "pale_0");
export const OILED = turf("oiled", `${F}wood`, "oiled boards", "Boards rubbed dark with linseed.", "icons/turf/floors", "wood", { color: "#c09a74" });
export const FROST = turf("frost", `${F}plasteel`, "cold deck", "Pale plate, furred with frost. It crunches, and everybody who hears themselves crunch starts to walk on tiptoe.", GROUND, "frost_0");
export const FROST_LANE = turf("frost_lane", `${F}plasteel`, "cold deck", "A strip of blue light under the frost, so that whoever wakes can find the door.", GROUND, "frost_lane", { lightRange: 1, lightPower: 0.5, lightColor: "#8fdcf2" });
export const HOLDPLATE = turf("hold", `${F}plasteel`, "hold deck", "Treaded plate, scuffed in long lines by everything that has ever been pushed instead of lifted.", GROUND, "hold_0");
export const HANGARPLATE = turf("hangar", `${F}plasteel`, "hangar deck", "Heavy plate, scorched, scrubbed and scorched again.", GROUND, "hangar_0");
/** Lamps in the landing floors belong to the plate, so that a lander can come down on them and go again */
export const HANGARLAMP = turf("hangar_lamp", `${F}plasteel`, "deck lamp", "A lamp under glass as thick as a loaf, let into the landing floor. There are nine to a hangar, so that a pilot can see how crooked they are.", GROUND, "hangar_lamp", { lightRange: 8, lightPower: 0.7, lightColor: "#dcebf2" });
export const PLANTPLATE = turf("plant", `${F}plasteel`, "engineering deck", "Dark plate with a tread. It is warm underfoot, and there is generally somebody's cat on it.", GROUND, "plant_0");

export const HULL = "/turf/closed/wall/mineral/titanium/dandelion";
defineType(HULL, "/turf/closed/wall/mineral/titanium", { name: "ship's hull", desc: "Titanium, painted cream, which has been the colour for forty years because of a mistake with an order for paint. There is a good deal left.", color: "#f6ecd2" });
export const BULKHEAD = `${HULL}/nodiagonal`;
defineType(BULKHEAD, HULL, { name: "bulkhead", smooth: 2, iconState: "map-shuttle_nd" });
export const SKY = `${HULL}/sky`;
defineType(SKY, HULL, { name: "painted sky", desc: "A sky, with hills under it, painted on the bulkhead by the first year's children and touched up by every year's since. It never rains in it. From the middle of the green you can forget; from here you can see the brush marks.", icon: GROUND, iconState: "sky_hi_0", smooth: 0, color: null });
export const HOUSEWALL = "/turf/closed/wall/mineral/wood";

// ================= things =================
const S = "/obj/structure/dandelion";
defineType(S, "/obj/structure", { name: "something of the ship's", icon: SMALL, iconState: "skep", anchored: true, density: true, maxIntegrity: 150 });
const thing = (id: string, name: string, desc: string, state: string, vars: Record<string, unknown> = {}, icon = SMALL) => {
  defineType(`${S}/${id}`, S, { name, desc, icon, iconState: state, ...vars });
  return `${S}/${id}`;
};
/** Over everybody's heads: seen, and never in the way of a click */
const ABOVE = { density: false, layer: 5.2, mouseOpacity: 0 };
export const SKYLAMP = thing("skylamp", "sky lamp", "The sun.", "skylamp", { ...ABOVE, layer: 5.4, pixelX: -32, pixelY: -32, alpha: 235 }, BIG);
export const BANDROOF = thing("bandroof", "bandstand roof", "A little teal roof, with a clock on top that has no hands.", "bandroof", { ...ABOVE, pixelX: -32, pixelY: -24 }, BIG);
export const MILLWHEEL = thing("millwheel", "mill wheel", "Oak, twice the height of anybody, and turning. It grinds the ship's flour, and it winds the school clock, which is why the school runs a little late in a dry week.", "millwheel", { density: false, layer: 4.6, pixelX: -32, pixelY: -32 }, BIG);
export const CLOCKLAMP = thing("clocklamp", "street lamp", "An iron stalk with a dandelion clock on the end of it, in glass, a light at the tip of every thread. Some of the threads have gone. They are not replaced: somebody got a wish.", "clocklamp", { lightRange: 5, lightPower: 0.9, lightColor: "#ffe6a8", layer: 4.4 }, TALL);
export const POD = thing("pod", "sleeper's pod", "Somebody is asleep in there.", "pod", { lightRange: 1, lightPower: 0.4, lightColor: "#8fdcf2" }, TALL);
export const POD_GREEN = `${POD}/green`;
defineType(POD_GREEN, POD, { iconState: "pod_green" });
export const POD_OPEN = `${POD}/open`;
defineType(POD_OPEN, POD, { name: "empty pod", desc: "The lid is up, the blanket is half out, and the pillow still has a dent in it.", iconState: "pod_open", lightColor: "#ffc070" });
export const CABINET = thing("cabinet", "seed cabinet", "Twenty-one drawers at eighteen below. Every one has a number, a name, and a pressed leaf on the front, so that whoever opens it will know what they are owed.", "cabinet_0", {}, TALL);
const TREES = "/obj/structure/flora/tree/dandelion";
defineType(TREES, "/obj/structure/flora/tree", { name: "tree", icon: SHEET("dandelion_trees"), iconState: "oak", pixelX: -16 });
const tree = (id: string, name: string, desc: string) => {
  defineType(`${TREES}/${id}`, TREES, { name, desc, iconState: id });
  return `${TREES}/${id}`;
};
export const OAK = tree("oak", "oak", "Forty years old, which for an oak is about eleven. It touches the sky, and has left a green mark on it.");
export const BIRCH = tree("birch", "birch", "White, thin and always about to say something.");
export const FIR = tree("fir", "fir", "It smells of a holiday that everybody aboard keeps and nobody can quite explain.");
export const APPLE = tree("apple", "apple tree", "Low, crooked, and the best climbing in the valley. The lower apples have all got one bite out of them.");
export const BLOSSOM = tree("blossom", "cherry tree", "It flowers when it likes. It has no way of knowing when spring is, and has decided on always.");
/** Lamps for the middles of rooms, let into the deck. They burn a tube each, so they reach as far as one on a wall */
export const DECKLIGHT = "/obj/machinery/light/floor/dandelion";
const LAMP = { fitting: "tube", brightness: 8, lightType: { $type: "/obj/item/light/tube" } };
defineType(DECKLIGHT, "/obj/machinery/light/floor", { ...LAMP, name: "deck light", desc: "A lamp under a brass grating, let into the deck. Things people have dropped are lit up very well.", bulbPower: 0.9, bulbColour: "#fff0d2" });
defineType(`${DECKLIGHT}/low`, DECKLIGHT, { desc: "A lamp under a brass grating, with a bit of orange cloth tucked in behind it. Somebody likes it that way.", bulbPower: 0.6, bulbColour: "#ffd9a0" });
defineType(`${DECKLIGHT}/cold`, DECKLIGHT, { desc: "A blue lamp under the frost. It is never turned up, in case it wakes somebody.", bulbPower: 0.65, bulbColour: "#a8e2f4" });
export const PUMP = thing("pump", "village pump", "The water is cold and tastes of pennies. People carry it home past four perfectly good taps.", "pump", {}, TALL);
export const SKEP = thing("skep", "straw skep", "A straw hive, coiled by hand. The ship's bees prefer it to the white boxes, and have said so.", "skep");
export const LINE_L = thing("line_l", "washing line", "A shirt, and somebody's working trousers.", "washing_l", { density: false, layer: 4.2 });
export const LINE_M = thing("line_m", "washing line", "A sheet, and a red flannel. It is all dry in an hour. The drying is the one thing the sky does properly.", "washing_m", { density: false, layer: 4.2 });
export const LINE_N = thing("line_n", "washing line", "Two very small yellow vests and a pillowcase.", "washing_n", { density: false, layer: 4.2 });
export const LINE_R = thing("line_r", "washing line", "Purple trousers, one good sock, and a pair that isn't.", "washing_r", { density: false, layer: 4.2 });
export const DESK = thing("desk", "school desk", "A slate, an inkwell, and initials. The oldest initials belong to the chief engineer.", "desk");
export const OVEN = thing("oven", "bread oven", "Brick, arched and never once out. It was lit from the pilot flame of the first engine burn, so in a manner of speaking the bread is baked on the way there.", "bread_oven", { lightRange: 3, lightPower: 0.9, lightColor: "#ff9a4a" });
export const LOAVES = thing("loaves", "bread shelf", "Six loaves. The card says TAKE ONE. The other side of the card says ONE.", "loaves");
export const MILLSTONES = thing("millstones", "millstones", "Two stones, a ton apiece. The top one goes round and the bottom one puts up with it.", "millstones");
export const GRAVE = thing("grave", "gravestone", "A river stone with a name on it.", "grave_stone");
export const FIRST_STONE = thing("first_stone", "the first captain's stone", "<b>ORLA TENPENNY</b>, first captain of the Dandelion. Forty years out she is still the only person to have run the ship aground, on a sandbank in the mill pond, in the rowing boat. Under the name is cut: WE ARE NOT THERE YET.", "grave_first");
export const SUNFLOWER = thing("sunflower", "sunflower", "It turns to follow the sky lamps, which don't move. It has made its peace with this.", "grave_seed", { density: false });
export const DRAWERS = thing("drawers", "seed drawers", "Sixteen little drawers with brass pulls. Barley, brassicas, one marked HOPE (CROSSED OUT: HOPS).", "drawers_0");
export const RAIL_H = thing("band_rail", "bandstand rail", "White, turned, and repainted by whoever is late for practice.", "rail_h", { density: false, layer: 3.2 });
export const RAIL_V = thing("band_rail_v", "bandstand rail", "White, turned, and repainted by whoever is late for practice.", "rail_v", { density: false, layer: 3.2 });
export const POST = thing("band_post", "bandstand post", "It has a bow tied round it from the last wedding, and under that, one from the wedding before.", "rail_post");
export const BUNTING = thing("bunting", "bunting", "Up for Landing Day. It has been up for Landing Day for forty years.", "bunting", ABOVE);
export const HOSEPOST = thing("hosepost", "fuelling post", "A pump, a gauge and nine metres of hose. NO NAKED FLAMES, it says, and then a list of whose fault it was.", "fuelhose");
export const SAMPLES = thing("samples", "specimen shelves", "Corked tubes, three deep, of every soil the ship has touched. There were eighteen when she set out, all from the same garden.", "samplewall");

const G = "/obj/structure/sign/dandelion_";
const sign = (id: string, name: string, desc: string, state = id, vars: Record<string, unknown> = {}) => {
  defineType(`${G}${id}`, "/obj/structure/sign", { name, desc, icon: SMALL, iconState: state, buildableSign: 0, ...vars });
  return `${G}${id}`;
};
export const SIGNS = {
  bakery: sign("bakery", "The Bakery", "A loaf, steaming. The steam was added later, by a child, and is the best part.", "sign_bakery"),
  tavern: sign("tavern", "The Lead Balloon", "THE LEAD BALLOON. The first landlord was told that a tavern on a seed ship would go down like one.", "sign_tavern"),
  school: sign("school", "The School", "An open book. If you look closely, somebody has written in it.", "sign_school"),
  smithy: sign("smithy", "The Smithy", "An anvil. It is a painting of the actual anvil, done from life, with the actual dent.", "sign_smithy"),
  shop: sign("shop", "The Shop", "A basket. THE SHOP. There has only ever been the one, so it never needed another name.", "sign_shop"),
  clinic: sign("clinic", "The Clinic", "OPEN. PLEASE SAY WHAT IS WRONG BEFORE SAYING WHAT YOU THINK IT IS.", "sign_clinic"),
  hall: sign("hall", "The Hall", "A dandelion clock on a green stalk: the colony's own mark. Under it: SETTLE, AND ENDURE.", "sign_hall"),
  meeting: sign("meeting", "The Meeting House", "Three people, or three pawns. Everybody welcome, it says, and somebody has added: EVEN THE BASSOONIST.", "sign_meeting"),
  mill: sign("mill", "The Mill", "A wheel. MIND YOUR HEAD, it says, and it is not a figure of speech.", "sign_mill"),
};
export const WAY = {
  valley: sign("way_valley", "way sign: the valley", "A tree and a sun. THE VALLEY. PLEASE SHUT THE DOOR. (GOATS.)", "way_valley"),
  bow: sign("way_bow", "way sign: forward", "An arrow. FORWARD: BRIDGE, CHARTS, WHERE WE ARE GOING.", "way_bow"),
  stern: sign("way_stern", "way sign: aft", "An arrow. AFT: MUSTER HALL, SLEEPERS, HOLD, WHERE WE HAVE BEEN.", "way_stern"),
  boats: sign("way_boats", "way sign: hangars", "A small ship leaving a trail. HANGARS AND LANDERS. COLLECT YOUR SCANNER. COLLECT YOUR CHILDREN.", "way_boats"),
  vault: sign("way_vault", "way sign: the vault", "Somebody asleep in an oval. SLEEPERS. QUIET, PLEASE. THEY CAN'T HEAR YOU; IT'S THE PRINCIPLE.", "way_vault"),
  seed: sign("way_seed", "way sign: seed vault", "A dandelion seed. SEED VAULT. COATS ON THE HOOK.", "way_seed"),
};
export const SLATE_L = sign("slate_l", "blackboard", "A dandelion, labelled: clock, thread, seed, you.", "slate_l");
export const SLATE_R = sign("slate_r", "blackboard", "IF A SHIP LEAVES HOME AT A TENTH OF THE SPEED OF LIGHT, it begins, and then the chalk trails off, and there is a drawing of a duck.", "slate_r");
export const NOTICE = sign("notice", "notice board", "FOUND: one glove, left. LOST: one glove, right. BAND PRACTICE as usual, sorry. WANTED: a home for eleven kittens. WANTED: whoever let the cat into the seed vault, about the kittens.", "notice");
export const FLYBOARD = sign("flyboard", "landing board", "What is out, who is in her, and when they said they would be back. The last column is headed WHEN WE START TO WORRY.", "flyboard");
for (const [i, ch] of [..."FCVDANELIO"].entries()) sign(`name_${ch}`, "ship's name", i % 2 ? "Painted on the hull in teal, a metre and a half high. Somebody goes out and does it again every spring, on a rope." : "One letter of her name, a metre and a half high, for anybody who comes alongside and has forgotten where they were going.", `name_${ch}`);
export const LETTER = (ch: string) => `${G}name_${ch}`;

export const EMBLEM = "/obj/effect/turf_decal/dandelion_emblem";
for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) defineType(`${EMBLEM}/e_${x}_${y}`, "/obj/effect/turf_decal", { name: "the clock", icon: SHEET("dandelion_emblem"), iconState: `e_${x}_${y}` });
export const BANK = (side: "n" | "s" | "e" | "w") => `/obj/effect/turf_decal/dandelion_bank/${side}`;
for (const s of "nsew") defineType(`/obj/effect/turf_decal/dandelion_bank/${s}`, "/obj/effect/turf_decal", { name: "bank", icon: GROUND, iconState: `bank_${s}` });

/** Undergrowth nobody can see through: what makes the wood somewhere to be lost in */
export const THICKET = thing("thicket", "thicket", "Hazel, holly and bramble, grown together. There is a way through, for anybody the size of a fox.", "hedge", { opacity: true, maxIntegrity: 60 }, VERDANCE);

// ================= the hall's bell =================
export const BELL = thing("bell", "the hall bell", "Cast from the ship's first propeller, which was a joke somebody made at the launching, and which nobody had the heart to throw away. One for a meeting, two for dinner, and on and on for land.", "bell", { layer: 4.4 }, TALL);
class HallBell extends Structure {
  override type = BELL;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.rested) return true;
    this.rested = world.time + 80;
    this.flick("bell_ring");
    this.playSound("sound/effects/gong.ogg", 50, false, 20);
    user.visibleMessage(`<span class='notice'>${e(user.name)} rings the hall bell. All over the valley, heads come up.</span>`, "<span class='notice'>You ring the hall bell. All over the valley, heads come up, and a goat answers.</span>");
    return true;
  }
}
registerType(BELL, HallBell);

// ================= what is growing =================
/** A garden bed with something already in it, at whatever age it has got to. Somebody weeds it when nobody is looking,
 *  so that it is still a garden at the end of a shift */
export const BED = "/obj/machinery/hydroponics/soil/dandelion";
defineType(BED, "/obj/machinery/hydroponics/soil", { name: "garden bed", desc: "Black earth, a metre and a half of it, and all of it once carried aboard in sacks.", crop: "/obj/item/seeds/wheat" });
class GardenBed extends HydroTray {
  override type = BED;
  crop = "/obj/item/seeds/wheat";
  override initialize() {
    super.initialize();
    this.sow(Math.random());
  }
  private sow(grown: number) {
    if (this.myseed) return;
    const s = (this.myseed = world.spawn<Seed>(this.crop, this));
    this.dead = 0;
    this.age = Math.floor(grown * (s.maturation + 2));
    this.plantHealth = s.endurance;
    this.harvest = grown > 0.7 && s.yield !== -1 ? 1 : 0;
    if (this.harvest) this.age = s.maturation + 1;
    this.lastproduce = this.age;
    this.updateIcon();
  }
  override process(seconds: number) {
    if (this.myseed && !this.dead) {
      this.weedlevel = Math.min(this.weedlevel, 2);
      this.pestlevel = Math.min(this.pestlevel, 2);
      if (this.waterlevel < 30) this.waterlevel = 60;
      if (this.nutrilevel < 3) this.nutrilevel = 6;
    }
    return super.process(seconds);
  }
}
registerType(BED, GardenBed);
