// Advanced camera consoles (game/machinery/computer/camera_advanced.dm): a console that hands its user a remote eye
// to steer about (faster the longer it keeps moving), with buttons to end the view and jump between cameras. Walking
// off, losing power or being knocked out ends the view. Lock flags keep the eye to the station, mining or CentCom.
import { Fullscreen } from "../../engine/fullscreen";
import { dirOffset, type Appearance } from "@vmstation/shared";
import { world } from "../../engine/world";
import { Mob, SEE_INVISIBLE_LIVING, SEE_TURFS, SEE_BLACKNESS, type MobAction } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";
import { NOPOWER, BROKEN } from "./machinery";
import { Living } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { cameranet, type CameraChunk } from "../silicon/cameranet";
import { LevelTrait } from "../levels";
import { prompts } from "../input";
import { Camera } from "./camera";

/** CAMERA_LOCK_*: the levels a console's eye is kept to */
export enum CameraLock {
  Station = 1,
  Mining = 2,
  Centcom = 4,
  Reebe = 8,
}

/** USE_STATIC_*: whether the eye sees only what cameras see */
export enum UseStatic {
  None = 0,
  Transparent = 1,
  Opaque = 2,
}

/** INVISIBILITY_OBSERVER */
export const INVISIBILITY_OBSERVER = 60;
/** INVISIBILITY_MAXIMUM, an AI eye's */
export const INVISIBILITY_MAXIMUM = 100;
/** FLY_LAYER, where its user sees a visible eye */
const FLY_LAYER = 5;

/** /mob/camera/aiEye/remote: the console's eye */
/** What a remote eye looks out from: a console, or the holopad a holocall is answered at */
export interface EyeOrigin extends Atom {
  removeEyeControl(user: Mob): void;
}

export class RemoteEye extends Mob {
  override type = "/mob/camera/aiEye/remote";
  /** update_remote_sight(): turfs and blackness, and no ghosts through cameras */
  override updateRemoteSight(user: Mob): boolean {
    user.seeInvisible = SEE_INVISIBLE_LIVING; // can't see ghosts through cameras
    user.sight = SEE_TURFS | SEE_BLACKNESS;
    user.seeInDark = 2;
    return true;
  }
  override density = false;
  origin: EyeOrigin | null = null;
  eyeUser: Mob | null = null;
  eyeInitialized = false;
  useStatic = UseStatic.Opaque;
  /** visible_icon: its user sees it (user_image) */
  visibleIcon = false;
  /** Its invisibility: who else can see it. Its user always sees what it shows them, as the original's client
   * images do */
  eyeInvisibility = INVISIBILITY_MAXIMUM;
  visibleCameraChunks = new Set<CameraChunk>();
  staticVisibilityRange = 16;
  private sprint = 10;
  private cooldown = 0;
  acceleration = true;

  override initialize() {
    super.initialize();
    this.name = "Inactive Camera Eye";
    this.icon = "icons/mob/cameramob";
    this.iconState = "";
    this.mouseOpacity = 0;
    this.invisibility = 0;
  }

  visibleTo(m: Mob) {
    return m === this.eyeUser || m.viewSeeInvisible() >= this.eyeInvisibility;
  }

  /** Its user sees its icon above everything else if it has a visible icon, or as anyone would if they can */
  appearanceFor(m: Mob): Appearance {
    const ap = this.appearance();
    if (m !== this.eyeUser) return ap;
    if (this.visibleIcon) return { ...ap, layer: FLY_LAYER };
    return m.viewSeeInvisible() >= this.eyeInvisibility ? ap : { ...ap, state: "" };
  }

  /** setLoc(): the eye moves only while someone is looking through it */
  setEyeLoc(T: Turf | null, glide = false): void {
    if (!this.eyeUser) return;
    if (!T) {
      this.forceMove(null);
      if (this.useStatic !== UseStatic.None) cameranet.visibility([this]);
      return;
    }
    this.glideMs = glide ? 50 : 0;
    this.setLoc(T, glide);
    if (this.useStatic !== UseStatic.None) cameranet.visibility([this]);
    this.eyeMoved();
  }

  /** GetViewerClient(): its user's */
  getViewerMob() {
    return this.eyeUser;
  }

  /** What the eye sees changing as it goes */
  protected eyeMoved() {}

