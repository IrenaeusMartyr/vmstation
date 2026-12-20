// Vehicles, from modules/vehicles and datums/components/riding.dm. Ridden vehicles are buckled onto: a key goes in
// the ignition (or, for the lava boat, an oar in your hand), the riding datum sets the speed, the rider's offsets
// and the layers by direction. Sealed vehicles (cars, the clown car) are climbed into; the driver steers from inside.
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { gameOptions } from "../gamemodes/game_options";
import type { ArmorType } from "../../engine/obj";
import { cleaningElementClean } from "../effects/cleaning";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { Mob, Stat, NODROP } from "../../engine/mob";
import { distance, Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars } from "../../engine/typetree";
import { Obj } from "../../engine/obj";
import { Stack } from "../items/items";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { hasGravity } from "../power/gravity";
import { explosion } from "../explosion";
import { REAGENTS, Reagents } from "../reagents/holder";
import { cloud } from "../reagents/special";
import { FoamSpread } from "../effects/foam";
import { ChemSmokeSpread } from "../effects/smoke";
import { SSobj } from "../../controllers/subsystems";
import { prob, pick, rand } from "../util";
import { addSimpleRotation } from "../components/simple_rotation";
import { canRotateChair } from "../objects/chairs";

export const VEHICLE_CONTROL_PERMISSION = 1;
export const VEHICLE_CONTROL_DRIVE = 2;
/** can't leave the vehicle on their own; they have to resist */
export const VEHICLE_CONTROL_KIDNAPPED = 4;
/** CONFIG_GET(string/default_view) */
const DEFAULT_VIEW_RANGE = 7;
const OBJ_LAYER = 3;
const BELOW_MOB_LAYER = 3.7;
const LYING_MOB_LAYER = 3.8;
const ABOVE_MOB_LAYER = 4.1;
const FLY_LAYER = 5;
const CARDINALS = [1, 2, 4, 8];
const DIRS: Record<number, string> = { 1: "north", 2: "south", 4: "east", 8: "west" };
type Offsets = Partial<Record<"north" | "south" | "east" | "west", number[]>>;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

function legsOf(m: Mob) {
  return m instanceof Human ? ["l_leg", "r_leg"].filter((l) => !m.missingLimbs.has(l)).length : 2;
}
function armsOf(m: Mob) {
  return m instanceof Human ? ["l_arm", "r_arm"].filter((l) => !m.missingLimbs.has(l)).length : 2;
}
function edgeTarget(from: Atom, dir: number) {
  const t = from.getTurf();
  const lvl = t ? world.level(t.z) : null;
  if (!t || !lvl) return null;
  let x = t.x, y = t.y;
  if (dir & 1) y = lvl.height;
  if (dir & 2) y = 1;
  if (dir & 4) x = lvl.width;
  if (dir & 8) x = 1;
  return world.turfAt(x, y, t.z);
}

export class Vehicle extends Obj {
  override type = "/obj/vehicle";
  override anchored = false;
  override density = true;
  /** mob -> control flags */
  occupants = new Map<Mob, number>();
  maxOccupants = 1;
  maxDrivers = 1;
  movedelay = 200;
  insertedKey: Item | null = null;
  /** can subtypes of the key work? */
  keyTypeExact = true;
  /** if false the vehicle can't drive */
  canmove = true;
  /** bumping a door makes the occupants bump it, so it opens */
  emulateDoorBumps = true;
  messageCooldown = 0;
  /** are_legs_exposed: whether a rider's legs can get caught in a beartrap */
  areLegsExposed = false;

  // ---- the riding datum ----
  vehicleMoveDelay = 200;
  lastVehicleMove = 0;
  lastMoveDiagonal = false;
  /** a key held in hand rather than put in the ignition (the lava boat's oar) */
  heldKeyType: string | null = null;
  ridingOffsets: Record<string, Offsets> = {};
  dirLayers: Record<number, number | null> = {};
  dirOffsets: Record<number, [number, number]> = {};
  allowedTurfs: string[] | null = null;
  overrideAllowSpacemove = false;
  driveVerb = "drive";

  /** controller actions by flag, and passenger actions: [id, name, icon state, use] */
  actionsFor(_flag: number): [string, string, string, (m: Mob) => void][] {
    return [];
  }
  passengerActions(): [string, string, string, (m: Mob) => void][] {
    return [];
  }

  keyType(): string | null {
    return pathOf(initial(this.type, "keyType"));
  }
  isKey(i: Item | null) {
    const k = this.keyType();
    if (!i || !k) return false;
    return this.keyTypeExact ? i.type === k : i.isType(k);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const pct = (this.objIntegrity / this.maxIntegrity) * 100;
    if (pct < 25) l.push("<span class='warning'>It's falling apart!</span>");
    else if (pct < 50) l.push("It appears heavily damaged.");
    else if (pct < 100) l.push("It looks slightly damaged.");
    return l;
  }

  // ---- occupants and control ----
  isOccupant(m: Mob) {
    return this.occupants.has(m);
  }
  isDriver(m: Mob) {
    return ((this.occupants.get(m) ?? 0) & VEHICLE_CONTROL_DRIVE) !== 0;
  }
  controllersWith(flag: number) {
    return [...this.occupants].filter(([, f]) => f & flag).map(([m]) => m);
  }
  drivers() {
    return this.controllersWith(VEHICLE_CONTROL_DRIVE);
  }
  addOccupant(m: Mob, flags = 0) {
    if (this.occupants.has(m)) return false;
    this.occupants.set(m, 0);
    if (flags) this.addControlFlags(m, flags);
    this.autoAssignFlags(m);
    for (const [id, name, state, use] of this.passengerActions()) m.addAction({ id: `vehicle_${this.id}_${id}`, name, icon: "icons/mob/actions/actions_vehicle", state, use });
    this.afterAddOccupant(m);
    return true;
  }
  afterAddOccupant(_m: Mob) {}
  /** auto_assign_occupant_flags(): the first in drives */
  autoAssignFlags(m: Mob) {
    if (this.drivers().length < this.maxDrivers && !this.occupants.get(m)) this.addControlFlags(m, VEHICLE_CONTROL_DRIVE | VEHICLE_CONTROL_PERMISSION);
  }
  addControlFlags(m: Mob, flags: number) {
    this.occupants.set(m, (this.occupants.get(m) ?? 0) | flags);
    for (const f of [1, 2, 4]) if (flags & f) for (const [id, name, state, use] of this.actionsFor(f)) m.addAction({ id: `vehicle_${this.id}_${id}`, name, icon: "icons/mob/actions/actions_vehicle", state, use });
  }
  removeOccupant(m: Mob) {
    if (!this.occupants.has(m)) return false;
    for (const f of [1, 2, 4]) for (const [id] of this.actionsFor(f)) m.removeAction(`vehicle_${this.id}_${id}`);
    for (const [id] of this.passengerActions()) m.removeAction(`vehicle_${this.id}_${id}`);
    this.occupants.delete(m);
    this.afterRemoveOccupant(m);
    return true;
  }
  afterRemoveOccupant(_m: Mob) {}

