// Regenerative extracts (crossbreeding/regenerative.dm): work like a legion regenerative core, with a unique
// additional effect each.
import { escapeHtml as e, ColourPriority, type Atom } from "../../../engine/atom";
import { Stat, type Mob } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import { FIRE_PROOF } from "../../../engine/obj";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { FIRE_IMMUNITY_MAX_TEMP_PROTECT } from "../../atmos/gas";
import { TurfWet } from "../../turfs/wet_floor";
import { OpenTurf } from "../../turfs/turfs";
import { Clothing } from "../../items/items";
import { Living } from "../../mobs/living";
import { Carbon, Human, NUTRITION_LEVEL_FULL, type SlotName } from "../../mobs/human";
import { Slime } from "../../mobs/slime";
import { isJelly } from "../../mobs/jellypeople";
import { getDNA, updateappearance } from "../../genetics/dna";
import { doSparks } from "../../effects/effects";
import { addDejavu } from "../../components/dejavu";
import { applyStatus } from "../../status_effects";
import { pick, pThem, pTheir, rand } from "../../util";
import { SlimeCross } from "./corecross";

/** /obj/item/slimecross/regenerative */
export class RegenerativeExtract extends SlimeCross {
  override type = "/obj/item/slimecross/regenerative";

  /** core_effect(): false where the original runtimes, which ends the squeeze before the extract is used up */
  protected coreEffect(_target: Living, _user: Mob): boolean | void {}
  protected coreEffectBefore(_target: Living, _user: Mob) {}

  override afterAttack(target: Atom, user: Mob, prox: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, prox, params);
    if (!prox || !(target instanceof Living)) return;
    const H = target;
    if (H.stat === Stat.Dead) {
      user.toChat(`<span class='warning'>${e(this.name)} will not work on the dead!</span>`);
      return;
    }
    if (H !== user)
      user.visibleMessage(
        `<span class='notice'>${e(user.name)} crushes the ${e(this.name)} over ${e(H.name)}, the milky goo quickly regenerating all of ${pTheir(H)} injuries!</span>`,
        `<span class='notice'>You squeeze the ${e(this.name)}, and it bursts over ${e(H.name)}, the milky goo regenerating ${pTheir(H)} injuries.</span>`,
      );
    else
      user.visibleMessage(
        `<span class='notice'>${e(user.name)} crushes the ${e(this.name)} over ${pThem(user)}self, the milky goo quickly regenerating all of ${pTheir(user)} injuries!</span>`,
        `<span class='notice'>You squeeze the ${e(this.name)}, and it bursts in your hand, splashing you with milky goo which quickly regenerates your injuries!</span>`,
      );
    this.coreEffectBefore(H, user);
    H.revive(true);
    if (this.coreEffect(H, user) === false) return;
    target.playSound("sound/effects/splat.ogg", 40, true);
    this.qdel();
  }
}

class RegenerativeOrange extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/orange";
  protected override coreEffectBefore(target: Living) {
    target.visibleMessage(`<span class='warning'>The ${e(this.name)} boils over!</span>`);
    for (const T of [...world.turfsInRange(target, 1)]) if (!T.contents.some((c) => c.isType("/obj/effect/hotspot"))) world.spawn("/obj/effect/hotspot", T);
  }
}

class RegenerativePurple extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/purple";
  protected override coreEffect(target: Living) {
    if (!(target instanceof Carbon)) return false;
    target.reagents.add("/datum/reagent/medicine/regen_jelly", 10);
  }
}

class RegenerativeBlue extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/blue";
  protected override coreEffect(target: Living) {
    if (target.loc?.isTurf()) {
      const T = target.getTurf();
      // Only open floors get wet: anywhere else the original runtimes
      if (!(T instanceof OpenTurf)) return false;
      T.makeSlippery(TurfWet.Water, 1000, 500);
      target.visibleMessage("<span class='warning'>The milky goo in the extract gets all over the floor!</span>");
    }
  }
}

class RegenerativeMetal extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/metal";
  protected override coreEffect(target: Living) {
    target.visibleMessage(`<span class='warning'>The milky goo hardens and reshapes itself, encasing ${e(target.name)}!</span>`);
    const C = world.spawn("/obj/structure/closet", target.loc);
    C.name = "slimy closet";
    C.desc = "Looking closer, it seems to be made of a sort of solid, opaque, metal-like goo.";
    target.forceMove(C);
  }
}

