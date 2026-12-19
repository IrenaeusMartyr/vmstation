// The paper cutter (modules/paperwork/paper_cutter.dm): a sheet in, a click, and two paper slips come out. The blade
// unscrews and comes out for polishing (it's a hatchet), and dragged onto you the cutter is picked up.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import type { Overlay } from "@vmstation/shared";
import { Carbon } from "../mobs/human";
import { Paper } from "./paperwork";
import { addFingerprint } from "../forensics";
import { pick, pThem, pTheir, pTheyre, rand } from "../util";

/** /obj/item/papercutter */
export class PaperCutter extends Item {
  override type = "/obj/item/papercutter";
  storedpaper: Paper | null = null;
  storedcutter: Item | null = null;
  cuttersecured = true;

  override initialize() {
    super.initialize();
    this.storedcutter = world.spawn<Item>("/obj/item/hatchet/cutterblade", this);
    this.updateIcon();
  }

  override suicideAct(user: Mob): SuicideDamage {
    if (this.storedcutter) {
      user.visibleMessage(`<span class='suicide'>${e(user.name)} is beheading ${pThem(user)}self with ${e(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      if (user instanceof Carbon) {
        const BP = user.getBodypart("head");
        if (BP) {
          BP.dropLimb();
          this.loc?.playSound(pick(["sound/misc/desceration-01.ogg", "sound/misc/desceration-02.ogg", "sound/misc/desceration-01.ogg"]), 50, true, -1);
        }
      }
      return SuicideDamage.Brute;
    }
    user.visibleMessage(`<span class='suicide'>${e(user.name)} repeatedly bashes ${e(this.name)} against ${pTheir(user)} head! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.loc?.playSound("sound/items/gavel.ogg", 50, true, -1);
    return SuicideDamage.Brute;
  }

  override updateIconState() {
    const base = String(initial(this.type, "iconState") ?? "papercutter");
    this.iconState = this.storedcutter ? `${base}-cutter` : base;
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.storedpaper) o.push({ icon: this.icon, state: "paper" });
    return o;
  }

  override attackBy(P: Item, user: Mob, params?: Record<string, unknown>) {
    if (P instanceof Paper && !this.storedpaper) {
      if (!user.transferItemTo(P, this)) return true;
      this.loc?.playSound("pageturn", 60, true);
      user.toChat(`<span class='notice'>You place ${e(P.name)} in ${e(this.name)}.</span>`);
      this.storedpaper = P;
      this.updateIcon();
      return true;
    }
    if (P.isType("/obj/item/hatchet/cutterblade") && !this.storedcutter) {
      if (!user.transferItemTo(P, this)) return true;
      user.toChat(`<span class='notice'>You replace ${e(this.name)}'s ${e(P.name)}.</span>`);
      this.storedcutter = P;
      this.updateIcon();
      return true;
    }
    if (P.toolBehaviour === "screwdriver" && this.storedcutter) {
      P.playToolSound(this);
      user.toChat(`<span class='notice'>${e(this.storedcutter.name)} has been ${this.cuttersecured ? "unsecured" : "secured"}.</span>`);
      this.cuttersecured = !this.cuttersecured;
      return true;
    }
    return super.attackBy(P, user, params);
  }

  override attackHand(user: Mob): boolean {
    // The item's attack_hand() picks it up and returns nothing, so the cut happens too
    super.attackHand(user);
    addFingerprint(this, user);
    if (!this.storedcutter) {
      user.toChat(`<span class='warning'>The cutting blade is gone! You can't use ${e(this.name)} now.</span>`);
      return true;
    }
    if (!this.cuttersecured) {
      user.toChat(`<span class='notice'>You remove ${e(this.name)}'s ${e(this.storedcutter.name)}.</span>`);
      user.putInHands(this.storedcutter);
      this.storedcutter = null;
      this.updateIcon();
    }
    if (this.storedpaper) {
      this.loc?.playSound("sound/weapons/slash.ogg", 50, true);
      user.toChat(`<span class='notice'>You neatly cut ${e(this.storedpaper.name)}.</span>`);
      // storedpaper is nulled before the qdel, so the cut sheet is never deleted: it stays inside the cutter
      this.storedpaper = null;
      world.spawn("/obj/item/paperslip", this.getTurf());
      world.spawn("/obj/item/paperslip", this.getTurf());
      this.updateIcon();
    }
    return true;
  }

  /** MouseDrop(): dragged onto yourself, it's picked up */
  mouseDragTo(overObject: Atom, M: Mob): boolean {
    if (M.incapacitated() || !this.adjacent(M)) return false;
    if (overObject === M) M.putInHands(this);
    addFingerprint(this, M);
    return true;
  }
}

/** /obj/item/paperslip */
export class PaperSlip extends Item {
  override type = "/obj/item/paperslip";
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
  }
}

registerType("/obj/item/papercutter", PaperCutter);
registerType("/obj/item/paperslip", PaperSlip);
