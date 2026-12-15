// The wizard's spells, part one (modules/spells/spell_types: wizard.dm, projectile.dm, aimed.dm, genetic.dm,
// inflict_handler.dm, trigger.dm, emplosion.dm, explosion.dm, turf_teleport.dm, area_teleport.dm, conjure.dm,
// knock.dm, forcewall.dm, ethereal_jaunt.dm, charge.dm, touch_attacks.dm and godhand.dm, lightning.dm).
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import { teleportLocs } from "../../engine/area";
import { escapeHtml as e, NOJAUNT_1, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Movable, MovementType, type ThrownThing } from "../../engine/movable";
import { Mob, Stat, NODROP } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { dirTo, turnDir, dirOffset, ALL_DIRS } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Projectile } from "../combat/weapons";
import { MagicBolt } from "../combat/magic";
import { antiMagicCheck } from "../combat/anti_magic";
import { getDNA } from "../genetics/dna";
import { empulse, explosion } from "../explosion";
import { Door } from "../machinery/doors";
import { Closet } from "../objects/structures";
import { Cell } from "../power/cell";
import { beam } from "../effects/beam";
import { Effect, doSparks } from "../effects/effects";
import { SmokeSpread } from "../effects/smoke";
import { doTeleport, TELEPORT_CHANNEL_MAGIC } from "../effects/teleport";
import { edgeTarget } from "../effects/edge";
import { newtonianMove } from "../mobs/spacemove";
import { getBodypart } from "../mobs/bodyparts";
import { prompts } from "../input";
import { transferMind } from "../mobs/observer";
import { petrify } from "../objects/mineral_objects";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import {
  Spell, TargetedSpell, AoeTurfSpell, SelfSpell, registerSpell, createSpell, viewOrRange, losCheck, spellsOf, allSpellsOf,
} from "./spell";
import type { AntagClass } from "../mind";

const SPELL = "/obj/effect/proc_holder/spell";

// ---- projectiles (projectile.dm, magic_missile, spellcard.dm) ----

/** /obj/item/projectile/magic/spell: a spell's projectile */
export class SpellProjectile extends MagicBolt {
  override type = "/obj/item/projectile/magic/spell";
  /** Factions it won't hit */
  ignoredFactions: string[] = [];
  checkHoly = false;
  checkAntimagic = false;
  /** How close it must get to hit */
  triggerRange = 0;
  /** It can only hit its intended target */
  linger = false;
  trail = false;
  trailLifespan = 0;
  trailIcon = "icons/obj/wizard";
  trailIconState = "trail";
  private lastTurf: Turf | null = null;

  /** Range(): close enough to anyone it can hit, it hits them */
  override rangeStep(): boolean {
    if (this.triggerRange > 1) {
      const here = this.getTurf();
      if (here) {
        for (const T of world.turfsInRange(here, this.triggerRange)) {
          for (const L of T.contents) {
            if (L instanceof Living && this.canHitTarget(L, this.permutated, false, true)) {
              this.bump(L);
              return !this.destroyed;
            }
          }
        }
      }
    }
    return super.rangeStep();
  }
  override onStep() {
    // Moved(): a trail behind it
    if (this.trail && this.lastTurf) {
      const trail = world.spawn<Obj>("/obj/effect/overlay", this.lastTurf);
      trail.icon = this.trailIcon;
      trail.iconState = this.trailIconState;
      trail.density = false;
      trail.addTimer(() => trail.qdel(), this.trailLifespan);
    }
    this.lastTurf = this.getTurf();
  }
  /** can_hit_target(): lingering spells hit only their target; magic and holy protection, and friendly factions, let it pass */
  override canHitTarget(target: Atom, passthrough: ReadonlySet<Atom> = this.permutated, directTarget = false, ignoreLoc = false): boolean {
    const r = super.canHitTarget(target, passthrough, directTarget, ignoreLoc);
    if (this.linger && target !== this.original) return false;
    // Unsure about the direct target, i guess it could always skip these
    if (target instanceof Mob && !directTarget) {
      if (antiMagicCheck(target, this.checkAntimagic, this.checkHoly)) return false;
      const faction = (target as Mob & { faction?: string[] }).faction ?? [];
      if (this.ignoredFactions.length && faction.some((f) => this.ignoredFactions.includes(f))) return false;
    }
    return r;
  }
}

/** The magic missile: slow, lingering, and stopped by antimagic */
export class MagicMissileProjectile extends SpellProjectile {
  override type = "/obj/item/projectile/magic/spell/magic_missile";
  override range = 20;
  override speed = 5;
  override triggerRange = 0;
  override linger = true;
  override nodamage = false;
  override paralyze = 60;
  override hitsound = "sound/magic/mm_hit.ogg";
  override trail = true;
  override trailLifespan = 5;
  override trailIconState = "magicmd";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (target instanceof Mob && antiMagicCheck(target)) {
      target.visibleMessage(`<span class='warning'>${e(this.name)} vanishes on contact with ${e(target.name)}!</span>`);
      return BulletAct.Block;
    }
    return r;
  }
}

/** Spell cards: blazing hot homing paper */
export class SpellCardProjectile extends Projectile {
  override type = "/obj/item/projectile/spellcard";
  override damageType = "fire" as const;
  override damage = 2;
}

