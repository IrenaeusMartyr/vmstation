// Engineering tools from the original that had no behaviour here yet:
//  - the inducer (game/objects/items/inducer.dm): charges the cell inside APCs, mechs, cyborgs and anything else
//    with one, a second at a time, from its own high capacity cell. Screwdriver opens the battery compartment
//  - the airlock painter (game/objects/items/airlock_painter.dm, airlock change_paintjob()): repaints an airlock
//    as any department's, using up toner
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Cell } from "../combat/weapons";
import { doSparks } from "../effects/effects";
import { registerUI } from "../ui";

const e = escapeHtml;

/** What the inducer needs from a power cell */
interface ChargeTarget {
  charge: number;
  maxcharge: number;
  give(amount: number): number;
}

/** get_cell(): the power cell inside something, if it has one. The APC keeps its cell as numbers */
export function cellOf(a: Atom): ChargeTarget | null {
  if (a instanceof Cell) return null; // a loose cell isn't "inside" anything
  const apc = a as Atom & { hasCell?: boolean; cellCharge?: number; cellMax?: number };
  if (a.isType("/obj/machinery/power/apc")) {
    if (!apc.hasCell) return null;
    return {
      get charge() { return apc.cellCharge ?? 0; },
      get maxcharge() { return apc.cellMax ?? 0; },
      give(n: number) {
        const got = Math.min(n, (apc.cellMax ?? 0) - (apc.cellCharge ?? 0));
        apc.cellCharge = (apc.cellCharge ?? 0) + got;
        return got;
      },
    };
  }
  const c = (a as Atom & { cell?: unknown }).cell;
  return c instanceof Cell ? c : null;
}

export class Inducer extends Item {
  override type = "/obj/item/inducer";
  powertransfer = 1000;
  opened = false;
  cell: Cell | null = null;
  recharging = false;

