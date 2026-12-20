// Breathing, pressure and temperature for living mobs. The breath chain is carbon/life.dm and human/life.dm
// (handle_breathing, breathe, get_breath_from_internal, check_breath), with the lungs doing a human's check_breath;
// pressure and temperature are human/species.dm handle_environment
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Human, Carbon } from "../mobs/human";
import { speciesHooks } from "../mobs/species";
import type { Item } from "../../engine/item";
import { returnAir, airUpdateTurf } from "./air";
import { GasMixture, HAZARD_LOW_PRESSURE, HAZARD_HIGH_PRESSURE, WARNING_LOW_PRESSURE, WARNING_HIGH_PRESSURE, ONE_ATMOSPHERE, T0C, R_IDEAL_GAS_EQUATION } from "./gas";
import { Space } from "../turfs/turfs";
import { prob } from "../util";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { getOrgan } from "../medical/organs";
import { Lungs, BREATH_VOLUME, HUMAN_MAX_OXYLOSS, HUMAN_CRIT_MAX_OXYLOSS } from "../medical/internal_organs/lungs";
import { addMoodEvent, clearMoodEvent } from "../mood";
import { forceContractDisease } from "../disease/disease";
import { randomVirus } from "../disease/virology";

export const BODYTEMP_NORMAL = 310.15;
export const BODYTEMP_HEAT_DAMAGE_LIMIT = BODYTEMP_NORMAL + 50;
export const BODYTEMP_COLD_DAMAGE_LIMIT = BODYTEMP_NORMAL - 50;
/** TEMPERATURE_DAMAGE_COEFFICIENT: how much body temperature changes by */
export const TEMPERATURE_DAMAGE_COEFFICIENT = 1.5;
const STOPSPRESSUREDAMAGE = 2;
const MASKINTERNALS = 8;
const LOW_PRESSURE_DAMAGE = 4;

interface Alertable {
  extraAlerts?: { id: string; icon: string; state: string; name: string; desc: string }[];
}

function alerts(m: Living & Alertable, list: { id: string; state: string; name: string; desc: string }[]) {
  const next = list.map((a) => ({ ...a, icon: "icons/mob/screen_alert" }));
  if (JSON.stringify(next) !== JSON.stringify(m.extraAlerts ?? [])) {
    m.extraAlerts = next;
    m.updateHud();
  }
}

/** Is this mob's whole body sealed against pressure (hardsuit/space suit + helmet) */
export function pressureProtected(h: Human): boolean {
  const suit = h.slots.wear_suit as any;
  const head = h.slots.head as any;
  return !!(suit?.clothingFlags & STOPSPRESSUREDAMAGE) && !!(head?.clothingFlags & STOPSPRESSUREDAMAGE);
}

/** get_cold_protection() */
export function getColdProtection(h: Human, temp: number): number {
  let p = 0;
  for (const i of [h.slots.wear_suit, h.slots.head, h.slots.w_uniform, h.slots.gloves, h.slots.shoes] as any[]) {
    if (i?.minColdProtectionTemperature && i.minColdProtectionTemperature <= temp) p += i.wear_suit === i ? 0.5 : 0.2;
  }
  if (pressureProtected(h)) p = 1;
  return Math.min(1, p);
}
function heatProtection(h: Human, temp: number): number {
  let p = 0;
  for (const i of [h.slots.wear_suit, h.slots.head, h.slots.w_uniform, h.slots.gloves, h.slots.shoes] as any[]) {
    if (i?.maxHeatProtectionTemperature && i.maxHeatProtectionTemperature >= temp) p += 0.25;
  }
  return Math.min(1, p);
}

/** Internals: a tank connected to a breathing mask */
export function getInternalsTank(c: Carbon): (Item & { air: GasMixture }) | null {
  const tank = c.internal as (Item & { air: GasMixture }) | null;
  if (!tank) return null;
  const h = c as Human;
  const mask = h.slots?.wear_mask as any;
  // tank has to still be on you and you need a mask that connects (or a sealed helmet)
  const helmet = h.slots?.head as any;
  // A breathing tube implant connects internals without a mask
  const tube = c.contents.some((o) => o.isType("/obj/item/organ/cyberimp/mouth/breathing_tube"));
  if (!c.holds(tank) || !((mask?.clothingFlags & MASKINTERNALS) || (helmet?.clothingFlags & STOPSPRESSUREDAMAGE) || tube)) {
    c.internal = null;
    c.toChat("<span class='notice'>Your internals are disconnected.</span>");
    c.updateHud();
    return null;
  }
  return tank;
}

