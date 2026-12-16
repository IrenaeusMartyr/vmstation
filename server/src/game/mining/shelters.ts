// Bluespace shelter capsules. Ported from modules/mining/shelters.dm and equipment/survival_pod.dm: crack one in
// hand and five seconds later a pressurised shelter unfolds around you, if there is room (rock is fine, walls and
// bolted-down machines are not). The pod's fittings come with it: a storage unit stocked with warm donk pockets, the
// pod computer (a GPS you can wrench free), fans that hold the air in, and the luxury pod's expensive forgery
import fs from "node:fs";
import path from "node:path";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { DATA } from "../../config";
import { Structure } from "../objects/structures";
import { SmartFridge } from "../machinery/station";
import { GPS } from "../components/gps";
import { messageAdminsHtml } from "../announce";
import { pick, prob } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;

export interface ShelterTemplate {
  name: string;
  description: string;
  file: string;
}
export const SHELTERS: Record<string, ShelterTemplate> = {
  shelter_alpha: {
    name: "Shelter Alpha",
    description: "A cosy self-contained pressurized shelter, with built-in navigation, entertainment, medical facilities and a sleeping area! Order now, and we'll throw in a TINY FAN, absolutely free!",
    file: "templates/shelter_1.json",
  },
  shelter_beta: {
    name: "Shelter Beta",
    description: "An extremely luxurious shelter, containing all the amenities of home, including carpeted floors, hot and cold running water, a gourmet three course meal, cooking facilities, and a deluxe companion to keep you from getting lonely during an ash storm.",
    file: "templates/shelter_2.json",
  },
};
const sizeCache = new Map<string, [number, number]>();
function templateSize(t: ShelterTemplate): [number, number] {
  if (!sizeCache.has(t.file)) {
    const map = JSON.parse(fs.readFileSync(path.join(DATA, "maps", t.file), "utf8")) as { size: [number, number] };
    sizeCache.set(t.file, [map.size[0], map.size[1]]);
  }
  return sizeCache.get(t.file)!;
}
/** get_affected_turfs(centered): the template's footprint around a centre */
function footprint(t: ShelterTemplate, centre: Turf) {
  const [w, h] = templateSize(t);
  const x0 = centre.x - Math.floor(w / 2);
  const y0 = centre.y - Math.floor(h / 2);
  const turfs: (Turf | null)[] = [];
  for (let x = x0; x < x0 + w; x++) for (let y = y0; y < y0 + h; y++) turfs.push(world.turfAt(x, y, centre.z));
  return { x0, y0, w, h, turfs };
}
export type DeployStatus = "allowed" | "bad_area" | "bad_turfs" | "anchored_objects";
/** check_deploy(): no shuttles, no walls (rock is fine), nothing dense and bolted down, no stone tiles */
export function checkDeploy(t: ShelterTemplate, centre: Turf): DeployStatus {
  for (const turf of footprint(t, centre).turfs) {
    if (!turf) return "bad_turfs";
    if (turf.area.isType("/area/shuttle")) return "bad_area";
    if (turf.isType("/turf/closed") && !turf.isType("/turf/closed/mineral")) return "bad_turfs";
    for (const o of turf.contents) {
      if (o.isType("/mob")) continue;
      if ((o.density && (o as { anchored?: boolean }).anchored) || o.isType("/obj/structure/stone_tile")) return "anchored_objects";
    }
  }
  return "allowed";
}

export class SurvivalCapsule extends Item {
  override type = "/obj/item/survivalcapsule";
  templateId = "shelter_alpha";
  used = false;
  template() {
    return SHELTERS[this.templateId] ?? null;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    const t = this.template();
    if (t) out.push(`This capsule has the ${t.name} stored.`, t.description);
    return out;
  }
  override attackSelf(user: Mob) {
    const t = this.template();
    if (!t || this.used) return;
    const holder = (this.loc ?? this) as Item;
    holder.visibleMessage?.(`<span class='warning'>${e(this.name)} begins to shake. Stand back!</span>`);
    this.used = true;
    this.addTimer(() => this.deploy(user), 50);
  }
  /** Returns whether it unfolded */
  deploy(user: Mob | null): boolean {
    const t = this.template();
    const centre = this.getTurf();
    if (!t || !centre || this.destroyed) return false;
    const status = checkDeploy(t, centre);
    const say = (msg: string) => (this.loc as Item | null)?.visibleMessage?.(msg);
    if (status !== "allowed") {
      if (status === "bad_area") say(`<span class='warning'>${e(this.name)} will not function in this area.</span>`);
      else {
        const [w, h] = templateSize(t);
        say(`<span class='warning'>${e(this.name)} doesn't have room to deploy! You need to clear a ${w}x${h} area!</span>`);
      }
      this.used = false;
      return false;
    }
    this.playSound("sound/effects/phasein.ogg", 100, true);
    // Only capsules away from the mining level get reported
    if (world.level(centre.z)?.trait !== "mining") {
      messageAdminsHtml(`${e(user?.userkey ?? "Someone")} activated a bluespace capsule away from the mining level at ${centre.x},${centre.y},${centre.z}`);
    }
    log(LogCategory.Game, `${user?.userkey ?? "someone"} deployed ${t.name} at ${centre.x},${centre.y},${centre.z}`);
    const fp = footprint(t, centre);
    world.placeTemplate(t.file, fp.x0, fp.y0, centre.z);
    world.spawn("/obj/effect/particle_effect/smoke", centre);
    this.qdel();
    return true;
  }
}

