// What the four planets are made of and built with (a departure, docs/2026-12-20-space.md): their ground, rock, air
// and areas, the size of the landing pad every one of them has, and the few tools their own files share: the rock
// round the edge, scattering, a cave, and a place for something inside a stretch of the map. Each planet draws the
// rest for itself, in planet_<name>.ts and the files beside it.
import type { MapAtom } from "../../engine/world";
import { defineType } from "../../engine/typetree";
import { PlanetGrid, fbm } from "./planet_builder";
import { rand } from "../util";

/** How big a planet's level is */
export const PLANET_SIZE = 140;
/** The landing pad: a dock any ship fits, whichever side its airlock is on, its port in the middle, facing north */
export const PAD = { width: 48, height: 36, dwidth: 24, dheight: 18 };
/** Where every planet's pad is: its bottom edge, and its middle */
export const PAD_Y = 12;
export const PAD_X = Math.round(PLANET_SIZE / 2);

// ---- air ----
export const TERRAN_AIR = "o2=22;n2=82;TEMP=293.15";
export const TUNDRA_AIR = "o2=22;n2=82;TEMP=245";
export const TOXIC_AIR = "n2=35;plasma=65;TEMP=290";
export const DESERT_AIR = "o2=21;n2=79;TEMP=318";

// ---- ground ----
export const F = (id: string) => `/turf/open/floor/planetary/${id}`;
/** A floor of a planet: it keeps the planet's air, and digging it up leaves itself */
export function planetFloor(id: string, parent: string, air: string, vars: Record<string, unknown> = {}) {
  defineType(F(id), parent, { initialGasMix: air, planetaryAtmos: true, baseturfs: { $type: F(id) }, ...vars });
}
planetFloor("grass", "/turf/open/floor/grass", TERRAN_AIR, { name: "grass", desc: "Real grass, for once.", baseturfs: { $type: F("dirt") } });
planetFloor("dirt", "/turf/open/floor/plating/dirt", TERRAN_AIR);
planetFloor("terran_pad", "/turf/open/floor/plating", TERRAN_AIR, { name: "landing pad" });
planetFloor("terran_wood", "/turf/open/floor/wood", TERRAN_AIR, { name: "planking", baseturfs: { $type: F("dirt") } });
planetFloor("terran_stone", "/turf/open/floor/plating/asteroid", TERRAN_AIR, { name: "worn flagstone", desc: "Stone laid by hands that weren't human, a very long time ago.", color: "#9c9c8c", baseturfs: { $type: F("dirt") } });
defineType("/turf/open/water/planetary", "/turf/open/water", { initialGasMix: TERRAN_AIR, planetaryAtmos: true, baseturfs: { $type: F("dirt") }, desc: "Clear, cold stream water." });
planetFloor("snow", "/turf/open/floor/plating/asteroid/snow", TUNDRA_AIR, { slowdown: 1 });
planetFloor("ice", "/turf/open/floor/plating/ice", TUNDRA_AIR, { temperature: 245, baseturfs: { $type: F("snow") } });
planetFloor("tundra_pad", "/turf/open/floor/plating", TUNDRA_AIR, { name: "landing field" });
planetFloor("tundra_wood", "/turf/open/floor/wood", TUNDRA_AIR, { baseturfs: { $type: F("snow") } });
planetFloor("tundra_stone", "/turf/open/floor/plating/asteroid", TUNDRA_AIR, { name: "rimed flagstone", desc: "Old stone under a skin of frost.", color: "#b8c8d8", baseturfs: { $type: F("snow") } });
defineType("/turf/open/water/planetary/hotspring", "/turf/open/water/planetary", { name: "hot spring", desc: "Water from deep under the ice, hot enough to steam. It is the only warm place for a hundred miles.", initialGasMix: "o2=22;n2=82;TEMP=310", baseturfs: { $type: F("snow") } });
planetFloor("ash", "/turf/open/floor/plating/asteroid", TOXIC_AIR, { name: "plasma-soaked dust", desc: "Fine dust, stained violet by the plasma in the air.", color: "#c8a6e6" });
planetFloor("toxic_plating", "/turf/open/floor/plating", TOXIC_AIR);
planetFloor("toxic_bronze", "/turf/open/floor/bronze", TOXIC_AIR, { baseturfs: { $type: F("ash") } });
defineType("/turf/open/lava/plasma/planetary", "/turf/open/lava/plasma", { initialGasMix: TOXIC_AIR, planetaryAtmos: true, baseturfs: { $type: "/turf/open/lava/plasma/planetary" } });
planetFloor("sand", "/turf/open/floor/plating/beach/sand", DESERT_AIR, { name: "desert sand", desc: "Hot, fine sand, as far as the eye can see." });
planetFloor("desert_plating", "/turf/open/floor/plating", DESERT_AIR);
planetFloor("desert_stone", "/turf/open/floor/plating/asteroid", DESERT_AIR, { name: "sandstone flags", desc: "Sandstone, cut square and worn round.", color: "#e3c58f", baseturfs: { $type: F("sand") } });
defineType("/turf/open/water/planetary/oasis", "/turf/open/water/planetary", { name: "oasis water", desc: "Warm, still and green at the edges. In this desert it is worth more than the spice.", initialGasMix: DESERT_AIR, baseturfs: { $type: F("sand") } });

