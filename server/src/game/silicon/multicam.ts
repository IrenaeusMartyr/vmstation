// The AI's multicamera mode (modules/mob/living/silicon/ai/multicam.dm): up to six picture-in-picture windows over an
// empty room, each with an eye of its own. The highlighted one follows the AI's main eye as it moves
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import type { Camera } from "../machinery/camera";
import type { AI } from "../mobs/silicon";
import { gameOptions } from "../gamemodes/game_options";
import { Landmark } from "../effects/effects";
import { PictureInPicture } from "../picture_in_picture";
import { AIEye } from "./ai_eye";
import { cameranet } from "./cameranet";

/** max_multicams */
const MAX_MULTICAMS = 6;
/** INVISIBILITY_OBSERVER */
const INVISIBILITY_OBSERVER = 60;

const DISABLED = "<span class='warning'>This action is currently disabled. Contact an administrator to enable this feature.</span>";

/** GLOB.ai_camera_room_landmark */
let roomLandmark: MulticamRoomLandmark | null = null;
export const multicamRoom = (): Atom | null => roomLandmark;

/** /obj/effect/landmark/ai_multicam_room: what the AI looks at behind its windows */
class MulticamRoomLandmark extends Landmark {
  override type = "/obj/effect/landmark/ai_multicam_room";
  override initialize() {
    super.initialize();
    roomLandmark?.qdel();
    roomLandmark = this;
  }
  override destroy() {
    if (roomLandmark === this) roomLandmark = null;
    super.destroy();
  }
}

/** /mob/camera/aiEye/pic_in_pic: the eye of a window, which streams the camera net and shows on the cameras near it */
class PictureEye extends AIEye {
  override type = "/mob/camera/aiEye/pic_in_pic";
  override aiDetectorColor = "#FFA500";
  screen: AIPicture | null = null;
  private camerasTelegraphed = new Set<Camera>();
  private telegraphCameras = true;
  private telegraphRange = 7;

  override initialize() {
    super.initialize();
    this.name = "Secondary AI Eye";
    this.invisibility = INVISIBILITY_OBSERVER;
    this.mouseOpacity = 1;
    this.iconState = "ai_pip_camera";
  }

  override getViewerClient() {
    return this.screen?.ai?.client ?? null;
  }

  override setEyeLoc(T: Atom | null) {
    this.glideMs = 0;
    this.forceMove(T?.getTurf() ?? null);
  }

  override afterMoved() {
    cameranet.visibility([this]);
    this.updateCameraTelegraphing();
  }

  override visibleBlock() {
    const B = this.screen?.block();
    return B ? { x0: B.x0, y0: B.yTop - B.h + 1, x1: B.x0 + B.w - 1, y1: B.yTop } : null;
  }

  /** update_camera_telegraphing(): the cameras it may be looking through show that they're in use */
  private updateCameraTelegraphing() {
    if (!this.telegraphCameras) return;
    const visible = new Set<Camera>();
    for (const CC of this.visibleCameraChunks) {
      for (const C of CC.cameras) if (C.canUse() && Math.max(Math.abs(C.x - this.x), Math.abs(C.y - this.y)) <= this.telegraphRange) visible.add(C as Camera);
    }
    for (const C of [...this.camerasTelegraphed]) if (!visible.has(C)) this.telegraph(C, false);
    for (const C of visible) if (!this.camerasTelegraphed.has(C)) this.telegraph(C, true);
  }

  private telegraph(C: Camera, on: boolean) {
    if (on) this.camerasTelegraphed.add(C);
    else this.camerasTelegraphed.delete(C);
    if (C.destroyed) return;
    C.inUseLights += on ? 1 : -1;
    C.updateIcon();
  }

  override destroy() {
    this.telegraphCameras = false;
    for (const C of [...this.camerasTelegraphed]) this.telegraph(C, false);
    super.destroy();
  }
}

/** /obj/screen/movable/pic_in_pic/ai */
export class AIPicture extends PictureInPicture {
  ai: AI | null = null;
  readonly aiEye: PictureEye;

  constructor() {
    super();
    this.aiEye = world.spawn<PictureEye>("/mob/camera/aiEye/pic_in_pic", null);
    this.aiEye.screen = this;
  }

