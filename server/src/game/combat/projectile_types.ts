// Projectile subtypes with their own procs (modules/projectiles/projectile: beams.dm, bullets/dart_syringe.dm,
// bullets/dnainjector.dm, bullets/grenade.dm, bullets/_incendiary.dm, bullets/revolver.dm, bullets/shotgun.dm,
// bullets/sniper.dm, bullets/special.dm, reusable/foam_dart.dm, energy/nuclear_particle.dm, special/curse.dm,
// special/gravity.dm, special/meteor.dm, special/mindflayer.dm, special/plasma.dm, special/rocket.dm,
// special/wormhole.dm)
import { BulletAct, type Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { pathOf, typeExists } from "../../engine/typetree";
import { dirTo } from "@vmstation/shared";
import { Projectile } from "./weapons";
import { ReusableProjectile } from "../mining/dwarf_industry";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { Mecha } from "../mecha/mecha";
import { Structure } from "../objects/structures";
import { Mineral } from "../turfs/turfs";
import { Reagents } from "../reagents/holder";
import { ReagentFlag } from "../reagents/reagent_flags";
import { ReagentMethod } from "../reagents/reagent";
import { explosion, empulse, EXPLODE_HEAVY } from "../explosion";
import { addMoodEvent } from "../mood";
import { HULK } from "../genetics/mutation";
import { HULK_SHOUTS } from "../../engine/obj";
import { StatusFlag } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { MovementType } from "../../engine/movable";
import { hotspotExpose } from "../atmos/air";
import { slip } from "../slippery";
import { GALOSHES_DONT_HELP, SLIDE } from "../components/slippery";
import { doSparks } from "../effects/effects";
import { beam, type Beam } from "../effects/beam";
import { gasHooks } from "../atmos/gas";
import { aAn, getEdgeTargetTurf, pick, prob, rand, shakeCamera, theName, capitalize } from "../util";
import { escapeHtml } from "../../engine/atom";
import type { DnaInjector } from "../genetics/console";
import { addImage, removeImage, playSoundLocal, halSelfDelusion, halDeath, type ViewerImage } from "../hallucination";

const e = escapeHtml;
const CARDINALS = [1, 2, 4, 8];
const DIAGONALS = [5, 6, 9, 10];

/** SpinAnimation(speed = 10, loops = -1): a turn a second, in three segments, for ever */
function spinAnimation(A: Atom, speed = 10) {
  world.fx({ kind: "animate", id: A.id, loop: true, offsets: Array.from({ length: 3 }, (_, i) => ({ px: 0, py: 0, turn: 120 * (i + 1), ms: (speed * 100) / 3 })) }, A);
}

/** get_step_away(M, ref): the turf a step from M directly away from ref */
const getStepAway = (M: Atom, ref: Atom): Turf | null => M.getTurf()?.getStep(dirTo(ref.x, ref.y, M.x, M.y)) ?? null;

// ---- beams.dm ----
/** /obj/item/projectile/beam/laser: sets carbons alight, scorches walls */
export class LaserBeam extends Projectile {
  override type = "/obj/item/projectile/beam/laser";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Carbon) target.igniteMob();
    else if (target.isTurf()) this.impactEffectType = "/obj/effect/temp_visual/impact_effect/red_laser/wall";
    return r;
  }
}
/** /obj/item/projectile/beam/emitter */
export class EmitterBeam extends Projectile {
  override type = "/obj/item/projectile/beam/emitter";
  /** don't want the emitters to miss */
  override singularityPull() {}
}
/** /obj/item/projectile/beam/lasertag: only tells on the other team's vests */
export class LasertagBeam extends Projectile {
  override type = "/obj/item/projectile/beam/lasertag";
  suitTypes: unknown[] = ["/obj/item/clothing/suit/redtag", "/obj/item/clothing/suit/bluetag"];
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Human) {
      const suit = target.slots.wear_suit;
      if (suit && this.suitTypes.map((t) => pathOf(t)).includes(suit.type)) target.adjustStaminaLoss(34);
    }
    return r;
  }
}
/** /obj/item/projectile/beam/pulse: blows through walls and structures */
export class PulseBeam extends Projectile {
  override type = "/obj/item/projectile/beam/pulse";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (!target.destroyed && (target.isTurf() || target instanceof Structure)) target.exAct(EXPLODE_HEAVY);
    return r;
  }
}
/** /obj/item/projectile/beam/pulse/heavy: pierces until its life runs out */
export class HeavyPulseBeam extends PulseBeam {
  override type = "/obj/item/projectile/beam/pulse/heavy";
  life = 20;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    this.life -= 10;
    let r: BulletAct | false = false;
    if (this.life > 0) r = BulletAct.ForcePierce;
    super.onHit(target, blocked);
    return r;
  }
}
/** /obj/item/projectile/beam/instakill: the instagib laser */
export class InstakillBeam extends Projectile {
  override type = "/obj/item/projectile/beam/instakill";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Carbon) {
      target.visibleMessage(`<span class='danger'>${e(target.name)} explodes into a shower of gibs!</span>`);
      target.gib();
    }
    return r;
  }
}
/** /obj/item/projectile/beam/mindflayer */
export class MindflayerBeam extends Projectile {
  override type = "/obj/item/projectile/beam/mindflayer";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Human) {
      target.adjustOrganLoss("brain", 20);
      target.hallucination += 30;
    }
    return r;
  }
}

