// Doors! Airlocks, firelocks, windoors, blast doors. The most clicked objects in the game
import type { Overlay } from "@vmstation/shared";
import { dirTo } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import type { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { EMAGGED } from "../../engine/obj";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { dmiPath } from "../../engine/iconpaths";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import { prob } from "../util";
import type { UIHost } from "../ui";
import { openUI } from "../ui";
import { airUpdate, airOf } from "../atmos/air";
import { Intent } from "../../engine/mob";
import { Structure, PASSGLASS } from "../objects/structures";

export class Door extends Machinery {
  override type = "/obj/machinery/door";
  override density = true;
  override opacity = true;
  operating = false;
  glass = false;
  welded = false;
  locked = false;
  autoclose = false;
  /** How long until it closes itself (deciseconds) */
  autocloseDelay = 150;
  closingLayer = 3.1;
  openLayer = 2.7;
  /** The door won't close on people */
  safe = true;
  emergency = false;
  heatProof = false;
  /** Stuff like firelocks under airlocks */
  subDoor = false;
  normalspeed = 1;
  /** a firelock or something that says no */
  private closeTimer: NodeJS.Timeout | null = null;

  override initialize() {
    super.initialize();
    if (!this.density) {
      this.layer = this.openLayer;
      this.opacity = false;
    } else this.layer = this.closingLayer;
    if (this.glass) this.opacity = false;
    this.updateIcon();
  }

  get isOpen() {
    return !this.density;
  }

  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    return !this.density;
  }

  /** Do we have power to move */
  hasPower() {
    return !(this.stat & NOPOWER);
  }

  /** Bumped by a mob. Try to open with their access */
  override bumpedBy(thing: Movable) {
    if (this.operating || !this.density) return;
    if (thing instanceof Living) {
      if (Date.now() - ((thing as any).lastBumpedDoor ?? 0) < 500) return;
      (thing as any).lastBumpedDoor = Date.now();
      if (thing.restrained() || thing.incapacitated()) return;
      this.tryOpen(thing);
      return;
    }
    // Bots, thrown id cards () etc
    const anyThing = thing as any;
    if (anyThing.botAccess && this.checkAccessList(anyThing.botAccess)) this.open();
  }

  tryOpen(user: Mob) {
    if (this.allowed(user) || this.emergency) {
      this.open();
      return true;
    }
    this.denied(user);
    return false;
  }

  denied(user: Mob | null) {
    this.playSound((this as any).doorDeni ?? "sound/machines/deniedbeep.ogg", 50, false);
    (this as any).flickDeny?.();
  }

  override attackHand(user: Mob) {
    if (this.operating) return true;
    if (!this.density) {
      if (!this.locked && !this.welded) this.close();
      return true;
    }
    return this.tryOpen(user);
  }

  open(forced = false): boolean {
    if (!this.density || this.operating) return false;
    if (!forced && (this.locked || this.welded || (!this.hasPower() && !forced))) return false;
    this.operating = true;
    this.onOpening();
    this.addTimer(() => {
      this.density = false;
      this.opacity = false;
      this.layer = this.openLayer;
      this.operating = false;
      this.updateIcon();
      airUpdate(this);
      if (this.autoclose) this.scheduleClose();
      world.events.emit("doorOpened", this);
    }, 5 * this.normalspeed);
    return true;
  }

  close(forced = false): boolean {
    if (this.density || this.operating) return false;
    if (!forced && (this.locked || this.welded)) return false;
    const t = this.getTurf();
    if (this.safe && t?.contents.some((c) => c !== this && c.density && (c as any).isMob?.())) {
      this.scheduleClose(60);
      return false;
    }
    this.operating = true;
    this.density = true;
    this.layer = this.closingLayer;
    airUpdate(this);
    this.onClosing();
    this.addTimer(() => {
      if (!this.glass) this.opacity = true;
      this.operating = false;
      this.updateIcon();
      // crush whoevers standing in the way if safeties are off
      if (!this.safe && t) for (const c of t.contents) if (c instanceof Living) this.crush(c);
    }, 5 * this.normalspeed);
    return true;
  }

  crush(m: Living) {
    m.adjustBruteLoss(15);
    m.knockdown(60);
    m.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} closes on ${escapeHtml(m.name)}, crushing them!</span>`);
    m.emote("scream", false);
  }

  scheduleClose(ds = this.autocloseDelay) {
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = this.addTimer(() => {
      this.closeTimer = null;
      if (!this.density) this.close();
    }, ds);
  }

  onOpening() {
    this.updateIcon();
  }
  onClosing() {
    this.updateIcon();
  }

  override exAct(severity: number) {
    if (severity === 1 || (severity === 2 && prob(25))) {
      this.objDestruction("brute");
      return;
    }
    if (prob(80)) doSparks(2, this);
    this.takeDamage(severity === 2 ? 120 : 60, "brute", "bomb");
  }
}

export const AIRLOCK_SECURITY_NONE = 0;

/** airlocks. Access, bolts, wires, emags, crowbars, the full ss13 experience */
export class Airlock extends Door implements UIHost {
  override type = "/obj/machinery/door/airlock";
  override autoclose = true;
  overlaysFile = "icons/obj/doors/airlocks/station/overlays";
  airlockMaterial: string | null = null;
  doorOpen = "sound/machines/airlock.ogg";
  doorClose = "sound/machines/airlockclose.ogg";
  doorDeni = "sound/machines/deniedbeep.ogg";
  boltUp = "sound/machines/boltsup.ogg";
  boltDown = "sound/machines/boltsdown.ogg";
  lights = true;
  /** Electrified for this many seconds. -1 = forever */
  secondsElectrified = 0;
  aiControlDisabled = 0;
  /** Idscan disabled by a hacker = it lets anyone through... no wait, the original made it deny everyone. Hmm, it opens for anyone. Faithful */
  aiDisabledIdScanner = false;
  /** id_tag: what door buttons and access controllers know this airlock by */
  idTag = "";
  /** Visual state for the animation: "closed" | "opening" | "open" | "closing" | "deny" */
  animState = "closed";
  normalIntegrity = 300;
  securityLevel = 0;
  /** The airlock wires (see wires.ts). cut/pulse to hack */
  wiresCut = new Set<string>();
  mainPowerLostUntil = 0;
  backupPowerLostUntil = 0;
  uiKind = "airlock_wires";
  uiSize: [number, number] = [380, 420];

  override initialize() {
    super.initialize();
    // map sets glass airlocks via airlock_material in the original, or glass = TRUE
    if (this.glass && !this.airlockMaterial) this.airlockMaterial = "glass";
    if (this.airlockMaterial === "glass") this.opacity = false;
    this.animState = this.density ? "closed" : "open";
    this.updateIcon();
  }

  override hasPower() {
    const now = Date.now();
    if (this.wiresCut.has("main") && this.wiresCut.has("backup")) return false;
    if (this.mainPowerLostUntil > now && this.backupPowerLostUntil > now) return false;
    return super.hasPower();
  }

  override updateIconState() {
    this.iconState = "";
  }

  override buildOverlays(): Overlay[] {
    this.overlaysFile = dmiPath(this.overlaysFile);
    const st = this.animState;
    const o: Overlay[] = [];
    const frameState = st === "deny" ? "closed" : st;
    o.push({ icon: this.icon, state: frameState, layer: 0.1 });
    const fill = this.airlockMaterial ? { icon: this.overlaysFile, state: `${this.airlockMaterial}_${frameState}` } : { icon: this.icon, state: `fill_${frameState}` };
    if (frameState !== "open") o.push({ ...fill, layer: 0.2 });
    if (this.panelOpen) o.push({ icon: this.overlaysFile, state: `panel_${frameState}${this.securityLevel ? "_protected" : ""}`, layer: 0.3 });
    if (this.welded && (st === "closed" || st === "deny")) o.push({ icon: this.overlaysFile, state: "welded", layer: 0.4 });
    if (this.objIntegrity < this.integrityFailure) o.push({ icon: this.overlaysFile, state: st === "open" ? "sparks_open" : "sparks_broken", layer: 0.5 });
    else if (this.objIntegrity < 0.75 * this.maxIntegrity) o.push({ icon: this.overlaysFile, state: st === "open" ? "sparks_open" : "sparks_damaged", layer: 0.5 });
    if (this.lights && this.hasPower()) {
      if (st === "deny") o.push({ icon: this.overlaysFile, state: "lights_denied", layer: 0.6, plane: 16 });
      else if (st === "opening") o.push({ icon: this.overlaysFile, state: "lights_opening", layer: 0.6, plane: 16 });
      else if (st === "closing") o.push({ icon: this.overlaysFile, state: "lights_closing", layer: 0.6, plane: 16 });
      else if (st === "closed" && this.locked) o.push({ icon: this.overlaysFile, state: "lights_bolts", layer: 0.6, plane: 16 });
      else if (st === "closed" && this.emergency) o.push({ icon: this.overlaysFile, state: "lights_emergency", layer: 0.6, plane: 16 });
    }
    return o;
  }

  setAnim(state: string, then?: string, ds = 5) {
    this.animState = state;
    this.updateIcon();
    if (then) this.addTimer(() => {
      if (this.animState === state) {
        this.animState = then;
        this.updateIcon();
      }
    }, ds);
  }

  override onOpening() {
    this.playSound(this.doorOpen, 30, true);
    this.setAnim("opening", "open");
  }
  override onClosing() {
    this.playSound(this.doorClose, 30, true);
    this.setAnim("closing", "closed");
  }
  flickDeny() {
    if (this.hasPower() && this.animState === "closed") this.setAnim("deny", "closed", 6);
  }

  override allowed(user: Mob | null) {
    if (this.aiDisabledIdScanner) return true; // The idscan wire is cut, so it doesn't check. Classic hack
    // unrestricted side: anyone coming from this side gets through (maint doors into hallways etc)
    if (user && this.unresSides && this.hasPower() && (dirTo(this.x, this.y, user.x, user.y) & this.unresSides)) return true;
    return super.allowed(user);
  }

  // ---- mapping helper stuff (cycling airlocks, unrestricted sides, abandoned maint doors) ----
  /** set by the cyclelink helper: the direction our partner door is in */
  cyclelinkeddir = 0;
  cycleLinked: Airlock | null = null;
  /** Bitflag of sides anyone can open the door from */
  unresSides = 0;
  /** Original cyclelinkairlock(): walk in our cyclelink dir until we find a door that points back at us */
  linkCycle() {
    if (this.cycleLinked?.cycleLinked === this) this.cycleLinked.cycleLinked = null;
    this.cycleLinked = null;
    if (!this.cyclelinkeddir) return;
    let t = this.getTurf();
    for (let i = 0; i < 7 && t; i++) {
      t = t.getStep(this.cyclelinkeddir);
      const d = t?.contents.find((c): c is Airlock => c instanceof Airlock);
      if (d && d.cyclelinkeddir === dirTo(d.x, d.y, this.x, this.y)) {
        this.cycleLinked = d;
        d.cycleLinked = this;
        return;
      }
    }
  }
  /** Original abandoned var: maint doors that rolled badly at roundstart. Walled over, bolted, welded, or just open */
  makeAbandoned() {
    const r = 1 + Math.floor(Math.random() * 100);
    if (r <= 9) {
      const t = this.getTurf();
      this.qdel();
      t?.changeTurf("/turf/closed/wall");
      return;
    }
    if (r <= 11) {
      this.lights = false;
      this.locked = true;
    } else if (r <= 15) this.locked = true;
    else if (r <= 23) this.welded = true;
    else if (r <= 30) this.panelOpen = true;
    this.updateIcon();
  }

  override tryOpen(user: Mob) {
    if (this.isElectrified() && user instanceof Living && this.shock(user, 100)) return false;
    if (this.locked || this.welded || !this.hasPower()) {
      if (this.locked && this.hasPower()) this.playSound("sound/machines/boltsup.ogg", 0);
      return false;
    }
    const opened = super.tryOpen(user);
    // Cycling airlock: opening this one shuts its partner, so you don't vent the hallway
    const other = this.cycleLinked;
    if (opened && other && !other.destroyed && !other.emergency && !this.emergency && !other.density && !other.locked) this.addTimer(() => other.close(), 2);
    return opened;
  }

  override attackHand(user: Mob) {
    if (this.isElectrified() && user instanceof Living && this.shock(user, 100)) return true;
    if (this.panelOpen && user.intent !== Intent.Harm) {
      openUI(user, this);
      return true;
    }
    return super.attackHand(user);
  }

  isElectrified() {
    return this.secondsElectrified !== 0 && this.hasPower();
  }

  shock(user: Living, chance: number): boolean {
    if (!this.hasPower() || !prob(chance)) return false;
    if ((user as any).slots?.gloves?.siemensCoefficient === 0) return false;
    doSparks(5, this);
    user.adjustFireLoss(20);
    user.knockdown(60);
    user.jitteriness += 10;
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} was shocked by ${escapeHtml(this.name)}!</span>`, "<span class='userdanger'>You feel a powerful shock course through your body!</span>", undefined, user);
    log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} got shocked by an electrified airlock at ${this.x},${this.y}`);
    return true;
  }

  bolt() {
    if (this.locked) return;
    this.locked = true;
    this.playSound(this.boltDown, 30, false);
    this.updateIcon();
  }
  unbolt() {
    if (!this.locked) return;
    this.locked = false;
    this.playSound(this.boltUp, 30, false);
    this.updateIcon();
  }

  override close(forced = false) {
    if (this.locked && !forced) return false;
    return super.close(forced);
  }

  /** Crowbar: pry open unpowered doors (or any door with a jaws of life) */
  async crowbarAct(user: Mob, tool: Item) {
    if (this.panelOpen && (this.stat & BROKEN)) return false;
    if (this.locked || this.welded) {
      user.toChat(`<span class='warning'>The airlock's ${this.welded ? "welded shut" : "bolts are down"}, it won't budge!</span>`);
      return true;
    }
    const forcing = (tool as any).forceOpenDoors as boolean | undefined;
    if (this.hasPower() && !forcing) {
      user.toChat("<span class='warning'>The airlock's motors resist your efforts to force it!</span>");
      return true;
    }
    if (this.operating) return true;
    if (forcing && this.hasPower()) {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} starts forcing ${escapeHtml(this.name)} open!</span>`);
      this.playSound("sound/machines/airlock_alien_prying.ogg", 100, true);
      if (!(await user.doAfter(50, this))) return true;
    }
    this.playSound("sound/machines/airlockforced.ogg", 30, true);
    if (this.density) this.open(true);
    else this.close(true);
    return true;
  }

  async welderAct(user: Mob, tool: Item) {
    if (this.operating || !this.density || !(tool as any).isOn?.()) return false;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} is ${this.welded ? "unwelding" : "welding"} the airlock.</span>`);
    if (!(await tool.useTool(this, user, 40, 50)) || !this.density) return true;
    this.welded = !this.welded;
    log(LogCategory.Game, `${user.ckey} ${this.welded ? "welded" : "unwelded"} airlock ${this.name} at ${this.x},${this.y}`);
    this.updateIcon();
    return true;
  }

  override screwdriverAct(user: Mob, tool: Item) {
    this.panelOpen = !this.panelOpen;
    tool.playSound("sound/items/screwdriver.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance panel of the airlock.</span>`);
    this.updateIcon();
    return true;
  }

  override emagAct(user: Mob | null) {
    if (this.operating || !this.density || !this.hasPower() || this.emagged) return false;
    this.operating = true;
    this.setAnim("deny");
    this.playSound("sound/machines/airlockforced.ogg", 30, true);
    this.addTimer(() => {
      this.operating = false;
      this.objFlags |= EMAGGED;
      this.locked = false;
      this.open(true);
      this.lights = false;
      // Emag fries the board so it stays open. That's how emags have always worked
      this.mainPowerLostUntil = this.backupPowerLostUntil = Date.now() + 999_999_999;
      this.updateIcon();
    }, 6);
    return true;
  }

  // ---- wires window (hacking) ----
  static WIRES = ["main", "backup", "bolts", "idscan", "ai", "shock", "safety", "timing", "lights", "open"];
  /** signalers clipped onto wires (wire -> signaler). a signal pulses that wire. Classic door prank */
  signalers = new Map<string, Item>();
  wireColors(): string[] {
    // Each door gets a shuffled colour order seeded off its id so you have to actually figure it out
    const colors = ["red", "blue", "green", "yellow", "orange", "brown", "gold", "gray", "cyan", "navy", "purple", "pink"];
    let seed = this.id * 9301 + 49297;
    const out = [...colors];
    for (let i = out.length - 1; i > 0; i--) {
      seed = (seed * 9301 + 49297) % 233280;
      const j = Math.floor((seed / 233280) * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out.slice(0, Airlock.WIRES.length);
  }
  uiData(user: Mob) {
    const colors = this.wireColors();
    return {
      wires: Airlock.WIRES.map((w, i) => ({ color: colors[i], cut: this.wiresCut.has(w), signaler: this.signalers.has(w) })),
      status: [
        `The door bolts ${this.locked ? "have fallen!" : "look up."}`,
        `The test light is ${this.hasPower() ? "on" : "off"}.`,
        `The AI connection light is ${this.aiControlDisabled ? "off" : "on"}.`,
        `The check wiring light is ${this.safe ? "off" : "on"}.`,
        `The timer is powered ${this.autoclose ? "on" : "off"}.`,
        `The speed light is ${this.normalspeed ? "on" : "off"}.`,
      ],
    };
  }
  uiCanUse(user: Mob) {
    return this.panelOpen && user.adjacent(this) && !user.incapacitated();
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const colors = this.wireColors();
    const idx = colors.indexOf(String(params.color));
    if (idx < 0) return false;
    const wire = Airlock.WIRES[idx];
    const held = user.getActiveHeld();
    if (action === "cut") {
      if (!held?.isTool("wirecutter")) {
        user.toChat("<span class='warning'>You need wirecutters!</span>");
        return false;
      }
      held.playSound("sound/items/wirecutter.ogg", 20, true);
      if (this.wiresCut.has(wire)) {
        this.wiresCut.delete(wire);
        this.onWireMend(wire);
      } else {
        this.wiresCut.add(wire);
        this.onWireCut(wire, user);
      }
    } else if (action === "attach") {
      const sig = this.signalers.get(wire);
      if (sig) {
        this.signalers.delete(wire);
        sig.forceMove(this.getTurf());
        user.putInHand(sig, user.activeHand);
        user.toChat(`<span class='notice'>You detach ${escapeHtml(sig.name)} from the wire.</span>`);
      } else if (held?.isType("/obj/item/assembly/signaler") && user.transferItemTo(held, this)) {
        this.signalers.set(wire, held);
        user.toChat(`<span class='notice'>You attach ${escapeHtml(held.name)} to the wire.</span>`);
      } else user.toChat("<span class='warning'>You need a signaler to attach!</span>");
    } else if (action === "pulse") {
      if (!held?.isTool("multitool")) {
        user.toChat("<span class='warning'>You need a multitool!</span>");
        return false;
      }
      held.playSound("sound/weapons/empty.ogg", 20, true);
      this.onWirePulse(wire, user);
    }
    this.updateIcon();
    return true;
  }
  onWireCut(w: string, user: Mob) {
    log(LogCategory.Game, `${user.ckey} cut airlock wire ${w} at ${this.x},${this.y}`);
    switch (w) {
      case "main": this.mainPowerLostUntil = Date.now() + 999_999_999; if (user instanceof Living) this.shock(user, 50); break;
      case "backup": this.backupPowerLostUntil = Date.now() + 999_999_999; break;
      case "bolts": this.bolt(); break;
      case "idscan": this.aiDisabledIdScanner = true; break;
      case "ai": this.aiControlDisabled = 1; break;
      case "shock": this.secondsElectrified = -1; log(LogCategory.Game, `${user.ckey} electrified airlock at ${this.x},${this.y}`); break;
      case "safety": this.safe = false; break;
      case "timing": this.normalspeed = 0.5; break;
      case "lights": this.lights = false; break;
    }
  }
  onWireMend(w: string) {
    switch (w) {
      case "main": this.mainPowerLostUntil = 0; break;
      case "backup": this.backupPowerLostUntil = 0; break;
      case "idscan": this.aiDisabledIdScanner = false; break;
      case "ai": this.aiControlDisabled = 0; break;
      case "shock": this.secondsElectrified = 0; break;
      case "safety": this.safe = true; break;
      case "timing": this.normalspeed = 1; break;
      case "lights": this.lights = true; break;
    }
  }
  onWirePulse(w: string, user: Mob | null) {
    switch (w) {
      case "main": this.mainPowerLostUntil = Date.now() + 60_000; break;
      case "backup": this.backupPowerLostUntil = Date.now() + 60_000; break;
      case "bolts": this.locked ? this.unbolt() : this.bolt(); break;
      case "idscan": this.flickDeny(); break;
      case "shock": this.secondsElectrified = 30; this.addTimer(() => { if (this.secondsElectrified === 30) this.secondsElectrified = 0; }, 300); break;
      case "safety": this.safe = !this.safe; break;
      case "timing": this.autoclose = !this.autoclose; if (this.autoclose && !this.density) this.scheduleClose(); break;
      case "lights": this.lights = !this.lights; break;
      case "ai": this.aiControlDisabled = this.aiControlDisabled ? 0 : 1; break;
      case "open":
        // Original WIRE_OPEN: needs power and no bolts. Don't make the AI sad
        if (!this.hasPower() || this.locked || this.wiresCut.has("open")) break;
        if (this.density) this.open();
        else this.close();
        break;
    }
    void user;
  }
  /** An attached signaler went off */
  assemblyPulsed(sig: Item) {
    for (const [w, s] of this.signalers) if (s === sig && !this.wiresCut.has(w)) this.onWirePulse(w, null);
    this.updateIcon();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.panelOpen) l.push("<span class='notice'>Its maintenance panel is open. You could poke at the wires.</span>");
    if (this.welded) l.push("<span class='notice'>It's welded shut.</span>");
    return l;
  }
}

