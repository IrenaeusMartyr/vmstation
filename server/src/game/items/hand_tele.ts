// the hand teleporter. ported from objects/items/teleportation.dm: pick a beacon (or "none" for a random spot
// nearby, dangerous!) and it opens a portal pair for 30 seconds. walk in, come out the other side
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Effect } from "../effects/effects";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

export class Portal extends Effect {
  override type = "/obj/effect/portal";
  partner: Portal | null = null;
  override initialize() {
    super.initialize();
    this.icon = "icons/obj/stationobjs";
    this.iconState = "portal";
    this.lightRange = 2;
    this.lightColor = "#4060ff";
  }
  override crossed(thing: Movable) {
    const p = this.partner;
    if (!p || p.destroyed || thing.anchored || thing instanceof Effect) return;
    const dest = p.getTurf();
    if (!dest) return;
    // don't bounce straight back through the other portal
    (thing as Movable & { lastPortal?: number }).lastPortal = Date.now();
    if (Date.now() - ((thing as Movable & { portalLock?: number }).portalLock ?? 0) < 500) return;
    (thing as Movable & { portalLock?: number }).portalLock = Date.now();
    thing.forceMove(dest);
  }
}

export class HandTele extends Item {
  override type = "/obj/item/hand_tele";
  active: Portal[] = [];
  override attackSelf(user: Mob) {
    const t = user.getTurf();
    if (!t) return;
    if (t.z === 1) return user.toChat("<span class='notice'>[src] is malfunctioning.</span>");
    this.active = this.active.filter((p) => !p.destroyed);
    if (this.active.length >= 4) return user.toChat(`<span class='notice'>${escapeHtml(this.name)} is recharging!</span>`);
    const beacons = [...world.atoms.values()].filter((a) => (a.isType("/obj/item/beacon") || a.isType("/obj/machinery/bluespace_beacon")) && a.getTurf()?.z === t.z);
    const opts = [...beacons.map((b) => ({ id: String(b.id), name: `${b.name} (${b.getTurf()!.area.name})` })), { id: "none", name: "None (Dangerous)" }];
    user.client?.openWindow({ id: `picker:htele${this.id}`, kind: "picker", title: "Hand teleporter: destination", width: 320, height: 320, data: { ui: "handtele", action: "go", arg: "dest", extra: { h: this.id }, options: opts } });
  }
  open(user: Mob, dest: Turf) {
    const here = user.getTurf()?.getStep(user.dir) ?? user.getTurf();
    if (!here || here.density) return user.toChat("<span class='warning'>Something is in the way.</span>");
    const a = world.spawn<Portal>("/obj/effect/portal", here);
    const b = world.spawn<Portal>("/obj/effect/portal", dest);
    a.partner = b;
    b.partner = a;
    this.active.push(a, b);
    for (const p of [a, b]) setTimeout(() => p.destroyed || p.qdel(), 30_000);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} opens a portal.</span>`);
    log(LogCategory.Game, `${user.ckey} opened a hand tele portal to ${dest.x},${dest.y},${dest.z}`);
  }
}
registerUI("handtele", (p, _a, params) => {
  const h = world.get(Number(params.h));
  const m = p.mob;
  if (!(h instanceof HandTele) || !m || h.loc !== m) return;
  let dest: Turf | null = null;
  if (params.dest === "none") {
    const t = m.getTurf()!;
    for (let i = 0; i < 30 && !dest; i++) {
      const c = world.turfAt(t.x + Math.floor(Math.random() * 31) - 15, t.y + Math.floor(Math.random() * 31) - 15, t.z);
      if (c && !c.density) dest = c;
    }
  } else dest = world.get(Number(params.dest))?.getTurf() ?? null;
  if (dest) h.open(m, dest);
});

registerType("/obj/effect/portal", Portal);
registerType("/obj/item/hand_tele", HandTele);
