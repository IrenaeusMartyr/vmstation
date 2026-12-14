// Kinetic mining tools. Ported from modules/projectiles/guns/energy/kinetic_accelerator.dm,
// modules/mining/equipment/resonator.dm and the syphon mark from datums/status_effects/neutral.dm.
//
// The proto-kinetic accelerator fires a short-range bolt that breaks rock and hits hard in low pressure (a quarter
// as hard indoors). It overheats after every shot and reloads itself, slower for each other accelerator you carry.
// Modkits fit into its mod capacity: range, damage, cooldown, mining and offensive blasts, the tendril modules
// (rapid repeater, lifesteal, resonator blasts, death syphon), the syndicate pressure mod, the trigger guard and
// the cosmetic chassis and tracers. A crowbar takes them all out again.
//
// The resonator lays fields that burst after three or five seconds, crushing rock and hurting whoever is inside;
// using it on a field bursts it early
import { BulletAct } from "../../engine/atom";
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, Mob } from "../../engine/mob";
import { Item, TRIGGER_GUARD_ALLOW_ALL, TRIGGER_GUARD_NORMAL } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { EnergyGun, EnergyCasing, Projectile } from "../combat/weapons";
import { Living } from "../mobs/living";
import { Mineral } from "../turfs/turfs";
import { TempVisual } from "../effects/effects";
import { applyStatus, defineStatus, statusEffects } from "../status_effects";
import { registerUI } from "../ui";
import { aAn } from "../util";
import { log, LogCategory } from "../../log";
import { BorgUpgrade } from "../silicon/borg_upgrades";
import type { Cyborg } from "../mobs/silicon";

const e = escapeHtml;
const LAVALAND_EQUIPMENT_EFFECT_PRESSURE = 50;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** lavaland_equipment_pressure_check(): is it thin enough out here for mining gear to work at full strength? */
export function lowPressure(t: Turf | null): boolean {
  if (!t) return false;
  const air = (t as Turf & { air?: { pressure(): number } | null }).air;
  if (air) return air.pressure() <= LAVALAND_EQUIPMENT_EFFECT_PRESSURE;
  // Rock keeps the thin air it formed in (lavaland and airless asteroid); other walls hold station air
  return t instanceof Mineral;
}

// ---- the accelerator ----
export class KineticAccelerator extends EnergyGun {
  override type = "/obj/item/gun/energy/kinetic_accelerator";
  overheatTime = 16;
  holdsCharge = false;
  uniqueFrequency = false;
  overheat = false;
  maxModCapacity = 100;
  modkits: Modkit[] = [];
  /** recharge_timerid */
  rechargeTimerid: TimerId | null = null;
  override initialize() {
    super.initialize();
    if (!this.holdsCharge) this.empty();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.maxModCapacity) {
      out.push(`<b>${this.getRemainingModCapacity()}%</b> mod capacity remaining.`, "<span class='info'>You can use a <b>crowbar</b> to remove modules.</span>");
      for (const M of this.getModkits()) out.push(`<span class='notice'>There is ${aAn(M.name)} installed, using <b>${M.cost}%</b> capacity.</span>`);
    }
    return out;
  }
  override crowbarAct(user: Mob, I: Item) {
    if (this.modkits.length) {
      user.toChat("<span class='notice'>You pry the modifications out.</span>");
      I.playToolSound(this, 100);
      for (const M of [...this.modkits]) M.uninstall(this);
    } else user.toChat("<span class='notice'>There are no modifications currently installed.</span>");
    return true;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof Modkit) {
      I.install(this, user);
      return false;
    }
    return super.attackBy(I, user, params);
  }
  getRemainingModCapacity() {
    let currentCapacityUsed = 0;
    for (const M of this.getModkits()) currentCapacityUsed += M.cost;
    return this.maxModCapacity - currentCapacityUsed;
  }
  getModkits() {
    return [...this.modkits];
  }
  /** modify_projectile() */
  modifyProjectile(K: KineticProjectile) {
    // do something special on-hit, easy!
    K.kineticGun = this;
    for (const M of this.getModkits()) M.modifyProjectile(K);
  }
  override shootLiveShot(user: Mob, pointblank = false, pbtarget: Atom | null = null, message = true) {
    super.shootLiveShot(user, pointblank, pbtarget, message);
    this.attemptReload();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (!this.canShoot()) this.attemptReload();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    // Put it on a delay because moving item from slot to hand calls dropped().
    if (!this.destroyed && !this.holdsCharge) this.addTimer(() => this.emptyIfNotHeld(), 2);
  }
  emptyIfNotHeld() {
    if (!(this.loc instanceof Mob)) this.empty();
  }
  empty() {
    if (this.cell) this.cell.use(this.cell.charge);
    this.updateIcon();
  }
  /** attempt_reload(): each other accelerator on the same frequency you carry slows the reload */
  attemptReload(rechargeTime = 0) {
    if (!this.cell) return;
    if (this.overheat) return;
    if (!rechargeTime) rechargeTime = this.overheatTime;
    this.overheat = true;
    let carried = 0;
    if (!this.uniqueFrequency) {
      for (const K of this.loc!.getAllContents()) if (K instanceof KineticAccelerator && !K.uniqueFrequency) carried++;
      carried = Math.max(carried, 1);
    } else carried = 1;
    deltimer(this.rechargeTimerid);
    this.rechargeTimerid = this.addTimer(() => this.reload(), rechargeTime * carried, TimerFlag.Stoppable);
  }
  reload() {
    this.cell!.give(this.cell!.maxcharge);
    if (!this.suppressed) this.loc?.playSound("sound/weapons/kenetic_reload.ogg", 60, true);
    else if (this.loc instanceof Mob) this.loc.toChat(`<span class='warning'>${e(this.name)} silently charges up.</span>`);
    this.updateIcon();
    this.overheat = false;
  }
  override empAct() {}
  /** update_icon(): cut_overlays() takes the attachments with it when it can shoot */
  override buildOverlays() {
    if (!this.canShoot()) return [...super.buildOverlays(), { icon: this.icon, state: `${this.iconState}_empty`, layer: 0.3 }];
    return [];
  }
}