  // ---- movement (riding.dm handle_ride) ----
  turfCheck(next: Turf, current: Turf) {
    if (!this.allowedTurfs) return true;
    const ok = (t: Turf) => this.allowedTurfs!.some((p) => t.isType(p));
    // one step off a valid turf is allowed, but no more
    return ok(next) || ok(current);
  }
  handleRide(user: Mob, dir: number) {
    if (user.incapacitated()) {
      this.addTimer(() => this.unbuckleMob(user), 0);
      return;
    }
    const now = world.time;
    if (now < this.lastVehicleMove + (this.lastMoveDiagonal ? 2 : 1) * this.vehicleMoveDelay) return;
    this.lastVehicleMove = now;
    if (this.heldKeyType && !user.held.some((h) => h?.isType(this.heldKeyType!))) {
      user.toChat(`<span class='warning'>You'll need the keys in one of your hands to ${this.driveVerb} ${e(this.name)}.</span>`);
      return;
    }
    const current = this.getTurf();
    const next = current?.getStep(dir);
    if (!current || !next) return;
    if (!this.turfCheck(next, current)) return user.toChat(`<span class='warning'>Your ${e(this.name)} can not go onto ${e(next.name)}!</span>`);
    if (!(this.overrideAllowSpacemove || hasGravity(current)) || !this.loc?.isTurf()) return;
    this.vehicleStep(dir);
    this.lastMoveDiagonal = (dir & (dir - 1)) !== 0 && this.getTurf() === next;
    this.handleLayer();
    this.handleOffsets();
  }
  vehicleStep(dir: number) {
    const anchored = this.anchored;
    this.anchored = false;
    this.glideMs = Math.max(50, this.vehicleMoveDelay);
    const moved = this.step(dir);
    this.anchored = anchored;
    this.dir = dir;
    if (moved) this.afterVehicleMove(dir);
    return moved;
  }
  afterVehicleMove(_dir: number) {}
  /**
   * handle_vehicle_layer(): a direction set to null keeps the default, since only a true value overrides it. The
   * original's defaults put a vehicle over its rider facing south, east or west; here a vehicle that doesn't set its
   * own layers (the janicart, the secway, the bicycle, the lava boat) stays under whoever rides it
   */
  handleLayer() {
    const defaults: Record<number, number> = { 1: OBJ_LAYER, 2: OBJ_LAYER, 4: OBJ_LAYER, 8: OBJ_LAYER };
    let l: number | null | undefined = defaults[this.dir];
    if (this.dirLayers[this.dir]) l = this.dirLayers[this.dir];
    if (l != null) this.layer = l;
  }
  /** handle_vehicle_offsets(): where the riders sit, and where the vehicle is drawn */
  handleOffsets() {
    const d = DIRS[this.dir] as keyof Offsets;
    this.buckledMobs.forEach((m, i) => {
      const offsets = this.ridingOffsets[String(i + 1)] ?? this.ridingOffsets.ALL ?? { north: [0, 0], south: [0, 0], east: [0, 0], west: [0, 0] };
      m.dir = this.riderDir(i + 1);
      // A direction the offsets leave out leaves the rider where they are
      const o = offsets[d];
      if (!o) return;
      m.pixelX = o[0] ?? 0;
      if (o.length >= 2) m.pixelY = o[1];
      if (o.length === 3) m.layer = o[2];
    });
    const v = this.dirOffsets[this.dir];
    this.pixelX = v ? v[0] : 0;
    this.pixelY = v ? v[1] : 0;
  }

  /** get_rider_dir(): riders face the way the vehicle does */
  riderDir(_passIndex: number): number {
    return this.dir;
  }

  /** vehicle_moved(): however it was moved, the riders and layers follow its direction */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (!this.buckledMobs.length) return;
    this.handleOffsets();
    this.handleLayer();
  }

  override bump(thing: Atom): boolean {
    const thrown = super.bump(thing);
    if (this.emulateDoorBumps && thing.isType("/obj/machinery/door")) for (const m of [...this.occupants.keys()]) thing.bumpedBy(m);
    return thrown;
  }

  /** Mob.relayMove calls this for a buckled rider */
  drive(rider: Mob, dir: number): boolean {
    if (this.isDriver(rider)) this.driverMove(rider, dir);
    return true;
  }
  driverMove(user: Mob, dir: number): boolean {
    if (this.keyType() && !this.isKey(this.insertedKey)) {
      user.toChat(`<span class='warning'>${e(this.name)} has no key inserted!</span>`);
      return false;
    }
    if (!this.canmove) return false;
    this.handleRide(user, dir);
    return true;
  }
}

/** Vehicles you buckle onto */
export class RiddenVehicle extends Vehicle {
  override type = "/obj/vehicle/ridden";
  legsRequired = 2;
  armsRequired = 1;
  fallOffIfMissingArms = false;
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.keyType()) l.push(this.insertedKey ? `<span class='notice'>Alt-click ${e(this.name)} to remove the key.</span>` : "<span class='notice'>Put a key inside it by clicking it with the key.</span>");
    return l;
  }
  override buckleMob(M: Mob, force = false, checkLoc = true, user: Mob | null = null): boolean {
    if (!force && this.occupants.size >= this.maxOccupants) return false;
    if (!super.buckleMob(M, force, checkLoc, user)) return false;
    this.handleOffsets();
    return true;
  }
  /** user_buckle_mob(): whoever gets on only has to be next to it */
  override userBuckleMob(M: Mob, user: Mob): boolean {
    return distance(M, this) <= 1 && super.userBuckleMob(M, user, false);
  }
  override postBuckleMob(M: Mob) {
    this.addOccupant(M);
  }
  override postUnbuckleMob(M: Mob) {
    // restore_position()
    M.pixelX = 0;
    M.pixelY = 0;
    M.client?.setViewRange(DEFAULT_VIEW_RANGE);
    this.removeOccupant(M);
    // Not in the original, where it keeps its riding layer: left empty, it no longer covers whoever walks over it
    if (!this.buckledMobs.length) this.layer = Number(initial(this.type, "layer") ?? OBJ_LAYER);
  }
  override async attackBy(item: Item, user: Mob) {
    if (this.keyType() && !this.isKey(this.insertedKey) && this.isKey(item)) {
      if (!user.transferItemTo(item, this)) return user.toChat(`<span class='warning'>${e(item.name)} seems to be stuck to your hand!</span>`), true;
      user.toChat(`<span class='notice'>You insert ${e(item.name)} into ${e(this.name)}.</span>`);
      this.insertedKey?.forceMove(this.getTurf());
      this.insertedKey = item;
      return true;
    }
    return super.attackBy(item, user);
  }
  override altClick(user: Mob) {
    if (!this.insertedKey || !user.adjacent(this) || user.incapacitated()) return false;
    if (!this.isOccupant(user)) return user.toChat(`<span class='warning'>You must be riding the ${e(this.name)} to remove ${e(this.name)}'s key!</span>`), true;
    user.toChat(`<span class='notice'>You remove ${e(this.insertedKey.name)} from ${e(this.name)}.</span>`);
    const k = this.insertedKey;
    this.insertedKey = null;
    k.forceMove(this.getTurf());
    user.putInHands(k);
    return true;
  }
  override driverMove(user: Mob, dir: number) {
    const cooldown = (msg: string) => {
      if (this.messageCooldown < world.time) {
        user.toChat(msg);
        this.messageCooldown = world.time + 5000;
      }
      return false;
    };
    if (this.keyType() && !this.isKey(this.insertedKey)) return cooldown(`<span class='warning'>${e(this.name)} has no key inserted!</span>`);
    const legs = legsOf(user);
    if (this.legsRequired && legs < this.legsRequired) return cooldown(`<span class='warning'>You can't seem to manage that with${legs ? ` your leg${legs > 1 ? "s" : ""}` : "out legs"}...</span>`);
    const arms = armsOf(user);
    if (this.armsRequired && arms < this.armsRequired) {
      if (this.fallOffIfMissingArms) {
        this.unbuckleMob(user, true);
        user.visibleMessage(`<span class='danger'>${e(user.name)} falls off ${e(this.name)}.</span>`, `<span class='danger'>You fall off ${e(this.name)} while trying to operate it without ${this.armsRequired ? "both arms" : "an arm"}!</span>`);
        (user as Living).stun?.(3000);
        return false;
      }
      return cooldown(`<span class='warning'>You can't seem to manage that with${arms ? ` your arm${arms > 1 ? "s" : ""}` : "out arms"}...</span>`);
    }
    if (!this.canmove) return false;
    this.handleRide(user, dir);
    return true;
  }
}

