// What Carrow is made of (a departure, docs/2026-12-21-frontier.md): its dust, its rock and the Builders' masonry, the
// things that stand in their city, the levers and signs that open what they shut, and what can be carried away. The
// sentinels are in planet_carrow_life.ts; the places are drawn in the other planet_carrow files.
//
// Sprites: tools/scripts/art/make_space_carrow_icons.py.
import type { MapAtom } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Paper } from "../items/paperwork";
import { PodDoor } from "../machinery/doors";
import { Living } from "../mobs/living";
import { SimpleAnimal } from "../mobs/simple";
import { Structure } from "../objects/structures";
import { Weather, registerWeather } from "../weather";
import { pick, rand } from "../util";
import { A, F, ORE_ROCK, PLAIN_ROCK, ROCK, RUIN_SOUNDS, planetAreas, planetFloor, planetRock } from "./planet_parts";

const ICON = (sheet: string) => `icons/vm/space/carrow${sheet ? `_${sheet}` : ""}`;
export const CARROW_ICONS = ICON("");
export const CARROW_MOBS = ICON("mobs");
/** Nothing to breathe: a breath of carbon dioxide so thin that a gauge calls it nothing, and very cold */
export const CARROW_AIR = "co2=0.02;TEMP=120";
const T = (path: string) => ({ $type: path });

// ================= the ground =================
/** Regolith in three shades. `dust` is the plain, `mare` the dark lowland, `pale` what a crater threw out */
const DUST_VARS = { icon: ICON("ground"), floorVariance: 30, footstep: "sand" };
planetFloor("carrow_dust", "/turf/open/floor/plating/asteroid", CARROW_AIR, { ...DUST_VARS, name: "regolith", desc: "Grey powder, fine as flour. A footprint here will outlast whoever made it.", iconState: "dust", iconPlating: "dust", environmentType: "dust" });
planetFloor("carrow_mare", "/turf/open/floor/plating/asteroid", CARROW_AIR, { ...DUST_VARS, name: "dark regolith", desc: "Old lava, ground to powder by nothing but time.", iconState: "mare", iconPlating: "mare", environmentType: "mare" });
planetFloor("carrow_pale", "/turf/open/floor/plating/asteroid", CARROW_AIR, { ...DUST_VARS, name: "pale regolith", desc: "Bright stuff from deep down, thrown up here by something falling.", iconState: "pale", iconPlating: "pale", environmentType: "pale" });
export const DUST = F("carrow_dust");
export const MARE = F("carrow_mare");
export const PALE = F("carrow_pale");
const ORES: Record<string, number> = { iron: 40, plasma: 6, silver: 18, titanium: 26, gold: 14, uranium: 10, diamond: 3, bscrystal: 4 };
planetRock("carrow", DUST, CARROW_AIR, "/turf/closed/mineral", ORES);
// The same rock again, cut from this world's own sheet
const ROCK_LOOK = { icon: ICON("rock"), smoothIcon: ICON("rock"), iconState: "rock", turfType: T(DUST), baseturfs: T(DUST), initialGasMix: CARROW_AIR };
defineType(PLAIN_ROCK("carrow"), "/turf/closed/mineral", { ...ROCK_LOOK, name: "grey rock", desc: "Old lava, older than the city. It has never been rained on." });
for (const ore of Object.keys(ORES)) defineType(ORE_ROCK(ore, "carrow"), `/turf/closed/mineral/${ore}`, ROCK_LOOK);
defineType(ROCK("carrow"), "/turf/closed/mineral/random", { ...ROCK_LOOK, mineralChance: 12, mineralSpawnChanceList: Object.fromEntries(Object.entries(ORES).map(([ore, w]) => [ORE_ROCK(ore, "carrow"), w])) });

