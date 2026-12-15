// The engine: the supermatter crystal (power/supermatter/supermatter.dm), emitters (singularity/emitter.dm) and
// radiation collectors (singularity/collector.dm). Emitter beams charge the crystal; it heats and reacts with the
// gas around it (plasma and oxygen feed it, nitrogen cools it, CO2 stops its power decaying, N2O helps it take the
// heat), pulses radiation the collectors turn into power, and starts zapping, pulling and spawning anomalies when it
// runs too hot. Damaged past its limit, it counts down and collapses into a singularity.
import { BulletAct, EmpProtect } from "../../engine/atom";
import { LoopingSound } from "../looping_sound";
import { world } from "../../engine/world";
import { TimerFlag, type TimerId } from "../../engine/datum";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent, MessageType } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Obj, EMAGGED, FAILED_UNFASTEN, NODECONSTRUCT_1, SUCCESSFUL_UNFASTEN } from "../../engine/obj";
import { dirTo, turnDir } from "@vmstation/shared";
import { Wires, isWireTool, WIRE_ZAP, WIRE_HACK } from "../wires";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { PowerMachine, displayJoules, displayPower, updateCableIconsOnTurf } from "./power";
import { BROKEN, NOPOWER } from "../machinery/machinery";
import { Projectile } from "../combat/weapons";
import { Tank } from "../items/tanks";
import { airOf, airUpdate, SSair } from "../atmos/air";
import { GasMixture, T0C } from "../atmos/gas";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import type { EncryptionKey, Radio } from "../radio";
import { radiationPulse } from "../radiation";
import { beam } from "../effects/beam";
import { doSparks, Effect } from "../effects/effects";
import type { Countdown } from "../effects/countdown";
import { spawnAnomaly, stepTowards, type FluxAnomaly } from "../effects/anomalies";
import { partRating } from "../machinery/construction";
import { addMoodEvent } from "../mood";
import { messageAdmins } from "../announce";
import { roundInProgress } from "../gamemodes/round_state";
import { log, LogCategory } from "../../log";
import { dir2angle, pick, pTheir, prob, rand, theName } from "../util";
import { getOrgan } from "../medical/organs";
import { isStationLevel } from "../levels";
import { getDepAccount } from "../economy";
import { SSresearch, TECHWEB_POINT_TYPE_DEFAULT } from "../research/techweb";
import { getBodypart } from "../mobs/bodyparts";
import { getNumLegs } from "../mobs/limbs";
import { ABSTRACT } from "../../engine/item";
import { MOVE_FORCE_EXTREMELY_STRONG } from "../../engine/movable";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";
import { fingerprintsLast } from "../forensics";
import { SupermatterScalpel } from "../items/theft_tools";

const e = escapeHtml;

const PLASMA_HEAT_PENALTY = 15;
const OXYGEN_HEAT_PENALTY = 1;
const CO2_HEAT_PENALTY = 0.1;
const NITROGEN_HEAT_MODIFIER = -1.5;
const OXYGEN_TRANSMIT_MODIFIER = 1.5;
const PLASMA_TRANSMIT_MODIFIER = 4;
const N2O_HEAT_RESISTANCE = 6;
const POWERLOSS_INHIBITION_GAS_THRESHOLD = 0.2;
const POWERLOSS_INHIBITION_MOLE_THRESHOLD = 20;
const POWERLOSS_INHIBITION_MOLE_BOOST_THRESHOLD = 500;
const MOLE_PENALTY_THRESHOLD = 1800;
const MOLE_HEAT_PENALTY = 350;
const POWER_PENALTY_THRESHOLD = 5000;
const SEVERE_POWER_PENALTY_THRESHOLD = 7000;
const CRITICAL_POWER_PENALTY_THRESHOLD = 9000;
const HEAT_PENALTY_THRESHOLD = 40;
const DAMAGE_HARDCAP = 0.004;
const DAMAGE_INCREASE_MULTIPLIER = 0.25;
const THERMAL_RELEASE_MODIFIER = 5;
const PLASMA_RELEASE_MODIFIER = 750;
const OXYGEN_RELEASE_MODIFIER = 325;
const REACTION_POWER_MODIFIER = 0.55;
const MATTER_POWER_CONVERSION = 10;
const DETONATION_RADS = 200;
const DETONATION_HALLUCINATION = 600;
const WARNING_DELAY = 60;
const CRITICAL_TEMPERATURE = 10000;
const SUPERMATTER_COUNTDOWN_TIME = 300;
const SUPERMATTER_ACCENT_SOUND_MIN_COOLDOWN = 20;
const hallucinationRange = (p: number) => Math.min(7, Math.floor(p ** 0.25));

export const SUPERMATTER_ERROR = -1, SUPERMATTER_INACTIVE = 0, SUPERMATTER_NORMAL = 1, SUPERMATTER_NOTIFY = 2, SUPERMATTER_WARNING = 3, SUPERMATTER_DANGER = 4, SUPERMATTER_EMERGENCY = 5, SUPERMATTER_DELAMINATING = 6;

const dist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** oview(): what the atom can see, not counting itself */
function oview(center: Atom, range: number): Atom[] {
  const c = center.getTurf();
  if (!c) return [];
  const out: Atom[] = [];
  for (const t of world.turfsInRange(center, range)) {
    if (!world.lineOfSight(c, t)) continue;
    for (const a of t.contents) if (a !== center) out.push(a);
  }
  return out;
}

/** GLOB.main_supermatter_engine */
export let mainSupermatterEngine: Supermatter | null = null;

export class Supermatter extends PowerMachine {
  override type = "/obj/machinery/power/supermatter_crystal";
  /** blob_act(): the blob burns itself on the crystal, feeding it; a weak blob is consumed outright */
  override blobAct(B: Atom | null): unknown {
    if (!B || this.getTurf()?.isType("/turf/open/space")) return undefined;
    const blob = B as Atom & { objIntegrity: number; takeDamage(a: number, t: string): number } & Movable;
    this.playSound("sound/effects/supermatter.ogg", 50, true);
    // Damage equal to half the blob's remaining health before it tried to eat the crystal
    this.damage += blob.objIntegrity * 0.5;
    if (blob.objIntegrity > 100) {
      blob.visibleMessage(`<span class='danger'>${escapeHtml(blob.name)} strikes at ${escapeHtml(this.name)} and flinches away!</span>`, undefined, "<span class='italics'>You hear a loud crack as you are washed with a wave of heat.</span>");
      blob.takeDamage(100, "burn");
    } else {
      blob.visibleMessage(`<span class='danger'>${escapeHtml(blob.name)} strikes at ${escapeHtml(this.name)} and rapidly flashes to ash.</span>`, undefined, "<span class='italics'>You hear a loud crack as you are washed with a wave of heat.</span>");
      this.consume(blob);
    }
    return undefined;
  }
  gasefficency = 0.15;
  baseIconState = "darkmatter";
  finalCountdown = false;
  damage = 0;
  damageArchived = 0;
  safeAlert = "Crystalline hyperstructure returning to safe operating parameters.";
  warningPoint = 50;
  warningAlert = "Danger! Crystal hyperstructure integrity faltering!";
  damagePenaltyPoint = 550;
  emergencyPoint = 700;
  emergencyAlert = "CRYSTAL DELAMINATION IMMINENT.";
  explosionPoint = 900;
  explosionPower = 35;
  /** REALTIMEOFDAY of the last radio warning, in deciseconds */
  lastwarning = 0;
  /** The crystal's number on the monitors */
  uid = 1;
  private static glUid = 1;
  power = 0;
  n2comp = 0;
  plasmacomp = 0;
  o2comp = 0;
  co2comp = 0;
  n2ocomp = 0;
  combinedGas = 0;
  gasmixPowerRatio = 0;
  dynamicHeatModifier = 1;
  dynamicHeatResistance = 1;
  powerlossInhibitor = 1;
  powerlossDynamicScaling = 0;
  powerTransmissionBonus = 0;
  moleHeatPenalty = 0;
  matterPower = 0;
  configBulletEnergy = 2;
  radio: Radio | null = null;
  radioKey = "/obj/item/encryptionkey/headset_eng";
  engineeringChannel = "Engineering";
  commonChannel: string | null = null;
  hasBeenPowered = false;
  hasReachedEmergency = false;
  takesDamage = true;
  producesGas = true;
  countdown: Countdown | null = null;
  /** The pending countdown's timer, so a crystal that does without one (the supermatter sword's) can stop it */
  countdownTimer: TimerId | null = null;
  isMainEngine = false;
  moveable = false;
  lastAccentSound = 0;
  causalityField = false;
  private soundloop: LoopingSound | null = null;

