// The shuttle navigation computer (modules/shuttle/navigation_computer.dm): an advanced camera console whose eye shows
// the shuttle's footprint, green where it would fit and red where it wouldn't. Rotate it, jump between the docks it
// knows and the navigation beacons, then Place to set its custom docking port (shuttleId_custom) there, which the
// shuttle's own console can then fly to. Hidden shuttles' landing spots show as they were before they landed, and
// a landing on top of one is refused only once it's been aimed at.
import { Fullscreen } from "../../engine/fullscreen";
import { NORTH, EAST, SOUTH, WEST } from "@vmstation/shared";
import type { Overlay, Appearance } from "@vmstation/shared";
import { world } from "../../engine/world";
import { BLIND, SEE_TURFS, LIGHTING_PLANE_ALPHA_INVISIBLE, type Mob, type MobAction } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { CameraAdvanced, RemoteEye, UseStatic } from "../machinery/camera_advanced";
import { LevelTrait } from "../levels";
import { Living } from "../mobs/living";
import { prompts } from "../input";
import { displayTimeText } from "../util";
import { VIEW_HALF_W } from "../../net/player";
import { SSshuttle } from "./emergency";
import { navigationBeacons } from "./navigation_beacon";
import { DockingPort, docks, dockedAt, dockOverlap, hiddenShuttleTurfs, portCoords, turfKey, type DockOverlap, type Shuttle } from "./shuttle";

const ANGLE: Record<number, number> = { [NORTH]: 0, [EAST]: 90, [SOUTH]: 180, [WEST]: 270 };
const DIR_AT: Record<number, number> = { 0: NORTH, 90: EAST, 180: SOUTH, 270: WEST };
const norm = (a: number) => ((a % 360) + 360) % 360;
/** The way a shuttle's port is facing right now */
function shuttleDir(sh: Shuttle) {
  return DIR_AT[norm((ANGLE[sh.templateDir] ?? 0) + sh.angle)] ?? NORTH;
}
/** turn(dir, -90): clockwise */
const turnCW = (dir: number) => DIR_AT[norm((ANGLE[dir] ?? 0) + 90)] ?? NORTH;

/** SHUTTLE_DOCKER_*: what a landing spot (or one turf of it) comes to */
export enum DockerLanding {
  Clear = 1,
  BlockedByHiddenPort = 2,
  Blocked = 3,
}

/** ABOVE_NORMAL_TURF_LAYER, the footprint's */
const FOOTPRINT_LAYER = 2.08;

/** One of placement_images: a footprint tile's offset from the eye, and its colour */
interface PlacementImage {
  dx: number;
  dy: number;
  state: "red" | "green";
}

/** /mob/camera/aiEye/remote/shuttle_docker: only its user sees it, with the footprint and the spot designated last */
export class DockerEye extends RemoteEye {
  override type = "/mob/camera/aiEye/remote/shuttle_docker";
  /** update_remote_sight(): only the turfs, without lighting */
  override updateRemoteSight(user: Mob): boolean {
    user.sight = BLIND | SEE_TURFS;
    user.lightingAlpha = LIGHTING_PLANE_ALPHA_INVISIBLE;
    return true;
  }
  override useStatic = UseStatic.None;
  placementImages: PlacementImage[] = [];
  placedImages: { x: number; y: number; z: number }[] = [];

  /** No one else sees it (INVISIBILITY_ABSTRACT, as a camera mob) */
  override eyeInvisibility = 101;

  private get console() {
    return this.origin as ShuttleDocker | null;
  }

  /** setLoc(): every move rechecks the landing spot */
  protected override eyeMoved() {
    this.console?.checkLandingSpot();
  }

