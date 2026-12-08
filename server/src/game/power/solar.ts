// Solars (modules/power/solar.dm, tracker.dm, controllers/subsystem/sun.dm). The sun circles the station at a
// random rate and direction. Panels only make power when a solar control console on their powernet has picked
// them up, and then by how squarely they face the sun (cos² of the angle) and whether anything solid is between
// them and it. The console turns them by hand, rotates them at a set rate, or follows a tracker.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Master, Subsystem } from "../../controllers/master";
import { PowerMachine } from "./power";
import { BROKEN, NOPOWER } from "../machinery/machinery";
import { deconstructComputer } from "../machinery/construction";
import type { UIHost } from "../ui";
import { prob, rand } from "../util";

const e = escapeHtml;
const SOLAR_MAX_DIST = 40;
const SOLARGENRATE = 1500;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const sin = (deg: number) => Math.sin((deg * Math.PI) / 180);
const cos = (deg: number) => Math.cos((deg * Math.PI) / 180);

/** angle2dir() */
export function angle2dir(degree: number) {
  degree = ((degree % 360) + 360) % 360;
  const dirs = [1, 5, 4, 6, 2, 10, 8, 9];
  return dirs[Math.round(degree / 45) % 8];
}
/** angle2text() */
function angle2text(degree: number) {
  return ({ 1: "NORTH", 2: "SOUTH", 4: "EAST", 8: "WEST", 5: "NORTHEAST", 6: "SOUTHEAST", 9: "NORTHWEST", 10: "SOUTHWEST" } as Record<number, string>)[angle2dir(degree)];
}

/** SSsun: once a game minute the sun moves on, and the consoles turn their panels */
class SunSubsystem extends Subsystem {
  override name = "sun";
  override wait = 600;
  angle = rand(0, 360);
  rate = (rand(50, 200) / 100) * (prob(50) ? -1 : 1);
  dx = 0;
  dy = 0;
  solars = new Set<SolarControl>();
  constructor() {
    super();
    this.computeSteps();
  }
  computeSteps() {
    const s = sin(this.angle), c = cos(this.angle);
    if (Math.abs(s) < Math.abs(c)) {
      this.dx = s / Math.abs(c);
      this.dy = c / Math.abs(c);
    } else {
      this.dx = s / Math.abs(s);
      this.dy = c / Math.abs(s);
    }
  }
  override fire() {
    this.angle = (360 + this.angle + this.rate * 6) % 360;
    this.computeSteps();
    for (const sc of [...this.solars]) {
      if (!sc.powernet || sc.destroyed) {
        this.solars.delete(sc);
        continue;
      }
      sc.update();
    }
  }
}
export const SSsun = Master.add(new SunSubsystem());

export class SolarPanel extends PowerMachine {
  override type = "/obj/machinery/power/solar";
  obscured = false;
  sunfrac = 0;
  /** the angle it faces */
  adir = 180;
  control: SolarControl | null = null;
  glassType = "/obj/item/stack/sheet/glass";

