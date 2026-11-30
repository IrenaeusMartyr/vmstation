// Magic staves and wands, and the bolts they fire. Ported from modules/projectiles/guns/magic.dm,
// guns/magic/{staff,wand}.dm and projectile/magic.dm.
//
// Magic guns hold charges instead of ammo and (staves) slowly recharge them. Wands roll their charges when made and
// can be used on yourself, with consequences. The bolts: death, resurrection, teleportation, safety, door creation,
// change (the wabbajack), animation (objects come to life), the spellblade's cutting energy, arcane barrage, the
// locker bolt, flying, fetching, sapping, antimagic, necropotence, lightning and fireballs. Anti-magic stops all of
// them (medical/traumas_magic.ts blocks the hit)
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Gun, Projectile, fireProjectile } from "./weapons";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { explosion } from "../explosion";
import { teslaZap, TESLA } from "../power/singularity";
import { addMoodEvent } from "../mood";
import { applyStatus, defineStatus } from "../status_effects";
import { dismember, LIMBS } from "../mobs/limbs";
import { beam, type Beam } from "../effects/beam";
import { pick, prob } from "../util";
import { log, LogCategory } from "../../log";
import { Subsystem, Master } from "../../controllers/master";
import { Closet } from "../objects/structures";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const antiMagic = (m: Atom) => m instanceof Living && m.traits.has(Trait.AntiMagic);
const inDen = (m: Mob) => !!m.getTurf()?.area.isType("/area/wizard_station");

/** A random safe station floor: breathable, on the station, not in space (find_safe_turf) */
export function findSafeTurf(): Turf | null {
  const lvl = world.level(world.stationZ);
  if (!lvl) return null;
  for (let i = 0; i < 300; i++) {
    const t = lvl.turfs[Math.floor(Math.random() * lvl.turfs.length)];
    const air = (t as Turf & { air?: { pressure(): number } | null } | null)?.air;
    if (!t || t.density || !t.isType("/turf/open/floor") || t.contents.some((c) => c.density)) continue;
    if (!air || air.pressure() < 80 || air.pressure() > 130) continue;
    return t;
  }
  return null;
}
/** do_teleport(thing, thing, radius): somewhere random within the radius */
export function scatterTeleport(thing: Movable, radius: number) {
  const here = thing.getTurf();
  if (!here) return false;
  for (let i = 0; i < 30; i++) {
    const t = world.turfAt(here.x + Math.round((Math.random() * 2 - 1) * radius), here.y + Math.round((Math.random() * 2 - 1) * radius), here.z);
    if (t && !t.density) {
      thing.forceMove(t);
      return true;
    }
  }
  return false;
}
const smoke = (t: Turf | null) => t && typeExists("/obj/effect/particle_effect/smoke") && world.spawn("/obj/effect/particle_effect/smoke", t);

// ---- the guns ----
export class MagicGun extends Gun {
  override type = "/obj/item/gun/magic";
  maxCharges = 6;
  charges = 0;
  rechargeRate = 4;
  chargeTick = 0;
  canCharge = true;
  noDenUsage = 0;
  checksAntimagic = true;
  override fireSound = "sound/weapons/emitter.ogg";
  override initialize() {
    super.initialize();
    this.charges = this.maxCharges;
    if (this.canCharge) SSmagicguns.guns.add(this);
  }
  casing() {
    return pathOf(resolvedVars(this.type).ammoType) ?? "/obj/item/ammo_casing/magic";
  }
  /** process_fire(): the Den is off limits for some, and anti-magic jams the lot */
  override shoot(target: Atom, user: Mob) {
    if (this.noDenUsage) {
      if (inDen(user)) return user.toChat(`<span class='warning'>You know better than to violate the security of The Den, best wait until you leave to use ${e(this.name)}.</span>`);
      this.noDenUsage = 0;
    }
    if (this.checksAntimagic && antiMagic(user)) return user.toChat(`<span class='warning'>Something is interfering with ${e(this.name)}.</span>`);
    if (!this.charges) return user.toChat(`<span class='warning'>The ${e(this.name)} whizzles quietly.</span>`);
    super.shoot(target, user);
  }
  override nextShot() {
    if (!this.charges) return null;
    this.charges--;
    return this.casing();
  }
  override harmful() {
    return true;
  }
  /** process(): a charge back every few ticks */
  recharge() {
    if (++this.chargeTick < this.rechargeRate || this.charges >= this.maxCharges) return;
    this.chargeTick = 0;
    this.charges++;
  }
  override qdel() {
    SSmagicguns.guns.delete(this);
    super.qdel();
  }
}