class RegenerativeYellow extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/yellow";
  protected override coreEffect(target: Living) {
    const batteries: (Item & { charge: number; maxcharge: number })[] = [];
    for (const C of target.getAllContents()) {
      if (!C.isType("/obj/item/stock_parts/cell")) continue;
      const cell = C as Item & { charge: number; maxcharge: number };
      if (cell.charge < cell.maxcharge) batteries.push(cell);
    }
    if (batteries.length) {
      const ToCharge = pick(batteries);
      ToCharge.charge = ToCharge.maxcharge;
      target.toChat("<span class='notice'>You feel a strange electrical pulse, and one of your electrical items was recharged.</span>");
    }
  }
}

class RegenerativeDarkpurple extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/darkpurple";
  protected override coreEffect(target: Living) {
    let equipped = 0;
    const outfit: [string, SlotName][] = [
      ["/obj/item/clothing/shoes/sneakers/purple", "shoes"],
      ["/obj/item/clothing/under/color/lightpurple", "w_uniform"],
      ["/obj/item/clothing/gloves/color/purple", "gloves"],
      ["/obj/item/clothing/head/soft/purple", "head"],
    ];
    // equip_to_slot_or_del()
    for (const [path, slot] of outfit) {
      const I = world.spawn<Item>(path, null);
      if (target instanceof Human && target.equipToSlot(I, slot)) equipped++;
      else I.qdel();
    }
    if (equipped > 0) target.visibleMessage("<span class='notice'>The milky goo congeals into clothing!</span>");
  }
}

class RegenerativeDarkblue extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/darkblue";
  protected override coreEffect(target: Living) {
    if (!(target instanceof Human)) return;
    const H = target;
    let fireproofed = false;
    for (const slot of ["wear_suit", "head"] as const) {
      const C = H.slots[slot];
      if (!C) continue;
      fireproofed = true;
      if (C instanceof Clothing) this.fireproof(C);
    }
    if (fireproofed) target.visibleMessage(`<span class='notice'>Some of ${e(target.name)}'s clothing gets coated in the goo, and turns blue!</span>`);
  }

  private fireproof(C: Clothing) {
    C.name = `fireproofed ${C.name}`;
    C.removeAtomColour(ColourPriority.Washable);
    C.addAtomColour("#000080", ColourPriority.Fixed);
    C.maxHeatProtectionTemperature = FIRE_IMMUNITY_MAX_TEMP_PROTECT;
    C.heatProtection = C.bodyPartsCovered;
    C.resistanceFlags |= FIRE_PROOF;
  }
}

class RegenerativeSilver extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/silver";
  protected override coreEffect(target: Living) {
    if (target instanceof Human) target.setNutrition(NUTRITION_LEVEL_FULL - 1);
    else if (target instanceof Slime) target.nutrition = Math.max(0, NUTRITION_LEVEL_FULL - 1);
    target.toChat("<span class='notice'>You feel satiated.</span>");
  }
}

class RegenerativeBluespace extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/bluespace";
  /** Where this core was created */
  private T: Turf | null = null;

  override initialize() {
    super.initialize();
    this.T = this.getTurf();
  }

  protected override coreEffect(target: Living) {
    target.visibleMessage(`<span class='warning'>${e(this.name)} disappears in a shower of sparks!</span>`, "<span class='danger'>The milky goo teleports you somewhere it remembers!</span>");
    doSparks(5, false, target);
    target.forceMove(this.T);
    doSparks(5, false, target);
  }
}

class RegenerativeSepia extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/sepia";
  protected override coreEffectBefore(target: Living) {
    target.toChat("<span class=notice>You try to forget how you feel.</span>");
    addDejavu(target);
  }
}

class RegenerativeCerulean extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/cerulean";
  protected override coreEffect(_target: Living, user: Mob) {
    this.forceMove(user.loc);
    const X = world.spawn<SlimeCross>("/obj/item/slimecross/regenerative", user.loc);
    X.name = this.name;
    X.desc = this.desc;
    user.putInActiveHand(X);
    user.toChat("<span class='notice'>Some of the milky goo congeals in your hand!</span>");
  }
}

class RegenerativePyrite extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/pyrite";
  protected override coreEffect(target: Living) {
    target.visibleMessage(`<span class='warning'>The milky goo coating ${e(target.name)} leaves ${pThem(target)} a different color!</span>`);
    const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");
    target.addAtomColour(`#${hex(rand(0, 255))}${hex(rand(0, 255))}${hex(rand(0, 255))}`, ColourPriority.Washable);
  }
}

class RegenerativeRed extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/red";
  protected override coreEffect(target: Living) {
    target.toChat("<span class='notice'>You feel... <i>faster.</i></span>");
    if (!(target instanceof Carbon)) return false;
    target.reagents.add("/datum/reagent/medicine/ephedrine", 3);
  }
}

class RegenerativeGreen extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/green";
  protected override coreEffect(target: Living) {
    if (target instanceof Slime) {
      target.visibleMessage(`<span class='warning'>The ${e(target.name)} suddenly changes color!</span>`);
      target.randomColour();
    }
    if (isJelly(target)) target.reagents.add("/datum/reagent/slime_toxin", 5);
  }
}

