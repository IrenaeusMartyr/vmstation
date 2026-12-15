// The earprotection component. Ported from datums/components/earprotection.dm (a wearertargeting component) and the
// ComponentInitialize() procs that add it: earmuffs, helmets, and the bowman and abductor headsets. Each one worn in
// its slot takes one point off a loud bang's intensity (COMSIG_CARBON_SOUNDBANG).
import { world } from "../../engine/world";
import type { Item } from "../../engine/item";
import { Human, type Carbon } from "../mobs/human";

/** Item type (and its subtypes) to the slots it protects from */
const EAR_PROTECTION: [string, string[]][] = [
  ["/obj/item/clothing/ears/earmuffs", ["ears"]],
  ["/obj/item/clothing/head/helmet", ["head"]],
  ["/obj/item/radio/headset/abductor", ["ears"]],
  ["/obj/item/radio/headset/syndicate/alt", ["ears"]],
  ["/obj/item/radio/headset/headset_sec/alt", ["ears"]],
  ["/obj/item/radio/headset/heads/captain/alt", ["ears"]],
  ["/obj/item/radio/headset/heads/hos", ["ears"]],
  ["/obj/item/radio/headset/headset_cent/alt", ["ears"]],
];

/** The slots an item gives ear protection in, if any */
export function earProtectionSlots(I: Item): string[] | null {
  // helmet/knight/Initialize() takes its component off again
  if (I.isType("/obj/item/clothing/head/helmet/knight")) return null;
  for (const [type, slots] of EAR_PROTECTION) if (I.isType(type)) return slots;
  return null;
}

// reducebang(): one point per protecting item worn where it counts
world.events.on("carbonSoundbang", (C: Carbon, reflist: { intensity: number }) => {
  if (!(C instanceof Human)) return;
  for (const [slot, I] of Object.entries(C.slots)) {
    if (!I) continue;
    if (earProtectionSlots(I)?.includes(slot)) reflist.intensity--;
  }
});
