// What Nanotrasen's survey crew wear and carry (a departure, docs/2026-12-21-frontier.md): an outfit for every post
// in factions.ts, /datum/outfit/crew/nanotrasen/<post>. The uniforms are the Survey Division's own: white and company
// blue, with the post's colour at the shoulder. Sprites: tools/scripts/art/make_frontier_nanotrasen_icons.py.
import { defineType } from "../../engine/typetree";
import { crewOutfit } from "./outfits";
import { BILLY_CAN, FIELD_SCANNER, PHYSIC_CASE, SAMPLE_CASE, SURVEY_SLATE } from "./parts";

const FOLDED = "icons/vm/space/fr_nanotrasen_clothes";
const WORN = "icons/vm/space/fr_nanotrasen_worn";
export const NT_UNIFORM = "/obj/item/clothing/under/survey";

function uniform(id: string, state: string, inhand: string, name: string, desc: string) {
  defineType(id ? `${NT_UNIFORM}/${id}` : NT_UNIFORM, id ? NT_UNIFORM : "/obj/item/clothing/under", {
    name, desc, icon: FOLDED, alternateWornIcon: WORN, iconState: state, itemColor: state, itemState: inhand, canAdjust: false,
  });
}
uniform("", "nt_survey", "b_suit", "survey crew jumpsuit", "White over company blue. The label inside gives a part number, a washing temperature and the number to ring if you find somebody else in it.");
uniform("command", "nt_command", "bl_suit", "survey command uniform", "Navy, with white at the collar and gold at the cuffs. The gold is a loan and is itemised.");
uniform("flight", "nt_flight", "b_suit", "survey flight suit", "Blue, with a pocket on the thigh for a chart nobody has printed in eighty years.");
uniform("systems", "nt_systems", "engi_suit", "survey systems overalls", "White, for the look of it, and orange everywhere that touches a machine.");
uniform("medical", "nt_medical", "w_suit", "survey medical scrubs", "White and pale blue. It buttons at the back, so that somebody has to help.");
uniform("science", "nt_science", "w_suit", "survey field whites", "White, striped in violet, with eleven pockets. Field scientists have opinions about the pockets.");
uniform("protection", "nt_protection", "r_suit", "asset protection fatigues", "Dark blue and red, padded at the elbow and knee. The assets are listed on a card in the breast pocket. The wearer is number fourteen.");
uniform("logistics", "nt_logistics", "lb_suit", "survey logistics uniform", "White shirt, brown trousers, and a loop for a clipboard.");

const FLAG = "/obj/item/claim_flag/nanotrasen";
const CROWBAR = "/obj/item/crowbar";
const TORCH = "/obj/item/flashlight";

