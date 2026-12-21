// What Merrow is made of (a departure, docs/2026-12-21-frontier.md): the sea at its three depths, the sand and mud
// under and beside it, the paving and walls the Builders left, the decks and hull of the liner Halcyon Days, the
// boards and thatch of Slackwater, and everything that stands or lies about on them. All of it is drawn by
// tools/scripts/art/make_space_merrow_icons.py. Then the sea itself as the builder makes it: a height for every tile,
// raised where there is land, and the passes that turn heights into ground and join it all up at the edges.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { Mineral } from "../turfs/turfs";
import { PlanetGrid, fbm } from "./planet_builder";
import { A, F, PLANET_SIZE, planetAreas, type Obj } from "./planet_parts";

export const ICON = "icons/vm/space/merrow";
export const TALL = "icons/vm/space/merrow_tall";
export const BIG = "icons/vm/space/merrow_big";
export const HUGE = "icons/vm/space/merrow_huge";
export const LIFE = "icons/vm/space/merrow_life";

/** Warm, wet and full of salt */
export const MERROW_AIR = "o2=22;n2=82;TEMP=301";
planetAreas("merrow", "Merrow", ["sound/ambience/shore.ogg", "sound/ambience/seag1.ogg", "sound/ambience/seag2.ogg", "sound/ambience/seag3.ogg"], ["sound/ambience/shore.ogg", "sound/effects/doorcreaky.ogg", "sound/ambience/ambimystery.ogg"]);
export const OUT = A("merrow");
export const HOUSE = `${OUT}/building`;
export const RUIN = `${OUT}/ruin`;
export const CAVE = `${OUT}/cave`;
/** The cloister has power of its own, and a quiet of its own */
export const CLOISTER = `${OUT}/building/cloister`;
defineType(CLOISTER, HOUSE, { name: "The Drowned Cloister", ambientsounds: ["sound/ambience/ambiholy.ogg", "sound/ambience/ambimystery.ogg", "sound/ambience/ambicha3.ogg"] });
export const LINER = `${OUT}/ruin/liner`;
defineType(LINER, RUIN, { name: "Wreck of the Halcyon Days" });

// ---- ground ----
const KEEP = { initialGasMix: MERROW_AIR, planetaryAtmos: true };
const HARD = { footstep: "floor", barefootstep: "hardbarefoot", clawfootstep: "hardclaw" };
const PLANK = { footstep: "wood", barefootstep: "woodbarefoot", clawfootstep: "woodclaw" };
export const SAND = F("merrow_sand");
function ground(id: string, name: string, desc: string, state: string, vars: Record<string, unknown> = {}): string {
  const t = F(`merrow_${id}`);
  defineType(t, "/turf/open/floor/plating/beach", { name, desc, icon: ICON, iconState: state, ...KEEP, baseturfs: { $type: SAND }, tiledDirt: false, ...vars });
  return t;
}
ground("sand", "sand", "Pale sand, half of it ground-up shell. It squeaks when you walk on it.", "sand");
export const DUNE = ground("dune", "dune grass", "Tough grass with its roots in sand. It is the only thing holding this island where it is.", "dune", { footstep: "grass", barefootstep: "grass", clawfootstep: "grass" });
export const MUD = ground("mud", "mangrove mud", "Black mud with a skin of water on it. It lets go of your boots one at a time.", "mud", { slowdown: 1 });
export const SHELLS = ground("shells", "shell bank", "Shells, a foot deep, sorted by size by a thousand years of tides.", "shellbank");
export const CAVEFLOOR = ground("cavefloor", "sea-cave floor", "Rock worn smooth by water that comes and goes.", "cavefloor", HARD);
export const SLAB = ground("slab", "Builders' paving", "Slabs of pale green stone, close enough jointed that nothing has ever grown between them. They are warmer than the air.", "slab", HARD);
export const INLAY = ground("inlay", "lit paving", "A channel let into the stone with light lying in it like water. It moves, if you watch it: always inward.", "inlay_ns", HARD);
export const BOARDS = ground("boards", "boardwalk", "Grey planks on piles, a tide's height above the water. Somebody replaced the bad ones, once.", "boards", PLANK);
export const INDOORS = ground("floorboards", "floorboards", "Planks scrubbed with sand until they are nearly white.", "floorboards", PLANK);
export const TEAK = ground("teak", "teak deck", "Promenade deck, holystoned daily by a machine until the day it wasn't. Weed has started on the seams.", "teak", PLANK);
export const PARQUET = ground("parquet", "ballroom floor", "Sprung parquet, laid in squares. It has buckled a little toward the middle, where the water stood.", "parquet", PLANK);
export const TILE = ground("tile", "galley tiles", "Navy and white, and still clean in the corners.", "liner_tile", HARD);
export const PLATE = ground("plate", "bare deck plate", "Steel, where the deck was stripped off it by the reef.", "deckplate", HARD);
export const CARPET = ground("carpet", "salt-stained carpet", "The line's own blue, with a tide mark across it.", "carpet", { icon: "icons/turf/floors/carpet.dmi", smooth: 1, color: "#8fa8d8", canSmoothWith: [{ $type: F("merrow_carpet") }], footstep: "carpet", barefootstep: "carpetbarefoot", clawfootstep: "carpetbarefoot" });

