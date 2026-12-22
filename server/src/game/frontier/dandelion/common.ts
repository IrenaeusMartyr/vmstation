// What turns up in every room of the Dandelion (a departure, docs/2026-12-21-frontier.md): chairs, plants, shelves and
// lockers, and short ways of writing them.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { at, many, mount, named, o, paper, type Mount, type Obj } from "../../overmap/drafting";
import { PORTHOLE_PANE } from "./doors";
import { door as doorOf, F, HEATER, PLASMA, comp, crate, big, glass, locker, plant, rack, seat, sheets, start, stool, table, wood } from "../ships/perihelion";
import * as FR from "../parts";
import type { Mark } from "./kit";
import { A } from "./parts";

export { NORTH, SOUTH, EAST, WEST, at, many, mount, named, o, paper, doorOf, F, HEATER, PLASMA, comp, crate, big, glass, locker, plant, rack, seat, sheets, start, stool, table, wood, FR, PORTHOLE_PANE };
export type { Mark, Mount, Obj };
export const FLAG = "/obj/item/claim_flag/settlers";
export const suit = "/obj/machinery/suit_storage_unit";
export const mug = "/obj/item/reagent_containers/food/drinks/mug";
export const tea = "/obj/item/reagent_containers/food/drinks/mug/tea";
export const lampOn = (x = -6, y = 8) => at("/obj/item/flashlight/lamp", x, y);
export const greenLamp = (x = -6, y = 8) => at("/obj/item/flashlight/lamp/green", x, y);
export const chair = "/obj/structure/chair/wood/normal";
export const armchair = (dir: number, colour = "brown") => o(`/obj/structure/chair/comfy/${colour}`, { dir });
export const bed = (sheet: string, name?: string, desc?: string): Obj[] => [name ? named("/obj/structure/bed", name, desc) : "/obj/structure/bed", `/obj/item/bedsheet/${sheet}`];
export const books = (name: string, desc: string, ...titles: string[]): Obj[] => [named("/obj/structure/bookcase", name, desc), ...titles.map((t) => `/obj/item/book/manual/wiki/${t}`)];
export const cupboard = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/cabinet", { name }), ...objs];
export const closet = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet", { name }), ...objs];
export const box = (name: string, ...objs: Obj[]): Obj[] => [o("/obj/structure/closet/crate/wooden", { name }), ...objs];
export const seedsOf = (...s: string[]) => s.map((n) => `/obj/item/seeds/${n}`);
export const snack = (s: string, x = 0, y = 6) => at(`/obj/item/reagent_containers/food/snacks/${s}`, x, y);
export const wallmed = mount("/obj/machinery/vending/wallmed", "mirror");
export const mirror = mount("/obj/structure/mirror", "mirror");
export const sink = mount("/obj/structure/sink", "sink");
export const kitchenSink = mount("/obj/structure/sink/kitchen", "sink", { pixelY: 28 });
export const NOTE = (name: string, ...lines: string[]) => paper(name, lines.join("<br>"));

/** Whatever a room's own legend doesn't say otherwise */
export const COMMON: Record<string, Mark> = {
  h: chair, s: "/obj/structure/chair/stool", p: plant,
  "^": seat(NORTH), v: seat(SOUTH), ">": seat(EAST), "<": seat(WEST),
  E: "/obj/structure/closet/emcloset", X: "/obj/structure/closet/firecloset",
  w: "/obj/structure/reagent_dispensers/water_cooler",
};
export const with_ = (own: Record<string, Mark>): Record<string, Mark> => ({ ...COMMON, ...own });
export const crewLocker = (name: string, access: number, look: string, ...objs: Obj[]) => locker(name, access, look, "/obj/item/clothing/under/colony", ...objs);
export { A };
