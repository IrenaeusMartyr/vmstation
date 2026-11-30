// the everyday station machines that were just props: door/flasher buttons, brig cell timers, mounted
// flashers, turrets, rechargers + cell chargers, the chem heater, the all-in-one grinder, the teleporter,
// smartfridges, morgue trays, the crematorium, sinks, showers and space heaters. small ports of their og .dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Movable } from "../../engine/movable";
import { doSparks } from "../effects/effects";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { Door, PodDoor, Airlock } from "./doors";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { Cell, EnergyGun, flashMob, fireProjectile } from "../combat/weapons";
import { GlassContainer, ReagentContainer } from "../reagents/containers";
import { airOf, SSair } from "../atmos/air";
import { registerUI, openUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

const sameId = (a: Machinery, b: Machinery) => a.mapId !== null && String(a.mapId) === String(b.mapId) && a.z === b.z;
const machinesWithId = <T extends Machinery>(from: Machinery, cls: abstract new (...a: never[]) => T): T[] =>
  [...world.atoms.values()].filter((a): a is T => a instanceof cls && sameId(from, a as unknown as Machinery));

// ---- buttons: blast doors (shutters), airlocks, flashers ----
export class Button extends Machinery {
  override type = "/obj/machinery/button";
  cooldownUntil = 0;
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (!this.allowed(user)) return user.toChat("<span class='warning'>Access denied.</span>"), true;
    this.iconState = this.iconState.replace(/(-p)?$/, "-p");
    setTimeout(() => (this.iconState = this.iconState.replace(/-p$/, "")), 1000);
    this.playSound("sound/machines/button.ogg", 30, true);
    if (this.isType("/obj/machinery/button/flasher")) {
      for (const f of machinesWithId(this, Flasher)) f.flash();
      return true;
    }
    if (Date.now() < this.cooldownUntil) return true;
    if (this.isType("/obj/machinery/button/massdriver")) {
      // og control/massdriver: open the blast doors, fire, wait, close
      this.cooldownUntil = Date.now() + 8000;
      for (const p of machinesWithId(this, PodDoor)) p.open(true);
      this.addTimer(() => {
        for (const d of machinesWithId(this, MassDriver)) d.drive();
        this.addTimer(() => {
          for (const p of machinesWithId(this, PodDoor)) p.close(true);
        }, 60);
      }, 10);
      log(LogCategory.Game, `${user.ckey} fired the mass driver (${this.mapId})`);
      return true;
    }
    if (this.isType("/obj/machinery/button/ignition")) {
      this.cooldownUntil = Date.now() + 3000;
      for (const sp of machinesWithId(this, Sparker)) sp.ignite();
      for (const ig of machinesWithId(this, Igniter)) ig.toggle();
      log(LogCategory.Game, `${user.ckey} pressed the ignition button (${this.mapId}) at ${this.x},${this.y},${this.z}`);
      return true;
    }
    if (this.isType("/obj/machinery/button/crematorium")) {
      this.cooldownUntil = Date.now() + 5000;
      for (const a of world.atoms.values()) if (a instanceof BodyContainer && a.mapId !== null && String(a.mapId) === String(this.mapId) && a.z === this.z) a.cremate(user);
      return true;
    }
    // shutters / blast doors with our id flip together. airlocks with our id open or close
    const pods = machinesWithId(this, PodDoor);
    const closing = pods.some((p) => !p.density);
    for (const p of pods) closing ? p.close(true) : p.open(true);
    for (const d of machinesWithId(this, Airlock)) d.density ? d.open(true) : d.close(true);
    log(LogCategory.Game, `${user.ckey} pressed ${this.name} (${this.mapId})`);
    return true;
  }
}

