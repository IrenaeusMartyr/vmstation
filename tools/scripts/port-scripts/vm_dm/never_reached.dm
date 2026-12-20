// /vm/station: types the original defines twice under one path, where the later definition replaces the first
// and the first can never appear. Here each lost definition gets a path of its own. dm2types.py reads this folder
// after the original code, so the definitions below that name an original type replace it.

// The original has three /datum/bounty/item/botany/chili, and only the ghost chili one survives
/datum/bounty/item/botany/chili
	name = "Chili Peppers"
	wanted_types = list(/obj/item/reagent_containers/food/snacks/grown/chili)
	multiplier = 0

/datum/bounty/item/botany/chili_ice
	name = "Ice Chili Peppers"
	wanted_types = list(/obj/item/reagent_containers/food/snacks/grown/icepepper)
	multiplier = 2

/datum/bounty/item/botany/chili_ghost
	name = "Ghost Chili Peppers"
	wanted_types = list(/obj/item/reagent_containers/food/snacks/grown/ghost_chili)
	multiplier = 2

// The original has two /obj/item/clothing/head/collectable/slime: the cap, then the hat that replaces it. The cap's
// own icon state ("slime") is in none of the original's icon files, so it wears the hat's
/obj/item/clothing/head/collectable/slime_cap
	name = "collectable slime cap!"
	desc = "It just latches right in place!"
	clothing_flags = SNUG_FIT
	icon_state = "headslime"
	item_state = "headslime"
	dynamic_hair_suffix = ""

// The crate lists the slime hat twice, once for each of the two
/datum/supply_pack/costumes_toys/randomised
	contains = list(/obj/item/clothing/head/collectable/chef,
					/obj/item/clothing/head/collectable/paper,
					/obj/item/clothing/head/collectable/tophat,
					/obj/item/clothing/head/collectable/captain,
					/obj/item/clothing/head/collectable/beret,
					/obj/item/clothing/head/collectable/welding,
					/obj/item/clothing/head/collectable/flatcap,
					/obj/item/clothing/head/collectable/pirate,
					/obj/item/clothing/head/collectable/kitty,
					/obj/item/clothing/head/collectable/rabbitears,
					/obj/item/clothing/head/collectable/wizard,
					/obj/item/clothing/head/collectable/hardhat,
					/obj/item/clothing/head/collectable/HoS,
					/obj/item/clothing/head/collectable/HoP,
					/obj/item/clothing/head/collectable/thunderdome,
					/obj/item/clothing/head/collectable/swat,
					/obj/item/clothing/head/collectable/slime_cap,
					/obj/item/clothing/head/collectable/police,
					/obj/item/clothing/head/collectable/slime,
					/obj/item/clothing/head/collectable/xenom,
					/obj/item/clothing/head/collectable/petehat)
