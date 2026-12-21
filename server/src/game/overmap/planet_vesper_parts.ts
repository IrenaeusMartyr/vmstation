// What Vesper IX is made of beyond the dust every planet file shares (a departure, docs/2026-12-20-space.md): its
// other grounds, every one of them holding the planet's own air so that no oxygen comes in with a floor tile; the
// floors of Nanotrasen's works and of the plasmamen's Halls; and the things that stand on them, drawn for this world
// by tools/scripts/art/make_space_vesper_icons.py: pipelines, wellheads, pylons, floodlights, storage tanks, the
// crystal in its other shapes, and the lamps, columns and paving of the Halls.
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { A, F, TOXIC_AIR } from "./planet_parts";
import type { PlanetGrid } from "./planet_builder";

export const VESPER = "icons/vm/space/vesper";
const air = { initialGasMix: TOXIC_AIR, planetaryAtmos: true };

// ---- ground ----
/** A ground of this world: dug up, it leaves the dust */
export const V = (id: string) => `/turf/open/floor/planetary/vesper_${id}`;
function ground(id: string, parent: string, vars: Record<string, unknown>) {
  defineType(V(id), parent, { ...air, baseturfs: { $type: F("ash") }, ...vars });
}
/** The sprite a ground is drawn with: white dust takes any tint, where the game's sand only goes brown */
const FROST = { icon: "icons/turf/snow.dmi", iconState: "snow", iconPlating: "snow", environmentType: "snow", floorVariance: 35 };
ground("pale", "/turf/open/floor/plating/asteroid", { name: "crystal-frosted dust", desc: "Dust with a rime of fine plasma crystal on it. It squeaks underfoot.", ...FROST, color: "#b9a0dc" });
ground("dark", "/turf/open/floor/plating/asteroid", { name: "old dust", desc: "Dust that has lain a long time and packed hard. It is nearly the colour of a bruise.", color: "#9a79c4" });
ground("slag", "/turf/open/floor/plating/asteroid/basalt", { name: "glassed ground", desc: "Rock that has been melted and set again, more than once.", color: "#e6d6ff" });
ground("shore", "/turf/open/floor/plating/ashplanet/wateryrock", { name: "plasma-wet rock", desc: "Rock that liquid plasma has been lapping at. It is slick, and it stains whatever stands on it violet.", color: "#e59cff" });
ground("scree", "/turf/open/floor/plating/ashplanet/rocky", { name: "scree", desc: "Broken rock fallen from the cliffs above.", color: "#b9a3d6" });
ground("spoil", "/turf/open/floor/plating/asteroid", { name: "mine spoil", desc: "What the diggers threw aside: crushed rock, dust, and a glitter of crystal too small to be worth picking out.", ...FROST, color: "#7f7592" });
ground("track", "/turf/open/floor/plating/asteroid", { name: "haul road", desc: "Dust pressed flat and hard by loaded haulers, a long time ago.", ...FROST, color: "#a08a94", floorVariance: 0 });
ground("bench", "/turf/open/floor/plating/asteroid", { name: "mine bench", desc: "A step cut into the side of the pit, wide enough for a hauler.", ...FROST, color: "#5f5673" });
ground("floor", "/turf/open/floor/plating/asteroid/basalt", { name: "cut rock", desc: "The floor of a working, cut level with machines and swept by nobody.", color: "#cfc4e0" });

// ---- floors people laid ----
/** A floor of the works or the Halls: any of the game's floors, with this world's air on it */
const made = new Map<string, string>();
export function laid(parent: string, vars: Record<string, unknown> = {}): string {
  const key = `${parent}|${JSON.stringify(vars)}`;
  let t = made.get(key);
  if (!t) {
    t = `/turf/open/floor/planetary/vesper_laid${made.size}`;
    defineType(t, parent, { ...air, baseturfs: { $type: F("toxic_plating") }, ...vars });
    made.set(key, t);
  }
  return t;
}
export const CONCRETE = laid("/turf/open/floor/plasteel/dark", { name: "pad slab", desc: "A slab of poured stone, pitted by years of what falls out of this sky." });
export const TILE = laid("/turf/open/floor/plasteel");
export const DARK = laid("/turf/open/floor/plasteel/dark");
export const WHITE = laid("/turf/open/floor/plasteel/white");
export const FREEZER = laid("/turf/open/floor/plasteel/freezer");
export const CAFE = laid("/turf/open/floor/plasteel/cafeteria");
export const GRIMY = laid("/turf/open/floor/plasteel/grimy");
export const REINFORCED = laid("/turf/open/floor/engine");
export const VAULT = laid("/turf/open/floor/vault");
export const POD = laid("/turf/open/floor/pod/dark");
export const WOOD = laid("/turf/open/floor/wood");
export const CARPET = laid("/turf/open/floor/carpet");
export const CIRCUIT = laid("/turf/open/floor/circuit/red/off");
export const MECHBAY = laid("/turf/open/floor/mech_bay_recharge_floor");
export const PLATING = F("toxic_plating");
/** Plating with the damage of years on it */
export const BROKEN = (n: 1 | 2 | 3) => ({ turf: PLATING, turfVars: { iconState: `platingdmg${n}` } });
export const LIQUID = "/turf/open/lava/plasma/planetary";

