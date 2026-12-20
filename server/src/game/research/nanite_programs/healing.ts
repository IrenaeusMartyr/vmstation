// Programs that heal the host in some way (nanite_programs/healing.dm)
import { world } from "../../../engine/world";
import { Trait } from "../../../engine/traits";
import { Carbon } from "../../mobs/human";
import { getDamagedBodyparts, BODYPART_ORGANIC, BODYPART_ROBOTIC } from "../../mobs/bodyparts";
import { ghostOf, notifyGhostCloning } from "../../mobs/observer";
import { isHellbound } from "../../medical/defib";
import { setHeartattack } from "../../medical/internal_organs/heart";
import { Brain, getOrgan } from "../../medical/organs";
import { cureTraumaType, traumasOf, TraumaResilience } from "../../medical/traumas";
import { log, LogCategory } from "../../../log";
import { ToxinReagent } from "../../reagents/toxin_reagents";
import { prob } from "../../util";
import { NaniteProgram, registerProgram } from "../nanites";

const BODYTEMP_NORMAL = 310.15;
const TEMPERATURE_DAMAGE_COEFFICIENT = 1.5;
const BLOOD_VOLUME_SAFE = 475;
/** How long after death the nanites can still bring a host back, in milliseconds */
const DEFIB_WINDOW = 180000;
const MAX_REVIVE_DAMAGE = 180;

/** Heals every damaged limb of one kind, or a simpler body as a whole */
abstract class LimbHealer extends NaniteProgram {
  protected readonly limbs: number = BODYPART_ORGANIC;
  protected readonly amount: number = 1;
  protected damagedLimbs() {
    return this.host instanceof Carbon ? getDamagedBodyparts(this.host, true, true, false, this.limbs) : [];
  }
  protected isDamaged() {
    return !!(this.host.getBruteLoss() || this.host.getFireLoss());
  }
  override activeEffect() {
    const host = this.host;
    if (!(host instanceof Carbon)) {
      host.adjustBruteLoss(-this.amount, true);
      host.adjustFireLoss(-this.amount, true);
      return;
    }
    const parts = this.damagedLimbs();
    const each = this.amount / parts.length;
    let update = false;
    for (const part of parts) update = part.healDamage(each, each, 0, this.limbs) || update;
    if (update) host.updateIcon();
  }
}

/** Accelerated Regeneration */
class Regenerative extends LimbHealer {
  override checkConditions() {
    if (!this.isDamaged() || (this.host instanceof Carbon && !this.damagedLimbs().length)) return false;
    return super.checkConditions();
  }
}
/** Bio-Reconstruction: can't tell harmed from unharmed, and runs either way */
class RegenerativeAdvanced extends LimbHealer {
  protected override readonly amount = 3;
}
/** Mechanical Repair */
class Repairing extends LimbHealer {
  protected override readonly limbs = BODYPART_ROBOTIC;
  override checkConditions() {
    if (!this.isDamaged()) return false;
    if (this.host instanceof Carbon ? !this.damagedLimbs().length : !this.host.mobBiotypes.includes("robotic")) return false;
    return super.checkConditions();
  }
}

/** Temperature Adjustment */
class Temperature extends NaniteProgram {
  override checkConditions() {
    const temperature = this.host.bodytemperature;
    if (temperature > BODYTEMP_NORMAL - 30 && temperature < BODYTEMP_NORMAL + 30) return false;
    return super.checkConditions();
  }
  override activeEffect() {
    const change = 40 * TEMPERATURE_DAMAGE_COEFFICIENT;
    if (this.host.bodytemperature > BODYTEMP_NORMAL) this.host.adjustBodytemperature(-change, BODYTEMP_NORMAL);
    else this.host.adjustBodytemperature(change, 0, BODYTEMP_NORMAL);
  }
}

