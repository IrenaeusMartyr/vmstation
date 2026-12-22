// What the crews of the frontier wear (a departure, docs/2026-12-21-frontier.md): what every post's outfit has in
// common, and the headset of each faction. The outfits themselves are in crew_<faction>.ts.
import { defineType, typeExists } from "../../engine/typetree";
import { FACTIONS, POST_KINDS, postKind, type FactionId, type PostId } from "./factions";

export const T = (path: string) => ({ $type: path });
export const outfitOf = (faction: FactionId, post: PostId) => `/datum/outfit/crew/${faction}/${post}`;
export const headsetOf = (faction: FactionId, officer = false) => `/obj/item/radio/headset/crew/${faction}${officer ? "/officer" : ""}`;

defineType("/datum/outfit/crew", "/datum/outfit", {
  name: "Crew",
  uniform: T("/obj/item/clothing/under/color/grey"),
  shoes: T("/obj/item/clothing/shoes/workboots"),
  back: T("/obj/item/storage/backpack/satchel"),
  id: T("/obj/item/card/id"),
  box: T("/obj/item/storage/box/survival"),
});
for (const F of Object.values(FACTIONS)) {
  defineType(`/datum/outfit/crew/${F.id}`, "/datum/outfit/crew", { name: `${F.name} crew`, ears: T(headsetOf(F.id)) });
}

/** An outfit for a post: what it wears over the faction's own. Slots are named as /datum/outfit's vars are; a pack's
 *  contents are counted ({ "/obj/item/crowbar": 1 }). `faction` alone, with no post, sets what all of its posts share */
export function crewOutfit(faction: FactionId, post: PostId | null, vars: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(vars)) out[k] = typeof v === "string" && v.startsWith("/") ? T(v) : v;
  if (!post) return void defineType(`/datum/outfit/crew/${faction}`, "/datum/outfit/crew", { name: `${FACTIONS[faction].name} crew`, ears: T(headsetOf(faction)), ...out });
  defineType(outfitOf(faction, post), `/datum/outfit/crew/${faction}`, { name: FACTIONS[faction].titles[post], ...(postKind(post).officer ? { ears: T(headsetOf(faction, true)) } : {}), ...out });
}
/** Posts nobody has drawn an outfit for wear the faction's own */
export function fillOutfits() {
  for (const F of Object.values(FACTIONS)) for (const P of POST_KINDS) if (!typeExists(outfitOf(F.id, P.id))) crewOutfit(F.id, P.id, {});
}
