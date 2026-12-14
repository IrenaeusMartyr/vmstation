// The peacekeeper cyborg's Hyperkinetic Dampening projector (robot_items.dm) and its field (fields/peaceborg_dampener.dm):
// damaging projectiles that come into the field are slowed and lose half their damage until they leave it, at a cost
// in energy the projector draws back from the cyborg's cell. It knocks off anyone riding the cyborg.
import type { Atom } from "../../engine/atom";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import type { Overlay } from "@vmstation/shared";
import { EAST, NORTH, NORTHEAST, NORTHWEST, SOUTH, SOUTHEAST, SOUTHWEST, WEST } from "@vmstation/shared";
import { SSfastprocess } from "../../controllers/subsystems";
import { AdvancedField, FieldShape, FieldPart, isTurfInField, makeField, type FieldChecker } from "../fields";
import { Projectile } from "../combat/weapons";
import { Living } from "../mobs/living";
import { Cyborg } from "../mobs/silicon";
import { unbuckleRider } from "../mobs/carrying";
import { doSparks } from "../effects/effects";

/** PKBORG_DAMPEN_CYCLE_DELAY */
const PKBORG_DAMPEN_CYCLE_DELAY = 20;
const FIELDS_ICON = "icons/effects/fields";

/** /datum/proximity_monitor/advanced/peaceborg_dampener. Only use square radius for this */
export class PeaceborgDampener extends AdvancedField {
  override name = "Hyperkinetic Dampener Field";
  override setupEdgeTurfs = true;
  override setupFieldTurfs = true;
  override requiresProcessing = true;
  override fieldShape = FieldShape.RadiusSquare;
  override useHostTurf = true;
  projector: ProjectileDampener | null = null;
  readonly tracked = new Set<Projectile>();

  override process() {
    if (!this.projector) this.qdel();
    const center = this.host?.getTurf();
    const ranged = new Set<Projectile>();
    if (center) for (const P of world.inRange(center, this.currentRange)) if (P instanceof Projectile) ranged.add(P);
    for (const P of [...this.tracked]) if (!ranged.has(P) || !P.loc) this.releaseProjectile(P);
    if (center) {
      for (const R of world.inRange(center, this.currentRange)) {
        if (!(R instanceof Cyborg) || !R.buckledMobs.length) continue;
        for (const L of [...R.buckledMobs]) {
          if (!(L instanceof Living)) continue;
          // I know it's bad
          L.visibleMessage(`<span class='warning'>${e(L.name)} is knocked off of ${e(R.name)} by the charge in ${e(R.name)}'s chassis induced by ${e(this.name)}!</span>`);
          L.paralyze(10);
          unbuckleRider(R, L);
          doSparks(5, false, L);
        }
      }
    }
    super.process();
  }

  override setupEdgeTurf(T: Turf) {
    super.setupEdgeTurf(T);
    const F = this.edgeTurfs.get(T)!;
    F.icon = FIELDS_ICON;
    F.iconState = edgeturfState(this.getEdgeturfDirection(T));
    F.alpha = 255;
    F.invisibility = 0;
    F.layer = 5;
    F.updateIcon();
  }

  private captureProjectile(P: Projectile, trackProjectile = true) {
    if (this.tracked.has(P)) return;
    this.projector?.dampenProjectile(P, trackProjectile);
    if (trackProjectile) this.tracked.add(P);
  }
  private releaseProjectile(P: Projectile) {
    this.projector?.restoreProjectile(P);
    this.tracked.delete(P);
  }

  /** Leaving the field: a tracked projectile is let go, and one that wasn't is dampened untracked */
  override fieldEdgeUncrossed(AM: Movable, _F: FieldChecker) {
    if (isTurfInField(AM.getTurf(), this) !== FieldPart.None || !(AM instanceof Projectile)) return;
    if (this.tracked.has(AM)) this.releaseProjectile(AM);
    else this.captureProjectile(AM, false);
  }
  /** Coming in from outside the field */
  override fieldEdgeCrossed(AM: Movable, _F: FieldChecker, oldLoc: Atom | null) {
    const staging = oldLoc?.isTurf() ? oldLoc : null;
    if (AM instanceof Projectile && !this.tracked.has(AM) && staging && isTurfInField(staging, this) === FieldPart.None) this.captureProjectile(AM);
  }
}

/** get_edgeturf_overlay() */
function edgeturfState(direction: number): string {
  switch (direction) {
    case NORTH: return "projectile_dampen_north";
    case SOUTH: return "projectile_dampen_south";
    case EAST: return "projectile_dampen_east";
    case WEST: return "projectile_dampen_west";
    case NORTHEAST: return "projectile_dampen_northeast";
    case NORTHWEST: return "projectile_dampen_northwest";
    case SOUTHEAST: return "projectile_dampen_southeast";
    case SOUTHWEST: return "projectile_dampen_southwest";
    default: return "projectile_dampen_generic";
  }
}