/** Blood Purification */
class Purging extends NaniteProgram {
  protected foreignReagents() {
    return [...(this.hostReagents?.list ?? [])];
  }
  override checkConditions() {
    if (!this.host.getToxLoss() && !this.foreignReagents().length) return false;
    return super.checkConditions();
  }
  override activeEffect() {
    this.host.adjustToxLoss(-1);
    for (const R of this.foreignReagents()) this.hostReagents!.remove(R.type, 1);
  }
}
/** Selective Blood Purification: only toxins */
class PurgingAdvanced extends Purging {
  protected override foreignReagents() {
    return super.foreignReagents().filter((R) => R instanceof ToxinReagent);
  }
}

/** Neural Regeneration */
class BrainHeal extends NaniteProgram {
  protected readonly amount: number = 1;
  protected readonly resilience: TraumaResilience = TraumaResilience.Basic;
  override checkConditions() {
    const traumatized = this.host instanceof Carbon && traumasOf(this.host).length > 0;
    if (!traumatized && this.host.getOrganLoss("brain") <= 0) return false;
    return super.checkConditions();
  }
  override activeEffect() {
    this.host.adjustOrganLoss("brain", -this.amount);
    if (this.host instanceof Carbon && prob(10)) cureTraumaType(this.host, undefined, this.resilience);
  }
}
/** Neural Reimaging */
class BrainHealAdvanced extends BrainHeal {
  protected override readonly amount = 2;
  protected override readonly resilience = TraumaResilience.Lobotomy;
}

/** Blood Regeneration */
class BloodRestoring extends NaniteProgram {
  override checkConditions() {
    if (!(this.host instanceof Carbon) || this.host.bloodVolume >= BLOOD_VOLUME_SAFE) return false;
    return super.checkConditions();
  }
  override activeEffect() {
    if (this.host instanceof Carbon) this.host.bloodVolume += 2;
  }
}

/** Defibrillation */
class Defib extends NaniteProgram {
  override trigger() {
    if (!super.trigger()) return false;
    notifyGhostCloning(this.host, "Your heart is being defibrillated by nanites. Re-enter your corpse if you want to be revived!");
    this.addTimer(() => this.charge(), 5000);
    return true;
  }
  private checkRevivable(C: Carbon) {
    if (C.suiciding || isHellbound(C) || C.hasTrait(Trait.Husk)) return false;
    if (world.time - C.timeOfDeath > DEFIB_WINDOW) return false;
    if (C.getBruteLoss() >= MAX_REVIVE_DAMAGE || C.getFireLoss() >= MAX_REVIVE_DAMAGE || !C.canBeRevived()) return false;
    // What are we even shocking
    if (!getOrgan(C, "heart")) return false;
    const BR = getOrgan(C, "brain");
    if (!(BR instanceof Brain) || BR.destroyed || BR.brainDeath || BR.failing || BR.suicided) return false;
    return !ghostOf(C);
  }
  private charge() {
    this.host.playSound("sound/machines/defib_charge.ogg", 50, false);
    this.addTimer(() => this.zap(), 3000);
  }
  private zap() {
    const C = this.host;
    C.playSound("sound/machines/defib_zap.ogg", 50, false);
    if (!(C instanceof Carbon) || !this.checkRevivable(C)) {
      C.playSound("sound/machines/defib_failed.ogg", 50, false);
      return;
    }
    C.playSound("sound/machines/defib_success.ogg", 50, false);
    setHeartattack(C, false);
    C.revive();
    C.emote("gasp");
    C.jitter(100);
    world.events.emit("minorShock", C);
    log(LogCategory.Game, `${C.name} has been successfully defibrillated by nanites.`);
  }
}

registerProgram("regenerative", Regenerative);
registerProgram("regenerative_advanced", RegenerativeAdvanced);
registerProgram("repairing", Repairing);
registerProgram("temperature", Temperature);
registerProgram("purging", Purging);
registerProgram("purging_advanced", PurgingAdvanced);
registerProgram("brain_heal", BrainHeal);
registerProgram("brain_heal_advanced", BrainHealAdvanced);
registerProgram("blood_restoring", BloodRestoring);
registerProgram("triggered/defib", Defib);
