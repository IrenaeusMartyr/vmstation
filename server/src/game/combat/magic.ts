// Magic staves and wands, and the bolts they fire. Ported from modules/projectiles/guns/magic.dm,
// guns/magic/{staff,wand}.dm and projectile/magic.dm.
//
// Magic guns hold charges instead of ammo and (staves) slowly recharge them. Wands roll their charges when made and
// can be used on yourself, with consequences. The bolts: death, resurrection, teleportation, safety, door creation,
// change (the wabbajack), animation (objects come to life), the spellblade's cutting energy, arcane barrage, the
// locker bolt, flying, fetching, sapping, antimagic, necropotence, lightning and fireballs. Anti-magic stops all of
// them (medical/traumas_magic.ts blocks the hit)
import { getPolicy, PolicyKeyword } from "../policy";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, factionRef, type Mob } from "../../engine/mob";
import { Item, type AttackType } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Gun, Projectile, fireProjectile, BallisticGun, EnergyGun, projectilePathOf } from "./weapons";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import type { Statue } from "../mobs/animals/hostiles";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { explosion } from "../explosion";
import { teslaZap, TESLA } from "../power/singularity";
import { addMoodEvent } from "../mood";
import { applyStatus, defineStatus } from "../status_effects";
import { dismember, LIMBS } from "../mobs/limbs";
import { beam, type Beam } from "../effects/beam";
import { capitalize, pick, prob, theName } from "../util";
import { log, LogCategory } from "../../log";
import { Subsystem, Master } from "../../controllers/master";
import { Closet } from "../objects/structures";
import { doTeleport, TELEPORT_CHANNEL_MAGIC, findSafeTurf } from "../effects/teleport";
import { SmokeSpread } from "../effects/smoke";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const antiMagic = (m: Atom) => m instanceof Living && m.traits.has(Trait.AntiMagic);
const inDen = (m: Mob) => !!m.getTurf()?.area.isType("/area/wizard_station");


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
  /** hit_reaction(): it parries blows, not bullets */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (attackType === "projectile") finalBlockChance = 0;
    return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
  }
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
    if (doTeleport(user, user, { precision: 10, channel: TELEPORT_CHANNEL_MAGIC })) {
      new SmokeSpread().setUp(3, user.loc).start();
      this.charges--;
    }
    super.zapSelf(user);
  }
}
export class SafetyWand extends Wand {
  override type = "/obj/item/gun/magic/wand/safety";
  override zapSelf(user: Mob) {
    const origin = user.getTurf();
    const destination = findSafeTurf();
    if (destination && doTeleport(user, destination, { channel: TELEPORT_CHANNEL_MAGIC })) {
      for (const t of [origin, destination]) {
        new SmokeSpread().setUp(0, t).start();
      }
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
    let teleammount = 0;
    for (const stuff of [...t.contents] as Movable[]) {
      if (stuff.anchored || !stuff.loc || stuff instanceof Observer || stuff === (this as Movable) || !stuff.forceMove) continue;
      if (doTeleport(stuff, stuff, { precision: 10, channel: TELEPORT_CHANNEL_MAGIC })) {
        teleammount++;
        // Smoke drops off if a lot of stuff is moved for the sake of sanity
        new SmokeSpread().setUp(Math.max(4 - teleammount, 0), stuff.loc).start();
      }
    }
  }
}
export class SafetyBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/safety";
  override onHit(target: Atom) {
    if (target.isTurf() || !(target as Movable).forceMove) return;
    const origin = target.getTurf();
    const destination = findSafeTurf();
    if (destination && doTeleport(target as Movable, destination, { channel: TELEPORT_CHANNEL_MAGIC })) {
      for (const t of [origin, destination]) {
        new SmokeSpread().setUp(0, t).start();
      }
    }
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
  m.wabbajackAct();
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
  const polyMsg = getPolicy(PolicyKeyword.Polymorph);
  if (polyMsg) n.toChat(polyMsg);
  log(LogCategory.Attack, `${m.ckey ?? "npc"}/${m.name} was wabbajacked into ${n.name} (${path})`);
  m.qdel();
  return n;
}

// ---- animation: objects come alive ----
/** GLOB.protected_objects: what animation and copy mimics leave alone */
const PROTECTED_OBJECTS = ["/obj/structure/table", "/obj/structure/cable", "/obj/structure/window"];
const COPY_MIMIC = "/mob/living/simple_animal/hostile/mimic/copy";
const COPY_MIMIC_RANGED = "/mob/living/simple_animal/hostile/mimic/copy/ranged";
const PETRIFIED_STATUE = "/obj/structure/statue/petrified";
const ANIMATED_STATUE = "/mob/living/simple_animal/hostile/statue";
/** The googly eyes stuck on whatever a copy mimic copies */
const GOOGLY_EYES = { icon: "icons/mob/mob", state: "googly_eyes" };

/** isitem() || isstructure() */
function isItemOrStructure(O: Atom): boolean {
  return O instanceof Item || O.isType("/obj/structure");
}

/**
 * animate_atom_living(): items and structures come alive as mimics loyal to whoever animated them (guns as ones that
 * shoot), a petrified statue as an animate statue with the stoned mob's mind in it, and a copy mimic changes sides
 */
export function animateAtom(a: Atom, owner: Mob | null) {
  if (isItemOrStructure(a) && !PROTECTED_OBJECTS.some((p) => a.isType(p))) {
    if (a.isType(PETRIFIED_STATUE)) {
      const P = a as Movable & { petrified: Living | null };
      const L = P.petrified;
      if (!L) return;
      const S = world.spawn<Statue>(ANIMATED_STATUE, P.loc);
      S.setCreator(owner instanceof Living ? owner : null);
      S.name = `statue of ${L.name}`;
      if (owner) S.faction = [factionRef(owner)];
      S.icon = P.icon;
      S.iconState = P.iconState;
      S.copyOverlays(P, true);
      S.color = P.color;
      S.copyAtomColours(P);
      if (L.mind) {
        L.mind.transferTo(S);
        if (owner) S.toChat(`<span class='userdanger'>You are an animate statue. You cannot move when monitored, but are nearly invincible and deadly when unobserved! Do not harm ${escapeHtml(owner.name)}, your creator.</span>`);
      }
      P.forceMove(S);
      return;
    }
    const m = world.spawn<CopyMimic>(a instanceof Gun ? COPY_MIMIC_RANGED : COPY_MIMIC, a.loc);
    m.copyObject(a as Movable, owner);
  } else if (a instanceof CopyMimic) {
    // Change our allegiance!
    if (owner) a.changeOwner(owner);
  }
}
world.events.on("animateAtomLiving", (a: Atom, owner: Mob | null) => animateAtom(a, owner));

/** /mob/living/simple_animal/hostile/mimic/copy: an object come alive, hitting with its weight and wearing googly eyes */
export class CopyMimic extends HostileAnimal {
  override type = COPY_MIMIC;
  creator: Mob | null = null;
  destroyObjects = 0;
  /** knockdown_people: dense, anchored things knock people over */
  knockdownPeople = 0;
  overlayGooglyEyes = true;
  /** Objects eventually revert to normal if no one is around to terrorize */
  idledamage = true;

