// The recycler, from game/machinery/recycler.dm: a crusher that eats whatever crosses it into minerals (logs into
// planks), stopping for anyone with a brain unless emagged, grinding the rest with their equipment, and butchering
// the dead it has crushed.
import { dirTo } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { EMAGGED, NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial, pathOf } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { componentParts } from "./construction";
import { MaterialContainer } from "../components/material_container";
import { addButchering, getButchering } from "../components/butchering";
import { allCentcomAccess, allStationAccess } from "../access";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { speciesHooks } from "../mobs/species";
import { Stack } from "../items/items";

const SAFETY_COOLDOWN = 100;
const ratingOf = (I: Item) => Number((I as Item & { rating?: number }).rating ?? initial(I.type, "rating")) || 1;
const RECYCLABLE = ["/datum/material/iron", "/datum/material/glass", "/datum/material/silver", "/datum/material/plasma", "/datum/material/gold", "/datum/material/diamond", "/datum/material/plastic", "/datum/material/uranium", "/datum/material/bananium", "/datum/material/titanium", "/datum/material/bluespace"];

export class Recycler extends Machinery {
  override type = "/obj/machinery/recycler";
  /** Temporarily stops machine if it detects a mob */
  safetyMode = false;
  iconName = "grinder-o";
  blood = false;
  eatDir = 8;
  amountProduced = 50;
  crushDamage = 1000;
  eatVictimItems = true;
  itemRecycleSound = "sound/items/welder.ogg";
  matContainer!: MaterialContainer;
  /** Making planks, sheets or meat: BYOND's new() doesn't call Crossed(), but world.spawn() crosses what's on the turf */
  protected creating = false;

  override initialize() {
    addButchering(this, 1, this.amountProduced, this.amountProduced / 5);
    this.matContainer = new MaterialContainer(this, RECYCLABLE, Infinity, false, null, null, null, true);
    super.initialize();
    this.updateIcon();
    this.reqOneAccess = [...allStationAccess(), ...allCentcomAccess()];
  }