// ---- stun.dm, ion.dm ----
/** /obj/item/projectile/energy/electrode: sparks off whatever isn't a mob, a tased mood and the jitters on a carbon */
export class Electrode extends Projectile {
  override type = "/obj/item/projectile/energy/electrode";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    // Fully blocked by mob or collided with dense object - burst into sparks!
    if (!(target instanceof Mob) || blocked >= 100) doSparks(1, true, this);
    else if (target instanceof Carbon) {
      addMoodEvent(target, "tased", "/datum/mood_event/tased");
      world.events.emit("minorShock", target);
      if (target instanceof Human && target.hasMutation(HULK)) target.say(pick(HULK_SHOUTS));
      else if (target.statusFlags & StatusFlag.CanKnockdown && !target.hasTrait(Trait.StunImmune)) {
        const jitter = this.jitter;
        target.addTimer(() => target.doJitterAnimation(jitter), 5);
      }
    }
    return r;
  }
  /** to ensure the bolt sparks when it reaches the end of its range if it didn't hit a target yet */
  override onRange() {
    doSparks(1, true, this);
    super.onRange();
  }
}
/** /obj/item/projectile/ion: an EMP where it lands */
export class IonBolt extends Projectile {
  override type = "/obj/item/projectile/ion";
  empRadius = 1;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    empulse(target, this.empRadius, this.empRadius);
    return BulletAct.Hit;
  }
}
/** /obj/item/projectile/bullet/mime: silences */
export class MimeBullet extends Projectile {
  override type = "/obj/item/projectile/bullet/mime";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Carbon) target.silent = Math.max(target.silent, 10);
    return r;
  }
}

// ---- dart_syringe.dm and dnainjector.dm ----
/** /obj/item/projectile/bullet/dart: injects its reagents, or reacts them where it's deflected */
export class DartProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/dart";
  piercing = false;
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(50, this, ReagentFlag.NoReact);
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target instanceof Carbon) {
      // not completely blocked
      if (blocked !== 100) {
        // Pass the hit zone to see if it can inject by whether it hit the head or the body
        if (target.canInject(null, false, this.defZone, this.piercing)) {
          super.onHit(target, blocked);
          this.reagents?.reaction(target, ReagentMethod.Inject);
          this.reagents?.transferTo(target.reagents!, this.reagents.total);
          return BulletAct.Hit;
        }
        blocked = 100;
        target.visibleMessage(`<span class='danger'>${capitalize(theName(e(this.name)))} was deflected!</span>`, `<span class='userdanger'>You were protected against ${theName(e(this.name))}!</span>`);
      }
    }
    super.onHit(target, blocked);
    if (this.reagents) {
      this.reagents.flags &= ~ReagentFlag.NoReact;
      this.reagents.handleReactions();
    }
    return BulletAct.Hit;
  }
}
/** /obj/item/projectile/bullet/dart/metalfoam */
export class MetalfoamDart extends DartProjectile {
  override type = "/obj/item/projectile/bullet/dart/metalfoam";
  override initialize() {
    super.initialize();
    this.reagents!.add("/datum/reagent/aluminium", 15);
    this.reagents!.add("/datum/reagent/foaming_agent", 5);
    this.reagents!.add("/datum/reagent/toxin/acid/fluacid", 5);
  }
}
/** /obj/item/projectile/bullet/dnainjector: the injector it carries goes in */
export class DnaInjectorProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/dnainjector";
  injector: DnaInjector | null = null;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target instanceof Carbon) {
      if (blocked !== 100) {
        if (target.canInject(null, false, this.defZone, false)) {
          // inject() reads the firer's key: no firer, a runtime
          if (!(this.firer instanceof Mob)) return false;
          if (this.injector?.inject(target, this.firer)) {
            this.injector.qdel();
            this.injector = null;
            return BulletAct.Hit;
          }
        } else {
          blocked = 100;
          target.visibleMessage(`<span class='danger'>${capitalize(theName(e(this.name)))} was deflected!</span>`, `<span class='userdanger'>You were protected against ${theName(e(this.name))}!</span>`);
        }
      }
    }
    return super.onHit(target, blocked);
  }
  override destroy() {
    this.injector?.qdel();
    this.injector = null;
    super.destroy();
  }
}