/** /obj/effect/proc_holder/spell/targeted/projectile: a projectile at each target */
export class ProjectileSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/projectile`;
  override name = "Projectile";
  override desc = "This spell summons projectiles which try to hit the targets.";
  projType = "/obj/item/projectile/magic/spell";
  updateProjectile = false;
  projIcon = "icons/obj/projectiles";
  projIconState = "spell";
  projName = "a spell projectile";
  projTrail = false;
  projTrailLifespan = 0;
  projTrailIcon = "icons/obj/wizard";
  projTrailIconState = "trail";
  projLingering = false;
  projHoming = true;
  projInsubstantial = false;
  projTriggerRange = 0;
  projLifespan = 15;
  projStepDelay = 1;
  ignoreFactions: string[] = [];
  checkAntimagic = true;
  checkHoly = false;

  /** fire_projectile() */
  fireProjectile(target: Atom, user: Mob) {
    const P = world.spawn<SpellProjectile>(this.projType, null);
    if (this.updateProjectile) {
      // Mostly for admin-edited spells
      P.icon = this.projIcon;
      P.iconState = this.projIconState;
      P.name = this.projName;
      if (this.projInsubstantial) P.movementType |= MovementType.Unstoppable;
      if (this.projHoming) {
        P.homing = true;
        // Perfect tracking
        P.homingTurnSpeed = 360;
      }
      if (this.projLingering) P.linger = true;
      P.triggerRange = this.projTriggerRange;
      P.ignoredFactions = this.ignoreFactions;
      P.range = this.projLifespan;
      P.speed = this.projStepDelay;
      P.trail = this.projTrail;
      P.trailLifespan = this.projTrailLifespan;
      P.trailIcon = this.projTrailIcon;
      P.trailIconState = this.projTrailIconState;
    }
    P.preparePixelProjectile(target, user);
    if (P.homing) P.setHomingTarget(target);
    P.fire();
  }
  override cast(targets: Atom[], user: Mob | null) {
    if (!user) return;
    this.playMagSound(user);
    for (const target of targets) this.fireProjectile(target, user);
  }
}
/** One projectile straight ahead, whatever the targets */
export class DumbfireProjectileSpell extends ProjectileSpell {
  override type = `${SPELL}/targeted/projectile/dumbfire`;
  override name = "Dumbfire projectile";
  override chooseTargets(user: Mob) {
    let T: Turf | null = user.getTurf();
    if (!T) return;
    for (let i = 1; i < this.range; i++) {
      const next: Turf | null = T!.getStep(user.dir);
      if (!next || next.density) break;
      T = next;
    }
    this.perform([T!], true, user);
  }
}

export class MagicMissile extends ProjectileSpell {
  override type = `${SPELL}/targeted/projectile/magic_missile`;
  override name = "Magic Missile";
  override desc = "This spell fires several, slow moving, magic projectiles at nearby targets.";
  override school = "evocation";
  override chargeMax = 200;
  override clothesReq = true;
  override invocation = "FORTI GY AMA";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 7;
  override cooldownMin = 60;
  override maxTargets = 0;
  override projType = "/obj/item/projectile/magic/spell/magic_missile";
  override actionIconState = "magicm";
  override sound = "sound/magic/magic_missile.ogg";
}

// ---- aimed spells (aimed.dm) ----

/** /obj/effect/proc_holder/spell/aimed: charge it, then click to fire */
export class AimedSpell extends Spell {
  override type = `${SPELL}/aimed`;
  override name = "aimed projectile spell";
  projectileType = "/obj/item/projectile/magic/teleport";
  deactiveMsg = "You discharge your projectile...";
  activeMsg = "You charge your projectile!";
  baseIconState = "projectile";
  activeIconState = "projectile";
  projectileVarOverrides: Record<string, unknown> = {};
  /** Projectiles per cast */
  projectileAmount = 1;
  /** Projectiles left */
  currentAmount = 0;
  projectilesPerFire = 1;

  override click(user: Mob) {
    if (!(user instanceof Living)) return;
    if (!this.canCast(user)) {
      this.removeRangedAbility(`<span class='warning'>You can no longer cast ${e(this.name)}!</span>`);
      return;
    }
    if (this.active) {
      if (this.chargeType === "recharge") {
        // A refund for the projectiles not fired
        const refundPercent = this.currentAmount / this.projectileAmount;
        this.chargeCounter = this.chargeMax * refundPercent;
        this.startRecharge();
      }
      this.removeRangedAbility(`<span class='notice'>${this.deactiveMsg}</span>`);
      this.onDeactivation(user);
    } else {
      this.currentAmount = this.projectileAmount;
      this.addRangedAbility(user, `<span class='notice'>${this.activeMsg} <B>Left-click to shoot it at a target!</B></span>`, true);
      this.onActivation(user);
    }
  }
  onActivation(_user: Mob) {}
  onDeactivation(_user: Mob) {}
  override updateIcon() {
    if (!this.action) return;
    this.actionIconState = `${this.baseIconState}${this.active ? 1 : 0}`;
    this.updateButtonIcon();
  }
  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom): boolean {
    if (super.interceptClickOn(caller, params, target)) return false;
    const ranOut = this.currentAmount <= 0;
    if (!this.castCheck(!ranOut, this.rangedAbilityUser)) {
      this.removeRangedAbility();
      return false;
    }
    this.perform([target], ranOut, this.rangedAbilityUser);
    return true;
  }
  override cast(targets: Atom[], user: Mob | null) {
    if (!(user instanceof Living)) return false;
    const target = targets[0];
    const T = user.loc;
    const U = user.getTurf()?.getStep(user.dir);
    if (!U || !T?.isTurf()) return false;
    this.fireProjectile(user, target);
    newtonianMove(user, dirTo(U.x, U.y, T.x, T.y));
    if (this.currentAmount <= 0) {
      // Out of projectiles: the ability switches itself off
      this.removeRangedAbility();
      this.chargeCounter = 0;
      this.startRecharge();
      this.onDeactivation(user);
    }
    return true;
  }
  /** fire_projectile() */
  fireProjectile(user: Living, target: Atom) {
    this.currentAmount--;
    for (let i = 1; i <= this.projectilesPerFire; i++) {
      const P = world.spawn<Projectile>(this.projectileType, user.loc);
      P.firer = user;
      P.preparePixelProjectile(target, user);
      // if(P.vars[V]): only the vars it has set
      for (const [V, val] of Object.entries(this.projectileVarOverrides)) if ((P as unknown as Record<string, unknown>)[V]) (P as unknown as Record<string, unknown>)[V] = val;
      this.readyProjectile(P, target, user, i);
      P.fire();
    }
    return true;
  }
  readyProjectile(_P: Projectile, _target: Atom, _user: Mob, _iteration: number) {}
}

export class LightningBoltSpell extends AimedSpell {
  override type = `${SPELL}/aimed/lightningbolt`;
  override name = "Lightning Bolt";
  override desc = "Fire a lightning bolt at your foes! It will jump between targets, but can't knock them down.";
  override school = "evocation";
  override chargeMax = 200;
  override clothesReq = true;
  override invocation = "UN'LTD P'WAH";
  override invocationType: Spell["invocationType"] = "shout";
  override cooldownMin = 30;
  override baseIconState = "lightning";
  override actionIconState = "lightning0";
  override sound = "sound/magic/lightningbolt.ogg";
  override projectileVarOverrides = { teslaRange: 15, teslaPower: 20000, teslaFlags: 1 };
  override activeMsg = "You energize your hand with arcane lightning!";
  override deactiveMsg = "You let the energy flow out of your hands back into yourself...";
  override projectileType = "/obj/item/projectile/magic/aoe/lightning";
}

export class FireballSpell extends AimedSpell {
  override type = `${SPELL}/aimed/fireball`;
  override name = "Fireball";
  override desc = "This spell fires an explosive fireball at a target.";
  override school = "evocation";
  override chargeMax = 60;
  override clothesReq = false;
  override invocation = "ONI SOMA";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 20;
  override cooldownMin = 20;
  override projectileType = "/obj/item/projectile/magic/aoe/fireball";
  override baseIconState = "fireball";
  override actionIconState = "fireball0";
  override sound = "sound/magic/fireball.ogg";
  override activeMsg = "You prepare to cast your fireball spell!";
  override deactiveMsg = "You extinguish your fireball... for now.";
  /** Each level adds two tiles of range */
  override fireProjectile(user: Living, target: Atom) {
    this.projectileVarOverrides = { range: 6 + 2 * this.spellLevel };
    return super.fireProjectile(user, target);
  }
}

export class SpellCards extends AimedSpell {
  override type = `${SPELL}/aimed/spell_cards`;
  override name = "Spell Cards";
  override desc = "Blazing hot rapid-fire homing cards. Send your foes to the shadow realm with their mystical power!";
  override school = "evocation";
  override chargeMax = 50;
  override clothesReq = false;
  override invocation = "Sigi'lu M'Fan 'Tasia";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 40;
  override cooldownMin = 10;
  override projectileAmount = 5;
  override projectilesPerFire = 7;
  override projectileType = "/obj/item/projectile/spellcard";
  override baseIconState = "spellcard";
  override actionIconState = "spellcard0";
  override rangedClickcdOverride = 1;
  projectileTurnrate = 10;
  projectilePixelHomingSpread = 32;
  projectileInitialSpreadAmount = 30;
  projectileLocationSpreadAmount = 12;
  /** lockon_aiming: the living thing the cards home in on */
  currentTarget: Living | null = null;
  override onActivation(_M: Mob) {
    this.currentTarget = null;
  }
  override onDeactivation(_M: Mob) {
    this.currentTarget = null;
  }
  override readyProjectile(P: Projectile, target: Atom, user: Mob, iteration: number) {
    // The lock-on: whatever living thing was clicked, within seven tiles
    if (target instanceof Living) this.currentTarget = target;
    const A = this.currentTarget;
    if (A && !A.destroyed && Math.max(Math.abs(A.x - user.x), Math.abs(A.y - user.y)) < 7) {
      P.homingTurnSpeed = this.projectileTurnrate;
      P.homingInaccuracyMin = this.projectilePixelHomingSpread;
      P.homingInaccuracyMax = this.projectilePixelHomingSpread;
      P.setHomingTarget(A);
    }
    // A spread of starting angles
    const randSpr = Math.random();
    const totalAngle = this.projectileInitialSpreadAmount * 2;
    const adjustedAngle = totalAngle - (this.projectileInitialSpreadAmount / this.projectilesPerFire) * 0.5;
    const oneFireAngle = adjustedAngle / this.projectilesPerFire;
    const currentAngle = iteration * oneFireAngle * randSpr - this.projectileInitialSpreadAmount / 2;
    P.pixelX = rand(-this.projectileLocationSpreadAmount, this.projectileLocationSpreadAmount);
    P.pixelY = rand(-this.projectileLocationSpreadAmount, this.projectileLocationSpreadAmount);
    P.preparePixelProjectile(target, user, null, currentAngle);
  }
}

// ---- genetic, inflict, trigger, emp, explosion ----

/** /obj/effect/proc_holder/spell/targeted/genetic: mutations and traits for a while */
export class GeneticSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/genetic`;
  override name = "Genetic";
  override desc = "This spell inflicts a set of mutations and disabilities upon the target.";
  activeOn = new Set<Carbon>();
  traits: string[] = [];
  mutations: string[] = [];
  duration = 100;
  override cast(targets: Atom[], user: Mob | null) {
    this.playMagSound(user);
    for (const target of targets) {
      if (!(target instanceof Carbon)) continue;
      if (antiMagicCheck(target)) continue;
      const dna = getDNA(target);
      if (!dna) continue;
      for (const A of this.mutations) dna.addMutation(A);
      for (const A of this.traits) target.traits.add(A as never, "genetics_spell");
      this.activeOn.add(target);
      this.addTimer(() => this.remove(target), this.duration);
    }
  }
  override destroy() {
    super.destroy();
    for (const V of [...this.activeOn]) this.remove(V);
  }
  remove(target: Carbon) {
    this.activeOn.delete(target);
    if (target.destroyed) return;
    for (const A of this.mutations) getDNA(target)?.removeMutation(A);
    for (const A of this.traits) target.traits.delete(A as never, "genetics_spell");
  }
}

