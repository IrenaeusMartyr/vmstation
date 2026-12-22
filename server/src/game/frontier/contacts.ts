// What a ship's sensors can pick up (a departure, docs/2026-12-21-frontier.md): the other factions' ships, and the
// Reach's own traffic, which has no decks to walk and lives only on the overmap (traffic.ts moves it). Everything here
// is seen or not seen by one ship at a time: how far she can look, how loud the other is, and what is in the way.
import { inSpace, ships, shipOf, type OvermapShip } from "../overmap/overmap";
import { FACTIONS, type FactionId } from "./factions";
import { inNebula } from "./hazards";
import { allied } from "./accords";
import { sensorRange, signature, stateOf, states, type ShipState } from "./systems";

export type DrifterKind = "raider" | "trader" | "wreck" | "cutter" | "signal";
/** Something flying that isn't a ship anyone can stand in */
export interface Drifter {
  id: string;
  kind: DrifterKind;
  name: string;
  /** "Moth raider", as the sensors say it once it's scanned */
  hullName: string;
  desc: string;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hull: number;
  maxHull: number;
  shields: number;
  maxShields: number;
  /** How far it shows, as a part of the looker's range */
  signature: number;
  /** Its top speed, sectors a second */
  speed: number;
  /** Harder raiders shoot harder and carry more */
  tier: number;
  /** What it is after: a contact's id, or a place */
  prey: string | null;
  goal: [number, number] | null;
  /** Somewhere it is going whoever is in the way: it shoots what comes near, and doesn't turn aside */
  errand?: { x: number; y: number };
  nextShot: number;
  /** Boarders it still has to send */
  boarders: number;
  /** What is in its hold, for whoever breaks it: type paths and how many */
  hold: [string, number][];
  /** Who has hurt it most lately, for the credit */
  hurtBy: Map<FactionId, number>;
  /** world.time it is gone, for wrecks */
  until: number;
  /** A contract's quarry */
  contract?: string;
}
export const drifters = new Map<string, Drifter>();

export interface Contact {
  id: string;
  name: string;
  hullName: string;
  kind: "ship" | DrifterKind;
  color: string;
  faction: FactionId | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  signature: number;
  ship: ShipState | null;
  drifter: Drifter | null;
}

function ofShip(st: ShipState): Contact {
  const { S } = st;
  return { id: st.spec.id, name: st.spec.name, hullName: st.spec.hull, kind: "ship", color: FACTIONS[st.faction].color, faction: st.faction, x: S.x, y: S.y, vx: S.vx, vy: S.vy, signature: signature(st), ship: st, drifter: null };
}
function ofDrifter(D: Drifter): Contact {
  return { id: D.id, name: D.name, hullName: D.hullName, kind: D.kind, color: D.color, faction: null, x: D.x, y: D.y, vx: D.vx, vy: D.vy, signature: D.signature * (inNebula(D.x, D.y) ? 0.4 : 1), ship: null, drifter: D };
}
/** A ship that is in the Reach but isn't a faction's (one an admin called up) */
function ofStray(S: OvermapShip): Contact {
  return { id: S.shuttle.id, name: S.shuttle.name, hullName: "unregistered ship", kind: "ship", color: "#c0c0c0", faction: null, x: S.x, y: S.y, vx: S.vx, vy: S.vy, signature: S.stealth ? 0.2 : 1, ship: null, drifter: null };
}

/** Everything in flight, seen or not */
export function allContacts(): Contact[] {
  const out: Contact[] = [];
  for (const st of states.values()) out.push(ofShip(st));
  for (const S of ships.values()) if (!stateOf(S)) out.push(ofStray(S));
  for (const D of drifters.values()) out.push(ofDrifter(D));
  return out;
}
export function contactById(id: string | null): Contact | null {
  if (!id) return null;
  const st = states.get(id);
  if (st) return ofShip(st);
  const D = drifters.get(id);
  return D ? ofDrifter(D) : null;
}
export const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** Whether a ship's sensors have a contact. Her faction's own ships always tell each other where they are. A ship set
 *  down on a world or in a dock is seen only from close by, and a landed one not by name of the place */
export function sees(st: ShipState, C: Contact): boolean {
  if (C.id === st.spec.id) return false;
  if (C.faction === st.faction || allied(st.faction, C.faction)) return true;
  const docked = C.ship && !inSpace(C.ship.S);
  const reach = sensorRange(st) * Math.min(C.signature, 2) * (docked ? 0.35 : 1);
  return distance(st.S, C) <= reach;
}
export const contactsFor = (st: ShipState): Contact[] => allContacts().filter((C) => sees(st, C));
export { shipOf };
