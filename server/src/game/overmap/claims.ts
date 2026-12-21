// Claiming a world (a departure, docs/2026-12-20-space.md): what the scouts, the surveyors and the station's own
// explorers are out there to do. A claim flag is planted in open ground on a planet and flies for its side; the side
// with the most flags on a world holds it, and the exploration console's survey says who that is. A flag can be
// pulled up by anyone who gets to it, which is where the trouble starts.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { SPACE_OBJECTS } from "./sprites";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { sectorOfLevel, type Sector } from "./overmap";

export interface Side {
  id: string;
  /** As in "claimed by ..." */
  name: string;
  /** The banner.dmi state it has in the hand: the flag itself is drawn in the space sheet (sprites.ts) */
  state: string;
  flagName: string;
  desc: string;
}
export const SIDES: Side[] = [
  { id: "nanotrasen", name: "Nanotrasen", state: "banner", flagName: "Nanotrasen survey flag", desc: "Nanotrasen's logo on a telescoping pole. Planted on a world, it says the company got here first." },
  { id: "lizard", name: "the Lizard Empire", state: "banner_engineering", flagName: "imperial standard", desc: "The sun-and-talon of the Lizard Empire. Where it stands, the Empire's law stands." },
  { id: "syndicate", name: "the Syndicate", state: "banner-red", flagName: "Syndicate claim marker", desc: "A blood-red marker with a transponder in its base. It tells Nanotrasen's surveyors they are late." },
  { id: "settlers", name: "the free settlers", state: "banner-blue", flagName: "settlers' flag", desc: "A hand-sewn flag in the blue of old Sol. Whoever planted it owes nothing to anyone." },
];
const sideOf = (id: string) => SIDES.find((s) => s.id === id) ?? SIDES[0];

/** What a frontier round does with a flag instead (frontier/markers.ts): true when it has dealt with it */
export const claimHooks = { plant: null as null | ((flag: ClaimFlagItem, user: Mob) => boolean) };

export const FLAG_ITEM = "/obj/item/claim_flag";
const FLAG = "/obj/structure/claim_flag";
defineType(FLAG_ITEM, "/obj/item", {
  name: "claim flag",
  desc: "A flag on a telescoping pole, to be planted on a world. Collapsed, it fits in a pack.",
  icon: SPACE_OBJECTS,
  iconState: "flagitem_nanotrasen",
  itemState: "banner",
  lefthandFile: "icons/mob/inhands/equipment/banners_lefthand.dmi",
  righthandFile: "icons/mob/inhands/equipment/banners_righthand.dmi",
  // Normal sized: the roles that carry one have it in their pack
  wClass: 3,
  force: 8,
  side: "nanotrasen",
});
defineType(FLAG, "/obj/structure", {
  name: "claim flag",
  desc: "A flag planted in the ground.",
  icon: SPACE_OBJECTS,
  iconState: "flag_nanotrasen",
  anchored: true,
  density: false,
  layer: 4.1,
  maxIntegrity: 60,
  side: "nanotrasen",
});
for (const S of SIDES) {
  defineType(`${FLAG_ITEM}/${S.id}`, FLAG_ITEM, { name: S.flagName, desc: `${S.desc} Use it in your hand, standing on open ground, to plant it.`, iconState: `flagitem_${S.id}`, itemState: S.state, side: S.id });
  defineType(`${FLAG}/${S.id}`, FLAG, { name: S.flagName, desc: S.desc, iconState: `flag_${S.id}`, side: S.id });
}

/** The flags flying on a sector's levels, by side */
export function claims(sector: Sector): Map<string, number> {
  const out = new Map<string, number>();
  for (const F of world.instancesOf(ClaimFlag)) {
    if (F.destroyed || !sector.levels.includes(F.z)) continue;
    out.set(F.side, (out.get(F.side) ?? 0) + 1);
  }
  return out;
}
/** Who holds a sector, as the survey says it */
export function claimLine(sector: Sector): string {
  const all = [...claims(sector)].sort((a, b) => b[1] - a[1]);
  if (!all.length) return "Claims: none. No flag flies here.";
  const count = (n: number) => `${n} flag${n === 1 ? "" : "s"}`;
  const list = all.map(([id, n]) => `${sideOf(id).name} (${count(n)})`).join(", ");
  if (all.length > 1 && all[0][1] === all[1][1]) return `Claims: contested. ${list}.`;
  return `Claims: held by ${sideOf(all[0][0]).name}. ${list}.`;
}

