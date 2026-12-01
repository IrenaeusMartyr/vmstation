// Exosuit weapons (mecha/equipment/weapons/weapons.dm, mecha_ammo.dm). Combat mechs only (or a working mech with a
// concealed weapon bay, or a plasma cutter on any working mech). Energy weapons draw on the cell per shot; ballistic
// ones keep a loaded magazine and a reserve that ammo boxes top up (rearm from the stats window); launchers throw
// their payload (flashbangs, clusterbangs, banana peels, mousetraps, a punching glove). The H.O.N.K. honks.
// Firing in zero gravity pushes the mech back
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists, initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { turnAround } from "@vmstation/shared";
import { fireProjectile } from "../combat/weapons";
import { Carbon, Human } from "../mobs/human";
import { Space } from "../turfs/turfs";
import { noGravity } from "../mobs/spacemove";
import { log, LogCategory } from "../../log";
import { MechEquipment } from "./equipment_base";
import { Mecha } from "./mecha";
import { prob } from "../util";

const e = escapeHtml;
const pathVar = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | undefined)?.$type) ?? null;
const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));

export class MechWeapon extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon";
  projectile: string | null = null;
  fireSound = "";
  projectilesPerShot = 1;
  variance = 0;
  randomspread = false;
  projectileDelay = 0;
  kickback = true;
  override destroySound = "sound/mecha/weapdestr.ogg";
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.projectile = pathVar(v.projectile);
    this.fireSound = String(v.fireSound ?? "");
    this.projectilesPerShot = Number(v.projectilesPerShot ?? 1);
    this.variance = Number(v.variance ?? 0);
    this.randomspread = !!v.randomspread;
    this.projectileDelay = Number(v.projectileDelay ?? 0);
    this.kickback = v.kickback !== 0 && v.kickback !== false;
  }
  /** can_attach(): combat mechs, or one concealed weapon in a working mech's weapon bay */
  override canAttach(m: Mecha) {
    if (!super.canAttach(m)) return false;
    if (m.isType("/obj/mecha/combat")) return true;
    return m.contents.some((c) => c.isType("/obj/item/mecha_parts/concealed_weapon_bay")) && !m.equipment.some((x) => x instanceof MechWeapon);
  }
  shotAmount() {
    return this.projectilesPerShot;
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target)) return false;
    const from = c.getTurf();
    const to = target.getTurf();
    if (!from || !to || from === to || !this.projectile || !typeExists(this.projectile)) return false;
    this.setReady(false);
    const n = this.shotAmount();
    for (let i = 1; i <= n; i++) {
      let spread = 0;
      if (this.variance) spread = this.randomspread ? Math.round((Math.random() - 0.5) * this.variance) : Math.round((i / this.projectilesPerShot - 0.5) * this.variance);
      fireProjectile(this.projectile, c.getTurf() ?? from, target, c.occupant, spread);
      if (this.fireSound) c.playSound(this.fireSound, 50, true);
      if (this.projectileDelay) await sleep(this.projectileDelay);
    }
    this.kick();
    log(LogCategory.Attack, `${c.occupant?.ckey} fired ${this.name} from ${c.name} at ${target.name}`);
    return true;
  }
  /** newtonian_move(): firing in zero-g pushes the mech back a tile */
  kick() {
    const c = this.chassis;
    if (!this.kickback || !c || !noGravity(c.getTurf())) return;
    c.anchored = false;
    c.step(turnAround(c.dir));
    c.anchored = true;
  }
}

export class MechEnergyWeapon extends MechWeapon {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/energy";
  override shotAmount() {
    const c = this.chassis;
    return Math.min(Math.floor((c?.cell?.charge ?? 0) / Math.max(1, this.energyDrain)), this.projectilesPerShot);
  }
  override startCooldown() {
    this.setReady(false);
    this.chassis?.usePower(this.energyDrain * this.shotAmount());
    this.addTimer(() => this.setReady(true), this.equipCooldown);
  }
}

/** The plasma cutter also fits working mechs */
export class MechPlasmaCutter extends MechEnergyWeapon {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/energy/plasma";
  override canAttach(m: Mecha) {
    if (super.canAttach(m)) return true;
    return m.isType("/obj/mecha/working") && m.equipment.length < m.maxEquip;
  }
}

