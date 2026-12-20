// Portable turrets, from game/machinery/porta_turret/portable_turret.dm, portable_turret_cover.dm and
// portable_turret_construct.dm. A turret hides under its cover until it finds a target, then pops up and fires: its
// threat assessment checks records, weapon authorisation, mindshields and anyone who attacked it, and an unlocked
// panel sets which. Turrets can be built from a frame with an energy gun, moved with a wrench, salvaged when
// broken, controlled from a turret control panel, and taken over by a silicon with hacking software.
import { hostileMachineClasses } from "../mobs/hostile_machines";
import type { Overlay } from "@vmstation/shared";
import { turnDir } from "@vmstation/shared";
import { BulletAct, EmpProtect } from "../../engine/atom";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob, Stat, type ClickIntercept, type ClickParams } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Machinery, BROKEN, NOPOWER } from "./machinery";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { SimpleAnimal } from "../mobs/simple";
import { Stack } from "../items/items";
import { securityRecordOf, CriminalStatus } from "../datacore";
import { fireProjectile, type Projectile } from "../combat/weapons";
import { doSparks } from "../effects/effects";
import { registerUI, openUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, rand } from "../util";
import { sleep } from "../../engine/datum";

export const TURRET_STUN = 0;
export const TURRET_LETHAL = 1;
const POPUP_ANIM_TIME = 500;
const POPDOWN_ANIM_TIME = 500;
const INVISIBILITY_OBSERVER = 60;
const OBJ_LAYER = 3;
const MOB_LAYER = 4;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const factionOf = (m: Atom) => ((m as Atom & { faction?: string[] }).faction ?? []) as string[];

interface TurretProps {
  stun: string | null;
  stunSound: string | null;
  lethal: string | null;
  lethalSound: string | null;
  baseIconState: string;
  shotDelay?: number;
  teamColor?: string;
}
/** get_turret_properties(): what a gun fires when it's mounted in a turret */
export function turretProperties(gun: string): TurretProps {
  const out: TurretProps = { stun: null, stunSound: null, lethal: null, lethalSound: null, baseIconState: "standard" };
  const v = resolvedVars(gun);
  const casing = (c: unknown) => {
    const p = pathOf(c);
    if (!p) return [null, null] as const;
    const cv = resolvedVars(p);
    return [pathOf(cv.projectileType), typeof cv.fireSound === "string" ? cv.fireSound : null] as const;
  };
  if (gun.startsWith("/obj/item/gun/energy")) {
    const ammo = Array.isArray(v.ammoType) ? v.ammoType : [];
    [out.stun, out.stunSound] = casing(ammo[0]);
    if (ammo.length > 1) [out.lethal, out.lethalSound] = casing(ammo[1]);
    else [out.lethal, out.lethalSound] = [out.stun, out.stunSound];
  } else if (gun.startsWith("/obj/item/gun/ballistic")) {
    const mag = pathOf(v.magType);
    [out.stun, out.stunSound] = casing(mag ? resolvedVars(mag).ammoType : null);
    [out.lethal, out.lethalSound] = [out.stun, out.stunSound];
    out.baseIconState = "syndie";
  }
  if (gun.startsWith("/obj/item/gun/energy/laser/bluetag")) Object.assign(out, { stun: "/obj/item/projectile/beam/lasertag/bluetag", lethal: "/obj/item/projectile/beam/lasertag/bluetag", baseIconState: "blue", shotDelay: 3000, teamColor: "blue" });
  if (gun.startsWith("/obj/item/gun/energy/laser/redtag")) Object.assign(out, { stun: "/obj/item/projectile/beam/lasertag/redtag", lethal: "/obj/item/projectile/beam/lasertag/redtag", baseIconState: "red", shotDelay: 3000, teamColor: "red" });
  return out;
}

