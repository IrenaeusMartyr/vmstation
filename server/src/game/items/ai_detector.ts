// The AI detector (multitool.dm's /obj/item/multitool/ai_detect): a syndicate device disguised as a multitool. It works
// out every second whether an AI is watching it, and its HUD shows the camera static around it seen through, with the
// blocks of turfs each AI eye is looking at tinted in the eye's colour.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { distance } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { game } from "../hooks";
import { ActionCheck, ItemAction } from "../action";
import { Multitool } from "./multitool";
import { RemoteEye, UseStatic } from "../machinery/camera_advanced";
import { cameranet, transparentStaticEyes } from "../silicon/cameranet";
import { aiEyes } from "../mobs/silicon";

/** PROXIMITY_*: what the detector has picked up */
export enum Proximity {
  None = "",
  OnScreen = "_red",
  Near = "_yellow",
}

/** The plane master alpha of the camera static with the HUD on */
const HUD_STATIC_ALPHA = 150;

/** GLOB.huds[DATA_HUD_AI_DETECT].hudusers */
const hudUsers = new Set<Mob>();

/** /mob/camera/aiEye/remote/ai_detector: follows the detector around to stream the static near it */
export class AIDetectorEye extends RemoteEye {
  override type = "/mob/camera/aiEye/remote/ai_detector";
  override useStatic = UseStatic.Transparent;
  override visibleIcon = false;

  override initialize() {
    super.initialize();
    this.name = "AI detector eye";
    transparentStaticEyes.add(this);
  }
  override destroy() {
    transparentStaticEyes.delete(this);
    for (const c of [...this.visibleCameraChunks]) c.remove(this);
    super.destroy();
  }
}

/** /datum/action/item_action/toggle_multitool */
class ToggleMultitoolAction extends ItemAction {
  override name = "Toggle AI detector HUD";
  override checkFlags: number = ActionCheck.None;

  constructor(override readonly target: AIDetector) {
    super(target);
  }

  override trigger(): boolean {
    if (!super.trigger()) return false;
    this.target.toggleHud(this.owner);
    return true;
  }
}

/** /obj/item/multitool/ai_detect */
export class AIDetector extends Multitool {
  override type = "/obj/item/multitool/ai_detect";
  trackCooldown = 0;
  /** How often it checks for proximity */
  trackDelay = 10;
  detectState = Proximity.None;
  /** Glows red when inside */
  rangealert = 8;
  /** Glows yellow when inside */
  rangewarning = 20;
  hudOn = false;
  eye: AIDetectorEye | null = null;
  toggleAction: ToggleMultitoolAction | null = null;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
    this.eye = world.spawn<AIDetectorEye>("/mob/camera/aiEye/remote/ai_detector", null);
    this.toggleAction = new ToggleMultitoolAction(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    const holder = this.loc;
    if (this.hudOn && holder?.isType("/mob")) this.removeHud(holder as Mob);
    this.toggleAction?.qdel();
    this.toggleAction = null;
    this.eye?.qdel();
    this.eye = null;
    super.destroy();
  }

  /** ui_action_click(): the action does the toggling itself */
  uiActionClick(_user: Mob, _action: ItemAction) {}

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    // item_action_slot_check(): not in a bag or round the ankles
    if (slot !== "in_backpack" && slot !== "legcuffed") this.toggleAction?.grant(user);
    if (this.hudOn) this.showHud(user);
  }
  override dropped(user: Mob) {
    this.toggleAction?.remove(user);
    super.dropped(user);
    if (this.hudOn) this.removeHud(user);
  }

  process() {
    if (this.trackCooldown > world.time) return;
    this.detectState = Proximity.None;
    if (this.eye?.eyeUser) this.eye.setEyeLoc(this.getTurf());
    this.multitoolDetect();
    this.trackCooldown = world.time + this.trackDelay;
  }

  toggleHud(user: Mob | null) {
    this.hudOn = !this.hudOn;
    user?.toChat(`<span class='notice'>You toggle the ai detection HUD on ${this.name} ${this.hudOn ? "on" : "off"}.</span>`);
    if (this.hudOn) this.showHud(user);
    else this.removeHud(user);
  }

  showHud(user: Mob | null) {
    if (!user || !this.eye) return;
    user.cameraStaticAlpha = HUD_STATIC_ALPHA;
    hudUsers.add(user);
    this.eye.eyeUser = user;
    this.eye.setEyeLoc(this.getTurf());
  }

  removeHud(user: Mob | null) {
    if (!user) return;
    user.cameraStaticAlpha = 255;
    hudUsers.delete(user);
    if (this.eye) {
      this.eye.setEyeLoc(null);
      this.eye.eyeUser = null;
    }
  }

  /** multitool_detect() */
  multitoolDetect() {
    const ourTurf = this.getTurf();
    for (const E of aiEyes) {
      if (E.ai?.cameraFollow === this) {
        this.detectState = Proximity.OnScreen;
        break;
      }
    }
    if (this.detectState || !ourTurf) return;
    const chunk = cameranet.chunkGenerated(ourTurf.x, ourTurf.y, ourTurf.z);
    if (!chunk?.seenby.size) return;
    for (const A of chunk.seenby) {
      if (!aiEyes.has(A as never) || !(A as { aiDetectorVisible?: boolean }).aiDetectorVisible) continue;
      const detectTurf = A.getTurf();
      if (!detectTurf) continue;
      if (distance(ourTurf, detectTurf) < this.rangealert) {
        this.detectState = Proximity.OnScreen;
        break;
      }
      if (distance(ourTurf, detectTurf) < this.rangewarning) {
        this.detectState = Proximity.Near;
        break;
      }
    }
  }
}

/** get_visible_turfs(): the block of the view around an eye, kept on the map */
function visibleBlock(eye: Turf, view: number) {
  const lvl = world.level(eye.z);
  const size = view * 2 + 1;
  const x0 = Math.max(1, eye.x - view);
  const y0 = Math.max(1, eye.y - view);
  return { x0, y0, x1: Math.min(lvl?.width ?? x0 + size - 1, x0 + size - 1), y1: Math.min(lvl?.height ?? y0 + size - 1, y0 + size - 1) };
}

// update_ai_detect_hud(): every eye the detector can see marks the turfs it looks at, for those with the HUD
game.aiDetectHud = (viewer: Mob) => {
  if (!hudUsers.has(viewer)) return null;
  const blocks: { x0: number; y0: number; x1: number; y1: number; color: string; z: number }[] = [];
  for (const E of aiEyes) {
    if (!E.aiDetectorVisible || !E.loc?.isTurf()) continue;
    const T = E.loc as Turf;
    blocks.push({ ...visibleBlock(T, E.ai?.viewRange() ?? 7), color: E.aiDetectorColor, z: T.z });
  }
  const z = viewer.getTurf()?.z;
  return blocks.filter((b) => b.z === z).map(({ z: _z, ...b }) => b);
};

registerType("/obj/item/multitool/ai_detect", AIDetector);
registerType("/mob/camera/aiEye/remote/ai_detector", AIDetectorEye);