// ---- water ----
const WATER = "/turf/open/water/planetary/merrow";
defineType(WATER, "/turf/open/water/planetary", { name: "shallows", desc: "Knee deep, warm as a bath, and so clear you can count the shells.", icon: ICON, iconState: "shallow", ...KEEP, baseturfs: { $type: SAND }, slowdown: 0.5 });
function water(id: string, name: string, desc: string, state: string, vars: Record<string, unknown> = {}): string {
  defineType(`${WATER}/${id}`, WATER, { name, desc, iconState: state, ...vars });
  return `${WATER}/${id}`;
}
export const SHALLOW = WATER;
export const LAGOON = water("lagoon", "lagoon", "Waist deep over sand. You can wade it, slowly, with your arms up.", "lagoon", { slowdown: 2 });
/** planet_merrow_life.ts gives it its class: you swim it, and it tires you */
export const DEEP = water("deep", "deep water", "The bottom goes away here, and the water goes from green to black. You could swim it, if it wasn't far, and you weren't carrying much.", "deep", { slowdown: 4 });
/** It is this or wet sand, as the tide has it (planet_merrow_life.ts) */
export const FLAT = water("flat", "tidal flat", "Ribbed sand under a hand of water. When the tide is out it will be only the sand.", "flat_high", { slowdown: 0.5 });
export const WETSLAB = water("slab", "drowned paving", "The Builders' slabs, a foot under water, as level as the day they were laid.", "slab_wet", { slowdown: 0.5 });
export const isWater = (t: string) => t.startsWith(WATER);

/** The end of the world: the outer reef, where the whole ocean comes down */
export const BREAKERS = "/turf/closed/indestructible/merrow_breakers";
defineType(BREAKERS, "/turf/closed/indestructible", { name: "breakers", desc: "The outer reef. The whole weight of an ocean falls over on it, one wave at a time, and has never once stopped. Nothing you could build would go through that.", icon: ICON, iconState: "breakers", opacity: 0, initialGasMix: MERROW_AIR });
const FOG = `${BREAKERS}/fog`;
defineType(FOG, BREAKERS, { name: "spray", desc: "Spray, standing off the outer reef as high as a tower.", iconState: "breakers3", opacity: 1 });

// ---- rock and walls: each piece is drawn by the sides it shares with its own kind ----
const ORES: [string, number][] = [["iron", 30], ["silver", 14], ["titanium", 22], ["gold", 10], ["plasma", 14], ["uranium", 5], ["diamond", 2]];
export const REEF = "/turf/closed/mineral/planet/merrow";
export const VEIN = (ore: string) => `/turf/closed/mineral/${ore}/planet/merrow`;
const reefVars = { name: "reef rock", desc: "Coral, a very long time dead and gone to stone. There are shells in it that nothing living fits.", icon: ICON, iconState: "reefs_15", smooth: 0, smoothIcon: null, turfType: { $type: CAVEFLOOR }, baseturfs: { $type: CAVEFLOOR }, initialGasMix: MERROW_AIR };
/** The game's rock is drawn from a smoothing sheet, set back four pixels: this has its own drawing, and is not */
class ReefRock extends Mineral {
  override type = REEF;
  override initialize() {
    super.initialize();
    this.pixelX = 0;
    this.pixelY = 0;
  }
}
defineType(REEF, "/turf/closed/mineral", reefVars);
registerType(REEF, ReefRock);
for (const [ore] of ORES) {
  defineType(VEIN(ore), `/turf/closed/mineral/${ore}`, reefVars);
  registerType(VEIN(ore), ReefRock);
}
export const isReef = (t: string) => t.startsWith("/turf/closed/mineral");
export const BWALL = "/turf/closed/indestructible/merrow_cloister";
defineType(BWALL, "/turf/closed/indestructible", { name: "Builders' wall", desc: "Pale green stone in courses as long as a boat. There is a line of light along the top of it. No tool has ever marked it, and people have tried.", icon: ICON, iconState: "bwall_0", initialGasMix: MERROW_AIR });
export const HULL = "/turf/closed/wall/mineral/titanium/merrow";
defineType(HULL, "/turf/closed/wall/mineral/titanium", { name: "liner's hull", desc: "White paint, a navy stripe, and rust coming through both.", icon: ICON, iconState: "hull_0", smooth: 0, canSmoothWith: null, baseturfs: { $type: PLATE }, initialGasMix: MERROW_AIR });
export const TIMBER = "/turf/closed/wall/mineral/wood/merrow";
defineType(TIMBER, "/turf/closed/wall/mineral/wood", { name: "plank wall", desc: "Ship's timber on end, tarred at the seams, under a roof of dried weed.", icon: ICON, iconState: "timber_0", smooth: 0, canSmoothWith: null, baseturfs: { $type: BOARDS }, initialGasMix: MERROW_AIR });
const WALLS: Record<string, string> = { [BWALL]: "bwall", [HULL]: "hull", [TIMBER]: "timber" };