/** /obj/effect/proc_holder/spell/targeted/inflict_handler: damage, healing, stuns, blinding, gibbing */
export class InflictHandler extends TargetedSpell {
  override type = `${SPELL}/targeted/inflict_handler`;
  override name = "Inflict Handler";
  override desc = "This spell blinds and/or destroys/damages/heals and/or knockdowns/stuns the target.";
  amtParalyze = 0;
  amtUnconscious = 0;
  amtStun = 0;
  inflictStatus: string | null = null;
  statusParams: unknown[] = [];
  amtDamFire = 0;
  amtDamBrute = 0;
  amtDamOxy = 0;
  amtDamTox = 0;
  amtEyeBlind = 0;
  amtEyeBlurry = 0;
  /** "none", "gib" or "disintegrate" */
  destroys: "none" | "gib" | "disintegrate" = "none";
  summonType: string | null = null;
  checkAntiMagic = true;
  checkHoly = false;
  override cast(targets: Atom[]) {
    for (const target of targets) {
      if (!(target instanceof Living)) continue;
      if (this.sound) target.playSound(this.sound, 50, true);
      // The original stops the whole cast at the first protected target
      if (antiMagicCheck(target, this.checkAntiMagic, this.checkHoly)) return;
      if (this.destroys === "gib") target.gib();
      else if (this.destroys === "disintegrate") target.dust();
      if (target.destroyed) continue;
      target.adjustBruteLoss(this.amtDamBrute);
      target.adjustFireLoss(this.amtDamFire);
      target.adjustToxLoss(this.amtDamTox);
      target.adjustOxyLoss(this.amtDamOxy);
      if (this.amtParalyze) target.paralyze(this.amtParalyze);
      if (this.amtUnconscious) target.unconscious(this.amtUnconscious);
      if (this.amtStun) target.stun(this.amtStun);
      if (this.amtEyeBlind) target.blindEyes(this.amtEyeBlind);
      if (this.amtEyeBlurry) target.blurEyes(this.amtEyeBlurry);
      if (this.summonType) world.spawn(this.summonType, target.loc);
      if (this.inflictStatus) world.events.emit("applyStatusEffect", target, this.inflictStatus, ...this.statusParams);
    }
  }
}

/** /obj/effect/proc_holder/spell/targeted/trigger: casts its contained spells on the target */
export class TriggerSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/trigger`;
  override name = "Trigger";
  override desc = "This spell triggers another spell or a few.";
  linkedSpells: Spell[] = [];
  startingSpells: string[] = [];
  contents: Spell[] = [];
  override init() {
    super.init();
    for (const path of this.startingSpells) this.contents.push(createSpell(path));
    return this;
  }
  override destroy() {
    for (const S of this.contents) S.qdel();
    this.contents = [];
    this.linkedSpells = [];
    super.destroy();
  }
  override cast(targets: Atom[], user: Mob | null) {
    this.playMagSound(user);
    for (const target of targets) {
      if (!(target instanceof Living)) continue;
      for (const S of this.contents) S.perform([target], false, user);
      for (const S of this.linkedSpells) S.perform([target], false, user);
    }
  }
}

/** /obj/effect/proc_holder/spell/targeted/emplosion */
export class EmplosionSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/emplosion`;
  override name = "Emplosion";
  override desc = "This spell emplodes an area.";
  empHeavy = 2;
  empLight = 3;
  override actionIconState = "emp";
  override sound = "sound/weapons/zapbang.ogg";
  override cast(targets: Atom[], user: Mob | null) {
    if (user && this.sound) world.playSound(user.getTurf()!, this.sound, 50, true);
    for (const target of targets) {
      if (!(target instanceof Living) || antiMagicCheck(target)) continue;
      empulse(target.loc, this.empHeavy, this.empLight);
    }
  }
}

