// Weather. Ported from datums/weather and controllers/subsystem/weather.dm.
//
// A weather type picks the areas it covers on the levels it runs on, then goes through four stages: a telegraph
// (a warning and a light overlay), the main event (everyone caught in it gets hurt), a wind-down, and the end. Ash
// storms (or the odd harmless emberfall) sweep lavaland's surface every five to ten minutes; radiation storms come
// with their random event; "the floor is lava" is a wizard's doing. Snow storms and acid rain exist for away missions
// that want them. Players see the weather as a tint on their view while their area is in it
import { MovementType } from "../engine/movable";
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import { Stat } from "../engine/mob";
import type { Area } from "../engine/area";
import { Trait } from "../engine/traits";
import { Subsystem, Master } from "../controllers/master";
import { Living } from "./mobs/living";
import { Human } from "./mobs/human";
import { priorityAnnounce } from "./announce";
import { easyRandmut, randmuti, domutcheck } from "./genetics/dna";
import { POSITIVE, NEGATIVE, MINOR_NEGATIVE } from "./genetics/mutation";
import { registerEvent } from "./events/events";
import { RoundEvent } from "./events/round_event";
import { prob, rand } from "./util";
import { log, LogCategory } from "../log";

export const enum Stage { Startup = 1, Main = 2, WindDown = 3, End = 4 }

export interface WeatherType {
  id: string;
  name: string;
  telegraphMessage: string;
  telegraphDuration: number;
  telegraphSound?: string;
  telegraphOverlay?: string;
  weatherMessage: string;
  durationLower: number;
  durationUpper: number;
  weatherSound?: string;
  weatherOverlay?: string;
  endMessage: string;
  endDuration: number;
  endSound?: string;
  endOverlay?: string;
  /** Area type it covers, and areas it never touches */
  areaType: string;
  protectedAreas?: string[];
  /** "station", "mining", "away" */
  targetTrait: string;
  immunityType: string;
  /** Weight for random weather on its levels; 0 never happens on its own */
  probability: number;
  aesthetic?: boolean;
  act?(l: Living, w: Weather): void;
  onTelegraph?(w: Weather): void;
  onEnd?(w: Weather): void;
}

export class Weather {
  stage = Stage.End;
  areas = new Set<Area>();
  duration = 0;
  /** next_hit_time: when the telegraphed weather arrives (ms) */
  nextHitTime = 0;
  constructor(public t: WeatherType, public levels: number[]) {}
  /** telegraph(): pick the areas, warn everyone on the level */
  telegraph() {
    if (this.stage === Stage.Startup) return;
    this.stage = Stage.Startup;
    for (const a of world.areas.values()) {
      if (!a.isType(this.t.areaType) || (this.t.protectedAreas ?? []).some((p) => a.isType(p))) continue;
      if (a.turfs.some((t) => this.levels.includes(t.z))) this.areas.add(a);
    }
    this.duration = rand(this.t.durationLower, this.t.durationUpper);
    this.nextHitTime = Date.now() + this.t.telegraphDuration * SSweather.dsToMs;
    SSweather.active.add(this);
    this.tell(this.t.telegraphMessage, this.t.telegraphSound);
    this.t.onTelegraph?.(this);
    this.refreshHuds();
    log(LogCategory.Game, `weather: ${this.t.name} on z${this.levels.join(",")}`);
    setTimeout(() => this.start(), this.t.telegraphDuration * SSweather.dsToMs);
  }
  start() {
    if (this.stage >= Stage.Main) return;
    this.stage = Stage.Main;
    this.tell(this.t.weatherMessage, this.t.weatherSound);
    this.refreshHuds();
    setTimeout(() => this.windDown(), this.duration * SSweather.dsToMs);
  }
  windDown() {
    if (this.stage >= Stage.WindDown) return;
    this.stage = Stage.WindDown;
    this.tell(this.t.endMessage, this.t.endSound);
    this.refreshHuds();
    setTimeout(() => this.end(), this.t.endDuration * SSweather.dsToMs);
  }
  end() {
    if (this.stage === Stage.End) return;
    this.stage = Stage.End;
    SSweather.active.delete(this);
    this.t.onEnd?.(this);
    this.refreshHuds();
  }
  tell(msg: string, sound?: string) {
    for (const p of world.players) {
      const t = p.mob?.getTurf();
      if (!t || !this.levels.includes(t.z)) continue;
      if (msg) p.toChat(msg);
      if (sound) p.sendSound({ file: sound.replace(/\.ogg$/, ""), volume: 100 });
    }
  }
  refreshHuds() {
    for (const p of world.players) if (p.mob && this.levels.includes(p.mob.z)) p.mob.updateHud();
  }
  /** can_weather_act() */
  canAct(l: Living) {
    const t = l.getTurf();
    if (!t || !this.levels.includes(t.z)) return false;
    if ((l as Living & { weatherImmunities?: string[] }).weatherImmunities?.includes(this.t.immunityType)) return false;
    return this.areas.has(t.area);
  }
  overlay(): string | null {
    return this.stage === Stage.Startup ? this.t.telegraphOverlay ?? null : this.stage === Stage.Main ? this.t.weatherOverlay ?? null : this.stage === Stage.WindDown ? this.t.endOverlay ?? null : null;
  }
}

