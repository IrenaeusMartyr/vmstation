// Programs that are generally useful for population control and non-harmful suppression (nanite_programs/suppression.dm)
import { escapeHtml } from "../../../engine/atom";
import { Stat, type Mob } from "../../../engine/mob";
import { Trait } from "../../../engine/traits";
import { hallucinate } from "../../hallucination";
import { prompts } from "../../input";
import { investigateLog, InvestigateSubject } from "../../investigate";
import { Carbon } from "../../mobs/human";
import { livingSay, MAX_MESSAGE_LEN } from "../../speech";
import { rand } from "../../util";
import { NaniteProgram, registerProgram, promptCode } from "../nanites";

const SOURCE = "nanites";

/** Sleep Induction */
class Sleepy extends NaniteProgram {
  override trigger() {
    if (!super.trigger()) return false;
    const host = this.host;
    host.toChat("<span class='warning'>You start to feel very sleepy...</span>");
    host.drowsyness += 20;
    host.addTimer(() => host.sleeping(20000), rand(60, 200) * 100);
    return true;
  }
}

/** Paralysis */
class Paralyzing extends NaniteProgram {
  override activeEffect() {
    this.host.stun(4000);
  }
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    this.host.toChat("<span class='warning'>Your muscles seize! You can't move!</span>");
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.host.toChat("<span class='notice'>Your muscles relax, and you can move again.</span>");
  }
}

/** Electric Shock */
class Shocking extends NaniteProgram {
  override trigger() {
    if (!super.trigger()) return false;
    this.host.electrocuteAct(rand(5, 10), "shock nanites", 1, true);
    return true;
  }
}

/** Neural Shock */
class NeuralShock extends NaniteProgram {
  override trigger() {
    if (!super.trigger()) return false;
    this.host.playSound("sparks", 75, true, -1);
    this.host.paralyze(8000);
    return true;
  }
}

/** A trait on the host for as long as it runs */
abstract class TraitProgram extends NaniteProgram {
  protected abstract readonly trait: Trait;
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    this.host.traits.add(this.trait, SOURCE);
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.host.traits.delete(this.trait, SOURCE);
  }
}
/** Pacification */
class Pacifying extends TraitProgram {
  protected readonly trait = Trait.Pacifism;
}
/** Mute */
class Muting extends TraitProgram {
  protected readonly trait = Trait.Mute;
}

/** Blindness */
class Blinding extends NaniteProgram {
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    this.host.becomeBlind(SOURCE);
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.host.cureBlind(SOURCE);
  }
}

/** Death Simulation */
class FakeDeath extends NaniteProgram {
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    this.host.emote("deathgasp");
    this.host.fakedeath(SOURCE);
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.host.cureFakedeath(SOURCE);
  }
}

/** /datum/nanite_program/triggered/comm: can receive transmissions from a communication remote for customized messages */
class CommProgram extends NaniteProgram {
  commCode = 0;
  protected readonly codePrompt: string = "Set the communication code (1-9999) or set to 0 to disable external signals.";

  receiveCommSignal(signalCommCode: number, commMessage: string, commSource: string) {
    if (!this.activated || !this.commCode || signalCommCode !== this.commCode) return;
    investigateLog(this.host, `'s ${escapeHtml(this.name)} nanite program was messaged by ${commSource} with comm code ${signalCommCode} and message '${commMessage}'.`, InvestigateSubject.Nanites);
    this.trigger(commMessage);
  }
  override async setExtraSetting(user: Mob, setting: string) {
    if (setting === "Comm Code") this.commCode = (await promptCode(user, this.name, this.codePrompt, 0)) ?? this.commCode;
  }
  override getExtraSetting(setting: string): string | number | null {
    return setting === "Comm Code" ? this.commCode : null;
  }
  protected override copyExtraSettingsTo(target: this) {
    target.commCode = this.commCode;
  }
}

/** Forced Speech */
class Speech extends CommProgram {
  sentence = "";
  override async setExtraSetting(user: Mob, setting: string) {
    await super.setExtraSetting(user, setting);
    if (setting !== "Sentence") return;
    const sentence = await prompts.text(user, "Sentence", "Choose the sentence that the host will be forced to say.", MAX_MESSAGE_LEN, this.sentence);
    // Emotes are abusable, like surrender
    if (sentence && !sentence.startsWith("*")) this.sentence = sentence;
  }
  override getExtraSetting(setting: string) {
    return setting === "Sentence" ? this.sentence : super.getExtraSetting(setting);
  }
  protected override copyExtraSettingsTo(target: this) {
    super.copyExtraSettingsTo(target);
    target.sentence = this.sentence;
  }
  override trigger(commMessage?: string) {
    if (!super.trigger()) return false;
    if (this.host.stat === Stat.Dead) return true;
    this.host.toChat("<span class='warning'>You feel compelled to speak...</span>");
    livingSay(this.host, commMessage || this.sentence, { forced: "nanite speech" });
    return true;
  }
}

