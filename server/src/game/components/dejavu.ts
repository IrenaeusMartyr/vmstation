// The dejavu component (crossbreeding/_misc.dm): every ten seconds, its parent goes back to where and how it was
// when the component was added, until it has no rewinds left. Carbons get their limbs back as they were, simple
// animals their brute damage and objects their integrity.
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { Obj } from "../../engine/obj";
import { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import { Bodypart, getBodypart } from "../mobs/bodyparts";
import { getOrganLoss, setOrganLoss } from "../medical/organs";

const DEJAVU_REWIND_INTERVAL = 100;

/** /datum/saved_bodypart */
class SavedBodypart {
  oldPart: Bodypart;
  readonly bodypartType: string;
  readonly bruteDam: number;
  readonly burnDam: number;
  readonly staminaDam: number;

  constructor(part: Bodypart) {
    this.oldPart = part;
    this.bodypartType = part.type;
    this.bruteDam = part.bruteDam;
    this.burnDam = part.burnDam;
    this.staminaDam = part.staminaDam;
  }
}

/** save_bodyparts(): each limb by its zone, with its damage */
function saveBodyparts(C: Carbon) {
  const ret = new Map<string, SavedBodypart>();
  for (const part of C.bodyparts) ret.set(part.bodyZone, new SavedBodypart(part));
  return ret;
}

/** apply_saved_bodyparts(): the saved limbs go back on as they were, and any others come off */
function applySavedBodyparts(C: Carbon, parts: Map<string, SavedBodypart>) {
  const dontChop = new Set<string>();
  for (const [zone, savedPart] of parts) {
    const already = getBodypart(C, zone);
    if (savedPart.oldPart.destroyed) savedPart.oldPart = world.spawn<Bodypart>(savedPart.bodypartType, null);
    if (!already || already !== savedPart.oldPart) savedPart.oldPart.replaceLimb(C, true);
    savedPart.oldPart.healDamage(Infinity, Infinity, Infinity, null, false);
    savedPart.oldPart.receiveDamage(savedPart.bruteDam, savedPart.burnDam, savedPart.staminaDam);
    dontChop.add(zone);
  }
  for (const part of [...C.bodyparts]) {
    if (dontChop.has(part.bodyZone)) continue;
    part.dropLimb(true);
  }
}

/** /datum/component/dejavu */
class Dejavu {
  /** for objects */
  private integrity = 0;
  /** for simple animals */
  private bruteLoss = 0;
  /** maps bodypart slots to health */
  private savedBodyparts: Map<string, SavedBodypart> | null = null;
  private cloneLoss = 0;
  private toxLoss = 0;
  private oxyLoss = 0;
  private brainLoss = 0;
  private x: number | null = null;
  private y = 0;
  private z = 0;
  private rewindsRemaining: number;

  constructor(private readonly parent: Atom, rewinds = 1) {
    this.rewindsRemaining = rewinds;
    const T = parent.getTurf();
    if (T) {
      this.x = T.x;
      this.y = T.y;
      this.z = T.z;
    }
    if (parent instanceof Living) {
      this.cloneLoss = parent.cloneLoss;
      this.toxLoss = parent.toxLoss;
      this.oxyLoss = parent.oxyLoss;
      this.brainLoss = parent instanceof Carbon ? getOrganLoss(parent, "brain") : 0;
    }
    if (parent instanceof Carbon) this.savedBodyparts = saveBodyparts(parent);
    else if (parent instanceof SimpleAnimal) this.bruteLoss = parent.bruteLoss;
    else if (parent instanceof Obj) this.integrity = parent.objIntegrity;
    parent.addTimer(() => this.rewind(), DEJAVU_REWIND_INTERVAL);
  }

  private rewind() {
    // Replaced by a newer one
    if (components.get(this.parent) !== this) return;
    const parent = this.parent;
    if (parent instanceof Mob) parent.toChat("<span class=notice>You remember a time not so long ago...</span>");

    if (parent instanceof Living) {
      parent.setCloneLoss(this.cloneLoss);
      parent.setToxLoss(this.toxLoss);
      parent.setOxyLoss(this.oxyLoss);
      if (parent instanceof Carbon) setOrganLoss(parent, "brain", this.brainLoss);
    }

    if (parent instanceof Carbon) {
      if (this.savedBodyparts) applySavedBodyparts(parent, this.savedBodyparts);
    } else if (parent instanceof SimpleAnimal) {
      parent.bruteLoss = this.bruteLoss;
      parent.updateHealth();
    } else if (parent instanceof Obj) parent.objIntegrity = this.integrity;

    // comes after healing so new limbs comically drop to the floor
    if (this.x !== null && parent instanceof Movable) parent.forceMove(world.turfAt(this.x, this.y, this.z));

    this.rewindsRemaining--;
    if (this.rewindsRemaining) parent.addTimer(() => this.rewind(), DEJAVU_REWIND_INTERVAL);
    else {
      if (parent instanceof Mob) parent.toChat("<span class=notice>But the memory falls out of your reach.</span>");
      components.delete(parent);
    }
  }
}

const components = new WeakMap<Atom, Dejavu>();

/** AddComponent(/datum/component/dejavu, rewinds): a new one takes the place of any already there */
export function addDejavu(parent: Atom, rewinds = 1) {
  const D = new Dejavu(parent, rewinds);
  components.set(parent, D);
}
