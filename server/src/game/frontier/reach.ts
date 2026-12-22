// The Lantern Reach (a departure, docs/2026-12-21-frontier.md): laying out the system at the start of a round. The
// Lantern burns in the middle, with Candlewick on the first ring out from it; each world has a ring of its own, and
// where on it is different every round. Between the rings are a belt of rock, banks of nebula and the storms that
// wander through them (hazards.ts). The factions' flagships arrive at the four corners, as far from the middle as
// each other, and their cutters wait for them in Candlewick's berths.
import { world } from "../../engine/world";
import { info, warn } from "../../log";
import { LevelTrait } from "../levels";
import { SSshuttle } from "../shuttle/emergency";
import { describeAtmos, PLANETS, planetLevels, type PlanetDef } from "../overmap/planets";
import { OVERMAP_SIZE, addSector, makeShip, publicDocks, sectors, type OvermapShip } from "../overmap/overmap";
import { SHIP_TEMPLATES } from "../overmap/ships";
import { ShuttleMode, docks } from "../shuttle/shuttle";
import { shuffle } from "../util";
import { FACTIONS, FACTION_IDS, SHIP_SPECS, type FactionId, type ShipSpec } from "./factions";
import { chart } from "./charts";
import { hazardAt, layHazards } from "./hazards";
import { claimsLine, worldHooks } from "./markers";
import { launchWorld, stow } from "./carrier";
import { fitShip, homeOf, stateOf } from "./systems";
import { MOORING, OLD_STATION, OLD_STATION_NAME } from "./oldstation";
import { SSmapping } from "../map_config";
import "./ships/index";

export const CENTRE = Math.floor(OVERMAP_SIZE / 2);
/** How far out each place's ring is, in sectors */
const RINGS: Record<string, number> = { vigil: 3.8, saffra: 4.6, lavaland: 5.8, verdance: 7, merrow: 8, station13: 8.6, carrow: 9.2, vesper: 10.6, gloam: 11.8, vane: 13, isenmark: 14.2 };
/** Not worlds, though there is as much on them: no ground, no sky, and nothing to climb away from */
const WRECKS = ["vigil", "station13"];
/** Where the crews come in: far out, a corner each */
const ARRIVAL_RING = 13;

const near = (x: number, y: number, d: number) => [...sectors.values()].some((s) => Math.hypot(s.x - x, s.y - y) < d);
/** Somewhere on a ring, clear of everything already there, starting from an angle if one is given */
export function onRing(ring: number, clear = 2.4, from = Math.random() * Math.PI * 2): [number, number] {
  for (const space of [clear, clear * 0.7, 1.1]) {
    for (let i = 0; i < 48; i++) {
      const a = from + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * (Math.PI / 24);
      const x = Math.round(CENTRE + Math.cos(a) * ring);
      const y = Math.round(CENTRE + Math.sin(a) * ring);
      if (x >= 1 && y >= 1 && x < OVERMAP_SIZE - 1 && y < OVERMAP_SIZE - 1 && !near(x, y, space)) return [x, y];
    }
  }
  return [CENTRE, OVERMAP_SIZE - 2];
}

/** How many living people are on a sector's levels */
export function lifeSigns(levels: number[]) {
  let n = 0;
  for (const P of world.players) if (P.mob && levels.includes(P.mob.z) && !P.mob.isType("/mob/dead") && !P.mob.stat) n++;
  return n;
}

function addWorld(P: Pick<PlanetDef, "id" | "name" | "desc" | "color" | "symbol" | "atmos" | "survey">, levels: number[], from: number) {
  const [x, y] = onRing(RINGS[P.id] ?? 8, 3, from);
  addSector({
    id: P.id, name: P.name, desc: P.desc, x, y, levels, kind: WRECKS.includes(P.id) ? "derelict" : "planet", color: P.color, symbol: P.symbol, known: false,
    survey: () => [`Atmosphere: ${describeAtmos(P.atmos)}.`, ...P.survey, `Life signs: ${lifeSigns(levels)}.`, claimsLine(sectors.get(P.id)!), ...worldHooks.lines(sectors.get(P.id)!)],
  });
}

