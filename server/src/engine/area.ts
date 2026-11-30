// /area - a named zone on the map like "Bar" or "Maintenance". owns power, lights, alarms.
// areas aren't really "on" the map like other atoms, they're more like a sticker on a bunch of turfs
import { Atom } from "./atom";
import type { Turf } from "./turf";

export const POWER_EQUIP = "equip";
export const POWER_LIGHT = "light";
export const POWER_ENVIRON = "environ";
export type PowerChannel = typeof POWER_EQUIP | typeof POWER_LIGHT | typeof POWER_ENVIRON;

export class Area extends Atom {
  override type = "/area";

  turfs: Turf[] = [];
  /** does stuff in here need an APC to work */
  requiresPower = true;
  /** always lit, like space and centcom */
  dynamicLighting = 1;
  /** power channels. the APC flips these */
  powerEquip = true;
  powerLight = true;
  powerEnviron = true;
  /** usage this tick per channel, the APC reads it */
  usedEquip = 0;
  usedLight = 0;
  usedEnviron = 0;
  /** the apc running this area (if any) */
  apc: Atom | null = null;
  fireAlarm = false;
  atmosAlarm = false;
  /** whether to play ambience. list of sound files */
  ambientsounds: string[] | null = null;
  /** blocks teleports */
  noteleport = false;
  /** is this outdoors-ish (space, lavaland) */
  outdoors = false;
  /** valid territory for gang spraypainting, blob, etc */
  validTerritory = true;
  hasGravity = 1;
  /** lights switch state, flipped by light switches */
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

  /** the apc toggled something. tell all the machines in here */
  powerChange() {
    for (const t of this.turfs) for (const c of t.contents) (c as any).powerChange?.();
  }
}
