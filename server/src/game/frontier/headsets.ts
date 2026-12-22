// The factions' headsets (a departure, docs/2026-12-21-frontier.md): each carries its own faction's channels on :h, :s
// and :e, its officers' on :c, and everybody's open channel on ;. wireless.ts says
// how far any of them gets. A key can be drawn with a screwdriver, and one in the wrong ear is worth having.
import { CREW_CHANNELS } from "../communications";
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
  const [officers, shore, engines] = CREW_CHANNELS[F.channel as keyof typeof CREW_CHANNELS];
  const key = `/obj/item/encryptionkey/crew/${F.id}`;
  const heard = { [F.channel]: 1, [shore]: 1, [engines]: 1 };
  const says = `:h is everybody, :s is ${shore}, for whoever is ashore, and :e is ${engines}, for whoever keeps her running`;
  defineType(key, "/obj/item/encryptionkey", { name: `${F.name} encryption key`, desc: `It opens the ${F.channel} channels: ${says}.`, iconState: LOOK[F.id].key, channels: heard });
  defineType(`${key}/officer`, key, { name: `${F.name} officers' key`, desc: `It opens the ${F.channel} channels: ${says}. And :c is ${officers}, for officers.`, channels: { ...heard, [officers]: 1 } });
  defineType(headsetOf(F.id), "/obj/item/radio/headset/crew", { name: `${F.channel} headset`, desc: `Issued to ${F.members}. ${says}; and ; is the whole Reach. The ship's signal rack carries all but the last, and only so far.`, iconState: LOOK[F.id].set, keyslot: { $new: key } });
  defineType(headsetOf(F.id, true), headsetOf(F.id), { name: `${F.channel} officers' headset`, desc: `Issued to officers of ${F.name}. ${says}; :c is ${officers}, for officers; and ; is the whole Reach.`, command: true, keyslot: { $new: `${key}/officer` } });
}
