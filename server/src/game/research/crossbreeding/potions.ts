// Slimecrossing potions (crossbreeding/_potions.dm). The extract maximizer is only vars: the enhancer's own use
// (xenobiology.ts) tells the two apart.
import { escapeHtml as e, ColourPriority, type Atom } from "../../../engine/atom";
import { Stat, factionRef, type Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { LAVA_PROOF } from "../../../engine/obj";
import { registerType } from "../../../engine/registry";
import { Trait } from "../../../engine/traits";
import { world } from "../../../engine/world";
import { Clothing, ClothingFlag, SPACE_SUIT_MIN_TEMP_PROTECT } from "../../items/items";
import { Living } from "../../mobs/living";
import { Human } from "../../mobs/human";
import { SimpleAnimal } from "../../mobs/simple";
import { Slime } from "../../mobs/slime";
import { gainTrauma, TRAUMA_RESILIENCE_SURGERY } from "../../medical/traumas";
import { applyStatus, hasStatus } from "../../status_effects";
import { pThey } from "../../util";
import { SlimeExtract, SlimePotion } from "../xenobiology";

/** MAGIC_TRAIT */
const MAGIC_TRAIT = "magic";

/** Extract cloner - Charged Grey */
class ExtractCloner extends SlimePotion {
  override type = "/obj/item/slimepotion/extract_cloner";

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    if (!proximity) return;
    if (target.isType("/obj/item/reagent_containers")) return super.afterAttack(target, user, proximity, params);
    if (target.isType("/obj/item/slimecross")) {
      user.toChat(`<span class='warning'>${e(target.name)} is too complex for the potion to clone!</span>`);
      return;
    }
    if (!(target instanceof SlimeExtract)) return;
    const S = target;
    if (S.recurring) {
      user.toChat(`<span class='warning'>${e(target.name)} is too complex for the potion to clone!</span>`);
      return;
    }
    const C = world.spawn<SlimeExtract>(S.type, target.getTurf());
    C.uses = S.uses;
    user.toChat(`<span class='notice'>You pour the potion onto ${e(target.name)}, and the fluid solidifies into a copy of it!</span>`);
    this.qdel();
  }
}

/** Peace potion - Charged Light Pink */
class PeacePotion extends SlimePotion {
  override type = "/obj/item/slimepotion/peacepotion";

  override async attack(M: Mob, user: Mob) {
    if (!(M instanceof Living) || M.stat === Stat.Dead) {
      user.toChat("<span class='warning'>The pacification potion only works on the living.</span>");
      return super.attack(M, user);
    }
    if (M.isType("/mob/living/simple_animal/hostile/megafauna")) {
      user.toChat("<span class='warning'>The pacification potion does not work on beings of pure evil!</span>");
      return super.attack(M, user);
    }
    if (M !== user) M.visibleMessage(`<span class='danger'>${e(user.name)} starts to feed ${e(M.name)} a pacification potion!</span>`, `<span class='userdanger'>${e(user.name)} starts to feed you a pacification!</span>`);
    else M.visibleMessage(`<span class='danger'>${e(user.name)} starts to drink the pacification potion!</span>`, "<span class='danger'>You start to drink the pacification potion!</span>");
    if (!(await user.doAfter(10000, M))) return;
    if (M !== user) user.toChat(`<span class='notice'>You feed ${e(M.name)} the pacification potion!</span>`);
    else user.toChat("<span class='warning'>You drink the pacification potion!</span>");
    if (M instanceof SimpleAnimal) M.traits.add(Trait.Pacifism, MAGIC_TRAIT);
    else if (M instanceof Human) gainTrauma(M, "/datum/brain_trauma/severe/pacifism", TRAUMA_RESILIENCE_SURGERY);
    this.qdel();
  }
}

/** Love potion - Charged Pink */
class LovePotion extends SlimePotion {
  override type = "/obj/item/slimepotion/lovepotion";

  override async attack(M: Mob, user: Mob) {
    if (!(M instanceof Living) || M.stat === Stat.Dead) {
      user.toChat("<span class='warning'>The love potion only works on living things, sicko!</span>");
      return super.attack(M, user);
    }
    if (M.isType("/mob/living/simple_animal/hostile/megafauna")) {
      user.toChat("<span class='warning'>The love potion does not work on beings of pure evil!</span>");
      return super.attack(M, user);
    }
    if (user === M) {
      user.toChat("<span class='warning'>You can't drink the love potion. What are you, a narcissist?</span>");
      return super.attack(M, user);
    }
    if (hasStatus(M, "in_love")) {
      user.toChat(`<span class='warning'>${e(M.name)} is already lovestruck!</span>`);
      return super.attack(M, user);
    }
    M.visibleMessage(`<span class='danger'>${e(user.name)} starts to feed ${e(M.name)} a love potion!</span>`, `<span class='userdanger'>${e(user.name)} starts to feed you a love potion!</span>`);
    if (!(await user.doAfter(5000, M))) return;
    user.toChat(`<span class='notice'>You feed ${e(M.name)} the love potion!</span>`);
    M.toChat(`<span class='notice'>You develop feelings for ${e(user.name)}, and anyone ${pThey(user)} like.</span>`);
    M.mind?.storeMemory(`You are in love with ${e(user.name)}.`);
    const ref = factionRef(user);
    if (!M.faction.includes(ref)) M.faction.push(ref);
    applyStatus(M, "in_love", user);
    this.qdel();
  }
}