  override initialize() {
    super.initialize();
    this.uid = Supermatter.glUid++;
    this.usePower = 0;
    this.lightRange = 4;
    if (this.isType("/obj/machinery/power/supermatter_crystal/shard")) {
      Object.assign(this, { baseIconState: "darkmatter_shard", gasefficency: 0.125, explosionPower: 12, moveable: true });
      if (this.isType("/obj/machinery/power/supermatter_crystal/shard/engine")) Object.assign(this, { isMainEngine: true, moveable: false });
      if (this.isType("/obj/machinery/power/supermatter_crystal/shard/hugbox")) Object.assign(this, { takesDamage: false, producesGas: false, moveable: false });
      if (this.isType("/obj/machinery/power/supermatter_crystal/shard/hugbox/fakecrystal")) this.baseIconState = "darkmatter";
    }
    if (this.isType("/obj/machinery/power/supermatter_crystal/engine")) this.isMainEngine = true;
    this.iconState = this.baseIconState;
    SSair.atmosMachinery.add(this);
    this.countdownTimer = this.addTimer(() => {
      this.countdown = world.spawn<Countdown>("/obj/effect/countdown/supermatter", this);
      this.countdown.start();
    }, 0, TimerFlag.Stoppable);
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.keyslot = world.spawn<EncryptionKey>(this.radioKey, null);
    this.radio.listening = false;
    this.radio.recalculateChannels();
    investigateLog(this, "has been created.", InvestigateSubject.Supermatter);
    if (this.isMainEngine) mainSupermatterEngine = this;
    this.soundloop = new LoopingSound("/datum/looping_sound/supermatter", [this], true);
  }
  override destroy() {
    investigateLog(this, "has been destroyed.", InvestigateSubject.Supermatter);
    this.soundloop?.qdel();
    this.soundloop = null;
    SSair.atmosMachinery.delete(this);
    this.radio?.qdel();
    this.countdown?.qdel();
    if (mainSupermatterEngine === this) mainSupermatterEngine = null;
    super.destroy();
  }
  override powerChange() {}

  override examine(user: Mob) {
    const l = super.examine(user);
    const glasses = (user as Human).slots?.glasses;
    if (user instanceof Human && !glasses?.isType("/obj/item/clothing/glasses/meson") && dist(user, this) < hallucinationRange(this.power)) l.push("<span class='danger'>You get headaches just from looking at it.</span>");
    return l;
  }

