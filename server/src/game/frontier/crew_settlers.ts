// What the Free Colonies' crew wear and carry (a departure, docs/2026-12-21-frontier.md): an outfit for every post
// in factions.ts, /datum/outfit/crew/settlers/<post>. They came to build a town, so their kit is farm and workshop
// before it is anything else, and only the marshal's people carry much of a gun. The teal jumpsuit, the navy command
// uniform and the medical whites are the seed ship's own (overmap/clothing.ts). The pilot, the naturalist, the
// storekeeper and the chief engineer have clothes of their own, drawn by
// tools/scripts/art/make_frontier_settlers_icons.py
import { defineType } from "../../engine/typetree";
import { crewOutfit } from "./outfits";
import { BILLY_CAN, FIELD_SCANNER, PHYSIC_CASE, SAMPLE_CASE, SURVEY_SLATE } from "./parts";

/** A garment of the settlers' sheets: its state there, and the original's inhand state nearest its colour */
function garment(state: string, inhand: string, name: string, desc: string, more: Record<string, unknown> = {}) {
  defineType(`/obj/item/clothing/under/colony/${state}`, "/obj/item/clothing/under/colony", { name, desc, icon: "icons/vm/space/fr_settlers_items", alternateWornIcon: "icons/vm/space/fr_settlers_worn", iconState: `colony_${state}`, itemColor: `colony_${state}`, itemState: inhand, canAdjust: false, ...more });
  return `/obj/item/clothing/under/colony/${state}`;
}
const PILOT = garment("pilot", "o_suit", "colony pilot's flight suit", "Rust orange, with a fleece collar and teal webbing crossed at the back to hang a harness on. There is a hen feather in the breast pocket. It is there for luck, and it stays there.");
const NATURALIST = garment("naturalist", "lb_suit", "colony naturalist's field suit", "Khaki, with a teal collar, more pockets than anybody needs and green at both knees. Every pocket has something pressed flat in it.");
const STOREKEEPER = garment("storekeeper", "lb_suit", "colony storekeeper's apron", "A teal shirt with the sleeves gartered and a canvas apron over it. The pencil in the apron is tied on, because people borrow pencils.");
const CHIEF = garment("chief", "bl_suit", "colony chief engineer's coveralls", "Navy, banded in yellow that shines back at a lamp, with the Colonies' teal at the collar and gold at the shoulder. The cuffs are burnt. They came burnt.");

const FLAG = "/obj/item/claim_flag/settlers";
const RADIO = "/obj/item/radio";
const LAMP = "/obj/item/flashlight/lantern";

crewOutfit("settlers", null, {
  uniform: "/obj/item/clothing/under/colony",
  shoes: "/obj/item/clothing/shoes/workboots",
  back: "/obj/item/storage/backpack/satchel/leather",
  lPocket: RADIO,
  rPocket: LAMP,
  backpackContents: { "/obj/item/crowbar": 1 },
});

// ---- those who answer for the others ----
crewOutfit("settlers", "captain", {
  uniform: "/obj/item/clothing/under/colony/command",
  suit: "/obj/item/clothing/suit/jacket/miljacket",
  shoes: "/obj/item/clothing/shoes/laceup",
  head: "/obj/item/clothing/head/beret/black",
  neck: "/obj/item/clothing/neck/cloak",
  id: "/obj/item/card/id/gold",
  backpackContents: { "/obj/item/megaphone": 1, "/obj/item/twohanded/binoculars": 1, "/obj/item/gun/energy/e_gun/mini": 1, [FLAG]: 2 },
});
crewOutfit("settlers", "mate", {
  uniform: "/obj/item/clothing/under/colony/command",
  shoes: "/obj/item/clothing/shoes/laceup",
  head: "/obj/item/clothing/head/beret",
  id: "/obj/item/card/id/silver",
  backpackContents: { "/obj/item/clipboard": 1, "/obj/item/pen": 1, "/obj/item/storage/box/ids": 1, "/obj/item/gps": 1, "/obj/item/gun/energy/e_gun/mini": 1, [FLAG]: 2 },
});

// ---- the bridge ----
crewOutfit("settlers", "helm", {
  uniform: PILOT,
  suit: "/obj/item/clothing/suit/jacket",
  gloves: "/obj/item/clothing/gloves/fingerless",
  glasses: "/obj/item/clothing/glasses/sunglasses",
  backpackContents: { "/obj/item/twohanded/binoculars": 1, "/obj/item/gps": 1, "/obj/item/wrench": 1, "/obj/item/tank/internals/plasma/full": 1 },
});
crewOutfit("settlers", "gunner", {
  uniform: "/obj/item/clothing/under/colony/command",
  suit: "/obj/item/clothing/suit/armor/vest/alt",
  shoes: "/obj/item/clothing/shoes/jackboots",
  gloves: "/obj/item/clothing/gloves/color/black",
  head: "/obj/item/clothing/head/beret/sec/navyofficer",
  glasses: "/obj/item/clothing/glasses/hud/security/sunglasses",
  belt: "/obj/item/storage/belt/security/full",
  id: "/obj/item/card/id/silver",
  backpackContents: { "/obj/item/gun/energy/e_gun": 1, "/obj/item/storage/box/handcuffs": 1, [FLAG]: 1 },
});

