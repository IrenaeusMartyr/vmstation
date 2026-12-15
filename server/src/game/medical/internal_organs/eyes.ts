// Eyes (modules/surgery/organs/eyes.dm) and the carbon's update_sight() and tint (carbon.dm). The eyes decide how far
// into the dark their owner sees and what they see through; damaged eyes blur and impair sight and failed ones blind.
// Night vision eyes cycle how much darkness they let through, robotic eyes fill with static when EMPed, X-ray and
// thermal implants see through walls and people, flashlight eyes light the way at the cost of sight, and glowing
// eyes cast a beam of coloured light.
import { Fullscreen } from "../../../engine/fullscreen";
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Movable } from "../../../engine/movable";
import type { Item } from "../../../engine/item";
import { Trait } from "../../../engine/traits";
import { registerType } from "../../../engine/registry";
import { initial } from "../../../engine/typetree";
import { Carbon, Human } from "../../mobs/human";
import { Organ, ORGAN_FAILING, STANDARD_ORGAN_THRESHOLD, STANDARD_ORGAN_HEALING, STANDARD_ORGAN_DECAY, getOrgan } from "../organs";
import { prompts } from "../../input";
import { prob, clamp } from "../../util";

import { SEE_MOBS, SEE_OBJS, SEE_TURFS, LIGHTING_PLANE_ALPHA_VISIBLE, LIGHTING_PLANE_ALPHA_NV_TRAIT, LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE, LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE, LIGHTING_PLANE_ALPHA_INVISIBLE } from "../../../engine/mob";
export { SEE_MOBS, SEE_OBJS, SEE_TURFS, LIGHTING_PLANE_ALPHA_VISIBLE, LIGHTING_PLANE_ALPHA_NV_TRAIT, LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE, LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE, LIGHTING_PLANE_ALPHA_INVISIBLE };
/** SEE_INVISIBLE_LIVING: the eyes' default */
const SEE_INVISIBLE_LIVING = 25;
/** TINT_DARKENED, TINT_BLIND */
export const TINT_DARKENED = 2;
export const TINT_BLIND = 3;
/** Blindness sources */
export const EYE_DAMAGE = "eye_damage";
export { EYES_COVERED } from "../../../engine/traits";
import { EYES_COVERED } from "../../../engine/traits";