// ---- the bolt ----
/** /obj/item/ammo_casing/energy/kinetic: the gun's modkits shape each bolt */
class KineticCasing extends EnergyCasing {
  override type = "/obj/item/ammo_casing/energy/kinetic";
  override readyProj(target: Atom, user: Mob, quiet: boolean, zoneOverride = "", firedFrom: Atom | null = null) {
    super.readyProj(target, user, quiet, zoneOverride, firedFrom);
    if (this.loc instanceof KineticAccelerator) this.loc.modifyProjectile(this.BB as KineticProjectile);
  }
}

export class KineticProjectile extends Projectile {
  override type = "/obj/item/projectile/kinetic";
  pressureDecreaseActive = false;
  pressureDecrease = 0.25;
  kineticGun: KineticAccelerator | null = null;
  struck = false;
  override prehit(target: Atom) {
    const r = super.prehit(target);
    if (r) {
      for (const m of this.kineticGun?.modkits ?? []) m.projectilePrehit(this, target, this.kineticGun!);
      if (!lowPressure(target.getTurf())) {
        this.name = `weakened ${this.name}`;
        this.damage *= this.pressureDecrease;
        this.pressureDecreaseActive = true;
      }
    }
    return r;
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    this.strikeThing(target);
    return super.onHit(target, blocked);
  }
  override onRange() {
    this.strikeThing(null);
  }
  strikeThing(target: Atom | null) {
    if (this.struck) return;
    this.struck = true;
    const t = target?.getTurf() ?? this.getTurf();
    if (!t) return;
    const ka = this.kineticGun;
    if (ka) {
      for (const m of ka.modkits) m.projectileStrikePredamage(this, t, target, ka);
      for (const m of ka.modkits) m.projectileStrike(this, t, target, ka);
    }
    if (t instanceof Mineral) t.getsDrilled((this.firer instanceof Mob ? this.firer : null));
    const fx = world.spawn<Atom>("/obj/effect/temp_visual/kinetic_blast", t);
    if (this.color) fx.color = this.color;
  }
}