/** The Builders' floors: nothing brought here will lift one */
export const PAVE = (id: string) => `/turf/open/indestructible/carrow/${id}`;
defineType("/turf/open/indestructible/carrow", "/turf/open/indestructible", { icon: ICON("floor"), iconState: "slab0", initialGasMix: CARROW_AIR, planetaryAtmos: true, footstep: "floor", baseturfs: T("/turf/open/indestructible/carrow") });
const pave = (id: string, name: string, desc: string, vars: Record<string, unknown> = {}) => {
  defineType(PAVE(id), "/turf/open/indestructible/carrow", { name, desc, baseturfs: T(PAVE(id)), ...vars });
  return PAVE(id);
};
export const SLAB = pave("slab", "city paving", "Pale stone, cut in squares a stride and a half across. Not one of yours: one of theirs.");
export const DARK = pave("dark", "dark paving", "Blue-black stone, polished once. It is still smooth enough to skate on.", { iconState: "dark0" });
export const BOARD = pave("board", "narrow paving", "Long greenish slabs laid like floorboards, by somebody who had heard of wood.", { iconState: "board0" });
export const PLATE = pave("plate", "bronze plate", "Bronze as thick as a hand, gone green where something used to drip.", { iconState: "plate0" });
export const GRATE = pave("grate", "bronze grating", "It is a long way down. Nothing is moving.", { iconState: "grate" });
export const FROZEN = pave("frozen", "frozen air", "Nitrogen, oxygen, a little argon: a city's worth of breath, lying on the floor where it fell. It smokes where you tread.", { iconState: "frozen0", slowdown: 1, footstep: "sand" });
export const WARD_FLOOR = pave("ward", "ward paving", "Dark glass with a green square let into every slab. The line it makes is very plain. Something wants you to know exactly where it is.", { iconState: "ward0" });
export const COURT = pave("court", "the Lamp Court", "Nine worlds on nine rings of bronze, set in a floor of black stone about the foot of the Lamp.", { icon: ICON("court"), iconState: "court_13_13" });
export const TIER = pave("tier", "amphitheatre", "Steps cut for longer legs than yours, ring under ring, down to where the engine stands.", { icon: ICON("court"), iconState: "tier_12_12" });
export const THRESHOLD = pave("threshold", "worn threshold", "The stone is worn into a track as deep as your ankle, narrowing towards the Gate. Every footprint in it points the same way.", { icon: ICON("court"), iconState: "gate_7_4" });
/** How many ways each floor is drawn */
export const LOOKS: Record<string, [string, number]> = { [SLAB]: ["slab", 8], [DARK]: ["dark", 6], [BOARD]: ["board", 6], [PLATE]: ["plate", 4], [FROZEN]: ["frozen", 4], [WARD_FLOOR]: ["ward", 4] };

export const WALL = "/turf/closed/indestructible/carrow";
defineType(WALL, "/turf/closed/indestructible", { name: "colossal masonry", desc: "Blocks the size of a lifeboat, fitted so close that a sheet of paper won't go between them. A bronze band runs along the top, and a thread of green light inside that, as if somebody had only just gone out.", icon: ICON("wall"), iconState: "masonry", smooth: 1, canSmoothWith: [WALL], explosionBlock: 50, baseturfs: T(DUST), initialGasMix: CARROW_AIR });
/** The edge of the world: the same hills, and no digging out of them */
export const EDGE = "/turf/closed/indestructible/carrow_edge";
defineType(EDGE, "/turf/closed/indestructible/rock", { name: "grey rock", desc: "It goes on like that to the horizon.", icon: ICON("rock"), iconState: "rock", smooth: 6, pixelX: -4, pixelY: -4, canSmoothWith: ["/turf/closed/mineral", "/turf/closed/indestructible/carrow_edge"], initialGasMix: CARROW_AIR });

// ---- areas ----
export const OUT = A("carrow");
planetAreas("carrow", "Carrow", ["sound/ambience/ambimystery.ogg", "sound/ambience/ambiodd.ogg", "sound/ambience/ambiruin2.ogg"], ["sound/ambience/ambitech.ogg"]);
/** Inside the city: whatever powers the doors has never been found, and has never stopped */
export const INSIDE = `${OUT}/city`;
/** Where the wardens' writ runs */
export const WARD = `${OUT}/ward`;
export const CAMP = `${OUT}/building`;
const powered = { outdoors: false, requiresPower: false, alwaysUnpowered: false, powerEnviron: true, powerEquip: true, powerLight: true };
defineType(INSIDE, OUT, { ...powered, name: "the City of Carrow", ambientsounds: RUIN_SOUNDS });
defineType(WARD, INSIDE, { name: "Carrow Ward" });
defineType(CAMP, OUT, { ...powered, name: "Meridian Society Camp", ambientsounds: ["sound/ambience/ambitech.ogg", "sound/ambience/ambimystery.ogg"] });

