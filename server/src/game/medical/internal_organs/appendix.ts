// The appendix (modules/surgery/organs/appendix.dm). An inflamed one poisons its owner until it is cut out; taking it
// out cures appendicitis, and putting an inflamed one back brings the appendicitis with it.
import { registerType } from "../../../engine/registry";
import { cure, infect, diseasesOf } from "../../disease/disease";
import type { Carbon } from "../../mobs/human";
import { Organ, STANDARD_ORGAN_HEALING, STANDARD_ORGAN_DECAY } from "../organs";

export class Appendix extends Organ {
  override type = "/obj/item/organ/appendix";
  override slot = "appendix";
  override zone = "groin";
  override healingFactor = STANDARD_ORGAN_HEALING;
  override decayFactor = STANDARD_ORGAN_DECAY;
  inflamed = false;

  override updateIconState() {
    this.iconState = this.inflamed ? "appendixinflamed" : "appendix";
    this.name = this.inflamed ? "inflamed appendix" : "appendix";
  }

  override onLife() {
    super.onLife();
    // Forced, so slime people can't use it to gain toxin damage
    if (this.failing && this.owner) this.owner.adjustToxLoss(4, true, true);
  }

  override remove(M: Carbon, special = false) {
    if (M && diseasesOf(M).some((d) => d.def.id === "appendicitis")) {
      cure(M, "appendicitis");
      this.inflamed = true;
    }
    this.updateIcon();
    super.remove(M, special);
  }

  override insert(M: Carbon, special = false, dropIfReplaced = true) {
    super.insert(M, special, dropIfReplaced);
    if (this.inflamed) infect(M, "appendicitis", true);
  }

  override prepareEat() {
    const S = super.prepareEat() as (ReturnType<Organ["prepareEat"]> & { reagents?: { add(p: string, n: number): number } }) | null;
    if (this.inflamed) S?.reagents?.add("/datum/reagent/toxin/bad_food", 5);
    return S;
  }
}

registerType("/obj/item/organ/appendix", Appendix);
