// The particle acceleration rifle (modules/projectiles/guns/misc/beam_rifle.dm, datums/actions/beam_rifle.dm): hold the
// mouse down while scoped to aim, the tracer going from red to green as it charges, and let go to fire a hitscan beam
// that pierces walls and structures and sears everything around where it lands
import { BulletAct, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob, Intent } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import type { Overlay } from "@vmstation/shared";
import { EnergyCasing, EnergyGun, Projectile, closerAngleDifference, type ClickParamsLike } from "./weapons";
import { generateTracerBetweenPoints, type ProjectileEffect } from "./projectile_points";
import { ItemAction } from "../action";
import { SSfastprocess } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { ClosedTurf, Wall } from "../turfs/turfs";
import { EXPLODE_HEAVY } from "../explosion";
import { mouseAngleFromClient } from "../click";
import { escapeHtml } from "../../engine/atom";
import { capitalize, prob, theName } from "../util";

const e = escapeHtml;

/** ZOOM_LOCK_* */
const enum ZoomLock {
  AutozoomFreemove = 0,
  AutozoomAnglelock = 1,
  CenterView = 2,
  Off = 3,
}
const AUTOZOOM_PIXEL_STEP_FACTOR = 48;
const AIMING_BEAM_ANGLE_CHANGE_THRESHOLD = 0.1;
/** world.view and CONFIG_GET(string/default_view) */
const WORLD_VIEW = 7;
/** BODY_ZONE_PRECISE_MOUTH */
const BODY_ZONE_PRECISE_MOUTH = "mouth";

/** rgb(): each channel clamped to 0-255, as BYOND does */
const rgb = (r: number, g: number, b: number) => `#${[r, g, b].map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, "0")).join("")}`;
const sinDeg = (a: number) => Math.sin((a * Math.PI) / 180);
const cosDeg = (a: number) => Math.cos((a * Math.PI) / 180);

/** get_turf_in_angle(): the turf `increments` tile-steps off along an angle */
function getTurfInAngle(angle: number, starting: Turf, increments: number): Turf | null {
  let pixelX = 0;
  let pixelY = 0;
  for (let i = 0; i < increments; i++) {
    pixelX += sinDeg(angle) + 16 * sinDeg(angle) * 2;
    pixelY += cosDeg(angle) + 16 * cosDeg(angle) * 2;
  }
  let newX = starting.x;
  let newY = starting.y;
  while (pixelX > 16) {
    pixelX -= 32;
    newX++;
  }
  while (pixelX < -16) {
    pixelX += 32;
    newX--;
  }
  while (pixelY > 16) {
    pixelY -= 32;
    newY++;
  }
  while (pixelY < -16) {
    pixelY += 32;
    newY--;
  }
  const L = world.level(starting.z);
  if (L) {
    newX = Math.max(0, Math.min(newX, L.width));
    newY = Math.max(0, Math.min(newY, L.height));
  }
  return world.turfAt(newX, newY, starting.z);
}

/** angle2dir_cardinal() */
function angle2dirCardinal(angle: number): number {
  const a = Math.round(angle * 10) / 10;
  if ((a >= 315.5 && a <= 360) || (a >= 0 && a <= 45.5)) return 1;
  if (a >= 45.6 && a <= 135.5) return 4;
  if (a >= 135.6 && a <= 225.5) return 2;
  if (a >= 225.6 && a <= 315.5) return 8;
  return 0;
}

/** /datum/action/item_action/zoom_lock_action */
class ZoomLockAction extends ItemAction {
  override name = "Switch Zoom Mode";
  constructor(target: BeamRifle) {
    super(target);
    this.iconIcon = "icons/mob/actions/actions_items";
    this.buttonIconState = "zoom_mode";
    this.backgroundIconState = "bg_tech";
  }
}

