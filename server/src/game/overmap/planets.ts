// The four planets of the overmap (a departure, docs/2026-12-20-space.md), each made fresh at boot on a level of its
// own, no two rounds laid out alike. Verdance (planet_verdance.ts) is a temperate world of woods and a river with a
// working Nanotrasen farming village. Isenmark (planet_isenmark.ts) is a wooded tundra where free settlers live in
// igloos and speak only Sol Common. Vesper IX (planet_vesper.ts) lies under a sky of plasma, with Nanotrasen's
// abandoned works and the plasmamen's Halls: it is where ships find fuel. Saffra (planet_saffra.ts) is a desert
// where the orange spice blooms, and where something under the sand listens for digging. Each is drawn in its own
// file and the ones named after it (planet_verdance_village.ts and the like). What they share is in
// planet_parts.ts, and their weather and wildlife in planet_life.ts. Each has a landing pad any ship may take, rock
// with ore in it, and a piece of the same old story. Who lives on them is up to the ghost role budget
// (spawner_budget.ts): every spawner here belongs to a group the budget keeps or clears.
import { world } from "../../engine/world";
import type { Level } from "../../engine/world";
import { info } from "../../log";
import { PlanetGrid } from "./planet_builder";
import { A, F, PLANET_SIZE, PAD, TERRAN_AIR, TUNDRA_AIR, TOXIC_AIR, DESERT_AIR, type PlanetDef } from "./planet_parts";
import { setSky } from "./planet_life";
import { buildVerdance } from "./planet_verdance";
import { buildIsenmark } from "./planet_isenmark";
import { buildVesper } from "./planet_vesper";
import { buildSaffra } from "./planet_saffra";
import { rand } from "../util";

export { PLANET_SIZE, PAD, type PlanetDef };
/** The level trait of a planet: never crosslinked with space */
export const PLANET_TRAIT = "planet";

export const PLANETS: PlanetDef[] = [
  {
    id: "verdance", name: "Verdance", desc: "A temperate world of woods and running water, with a Nanotrasen farming colony.", color: "#5ed36a", symbol: "&#9679;", atmos: TERRAN_AIR, ground: F("grass"), area: A("terran"), build: buildVerdance, weather: "/datum/weather/rain",
    survey: ["Breathable atmosphere, standard pressure and temperature. Frequent light rain.", "Extensive forest cover, a freshwater stream, and ore in the hills.", "Settlement: Tillerman's Rest, a Nanotrasen agricultural colony, four registered colonists.", "Anomaly: worked stone in the woods, older than the colony."],
  },
  {
    id: "isenmark", name: "Isenmark", desc: "A frozen, wooded world. An independent settlement keeps to itself.", color: "#bfe9ff", symbol: "&#9679;", atmos: TUNDRA_AIR, ground: F("snow"), area: A("tundra"), build: buildIsenmark, weather: "/datum/weather/snow_storm/isenmark",
    survey: ["Breathable atmosphere, well below freezing: cold weather gear advised. Blizzards.", "Pine forest and frozen lakes. Every species on record is of Earth stock.", "Settlement: Holdfast, unregistered, independent. The inhabitants are not known to speak Galactic Common.", "Structures: one grounded dropship, one abandoned survey post, and a mound of ice of unknown make."],
  },
  {
    id: "vesper", name: "Vesper IX", desc: "A world under a sky of plasma. Nanotrasen mined it once.", color: "#c069ff", symbol: "&#9679;", atmos: TOXIC_AIR, ground: F("ash"), area: A("toxic"), build: buildVesper, weather: "/datum/weather/acid_rain/vesper",
    survey: ["Toxic atmosphere: plasma, no oxygen. Internals required; plasmamen excepted. Caustic squalls.", "Plasma in the air, in the rock and standing in crystal on the surface: fuel for the taking.", "Structures: Extraction Site 9, abandoned, with canister stock; and older halls of unknown make, still lit.", "Life signs at Site 9. They do not answer hails."],
  },
  {
    id: "saffra", name: "Saffra", desc: "A hot desert world. The sand is streaked with orange.", color: "#ffb347", symbol: "&#9679;", atmos: DESERT_AIR, ground: F("sand"), area: A("desert"), build: buildSaffra, weather: "/datum/weather/sandstorm",
    survey: ["Breathable atmosphere, hot. Sandstorms: cover the face.", "Dune fields. Spectral lines of an unknown organic compound, concentrated in orange deposits that renew after storms.", "Structures: one wrecked harvester, still under power.", "Seismic: something very large is moving under the sand."],
  },
];

/** The planets' levels, by planet */
export const planetLevels = new Map<string, Level>();

/** Every planet made and loaded, each on its own level */
export function loadPlanets(): Map<string, Level> {
  const out = planetLevels;
  for (const P of PLANETS) {
    const started = Date.now();
    const g = new PlanetGrid(PLANET_SIZE, PLANET_SIZE, P.ground, P.area);
    P.build(g, rand(1, 1_000_000));
    const [lvl] = world.loadMap(g.toMap(P.name), PLANET_TRAIT);
    out.set(P.id, lvl);
    setSky(lvl.z, P.weather);
    info(`planet ${P.name}: z${lvl.z} in ${Date.now() - started}ms`);
  }
  return out;
}

/** The air of a planet, as the survey reads it */
export function describeAtmos(gas: string): string {
  const parts = Object.fromEntries(gas.split(";").map((kv) => kv.split("=")));
  const t = Number(parts.TEMP ?? 293.15);
  const gases = Object.entries(parts).filter(([k]) => k !== "TEMP");
  const total = gases.reduce((n, [, v]) => n + Number(v), 0) || 1;
  const names: Record<string, string> = { o2: "oxygen", n2: "nitrogen", co2: "carbon dioxide", plasma: "plasma", n2o: "nitrous oxide" };
  const mix = gases.map(([k, v]) => `${Math.round((Number(v) / total) * 100)}% ${names[k] ?? k}`).join(", ");
  if (total < 0.01) return `none; ${Math.round(t - 273.15)}&deg;C`;
  if (total < 5) return `next to none, and that ${mix}; ${Math.round(t - 273.15)}&deg;C`;
  return `${mix}; ${Math.round(t - 273.15)}&deg;C`;
}

