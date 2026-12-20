// Paper planes (modules/paperwork/paperplane.dm): alt-click a sheet of paper to fold it, throw it, and once in fifty
// throws it hits a human in the eye. The Art of Origami (granters.dm) teaches the origami action: with it on, you
// fold syndicate planes that always hit and hurt, and you catch planes thrown at you.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Movable, ThrownThing } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import type { Overlay } from "@vmstation/shared";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { InnateAction, actionsOf } from "../action";
import { Granter } from "../spells/granters";
import { getOrgan } from "../medical/organs";
import { addFingerprint } from "../forensics";
import { Paper, RubberStamp } from "./paperwork";
import { prob, rand, pThem } from "../util";

/** /datum/action/innate/origami */
export class OrigamiAction extends InnateAction {
  override name = "Origami Folding";
  override desc = "Toggles your ability to fold and catch robust paper airplanes.";
  override buttonIconState = "origami_off";

  override activate() {
    this.owner?.toChat("<span class='notice'>You will now fold origami planes.</span>");
    this.buttonIconState = "origami_on";
    this.active = true;
    this.updateButtonIcon();
  }

  override deactivate() {
    this.owner?.toChat("<span class='notice'>You will no longer fold origami planes.</span>");
    this.buttonIconState = "origami_off";
    this.active = false;
    this.updateButtonIcon();
  }
}

/** locate(/datum/action/innate/origami) in actions, if it's switched on */
function origamiActive(M: Mob): boolean {
  return actionsOf(M).some((A) => A instanceof OrigamiAction && A.active);
}

/** /obj/item/book/granter/action/origami */
export class OrigamiGranter extends Granter {
  override type = "/obj/item/book/granter/action/origami";
  actionname = "origami";

  override alreadyKnown(user: Mob) {
    if (actionsOf(user).some((A) => A instanceof OrigamiAction)) {
      user.toChat(`<span class='notice'>You already know all about ${e(this.actionname)}.</span>`);
      return true;
    }
    return false;
  }
  override onReadingStart(user: Mob) {
    user.toChat(`<span class='notice'>You start reading about ${e(this.actionname)}...</span>`);
  }
  override onReadingFinished(user: Mob) {
    user.toChat(`<span class='notice'>You feel like you've got a good handle on ${e(this.actionname)}!</span>`);
    new OrigamiAction().grant(user);
    this.onlearned(user);
  }
}

/** /obj/item/paperplane */
export class PaperPlane extends Item {
  override type = "/obj/item/paperplane";
  /** % */
  hitProbability = 2;
  internalPaper: Paper | null = null;

  override initialize() {
    super.initialize();
    this.pixelY = rand(-8, 8);
    this.pixelX = rand(-9, 9);
  }

  /** Initialize(mapload, newPaper): folded from this sheet, or a blank one */
  fold(newPaper: Paper | null) {
    if (newPaper) {
      this.internalPaper = newPaper;
      this.flags1 = newPaper.flags1;
      this.color = newPaper.color;
      newPaper.forceMove(this);
    } else this.internalPaper = world.spawn<Paper>("/obj/item/paper", this);
    this.updateIcon();
  }

  override handleAtomDel(A: Atom) {
    if (A === this.internalPaper) {
      this.internalPaper = null;
      if (!this.destroyed) this.qdel();
    }
    super.handleAtomDel(A);
  }

  override exited(AM: Movable, newLoc: Atom | null) {
    super.exited(AM, newLoc);
    if (AM === this.internalPaper) {
      this.internalPaper = null;
      if (!this.destroyed) this.qdel();
    }
  }

