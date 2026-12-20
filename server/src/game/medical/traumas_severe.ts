// The severe brain traumas (datums/brain_damage/severe.dm), from very annoying to completely debilitating: no
// chemical cures them, only brain surgery. Hypnosis (hypnosis.dm) is cured the same way.
import type { LanguageHolder } from "../../engine/language_holder";
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { escapeHtml as e } from "../../engine/atom";
import { Trait } from "../../engine/traits";
import { resolvedVars } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { Living, registerScreenAlert, type ScreenAlert } from "../mobs/living";
import { PARALYSIS_TRAITS } from "../mobs/bodyparts";
import { pick, prob, rand } from "../util";
import { log, LogCategory } from "../../log";
import { messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import { applyStatus, removeStatus, hasStatus } from "../status_effects";
import { halChat } from "../hallucination";
import { setHeartattack } from "./internal_organs/heart";
import { BrainTrauma, registerTrauma, TRAUMA_TRAIT } from "./traumas";

class Mute extends BrainTrauma {
  override onGain() {
    this.owner!.traits.add(Trait.Mute, TRAUMA_TRAIT);
    super.onGain();
  }
  override onLose(silent = false) {
    this.owner!.traits.delete(Trait.Mute, TRAUMA_TRAIT);
    super.onLose(silent);
  }
}

class Aphasia extends BrainTrauma {
  private prevLanguage: LanguageHolder | null = null;
  private mobLanguage: LanguageHolder | null = null;
  override onGain() {
    this.mobLanguage = this.owner!.getLanguageHolder();
    this.prevLanguage = this.mobLanguage.copy(null);
    this.mobLanguage.removeAllLanguages();
    this.mobLanguage.grantLanguage("aphasia");
    super.onGain();
  }
  override onLose(silent = false) {
    this.mobLanguage!.removeLanguage("aphasia");
    // This will also preserve languages learned during the trauma
    this.mobLanguage!.copyKnownLanguagesFrom(this.prevLanguage!);
    this.prevLanguage = null;
    this.mobLanguage = null;
    super.onLose(silent);
  }
}

class Blindness extends BrainTrauma {
  override onGain() {
    this.owner!.becomeBlind(TRAUMA_TRAIT);
    super.onGain();
  }
  override onLose(silent = false) {
    this.owner!.cureBlind(TRAUMA_TRAIT);
    super.onLose(silent);
  }
}

/** The kinds of paralysis, with the words for what can't be felt and the limbs it takes */
const PARALYSIS_KINDS: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  full: ["your body", ["l_arm", "r_arm", "l_leg", "r_leg"]],
  left: ["the left side of your body", ["l_arm", "l_leg"]],
  right: ["the right side of your body", ["r_arm", "r_leg"]],
  arms: ["your arms", ["l_arm", "r_arm"]],
  legs: ["your legs", ["l_leg", "r_leg"]],
  r_arm: ["your right arm", ["r_arm"]],
  l_arm: ["your left arm", ["l_arm"]],
  r_leg: ["your right leg", ["r_leg"]],
  l_leg: ["your left leg", ["l_leg"]],
};
class Paralysis extends BrainTrauma {
  readonly paralysisType: string;
  private readonly paralysisTraits: Trait[];
  constructor(type: string, specificType?: string) {
    super(type);
    this.paralysisType = specificType || String(resolvedVars(type).paralysisType ?? "") || pick(Object.keys(PARALYSIS_KINDS));
    const [subject, limbs] = PARALYSIS_KINDS[this.paralysisType] ?? [undefined, []];
    this.paralysisTraits = limbs.map((l) => PARALYSIS_TRAITS[l]);
    this.gainText = `<span class='warning'>You can't feel ${subject} anymore!</span>`;
    this.loseText = `<span class='notice'>You can feel ${subject} again!</span>`;
  }
  override onGain() {
    super.onGain();
    const o = this.owner!;
    for (const X of this.paralysisTraits) o.traits.add(X, "trauma_paralysis");
    for (const BP of o.bodyparts) BP.updateDisabled();
  }
  override onLose(silent = false) {
    super.onLose(silent);
    const o = this.owner!;
    for (const X of this.paralysisTraits) o.traits.delete(X, "trauma_paralysis");
    for (const BP of o.bodyparts) BP.updateDisabled();
  }
}