// ================= marks on the floor: gone into the turf as soon as the map is made =================
const DECAL = "/obj/effect/turf_decal/carrow";
defineType(DECAL, "/obj/effect/turf_decal", { icon: ICON("ground"), iconState: "shade_full" });
export const SHADE = (how: "full" | "low" | "high") => `${DECAL}/shade_${how}`;
for (const how of ["full", "low", "high"]) defineType(`${DECAL}/shade_${how}`, DECAL, { iconState: `shade_${how}` });
export const TRACK = (kind: "boots" | "wheels", way: "ns" | "ew") => `${DECAL}/${kind}_${way}`;
for (const kind of ["boots", "wheels"]) for (const way of ["ns", "ew"]) defineType(`${DECAL}/${kind}_${way}`, DECAL, { iconState: `${kind}_${way}` });
const SIDES = ["ns", "ew", "ne", "nw", "se", "sw", "nse", "nsw", "new", "sew", "nsew", "n", "s", "e", "w"];
/** A strip let into the floor, of bronze or of light, named by the sides of the tile it runs to */
export const STRIP = (kind: "inlay" | "vein", sides: string) => `${DECAL}/${kind}_${sides}`;
for (const kind of ["inlay", "vein"]) for (const s of SIDES) defineType(`${DECAL}/${kind}_${s}`, DECAL, { icon: ICON("floor"), iconState: `${kind}_${s}` });

// ---- and marks that lie on it: craters, and the shadows tall things throw ----
const LIE = "/obj/effect/carrow_ground";
defineType(LIE, "/obj/effect", { icon: ICON("crater"), iconState: "crater32_0", layer: 2.02, mouseOpacity: 0, anchored: true });
export const CRATER = `${LIE}/crater`;
defineType(CRATER, LIE, { name: "crater", desc: "Something fell here. Nothing has happened to it since.", pixelX: -96, pixelY: -96 });
export const crater = (size: 32 | 64 | 96 | 160 | 224): MapAtom => ({ type: CRATER, vars: { iconState: `crater${size}_${rand(0, size === 64 || size === 96 ? 2 : 1)}` } });
const CAST = `${LIE}/cast`;
defineType(CAST, LIE, { name: "shadow", pixelX: -32, pixelY: -197, layer: 2.04 });
export const cast = (of: string): MapAtom => ({ type: CAST, vars: { iconState: `cast_${of}` } });

// ================= what stands in the city =================
const PROP = "/obj/structure/carrow";
/** What is written on a thing goes under its description, in green */
export class CarrowProp extends Structure {
  override type = PROP;
  inscription = "";
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.inscription) out.push(`<span style='color:#3fcf98'><i>${this.inscription}</i></span>`);
    return out;
  }
}
defineType(PROP, "/obj/structure", { name: "relic", icon: CARROW_ICONS, iconState: "bench", anchored: true, density: true, maxIntegrity: 2000, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1, inscription: "" });
registerType(PROP, CarrowProp);
function prop(id: string, name: string, desc: string, vars: Record<string, unknown> = {}) {
  defineType(`${PROP}/${id}`, PROP, { name, desc, iconState: id, ...vars });
  return `${PROP}/${id}`;
}
const TALL = { icon: ICON("big"), pixelX: -16, layer: 4.1 };
const WIDE = { icon: ICON("wide"), pixelX: -16, layer: 3.1 };