// ---- the ATV and the secway: weld them back together, they smoke when broken and explode when destroyed ----
abstract class SturdyRide extends RiddenVehicle {
  riderShotChance = 50;
  override initialize() {
    super.initialize();
    this.vehicleMoveDelay = 150;
    this.ridingOffsets.ALL = { north: [0, 4], south: [0, 4], east: [0, 4], west: [0, 4] };
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("welder") && user.intent !== "harm") {
      if (this.objIntegrity < this.maxIntegrity && (await item.useTool(this, user, 0, 50, 1))) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} repairs some damage to ${e(this.name)}.</span>`, `<span class='notice'>You repair some damage to ${e(this.name)}.</span>`);
        this.objIntegrity += Math.min(10, this.maxIntegrity - this.objIntegrity);
        if (this.objIntegrity === this.maxIntegrity) user.toChat("<span class='notice'>It looks to be fully repaired now.</span>");
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override objBreak() {
    SSobj.processing.add(this);
  }
  process() {
    if (this.objIntegrity >= this.integrityFailure || this.destroyed) return SSobj.processing.delete(this);
    if (prob(20)) return;
    const t = this.getTurf();
    if (t) cloud(t, 0, "/obj/effect/particle_effect/smoke", 2);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (prob(this.riderShotChance) && this.buckledMobs.length) {
      for (const M of [...this.buckledMobs]) if (M.isType("/mob")) M.bulletAct(P);
      // TRUE, which the projectile reads as BULLET_ACT_HIT's neighbour: anything but a pierce or a turf ends it
      return BulletAct.Hit;
    }
    return super.bulletAct(P, defZone);
  }
  override objDestruction(damageFlag: ArmorType | null) {
    explosion(this, -1, 0, 2, 4, true, false, 3);
    super.objDestruction(damageFlag);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}
export class ATV extends SturdyRide {
  override type = "/obj/vehicle/ridden/atv";
  turret: Movable | null = null;
  override initialize() {
    super.initialize();
    this.dirLayers = { 2: ABOVE_MOB_LAYER, 1: OBJ_LAYER, 4: OBJ_LAYER, 8: OBJ_LAYER };
    if (this.type === "/obj/vehicle/ridden/atv/turret") {
      this.turret = world.spawn<Movable>("/obj/machinery/porta_turret/syndicate/vehicle_turret", this.getTurf());
      (this.turret as Movable & { base?: Atom }).base = this;
    }
  }
  override buildOverlays(): Overlay[] {
    // the atvcover, over the rider
    return this.buckledMobs.length ? [{ icon: this.icon, state: "atvcover", over: ABOVE_MOB_LAYER }] : [];
  }
  override postBuckleMob(M: Mob) {
    this.updateIcon();
    super.postBuckleMob(M);
  }
  override postUnbuckleMob(M: Mob) {
    this.updateIcon();
    super.postUnbuckleMob(M);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    const t = this.turret;
    if (!t || t.destroyed) return;
    t.forceMove(this.getTurf());
    const pos: Record<number, [number, number, number]> = { 1: [0, 4, ABOVE_MOB_LAYER], 4: [-12, 4, OBJ_LAYER], 2: [0, 4, OBJ_LAYER], 8: [12, 4, OBJ_LAYER] };
    const p = pos[this.dir];
    if (p) [t.pixelX, t.pixelY, t.layer] = p;
  }
}
export class Secway extends SturdyRide {
  override type = "/obj/vehicle/ridden/secway";
  override riderShotChance = 60;
}

/** The bicycle: keep away from electricity */
export class Bicycle extends RiddenVehicle {
  override type = "/obj/vehicle/ridden/bicycle";
  override fallOffIfMissingArms = true;
  override initialize() {
    super.initialize();
    this.ridingOffsets.ALL = { north: [0, 4], south: [0, 4], east: [0, 4], west: [0, 4] };
    this.vehicleMoveDelay = 0;
  }
  /** tesla_act(): fried, everyone off, and gone */
  override teslaAct() {
    this.name = "fried bicycle";
    this.desc = "Well spent.";
    this.color = "#3f1704";
    this.canBuckle = false;
    this.unbuckleAllMobs(true);
    this.qdel();
  }
}

// ---- scooters, skateboards and wheely-heels ----
export class Scooter extends RiddenVehicle {
  override type = "/obj/vehicle/ridden/scooter";
  override fallOffIfMissingArms = true;
  override initialize() {
    super.initialize();
    this.ridingOffsets.ALL = { north: [0], south: [-2], east: [0], west: [2] };
  }
  override buckleMob(M: Mob, force = false, checkLoc = true, user: Mob | null = null): boolean {
    if (legsOf(M) < this.legsRequired && armsOf(M) < this.armsRequired) return M.toChat(`<span class='warning'>You don't think it'd be a good idea trying to ride ${e(this.name)}...</span>`), false;
    return super.buckleMob(M, force, checkLoc, user);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    for (const m of this.buckledMobs) m.pixelY = legsOf(m as Mob) > 0 ? 5 : -4;
  }
  /** a wrench takes the handlebars off: back to a skateboard */
  override async wrenchAct(user: Mob, tool: Item) {
    user.toChat("<span class='notice'>You begin to remove the handlebars...</span>");
    if (!(await tool.useTool(this, user, 4000, 50))) return true;
    const s = world.spawn<Skateboard>("/obj/vehicle/ridden/scooter/skateboard", this.getTurf());
    world.spawn("/obj/item/stack/rods", this.getTurf(), { amount: 2 });
    user.toChat(`<span class='notice'>You remove the handlebars from ${e(this.name)}.</span>`);
    const rider = this.buckledMobs[0] as Mob | undefined;
    if (rider) {
      this.unbuckleMob(rider);
      s.buckleMob(rider);
    }
    this.qdel();
    return true;
  }
  /** crashing into something dense sends the rider flying */
  crash(a: Atom, paralyze: number, stamina: number, brain: number) {
    const h = this.buckledMobs[0] as Living | undefined;
    if (!a.density || !h) return;
    const target = edgeTarget(h, pick(CARDINALS));
    this.unbuckleMob(h);
    if (target) h.throwAt(target, 4, 3, this);
    h.paralyze(paralyze);
    h.adjustStaminaLoss(stamina);
    const head = h instanceof Human ? h.slots.head : null;
    if (!head || !(head.isType("/obj/item/clothing/head/helmet") || head.isType("/obj/item/clothing/head/hardhat"))) h.adjustOrganLoss("brain", brain);
    this.visibleMessage(`<span class='danger'>${e(this.name)} crashes into ${e(a.name)}, sending ${e(h.name)} flying!</span>`);
    this.playSound("sound/effects/bang.ogg", 50, true);
  }
}

export class Skateboard extends Scooter {
  override type = "/obj/vehicle/ridden/scooter/skateboard";
  override density = false;
  override armsRequired = 0;
  override fallOffIfMissingArms = false;
  adjustedSpeed = false;
  override initialize() {
    super.initialize();
    this.vehicleMoveDelay = 150;
    this.dirLayers = { 2: ABOVE_MOB_LAYER, 1: OBJ_LAYER, 4: OBJ_LAYER, 8: OBJ_LAYER };
  }
  /** non-dense, but two skateboarders still collide */
  override postBuckleMob(M: Mob) {
    this.density = true;
    super.postBuckleMob(M);
  }
  override postUnbuckleMob(M: Mob) {
    if (!this.buckledMobs.length) this.density = false;
    super.postUnbuckleMob(M);
  }
  override bump(a: Atom): boolean {
    const thrown = super.bump(a);
    this.crash(a, 10000, 40, 3);
    return thrown;
  }
  /** drag it onto yourself to pick it up */
  mouseDragTo(over: Atom, user: Mob) {
    if (!(user instanceof Human) || user.incapacitated() || !user.adjacent(this) || over !== user) return false;
    if (this.buckledMobs.length) return user.toChat("<span class='warning'>You can't lift this up when somebody's on it.</span>"), true;
    const board = world.spawn<Item>("/obj/item/melee/skateboard", null);
    user.putInHands(board);
    this.qdel();
    return true;
  }
  override altClick(user: Mob) {
    if (super.altClick(user)) return true;
    this.adjustedSpeed = !this.adjustedSpeed;
    this.vehicleMoveDelay = this.adjustedSpeed ? 0 : 100;
    user.toChat(`<span class='notice'>You adjust the wheels on ${e(this.name)} to make it go ${this.adjustedSpeed ? "faster" : "slower"}.</span>`);
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item instanceof Stack && item.isType("/obj/item/stack/rods")) {
      if (item.amount < 2) return true;
      user.toChat(`<span class='notice'>You begin making handlebars for ${e(this.name)}.</span>`);
      if (!(await user.doAfter(2500, this)) || !item.use(2)) return true;
      user.toChat(`<span class='notice'>You add the rods to ${e(this.name)}, creating handlebars.</span>`);
      const s = world.spawn<Scooter>("/obj/vehicle/ridden/scooter", this.getTurf());
      const rider = this.buckledMobs[0] as Mob | undefined;
      if (rider) {
        this.unbuckleMob(rider);
        s.buckleMob(rider);
      }
      this.qdel();
      return true;
    }
    if (item.isTool("screwdriver")) {
      user.toChat(`<span class='notice'>You begin to deconstruct and remove the wheels on ${e(this.name)}...</span>`);
      if (!(await item.useTool(this, user, 2000, 50))) return true;
      user.toChat(`<span class='notice'>You deconstruct the wheels on ${e(this.name)}.</span>`);
      world.spawn("/obj/item/stack/sheet/metal", this.getTurf(), { amount: 5 });
      world.spawn("/obj/item/scooter_frame", this.getTurf());
      this.unbuckleAllMobs();
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
  override async wrenchAct() {
    return false;
  }
}

/** Wheely-heels: pop out the wheels and roll */
export class Wheelys extends Scooter {
  override type = "/obj/vehicle/ridden/scooter/wheelys";
  override density = false;
  override initialize() {
    super.initialize();
    this.vehicleMoveDelay = 0;
    this.dirLayers = { 2: ABOVE_MOB_LAYER, 1: OBJ_LAYER, 4: OBJ_LAYER, 8: OBJ_LAYER };
  }
  override postBuckleMob(M: Mob) {
    M.toChat("<span class='notice'>You pop out the Wheely-Heels' wheels.</span>");
    super.postBuckleMob(M);
  }
  override postUnbuckleMob(M: Mob) {
    if (!this.buckledMobs.length) {
      M.toChat("<span class='notice'>You pop the Wheely-Heels' wheels back into place.</span>");
      this.forceMove(null);
    }
    super.postUnbuckleMob(M);
  }
  override bump(a: Atom): boolean {
    const thrown = super.bump(a);
    this.crash(a, 3000, 10, 1);
    return thrown;
  }
}

/** The scooter frame: five metal for wheels makes a skateboard */
export class ScooterFrame extends Item {
  override type = "/obj/item/scooter_frame";
  override async attackBy(item: Item, user: Mob) {
    if (item instanceof Stack && item.isType("/obj/item/stack/sheet/metal")) {
      if (item.amount < 5) return true;
      user.toChat(`<span class='notice'>You begin to add wheels to ${e(this.name)}.</span>`);
      if (!(await user.doAfter(8000, this)) || !item.use(5)) return true;
      user.toChat(`<span class='notice'>You finish making wheels for ${e(this.name)}.</span>`);
      world.spawn("/obj/vehicle/ridden/scooter/skateboard", user.getTurf());
      this.qdel();
      return true;
    }
    if (item.isTool("wrench")) {
      user.toChat(`<span class='notice'>You deconstruct ${e(this.name)}.</span>`);
      world.spawn("/obj/item/stack/rods", this.getTurf(), { amount: 10 });
      item.playSound("sound/items/ratchet.ogg", 50, true);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}
/** The skateboard, carried: use it to put it down */
export class SkateboardItem extends Item {
  override type = "/obj/item/melee/skateboard";
  override attackSelf(user: Mob) {
    world.spawn("/obj/vehicle/ridden/scooter/skateboard", user.getTurf());
    this.qdel();
  }
}

/** The wheelchair: you push the wheels yourself, so the speed depends on your arms */
export class Wheelchair extends RiddenVehicle {
  override type = "/obj/vehicle/ridden/wheelchair";
  override legsRequired = 0;
  override density = false;
  override initialize() {
    super.initialize();
    this.vehicleMoveDelay = 0;
    this.dirLayers = { 2: OBJ_LAYER, 1: ABOVE_MOB_LAYER, 4: OBJ_LAYER, 8: OBJ_LAYER };
    addSimpleRotation(this, {
      canBeRotated: () => true,
      canUserRotate: (user) => canRotateChair(this, user),
      afterRotation: () => {
        for (const m of this.buckledMobs) m.dir = this.dir;
        this.updateIcon();
      },
    });
  }
  override driverMove(user: Mob, dir: number) {
    const arms = armsOf(user);
    if (this.canmove && arms < this.armsRequired) {
      user.toChat("<span class='warning'>You don't have enough arms to operate the wheels!</span>");
      this.canmove = false;
      this.addTimer(() => (this.canmove = true), 2000);
      return false;
    }
    // about 10 (the old constant) divided by the arms pushing; the whip doesn't cap at two
    const cap = this.type === "/obj/vehicle/ridden/wheelchair/the_whip" ? arms : Math.min(arms, 2);
    this.vehicleMoveDelay = (Math.floor((gameOptions.runDelay / 100) * 6.7) * 100) / Math.max(1, cap);
    return super.driverMove(user, dir);
  }
  override buildOverlays(): Overlay[] {
    return this.buckledMobs.length ? [{ icon: this.icon, state: "wheelchair_overlay", over: FLY_LAYER, dir: this.dir }] : [];
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.playSound("sound/effects/roll.ogg", 75, true);
    this.updateIcon();
  }
  override postBuckleMob(M: Mob) {
    this.updateIcon();
    super.postBuckleMob(M);
  }
  override postUnbuckleMob(M: Mob) {
    this.updateIcon();
    super.postUnbuckleMob(M);
  }
  override async wrenchAct(user: Mob, tool: Item) {
    user.toChat("<span class='notice'>You begin to detach the wheels...</span>");
    if (!(await tool.useTool(this, user, 4000, 50))) return true;
    user.toChat("<span class='notice'>You detach the wheels and deconstruct the chair.</span>");
    world.spawn("/obj/item/stack/rods", this.getTurf(), { amount: 6 });
    world.spawn("/obj/item/stack/sheet/metal", this.getTurf(), { amount: 4 });
    this.qdel();
    return true;
  }
  override objDestruction(damageFlag: ArmorType | null) {
    world.spawn("/obj/item/stack/rods", this.getTurf(), { amount: 1 });
    world.spawn("/obj/item/stack/sheet/metal", this.getTurf(), { amount: 1 });
    super.objDestruction(damageFlag);
  }
}

/** The janicart: hook a trash bag on, add a floor buffer that cleans as you drive */
export class Janicart extends RiddenVehicle {
  override type = "/obj/vehicle/ridden/janicart";
  mybag: Item | null = null;
  floorbuffer = false;
  override initialize() {
    super.initialize();
    if (this.type === "/obj/vehicle/ridden/janicart/upgraded") this.floorbuffer = true;
    this.ridingOffsets.ALL = { north: [0, 4], south: [0, 7], east: [-12, 7], west: [12, 7] };
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.floorbuffer) l.push("It has been upgraded with a floor buffer.");
    return l;
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.mybag) o.push({ icon: this.icon, state: "cart_garbage" });
    if (this.floorbuffer) o.push({ icon: this.icon, state: "cart_buffer" });
    return o;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/storage/bag/trash")) {
      if (this.mybag) return user.toChat(`<span class='warning'>${e(this.name)} already has a trashbag hooked!</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You hook the trashbag onto ${e(this.name)}.</span>`);
      this.mybag = item;
      this.updateIcon();
      return true;
    }
    if (item.isType("/obj/item/janiupgrade")) {
      if (this.floorbuffer) return user.toChat(`<span class='warning'>${e(this.name)} already has a floor buffer!</span>`), true;
      this.floorbuffer = true;
      item.qdel();
      user.toChat(`<span class='notice'>You upgrade ${e(this.name)} with the floor buffer.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!this.mybag) return false;
    const bag = this.mybag;
    this.mybag = null;
    bag.forceMove(user.getTurf());
    user.putInHands(bag);
    this.updateIcon();
    return true;
  }
  /** the cleaning element: the buffer scrubs each tile it drives over */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.floorbuffer) cleaningElementClean(this);
  }
  override destroy() {
    this.mybag?.qdel();
    this.mybag = null;
    super.destroy();
  }
}

