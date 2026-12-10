// The everyday station machines that were just props: door/flasher buttons, brig cell timers, mounted
// flashers, turrets, rechargers + cell chargers, the chem heater, the all-in-one grinder, the teleporter,
// smartfridges, morgue trays, the crematorium, sinks, showers and space heaters. Small ports of their original .dm
import { Fullscreen } from "../../engine/fullscreen";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { distance, Movable, PASSTABLE } from "../../engine/movable";
import { doSparks } from "../effects/effects";
import { Stat, SEE_MOBS, SEE_OBJS, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { Door, PodDoor, Windoor, MACHINE_ELECTRIFIED_PERMANENT, MACHINE_NOT_ELECTRIFIED } from "./doors";
import { WIRE_BOLTS } from "../wires";
import { Airlock } from "./airlock";
import { Structure, Closet } from "../objects/structures";
import type { Radio } from "../radio";
import { FREQ_SECURITY } from "../communications";
import { PortaTurret, TURRET_LETHAL, TURRET_STUN } from "./turrets";
import { Trait } from "../../engine/traits";
import { ghostize } from "../mobs/observer";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { Cell, EnergyGun, fireProjectile } from "../combat/weapons";
import { Flash, flashLightingFx } from "../items/flash";
import { GlassContainer, ReagentContainer } from "../reagents/containers";
import { airOf, SSair } from "../atmos/air";
import { registerUI, openUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import { LoopingSound } from "../looping_sound";
import type { Overlay } from "@vmstation/shared";

const sameId = (a: Machinery, b: Machinery) => a.mapId !== null && String(a.mapId) === String(b.mapId) && a.z === b.z;
const machinesWithId = <T extends Machinery>(from: Machinery, cls: abstract new (...a: never[]) => T): T[] =>
  [...world.instancesOf(cls)].filter((a) => sameId(from, a as unknown as Machinery));

// ---- buttons: blast doors (shutters), airlocks, flashers ----
export class Button extends Machinery {
  override type = "/obj/machinery/button";
  /** connect_to_shuttle(): a button with an id gets the shuttle's number on it */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    if (this.mapId !== null && this.mapId !== undefined) this.mapId = `${idnum}${this.mapId}`;
  }
  cooldownUntil = 0;
  /** Airlock control instead of shutters, and what it does to them (assembly/control/airlock) */
  normaldoorcontrol = 0;
  specialfunctions = 1;
  /** Initialize(mapload, ndir, built): built from a wall frame, with its panel open */
  building = false;
  override initialize() {
    super.initialize();
    if (this.building) {
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -24 : 24;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -24 : 24) : 0;
      this.panelOpen = true;
      this.updateIcon();
    }
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (!this.allowed(user)) return user.toChat("<span class='warning'>Access denied.</span>"), true;
    this.iconState = this.iconState.replace(/(-p)?$/, "-p");
    setTimeout(() => (this.iconState = this.iconState.replace(/-p$/, "")), 1000);
    if (this.isType("/obj/machinery/button/flasher")) {
      for (const f of machinesWithId(this, Flasher)) f.flash();
      return true;
    }
    if (Date.now() < this.cooldownUntil) return true;
    if (this.isType("/obj/machinery/button/massdriver")) {
      // Original control/massdriver: open the blast doors, fire, wait, close
      this.cooldownUntil = Date.now() + 8000;
      for (const p of machinesWithId(this, PodDoor)) void p.open();
      this.addTimer(() => {
        for (const d of machinesWithId(this, MassDriver)) d.drive();
        this.addTimer(() => {
          for (const p of machinesWithId(this, PodDoor)) void p.close();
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
      for (const a of [...world.instancesOf(BodyContainer)]) if (a.mapId !== null && String(a.mapId) === String(this.mapId) && a.z === this.z) a.cremate(user);
      return true;
    }
    if (this.normaldoorcontrol) {
      this.airlockControl(user);
      log(LogCategory.Game, `${user.ckey} pressed ${this.name} (${this.mapId})`);
      return true;
    }
    // Shutters / blast doors with our id flip together
    const pods = machinesWithId(this, PodDoor);
    const closing = pods.some((p) => !p.density);
    for (const p of pods) void (closing ? p.close() : p.open());
    log(LogCategory.Game, `${user.ckey} pressed ${this.name} (${this.mapId})`);
    return true;
  }
  /** The airlock controller inside: open/close, ID scan, bolts, shock and safeties on every airlock tagged with our id */
  airlockControl(user: Mob) {
    if (Date.now() < this.cooldownUntil) return;
    this.cooldownUntil = Date.now() + 1000;
    const doors = [...world.instancesOf(Airlock)].filter((a) => a.idTag !== "" && a.idTag === String(this.mapId));
    const f = this.specialfunctions;
    const needClosing = !!(f & 1) && doors.some((d) => !d.density);
    for (const d of doors) {
      if (f & 2) d.aiDisabledIdScanner = !d.aiDisabledIdScanner;
      if (f & 4 && !d.wires?.isCut(WIRE_BOLTS) && d.hasPower()) {
        d.locked = !d.locked;
        d.updateIcon();
      }
      // an electrified door stays electrified, for good; an unelectrified one is set unelectrified
      if (f & 8) d.setElectrified(d.secondsElectrified ? MACHINE_ELECTRIFIED_PERMANENT : MACHINE_NOT_ELECTRIFIED, user);
      if (f & 16) d.safe = !d.safe;
      if (f & 1) void (needClosing ? d.close() : d.open());
    }
    void user;
  }
}

// ---- mass drivers: the piston that yeets stuff into space (original mass_driver.dm) ----
export class MassDriver extends Machinery {
  override type = "/obj/machinery/mass_driver";
  /** connect_to_shuttle(): the id gets the shuttle's number */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    this.mapId = `${idnum}${this.mapId ?? ""}`;
  }
  power = 1;
  driveRange = 50;
  drive() {
    if (this.stat & (NOPOWER | BROKEN)) return;
    this.usePowerOnce(500);
    const t = this.getTurf();
    if (!t) return;
    // Original get_edge_target_turf: straight out to the edge of the map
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

// ---- igniters (floor, toggled) and sparkers (wall, one shot). The toxins/incinerator burn chambers (original igniter.dm) ----
export class Igniter extends Machinery {
  override type = "/obj/machinery/igniter";
  /** connect_to_shuttle(): the id gets the shuttle's number */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    this.mapId = `${idnum}${this.mapId ?? ""}`;
  }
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
/** Mounted and portable flashers (machinery/flasher.dm): a flashbulb (a handheld flash) that a button, the AI or,
 * for the portable one, someone running past sets off. Bulbs burn out with heavy use; wirecutters take them out */
export class Flasher extends Machinery {
  override type = "/obj/machinery/flasher";
  /** connect_to_shuttle(): the id gets the shuttle's number */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    this.mapId = `${idnum}${this.mapId ?? ""}`;
  }
  bulb: Flash | null = null;
  range = 2;
  lastFlash = 0;
  /** how long the flashed stay down */
  strength = 100;
  baseState = "mflash";
  override initialize() {
    super.initialize();
    this.baseState = String(initial(this.type, "baseState") ?? (this.isType("/obj/machinery/flasher/portable") ? "pflash" : "mflash"));
    // Built from a frame: set into the wall, with no bulb yet
    if (this.building) {
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -28 : 28;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -28 : 28) : 0;
    } else this.bulb = world.spawn<Flash>("/obj/item/assembly/flash/handheld", this);
    this.powerChange();
  }
  /** Initialize(mapload, ndir, built): built from a wall frame */
  building = false;
  isPortable() {
    return this.isType("/obj/machinery/flasher/portable");
  }
  override powerChange() {
    super.powerChange();
    if (this.powered() && this.anchored && this.bulb) {
      this.stat &= ~NOPOWER;
      this.iconState = this.bulb.burntOut ? `${this.baseState}1-p` : `${this.baseState}1`;
    } else {
      this.stat |= NOPOWER;
      this.iconState = `${this.baseState}1-p`;
    }
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.isPortable() && this.anchored ? [{ icon: this.icon, state: `${this.baseState}-s` }] : [];
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("wirecutter")) {
      if (!this.bulb) return true;
      user.visibleMessage(`${escapeHtml(user.name)} begins to disconnect ${escapeHtml(this.name)}'s flashbulb.`, `<span class='notice'>You begin to disconnect ${escapeHtml(this.name)}'s flashbulb...</span>`);
      if ((await item.useTool(this, user, 30, 50)) && this.bulb) {
        user.visibleMessage(`${escapeHtml(user.name)} has disconnected ${escapeHtml(this.name)}'s flashbulb!`, `<span class='notice'>You disconnect ${escapeHtml(this.name)}'s flashbulb.</span>`);
        this.bulb.forceMove(this.getTurf());
        this.bulb = null;
        this.powerChange();
      }
      return true;
    }
    if (item instanceof Flash && item.isType("/obj/item/assembly/flash/handheld")) {
      if (this.bulb) return user.toChat(`<span class='warning'>A flashbulb is already installed in ${escapeHtml(this.name)}!</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      user.visibleMessage(`${escapeHtml(user.name)} installs ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.`, `<span class='notice'>You install ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      this.bulb = item;
      this.powerChange();
      return true;
    }
    if (item.isTool("wrench")) {
      if (this.isPortable()) {
        item.playSound("sound/items/ratchet.ogg", 100, true);
        const t = this.getTurf();
        if (!this.anchored && t && !t.isType("/turf/open/space")) {
          user.toChat(`<span class='notice'>${escapeHtml(this.name)} is now secured.</span>`);
          this.anchored = true;
        } else {
          user.toChat(`<span class='notice'>${escapeHtml(this.name)} can now be moved.</span>`);
          this.anchored = false;
        }
        this.powerChange();
        return true;
      }
      if (this.bulb) return user.toChat(`<span class='warning'>Remove a flashbulb from ${escapeHtml(this.name)} first!</span>`), true;
      user.toChat("<span class='notice'>You start unsecuring the flasher frame...</span>");
      if (await item.useTool(this, user, 40, 50)) {
        user.toChat("<span class='notice'>You unsecure the flasher frame.</span>");
        this.deconstruct(true);
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  /** the AI sets them off directly */
  override attackAI() {
    if (this.anchored) this.flash();
    return true;
  }
  /** run_obj_armor(): weak melee hits do nothing */
  override takeDamage(amount: number, type: "brute" | "burn" = "brute", flag: Parameters<Machinery["takeDamage"]>[2] = "melee", sound = true) {
    if (flag === "melee" && amount < 10) return 0;
    return super.takeDamage(amount, type, flag, sound);
  }
  flash() {
    if (!this.powered() || !this.bulb) return false;
    if (this.bulb.burntOut || (this.lastFlash && world.time < this.lastFlash + 150)) return false;
    // The bulb can burn out if it's used too often too fast
    if (!this.bulb.flashRecharge(30)) {
      this.powerChange();
      return false;
    }
    this.playSound("sound/weapons/flash.ogg", 100, true);
    world.fx({ kind: "flick", id: this.id, state: `${this.baseState}_flash`, duration: 400 }, this);
    flashLightingFx(this, 3.8, 3, "#ffffff");
    this.lastFlash = world.time || Date.now() / 100;
    this.usePowerOnce(1000);
    let flashed = false;
    for (const L of world.mobsInView(this, 7)) {
      if (!(L instanceof Living) || Math.max(Math.abs(L.x - this.x), Math.abs(L.y - this.y)) > this.range) continue;
      if (L.flashAct(1, false, true)) {
        L.paralyze(this.strength);
        flashed = true;
      }
    }
    if (flashed) this.bulb.timesUsed++;
    return true;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.stat & (BROKEN | NOPOWER) || !this.bulb || !prob(75 / severity)) return;
    this.flash();
    this.bulb.burnOut();
    this.powerChange();
  }
  override objBreak() {
    if (this.stat & BROKEN) return;
    this.stat |= BROKEN;
    if (this.bulb) {
      this.bulb.burnOut();
      this.powerChange();
    }
  }
  override deconstruct(disassembled = true) {
    const t = this.getTurf();
    if (this.bulb) {
      this.bulb.forceMove(t);
      this.bulb = null;
    }
    if (disassembled) {
      const f = world.spawn<Item & { mapId?: unknown }>("/obj/item/wallframe/flasher", t);
      f.mapId = this.mapId;
      this.playSound("sound/items/deconstruct.ogg", 50, true);
    } else world.spawn("/obj/item/stack/sheet/metal", t, { amount: 2 });
    this.qdel();
  }
}
/** the portable flasher's proximity sensor: anyone carbon running past it */
world.events.on("mobMoved", (m: Mob, old: Atom | null) => {
  if (!old || !(m instanceof Living) || !m.isType("/mob/living/carbon") || m.moveIntent === "walk") return;
  for (const f of world.instancesOf(Flasher)) {
    if (!f.isPortable() || !f.anchored || f.z !== m.z || Math.max(Math.abs(f.x - m.x), Math.abs(f.y - m.y)) > f.range) continue;
    if (f.lastFlash && world.time < f.lastFlash + 150) continue;
    f.flash();
  }
});

// ---- brig cell timers (brigdoors.dm) ----
const BRIG_CHARS_PER_LINE = 5;
const BRIG_FONT_COLOR = "#09f";
const MAX_TIMER = 9000;
const PRESET_SHORT = 1200;
const PRESET_MEDIUM = 1800;
const PRESET_LONG = 3000;

/** /obj/machinery/door_timer: counts a sentence down on its screen, then opens the cell's windoors and lockers */
export class DoorTimer extends Machinery implements UIHost {
  override type = "/obj/machinery/door_timer";
  activationTime: number | null = 0;
  timerDuration = 0;
  timing = false;
  targets: Atom[] = [];
  /** needed to send messages to sec radio */
  radio: Radio | null = null;
  /** set_picture()'s overlay: cut_overlays() only runs there, so it stays until the next picture */
  private picture = "";
  uiKind = "brig_timer";
  uiSize: [number, number] = [300, 200];

  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.listening = false;
    if (this.mapId !== null) {
      for (const T of world.turfsInRange(this, 20)) for (const M of T.contents) {
        if (M === this || String((M as Machinery).mapId) !== String(this.mapId)) continue;
        if (M.isType("/obj/machinery/door/window/brigdoor") || M.isType("/obj/machinery/flasher") || M.isType("/obj/structure/closet/secure_closet/brig")) this.targets.push(M);
      }
    }
    if (!this.targets.length) this.stat |= BROKEN;
    this.updateIcon();
  }

  /** process(): the timer runs out, doors open and the screen counts down */
  override process(_seconds: number) {
    if (this.stat & (NOPOWER | BROKEN)) return undefined;
    if (this.timing) {
      if (world.time - (this.activationTime ?? 0) >= this.timerDuration) this.timerEnd();
      this.updateIcon();
    }
    return undefined;
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  /** timer_start(): the cell's windoors shut and its lockers lock */
  timerStart() {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    this.activationTime = world.time;
    this.timing = true;
    for (const door of this.targets) {
      if (!(door instanceof Windoor) || door.density) continue;
      void door.close();
    }
    for (const C of this.targets) {
      if (!(C instanceof Closet) || C.broken) continue;
      if (C.opened && !C.close(null)) continue;
      C.locked = true;
      C.updateIcon();
    }
    return true;
  }

  /** timer_end(): the cell opens, announced over security unless forced */
  timerEnd(forced = false) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (!forced && this.radio) {
      this.radio.setFrequency(FREQ_SECURITY);
      this.radio.talkInto(this, "Timer has expired. Releasing prisoner.", FREQ_SECURITY);
    }
    this.timing = false;
    this.activationTime = null;
    this.setTimer(0);
    this.updateIcon();
    for (const door of this.targets) {
      if (!(door instanceof Windoor) || !door.density) continue;
      void door.open();
    }
    for (const C of this.targets) {
      if (!(C instanceof Closet) || C.broken || C.opened) continue;
      C.locked = false;
      C.updateIcon();
    }
    return true;
  }

  /** time_left(), in deciseconds or seconds */
  timeLeft(seconds = false) {
    const left = Math.max(0, this.timerDuration - (this.activationTime ? world.time - this.activationTime : 0));
    return seconds ? left / 10 : left;
  }

  /** set_timer(): true when nothing changed */
  setTimer(value: number) {
    const newTime = Math.max(0, Math.min(MAX_TIMER, value));
    const same = newTime === this.timerDuration;
    this.timerDuration = newTime;
    return same;
  }

  /** update_icon(): blank unpowered, the blue screen broken, the cell id and time left while timing */
  override updateIconState() {
    if (this.stat & NOPOWER) {
      this.iconState = "frame";
      return;
    }
    if (this.stat & BROKEN) {
      this.setPicture("ai_bsod");
      return;
    }
    if (this.timing) {
      const disp1 = String(this.mapId);
      const left = this.timeLeft(true);
      // DM's % works on whole numbers
      const pad = (n: number) => String(Math.trunc(n) % 60).padStart(2, "0");
      let disp2 = `${pad(left / 60)}:${pad(left)}`;
      if (disp2.length > BRIG_CHARS_PER_LINE) disp2 = "Error";
      this.updateDisplay(disp1, disp2);
    } else if (this.maptext) this.maptext = "";
  }
  override buildOverlays(): Overlay[] {
    return this.picture ? [{ icon: "icons/obj/status_display", state: this.picture }] : [];
  }

  /** set_picture() */
  private setPicture(state: string) {
    if (this.maptext) this.maptext = "";
    this.picture = state;
  }

  /** update_display() */
  private updateDisplay(line1: string, line2: string) {
    const newText = `${BRIG_FONT_COLOR}|${line1.toUpperCase()}\n${line2.toUpperCase()}`;
    if (this.maptext !== newText) this.maptext = newText;
  }

  uiData() {
    const timeLeft = this.timeLeft(true);
    const seconds = Math.round(timeLeft % 60);
    let flashCharging = false;
    for (const F of this.targets) {
      if (F instanceof Flasher && F.lastFlash && F.lastFlash + 150 > world.time) {
        flashCharging = true;
        break;
      }
    }
    return { seconds, minutes: Math.round((timeLeft - seconds) / 60), timing: this.timing, flash_charging: flashCharging };
  }

  uiAct(usr: Mob, action: string, params: Record<string, unknown>) {
    if (!this.allowed(usr)) {
      usr.toChat("<span class='warning'>Access denied.</span>");
      return false;
    }
    switch (action) {
      case "time": {
        const value = Number(params.adjust);
        if (value) return this.setTimer(this.timeLeft() + value);
        return true;
      }
      case "start":
        this.timerStart();
        return true;
      case "stop":
        this.timerEnd(true);
        return true;
      case "flash":
        for (const F of this.targets) if (F instanceof Flasher) F.flash();
        return true;
      case "preset": {
        let presetTime = this.timeLeft();
        switch (params.preset) {
          case "short":
            presetTime = PRESET_SHORT;
            break;
          case "medium":
            presetTime = PRESET_MEDIUM;
            break;
          case "long":
            presetTime = PRESET_LONG;
            break;
        }
        const r = this.setTimer(presetTime);
        if (this.timing) this.activationTime = world.time;
        return r;
      }
    }
    return false;
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    openUI(user, this);
    return true;
  }
}

// ---- turrets: machinery/turrets.ts ----
/** The turret control panel: on/off and stun/kill for every turret in its area (original /obj/machinery/turretid) */
export class TurretControl extends Machinery implements UIHost {
  override type = "/obj/machinery/turretid";
  enabled = true;
  lethal = false;
  locked = true;
  /** area path (or name) whose turrets we run. null = our own area */
  controlArea: string | null = null;
  ailock = false;
  turrets = new Set<PortaTurret>();
  uiKind = "turretid";
  uiSize: [number, number] = [340, 170];
  /** Initialize(mapload, ndir, built): built from a wall frame, unlocked */
  building = false;
  override initialize() {
    super.initialize();
    if (this.building) {
      this.locked = false;
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -24 : 24;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -24 : 24) : 0;
    }
    this.powerChange();
  }
  lateInitialize() {
    let area = this.getTurf()?.area ?? null;
    if (this.controlArea) {
      const want = this.controlArea;
      area = world.areas.get(want) ?? [...world.areas.values()].find((a) => a.name === want) ?? area;
    }
    for (const a of [...world.instancesOf(PortaTurret)]) if (a.getTurf()?.area === area) {
      this.turrets.add(a);
      a.cp = this;
    }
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
      t.setState(this.enabled, this.lethal ? TURRET_LETHAL : TURRET_STUN);
    }
    this.updateIcon();
  }
  override attackBy(item: Item, user: Mob) {
    if (this.stat & BROKEN) return true;
    if (item.isTool("multitool")) {
      const buf = (item as Item & { buffer?: unknown }).buffer;
      if (buf instanceof PortaTurret) {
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
  /** AIAltClick(): toggle lethal, unless the AI is locked out */
  override aiAltClick(user: Mob) {
    if (this.ailock) return;
    this.uiAct(user, "toggleLethal");
  }
  /** AICtrlClick(): turn the turrets on or off */
  override aiCtrlClick(user: Mob) {
    if (this.ailock) return;
    this.uiAct(user, "toggleOn");
  }
  /** BorgCtrlClick() and BorgAltClick(): a cyborg in wireless range gets the AI's */
  override borgCtrlClick(user: Mob) {
    if (distance(this, user) <= (user as Silicon).interactionRange) this.aiCtrlClick(user);
    else super.borgCtrlClick(user);
  }
  override borgAltClick(user: Mob) {
    if (distance(this, user) <= (user as Silicon).interactionRange) this.aiAltClick(user);
    else super.borgAltClick(user);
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
      ...(this.beaker ? [{ id: "eject", name: `Eject beaker (${Math.round(this.beaker.reagents.chemTemp)} K)` }] : []),
    ];
    user.client?.openWindow({ id: `picker:chemheater${this.id}`, kind: "picker", title: "Chemical heater", width: 280, height: 320, data: { ui: "chemheater", action: "opt", arg: "opt", extra: { m: this.id }, options: opts } });
    return true;
  }
  override process(seconds: number) {
    super.process(seconds);
    const r = this.beaker?.reagents;
    if (!this.on || !r || r.total <= 0 || this.stat & (NOPOWER | BROKEN)) return undefined;
    const diff = this.targetTemperature - r.chemTemp;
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

// ---- smartfridges (kitchen_machinery/smartfridge.dm): each kind takes its own sort of thing ----
const CHEMFRIDGE = ["/obj/item/reagent_containers/syringe", "/obj/item/reagent_containers/glass/bottle", "/obj/item/reagent_containers/glass/beaker", "/obj/item/reagent_containers/spray", "/obj/item/reagent_containers/medigel", "/obj/item/reagent_containers/chem_pack"];
const hasReagents = (o: Item) => ((o as Item & { reagents?: { total: number } }).reagents?.total ?? 0) > 0;
export class SmartFridge extends Machinery implements UIHost {
  override type = "/obj/machinery/smartfridge";
  maxNOfItems = 1500;
  uiKind = "browse";
  uiSize: [number, number] = [440, 500];
  override initialize() {
    super.initialize();
    const v = initial(this.type, "maxNOfItems");
    if (typeof v === "number") this.maxNOfItems = v;
    // initial_contents
    const start = initial(this.type, "initialContents") as Record<string, number> | undefined;
    if (start && typeof start === "object") for (const [path, n] of Object.entries(start)) for (let i = 0; i < Number(n); i++) if (typeExists(path)) world.spawn(path, this);
  }
  /** accept_check() */
  acceptCheck(o: Item): boolean {
    if (this.isType("/obj/machinery/smartfridge/drinks")) return o.isType("/obj/item/reagent_containers") && hasReagents(o) && (o.isType("/obj/item/reagent_containers/glass") || o.isType("/obj/item/reagent_containers/food/drinks") || o.isType("/obj/item/reagent_containers/food/condiment"));
    if (this.isType("/obj/machinery/smartfridge/food")) return o.isType("/obj/item/reagent_containers/food/snacks");
    if (this.isType("/obj/machinery/smartfridge/extract")) return o.isType("/obj/item/slime_extract") || o.isType("/obj/item/slime_scanner");
    if (this.isType("/obj/machinery/smartfridge/organ")) return o.isType("/obj/item/organ");
    if (this.isType("/obj/machinery/smartfridge/disks")) return o.isType("/obj/item/disk");
    if (this.isType("/obj/machinery/smartfridge/chemistry")) {
      if (o.isType("/obj/item/storage/pill_bottle")) return o.contents.length > 0 && o.contents.every((c) => c instanceof Item && this.acceptCheck(c));
      if (!o.isType("/obj/item/reagent_containers")) return false;
      if (o.isType("/obj/item/reagent_containers/pill")) return true;
      return hasReagents(o) && CHEMFRIDGE.some((t) => o.isType(t));
    }
    if (this.isType("/obj/machinery/smartfridge/survival_pod")) return true;
    return o.isType("/obj/item/reagent_containers/food/snacks/grown") || o.isType("/obj/item/seeds") || o.isType("/obj/item/grown");
  }
  load(o: Item, user: Mob | null) {
    if (user && o.loc === user && !user.unequip(o, true)) return false;
    if (o.loc && o.loc !== this && !o.loc.isTurf() && !user) (o.loc as Atom & { remove?(i: Item): void }).remove?.(o);
    o.forceMove(this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") || item.isTool("screwdriver") || item.isTool("crowbar")) return super.attackBy(item, user);
    if (!this.stat) {
      if (this.contents.length >= this.maxNOfItems) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is full!</span>`), true;
      if (this.acceptCheck(item)) {
        this.load(item, user);
        user.visibleMessage(`${escapeHtml(user.name)} has added ${escapeHtml(item.name)} to ${escapeHtml(this.name)}.`, `<span class='notice'>You add ${escapeHtml(item.name)} to ${escapeHtml(this.name)}.</span>`);
        this.loaded();
        return true;
      }
      if (item.isType("/obj/item/storage/bag")) {
        let n = 0;
        for (const g of [...item.contents]) {
          if (this.contents.length >= this.maxNOfItems) break;
          if (g instanceof Item && this.acceptCheck(g)) {
            g.forceMove(this);
            n++;
          }
        }
        if (!n) return user.toChat(`<span class='warning'>There is nothing in ${escapeHtml(item.name)} to put in ${escapeHtml(this.name)}!</span>`), true;
        user.visibleMessage(`${escapeHtml(user.name)} loads ${escapeHtml(this.name)} with ${escapeHtml(item.name)}.`, `<span class='notice'>You ${this.contents.length >= this.maxNOfItems ? "fill" : "load"} ${escapeHtml(this.name)} with ${escapeHtml(item.name)}.</span>`);
        if (item.contents.length) user.toChat("<span class='warning'>Some items are refused.</span>");
        this.loaded();
        return true;
      }
    }
    if (user.intent !== "harm") {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} smartly refuses ${escapeHtml(item.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  loaded() {
    updateUIs(this);
    this.updateIcon();
  }
  /** dispense() */
  dispense(o: Item, m: Mob) {
    o.forceMove(this.getTurf());
    if (m.adjacent(this)) m.putInHands(o);
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    const groups = new Map<string, Item[]>();
    for (const c of this.contents) if (c instanceof Item) {
      if (!groups.has(c.name)) groups.set(c.name, []);
      groups.get(c.name)!.push(c);
    }
    const link = (label: string, act: string, p: Record<string, unknown>) => `<a href='#' data-act='${act}' data-p='${escapeHtml(JSON.stringify(p))}'>${escapeHtml(label)}</a>`;
    let html = "";
    if (this.isType("/obj/machinery/smartfridge/drying_rack")) html += `<div class='statusDisplay'>${link((this as unknown as DryingRack).drying ? "Stop drying" : "Dry", "Dry", {})}</div>`;
    html += "<div class='statusDisplay'>";
    for (const [name, items] of groups) html += `${escapeHtml(name)} (${items.length}) ${link(this.isType("/obj/machinery/smartfridge/drying_rack") ? "Take" : "Vend", "Release", { name, amount: 1 })} ${items.length > 1 ? link("All", "Release", { name, amount: items.length }) : ""}<br>`;
    if (!groups.size) html += `${escapeHtml(this.name)} is empty.`;
    return { html: html + "</div>" };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "Release") {
      const items = this.contents.filter((c): c is Item => c instanceof Item && c.name === params.name);
      const n = Math.min(items.length, Math.max(1, Number(params.amount) || 1));
      for (const o of items.slice(0, n)) this.dispense(o, user);
      this.updateIcon();
      return true;
    }
    return false;
  }
}
registerUI("smartfridge", (p, action, params) => {
  const f = world.get(Number(params.m));
  const it = world.get(Number(params.item));
  if (!(f instanceof SmartFridge) || !(it instanceof Item) || it.loc !== f || !p.mob?.adjacent(f)) return;
  f.dispense(it, p.mob);
});

/** The drying rack: dries plants, food and leather, one at a time */
export class DryingRack extends SmartFridge {
  override type = "/obj/machinery/smartfridge/drying_rack";
  drying = false;
  override acceptCheck(o: Item) {
    if (o.isType("/obj/item/reagent_containers/food/snacks")) {
      const d = initial(o.type, "driedType");
      return !!d && d !== -1 || (o as Item & { driedType?: unknown }).driedType !== undefined && (o as Item & { driedType?: unknown }).driedType !== null && (o as Item & { driedType?: unknown }).driedType !== -1;
    }
    return o.isType("/obj/item/stack/sheet/wetleather");
  }
  override powerChange() {
    super.powerChange();
    if (this.stat & NOPOWER) this.toggleDrying(true);
    this.updateIcon();
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "Dry") {
      this.toggleDrying(false);
      return true;
    }
    return super.uiAct(user, action, params);
  }
  toggleDrying(forceOff: boolean) {
    this.drying = this.drying || forceOff ? false : true;
    this.updateIcon();
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.drying) o.push({ icon: this.icon, state: "drying_rack_drying", layer: 0.1 });
    if (this.contents.length) o.push({ icon: this.icon, state: "drying_rack_filled", layer: 0.2 });
    return o;
  }
  override process(seconds: number) {
    const r = undefined;
    if (this.drying && this.rackDry()) {
      updateUIs(this);
      this.updateIcon();
    }
    return r;
  }
  /** rack_dry(): one thing at a time */
  rackDry() {
    const t = this.getTurf();
    for (const s of this.contents) {
      if (!s.isType("/obj/item/reagent_containers/food/snacks")) continue;
      const raw = (s as Item & { driedType?: unknown }).driedType ?? initial(s.type, "driedType");
      const dried = typeof raw === "string" ? raw : (raw as { $type?: string } | null)?.$type ?? null;
      if (!dried || dried === s.type) {
        s.color = "#ad7257";
        (s as Item & { dry?: boolean }).dry = true;
        s.forceMove(t);
      } else {
        world.spawn(dried, t);
        s.qdel();
      }
      return true;
    }
    for (const wl of this.contents) {
      if (!wl.isType("/obj/item/stack/sheet/wetleather")) continue;
      world.spawn("/obj/item/stack/sheet/leather", t, { amount: (wl as Item & { amount?: number }).amount ?? 1 });
      wl.qdel();
      return true;
    }
    return false;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    // atmos_spawn_air("TEMP=1000")
    const air = airOf(this.getTurf());
    if (air) air.temperature = 1000;
  }
}
registerType("/obj/machinery/smartfridge/drying_rack", DryingRack);

// ---- morgue trays + the crematorium (structures/morgue.dm) ----
/** Body containers (morgues and crematoriums) slide a tray out in front of them; closing it takes everything on
 * the tray inside. Morgues light up by what's in them and beep for a body that can still be cloned */
export class BodyContainer extends Structure {
  /** get_remote_view_fullscreens(): the dead, or those who can't see through it, look out impaired */
  override getRemoteViewFullscreens(user: Mob) {
    if (user.stat === Stat.Dead || !(user.sight & (SEE_OBJS | SEE_MOBS))) user.overlayFullscreen("remote_view", Fullscreen.Impaired, 2);
  }
  /** connect_to_shuttle(): a crematorium's id gets the shuttle's number */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    if (this.isType("/obj/structure/bodycontainer/crematorium")) this.mapId = `${idnum}${this.mapId ?? ""}`;
  }
  override type = "/obj/structure/bodycontainer";
  connected: Tray | null = null;
  locked = false;
  messageCooldown = 0;
  breakoutTime = 600;
  /** Crematorium id, matching its igniter button */
  mapId: string | number | null = null;
  /** morgue: the cloning alarm */
  beeper = true;
  nextBeep = 0;
  override initialize() {
    super.initialize();
    const tray = this.isType("/obj/structure/bodycontainer/crematorium") ? "/obj/structure/tray/c_tray" : this.isType("/obj/structure/bodycontainer/morgue") ? "/obj/structure/tray/m_tray" : null;
    if (tray) {
      this.connected = world.spawn<Tray>(tray, this);
      this.connected.connected = this;
    }
    this.updateIcon();
  }
  get isOpen() {
    return !!this.connected && this.connected.loc !== this;
  }
  set isOpen(v: boolean) {
    if (v !== this.isOpen && this.connected) v ? this.open() : this.close();
  }
  /** what's inside besides the tray */
  stored() {
    return this.contents.filter((c) => c !== this.connected);
  }
  override updateIconState() {
    const crema = this.isType("/obj/structure/bodycontainer/crematorium");
    if (!this.connected || this.connected.loc !== this) return void (this.iconState = crema ? "crema0" : "morgue0");
    if (crema) {
      this.iconState = this.locked ? "crema_active" : this.stored().length ? "crema2" : "crema1";
      return;
    }
    if (!this.isType("/obj/structure/bodycontainer/morgue")) return;
    if (!this.stored().length) return void (this.iconState = "morgue1");
    const mobs: Living[] = [];
    const walk = (a: Atom) => {
      for (const c of a.contents) {
        if (c instanceof Living) mobs.push(c);
        walk(c);
      }
    };
    walk(this);
    if (!mobs.length) return void (this.iconState = "morgue3");
    this.iconState = "morgue2";
    for (const m of mobs) {
      if (m.client && !(m as Living & { suiciding?: boolean }).suiciding && !m.hasTrait(Trait.BadDna)) {
        // cloneable
        this.iconState = "morgue4";
        if (m.stat === Stat.Dead && this.beeper && world.time > this.nextBeep) {
          this.playSound("sound/weapons/smg_empty_alarm.ogg", 50, false);
          this.nextBeep = world.time + 50;
        }
        break;
      }
    }
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.isType("/obj/structure/bodycontainer/morgue")) l.push(`<span class='notice'>The speaker is ${this.beeper ? "enabled" : "disabled"}. Alt-click to toggle it.</span>`);
    return l;
  }
  override attackHand(user: Mob) {
    if (this.isType("/obj/structure/bodycontainer/crematorium") && user.isType("/mob/living/silicon/robot")) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is locked against you.</span>`), true;
    if (this.locked) return user.toChat("<span class='danger'>It's locked.</span>"), true;
    if (!this.connected) return user.toChat("That doesn't appear to have a tray."), true;
    if (this.connected.loc === this) this.open();
    else this.close();
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/pen")) {
      user.client?.openWindow({ id: `textinput:bodylabel${this.id}`, kind: "textinput", title: this.name, width: 300, height: 160, data: { ui: "bodycontainer", action: "label", arg: "text", extra: { box: this.id }, prompt: "What would you like the label to be?", maxLength: 42 } });
      return true;
    }
    return super.attackBy(item, user);
  }
  label(user: Mob, text: string) {
    if (!user.adjacent(this) || user.incapacitated() || !user.getActiveHeld()?.isType("/obj/item/pen")) return;
    const t = text.replace(/[<>]/g, "").trim().slice(0, 42);
    const base = String(initial(this.type, "name") ?? this.name);
    this.name = t ? `${base}- '${t}'` : base;
  }
  relaymove(user: Mob) {
    if (user.stat || !this.loc?.isTurf()) return;
    if (this.locked) {
      if (this.messageCooldown <= world.time) {
        this.messageCooldown = world.time + 50;
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s door won't budge!</span>`);
      }
      return;
    }
    this.open();
  }
  containerResist(user: Living) {
    if (!this.locked) return this.open();
    user.visibleMessage("", `<span class='notice'>You lean on the back of ${escapeHtml(this.name)} and start pushing the tray open... (this will take about ${this.breakoutTime / 10} seconds.)</span>`, "<span class='italics'>You hear a metallic creaking from it.</span>");
    void user.doAfter(this.breakoutTime, this, { needHands: false }).then((ok) => {
      if (!ok || user.stat !== Stat.Conscious || user.loc !== this) return;
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${escapeHtml(this.name)}!</span>`);
      this.open();
    });
  }
  /** open(): the tray and everything on it slide out in front */
  open() {
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    this.playSound("sound/effects/roll.ogg", 5, true);
    const t = this.getTurf()?.getStep(this.dir || 2);
    if (!t) return;
    if (this.connected) this.connected.dir = this.dir;
    for (const c of [...this.contents]) c.forceMove(t);
    this.updateIcon();
  }
  /** close(): the tray slides in with everything loose on it (but no ghosts) */
  close() {
    this.playSound("sound/effects/roll.ogg", 5, true);
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    const t = this.connected?.loc;
    if (t) for (const c of [...t.contents]) {
      if (c !== this.connected && (c as { anchored?: boolean }).anchored) continue;
      if (c.isType("/mob") && !(c instanceof Living)) continue;
      c.forceMove(this);
    }
    this.updateIcon();
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) && !user.isType("/mob/living/silicon")) return false;
    if (this.isType("/obj/structure/bodycontainer/morgue")) {
      this.beeper = !this.beeper;
      user.toChat(`<span class='notice'>You turn the speaker function ${this.beeper ? "on" : "off"}.</span>`);
      return true;
    }
    return false;
  }
  /** cremate(): everything inside (but the tray) burns; three seconds later it dings */
  cremate(user: Mob | null) {
    if (!this.isType("/obj/structure/bodycontainer/crematorium") || this.locked) return;
    const conts: Atom[] = [];
    const walk = (a: Atom) => {
      for (const c of a.contents) {
        if (c === this.connected) continue;
        conts.push(c);
        walk(c);
      }
    };
    walk(this);
    if (!conts.length) return this.audibleMessage("<span class='italics'>You hear a hollow crackle.</span>");
    this.audibleMessage("<span class='italics'>You hear a roar as the crematorium activates.</span>");
    this.locked = true;
    this.updateIcon();
    for (const m of conts) {
      if (!(m instanceof Living) || m.destroyed) continue;
      if (m.stat !== Stat.Dead) m.emote("scream");
      log(LogCategory.Attack, `${user?.ckey ?? "?"} cremated ${m.ckey ?? "npc"}/${m.name}`);
      m.death(true);
      if (!m.destroyed) {
        if (m.client) ghostize(m, false);
        m.qdel();
      }
    }
    for (const o of conts) if (!o.destroyed && !(o instanceof Living)) o.qdel();
    // no ash pile-up
    const front = this.getTurf()?.getStep(this.dir || 2);
    if (!front?.contents.some((c) => c.isType("/obj/effect/decal/cleanable/ash"))) world.spawn(typeExists("/obj/effect/decal/cleanable/ash/crematorium") ? "/obj/effect/decal/cleanable/ash/crematorium" : "/obj/effect/decal/cleanable/ash", this);
    this.addTimer(() => {
      this.locked = false;
      this.updateIcon();
      this.playSound("sound/machines/ding.ogg", 50, true);
    }, 30);
  }
  override destroy() {
    if (this.connected) {
      this.open();
      this.connected.connected = null;
      this.connected.qdel();
      this.connected = null;
    }
    super.destroy();
  }
}
registerUI("bodycontainer", (p, _action, params) => {
  const b = world.get(Number(params.box));
  if (b instanceof BodyContainer && p.mob) b.label(p.mob, String(params.text ?? ""));
});

/** The tray: click it to slide it back in, drag a body (or a body bag) onto it */
export class Tray extends Structure {
  override type = "/obj/structure/tray";
  override density = true;
  connected: BodyContainer | null = null;
  override attackHand(user: Mob) {
    if (this.connected) this.connected.close();
    else user.toChat("<span class='warning'>That's not connected to anything!</span>");
    return true;
  }
  /** MouseDrop_T() */
  override async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Movable) || dropped.anchored || !user.adjacent(this) || !user.adjacent(dropped) || dropped.loc === user) return false;
    if (dropped instanceof Living ? dropped.buckledTo : !dropped.isType("/obj/structure/closet/body_bag")) return false;
    if (user.incapacitated() || (user instanceof Living && user.resting)) return false;
    const t = this.getTurf();
    if (!t) return false;
    dropped.forceMove(t);
    if (user !== dropped) this.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} stuffs ${escapeHtml(dropped.name)} into ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  /** the morgue tray only lets you over it from a table, or with PASSTABLE */
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (!this.isType("/obj/structure/tray/m_tray")) return super.canPass(mover, target, from);
    if (mover.passFlags & PASSTABLE) return true;
    return !!mover.getTurf()?.contents.some((c) => c.isType("/obj/structure/table"));
  }
  override deconstruct() {
    world.spawn("/obj/item/stack/sheet/metal", this.getTurf(), { amount: 2 });
    this.qdel();
  }
  override destroy() {
    if (this.connected) {
      this.connected.connected = null;
      this.connected.updateIcon();
      this.connected = null;
    }
    super.destroy();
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
  private soundloop: LoopingSound | null = null;
  override initialize() {
    super.initialize();
    this.soundloop = new LoopingSound("/datum/looping_sound/showering", [this], false);
  }
  override destroy() {
    this.soundloop?.qdel();
    this.soundloop = null;
    super.destroy();
  }
  override attackHand(user: Mob) {
    this.on = !this.on;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} turns ${this.on ? "on" : "off"} ${escapeHtml(this.name)}.</span>`);
    if (this.on) this.soundloop?.start();
    else this.soundloop?.stop();
    return true;
  }
  override process(seconds: number) {
    super.process(seconds);
    if (!this.on) return undefined;
    for (const c of this.getTurf()?.contents ?? []) if (c instanceof Living) {
      c.extinguish();
      c.bodytemperature += (310 - c.bodytemperature) * 0.2;
      // wash_mob(): blood, cream and the rest come off
      world.events.emit("cleanAct", c, 3);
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
      SSair.addToActive(t!);
    }
    return undefined;
  }
}

registerType("/obj/machinery/button", Button);
registerType("/obj/structure/tray", Tray);
registerType("/obj/machinery/flasher", Flasher);
registerType("/obj/machinery/door_timer", DoorTimer);
registerType("/obj/machinery/mass_driver", MassDriver);
registerType("/obj/machinery/igniter", Igniter);
registerType("/obj/machinery/sparker", Sparker);
registerType("/obj/machinery/turretid", TurretControl);
registerType("/obj/machinery/recharger", Recharger);
registerType("/obj/machinery/cell_charger", Recharger);
registerType("/obj/machinery/chem_heater", ChemHeater);
registerType("/obj/machinery/reagentgrinder", Grinder);
registerType("/obj/machinery/smartfridge", SmartFridge);
registerType("/obj/structure/bodycontainer", BodyContainer);
registerType("/obj/structure/sink", Sink);
registerType("/obj/machinery/shower", Shower);
registerType("/obj/machinery/space_heater", SpaceHeater);