// ---- explosive rounds: grenade.dm, rocket.dm, shotgun.dm ----
/** /obj/item/projectile/bullet/a40mm */
export class A40mmProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/a40mm";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    explosion(target, -1, 0, 2, 1, true, false, 3);
    return BulletAct.Hit;
  }
}
/** /obj/item/projectile/bullet/gyro: the explosive bolt */
export class GyroProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/gyro";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    explosion(target, -1, 0, 2);
    return BulletAct.Hit;
  }
}
/** /obj/item/projectile/bullet/a84mm: the HEDP rocket, hard on mechs and silicons */
export class A84mmProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/a84mm";
  antiArmourDamage = 200;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    explosion(target, -1, 1, 3, 1, true, false, 4);
    if (target instanceof Mecha) target.takeDamage(this.antiArmourDamage);
    if (target instanceof Silicon) target.takeOverallDamage(this.antiArmourDamage * 0.75, this.antiArmourDamage * 0.25);
    return BulletAct.Hit;
  }
}
/** /obj/item/projectile/bullet/a84mm_he: the HE missile */
export class A84mmHeProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/a84mm_he";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    // if the target isn't alive, so is a wall or something
    if (!(target instanceof Living)) explosion(target, 0, 1, 2, 4);
    else explosion(target, 0, 0, 2, 4);
    return BulletAct.Hit;
  }
}
/** /obj/item/projectile/bullet/a84mm_br: only goes off on something sturdy, otherwise it breaks */
export class A84mmBrProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/a84mm_br";
  sturdy = ["/turf/closed", "/obj/mecha", "/obj/machinery/door", "/obj/machinery/door/poddoor/shutters"];
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    for (const i of this.sturdy) {
      if (target.isType(i)) {
        explosion(target, 0, 1, 1, 2);
        return BulletAct.Hit;
      }
    }
    world.spawn("/obj/item/broken_missile", this.getTurf());
    return false;
  }
}
/** /obj/item/projectile/bullet/shotgun_frag12 */
export class Frag12Projectile extends Projectile {
  override type = "/obj/item/projectile/bullet/shotgun_frag12";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    super.onHit(target, blocked);
    explosion(target, -1, 0, 1);
    return BulletAct.Hit;
  }
}
/** /obj/item/projectile/bullet/shotgun_meteorslug: knocks what it hits back */
export class MeteorslugProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/shotgun_meteorslug";
  override initialize() {
    super.initialize();
    spinAnimation(this);
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Movable) {
      const away = getStepAway(target, this);
      const throwTarget = away ? getEdgeTargetTurf(target, dirTo(this.x, this.y, away.x, away.y)) : null;
      target.safeThrowAt(throwTarget, 3, 2);
    }
    return r;
  }
}

// ---- _incendiary.dm and revolver.dm ----
/** /obj/item/projectile/bullet/incendiary: sets them alight, and a flaming trail behind it */
export class IncendiaryProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/incendiary";
  fireStacks = 4;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Carbon) {
      target.adjustFireStacks(this.fireStacks);
      target.igniteMob();
    }
    return r;
  }
  override afterStepTowards() {
    const location = this.getTurf();
    if (location) {
      world.spawn("/obj/effect/hotspot", location);
      hotspotExpose(location, 700, 50, true);
    }
  }
}
/** /obj/item/projectile/bullet/c38/trac: leaves a tracking implant in them */
export class C38TracProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/c38/trac";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    // M.implants on whatever it hit: a runtime on anything without them
    if (!(target instanceof Living)) return r;
    // checks if the target already contains a tracking implant
    if (target.implants.some((TI) => TI.isType("/obj/item/implant/tracking/c38"))) return r;
    const imp = world.spawn<Item & { implant(L: Living): boolean }>("/obj/item/implant/tracking/c38", target);
    imp.implant(target);
    return r;
  }
}
/** /obj/item/projectile/bullet/c38/hotshot: similar to incendiary bullets, but do not leave a flaming trail */
export class C38HotshotProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/c38/hotshot";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Carbon) {
      target.adjustFireStacks(6);
      target.igniteMob();
    }
    return r;
  }
}
/** /obj/item/projectile/bullet/c38/iceblox: see /obj/item/projectile/temp for the original code */
export class C38IcebloxProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/c38/iceblox";
  override temperature = 100;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Living) target.adjustBodytemperature(((100 - blocked) / 100) * (this.temperature - target.bodytemperature));
    return r;
  }
}

