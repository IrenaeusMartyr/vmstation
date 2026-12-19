// Industrial extracts (crossbreeding/industrial.dm): slowly drink up the plasma put in them, two units at a time,
// and make their item once they've had enough.
import { registerType } from "../../../engine/registry";
import { ReagentFlag } from "../../reagents/reagent_flags";
import { subtypesOf } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import type { Item } from "../../../engine/item";
import { SSobj } from "../../../controllers/subsystems";
import { Reagents } from "../../reagents/holder";
import { getRandomFood, getRandomDrink } from "../../reagents/slime_reactions";
import { pick, rand } from "../../util";
import { SlimeCross, PLASMA } from "./corecross";

/** /obj/item/slimecross/industrial */
class IndustrialExtract extends SlimeCross {
  override type = "/obj/item/slimecross/industrial";
  /** Units of plasma required to be consumed to produce the item */
  plasmarequired = 2;
  /** The item produced by the extract */
  itempath = "/obj/item";
  /** Units of plasma absorbed by the extract already. Absorbs at a rate of 2u/obj tick */
  private plasmaabsorbed = 0;
  /** How many items to spawn */
  itemamount = 1;
  reagents = new Reagents(100, this, ReagentFlag.Injectable | ReagentFlag.Drawable);

  override examine(user: import("../../../engine/mob").Mob) {
    const l = super.examine(user);
    l.push(`It currently has ${this.plasmaabsorbed} units of plasma floating inside the outer shell, out of ${this.plasmarequired} units.`);
    return l;
  }

  protected doAfterSpawn(_spawned: Item) {}

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  process() {
    let isWorking = false;
    if (this.reagents.has(PLASMA, 2) && this.plasmarequired > 1) {
      // Can absorb as much as 2
      isWorking = true;
      this.reagents.remove(PLASMA, 2);
      this.plasmaabsorbed += 2;
    } else if (this.reagents.has(PLASMA, 1)) {
      // Can absorb as little as 1
      isWorking = true;
      this.reagents.remove(PLASMA, 1);
      this.plasmaabsorbed += 1;
    }
    if (this.plasmaabsorbed >= this.plasmarequired) {
      this.playSound("sound/effects/attackblob.ogg", 50, true);
      this.plasmaabsorbed -= this.plasmarequired;
      for (let i = 0; i < this.itemamount; i++) this.doAfterSpawn(world.spawn<Item>(this.itempath, this.getTurf()));
    } else if (isWorking) this.playSound("sound/effects/bubbles.ogg", 5, true);
    this.iconState = isWorking ? "industrial" : "industrial_still";
  }
}

/** Produces high capacity power cells, which are not fully charged on creation */
class IndustrialYellow extends IndustrialExtract {
  override type = "/obj/item/slimecross/industrial/yellow";
  protected override doAfterSpawn(spawned: Item) {
    const C = spawned as Item & { charge?: number; maxcharge?: number };
    if (spawned.isType("/obj/item/stock_parts/cell/high")) C.charge = rand(0, C.maxcharge! / 2);
  }
}

/** Produces one-use fireproofing potions */
class IndustrialDarkblue extends IndustrialExtract {
  override type = "/obj/item/slimecross/industrial/darkblue";
  protected override doAfterSpawn(spawned: Item) {
    if (spawned.isType("/obj/item/slimepotion/fireproof")) (spawned as Item & { uses: number }).uses = 1;
  }
}

/** Produces random food and drink items */
class IndustrialSilver extends IndustrialExtract {
  override type = "/obj/item/slimecross/industrial/silver";
  override process() {
    this.itempath = pick([getRandomFood(), getRandomDrink()]);
    super.process();
  }
}

/** Produces random coins */
class IndustrialGold extends IndustrialExtract {
  override type = "/obj/item/slimecross/industrial/gold";
  override process() {
    this.itempath = pick(["/obj/item/coin/silver", "/obj/item/coin/iron", "/obj/item/coin/gold", "/obj/item/coin/diamond", "/obj/item/coin/plasma", "/obj/item/coin/uranium"]);
    super.process();
  }
}

/** Produces random slime extracts */
class IndustrialRainbow extends IndustrialExtract {
  override type = "/obj/item/slimecross/industrial/rainbow";
  override process() {
    this.itempath = pick(subtypesOf("/obj/item/slime_extract"));
    super.process();
  }
}

registerType("/obj/item/slimecross/industrial", IndustrialExtract);
registerType("/obj/item/slimecross/industrial/yellow", IndustrialYellow);
registerType("/obj/item/slimecross/industrial/darkblue", IndustrialDarkblue);
registerType("/obj/item/slimecross/industrial/silver", IndustrialSilver);
registerType("/obj/item/slimecross/industrial/gold", IndustrialGold);
registerType("/obj/item/slimecross/industrial/rainbow", IndustrialRainbow);
