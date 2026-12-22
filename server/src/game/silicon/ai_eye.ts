// The AI's eye (modules/mob/living/silicon/ai/freelook/eye.dm)
import { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import type { AI } from "../mobs/silicon";
import { siliconReach } from "./reach";
import { USE_STATIC_NONE, USE_STATIC_OPAQUE, type CameraChunk } from "./cameranet";

/** world.view, either side of the middle */
const VIEW_HALF = 7;

/** /mob/camera/aiEye (freelook/eye.dm): the invisible mob the AI looks around the station with. As it moves it
 * streams the camera net's chunks around it, which decides what the AI sees and what shows as static */
export class AIEye extends Mob {
  override type = "/mob/camera/aiEye";
  override density = false;
  ai: AI | null = null;
  visibleCameraChunks = new Set<CameraChunk>();
  relaySpeech = false;
  useStatic = USE_STATIC_OPAQUE;
  staticVisibilityRange = 16;
  aiDetectorVisible = true;
  aiDetectorColor = "#FF0000";

  override initialize() {
    super.initialize();
    // INVISIBILITY_MAXIMUM until the AI makes it visible to observers
    this.invisibility = 101;
    this.icon = "icons/mob/cameramob";
    this.iconState = "ai_camera";
    this.mouseOpacity = 0;
    aiEyes.add(this);
    this.setEyeLoc(this.loc, true);
  }

  /** setLoc(): move the eye and stream the chunks around its new position */
  setEyeLoc(T: Atom | null, forceUpdate = false) {
    const ai = this.ai;
    if (!ai) return;
    if (!ai.loc?.isTurf()) return;
    const turf = T?.getTurf() ?? null;
    if (!forceUpdate && turf === this.getTurf()) return;
    if (turf && !siliconReach.mayLook(ai, turf)) return;
    this.glideMs = 0;
    super.forceMove(turf);
    this.afterMoved();
  }

  /** Everything setLoc() does after the move: other code (holopads, cores) moves the eye directly too */
  afterMoved() {
    const ai = this.ai;
    if (!ai) return;
    if (this.useStatic !== USE_STATIC_NONE) ai.cameraVisibility(this);
    if (ai.client && !ai.multicamOn) ai.eye = this;
    world.events.emit("aiEyeMoved", ai, this);
    if (ai.cameraLightOn) ai.lightCameras();
    ai.masterMulticam?.refreshView();
  }

  override forceMove(dest: Atom | null): boolean {
    const T = dest?.getTurf();
    if (this.ai && T && !siliconReach.mayLook(this.ai, T)) return false;
    const r = super.forceMove(dest);
    this.afterMoved();
    return r;
  }

  /** Move(): the eye doesn't walk */
  override canMove() {
    return false;
  }

  /** get_visible_turfs(): the block of turfs its viewer sees around it */
  visibleBlock(): { x0: number; y0: number; x1: number; y1: number } | null {
    const T = this.loc;
    if (!T?.isTurf()) return null;
    const view = this.getViewerClient()?.viewRange ?? VIEW_HALF;
    const lvl = world.level(T.z);
    const size = view * 2 + 1;
    const x0 = Math.max(1, T.x - view);
    const y0 = Math.max(1, T.y - view);
    return { x0, y0, x1: Math.min(lvl?.width ?? x0 + size - 1, x0 + size - 1), y1: Math.min(lvl?.height ?? y0 + size - 1, y0 + size - 1) };
  }

  getViewerClient() {
    return this.ai?.client ?? null;
  }

  override destroy() {
    if (this.ai) {
      this.ai.allEyes.delete(this);
      this.ai = null;
    }
    for (const c of [...this.visibleCameraChunks]) c.remove(this);
    aiEyes.delete(this);
    super.destroy();
  }
}

/** GLOB.aiEyes */
export const aiEyes = new Set<AIEye>();

registerType("/mob/camera/aiEye", AIEye);