export const SIGNS = ["bread", "rest", "breath", "sight"] as const;
export type Sign = (typeof SIGNS)[number];
const BEARER: Record<Sign, [string, string]> = {
  bread: ["the Sower", "An ear of grain is cut into the disc it holds."],
  rest: ["the Sleeper", "The disc it holds has a flake of snow on it. Its eyes, alone of the four, are shut."],
  breath: ["the Breather", "There is a flame in the disc it holds, with no fuel under it."],
  sight: ["the Watcher", "The disc it holds is an open eye. Wherever you stand it is looking slightly past you, at the Lamp."],
};
export const RUINED = { whole: "It is whole.", cracked: "A crack runs down it from the shoulder, and one sleeve has gone.", headless: "The head has fallen.", half: "It has broken across at the waist.", feet: "Only the hem of the robe is left." } as const;
export const colossus = (sign: Sign, state: keyof typeof RUINED): MapAtom => ({ type: `${PROP}/colossus`, vars: { name: `colossus of ${BEARER[sign][0]}`, desc: `A robed figure three times your height, long in the face and longer in the hands: count the fingers and there are six. ${BEARER[sign][1]} ${RUINED[state]}`, iconState: `colossus_${sign}_${state}` } });
prop("colossus", "colossus", "", { ...TALL, iconState: "colossus_bread_whole" });
export const column = (state: "whole" | "tall" | "mid" | "stub"): MapAtom => ({ type: `${PROP}/column`, vars: { iconState: `column_${state}` } });
prop("column", "column", "A fluted column with a green thread let into it. It holds up nothing: there was never a roof here. Who would need one?", { ...TALL, iconState: "column_whole" });
export const LAMP_LIT = prop("lamppost", "lamp", "A green flame in a cage of bronze. It gives light, no heat, and no clue.", { ...TALL, iconState: "lamp_lit", lightRange: 4, lightPower: 0.9, lightColor: "#5ff0ae" });
export const LAMP_OUT = prop("lamppost_dead", "dead lamp", "The cage is empty. The glass is clean: somebody still polishes it.", { ...TALL, iconState: "lamp_out" });
export const BOWL = prop("bowl", "lamp bowl", "A green flame standing in a bronze dish, over nothing.", { lightRange: 4, lightPower: 0.8, lightColor: "#5ff0ae", density: false });
export const BOWL_OUT = prop("bowl_out", "empty lamp bowl", "A bronze dish. Whatever stood in it has gone out, or gone.", { density: false });
export const TABLET_CASE = (how: "full" | "half" | "bare"): MapAtom => ({ type: `${PROP}/case`, vars: { iconState: `case_${how}${rand(0, 1)}`, desc: { full: "Glass tablets on edge, hundreds to a shelf, each no thicker than a coin and written on right through.", half: "Tablets of glass, on edge. There are gaps in the rows, and the dust in the gaps is thinner than the dust on the shelf.", bare: "An empty case. The slots are worn at the lip by three thousand years of borrowing." }[how] } });
prop("case", "tablet case", "", { ...TALL, iconState: "case_full0" });
export const NICHES = prop("niches", "niches", "Four niches with a lamp and a name in each. They are the size for an urn. There is no urn. There is no dust, either.", { ...TALL, iconState: "niche_empty" });
export const NICHES_LIT = prop("niches_lit", "niches", "Four niches. In one of them the lamp is burning.", { ...TALL, iconState: "niche_lit", lightRange: 2, lightPower: 0.7, lightColor: "#5ff0ae" });
export const NICHES_KIT = prop("niches_kit", "the fourth niche", "Four niches, and one is not empty. A pressure helmet sits in it, visor up, very clean. MERIDIAN SOCIETY, says the collar, and under that: O. WREN.", { ...TALL, iconState: "niche_kit" });
export const rack = (stage: 0 | 1 | 2 | 3 | 4): MapAtom => ({ type: `${PROP}/rack`, vars: { iconState: `rack${stage}`, name: stage ? "unfinished sentinel" : "empty rack", desc: ["A rack for building something man-shaped, and larger. It is empty. The clamps are open.", "Two legs, hung in a rack, waiting for the rest.", "Legs and a trunk. The socket in the chest is empty.", "It wants only a head.", "It is finished, all but the light. You find you don't want to stand in front of it."][stage] } });
prop("rack", "rack", "", { ...TALL, iconState: "rack0" });
export const LADLE = prop("ladle", "casting ladle", "A bronze crucible slung between two posts, big enough to bathe in. A skin of metal has set in the bottom of it.", { ...TALL });
export const MAST = prop("mast", "relay mast", "The expedition's mast. The red lamp on top still blinks: it is asking a ship to answer.", { ...TALL, lightRange: 2, lightColor: "#ff5a46", maxIntegrity: 200, resistanceFlags: 0 });
export const CRANE = prop("crane", "quarry hoist", "A bronze arm with a block of stone still hanging from it. It has been about to be put down for three thousand years.", { ...TALL });
// A tile each
export const RUBBLE = (n: number): MapAtom => ({ type: `${PROP}/rubble`, vars: { iconState: `rubble${n}`, density: n < 3 } });
prop("rubble", "broken masonry", "Pieces of the city. The breaks are old, and all of them are clean: nothing burned here, nothing was fought over. It is only that no one came to mend it.", { iconState: "rubble0", layer: 2.9 });
export const BOULDER = (n: number): MapAtom => ({ type: `${PROP}/boulder`, vars: { iconState: `boulder${n}`, density: n !== 4 && n !== 2 } });
prop("boulder", "boulder", "It came down from somewhere, once.", { iconState: "boulder0", layer: 2.9 });
export const LECTERN = prop("lectern", "lectern", "A sloping stone at the height of your chin, with a sheet of glass let into it.");
export const MOULD = prop("mould", "mould", "Half of a stone mould, cut with a figure the length of your hand. Practice, perhaps.");
export const MOULD_FULL = prop("mould_full", "mould", "Half of a stone mould with the bronze still in it. It was poured, and nobody broke it out.");
export const HEADS = prop("heads", "sentinel hoods", "Three stone hoods, stacked. Nothing looks out of them.");
export const ARMS = prop("arms", "sentinel arms", "Arms, laid out in pairs. The pairs match.");
export const CORES = prop("cores", "crate of lights", "A bronze tray of green lights, turned down very low.", { lightRange: 2, lightPower: 0.5, lightColor: "#5ff0ae" });
export const BENCH = prop("bench", "stone bench", "A bench. Your feet don't reach the ground.", { density: false });
export const SHARDS = prop("shards", "broken tablets", "Glass, written on right through. Whatever it said, it now says in pieces.", { density: false, layer: 2.8 });
export const SPIRE = (n: number): MapAtom => ({ type: `${PROP}/spire`, vars: { iconState: `spire${n}` } });
prop("spire", "spires of frozen air", "Blue ice that was the sky of a street. Put a glove on it and it hisses.", { iconState: "spire0", lightRange: 1, lightPower: 0.4, lightColor: "#a6cadf" });
// Two tiles across
export const HEAD = prop("head", "fallen head", "A face as long as you are, lying on its cheek in the dust. The eyes are two level cuts. It looks patient.", { ...WIDE });
export const HAND = prop("hand", "fallen hand", "Six fingers, curled round something that isn't there any more.", { ...WIDE });
export const TORSO = prop("torso", "fallen colossus", "The upper half of a colossus, face down. It still has hold of its disc.", { ...WIDE });
export const DRUM = (n: 0 | 1): MapAtom => ({ type: `${PROP}/drum`, vars: { iconState: `drum${n}` } });
prop("drum", "fallen column", "A length of column on its side. You could walk through it, stooping, if it were hollow.", { ...WIDE, iconState: "drum0" });
export const GIANT_BED = prop("giant_bed", "stone bed", "A bed for somebody ten feet tall. The green cloth on it goes to powder at the edges. It has been made, with the corners tucked in.", { ...WIDE });
export const GIANT_TABLE = prop("giant_table", "stone table", "It comes up to your chest. Two bronze bowls are set on it, clean, one at each end.", { ...WIDE });
export const GIANT_CHAIR = prop("giant_chair", "stone chair", "A chair with a back as high as a door. The seat is worn in the shape of whoever had it.", { ...WIDE });
export const LOOM = prop("giant_loom", "loom", "A bronze loom with a green web on it, two thirds woven. The shuttle is on the floor beside it. That is the only untidy thing in the city.", { ...WIDE });
// What the expedition brought
export const ROVER = prop("rover", "expedition rover", "Six wheels, two seats and a dish. The batteries are flat, the seat straps are fastened, and the bed is loaded with nothing at all.", { ...WIDE, maxIntegrity: 300, resistanceFlags: 0 });
const KIT = { maxIntegrity: 100, resistanceFlags: 0 };
export const SOLAR = prop("solar", "solar panel", "Turned to where the Lantern was at noon, four months ago.", KIT);
export const SOLAR_BROKEN = prop("solar_broken", "broken solar panel", "A stone the size of a pea did this.", KIT);
export const STAKE = prop("stake", "survey stake", "An orange pennant on a wire, standing straight out, because there is no wind to tell it otherwise.", { ...KIT, density: false });
export const STAKE_TORN = prop("stake_torn", "survey stake", "Half a pennant. The number on it has been scratched out and written again, one higher.", { ...KIT, density: false });
export const GRAVE = prop("grave", "cairn", "Grey stones with a helmet on top.", KIT);
export const SAMPLES = prop("crate", "sample case", "A padded white case, MERIDIAN SOCIETY on the lid. Shut, labelled, and never sent.", KIT);
export const SAMPLES_OPEN = prop("crate_open", "open sample case", "Two glass tablets, packed in foam cut to fit them. There are slots for a dozen.", KIT);
export const TRIPOD = prop("tripod", "survey theodolite", "It has been left levelled, and looking at the top of the Lamp.", KIT);

