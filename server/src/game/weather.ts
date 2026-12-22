// Weather (datums/weather, controllers/subsystem/weather.dm). A weather datum covers the areas of its type on the
// levels it runs on and goes through four stages on timers: the telegraph, the main stage (when SSweather calls
// weather_act() on every living mob it can reach), the wind-down and the end. The stage's overlay lies over the tiles
// of those areas, for whoever can see them. SSweather starts random weather on the levels with a weather type's
// target trait, then waits five to ten minutes (plus the longest the last one could run) before the next.
import { FIRE_IMMUNITY_MAX_TEMP_PROTECT } from "./atmos/gas";
import { Datum, TimerFlag } from "../engine/datum";
import { MovementType } from "../engine/movable";
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import type { Area } from "../engine/area";
import { Trait } from "../engine/traits";
import { applyVars } from "../engine/registry";
import { resolvedVars, subtypesOf, isSubtype } from "../engine/typetree";
import { Subsystem, Master } from "../controllers/master";
import { Living } from "./mobs/living";
import { Human } from "./mobs/human";
import { priorityAnnounce } from "./announce";
import { easyRandmut, randmuti, domutcheck } from "./genetics/dna";
import { POSITIVE, NEGATIVE, MINOR_NEGATIVE } from "./genetics/mutation";
import { registerEvent } from "./events/events";
import { RoundEvent } from "./events/round_event";
import { SSticker } from "./ticker";
import { statusDisplays } from "./machinery/status_display";
import { LoopingSound } from "./looping_sound";
import { prob, rand } from "./util";
import { game } from "./hooks";
import type { Player } from "../net/player";
import type { WeatherOverlay } from "@vmstation/shared";

const FLOOR_PLANE = -2;

export enum WeatherStage {
  Startup = 1,
  Main = 2,
  WindDown = 3,
  End = 4,
}

/** The ZTRAIT_* values the weather types name, as the levels here are tagged */
const LEVEL_TRAITS: Record<string, string> = { Station: "station", Mining: "mining", "Away Mission": "away" };


/** The class for each weather type path; a type without one is plain /datum/weather */
const weatherClasses = new Map<string, new (path: string, zLevels: number[]) => Weather>();
/** The class behind a weather type and its subtypes (the planets' weather, overmap/planet_life.ts) */
export function registerWeather(path: string, cls: new (path: string, zLevels: number[]) => Weather) {
  weatherClasses.set(path, cls);
}

/** get_areas(): every area of the type or a subtype */
function getAreas(areaType: string): Area[] {
  return [...world.areas.values()].filter((a) => a.isType(areaType));
}

/** Whoever something else keeps the weather off (frontier/lab.ts) */
export const weatherHooks = { shrugs: (_L: Living): boolean => false };

/** /datum/weather */
export class Weather extends Datum {
  name = "space wind";
  desc = "";
  /** Shown in chat to foreshadow the weather */
  telegraphMessage = "";
  /** Deciseconds from the telegraph until the weather begins */
  telegraphDuration = 300;
  telegraphSound: string | null = null;
  telegraphOverlay: string | null = null;
  weatherMessage = "";
  /** Deciseconds the main stage lasts, rolled between the bounds at the telegraph */
  weatherDuration = 1200;
  weatherDurationLower = 1200;
  weatherDurationUpper = 1500;
  weatherSound: string | null = null;
  weatherOverlay: string | null = null;
  weatherColor: string | null = null;
  endMessage = "";
  /** Deciseconds the wind-down overlay shows before the weather ends */
  endDuration = 300;
  endSound: string | null = null;
  endOverlay: string | null = null;
  /** The type of area affected, and area types left out of it */
  areaType = "/area/space";
  protectedAreas: string[] = [];
  impactedAreas = new Set<Area>();
  impactedZLevels: number[];
  /** The plane its overlay is drawn on */
  overlayPlane = 0;
  /** Only for looks */
  aesthetic = false;
  /** The entry in a mob's weather_immunities that keeps it safe */
  immunityType = "storm";
  stage = WeatherStage.End;
  /** Weight among the weather that can come at random to its levels; zero never does */
  probability = 0;
  /** The ZTRAIT_* of the levels it comes to */
  targetTrait = "Station";
  barometerPredictable = false;
  /** For barometers to know when the storm hits. Never set, as in the original */
  nextHitTime = 0;

  constructor(path: string, zLevels: number[]) {
    super();
    this.type = path;
    applyVars(this, resolvedVars(path));
    this.impactedZLevels = zLevels;
  }