// ---- space vehicles: the speedbike and the BM speedwagon ----
export class SpaceRide extends RiddenVehicle {
  override type = "/obj/vehicle/ridden/space";
  override initialize() {
    super.initialize();
    this.overrideAllowSpacemove = true;
  }
}
export class Speedbike extends SpaceRide {
  override type = "/obj/vehicle/ridden/space/speedbike";
  override initialize() {
    super.initialize();
    this.layer = LYING_MOB_LAYER;
    this.ridingOffsets.ALL = { north: [0, -8], south: [0, 4], east: [-10, 5], west: [10, 5] };
    this.vehicleMoveDelay = 0;
    this.dirOffsets = { 1: [-16, -16], 2: [-16, -16], 4: [-18, 0], 8: [-18, 0] };
    this.handleOffsets();
  }
  override buildOverlays(): Overlay[] {
    return [{ icon: this.icon, state: this.type.endsWith("/red") ? "cover_red" : "cover_blue", over: ABOVE_MOB_LAYER }];
  }
  override vehicleStep(dir: number) {
    if (this.buckledMobs.length && typeof initial("/obj/effect/temp_visual/dir_setting/speedbike_trail", "name") === "string") {
      const trail = world.spawn("/obj/effect/temp_visual/dir_setting/speedbike_trail", this.getTurf());
      trail.dir = dir;
    }
    return super.vehicleStep(dir);
  }
}
export class Speedwagon extends SpaceRide {
  override type = "/obj/vehicle/ridden/space/speedwagon";
  override maxOccupants = 4;
  /** CHAOS */
  crashAll = false;
  override initialize() {
    super.initialize();
    this.layer = LYING_MOB_LAYER;
    this.vehicleMoveDelay = 0;
    this.ridingOffsets = {
      "1": { north: [-10, -4], south: [16, 3], east: [-4, 30], west: [4, -3] },
      "2": { north: [19, -5, 4], south: [-13, 3, 4], east: [-4, -3, 4.1], west: [4, 28, 3.9] },
      "3": { north: [-10, -18, 4.2], south: [16, 25, 3.9], east: [-22, 30], west: [22, -3, 4.1] },
      "4": { north: [19, -18, 4.2], south: [-13, 25, 3.9], east: [-22, 3, 3.9], west: [22, 28] },
    };
    this.dirOffsets = { 1: [-48, -48], 2: [-48, -48], 4: [-48, -48], 8: [-48, -48] };
    for (const d of CARDINALS) this.dirLayers[d] = BELOW_MOB_LAYER;
    this.handleOffsets();
  }
  override buildOverlays(): Overlay[] {
    return [{ icon: this.icon, state: "speedwagon_cover", over: ABOVE_MOB_LAYER }];
  }
  override bump(a: Atom): boolean {
    const thrown = super.bump(a);
    if (!a.density || !this.buckledMobs.length || this.buckledMobs.includes(a as Movable)) return thrown;
    const target = edgeTarget(a, this.dir);
    if (this.crashAll && target) {
      if (a instanceof Movable) a.throwAt(target, 4, 3, this);
      this.visibleMessage(`<span class='danger'>${e(this.name)} crashes into ${e(a.name)}!</span>`);
      this.playSound("sound/effects/bang.ogg", 50, true);
    }
    if (a instanceof Human) {
      a.paralyze(10000);
      a.adjustStaminaLoss(30);
      a.applyDamage(rand(20, 35), "brute");
      if (!this.crashAll && target) {
        a.throwAt(target, 4, 3, this);
        this.visibleMessage(`<span class='danger'>${e(this.name)} crashes into ${e(a.name)}!</span>`);
        this.playSound("sound/effects/bang.ogg", 50, true);
      }
    }
    return thrown;
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (!this.buckledMobs.length) return;
    for (const a of world.inRange(this, 2)) if (a !== this && !this.buckledMobs.includes(a as Movable) && (a as Movable).density !== undefined) this.bump(a);
  }
}