crewOutfit("nanotrasen", null, {
  uniform: NT_UNIFORM,
  shoes: "/obj/item/clothing/shoes/workboots",
  back: "/obj/item/storage/backpack/satchel",
  backpackContents: { [CROWBAR]: 1, [TORCH]: 1 },
});
crewOutfit("nanotrasen", "captain", {
  uniform: `${NT_UNIFORM}/command`,
  suit: "/obj/item/clothing/suit/armor/vest/capcarapace",
  head: "/obj/item/clothing/head/caphat",
  gloves: "/obj/item/clothing/gloves/color/captain",
  shoes: "/obj/item/clothing/shoes/laceup",
  glasses: "/obj/item/clothing/glasses/sunglasses",
  back: "/obj/item/storage/backpack/satchel/cap",
  suitStore: "/obj/item/gun/energy/e_gun",
  backpackContents: { [FLAG]: 2, "/obj/item/melee/classic_baton/telescopic": 1, "/obj/item/stamp": 1, [TORCH]: 1, [CROWBAR]: 1 },
});
crewOutfit("nanotrasen", "mate", {
  uniform: `${NT_UNIFORM}/command`,
  suit: "/obj/item/clothing/suit/armor/vest",
  head: "/obj/item/clothing/head/hopcap",
  shoes: "/obj/item/clothing/shoes/laceup",
  neck: "/obj/item/clothing/neck/tie/blue",
  back: "/obj/item/storage/backpack/satchel/leather",
  suitStore: "/obj/item/gun/energy/e_gun/mini",
  backpackContents: { [FLAG]: 1, "/obj/item/clipboard": 1, "/obj/item/hand_labeler": 1, [TORCH]: 1, [CROWBAR]: 1 },
});
crewOutfit("nanotrasen", "helm", {
  uniform: `${NT_UNIFORM}/flight`,
  head: "/obj/item/clothing/head/soft/blue",
  glasses: "/obj/item/clothing/glasses/sunglasses",
  gloves: "/obj/item/clothing/gloves/fingerless",
  lPocket: "/obj/item/gps",
  backpackContents: { "/obj/item/twohanded/binoculars": 1, [TORCH]: 1, [CROWBAR]: 1 },
});
crewOutfit("nanotrasen", "gunner", {
  uniform: `${NT_UNIFORM}/protection`,
  head: "/obj/item/clothing/head/beret/black",
  gloves: "/obj/item/clothing/gloves/color/black",
  shoes: "/obj/item/clothing/shoes/jackboots",
  suit: "/obj/item/clothing/suit/hazardvest",
  belt: "/obj/item/storage/belt/utility/full",
  backpackContents: { "/obj/item/gun/energy/e_gun/mini": 1, "/obj/item/clothing/ears/earmuffs": 1, [TORCH]: 1 },
});
crewOutfit("nanotrasen", "chief", {
  uniform: `${NT_UNIFORM}/systems`,
  head: "/obj/item/clothing/head/hardhat/white",
  glasses: "/obj/item/clothing/glasses/meson/engine",
  gloves: "/obj/item/clothing/gloves/color/yellow",
  belt: "/obj/item/storage/belt/utility/chief/full",
  back: "/obj/item/storage/backpack/satchel/eng",
  lPocket: "/obj/item/analyzer",
  backpackContents: { "/obj/item/areaeditor/blueprints": 1, "/obj/item/construction/rcd/loaded": 1, [TORCH]: 1 },
});
crewOutfit("nanotrasen", "engineer", {
  uniform: `${NT_UNIFORM}/systems`,
  head: "/obj/item/clothing/head/hardhat",
  glasses: "/obj/item/clothing/glasses/meson/engine",
  gloves: "/obj/item/clothing/gloves/color/yellow",
  belt: "/obj/item/storage/belt/utility/full",
  back: "/obj/item/storage/backpack/satchel/eng",
  lPocket: "/obj/item/analyzer",
  backpackContents: { [CROWBAR]: 1, [TORCH]: 1 },
});
crewOutfit("nanotrasen", "surgeon", {
  uniform: `${NT_UNIFORM}/medical`,
  suit: "/obj/item/clothing/suit/toggle/labcoat",
  glasses: "/obj/item/clothing/glasses/hud/health",
  gloves: "/obj/item/clothing/gloves/color/latex/nitrile",
  shoes: "/obj/item/clothing/shoes/sneakers/white",
  neck: "/obj/item/clothing/neck/stethoscope",
  belt: "/obj/item/storage/belt/medical",
  back: "/obj/item/storage/backpack/satchel/med",
  lHand: "/obj/item/storage/firstaid/regular",
  backpackContents: { [PHYSIC_CASE]: 1, "/obj/item/healthanalyzer": 1, [TORCH]: 1, [CROWBAR]: 1 },
});
crewOutfit("nanotrasen", "surveyor", {
  uniform: `${NT_UNIFORM}/science`,
  suit: "/obj/item/clothing/suit/toggle/labcoat/science",
  glasses: "/obj/item/clothing/glasses/science",
  belt: "/obj/item/storage/belt/mining",
  back: "/obj/item/storage/backpack/satchel/tox",
  rHand: FIELD_SCANNER,
  lHand: SAMPLE_CASE,
  lPocket: "/obj/item/gps",
  backpackContents: { [SURVEY_SLATE]: 1, [FLAG]: 1, "/obj/item/pickaxe/mini": 1, "/obj/item/camera": 1, [TORCH]: 1, [CROWBAR]: 1 },
});
crewOutfit("nanotrasen", "marine", {
  uniform: `${NT_UNIFORM}/protection`,
  suit: "/obj/item/clothing/suit/armor/vest/alt",
  head: "/obj/item/clothing/head/helmet/sec",
  glasses: "/obj/item/clothing/glasses/hud/security/sunglasses",
  gloves: "/obj/item/clothing/gloves/color/black",
  shoes: "/obj/item/clothing/shoes/jackboots",
  belt: "/obj/item/storage/belt/security/full",
  back: "/obj/item/storage/backpack/satchel/sec",
  suitStore: "/obj/item/gun/energy/e_gun",
  backpackContents: { [FLAG]: 1, [CROWBAR]: 1, [TORCH]: 1 },
});
crewOutfit("nanotrasen", "quartermaster", {
  uniform: `${NT_UNIFORM}/logistics`,
  head: "/obj/item/clothing/head/soft/blue",
  shoes: "/obj/item/clothing/shoes/sneakers/brown",
  glasses: "/obj/item/clothing/glasses/sunglasses",
  lHand: "/obj/item/clipboard",
  backpackContents: { "/obj/item/hand_labeler": 1, "/obj/item/stamp": 1, "/obj/item/pickaxe/mini": 1, "/obj/item/mining_scanner": 1, [TORCH]: 1, [CROWBAR]: 1 },
});
crewOutfit("nanotrasen", "hand", {
  belt: "/obj/item/storage/belt/mining",
  gloves: "/obj/item/clothing/gloves/fingerless",
  backpackContents: { [BILLY_CAN]: 1, "/obj/item/pickaxe/mini": 1, "/obj/item/extinguisher/mini": 1, [CROWBAR]: 1, [TORCH]: 1 },
});