/** The H.O.N.K.'s horn: everyone near who isn't wearing earmuffs goes down */
export class MechHonker extends MechWeapon {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/honker";
  override canAttach(m: Mecha) {
    return super.canAttach(m) && m.isType("/obj/mecha/combat/honker");
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target)) return false;
    c.playSound("sound/items/airhorn.ogg", 100, true);
    c.occupantMessage("<font color='red' size='5'>HONK</font>");
    for (const m of world.mobsInView(c, 6)) {
      if (!(m instanceof Carbon) || m === c.occupant) continue;
      if (m instanceof Human && m.slots.ears?.isType("/obj/item/clothing/ears/earmuffs")) continue;
      const t = m.getTurf();
      if (t instanceof Space && Math.max(Math.abs(t.x - c.x), Math.abs(t.y - c.y)) > 1) continue; // in space nobody can hear you honk
      m.toChat("<font color='red' size='7'>HONK</font>");
      m.stuttering += 20;
      (m as Carbon & { adjustEarDamage?(a: number, b: number): void }).adjustEarDamage?.(0, 30);
      m.paralyze(60);
      if (prob(30)) {
        m.stun(200);
        m.unconscious(80);
      } else m.jitteriness = Math.max(m.jitteriness, 500);
    }
    log(LogCategory.Attack, `${c.occupant?.ckey} used a Mecha Honker at ${c.x},${c.y},${c.z}`);
    return true;
  }
}

export class MechBallistic extends MechWeapon {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic";
  projectiles = 0;
  projectilesCache = 0;
  projectilesCacheMax = 0;
  projectileEnergyCost = 0;
  disabledreload = false;
  ammoType: string | null = null;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.projectiles = Number(v.projectiles ?? 0);
    this.projectilesCache = Number(v.projectilesCache ?? 0);
    this.projectilesCacheMax = Number(v.projectilesCacheMax ?? 0);
    this.projectileEnergyCost = Number(v.projectileEnergyCost ?? 0);
    this.disabledreload = !!v.disabledreload;
    this.ammoType = (v.ammoType as string | null) ?? null;
    if (!this.fireSound) this.fireSound = "sound/weapons/gunshot.ogg";
  }
  maxProjectiles() {
    return Number(resolvedVars(this.type).projectiles ?? 0);
  }
  override shotAmount() {
    return Math.min(this.projectiles, this.projectilesPerShot);
  }
  override actionChecks(target: Atom | null) {
    return super.actionChecks(target) && this.projectiles > 0;
  }
  override equipInfo() {
    const rearm = !this.disabledreload && this.projectiles < this.maxProjectiles() ? ` - <a href='#' data-act='rearm' data-p='${e(JSON.stringify({ eq: this.id }))}'>Rearm</a>` : "";
    return `${super.equipInfo()} [${this.projectiles}${this.projectilesCacheMax && !this.projectileEnergyCost ? `/${this.projectilesCache}` : ""}]${rearm}`;
  }
  /** rearm(): from the reserve, or charge for energy-made rounds */
  override rearm() {
    const c = this.chassis;
    if (!c || this.projectiles >= this.maxProjectiles()) return false;
    let need = this.maxProjectiles() - this.projectiles;
    if (this.projectileEnergyCost) {
      while (c.getCharge() >= this.projectileEnergyCost && need) {
        this.projectiles++;
        need--;
        c.usePower(this.projectileEnergyCost);
      }
    } else {
      if (!this.projectilesCache) return false;
      const n = Math.min(need, this.projectilesCache);
      this.projectiles += n;
      this.projectilesCache -= n;
    }
    c.refreshStats();
    return true;
  }
  override needsRearm() {
    return this.projectiles <= 0;
  }
  override async action(target: Atom) {
    const n = this.shotAmount();
    if (!(await super.action(target))) return false;
    this.projectiles -= n;
    this.chassis?.refreshStats();
    return true;
  }
}

/** Launchers throw their payload instead of firing a projectile */
export class MechLauncher extends MechBallistic {
  override type = "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher";
  missileSpeed = 2;
  missileRange = 30;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.missileSpeed = Number(v.missileSpeed ?? 2);
    this.missileRange = Number(v.missileRange ?? 30);
  }
  override canAttach(m: Mecha) {
    const honkOnly = this.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/banana_mortar") || this.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/mousetrap_mortar") || this.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/punching_glove") || this.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang/tearstache");
    return super.canAttach(m) && (!honkOnly || m.isType("/obj/mecha/combat/honker"));
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target) || !this.projectile || !typeExists(this.projectile)) return false;
    const o = world.spawn<Item & Movable>(this.projectile, c.getTurf());
    c.playSound(this.fireSound, 50, true);
    this.projectiles--;
    this.projInit(o);
    const to = target.getTurf();
    if (to) o.throwAt(to, this.missileRange, this.missileSpeed, c.occupant);
    if (this.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/punching_glove")) c.occupantMessage("<font color='red' size='5'>HONK</font>");
    c.refreshStats();
    return true;
  }
  /** proj_init(): prime the flashbang, arm the mousetrap */
  projInit(o: Item) {
    const c = this.chassis;
    if (this.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang")) {
      log(LogCategory.Attack, `${c?.occupant?.ckey} fired a ${this.name} at ${c?.x},${c?.y},${c?.z}`);
      const det = Number(resolvedVars(this.type).detTime ?? 20);
      o.addTimer(() => (o as Item & { detonate?(): void }).detonate?.(), det);
    } else if (this.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/mousetrap_mortar")) (o as Item & { secured?: boolean }).secured = true;
  }
}