/** firelock_frame construction steps */
export const CONSTRUCTION_COMPLETE = 0;
export const CONSTRUCTION_PANEL_OPEN = 1;
export const CONSTRUCTION_WIRES_EXPOSED = 2;
export const CONSTRUCTION_GUTTED = 3;
export const CONSTRUCTION_NOCIRCUIT = 4;
export const FIREDOOR_OPEN = 1;
export const FIREDOOR_CLOSED = 2;

type FireArea = import("../../engine/area").Area & { firedoors?: Set<Firedoor>; fireAlarm: boolean };

/** firedoor.dm: firelocks. Their area's fire alarm shuts them; crowbars pry them, welders seal them */
export class Firedoor extends Door {
  override type = "/obj/machinery/door/firedoor";
  override density = false;
  override opacity = false;
  override openLayer = 2.6;
  override closingLayer = 3.11;
  override safe = false;
  override autoclose = false;
  override glass = true;
  override heatProof = true;
  override subDoor = true;
  /** What to do once the current open/close finishes (or power comes back) */
  nextstate: number | null = null;
  boltslocked = true;
  /** Our area and the open areas next to us: their fire alarms move us */
  affectingAreas = new Set<FireArea>();
  assemblytype = "/obj/structure/firelock_frame";

  override initialize() {
    super.initialize();
    this.calculateAffectingAreas();
    // Mapped neighbours may not be loaded yet
    this.addTimer(() => this.calculateAffectingAreas(), 0);
  }