/** /obj/effect/proc_holder/spell/targeted/explosion */
export class ExplosionSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/explosion`;
  override name = "Explosion";
  override desc = "This spell explodes an area.";
  exSevere = 1;
  exHeavy = 2;
  exLight = 3;
  exFlash = 4;
  override cast(targets: Atom[]) {
    for (const target of targets) {
      if (!(target instanceof Living) || antiMagicCheck(target)) continue;
      explosion(target.loc, this.exSevere, this.exHeavy, this.exLight, this.exFlash);
    }
  }
}

// ---- teleports (turf_teleport.dm, area_teleport.dm) ----

/** /obj/effect/proc_holder/spell/targeted/turf_teleport: somewhere random in a ring around the target */
export class TurfTeleport extends TargetedSpell {
  override type = `${SPELL}/targeted/turf_teleport`;
  override name = "Turf Teleport";
  override desc = "This spell teleports the target to the turf in range.";
  override nonabstractReq = true;
  innerTeleRadius = 1;
  outerTeleRadius = 2;
  includeSpace = false;
  includeDense = false;
  sound1 = "sound/weapons/zapbang.ogg";
  sound2 = "sound/weapons/zapbang.ogg";
  override cast(targets: Atom[], user: Mob | null) {
    if (!user) return;
    world.playSound(user.getTurf()!, this.sound1, 50, true);
    for (const target of targets) {
      if (!(target instanceof Living)) continue;
      const L = world.level(target.z);
      if (!L) continue;
      const inner = new Set(world.turfsInRange(target, this.innerTeleRadius));
      let turfs: Turf[] = [];
      for (const T of world.turfsInRange(target, this.outerTeleRadius)) {
        if (inner.has(T)) continue;
        if (T.isType("/turf/open/space") && !this.includeSpace) continue;
        if (T.density && !this.includeDense) continue;
        // Putting them at the edge is dumb
        if (T.x > L.width - this.outerTeleRadius || T.x < this.outerTeleRadius) continue;
        if (T.y > L.height - this.outerTeleRadius || T.y < this.outerTeleRadius) continue;
        turfs.push(T);
      }
      if (!turfs.length) {
        const innerOrange = new Set([...world.turfsInRange(target, this.innerTeleRadius)].filter((T) => T !== target.getTurf()));
        const pickFrom = [...world.turfsInRange(target, this.outerTeleRadius)].filter((T) => T !== target.getTurf() && !innerOrange.has(T));
        if (pickFrom.length) turfs = [pick(pickFrom)];
      }
      const picked = turfs.length ? pick(turfs) : null;
      if (!picked) return;
      // The original teleports the caster, whoever the target
      if (doTeleport(user, picked, { forceMove: true, channel: TELEPORT_CHANNEL_MAGIC })) world.playSound(user.getTurf()!, this.sound1, 50, true);
    }
  }
}

export class Blink extends TurfTeleport {
  override type = `${SPELL}/targeted/turf_teleport/blink`;
  override name = "Blink";
  override desc = "This spell randomly teleports you a short distance.";
  override school = "abjuration";
  override chargeMax = 20;
  override clothesReq = true;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = -1;
  override includeUser = true;
  override cooldownMin = 5;
  override smokeSpread = 1;
  override smokeAmt = 0;
  override innerTeleRadius = 0;
  override outerTeleRadius = 6;
  override actionIconState = "blink";
  override sound1 = "sound/magic/blink.ogg";
  override sound2 = "sound/magic/blink.ogg";
}
export class CultBlink extends Blink {
  override type = `${SPELL}/targeted/turf_teleport/blink/cult`;
  override name = "quickstep";
  override chargeMax = 100;
  // The original sets clothes_req twice, and the second one stands
  override clothesReq = true;
}

/** /obj/effect/proc_holder/spell/targeted/area_teleport: an area of the caster's choosing */
export class AreaTeleport extends TargetedSpell {
  override type = `${SPELL}/targeted/area_teleport`;
  override name = "Area teleport";
  override desc = "This spell teleports you to a type of area of your selection.";
  override nonabstractReq = true;
  randomiseSelection = false;
  /** The invocation names the area */
  invocationArea = true;
  sound1 = "sound/weapons/zapbang.ogg";
  sound2 = "sound/weapons/zapbang.ogg";
  sayDestination = true;
  override perform(targets: Atom[] | null, recharge = true, user: Mob | null = this.owner) {
    void this.performAsync(targets ?? [], recharge, user);
  }
  async performAsync(targets: Atom[], recharge: boolean, user: Mob | null) {
    const thearea = await this.pickArea(user);
    if (!thearea || !this.castCheck(true, user)) return void this.revertCast(user);
    this.invokeArea(thearea, user);
    if (this.chargeType === "recharge" && recharge) this.startRecharge();
    this.castTo(targets, thearea, user);
    this.afterCast(targets);
  }
  /** before_cast(): the chosen (or random) area */
  async pickArea(user: Mob | null) {
    const locs = teleportLocs();
    let A: string | null;
    if (!this.randomiseSelection) A = user ? await prompts.choose(user, "Area to teleport to", [...locs.keys()]) : null;
    else A = locs.size ? pick([...locs.keys()]) : null;
    return A ? locs.get(A) ?? null : null;
  }
  castTo(targets: Atom[], thearea: import("../../engine/area").Area, user: Mob | null) {
    if (user) world.playSound(user.getTurf()!, this.sound1, 50, true);
    for (const target of targets) {
      if (!(target instanceof Living)) continue;
      const L = thearea.turfs.filter((T) => !T.density && !T.contents.some((O) => O instanceof Obj && O.density));
      if (!L.length) return void user?.toChat("The spell matrix was unable to locate a suitable teleport destination for an unknown reason. Sorry.");
      if (target.buckledTo) {
        const B = target.buckledTo as Movable & { unbuckle?(m: Living): void };
        if (B.unbuckle) B.unbuckle(target);
        else target.buckledTo = null;
      }
      const tempL = [...L];
      let success = false;
      while (tempL.length) {
        const attempt = pick(tempL);
        doTeleport(target, attempt, { channel: TELEPORT_CHANNEL_MAGIC });
        if (target.getTurf() === attempt) {
          success = true;
          break;
        }
        tempL.splice(tempL.indexOf(attempt), 1);
      }
      if (!success) {
        doTeleport(target, pick(L), { forceMove: true, channel: TELEPORT_CHANNEL_MAGIC });
        if (user) world.playSound(user.getTurf()!, this.sound2, 50, true);
      }
    }
  }
  /** invocation(): the words, and the area's name in capitals */
  invokeArea(chosenarea: import("../../engine/area").Area, user: Mob | null) {
    if (!user) return;
    if (!this.invocationArea) return void this.invoke(user);
    const words = this.sayDestination ? `${this.invocation} ${chosenarea.name.toUpperCase()}` : this.invocation;
    if (this.invocationType === "shout") {
      user.say(words);
      world.playSound(user.getTurf()!, "sound/misc/null.ogg", 100, true);
    } else if (this.invocationType === "whisper") {
      import("../speech").then(({ speak }) => speak(user, words, "whisper"));
    }
  }
}

export class TeleportSpell extends AreaTeleport {
  override type = `${SPELL}/targeted/area_teleport/teleport`;
  override name = "Teleport";
  override desc = "This spell teleports you to an area of your selection.";
  override school = "abjuration";
  override chargeMax = 600;
  override clothesReq = true;
  override invocation = "SCYAR NILA";
  override invocationType: Spell["invocationType"] = "shout";
  override range = -1;
  override includeUser = true;
  override cooldownMin = 200;
  override actionIconState = "teleport";
  override smokeSpread = 1;
  override smokeAmt = 2;
  override sound1 = "sound/magic/teleport_diss.ogg";
  override sound2 = "sound/magic/teleport_app.ogg";
}
export class SantaTeleport extends TeleportSpell {
  override type = `${SPELL}/targeted/area_teleport/teleport/santa`;
  override name = "Santa Teleport";
  override invocation = "HO HO HO";
  override clothesReq = false;
  // Santa moves in mysterious ways
  override sayDestination = false;
}

// ---- conjuring (conjure.dm) ----

/** /obj/effect/proc_holder/spell/aoe_turf/conjure: things on the turfs around */
export class ConjureSpell extends AoeTurfSpell {
  override type = `${SPELL}/aoe_turf/conjure`;
  override name = "Conjure";
  override desc = "This spell conjures objs of the specified types in range.";
  summonType: string[] = [];
  /** 0 is permanent */
  summonLifespan = 0;
  summonAmt = 1;
  summonIgnoreDensity = false;
  summonIgnorePrevSpawnPoints = true;
  newVars: Record<string, unknown> = {};
  castSound = "sound/items/welder.ogg";
  override cast(targets: Atom[], user: Mob | null) {
    if (user) world.playSound(user.getTurf()!, this.castSound, 50, true);
    let spots = targets.filter((T) => !(T.density && !this.summonIgnoreDensity));
    for (let i = 0; i < this.summonAmt; i++) {
      if (!spots.length) break;
      const summonedType = pick(this.summonType);
      const spawnPlace = pick(spots);
      if (this.summonIgnorePrevSpawnPoints) spots = spots.filter((s) => s !== spawnPlace);
      if (summonedType.startsWith("/turf")) {
        (spawnPlace as Turf).changeTurf(summonedType);
        continue;
      }
      const summoned = world.spawn(summonedType, spawnPlace);
      for (const [k, v] of Object.entries(this.newVars)) (summoned as unknown as Record<string, unknown>)[k] = v;
      if (this.summonLifespan) summoned.addTimer(() => summoned.qdel(), this.summonLifespan);
      this.postSummon(summoned, user);
    }
  }
  postSummon(_summoned: Atom, _user: Mob | null) {}
}

export class SummonEdSwarm extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/summonEdSwarm`;
  override name = "Dispense Wizard Justice";
  override desc = "This spell dispenses wizard justice.";
  override summonType = ["/mob/living/simple_animal/bot/ed209"];
  override summonAmt = 10;
  override range = 3;
  override newVars = { emagged: 2, remoteDisabled: true, shootSound: "sound/weapons/laser.ogg", projectile: "/obj/item/projectile/beam/laser", declareArrests: false, name: "Wizard's Justicebot" };
}
export class LinkWorlds extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/linkWorlds`;
  override name = "Link Worlds";
  override desc = "A whole new dimension for you to play with! They won't be happy about it, though.";
  override invocation = "WTF";
  override clothesReq = false;
  override chargeMax = 600;
  override cooldownMin = 200;
  override summonType = ["/obj/structure/spawner/nether"];
  override summonAmt = 1;
  override range = 1;
  override castSound = "sound/weapons/marauder.ogg";
}
export class Timestop extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/timestop`;
  override name = "Stop Time";
  override desc = "This spell stops time for everyone except for you, allowing you to move freely while your enemies and even projectiles are frozen.";
  override chargeMax = 500;
  override clothesReq = true;
  override invocation = "TOKI YO TOMARE";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 0;
  override cooldownMin = 100;
  override summonAmt = 1;
  override actionIconState = "time";
  override summonType = ["/obj/effect/timestop/wizard"];
}
export class SummonCarp extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/carp`;
  override name = "Summon Carp";
  override desc = "This spell conjures a simple carp.";
  override school = "conjuration";
  override chargeMax = 1200;
  override clothesReq = true;
  override invocation = "NOUK FHUNMM SACP RISSKA";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 1;
  override summonType = ["/mob/living/simple_animal/hostile/carp"];
  override castSound = "sound/magic/summon_karp.ogg";
}
export class Artificer extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/construct`;
  override name = "Artificer";
  override desc = "This spell conjures a construct which may be controlled by Shades.";
  override school = "conjuration";
  override chargeMax = 600;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = 0;
  override summonType = ["/obj/structure/constructshell"];
  override actionIconState = "artificer";
  override castSound = "sound/magic/summonitems_generic.ogg";
}
export class SummonCreatures extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/creature`;
  override name = "Summon Creature Swarm";
  override desc = "This spell tears the fabric of reality, allowing horrific daemons to spill forth.";
  override school = "conjuration";
  override chargeMax = 1200;
  override clothesReq = false;
  override invocation = "IA IA";
  override invocationType: Spell["invocationType"] = "shout";
  override summonAmt = 10;
  override range = 3;
  override summonType = ["/mob/living/simple_animal/hostile/netherworld"];
  override castSound = "sound/magic/summonitems_generic.ogg";
}
export class SummonCreaturesCult extends SummonCreatures {
  override type = `${SPELL}/aoe_turf/conjure/creature/cult`;
  override name = "Summon Creatures (DANGEROUS)";
  override clothesReq = true;
  override chargeMax = 5000;
  override summonAmt = 2;
}

/** /obj/effect/proc_holder/spell/targeted/conjure_item: an item in the hand, or rid of the last one */
export class ConjureItem extends TargetedSpell {
  override type = `${SPELL}/targeted/conjure_item`;
  override name = "Summon weapon";
  override desc = "A generic spell that should not exist.  This summons an instance of a specific type of item, or if one already exists, un-summons it.  Summons into hand if possible.";
  override invocationType: Spell["invocationType"] = "none";
  override includeUser = true;
  override range = -1;
  override clothesReq = false;
  item: Item | null = null;
  itemType = "/obj/item/banhammer";
  override school = "conjuration";
  override chargeMax = 150;
  override cooldownMin = 10;
  /** Delete the last one if it's still around */
  deleteOld = true;
  override cast(targets: Atom[]) {
    if (this.deleteOld && this.item && !this.item.destroyed) {
      this.item.qdel();
      this.item = null;
    } else {
      for (const C of targets) {
        if (!(C instanceof Carbon)) continue;
        const held = C.getActiveHeld();
        if (!held || C.dropItem(held)) C.putInHands(this.makeItem(C), true);
      }
    }
  }
  override destroy() {
    this.item?.qdel();
    super.destroy();
  }
  makeItem(C: Mob) {
    this.item = world.spawn<Item>(this.itemType, C.getTurf());
    return this.item;
  }
}

/** Thrown lightning: a spell packet in the hand, and the hand ready to throw */
export class SpellPacketSpell extends ConjureItem {
  override type = `${SPELL}/targeted/conjure_item/spellpacket`;
  override name = "Thrown Lightning";
  override desc = "Forged from eldrich energies, a packet of pure power, known as a spell packet will appear in your hand, that when thrown will stun the target.";
  override clothesReq = true;
  override itemType = "/obj/item/spellpacket/lightningbolt";
  override chargeMax = 10;
  override actionIconState = "thrownlightning";
  override cast(targets: Atom[]) {
    super.cast(targets);
    for (const C of targets) if (C instanceof Carbon) (C as Carbon & { throwMode?: boolean }).throwMode = true;
  }
}
export class SpellPacket extends Item {
  override type = "/obj/item/spellpacket/lightningbolt";
  /** throw_impact(): unless caught, it electrocutes whoever it hits, and is gone */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (!super.throwImpact(hit, TT)) {
      if (hit instanceof Living && !antiMagicCheck(hit)) hit.electrocuteAct(80, this, 1, false, false, false, true);
      this.qdel();
    }
    return false;
  }
  /** throw_at(): with all the force in the world, and the incantation */
  override throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force = Infinity): boolean {
    const thrown = super.throwAt(target, range, speed, thrower, spin, diagonalsFirst, callback, force);
    if (thrower instanceof Human) thrower.say("LIGHTNINGBOLT!!");
    return thrown;
  }
}

// ---- the rest of wizard.dm ----

export class Mutate extends GeneticSpell {
  override type = `${SPELL}/targeted/genetic/mutate`;
  override name = "Mutate";
  override desc = "This spell causes you to turn into a hulk and gain laser vision for a short while.";
  override school = "transmutation";
  override chargeMax = 400;
  override clothesReq = true;
  override invocation = "BIRUZ BENNAR";
  override invocationType: Spell["invocationType"] = "shout";
  override range = -1;
  override includeUser = true;
  override mutations = ["/datum/mutation/human/laser_eyes", "/datum/mutation/human/hulk"];
  override duration = 300;
  override cooldownMin = 300;
  override actionIconState = "mutate";
  override sound = "sound/magic/mutate.ogg";
}

/** Smoke: the targeted spell's after_cast() smoke, centred on the caster */
export class SmokeSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/smoke`;
  override name = "Smoke";
  override desc = "This spell spawns a cloud of choking smoke at your location.";
  override school = "conjuration";
  override chargeMax = 120;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = -1;
  override includeUser = true;
  override cooldownMin = 20;
  override smokeSpread = 2;
  override smokeAmt = 4;
  override actionIconState = "smoke";
}
export class LesserSmoke extends SmokeSpell {
  override type = `${SPELL}/targeted/smoke/lesser`;
  override desc = "This spell spawns a small cloud of choking smoke at your location.";
  override chargeMax = 360;
  override cooldownMin = 0;
  override smokeSpread = 1;
  override smokeAmt = 2;
}