// ---- the Halls ----
export const HALL_WALL = "/turf/closed/wall/mineral/plasma/vesper";
defineType(HALL_WALL, "/turf/closed/wall/mineral/plasma", { name: "wall of the Halls", desc: "Plasma glass a metre thick, dressed and fitted without a seam. It is warm, and very faintly lit from inside.", baseturfs: { $type: F("ash") }, ...air });
export const HALL_FLAG = laid("/turf/open/floor/plasteel/rockvault/alien", { name: "flagstone of the Halls", desc: "Dark glass paving, worn into a shallow track down the middle by feet that had no flesh on them.", baseturfs: { $type: F("ash") } });
export const HALL_STAR = laid("/turf/open/floor/mineral/plasma", { name: "star paving", desc: "Each tile has a star of paler crystal let into it. No two are quite alike.", baseturfs: { $type: F("ash") } });
export const HALL_VEIN = laid("/turf/open/floor/circuit", { name: "lit channel", desc: "Channels cut in the floor, with light running slowly along them toward the Heart.", color: "#c58bff", baseturfs: { $type: F("ash") } });
export const HALL_GLASS = laid("/turf/open/floor/mineral/diamond", { name: "glass floor", desc: "Clear crystal over something that glows a long way down.", color: "#d9a8ff", baseturfs: { $type: F("ash") } });

