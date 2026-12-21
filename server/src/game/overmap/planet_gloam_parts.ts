// What Gloam is made of (a departure, docs/2026-12-21-frontier.md): its ground, rock, trunk and black stone, what
// grows on it and what people left there, and what lives in the dark. All of it is drawn for this world by
// tools/scripts/art/make_space_gloam_icons.py.
//
// It is dark here. The areas have lighting of their own out of doors, as no other planet's do, so what can be seen is
// what something glows on: caps, pools, threads, lamps, or whatever a visitor carries. The wickstalker hunts by that:
// it will not go for anybody who stands in good light unless they are already within reach of it.
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { getLumcount } from "../lighting";
import { Structure } from "../objects/structures";
import { Human } from "../mobs/human";
import type { Living } from "../mobs/living";
import { HostileAnimal } from "../mobs/simple";
import { Butterfly } from "../mobs/animals/critters";
import { Weather, registerWeather } from "../weather";
import { pick, prob } from "../util";
import { A, F, ORE_ROCK, PLAIN_ROCK, ROCK, planetAreas, planetFloor, planetRock } from "./planet_parts";

const S = "icons/vm/space/gloam";
export const OBJECTS = S;
export const GROUND = `${S}_ground`;
export const BIG = `${S}_big`;
/** Cool, damp, and good to breathe but for what floats in it */
export const GLOAM_AIR = "o2=23;n2=81;TEMP=286";
const air = { initialGasMix: GLOAM_AIR, planetaryAtmos: true };

// ================= ground =================
// Each ground is one picture four tiles square: planet_gloam.ts gives every tile the piece that belongs where it is
const DIRT = "/turf/open/floor/plating/dirt";
const ground = (id: string, state: string, vars: Record<string, unknown>) => planetFloor(id, DIRT, GLOAM_AIR, { icon: GROUND, iconState: state, baseturfs: { $type: F("gloam") }, ...vars });
ground("gloam", "loam_00", { name: "black loam", desc: "Soil made of a million years of dead caps. It is soft, a little warm, and there are threads in it. All of the threads go somewhere." });
ground("gloam_moss", "moss_00", { name: "glow moss", desc: "Moss with a light in the tip of every leaf. Where you step, it dims, and then slowly comes back.", footstep: "grass", barefootstep: "grass" });
ground("gloam_web", "web_00", { name: "mycelium", desc: "The threads come up here and lie on top of the ground, thick as wrists. Put your hand on one: it is humming." });
ground("gloam_way", "way_00", { name: "lamp way", desc: "Cap shell, crushed and rolled flat, with flecks of lamp glass in it. Somebody meant this to be easy to follow in the dark." });
ground("gloam_shore", "shore_1_00", { name: "bank", desc: "The loam stops, and the light begins." });
for (const [id, what] of [["a", "first"], ["b", "second"], ["c", "last"]]) ground(`gloam_sink_${id}`, `sink${id}_00`, { name: "sink floor", desc: `The ${what} ledge of the sinkhole. Every thread down here runs the same way: down.` });
ground("gloam_table", "table_0_0", { name: "top of a cap", desc: "You are standing on a mushroom. It fell over the better part of a century, and hasn't noticed yet that it is dead.", footstep: "wood", barefootstep: "wood" });
ground("gloam_plank", "plank_00", { name: "stem-wood boards", desc: "Boards sawn out of cap stems, pale and fibrous. They have warped, but nobody has walked them loose.", footstep: "wood", barefootstep: "wood" });
ground("gloam_flag", "flag_00", { name: "black flagstone", desc: "The Builders' paving. A blade wouldn't go between two of them.", footstep: "floor", barefootstep: "floor" });
planetFloor("gloam_orrery", DIRT, GLOAM_AIR, { icon: `${S}_orrery`, iconState: "o0_0", name: "orrery floor", desc: "A black disc inlaid with stars and nine graduated rings of bronze. The bronze is warm, and polished from underneath.", footstep: "floor", barefootstep: "floor", baseturfs: { $type: F("gloam") } });
planetFloor("gloam_slab", "/turf/open/floor/plasteel/dark", GLOAM_AIR, { name: "landing slab", desc: "Poured in one go, forty-eight paces by thirty-six, by people who planned to come back often.", baseturfs: { $type: F("gloam") } });
for (const [id, parent] of [["plating", "/turf/open/floor/plating"], ["tile", "/turf/open/floor/plasteel"], ["white", "/turf/open/floor/plasteel/white"], ["dark", "/turf/open/floor/plasteel/dark"], ["pod", "/turf/open/floor/pod/dark"], ["carpet", "/turf/open/floor/carpet"]]) planetFloor(`gloam_${id}`, parent, GLOAM_AIR, { baseturfs: { $type: F("gloam") } });
const mod4 = (n: number) => ((n % 4) + 4) % 4;
/** Which piece of a ground's picture belongs on a tile */
export const piece = (state: string, x: number, y: number) => ({ iconState: `${state}_${mod4(x)}${mod4(-y)}` });
export const G = (id: string) => F(id ? `gloam_${id}` : "gloam");
export const WATER = "/turf/open/water/planetary/gloam";
defineType(WATER, "/turf/open/water/planetary", { name: "lit water", desc: "Clear to the bottom, and the bottom is what's shining.", icon: GROUND, iconState: "pool_00", initialGasMix: GLOAM_AIR, baseturfs: { $type: F("gloam") } });