  telegraph() {
    if (this.stage === WeatherStage.Startup) return;
    this.stage = WeatherStage.Startup;
    let affectareas = getAreas(this.areaType);
    for (const V of this.protectedAreas) {
      const excluded = new Set(getAreas(V));
      affectareas = affectareas.filter((A) => !excluded.has(A));
    }
    for (const A of affectareas) if (A.turfs.some((t) => this.impactedZLevels.includes(t.z))) this.impactedAreas.add(A);
    this.weatherDuration = rand(this.weatherDurationLower, this.weatherDurationUpper);
    SSweather.processing.add(this);
    this.updateAreas();
    this.tellPlayers(this.telegraphMessage, this.telegraphSound);
    this.addTimer(() => this.start(), this.telegraphDuration);
  }

  start() {
    if (this.stage >= WeatherStage.Main) return;
    this.stage = WeatherStage.Main;
    this.updateAreas();
    this.tellPlayers(this.weatherMessage, this.weatherSound);
    this.addTimer(() => this.windDown(), this.weatherDuration);
  }

  windDown() {
    if (this.stage >= WeatherStage.WindDown) return;
    this.stage = WeatherStage.WindDown;
    this.updateAreas();
    this.tellPlayers(this.endMessage, this.endSound);
    this.addTimer(() => this.end(), this.endDuration);
  }

  /** Returns true when it had already ended */
  end(): boolean {
    if (this.stage === WeatherStage.End) return true;
    this.stage = WeatherStage.End;
    SSweather.processing.delete(this);
    this.updateAreas();
    return false;
  }

  /** The stage's message and sound to every player on the affected levels */
  private tellPlayers(message: string, sound: string | null) {
    for (const p of world.players) {
      const t = p.mob?.getTurf();
      if (!t || !this.impactedZLevels.includes(t.z)) continue;
      if (message) p.toChat(message);
      if (sound) p.sendSound({ file: sound.replace(/\.ogg$/, ""), volume: 100 });
    }
  }

  /** can_weather_act() */
  canWeatherAct(L: Living): boolean {
    const t = L.getTurf();
    if (t && !this.impactedZLevels.includes(t.z)) return false;
    if (L.weatherImmunities.includes(this.immunityType) || weatherHooks.shrugs(L)) return false;
    return !!t && this.impactedAreas.has(t.area);
  }

  /** weather_act(): what it does to a mob caught in it */
  weatherAct(_L: Living) {}

  /** What its areas show at this stage, over everything in them unless it's on the floor's plane */
  overlay: WeatherOverlay | null = null;

  /** update_areas(): the areas take the stage's overlay */
  private updateAreas() {
    const states: Record<WeatherStage, string | null> = {
      [WeatherStage.Startup]: this.telegraphOverlay,
      [WeatherStage.Main]: this.weatherOverlay,
      [WeatherStage.WindDown]: this.endOverlay,
      [WeatherStage.End]: null,
    };
    const state = states[this.stage];
    this.overlay = state ? { state, color: this.weatherColor ?? undefined, floor: this.overlayPlane === FLOOR_PLANE || undefined } : null;
  }
}

/** /datum/weather/acid_rain */
class AcidRain extends Weather {
  override weatherAct(L: Living) {
    const resist = L.getArmor(null, "acid");
    if (prob(Math.max(0, 100 - resist))) L.acidAct(20, 20);
  }
}
weatherClasses.set("/datum/weather/acid_rain", AcidRain);

/** /datum/weather/ash_storm: the storm's wind heard inside and out, weak around the main stage and strong during it */
class AshStorm extends Weather {
  private readonly soundAo = new LoopingSound("/datum/looping_sound/active_outside_ashstorm", [], false, true);
  private readonly soundAi = new LoopingSound("/datum/looping_sound/active_inside_ashstorm", [], false, true);
  private readonly soundWo = new LoopingSound("/datum/looping_sound/weak_outside_ashstorm", [], false, true);
  private readonly soundWi = new LoopingSound("/datum/looping_sound/weak_inside_ashstorm", [], false, true);

  constructor(path: string, zLevels: number[]) {
    super(path, zLevels);
    for (const [name, loop] of Object.entries({ ao: this.soundAo, ai: this.soundAi, wo: this.soundWo, wi: this.soundWi })) {
      loop.channels = [`weather-${name}-0`, `weather-${name}-1`];
      loop.onHeard = (p) => SSweather.hearing.set(p, this);
      // An area of its levels that has turfs elsewhere too (/area/ruin/unpowered is on lavaland and in deep space)
      // doesn't carry the wind there, a departure: SEND_SOUND to the area reached the whole of it
      loop.zLevels = zLevels;
    }
  }

  /** The channels its wind is heard on */
  soundChannels(): string[] {
    return [this.soundAo, this.soundAi, this.soundWo, this.soundWi].flatMap((s) => s.channels);
  }