/** Lava boats: paddle across lava with an oar (the dragon boat needs none) */
export class LavaBoat extends RiddenVehicle {
  override type = "/obj/vehicle/ridden/lavaboat";
  override legsRequired = 0;
  override armsRequired = 0;
  override initialize() {
    super.initialize();
    this.heldKeyType = "/obj/item/oar";
    this.allowedTurfs = ["/turf/open/lava"];
    if (this.type === "/obj/vehicle/ridden/lavaboat/dragon") {
      this.vehicleMoveDelay = 100;
      this.ridingOffsets.ALL = { north: [1, 2], south: [1, 2], east: [1, 2], west: [1, 2] };
      this.heldKeyType = null;
    }
  }
}
/** The ship in a bottle: let it out */
export class ShipInABottle extends Item {
  override type = "/obj/item/ship_in_a_bottle";
  override attackSelf(user: Mob) {
    user.toChat("You're not sure how they get the ships in these things, but you're pretty sure you know how to get it out.");
    world.playSound(user, "sound/effects/glassbr1.ogg", 100, true);
    world.spawn("/obj/vehicle/ridden/lavaboat/dragon", user.getTurf());
    this.qdel();
  }
}

// ---- sealed vehicles: climb in ----
export class SealedVehicle extends Vehicle {
  override type = "/obj/vehicle/sealed";
  mousePointer: string | null = null;
  enterDelay = 2000;
  override canBuckle = false;
  override passengerActions(): [string, string, string, (m: Mob) => void][] {
    return [["climb_out", "Climb Out", "car_eject", (m) => this.mobTryExit(m, m)]];
  }
  override actionsFor(flag: number): [string, string, string, (m: Mob) => void][] {
    return flag === VEHICLE_CONTROL_DRIVE ? [["remove_key", "Remove key", "car_removekey", (m) => this.removeKey(m)]] : [];
  }
  /** MouseDrop_T(): drag yourself onto it to climb in */
  override async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Mob)) return false;
    if (dropped === user) {
      await this.mobTryEnter(user);
      return true;
    }
    return false;
  }
  async mobTryEnter(m: Mob) {
    if (this.occupants.size >= this.maxOccupants) return false;
    if (!(await m.doAfter(this.enterDelay, this, { needHands: false }))) return false;
    this.mobEnter(m);
    return true;
  }
  mobEnter(m: Mob, silent = false) {
    if (!silent) m.visibleMessage(`<span class='notice'>${e(m.name)} climbs into ${e(this.name)}!</span>`);
    m.forceMove(this);
    this.addOccupant(m);
    return true;
  }
  async mobTryExit(m: Mob, _user: Mob, silent = false) {
    this.mobExit(m, silent);
    return true;
  }
  mobExit(m: Mob, silent = false, randomstep = false) {
    this.removeOccupant(m);
    const t = this.getTurf();
    m.forceMove(t);
    m.updateMousePointer();
    if (randomstep && t) {
      const target = t.getStep(pick(CARDINALS));
      if (target) (m as Mob & { throwAt(t: Turf, r: number, s: number, by: Atom | null): void }).throwAt(target, 5, 10, this);
    }
    if (!silent) m.visibleMessage(`<span class='notice'>${e(m.name)} drops out of ${e(this.name)}!</span>`);
    return true;
  }
  removeKey(user: Mob) {
    if (!this.insertedKey) return user.toChat(`<span class='notice'>There is no key in ${e(this.name)}!</span>`);
    if (!this.isDriver(user)) return user.toChat(`<span class='warning'>You must be driving ${e(this.name)} to remove ${e(this.name)}'s key!</span>`);
    user.toChat(`<span class='notice'>You remove ${e(this.insertedKey.name)} from ${e(this.name)}.</span>`);
    const k = this.insertedKey;
    this.insertedKey = null;
    k.forceMove(this.getTurf());
    user.putInHands(k);
  }
  override async attackBy(item: Item, user: Mob) {
    if (this.keyType() && !this.isKey(this.insertedKey) && this.isKey(item)) {
      if (!user.transferItemTo(item, this)) return user.toChat(`<span class='warning'>${e(item.name)} seems to be stuck to your hand!</span>`), true;
      user.toChat(`<span class='notice'>You insert ${e(item.name)} into ${e(this.name)}.</span>`);
      this.insertedKey?.forceMove(this.getTurf());
      this.insertedKey = item;
      return true;
    }
    return super.attackBy(item, user);
  }
  /** the occupants steer from inside (Mob.relayMove calls this) */
  relaymove(user: Mob, dir: number) {
    if (this.isDriver(user)) this.driverMove(user, dir);
    return 50;
  }
  /** resisting, or kidnapped occupants pushing against the trunk */
  containerResist(user: Living) {
    void this.mobTryExit(user, user);
  }
  dumpMobs(randomstep = true) {
    for (const m of [...this.occupants.keys()]) {
      this.mobExit(m, false, randomstep);
      if (m instanceof Living && m.isType("/mob/living/carbon")) m.paralyze(4000);
    }
  }
  dumpSpecificMobs(flag: number, randomstep = true) {
    for (const [m, f] of [...this.occupants]) {
      if (!(f & flag)) continue;
      this.mobExit(m, false, randomstep);
      if (m instanceof Living && m.isType("/mob/living/carbon")) m.paralyze(4000);
    }
  }
  override destroy() {
    this.dumpMobs();
    const t = this.getTurf();
    super.destroy();
    if (t) explosion(t, 0, 1, 2, 3);
  }
}

