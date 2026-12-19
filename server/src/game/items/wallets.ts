// Wallets (storage/wallets.dm and the wallet storage component): the first ID card inside shows on the front, names
// the wallet and is what it reads as when worn; the wallet carries the access of every card in it, and alt-click
// draws the front card straight into your hand.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Storage } from "./storage";
import { IdCard } from "./items";
import { Living } from "../mobs/living";

/** /obj/item/storage/wallet */
export class Wallet extends Storage {
  override type = "/obj/item/storage/wallet";
  frontId: IdCard | null = null;
  private cachedFrontId: IdCard | null = null;
  private cachedFlatIcon: string | null = null;
  combinedAccess: number[] = [];

  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    this.refreshID();
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    this.refreshID();
  }

  /** refreshID(): the front card and the combined access of every card */
  refreshID() {
    this.combinedAccess = [];
    if (this.frontId && this.frontId.loc !== this) this.frontId = null;
    for (const I of this.contents) {
      if (!(I instanceof IdCard)) continue;
      if (!this.frontId) this.frontId = I;
      for (const a of I.access) if (!this.combinedAccess.includes(a)) this.combinedAccess.push(a);
    }
    this.updateIcon();
    this.updateLabel();
  }

  /** update_icon(): the front card under the wallet's window */
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.frontId) {
      o.push({ icon: this.frontId.icon, state: this.frontId.iconState });
      o.push(...this.frontId.buildOverlays());
      o.push({ icon: this.icon, state: "wallet_overlay" });
    }
    return o;
  }

  /** update_icon(): the cached flat icon is dropped only when the front card changes */
  override updateIcon() {
    if (this.frontId !== this.cachedFrontId) {
      this.cachedFlatIcon = null;
      this.cachedFrontId = this.frontId;
    }
    super.updateIcon();
  }

  /** get_cached_flat_icon(): the wallet with its card and overlays, flattened once for chat */
  getCachedFlatIcon(): string {
    this.cachedFlatIcon ??= `<span data-icon='${e(this.icon ?? "")}' data-state='${e(this.iconState ?? "")}' data-overlays='${e(JSON.stringify(this.buildOverlays()))}'></span>`;
    return this.cachedFlatIcon;
  }

  /** get_examine_string(): displays all overlays in chat */
  override getExamineString(user: Mob, thats = false): string {
    if (this.frontId) return `${this.getCachedFlatIcon()} ${thats ? "That's " : ""}${this.getExamineName(user)}`;
    return super.getExamineString(user, thats);
  }

  /** update_label() */
  updateLabel() {
    this.name = this.frontId ? `wallet displaying ${this.frontId.name}` : "wallet";
  }

  override examine(user: Mob) {
    const lines = super.examine(user);
    if (this.frontId) lines.push("<span class='notice'>Alt-click to remove the id.</span>");
    return lines;
  }

  /** GetID() */
  getId(): IdCard | null {
    return this.frontId;
  }

  /** GetAccess(): every card's, or none */
  override getAccess(): number[] {
    return this.combinedAccess.length ? this.combinedAccess : [];
  }

  /** on_alt_click(): the front card comes out into your hand, unless the wallet is itself in storage */
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canReach(this)) return false;
    if (this.locked) {
      user.toChat(`<span class='warning'>${e(this.name)} seems to be locked!</span>`);
      return true;
    }
    const I = this.frontId;
    // if it's a wallet in storage seeing the full inventory is more useful
    if (I && !user.isType("/mob/living/silicon") && !(this.loc instanceof Storage)) {
      world.events.emit("touched", this, user, null);
      I.forceMove(user.getTurf());
      if (!user.putInHands(I)) {
        user.toChat(`<span class='notice'>You fumble for ${e(I.name)} and it falls on the floor.</span>`);
        return true;
      }
      user.visibleMessage(`<span class='warning'>${e(user.name)} draws ${e(I.name)} from ${e(this.name)}!</span>`, `<span class='notice'>You draw ${e(I.name)} from ${e(this.name)}.</span>`);
      return true;
    }
    return super.altClick(user);
  }
}
registerType("/obj/item/storage/wallet", Wallet);
