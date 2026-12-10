// The AI's vocal announcements (VOX). Ported from modules/mob/living/silicon/ai/say.dm and vox_sounds.dm.
// The AI types words from the VOX list; each is played in turn to everyone on its level who can hear.
import path from "node:path";
import { DATA } from "../../config";
import { readJson } from "../../util/json";
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Living } from "../mobs/living";

/** VOX_DELAY: a minute between announcements */
export const VOX_DELAY = 600;

let sounds: Record<string, string> | null = null;
/** GLOB.vox_sounds: word -> sound file (server/data/vm/vox_sounds.json, generated from vox_sounds.dm) */
export function voxSounds(): Record<string, string> {
  if (!sounds) {
    try {
      sounds = readJson(path.join(DATA, "vm", "vox_sounds.json"));
    } catch {
      sounds = {};
    }
  }
  return sounds!;
}

/** play_vox_word(): one word, to everyone on the level who can hear (or to one listener) */
export function playVoxWord(word: string, zLevel: number | null, onlyListener: Mob | null) {
  word = word.toLowerCase();
  const file = voxSounds()[word];
  if (!file) return false;
  const pkt = { file, volume: 100, channel: "vox", wait: true };
  if (onlyListener) {
    onlyListener.client?.sendSound(pkt);
    return true;
  }
  for (const p of world.players) {
    const M = p.mob;
    if (!M || p.inLobby) continue;
    if ((M instanceof Living && M.earDeaf) || !p.prefs.hearAnnouncements) continue;
    if (M.getTurf()?.z === zLevel) p.sendSound(pkt);
  }
  return true;
}