export class PortaTurret extends Machinery implements UIHost, ClickIntercept {
  override type = "/obj/machinery/porta_turret";
  baseIconState = "standard";
  scanRange = 7;
  /** for turrets inside other things (the ATV's): where it looks from */
  base: Atom | null = null;
  raised = false;
  raising = false;
  locked = true;
  /** if the turret ignores control panels (emagged) */
  controllock = false;
  installation: unknown = "/obj/item/gun/energy/e_gun/turret";
  storedGun: Item | null = null;
  mode = TURRET_STUN;
  stunProjectile: string | null = null;
  stunProjectileSound: string | null = null;
  lethalProjectile: string | null = null;
  lethalProjectileSound: string | null = null;
  reqpower = 500;
  alwaysUp = false;
  hasCover = true;
  cover: TurretCover | null = null;
  lastFired = 0;
  shotDelay = 1500;
  checkRecords = true;
  criminals = true;
  authWeapons = false;
  stunAll = false;
  checkAnomalies = true;
  shootUnloyal = false;
  /** it got shot at: angry at everyone without access for six seconds */
  attacked = false;
  on = true;
  faction: string[] = ["turret"];
  cp: Machinery | null = null;
  wallTurretDirection = 0;
  override shuttleRotate(rotation: number) {
    super.shuttleRotate(rotation);
    if (this.wallTurretDirection) this.wallTurretDirection = turnDir(this.wallTurretDirection, rotation);
  }
  manualControl = false;
  remoteController: Mob | null = null;
  teamColor: string | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [300, 300];

  override initialize() {
    super.initialize();
    // typetree booleans come in as 0/1, and projectile types as {$type}
    this.alwaysUp = !!this.alwaysUp;
    this.hasCover = !!this.hasCover;
    this.stunProjectile = pathOf(this.stunProjectile);
    this.lethalProjectile = pathOf(this.lethalProjectile);
    if (!Array.isArray(this.faction)) this.faction = ["turret"];
    if (!this.base) this.base = this;
    this.setup();
    if (this.hasCover && this.anchored) this.makeCover();
    else if (!this.hasCover) void this.popUp();
    this.updateIcon();
  }
  makeCover() {
    if (this.cover && !this.cover.destroyed) return;
    this.cover = world.spawn<TurretCover>("/obj/machinery/porta_turret_cover", this.getTurf());
    this.cover.parentTurret = this;
    this.invisibility = INVISIBILITY_OBSERVER;
  }
  /** setup(): what the installed gun fires */
  setup(gun: Item | null = null) {
    this.storedGun?.qdel();
    this.storedGun = null;
    const inst = pathOf(this.installation);
    if (gun) this.storedGun = gun;
    else if (inst && typeExists(inst)) this.storedGun = world.spawn<Item>(inst, this);
    if (!this.storedGun) return null;
    if (gun) gun.forceMove(this);
    const p = turretProperties(this.storedGun.type);
    this.stunProjectile = p.stun;
    this.stunProjectileSound = p.stunSound;
    this.lethalProjectile = p.lethal;
    this.lethalProjectileSound = p.lethalSound;
    this.baseIconState = p.baseIconState;
    if (p.shotDelay) this.shotDelay = p.shotDelay;
    if (p.teamColor) this.teamColor = p.teamColor;
    this.updateIcon();
    return p;
  }
  override updateIconState() {
    if (!this.anchored) return void (this.iconState = "turretCover");
    if (this.stat & BROKEN) this.iconState = `${this.baseIconState}_broken`;
    else if (!(this.stat & NOPOWER) && this.powered()) this.iconState = this.on && this.raised ? `${this.baseIconState}_${this.mode === TURRET_LETHAL ? "lethal" : "stun"}` : `${this.baseIconState}_off`;
    else this.iconState = `${this.baseIconState}_unpowered`;
  }

  /** The plate it rises out of */
  override buildOverlays(): Overlay[] {
    const base: Overlay[] = this.hasCover ? [{ icon: "icons/obj/turrets", state: "basedark", layer: -1 }] : [];
    return [...base, ...super.buildOverlays()];
  }