class WeatherSubsystem extends Subsystem {
  override name = "Weather";
  override wait = 10;
  active = new Set<Weather>();
  /** Levels waiting for their next random storm, and what can happen there */
  nextRandom = new Map<number, number>();
  /** Deciseconds to milliseconds (scaled right down in tests) */
  dsToMs = process.env.VMSTATION_ENV === "testing" ? 1 : 100;
  override fire() {
    for (const w of this.active) {
      if (w.t.aesthetic || w.stage !== Stage.Main || !w.t.act) continue;
      for (const m of world.mobs) if (m instanceof Living && m.stat !== Stat.Dead && w.canAct(m)) w.t.act(m, w);
    }
    // Random weather on the levels that get it (lavaland's ash storms)
    const now = Date.now();
    for (const lvl of world.levels) {
      const types = TYPES.filter((t) => t.probability > 0 && lvl.trait === t.targetTrait);
      if (!types.length) continue;
      const due = this.nextRandom.get(lvl.z);
      if (due === undefined) {
        this.nextRandom.set(lvl.z, now + rand(300, 600) * 1000);
        continue;
      }
      if (now < due || [...this.active].some((w) => w.levels.includes(lvl.z))) continue;
      const pick = pickWeighted(types);
      this.run(pick, [lvl.z]);
      // Around five to ten minutes between storms
      this.nextRandom.set(lvl.z, now + (rand(3000, 6000) + pick.durationUpper) * 100);
    }
  }
  /** run_weather() */
  run(type: WeatherType | string, levels?: number[]) {
    const t = typeof type === "string" ? TYPES.find((x) => x.id === type || x.name === type) : type;
    if (!t) return null;
    const zs = levels ?? world.levels.filter((l) => l.trait === t.targetTrait).map((l) => l.z);
    const w = new Weather(t, zs);
    w.telegraph();
    return w;
  }
  /** What's overhead for someone standing here */
  weatherAt(a: Atom): Weather | null {
    const t = a.getTurf();
    if (!t) return null;
    for (const w of this.active) if (w.levels.includes(t.z) && w.areas.has(t.area)) return w;
    return null;
  }
}
function pickWeighted(types: WeatherType[]) {
  let r = Math.random() * types.reduce((n, t) => n + t.probability, 0);
  for (const t of types) if ((r -= t.probability) <= 0) return t;
  return types[0];
}
export const SSweather = Master.add(new WeatherSubsystem());

/** is_ash_immune(): mechs, fireproof suits and the ash-born are safe */
function ashImmune(l: Living) {
  for (let a: Atom | null = l; a && !a.isTurf(); a = a.loc) {
    if (a.isType("/obj/mecha")) return true;
    if (a instanceof Human && thermalProtection(a) >= 35000) return true;
    if (a instanceof Living && (a as Living & { weatherImmunities?: string[] }).weatherImmunities?.includes("ash")) return true;
  }
  return false;
}
/** get_thermal_protection(): the best max heat protection over the whole body */
function thermalProtection(h: Human) {
  const suit = h.slots.wear_suit as { maxHeatProtectionTemperature?: number } | null;
  const head = h.slots.head as { maxHeatProtectionTemperature?: number } | null;
  return Math.min(suit?.maxHeatProtectionTemperature ?? 0, head?.maxHeatProtectionTemperature ?? 0);
}

