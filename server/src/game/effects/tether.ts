// The tether component (datums/components/tether.dm): a living thing held to something else, unable to step where the
// line back to it is blocked. A mob has at most one; adding another to it leaves the first in place
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { resolvedVars } from "../../engine/typetree";
import type { Living } from "../mobs/living";
import { getLine } from "../util";

export class Tether {
  readonly tetherName: string;
  constructor(readonly parent: Living, readonly tetherTarget: Atom, readonly maxDist: number, tetherName: string) {
    // A type path names the tether after that type's name
    this.tetherName = tetherName.startsWith("/") ? String(resolvedVars(tetherName).name ?? "") : tetherName;
  }

  /**
   * checkTether(): whether the parent may step onto newloc. The distance measured is the step's own, as the
   * original's was, so only the line back to the tether's other end ever stops anyone
   */
  checkTether(newloc: Turf): boolean {
    const here = this.parent.getTurf();
    if (here && Math.max(Math.abs(here.x - newloc.x), Math.abs(here.y - newloc.y)) > this.maxDist) {
      this.parent.toChat(`<span class='userdanger'>The ${e(this.tetherName)} runs out of slack and prevents you from moving!</span>`);
      return false;
    }
    const from = this.tetherTarget.getTurf();
    if (!from) return true;
    let blocker: Atom | null = null;
    out: for (const T of getLine(from, newloc)) {
      if (T.density) {
        blocker = T;
        break;
      }
      for (const A of T.contents) {
        if (A.density && A !== this.parent && A !== this.tetherTarget) {
          blocker = A;
          break out;
        }
      }
    }
    if (blocker) {
      this.parent.toChat(`<span class='userdanger'>The ${e(this.tetherName)} catches on ${e(blocker.name)} and prevents you from moving!</span>`);
      return false;
    }
    return true;
  }

  /** RemoveComponent() */
  remove() {
    if (this.parent.tether === this) this.parent.tether = null;
  }
}

/**
 * AddComponent(/datum/component/tether): a new tether, or the one the mob already has. Nothing for a target with no
 * loc
 */
export function addTether(parent: Living, tetherTarget: Atom, maxDist = 4, tetherName = ""): Tether | null {
  if (parent.tether) return parent.tether;
  if (!tetherTarget.loc) return null;
  parent.tether = new Tether(parent, tetherTarget, maxDist, tetherName);
  return parent.tether;
}
