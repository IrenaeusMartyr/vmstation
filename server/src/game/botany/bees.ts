// Bees! Ported (simplified) from modules/hydroponics/beekeeping. An apiary with a queen pollinates the
// plants around it (+1 harvest) and slowly fills with honeycomb. Grab the honeycomb without a beekeeper
// suit and the bees will let you know how they feel about that
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { HydroTray } from "./botany";
import { Human } from "../mobs/human";
import { Subsystem, Master } from "../../controllers/master";
import { prob } from "../util";

const MAX_HONEY = 10;

export class BeeBox extends Structure {
  override type = "/obj/structure/beebox";
  hasQueen = false;
  honeycombs = 0;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/beebox/premade")) this.hasQueen = true;
    SSbees.boxes.add(this);
  }

  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/queen_bee")) {
      if (this.hasQueen) return user.toChat("<span class='warning'>This apiary already has a queen.</span>"), true;
      user.unequip(item);
      item.qdel();
      this.hasQueen = true;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} sets the queen bee into ${escapeHtml(this.name)}. Buzz.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackHand(user: Mob) {
    if (!this.honeycombs) {
      user.toChat(`<span class='notice'>${escapeHtml(this.name)} has no honeycomb yet${this.hasQueen ? "" : " (it needs a queen bee)"}.</span>`);
      return true;
    }
    const suited = user instanceof Human && user.slots.wear_suit?.isType("/obj/item/clothing/suit/beekeeper_suit");
    if (!suited && user instanceof Human) {
      user.adjustToxLoss(4);
      user.adjustBruteLoss(2);
      user.toChat("<span class='userdanger'>The bees sting you!</span>");
      user.emote("scream", false);
    }
    this.honeycombs--;
    const comb = world.spawn<Item>("/obj/item/reagent_containers/honeycomb", this.getTurf());
    user.putInHand(comb, user.activeHand);
    return true;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.hasQueen ? `It's buzzing. ${this.honeycombs} honeycomb${this.honeycombs === 1 ? "" : "s"} inside.` : "It's quiet. No queen.");
    return l;
  }

  /** Bees go out, visit flowers, come back with honey */
  buzz() {
    if (!this.hasQueen) return;
    let plants = 0;
    for (const t of world.turfsInRange(this, 7)) for (const c of t.contents) if (c instanceof HydroTray && c.myseed && !c.dead) {
      plants++;
      c.pollinated = true;
    }
    if (plants && this.honeycombs < MAX_HONEY && prob(Math.min(90, 20 + plants * 10))) this.honeycombs++;
  }
}

class BeeSubsystem extends Subsystem {
  name = "Bees";
  override wait = 300; // 30 seconds
  boxes = new Set<BeeBox>();
  fire() {
    for (const b of this.boxes) {
      if (b.destroyed) this.boxes.delete(b);
      else b.buzz();
    }
  }
}
export const SSbees = Master.add(new BeeSubsystem());

registerType("/obj/structure/beebox", BeeBox);
