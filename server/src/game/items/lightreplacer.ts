// The light replacer (objects/items/devices/lightreplacer.dm): the janitor's bulb gun. Refill it with glass sheets,
// shards, bulbs or a box of them; broken bulbs go in as fragments, and four fragments make a new bulb. An emagged
// one rigs the lights it puts in to explode.
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { EMAGGED } from "../../engine/obj";
import { initial } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import type { Janicart } from "../objects/janitorial";
import { addFingerprint } from "../forensics";
import { Light, LIGHT_OK, LIGHT_EMPTY, LIGHT_BROKEN, LIGHT_BURNED } from "../machinery/lights";

const e = escapeHtml;

export class LightReplacer extends Item {
  /** janicart_insert(): the cart takes it, even when it fails to go in; a cyborg's never does */
  janicartInsert(user: Mob, J: Janicart) {
    if (this.isType("/obj/item/lightreplacer/cyborg")) return;
    J.putInCart(this, user);
    J.myreplacer = this;
    J.updateIcon();
  }

  override type = "/obj/item/lightreplacer";
  maxUses = 20;
  uses = 10;
  increment = 5;
  decrement = 1;
  charge = 1;
  bulbShards = 0;
  shardsRequired = 4;

  override examine(user: Mob) {
    return [...super.examine(user), this.statusString()];
  }
  statusString() {
    return `It has ${this.uses} light${this.uses === 1 ? "" : "s"} remaining (plus ${this.bulbShards} fragment${this.bulbShards === 1 ? "" : "s"}).`;
  }
  override attackBy(w: Item, user: Mob) {
    if (w.isType("/obj/item/stack/sheet/glass")) {
      if (this.uses >= this.maxUses) return user.toChat(`<span class='warning'>${e(this.name)} is full.</span>`), true;
      if ((w as Item & { use(n: number): boolean }).use(this.decrement)) {
        this.addUses(this.increment);
        user.toChat(`<span class='notice'>You insert a piece of glass into the ${e(this.name)}. You have ${this.uses} light${this.uses === 1 ? "" : "s"} remaining.</span>`);
      } else user.toChat("<span class='warning'>You need one sheet of glass to replace lights!</span>");
      return true;
    }
    if (w.isType("/obj/item/shard")) {
      if (this.uses >= this.maxUses) return user.toChat(`<span class='warning'>The ${e(this.name)} is full.</span>`), true;
      if (!user.unequip(w, true)) return true;
      this.addUses(Math.round(this.increment * 0.75));
      user.toChat(`<span class='notice'>You insert a shard of glass into the ${e(this.name)}. You have ${this.uses} light${this.uses === 1 ? "" : "s"} remaining.</span>`);
      w.qdel();
      return true;
    }
    if (w.isType("/obj/item/light")) {
      const st = (w as Item & { status?: number }).status ?? LIGHT_OK;
      if (st === LIGHT_OK) {
        if (this.uses < this.maxUses) {
          if (!user.unequip(w, true)) return true;
          this.addUses(1);
          w.qdel();
        }
      } else {
        if (!user.unequip(w, true)) return true;
        user.toChat(`<span class='notice'>You insert ${e(w.name)} into the ${e(this.name)}.</span>`);
        this.addShards(1, user);
        w.qdel();
      }
      return true;
    }
    if (w.isType("/obj/item/storage")) {
      let found = false;
      for (const i of [...w.contents]) {
        if (!i.isType("/obj/item/light")) continue;
        found = true;
        if (this.uses >= this.maxUses) break;
        const st = (i as Item & { status?: number }).status ?? LIGHT_OK;
        if (st === LIGHT_OK) this.addUses(1);
        else if (st === LIGHT_BROKEN || st === LIGHT_BURNED) this.addShards(1, user);
        else continue;
        i.qdel();
      }
      // replaced_something starts TRUE, so it never says it is full
      if (!found) return user.toChat(`<span class='warning'>The ${e(w.name)} contains no bulbs.</span>`), true;
      user.toChat(`<span class='notice'>You fill the ${e(this.name)} with lights from the ${e(w.name)}. ${this.statusString()}</span>`);
      return true;
    }
    // Nothing else does anything to it
    return false;
  }
  override emagAct(_user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.emag();
    return true;
  }
  emag() {
    this.objFlags ^= EMAGGED;
    this.playSound("sparks", 100, true);
    this.name = this.objFlags & EMAGGED ? `shortcircuited ${String(initial(this.type, "name") ?? "light replacer")}` : String(initial(this.type, "name") ?? "light replacer");
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `lightreplacer${this.objFlags & EMAGGED ? 1 : 0}`;
  }
  override attackSelf(user: Mob) {
    for (const t of user.loc?.contents ?? []) if (t instanceof Light) this.replaceLight(t, user);
    user.toChat(this.statusString());
    return true;
  }
  /** Use(): spend one light */
  useLight() {
    this.playSound("sound/machines/click.ogg", 50, true);
    this.addUses(-1);
    return true;
  }
  addUses(amount = 1) {
    this.uses = Math.max(0, Math.min(this.maxUses, this.uses + amount));
  }
  addShards(amount: number, user: Mob | null) {
    this.bulbShards += amount;
    const newBulbs = Math.floor(this.bulbShards / this.shardsRequired);
    if (newBulbs > 0) this.addUses(newBulbs);
    this.bulbShards %= this.shardsRequired;
    if (newBulbs) {
      user?.toChat(`<span class='notice'>The ${e(this.name)} has fabricated a new bulb from the broken glass it has stored. It now has ${this.uses} uses.</span>`);
      this.playSound("sound/machines/ding.ogg", 50, true);
    }
    return newBulbs;
  }
  /** Charge(): cyborg recharging, a bulb every three charges */
  chargeUp() {
    if (++this.charge > 3) {
      this.addUses(1);
      this.charge = 1;
    }
  }
  /** CanUse(): leaves a print either way */
  canUse(user: Mob) {
    addFingerprint(this, user);
    return this.uses > 0;
  }
  /** ReplaceLight() */
  replaceLight(target: Light, user: Mob) {
    if (target.status === LIGHT_OK) return user.toChat(`<span class='warning'>There is a working ${target.fitting} already inserted!</span>`);
    if (!this.canUse(user)) return user.toChat(`The ${e(this.name)}'s refill light blinks red.`);
    if (!this.useLight()) return;
    user.toChat(`<span class='notice'>You replace the ${target.fitting} with the ${e(this.name)}.</span>`);
    if (target.status !== LIGHT_EMPTY) {
      this.addShards(1, user);
      target.status = LIGHT_EMPTY;
      target.update();
    }
    target.status = LIGHT_OK;
    // the status, switch count and brightness of a new bulb of the fixture's type
    target.switchcount = 0;
    target.rigged = !!(this.objFlags & EMAGGED);
    target.brightness = Number(initial(target.lightType, "brightness")) || target.brightness;
    target.on = target.hasPower();
    target.update();
    if (target.on && target.rigged) void target.explode();
  }
  override afterAttack(t: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !t.isTurf()) return;
    let used = false;
    for (const a of [...t.contents]) {
      if (!this.canUse(user)) break;
      used = true;
      if (a instanceof Light) this.replaceLight(a, user);
    }
    if (!used) user.toChat(`The ${e(this.name)}'s refill light blinks red.`);
  }
}

registerType("/obj/item/lightreplacer", LightReplacer);
