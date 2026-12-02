// /area - a named zone on the map like "Bar" or "Maintenance". owns power, lights, alarms.
// Areas aren't really "on" the map like other atoms, they're more like a sticker on a bunch of turfs
import { Atom } from "./atom";
import type { Turf } from "./turf";

export const POWER_EQUIP = "equip";
export const POWER_LIGHT = "light";
export const POWER_ENVIRON = "environ";
export type PowerChannel = typeof POWER_EQUIP | typeof POWER_LIGHT | typeof POWER_ENVIRON;

export class Area extends Atom {
  override type = "/area";

  turfs: Turf[] = [];
  /** Does stuff in here need an APC to work */
  requiresPower = true;
  /** Always lit, like space and centcom */
  dynamicLighting = 1;
  /** Power channels. The APC flips these */
  powerEquip = true;
  powerLight = true;
  powerEnviron = true;
  /** Usage this tick per channel, the APC reads it */
  usedEquip = 0;
  usedLight = 0;
  usedEnviron = 0;
  /** The apc running this area (if any) */
  apc: Atom | null = null;
  fireAlarm = false;
  /** Shown on alert consoles: the atmos alarm is at danger level 2 */
  atmosAlarm = false;
  /** atmosalm: the area's atmos danger level, 0 to 2 */
  atmosalm = 0;
  /** air_vent_names/air_scrub_names (id_tag -> name) and the last status each sent; all air alarms in an area share them */
  airVentNames = new Map<string, string>();
  airScrubNames = new Map<string, string>();
  airVentInfo = new Map<string, Record<string, unknown>>();
  airScrubInfo = new Map<string, Record<string, unknown>>();
  /** Whether to play ambience. List of sound files */
  ambientsounds: string[] | null = null;
  /** Blocks teleports */
  noteleport = false;
  /** mood_bonus / mood_message: a mood event for being here (the chapel, the bar...) */
  moodBonus = 0;
  /** the xenobiology console's camera eye may roam here (slime pens off the main lab) */
  xenobiologyCompatible = false;
  moodMessage = "";
  /** Is this outdoors-ish (space, lavaland) */
  outdoors = false;
  /** Valid territory for gang spraypainting, blob, etc */
  validTerritory = true;
  hasGravity = 1;
  /** Lights switch state, flipped by light switches */
  lightswitch = true;

  powered(chan: PowerChannel): boolean {
    if (!this.requiresPower) return true;
    if (chan === POWER_EQUIP) return this.powerEquip;
    if (chan === POWER_LIGHT) return this.powerLight;
    return this.powerEnviron;
  }

  usePower(amount: number, chan: PowerChannel) {
    if (chan === POWER_EQUIP) this.usedEquip += amount;
    else if (chan === POWER_LIGHT) this.usedLight += amount;
    else this.usedEnviron += amount;
  }

  /** atmosalert(): set the atmos danger level; true if it changed */
  atmosalert(dangerLevel: number, _source: Atom | null): boolean {
    if (dangerLevel === this.atmosalm) return false;
    this.atmosalm = dangerLevel;
    this.atmosAlarm = dangerLevel === 2;
    return true;
  }

  /** The apc toggled something. Tell all the machines in here */
  powerChange() {
    for (const t of this.turfs) for (const c of t.contents) (c as any).powerChange?.();
  }
}
