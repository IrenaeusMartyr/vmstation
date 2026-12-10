// Self-sustaining extracts (crossbreeding/selfsustaining.dm): split into four autoslimes, each an extract that
// makes the reagent of the user's choice itself.
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { pathOf } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import { prompts } from "../../input";
import type { SlimeExtract } from "../xenobiology";
import { SlimeCross } from "./corecross";

/** /obj/item/slimecross/selfsustaining: just divides into the actual item */
class SelfSustainingExtract extends SlimeCross {
  override type = "/obj/item/slimecross/selfsustaining";
  extractType: unknown = "/obj/item/slime_extract";

  override initialize() {
    super.initialize();
    this.visibleMessage(`<span class='warning'>The ${e(this.name)} shudders, and splits into four smaller extracts.</span>`);
    for (let i = 0; i < 4; i++) {
      const A = world.spawn<Autoslime>("/obj/item/autoslime", this.loc);
      const X = world.spawn<SlimeExtract>(pathOf(this.extractType)!, A);
      A.extract = X;
      A.icon = this.icon;
      A.iconState = this.iconState;
      A.color = this.color;
      A.name = `self-sustaining ${this.colour} extract`;
    }
    // INITIALIZE_HINT_QDEL
    this.qdel();
  }
}

/** /obj/item/autoslime */
class Autoslime extends Item {
  override type = "/obj/item/autoslime";
  extract: SlimeExtract | null = null;
  effectDesc = "A self-sustaining slime extract. When used, lets you choose which reaction you want.";

  override async attackSelf(user: Mob) {
    const extract = this.extract!;
    let reagentselect = await prompts.choose(user, "Choose the reagent the extract will produce.", extract.activateReagents);
    let amount = 5;
    let secondary: string | null = null;
    if (user.getActiveHeld() !== this || user.stat || user.restrained()) return;
    if (!reagentselect) return;
    if (reagentselect === "lesser plasma") {
      amount = 4;
      // A name, not a reagent's type: add_reagent() finds nothing by it
      reagentselect = "plasma";
    }
    if (reagentselect === "holy water and uranium") {
      reagentselect = "/datum/reagent/water/holywater";
      secondary = "uranium";
    }
    extract.forceMove(user.dropLocation());
    this.qdel();
    user.putInActiveHand(extract);
    extract.reagents.add(reagentselect, amount);
    if (secondary) extract.reagents.add(secondary, amount);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.effectDesc) l.push(`<span class='notice'>${this.effectDesc}</span>`);
    return l;
  }
}

registerType("/obj/item/slimecross/selfsustaining", SelfSustainingExtract);
registerType("/obj/item/autoslime", Autoslime);