  override initialize() {
    super.initialize();
    this.usePower = 0;
    this.icon = "goon/icons/obj/power";
    this.iconState = "sp_base";
    this.updateIcon();
    this.connectToNetwork();
  }
  override shouldHaveNode() {
    return true;
  }
  /** Built from an assembly: reinforced glass doubles its integrity */
  make(glassType: string) {
    this.glassType = glassType;
    if (glassType === "/obj/item/stack/sheet/rglass") {
      this.maxIntegrity *= 2;
      this.objIntegrity = this.maxIntegrity;
    }
  }
  setControl(sc: SolarControl) {
    if (dist(this, sc) > SOLAR_MAX_DIST) return false;
    this.control = sc;
    sc.connectedPanels.add(this);
    return true;
  }
  unsetControl() {
    this.control?.connectedPanels.delete(this);
    this.control = null;
  }
  override destroy() {
    this.unsetControl();
    super.destroy();
  }
  override buildOverlays(): Overlay[] {
    return [{ icon: this.icon, state: this.stat & BROKEN ? "solar_panel-b" : "solar_panel", layer: 0.1 }];
  }
  /** update_solar_exposure() */
  updateSolarExposure() {
    if (this.obscured) return void (this.sunfrac = 0);
    const pAngle = Math.min(Math.abs(this.adir - SSsun.angle), 360 - Math.abs(this.adir - SSsun.angle));
    this.sunfrac = pAngle > 90 ? 0 : cos(pAngle) ** 2;
  }
  /** occlusion(): trace towards the sun; anything solid in the first 20 tiles shades us */
  occlusion() {
    let ax = this.x, ay = this.y;
    const lvl = world.level(this.z);
    for (let i = 1; i <= 20; i++) {
      ax += SSsun.dx;
      ay += SSsun.dy;
      const t = world.turfAt(Math.round(ax), Math.round(ay), this.z);
      if (!t || !lvl || t.x === 1 || t.x === lvl.width || t.y === 1 || t.y === lvl.height) break;
      if (t.density) {
        this.obscured = true;
        return;
      }
    }
    this.obscured = false;
    this.updateSolarExposure();
  }
  override process() {
    if (this.stat & BROKEN) return undefined;
    // No sun, or not linked to a solar control computer: nothing to do
    if (!this.control) return undefined;
    if (this.powernet) {
      // Still on the computer's powernet?
      if (this.powernet === this.control.powernet) {
        if (this.obscured) return undefined;
        const sgen = SOLARGENRATE * this.sunfrac;
        this.addAvail(sgen);
        this.control.gen += sgen;
      } else this.unsetControl();
    }
    return undefined;
  }
  override async crowbarAct(user: Mob, tool: Item) {
    this.playSound("sound/machines/click.ogg", 50, true);
    user.visibleMessage(`${e(user.name)} begins to take the glass off ${e(this.name)}.`, `<span class='notice'>You begin to take the glass off ${e(this.name)}...</span>`);
    if (await tool.useTool(this, user, 50)) {
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      user.visibleMessage(`${e(user.name)} takes the glass off ${e(this.name)}.`, `<span class='notice'>You take the glass off ${e(this.name)}.</span>`);
      this.deconstruct(true);
    }
    return true;
  }
  override objBreak() {
    if (this.stat & BROKEN) return;
    this.playSound("sound/effects/glassbr3.ogg", 100, true);
    this.stat |= BROKEN;
    this.unsetControl();
    this.updateIcon();
  }
  override deconstruct(disassembled = true) {
    const t = this.getTurf();
    if (t) {
      if (disassembled) {
        const a = world.spawn<SolarAssembly>("/obj/item/solar_assembly", t);
        a.anchored = true;
        a.tracker = this.isType("/obj/machinery/power/tracker");
        a.glassType = this.glassType;
        a.giveGlass(!!(this.stat & BROKEN));
      } else {
        this.playSound("shatter", 70, true);
        world.spawn("/obj/item/shard", t);
        world.spawn("/obj/item/shard", t);
      }
    }
    this.qdel();
  }
}

/** tracker.dm: tells its console where the sun is */
export class SolarTracker extends SolarPanel {
  override type = "/obj/machinery/power/tracker";
  sunAngle = 0;
  override initialize() {
    super.initialize();
    this.iconState = "tracker";
  }
  override buildOverlays(): Overlay[] {
    return [];
  }
  override setControl(sc: SolarControl) {
    if (dist(this, sc) > SOLAR_MAX_DIST) return false;
    this.control = sc;
    sc.connectedTracker = this;
    return true;
  }
  override unsetControl() {
    if (this.control?.connectedTracker === this) this.control.connectedTracker = null;
    this.control = null;
  }
  setAngle(angle: number) {
    this.sunAngle = angle;
    this.dir = angle2dir(-angle - 22.5 + 360 * 2) ; // the icon shows the lit side
    if (this.powernet && this.control && this.powernet === this.control.powernet) this.control.currentdir = Math.round(angle);
  }
  /** Trackers make no power; the control computer checks on them instead */
  override process() {
    return undefined;
  }
}

/** The solar panel control console */
export class SolarControl extends PowerMachine implements UIHost {
  override type = "/obj/machinery/power/solar_control";
  iconScreen = "solar";
  iconKeyboard = "power_key";
  currentdir = 0;
  targetdir = 0;
  gen = 0;
  lastgen = 0;
  /** 0 off, 1 timed, 2 auto (tracker) */
  track = 0;
  trackrate = 600;
  nexttime = 0;
  connectedTracker: SolarTracker | null = null;
  connectedPanels = new Set<SolarPanel>();
  uiKind = "tgui_page";
  uiSize: [number, number] = [500, 400];