  /** relaymove(): a step, up to three at once the longer it keeps moving */
  remoteMove(_user: Mob, dir: number) {
    const initial = 10;
    const maxSprint = 50;
    if (this.cooldown && this.cooldown < Date.now()) this.sprint = initial;
    const [dx, dy] = dirOffset(dir);
    for (let i = 0; i < Math.max(this.sprint, initial); i += 20) {
      const t = this.getTurf();
      const step = t && world.turfAt(t.x + dx, t.y + dy, t.z);
      if (step) this.setEyeLoc(step, true);
    }
    this.cooldown = Date.now() + 500;
    this.sprint = this.acceleration ? Math.min(this.sprint + 0.5, maxSprint) : initial;
  }

  override destroy() {
    if (this.origin && this.eyeUser) this.origin.removeEyeControl(this.eyeUser);
    this.origin = null;
    super.destroy();
    this.eyeUser = null;
  }
}

/** /obj/machinery/computer/camera_advanced */
export class CameraAdvanced extends Computer {
  override type = "/obj/machinery/computer/camera_advanced";
  /** Lock use to these z levels */
  zLock: number[] = [];
  lockOverride = 0;
  eyeobj: RemoteEye | null = null;
  currentUser: Mob | null = null;
  networks = ["ss13"];
  /** The eye's type */
  protected eyeType = "/mob/camera/aiEye/remote";

  override initialize() {
    super.initialize();
    this.networks = this.networks.map((n) => n.toLowerCase());
    if (this.lockOverride & CameraLock.Station) this.zLock.push(...this.levelsNotLocked(LevelTrait.Station));
    if (this.lockOverride & CameraLock.Mining) this.zLock.push(...this.levelsNotLocked(LevelTrait.Mining));
    if (this.lockOverride & CameraLock.Centcom) this.zLock.push(...this.levelsNotLocked(LevelTrait.CentCom));
    if (this.lockOverride & CameraLock.Reebe) this.zLock.push(...this.levelsNotLocked(LevelTrait.Reebe));
  }

  /** z_lock |= SSmapping.levels_by_trait(): the levels not already in the lock */
  private levelsNotLocked(trait: LevelTrait) {
    return world.levelsWithTrait(trait).map((l) => l.z).filter((z) => !this.zLock.includes(z));
  }