export const MARK = "/obj/effect/turf_decal/merrow";
defineType(MARK, "/obj/effect/turf_decal", { icon: ICON, iconState: "shore_1" });
export const mark = (iconState: string): Obj => ({ type: MARK, vars: { iconState } });

// ---- doors ----
export const SLATE_DOOR = "/obj/structure/mineral_door/merrow_slate";
defineType(SLATE_DOOR, "/obj/structure/mineral_door", { name: "stone leaf", desc: "A slab as thick as your arm is long, hung on one pin. It opens with a finger.", icon: ICON, iconState: "slate", openSound: "sound/effects/stonedoor_openclose.ogg", closeSound: "sound/effects/stonedoor_openclose.ogg", resistanceFlags: 64, maxIntegrity: 100000 });

// ---- what stands and lies about ----
const S = "/obj/structure/merrow";
defineType(S, "/obj/structure", { name: "flotsam", icon: ICON, iconState: "driftwood", anchored: true, density: false, maxIntegrity: 100 });
export function thing(id: string, name: string, desc: string, state: string, vars: Record<string, unknown> = {}, parent = S): string {
  const t = parent === S ? `${S}/${id}` : `${parent}/merrow_${id}`;
  defineType(t, parent, { name, desc, icon: ICON, iconState: state, anchored: true, ...vars });
  return t;
}
/** Two tiles tall: it covers whoever stands behind it */
const HIGH = { icon: TALL, layer: 4.2, density: true };
const LOW = { layer: 2.1 };
const CENTRED = { pixelX: -16 };

// the reef
const CORALS: [string, string, string][] = [
  ["coral_branch_pink", "staghorn coral", "A thicket of pink antlers. Small fish live in it and look out."],
  ["coral_branch_orange", "staghorn coral", "A thicket of orange antlers, sharp enough to cut a boot."],
  ["coral_branch_violet", "staghorn coral", "A violet thicket, the tips of it paler where it is growing."],
  ["coral_brain_gold", "brain coral", "A gold boulder, folded all over. It is one animal, or a hundred thousand."],
  ["coral_brain_teal", "brain coral", "A teal boulder, folded all over, older than anything with a name here."],
  ["coral_brain_pink", "brain coral", "A pink boulder, folded all over."],
  ["coral_fan_violet", "sea fan", "A net of violet lace, set square across the current."],
  ["coral_fan_orange", "sea fan", "A net of orange lace, set square across the current."],
  ["coral_table_teal", "table coral", "A flat plate on a stalk. Something is asleep under it."],
  ["coral_table_gold", "table coral", "A flat gold plate on a stalk, wide enough to dine off."],
  ["coral_tube_orange", "tube sponge", "Orange chimneys, breathing. Put a hand over one and it holds its breath."],
  ["coral_tube_violet", "tube sponge", "Violet chimneys, breathing, all at slightly different times."],
];
export const CORAL = CORALS.map(([state, name, desc]) => thing(state, name, desc, state, { maxIntegrity: 40 }));
export const DEAD_CORAL = thing("coral_dead", "bleached coral", "White, and light as pumice. It rings if you flick it.", "coral_branch_white");
export const ANEMONE = thing("anemone", "anemone", "It turns toward your shadow.", "anemone", LOW);
export const SEAGRASS = [thing("seagrass", "seagrass", "A meadow, lying down in the current and getting up again.", "seagrass", LOW), thing("seagrass2", "seagrass", "A meadow, lying down in the current and getting up again.", "seagrass2", LOW)];
export const WRACK = [thing("wrack", "tide wrack", "Weed, shell and a bit of rope, in the line where the last tide gave up.", "wrack", LOW), thing("wrack2", "tide wrack", "Weed, shell, and one glass float with somebody's breath in it.", "wrack2", LOW)];
export const DRIFTWOOD = [thing("driftwood", "driftwood", "A branch from some other shore, sanded and salted to silver.", "driftwood"), thing("driftwood2", "driftwood", "Two spars, still lashed at one end.", "driftwood2")];
export const STARFISH = thing("starfish", "sun star", "It is walking. Come back in an hour and it will have got somewhere.", "starfish", LOW);
export const SEASHELLS = thing("shells", "shells", "None of them is empty. Look, and something looks back.", "shells", LOW);
export const MANGROVE = ["mangrove", "mangrove2", "mangrove3"].map((s) => thing(s, "mangrove", "A tree standing on tiptoe in the mud. The tide goes in and out through its roots, and it makes land, an inch a year.", s, { icon: BIG, density: true, layer: 4.2, maxIntegrity: 200, ...CENTRED }));
export const PALM = "/obj/structure/flora/tree/palm";