  override destroy() {
    this.internalPaper = null;
    super.destroy();
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    for (const S of this.internalPaper?.stamps ?? []) o.push({ icon: this.icon, state: `paperplane_${S.state.replace(/^paper_/, "")}` });
    return o;
  }

  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>You unfold ${e(this.name)}.</span>`);
    const internalPaperTmp = this.internalPaper;
    internalPaperTmp?.forceMove(this.loc);
    this.internalPaper = null;
    this.qdel();
    if (internalPaperTmp) user.putInHands(internalPaperTmp);
  }

  override attackBy(P: Item, user: Mob, params?: Record<string, unknown>) {
    super.attackBy(P, user, params);
    if (P.isType("/obj/item/pen") || P.isType("/obj/item/toy/crayon")) {
      user.toChat(`<span class='warning'>You should unfold ${e(this.name)} before changing it!</span>`);
      return true;
    }
    if (P instanceof RubberStamp) {
      // we don't randomize stamps on a paperplane: the internal paper is stamped as if by hand
      if (this.internalPaper && user.adjacent(this.internalPaper.getTurf() ?? this)) {
        this.internalPaper.stamps.push({ state: `paper_${P.iconState}`, x: 50 + rand(-2, 2), y: 50 + rand(-3, 2), rot: 0 });
        user.toChat("<span class='notice'>You stamp the paper with your rubber stamp.</span>");
        this.internalPaper.updateIcon();
      }
      this.updateIcon();
    } else if (P.isHot()) {
      if (user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(10)) {
        user.visibleMessage(`<span class='warning'>${e(user.name)} accidentally ignites ${pThem(user)}self!</span>`, "<span class='userdanger'>You miss the paper and accidentally light yourself on fire!</span>");
        user.dropItem(P);
        user.adjustFireStacks(1);
        user.igniteMob();
        return true;
      }
      // to prevent issues as a result of telepathically lighting a paper
      if (!user.adjacent(this)) return true;
      user.dropItem(this);
      user.visibleMessage(`<span class='danger'>${e(user.name)} lights ${e(this.name)} ablaze with ${e(P.name)}!</span>`, `<span class='danger'>You light ${e(this.name)} on fire!</span>`);
      this.fireAct(0, 0);
    }
    addFingerprint(this, user);
    return true;
  }

  /** throw_at(): never spins */
  override throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, _spin = false, diagonalsFirst = false, callback: (() => void) | null = null, force?: number) {
    return super.throwAt(target, range, speed, thrower, false, diagonalsFirst, callback, force);
  }

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    // a master of origami with the ability on catches it, throw mode or not
    if (hitAtom instanceof Carbon && hitAtom.canCatchItem(true) && origamiActive(hitAtom)) hitAtom.throwModeOn();
    // the plane is caught, or it hits a nonhuman
    if (super.throwImpact(hitAtom, TT) || !(hitAtom instanceof Human)) return true;
    const H = hitAtom;
    const eyes = getOrgan(H, "eye_sight");
    if (prob(this.hitProbability)) {
      if (H.isEyesCovered()) return false;
      this.visibleMessage(`<span class='danger'>The ${e(this.name)} hits ${e(H.name)} in the eye${eyes ? "" : " socket"}!</span>`);
      H.adjustBlurriness(6);
      eyes?.applyDamage(rand(6, 8));
      H.paralyze(4000);
      H.emote("scream");
    }
    return false;
  }
}

/** /obj/item/paperplane/syndicate: same as throwing stars, but no chance of embedding, and always in the eye */
export class SyndicatePaperPlane extends PaperPlane {
  override type = "/obj/item/paperplane/syndicate";
  override hitProbability = 100;
}

/** /obj/item/paper/AltClick(): fold it into a plane, a syndicate one for an origami master */
function foldPaperPlane(paper: Paper, user: Mob) {
  if (!(user instanceof Carbon) || !user.canUseTopic(paper, true, user.isType("/mob/living/carbon/monkey"))) return;
  user.toChat(`<span class='notice'>You fold ${e(paper.name)} into the shape of a plane!</span>`);
  user.unequip(paper, true);
  const planeType = origamiActive(user) ? "/obj/item/paperplane/syndicate" : "/obj/item/paperplane";
  const I = world.spawn<PaperPlane>(planeType, user);
  I.fold(paper);
  user.putInHands(I);
}

world.events.on("foldPaper", foldPaperPlane);

registerType("/obj/item/paperplane", PaperPlane);
registerType("/obj/item/paperplane/syndicate", SyndicatePaperPlane);
registerType("/obj/item/book/granter/action/origami", OrigamiGranter);