// ================= rock and walls =================
planetRock("gloam", F("gloam"), GLOAM_AIR, "/turf/closed/mineral", { gold: 16, uranium: 16, silver: 18, plasma: 14, diamond: 3 });
const rockLook = { smoothIcon: `${S}_rock`, turfType: { $type: F("gloam") }, baseturfs: { $type: F("gloam") }, initialGasMix: GLOAM_AIR };
defineType(PLAIN_ROCK("gloam"), "/turf/closed/mineral", { ...rockLook, name: "blackrock", desc: "Dark stone, furred along its edges with something that glows." });
for (const ore of ["iron", "plasma", "silver", "titanium", "gold", "uranium", "diamond", "bscrystal"]) defineType(ORE_ROCK(ore, "gloam"), `/turf/closed/mineral/${ore}`, rockLook);
{
  const chances: Record<string, number> = {};
  for (const [ore, w] of [["iron", 34], ["plasma", 14], ["silver", 18], ["titanium", 11], ["gold", 16], ["uranium", 16], ["diamond", 3], ["bscrystal", 2]] as const) chances[ORE_ROCK(ore, "gloam")] = w;
  defineType(ROCK("gloam"), "/turf/closed/mineral/random", { ...rockLook, name: "blackrock", desc: "Dark stone, furred along its edges with something that glows.", mineralChance: 12, mineralSpawnChanceList: chances });
}
/** The lip of a ledge: too high to step up, too low to hide what is past it */
export const LEDGE = "/turf/closed/mineral/planet/gloam_ledge";
defineType(LEDGE, "/turf/closed/mineral", { ...rockLook, name: "ledge", desc: "The edge of a step in the ground as tall as you are. There will be a way down somewhere.", smoothIcon: `${S}_ledge`, opacity: 0, canSmoothWith: [{ $type: "/turf/closed/mineral/planet/gloam_ledge" }] });
const wall = (id: string, name: string, desc: string, sheet: string, vars: Record<string, unknown> = {}) => {
  const t = `/turf/closed/wall/mineral/wood/${id}`;
  defineType(t, "/turf/closed/wall/mineral/wood", { name, desc, icon: `${S}_${sheet}`, canSmoothWith: [{ $type: t }], initialGasMix: GLOAM_AIR, baseturfs: { $type: F("gloam") }, ...vars });
  return t;
};
export const TRUNK = wall("gloam_trunk", "trunk wall", "The wall of a hollowed stem, as thick as your arm is long. Small caps have come up along it. It is still alive, and doesn't seem to mind.", "stem");
export const BLACKSTONE = wall("gloam_stone", "black wall", "Black stone, cold, without a joint anywhere in it. A line of light runs round the top. Four small circles are cut round a fifth, over and over, at the height of nobody's eyes.", "stone", { hardness: 10, slicingDuration: 600, sheetType: { $type: "/obj/item/stack/ore/glass/basalt" } });

// ================= areas =================
planetAreas("gloam", "Gloam", ["sound/ambience/ambicave.ogg", "sound/ambience/ambiodd.ogg", "sound/ambience/ambimystery.ogg", "sound/ambience/ambimo1.ogg"], ["sound/ambience/ambiholy.ogg", "sound/ambience/ambinice.ogg"]);
export const OUT = A("gloam");
export const HOME = `${OUT}/building`;
export const RUIN = `${OUT}/ruin`;
export const CAVE = `${OUT}/cave`;
// It is always night: every one of its areas is lit only by what shines in it
const DARK = { dynamicLighting: 1 };
defineType(OUT, "/area/planet", { name: "Gloam", ambientsounds: ["sound/ambience/ambicave.ogg", "sound/ambience/ambiodd.ogg", "sound/ambience/ambimystery.ogg", "sound/ambience/ambimo1.ogg"], ...DARK });
export const place = (id: string, name: string, parent: string, sounds?: string[]) => {
  defineType(`${parent}/${id}`, parent, { name, ...DARK, ...(sounds ? { ambientsounds: sounds } : {}) });
  return `${parent}/${id}`;
};
export const VILLAGE = place("tallowmere", "Tallowmere", RUIN, ["sound/ambience/ambimo2.ogg", "sound/ambience/ambimystery.ogg", "sound/ambience/ambinice.ogg"]);
export const ORRERY = place("orrery", "The Orrery", RUIN, ["sound/ambience/ambiholy2.ogg", "sound/ambience/ambimystery.ogg", "sound/ambience/ambiodd.ogg"]);
export const CAMP = place("camp", "Field Station Umbra", RUIN);
export const HULL = place("hideout", "The Last Match", RUIN);
export const LARDER = place("larder", "The Larder", CAVE);