// the village
export const LAMP = thing("lamp", "lit lamp", "A cell lamp on a bracket. The glass is clean and the light is steady. Nobody has been here for eleven years.", "lamp", { ...HIGH, lightRange: 4, lightPower: 0.8, lightColor: "#ffcf7a" });
export const LAMP_DEAD = thing("lamp_dead", "dark lamp", "A cell lamp on a bracket. This one has gone out.", "lamp_dead", HIGH);
export const NETPOLE = thing("netpole", "hung net", "A net hung to dry on two poles, with floats along the foot of it. There are two fish in it, dried as hard as shingles.", "netpole", HIGH);
export const FISHRACK = thing("fishrack", "fish rack", "Split fish on a pole. They were done eleven years ago, and in this air they would still eat.", "fishrack", { density: true });
export const KELPRACK = thing("kelprack", "kelp rack", "Kelp hung to dry. It rattles.", "kelprack", { density: true });
export const POT = thing("pot", "crab pot", "Withies and net, with a stone in the bottom and a way in but not out.", "pot", { density: true, anchored: false });
export const PILE = thing("pile", "mooring pile", "A trunk driven into the seabed, with a turn of rope worn into it.", "pile", { density: true });
export const FLOATS = thing("floats", "float line", "A rope of cork floats, with the kelp hanging off it below.", "float_line", LOW);
export const BUOY = thing("buoy", "marker buoy", "Red and white, with a lamp on a stalk. It nods.", "buoy", { density: true, lightRange: 2, lightPower: 0.5, lightColor: "#ffe08a" });
export const NOTICE = thing("notice", "notice board", "Boards on two posts.", "signboard", { density: true });
export const ROPE = (side: "n" | "s" | "e" | "w") => `${S}/rope_${side}`;
export const BRASS = (side: "n" | "s" | "e" | "w") => `${S}/brass_${side}`;
for (const s of ["n", "s", "e", "w"] as const) {
  thing(`rope_${s}`, "rope rail", "Two turns of rope between posts, for the dark and the drunk.", `rope_${s}`, { layer: s === "s" ? 4.1 : 2.9 });
  thing(`brass_${s}`, "ship's rail", "Brass on white stanchions. Two hundred people leaned on it to look at the moonlight.", `brass_${s}`, { layer: s === "s" ? 4.1 : 2.9 });
}
export const BOWL = "/obj/item/trash/merrow_bowl";
defineType(BOWL, "/obj/item/trash", { name: "supper bowl", desc: "Fish stew, set solid, with the spoon standing up in it. One mouthful has been taken.", icon: ICON, iconState: "bowl" });
export const BOOTS = [0, 1, 2, 3].map((n) => thing(`boots${n}`, ["pair of sea boots", "pair of rubber boots", "pair of small boots", "pair of patent leather shoes"][n], ["Left neatly, side by side, toes to the door.", "Left neatly, side by side, toes to the door. The laces are tucked in.", "Left neatly, side by side, toes to the door. They would fit a child of six.", "Not a fisher's. Evening shoes, for dancing in, side by side with the rest."][n], `boots${n}`, LOW));