  override qdel() {
    this.setAi(null);
    this.aiEye.qdel();
    super.qdel();
  }

  override click() {
    if (this.ai) selectMainMulticamWindow(this.ai, this);
  }

  override obscures(T: Turf): boolean {
    return !cameranet.checkTurfVis(T);
  }

  override setViewSize(width: number, height: number, doRefresh = true) {
    super.setViewSize(width, height, doRefresh);
    this.aiEye.staticVisibilityRange = Math.floor(Math.max(this.width, this.height) / 2) + 1;
    if (this.ai) cameranet.visibility([this.aiEye]);
  }

  override setViewCenter(target: Atom | null, doRefresh = true) {
    super.setViewCenter(target, doRefresh);
    this.aiEye.setEyeLoc(target);
  }

  override refreshView() {
    super.refreshView();
    this.aiEye.setEyeLoc(this.center);
  }

  setAi(newAi: AI | null) {
    const old = this.ai;
    if (old) {
      old.multicamScreens.delete(this);
      old.allEyes.delete(this.aiEye);
      if (old.masterMulticam === this) old.masterMulticam = null;
      if (old.multicamOn) this.unshowTo(old.client);
    }
    this.ai = newAi;
    if (newAi) {
      newAi.multicamScreens.add(this);
      newAi.allEyes.add(this.aiEye);
      if (newAi.multicamOn) this.showTo(newAi.client);
    }
  }
}

/** drop_new_multicam(): the New Camera button */
export function dropNewMulticam(ai: AI, silent = false): AIPicture | null {
  if (!gameOptions.allowAiMulticam) {
    if (!silent) ai.toChat(DISABLED);
    return null;
  }
  if (!ai.aiEye) return null;
  if (ai.multicamScreens.size >= MAX_MULTICAMS) {
    if (!silent) ai.toChat(`<span class='warning'>Cannot place more than ${MAX_MULTICAMS} multicamera windows.</span>`);
    return null;
  }
  const C = new AIPicture();
  C.setViewSize(3, 3, false);
  C.setViewCenter(ai.aiEye.getTurf());
  C.setAi(ai);
  if (!silent) ai.toChat("<span class='notice'>Added new multicamera window.</span>");
  return C;
}

/** toggle_multicam(): the Multicamera Mode button */
export function toggleMulticam(ai: AI) {
  if (!gameOptions.allowAiMulticam) return void ai.toChat(DISABLED);
  if (ai.multicamOn) endMulticam(ai);
  else startMulticam(ai);
}

function startMulticam(ai: AI) {
  if (ai.multicamOn || ai.aiRestorePowerRoutine || !ai.loc?.isTurf()) return;
  if (!roomLandmark) return void ai.toChat("<span class='warning'>This function is not available at this time.</span>");
  ai.multicamOn = true;
  ai.resetPerspective(roomLandmark);
  for (const P of ai.multicamScreens) P.showTo(ai.client);
  ai.toChat("<span class='notice'>Multiple-camera viewing mode activated.</span>");
}

export function endMulticam(ai: AI) {
  if (!ai.multicamOn) return;
  ai.multicamOn = false;
  selectMainMulticamWindow(ai, null);
  for (const P of ai.multicamScreens) P.unshowTo(ai.client);
  ai.resetPerspective();
  ai.toChat("<span class='notice'>Multiple-camera viewing mode deactivated.</span>");
}

/** select_main_multicam_window(): the eye goes to that window, which follows it from then on */
function selectMainMulticamWindow(ai: AI, P: AIPicture | null) {
  const master = ai.masterMulticam;
  if (master === P) return;
  if (master) {
    master.setViewCenter(ai.aiEye?.getTurf() ?? null, false);
    master.highlighted = false;
    ai.masterMulticam = null;
  }
  if (P && ai.aiEye) {
    P.highlighted = true;
    ai.aiEye.setEyeLoc(P.center?.getTurf() ?? null);
    P.setViewCenter(ai.aiEye);
    ai.masterMulticam = P;
  }
}

registerType("/obj/effect/landmark/ai_multicam_room", MulticamRoomLandmark);
registerType("/mob/camera/aiEye/pic_in_pic", PictureEye);
