// Gravitokinetic (guardian/types/gravitokinetic.dm): heavy gravity on whoever it punches, or on the floor
import { escapeHtml as e, type Atom } from "../../../../engine/atom";
import { Stat } from "../../../../engine/mob";
import type { Movable } from "../../../../engine/movable";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import { addForcedGravity } from "../../../power/gravity";
import { Living } from "../../living";
import { Guardian, getDist } from "../guardian";

/** A forced_gravity component one of these guardians added */
interface GravityComponent {
  parent: Atom;
  remove: () => void;
  /** Deleted when a newer one took its place (COMPONENT_DUPE_HIGHLANDER), but still in the old list */
  deleted: boolean;
}

/** GetComponent(/datum/component/forced_gravity) for the ones the guardians add */
const components = new Map<Atom, GravityComponent>();
/** The guardian whose __distance_check() is registered on each target's COMSIG_MOVABLE_MOVED */
const movedWatchers = new Map<Atom, GravitokineticGuardian>();

/** /mob/living/simple_animal/hostile/guardian/gravitokinetic */
class GravitokineticGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/gravitokinetic";
  gravitoTargets: GravityComponent[] = [];
  /** how close the stand must stay to the target to keep the heavy gravity */
  gravityPowerRange = 10;

  /** death(): removes gravity from affected mobs upon guardian death to prevent permanent effects */
  override death(gibbed = false) {
    super.death(gibbed);
    this.removeAll(this.gravitoTargets);
  }

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (t instanceof Living && t !== this) {
      this.toChat(`<span class='danger'><B>Your punch has applied heavy gravity to ${e(t.name)}!</span></B>`);
      this.addGravity(t, 2);
      t.toChat("<span class='userdanger'>Everything feels really heavy!</span>");
    }
    return r;
  }

  override altClickOn(A: Atom) {
    if (A.isType("/turf/open") && this.isDeployed() && this.stat !== Stat.Dead && getDist(this.getTurf(), A) <= 1 && !this.incapacitated()) {
      if (A.isType("/turf/open/space")) {
        this.toChat("<span class='warning'>You cannot add gravity to space!</span>");
        return;
      }
      this.visibleMessage(`<span class='danger'>${e(this.name)} slams their fist into the ${e(A.name)}!</span>`, `<span class='notice'>You modify the gravity of the ${e(A.name)}.</span>`);
      this.doAttackAnimation(A);
      this.addGravity(A, 4);
      return;
    }
    super.altClickOn(A);
  }

  override recall(forced = false): boolean {
    const r = super.recall(forced);
    this.toChat("<span class='danger'><B>You have released your gravitokinetic powers!</span></B>");
    this.removeAll(this.gravitoTargets);
    return r;
  }

  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.removeAll(this.gravitoTargets.filter((C) => C.deleted || getDist(this.getTurf(), C.parent.getTurf()) > this.gravityPowerRange));
  }

  /** add_gravity() */
  private addGravity(A: Atom, newGravity = 2) {
    const old = components.get(A);
    if (old) {
      old.remove();
      old.deleted = true;
    }
    const C: GravityComponent = { parent: A, remove: addForcedGravity(A, newGravity), deleted: false };
    components.set(A, C);
    movedWatchers.set(A, this);
    this.gravitoTargets.push(C);
    this.playSound("sound/effects/gravhit.ogg", 100, true);
  }

  /** remove_gravity() over a copy of the list: a component deleted by a newer one has no parent to unregister from,
   * which runtimes and stops the loop there */
  private removeAll(list: GravityComponent[]) {
    for (const C of [...list]) {
      if (C.deleted) return;
      this.removeGravity(C);
    }
  }

  /** remove_gravity() */
  removeGravity(C: GravityComponent) {
    if (movedWatchers.get(C.parent) === this) movedWatchers.delete(C.parent);
    const i = this.gravitoTargets.indexOf(C);
    if (i >= 0) this.gravitoTargets.splice(i, 1);
    C.remove();
    C.deleted = true;
    if (components.get(C.parent) === C) components.delete(C.parent);
  }

  /** __distance_check() */
  distanceCheck(AM: Movable) {
    if (getDist(this.getTurf(), AM.getTurf()) <= this.gravityPowerRange) return;
    const C = components.get(AM);
    if (C) this.removeGravity(C);
  }
}

// COMSIG_MOVABLE_MOVED on the targets
world.events.on("movableMoved", (AM: Movable) => movedWatchers.get(AM)?.distanceCheck(AM));

registerType("/mob/living/simple_animal/hostile/guardian/gravitokinetic", GravitokineticGuardian);