  /** CheckObject() */
  checkObject(O: Atom): boolean {
    return isItemOrStructure(O) && !PROTECTED_OBJECTS.some((p) => O.isType(p));
  }

  /**
   * CopyObject(): the object goes inside and lends its look; structures and machines take a beating and knock people
   * down if they were bolted down, items hit as hard as they would and move as slowly as they're big
   */
  copyObject(O: Movable, user: Mob | null, destroyOriginal = false): boolean {
    if (!destroyOriginal && !this.checkObject(O)) return false;
    O.forceMove(this);
    this.name = O.name;
    this.desc = O.desc;
    this.icon = O.icon;
    this.iconState = O.iconState;
    this.iconLiving = this.iconState;
    this.copyOverlays(O);
    if (this.overlayGooglyEyes) this.addOverlay(GOOGLY_EYES);
    if (O.isType("/obj/structure") || O.isType("/obj/machinery")) {
      // The mob's own anchored, not the object's
      this.health = (this.anchored ? 1 : 0) * 50 + 50;
      this.destroyObjects = 1;
      if (O.density && O.anchored) {
        this.knockdownPeople = 1;
        this.meleeDamageLower *= 2;
        this.meleeDamageUpper *= 2;
      }
    } else if (O instanceof Item) {
      this.health = 15 * O.wClass;
      this.meleeDamageLower = 2 + O.force;
      this.meleeDamageUpper = 2 + O.force;
      this.moveToDelay = 2 * O.wClass + 1;
    }
    this.maxHealth = this.health;
    if (user) {
      this.creator = user;
      this.faction.push(factionRef(user));
    }
    if (destroyOriginal) O.qdel();
    return true;
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed) return;
    if (this.idledamage && !this.target && !this.ckey) this.adjustBruteLoss(1);
    // A fix for animated statues from the flesh to stone spell
    for (const M of [...this.contents]) if (M instanceof Living) this.death();
  }

