// The mild brain traumas (datums/brain_damage/mild.dm and phobia.dm): the most common, generally minor annoyances,
// cured with mannitol and patience, though brain surgery still works. Most of the old brain damage effects went to
// the dumbness trauma.
import path from "node:path";
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Turf } from "../../engine/turf";
import { Obj } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { resolvedVars } from "../../engine/typetree";
import { DATA } from "../../config";
import { readJson } from "../../util/json";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { stringsFile } from "../strings";
import { pick, prob, rand, pickNTake, shuffle } from "../util";
import { addMoodEvent, clearMoodEvent } from "../mood";
import { livingSay } from "../speech";
import { applyStatus, removeStatus } from "../status_effects";
import { BrainTrauma, registerTrauma, newTrauma, brainDamageLine, TRAUMA_TRAIT, type HearingArgs, type SpeechArgs } from "./traumas";

class Hallucinations extends BrainTrauma {
  override onLife() {
    const o = this.owner!;
    o.hallucination = Math.min(o.hallucination + 10, 50);
  }
  override onLose(silent = false) {
    this.owner!.hallucination = 0;
    super.onLose(silent);
  }
}

class Stuttering extends BrainTrauma {
  override onLife() {
    const o = this.owner!;
    o.stuttering = Math.min(o.stuttering + 5, 25);
  }
  override onLose(silent = false) {
    this.owner!.stuttering = 0;
    super.onLose(silent);
  }
}

class Dumbness extends BrainTrauma {
  override onGain() {
    const o = this.owner!;
    o.traits.add(Trait.Dumb, TRAUMA_TRAIT);
    addMoodEvent(o, "dumb", "oblivious");
    super.onGain();
  }
  override onLife() {
    const o = this.owner!;
    o.derpspeech = Math.min(o.derpspeech + 5, 25);
    if (prob(3)) o.emote("drool", false);
    else if (o.stat === Stat.Conscious && prob(3)) livingSay(o, brainDamageLine(), { forced: "brain damage" });
  }
  override onLose(silent = false) {
    const o = this.owner!;
    o.traits.delete(Trait.Dumb, TRAUMA_TRAIT);
    o.derpspeech = 0;
    clearMoodEvent(o, "dumb");
    super.onLose(silent);
  }
}

class SpeechImpediment extends BrainTrauma {
  override onGain() {
    this.owner!.traits.add(Trait.UnintelligibleSpeech, TRAUMA_TRAIT);
    super.onGain();
  }
  override onLose(silent = false) {
    this.owner!.traits.delete(Trait.UnintelligibleSpeech, TRAUMA_TRAIT);
    super.onLose(silent);
  }
}

class Concussion extends BrainTrauma {
  override onLife() {
    const o = this.owner!;
    if (!prob(5)) return;
    switch (rand(1, 11)) {
      case 1:
        o.vomit();
        break;
      case 2:
      case 3:
        o.dizziness += 10;
        break;
      case 4:
      case 5:
        o.confused += 10;
        o.blurEyes(10);
        break;
      case 6:
      case 7:
      case 8:
      case 9:
        o.slurring += 30;
        break;
      case 10:
        o.toChat("<span class='notice'>You forget for a moment what you were doing.</span>");
        o.stun(2000);
        break;
      case 11:
        o.toChat("<span class='warning'>You faint.</span>");
        o.unconscious(8000);
        break;
    }
  }
}

/** Anosognosia */
class Healthy extends BrainTrauma {
  override onGain() {
    this.owner!.screwyHud = "healthy";
    super.onGain();
  }
  override onLife() {
    const o = this.owner!;
    // Just in case of hallucinations
    o.screwyHud = "healthy";
    // No pain, no fatigue
    o.adjustStaminaLoss(-5);
  }
  override onLose(silent = false) {
    this.owner!.screwyHud = "";
    super.onLose(silent);
  }
}