  getStatus() {
    const air = airOf(this.getTurf());
    if (!air) return SUPERMATTER_ERROR;
    const integrity = this.getIntegrity();
    if (integrity < 5) return SUPERMATTER_DELAMINATING;
    if (integrity < 25) return SUPERMATTER_EMERGENCY;
    if (integrity < 50) return SUPERMATTER_DANGER;
    if (integrity < 100 || air.temperature > CRITICAL_TEMPERATURE) return SUPERMATTER_WARNING;
    if (air.temperature > CRITICAL_TEMPERATURE * 0.8) return SUPERMATTER_NOTIFY;
    if (this.power > 5) return SUPERMATTER_NORMAL;
    return SUPERMATTER_INACTIVE;
  }
  alarm() {
    const s = this.getStatus();
    if (s === SUPERMATTER_DELAMINATING) this.playSound("sound/misc/bloblarm.ogg", 100);
    else if (s === SUPERMATTER_EMERGENCY) this.playSound("sound/machines/engine_alert1.ogg", 100);
    else if (s === SUPERMATTER_DANGER) this.playSound("sound/machines/engine_alert2.ogg", 100);
    else if (s === SUPERMATTER_WARNING) this.playSound("sound/machines/terminal_alert.ogg", 75);
  }
  getIntegrity() {
    const i = Math.round((100 - (this.damage / this.explosionPoint) * 100) * 100) / 100;
    return i < 0 ? 0 : i;
  }
  /** Old name, kept for the monitor */
  integrity() {
    return Math.round(this.getIntegrity());
  }
  /** radio.talk_into() on the engineering channel, or the common channel (null: the radio's own frequency) */
  smSay(msg: string, engineering: boolean) {
    this.radio?.talkInto(this, msg, engineering ? this.engineeringChannel : this.commonChannel);
  }

  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.causalityField) o.push({ icon: this.icon, state: "causality_field", layer: 0.1 });
    return o;
  }

  /** The final countdown: 30 seconds to bring the damage back under the explosion point */
  async countdownToCollapse() {
    if (this.finalCountdown) return;
    this.finalCountdown = true;
    this.causalityField = true;
    this.updateIcon();
    this.smSay(`${this.emergencyAlert} The supermatter has reached critical integrity failure. Emergency causality destabilization field has been activated.`, false);
    const sleep = () => new Promise((r) => setTimeout(r, 1000));
    for (let i = SUPERMATTER_COUNTDOWN_TIME; i >= 0; i -= 10) {
      if (this.destroyed) return;
      if (this.damage < this.explosionPoint) {
        this.smSay(`${this.safeAlert} Failsafe has been disengaged.`, false);
        this.causalityField = false;
        this.updateIcon();
        this.finalCountdown = false;
        return;
      }
      if (i % 50 !== 0 && i > 50) {
        await sleep();
        continue;
      }
      this.smSay(i > 50 ? `${i / 10} seconds remain before causality stabilization.` : `${i / 10}...`, false);
      await sleep();
    }
    if (!this.destroyed) this.explode();
  }

  /** explode(): rads and hallucinations for everyone on the level, then the singularity (and maybe an energy ball) */
  explode() {
    const z = this.z;
    for (const m of [...world.mobs]) {
      if (!(m instanceof Living) || m.z !== z || m.stat === 2) continue;
      const d = dist(m, this);
      if (m instanceof Human) (m as Human & { hallucination?: number }).hallucination = ((m as Human & { hallucination?: number }).hallucination ?? 0) + Math.max(50, Math.min(300, DETONATION_HALLUCINATION * Math.sqrt(1 / (d + 1))));
      m.radAct(DETONATION_RADS * Math.sqrt(1 / (d + 1)));
    }
    for (const p of world.players) {
      if (p.mob?.z !== z) continue;
      p.sendSound({ file: "sound/magic/charge", volume: 100 });
      p.mob.toChat("<span class='boldannounce'>You feel reality distort for a moment...</span>");
      addMoodEvent(p.mob, "delam", "/datum/mood_event/delam");
    }
    const t = this.getTurf();
    investigateLog(this, "has collapsed into a singularity.", InvestigateSubject.Supermatter);
    const power = this.power;
    if (t) {
      const s = world.spawn<Obj & { energy: number; consume(a: Atom): void }>("/obj/singularity", t);
      s.energy = 800;
      s.consume(this);
    }
    if (!this.destroyed) this.qdel();
    if (t && power > POWER_PENALTY_THRESHOLD) {
      investigateLog(this, "has spawned additional energy balls.", InvestigateSubject.Supermatter);
      const ball = world.spawn<Obj & { energy: number }>("/obj/singularity/energy_ball", t);
      ball.energy = power;
    }
  }

  /** process_atmos(): twice a second, with SSair */
  processAtmos() {
    const t = this.loc;
    if (!t) return "PROCESS_KILL";
    if (!t.isTurf()) return undefined; // in a crate or something; wait until it's back on a turf
    const turf = t as Turf;
    if (turf.isType("/turf/closed")) {
      // In case some joker finds way to place these on indestructible walls
      const was = turf.name;
      if (!turf.melt().isType("/turf/closed")) this.visibleMessage(`<span class='warning'>${e(this.name)} melts through ${theName(was)}!</span>`);
      return undefined;
    }
    const loop = this.soundloop;
    if (loop) {
      if (this.power) loop.volume = Math.min(Math.max(50 + this.power / 50, 50), 100);
      loop.midSounds = this.damage >= 300 ? "sound/machines/sm/loops/delamming.ogg" : "sound/machines/sm/loops/calm.ogg";
    }
    if (this.lastAccentSound < world.time && prob(20)) {
      const aggression = Math.min((this.damage / 800) * (this.power / 2500), 1) * 100;
      this.playSound(this.damage >= 300 ? "smdelam" : "smcalm", Math.max(50, aggression), false, 10);
      this.lastAccentSound = world.time + Math.max(SUPERMATTER_ACCENT_SOUND_MIN_COOLDOWN, Math.floor((100 - aggression) * 5));
    }
    const env = airOf(turf);
    let removed: GasMixture | null = null;
    if (env) removed = this.producesGas ? env.remove(this.gasefficency * env.totalMoles()) : new GasMixture();
    this.damageArchived = this.damage;
    if (!removed || !removed.totalMoles() || turf.isType("/turf/open/space")) {
      if (this.takesDamage) this.damage += Math.max((this.power / 1000) * DAMAGE_INCREASE_MULTIPLIER, 0.1); // always does at least some damage
    } else {
      if (this.takesDamage) {
        // causing damage
        this.damage = Math.max(this.damage + (Math.max(Math.min(Math.max(removed.totalMoles() / 200, 0.5), 1) * removed.temperature - (T0C + HEAT_PENALTY_THRESHOLD) * this.dynamicHeatResistance, 0) * this.moleHeatPenalty / 150) * DAMAGE_INCREASE_MULTIPLIER, 0);
        this.damage = Math.max(this.damage + (Math.max(this.power - POWER_PENALTY_THRESHOLD, 0) / 500) * DAMAGE_INCREASE_MULTIPLIER, 0);
        this.damage = Math.max(this.damage + (Math.max(this.combinedGas - MOLE_PENALTY_THRESHOLD, 0) / 80) * DAMAGE_INCREASE_MULTIPLIER, 0);
        // healing damage
        if (this.combinedGas < MOLE_PENALTY_THRESHOLD) this.damage = Math.max(this.damage + Math.min(removed.temperature - (T0C + HEAT_PENALTY_THRESHOLD), 0) / 150, 0);
        // capping damage
        this.damage = Math.min(this.damageArchived + DAMAGE_HARDCAP * this.explosionPoint, this.damage);
      }
      this.combinedGas = Math.max(removed.totalMoles(), 0);
      const comp = (g: string) => Math.max(removed!.get(g) / this.combinedGas, 0);
      this.plasmacomp = comp("plasma");
      this.o2comp = comp("o2");
      this.co2comp = comp("co2");
      this.n2ocomp = comp("n2o");
      this.n2comp = comp("n2");
      this.gasmixPowerRatio = Math.min(Math.max(this.plasmacomp + this.o2comp + this.co2comp - this.n2comp, 0), 1);
      this.dynamicHeatModifier = Math.max(this.plasmacomp * PLASMA_HEAT_PENALTY + this.o2comp * OXYGEN_HEAT_PENALTY + this.co2comp * CO2_HEAT_PENALTY + this.n2comp * NITROGEN_HEAT_MODIFIER, 0.5);
      this.dynamicHeatResistance = Math.max(this.n2ocomp * N2O_HEAT_RESISTANCE, 1);
      this.powerTransmissionBonus = Math.max(this.plasmacomp * PLASMA_TRANSMIT_MODIFIER + this.o2comp * OXYGEN_TRANSMIT_MODIFIER, 0);
      this.moleHeatPenalty = Math.max(this.combinedGas / MOLE_HEAT_PENALTY, 0.25);
      if (this.combinedGas > POWERLOSS_INHIBITION_MOLE_THRESHOLD && this.co2comp > POWERLOSS_INHIBITION_GAS_THRESHOLD) this.powerlossDynamicScaling = clamp(this.powerlossDynamicScaling + clamp(this.co2comp - this.powerlossDynamicScaling, -0.02, 0.02), 0, 1);
      else this.powerlossDynamicScaling = clamp(this.powerlossDynamicScaling - 0.05, 0, 1);
      this.powerlossInhibitor = clamp(1 - this.powerlossDynamicScaling * clamp(this.combinedGas / POWERLOSS_INHIBITION_MOLE_BOOST_THRESHOLD, 1, 1.5), 0, 1);
      if (this.matterPower) {
        const removedMatter = Math.max(this.matterPower / MATTER_POWER_CONVERSION, 40);
        this.power = Math.max(this.power + removedMatter, 0);
        this.matterPower = Math.max(this.matterPower - removedMatter, 0);
      }
      let tempFactor = 50;
      if (this.gasmixPowerRatio > 0.8) this.iconState = `${this.baseIconState}_glow`;
      else {
        tempFactor = 30;
        this.iconState = this.baseIconState;
      }
      this.power = Math.max((removed.temperature * tempFactor / T0C) * this.gasmixPowerRatio + this.power, 0);
      if (prob(50)) radiationPulse(this, this.power * (1 + this.powerTransmissionBonus / 10));
      const deviceEnergy = this.power * REACTION_POWER_MODIFIER;
      removed.temperature += (deviceEnergy * this.dynamicHeatModifier) / THERMAL_RELEASE_MODIFIER;
      removed.temperature = Math.max(0, Math.min(removed.temperature, 2500 * this.dynamicHeatModifier));
      // Plasma and oxygen out of the reaction
      removed.set("plasma", removed.get("plasma") + Math.max((deviceEnergy * this.dynamicHeatModifier) / PLASMA_RELEASE_MODIFIER, 0));
      removed.set("o2", removed.get("o2") + Math.max((deviceEnergy + removed.temperature * this.dynamicHeatModifier - T0C) / OXYGEN_RELEASE_MODIFIER, 0));
      if (this.producesGas && env) {
        env.merge(removed);
        airUpdate(turf);
      }
    }
    // Looking at it without mesons
    for (const m of world.mobsInView(this, hallucinationRange(this.power))) {
      if (!(m instanceof Human) || (m.slots.glasses as Item | null)?.isType("/obj/item/clothing/glasses/meson")) continue;
      // l.hallucination = CLAMP(0, 200, l.hallucination): its arguments are the wrong way round, so it is always 200
      (m as Human & { hallucination?: number }).hallucination = 200;
    }
    // Standing next to it at all
    const radRange = Math.floor((this.power / 100) ** 0.25);
    for (const a of world.inRange(this, radRange)) if (a instanceof Living) a.radAct((this.power / 10) * Math.sqrt(1 / Math.max(dist(a, this), 1)));
    this.power -= (this.power / 500) ** 3 * this.powerlossInhibitor;

    if (this.power > POWER_PENALTY_THRESHOLD || this.damage > this.damagePenaltyPoint) {
      if (this.power > POWER_PENALTY_THRESHOLD) {
        this.playSound("sound/weapons/emitter2.ogg", 100, true, 10);
        const zaps = this.power > CRITICAL_POWER_PENALTY_THRESHOLD ? 4 : this.power > SEVERE_POWER_PENALTY_THRESHOLD ? 3 : 2;
        for (let i = 0; i < zaps; i++) this.zap(this, 5, Math.min(this.power * 2, 20000));
      } else if (this.damage > this.damagePenaltyPoint && prob(20)) {
        this.playSound("sound/weapons/emitter2.ogg", 100, true, 10);
        this.zap(this, 5, clamp(this.power * 2, 4000, 20000));
      }
      if (prob(15) && this.power > POWER_PENALTY_THRESHOLD) this.pull(turf, this.power / 750);
      if (prob(5)) this.anomaly("flux", rand(5, 10));
      if ((this.power > SEVERE_POWER_PENALTY_THRESHOLD && prob(5)) || prob(1)) this.anomaly("grav", rand(5, 10));
      if ((this.power > SEVERE_POWER_PENALTY_THRESHOLD && prob(2)) || (prob(0.3) && this.power > POWER_PENALTY_THRESHOLD)) this.anomaly("pyro", rand(5, 10));
    }

    if (this.damage > this.warningPoint) {
      const now = Date.now() / 100;
      if ((now - this.lastwarning) / 10 >= WARNING_DELAY) {
        this.alarm();
        if (this.damage > this.emergencyPoint) {
          this.smSay(`${this.emergencyAlert} Integrity: ${this.getIntegrity()}%`, false);
          this.lastwarning = now;
          if (!this.hasReachedEmergency) {
            investigateLog(this, "has reached the emergency point for the first time.", InvestigateSubject.Supermatter);
            messageAdmins(`${this.name} has reached the emergency point.`);
            this.hasReachedEmergency = true;
          }
        } else if (this.damage >= this.damageArchived) {
          this.smSay(`${this.warningAlert} Integrity: ${this.getIntegrity()}%`, true);
          this.lastwarning = now - WARNING_DELAY * 5;
        } else {
          this.smSay(`${this.safeAlert} Integrity: ${this.getIntegrity()}%`, true);
          this.lastwarning = now;
        }
        if (this.power > POWER_PENALTY_THRESHOLD) {
          this.smSay("Warning: Hyperstructure has reached dangerous power level.", true);
          if (this.powerlossInhibitor < 0.5) this.smSay("DANGER: CHARGE INERTIA CHAIN REACTION IN PROGRESS.", true);
        }
        if (this.combinedGas > MOLE_PENALTY_THRESHOLD) this.smSay("Warning: Critical coolant mass reached.", true);
      }
      if (this.damage > this.explosionPoint) void this.countdownToCollapse();
    }
    return undefined;
  }

  override bulletAct(p: Projectile): BulletAct | false {
    if (!this.loc?.isTurf()) return false;
    if (!(p.firer instanceof Emitter)) investigateLog(this, `has been hit by ${p.name} fired by ${keyName(p.firer)}`, InvestigateSubject.Supermatter);
    if (p.flag !== "bullet") {
      this.power += p.damage * this.configBulletEnergy;
      if (!this.hasBeenPowered) {
        investigateLog(this, "has been powered for the first time.", InvestigateSubject.Supermatter);
        messageAdmins(`${this.name} has been powered for the first time.`);
        this.hasBeenPowered = true;
      }
    } else if (this.takesDamage) this.damage += p.damage * this.configBulletEnergy;
    return BulletAct.Hit;
  }

  /** singularity_act(): eaten by the singularity */
  override singularityAct(): number {
    investigateLog(this, "Supermatter shard consumed by singularity.", InvestigateSubject.Singulo);
    messageAdmins("Singularity has consumed a supermatter shard and can now become stage six.");
    this.visibleMessage(`<span class='userdanger'>${e(this.name)} is consumed by the singularity!</span>`);
    for (const p of world.players) if (p.mob?.z === this.z) {
      p.sendSound({ file: "sound/effects/supermatter", volume: 100 });
      p.mob.toChat("<span class='boldannounce'>A horrible screeching fills your ears, and a wave of dread washes over you...</span>");
    }
    this.qdel();
    return 100;
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (user instanceof Living) this.dustMob(user, null, null, "hand");
    return true;
  }
  override attackPaw(user: Mob) {
    if (user instanceof Living) this.dustMob(user, null, null, "monkey attack");
    return true;
  }
  override attackAlien(user: Mob) {
    if (user instanceof Living) this.dustMob(user, null, null, "alien attack");
  }
  override attackAnimal(S: Parameters<PowerMachine["attackAnimal"]>[0]) {
    if (!(S instanceof SimpleAnimal)) return false;
    const murder = !S.meleeDamageUpper && !S.meleeDamageLower ? S.friendlyVerb : S.attacktext;
    this.dustMob(S, `<span class='danger'>${e(S.name)} unwisely ${e(murder)} ${theName(this.name)}, and ${pTheir(S)} body burns brilliantly before flashing into ash!</span>`, `<span class='userdanger'>You unwisely touch ${theName(this.name)}, and your vision glows brightly as your body crumbles to dust. Oops.</span>`, "simple animal attack");
    return true;
  }
  override attackRobot(user: Mob) {
    if (user instanceof Living && this.adjacent(user)) this.dustMob(user, null, null, "cyborg attack");
    return true;
  }
  override attackAI() {
    return false;
  }
  /** attack_tk(): reaching into it with your mind costs you your brain */
  override attackTk(user: Mob) {
    if (!(user instanceof Carbon)) return;
    user.toChat("<span class='userdanger'>That was a really dense idea.</span>");
    world.ghostize(user, true);
    const brain = getOrgan(user, "brain");
    if (!brain) return;
    brain.remove(user);
    brain.qdel();
  }
  /** Do not blow up our internal radio */
  override contentsExplosion() {}
  override preventContentExplosion() {
    return true;
  }
  dustMob(nom: Living, visMsg: string | null, mobMsg: string | null, cause: string) {
    if (nom.incorporealMove || nom.hasTrait(Trait.Godmode)) return;
    visMsg ??= `<span class='danger'>${e(nom.name)} reaches out and touches ${e(this.name)}, inducing a resonance... ${pTheir(nom)} body starts to glow and burst into flames before flashing into dust!</span>`;
    mobMsg ??= `<span class='userdanger'>You reach out and touch ${e(this.name)}. Everything starts burning and all you can hear is ringing. Your last thought is "That was not a wise decision."</span>`;
    nom.visibleMessage(visMsg, mobMsg, "<span class='italics'>You hear an unearthly noise as a wave of heat washes over you.</span>");
    investigateLog(this, `has been attacked (${cause}) by ${keyName(nom)}`, InvestigateSubject.Supermatter);
    this.playSound("sound/effects/supermatter.ogg", 50, true);
    this.consume(nom);
  }

  override async attackBy(w: Item, user: Mob) {
    if (!(user instanceof Living) || w.itemFlags & ABSTRACT) return false;
    if (w.isType("/obj/item/melee/roastingstick")) return super.attackBy(w, user);
    if (w.isType("/obj/item/clothing/mask/cigarette")) {
      const cig = w as Item & { lit?: boolean; light?(): void };
      if (user.hasTrait(Trait.Clumsy) && user instanceof Human) {
        const arm = user.activeHand % 2 ? "r_arm" : "l_arm";
        user.visibleMessage(`<span class='danger'>The ${e(w.name)} flashes out of existence on contact with ${e(this.name)}, resonating with a horrible sound...</span>`, `<span class='danger'>Oops! The ${e(w.name)} flashes out of existence on contact with ${e(this.name)}, taking your arm with it! That was clumsy of you!</span>`);
        this.playSound("sound/effects/supermatter.ogg", 150, true);
        const dustArm = getBodypart(user, arm);
        dustArm?.dismember();
        this.consume(dustArm);
        w.qdel();
        return true;
      }
      if (cig.lit || user.intent !== Intent.Help) {
        user.visibleMessage(`<span class='danger'>A hideous sound echoes as ${e(w.name)} is ashed out on contact with ${e(this.name)}. That didn't seem like a good idea...</span>`);
        this.playSound("sound/effects/supermatter.ogg", 150, true);
        user.unequip(w, true);
        this.consume(w);
        radiationPulse(this, 150, 4);
        return true;
      }
      cig.light?.();
      user.visibleMessage(`<span class='danger'>As ${e(user.name)} lights their ${e(w.name)} on ${e(this.name)}, silence fills the room...</span>`, `<span class='danger'>Time seems to slow to a crawl as you touch ${e(this.name)} with ${e(w.name)}.</span><br><span class='notice'>${e(w.name)} flashes alight with an eerie energy as you nonchalantly lift your hand away from ${e(this.name)}. Damn.</span>`);
      this.playSound("sound/effects/supermatter.ogg", 50, true);
      radiationPulse(this, 50, 3);
      return true;
    }
    if (w instanceof SupermatterScalpel) {
      user.toChat(`<span class='notice'>You carefully begin to scrape ${e(this.name)} with ${e(w.name)}...</span>`);
      if (!(await w.useTool(this, user, 60, 100))) return true;
      if (!w.usesLeft) return user.toChat(`<span class='warning'>You fail to extract a sliver from ${e(this.name)}! ${e(w.name)} isn't sharp enough anymore.</span>`), true;
      user.toChat(`<span class='danger'>You extract a sliver from ${e(this.name)}. ${e(this.name)} begins to react violently!</span>`);
      world.spawn("/obj/item/nuke_core/supermatter_sliver", this.dropLocation());
      this.matterPower += 800;
      if (!--w.usesLeft) user.toChat(`<span class='notice'>A tiny piece of ${e(w.name)} falls off, rendering it useless!</span>`);
      return true;
    }
    if (user.dropItem(w)) {
      user.visibleMessage(`<span class='danger'>As ${e(user.name)} touches ${e(this.name)} with ${e(w.name)}, silence fills the room...</span>`, `<span class='userdanger'>You touch ${e(this.name)} with ${e(w.name)}, and everything suddenly goes silent.</span><br><span class='notice'>${e(w.name)} flashes into dust as you flinch away from ${e(this.name)}.</span>`, "<span class='italics'>Everything suddenly goes silent.</span>");
      investigateLog(this, `has been attacked (${w.name}) by ${keyName(user)}`, InvestigateSubject.Supermatter);
      this.consume(w);
      this.playSound("sound/effects/supermatter.ogg", 50, true);
      radiationPulse(this, 150, 4);
    }
    return true;
  }

  override async wrenchAct(user: Mob, tool: Item) {
    if (this.moveable) await this.defaultUnfastenWrench(user, tool, 20);
    return true;
  }

  override bumpedBy(am: Movable) {
    if (am instanceof Living) am.visibleMessage(`<span class='danger'>${e(am.name)} slams into ${e(this.name)} inducing a resonance... ${pTheir(am)} body starts to glow and burst into flames before flashing into dust!</span>`, `<span class='userdanger'>You slam into ${e(this.name)} as your ears are filled with unearthly ringing. Your last thought is "Oh, fuck."</span>`, "<span class='italics'>You hear an unearthly noise as a wave of heat washes over you.</span>");
    else if (am instanceof Obj && !(am instanceof Effect)) am.visibleMessage(`<span class='danger'>${e(am.name)} smacks into ${e(this.name)} and rapidly flashes to ash.</span>`, undefined, "<span class='italics'>You hear a loud crack as you are washed with a wave of heat.</span>");
    else return;
    this.playSound("sound/effects/supermatter.ogg", 50, true);
    this.consume(am);
  }

  /** Consume(): dust it, gain matter, and irradiate everyone in ten tiles. With nothing, it only gains and irradiates */
  consume(am: Movable | null = null) {
    if (am instanceof Living) {
      if (am.hasTrait(Trait.Godmode)) return;
      messageAdmins(`${this.name} has consumed ${keyName(am)}.`);
      investigateLog(this, `has consumed ${keyName(am)}.`, InvestigateSubject.Supermatter);
      am.dust();
      this.matterPower += 200;
    } else if (am?.isType("/obj/singularity")) return;
    else if (am instanceof Obj) {
      if (!(am instanceof Effect)) {
        const last = fingerprintsLast(am);
        const suspicion = last ? `last touched by ${last}` : "";
        if (last) messageAdmins(`${this.name} has consumed ${am.name}, ${suspicion}.`);
        investigateLog(this, `has consumed ${am.name} - ${suspicion}.`, InvestigateSubject.Supermatter);
      }
      am.qdel();
    }
    if (!(am instanceof Effect)) this.matterPower += 200;
    radiationPulse(this, 3000, 2, true);
    const seen = new Set(world.mobsInView(this, 10));
    for (const a of world.inRange(this, 10)) {
      if (!(a instanceof Living)) continue;
      investigateLog(this, `has irradiated ${keyName(a)} after consuming ${am?.name ?? ""}.`, InvestigateSubject.Supermatter);
      if (seen.has(a)) a.showMessage(`<span class='danger'>As ${e(this.name)} slowly stops resonating, you find your skin covered in new radiation burns.</span>`, MessageType.Visual, "<span class='danger'>The unearthly ringing subsides and you notice you have new radiation burns.</span>", MessageType.Audible);
      else a.showMessage("<span class='italics'>You hear an unearthly ringing and notice your skin is covered in fresh radiation burns.</span>", MessageType.Audible);
    }
  }

  /** supermatter_pull(): knock down the people nearby and drag everything loose towards it */
  pull(center: Turf, pullRange = 10) {
    this.playSound("sound/weapons/marauder.ogg", 100, true, 7);
    for (const p of world.inRange(center, Math.floor(pullRange))) {
      if (p === this || p.isTurf() || !(p as Movable).step) continue;
      const m = p as Movable;
      if (m.anchored || m.moveResist >= MOVE_FORCE_EXTREMELY_STRONG) return; // the original stops at the first one
      if (m instanceof Human) {
        // You can't knock down someone who is already knocked down or has immunity to gravity
        if (m.incapacitated() || m.lying || m.mobNegatesGravity()) return;
        m.visibleMessage(`<span class='danger'>${e(m.name)} is suddenly knocked down, as if their ${getNumLegs(m) === 1 ? "leg had" : "legs have"} been pulled out from underneath them!</span>`, "<span class='userdanger'>A sudden gravitational pulse knocks you down!</span>", "<span class='italics'>You hear a thud.</span>");
        m.paralyze(40);
      } else for (let i = 0; i < 4; i++) stepTowards(m, center);
    }
  }

  /** supermatter_anomaly_gen() */
  anomaly(kind: "flux" | "grav" | "pyro", range: number) {
    const turfs = [...world.turfsInRange(this, range)].filter((t) => t !== this.getTurf());
    if (!turfs.length) return;
    const t = pick(turfs);
    if (kind === "flux") spawnAnomaly<FluxAnomaly>("/obj/effect/anomaly/flux", t, 300).explosive = false;
    else if (kind === "grav") spawnAnomaly("/obj/effect/anomaly/grav", t, 250);
    else spawnAnomaly("/obj/effect/anomaly/pyro", t, 200);
  }

  /** supermatter_zap(): an arc to someone nearby (one time in five), else a machine, else a structure, and on */
  zap(zapstart: Atom, range: number, power: number): number {
    if (power < 1000) return zapstart.dir;
    let target: Atom | null = null;
    const seen = oview(zapstart, range + 2);
    if (prob(20)) {
      const mobs = seen.filter((a) => a instanceof Living);
      if (mobs.length) target = pick(mobs);
    }
    let kind: "mob" | "machine" | "structure" | null = target ? "mob" : null;
    if (!target) {
      const machines = seen.filter((a) => a.isType("/obj/machinery"));
      if (machines.length) [target, kind] = [pick(machines), "machine"];
      else {
        const structures = seen.filter((a) => a.isType("/obj/structure"));
        if (structures.length) [target, kind] = [pick(structures), "structure"];
      }
    }
    if (!target) return zapstart.dir;
    beam(zapstart, target, "nzcrentrs_power", "icons/effects/beam.dmi", 5);
    if (kind === "mob") (target as Living).electrocuteAct(rand(5, 10), "Supermatter Discharge Bolt", 1, false, false, false, false, false);
    if (prob(15)) {
      this.zap(target, 5, power / 2);
      this.zap(target, 5, power / 2);
    } else this.zap(target, 5, power / 1.5);
    return target.dir;
  }

  override exAct() {}
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const EMITTER_UNWRENCHED = 0;
const EMITTER_WRENCHED = 1;
const EMITTER_WELDED = 2;

