// Changeling stings, ported from modules/antagonists/changeling/powers/tiny_prick.dm: a sting is prepared with its
// button, then delivered by middle or alt clicking someone within sting range.
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { findPath } from "../../engine/path";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { EYE_DAMAGE } from "../medical/internal_organs/eyes";
import { hasDNA, updateappearance } from "../genetics/dna";
import { humanize, TR_DEFAULTMSG, TR_KEEP_ALL, TR_KEEPSE } from "../mobs/transform";
import { log, LogCategory } from "../../log";
import { rand } from "../util";
import { ChangelingPower } from "./changeling_powers";
import { type ArmBlade } from "./changeling_mutations";
import { type ChangelingProfile, Changeling, DnaBarrier, applyDna, lingOf, registerChangelingPower, speciesHasTrait } from "./changeling";

const e = escapeHtml;

/** log_combat() for a sting */
function logSting(user: Mob, target: Mob, what: string, addition = ""): void {
  log(LogCategory.Attack, `${user.userkey}/${user.name} stung ${target.userkey ?? "npc"}/${target.name} with ${what}${addition}`);
}

/** /datum/action/changeling/sting: prepared with the button, delivered with a click */
export abstract class ChangelingSting extends ChangelingPower {
  /** Trigger(): prepares the sting, or puts it away */
  override use(user: Mob): void {
    const changeling = lingOf(user);
    if (!changeling) return;
    if (!changeling.chosenSting) this.setSting(user);
    else this.unsetSting(user);
  }

  /** set_sting() */
  protected setSting(user: Mob): void {
    user.toChat("<span class='notice'>We prepare our sting. Alt+click or click the middle mouse button on a target to sting them.</span>");
    lingOf(user)!.chosenSting = this;
    user.updateHud();
  }

  /** unset_sting() */
  unsetSting(user: Mob): void {
    user.toChat("<span class='warning'>We retract our sting, we can't sting anyone for now.</span>");
    const changeling = lingOf(user);
    if (changeling) changeling.chosenSting = null;
    user.updateHud();
  }

  /** The target is a carbon within sting range of a path, and stinging a fellow changeling costs double */
  override canSting(user: Mob, target: Mob | null): boolean | Promise<boolean> {
    if (!super.canSting(user, target)) return false;
    const changeling = lingOf(user)!;
    if (!changeling.chosenSting) user.toChat("We haven't prepared our sting yet!");
    if (!(target instanceof Carbon)) return false;
    if (!user.loc?.isTurf()) return false;
    if (!withinStingRange(user, target, changeling.stingRange)) return false;
    if (target.mind?.hasAntagDatum(Changeling)) {
      this.stingFeedback(user, target);
      changeling.chemCharges -= this.chemicalCost;
    }
    return true;
  }

  protected override stingFeedback(user: Mob, target: Mob | null): void {
    if (!target) return;
    user.toChat(`<span class='notice'>We stealthily sting ${e(target.name)}.</span>`);
    if (target.mind?.hasAntagDatum(Changeling)) target.toChat("<span class='warning'>You feel a tiny prick.</span>");
  }
}

/** AStar(user, target.loc, Distance, sting_range): there's a way to the target no longer than the sting's range */
function withinStingRange(user: Mob, target: Mob, range: number): boolean {
  const from = user.getTurf();
  const to = target.getTurf();
  if (!from || !to || from.z !== to.z) return false;
  if (from === to) return true;
  if (Math.max(Math.abs(from.x - to.x), Math.abs(from.y - to.y)) > range) return false;
  const path = findPath(user, from, to, { maxNodes: 200, passThrough: (blocker) => blocker instanceof Living });
  return !!path && path.length <= range;
}

/** /datum/action/changeling/sting/transformation: forces the victim into one of the stored identities */
class TransformationSting extends ChangelingSting {
  name = "Transformation Sting";
  override desc = "We silently sting a human, injecting a retrovirus that forces them to transform. Costs 50 chemicals.";
  override helptext = "The victim will transform much like a changeling would. Does not provide a warning to others. Mutations will not be transferred, and monkeys will become human.";
  override buttonIconState = "sting_transform";
  override chemicalCost = 50;
  override dnaCost = 3;
  private selectedDna: ChangelingProfile | null = null;

  /** Choosing the identity comes before preparing the sting */
  override use(user: Mob): void {
    void this.chooseAndPrepare(user);
  }