// the liner
export const LOUNGER = thing("lounger", "deck lounger", "Teak slats and the ghost of a striped cushion.", "lounger");
export const LOUNGER_TIPPED = thing("lounger_tipped", "tipped lounger", "Somebody got up from it in a hurry.", "lounger_tipped");
export const TORN = [thing("torn", "torn plating", "Hull plate, folded like paper.", "torn"), thing("torn2", "torn plating", "Hull plate and somebody's cabin door.", "torn2")];
export const PORTHOLE = thing("porthole", "porthole", "Brass, dogged shut. There is sea on both sides of it now.", "porthole", { layer: 3.4 });
export const PORTHOLE_LIT = thing("porthole_lit", "lit porthole", "Brass, dogged shut, with a light behind it. The emergency cells were rated for thirty years.", "porthole_lit", { layer: 3.4, lightRange: 2, lightPower: 0.6, lightColor: "#ffe3a0" });
export const LIFERING = thing("lifering", "life ring", "HALCYON DAYS. CANDLEWICK. There is nobody in it.", "lifering", { layer: 3.4 });
export const LIFEBOAT = thing("lifeboat", "lifeboat", "Number four, of eight. The oars are shipped, the biscuit is gone, and it was pulled up the beach by people who meant to come back to it.", "lifeboat", { icon: BIG, density: true, ...CENTRED });
export const FUNNEL = thing("funnel", "ship's funnel", "The liner's one funnel, which was only ever for show. It came down when her back broke.", "funnel", { icon: BIG, density: true, ...CENTRED });
export const CHANDELIER = thing("chandelier", "fallen chandelier", "Four hundredweight of cut glass. It came down in the last waltz.", "chandelier", { icon: BIG, density: true, ...CENTRED, lightRange: 2, lightPower: 0.4, lightColor: "#d7f0f4" });
export const SUITCASE = "/obj/structure/closet/crate/merrow_suitcase";
defineType(SUITCASE, "/obj/structure/closet/crate", { name: "passenger's trunk", desc: "Labels from nine worlds. The last one says MERROW: THE LAMPS!", icon: ICON, iconState: "suitcase", anchored: false });

// the Builders'
export const COLUMN = thing("column", "Builders' column", "A drum of pale stone as thick as a mast, with lights in it that climb very slowly.", "column", { ...HIGH, lightRange: 3, lightPower: 0.7, lightColor: "#8ff5e2", resistanceFlags: 64 });
export const COLUMN_BROKEN = thing("column_broken", "broken column", "It didn't fall. Something came up through it.", "column_broken", { ...HIGH, resistanceFlags: 64 });
export const LISTENER = [0, 1, 2].map((n) => thing(`listener${n}`, "the listener", ["A tall figure in a hood, leaning a little, one hand to the side of its head. All of them lean the same way: down.", "A tall figure in a hood with a light held in both hands, as you would hold a bowl of water.", "A tall figure in a hood. The face has been broken off, neatly, and is nowhere about."][n], `listener${n}`, { ...HIGH, resistanceFlags: 64, ...(n === 1 ? { lightRange: 2, lightPower: 0.6, lightColor: "#8ff5e2" } : {}) }));
export const PEW = thing("pew", "stone bench", "A bench cut for somebody with longer legs than you, and worn hollow in five places.", "pew", { layer: 2.8 });
export const GAUGE = thing("gauge", "tide gauge", "A needle of stone with marks cut up it. The lit one is far below the water that stands round it.", "tide_gauge", { ...HIGH, resistanceFlags: 64, lightRange: 1, lightPower: 0.5, lightColor: "#8ff5e2" });
export const TABLET = [
  ["cut stone: the lamp", "A lamp, with four circles close round it, cut deep. Outside them are four more, only scratched, as if whoever held the chisel hadn't been sure they were allowed."],
  ["cut stone: the ebb", "Line after line of waves, each shorter than the one above it. The last line is a single stroke. Under it, small, somebody has cut the marks of feet."],
  ["cut stone: the door", "Tall figures in a row, walking to an open door. They are carrying nothing. The nearest to it has turned to look back out of the stone, at you."],
  ["cut stone: the bell", "A bell, with nobody ringing it."],
].map(([name, desc], n) => thing(`tablet${n}`, name, desc, `tablet${n}`, { layer: 3.4, resistanceFlags: 64 }));
export const WALL_LAMP = thing("wall_lamp", "Builders' lamp", "A globe of light in a stone cup. There is nothing in the cup.", "wall_lamp", { layer: 3.4, lightRange: 4, lightPower: 0.8, lightColor: "#8ff5e2", resistanceFlags: 64 });
export const WHEEL = thing("wheel", "the wheel in the floor", "Cut into the floor and inlaid: a lamp the colour of an old star, four bright worlds in a ring round it, and outside them four more circles that are only stone. The southernmost of those has a wave in it.", "wheel", { icon: HUGE, pixelX: -32, pixelY: -32, layer: 2.05, resistanceFlags: 64, mouseOpacity: 1 });

