// What's inside a container, for a ghost that examines it. The living have to open it.
import { world } from "../../engine/world";
import { Item, ABSTRACT } from "../../engine/item";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Storage } from "../items/storage";
import { ClothingPocket } from "../items/pockets";
import { Closet } from "../objects/closets";
import { Machinery } from "../machinery/machinery";
import { englishList } from "../util";
import { Observer } from "./observer";

/** Everything else that keeps things shut up inside it */
const CONTAINERS = [
  "/obj/item/pet_carrier",
  "/obj/item/smallDelivery",
  "/obj/machinery/disposal",
  "/obj/machinery/smartfridge",
  "/obj/machinery/suit_storage_unit",
  "/obj/machinery/washing_machine",
  "/obj/structure/bigDelivery",
  "/obj/structure/bodycontainer",
  "/obj/structure/bookcase",
  "/obj/structure/displaycase",
  "/obj/structure/extinguisher_cabinet",
  "/obj/structure/filingcabinet",
  "/obj/structure/fireaxecabinet",
  "/obj/structure/guncase",
  "/obj/structure/janitorialcart",
  "/obj/structure/ore_box",
  "/obj/structure/safe",
  "/obj/structure/tank_dispenser",
];

/** What a container holds, or null for anything that isn't one, or stands open with its things on the floor */
function holdings(A: Atom): Atom[] | null {
  if (A instanceof Storage) return visible(A.realLocation().contents);
  if (A instanceof Closet) return A.opened ? null : visible(A.contents);
  if (CONTAINERS.some((path) => A.isType(path))) {
    const parts: Atom[] = A instanceof Machinery ? Machinery.componentPartsOf(A) : [];
    return visible(A.contents).filter((I) => !parts.includes(I));
  }
  const pocket = A instanceof Item ? A.contents.find((I) => I instanceof ClothingPocket) : null;
  return pocket ? visible(pocket.contents) : null;
}
const visible = (contents: readonly Atom[]) => contents.filter((I) => !I.destroyed && !(I instanceof Item && I.itemFlags & ABSTRACT));

/** One line of things, like ones counted together, each followed by what's inside it in turn */
function describe(things: Atom[]): string {
  const counts = new Map<string, number>();
  for (const A of things) {
    const inside = holdings(A);
    const text = `${A.iconHtml()} ${A.aName()}${inside?.length ? ` (with ${describe(inside)})` : ""}`;
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return englishList([...counts].map(([text, n]) => (n > 1 ? `${text} ×${n}` : text)));
}

world.events.on("examinate", (user: Mob, target: Atom, lines: string[]) => {
  if (!(user instanceof Observer)) return;
  const inside = holdings(target);
  if (inside) lines.push(`<span class='notice'>${inside.length ? `It contains ${describe(inside)}.` : "It's empty."}</span>`);
});