// ---- mass drivers: the piston that yeets stuff into space (og mass_driver.dm) ----
export class MassDriver extends Machinery {
  override type = "/obj/machinery/mass_driver";
  power = 1;
  driveRange = 50;
  drive() {
    if (this.stat & (NOPOWER | BROKEN)) return;
    this.usePowerOnce(500);
    const t = this.getTurf();
    if (!t) return;
    // og get_edge_target_turf: straight out to the edge of the map
    let target: Turf = t;
    for (let i = 0; i < 255; i++) target = target.getStep(this.dir) ?? target;
    let n = 0;
    for (const c of [...t.contents]) {
      if (!(c instanceof Movable) || c === this || c.anchored) continue;
      if (c.isType("/mob/dead")) continue;
      if (++n >= 20) {
        this.audibleMessage(`<span class='notice'>${escapeHtml(this.name)} lets out a screech, it doesn't seem to be able to handle the load.</span>`);
        break;
      }
      this.usePowerOnce(500);
      c.throwAt(target, this.driveRange * this.power, this.power, null);
    }
    world.fx({ kind: "flick", id: this.id, state: "mass_driver1", duration: 500 }, this);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (!(this.stat & (NOPOWER | BROKEN))) this.drive();
  }
}

// ---- igniters (floor, toggled) and sparkers (wall, one shot). the toxins/incinerator burn chambers (og igniter.dm) ----
export class Igniter extends Machinery {
  override type = "/obj/machinery/igniter";
  on = false;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `igniter${this.on && !(this.stat & NOPOWER) ? 1 : 0}`;
  }
  toggle() {
    this.usePowerOnce(50);
    this.on = !this.on;
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (!this.allowed(user)) return user.toChat("<span class='warning'>Access denied.</span>"), true;
    this.toggle();
    return true;
  }
  override process(seconds: number) {
    super.process(seconds);
    if (this.on && !(this.stat & NOPOWER)) {
      const t = this.getTurf();
      if (t) world.events.emit("heatSource", t, 1000);
    }
    return undefined;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
}
export class Sparker extends Machinery {
  override type = "/obj/machinery/sparker";
  lastSpark = 0;
  ignite() {
    if (this.stat & NOPOWER || Date.now() - this.lastSpark < 5000) return;
    this.lastSpark = Date.now();
    world.fx({ kind: "flick", id: this.id, state: "migniter-spark", duration: 500 }, this);
    doSparks(2, this);
    this.usePowerOnce(1000);
    const t = this.getTurf();
    if (t) world.events.emit("heatSource", t, 1000);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.ignite();
  }
}

// ---- mounted flashers ----
export class Flasher extends Machinery {
  override type = "/obj/machinery/flasher";
  lastFlash = 0;
  flash() {
    if (this.stat & (NOPOWER | BROKEN) || Date.now() - this.lastFlash < 15_000) return;
    this.lastFlash = Date.now();
    this.playSound("sound/weapons/flash.ogg", 100, true);
    const range = Number(initial(this.type, "range") ?? 2);
    for (const m of world.mobsInView(this, range)) if (m instanceof Living && !(m instanceof Silicon)) flashMob(m, null, false);
  }
}

// ---- brig cell timers ----
export class DoorTimer extends Machinery {
  override type = "/obj/machinery/door_timer";
  releaseAt = 0;
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (!this.allowed(user)) return user.toChat("<span class='warning'>Access denied.</span>"), true;
    const left = Math.max(0, Math.ceil((this.releaseAt - Date.now()) / 1000));
    user.client?.openWindow({ id: `picker:brigtimer${this.id}`, kind: "picker", title: `Cell timer ${left ? `(${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left)` : "(idle)"}`, width: 280, height: 260, data: { ui: "brigtimer", action: "set", arg: "minutes", extra: { timer: this.id }, options: [
      ...[1, 2, 3, 5, 10, 15].map((n) => ({ id: String(n), name: `Lock for ${n} minute${n > 1 ? "s" : ""}` })),
      { id: "0", name: "Release now" },
    ] } });
    return true;
  }
  doors() {
    return machinesWithId(this, Door);
  }
  start(minutes: number, user: Mob) {
    for (const d of this.doors()) d.close(true);
    this.releaseAt = Date.now() + minutes * 60_000;
    this.maptext = `${minutes}:00`;
    log(LogCategory.Game, `${user.ckey} set brig timer ${this.mapId} to ${minutes} minutes`);
  }
  release() {
    this.releaseAt = 0;
    this.maptext = null;
    for (const d of this.doors()) d.open(true);
    this.say("Timer has expired. Releasing prisoner.");
  }
  override process(seconds: number) {
    super.process(seconds);
    if (this.releaseAt) {
      const left = Math.max(0, Math.ceil((this.releaseAt - Date.now()) / 1000));
      this.maptext = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
      if (left <= 0) this.release();
    }
    return undefined;
  }
}
registerUI("brigtimer", (p, action, params) => {
  const t = world.get(Number(params.timer));
  if (!(t instanceof DoorTimer) || !p.mob?.adjacent(t) || !t.allowed(p.mob)) return;
  const n = Number(params.minutes);
  if (n <= 0) t.release();
  else t.start(Math.min(15, n), p.mob);
});