  // ---- the panel ----
  uiTitle() {
    return "Automatic Portable Turret Installation";
  }
  uiData(user: Mob) {
    const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    let dat = `Status: ${link(this.on ? "On" : "Off", "power")}<br>`;
    if (this.isType("/obj/machinery/porta_turret/lasertag")) return { html: dat };
    dat += `Behaviour controls are ${this.locked ? "locked" : "unlocked"}<br>`;
    if (!this.locked) {
      const yn = (b: boolean) => (b ? "Yes" : "No");
      dat += `Check for Weapon Authorization: ${link(yn(this.authWeapons), "op", { o: "authweapon" })}<BR>`;
      dat += `Check Security Records: ${link(yn(this.checkRecords), "op", { o: "checkrecords" })}<BR>`;
      dat += `Neutralize Identified Criminals: ${link(yn(this.criminals), "op", { o: "shootcrooks" })}<BR>`;
      dat += `Neutralize All Non-Security and Non-Command Personnel: ${link(yn(this.stunAll), "op", { o: "shootall" })}<BR>`;
      dat += `Neutralize All Unidentified Life Signs: ${link(yn(this.checkAnomalies), "op", { o: "checkxenos" })}<BR>`;
      dat += `Neutralize All Non-Loyalty Implanted Personnel: ${link(yn(this.shootUnloyal), "op", { o: "checkloyal" })}<BR>`;
    }
    if (user instanceof Silicon) {
      if (!this.manualControl) {
        if ((user as Silicon & { hackSoftware?: boolean }).hackSoftware) dat += `Assume direct control : ${link("Manual Control", "op", { o: "manual" })}<br>`;
      } else dat += "Warning! Remote control protocol enabled.<br>";
    }
    return { html: dat };
  }
  override attackHand(user: Mob) {
    // the aux base's turrets are run from the base console only
    if (this.isType("/obj/machinery/porta_turret/aux_base")) return true;
    // the lasertag turret won't talk to the other team
    if (this.isType("/obj/machinery/porta_turret/lasertag") && user instanceof Human && this.teamColor) {
      const enemy = this.teamColor === "blue" ? "/obj/item/clothing/suit/redtag" : "/obj/item/clothing/suit/bluetag";
      if (user.slots.wear_suit?.isType(enemy)) return true;
    }
    openUI(user, this);
    return true;
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "power" && !this.locked) {
      if (this.anchored) this.on = !this.on;
      else user.toChat("<span class='notice'>It has to be secured first!</span>");
    } else if (action === "op") {
      switch (params.o) {
        case "authweapon": this.authWeapons = !this.authWeapons; break;
        case "checkrecords": this.checkRecords = !this.checkRecords; break;
        case "shootcrooks": this.criminals = !this.criminals; break;
        case "shootall": this.stunAll = !this.stunAll; break;
        case "checkxenos": this.checkAnomalies = !this.checkAnomalies; break;
        case "checkloyal": this.shootUnloyal = !this.shootUnloyal; break;
        case "manual": if (user instanceof Silicon && !this.manualControl) this.giveControl(user); break;
        default: return false;
      }
    } else return false;
    this.updateIcon();
    return true;
  }

  override powerChange() {
    super.powerChange();
    if (!this.anchored || this.stat & BROKEN) {
      this.updateIcon();
      this.removeControl();
      return;
    }
    if (this.stat & NOPOWER) this.removeControl();
    this.updateIcon();
  }

  override async attackBy(item: Item, user: Mob) {
    if (this.stat & BROKEN) {
      if (item.isTool("crowbar")) {
        // salvage what's left
        user.toChat("<span class='notice'>You begin prying the metal coverings off...</span>");
        if (!(await item.useTool(this, user, 2000))) return true;
        const t = this.getTurf();
        if (prob(70)) {
          this.storedGun?.forceMove(t);
          this.storedGun = null;
          user.toChat("<span class='notice'>You remove the turret and salvage some components.</span>");
          if (prob(50)) world.spawn("/obj/item/stack/sheet/metal", t, { amount: rand(1, 4) });
          if (prob(50)) world.spawn("/obj/item/assembly/prox_sensor", t);
        } else user.toChat("<span class='notice'>You remove the turret but did not manage to salvage anything.</span>");
        this.qdel();
        return true;
      }
      return super.attackBy(item, user);
    }
    if (item.isTool("wrench") && !this.on) {
      if (this.raised) return true;
      this.wrench(user);
      return true;
    }
    if ((item as Item & { getId?(): unknown }).getId?.()) {
      if (this.allowed(user)) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>Controls are now ${this.locked ? "locked" : "unlocked"}.</span>`);
        updateUIs(this);
      } else user.toChat("<span class='notice'>Access denied.</span>");
      return true;
    }
    if (item.isTool("multitool") && !this.locked) {
      (item as Item & { buffer?: unknown }).buffer = this;
      user.toChat(`<span class='notice'>You add ${e(this.name)} to multitool buffer.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** moving it around: it is a portable turret, after all */
  wrench(user: Mob) {
    const t = this.getTurf();
    if (!this.anchored && t && !t.isType("/turf/open/space")) {
      this.anchored = true;
      user.toChat("<span class='notice'>You secure the exterior bolts on the turret.</span>");
      if (this.hasCover) this.makeCover();
    } else if (this.anchored) {
      this.anchored = false;
      user.toChat("<span class='notice'>You unsecure the exterior bolts on the turret.</span>");
      this.invisibility = 0;
      this.cover?.qdel();
      this.cover = null;
      this.powerChange();
    }
    this.updateIcon();
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    user?.toChat(`<span class='warning'>You short out ${e(this.name)}'s threat assessment circuits.</span>`);
    this.visibleMessage(`${e(this.name)} hums oddly...`);
    this.emagged = true;
    this.controllock = true;
    // six seconds for the traitor to get out of the area
    this.on = false;
    this.updateIcon();
    this.addTimer(() => (this.on = true), 6000);
    return true;
  }
  override get empProtection() {
    return this.isType("/obj/machinery/porta_turret/syndicate") || this.isType("/obj/machinery/porta_turret/centcom_shuttle") ? EmpProtect.Self | EmpProtect.Wires : 0;
  }
  override empAct(severity: number) {
    const protection = super.empAct(severity) ?? 0;
    if (!this.on || protection & EmpProtect.Self) return;
    // knocked out for a while, with its settings scrambled
    this.checkRecords = prob(50);
    this.criminals = prob(50);
    this.authWeapons = prob(50);
    this.stunAll = prob(20);
    this.on = false;
    this.removeControl();
    this.addTimer(() => {
      if (!this.on) this.on = true;
    }, rand(60, 600) * 100);
  }
  override takeDamage(amount: number, type: "brute" | "burn" = "brute", flag: Parameters<Machinery["takeDamage"]>[2] = "melee", sound = true) {
    const dealt = super.takeDamage(amount, type, flag, sound);
    if (dealt && this.objIntegrity > 0) {
      if (prob(30)) doSparks(5, false, this);
      if (this.on && !this.attacked && !this.emagged) {
        this.attacked = true;
        this.addTimer(() => (this.attacked = false), 6000);
      }
    }
    return dealt;
  }
  override objBreak() {
    if (this.stat & BROKEN) return;
    this.stat |= BROKEN;
    this.powerChange();
    this.invisibility = 0;
    doSparks(5, false, this);
    this.cover?.qdel();
    this.cover = null;
  }
  override deconstruct() {
    this.qdel();
  }

  // ---- targeting ----
  override process(seconds: number) {
    const r = undefined;
    if (!this.cover && this.anchored && !(this.stat & BROKEN) && this.hasCover) this.makeCover();
    if (!this.on || this.stat & (NOPOWER | BROKEN) || this.manualControl) return r;
    const base = this.base ?? this;
    const targets: Atom[] = [];
    for (const a of world.mobsInView(base, this.scanRange)) {
      if (a.invisibility > 25) continue;
      if (this.checkAnomalies && a instanceof SimpleAnimal) {
        if (a.stat || this.inFaction(a)) continue;
        targets.push(a);
        continue;
      }
      if (a instanceof Silicon) {
        if (a.isType("/mob/living/silicon/pai") || a.stat || this.inFaction(a)) continue;
        if (a.isType("/mob/living/silicon/robot") && this.faction.includes("Syndicate") && (a as Silicon & { emagged?: boolean }).emagged) continue;
        targets.push(a);
        continue;
      }
      if (a instanceof Living && a.isType("/mob/living/carbon")) {
        // stun mode only bothers with people who can still fight; lethal shoots anyone not dead
        if (this.mode !== TURRET_LETHAL && (a.stat || (a instanceof Human && a.slots.handcuffed) || a.incapacitated())) continue;
        if (this.mode === TURRET_LETHAL && a.stat === Stat.Dead) continue;
        if (a instanceof Human && !this.inFaction(a)) {
          if (this.assessPerp(a) >= 4) targets.push(a);
        } else if (this.checkAnomalies && !this.inFaction(a)) targets.push(a);
      }
    }
    // mechs with someone dangerous inside
    for (const a of world.inRange(base, this.scanRange)) {
      const occ = (a as Atom & { occupant?: Mob | null }).occupant;
      if (!a.isType("/obj/mecha") || !occ || this.inFaction(occ) || !world.inView(base, a, this.scanRange)) continue;
      if (occ instanceof Human && this.assessPerp(occ) >= 4) targets.push(a);
    }
    if (this.checkAnomalies && this.mode === TURRET_LETHAL) for (const a of world.inRange(base, this.scanRange)) if (a.isType("/obj/structure/blob") && world.inView(base, a, this.scanRange)) targets.push(a);
    if (targets.length) this.tryToShootAt(targets);
    else if (!this.alwaysUp) void this.popDown();
    return r;
  }
  tryToShootAt(targets: Atom[]) {
    const list = [...targets];
    while (list.length) {
      const t = list.splice(Math.floor(Math.random() * list.length), 1)[0];
      if (this.target(t)) return true;
    }
    return false;
  }
  inFaction(m: Atom) {
    const theirs = factionOf(m);
    return this.faction.some((f) => theirs.includes(f));
  }
  /** assess_perp(): 4 or more and it shoots */
  assessPerp(perp: Human): number {
    if (this.isType("/obj/machinery/porta_turret/syndicate") || this.isType("/obj/machinery/porta_turret/ai")) return 10;
    if (this.isType("/obj/machinery/porta_turret/centcom_shuttle") || this.isType("/obj/machinery/porta_turret/aux_base")) return 0;
    if (this.isType("/obj/machinery/porta_turret/lasertag")) return this.lasertagThreat(perp);
    if (this.emagged) return 10;
    if ((this.stunAll || this.attacked) && !this.allowed(perp)) return 10;
    let threat = 0;
    if (this.authWeapons) {
      const id = perp.slots.wear_id;
      const card = (id as Item & { getId?(): Item | null } | null)?.getId?.();
      if (!id || card?.isType("/obj/item/card/id/syndicate")) {
        if (this.allowed(perp)) return 0;
        if (perp.held.some((i) => i?.isType("/obj/item/gun") || i?.isType("/obj/item/melee/baton"))) threat += 4;
        const belt = perp.slots.belt;
        if (belt?.isType("/obj/item/gun") || belt?.isType("/obj/item/melee/baton")) threat += 2;
      }
    }
    if (this.checkRecords) {
      const r = securityRecordOf(perp.visibleName());
      if (!r || r.fields.criminal === CriminalStatus.Arrest) threat += 4;
    }
    if (this.shootUnloyal && !perp.hasTrait(Trait.Mindshield)) threat += 4;
    return threat;
  }
  /** lasertag turrets target the opposing team, and no one else */
  lasertagThreat(perp: Human) {
    const other = this.teamColor === "blue" ? "red" : this.teamColor === "red" ? "blue" : null;
    if (!other) return 0;
    let t = 0;
    if (perp.slots.wear_suit?.isType(`/obj/item/clothing/suit/${other}tag`)) t += 4;
    if (perp.held.some((i) => i?.isType(`/obj/item/gun/energy/laser/${other}tag`))) t += 4;
    if (perp.slots.belt?.isType(`/obj/item/gun/energy/laser/${other}tag`)) t += 2;
    return t;
  }
  target(t: Atom) {
    void this.popUp();
    const b = (this.base ?? this).getTurf();
    const tt = t.getTurf();
    if (b && tt) this.dir = dirBetween(b, tt) || this.dir;
    this.shootAt(t);
    // the shuttle turrets fire a burst
    if (this.isType("/obj/machinery/porta_turret/syndicate/shuttle")) for (const d of [5, 10, 15]) this.addTimer(() => this.shootAt(t), d);
    return true;
  }
  shootAt(target: Atom) {
    if (!this.raised) return null;
    if (!this.emagged) {
      if (this.lastFired + this.shotDelay > world.time) return null;
      this.lastFired = world.time;
    }
    let t = this.getTurf();
    const u = target.getTurf();
    if (!t || !u) return null;
    // wall turrets shoot from the open turf beside them
    if (t.density) {
      const blocked = (x: Turf | null) => !x || x.density || x.contents.some((c) => c.density);
      if (this.wallTurretDirection) {
        const c = t.getStep(this.wallTurretDirection);
        if (!blocked(c)) t = c!;
      } else {
        const d = dirBetween(t, u);
        for (const turn of [0, -45, 45]) {
          const c = t.getStep(rotateDir(d, turn));
          if (!blocked(c)) {
            t = c!;
            break;
          }
        }
      }
    }
    this.updateIcon();
    const stun = this.mode === TURRET_STUN;
    const proj = stun ? this.stunProjectile : this.lethalProjectile;
    if (!proj || !typeExists(proj)) return null;
    this.usePowerOnce(stun ? this.reqpower : this.reqpower * 2);
    const snd = stun ? this.stunProjectileSound : this.lethalProjectileSound;
    if (snd) this.playSound(snd, 75, true);
    return fireProjectile(proj, t, target, null);
  }
  async popUp() {
    if (!this.anchored || this.raising || this.raised || this.stat & BROKEN) return;
    this.invisibility = 0;
    this.raising = true;
    if (this.cover) world.fx({ kind: "flick", id: this.cover.id, state: "popup", duration: POPUP_ANIM_TIME }, this.cover);
    await sleep(POPUP_ANIM_TIME);
    this.raising = false;
    if (this.cover) {
      this.cover.iconState = "openTurretCover";
      this.cover.updateIcon();
    }
    this.raised = true;
    this.layer = MOB_LAYER;
    this.updateIcon();
  }
  async popDown() {
    if (this.raising || !this.raised || this.stat & BROKEN) return;
    this.layer = OBJ_LAYER;
    this.raising = true;
    if (this.cover) world.fx({ kind: "flick", id: this.cover.id, state: "popdown", duration: POPDOWN_ANIM_TIME }, this.cover);
    await sleep(POPDOWN_ANIM_TIME);
    this.raising = false;
    if (this.cover) {
      this.cover.iconState = "turretCover";
      this.cover.updateIcon();
    }
    this.raised = false;
    if (this.cover) this.invisibility = INVISIBILITY_OBSERVER;
    this.updateIcon();
  }
  /** setState(): from a control panel */
  setState(on: boolean, mode: number) {
    if (this.controllock) return;
    this.on = on;
    if (!on) void this.popDown();
    this.mode = mode;
    this.powerChange();
  }
  // ---- manual control by a hacking silicon ----
  giveControl(m: Mob) {
    if (this.manualControl) return false;
    this.remoteController = m;
    m.addAction({ id: "turret_quit", name: "Release Control", icon: "icons/mob/actions/actions_mecha", state: "mech_eject", use: () => this.removeControl(false) });
    m.addAction({ id: "turret_toggle", name: "Toggle Mode", icon: "icons/mob/actions/actions_mecha", state: "mech_cycle_equip_off", use: () => this.setState(this.on, this.mode === TURRET_STUN ? TURRET_LETHAL : TURRET_STUN) });
    m.eye = this;
    m.clickIntercept = this;
    m.client?.resetView();
    this.manualControl = true;
    this.alwaysUp = true;
    void this.popUp();
    return true;
  }
  /** InterceptClickOn(): a controlling mob's clicks aim the turret, while it can still work it */
  interceptClickOn(caller: Mob, _params: ClickParams, A: Atom): boolean {
    if (!this.manualControl) return false;
    if (caller.incapacitated()) {
      this.removeControl();
      return false;
    }
    log(LogCategory.Attack, `${caller.userkey} fired with manual turret control at ${A.name}`);
    this.target(A);
    return true;
  }

  removeControl(warning = true) {
    if (!this.manualControl) return false;
    const m = this.remoteController;
    if (m) {
      if (warning) m.toChat(`<span class='warning'>Your uplink to ${e(this.name)} has been severed!</span>`);
      m.removeAction("turret_quit");
      m.removeAction("turret_toggle");
      if (m.clickIntercept === this) m.clickIntercept = null;
      if (m.eye === this) m.eye = null;
      m.client?.resetView();
    }
    this.alwaysUp = !!resolvedVars(this.type).alwaysUp;
    this.manualControl = false;
    this.remoteController = null;
    return true;
  }
  override bulletAct(p: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(p, defZone);
    // a lasertag hit from the other team switches it off for ten seconds
    if (this.on && this.teamColor) {
      const other = this.teamColor === "blue" ? "red" : "blue";
      if (p.isType(`/obj/item/projectile/beam/lasertag/${other}tag`)) {
        this.on = false;
        this.addTimer(() => (this.on = true), 10000);
      }
    }
    return r;
  }
  override destroy() {
    this.cover?.qdel();
    this.cover = null;
    this.storedGun?.qdel();
    this.storedGun = null;
    this.removeControl();
    super.destroy();
  }
}

function dirBetween(a: Turf, b: Turf) {
  return (b.y > a.y ? 1 : b.y < a.y ? 2 : 0) | (b.x > a.x ? 4 : b.x < a.x ? 8 : 0);
}
const DIR_ORDER = [1, 5, 4, 6, 2, 10, 8, 9];
function rotateDir(d: number, deg: number) {
  const i = DIR_ORDER.indexOf(d);
  if (i < 0) return d;
  return DIR_ORDER[(i - deg / 45 + 8) % 8];
}

/** The cover the turret hides under: everything you do to it, you do to the turret */
export class TurretCover extends Machinery {
  override type = "/obj/machinery/porta_turret_cover";
  parentTurret: PortaTurret | null = null;
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    return this.parentTurret?.attackHulk(user) ?? false;
  }
  override attackHand(user: Mob) {
    return this.parentTurret?.attackHand(user) ?? false;
  }
  override attackAI(user: Mob) {
    return this.parentTurret?.attackHand(user) ?? false;
  }
  override async attackBy(item: Item, user: Mob) {
    const p = this.parentTurret;
    if (!p) return super.attackBy(item, user);
    if (item.isTool("wrench") && !p.on) {
      if (p.raised) return true;
      p.wrench(user);
      return true;
    }
    if ((item as Item & { getId?(): unknown }).getId?.()) return p.attackBy(item, user);
    if (item.isTool("multitool") && !p.locked) return p.attackBy(item, user);
    // anything else hits the turret
    p.takeDamage(item.force, item.damtype === "fire" ? "burn" : "brute", "melee", true);
    user.changeNextMove(800);
    return true;
  }
  override emagAct(user: Mob | null) {
    const p = this.parentTurret;
    if (!p || p.emagged) return false;
    user?.toChat(`<span class='notice'>You short out ${e(p.name)}'s threat assessment circuits.</span>`);
    p.visibleMessage(`${e(p.name)} hums oddly...`);
    p.emagged = true;
    p.on = false;
    p.addTimer(() => (p.on = true), 4000);
    return true;
  }
  override destroy() {
    if (this.parentTurret) {
      this.parentTurret.cover = null;
      this.parentTurret.invisibility = 0;
      this.parentTurret = null;
    }
    super.destroy();
  }
}