// ================= things that stand here =================
const PROP = "/obj/structure/gloam";
defineType(PROP, "/obj/structure", { name: "growth", icon: OBJECTS, iconState: "puffs", anchored: true, density: false, maxIntegrity: 120, top: null, big: null });
export class GloamProp extends Structure {
  override type = PROP;
  /** The half of it drawn on the tile above */
  top: string | null = null;
  /** Or a picture three tiles wide and four high, standing on its tile */
  big: string | null = null;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    if (this.big) return [{ icon: BIG, state: this.big, px: -32, over: 4.8 }];
    return this.top ? [{ icon: OBJECTS, state: this.top, py: 32, over: 4.6 }] : [];
  }
}
registerType(PROP, GloamProp);
export function prop(id: string, name: string, desc: string, vars: Record<string, unknown> = {}, parent = PROP) {
  const t = `${parent}/${id}`;
  defineType(t, parent, { name, desc, iconState: id, ...vars });
  return t;
}
const glow = (range: number, power: number, color: string) => ({ lightRange: range, lightPower: power, lightColor: color });
export const TEAL = "#58e8d8";
export const VIOLET = "#b48cff";
export const AMBER = "#ffb850";
export const RED = "#ff5a6a";

// ---- the great caps: a trunk you walk round, and a crown you walk under ----
// Real trees, so far as an axe is concerned
const TREE = "/obj/structure/flora/tree/gloam";
defineType(TREE, "/obj/structure/flora/tree", { name: "great cap", logAmount: 4, icon: BIG, pixelX: -32, layer: 4.8, density: true, maxIntegrity: 400 });
const tree = (id: string, name: string, desc: string, light: Record<string, unknown>) => prop(id, name, desc, light, TREE);
const SKY = "A bell-shaped cap on a stem as thick as a mast, lit from the inside. Drops of light run down to the rim, hang there, and fall.";
const PAR = "A cap as wide as a house, leaning. There is a young one in its shade, if that is the word for it here.";
export const SKYLIGHTS = [tree("skylight1", "skylight cap", SKY, glow(5, 0.75, TEAL)), tree("skylight2", "skylight cap", SKY, glow(5, 0.75, "#6cc8ff"))];
export const HONEYCAP = tree("skylight3", "honey cap", "A skylight cap gone to gold at the rim. The lamp-makers cut their first cultures from this kind.", glow(5, 0.8, AMBER));
export const PARASOLS = [tree("parasol1", "parasol cap", PAR, glow(4, 0.7, AMBER)), tree("parasol2", "parasol cap", PAR, glow(4, 0.7, VIOLET)), tree("parasol3", "parasol cap", PAR, glow(4, 0.65, "#ff8c98"))];
const TRK = "Something that was a tree, on a world that has no trees. Brackets have climbed it to the top.";
export const TRUNKS = [tree("shelftrunk1", "bracketed trunk", TRK, glow(3, 0.6, TEAL)), tree("shelftrunk2", "bracketed trunk", TRK, glow(3, 0.6, VIOLET))];
const HRT = "Red caps, crowded. Nothing else grows close to them, and the ground there has bones in it.";
export const HEARTHCAPS = [tree("hearthcap1", "hearthcaps", HRT, glow(4, 0.7, RED)), tree("hearthcap2", "hearthcaps", HRT, glow(4, 0.7, RED))];

/** A choir cap: touch one and it sounds, and the others answer in their order */
const CHOIR = `${TREE}/choir`;
defineType(CHOIR, TREE, { name: "choir cap", desc: "A bent stalk hung with bells of flesh. There is a note coming from it, so low that you took it for your own pulse.", iconState: "choir1", ...glow(4, 0.7, VIOLET), note: 0 });
export const CHOIRS = [CHOIR, `${CHOIR}/left`];
defineType(`${CHOIR}/left`, CHOIR, { iconState: "choir2" });
export class ChoirCap extends Structure {
  override type = CHOIR;
  /** Which of the ring it is, counted round it */
  note = 0;
  private rests = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.rests) {
      user.toChat("<span class='notice'>It is still sounding. You feel it through your teeth.</span>");
      return true;
    }
    user.visibleMessage(`<span class='notice'>${e(user.name)} lays a hand on ${e(this.name)}, and it sounds.</span>`, "<span class='notice'>You lay a hand on the stalk, and it sounds: one long note. Then the next in the ring takes it up, and the next.</span>");
    this.sing();
    const ring = [...world.instancesOf(ChoirCap)].filter((C) => C.z === this.z && !C.destroyed).sort((a, b) => a.note - b.note);
    const from = ring.indexOf(this);
    for (let i = 1; i < ring.length; i++) this.addTimer(() => ring[(from + i) % ring.length].sing(), i * 6);
    this.addTimer(() => {
      if (!user.destroyed && user.z === this.z) user.toChat("<span class='purple'><i>Nine notes go round, evenly spaced. Where the tenth should be there is a silence exactly as long as a note, and the whole ring leans into it. Then it begins again.</i></span>");
    }, ring.length * 6 + 6);
    return true;
  }
  sing() {
    if (this.destroyed) return;
    this.rests = world.time + 120;
    this.playSound("sound/vm/space/crystal_chime.ogg", 45, true, 8);
  }
}
registerType(CHOIR, ChoirCap);

