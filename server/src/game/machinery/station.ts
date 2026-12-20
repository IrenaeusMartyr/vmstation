// The everyday station machines that were just props: door/flasher buttons, brig cell timers, mounted
// flashers, turrets, rechargers + cell chargers, the chem heater, the all-in-one grinder, the teleporter,
// smartfridges, morgue trays, the crematorium, sinks, showers and space heaters. Small ports of their original .dm
import { ProximityMonitor } from "../effects/proximity";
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
import { Windoor } from "./doors";
import { Structure } from "../objects/structures";
import { Closet } from "../objects/closets";
import type { Radio } from "../radio";
import { FREQ_SECURITY } from "../communications";
import { PortaTurret, TURRET_LETHAL, TURRET_STUN } from "./turrets";
import { Trait } from "../../engine/traits";
import { ghostize } from "../mobs/observer";
import { Living } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { Flash, flashLightingFx } from "../items/flash";
import { registerUI, openUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, theName } from "../util";
import type { Overlay } from "@vmstation/shared";
import { recursiveOrganCheck } from "../medical/organs";
import { newStack } from "../items/items";
import { addFingerprint, transferFingerprints } from "../forensics";
import { Wallframe } from "../objects/wallframes";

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
      if (t) world.events.emit("hotspotExpose", t, 1000, 500, true);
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
  /** disable: a screwdriver has its connection undone */
  disabled = false;
  override powerChange() {
    super.powerChange();
    this.iconState = this.powered() && !this.disabled ? "migniter" : "migniter-p";
  }
  override attackBy(W: Item, user: Mob): boolean | Promise<boolean> {
    if (!W.isTool("screwdriver")) return super.attackBy(W, user);
    addFingerprint(this, user);
    this.disabled = !this.disabled;
    if (this.disabled) {
      user.visibleMessage(`${escapeHtml(user.name)} has disabled ${escapeHtml(theName(this.name))}!`, `<span class='notice'>You disable the connection to ${escapeHtml(theName(this.name))}.</span>`);
      this.iconState = "migniter-d";
    } else {
      user.visibleMessage(`${escapeHtml(user.name)} has reconnected ${escapeHtml(theName(this.name))}!`, `<span class='notice'>You fix the connection to ${escapeHtml(theName(this.name))}.</span>`);
      this.iconState = this.powered() ? "migniter" : "migniter-p";
    }
    return true;
  }
  override attackAI() {
    if (this.anchored) this.ignite();
    return true;
  }
  ignite() {
    if (!this.powered() || this.disabled || (this.lastSpark && world.time < this.lastSpark + 5000)) return;
    this.lastSpark = world.time;
    world.fx({ kind: "flick", id: this.id, state: "migniter-spark", duration: 500 }, this);
    doSparks(2, true, this);
    this.usePowerOnce(1000);
    const t = this.getTurf();
    if (t) world.events.emit("hotspotExpose", t, 1000, 2500, true);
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
    if (this.isPortable()) this.proximityMonitor = new ProximityMonitor(this, 0);
  }
  proximityMonitor: ProximityMonitor | null = null;
  override destroy() {
    this.proximityMonitor?.destroy();
    this.proximityMonitor = null;
    super.destroy();
  }
  /** portable/HasProximity(): a carbon running past an anchored one, once the bulb has had fifteen seconds */
  override hasProximity(AM: Movable) {
    if (!this.isPortable()) return;
    if (this.lastFlash && world.time < this.lastFlash + 15000) return;
    if (AM instanceof Living && AM.isType("/mob/living/carbon") && AM.moveIntent !== "walk" && this.anchored) this.flash();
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
      if ((await item.useTool(this, user, 3000, 50)) && this.bulb) {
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
          this.powerChange();
          this.proximityMonitor?.setRange(this.range);
        } else {
          user.toChat(`<span class='notice'>${escapeHtml(this.name)} can now be moved.</span>`);
          this.anchored = false;
          this.powerChange();
          this.proximityMonitor?.setRange(0);
        }
        return true;
      }
      if (this.bulb) return user.toChat(`<span class='warning'>Remove a flashbulb from ${escapeHtml(this.name)} first!</span>`), true;
      user.toChat("<span class='notice'>You start unsecuring the flasher frame...</span>");
      if (await item.useTool(this, user, 4000, 50)) {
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
    if (this.bulb.burntOut || (this.lastFlash && world.time < this.lastFlash + 15000)) return false;
    // The bulb can burn out if it's used too often too fast
    if (!this.bulb.flashRecharge(30)) {
      this.powerChange();
      return false;
    }
    this.playSound("sound/weapons/flash.ogg", 100, true);
    world.fx({ kind: "flick", id: this.id, state: `${this.baseState}_flash`, duration: 400 }, this);
    flashLightingFx(this, 3.8, 3, "#ffffff");
    this.lastFlash = world.time;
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
      const f = world.spawn<FlasherFrame>("/obj/item/wallframe/flasher", t);
      transferFingerprints(this, f);
      f.mapId = this.mapId;
      this.playSound("sound/items/deconstruct.ogg", 50, true);
    } else world.spawn("/obj/item/stack/sheet/metal", t, { amount: 2 });
    this.qdel();
  }
}
/** /obj/item/wallframe/flasher: keeps the flasher's channel for where it goes up next */
export class FlasherFrame extends Wallframe {
  override type = "/obj/item/wallframe/flasher";
  mapId: string | number | null = null;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Its channel ID is '${escapeHtml(String(this.mapId ?? ""))}'.</span>`);
    return l;
  }
  override afterAttach(O: Atom) {
    super.afterAttach(O);
    if (O instanceof Flasher) O.mapId = this.mapId;
  }
}
registerType("/obj/item/wallframe/flasher", FlasherFrame);

// ---- brig cell timers (brigdoors.dm) ----
const BRIG_CHARS_PER_LINE = 5;
const BRIG_FONT_COLOR = "#09f";
const MAX_TIMER = 900000;
const PRESET_SHORT = 120000;
const PRESET_MEDIUM = 180000;
const PRESET_LONG = 300000;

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

  /** time_left(), in milliseconds or seconds */
  timeLeft(seconds = false) {
    const left = Math.max(0, this.timerDuration - (this.activationTime ? world.time - this.activationTime : 0));
    return seconds ? left / 1000 : left;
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
    const seconds = Math.floor(timeLeft % 60);
    let flashCharging = false;
    for (const F of this.targets) {
      if (F instanceof Flasher && F.lastFlash && F.lastFlash + 15000 > world.time) {
        flashCharging = true;
        break;
      }
    }
    return { seconds, minutes: Math.floor((timeLeft - seconds) / 60), timing: this.timing, flash_charging: flashCharging };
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
    log(LogCategory.Attack, `${user.userkey} set turret control at ${this.x},${this.y},${this.z} to ${this.enabled ? "on" : "off"}/${this.lethal ? "lethal" : "stun"}`);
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
  breakoutTime = 60000;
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
    recursiveOrganCheck(this);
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
          this.nextBeep = world.time + 5000;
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
      if (!user.isLiterate()) return user.toChat(`<span class='notice'>You scribble illegibly on the side of ${escapeHtml(this.name)}!</span>`), false;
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
  override deconstruct() {
    newStack("/obj/item/stack/sheet/metal", this.loc, 5);
    recursiveOrganCheck(this);
    this.qdel();
  }
  relaymove(user: Mob) {
    if (user.stat || !this.loc?.isTurf()) return;
    if (this.locked) {
      if (this.messageCooldown <= world.time) {
        this.messageCooldown = world.time + 5000;
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s door won't budge!</span>`);
      }
      return;
    }
    this.open();
  }
  containerResist(user: Living) {
    if (!this.locked) return this.open();
    user.visibleMessage("", `<span class='notice'>You lean on the back of ${escapeHtml(this.name)} and start pushing the tray open... (this will take about ${this.breakoutTime / 1000} seconds.)</span>`, "<span class='italics'>You hear a metallic creaking from it.</span>");
    void user.doAfter(this.breakoutTime, this, { needHands: false }).then((ok) => {
      if (!ok || user.stat !== Stat.Conscious || user.loc !== this) return;
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${escapeHtml(this.name)}!</span>`);
      this.open();
    });
  }
  /** open(): the tray and everything on it slide out in front */
  open() {
    recursiveOrganCheck(this);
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
    recursiveOrganCheck(this);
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
      log(LogCategory.Attack, `${user?.userkey ?? "?"} cremated ${m.userkey ?? "npc"}/${m.name}`);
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
    }, 3000);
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

registerType("/obj/structure/tray", Tray);
registerType("/obj/machinery/flasher", Flasher);
registerType("/obj/machinery/door_timer", DoorTimer);
registerType("/obj/machinery/mass_driver", MassDriver);
registerType("/obj/machinery/igniter", Igniter);
registerType("/obj/machinery/sparker", Sparker);
registerType("/obj/machinery/turretid", TurretControl);
registerType("/obj/structure/bodycontainer", BodyContainer);

/** on_log(): a mob logging in or out tells everything that holds it. A body container relights for it */
function onLog(mob: Mob) {
  for (let a = mob.loc; a; a = a.loc) if (a instanceof BodyContainer) a.updateIcon();
}
world.events.on("mobLogin", onLog);
world.events.on("mobLogout", onLog);
