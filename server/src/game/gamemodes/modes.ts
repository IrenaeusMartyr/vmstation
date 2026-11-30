// game modes. secret picks one at random weighted by the original config probabilities.
// each mode lives in its own file and registers itself here
import type { Player } from "../../net/player";
import { pick, shuffle } from "../util";
import { world } from "../../engine/world";

export interface GameMode {
  name: string;
  /** shown in the lobby after the round starts. secret modes say "secret" */
  publicName: string;
  minPlayers: number;
  /** weight for secret. 0 = never in secret rotation (meteors, sandbox) */
  probability: number;
  postSetup?(crew: Player[]): void;
  announce?(): void;
  process?(): void;
  checkFinished?(): boolean;
  finishedReason?: string;
  report?(): string;
}

export const modes = new Map<string, () => GameMode>();

export function registerMode(id: string, factory: () => GameMode) {
  modes.set(id, factory);
}

export function pickMode(choice: string, players: number): GameMode {
  if (choice !== "secret" && modes.has(choice)) return modes.get(choice)!();
  const pool: [string, number][] = [];
  for (const [id, f] of modes) {
    const m = f();
    if (m.probability > 0 && players >= m.minPlayers) pool.push([id, m.probability]);
  }
  if (!pool.length) return modes.get("extended")!();
  const total = pool.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [id, w] of pool) {
    r -= w;
    if (r <= 0) return modes.get(id)!();
  }
  return modes.get(pool[0][0])!();
}

/** pick antags from people who opted in to a role, respecting role bans */
export function pickAntags(crew: Player[], role: string, count: number, protectedJobs: string[] = ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "AI", "Cyborg"]): Player[] {
  const candidates = shuffle(crew.filter((p) => p.prefs.beSpecial.includes(role) && !p.roleBans.has(role) && !p.roleBans.has("Syndicate") && !protectedJobs.includes((p.mob as any)?.job ?? "")));
  return candidates.slice(0, count);
}

registerMode("extended", () => ({
  name: "extended",
  publicName: "extended",
  minPlayers: 0,
  // the original config had extended at 0 in secret. it only happens if forced or nothing else fits
  probability: 0,
  announce() {
    world.broadcast("<b>The current game mode is - Extended Role-Playing!</b><br><b>Just have fun and role-play!</b>");
  },
}));

void pick;