/**
 * loc.return_air(): the air of whatever we're inside that has its own (a transit tube pod, a pipe), however deep we
 * are in it, otherwise the tile's: lockers, disposal units and what travels through disposal pipes pass it through
 */
export function environmentAir(m: Atom): GasMixture | null {
  for (let L = m.loc; L; L = L.loc) {
    if (L.isTurf()) return returnAir(L as Turf);
    const own = (L as Atom & { returnAir?(): GasMixture | null }).returnAir?.();
    if (own) return own;
  }
  return null;
}
speciesHooks.environment = environmentAir;

// ---- the breath chain (carbon/life.dm, human/life.dm): handle_breathing() -> breathe() -> check_breath() ----

/** CELL_VOLUME and BREATH_PERCENTAGE: the share of a tile's air one breath takes */
const CELL_VOLUME = 2500;
const BREATH_PERCENTAGE = BREATH_VOLUME / CELL_VOLUME;
/** HEALTH_THRESHOLD_FULLCRIT */
const HEALTH_THRESHOLD_FULLCRIT = -30;
/** GRAB_KILL */
const GRAB_KILL = 3;

/**
 * handle_breathing(): breathe every fourth tick while healthy, every third or second with damaged lungs or heart,
 * and every tick while suffocating
 */
export function handleBreathing(C: Carbon, timesFired: number) {
  let nextBreath = 4;
  const L = getOrgan(C, "lungs");
  const H = getOrgan(C, "heart");
  if (L && L.damage > L.highThreshold) nextBreath--;
  if (H && H.damage > H.highThreshold) nextBreath--;
  if (timesFired % nextBreath === 0 || C.failedLastBreath) {
    breathe(C);
    if (C.failedLastBreath) addMoodEvent(C, "suffocation", "/datum/mood_event/suffocation");
    else clearMoodEvent(C, "suffocation");
  }
}

/** breathe(): take a breath from internals, from what we're inside, or from the tile */
export function breathe(C: Carbon) {
  const lungs = getOrgan(C, "lungs");
  if (C.reagents.has("/datum/reagent/toxin/lexorin")) return;
  if (C.loc?.isType("/obj/machinery/atmospherics/components/unary/cryo_cell")) return;
  const environment = environmentAir(C);
  let breath: GasMixture | null = null;
  if (!getOrgan(C, "breathing_tube")) {
    // No breathing at all in full crit, while being strangled, or with failed lungs
    const pulled = C.pulledBy as (Living & { grabState?: number }) | null;
    if (C.health <= HEALTH_THRESHOLD_FULLCRIT || (pulled && (pulled.grabState ?? 0) >= GRAB_KILL) || C.hasTrait(Trait.MagicChoke) || (lungs && lungs.failing)) C.losebreath++;
    // Trouble breathing in soft crit: one breath in four is missed
    else if (C.health <= C.critThreshold) C.losebreath += 0.25;
  }
  // Suffocating: a missed breath
  if (C.losebreath >= 1) {
    C.losebreath--;
    if (prob(10)) C.emote("gasp");
  } else {
    // From internals, then from whatever we're in, then from the tile
    breath = getBreathFromInternal(C, BREATH_VOLUME);
    // (handle_internal_lifeform(): an object takes the breath out of the air around it, or out of its own)
    if (breath === null && environment) breath = environment.remove(environment.totalMoles() * (C.loc?.isTurf() ? BREATH_PERCENTAGE : BREATH_VOLUME / environment.volume));
  }
  checkBreath(C, breath);
  // What's left goes back where it came from
  if (breath) {
    if (environment) environment.merge(breath);
    const t = C.getTurf();
    if (t) airUpdateTurf(t);
  }
}

