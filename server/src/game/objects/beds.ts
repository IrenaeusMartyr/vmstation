// Beds, roller beds and the dog bed (structures/beds_chairs/bed.dm), the roller bed folded up, and the dock a medical
// cyborg carries one in.
import { escapeHtml, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { newStack } from "../items/items";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { hasGravity } from "../power/gravity";
import { Structure } from "./structures";

const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

export class Bed extends Structure {
  override type = "/obj/structure/bed";
  bolts = true;
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.bolts) l.push("<span class='notice'>It's held together by a couple of <b>bolts</b>.</span>");
    return l;
  }
  override deconstruct() {
    const stack = pathOf(initial(this.type, "buildstacktype"));
    if (stack && !(this.flags1 & NODECONSTRUCT_1)) newStack(stack, this.loc, Number(initial(this.type, "buildstackamount") ?? 2));
    this.qdel();
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.isTool("wrench") && !(this.flags1 & NODECONSTRUCT_1)) {
      item.playToolSound(this);
      this.deconstruct();
      return true;
    }
    return super.attackBy(item, user, params);
  }
}

/** It stands up under whoever lies on it, and folds up when it is empty */
export class RollerBed extends Bed {
  override type = "/obj/structure/bed/roller";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(item instanceof RollerDock)) return super.attackBy(item, user, params);
    if (item.loaded) return user.toChat("<span class='warning'>You already have a roller bed docked!</span>"), true;
    if (this.buckledMobs.length > 1) {
      this.unbuckleAllMobs();
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} unbuckles all creatures from ${escapeHtml(this.name)}.</span>`);
    } else if (this.buckledMobs.length) this.userUnbuckleMob(this.buckledMobs[0] as Mob, user);
    else {
      item.loaded = this;
      this.forceMove(item);
      user.visibleMessage(`${escapeHtml(user.name)} collects ${escapeHtml(this.name)}.`, `<span class='notice'>You collect ${escapeHtml(this.name)}.</span>`);
    }
    return true;
  }
  /** MouseDrop(): dragged onto yourself, it folds up into your hands */
  mouseDragTo(over: Atom, user: Mob): boolean {
    if (over !== user || !user.adjacent(this)) return false;
    if (!(user instanceof Human) || !user.canUseTopic(this, true) || this.hasBuckledMobs()) return false;
    user.visibleMessage(`${escapeHtml(user.name)} collapses ${escapeHtml(this.name)}.`, `<span class='notice'>You collapse ${escapeHtml(this.name)}.</span>`);
    user.putInHands(world.spawn<Item>(pathOf(initial(this.type, "foldabletype")) ?? "/obj/item/roller", this.getTurf()));
    this.qdel();
    return true;
  }
  override postBuckleMob(M: Mob) {
    this.density = true;
    this.iconState = "up";
    M.pixelY = Number(initial(M.type, "pixelY") ?? 0);
  }
  override postUnbuckleMob(M: Mob) {
    this.density = false;
    this.iconState = "down";
    if (!(M instanceof Living)) return;
    M.pixelX = M.getStandardPixelXOffset(M.lying);
    M.pixelY = M.getStandardPixelYOffset(M.lying);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (hasGravity(this.getTurf())) this.playSound("sound/effects/roll.ogg", 100, true);
  }
}

/** /obj/item/roller: collapsed, to carry around */
export class RollerItem extends Item {
  override type = "/obj/item/roller";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(item instanceof RollerDock)) return super.attackBy(item, user, params);
    if (item.loaded) return user.toChat(`<span class='warning'>${escapeHtml(item.name)} already has a roller bed loaded!</span>`), true;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} loads ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You load ${escapeHtml(this.name)} into ${escapeHtml(item.name)}.</span>`);
    item.loaded = world.spawn<RollerBed>("/obj/structure/bed/roller", item);
    this.qdel();
    return true;
  }
  override attackSelf(user: Mob) {
    this.deployRoller(user, user.loc);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (proximity && target.isType("/turf/open")) this.deployRoller(user, target);
  }
  deployRoller(user: Mob, location: Atom | null) {
    world.events.emit("touched", world.spawn("/obj/structure/bed/roller", location), user, null);
    this.qdel();
  }
}

/** /obj/item/roller/robo: holds one bed, to be collected or replaced after use */
export class RollerDock extends RollerItem {
  override type = "/obj/item/roller/robo";
  loaded: RollerBed | null = null;
  override initialize() {
    super.initialize();
    this.loaded = world.spawn<RollerBed>("/obj/structure/bed/roller", this);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`The dock is ${this.loaded ? "loaded" : "empty"}.`);
    return l;
  }
  override deployRoller(user: Mob, location: Atom | null) {
    if (!this.loaded) return user.toChat("<span class='warning'>The dock is empty!</span>");
    this.loaded.forceMove(location);
    user.visibleMessage(`${escapeHtml(user.name)} deploys ${escapeHtml(this.loaded.name)}.`, `<span class='notice'>You deploy ${escapeHtml(this.loaded.name)}.</span>`);
    this.loaded = null;
  }
}

/** The dog bed: named for its owner, the first dog in its area or whoever is buckled to it */
export class DogBed extends Bed {
  override type = "/obj/structure/bed/dogbed";
  owner: Living | null = null;
  /** update_owner() */
  updateOwner(M: Living) {
    this.owner = M;
    this.name = `${M.name}'s bed`;
    this.desc = `${M.name}'s bed! Looks comfy.`;
  }
  override buckleMob(M: Mob, force = false, checkLoc = true, user: Mob | null = null): boolean {
    const buckled = super.buckleMob(M, force, checkLoc, user);
    if (M instanceof Living) this.updateOwner(M);
    return buckled;
  }
}

registerType("/obj/structure/bed", Bed);
registerType("/obj/structure/bed/roller", RollerBed);
registerType("/obj/structure/bed/dogbed", DogBed);
registerType("/obj/item/roller", RollerItem);
registerType("/obj/item/roller/robo", RollerDock);