// ---- the huge ----
/** Cut into rows a tile high, each on a tile of its own, so that the head of it shows when its foot is out of sight */
const HUGE = `${PROP}/huge`;
defineType(HUGE, PROP, { icon: ICON("huge"), iconState: "lamp_0", pixelX: -80, density: false, layer: 4.2 });
/** The tiles a huge thing stands on: nothing to see, and no way through */
export const FOOT = `${PROP}/foot`;
defineType(FOOT, PROP, { name: "great stone steps", desc: "Three steps, each as high as your knee.", icon: null, iconState: "", mouseOpacity: 0 });
const huge = (id: string, rows: number, name: string, desc: string, vars: Record<string, unknown> = {}): string[] => {
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    const t = `${HUGE}/${id}_${r}`;
    defineType(t, HUGE, { name, desc, iconState: `${id}_${r}`, ...vars, ...(r === 2 ? {} : { lightRange: 0 }) });
    out.push(t);
  }
  return out;
};
export const GREAT_LAMP = huge("lamp", 8, "the Great Lamp", "Bronze, glass, and a fire as tall as a house with nothing under it. It is the only warm thing on this world. Look long enough and there are sparks in the glass, going slowly round, and they don't move like sparks. They move like people walking.", { inscription: "Four signs are cut in the step: grain, snow, flame, eye. Over them runs one line, in letters as long as a hand: WE ARE NOT GONE OUT.", lightRange: 14, lightPower: 1.5, lightColor: "#ffbe6a" });
export const STAR_ENGINE = huge("engine", 7, "the star-engine", "Rings inside rings, round a cage that has been burst from within. There is a cinder in the cage. The seams in it are still red, if you shade your eyes.", { lightRange: 3, lightPower: 0.7, lightColor: "#ff8a3a" });
export const GATE = huge("gate", 8, "the Gate", "A ring of stone you could fly a cutter through. The stars in it are the stars behind it. Nearly.", { layer: 3.9, lightRange: 6, lightPower: 0.8, lightColor: "#7df0c0", inscription: "Nine lights go round the ring, two at a time, like somebody trying a door." });
export const UNFINISHED = huge("sleeper", 3, "the unfinished colossus", "It lies on its back in the rock it was being cut from, free to the knees. The face is done, and the hands. There is nothing yet on the disc it holds.", { inscription: "A line is chalked along the arm, in the masons' short strokes. It is a tally of days. It stops in the middle of a week." });

