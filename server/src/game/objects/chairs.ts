// Chairs, stools and pews (structures/beds_chairs/chair.dm and pew.dm), and the chair you can pick up, swing, block
// with and set down again.
import { settings } from "../../config";
import type { Movable } from "../../engine/movable";
import { turnDir, NORTH, type Overlay } from "@vmstation/shared";
import { escapeHtml, ON_BORDER_1, type Atom } from "../../engine/atom";
import { Item, SuicideDamage, type AttackType } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSfastprocess } from "../../controllers/subsystems";
import { newStack } from "../items/items";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { hasGravity } from "../power/gravity";
import { pThem, pTheyre, prob } from "../util";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { Structure } from "./structures";
import type { ElectricChair } from "../items/office";
import { addSimpleRotation } from "../components/simple_rotation";

const OBJ_LAYER = 3, ABOVE_MOB_LAYER = 4.1;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** A path var: either the string or the {$type} the type data holds */
const pathVar = (type: string, name: string) => pathOf(initial(type, name));

/** can_user_rotate(): the living who could use it, a monkey without needing the dexterity, and ghosts if the settings let them */
export function canRotateChair(chair: Movable, user: Mob): boolean {
  if (user instanceof Living) return user.canUseTopic(chair, true, user.isType("/mob/living/carbon/monkey"));
  return user.isType("/mob/dead/observer") && settings.game.ghostInteraction;
}

export class Chair extends Structure {
  override type = "/obj/structure/chair";
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>It's held together by a couple of <b>bolts</b>.</span>");
    if (!this.hasBuckledMobs()) l.push("<span class='notice'>Drag your sprite to sit in it.</span>");
    return l;
  }
  override initialize() {
    super.initialize();
    // It turns whether or not it's bolted down
    addSimpleRotation(this, { canBeRotated: () => true, canUserRotate: (user) => canRotateChair(this, user) });
  }
  override get dir() {
    return super.dir;
  }
  /** setDir(): whoever sits in it turns with it */
  override set dir(v: number) {
    super.dir = v;
    this.handleLayer();
    for (const m of this.buckledMobs ?? []) m.dir = v;
  }
  /** handle_layer(): the back of the chair is in front of whoever faces away from us */
  handleLayer() {
    this.layer = this.buckledMobs?.length && this.dir === NORTH ? ABOVE_MOB_LAYER : OBJ_LAYER;
  }
  override postBuckleMob(M: Mob) {
    super.postBuckleMob(M);
    this.handleLayer();
    this.updateIcon();
  }
  override postUnbuckleMob(M: Mob) {
    super.postUnbuckleMob(M);
    this.handleLayer();
    this.updateIcon();
  }

  override deconstruct() {
    const stack = pathVar(this.type, "buildstacktype");
    if (stack && !(this.flags1 & NODECONSTRUCT_1)) newStack(stack, this.loc, Number(initial(this.type, "buildstackamount") ?? 1));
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
    if (item.isType("/obj/item/assembly/shock_kit")) {
      if (!user.unequip(item)) return true;
      const E = world.spawn<ElectricChair>("/obj/structure/chair/e_chair", this.loc);
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      E.dir = this.dir;
      E.part = item as NonNullable<ElectricChair["part"]>;
      item.forceMove(E);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override attackTk(user: Mob) {
    if (!this.anchored || this.hasBuckledMobs() || !user.loc?.isTurf()) return super.attackTk(user);
    this.dir = turnDir(this.dir, 90);
  }
  /** MouseDrop(): dragged onto yourself, you grab it */
  mouseDragTo(over: Atom, user: Mob): boolean {
    if (over !== user || !user.adjacent(this)) return false;
    const item = pathVar(this.type, "itemChair");
    if (!item || !user.canHoldItems() || this.hasBuckledMobs() || this.flags1 & NODECONSTRUCT_1) return false;
    if (!(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return true;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} grabs ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You grab ${escapeHtml(this.name)}.</span>`);
    user.putInHands(world.spawn<Item>(item, this.loc));
    this.qdel();
    return true;
  }
}

/** What a chair draws over whoever sits in it */
export class ArmrestChair extends Chair {
  armrestState = "";
  override buildOverlays(): Overlay[] {
    return this.hasBuckledMobs() ? [{ icon: this.icon, state: this.armrestState, color: this.color ?? undefined, over: ABOVE_MOB_LAYER }] : [];
  }
}
export class ComfyChair extends ArmrestChair {
  override type = "/obj/structure/chair/comfy";
  override armrestState = "comfychair_armrest";
}
export class ShuttleSeat extends ArmrestChair {
  override type = "/obj/structure/chair/comfy/shuttle";
  override armrestState = "shuttle_chair_armrest";
}
export class LeftPew extends ArmrestChair {
  override type = "/obj/structure/chair/pew/left";
  override armrestState = "pewend_left_armrest";
}
export class RightPew extends ArmrestChair {
  override type = "/obj/structure/chair/pew/right";
  override armrestState = "pewend_right_armrest";
}

/** Office chairs roll, given gravity */
export class OfficeChair extends Chair {
  override type = "/obj/structure/chair/office";
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (hasGravity(this.getTurf())) this.playSound("sound/effects/roll.ogg", 100, true);
  }
}
export class BronzeChair extends Chair {
  override type = "/obj/structure/chair/bronze";
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (hasGravity(this.getTurf())) this.playSound("sound/machines/clockcult/integration_cog_install.ogg", 50, true);
  }
}

/** The brass chair: alt-click it and it spins (for eight turns, whatever it says) */
export class BrassChair extends Chair {
  override type = "/obj/structure/chair/brass";
  private turns = 0;
  override altClick(user: Mob): boolean {
    this.turns = 0;
    if (!(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return false;
    if (!SSfastprocess.processing.has(this)) {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} spins ${escapeHtml(this.name)} around, and Ratvarian technology keeps it spinning FOREVER.</span>`, "<span class='notice'>Automated spinny chairs. The pinnacle of Ratvarian technology.</span>");
      SSfastprocess.processing.add(this);
    } else {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} stops ${escapeHtml(this.name)}'s uncontrollable spinning.</span>`, `<span class='notice'>You grab ${escapeHtml(this.name)} and stop its wild spinning.</span>`);
      SSfastprocess.processing.delete(this);
    }
    return true;
  }
  process() {
    this.dir = turnDir(this.dir, 90);
    this.playSound("sound/effects/servostep.ogg", 50, false);
    if (++this.turns >= 8) SSfastprocess.processing.delete(this);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
}

