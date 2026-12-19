// Paper bins (modules/paperwork/paperbin.dm): thirty sheets and a pen. A click takes the pen first, then the last
// sheet put in, then a fresh one (on April Fools, three in ten are honking); paper and a pen go back in. Dragged onto
// you, the bin is picked up. The construction bin hands out coloured paper and the natural bundle is gone when empty.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import type { Overlay } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { CLICK_CD_MELEE } from "../../engine/mob";
import { Paper } from "./paperwork";
import { addFingerprint } from "../forensics";
import { APRIL_FOOLS, isHoliday } from "../holidays";
import { prob } from "../util";

/** /obj/item/paper_bin */
export class PaperBin extends Item {
  override type = "/obj/item/paper_bin";
  papertype = "/obj/item/paper";
  totalPaper = 30;
  /** Sheets put back in, handed out again first */
  papers: Paper[] = [];
  binPen: Item | null = null;

  override initialize() {
    // interaction_flags_item &= ~INTERACT_ITEM_ATTACK_HAND_PICKUP: a click takes paper, never the bin
    const mapload = world.loading;
    super.initialize();
    if (!mapload) return;
    const P = this.loc?.contents.find((A): A is Item => A instanceof Item && A.isType("/obj/item/pen"));
    if (P && !this.binPen) {
      P.forceMove(this);
      this.binPen = P;
      this.updateIcon();
    }
  }

  override destroy() {
    for (const i of this.papers) i.qdel();
    this.papers = [];
    super.destroy();
  }

  override fireAct(exposedTemperature: number, exposedVolume: number) {
    if (this.totalPaper) {
      this.totalPaper = 0;
      this.updateIcon();
    }
    super.fireAct(exposedTemperature, exposedVolume);
  }

  /** MouseDrop(): dragged onto yourself, it's picked up */
  mouseDragTo(overObject: Atom, M: Mob): boolean {
    if (!(M instanceof Living) || M.incapacitated() || !this.adjacent(M)) return false;
    if (overObject === M) M.putInHands(this);
    addFingerprint(this, M);
    return true;
  }

  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }

  override attackHand(user: Mob): boolean {
    if (user instanceof Living && !user.mobilityItem) return true;
    user.changeNextMove(CLICK_CD_MELEE);
    if (this.binPen) {
      const P = this.binPen;
      addFingerprint(P, user);
      P.forceMove(user.loc);
      user.putInHands(P);
      user.toChat(`<span class='notice'>You take ${e(P.name)} out of the ${e(this.name)}.</span>`);
      this.binPen = null;
      this.updateIcon();
    } else if (this.totalPaper >= 1) {
      this.totalPaper--;
      this.updateIcon();
      // If there's any custom paper on the stack, use that instead of creating a new paper.
      let P: Paper;
      if (this.papers.length > 0) P = this.papers.pop()!;
      else {
        P = world.spawn<Paper>(this.papertype, this);
        if (isHoliday(APRIL_FOOLS) && prob(30)) {
          P.info = "**HONK HONK HONK HONK HONK HONK HONK\nHOOOOOOOOOOOOOOOOOOOOOONK\nAPRIL FOOLS**";
          P.rigged = true;
        }
      }
      addFingerprint(P, user);
      P.forceMove(user.loc);
      user.putInHands(P);
      user.toChat(`<span class='notice'>You take ${e(P.name)} out of the ${e(this.name)}.</span>`);
    } else user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
    addFingerprint(this, user);
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof Paper) {
      if (!user.transferItemTo(I, this)) return true;
      user.toChat(`<span class='notice'>You put ${e(I.name)} in ${e(this.name)}.</span>`);
      this.papers.push(I);
      this.totalPaper++;
      this.updateIcon();
      return true;
    }
    if (I.isType("/obj/item/pen") && !this.binPen) {
      if (!user.transferItemTo(I, this)) return true;
      user.toChat(`<span class='notice'>You put ${e(I.name)} in ${e(this.name)}.</span>`);
      this.binPen = I;
      this.updateIcon();
      return true;
    }
    return super.attackBy(I, user, params);
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.totalPaper) out.push(`It contains ${this.totalPaper > 1 ? `${this.totalPaper} papers` : " one paper"}.`);
    else out.push("It doesn't contain anything.");
    return out;
  }

  override updateIconState() {
    this.iconState = this.totalPaper < 1 ? "paper_bin0" : String(initial(this.type, "iconState") ?? "paper_bin1");
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.binPen) o.push({ icon: this.binPen.icon, state: this.binPen.iconState });
    return o;
  }
}

/** /obj/item/paper_bin/bundlenatural: gone when it's empty or burnt, and snipped open with something sharp */
export class NaturalPaperBundle extends PaperBin {
  override type = "/obj/item/paper_bin/bundlenatural";

  override attackHand(user: Mob): boolean {
    super.attackHand(user);
    if (this.totalPaper < 1) this.qdel();
    return true;
  }

  override fireAct(_exposedTemperature: number, _exposedVolume: number) {
    this.qdel();
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W.sharpness) {
      user.toChat(`<span class='notice'>You snip the ${e(this.name)}, spilling paper everywhere.</span>`);
      const T = this.loc?.getTurf() ?? null;
      while (this.totalPaper > 0) {
        this.totalPaper--;
        // The sheets put back in stay inside, and go with the bundle
        if (this.papers.length > 0) this.papers.pop();
        else world.spawn(this.papertype, T);
      }
      this.qdel();
      return true;
    }
    return super.attackBy(W, user, params);
  }
}

registerType("/obj/item/paper_bin", PaperBin);
registerType("/obj/item/paper_bin/bundlenatural", NaturalPaperBundle);