export class Car extends SealedVehicle {
  override type = "/obj/vehicle/sealed/car";
  override anchored = true;
  canKidnap = false;
  engineSound = "sound/vehicles/carrev.ogg";
  lastEngineSound = 0;
  engineSoundLength = 2000;
  escapeTime = 6000;
  override initialize() {
    super.initialize();
    this.layer = ABOVE_MOB_LAYER;
    this.vehicleMoveDelay = this.movedelay;
  }
  override actionsFor(flag: number): [string, string, string, (m: Mob) => void][] {
    const l = super.actionsFor(flag);
    if (flag === VEHICLE_CONTROL_DRIVE && this.canKidnap) l.push(["dump_kidnapped", "Dump Kidnapped Mobs", "car_dump", () => {
      this.visibleMessage(`<span class='danger'>${e(this.name)} starts dumping the people inside of it.</span>`);
      this.dumpSpecificMobs(VEHICLE_CONTROL_KIDNAPPED);
    }]);
    return l;
  }
  override driverMove(user: Mob, dir: number) {
    if (this.keyType() && !this.isKey(this.insertedKey)) {
      user.toChat(`<span class='warning'>${e(this.name)} has no key inserted!</span>`);
      return false;
    }
    if (!this.canmove) return false;
    this.handleRide(user, dir);
    if (world.time < this.lastEngineSound + this.engineSoundLength) return true;
    this.lastEngineSound = world.time;
    this.playSound(this.engineSound, 100, true);
    return true;
  }
  override async mouseDrop(dropped: Atom, user: Mob) {
    if (user.stat || user.restrained()) return false;
    if (this.canKidnap && dropped instanceof Living && user !== dropped) {
      dropped.visibleMessage(`<span class='warning'>${e(user.name)} starts forcing ${e(dropped.name)} into ${e(this.name)}!</span>`);
      await this.mobTryForcedEnter(user, dropped);
      return true;
    }
    return super.mouseDrop(dropped, user);
  }
  override async mobTryExit(m: Mob, user: Mob, silent = false) {
    if (m === user && (this.occupants.get(m) ?? 0) & VEHICLE_CONTROL_KIDNAPPED) {
      user.toChat(`<span class='notice'>You push against the back of ${e(this.name)}'s trunk to try and get out.</span>`);
      if (!(await user.doAfter(this.escapeTime, this, { needHands: false }))) return false;
      user.toChat(`<span class='danger'>${e(user.name)} gets out of ${e(this.name)}</span>`);
    }
    this.mobExit(m, silent);
    return true;
  }
  async mobTryForcedEnter(forcer: Mob, m: Mob) {
    if (this.occupants.size >= this.maxOccupants) return false;
    const old = this.loc;
    // is_car_stationary(): the car hasn't moved off
    if (!(await forcer.doMob(m, this.enterDelay, { extraChecks: () => this.loc === old }))) return false;
    this.mobForcedEnter(m);
    return true;
  }
  mobForcedEnter(m: Mob, silent = false) {
    if (!silent) m.visibleMessage(`<span class='warning'>${e(m.name)} is forced into ${e(this.name)}!</span>`);
    m.forceMove(this);
    this.addOccupant(m, VEHICLE_CONTROL_KIDNAPPED);
  }
  /** attacked_by(): the padded interior */
  override async attackBy(item: Item, user: Mob) {
    if (this.occupants.has(user) && item.force) return user.toChat(`<span class='notice'>Your attack bounces off ${e(this.name)}'s padded interior.</span>`), true;
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (!this.canKidnap || this.occupants.has(user)) return false;
    user.toChat(`<span class='notice'>You start opening ${e(this.name)}'s trunk.</span>`);
    void user.doAfter(3000, this).then((ok) => {
      if (!ok) return;
      if (this.controllersWith(VEHICLE_CONTROL_KIDNAPPED).length) {
        user.toChat(`<span class='notice'>The people stuck in ${e(this.name)}'s trunk all come tumbling out.</span>`);
        this.dumpSpecificMobs(VEHICLE_CONTROL_KIDNAPPED);
      } else user.toChat(`<span class='notice'>It seems ${e(this.name)}'s trunk was empty.</span>`);
    });
    return true;
  }
}

