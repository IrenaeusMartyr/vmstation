// The curse mass (mining_mobs/curse_blob.dm): bound to one target, it drifts straight at them through everything,
// passes through and ignores everyone else, and fades when its target goes down, leaves its level or a minute passes
import { BulletAct } from "../../engine/atom";
import { dirTo } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { Projectile } from "../combat/weapons";
import type { Living } from "../mobs/living";
import type { SimpleAnimal } from "../mobs/simple";
import { AsteroidMob } from "./mobs";
import type { Slime } from "../mobs/slime";

/** /mob/living/simple_animal/hostile/asteroid/curseblob */
export class CurseBlob extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/curseblob";
  doingMoveLoop = false;
  setTarget: Living | null = null;

  override initialize() {
    super.initialize();
    this.addTimer(() => this.qdel(), 60000);
    this.playSound("sound/effects/curse1.ogg", 100, true, -1);
  }

  override destroy() {
    const fx = world.spawn("/obj/effect/temp_visual/dir_setting/curse/blob", this.loc);
    fx.dir = this.dir;
    this.doingMoveLoop = false;
    super.destroy();
  }

  /** Goto(): its own move loop at its target, whatever it's asked to go to */
  override goto(_target: Atom, delay: number, _minimumDistance: number) {
    this.moveLoop(delay);
  }

  /** move_loop(): a step straight at its target every so often, through anything, stopping short of the target's turf */
  moveLoop(delay: number) {
    if (this.doingMoveLoop) return;
    this.doingMoveLoop = true;
    if (this.checkForTarget()) return;
    const tick = () => {
      if (this.destroyed || !this.doingMoveLoop || !this.loc?.isTurf() || this.checkForTarget()) {
        this.doingMoveLoop = false;
        return;
      }
      const T = this.setTarget!;
      const stepTurf = (this.loc as Turf).getStep(dirTo(this.x, this.y, T.x, T.y));
      if (stepTurf !== T.getTurf()) this.forceMove(stepTurf as Turf);
      this.addTimer(tick, delay);
    };
    tick();
  }

  /** check_for_target(): gone when its target is, or down, or off its level */
  checkForTarget(): boolean {
    const T = this.setTarget;
    if (!T || T.destroyed || T.stat !== Stat.Conscious || this.z !== T.z) {
      this.qdel();
      return true;
    }
    return false;
  }

  /** GiveTarget(): only ever its own target */
  override giveTarget(_newTarget: Atom | null): boolean {
    if (this.checkForTarget()) return false;
    const r = super.giveTarget(this.setTarget);
    this.goto(this.target!, this.moveToDelay, 0);
    return r;
  }

  /** LoseTarget(): it can't lose its target */
  override loseTarget() {
    this.checkForTarget();
  }

  /** CanPass(): if it's not its target, it passes right through */
  override canPass(mover: Movable, _target?: Turf, _from?: Turf | null): boolean {
    if (mover === this.setTarget) return false;
    if (mover instanceof Projectile && mover.firer === this.setTarget) return false;
    return true;
  }

  // If it's not its target, it ignores it
  override attackHand(user: Mob): boolean {
    return user === this.setTarget ? super.attackHand(user) : false;
  }
  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    return user === this.setTarget ? super.attackHulk(user, doesAttackAnimation) : false;
  }
  override attackPaw(user: Mob): boolean {
    return user === this.setTarget ? super.attackPaw(user) : false;
  }
  override attackAlien(user: Mob) {
    if (user === this.setTarget) super.attackAlien(user);
  }
  override attackLarva(user: Mob) {
    if (user === this.setTarget) super.attackLarva(user);
  }
  override attackAnimal(user: SimpleAnimal): boolean {
    return user === this.setTarget ? super.attackAnimal(user) : false;
  }
  override attackSlime(user: Slime): boolean {
    return user === this.setTarget ? super.attackSlime(user) : false;
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (P.firer !== this.setTarget) return false;
    return super.bulletAct(P, defZone);
  }
  override attackedBy(I: Item, L: Mob) {
    if (L !== this.setTarget) return;
    super.attackedBy(I, L);
  }
}

registerType("/mob/living/simple_animal/hostile/asteroid/curseblob", CurseBlob);