// ---- shotgun.dm, sniper.dm, special.dm ----
/** /obj/item/projectile/bullet/pellet: weaker with every tile */
export class PelletProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/pellet";
  tileDropoff = 0.75;
  tileDropoffS = 0.5;
  override rangeStep(): boolean {
    const r = super.rangeStep();
    if (this.damage > 0) this.damage -= this.tileDropoff;
    if (this.stamina > 0) this.stamina -= this.tileDropoffS;
    if (this.damage < 0 && this.stamina < 0) {
      if (!this.destroyed) this.qdel();
      return false;
    }
    return r;
  }
}
/** /obj/item/projectile/bullet/pellet/shotgun_improvised: goes anywhere from one tile to eight */
export class ImprovisedPelletProjectile extends PelletProjectile {
  override type = "/obj/item/projectile/bullet/pellet/shotgun_improvised";
  override initialize() {
    super.initialize();
    this.range = rand(1, 8);
  }
  override onRange() {
    doSparks(1, true, this);
    super.onRange();
  }
}
/** /obj/item/projectile/bullet/p50: breaks what it hits */
export class P50Projectile extends Projectile {
  override type = "/obj/item/projectile/bullet/p50";
  breakthings = true;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target instanceof Obj && blocked !== 100 && this.breakthings) target.takeDamage(80, "brute", "bullet", false);
    return super.onHit(target, blocked);
  }
}
/** /obj/item/projectile/bullet/p50/soporific: puts them to sleep */
export class P50SoporificProjectile extends P50Projectile {
  override type = "/obj/item/projectile/bullet/p50/soporific";
  override breakthings = false;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (blocked !== 100 && target instanceof Living) target.sleeping(400);
    return super.onHit(target, blocked);
  }
}
/** /obj/item/projectile/bullet/honker: the banana that slips whoever it hits */
export class HonkerProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/honker";
  override initialize() {
    super.initialize();
    spinAnimation(this);
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mob) slip(target, 100, target.loc, GALOSHES_DONT_HELP | SLIDE, 0, false);
    return r;
  }
}

// ---- reusable/foam_dart.dm ----
/** /obj/item/projectile/bullet/reusable/foam_dart: lands as a dart, cap, pen and all */
export class FoamDartProjectile extends ReusableProjectile {
  override type = "/obj/item/projectile/bullet/reusable/foam_dart";
  modified = false;
  pen: Item | null = null;
  override handleDrop() {
    if (this.dropped) return;
    const T = this.getTurf();
    this.dropped = true;
    const path = pathOf(this.ammoType);
    if (!path || !typeExists(path)) return;
    const newcasing = world.spawn<Item & { modified: boolean; BB: Projectile | null }>(path, T);
    newcasing.modified = this.modified;
    const newdart = newcasing.BB as FoamDartProjectile | null;
    if (!newdart) return;
    newdart.modified = this.modified;
    newdart.damage = this.damage;
    newdart.nodamage = this.nodamage;
    newdart.damageType = this.damageType;
    if (this.pen) {
      newdart.pen = this.pen;
      this.pen.forceMove(newdart);
      this.pen = null;
    }
    newdart.updateIcon();
  }
  override destroy() {
    this.pen = null;
    super.destroy();
  }
}

