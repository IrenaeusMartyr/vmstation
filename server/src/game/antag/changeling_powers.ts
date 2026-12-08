// Changeling powers, ported from modules/antagonists/changeling/changeling_power.dm and powers/*.dm: the power
// base class (an action button that spends chemicals) and the powers that aren't stings, organic weapons or
// organic suits (those are in changeling_stings.ts and changeling_mutations.ts).
import { MovementType } from "../../engine/movable";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { resolvedVars } from "../../engine/typetree";
import { dirTo } from "@vmstation/shared";
import { Carbon, Human } from "../mobs/human";
import { Living, GRAB_AGGRESSIVE, GRAB_NECK } from "../mobs/living";
import { getMissingLimbs, regenerateLimbs, takeOverallDamage } from "../mobs/bodyparts";
import { removeAllEmbedded } from "../mobs/embedding";
import { Brain, ORGAN_VITAL, getOrgan, getOrganByType, getOrgansZone, regenerateOrgans } from "../medical/organs";
import { adjustEarDamage } from "../medical/internal_organs/ears";
import { Eyes } from "../medical/internal_organs/eyes";
import { getDNA, hasDNA } from "../genetics/dna";
import { humanize, monkeyize } from "../genetics/mutations";
import { DISEASE_SEVERITY_POSITIVE, diseasesOf } from "../disease/disease";
import { Light } from "../machinery/lights";
import { Closet } from "../objects/structures";
import { explosion, empulse } from "../explosion";
import { defineStatus, applyStatus, hasStatus, removeStatus, type StatusEffect } from "../status_effects";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { pickWeight, rand } from "../util";
import type { Headslug } from "../mobs/animals/headslug";
import { Changeling, ChangelingProfile, LING_ABSORB_RECENT_SPEECH, LING_FAKEDEATH_TIME, LingHive, changelingTransform, drainBody, isChangelingForm, lingOf, lingcheck, registerChangelingPower } from "./changeling";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;
const ACTIONS_CHANGELING = "icons/mob/actions/actions_changeling";
/** NUTRITION_LEVEL_WELL_FED */
const NUTRITION_LEVEL_WELL_FED = 450;
/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;
/** SEE_TURFS | SEE_MOBS | SEE_OBJS */
const XRAY_SIGHT = 4 | 8 | 16;
/** The source of Reviving Stasis' fake death */
const FAKEDEATH_SOURCE = "changeling";

let nextPowerId = 0;

/**
 * /datum/action/changeling: a changeling power. Buying it calls onPurchase(), which grants the button; using it
 * checks canSting(), runs stingAction(), and spends the chemicals when that succeeds.
 */
export abstract class ChangelingPower implements MobAction {
  readonly id = `changeling_power_${nextPowerId++}`;
  abstract name: string;
  desc = "";
  /** Details shown in the cellular emporium */
  helptext = "";
  buttonIconState = "";
  readonly icon: string = ACTIONS_CHANGELING;
  readonly bg = "bg_changeling";
  /** Passive powers like the hivemind need no button */
  needsButton = true;
  /** Negative for passive abilities */
  chemicalCost = 0;
  /** The cost in genetic points: 0 is given for free, -1 can't be bought */
  dnaCost = -1;
  /** DNA needed to use this ability. Changelings always have at least 1 */
  reqDna = 0;
  reqHuman = false;
  /** Like reqDna, but only DNA gained from absorbing, not the DNA sting */
  reqAbsorbs = 0;
  /** The worst state the changeling can be in and still use it */
  reqStat = Stat.Conscious;
  /** Usable while in Reviving Stasis */
  ignoresFakedeath = false;
  /** Used by the powers that toggle */
  active = false;
  /** The mob the button was granted to */
  owner: Mob | null = null;

  get state(): string {
    return this.buttonIconState;
  }

  /** on_purchase(): grants the button; respec purchases are the free powers handed back */
  onPurchase(user: Mob, isRespec = false): void {
    if (!isRespec) SSblackbox.recordFeedback(FeedbackType.Tally, "changeling_power_purchase", 1, this.name);
    if (this.needsButton) this.grant(user);
  }

  /** Grant() */
  grant(user: Mob): void {
    this.owner = user;
    user.addAction(this);
  }

  /** Remove(): the button goes, and anything the power keeps up ends */
  remove(user: Mob): void {
    user.removeAction(this.id);
    if (this.owner === user) this.owner = null;
  }

  /** Trigger() */
  use(user: Mob): void {
    if (!user.mind || !lingOf(user)) return;
    void this.tryToSting(user, null);
  }

  /** try_to_sting(): the chemicals are spent only when the power works */
  async tryToSting(user: Mob, target: Mob | null): Promise<void> {
    if (!(await this.canSting(user, target))) return;
    const c = lingOf(user);
    if (!c) return;
    if (await this.stingAction(user, target)) {
      this.stingFeedback(user, target);
      c.chemCharges -= this.chemicalCost;
    }
    user.updateHud();
  }

  /** sting_action(): true when the power worked; the base records the power's use, where the power calls it */
  protected stingAction(_user: Mob, _target: Mob | null): boolean | Promise<boolean> {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "changeling_powers", 1, [this.name]);
    return false;
  }

  protected stingFeedback(_user: Mob, _target: Mob | null): void {}

  /** can_sting(): the form, chemicals, DNA and state the power needs */
  canSting(user: Mob, _target: Mob | null): boolean | Promise<boolean> {
    if (!isChangelingForm(user)) return false;
    if (this.reqHuman && !(user instanceof Human)) {
      user.toChat("<span class='warning'>We cannot do that in this form!</span>");
      return false;
    }
    const c = lingOf(user)!;
    if (c.chemCharges < this.chemicalCost) {
      user.toChat(`<span class='warning'>We require at least ${this.chemicalCost} unit${this.chemicalCost === 1 ? "" : "s"} of chemicals to do that!</span>`);
      return false;
    }
    if (c.absorbedCount < this.reqDna) {
      user.toChat(`<span class='warning'>We require at least ${this.reqDna} sample${this.reqDna === 1 ? "" : "s"} of compatible DNA.</span>`);
      return false;
    }
    // As in the original, this warns without stopping the power
    if (c.trueAbsorbs < this.reqAbsorbs) user.toChat(`<span class='warning'>We require at least ${this.reqAbsorbs} sample${this.reqAbsorbs === 1 ? "" : "s"} of DNA gained through our Absorb ability.</span>`);
    if (this.reqStat < user.stat) {
      user.toChat("<span class='warning'>We are incapacitated.</span>");
      return false;
    }
    if (user instanceof Living && user.hasTrait(Trait.DeathComa) && !this.ignoresFakedeath) {
      user.toChat("<span class='warning'>We are incapacitated.</span>");
      return false;
    }
    return true;
  }

  /** can_be_used_by() */
  canBeUsedBy(user: Mob | null): boolean {
    if (!user || user.destroyed || !isChangelingForm(user)) return false;
    return !(this.reqHuman && !(user instanceof Human));
  }

  /** UpdateButtonIcon() */
  protected updateButton(): void {
    this.owner?.updateHud();
  }
}

/** Waits the given deciseconds (sleep()) */
function sleep(deciseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, deciseconds * 100));
}

// ---- Absorb DNA ----

