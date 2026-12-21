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
// A colonist is dressed for the fields, with the tools of the day's work and a handheld radio: there are no
// telecommunications out here, and a handheld carries across the colony
defineType("/datum/outfit/colonist", "/datum/outfit", {
  name: "Colonist",
  uniform: T("/obj/item/clothing/under/rank/civilian/hydroponics"),
  suit: T("/obj/item/clothing/suit/apron/overalls"),
  shoes: T("/obj/item/clothing/shoes/workboots"),
  gloves: T("/obj/item/clothing/gloves/botanic_leather"),
  head: T("/obj/item/clothing/head/soft/grey"),
  back: T("/obj/item/storage/backpack"),
  belt: T("/obj/item/storage/bag/plants"),
  id: T("/obj/item/card/id"),
  lPocket: T("/obj/item/radio"),
  rPocket: T("/obj/item/flashlight"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/hatchet": 1, "/obj/item/cultivator": 1, "/obj/item/shovel/spade": 1, "/obj/item/plant_analyzer": 1 },
});
// The mayor carries the colony's voice, its money and a flag for the next field
defineType("/datum/outfit/colonist/mayor", "/datum/outfit/colonist", {
  name: "Colony Mayor",
  uniform: T("/obj/item/clothing/under/suit/black"),
  suit: null,
  shoes: T("/obj/item/clothing/shoes/laceup"),
  gloves: null,
  head: T("/obj/item/clothing/head/bowler"),
  neck: T("/obj/item/clothing/neck/tie/red"),
  belt: null,
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/stack/spacecash/c1000": 1, "/obj/item/megaphone": 1, "/obj/item/clipboard": 1, "/obj/item/claim_flag/nanotrasen": 1, "/obj/item/twohanded/binoculars": 1 },
});
defineType("/obj/effect/mob_spawn/human/colonist", "/obj/effect/mob_spawn/human", {
  ...SLEEPER,
  name: "colonist's cryostasis bed",
  desc: "A colonist sleeps in it, waiting for the colony to need another pair of hands.",
  mobName: "a Verdance colonist",
  outfit: T("/datum/outfit/colonist"),
  idJob: "Colonist",
  assignedrole: "Colonist",
  flavourText: "<span class='big bold'>You are a colonist of Tillerman's Rest,</span><b> a small Nanotrasen farming colony on the green world of Verdance. Work the fields, keep the stock, raise buildings from the workshop's stores and make the colony grow: its produce goes out on whatever ship lands. Listen to your mayor. Mind the bears in the cave, and leave the old stones in the woods alone. The station is a long way off, and visitors are rare: be welcoming, but the colony comes first.</b>",
});
defineType("/obj/effect/mob_spawn/human/colonist/mayor", "/obj/effect/mob_spawn/human/colonist", {
  name: "mayor's cryostasis bed",
  mobName: "the mayor of Verdance",
  outfit: T("/datum/outfit/colonist/mayor"),
  idJob: "Colony Mayor",
  assignedrole: "Colony Mayor",
  flavourText: "<span class='big bold'>You are the mayor of Tillerman's Rest,</span><b> a small Nanotrasen farming colony on Verdance. Three colonists look to you. Keep them fed, sheltered and working, decide what the colony builds next, and speak for it to whoever comes down from the sky. The colony's strongbox in the hall is yours: its money, its shotgun, and the company's flags. Verdance is Nanotrasen's while its flag stands on the green: see that it does.</b>",
});

// ---- Isenmark ----
// A settler is dressed for the cold and armed for the hunt: a spear in hand, a knife, a bola for what runs
defineType("/datum/outfit/tundra_settler", "/datum/outfit", {
  name: "Isenmark Settler",
  uniform: T("/obj/item/clothing/under/color/brown"),
  suit: T("/obj/item/clothing/suit/hooded/wintercoat"),
  shoes: T("/obj/item/clothing/shoes/winterboots"),
  gloves: T("/obj/item/clothing/gloves/fingerless"),
  head: T("/obj/item/clothing/head/ushanka"),
  neck: T("/obj/item/clothing/neck/scarf"),
  back: T("/obj/item/storage/backpack/satchel/leather"),
  lPocket: T("/obj/item/flashlight/lantern"),
  rPocket: T("/obj/item/kitchen/knife/combat/survival"),
  rHand: T("/obj/item/twohanded/spear"),
  backpackContents: { "/obj/item/restraints/legcuffs/bola": 1, "/obj/item/hatchet": 1, "/obj/item/storage/box/matches": 1, "/obj/item/reagent_containers/food/snacks/sausage": 2 },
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
  flavourText: "<span class='big bold'>You are a settler of Isenmark,</span><b> one of a handful of free people who left the crowded Sol worlds for this frozen forest. You owe nothing to Nanotrasen or anyone else. You speak only Sol Common, the tongue of home. Hunt the woods, fish the lake through the holes in its ice, smoke what you catch, and trade at the stall for what the land won't give. Keep the fire in the middle burning. The Compact in the elder's igloo is your law: nobody owns this land, and no flag but your own stands on it. The barrow of ice is best left alone. Decide for yourselves what to make of strangers.</b>",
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
// A keeper needs no helmet at home, and carries one for the day they leave: with it a full tank, a pick for the
// crystal, an extinguisher for the day oxygen finds them, and milk
defineType("/datum/outfit/plasmaman_native", "/datum/outfit", {
  name: "Vesper Plasmaman",
  uniform: T("/obj/item/clothing/under/plasmaman"),
  shoes: T("/obj/item/clothing/shoes/workboots"),
  gloves: T("/obj/item/clothing/gloves/color/black"),
  back: T("/obj/item/storage/backpack"),
  belt: T("/obj/item/storage/belt/utility/full"),
  lPocket: T("/obj/item/radio"),
  rPocket: T("/obj/item/extinguisher/mini"),
  backpackContents: { "/obj/item/clothing/head/helmet/space/plasmaman": 1, "/obj/item/tank/internals/plasmaman/belt/full": 1, "/obj/item/pickaxe/mini": 1, "/obj/item/reagent_containers/food/condiment/milk": 1, "/obj/item/flashlight/lantern": 1 },
});
defineType("/obj/effect/mob_spawn/human/plasmaman_native", "/obj/effect/mob_spawn/human", {
  ...SLEEPER,
  name: "plasma-crusted stasis pod",
  desc: "Violet crystals have grown over it. Something inside is breathing the planet's air.",
  mobName: "a Vesper plasmaman",
  mobSpecies: T("/datum/species/plasmaman"),
  outfit: T("/datum/outfit/plasmaman_native"),
  assignedrole: "Vesper Plasmaman",
  flavourText: "<span class='big bold'>You are a plasmaman of Vesper IX.</span><b> Your people built these halls long before Nanotrasen came to dig, and left long before you woke. You were left to keep the Heart in the great hall beating, and you are a keeper still. Here, in the plasma air, you breathe freely and nothing burns. Out there, oxygen sets you alight: keep your suit and helmet close if you ever leave. Ships come to this world for fuel, and the Halls have it to give: canisters, sheets, the crystal that grows in the dust. Trade it as you see fit. The orange-suited dead at the company's works are not who they were. Do not let them near the Heart.</b>",
});

// ---- the ships ----
// A scout carries what charting a world takes: a standard to plant, a glass to see with, and a radio for the ship
defineType("/datum/outfit/lizard_scout", "/datum/outfit", {
  name: "Lizard Empire Scout",
  uniform: T("/obj/item/clothing/under/color/darkgreen"),
  suit: T("/obj/item/clothing/suit/armor/bone"),
  shoes: T("/obj/item/clothing/shoes/jackboots"),
  gloves: T("/obj/item/clothing/gloves/bracer"),
  back: T("/obj/item/storage/backpack/satchel/leather"),
  belt: T("/obj/item/storage/belt/mining/primitive"),
  lPocket: T("/obj/item/radio"),
  rPocket: T("/obj/item/gps"),
  rHand: T("/obj/item/twohanded/spear"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/claim_flag/lizard": 1, "/obj/item/twohanded/binoculars": 1, "/obj/item/flashlight/lantern": 1, "/obj/item/kitchen/knife/combat/bone": 1 },
});
defineType("/obj/effect/mob_spawn/human/lizard_scout", "/obj/effect/mob_spawn/human", {
  ...SLEEPER,
  name: "imperial scout's sleeper",
  desc: "A scaled warrior of the lizard empire rests in it between watches.",
  mobName: "an imperial scout",
  mobSpecies: T("/datum/species/lizard"),
  outfit: T("/datum/outfit/lizard_scout"),
  assignedrole: "Imperial Scout",
  flavourText: "<span class='big bold'>You are a scout of the lizard empire,</span><b> sent with your ship to chart this sector, which Nanotrasen has started to claim. Map its worlds, plant the Empress's standard on every one that has no master, and learn what the station is. An old claim of the empire's still stands on the world of violet sky: see that it stands yet, and fill the ship's heaters there, for she burns plasma and will not fly without it. You are scouts, not raiders: fight only if you are attacked, and bring the ship home.</b>",
});
export class LizardScoutSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/lizard_scout";
  override special(m: Living) {
    m.grantLanguage("draconic");
    m.getLanguageHolder().selectedDefaultLanguage = "draconic";
  }
}
registerType("/obj/effect/mob_spawn/human/lizard_scout", LizardScoutSpawn);

// An explorer is a prospector with a gun on the ship: tools, a scanner, a marker to plant, a mask for bad air
defineType("/datum/outfit/syndicate_explorer", "/datum/outfit", {
  name: "Syndicate Explorer",
  uniform: T("/obj/item/clothing/under/syndicate"),
  shoes: T("/obj/item/clothing/shoes/combat"),
  gloves: T("/obj/item/clothing/gloves/combat"),
  mask: T("/obj/item/clothing/mask/gas/syndicate"),
  glasses: T("/obj/item/clothing/glasses/meson"),
  back: T("/obj/item/storage/backpack/explorer"),
  ears: T("/obj/item/radio/headset/syndicate/alt"),
  id: T("/obj/item/card/id/syndicate/anyone"),
  belt: T("/obj/item/storage/belt/utility/full"),
  lPocket: T("/obj/item/mining_scanner"),
  rPocket: T("/obj/item/gps/mining"),
  backpackContents: { "/obj/item/storage/box/survival": 1, "/obj/item/pickaxe/mini": 1, "/obj/item/kitchen/knife/combat/survival": 1, "/obj/item/claim_flag/syndicate": 1, "/obj/item/shovel": 1, "/obj/item/tank/internals/emergency_oxygen/engi": 1 },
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
  flavourText: "<span class='big bold'>You are a Syndicate explorer,</span><b> crew of a survey vessel sent to find what this sector holds before Nanotrasen takes it all. Survey the planets, plant the group's marker on whatever is unclaimed, mine what's worth having and bring it home. The orange world is the prize: its powder is worth more than the ship. There is a cache waiting on the white one. The ship burns plasma: watch the heaters, and fill them on the violet world. You are not an operative. Leave the station alone unless it comes for you, and keep your ship in one piece.</b>",
});

/** The settlers and the scouts are humans with their languages set; anything else is left as it is */
export function isOvermapRole(m: Living) {
  return m instanceof Human && !!m.mind?.assignedRole && ["Colonist", "Colony Mayor", "Isenmark Settler", "Vesper Plasmaman", "Imperial Scout", "Syndicate Explorer"].includes(m.mind.assignedRole);
}