/** emitter.dm */
/** /datum/wires/emitter: pulsing the zap wire fires a shot, the hack wire flips the integrated gun's mode */
class EmitterWires extends Wires {
  override holderType = "/obj/machinery/power/emitter";
  constructor(private readonly E: Emitter) {
    super(E, [WIRE_ZAP, WIRE_HACK]);
    this.setup();
  }
  override onPulse(wire: string) {
    switch (wire) {
      case WIRE_ZAP:
        this.E.fireBeamPulse();
        break;
      case WIRE_HACK:
        this.E.mode = this.E.mode ? 0 : 1;
        this.E.setProjectile();
        break;
    }
  }
}

export class Emitter extends PowerMachine {
  override type = "/obj/machinery/power/emitter";
  wires: EmitterWires | null = null;
  iconStateOn = "emitter_+a";
  iconStateUnderpowered = "emitter_+u";
  active = false;
  /** the original var/powered: had enough power for the last shot */
  beamPowered = false;
  fireDelay = 100;
  maximumFireDelay = 100;
  minimumFireDelay = 20;
  lastShot = -Infinity;
  shotNumber = 0;
  state = EMITTER_UNWRENCHED;
  locked = false;
  allowSwitchInteract = true;
  projectileType = "/obj/item/projectile/beam/emitter";
  projectileSound = "sound/weapons/emitter.ogg";
  override activePowerUsage = 300;
  gun: Item | null = null;
  mode = 0;
  manual = false;
  charge = 0;
  /** last_projectile_params: the angle and the place in the clicked icon the prototype's operator last aimed at */
  lastProjectileParams: [number, number, number] | null = null;