export function setupReach() {
  sectors.clear();
  addSector({ id: "lantern", name: "The Lantern", desc: "An old orange star, burning low. Nobody parks here.", x: CENTRE, y: CENTRE, levels: [], kind: "star", color: "#ffb040", symbol: "&#10040;", known: true });
  const port = world.levelsWithTrait(LevelTrait.Port).map((l) => l.z);
  const [px, py] = onRing(2.6);
  addSector({
    id: "candlewick", name: "Candlewick", desc: "A trading port in a hollow rock, with a lighthouse on top of it. It belongs to nobody, and fires on anyone who forgets.", x: px, y: py, levels: port, kind: "station", color: "#ffd98a", symbol: "&#9632;", known: true,
    survey: () => ["Neutral port. Fuel, shells, supplies, work and a drink.", "Harbour law: no guns run out within a sector of the lamp.", `Life signs: ${lifeSigns(port)}.`],
  });
  for (const id of docks.keys()) if (/^candlewick_\d+$/.test(id)) publicDocks.add(id);
  // The worlds: a turn round the star between one and the next, so that no corner has them all
  const turn = Math.PI * 2 * 0.382;
  let angle = Math.random() * Math.PI * 2;
  const lava = world.levelsWithTrait(LevelTrait.Mining).map((l) => l.z);
  const places: [Pick<PlanetDef, "id" | "name" | "desc" | "color" | "symbol" | "atmos" | "survey">, number[]][] = PLANETS.filter((P) => planetLevels.has(P.id)).map((P) => [P, [planetLevels.get(P.id)!.z]]);
  if (lava.length) {
    places.push([{
      id: "lavaland", name: "Lavaland", desc: "A volcanic world of ash and lava, and of things that like it that way.", color: "#ff6a3d", symbol: "&#9679;", atmos: "o2=14;n2=23;TEMP=300",
      survey: ["Thin air. Ash storms: get under a roof.", "The richest ore in the Reach, and the reason nobody has finished digging it.", "Structures: an old mining outpost. Ruins of unknown make. Megafauna."],
    }, lava]);
  }
  for (const [P, levels] of places.sort((a, b) => (RINGS[a[0].id] ?? 8) - (RINGS[b[0].id] ?? 8))) {
    addWorld(P, levels, angle);
    if (docks.has(`${P.id}_pad`)) publicDocks.add(`${P.id}_pad`);
    angle += turn;
  }
  const old = world.levelsWithTrait(LevelTrait.Station);
  if (old.length) {
    addWorld({
      id: OLD_STATION, name: OLD_STATION_NAME, desc: "The first thing anybody built out here, and the Company's. The lights are on, and for eleven years nobody has answered the wireless.", color: "#6fb6ff", symbol: "&#9635;", atmos: "o2=22;n2=82;TEMP=293",
      survey: [`Built to the Company's ${SSmapping.config.mapName} plan. Air and gravity inside, for as long as the power lasts.`, "Seven departments, each with a survey marker in its floor. A department's doors open to whoever's flag is in it.", "Laboratories, a gateway, a cargo bay, an armoury, and a reactor nobody is looking at."],
    }, old.map((l) => l.z), angle);
    if (docks.has(MOORING)) publicDocks.add(MOORING);
  }
  const deep = world.levelsWithTrait("space").map((l) => l.z);
  if (deep.length) {
    const [x, y] = onRing(9.5, 2);
    addSector({
      id: "drift", name: "The Drift", desc: "Hulks, stations and ships that came to the Reach before anyone was keeping count.", x, y, levels: deep, kind: "derelict", color: "#a0a0a0", symbol: "&#10022;", known: true,
      survey: () => ["No air, no power, no law. Bring a suit.", "Derelicts of many makes. Salvage is whoever's hand is on it.", `Life signs: ${lifeSigns(deep)}.`],
    });
  }
  const [vx, vy] = onRing(14.5, 2);
  addSector({ id: "void", name: "Uncharted Void", desc: "Empty space far from any lane. Nobody comes here without a reason.", x: vx, y: vy, levels: world.levelsWithTrait(LevelTrait.Empty).map((l) => l.z), kind: "void", color: "#7a5aa0", symbol: "?", known: false });
  layHazards();
  launchFleets();
  info(`the Reach: ${[...sectors.values()].map((s) => `${s.name} (${s.x},${s.y})`).join(", ")}`);
}

/** Where a flagship comes in: near the angle it is given, and clear of rock, storms and nebula */
function arrival(angle: number): [number, number] {
  let at = onRing(ARRIVAL_RING, 1.5, angle);
  for (let i = 1; i < 12 && hazardAt(...at); i++) at = onRing(ARRIVAL_RING, 1.5, angle + (i % 2 ? 1 : -1) * i * 0.07);
  return at;
}

/** Every faction's ships: the flagships far out, a quarter turn from each other; the cutters in their berths */
function launchFleets() {
  const from = Math.random() * Math.PI * 2;
  shuffle([...FACTION_IDS]).forEach((id, i) => {
    for (const spec of SHIP_SPECS.filter((S) => S.faction === id)) {
      if (!SHIP_TEMPLATES[spec.id]) {
        warn(`the Reach: ${spec.name} hasn't been drawn`);
        continue;
      }
      const at = spec.flagship ? arrival(from + (i * Math.PI) / 2) : null;
      launchShip(spec, at);
      // Somewhere to start: the nearest world is on their chart already
      const [first] = at ? [...sectors.values()].filter((s) => s.kind === "planet").sort((a, b) => Math.hypot(a.x - at[0], a.y - at[1]) - Math.hypot(b.x - at[0], b.y - at[1])) : [];
      if (first) chart(id, first);
    }
  });
}

/** A ship of the Reach, loaded in flight; a cutter goes straight to its berth when it has one */
export function launchShip(spec: ShipSpec, at: [number, number] | null): OvermapShip | null {
  if (spec.world) return launchWorld(spec, SHIP_TEMPLATES[spec.id](), at ?? arrival(0), 0.7);
  const sh = SSshuttle.loadInTransit(spec.id, SHIP_TEMPLATES[spec.id]());
  if (!sh) return null;
  sh.name = spec.name;
  const home = sectors.get("candlewick")!;
  const [x, y] = at ?? [home.x, home.y];
  const S = makeShip(sh, { x, y, fuel: spec.flagship ? 0.7 : 0.9 });
  fitShip(S, spec);
  if (!at) stow(S, spec, homeOf(stateOf(S)!).dock);
  return S;
}
/** The dock a faction's cutter is kept at: only its own ships see it on their helm */
export const berthOf = (faction: FactionId) => `berth_${faction}`;

export const colourOf = (id: FactionId) => FACTIONS[id].color;
