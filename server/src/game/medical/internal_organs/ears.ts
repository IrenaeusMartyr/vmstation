// Ears (modules/surgery/organs/ears.dm). The ears count down ticks of deafness and carry the long-term damage that
// loud noises leave; badly damaged ears ring, failed ones are deaf until healed. A carbon hears only with working ears.
import { world } from "../../../engine/world";
import { Trait } from "../../../engine/traits";
import { registerType } from "../../../engine/registry";
import { Carbon, Human } from "../../mobs/human";
import { Organ, ORGAN_FAILING, STANDARD_ORGAN_HEALING, STANDARD_ORGAN_DECAY, getOrgan } from "../organs";
import { prob } from "../../util";
import { MUTANT_PARTS } from "../../mobs/species";

export class Ears extends Organ {
  override type = "/obj/item/organ/ears";
  override slot = "ears";
  override zone = "head";
  override healingFactor = STANDARD_ORGAN_HEALING;
  override decayFactor = STANDARD_ORGAN_DECAY;
  /** Ticks of deafness: while above zero, nothing is heard */
  deaf = 0;
  /** Resistance against loud noises */
  bangProtect = 0;
  /** Multiplies both long- and short-term ear damage */
  damageMultiplier = 1;

  override onLife() {
    const C = this.owner;
    if (!(C instanceof Carbon)) return;
    super.onLife();
    // Ear damage can be repaired out of the failing state
    if (this.damage < this.maxHealth && this.failing) this.organFlags &= ~ORGAN_FAILING;
    // Genetic deafness keeps the body from using even healthy ears
    if (C.hasTrait(("deaf" as Trait))) this.deaf = Math.max(this.deaf, 1);
    else if (!this.failing) {
      this.deaf = Math.max(this.deaf - 1, 0);
      if (prob(this.damage / 20) && this.damage > this.lowThreshold) {
        this.adjustEarDamage(0, 4);
        C.client?.sendSound({ file: "sound/weapons/flash_ring.ogg", volume: 100 });
        C.toChat("<span class='warning'>The ringing in your ears grows louder, blocking out any external noises for a moment.</span>");
      }
    } else if (this.failing && this.deaf === 0) this.deaf = 1;
  }

  restoreEars() {
    this.deaf = 0;
    this.damage = 0;
    this.organFlags &= ~ORGAN_FAILING;
    if (this.owner?.hasTrait(("deaf" as Trait))) this.deaf = 1;
  }

  adjustEarDamage(ddmg: number, ddeaf: number) {
    this.damage = Math.max(this.damage + ddmg * this.damageMultiplier, 0);
    this.deaf = Math.max(this.deaf + ddeaf * this.damageMultiplier, 0);
  }

  minimumDeafTicks(value: number) {
    this.deaf = Math.max(this.deaf, value);
  }
}

/** Cat ears show on the head, in the hair colour */
export class CatEars extends Ears {
  override type = "/obj/item/organ/ears/cat";
  override damageMultiplier = 2;
  override onInsert(H: Carbon) {
    if (!(H instanceof Human)) return;
    this.color = H.hairColor;
    (H.mutantBodyparts ??= new Set(Object.keys(MUTANT_PARTS[H.species.id] ?? {}))).add("ears");
    H.features.ears = "Cat";
    H.updateIcon();
  }
  override onRemove(H: Carbon) {
    if (!(H instanceof Human)) return;
    this.color = H.hairColor;
    H.features.ears = "None";
    (H.mutantBodyparts ??= new Set(Object.keys(MUTANT_PARTS[H.species.id] ?? {}))).delete("ears");
    H.updateIcon();
  }
}

/** Penguin ears: the source of a penguin's happy feet */
export class PenguinEars extends Ears {
  override type = "/obj/item/organ/ears/penguin";
  override onInsert(H: Carbon) {
    if (!(H instanceof Human)) return;
    H.toChat("<span class='notice'>You suddenly feel like you've lost your balance.</span>");
    H.traits.add("waddling" as Trait);
  }
  override onRemove(H: Carbon) {
    if (!(H instanceof Human)) return;
    H.toChat("<span class='notice'>Your sense of balance comes back to you.</span>");
    H.traits.delete("waddling" as Trait);
  }
}

/** carbon/restoreEars(), adjustEarDamage(), minimumDeafTicks() */
export function restoreEars(C: Carbon) {
  const E = getOrgan(C, "ears");
  if (E instanceof Ears) E.restoreEars();
}
export function adjustEarDamage(C: Carbon, ddmg: number, ddeaf: number) {
  const E = getOrgan(C, "ears");
  if (E instanceof Ears) E.adjustEarDamage(ddmg, ddeaf);
}

// The carbon's deafness is its ears'
Carbon.earsOf = (C) => {
  const E = getOrgan(C, "ears");
  return E instanceof Ears ? E : null;
};
world.events.on("restoreEars", (C: Carbon) => restoreEars(C));

registerType("/obj/item/organ/ears", Ears);
registerType("/obj/item/organ/ears/cat", CatEars);
registerType("/obj/item/organ/ears/penguin", PenguinEars);
