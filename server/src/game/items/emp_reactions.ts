// What an EMP does to HUD glasses (the display flickers for good), thermal goggles (they overload and blind the
// wearer), robotic eyes (static fills your sight) and a cybernetic heart (it stops). From clothing/glasses/hud.dm,
// glasses/_glasses.dm, surgery/organs/eyes.dm and heart.dm.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Clothing } from "./items";
import { Human } from "../mobs/human";
import { getOrgan } from "../medical/organs";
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
  getOrgan(h, "eye_sight")?.applyDamage(5);
}
export class ThermalGlasses extends Clothing {
  override type = "/obj/item/clothing/glasses/thermal";
  override empAct(severity: number) {
    super.empAct(severity);
    thermalOverload(this);
  }
}


registerType("/obj/item/clothing/glasses/hud", HudGlasses);
registerType("/obj/item/clothing/glasses/thermal", ThermalGlasses);