export class DisableTech extends EmplosionSpell {
  override type = `${SPELL}/targeted/emplosion/disable_tech`;
  override name = "Disable Tech";
  override desc = "This spell disables all weapons, cameras and most other technology in range.";
  override chargeMax = 400;
  override clothesReq = true;
  override invocation = "NEC CANTIO";
  override invocationType: Spell["invocationType"] = "shout";
  override range = -1;
  override includeUser = true;
  override cooldownMin = 200;
  override empHeavy = 6;
  override empLight = 10;
  override sound = "sound/magic/disable_tech.ogg";
}

/** Blind: a blinding inflict and the blindness mutation, together */
export class BlindSpell extends TriggerSpell {
  override type = `${SPELL}/targeted/trigger/blind`;
  override name = "Blind";
  override desc = "This spell temporarily blinds a single target.";
  override school = "transmutation";
  override chargeMax = 300;
  override clothesReq = false;
  override invocation = "STI KALY";
  override invocationType: Spell["invocationType"] = "whisper";
  override message = "<span class='notice'>Your eyes cry out in pain!</span>";
  override cooldownMin = 50;
  override startingSpells = [`${SPELL}/targeted/inflict_handler/blind`, `${SPELL}/targeted/genetic/blind`];
  override actionIconState = "blind";
}
export class InflictBlind extends InflictHandler {
  override type = `${SPELL}/targeted/inflict_handler/blind`;
  override amtEyeBlind = 10;
  override amtEyeBlurry = 20;
  override sound = "sound/magic/blind.ogg";
}
export class GeneticBlind extends GeneticSpell {
  override type = `${SPELL}/targeted/genetic/blind`;
  override mutations = ["/datum/mutation/human/blind"];
  override duration = 300;
  override sound = "sound/magic/blind.ogg";
}

/** Repulse: everything nearby thrown away from the caster */
export class Repulse extends AoeTurfSpell {
  override type = `${SPELL}/aoe_turf/repulse`;
  override name = "Repulse";
  override desc = "This spell throws everything around the user away.";
  override chargeMax = 400;
  override clothesReq = true;
  override invocation = "GITTAH WEIGH";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 5;
  override cooldownMin = 150;
  override selectionType: Spell["selectionType"] = "view";
  override sound = "sound/magic/repulse.ogg";
  maxthrow = 5;
  sparklePath = "/obj/effect/temp_visual/gravpush";
  antiMagic = true;
  override actionIconState = "repulse";
  override cast(targets: Atom[], user: Mob | null, stunAmt = 40) {
    if (!user) return;
    this.playMagSound(user);
    const thrownatoms: Movable[] = [];
    // Collected first, so things don't get thrown all around
    for (const T of targets) for (const AM of T.contents) if (AM instanceof Movable) thrownatoms.push(AM);
    for (const AM of thrownatoms) {
      if (AM === user || AM.anchored) continue;
      if (AM instanceof Mob && antiMagicCheck(AM, this.antiMagic, false)) continue;
      const away = dirTo(user.x, user.y, AM.x, AM.y) || user.dir;
      const throwtarget = edgeTarget(user, away);
      const distfromcaster = Math.max(Math.abs(user.x - AM.x), Math.abs(user.y - AM.y));
      if (distfromcaster === 0) {
        if (AM instanceof Living) {
          AM.paralyze(100);
          AM.adjustBruteLoss(5);
          AM.toChat(`<span class='userdanger'>You're slammed into the floor by ${e(user.name)}!</span>`);
        }
      } else {
        world.spawn(this.sparklePath, AM.getTurf(), { dir: away });
        if (AM instanceof Living) {
          AM.paralyze(stunAmt);
          AM.toChat(`<span class='userdanger'>You're thrown back by ${e(user.name)}!</span>`);
        }
        // So things are tossed around together
        if (throwtarget) AM.throwAt(throwtarget, Math.max(3, Math.min(this.maxthrow, this.maxthrow - Math.max(0, Math.min(distfromcaster - 2, distfromcaster)))), 1, user);
      }
    }
  }
}
/** /obj/effect/proc_holder/spell/aoe_turf/repulse/spacedragon (megafauna/drake.dm): the space dragon's Tail Sweep */
export class SpaceDragonRepulse extends Repulse {
  override type = `${SPELL}/aoe_turf/repulse/spacedragon`;
  override name = "Tail Sweep";
  override desc = "Throw back attackers with a sweep of your tail.";
  override sound = "sound/magic/tail_swing.ogg";
  override chargeMax = 150;
  override clothesReq = false;
  override antimagicAllowed = true;
  override range = 1;
  override cooldownMin = 150;
  override invocationType: Spell["invocationType"] = "none";
  override sparklePath = "/obj/effect/temp_visual/dir_setting/tailsweep";
  override actionIcon = "icons/mob/actions/actions_xeno";
  override actionIconState = "tailsweep";
  override actionBackgroundIconState = "bg_alien";
  override antiMagic = false;
  override cast(targets: Atom[], user: Mob | null) {
    if (user instanceof Carbon) {
      user.playSound("sound/effects/hit_punch.ogg", 80, true, 1);
      (user as Carbon & { spin?(d: number, s: number): void }).spin?.(6, 1);
    }
    super.cast(targets, user, 60);
  }
}
export class XenoRepulse extends Repulse {
  override type = `${SPELL}/aoe_turf/repulse/xeno`;
  override name = "Tail Sweep";
  override desc = "Throw back attackers with a sweep of your tail.";
  override sound = "sound/magic/tail_swing.ogg";
  override chargeMax = 150;
  override clothesReq = false;
  override antimagicAllowed = true;
  override range = 2;
  override cooldownMin = 150;
  override invocationType: Spell["invocationType"] = "none";
  override sparklePath = "/obj/effect/temp_visual/dir_setting/tailsweep";
  override actionIcon = "icons/mob/actions/actions_xeno";
  override actionIconState = "tailsweep";
  override actionBackgroundIconState = "bg_alien";
  override antiMagic = false;
  override cast(targets: Atom[], user: Mob | null) {
    if (user instanceof Carbon) {
      user.playSound("sound/voice/hiss5.ogg", 80, true, 1);
      (user as Carbon & { spin?(d: number, s: number): void }).spin?.(6, 1);
    }
    super.cast(targets, user, 60);
  }
}

export class SacredFlame extends TargetedSpell {
  override type = `${SPELL}/targeted/sacred_flame`;
  override name = "Sacred Flame";
  override desc = "Makes everyone around you more flammable, and lights yourself on fire.";
  override chargeMax = 60;
  override clothesReq = false;
  override invocation = "FI'RAN DADISKO";
  override invocationType: Spell["invocationType"] = "shout";
  override maxTargets = 0;
  override range = 6;
  override includeUser = true;
  override selectionType: Spell["selectionType"] = "view";
  override actionIconState = "sacredflame";
  override sound = "sound/magic/fireball.ogg";
  override cast(targets: Atom[], user: Mob | null) {
    for (const L of targets) {
      if (!(L instanceof Living) || antiMagicCheck(L, true, true)) continue;
      L.adjustFireStacks(20);
    }
    if (user instanceof Living && !antiMagicCheck(user, true, true)) user.igniteMob();
  }
}

// ---- knock, forcewall (knock.dm, forcewall.dm) ----