class MagicGunSubsystem extends Subsystem {
  name = "Magic guns";
  override wait = 20; // SSobj ticks
  guns = new Set<MagicGun>();
  fire() {
    for (const g of this.guns) if (!g.destroyed) g.recharge();
  }
}
export const SSmagicguns = Master.add(new MagicGunSubsystem());

const CHAOS_BOLTS = ["/obj/item/projectile/magic/change", "/obj/item/projectile/magic/animate", "/obj/item/projectile/magic/resurrection", "/obj/item/projectile/magic/death", "/obj/item/projectile/magic/teleport", "/obj/item/projectile/magic/door", "/obj/item/projectile/magic/aoe/fireball", "/obj/item/projectile/magic/spellblade", "/obj/item/projectile/magic/arcane_barrage", "/obj/item/projectile/magic/locker", "/obj/item/projectile/magic/flying", "/obj/item/projectile/magic/bounty", "/obj/item/projectile/magic/antimagic", "/obj/item/projectile/magic/fetch", "/obj/item/projectile/magic/sapping", "/obj/item/projectile/magic/necropotence", "/obj/item/projectile/magic", "/obj/item/projectile/temp/chill", "/obj/item/projectile/magic/wipe"];
/** The staff of chaos: any bolt at all */
export class ChaosStaff extends MagicGun {
  override type = "/obj/item/gun/magic/staff/chaos";
  override shoot(target: Atom, user: Mob) {
    const from = user.getTurf();
    if (!from || !this.charges) return super.shoot(target, user);
    if (this.noDenUsage && inDen(user)) return super.shoot(target, user);
    this.noDenUsage = 0;
    this.charges--;
    const p = fireProjectile(pick(CHAOS_BOLTS), from, target, user);
    if (p) this.modifyProjectile(p);
    this.playSound(this.fireSound, 50, true);
  }
}
/** The spellblade cuts as well as it shoots */
export class Spellblade extends MagicGun {
  override type = "/obj/item/gun/magic/staff/spellblade";
}

