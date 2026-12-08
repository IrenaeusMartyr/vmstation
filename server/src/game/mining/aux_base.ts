// The mining auxiliary base, from modules/mining/aux_base.dm and aux_base_camera.dm. The base sits in its bay on
// the station while it's built up from the base construction console (a holo-drone with an internal RCD, fans and
// perimeter turrets). A landing field designator (or a blind drop) picks a spot on lavaland, the management console
// drops the whole base there, and from then on the console runs the mining shuttle, which a mining shuttle beacon
// can bring down right beside the base.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob, type MobAction } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Computer } from "../machinery/computer";
import { BROKEN } from "../machinery/machinery";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { SSshuttle } from "../shuttle/emergency";
import { DockingPort, docks, type Shuttle } from "../shuttle/shuttle";
import { PortaTurret } from "../machinery/turrets";
import { Rcd, RcdMode, AIRLOCKS } from "../items/rcd";
import { minorAnnounce } from "../announce";
import { registerUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import { isMiningLevel } from "../levels";

const ZONE_SET = 0, BAD_ZLEVEL = 1, BAD_AREA = 2, BAD_COORDS = 3, BAD_TURF = 4;
const AUX_AREA = "/area/shuttle/auxillary_base";
const onStation = (a: Atom) => world.levelsWithTrait("station").some((l) => l.z === a.getTurf()?.z);
const onMining = (a: Atom) => world.levelsWithTrait("mining").some((l) => l.z === a.getTurf()?.z);
/** shuttles go by their mobile port's id ("colony_drop", "mining") */
function shuttleNamed(id: string): Shuttle | null {
  return SSshuttle.shuttles.get(id) ?? [...SSshuttle.shuttles.values()].find((s) => s.id === id) ?? null;
}
/** the turfs a shuttle would cover with its pivot at (x, y) */
function footprintAt(sh: Shuttle, x: number, y: number, z: number): (Turf | null)[] {
  return sh.turfs().map((t) => world.turfAt(x + (t.x - sh.x), y + (t.y - sh.y), z));
}

export class AuxBaseConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/auxillary_base";
  shuttleId = "colony_drop";
  launchWarning = true;
  turrets: PortaTurret[] = [];
  possibleDestinations = "";
  private launching = false;
  uiKind = "browse";
  uiSize: [number, number] = [550, 300];
  override initialize() {
    super.initialize();
    this.possibleDestinations = String(this.possibleDestinations ?? "");
    if (!Array.isArray(this.turrets)) this.turrets = [];
  }
  uiTitle() {
    return "base management";
  }
  destinations() {
    return this.possibleDestinations.split(";").filter((d) => d && docks.has(d));
  }
  uiData() {
    const sh = shuttleNamed(this.shuttleId);
    const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    const status = this.launching ? "In transit" : sh ? `Docked at ${e(docks.get(sh.currentDock ?? "")?.name ?? "unknown")}` : "*OFFLINE*";
    let dat = `${onStation(this) ? "Docking clamps engaged. Standing by." : `Mining Shuttle Uplink: ${status}`}<br>`;
    if (sh) {
      let found = false;
      for (const d of this.destinations()) {
        if (sh.currentDock === d) continue;
        found = true;
        dat += `${link(`Send to ${e(docks.get(d)!.name)}`, "move", { dest: d })}<br>`;
      }
      // only when miners were lazy and didn't set a landing zone with the designator
      if (!found && onStation(this)) dat += `${link("Prepare for blind drop? (Dangerous)", "random")}<br>`;
    }
    const live = this.turrets.filter((t) => !t.destroyed);
    if (live.length) {
      dat += `<br><b>Perimeter Defense System:</b> ${link("Enable All", "turrets", { on: 1 })} / ${link("Disable All", "turrets", { on: 0 })}<br>Units connected: ${live.length}<br>Unit | Condition | Status | Distance<br>`;
      for (const t of live) {
        const fail = t.integrityFailure || 0;
        const integrity = Math.max(Math.round(((t.objIntegrity - fail) / Math.max(1, t.maxIntegrity - fail)) * 100), 0);
        const st = t.stat & BROKEN ? "<span class='bad'>ERROR</span>" : !t.on ? "Disabled" : t.raised ? "<span class='average'><b>Firing</b></span>" : "<span class='good'>All Clear</span>";
        const dist = Math.max(Math.abs(t.x - this.x), Math.abs(t.y - this.y));
        dat += `${e(t.name)} | ${integrity}% | ${st} | ${dist}m ${link("Toggle Power", "turret", { id: t.id })}<br>`;
      }
    }
    return { html: `<center>${dat}</center>` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.allowed(user)) return user.toChat("<span class='danger'>Access denied.</span>"), false;
    if (action === "move") {
      if (!onStation(this) && this.shuttleId === "colony_drop") return user.toChat("<span class='warning'>You can't move the base again!</span>"), true;
      const dest = String(params.dest);
      const sh = shuttleNamed(this.shuttleId);
      if (!sh || !this.destinations().includes(dest) || this.launching) {
        this.say("Shuttle interface failed.");
        return true;
      }
      if (this.launchWarning) {
        this.say("<span class='danger'>Launch sequence activated! Prepare for drop!!</span>");
        this.playSound("sound/machines/warning-buzzer.ogg", 70, false);
        this.launchWarning = false;
      } else this.say("Shuttle request uploaded. Please stand away from the doors.");
      log(LogCategory.Game, `${user.ckey} sent ${sh.id} to ${dest}`);
      this.launching = true;
      this.addTimer(() => {
        SSshuttle.moveToTransit(sh);
        this.addTimer(() => {
          SSshuttle.moveToDock(sh, dest);
          // afterShuttleMove(): the console that came down with the base logs where it landed
          for (const c of world.instancesOf(AuxBaseConsole)) {
            const T = c.getTurf();
            if (T && T.area.type.startsWith(AUX_AREA) && isMiningLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Associative, "colonies_dropped", 1, { x: T.x, y: T.y, z: T.z });
          }
          this.launching = false;
          for (const c of world.instancesOf(AuxBaseConsole)) c.setMiningMode();
          updateUIs(this);
        }, 100);
      }, 50);
      return true;
    }
    if (action === "random" && !this.destinations().length) {
      user.changeNextMove(2);
      const lvl = pick(world.levelsWithTrait("mining"));
      const lz = lvl ? lvl.turfs[Math.floor(Math.random() * lvl.turfs.length)] : null;
      if (!lz || !(lz.isType("/turf/closed/mineral") || lz.isType("/turf/open/floor/plating/asteroid"))) return user.toChat("<span class='warning'>Landing zone scan failed. Please try again.</span>"), true;
      if (this.setLandingZone(lz, user) !== ZONE_SET) user.toChat("<span class='warning'>Landing zone unsuitable. Please recalculate.</span>");
      return true;
    }
    if (action === "turrets") {
      for (const t of this.turrets) t.on = !!params.on;
      return true;
    }
    if (action === "turret") {
      const t = this.turrets.find((x) => x.id === Number(params.id));
      if (t) t.on = !t.on;
      return true;
    }
    return false;
  }
  /** set_mining_mode(): once landed, the console runs the mining shuttle instead */
  setMiningMode() {
    if (!onMining(this) || this.shuttleId === "mining") return;
    this.reqOneAccess = [];
    this.reqAccess = [];
    this.shuttleId = "mining";
    this.possibleDestinations = "mining_home;mining_away;landing_zone_dock;mining_public";
  }
  /** set_landing_zone(): a dock for the base on lavaland, if the ground is clear */
  setLandingZone(t: Turf, user: Mob | null, noRestrictions = false): number | null {
    const base = shuttleNamed("colony_drop");
    const zone = docks.get("aux_base_zone");
    if (!base || !zone) {
      user?.toChat("<span class='warning'>This station is not equipped with an auxillary base. Please contact your Nanotrasen contractor.</span>");
      return null;
    }
    if (!noRestrictions) {
      if (!onMining(t)) return BAD_ZLEVEL;
      for (const p of footprintAt(base, t.x, t.y, t.z)) {
        if (!p) return BAD_COORDS;
        if (!p.area.isType("/area/lavaland/surface")) return BAD_AREA;
        if ((p.isType("/turf/closed") && !p.isType("/turf/closed/mineral")) || p.isType("/turf/open/lava") || p.isType("/turf/open/indestructible")) return BAD_TURF;
      }
    }
    const id = `colony_drop(${this.id})`;
    docks.get(id)?.qdel();
    const lz = world.spawn<DockingPort>("/obj/docking_port/stationary", t, { mapId: id, name: `Landing Zone (${t.x}, ${t.y})` });
    lz.width = zone.width;
    lz.height = zone.height;
    lz.dwidth = zone.dwidth;
    lz.dheight = zone.dheight;
    lz.dir = zone.dir;
    docks.set(id, lz);
    if (!this.possibleDestinations.split(";").includes(id)) this.possibleDestinations += `${id};`;
    // a nice mechanic to get people ready for the launch
    minorAnnounce(`Auxiliary base landing zone coordinates locked in for ${t.area.name}. Launch command now available!`);
    user?.toChat("<span class='notice'>Landing zone set.</span>");
    return ZONE_SET;
  }
}