  override initialize() {
    super.initialize();
    if (this.powernet) this.setPanels(this.currentdir);
    this.connectToNetwork();
    this.updateIcon();
  }
  override disconnectFromNetwork() {
    const r = super.disconnectFromNetwork();
    SSsun.solars.delete(this);
    return r;
  }
  /** connect_to_network(): a connected computer joins the sun's list */
  override connectToNetwork() {
    const r = super.connectToNetwork();
    if (this.powernet) SSsun.solars.add(this);
    return r;
  }
  override destroy() {
    for (const p of [...this.connectedPanels]) p.unsetControl();
    this.connectedTracker?.unsetControl();
    SSsun.solars.delete(this);
    super.destroy();
  }
  override buildOverlays(): Overlay[] {
    if (this.stat & NOPOWER) return [{ icon: this.icon, state: `${this.iconKeyboard}_off`, layer: 0.1 }];
    return [
      { icon: this.icon, state: this.iconKeyboard, layer: 0.1 },
      { icon: this.icon, state: this.stat & BROKEN ? `${this.iconState}_broken` : this.iconScreen, layer: 0.2, plane: 16 },
    ];
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  searchForConnected() {
    if (!this.powernet) return;
    for (const m of this.powernet.nodes) {
      if (m instanceof SolarTracker) {
        if (!this.connectedTracker && !m.control) m.setControl(this);
      } else if (m instanceof SolarPanel && !m.control) m.setControl(this);
    }
  }
  /** update(): the sun moved */
  update() {
    if (this.stat & (NOPOWER | BROKEN)) return;
    if (this.track === 1 && this.trackrate) this.currentdir = this.targetdir;
    else if (this.track === 2 && this.connectedTracker) this.connectedTracker.setAngle(SSsun.angle);
    this.setPanels(this.currentdir);
  }
  setPanels(dir: number) {
    for (const p of this.connectedPanels) {
      p.adir = dir;
      if (!(p.stat & BROKEN) && !(p instanceof SolarTracker)) p.dir = angle2dir(dir);
      p.occlusion();
      p.updateIcon();
    }
    this.updateIcon();
  }
  override process() {
    this.lastgen = this.gen;
    this.gen = 0;
    if (this.stat & (NOPOWER | BROKEN)) return undefined;
    // Handled here so that trackers don't have to process
    if (this.connectedTracker && this.connectedTracker.powernet !== this.powernet) this.connectedTracker.unsetControl();
    if (this.track === 1 && this.trackrate && this.nexttime <= world.time) {
      this.targetdir = (this.targetdir + Math.sign(this.trackrate) + 360) % 360;
      this.nexttime += 36000 / Math.abs(this.trackrate);
    }
    return undefined;
  }
  uiData(_user: Mob) {
    const link = (act: string, label: string, p: Record<string, unknown> = {}, on = false) => `<a data-act='${act}' data-p='${e(JSON.stringify(p))}'${on ? " class='selected'" : ""}>${label}</a>`;
    const row = (l: string, v: string) => `<div class='line'><span class='statusLabel'>${l}:</span> ${v}</div>`;
    let html = "<h3>Status</h3><div class='statusDisplay'>";
    html += row("Generated power", `${Math.round(this.lastgen)} W`);
    html += row("Orientation", `${this.currentdir}&deg; (${angle2text(this.currentdir)})`);
    html += row("Connected panels", String(this.connectedPanels.size));
    html += row("Tracker", this.connectedTracker ? "<span class='good'>Found</span>" : "<span class='bad'>Not found</span>");
    html += "</div><h3>Controls</h3>";
    html += row("Tracking", [["Off", 0], ["Timed", 1], ["Auto", 2]].map(([l, m]) => (m === 2 && !this.connectedTracker ? `<span class='disabled'>${l}</span>` : link("tracking", String(l), { mode: m }, this.track === m))).join(" "));
    html += row("Azimuth", `${link("angle", "-15", { adjust: -15 })} ${link("angle", "-1", { adjust: -1 })} ${this.currentdir}&deg; ${link("angle", "+1", { adjust: 1 })} ${link("angle", "+15", { adjust: 15 })}`);
    if (this.track === 1) html += row("Rotation rate", `${link("rate", "-180", { adjust: -180 })} ${link("rate", "-30", { adjust: -30 })} ${link("rate", "-1", { adjust: -1 })} ${Math.abs(this.trackrate)}&deg;/h (${this.trackrate < 0 ? "CCW" : "CW"}) ${link("rate", "+1", { adjust: 1 })} ${link("rate", "+30", { adjust: 30 })} ${link("rate", "+180", { adjust: 180 })}`);
    html += `<br>${link("refresh", "Search for devices")}`;
    return { html };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    const adjust = Number(params.adjust);
    switch (action) {
      case "angle":
        if (!adjust) return false;
        this.currentdir = Math.max(0, Math.min(359, (360 + adjust + this.currentdir) % 360));
        this.targetdir = this.currentdir;
        this.setPanels(this.currentdir);
        return true;
      case "rate":
        if (!adjust) return false;
        this.trackrate = Math.max(-7200, Math.min(7200, this.trackrate + adjust));
        if (this.trackrate) this.nexttime = world.time + 36000 / Math.abs(this.trackrate);
        return true;
      case "tracking": {
        const mode = Number(params.mode);
        this.track = mode;
        if (mode === 2 && this.connectedTracker) {
          this.connectedTracker.setAngle(SSsun.angle);
          this.setPanels(this.currentdir);
        } else if (mode === 1) {
          this.targetdir = this.currentdir;
          if (this.trackrate) this.nexttime = world.time + 36000 / Math.abs(this.trackrate);
          this.setPanels(this.targetdir);
        }
        return true;
      }
      case "refresh":
        this.searchForConnected();
        if (this.connectedTracker && this.track === 2) this.connectedTracker.setAngle(SSsun.angle);
        this.setPanels(this.currentdir);
        return true;
    }
    return false;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      if (!(await item.useTool(this, user, 20, 50)) || this.destroyed) return true;
      if (!(this.stat & BROKEN)) user.toChat("<span class='notice'>You disconnect the monitor.</span>");
      if (!this.circuit) this.circuit = "/obj/item/circuitboard/computer/solar_control";
      deconstructComputer(this, user);
      return true;
    }
    if (user.intent !== Intent.Harm) return this.attackHand(user);
    return super.attackBy(item, user);
  }
  override objBreak() {
    if (this.stat & BROKEN) return;
    this.playSound("sound/effects/glassbr3.ogg", 100, true);
    this.stat |= BROKEN;
    this.updateIcon();
  }
}

