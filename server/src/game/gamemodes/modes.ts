// Game modes. Secret picks one at random weighted by the original config probabilities.
// Each mode lives in its own file and registers itself here
import type { Player } from "../../net/player";
import { pick, shuffle } from "../util";
import { world } from "../../engine/world";

export interface GameMode {
  name: string;
  /** Shown in the lobby after the round starts. Secret modes say "secret" */
  publicName: string;
  minPlayers: number;
  /** Weight for secret. 0 = never in secret rotation (meteors, sandbox) */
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

/** secret extended: an extended round that doesn't tell anyone */
registerMode("secret_extended", () => ({
  name: "secret extended",
  publicName: "secret",
  minPlayers: 0,
  probability: 0,
  announce() {
    world.broadcast("<b>The current game mode is - Secret!</b><br><span class='notice'>Just have fun and enjoy the game!</span>");
  },
}));

registerMode("extended", () => ({
  name: "extended",
  publicName: "extended",
  minPlayers: 0,
  // The original config had extended at 0 in secret. It only happens if forced or nothing else fits
  probability: 0,
  announce() {
    world.broadcast("<b>The current game mode is - Extended Role-Playing!</b><br><b>Just have fun and role-play!</b>");
  },
}));

void pick;
