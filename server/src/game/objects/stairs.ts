// Stairs (objects/structures/stairs.dm), for multi-z maps. A flight of stairs faces the way up; walking off the top
// step (the terminator) in that direction takes you to the level above, and the top step catches anything falling
// onto it. With force_open_above, the turf above is kept as open space.
import { dirTo, UP, DOWN, CARDINALS } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { getStepMultiz } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Structure } from "./structures";
import { OpenSpace } from "../turfs/openspace";

enum StairTerminator {
  Automatic = 0,
  No = 1,
  Yes = 2,
}

const OPENSPACE = "/turf/open/openspace";

/** /obj/structure/stairs. dir is the direction of travel to go upwards */
class Stairs extends Structure {
  override type = "/obj/structure/stairs";
  forceOpenAbove = false;
  terminatorMode = StairTerminator.Automatic;
  /** listeningTo: the turf above whose COMSIG_TURF_MULTIZ_NEW keeps it open */
  private listeningTo: Turf | null = null;

  override initialize() {
    if (this.forceOpenAbove) {
      this.openAbove();
      this.buildSignalListener();
    }
    this.updateSurrounding();
    super.initialize();
  }

  override destroy() {
    this.listeningTo = null;
    super.destroy();
  }

  /** Move(): this should never happen, but */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.forceOpenAbove) this.buildSignalListener();
    this.updateSurrounding();
  }

  /** update_surrounding(): this flight and the ones beside it work out which is the top step */
  private updateSurrounding() {
    this.updateIcon();
    for (const i of CARDINALS) {
      const S = this.getTurf()?.getStep(i)?.contents.find((c): c is Stairs => c instanceof Stairs);
      S?.updateIcon();
    }
  }

  /** Uncross(): walking off the top step the way the stairs face goes up instead */
  override checkExit(AM: Movable, newloc: Turf): boolean {
    if (!newloc || !AM) return super.checkExit(AM, newloc);
    const T = this.getTurf();
    if (AM instanceof Living && this.isTerminator() && T && dirTo(T.x, T.y, newloc.x, newloc.y) === this.dir) {
      this.stairAscend(AM);
      return false;
    }
    return super.checkExit(AM, newloc);
  }

  /** Cross(): nothing comes onto the top step from above it */
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    const T = this.getTurf();
    const M = mover.getTurf();
    if (this.isTerminator() && T && M && dirTo(T.x, T.y, M.x, M.y) === this.dir) return false;
    return super.canPass(mover, target, from);
  }

  override updateIconState() {
    this.iconState = this.isTerminator() ? "stairs_t" : "stairs";
  }

  /** stair_ascend() */
  private stairAscend(AM: Movable) {
    const here = this.getTurf();
    const checking = getStepMultiz(here, UP);
    if (!checking) return;
    if (!checking.zPassIn(AM, UP, here)) return;
    const target = getStepMultiz(here, this.dir | UP);
    // Don't throw them into a tile that will just dump them back down
    if (target && !target.canZFall(AM, null, getStepMultiz(target, DOWN))) AM.forceMove(target);
  }

  /** build_signal_listener(): listens for COMSIG_TURF_MULTIZ_NEW on the turf above. Its handler, on_multiz_new(source,
   * dir), is handed the sending turf and then the new turf, so it compares a turf with UP and never opens anything
   * back up; only the listener is kept */
  private buildSignalListener() {
    this.listeningTo = getStepMultiz(this, UP);
  }

  /** force_open_above() */
  private openAbove() {
    const T = getStepMultiz(this, UP);
    if (T && !(T instanceof OpenSpace)) T.changeTurf(OPENSPACE);
  }

  /** intercept_zImpact(): the top step catches what falls on it */
  override interceptZImpact(_AM: Movable, _levels = 1) {
    return this.isTerminator();
  }

  /** isTerminator(): the last stair in a chain, which moves mobs up */
  private isTerminator(): boolean {
    if (this.terminatorMode !== StairTerminator.Automatic) return this.terminatorMode === StairTerminator.Yes;
    const T = this.getTurf();
    if (!T) return false;
    const them = T.getStep(this.dir);
    if (!them) return false;
    for (const S of them.contents) if (S instanceof Stairs && S.dir === this.dir) return false;
    return true;
  }
}
registerType("/obj/structure/stairs", Stairs);