class Narcolepsy extends BrainTrauma {
  override onLife() {
    const o = this.owner!;
    if (o.isSleeping()) return;
    let sleepChance = 1;
    if (o.moveIntent === "run") sleepChance += 2;
    if (o.drowsyness) sleepChance += 3;
    if (prob(sleepChance)) {
      o.toChat("<span class='warning'>You fall asleep.</span>");
      o.sleeping(6000);
    } else if (!o.drowsyness && prob(sleepChance * 2)) {
      o.toChat("<span class='warning'>You feel tired...</span>");
      o.drowsyness += 10;
    }
  }
}

class Monophobia extends BrainTrauma {
  private stress = 0;
  override onGain() {
    super.onGain();
    if (this.checkAlone()) this.owner!.toChat("<span class='warning'>You feel really lonely...</span>");
    else this.owner!.toChat("<span class='notice'>You feel safe, as long as you have people around you.</span>");
  }
  override onLife() {
    if (this.checkAlone()) {
      this.stress = Math.min(this.stress + 0.5, 100);
      if (this.stress > 10 && prob(5)) this.stressReaction();
    } else this.stress = Math.max(this.stress - 4, 0);
  }
  private checkAlone() {
    const o = this.owner!;
    if (o.hasTrait(Trait.Blind)) return true;
    for (const M of world.oview(o, 7)) {
      // Ghosts ain't people
      if (!(M instanceof Living)) continue;
      if (M.isType("/mob/living/simple_animal/pet") || M.userkey) return false;
    }
    return true;
  }
  private stressReaction() {
    const o = this.owner!;
    if (o.stat !== Stat.Conscious) return;
    // Things get psychosomatic from here on
    const highStress = this.stress > 60;
    switch (rand(1, 6)) {
      case 1:
        o.toChat(highStress ? "<span class='warning'>You feel really sick at the thought of being alone!</span>" : "<span class='warning'>You feel sick...</span>");
        // Blood vomit if high stress
        o.addTimer(() => o.vomit(highStress ? 1 : 0), 5000);
        break;
      case 2:
        o.toChat(highStress ? "<span class='warning'>You feel weak and scared! If only you weren't alone...</span>" : "<span class='warning'>You can't stop shaking...</span>");
        o.dizziness += 20;
        o.confused += 20;
        o.jitter(20);
        if (highStress) o.adjustStaminaLoss(50);
        break;
      case 3:
      case 4:
        if (!highStress) o.toChat("<span class='warning'>You feel really lonely...</span>");
        else {
          o.toChat("<span class='warning'>You're going mad with loneliness!</span>");
          o.hallucination += 30;
        }
        break;
      case 5:
        if (!highStress) {
          o.toChat("<span class='warning'>Your heart skips a beat.</span>");
          o.adjustOxyLoss(8);
        } else if (prob(15) && o instanceof Human) {
          setHeartattack(o, true);
          o.toChat("<span class='userdanger'>You feel a stabbing pain in your heart!</span>");
        } else {
          o.toChat("<span class='userdanger'>You feel your heart lurching in your chest...</span>");
          o.adjustOxyLoss(8);
        }
        break;
    }
  }
}

class Discoordination extends BrainTrauma {
  override onGain() {
    this.owner!.traits.add(Trait.MonkeyLike, TRAUMA_TRAIT);
    super.onGain();
  }
  override onLose(silent = false) {
    this.owner!.traits.delete(Trait.MonkeyLike, TRAUMA_TRAIT);
    super.onLose(silent);
  }
}

class Pacifism extends BrainTrauma {
  override onGain() {
    this.owner!.traits.add(Trait.Pacifism, TRAUMA_TRAIT);
    super.onGain();
  }
  override onLose(silent = false) {
    this.owner!.traits.delete(Trait.Pacifism, TRAUMA_TRAIT);
    super.onLose(silent);
  }
}

class HypnoticStupor extends BrainTrauma {
  /** Hypnosis must be cleared separately, but brain surgery should get rid of both anyway */
  override onLose(silent = false) {
    super.onLose(silent);
    removeStatus(this.owner!, "trance");
  }
  override onLife() {
    const o = this.owner!;
    if (prob(1) && !hasStatus(o, "trance")) applyStatus(o, "trance", rand(100, 300), false);
  }
}