export class Knock extends AoeTurfSpell {
  override type = `${SPELL}/aoe_turf/knock`;
  override name = "Knock";
  override desc = "This spell opens nearby doors and closets.";
  override school = "transmutation";
  override chargeMax = 100;
  override clothesReq = false;
  override invocation = "AULIE OXIN FIERA";
  override invocationType: Spell["invocationType"] = "whisper";
  override range = 3;
  override cooldownMin = 20;
  override actionIconState = "knock";
  override cast(targets: Atom[], user: Mob | null) {
    user?.client?.sendSound({ file: "sound/magic/knock.ogg", volume: 100 });
    for (const T of targets) {
      for (const door of T.contents) if (door instanceof Door) queueMicrotask(() => this.openDoor(door));
      for (const C of T.contents) if (C instanceof Closet) queueMicrotask(() => this.openCloset(C));
    }
  }
  openDoor(door: Door) {
    if (door.isType("/obj/machinery/door/airlock")) (door as Door & { locked: boolean }).locked = false;
    door.open();
  }
  openCloset(C: Closet) {
    C.locked = false;
    C.open(null);
  }
}

/** The wizard's forcefield: only its wizard, and the magic-proof, can pass */
export class WizardForcefield extends Effect {
  override type = "/obj/effect/forcefield/wizard";
  override anchored = true;
  override density = true;
  wizard: Mob | null = null;
  override initialize() {
    super.initialize();
    this.wizard = pendingSummoner;
    // Forcefields last thirty seconds
    this.addTimer(() => this.qdel(), 300);
  }
  override canPass(mover: Movable) {
    if (mover === this.wizard) return true;
    if (mover instanceof Mob && antiMagicCheck(mover, true, false, false, 0)) return true;
    return false;
  }
}
let pendingSummoner: Mob | null = null;
export class Forcewall extends TargetedSpell {
  override type = `${SPELL}/targeted/forcewall`;
  override name = "Forcewall";
  override desc = "Create a magical barrier that only you can pass through.";
  override school = "transmutation";
  override chargeMax = 100;
  override clothesReq = false;
  override invocation = "TARCOL MINTI ZHERI";
  override invocationType: Spell["invocationType"] = "shout";
  override sound: string | null = "sound/magic/forcewall.ogg";
  override actionIconState = "shield";
  override range = -1;
  override includeUser = true;
  override cooldownMin = 50;
  wallType = "/obj/effect/forcefield/wizard";
  override cast(_targets: Atom[], user: Mob | null) {
    const T = user?.getTurf();
    if (!user || !T) return;
    pendingSummoner = user;
    try {
      world.spawn(this.wallType, T);
      const sides = user.dir === 2 || user.dir === 1 ? [4, 8] : [1, 2];
      for (const d of sides) {
        const S = T.getStep(d);
        if (S) world.spawn(this.wallType, S);
      }
    } finally {
      pendingSummoner = null;
    }
  }
}

// ---- ethereal jaunt (ethereal_jaunt.dm) ----

/** /obj/effect/dummy/phased_mob/spell_jaunt: the invisible holder the jaunter moves around in */
export class SpellJaunt extends Effect {
  override type = "/obj/effect/dummy/phased_mob/spell_jaunt";
  override anchored = true;
  override density = false;
  reappearing = false;
  movedelay = 0;
  movespeed = 2;
  override initialize() {
    super.initialize();
    this.invisibility = 60;
  }
  override destroy() {
    // Eject the contents if deleted somehow
    for (const AM of [...this.contents]) AM.forceMove(this.getTurf());
    super.destroy();
  }
  relaymove(user: Mob, direction: number) {
    if (this.movedelay > world.time || this.reappearing || !direction) return 0;
    const newLoc = this.getTurf()?.getStep(direction);
    this.dir = direction;
    this.movedelay = world.time + this.movespeed;
    if (!newLoc) return 0;
    if (newLoc.flags1 & NOJAUNT_1) return void user.toChat("<span class='warning'>Some strange aura is blocking the way.</span>"), 0;
    if (newLoc.contents.some((c) => c.isType("/obj/effect/blessing"))) return void user.toChat("<span class='warning'>Holy energies block your path!</span>"), 0;
    this.forceMove(newLoc);
    return this.movespeed * 100;
  }
  override exAct() {}
  /** bullet_act(): BULLET_ACT_FORCE_PIERCE */
  override bulletAct(): BulletAct | false {
    return BulletAct.ForcePierce;
  }
}

export class EtherealJaunt extends TargetedSpell {
  override type = `${SPELL}/targeted/ethereal_jaunt`;
  override name = "Ethereal Jaunt";
  override desc = "This spell turns your form ethereal, temporarily making you invisible and able to pass through walls.";
  override school = "transmutation";
  override chargeMax = 300;
  override clothesReq = true;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = -1;
  override cooldownMin = 100;
  override includeUser = true;
  override nonabstractReq = true;
  jauntDuration = 50;
  jauntInTime = 5;
  jauntInType = "/obj/effect/temp_visual/wizard";
  jauntOutType = "/obj/effect/temp_visual/wizard/out";
  override actionIconState = "jaunt";
  override cast(targets: Atom[], user: Mob | null) {
    if (user) world.playSound(user.getTurf()!, "sound/magic/ethereal_enter.ogg", 50, true, -1);
    for (const target of targets) if (target instanceof Living) void this.doJaunt(target);
  }
  async doJaunt(target: Living) {
    const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
    target.notransform = true;
    let mobloc = target.getTurf();
    if (!mobloc) return;
    const holder = world.spawn<SpellJaunt>("/obj/effect/dummy/phased_mob/spell_jaunt", mobloc);
    world.spawn(this.jauntOutType, mobloc, { dir: target.dir });
    target.extinguish();
    target.forceMove(holder);
    // Safely inside now
    target.notransform = false;
    this.jauntSteam(mobloc);
    await sleep(this.jauntDuration);
    // Warped out of the jaunt
    if (target.loc !== holder) {
      holder.qdel();
      return;
    }
    mobloc = holder.getTurf();
    if (!mobloc) return;
    this.jauntSteam(mobloc);
    target.immobilize(25, true);
    holder.reappearing = true;
    world.playSound(mobloc, "sound/magic/ethereal_exit.ogg", 50, true, -1);
    await sleep(25 - this.jauntInTime);
    world.spawn(this.jauntInType, mobloc, { dir: holder.dir });
    target.dir = holder.dir;
    await sleep(this.jauntInTime);
    holder.qdel();
    if (!target.destroyed && mobloc.density) {
      for (const direction of ALL_DIRS) {
        const T = mobloc.getStep(direction);
        if (T && target.step(direction)) break;
      }
    }
  }
  /** jaunt_steam() */
  jauntSteam(mobloc: Turf) {
    for (let i = 0; i < 10; i++) {
      const s = world.spawn("/obj/effect/particle_effect/steam", mobloc);
      s.addTimer(() => s.qdel(), 20);
    }
  }
}

// ---- charge (charge.dm) ----

export class Charge extends TargetedSpell {
  override type = `${SPELL}/targeted/charge`;
  override name = "Charge";
  override desc = "This spell can be used to recharge a variety of things in your hands, from magical artifacts to electrical components. A creative wizard can even use it to grant magical power to a fellow magic user.";
  override school = "transmutation";
  override chargeMax = 600;
  override clothesReq = false;
  override invocation = "DIRI CEL";
  override invocationType: Spell["invocationType"] = "whisper";
  override range = -1;
  override cooldownMin = 400;
  override includeUser = true;
  override actionIconState = "charge";
  override cast(targets: Atom[]) {
    for (const L of targets) {
      if (!(L instanceof Living)) continue;
      const handItems = [L.getActiveHeld(), L.getInactiveHeld()];
      let chargedItem: Atom | null = null;
      let burntOut = false;
      const M = L.pulling;
      if (M instanceof Living) {
        const spells = allSpellsOf(M);
        if (spells.length) {
          for (const S of spells) S.chargeCounter = S.chargeMax;
          M.toChat("<span class='notice'>You feel raw magic flowing through you. It feels good!</span>");
        } else {
          M.toChat("<span class='notice'>You feel very strange for a moment, but then it passes.</span>");
          burntOut = true;
        }
        chargedItem = M;
      } else {
        for (const item of handItems) {
          if (!item) continue;
          if (item.isType("/obj/item/spellbook")) {
            L.toChat("<span class='danger'>Glowing red letters appear on the front cover...</span>");
            L.toChat(`<span class='warning'>${pick(["NICE TRY BUT NO!", "CLEVER BUT NOT CLEVER ENOUGH!", "SUCH FLAGRANT CHEESING IS WHY WE ACCEPTED YOUR APPLICATION!", "CUTE! VERY CUTE!", "YOU DIDN'T THINK IT'D BE THAT EASY, DID YOU?"])}</span>`);
            burntOut = true;
          } else if (item.isType("/obj/item/book/granter/spell")) {
            const I = item as Item & { oneuse: boolean; used: boolean; pagesToMastery: number };
            if (!I.oneuse) {
              L.toChat("<span class='notice'>This book is infinite use and can't be recharged, yet the magic has improved the book somehow...</span>");
              burntOut = true;
              I.pagesToMastery--;
              break;
            }
            if (prob(80)) {
              L.visibleMessage(`<span class='warning'>${e(I.name)} catches fire!</span>`);
              I.qdel();
            } else {
              I.used = false;
              chargedItem = I;
              break;
            }
          } else if (item.isType("/obj/item/gun/magic")) {
            const I = item as Item & { maxCharges: number; charges: number; canCharge?: boolean; rechargeNewshot?(): void };
            if (prob(80) && !I.canCharge) I.maxCharges--;
            if (I.maxCharges <= 0) {
              I.maxCharges = 0;
              burntOut = true;
            }
            I.charges = I.maxCharges;
            if (item.isType("/obj/item/gun/magic/wand") && I.maxCharges !== 0) item.updateIcon();
            I.rechargeNewshot?.();
            chargedItem = I;
            break;
          } else if (item instanceof Cell) {
            if (!item.selfRecharge) {
              if (prob(80)) item.maxcharge -= 200;
              if (item.maxcharge <= 1) {
                item.maxcharge = 1;
                burntOut = true;
              }
            }
            item.charge = item.maxcharge;
            chargedItem = item;
            break;
          } else if (item.contents.length) {
            for (const C of item.contents) {
              if (!(C instanceof Cell)) continue;
              if (!C.selfRecharge) {
                if (prob(80)) C.maxcharge -= 200;
                if (C.maxcharge <= 1) {
                  C.maxcharge = 1;
                  burntOut = true;
                }
              }
              C.charge = C.maxcharge;
              if (C.loc?.isType("/obj/item/gun")) (C.loc as Atom & { processChamber?(): void }).processChamber?.();
              item.updateIcon();
              chargedItem = item;
              break;
            }
            if (chargedItem) break;
          }
        }
      }
      if (!chargedItem) L.toChat("<span class='notice'>You feel magical power surging through your hands, but the feeling rapidly fades...</span>");
      else if (burntOut) L.toChat(`<span class='caution'>${e(chargedItem.name)} doesn't seem to be reacting to the spell...</span>`);
      else {
        world.playSound(L.getTurf()!, "sound/magic/charge.ogg", 50, true);
        L.toChat(`<span class='notice'>${e(chargedItem.name)} suddenly feels very warm!</span>`);
      }
    }
  }
}

