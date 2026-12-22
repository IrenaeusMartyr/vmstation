// Doors, hatches and panes of the Dandelion (a departure, docs/2026-12-21-frontier.md).
import { o, type Obj } from "../../overmap/drafting";
import { A } from "./parts";

export const PORTHOLE_PANE = "/obj/effect/spawner/structure/window/shuttle";
export const PANE = "/obj/effect/spawner/structure/window/reinforced";
export const FIRE = "/obj/machinery/door/firedoor";
export const airlock = (look: string, name: string, ...access: number[]): Obj[] => [o(`/obj/machinery/door/airlock/${look}`, access.length ? { name, reqAccess: access } : { name }), FIRE];
export const cottageDoor = (name: string, desc: string): Obj[] => [o("/obj/structure/mineral_door/wood", { name, desc })];
/** One of a pair: the other closes while it is open */
export const hatch = (name: string, inward: number): Obj[] => [o("/obj/machinery/door/airlock/external", { name, reqAccess: [A.crew] }), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: inward })];