/** /datum/action/changeling/absorbDNA */
class AbsorbDna extends ChangelingPower {
  name = "Absorb DNA";
  override desc = "Absorb the DNA of our victim. Requires us to strangle them.";
  override buttonIconState = "absorb_dna";
  override dnaCost = 0;
  override reqHuman = true;

  override canSting(user: Mob, target: Mob | null): boolean | Promise<boolean> {
    if (!super.canSting(user, target)) return false;
    const changeling = lingOf(user)!;
    if (changeling.isAbsorbing) {
      user.toChat("<span class='warning'>We are already absorbing!</span>");
      return false;
    }
    if (!(user instanceof Human) || !(user.pulling instanceof Carbon)) {
      user.toChat("<span class='warning'>We must be grabbing a creature to absorb them!</span>");
      return false;
    }
    if (user.grabState <= GRAB_NECK) {
      user.toChat("<span class='warning'>We must have a tighter grip to absorb this creature!</span>");
      return false;
    }
    return changeling.canAbsorbDna(user.pulling);
  }

  protected override async stingAction(user: Mob): Promise<boolean> {
    const changeling = lingOf(user)!;
    const target = (user as Human).pulling as Human;
    changeling.isAbsorbing = true;
    for (let i = 1; i <= 3; i++) {
      switch (i) {
        case 1:
          user.toChat("<span class='notice'>This creature is compatible. We must hold still...</span>");
          break;
        case 2:
          user.visibleMessage(`<span class='warning'>${e(user.name)} extends a proboscis!</span>`, "<span class='notice'>We extend a proboscis.</span>");
          break;
        case 3:
          user.visibleMessage(`<span class='danger'>${e(user.name)} stabs ${e(target.name)} with the proboscis!</span>`, `<span class='notice'>We stab ${e(target.name)} with the proboscis.</span>`);
          target.toChat("<span class='userdanger'>You feel a sharp stabbing pain!</span>");
          takeOverallDamage(target, 40);
          break;
      }
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "changeling_powers", 1, ["Absorb DNA", String(i)]);
      if (!(await user.doAfter(150, target, { needHands: false }))) {
        user.toChat(`<span class='warning'>Our absorption of ${e(target.name)} has been interrupted!</span>`);
        changeling.isAbsorbing = false;
        return false;
      }
    }
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "changeling_powers", 1, ["Absorb DNA", "4"]);
    user.visibleMessage(`<span class='danger'>${e(user.name)} sucks the fluids from ${e(target.name)}!</span>`, `<span class='notice'>We have absorbed ${e(target.name)}.</span>`);
    target.toChat("<span class='userdanger'>You are absorbed by the changeling!</span>");
    if (!changeling.hasDna(changeling.createProfile(target).dna)) {
      changeling.addNewProfile(target);
      changeling.trueAbsorbs++;
    }
    const H = user as Human;
    if (H.nutrition < NUTRITION_LEVEL_WELL_FED) H.nutrition = Math.min(H.nutrition + target.nutrition, NUTRITION_LEVEL_WELL_FED);
    if (target.mind && user.mind) this.absorbMind(user, target, changeling);
    changeling.chemCharges = Math.min(changeling.chemCharges + 10, changeling.chemStorage);
    changeling.isAbsorbing = false;
    changeling.canRespec = true;
    log(LogCategory.Attack, `${user.ckey}/${user.name} absorbed ${target.ckey ?? "npc"}/${target.realName}`);
    target.death(false);
    drainBody(target);
    return true;
  }

  /** The victim's languages, memories, objectives and recent speech; a changeling victim's power too */
  private absorbMind(user: Mob, target: Human, changeling: Changeling): void {
    // Absorb a lizard, speak Draconic
    user.copyKnownLanguagesFrom(target);
    const suckedbrain = target.mind!;
    const memory = [`<BR><b>We've absorbed ${e(target.name)}'s memories into our own...</b><BR>${suckedbrain.memory}<BR>`];
    for (const antag of suckedbrain.antagDatums) {
      if (antag.antagMemory) memory.push(`${antag.antagMemory}<BR>`);
      if (!antag.objectives.length) continue;
      memory.push("<B>Objectives:</B>");
      antag.objectives.forEach((objective, i) => {
        memory.push(`<br><B>Objective #${i + 1}</B>: ${e(objective.explanationText)}`);
        const otherOwners = objective.getOwners().filter((M) => M !== suckedbrain);
        if (otherOwners.length) memory.push(`<ul>${otherOwners.map((M) => `<li>Conspirator: ${e(M.name ?? "")}</li>`).join("")}</ul>`);
      });
    }
    memory.push(`<b>That's all ${e(target.name)} had.</b><BR>`);
    user.mind!.memory += memory.join("");
    // I can read your mind, kekeke. Output all their notes.
    user.mind!.showMemory(user);
    // Some of the target's recent speech, so the changeling can imitate them better
    const recentSpeech = target.sayLog.slice(-LING_ABSORB_RECENT_SPEECH);
    if (recentSpeech.length) {
      const them = target.gender === "female" ? "her" : target.gender === "male" ? "him" : "them";
      changeling.antagMemory += `<B>Some of ${e(target.name)}'s speech patterns, we should study these to better impersonate ${them}!</B><br>`;
      user.toChat(`<span class='boldnotice'>Some of ${e(target.name)}'s speech patterns, we should study these to better impersonate ${them}!</span>`);
      for (const spoken of recentSpeech) {
        changeling.antagMemory += `${e(spoken)}<br>`;
        user.toChat(`<span class='notice'>${e(spoken)}</span>`);
      }
      changeling.antagMemory += `<B>We have no more knowledge of ${e(target.name)}'s speech patterns.</B><br>`;
      user.toChat(`<span class='boldnotice'>We have no more knowledge of ${e(target.name)}'s speech patterns.</span>`);
    }
    const targetLing = suckedbrain.hasAntagDatum(Changeling);
    if (!targetLing) return;
    // One of us: their extra juice and objective points are ours
    user.toChat(`<span class='boldnotice'>${e(target.name)} was one of us. We have absorbed their power.</span>`);
    targetLing.removeChangelingPowers();
    changeling.geneticPoints += Math.round(targetLing.geneticPoints / 2);
    targetLing.geneticPoints = 0;
    targetLing.canRespec = false;
    changeling.chemStorage += Math.round(targetLing.chemStorage / 2);
    changeling.chemCharges += Math.min(targetLing.chemCharges, changeling.chemStorage);
    targetLing.chemCharges = 0;
    targetLing.chemStorage = 0;
    changeling.absorbedCount += targetLing.absorbedCount;
    targetLing.storedProfiles.length = Math.min(1, targetLing.storedProfiles.length);
    targetLing.absorbedCount = 0;
    targetLing.wasAbsorbed = true;
  }
}

// ---- Adrenaline Sacs ----

/** /datum/action/changeling/adrenaline: recover from stuns */
class AdrenalineSacs extends ChangelingPower {
  name = "Adrenaline Sacs";
  override desc = "We evolve additional sacs of adrenaline throughout our body. Costs 30 chemicals.";
  override helptext = "Removes all stuns instantly and adds a short-term reduction in further stuns. Can be used while unconscious. Continued use poisons the body.";
  override buttonIconState = "adrenaline";
  override chemicalCost = 30;
  override dnaCost = 2;
  override reqHuman = true;
  override reqStat = Stat.Unconscious;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Carbon)) return false;
    super.stingAction(user, null);
    user.toChat(`<span class='notice'>Energy rushes through us.${user.lying ? " We arise." : ""}</span>`);
    user.clearAllImmobility();
    user.reagents.add("/datum/reagent/medicine/changelingadrenaline", 10);
    // For a really quick burst of speed
    user.reagents.add("/datum/reagent/medicine/changelinghaste", 2);
    user.adjustStaminaLoss(-75);
    return true;
  }
}

