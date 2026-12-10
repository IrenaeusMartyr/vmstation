// Tails (modules/surgery/organs/tails.dm). Tails only work on humans: a cat tail or a lizard tail adds its mutant
// bodypart to the body it's in, and taking one out stops the wagging and takes the part (and its look) with it.
import { registerType } from "../../../engine/registry";
import { Human, type Carbon } from "../../mobs/human";
import { Organ } from "../organs";

/** dna.species.mutant_bodyparts |= */
function addPart(H: Human, part: string) {
  if (!H.species.mutantBodyparts.includes(part)) H.species.mutantBodyparts.push(part);
}
/** dna.species.mutant_bodyparts -= */
function removePart(H: Human, part: string) {
  H.species.mutantBodyparts = H.species.mutantBodyparts.filter((p) => p !== part);
}

export class Tail extends Organ {
  override type = "/obj/item/organ/tail";
  override slot = "tail";
  override zone = "groin";
  tailType = "None";
  override onRemove(H: Carbon) {
    if (H instanceof Human) H.species.stopWaggingTail(H);
  }
}

export class CatTail extends Tail {
  override type = "/obj/item/organ/tail/cat";
  override tailType = "Cat";
  override onInsert(H: Carbon) {
    if (!(H instanceof Human)) return;
    if (!H.species.mutantBodyparts.includes("tail_human")) {
      addPart(H, "tail_human");
      H.features.tail_human = this.tailType;
      H.updateIcon();
    }
  }
  override onRemove(H: Carbon) {
    super.onRemove(H);
    if (!(H instanceof Human)) return;
    H.features.tail_human = "None";
    removePart(H, "tail_human");
    this.color = H.hairColor;
    H.updateIcon();
  }
}

export class LizardTail extends Tail {
  override type = "/obj/item/organ/tail/lizard";
  override tailType = "Smooth";
  spines = "None";
  override onInsert(H: Carbon) {
    if (!(H instanceof Human)) return;
    // Checked, so it doesn't overwrite the tail of a lizard it spawned in
    if (!H.species.mutantBodyparts.includes("tail_lizard")) {
      H.features.tail_lizard = this.tailType;
      addPart(H, "tail_lizard");
    }
    if (!H.species.mutantBodyparts.includes("spines")) {
      H.features.spines = this.spines;
      addPart(H, "spines");
    }
    H.updateIcon();
  }
  override onRemove(H: Carbon) {
    super.onRemove(H);
    if (!(H instanceof Human)) return;
    removePart(H, "tail_lizard");
    removePart(H, "spines");
    this.color = "#" + H.features.mcolor;
    this.tailType = H.features.tail_lizard ?? this.tailType;
    this.spines = H.features.spines ?? this.spines;
    H.updateIcon();
  }
}

registerType("/obj/item/organ/tail", Tail);
registerType("/obj/item/organ/tail/cat", CatTail);
registerType("/obj/item/organ/tail/lizard", LizardTail);