  /** connect_to_shuttle(): a console on a shuttle watches that shuttle's own cameras */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number, _override = false) {
    if (this.isType("/obj/machinery/computer/camera_advanced/syndie")) return;
    this.networks = this.networks.map((n) => `${idnum}${n}`);
  }

  /** CreateEye() */
  createEye() {
    this.eyeobj = world.spawn<RemoteEye>(this.eyeType, null);
    this.eyeobj.origin = this;
  }

  /** The actions it grants, after the camera's own */
  protected consoleActions(_user: Mob): MobAction[] {
    return [];
  }

  /** GrantActions(): end the view and jump about, then the console's own */
  grantActions(user: Mob) {
    const acts: MobAction[] = [{ id: "camera_off", name: this.offName(), icon: "icons/mob/actions/actions_silicon", state: "camera_off", use: (m) => this.removeEyeControl(m) }];
    if (this.hasJumpAction()) acts.push({ id: "camera_jump", name: this.jumpName(), icon: "icons/mob/actions/actions_silicon", state: "camera_jump", use: (m) => void this.jump(m) });
    acts.push(...this.consoleActions(user));
    const ids = new Set(acts.map((a) => a.id));
    user.actions = [...user.actions.filter((a) => !ids.has(a.id)), ...acts];
    user.updateHud();
  }

  /** off_action's name */
  protected offName() {
    return "End Camera View";
  }

  /** jump_action: whether it has the button to jump about */
  protected hasJumpAction() {
    return true;
  }

  protected jumpName() {
    return "Jump To Camera";
  }

  /** camera_jump: to a camera on the console's networks (on its levels) */
  protected async jump(user: Mob) {
    const eye = this.eyeobj;
    if (!eye || !(user instanceof Living)) return;
    const cams = ([...cameranet.cameras] as Camera[]).filter((cam) => !this.zLock.length || this.zLock.includes(cam.z)).sort((a, b) => String(a.cTag ?? "").localeCompare(String(b.cTag ?? "")));
    const T = new Map<string, (typeof cams)[number]>();
    for (const netcam of cams) if (netcam.network.some((n) => this.networks.includes(n))) T.set(`${netcam.cTag}${netcam.canUse() ? "" : " (Deactivated)"}`, netcam);
    this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
    const camera = await prompts.choose(user, "Choose which camera you want to view", [...T.keys()]);
    const final = camera ? T.get(camera) : undefined;
    this.playSound("terminal_type", 25, false);
    if (final) {
      this.playSound("sound/machines/terminal_prompt_confirm.ogg", 25, false);
      eye.setEyeLoc(final.getTurf());
      // Shorter flash than normal since it's an ~~advanced~~ console!
      user.overlayFullscreen("flash", Fullscreen.FlashStatic);
      user.clearFullscreen("flash", 3);
    } else this.playSound("sound/machines/terminal_prompt_deny.ogg", 25, false);
  }

  /** remove_eye_control() */
  removeEyeControl(user: Mob) {
    const ids = new Set(["camera_off", "camera_jump", ...this.consoleActions(user).map((a) => a.id)]);
    user.actions = user.actions.filter((a) => !ids.has(a.id));
    user.updateHud();
    const eye = this.eyeobj;
    if (eye) for (const C of [...eye.visibleCameraChunks]) C.remove(eye);
    user.resetPerspective(null);
    if (eye) eye.eyeUser = null;
    user.remoteControl = null;
    this.currentUser = null;
    user.unsetMachine();
    this.playSound("sound/machines/terminal_off.ogg", 25, false);
  }

  /** check_eye(): walking off, losing power, blindness or being incapacitated ends it */
  checkEye(user: Mob) {
    const blind = user instanceof Living && user.eyeBlind > 0;
    if (this.stat & (NOPOWER | BROKEN) || (!user.adjacent(this) && !(user instanceof Silicon)) || blind || (user instanceof Living && user.incapacitated())) user.unsetMachine();
  }

  /** on_unset_machine() */
  onUnsetMachine(M: Mob) {
    if (M === this.currentUser) this.removeEyeControl(M);
  }

  override destroy() {
    this.currentUser?.unsetMachine();
    this.eyeobj?.qdel();
    super.destroy();
  }

  /** can_use() */
  canUse(_user: Mob): boolean {
    return true;
  }

  /** attack_hand(): interact() sets the machine first, then the console hands over its eye */
  override attackHand(user: Mob) {
    if (!this.isOperational()) return true;
    user.setMachine(this);
    if (this.currentUser) return user.toChat("<span class='warning'>The console is already in use!</span>"), true;
    if (!this.canUse(user)) return true;
    if (!this.eyeobj) this.createEye();
    const eye = this.eyeobj;
    if (!eye) return true;
    if (!eye.eyeInitialized) {
      let cameraLocation: Turf | null = null;
      const myturf = this.getTurf();
      if (eye.useStatic !== UseStatic.None) {
        if (myturf && (!this.zLock.length || this.zLock.includes(myturf.z)) && cameranet.checkTurfVis(myturf)) cameraLocation = myturf;
        else {
          for (const C of cameranet.cameras as Iterable<Camera>) {
            if (!C.canUse() || (this.zLock.length && !this.zLock.includes(C.z))) continue;
            if (C.network.some((n) => this.networks.includes(n))) {
              cameraLocation = C.getTurf();
              break;
            }
          }
        }
      } else {
        cameraLocation = myturf;
        if (myturf && this.zLock.length && !this.zLock.includes(myturf.z)) {
          // The middle of the largest level's bounds (world.maxx and maxy), on the first locked level
          const maxx = Math.max(...world.levels.map((l) => l.width));
          const maxy = Math.max(...world.levels.map((l) => l.height));
          cameraLocation = world.turfAt(Math.floor(maxx / 2), Math.floor(maxy / 2), this.zLock[0]);
        }
      }
      if (cameraLocation) {
        eye.eyeInitialized = true;
        this.giveEyeControl(user);
        eye.setEyeLoc(cameraLocation);
      } else user.unsetMachine();
    } else {
      this.giveEyeControl(user);
      eye.setEyeLoc(eye.getTurf());
    }
    return true;
  }

  override attackRobot(user: Mob) {
    return this.attackHand(user);
  }

  /** AIs would need to disable their own camera procs to use the console safely */
  override attackAI(_user: Mob) {
    return false;
  }

  /** give_eye_control() */
  giveEyeControl(user: Mob) {
    const eye = this.eyeobj!;
    this.grantActions(user);
    this.currentUser = user;
    eye.eyeUser = user;
    eye.name = `Camera Eye (${user.name})`;
    user.remoteControl = eye;
    user.resetPerspective(eye);
    eye.setEyeLoc(eye.getTurf());
  }
}

registerType("/obj/machinery/computer/camera_advanced", CameraAdvanced);
registerType("/mob/camera/aiEye/remote", RemoteEye);
