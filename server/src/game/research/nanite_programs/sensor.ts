// Programs that send a signal code when a certain condition is met (nanite_programs/sensor.dm)
import type { Mob } from "../../../engine/mob";
import { prompts } from "../../input";
import { MAX_MESSAGE_LEN } from "../../speech";
import { clamp } from "../../util";
import { NaniteProgram, naniteSignal, promptCode, registerProgram, relays } from "../nanites";

/** One hour */
const MAX_DELAY = 3600;

class Sensor extends NaniteProgram {
  sentCode = 0;
  /** The condition already held the last time, and was reported */
  protected spent = false;

  override async setExtraSetting(user: Mob, setting: string) {
    if (setting === "Sent Code") this.sentCode = (await promptCode(user, this.name, "Set the sent code (1-9999):")) ?? this.sentCode;
  }
  override getExtraSetting(setting: string): string | number | null {
    return setting === "Sent Code" ? this.sentCode : null;
  }
  protected override copyExtraSettingsTo(target: this) {
    target.sentCode = this.sentCode;
  }
  protected checkEvent(): boolean {
    return false;
  }
  protected sendCode() {
    if (this.activated) naniteSignal(this.host, this.sentCode, `a ${this.name} program`);
  }
  /** True only as a condition starts to hold */
  protected onRise(detected: boolean) {
    const rose = detected && !this.spent;
    this.spent = detected;
    return rose;
  }
  override activeEffect() {
    if (this.sentCode && this.checkEvent()) this.sendCode();
  }
}

/** Signal Repeater */
class Repeater extends Sensor {
  /** In seconds */
  delay = 0;
  override async setExtraSetting(user: Mob, setting: string) {
    await super.setExtraSetting(user, setting);
    if (setting !== "Delay") return;
    const delay = await prompts.num(user, this.name, "Set the delay in seconds:");
    if (delay !== null) this.delay = clamp(Math.round(delay), 0, MAX_DELAY);
  }
  override getExtraSetting(setting: string) {
    return setting === "Delay" ? `${this.delay} seconds` : super.getExtraSetting(setting);
  }
  protected override copyExtraSettingsTo(target: this) {
    super.copyExtraSettingsTo(target);
    target.delay = this.delay;
  }
  override trigger() {
    if (!super.trigger()) return false;
    this.addTimer(() => this.sendCode(), this.delay * 1000);
    return true;
  }
}

/** Relay Signal Repeater */
class RelayRepeater extends Repeater {
  relayChannel = 0;
  override async setExtraSetting(user: Mob, setting: string) {
    await super.setExtraSetting(user, setting);
    if (setting === "Relay Channel") this.relayChannel = (await promptCode(user, this.name, "Set the relay channel (1-9999):")) ?? this.relayChannel;
  }
  override getExtraSetting(setting: string) {
    return setting === "Relay Channel" ? this.relayChannel : super.getExtraSetting(setting);
  }
  protected override copyExtraSettingsTo(target: this) {
    super.copyExtraSettingsTo(target);
    target.relayChannel = this.relayChannel;
  }
  protected override sendCode() {
    if (!this.activated || !this.relayChannel) return;
    for (const N of [...relays]) N.relaySignal(this.sentCode, this.relayChannel, `a ${this.name} program`);
  }
}

/** A sensor of whether some amount is above or below a target */
abstract class ThresholdSensor extends Sensor {
  above = true;
  threshold = 50;
  protected abstract readonly setting: string;
  protected abstract readonly thresholdPrompt: string;
  protected abstract readonly min: number;
  protected abstract readonly max: number;
  protected readonly unit: string = "%";
  protected abstract measure(): number;

  override async setExtraSetting(user: Mob, setting: string) {
    await super.setExtraSetting(user, setting);
    if (setting === "Direction") this.above = !this.above;
    if (setting !== this.setting) return;
    const threshold = await prompts.num(user, this.name, this.thresholdPrompt);
    if (threshold !== null) this.threshold = clamp(Math.round(threshold), this.min, this.max);
  }
  override getExtraSetting(setting: string) {
    if (setting === "Direction") return this.above ? "Above" : "Below";
    if (setting === this.setting) return this.unit ? `${this.threshold}${this.unit}` : this.threshold;
    return super.getExtraSetting(setting);
  }
  protected override copyExtraSettingsTo(target: this) {
    super.copyExtraSettingsTo(target);
    target.above = this.above;
    target.threshold = this.threshold;
  }
  protected override checkEvent() {
    return this.onRise(this.measure() >= this.threshold === this.above);
  }
}

