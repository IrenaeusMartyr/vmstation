// Timestops (modules/fields/timestop.dm). A chronofield freezes everything in its radius for its duration: mobs are
// held stunned with their AI switched off, projectiles and thrown things hang in the air, and mechs stop. Whoever made
// it, and anyone who knows Stop Time (and their guardians), is immune; the wizard's version is also kept out by
// antimagic. Anything that moves or is picked up while frozen is let go.
import { Effect } from "./effects";
import { world } from "../../engine/world";
import { ColourPriority, colourMatrix, type Atom } from "../../engine/atom";
import { Movable, preMoveSignal } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { AIStatus, SimpleAnimal, HostileAnimal } from "../mobs/simple";
import { Projectile } from "../combat/weapons";
import { antiMagicCheck } from "../combat/anti_magic";
import { AdvancedField, FieldShape, makeField } from "../fields";
import type { Turf } from "../../engine/turf";

/** Every frozen atom, and the field holding it */
const globalFrozenAtoms = new Map<Movable, Chronofield>();
/** A spell's hook: does this mob know Stop Time (set by the spells module) */
export const timestopHooks: { knowsTimestop: ((m: Mob) => boolean) | null } = { knowsTimestop: null };

export class Timestop extends Effect {
  override type = "/obj/effect/timestop";
  override anchored = true;
  /** Assoc: the one who made it is immune, as are wizards and the dead slime murdered to make this */
  immune = new Set<Atom>();
  target: Atom | null = null;
  freezerange = 2;
  duration = 140;
  chronofield: Chronofield | null = null;
  checkAntiMagic = false;
  checkHoly = false;

  override initialize() {
    super.initialize();
    this.pixelX = -64;
    this.pixelY = -64;
    this.alpha = 125;
    // People who can stop time are immune to its effects, as are their guardians
    for (const p of world.players) {
      const L = p.mob;
      if (L instanceof Living && timestopHooks.knowsTimestop?.(L)) this.immune.add(L);
    }
    for (const G of world.mobs) {
      const summoner = (G as Mob & { summoner?: Mob | null }).summoner;
      if (G.isType("/mob/living/simple_animal/hostile/guardian") && summoner && timestopHooks.knowsTimestop?.(summoner)) this.immune.add(G);
    }
    // Start once whoever spawned it has set the radius, duration and immunities, as New()'s arguments did
    queueMicrotask(() => this.destroyed || this.timestop());
  }

  override destroy() {
    this.chronofield?.qdel();
    // In reverse
    this.playSound("sound/magic/timeparadox2.ogg", 75, true);
    super.destroy();
  }

  /** timestop() */
  timestop() {
    if (this.chronofield) return;
    this.target = this.getTurf();
    this.playSound("sound/magic/timeparadox2.ogg", 75, true, -1);
    this.chronofield = makeField(() => new Chronofield(), { currentRange: this.freezerange, host: this, immune: this.immune, checkAntiMagic: this.checkAntiMagic, checkHoly: this.checkHoly });
    this.addTimer(() => this.qdel(), this.duration);
  }
}

/** /datum/proximity_monitor/advanced/timestop */
export class Chronofield extends AdvancedField {
  override name = "chronofield";
  override setupFieldTurfs = true;
  override fieldShape = FieldShape.RadiusSquare;
  override requiresProcessing = true;
  immune = new Set<Atom>();
  /** Atom, and its move_resist before freezing */
  readonly frozenThings = new Map<Movable, number>();
  /** Cached separately for processing */
  readonly frozenMobs = new Set<Living>();
  checkAntiMagic = false;
  checkHoly = false;

  override destroy() {
    this.unfreezeAll();
    super.destroy();
  }

  override fieldTurfCrossed(AM: Movable) {
    this.freezeAtom(AM);
  }

  freezeAtom(A: Movable): boolean {
    if (this.immune.has(A) || globalFrozenAtoms.has(A)) return false;
    if (A instanceof Mob && antiMagicCheck(A, this.checkAntiMagic, this.checkHoly)) {
      this.immune.add(A);
      return false;
    }
    let frozen = true;
    if (A instanceof Living) this.freezeMob(A);
    else if (A instanceof Projectile) A.paused = true;
    else if (A.isType("/obj/mecha")) (A as Movable & { completelyDisabled?: boolean }).completelyDisabled = true;
    else frozen = false;
    if (A.throwing) {
      A.throwing.paused = true;
      frozen = true;
    }
    if (!frozen) return false;
    this.frozenThings.set(A, A.moveResist);
    A.moveResist = Infinity;
    globalFrozenAtoms.set(A, this);
    // into_the_negative_zone(): you don't look quite right, is something the matter?
    A.addAtomColour(NEGATIVE_ZONE, ColourPriority.Temporary);
    preMoveSignal.set(A, () => this.unfreezeAtom(A));
    return true;
  }

  unfreezeAll() {
    for (const A of [...this.frozenThings.keys()]) this.unfreezeAtom(A);
  }

  unfreezeAtom(A: Movable) {
    if (A.throwing) A.throwing.paused = false;
    if (A instanceof Living) this.unfreezeMob(A);
    else if (A instanceof Projectile) A.paused = false;
    else if (A.isType("/obj/mecha")) (A as Movable & { completelyDisabled?: boolean }).completelyDisabled = false;
    preMoveSignal.delete(A);
    // escape_the_negative_zone(): let's put some colour back into your cheeks
    A.removeAtomColour(ColourPriority.Temporary);
    A.moveResist = this.frozenThings.get(A) ?? A.moveResist;
    this.frozenThings.delete(A);
    globalFrozenAtoms.delete(A);
  }

  override process() {
    for (const m of this.frozenMobs) m.stun(20, true);
    super.process();
  }

  override setupFieldTurf(T: Turf) {
    for (const A of [...T.contents]) if (A instanceof Movable) this.freezeAtom(A);
    super.setupFieldTurf(T);
  }

  private freezeMob(L: Living) {
    this.frozenMobs.add(L);
    L.stun(20, true);
    // Stops them mid-path, even the stun immune
    L.walk(0);
    if (L instanceof SimpleAnimal) L.toggleAi(AIStatus.Off);
    if (L instanceof HostileAnimal) L.loseTarget();
  }
  private unfreezeMob(L: Living) {
    L.adjustStun(-20);
    this.frozenMobs.delete(L);
    if (L instanceof SimpleAnimal) L.toggleAi(L.initialAiStatus);
  }
}

/** The negative zone's colour matrix: every colour inverted */
const NEGATIVE_ZONE = colourMatrix([-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 1, 1, 1, 0]);

/** The wizard's: kept out by antimagic, and over sooner */
export class WizardTimestop extends Timestop {
  override type = "/obj/effect/timestop/wizard";
  override checkAntiMagic = true;
  override duration = 100;
}

/** Is this atom frozen in time */
export function isTimeFrozen(A: Movable) {
  return globalFrozenAtoms.has(A);
}

// COMSIG_ITEM_PICKUP: a frozen item picked up is let go
world.events.on("itemPickedUp", (I: Movable) => globalFrozenAtoms.get(I)?.unfreezeAtom(I));

registerType("/obj/effect/timestop", Timestop);
registerType("/obj/effect/timestop/wizard", WizardTimestop);