/** The sill of the Gate */
export const SILL = "/obj/effect/carrow_sill";
defineType(SILL, "/obj/effect", { name: "", icon: null, iconState: "", mouseOpacity: 0 });
const STEPS = [
  "You step through the Gate. You are on the other side of it. That is all that happens.",
  "You step through. For a moment there was one star too many.",
  "You step through. You could swear you took two steps, and there is one footprint.",
  "You step through the Gate. Somebody, somewhere, has just stopped talking.",
  "You step through. Your suit's clock is four seconds slow.",
];
class GateSill extends Structure {
  override type = SILL;
  private last = new Map<Atom, number>();
  override crossed(AM: Movable, old: Atom | null) {
    super.crossed(AM, old);
    if (!(AM instanceof Living) || AM instanceof SimpleAnimal || !old || old.y === this.y || (this.last.get(AM) ?? -1e9) > world.time - 100) return;
    this.last.set(AM, world.time);
    AM.toChat(`<span class='notice'><i>${pick(STEPS)}</i></span>`);
  }
}
registerType(SILL, GateSill);

// ================= what opens and shuts =================
export const DOOR = "/obj/structure/mineral_door/carrow";
defineType(DOOR, "/obj/structure/mineral_door", { name: "pivot door", desc: "One slab of stone, hung so finely that it swings at a push. The sign on it is the fifth: the lamp.", icon: CARROW_ICONS, iconState: "leaf", resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1, maxIntegrity: 5000 });
export const PORTCULLIS = "/obj/machinery/door/poddoor/carrow";
defineType(PORTCULLIS, "/obj/machinery/door/poddoor", { name: "bronze gate", desc: "Bronze, as thick as your arm is long. It goes down into the floor, when it goes.", icon: CARROW_ICONS, iconState: "closed", resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1, maxIntegrity: 5000 });
export const gate = (id: string, open = false): MapAtom => ({ type: PORTCULLIS, vars: open ? { id, iconState: "open", density: false, opacity: false } : { id } });
export const LEVER = "/obj/machinery/button/door/carrow";
defineType(LEVER, "/obj/machinery/button/door", { name: "lever", desc: "A bronze lever in a stone post. It wants both hands. Somewhere under the floor there is a weight on a chain.", icon: CARROW_ICONS, iconState: "lever", skin: "lever", usePower: 0, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1, syncDoors: false });
export const lever = (id: string, desc: string): MapAtom => ({ type: LEVER, vars: { id, desc } });