  private async chooseAndPrepare(user: Mob): Promise<void> {
    const changeling = lingOf(user);
    if (!changeling) return;
    if (changeling.chosenSting) {
      this.unsetSting(user);
      return;
    }
    this.selectedDna = await changeling.selectDna("Select the target DNA: ", "Target DNA");
    if (!this.selectedDna) return;
    if (this.selectedDna.dna && speciesHasTrait(this.selectedDna.dna.species, DnaBarrier.NoTransformationSting)) {
      user.toChat("<span class='notice'>That DNA is not compatible with changeling retrovirus!</span>");
      return;
    }
    super.use(user);
  }

  override canSting(user: Mob, target: Mob | null): boolean | Promise<boolean> {
    if (!super.canSting(user, target)) return false;
    if (!(target instanceof Carbon) || (target instanceof Human && (target.hasTrait(Trait.Husk) || speciesHasTrait(target.speciesId, DnaBarrier.NoTransformationSting)))) {
      user.toChat("<span class='warning'>Our sting appears ineffective against its DNA.</span>");
      return false;
    }
    return true;
  }

  protected override async stingAction(user: Mob, target: Mob | null): Promise<boolean> {
    const prof = this.selectedDna;
    if (!prof || !(target instanceof Carbon)) return false;
    logSting(user, target, "transformation sting", ` new identity is '${prof.dna.name}'`);
    let C: Carbon | null = target;
    if (C.isType("/mob/living/carbon/monkey")) {
      user.toChat(`<span class='notice'>Our genes cry out as we sting ${e(target.name)}!</span>`);
      C = await humanize(C, (TR_KEEP_ALL & ~TR_KEEPSE) | TR_DEFAULTMSG);
    }
    if (!(C instanceof Human)) return true;
    applyDna(C, prof.dna);
    updateappearance(C);
    return true;
  }
}

/** /datum/action/changeling/sting/false_armblade: the victim's arm becomes a dull, useless blade for a minute */
class FalseArmbladeSting extends ChangelingSting {
  name = "False Armblade Sting";
  override desc = "We silently sting a human, injecting a retrovirus that mutates their arm to temporarily appear as an armblade. Costs 20 chemicals.";
  override helptext = "The victim will form an armblade much like a changeling would, except the armblade is dull and useless.";
  override buttonIconState = "sting_armblade";
  override chemicalCost = 20;
  override dnaCost = 1;

  override canSting(user: Mob, target: Mob | null): boolean | Promise<boolean> {
    if (!super.canSting(user, target)) return false;
    if (target instanceof Carbon && (target.hasTrait(Trait.Husk) || !hasDNA(target))) {
      user.toChat("<span class='warning'>Our sting appears ineffective against its DNA.</span>");
      return false;
    }
    return true;
  }

  protected override stingAction(user: Mob, target: Mob | null): boolean {
    if (!(target instanceof Carbon)) return false;
    logSting(user, target, "false armblade sting");
    const held = target.getActiveHeld();
    if (held && !target.dropItem(held)) {
      const their = target instanceof Human ? (target.gender === "female" ? "her" : target.gender === "male" ? "his" : "their") : "its";
      user.toChat(`<span class='warning'>${e(held.name)} is stuck to ${their} hand, you cannot grow a false armblade over it!</span>`);
      return false;
    }
    super.stingAction(user, target);
    if (target.isType("/mob/living/carbon/monkey")) user.toChat(`<span class='notice'>Our genes cry out as we sting ${e(target.name)}!</span>`);
    const blade = world.spawn<ArmBlade>("/obj/item/melee/arm_blade/false", target.getTurf());
    target.putInHands(blade);
    target.visibleMessage(`<span class='warning'>A grotesque blade forms around ${e(target.name)}'s arm!</span>`, "<span class='userdanger'>Your arm twists and mutates, transforming into a horrific monstrosity!</span>", "<span class='italics'>You hear organic matter ripping and tearing!</span>");
    target.playSound("sound/effects/blobattack.ogg", 30, true);
    target.addTimer(() => this.removeFake(target, blade), 60000);
    return true;
  }

  private removeFake(target: Carbon, blade: ArmBlade): void {
    if (blade.destroyed) return;
    target.playSound("sound/effects/blobattack.ogg", 30, true);
    const their = target instanceof Human ? (target.gender === "female" ? "her" : target.gender === "male" ? "his" : "their") : "its";
    target.visibleMessage(`<span class='warning'>With a sickening crunch, ${e(target.name)} reforms ${their} ${e(blade.name)} into an arm!</span>`, `<span class='warning'>${e(blade.name)} reforms back to normal.</span>`, "<span class='italics'>You hear organic matter ripping and tearing!</span>");
    target.unequip(blade, true);
    blade.qdel();
    target.updateInhands();
  }
}

