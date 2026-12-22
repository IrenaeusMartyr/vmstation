// The frontier's helm (a departure, docs/2026-12-21-frontier.md): the space branch's console, with the chart of the
// Reach in it instead of a table, the state of the ship along the top, and a line to bring a cutter home on her own.
import type { Mob } from "../../engine/mob";
import { ShuttleMode, docks, type Shuttle } from "../shuttle/shuttle";
import { BURN_FUEL, DOCK_FUEL, fuelOf, readyThrusters } from "../overmap/engines";
import { helmHooks, type Helm } from "../overmap/helm";
import { bearing, boundFor, canApproach, courseCost, currentSector, dirName, docksFor, engineCount, inSpace, launchCost, maxSpeed, overmapHooks, placesAt, sectors, setAutopilot, speedOf, tow, OVERMAP_SIZE, type Bound, type OvermapShip, type Sector } from "../overmap/overmap";
import { contactById, sees } from "./contacts";
import { chartedBy, isCharted } from "./charts";
import { chartData, shipLine } from "./consoles";
import { hazardAt, HAZARD_INFO } from "./hazards";
import { isFrontier } from "./mode";
import { effect, homeOf, note, shipsOfFaction, stateOf, states, type ShipState } from "./systems";

/** The smaller ships a flagship can call home: her cutter, and the landers out of her hangars */
const boatsOf = (st: ShipState) => (st.spec.flagship ? shipsOfFaction(st.faction).filter((o) => o !== st) : []);
/** What is alongside, and stopped or keeping pace: the world below, and a ship big enough to dock in */
const alongside = (S: OvermapShip): Sector[] => (inSpace(S) ? placesAt(S).filter((s) => canApproach(S, s)) : [currentSector(S)].filter((s): s is Sector => !!s));