  /** death(): whatever it was drops out */
  override death(gibbed = false) {
    const T = this.getTurf();
    for (const M of [...this.contents]) M.forceMove(T);
    super.death(gibbed);
  }

  /** ListTargets(): never its creator */
  override listTargets(): Atom[] {
    return super.listTargets().filter((A) => A !== this.creator);
  }

  /** ChangeOwner(): a new creator, whose side it is now on too */
  changeOwner(owner: Mob) {
    if (owner === this.creator) return;
    this.loseTarget();
    this.creator = owner;
    const ref = factionRef(owner);
    if (!this.faction.includes(ref)) this.faction.push(ref);
  }

  /** DestroySurroundings(): only the structures and machines break things in the way */
  override destroySurroundings() {
    if (this.destroyObjects) super.destroySurroundings();
  }

  /** AttackingTarget(): the heavy ones can knock their target down */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (this.knockdownPeople && r && prob(15) && t instanceof Carbon) {
      t.paralyze(40);
      t.visibleMessage(`<span class='danger'>${escapeHtml(capitalize(theName(this.name)))} knocks down ${escapeHtml(theName(t.name))}!</span>`, `<span class='userdanger'>${escapeHtml(capitalize(theName(this.name)))} knocks you down!</span>`);
    }
    return r;
  }
}

/** /mob/living/simple_animal/hostile/mimic/copy/ranged: an animated gun, shooting with the gun's own ammo until it runs dry */
export class RangedCopyMimic extends CopyMimic {
  override type = COPY_MIMIC_RANGED;
  trueGun: Gun | null = null;
  zapstick: MagicGun | null = null;
  pewgun: BallisticGun | null = null;
  zapgun: EnergyGun | null = null;

  override copyObject(O: Movable, creator: Mob | null, destroyOriginal = false): boolean {
    if (!super.copyObject(O, creator, destroyOriginal)) return false;
    this.emoteSee = ["aims menacingly"];
    this.objDamage = 0;
    // ENVIRONMENT_SMASH_NONE
    this.environmentSmash = 0;
    this.ranged = 1;
    // Just enough to shoot
    this.retreatDistance = 1;
    this.minimumDistance = 6;
    const G = O as Gun;
    this.meleeDamageUpper = G.force;
    this.meleeDamageLower = G.force - Math.max(0, G.force / 2);
    this.moveToDelay = 2 * G.wClass + 1;
    this.projectilesound = G.fireSound;
    this.trueGun = G;
    if (G instanceof MagicGun) {
      this.zapstick = G;
      this.projectiletype = projectilePathOf(G.casing());
    }
    if (G instanceof BallisticGun) {
      this.pewgun = G;
      this.casingtype = pathOf(resolvedVars(G.magType).ammoType);
    }
    if (G instanceof EnergyGun) {
      this.zapgun = G;
      const E = G.ammoType[G.select];
      this.projectiletype = E ? projectilePathOf(E) : null;
    }
    return true;
  }

  /** OpenFire(): only while the gun has charge or rounds; empty, it charges in to hit with it */
  override openFire(theTarget: Atom) {
    const zapgun = this.zapgun, zapstick = this.zapstick, pewgun = this.pewgun;
    if (zapgun) {
      if (zapgun.cell) {
        const cost = zapgun.eCost();
        if (zapgun.cell.charge >= cost) {
          zapgun.cell.use(cost);
          zapgun.updateIcon();
          super.openFire(theTarget);
        }
      }
    } else if (zapstick) {
      if (zapstick.charges) {
        zapstick.charges--;
        zapstick.updateIcon();
        super.openFire(theTarget);
      }
    } else if (pewgun) {
      if (pewgun.chambered) {
        super.openFire(theTarget);
        // The spent casing is ejected where it stands
        world.spawn(pewgun.chambered, this.loc);
        pewgun.chambered = null;
        if (pewgun.magazine?.rounds.length) pewgun.chambered = pewgun.magazine.rounds.pop()!;
        pewgun.updateIcon();
      } else if (pewgun.magazine?.rounds.length) {
        // Only true for pumpguns
        pewgun.chambered = pewgun.magazine.rounds.pop()!;
        this.visibleMessage(`<span class='danger'>The <b>${escapeHtml(this.name)}</b> cocks itself!</span>`);
      }
    } else {
      // BANZAIIII
      this.ranged = 0;
      this.retreatDistance = 0;
      this.minimumDistance = 1;
      return;
    }
    if (this.trueGun) {
      this.iconState = this.trueGun.iconState;
      this.iconLiving = this.trueGun.iconState;
    }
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
registerType(COPY_MIMIC, CopyMimic);
registerType(COPY_MIMIC_RANGED, RangedCopyMimic);