// ---- rock ----
/** The rock of each planet: plain, and with ores, mined out to the planet's floor */
const ORES: [string, number][] = [["iron", 40], ["plasma", 20], ["silver", 12], ["titanium", 11], ["gold", 10], ["uranium", 5], ["diamond", 1], ["bscrystal", 1]];
export const ROCK = (id: string) => `/turf/closed/mineral/random/planet/${id}`;
export const PLAIN_ROCK = (id: string) => `/turf/closed/mineral/planet/${id}`;
/** Rock that's all one ore */
export const ORE_ROCK = (ore: string, id: string) => `/turf/closed/mineral/${ore}/planet/${id}`;
export function planetRock(id: string, floor: string, air: string, parent = "/turf/closed/mineral", oreWeights: Record<string, number> = {}) {
  const common = { turfType: { $type: floor }, baseturfs: { $type: floor }, initialGasMix: air };
  defineType(PLAIN_ROCK(id), parent, common);
  const chances: Record<string, number> = {};
  for (const [ore, w] of ORES) {
    defineType(ORE_ROCK(ore, id), `/turf/closed/mineral/${ore}`, common);
    chances[ORE_ROCK(ore, id)] = oreWeights[ore] ?? w;
  }
  defineType(ROCK(id), "/turf/closed/mineral/random", { ...common, mineralChance: 12, mineralSpawnChanceList: chances });
}
planetRock("terran", F("dirt"), TERRAN_AIR);
planetRock("tundra", F("snow"), TUNDRA_AIR, "/turf/closed/mineral/snowmountain");
planetRock("toxic", F("ash"), TOXIC_AIR, "/turf/closed/mineral", { plasma: 80 });
planetRock("desert", F("sand"), DESERT_AIR, "/turf/closed/mineral", { gold: 25, uranium: 10 });

// ---- areas ----
/** Outside in daylight; inside a settlement, which needs no power; a ruin, which has none; and a cave */
export const A = (id: string) => `/area/planet/${id}`;
defineType("/area/planet", "/area", {
  name: "Planet",
  iconState: "explored",
  hasGravity: 1,
  outdoors: true,
  requiresPower: true,
  alwaysUnpowered: true,
  poweralm: false,
  powerEnviron: false,
  powerEquip: false,
  powerLight: false,
  dynamicLighting: 0,
  ambientsounds: [],
  flags1: 0,
});
export const RUIN_SOUNDS = ["sound/ambience/ambiruin.ogg", "sound/ambience/ambiruin2.ogg", "sound/ambience/ambiruin3.ogg", "sound/ambience/ambiruin4.ogg", "sound/ambience/ambimystery.ogg", "sound/ambience/ambidanger.ogg"];
export const CAVE_SOUNDS = ["sound/ambience/ambicave.ogg", "sound/ambience/ambimine.ogg", "sound/ambience/ambidanger2.ogg"];
export function planetAreas(id: string, name: string, outside: string[], settlement: string[]) {
  defineType(A(id), "/area/planet", { name, ambientsounds: outside });
  defineType(`${A(id)}/building`, A(id), { name: `${name} Settlement`, outdoors: false, requiresPower: false, alwaysUnpowered: false, powerEnviron: true, powerEquip: true, powerLight: true, ambientsounds: settlement });
  defineType(`${A(id)}/ruin`, A(id), { name: `${name} Ruins`, outdoors: false, ambientsounds: RUIN_SOUNDS });
  defineType(`${A(id)}/cave`, A(id), { name: `${name} Caves`, outdoors: false, ambientsounds: CAVE_SOUNDS });
}
// What each world sounds like: birdsong and running water; wind over snow; a toxic hum; wind over sand
planetAreas("terran", "Verdance", ["sound/ambience/ambinice.ogg", "sound/ambience/shore.ogg", "sound/ambience/seag1.ogg", "sound/ambience/seag2.ogg", "sound/ambience/seag3.ogg"], ["sound/ambience/ambinice.ogg", "sound/effects/comfyfire.ogg"]);
planetAreas("tundra", "Isenmark", ["sound/effects/space_wind.ogg", "sound/ambience/ambicave.ogg", "sound/ambience/ambiodd.ogg"], ["sound/effects/comfyfire.ogg"]);
planetAreas("toxic", "Vesper IX", ["sound/ambience/ambivapor1.ogg", "sound/ambience/ambiodd.ogg", "sound/ambience/ambimystery.ogg", "sound/ambience/ambiatmos.ogg"], ["sound/ambience/ambiholy.ogg", "sound/ambience/ambiholy2.ogg", "sound/ambience/ambimystery.ogg"]);
planetAreas("desert", "Saffra", ["sound/effects/space_wind.ogg", "sound/ambience/ambimystery.ogg", "sound/ambience/ambiodd.ogg"], []);

