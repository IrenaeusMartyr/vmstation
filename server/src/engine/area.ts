// /area - a named zone on the map like "Bar" or "Maintenance". owns power, lights, alarms.
// Areas aren't really "on" the map like other atoms, they're more like a sticker on a bunch of turfs
import { Atom } from "./atom";
import { world } from "./world";
import type { Turf } from "./turf";

export const POWER_EQUIP = "equip";
export const POWER_LIGHT = "light";
export const POWER_ENVIRON = "environ";
export type PowerChannel = typeof POWER_EQUIP | typeof POWER_LIGHT | typeof POWER_ENVIRON;
/** The usage() channels beyond the three power channels (the original TOTAL and STATIC_* defines) */
export const POWER_TOTAL = "total";
export const POWER_STATIC_EQUIP = "static_equip";
export const POWER_STATIC_LIGHT = "static_light";
export const POWER_STATIC_ENVIRON = "static_environ";
export type StaticPowerChannel = typeof POWER_STATIC_EQUIP | typeof POWER_STATIC_LIGHT | typeof POWER_STATIC_ENVIRON;
export type UsageChannel = PowerChannel | StaticPowerChannel | typeof POWER_TOTAL;

export class Area extends Atom {
  override type = "/area";

  turfs: Turf[] = [];
  /** Does stuff in here need an APC to work */
  requiresPower = true;
  /** Never powered, whatever the channels say (space, the asteroid, lavaland) */
  alwaysUnpowered = false;
  /** poweralm: false while the area's APC is reporting a power alarm */
  poweralm = true;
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
  /** Constant loads added with addStaticPower() (lights), counted on top of the per-tick usage */
  staticEquip = 0;
  staticLight = 0;
  staticEnviron = 0;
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
  /** blob_allowed: blobs here count towards critical mass, and the blob may be placed and relocated here */
  blobAllowed = true;
  /** Valid territory for gang spraypainting, blob, etc */
  validTerritory = true;
  hasGravity = 1;
  /** Lights switch state, flipped by light switches */
  lightswitch = true;

  /** powered(): whether the area has power on a channel (or doesn't need it) */
  powered(chan: PowerChannel): boolean {
    if (!this.requiresPower) return true;
    if (this.alwaysUnpowered) return false;
    if (chan === POWER_EQUIP) return this.powerEquip;
    if (chan === POWER_LIGHT) return this.powerLight;
    if (chan === POWER_ENVIRON) return this.powerEnviron;
    return false;
  }

  /** use_power(): add to this tick's usage on a channel */
  usePower(amount: number, chan: PowerChannel) {
    if (chan === POWER_EQUIP) this.usedEquip += amount;
    else if (chan === POWER_LIGHT) this.usedLight += amount;
    else if (chan === POWER_ENVIRON) this.usedEnviron += amount;
  }

  /** usage(): the power used on a channel this tick */
  usage(chan: UsageChannel): number {
    switch (chan) {
      case POWER_LIGHT: return this.usedLight;
      case POWER_EQUIP: return this.usedEquip;
      case POWER_ENVIRON: return this.usedEnviron;
      case POWER_TOTAL: return this.usedLight + this.usedEquip + this.usedEnviron;
      case POWER_STATIC_EQUIP: return this.staticEquip;
      case POWER_STATIC_LIGHT: return this.staticLight;
      case POWER_STATIC_ENVIRON: return this.staticEnviron;
    }
    return 0;
  }

  /** addStaticPower(): a constant load on one of the static channels */
  addStaticPower(value: number, chan: StaticPowerChannel) {
    if (chan === POWER_STATIC_EQUIP) this.staticEquip += value;
    else if (chan === POWER_STATIC_LIGHT) this.staticLight += value;
    else if (chan === POWER_STATIC_ENVIRON) this.staticEnviron += value;
  }

  /** clear_usage() */
  clearUsage() {
    this.usedEquip = 0;
    this.usedLight = 0;
    this.usedEnviron = 0;
  }

  /** poweralert(): raise (state 0) or clear (state 1) the area's Power alarm for silicons and alert consoles */
  poweralert(state: boolean, source: Atom | null) {
    if (state === this.poweralm) return;
    this.poweralm = state;
    if (!source) return;
    if (state) world.events.emit("alarmCancelled", "Power", this, source);
    else world.events.emit("alarmTriggered", "Power", this, source);
  }

  /** atmosalert(): set the atmos danger level; true if it changed */
  atmosalert(dangerLevel: number, source: Atom | null): boolean {
    if (dangerLevel === this.atmosalm) return false;
    // Silicons, alert consoles and alarm monitor programs get an Atmosphere alarm at danger level 2
    if (dangerLevel === 2) world.events.emit("alarmTriggered", "Atmosphere", this, source);
    else if (this.atmosalm === 2) world.events.emit("alarmCancelled", "Atmosphere", this, source);
    this.atmosalm = dangerLevel;
    this.atmosAlarm = dangerLevel === 2;
    return true;
  }

  /** The apc toggled something. Tell all the machines in here */
  powerChange() {
    for (const t of this.turfs) for (const c of t.contents) (c as any).powerChange?.();
  }
}

let stationAreaTypes: Set<string> | null = null;
/** GLOB.the_station_areas (SSmapping.generate_station_area_list()): every unique area type on the station level */
export function theStationAreas(): Set<string> {
  if (stationAreaTypes) return stationAreaTypes;
  const out = new Set<string>();
  const blacklist = ["/area/space", "/area/mine", "/area/ruin", "/area/asteroid/nearstation"];
  for (const A of world.areas.values()) {
    if (blacklist.some((b) => A.type === b || A.type.startsWith(`${b}/`))) continue;
    const picked = A.turfs[0];
    if (picked && picked.z === world.stationZ) out.add(A.type);
  }
  if (world.areas.size) stationAreaTypes = out;
  return out;
}

/** GLOB.teleportlocs: every station area that isn't a shuttle or protected from teleports, by name */
export function teleportLocs(): Map<string, Area> {
  const out = new Map<string, Area>();
  const stationZ = new Set(world.levelsWithTrait("station").map((l) => l.z));
  for (const A of world.areas.values()) {
    if (A.isType("/area/shuttle") || A.noteleport || !A.turfs.length || !stationZ.has(A.turfs[0].z)) continue;
    if (!out.has(A.name)) out.set(A.name, A);
  }
  return new Map([...out].sort((a, b) => a[0].localeCompare(b[0])));
}