/** /obj/item/claim_flag: planted where its bearer stands */
export class ClaimFlagItem extends Item {
  override type = FLAG_ITEM;
  side = "nanotrasen";

  override attackSelf(user: Mob): void {
    if (claimHooks.plant?.(this, user)) return;
    void this.plant(user);
  }

  async plant(user: Mob) {
    const T = user.getTurf();
    const sector = T ? sectorOfLevel(T.z) : null;
    if (!T || !sector || sector.kind !== "planet") return void user.toChat("<span class='warning'>A claim means nothing here. It has to stand on a world.</span>");
    if (!T.area.outdoors || T.density || !T.isType("/turf/open") || T.isType("/turf/open/water") || T.isType("/turf/open/lava")) return void user.toChat("<span class='warning'>It needs open ground under the sky.</span>");
    if (T.contents.some((a) => a instanceof ClaimFlag)) return void user.toChat("<span class='warning'>There is a flag here already.</span>");
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts driving ${e(this.name)} into the ground.</span>`, `<span class='notice'>You start driving ${e(this.name)} into the ground...</span>`);
    T.playSound("sound/effects/shovel_dig.ogg", 50, true);
    if (!(await user.doAfter(50, T)) || this.destroyed || user.getTurf() !== T) return;
    const side = sideOf(this.side);
    world.spawn(`${FLAG}/${side.id}`, T);
    T.playSound("sound/vm/space/flag_plant.ogg", 60, true);
    user.visibleMessage(`<span class='boldnotice'>${e(user.name)} plants ${e(this.name)}. It flies over ${e(sector.name)} for ${e(side.name)}.</span>`, `<span class='boldnotice'>You plant the flag. It flies over ${e(sector.name)} for ${e(side.name)}.</span>`);
    this.qdel();
  }
}
registerType(FLAG_ITEM, ClaimFlagItem);

/** /obj/structure/claim_flag: a claim, for as long as it stands */
export class ClaimFlag extends Structure {
  override type = FLAG;
  side = "nanotrasen";

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const sector = sectorOfLevel(this.z);
    if (sector) out.push(claimLine(sector));
    out.push("<span class='notice'>It could be pulled up by hand.</span>");
    return out;
  }

  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    void this.pullUp(user);
    return true;
  }

  async pullUp(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(user.name)} starts pulling up ${e(this.name)}!</span>`, `<span class='notice'>You start working ${e(this.name)} out of the ground...</span>`);
    if (!(await user.doAfter(80, this)) || this.destroyed) return;
    const item = world.spawn<ClaimFlagItem>(`${FLAG_ITEM}/${sideOf(this.side).id}`, this.getTurf());
    this.playSound("sound/vm/space/flag_pull.ogg", 60, true);
    user.visibleMessage(`<span class='warning'>${e(user.name)} pulls up ${e(this.name)}.</span>`, `<span class='notice'>You pull up ${e(this.name)}.</span>`);
    user.putInHands?.(item as never);
    this.qdel();
  }
}
registerType(FLAG, ClaimFlag);

// ---- what the station's cargo can order for the job ----
const T = (path: string) => ({ $type: path });
defineType("/datum/supply_pack/misc/survey_kit", "/datum/supply_pack/misc", {
  name: "Planetary Survey Kit",
  desc: "For claiming new worlds in the company's name: three Nanotrasen survey flags, a GPS, binoculars and a camera with spare film.",
  cost: 1500,
  contains: [T(`${FLAG_ITEM}/nanotrasen`), T(`${FLAG_ITEM}/nanotrasen`), T(`${FLAG_ITEM}/nanotrasen`), T("/obj/item/gps"), T("/obj/item/twohanded/binoculars"), T("/obj/item/camera"), T("/obj/item/camera_film")],
  crateName: "planetary survey kit",
});
defineType("/datum/supply_pack/materials/shuttle_fuel", "/datum/supply_pack/materials", {
  name: "Shuttle Fuel Canister",
  desc: "A canister of plasma for a ship's engine heaters. Wrench it onto the fuel port in the cabin. Requires Toxins access to open.",
  cost: 3000,
  access: 8,
  contains: [T("/obj/machinery/portable_atmospherics/canister/toxins")],
  crateName: "shuttle fuel canister crate",
  crateType: T("/obj/structure/closet/crate/secure/science"),
});