/** /obj/item/gun/energy/beam_rifle */
export class BeamRifle extends EnergyGun {
  override type = "/obj/item/gun/energy/beam_rifle";
  override canMouseDown = true;
  aiming = false;
  aimingTime = 12;
  aimingTimeFireThreshold = 5;
  aimingTimeLeft = 12;
  aimingTimeIncreaseUserMovement = 3;
  scopedSlow = 1;
  aimingTimeIncreaseAngleMultiplier = 0.3;
  lastProcess = 0;
  lastangle = 0;
  aimingLastangle = 0;
  currentUser: Mob | null = null;
  currentTracers: ProjectileEffect[] = [];
  /** Amount * 2. For some reason structures aren't respecting this unless you have it doubled */
  structurePiercing = 2;
  structureBleedCoeff = 0.7;
  wallPierceAmount = 0;
  wallDevastate = 0;
  aoeStructureRange = 1;
  aoeStructureDamage = 50;
  aoeFireRange = 2;
  aoeFireChance = 40;
  aoeMobRange = 1;
  aoeMobDamage = 30;
  impactStructureDamage = 60;
  projectileDamage = 30;
  projectileStun = 0;
  projectileSettingPierce = true;
  delay = 25;
  lastfire = 0;
  // ZOOMING
  zoomCurrentViewIncrease = 0;
  zoomTargetViewIncrease = 10;
  zooming = false;
  zoomLock = ZoomLock.Off;
  zoomingAngle = 0;
  currentZoomX = 0;
  currentZoomY = 0;
  zoomLockAction: ZoomLockAction | null = null;
  listeningTo: Mob | null = null;
  private readonly moveListener = (AM: Movable) => {
    if (AM === this.listeningTo) this.onMobMove();
  };

  override equipped(user: Mob, slot: string) {
    this.setUser(user);
    return super.equipped(user, slot);
  }
  override pickup(user: Mob) {
    this.setUser(user);
    return super.pickup(user);
  }
  override dropped(user: Mob) {
    this.setUser(null);
    return super.dropped(user);
  }
  override uiActionClick(user: Mob, action: ItemAction) {
    if (action === this.zoomLockAction) {
      this.zoomLock++;
      if (this.zoomLock > 3) this.zoomLock = 0;
      switch (this.zoomLock) {
        case ZoomLock.AutozoomFreemove:
          user.toChat(`<span class='boldnotice'>You switch ${e(this.name)}'s zooming processor to free directional.</span>`);
          break;
        case ZoomLock.AutozoomAnglelock:
          user.toChat(`<span class='boldnotice'>You switch ${e(this.name)}'s zooming processor to locked directional.</span>`);
          break;
        case ZoomLock.CenterView:
          user.toChat(`<span class='boldnotice'>You switch ${e(this.name)}'s zooming processor to center mode.</span>`);
          break;
        case ZoomLock.Off:
          user.toChat(`<span class='boldnotice'>You disable ${e(this.name)}'s zooming system.</span>`);
          break;
      }
      this.resetZooming();
    } else super.uiActionClick(user, action);
  }

  /** set_autozoom_pixel_offsets_immediate() */
  setAutozoomPixelOffsetsImmediate(currentAngle: number) {
    if (this.zoomLock === ZoomLock.CenterView || this.zoomLock === ZoomLock.Off) return;
    this.currentZoomX = sinDeg(currentAngle) + sinDeg(currentAngle) * AUTOZOOM_PIXEL_STEP_FACTOR * this.zoomCurrentViewIncrease;
    this.currentZoomY = cosDeg(currentAngle) + cosDeg(currentAngle) * AUTOZOOM_PIXEL_STEP_FACTOR * this.zoomCurrentViewIncrease;
  }
  /** handle_zooming() */
  handleZooming() {
    if (!this.zooming || !this.checkUser()) return;
    this.currentUser!.client?.setViewRange(WORLD_VIEW + this.zoomTargetViewIncrease);
    this.zoomCurrentViewIncrease = this.zoomTargetViewIncrease;
    this.setAutozoomPixelOffsetsImmediate(this.zoomingAngle);
  }
  /** start_zooming() */
  startZooming() {
    if (this.zoomLock === ZoomLock.Off) return;
    this.zooming = true;
  }
  /** stop_zooming() */
  stopZooming(user: Mob | null = null) {
    if (this.zooming) {
      this.zooming = false;
      this.resetZooming(user);
    }
  }
  /** reset_zooming() */
  resetZooming(user: Mob | null = null) {
    if (!user) user = this.currentUser;
    const client = user?.client;
    if (!client) return false;
    client.pixelX = 0;
    client.pixelY = 0;
    this.zoomCurrentViewIncrease = 0;
    client.setViewRange(WORLD_VIEW);
    this.zoomingAngle = 0;
    this.currentZoomX = 0;
    this.currentZoomY = 0;
    return true;
  }