  override telegraph() {
    super.telegraph();
    const insideAreas: Area[] = [];
    const outsideAreas: Area[] = [];
    for (const place of world.areas.values()) {
      if (!place.turfs.some((t) => this.impactedZLevels.includes(t.z))) continue;
      if (place.outdoors) outsideAreas.push(place);
      else insideAreas.push(place);
    }
    this.soundAo.outputAtoms = outsideAreas;
    this.soundAi.outputAtoms = insideAreas;
    this.soundWo.outputAtoms = outsideAreas;
    this.soundWi.outputAtoms = insideAreas;
    this.soundWo.start();
    this.soundWi.start();
  }

  override start() {
    super.start();
    this.soundWo.stop();
    this.soundWi.stop();
    this.soundAo.start();
    this.soundAi.start();
  }

  override windDown() {
    super.windDown();
    this.soundAo.stop();
    this.soundAi.stop();
    this.soundWo.start();
    this.soundWi.start();
  }

  override end() {
    const ended = super.end();
    this.soundWo.stop();
    this.soundWi.stop();
    return ended;
  }

  /** is_ash_immune(): mechs, the heatproof and the ash-born, or anyone inside them */
  private isAshImmune(L: Atom | null): boolean {
    while (L && !L.isTurf()) {
      if (L.isType("/obj/mecha")) return true;
      if (L instanceof Human && L.getThermalProtection() >= FIRE_IMMUNITY_MAX_TEMP_PROTECT) return true;
      if (L instanceof Living && L.weatherImmunities.includes("ash")) return true;
      L = L.loc;
    }
    return false;
  }

  override weatherAct(L: Living) {
    if (this.isAshImmune(L)) return;
    L.adjustFireLoss(4);
  }
}
weatherClasses.set("/datum/weather/ash_storm", AshStorm);
weatherClasses.set("/datum/weather/ash_storm/emberfall", AshStorm);

/** /datum/weather/floor_is_lava: burns the sentient standing on the floor */
class FloorIsLava extends Weather {
  override weatherAct(L: Living) {
    if (L.isType("/mob/living/silicon")) return;
    if (L.buckledTo?.isType("/obj/structure/bed")) return;
    const loc = L.loc;
    if (!loc) return;
    for (const O of loc.contents) if (O.isType("/obj/structure") && O.density) return;
    if (loc.density) return;
    // Only sentient people are going along with it
    if (!L.client) return;
    if (L.movementType & MovementType.Flying) return;
    L.adjustFireLoss(3);
  }
}
weatherClasses.set("/datum/weather/floor_is_lava", FloorIsLava);

/** /datum/weather/rad_storm */
class RadStorm extends Weather {
  override telegraph() {
    super.telegraph();
    this.statusAlarm(true);
  }

  override weatherAct(L: Living) {
    const resist = L.getArmor(null, "rad");
    if (!prob(40)) return;
    if (L instanceof Human && !L.hasTrait(Trait.RadImmune) && prob(Math.max(0, 100 - resist))) {
      randmuti(L);
      if (prob(50)) {
        if (prob(90)) easyRandmut(L, NEGATIVE + MINOR_NEGATIVE);
        else easyRandmut(L, POSITIVE);
        domutcheck(L);
      }
    }
    L.radAct(20);
  }

  override end() {
    if (super.end()) return true;
    priorityAnnounce("The radiation threat has passed. Please return to your workplaces.", "Anomaly Alert");
    this.statusAlarm(false);
    return false;
  }

  /** status_alarm(): the status displays show the radiation warning, or go back to the shuttle */
  private statusAlarm(active: boolean) {
    if (active) {
      statusDisplays.mode = "alert";
      statusDisplays.picture = "radiation";
    } else statusDisplays.mode = "shuttle";
  }
}
weatherClasses.set("/datum/weather/rad_storm", RadStorm);

/** /datum/weather/snow_storm */
class SnowStorm extends Weather {
  override weatherAct(L: Living) {
    L.adjustBodytemperature(-rand(5, 15));
  }
}
weatherClasses.set("/datum/weather/snow_storm", SnowStorm);

/** A weather datum of the type */
export function makeWeather(path: string, zLevels: number[]): Weather {
  let cls: (new (path: string, zLevels: number[]) => Weather) | undefined;
  for (let p: string | null = path; p && !cls; p = p.slice(0, p.lastIndexOf("/")) || null) cls = weatherClasses.get(p);
  return new (cls ?? Weather)(path, zLevels);
}

/** pickweight() */
function pickWeight(weights: Map<string, number>): string {
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  let r = rand(1, total);
  for (const [k, w] of weights) if ((r -= w) <= 0) return k;
  return [...weights.keys()][0];
}