  calculateAffectingAreas() {
    this.removeFromAreas();
    const t = this.getTurf();
    if (!t) return;
    // get_adjacent_open_areas(src) | get_area(src)
    for (const d of [1, 2, 4, 8]) {
      const n = t.getStep(d);
      if (n && !n.density && n.area) this.affectingAreas.add(n.area as FireArea);
    }
    if (t.area) this.affectingAreas.add(t.area as FireArea);
    for (const a of this.affectingAreas) (a.firedoors ??= new Set()).add(this);
  }
  removeFromAreas() {
    for (const a of this.affectingAreas) a.firedoors?.delete(this);
    this.affectingAreas.clear();
  }
  override destroy() {
    this.removeFromAreas();
    super.destroy();
  }

  override examine(user: Mob) {
    const l = Machinery.prototype.examine.call(this, user);
    if (!this.density) l.push("<span class='notice'>It is open, but could be <b>pried</b> closed.</span>");
    else if (!this.welded) l.push("<span class='notice'>It is closed, but could be <i>pried</i> open. Deconstruction would require it to be <b>welded</b> shut.</span>");
    else if (this.boltslocked) l.push("<span class='notice'>It is <i>welded</i> shut. The floor bolts have been locked by <b>screws</b>.</span>");
    else l.push("<span class='notice'>The bolt locks have been <i>unscrewed</i>, but the bolts themselves are still <b>wrenched</b> to the floor.</span>");
    return l;
  }