// ---- modkits ----
export class Modkit extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/modkit";
  deniedType: string | null = null;
  maximumOfType = 1;
  cost = 30;
  modifier = 1;
  minebotUpgrade = true;
  minebotExclusive = false;
  override initialize() {
    super.initialize();
    this.deniedType = pathOf(resolvedVars(this.type).deniedType);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>Occupies <b>${this.cost}%</b> of mod capacity.</span>`);
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof KineticAccelerator && !user.isType("/mob/living/silicon")) {
      this.install(item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  onMinebot(ka: KineticAccelerator) {
    return !!ka.loc?.isType("/mob/living/simple_animal/hostile/mining_drone");
  }
  install(ka: KineticAccelerator, user: Mob): boolean {
    if (this.minebotUpgrade) {
      if (this.minebotExclusive && !this.onMinebot(ka)) return user.toChat("<span class='notice'>The modkit you're trying to install is only rated for minebot use.</span>"), false;
    } else if (this.onMinebot(ka)) return user.toChat("<span class='notice'>The modkit you're trying to install is not rated for minebot use.</span>"), false;
    let ok = true;
    if (this.deniedType) {
      const denied = this.deniedType;
      if (ka.modkits.filter((m) => m.isType(denied)).length >= this.maximumOfType) ok = false;
    }
    if (ka.getRemainingModCapacity() < this.cost) {
      user.toChat(`<span class='notice'>You don't have room(<b>${ka.getRemainingModCapacity()}%</b> remaining, ${this.cost}% needed) to install this modkit. Use a crowbar to remove existing modkits.</span>`);
      return false;
    }
    if (!ok) {
      user.toChat("<span class='notice'>The modkit you're trying to install would conflict with an already installed modkit. Use a crowbar to remove existing modkits.</span>");
      return false;
    }
    if (this.loc === user || user.isHolding(this)) {
      if (!user.transferItemTo(this, ka)) return false;
    } else this.forceMove(ka);
    user.toChat("<span class='notice'>You install the modkit.</span>");
    this.playSound("sound/items/screwdriver.ogg", 100, true);
    ka.modkits.push(this);
    this.installed(ka);
    return true;
  }
  /** action(): fitted to the module's kinetic accelerator */
  override action(R: Cyborg, user: Mob): boolean {
    if (!super.action(R, user)) return false;
    for (const H of R.module.modules) if (H instanceof KineticAccelerator && H.isType("/obj/item/gun/energy/kinetic_accelerator/cyborg")) return this.install(H, user);
    return false;
  }
  override deactivate(R: Cyborg, user: Mob | null = null): boolean {
    if (!super.deactivate(R, user)) return false;
    for (const KA of R.module.modules) if (KA instanceof KineticAccelerator && KA.isType("/obj/item/gun/energy/kinetic_accelerator/cyborg")) this.uninstall(KA);
    return true;
  }
  /** Effects of being fitted (cooldown, chassis...) */
  installed(_ka: KineticAccelerator) {}
  uninstall(ka: KineticAccelerator) {
    this.forceMove(ka.getTurf());
    ka.modkits = ka.modkits.filter((m) => m !== this);
  }
  modifyProjectile(_k: KineticProjectile) {}
  /** Before any damage at all, and before the pressure penalty */
  projectilePrehit(_k: KineticProjectile, _target: Atom, _ka: KineticAccelerator) {}
  /** Before the mods that do damage */
  projectileStrikePredamage(_k: KineticProjectile, _t: Turf, _target: Atom | null, _ka: KineticAccelerator) {}
  projectileStrike(_k: KineticProjectile, _t: Turf, _target: Atom | null, _ka: KineticAccelerator) {}
}

export class RangeModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/range";
  override modifyProjectile(k: KineticProjectile) {
    k.range += this.modifier;
  }
}
export class DamageModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/damage";
  override modifyProjectile(k: KineticProjectile) {
    k.damage += this.modifier;
  }
}
export class CooldownModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/cooldown";
  override installed(ka: KineticAccelerator) {
    ka.overheatTime -= this.modifier;
  }
  override uninstall(ka: KineticAccelerator) {
    ka.overheatTime += this.modifier;
    super.uninstall(ka);
  }
}
/** Quarters the cooldown on hitting something alive (or rock), but the base cooldown goes way up */
export class RepeaterModkit extends CooldownModkit {
  override type = "/obj/item/borg/upgrade/modkit/cooldown/repeater";
  override projectileStrikePredamage(_k: KineticProjectile, t: Turf, target: Atom | null, ka: KineticAccelerator) {
    const valid = (target instanceof Living && target.stat !== Stat.Dead) || t instanceof Mineral;
    if (!valid) return;
    ka.overheat = false;
    ka.attemptReload(ka.overheatTime * 0.25);
  }
}