/** Pressure potion - Charged Dark Blue */
class SpaceproofPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/spaceproof";
  private uses = 2;

  override afterAttack(C: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(C, user, proximity, params);
    if (!this.uses) {
      this.qdel();
      return;
    }
    if (!proximity) return;
    if (!(C instanceof Clothing)) {
      user.toChat("<span class='warning'>The potion can only be used on clothing!</span>");
      return;
    }
    if (C.minColdProtectionTemperature === SPACE_SUIT_MIN_TEMP_PROTECT && C.clothingFlags & ClothingFlag.StopsPressureDamage) {
      user.toChat(`<span class='warning'>The ${e(C.name)} is already pressure-resistant!</span>`);
      return super.afterAttack(C, user, proximity, params);
    }
    user.toChat(`<span class='notice'>You slather the blue gunk over the ${e(C.name)}, making it airtight.</span>`);
    C.name = `pressure-resistant ${C.name}`;
    C.removeAtomColour(ColourPriority.Washable);
    C.addAtomColour("#000080", ColourPriority.Fixed);
    C.minColdProtectionTemperature = SPACE_SUIT_MIN_TEMP_PROTECT;
    C.coldProtection = C.bodyPartsCovered;
    C.clothingFlags |= ClothingFlag.StopsPressureDamage;
    this.uses--;
    if (!this.uses) this.qdel();
  }
}

/** Lavaproofing potion - Charged Red: anything at all can be coated, beakers included */
class LavaproofPotion extends SlimePotion {
  override type = "/obj/item/slimepotion/lavaproof";
  private uses = 2;

  override afterAttack(C: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(C, user, proximity, params);
    if (!this.uses) {
      this.qdel();
      return super.afterAttack(C, user, proximity, params);
    }
    if (!proximity) return super.afterAttack(C, user, proximity, params);
    if (!(C instanceof Item)) {
      user.toChat("<span class='warning'>You can't coat this with lavaproofing fluid!</span>");
      return super.afterAttack(C, user, proximity, params);
    }
    user.toChat(`<span class='notice'>You slather the red gunk over the ${e(C.name)}, making it lavaproof.</span>`);
    C.name = `lavaproof ${C.name}`;
    C.removeAtomColour(ColourPriority.Washable);
    C.addAtomColour("#800000", ColourPriority.Fixed);
    C.resistanceFlags |= LAVA_PROOF;
    if (C instanceof Clothing) C.clothingFlags |= ClothingFlag.LavaProtect;
    this.uses--;
    if (!this.uses) this.qdel();
  }
}

/** Revival potion - Charged Grey: a slime too unstable to come back is told so, and brought back anyway */
class SlimeReviver extends SlimePotion {
  override type = "/obj/item/slimepotion/slime_reviver";

  override attack(M: Mob, user: Mob) {
    if (!(M instanceof Slime)) {
      user.toChat("<span class='warning'>The potion only works on slimes!</span>");
      return super.attack(M, user);
    }
    if (M.stat !== Stat.Dead) {
      user.toChat("<span class='warning'>The slime is still alive!</span>");
      return;
    }
    if (M.maxHealth <= 0) user.toChat("<span class='warning'>The slime is too unstable to return!</span>");
    M.revive(true);
    M.stat = Stat.Conscious;
    M.visibleMessage(`<span class='notice'>${e(M.name)} is filled with renewed vigor and blinks awake!</span>`);
    M.maxHealth -= 10; // Revival isn't healthy.
    M.health -= 10;
    M.regenerateIcons();
    this.qdel();
  }
}

/** Stabilizer potion - Charged Blue */
class ChargedStabilizer extends SlimePotion {
  override type = "/obj/item/slimepotion/slime/chargedstabilizer";

  override attack(M: Mob, user: Mob) {
    if (!(M instanceof Slime)) {
      user.toChat("<span class='warning'>The stabilizer only works on slimes!</span>");
      return super.attack(M, user);
    }
    if (M.stat) {
      user.toChat("<span class='warning'>The slime is dead!</span>");
      return;
    }
    if (M.mutationChance === 0) {
      user.toChat("<span class='warning'>The slime already has no chance of mutating!</span>");
      return;
    }
    user.toChat("<span class='notice'>You feed the slime the omnistabilizer. It will not mutate this cycle!</span>");
    M.mutationChance = 0;
    this.qdel();
  }
}

registerType("/obj/item/slimepotion/extract_cloner", ExtractCloner);
registerType("/obj/item/slimepotion/peacepotion", PeacePotion);
registerType("/obj/item/slimepotion/lovepotion", LovePotion);
registerType("/obj/item/slimepotion/spaceproof", SpaceproofPotion);
registerType("/obj/item/slimepotion/lavaproof", LavaproofPotion);
registerType("/obj/item/slimepotion/slime_reviver", SlimeReviver);
registerType("/obj/item/slimepotion/slime/chargedstabilizer", ChargedStabilizer);
