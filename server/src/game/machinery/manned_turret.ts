// Manned turrets (structures/manned_turret.dm): whoever is buckled in holds the controls in both hands, sees further,
// and fires long volleys that follow the mouse
import { dirTo } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { CLICK_CD_MELEE, NODROP, type Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { PROCESS_KILL } from "../../controllers/master";
import { SSfastprocess } from "../../controllers/subsystems";
import { calculateProjectileAngleAndPixelOffsets, type Projectile } from "../combat/weapons";
import { addFingerprint } from "../forensics";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { rand } from "../util";
import { Machinery } from "./machinery";

const DEFAULT_VIEW_RANGE = 7;
const MOVE_SOUND = "sound/mecha/mechmove01.ogg";
const ABOVE_MOB_LAYER = 4.1;
const BELOW_MOB_LAYER = 3.7;

/** Where the gunner sits for each way the turret faces: the turret's layer, then their pixel offset */
const SEAT: Readonly<Record<number, readonly [layer: number, x: number, y: number]>> = {
  1: [BELOW_MOB_LAYER, 0, -14],
  5: [BELOW_MOB_LAYER, -8, -4],
  4: [ABOVE_MOB_LAYER, -14, 0],
  6: [BELOW_MOB_LAYER, -8, 4],
  2: [ABOVE_MOB_LAYER, 0, 14],
  10: [BELOW_MOB_LAYER, 8, 4],
  8: [ABOVE_MOB_LAYER, 14, 0],
  9: [BELOW_MOB_LAYER, 8, -4],
};

export class MannedTurret extends Machinery {
  override type = "/obj/machinery/manned_turret";
  viewRange = 10;
  /** world.time before which it won't start another volley */
  cooldown = 0;
  projectileType = "/obj/item/projectile/bullet/manned_turret";
  rateOfFire = 1;
  numberOfShots = 40;
  cooldownDuration = 9000;
  target: Atom | null = null;
  targetTurf: Turf | null = null;
  warned = false;
  /** The angle to the mouse, and its place on the tile */
  aim: [angle: number, pX: number, pY: number] = [0, 16, 16];

  override destroy() {
    this.target = null;
    this.targetTurf = null;
    super.destroy();
  }
  override unbuckleMob(M: Mob, force = false): Mob | null {
    this.playSound(MOVE_SOUND, 50, true);
    for (const I of [...M.held]) if (I instanceof GunControl) I.qdel();
    M.pixelX = 0;
    M.pixelY = 0;
    M.client?.setViewRange(DEFAULT_VIEW_RANGE);
    this.anchored = false;
    SSfastprocess.processing.delete(this);
    return super.unbuckleMob(M, force);
  }
  override userBuckleMob(M: Mob, user: Mob): boolean {
    const T = this.getTurf();
    if (!T || user.incapacitated() || !(user instanceof Carbon)) return false;
    M.forceMove(T);
    if (!super.userBuckleMob(M, user)) return false;
    // Both hands on the controls: whatever they hold is dropped, unless it can't be
    for (const I of [...M.held]) if (!I || M.dropItem(I)) M.putInHands(world.spawn<GunControl>("/obj/item/gun_control", this));
    M.pixelY = 14;
    this.layer = ABOVE_MOB_LAYER;
    this.dir = 2;
    this.playSound(MOVE_SOUND, 50, true);
    this.anchored = true;
    M.client?.setViewRange(this.viewRange);
    SSfastprocess.processing.add(this);
    return true;
  }
  override process() {
    return this.updatePositioning() ? undefined : PROCESS_KILL;
  }
  /** update_positioning(): it turns towards the mouse, as far as the client has said where that is */
  private updatePositioning(): boolean {
    const controller = this.buckledMobs[0];
    if (!(controller instanceof Living)) return false;
    const C = controller.client, T = C?.mouseObject?.getTurf();
    if (C && T) {
      this.directionTrack(controller, T);
      this.aim = calculateProjectileAngleAndPixelOffsets(controller, T, C.mouseParams ?? {});
    }
    return true;
  }
  /** direction_track() */
  directionTrack(user: Mob, targeted: Atom) {
    if (user.incapacitated()) return;
    const T = targeted.getTurf();
    const dir = T ? dirTo(this.x, this.y, T.x, T.y) : 0;
    if (dir) this.dir = dir;
    user.dir = this.dir;
    [this.layer, user.pixelX, user.pixelY] = SEAT[this.dir];
  }
  /** checkfire(): a volley, or the sear clicking once for anyone still firing after the last one */
  checkFire(targeted: Atom, user: Mob) {
    this.target = targeted;
    if (targeted === user || user.incapacitated() || targeted === this.getTurf()) return;
    if (world.time >= this.cooldown) {
      this.cooldown = world.time + this.cooldownDuration;
      this.warned = false;
      this.volley(user);
    } else if (!this.warned && world.time > this.cooldown - this.cooldownDuration + this.rateOfFire * this.numberOfShots) {
      this.warned = true;
      this.playSound("sound/weapons/sear.ogg", 100, true);
    }
  }
  private volley(user: Mob) {
    this.targetTurf = this.target?.getTurf() ?? null;
    for (let i = 1; i <= this.numberOfShots; i++) this.addTimer(() => this.fireHelper(user), i * this.rateOfFire);
  }
  protected fireHelper(user: Mob) {
    if (user.incapacitated() || !this.buckledMobs.includes(user)) return;
    this.updatePositioning();
    const from = this.getTurf();
    if (!this.target || this.target.destroyed) this.target = this.targetTurf;
    const at = this.target?.getTurf();
    if (!from || !at) return;
    const P = world.spawn<Projectile>(this.projectileType, from);
    P.starting = from;
    P.firer = user;
    P.original = this.target;
    this.playSound("sound/weapons/gunshot_smg.ogg", 75, true);
    P.xo = at.x - from.x;
    P.yo = at.y - from.y;
    P.setAngle(this.aim[0] + rand(-9, 9));
    P.pX = this.aim[1];
    P.pY = this.aim[2];
    P.fire();
  }
}
registerType("/obj/machinery/manned_turret", MannedTurret);

/** /obj/machinery/manned_turret/ultimate: the Infinity Gun, which never overheats */
export class InfinityGun extends MannedTurret {
  override type = "/obj/machinery/manned_turret/ultimate";
  override checkFire(targeted: Atom, user: Mob) {
    this.target = targeted;
    if (targeted === user || targeted === this.getTurf()) return;
    this.targetTurf = targeted.getTurf();
    this.fireHelper(user);
  }
}
registerType("/obj/machinery/manned_turret/ultimate", InfinityGun);

/** /obj/item/gun_control: the controls, stuck in both hands of the gunner. Holding the mouse button keeps firing */
export class GunControl extends Item {
  override type = "/obj/item/gun_control";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
    if (!(this.loc instanceof MannedTurret)) this.qdel();
  }
  override canItemAutoclick(): number {
    return 1;
  }
  override attackObj(O: Obj, user: Mob) {
    user.changeNextMove(CLICK_CD_MELEE);
    O.attackedBy(this, user);
  }
  override attack(M: Mob, user: Mob) {
    if (!(M instanceof Living)) return;
    M.lastAttacker = user.userkey;
    M.attackedBy(this, user);
    addFingerprint(this, user);
  }
  override afterAttack(targeted: Atom, user: Mob, _proximity: boolean, params?: Record<string, unknown>) {
    const E = user.buckledTo;
    if (!(E instanceof MannedTurret)) return;
    E.aim = calculateProjectileAngleAndPixelOffsets(user, targeted, params ?? {});
    E.directionTrack(user, targeted);
    E.checkFire(targeted, user);
  }
}
registerType("/obj/item/gun_control", GunControl);
