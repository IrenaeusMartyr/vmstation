// The stack storage component (concrete/stack.dm) on the sheet snatcher, and the mining satchel built on it (bags.dm).
// Apart from storage.ts, which items.ts (and so Stack) can't be imported into without a cycle
import { Item, WEIGHT_CLASS_NORMAL } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { pThem } from "../util";
import { Stack, newStack } from "./items";
import { Storage, type NumberedDisplay } from "./storage";

/** /datum/component/storage/concrete/stack: stacks only, merged together, up to a number of sheets */
export class StackStorage extends Storage {
  override type = "/obj/item/storage/bag/sheetsnatcher";
  override displayNumericalStacking = true;
  override maxWClass = WEIGHT_CLASS_NORMAL;
  override maxCombinedWClass = WEIGHT_CLASS_NORMAL * 14;
  maxCombinedStackAmount = 300;

  protected override applyComponentVars(c: Record<string, unknown>) {
    if (c.max_combined_stack_amount !== undefined) this.maxCombinedStackAmount = Number(c.max_combined_stack_amount);
  }

  /** total_stack_amount() */
  totalStackAmount(): number {
    let n = 0;
    for (const S of this.contents) if (S instanceof Stack) n += S.amount;
    return n;
  }

  /** remaining_space() */
  remainingSpace(): number {
    return Math.max(0, this.maxCombinedStackAmount - this.totalStackAmount());
  }

  /** _insert_physical_item(): as much as fits, merged into a stack of its kind or split off as a new one */
  protected override insertPhysicalItem(item: Item): boolean {
    if (!(item instanceof Stack)) return false;
    const canInsert = Math.min(item.amount, this.remainingSpace());
    if (!canInsert) return false;
    for (const S of this.contents) {
      if (item.destroyed) return false;
      if (!(S instanceof Stack) || S.mergeType !== item.mergeType) continue;
      S.add(canInsert);
      item.use(canInsert, true);
      return true;
    }
    const part = item.changeStack(null, canInsert);
    return !!part && super.insertPhysicalItem(part);
  }

  /** remove_from_storage(): what comes out over a full stack stays behind as a stack of its own */
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (!(thing instanceof Stack) || thing.destroyed || thing.amount <= thing.maxAmount) return;
    const overrun = thing.amount - thing.maxAmount;
    thing.amount = thing.maxAmount;
    thing.updateIcon();
    newStack(thing.type, this, overrun, false);
  }

  /** _process_numerical_display(): one box for each kind of stack, counting sheets */
  protected override numericalDisplay(): Map<string, NumberedDisplay> {
    const out = new Map<string, NumberedDisplay>();
    for (const I of this.contents) {
      if (!(I instanceof Stack) || I.destroyed) continue;
      const key = I.mergeType ?? I.type;
      const d = out.get(key);
      if (d) d.number += I.amount;
      else out.set(key, { sample: I, number: I.amount });
    }
    return out;
  }
}

/** /obj/item/storage/bag/ore: worn or held, it scoops up the ore its wearer walks over */
export class OreBag extends StackStorage {
  override type = "/obj/item/storage/bag/ore";
  /** spam_protection: told it's full only once a step */
  private spamProtection = false;
  /** listeningTo: whose steps it follows */
  private listeningTo: Mob | null = null;

  /** The satchels following someone's steps */
  private static readonly listening = new Set<OreBag>();

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.listeningTo = user;
    OreBag.listening.add(this);
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.listeningTo = null;
    OreBag.listening.delete(this);
  }

  override destroy() {
    OreBag.listening.delete(this);
    super.destroy();
  }

  /** Pickup_ores(): what's underfoot goes into the bag, or into the ore box being pulled */
  pickupOres(user: Mob) {
    const tile = user.loc;
    if (!tile?.isTurf()) return;
    let showMessage = false;
    const box = user.pulling?.isType("/obj/structure/ore_box") ? user.pulling : null;
    for (const A of [...tile.contents]) {
      if (!(A instanceof Item) || !this.canHold?.some((t) => A.isType(t))) continue;
      if (box) {
        A.forceMove(box);
        showMessage = true;
      } else if (this.canInsert(A, user, true) && this.handleItemInsertion(A, true, user)) showMessage = true;
      else if (!this.spamProtection) {
        user.toChat(`<span class='warning'>Your ${escapeHtml(this.name)} is full and can't hold any more!</span>`);
        this.spamProtection = true;
      }
    }
    if (showMessage) {
      user.playSound("rustle", 50, true);
      if (box) user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} offloads the ores beneath ${pThem(user)} into ${escapeHtml(box.name)}.</span>`, `<span class='notice'>You offload the ores beneath you into your ${escapeHtml(box.name)}.</span>`);
      else user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} scoops up the ores beneath ${pThem(user)}.</span>`, `<span class='notice'>You scoop up the ores beneath you with your ${escapeHtml(this.name)}.</span>`);
    }
    this.spamProtection = false;
  }

  static onMoved(M: Atom) {
    for (const bag of [...OreBag.listening]) if (bag.listeningTo === M) bag.pickupOres(M as Mob);
  }
}
world.events.on("movableMoved", (M: Atom) => OreBag.onMoved(M));

registerType("/obj/item/storage/bag/sheetsnatcher", StackStorage);
registerType("/obj/item/storage/bag/ore", OreBag);