  override updateIconState() {
    this.iconState = this.density ? "door_closed" : "door_open";
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.welded && !this.operating) o.push({ icon: this.icon, state: this.density ? "welded" : "welded_open", layer: 0.1 });
    return o;
  }

  override onOpening() {
    this.iconState = "door_opening";
  }
  override onClosing() {
    this.iconState = "door_closing";
  }

  /** Bumped: firelocks never open for people walking into them */
  override bumpedBy() {}

  override powerChange() {
    super.powerChange();
    if (!(this.stat & NOPOWER)) this.latetoggle();
  }

  override attackHand(user: Mob) {
    if (this.operating || !this.density) return false;
    user.changeNextMove(8);
    user.visibleMessage(`${escapeHtml(user.name)} bangs on ${escapeHtml(this.name)}.`, `You bang on ${escapeHtml(this.name)}.`);
    this.playSound("sound/effects/glassknock.ogg", 10, false);
    return true;
  }

  override attackAI(user: Mob) {
    if (this.welded || this.operating || this.stat & NOPOWER) return true;
    if (this.density) this.open();
    else this.close();
    return true;
  }

  /** Aliens force them open */
  attackAlien(user: Mob) {
    if (this.welded) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} refuses to budge!</span>`);
      return true;
    }
    this.open();
    return true;
  }

  crowbarAct(user: Mob, tool: Item) {
    if (this.welded || this.operating) return true;
    if (this.density) this.open();
    else this.close();
    return true;
  }

  async welderAct(user: Mob, tool: Item) {
    if (this.operating) return true;
    if (!(tool as Item & { isOn?: () => boolean }).isOn?.()) return false;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts ${this.welded ? "unwelding" : "welding"} ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You start welding ${escapeHtml(this.name)}.</span>`);
    if (!(await tool.useTool(this, user, 40, 50))) return true;
    this.welded = !this.welded;
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} ${this.welded ? "welds" : "unwelds"} ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You ${this.welded ? "weld" : "unweld"} ${escapeHtml(this.name)}.</span>`);
    log(LogCategory.Game, `${user.ckey} ${this.welded ? "welded" : "unwelded"} firelock at ${this.x},${this.y}`);
    this.updateIcon();
    return true;
  }

  override screwdriverAct(user: Mob, tool: Item) {
    if (this.operating || !this.welded) return false;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.boltslocked ? "unlocks" : "locks"} ${escapeHtml(this.name)}'s bolts.</span>`, `<span class='notice'>You ${this.boltslocked ? "unlock" : "lock"} ${escapeHtml(this.name)}'s floor bolts.</span>`);
    tool.playSound("sound/items/screwdriver.ogg", 50, true);
    this.boltslocked = !this.boltslocked;
    return true;
  }

  async wrenchAct(user: Mob, tool: Item) {
    if (this.operating || !this.welded) return false;
    if (this.boltslocked) {
      user.toChat("<span class='notice'>There are screws locking the bolts in place!</span>");
      return true;
    }
    tool.playSound("sound/items/ratchet.ogg", 50, true);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts undoing ${escapeHtml(this.name)}'s bolts...</span>`, `<span class='notice'>You start unfastening ${escapeHtml(this.name)}'s floor bolts...</span>`);
    if (!(await tool.useTool(this, user, 50)) || this.destroyed) return true;
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} unfastens ${escapeHtml(this.name)}'s bolts.</span>`, `<span class='notice'>You undo ${escapeHtml(this.name)}'s floor bolts.</span>`);
    this.deconstruct(true);
    return true;
  }

  override deconstruct(disassembled = true) {
    const t = this.getTurf();
    if (t) {
      const f = world.spawn<FirelockFrame>(this.assemblytype, t);
      f.constructionStep = disassembled ? CONSTRUCTION_PANEL_OPEN : CONSTRUCTION_WIRES_EXPOSED;
      if (!disassembled) f.objIntegrity = f.maxIntegrity * 0.5;
      f.updateIcon();
    }
    this.qdel();
  }

  override open(forced = false) {
    const r = super.open(true);
    this.addTimer(() => this.latetoggle(), 5 * this.normalspeed + 1);
    return r;
  }
  override close(forced = false) {
    const r = super.close(true);
    this.addTimer(() => this.latetoggle(), 5 * this.normalspeed + 1);
    return r;
  }

  latetoggle() {
    if (this.operating || this.stat & NOPOWER || !this.nextstate) return;
    const next = this.nextstate;
    this.nextstate = null;
    if (next === FIREDOOR_OPEN) this.open();
    else this.close();
  }

  /** Old name, kept for callers: the area wants us shut */
  emergencyClose() {
    if (!this.density) this.close();
  }
}

