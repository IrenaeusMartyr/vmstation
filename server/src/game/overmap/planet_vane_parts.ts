// What Vane is made of (a departure, docs/2026-12-21-frontier.md): a sky for ground, decks hung in it, the rails round
// them and the bridges between, and everything a mining town had on its platforms when it was left. The sprites are
// drawn by tools/scripts/art/make_space_vane_icons.py into icons/vm/space/vane*.
//
// Falling. The gold cloud has the town's catch nets under it: whoever goes over the edge drops into the Catch, hurt and
// winded, with a stair to climb. The violet deep, in the Drop round the Main Anchor and out past the last platforms,
// has nothing under it at all. The two never look alike, a rail stands along every edge of the landing stage, and
// placards there say which is which.
import { NORTH, EAST, dirTo, type Overlay } from "@vmstation/shared";
import { MovementType, type Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { ChasmComponent } from "../effects/chasm";
import { Landmark } from "../effects/effects";
import { Living } from "../mobs/living";
import { Structure } from "../objects/structures";
import { Chasm, Floor, Mineral } from "../turfs/turfs";
import { pick, prob } from "../util";
import { Weather, registerWeather } from "../weather";
import { A, F, ORE_ROCK, PLAIN_ROCK, planetAreas, planetFloor, planetRock } from "./planet_parts";

/** Four fifths of nothing, and none of it oxygen */
export const VANE_AIR = "n2=26;co2=9;TEMP=236";
const sheet = (n: string) => `icons/vm/space/vane${n}`;
export const VANE_ICON = sheet("");
const air = { initialGasMix: VANE_AIR, planetaryAtmos: true };

// ---- the sky ----
export const SKY = "/turf/open/chasm/vane";
export const ABYSS = `${SKY}/deep`;
/** The storm the town hangs in the eye of: the end of the world */
export const STORM = "/turf/closed/indestructible/vane_storm";
defineType(SKY, "/turf/open/chasm", { name: "gold cloud", desc: "Cloud, going past underneath. Here and there, a long way down in it, you can see the knots of the town's catch nets. It would hurt.", icon: sheet("_sky"), iconState: "sky_0_0", smooth: 0, canSmoothWith: null, sky: "sky", ...air, baseturfs: { $type: SKY } });
defineType(ABYSS, SKY, { name: "the deep", desc: "Violet dark, and wind coming up out of it. There are no nets under this. There is nothing under this.", iconState: "deep_0_0", sky: "deep", baseturfs: { $type: ABYSS } });
defineType(STORM, "/turf/closed/indestructible/rock", { name: "storm wall", desc: "The inside of a storm that has been turning for longer than there have been people. The town hangs in the eye of it.", icon: sheet("_sky"), iconState: "storm_0_0", ...air });
/** Which piece of the repeating picture goes on a tile */
export const skyState = (kind: "sky" | "deep" | "storm", x: number, y: number) => `${kind}_${((x % 8) + 8) % 8}_${((y % 8) + 8) % 8}`;

/** Where the nets are: somebody who falls lands on one of these */
export const NET_MARK = "/obj/effect/landmark/vane_net";
defineType(NET_MARK, "/obj/effect/landmark", { name: "catch net" });
class NetMark extends Landmark {
  override type = NET_MARK;
}
registerType(NET_MARK, NetMark);

/** What a fall from the town comes to */
class SkyFall extends ChasmComponent {
  override fallMessage = "The deck goes up past you, and then there is only gold. Something with knots in it hits you very hard.";
  override oblivionMessage = "You fall into violet dark. The wind is very loud, and then you are used to it, and then it is quiet.";
  override async drop(AM: Movable) {
    const nets = this.parent.isType(ABYSS) ? [] : [...world.instancesOf(NetMark)].filter((N) => !N.destroyed && N.z === this.parent.z);
    this.targetTurf = nets.length ? pick(nets).getTurf() : null;
    await super.drop(AM);
  }
}
class VaneSky extends Chasm {
  override type = SKY;
  override initialize() {
    this.iconState = skyState(this.isType(ABYSS) ? "deep" : "sky", this.x, this.y);
    super.initialize();
    if (this.chasm) this.chasm.destroyed = true;
    this.chasm = new SkyFall(this, null);
  }
  /** Behind the cut corner of a wall is the deck it stands on, not the sky */
  override getSmoothUnderlayIcon(underlay: Overlay): boolean {
    underlay.icon = VANE_ICON;
    underlay.state = "coaming";
    return true;
  }
}
registerType(SKY, VaneSky);

// ---- decks ----
/** Boards and plates show no scars that this world has no sprite for */
class VaneDeck extends Floor {
  override type = F("vane_deck");
  override breakTile() {}
  override burnTile() {}
}
/** How many drawings each deck has */
export const VARIANTS: Record<string, [string, number]> = {};
function deck(id: string, state: string, n: number, name: string, desc: string, vars: Record<string, unknown> = {}): string {
  const t = `${F("vane_deck")}/${id}`;
  defineType(t, F("vane_deck"), { name, desc, iconState: state + (n ? "0" : ""), ...vars });
  if (n) VARIANTS[t] = [state, n];
  return t;
}
planetFloor("vane_deck", "/turf/open/floor/plating/beach", VANE_AIR, { name: "deck", icon: VANE_ICON, iconState: "plate0", baseturfs: { $type: SKY }, footstep: "plating", barefootstep: "hardbarefoot", clawfootstep: "hardclaw", heavyfootstep: "heavy" });
registerType(F("vane_deck"), VaneDeck);
export const PLATE = deck("plate", "plate", 4, "deck plate", "Riveted plate, teal where the paint has held. It hums very slightly, like a string.");
export const GRATE = deck("grate", "grate", 2, "deck grating", "Steel grating. You can see gold through it, moving.");
/** The plate along the edge of a deck */
export const COAMING = "coaming";
export const PADDECK = deck("pad", "pad", 3, "landing stage", "Double plate over box girders, scorched by twenty years of ships. This is the most solid thing in Highstay.");
export const PLANKS = deck("planks", "planks", 3, "planking", "Packing-case boards, nailed down over whatever was there. It gives a little.");
export const FROST = deck("frost", "frost", 2, "frosted deck", "Plate white with rime off the hailstones. Mind your feet.");
export const NET = deck("net", "net", 0, "catch net", "Rope as thick as your wrist, knotted at every hand's breadth, slung over nothing. It has caught a good many people, and most of their hats.", { slowdown: 1 });
export const BUILT = deck("marble", "marble", 1, "black stone", "Stone, out here, where there is no ground for it to have come from. It is not cold, and nothing settles on it.");
export const BUILT_STAR = deck("marble_star", "marble1", 0, "inlaid stone", "A ring of gold let into the black, and a ring inside it, and a light the size of a pea in the middle.");
/** Canvas: a tile of the airship's envelope, which one its state says */
export const CANVAS = deck("canvas", "env_19_9", 0, "airship envelope", "Doped canvas over a rib. It creaks when you put your weight on it, and it is a long way through.", { icon: sheet("_ship"), slowdown: 0.5, footstep: "carpet" });
/** A bridge: the sky, with something laid across it */
export const BRIDGE = deck("bridge", "sky_0_0", 0, "plank bridge", "Boards on two ropes. The rule was one at a time, and no running.", { icon: sheet("_sky"), footstep: "wood" });
export const GANTRY = deck("gantry", "sky_0_0", 0, "gantry", "Steel grating on two cables, swaying in a wind that never quite stops.", { icon: sheet("_sky") });

/** Floors under a roof */
function laid(id: string, parent: string, vars: Record<string, unknown> = {}): string {
  planetFloor(`vane_${id}`, parent, VANE_AIR, { baseturfs: { $type: PLATE }, ...vars });
  return F(`vane_${id}`);
}
export const BOARDS = laid("boards", "/turf/open/floor/wood");
export const CARPET = laid("carpet", "/turf/open/floor/carpet", { canSmoothWith: null });
export const TILE = laid("tile", "/turf/open/floor/plasteel", { name: "company tile" });
export const TILE_DARK = laid("tile_dark", "/turf/open/floor/plasteel/dark", { name: "company tile" });
export const LINO = laid("lino", "/turf/open/floor/plasteel/cafeteria", { name: "linoleum" });
export const VAULT = laid("vault", "/turf/open/floor/plasteel/elevatorshaft", { name: "vault floor" });

// ---- hail, for rock ----
export const HAIL_ID = "vane";
planetRock(HAIL_ID, FROST, VANE_AIR, "/turf/closed/mineral/snowmountain", { diamond: 6, gold: 20, titanium: 25, plasma: 10, bscrystal: 4 });
/** A hailstone too big to lift. Each is a stone of its own, and joins nothing beside it */
class HailRock extends Mineral {
  override initialize() {
    super.initialize();
    this.pixelX = 0;
    this.pixelY = 0;
    this.iconState = `hailrock${(this.x * 5 + this.y * 3) % 4}`;
  }
}
export const HAIL = [PLAIN_ROCK(HAIL_ID), ...["gold", "titanium", "titanium", "diamond", "plasma"].map((ore) => ORE_ROCK(ore, HAIL_ID))];
for (const t of new Set(HAIL)) {
  defineType(t, t.replace(`/planet/${HAIL_ID}`, ""), { name: "storm hail", desc: "Ice as big as a cart, and hard as rock. There are rings in it, and now and then something in the rings.", icon: VANE_ICON, iconState: "hailrock0", smoothIcon: "", smooth: 0, canSmoothWith: [], turfType: { $type: FROST }, baseturfs: { $type: FROST }, initialGasMix: VANE_AIR });
  registerType(t, HailRock);
}

// ---- walls ----
function wall(id: string, parent: string, name: string, desc: string, color: string): string {
  const t = `${parent}/vane_${id}`;
  defineType(t, parent, { name, desc, color, ...air, baseturfs: { $type: PLATE } });
  return t;
}
export const W_WORKS = wall("works", "/turf/closed/wall/mineral/titanium", "company wall", "Pressed steel, painted in Meridian teal, which was the cheapest colour there was.", "#7fb8b2");
export const W_OFFICE = wall("office", "/turf/closed/wall/mineral/titanium", "counting house wall", "White enamel panels. Somebody was paid to keep them this white, up to a certain date.", "#f0dcb0");
export const W_SHACK = wall("shack", "/turf/closed/wall/mineral/wood", "shack wall", "Crate boards, sailcloth and tar. You can hear next door breathing, or could.", "#d8b48a");
export const W_CANVAS = wall("canvas", "/turf/closed/wall/mineral/titanium", "canvas wall", "White canvas laced over a light frame. It breathes in and out.", "#cfe0f4");
export const W_SHIP = wall("ship", "/turf/closed/wall/mineral/wood", "airship bulkhead", "Varnished ply, as thin as a playing card and a good deal lighter.", "#e8a878");
export const W_VAULT = wall("vault", "/turf/closed/wall/r_wall", "vault wall", "Four inches of plate on a deck where every pound was argued over.", "#fff0c8");
export const W_BRASS = wall("brass", "/turf/closed/wall/mineral/titanium", "observatory wall", "Copper sheet over cork, gone green at the seams.", "#9cc89a");

// ---- areas ----
planetAreas(HAIL_ID, "Vane", ["sound/effects/space_wind.ogg", "sound/ambience/ambivapor1.ogg", "sound/effects/space_wind.ogg", "sound/ambience/ambimystery.ogg"], ["sound/effects/space_wind.ogg", "sound/ambience/ambiatmos.ogg", "sound/ambience/ambiodd.ogg"]);
export const OUT = A(HAIL_ID);
export const LIT = `${OUT}/building`;
export const DARK = `${OUT}/ruin`;

// ---- rails ----
/** A handrail along one side of its tile: it stops a step that way, from either side, and nothing else. Rounds, things
 *  thrown and things that fly go over it */
export const RAILING = "/obj/structure/railing";
export const RAIL = `${RAILING}/vane`;
export const ROPE = `${RAIL}/rope`;
defineType(RAILING, "/obj/structure", { name: "railing", desc: "It is there for a reason.", icon: VANE_ICON, iconState: "rail", anchored: true, density: false, maxIntegrity: 80, broken: false });
defineType(RAIL, RAILING, { name: "handrail", desc: "Yellow, waist high, and worn bright along the top. Beyond it is a great deal of air." });
defineType(ROPE, RAIL, { name: "rope rail", desc: "Rope on stanchions. It will hold you if you don't hit it hard.", iconState: "rope", maxIntegrity: 40 });
defineType(`${RAIL}/broken`, RAIL, { name: "broken handrail", desc: "Something went through this. There is nothing here to stop you doing the same.", iconState: "rail_broken", broken: true });
defineType(`${ROPE}/broken`, ROPE, { name: "parted rope", desc: "The ends are frayed, and they stream out over the drop.", iconState: "rope_broken", broken: true });
export class Railing extends Structure {
  override type = RAILING;
  override broken = false;
  override initialize() {
    super.initialize();
    // The near rail is in front of whoever leans on it
    this.layer = this.dir === NORTH ? 2.9 : 4.3;
  }
  private stops(mover: Movable, towards: Turf | null): boolean {
    const here = this.getTurf();
    if (this.broken || !here || !towards || dirTo(here.x, here.y, towards.x, towards.y) !== this.dir) return false;
    return !mover.throwing && !(mover.movementType & (MovementType.Flying | MovementType.Floating)) && !mover.isType("/obj/item/projectile");
  }
  override canPass(mover: Movable, _target: Turf, from: Turf | null): boolean {
    return !this.stops(mover, from);
  }
  override checkExit(mover: Movable, target: Turf): boolean {
    return !this.stops(mover, target);
  }
}
registerType(RAILING, Railing);

// ---- what is painted on, and what only the sky holds up ----
export const DECAL = "/obj/effect/turf_decal/vane";
defineType(DECAL, "/obj/effect/turf_decal", { icon: VANE_ICON, iconState: "skirt0" });
/** Things over open sky: they belong to no deck, and never fall */
export const ALOFT = "/obj/effect/abstract/vane";
const aloft = (id: string, name: string, desc: string, icon: string, iconState: string, vars: Record<string, unknown> = {}) => {
  defineType(`${ALOFT}/${id}`, ALOFT, { name, desc, icon, iconState, ...vars });
  return `${ALOFT}/${id}`;
};
defineType(ALOFT, "/obj/effect/abstract", { name: "something in the sky", anchored: true, density: false, layer: 5.2 });
const BALLOON_WORDS = [
  ["company balloon", "One of the lifters that hold the town up, in Meridian ochre. It is still tight. Nobody has topped it up in years."],
  ["patched balloon", "A lifter that has been mended with whatever was going: shirts, sails, a tablecloth."],
  ["dark balloon", "Government-surplus envelope, a hundred years old, with eleven owners' names painted out."],
  ["striped balloon", "It says HIGHSTAY REGATTA on the far side. There was one regatta."],
];
export const BALLOON = BALLOON_WORDS.map(([n, d], i) => aloft(`balloon${i}`, n, d, sheet("_big"), `balloon${i}`, { pixelX: -32 }));
export const CHAPEL_BALLOON = aloft("chapel", "the chapel balloon", "Blue and white, with suns on it, sewn by hand by people who had work in the morning. It is the best-kept thing in the town.", sheet("_chapel"), "chapel", { pixelX: -80 });
export const FIN = aloft("fin", "tail fin", "The fin of the airship Fair Dealing, with the company's M on it.", sheet("_big"), "fin", { pixelX: -32, layer: 3.4 });
export const GALLOWS = aloft("gallows", "skyhook headframe", "Two legs and a sheave wheel, straddling a hole in the deck. The cable goes straight down through it and doesn't sway.", sheet("_big"), "gallows", { pixelX: -32, layer: 4.6 });
export const CHAIN_NS = aloft("chain_ns", "great chain", "Black links as long as a man, with gold worn into the bearing faces. MERIDIAN PATENT ANCHOR CABLE is stencilled on them, over something carved.", VANE_ICON, "chain_ns", { layer: 2.5 });
export const CHAIN_EW = aloft("chain_ew", "great chain", "Black links as long as a man, with gold worn into the bearing faces. MERIDIAN PATENT ANCHOR CABLE is stencilled on them, over something carved.", VANE_ICON, "chain_ew", { layer: 2.5 });
export const CHAIN_NE = aloft("chain_ne", "great chain", "Black links as long as a man. It is as taut as a bar.", sheet("_chain"), "chain_ne", { pixelX: -32, pixelY: -32, layer: 2.5 });
export const CHAIN_NW = aloft("chain_nw", "great chain", "Black links as long as a man. It is as taut as a bar.", sheet("_chain"), "chain_nw", { pixelX: -32, pixelY: -32, layer: 2.5 });

/** Banks of cloud that stand up out of the rest, six tiles by three and a half: paler ones, the hollows between them,
 *  and what moves in the deep */
export const BANK = [0, 1, 2, 3].map((i) => aloft(`bank${i}`, "cloud bank", "A bank of cloud, going the same way as all the rest of it. The town isn't.", sheet("_cloud"), `bank${i}`, { pixelX: -80, layer: 2.02, mouseOpacity: 0 }));
export const TROUGH = [0, 1].map((i) => aloft(`trough${i}`, "cloud", "A hollow in the gold, rose brown at the bottom.", sheet("_cloud"), `trough${i}`, { pixelX: -80, layer: 2.015, mouseOpacity: 0 }));
export const MURK = [0, 1].map((i) => aloft(`murk${i}`, "the deep", "Something slow, a very long way down. It is probably weather.", sheet("_cloud"), `murk${i}`, { pixelX: -80, layer: 2.015, mouseOpacity: 0 }));

// ---- what stands on the decks ----
const PROP = "/obj/structure/vane";
defineType(PROP, "/obj/structure", { name: "relic of Highstay", icon: VANE_ICON, iconState: "bench", anchored: true, density: false, resistanceFlags: 64, top: null });
class VaneProp extends Structure {
  override type = PROP;
  /** The half of it drawn on the tile above */
  top: string | null = null;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.top ? [{ icon: VANE_ICON, state: this.top, py: 32, over: 4.6 }] : [];
  }
}
registerType(PROP, VaneProp);
const prop = (id: string, name: string, desc: string, vars: Record<string, unknown> = {}) => {
  defineType(`${PROP}/${id}`, PROP, { name, desc, iconState: id, ...vars });
  return `${PROP}/${id}`;
};
const solid = { density: true };
/** The foot of something bigger than its tile */
export const BULK = prop("blank", "ironwork", "Part of something larger.", { ...solid, mouseOpacity: 0 });
export const LAMP = prop("lamp", "deck lamp", "A gas lamp, burning off the town's own supply. Nobody told it to stop.", { ...solid, top: "lamp_top", lightRange: 5, lightPower: 0.9, lightColor: "#ffd890" });
export const LAMP_DEAD = prop("lamp_dead", "dead lamp", "The mantle has gone.", { ...solid, top: "lamp_dead_top" });
export const BOTTLES = prop("bottles", "racked bottles", "Pressure bottles in a rack: fuel cut, oxygen, lift.", solid);
export const BOTTLES_SPENT = prop("bottles_spent", "empty bottles", "Every valve is open. Somebody emptied these on purpose.", solid);
export const MANIFOLD = prop("manifold", "valve manifold", "Three red wheels and no labels. The third one is worn much brighter than the others.", solid);
export const GAUGE = prop("gauge", "pressure station", "A dial, a slot for tickets, and two buttons. The needle is not quite at rest.", { ...solid, lightRange: 1, lightColor: "#ff9a5a" });
export const CABLE_DRUM = prop("cable_drum", "cable drum", "A drum of mooring cable, new, never paid out. They stopped needing it.", solid);
export const TROLLEY = prop("trolley", "luggage trolley", "Cases, strapped and labelled for a ship that took the directors first.", solid);
export const TROLLEY_WASH = prop("trolley_wash", "laundry trolley", "Other people's sheets, still folded.", solid);
export const COWL = prop("cowl", "deck ventilator", "A brass-lipped cowl. Every one in the town is turned the same way, out of a wind that has only ever had one direction.", solid);
export const BOLLARD = prop("bollard", "bollards", "Mooring posts, worn to a waist by rope. Whatever was last tied up here was cast off in a hurry.", solid);
export const PALLET = [0, 1, 2].map((v) => prop(`pallet${v}`, "sheeted freight", ["Freight under a tarpaulin, lashed, labelled HIGHSTAY, TO BE CALLED FOR.", "Machine parts, by the shape. The lashings have never been touched.", "Something soft, under sailcloth. It says WINTER ISSUE, and the date is two winters late."][v], solid));
export const PIPESTACK = prop("pipestack", "stacked main", "Lengths of gas main, chocked so they can't roll. You can see why they'd be careful.", solid);
export const BENCH = prop("bench", "bench", "A slatted bench. Names are cut all along the back rail.");
export const HAMMOCK = [0, 1, 2].map((v) => prop(`hammock${v}`, "hammock", "Slept in by three shifts. It never had time to get cold.", { layer: 3.3 }));
export const WASHING = [0, 1, 2].map((v) => prop(`washing${v}`, "washing line", "Shirts, small and large. They have been drying for a very long time.", { layer: 4.4 }));
export const TRAY = [0, 1, 2].map((v) => prop(`tray${v}`, "growing tray", ["Tomatoes, gone wild in the drip from a cracked gutter.", "Beans, or their descendants.", "Barley. It seeded itself and came up again, year on year, thinner each time."][v], solid));
export const KIOSK = [0, 1, 2].map((v) => prop(`kiosk${v}`, ["soup stall", "news stand", "bun stall"][v], ["A stall under a striped awning. The urn is dry. The price of soup has been crossed out five times, each time for a lower one.", "The Highstay Intelligencer, four sheets, weekly. The last bundle was never cut open.", "Buns, or what were buns. They would stop a bullet."][v], { ...solid, top: `kiosk${v}_top` }));
export const HOARDING = [0, 1, 2].map((v) => prop(`hoarding${v}`, "company hoarding", ["Boards, twelve feet high, put up overnight.", "MAIN ANCHOR. COMPANY PROPERTY. NO ADMITTANCE. NO QUESTIONS AT THE GATE.", "Two of the boards have been kicked out, from the outside, by somebody small."][v], { ...solid, top: `hoarding${v}_top` }));
export const BUNTING = prop("bunting", "bunting", "Paper flags. FOUNDERS' DAY, says every fourth one.", { layer: 4.4 });
export const CHART_TABLE = prop("chart_table", "wind chart", "A chart of the winds round Highstay, hour by hour, for six years. In the middle, where the town is, somebody has drawn a very small circle and pressed hard.", solid);
export const ALTAR = prop("altar", "altar", "A packing case under a good cloth. The device worked on it is an anchor, with a small circle at each end of the cross-piece, one above and one below.", solid);
export const LINK = prop("link", "cut link", "One link of the great chain. It took a gang nine weeks to cut it, and the chain closed up behind it by morning.", solid);
export const DESK = prop("desk", "clerk's desk", "A desk with a machine on it. The last line typed is a number, and then the same number again, a little smaller.", solid);
export const DESK_FILES = prop("desk_files", "desk of ledgers", "Ledgers, in four different hands. The fourth hand is very neat, and wrote only at night.", solid);
export const PAY_PACKETS = prop("pay_packets", "pay packets", "Manila envelopes with names and numbers, sealed, in rows. There are three hundred and twelve in the room. Not one has been opened.");
export const HOOK = prop("hook", "cargo hook", "A hook on a chain fall, big enough to hang a man from by his whole coat.", { layer: 4.4 });
export const HAILSTONE = prop("hailstone", "netted hailstone", "A stone out of the storm belt, tagged and netted for the scales. Cut one open and there are rings in it, like a tree, and sometimes something in the middle.", solid);
export const ANEMOMETER = prop("anemometer", "anemometer", "Three red cups going round. They have never once stopped, and never once hurried.", { ...solid, top: "anemometer_top" });
export const BAROMETER = prop("barometer", "great barometer", "A column of mercury as high as you are. A brass rider marks the day it was hung. The mercury stands a hand's breadth above it.", { ...solid, top: "barometer_top" });
export const BELL = prop("bell", "chapel bell", "Cast from a spoiled valve casting. It rings by itself, once, every eleven days, and always has.", { ...solid, top: "bell_top" });
const SIGN_WORDS: Record<string, [string, string]> = {
  warn: ["warning placard", "<b>MIND THE DROP.</b> GOLD CLOUD: nets below. You will be bruised and you will be charged. VIOLET: no nets. You will not be charged."],
  town: ["town sign", "<b>HIGHSTAY.</b> A Meridian Lift &amp; Gas Town. Population 312. Altitude: <i>steady</i>. The last word has been painted over something else."],
  keep: ["company notice", "<b>MAIN ANCHOR.</b> Meridian Patent. No persons beyond this rail. It is an ordinary anchor."],
  pay: ["pay office notice", "<b>WAGES</b> will be paid on Friday, in person, to the person named, on production of that person. Under it, in pencil: <i>which Friday</i>"],
};
export const SIGN = (k: "warn" | "town" | "keep" | "pay") => `${PROP}/sign_${k}`;
for (const [k, [name, desc]] of Object.entries(SIGN_WORDS)) prop(`sign_${k}`, name, desc, { ...solid, top: `sign_${k}_top` });