  refreshParts() {
    let amtMade = 0;
    let matMod = 0;
    for (const B of componentParts(this)) if (B.isType("/obj/item/stock_parts/matter_bin")) matMod = 2 * ratingOf(B);
    matMod *= 50000;
    // % of materials salvaged
    for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/manipulator")) amtMade = 12.5 * ratingOf(M);
    if (this.matContainer) this.matContainer.maxAmount = matMod;
    this.amountProduced = Math.min(50, amtMade) + 50;
    const butchering = getButchering(this);
    if (butchering) {
      butchering.effectiveness = this.amountProduced;
      butchering.bonusModifier = this.amountProduced / 5;
    }
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Reclaiming <b>${this.amountProduced}%</b> of materials salvaged.</span>`);
    l.push(`The power light is ${this.stat & NOPOWER ? "off" : "on"}.\n\tThe safety-mode light is ${this.safetyMode ? "on" : "off"}.\n\tThe safety-sensors status light is ${this.objFlags & EMAGGED ? "off" : "on"}.`);
    return l;
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.defaultDeconstructionScrewdriver(user, "grinder-oOpen", "grinder-o0", I)) return true;
    if (this.defaultPryOpen(user, I)) return true;
    if (I.isTool("wrench")) return this.defaultUnfastenWrench(user, I).then(() => true);
    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    return super.attackBy(I, user, params);
  }

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    if (this.safetyMode) {
      this.safetyMode = false;
      this.updateIcon();
    }
    this.playSound("sparks", 75, true, -1);
    user?.toChat(`<span class='notice'>You use the cryptographic sequencer on ${e(this.name)}.</span>`);
    return true;
  }

  override updateIconState() {
    let isPowered = !(this.stat & (BROKEN | NOPOWER));
    if (this.safetyMode) isPowered = false;
    // add the blood tag at the end
    this.iconState = `${this.iconName}${isPowered ? 1 : 0}${this.blood ? "bld" : ""}`;
  }

  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    const r = super.canPass(mover, target, from);
    if (!this.anchored) return r;
    const T = this.getTurf();
    const M = mover.getTurf();
    if (T && M && dirTo(T.x, T.y, M.x, M.y) === this.eatDir) return true;
    return r;
  }

  override crossed(AM: Movable, oldLoc: import("../../engine/atom").Atom | null) {
    if (this.creating) return super.crossed(AM, oldLoc);
    this.eat(AM);
    super.crossed(AM, oldLoc);
    // /datum/component/butchering/recycler's COMSIG_MOVABLE_CROSSED
    if (!(AM instanceof Living)) return;
    // I'm so sorry
    if (this.safetyMode || this.stat & (BROKEN | NOPOWER)) return;
    if (AM.stat === Stat.Dead && (AM.butcherResults || AM.guaranteedButcherResults)) {
      this.creating = true;
      getButchering(this)?.butcher(this, AM);
      this.creating = false;
    }
  }

  eat(AM0: Movable, sound = true) {
    if (this.stat & (BROKEN | NOPOWER)) return;
    if (this.safetyMode) return;
    const toEat = AM0 instanceof Item ? AM0.getAllContents() : [AM0];
    let itemsRecycled = 0;
    for (const AM of toEat) {
      const asHead = AM as Movable & { brain?: unknown };
      if (AM.isType("/obj/item/organ/brain") || (AM.isType("/obj/item/bodypart/head") && asHead.brain) || (AM.isType("/obj/item/mmi") && asHead.brain) || AM.isType("/mob/living/brain")) {
        this.emergencyStop(AM as Movable);
      } else if (AM instanceof Living) {
        if (this.objFlags & EMAGGED || !(AM instanceof Human)) this.crushLiving(AM);
        else this.emergencyStop(AM);
      } else if (AM instanceof Item) {
        this.recycleItem(AM);
        itemsRecycled++;
      } else this.playSound("sound/machines/buzz-sigh.ogg", 50, false);
    }
    if (itemsRecycled && sound) this.playSound(this.itemRecycleSound, 50, true);
  }

  recycleItem(I: Item) {
    I.forceMove(this.loc);
    if (I.isType("/obj/item/grown/log")) {
      const L = I as Item & { seed?: { potency: number } | null };
      const plankType = pathOf(initial(L.type, "plankType")) ?? "/obj/item/stack/sheet/mineral/wood";
      let seedModifier = 0;
      if (L.seed) seedModifier = Math.floor(L.seed.potency / 25);
      this.creating = true;
      world.spawn<Stack>(plankType, this.loc, { amount: 1 + seedModifier });
      this.creating = false;
      L.qdel();
      return;
    }
    const materialAmount = this.matContainer.getItemMaterialAmount(I);
    if (!materialAmount) {
      I.qdel();
      return;
    }
    this.matContainer.insertItem(I, this.amountProduced / 100);
    I.qdel();
    this.creating = true;
    this.matContainer.retrieveAll();
    this.creating = false;
  }

  emergencyStop(L: Movable) {
    this.playSound("sound/machines/buzz-sigh.ogg", 50, false);
    this.safetyMode = true;
    this.updateIcon();
    L.forceMove(this.loc);
    this.addTimer(() => this.reboot(), SAFETY_COOLDOWN);
  }

  reboot() {
    this.playSound("sound/machines/ping.ogg", 50, false);
    this.safetyMode = false;
    this.updateIcon();
  }

  crushLiving(L: Living) {
    L.forceMove(this.loc);
    if (L.isType("/mob/living/silicon")) this.playSound("sound/items/welder.ogg", 50, true);
    else this.playSound("sound/effects/splat.ogg", 50, true);
    // By default, the emagged recycler will gib all non-carbons. (human simple animal mobs don't count)
    if (L instanceof Carbon) {
      // forced = "recycler grinding"
      if (L.stat === 0) L.say("ARRRRRRRRRRRGH!!!");
      speciesHooks.addMobBlood(this, L);
    }
    if (!this.blood && !L.isType("/mob/living/silicon")) {
      this.blood = true;
      this.updateIcon();
    }
    // Remove and recycle the equipped items
    if (this.eatVictimItems) {
      const equipped = (L as Living & { getEquippedItems?(p: boolean): Item[] }).getEquippedItems?.(true) ?? [];
      for (const I of equipped) if (L.dropItemToGround(I)) this.eat(I, false);
    }
    // Instantly lie down, also go unconscious from the pain, before you die
    L.unconscious(100);
    L.adjustBruteLoss(this.crushDamage);
  }
}

/** The dangerous old crusher: emagged from the start, and it can't be taken apart */
export class DeathtrapRecycler extends Recycler {
  override type = "/obj/machinery/recycler/deathtrap";
  override crushDamage = 120;
  override initialize() {
    super.initialize();
    this.objFlags |= EMAGGED;
    this.flags1 |= NODECONSTRUCT_1;
  }
}

registerType("/obj/machinery/recycler", Recycler);
registerType("/obj/machinery/recycler/deathtrap", DeathtrapRecycler);

/** /obj/machinery/recycler/lumbermill (Cabin.dm): logs only, and each log makes its planks twice over */
export class Lumbermill extends Recycler {
  override type = "/obj/machinery/recycler/lumbermill";
  override itemRecycleSound = "sound/weapons/chainsawhit.ogg";

  override initialize() {
    super.initialize();
    this.objFlags |= EMAGGED;
  }

  override recycleItem(I: Item) {
    if (!I.isType("/obj/item/grown/log")) return;
    const L = I as Item & { seed?: { potency: number } | null };
    // L.seed.potency runtimes on a log with no seed
    if (!L.seed) return;
    const potency = L.seed.potency;
    super.recycleItem(L);
    const plankType = pathOf(initial(L.type, "plankType")) ?? "/obj/item/stack/sheet/mineral/wood";
    this.creating = true;
    world.spawn<Stack>(plankType, this.loc, { amount: 1 + Math.floor(potency / 25) });
    this.creating = false;
  }
}
registerType("/obj/machinery/recycler/lumbermill", Lumbermill);