  override initialize() {
    super.initialize();
    const ct = resolvedVars(this.type).cellType as { $type?: string } | string | undefined;
    const path = typeof ct === "string" ? ct : ct?.$type ?? "/obj/item/stock_parts/cell/high";
    if (!this.cell && path) this.cell = world.spawn<Cell>(path, this);
    this.updateIcon();
  }
  override buildOverlays() {
    if (!this.opened) return [];
    return [{ icon: this.icon, state: this.cell ? "inducer-bat" : "inducer-nobat" }];
  }
  /** induce(): move up to powertransfer from our cell into theirs */
  induce(target: ChargeTarget) {
    if (!this.cell) return;
    const moved = target.give(Math.min(this.cell.charge, this.powertransfer));
    this.cell.use(moved);
  }
  cantBeUsed(user: Mob) {
    if (!user.isType("/mob/living/carbon/human") && !user.isType("/mob/living/silicon")) return user.toChat(`<span class='warning'>You don't have the dexterity to use ${e(this.name)}!</span>`), true;
    if (!this.cell) return user.toChat(`<span class='warning'>${e(this.name)} doesn't have a power cell installed!</span>`), true;
    if (!this.cell.charge) return user.toChat(`<span class='warning'>${e(this.name)}'s battery is dead!</span>`), true;
    return false;
  }
  /** recharge(): a second per pulse until it's full, our battery's flat or they move */
  async recharge(target: Atom, user: Mob): Promise<boolean> {
    if (!target.isTurf() && user.loc === target) return false;
    if (this.recharging) return true;
    if (target.isType("/obj/item/gun/energy")) {
      user.toChat("Error unable to interface with device");
      return false;
    }
    const c = cellOf(target);
    if (!c) return false;
    if (c.charge >= c.maxcharge) {
      user.toChat(`<span class='notice'>${e(target.name)} is fully charged!</span>`);
      return true;
    }
    this.recharging = true;
    user.visibleMessage(`${e(user.name)} starts recharging ${e(target.name)} with ${e(this.name)}.`, `<span class='notice'>You start recharging ${e(target.name)} with ${e(this.name)}.</span>`);
    let any = false;
    while (c.charge < c.maxcharge) {
      if (!(await user.doAfter(10, user)) || !this.cell?.charge) break;
      any = true;
      this.induce(c);
      doSparks(1, target);
      target.updateIcon();
    }
    if (any) user.visibleMessage(`${e(user.name)} recharged ${e(target.name)}!`, `<span class='notice'>You recharged ${e(target.name)}!</span>`);
    this.recharging = false;
    return true;
  }
  /** used on a machine, a mech, a borg, a light: anything with a cell */
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || user.intent === Intent.Harm || target === this) return;
    if (!cellOf(target)) return;
    if (this.cantBeUsed(user)) return;
    void this.recharge(target, user);
  }
  async screwdriverAct(user: Mob, tool: Item) {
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
    return super.attackBy(item, user);
  }
  override attackSelf(user: Mob) {
    if (!this.opened || !this.cell) return;
    user.visibleMessage(`${e(user.name)} removes ${e(this.cell.name)} from ${e(this.name)}!`, `<span class='notice'>You remove ${e(this.cell.name)}.</span>`);
    const c = this.cell;
    this.cell = null;
    c.forceMove(user.getTurf());
    user.putInHands(c);
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.cell ? `<span class='notice'>Its display shows: ${Math.round(this.cell.charge)} W.</span>` : "<span class='notice'>Its display is dark.</span>");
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
const PAINTJOBS: Record<string, [string, string]> = {
  Standard: ["icons/obj/doors/airlocks/station/public", "icons/obj/doors/airlocks/station/overlays"],
  Public: ["icons/obj/doors/airlocks/station2/glass", "icons/obj/doors/airlocks/station2/overlays"],
  Engineering: ["icons/obj/doors/airlocks/station/engineering", "icons/obj/doors/airlocks/station/overlays"],
  Atmospherics: ["icons/obj/doors/airlocks/station/atmos", "icons/obj/doors/airlocks/station/overlays"],
  Security: ["icons/obj/doors/airlocks/station/security", "icons/obj/doors/airlocks/station/overlays"],
  Command: ["icons/obj/doors/airlocks/station/command", "icons/obj/doors/airlocks/station/overlays"],
  Medical: ["icons/obj/doors/airlocks/station/medical", "icons/obj/doors/airlocks/station/overlays"],
  Research: ["icons/obj/doors/airlocks/station/research", "icons/obj/doors/airlocks/station/overlays"],
  Freezer: ["icons/obj/doors/airlocks/station/freezer", "icons/obj/doors/airlocks/station/overlays"],
  Science: ["icons/obj/doors/airlocks/station/science", "icons/obj/doors/airlocks/station/overlays"],
  Virology: ["icons/obj/doors/airlocks/station/virology", "icons/obj/doors/airlocks/station/overlays"],
  Mining: ["icons/obj/doors/airlocks/station/mining", "icons/obj/doors/airlocks/station/overlays"],
  Maintenance: ["icons/obj/doors/airlocks/station/maintenance", "icons/obj/doors/airlocks/station/overlays"],
  External: ["icons/obj/doors/airlocks/external/external", "icons/obj/doors/airlocks/external/overlays"],
  "External Maintenance": ["icons/obj/doors/airlocks/station/maintenanceexternal", "icons/obj/doors/airlocks/station/overlays"],
};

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

// airlock/attackby(): the painter asks for a paintjob
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof AirlockPainter) || !target.isType("/obj/machinery/door/airlock")) return;
  out.handled = true;
  if (!item.canUse(user)) return;
  const glass = String((target as Atom & { airlockMaterial?: string }).airlockMaterial ?? "") === "glass";
  const options = Object.keys(PAINTJOBS).filter((k) => !(glass && k === "Freezer")).map((k) => ({ id: k, name: k }));
  user.client?.openWindow({ id: `picker:paintjob${target.id}`, kind: "picker", title: "Please select a paintjob for this airlock.", width: 300, height: 420, data: { ui: "paintjob", action: "pick", arg: "choice", extra: { door: target.id, painter: item.id }, options } });
});
registerUI("paintjob", (p, _action, params) => {
  const door = world.get(Number(params.door)) as (Atom & { overlaysFile: string }) | null;
  const painter = world.get(Number(params.painter));
  const job = PAINTJOBS[String(params.choice)];
  const m = p.mob;
  if (!door || !m || !job || !(painter instanceof AirlockPainter) || !m.holds(painter) || !m.adjacent(door)) return;
  if (!painter.usePaint(m)) return;
  door.icon = job[0];
  door.overlaysFile = job[1];
  door.updateIcon();
});

registerType("/obj/item/inducer", Inducer);
registerType("/obj/item/toner", Toner);
registerType("/obj/item/airlock_painter", AirlockPainter);
