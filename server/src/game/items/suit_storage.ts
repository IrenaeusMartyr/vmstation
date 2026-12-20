// What goes in the suit storage slot of armour, detective's clothing and hardsuits: the *_allowed lists of
// __DEFINES/inventory.dm, which these suits take in Initialize()
const ADVANCED_HARDSUIT = [
  "/obj/item/ammo_box",
  "/obj/item/ammo_casing",
  "/obj/item/flashlight",
  "/obj/item/gun",
  "/obj/item/melee/baton",
  "/obj/item/reagent_containers/spray/pepper",
  "/obj/item/restraints/handcuffs",
  "/obj/item/tank/internals",
];
const SECURITY_HARDSUIT = [
  "/obj/item/ammo_box",
  "/obj/item/ammo_casing",
  "/obj/item/flashlight",
  "/obj/item/gun/ballistic",
  "/obj/item/gun/energy",
  "/obj/item/melee/baton",
  "/obj/item/reagent_containers/spray/pepper",
  "/obj/item/restraints/handcuffs",
  "/obj/item/tank/internals",
];
const DETECTIVE_VEST = [
  "/obj/item/ammo_box",
  "/obj/item/ammo_casing",
  "/obj/item/detective_scanner",
  "/obj/item/flashlight",
  "/obj/item/taperecorder",
  "/obj/item/gun/ballistic",
  "/obj/item/gun/energy",
  "/obj/item/lighter",
  "/obj/item/melee/baton",
  "/obj/item/melee/classic_baton",
  "/obj/item/reagent_containers/spray/pepper",
  "/obj/item/restraints/handcuffs",
  "/obj/item/storage/fancy/cigarettes",
  "/obj/item/tank/internals/emergency_oxygen",
  "/obj/item/tank/internals/plasmaman",
];
const SECURITY_VEST = [
  "/obj/item/ammo_box",
  "/obj/item/ammo_casing",
  "/obj/item/flashlight",
  "/obj/item/gun/ballistic",
  "/obj/item/gun/energy",
  "/obj/item/kitchen/knife/combat",
  "/obj/item/melee/baton",
  "/obj/item/melee/classic_baton/telescopic",
  "/obj/item/reagent_containers/spray/pepper",
  "/obj/item/restraints/handcuffs",
  "/obj/item/tank/internals/emergency_oxygen",
  "/obj/item/tank/internals/plasmaman",
];
const SECURITY_WINTERCOAT = [
  "/obj/item/ammo_box",
  "/obj/item/ammo_casing",
  "/obj/item/flashlight",
  "/obj/item/storage/fancy/cigarettes",
  "/obj/item/gun/ballistic",
  "/obj/item/gun/energy",
  "/obj/item/lighter",
  "/obj/item/melee/baton",
  "/obj/item/melee/classic_baton/telescopic",
  "/obj/item/reagent_containers/spray/pepper",
  "/obj/item/restraints/handcuffs",
  "/obj/item/tank/internals/emergency_oxygen",
  "/obj/item/tank/internals/plasmaman",
  "/obj/item/toy",
];

/** Each kind of suit's list, subtypes first. Armour and shielded hardsuits only take theirs if the type has none */
const LISTS: [path: string, allowed: string[], onlyIfUnset?: boolean][] = [
  ["/obj/item/clothing/suit/armor/vest/det_suit", DETECTIVE_VEST],
  ["/obj/item/clothing/suit/armor", SECURITY_VEST, true],
  ["/obj/item/clothing/suit/det_suit", DETECTIVE_VEST],
  ["/obj/item/clothing/suit/toggle/owlwings", SECURITY_VEST],
  ["/obj/item/clothing/suit/hooded/wintercoat/captain", SECURITY_WINTERCOAT],
  ["/obj/item/clothing/suit/hooded/wintercoat/security", SECURITY_WINTERCOAT],
  ["/obj/item/clothing/suit/space/hardsuit/security", SECURITY_HARDSUIT],
  ["/obj/item/clothing/suit/space/hardsuit/swat", SECURITY_HARDSUIT],
  ["/obj/item/clothing/suit/space/hardsuit/shielded", ADVANCED_HARDSUIT, true],
  ["/obj/item/clothing/suit/space/hardsuit/flightsuit", ADVANCED_HARDSUIT],
];

/** The suit's allowed list, given the one its type came with */
export function suitStorageList(type: string, own: string[] | null): string[] | null {
  const entry = LISTS.find(([path]) => type === path || type.startsWith(`${path}/`));
  const list = !entry || (entry[2] && own) ? own : entry[1];
  // A departure: a space suit or hardsuit carries a jetpack in its suit storage, where the original takes only an
  // internals tank (a plasmaman's suit already took any tank)
  if (list && (type === "/obj/item/clothing/suit/space" || type.startsWith("/obj/item/clothing/suit/space/")) && !list.includes(JETPACK)) return [...list, JETPACK];
  return list;
}
const JETPACK = "/obj/item/tank/jetpack";