/** Four stones, a sign on each. Trodden in the order of a keeper's day they open a gate; out of it, they all come up */
export const PLATE_SIGN = "/obj/structure/carrow_sign";
defineType(PLATE_SIGN, "/obj/structure", { name: "sign stone", desc: "A round stone with a sign on it. It gives a little, underfoot.", icon: CARROW_ICONS, iconState: "plate_bread", anchored: true, density: false, layer: 2.1, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1, maxIntegrity: 5000, sign: "bread", id: "" });
class SignStone extends Structure {
  override type = PLATE_SIGN;
  sign: Sign = "bread";
  down = false;
  private set() {
    return [...world.instancesOf(SignStone)].filter((S) => !S.destroyed && S.z === this.z);
  }
  private press(down: boolean) {
    this.down = down;
    this.iconState = `plate_${this.sign}${down ? "_down" : ""}`;
    this.updateIcon();
  }
  override crossed(AM: Movable, old: Atom | null) {
    super.crossed(AM, old);
    if (this.down || !(AM instanceof Living) || AM instanceof SimpleAnimal) return;
    const all = this.set();
    const done = all.filter((S) => S.down).length;
    if (done >= SIGNS.length) return;
    if (SIGNS.indexOf(this.sign) !== done) {
      if (!done) return void AM.toChat("<span class='notice'>The stone gives under you, and comes up again.</span>");
      for (const S of all) S.press(false);
      this.playSound("sound/effects/stonedoor_openclose.ogg", 40, true);
      return void this.visibleMessage("<span class='warning'>Somewhere under the floor a weight slips. The lit stones go dark.</span>");
    }
    this.press(true);
    this.playSound("sound/machines/click.ogg", 60, true);
    this.visibleMessage(`<span class='notice'>The stone with the sign of ${this.sign} sinks a finger's width, and lights.</span>`);
    if (done + 1 < SIGNS.length) return;
    this.visibleMessage("<span class='boldnotice'>All four signs are lit. Bronze grinds on stone.</span>");
    for (const D of world.instancesOf(PodDoor)) if (D.z === this.z && D.mapId === KEEPERS && D.density) void D.open();
  }
}
registerType(PLATE_SIGN, SignStone);
export const KEEPERS = "carrow_keepers";
export const signStone = (sign: Sign): MapAtom => ({ type: PLATE_SIGN, vars: { sign, iconState: `plate_${sign}`, name: `stone of ${sign}` } });