/**
 * get_breath_from_internal(): a breath from the internals tank, if it's still on us and connected by a mask (or a
 * breathing tube). null with no internals; an empty mixture with internals that have run dry
 */
export function getBreathFromInternal(C: Carbon, volumeNeeded: number): GasMixture | null {
  const internal = C.internal as (Item & { removeAirVolume(v: number): GasMixture | null }) | null;
  if (!internal) return null;
  const h = C as Human;
  const mask = h.slots?.wear_mask as (Item & { clothingFlags?: number }) | null | undefined;
  if (!C.holds(internal) || ((!mask || !((mask.clothingFlags ?? 0) & MASKINTERNALS)) && !getOrgan(C, "breathing_tube"))) {
    C.internal = null;
    C.updateHud();
    return null;
  }
  return internal.removeAirVolume(volumeNeeded);
}

/** check_breath(): humans breathe through their lungs; other carbons by the carbon's own rules */
export function checkBreath(C: Carbon, breath: GasMixture | null) {
  if (C instanceof Human) return humanCheckBreath(C, breath);
  // alien/check_breath(): plasma breathers (antag/xeno.ts)
  const alien = C as Carbon & { alienCheckBreath?(b: GasMixture | null): void };
  if (alien.alienCheckBreath) return alien.alienCheckBreath(breath);
  return carbonCheckBreath(C, breath);
}

/** human/check_breath(): no lungs is suffocation, otherwise the lungs decide */
function humanCheckBreath(H: Human, breath: GasMixture | null) {
  const L = getOrgan(H, "lungs");
  if (!L) {
    if (H.health >= H.critThreshold) H.adjustOxyLoss(HUMAN_MAX_OXYLOSS + 1);
    else if (!H.hasTrait(Trait.NoCritDamage)) H.adjustOxyLoss(HUMAN_CRIT_MAX_OXYLOSS);
    H.failedLastBreath = true;
    const breathid = H.species.id === "plasmaman" ? "tox" : "o2";
    if (breathid === "o2") H.throwAlert("not_enough_oxy", "/obj/screen/alert/not_enough_oxy");
    else if (breathid === "tox") H.throwAlert("not_enough_tox", "/obj/screen/alert/not_enough_tox");
    return false;
  }
  if (L instanceof Lungs) return L.checkBreath(breath, H);
  return true;
}

