// Reproductive extracts (crossbreeding/reproductive.dm): fed three monkey cubes, they produce between one and four
// normal slime extracts of the same colour.
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { pathOf } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import { Storage } from "../../items/storage";
import { rand } from "../../util";
import { SlimeCross } from "./corecross";

const MONKEYCUBE = "/obj/item/reagent_containers/food/snacks/monkeycube";

/** /obj/item/slimecross/reproductive */
class ReproductiveExtract extends SlimeCross {
  override type = "/obj/item/slimecross/reproductive";
  extractType: unknown = "/obj/item/slime_extract";
  private cubesEaten = 0;
  private lastProduce = 0;
  /** 3 seconds */
  cooldown = 30;

  override attackBy(O: Item, user: Mob) {
    if (this.lastProduce + this.cooldown > world.time) {
      user.toChat(`<span class='warning'>${e(this.name)} is still digesting!</span>`);
      return false;
    }
    if (O instanceof Storage && O.isType("/obj/item/storage/bag/bio")) {
      const inserted: Item[] = [];
      O.takeType(MONKEYCUBE, this, 1, false, false, user, inserted);
      if (inserted.length) {
        const M = inserted[0];
        if (M.isType(MONKEYCUBE)) this.eatCube(M, user);
      } else user.toChat("<span class='warning'>There are no monkey cubes in the bio bag!</span>");
    }
    if (O.isType(MONKEYCUBE)) this.eatCube(O, user);
    if (this.cubesEaten >= 3) {
      const cores = rand(1, 4);
      this.visibleMessage(`<span class='notice'>${e(this.name)} briefly swells to a massive size, and expels ${cores} extract${cores > 1 ? "s" : ""}!</span>`);
      this.playSound("sound/effects/splat.ogg", 40, true);
      this.lastProduce = world.time;
      const T = this.loc?.getTurf() ?? null;
      for (let i = 0; i < cores; i++) world.spawn(pathOf(this.extractType)!, T);
      this.cubesEaten = 0;
    }
    return false;
  }

  private eatCube(monkeycube: Item, user: Mob) {
    monkeycube.qdel();
    this.cubesEaten++;
    user.toChat(`<span class='notice'>You feed ${e(monkeycube.name)} to ${e(this.name)}, and it pulses gently.</span>`);
    this.playSound("sound/items/eatfood.ogg", 20, true);
  }
}

registerType("/obj/item/slimecross/reproductive", ReproductiveExtract);
