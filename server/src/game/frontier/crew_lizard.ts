// What the Lizard Empire's crew wear and carry (a departure, docs/2026-12-21-frontier.md): an outfit for every post
// in factions.ts, /datum/outfit/crew/lizard/<post>. The Empire dresses its crews for warmth and for being looked at:
// cloth in one strong colour to a post, gold at the hem, arms bare to the lamps, sandals that go round a claw. The
// clothes are ours (tools/scripts/art/make_frontier_lizard_icons.py): each is cut from a garment of the original's.
import { defineType } from "../../engine/typetree";
import { BILLY_CAN, FIELD_SCANNER, PHYSIC_CASE, SAMPLE_CASE, SURVEY_SLATE } from "./parts";
import { crewOutfit } from "./outfits";

const FOLDED = "icons/vm/space/fr_lizard_wear";
const WORN = "icons/vm/space/fr_lizard_worn";

/** A garment of the imperial sheets: its state there, and the original's inhand state nearest its colour */
function garment(path: string, parent: string, state: string, inhand: string, name: string, desc: string, more: Record<string, unknown> = {}) {
  defineType(path, parent, { name, desc, icon: FOLDED, alternateWornIcon: WORN, iconState: state, itemColor: state, itemState: inhand, canAdjust: false, ...more });
  return path;
}

// ---- under ----
const UNDER = "/obj/item/clothing/under";
const CREW = garment(`${UNDER}/lizard_crew`, UNDER, "crew", "g_suit", "imperial deck tunic", "Green over leather, gold at the collar, no sleeves: scaled arms want the lamps. Every hatchling of the fleet is issued two and grows out of both.");
const CAPTAIN = garment(`${CREW}/captain`, CREW, "captain", "r_suit", "Noon-Captain's robe of state", "Wine red, with the sun over the heart in real gold thread. It is cut so that whoever wears it has to stand up straight.");
const CLAW = garment(`${CREW}/claw`, CREW, "claw", "p_suit", "First Claw's sash and leathers", "Deep plum, and a gold sash from shoulder to hip. The sash is what the crew look for when it gets loud.");
const WIND = garment(`${CREW}/wind`, CREW, "wind", "b_suit", "wind-reader's silks", "Blue silk with pale lines blown across it. It moves a little when the ship turns, before anything else does.");
const THUNDER = garment(`${CREW}/thunder`, CREW, "thunder", "bl_suit", "thunder-keeper's blacks", "Black, so that the powder doesn't show, with a bolt of lightning on the breast, so that the powder is understood.");
const FORGE = garment(`${CREW}/forge`, CREW, "forge", "lb_suit", "forge leathers", "Thick brown hide, scorched in the places it is meant to be scorched.");
const MENDER = garment(`${CREW}/mender`, CREW, "mender", "w_suit", "bone-mender's wrap", "Undyed cloth with the menders' red cross and a red cord. The cord is for tying things off with.");
const STAR = garment(`${CREW}/star`, CREW, "star", "b_suit", "star-reader's robe", "Night blue, sewn with the sky as it looked on the evening the wearer hatched.");
const TALON = garment(`${CREW}/talon`, CREW, "talon", "r_suit", "Talon's harness", "A hide jerkin over a kilt of red leather straps. Nothing on it can be grabbed.");
const HOARD = garment(`${CREW}/hoard`, CREW, "hoard", "lb_suit", "hoard-keeper's coat", "Ochre, with two rows of gold buttons. There is a pocket for the tally, and a pocket for the other tally.");

// ---- over ----
const CUIRASS = garment("/obj/item/clothing/suit/armor/vest/talon", "/obj/item/clothing/suit/armor/vest", "cuirass", "armor", "Talon's cuirass", "Bronze scales over plate, each beaten by hand in the ship's own forge. The sun on the breast is where they are supposed to aim: it is the thickest part.");
const APRON = garment("/obj/item/clothing/suit/apron/forge", "/obj/item/clothing/suit/apron", "apron", "apron", "forge apron", "Goliath hide, two fingers thick. Tools go in the front.");
const STARCLOAK = garment("/obj/item/clothing/suit/toggle/labcoat/star", "/obj/item/clothing/suit/toggle/labcoat", "starcloak", "labcoat", "star-reader's cloak", "A long blue cloak pricked with silver. It keeps off spills, and keeps out the cold of an observatory with its lamps out.");
const MANTLE = garment("/obj/item/clothing/neck/cloak/noon", "/obj/item/clothing/neck/cloak", "mantle", "capcloak", "mantle of the ninth noon", "Red, edged in gold, with a collar of fur and the sun across the back. It has been on every ship of the name. This is the first.");
const HELM = garment("/obj/item/clothing/head/helmet/talon", "/obj/item/clothing/head/helmet", "talon_helm", "helmet", "Talon's helm", "Bronze, open at the snout, with a stiff red crest. The crest comes off, and nobody has ever taken it off.");
const CREST = garment("/obj/item/clothing/head/sun_crest", "/obj/item/clothing/head", "sun_crest", "that", "sun crest", "A gold circlet with a sun rising out of it. It is worn on the bridge, at the hearth, and under fire.");

