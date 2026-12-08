// The shuttle navigation computer, from code/modules/shuttle/navigation_computer.dm
// (/obj/machinery/computer/camera_advanced/shuttle_docker). Using it hands you a remote eye showing the shuttle's
// footprint: green where it would fit, red where it wouldn't. Rotate it, then Place to drop a custom docking port
// (shuttleId_custom) there, which the shuttle's own console can then fly to.
import { NORTH, EAST, SOUTH, WEST, dirOffset } from "@vmstation/shared";
import type { Overlay, Appearance } from "@vmstation/shared";
import { world } from "../../engine/world";
import { Mob, type MobAction } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { Living } from "../mobs/living";
import { SSshuttle } from "./emergency";
import { DockingPort, docks, type Shuttle } from "./shuttle";
import { log, LogCategory } from "../../log";

const ANGLE: Record<number, number> = { [NORTH]: 0, [EAST]: 90, [SOUTH]: 180, [WEST]: 270 };
const DIR_AT: Record<number, number> = { 0: NORTH, 90: EAST, 180: SOUTH, 270: WEST };
const norm = (a: number) => ((a % 360) + 360) % 360;
/** The way a shuttle is facing right now */
function shuttleDir(sh: Shuttle) {
  return DIR_AT[norm((ANGLE[sh.templateDir] ?? 0) + sh.angle)] ?? NORTH;
}
/** turn(dir, -90): clockwise */
const turnCW = (dir: number) => DIR_AT[norm((ANGLE[dir] ?? 0) + 90)] ?? NORTH;

const CLEAR = 0, BLOCKED = 1;
/** whitelist_turfs */
const WHITELIST = ["/turf/open/space", "/turf/open/floor/plating", "/turf/open/lava"];

/** /mob/camera/aiEye/remote/shuttle_docker: only its user sees it, along with the footprint */
export class DockerEye extends Mob {
  override type = "/mob/camera/aiEye/remote/shuttle_docker";
  override density = false;
  origin: ShuttleDocker | null = null;
  /** placement_images: offsets from the eye, and whether each is clear */
  footprint: { dx: number; dy: number; clear: boolean }[] = [];
  /** placed_images: the footprint of the spot designated last */
  placed: { x: number; y: number; z: number }[] = [];
  override initialize() {
    super.initialize();
    this.icon = "icons/mob/cameramob";
    this.iconState = "";
    this.mouseOpacity = 0;
  }
  visibleTo(m: Mob) {
    return m === this.origin?.user;
  }
  override buildOverlays(): Overlay[] {
    const out: Overlay[] = this.footprint.map((f) => ({ icon: "icons/effects/alphacolors", state: f.clear ? "green" : "red", px: f.dx * 32, py: f.dy * 32, alpha: 128 }));
    for (const p of this.placed) if (p.z === this.z) out.push({ icon: "icons/effects/alphacolors", state: "blue", px: (p.x - this.x) * 32, py: (p.y - this.y) * 32, alpha: 96 });
    return out;
  }
  override appearance(): Appearance {
    return { ...super.appearance(), plane: 0, layer: 2.1 };
  }
  remoteMove(_user: Mob, dir: number) {
    const t = this.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx, t.y + dy, t.z);
    if (!dest) return;
    this.glideMs = 50;
    this.setLoc(dest, true);
    this.origin?.checkLandingSpot();
  }
}

/** GLOB.jam_on_wardec: the navigation consoles a declaration of war jams */
export const jamOnWardec = new Set<ShuttleDocker>();
/** The white ship's, the merchant's and the caravan's */
const JAMMED_ON_WARDEC = ["/obj/machinery/computer/camera_advanced/shuttle_docker/whiteship", "/obj/machinery/computer/camera_advanced/shuttle_docker/merchant", "/obj/machinery/computer/camera_advanced/shuttle_docker/caravan"];

