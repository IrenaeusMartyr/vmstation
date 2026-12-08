// The jousting component (datums/components/jousting.dm), on spears: whoever holds it, riding a mob, builds up a
// charge for every tile they move in one direction, lost when they turn or stop for two tenths of a second. Hitting
// someone just ahead with two or more tiles of charge does extra damage and may knock them down, or off what they ride
import { escapeHtml as e } from "../../engine/atom";
import { deltimer, type TimerId } from "../../engine/datum";
import { onItemAttack, type Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { unbuckleRider } from "../mobs/carrying";
import { prob } from "../util";

/** /datum/component/jousting */
export class Jousting {
  currentDirection = 0;
  maxTileCharge = 5;
  /** tiles before this code gets into effect */
  minTileCharge = 2;
  currentTileCharge = 0;
  /** deciseconds */
  movementResetTolerance = 2;
  unmountedDamageBoostPerTile = 0;
  unmountedKnockdownChancePerTile = 0;
  unmountedKnockdownTime = 0;
  mountedDamageBoostPerTile = 2;
  mountedKnockdownChancePerTile = 20;
  mountedKnockdownTime = 20;
  /** whether this only works if the attacker is riding a mob, rather than anything they can buckle to */
  requiresMobRiding = true;
  /** kinda defeats the point of jousting if you're not mounted but whatever */
  requiresMount = true;
  currentHolder: Mob | null = null;
  currentTimerid: TimerId | null = null;

  constructor(readonly parent: Item) {}

  onEquip(user: Mob) {
    holders.set(user, this);
    this.currentHolder = user;
  }

  onDrop(user: Mob) {
    if (holders.get(user) === this) holders.delete(user);
    this.currentHolder = null;
    this.currentDirection = 0;
    this.currentTileCharge = 0;
  }

  private unmounted(user: Mob): boolean {
    return this.requiresMount && ((this.requiresMobRiding && !(user.buckledTo instanceof Mob)) || !user.buckledTo);
  }

  onAttack(target: Mob, user: Mob) {
    if (user !== this.currentHolder) return;
    const current = this.currentTileCharge;
    const I = this.parent;
    // we don't need the reference of what they're buckled to, just whether they are
    const targetBuckled = !!target.buckledTo;
    if (this.unmounted(user) || !this.currentDirection || this.currentTileCharge < this.minTileCharge) return;
    const targetTurf = user.getTurf()?.getStep(this.currentDirection);
    const T = target.getTurf();
    if (!targetTurf || !T || T.z !== targetTurf.z || Math.max(Math.abs(T.x - targetTurf.x), Math.abs(T.y - targetTurf.y)) > 1) return;
    const knockdownChance = (targetBuckled ? this.mountedKnockdownChancePerTile : this.unmountedKnockdownChancePerTile) * current;
    const knockdownTime = targetBuckled ? this.mountedKnockdownTime : this.unmountedKnockdownTime;
    const damage = (targetBuckled ? this.mountedDamageBoostPerTile : this.unmountedDamageBoostPerTile) * current;
    const sharp = !!I.sharpness;
    let msg = "";
    if (damage) {
      msg += `${e(user.name)} ${sharp ? "impales" : "slams into"} ${e(target.name)} ${sharp ? "on" : "with"} their ${e(I.name)}`;
      if (target instanceof Living) target.applyDamage(damage, "brute", user.zoneSelected, 0);
    }
    if (prob(knockdownChance)) {
      msg += ` and knocks ${e(target.name)} ${targetBuckled ? `off of ${e(target.buckledTo!.name)}` : "down"}`;
      if (targetBuckled) unbuckleMob(target.buckledTo!, target);
      if (target instanceof Living) target.paralyze(knockdownTime);
    }
    if (msg.length) user.visibleMessage(`<span class='danger'>${msg}!</span>`);
  }

  mobMove(dir: number) {
    if (!this.currentHolder || this.unmounted(this.currentHolder)) return;
    if (dir !== this.currentDirection) {
      this.currentTileCharge = 0;
      this.currentDirection = dir;
    }
    if (this.currentTileCharge < this.maxTileCharge) this.currentTileCharge++;
    deltimer(this.currentTimerid);
    this.currentTimerid = this.parent.addTimer(() => this.resetCharge(), this.movementResetTolerance);
  }

  resetCharge() {
    this.currentTileCharge = 0;
  }
}

/** unbuckle_mob(): a rider comes off a mob through the riding code, off anything else through its own unbuckling */
function unbuckleMob(seat: Movable, M: Mob) {
  if (seat instanceof Living && M instanceof Living) unbuckleRider(seat, M);
  else (seat as Movable & { unbuckle?(m: Mob): void }).unbuckle?.(M);
}

const components = new WeakMap<Item, Jousting>();
/** The holder whose moves are registered to each component (RegisterSignal(user, COMSIG_MOVABLE_MOVED), overriding) */
const holders = new WeakMap<Mob, Jousting>();

/** AddComponent(/datum/component/jousting) */
export function addJousting(parent: Item): Jousting {
  const J = new Jousting(parent);
  components.set(parent, J);
  return J;
}
export const getJousting = (parent: Item): Jousting | null => components.get(parent) ?? null;

onItemAttack((item, target, user) => {
  components.get(item)?.onAttack(target, user);
  return false;
});

world.events.on("movableMoved", (AM: Movable, dir: number) => {
  if (AM instanceof Mob) holders.get(AM)?.mobMove(dir);
});