// ---- what grows no higher than your knee ----
// These can be picked, as the ash flora of Lavaland can, and come up again
const FLORA = "/obj/structure/flora/ash/gloam";
const food = (id: string, name: string, desc: string, state: string, reagents: Record<string, number>, taste: string, color: string) => {
  const t = `/obj/item/reagent_containers/food/snacks/gloam_${id}`;
  defineType(t, "/obj/item/reagent_containers/food/snacks/carpmeat/imitation", { name, desc, icon: OBJECTS, iconState: state, listReagents: reagents, tastes: { [taste]: 1 }, ...glow(1.6, 0.6, color) });
  return t;
};
const N = "/datum/reagent/consumable/nutriment";
export const CAP_TEAL = food("skycap", "young skylight cap", "Crisp, cold and faintly lit. The lamp-makers ate them sliced, on bread they had to buy.", "item_teal", { [N]: 3, [`${N}/vitamin`]: 2 }, "rain on stone", TEAL);
export const CAP_VIOLET = food("choircap", "choir button", "It hums against your palm. Eating it is said to settle the nerves, and to make you count things.", "item_violet", { [N]: 2, "/datum/reagent/medicine/omnizine": 2 }, "a held note", VIOLET);
export const CAP_AMBER = food("honeycap", "honey button", "Sweet right through. It will be the last thing in your pack to go dark.", "item_amber", { [N]: 2, "/datum/reagent/consumable/sugar": 4 }, "honey and smoke", AMBER);
const patch = (id: string, name: string, desc: string, harvest: string, color: string) => {
  defineType(`${FLORA}/${id}`, "/obj/structure/flora/ash", {
    name, desc, icon: OBJECTS, iconState: `caps_${id}`, harvest: { $type: harvest }, needsSharpHarvest: false, harvestTime: 25, harvestAmountLow: 1, harvestAmountHigh: 3,
    harvestedName: "picked caps", harvestedDesc: "Stumps, and buttons coming up between them already.", harvestMessageLow: "You twist one loose.", harvestMessageMed: "You twist a couple loose.", harvestMessageHigh: "You come away with a handful.",
    ...glow(3, 0.62, color),
  });
  return `${FLORA}/${id}`;
};
export const CAPS_TEAL = patch("teal", "skylight buttons", "Young skylight caps, in a crowd. Good eating.", CAP_TEAL, TEAL);
export const CAPS_VIOLET = patch("violet", "choir buttons", "Violet caps, each humming a little sharp of the next.", CAP_VIOLET, VIOLET);
export const CAPS_AMBER = patch("amber", "honey buttons", "Orange caps with gold gills. They smell of candle wax.", CAP_AMBER, AMBER);
export const PUFFS = prop("puffs", "puffballs", "Pale globes, taut as drums. Best not to kick them.");
export const PUFFS_BURST = prop("puffs_burst", "burst puffballs", "Something kicked them.");
const FERN = "Dark fronds, coiled up tight round a bead of light. They uncoil when nobody is near.";
export const FERNS = [prop("fern1", "fiddleheads", FERN, glow(1.8, 0.5, TEAL)), prop("fern2", "fiddleheads", FERN, glow(1.8, 0.5, TEAL)), prop("fern3", "fiddleheads", FERN, glow(1.8, 0.5, VIOLET)), prop("fern4", "fiddleheads", FERN, glow(1.8, 0.5, AMBER))];
export const REEDS = prop("reeds", "glass reeds", "Hollow, brittle, and lit at the tips. They ring when the water moves.", glow(1.8, 0.5, TEAL));
export const CORALS = [prop("coral1", "ember coral", "It forks, and each fork forks. The tips are warm.", glow(2, 0.5, AMBER)), prop("coral2", "dusk coral", "It forks, and each fork forks. The tips are cold.", glow(2, 0.5, VIOLET))];
export const ROOTS = [1, 2, 3].map((n) => prop(`root${n}`, "thread root", "A strand of the mycelium as thick as a leg, up out of the ground for a yard and back down. It is not a root. Everything here is a root of it.", { layer: 2.7 }));
export const LICHENS = [prop("lichen1", "lamp lichen", "It has the rock face to itself.", glow(2.4, 0.5, TEAL)), prop("lichen2", "lamp lichen", "It has the rock face to itself.", glow(2.4, 0.5, VIOLET)), prop("lichen3", "lamp lichen", "It has the rock face to itself.", glow(2.4, 0.5, AMBER))];
export const SHELVES = [prop("shelf1", "bracket caps", "Steps for something with very small feet.", glow(2.4, 0.5, TEAL)), prop("shelf2", "bracket caps", "Steps for something with very small feet.", glow(2.4, 0.5, VIOLET))];
export const THREADS = prop("threads", "hanging threads", "They hang down out of the dark and end at about the height of your face. They are not hanging from anything.", { layer: 4.7, mouseOpacity: 0, ...glow(1.6, 0.4, VIOLET) });
export const DRIFT = prop("drift", "drifting spores", "Motes, each with its own light.", { layer: 4.75, mouseOpacity: 0, ...glow(2.2, 0.35, TEAL) });
export const COCOONS = [prop("cocoon1", "standing shroud", "The threads have been over it, and over it again. It is about as tall as a person.", { density: true, ...glow(1.6, 0.4, VIOLET) }), prop("cocoon2", "shroud", "The threads have been over it, and over it again. It is about as long as a person.", glow(1.6, 0.4, VIOLET))];