// the whale
/** Up the picture from the spine or down it, bowed back east or west */
export const RIB = (way: "u" | "d", back: "e" | "w") => `${S}/rib_${way}${back}`;
for (const s of ["ue", "uw", "de", "dw"]) thing(`rib_${s}`, "whale rib", "A rib as long as two doors end to end, furred with weed at the tip.", `rib_${s}`, HIGH);
export const VERTEBRA = thing("vertebra", "whale vertebra", "A knuckle of a spine, as big as a stool. People have used it as one.", "vertebra");
export const SKULL = thing("skull", "whale skull", "You could stand up in it. The eye sockets have small crabs in them, who take turns.", "whale_skull", { icon: BIG, density: true, ...CENTRED });

/** Hangs on the wall north of its tile */
export const onWall = (type: string, pixelX = 0): Obj => ({ type, vars: { pixelY: 28, pixelX } });

// ================= the sea, as it is being made =================
const N = PLANET_SIZE;
/** Heights: what a tile is, by how high the ground there stands */
export const H = { lagoon: 0.2, shallow: 0.36, flat: 0.5, sand: 0.58, dune: 0.86, rock: 1.3 };
export type Pt = [number, number];

export class Sea {
  readonly h = new Float32Array(N * N);
  /** Tiles something is built on: the passes that lay and dress the ground leave them be. 2 is no place for growth either */
  readonly lock = new Uint8Array(N * N);
  /** Where the worth-seeing places are, for whatever points to them */
  readonly places: Record<string, Pt> = {};
  constructor(readonly g: PlanetGrid, readonly seed: number) {}

