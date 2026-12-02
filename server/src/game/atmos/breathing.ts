// Breathing, pressure and temperature for living mobs. Ported from carbon/life.dm and
// human/species.dm handle_environment. Same thresholds as the original so space still kills you just as fast
import type { Atom } from "../../engine/atom";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Human, Carbon } from "../mobs/human";
import type { Item } from "../../engine/item";
import { airOf } from "./air";
import { GasMixture, HAZARD_LOW_PRESSURE, HAZARD_HIGH_PRESSURE, WARNING_LOW_PRESSURE, WARNING_HIGH_PRESSURE, ONE_ATMOSPHERE, T0C } from "./gas";
import { Space } from "../turfs/turfs";
import { prob } from "../util";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { getOrgan } from "../medical/organs";

export const BODYTEMP_NORMAL = 310.15;
const BODYTEMP_HEAT_DAMAGE_LIMIT = BODYTEMP_NORMAL + 50;
const BODYTEMP_COLD_DAMAGE_LIMIT = BODYTEMP_NORMAL - 50;
const STOPSPRESSUREDAMAGE = 2;
const MASKINTERNALS = 8;
const SAFE_OXYGEN_MIN = 16;
const SAFE_CO2_MAX = 10;
const SAFE_PLASMA_MAX = 0.05;
const SAFE_N2O_SLEEP = 5;
const HUMAN_MAX_OXYLOSS = 3;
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

/** return_air(): something we're inside with its own air (a transit tube pod), otherwise the turf's */
export function environmentAir(m: Atom): GasMixture | null {
  const own = (m.loc as (Atom & { returnAir?(): GasMixture | null }) | null)?.returnAir?.();
  return own ?? airOf(m.getTurf());
}

function breathe(c: Carbon) {
  if (c.hasTrait(Trait.NoBreath)) return;
  const tank = getInternalsTank(c);
  const env = environmentAir(c);
  let breath: GasMixture;
  if (tank) {
    // breathe from the tank at its distribute pressure, about 0.5L per breath
    breath = tank.air.remove(tank.air.totalMoles() * Math.min(1, 0.5 / Math.max(1, tank.air.volume)) * 4);
    if (breath.totalMoles() <= 0) breath = env ? env.removeRatio(0.0002) : new GasMixture(0.5);
  } else if (env) {
    breath = env.removeRatio(0.0002);
  } else {
    breath = new GasMixture(0.5);
  }
  breath.volume = 0.5;
  // Partial pressures, the original normalized to breath volume. We use the source mixture's pressure
  const source = tank ? tank.air : env;
  const p = source ? Math.max(source.pressure(), tank ? 16 : 0) : 0;
  const total = breath.totalMoles();
  const pp = (id: string) => (total > 0 ? (breath.get(id) / total) * p : 0);
  const o2 = c instanceof Human && c.species.id === "plasmaman" ? pp("plasma") : pp("o2");
  const list: { id: string; state: string; name: string; desc: string }[] = [];
  if (o2 < SAFE_OXYGEN_MIN) {
    const ratio = o2 > 0 ? 1 - o2 / SAFE_OXYGEN_MIN : 1;
    c.adjustOxyLoss(Math.min(5 * ratio, HUMAN_MAX_OXYLOSS));
    c.losebreath = Math.max(c.losebreath, 1);
    list.push({ id: "not_enough_oxy", state: "not_enough_oxy", name: "Choking (No O2)", desc: "You're not getting enough oxygen. Find some good air before you pass out! The box in your backpack has an oxygen tank and breath mask in it." });
    if (prob(20)) c.emote("gasp", false);
  } else {
    c.adjustOxyLoss(-5);
    c.losebreath = 0;
  }
  if (pp("co2") > SAFE_CO2_MAX) {
    c.adjustOxyLoss(3);
    if (prob(20)) c.emote("cough", false);
    list.push({ id: "too_much_co2", state: "too_much_co2", name: "Choking (CO2)", desc: "There's too much carbon dioxide in the air, and you're breathing it in! Find some good air before you pass out!" });
  }
  const plasmaman = c instanceof Human && c.species.id === "plasmaman";
  if (!plasmaman && pp("plasma") > SAFE_PLASMA_MAX) {
    // tox_breath_dam_max: DNA vault lungs shrug it off
    const lungs = c instanceof Human ? (getOrgan(c, "lungs") as { toxBreathDamMax?: number } | null) : null;
    c.adjustToxLoss(Math.min(lungs?.toxBreathDamMax ?? 10, Math.max(Math.min(1, lungs?.toxBreathDamMax ?? 1), pp("plasma") * 2)));
    list.push({ id: "too_much_tox", state: "too_much_tox", name: "Choking (Plasma)", desc: "There's highly flammable, toxic plasma in the air and you're breathing it in. Find some fresh air." });
  }
  if (plasmaman && pp("o2") > 0.5) {
    // Plasmamen + oxygen = fire. Their whole thing
    c.adjustFireStacks(0.5);
    c.igniteMob();
  }
  const n2o = pp("n2o");
  if (n2o > SAFE_N2O_SLEEP) c.unconscious(60);
  else if (n2o > 0.01 && prob(20)) c.emote(["giggle", "laugh"][Math.floor(Math.random() * 2)], false);
  if (pp("miasma") > 0.25 && prob(5)) {
    c.toChat("<span class='warning'>Something smells terribly rotten here.</span>");
    if (prob(20)) (c as any).vomit?.(10);
  }
  // Breathing turns some o2 into co2. Give the leftovers back
  const used = breath.get("o2") * 0.25;
  breath.set("o2", breath.get("o2") - used);
  breath.add("co2", used);
  if (tank) tank.air.merge(breath);
  else env?.merge(breath);
  return list;
}

function handleEnvironment(m: Living, seconds: number) {
  const t = m.getTurf();
  if (!t) return;
  // Inside a locker/mech/whatever, the original checked loc's own air. Lockers just pass the turf through
  const env = environmentAir(m);
  const inSpace = t instanceof Space && !(env && env !== airOf(t));
  const pressure = env ? env.pressure() : 0;
  const envTemp = env ? env.temperature : inSpace ? 2.7 : 293.15;
  const list: { id: string; state: string; name: string; desc: string }[] = [];

  if (m instanceof Carbon && m.stat !== Stat.Dead) {
    const b = breathe(m);
    if (b) list.push(...b);
  }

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
    m.adjustFireLoss(dmg * 1.5 * (h?.species.heatMod ?? 1));
    list.push({ id: "temp", state: m.bodytemperature < 400 ? "hot1" : "hot2", name: "Too Hot", desc: "You're flaming hot! Get somewhere cooler and take off any insulating clothing like a fire suit." });
  } else if (m.bodytemperature < BODYTEMP_COLD_DAMAGE_LIMIT && !m.hasTrait(Trait.ResistCold)) {
    const dmg = m.bodytemperature > 200 ? 0.5 : m.bodytemperature > 120 ? 1.5 : 3;
    m.adjustFireLoss(dmg * 1.5 * (h?.species.coldMod ?? 1));
    list.push({ id: "temp", state: m.bodytemperature > 200 ? "cold1" : "cold2", name: "Too Cold", desc: "You're freezing cold! Get somewhere warmer and take off any insulating clothing like a space suit." });
  }
  alerts(m as Living & Alertable, list);
  void seconds;
  void T0C;
}

world.events.on("lifeEnvironment", (m: Living, seconds: number) => {
  if (m.isType("/mob/living/silicon") || m.isType("/mob/living/simple_animal")) return;
  handleEnvironment(m, seconds);
});