// ---- Augmented Eyesight ----

/** /datum/action/changeling/augmented_eyesight: x-ray vision, or flash protection while it's off */
class AugmentedEyesight extends ChangelingPower {
  name = "Augmented Eyesight";
  override desc = "Creates more light sensing rods in our eyes, allowing our vision to penetrate most blocking objects. Protects our vision from flashes while inactive.";
  override helptext = "Grants us x-ray vision or flash protection. We will become a lot more vulnerable to flash-based devices while x-ray vision is active.";
  override buttonIconState = "augmented_eyesight";
  // Would be 1 without thermal vision
  override dnaCost = 2;

  /** The ability starts inactive, so the eyes are protected from flashes */
  override onPurchase(user: Mob, isRespec = false): void {
    super.onPurchase(user, isRespec);
    const E = user instanceof Carbon ? (getOrganByType(user, "/obj/item/organ/eyes") as Eyes | null) : null;
    if (E) {
      E.flashProtect = 2;
      user.toChat("We adjust our eyes to protect them from bright lights.");
    } else user.toChat("We can't adjust our eyes if we don't have any!");
  }

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Carbon)) return false;
    super.stingAction(user, null);
    const E = getOrganByType(user, "/obj/item/organ/eyes") as Eyes | null;
    if (!E) {
      user.toChat("We can't adjust our eyes if we don't have any!");
      return true;
    }
    if (!this.active) {
      E.sightFlags |= XRAY_SIGHT;
      E.flashProtect = -1;
      user.toChat("We adjust our eyes to sense prey through walls.");
      this.active = true;
    } else {
      E.sightFlags ^= XRAY_SIGHT;
      E.flashProtect = 2;
      user.toChat("We adjust our eyes to protect them from bright lights.");
      this.active = false;
    }
    user.updateSight();
    return true;
  }

  /** Refunding it takes the x-ray vision and the flash protection away */
  override remove(user: Mob): void {
    const E = user instanceof Carbon ? (getOrganByType(user, "/obj/item/organ/eyes") as Eyes | null) : null;
    if (E) {
      if (this.active) E.sightFlags ^= XRAY_SIGHT;
      else E.flashProtect = 0;
      (user as Carbon).updateSight();
    }
    super.remove(user);
  }
}

// ---- Biodegrade ----

/** /datum/action/changeling/biodegrade: acid through cuffs, straight jackets, lockers and cocoons */
class Biodegrade extends ChangelingPower {
  name = "Biodegrade";
  override desc = "Dissolves restraints or other objects preventing free movement. Costs 30 chemicals.";
  override helptext = "This is obvious to nearby people, and can destroy standard restraints and closets.";
  override buttonIconState = "biodegrade";
  // High cost to prevent spam
  override chemicalCost = 30;
  override dnaCost = 2;
  override reqHuman = true;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Human)) return false;
    // Only one form of shackles removed per use
    let used = false;
    const their = user.gender === "female" ? "her" : user.gender === "male" ? "his" : "their";
    if (!user.restrained() && user.loc?.isTurf() && !user.loc.density) {
      user.toChat("<span class='warning'>We are already free!</span>");
      return false;
    }
    const cuffs = user.handcuffed;
    if (cuffs) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} vomits a glob of acid on ${their} ${e(cuffs.name)}!</span>`, "<span class='warning'>We vomit acidic ooze onto our restraints!</span>");
      user.addTimer(() => this.dissolveHandcuffs(user, cuffs), 30);
      used = true;
    }
    const suit = user.slots.wear_suit as (typeof user.slots.wear_suit & { breakoutTime?: number }) | null;
    if (!used && suit?.breakoutTime) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} vomits a glob of acid across the front of ${their} ${e(suit.name)}!</span>`, "<span class='warning'>We vomit acidic ooze onto our straight jacket!</span>");
      user.addTimer(() => this.dissolveStraightjacket(user, suit), 30);
      used = true;
    }
    if (!used && user.loc instanceof Closet) {
      const C = user.loc;
      C.visibleMessage(`<span class='warning'>${e(C.name)}'s hinges suddenly begin to melt and run!</span>`);
      user.toChat(`<span class='warning'>We vomit acidic goop onto the interior of ${e(C.name)}!</span>`);
      user.addTimer(() => this.openCloset(user, C), 70);
      used = true;
    }
    if (!used && user.loc?.isType("/obj/structure/spider/cocoon")) {
      const C = user.loc;
      C.visibleMessage(`<span class='warning'>${e(this.name)} shifts and starts to fall apart!</span>`);
      user.toChat("<span class='warning'>We secrete acidic enzymes from our skin and begin melting our cocoon...</span>");
      // Very short because it's just webs
      user.addTimer(() => this.dissolveCocoon(user, C), 25);
      used = true;
    }
    super.stingAction(user, null);
    return used;
  }

  private dissolveHandcuffs(user: Human, O: Atom): void {
    if (O.destroyed || user.handcuffed !== O) return;
    user.visibleMessage(`<span class='warning'>${e(O.name)} dissolve${(O as Atom & { gender?: string }).gender === "plural" ? "" : "s"} into a puddle of sizzling goop.</span>`);
    world.spawn("/obj/effect/decal/cleanable/greenglow", O.getTurf());
    O.qdel();
  }

  private dissolveStraightjacket(user: Human, S: Atom): void {
    if (S.destroyed || user.slots.wear_suit !== S) return;
    user.visibleMessage(`<span class='warning'>${e(S.name)} dissolves into a puddle of sizzling goop.</span>`);
    world.spawn("/obj/effect/decal/cleanable/greenglow", S.getTurf());
    S.qdel();
  }

  private openCloset(user: Human, C: Closet): void {
    if (C.destroyed || user.loc !== C) return;
    C.visibleMessage(`<span class='warning'>${e(C.name)}'s door breaks and opens!</span>`);
    world.spawn("/obj/effect/decal/cleanable/greenglow", C.getTurf());
    C.welded = false;
    C.locked = false;
    C.broken = true;
    C.open(null);
    user.toChat("<span class='warning'>We open the container restraining us!</span>");
  }

  /** The cocoon's destruction lets the changeling out */
  private dissolveCocoon(user: Human, C: Atom): void {
    if (C.destroyed || user.loc !== C) return;
    world.spawn("/obj/effect/decal/cleanable/greenglow", C.getTurf());
    C.qdel();
    user.toChat("<span class='warning'>We dissolve the cocoon!</span>");
  }
}

// ---- Chameleon Skin ----

/** The chameleon mutation */
const CHAMELEON_MUTATION = "/datum/mutation/human/chameleon";