class RegenerativePink extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/pink";
  protected override coreEffect(target: Living) {
    target.toChat("<span class='notice'>You feel more calm.</span>");
    if (!(target instanceof Carbon)) return false;
    target.reagents.add("/datum/reagent/drug/krokodil", 4);
  }
}

class RegenerativeGold extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/gold";
  protected override coreEffect(target: Living) {
    const newcoin = pick(["/obj/item/coin/silver", "/obj/item/coin/iron", "/obj/item/coin/gold", "/obj/item/coin/diamond", "/obj/item/coin/plasma", "/obj/item/coin/uranium"]);
    const C = world.spawn<Item>(newcoin, target.loc);
    C.playSound("sound/items/coinflip.ogg", 50, true);
    // put_in_hand() with no hand given: a carbon or anyone lying down turns it away, and anyone else runtimes on it,
    // so the coin always stays on the floor
    if (!(target instanceof Carbon) && !target.lying) return false;
  }
}

class RegenerativeOil extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/oil";
  protected override coreEffect(_target: Living, user: Mob) {
    this.playSound("sound/weapons/flash.ogg", 100, true);
    for (const L of world.view(user, 7)) if (L instanceof Living) L.flashAct();
  }
}

class RegenerativeBlack extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/black";
  protected override coreEffectBefore(target: Living) {
    const dummy = world.spawn<Living>(target.type, target.loc);
    target.toChat("<span class='notice'>The milky goo flows from your skin, forming an imperfect copy of you.</span>");
    if (target instanceof Carbon && dummy instanceof Carbon) {
      getDNA(target).transferIdentity(dummy);
      updateappearance(dummy, true, true);
      dummy.realName = target.realName;
    }
    dummy.adjustBruteLoss(target.getBruteLoss());
    dummy.adjustFireLoss(target.getFireLoss());
    dummy.adjustToxLoss(target.toxLoss);
    dummy.adjustOxyLoss(200);
  }
}

class RegenerativeLightpink extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/lightpink";
  protected override coreEffect(target: Living, user: Mob) {
    if (!(user instanceof Living)) return;
    if (target === user) return;
    const U = user;
    U.revive(true);
    U.toChat("<span class='notice'>Some of the milky goo sprays onto you, as well!</span>");
  }
}

class RegenerativeAdamantine extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/adamantine";
  protected override coreEffect(target: Living) {
    applyStatus(target, "slimeskin");
  }
}

class RegenerativeRainbow extends RegenerativeExtract {
  override type = "/obj/item/slimecross/regenerative/rainbow";
  protected override coreEffect(target: Living) {
    applyStatus(target, "rainbow_protection");
  }
}

registerType("/obj/item/slimecross/regenerative", RegenerativeExtract);
registerType("/obj/item/slimecross/regenerative/orange", RegenerativeOrange);
registerType("/obj/item/slimecross/regenerative/purple", RegenerativePurple);
registerType("/obj/item/slimecross/regenerative/blue", RegenerativeBlue);
registerType("/obj/item/slimecross/regenerative/metal", RegenerativeMetal);
registerType("/obj/item/slimecross/regenerative/yellow", RegenerativeYellow);
registerType("/obj/item/slimecross/regenerative/darkpurple", RegenerativeDarkpurple);
registerType("/obj/item/slimecross/regenerative/darkblue", RegenerativeDarkblue);
registerType("/obj/item/slimecross/regenerative/silver", RegenerativeSilver);
registerType("/obj/item/slimecross/regenerative/bluespace", RegenerativeBluespace);
registerType("/obj/item/slimecross/regenerative/sepia", RegenerativeSepia);
registerType("/obj/item/slimecross/regenerative/cerulean", RegenerativeCerulean);
registerType("/obj/item/slimecross/regenerative/pyrite", RegenerativePyrite);
registerType("/obj/item/slimecross/regenerative/red", RegenerativeRed);
registerType("/obj/item/slimecross/regenerative/green", RegenerativeGreen);
registerType("/obj/item/slimecross/regenerative/pink", RegenerativePink);
registerType("/obj/item/slimecross/regenerative/gold", RegenerativeGold);
registerType("/obj/item/slimecross/regenerative/oil", RegenerativeOil);
registerType("/obj/item/slimecross/regenerative/black", RegenerativeBlack);
registerType("/obj/item/slimecross/regenerative/lightpink", RegenerativeLightpink);
registerType("/obj/item/slimecross/regenerative/adamantine", RegenerativeAdamantine);
registerType("/obj/item/slimecross/regenerative/rainbow", RegenerativeRainbow);