registerTrauma("/datum/brain_trauma/severe/mute", Mute);
registerTrauma("/datum/brain_trauma/severe/aphasia", Aphasia);
registerTrauma("/datum/brain_trauma/severe/blindness", Blindness);
registerTrauma("/datum/brain_trauma/severe/paralysis", Paralysis);
registerTrauma("/datum/brain_trauma/severe/narcolepsy", Narcolepsy);
registerTrauma("/datum/brain_trauma/severe/monophobia", Monophobia);
registerTrauma("/datum/brain_trauma/severe/discoordination", Discoordination);
registerTrauma("/datum/brain_trauma/severe/pacifism", Pacifism);
registerTrauma("/datum/brain_trauma/severe/hypnotic_stupor", HypnoticStupor);

// ---- hypnosis.dm: the phrase heard in a trance becomes your highest priority ----

/** /obj/screen/alert/hypnosis, its description set to the phrase */
class HypnosisAlert implements ScreenAlert {
  desc = "";
  hudEntry() {
    return { desc: this.desc };
  }
  destroy() {}
}
registerScreenAlert("/obj/screen/alert/hypnosis", () => new HypnosisAlert());

class Hypnosis extends BrainTrauma {
  readonly hypnoticPhrase: string;
  private readonly targetPhrase: RegExp | null = null;
  constructor(type: string, phrase?: string) {
    super(type);
    // With no phrase the original qdels it and carries on: it's still gained, with an empty phrase
    this.hypnoticPhrase = phrase ?? "";
    try {
      // The phrase goes into the pattern as it is, unquoted
      this.targetPhrase = new RegExp(`(\\b${this.hypnoticPhrase}\\b)`, "ig");
    } catch (err) {
      console.warn(`${err} making the hypnosis phrase pattern`);
    }
  }
  override onGain() {
    const o = this.owner!;
    const phrase = e(this.hypnoticPhrase);
    messageAdminsHtml(`${e(keyName(o))} was hypnotized with the phrase '${e(phrase)}'.`);
    log(LogCategory.Game, `${keyName(o)} was hypnotized with the phrase '${this.hypnoticPhrase}'.`);
    o.toChat(`<span class='reallybig hypnophrase'>${phrase}</span>`);
    o.toChat(`<span class='notice'>${pick(["You feel your thoughts focusing on this phrase... you can't seem to get it out of your head.",
      "Your head hurts, but this is all you can think of. It must be vitally important.",
      "You feel a part of your mind repeating this over and over. You need to follow these words.",
      "Something about this sounds... right, for some reason. You feel like you should follow these words.",
      "These words keep echoing in your mind. You find yourself completely fascinated by them."])}</span>`);
    o.toChat("<span class='boldwarning'>You've been hypnotized by this sentence. You must follow these words. If it isn't a clear order, you can freely interpret how to do so,\t\t\t\t\t\t\t\t\t\tas long as you act like the words are your highest priority.</span>");
    const alert = o.throwAlert("hypnosis", "/obj/screen/alert/hypnosis") as HypnosisAlert | null;
    if (alert) alert.desc = `"${phrase}"... your mind seems to be fixated on this concept.`;
    super.onGain();
  }
  override onLose(silent = false) {
    const o = this.owner!;
    const phrase = e(this.hypnoticPhrase);
    messageAdminsHtml(`${e(keyName(o))} is no longer hypnotized with the phrase '${e(phrase)}'.`);
    log(LogCategory.Game, `${keyName(o)} is no longer hypnotized with the phrase '${this.hypnoticPhrase}'.`);
    o.toChat(`<span class='userdanger'>You suddenly snap out of your hypnosis. The phrase '${phrase}' no longer feels important to you.</span>`);
    o.clearAlert("hypnosis");
    super.onLose(silent);
  }
  override onLife() {
    if (!prob(2)) return;
    const o = this.owner!;
    if (rand(1, 2) === 1) o.toChat(`<i>...${e(this.hypnoticPhrase.toLowerCase())}...</i>`);
    // new /datum/hallucination/chat(owner, TRUE, FALSE, phrase): a line of chat from someone nearby
    else void halChat(o, false, `<span class='hypnophrase'>${e(this.hypnoticPhrase)}</span>`);
  }
  override markHeard(escaped: string) {
    const reg = this.targetPhrase;
    return reg ? escaped.replace(reg, "<span class='hypnophrase'>$1</span>") : escaped;
  }
}
registerTrauma("/datum/brain_trauma/hypnosis", Hypnosis);
