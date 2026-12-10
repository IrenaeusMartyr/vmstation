// Slime crossbreeds (research/xenobiology/crossbreeding/__corecross.dm): the base crossbred extract and the result
// extracts made of chemicals. A crossbreed is made by feeding an adult slime ten extracts of one colour (the core
// crossing in xenobiology.ts); it comes out as slimecross/[modifier]/[colour], or too unstable if there's none.
import { escapeHtml as e, ColourPriority } from "../../../engine/atom";
import { ReagentFlag } from "../../reagents/reagent_flags";
import type { Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { SSobj } from "../../../controllers/subsystems";
import { Reagents } from "../../reagents/holder";
import { Carbon } from "../../mobs/human";
import { pThem } from "../../util";

export const PLASMA = "/datum/reagent/toxin/plasma";

/** /obj/item/slimecross: the base type for crossbred extracts */
export class SlimeCross extends Item {
  override type = "/obj/item/slimecross";
  colour = "null";
  effect = "null";
  effectDesc: string | null = "null";

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.effectDesc) l.push(`<span class='notice'>${this.effectDesc}</span>`);
    return l;
  }

  override initialize() {
    super.initialize();
    this.name = `${this.effect} ${this.colour} extract`;
    let itemcolor = "#FFFFFF";
    switch (this.colour) {
      case "orange":
        itemcolor = "#FFA500";
        break;
      case "purple":
        itemcolor = "#B19CD9";
        break;
      case "blue":
        itemcolor = "#ADD8E6";
        break;
      case "metal":
        itemcolor = "#7E7E7E";
        break;
      case "yellow":
        itemcolor = "#FFFF00";
        break;
      case "dark purple":
        itemcolor = "#551A8B";
        break;
      case "dark blue":
        itemcolor = "#0000FF";
        break;
      case "silver":
        itemcolor = "#D3D3D3";
        break;
      case "bluespace":
        itemcolor = "#32CD32";
        break;
      case "sepia":
        itemcolor = "#704214";
        break;
      case "cerulean":
        itemcolor = "#2956B2";
        break;
      case "pyrite":
        itemcolor = "#FAFAD2";
        break;
      case "red":
        itemcolor = "#FF0000";
        break;
      case "green":
        itemcolor = "#00FF00";
        break;
      case "pink":
        itemcolor = "#FF69B4";
        break;
      case "gold":
        itemcolor = "#FFD700";
        break;
      case "oil":
        itemcolor = "#505050";
        break;
      case "black":
        itemcolor = "#000000";
        break;
      case "light pink":
        itemcolor = "#FFB6C1";
        break;
      case "adamantine":
        itemcolor = "#008B8B";
        break;
    }
    this.addAtomColour(itemcolor, ColourPriority.Fixed);
  }
}

/** /obj/item/slimecrossbeaker: the result of extract reactions that make chemicals, melting away once drained */
export class SlimeCrossBeaker extends Item {
  override type = "/obj/item/slimecrossbeaker";
  delOnEmpty = true;
  listReagents: Record<string, number> | null = null;
  reagents = new Reagents(50, this, ReagentFlag.Injectable | ReagentFlag.Drawable);

  override initialize() {
    super.initialize();
    if (this.listReagents) for (const reagent of Object.keys(this.listReagents)) this.reagents.add(reagent, this.listReagents[reagent]);
    if (this.delOnEmpty) SSobj.processing.add(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  process() {
    if (!this.reagents.total) {
      this.visibleMessage(`<span class='notice'>${e(this.name)} has been drained completely, and melts away.</span>`);
      this.qdel();
    }
  }
}

/** /obj/item/slimecrossbeaker/autoinjector: as the others, but it injects whoever it's used on with what it holds */
class SlimeCrossAutoinjector extends SlimeCrossBeaker {
  override type = "/obj/item/slimecrossbeaker/autoinjector";
  ignoreFlags = false;
  selfUseOnly = false;

  override initialize() {
    super.initialize();
    // Cannot be refilled, since it's basically an autoinjector! (and pax won't be *that* easy to get your hands on)
    this.reagents.flags = this.isType("/obj/item/slimecrossbeaker/autoinjector/peaceandlove") ? ReagentFlag.None : ReagentFlag.Drawable;
  }

  override attack(M: Mob, user: Mob) {
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      return;
    }
    if (!(M instanceof Carbon)) return;
    if (this.selfUseOnly && M !== user) {
      user.toChat("<span class='warning'>This can only be used on yourself.</span>");
      return;
    }
    if (this.reagents.total && (this.ignoreFlags || M.canInject(user, true))) {
      this.reagents.transferTo(M.reagents, this.reagents.total);
      if (user !== M) {
        M.toChat(`<span class='warning'>${e(user.name)} presses ${e(this.name)} against you!</span>`);
        user.toChat(`<span class='notice'>You press ${e(this.name)} against ${e(M.name)}, injecting ${pThem(M)}.</span>`);
      } else user.toChat(`<span class='notice'>You press ${e(this.name)} against yourself, and it flattens against you!</span>`);
    } else user.toChat(`<span class='warning'>There's no place to stick ${e(this.name)}!</span>`);
  }
}

registerType("/obj/item/slimecross", SlimeCross);
registerType("/obj/item/slimecrossbeaker", SlimeCrossBeaker);
registerType("/obj/item/slimecrossbeaker/autoinjector", SlimeCrossAutoinjector);
