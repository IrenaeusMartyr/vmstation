// Laying out the overmap at the start of the round (a departure, docs/2026-12-20-space.md): the station in the middle,
// lavaland beside it, the debris field of deep space beside them, the four planets a few sectors out and uncharted,
// and the void where the pirates hide further still. The station's small shuttles become ships; the ghost role budget
// decides who lives on the planets and which visiting ships come; the bridge gets its exploration console.
import { world } from "../../engine/world";
import { info } from "../../log";
import { LevelTrait } from "../levels";
import { SSshuttle } from "../shuttle/emergency";
import { describeAtmos, PLANETS, planetLevels } from "./planets";
import { ADVANCED_STATION_SHUTTLES, OVERMAP_SIZE, addSector, makeShip, overmapHooks, publicDocks, sectors, sectorOfLevel, type Sector } from "./overmap";
import { mapGroups, spendBudget, type RoleGroup } from "./spawner_budget";
import { placeExplorationConsoles } from "./exploration";
import { SHIP_TEMPLATES } from "./ships";
import { claimLine } from "./claims";
import { SEED_GROUP, SEED_SHIP, SEED_SHIP_COST, SEED_SHIP_FUEL, seedShipDestination } from "./seedship";
import { settings } from "../../config";
import { tickSkies } from "./planet_life";
import { rand, pick } from "../util";

/** The ships that may visit: their template, and the budget group of their crew */
export const VISITING_SHIPS: { id: string; template: string; group: string; cost: number }[] = [
  { id: "lizard_scout", template: "lizard_scout", group: "lizard_scouts", cost: 3 },
  { id: "syndicate_explorer", template: "syndicate_explorer", group: "syndicate_explorers", cost: 3 },
  { id: "merchant", template: "spawn_merchant", group: "merchants", cost: 2 },
];


const CENTRE = Math.floor(OVERMAP_SIZE / 2);
const taken = (x: number, y: number) => [...sectors.values()].some((s) => Math.abs(s.x - x) <= 1 && Math.abs(s.y - y) <= 1);

/** A free cell at a distance from the centre in the range, clear of every sector by at least one */
function cellAt(min: number, max: number): [number, number] {
  for (let tries = 0; tries < 500; tries++) {
    const x = rand(1, OVERMAP_SIZE - 2);
    const y = rand(1, OVERMAP_SIZE - 2);
    const d = Math.hypot(x - CENTRE, y - CENTRE);
    if (d >= min && d <= max && !taken(x, y)) return [x, y];
  }
  return [rand(0, OVERMAP_SIZE - 1), rand(0, OVERMAP_SIZE - 1)];
}

/** What a survey of a level says lives there */
function lifeSigns(levels: number[]) {
  let n = 0;
  for (const P of world.players) if (P.mob && levels.includes(P.mob.z) && !P.mob.isType("/mob/dead") && !P.mob.stat) n++;
  return n;
}