/** Blasts: the first one installed takes the stats of the rest, so several stack into one bigger blast */
export class AoeModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/aoe";
  turfAoe = false;
  statsStolen = false;
  override installed(ka: KineticAccelerator) {
    for (const m of ka.modkits) {
      if (!(m instanceof AoeModkit) || m === this || m.statsStolen) continue;
      this.modifier += m.modifier;
      m.modifier = 0;
      this.turfAoe = this.turfAoe || m.turfAoe;
      m.turfAoe = false;
      m.statsStolen = true;
    }
  }
  override uninstall(ka: KineticAccelerator) {
    super.uninstall(ka);
    const v = resolvedVars(this.type) as { modifier?: number; turfAoe?: boolean };
    this.modifier = v.modifier ?? 0;
    this.turfAoe = !!v.turfAoe;
    this.statsStolen = false;
  }
  override modifyProjectile(k: KineticProjectile) {
    k.name = "kinetic explosion";
  }
  override projectileStrike(k: KineticProjectile, t: Turf, target: Atom | null) {
    if (this.statsStolen) return;
    world.spawn("/obj/effect/temp_visual/explosion/fast", t);
    if (this.turfAoe) for (const n of [...world.turfsInRange(t, 1)]) if (n !== t && n instanceof Mineral) n.getsDrilled((k.firer instanceof Mob ? k.firer : null));
    if (!this.modifier) return;
    for (const n of world.turfsInRange(t, 1)) {
      for (const l of [...n.contents]) {
        if (!(l instanceof Living) || l === k.firer || l === target) continue;
        const armor = Math.max(0, l.getArmor(k.defZone, k.flag) - k.armourPenetration);
        l.applyDamage(k.damage * this.modifier, k.damageType, k.defZone, armor);
        l.toChat(`<span class='userdanger'>You're struck by a ${e(k.name)}!</span>`);
      }
    }
  }
}

/** A little healing for the shooter on hitting something alive: brute first, then burns, then air */
export class LifestealModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/lifesteal";
  override projectilePrehit(k: KineticProjectile, target: Atom) {
    if (!(target instanceof Living) || target.stat === Stat.Dead || !(k.firer instanceof Living)) return;
    let left = this.modifier;
    const f = k.firer;
    for (const [get, adj] of [[() => f.getBruteLoss(), (n: number) => f.adjustBruteLoss(-n)], [() => f.getFireLoss(), (n: number) => f.adjustFireLoss(-n)], [() => f.oxyLoss, (n: number) => f.adjustOxyLoss(-n)]] as const) {
      if (left <= 0) break;
      const n = Math.min(left, get());
      if (n > 0) adj(n);
      left -= n;
    }
  }
}

/** Shots leave resonance fields, or burst one already there for a bonus */
export class ResonatorBlastModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/resonator_blasts";
  override projectileStrike(k: KineticProjectile, t: Turf) {
    if (t instanceof Mineral) return; // No fields on rock
    const r = t.contents.find((c): c is ResonanceField => c instanceof ResonanceField);
    if (r) {
      r.damageMultiplier = this.modifier;
      r.burst();
      return;
    }
    ResonanceField.create(t, (k.firer instanceof Mob ? k.firer : null), null, 30);
  }
}