// ---- energy/nuclear_particle.dm ----
/** /obj/item/projectile/energy/nuclear_particle: a deadly side effect of fusion */
export class NuclearParticle extends Projectile {
  override type = "/obj/item/projectile/energy/nuclear_particle";
  private static readonly particleColors: Record<string, string> = {
    red: "#FF0000",
    blue: "#00FF00",
    green: "#0000FF",
    yellow: "#FFFF00",
    cyan: "#00FFFF",
    purple: "#FF00FF",
  };
  override initialize() {
    super.initialize();
    // Random color time!
    const ourColor = NuclearParticle.particleColors[pick(Object.keys(NuclearParticle.particleColors))];
    this.color = ourColor;
    // Range of 4, brightness of 3 - Same range as a flashlight
    this.lightRange = 4;
    this.lightPower = 3;
    this.lightColor = ourColor;
  }
}
/** fire_nuclear_particle(): used by fusion to fire random nuclear particles. Fires one particle in a random direction */
gasHooks.fireNuclearParticle = (location, angle = rand(0, 360)) => {
  const P = world.spawn<NuclearParticle>("/obj/item/projectile/energy/nuclear_particle", location as Atom);
  P.fire(angle);
};

// ---- special/curse.dm ----
/** /obj/item/projectile/curse_hand: the necropolis curse's grasping hand, its arm reaching back to where it came from */
export class CurseHand extends Projectile {
  override type = "/obj/item/projectile/curse_hand";
  arm: Beam | null = null;
  handedness = 0;
  override initialize() {
    super.initialize();
    this.movementType |= MovementType.Unstoppable;
    this.handedness = prob(50) ? 1 : 0;
    this.iconState = `cursehand${this.handedness}`;
  }
  override fire(angle: number | null = null, directTarget: Atom | null = null) {
    if (this.starting) this.arm = beam(this.starting, this, `curse${this.handedness}`, "icons/effects/beam.dmi", Infinity, Infinity, "/obj/effect/ebeam/curse_arm");
    super.fire(angle, directTarget);
  }
  override prehit(target: Atom): boolean {
    if (target === this.original) this.movementType &= ~MovementType.Unstoppable;
    else if (!target.isTurf()) return false;
    return super.prehit(target);
  }
  override destroy() {
    if (this.arm) {
      this.arm.end();
      this.arm = null;
    }
    if (this.movementType & MovementType.Unstoppable) this.playSound("sound/effects/curse3.ogg", 25, true, -1);
    const T = this.getTurf()?.getStep(this.dir) ?? null;
    const hand = world.spawn("/obj/effect/temp_visual/dir_setting/curse/hand", T, { dir: this.dir });
    // update_icon(): the hand of the same side
    hand.iconState = `${hand.iconState}${this.handedness}`;
    const starting = this.starting;
    if (starting) {
      for (const G of [...starting.contents]) if (G.isType("/obj/effect/temp_visual/dir_setting/curse/grasp_portal")) G.qdel();
      world.spawn("/obj/effect/temp_visual/dir_setting/curse/grasp_portal/fading", starting, { dir: this.dir });
      if (T) {
        const D = beam(starting, T, `curse${this.handedness}`, "icons/effects/beam.dmi", 32, Infinity, "/obj/effect/ebeam/curse_arm", 1);
        for (const B of D.elements) world.fx({ kind: "animate", id: B.id, offsets: [{ px: B.pixelX, py: B.pixelY, alpha: 0, ms: 3200 }] }, B);
      }
    }
    super.destroy();
  }
}