/** The pod's storage unit: five warm donk pockets, and dice or a guitar */
export class SurvivalPodStorage extends SmartFridge {
  override type = "/obj/machinery/smartfridge/survival_pod";
  empty = false;
  override initialize() {
    super.initialize();
    this.empty = !!resolvedVars(this.type).empty;
    if (this.empty) return;
    for (let i = 0; i < 5; i++) world.spawn("/obj/item/reagent_containers/food/snacks/donkpocket/warm", this);
    world.spawn(prob(50) ? "/obj/item/storage/pill_bottle/dice" : "/obj/item/instrument/guitar", this);
  }
  /** accept_check(): any item at all */
  override attackBy(item: Item, user: Mob) {
    if (!item.isTool("wrench") && !item.isTool("screwdriver") && !item.isTool("crowbar")) {
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You put ${e(item.name)} in ${e(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** The pod computer: a GPS bolted to the wall */
export class PodComputer extends GPS {
  override type = "/obj/item/gps/computer";
  override anchored = true;
  override attackHand(user: Mob) {
    this.attackSelf(user);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} disassembles ${e(this.name)}.</span>`, `<span class='notice'>You start to disassemble ${e(this.name)}...</span>`);
      void item.useTool(this, user, 20, 50).then((ok: boolean) => {
        if (!ok || this.destroyed) return;
        world.spawn("/obj/item/gps", this.getTurf());
        this.qdel();
      });
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** Fans: they hold the air in (CanAtmosPass from the typetree), and wrench apart into metal */
export class Fans extends Structure {
  override type = "/obj/structure/fans";
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && !this.isType("/obj/structure/fans/tiny/invisible")) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} disassembles ${e(this.name)}.</span>`, `<span class='notice'>You start to disassemble ${e(this.name)}...</span>`);
      void item.useTool(this, user, 20, 50).then((ok: boolean) => {
        if (!ok || this.destroyed) return;
        const v = resolvedVars(this.type) as { buildstackamount?: number };
        const s = world.spawn<Item & { amount?: number }>("/obj/item/stack/sheet/metal", this.getTurf());
        s.amount = v.buildstackamount ?? 5;
        this.qdel();
      });
      return true;
    }
    return super.attackBy(item, user);
  }
}

const FORGERIES = ["/obj/item/ship_in_a_bottle", "/obj/item/gun/energy/pulse", "/obj/item/book/granter/martial/carp", "/obj/item/melee/supermatter_sword", "/obj/item/shield/changeling", "/obj/item/lava_staff", "/obj/item/energy_katana", "/obj/item/hierophant_club", "/obj/item/his_grace", "/obj/item/gun/ballistic/minigun", "/obj/item/gun/ballistic/automatic/l6_saw", "/obj/item/gun/magic/staff/chaos", "/obj/item/gun/magic/staff/spellblade", "/obj/item/gun/magic/wand/death", "/obj/item/gun/magic/wand/fireball", "/obj/item/stack/telecrystal/twenty", "/obj/item/nuke_core", "/obj/item/phylactery", "/obj/item/banhammer"];
/** The expensive forgery: looks like something priceless */
export class FakeArtefact extends Item {
  override type = "/obj/item/fakeartefact";
  override initialize() {
    super.initialize();
    const v = resolvedVars(pick(FORGERIES)) as { name?: string; icon?: string; desc?: string; iconState?: string; itemState?: string };
    if (v.name) this.name = v.name;
    if (v.icon) this.icon = v.icon;
    this.desc = v.desc ?? this.desc;
    if (v.iconState) this.iconState = v.iconState;
  }
}

registerType("/obj/item/survivalcapsule", SurvivalCapsule);
registerType("/obj/machinery/smartfridge/survival_pod", SurvivalPodStorage);
registerType("/obj/item/gps/computer", PodComputer);
registerType("/obj/structure/fans", Fans);
registerType("/obj/item/fakeartefact", FakeArtefact);