// ---- turrets ----
export class Turret extends Machinery {
  override type = "/obj/machinery/porta_turret";
  on = true;
  lethal = false;
  nextShot = 0;
  /** who it leaves alone: silicons, anyone with access, other turrets' friends */
  ignores(m: Living) {
    if (m instanceof Silicon || m.stat === Stat.Dead) return true;
    if (m instanceof Human) return !this.emagged && (this.allowed(m) || !this.reqAccess?.length);
    return false; // xenos, carp, blobbernauts all get shot
  }
  override process(seconds: number) {
    super.process(seconds);
    if (!this.on || this.stat & (NOPOWER | BROKEN) || Date.now() < this.nextShot) return undefined;
    const t = this.getTurf();
    const target = world.mobsInView(this, 7).find((m): m is Living => m instanceof Living && !this.ignores(m));
    if (!t || !target) {
      this.iconState = "turretCover";
      return undefined;
    }
    this.iconState = this.lethal || this.emagged ? "lethal" : "stun";
    this.nextShot = Date.now() + 1500;
    const proj = this.lethal || this.emagged ? "/obj/item/projectile/beam/laser" : "/obj/item/projectile/energy/electrode";
    fireProjectile(typeExists(proj) ? proj : "/obj/item/projectile/beam/laser", t, target, null);
    this.playSound(this.lethal || this.emagged ? "sound/weapons/laser.ogg" : "sound/weapons/taser.ogg", 40, true);
    return undefined;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='warning'>You short out the turret's threat assessment circuits.</span>");
    return true;
  }
}

