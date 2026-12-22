// What each faction has worked out this round (a departure, docs/2026-12-21-frontier.md): the projects its scientists have
// written up (lab.ts). It is kept apart from the bench so that anything a project changes, from the guns to the weather,
// can ask about it.
import { FACTION_IDS, type FactionId } from "./factions";

export type ProjectId =
  | "tongs" | "chart" | "moss" | "rods" | "cooling" | "hides" | "horn" | "quiet" | "points" | "screens" | "knitting" | "resonance" | "grammar"
  | "journal" | "nine" | "borrowing" | "almanac";
export const known: Record<FactionId, Set<ProjectId>> = Object.fromEntries(FACTION_IDS.map((f) => [f, new Set<ProjectId>()])) as never;
export const knows = (f: FactionId | null | undefined, id: ProjectId): boolean => !!f && known[f].has(id);
export function clearKnown() {
  for (const f of FACTION_IDS) known[f].clear();
}
