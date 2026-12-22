// What flying is like for those aboard (a departure, docs/2026-12-21-frontier.md): the roar of a lift-off and of an
// atmosphere on the way down, a card across the view that says where they have come to, and now and then some music
// for the long dark between. It watches the ships once a second rather than being told, so whatever moves one will do.
import { world } from "../../engine/world";
import type { Player } from "../../net/player";
import { PLANETS } from "../overmap/planets";
import { inSpace, sectorOfLevel, type Sector } from "../overmap/overmap";
import { ShuttleMode } from "../shuttle/shuttle";
import { pick } from "../util";
import { FACTIONS } from "./factions";
import { aboard, shakeShip, stateAboard, states, type ShipState } from "./systems";

const DIR = "sound/vm/space/";
const DRIFT = ["drift_1", "drift_2", "drift_3"];
const BATTLE = ["battle_1", "battle_2"];
/** The least time from the start of one piece to the start of the next, in the same place and in another */
const MUSIC_GAP = 5 * 600;
const MOVE_GAP = 900;
/** Red alert goes on being played for */
const BATTLE_GAP = 1100;

/** What a ship was doing a second ago */
const last = new WeakMap<ShipState, { mode: ShuttleMode; space: boolean }>();
const heard = new WeakMap<Player, { at: number; tune: string; where: string }>();

/** A title across the view for a few seconds */
export function showCard(p: Player | null | undefined, title: string, text: string, color: string, duration = 5500) {
  p?.sendFx({ kind: "card", title, text, color, duration });
}
/** A line about each place, for whoever steps off the ramp */
const LINES: Record<string, string> = {
  candlewick: "The only port in the Reach. Guns are kept cold here.",
  verdance: "Green, warm and spoken for.",
  isenmark: "It is minus twenty-eight. Shut the door.",
  vesper: "Violet, still, and not to be breathed.",
  saffra: "Walk without rhythm.",
  lavaland: "Mind the ground. It minds you.",
  merrow: "All of it is sea, and some of it is listening.",
  gloam: "The only light is what grows here.",
  vane: "There is no ground. Hold the rail.",
  carrow: "No air. No sound. Somebody left the lamp.",
  drift: "Whoever they were, they aren't using it now.",
  station13: "The lights are on. Nobody is home.",
  vigil: "Nobody has relieved the watch. The watch is still kept.",
};
/** What the card says of a place */
function placeCard(s: Sector): { title: string; text: string; color: string } {
  return { title: s.name, text: LINES[s.id] ?? "", color: PLANETS.find((x) => x.id === s.id)?.color ?? s.color ?? "#ffb84a" };
}

function playAboard(st: ShipState, file: string, volume: number) {
  for (const M of aboard(st)) M.client?.playSoundLocal({ file, volume });
}

export function tickFlight() {
  for (const st of states.values()) {
    const sh = st.S.shuttle;
    const now = { mode: sh.mode, space: inSpace(st.S) };
    const was = last.get(st);
    last.set(st, now);
    if (!was) continue;
    if (now.mode === ShuttleMode.Igniting && was.mode !== ShuttleMode.Igniting) {
      playAboard(st, "sound/vm/space/lift_off", 60);
      shakeShip(st, 0.6, 2500);
    }
    const going = sh.destination ? st.S.autopilot?.sector : null;
    if (now.space && now.mode === ShuttleMode.Call && was.mode !== ShuttleMode.Call) {
      const over = PLANETS.some((P) => sh.destination?.startsWith(`${P.id}_`) || going === P.id);
      if (over) {
        playAboard(st, "sound/vm/space/atmosphere_entry", 55);
        shakeShip(st, 0.4, 4000);
      }
    }
    if (was.space && !now.space) {
      const s = sectorOfLevel(sh.z);
      if (s) for (const M of aboard(st)) {
        const c = placeCard(s);
        showCard(M.client, c.title, c.text, c.color);
      }
    }
  }
  for (const p of world.players) playMusic(p);
}

/** What there is to hear where somebody is: a fight, the dark, the port, or the world they stand on */
function tunesFor(p: Player): { where: string; tunes: string[] } | null {
  const M = p.mob;
  if (!M || p.inLobby) return null;
  const st = stateAboard(M);
  if (st?.alert) return { where: "battle", tunes: BATTLE };
  if (st && inSpace(st.S)) return { where: "drift", tunes: DRIFT };
  const s = sectorOfLevel(M.z);
  if (!s) return null;
  if (s.id === "candlewick") return { where: s.id, tunes: ["port_candlewick"] };
  return s.kind === "planet" || s.id === "vigil" ? { where: s.id, tunes: [`world_${s.id}`] } : null;
}
function playMusic(p: Player) {
  if (!p.connected || !p.prefs.hearAmbience) return;
  const now = tunesFor(p);
  const h = heard.get(p);
  // A fight's music stops when the fight does
  if (h?.where === "battle" && now?.where !== "battle") {
    heard.set(p, { ...h, where: "", at: world.time - MUSIC_GAP + 300 });
    return p.sendSound({ file: "", volume: 0, channel: "ambience", stop: true });
  }
  if (!now) return;
  const gap = now.where === "battle" ? (h?.where === "battle" ? BATTLE_GAP : 0) : h?.where === now.where || h?.where === "" ? MUSIC_GAP : MOVE_GAP;
  if (h && world.time - h.at < gap) return;
  const tune = pick(now.tunes.length > 1 ? now.tunes.filter((m) => m !== h?.tune) : now.tunes);
  heard.set(p, { at: world.time, tune, where: now.where });
  p.sendSound({ file: `${DIR}${tune}`, volume: now.where === "battle" ? 34 : 30, channel: "ambience" });
}

/** A new hand aboard: their faction's few notes, and the name of the ship */
export function welcomeAboard(p: Player | null, faction: keyof typeof FACTIONS, ship: string, title: string) {
  if (!p) return;
  const F = FACTIONS[faction];
  p.sendSound({ file: `sound/vm/space/stinger_${faction}`, volume: 60 });
  showCard(p, ship, `${title}. ${F.motto}`, F.color, 8000);
}
