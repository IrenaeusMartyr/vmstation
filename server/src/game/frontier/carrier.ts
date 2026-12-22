// The Dandelion as a place to come and go from (a departure, docs/2026-12-21-frontier.md): she is far too big to land,
// so she stays on a level of her own (overmap/worldship.ts), with two hangars for her landers and a mooring on each side
// for a cutter. Her landers start in the hangars and are called back to them from her helm.
import { warn } from "../../log";
import { world } from "../../engine/world";
import { ShuttleMode, docks } from "../shuttle/shuttle";
import { makeShip, type OvermapShip } from "../overmap/overmap";
import { addDock, loadWorldShip, sectorAboard } from "../overmap/worldship";
import type { MapJson } from "../../engine/world";
import { DANDELION, HANGARS, MOORINGS, VAULT } from "./dandelion";
import { FACTIONS, type ShipSpec } from "./factions";
import { fitShip } from "./systems";
import { SLEEPERS } from "./town_people";
import { SLEEPER_POD, type SleeperPod } from "./towns";

/** Where ships go in and about her, from the top left of her drawing */
export interface Harbour {
  /** The bottom left tile of each hangar's landing floor, 17 wide and 21 tall */
  hangars: { id: string; name: string; col: number; row: number }[];
  /** The tile outside each mooring lock's outer door */
  moorings: { id: string; name: string; col: number; row: number; side: "west" | "east" }[];
}
export const harbours = new Map<string, Harbour>([[DANDELION, { hangars: HANGARS, moorings: MOORINGS }]]);

/** A lander's door is in her east side: this far from the edges of the floor, with a clear tile to step out on */
const LANDER = { width: 15, height: 21, dwidth: 14, dheight: 9 };
/** To the west she takes a ship with her door in her starboard side, and wings that reach past it; to the east, one with
 *  her port amidships and a gate each side, so that the gate to port meets the lock */
const WEST_SIDE = { width: 35, height: 30, dwidth: 24, dheight: 13 };
const EAST_SIDE = { width: 25, height: 22, dwidth: 12, dheight: 9 };

/** A ship of the world kind: her level, her docks, and her place on the chart */
export function launchWorld(spec: ShipSpec, map: MapJson, at: [number, number], fuel: number): OvermapShip | null {
  const W = loadWorldShip(spec.id, map);
  if (!W) return null;
  W.ship.name = spec.name;
  const S = makeShip(W.ship, { x: at[0], y: at[1], fuel });
  fitShip(S, spec);
  sectorAboard(S, { id: spec.id, name: spec.name, desc: spec.desc, color: FACTIONS[spec.faction].color, owner: spec.faction });
  const H = harbours.get(spec.id);
  for (const h of H?.hangars ?? []) {
    const [x, y] = W.spot(h.col + 15, h.row - LANDER.dheight);
    addDock(W.ship.z, { id: h.id, name: h.name, x, y, ...LANDER });
  }
  for (const m of H?.moorings ?? []) {
    const [x, y] = W.spot(m.col + (m.side === "east" ? EAST_SIDE.dwidth : 0), m.row);
    addDock(W.ship.z, { id: m.id, name: m.name, x, y, ...(m.side === "east" ? EAST_SIDE : WEST_SIDE) });
  }
  if (spec.id === DANDELION) berths(W);
  return S;
}
/** The people asleep in her vault, in rows, with room to walk between them and pull one out */
function berths(W: NonNullable<ReturnType<typeof loadWorldShip>>) {
  const spots: [number, number][] = [];
  for (let r = 1; r < VAULT.h; r += 2) for (let c = 1; c < VAULT.w; c += 2) spots.push([VAULT.col + c, VAULT.row + r]);
  const free = spots.map(([c, r]) => {
    const [x, y] = W.spot(c, r);
    return world.turfAt(x, y, W.ship.z);
  }).filter((T) => T && !T.isBlocked());
  if (free.length < SLEEPERS.length) warn(`the Reach: only ${free.length} places for ${SLEEPERS.length} pods in the vault`);
  SLEEPERS.slice(0, free.length).forEach((who, i) => world.spawn<SleeperPod>(SLEEPER_POD, free[i]!).fill(who.id));
}
/** A lander into her hangar, at the start of a round */
export function stow(S: OvermapShip, spec: ShipSpec, hangar: string): boolean {
  const sh = S.shuttle;
  if (!docks.has(hangar) || !sh.initiateDocking(hangar)) return warn(`the Reach: ${spec.name} doesn't fit ${hangar}`), false;
  sh.mode = ShuttleMode.Idle;
  sh.timer = 0;
  return true;
}