const TALL = { ...solid, icon: sheet("_tall"), pixelX: -16, layer: 4.5 };
export const FLARE = prop("flare", "flare stack", "It burns off what the refinery can't sell. There has been nothing in the refinery for years. It burns anyway, and leans the same way every hour of the day.", { ...TALL, lightRange: 9, lightPower: 1.2, lightColor: "#ff9a40" });
export const STILL = [0, 1].map((v) => prop(`still${v}`, "fractionating column", "Forty feet of lagged steel. Cloud goes in at the bottom, and fuel, lift gas and a smell come out at the top, the middle and everywhere.", TALL));
export const MAST = prop("mast", "mooring mast", "The top swivels to let a ship lie to the wind. It has rusted pointing one way, since the wind here never asked it to turn.", { ...TALL, lightRange: 3, lightColor: "#ff4030" });
export const SPHERE = aloft("sphere", "gas sphere", "A pressure sphere the size of a house, with a red band to show how full it is. The band is painted on.", sheet("_big"), "sphere", { pixelX: -32, layer: 4.5 });
export const WINCH = aloft("winch", "the great winch", "Four miles of cable on a drum, and a donkey engine to haul it. The cable is all wound in, and clean, and dry.", sheet("_big"), "winch", { pixelX: -32, layer: 4.5 });
export const TELESCOPE = aloft("telescope", "the great refractor", "A telescope that can count the towers of Candlewick. It is pointing straight down, through a hole somebody cut in the floor.", sheet("_big"), "telescope", { pixelX: -32, layer: 4.5 });
export const SPIRE = aloft("spire", "the Main Anchor", "It isn't an anchor, or it isn't the town's. A spire of black stone stands up out of the deep with four circles on its face, round a fifth with a line drawn through it, down. Light runs along its edges. All of it runs down. You can feel through your boots that it is holding on to something, and that something is holding on to it.", sheet("_spire"), "spire", { pixelX: -32, layer: 4.7, lightRange: 7, lightPower: 1, lightColor: "#c890ff" });