/** The landing field designator: set the base's landing zone where you stand */
export class LandingDesignator extends Item {
  override type = "/obj/item/assault_pod/mining";
  setting = false;
  noRestrictions = false;
  override async attackSelf(user: Mob) {
    if (this.setting) return;
    user.toChat("<span class='notice'>You begin setting the landing zone parameters...</span>");
    this.setting = true;
    // a few seconds to cancel if you don't want to drop here
    const ok = await user.doAfter(50, user);
    this.setting = false;
    if (!ok) return;
    const t = user.getTurf();
    const console = [...world.instancesOf(AuxBaseConsole)].find((c) => onStation(c));
    if (!console) return user.toChat("<span class='warning'>No auxillary base console detected.</span>");
    if (!t) return;
    const noRestrict = this.noRestrictions || this.type === "/obj/item/assault_pod/mining/unrestricted";
    switch (console.setLandingZone(t, user, noRestrict)) {
      case ZONE_SET: this.qdel(); break;
      case BAD_ZLEVEL: user.toChat("<span class='warning'>This uplink can only be used in a designed mining zone.</span>"); break;
      case BAD_AREA: user.toChat("<span class='warning'>Unable to acquire a targeting lock. Find an area clear of structures or entirely within one.</span>"); break;
      case BAD_COORDS: user.toChat("<span class='warning'>Location is too close to the edge of the station's scanning range. Move several paces away and try again.</span>"); break;
      case BAD_TURF: user.toChat("<span class='warning'>The landing zone contains turfs unsuitable for a base. Make sure you've removed all walls and dangerous terrain from the landing zone.</span>"); break;
    }
  }
}

