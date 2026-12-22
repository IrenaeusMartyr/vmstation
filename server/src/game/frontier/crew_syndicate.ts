// What the Syndicate's contractors wear and carry (a departure, docs/2026-12-21-frontier.md): an outfit for every post
// in factions.ts, /datum/outfit/crew/syndicate/<post>. They dress for a meeting and pack for a raid: a suit of the
// company's own cut for each post, and under the jacket, or in the satchel, what the meeting is really about. The
// clothes are drawn by tools/scripts/art/make_frontier_syndicate_icons.py.
import { defineType } from "../../engine/typetree";
import { crewOutfit } from "./outfits";
import { BILLY_CAN, FIELD_SCANNER, PHYSIC_CASE, SAMPLE_CASE, SURVEY_SLATE } from "./parts";

const SHEET = "icons/vm/space/fr_syndicate_clothes";
const SHEET_WORN = "icons/vm/space/fr_syndicate_clothes_worn";
const UNDER = "/obj/item/clothing/under/compound";
const garment = (path: string, parent: string, state: string, inhand: string, name: string, desc: string, more: Record<string, unknown> = {}) => {
  defineType(path, parent, { name, desc, icon: SHEET, alternateWornIcon: SHEET_WORN, iconState: state, itemColor: state, itemState: inhand, ...more });
  return path;
};
const suit = (id: string, inhand: string, name: string, desc: string, more: Record<string, unknown> = {}) => garment(`${UNDER}/${id}`, UNDER, id, inhand, name, desc, more);
garment(UNDER, "/obj/item/clothing/under", "contractor", "bl_suit", "contractor's suit", "Charcoal, off the peg, with a red tie sewn in so that it can't be used on anybody. The lining lists seventeen things the company isn't liable for.", { canAdjust: false });

const WORN = {
  director: suit("director", "bl_suit", "Managing Director's three-piece", "Black pinstripe, a red waistcoat and two brass buttons. The pockets are sewn shut: other people carry things."),
  deputy: suit("deputy", "r_suit", "Deputy Director's suit", "Oxblood jacket, brass cuff links, dark trousers. It has been let out a little at the shoulders, by somebody expecting to need the room."),
  route: suit("route", "bl_suit", "Route Manager's uniform", "A pilot's dark shirt with brass on the shoulders and a red line down the leg. The wings on the badge are folded."),
  technician: suit("technician", "bl_suit", "plant technician's overalls", "Grey, banded in amber hazard tape, zipped to the collar. Company property is stencilled on it twice, once facing the wearer."),
  physician: suit("physician", "w_suit", "company physician's tunic", "White, with red cuffs and a red cross. The cuffs were white when the company bought them."),
  analyst: suit("analyst", "w_suit", "analyst's shirtsleeves", "A pale shirt with the sleeves rolled, braces and a red tie. It says the figures are nearly ready."),
  agent: suit("agent", "bl_suit", "Repossession Agent's workwear", "A shirt and tie with webbing over them and pads at the knee. For meetings that may come to involve a door.", { armor: { melee: 10, bullet: 5, laser: 5, energy: 0, bomb: 0, bio: 0, rad: 0, fire: 30, acid: 20 } }),
  intern: suit("intern", "w_suit", "intern's business casual", "A shirt one size too large, tan trousers, and a lanyard with somebody else's photograph on it. Some of it is coffee."),
};
// Armour cut as jackets: the vest's own protection, in a shape that can sit down to a meeting
const AGENT_JACKET = garment("/obj/item/clothing/suit/armor/syndicate_agent", "/obj/item/clothing/suit/armor/vest", "jacket_agent", "suitjacket_black", "Repossession Agent's jacket", "A business jacket with plates let into it. REPOSSESSIONS is printed across the back in letters that can be read from a dropped rifle.");
const BOARD_JACKET = garment("/obj/item/clothing/suit/armor/syndicate_board", "/obj/item/clothing/suit/armor/vest/capcarapace/syndicate", "jacket_board", "suitjacket_black", "board member's jacket", "Black, with brass on the shoulders and a red seam where the plates meet. It hangs beautifully, for something that weighs nine kilos.");

const FLAG = "/obj/item/claim_flag/syndicate";
const PISTOL = "/obj/item/gun/ballistic/automatic/pistol";
const ROUNDS = "/obj/item/ammo_box/magazine/m10mm";
const pack = (...items: (string | [string, number])[]) => Object.fromEntries(items.map((i) => (typeof i === "string" ? [i, 1] : i)));

// What they all have
crewOutfit("syndicate", null, {
  uniform: UNDER,
  shoes: "/obj/item/clothing/shoes/laceup",
  back: "/obj/item/storage/backpack/satchel/leather",
});

