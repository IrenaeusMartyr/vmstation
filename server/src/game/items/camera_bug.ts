// The camera bug (devices/camera_bug.dm): look through any station camera from the palm of your hand. A camera you've
// bugged can also be knocked out from it. Its monitor mode lists what the camera sees, and a tracking mode would follow
// one of them from camera to camera, but the links to those (and back out of them) are missing their src= and lead
// nowhere, as they did in the original.
import { escapeHtml, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { Camera } from "../machinery/camera";
import { cameranet } from "../silicon/cameranet";
import { openUI, closeUIFor, type UIHost } from "../ui";

const e = escapeHtml;

/** BUGMODE_* */
export enum BugMode {
  List = 0,
  Monitor = 1,
  Track = 2,
}

/** The networks it can tap */
const BUG_NETWORKS = ["ss13", "mine", "rd", "labor", "toxins", "minisat"];

/** A link to one of its own actions */
const link = (label: string, p: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${JSON.stringify(p)}'>${label}</a>`;
/** `?[REF(src)];...`: no src=, so it goes nowhere */
const deadLink = (label: string) => `<a href='#'>${label}</a>`;

/** /obj/item/camera_bug */
export class CameraBug extends Item implements UIHost {
  override type = "/obj/item/camera_bug";
  current: Camera | null = null;
  /** last_net_update: never set again, so the camera list is rebuilt every time it's asked for */
  lastNetUpdate = 0;
  buggedCameras = new Map<string, Camera>();
  trackMode = BugMode.List;
  lastTracked = 0;
  refreshInterval = 5000;
  trackedName: string | null = null;
  tracking: Atom | null = null;
  lastFound: string | null = null;
  lastSeen = 0;
  uiKind = "browse";
  uiWindowKey = "camerabug";

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    this.getCameras();
    for (const camera of this.buggedCameras.values()) if (camera.bug === this) camera.bug = null;
    this.buggedCameras.clear();
    this.tracking = null;
    super.destroy();
  }

  override attackSelf(user: Mob) {
    user.setMachine(this);
    this.interact(user);
  }
  interact(user: Mob) {
    openUI(user, this);
  }

  /** check_eye() */
  checkEye(user: Mob) {
    if (this.loc !== user || user.incapacitated() || (user instanceof Living && user.eyeBlind) || !this.current) {
      user.unsetMachine();
      return false;
    }
    const tUser = user.loc?.getTurf();
    const tCurrent = this.current.getTurf();
    if (!tUser || !tCurrent || tUser.z !== tCurrent.z || !this.current.canUse()) {
      user.toChat(`<span class='danger'>${e(this.name)} has lost the signal.</span>`);
      this.current = null;
      user.unsetMachine();
      return false;
    }
    return true;
  }
  onUnsetMachine(user: Mob) {
    user.resetPerspective(null);
  }

  /** get_cameras(): every working camera on the networks it taps, by tag */
  getCameras() {
    if (world.time > this.lastNetUpdate + 10000) {
      this.buggedCameras = new Map();
      for (const camera of cameranet.cameras) {
        if (!(camera instanceof Camera) || camera.stat || !camera.canUse()) continue;
        if (camera.network.some((n) => BUG_NETWORKS.includes(n))) this.buggedCameras.set(camera.cTag ?? "", camera);
      }
    }
    return new Map([...this.buggedCameras].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }

  /** menu() */
  menu(cameras: Map<string, Camera>): string {
    if (!cameras.size) return "No bugged cameras found.";
    switch (this.trackMode) {
      case BugMode.List: {
        let html = `<h3>Select a camera:</h3> ${link("[Cancel camera view]", { view: "" })}<hr><table>`;
        for (const [entry, C] of cameras) {
          let functions = ` - ${link("[Monitor]", { monitor: C.id })}`;
          if (C.bug === this) functions += ` ${link("[Disable]", { emp: C.id })}`;
          html += `<tr><td>${link(e(entry), { view: C.id })}</td><td>${functions}</td></tr>`;
        }
        return html;
      }
      case BugMode.Monitor:
        if (!this.current) {
          this.trackMode = BugMode.List;
          return this.menu(cameras);
        }
        return `Analyzing Camera '${e(this.current.cTag ?? "")}' ${deadLink("[Select Camera]")}<br>${this.cameraReport()}`;
      case BugMode.Track: {
        if (!this.tracking) {
          this.trackMode = BugMode.List;
          return this.menu(cameras);
        }
        let html = `Tracking '${e(this.trackedName ?? "")}'  ${deadLink("[Cancel Tracking]")}  ${link("[Cancel camera view]", { view: "" })}<br>`;
        if (this.lastFound) {
          const timeDiff = Math.floor((world.time - this.lastSeen) / 15000);
          const C = this.buggedCameras.get(this.lastFound);
          const outstring = C ? deadLink(e(this.lastFound)) : e(this.lastFound);
          if (!timeDiff) html += `Last seen near ${outstring} (now)<br>`;
          else {
            // 15 second intervals ~ 1/4 minute
            const m = Math.floor(timeDiff / 4);
            const s = (timeDiff - 4 * m) * 15;
            html += `Last seen near ${outstring} (${m}:${s || "00"} minute${m === 1 ? "" : "s"} ago)<br>`;
          }
          // Checks to see if the camera has a bug
          if (C && C.bug === this) html += link("[Disable]", { emp: C.id });
        } else html += "Not yet seen.";
        return html;
      }
    }
  }

  /** get_seens(): what the camera can see */
  getSeens(): Atom[] | null {
    const C = this.current;
    if (!C || !C.canUse()) return null;
    const seen: Atom[] = [];
    for (const T of C.canSee()) seen.push(T, ...T.contents);
    return seen;
  }

  /** camera_report() */
  cameraReport() {
    const seen = this.getSeens();
    if (!seen?.length) return "Camera Offline<br>";
    let dat = "";
    const names = new Map<string, number>();
    const entry = (A: Atom) => {
      const n = (names.get(A.name) ?? 0) + 1;
      names.set(A.name, n);
      dat += n > 1 ? `${e(A.name)} (${n})` : e(A.name);
    };
    // god help you if you see more than one
    for (const S of seen) {
      if (!S.isType("/obj/singularity")) continue;
      entry(S);
      dat += ` (Stage ${Math.floor(((S as Atom & { currentSize?: number }).currentSize ?? 1) / 2) + 1})`;
      dat += ` ${deadLink("[Track]")}<br>`;
    }
    for (const M of seen) {
      if (!M.isType("/obj/mecha")) continue;
      entry(M);
      dat += ` ${deadLink("[Track]")}<br>`;
    }
    for (const M of seen) {
      if (!(M instanceof Living)) continue;
      entry(M);
      if (M.lying) dat += M.buckledTo ? " (Sitting)" : " (Laying down)";
      dat += ` ${deadLink("[Track]")}<br>`;
    }
    return dat || "No motion detected.";
  }

  uiTitle() {
    return "Camera Bug";
  }
  uiCanUse(user: Mob) {
    return this.loc === user;
  }
  uiData() {
    return { html: this.menu(this.getCameras()) };
  }

  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (user !== this.loc) {
      user.unsetMachine();
      closeUIFor(user, this);
      return false;
    }
    user.setMachine(this);
    if ("mode" in params) this.trackMode = Number(params.mode) as BugMode;
    if ("monitor" in params) {
      const C = this.cameraByRef(params.monitor);
      if (C) {
        if (!this.sameZLevel(C, user)) return false;
        this.trackMode = BugMode.Monitor;
        this.current = C;
        user.resetPerspective(null);
      }
    }
    if ("track" in params) {
      const seen = this.getSeens();
      const A = seen?.find((a) => a.id === Number(params.track));
      if (A && this.current) {
        this.tracking = A;
        this.trackedName = A.name;
        this.lastFound = this.current.cTag;
        this.lastSeen = world.time;
        this.trackMode = BugMode.Track;
      }
    }
    if ("emp" in params) {
      const C = this.cameraByRef(params.emp);
      if (C && C.bug === this) {
        if (!this.sameZLevel(C, user)) return false;
        C.empAct(1);
        C.bug = null;
        this.buggedCameras.delete(C.cTag ?? "");
      }
      return true;
    }
    if ("view" in params) {
      const C = this.cameraByRef(params.view);
      if (C) {
        if (!this.sameZLevel(C, user)) return false;
        if (!C.canUse()) {
          user.toChat("<span class='warning'>Something's wrong with that camera!  You can't get a feed.</span>");
          return false;
        }
        this.current = C;
        this.addTimer(() => {
          if (this.checkEye(user)) user.resetPerspective(C);
          else {
            user.unsetMachine();
            closeUIFor(user, this);
          }
        }, 600);
        return true;
      }
      user.unsetMachine();
    }
    return true;
  }

  /** The window closed: Topic(close) */
  closed(user: Mob) {
    user.unsetMachine();
    this.current = null;
  }

  /** locate(ref) in flatten_list(bugged_cameras) */
  private cameraByRef(ref: unknown) {
    const id = Number(ref);
    for (const C of this.buggedCameras.values()) if (C.id === id) return C;
    return null;
  }

  /** same_z_level() */
  sameZLevel(C: Camera, user: Mob) {
    const tCam = C.getTurf();
    const tBug = this.loc?.getTurf();
    if (!tBug || !tCam || tCam.z !== tBug.z) {
      user.toChat("<span class='warning'>You can't get a signal!</span>");
      return false;
    }
    return true;
  }

  process() {
    if (this.trackMode === BugMode.List || world.time < this.lastTracked + this.refreshInterval) return;
    this.lastTracked = world.time;
    if (this.trackMode !== BugMode.Track) return;
    // search for the target. It is tricked if their name appears to change; better than tracking you relentlessly
    const tracking = this.tracking;
    if (!tracking) return;
    if (tracking.name !== this.trackedName) {
      // Hiding their identity, tricksy
      if (!(tracking instanceof Living)) return;
      // we saw them disguised before, or they're still ID'd
      const stillUnknown = this.trackedName === "Unknown" && tracking.name.includes("Unknown");
      const stillIdd = this.trackedName === tracking.realName && tracking.name.includes(tracking.realName);
      if (!stillUnknown && !stillIdd) return;
    }
    const trackingCams = [...this.getCameras().values()];
    for (const C of trackingCams) {
      // view(tracking) & the cameras
      if (!world.inView(tracking, C)) continue;
      // target may have xray, that doesn't make them visible to cameras
      if (!world.inView(C, tracking)) continue;
      if (C.canUse()) {
        this.lastFound = C.cTag;
        this.lastSeen = world.time;
        break;
      }
    }
  }
}

world.events.on("uiClosed", (p: { mob: Mob | null }, id: string) => {
  const m = /^atom-(\d+)-camerabug$/.exec(id);
  if (!m || !p.mob) return;
  const bug = world.get(Number(m[1]));
  if (bug instanceof CameraBug) bug.closed(p.mob);
});

registerType("/obj/item/camera_bug", CameraBug);