function data(S: OvermapShip) {
  const st = stateOf(S);
  if (!st) return null;
  const sh = S.shuttle;
  const here = currentSector(S);
  const flying = inSpace(S);
  const by = alongside(S).filter((s) => isCharted(st.faction, s) || s === here);
  const engines = engineCount(S);
  const { fuel, capacity } = fuelOf(sh);
  const at = flying ? hazardAt(S.x, S.y) : null;
  return {
    ship: shipLine(st),
    map: chartData(st, st.faction),
    flying, igniting: sh.mode === ShuttleMode.Igniting, docking: sh.destination ? (docks.get(sh.destination)?.name ?? sh.destination) : null,
    docked: !flying && sh.currentDock ? (docks.get(sh.currentDock)?.name ?? null) : null,
    speed: +(speedOf(S) * 60).toFixed(1), top: +(maxSpeed(S) * 60).toFixed(1), heading: dirName(S.heading), engineEffect: Math.round(effect(st, "engines") * 100),
    fuel: Math.round(fuel), fuelMax: Math.round(capacity), engines, fed: readyThrusters(sh).length,
    launchCost: Math.round(launchCost(S) * engines), burnCost: BURN_FUEL * engines, dockCost: DOCK_FUEL * engines,
    autopilot: S.autopilot ? (boundFor(S, S.autopilot.sector)?.name ?? "?") : null,
    towed: S.towed, status: !flying && !sh.destination && S.status.startsWith("Docking at") ? "" : S.status, hazard: at ? HAZARD_INFO[at].warning : null,
    places: chartedBy(st.faction).filter((s) => s !== here && s.kind !== "star" && !s.levels.includes(sh.z)).map((s) => {
      const need = Math.ceil(courseCost(S, s) * engines);
      return { id: s.id, name: s.name, color: s.color, bearing: bearing(S.x, S.y, s.x, s.y), cost: Number.isFinite(need) ? need : null, reach: need <= fuel };
    }).sort((a, b) => parseFloat(a.bearing) - parseFloat(b.bearing)),
    here: by.length && !sh.destination && sh.mode !== ShuttleMode.Igniting ? {
      name: by.map((s) => s.name).join(" and "), docks: by.flatMap((s) => docksFor(S, s)).filter((D) => D.mapId !== sh.currentDock).map((D) => ({ id: String(D.mapId), name: D.name })),
      land: !st.spec.world && !!here && by.includes(here) && here.levels.length > 0 && !["void", "star", "ship"].includes(here.kind), big: !!st.spec.world,
    } : null,
    boats: boatsOf(st).map((o) => ({ id: o.spec.id, name: o.spec.name, home: o.S.shuttle.currentDock === homeOf(o).dock, towed: o.S.towed, where: whereabouts(o), berth: o.spec.carrier ? "In her hangar." : "In her berth at Candlewick." })),
  };
}
function whereabouts(o: ShipState): string {
  const s = currentSector(o.S);
  if (!inSpace(o.S)) return `Down at ${s?.name ?? "an unknown place"}.`;
  return o.S.autopilot ? `Under way to ${boundFor(o.S, o.S.autopilot.sector)?.name ?? "somewhere"}.` : s ? `Over ${s.name}.` : "In open space.";
}
/** What the frontier's helm adds to the space branch's keys. True or false when it has dealt with it */
function act(S: OvermapShip, _helm: Helm, user: Mob, action: string, p: Record<string, unknown>): boolean | null {
  const st = stateOf(S);
  if (!st) return null;
  if (action === "autopilot") {
    // Its own faction's chart says where it may go
    const s = sectors.get(String(p.sector));
    if (!s || !isCharted(st.faction, s)) return false;
    // A ship too big to land is gone right aboard of: her own hangar for a lander, or whatever is free
    const free = s.kind === "ship" ? docksFor(S, s).map((D) => String(D.mapId)) : [];
    return setAutopilot(S, s.id, free.find((id) => id === homeOf(st).dock) ?? free[0] ?? null, user);
  }
  if (action === "course") {
    // Anywhere on the chart: a point, or something the sensors have
    const id = p.contact ? `#${String(p.contact)}` : `@${Number(p.x).toFixed(2)},${Number(p.y).toFixed(2)}`;
    return setAutopilot(S, id, null, user);
  }
  if (action === "boat_home") {
    const sister = boatsOf(st).find((o) => o.spec.id === p.id);
    if (!sister) return false;
    const { sector, dock: berth } = homeOf(sister);
    if (sister.S.shuttle.currentDock === berth || sister.S.towed) return false;
    // On her own if she can, behind Candlewick's tug if she can't
    const ok = setAutopilot(sister.S, sector, berth, user) || tow(sister.S, sector, berth);
    S.status = ok ? `${sister.spec.name} is on her way ${sister.spec.carrier ? "back aboard" : "to Candlewick"}.` : `${sister.spec.name}: ${sister.S.status}`;
    if (ok) note(sister, `Called home by ${st.spec.name}.`);
    return ok;
  }
  return null;
}
/** How far off to keep from something that moves, in sectors: within reach of every gun, and out of its way */
const STATION = 0.8;
function bound(S: OvermapShip, id: string): Bound | null {
  const st = stateOf(S);
  if (id[0] === "@") {
    const [x, y] = id.slice(1).split(",").map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const at = (n: number) => Math.min(OVERMAP_SIZE - 1, Math.max(0, n));
    return { id, name: `${Math.round(at(x))}, ${Math.round(at(y))}`, x: at(x), y: at(y) };
  }
  if (id[0] !== "#" || !st) return null;
  const C = contactById(id.slice(1));
  if (!C || !sees(st, C)) return null;
  // A signal or a wreck is gone right up to; a ship is fallen in with
  const still = C.kind === "signal" || C.kind === "wreck";
  return { id, name: C.name, x: C.x, y: C.y, vx: C.vx, vy: C.vy, hold: still ? undefined : STATION };
}
/** Ships of a faction may dock in its world-ship, and a friend's may come alongside */
function aboardDocks(sh: Shuttle): string[] {
  const st = states.get(sh.id);
  if (!st) return [];
  return [...sectors.values()].filter((s) => s.kind === "ship" && isCharted(st.faction, s)).flatMap((s) => [...docks].filter(([id, D]) => s.levels.includes(D.z) && (s.owner === st.faction || id.includes("mooring"))).map(([id]) => id));
}
if (isFrontier()) {
  const listed = overmapHooks.destinations;
  overmapHooks.destinations = (sh) => [...listed(sh), ...aboardDocks(sh)];
  overmapHooks.bound = bound;
  helmHooks.data = data;
  helmHooks.act = act;
}
