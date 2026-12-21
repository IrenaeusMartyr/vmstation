// The factions' headsets (a departure, docs/2026-12-21-frontier.md): each carries its own faction's channel on :h, and
// everybody's open channel on ;. A key can be drawn with a screwdriver, and one in the wrong ear is worth having.
import { defineType } from "../../engine/typetree";
import { FACTIONS } from "./factions";
import { headsetOf } from "./outfits";

const LOOK: Record<string, { set: string; key: string }> = {
  nanotrasen: { set: "com_headset", key: "com_cypherkey" },
  lizard: { set: "cargo_headset", key: "cargo_cypherkey" },
  syndicate: { set: "syndie_headset", key: "syn_cypherkey" },
  settlers: { set: "med_headset", key: "med_cypherkey" },
};
defineType("/obj/item/radio/headset/crew", "/obj/item/radio/headset", { name: "crew headset" });
for (const F of Object.values(FACTIONS)) {
  const key = `/obj/item/encryptionkey/crew/${F.id}`;
  defineType(key, "/obj/item/encryptionkey", { name: `${F.name} encryption key`, desc: `It opens the ${F.channel} channel. To talk on it, use :h.`, iconState: LOOK[F.id].key, channels: { [F.channel]: 1 } });
  defineType(headsetOf(F.id), "/obj/item/radio/headset/crew", { name: `${F.channel} headset`, desc: `Issued to ${F.members}. Speak to all of them with :h, and to the whole Reach with ;`, iconState: LOOK[F.id].set, keyslot: { $new: key } });
}