/** /datum/action/changeling/chameleon_skin */
class ChameleonSkin extends ChangelingPower {
  name = "Chameleon Skin";
  override desc = "Our skin pigmentation rapidly changes to suit our current environment. Costs 25 chemicals.";
  override helptext = "Allows us to become invisible after a few seconds of standing still. Can be toggled on and off.";
  override buttonIconState = "chameleon_skin";
  override dnaCost = 2;
  override chemicalCost = 25;
  override reqHuman = true;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Human)) return false;
    super.stingAction(user, null);
    const D = getDNA(user);
    if (D.getMutation(CHAMELEON_MUTATION)) D.removeMutation(CHAMELEON_MUTATION);
    else D.addMutation(CHAMELEON_MUTATION);
    return true;
  }

  override remove(user: Mob): void {
    if (user instanceof Carbon && hasDNA(user)) getDNA(user).removeMutation(CHAMELEON_MUTATION);
    super.remove(user);
  }
}

// ---- Digital Camouflage ----

/** /datum/action/changeling/digitalcamo: hidden from the AI, but uncanny to people */
class DigitalCamouflage extends ChangelingPower {
  name = "Digital Camouflage";
  override desc = "By evolving the ability to distort our form and proportions, we defeat common algorithms used to detect lifeforms on cameras.";
  override helptext = "We cannot be tracked by camera or seen by AI units while using this skill. However, humans looking at us will find us... uncanny.";
  override buttonIconState = "digital_camo";
  override dnaCost = 1;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    super.stingAction(user, null);
    if (user.digitalCamo) {
      user.toChat("<span class='notice'>We return to normal.</span>");
      user.digitalInvis = false;
      user.digitalCamo = false;
    } else {
      user.toChat("<span class='notice'>We distort our form to hide from the AI.</span>");
      user.digitalCamo = true;
      user.digitalInvis = true;
    }
    return true;
  }

  override remove(user: Mob): void {
    if (user instanceof Living) user.digitalCamo = user.digitalInvis = false;
    super.remove(user);
  }
}

// ---- Reviving Stasis ----

/** /datum/action/changeling/fakedeath: fake our own death, then rise fully healed */
export class RevivingStasis extends ChangelingPower {
  name = "Reviving Stasis";
  override desc = "We fall into a stasis, allowing us to regenerate and trick our enemies. Costs 15 chemicals.";
  override buttonIconState = "fake_death";
  override chemicalCost = 15;
  override dnaCost = 0;
  override reqDna = 1;
  override reqStat = Stat.Dead;
  override ignoresFakedeath = true;
  reviveReady = false;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    super.stingAction(user, null);
    if (this.reviveReady) {
      void this.revive(user);
      this.reviveReady = false;
      this.name = "Reviving Stasis";
      this.desc = "We fall into a stasis, allowing us to regenerate and trick our enemies.";
      this.buttonIconState = "fake_death";
      this.updateButton();
      this.chemicalCost = 15;
      user.toChat("<span class='notice'>We have revived ourselves.</span>");
    } else {
      user.toChat("<span class='notice'>We begin our stasis, preparing energy to arise once more.</span>");
      // fakedeath() gasps and sets the time of death itself, unless already dead
      user.fakedeath(FAKEDEATH_SOURCE, user.stat === Stat.Dead);
      user.updateMobility();
      user.addTimer(() => this.readyToRegenerate(user), LING_FAKEDEATH_TIME);
    }
    return true;
  }

  private async revive(user: Living): Promise<void> {
    if (user.destroyed) return;
    user.cureFakedeath(FAKEDEATH_SOURCE);
    user.revive(true);
    if (!(user instanceof Carbon)) return;
    // Headless changelings are funny
    const missing = getMissingLimbs(user).filter((zone) => zone !== "head");
    if (missing.length) {
      user.playSound("sound/magic/demon_consume.ogg", 50, true);
      user.visibleMessage(`<span class='warning'>${e(user.name)}'s missing limbs reform, making a loud, grotesque sound!</span>`, "<span class='userdanger'>Your limbs regrow, making a loud, crunchy sound and giving you great pain!</span>", "<span class='italics'>You hear organic matter ripping and tearing!</span>");
      user.emote("scream");
      regenerateLimbs(user, false, ["head"]);
    }
    if (user instanceof Human) regenerateOrgans(user);
  }

  private readyToRegenerate(user: Mob): void {
    const C = lingOf(user);
    if (!C?.purchasedPowers.length) return;
    user.toChat("<span class='notice'>We are ready to revive.</span>");
    this.name = "Revive";
    this.desc = "We arise once more.";
    this.buttonIconState = "revive";
    this.updateButton();
    this.chemicalCost = 0;
    this.reviveReady = true;
  }

  override async canSting(user: Mob, target: Mob | null): Promise<boolean> {
    if (user instanceof Living && user.traits.hasFrom(Trait.DeathComa, FAKEDEATH_SOURCE) && !this.reviveReady) {
      user.toChat("<span class='warning'>We are already reviving.</span>");
      return false;
    }
    // A living changeling confirms it wants to fake its death
    if (user.stat === Stat.Conscious && !this.reviveReady && (await prompts.alert(user, "Are we sure we wish to fake our own death?", "", ["Yes", "No"])) !== "Yes") return false;
    return super.canSting(user, target);
  }
}

// ---- Fleshmend ----

const FLESHMEND_STATUS = "fleshmend";

/** /datum/status_effect/fleshmend: heals 10 brute and oxygen damage and 5 fire every second, unless on fire */
defineStatus({
  id: FLESHMEND_STATUS,
  duration: 100,
  alert: "fleshmend",
  alertState: (s) => (s.owner.onFire ? "fleshmend_fire" : "fleshmend"),
  tick: (s) => {
    if (s.owner.onFire) return;
    s.owner.adjustBruteLoss(-10);
    s.owner.adjustFireLoss(-5);
    s.owner.adjustOxyLoss(-10);
  },
});

/** /datum/action/changeling/fleshmend */
class Fleshmend extends ChangelingPower {
  name = "Fleshmend";
  override desc = "Our flesh rapidly regenerates, healing our burns, bruises, and shortness of breath. Costs 20 chemicals.";
  override helptext = "If we are on fire, the healing effect will not function. Does not regrow limbs or restore lost blood. Functions while unconscious.";
  override buttonIconState = "fleshmend";
  override chemicalCost = 20;
  override dnaCost = 2;
  override reqStat = Stat.Unconscious;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if (hasStatus(user, FLESHMEND_STATUS)) {
      user.toChat("<span class='warning'>We are already fleshmending!</span>");
      return false;
    }
    super.stingAction(user, null);
    user.toChat("<span class='notice'>We begin to heal rapidly.</span>");
    applyStatus(user, FLESHMEND_STATUS);
    return true;
  }
}

// ---- Last Resort ----

/** /datum/action/changeling/headcrab: the body bursts, and a headslug carries the changeling on */
class LastResort extends ChangelingPower {
  name = "Last Resort";
  override desc = "We sacrifice our current body in a moment of need, placing us in control of a vessel that can plant our likeness in a new host. Costs 20 chemicals.";
  override helptext = "We will be placed in control of a small, fragile creature. We may attack a corpse like this to plant an egg which will slowly mature into a new form for us.";
  override buttonIconState = "last_resort";
  override chemicalCost = 20;
  override dnaCost = 1;
  override reqHuman = true;