  override get empProtection() {
    return EmpProtect.Self | EmpProtect.Wires;
  }

  override initialize() {
    super.initialize();
    this.usePower = 0;
    // The maps place their emitters welded down (state = 2). One anchored without it is wrenched, still to be welded
    // (the original left it unwrenched, so the welder refused it; later tg fixed it the same way)
    if (this.anchored && this.state === EMITTER_UNWRENCHED) this.state = EMITTER_WRENCHED;
    if (this.isType("/obj/machinery/power/emitter/ctf")) Object.assign(this, { active: true, activePowerUsage: 0, locked: true, state: EMITTER_WELDED });
    this.wires = new EmitterWires(this);
    this.refreshParts();
    if (this.state === EMITTER_WELDED && this.anchored) this.connectToNetwork();
    this.updateIcon();
  }
  refreshParts() {
    const lasers = partRating(this, "/obj/item/stock_parts/micro_laser") || 1;
    const manips = partRating(this, "/obj/item/stock_parts/manipulator") || 1;
    this.maximumFireDelay = 120 - 20 * lasers;
    this.minimumFireDelay = 24 - 4 * lasers;
    this.fireDelay = 120 - 20 * lasers;
    if (!this.isType("/obj/machinery/power/emitter/ctf")) this.activePowerUsage = 350 - 50 * manips;
  }
  /** should_have_node(): only once it's welded down */
  override shouldHaveNode() {
    return this.state === EMITTER_WELDED;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (dist(user, this) <= 1 || user.isType("/mob/dead")) l.push(`<span class='notice'>The status display reads: Emitting one beam each <b>${this.fireDelay * 0.1}</b> seconds.<br>Power consumption at <b>${this.activePowerUsage}W</b>.</span>`);
    return l;
  }
  override updateIconState() {
    if (this.active && this.powernet) this.iconState = this.powernet.avail >= this.activePowerUsage ? this.iconStateOn : this.iconStateUnderpowered;
    else this.iconState = String(initial(this.type, "iconState") ?? "emitter");
  }
  override powerChange() {
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (this.state !== EMITTER_WELDED) {
      user.toChat(`<span class='warning'>${e(this.name)} needs to be firmly secured to the floor first!</span>`);
      return true;
    }
    if (!this.powernet) {
      user.toChat(`<span class='warning'>${e(this.name)} isn't connected to a wire!</span>`);
      return true;
    }
    if (this.locked || !this.allowSwitchInteract) {
      user.toChat("<span class='warning'>The controls are locked!</span>");
      return true;
    }
    this.active = !this.active;
    user.toChat(`<span class='notice'>You turn ${this.active ? "on" : "off"} ${e(this.name)}.</span>`);
    if (this.active) {
      this.shotNumber = 0;
      this.fireDelay = this.maximumFireDelay;
    }
    messageAdmins(`Emitter turned ${this.active ? "ON" : "OFF"} by ${keyName(user)} in ${areaCoord(this)}`);
    log(LogCategory.Game, `Emitter turned ${this.active ? "ON" : "OFF"} by ${keyName(user)} in ${areaCoord(this)}`);
    investigateLog(this, `turned ${this.active ? "<font color='green'>ON</font>" : "<font color='red'>OFF</font>"} by ${keyName(user)} at ${areaCoord(this)}`, InvestigateSubject.Singulo);
    this.updateIcon();
    return true;
  }
  override process() {
    if (this.stat & BROKEN) return undefined;
    if (this.state !== EMITTER_WELDED || (!this.powernet && this.activePowerUsage)) {
      if (this.active) {
        this.active = false;
        this.updateIcon();
      }
      return undefined;
    }
    if (!this.active) return undefined;
    if (!this.activePowerUsage || this.surplus() >= this.activePowerUsage) {
      this.addLoad(this.activePowerUsage);
      if (!this.beamPowered) {
        this.beamPowered = true;
        this.updateIcon();
        investigateLog(this, `regained power and turned <font color='green'>ON</font> at ${areaCoord(this)}`, InvestigateSubject.Singulo);
      }
    } else {
      if (this.beamPowered) {
        this.beamPowered = false;
        this.updateIcon();
        investigateLog(this, `lost power and turned <font color='red'>OFF</font> at ${areaCoord(this)}`, InvestigateSubject.Singulo);
        log(LogCategory.Game, `Emitter lost power in ${areaCoord(this)}`);
      }
      return undefined;
    }
    if (this.charge <= 80) this.charge += 5;
    if (!this.checkDelay() || this.manual) return undefined;
    this.fireBeam();
    return undefined;
  }
  checkDelay() {
    return this.lastShot + this.fireDelay <= world.time;
  }
  /** fire_beam_pulse(): a pulsed shot, when it's due, welded down and the grid can spare the power */
  fireBeamPulse() {
    if (!this.checkDelay()) return false;
    if (this.state !== EMITTER_WELDED) return false;
    if (this.surplus() >= this.activePowerUsage) {
      this.addLoad(this.activePowerUsage);
      this.fireBeam();
    }
    return undefined;
  }
  /** fire_beam(): along our facing, or wherever the prototype's operator last aimed */
  fireBeam(user: Mob | null = null): Projectile | null {
    const t = this.getTurf();
    if (!t) return null;
    const P = world.spawn<Projectile>(this.projectileType, t);
    this.playSound(this.projectileSound, 50, true);
    if (prob(35)) doSparks(5, true, this);
    P.firer = user ?? this;
    P.firedFrom = this;
    if (this.lastProjectileParams) {
      P.pX = this.lastProjectileParams[1];
      P.pY = this.lastProjectileParams[2];
      P.fire(this.lastProjectileParams[0]);
    } else P.fire(dir2angle(this.dir));
    if (!this.manual) {
      this.lastShot = world.time;
      if (this.shotNumber < 3) {
        this.fireDelay = 20;
        this.shotNumber++;
      } else {
        this.fireDelay = rand(this.minimumFireDelay, this.maximumFireDelay);
        this.shotNumber = 0;
      }
    }
    return P;
  }

