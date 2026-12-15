// Programs that buff the host in generally passive ways (nanite_programs/buffing.dm)
import { Trait } from "../../../engine/traits";
import { Human } from "../../mobs/human";
import { isRevolutionary } from "../../antag/revolution";
import { NaniteProgram, registerProgram } from "../nanites";

const SOURCE = "nanites";

/** Nerve Support: the host is stunned for half as long */
class Nervous extends NaniteProgram {
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    if (this.host instanceof Human) this.host.physiology.stunMod *= 0.5;
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    if (this.host instanceof Human) this.host.physiology.stunMod *= 2;
  }
}

/** Adrenaline Burst */
class Adrenaline extends NaniteProgram {
  override trigger() {
    if (!super.trigger()) return false;
    const host = this.host;
    host.toChat("<span class='notice'>You feel a sudden surge of energy!</span>");
    host.clearAllImmobility();
    host.adjustStaminaLoss(-75);
    host.setResting(false);
    host.updateMobility();
    this.hostReagents?.add("/datum/reagent/medicine/stimulants", 1.5);
    return true;
  }
}

/** Dermal Hardening and Dermal Refractive Surface */
abstract class ArmorProgram extends NaniteProgram {
  protected abstract readonly armor: Record<string, number>;
  private addArmor(sign: 1 | -1) {
    if (!(this.host instanceof Human)) return;
    const mods = this.host.armorMods;
    for (const [kind, amount] of Object.entries(this.armor)) mods[kind] = (mods[kind] ?? 0) + sign * amount;
  }
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    this.addArmor(1);
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.addArmor(-1);
  }
}
class Hardening extends ArmorProgram {
  protected readonly armor = { melee: 50, bullet: 35 };
}
class Refractive extends ArmorProgram {
  protected readonly armor = { laser: 50, energy: 35 };
}

/** Rapid Coagulation */
class Coagulating extends NaniteProgram {
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    if (this.host instanceof Human) this.host.physiology.bleedMod *= 0.1;
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    if (this.host instanceof Human) this.host.physiology.bleedMod *= 10;
  }
}

/** Electric Conduction */
class Conductive extends NaniteProgram {
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    this.host.traits.add(Trait.ShockImmune, SOURCE);
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.host.traits.delete(Trait.ShockImmune, SOURCE);
  }
}

/** Mental Barrier: not on a revolutionary, or they'd be one with an implant */
class Mindshield extends NaniteProgram {
  override enablePassiveEffect() {
    super.enablePassiveEffect();
    if (isRevolutionary(this.host)) return;
    this.host.traits.add(Trait.Mindshield, SOURCE);
    this.host.changed();
  }
  override disablePassiveEffect() {
    super.disablePassiveEffect();
    this.host.traits.delete(Trait.Mindshield, SOURCE);
    this.host.changed();
  }
}

registerProgram("nervous", Nervous);
registerProgram("triggered/adrenaline", Adrenaline);
registerProgram("hardening", Hardening);
registerProgram("refractive", Refractive);
registerProgram("coagulating", Coagulating);
registerProgram("conductive", Conductive);
registerProgram("mindshield", Mindshield);
