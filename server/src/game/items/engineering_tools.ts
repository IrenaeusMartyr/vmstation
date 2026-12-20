// Engineering tools from the original that had no behaviour here yet:
//  - the inducer (game/objects/items/inducer.dm): charges the cell inside APCs, mechs, cyborgs and anything else
//    with one, a second at a time, from its own high capacity cell. Screwdriver opens the battery compartment
//  - the airlock painter (game/objects/items/airlock_painter.dm, airlock change_paintjob()): repaints an airlock
//    as any department's, using up toner
import type { Obj } from "../../engine/obj";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Cell } from "../combat/weapons";
import { displayEnergy } from "../power/power";
import { doSparks } from "../effects/effects";
import { registerUI } from "../ui";

const e = escapeHtml;

export class Inducer extends Item {
  override type = "/obj/item/inducer";
  powertransfer = 1000;
  opened = false;
  /** cell_type: none in the science one */
  cellType: string | null = "/obj/item/stock_parts/cell/high";
  cell: Cell | null = null;
  recharging = false;

  override initialize() {
    super.initialize();
    if (!this.cell && this.cellType) this.cell = world.spawn<Cell>(this.cellType, this);
    this.updateIcon();
  }
  override getCell() {
    return this.cell;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.cell?.empAct(severity);
  }
  override buildOverlays() {
    if (!this.opened) return [];
    return [{ icon: this.icon, state: this.cell ? "inducer-bat" : "inducer-nobat" }];
  }
  /** induce(): move up to powertransfer from our cell into theirs */
  induce(target: Cell) {
    if (!this.cell) return;
    const transferred = target.give(Math.min(this.cell.charge, this.powertransfer));
    this.cell.use(transferred);
    this.cell.updateIcon();
    target.updateIcon();
  }
  cantBeUsed(user: Mob) {
    if (!user.isAdvancedToolUser()) return user.toChat(`<span class='warning'>You don't have the dexterity to use ${e(this.name)}!</span>`), true;
    if (!this.cell) return user.toChat(`<span class='warning'>${e(this.name)} doesn't have a power cell installed!</span>`), true;
    if (!this.cell.charge) return user.toChat(`<span class='warning'>${e(this.name)}'s battery is dead!</span>`), true;
    return false;
  }
  /** recharge(): a second per pulse until it's full, our battery's flat or they move */
  async recharge(target: Movable, user: Mob): Promise<boolean> {
    if (user.loc === target) return false;
    if (this.recharging) return true;
    if (target.isType("/obj/item/gun/energy")) {
      user.toChat("Error unable to interface with device");
      return false;
    }
    const c = target.getCell();
    if (!c) return false;
    if (c.charge >= c.maxcharge) {
      user.toChat(`<span class='notice'>${e(target.name)} is fully charged!</span>`);
      return true;
    }
    this.recharging = true;
    user.visibleMessage(`${e(user.name)} starts recharging ${e(target.name)} with ${e(this.name)}.`, `<span class='notice'>You start recharging ${e(target.name)} with ${e(this.name)}.</span>`);
    let any = false;
    while (c.charge < c.maxcharge) {
      if (!(await user.doAfter(1000, user)) || !this.cell?.charge) break;
      any = true;
      this.induce(c);
      doSparks(1, false, target);
      if (target.isType("/obj")) target.updateIcon();
    }
    if (any) user.visibleMessage(`${e(user.name)} recharged ${e(target.name)}!`, `<span class='notice'>You recharged ${e(target.name)}!</span>`);
    this.recharging = false;
    return true;
  }
  /** attack() and attack_obj(): unless it's meant as a blow, it charges what has a cell */
  override attack(M: Mob, user: Mob) {
    if (user.intent === Intent.Harm) return super.attack(M, user);
    if (this.cantBeUsed(user)) return;
    return this.recharge(M, user).then((done) => (done ? undefined : super.attack(M, user)));
  }
  override attackObj(O: Obj, user: Mob) {
    if (user.intent === Intent.Harm) return super.attackObj(O, user);
    if (this.cantBeUsed(user)) return;
    void this.recharge(O, user).then((done) => {
      if (!done && !O.destroyed && !this.destroyed) super.attackObj(O, user);
    });
  }
  override async screwdriverAct(user: Mob, tool: Item) {
    tool.playSound(tool.usesound || "sound/items/screwdriver.ogg", 50, true);
    this.opened = !this.opened;
    user.toChat(`<span class='notice'>You ${this.opened ? "unscrew" : "close"} the battery compartment.</span>`);
    this.updateIcon();
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Cell && this.opened) {
      if (this.cell) return user.toChat(`<span class='notice'>${e(this.name)} already has ${e(this.cell.name)} installed!</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You insert ${e(item.name)} into ${e(this.name)}.</span>`);
      this.cell = item;
      this.updateIcon();
      return true;
    }
    if (this.cantBeUsed(user)) return true;
    return this.recharge(item, user).then((done) => done || super.attackBy(item, user));
  }
  override attackSelf(user: Mob) {
    if (!this.opened || !this.cell) return;
    user.visibleMessage(`${e(user.name)} removes ${e(this.cell.name)} from ${e(this.name)}!`, `<span class='notice'>You remove ${e(this.cell.name)}.</span>`);
    const c = this.cell;
    this.cell = null;
    c.updateIcon();
    user.putInHands(c);
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.cell ? `<span class='notice'>Its display shows: ${displayEnergy(this.cell.charge)}.</span>` : "<span class='notice'>Its display is dark.</span>");
    if (this.opened) l.push("<span class='notice'>Its battery compartment is open.</span>");
    return l;
  }
}