// ---- touch spells (touch_attacks.dm, godhand.dm) ----

/** /obj/item/melee/touch_attack: the charged hand */
export class TouchAttack extends Item {
  override type = "/obj/item/melee/touch_attack";
  catchphrase = "High Five!";
  onUseSound: string | null = null;
  attachedSpell: TouchSpell | null = null;
  charges = 1;
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override attack(target: Mob, user: Mob) {
    // Look ma, no hands
    if (!(user instanceof Carbon)) return false;
    if (user.incapacitated()) {
      user.toChat("<span class='warning'>You can't reach out!</span>");
      return false;
    }
    return super.attack(target, user);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    this.spend(user);
    void target;
    void proximity;
  }
  /** The base afterattack(): the catchphrase, the sound, and a charge used */
  spend(user: Mob) {
    user.say(this.catchphrase);
    if (this.onUseSound) world.playSound(user.getTurf()!, this.onUseSound, 50, true);
    this.charges--;
    if (this.charges <= 0) this.qdel();
  }
  /** DROPDEL: gone as soon as it leaves the hand */
  override dropped(user: Mob) {
    super.dropped(user);
    this.qdel();
  }
  override destroy() {
    this.attachedSpell?.onHandDestroy(this);
    super.destroy();
  }
}

export class DisintegrateTouch extends TouchAttack {
  override type = "/obj/item/melee/touch_attack/disintegrate";
  override catchphrase = "EI NATH!!";
  override onUseSound = "sound/magic/disintegrate.ogg";
  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    // Exploding after touching yourself would be bad
    if (!proximity || target === user || !(target instanceof Mob) || !(user instanceof Carbon) || user.incapacitated()) return;
    if (!user.canSpeak()) return void user.toChat("<span class='warning'>You can't get the words out!</span>");
    const M = target;
    doSparks(4, false, M);
    for (const L of world.mobsInView(this, 7)) if (L !== user && L instanceof Living) L.flashAct(1, false, false);
    const A = antiMagicCheck(M);
    if (A) {
      if (A instanceof Item) target.visibleMessage(`<span class='warning'>${e(target.name)}'s ${e(A.name)} glows brightly as it wards off the spell!</span>`);
      user.visibleMessage(`<span class='warning'>The feedback blows ${e(user.name)}'s arm off!</span>`, `<span class='userdanger'>The spell bounces from ${e(M.name)}'s skin back into your arm!</span>`);
      user.flashAct();
      const part = getBodypart(user, user.activeHand === 0 ? "l_arm" : "r_arm");
      (part as (Item & { dismember?(): void }) | null)?.dismember?.();
      return this.spend(user);
    }
    const suit = M instanceof Human ? M.slots.wear_suit : null;
    if (suit?.isType("/obj/item/clothing/suit/hooded/bloated_human")) {
      M.visibleMessage(`<span class='danger'>${e(M.name)}'s ${e(suit.name)} explodes off of them into a puddle of gore!</span>`);
      (M as Human).dropItem(suit);
      suit.qdel();
      world.spawn("/obj/effect/gibspawner", M.loc);
      return this.spend(user);
    }
    if (M instanceof Living) M.gib();
    this.spend(user);
  }
}

export class FleshToStoneTouch extends TouchAttack {
  override type = "/obj/item/melee/touch_attack/fleshtostone";
  override catchphrase = "STAUN EI!!";
  override onUseSound = "sound/magic/fleshtostone.ogg";
  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    // Getting hard after touching yourself would also be bad
    if (!proximity || target === user || !(target instanceof Living) || !(user instanceof Carbon)) return;
    if (user.incapacitated()) return void user.toChat("<span class='warning'>You can't reach out!</span>");
    if (!user.canSpeak()) return void user.toChat("<span class='warning'>You can't get the words out!</span>");
    const M = target;
    if (antiMagicCheck(M)) {
      user.toChat(`<span class='warning'>The spell can't seem to affect ${e(M.name)}!</span>`);
      M.toChat("<span class='warning'>You feel your flesh turn to stone for a moment, then revert back!</span>");
      return this.spend(user);
    }
    M.stun(40);
    petrify(M);
    this.spend(user);
  }
}

