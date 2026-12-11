// Mops and soap. Ported from game/objects/items/mop.dm and soap.dm. (disposals live in disposals.ts now,
// with the whole pipe network)
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "./structures";
import { Living } from "../mobs/living";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { OpenTurf } from "../turfs/turfs";

function cleanTurf(t: Atom) {
  for (const c of [...t.contents]) if (c.isType("/obj/effect/decal/cleanable")) c.qdel();
  // CLEAN_MEDIUM: blood washes off whatever's lying here too (forensics.ts)
  world.events.emit("cleanAct", t, 3);
  for (const c of t.contents) world.events.emit("cleanAct", c, 3);
}

/** The janitorial cart, as janicart_insert() uses it */
export interface Janicart {
  name: string;
  mymop: Item | null;
  mybag: Item | null;
  myreplacer: Item | null;
  putInCart(I: Item, user: Mob): boolean;
  updateIcon(): void;
}

export class Mop extends Item {
  /** insertable: whether it hooks onto a janitorial cart */
  insertable = true;

  /** janicart_insert(): the cart takes it as its mop, even when it fails to go in */
  janicartInsert(user: Mob, J: Janicart) {
    if (this.insertable) {
      J.putInCart(this, user);
      J.mymop = this;
      J.updateIcon();
    } else user.toChat(`<span class='warning'>You are unable to fit your ${escapeHtml(this.name)} into the ${escapeHtml(J.name)}.</span>`);
  }

  override type = "/obj/item/mop";
  reagents = new Reagents(5, this);
  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    // Dunking the mop in a bucket
    const src = (target as any).reagents as Reagents | undefined;
    if (src && !target.isTurf() && (target.isType("/obj/item/reagent_containers/glass/bucket") || target.isType("/obj/structure/janitorialcart") || target.isType("/obj/structure/mopbucket"))) {
      src.transferTo(this.reagents, 5);
      user.toChat(`<span class='notice'>You wet ${escapeHtml(this.name)} in ${escapeHtml(target.name)}.</span>`);
      this.playSound("sound/effects/slosh.ogg", 25, true);
      return;
    }
    const t = target.getTurf();
    if (!t) return;
    if (this.reagents.total < 1) {
      user.toChat(`<span class='warning'>Your mop is dry!</span>`);
      return;
    }
    user.visibleMessage(`${escapeHtml(user.name)} begins to clean ${escapeHtml(t.name)} with ${escapeHtml(this.name)}.`);
    if (!(await user.doAfter(30, t))) return;
    cleanTurf(t);
    this.reagents.reaction(t, ReagentMethod.Touch, 0.2);
    this.reagents.removeAll(1);
    user.toChat(`<span class='notice'>You finish mopping.</span>`);
  }
}

export class Soap extends Item {
  override type = "/obj/item/soap";
  cleanspeed = 50;
  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (target instanceof Living && user.zoneSelected === "mouth" && target !== user) {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} washes ${escapeHtml(target.name)}'s mouth out with ${escapeHtml(this.name)}!</span>`);
      return;
    }
    const t = target.isTurf() ? target : target.getTurf();
    if (!t) return;
    user.visibleMessage(`${escapeHtml(user.name)} begins to scrub ${escapeHtml(target.name)} out with ${escapeHtml(this.name)}.`);
    if (!(await user.doAfter(this.cleanspeed / 10, target))) return;
    cleanTurf(t);
    if (target.isType("/obj/effect/decal/cleanable")) target.qdel();
    else world.events.emit("cleanAct", target, 3);
    // The washing machine after the corgi incident, and anything else with its own mess to clean
    (target as Atom & { cleanUp?: () => void }).cleanUp?.();
    user.toChat(`<span class='notice'>You scrub ${escapeHtml(target.name)} clean.</span>`);
  }
}

registerType("/obj/item/mop", Mop);
registerType("/obj/item/soap", Soap);
void Structure;