/** the turret control panel: on/off and stun/kill for every turret in its area (og /obj/machinery/turretid) */
export class TurretControl extends Machinery implements UIHost {
  override type = "/obj/machinery/turretid";
  enabled = true;
  lethal = false;
  locked = true;
  /** area path (or name) whose turrets we run. null = our own area */
  controlArea: string | null = null;
  ailock = false;
  turrets = new Set<Turret>();
  uiKind = "turretid";
  uiSize: [number, number] = [340, 170];
  lateInitialize() {
    let area = this.getTurf()?.area ?? null;
    if (this.controlArea) {
      const want = this.controlArea;
      area = world.areas.get(want) ?? [...world.areas.values()].find((a) => a.name === want) ?? area;
    }
    for (const a of world.atoms.values()) if (a instanceof Turret && a.getTurf()?.area === area) this.turrets.add(a);
    this.updateTurrets();
  }
  override updateIconState() {
    if (this.stat & NOPOWER) this.iconState = "control_off";
    else if (this.enabled) this.iconState = this.lethal ? "control_kill" : "control_stun";
    else this.iconState = "control_standby";
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  updateTurrets() {
    for (const t of this.turrets) {
      if (t.destroyed) {
        this.turrets.delete(t);
        continue;
      }
      t.on = this.enabled;
      t.lethal = this.lethal;
    }
    this.updateIcon();
  }
  override attackBy(item: Item, user: Mob) {
    if (this.stat & BROKEN) return true;
    if (item.isTool("multitool")) {
      const buf = (item as Item & { buffer?: unknown }).buffer;
      if (buf instanceof Turret) {
        this.turrets.add(buf);
        user.toChat(`You link ${escapeHtml(buf.name)} with ${escapeHtml(this.name)}`);
        return true;
      }
    }
    if (user.isType("/mob/living/silicon")) return this.attackHand(user);
    if (this.allowed(user)) {
      if (this.emagged) return user.toChat("<span class='notice'>The turret control is unresponsive.</span>"), true;
      this.locked = !this.locked;
      user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the panel.</span>`);
      updateUIs(this);
    } else user.toChat("<span class='warning'>Access denied.</span>");
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    this.locked = false;
    user?.toChat("<span class='danger'>You short out the turret controls' access analysis module.</span>");
    return true;
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  override attackAI(user: Mob) {
    if (this.ailock && !user.hasUnlimitedAccess()) return user.toChat("<span class='notice'>There seems to be a firewall preventing you from accessing this device.</span>"), true;
    return this.attackHand(user);
  }
  silicon(user: Mob) {
    return user.isType("/mob/living/silicon") || (user.isType("/mob/dead") && user.hasUnlimitedAccess());
  }
  uiCanUse(user: Mob) {
    return this.silicon(user) || (user.adjacent(this) && !user.incapacitated());
  }
  uiData(user: Mob) {
    return { locked: this.locked && !this.silicon(user), silicon: this.silicon(user), enabled: this.enabled, lethal: this.lethal, area: this.getTurf()?.area?.name ?? "" };
  }
  uiAct(user: Mob, action: string) {
    if (this.locked && !this.silicon(user)) return void user.toChat("Control panel is locked!");
    if (action === "toggleOn") this.enabled = !this.enabled;
    else if (action === "toggleLethal") this.lethal = !this.lethal;
    else return false;
    log(LogCategory.Attack, `${user.ckey} set turret control at ${this.x},${this.y},${this.z} to ${this.enabled ? "on" : "off"}/${this.lethal ? "lethal" : "stun"}`);
    this.updateTurrets();
    return true;
  }
}

// ---- rechargers (guns, batons) and cell chargers ----
export class Recharger extends Machinery {
  override type = "/obj/machinery/recharger";
  charging: Item | null = null;
  cellOf(i: Item | null): Cell | null {
    if (!i) return null;
    if (i instanceof Cell) return i;
    return (i as Item & { cell?: Cell | null }).cell ?? null;
  }
  accepts(i: Item) {
    return this.isType("/obj/machinery/cell_charger") ? i instanceof Cell : i instanceof EnergyGun || i.isType("/obj/item/melee/baton") || i.isType("/obj/item/gun/energy");
  }
  override attackBy(item: Item, user: Mob) {
    if (!this.charging && this.accepts(item) && this.cellOf(item)) {
      if (!user.transferItemTo(item, this)) return true;
      this.charging = item;
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (!this.charging) return false;
    this.charging.forceMove(this.getTurf());
    user.putInHand(this.charging, user.activeHand);
    this.charging = null;
    this.updateIcon();
    return true;
  }
  override updateIconState() {
    const base = this.isType("/obj/machinery/cell_charger") ? "ccharger" : "recharger";
    const cell = this.cellOf(this.charging);
    this.iconState = base === "ccharger" ? "ccharger" : !this.charging ? "recharger0" : cell && cell.charge >= cell.maxcharge ? "recharger2" : "recharger1";
  }
  override process(seconds: number) {
    super.process(seconds);
    const cell = this.cellOf(this.charging);
    if (!cell || this.stat & (NOPOWER | BROKEN)) return undefined;
    if (cell.charge < cell.maxcharge) {
      cell.charge = Math.min(cell.maxcharge, cell.charge + cell.maxcharge * 0.05 * seconds);
      this.usePowerOnce(250 * seconds);
      (this.charging as Item & { updateIcon?(): void }).updateIcon?.();
    }
    this.updateIcon();
    return undefined;
  }
}

// ---- chem heater ----
export class ChemHeater extends Machinery {
  override type = "/obj/machinery/chem_heater";
  beaker: GlassContainer | null = null;
  targetTemperature = 300;
  on = false;
  override attackBy(item: Item, user: Mob) {
    if (item instanceof GlassContainer && !this.beaker) {
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    const opts = [
      { id: "power", name: this.on ? "Turn off" : "Turn on" },
      ...[273, 300, 374, 400, 474, 600, 800].map((k) => ({ id: `t${k}`, name: `Target: ${k} K${k === this.targetTemperature ? " (set)" : ""}` })),
      ...(this.beaker ? [{ id: "eject", name: `Eject beaker (${Math.round(this.beaker.reagents.temperature)} K)` }] : []),
    ];
    user.client?.openWindow({ id: `picker:chemheater${this.id}`, kind: "picker", title: "Chemical heater", width: 280, height: 320, data: { ui: "chemheater", action: "opt", arg: "opt", extra: { m: this.id }, options: opts } });
    return true;
  }
  override process(seconds: number) {
    super.process(seconds);
    const r = this.beaker?.reagents;
    if (!this.on || !r || r.total <= 0 || this.stat & (NOPOWER | BROKEN)) return undefined;
    const diff = this.targetTemperature - r.temperature;
    if (Math.abs(diff) > 0.5) r.heat(Math.sign(diff) * Math.min(Math.abs(diff), 10 * seconds + Math.abs(diff) * 0.2));
    return undefined;
  }
}
registerUI("chemheater", (p, action, params) => {
  const m = world.get(Number(params.m));
  const u = p.mob;
  if (!(m instanceof ChemHeater) || !u?.adjacent(m)) return;
  const o = String(params.opt);
  if (o === "power") m.on = !m.on;
  else if (o === "eject" && m.beaker) {
    m.beaker.forceMove(m.getTurf());
    u.putInHand(m.beaker, u.activeHand);
    m.beaker = null;
  } else if (o.startsWith("t")) m.targetTemperature = Number(o.slice(1));
});

// ---- all-in-one grinder ----
export class Grinder extends Machinery {
  override type = "/obj/machinery/reagentgrinder";
  beaker: GlassContainer | null = null;
  override attackBy(item: Item, user: Mob) {
    if (item instanceof GlassContainer && !this.beaker) {
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      return true;
    }
    if (this.contents.length < 12 && (this.grindsTo(item) || (item instanceof ReagentContainer && item.reagents.total > 0 && !(item instanceof GlassContainer)))) {
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} in ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  grindsTo(i: Item): Record<string, number> | null {
    const g = (initial(i.type, "grindResults") ?? initial(i.type, "juiceResults")) as Record<string, number> | undefined;
    return g && typeof g === "object" && Object.keys(g).length ? g : null;
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const stuff = this.contents.filter((c): c is Item => c instanceof Item && c !== this.beaker);
    if (!this.beaker) return user.toChat("<span class='warning'>Put a beaker in first.</span>"), true;
    if (!stuff.length) {
      this.beaker.forceMove(this.getTurf());
      user.putInHand(this.beaker, user.activeHand);
      this.beaker = null;
      return true;
    }
    this.playSound("sound/machines/blender.ogg", 50, true);
    for (const it of stuff) {
      const amount = Math.max(1, Number((it as Item & { amount?: number }).amount ?? 1));
      const g = this.grindsTo(it);
      if (g) for (const [r, n] of Object.entries(g)) this.beaker.reagents.add(r, Number(n) * amount);
      if (it instanceof ReagentContainer) it.reagents.transferTo(this.beaker.reagents, it.reagents.total);
      it.qdel();
    }
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} grinds the contents of ${escapeHtml(this.name)}.</span>`);
    return true;
  }
}

// ---- the teleporter: pick a beacon at the console, step into the hub ----
export class TeleporterConsole extends Machinery {
  override type = "/obj/machinery/computer/teleporter";
  target: Atom | null = null;
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const beacons = [...world.atoms.values()].filter((a) => (a.isType("/obj/item/beacon") || a.isType("/obj/machinery/bluespace_beacon")) && a.getTurf() && a.z !== 1);
    const options = beacons.map((b) => ({ id: String(b.id), name: `${b.name} (${b.getTurf()!.area.name})` }));
    if (!options.length) return user.toChat("<span class='warning'>No tracking beacons found.</span>"), true;
    user.client?.openWindow({ id: `picker:teleconsole${this.id}`, kind: "picker", title: "Teleporter: lock onto", width: 340, height: 300, data: { ui: "teleconsole", action: "lock", arg: "beacon", extra: { m: this.id }, options } });
    return true;
  }
}
registerUI("teleconsole", (p, action, params) => {
  const c = world.get(Number(params.m));
  const b = world.get(Number(params.beacon));
  if (!(c instanceof TeleporterConsole) || !b || !p.mob?.adjacent(c)) return;
  c.target = b;
  p.toChat(`<span class='notice'>Locked onto ${escapeHtml(b.name)}.</span>`);
  for (const hub of world.turfsInRange(c, 5)) for (const h of hub.contents) if (h instanceof TeleporterHub) h.updateIcon();
});