// ================= what can be carried away =================
const TABLET = "/obj/item/paper/carrow_tablet";
defineType(TABLET, "/obj/item/paper", { name: "glass tablet", desc: "A leaf of glass, written on right through in short strokes. Somebody has gummed a translation to the back.", icon: CARROW_ICONS, iconState: "item_tablet", resistanceFlags: 0 });
class GlassTablet extends Paper {
  override type = TABLET;
  override updateIconState() {
    this.iconState = "item_tablet";
  }
}
registerType(TABLET, GlassTablet);
export const tablet = (name: string, info: string): MapAtom => ({ type: TABLET, vars: { name, info } });
export const LAMP_CELL = "/obj/item/stock_parts/cell/carrow";
defineType(LAMP_CELL, "/obj/item/stock_parts/cell", { name: "sentinel's light", desc: "A green light in a bronze ring. Put it in anything that takes a cell. It fills itself, slowly, from nowhere anybody has found.", icon: CARROW_ICONS, iconState: "item_core", maxcharge: 30000, chargerate: 600, selfRecharge: 1, rating: 5, lightRange: 2, lightPower: 0.6, lightColor: "#5ff0ae" });
export const HAND_LAMP = "/obj/item/flashlight/lantern/carrow";
defineType(HAND_LAMP, "/obj/item/flashlight/lantern", { name: "keeper's lamp", desc: "A small lamp with a small fire in it, lit from the great one. It is warm through a glove. It has never been out.", icon: CARROW_ICONS, iconState: "item_handlamp", brightnessOn: 8, flashlightPower: 1.2, lightColor: "#ffc070" });
export const ADZE = "/obj/item/pickaxe/carrow";
defineType(ADZE, "/obj/item/pickaxe", { name: "mason's adze", desc: "White stone on a bronze haft, with an edge you can't see end-on. Whatever cut the city was no harder than this, and this goes through rock like cheese.", icon: CARROW_ICONS, iconState: "item_halberd", force: 18, throwforce: 12, toolspeed: 0.25 });
export const WICK_IRON = "/obj/item/crowbar/carrow";
defineType(WICK_IRON, "/obj/item/crowbar", { name: "wick iron", desc: "Two bronze arms and a cup, for tending a flame the size of a house. It also opens doors, crates and arguments.", icon: CARROW_ICONS, iconState: "item_trimmer", toolspeed: 0.3, force: 9 });
export const WATCHER_EYE = "/obj/item/carrow_eye";
defineType(WATCHER_EYE, "/obj/item", { name: "watcher's eye", desc: "A stone eye with an amber iris. Put it down and look away, and when you look back it is facing the Lamp.", icon: CARROW_ICONS, iconState: "item_eye", wClass: 2, lightRange: 1, lightPower: 0.5, lightColor: "#ffc070" });

// ================= the sky =================
/** There is no weather where there is no air. Now and then the ground gets up */
const RISING = "/datum/weather/carrow_dust";
defineType(RISING, "/datum/weather", {
  probability: 0,
  targetTrait: "planet",
  barometerPredictable: true,
  name: "rising dust",
  desc: "The Lantern's light charges the dust, and the dust stands up.",
  telegraphMessage: "<span class='notice'>The hair on your arms is standing up. A thin haze is lifting off the ground, quite straight, without a breath of wind.</span>",
  telegraphDuration: 300,
  telegraphOverlay: "light_snow",
  weatherMessage: "<span class='notice'><i>The dust of Carrow gets to its feet. It hangs at the height of a person, and glitters, and waits.</i></span>",
  weatherOverlay: "light_snow",
  weatherColor: "#c4c8d8",
  weatherDurationLower: 600,
  weatherDurationUpper: 1200,
  endMessage: "<span class='notice'>All at once, everywhere, the dust lies down again.</span>",
  endDuration: 100,
  areaType: OUT,
  protectedAreas: [INSIDE, CAMP, `${OUT}/ruin`, `${OUT}/cave`],
  immunityType: "carrow_dust",
  aesthetic: true,
});
registerWeather(RISING, Weather);
export const CARROW_WEATHER = RISING;
