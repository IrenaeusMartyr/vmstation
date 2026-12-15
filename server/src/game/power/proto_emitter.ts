// The prototype emitter (power/singularity/emitter.dm): an emitter with a seat. Whoever is buckled in sees further and
// can take over the aiming.
import { dirTo } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { NODROP } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { ActionCheck, InnateAction } from "../action";
import { calculateProjectileAngleAndPixelOffsets } from "../combat/weapons";
import { Living } from "../mobs/living";
import { theName } from "../util";
import { Emitter } from "./engine";

const DEFAULT_VIEW_RANGE = 7;
const MOVE_SOUND = "sound/mecha/mechmove01.ogg";

export class PrototypeEmitter extends Emitter {
  override type = "/obj/machinery/power/emitter/prototype";
  override canBuckle = true;
  viewRange = 12;
  auto: ManualFiring | null = null;

  /** user_buckle_mob() */
  async buckleMob(M: Living, user: Mob): Promise<boolean> {
    if (!user.isType("/mob/living/carbon") || user.incapacitated() || this.buckledMobs.length || M.buckledTo) return false;
    const T = this.getTurf();
    if (!T || T.contents.some((A) => A.density && A !== this && A !== M)) return false;
    M.forceMove(T);
    M.buckledTo = this;
    this.buckledMobs.push(M);
    world.events.emit("movableBuckle", this, M);
    M.dir = this.dir;
    M.visibleMessage(M === user ? `<span class='notice'>${escapeHtml(M.name)} buckles themself to ${theName(this.name)}.</span>` : `<span class='warning'>${escapeHtml(user.name)} buckles ${escapeHtml(M.name)} to ${theName(this.name)}!</span>`);
    this.playSound(MOVE_SOUND, 50, true);
    M.pixelY = 14;
    this.layer = 4.1;
    M.client?.setViewRange(this.viewRange);
    this.auto ??= new ManualFiring(this);
    this.auto.grant(M);
    M.updateHud();
    return true;
  }
  /** unbuckle_mob() */
  unbuckle(M: Living) {
    if (M.buckledTo !== this) return;
    this.playSound(MOVE_SOUND, 50, true);
    this.manual = false;
    for (const I of [...M.held]) if (I instanceof TurretControl) I.qdel();
    M.pixelX = 0;
    M.pixelY = 0;
    M.client?.setViewRange(DEFAULT_VIEW_RANGE);
    this.auto?.remove(M);
    M.buckledTo = null;
    this.buckledMobs = this.buckledMobs.filter((x) => x !== M);
    M.updateHud();
  }
  async userUnbuckle(M: Living, user: Mob) {
    if (M.buckledTo !== this) return;
    this.unbuckle(M);
    M.unbuckledBy(this, user);
  }

  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Living) || !user.adjacent(this) || !user.adjacent(dropped)) return false;
    return this.buckleMob(dropped, user);
  }
  override attackHand(user: Mob) {
    const M = this.buckledMobs[0];
    if (M instanceof Living) {
      void this.userUnbuckle(M, user);
      return true;
    }
    return super.attackHand(user);
  }
  override destroy() {
    for (const M of [...this.buckledMobs]) if (M instanceof Living) this.unbuckle(M);
    this.auto?.destroy();
    this.auto = null;
    super.destroy();
  }
}

/** /datum/action/innate/protoemitter/firing: by hand, or on its own at the last target */
class ManualFiring extends InnateAction {
  override name = "Switch to Manual Firing";
  override desc = "The emitter will only fire on your command and at your designated target";
  override buttonIconState = "mech_zoom_on";
  override checkFlags: number = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Conscious;

  constructor(private readonly PE: PrototypeEmitter) {
    super();
  }

  override activate() {
    const U = this.owner;
    if (!U) return;
    this.PE.playSound(MOVE_SOUND, 50, true);
    if (this.PE.manual) {
      this.PE.manual = false;
      this.name = "Switch to Manual Firing";
      this.desc = "The emitter will only fire on your command and at your designated target";
      this.buttonIconState = "mech_zoom_on";
      for (const I of [...U.held]) if (I instanceof TurretControl) I.qdel();
    } else {
      this.name = "Switch to Automatic Firing";
      this.desc = "Emitters will switch to periodic firing at your last target";
      this.buttonIconState = "mech_zoom_off";
      this.PE.manual = true;
      // Both hands on the controls: whatever they hold is dropped, unless it can't be
      for (const I of [...U.held]) if (!I || U.dropItem(I)) U.putInHands(world.spawn<Item>("/obj/item/turret_control", null));
    }
    this.updateButtonIcon();
  }
}

/** Where the operator sits for each way the emitter faces: the emitter's layer, then their pixel offset */
const SEAT: Readonly<Record<number, readonly [layer: number, x: number, y: number]>> = {
  1: [3.9, 0, -14],
  5: [3.9, -8, -12],
  4: [4.1, -14, 0],
  6: [3.9, -8, 12],
  2: [4.1, 0, 14],
  10: [3.9, 8, 12],
  8: [4.1, 14, 0],
  9: [3.9, 8, -12],
};

/** /obj/item/turret_control: the controls, stuck in the operator's hands while they're firing it themselves */
export class TurretControl extends Item {
  override type = "/obj/item/turret_control";
  delay = 0;

  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    const E = user.buckledTo;
    if (!(E instanceof PrototypeEmitter)) return;
    const dir = dirTo(E.x, E.y, target.x, target.y);
    if (dir) E.dir = dir;
    user.dir = E.dir;
    const [layer, x, y] = SEAT[E.dir];
    E.layer = layer;
    user.pixelX = x;
    user.pixelY = y;
    E.lastProjectileParams = calculateProjectileAngleAndPixelOffsets(user, target, params ?? {});
    if (E.charge >= 10 && world.time > this.delay) {
      E.charge -= 10;
      E.fireBeam(user);
      this.delay = world.time + 10;
    } else if (E.charge < 10) this.playSound("sound/machines/buzz-sigh.ogg", 50, true);
  }
}

registerType("/obj/machinery/power/emitter/prototype", PrototypeEmitter);
registerType("/obj/item/turret_control", TurretControl);