class MuscleWeakness extends BrainTrauma {
  override onLife() {
    const o = this.owner!;
    let fallChance = 1;
    if (o.moveIntent === "run") fallChance += 2;
    const I = o.getActiveHeld();
    if (prob(fallChance) && !o.lying) {
      o.toChat("<span class='warning'>Your leg gives out!</span>");
      o.paralyze(3500);
    } else if (I) {
      const dropChance = 1 + I.wClass;
      if (prob(dropChance) && o.dropItem(I)) o.toChat(`<span class='warning'>You drop ${e(I.name)}!</span>`);
    } else if (prob(3)) {
      o.toChat("<span class='warning'>You feel a sudden weakness in your muscles!</span>");
      o.adjustStaminaLoss(50);
    }
  }
}

class MuscleSpasms extends BrainTrauma {
  override onGain() {
    applyStatus(this.owner!, "spasms");
    super.onGain();
  }
  override onLose(silent = false) {
    removeStatus(this.owner!, "spasms");
    super.onLose(silent);
  }
}

class NervousCough extends BrainTrauma {
  override onLife() {
    const o = this.owner!;
    if (!prob(12) || o.hasTrait(Trait.SoothedThroat)) return;
    if (prob(5)) {
      // The original's span has notice='warning' in place of class
      o.toChat(`<span notice='warning'>${pick(["You have a coughing fit!", "You can't stop coughing!"])}</span>`);
      o.immobilize(2000);
      o.emote("cough", false);
      o.addTimer(() => o.emote("cough", false), 600);
      o.addTimer(() => o.emote("cough", false), 1200);
    }
    o.emote("cough", false);
  }
}

let commonWords: Set<string> | null = null;
class ExpressiveAphasia extends BrainTrauma {
  override handleSpeech(speech: SpeechArgs) {
    let message = speech.text;
    if (message) {
      commonWords ??= new Set(stringsFile("1000_most_common.txt"));
      const split = message.split(" ");
      const out: string[] = [];
      for (let word of split) {
        let suffix = word.slice(-1);
        // Check if we have a suffix and break it out of the word
        if ([".", ",", ";", "!", ":", "?"].includes(suffix)) word = word.slice(0, -1);
        else suffix = "";
        if (commonWords.has(word.toLowerCase())) out.push(word + suffix);
        else if (prob(30) && split.length > 2) {
          out.push(pick(["uh", "erm"]));
          break;
        } else {
          const chars = shuffle([...word]);
          chars.length = Math.round(chars.length * 0.5);
          out.push(chars.join("") + suffix);
        }
      }
      message = out.join(" ");
    }
    speech.text = message.trim();
  }
}

/** "\".+\"": the quoted words of a heard message */
const QUOTED_SPOKEN_MESSAGE = /".+"/g;
class MindEcho extends BrainTrauma {
  private hearDejavu: string[] = [];
  private speakDejavu: string[] = [];
  override handleHearing(hearing: HearingArgs) {
    if (this.owner === hearing.speaker) return;
    if (this.hearDejavu.length >= 5 && prob(25)) {
      const dejaVu = pickNTake(this.hearDejavu)!;
      // The heard words are the quoted part of the message here
      hearing.message = hearing.message.includes('"') ? hearing.message.replace(QUOTED_SPOKEN_MESSAGE, `"${dejaVu}"`) : dejaVu;
      return;
    }
    if (this.hearDejavu.length >= 15) {
      if (prob(50)) {
        // Remove the oldest
        this.hearDejavu.shift();
        this.hearDejavu.push(hearing.raw);
      }
    } else this.hearDejavu.push(hearing.raw);
  }
  override handleSpeech(speech: SpeechArgs) {
    if (this.speakDejavu.length >= 5 && prob(25)) {
      speech.text = pickNTake(this.speakDejavu)!;
      return;
    }
    if (this.speakDejavu.length >= 15) {
      if (prob(50)) {
        this.speakDejavu.shift();
        this.speakDejavu.push(speech.text);
      }
    } else this.speakDejavu.push(speech.text);
  }
}