// ---- what each of them is issued ----
// Shoes that go round a claw; anything closed would not go on at all
crewOutfit("lizard", null, {
  uniform: CREW,
  shoes: "/obj/item/clothing/shoes/sandal",
  back: "/obj/item/storage/backpack/satchel/leather",
  backpackContents: { "/obj/item/kitchen/knife/combat/bone": 1, "/obj/item/flashlight/flare/torch": 1 },
});
crewOutfit("lizard", "captain", {
  uniform: CAPTAIN,
  neck: MANTLE,
  head: CREST,
  gloves: "/obj/item/clothing/gloves/bracer",
  belt: "/obj/item/storage/belt/sabre",
  lPocket: "/obj/item/gps",
  backpackContents: { "/obj/item/claim_flag/lizard": 2, "/obj/item/twohanded/binoculars": 1, "/obj/item/megaphone/command": 1, "/obj/item/kitchen/knife/combat/bone": 1 },
});
crewOutfit("lizard", "mate", {
  uniform: CLAW,
  head: CREST,
  gloves: "/obj/item/clothing/gloves/bracer",
  belt: "/obj/item/gun/energy/laser",
  lPocket: "/obj/item/gps",
  backpackContents: { "/obj/item/claim_flag/lizard": 2, "/obj/item/restraints/handcuffs": 1, "/obj/item/crowbar": 1, "/obj/item/kitchen/knife/combat/bone": 1 },
});
crewOutfit("lizard", "helm", {
  uniform: WIND,
  neck: "/obj/item/clothing/neck/scarf/cyan",
  belt: "/obj/item/twohanded/binoculars",
  lPocket: "/obj/item/gps",
  backpackContents: { "/obj/item/multitool": 1, "/obj/item/camera": 1, "/obj/item/kitchen/knife/combat/bone": 1 },
});
crewOutfit("lizard", "gunner", {
  uniform: THUNDER,
  gloves: "/obj/item/clothing/gloves/color/black",
  belt: "/obj/item/storage/belt/utility/full",
  backpackContents: { "/obj/item/clothing/ears/earmuffs": 1, "/obj/item/stack/sheet/metal/ten": 1, "/obj/item/kitchen/knife/combat/bone": 1 },
});
crewOutfit("lizard", "chief", {
  uniform: FORGE,
  suit: APRON,
  head: "/obj/item/clothing/head/hardhat/white",
  gloves: "/obj/item/clothing/gloves/color/black/ce",
  belt: "/obj/item/storage/belt/utility/chief/full",
  backpackContents: { "/obj/item/analyzer": 1, "/obj/item/stack/cable_coil": 1, "/obj/item/clothing/head/welding": 1, "/obj/item/claim_flag/lizard": 1 },
});
crewOutfit("lizard", "engineer", {
  uniform: FORGE,
  suit: APRON,
  head: "/obj/item/clothing/head/hardhat/orange",
  gloves: "/obj/item/clothing/gloves/color/yellow",
  belt: "/obj/item/storage/belt/utility/full",
  backpackContents: { "/obj/item/analyzer": 1, "/obj/item/stack/cable_coil": 1, "/obj/item/clothing/head/welding": 1 },
});
crewOutfit("lizard", "surgeon", {
  uniform: MENDER,
  gloves: "/obj/item/clothing/gloves/color/latex/nitrile",
  neck: "/obj/item/clothing/neck/stethoscope",
  belt: "/obj/item/storage/belt/medical",
  lHand: "/obj/item/storage/firstaid/regular",
  backpackContents: { [PHYSIC_CASE]: 1, "/obj/item/healthanalyzer": 1, "/obj/item/stack/medical/gauze": 1, "/obj/item/stack/sheet/bone": 1, "/obj/item/reagent_containers/hypospray/medipen": 2 },
});
crewOutfit("lizard", "surveyor", {
  uniform: STAR,
  suit: STARCLOAK,
  glasses: "/obj/item/clothing/glasses/science",
  belt: FIELD_SCANNER,
  lHand: SAMPLE_CASE,
  lPocket: "/obj/item/gps/science",
  backpackContents: { [SURVEY_SLATE]: 1, "/obj/item/camera": 1, "/obj/item/pickaxe/mini": 1, "/obj/item/storage/bag/ore": 1, "/obj/item/claim_flag/lizard": 1, "/obj/item/flashlight/lantern": 1 },
});
crewOutfit("lizard", "marine", {
  uniform: TALON,
  suit: CUIRASS,
  head: HELM,
  gloves: "/obj/item/clothing/gloves/bracer",
  belt: "/obj/item/gun/energy/laser",
  lPocket: "/obj/item/flashlight/seclite",
  backpackContents: { "/obj/item/claim_flag/lizard": 1, "/obj/item/kitchen/knife/combat/bone": 1, "/obj/item/restraints/legcuffs/bola": 1, "/obj/item/restraints/handcuffs": 1, "/obj/item/crowbar": 1, "/obj/item/reagent_containers/hypospray/medipen": 1 },
});
crewOutfit("lizard", "quartermaster", {
  uniform: HOARD,
  neck: "/obj/item/clothing/neck/scarf/yellow",
  gloves: "/obj/item/clothing/gloves/color/brown/cargo",
  belt: "/obj/item/gps/mining",
  lHand: "/obj/item/clipboard",
  backpackContents: { "/obj/item/pen": 1, "/obj/item/crowbar": 1, "/obj/item/claim_flag/lizard": 1 },
});
crewOutfit("lizard", "hand", {
  gloves: "/obj/item/clothing/gloves/fingerless",
  belt: "/obj/item/pickaxe/mini",
  lPocket: "/obj/item/flashlight/lantern",
  backpackContents: { [BILLY_CAN]: 1, "/obj/item/crowbar": 1, "/obj/item/kitchen/knife/combat/bone": 1, "/obj/item/storage/bag/ore": 1, "/obj/item/reagent_containers/food/snacks/kebab/monkey": 1 },
});