// ---- the chair in your hands ----
export class ChairItem extends Item {
  override type = "/obj/item/chair";
  /** Likelihood of smashing the chair */
  breakChance = 5;
  private originType(): string {
    return pathVar(this.type, "originType") ?? "/obj/structure/chair";
  }
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} begins hitting ${pThem(user)}self with ${escapeHtml(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.playSound(this.hitsound ?? "sound/items/trayhit1.ogg", 50, true);
    return SuicideDamage.Brute;
  }
  override attackSelf(user: Mob) {
    this.plant(user);
  }
  plant(user: Mob) {
    const T = user.getTurf();
    for (const A of T?.contents ?? []) {
      if (A instanceof Chair) return user.toChat("<span class='danger'>There is already a chair here.</span>");
      if (A.isType("/obj") && A.density && !(A.flags1 & ON_BORDER_1)) return user.toChat("<span class='danger'>There is already something here.</span>");
    }
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} rights ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You right ${escapeHtml(this.name)}.</span>`);
    world.spawn(this.originType(), T).dir = this.dir;
    this.qdel();
  }
  /** smash(): part of it is rendered completely unusable */
  private smash() {
    const origin = this.originType(), stack = pathVar(origin, "buildstacktype");
    if (!stack) return;
    const left = Number(initial(origin, "buildstackamount") ?? 1) - 1;
    const T = this.getTurf();
    if (left) for (let i = 0; i < left; i++) newStack(stack, T, 1);
    else if ((this.materials as Record<string, number> | null)?.["/datum/material/iron"]) newStack("/obj/item/stack/rods", T, 2);
    this.qdel();
  }
  override hitReaction(owner: Mob, _hitby: Atom, attackText: string, _finalBlockChance: number, _damage: number, attackType: AttackType): boolean {
    if (attackType !== "unarmed" || !prob(this.hitReactionChance)) return false;
    owner.visibleMessage(`<span class='danger'>${escapeHtml(owner.name)} fends off ${attackText} with ${escapeHtml(this.name)}!</span>`);
    return true;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || !prob(this.breakChance)) return;
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} smashes ${escapeHtml(this.name)} to pieces against ${escapeHtml(target.name)}</span>`);
    if (target instanceof Carbon && target.health < target.maxHealth * 0.5) target.paralyze(2000);
    this.smash();
  }
}

registerType("/obj/structure/chair", Chair);
registerType("/obj/structure/chair/comfy", ComfyChair);
registerType("/obj/structure/chair/comfy/shuttle", ShuttleSeat);
registerType("/obj/structure/chair/pew/left", LeftPew);
registerType("/obj/structure/chair/pew/right", RightPew);
registerType("/obj/structure/chair/office", OfficeChair);
registerType("/obj/structure/chair/bronze", BronzeChair);
registerType("/obj/structure/chair/brass", BrassChair);
registerType("/obj/item/chair", ChairItem);