// ---- what the lamp-makers left ----
const POST = "A crook of stem wood with a globe of blown glass on it. The culture in the glass feeds on damp, and has been glowing since before anybody now alive was born.";
export const LAMPPOST = prop("lamppost", "spore lamp", POST, { density: true, top: "lamppost_top", ...glow(5, 0.95, AMBER) });
export const LAMPPOST_OUT = prop("lamppost_out", "dead lamp", "The culture in the glass has gone grey. There is a smear of tar across it: this one was put out.", { density: true, top: "lamppost_out_top" });
export const LAMPPOST_BROKEN = prop("lamppost_broken", "broken lamp", "Snapped off at the height of a boot. There is glass on the ground, still faintly lit.", { top: "lamppost_broken_top", ...glow(1.5, 0.35, TEAL) });
export const PADLIGHT = prop("padlight", "landing stud", "A thick lens let into the slab, with a culture sealed under it. Ships have been sitting down on these for two centuries.", { layer: 2.3, ...glow(6.5, 1, "#bff4ff") });
export const LAMPSTRING = prop("lampstring", "string of lamps", "Thumb-sized lamps on a cord, amber, green and rose. It must have been for something. A birthday, a wedding.", { layer: 4.7, mouseOpacity: 1, ...glow(3, 0.7, "#ffd090") });
export const KILN = prop("kiln", "glass kiln", "A beehive kiln of red brick, cold. The crucible is still in it, with a skin of green glass at the bottom.", { density: true });
export const KILN_LIT = prop("kiln_lit", "glass kiln", "A beehive kiln of red brick. Something in it is glowing, and it isn't fire: the honey caps have moved in.", { density: true, ...glow(3, 0.8, AMBER) });
export const GLOBES = prop("globes", "rack of lamp glasses", "Globes, blown thin as a breath and set out to be filled. One of them has filled itself.", { density: true, ...glow(1.8, 0.5, AMBER) });
export const VAT = prop("vat", "culture vat", "A half barrel of glowing broth. They grew the light in it like yeast. Somebody has scratched a line on the inside: NEVER BELOW THIS.", { density: true, ...glow(3, 0.7, TEAL) });
export const BEDLAMPS = prop("bed_lamps", "lamp bed", "A raised bed of small caps in rows, amber and green. It has gone on being a garden without anybody.", { density: true, ...glow(2.4, 0.6, AMBER) });
export const EFFIGY = prop("effigy", "keeper's grave", "A hand carved from pale stem, holding a lamp up out of the ground. The lamp is out. They are all let go out, here.", { density: true });
export const MOSSBED = "/obj/structure/bed/gloam_moss";
defineType(MOSSBED, "/obj/structure/bed", { name: "moss bed", desc: "A box bed. The blanket has moss coming through it, and the moss is warm.", icon: OBJECTS, iconState: "mossbed" });
const MOTHER = `${PROP}/mother`;
defineType(MOTHER, PROP, { name: "the Mother Lamp", desc: "Three times the height of a person, bronze and glass, with a whole small forest shut up in it and shining. Every lamp in Tallowmere was lit from this one, and so, they say on Candlewick, was one that went rather further.", iconState: "", big: "mother", layer: 4.8, density: true, resistanceFlags: 64, ...glow(8, 1.3, AMBER) });
export { MOTHER };

export const LANTERN = "/obj/item/flashlight/lantern/gloam";
defineType(LANTERN, "/obj/item/flashlight/lantern", { name: "spore lantern", desc: "A globe of Tallowmere glass in a bronze cage, with a living culture in it. No battery and no flame. It has never needed anything but not to be dropped.", icon: OBJECTS, iconState: "lamp", lightRange: 6, brightnessOn: 6, lightColor: AMBER });
export const JAR_TEAL = "/obj/item/gloam_culture";
defineType(JAR_TEAL, "/obj/item", { name: "jar of skylight culture", desc: "Broth, cork, and a light that swirls when you tip it. A Nanotrasen botanist would give a year's pay for it. A collector on Candlewick would give more.", icon: OBJECTS, iconState: "jar_teal", wClass: 2, ...glow(2.5, 0.7, TEAL) });
export const JAR_AMBER = `${JAR_TEAL}/amber`;
defineType(JAR_AMBER, JAR_TEAL, { name: "jar of Mother culture", desc: "Drawn off the Mother Lamp itself, by the label: 'for the port. Keep it dark on the way and it will be glad to arrive.'", iconState: "jar_amber", lightColor: AMBER });