/** /datum/action/changeling/sting/extract_dna */
class ExtractDnaSting extends ChangelingSting {
  name = "Extract DNA Sting";
  override desc = "We stealthily sting a target and extract their DNA. Costs 25 chemicals.";
  override helptext = "Will give you the DNA of your target, allowing you to transform into them.";
  override buttonIconState = "sting_extract";
  override chemicalCost = 25;
  override dnaCost = 0;

  override canSting(user: Mob, target: Mob | null): boolean | Promise<boolean> {
    if (!super.canSting(user, target)) return false;
    return lingOf(user)!.canAbsorbDna(target);
  }

  protected override stingAction(user: Mob, target: Mob | null): boolean {
    if (!(target instanceof Human)) return false;
    logSting(user, target, "extraction sting");
    const changeling = lingOf(user)!;
    const prof = changeling.createProfile(target);
    if (!changeling.hasDna(prof.dna)) changeling.addProfile(prof);
    return true;
  }
}

/** /datum/action/changeling/sting/mute */
class MuteSting extends ChangelingSting {
  name = "Mute Sting";
  override desc = "We silently sting a human, completely silencing them for a short time. Costs 20 chemicals.";
  override helptext = "Does not provide a warning to the victim that they have been stung, until they try to speak and cannot.";
  override buttonIconState = "sting_mute";
  override chemicalCost = 20;
  override dnaCost = 2;

  protected override stingAction(user: Mob, target: Mob | null): boolean {
    if (!(target instanceof Living)) return false;
    logSting(user, target, "mute sting");
    target.silent += 30;
    return true;
  }
}

/** /datum/action/changeling/sting/blind */
class BlindSting extends ChangelingSting {
  name = "Blind Sting";
  override desc = "We temporarily blind our victim. Costs 25 chemicals.";
  override helptext = "This sting completely blinds a target for a short time, and leaves them with blurred vision for a long time.";
  override buttonIconState = "sting_blind";
  override chemicalCost = 25;
  override dnaCost = 1;

  protected override stingAction(user: Mob, target: Mob | null): boolean {
    if (!(target instanceof Living)) return false;
    logSting(user, target, "blind sting");
    target.toChat("<span class='danger'>Your eyes burn horrifically!</span>");
    target.becomeNearsighted(EYE_DAMAGE);
    target.blindEyes(20);
    target.blurEyes(40);
    return true;
  }
}

/** /datum/action/changeling/sting/LSD: the hallucinations start thirty to sixty seconds later */
class HallucinationSting extends ChangelingSting {
  name = "Hallucination Sting";
  override desc = "We cause mass terror to our victim.";
  override helptext = "We evolve the ability to sting a target with a powerful hallucinogenic chemical. The target does not notice they have been stung, and the effect occurs after 30 to 60 seconds.";
  override buttonIconState = "sting_lsd";
  override chemicalCost = 10;
  override dnaCost = 1;

  protected override stingAction(user: Mob, target: Mob | null): boolean {
    if (!(target instanceof Living)) return false;
    logSting(user, target, "LSD sting");
    target.addTimer(() => {
      target.hallucination = Math.max(90, target.hallucination);
    }, rand(300, 600) * 100);
    return true;
  }
}

/** /datum/action/changeling/sting/cryo */
class CryogenicSting extends ChangelingSting {
  name = "Cryogenic Sting";
  override desc = "We silently sting our victim with a cocktail of chemicals that freezes them from the inside. Costs 15 chemicals.";
  override helptext = "Does not provide a warning to the victim, though they will likely realize they are suddenly freezing.";
  override buttonIconState = "sting_cryo";
  override chemicalCost = 15;
  override dnaCost = 2;

  protected override stingAction(user: Mob, target: Mob | null): boolean {
    if (!(target instanceof Carbon)) return false;
    logSting(user, target, "cryo sting");
    target.reagents.add("/datum/reagent/consumable/frostoil", 30);
    return true;
  }
}

for (const sting of [BlindSting, CryogenicSting, ExtractDnaSting, FalseArmbladeSting, HallucinationSting, MuteSting, TransformationSting]) registerChangelingPower(sting);
