// /vm/station: the drone shell dispenser can be built. In the original it has no board and is only ever mapped
// or spawned. dm2types.py reads this folder after the original code, so these types land in server/data/types
// with the others, and the definitions below that name an original type add to it (the later definition wins).

/obj/item/circuitboard/machine/drone_dispenser
	name = "Drone Shell Dispenser (Machine Board)"
	icon_state = "science"
	build_path = /obj/machinery/droneDispenser
	req_components = list(
		/obj/item/stock_parts/matter_bin = 2,
		/obj/item/stock_parts/manipulator = 1,
		/obj/item/stack/sheet/glass = 1)

/datum/design/board/drone_dispenser
	name = "Machine Design (Drone Shell Dispenser Board)"
	desc = "The circuit board for a Drone Shell Dispenser."
	id = "drone_dispenser"
	build_path = /obj/item/circuitboard/machine/drone_dispenser
	category = list("Research Machinery")
	departmental_flags = DEPARTMENTAL_FLAG_SCIENCE

// Its own node, beside Artificial Intelligence: the same prerequisites and the same cost
/datum/techweb_node/drone_fabrication
	id = "drone_fabrication"
	display_name = "Drone Fabrication"
	description = "Maintenance drone research."
	prereq_ids = list("robotics", "posibrain")
	design_ids = list("drone_dispenser")
	research_costs = list(TECHWEB_POINT_TYPE_GENERIC = 2500)
	export_price = 5000

// A dispenser built from the board comes apart into it again
/obj/machinery/droneDispenser
	circuit = /obj/item/circuitboard/machine/drone_dispenser

// The other fabricators are the same machine, and stay as they were: no board, five sheets of metal when taken apart
/obj/machinery/droneDispenser/syndrone
	circuit = null

/obj/machinery/droneDispenser/snowflake
	circuit = null

/obj/machinery/droneDispenser/hivebot
	circuit = null

/obj/machinery/droneDispenser/swarmer
	circuit = null