// ---- the Builders' ----
export const TABLET = prop("tablet", "standing stone", "Four circles cut round a fifth, and under them line after line of short bright strokes. Every line is the same length but one.", { density: true, top: "tablet_top", ...glow(3.2, 0.75, TEAL) });
export const TABLET2 = prop("tablet2", "standing stone", "Columns of strokes, in tens. In every ten, one stroke has been filled in again with black.", { density: true, top: "tablet2_top", ...glow(3.2, 0.75, TEAL) });
export const COLUMN = prop("column", "black column", "Black stone, a line of light, and a collar of bronze that turns if you push it, and turns back when you let go.", { density: true, top: "column_top", ...glow(4.6, 0.85, TEAL) });
export const SOCKET = prop("socket", "empty socket", "A bronze cup let into the floor, polished inside by something that sat in it and turned. The innermost ring runs through it. There is no world this close to the Lantern.", { layer: 2.5 });
export const STEPS = prop("steps", "cut steps", "Steps, cut by hands about the size of yours, but with one finger more. There is lichen in the treads.", { layer: 2.2, ...glow(3, 0.6, TEAL) });
export const KEY = "/obj/item/gloam_key";
defineType(KEY, "/obj/item", { name: "Builders' fork", desc: "Two tines of bronze and a bead of light between them. Struck, it gives the note the choir caps leave out.", icon: OBJECTS, iconState: "key", force: 8, throwforce: 8, wClass: 2, ...glow(2, 0.6, TEAL) });
const SUN = `${PROP}/sun`;
defineType(SUN, PROP, { name: "the orrery's Lantern", desc: "A globe of orange light in a cage of turning rings, standing where the star would. It has been burning lower, by the marks on the stand. At the present rate it has a few thousand years.", iconState: "", big: "sun", layer: 4.8, density: true, resistanceFlags: 64, ...glow(7, 1.1, "#ffa040") });
export { SUN };

/** A world of the orrery. Each goes round its own ring a tile at a time, the far ones slowest */
const GLOBE = `${PROP}/globe`;
defineType(GLOBE, PROP, { name: "bronze-footed globe", desc: "A world, on a stem.", layer: 4.05, density: false, resistanceFlags: 64, anchored: true, cx: 0, cy: 0, ring: 0, phase: 0, ...glow(3.6, 0.85, TEAL) });
export const GLOBES_OF: [string, string, string][] = [
  ["saffra", "A globe of amber glass. If you put your ear to it there is a sound like sand running.", "#ffc060"],
  ["cinder", "A globe of black glass, cracked all over, with fire in the cracks. Nobody has given this one a pretty name.", "#ff6a30"],
  ["verdance", "A globe of green glass. Something very small is moving on it.", "#80e070"],
  ["merrow", "A globe of blue glass, wet to the touch.", "#60b8ff"],
  ["carrow", "A globe of brown stone, pitted, and heavier than it looks.", "#d0a888"],
  ["vesper", "A globe of violet crystal, humming.", "#c08cff"],
  ["gloam", "A globe of black glass with five points of light on it, all on the side away from the Lantern. One is where you are standing.", "#58e8d8"],
  ["vane", "A globe of white glass, with a ring. The clouds on it are going round.", "#d8ecf8"],
  ["isenmark", "A globe of ice. It has not melted.", "#b0e0ff"],
];
for (const [id, desc, color] of GLOBES_OF) defineType(`${GLOBE}/${id}`, GLOBE, { desc, iconState: `globe_${id}`, lightColor: color });
export { GLOBE };
/** The tiles of a ring, in the order something going round it comes to them */
export function ringTiles(r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < 720; i++) {
    const a = (i / 720) * Math.PI * 2;
    const p: [number, number] = [Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)];
    const last = out[out.length - 1];
    if ((!last || last[0] !== p[0] || last[1] !== p[1]) && !(out.length && out[0][0] === p[0] && out[0][1] === p[1])) out.push(p);
  }
  return out;
}
export class OrreryGlobe extends GloamProp {
  override type = GLOBE;
  cx = 0;
  cy = 0;
  ring = 0;
  phase = 0;
  private path: [number, number][] = [];
  override initialize() {
    super.initialize();
    if (!this.ring) return;
    this.path = ringTiles(this.ring);
    this.addTimer(() => this.goRound(), 40 + this.ring * 9);
  }
  private goRound() {
    if (this.destroyed) return;
    this.addTimer(() => this.goRound(), 40 + this.ring * 9);
    this.phase = (this.phase + 1) % this.path.length;
    const [dx, dy] = this.path[this.phase];
    const T = world.turfAt(this.cx + dx, this.cy + dy, this.z);
    if (T) this.forceMove(T);
  }
  override attackHand(user: Mob): boolean {
    user.toChat("<span class='notice'>You push. It doesn't stop, or slow, or notice. Whatever turns it is a good deal bigger than you, and most of it is under your feet.</span>");
    return true;
  }
}
registerType(GLOBE, OrreryGlobe);

