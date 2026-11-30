// mops, soap, disposal bins. ported from game/objects/items/mop.dm, soap.dm and modules/recycling/disposal.
// disposals: the og had a whole pipe network. our bins flush to the outlets on the same z (the conveyor
// room / space outlet), which is where the stuff ends up anyway 99% of the time
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER } from "../machinery/machinery";
import { Structure } from "./structures";
import { Living } from "../mobs/living";
import { Reagents, TOUCH } from "../reagents/holder";
import { OpenTurf } from "../turfs/turfs";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { Intent } from "../../engine/mob";

function cleanTurf(t: Atom) {
  for (const c of [...t.contents]) if (c.isType("/obj/effect/decal/cleanable")) c.qdel();
}

export class Mop extends Item {
  override type = "/obj/item/mop";
  reagents = new Reagents(5, this);
  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    // dunking the mop in a bucket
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
    this.reagents.reaction(t, TOUCH, 0.2);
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
    user.toChat(`<span class='notice'>You scrub ${escapeHtml(target.name)} clean.</span>`);
  }
  override crossed(thing: import("../../engine/movable").Movable) {
    // soap is slippery. classic
    if (thing instanceof Living && !thing.lying && thing.moveIntent === "run") {
      const t = this.getTurf();
      if (t instanceof OpenTurf) t.trySlip(thing as any);
      thing.knockdown(30);
      thing.toChat("<span class='notice'>You slipped on the soap!</span>");
      this.playSound("sound/misc/slip.ogg", 50, true);
    }
  }
}

export class DisposalBin extends Machinery {
  override type = "/obj/machinery/disposal";
  flushing = false;
  override attackBy(item: Item, user: Mob) {
    if (!user.transferItemTo(item, this)) return true;
    user.visibleMessage(`${escapeHtml(user.name)} places ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.`);
    this.playSound("sound/machines/disposalflush.ogg", 0, false);
    return true;
  }
  /** dragging someone (or urself) into the bin */
  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Living) || !user.adjacent(this) || !user.adjacent(dropped)) return false;
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} starts ${dropped === user ? "climbing into" : `stuffing ${escapeHtml(dropped.name)} into`} ${escapeHtml(this.name)}.</span>`);
    if (!(await user.doAfter(dropped === user ? 10 : 20, dropped, { needHands: false }))) return true;
    dropped.forceMove(this);
    log(LogCategory.Attack, `${user.ckey} put ${dropped.ckey ?? "npc"}/${dropped.name} into a disposal bin`);
    return true;
  }
  override attackHand(user: Mob) {
    if (user.loc === this) return true;
    if (this.flushing) return true;
    if (!this.contents.length) {
      user.toChat("<span class='notice'>It's empty.</span>");
      return true;
    }
    if (user.intent === Intent.Disarm) {
      for (const c of [...this.contents]) c.forceMove(this.getTurf());
      return true;
    }
    this.flush();
    return true;
  }
  relaymove(user: Mob) {
    user.forceMove(this.getTurf());
  }
  flush() {
    if (this.stat & NOPOWER) return;
    this.flushing = true;
    this.iconState = "disposal-flush";
    this.playSound("sound/machines/disposalflush.ogg", 50, false);
    this.addTimer(() => {
      const outlets = [...world.atoms.values()].filter((a) => a.isType("/obj/structure/disposaloutlet") && a.z === this.z);
      const dest = outlets.length ? pick(outlets).getTurf() : null;
      for (const c of [...this.contents]) {
        if (dest) c.forceMove(dest);
        else c.qdel();
        if (c instanceof Living) c.adjustBruteLoss(5);
      }
      this.flushing = false;
      this.iconState = "disposal";
    }, 20);
  }
}

registerType("/obj/item/mop", Mop);
registerType("/obj/item/soap", Soap);
registerType("/obj/machinery/disposal", DisposalBin);
void Structure;
