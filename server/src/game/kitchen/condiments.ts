// Condiments (food/condiment.dm): salt shakers, pepper mills, ketchup and the rest. Squirt some on food (or into a
// glass), take a swig, or fill one from a dispenser; the bottle renames itself after what's in it. Condiment packs
// can't be fed to anyone: tear one open over food to put it on
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { theName } from "../util";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Food } from "../reagents/containers";
import { ReagentMethod } from "../reagents/reagent";
import type { Reagents } from "../reagents/holder";

const e = escapeHtml;
const SALT = "/datum/reagent/consumable/sodiumchloride";

/** possible_states: reagent -> [icon_state, name, desc] */
const possibleStates = (type: string) => (resolvedVars(type).possibleStates ?? {}) as Record<string, [string, string, string]>;
const reagentName = (p: string) => String(resolvedVars(p).name ?? p.split("/").pop());

export class Condiment extends Food {
  override type = "/obj/item/reagent_containers/food/condiment";
  originalname = "condiment";
  isPack() {
    return this.isType("/obj/item/reagent_containers/food/condiment/pack");
  }
  override initialize() {
    this.originalname = String(resolvedVars(this.type).originalname ?? "condiment");
    super.initialize();
    this.onReagentChange();
  }
  /** on_reagent_change() */
  override onReagentChange() {
    const states = possibleStates(this.type);
    const pack = this.isPack();
    if (!Object.keys(states).length && !pack) return;
    const main = this.reagents?.majority();
    if (main) {
      const st = states[main];
      if (st) {
        this.iconState = st[0];
        if (!pack) this.name = st[1];
        this.desc = st[2];
      } else if (pack) {
        this.iconState = "condi_mixed";
        this.desc = `A small condiment pack. The label says it contains ${this.originalname}`;
      } else {
        this.name = `${this.originalname} bottle`;
        const n = reagentName(main).toLowerCase();
        this.desc = this.reagents.list.length === 1 ? `Looks like it is ${n}, but you are not sure.` : `A mixture of various condiments. ${n} is one of them.`;
        this.iconState = "mixedcondiments";
      }
    } else if (pack) {
      this.iconState = "condi_empty";
      this.desc = "A small condiment pack. It is empty.";
    } else {
      this.iconState = "emptycondiment";
      this.name = "condiment bottle";
      this.desc = "An empty condiment bottle.";
    }
    this.changed();
  }
  override async attack(target: Mob, user: Mob) {
    if (this.isPack()) return; // Can't feed these to people directly
    if (!this.reagents.total) return void user.toChat(`<span class='warning'>None of ${e(this.name)} left, oh no!</span>`);
    if (!this.canConsume(target, user)) return;
    if (target === user) user.visibleMessage(`<span class='notice'>${e(user.name)} swallows some of the contents of ${e(this.name)}.</span>`, `<span class='notice'>You swallow some of the contents of ${e(this.name)}.</span>`);
    else {
      target.visibleMessage(`<span class='warning'>${e(user.name)} attempts to feed ${e(target.name)} from ${e(this.name)}.</span>`, `<span class='warning'>${e(user.name)} attempts to feed you from ${e(this.name)}.</span>`);
      if (!(await user.doMob(target)) || !this.reagents.total) return;
      target.visibleMessage(`<span class='warning'>${e(user.name)} fed ${e(target.name)} from ${e(this.name)}.</span>`, `<span class='warning'>${e(user.name)} fed you from ${e(this.name)}.</span>`);
    }
    const into = (target as Mob & { reagents?: Reagents }).reagents;
    this.reagents.reaction(target, ReagentMethod.Ingest, Math.min(10 / this.reagents.total, 1));
    if (into) this.reagents.transferTo(into, 10);
    target.playSound("sound/items/drink.ogg", 10 + Math.floor(Math.random() * 40), true);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const tr = (target as Atom & { reagents?: Reagents }).reagents;
    if (this.isPack()) {
      // Tear it open over food
      if (!target.isType("/obj/item/reagent_containers/food/snacks") || !tr) return;
      if (!this.reagents.total) user.toChat(`<span class='warning'>You tear open ${e(this.name)}, but there's nothing in it.</span>`);
      else if (tr.total >= tr.maxVolume) user.toChat(`<span class='warning'>You tear open ${e(this.name)}, but ${e(target.name)} is stacked so high that it just drips off!</span>`);
      else {
        user.toChat(`<span class='notice'>You tear open ${e(this.name)} above ${e(target.name)} and the condiments drip onto it.</span>`);
        this.reagents.transferTo(tr, this.amountPerTransferFromThis);
      }
      this.qdel();
      return;
    }
    if (!tr) return;
    if (target.isType("/obj/structure/reagent_dispensers")) {
      // Fill from it
      if (!tr.total) return void user.toChat(`<span class='warning'>${e(target.name)} is empty!</span>`);
      if (this.reagents.total >= this.reagents.maxVolume) return void user.toChat(`<span class='warning'>${e(this.name)} is full!</span>`);
      const n = tr.transferTo(this.reagents, this.amountPerTransferFromThis);
      user.toChat(`<span class='notice'>You fill ${e(this.name)} with ${Math.round(n)} units of the contents of ${e(target.name)}.</span>`);
    } else if (target.isDrainable() || target.isType("/obj/item/reagent_containers/food/snacks")) {
      if (!this.reagents.total) return void user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      if (tr.total >= tr.maxVolume) return void user.toChat(`<span class='warning'>you can't add anymore to ${e(target.name)}!</span>`);
      const n = this.reagents.transferTo(tr, this.amountPerTransferFromThis);
      user.toChat(`<span class='notice'>You transfer ${Math.round(n)} units of the condiment to ${e(target.name)}.</span>`);
    }
  }
}

/** /obj/item/reagent_containers/food/condiment/peppermill and saltshaker: the small shakers, which only show whether
 *  they're empty */
export class Shaker extends Condiment {
  override onReagentChange() {
    this.iconState = this.reagents?.total ? String(resolvedVars(this.type).iconState) : "emptyshaker";
    this.changed();
  }
}
export class SaltShaker extends Shaker {
  override type = "/obj/item/reagent_containers/food/condiment/saltshaker";
  /** A pile of salt on the floor, which keeps some ghosts at bay */
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity || !target.isTurf()) return;
    if (!this.reagents.has(SALT, 2)) return void user.toChat("<span class='warning'>You don't have enough salt to make a pile!</span>");
    user.visibleMessage(`<span class='notice'>${e(user.name)} shakes some salt onto ${theName(e(target.name))}.</span>`, `<span class='notice'>You shake some salt onto ${theName(e(target.name))}.</span>`);
    this.reagents.remove(SALT, 2);
    world.spawn("/obj/effect/decal/cleanable/food/salt", target);
  }
}

registerType("/obj/item/reagent_containers/food/condiment", Condiment);
registerType("/obj/item/reagent_containers/food/condiment/saltshaker", SaltShaker);
registerType("/obj/item/reagent_containers/food/condiment/peppermill", Shaker);
