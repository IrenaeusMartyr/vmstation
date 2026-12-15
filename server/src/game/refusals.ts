// A record of what players' clients were refused: clicks on things out of sight, topics on objects out of reach,
// answers that were never among a prompt's options, messages past the rate budgets. The game's own client sends
// none of these but for the odd one from lag, so a run of them is a modified client or a script. The original
// dropped them silently (bar one "possible href exploit" message in the AI's code).
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { messageAdmins } from "./announce";

/** How many refusals within the window before the admins hear of it */
export const REFUSAL_THRESHOLD = 30;
const WINDOW_MS = 60_000;
/** Once told, the admins are not told again about that player for this long */
const QUIET_MS = 5 * 60_000;

interface Tally {
  since: number;
  kinds: Map<string, number>;
  total: number;
  toldAt: number;
}
const tallies = new WeakMap<Player, Tally>();

/** One refused action of this kind. Returns true when this one made the admins' message go out */
export function refused(p: Player | null | undefined, kind: string, now = Date.now()): boolean {
  if (!p) return false;
  let t = tallies.get(p);
  if (!t) {
    t = { since: now, kinds: new Map(), total: 0, toldAt: 0 };
    tallies.set(p, t);
  }
  if (now - t.since > WINDOW_MS) {
    t.since = now;
    t.kinds.clear();
    t.total = 0;
  }
  t.kinds.set(kind, (t.kinds.get(kind) ?? 0) + 1);
  if (++t.total < REFUSAL_THRESHOLD || (t.toldAt && now - t.toldAt < QUIET_MS)) return false;
  t.toldAt = now;
  const what = [...t.kinds].map(([k, n]) => `${n} ${k}`).join(", ");
  const line = `${p.userkey} has had ${t.total} actions refused within a minute (${what}): possibly a modified client.`;
  log(LogCategory.Admin, line);
  messageAdmins(line);
  return true;
}

/** The refusals counted against a player in the current window, by kind */
export function refusalsOf(p: Player): ReadonlyMap<string, number> {
  return tallies.get(p)?.kinds ?? new Map();
}