/** The clown car: only clowns drive it; everyone else it runs into is sucked inside */
export class ClownCar extends Car {
  override type = "/obj/vehicle/sealed/car/clowncar";
  override maxOccupants = 50;
  override movedelay = 60;
  override canKidnap = true;
  override keyTypeExact = false;
  droppingoil = false;
  rtdCooldown = 15000;
  lastRTD = 0;
  thankscount = 0;
  cannonmode = false;
  cannonbusy = false;
  private lastHonk = 0;
  private lastThank = new Map<Mob, number>();
  override initialize() {
    super.initialize();
    this.vehicleMoveDelay = this.movedelay;
  }
  override actionsFor(flag: number): [string, string, string, (m: Mob) => void][] {
    const l = super.actionsFor(flag);
    if (flag === VEHICLE_CONTROL_DRIVE) {
      l.push(["horn", "Honk Horn", "car_horn", (m) => this.honk(m)]);
      if (this.emagged) {
        l.push(["rtd", "Press Colorful Button", "car_rtd", (m) => this.rollTheDice(m)]);
        l.push(["cannon", "Toggle Siege Mode", "car_cannon", (m) => {
          if (this.cannonbusy) return m.toChat("<span class='notice'>Please wait for the vehicle to finish its current action first.</span>");
          this.toggleCannon();
        }]);
      }
    }
    if (flag === VEHICLE_CONTROL_KIDNAPPED) l.push(["thank", "Thank the Clown Car Driver", "car_thanktheclown", (m) => this.thank(m)]);
    return l;
  }
  override autoAssignFlags(m: Mob) {
    if (this.occupants.get(m)) return;
    if (m instanceof Human && m.job === "Clown") this.addControlFlags(m, VEHICLE_CONTROL_DRIVE | VEHICLE_CONTROL_PERMISSION);
    else this.addControlFlags(m, VEHICLE_CONTROL_KIDNAPPED);
  }
  override mobForcedEnter(m: Mob, silent = false) {
    super.mobForcedEnter(m, silent);
    this.playSound(pick(["sound/vehicles/clowncar_load1.ogg", "sound/vehicles/clowncar_load2.ogg"]), 75, false);
  }
  honk(m: Mob) {
    if (world.time - this.lastHonk <= 2000) return;
    this.visibleMessage(`<span class='danger'>${e(this.name)} loudly honks!</span>`);
    m.toChat("<span class='notice'>You press the vehicle's horn.</span>");
    this.lastHonk = world.time;
    // the key (a bike horn) does the honking
    if (this.insertedKey) this.insertedKey.useInHand(m);
    else this.playSound("sound/items/carhorn.ogg", 75, false);
  }
  thank(m: Mob) {
    if ((this.lastThank.get(m) ?? 0) + 6000 > world.time) return;
    const driver = this.drivers()[0];
    if (!driver) return;
    (m as Mob & { say?(t: string): void }).say?.(`Thank you for the fun ride, ${driver.name}!`);
    this.lastThank.set(m, world.time);
    this.thankscount++;
  }
  override takeDamage(amount: number, type: "brute" | "burn" = "brute", flag: Parameters<Vehicle["takeDamage"]>[2] = "melee", sound = true) {
    const r = super.takeDamage(amount, type, flag, sound);
    if (prob(33) && !this.destroyed) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} spews out a ton of space lube!</span>`);
      world.spawn("/obj/effect/particle_effect/foam", this.getTurf());
    }
    return r;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/reagent_containers/food/snacks/grown/banana")) {
      const potency = Number((item as Item & { seed?: { potency?: number } }).seed?.potency ?? 10);
      this.objIntegrity += Math.min(potency, this.maxIntegrity - this.objIntegrity);
      user.toChat(`<span class='danger'>You use the ${e(item.name)} to repair the ${e(this.name)}!</span>`);
      item.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
  override bump(a: Atom): boolean {
    const thrown = super.bump(a);
    if (a instanceof Living) {
      if (a.isType("/mob/living/simple_animal/hostile/megafauna")) return thrown;
      if (a.isType("/mob/living/carbon")) a.paralyze(4000);
      a.visibleMessage(`<span class='warning'>${e(this.name)} rams into ${e(a.name)} and sucks them up!</span>`);
      this.mobForcedEnter(a);
      this.playSound(pick(["sound/vehicles/clowncar_ram1.ogg", "sound/vehicles/clowncar_ram2.ogg", "sound/vehicles/clowncar_ram3.ogg"]), 75, false);
    } else if (a.isType("/turf/closed")) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} rams into ${e(a.name)} and crashes!</span>`);
      this.playSound(pick(["sound/vehicles/clowncar_crash1.ogg", "sound/vehicles/clowncar_crash2.ogg"]), 75, false);
      this.playSound("sound/vehicles/clowncar_crashpins.ogg", 75, false);
      this.dumpMobs(true);
    }
    return thrown;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat(`<span class='danger'>You scramble ${e(this.name)}'s child safety lock, and a panel with six colorful buttons appears!</span>`);
    // refresh the drivers' buttons
    for (const d of this.drivers()) this.addControlFlags(d, VEHICLE_CONTROL_DRIVE);
    return true;
  }
  override destroy() {
    this.playSound("sound/vehicles/clowncar_fart.ogg", 100, false);
    super.destroy();
  }
  override afterVehicleMove() {
    if (this.droppingoil) world.spawn("/obj/effect/decal/cleanable/oil/slippery", this.getTurf());
  }
  rollTheDice(user: Mob) {
    if (world.time - this.lastRTD < this.rtdCooldown) return user.toChat("<span class='notice'>The button panel is currently recharging.</span>");
    this.lastRTD = world.time;
    const t = this.getTurf();
    const press = (msg: string) => this.visibleMessage(`<span class='danger'>${e(user.name)} presses one of the colorful buttons on ${e(this.name)}, and ${msg}</span>`);
    switch (rand(1, 6)) {
      case 1:
        press("a special banana peel drops out of it.");
        world.spawn("/obj/item/grown/bananapeel/specialpeel", t);
        break;
      case 2: {
        press("unknown chemicals flood out of it.");
        const r = new Reagents(300, this);
        const pool = [...REAGENTS.keys()].filter((p) => resolvedVars(p).canSynth !== 0 && resolvedVars(p).canSynth !== false);
        r.add(pick(pool), 100);
        if (t) new FoamSpread().setUp(200, t, r).start();
        break;
      }
      case 3:
        press("the clown car turns on its singularity disguise system.");
        this.icon = "icons/obj/singularity";
        this.iconState = "singularity_s1";
        this.updateIcon();
        this.addTimer(() => {
          this.icon = String(initial(this.type, "icon") ?? "icons/obj/vehicles").replace(/\.dmi$/, "");
          this.iconState = String(initial(this.type, "iconState") ?? "clowncar");
          this.updateIcon();
        }, 10000);
        break;
      case 4: {
        press("the clown car spews out a cloud of laughing gas.");
        const r = new Reagents(300, this);
        r.add("/datum/reagent/consumable/superlaughter", 50);
        const smoke = new ChemSmokeSpread();
        smoke.setUpChem(r, 4, this);
        smoke.attach(this);
        smoke.start();
        break;
      }
      case 5:
        press("the clown car starts dropping an oil trail.");
        this.droppingoil = true;
        this.addTimer(() => (this.droppingoil = false), 3000);
        break;
      case 6:
        press("the clown car lets out a comedic toot.");
        this.playSound("sound/vehicles/clowncar_fart.ogg", 100, false);
        for (const m of world.mobsInView(this, 6)) if (m instanceof Living && m.loc !== this) m.emote("laughs");
        for (const m of this.occupants.keys()) if (m instanceof Living) m.emote("laughs");
        break;
    }
  }
  toggleCannon() {
    this.cannonbusy = true;
    if (this.cannonmode) {
      this.cannonmode = false;
      world.fx({ kind: "flick", id: this.id, state: "clowncar_fromfire", duration: 2000 }, this);
      this.iconState = "clowncar";
      this.addTimer(() => {
        this.canmove = true;
        this.cannonbusy = false;
        this.mousePointer = null;
        for (const L of this.drivers()) L.updateMousePointer();
      }, 2000);
      this.playSound("sound/vehicles/clowncar_cannonmode2.ogg", 75, false);
      this.visibleMessage(`<span class='danger'>The ${e(this.name)} starts going back into mobile mode.</span>`);
    } else {
      this.canmove = false;
      world.fx({ kind: "flick", id: this.id, state: "clowncar_tofire", duration: 2000 }, this);
      this.iconState = "clowncar_fire";
      this.visibleMessage(`<span class='danger'>The ${e(this.name)} opens up and reveals a large cannon.</span>`);
      this.addTimer(() => {
        this.mousePointer = "icons/mecha/mecha_mouse";
        this.cannonmode = true;
        this.cannonbusy = false;
        for (const L of this.drivers()) L.updateMousePointer();
      }, 2000);
      this.playSound("sound/vehicles/clowncar_cannonmode1.ogg", 75, false);
    }
    this.updateIcon();
  }
  /** FireCannon(): a driver's click fires a kidnapped passenger at it */
  fireCannon(target: Atom) {
    const ammo = this.controllersWith(VEHICLE_CONTROL_KIDNAPPED);
    if (!this.cannonmode || !ammo.length) return false;
    const l = pick(ammo);
    this.mobExit(l, true);
    world.fx({ kind: "flick", id: this.id, state: "clowncar_recoil", duration: 500 }, this);
    this.playSound(pick(["sound/vehicles/carcannon1.ogg", "sound/vehicles/carcannon2.ogg", "sound/vehicles/carcannon3.ogg"]), 75, false);
    const t = target.getTurf();
    if (t) (l as Mob & { throwAt(t: Turf, r: number, s: number, by: Atom | null): void }).throwAt(t, 10, 2, this);
    return true;
  }
}
// FireCannon() on COMSIG_MOB_CLICKON: a cannon shot takes the click
world.events.on("mobClickOn", (mob: Mob, target: Atom, _params: unknown, cancel: { cancelled: boolean }) => {
  const car = mob.loc;
  if (car instanceof ClownCar && car.isDriver(mob) && car.fireCannon(target)) cancel.cancelled = true;
});