/** The death syphon: every kill of a kind makes the next one of that kind easier */
export class BountyModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/bounty";
  maximumBounty = 25;
  reaped = new Map<string, number>();
  override projectilePrehit(_k: KineticProjectile, target: Atom) {
    if (!(target instanceof Living)) return;
    // Replace our own mark rather than stacking it, so one kill is one reward
    for (const s of [...statusEffects(target)]) if (s.def.id === "syphon_mark" && s.data.reward === this) s.data.reward = null;
    applyStatus(target, "syphon_mark", this);
  }
  override projectileStrike(k: KineticProjectile, _t: Turf, target: Atom | null) {
    if (!(target instanceof Living)) return;
    const bonus = this.reaped.get(target.type);
    if (!bonus) return;
    const mod = k.pressureDecreaseActive ? k.pressureDecrease : 1;
    const armor = Math.max(0, target.getArmor(k.defZone, k.flag) - k.armourPenetration);
    target.applyDamage(bonus * mod, k.damageType, k.defZone, armor);
  }
  getKill(l: Living) {
    const bonus = l.isType("/mob/living/simple_animal/hostile/megafauna") ? 4 : 1;
    this.reaped.set(l.type, Math.min((this.reaped.get(l.type) ?? 0) + this.modifier * bonus, this.maximumBounty));
  }
}
defineStatus({
  id: "syphon_mark",
  duration: 50,
  statusType: "multiple",
  apply(s, reward) {
    if (s.owner.stat === Stat.Dead) return false;
    s.data.reward = reward;
  },
  tick(s) {
    if (s.owner.stat !== Stat.Dead) return;
    const r = s.data.reward as BountyModkit | null;
    s.data.reward = null;
    if (r && !r.destroyed) r.getKill(s.owner);
    s.expires = 0;
  },
  remove(s) {
    // Killed between ticks: still counts
    const r = s.data.reward as BountyModkit | null;
    if (r && !r.destroyed && s.owner.stat === Stat.Dead) r.getKill(s.owner);
  },
});

/** The syndicate pressure mod: less of a penalty indoors */
export class IndoorsModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/indoors";
  override modifyProjectile(k: KineticProjectile) {
    k.pressureDecrease *= this.modifier;
  }
}
/** Lets things that can't normally pull a trigger (minebots aside) fire it */
export class TriggerGuardModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/trigger_guard";
  override installed(ka: KineticAccelerator) {
    ka.triggerGuard = TRIGGER_GUARD_ALLOW_ALL;
  }
  override uninstall(ka: KineticAccelerator) {
    ka.triggerGuard = TRIGGER_GUARD_NORMAL;
    super.uninstall(ka);
  }
}
export class ChassisModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/chassis_mod";
  chassisIcon = "kineticgun_u";
  chassisName = "super-kinetic accelerator";
  override installed(ka: KineticAccelerator) {
    ka.iconState = this.chassisIcon;
    ka.name = this.chassisName;
    ka.updateIcon();
  }
  override uninstall(ka: KineticAccelerator) {
    const v = resolvedVars(ka.type) as { iconState?: string; name?: string };
    ka.iconState = v.iconState ?? "kineticgun";
    ka.name = v.name ?? "proto-kinetic accelerator";
    ka.updateIcon();
    super.uninstall(ka);
  }
}
export class TracerModkit extends Modkit {
  override type = "/obj/item/borg/upgrade/modkit/tracer";
  boltColor = "#FFFFFF";
  override modifyProjectile(k: KineticProjectile) {
    k.iconState = "ka_tracer";
    k.color = this.boltColor;
  }
  override attackSelf(user: Mob) {
    if (!this.isType("/obj/item/borg/upgrade/modkit/tracer/adjustable")) return;
    user.client?.openWindow({ id: `tracer${this.id}`, kind: "textinput", title: "Choose Color", width: 280, height: 160, data: { ui: "katracer", action: "colour", arg: "text", extra: { m: this.id }, prompt: "Bolt colour (#rrggbb)", maxLength: 7 } });
  }
}

// ---- the resonator ----
export class Resonator extends Item {
  override type = "/obj/item/resonator";
  burstTime = 30;
  fieldlimit = 4;
  quickBurstMod = 0.8;
  fieldList = new Set<ResonanceField>();
  override attackSelf(user: Mob) {
    this.burstTime = this.burstTime === 50 ? 30 : 50;
    user.toChat(`<span class='info'>You set the resonator's fields to detonate after ${this.burstTime / 10} seconds.</span>`);
  }
  /** CreateResonance(): a new field, or burst the one that's there early */
  createResonance(target: Atom, user: Mob) {
    const t = target.getTurf();
    if (!t) return;
    const r = t.contents.find((c): c is ResonanceField => c instanceof ResonanceField);
    if (r) {
      r.damageMultiplier = this.quickBurstMod;
      r.burst();
      return;
    }
    if (this.fieldList.size >= this.fieldlimit) return;
    ResonanceField.create(t, user, this, this.burstTime);
    user.changeNextMove(8);
  }
  override preAttack(target: Atom, user: Mob) {
    if (target === (this as Atom) || target.loc === user) return false;
    this.createResonance(target, user);
    return true;
  }
}

