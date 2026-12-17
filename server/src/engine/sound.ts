// Who hears a sound and how, from game/sound.dm: how far it carries, the volume it loses past a screen's distance, and
// the air it travels through. The client does the rest with where it is from its ears: the direction and the falloff.
import type { SoundPacket } from "@vmstation/shared";
import type { Atom } from "./atom";
import type { Mob } from "./mob";
import type { Turf } from "./turf";
import { world } from "./world";

/** world.view: how many tiles a sound carries, before its extra range */
export const SOUND_RANGE = 7;
/** The volume lost with each tile past that */
const VOLUME_PER_TILE = 2;
const ONE_ATMOSPHERE = 101.325;
/** SOUND_MINIMUM_PRESSURE: no air thinner than this carries a sound, in kPa */
const SOUND_MINIMUM_PRESSURE = 10;
/** What is still heard without any air by whoever touches the source */
const TOUCHING_FACTOR = 0.15;
/** FALLOFF_SOUNDS: within how many tiles a sound is at its full volume */
export const FALLOFF_SOUNDS = 1;

export interface LocalSoundOptions {
  /** In place of a random pitch, for a sound that varies: a multiplier up to 100 (negative plays it backwards), or Hz */
  frequency?: number;
  /** Within how many tiles the sound is at its full volume; past that it halves with each doubling of the distance */
  falloff?: number;
  channel?: string;
  /** sound(repeat = TRUE) */
  loop?: boolean;
  /** Whether thin air muffles it; it does unless told otherwise */
  pressureAffected?: boolean;
}
export interface SoundOptions extends LocalSoundOptions {
  /** Walls stop it: only those who could hear speech from there do */
  stoppedByWalls?: boolean;
}

/** get_rand_frequency() */
export const randomFrequency = () => 32000 + Math.floor(Math.random() * 23001);

/** playsound_local(): a sound for one mob. It has a place only if it comes from a turf; from anything else, or from
 *  nothing, it's as loud wherever they are */
export function playSoundLocal(M: Mob, source: Atom | null, file: string, volume: number, vary = false, opts: LocalSoundOptions = {}) {
  const p = M.client;
  if (!p || !file) return;
  const pkt: SoundPacket = { file: world.resolveSound(file).replace(/\.(ogg|wav|mid)$/, ""), volume };
  if (vary) {
    if (opts.frequency) pkt.frequency = opts.frequency;
    else pkt.vary = true;
  }
  if (opts.channel) pkt.channel = opts.channel;
  if (opts.loop) pkt.loop = true;
  const T = source?.isTurf() ? M.getTurf() : null;
  if (T) {
    const from = source as Turf;
    const distance = Math.max(Math.abs(T.x - from.x), Math.abs(T.y - from.y));
    pkt.volume -= Math.max(distance - SOUND_RANGE, 0) * VOLUME_PER_TILE;
    if (opts.pressureAffected ?? true) pkt.volume *= pressureFactor(T, from, distance);
    if (pkt.volume <= 0) return;
    pkt.dx = from.x - T.x;
    pkt.dy = from.y - T.y;
    pkt.falloff = opts.falloff || FALLOFF_SOUNDS;
  }
  pkt.volume = Math.min(pkt.volume, 100);
  p.playSoundLocal(pkt);
}

/** sound_to_playing_players(): a sound from nowhere for everyone in the round who can hear */
export function soundToPlayingPlayers(file: string, volume = 100, opts: LocalSoundOptions = {}) {
  for (const p of world.players) if (p.mob && !p.inLobby) playSoundLocal(p.mob, null, file, volume, false, opts);
}

/** How much of a sound gets through the thinner of the air at both ends: none of it in space */
function pressureFactor(hearer: Turf, source: Turf, distance: number): number {
  const pressure = Math.min(world.pressureAt(hearer), world.pressureAt(source));
  const factor = pressure < ONE_ATMOSPHERE ? Math.max((pressure - SOUND_MINIMUM_PRESSURE) / (ONE_ATMOSPHERE - SOUND_MINIMUM_PRESSURE), 0) : 1;
  return distance <= 1 ? Math.max(factor, TOUCHING_FACTOR) : factor;
}