  protected override async stingAction(user: Mob): Promise<boolean> {
    if (!(user instanceof Human)) return false;
    if ((await prompts.alert(user, "Are we sure we wish to kill ourself and create a headslug?", "", ["Yes", "No"])) !== "Yes") return false;
    super.stingAction(user, null);
    const M = user.mind;
    const organs = getOrgansZone(user, "head", true);
    for (const I of organs) I.remove(user, true);
    const turf = user.getTurf();
    explosion(turf, 0, 0, 2, 0, true);
    for (const H of world.mobsInView(user, 2)) {
      if (H instanceof Human) {
        const eyes = getOrgan(H, "eye_sight");
        H.toChat("<span class='userdanger'>You are blinded by a shower of blood!</span>");
        H.stun(20);
        H.blurEyes(20);
        eyes?.applyDamage(5);
        H.confused += 3;
      } else if (H.isType("/mob/living/silicon") && H instanceof Living) {
        H.toChat("<span class='userdanger'>Your sensors are disabled by a shower of blood!</span>");
        H.paralyze(60);
      }
    }
    user.gib();
    // So it isn't killed in the explosion
    await sleep(5);
    if (!turf) return true;
    const crab = world.spawn<Headslug>("/mob/living/simple_animal/hostile/headcrab", turf);
    for (const I of organs) I.forceMove(crab);
    crab.origin = M;
    if (M) {
      M.active = true;
      M.transferTo(crab);
      crab.toChat("<span class='warning'>You burst out of the remains of your former body in a shower of gore!</span>");
    }
    return true;
  }
}

// ---- the hivemind ----

/** GLOB.hivemind_bank: DNA channelled into the airwaves for any changeling to take */
export const hivemindBank: ChangelingProfile[] = [];

/** /datum/action/changeling/hivemind_comms: speaking in the hivemind, and trading DNA through it */
class HivemindCommunication extends ChangelingPower {
  name = "Hivemind Communication";
  override desc = "We tune our senses to the airwaves to allow us to discreetly communicate and exchange DNA with other changelings.";
  override helptext = "We will be able to talk with other changelings with :g. Exchanged DNA do not count towards absorb objectives.";
  override needsButton = false;
  override dnaCost = 0;
  override chemicalCost = -1;

  override onPurchase(user: Mob, isRespec = false): void {
    super.onPurchase(user, isRespec);
    const changeling = lingOf(user);
    if (!changeling) return;
    changeling.changelingSpeak = true;
    user.toChat("<i><font color=#800080>Use say \":g message\" to communicate with the other changelings.</font></i>");
    for (const S of [new HiveChannelDna(), new HiveAbsorbDna()]) {
      if (changeling.hasSting(S)) continue;
      S.grant(user);
      changeling.purchasedPowers.push(S);
    }
  }

  override remove(user: Mob): void {
    const changeling = lingOf(user);
    if (changeling) {
      changeling.changelingSpeak = false;
      for (const other of [...changeling.purchasedPowers]) {
        if (!(other instanceof HiveChannelDna) && !(other instanceof HiveAbsorbDna)) continue;
        changeling.purchasedPowers.splice(changeling.purchasedPowers.indexOf(other), 1);
        if (changeling.owner?.current) other.remove(changeling.owner.current);
      }
    }
    super.remove(user);
  }
}

/** BZ in the blood cuts a changeling off from the hivemind */
function hivemindMuted(user: Mob): boolean {
  if (!(user instanceof Living) || !user.hasTrait(Trait.ChangelingHivemindMute)) return false;
  user.toChat("<span class='warning'>The poison in the air hinders our ability to interact with the hivemind.</span>");
  return true;
}

/** /datum/action/changeling/hivemind_upload */
class HiveChannelDna extends ChangelingPower {
  name = "Hive Channel DNA";
  override desc = "Allows us to channel DNA in the airwaves to allow other changelings to absorb it. Costs 10 chemicals.";
  override buttonIconState = "hivemind_channel";
  override chemicalCost = 10;
  override dnaCost = -1;

  protected override async stingAction(user: Mob): Promise<boolean> {
    if (hivemindMuted(user)) return false;
    super.stingAction(user, null);
    const changeling = lingOf(user)!;
    const names = changeling.storedProfiles.filter((prof) => !hivemindBank.includes(prof)).map((prof) => prof.name);
    if (!names.length) {
      user.toChat("<span class='notice'>The airwaves already have all of our DNA.</span>");
      return false;
    }
    const chosenName = await prompts.choose(user, "Channel DNA: Select a DNA to channel:", names);
    if (!chosenName) return false;
    const chosenDna = changeling.getDna(chosenName);
    if (!chosenDna) return false;
    hivemindBank.push(chosenDna.copyProfile());
    user.toChat(`<span class='notice'>We channel the DNA of ${e(chosenName)} to the air.</span>`);
    return true;
  }
}

/** /datum/action/changeling/hivemind_download */
class HiveAbsorbDna extends ChangelingPower {
  name = "Hive Absorb DNA";
  override desc = "Allows us to absorb DNA that has been channeled to the airwaves. Does not count towards absorb objectives. Costs 10 chemicals.";
  override buttonIconState = "hive_absorb";
  override chemicalCost = 10;
  override dnaCost = -1;

  override canSting(user: Mob, target: Mob | null): boolean | Promise<boolean> {
    if (!super.canSting(user, target)) return false;
    if (hivemindMuted(user)) return false;
    // Our current DNA being the stalest, it would have to go
    const firstProf = lingOf(user)!.storedProfiles[0];
    if (firstProf && firstProf.name === user.realName) {
      user.toChat("<span class='warning'>We have reached our capacity to store genetic information! We must transform before absorbing more.</span>");
      return false;
    }
    return true;
  }

  protected override async stingAction(user: Mob): Promise<boolean> {
    const changeling = lingOf(user)!;
    const names = new Map<string, ChangelingProfile>();
    for (const prof of hivemindBank) if (!changeling.storedProfiles.includes(prof)) names.set(prof.name, prof);
    if (!names.size) {
      user.toChat("<span class='notice'>There's no new DNA to absorb from the air.</span>");
      return false;
    }
    const S = await prompts.choose(user, "Absorb DNA: Select a DNA absorb from the air:", [...names.keys()]);
    const chosenProf = S ? names.get(S) : null;
    if (!S || !chosenProf) return false;
    super.stingAction(user, null);
    changeling.addProfile(chosenProf.copyProfile());
    user.toChat(`<span class='notice'>We absorb the DNA of ${e(S)} from the air.</span>`);
    return true;
  }
}

// ---- Human Form and Lesser Form ----

/** /datum/action/changeling/humanform: back into a human, as one of the stored identities */
export class HumanForm extends ChangelingPower {
  name = "Human Form";
  override desc = "We change into a human. Costs 5 chemicals.";
  override buttonIconState = "human_form";
  override chemicalCost = 5;
  override reqDna = 1;

  protected override async stingAction(user: Mob): Promise<boolean> {
    if (!(user instanceof Carbon)) return false;
    if (user.movementType & MovementType.Ventcrawling) {
      user.toChat("<span class='notice'>We must exit the pipes before we can transform back!</span>");
      return false;
    }
    const changeling = lingOf(user)!;
    const chosenName = await prompts.choose(user, "Target DNA: Select the target DNA:", changeling.storedProfiles.map((prof) => prof.name));
    if (!chosenName) return false;
    const chosenProf = changeling.getDna(chosenName);
    if (!chosenProf) return false;
    if (user.destroyed || user.notransform) return false;
    user.toChat("<span class='notice'>We transform our appearance.</span>");
    super.stingAction(user, null);
    const i = changeling.purchasedPowers.indexOf(this);
    if (i >= 0) changeling.purchasedPowers.splice(i, 1);
    const newmob = humanize(user);
    if (newmob) changelingTransform(newmob, chosenProf);
    return true;
  }
}