/** A toner cartridge (photocopiers and the airlock painter) */
export class Toner extends Item {
  override type = "/obj/item/toner";
  charges = 5;
  maxCharges = 5;
}

// ---- the airlock painter ----

export class AirlockPainter extends Item {
  override type = "/obj/item/airlock_painter";
  ink: Item | null = null;
  override initialize() {
    super.initialize();
    this.ink = world.spawn<Item>("/obj/item/toner", this);
  }
  charges() {
    return this.ink instanceof Toner ? this.ink.charges : 0;
  }
  canUse(user: Mob) {
    if (!this.ink) return user.toChat(`<span class='notice'>There is no toner cartridge installed in ${e(this.name)}!</span>`), false;
    if (this.charges() < 1) return user.toChat(`<span class='notice'>${e(this.name)} is out of ink!</span>`), false;
    return true;
  }
  /** use_paint(): checks and spends a charge */
  usePaint(user: Mob) {
    if (!this.canUse(user)) return false;
    (this.ink as Toner).charges--;
    this.playSound("sound/effects/spray2.ogg", 50, true);
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.ink) return l.push("<span class='notice'>It doesn't have a toner cartridge installed.</span>"), l;
    const max = this.ink instanceof Toner ? this.ink.maxCharges : 5;
    const c = this.charges();
    l.push(`<span class='notice'>Its ink levels look ${c < 1 ? "empty" : c / max <= 0.25 ? "low" : c / max > 1 ? "dangerously high" : "high"}.</span>`);
    return l;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/toner")) {
      if (this.ink) return user.toChat(`<span class='notice'>${e(this.name)} already contains ${e(this.ink.name)}.</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You install ${e(item.name)} into ${e(this.name)}.</span>`);
      this.ink = item;
      this.playSound("sound/machines/click.ogg", 50, true);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackSelf(user: Mob) {
    if (!this.ink) return;
    this.playSound("sound/machines/click.ogg", 50, true);
    const ink = this.ink;
    this.ink = null;
    ink.forceMove(user.getTurf());
    user.putInHands(ink);
    user.toChat(`<span class='notice'>You remove ${e(ink.name)} from ${e(this.name)}.</span>`);
  }
}

// change_paintjob()'s input(): the airlock opened the picker, and the paintjob is put on it
registerUI("paintjob", (p, _action, params) => {
  const door = world.get(Number(params.door));
  const painter = world.get(Number(params.painter));
  const m = p.mob;
  if (!m || !(painter instanceof AirlockPainter) || !m.isHolding(painter) || !door?.isType("/obj/machinery/door/airlock")) return;
  (door as Atom & { applyPaintjob(job: string, W: Item, user: Mob): void }).applyPaintjob(String(params.choice), painter, m);
});

registerType("/obj/item/inducer", Inducer);
registerType("/obj/item/toner", Toner);
registerType("/obj/item/airlock_painter", AirlockPainter);
