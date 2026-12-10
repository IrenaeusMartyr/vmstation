// Felinids and mothmen, from species_types/felinid.dm and mothmen.dm. Felinids are humans with cat ears and a tail
// they can wag (purrbation turns humans into them and back). Moths have wings that let them fly about without
// gravity as long as there's air to fly in, at least until a fire burns the wings off, and pest killer poisons them.
import { world } from "../../engine/world";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Human } from "./human";
import { HumanSpecies, Species, newSpecies, registerSpecies } from "./species";
import type { Reagent } from "../reagents/reagent";
import { REAGENTS_METABOLISM } from "../reagents/reagent";
import { EMOTE_HOOKS } from "../emotes";
import { airOf } from "../atmos/air";
import { Organ, getOrgan } from "../medical/organs";
import { mothName, randomUniqueMothName } from "./names";

// ---- felinids ----
/** /datum/species/human/felinid: subtype of human */
export class FelinidSpecies extends HumanSpecies {
  override qualifiesForRank(): boolean {
    return true;
  }
  // Curiosity killed the cat's wagging tail.
  override specDeath(_gibbed: boolean, H: Human) {
    if (H) this.stopWaggingTail(H);
  }
  override specStun(H: Human, amount: number): number {
    if (H) this.stopWaggingTail(H);
    return super.specStun(H, amount);
  }
  override canWagTail(_H: Human): boolean {
    return this.mutantBodyparts.includes("tail_human") || this.mutantBodyparts.includes("waggingtail_human");
  }
  override isWaggingTail(_H: Human): boolean {
    return this.mutantBodyparts.includes("waggingtail_human");
  }
  override startWaggingTail(H: Human) {
    if (this.mutantBodyparts.includes("tail_human")) {
      this.mutantBodyparts = this.mutantBodyparts.filter((p) => p !== "tail_human");
      if (!this.mutantBodyparts.includes("waggingtail_human")) this.mutantBodyparts.push("waggingtail_human");
    }
    H.updateIcon();
  }
  override stopWaggingTail(H: Human) {
    if (this.mutantBodyparts.includes("waggingtail_human")) {
      this.mutantBodyparts = this.mutantBodyparts.filter((p) => p !== "waggingtail_human");
      if (!this.mutantBodyparts.includes("tail_human")) this.mutantBodyparts.push("tail_human");
    }
    H.updateIcon();
  }
  override onSpeciesGain(H: Human, oldSpecies: Species | null, prefLoad = false) {
    // Hah! They got forcefully purrbation'd. Force default felinid parts on them if they have no mutant parts in those areas!
    if (!prefLoad) {
      if (H.features.tail_human === "None") H.features.tail_human = "Cat";
      if (H.features.ears === "None") H.features.ears = "Cat";
    }
    if (H.features.ears === "Cat") world.spawn<Organ>("/obj/item/organ/ears/cat", null).insert(H, false, false);
    else this.mutantears = "/obj/item/organ/ears";
    if (H.features.tail_human === "Cat") world.spawn<Organ>("/obj/item/organ/tail/cat", null).insert(H, false, false);
    else this.mutanttail = null;
    super.onSpeciesGain(H, oldSpecies, prefLoad);
  }
  override onSpeciesLoss(H: Human, newSpecies_: Species, prefLoad = false) {
    const ears = getOrgan(H, "ears");
    const tail = getOrgan(H, "tail");
    if (ears?.isType("/obj/item/organ/ears/cat")) {
      let NE: string | null = null;
      if (newSpecies_?.mutantears) {
        // Roundstart cat ears override new_species.mutantears, reset it here.
        newSpecies_.mutantears = newSpecies(newSpecies_.type).mutantears;
        if (newSpecies_.mutantears) NE = newSpecies_.mutantears;
      }
      // Go with default ears
      world.spawn<Organ>(NE ?? "/obj/item/organ/ears", null).insert(H, false, false);
    }
    if (tail?.isType("/obj/item/organ/tail/cat")) {
      let NT: string | null = null;
      if (newSpecies_?.mutanttail) {
        // Roundstart cat tail overrides new_species.mutanttail, reset it here.
        newSpecies_.mutanttail = newSpecies(newSpecies_.type).mutanttail;
        if (newSpecies_.mutanttail) NT = newSpecies_.mutanttail;
      }
      if (NT) world.spawn<Organ>(NT, null).insert(H, false, false);
      else tail.remove(H);
    }
    super.onSpeciesLoss(H, newSpecies_, prefLoad);
  }
}
registerSpecies("/datum/species/human/felinid", FelinidSpecies);