  /** update_icon(): charged or drained, nothing else */
  override updateIcon(_forceUpdate = false) {
    if (this.destroyed) return;
    const primaryAmmo = this.ammoType[0];
    const eCost = primaryAmmo instanceof EnergyCasing ? primaryAmmo.eCost : Number(initial(String(primaryAmmo), "eCost"));
    this.chargedOverlay = !!this.cell && !this.cell.destroyed && this.cell.charge >= eCost;
    this.changed();
  }
  private chargedOverlay = false;
  override buildOverlays(): Overlay[] {
    return [{ icon: "icons/obj/guns/energy", state: this.chargedOverlay ? "esniper_charged" : "esniper_empty", layer: 0.2 }];
  }

  override attackSelf(user: Mob) {
    this.projectileSettingPierce = !this.projectileSettingPierce;
    user.toChat(`<span class='boldnotice'>You set ${theName(e(this.name))} to ${this.projectileSettingPierce ? "pierce" : "impact"} mode.</span>`);
    this.aimingBeam();
  }

  /** update_slowdown() */
  updateSlowdown() {
    this.slowdown = this.aiming ? this.scopedSlow : Number(initial(this.type, "slowdown")) || 0;
  }

  override initialize() {
    super.initialize();
    this.fireDelay = this.delay;
    this.currentTracers = [];
    SSfastprocess.processing.add(this);
    this.zoomLockAction = new ZoomLockAction(this);
    this.itemActions.push(this.zoomLockAction);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    this.setUser(null);
    for (const T of this.currentTracers) T.qdel();
    this.currentTracers = [];
    this.listeningTo = null;
    super.destroy();
  }
  override empAct(severity: number) {
    const protection = (super.empAct(severity) as unknown as number) || 0;
    if (protection & EMP_PROTECT_SELF) return protection as unknown as void;
    this.chambered = null;
    this.rechargeNewshot();
    return protection as unknown as void;
  }

  /** aiming_beam(): the tracer showing where it would go, red to green as it charges */
  aimingBeam(forceUpdate = false) {
    const diff = Math.abs(this.aimingLastangle - this.lastangle);
    this.checkUser();
    if (diff < AIMING_BEAM_ANGLE_CHANGE_THRESHOLD && !forceUpdate) return;
    this.aimingLastangle = this.lastangle;
    const P = world.spawn<AimingBeam>("/obj/item/projectile/beam/beam_rifle/hitscan/aiming_beam", null);
    P.gun = this;
    P.wallPierceAmount = this.wallPierceAmount;
    P.structurePierceAmount = this.structurePiercing;
    P.doPierce = this.projectileSettingPierce;
    if (this.aimingTime) {
      const percent = (100 / this.aimingTime) * this.aimingTimeLeft;
      P.color = rgb(255 * percent, 255 * ((100 - percent) / 100), 0);
    } else P.color = rgb(0, 255, 0);
    const curloc = this.getTurf();
    // current_user.client.mouseObject: a runtime with no user to aim
    const client = this.currentUser?.client;
    if (!client || !this.currentUser) {
      P.qdel();
      return;
    }
    let targloc = client.mouseObject?.getTurf() ?? null;
    if (!targloc) {
      if (!curloc) {
        P.qdel();
        return;
      }
      targloc = getTurfInAngle(this.lastangle, curloc, 10);
    }
    if (!targloc) {
      P.qdel();
      return;
    }
    P.preparePixelProjectile(targloc, this.currentUser, client.mouseParams, 0);
    if (!P.destroyed) P.fire(this.lastangle);
  }

