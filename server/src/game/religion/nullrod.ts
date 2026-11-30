// The chaplain's null rod. Ported from game/objects/items/holy_weapons.dm: the first time the chaplain uses it in
// hand, they pick the holy weapon theme for the shift (a claymore, a scythe, a chainsword, a god hand...), and the
// rod becomes it. The choice holds for the whole round
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { registerUI } from "../ui";

const e = escapeHtml;
/** GLOB.holy_weapon_type: once chosen, nobody re-picks this round */
let holyWeaponType: string | null = null;
world.events.on("roundStart", () => (holyWeaponType = null));

/** mind.isholy: the chaplain (and anyone the gods have marked) */
export function isHoly(m: Mob) {
  return m instanceof Human && (m.job === "Chaplain" || m.hasTrait("holy" as never));
}

export class NullRod extends Item {
  override type = "/obj/item/nullrod";
  reskinned = false;
  chaplainSpawnable = true;
  override attackSelf(user: Mob) {
    if (!isHoly(user) || this.reskinned || holyWeaponType) return super.attackSelf(user);
    const options = ["/obj/item/nullrod", ...subtypesOf("/obj/item/nullrod")]
      .map((p) => ({ p, v: resolvedVars(p) as Record<string, unknown> }))
      .filter(({ v }) => v.chaplainSpawnable !== false && v.chaplainSpawnable !== 0)
      .map(({ p, v }) => ({ id: p, name: String(v.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    user.client?.openWindow({ id: "picker:holyweapon", kind: "picker", title: "Holy Weapon Theme", width: 300, height: 480, data: { ui: "nullrod", action: "reskin", arg: "path", extra: { rod: this.id }, options } });
  }
}

registerUI("nullrod", (p, action, params) => {
  const user = p.mob;
  const rod = world.get(Number(params.rod));
  const path = String(params.path);
  if (action !== "reskin" || !user || !(rod instanceof NullRod) || rod.reskinned || holyWeaponType || !isHoly(user) || !user.adjacent(rod) && !user.holds(rod) || user.incapacitated()) return;
  if (path !== "/obj/item/nullrod" && !subtypesOf("/obj/item/nullrod").includes(path)) return;
  const v = resolvedVars(path) as Record<string, unknown>;
  if (v.chaplainSpawnable === false || v.chaplainSpawnable === 0) return;
  holyWeaponType = path;
  const weapon = world.spawn<Item & { reskinned?: boolean }>(path, user.getTurf());
  weapon.reskinned = true;
  user.unequip(rod, true);
  rod.qdel();
  user.putInHands(weapon);
  user.toChat(`<span class='notice'>Your null rod becomes ${e(weapon.name)}.</span>`);
});

registerType("/obj/item/nullrod", NullRod);