/** Health Sensor */
class HealthSensor extends ThresholdSensor {
  protected readonly setting = "Health Percent";
  protected readonly thresholdPrompt = "Set the health percentage:";
  protected readonly min = -99;
  protected readonly max = 100;
  protected measure() {
    return (this.host.health / this.host.maxHealth) * 100;
  }
}

/** Nanite Volume Sensor */
class VolumeSensor extends ThresholdSensor {
  protected readonly setting = "Nanite Percent";
  protected readonly thresholdPrompt = "Set the nanite percentage:";
  protected readonly min = 1;
  protected readonly max = 100;
  protected measure() {
    const { naniteVolume, maxNanites, safetyThreshold } = this.nanites!;
    return ((naniteVolume - safetyThreshold) / (maxNanites - safetyThreshold)) * 100;
  }
}

const DAMAGE_TYPES = { Brute: "brute", Burn: "burn", Toxin: "tox", Oxygen: "oxy", Cellular: "clone" } as const;
type DamageName = keyof typeof DAMAGE_TYPES;

/** Damage Sensor */
class DamageSensor extends ThresholdSensor {
  damageType: DamageName = "Brute";
  protected readonly setting = "Damage";
  protected readonly thresholdPrompt = "Set the damage threshold:";
  protected readonly min = 0;
  protected readonly max = 500;
  protected override readonly unit = "";
  override async setExtraSetting(user: Mob, setting: string) {
    await super.setExtraSetting(user, setting);
    if (setting !== "Damage Type") return;
    const type = await prompts.choose(user, `${this.name}: Choose the damage type`, Object.keys(DAMAGE_TYPES));
    if (type) this.damageType = type as DamageName;
  }
  override getExtraSetting(setting: string) {
    return setting === "Damage Type" ? this.damageType : super.getExtraSetting(setting);
  }
  protected override copyExtraSettingsTo(target: this) {
    super.copyExtraSettingsTo(target);
    target.damageType = this.damageType;
  }
  protected measure() {
    return this.host.getDamageAmount(DAMAGE_TYPES[this.damageType]);
  }
}

/** Critical Health Sensor */
class CritSensor extends Sensor {
  protected override checkEvent() {
    return this.onRise(this.host.inCritical());
  }
}

/** Death Sensor */
class DeathSensor extends Sensor {
  override onDeath() {
    this.sendCode();
  }
}

/** Voice Sensor */
class VoiceSensor extends Sensor {
  sentence = "";
  inclusive = true;
  override async setExtraSetting(user: Mob, setting: string) {
    await super.setExtraSetting(user, setting);
    if (setting === "Sentence") {
      const sentence = await prompts.text(user, "Sentence", "Choose the sentence that triggers the sensor.", MAX_MESSAGE_LEN, this.sentence);
      if (sentence) this.sentence = sentence;
    } else if (setting === "Inclusive Mode") {
      const mode = await prompts.choose(user, `${this.name}: Should the sensor detect the sentence if contained within another sentence?`, ["Inclusive", "Exclusive"]);
      if (mode) this.inclusive = mode === "Inclusive";
    }
  }
  override getExtraSetting(setting: string) {
    if (setting === "Sentence") return this.sentence;
    if (setting === "Inclusive Mode") return this.inclusive ? "Inclusive" : "Exclusive";
    return super.getExtraSetting(setting);
  }
  protected override copyExtraSettingsTo(target: this) {
    super.copyExtraSettingsTo(target);
    target.sentence = this.sentence;
    target.inclusive = this.inclusive;
  }
  override onHear(message: string) {
    if (this.sentence && (this.inclusive ? message.includes(this.sentence) : message === this.sentence)) this.sendCode();
  }
}

registerProgram("sensor", Sensor);
registerProgram("sensor/repeat", Repeater);
registerProgram("sensor/relay_repeat", RelayRepeater);
registerProgram("sensor/health", HealthSensor);
registerProgram("sensor/crit", CritSensor);
registerProgram("sensor/death", DeathSensor);
registerProgram("sensor/nanite_volume", VolumeSensor);
registerProgram("sensor/damage", DamageSensor);
registerProgram("sensor/voice", VoiceSensor);
