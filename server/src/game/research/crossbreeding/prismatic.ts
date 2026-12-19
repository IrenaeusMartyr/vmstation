// Prismatic extracts (crossbreeding/prismatic.dm): an infinite-use paintbrush for floors and walls. The grey one
// strips paint (after painting white first), and the rainbow one takes any colour.
import { ColourPriority, type Atom } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { initial } from "../../../engine/typetree";
import { prompts } from "../../input";
import { SlimeCross } from "./corecross";

/** /obj/item/slimecross/prismatic */
class PrismaticExtract extends SlimeCross {
  override type = "/obj/item/slimecross/prismatic";
  paintcolor = "#FFFFFF";

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (!target.isTurf() || target.isType("/turf/open/space")) return;
    target.addAtomColour(this.paintcolor, ColourPriority.Washable);
    target.playSound("sound/effects/slosh.ogg", 20, true);
  }
}

/** /obj/item/slimecross/prismatic/grey */
class PrismaticGrey extends PrismaticExtract {
  override type = "/obj/item/slimecross/prismatic/grey";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity) return;
    if (target.isTurf() && target.color !== (initial(target.type, "color") ?? null)) {
      target.removeAtomColour(ColourPriority.Washable);
      target.playSound("sound/effects/slosh.ogg", 20, true);
    }
  }
}

/** /obj/item/slimecross/prismatic/rainbow */
class PrismaticRainbow extends PrismaticExtract {
  override type = "/obj/item/slimecross/prismatic/rainbow";
  override async attackSelf(user: Mob) {
    const newcolor = await prompts.colour(user, "Color change", "Choose the slime color:", this.paintcolor);
    if (user.getActiveHeld() !== this || user.stat || user.restrained()) return;
    if (!newcolor) return;
    this.paintcolor = newcolor;
  }
}

registerType("/obj/item/slimecross/prismatic", PrismaticExtract);
registerType("/obj/item/slimecross/prismatic/grey", PrismaticGrey);
registerType("/obj/item/slimecross/prismatic/rainbow", PrismaticRainbow);