registerType("/obj/vehicle", Vehicle);
registerType("/obj/vehicle/ridden", RiddenVehicle);
registerType("/obj/vehicle/ridden/atv", ATV);
registerType("/obj/vehicle/ridden/secway", Secway);
registerType("/obj/vehicle/ridden/bicycle", Bicycle);
registerType("/obj/vehicle/ridden/scooter", Scooter);
registerType("/obj/vehicle/ridden/scooter/skateboard", Skateboard);
registerType("/obj/vehicle/ridden/scooter/wheelys", Wheelys);
registerType("/obj/vehicle/ridden/wheelchair", Wheelchair);
registerType("/obj/vehicle/ridden/janicart", Janicart);
registerType("/obj/vehicle/ridden/space", SpaceRide);
registerType("/obj/vehicle/ridden/space/speedbike", Speedbike);
registerType("/obj/vehicle/ridden/space/speedwagon", Speedwagon);
registerType("/obj/vehicle/ridden/lavaboat", LavaBoat);
registerType("/obj/vehicle/sealed", SealedVehicle);
registerType("/obj/vehicle/sealed/car", Car);
registerType("/obj/vehicle/sealed/car/clowncar", ClownCar);
registerType("/obj/item/scooter_frame", ScooterFrame);
registerType("/obj/item/melee/skateboard", SkateboardItem);
registerType("/obj/item/ship_in_a_bottle", ShipInABottle);
void NODROP;
void Stat;