/** /datum/action/changeling/lesserform: become a monkey */
class LesserForm extends ChangelingPower {
  name = "Lesser Form";
  override desc = "We debase ourselves and become lesser. We become a monkey. Costs 5 chemicals.";
  override helptext = "The transformation greatly reduces our size, allowing us to slip out of cuffs and climb through vents.";
  override buttonIconState = "lesser_form";
  override chemicalCost = 5;
  override dnaCost = 1;
  override reqHuman = true;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Human) || user.notransform) return false;
    user.toChat("<span class='warning'>Our genes cry out!</span>");
    super.stingAction(user, null);
    monkeyize(user);
    return true;
  }
}

/** monkeyize() and humanize() for a changeling: Human Form is given to the monkey, and taken back after */
world.events.on("monkeyized", (_from: Mob, to: Mob) => {
  const changeling = lingOf(to);
  if (!changeling) return;
  changeling.purchasedPowers.push(new HumanForm());
  changeling.regainPowers();
});
world.events.on("humanized", (_from: Mob, to: Mob) => {
  const changeling = lingOf(to);
  if (!changeling) return;
  changeling.purchasedPowers = changeling.purchasedPowers.filter((power) => !(power instanceof HumanForm));
  changeling.regainPowers();
});

// ---- Hivemind Link ----

/** /datum/action/changeling/linglink: a victim's mind linked into the hivemind for interrogation */
class HivemindLink extends ChangelingPower {
  name = "Hivemind Link";
  override desc = "We link our victim's mind into the hivemind for personal interrogation.";
  override helptext = "If we find a human mad enough to support our cause, this can be a helpful tool to stay in touch.";
  override buttonIconState = "hivemind_link";
  override dnaCost = 0;
  override reqHuman = true;

  override canSting(user: Mob, target: Mob | null): boolean | Promise<boolean> {
    if (!super.canSting(user, target)) return false;
    const changeling = lingOf(user)!;
    if (changeling.isLinking) {
      user.toChat("<span class='warning'>We have already formed a link with the victim!</span>");
      return false;
    }
    const pulling = (user as Human).pulling;
    if (!pulling) {
      user.toChat("<span class='warning'>We must be tightly grabbing a creature to link with them!</span>");
      return false;
    }
    if (!(pulling instanceof Carbon)) {
      user.toChat("<span class='warning'>We cannot link with this creature!</span>");
      return false;
    }
    if (!pulling.mind) {
      user.toChat("<span class='warning'>The victim has no mind to link to!</span>");
      return false;
    }
    if (pulling.stat === Stat.Dead) {
      user.toChat("<span class='warning'>The victim is dead, you cannot link to a dead mind!</span>");
      return false;
    }
    if (pulling.mind.hasAntagDatum(Changeling)) {
      user.toChat("<span class='warning'>The victim is already a part of the hivemind!</span>");
      return false;
    }
    if ((user as Human).grabState <= GRAB_AGGRESSIVE) {
      user.toChat("<span class='warning'>We must have a tighter grip to link with this creature!</span>");
      return false;
    }
    return changeling.canAbsorbDna(pulling);
  }

  protected override async stingAction(user: Mob): Promise<boolean> {
    const changeling = lingOf(user)!;
    const target = (user as Human).pulling as Human;
    const targetMind = target.mind!;
    changeling.isLinking = true;
    const end = (userText: string, targetText: string | null) => {
      changeling.isLinking = false;
      targetMind.linglink = false;
      user.toChat(userText);
      if (targetText) target.toChat(targetText);
    };
    for (let i = 1; i <= 3; i++) {
      switch (i) {
        case 1:
          user.toChat("<span class='notice'>This creature is compatible. We must hold still...</span>");
          break;
        case 2:
          user.toChat(`<span class='notice'>We stealthily stab ${e(target.name)} with a minor proboscis...</span>`);
          target.toChat("<span class='userdanger'>You experience a stabbing sensation and your ears begin to ring...</span>");
          break;
        case 3: {
          const them = target.gender === "female" ? "her" : target.gender === "male" ? "him" : "them";
          user.toChat(`<span class='notice'>We mold the ${e(target.name)}'s mind like clay, granting ${them} the ability to speak in the hivemind!</span>`);
          target.toChat("<span class='userdanger'>A migraine throbs behind your eyes, you hear yourself screaming - but your mouth has not opened!</span>");
          for (const M of world.mobs) if (lingcheck(M) === LingHive.Ling) M.toChat("<span class='changeling'>We can sense a foreign presence in the hivemind...</span>");
          targetMind.linglink = true;
          target.say(":g AAAAARRRRGGGGGHHHHH!!");
          target.toChat("<span class='changeling bold'>You can now communicate in the changeling hivemind, say \":g message\" to communicate!</span>");
          // So they don't choke to death while you interrogate them
          target.reagents.add("/datum/reagent/medicine/salbutamol", 40);
          await sleep(1800);
          break;
        }
      }
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "changeling_powers", 1, [this.name, String(i)]);
      if (!(await user.doAfter(20, target, { needHands: false }))) {
        end(`<span class='warning'>Our link with ${e(target.name)} has ended!</span>`, null);
        return false;
      }
    }
    end("<span class='notice'>You cannot sustain the connection any longer, your victim fades from the hivemind</span>", "<span class='userdanger'>The link cannot be sustained any longer, your connection to the hivemind has faded!</span>");
    return false;
  }
}

// ---- Mimic Voice ----

/** /datum/action/changeling/mimicvoice: speak with any name, at the cost of slower chemical production */
class MimicVoice extends ChangelingPower {
  name = "Mimic Voice";
  override desc = "We shape our vocal glands to sound like a desired voice. Maintaining this power slows chemical production.";
  override buttonIconState = "mimic_voice";
  override helptext = "Will turn your voice into the name that you enter. We must constantly expend chemicals to maintain our form like this.";
  override dnaCost = 1;
  override reqHuman = true;

  protected override async stingAction(user: Mob): Promise<boolean> {
    const changeling = lingOf(user)!;
    if (changeling.mimicing) {
      changeling.mimicing = "";
      changeling.chemRechargeSlowdown -= 0.5;
      user.toChat("<span class='notice'>We return our vocal glands to their original position.</span>");
      return false;
    }
    const mimicVoice = (await prompts.text(user, "Mimic Voice", "Enter a name to mimic.", MAX_NAME_LEN))?.trim().slice(0, MAX_NAME_LEN);
    if (!mimicVoice) return false;
    super.stingAction(user, null);
    changeling.mimicing = mimicVoice;
    changeling.chemRechargeSlowdown += 0.5;
    user.toChat(`<span class='notice'>We shape our glands to take the voice of <b>${e(mimicVoice)}</b>, this will slow down regenerating chemicals while active.</span>`);
    user.toChat("<span class='notice'>Use this power again to return to our original voice and return chemical production to normal levels.</span>");
    return true;
  }
}

/** human/GetVoice(): a mimicking changeling speaks with the voice it chose */
Human.voiceOverrides.push((H) => lingOf(H)?.mimicing || null);

// ---- Anatomic Panacea ----

