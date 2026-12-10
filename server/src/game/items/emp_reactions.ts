// What an EMP does to HUD glasses (the display flickers for good), thermal goggles (they overload and blind the
// wearer), robotic eyes (static fills your sight) and a cybernetic heart (it stops). From clothing/glasses/hud.dm,
// glasses/_glasses.dm, surgery/organs/eyes.dm and heart.dm.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { GLASSES_TRAIT, Trait } from "../../engine/traits";
import { initial } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { Clothing } from "./items";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { getOrgan } from "../medical/organs";
import { prob } from "../util";


export class HudGlasses extends Clothing {
  override type = "/obj/item/clothing/glasses/hud";
  /** Who the hud_trait was given to: used for topic calls, as having the display doesn't mean you can act on it */
  private traitWearer: Mob | null = null;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "glasses" || !(user instanceof Living)) return;
    const hudTrait = initial<Trait>(this.type, "hudTrait");
    if (!hudTrait) return;
    user.traits.add(hudTrait, GLASSES_TRAIT);
    this.traitWearer = user;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.traitWearer !== user || !(user instanceof Living)) return;
    this.traitWearer = null;
    const hudTrait = initial<Trait>(this.type, "hudTrait");
    if (hudTrait) user.traits.delete(hudTrait, GLASSES_TRAIT);
  }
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
  h.flashAct(1, false, false, true);
  h.blindEyes(3);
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