/** Edge firelocks: they block one side of the tile, like windoors */
export class BorderFiredoor extends Firedoor {
  override type = "/obj/machinery/door/firedoor/border_only";
  override flagsBorder = true;
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover.passFlags & PASSGLASS) return true;
    const here = this.getTurf();
    if (!here || !from) return true;
    // CanPass gets the turf the mover is leaving from here; the border faces dir
    if (dirTo(here.x, here.y, from.x, from.y) === this.dir) return !this.density;
    return true;
  }
  override checkExit(mover: Movable, target: Turf) {
    if (mover.passFlags & PASSGLASS) return true;
    const here = this.getTurf();
    if (!here) return true;
    if (dirTo(here.x, here.y, target.x, target.y) === this.dir) return !this.density;
    return true;
  }
}

/** The firelock frame, built up into a firelock (or a heavy one with plasteel) */
export class FirelockFrame extends Structure {
  override type = "/obj/structure/firelock_frame";
  constructionStep = CONSTRUCTION_NOCIRCUIT;
  reinforced = false;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/firelock_frame/heavy")) this.reinforced = true;
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `frame${this.constructionStep}`;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    switch (this.constructionStep) {
      case CONSTRUCTION_PANEL_OPEN:
        l.push("<span class='notice'>It is <i>unbolted</i> from the floor. A small <b>loosely connected</b> metal plate is covering the wires.</span>");
        if (!this.reinforced) l.push("<span class='notice'>It could be reinforced with plasteel.</span>");
        break;
      case CONSTRUCTION_WIRES_EXPOSED:
        l.push("<span class='notice'>The maintenance plate has been <i>pried away</i>, and <b>wires</b> are trailing.</span>");
        break;
      case CONSTRUCTION_GUTTED:
        l.push("<span class='notice'>The maintenance panel is missing <i>wires</i> and the circuit board is <b>loosely connected</b>.</span>");
        break;
      case CONSTRUCTION_NOCIRCUIT:
        l.push("<span class='notice'>There are no <i>firelock electronics</i> in the frame. The frame could be <b>cut</b> apart.</span>");
        break;
    }
    return l;
  }

  override async attackBy(c: Item, user: Mob) {
    const me = escapeHtml(this.name), who = escapeHtml(user.name);
    const step = this.constructionStep;
    const stack = c as Item & { amount: number; use(n: number): boolean };
    switch (step) {
      case CONSTRUCTION_PANEL_OPEN:
        if (c.isTool("crowbar")) {
          user.visibleMessage(`<span class='notice'>${who} starts prying something out from ${me}...</span>`, "<span class='notice'>You begin prying out the wire cover...</span>");
          if (!(await c.useTool(this, user, 50)) || this.constructionStep !== step) return true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          user.visibleMessage(`<span class='notice'>${who} pries out a metal plate from ${me}, exposing the wires.</span>`, `<span class='notice'>You remove the cover plate from ${me}, exposing the wires.</span>`);
          this.constructionStep = CONSTRUCTION_WIRES_EXPOSED;
          this.updateIcon();
          return true;
        }
        if (c.isTool("wrench")) {
          const hasLock = () => !!this.getTurf()?.contents.some((x) => x instanceof Firedoor);
          if (hasLock()) return user.toChat("<span class='warning'>There's already a firelock there.</span>"), true;
          user.visibleMessage(`<span class='notice'>${who} starts bolting down ${me}...</span>`, `<span class='notice'>You begin bolting ${me}...</span>`);
          if (!(await c.useTool(this, user, 30)) || hasLock() || this.destroyed) return true;
          user.visibleMessage(`<span class='notice'>${who} finishes the firelock.</span>`, "<span class='notice'>You finish the firelock.</span>");
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          world.spawn(this.reinforced ? "/obj/machinery/door/firedoor/heavy" : "/obj/machinery/door/firedoor", this.getTurf()!);
          this.qdel();
          return true;
        }
        if (c.isType("/obj/item/stack/sheet/plasteel")) {
          if (this.reinforced) return user.toChat(`<span class='warning'>${me} is already reinforced.</span>`), true;
          if (stack.amount < 2) return user.toChat(`<span class='warning'>You need more plasteel to reinforce ${me}.</span>`), true;
          user.visibleMessage(`<span class='notice'>${who} begins reinforcing ${me}...</span>`, `<span class='notice'>You begin reinforcing ${me}...</span>`);
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          if (!(await user.doAfter(60, this)) || this.constructionStep !== step || this.reinforced || stack.amount < 2) return true;
          user.visibleMessage(`<span class='notice'>${who} reinforces ${me}.</span>`, `<span class='notice'>You reinforce ${me}.</span>`);
          stack.use(2);
          this.reinforced = true;
          return true;
        }
        break;
      case CONSTRUCTION_WIRES_EXPOSED:
        if (c.isTool("wirecutter")) {
          user.visibleMessage(`<span class='notice'>${who} starts cutting the wires from ${me}...</span>`, `<span class='notice'>You begin removing ${me}'s wires...</span>`);
          if (!(await c.useTool(this, user, 60)) || this.constructionStep !== step) return true;
          user.visibleMessage(`<span class='notice'>${who} removes the wires from ${me}.</span>`, `<span class='notice'>You remove the wiring from ${me}, exposing the circuit board.</span>`);
          world.spawn("/obj/item/stack/cable_coil", this.getTurf()!, { amount: 5 });
          this.constructionStep = CONSTRUCTION_GUTTED;
          this.updateIcon();
          return true;
        }
        if (c.isTool("crowbar")) {
          user.visibleMessage(`<span class='notice'>${who} starts prying a metal plate into ${me}...</span>`, `<span class='notice'>You begin prying the cover plate back onto ${me}...</span>`);
          if (!(await c.useTool(this, user, 80)) || this.constructionStep !== step) return true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          user.visibleMessage(`<span class='notice'>${who} pries the metal plate into ${me}.</span>`, `<span class='notice'>You pry ${me}'s cover plate into place, hiding the wires.</span>`);
          this.constructionStep = CONSTRUCTION_PANEL_OPEN;
          this.updateIcon();
          return true;
        }
        break;
      case CONSTRUCTION_GUTTED:
        if (c.isTool("crowbar")) {
          user.visibleMessage(`<span class='notice'>${who} begins removing the circuit board from ${me}...</span>`, `<span class='notice'>You begin prying out the circuit board from ${me}...</span>`);
          if (!(await c.useTool(this, user, 50)) || this.constructionStep !== step) return true;
          user.visibleMessage(`<span class='notice'>${who} removes ${me}'s circuit board.</span>`, `<span class='notice'>You remove the circuit board from ${me}.</span>`);
          world.spawn("/obj/item/electronics/firelock", this.getTurf()!);
          this.constructionStep = CONSTRUCTION_NOCIRCUIT;
          this.updateIcon();
          return true;
        }
        if (c.isType("/obj/item/stack/cable_coil")) {
          if (stack.amount < 5) return user.toChat(`<span class='warning'>You need more wires to add wiring to ${me}.</span>`), true;
          user.visibleMessage(`<span class='notice'>${who} begins wiring ${me}...</span>`, `<span class='notice'>You begin adding wires to ${me}...</span>`);
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          if (!(await user.doAfter(60, this)) || this.constructionStep !== step || stack.amount < 5) return true;
          user.visibleMessage(`<span class='notice'>${who} adds wires to ${me}.</span>`, `<span class='notice'>You wire ${me}.</span>`);
          stack.use(5);
          this.constructionStep = CONSTRUCTION_WIRES_EXPOSED;
          this.updateIcon();
          return true;
        }
        break;
      case CONSTRUCTION_NOCIRCUIT:
        if (c.isTool("welder")) {
          if (!(c as Item & { isOn?: () => boolean }).isOn?.()) return false;
          user.visibleMessage(`<span class='notice'>${who} begins cutting apart ${me}'s frame...</span>`, `<span class='notice'>You begin slicing ${me} apart...</span>`);
          if (!(await c.useTool(this, user, 40, 50)) || this.constructionStep !== step) return true;
          user.visibleMessage(`<span class='notice'>${who} cuts apart ${me}!</span>`, `<span class='notice'>You cut ${me} into metal.</span>`);
          const t = this.getTurf()!;
          world.spawn("/obj/item/stack/sheet/metal", t, { amount: 3 });
          if (this.reinforced) world.spawn("/obj/item/stack/sheet/plasteel", t, { amount: 2 });
          this.qdel();
          return true;
        }
        if (c.isType("/obj/item/electronics/firelock")) {
          user.visibleMessage(`<span class='notice'>${who} starts adding ${escapeHtml(c.name)} to ${me}...</span>`, `<span class='notice'>You begin adding a circuit board to ${me}...</span>`);
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          if (!(await user.doAfter(40, this)) || this.constructionStep !== step) return true;
          user.unequip(c, true);
          c.qdel();
          user.visibleMessage(`<span class='notice'>${who} adds a circuit to ${me}.</span>`, `<span class='notice'>You insert and secure ${escapeHtml(c.name)}.</span>`);
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          this.constructionStep = CONSTRUCTION_GUTTED;
          this.updateIcon();
          return true;
        }
        break;
    }
    return super.attackBy(c, user);
  }
}

