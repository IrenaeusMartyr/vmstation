// alien_acid.dm: the puddle of acid a splash leaves on a turf, eating what's on it and burning those who run through,
// and the xenomorph's corrosive acid, which brings down whatever it was spat on
import type { Movable } from "../../engine/movable";
import { MovementType } from "../../engine/movable";
import type { Atom } from "../../engine/atom";
import type { Obj } from "../../engine/obj";
import { UNACIDABLE } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { Effect } from "./effects";
import { prob, rand } from "../util";
import { escapeHtml } from "../../engine/atom";

/** /obj/effect/acid */
export class AcidEffect extends Effect {
  /** Initialize()'s acid_pwr and acid_amt, given at creation */
  acidPwr = 0;
  acidAmt = 0;
  target: Turf | null = null;

  override initialize() {
    super.initialize();
    this.target = this.getTurf();
    // capped so the acid effect doesn't last a half hour on the floor.
    if (this.acidAmt) this.acidLevel = Math.min(this.acidAmt * this.acidPwr, 12000);
    // handle APCs and newscasters and stuff nicely
    this.pixelX = (this.target?.pixelX ?? 0) + rand(-4, 4);
    this.pixelY = (this.target?.pixelY ?? 0) + rand(-4, 4);
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    this.target = null;
    super.destroy();
  }

  process(): boolean {
    if (!this.target) {
      this.qdel();
      return false;
    }
    if (prob(5)) this.playSound("sound/items/welder.ogg", 100, true);
    for (const AM of [...this.target.contents]) {
      if (!AM.isType("/obj")) continue;
      const O = AM as Obj;
      // the acid's own resistance flags, as the original checks them
      if (prob(20) && !(this.resistanceFlags & UNACIDABLE)) {
        if (O.acidLevel < this.acidLevel * 0.3) {
          const acidUsed = Math.min(this.acidLevel * 0.05, 20);
          O.acidAct(10, acidUsed);
          this.acidLevel = Math.max(0, this.acidLevel - acidUsed * 10);
        }
      }
    }
    this.acidLevel = Math.max(this.acidLevel - (5 + 2 * Math.floor(Math.sqrt(this.acidLevel))), 0);
    if (this.acidLevel <= 0) {
      this.qdel();
      return false;
    }
    return true;
  }

  /** Crossed(): running through it burns the feet */
  override crossed(AM: Movable, _oldLoc?: Atom | null) {
    if (!(AM instanceof Living)) return;
    const L = AM;
    if (L.movementType & MovementType.Flying) return;
    if (L.moveIntent !== "walk" && prob(40)) {
      const acidUsed = Math.min(this.acidLevel * 0.05, 20);
      if (L.acidAct(10, acidUsed, "feet")) {
        this.acidLevel = Math.max(0, this.acidLevel - acidUsed * 10);
        L.playSound("sound/weapons/sear.ogg", 50, true);
        L.toChat(`<span class='userdanger'>${escapeHtml(this.name)} burns you!</span>`);
      }
    }
  }
}

/** /obj/effect/acid/alien: xenomorph corrosive acid */
export class AlienAcid extends AcidEffect {
  targetStrength = 30;

  override process(): boolean {
    const r = super.process();
    if (!r) return r;
    if (prob(45)) this.playSound("sound/items/welder.ogg", 100, true);
    this.targetStrength--;
    if (this.targetStrength <= 0) {
      this.target!.visibleMessage(`<span class='warning'>${escapeHtml(this.target!.name)} collapses under its own weight into a puddle of goop and undigested debris!</span>`);
      this.target!.acidMelt();
      this.qdel();
    } else {
      const msg = ALIEN_ACID_STAGES.get(this.targetStrength);
      if (msg) this.visibleMessage(`<span class='warning'>${escapeHtml(this.target!.name)} ${msg}</span>`);
    }
    return r;
  }
}

const ALIEN_ACID_STAGES = new Map<number, string>([
  [24, "is holding up against the acid!"],
  [16, "is being melted by the acid!"],
  [8, "is struggling to withstand the acid!"],
  [4, "begins to crumble under the acid!"],
]);

registerType("/obj/effect/acid", AcidEffect);
registerType("/obj/effect/acid/alien", AlienAcid);
