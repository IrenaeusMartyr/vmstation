// What an EMP does to HUD glasses (the display flickers for good), thermal goggles (they overload and blind the
// wearer), robotic eyes (static fills your sight) and a cybernetic heart (it stops). From clothing/glasses/hud.dm,
// glasses/_glasses.dm, surgery/organs/eyes.dm and heart.dm.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Clothing } from "./items";
import { Human } from "../mobs/human";
import { Eyes, Organ, getOrgan } from "../medical/organs";
import { prob } from "../util";

/** flash_act(visual = TRUE): just the white flash */
const visualFlash = (m: Mob) => m.client?.sendFx({ kind: "flash", duration: 1500 });

export class HudGlasses extends Clothing {
  override type = "/obj/item/clothing/glasses/hud";
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.emagged) return;
    this.emagged = true;
    this.desc = `${this.desc} The display is flickering slightly.`;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='warning'>PZZTTPFFFT</span>");
    this.desc = `${this.desc} The display is flickering slightly.`;
    return true;
  }
}

/** thermal_overload(): goggles worn over working eyes overload and blind */
export function thermalOverload(glasses: Clothing) {
  const h = glasses.loc;
  if (!(h instanceof Human) || h.hasTrait(Trait.Blind) || h.slots.glasses !== glasses) return;
  h.toChat(`<span class='danger'>${e(glasses.name)} overloads and blinds you!</span>`);
  visualFlash(h);
  h.eyeBlind = Math.max(h.eyeBlind, 3);
  h.eyeBlurry = Math.max(h.eyeBlurry, 5);
  getOrgan(h, "eyes")?.applyDamage(5);
}
export class ThermalGlasses extends Clothing {
  override type = "/obj/item/clothing/glasses/thermal";
  override empAct(severity: number) {
    super.empAct(severity);
    thermalOverload(this);
  }
}

export class RoboticEyes extends Eyes {
  override type = "/obj/item/organ/eyes/robotic";
  override empAct(severity: number) {
    super.empAct(severity);
    // the flashlight and shielded eyes shrug it off
    if (this.isType("/obj/item/organ/eyes/robotic/flashlight") || this.isType("/obj/item/organ/eyes/robotic/shield")) return;
    const owner = this.loc;
    if (!(owner instanceof Human) || prob(10 * severity)) return;
    owner.toChat("<span class='warning'>Static obfuscates your vision!</span>");
    visualFlash(owner);
  }
}

export class CyberneticHeart extends Organ {
  override type = "/obj/item/organ/heart/cybernetic";
  override empAct(severity: number) {
    super.empAct(severity);
    this.stopped = true;
  }
}

registerType("/obj/item/clothing/glasses/hud", HudGlasses);
registerType("/obj/item/clothing/glasses/thermal", ThermalGlasses);
registerType("/obj/item/organ/eyes/robotic", RoboticEyes);
registerType("/obj/item/organ/heart/cybernetic", CyberneticHeart);
