// Tails (modules/surgery/organs/tails.dm). Tails only work on humans: a cat tail or a lizard tail adds its mutant
// bodypart to the body it's in, and taking one out stops the wagging and takes the part (and its look) with it.
import { registerType } from "../../../engine/registry";
import { Human, type Carbon } from "../../mobs/human";
import { MUTANT_PARTS } from "../../mobs/species";
import { setWagging } from "../../mobs/felinids_moths";
import { Organ } from "../organs";

/** dna.species.mutant_bodyparts for this body, starting from the species' own */
function bodyparts(H: Human): Set<string> {
  H.mutantBodyparts ??= new Set(Object.keys(MUTANT_PARTS[H.species.id] ?? {}));
  return H.mutantBodyparts;
}

export class Tail extends Organ {
  override type = "/obj/item/organ/tail";
  override slot = "tail";
  override zone = "groin";
  tailType = "None";
  override onRemove(H: Carbon) {
    if (H instanceof Human) setWagging(H, false);
  }
}

export class CatTail extends Tail {
  override type = "/obj/item/organ/tail/cat";
  override tailType = "Cat";
  override onInsert(H: Carbon) {
    if (!(H instanceof Human)) return;
    const parts = bodyparts(H);
    if (!parts.has("tail_human")) {
      parts.add("tail_human");
      H.features.tail_human = this.tailType;
      H.updateIcon();
    }
  }
  override onRemove(H: Carbon) {
    super.onRemove(H);
    if (!(H instanceof Human)) return;
    H.features.tail_human = "None";
    bodyparts(H).delete("tail_human");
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
    const parts = bodyparts(H);
    // Checked, so it doesn't overwrite the tail of a lizard it spawned in
    if (!parts.has("tail_lizard")) {
      H.features.tail_lizard = this.tailType;
      parts.add("tail_lizard");
    }
    if (!parts.has("spines")) {
      H.features.spines = this.spines;
      parts.add("spines");
    }
    H.updateIcon();
  }
  override onRemove(H: Carbon) {
    super.onRemove(H);
    if (!(H instanceof Human)) return;
    const parts = bodyparts(H);
    parts.delete("tail_lizard");
    parts.delete("spines");
    this.color = H.mutantColor ?? null;
    this.tailType = H.features.tail_lizard ?? this.tailType;
    this.spines = H.features.spines ?? this.spines;
    H.updateIcon();
  }
}

registerType("/obj/item/organ/tail", Tail);
registerType("/obj/item/organ/tail/cat", CatTail);
registerType("/obj/item/organ/tail/lizard", LizardTail);
