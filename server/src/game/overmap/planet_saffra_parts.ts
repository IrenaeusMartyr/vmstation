// What Saffra is made of (a departure, docs/2026-12-20-space.md): the kinds of ground a deep desert has besides
// open sand, its red rock, the marks the wind and the first comers left on it, and the things that stand about on it.
// Their sprites are drawn by tools/scripts/art/make_space_saffra_icons.py into icons/vm/space/saffra.
//
// Only open sand (planet_parts.ts's F("sand")) is sand to the worm and to the spice: it swims under that and nothing
// else, and a storm leaves its blooms on that and nothing else (planet_life.ts). Every ground here is somewhere to
// stand when the sand hums.
import { world } from "../../engine/world";
import { defineType } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Structure } from "../objects/structures";
import { Effect } from "../effects/effects";
import { Turf } from "../../engine/turf";
import { DESERT_AIR, F } from "./planet_parts";
import { spiceDug } from "./planet_life";

export const ICON = "icons/vm/space/saffra";

// ---- dice of its own, so that one seed is one Saffra ----
export class Dice {
  private s: number;
  constructor(seed: number) {
    this.s = (seed >>> 0) || 1;
  }
  /** 0 up to, not including, 1 */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** A whole number from a to b, both included */
  int(a: number, b: number): number {
    return a + Math.floor(this.next() * (b - a + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)];
  }
  shuffle<T>(list: T[]): T[] {
    for (let i = list.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
}

// ---- ground ----
/** Ground of the desert that isn't open sand: it keeps the planet's air and heat, and digging it up leaves itself */
function ground(id: string, name: string, desc: string, state: string, vars: Record<string, unknown> = {}): string {
  const t = F(`saffra_${id}`);
  defineType(t, "/turf/open/floor/plating/beach", { name, desc, icon: ICON, iconState: state, initialGasMix: DESERT_AIR, planetaryAtmos: true, baseturfs: { $type: t }, ...vars });
  return t;
}
export const SAND = F("sand");
export const SHALLOW = ground("shallow", "shallow sand", "A skin of sand over rock: you can feel the stone through your boots. Too thin for anything to swim in.", "shallow0");
export const PAN = ground("pan", "hardpan", "Clay baked as hard as brick and cracked into plates. Nothing digs through this, from above or below.", "pan0", { footstep: "floor", barefootstep: "hardbarefoot", clawfootstep: "hardclaw" });
export const SALT = ground("salt", "salt flat", "The bed of a lake a million years gone: white, level, and bright enough to hurt.", "salt0", { footstep: "floor", barefootstep: "hardbarefoot", clawfootstep: "hardclaw" });
export const SLICK = ground("slick", "shield rock", "Red rock the wind has sanded as smooth as a table. Whatever lives under the sand doesn't come here.", "slick0", { footstep: "floor", barefootstep: "hardbarefoot", clawfootstep: "hardclaw" });
export const SINTER = ground("sinter", "sintered sand", "Sand fused to a brown glass by drive flame, over and over, until it would bear a ship.", "sinter0", { footstep: "floor", barefootstep: "hardbarefoot", clawfootstep: "hardclaw" });
export const GRAVEL = ground("gravel", "dry riverbed", "Rounded stones and grit. Water ran here once, and for long enough to do this.", "gravel0");
/** How many drawings each ground has: a tile is given one of them when the land is dressed */
export const VARIANTS: Record<string, [string, number]> = { [SHALLOW]: ["shallow", 3], [PAN]: ["pan", 4], [SALT]: ["salt", 3], [SLICK]: ["slick", 4], [SINTER]: ["sinter", 2], [GRAVEL]: ["gravel", 2] };

/** Decks and floors under a roof on Saffra */
function floor(id: string, parent: string, vars: Record<string, unknown> = {}): string {
  const t = F(`saffra_${id}`);
  defineType(t, parent, { initialGasMix: DESERT_AIR, planetaryAtmos: true, baseturfs: { $type: F("desert_plating") }, ...vars });
  return t;
}
export const PLATE = F("desert_plating");
export const DECK = floor("deck", "/turf/open/floor/plasteel");
export const DECK_DARK = floor("deck_dark", "/turf/open/floor/plasteel/dark");
export const PLANKS = floor("planks", "/turf/open/floor/wood", { name: "planking", desc: "Crate boards laid over the rock.", baseturfs: { $type: SLICK } });
export const FLAGS = F("desert_stone");

// ---- rock ----
/** What the red rock holds, and how often: gold above all */
export const ORES: [string, number][] = [["iron", 40], ["plasma", 12], ["silver", 12], ["titanium", 11], ["gold", 25], ["uranium", 10], ["diamond", 1], ["bscrystal", 1]];
const rockVars = { turfType: { $type: SLICK }, baseturfs: { $type: SLICK }, initialGasMix: DESERT_AIR };
/** Plain red rock, and rock that is all one ore. Which rock holds ore is settled as the land is made, seam by seam:
 *  the game's own ore-bearing rock becomes another turf as it wakes, and would lose its caprock doing it */
export const STONE = "/turf/closed/mineral/planet/saffra";
export const VEIN = (ore: string) => `/turf/closed/mineral/${ore}/planet/saffra`;
defineType(STONE, "/turf/closed/mineral", { ...rockVars, name: "red rock" });
for (const [ore] of ORES) defineType(VEIN(ore), `/turf/closed/mineral/${ore}`, { ...rockVars, name: "red rock" });
/** The wall of the world */
export const RIM = "/turf/closed/indestructible/rock/saffra";
defineType(RIM, "/turf/closed/indestructible/rock", { name: "shield wall", desc: "The red rock of the great shield, standing straight up out of the sand. No tool you could carry would mark it." });
/** Sandstone, cut: the shrine is built of it, and so is the wind wall, in blocks the sand has since stained */
export const BLOCK = "/turf/closed/wall/mineral/sandstone";
export const WIND_WALL = "/turf/closed/wall/mineral/sandstone/saffra_wind";
defineType(WIND_WALL, BLOCK, { name: "wind wall", desc: "Sandstone blocks piled dry, chest high and a block thick, along the windward side of the landing field. Whoever built it meant to come back.", color: "#d9a273" });

/** /obj/effect/saffra_cap: the look of the rock. The game's rock is the grey of an asteroid: this paints the red
 *  caprock of a mesa over the rock it is put on, with a cliff down whichever sides are open, and is gone. Mined
 *  out, the rock takes its paint with it */
export const CAP = "/obj/effect/saffra_cap";
defineType(CAP, "/obj/effect", { name: "caprock", icon: ICON, iconState: "mesa_15" });
class Cap extends Effect {
  override type = CAP;
  override initialize() {
    super.initialize();
    const t = this.loc;
    if (t instanceof Turf) {
      // Mineable rock is drawn four pixels down and left of its tile, for its smoothing sheet: the cap is not
      const shift = t.isType("/turf/closed/mineral") ? 4 : 0;
      t.addOverlay({ icon: ICON, state: this.iconState, px: shift, py: shift, over: 4.35, color: this.color ?? undefined });
    }
    this.qdel();
  }
}
registerType(CAP, Cap);

// ---- marks on the ground: they paint themselves onto the tile and are gone, so the sand under them is still bare ----
export const MARK = "/obj/effect/turf_decal/saffra";
defineType(MARK, "/obj/effect/turf_decal", { icon: ICON, iconState: "ripple0" });

// ---- things that stand about ----
const BASE = "/obj/structure/saffra";
defineType(BASE, "/obj/structure", { name: "relic", icon: ICON, anchored: true, density: false, resistanceFlags: 2 });
function thing(id: string, name: string, desc: string, state: string, vars: Record<string, unknown> = {}): string {
  const t = `${BASE}/${id}`;
  defineType(t, BASE, { name, desc, iconState: state, ...vars });
  return t;
}
const OVER = { layer: 4.2 };

export const CAIRN = thing("cairn", "cairn", "Flat stones piled chest high by somebody who wanted to find this place again, or wanted you to.", "cairn", { density: true });
export const STAKE = thing("stake", "survey stake", "A fibreglass rod with a rag of orange tape on it. Harvester crews stake a lane before they run it.", "stake");
export const ROVER_L = thing("rover_l", "buried rover", "A six-wheeled ground car, nose down in a dune that wasn't there when it was parked. The sand has had the paint off it.", "rover_l", { density: true });
export const ROVER_R = thing("rover_r", "buried rover", "The back half of a ground car. The load bed is full of sand to the rails.", "rover_r", { density: true });
export const BEACON = thing("beacon", "landing beacon", "An amber lamp on a pole of scaffold tube, guyed against the wind and run off a sun-cell. Somebody keeps the glass clean, or the sand does.", "beacon", { density: true, lightRange: 4, lightPower: 0.8, lightColor: "#ffb347" });
export const BEACON_TOP = thing("beacon_top", "landing beacon", "The lamp of a landing beacon.", "beacon_top", OVER);
export const TENT_L = thing("tent_l", "lean-to", "Sailcloth on poles, patched with cargo netting. It is the only shade for a day's walk.", "tent_l", OVER);
export const TENT_R = thing("tent_r", "lean-to", "Sailcloth on poles, patched with cargo netting. It is the only shade for a day's walk.", "tent_r", OVER);
export const EYE = thing("eye", "eye over the door", "An open eye cut into the lintel, a hand across, and inlaid with something blue that the sand hasn't dulled.", "eye", { layer: 3.4 });
// The harvester's
export const TRACK = thing("track", "crawler track", "A track link as wide as a bunk is long. There are hundreds of them, and every one is worn bright.", "track", { density: true });
export const TRACK_L = thing("track_l", "crawler track", "The end of a crawler track, where it goes round the idler.", "track_l", { density: true });
export const TRACK_R = thing("track_r", "crawler track", "The end of a crawler track, where it goes round the drive sprocket.", "track_r", { density: true });
export const SCOOP = (part: "t" | "m" | "b") => `${BASE}/scoop_${part}`;
for (const p of ["t", "m", "b"] as const) thing(`scoop_${p}`, "intake scoop", "The harvester's mouth: a steel lip that planed the top hand's breadth off a dune and swallowed it. It is packed solid now.", `scoop_${p}`, { density: true });
export const STACK = thing("stack", "exhaust stack", "A stack as thick as a man, scoured to bare metal up one side.", "stack", { density: true });
export const STACK_TOP = thing("stack_top", "exhaust stack", "The top of an exhaust stack. Nothing has come out of it for a long time.", "stack_top", OVER);
export const LUG = thing("lug", "lifting lug", "A steel eye as big as a hatch, welded to the frame: one of the four a carryall's hooks took when it lifted the rig clear of a worm. This one's shackle pin is sheared through.", "lug", { layer: 4.4 });
export const CABLE = (k: 0 | 1) => `${BASE}/cable${k}`;
for (const k of [0, 1] as const) thing(`cable${k}`, "lifting cable", "Steel rope as thick as a wrist, lying where it fell. The broken end has opened like a flower.", `cable${k}`);
export const SIEVE = thing("sieve", "sifting screen", "A shaker screen on springs. Sand went through and the spice stayed on top, and somebody raked it off by hand.", "sieve", { density: true });
// The great worm's
const BONE = "A rib of something far too big, bleached white and worn smooth by the sand. There are dozens of them, in two rows, going on and on.";
export const RIB = (side: "l" | "r") => `${BASE}/rib_${side}`;
export const RIB_TOP = (side: "l" | "r") => `${BASE}/rib_${side}_top`;
for (const s of ["l", "r"] as const) {
  thing(`rib_${s}`, "worm rib", BONE, `rib_${s}`, { density: true });
  thing(`rib_${s}_top`, "worm rib", BONE, `rib_${s}_top`, OVER);
}
export const VERTEBRA = thing("vertebra", "worm vertebra", "A knuckle of bone the size of an ore box.", "vertebra", { density: true });
export const VERTEBRA_SMALL = thing("vertebra_s", "worm vertebra", "A knuckle of the tail, no bigger than a barrel.", "vertebra_s", { density: true });
export const SKULL = (r: number, c: number) => `${BASE}/skull_${r}${c}`;
for (let r = 0; r < 3; r++) {
  for (let c = 0; c < 3; c++) {
    thing(`skull_${r}${c}`, "worm skull", "A ring of bone you could walk a mule through, set all round with sockets where teeth as long as your arm used to be. One socket is fresher than the rest: that tooth was taken, and not long ago.", `skull_${r}${c}`, { density: !(r === 1 && c === 1) });
  }
}
export const THOPTER = (r: number, c: number) => `${BASE}/thopter_${r}${c}`;
for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) thing(`thopter_${r}${c}`, "wrecked ornithopter", "A two-seat scout flier, down hard. One wing is folded under it and the other is somewhere else. The canopy is starred from the inside.", `thopter_${r}${c}`, { density: true });

/** A dew collector: a cone of foil over a jar. It fills by morning, a mouthful at a time */
export const DEW = "/obj/structure/reagent_dispensers/saffra_dew";
defineType(DEW, "/obj/structure/reagent_dispensers", { name: "dew collector", desc: "A cone of foil over a jar, set where the night wind comes off the rock. It is how anybody lives out here: a mouthful by morning, if nothing knocks it over.", icon: ICON, iconState: "dew", anchored: true, density: false, tankVolume: 60 });

/** /obj/structure/saffra/thumper: a spring-driven post that beats on the ground. Harvester crews set one going a
 *  mile off to call the worm away from the rig. Set going by hand, it is as good as digging: every beat is heard */
export const THUMPER = thing("thumper", "thumper", "A spring post with a weight on it, for beating on the sand. Crews wound one up a mile from the rig so that whatever came, came there instead. The winding key is still in it.", "thumper", { density: true });
const BEATS = 14;
const BEAT = 20;
const REST = 1800;
class Thumper extends Structure {
  override type = THUMPER;
  private beats = 0;
  private rested = 0;
  override attackHand(user: Mob): boolean {
    if (this.beats > 0) {
      user.toChat("<span class='warning'>It is already going, and there is no stopping it until the spring runs down.</span>");
      return true;
    }
    if (world.time < this.rested) {
      user.toChat("<span class='notice'>The spring is run down, and the key won't turn against the sand in the ratchet yet. Give it a few minutes.</span>");
      return true;
    }
    user.visibleMessage(`<span class='warning'>${e(user.name)} winds ${e(this.name)} and lets it go.</span>`, "<span class='warning'>You wind the thumper and let it go. It begins to beat, and the ground carries it a long way.</span>");
    this.beats = BEATS;
    this.iconState = "thumper_on";
    this.changed();
    this.beat(user);
    return true;
  }
  private beat(user: Mob) {
    if (this.destroyed) return;
    const T = this.getTurf();
    if (!T || this.beats <= 0) {
      this.beats = 0;
      this.rested = world.time + REST;
      this.iconState = "thumper";
      this.changed();
      return;
    }
    this.beats--;
    this.playSound("sound/effects/bang.ogg", 40, true, 10);
    spiceDug(T, user);
    this.addTimer(() => this.beat(user), BEAT);
  }
}
registerType(THUMPER, Thumper);
