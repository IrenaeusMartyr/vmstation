// Mops and soap: game/objects/items/mop.dm and clown_items.dm
import { world } from "../../engine/world";
import { ColourPriority, escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { isCleanable } from "../effects/cleaning";
import { CLEAN_MEDIUM } from "../cleaning_defines";
import { Human } from "../mobs/human";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";

/** The reagents a mop needs one of to get dirt off */
const CLEANERS = ["/datum/reagent/water", "/datum/reagent/water/holywater", "/datum/reagent/consumable/ethanol/vodka", "/datum/reagent/space_cleaner"];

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
    } else user.toChat(`<span class='warning'>You are unable to fit your ${e(this.name)} into the ${e(J.name)}.</span>`);
  }

  override type = "/obj/item/mop";
  reagents!: Reagents;
  /** What it soaks up */
  mopcap = 15;
  mopspeed = 1500;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.mopcap, this);
  }

  /** clean(): only water, holy water, vodka or space cleaner gets the dirt off, but whatever's in it wets the floor */
  private clean(T: Atom) {
    if (CLEANERS.some((r) => this.reagents.has(r, 1))) {
      world.events.emit("cleanAct", T, CLEAN_MEDIUM);
      for (const O of [...T.contents]) if (isCleanable(O)) O.qdel();
    }
    this.reagents.reaction(T, ReagentMethod.Touch, 10);
    this.reagents.removeAny(1);
  }

  override async afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    await super.afterAttack(target, user, proximity, params);
    if (!proximity) return;
    if (this.reagents.total < 1) return void user.toChat("<span class='warning'>Your mop is dry!</span>");
    if (target.isType("/obj/item/reagent_containers/glass/bucket") || target.isType("/obj/structure/janitorialcart")) return;
    const T = target.getTurf();
    if (!T) return;
    user.visibleMessage(`${e(user.name)} begins to clean ${e(T.name)} with ${e(this.name)}.`, `<span class='notice'>You begin to clean ${e(T.name)} with ${e(this.name)}...</span>`);
    if (!(await user.doAfter(this.mopspeed, T))) return;
    user.toChat("<span class='notice'>You finish mopping.</span>");
    this.clean(T);
  }
}

/** /obj/item/mop/advanced: condenses its own water, until the switch is set off */
export class AdvancedMop extends Mop {
  override type = "/obj/item/mop/advanced";
  refillEnabled = true;
  refillRate = 1;
  refillReagent = "/datum/reagent/water";

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  override attackSelf(user: Mob) {
    this.refillEnabled = !this.refillEnabled;
    if (this.refillEnabled) SSobj.processing.add(this);
    else SSobj.processing.delete(this);
    user.toChat(`<span class='notice'>You set the condenser switch to the '${this.refillEnabled ? "ON" : "OFF"}' position.</span>`);
    user.playSound("sound/machines/click.ogg", 30, true);
  }
  process() {
    if (this.reagents.total < this.mopcap) this.reagents.add(this.refillReagent, this.refillRate);
  }
  override examine(user: Mob) {
    return [...super.examine(user), `<span class='notice'>The condenser switch is set to <b>${this.refillEnabled ? "ON" : "OFF"}</b>.</span>`];
  }
}

/** /obj/item/soap */
export class Soap extends Item {
  override type = "/obj/item/soap";
  cleanspeed = 3500;
  uses = 100;

  override examine(user: Mob) {
    const out = super.examine(user);
    const left = this.uses / Number(initial(this.type, "uses"));
    let msg = "It looks like it just came out of the package.";
    if (left !== 1) {
      if (left <= 0.15) msg = "There's just a tiny bit left of what it used to be, you're not sure it'll last much longer.";
      else if (left <= 0.3) msg = "It's dissolved quite a bit, but there's still some life to it.";
      else if (left <= 0.5) msg = "It's past its prime, but it's definitely still good.";
      else if (left <= 0.75) msg = "It's started to get a little smaller than it used to be, but it'll definitely still last for a while.";
      else msg = "It's seen some light use, but it's still pretty fresh.";
    }
    out.push(`<span class='notice'>${msg}</span>`);
    return out;
  }
  /** decreaseUses() */
  private decreaseUses(user: Mob) {
    if (--this.uses > 0) return;
    user.toChat(`<span class='warning'>${e(this.name)} crumbles into tiny bits!</span>`);
    this.qdel();
  }

  override async afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    await super.afterAttack(target, user, proximity, params);
    if (!proximity || !this.checkAllowedItems(target)) return;
    // Worn things have to come off first
    if (target instanceof Item && target.loc === user && !user.isHolding(target)) {
      user.toChat(`<span class='warning'>You need to take that ${e(target.name)} off before cleaning it!</span>`);
      return;
    }
    if (target instanceof Human && user.zoneSelected === "mouth") {
      user.visibleMessage(`<span class='warning'>${e(user.name)} washes ${e(target.name)}'s mouth out with ${e(this.name)}!</span>`, `<span class='notice'>You wash ${e(target.name)}'s mouth out with ${e(this.name)}!</span>`);
      target.lipStyle = null;
      target.updateIcon();
      this.decreaseUses(user);
      return;
    }
    const decal = target.isType("/obj/effect/decal/cleanable");
    user.visibleMessage(
      decal ? `${e(user.name)} begins to scrub ${e(target.name)} out with ${e(this.name)}.` : `${e(user.name)} begins to clean ${e(target.name)} with ${e(this.name)}...`,
      decal ? `<span class='warning'>You begin to scrub ${e(target.name)} out with ${e(this.name)}...</span>` : `<span class='notice'>You begin to clean ${e(target.name)} with ${e(this.name)}...</span>`,
    );
    if (!(await user.doAfter(this.cleanspeed, target)) || target.destroyed) return;
    user.toChat(`<span class='notice'>You ${decal ? "scrub" : "clean"} ${e(target.name)}${decal ? " out" : ""}.</span>`);
    if (decal) target.qdel();
    else {
      target.removeAtomColour(ColourPriority.Washable);
      if (target.isType("/obj/structure/window")) target.opacity = !!initial(target.type, "opacity");
      else {
        for (const C of [...target.contents]) if (C.isType("/obj/effect/decal/cleanable")) C.qdel();
        // Blood, germs, thermite and cream pies
        world.events.emit("cleanAct", target, CLEAN_MEDIUM);
      }
    }
    this.decreaseUses(user);
  }
}

registerType("/obj/item/mop", Mop);
registerType("/obj/item/mop/advanced", AdvancedMop);
registerType("/obj/item/soap", Soap);