// ---- what stands here ----
/** A thing of this world that is only there to be seen: `top` is the half of it drawn on the tile above */
const PROP = "/obj/structure/vesper";
defineType(PROP, "/obj/structure", { name: "relic", icon: VESPER, iconState: "pylon", anchored: true, density: false, resistanceFlags: 64, top: null });
export class VesperProp extends Structure {
  override type = PROP;
  top: string | null = null;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.top ? [{ icon: VESPER, state: this.top, py: 32, over: 4.6 }] : [];
  }
}
registerType(PROP, VesperProp);
function prop(id: string, name: string, desc: string, vars: Record<string, unknown> = {}) {
  defineType(`${PROP}/${id}`, PROP, { name, desc, iconState: id, ...vars });
  return `${PROP}/${id}`;
}
/** The trunk pipeline, a piece for every way it can run: named by the sides it opens on */
export const PIPELINE = (sides: string) => `${PROP}/pipeline/${sides}`;
defineType(`${PROP}/pipeline`, PROP, { name: "pipeline", desc: "A trunk line as thick as a man's body, carrying raw plasma from the wells to the works. Nothing has moved in it for years. It is stained violet at every flange.", iconState: "pipe_ew", layer: 2.6 });
for (const s of ["ns", "ew", "ne", "nw", "se", "sw", "nse", "nsw", "new", "sew", "nsew", "n", "s", "e", "w"]) defineType(PIPELINE(s), `${PROP}/pipeline`, { iconState: `pipe_${s}` });
export const WELLHEAD = prop("wellhead", "wellhead", "A pump over a bore that goes down to where the plasma is liquid. The beam still nods, slowly, on whatever power is left in it.", { density: true, top: "wellhead_top", lightRange: 1, lightColor: "#b05cff" });
export const WELLHEAD_DEAD = prop("wellhead_dead", "seized wellhead", "The beam has stopped halfway down. Crystal has grown up the bore and round the pump.", { density: true, top: "wellhead_dead_top" });
export const PYLON = prop("pylon", "pylon", "A lattice mast that carried power out to the wells. Its lamp still blinks, to warn off ships that no longer come.", { density: true, top: "pylon_top" });
export const FLOODLIGHT = prop("floodlight", "floodlight mast", "A work light on a mast. The lamp is still burning: nobody was left to turn it off.", { density: true, top: "floodlight_top", lightRange: 6, lightPower: 0.9, lightColor: "#fff2d0" });
export const FLOODLIGHT_DEAD = prop("floodlight_dead", "dead floodlight", "A work light on a mast. The glass is etched white and the lamp behind it is dark.", { density: true, top: "floodlight_dead_top" });
export const DERRICK = prop("derrick", "drill derrick", "A drilling mast, guyed against a wind that never quite stops. The string is still down the hole.", { density: true, top: "derrick_top" });
export const WINDSOCK = prop("windsock", "wind sock", "A sleeve of orange cloth on a pole beside the pad, eaten to lace by the squalls, still pointing the way the wind goes.", { density: true, top: "windsock_top" });
/** A storage tank is four tiles: these are its quarters */
export const TANK = (q: "sw" | "se" | "nw" | "ne", kind = "tank") => `${PROP}/${kind}/${q}`;
for (const [kind, name, desc] of [
  ["tank", "plasma storage tank", "A tank the size of a room, full of refined plasma and sweating violet at the seams. PLASMA DIVISION is stencilled round it."],
  ["tank_burst", "burst storage tank", "A tank split down one side. What was in it ran out across the bund and set there, and crystal has grown from the spill."],
] as const) {
  defineType(`${PROP}/${kind}`, PROP, { name, desc, density: true, layer: 3.1 });
  for (const q of ["sw", "se", "nw", "ne"]) defineType(`${PROP}/${kind}/${q}`, `${PROP}/${kind}`, { iconState: `${kind}_${q}` });
}
export const VALVE = prop("valve", "valve wheel", "A hand wheel on a stub of pipe, painted red once. It will not turn.", { density: true });
export const OUTFALL = prop("outfall", "outfall", "The end of a waste pipe. Whatever the refinery didn't want came out here, and went downhill.");
export const SPOIL_HEAP = prop("spoil_heap", "spoil heap", "A heap of crushed rock tipped off the back of a hauler.", { density: true });
export const CORE_RACK = prop("cores", "rack of drill cores", "Cores of rock in a rack, each tagged with a depth. The deepest ones are not rock.");
export const CABLE_DRUM = prop("cable_drum", "cable drum", "A wooden drum of heavy cable, half paid out.", { density: true });
export const BARREL = prop("barrel", "drum of drilling mud", "A steel drum. The stencil has been eaten off it.", { density: true });
export const BARRELS = prop("barrels", "stacked drums", "Steel drums, stacked three high and rusted together.", { density: true });
export const SHARDS = prop("shards", "crystal sprouts", "Spars of plasma no higher than your boot, coming up through the dust. Give them a century.");
export const SHARDS_PALE = prop("shards_pale", "crystal rime", "A crust of tiny crystals, like frost that will never melt.");
export const HALL_LAMP = prop("hall_lamp", "crystal lamp", "A spar of plasma in a bronze cage on a stand. It gives a steady violet light, and has for longer than there have been ships.", { density: true, lightRange: 4, lightPower: 0.8, lightColor: "#c58bff" });
export const HALL_COLUMN = prop("hall_column", "column of the Halls", "A column of grown crystal, banded with bronze. Something moves in it when you look away, slowly, like a bubble in honey.", { density: true, top: "hall_column_top", lightRange: 2, lightPower: 0.5, lightColor: "#c58bff" });
export const HALL_STELE = prop("hall_stele", "stele", "A slab of dark glass cut all over with short strokes. The same four circles round a fifth head every column of it.", { density: true, top: "hall_stele_top" });
export const HALL_BRAZIER = prop("hall_basin", "basin of liquid plasma", "A bronze basin of liquid plasma, perfectly still. The keepers dip their hands in it before they go to the Heart.", { density: true, lightRange: 2, lightPower: 0.6, lightColor: "#ff7ae6" });
export const HALL_BENCH = prop("hall_bench", "glass bench", "A bench of plasma glass, worn hollow.");
export const HALL_URN = prop("hall_urn", "bone urn", "A tall urn of dark glass with a lid. It is full of small violet bones, laid in with great care.", { density: true });
export const HALL_RELIEF = prop("hall_relief", "wall relief", "A panel carved in low relief: thin figures in a line, each with a hand on the shoulder of the one in front, walking toward a light.");