  override process() {
    if (!this.aiming) {
      this.lastProcess = world.time;
      return;
    }
    this.checkUser();
    this.handleZooming();
    this.aimingTimeLeft = Math.max(0, this.aimingTimeLeft - (world.time - this.lastProcess));
    this.aimingBeam(true);
    this.lastProcess = world.time;
  }

  /** check_user(): doesn't work if you're not holding it! */
  checkUser(automaticCleanup = true) {
    const U = this.currentUser;
    if (!(U instanceof Mob) || !U.loc?.isTurf() || !U.held.includes(this) || U.incapacitated()) {
      if (automaticCleanup) {
        this.stopAiming();
        this.setUser(null);
      }
      return false;
    }
    return true;
  }

  /** process_aim(): the user turns to the mouse, and the aim takes longer the further it swung */
  processAim() {
    const U = this.currentUser;
    if (U instanceof Mob && U.client?.mouseParams) {
      const angle = mouseAngleFromClient(U.client);
      if (angle === null) return;
      U.dir = angle2dirCardinal(angle);
      const difference = Math.abs(closerAngleDifference(this.lastangle, angle));
      this.delayPenalty(difference * this.aimingTimeIncreaseAngleMultiplier);
      this.lastangle = angle;
    }
  }

  /** on_mob_move() */
  onMobMove() {
    this.checkUser();
    if (this.aiming) {
      this.delayPenalty(this.aimingTimeIncreaseUserMovement);
      this.processAim();
      this.aimingBeam(true);
    }
  }

  /** start_aiming() */
  startAiming() {
    this.aimingTimeLeft = this.aimingTime;
    this.aiming = true;
    this.processAim();
    this.aimingBeam(true);
    this.zoomingAngle = this.lastangle;
    this.startZooming();
  }

  /** stop_aiming() */
  stopAiming(user: Mob | null = null) {
    this.aimingTimeLeft = this.aimingTime;
    this.aiming = false;
    for (const T of this.currentTracers) T.qdel();
    this.currentTracers = [];
    this.stopZooming(user);
  }

  /** set_user() */
  setUser(user: Mob | null = null) {
    if (user === this.currentUser) return;
    this.stopAiming(this.currentUser);
    if (this.listeningTo) {
      world.events.off("movableMoved", this.moveListener);
      this.listeningTo = null;
    }
    if (this.currentUser instanceof Mob) this.currentUser = null;
    if (user instanceof Mob) {
      this.currentUser = user;
      world.events.on("movableMoved", this.moveListener);
      this.listeningTo = user;
    }
  }

  override onMouseDrag(_overObject: Atom | null, _params: Record<string, number>, _mob: Mob) {
    if (this.aiming) {
      this.processAim();
      this.aimingBeam();
      if (this.zoomLock === ZoomLock.AutozoomFreemove) {
        this.zoomingAngle = this.lastangle;
        this.setAutozoomPixelOffsetsImmediate(this.zoomingAngle);
      }
    }
  }

  override onMouseDown(object: Atom | null, _params: Record<string, number>, mob: Mob) {
    if (mob instanceof Mob) this.setUser(mob);
    // a click on the hud never gets here: only presses over the map are sent
    if (object && (mob.contents.includes(object as Movable) || object === mob)) return;
    this.startAiming();
  }

