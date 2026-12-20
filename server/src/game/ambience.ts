// Lobby title music and ambience, ported from the original:
//  - SSticker login_music + client/playtitlemusic(): one title track per round, played in the lobby
//    on CHANNEL_LOBBYMUSIC and stopped when you leave the lobby
//  - area/Entered(): the looping ship hum (CHANNEL_BUZZ) the first time you enter an area, then a 35%
//    chance of one of the area's ambientsounds (CHANNEL_AMBIENCE), at most once a minute
// the client has toggles for both kinds of ambience (the original SOUND_AMBIENCE / SOUND_SHIP_AMBIENCE prefs)
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import { Mob } from "../engine/mob";
import type { Player } from "../net/player";
import { Living } from "./mobs/living";
import { stringsFile } from "./strings";
import { pick, prob } from "./util";

const strip = (f: string) => f.replace(/\.(ogg|wav)$/, "");

/** Original SSticker.login_music, picked once per round from strings/round_start_sounds.txt */
export let loginMusic = "";
export function pickLoginMusic() {
  const music = stringsFile("round_start_sounds.txt").filter((x) => /\.(ogg|wav)$/i.test(x));
  loginMusic = music.length ? pick(music) : "";
  return loginMusic;
}

/** SSticker.login_music = ...: a title track chosen by something else (April Fools' Day) */
export function setLoginMusic(music: string) {
  loginMusic = music;
}

/** Original client/playtitlemusic() */
export function playTitleMusic(p: Player, volume = 85) {
  if (!loginMusic) pickLoginMusic();
  if (loginMusic && p.prefs.lobbyMusic) p.sendSound({ file: strip(loginMusic), volume, channel: "lobby", loop: false });
}
/** toggle_ship_ambience: the hum stopped, to start again on entering an area (client.ambience_playing = 0) */
export function stopShipHum(p: Player) {
  shipHum.delete(p);
  p.sendSound({ file: "", volume: 0, channel: "buzz", stop: true });
}
export function stopTitleMusic(p: Player) {
  p.sendSound({ file: "", volume: 0, channel: "lobby", stop: true });
}

// Per client state, like client.ambience_playing and client.played
const shipHum = new WeakSet<Player>();
const playedUntil = new WeakMap<Player, number>();

/** Original area/Entered for a living mob with a client */
export function enteredArea(m: Living, oldLoc: Atom | null) {
  const p = m.client;
  if (!p?.connected) return;
  const area = m.getTurf()?.area;
  if (!area || oldLoc?.getTurf()?.area === area) return;
  startShipHum(p);
  if (!p.prefs.hearAmbience) return;
  const sounds = area.ambientsounds;
  if (!sounds?.length || !prob(35)) return;
  // client.played, reset by a timer a minute later
  if ((playedUntil.get(p) ?? 0) > world.time) return;
  p.sendSound({ file: strip(pick(sounds)), volume: 25, channel: "ambience" });
  playedUntil.set(p, world.time + 60000);
}

/** The ship hum, if this client isn't hearing it yet (client.ambience_playing) */
function startShipHum(p: Player) {
  if (shipHum.has(p) || !p.prefs.hearShipAmbience) return;
  shipHum.add(p);
  p.sendSound({ file: "sound/ambience/shipambience", volume: 35, channel: "buzz", loop: true });
}

// Spawning in places you in an area before your client is attached, so area/Entered never saw you: start the hum
// as you take control of a living body, like it would for anyone walking in
world.events.on("mobLogin", (m: Mob, p: Player) => {
  if (m instanceof Living && p.connected) startShipHum(p);
});

world.events.on("mobMoved", (m: Mob, old: Atom | null) => {
  if (m instanceof Living && m.client) enteredArea(m, old);
});
// A fresh connection has no sounds playing: lobby players get the title music, everyone gets the hum back on their next area change
world.events.on("playerConnected", (p: Player) => {
  shipHum.delete(p);
  playedUntil.delete(p);
  if (p.inLobby && !p.mob) playTitleMusic(p);
});
world.events.on("enterLobby", (p: Player) => {
  stopShipHum(p);
  playTitleMusic(p);
});
// Original new_player close_spawn_windows(): leaving the lobby stops the title music
world.events.on("leftLobby", (p: Player) => stopTitleMusic(p));
world.events.on("roundStart", () => {
  // Original SSticker setup: SEND_SOUND(world, sound('sound/ai/welcome.ogg'))
  for (const p of world.players) p.sendSound({ file: "sound/ai/welcome", volume: 100 });
});