export const TYPES: WeatherType[] = [
  {
    id: "ash_storm", name: "ash storm",
    telegraphMessage: "<span class='boldwarning'>An eerie moan rises on the wind. Sheets of burning ash blacken the horizon. Seek shelter.</span>", telegraphDuration: 300, telegraphOverlay: "light_ash",
    weatherMessage: "<span class='userdanger'><i>Smoldering clouds of scorching ash billow down around you! Get inside!</i></span>", durationLower: 600, durationUpper: 1200, weatherOverlay: "ash_storm",
    endMessage: "<span class='boldannounce'>The shrieking wind whips away the last of the ash and falls to its usual murmur. It should be safe to go outside now.</span>", endDuration: 300, endOverlay: "light_ash",
    areaType: "/area/lavaland/surface/outdoors", targetTrait: "mining", immunityType: "ash", probability: 90,
    act(l) {
      if (!ashImmune(l)) l.adjustFireLoss(4);
    },
  },
  {
    // Emberfall: a storm passing close by, all looks and no bite
    id: "emberfall", name: "emberfall",
    telegraphMessage: "<span class='boldwarning'>An eerie moan rises on the wind. Sheets of burning ash blacken the horizon. Seek shelter.</span>", telegraphDuration: 300, telegraphOverlay: "light_ash",
    weatherMessage: "<span class='notice'>Gentle embers waft down around you like grotesque snow. The storm seems to have passed you by...</span>", durationLower: 600, durationUpper: 1200, weatherOverlay: "light_ash",
    endMessage: "<span class='notice'>The emberfall slows, stops. Another layer of hardened soot to the basalt beneath your feet.</span>", endDuration: 300, endOverlay: "light_ash",
    areaType: "/area/lavaland/surface/outdoors", targetTrait: "mining", immunityType: "ash", probability: 10, aesthetic: true,
  },
  {
    id: "rad_storm", name: "radiation storm",
    telegraphMessage: "<span class='danger'>The air begins to grow warm.</span>", telegraphDuration: 400,
    weatherMessage: "<span class='userdanger'><i>You feel waves of heat wash over you! Find shelter!</i></span>", durationLower: 600, durationUpper: 1500, weatherOverlay: "rad_storm", weatherSound: "sound/misc/bloblarm.ogg",
    endMessage: "<span class='notice'>The air seems to be cooling off again.</span>", endDuration: 100,
    areaType: "/area", targetTrait: "station", immunityType: "rad", probability: 0,
    protectedAreas: ["/area/maintenance", "/area/ai_monitored/turret_protected/ai_upload", "/area/ai_monitored/turret_protected/ai_upload_foyer", "/area/ai_monitored/turret_protected/ai", "/area/storage/emergency/starboard", "/area/storage/emergency/port", "/area/shuttle", "/area/space"],
    act(l) {
      if (!prob(40)) return;
      const resist = l.getArmor("chest", "rad");
      if (l instanceof Human && !l.hasTrait(Trait.RadImmune) && prob(Math.max(0, 100 - resist))) {
        randmuti(l);
        if (prob(50)) {
          if (prob(90)) easyRandmut(l, NEGATIVE + MINOR_NEGATIVE);
          else easyRandmut(l, POSITIVE);
          domutcheck(l);
        }
      }
      l.radiation += 20;
    },
    onTelegraph: () => world.events.emit("statusDisplayAlert", "radiation"),
    onEnd() {
      priorityAnnounce("The radiation threat has passed. Please return to your workplaces.", "Anomaly Alert");
      world.events.emit("statusDisplayAlert", null);
    },
  },
  {
    id: "floor_is_lava", name: "the floor is lava",
    telegraphMessage: "<span class='warning'>You feel the ground beneath you getting hot. Waves of heat distort the air.</span>", telegraphDuration: 150,
    weatherMessage: "<span class='userdanger'>The floor is lava! Get on top of something!</span>", durationLower: 300, durationUpper: 600, weatherOverlay: "lava",
    endMessage: "<span class='danger'>The ground cools and returns to its usual form.</span>", endDuration: 0,
    areaType: "/area", protectedAreas: ["/area/space"], targetTrait: "station", immunityType: "lava", probability: 0,
    act(l) {
      // On a table, a bed or a chair you're safe, and only the sentient play along
      if (l.isType("/mob/living/silicon") || !l.client || l.movementType & MovementType.Flying) return;
      if (l.buckledTo?.isType("/obj/structure/bed")) return;
      const t = l.getTurf();
      if (!t || t.density || t.contents.some((o) => o.isType("/obj/structure") && o.density)) return;
      l.adjustFireLoss(3);
    },
  },
  {
    id: "snow_storm", name: "snow storm",
    telegraphMessage: "<span class='warning'>Drifting particles of snow begin to dust the surrounding area..</span>", telegraphDuration: 300, telegraphOverlay: "light_snow",
    weatherMessage: "<span class='userdanger'><i>Harsh winds pick up as dense snow begins to fall from the sky! Seek shelter!</i></span>", durationLower: 600, durationUpper: 1500, weatherOverlay: "snow_storm",
    endMessage: "<span class='boldannounce'>The snowfall dies down, it should be safe to go outside again.</span>", endDuration: 100,
    areaType: "/area/awaymission/snowdin/outside", targetTrait: "away", immunityType: "snow", probability: 90,
    act(l) {
      l.bodytemperature -= rand(5, 15);
    },
  },
  {
    id: "acid_rain", name: "acid rain",
    telegraphMessage: "<span class='boldwarning'>Thunder rumbles far above. You hear droplets drumming against the canopy. Seek shelter.</span>", telegraphDuration: 400, telegraphSound: "sound/ambience/acidrain_start.ogg",
    weatherMessage: "<span class='userdanger'><i>Acidic rain pours down around you! Get inside!</i></span>", durationLower: 600, durationUpper: 1500, weatherOverlay: "acid_rain", weatherSound: "sound/ambience/acidrain_mid.ogg",
    endMessage: "<span class='boldannounce'>The downpour gradually slows to a light shower. It should be safe outside now.</span>", endDuration: 100, endSound: "sound/ambience/acidrain_end.ogg",
    areaType: "/area/lavaland/surface/outdoors", targetTrait: "mining", immunityType: "acid", probability: 0,
    act(l) {
      const resist = l.getArmor("chest", "acid");
      if (prob(Math.max(0, 100 - resist))) {
        l.adjustFireLoss(20);
        world.events.emit("acidAct", l, 20);
      }
    },
  },
];

