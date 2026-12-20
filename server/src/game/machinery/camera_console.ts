// The security camera console and telescreens. Ported from game/machinery/computer/camera.dm.
// Using one asks which camera to look through (on the console's networks), and keeps asking: the view jumps to
// that camera until the user cancels, walks away, or the camera stops working.
import { Fullscreen } from "../../engine/fullscreen";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Computer } from "./computer";
import { BROKEN, NOPOWER } from "./machinery";
import { Camera } from "./camera";
import { cameranet } from "../silicon/cameranet";
import { prompts } from "../input";
import { pick } from "../util";

/** /obj/machinery/computer/security */
export class CameraConsole extends Computer {
  override type = "/obj/machinery/computer/security";
  lastPic = 1;
  network: string[] = ["ss13"];
  /** Who's using the console, and the camera they're on */
  watchers = new Map<Mob, Camera>();
  /** Usable from anywhere in view (cyborgs always are) */
  longRanged = false;

  override initialize() {
    // The challenge away mission maps its telescreens with network = "": no network, so nothing to watch
    if (!Array.isArray(this.network)) this.network = [];
    this.network = this.network.map((n) => n.toLowerCase());
    super.initialize();
  }

  /** connect_to_shuttle(): the networks get the shuttle's number */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    this.network = this.network.map((n) => `${idnum}${n}`);
  }

  /** check_eye(): every Life(), the viewer is dropped if they can't keep watching */
  checkEye(user: Mob) {
    const blind = (user as Mob & { eyeBlind?: number }).eyeBlind;
    if (this.stat & (NOPOWER | BROKEN) || user.incapacitated() || blind) return void user.unsetMachine();
    const C = this.watchers.get(user);
    if (!C || !C.canUse()) return void user.unsetMachine();
    if (user.isType("/mob/living/silicon/robot") || this.longRanged) {
      if (!world.inView(this, user)) user.unsetMachine();
      return;
    }
    if (!user.isType("/mob/living/silicon") && !user.adjacent(this)) user.unsetMachine();
  }

  /** on_unset_machine() */
  onUnsetMachine(user: Mob) {
    this.watchers.delete(user);
    user.resetPerspective(null);
  }

  override destroy() {
    // Properly reset the view of anyone watching
    for (const M of [...this.watchers.keys()]) M.unsetMachine();
    super.destroy();
  }

  override attackHand(user: Mob) {
    this.interact(user);
    return true;
  }
  override attackAI(user: Mob) {
    this.interact(user);
    return true;
  }

  /** interact() */
  interact(user: Mob) {
    if (this.stat) return;
    if (!user.isType("/mob/living/silicon") && !this.longRanged && !user.adjacent(this)) return;
    user.setMachine(this);
    const cameraList = this.getAvailableCameras();
    if (!this.watchers.has(user)) {
      // Start on the first usable camera, then let them choose
      for (const C of cameraList.values()) {
        if (C instanceof Camera && C.canUse()) {
          this.watchers.set(user, C);
          break;
        }
      }
      if (!this.watchers.has(user)) return void user.unsetMachine();
    }
    this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
    void this.useCameraConsole(user);
  }

  /** use_camera_console(): pick a camera, look through it, and ask again */
  async useCameraConsole(user: Mob) {
    const cameraList = this.getAvailableCameras();
    const t = await prompts.choose(user, "Which camera should you change to?", [...cameraList.keys()]);
    // Disconnected from the console, or using another machine, while choosing
    if (user.machine !== this) return;
    if (!t || t === "Cancel") {
      user.unsetMachine();
      this.playSound("sound/machines/terminal_off.ogg", 25, false);
      return;
    }
    const C = cameraList.get(t);
    if (!(C instanceof Camera)) return void user.unsetMachine();
    let fail = !C.canUse() || user.machine !== this || !!(user as Mob & { eyeBlind?: number }).eyeBlind || user.incapacitated();
    if (!fail && (user.isType("/mob/living/silicon/robot") || this.longRanged)) fail = !world.inView(this, user);
    else if (!fail && !user.isType("/mob/living/silicon") && !user.adjacent(this)) fail = true;
    if (fail) return void user.unsetMachine();
    this.playSound("sound/machines/terminal_prompt_confirm.ogg", 25, false);
    const ai = user as Mob & { aiEye?: { setEyeLoc(t: unknown): void } | null };
    if (user.isType("/mob/living/silicon/ai") && ai.aiEye) {
      ai.aiEye.setEyeLoc(C.getTurf());
      user.eye = ai.aiEye as unknown as Mob["eye"];
    } else {
      user.resetPerspective(C);
      user.overlayFullscreen("flash", Fullscreen.FlashStatic);
      user.clearFullscreen("flash", 5);
    }
    this.watchers.set(user, C);
    this.usePowerOnce(50);
    this.addTimer(() => void this.useCameraConsole(user), 500);
  }

  /** get_available_cameras(): the cameras on our networks, by tag; off-station consoles only see their level */
  getAvailableCameras(): Map<string, Camera | "Cancel"> {
    const away = (z: number) => world.level(z)?.trait === "away";
    const L = [...cameranet.cameras].filter((C): C is Camera => C instanceof Camera && !((away(this.z) || away(C.z)) && C.z !== this.z));
    L.sort((a, b) => String(a.cTag ?? "").localeCompare(String(b.cTag ?? "")));
    const D = new Map<string, Camera | "Cancel">([["Cancel", "Cancel"]]);
    for (const C of L) if (C.network.some((n) => this.network.includes(n))) D.set(`${C.cTag}${C.status ? "" : " (Deactivated)"}`, C);
    return D;
  }
}

/** /obj/machinery/computer/security/telescreen */
export class Telescreen extends CameraConsole {
  override type = "/obj/machinery/computer/security/telescreen";
  override updateIconState() {
    this.iconState = `telescreen${this.stat & BROKEN ? "b" : ""}`;
  }
  override buildOverlays() {
    return [];
  }
}

/** /obj/machinery/computer/security/telescreen/entertainment: the thunderdome on the big screen, usable from afar */
export class EntertainmentTelescreen extends Telescreen {
  override type = "/obj/machinery/computer/security/telescreen/entertainment";
  override longRanged = true;
  iconStateOff = "entertainment_blank";
  iconStateOn = "entertainment";
  /** Whether a fight is being shown */
  private live = false;
  /** On air while it has power, not only during the fights */
  override updateIconState() {
    this.iconState = this.stat & (NOPOWER | BROKEN) ? this.iconStateOff : this.iconStateOn;
  }
  /** BigClick(): clicking it from a distance still works */
  bigClick(user: Mob) {
    this.interact(user);
  }
  /** notify(): the fight is on */
  notify(on: boolean) {
    if (on && !this.live) this.say(pick(["Feats of bravery live now at the thunderdome!", "Two enter, one leaves! Tune in now!", "Violence like you've never seen it before!", "Spears! Camera! Action! LIVE NOW!"]));
    this.live = on;
  }
}

world.events.on("thunderdomeTelescreens", (on: boolean) => {
  for (const TV of world.instancesOf(EntertainmentTelescreen)) TV.notify(on);
});

registerType("/obj/machinery/computer/security", CameraConsole);
registerType("/obj/machinery/computer/security/telescreen", Telescreen);
registerType("/obj/machinery/computer/security/telescreen/entertainment", EntertainmentTelescreen);

// BigClick() on COMSIG_CLICK: the entertainment monitor is used by clicking it from anywhere in view
world.events.on("atomClick", (target: unknown, mob: Mob) => {
  if (target instanceof EntertainmentTelescreen) target.bigClick(mob);
});