export class Wand extends MagicGun {
  override type = "/obj/item/gun/magic/wand";
  variableCharges = true;
  override initialize() {
    // 25% the listed charges, 50% half, 25% a third
    const v = resolvedVars(this.type) as { maxCharges?: number; variableCharges?: boolean };
    const max = Number(v.maxCharges ?? 100);
    this.maxCharges = v.variableCharges === false || !prob(75) ? max : prob(33) ? Math.ceil(max / 3) : Math.ceil(max / 2);
    super.initialize();
    this.maxCharges = this.charges;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`Has ${this.charges} charge${this.charges === 1 ? "" : "s"} remaining.`);
    return out;
  }
  override updateIconState() {
    const base = String(resolvedVars(this.type).iconState ?? this.iconState).replace(/-drained$/, "");
    this.iconState = this.charges ? base : `${base}-drained`;
  }
  override attack(target: Mob, user: Mob) {
    if (target === user) return this.useOnSelf(user);
    super.attack(target, user);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (target === (user as Atom)) return this.useOnSelf(user);
    if (!this.charges) return user.toChat(`<span class='warning'>The ${e(this.name)} whizzles quietly.</span>`);
    super.afterAttack(target, user, proximity);
    this.updateIcon();
  }
  useOnSelf(user: Mob) {
    if (!this.charges) return user.toChat(`<span class='warning'>The ${e(this.name)} whizzles quietly.</span>`);
    if (this.noDenUsage) {
      if (inDen(user)) return user.toChat(`<span class='warning'>You know better than to violate the security of The Den, best wait until you leave to use ${e(this.name)}.</span>`);
      this.noDenUsage = 0;
    }
    this.zapSelf(user);
    this.updateIcon();
  }
  zapSelf(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(user.name)} zaps themself with ${e(this.name)}.</span>`);
    user.playSound(this.fireSound, 50, true);
    log(LogCategory.Attack, `${user.ckey} zapped themself with a ${this.name}`);
  }
}
export class DeathWand extends Wand {
  override type = "/obj/item/gun/magic/wand/death";
  override zapSelf(user: Mob) {
    super.zapSelf(user);
    user.toChat(`<span class='warning'>You irradiate yourself with pure energy! ${pick(["Do not pass go. Do not collect 200 zorkmids.", "You feel more confident in your spell casting skills.", "You Die...", "Do you want your possessions identified?"])}</span>`);
    (user as Living).adjustOxyLoss?.(500);
    this.charges--;
  }
}
export class ResurrectionWand extends Wand {
  override type = "/obj/item/gun/magic/wand/resurrection";
  override zapSelf(user: Mob) {
    super.zapSelf(user);
    this.charges--;
    if (antiMagic(user)) return user.visibleMessage(`<span class='warning'>${e(this.name)} has no effect on ${e(user.name)}!</span>`);
    (user as Living).revive?.(true);
    user.toChat("<span class='notice'>You feel great!</span>");
  }
}
export class PolymorphWand extends Wand {
  override type = "/obj/item/gun/magic/wand/polymorph";
  override zapSelf(user: Mob) {
    super.zapSelf(user);
    this.charges--;
    wabbajack(user as Living);
  }
}
export class TeleportWand extends Wand {
  override type = "/obj/item/gun/magic/wand/teleport";
  override zapSelf(user: Mob) {
    if (scatterTeleport(user, 10)) {
      smoke(user.getTurf());
      this.charges--;
    }
    super.zapSelf(user);
  }
}
export class SafetyWand extends Wand {
  override type = "/obj/item/gun/magic/wand/safety";
  override zapSelf(user: Mob) {
    const from = user.getTurf();
    const to = findSafeTurf();
    if (to) {
      user.forceMove(to);
      smoke(from);
      smoke(to);
    }
    super.zapSelf(user);
  }
}
export class DoorWand extends Wand {
  override type = "/obj/item/gun/magic/wand/door";
  override zapSelf(user: Mob) {
    user.toChat("<span class='notice'>You feel vaguely more open with your feelings.</span>");
    this.charges--;
    super.zapSelf(user);
  }
}
export class FireballWand extends Wand {
  override type = "/obj/item/gun/magic/wand/fireball";
  override zapSelf(user: Mob) {
    super.zapSelf(user);
    explosion(user.getTurf(), -1, 0, 2, 3);
    flames(user.getTurf(), 2);
    this.charges--;
  }
}
function flames(t: Turf | null, range: number) {
  if (!t || range <= 0) return;
  for (const n of world.turfsInRange(t, range)) if (!n.density && typeExists("/obj/effect/hotspot")) world.spawn("/obj/effect/hotspot", n);
}

// ---- the bolts ----
export class MagicBolt extends Projectile {
  override type = "/obj/item/projectile/magic";
}
export class DeathBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/death";
  override onHit(target: Atom) {
    if (target instanceof Living) target.death();
  }
}
export class ResurrectionBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/resurrection";
  override onHit(target: Atom) {
    if (!(target instanceof Living)) return;
    const wasDead = target.stat === Stat.Dead;
    target.revive(true);
    if (wasDead && target.stat !== Stat.Dead) {
      // Even suicides come back
      const ghost = [...world.players].find((p) => p.mob instanceof Observer && (p.mob as Observer & { origBody?: Mob }).origBody === target);
      ghost?.setMob(target);
      target.toChat("<span class='notice'>You rise with a start, you're alive!!!</span>");
    } else target.toChat("<span class='notice'>You feel great!</span>");
  }
}
export class TeleportBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/teleport";
  override onHit(target: Atom) {
    const t = target.isTurf() ? target : target.getTurf();
    if (!t) return;
    let moved = 0;
    for (const thing of [...t.contents] as Movable[]) {
      if (thing.anchored || thing instanceof Observer || thing === (this as Movable) || !thing.forceMove) continue;
      if (scatterTeleport(thing, 10)) {
        moved++;
        // Smoke drops off if a lot of stuff is moved
        if (4 - moved > 0) smoke(thing.getTurf());
      }
    }
  }
}
export class SafetyBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/safety";
  override onHit(target: Atom) {
    if (target.isTurf() || !(target as Movable).forceMove) return;
    const from = target.getTurf();
    const to = findSafeTurf();
    if (!to) return;
    (target as Movable).forceMove(to);
    smoke(from);
    smoke(to);
  }
}
const DOOR_TYPES = ["/obj/structure/mineral_door/wood", "/obj/structure/mineral_door/iron", "/obj/structure/mineral_door/silver", "/obj/structure/mineral_door/gold", "/obj/structure/mineral_door/uranium", "/obj/structure/mineral_door/sandstone", "/obj/structure/mineral_door/transparent/plasma", "/obj/structure/mineral_door/transparent/diamond"];
export class DoorBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/door";
  override onHit(target: Atom) {
    if (target.isType("/obj/machinery/door")) {
      const d = target as Atom & { locked?: boolean; open?(): void };
      d.locked = false;
      d.open?.();
      return;
    }
    const t = target.getTurf();
    if (!t || !t.isType("/turf/closed") || t.isType("/turf/closed/indestructible")) return;
    const nt = t.changeTurf("/turf/open/floor/plating");
    const door = world.spawn<Atom & { open?(): void }>(pick(DOOR_TYPES.filter((p) => typeExists(p))), nt);
    door.open?.();
  }
}
export class ChangeBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/change";
  override onHit(target: Atom) {
    if (target instanceof Living) wabbajack(target);
  }
}
export class AnimateBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/animate";
  override onHit(target: Atom) {
    animateAtom(target, this.firer);
  }
}
export class Spellbolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/spellblade";
  dismemberment = 50;
  override onHit(target: Atom) {
    // dismemberment: a chance to take off whatever it hit
    if (target instanceof Human && target.stat !== Stat.Dead && prob(this.dismemberment)) {
      const zone = this.defZone === "l_hand" ? "l_arm" : this.defZone === "r_hand" ? "r_arm" : this.defZone;
      if ((LIMBS as readonly string[]).includes(zone) && zone !== "head") dismember(target, zone, "sliced clean off");
    }
  }
}
/** The locker bolt: it swallows whoever it hits and drops them in a magically sealed locker */
export class LockerBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/locker";
  weld = true;
  created = false;
  override onHit(target: Atom) {
    if (this.created || !(target instanceof Living)) return;
    this.created = true;
    const t = target.getTurf();
    if (!t) return;
    const locker = world.spawn<Atom & { welded?: boolean; opened?: boolean; close?(): void; insert?(m: Movable): void }>("/obj/structure/closet/decay", t);
    target.forceMove(locker);
    locker.opened = false;
    locker.welded = this.weld;
    locker.updateIcon();
  }
}
/** The cursed locker: it bursts open after five minutes, and fades away once it has been opened */
export class DecayCloset extends Closet {
  override type = "/obj/structure/closet/decay";
  override initialize() {
    super.initialize();
    this.addTimer(() => !this.destroyed && this.bustOpen(), 3000);
    this.addTimer(() => {
      if (this.destroyed || !this.welded) return;
      this.iconState = "cursed";
    }, 5);
  }
  bustOpen() {
    this.welded = false;
    this.open(null);
    this.decaySoon();
  }
  decaySoon() {
    this.addTimer(() => {
      if (this.destroyed) return;
      for (const c of [...this.contents] as Movable[]) c.forceMove(this.getTurf());
      this.qdel();
    }, 150);
  }
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (this.opened) this.decaySoon();
    return r;
  }
}
export class FlyingBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/flying";
  override onHit(target: Atom) {
    if (!(target instanceof Living)) return;
    const t = world.turfAt(Math.round(target.x + this.vx * 200), Math.round(target.y + this.vy * 200), target.z) ?? farTurf(target, this.vx, this.vy);
    if (t) target.throwAt(t, 200, 4, this.firer);
  }
}
export class FetchBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/fetch";
  override onHit(target: Atom) {
    const f = this.firer;
    if (!(target instanceof Living) || !f) return;
    const dx = Math.sign(f.x - target.x);
    const dy = Math.sign(f.y - target.y);
    const t = farTurf(target, dx, dy);
    if (t) target.throwAt(t, 200, 4, f);
  }
}
/** get_edge_target_turf(): as far as the map goes that way */
function farTurf(from: Atom, dx: number, dy: number): Turf | null {
  let last: Turf | null = from.getTurf();
  for (let i = 1; i < 255; i++) {
    const t = world.turfAt(Math.round(from.x + dx * i), Math.round(from.y + dy * i), from.z);
    if (!t) break;
    last = t;
  }
  return last;
}
export class AntimagicBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/antimagic";
  override onHit(target: Atom) {
    if (target instanceof Living) applyStatus(target, "antimagic");
  }
}
defineStatus({
  id: "antimagic",
  duration: 100,
  statusType: "refresh",
  apply(s) {
    s.owner.traits.add(Trait.AntiMagic);
    s.owner.toChat("<span class='notice'>You feel a strange sense of sheltering from magic.</span>");
  },
  remove(s) {
    s.owner.traits.delete(Trait.AntiMagic);
  },
});
export class SappingBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/sapping";
  override onHit(target: Atom) {
    if (target instanceof Living) addMoodEvent(target, "sapped", "sapped");
  }
}
/** Necropotence: each hit eats some of your soul, and it puts your spells straight back on cooldown */
export class NecropotenceBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/necropotence";
  override onHit(target: Atom) {
    if (!(target instanceof Living) || !target.ckey) return;
    target.toChat("<span class='danger'>Your body feels drained and there is a burning pain in your chest.</span>");
    target.maxHealth -= 20;
    target.updateHealth();
    if (target.maxHealth <= 0) target.toChat(`<span class='userdanger'>Your weakened soul is completely consumed by the ${e(this.name)}!</span>`);
    world.events.emit("resetSpellCooldowns", target);
  }
}
/** The lightning bolt drags a beam behind it and arcs on impact */
export class LightningBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/aoe/lightning";
  teslaPower = 20000;
  teslaRange = 15;
  chain: Beam | null = null;
  override fire(from: Turf, target: Atom, firer: Mob | null) {
    super.fire(from, target, firer);
    if (firer) this.chain = beam(firer, this, `lightning${1 + Math.floor(Math.random() * 12)}`, "icons/effects/beam.dmi", Infinity, Infinity);
  }
  override onHit() {
    teslaZap(this, this.teslaRange, this.teslaPower, TESLA.MOB_DAMAGE | TESLA.MOB_STUN | TESLA.OBJ_DAMAGE);
    this.chain?.end();
  }
  override onRange() {
    this.chain?.end();
  }
}
export class FireballBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/aoe/fireball";
  expHeavy = 0;
  expLight = 2;
  expFlash = 3;
  expFire = 2;
  override onHit(target: Atom) {
    if (target instanceof Living) target.adjustFireLoss(10);
    const t = target.getTurf();
    if (this.isType("/obj/item/projectile/magic/aoe/fireball/infernal")) {
      for (let i = 0; i < 50; i += 10) this.addTimer(() => {
        explosion(t, -1, -1, -1, this.expFlash);
        flames(t, this.expFire);
      }, i);
      return;
    }
    explosion(t, -1, this.expHeavy, this.expLight, this.expFlash);
    flames(t, this.expFire);
  }
}

// ---- wabbajack ----
const WABBA_ANIMALS = ["/mob/living/simple_animal/hostile/carp", "/mob/living/simple_animal/hostile/bear", "/mob/living/simple_animal/hostile/mushroom", "/mob/living/simple_animal/hostile/statue", "/mob/living/simple_animal/hostile/retaliate/bat", "/mob/living/simple_animal/hostile/retaliate/goat", "/mob/living/simple_animal/hostile/killertomato", "/mob/living/simple_animal/hostile/poison/giant_spider", "/mob/living/simple_animal/hostile/poison/giant_spider/hunter", "/mob/living/simple_animal/hostile/carp/ranged", "/mob/living/simple_animal/hostile/asteroid/basilisk/watcher", "/mob/living/simple_animal/hostile/asteroid/goliath/beast", "/mob/living/simple_animal/hostile/headcrab", "/mob/living/simple_animal/hostile/stickman", "/mob/living/simple_animal/hostile/megafauna/dragon/lesser", "/mob/living/simple_animal/hostile/gorilla", "/mob/living/simple_animal/parrot", "/mob/living/simple_animal/pet/dog/corgi", "/mob/living/simple_animal/crab", "/mob/living/simple_animal/pet/dog/pug", "/mob/living/simple_animal/pet/cat", "/mob/living/simple_animal/mouse", "/mob/living/simple_animal/chicken", "/mob/living/simple_animal/cow", "/mob/living/simple_animal/hostile/lizard", "/mob/living/simple_animal/pet/fox", "/mob/living/simple_animal/butterfly", "/mob/living/simple_animal/pet/cat/cak", "/mob/living/simple_animal/chick"];
const WABBA_SPECIES = ["human", "lizard", "moth", "fly", "jelly", "plasmaman", "skeleton", "golem", "pod", "shadow", "abductor", "zombie"];
/** wabbajack(): a random new body, monkey to megafauna, and the old one is gone */
export function wabbajack(m: Living): Living | null {
  if (!(m instanceof Living) || m.stat === Stat.Dead || m.hasTrait(Trait.Godmode) || m.destroyed) return null;
  const at = m.getTurf();
  if (!at) return null;
  // Everything they carry falls to the floor
  for (const i of [...m.contents]) if (i instanceof Item) {
    m.unequip(i, true);
    i.forceMove(at);
  }
  const kind = pick(["monkey", "robot", "slime", "xeno", "humanoid", "animal"]);
  let path: string;
  switch (kind) {
    case "monkey": path = "/mob/living/carbon/monkey"; break;
    case "robot": path = pick(["/mob/living/silicon/robot", "/mob/living/silicon/robot/modules/syndicate", "/mob/living/silicon/robot/modules/syndicate/medical"]); break;
    case "slime": path = "/mob/living/simple_animal/slime/random"; break;
    case "xeno": path = pick(["/mob/living/carbon/alien/humanoid/hunter", "/mob/living/carbon/alien/humanoid/sentinel"]); break;
    case "animal": path = pick(WABBA_ANIMALS.filter((p) => typeExists(p))); break;
    default: path = "/mob/living/carbon/human";
  }
  if (!typeExists(path)) path = "/mob/living/carbon/human";
  const n = world.spawn<Living>(path, at);
  if (n instanceof Human && prob(50)) world.events.emit("setSpecies", n, pick(WABBA_SPECIES));
  if (n instanceof Human) world.events.emit("randomiseAppearance", n);
  if (n instanceof SimpleAnimal && !(n instanceof HostileAnimal)) n.faction = ["neutral"];
  for (const l of m.languages) n.grantLanguage(l);
  const player = [...world.players].find((p) => p.mob === m);
  if (player) player.setMob(n);
  n.toChat(`<span class='warning'>Your form morphs into that of a ${kind}.</span>`);
  log(LogCategory.Attack, `${m.ckey ?? "npc"}/${m.name} was wabbajacked into ${n.name} (${path})`);
  m.qdel();
  return n;
}

// ---- animation: objects come alive ----
const PROTECTED = ["/obj/structure/table", "/obj/structure/cable", "/obj/structure/window", "/obj/item/projectile"];
/** animate_atom_living(): items and structures become mimics loyal to whoever animated them */
export function animateAtom(a: Atom, owner: Mob | null) {
  if (a instanceof CopyMimic) {
    if (owner) a.setOwner(owner);
    return;
  }
  if (!(a instanceof Item || a.isType("/obj/structure")) || PROTECTED.some((p) => a.isType(p)) || (a as Movable).anchored && a instanceof Item) return;
  const t = a.getTurf();
  if (!t) return;
  const m = world.spawn<CopyMimic>("/mob/living/simple_animal/hostile/mimic/copy", t);
  m.copy(a as Movable, owner);
}
export class CopyMimic extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/mimic/copy";
  original: Movable | null = null;
  creator: Mob | null = null;
  copy(o: Movable, owner: Mob | null) {
    this.original = o;
    o.forceMove(this);
    this.name = o.name;
    this.desc = o.desc;
    this.icon = o.icon;
    this.iconState = o.iconState;
    this.color = o.color;
    // Bigger things hit harder and take more beating
    if (o instanceof Item) {
      this.maxHealth = 15 * o.wClass;
      this.meleeDamageLower = 2 + o.force;
      this.meleeDamageUpper = 2 + o.force;
    } else {
      this.maxHealth = 100;
      this.meleeDamageLower = this.meleeDamageUpper = 15;
    }
    this.health = this.maxHealth;
    if (owner) this.setOwner(owner);
  }
  setOwner(owner: Mob) {
    this.creator = owner;
    this.faction = [`ref_${owner.id}`];
  }
  override findTarget() {
    const t = super.findTarget();
    return t === this.creator ? null : t;
  }
  override death(gibbed = false) {
    const o = this.original;
    if (o && !o.destroyed) o.forceMove(this.getTurf());
    this.original = null;
    super.death(gibbed);
    this.addTimer(() => this.destroyed || this.qdel(), 1);
  }
}

registerType("/obj/item/gun/magic", MagicGun);
registerType("/obj/item/gun/magic/staff/chaos", ChaosStaff);
registerType("/obj/item/gun/magic/staff/spellblade", Spellblade);
registerType("/obj/item/gun/magic/wand", Wand);
registerType("/obj/item/gun/magic/wand/death", DeathWand);
registerType("/obj/item/gun/magic/wand/resurrection", ResurrectionWand);
registerType("/obj/item/gun/magic/wand/polymorph", PolymorphWand);
registerType("/obj/item/gun/magic/wand/teleport", TeleportWand);
registerType("/obj/item/gun/magic/wand/safety", SafetyWand);
registerType("/obj/item/gun/magic/wand/door", DoorWand);
registerType("/obj/item/gun/magic/wand/fireball", FireballWand);
registerType("/obj/item/projectile/magic", MagicBolt);
registerType("/obj/item/projectile/magic/death", DeathBolt);
registerType("/obj/item/projectile/magic/resurrection", ResurrectionBolt);
registerType("/obj/item/projectile/magic/teleport", TeleportBolt);
registerType("/obj/item/projectile/magic/safety", SafetyBolt);
registerType("/obj/item/projectile/magic/door", DoorBolt);
registerType("/obj/item/projectile/magic/change", ChangeBolt);
registerType("/obj/item/projectile/magic/animate", AnimateBolt);
registerType("/obj/item/projectile/magic/spellblade", Spellbolt);
registerType("/obj/item/projectile/magic/locker", LockerBolt);
registerType("/obj/structure/closet/decay", DecayCloset);
registerType("/obj/item/projectile/magic/flying", FlyingBolt);
registerType("/obj/item/projectile/magic/fetch", FetchBolt);
registerType("/obj/item/projectile/magic/antimagic", AntimagicBolt);
registerType("/obj/item/projectile/magic/sapping", SappingBolt);
registerType("/obj/item/projectile/magic/necropotence", NecropotenceBolt);
registerType("/obj/item/projectile/magic/aoe/lightning", LightningBolt);
registerType("/obj/item/projectile/magic/aoe/fireball", FireballBolt);
registerType("/mob/living/simple_animal/hostile/mimic/copy", CopyMimic);