export class TeleporterHub extends Machinery {
  override type = "/obj/machinery/teleport/hub";
  console(): TeleporterConsole | null {
    for (const t of world.turfsInRange(this, 5)) for (const c of t.contents) if (c instanceof TeleporterConsole) return c;
    return null;
  }
  override updateIconState() {
    this.iconState = this.console()?.target ? "tele1" : "tele0";
  }
  override bumpedBy(thing: Atom) {
    const target = this.console()?.target;
    const t = target?.getTurf();
    if (!t || target!.destroyed || this.stat & (NOPOWER | BROKEN)) return;
    // a little bit of bluespace slop, like the og
    const land = pick([...world.turfsInRange(t, 1)].filter((n) => !n.density)) ?? t;
    (thing as Atom & { forceMove(a: Atom): void }).forceMove(land);
    land.playSound("sound/weapons/emitter2.ogg", 30, true);
  }
}

// ---- smartfridges: shove stuff in, pick stuff out ----
export class SmartFridge extends Machinery {
  override type = "/obj/machinery/smartfridge";
  override attackBy(item: Item, user: Mob) {
    if (item.wClass <= 3 && !item.isTool("wrench") && !item.isTool("screwdriver") && !item.isTool("crowbar")) {
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} in ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    const items = this.contents.filter((c): c is Item => c instanceof Item);
    if (!items.length) return user.toChat(`<span class='notice'>${escapeHtml(this.name)} is empty.</span>`), true;
    user.client?.openWindow({ id: `picker:fridge${this.id}`, kind: "picker", title: this.name, width: 300, height: 400, data: { ui: "smartfridge", action: "take", arg: "item", extra: { m: this.id }, options: items.map((i) => ({ id: String(i.id), name: i.name })) } });
    return true;
  }
}
registerUI("smartfridge", (p, action, params) => {
  const f = world.get(Number(params.m));
  const it = world.get(Number(params.item));
  if (!(f instanceof SmartFridge) || !(it instanceof Item) || it.loc !== f || !p.mob?.adjacent(f)) return;
  it.forceMove(f.getTurf());
  p.mob.putInHand(it, p.mob.activeHand);
});