// ---- crystal in its other shapes ----
export const CRYSTAL = "/obj/structure/plasma_crystal";
export const CRYSTAL_TALL = `${CRYSTAL}/tall`;
defineType(CRYSTAL_TALL, CRYSTAL, { name: "great plasma crystal", desc: "A spar of plasma three times the height of a man. It hums a note you feel in your teeth. A pickaxe would still break it up, given time.", icon: VESPER, iconState: "crystal_tall", lightRange: 3, maxIntegrity: 300 });
export const CRYSTAL_CLUSTER = `${CRYSTAL}/cluster`;
defineType(CRYSTAL_CLUSTER, CRYSTAL, { name: "plasma crystal cluster", desc: "A knot of spars grown out of one root, pointing every way at once.", icon: VESPER, iconState: "crystal_cluster" });

// ---- what the places of this world share ----
export const GROUP = "vesper_plasmamen";
export const AREA = A("toxic");
export const RUIN = `${AREA}/ruin`;
export const HALLS = `${AREA}/building`;
export const CAVE = `${AREA}/cave`;
export const MINER = "/mob/living/simple_animal/hostile/skeleton/plasmaminer";
export const DRILLER = `${MINER}/jackhammer`;
export const CANISTER = "/obj/machinery/portable_atmospherics/canister/toxins";
export const EMPTY_CANISTER = "/obj/machinery/portable_atmospherics/canister";
export const PUMP = "/obj/machinery/portable_atmospherics/pump";
export const WALL = "/turf/closed/wall";
export const RWALL = "/turf/closed/wall/r_wall";
export const DIRT = "/obj/effect/decal/cleanable/dirt";
export const OIL = "/obj/effect/decal/cleanable/oil";
export const OLD_BLOOD = "/obj/effect/decal/cleanable/blood/old";
export const BONES = "/obj/effect/decal/remains/plasma";
export const DEAD = "/obj/effect/decal/remains/human";
export const KEEPER_STATUE = { type: "/obj/structure/statue/plasma/scientist", vars: { name: "keeper in crystal", desc: "A figure of solid plasma, standing watch. Looked at closely, it is not carved. It grew." } };

export type Pt = [number, number];
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export const within = (r: Rect, x: number, y: number, pad = 0) => x >= r.x0 - pad && x <= r.x1 + pad && y >= r.y0 - pad && y <= r.y1 + pad;
/** Which way one place is from another, in a word */
export function compass(from: Pt, to: Pt): string {
  const a = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
  return ["east", "northeast", "north", "northwest", "west", "southwest", "south", "southeast"][((Math.round(a / 45) % 8) + 8) % 8];
}

/** A net of trunk pipeline: runs are added tile by tile, and each tile becomes the piece that joins its neighbours */
export class Pipeline {
  private links = new Map<string, number>();
  private join(x: number, y: number, bit: number) {
    const k = `${x},${y}`;
    this.links.set(k, (this.links.get(k) ?? 0) | bit);
  }
  /** A run through these corners, each leg straight along or straight up */
  run(...pts: Pt[]): this {
    for (let i = 0; i + 1 < pts.length; i++) {
      let [x, y] = pts[i];
      const [bx, by] = pts[i + 1];
      while (x !== bx || y !== by) {
        const dx = Math.sign(bx - x);
        const dy = dx ? 0 : Math.sign(by - y);
        this.join(x, y, dx > 0 ? 4 : dx < 0 ? 8 : dy > 0 ? 1 : 2);
        x += dx;
        y += dy;
        this.join(x, y, dx > 0 ? 8 : dx < 0 ? 4 : dy > 0 ? 2 : 1);
      }
    }
    return this;
  }
  /** Lays it: `ok` says where a piece may go, and is given the chance to clear the tile first */
  place(g: PlanetGrid, ok: (x: number, y: number) => boolean) {
    for (const [k, bits] of this.links) {
      const [x, y] = k.split(",").map(Number);
      if (!ok(x, y)) continue;
      const sides = (bits & 1 ? "n" : "") + (bits & 2 ? "s" : "") + (bits & 4 ? "e" : "") + (bits & 8 ? "w" : "");
      g.add(x, y, PIPELINE(sides));
    }
  }
}