/** The mining shuttle beacon: marks a landing spot for the mining shuttle next to the base */
export class MiningShuttleBeacon extends Structure {
  override type = "/obj/structure/mining_shuttle_beacon";
  override anchored = false;
  override density = false;
  antiSpamCd = false;
  consoleRange = 15;
  override attackHand(user: Mob) {
    if (this.anchored) return user.toChat("<span class='warning'>Landing zone already set.</span>"), true;
    if (this.antiSpamCd) return user.toChat(`<span class='warning'>${e(this.name)} is currently recalibrating. Please wait.</span>`), true;
    this.antiSpamCd = true;
    this.addTimer(() => (this.antiSpamCd = false), 50);
    const spot = this.getTurf();
    if (!spot || !onMining(spot)) return user.toChat("<span class='warning'>This device is only to be used in a mining zone.</span>"), true;
    const console = [...world.instancesOf(AuxBaseConsole)].find((c) => c.z === spot.z && Math.max(Math.abs(c.x - spot.x), Math.abs(c.y - spot.y)) <= this.consoleRange);
    if (!console) return user.toChat(`<span class='warning'>The auxillary base's console must be within ${this.consoleRange} meters in order to interface.</span>`), true;
    const home = docks.get("mining_home") ?? docks.get("mining_away");
    if (!home) return user.toChat("<span class='warning'>This station is not equipped with an appropriate mining shuttle. Please contact Nanotrasen Support.</span>"), true;
    const sh = shuttleNamed("mining");
    if (!sh) return user.toChat("<span class='warning'>No mining shuttle signal detected. Please contact Nanotrasen Support.</span>"), true;
    // land near the base, not in it
    for (const t of footprintAt(sh, spot.x, spot.y, spot.z)) {
      if (!t) return user.toChat("<span class='warning'>Unable to secure a valid docking zone. Please try again in an open area near, but not within the aux. mining base.</span>"), true;
      if (t.area.isType(AUX_AREA)) return user.toChat("<span class='warning'>The mining shuttle must not land within the mining base itself.</span>"), true;
      if (t.density && !t.isType("/turf/closed/mineral")) return user.toChat("<span class='warning'>Unable to secure a valid docking zone. Please try again in an open area near, but not within the aux. mining base.</span>"), true;
    }
    docks.get("landing_zone_dock")?.qdel();
    const port = world.spawn<DockingPort>("/obj/docking_port/stationary", spot, { mapId: "landing_zone_dock", name: "auxillary base landing site" });
    Object.assign(port, { width: home.width, height: home.height, dwidth: home.dwidth, dheight: home.dheight });
    port.dir = home.dir;
    docks.set("landing_zone_dock", port);
    // lets the colony park the shuttle there, now that it has a dock
    console.setMiningMode();
    user.toChat("<span class='notice'>Mining shuttle calibration successful! Shuttle interface available at base console.</span>");
    this.anchored = true;
    this.playSound("sound/machines/ping.ogg", 50, false);
    return true;
  }
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }
}

