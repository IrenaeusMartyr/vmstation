// Cinematics, from code/datums/cinematic.dm. A full-view sequence of station_explosion.dmi states (the nuke going
// off, the station being corrupted by Nar'Sie...) shown to everyone or to a few watchers, with its sounds, and a
// callback in the middle for whatever actually happens (the real explosion, the round ending). While one is playing
// the watchers can't move.
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";

interface Step {
  state: string;
  /** How long this step lasts before the next one */
  ms: number;
  /** flick(): play the state's animation once over the step, rather than showing its first frame */
  flick?: boolean;
  /** cinematic_sound() at the start of the step */
  sound?: string;
  /** special(): the callback fires at the start of the step */
  special?: boolean;
}
interface CinematicDef {
  steps: Step[];
  /** cleanup_time: how long the last screen stays up, in deciseconds */
  cleanup: number;
}

const BOOM = "sound/effects/explosion_distant";
const CINEMATICS: Record<string, CinematicDef> = {
  nuke_win: { cleanup: 300, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "station_explode_fade_red", ms: 2700, flick: true, sound: BOOM, special: true }, { state: "summary_nukewin", ms: 0 }] },
  nuke_miss: { cleanup: 300, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "station_intact_fade_red", ms: 1000, flick: true, sound: BOOM, special: true }, { state: "summary_nukefail", ms: 0 }] },
  // Also used for the blob
  selfdestruct: { cleanup: 300, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "station_explode_fade_red", ms: 2700, flick: true, sound: BOOM, special: true }, { state: "summary_selfdes", ms: 0 }] },
  selfdestruct_miss: { cleanup: 300, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "station_intact", ms: 0, sound: BOOM, special: true }] },
  malf: { cleanup: 300, steps: [{ state: "intro_malf", ms: 7600, flick: true }, { state: "station_explode_fade_red", ms: 2700, flick: true, sound: BOOM, special: true }, { state: "summary_malf", ms: 0 }] },
  cult: { cleanup: 300, steps: [{ state: "intro_cult", ms: 2500, flick: true }, { state: "intro_cult", ms: 2800, sound: "sound/magic/enter_blood" }, { state: "intro_cult", ms: 2000, sound: "sound/machines/terminal_off" }, { state: "station_corrupted", ms: 7000, flick: true, sound: "sound/effects/ghost" }, { state: "station_corrupted", ms: 0, special: true }] },
  cult_nuke: { cleanup: 300, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "station_explode_fade_red", ms: 2700, flick: true, sound: BOOM, special: true }, { state: "summary_cult", ms: 0 }] },
  annihilation: { cleanup: 300, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "station_explode_fade_red", ms: 2700, flick: true, sound: BOOM, special: true }, { state: "summary_totala", ms: 0 }] },
  fake: { cleanup: 100, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "summary_selfdes", ms: 0, flick: true, sound: "sound/items/bikehorn", special: true }] },
  no_core: { cleanup: 100, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "station_intact", ms: 10000, sound: "sound/ambience/signal" }] },
  nuke_far: { cleanup: 0, steps: [{ state: "station_intact", ms: 0, sound: BOOM, special: true }] },
  clownop: { cleanup: 100, steps: [{ state: "intro_nuke", ms: 3500, flick: true }, { state: "summary_selfdes", ms: 0, flick: true, sound: "sound/items/airhorn", special: true }] },
};

/** subtypesof(/datum/cinematic), by id */
export const cinematicIds = (): string[] => Object.keys(CINEMATICS);

let playing: { global: boolean } | null = null;
/** Mobs held still while a cinematic plays (notransform) */
export const cinematicLocked = new Set<Mob>();

/** Cinematic(): play it to everyone ("world") or to a list of watchers. Resolves when it's over */
export function playCinematic(id: string, watchers: Mob[] | "world", special?: () => void): Promise<void> {
  const def = CINEMATICS[id];
  if (!def) return Promise.resolve();
  const global = watchers === "world";
  // Can't play two global or local cinematics at the same time
  if (playing && (playing.global || !global)) return Promise.resolve();
  const me = { global };
  playing = me;
  const who = global ? [...world.mobs] : watchers;
  // nuke_far shows nothing on screen, it's just the boom
  const visible = def.steps.some((s) => s.ms > 0) || def.cleanup > 0;
  for (const m of who) {
    cinematicLocked.add(m);
    if (visible) m.client?.sendFx({ kind: "cinematic", icon: "icons/effects/station_explosion", steps: def.steps.map((s) => ({ state: s.state, ms: s.ms, flick: s.flick })), duration: def.cleanup * 100 });
  }
  let at = 0;
  for (const s of def.steps) {
    const when = at;
    if (s.sound) setTimeout(() => {
      for (const m of global ? world.mobs : who) m.client?.sendSound({ file: s.sound!, volume: 100 });
    }, when);
    if (s.special && special) setTimeout(special, when);
    at += s.ms;
  }
  return new Promise((resolve) => {
    setTimeout(() => {
      for (const m of who) cinematicLocked.delete(m);
      if (playing === me) playing = null;
      resolve();
    }, at + def.cleanup * 100);
  });
}

// notransform: no walking about mid-cinematic
world.events.on("preMove", (m: Mob, _dir: number, pre: { blocked: boolean }) => {
  if (cinematicLocked.has(m)) pre.blocked = true;
});
