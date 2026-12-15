// Who among the dead gets what: CHAT_GHOSTEARS, CHAT_GHOSTSIGHT and the other ghost chat toggles
import { Stat, type Mob } from "../engine/mob";
import { world } from "../engine/world";

/** The dead with a chat toggle on (CHAT_GHOSTEARS and friends): they get it from anywhere. Skips `except` */
export function deadWith(pref: "ghostEars" | "ghostSight" | "ghostWhispers" | "ghostRadio" | "ghostPda", except: Iterable<Mob> = []): Mob[] {
  const skip = new Set(except);
  const out: Mob[] = [];
  for (const p of world.players) {
    const m = p.mob;
    if (!m || m.stat !== Stat.Dead || skip.has(m) || p.prefs[pref] === false) continue;
    out.push(m);
  }
  return out;
}
