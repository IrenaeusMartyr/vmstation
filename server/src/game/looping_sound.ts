// /datum/looping_sound (datums/looping_sounds): a sound played over and over from some atoms (or straight to them),
// with an optional start and end sound. The sounds, lengths and volume of each kind come from the typetree.
import { Datum, TimerFlag, deltimer, type TimerId } from "../engine/datum";
import type { Atom } from "../engine/atom";
import { Area } from "../engine/area";
import type { Mob } from "../engine/mob";
import { world } from "../engine/world";
import { resolvedVars } from "../engine/typetree";
import { prob, rand } from "./util";
import { RAD_BACKGROUND_RADIATION } from "./radiation";

/** A sound list as the typetree spells it: a file, or weighted entries that may themselves be lists */
type SoundList = string | WeightedSounds;
type WeightedSounds = [SoundList, number][];

/**
 * A DM list() expression of sound files, as the typetree keeps it raw: `list('a.ogg'=1, list(...), ...)`. Weights
 * default to 1; a file listed twice is one entry, as in an associative list.
 */
function parseSoundList(raw: string): SoundList | null {
  let i = 0;
  const skip = () => {
    while (i < raw.length && /\s/.test(raw[i])) i++;
  };
  const value = (): SoundList | null => {
    skip();
    if (raw.startsWith("list(", i)) {
      i += 5;
      const entries: WeightedSounds = [];
      for (;;) {
        skip();
        if (i >= raw.length) break;
        if (raw[i] === ")") {
          i++;
          break;
        }
        const v = value();
        skip();
        let weight = 1;
        if (raw[i] === "=") {
          i++;
          skip();
          const m = /^-?\d+(\.\d+)?/.exec(raw.slice(i));
          weight = m ? Number(m[0]) : 1;
          i += m ? m[0].length : 0;
          skip();
        }
        if (raw[i] === ",") i++;
        if (v === null) continue;
        const same = typeof v === "string" ? entries.find(([k]) => k === v) : undefined;
        if (same) same[1] = weight;
        else entries.push([v, weight]);
      }
      return entries;
    }
    const q = raw[i];
    if (q === "'" || q === '"') {
      const end = raw.indexOf(q, i + 1);
      const s = raw.slice(i + 1, end);
      i = end + 1;
      return s;
    }
    i++;
    return null;
  };
  return value();
}

function soundListOf(v: unknown): SoundList | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string").map((x): [SoundList, number] => [x, 1]);
  const raw = (v as { $raw?: unknown } | null)?.$raw;
  return typeof raw === "string" ? parseSoundList(raw) : null;
}

/** pickweight() */
function pickWeighted(entries: WeightedSounds): SoundList | null {
  const total = entries.reduce((a, [, w]) => a + (w || 1), 0);
  let r = rand(1, total);
  for (const [k, w] of entries) {
    r -= w || 1;
    if (r <= 0) return k;
  }
  return null;
}

export class LoopingSound extends Datum {
  outputAtoms: Atom[];
  midSounds: SoundList | null;
  midLength: number;
  startSound: string | null;
  startLength: number;
  endSound: string | null;
  chance: number;
  volume: number;
  maxLoops: number;
  direct: boolean;
  extraRange: number;
  /** Straight sounds take turns on these channels, so that what's playing can be stopped for someone */
  channels: string[] = [];
  /** Straight to an area, only those on these z-levels hear it (a storm's areas, some of which go on to other levels) */
  zLevels: number[] | null = null;
  private played = 0;
  private timerid: TimerId | null = null;

  /** New(): the kind's vars from the typetree, then start at once if asked */
  constructor(path: string, outputAtoms: Atom[] = [], startImmediately = false, direct = false) {
    super();
    this.type = path;
    const v = resolvedVars(path);
    this.midSounds = soundListOf(v.midSounds);
    this.midLength = Number(v.midLength) || 0;
    this.startSound = typeof v.startSound === "string" ? v.startSound : null;
    this.startLength = Number(v.startLength) || 0;
    this.endSound = typeof v.endSound === "string" ? v.endSound : null;
    this.chance = Number(v.chance) || 0;
    this.volume = v.volume === undefined ? 100 : Number(v.volume);
    this.maxLoops = Number(v.maxLoops) || 0;
    this.extraRange = Number(v.extraRange) || 0;
    this.outputAtoms = outputAtoms;
    this.direct = direct;
    if (!this.midSounds) return;
    if (startImmediately) this.start();
  }