export class ShuttleDocker extends Computer {
  override type = "/obj/machinery/computer/camera_advanced/shuttle_docker";
  shuttleId = "";
  shuttlePortId = "";
  shuttlePortName = "custom location";
  xOffset = 0;
  yOffset = 0;
  seeHidden = false;
  /** CAMERA_LOCK_STATION: the eye stays on the station's levels */
  lockStation = false;
  jammed = false;
  myPort: DockingPort | null = null;
  eye: DockerEye | null = null;
  user: Mob | null = null;
  /** The footprint's offsets from the eye, before any rotation by the user */
  private baseFootprint: { dx: number; dy: number }[] = [];
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.shuttleId = String(v.shuttleId ?? this.shuttleId);
    this.shuttlePortId = String(v.shuttlePortId ?? (this.shuttleId ? `${this.shuttleId}_custom` : ""));
    this.xOffset = Number(v.xOffset ?? 0);
    this.yOffset = Number(v.yOffset ?? 0);
    this.seeHidden = !!v.seeHidden;
    this.lockStation = v.lockOverride !== undefined && v.lockOverride !== null;
    if (JAMMED_ON_WARDEC.some((t) => this.isType(t))) jamOnWardec.add(this);
  }
  override destroy() {
    jamOnWardec.delete(this);
    super.destroy();
  }
  /** connect_to_shuttle(): a console still on its default shuttle takes the one it was loaded on */
  connectToShuttle(port: Shuttle) {
    if (this.shuttleId !== String(resolvedVars(this.type).shuttleId ?? "")) return;
    this.shuttleId = port.id;
    this.shuttlePortId = `${port.id}_custom`;
  }
  shuttle(): Shuttle | null {
    return SSshuttle.shuttles.get(this.shuttleId) ?? [...SSshuttle.shuttles.values()].find((s) => s.id === this.shuttleId) ?? null;
  }
  override attackHand(user: Mob) {
    if (!this.isOperational() || !(user instanceof Living)) return false;
    if (this.jammed) return user.toChat("<span class='warning'>The Syndicate is jamming the console!</span>"), true;
    const sh = this.shuttle();
    if (!sh) return user.toChat("<span class='warning'>Warning: Shuttle connection severed!</span>"), true;
    if (this.user && this.user !== user) return user.toChat("<span class='warning'>The console is already in use!</span>"), true;
    this.createEye(sh);
    this.user = user;
    user.eye = this.eye;
    this.grantActions(user);
    this.eye?.changed();
    return true;
  }
  /** CreateEye(): starts on the shuttle, showing its shape */
  createEye(sh: Shuttle) {
    const origin = world.turfAt(sh.x + this.xOffset, sh.y + this.yOffset, sh.z);
    if (!this.eye || this.eye.destroyed) {
      this.eye = world.spawn<DockerEye>("/mob/camera/aiEye/remote/shuttle_docker", origin);
      this.eye.origin = this;
    }
    if (this.lockStation && !this.onStationLevel(this.eye.getTurf())) {
      // Start over the station when the shuttle's somewhere else
      const st = world.levelsWithTrait("station")[0];
      if (st) this.eye.forceMove(world.turfAt(Math.round(st.width / 2), Math.round(st.height / 2), st.z));
    }
    this.eye.dir = shuttleDir(sh);
    this.baseFootprint = sh.turfs().map((t) => ({ dx: t.x - (sh.x + this.xOffset), dy: t.y - (sh.y + this.yOffset) }));
    this.eye.footprint = this.baseFootprint.map((f) => ({ ...f, clear: true }));
    this.checkLandingSpot();
  }
  onStationLevel(t: Turf | null) {
    return !!t && world.levelsWithTrait("station").some((l) => l.z === t.z);
  }
  grantActions(user: Mob) {
    const acts: MobAction[] = [
      { id: "docker_off", name: "End Camera View", icon: "icons/mob/actions/actions_silicon", state: "camera_off", use: (m) => this.removeEyeControl(m) },
      { id: "docker_rotate", name: "Rotate", icon: "icons/mob/actions/actions_mecha", state: "mech_cycle_equip_off", use: () => this.rotateLandingSpot() },
      { id: "docker_place", name: "Place", icon: "icons/mob/actions/actions_mecha", state: "mech_zoom_off", use: () => this.placeLandingSpot() },
    ];
    user.actions = [...user.actions.filter((a) => !a.id.startsWith("docker_")), ...acts];
    user.updateHud();
  }
  removeEyeControl(user: Mob) {
    if (user.eye === this.eye) user.eye = null;
    user.actions = user.actions.filter((a) => !a.id.startsWith("docker_"));
    user.updateHud();
    if (this.user === user) this.user = null;
    this.eye?.changed();
  }
  /** rotateLandingSpot(): a quarter turn clockwise, offsets and all */
  rotateLandingSpot() {
    const eye = this.eye;
    if (!eye) return;
    eye.dir = turnCW(eye.dir);
    eye.footprint = eye.footprint.map((f) => ({ dx: f.dy, dy: -f.dx, clear: f.clear }));
    const t = this.xOffset;
    this.xOffset = this.yOffset;
    this.yOffset = -t;
    this.checkLandingSpot();
  }
  /** checkLandingSpot(): colour each tile of the footprint and say whether the whole thing fits */
  checkLandingSpot(): number {
    const eye = this.eye;
    const here = eye?.getTurf();
    if (!eye || !here) return BLOCKED;
    if (this.lockStation && !this.onStationLevel(here)) return BLOCKED;
    const lvl = world.level(here.z);
    if (!lvl || lvl.trait === "centcom" || lvl.trait === "transit" || lvl.trait === "away") return BLOCKED;
    const sh = this.shuttle();
    const mine = new Set(sh?.turfs() ?? []);
    let result = CLEAR;
    for (const f of eye.footprint) {
      const t = world.turfAt(here.x + f.dx, here.y + f.dy, here.z);
      f.clear = this.checkLandingTurf(t, mine, lvl.width, lvl.height) === CLEAR;
      if (!f.clear) result = BLOCKED;
    }
    eye.updateIcon();
    return result;
  }
  checkLandingTurf(t: Turf | null, mine: Set<Turf>, maxX: number, maxY: number) {
    // Too close to the map edge is never allowed
    if (!t || t.x <= 10 || t.y <= 10 || t.x >= maxX - 10 || t.y >= maxY - 10) return BLOCKED;
    // Our own shuttle's tiles are fine to land over
    if (mine.has(t)) return CLEAR;
    if (!WHITELIST.some((w) => t.isType(w))) return BLOCKED;
    // Another shuttle there, or another dock's footprint
    if (t.area?.isType("/area/shuttle")) return BLOCKED;
    for (const s of SSshuttle.shuttles.values()) if (s !== this.shuttle() && s.z === t.z && s.turfs().includes(t)) return BLOCKED;
    return CLEAR;
  }
  /** placeLandingSpot(): drop (or move) our custom docking port under the eye */
  placeLandingSpot() {
    const eye = this.eye, user = this.user, sh = this.shuttle();
    if (!eye || !user || !sh) return;
    if (this.checkLandingSpot() !== CLEAR) return user.toChat("<span class='warning'>Invalid transit location</span>");
    // The old port stays put while the shuttle sits on it; the new one takes the id
    if (this.myPort && sh.currentDock === this.shuttlePortId) {
      this.myPort.mapId = null;
      this.myPort.name = `Old ${this.myPort.name}`;
      docks.delete(this.shuttlePortId);
      this.myPort = null;
    }
    const at = world.turfAt(eye.x - this.xOffset, eye.y - this.yOffset, eye.z);
    if (!at) return;
    if (!this.myPort || this.myPort.destroyed) {
      this.myPort = world.spawn<DockingPort>("/obj/docking_port/stationary", at, { mapId: this.shuttlePortId, name: this.shuttlePortName, width: sh.width, height: sh.height, dwidth: sh.dwidth, dheight: sh.dheight });
      docks.set(this.shuttlePortId, this.myPort);
    } else this.myPort.forceMove(at);
    this.myPort.dir = eye.dir;
    eye.placed = eye.footprint.map((f) => ({ x: eye.x + f.dx, y: eye.y + f.dy, z: eye.z }));
    eye.updateIcon();
    user.toChat("<span class='notice'>Transit location designated</span>");
    log(LogCategory.Game, `${user.ckey} designated a landing spot for ${this.shuttleId} at ${at.x},${at.y},${at.z}`);
    return true;
  }
}

registerType("/obj/machinery/computer/camera_advanced/shuttle_docker", ShuttleDocker);
registerType("/mob/camera/aiEye/remote/shuttle_docker", DockerEye);