export function setupOvermap() {
  sectors.clear();
  const station = world.levelsWithTrait(LevelTrait.Station).map((l) => l.z);
  addSector({ id: "station", name: world.levelsWithTrait(LevelTrait.Station)[0]?.name ?? "Space Station 13", desc: "Nanotrasen's research station, and home port.", x: CENTRE, y: CENTRE, levels: station, kind: "station", color: "#6fb6ff", symbol: "&#9632;", known: true });
  // Lavaland is beside it, and the debris field of deep space on its other side
  const side = pick([1, -1]);
  const lava = world.levelsWithTrait(LevelTrait.Mining).map((l) => l.z);
  if (lava.length) {
    addSector({
      id: "lavaland", name: "Lavaland", desc: "A volcanic world of ash and lava. Nanotrasen mines it.", x: CENTRE + side, y: CENTRE, levels: lava, kind: "planet", color: "#ff6a3d", symbol: "&#9679;", known: true,
      survey: () => [`Atmosphere: ${describeAtmos("o2=14;n2=23;TEMP=300")}, thin. Ash storms.`, "Mining outpost and labor camp. Megafauna. Ruins of unknown make.", `Life signs: ${lifeSigns(lava)}.`, claimLine(sectors.get("lavaland")!)],
    });
  }
  const deep = world.levelsWithTrait("space").map((l) => l.z);
  if (deep.length) addSector({ id: "debris", name: "Debris Field", desc: "Wreckage and derelicts drifting near the station.", x: CENTRE - side, y: CENTRE, levels: deep, kind: "debris", color: "#a0a0a0", symbol: "&#10022;", known: true, survey: () => ["Vacuum.", "Derelict structures and debris.", `Life signs: ${lifeSigns(deep)}.`] });
  // The planets, uncharted until someone goes there or the exploration console finds them
  for (const P of PLANETS) {
    const lvl = planetLevels.get(P.id);
    if (!lvl) continue;
    const [x, y] = cellAt(3, 6);
    addSector({
      id: P.id, name: P.name, desc: P.desc, x, y, levels: [lvl.z], kind: "planet", color: P.color, symbol: P.symbol, known: false,
      survey: () => [`Atmosphere: ${describeAtmos(P.atmos)}.`, ...P.survey, `Life signs: ${lifeSigns([lvl.z])}.`, claimLine(sectors.get(P.id)!)],
    });
    publicDocks.add(`${P.id}_pad`);
  }
  // Where the pirates come from: the empty level, when there is one
  const [vx, vy] = cellAt(6, 10);
  addSector({ id: "void", name: "Uncharted Void", desc: "Empty space far from any lane. Nobody comes here without a reason.", x: vx, y: vy, levels: world.levelsWithTrait(LevelTrait.Empty).map((l) => l.z), kind: "void", color: "#7a3fa0", symbol: "&#10023;", known: false });
  // The station's small shuttles fly
  for (const id of ADVANCED_STATION_SHUTTLES) {
    const sh = SSshuttle.getShuttle(id);
    if (sh && sectorOfLevel(sh.z)) makeShip(sh);
  }
  // A visiting ship already here (the trader at the merchant dock, a space ruin of the original's) flies too
  for (const V of VISITING_SHIPS) {
    const sh = SSshuttle.getShuttle(V.id);
    if (sh && sectorOfLevel(sh.z)) makeShip(sh);
  }
  placeExplorationConsoles();
  // Who lives out there, and who visits
  const shipGroups: RoleGroup[] = VISITING_SHIPS.filter((V) => !SSshuttle.getShuttle(V.id)).map((V) => ({ id: V.group, cost: V.cost, keep: () => void spawnVisitingShip(V.id, V.template), drop: () => {} }));
  // The seed ship is weighed first: by default its twenty sleepers are the whole budget
  if (settings.game.seedShip && !SSshuttle.getShuttle(SEED_SHIP)) shipGroups.push({ id: SEED_GROUP, cost: SEED_SHIP_COST, first: true, keep: () => void spawnSeedShip(), drop: () => {} });
  if (process.env.VMSTATION_NO_PLANETS !== "1") spendBudget(lava, [...mapGroups(), ...shipGroups]);
  info(`overmap: ${[...sectors.values()].map((s) => `${s.name} (${s.x},${s.y})`).join(", ")}`);
}

/** A visiting ship, out in space a few sectors from the station */
export function spawnVisitingShip(id: string, template: string) {
  // The new ships are drawn in ships.ts; the trader is the original's template
  const sh = SSshuttle.loadInTransit(id, SHIP_TEMPLATES[template]?.() ?? template);
  if (!sh) return null;
  const [x, y] = cellAt(4, 7);
  // They have been out a while: three quarters of their plasma is left
  return makeShip(sh, { x, y, fuel: 0.75 });
}

/** The seed ship, at the end of its voyage: in orbit over the world it was sent to, which its arrival charts */
export function spawnSeedShip() {
  const worlds = PLANETS.map((P) => sectors.get(P.id)).filter((s): s is Sector => !!s);
  const dest = worlds.length ? pick(worlds) : null;
  // The bridge's arrival report names the world, so it is chosen before the ship is drawn
  seedShipDestination.id = dest?.id ?? null;
  seedShipDestination.name = dest?.name ?? "a world not yet named";
  const sh = SSshuttle.loadInTransit(SEED_SHIP, SHIP_TEMPLATES[SEED_SHIP]());
  if (!sh) return null;
  const [x, y] = dest ? [dest.x, dest.y] : cellAt(4, 7);
  if (dest) dest.known = true;
  return makeShip(sh, { x, y, fuel: SEED_SHIP_FUEL });
}

/** The empty level made later (the pirates' and the fugitives' events): it is the void */
world.events.on("emptySpaceMade", (z: number) => {
  const v: Sector | undefined = sectors.get("void");
  if (v && !v.levels.includes(z)) v.levels.push(z);
});

overmapHooks.setup = setupOvermap;
overmapHooks.tick = tickSkies;