/** /obj/effect/proc_holder/spell/targeted/touch: puts the charged hand in yours */
export class TouchSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/touch`;
  handPath = "/obj/item/melee/touch_attack";
  attachedHand: TouchAttack | null = null;
  drawmessage = "You channel the power of the spell to your hand.";
  dropmessage = "You draw the power out of your hand.";
  // The scream comes on contact, not on drawing
  override invocationType: Spell["invocationType"] = "none";
  override includeUser = true;
  override range = -1;
  removeHand(recharge = false) {
    const H = this.attachedHand;
    this.attachedHand = null;
    if (H) {
      H.attachedSpell = null;
      H.qdel();
    }
    if (recharge) this.chargeCounter = this.chargeMax;
  }
  /** on_hand_destroy(): it starts recharging */
  onHandDestroy(hand: TouchAttack) {
    if (hand !== this.attachedHand) return;
    this.attachedHand = null;
    this.recharging = true;
    this.updateButtonIcon();
  }
  override cast(targets: Atom[], user: Mob | null) {
    if (this.attachedHand && !this.attachedHand.destroyed) {
      this.removeHand(true);
      user?.toChat(`<span class='notice'>${this.dropmessage}</span>`);
      return;
    }
    for (const C of targets) {
      if (!(C instanceof Carbon) || this.attachedHand) continue;
      if (this.chargeHand(C)) {
        this.recharging = false;
        return;
      }
    }
  }
  /** Putting the hand away doesn't need a charge */
  override chargeCheck(user: Mob, silent = false) {
    if (this.attachedHand && !this.attachedHand.destroyed) return true;
    return super.chargeCheck(user, silent);
  }
  /** ChargeHand() */
  chargeHand(user: Carbon): boolean {
    this.attachedHand = world.spawn<TouchAttack>(this.handPath, null);
    this.attachedHand.attachedSpell = this;
    if (!user.putInHands(this.attachedHand, false)) {
      this.removeHand(true);
      if (user.getNumArms() <= 0) user.toChat("<span class='warning'>You dont have any usable hands!</span>");
      else user.toChat("<span class='warning'>Your hands are full!</span>");
      return false;
    }
    user.toChat(`<span class='notice'>${this.drawmessage}</span>`);
    return true;
  }
}
export class Disintegrate extends TouchSpell {
  override type = `${SPELL}/targeted/touch/disintegrate`;
  override name = "Disintegrate";
  override desc = "This spell charges your hand with vile energy that can be used to violently explode victims.";
  override handPath = "/obj/item/melee/touch_attack/disintegrate";
  override school = "evocation";
  override chargeMax = 600;
  override clothesReq = true;
  override cooldownMin = 200;
  override actionIconState = "gib";
}
export class FleshToStone extends TouchSpell {
  override type = `${SPELL}/targeted/touch/flesh_to_stone`;
  override name = "Flesh to Stone";
  override desc = "This spell charges your hand with the power to turn victims into inert statues for a long period of time.";
  override handPath = "/obj/item/melee/touch_attack/fleshtostone";
  override school = "transmutation";
  override chargeMax = 600;
  override clothesReq = true;
  override cooldownMin = 200;
  override actionIconState = "statue";
  override sound = "sound/magic/fleshtostone.ogg";
}

// ---- tesla blast (lightning.dm) ----

export class TeslaBlast extends TargetedSpell {
  override type = `${SPELL}/targeted/tesla`;
  override name = "Tesla Blast";
  override desc = "Charge up a tesla arc and release it at a random nearby target! You can move freely while it charges. The arc jumps between targets and can knock them down.";
  override chargeType: Spell["chargeType"] = "recharge";
  override chargeMax = 300;
  override clothesReq = true;
  override invocation = "UN'LTD P'WAH!";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 7;
  override cooldownMin = 30;
  override selectionType: Spell["selectionType"] = "view";
  override randomTarget = true;
  ready = false;
  override actionIconState = "lightning";
  private halo = { icon: "icons/effects/effects", state: "electricity", layer: 4.5 };

  override click(user: Mob) {
    if (!this.ready && this.castCheck(false, user)) void this.startChargeup(user);
  }
  async startChargeup(user: Mob) {
    this.ready = true;
    user.toChat("<span class='notice'>You start gathering the power.</span>");
    user.addOverlay(this.halo);
    world.playSound(user.getTurf()!, "sound/magic/lightning_chargeup.ogg", 50, false);
    if (await user.doMob(user, 100, { uninterruptible: true })) {
      if (this.ready && this.castCheck(true, user)) this.chooseTargets(user);
      else this.revertCastQuiet(user);
    } else this.revertCastQuiet(user);
  }
  reset(user: Mob) {
    this.ready = false;
    user.cutOverlay(this.halo);
  }
  revertCastQuiet(user: Mob) {
    this.reset(user);
    super.revertCast(user);
  }
  override revertCast(user: Mob | null = this.owner) {
    user?.toChat("<span class='notice'>No target found in range.</span>");
    if (user) this.reset(user);
    super.revertCast(user);
  }
  override cast(targets: Atom[], user: Mob | null) {
    this.ready = false;
    const target = targets[0];
    if (!user || !(target instanceof Living)) return;
    if (Math.max(Math.abs(user.x - target.x), Math.abs(user.y - target.y)) > this.range) {
      user.toChat(`<span class='warning'>${e(target.name)} is too far away!</span>`);
      return this.reset(user);
    }
    world.playSound(user.getTurf()!, "sound/magic/lightningbolt.ogg", 50, true);
    beam(user, target, `lightning${rand(1, 12)}`, "icons/effects/beam.dmi", 5);
    this.bolt(user, target, 30, 5, user);
    this.reset(user);
  }
  bolt(origin: Mob, target: Living, boltEnergy: number, bounces: number, user: Mob) {
    beam(origin, target, `lightning${rand(1, 12)}`, "icons/effects/beam.dmi", 5);
    const current = target;
    if (antiMagicCheck(current)) {
      current.playSound("sound/magic/lightningshock.ogg", 50, true, -1);
      current.visibleMessage(`<span class='warning'>${e(current.name)} absorbs the spell, remaining unharmed!</span>`, "<span class='userdanger'>You absorb the spell, remaining unharmed!</span>");
    } else if (bounces < 1) {
      current.electrocuteAct(boltEnergy, "Lightning Bolt", 1, true);
      current.playSound("sound/magic/lightningshock.ogg", 50, true, -1);
    } else {
      current.electrocuteAct(boltEnergy, "Lightning Bolt", 1, true);
      current.playSound("sound/magic/lightningshock.ogg", 50, true, -1);
      // The original's precedence skips the caster, and the current target when the line to it is clear
      const possible = viewOrRange(this.range, target as unknown as Mob, "view").filter((M): M is Living => M instanceof Living && !(user === M || (target === M && losCheck(current, M))));
      if (!possible.length) return;
      const next = pick(possible);
      this.bolt(current, next, Math.max(boltEnergy - 5, 5), bounces - 1, user);
    }
  }
}

// ---- mind transfer (mind_transfer.dm) ----

/**
 * The antagonist roles whose minds resist a mind swap (wizards, cultists, servants of Ratvar, changelings and
 * revolutionaries). Each antagonist module adds its own datum, so the spells don't depend on the antagonists.
 */
export const mindswapResistantRoles: AntagClass[] = [];

export class MindTransfer extends TargetedSpell {
  override type = `${SPELL}/targeted/mind_transfer`;
  override name = "Mind Transfer";
  override desc = "This spell allows the user to switch bodies with a target.";
  override school = "transmutation";
  override chargeMax = 600;
  override clothesReq = false;
  override invocation = "GIN'YU CAPAN";
  override invocationType: Spell["invocationType"] = "whisper";
  override range = 1;
  override cooldownMin = 200;
  unconsciousAmountCaster = 400;
  unconsciousAmountVictim = 400;
  override actionIconState = "mindswap";
  override cast(targets: Atom[], user: Mob | null) {
    if (user instanceof Living) this.swap(targets, user);
  }
  /** cast(targets, user, distanceoverride, silent) */
  swap(targets: Atom[], user: Living, distanceoverride = false, silent = false): boolean {
    const say = (msg: string) => !silent && user.toChat(msg);
    if (!targets.length) return say("<span class='warning'>No mind found!</span>"), false;
    if (targets.length > 1) return say("<span class='warning'>Too many minds! You're not a hive damnit!</span>"), false;
    let target = targets[0] as Living;
    if (!(target instanceof Living)) return false;
    const inOview = target !== user && Math.max(Math.abs(target.x - user.x), Math.abs(target.y - user.y)) <= this.range && world.inView(user, target, this.range);
    if (!inOview && !distanceoverride) return say(`<span class='warning'>${e(target.name)} is too far away!</span>`), false;
    if (target.isType("/mob/living/simple_animal/hostile/megafauna")) return say("<span class='warning'>This creature is too powerful to control!</span>"), false;
    if (target.stat === Stat.Dead) return say("<span class='warning'>You don't particularly want to be dead!</span>"), false;
    if (!target.userkey) return say(`<span class='warning'>${e(target.name)} appears to be catatonic! Not even magic can affect their vacant mind.</span>`), false;
    if (user.suiciding) return say("<span class='warning'>You're killing yourself! You can't concentrate enough to do this!</span>"), false;
    const resists = mindswapResistantRoles.some((type) => target.mind?.hasAntagDatum(type));
    if (antiMagicCheck(target, true, false) || resists || target.userkey.startsWith("@")) return say("<span class='warning'>Their mind is resisting your spell!</span>"), false;
    const stand = target as Living & { summoner?: Living | null };
    if (target.isType("/mob/living/simple_animal/hostile/guardian") && stand.summoner) {
      if (stand.summoner === user) return say("<span class='warning'>Swapping minds with your own guardian would just put you back into your own head!</span>"), false;
      target = stand.summoner;
    }
    const victim = target;
    const caster = user;
    // The swap: the victim's mind waits in a ghost while the caster takes their body, then takes the caster's
    const victimMind = victim.mind;
    const victimSpells = spellsOf(victim).mind.splice(0);
    const ghost = victim.ghostize(false);
    transferMind(caster, victim);
    victimMind?.transferTo(caster, true);
    for (const S of victimSpells) {
      spellsOf(caster).mind.push(S);
      S.grant(caster);
    }
    ghost?.qdel();
    log(LogCategory.Attack, `${victim.userkey} (the caster) swapped minds with ${caster.userkey}`);
    caster.unconscious(this.unconsciousAmountCaster);
    victim.unconscious(this.unconsciousAmountVictim);
    caster.client?.sendSound({ file: "sound/magic/mandswap.ogg", volume: 100 });
    victim.client?.sendSound({ file: "sound/magic/mandswap.ogg", volume: 100 });
    return true;
  }
}

registerType("/obj/item/projectile/magic/spell", SpellProjectile);
registerType("/obj/item/projectile/magic/spell/magic_missile", MagicMissileProjectile);
registerType("/obj/item/projectile/spellcard", SpellCardProjectile);
registerType("/obj/item/spellpacket/lightningbolt", SpellPacket);
registerType("/obj/effect/forcefield/wizard", WizardForcefield);
registerType("/obj/effect/dummy/phased_mob/spell_jaunt", SpellJaunt);
registerType("/obj/item/melee/touch_attack", TouchAttack);
registerType("/obj/item/melee/touch_attack/disintegrate", DisintegrateTouch);
registerType("/obj/item/melee/touch_attack/fleshtostone", FleshToStoneTouch);

for (const C of [
  ProjectileSpell, DumbfireProjectileSpell, MagicMissile, AimedSpell, LightningBoltSpell, FireballSpell, SpellCards,
  GeneticSpell, InflictHandler, TriggerSpell, EmplosionSpell, ExplosionSpell, TurfTeleport, Blink, CultBlink, AreaTeleport,
  TeleportSpell, SantaTeleport, ConjureSpell, SummonEdSwarm, LinkWorlds, Timestop, SummonCarp, Artificer, SummonCreatures,
  SummonCreaturesCult, ConjureItem, SpellPacketSpell, Mutate, SmokeSpell, LesserSmoke, DisableTech, BlindSpell, InflictBlind,
  GeneticBlind, Repulse, XenoRepulse, SpaceDragonRepulse, SacredFlame, Knock, Forcewall, EtherealJaunt, Charge, TouchSpell, Disintegrate, FleshToStone,
  TeslaBlast, MindTransfer,
]) registerSpell(new C().type, C as unknown as new () => Spell);

void spellsOf;
void SmokeSpread;
void turnDir;