// The weather tint on everyone's screen
world.events.on("humanScreens", (h: Human, out: string[]) => {
  const w = SSweather.weatherAt(h);
  const o = w?.overlay();
  if (o) out.push(`weather:${o}`);
});

// The radiation storm event
class RadiationStorm extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/radiation_storm";
  override setup() {
    this.startWhen = 3;
    this.endWhen = this.startWhen + 1;
    this.announceWhen = 1;
  }
  override announce() {
    // The sound no longer matches the text, but an audible warning is probably good
    priorityAnnounce("High levels of radiation detected near the station. Maintenance is best shielded from radiation.", "Anomaly Alert", "sound/ai/radiation");
  }
  override start() {
    SSweather.run("rad_storm");
  }
}
registerEvent({ id: "radiation_storm", name: "Radiation Storm", path: "/datum/round_event_control/radiation_storm", fallbackWeight: 10, event: RadiationStorm });

/** The floor is lava, by wizard event. THE LEGEND NEVER DIES */
class WizLava extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/lava";
  private started = false;
  override start() {
    if (this.started) return;
    this.started = true;
    SSweather.run("floor_is_lava");
  }
}
registerEvent({ id: "wiz_lava", name: "The Floor Is LAVA!", path: "/datum/round_event_control/wizard/lava", fallbackWeight: 2, wizard: true, event: WizLava });