// ---- what goes on a tile ----
export type Obj = string | MapAtom;
export const o = (type: string, vars: Record<string, unknown>): MapAtom => ({ type, vars });
export const paper = (name: string, info: string): MapAtom => o("/obj/item/paper", { name, info });
export const named = (type: string, name: string, desc?: string): MapAtom => o(type, desc ? { name, desc } : { name });
/** A sleeper of a ghost role group, kept or cleared by the budget (spawner_budget.ts) */
export const spawner = (type: string, group: string): MapAtom => o(type, { budgetGroup: group });

// ---- laying out the land ----
/** Indestructible rock all round the edge, and mountains of the planet's rock inside it where the noise is high */
export function edges(g: PlanetGrid, seed: number, wall: string, rock: string, band = 14) {
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      const d = Math.min(x - 1, y - 1, g.w - x, g.h - y);
      if (d < 3) g.setTurf(x, y, wall);
      else if (d < band && fbm(x, y, 9, seed + 50) > 0.38 + (d / band) * 0.3) g.setTurf(x, y, rock);
    }
  }
}

/** Things scattered on free ground: each tile has the chance the function gives it */
export function scatter(g: PlanetGrid, ground: (t: string) => boolean, chance: (x: number, y: number) => number, what: () => Obj) {
  for (let y = 4; y <= g.h - 3; y++) {
    for (let x = 4; x <= g.w - 3; x++) {
      if (!g.free(x, y, ground) || Math.random() >= chance(x, y)) continue;
      const w = what();
      typeof w === "string" ? g.add(x, y, w) : g.add(x, y, w.type, w.vars);
    }
  }
}

/** A pocket dug out of rock, ragged at the edges, with the rock left standing round it */
export function cave(g: PlanetGrid, cx: number, cy: number, rx: number, ry: number, floor: string, rock: string, area: string, seed: number) {
  for (let y = cy - ry - 3; y <= cy + ry + 3; y++) {
    for (let x = cx - rx - 3; x <= cx + rx + 3; x++) {
      if (!g.inside(x, y) || x < 4 || y < 4 || x > g.w - 3 || y > g.h - 3) continue;
      const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + (fbm(x, y, 5, seed) - 0.5) * 0.5;
      g.clearObjs(x, y);
      if (d < 1) {
        g.setTurf(x, y, floor);
        g.setArea(x, y, area);
      } else if (d < 2.4) g.setTurf(x, y, rock);
    }
  }
}

// ---- where the points of interest go ----
export interface Zone {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** The bottom left corner for something this big, somewhere in the zone */
export function spotIn(z: Zone, w: number, h: number): [number, number] {
  return [rand(z.x0, Math.max(z.x0, z.x1 - w)), rand(z.y0, Math.max(z.y0, z.y1 - h))];
}
export const middle = (z: Zone): [number, number] => [Math.round((z.x0 + z.x1) / 2), Math.round((z.y0 + z.y1) / 2)];

/** A planet, as planets.ts lists it */
export interface PlanetDef {
  id: string;
  name: string;
  desc: string;
  /** How it's drawn on the overmap */
  color: string;
  symbol: string;
  atmos: string;
  /** The ground it's made of, and its outdoor area */
  ground: string;
  area: string;
  build: (g: PlanetGrid, seed: number) => void;
  /** What the exploration console's survey says of it, beyond the air */
  survey: string[];
  /** The weather that comes to it (planet_life.ts) */
  weather: string;
}