/** A resonance field: crushes rock and hurts whoever is in it when it bursts. Three times as strong in thin air */
export class ResonanceField extends TempVisual {
  override type = "/obj/effect/temp_visual/resonance";
  resonanceDamage = 20;
  damageMultiplier = 1;
  creator: Mob | null = null;
  res: Resonator | null = null;
  bursting = false;
  static create(t: Turf, creator: Mob | null, res: Resonator | null, duration: number) {
    const r = world.spawn<ResonanceField>("/obj/effect/temp_visual/resonance", null);
    r.creator = creator;
    r.res = res;
    res?.fieldList.add(r);
    r.forceMove(t);
    r.playSound("sound/weapons/resonator_fire.ogg", 50, true);
    r.addTimer(() => r.burst(), duration);
    return r;
  }
  override initialize() {
    // The burst timer is set by create(); the base timer would delete it unburst
    this.duration = 0;
    super.initialize();
  }
  checkPressure(t: Turf) {
    this.resonanceDamage = Number(resolvedVars(this.type).resonanceDamage ?? 20);
    if (lowPressure(t)) {
      this.name = "strong resonance field";
      this.resonanceDamage *= 3;
    } else this.name = "resonance field";
    this.resonanceDamage *= this.damageMultiplier;
  }
  burst() {
    if (this.bursting || this.destroyed) return;
    this.bursting = true;
    const t = this.getTurf();
    if (t) {
      world.spawn("/obj/effect/temp_visual/resonance_crush", t);
      if (t instanceof Mineral) t.getsDrilled(this.creator);
      // The rock is floor now; the blast feels the air that's there
      const here = world.turfAt(t.x, t.y, t.z) ?? t;
      this.checkPressure(here);
      here.playSound("sound/weapons/resonator_blast.ogg", 50, true);
      for (const l of [...here.contents]) {
        if (!(l instanceof Living)) continue;
        if (this.creator) log(LogCategory.Attack, `${this.creator.userkey ?? this.creator.name} used a resonator field on ${l.userkey ?? "npc"}/${l.name}`);
        l.toChat(`<span class='userdanger'>${e(this.name)} ruptured with you in it!</span>`);
        l.applyDamage(this.resonanceDamage, "brute");
      }
    }
    this.qdel();
  }
  override qdel() {
    this.res?.fieldList.delete(this);
    this.res = null;
    super.qdel();
  }
}

registerUI("katracer", (p, _a, params) => {
  const m = world.get(Number(params.m));
  const c = String(params.text ?? "").trim();
  if (!(m instanceof TracerModkit) || !p.mob || m.loc !== p.mob || !/^#[0-9a-fA-F]{6}$/.test(c)) return;
  m.boltColor = c;
});

registerType("/obj/item/gun/energy/kinetic_accelerator", KineticAccelerator);
registerType("/obj/item/projectile/kinetic", KineticProjectile);
registerType("/obj/item/ammo_casing/energy/kinetic", KineticCasing);
registerType("/obj/item/borg/upgrade/modkit", Modkit);
registerType("/obj/item/borg/upgrade/modkit/range", RangeModkit);
registerType("/obj/item/borg/upgrade/modkit/damage", DamageModkit);
registerType("/obj/item/borg/upgrade/modkit/cooldown", CooldownModkit);
registerType("/obj/item/borg/upgrade/modkit/cooldown/repeater", RepeaterModkit);
registerType("/obj/item/borg/upgrade/modkit/aoe", AoeModkit);
registerType("/obj/item/borg/upgrade/modkit/lifesteal", LifestealModkit);
registerType("/obj/item/borg/upgrade/modkit/resonator_blasts", ResonatorBlastModkit);
registerType("/obj/item/borg/upgrade/modkit/bounty", BountyModkit);
registerType("/obj/item/borg/upgrade/modkit/indoors", IndoorsModkit);
registerType("/obj/item/borg/upgrade/modkit/trigger_guard", TriggerGuardModkit);
registerType("/obj/item/borg/upgrade/modkit/chassis_mod", ChassisModkit);
registerType("/obj/item/borg/upgrade/modkit/tracer", TracerModkit);
registerType("/obj/item/resonator", Resonator);
registerType("/obj/effect/temp_visual/resonance", ResonanceField);