/** /obj/item/borg/projectile_dampen */
export class ProjectileDampener extends Item {
  override type = "/obj/item/borg/projectile_dampen";
  maxenergy = 1500;
  energy = 1500;
  energyRecharge = 7.5;
  energyRechargeCyborgDrainCoefficient = 0.4;
  cyborgCellCriticalPercentage = 0.05;
  host: Atom | null = null;
  dampeningField: PeaceborgDampener | null = null;
  projectileDamageCoefficient = 0.5;
  /** Lasers get half their damage chopped off, drains 50 power a tick. Fields are processed five times a second */
  projectileDamageTickEcostCoefficient = 2;
  /** The higher, the slower the projectile */
  projectileSpeedCoefficient = 1.5;
  projectileTickSpeedEcost = 15;
  /** Each tracked projectile and its damage before dampening */
  readonly tracked = new Map<Projectile, number>();
  private readonly projectileEffect: Overlay = { icon: FIELDS_ICON, state: "projectile_dampen_effect" };
  /** The overlay as each projectile got it, so it can be taken off again */
  private readonly effectOn = new WeakMap<Projectile, Overlay>();
  fieldRadius = 3;
  active = false;
  cycleDelay = 0;

  override initialize() {
    super.initialize();
    this.iconState = "shield0";
    SSfastprocess.processing.add(this);
    this.host = this.loc;
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }

  override attackSelf(user: Mob) {
    if (this.cycleDelay > world.time) return user.toChat(`<span class='boldwarning'>${e(this.name)} is still recycling its projectors!</span>`);
    this.cycleDelay = world.time + PKBORG_DAMPEN_CYCLE_DELAY;
    if (!this.active) {
      if (!(user instanceof Living) || !user.buckledMobs.length) this.activateField();
      else user.toChat(`<span class='warning'>${e(this.name)}'s safety cutoff prevents you from activating it due to living beings being ontop of you!</span>`);
    } else this.deactivateField();
    this.updateIconState();
    this.updateIcon();
    user.toChat(`<span class='boldnotice'>You ${this.active ? "activate" : "deactivate"} ${e(this.name)}.</span>`);
  }
  override updateIconState() {
    this.iconState = `shield${this.active ? 1 : 0}`;
  }

  private activateField() {
    this.dampeningField?.qdel();
    this.dampeningField = makeField(() => new PeaceborgDampener(), { currentRange: this.fieldRadius, host: this, projector: this });
    const owner = this.getHost();
    if (owner) owner.module.allowRiding = false;
    this.active = true;
  }
  deactivateField() {
    this.dampeningField?.qdel();
    this.dampeningField = null;
    this.visibleMessage(`<span class='warning'>The ${e(this.name)} shuts off!</span>`);
    for (const P of [...this.tracked.keys()]) this.restoreProjectile(P);
    this.active = false;
    const owner = this.getHost();
    if (owner) owner.module.allowRiding = true;
  }

  private getHost(): Cyborg | null {
    if (this.host instanceof Cyborg) return this.host;
    if (this.host?.loc instanceof Cyborg) return this.host.loc;
    return null;
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.host = this.loc;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.host = this.loc;
  }
  override onMobDeath(L: Mob, gibbed: boolean) {
    this.deactivateField();
    super.onMobDeath(L, gibbed);
  }

  process() {
    this.processRecharge();
    this.processUsage();
    this.updateLocation();
  }
  private updateLocation() {
    this.dampeningField?.handleMove();
  }
  private processUsage() {
    let usage = 0;
    for (const [P, damage] of this.tracked) {
      // No damage
      if (!P.stun && P.nodamage) continue;
      usage += this.projectileTickSpeedEcost;
      usage += damage * this.projectileDamageTickEcostCoefficient;
    }
    this.energy = Math.max(0, Math.min(this.maxenergy, this.energy - usage));
    if (this.energy <= 0) {
      this.deactivateField();
      this.visibleMessage(`<span class='warning'>${e(this.name)} blinks "ENERGY DEPLETED".</span>`);
    }
  }
  private processRecharge() {
    if (!(this.host instanceof Cyborg)) {
      if (this.host?.loc instanceof Cyborg) this.host = this.host.loc;
      else {
        this.energy = Math.max(0, Math.min(this.maxenergy, this.energy + this.energyRecharge));
        return;
      }
    }
    const cell = (this.host as Cyborg).cell;
    if (cell && cell.charge >= cell.maxcharge * this.cyborgCellCriticalPercentage && this.energy < this.maxenergy) {
      cell.use(this.energyRecharge * this.energyRechargeCyborgDrainCoefficient);
      this.energy += this.energyRecharge;
    }
  }

  dampenProjectile(P: Projectile, trackProjectile = true) {
    if (this.tracked.has(P)) return;
    if (trackProjectile) this.tracked.set(P, P.damage);
    P.damage *= this.projectileDamageCoefficient;
    P.speed *= this.projectileSpeedCoefficient;
    const overlay = { ...this.projectileEffect };
    this.effectOn.set(P, overlay);
    P.addOverlay(overlay);
  }
  restoreProjectile(P: Projectile) {
    this.tracked.delete(P);
    P.damage *= 1 / this.projectileDamageCoefficient;
    P.speed *= 1 / this.projectileSpeedCoefficient;
    const overlay = this.effectOn.get(P);
    if (overlay) P.cutOverlay(overlay);
    this.effectOn.delete(P);
  }
}

/** The debug projector */
export class DebugProjectileDampener extends ProjectileDampener {
  override type = "/obj/item/borg/projectile_dampen/debug";
  override maxenergy = 50000;
  override energy = 50000;
  override energyRecharge = 5000;
}

registerType("/obj/item/borg/projectile_dampen", ProjectileDampener);
registerType("/obj/item/borg/projectile_dampen/debug", DebugProjectileDampener);