/** /datum/action/changeling/panacea: heals what the other regenerative abilities don't */
class AnatomicPanacea extends ChangelingPower {
  name = "Anatomic Panacea";
  override desc = "Expels impurifications from our form; curing diseases, removing parasites, sobering us, purging toxins and radiation, and resetting our genetic code completely. Costs 20 chemicals.";
  override helptext = "Can be used while unconscious.";
  override buttonIconState = "panacea";
  override chemicalCost = 20;
  override dnaCost = 1;
  override reqStat = Stat.Unconscious;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Carbon)) return false;
    user.toChat("<span class='notice'>We cleanse impurities from our form.</span>");
    super.stingAction(user, null);
    for (const path of ["/obj/item/organ/body_egg", "/obj/item/organ/zombie_infection"]) {
      const O = getOrganByType(user, path);
      if (!O) continue;
      O.remove(user);
      if (user instanceof Human) user.vomit(0, false, true, 1, true, true);
      O.forceMove(user.getTurf());
    }
    user.reagents.add("/datum/reagent/medicine/mutadone", 10);
    user.reagents.add("/datum/reagent/medicine/pen_acid", 20);
    user.reagents.add("/datum/reagent/medicine/antihol", 10);
    user.reagents.add("/datum/reagent/medicine/mannitol", 25);
    for (const D of diseasesOf(user)) if (D.severity !== DISEASE_SEVERITY_POSITIVE) D.cure();
    return true;
  }
}

// ---- Pheromone Receptors ----

/** CHANGELING_PHEROMONE_MIN_DISTANCE: more generous than the agent pinpointer, as there's no telling who it is */
const CHANGELING_PHEROMONE_MIN_DISTANCE = 10;
/** CHANGELING_PHEROMONE_MAX_DISTANCE: they can smell your fear fifty meters away */
const CHANGELING_PHEROMONE_MAX_DISTANCE = 25;
/** CHANGELING_PHEROMONE_PING_TIME */
const CHANGELING_PHEROMONE_PING_TIME = 20;
/** The agent pinpointer's range bands */
const PINPOINTER_RANGE_MID = 8;
const PINPOINTER_RANGE_FAR = 16;
const PHEROMONE_STATUS = "agent_pinpointer_changeling";

/** The direction and distance the pheromone pinpointer shows, in the status effect's data */
interface PinpointerReading {
  state: string;
  dir: number;
}

/** /datum/status_effect/agent_pinpointer/changeling/scan_for_target(): another changeling, nearer ones likelier */
function scanForChangeling(owner: Living): Living | null {
  const here = owner.getTurf();
  if (!here) return null;
  const weights: Record<string, number> = {};
  const byId = new Map<string, Living>();
  for (const C of world.mobs) {
    if (!(C instanceof Carbon) || C === owner || C.stat === Stat.Dead || !C.mind?.hasAntagDatum(Changeling)) continue;
    const there = C.getTurf();
    if (!there || there.z !== here.z) continue;
    const distance = Math.hypot(there.x - here.x, there.y - here.y);
    if (distance >= CHANGELING_PHEROMONE_MAX_DISTANCE) continue;
    weights[String(C.id)] = CHANGELING_PHEROMONE_MAX_DISTANCE ** 2 - distance ** 2;
    byId.set(String(C.id), C);
  }
  const picked = pickWeight(weights);
  return picked ? byId.get(picked) ?? null : null;
}

/** /datum/status_effect/agent_pinpointer/point_to_target() */
function pointToTarget(owner: Living, scanTarget: Living | null): PinpointerReading {
  const here = owner.getTurf();
  const there = scanTarget?.getTurf();
  if (!here || !there || here.z !== there.z) return { state: "pinonnull", dir: 2 };
  if (Math.hypot(there.x - here.x, there.y - here.y) <= CHANGELING_PHEROMONE_MIN_DISTANCE) return { state: "pinondirect", dir: 2 };
  const dir = dirTo(here.x, here.y, there.x, there.y);
  const dist = Math.max(Math.abs(there.x - here.x), Math.abs(there.y - here.y));
  return { state: dist <= PINPOINTER_RANGE_MID ? "pinonclose" : dist <= PINPOINTER_RANGE_FAR ? "pinonmedium" : "pinonfar", dir };
}

const reading = (s: StatusEffect) => s.data.reading as PinpointerReading | undefined;
defineStatus({
  id: PHEROMONE_STATUS,
  duration: -1,
  tickInterval: CHANGELING_PHEROMONE_PING_TIME,
  alert: "agent_pinpointer/changeling",
  alertState: (s) => reading(s)?.state ?? "pinonnull",
  alertDir: (s) => reading(s)?.dir ?? 2,
  tick: (s) => {
    s.data.reading = pointToTarget(s.owner, scanForChangeling(s.owner));
    s.owner.updateHud();
  },
});

/** /datum/action/changeling/pheromone_receptors */
class PheromoneReceptors extends ChangelingPower {
  name = "Pheromone Receptors";
  override desc = "We attune our senses to track other changelings by scent.  The closer they are, the easier we can find them.";
  override helptext = "We will know the general direction of nearby changelings, with closer scents being stronger.  Our chemical generation is slowed while this is active.";
  override dnaCost = 2;
  private receptorsActive = false;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    super.stingAction(user, null);
    const changeling = lingOf(user)!;
    if (!this.receptorsActive) {
      user.toChat("<span class='warning'>We search for the scent of any nearby changelings.</span>");
      changeling.chemRechargeSlowdown += 0.5;
      applyStatus(user, PHEROMONE_STATUS);
    } else {
      user.toChat("<span class='notice'>We stop searching for now.</span>");
      changeling.chemRechargeSlowdown -= 0.5;
      removeStatus(user, PHEROMONE_STATUS);
    }
    this.receptorsActive = !this.receptorsActive;
    // As in the original, toggling doesn't count as using the power
    return false;
  }
}

// ---- Regenerate ----

/** /datum/action/changeling/regenerate: limbs, vital organs, shrapnel and blood restored */
class Regenerate extends ChangelingPower {
  name = "Regenerate";
  override desc = "Allows us to regrow and restore missing external limbs and vital internal organs, as well as removing shrapnel and restoring blood volume. Costs 10 chemicals.";
  override helptext = "Will alert nearby crew if any external limbs are regenerated. Can be used while unconscious.";
  override buttonIconState = "regenerate";
  override chemicalCost = 10;
  override dnaCost = 0;
  override reqStat = Stat.Unconscious;

  protected override stingAction(user: Mob): boolean {
  super.stingAction(user, null);
    user.toChat("<span class='notice'>You feel an itching, both inside and outside as your tissues knit and reknit.</span>");
    if (user instanceof Carbon) {
      const missing = getMissingLimbs(user);
      if (missing.length) {
        user.playSound("sound/magic/demon_consume.ogg", 50, true);
        user.visibleMessage(`<span class='warning'>${e(user.name)}'s missing limbs reform, making a loud, grotesque sound!</span>`, "<span class='userdanger'>Your limbs regrow, making a loud, crunchy sound and giving you great pain!</span>", "<span class='italics'>You hear organic matter ripping and tearing!</span>");
        user.emote("scream");
        regenerateLimbs(user, true);
      }
      if (!getOrganByType(user, "/obj/item/organ/brain")) {
        const speciesPath = user instanceof Human ? user.speciesPath() : null;
        const mutantBrain = speciesPath ? resolvedVars(speciesPath).mutantBrain : null;
        const B = world.spawn<Brain>(typeof mutantBrain === "string" ? mutantBrain : "/obj/item/organ/brain", user.getTurf());
        B.organFlags &= ~ORGAN_VITAL;
        B.decoyOverride = true;
        B.insert(user);
      }
      if (user instanceof Human) regenerateOrgans(user);
    }
    if (user instanceof Human) {
      user.restoreBlood();
      removeAllEmbedded(user);
    }
    return true;
  }
}

