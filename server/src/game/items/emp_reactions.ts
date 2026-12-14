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
import { ItemAction } from "../action";
import { changeGlassColor } from "../client_colour";


export class HudGlasses extends Clothing {
  override type = "/obj/item/clothing/glasses/hud";
  /** hud_type: the data HUD it shows its wearer */
  hudType: number | null = null;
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


/** DATA_HUD_SECURITY_ADVANCED, DATA_HUD_MEDICAL_ADVANCED */
const DATA_HUD_SECURITY_ADVANCED = 2;
const DATA_HUD_MEDICAL_ADVANCED = 4;

/** /datum/action/item_action/switch_hud */
class SwitchHudAction extends ItemAction {
  override name = "Switch HUD";
}

/** /obj/item/clothing/glasses/hud/toggle: worn, it cycles security, medical and off */
export class ToggleHud extends HudGlasses {
  override type = "/obj/item/clothing/glasses/hud/toggle";
  private readonly actions: ItemAction[] = [];
  override initialize() {
    super.initialize();
    this.actions.push(new SwitchHudAction(this));
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "in_backpack" && slot !== "legcuffed") for (const A of this.actions) A.grant(user);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    for (const A of this.actions) A.remove(user);
  }
  override destroy() {
    for (const A of this.actions.splice(0)) A.qdel();
    super.destroy();
  }
  uiActionClick(user: Mob) {
    this.attackSelf(user);
  }
  override attackSelf(user: Mob) {
    if (!(user instanceof Human) || user.slots.glasses !== this) return;
    if (this.hudType === DATA_HUD_MEDICAL_ADVANCED) this.hudType = null;
    else if (this.hudType === DATA_HUD_SECURITY_ADVANCED) this.hudType = DATA_HUD_MEDICAL_ADVANCED;
    else this.hudType = DATA_HUD_SECURITY_ADVANCED;
    user.updateHud();
  }
}

/** /obj/item/clothing/glasses/hud/toggle/thermal: its look and colour follow the HUD */
export class ThermalHud extends ToggleHud {
  override type = "/obj/item/clothing/glasses/hud/toggle/thermal";
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    switch (this.hudType) {
      case DATA_HUD_MEDICAL_ADVANCED:
        this.iconState = "meson";
        changeGlassColor(this, user, "/datum/client_colour/glass_colour/green");
        break;
      case DATA_HUD_SECURITY_ADVANCED:
        this.iconState = "thermal";
        changeGlassColor(this, user, "/datum/client_colour/glass_colour/red");
        break;
      default:
        this.iconState = "purple";
        changeGlassColor(this, user, "/datum/client_colour/glass_colour/purple");
    }
    this.updateIcon();
    user.updateIcon();
  }
  override empAct(severity: number) {
    super.empAct(severity);
    thermalOverload(this);
  }
}

registerType("/obj/item/clothing/glasses/hud", HudGlasses);
registerType("/obj/item/clothing/glasses/hud/toggle", ToggleHud);
registerType("/obj/item/clothing/glasses/hud/toggle/thermal", ThermalHud);
registerType("/obj/item/clothing/glasses/thermal", ThermalGlasses);