// ---- special/gravity.dm ----
/** The gravity gun's bolts: everything loose within its power thrown, one way or another */
abstract class GravityBolt extends Projectile {
  T: Turf | null = null;
  power = 4;
  thrownItems = new Set<Movable>();
  override initialize() {
    super.initialize();
    // Hard-coded maximum power so servers can't be crashed by trying to throw the entire Z level's items
    const C = this.loc as (Atom & { gun?: { power: number } | null }) | null;
    if (C?.isType(this.casingType) && C.gun) this.power = Math.min(C.gun.power, 15);
  }
  protected abstract readonly casingType: string;
  protected abstract throwTargetFor(A: Movable): Turf | null;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    this.T = this.getTurf();
    const T = this.T;
    if (!T) return r;
    for (const F of world.turfsInRange(T, this.power)) {
      for (const A of [...F.contents]) {
        if (A === this || (this.firer && A === this.firer) || A.anchored || this.thrownItems.has(A)) continue;
        // because (ismob(A) && A:mob_negates_gravity()) is a recipe for bugs
        if (A instanceof Living && A.mobNegatesGravity()) continue;
        A.safeThrowAt(this.throwTargetFor(A), this.power + 1, 1, null, true, false, null, MOVE_FORCE_EXTREMELY_STRONG);
        this.thrownItems.add(A);
      }
    }
    for (const F of world.turfsInRange(T, this.power)) world.spawn("/obj/effect/temp_visual/gravpush", F);
    return r;
  }
}
/** MOVE_FORCE_EXTREMELY_STRONG */
const MOVE_FORCE_EXTREMELY_STRONG = 10000 * 3;
/** /obj/item/projectile/gravityrepulse: everything flung away */
export class GravityRepulse extends GravityBolt {
  override type = "/obj/item/projectile/gravityrepulse";
  protected readonly casingType = "/obj/item/ammo_casing/energy/gravity/repulse";
  protected throwTargetFor(A: Movable) {
    const away = getStepAway(A, this);
    return away ? getEdgeTargetTurf(this, dirTo(this.x, this.y, away.x, away.y)) : null;
  }
}
/** /obj/item/projectile/gravityattract: everything pulled in */
export class GravityAttract extends GravityBolt {
  override type = "/obj/item/projectile/gravityattract";
  protected readonly casingType = "/obj/item/ammo_casing/energy/gravity/attract";
  protected throwTargetFor() {
    return this.T;
  }
}
/** /obj/item/projectile/gravitychaos: everything flung every which way */
export class GravityChaos extends GravityBolt {
  override type = "/obj/item/projectile/gravitychaos";
  protected readonly casingType = "/obj/item/ammo_casing/energy/gravity/chaos";
  protected throwTargetFor(A: Movable) {
    return getEdgeTargetTurf(A, pick(CARDINALS));
  }
}

// ---- special/meteor.dm, plasma.dm, wormhole.dm ----
/** /obj/item/projectile/meteor: blows up whatever it runs into */
export class MeteorProjectile extends Projectile {
  override type = "/obj/item/projectile/meteor";
  override bump(A: Atom): boolean {
    if (A === this.firer) {
      this.forceMove(A.loc);
      return false;
    }
    A.exAct(EXPLODE_HEAVY);
    this.playSound("sound/effects/meteorimpact.ogg", 40, true);
    const T = this.getTurf();
    if (T) for (const F of world.turfsInRange(T, 10)) for (const M of F.contents) if (M instanceof Mob && !M.stat) shakeCamera(M, 3, 1);
    this.qdel();
    return true;
  }
}
/** /obj/item/projectile/plasma: mines through rock, going further for every tile it mines */
export class PlasmaProjectile extends Projectile {
  override type = "/obj/item/projectile/plasma";
  /** mines this many additional tiles of rock */
  mineRange = 3;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mineral) {
      target.getsDrilled(this.firer instanceof Mob ? this.firer : null);
      if (this.mineRange) {
        this.mineRange--;
        this.range++;
      }
      if (this.range > 0) return BulletAct.ForcePierce;
    }
    return r;
  }
}
/** /obj/item/projectile/beam/wormhole: opens a portal of its colour where it lands */
export class WormholeBeam extends Projectile {
  override type = "/obj/item/projectile/beam/wormhole";
  gun: { createPortal(W: Projectile, target: Turf): void } | null = null;
  override onHit(_target: Atom, _blocked = 0): BulletAct | false {
    if (!this.gun) {
      this.qdel();
      return false;
    }
    const T = this.getTurf();
    if (T) this.gun.createPortal(this, T);
    return false;
  }
}

// ---- special/hallucination.dm ----
const ABOVE_MOB_LAYER = 4.1;
/** /obj/item/projectile/hallucination: a shot only the hallucinating can see, hear and feel */
export class HallucinationProjectile extends Projectile {
  override type = "/obj/item/projectile/hallucination";
  halIconState: string | null = null;
  fakeIcon: ViewerImage | null = null;
  halTarget: Living | null = null;
  halFireSound: string | null = null;
  halHitsound: string | null = null;
  halHitsoundWall: string | null = null;
  halImpactEffect: string | null = null;
  halImpactEffectWall: string | null = null;
  hitDuration = 0;
  hitDurationWall = 0;