  override buildOverlays(): Overlay[] {
    const out: Overlay[] = [];
    const console = this.console;
    // SSshuttle.hidden_shuttle_turf_images, for a console that can't see hidden ports
    if (console && !console.seeHidden) {
      const range = console.viewRange;
      for (const look of hiddenShuttleTurfs.values()) {
        if (look.z !== this.z || Math.abs(look.x - this.x) > range || Math.abs(look.y - this.y) > range) continue;
        out.push({ icon: look.icon, state: look.iconState, dir: look.dir, px: (look.x - this.x) * 32, py: (look.y - this.y) * 32, layer: 0 });
      }
    }
    for (const p of this.placedImages) if (p.z === this.z) out.push({ icon: "icons/effects/alphacolors", state: "blue", px: (p.x - this.x) * 32, py: (p.y - this.y) * 32, layer: 1 });
    for (const I of this.placementImages) out.push({ icon: "icons/effects/alphacolors", state: I.state, px: I.dx * 32, py: I.dy * 32, layer: 2 });
    return out;
  }

  override appearance(): Appearance {
    return { ...super.appearance(), plane: 0, layer: FOOTPRINT_LAYER };
  }
}

/** GLOB.jam_on_wardec: the navigation consoles a declaration of war jams */
export const jamOnWardec = new Set<ShuttleDocker>();
/** The white ship's, the merchant's and the caravan's */
const JAMMED_ON_WARDEC = ["/obj/machinery/computer/camera_advanced/shuttle_docker/whiteship", "/obj/machinery/computer/camera_advanced/shuttle_docker/merchant", "/obj/machinery/computer/camera_advanced/shuttle_docker/caravan"];

/** GLOB.navigation_computers */
const navigationComputers = new Set<ShuttleDocker>();

/** The ids the old custom ports go by once a new one takes theirs (the original leaves them with none) */
let oldPortCount = 0;

/** /obj/machinery/computer/camera_advanced/shuttle_docker */
export class ShuttleDocker extends CameraAdvanced {
  override type = "/obj/machinery/computer/camera_advanced/shuttle_docker";
  protected override eyeType = "/mob/camera/aiEye/remote/shuttle_docker";
  declare eyeobj: DockerEye | null;
  shuttleId = "";
  shuttlePortId = "";
  shuttlePortName = "custom location";
  /** jumpto_ports: the docks it can jump to */
  jumpPorts = new Set<string>();
  /** The custom docking port placed by this console */
  myPort: DockingPort | null = null;
  /** The connected shuttle */
  shuttlePort: Shuttle | null = null;
  /** locked_traits: levels it can't designate on (the original's reserved level holds both of ours) */
  lockedLevelTraits = [LevelTrait.Reserved, LevelTrait.Transit, LevelTrait.CentCom, LevelTrait.Away, LevelTrait.Reebe];
  viewRange = 7;
  xOffset = 0;
  yOffset = 0;
  /** whitelist_turfs: what it can land on */
  landingTurfs = ["/turf/open/space", "/turf/open/floor/plating", "/turf/open/lava"];
  seeHidden = false;
  designateTime = 0;
  designatingTargetLoc: Turf | null = null;
  jammed = false;