/** Skull Echo */
class Voice extends CommProgram {
  message = "";
  override async setExtraSetting(user: Mob, setting: string) {
    await super.setExtraSetting(user, setting);
    if (setting !== "Message") return;
    const message = await prompts.text(user, "Message", "Choose the message sent to the host.", MAX_MESSAGE_LEN, this.message);
    if (message) this.message = message;
  }
  override getExtraSetting(setting: string) {
    return setting === "Message" ? this.message : super.getExtraSetting(setting);
  }
  protected override copyExtraSettingsTo(target: this) {
    super.copyExtraSettingsTo(target);
    target.message = this.message;
  }
  override trigger(commMessage?: string) {
    if (!super.trigger()) return false;
    if (this.host.stat === Stat.Dead) return true;
    this.host.toChat(`<i>You hear a strange, robotic voice in your head...</i> "<span class='robot'>${escapeHtml(commMessage || this.message)}</span>"`);
    return true;
  }
}

/** One choice of hallucination: which one it starts, and what can be picked about it */
interface HallucinationType {
  kind: string;
  prompt?: string;
  details?: string[];
}
const HALLUCINATION_TYPES: Record<string, HallucinationType> = {
  Message: { kind: "chat" },
  Battle: { kind: "battle", prompt: "Choose the hallucination battle type", details: ["laser", "disabler", "esword", "gun", "stunprod", "harmbaton", "bomb"] },
  Sound: { kind: "sounds", prompt: "Choose the hallucination sound", details: ["airlock", "airlock pry", "console", "explosion", "far explosion", "mech", "glass", "alarm", "beepsky", "wall decon", "door hack"] },
  "Weird Sound": { kind: "weird_sounds", prompt: "Choose the hallucination sound", details: ["phone", "hallelujah", "highlander", "laughter", "hyperspace", "game over", "creepy", "tesla"] },
  "Station Message": { kind: "stationmessage", prompt: "Choose the hallucination station message", details: ["ratvar", "shuttle dock", "blob alert", "malf ai", "meteors", "supermatter"] },
  Health: { kind: "hudscrew", prompt: "Choose the health status", details: ["critical", "dead", "healthy"] },
  Alert: { kind: "fake_alert", prompt: "Choose the alert", details: ["not_enough_oxy", "not_enough_tox", "not_enough_co2", "too_much_oxy", "too_much_co2", "too_much_tox", "newlaw", "nutrition", "charge", "gravity", "fire", "locked", "hacked", "temphot", "tempcold", "pressure"] },
  Fire: { kind: "fire" },
  Shock: { kind: "shock" },
  "Plasma Flood": { kind: "fake_flood" },
};

/** Hallucination: a random one unless it's set to something */
class Hallucination extends CommProgram {
  protected override readonly codePrompt = "(Only for Message) Set the communication code (1-9999) or set to 0 to disable external signals.";
  halType: string | null = null;
  halDetails: string | null = null;

  override async setExtraSetting(user: Mob, setting: string) {
    await super.setExtraSetting(user, setting);
    if (setting !== "Hallucination Type") return;
    const choice = await prompts.choose(user, `${this.name}: Choose the hallucination type`, ["Random", ...Object.keys(HALLUCINATION_TYPES)]);
    if (!choice) return;
    if (choice === "Random") {
      this.halType = this.halDetails = null;
      return;
    }
    this.halType = choice;
    if (choice === "Message") {
      const message = await prompts.text(user, "Message", "Choose the message the host will hear, or leave empty for random messages.", MAX_MESSAGE_LEN, this.halDetails ?? "");
      if (message) this.halDetails = message;
      return;
    }
    const { prompt, details } = HALLUCINATION_TYPES[choice];
    if (!prompt || !details) return;
    const detail = await prompts.choose(user, `${this.name}: ${prompt}`, ["random", ...details]);
    this.halDetails = !detail || detail === "random" ? null : detail === "critical" ? "crit" : detail;
  }
  override getExtraSetting(setting: string) {
    return setting === "Hallucination Type" ? (this.halType ?? "Random") : super.getExtraSetting(setting);
  }
  protected override copyExtraSettingsTo(target: this) {
    super.copyExtraSettingsTo(target);
    target.halType = this.halType;
    target.halDetails = this.halDetails;
  }
  override trigger(commMessage?: string) {
    if (!super.trigger()) return false;
    const host = this.host;
    // Only the message hallucination can be given its line by a communication remote
    if ((commMessage && this.halType !== "Message") || !(host instanceof Carbon)) return true;
    const type = this.halType && HALLUCINATION_TYPES[this.halType];
    if (!type) {
      host.hallucination += 15;
      return true;
    }
    const detail = commMessage || this.halDetails || undefined;
    hallucinate(host, type.kind, true, detail && type.kind === "chat" ? escapeHtml(detail) : detail);
    return true;
  }
}

registerProgram("triggered/sleepy", Sleepy);
registerProgram("paralyzing", Paralyzing);
registerProgram("triggered/shocking", Shocking);
registerProgram("triggered/stun", NeuralShock);
registerProgram("pacifying", Pacifying);
registerProgram("blinding", Blinding);
registerProgram("mute", Muting);
registerProgram("fake_death", FakeDeath);
registerProgram("triggered/comm", CommProgram);
registerProgram("triggered/comm/speech", Speech);
registerProgram("triggered/comm/voice", Voice);
registerProgram("triggered/comm/hallucination", Hallucination);