// ---- what lives in the sky ----
const nothing = { min_oxy: 0, max_oxy: 0, min_tox: 0, max_tox: 0, min_co2: 0, max_co2: 0, min_n2: 0, max_n2: 0 };
const skyborn = { mobBiotypes: ["organic", "beast"], movementType: 2, atmosRequirements: nothing, minbodytemp: 0, maxbodytemp: 500, weatherImmunities: ["gale"], speakChance: 0, goldCoreSpawnable: 0 };
export const RAY = "/mob/living/simple_animal/vane_ray";
defineType(RAY, "/mob/living/simple_animal", {
  ...skyborn, name: "sky ray", desc: "A kite of blue muscle as wide as a cart, with a row of lamps down its back. It grazes on the cloud and is not interested in you.",
  icon: sheet("_beast"), iconState: "ray", iconLiving: "ray", iconDead: "ray_dead", pixelX: -16, pixelY: -16, health: 90, maxHealth: 90, turnsPerMove: 3, speed: 1, density: false, layer: 4.8, mobSize: 3,
  responseHelp: "strokes", responseDisarm: "nudges aside", responseHarm: "hits", emoteSee: ["banks slowly", "opens and shuts its lamps"], speakEmote: ["hums"], lightRange: 2, lightColor: "#ffe28a",
  butcherResults: { "/obj/item/reagent_containers/food/snacks/carpmeat": 4, "/obj/item/stack/sheet/sinew": 2 },
});
export const DRIFTER = "/mob/living/simple_animal/vane_drifter";
defineType(DRIFTER, "/mob/living/simple_animal", {
  ...skyborn, name: "lantern drifter", desc: "A bell of pink gas with a light in it, going wherever it is going. The children of Highstay kept them on strings.",
  icon: sheet("_mob"), iconState: "drifter", iconLiving: "drifter", iconDead: "drifter_dead", health: 12, maxHealth: 12, turnsPerMove: 6, density: false, layer: 4.7, mobSize: 1,
  responseHelp: "cups", responseDisarm: "wafts aside", responseHarm: "bursts", emoteSee: ["pulses", "drifts a little higher"], speakEmote: ["pulses"], lightRange: 3, lightPower: 0.7, lightColor: "#ffb0d0",
});
export const HOOKWING = "/mob/living/simple_animal/hostile/vane_hookwing";
defineType(HOOKWING, "/mob/living/simple_animal/hostile", {
  ...skyborn, name: "hookwing", desc: "Mostly mouth, on two pairs of stiff wings. They nested under the decks and lived on scraps, and there have been no scraps for years.",
  icon: sheet("_mob"), iconState: "hookwing", iconLiving: "hookwing", iconDead: "hookwing_dead", health: 45, maxHealth: 45, speed: 1, moveToDelay: 4, turnsPerMove: 5, visionRange: 7, aggroVisionRange: 8, layer: 4.2,
  meleeDamageLower: 8, meleeDamageUpper: 13, objDamage: 10, environmentSmash: 0, attacktext: "rakes", attackSound: "sound/weapons/bite.ogg", speakEmote: ["clatters"], faction: ["vane"], aIntent: "harm", stopAutomatedMovementWhenPulled: 0,
  butcherResults: { "/obj/item/reagent_containers/food/snacks/meat/slab": 1, "/obj/item/stack/sheet/bone": 1 },
});
export const AUDITOR = "/mob/living/simple_animal/hostile/vane_auditor";
defineType(AUDITOR, "/mob/living/simple_animal/hostile", {
  ...skyborn, mobBiotypes: ["robotic"], movementType: 1, name: "auditor", desc: "A brass clerk on one wheel, with a lamp for a face and a stack of forms. It has been told to pay nobody who is not on the list, and to let nobody leave with the list.",
  icon: sheet("_mob"), iconState: "auditor", iconLiving: "auditor", iconDead: "auditor_dead", health: 110, maxHealth: 110, speed: 2, moveToDelay: 5, turnsPerMove: 8, visionRange: 5, aggroVisionRange: 7,
  meleeDamageLower: 12, meleeDamageUpper: 18, objDamage: 30, environmentSmash: 0, attacktext: "stamps", attackSound: "sound/weapons/smash.ogg", speakChance: 2, speak: ["NAME AND NUMBER.", "NEXT.", "THIS WINDOW IS CLOSED.", "SIGN HERE. AND HERE.", "PAYMENT IS ON FRIDAY."], speakEmote: ["rattles", "states"], faction: ["vane"], aIntent: "harm",
  deathmessage: "stamps one last form, and stops.", loot: [{ $type: "/obj/item/stack/spacecash/c200" }, { $type: "/obj/effect/decal/cleanable/oil" }],
});