  /** Initialize(): its jump-to docks' levels are added to the ones it's locked to */
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    if (v.jumptoPorts && typeof v.jumptoPorts === "object" && !Array.isArray(v.jumptoPorts)) {
      for (const [id, on] of Object.entries(v.jumptoPorts)) if (on) this.jumpPorts.add(id);
    }
    navigationComputers.add(this);
    for (const [id, S] of docks) if (this.jumpPorts.has(id) && !this.zLock.includes(S.z)) this.zLock.push(S.z);
    if (JAMMED_ON_WARDEC.some((t) => this.isType(t))) jamOnWardec.add(this);
  }

  override destroy() {
    super.destroy();
    navigationComputers.delete(this);
    jamOnWardec.delete(this);
  }

  private findShuttle(): Shuttle | null {
    return SSshuttle.getShuttle(this.shuttleId);
  }

  override attackHand(user: Mob) {
    if (this.jammed) return user.toChat("<span class='warning'>The Syndicate is jamming the console!</span>"), true;
    if (!this.shuttlePort && !this.findShuttle()) return user.toChat("<span class='warning'>Warning: Shuttle connection severed!</span>"), true;
    return super.attackHand(user);
  }

  /** GrantActions(): the jump button only with docks to jump to, then Rotate and Place */
  protected override hasJumpAction() {
    return this.jumpPorts.size > 0;
  }

  protected override jumpName() {
    return "Jump to Location";
  }

  protected override consoleActions(): MobAction[] {
    return [
      { id: "shuttledocker_rotate", name: "Rotate", icon: "icons/mob/actions/actions_mecha", state: "mech_cycle_equip_off", use: (m) => m instanceof Living && this.rotateLandingSpot() },
      { id: "shuttledocker_place", name: "Place", icon: "icons/mob/actions/actions_mecha", state: "mech_zoom_off", use: (m) => m instanceof Living && void this.placeLandingSpot() },
    ];
  }

  /** CreateEye(): the footprint, all red, from the shuttle's tiles on its own level */
  override createEye() {
    const port = this.findShuttle();
    this.shuttlePort = port && port.tiles.length ? port : null;
    if (!this.shuttlePort) return;
    const eye = world.spawn<DockerEye>(this.eyeType, null);
    eye.origin = this;
    this.eyeobj = eye;
    eye.dir = shuttleDir(this.shuttlePort);
    const ox = this.shuttlePort.x + this.xOffset;
    const oy = this.shuttlePort.y + this.yOffset;
    for (const T of this.shuttlePort.turfs()) if (T.z === this.shuttlePort.z) eye.placementImages.push({ dx: T.x - ox, dy: T.y - oy, state: "red" });
  }

  /** give_eye_control(): the footprint and the hidden turfs shown, and the console's view range */
  override giveEyeControl(user: Mob) {
    super.giveEyeControl(user);
    this.eyeobj?.updateIcon();
    user.client?.setViewRange(this.viewRange);
  }

  /** remove_eye_control(): back to the default view */
  override removeEyeControl(user: Mob) {
    super.removeEyeControl(user);
    this.eyeobj?.updateIcon();
    user.client?.setViewRange(VIEW_HALF_W);
  }

  /** placeLandingSpot(): after the designate time, if it's still clear, the custom port goes under the eye */
  async placeLandingSpot() {
    const user = this.currentUser;
    const eye = this.eyeobj;
    const sh = this.shuttlePort;
    if (this.designatingTargetLoc || !user || !eye || !sh) return;
    let landingClear = this.checkLandingSpot();
    if (this.designateTime && landingClear !== DockerLanding.Blocked) {
      user.toChat(`<span class='warning'>Targeting transit location, please wait ${displayTimeText(this.designateTime)}...</span>`);
      this.designatingTargetLoc = eye.getTurf();
      const waitCompleted = await user.doAfter(this.designateTime, this.designatingTargetLoc, { needHands: false, extraChecks: () => this.canDesignateTarget() });
      this.designatingTargetLoc = null;
      if (!this.currentUser) return;
      if (!waitCompleted) return user.toChat("<span class='warning'>Operation aborted.</span>");
      landingClear = this.checkLandingSpot();
    }
    if (landingClear !== DockerLanding.Clear) {
      if (landingClear === DockerLanding.Blocked) user.toChat("<span class='warning'>Invalid transit location</span>");
      else user.toChat("<span class='warning'>Unknown object detected in landing zone. Please designate another location.</span>");
      return;
    }
    // A one-use port, deleted once the shuttle flies off it, so the shuttle keeps what it needs to leave
    if (this.myPort && dockedAt(String(this.myPort.mapId))) {
      const docked = dockedAt(String(this.myPort.mapId))!;
      const oldId = `${this.shuttlePortId}_old${++oldPortCount}`;
      docks.delete(String(this.myPort.mapId));
      this.myPort.deleteAfter = true;
      this.myPort.mapId = oldId;
      docks.set(oldId, this.myPort);
      docked.currentDock = oldId;
      this.myPort.name = `Old ${this.myPort.name}`;
      this.myPort = null;
    }
    const at = world.turfAt(eye.x - this.xOffset, eye.y - this.yOffset, eye.z);
    if (!this.myPort || this.myPort.destroyed) {
      this.myPort = world.spawn<DockingPort>("/obj/docking_port/stationary", at, { mapId: this.shuttlePortId, name: this.shuttlePortName, width: sh.width, height: sh.height, dwidth: sh.dwidth, dheight: sh.dheight, hidden: sh.hidden });
      docks.set(this.shuttlePortId, this.myPort);
    } else this.myPort.forceMove(at);
    this.myPort.dir = eye.dir;
    eye.placedImages = eye.placementImages.map((I) => ({ x: eye.x + I.dx, y: eye.y + I.dy, z: eye.z }));
    eye.updateIcon();
    if (user.client) user.toChat("<span class='notice'>Transit location designated</span>");
    return true;
  }

  /** canDesignateTarget(): the eye still on the spot, and the console working */
  canDesignateTarget() {
    return !(!this.designatingTargetLoc || !this.currentUser || this.eyeobj?.loc !== this.designatingTargetLoc || this.stat & (NOPOWER | BROKEN));
  }

  /** rotateLandingSpot(): a quarter turn clockwise, offsets and all */
  rotateLandingSpot() {
    const eye = this.eyeobj;
    if (!eye) return;
    eye.dir = turnCW(eye.dir);
    for (const I of eye.placementImages) [I.dx, I.dy] = [I.dy, -I.dx];
    [this.xOffset, this.yOffset] = [this.yOffset, -this.xOffset];
    this.checkLandingSpot();
  }

  /** checkLandingSpot(): colour each tile of the footprint and say whether the whole thing fits */
  checkLandingSpot(): DockerLanding {
    const eye = this.eyeobj;
    const eyeturf = eye?.getTurf();
    const sh = this.shuttlePort;
    if (!eye || !eyeturf || !sh) return DockerLanding.Blocked;
    const lvl = world.level(eyeturf.z);
    if (!lvl || this.lockedLevelTraits.includes(lvl.trait as LevelTrait)) return DockerLanding.Blocked;
    let result = DockerLanding.Clear;
    const [x0, y0, x1, y1] = portCoords(sh, eye.x - this.xOffset, eye.y - this.yOffset, eye.dir);
    const overlappers = dockOverlap(x0, y0, x1, y1, eye.z);
    for (const I of eye.placementImages) {
      const T = world.turfAt(eyeturf.x + I.dx, eyeturf.y + I.dy, eyeturf.z);
      switch (this.checkLandingTurf(T, overlappers)) {
        case DockerLanding.Clear:
          I.state = "green";
          break;
        case DockerLanding.BlockedByHiddenPort:
          I.state = "green";
          if (result === DockerLanding.Clear) result = DockerLanding.BlockedByHiddenPort;
          break;
        default:
          I.state = "red";
          result = DockerLanding.Blocked;
      }
    }
    eye.updateIcon();
    return result;
  }

  /** checkLandingTurf(): the map's edge, the whitelisted turfs, and other docks' bounds */
  checkLandingTurf(T: Turf | null, overlappers: Map<DockingPort, DockOverlap>): DockerLanding {
    const sh = this.shuttlePort!;
    const maxx = Math.max(...world.levels.map((l) => l.width));
    const maxy = Math.max(...world.levels.map((l) => l.height));
    // Too close to the map edge is never allowed
    if (!T || T.x <= 10 || T.y <= 10 || T.x >= maxx - 10 || T.y >= maxy - 10) return DockerLanding.Blocked;
    // If it's one of our shuttle areas assume it's ok to be there
    if (sh.turfs().some((S) => S.area === T.area)) return DockerLanding.Clear;
    let result = DockerLanding.Clear;
    // See if the turf is hidden from us
    const hiddenTurfInfo = this.seeHidden ? undefined : hiddenShuttleTurfs.get(turfKey(T));
    if (hiddenTurfInfo) result = DockerLanding.BlockedByHiddenPort;
    if (this.landingTurfs.length) {
      const turfType = hiddenTurfInfo ? hiddenTurfInfo.type : T.type;
      if (!this.landingTurfs.some((w) => turfType === w || turfType.startsWith(`${w}/`))) return DockerLanding.Blocked;
    }
    // Checking for overlapping dock boundaries
    for (const [port, overlap] of overlappers) {
      if (port === this.myPort) continue;
      if (overlap.xs.has(T.x) && overlap.ys.has(T.y)) {
        if (!this.seeHidden && port.hidden) result = DockerLanding.BlockedByHiddenPort;
        else return DockerLanding.Blocked;
      }
    }
    return result;
  }

  /** connect_to_shuttle(): a console still on its default shuttle takes the one it was loaded on; the dock it
   * was loaded at is one it can jump to */
  override connectToShuttle(port: Shuttle | null, dock: DockingPort | null, _idnum: number, override = false) {
    if (port && (this.shuttleId === String(resolvedVars(this.type).shuttleId ?? "") || override)) {
      this.shuttleId = port.id;
      this.shuttlePortId = `${port.id}_custom`;
    }
    if (dock) this.jumpPorts.add(String(dock.mapId));
  }

  /** camera_jump/shuttle_docker: to a dock it knows on its levels, or an unlocked navigation beacon */
  protected override async jump(user: Mob) {
    const eye = this.eyeobj;
    if (!eye || !(user instanceof Living)) return;
    this.playSound("sound/machines/terminal_prompt_deny.ogg", 25, false);
    const L = new Map<string, Turf | null>();
    for (const [id, S] of docks) {
      if (this.zLock.length && !this.zLock.includes(S.z)) continue;
      if (this.jumpPorts.has(id)) L.set(`(${L.size})${S.name}`, S.getTurf());
    }
    for (const navBeacon of navigationBeacons) {
      const lvl = world.level(navBeacon.z);
      // The first beacon somewhere it can't go ends the list
      if (!navBeacon.z || !lvl || this.lockedLevelTraits.includes(lvl.trait as LevelTrait)) break;
      if (!navBeacon.locked) L.set(`(${L.size}) ${navBeacon.name} located: ${navBeacon.x} ${navBeacon.y} ${navBeacon.z}`, navBeacon.getTurf());
      else L.set(`(${L.size}) ${navBeacon.name} locked`, null);
    }
    this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
    const selected = await prompts.choose(user, "Choose location to jump to", [...L.keys()]);
    if (this.destroyed || user.destroyed) return;
    this.playSound("terminal_type", 25, false);
    if (selected) {
      const T = L.get(selected);
      if (T) {
        this.playSound("sound/machines/terminal_prompt_confirm.ogg", 25, false);
        eye.setEyeLoc(T);
        user.toChat(`<span class='notice'>Jumped to ${selected}</span>`);
        user.overlayFullscreen("flash", Fullscreen.FlashStatic);
        user.clearFullscreen("flash", 3);
      }
    } else this.playSound("sound/machines/terminal_prompt_deny.ogg", 25, false);
  }

  /** update_hidden_docking_ports(): a console that can't see hidden ports redraws them for its user */
  updateHiddenDockingPorts() {
    if (!this.seeHidden && this.currentUser?.client) this.eyeobj?.updateIcon();
  }
}

world.events.on("hiddenDockingPortsChanged", () => {
  for (const C of navigationComputers) C.updateHiddenDockingPorts();
});

registerType("/obj/machinery/computer/camera_advanced/shuttle_docker", ShuttleDocker);
registerType("/mob/camera/aiEye/remote/shuttle_docker", DockerEye);