  override fire(angle: number | null = null, directTarget: Atom | null = null) {
    super.fire(angle, directTarget);
    if (this.halTarget?.client && !this.destroyed) this.fakeIcon = addImage(this.halTarget, { on: this, overlay: { icon: "icons/obj/projectiles", state: this.halIconState ?? "", layer: ABOVE_MOB_LAYER, color: this.color || undefined } });
  }
  override destroy() {
    if (this.halTarget?.client) removeImage(this.halTarget, this.fakeIcon);
    this.fakeIcon = null;
    super.destroy();
  }
  override bump(A: Atom): boolean {
    const t = this.halTarget;
    if (t) {
      if (!(A instanceof Mob)) {
        if (this.halHitsoundWall) playSoundLocal(t, this.loc as Atom | null, this.halHitsoundWall, 40, true);
        if (this.halImpactEffectWall) void this.spawnHit(A, true);
      } else if (A === t) {
        if (this.halHitsound) playSoundLocal(t, A, this.halHitsound, 100, true);
        this.targetOnHit(A);
      }
    }
    this.qdel();
    return true;
  }
  /** target_on_hit() */
  targetOnHit(M: Mob) {
    const t = this.halTarget!;
    if (M === t) {
      t.toChat(`<span class='userdanger'>${e(M.name)} is hit by ${aAn(this.name)} in the chest!</span>`);
      this.halApplyEffect();
    } else if (world.mobsInView(t, 7).includes(M)) t.toChat(`<span class='danger'>${e(M.name)} is hit by ${aAn(this.name)} in the chest!!</span>`);
    if (this.damageType === "brute") {
      let splatterDir = this.dir;
      const MT = M.getTurf();
      if (this.starting && MT) splatterDir = dirTo(this.starting.x, this.starting.y, MT.x, MT.y);
      void this.spawnBlood(M, splatterDir);
    } else if (this.halImpactEffect) void this.spawnHit(M, false);
  }
  /** spawn_blood(): a splatter drifting off them the way the shot went */
  async spawnBlood(M: Mob, setDir: number) {
    const t = this.halTarget!;
    if (!t.client) return;
    const splatterIconState = DIAGONALS.includes(setDir) ? `splatter${pick([1, 2, 6])}` : `splatter${pick([3, 4, 5])}`;
    // the shot's own layer raised on a southward splatter, as written
    if (setDir & 2) this.layer = ABOVE_MOB_LAYER;
    // animate(blood, pixel_x = 16 the way it went, alpha = 0, time = 5): a client image can't be animated for one
    // viewer here, so it holds where it starts for those five deciseconds
    const blood = addImage(t, { on: M, overlay: { icon: "icons/effects/blood", state: splatterIconState, layer: ABOVE_MOB_LAYER } });
    await new Promise<void>((r) => setTimeout(r, 500));
    removeImage(t, blood);
  }
  /** spawn_hit() */
  async spawnHit(A: Atom, isWall: boolean) {
    const t = this.halTarget!;
    if (!t.client) return;
    const state = isWall ? this.halImpactEffectWall : this.halImpactEffect;
    const hitEffect = addImage(t, { on: A, overlay: { icon: "icons/effects/blood", state: state ?? "", layer: ABOVE_MOB_LAYER, px: A.pixelX + rand(-4, 4), py: A.pixelY + rand(-4, 4) } });
    await new Promise<void>((r) => setTimeout(r, (isWall ? this.hitDurationWall : this.hitDuration) * 100));
    removeImage(t, hitEffect);
  }
  /** hal_apply_effect() */
  halApplyEffect() {}
}
export class HallucinationBullet extends HallucinationProjectile {
  override type = "/obj/item/projectile/hallucination/bullet";
  override halApplyEffect() {
    this.halTarget!.adjustStaminaLoss(60);
  }
}
export class HallucinationLaser extends HallucinationProjectile {
  override type = "/obj/item/projectile/hallucination/laser";
  override halApplyEffect() {
    this.halTarget!.adjustStaminaLoss(20);
    this.halTarget!.blurEyes(2);
  }
}
export class HallucinationTaser extends HallucinationProjectile {
  override type = "/obj/item/projectile/hallucination/taser";
  override halApplyEffect() {
    const t = this.halTarget!;
    t.paralyze(100);
    t.stuttering += 20;
    if (t instanceof Human && t.hasMutation(HULK)) t.say(pick(HULK_SHOUTS));
    else if (t.statusFlags & StatusFlag.CanKnockdown && !t.hasTrait(Trait.StunImmune)) t.addTimer(() => t.doJitterAnimation(20), 5);
  }
}
export class HallucinationDisabler extends HallucinationProjectile {
  override type = "/obj/item/projectile/hallucination/disabler";
  override halApplyEffect() {
    this.halTarget!.adjustStaminaLoss(25);
  }
}
export class HallucinationEbow extends HallucinationProjectile {
  override type = "/obj/item/projectile/hallucination/ebow";
  override halApplyEffect() {
    const t = this.halTarget!;
    t.paralyze(100);
    t.stuttering += 5;
    t.adjustStaminaLoss(8);
  }
}
export class HallucinationChange extends HallucinationProjectile {
  override type = "/obj/item/projectile/hallucination/change";
  override halApplyEffect() {
    void halSelfDelusion(this.halTarget!, undefined, 300, false);
  }
}
export class HallucinationDeath extends HallucinationProjectile {
  override type = "/obj/item/projectile/hallucination/death";
  override halApplyEffect() {
    void halDeath(this.halTarget!);
  }
}