// ---- the gale ----
export const GALE = "/datum/weather/vane_gale";
defineType(GALE, "/datum/weather", {
  probability: 0, targetTrait: "planet", barometerPredictable: true,
  name: "hail gale",
  desc: "The storm wall leans in, and throws stones.",
  telegraphMessage: "<span class='boldwarning'>Every cable in the town changes its note at once. The gold is going brown to the west. Get indoors, or get hold of something.</span>",
  telegraphDuration: 350,
  telegraphSound: "sound/effects/space_wind.ogg",
  telegraphOverlay: "light_snow",
  weatherMessage: "<span class='userdanger'><i>The gale comes through Highstay like a train, with hail in it! Cover your head, and keep away from the gaps in the rails!</i></span>",
  weatherSound: "sound/effects/space_wind.ogg",
  weatherOverlay: "snow_storm",
  weatherColor: "#ffdca8",
  weatherDurationLower: 500,
  weatherDurationUpper: 1000,
  endMessage: "<span class='boldannounce'>The gale passes. The decks swing, and settle, and are exactly where they were before.</span>",
  endDuration: 150,
  areaType: OUT,
  protectedAreas: [LIT, DARK, `${OUT}/cave`],
  immunityType: "gale",
});
class Gale extends Weather {
  override weatherAct(L: Living) {
    if (L.movementType & MovementType.Flying || L.buckledTo) return;
    if (prob(30) && !(L as Living & { slots?: Record<string, unknown> }).slots?.head) L.adjustBruteLoss(2);
    if (!prob(10)) return;
    // It shoves whoever is in the open, but never over an edge: that is for them to do
    const to = L.getTurf()?.getStep(EAST);
    if (!to || to.density || to instanceof Chasm) return;
    L.toChat("<span class='warning'>The wind takes a step for you!</span>");
    L.step(EAST);
  }
}
registerWeather(GALE, Gale);