/** "FC0" or "#ffcc00" as a "#rrggbb" colour */
function hexColor(c: string): string {
  const s = c.replace(/^#/, "");
  if (s.length === 3) return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`;
  return `#${s}`;
}

export class Eyes extends Organ {
  override type = "/obj/item/organ/eyes";
  override slot = "eye_sight";
  override zone = "eyes";
  override healingFactor = STANDARD_ORGAN_HEALING;
  override decayFactor = STANDARD_ORGAN_DECAY;
  /** Half the usual health: blind at 30, so permanent blindness at 50 makes sense */
  override maxHealth = 0.5 * STANDARD_ORGAN_THRESHOLD;
  override highThreshold = 0.3 * STANDARD_ORGAN_THRESHOLD;
  override lowThreshold = 0.2 * STANDARD_ORGAN_THRESHOLD;
  sightFlags = 0;
  seeInDark = 2;
  tint = 0;
  /** A hex colour that overrides its owner's eye colour */
  eyeColor = "";
  eyeIconState = "eyes";
  oldEyeColor = "fff";
  /**
   * Whether eye_color is the owner's own colour, taken on insertion, rather than the eyes' override. vmstation:
   * eyes that took the owner's colour take it again when removed, so a colour the DNA set after insertion (a
   * clone's, which the pod's maiming takes out and puts back) goes with them instead of the pre-DNA colour.
   */
  private ownersColor = false;
  flashProtect = 0;
  seeInvisible = SEE_INVISIBLE_LIVING;
  lightingAlpha: number | null = null;
  noGlasses = false;
  /** Whether the eyes are suffering a negative effect */
  damaged = false;

  override onInsert(M: Carbon) {
    if (M instanceof Human) {
      this.oldEyeColor = M.eyeColor;
      if (this.eyeColor) {
        M.eyeColor = hexColor(this.eyeColor);
        M.updateIcon();
      } else {
        this.eyeColor = M.eyeColor;
        this.ownersColor = true;
      }
      if (M.hasTrait(Trait.NightVision) && this.lightingAlpha === null) this.lightingAlpha = LIGHTING_PLANE_ALPHA_NV_TRAIT;
    }
    updateTint(M);
    updateSight(M);
  }

  override onRemove(M: Carbon) {
    if (M instanceof Human && this.eyeColor) {
      if (this.ownersColor) this.eyeColor = M.eyeColor;
      M.eyeColor = this.oldEyeColor;
      M.updateIcon();
    }
    M.cureBlind(EYE_DAMAGE);
    M.cureNearsighted(EYE_DAMAGE);
    M.setBlindness(0);
    M.setBlurriness(0);
    this.damaged = false;
    // The organ is still in the body while Remove() runs; the sight update follows once it's out
    world.events.emit("eyesChanged", M);
  }

  /** on_life(): damaged eyes impair sight; failed eyes blind until healed */
  override onLife() {
    super.onLife();
    const C = this.owner;
    if (!C) return;
    // Fully damaged eyes can be repaired
    if (this.failing && this.damage < this.maxHealth) {
      this.organFlags &= ~ORGAN_FAILING;
      C.cureBlind(EYE_DAMAGE);
    }
    // From a laser in the eye to staring at the sun
    if (this.damage > 20) {
      this.damaged = true;
      if (this.failing) C.becomeBlind(EYE_DAMAGE);
      else if (this.damage > 30) C.overlayFullscreen("eye_damage", Fullscreen.Impaired, 2);
      else C.overlayFullscreen("eye_damage", Fullscreen.Impaired, 1);
    } else if (this.damaged) {
      // Once, so the screen isn't cleared over and over below 20 damage
      this.damaged = false;
      C.clearFullscreen("eye_damage");
    }
  }
}

/** Night vision eyes: an action cycles how much of the darkness they see through */
export class NightVisionEyes extends Eyes {
  override type = "/obj/item/organ/eyes/night_vision";
  override seeInDark = 8;
  override lightingAlpha: number | null = LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE;
  nightVision = true;
  get actionId() {
    return `eyes_${this.id}`;
  }
  override onInsert(M: Carbon) {
    super.onInsert(M);
    M.addAction({ id: this.actionId, name: `Use ${this.name}`, icon: this.icon, state: this.iconState, use: () => this.uiActionClick() });
  }
  override onRemove(M: Carbon) {
    M.removeAction(this.actionId);
    super.onRemove(M);
  }
  /** ui_action_click(): visible, mostly visible, mostly invisible, invisible, and round again */
  uiActionClick() {
    this.sightFlags = initial<number>(this.type, "sightFlags") ?? 0;
    switch (this.lightingAlpha) {
      case LIGHTING_PLANE_ALPHA_VISIBLE:
        this.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE;
        break;
      case LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE:
        this.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE;
        break;
      case LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE:
        this.lightingAlpha = LIGHTING_PLANE_ALPHA_INVISIBLE;
        break;
      default:
        this.lightingAlpha = LIGHTING_PLANE_ALPHA_VISIBLE;
    }
    if (this.owner) updateSight(this.owner);
  }
}

/** Robotic eyes: an EMP fills them with static */
export class RoboticEyes extends Eyes {
  override type = "/obj/item/organ/eyes/robotic";
  override empAct(severity: number) {
    super.empAct(severity);
    const owner = this.owner;
    if (!owner || prob(10 * severity)) return;
    owner.toChat("<span class='warning'>Static obfuscates your vision!</span>");
    owner.flashAct(1, false, false, true);
  }
}

/** Flashlight eyes: two flashlights wired into a head. They light the way and blind their owner */
export class FlashlightEyes extends RoboticEyes {
  override type = "/obj/item/organ/eyes/robotic/flashlight";
  eye: Item | null = null;
  override empAct() {}
  override onInsert(M: Carbon) {
    super.onInsert(M);
    if (!this.eye) this.eye = world.spawn<Item>("/obj/item/flashlight/eyelight", null);
    const eye = this.eye as Item & { on?: boolean; updateBrightness?(m?: Atom): void };
    eye.on = true;
    eye.forceMove(M);
    eye.updateBrightness?.(M);
    M.becomeBlind("flashlight_eyes");
  }
  override onRemove(M: Carbon) {
    const eye = this.eye as (Item & { on?: boolean; updateBrightness?(m?: Atom): void }) | null;
    if (eye) {
      eye.on = false;
      eye.updateBrightness?.(M);
      eye.forceMove(this);
    }
    M.cureBlind("flashlight_eyes");
    super.onRemove(M);
  }
}

/** Shielded robotic eyes: micro-shields against welders and flashes, and EMP-proof */
export class ShieldEyes extends RoboticEyes {
  override type = "/obj/item/organ/eyes/robotic/shield";
  override empAct() {}
}

/**
 * High luminosity eyes: a beam of coloured light out in front of their owner, its colour and range chosen with one
 * action and switched with another
 */
export class GlowEyes extends RoboticEyes {
  override type = "/obj/item/organ/eyes/robotic/glow";
  currentColorString = "#ffffff";
  active = false;
  maxLightBeamDistance = 5;
  lightBeamDistance = 5;
  lightObjectRange = 1;
  lightObjectPower = 2;
  eyeLighting: Movable[] = [];
  onMob: Movable | null = null;
  get useId() {
    return `glow_use_${this.id}`;
  }
  get toggleId() {
    return `glow_toggle_${this.id}`;
  }
  override onInsert(M: Carbon) {
    super.onInsert(M);
    M.addAction({ id: this.useId, name: `Use ${this.name}`, icon: this.icon, state: this.iconState, use: () => void this.promptForControls(M) });
    M.addAction({ id: this.toggleId, name: `Toggle ${this.name}`, icon: this.icon, state: this.iconState, use: () => this.toggleActive() });
  }
  override onRemove(M: Carbon) {
    this.terminateEffects();
    M.removeAction(this.useId);
    M.removeAction(this.toggleId);
    super.onRemove(M);
  }
  override destroy() {
    this.terminateEffects();
    super.destroy();
  }
  terminateEffects() {
    if (this.owner && this.active) this.deactivate();
    this.active = false;
    this.clearVisuals(true);
  }
  toggleActive() {
    if (this.active) this.deactivate();
    else this.activate();
  }
  async promptForControls(user: Carbon) {
    const C = await prompts.text(user, "Select color", "Select Color (#rrggbb)", 16);
    if (!C || this.destroyed || user.destroyed || this.owner !== user) return;
    const range = await prompts.num(user, "Range Select", `Enter range (0 - ${this.maxLightBeamDistance})`);
    this.setDistance(clamp(range ?? 0, 0, this.maxLightBeamDistance));
    this.assumeRgb(C);
  }
  assumeRgb(newcolor: string) {
    this.currentColorString = newcolor;
    this.eyeColor = newcolor.replace(/^#(.)(?:.)(.)(?:.)(.)(?:.)$/, "$1$2$3");
    this.syncLightEffects();
    this.cycleMobOverlay();
    if (this.owner instanceof Human) {
      this.owner.eyeColor = hexColor(this.eyeColor);
      this.owner.updateIcon();
    }
  }
  private overlay: { icon: string; state: string; color: string } | null = null;
  cycleMobOverlay() {
    this.removeMobOverlay();
    this.overlay = { icon: "icons/mob/human_face", state: "eyes_glow_gs", color: this.currentColorString };
    this.owner?.addOverlay(this.overlay);
  }
  removeMobOverlay() {
    if (this.overlay) this.owner?.cutOverlay(this.overlay);
    this.overlay = null;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.active) this.deactivate(true);
  }
  activate(silent = false) {
    this.startVisuals();
    if (!silent) this.owner?.toChat(`<span class='warning'>Your ${e(this.name)} clicks and makes a whining noise, before shooting out a beam of light!</span>`);
    this.active = true;
    this.cycleMobOverlay();
  }
  deactivate(silent = false) {
    this.clearVisuals();
    if (!silent) this.owner?.toChat(`<span class='warning'>Your ${e(this.name)} shuts off!</span>`);
    this.active = false;
    this.removeMobOverlay();
  }
  /** update_visuals(): the beam laid out from the owner in the way they face, stopping at anything opaque */
  updateVisuals() {
    const owner = this.owner;
    if (!owner) return;
    if (this.eyeLighting.length < this.lightBeamDistance || !this.onMob) this.regenerateLightEffects();
    let scanning = owner.getTurf();
    if (!scanning) return this.clearVisuals();
    this.onMob!.forceMove(scanning);
    let stop = false;
    for (let i = 0; i < this.lightBeamDistance; i++) {
      scanning = scanning?.getStep(owner.dir) ?? null;
      if (!scanning || scanning.opacity || scanning.contents.some((c) => c.opacity)) stop = true;
      const L = this.eyeLighting[i];
      if (!L) continue;
      if (stop) L.forceMove(this);
      else L.forceMove(scanning!);
    }
  }
  clearVisuals(deleteEverything = false) {
    if (deleteEverything) {
      for (const L of this.eyeLighting) L.qdel();
      this.eyeLighting = [];
      this.onMob?.qdel();
      this.onMob = null;
      return;
    }
    for (const L of this.eyeLighting) L.forceMove(this);
    if (this.onMob && !this.onMob.destroyed) this.onMob.forceMove(this);
  }
  startVisuals() {
    if (this.eyeLighting.length < this.lightBeamDistance || !this.onMob) this.regenerateLightEffects();
    this.syncLightEffects();
    this.updateVisuals();
  }
  setDistance(dist: number) {
    this.lightBeamDistance = dist;
    this.regenerateLightEffects();
  }
  regenerateLightEffects() {
    this.clearVisuals(true);
    this.onMob = world.spawn<Movable>("/obj/effect/abstract/eye_lighting", this);
    for (let i = 0; i < this.lightBeamDistance; i++) this.eyeLighting.push(world.spawn<Movable>("/obj/effect/abstract/eye_lighting", this));
    this.syncLightEffects();
  }
  syncLightEffects() {
    for (const L of this.eyeLighting) {
      L.lightRange = this.lightObjectRange;
      L.lightPower = this.lightObjectPower;
      L.lightColor = this.currentColorString;
    }
    if (this.onMob) {
      this.onMob.lightRange = 1;
      this.onMob.lightPower = 1;
      this.onMob.lightColor = this.currentColorString;
    }
  }
}

// Moving: the glowing eyes' beam follows its owner
world.events.on("mobMoved", (m: Carbon) => {
  if (!(m instanceof Carbon)) return;
  const E = getOrgan(m, "eye_sight");
  if (E instanceof GlowEyes && E.active) E.updateVisuals();
});

// ---- carbon.dm: update_sight(), update_tint(), get_total_tint() ----

/** update_sight(): sight from the eyes, then the glasses, then thermal and X-ray vision */
export function updateSight(C: Carbon) {
  const base = initial<number>(C.type, "sight") ?? 0;
  C.sight = base;
  C.lightingAlpha = initial<number>(C.type, "lightingAlpha") ?? LIGHTING_PLANE_ALPHA_VISIBLE;
  const E = getOrgan(C, "eye_sight");
  if (!(E instanceof Eyes)) updateTint(C);
  else {
    if (E.seeInvisible !== SEE_INVISIBLE_LIVING) C.seeInvisible = E.seeInvisible;
    C.seeInDark = E.seeInDark;
    C.sight |= E.sightFlags;
    if (E.lightingAlpha !== null) C.lightingAlpha = E.lightingAlpha;
  }
  if (C.eye && C.eye !== C && C.eye.updateRemoteSight(C)) {
    // overrides all other sight updates
    C.updateHud();
    C.changed?.();
    return;
  }
  const G = (C as Carbon & { slots?: Record<string, Item | null | undefined> }).slots?.glasses as (Item & { visionFlags?: number; darknessView?: number; invisOverride?: number; invisView?: number; lightingAlpha?: number | null }) | null | undefined;
  if (G) {
    C.sight |= Number(G.visionFlags ?? initial<number>(G.type, "visionFlags") ?? 0);
    C.seeInDark = Math.max(Number(G.darknessView ?? initial<number>(G.type, "darknessView") ?? 2), C.seeInDark);
    C.seeInvisible = G.invisOverride || Math.min(G.invisView ?? initial<number>(G.type, "invisView") ?? C.seeInvisible, C.seeInvisible);
    if (G.lightingAlpha !== null && G.lightingAlpha !== undefined) C.lightingAlpha = Math.min(C.lightingAlpha, G.lightingAlpha);
  }
  if (C.hasTrait(Trait.ThermalVision)) {
    C.sight |= SEE_MOBS;
    C.lightingAlpha = Math.min(C.lightingAlpha, LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE);
  }
  if (C.hasTrait(Trait.XrayVision)) {
    C.sight |= SEE_TURFS | SEE_MOBS | SEE_OBJS;
    C.seeInDark = Math.max(C.seeInDark, 8);
  }
  // mob/update_sight(): COMSIG_MOB_UPDATE_SIGHT
  world.events.emit("mobUpdateSight", C);
  C.updateHud();
  C.changed?.();
}
Carbon.updateSightHook = updateSight;
Carbon.updateTintHook = updateTint;

/** get_total_tint(): the headgear, the mask and the glasses, and the eyes (no eyes is total darkness) */
export function getTotalTint(C: Carbon): number {
  let t = 0;
  const slots = (C as Carbon & { slots?: Record<string, (Item & { tint?: number }) | null | undefined> }).slots;
  if (slots) for (const slot of ["head", "wear_mask", "glasses"]) t += Number(slots[slot]?.tint ?? 0);
  const E = getOrgan(C, "eye_sight");
  if (E instanceof Eyes) t += E.tint;
  else t += Infinity;
  return t;
}

/** update_tint(): a heavy enough tint blinds (EYES_COVERED) */
/** GLOB.tinted_weldhelh: tinted equipment dims the view at all */
export const weldingTint = { enabled: true };

export function updateTint(C: Carbon) {
  if (!weldingTint.enabled) return;
  const tint = getTotalTint(C);
  if (tint >= TINT_BLIND) C.becomeBlind(EYES_COVERED);
  else if (tint >= TINT_DARKENED) {
    C.cureBlind(EYES_COVERED);
    C.overlayFullscreen("tint", Fullscreen.Impaired, 2);
  } else {
    C.cureBlind(EYES_COVERED);
    C.clearFullscreen("tint", 0);
  }
}

world.events.on("eyesChanged", (C: Carbon) => C.addTimer(() => {
  updateTint(C);
  updateSight(C);
}, 0));
world.events.on("equipChanged", (C: Carbon) => {
  if (!(C instanceof Carbon)) return;
  updateTint(C);
  updateSight(C);
});

registerType("/obj/item/organ/eyes", Eyes);
registerType("/obj/item/organ/eyes/night_vision", NightVisionEyes);
registerType("/obj/item/organ/eyes/robotic", RoboticEyes);
registerType("/obj/item/organ/eyes/robotic/flashlight", FlashlightEyes);
registerType("/obj/item/organ/eyes/robotic/shield", ShieldEyes);
registerType("/obj/item/organ/eyes/robotic/glow", GlowEyes);
