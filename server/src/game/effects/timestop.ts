// Timestops (modules/fields/timestop.dm). A chronofield freezes everything in its radius for its duration: mobs are
// held stunned with their AI switched off, projectiles and thrown things hang in the air, and mechs stop. Whoever made
// it, and anyone who knows Stop Time (and their guardians), is immune; the wizard's version is also kept out by
// antimagic. Anything that moves or is picked up while frozen is let go.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { SimpleAnimal, HostileAnimal } from "../mobs/simple";
import { Projectile } from "../combat/weapons";
import { antiMagicCheck } from "../combat/anti_magic";
import { SSfastprocess } from "../../controllers/subsystems";

/** Every frozen atom, and the field holding it */
const globalFrozenAtoms = new Map<Movable, Timestop>();
/** A spell's hook: does this mob know Stop Time (set by the spells module) */
export const timestopHooks: { knowsTimestop: ((m: Mob) => boolean) | null } = { knowsTimestop: null };

export class Timestop extends Obj {
  override type = "/obj/effect/timestop";
  override anchored = true;
  /** Assoc: the one who made it is immune, as are wizards and the dead slime murdered to make this */
  immune = new Set<Atom>();
  freezerange = 2;
  duration = 140;
  checkAntiMagic = false;
  checkHoly = false;
  /** Atom, and its move_resist before freezing */
  private frozenThings = new Map<Movable, number>();
  private frozenMobs = new Set<Living>();
  private active = false;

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
    // Start on the next tick, so whoever spawned it can set the radius, duration and immunities first
    queueMicrotask(() => this.destroyed || this.timestop());
  }

  /** timestop() */
  timestop() {
    if (this.active) return;
    this.active = true;
    this.playSound("sound/magic/timeparadox2.ogg", 75, true, -1);
    this.scan();
    SSfastprocess.processing.add(this);
    this.addTimer(() => this.qdel(), this.duration);
  }
  /** The field turfs: everything inside is frozen as it arrives */
  private scan() {
    const T = this.getTurf();
    if (!T) return;
    for (const t of world.turfsInRange(T, this.freezerange)) for (const A of [...t.contents]) if (A instanceof Movable) this.freezeAtom(A);
  }
  process() {
    this.scan();
    // Frozen mobs stay stunned
    for (const m of this.frozenMobs) m.stun(20);
    // Anything frozen that moved is let go
    for (const [A, ] of [...this.frozenThings]) if (A.destroyed || A.loc !== frozenLoc.get(A)) this.unfreezeAtom(A);
  }

  freezeAtom(A: Movable): boolean {
    if (this.immune.has(A) || globalFrozenAtoms.has(A) || A === this) return false;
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
    this.frozenThings.set(A, (A as Movable & { moveResist?: number }).moveResist ?? 0);
    (A as Movable & { moveResist?: number }).moveResist = Infinity;
    globalFrozenAtoms.set(A, this);
    frozenLoc.set(A, A.loc);
    // into_the_negative_zone(): the inverted colours of frozen time
    negativeColour.set(A, A.color);
    A.color = "#7f7f7f";
    return true;
  }
  unfreezeAtom(A: Movable) {
    if (A.throwing) A.throwing.paused = false;
    if (A instanceof Living) this.unfreezeMob(A);
    else if (A instanceof Projectile) A.paused = false;
    else if (A.isType("/obj/mecha")) (A as Movable & { completelyDisabled?: boolean }).completelyDisabled = false;
    // escape_the_negative_zone()
    A.color = negativeColour.get(A) ?? null;
    negativeColour.delete(A);
    (A as Movable & { moveResist?: number }).moveResist = this.frozenThings.get(A) ?? 0;
    this.frozenThings.delete(A);
    globalFrozenAtoms.delete(A);
    frozenLoc.delete(A);
  }
  freezeMob(L: Living) {
    this.frozenMobs.add(L);
    L.stun(20);
    // Stops them mid-path, even the stun immune
    (L as Living & { walkTo?(t: Atom | null): void }).walkTo?.(null);
    if (L instanceof SimpleAnimal) L.aiOff = true;
    if (L instanceof HostileAnimal) L.loseTarget();
  }
  unfreezeMob(L: Living) {
    L.stunnedUntil = Math.max(Date.now(), L.stunnedUntil - 2000);
    L.updateMobility();
    this.frozenMobs.delete(L);
    if (L instanceof SimpleAnimal) L.aiOff = false;
  }
  unfreezeAll() {
    for (const A of [...this.frozenThings.keys()]) this.unfreezeAtom(A);
  }

  override destroy() {
    SSfastprocess.processing.delete(this);
    this.unfreezeAll();
    // In reverse
    this.playSound("sound/magic/timeparadox2.ogg", 75, true);
    super.destroy();
  }
}
const frozenLoc = new WeakMap<Movable, Atom | null>();
const negativeColour = new WeakMap<Movable, string | null>();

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
