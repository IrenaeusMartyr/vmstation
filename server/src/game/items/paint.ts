// Cans of paint: game/objects/items/paint.dm
import { ColourPriority, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";

const COLOURS: Record<string, string> = {
  red: "C73232",
  blue: "5998FF",
  green: "2A9C3B",
  yellow: "CFB52B",
  violet: "AE4CCD",
  black: "333333",
  white: "FFFFFF",
};

/** /obj/item/paint: recolours floors and walls until they're washed */
export class Paint extends Item {
  override type = "/obj/item/paint";
  itemColor = "FFFFFF";
  paintleft = 10;

  override async afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    await super.afterAttack(target, user, proximity, params);
    if (!proximity) return;
    if (this.paintleft <= 0) {
      this.iconState = "paint_empty";
      return;
    }
    if (!target.isTurf() || target.isType("/turf/open/space")) return;
    target.addAtomColour(`#${this.itemColor}`, ColourPriority.Washable);
  }
}

/** /obj/item/paint/anycolor */
export class AdaptivePaint extends Paint {
  override type = "/obj/item/paint/anycolor";
  override attackSelf(user: Mob) {
    void prompts.choose(user, "Please select a color:", Object.keys(COLOURS)).then((choice) => {
      if (!choice || this.destroyed || user.getActiveHeld() !== this || user.stat !== Stat.Conscious || user.restrained()) return;
      this.itemColor = COLOURS[choice];
      this.iconState = `paint_${choice}`;
      addFingerprint(this, user);
    });
  }
}

/** /obj/item/paint/paint_remover */
export class PaintRemover extends Paint {
  override type = "/obj/item/paint/paint_remover";
  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity && (target.isTurf() || target.isType("/obj"))) target.removeAtomColour(ColourPriority.Washable);
  }
}

registerType("/obj/item/paint", Paint);
registerType("/obj/item/paint/anycolor", AdaptivePaint);
registerType("/obj/item/paint/paint_remover", PaintRemover);