crewOutfit("syndicate", "captain", {
  uniform: WORN.director,
  suit: BOARD_JACKET,
  head: "/obj/item/clothing/head/HoS/beret/syndicate",
  gloves: "/obj/item/clothing/gloves/combat",
  glasses: "/obj/item/clothing/glasses/sunglasses",
  mask: "/obj/item/clothing/mask/cigarette/cigar",
  lPocket: "/obj/item/lighter",
  rPocket: "/obj/item/melee/classic_baton/telescopic",
  backpackContents: pack(FLAG, PISTOL, [ROUNDS, 2], "/obj/item/megaphone", "/obj/item/stamp/denied"),
});
crewOutfit("syndicate", "mate", {
  uniform: WORN.deputy,
  suit: BOARD_JACKET,
  gloves: "/obj/item/clothing/gloves/color/black",
  glasses: "/obj/item/clothing/glasses/regular",
  lHand: "/obj/item/clipboard",
  rPocket: "/obj/item/pen",
  backpackContents: pack(FLAG, PISTOL, ROUNDS, "/obj/item/folder/syndicate/red", "/obj/item/taperecorder"),
});
crewOutfit("syndicate", "helm", {
  uniform: WORN.route,
  head: "/obj/item/clothing/head/soft/black",
  shoes: "/obj/item/clothing/shoes/jackboots",
  gloves: "/obj/item/clothing/gloves/fingerless",
  glasses: "/obj/item/clothing/glasses/sunglasses/big",
  lPocket: "/obj/item/gps/mining",
  rPocket: "/obj/item/flashlight/seclite",
  backpackContents: pack("/obj/item/twohanded/binoculars", "/obj/item/crowbar/red", "/obj/item/reagent_containers/food/drinks/coffee"),
});
crewOutfit("syndicate", "gunner", {
  uniform: UNDER,
  head: "/obj/item/clothing/head/beret/black",
  shoes: "/obj/item/clothing/shoes/combat",
  gloves: "/obj/item/clothing/gloves/combat",
  glasses: "/obj/item/clothing/glasses/hud/security/sunglasses",
  belt: "/obj/item/storage/belt/holster/full",
  backpackContents: pack(FLAG, "/obj/item/twohanded/binoculars", "/obj/item/crowbar/red", "/obj/item/clothing/ears/earmuffs"),
});
crewOutfit("syndicate", "chief", {
  uniform: WORN.technician,
  suit: "/obj/item/clothing/suit/hazardvest",
  head: "/obj/item/clothing/head/hardhat/white",
  shoes: "/obj/item/clothing/shoes/workboots",
  gloves: "/obj/item/clothing/gloves/color/yellow",
  glasses: "/obj/item/clothing/glasses/meson/engine",
  belt: "/obj/item/storage/belt/utility/chief/full",
  backpackContents: pack(FLAG, "/obj/item/construction/rcd", ["/obj/item/rcd_ammo", 2], "/obj/item/stack/sheet/metal/twenty"),
});
crewOutfit("syndicate", "engineer", {
  uniform: WORN.technician,
  head: "/obj/item/clothing/head/hardhat",
  shoes: "/obj/item/clothing/shoes/workboots",
  gloves: "/obj/item/clothing/gloves/color/yellow",
  glasses: "/obj/item/clothing/glasses/meson/engine",
  belt: "/obj/item/storage/belt/utility/full/engi",
  rPocket: "/obj/item/t_scanner",
  backpackContents: pack("/obj/item/stack/sheet/metal/twenty", "/obj/item/stack/cable_coil", "/obj/item/clothing/mask/gas/syndicate"),
});
crewOutfit("syndicate", "surgeon", {
  uniform: WORN.physician,
  suit: "/obj/item/clothing/suit/toggle/labcoat",
  neck: "/obj/item/clothing/neck/stethoscope",
  mask: "/obj/item/clothing/mask/surgical",
  gloves: "/obj/item/clothing/gloves/color/latex/nitrile",
  glasses: "/obj/item/clothing/glasses/hud/health",
  belt: "/obj/item/storage/belt/medical",
  lHand: "/obj/item/storage/firstaid/regular",
  lPocket: "/obj/item/healthanalyzer",
  backpackContents: pack(PHYSIC_CASE, "/obj/item/reagent_containers/hypospray/medipen", ["/obj/item/stack/medical/gauze", 2]),
});
crewOutfit("syndicate", "surveyor", {
  uniform: WORN.analyst,
  glasses: "/obj/item/clothing/glasses/regular/circle",
  shoes: "/obj/item/clothing/shoes/jackboots",
  lHand: FIELD_SCANNER,
  rHand: SAMPLE_CASE,
  lPocket: "/obj/item/pen",
  rPocket: "/obj/item/gps/mining",
  backpackContents: pack(SURVEY_SLATE, "/obj/item/analyzer", "/obj/item/camera", "/obj/item/folder/syndicate/mining", "/obj/item/flashlight/seclite", "/obj/item/clothing/mask/gas/syndicate"),
});
crewOutfit("syndicate", "marine", {
  uniform: WORN.agent,
  suit: AGENT_JACKET,
  suitStore: PISTOL,
  shoes: "/obj/item/clothing/shoes/combat",
  gloves: "/obj/item/clothing/gloves/combat",
  glasses: "/obj/item/clothing/glasses/sunglasses",
  belt: "/obj/item/storage/belt/military/assault",
  lPocket: "/obj/item/restraints/handcuffs/cable/zipties",
  rPocket: "/obj/item/flashlight/seclite",
  backpackContents: pack(FLAG, [ROUNDS, 2], "/obj/item/kitchen/knife/combat/survival", "/obj/item/crowbar/red", "/obj/item/clothing/mask/gas/syndicate"),
});
crewOutfit("syndicate", "quartermaster", {
  uniform: UNDER,
  glasses: "/obj/item/clothing/glasses/monocle",
  gloves: "/obj/item/clothing/gloves/color/black",
  lHand: "/obj/item/clipboard",
  rHand: "/obj/item/storage/briefcase",
  rPocket: "/obj/item/pen",
  backpackContents: pack("/obj/item/stamp/denied", "/obj/item/hand_labeler", "/obj/item/stack/spacecash/c200"),
});
crewOutfit("syndicate", "hand", {
  uniform: WORN.intern,
  shoes: "/obj/item/clothing/shoes/sneakers/black",
  rHand: "/obj/item/reagent_containers/food/drinks/coffee",
  lPocket: "/obj/item/pen",
  backpackContents: pack(BILLY_CAN, "/obj/item/crowbar/red", "/obj/item/flashlight/seclite", "/obj/item/folder/syndicate", "/obj/item/shovel/spade"),
});