registerType("/obj/item/projectile/beam/laser", LaserBeam);
registerType("/obj/item/projectile/beam/emitter", EmitterBeam);
registerType("/obj/item/projectile/beam/lasertag", LasertagBeam);
registerType("/obj/item/projectile/energy/electrode", Electrode);
registerType("/obj/item/projectile/ion", IonBolt);
registerType("/obj/item/projectile/bullet/mime", MimeBullet);
registerType("/obj/item/projectile/beam/pulse", PulseBeam);
registerType("/obj/item/projectile/beam/pulse/heavy", HeavyPulseBeam);
registerType("/obj/item/projectile/beam/instakill", InstakillBeam);
registerType("/obj/item/projectile/beam/mindflayer", MindflayerBeam);
registerType("/obj/item/projectile/bullet/dart", DartProjectile);
registerType("/obj/item/projectile/bullet/dart/metalfoam", MetalfoamDart);
registerType("/obj/item/projectile/bullet/dnainjector", DnaInjectorProjectile);
registerType("/obj/item/projectile/bullet/a40mm", A40mmProjectile);
registerType("/obj/item/projectile/bullet/gyro", GyroProjectile);
registerType("/obj/item/projectile/bullet/a84mm", A84mmProjectile);
registerType("/obj/item/projectile/bullet/a84mm_he", A84mmHeProjectile);
registerType("/obj/item/projectile/bullet/a84mm_br", A84mmBrProjectile);
registerType("/obj/item/projectile/bullet/shotgun_frag12", Frag12Projectile);
registerType("/obj/item/projectile/bullet/shotgun_meteorslug", MeteorslugProjectile);
registerType("/obj/item/projectile/bullet/incendiary", IncendiaryProjectile);
registerType("/obj/item/projectile/bullet/c38/trac", C38TracProjectile);
registerType("/obj/item/projectile/bullet/c38/hotshot", C38HotshotProjectile);
registerType("/obj/item/projectile/bullet/c38/iceblox", C38IcebloxProjectile);
registerType("/obj/item/projectile/bullet/pellet", PelletProjectile);
registerType("/obj/item/projectile/bullet/pellet/shotgun_improvised", ImprovisedPelletProjectile);
registerType("/obj/item/projectile/bullet/p50", P50Projectile);
registerType("/obj/item/projectile/bullet/p50/soporific", P50SoporificProjectile);
registerType("/obj/item/projectile/bullet/honker", HonkerProjectile);
registerType("/obj/item/projectile/bullet/reusable/foam_dart", FoamDartProjectile);
registerType("/obj/item/projectile/energy/nuclear_particle", NuclearParticle);
registerType("/obj/item/projectile/curse_hand", CurseHand);
registerType("/obj/item/projectile/gravityrepulse", GravityRepulse);
registerType("/obj/item/projectile/gravityattract", GravityAttract);
registerType("/obj/item/projectile/gravitychaos", GravityChaos);
registerType("/obj/item/projectile/meteor", MeteorProjectile);
registerType("/obj/item/projectile/plasma", PlasmaProjectile);
registerType("/obj/item/projectile/beam/wormhole", WormholeBeam);
registerType("/obj/item/projectile/hallucination", HallucinationProjectile);
registerType("/obj/item/projectile/hallucination/bullet", HallucinationBullet);
registerType("/obj/item/projectile/hallucination/laser", HallucinationLaser);
registerType("/obj/item/projectile/hallucination/taser", HallucinationTaser);
registerType("/obj/item/projectile/hallucination/disabler", HallucinationDisabler);
registerType("/obj/item/projectile/hallucination/ebow", HallucinationEbow);
registerType("/obj/item/projectile/hallucination/change", HallucinationChange);
registerType("/obj/item/projectile/hallucination/death", HallucinationDeath);