  i(x: number, y: number) {
    return (y - 1) * N + (x - 1);
  }
  inside(x: number, y: number) {
    return x >= 4 && y >= 4 && x <= N - 3 && y <= N - 3;
  }
  noise(x: number, y: number, scale: number, off: number) {
    return fbm(x, y, scale, this.seed + off);
  }
  t(x: number, y: number) {
    return this.g.getTurf(x, y) ?? BREAKERS;
  }
  /** An island: a ragged hump that is `top` high in the middle and level with the sea's floor at its edge */
  island(cx: number, cy: number, rx: number, ry: number, top: number, off: number, rag = 0.7) {
    const reach = 1.5;
    for (let y = Math.floor(cy - ry * reach); y <= cy + ry * reach; y++) {
      for (let x = Math.floor(cx - rx * reach); x <= cx + rx * reach; x++) {
        if (!this.inside(x, y)) continue;
        const d = Math.hypot((x - cx) / rx, (y - cy) / ry) + (this.noise(x, y, 9, off) - 0.5) * rag;
        if (d >= reach) continue;
        const v = top * Math.min(1, 1.45 * (1 - (d / reach) ** 1.6));
        const k = this.i(x, y);
        if (v > this.h[k]) this.h[k] = v;
      }
    }
  }
  /** Ground no lower than this, and no higher than that, over a box */
  level(x0: number, y0: number, x1: number, y1: number, lo: number, hi = 9, ragged = 0) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        // A ragged one has no straight sides: the nearer the edge, the more of it is left as it was
        const edge = Math.min(x - x0, y - y0, x1 - x, y1 - y);
        if (!this.inside(x, y) || (edge < ragged && this.noise(x, y, 5, 19) > 0.36 + (edge / ragged) * 0.34)) continue;
        this.h[this.i(x, y)] = Math.min(hi, Math.max(lo, this.h[this.i(x, y)]));
      }
    }
  }
  /** A bar of sand from one place to another that wanders, with shallows either side: the ways between the islands */
  bar(points: Pt[], wide = 1.3, wob = 4, off = 77) {
    for (let i = 0; i + 1 < points.length; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[i + 1];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      for (let s = 0; s <= len; s += 0.5) {
        const t = s / len;
        const across = (this.noise(ax + s, ay + i * 9, 10, off) - 0.5) * 2 * wob * Math.sin(Math.PI * t);
        const cx = ax + (bx - ax) * t - ((by - ay) / len) * across;
        const cy = ay + (by - ay) * t + ((bx - ax) / len) * across;
        const w = wide + (this.noise(cx, cy, 5, off + 1) - 0.5) * 1.6;
        for (let y = Math.floor(cy - w - 5); y <= cy + w + 5; y++) {
          for (let x = Math.floor(cx - w - 5); x <= cx + w + 5; x++) {
            if (!this.inside(x, y)) continue;
            const d = Math.hypot(x - cx, y - cy);
            const v = d <= w ? 0.64 : d <= w + 1.2 ? 0.52 : d <= w + 3 ? 0.42 : d <= w + 5 ? 0.26 : 0;
            const k = this.i(x, y);
            if (v > this.h[k]) this.h[k] = v;
            // The way itself is never under rock
            if (d <= Math.max(1, w) && this.h[k] > 1.2) this.h[k] = 1;
          }
        }
      }
    }
  }
  /** Heights into ground */
  pour() {
    const { g } = this;
    for (let y = 1; y <= N; y++) {
      for (let x = 1; x <= N; x++) {
        g.setArea(x, y, OUT);
        const edge = Math.min(x - 1, y - 1, N - x, N - y);
        if (edge < 3) {
          g.setTurf(x, y, edge === 0 ? FOG : BREAKERS, edge === 1 ? { iconState: "breakers2" } : undefined);
          continue;
        }
        const h = this.h[this.i(x, y)];
        const n = this.noise(x, y, 7, 31);
        let t = DEEP;
        if (h >= H.rock) t = REEF;
        else if (h >= H.dune) t = n > 0.4 ? DUNE : SAND;
        else if (h >= H.sand) t = n > 0.72 ? SHELLS : SAND;
        else if (h >= H.flat) t = n > 0.5 ? FLAT : SHALLOW;
        else if (h >= H.shallow) t = SHALLOW;
        else if (h >= H.lagoon) t = LAGOON;
        g.setTurf(x, y, t);
      }
    }
  }

  /** A tile something is built on: nothing of the land's own goes there after this */
  build(x: number, y: number, turf?: string, vars?: Record<string, unknown>, area?: string) {
    if (!this.inside(x, y)) return;
    this.lock[this.i(x, y)] = 2;
    if (turf) this.g.setTurf(x, y, turf, vars);
    if (area) this.g.setArea(x, y, area);
  }
  claim(x0: number, y0: number, x1: number, y1: number, how = 2) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (this.inside(x, y)) this.lock[this.i(x, y)] = Math.max(how, this.lock[this.i(x, y)]);
  }
  /** Things put on a tile, which is then taken */
  put(x: number, y: number, ...objs: Obj[]) {
    for (const ob of objs) typeof ob === "string" ? this.g.add(x, y, ob) : this.g.add(x, y, ob.type, ob.vars);
    if (this.inside(x, y)) this.lock[this.i(x, y)] = Math.max(1, this.lock[this.i(x, y)]);
  }
  /** Boards from here to there, one or two wide, on piles where there is water beside them */
  walk(ax: number, ay: number, bx: number, by: number, width = 1) {
    const up = ax === bx;
    for (let y = Math.min(ay, by); y <= Math.max(ay, by) + (up ? 0 : width - 1); y++) {
      for (let x = Math.min(ax, bx); x <= Math.max(ax, bx) + (up ? width - 1 : 0); x++) {
        if (this.t(x, y) === BOARDS || this.t(x, y) === INDOORS || this.t(x, y) === TIMBER) continue;
        this.g.clearObjs(x, y);
        this.build(x, y, BOARDS, { iconState: `${up ? "boards" : "boards_v"}${this.noise(x, y, 2, 61) > 0.55 ? "2" : ""}` });
      }
    }
  }

  // ---- when all of it is there ----
  /** Rock and walls are given the piece that fits their neighbours; water and sand are given their edges; ground that
   *  has more than one drawing is given one of them */
  finish() {
    const { g } = this;
    const SIDES: [number, number, number][] = [[NORTH, 0, 1], [SOUTH, 0, -1], [EAST, 1, 0], [WEST, -1, 0]];
    const CORNERS: [string, number, number, number][] = [["nw", -1, 1, NORTH | WEST], ["ne", 1, 1, NORTH | EAST], ["sw", -1, -1, SOUTH | WEST], ["se", 1, -1, SOUTH | EAST]];
    const maskOf = (x: number, y: number, same: (x: number, y: number) => boolean) => SIDES.reduce((m, [d, dx, dy]) => (same(x + dx, y + dy) ? m | d : m), 0);
    const opening = (x: number, y: number) => g.objsAt(x, y).some((a) => a.type.startsWith("/obj/structure/mineral_door") || a.type.startsWith("/obj/machinery/door") || a.type.startsWith("/obj/structure/window"));
    /** Edges of one family laid over a tile, along the sides and round the corners where `there` is so */
    const edge = (x: number, y: number, family: string, there: (x: number, y: number) => boolean) => {
      const m = maskOf(x, y, there);
      if (m) g.add(x, y, MARK, { iconState: `${family}_${m}` });
      for (const [q, dx, dy, bits] of CORNERS) if (!(m & bits) && there(x + dx, y + dy)) g.add(x, y, MARK, { iconState: `${family}_${q}` });
    };
    const dry = (x: number, y: number) => {
      const t = this.t(x, y);
      return t === SAND || t === DUNE || t === SHELLS || t === MUD;
    };
    const beach = (x: number, y: number) => dry(x, y) && this.t(x, y) !== MUD;
    const wet = (x: number, y: number) => {
      const t = this.t(x, y);
      return isWater(t) && t !== FLAT && t !== WETSLAB;
    };
    const shoal = (x: number, y: number) => {
      const t = this.t(x, y);
      return t === SHALLOW || t === FLAT || dry(x, y);
    };
    const beyondDeep = (x: number, y: number) => t0(x, y) !== DEEP && !t0(x, y).startsWith(BREAKERS) && t0(x, y) !== BOARDS && !isReef(t0(x, y));
    const t0 = (x: number, y: number) => this.t(x, y);
    const is = (kind: string) => (x: number, y: number) => this.t(x, y) === kind;
    const sandy = (x: number, y: number) => t0(x, y) === SAND || t0(x, y) === DUNE;
    const pickOf = (x: number, y: number, states: string[]) => states[Math.floor(this.noise(x * 3, y * 3, 2, 88) * 5.3 + x * 7 + y * 13) % states.length];
    for (let y = 1; y <= N; y++) {
      for (let x = 1; x <= N; x++) {
        const t = this.t(x, y);
        const has = g.turfVars[this.i(x, y)];
        if (isReef(t)) {
          const m = maskOf(x, y, (a, b) => isReef(this.t(a, b)) || this.t(a, b).startsWith(BREAKERS));
          const round = SIDES.map(([, dx, dy]) => this.t(x + dx, y + dy));
          const base = round.some((r) => r === CAVEFLOOR) ? "c" : round.some(isWater) ? "w" : "s";
          g.setTurf(x, y, t, { ...has, iconState: m === 15 ? `reefw_15${pickOf(x, y, ["a", "b", "c"])}` : `reef${base}_${m}` });
        } else if (WALLS[t]) {
          const m = maskOf(x, y, (a, b) => this.t(a, b) === t || opening(a, b));
          g.setTurf(x, y, t, { ...has, iconState: `${WALLS[t]}_${m}` });
        } else if (t === DEEP) {
          if (this.noise(x, y, 11, 41) > 0.5) g.setTurf(x, y, t, { iconState: "deep2" });
          edge(x, y, "drop", beyondDeep);
        } else if (t === LAGOON) {
          edge(x, y, "shoal", shoal);
          edge(x, y, "shore", beach);
          edge(x, y, "bank", is(MUD));
        } else if (t === SHALLOW) {
          if ((x * 5 + y * 3) % 7 > 3) g.setTurf(x, y, t, { iconState: "shallow2" });
          edge(x, y, "flats", is(FLAT));
          edge(x, y, "shore", beach);
          edge(x, y, "bank", is(MUD));
        } else if (t === SAND) {
          g.setTurf(x, y, t, { iconState: this.noise(x, y, 6, 43) > 0.56 ? pickOf(x, y, ["sand3", "sand4"]) : pickOf(x, y, ["sand", "sand2"]) });
          edge(x, y, "wet", wet);
          edge(x, y, "shell", is(SHELLS));
          edge(x, y, "grass", is(DUNE));
          edge(x, y, "bank", is(MUD));
        } else if (t === SHELLS) {
          g.setTurf(x, y, t, { iconState: pickOf(x, y, ["shellbank", "shellbank2"]) });
          edge(x, y, "wet", wet);
          edge(x, y, "grass", is(DUNE));
        } else if (t === DUNE) g.setTurf(x, y, t, { iconState: pickOf(x, y, ["dune", "dune2"]) });
        else if (t === MUD) g.setTurf(x, y, t, { iconState: pickOf(x, y, ["mud", "mud2"]) });
        else if (t === CAVEFLOOR) g.setTurf(x, y, t, { iconState: pickOf(x, y, ["cavefloor", "cavefloor2"]) });
        else if (t === TEAK && !has) g.setTurf(x, y, t, { iconState: pickOf(x, y, ["teak", "teak2"]) });
        else if (t === PLATE && !has) g.setTurf(x, y, t, { iconState: pickOf(x, y, ["deckplate", "deckplate2"]) });
        else if (t === SLAB || t === INLAY) {
          if (!has) g.setTurf(x, y, t, { iconState: this.noise(x, y, 3, 44) > 0.68 ? "slab4" : pickOf(x, y, ["slab", "slab2", "slab3"]) });
          edge(x, y, "blown", sandy);
        }
      }
    }
  }
}
/** The ore a vein of the reef holds */
export function oreFor(r: number): string {
  const all = ORES.reduce((n, [, w]) => n + w, 0);
  let k = r * all;
  for (const [ore, w] of ORES) if ((k -= w) < 0) return ore;
  return "iron";
}
export const isTurf = (T: unknown): T is Turf => T instanceof Turf;