/** iscatperson() */
const isCatperson = (H: Human) => H.species instanceof FelinidSpecies;
/** ishumanbasic() */
const isHumanBasic = (M: unknown): M is Human => M instanceof Human && M.species instanceof HumanSpecies;

// The wag emote: only with a tail to wag, and stopping is silent
EMOTE_HOOKS.set("/datum/emote/living/carbon/human/wag", {
  can: (m) => m instanceof Human && m.species.canWagTail(m),
  run: (m) => {
    const H = m as Human;
    if (!H.species.canWagTail(H)) return false;
    // select_message_type(): no message for stopping
    const wasWagging = H.species.isWaggingTail(H);
    if (!wasWagging) H.species.startWaggingTail(H);
    else H.species.stopWaggingTail(H);
    return !wasWagging;
  },
});

/** mass_purrbation() */
export function massPurrbation() {
  for (const M of [...world.mobs]) if (isHumanBasic(M)) purrbationApply(M);
}
/** mass_remove_purrbation() */
export function massRemovePurrbation() {
  for (const M of [...world.mobs]) if (isHumanBasic(M)) purrbationRemove(M);
}
/** purrbation_toggle() */
export function purrbationToggle(H: Human, silent = false): boolean | null {
  if (!isHumanBasic(H)) return null;
  if (!isCatperson(H)) {
    purrbationApply(H, silent);
    return true;
  }
  purrbationRemove(H, silent);
  return false;
}
/** purrbation_apply() */
function purrbationApply(H: Human, silent = false) {
  if (!(H instanceof Human) || isCatperson(H)) return;
  H.setSpecies("/datum/species/human/felinid");
  if (!silent) {
    H.toChat("Something is nya~t right.");
    H.getTurf()?.playSound("sound/effects/meow1.ogg", 50, true, -1);
  }
}
/** purrbation_remove() */
export function purrbationRemove(H: Human, silent = false) {
  if (!(H instanceof Human) || !isCatperson(H)) return;
  H.setSpecies("/datum/species/human");
  if (!silent) H.toChat("You are no longer a cat.");
}

// ---- moths ----
const ONE_ATMOSPHERE = 101.325;
/** /datum/species/moth */
export class MothSpecies extends Species {
  override regenerateOrgans(C: Human, oldSpecies: Species | null = null, replaceCurrent = true) {
    super.regenerateOrgans(C, oldSpecies, replaceCurrent);
    // handle_mutant_bodyparts()
    if (C instanceof Human) C.updateIcon();
  }
  override randomName(_gender: string, unique = false, lastname: string | null = null): string {
    if (unique) return randomUniqueMothName();
    let randname = mothName();
    if (lastname) randname += ` ${lastname}`;
    return randname;
  }
  override handleFire(H: Human, noProtection = false): boolean {
    const r = super.handleFire(H, noProtection);
    // if the mob is immune to fire, don't burn wings off.
    if (r) return r;
    // do not go into the extremely hot light. you will not survive
    if (H.features.moth_wings !== "Burnt Off" && H.bodytemperature >= 800 && H.fireStacks > 0) {
      H.toChat("<span class='danger'>Your precious wings burn to a crisp!</span>");
      H.features.moth_wings = "Burnt Off";
      H.updateIcon();
    }
    return r;
  }
  override handleChemicals(chem: Reagent, H: Human): boolean {
    const r = super.handleChemicals(chem, H);
    if (chem.type === "/datum/reagent/toxin/pestkiller") {
      H.adjustToxLoss(3);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
    }
    return r;
  }
  override checkSpeciesWeakness(weapon: Item, _attacker: Mob): number {
    // flyswatters deal 10x damage to moths
    if (weapon.isType("/obj/item/melee/flyswatter")) return 9;
    return 0;
  }
  override spaceMove(H: Human): boolean {
    const r = super.spaceMove(H);
    const T = H.loc;
    if (T && !T.isType("/turf/open/space") && H.features.moth_wings !== "Burnt Off") {
      const current = T.isTurf() ? airOf(T) : null;
      // as long as there's reasonable pressure and no gravity, flight is possible
      if (current && current.pressure() >= ONE_ATMOSPHERE * 0.85) return true;
    }
    return r;
  }
}
registerSpecies("/datum/species/moth", MothSpecies);