// ---- engineering ----
crewOutfit("settlers", "chief", {
  uniform: CHIEF,
  suit: "/obj/item/clothing/suit/hazardvest",
  gloves: "/obj/item/clothing/gloves/color/yellow",
  head: "/obj/item/clothing/head/hardhat/white",
  glasses: "/obj/item/clothing/glasses/meson/engine",
  back: "/obj/item/storage/backpack/industrial",
  belt: "/obj/item/storage/belt/utility/chief/full",
  id: "/obj/item/card/id/silver",
  backpackContents: { "/obj/item/areaeditor/blueprints": 1, "/obj/item/construction/rcd/loaded": 1, "/obj/item/pipe_dispenser": 1, "/obj/item/analyzer": 1, [FLAG]: 1 },
});
crewOutfit("settlers", "engineer", {
  suit: "/obj/item/clothing/suit/hazardvest",
  gloves: "/obj/item/clothing/gloves/color/yellow",
  head: "/obj/item/clothing/head/hardhat",
  glasses: "/obj/item/clothing/glasses/meson",
  back: "/obj/item/storage/backpack/industrial",
  belt: "/obj/item/storage/belt/utility/full",
  backpackContents: { "/obj/item/stack/cable_coil": 2, "/obj/item/analyzer": 1, "/obj/item/t_scanner": 1, "/obj/item/weldingtool/largetank": 1 },
});

// ---- the doctors and the naturalists ----
crewOutfit("settlers", "surgeon", {
  uniform: "/obj/item/clothing/under/colony/medic",
  suit: "/obj/item/clothing/suit/toggle/labcoat",
  shoes: "/obj/item/clothing/shoes/sneakers/white",
  gloves: "/obj/item/clothing/gloves/color/latex/nitrile",
  glasses: "/obj/item/clothing/glasses/hud/health",
  back: "/obj/item/storage/backpack/medic",
  belt: "/obj/item/storage/belt/medical",
  backpackContents: { [PHYSIC_CASE]: 1, "/obj/item/storage/firstaid/regular": 1, "/obj/item/healthanalyzer": 1, "/obj/item/reagent_containers/hypospray/medipen": 2, "/obj/item/roller": 1 },
});
crewOutfit("settlers", "surveyor", {
  uniform: NATURALIST,
  head: "/obj/item/clothing/head/fedora/det_hat",
  belt: "/obj/item/storage/belt/utility",
  lHand: FIELD_SCANNER,
  rHand: SAMPLE_CASE,
  backpackContents: { [SURVEY_SLATE]: 1, "/obj/item/camera": 1, "/obj/item/camera_film": 1, "/obj/item/gps": 1, "/obj/item/storage/bag/plants": 1, "/obj/item/pickaxe/mini": 1, "/obj/item/plant_analyzer": 1 },
});

// ---- the landing party ----
crewOutfit("settlers", "marine", {
  suit: "/obj/item/clothing/suit/armor/vest",
  shoes: "/obj/item/clothing/shoes/jackboots",
  gloves: "/obj/item/clothing/gloves/fingerless",
  head: "/obj/item/clothing/head/beret/sec",
  belt: "/obj/item/storage/belt/security/full",
  lHand: "/obj/item/gun/ballistic/shotgun/doublebarrel",
  backpackContents: { "/obj/item/storage/box/lethalshot": 1, "/obj/item/gun/energy/disabler": 1, "/obj/item/reagent_containers/hypospray/medipen": 1, [FLAG]: 1 },
});

// ---- the hold ----
crewOutfit("settlers", "quartermaster", {
  uniform: STOREKEEPER,
  gloves: "/obj/item/clothing/gloves/fingerless",
  head: "/obj/item/clothing/head/flatcap",
  back: "/obj/item/storage/backpack/duffelbag",
  backpackContents: { "/obj/item/clipboard": 1, "/obj/item/hand_labeler": 1, "/obj/item/export_scanner": 1, "/obj/item/gps": 1, "/obj/item/stack/packageWrap": 1, "/obj/item/stack/spacecash/c1000": 1 },
});
crewOutfit("settlers", "hand", {
  gloves: "/obj/item/clothing/gloves/botanic_leather",
  head: "/obj/item/clothing/head/soft/green",
  belt: "/obj/item/storage/belt/utility",
  backpackContents: { [BILLY_CAN]: 1, "/obj/item/shovel/spade": 1, "/obj/item/hatchet": 1, "/obj/item/pickaxe/mini": 1, "/obj/item/seeds/potato": 1, "/obj/item/claim_flag/settlers": 1 },
});