  override onMouseUp(_object: Atom | null, _params: Record<string, number>, M: Mob) {
    this.processAim();
    if (this.aimingTimeLeft <= this.aimingTimeFireThreshold && this.checkUser()) {
      this.syncAmmo();
      const target = M.client?.mouseObject ?? null;
      if (target) this.afterAttack(target, M, false, M.client?.mouseParams ?? undefined, true);
    }
    this.stopAiming();
    for (const T of this.currentTracers) T.qdel();
    this.currentTracers = [];
  }

  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>, passthrough = false) {
    // It's adjacent, is the user, or is on the user's person
    if (flag) {
      // can't shoot stuff inside us
      if (user.contents.includes(target as Movable)) return;
      // melee attack
      if (!(target instanceof Mob) || user.intent === Intent.Harm) return;
      // so we can't shoot ourselves (unless mouth selected)
      if (target === user && user.zoneSelected !== BODY_ZONE_PRECISE_MOUTH) return;
    }
    if (!passthrough && this.aimingTime > this.aimingTimeFireThreshold) return;
    if (this.lastfire > world.time + this.delay) return;
    this.lastfire = world.time;
    super.afterAttack(target, user, flag, params);
    this.stopAiming();
  }

  /** sync_ammo() */
  syncAmmo() {
    for (const AC of this.contents) if (AC instanceof BeamRifleCasing) AC.syncStats();
  }

  /** delay_penalty() */
  delayPenalty(amount: number) {
    this.aimingTimeLeft = Math.max(0, Math.min(this.aimingTimeLeft + amount, this.aimingTime));
  }
}
/** EMP_PROTECT_SELF */
const EMP_PROTECT_SELF = 1 << 0;

/** /obj/item/ammo_casing/energy/beam_rifle: the lens, its beam made to the rifle's settings */
export class BeamRifleCasing extends EnergyCasing {
  override type = "/obj/item/ammo_casing/energy/beam_rifle";
  wallPierceAmount = 0;
  wallDevastate = 0;
  aoeStructureRange = 1;
  aoeStructureDamage = 30;
  aoeFireRange = 2;
  aoeFireChance = 66;
  aoeMobRange = 1;
  aoeMobDamage = 20;
  impactStructureDamage = 50;
  projectileDamage = 40;
  projectileStun = 0;
  structurePiercing = 2;
  structureBleedCoeff = 0.7;
  doPierce = true;
  host: BeamRifle | null = null;

  /** sync_stats() */
  syncStats() {
    const BR = this.loc;
    if (!(BR instanceof BeamRifle)) {
      // stack_trace("Beam rifle syncing error"), and the reads off it runtime
      return;
    }
    this.host = BR;
    this.doPierce = BR.projectileSettingPierce;
    this.wallPierceAmount = BR.wallPierceAmount;
    this.wallDevastate = BR.wallDevastate;
    this.aoeStructureRange = BR.aoeStructureRange;
    this.aoeStructureDamage = BR.aoeStructureDamage;
    this.aoeFireRange = BR.aoeFireRange;
    this.aoeFireChance = BR.aoeFireChance;
    this.aoeMobRange = BR.aoeMobRange;
    this.aoeMobDamage = BR.aoeMobDamage;
    this.impactStructureDamage = BR.impactStructureDamage;
    this.projectileDamage = BR.projectileDamage;
    this.projectileStun = BR.projectileStun;
    this.delay = BR.delay;
    this.structurePiercing = BR.structurePiercing;
    this.structureBleedCoeff = BR.structureBleedCoeff;
  }

  override readyProj(target: Atom, user: Mob, quiet: boolean, zoneOverride = "", firedFrom: Atom | null = null) {
    super.readyProj(target, user, quiet, zoneOverride, firedFrom);
    const HS = this.BB;
    if (!(HS instanceof BeamRifleHitscan)) return;
    HS.impactDirectDamage = this.projectileDamage;
    HS.stun = this.projectileStun;
    HS.impactStructureDamage = this.impactStructureDamage;
    HS.aoeMobDamage = this.aoeMobDamage;
    // Badmin safety lock
    HS.aoeMobRange = Math.max(0, Math.min(this.aoeMobRange, 15));
    HS.aoeFireChance = this.aoeFireChance;
    HS.aoeFireRange = this.aoeFireRange;
    HS.aoeStructureDamage = this.aoeStructureDamage;
    // Badmin safety lock
    HS.aoeStructureRange = Math.max(0, Math.min(this.aoeStructureRange, 15));
    HS.wallDevastate = this.wallDevastate;
    HS.wallPierceAmount = this.wallPierceAmount;
    HS.structurePierceAmount = this.structurePiercing;
    HS.structureBleedCoeff = this.structureBleedCoeff;
    HS.doPierce = this.doPierce;
    HS.gun = this.host;
  }