class WeatherSubsystem extends Subsystem {
  override name = "Weather";
  override wait = 10;
  readonly processing = new Set<Weather>();
  /** Each level that can get random weather, while it's waiting for its next, with the weights of what can come */
  readonly eligibleZlevels = new Map<number, Map<string, number>>();
  /** Who was sent a storm's wind, and the storm: it stops for them once they leave its levels */
  readonly hearing = new Map<Player, AshStorm>();
  /** world.time the next storm is due on each level, for barometers */
  readonly nextHitByZlevel = new Map<number, number | null>();

  /** Initialize(): any weather with a probability may come at random to the levels with its trait */
  override init() {
    for (const W of subtypesOf("/datum/weather")) {
      const v = resolvedVars(W);
      const probability = Number(v.probability) || 0;
      if (!probability) continue;
      const trait = LEVEL_TRAITS[String(v.targetTrait)] ?? String(v.targetTrait);
      for (const level of world.levelsWithTrait(trait)) {
        let weights = this.eligibleZlevels.get(level.z);
        if (!weights) this.eligibleZlevels.set(level.z, (weights = new Map()));
        weights.set(W, probability);
      }
    }
  }

  /** Those who left a storm's levels (a ghost jumping to the station) don't go on hearing its wind */
  private hushWind() {
    for (const [p, storm] of this.hearing) {
      const t = p.mob?.getTurf();
      if (t && storm.impactedZLevels.includes(t.z)) continue;
      this.hearing.delete(p);
      if (!world.players.has(p)) continue;
      for (const channel of storm.soundChannels()) p.sendSound({ file: "", volume: 0, channel, stop: true });
    }
  }

  override fire() {
    this.hushWind();
    // RUNLEVEL_GAME
    if (SSticker.phase !== "playing") return;
    for (const W of this.processing) {
      if (W.aesthetic || W.stage !== WeatherStage.Main) continue;
      for (const L of world.mobs) if (L instanceof Living && W.canWeatherAct(L)) W.weatherAct(L);
    }
    for (const [z, possibleWeather] of [...this.eligibleZlevels]) {
      const W = pickWeight(possibleWeather);
      this.runWeather(W, [z]);
      this.eligibleZlevels.delete(z);
      const v = resolvedVars(W);
      const randTime = rand(3000, 6000);
      // Around five to ten minutes between storms
      this.addTimer(() => this.makeEligible(z, possibleWeather), randTime + Number(v.weatherDurationUpper), TimerFlag.Unique, `makeEligible:${z}`);
      this.nextHitByZlevel.set(z, world.time + randTime + Number(v.telegraphDuration));
    }
  }

  /** run_weather(): a weather type (or the name of one) on the given levels, or on every level with its trait */
  runWeather(weatherType: string, zLevels: number[] | null = null): Weather {
    if (!weatherType.startsWith("/")) {
      const named = subtypesOf("/datum/weather").find((W) => resolvedVars(W).name === weatherType);
      if (named) weatherType = named;
    }
    if (!isSubtype(weatherType, "/datum/weather")) throw new Error(`run_weather called with invalid weather_datum_type: ${weatherType || "null"}`);
    const trait = String(resolvedVars(weatherType).targetTrait);
    const z = zLevels ?? world.levelsWithTrait(LEVEL_TRAITS[trait] ?? trait).map((l) => l.z);
    const W = makeWeather(weatherType, z);
    W.telegraph();
    return W;
  }

  /** make_eligible() */
  private makeEligible(z: number, possibleWeather: Map<string, number>) {
    this.eligibleZlevels.set(z, possibleWeather);
    this.nextHitByZlevel.set(z, null);
  }

}
export const SSweather = Master.add(new WeatherSubsystem());

// An area under two kinds of weather shows the latest
game.weatherOverlays = (z) => {
  const here = [...SSweather.processing].filter((W) => W.overlay && W.impactedZLevels.includes(z)).reverse();
  return here.length ? (t) => here.find((W) => W.impactedAreas.has(t.area))?.overlay ?? null : null;
};

/** /datum/round_event/radiation_storm */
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
    SSweather.runWeather("/datum/weather/rad_storm");
  }
}
registerEvent({ id: "radiation_storm", name: "Radiation Storm", path: "/datum/round_event_control/radiation_storm", fallbackWeight: 10, event: RadiationStorm });

/** /datum/round_event/wizard/lava: the floor is lava. THE LEGEND NEVER DIES */
class WizLava extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/lava";
  private started = false;
  override start() {
    if (this.started) return;
    this.started = true;
    SSweather.runWeather("/datum/weather/floor_is_lava");
  }
}
registerEvent({ id: "wiz_lava", name: "The Floor Is LAVA!", path: "/datum/round_event_control/wizard/lava", fallbackWeight: 2, wizard: true, event: WizLava });
