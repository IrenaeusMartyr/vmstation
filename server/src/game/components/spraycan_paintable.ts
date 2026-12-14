// /datum/component/spraycan_paintable (datums/components/paintable.dm): a spraycan used on the parent paints it the
// can's colour for two charges, over whatever coat it had before. Its owner's attackby() asks repaint() first.
import { ColourPriority, escapeHtml, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Intent, type Mob } from "../../engine/mob";
import { Spraycan } from "../items/crayons";

export class SpraycanPaintable {
  private currentPaint: string | null = null;

  constructor(private readonly parent: Atom) {}

  /** Destroy() */
  destroy() {
    this.removeCurrentCoat();
  }

  /** RemoveCurrentCoat() */
  private removeCurrentCoat() {
    this.parent.removeAtomColour(ColourPriority.Fixed, this.currentPaint ?? undefined);
  }

  /** Repaint(): COMPONENT_NO_AFTERATTACK (true) once a spraycan is used off harm intent */
  repaint(spraycan: Item, user: Mob): boolean {
    if (!(spraycan instanceof Spraycan) || user.intent === Intent.Harm) return false;
    if (spraycan.isCapped) {
      user.toChat("<span class='warning'>Take the cap off first!</span>");
      return true;
    }
    this.removeCurrentCoat();
    if (spraycan.useCharges(user, 2)) {
      const colour = spraycan.paintColor ?? "";
      this.currentPaint = colour;
      this.parent.addAtomColour(colour, ColourPriority.Fixed);
      spraycan.playSound("sound/effects/spray.ogg", 5, true, 5);
      user.toChat(`<span class='notice'>You spray ${escapeHtml(spraycan.name)} on ${escapeHtml(this.parent.name)}, painting it.</span>`);
    }
    return true;
  }
}