  override throwProj(target: Atom, targloc: Turf | null, user: Mob, params: ClickParamsLike | null, spread: number): boolean {
    const curloc = user.getTurf();
    const BB = this.BB;
    if (!curloc || !BB) return false;
    const gun = this.loc instanceof BeamRifle ? this.loc : null;
    if (!targloc && gun) targloc = getTurfInAngle(gun.lastangle, curloc, 10);
    else if (!targloc) return false;
    let firingDir = 0;
    if (BB.firer) firingDir = BB.firer.dir;
    if (!BB.suppressed && this.firingEffectType) world.spawn(this.firingEffectType, this.getTurf(), { dir: firingDir });
    BB.preparePixelProjectile(target, user, params, spread);
    if (!BB.destroyed) BB.fire(gun ? gun.lastangle : null, null);
    this.BB = null;
    return true;
  }
}

/** /obj/item/projectile/beam/beam_rifle: the particle beam, its damage all handled by hand */
export class BeamRifleProjectile extends Projectile {
  override type = "/obj/item/projectile/beam/beam_rifle";
  gun: BeamRifle | null = null;
  /** All set to 0 so the gun can manually set them during firing */
  structurePierceAmount = 0;
  structureBleedCoeff = 0;
  structurePierce = 0;
  doPierce = true;
  wallPierceAmount = 0;
  wallPierce = 0;
  wallDevastate = 0;
  aoeStructureRange = 0;
  aoeStructureDamage = 0;
  aoeFireRange = 0;
  aoeFireChance = 0;
  aoeMobRange = 0;
  aoeMobDamage = 0;
  impactStructureDamage = 0;
  impactDirectDamage = 0;
  cached: Turf | null = null;
  readonly pierced = new Set<Atom>();

  /** AOE(): a blast at the epicenter that sears mobs, starts fires and burns structures */
  aoe(epicenter: Turf | null) {
    if (!epicenter) return;
    world.spawn("/obj/effect/temp_visual/explosion/fast", epicenter);
    // handle aoe mob damage
    for (const T of world.turfsInRange(epicenter, this.aoeMobRange)) {
      for (const L of [...T.contents]) {
        if (!(L instanceof Living)) continue;
        L.adjustFireLoss(this.aoeMobDamage);
        L.toChat(`<span class='userdanger'>${capitalize(theName(e(this.name)))} sears you!</span>`);
      }
    }
    // handle aoe fire
    for (const T of world.turfsInRange(epicenter, this.aoeFireRange)) if (prob(this.aoeFireChance)) world.spawn("/obj/effect/hotspot", T);
    for (const T of world.turfsInRange(epicenter, this.aoeStructureRange)) {
      for (const O of [...T.contents]) {
        if (!(O instanceof Obj) || O instanceof Item) continue;
        // Please don't break underfloor items!
        if (O.level === 1) continue;
        O.takeDamage(this.aoeStructureDamage * this.getDamageCoeff(O), "burn", "laser", false);
      }
    }
  }

  /** check_pierce(): through walls and structures while it has pierces left */
  checkPierce(target: Atom): boolean {
    if (!this.doPierce) return false;
    // we already pierced them go away
    if (this.pierced.has(target)) return true;
    if (target instanceof ClosedTurf) {
      if (this.wallPierce++ < this.wallPierceAmount) {
        if (prob(this.wallDevastate)) {
          if (target instanceof Wall) target.dismantleWall(true, true);
          else target.exAct(EXPLODE_HEAVY);
        }
        return true;
      }
    }
    if (target instanceof Movable) {
      const T = target.getTurf();
      if (target.density && T && !target.canPass(this, T, this.getTurf()) && !(target instanceof Mob)) {
        if (this.structurePierce < this.structurePierceAmount) {
          if (target instanceof Obj) target.takeDamage((this.impactStructureDamage + this.aoeStructureDamage) * this.structureBleedCoeff * this.getDamageCoeff(target), "burn", "energy", false);
          this.pierced.add(target);
          this.structurePierce++;
          return true;
        }
      }
    }
    return false;
  }