  override destroy() {
    this.stop();
    this.outputAtoms = [];
    super.destroy();
  }

  start(addThing: Atom | null = null) {
    if (addThing && !this.outputAtoms.includes(addThing)) this.outputAtoms.push(addThing);
    if (this.timerid) return;
    this.onStart();
  }

  stop(removeThing: Atom | null = null) {
    if (removeThing) this.outputAtoms = this.outputAtoms.filter((a) => a !== removeThing);
    if (!this.timerid) return;
    this.onStop();
    deltimer(this.timerid);
    this.timerid = null;
  }

  /** sound_loop() */
  private soundLoop(starttime: number) {
    if (this.maxLoops && world.time >= starttime + this.midLength * this.maxLoops) {
      this.stop();
      return;
    }
    if (!this.chance || prob(this.chance)) this.play(this.getSound(starttime));
    if (!this.timerid) this.timerid = this.addTimer(() => this.soundLoop(world.time), this.midLength, TimerFlag.ClientTime | TimerFlag.Stoppable | TimerFlag.Loop);
  }

  /** play(): from each atom, or straight to each (a mob's client) */
  protected play(soundfile: string | null) {
    if (!soundfile) return;
    const channel = this.channels.length ? this.channels[this.played++ % this.channels.length] : undefined;
    for (const thing of this.outputAtoms) {
      // SEND_SOUND to an area reaches everyone in it
      if (this.direct && thing instanceof Area) {
        for (const p of world.players) {
          const t = p.mob?.getTurf();
          if (t?.area !== thing || (this.zLevels && !this.zLevels.includes(t.z))) continue;
          p.sendSound({ file: soundfile.replace(/\.ogg$/, ""), volume: this.volume, channel });
          this.onHeard(p);
        }
      } else if (this.direct) (thing as Mob).client?.sendSound({ file: soundfile.replace(/\.ogg$/, ""), volume: this.volume });
      else thing.playSound(soundfile, this.volume, !!this.extraRange);
    }
  }

  /** Someone in one of our areas was sent a sound */
  onHeard: (p: import("../net/player").Player) => void = () => {};

  /** get_sound(): a file from the list, picking by weight down through any nested lists */
  protected getSound(_starttime: number, midSounds: SoundList | null = this.midSounds): string | null {
    let s = midSounds;
    while (s !== null && typeof s !== "string") s = pickWeighted(s);
    return s;
  }

  protected onStart() {
    let startWait = 0;
    if (this.startSound) {
      this.play(this.startSound);
      startWait = this.startLength;
    }
    this.addTimer(() => this.soundLoop(world.time), startWait, TimerFlag.ClientTime);
  }

  protected onStop() {
    if (this.endSound) this.play(this.endSound);
  }
}

/** RAD_GEIGER_*: the clicking speeds up with the dose */
const RAD_GEIGER_LOW = 100;
const RAD_GEIGER_MEDIUM = 500;
const RAD_GEIGER_HIGH = 1000;

/** /datum/looping_sound/geiger: the clicks for the last radiation measured */
export class GeigerSound extends LoopingSound {
  lastRadiation = 0;
  constructor(outputAtoms: Atom[] = [], startImmediately = false, direct = false) {
    super("/datum/looping_sound/geiger", outputAtoms, startImmediately, direct);
  }
  protected override getSound(starttime: number): string | null {
    const r = this.lastRadiation;
    const list = Array.isArray(this.midSounds) ? this.midSounds : [];
    let danger: number;
    if (r >= RAD_BACKGROUND_RADIATION && r <= RAD_GEIGER_LOW) danger = 1;
    else if (r >= RAD_GEIGER_LOW && r <= RAD_GEIGER_MEDIUM) danger = 2;
    else if (r >= RAD_GEIGER_MEDIUM && r <= RAD_GEIGER_HIGH) danger = 3;
    else if (r >= RAD_GEIGER_HIGH) danger = 4;
    else return null;
    return super.getSound(starttime, list[danger - 1]?.[0] ?? null);
  }
  override stop(removeThing: Atom | null = null) {
    super.stop(removeThing);
    this.lastRadiation = 0;
  }
}
