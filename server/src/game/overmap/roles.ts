// The overmap's ghost roles (a departure, docs/2026-12-20-space.md): the Verdance colonists and their mayor, the
// Isenmark settlers who speak only Sol Common, the plasmamen of Vesper IX, the lizard empire's scouts and the
// Syndicate's explorers. Each sleeper belongs to a budget group (spawner_budget.ts) that decides if it's there.
import { defineType } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { MobSpawn } from "../mob_spawn";
import type { Living } from "../mobs/living";
import { Human } from "../mobs/human";

const SLEEPER = { icon: "icons/obj/lavaland/spawners.dmi", iconState: "cryostasis_sleeper", roundstart: false, death: false, random: true };
const T = (path: string) => ({ $type: path });

// ---- Verdance ----
defineType("/datum/outfit/colonist", "/datum/outfit", {
  name: "Colonist",
  uniform: T("/obj/item/clothing/under/rank/civilian/hydroponics"),
  shoes: T("/obj/item/clothing/shoes/workboots"),
  gloves: T("/obj/item/clothing/gloves/botanic_leather"),
  head: T("/obj/item/clothing/head/soft/grey"),
  back: T("/obj/item/storage/backpack"),
  ears: T("/obj/item/radio/headset"),
  id: T("/obj/item/card/id"),
  rPocket: T("/obj/item/flashlight"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/hatchet": 1 },
});
defineType("/datum/outfit/colonist/mayor", "/datum/outfit/colonist", {
  name: "Colony Mayor",
  uniform: T("/obj/item/clothing/under/suit/black"),
  shoes: T("/obj/item/clothing/shoes/laceup"),
  gloves: null,
  head: T("/obj/item/clothing/head/bowler"),
  neck: T("/obj/item/clothing/neck/tie/red"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/stack/spacecash/c1000": 1 },
});
defineType("/obj/effect/mob_spawn/human/colonist", "/obj/effect/mob_spawn/human", {
  ...SLEEPER,
  name: "colonist's cryostasis bed",
  desc: "A colonist sleeps in it, waiting for the colony to need another pair of hands.",
  mobName: "a Verdance colonist",
  outfit: T("/datum/outfit/colonist"),
  idJob: "Colonist",
  assignedrole: "Colonist",
  flavourText: "<span class='big bold'>You are a colonist of Verdance,</span><b> a small Nanotrasen farming colony on a green and quiet world. Work the fields, raise buildings and make the colony grow. Listen to your mayor. The station is a long way off, and visitors are rare: be welcoming, but the colony comes first.</b>",
});
defineType("/obj/effect/mob_spawn/human/colonist/mayor", "/obj/effect/mob_spawn/human/colonist", {
  name: "mayor's cryostasis bed",
  mobName: "the mayor of Verdance",
  outfit: T("/datum/outfit/colonist/mayor"),
  idJob: "Colony Mayor",
  assignedrole: "Colony Mayor",
  flavourText: "<span class='big bold'>You are the mayor of Verdance,</span><b> a small Nanotrasen farming colony. Three colonists look to you. Keep them fed, sheltered and working, decide what the colony builds next, and speak for it to whoever comes down from the sky.</b>",
});

// ---- Isenmark ----
defineType("/datum/outfit/tundra_settler", "/datum/outfit", {
  name: "Isenmark Settler",
  uniform: T("/obj/item/clothing/under/color/brown"),
  suit: T("/obj/item/clothing/suit/hooded/wintercoat"),
  shoes: T("/obj/item/clothing/shoes/winterboots"),
  gloves: T("/obj/item/clothing/gloves/fingerless"),
  head: T("/obj/item/clothing/head/ushanka"),
  back: T("/obj/item/storage/backpack"),
  backpackContents: { "/obj/item/flashlight/lantern": 1, "/obj/item/kitchen/knife": 1 },
});
defineType("/obj/effect/mob_spawn/human/tundra_settler", "/obj/effect/mob_spawn/human", {
  ...SLEEPER,
  name: "settler's fur bedroll",
  desc: "Someone is asleep under a heap of furs.",
  iconState: "cryostasis_sleeper",
  mobName: "an Isenmark settler",
  mobSpecies: T("/datum/species/human"),
  outfit: T("/datum/outfit/tundra_settler"),
  assignedrole: "Isenmark Settler",
  flavourText: "<span class='big bold'>You are a settler of Isenmark,</span><b> one of a handful of free people who left the crowded Sol worlds for this frozen forest. You owe nothing to Nanotrasen or anyone else. You speak only Sol Common, the tongue of home. Hunt, build, keep the fires going, and decide for yourselves what to make of strangers.</b>",
});
/** The settlers know Sol Common and nothing else */
export class TundraSettlerSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/tundra_settler";
  override special(m: Living) {
    onlySolCommon(m);
  }
}
registerType("/obj/effect/mob_spawn/human/tundra_settler", TundraSettlerSpawn);

export function onlySolCommon(m: Living) {
  m.removeAllLanguages();
  m.removeLanguage("galactic_common", true);
  m.grantLanguage("sol_common");
  m.getLanguageHolder().selectedDefaultLanguage = "sol_common";
}

// ---- Vesper IX ----
defineType("/datum/outfit/plasmaman_native", "/datum/outfit", {
  name: "Vesper Plasmaman",
  uniform: T("/obj/item/clothing/under/plasmaman"),
  shoes: T("/obj/item/clothing/shoes/workboots"),
  back: T("/obj/item/storage/backpack"),
  backpackContents: { "/obj/item/clothing/head/helmet/space/plasmaman": 1, "/obj/item/tank/internals/plasmaman/belt/full": 1, "/obj/item/pickaxe": 1 },
});
defineType("/obj/effect/mob_spawn/human/plasmaman_native", "/obj/effect/mob_spawn/human", {
  ...SLEEPER,
  name: "plasma-crusted stasis pod",
  desc: "Violet crystals have grown over it. Something inside is breathing the planet's air.",
  mobName: "a Vesper plasmaman",
  mobSpecies: T("/datum/species/plasmaman"),
  outfit: T("/datum/outfit/plasmaman_native"),
  assignedrole: "Vesper Plasmaman",
  flavourText: "<span class='big bold'>You are a plasmaman of Vesper IX.</span><b> Your people built these halls long before Nanotrasen came to dig, and left long before you woke. Here, in the plasma air, you breathe freely and nothing burns. Out there, oxygen sets you alight: keep your suit and helmet close if you ever leave.</b>",
});

// ---- the ships ----
defineType("/datum/outfit/lizard_scout", "/datum/outfit", {
  name: "Lizard Empire Scout",
  uniform: T("/obj/item/clothing/under/color/darkgreen"),
  shoes: T("/obj/item/clothing/shoes/jackboots"),
  gloves: T("/obj/item/clothing/gloves/fingerless"),
  back: T("/obj/item/storage/backpack"),
  belt: T("/obj/item/twohanded/spear"),
  ears: T("/obj/item/radio/headset"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/gps": 1 },
});
defineType("/obj/effect/mob_spawn/human/lizard_scout", "/obj/effect/mob_spawn/human", {
  ...SLEEPER,
  name: "imperial scout's sleeper",
  desc: "A scaled warrior of the lizard empire rests in it between watches.",
  mobName: "an imperial scout",
  mobSpecies: T("/datum/species/lizard"),
  outfit: T("/datum/outfit/lizard_scout"),
  assignedrole: "Imperial Scout",
  flavourText: "<span class='big bold'>You are a scout of the lizard empire,</span><b> sent with your ship to chart this sector, which Nanotrasen has started to claim. Map its worlds, learn what the station is, and report it all home. You are scouts, not raiders: fight only if you are attacked, and bring the ship home.</b>",
});
export class LizardScoutSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/lizard_scout";
  override special(m: Living) {
    m.grantLanguage("draconic");
    m.getLanguageHolder().selectedDefaultLanguage = "draconic";
  }
}
registerType("/obj/effect/mob_spawn/human/lizard_scout", LizardScoutSpawn);

defineType("/datum/outfit/syndicate_explorer", "/datum/outfit", {
  name: "Syndicate Explorer",
  uniform: T("/obj/item/clothing/under/syndicate"),
  shoes: T("/obj/item/clothing/shoes/combat"),
  gloves: T("/obj/item/clothing/gloves/combat"),
  back: T("/obj/item/storage/backpack/explorer"),
  ears: T("/obj/item/radio/headset/syndicate/alt"),
  id: T("/obj/item/card/id/syndicate/anyone"),
  belt: T("/obj/item/storage/belt/utility/full"),
  rPocket: T("/obj/item/gps/mining"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/pickaxe": 1, "/obj/item/kitchen/knife/combat/survival": 1 },
});
defineType("/obj/effect/mob_spawn/human/syndicate_explorer", "/obj/effect/mob_spawn/human", {
  ...SLEEPER,
  icon: "icons/obj/machines/sleeper.dmi",
  iconState: "sleeper_s",
  name: "Syndicate explorer's sleeper",
  desc: "A Syndicate sleeper, its crewman resting between surveys.",
  mobName: "a Syndicate explorer",
  outfit: T("/datum/outfit/syndicate_explorer"),
  faction: "syndicate",
  assignedrole: "Syndicate Explorer",
  flavourText: "<span class='big bold'>You are a Syndicate explorer,</span><b> crew of a survey vessel sent to find what this sector holds before Nanotrasen takes it all. Survey the planets, mine what's worth having and bring it home. You are not an operative. Leave the station alone unless it comes for you, and keep your ship in one piece.</b>",
});

/** The settlers and the scouts are humans with their languages set; anything else is left as it is */
export function isOvermapRole(m: Living) {
  return m instanceof Human && !!m.mind?.assignedRole && ["Colonist", "Colony Mayor", "Isenmark Settler", "Vesper Plasmaman", "Imperial Scout", "Syndicate Explorer"].includes(m.mind.assignedRole);
}
