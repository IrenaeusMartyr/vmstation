// The old supply catalogue (a departure, docs/2026-12-21-frontier.md): every crate the station game's cargo bay could
// send for can be sent for from a ship's requisitions console. Candlewick bought the station's supply line for the
// paperwork. The prices are the original's points at a half, the crates are the original's own (modules/cargo/packs.dm),
// and they come with their locks off, as nobody out here has a card for them. What the original sold under the counter,
// the Syndicate sells over it
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { log, LogCategory } from "../../log";
import { supplyPacks, type SupplyPack } from "../cargo/packs";
import { FACTIONS, standings, type FactionId } from "./factions";
import { addCredits, spend } from "./influence";
import { crated, machines } from "./outfitters";
import { CARRIAGE, deliver, markBought, padsOf, tradeHooks, waitFor } from "./trade";
import { inHarbour, note, type ShipState } from "./systems";

/** Credits to the original's point */
export const TO_THE_POINT = 0.5;
const SHOWN = 60;
export const sells = (P: SupplyPack, f: FactionId) => (!P.special || P.specialEnabled) && !P.DropPodOnly && (!(P.hidden || P.contraband) || f === "syndicate");
export const catalogue = (f: FactionId) => supplyPacks().filter((P) => sells(P, f));

const listed = new Map<string, string>();
function contentsOf(P: SupplyPack): string {
  let s = listed.get(P.id);
  if (s === undefined) {
    const by = new Map<string, number>();
    for (const t of P.contains) {
      const name = String(initial(t, "name") ?? "something");
      by.set(name, (by.get(name) ?? 0) + 1);
    }
    s = [...by].slice(0, 8).map(([name, n]) => (n > 1 ? `${n} ${name}` : name)).join(", ") + (by.size > 8 ? " and more" : "");
    listed.set(P.id, s);
  }
  return s;
}

/** Something with a price on it: a crate of the station's, or a machine from the outfitters */
interface Entry { id: string; name: string; group: string; desc: string; has: string; points: number; secret: boolean; make(T: Turf): Atom[] }
export function entries(f: FactionId): Entry[] {
  return [
    ...catalogue(f).map((P): Entry => ({ id: P.id, name: P.name, group: P.group, desc: P.desc, has: contentsOf(P), points: P.cost * TO_THE_POINT, secret: P.hidden || P.contraband, make: (T) => crateOf(P, T) })),
    ...[...machines().values()].map((X): Entry => ({ id: X.id, name: X.name, group: X.group, desc: X.desc, has: "", points: X.cost, secret: false, make: (T) => [crated(X.type, T)] })),
  ];
}
export const entryPrice = (st: ShipState, E: Entry) => Math.ceil(E.points * (inHarbour(st) ? 1 : CARRIAGE) * tradeHooks.dear());

/** The page each reader has it open at */
const open = new WeakMap<Mob, { group: string; find: string }>();
export function browse(user: Mob, group: string, find: string): null {
  open.set(user, { group: group.slice(0, 60), find: find.slice(0, 40).trim().toLowerCase() });
  return null;
}
export function catalogueData(st: ShipState, user: Mob) {
  const all = entries(st.faction);
  const groups = [...new Set(all.map((P) => P.group))].sort();
  const at = open.get(user) ?? { group: groups[0], find: "" };
  const hits = all.filter((P) => (at.find ? `${P.name} ${P.has}`.toLowerCase().includes(at.find) : P.group === at.group));
  return {
    groups,
    group: at.group,
    find: at.find,
    more: Math.max(0, hits.length - SHOWN),
    packs: hits.sort((a, b) => a.name.localeCompare(b.name)).slice(0, SHOWN).map((P) => ({ id: P.id, name: P.name, desc: P.desc, has: P.has, cost: entryPrice(st, P), secret: P.secret })),
  };
}

/** Sends for a crate out of it. A sentence when it can't be done */
export function orderPack(st: ShipState, id: string, user: Mob, to = ""): string | null {
  const P = entries(st.faction).find((E) => E.id === id);
  if (!P) return "That isn't in the catalogue.";
  if (!padsOf(st).length) return "No working cargo pad aboard.";
  const beacon = () => tradeHooks.beacons(st.faction).find((B) => B.id === to)?.at ?? null;
  if (to && !beacon()) return "That beacon isn't lit.";
  const cost = entryPrice(st, P);
  if (!spend(st.faction, cost)) return `That costs ${cost} credits, and the purse holds ${standings[st.faction].credits}.`;
  const wait = waitFor(st, !!to);
  note(st, `${P.name} ordered, ${cost} credits. ${Math.round(wait / 10)} seconds.`);
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} ordered the ${P.name} pack (${cost}) for ${st.spec.name} of ${FACTIONS[st.faction].name}`);
  deliver(st, P.name, P.make, false, wait, markBought, () => addCredits(st.faction, cost), to ? beacon : undefined);
  return null;
}
/** Its crate, with the station's locks off */
export function crateOf(P: SupplyPack, T: Turf): Atom[] {
  const C = P.generate(T) as ReturnType<SupplyPack["generate"]> & { locked?: boolean };
  C.reqAccess = [];
  C.reqOneAccess = [];
  if (C.locked) C.locked = false;
  C.updateIcon();
  return [C];
}