  override canBeUnfastenWrench(user: Mob, silent = false): number {
    if (this.active) {
      if (!silent) user.toChat(`<span class='warning'>Turn ${theName(this.name)} off first!</span>`);
      return FAILED_UNFASTEN;
    }
    if (this.state === EMITTER_WELDED) {
      if (!silent) user.toChat(`<span class='warning'>${e(this.name)} is welded to the floor!</span>`);
      return FAILED_UNFASTEN;
    }
    return super.canBeUnfastenWrench(user, silent);
  }
  override async defaultUnfastenWrench(user: Mob, I: Item, time = 20): Promise<number> {
    const r = await super.defaultUnfastenWrench(user, I, time);
    if (r === SUCCESSFUL_UNFASTEN) this.state = this.anchored ? EMITTER_WRENCHED : EMITTER_UNWRENCHED;
    return r;
  }
  override async wrenchAct(user: Mob, tool: Item) {
    await this.defaultUnfastenWrench(user, tool);
    return true;
  }
  override async welderAct(user: Mob, tool: Item) {
    if (this.active) return user.toChat(`Turn ${e(this.name)} off first.`), true;
    if (this.state === EMITTER_UNWRENCHED) return user.toChat(`<span class='warning'>The ${e(this.name)} needs to be wrenched to the floor!</span>`), true;
    if (!tool.toolStartCheck(user, 0)) return true;
    const welding = this.state === EMITTER_WRENCHED;
    user.visibleMessage(`${e(user.name)} starts to ${welding ? "weld" : "cut"} the ${e(this.name)} ${welding ? "to" : "free from"} the floor.`, `<span class='notice'>You start to ${welding ? "weld" : "cut"} ${e(this.name)} ${welding ? "to" : "free from"} the floor...</span>`, "<span class='italics'>You hear welding.</span>");
    const from = this.state;
    if (!(await tool.useTool(this, user, 20, 50)) || this.state !== from) return true;
    this.state = welding ? EMITTER_WELDED : EMITTER_WRENCHED;
    user.toChat(`<span class='notice'>You ${welding ? "weld" : "cut"} ${e(this.name)} ${welding ? "to" : "free from"} the floor.</span>`);
    if (this.state === EMITTER_WELDED) this.connectToNetwork();
    else this.disconnectFromNetwork();
    const T = this.getTurf();
    if (T) updateCableIconsOnTurf(T);
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if ((item as Item & { getId?(): unknown }).getId?.()) {
      if (this.objFlags & EMAGGED) return user.toChat("<span class='warning'>The lock seems to be broken!</span>"), true;
      if (this.allowed(user)) {
        if (this.active) {
          this.locked = !this.locked;
          user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the controls.</span>`);
        } else user.toChat(`<span class='warning'>The controls can only be locked when ${e(this.name)} is online!</span>`);
      } else user.toChat("<span class='danger'>Access denied.</span>");
      return true;
    }
    if (isWireTool(item) && this.panelOpen) {
      this.wires?.interact(user);
      return true;
    }
    if (this.panelOpen && !this.gun && item.isType("/obj/item/gun/energy")) {
      if (!user.transferItemTo(item, this)) return true;
      this.gun = item;
      this.setProjectile();
      return true;
    }
    return super.attackBy(item, user);
  }
  override crowbarAct(user: Mob, I: Item): boolean {
    if (this.panelOpen && this.gun) return this.removeGun(user);
    this.defaultDeconstructionCrowbar(user, I);
    return true;
  }
  override screwdriverAct(user: Mob, I: Item): boolean {
    this.defaultDeconstructionScrewdriver(user, "emitter_open", "emitter", I);
    return true;
  }
  /** remove_gun() */
  removeGun(user: Mob): boolean {
    if (!this.gun) return false;
    user.putInHands(this.gun);
    this.gun = null;
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    this.setProjectile();
    return true;
  }
  /** attack_animal(): megafauna rip it out of the floor, and anything shoves a loose one along */
  override attackAnimal(M: Parameters<PowerMachine["attackAnimal"]>[0]): boolean {
    let hit = true;
    if (M.isType("/mob/living/simple_animal/hostile/megafauna") && this.anchored) {
      this.state = EMITTER_UNWRENCHED;
      this.anchored = false;
      M.visibleMessage(`<span class='warning'>${e(M.name)} rips ${theName(this.name)} free from its moorings!</span>`);
    } else hit = super.attackAnimal(M);
    if (!this.anchored && !this.destroyed) this.step(dirTo(M.x, M.y, this.x, this.y));
    return hit;
  }
  /** An energy gun in the panel: the emitter fires its stun (or, in the other mode, lethal) shots */
  setProjectile() {
    const g = this.gun as (Item & { ammoType?: string[]; fireSound?: string }) | null;
    // get_turret_properties(): the first fire mode is the stun one, the second the lethal one
    const shots = (g?.ammoType ?? []).map((a) => {
      const v = initial(a, "projectileType") as { $type?: string } | string | null;
      return typeof v === "string" ? v : v?.$type ?? "";
    }).filter(Boolean);
    if (g && shots.length) {
      this.projectileType = this.mode || shots.length < 2 ? shots[0] : shots[1];
      this.projectileSound = g.fireSound ?? "sound/weapons/laser.ogg";
      return;
    }
    this.projectileType = "/obj/item/projectile/beam/emitter";
    this.projectileSound = "sound/weapons/emitter.ogg";
  }
  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.locked = false;
    this.objFlags |= EMAGGED;
    user?.visibleMessage(`${e(user.name)} emags ${e(this.name)}.`, "<span class='notice'>You short out the lock.</span>");
    return true;
  }
  /** simple_rotation (ROTATION_ALTCLICK | ROTATION_CLOCKWISE | ROTATION_COUNTERCLOCKWISE | ROTATION_VERBS), with
   *  can_be_rotated() */
  private rotate(user: Mob, degrees: number) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, true)) return;
    if (this.anchored) return void user.toChat("<span class='warning'>It is fastened to the floor!</span>");
    this.dir = turnDir(this.dir, degrees);
    user.toChat(`<span class='notice'>You rotate ${theName(this.name)}.</span>`);
  }
  override altClick(user: Mob) {
    this.rotate(user, 90);
    return true;
  }
  contextVerbs() {
    return [
      { name: "rotcw", label: "Rotate Clockwise" },
      { name: "rotccw", label: "Rotate Counter-Clockwise" },
    ];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "rotcw") this.rotate(user, 90);
    else if (name === "rotccw") this.rotate(user, -90);
  }
  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    if (roundInProgress()) {
      const T = this.getTurf();
      messageAdmins(`Emitter deleted at ${areaCoord(T)}`);
      log(LogCategory.Game, `Emitter deleted at ${areaCoord(T)}`);
      investigateLog(this, `<font color='red'>deleted</font> at ${areaCoord(T)}`, InvestigateSubject.Singulo);
    }
    super.destroy();
  }
}

const RAD_COLLECTOR_EFFICIENCY = 80;
const RAD_COLLECTOR_COEFFICIENT = 100;
const RAD_COLLECTOR_STORED_OUT = 0.04;
const RAD_COLLECTOR_MINING_CONVERSION_RATE = 0.00001;

/** collector.dm: radiation and plasma in, power (or, with a multitool, research points from tritium) out */
export class RadCollector extends PowerMachine {
  override type = "/obj/machinery/power/rad_collector";
  loadedTank: Tank | null = null;
  storedEnergy = 0;
  active = false;
  locked = false;
  drainratio = 1;
  powerproductionDrain = 0.001;
  bitcoinproductionDrain = 0.15;
  bitcoinmining = false;

  override initialize() {
    super.initialize();
    this.usePower = 0;
    this.radInsulation = 0.5; // RAD_EXTREME_INSULATION
    this.updateIcon();
  }
  output() {
    return Math.min(this.storedEnergy, this.storedEnergy * RAD_COLLECTOR_STORED_OUT + 1000);
  }
  override shouldHaveNode() {
    return this.anchored;
  }
  override process() {
    if (!this.loadedTank) return undefined;
    const air = this.loadedTank.air;
    if (!this.bitcoinmining) {
      if (!air.get("plasma")) {
        investigateLog(this, "<font color='red'>out of fuel</font>.", InvestigateSubject.Singulo);
        this.playSound("sound/machines/ding.ogg", 50, true);
        this.eject();
        return undefined;
      }
      const drained = Math.min(this.powerproductionDrain * this.drainratio, air.get("plasma"));
      air.set("plasma", air.get("plasma") - drained);
      air.set("tritium", air.get("tritium") + drained);
      const produced = this.output();
      this.addAvail(produced);
      this.storedEnergy -= produced;
    } else if (isStationLevel(this.z)) {
      if (!air.get("tritium") || !air.get("o2")) {
        this.playSound("sound/machines/ding.ogg", 50, true);
        this.eject();
        return undefined;
      }
      const drained = this.bitcoinproductionDrain * this.drainratio;
      air.set("tritium", Math.max(0, air.get("tritium") - drained));
      air.set("o2", Math.max(0, air.get("o2") - drained));
      air.set("co2", air.get("co2") + drained * 2);
      const mined = this.output();
      getDepAccount("ENG")?.adjustMoney(mined * RAD_COLLECTOR_MINING_CONVERSION_RATE);
      SSresearch.scienceTech.addPointType(TECHWEB_POINT_TYPE_DEFAULT, mined * RAD_COLLECTOR_MINING_CONVERSION_RATE);
      this.storedEnergy -= mined;
    }
    return undefined;
  }
  override attackHand(user: Mob) {
    if (!this.anchored) return false;
    if (this.locked) {
      user.toChat("<span class='warning'>The controls are locked!</span>");
      return true;
    }
    this.togglePower();
    user.visibleMessage(`${e(user.name)} turns the ${e(this.name)} ${this.active ? "on" : "off"}.`, `<span class='notice'>You turn the ${e(this.name)} ${this.active ? "on" : "off"}.</span>`);
    const fuel = this.loadedTank?.air.get("plasma") ?? 0;
    const state = this.active ? "<font color='green'>on</font>" : "<font color='red'>off</font>";
    investigateLog(this, `turned ${state} by ${keyName(user)}. ${this.loadedTank ? `Fuel: ${Math.round(fuel / 0.29)}%` : "<font color='red'>It is empty</font>"}.`, InvestigateSubject.Singulo);
    return true;
  }
  override async attackBy(w: Item, user: Mob) {
    if (w.isType("/obj/item/tank/internals/plasma")) {
      if (!this.anchored) return user.toChat(`<span class='warning'>${e(this.name)} needs to be secured to the floor first!</span>`), true;
      if (this.loadedTank) return user.toChat("<span class='warning'>There's already a plasma tank loaded!</span>"), true;
      if (this.panelOpen) return user.toChat("<span class='warning'>Close the maintenance panel first!</span>"), true;
      if (!user.transferItemTo(w, this)) return true;
      this.loadedTank = w as Tank;
      this.updateIcon();
      return true;
    }
    if ((w as Item & { getId?(): unknown }).getId?.()) {
      if (this.allowed(user)) {
        if (this.active) {
          this.locked = !this.locked;
          user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the controls.</span>`);
        } else user.toChat(`<span class='warning'>The controls can only be locked when ${e(this.name)} is active!</span>`);
      } else user.toChat("<span class='danger'>Access denied.</span>");
      return true;
    }
    return super.attackBy(w, user);
  }
  override canBeUnfastenWrench(user: Mob, silent = false): number {
    if (this.loadedTank) {
      if (!silent) user.toChat("<span class='warning'>Remove the plasma tank first!</span>");
      return FAILED_UNFASTEN;
    }
    return super.canBeUnfastenWrench(user, silent);
  }
  override async defaultUnfastenWrench(user: Mob, I: Item, time = 20): Promise<number> {
    const r = await super.defaultUnfastenWrench(user, I, time);
    if (r === SUCCESSFUL_UNFASTEN) {
      if (this.anchored) this.connectToNetwork();
      else this.disconnectFromNetwork();
    }
    return r;
  }
  override async wrenchAct(user: Mob, tool: Item) {
    await this.defaultUnfastenWrench(user, tool);
    return true;
  }
  override screwdriverAct(user: Mob, tool: Item) {
    if (this.loadedTank) {
      user.toChat("<span class='warning'>Remove the plasma tank first!</span>");
    } else this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, tool);
    return true;
  }
  override crowbarAct(user: Mob, I: Item) {
    if (this.loadedTank) {
      if (this.locked) return user.toChat("<span class='warning'>The controls are locked!</span>"), true;
      this.eject();
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    user.toChat("<span class='warning'>There isn't a tank loaded!</span>");
    return true;
  }
  override multitoolAct(user: Mob) {
    if (!isStationLevel(this.z) && !SSresearch.scienceTech) return user.toChat(`<span class='warning'>${e(this.name)} isn't linked to a research system!</span>`), true;
    if (this.locked) return user.toChat(`<span class='warning'>${e(this.name)} is locked!</span>`), true;
    if (this.active) return user.toChat(`<span class='warning'>${e(this.name)} is currently active, producing ${this.bitcoinmining ? "research points" : "power"}.</span>`), true;
    this.bitcoinmining = !this.bitcoinmining;
    user.toChat(`<span class='warning'>You ${this.bitcoinmining ? "enable" : "disable"} the research point production feature of ${e(this.name)}.</span>`);
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.active) {
      if (!this.bitcoinmining) l.push(`<span class='notice'>${e(this.name)}'s display states that it has stored <b>${displayJoules(this.storedEnergy * 2)}</b>, and is processing <b>${displayPower(this.output())}</b>.</span>`);
      else l.push(`<span class='notice'>${e(this.name)}'s display states that it has stored a total of <b>${this.storedEnergy * RAD_COLLECTOR_MINING_CONVERSION_RATE}</b>, and is producing ${this.output() * RAD_COLLECTOR_MINING_CONVERSION_RATE} research points per minute.</span>`);
    } else if (!this.bitcoinmining) l.push(`<span class='notice'><b>${e(this.name)}'s display displays the words:</b> "Power production mode. Please insert <b>Plasma</b>. Use a multitool to change production modes."</span>`);
    else l.push(`<span class='notice'><b>${e(this.name)}'s display displays the words:</b> "Research point production mode. Please insert <b>Tritium</b> and <b>Oxygen</b>. Use a multitool to change production modes."</span>`);
    return l;
  }
  /** return_analyzable_air() */
  returnAnalyzableAir(): GasMixture | null {
    return this.loadedTank?.returnAnalyzableAir() ?? null;
  }
  override objBreak() {
    if (this.stat & BROKEN || this.flags1 & NODECONSTRUCT_1) return;
    this.eject();
    this.stat |= BROKEN;
  }
  eject() {
    this.locked = false;
    const z = this.loadedTank;
    if (!z) return;
    const t = this.getTurf();
    if (t) z.forceMove(t);
    this.loadedTank = null;
    if (this.active) this.togglePower();
    else this.updateIcon();
  }
  override radAct(pulse: number) {
    super.radAct(pulse);
    if (this.loadedTank && this.active && pulse > RAD_COLLECTOR_EFFICIENCY) this.storedEnergy += (pulse - RAD_COLLECTOR_EFFICIENCY) * RAD_COLLECTOR_COEFFICIENT;
  }
  override updateIconState() {
    this.iconState = this.active ? "ca_on" : "ca";
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.loadedTank) o.push({ icon: this.icon, state: "ptank", layer: 0.05 });
    if (!(this.stat & (NOPOWER | BROKEN)) && this.active) o.push({ icon: this.icon, state: "on", layer: 0.06 });
    return o;
  }
  togglePower() {
    this.active = !this.active;
    this.flick(this.active ? "ca_active" : "ca_deactive");
    this.updateIcon();
  }
}

registerType("/obj/machinery/power/supermatter_crystal", Supermatter);
registerType("/obj/machinery/power/emitter", Emitter);

/** /obj/machinery/power/emitter/energycannon (awaymissions/mission_code/challenge.dm): welded down, always on, needing
 * no power, and with no parts to refresh */
export class EnergyCannon extends Emitter {
  override type = "/obj/machinery/power/emitter/energycannon";
  override initialize() {
    super.initialize();
    // Mapped welded (state = 2), not the wrenched an ordinary mapped emitter is set to
    this.state = EMITTER_WELDED;
    this.updateIcon();
  }
  override refreshParts() {}
}
registerType("/obj/machinery/power/emitter/energycannon", EnergyCannon);
registerType("/obj/machinery/power/rad_collector", RadCollector);