/** The punching glove knocks whatever it hits back seven tiles */
export class PunchingGlove extends Item {
  override type = "/obj/item/punching_glove";
  throwImpact(hit: Atom) {
    const m = hit as Movable & { throwAt?(t: Atom, r: number, s: number, th: Mob | null): void };
    if (!hit.isTurf() && m.throwAt) {
      const t = hit.getTurf();
      const d = t ? [hit.x - this.x, hit.y - this.y] : [0, 0];
      const edge = t && world.turfAt(Math.max(1, Math.min(255, t.x + Math.sign(d[0]) * 7)), Math.max(1, Math.min(255, t.y + Math.sign(d[1]) * 7)), t.z);
      if (edge) m.throwAt(edge, 7, 2, null);
    }
    this.qdel();
  }
}

// ---- ammo boxes (mecha_ammo.dm) ----
export class MechAmmo extends Item {
  override type = "/obj/item/mecha_ammo";
  rounds = 0;
  roundTerm = "round";
  directLoad = false;
  loadAudio = "sound/weapons/gun_magazine_insert_empty_1.ogg";
  ammoType: string | null = null;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.rounds = Number(v.rounds ?? 0);
    this.roundTerm = String(v.roundTerm ?? "round");
    this.directLoad = !!v.directLoad;
    this.loadAudio = String(v.loadAudio ?? this.loadAudio);
    this.ammoType = (v.ammoType as string | null) ?? null;
  }
  updateName() {
    if (this.rounds) return;
    this.name = "empty ammo box";
    this.desc = "An exosuit ammuniton box that has since been emptied. Please recycle.";
    this.iconState = "empty";
    this.changed();
  }
  override attackSelf(user: Mob) {
    if (this.rounds) return user.toChat("<span class='warning'>You cannot flatten the ammo box until it's empty!</span>");
    user.toChat(`<span class='notice'>You fold ${e(this.name)} flat.</span>`);
    const s = world.spawn<Item>("/obj/item/stack/sheet/metal", user.getTurf());
    this.qdel();
    user.putInHands(s);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.rounds) l.push(`There ${this.rounds > 1 ? "are" : "is"} ${this.rounds} ${this.roundTerm}${this.rounds > 1 ? "s" : ""} left.`);
    return l;
  }
}

/** ammo_resupply() */
export function ammoResupply(m: Mecha, a: MechAmmo, user: Mob, quiet = false) {
  if (!a.rounds) {
    if (!quiet) user.toChat("<span class='warning'>This box of ammo is empty!</span>");
    return false;
  }
  let found = false;
  for (const gun of m.equipment) {
    if (!(gun instanceof MechBallistic) || gun.ammoType !== a.ammoType) continue;
    found = true;
    const need = a.directLoad ? gun.maxProjectiles() - gun.projectiles : gun.projectilesCacheMax - gun.projectilesCache;
    if (!need) continue;
    const n = Math.min(need, a.rounds);
    if (a.directLoad) gun.projectiles += n;
    else gun.projectilesCache += n;
    user.playSound(a.loadAudio, 50, true);
    user.toChat(`<span class='notice'>You add ${n} ${a.roundTerm}${n > 1 ? "s" : ""} to the ${e(gun.name)}</span>`);
    a.rounds -= n;
    a.updateName();
    m.refreshStats();
    return true;
  }
  if (!quiet) user.toChat(found ? "<span class='notice'>You can't fit any more ammo of this type!</span>" : "<span class='notice'>None of the equipment on this exosuit can use this ammo!</span>");
  return false;
}
world.events.on("mechAmmoResupply", (m: Mecha, a: Item, user: Mob) => {
  if (a instanceof MechAmmo) ammoResupply(m, a, user);
});
// Rearm links in the stats window
world.events.on("mechStatsAction", (m: Mecha, action: string, params: Record<string, unknown>) => {
  if (action !== "rearm") return;
  const g = m.equipment.find((x) => x.id === Number(params.eq));
  if (g instanceof MechBallistic) g.rearm();
});
void initial;

registerType("/obj/item/mecha_parts/mecha_equipment/weapon", MechWeapon);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/energy", MechEnergyWeapon);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/energy/plasma", MechPlasmaCutter);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/honker", MechHonker);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic", MechBallistic);
registerType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher", MechLauncher);
registerType("/obj/item/punching_glove", PunchingGlove);
registerType("/obj/item/mecha_ammo", MechAmmo);