// ---- the base construction console ----
/** The construction holo-drone: it can only fly within the bay it started in, or the base itself */
export class ConstructionDrone extends Mob {
  override type = "/mob/camera/aiEye/remote/base_construction";
  override density = false;
  origin: BaseConstructionConsole | null = null;
  startingArea: string | null = null;
  override initialize() {
    super.initialize();
    this.icon = "icons/obj/mining";
    this.iconState = "construction_drone";
    this.startingArea = this.getTurf()?.area.type ?? null;
  }
  remoteMove(_user: Mob, dir: number) {
    this.dir = dir;
    const t = this.getTurf()?.getStep(dir);
    if (!t) return;
    if (t.area.type !== this.startingArea && !t.area.isType(AUX_AREA)) return;
    this.glideMs = 50;
    this.setLoc(t, true);
  }
}

export class BaseConstructionConsole extends Computer {
  override type = "/obj/machinery/computer/camera_advanced/base_construction";
  rcd: Rcd | null = null;
  fansRemaining = 0;
  turretStock = 0;
  eye: ConstructionDrone | null = null;
  user: Mob | null = null;
  foundAuxConsole: AuxBaseConsole | null = null;
  override initialize() {
    super.initialize();
    this.rcd = world.spawn<Rcd>("/obj/item/construction/rcd/internal", null);
    // map-spawned consoles come stocked
    if (world.mapload) {
      this.rcd.matter = this.rcd.maxMatter;
      this.fansRemaining = 4;
      this.turretStock = 4;
    }
  }
  /** CreateEye(): the drone starts at the base's console */
  createEye() {
    this.foundAuxConsole = [...world.instancesOf(AuxBaseConsole)].find((c) => c.getTurf()?.area.isType(AUX_AREA)) ?? null;
    const spot = (this.foundAuxConsole ?? this).getTurf();
    if (!this.eye || this.eye.destroyed) {
      this.eye = world.spawn<ConstructionDrone>("/mob/camera/aiEye/remote/base_construction", spot);
      this.eye.origin = this;
    }
  }
  override attackHand(user: Mob) {
    if (!this.isOperational() || !(user instanceof Living)) return false;
    if (this.user && this.user !== user) return user.toChat("<span class='warning'>The console is already in use!</span>"), true;
    this.createEye();
    this.user = user;
    user.eye = this.eye;
    user.client?.resetView();
    this.grantActions(user);
    if (this.eye) this.eye.invisibility = 0;
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    // feeding it materials goes to the RCD
    if (item.isType("/obj/item/rcd_ammo") || item.isType("/obj/item/stack/sheet")) return this.rcd ? this.rcd.attackBy(item, user) : true;
    return super.attackBy(item, user);
  }
  grantActions(user: Mob) {
    const act = (id: string, name: string, state: string, use: (m: Mob) => void): MobAction => ({ id: `auxbase_${id}`, name, icon: "icons/mob/actions/actions_construction", state, use });
    const acts: MobAction[] = [
      { id: "auxbase_off", name: "Log out", icon: "icons/mob/actions/actions_silicon", state: "camera_off", use: (m) => this.removeEyeControl(m) },
      act("mode", "Switch Mode", "builder_mode", (m) => this.switchMode(m)),
      act("build", "Build", "build", (m) => void this.build(m)),
      act("airlock", "Select Airlock Type", "airlock_select", (m) => this.airlockType(m)),
      act("window", "Select Window Type", "window_select", (m) => this.rcd?.choose(m, "window")),
      act("fan", "Place Tiny Fan", "build_fan", (m) => this.placeFan(m)),
      act("turret", "Install Plasma Anti-Wildlife Turret", "build_turret", (m) => this.installTurret(m)),
    ];
    user.actions = [...user.actions.filter((a) => !a.id.startsWith("auxbase_")), ...acts];
    user.updateHud();
  }
  removeEyeControl(user: Mob) {
    if (user.eye === this.eye) user.eye = null;
    user.client?.resetView();
    user.actions = user.actions.filter((a) => !a.id.startsWith("auxbase_"));
    user.updateHud();
    if (this.user === user) this.user = null;
    // hide the drone when no one's flying it
    if (this.eye) this.eye.invisibility = 101;
  }
  /** check_spot(): only inside the base, and only while it's still on the station */
  checkSpot(m: Mob) {
    const t = this.eye?.getTurf();
    if (!t || !t.area.isType(AUX_AREA)) return m.toChat("<span class='warning'>You can only build within the mining base!</span>"), false;
    if (!onStation(t)) return m.toChat("<span class='warning'>The mining base has launched and can no longer be modified.</span>"), false;
    return true;
  }
  ensureRcd() {
    // the console must always have an RCD; a lost one is replaced (empty)
    if (!this.rcd || this.rcd.destroyed) this.rcd = world.spawn<Rcd>("/obj/item/construction/rcd/internal", null);
    return this.rcd;
  }
  async build(m: Mob) {
    const rcd = this.ensureRcd();
    if (!this.checkSpot(m)) return;
    const t = this.eye!.getTurf()!;
    // airlocks and other things on the tile take the work
    let target: Atom = t;
    for (const s of t.contents) if (s.isType("/obj/machinery/door/airlock") || s.isType("/obj/structure/window") || s.isType("/obj/structure/grille") || s.isType("/obj/structure/girder")) target = s;
    m.changeNextMove(4);
    await rcd.afterAttack(target, m, true);
    t.playSound("sound/items/deconstruct.ogg", 60, true);
  }
  switchMode(m: Mob) {
    const opts = [["Walls and Floors", RcdMode.FloorWall], ["Airlocks", RcdMode.Airlock], ["Deconstruction", RcdMode.Deconstruct], ["Windows and Grilles", RcdMode.WindowGrille]];
    m.client?.openWindow({ id: `picker:auxbasemode${this.id}`, kind: "picker", title: "Base Console", width: 260, height: 220, data: { ui: "auxbaseconsole", action: "mode", arg: "mode", extra: { c: this.id }, prompt: "Set construction mode.", options: opts.map(([n, v]) => ({ id: v, name: n })) } });
  }
  airlockType(m: Mob) {
    m.client?.openWindow({ id: `picker:auxbaseairlock${this.id}`, kind: "picker", title: "Airlock type", width: 260, height: 360, data: { ui: "auxbaseconsole", action: "airlock", arg: "type", extra: { c: this.id }, options: AIRLOCKS.map(([n, p]) => ({ id: p, name: n })) } });
  }
  placeFan(m: Mob) {
    const t = this.eye?.getTurf();
    if (!this.fansRemaining) return m.toChat(`<span class='warning'>${e(this.name)} is out of fans!</span>`);
    if (!this.checkSpot(m) || !t) return;
    if (t.density) return m.toChat("<span class='warning'>Fans may only be placed on a floor.</span>");
    world.spawn("/obj/structure/fans/tiny", t);
    this.fansRemaining--;
    m.toChat(`<span class='notice'>Tiny fan placed. ${this.fansRemaining} remaining.</span>`);
    t.playSound("sound/machines/click.ogg", 50, true);
  }
  installTurret(m: Mob) {
    if (!this.checkSpot(m)) return;
    if (!this.turretStock) return m.toChat("<span class='warning'>Unable to construct additional turrets.</span>");
    const t = this.eye!.getTurf()!;
    if (t.density || t.contents.some((c) => c.density)) return m.toChat("<span class='warning'>Location is obstructed by something. Please clear the location and try again.</span>");
    const turret = world.spawn<PortaTurret>("/obj/machinery/porta_turret/aux_base", t);
    this.foundAuxConsole?.turrets.push(turret);
    this.turretStock--;
    m.toChat("<span class='notice'>Turret installation complete!</span>");
    t.playSound("sound/items/drill_use.ogg", 65, true);
  }
  override destroy() {
    if (this.user) this.removeEyeControl(this.user);
    this.rcd?.qdel();
    this.eye?.qdel();
    super.destroy();
  }
}
registerUI("auxbaseconsole", (p, action, params) => {
  const c = world.get(Number(params.c));
  if (!(c instanceof BaseConstructionConsole) || !p.mob || c.user !== p.mob) return;
  const rcd = c.ensureRcd();
  if (action === "mode") {
    const name = { [RcdMode.FloorWall]: "Walls and Floors", [RcdMode.Airlock]: "Airlocks", [RcdMode.Deconstruct]: "Deconstruction", [RcdMode.WindowGrille]: "Windows and Grilles" }[String(params.mode)];
    if (!name) return;
    rcd.mode = params.mode as RcdMode;
    p.mob.toChat(`Build mode is now ${name}.`);
  } else if (action === "airlock") rcd.choose(p.mob, `airlock:${String(params.type)}`);
});

registerType("/obj/machinery/computer/auxillary_base", AuxBaseConsole);
registerType("/obj/item/assault_pod/mining", LandingDesignator);
registerType("/obj/structure/mining_shuttle_beacon", MiningShuttleBeacon);
registerType("/mob/camera/aiEye/remote/base_construction", ConstructionDrone);
registerType("/obj/machinery/computer/camera_advanced/base_construction", BaseConstructionConsole);