// ---- the field station's, and the Snuffers' ----
const TENT = `${PROP}/tent`;
defineType(TENT, PROP, { name: "field tent", desc: "Nanotrasen blue, four berths. The zip is done up from the outside.", iconState: "", big: "tent", density: true });
export const TENTS = [TENT, `${TENT}/torn`];
defineType(`${TENT}/torn`, TENT, { name: "grown-over tent", desc: "It came up through the groundsheet, and then through the roof.", big: "tent_torn", ...glow(3, 0.6, TEAL) });
export const SAMPLES = prop("samples", "sample rack", "Five tubes in a rack, labelled in a neat hand that gets less neat from left to right.", { density: true, ...glow(1.6, 0.4, TEAL) });
export const RECORDER = prop("recorder", "field recorder", "Two reels and a brass horn, pointed at the caps. It has run out of tape and is still turning.", { density: true });
export const SNUFFER_SIGN = prop("snuffer_sign", "Snuffer plate", "A plate of black iron with a mark stencilled on it in white: a candle, and a cup coming down on it.", { density: false });
export const DEAD_LAMPS = prop("dead_lamps", "heap of dead lamps", "Lamps, dozens of them, every one tarred over. They weren't broken. They were collected.", { density: true });
export const WAKING_LAMPS = prop("waking_lamps", "heap of tarred lamps", "Lamps, dozens of them, every one tarred over. A few have come back lit, through the cracks in the tar.", { iconState: "dead_lamps", density: true, ...glow(4.5, 0.8, AMBER) });
/** A trap that looks like a flower: whatever treads on it is held and bitten */
export const SNARE = "/obj/item/restraints/legcuffs/beartrap/gloam";
defineType(SNARE, "/obj/item/restraints/legcuffs/beartrap", { name: "snare flower", desc: "Red, wet and wide open, with small white teeth all round the middle. It is a mushroom. It is waiting for something with ankles.", icon: OBJECTS, iconState: "snare", armed: true, ...glow(2, 0.5, RED) });

// ================= what lives here =================
const MOB = `${S}_mob`;
const BEAST = `${S}_beast`;
const MOTH = "/mob/living/simple_animal/butterfly/gloam";
const moth = (path: string, state: string, color: string) => defineType(path, path === MOTH ? "/mob/living/simple_animal/butterfly" : MOTH, { name: "lamp moth", desc: "As wide as two hands, and lit. They come to lamps, and the lamps, a little, come to them.", icon: MOB, iconState: state, iconLiving: state, iconDead: `${state}_dead`, ...glow(2.4, 0.6, color) });
moth(MOTH, "moth", TEAL);
moth(`${MOTH}/violet`, "moth_violet", VIOLET);
moth(`${MOTH}/amber`, "moth_amber", AMBER);
class LampMoth extends Butterfly {
  override type = MOTH;
  // Butterflies are dyed at random: these have colours of their own
  override initialize() {
    super.initialize();
    this.color = null;
  }
}
registerType(MOTH, LampMoth);
export const MOTHS = [MOTH, `${MOTH}/violet`, `${MOTH}/amber`];
export const SNAIL = "/mob/living/simple_animal/crab/gloam_snail";
defineType(SNAIL, "/mob/living/simple_animal/crab", { name: "glow snail", desc: "A shell like a stained window. It is going somewhere, and will be there in a week.", icon: MOB, iconState: "snail", iconLiving: "snail", iconDead: "snail_dead", speed: 4, turnsPerMove: 14, speakEmote: ["glistens"], emoteHear: ["squelches."], emoteSee: ["draws in its eyes."], ...glow(2.4, 0.55, TEAL) });
export const MOSSHORN = "/mob/living/simple_animal/hostile/retaliate/mosshorn";
defineType(MOSSHORN, "/mob/living/simple_animal/hostile/retaliate", {
  name: "mosshorn", desc: "A grazer the size of a pony, with a garden on its back. It keeps the caps, and they light its way. Peaceable, unless you are not.",
  icon: BEAST, iconState: "mosshorn", iconLiving: "mosshorn", iconDead: "mosshorn_dead", pixelX: -16, maxHealth: 130, health: 130, meleeDamageLower: 12, meleeDamageUpper: 20, attacktext: "gores", attackSound: "sound/weapons/punch1.ogg",
  speed: 3, moveToDelay: 5, turnsPerMove: 9, environmentSmash: 0, faction: ["gloam_grazer"], mobBiotypes: ["organic", "beast"], responseHelp: "pets", responseDisarm: "gently pushes aside", responseHarm: "kicks", speakEmote: ["lows"], emoteSee: ["shakes its horns.", "crops at the moss."], emoteHear: ["lows, a long way down."], speakChance: 1, minbodytemp: 180,
  butcherResults: { "/obj/item/reagent_containers/food/snacks/meat/slab": 4, [CAP_TEAL]: 3, "/obj/item/stack/sheet/bone": 2 }, ...glow(3, 0.6, TEAL),
});
export const GROWN = "/mob/living/simple_animal/hostile/gloam_grown";
defineType(GROWN, "/mob/living/simple_animal/hostile/skeleton", {
  name: "grown surveyor", desc: "It has a Nanotrasen field suit on, and a name tape. What is wearing the suit has caps coming up through the collar, and one eye that is a light. It would like you to stay.",
  icon: MOB, iconState: "grown", iconLiving: "grown", iconDead: "grown_dead", maxHealth: 70, health: 70, meleeDamageLower: 10, meleeDamageUpper: 15, attacktext: "embraces", attackSound: "sound/weapons/punch1.ogg", speed: 3, moveToDelay: 6, visionRange: 6, faction: ["gloam"],
  mobBiotypes: ["organic", "humanoid"], loot: [{ $type: CAP_TEAL }, { $type: CAP_VIOLET }], delOnDeath: 0, deathmessage: "sits down, carefully, and is only a place where things are growing.", speakEmote: ["breathes"], minbodytemp: 180, ...glow(2.4, 0.6, TEAL),
});