registerTrauma("/datum/brain_trauma/mild/hallucinations", Hallucinations);
registerTrauma("/datum/brain_trauma/mild/stuttering", Stuttering);
registerTrauma("/datum/brain_trauma/mild/dumbness", Dumbness);
registerTrauma("/datum/brain_trauma/mild/speech_impediment", SpeechImpediment);
registerTrauma("/datum/brain_trauma/mild/concussion", Concussion);
registerTrauma("/datum/brain_trauma/mild/healthy", Healthy);
registerTrauma("/datum/brain_trauma/mild/muscle_weakness", MuscleWeakness);
registerTrauma("/datum/brain_trauma/mild/muscle_spasms", MuscleSpasms);
registerTrauma("/datum/brain_trauma/mild/nervous_cough", NervousCough);
registerTrauma("/datum/brain_trauma/mild/expressive_aphasia", ExpressiveAphasia);
registerTrauma("/datum/brain_trauma/mild/mind_echo", MindEcho);

// ---- phobia.dm, with SStraumas' trigger tables (controllers/subsystem/traumas.dm, in data/vm/phobias.json) ----

interface PhobiaTables {
  types: string[];
  words: Record<string, string[]>;
  mobs: Record<string, string[]>;
  objs: Record<string, string[]>;
  turfs: Record<string, string[]>;
  species: Record<string, string[]>;
}
let PHOBIAS: PhobiaTables | null = null;
function SStraumas(): PhobiaTables {
  return (PHOBIAS ??= readJson<PhobiaTables>(path.join(DATA, "vm", "phobias.json")));
}
/** is_type_in_typecache() */
const isTypeIn = (type: string, cache: readonly string[] | undefined) => !!cache?.some((p) => type === p || type.startsWith(p + "/"));
/** regex("(\\b|\\A)[REGEX_QUOTE(word)]'?s*(\\b|\\Z)", "i") */
const triggerRegex = (word: string) => new RegExp(`(\\b|^)${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'?s*(\\b|$)`, "i");

export class Phobia extends BrainTrauma {
  phobiaType: string;
  private nextCheck = 0;
  private nextScare = 0;
  private readonly triggerWords: string[] | undefined;
  // Instead of cycling every atom, only cycle the relevant types
  private readonly triggerMobs: string[] | undefined;
  /** Also checked in mob equipment */
  private readonly triggerObjs: string[] | undefined;
  private readonly triggerTurfs: string[] | undefined;
  private readonly triggerSpecies: string[] | undefined;
  /** The word just heard, to wrap in the heard message */
  private heardTrigger: RegExp | null = null;

  constructor(type: string, newPhobiaType?: string) {
    super(type);
    const S = SStraumas();
    this.phobiaType = newPhobiaType || String(resolvedVars(type).phobiaType ?? "") || pick(S.types);
    this.gainText = `<span class='warning'>You start finding ${this.phobiaType} very unnerving...</span>`;
    this.loseText = `<span class='notice'>You no longer feel afraid of ${this.phobiaType}.</span>`;
    this.scanDesc += ` of ${this.phobiaType}`;
    this.triggerWords = S.words[this.phobiaType];
    this.triggerMobs = S.mobs[this.phobiaType];
    this.triggerObjs = S.objs[this.phobiaType];
    this.triggerTurfs = S.turfs[this.phobiaType];
    this.triggerSpecies = S.species[this.phobiaType];
  }

  override onClone() {
    return this.clonable ? newTrauma(this.type, this.phobiaType) : null;
  }