/** carbon/check_breath(): monkeys and other carbons breathe oxygen by fixed rules */
function carbonCheckBreath(C: Carbon, breath: GasMixture | null) {
  if (C.hasTrait(Trait.Godmode) || C.hasTrait(Trait.NoBreath)) return true;
  const lungs = getOrgan(C, "lungs");
  if (!lungs) C.adjustOxyLoss(2);
  // Crit
  if (!breath || breath.totalMoles() === 0 || !lungs) {
    if (lungs && C.reagents.has("/datum/reagent/medicine/epinephrine")) return true;
    C.adjustOxyLoss(1);
    C.failedLastBreath = true;
    C.throwAlert("not_enough_oxy", "/obj/screen/alert/not_enough_oxy");
    return false;
  }
  const safeOxyMin = 16;
  const safeCo2Max = 10;
  const safeToxMax = 0.05;
  const SAParaMin = 1;
  const SASleepMin = 5;
  let oxygenUsed = 0;
  const total = breath.totalMoles();
  const breathPressure = (total * R_IDEAL_GAS_EQUATION * breath.temperature) / BREATH_VOLUME;
  const pp = (id: string) => (breath.get(id) / total) * breathPressure;
  const O2pp = pp("o2");
  const toxPp = pp("plasma");
  const CO2pp = pp("co2");
  // Oxygen
  if (O2pp < safeOxyMin) {
    if (prob(20)) C.emote("gasp");
    if (O2pp > 0) {
      const ratio = 1 - O2pp / safeOxyMin;
      C.adjustOxyLoss(Math.min(5 * ratio, 3));
      C.failedLastBreath = true;
      oxygenUsed = breath.get("o2") * ratio;
    } else {
      C.adjustOxyLoss(3);
      C.failedLastBreath = true;
    }
    C.throwAlert("not_enough_oxy", "/obj/screen/alert/not_enough_oxy");
  } else {
    C.failedLastBreath = false;
    if (C.health >= C.critThreshold) C.adjustOxyLoss(-5);
    oxygenUsed = breath.get("o2");
    C.clearAlert("not_enough_oxy");
  }
  breath.add("o2", -oxygenUsed);
  breath.add("co2", oxygenUsed);
  // Carbon dioxide
  if (CO2pp > safeCo2Max) {
    if (!C.co2overloadtime) C.co2overloadtime = world.time;
    else if (world.time - C.co2overloadtime > 12000) {
      C.unconscious(6000);
      C.adjustOxyLoss(3);
      if (world.time - C.co2overloadtime > 30000) C.adjustOxyLoss(8);
    }
    if (prob(20)) C.emote("cough");
  } else C.co2overloadtime = 0;
  // Plasma
  if (toxPp > safeToxMax) {
    const ratio = (breath.get("plasma") / safeToxMax) * 10;
    C.adjustToxLoss(Math.min(Math.max(ratio, 1), 10));
    C.throwAlert("too_much_tox", "/obj/screen/alert/too_much_tox");
  } else C.clearAlert("too_much_tox");
  // Nitrous oxide
  if (breath.get("n2o")) {
    const SApp = pp("n2o");
    if (SApp > SAParaMin) {
      C.unconscious(6000);
      if (SApp > SASleepMin) C.sleeping(Math.max(C.amountSleeping() + 4000, 20000));
    } else if (SApp > 0.01) {
      if (prob(20)) C.emote(prob(50) ? "giggle" : "laugh");
      addMoodEvent(C, "chemical_euphoria", "/datum/mood_event/chemical_euphoria");
    }
  } else clearMoodEvent(C, "chemical_euphoria");
  // BZ
  if (breath.get("bz")) {
    const bzPp = pp("bz");
    if (bzPp > 1) C.hallucination += 10;
    else if (bzPp > 0.01) C.hallucination += 5;
  }
  // Tritium
  if (breath.get("tritium")) C.radiation += pp("tritium") / 10;
  // Nitryl
  if (breath.get("no2")) C.adjustFireLoss(pp("no2") / 4);
  // Miasma
  if (breath.get("miasma")) {
    const miasmaPp = pp("miasma");
    if (prob(1 * miasmaPp)) {
      const miasmaDisease = randomVirus(2, 3);
      miasmaDisease.name = "Unknown";
      forceContractDisease(C, miasmaDisease, true);
    }
    if (miasmaPp >= 0.25 && miasmaPp < 5) {
      clearMoodEvent(C, "smell");
      if (prob(5)) C.toChat("<span class='notice'>There is an unpleasant smell in the air.</span>");
    } else if (miasmaPp >= 5 && miasmaPp < 15) {
      if (prob(15)) {
        C.toChat("<span class='warning'>You smell something horribly decayed inside this room.</span>");
        addMoodEvent(C, "smell", "/datum/mood_event/disgust/bad_smell");
      }
    } else if (miasmaPp >= 15 && miasmaPp < 30) {
      if (prob(5)) {
        C.toChat("<span class='warning'>The stench of rotting carcasses is unbearable!</span>");
        addMoodEvent(C, "smell", "/datum/mood_event/disgust/nauseating_stench");
        C.vomit();
      }
    } else if (miasmaPp >= 30) {
      if (prob(25)) {
        C.toChat("<span class='warning'>The stench of rotting carcasses is unbearable!</span>");
        addMoodEvent(C, "smell", "/datum/mood_event/disgust/nauseating_stench");
        C.vomit();
      }
    } else clearMoodEvent(C, "smell");
  } else clearMoodEvent(C, "smell");
  return true;
}

world.events.on("handleBreathing", (m: Living, timesFired: number) => {
  if (m instanceof Carbon && m.stat !== Stat.Dead && m.needsToBreathe()) handleBreathing(m, timesFired);
});

