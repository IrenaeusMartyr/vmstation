// The matchbox (storage/boxes.dm /obj/item/storage/box/matches): ten matches, struck on the box to light them
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Box } from "./fancy";
import { Match } from "./smoking";

export class Matchbox extends Box {
  override type = "/obj/item/storage/box/matches";
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Match) {
      item.matchignite();
      return true;
    }
    return super.attackBy(item, user);
  }
}

registerType("/obj/item/storage/box/matches", Matchbox);