export const STALKER = "/mob/living/simple_animal/hostile/gloam_stalker";
defineType(STALKER, "/mob/living/simple_animal/hostile", {
  name: "wickstalker", desc: "Six long legs, no eyes, and a small warm lamp held out in front of it on a stalk. From far off in the dark it looks like somebody coming to find you.",
  icon: BEAST, iconState: "stalker", iconLiving: "stalker", iconDead: "stalker_dead", pixelX: -16, maxHealth: 140, health: 140, meleeDamageLower: 16, meleeDamageUpper: 24, attacktext: "bites", attackSound: "sound/weapons/bite.ogg", speed: 1, moveToDelay: 3, turnsPerMove: 6,
  visionRange: 8, aggroVisionRange: 10, seeInDark: 9, environmentSmash: 1, faction: ["gloam"], mobBiotypes: ["organic", "beast", "bug"], speakEmote: ["clicks"], emoteTaunt: ["swings its lamp"], tauntChance: 30, minbodytemp: 180,
  deathmessage: "folds up all its legs at once. Its lamp goes on burning.", butcherResults: { "/obj/item/reagent_containers/food/snacks/meat/slab": 3, "/obj/item/stack/sheet/sinew": 2, "/obj/item/stack/sheet/bone": 2 }, loot: [{ $type: CAP_AMBER }], ...glow(2, 0.7, AMBER),
});
/** How well lit a tile must be for the stalker to leave whoever stands on it alone: about four steps from a lamp */
const SAFE_LIGHT = 0.42;
/** /mob/living/simple_animal/hostile/gloam_stalker: it won't go for prey that stands in the light, until it's hurt or they
 *  come within its reach */
export class Wickstalker extends HostileAnimal {
  override type = STALKER;
  private angry = 0;
  override canAttack(L: Atom | null): boolean {
    if (!super.canAttack(L)) return false;
    const T = L!.getTurf();
    if (!T || world.time < this.angry || L!.adjacent(this)) return true;
    return getLumcount(T) < SAFE_LIGHT;
  }
  override adjustHealth(amount: number, update = true, forced = false): number {
    if (amount > 0) this.angry = world.time + 150;
    return super.adjustHealth(amount, update, forced);
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (!this.stat) out.push("<span class='warning'>It keeps out of good light, and turns its head away from lamps that aren't its own.</span>");
    return out;
  }
}
registerType(STALKER, Wickstalker);

const RAIDER = { faction: ["snuffers", "pirate"] };
export const SNUFFERS = ["/mob/living/simple_animal/hostile/pirate/melee/gloam_snuffer", "/mob/living/simple_animal/hostile/pirate/ranged/gloam_snuffer"];
defineType(SNUFFERS[0], "/mob/living/simple_animal/hostile/pirate/melee", { name: "stranded Snuffer", desc: "Tar round the eyes, so that nothing shines. They have been down here a good while, and have stopped being sure that it was an accident.", ...RAIDER });
defineType(SNUFFERS[1], "/mob/living/simple_animal/hostile/pirate/ranged", { name: "stranded Snuffer", desc: "Tar round the eyes, so that nothing shines. They shoot at lights.", ...RAIDER });

// ================= the weather =================
export const SPOREFALL = "/datum/weather/sporefall";
defineType(SPOREFALL, "/datum/weather", {
  probability: 0, targetTrait: "planet", barometerPredictable: true,
  name: "sporefall",
  desc: "Every cap on the night side of the world lets go at once.",
  telegraphMessage: "<span class='notice'>The humming stops. All round you, the caps lift their rims, the way people breathe in.</span>",
  telegraphDuration: 300,
  telegraphSound: "sound/vm/space/drift_2.ogg",
  telegraphOverlay: "light_snow",
  weatherMessage: "<span class='notice'><i>The caps let go. The air fills with light, drifting down, and it is hard to breathe for it. Cover your face.</i></span>",
  weatherOverlay: "light_ash",
  weatherColor: "#8affe8",
  weatherDurationLower: 700,
  weatherDurationUpper: 1300,
  endMessage: "<span class='notice'>The last of the spores settle, and go out one by one. The humming begins again where it left off.</span>",
  endDuration: 200,
  areaType: OUT,
  protectedAreas: [HOME, RUIN, CAVE, VILLAGE, ORRERY, CAMP, HULL, LARDER],
  immunityType: "spores",
});
class Sporefall extends Weather {
  override weatherAct(L: Living) {
    // Any mask will do, and so will a sealed helmet
    if (!(L instanceof Human) || L.stat || L.slots.wear_mask || L.slots.head?.isType("/obj/item/clothing/head/helmet/space") || !prob(12)) return;
    L.adjustOxyLoss(4);
    if (prob(40)) L.emote("cough");
    else L.toChat(`<span class='warning'>${pick(["You breathe in a mouthful of light, and choke on it.", "Your throat is full of something soft.", "For a moment you know, quite clearly, which way everything is growing."])}</span>`);
  }
}
registerWeather(SPOREFALL, Sporefall);