// ---- the shrieks ----

/** /datum/action/changeling/resonant_shriek: deafens and confuses, blows out lights, overloads cyborg sensors */
class ResonantShriek extends ChangelingPower {
  name = "Resonant Shriek";
  override desc = "Our lungs and vocal cords shift, allowing us to briefly emit a noise that deafens and confuses the weak-minded. Costs 20 chemicals.";
  override helptext = "Emits a high-frequency sound that confuses and deafens humans, blows out nearby lights and overloads cyborg sensors.";
  override buttonIconState = "resonant_shriek";
  override chemicalCost = 20;
  override dnaCost = 1;
  override reqHuman = true;

  protected override stingAction(user: Mob): boolean {
  super.stingAction(user, null);
    for (const M of world.mobsInView(user, 4)) {
      if (!(M instanceof Living)) continue;
      if (M instanceof Carbon) {
        if (!M.mind?.hasAntagDatum(Changeling)) {
          adjustEarDamage(M, 0, 30);
          M.confused += 25;
          M.jitteriness = Math.max(M.jitteriness, 50);
        } else M.client?.sendSound({ file: "sound/effects/screech.ogg", volume: 100 });
      }
      if (M.isType("/mob/living/silicon")) {
        M.client?.sendSound({ file: "sound/weapons/flash.ogg", volume: 100 });
        M.paralyze(rand(100, 200));
      }
    }
    breakLights(user, 4);
    return true;
  }
}

/** /datum/action/changeling/dissonant_shriek: overloads nearby electronics */
class DissonantShriek extends ChangelingPower {
  name = "Dissonant Shriek";
  override desc = "We shift our vocal cords to release a high-frequency sound that overloads nearby electronics. Costs 20 chemicals.";
  override buttonIconState = "dissonant_shriek";
  override chemicalCost = 20;
  override dnaCost = 1;

  protected override stingAction(user: Mob): boolean {
  super.stingAction(user, null);
    breakLights(user, 5);
    empulse(user.getTurf(), 2, 5, true);
    return true;
  }
}

/** Every light in range switched on and burst */
function breakLights(center: Atom, range: number): void {
  for (const T of world.turfsInRange(center, range)) {
    for (const L of T.contents) {
      if (!(L instanceof Light)) continue;
      L.on = true;
      L.breakLightTube();
    }
  }
}

// ---- Spread Infestation ----

/** /datum/action/changeling/spiders: spiderlings that grow into deadly beasts */
class SpreadInfestation extends ChangelingPower {
  name = "Spread Infestation";
  override desc = "Our form divides, creating arachnids which will grow into deadly beasts.";
  override helptext = "The spiders are thoughtless creatures, and may attack their creators when fully grown. Requires at least 3 DNA absorptions.";
  override buttonIconState = "spread_infestation";
  override chemicalCost = 45;
  override dnaCost = 1;
  override reqAbsorbs = 3;

  protected override stingAction(user: Mob): boolean {
  super.stingAction(user, null);
    const T = user.getTurf();
    for (let i = 0; i < 2; i++) world.spawn("/obj/structure/spider/spiderling/hunter", T);
    return true;
  }
}

// ---- Strained Muscles ----

/** MOVESPEED_ID_CHANGELING_MUSCLES */
const MOVESPEED_ID_CHANGELING_MUSCLES = "changeling_muscles";

/** /datum/action/changeling/strained_muscles: a burst of speed that wears the body down the longer it lasts */
class StrainedMuscles extends ChangelingPower {
  name = "Strained Muscles";
  override desc = "We evolve the ability to reduce the acid buildup in our muscles, allowing us to move much faster.";
  override helptext = "The strain will make us tired, and we will rapidly become fatigued. Standard weight restrictions, like hardsuits, still apply. Cannot be used in lesser form.";
  override buttonIconState = "strained_muscles";
  override dnaCost = 1;
  override reqHuman = true;
  /** Grows every four seconds; the damage grows with it */
  private stacks = 0;

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Human)) return false;
    super.stingAction(user, null);
    this.active = !this.active;
    if (this.active) user.toChat("<span class='notice'>Our muscles tense and strengthen.</span>");
    else {
      user.movespeedModifiers.delete(MOVESPEED_ID_CHANGELING_MUSCLES);
      user.toChat("<span class='notice'>Our muscles relax.</span>");
      if (this.stacks >= 10) {
        user.toChat("<span class='danger'>We collapse in exhaustion.</span>");
        user.paralyze(60);
        user.emote("gasp");
      }
    }
    void this.muscleLoop(user);
    return true;
  }

  private async muscleLoop(user: Human): Promise<void> {
    while (this.active && !user.destroyed) {
      user.movespeedModifiers.set(MOVESPEED_ID_CHANGELING_MUSCLES, -1);
      if (user.stat !== Stat.Conscious || user.staminaLoss >= 90) {
        this.active = false;
        user.toChat("<span class='notice'>Our muscles relax without the energy to strengthen them.</span>");
        user.paralyze(40);
        user.movespeedModifiers.delete(MOVESPEED_ID_CHANGELING_MUSCLES);
        break;
      }
      this.stacks++;
      // At first the changeling may regenerate stamina fast enough to nullify fatigue, but it stacks
      user.adjustStaminaLoss(this.stacks * 1.3);
      if (this.stacks === 11) user.toChat("<span class='warning'>Our legs are really starting to hurt...</span>");
      await sleep(40);
    }
    // The stacks fall away fairly quickly while it's off
    while (!this.active && this.stacks) {
      this.stacks--;
      await sleep(20);
    }
  }
}

// ---- Transform ----

/** /datum/action/changeling/transform: the appearance and voice of someone absorbed */
class Transform extends ChangelingPower {
  name = "Transform";
  override desc = "We take on the appearance and voice of one we have absorbed. Costs 5 chemicals.";
  override buttonIconState = "transform";
  override chemicalCost = 5;
  override dnaCost = 0;
  override reqDna = 1;
  override reqHuman = true;

  protected override async stingAction(user: Mob): Promise<boolean> {
    if (!(user instanceof Human)) return false;
    const chosenProf = await lingOf(user)!.selectDna("Select the target DNA: ", "Target DNA");
    if (!chosenProf) return false;
    super.stingAction(user, null);
    changelingTransform(user, chosenProf);
    return true;
  }
}

for (const power of [AbsorbDna, AdrenalineSacs, AugmentedEyesight, Biodegrade, ChameleonSkin, DigitalCamouflage, DissonantShriek, RevivingStasis, Fleshmend, LastResort, HivemindCommunication, LesserForm, HivemindLink, MimicVoice, AnatomicPanacea, PheromoneReceptors, Regenerate, ResonantShriek, SpreadInfestation, StrainedMuscles, Transform]) {
  registerChangelingPower(power);
}