/** The solar assembly: wrench it onto a cable, add two sheets of glass. Tracker electronics make it a tracker */
export class SolarAssembly extends Item {
  override type = "/obj/item/solar_assembly";
  tracker = false;
  glassType: string | null = null;
  giveGlass(broken: boolean) {
    const t = this.getTurf();
    if (!t) return;
    if (broken) {
      world.spawn("/obj/item/shard", t);
      world.spawn("/obj/item/shard", t);
    } else if (this.glassType) world.spawn(this.glassType, t, { amount: 2 });
    this.glassType = null;
  }
  override attackBy(w: Item, user: Mob) {
    if (w.isTool("wrench") && this.loc?.isTurf()) {
      if (this.getTurf()!.isType("/turf/open/space")) return user.toChat(`<span class='warning'>You can't secure ${e(this.name)} here.</span>`), true;
      this.anchored = !this.anchored;
      user.visibleMessage(`${e(user.name)} ${this.anchored ? "wrenches the solar assembly into place" : "unwrenches the solar assembly from its place"}.`, `<span class='notice'>You ${this.anchored ? "wrench the solar assembly into place" : "unwrench the solar assembly from its place"}.</span>`);
      w.playSound("sound/items/ratchet.ogg", 75, true);
      return true;
    }
    if (w.isType("/obj/item/stack/sheet/glass") || w.isType("/obj/item/stack/sheet/rglass")) {
      if (!this.anchored) return user.toChat("<span class='warning'>You need to secure the assembly before you can add glass.</span>"), true;
      const s = w as Item & { use(n: number): boolean };
      if (!s.use(2)) return user.toChat("<span class='warning'>You need two sheets of glass to put them into a solar panel!</span>"), true;
      const glass = w.isType("/obj/item/stack/sheet/rglass") ? "/obj/item/stack/sheet/rglass" : "/obj/item/stack/sheet/glass";
      this.playSound("sound/machines/click.ogg", 50, true);
      user.visibleMessage(`${e(user.name)} places the glass on the solar assembly.`, "<span class='notice'>You place the glass on the solar assembly.</span>");
      const made = world.spawn<SolarPanel>(this.tracker ? "/obj/machinery/power/tracker" : "/obj/machinery/power/solar", this.getTurf()!);
      made.make(glass);
      this.qdel();
      return true;
    }
    if (!this.tracker && w.isType("/obj/item/electronics/tracker")) {
      if (!user.unequip(w, true)) return true;
      this.tracker = true;
      w.qdel();
      user.visibleMessage(`${e(user.name)} inserts the electronics into the solar assembly.`, "<span class='notice'>You insert the electronics into the solar assembly.</span>");
      return true;
    }
    if (this.tracker && w.isTool("crowbar")) {
      world.spawn("/obj/item/electronics/tracker", this.getTurf()!);
      this.tracker = false;
      user.visibleMessage(`${e(user.name)} takes out the electronics from the solar assembly.`, "<span class='notice'>You take out the electronics from the solar assembly.</span>");
      return true;
    }
    return super.attackBy(w, user);
  }
}

registerType("/obj/machinery/power/solar", SolarPanel);
registerType("/obj/machinery/power/tracker", SolarTracker);
registerType("/obj/machinery/power/solar_control", SolarControl);
registerType("/obj/item/solar_assembly", SolarAssembly);