  override onLife() {
    const o = this.owner!;
    if (o.hasTrait(Trait.Fearless)) return;
    // is_blind()
    if (o.eyeBlind || o.hasTrait(Trait.Blind)) return;
    if (world.time <= this.nextCheck || world.time <= this.nextScare) return;
    this.nextCheck = world.time + 5000;
    const seen = world.view(o, 7);
    if (this.triggerObjs?.length) {
      for (const O of seen) {
        if (O instanceof Obj && isTypeIn(O.type, this.triggerObjs)) return this.freakOut(O);
      }
      // Check equipment for trigger items
      for (const HU of seen) {
        if (!(HU instanceof Human)) continue;
        for (const I of new Set([...HU.getAllSlots(), ...HU.held])) {
          if (!I) continue;
          if (!I.destroyed && isTypeIn(I.type, this.triggerObjs)) return this.freakOut(I);
        }
      }
    }
    if (this.triggerTurfs?.length) {
      for (const T of seen) if (T instanceof Turf && isTypeIn(T.type, this.triggerTurfs)) return this.freakOut(T);
    }
    // Make sure they aren't afraid of themselves
    if (this.triggerMobs?.length || this.triggerSpecies?.length) {
      for (const M of seen) {
        if (M === o || !(M instanceof Living)) continue;
        if (isTypeIn(M.type, this.triggerMobs)) return this.freakOut(M);
        if (M instanceof Human && this.triggerSpecies?.length && isTypeIn(M.species.type, this.triggerSpecies)) return this.freakOut(M);
      }
    }
  }

  override handleHearing(hearing: HearingArgs) {
    const o = this.owner!;
    // Words can't trigger you if you can't hear them *taps head*
    if (!o.canHear() || world.time < this.nextScare) return;
    if (o.hasTrait(Trait.Fearless)) return;
    for (const word of this.triggerWords ?? []) {
      const reg = triggerRegex(word);
      if (!reg.test(hearing.raw)) continue;
      // To react after the chat message
      this.addTimer(() => this.freakOut(null, word), 1000);
      this.heardTrigger = reg;
      break;
    }
  }

  /** reg.Replace(message, "<span class='phobia'>$1</span>"): $1 is the empty word boundary before it, so the word
   * itself is replaced by an empty phobia span, as in the original */
  override markHeard(escaped: string) {
    const reg = this.heardTrigger;
    if (!reg) return escaped;
    this.heardTrigger = null;
    return escaped.replace(reg, (_m, boundary: string) => `<span class='phobia'>${boundary}</span>`);
  }

  override handleSpeech(speech: SpeechArgs) {
    const o = this.owner!;
    if (o.hasTrait(Trait.Fearless)) return;
    for (const word of this.triggerWords ?? []) {
      if (!triggerRegex(word).test(speech.text)) continue;
      o.toChat(`<span class='warning'>You can't bring yourself to say the word "<span class='phobia'>${e(word)}</span>"!</span>`);
      speech.text = "";
    }
  }

  /** freak_out() */
  private freakOut(reason: Atom | null, triggerWord?: string) {
    const o = this.owner!;
    this.nextScare = world.time + 12000;
    if (o.stat === Stat.Dead) return;
    const message = pick(["spooks you to the bone", "shakes you up", "terrifies you", "sends you into a panic", "sends chills down your spine"]);
    if (reason) o.toChat(`<span class='userdanger'>Seeing ${e(reason.name)} ${message}!</span>`);
    else if (triggerWord) o.toChat(`<span class='userdanger'>Hearing "${e(triggerWord)}" ${message}!</span>`);
    else o.toChat(`<span class='userdanger'>Something ${message}!</span>`);
    switch (rand(1, 4)) {
      case 1:
        o.toChat("<span class='warning'>You are paralyzed with fear!</span>");
        o.stun(7000);
        o.jitter(8);
        break;
      case 2:
        o.emote("scream", false);
        o.jitter(5);
        livingSay(o, "AAAAH!!", { forced: "phobia" });
        if (reason) o.pointed(reason);
        break;
      case 3:
        o.toChat("<span class='warning'>You shut your eyes in terror!</span>");
        o.jitter(5);
        o.blindEyes(10);
        break;
      case 4:
        o.dizziness += 10;
        o.confused += 10;
        o.jitter(10);
        o.stuttering += 10;
        break;
    }
  }
}
registerTrauma("/datum/brain_trauma/mild/phobia", Phobia);