// ---- morgue trays + the crematorium ----
export class BodyContainer extends Structure {
  override type = "/obj/structure/bodycontainer";
  isOpen = false;
  /** crematorium id, matches its wall button */
  mapId: string | number | null = null;
  tray(): Turf | null {
    return this.getTurf()?.getStep(this.dir || 2) ?? null;
  }
  override attackHand(user: Mob) {
    const t = this.tray();
    if (!t) return false;
    if (this.isOpen) {
      // close: everything on the tray slides in
      for (const c of [...t.contents]) if ((c instanceof Living || c instanceof Item) && !(c as { anchored?: boolean }).anchored) c.forceMove(this);
    } else for (const c of [...this.contents]) c.forceMove(t);
    this.isOpen = !this.isOpen;
    const base = this.isType("/obj/structure/bodycontainer/crematorium") ? "crema" : "morgue";
    this.iconState = this.isOpen ? `${base}0` : this.contents.length ? `${base}2` : `${base}1`;
    this.playSound("sound/items/deconstruct.ogg", 30, true);
    return true;
  }
  /** the crematorium's button (alt click it, or the wall button in the og) */
  cremate(user: Mob) {
    if (!this.isType("/obj/structure/bodycontainer/crematorium") || this.isOpen || !this.contents.length) return;
    this.visibleMessage("<span class='danger'>You hear a roar as the crematorium activates.</span>");
    this.playSound("sound/effects/fire.ogg", 50, true);
    for (const c of [...this.contents]) {
      if (c instanceof Living) log(LogCategory.Attack, `${user.ckey} cremated ${c.ckey ?? "npc"}/${c.name}`);
      c.qdel();
    }
    if (typeExists("/obj/effect/decal/cleanable/ash")) world.spawn("/obj/effect/decal/cleanable/ash", this);
  }
  altClick(user: Mob) {
    if (!this.isType("/obj/structure/bodycontainer/crematorium") || !user.adjacent(this)) return false;
    this.cremate(user);
    return true;
  }
}

