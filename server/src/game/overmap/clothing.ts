// What people wear out there (a departure, docs/2026-12-20-space.md row 20): the Free Colonies' uniforms and dress,
// the homespun of Verdance, the furs of Isenmark's Holdfast and the tabard of the Empire's scouts. Their sprites are
// in the space sheets (sprites.ts): cut to the shape of the original's jumpsuit and sundress, coloured and patterned
// by tools/scripts/art/make_space_icons.py
import { defineType } from "../../engine/typetree";
import { SPACE_BIG, SPACE_CLOTHES, SPACE_CLOTHES_WORN } from "./sprites";

/** A garment of the space sheets: its state there, and the original's inhand state nearest its colour */
function garment(path: string, parent: string, state: string, inhand: string, name: string, desc: string, more: Record<string, unknown> = {}) {
  defineType(path, parent, { name, desc, icon: SPACE_CLOTHES, alternateWornIcon: SPACE_CLOTHES_WORN, iconState: state, itemColor: state, itemState: inhand, canAdjust: false, ...more });
}

// ---- the Free Colonies (the seed ship) ----
garment("/obj/item/clothing/under/colony", "/obj/item/clothing/under", "colony", "b_suit", "Free Colonies jumpsuit", "Teal, with a white yoke and a dandelion sewn over the heart. Every colonist of the Dandelion was frozen in one, and it has kept its creases the whole voyage.");
garment("/obj/item/clothing/under/colony/command", "/obj/item/clothing/under/colony", "colony_command", "bl_suit", "Free Colonies command uniform", "Navy, piped in teal, with gold at the shoulders. The Colonies give it to those who answer for the others.");
garment("/obj/item/clothing/under/colony/medic", "/obj/item/clothing/under/colony", "colony_medic", "w_suit", "Free Colonies medical whites", "White, banded in teal, with the Colonies' cross on the breast. It shows every stain, which is the point.");
garment("/obj/item/clothing/under/dress/colony", "/obj/item/clothing/under/dress", "colony_dress", "sundress", "Free Colonies dress", "A teal bodice over a white skirt with a teal hem. Somebody packed it for the day there would be something to celebrate.");
// ---- Verdance ----
garment("/obj/item/clothing/under/homespun", "/obj/item/clothing/under", "homespun", "lb_suit", "homespun work clothes", "An undyed shirt with the sleeves rolled, brown trousers patched at the knee, and braces to hold them up. Woven and sewn in Tillerman's Rest.");
garment("/obj/item/clothing/under/dress/homespun", "/obj/item/clothing/under/dress", "homespun_dress", "sundress", "homespun dress", "Green, with an apron over it and small flowers stitched into the skirt by somebody with long winter evenings.");
// ---- Isenmark ----
// Warm enough for a still day in the Holdfast; the settlers put a coat over them when the wind gets up
garment("/obj/item/clothing/under/furs", "/obj/item/clothing/under", "furs", "lb_suit", "Holdfast furs", "A tunic of grey pelts trimmed in white, belted with a band woven in red and yellow, over leather leggings. It smells of smoke and fish.", { coldProtection: 390, minColdProtectionTemperature: 200 });
// ---- the Lizard Empire ----
garment("/obj/item/clothing/under/imperial_scout", "/obj/item/clothing/under", "scout", "g_suit", "imperial scout's tabard", "A green tabard edged in gold, the Empire's sun on the breast, over dark leather. No sleeves: a scout's arms are scaled, and need the sun.");

// ---- the Builders' pillars: one on each world, four circles cut round a fifth, and its own world's burning ----
const PILLAR = "/obj/structure/builders_pillar";
defineType(PILLAR, "/obj/structure", {
  name: "pillar",
  desc: "A pillar cut by nobody now living. Four circles are carved into it round a fifth.",
  icon: SPACE_BIG,
  iconState: "pillar_verdance",
  pixelX: -16,
  anchored: true,
  density: true,
  layer: 4.1,
  maxIntegrity: 2000,
  resistanceFlags: 64,
  lightRange: 2,
  lightPower: 0.5,
});
for (const [world, glow] of [["verdance", "#7dff7d"], ["isenmark", "#dff1ff"], ["vesper", "#c58bff"], ["saffra", "#ffa040"]]) defineType(`${PILLAR}/${world}`, PILLAR, { iconState: `pillar_${world}`, lightColor: glow });