function handleEnvironment(m: Living, seconds: number) {
  const t = m.getTurf();
  if (!t) return;
  const env = environmentAir(m);
  const inSpace = t instanceof Space && env === returnAir(t);
  const pressure = env ? env.pressure() : 0;
  const envTemp = env ? env.temperature : inSpace ? 2.7 : 293.15;
  const list: { id: string; state: string; name: string; desc: string }[] = [];

  // ---- pressure ----
  const h = m instanceof Human ? m : null;
  const protectedP = h ? pressureProtected(h) : false;
  const adjusted = protectedP ? ONE_ATMOSPHERE : pressure;
  if (!m.hasTrait(Trait.ResistLowPressure) && adjusted < HAZARD_LOW_PRESSURE && !m.loc?.isType?.("/obj/structure/closet")) {
    m.adjustBruteLoss(LOW_PRESSURE_DAMAGE);
    list.push({ id: "pressure", state: "lowpressure2", name: "Extreme Low Pressure", desc: "There's almost no air around you! Get a space suit or find somewhere with air." });
  } else if (adjusted < WARNING_LOW_PRESSURE) {
    list.push({ id: "pressure", state: "lowpressure1", name: "Low Pressure", desc: "The air around you is hazardously thin. A space suit would protect you." });
  } else if (!m.hasTrait(Trait.ResistHighPressure) && adjusted > HAZARD_HIGH_PRESSURE) {
    m.adjustBruteLoss(Math.min((adjusted / HAZARD_HIGH_PRESSURE - 1) * 5, 20));
    list.push({ id: "pressure", state: "highpressure2", name: "Extreme High Pressure", desc: "The air around you is crushing you!" });
  } else if (adjusted > WARNING_HIGH_PRESSURE) {
    list.push({ id: "pressure", state: "highpressure1", name: "High Pressure", desc: "The air around you is hazardously thick." });
  }

  // ---- temperature ----
  if (m.stat !== Stat.Dead) {
    // Body heat recovers toward normal
    const diff = BODYTEMP_NORMAL - m.bodytemperature;
    m.bodytemperature += diff > 0 ? Math.max(diff / 11, Math.min(diff, 12)) : Math.min(diff / 11, Math.max(diff, -12));
  }
  const thermo = h ? (envTemp < m.bodytemperature ? getColdProtection(h, envTemp) : heatProtection(h, envTemp)) : 0;
  if (envTemp < m.bodytemperature) {
    const change = Math.max((envTemp - m.bodytemperature) / 6, -100) * (1 - thermo);
    m.bodytemperature += change * (pressure > 0 || inSpace ? 1 : 0.5);
  } else {
    const change = Math.min((envTemp - m.bodytemperature) / 15, 30) * (1 - thermo);
    m.bodytemperature += change;
  }
  if (m.bodytemperature > BODYTEMP_HEAT_DAMAGE_LIMIT && !m.hasTrait(Trait.ResistHeat)) {
    const dmg = m.bodytemperature < 400 ? 1 : m.bodytemperature < 460 ? 3 : 8;
    m.adjustFireLoss(dmg * 1.5 * (h?.species.heatmod ?? 1));
    list.push({ id: "temp", state: m.bodytemperature < 400 ? "hot1" : "hot2", name: "Too Hot", desc: "You're flaming hot! Get somewhere cooler and take off any insulating clothing like a fire suit." });
  } else if (m.bodytemperature < BODYTEMP_COLD_DAMAGE_LIMIT && !m.hasTrait(Trait.ResistCold)) {
    const dmg = m.bodytemperature > 200 ? 0.5 : m.bodytemperature > 120 ? 1.5 : 3;
    m.adjustFireLoss(dmg * 1.5 * (h?.species.coldmod ?? 1));
    list.push({ id: "temp", state: m.bodytemperature > 200 ? "cold1" : "cold2", name: "Too Cold", desc: "You're freezing cold! Get somewhere warmer and take off any insulating clothing like a space suit." });
  }
  alerts(m as Living & Alertable, list);
  void seconds;
  void T0C;
}

world.events.on("lifeEnvironment", (m: Living, seconds: number) => {
  // a human's species handles it (species.ts handleEnvironment())
  if (m instanceof Human || m.isType("/mob/living/silicon") || m.isType("/mob/living/simple_animal")) return;
  handleEnvironment(m, seconds);
});
