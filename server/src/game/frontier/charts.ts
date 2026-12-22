// What each faction has charted (a departure, docs/2026-12-21-frontier.md): a world is on a ship's map once one of her
// faction's ships has been there, had it on her sensors, or picked it out with a long scan. Every faction keeps its
// own chart. Candlewick, the star and the Drift are on everybody's.
import { sectors, type Sector } from "../overmap/overmap";
import { FACTION_IDS, type FactionId } from "./factions";

const charts: Record<FactionId, Set<string>> = { nanotrasen: new Set(), lizard: new Set(), syndicate: new Set(), settlers: new Set() };
/** Who has surveyed a sector from orbit */
const surveyed: Record<FactionId, Set<string>> = { nanotrasen: new Set(), lizard: new Set(), syndicate: new Set(), settlers: new Set() };
/** Who did it first */
export const firstSurvey = new Map<string, FactionId>();

/** Whether two factions show each other where their ships are (accords.ts) */
export const chartHooks = { friends: (_a: FactionId, _b: string): boolean => false };
/** A ship too big to land is somewhere to go for her own people and their friends, and nobody else's chart has her */
export const isCharted = (f: FactionId | null, s: Sector) => (s.kind === "ship" ? !!f && !!s.owner && (s.owner === f || chartHooks.friends(f, s.owner)) : s.known || (!!f && charts[f].has(s.id)));
export function chart(f: FactionId, s: Sector): boolean {
  if (s.kind === "ship" || isCharted(f, s)) return false;
  charts[f].add(s.id);
  return true;
}
export const isSurveyed = (f: FactionId, s: Sector) => surveyed[f].has(s.id);
export function survey(f: FactionId, s: Sector): "first" | "new" | "old" {
  if (surveyed[f].has(s.id)) return "old";
  surveyed[f].add(s.id);
  charts[f].add(s.id);
  if (firstSurvey.has(s.id)) return "new";
  firstSurvey.set(s.id, f);
  return "first";
}
export const chartedBy = (f: FactionId): Sector[] => [...sectors.values()].filter((s) => isCharted(f, s));
/** How many worlds, wrecks among them, but not the port or the Drift */
export const surveyCount = (f: FactionId) => [...surveyed[f]].filter((id) => ["planet", "derelict"].includes(sectors.get(id)?.kind ?? "")).length;
export function clearCharts() {
  for (const f of FACTION_IDS) {
    charts[f].clear();
    surveyed[f].clear();
  }
  firstSurvey.clear();
}