/** The turret frame: metal, bolts, an energy gun, a proximity sensor, more metal, weld it shut */
const UNSECURED = 0, BOLTED = 1, START_INTERNAL_ARMOUR = 2, INTERNAL_ARMOUR_ON = 3, GUN_EQUIPPED = 4, SENSORS_ON = 5, CLOSED = 6, START_EXTERNAL_ARMOUR = 7;
export class TurretFrame extends Machinery {
  override type = "/obj/machinery/porta_turret_construct";
  override anchored = false;
  override density = true;
  buildStep = UNSECURED;
  finishName = "turret";
  installedGun: Item | null = null;
  override async attackBy(item: Item, user: Mob) {
    const say = (m: string) => user.toChat(`<span class='notice'>${m}</span>`);
    const sheets = (n: number) => item instanceof Stack && item.isType("/obj/item/stack/sheet/metal") && item.use(n);
    switch (this.buildStep) {
      case UNSECURED:
        if (item.isTool("wrench") && !this.anchored) {
          item.playSound("sound/items/ratchet.ogg", 100, true);
          say("You secure the external bolts.");
          this.anchored = true;
          this.buildStep = BOLTED;
          return true;
        }
        if (item.isTool("crowbar") && !this.anchored) {
          item.playSound("sound/items/crowbar.ogg", 75, true);
          say("You dismantle the turret construction.");
          world.spawn("/obj/item/stack/sheet/metal", this.getTurf(), { amount: 5 });
          this.qdel();
          return true;
        }
        break;
      case BOLTED:
        if (item.isType("/obj/item/stack/sheet/metal")) {
          if (sheets(2)) {
            say("You add some metal armor to the interior frame.");
            this.buildStep = START_INTERNAL_ARMOUR;
            this.iconState = "turret_frame2";
            this.updateIcon();
          } else user.toChat("<span class='warning'>You need two sheets of metal to continue construction!</span>");
          return true;
        }
        if (item.isTool("wrench")) {
          item.playSound("sound/items/ratchet.ogg", 75, true);
          say("You unfasten the external bolts.");
          this.anchored = false;
          this.buildStep = UNSECURED;
          return true;
        }
        break;
      case START_INTERNAL_ARMOUR:
        if (item.isTool("wrench")) {
          item.playSound("sound/items/ratchet.ogg", 100, true);
          say("You bolt the metal armor into place.");
          this.buildStep = INTERNAL_ARMOUR_ON;
          return true;
        }
        if (item.isTool("welder")) {
          say("You start to remove the turret's interior metal armor...");
          if (item.toolStartCheck(user, 5) && (await item.useTool(this, user, 2000, 50, 5))) {
            this.buildStep = BOLTED;
            say("You remove the turret's interior metal armor.");
            world.spawn("/obj/item/stack/sheet/metal", this.getTurf(), { amount: 2 });
          }
          return true;
        }
        break;
      case INTERNAL_ARMOUR_ON:
        if (item.isType("/obj/item/gun/energy")) {
          if (!user.transferItemTo(item, this)) return true;
          this.installedGun = item;
          say(`You add ${e(item.name)} to the turret.`);
          this.buildStep = GUN_EQUIPPED;
          return true;
        }
        if (item.isTool("wrench")) {
          item.playSound("sound/items/ratchet.ogg", 100, true);
          say("You remove the turret's metal armor bolts.");
          this.buildStep = START_INTERNAL_ARMOUR;
          return true;
        }
        break;
      case GUN_EQUIPPED:
        if (item.isType("/obj/item/assembly/prox_sensor")) {
          if (!user.unequip(item, true)) return true;
          this.buildStep = SENSORS_ON;
          say("You add the proximity sensor to the turret.");
          item.qdel();
          return true;
        }
        break;
      case SENSORS_ON:
        if (item.isTool("screwdriver")) {
          item.playSound("sound/items/screwdriver.ogg", 100, true);
          this.buildStep = CLOSED;
          say("You close the internal access hatch.");
          return true;
        }
        break;
      case CLOSED:
        if (item.isType("/obj/item/stack/sheet/metal")) {
          if (sheets(2)) {
            say("You add some metal armor to the exterior frame.");
            this.buildStep = START_EXTERNAL_ARMOUR;
          } else user.toChat("<span class='warning'>You need two sheets of metal to continue construction!</span>");
          return true;
        }
        if (item.isTool("screwdriver")) {
          item.playSound("sound/items/screwdriver.ogg", 100, true);
          this.buildStep = SENSORS_ON;
          say("You open the internal access hatch.");
          return true;
        }
        break;
      case START_EXTERNAL_ARMOUR:
        if (item.isTool("welder")) {
          if (!item.toolStartCheck(user, 5)) return true;
          say("You begin to weld the turret's armor down...");
          if (!(await item.useTool(this, user, 3000, 50, 5))) return true;
          say("You weld the turret's armor down.");
          this.finish();
          return true;
        }
        if (item.isTool("crowbar")) {
          item.playSound("sound/items/crowbar.ogg", 75, true);
          say("You pry off the turret's exterior armor.");
          world.spawn("/obj/item/stack/sheet/metal", this.getTurf(), { amount: 2 });
          this.buildStep = CLOSED;
          return true;
        }
        break;
    }
    // you can rename turrets like bots
    if (item.isType("/obj/item/pen")) {
      user.client?.openWindow({ id: `textinput:turretname${this.id}`, kind: "textinput", title: this.name, width: 300, height: 160, data: { ui: "turretframe", action: "name", arg: "text", extra: { frame: this.id }, prompt: "Enter new turret name", text: this.finishName, maxLength: 40 } });
      return true;
    }
    return super.attackBy(item, user);
  }
  finish() {
    const gun = this.installedGun;
    if (!gun) return;
    const lasertag = gun.isType("/obj/item/gun/energy/laser/bluetag") || gun.isType("/obj/item/gun/energy/laser/redtag");
    const t = world.spawn<PortaTurret>(lasertag ? "/obj/machinery/porta_turret/lasertag" : "/obj/machinery/porta_turret", this.getTurf());
    t.name = this.finishName;
    t.installation = gun.type;
    this.installedGun = null;
    t.setup(gun);
    this.qdel();
  }
  override attackHand(user: Mob) {
    if (this.buildStep === GUN_EQUIPPED && this.installedGun) {
      this.buildStep = INTERNAL_ARMOUR_ON;
      this.installedGun.forceMove(this.getTurf());
      user.toChat(`<span class='notice'>You remove ${e(this.installedGun.name)} from the turret frame.</span>`);
      this.installedGun = null;
      return true;
    }
    if (this.buildStep === SENSORS_ON) {
      user.toChat("<span class='notice'>You remove the prox sensor from the turret frame.</span>");
      world.spawn("/obj/item/assembly/prox_sensor", this.getTurf());
      this.buildStep = GUN_EQUIPPED;
      return true;
    }
    return false;
  }
  override destroy() {
    this.installedGun?.qdel();
    this.installedGun = null;
    super.destroy();
  }
}
registerUI("turretframe", (p, _action, params) => {
  const f = world.get(Number(params.frame));
  const t = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 40);
  if (f instanceof TurretFrame && p.mob?.adjacent(f) && t) f.finishName = t;
});

registerType("/obj/machinery/porta_turret", PortaTurret);
hostileMachineClasses.push(PortaTurret);
registerType("/obj/machinery/porta_turret_cover", TurretCover);
registerType("/obj/machinery/porta_turret_construct", TurretFrame);