// ---- sinks and showers ----
export class Sink extends Structure {
  override type = "/obj/structure/sink";
  override attackBy(item: Item, user: Mob) {
    if (item instanceof ReagentContainer && item.reagents.free > 0) {
      item.reagents.add("/datum/reagent/water", Math.min(10, item.reagents.free));
      user.toChat(`<span class='notice'>You fill ${escapeHtml(item.name)} from ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} washes their hands using ${escapeHtml(this.name)}.</span>`);
    return true;
  }
}

export class Shower extends Machinery {
  override type = "/obj/machinery/shower";
  on = false;
  override attackHand(user: Mob) {
    this.on = !this.on;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} turns ${this.on ? "on" : "off"} ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  override process(seconds: number) {
    super.process(seconds);
    if (!this.on) return undefined;
    for (const c of this.getTurf()?.contents ?? []) if (c instanceof Living) {
      c.extinguish();
      c.bodytemperature += (310 - c.bodytemperature) * 0.2;
    }
    return undefined;
  }
}

// ---- space heaters ----
export class SpaceHeater extends Machinery {
  override type = "/obj/machinery/space_heater";
  on = false;
  targetTemperature = 293;
  override attackHand(user: Mob) {
    this.on = !this.on;
    this.iconState = this.on ? "sheater-heat" : "sheater-off";
    user.toChat(`<span class='notice'>You switch ${this.on ? "on" : "off"} ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  override process(seconds: number) {
    super.process(seconds);
    const t = this.getTurf();
    const air = airOf(t);
    if (!this.on || !air || this.stat & BROKEN) return undefined;
    const diff = this.targetTemperature - air.temperature;
    if (Math.abs(diff) > 1) {
      air.temperature += Math.sign(diff) * Math.min(Math.abs(diff), 5 * seconds);
      SSair.active.add(t as never);
    }
    return undefined;
  }
}

registerType("/obj/machinery/button", Button);
registerType("/obj/machinery/flasher", Flasher);
registerType("/obj/machinery/door_timer", DoorTimer);
registerType("/obj/machinery/porta_turret", Turret);
registerType("/obj/machinery/mass_driver", MassDriver);
registerType("/obj/machinery/igniter", Igniter);
registerType("/obj/machinery/sparker", Sparker);
registerType("/obj/machinery/turretid", TurretControl);
registerType("/obj/machinery/recharger", Recharger);
registerType("/obj/machinery/cell_charger", Recharger);
registerType("/obj/machinery/chem_heater", ChemHeater);
registerType("/obj/machinery/reagentgrinder", Grinder);
registerType("/obj/machinery/computer/teleporter", TeleporterConsole);
registerType("/obj/machinery/teleport/hub", TeleporterHub);
registerType("/obj/machinery/smartfridge", SmartFridge);
registerType("/obj/structure/bodycontainer", BodyContainer);
registerType("/obj/structure/sink", Sink);
registerType("/obj/machinery/shower", Shower);
registerType("/obj/machinery/space_heater", SpaceHeater);
