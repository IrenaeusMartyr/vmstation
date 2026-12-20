// Programs specifically engineered to cause harm to either the user or its surroundings, as opposed to ones that only
// do it due to broken programming (nanite_programs/weapon.dm). Very dangerous!
import { world } from "../../../engine/world";
import { escapeHtml } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Carbon } from "../../mobs/human";
import { brainwash, unbrainwash } from "../../antag/brainwashing";
import { explosion, empulse } from "../../explosion";
import { Heart } from "../../medical/internal_organs/heart";
import { getOrgan } from "../../medical/organs";
import { prompts } from "../../input";
import { keyName } from "../../investigate";
import { log, LogCategory } from "../../../log";
import { MAX_MESSAGE_LEN } from "../../speech";
import { clamp, pick, prob, pTheir, rand } from "../../util";
import { NaniteProgram, registerProgram } from "../nanites";

/** Cellular Breakdown */
class FleshEating extends NaniteProgram {
  override activeEffect() {
    if (this.host instanceof Carbon) this.host.takeBodypartDamage(1, 0, 0);
    else this.host.adjustBruteLoss(1, true);
    if (prob(3)) this.host.toChat("<span class='warning'>You feel a stab of pain from somewhere inside you.</span>");
  }
}

/** Poisoning */
class Poison extends NaniteProgram {
  override activeEffect() {
    this.host.adjustToxLoss(1);
    if (!prob(2)) return;
    this.host.toChat("<span class='warning'>You feel nauseous.</span>");
    if (this.host instanceof Carbon) this.host.vomit(20);
  }
}

/** Memory Leak */
class MemoryLeak extends NaniteProgram {
  override activeEffect() {
    if (!prob(6)) return;
    const target = pick(this.nanites!.programs);
    if (target !== this) target.softwareError();
  }
}

/** Aggressive Replication: needs 200 nanites to break even */
class AggressiveReplication extends NaniteProgram {
  override activeEffect() {
    const extraRegen = Math.round((this.nanites!.naniteVolume / 200) * 10) / 10;
    this.nanites!.adjustNanites(extraRegen);
    this.host.adjustBruteLoss(extraRegen / 2, true);
  }
}

/** Meltdown */
class Meltdown extends NaniteProgram {
  override activeEffect() {
    this.host.adjustFireLoss(3.5);
  }
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    this.host.toChat("<span class='userdanger'>Your blood is burning!</span>");
    this.nanites!.safetyThreshold = 0;
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.host.toChat("<span class='warning'>Your blood cools down, and the pain gradually fades.</span>");
  }
}

/** Chain Detonation */
class Explosive extends NaniteProgram {
  override trigger() {
    if (!super.trigger()) return false;
    const host = this.host;
    host.visibleMessage(
      `<span class='warning'>${escapeHtml(host.name)} starts emitting a high-pitched buzzing, and ${pTheir(host)} skin begins to glow...</span>`,
      "<span class='userdanger'>You start emitting a high-pitched buzzing, and your skin begins to glow...</span>",
    );
    this.addTimer(() => this.boom(), clamp(this.nanites!.naniteVolume * 0.35, 25, 150) * 100);
    return true;
  }
  private boom() {
    const nanites = this.nanites!;
    const range = (per: number) => Math.floor(nanites.naniteVolume / per) - 1;
    explosion(this.host, range(200), range(100), range(50));
    nanites.qdel();
  }
}

/** Heart-Stopper */
class HeartStop extends NaniteProgram {
  override trigger() {
    if (!super.trigger()) return false;
    const heart = this.host instanceof Carbon ? getOrgan(this.host, "heart") : null;
    if (heart instanceof Heart) {
      if (heart.beating) heart.stop();
      else heart.restart();
    }
    return true;
  }
}

/** Electromagnetic Resonance */
class Emp extends NaniteProgram {
  override trigger() {
    if (!super.trigger()) return false;
    empulse(this.host, 1, 2);
    return true;
  }
}

/** Sub-Dermal Combustion */
class Pyro extends NaniteProgram {
  override checkConditions() {
    if (this.host.fireStacks >= 10 && this.host.onFire) return false;
    return super.checkConditions();
  }
  override activeEffect() {
    this.host.fireStacks += 1;
    this.host.igniteMob();
  }
}

/** Cryogenic Treatment */
class Cryo extends NaniteProgram {
  override checkConditions() {
    if (this.host.bodytemperature <= 70) return false;
    return super.checkConditions();
  }
  override activeEffect() {
    this.host.adjustBodytemperature(-rand(15, 25), 50);
  }
}

/** Mind Control */
class MindControl extends NaniteProgram {
  /** Avoids spam when nanites are running low */
  private cooldown = 0;
  directive = "...";

  override async setExtraSetting(user: Mob, setting: string) {
    if (setting !== "Directive") return;
    const directive = await prompts.text(user, "Directive", "Choose the directive to imprint with mind control.", MAX_MESSAGE_LEN, this.directive);
    if (directive) this.directive = directive;
  }
  override getExtraSetting(setting: string) {
    return setting === "Directive" ? this.directive : null;
  }
  protected override copyExtraSettingsTo(target: this) {
    target.directive = this.directive;
  }
  override enablePassiveEffect() {
    if (world.time < this.cooldown) return;
    super.enablePassiveEffect();
    brainwash(this.host, this.directive);
    log(LogCategory.Game, `A mind control nanite program brainwashed ${keyName(this.host)} with the objective '${this.directive}'.`);
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    unbrainwash(this.host);
    log(LogCategory.Game, `${keyName(this.host)} is no longer brainwashed by nanites.`);
    this.cooldown = world.time + 45000;
  }
}

registerProgram("flesh_eating", FleshEating);
registerProgram("poison", Poison);
registerProgram("memory_leak", MemoryLeak);
registerProgram("aggressive_replication", AggressiveReplication);
registerProgram("meltdown", Meltdown);
registerProgram("triggered/explosive", Explosive);
registerProgram("triggered/heart_stop", HeartStop);
registerProgram("triggered/emp", Emp);
registerProgram("pyro", Pyro);
registerProgram("cryo", Cryo);
registerProgram("mind_control", MindControl);