/** Windoors: directional glass doors, the bane of every assistant */
export class Windoor extends Door {
  override type = "/obj/machinery/door/window";
  override flagsBorder = true;
  override glass = true;
  override opacity = false;
  override autoclose = true;
  baseState = "left";

  override updateIconState() {
    this.iconState = this.density ? this.baseState : `${this.baseState}open`;
  }

  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (!this.density) return true;
    const here = this.getTurf();
    if (!here || !from) return true;
    return dirTo(here.x, here.y, from.x, from.y) !== this.dir;
  }
  override checkExit(mover: Movable, target: Turf) {
    if (!this.density) return true;
    const here = this.getTurf();
    if (!here) return true;
    return dirTo(here.x, here.y, target.x, target.y) !== this.dir;
  }
  override onOpening() {
    this.playSound("sound/machines/windowdoor.ogg", 100, true);
    this.iconState = `${this.baseState}opening`;
  }
  override onClosing() {
    this.playSound("sound/machines/windowdoor.ogg", 100, true);
    this.iconState = `${this.baseState}closing`;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged || !this.density) return false;
    this.objFlags |= EMAGGED;
    this.open(true);
    this.autoclose = false;
    doSparks(3, this);
    return true;
  }
}

/** Blast doors and shutters. Controlled by buttons with matching ids */
export class PodDoor extends Door {
  override type = "/obj/machinery/door/poddoor";
  override autoclose = false;
  override safe = false;
  override bumpedBy() {}
  override attackHand() {
    return false;
  }
  override updateIconState() {
    this.iconState = this.density ? "closed" : "open";
  }
  override onOpening() {
    this.iconState = "opening";
    this.playSound("sound/machines/blastdoor.ogg", 30, true);
  }
  override onClosing() {
    this.iconState = "closing";
    this.playSound("sound/machines/blastdoor.ogg", 30, true);
  }
  override open(forced = false) {
    return super.open(true);
  }
}

registerType("/obj/machinery/door", Door);
registerType("/obj/machinery/door/airlock", Airlock);
registerType("/obj/machinery/door/firedoor", Firedoor);
registerType("/obj/machinery/door/firedoor/border_only", BorderFiredoor);
registerType("/obj/structure/firelock_frame", FirelockFrame);
registerType("/obj/machinery/door/window", Windoor);
registerType("/obj/machinery/door/poddoor", PodDoor);