  /** get_damage_coeff() */
  getDamageCoeff(target: Atom) {
    if (target.isType("/obj/machinery/door")) return 0.4;
    if (target.isType("/obj/structure/window")) return 0.5;
    return 1;
  }

  /** handle_impact() */
  handleImpact(target: Atom) {
    if (target instanceof Obj) target.takeDamage(this.impactStructureDamage * this.getDamageCoeff(target), "burn", "laser", false);
    if (target instanceof Living) {
      target.adjustFireLoss(this.impactDirectDamage);
      target.emote("scream");
    }
  }

  /** handle_hit() */
  handleHit(target: Atom) {
    if (!this.cached && !target.destroyed) this.cached = target.getTurf();
    if (this.nodamage) return false;
    this.cached?.playSound("sound/effects/explosion3.ogg", 100, true);
    this.aoe(this.cached);
    if (!target.destroyed) this.handleImpact(target);
    return true;
  }

  override bump(target: Atom): boolean {
    if (this.checkPierce(target)) {
      this.permutated.add(target);
      this.trajectoryIgnoreForcemove = true;
      this.forceMove(target.loc);
      this.trajectoryIgnoreForcemove = false;
      return false;
    }
    if (!target.destroyed) this.cached = target.getTurf();
    return super.bump(target);
  }

  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (!target.destroyed) this.cached = target.getTurf();
    this.handleHit(target);
    return super.onHit(target, blocked);
  }
}

/** /obj/item/projectile/beam/beam_rifle/hitscan */
export class BeamRifleHitscan extends BeamRifleProjectile {
  override type = "/obj/item/projectile/beam/beam_rifle/hitscan";
  constantTracer = false;
  /** generate_hitscan_tracers(): a constant tracer replaces the gun's last one and stays */
  override generateHitscanTracers(cleanup = true, duration = 5, _impacting = true, highlander: boolean | null = null) {
    if (highlander === null) highlander = this.constantTracer;
    const tracer = typeof this.tracerType === "string" ? this.tracerType : (this.tracerType as { $type?: string } | null)?.$type;
    if (tracer) {
      if (highlander && this.gun instanceof BeamRifle) {
        for (const T of this.gun.currentTracers) T.qdel();
        this.gun.currentTracers = [];
        for (const [p, end] of this.beamSegments) {
          if (!end) continue;
          const PB = generateTracerBetweenPoints(p, end, tracer, this.color || null, 0, this.hitscanLightRange, this.hitscanLightColorOverride, this.hitscanLightIntensity);
          if (PB) this.gun.currentTracers.push(PB);
        }
      } else {
        for (const [p, end] of this.beamSegments) if (end) generateTracerBetweenPoints(p, end, tracer, this.color || null, duration, this.hitscanLightRange, this.hitscanLightColorOverride, this.hitscanLightIntensity);
      }
    }
    if (cleanup) this.cleanupBeamSegments();
  }
}

/** /obj/item/projectile/beam/beam_rifle/hitscan/aiming_beam: the tracer, gone at the first thing it touches */
export class AimingBeam extends BeamRifleHitscan {
  override type = "/obj/item/projectile/beam/beam_rifle/hitscan/aiming_beam";
  override constantTracer = true;
  override prehit(_target: Atom): boolean {
    this.qdel();
    return false;
  }
  override onHit(_target: Atom, _blocked = 0): BulletAct | false {
    this.qdel();
    return BulletAct.Hit;
  }
}

registerType("/obj/item/gun/energy/beam_rifle", BeamRifle);
registerType("/obj/item/ammo_casing/energy/beam_rifle", BeamRifleCasing);
registerType("/obj/item/projectile/beam/beam_rifle", BeamRifleProjectile);
registerType("/obj/item/projectile/beam/beam_rifle/hitscan", BeamRifleHitscan);
registerType("/obj/item/projectile/beam/beam_rifle/hitscan/aiming_beam", AimingBeam);
