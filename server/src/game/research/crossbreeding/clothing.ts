// Slimecrossing armor (crossbreeding/_clothing.dm): the rebreather mask, the prism glasses and their light prisms,
// and the heroine bud. The adamantine armor needs nothing of its own: its IsReflect() means to reflect what hits the
// chest and limbs some of the time, but the original's precedence has it ask whether the zone is in a number, which
// it never is, so it reflects nothing, like any other suit.
import { Mask } from "../../items/clothing_speech";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { factionRef } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { Trait } from "../../../engine/traits";
import { world } from "../../../engine/world";
import { ItemAction } from "../../action";
import { prompts } from "../../input";
import { Clothing } from "../../items/items";
import { Structure } from "../../objects/structures";
import { Living } from "../../mobs/living";
import { Human } from "../../mobs/human";
import { applyStatus, removeStatus } from "../../status_effects";

/** Rebreather mask - Chilling Blue */
class RebreatherMask extends Mask {
  override type = "/obj/item/clothing/mask/nobreath";

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "wear_mask" || !(user instanceof Living)) return;
    user.traits.add(Trait.NoBreath, `breathmask_${factionRef(this)}`);
    if (user instanceof Human) user.failedLastBreath = false;
    user.clearAlert("not_enough_oxy");
    applyStatus(user, "rebreathing");
  }

  override dropped(user: Mob) {
    super.dropped(user);
    if (!(user instanceof Living)) return;
    user.traits.delete(Trait.NoBreath, `breathmask_${factionRef(this)}`);
    removeStatus(user, "rebreathing");
  }
}

/** /obj/item/clothing/glasses/prism_glasses */
class PrismGlasses extends Clothing {
  override type = "/obj/item/clothing/glasses/prism_glasses";
  glassesColor: string | null = "#FFFFFF";
  private readonly actions: ItemAction[] = [];

  override initialize() {
    super.initialize();
    this.actions.push(new ChangePrismColour(this), new PlaceLightPrism(this));
  }

  override destroy() {
    for (const A of this.actions.splice(0)) A.qdel();
    super.destroy();
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    // item_action_slot_check(): worn over the eyes only
    if (slot === "glasses") for (const A of this.actions) A.grant(user);
  }

  override dropped(user: Mob) {
    super.dropped(user);
    for (const A of this.actions) A.remove(user);
  }

  /** ui_action_click() */
  uiActionClick(user: Mob) {
    this.attackSelf(user);
  }
}

/** /obj/structure/light_prism */
class LightPrism extends Structure {
  override type = "/obj/structure/light_prism";

  /** Initialize(mapload, newcolor) */
  setUp(newcolor: string) {
    this.color = newcolor;
    this.lightColor = newcolor;
    this.lightRange = 5;
  }

  override attackHand(user: Mob) {
    user.toChat(`<span class='notice'>You dispel ${e(this.name)}</span>`);
    this.qdel();
    return true;
  }
}

/** /datum/action/item_action/change_prism_colour */
class ChangePrismColour extends ItemAction {
  override name = "Adjust Prismatic Lens";
  override iconIcon = "icons/obj/slimecrossing";
  override buttonIconState = "prismcolor";

  constructor(override readonly target: PrismGlasses) {
    super(target);
  }

  override trigger() {
    if (!this.isAvailable() || !this.owner) return false;
    void prompts.colour(this.owner, "Color change", "Choose the lens color:", this.target.glassesColor ?? "").then((newColor) => {
      if (newColor) this.target.glassesColor = newColor;
    });
    return true;
  }
}

/** /datum/action/item_action/place_light_prism */
class PlaceLightPrism extends ItemAction {
  override name = "Fabricate Light Prism";
  override iconIcon = "icons/obj/slimecrossing";
  override buttonIconState = "lightprism";

  constructor(override readonly target: PrismGlasses) {
    super(target);
  }

  override trigger() {
    const owner = this.owner;
    if (!this.isAvailable() || !owner) return false;
    const glasses = this.target;
    const T = owner.getTurf();
    if (T?.contents.some((c) => c.isType("/obj/structure/light_prism"))) {
      owner.toChat("<span class='warning'>There isn't enough ambient energy to fabricate another light prism here.</span>");
      return true;
    }
    if (!glasses.glassesColor) {
      owner.toChat("<span class='warning'>The lens is oddly opaque...</span>");
      return true;
    }
    owner.toChat("<span class='notice'>You channel nearby light into a glowing, ethereal prism.</span>");
    world.spawn<LightPrism>("/obj/structure/light_prism", T).setUp(glasses.glassesColor);
    return true;
  }
}

/** /obj/item/clothing/head/peaceflower */
class PeaceFlower extends Clothing {
  override type = "/obj/item/clothing/head/peaceflower";

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "head" && user instanceof Living) user.traits.add(Trait.Pacifism, `peaceflower_${factionRef(this)}`);
  }

  override dropped(user: Mob) {
    super.dropped(user);
    if (user instanceof Living) user.traits.delete(Trait.Pacifism, `peaceflower_${factionRef(this)}`);
  }

  override attackHand(user: Mob) {
    if (user instanceof Human && this === user.slots.head) {
      user.toChat("<span class='warning'>You feel at peace. <b style='color:pink'>Why would you want anything else?</b></span>");
      return true;
    }
    return super.attackHand(user);
  }
}

registerType("/obj/item/clothing/mask/nobreath", RebreatherMask);
registerType("/obj/item/clothing/glasses/prism_glasses", PrismGlasses);
registerType("/obj/structure/light_prism", LightPrism);
registerType("/obj/item/clothing/head/peaceflower", PeaceFlower);
