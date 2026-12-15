// The weapon recharger and the cell charger. Ported from game/machinery/recharger.dm and cell_charger.dm
import type { Overlay } from "@vmstation/shared";
import { escapeHtml } from "../../engine/atom";
import { distance } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { AmmoCasing, EnergyGun, StunBaton } from "../combat/weapons";
import { RechargeMagazine } from "../combat/guns_misc";
import { addFingerprint } from "../forensics";
import { Cell } from "../power/cell";
import { partRating } from "./construction";
import { ACTIVE_POWER_USE, BROKEN, IDLE_POWER_USE, Machinery, NOPOWER } from "./machinery";

const e = escapeHtml;
const CAPACITOR = "/obj/item/stock_parts/capacitor";
/** Whether someone is next to a machine, or a ghost looking at it */
const canRead = (user: Mob, M: Machinery) => distance(user, M) <= 1 || user.isType("/mob/dead/observer");

/** /obj/machinery/recharger: a charging dock for energy based weaponry */
export class Recharger extends Machinery {
  override type = "/obj/machinery/recharger";
  charging: Item | null = null;
  rechargeCoeff = 1;
  /** Whether the last cycle drew power, and whether the item was only just put in */
  private usingPower = false;
  private scanning = false;

  /** allowed_devices */
  static readonly allowedDevices = ["/obj/item/gun/energy", "/obj/item/melee/baton", "/obj/item/ammo_box/magazine/recharge", "/obj/item/modular_computer"];

  refreshParts() {
    this.rechargeCoeff = partRating(this, CAPACITOR) || 1;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (!canRead(user, this) && !user.isType("/mob/living/silicon")) {
      out.push(`<span class='warning'>You're too far away to examine ${e(this.name)}'s contents and display!</span>`);
      return out;
    }
    if (this.charging) out.push(`<span class='notice'>The ${e(this.name)} contains:</span>\n<span class='notice'>- ${e(this.charging.aName().replace(/^a/, "A"))}.</span>`);
    if (!(this.stat & (NOPOWER | BROKEN))) {
      out.push("<span class='notice'>The status display reads:</span>", `<span class='notice'>- Recharging <b>${this.rechargeCoeff * 10}%</b> cell charge per cycle.</span>`);
      const C = this.charging?.getCell();
      if (C) out.push(`<span class='notice'>- The ${e(this.charging!.name)}'s cell is at <b>${Math.round(C.percent() * 100) / 100}%</b>.</span>`);
    }
    return out;
  }

  private setCharging(item: Item | null) {
    this.charging = item;
    this.usePower = item ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    this.refresh(false, !!item);
  }

  override attackBy(G: Item, user: Mob, params?: Record<string, unknown>) {
    if (G.toolBehaviour === "wrench") {
      if (this.charging) return user.toChat("<span class='notice'>Remove the charging item first!</span>"), true;
      this.setAnchored(!this.anchored);
      this.powerChange();
      user.toChat(`<span class='notice'>You ${this.anchored ? "attached" : "detached"} ${e(this.name)}.</span>`);
      G.playToolSound(this);
      this.updateIcon();
      return true;
    }
    if (Recharger.allowedDevices.some((t) => G.isType(t))) {
      if (!this.anchored) return user.toChat(`<span class='notice'>${e(this.name)} isn't connected to anything!</span>`), true;
      if (this.charging || this.panelOpen) return true;
      // Not in space, and only where the area has proper power
      if (!this.getTurf()?.area.powerEquip) return user.toChat(`<span class='notice'>${e(this.name)} blinks red as you try to insert ${e(G.name)}.</span>`), true;
      if (G instanceof EnergyGun && !G.canCharge) return user.toChat("<span class='notice'>Your gun has no external power connector.</span>"), true;
      if (user.transferItemTo(G, this)) this.setCharging(G);
      return true;
    }
    if (this.anchored && !this.charging) {
      if (this.defaultDeconstructionScrewdriver(user, "rechargeropen", "recharger0", G)) return true;
      if (this.defaultDeconstructionCrowbar(user, G)) return true;
    }
    return super.attackBy(G, user, params);
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    addFingerprint(this, user);
    const item = this.charging;
    if (!item) return false;
    item.updateIcon();
    item.forceMove(this.getTurf());
    user.putInHands(item);
    this.setCharging(null);
    return true;
  }
  override attackAI() {
    return false;
  }
  override attackTk() {
    const item = this.charging;
    if (!item) return;
    item.updateIcon();
    item.forceMove(this.getTurf());
    this.setCharging(null);
  }

  override process(seconds: number): unknown {
    super.process(seconds);
    const item = this.charging;
    if (this.stat & (NOPOWER | BROKEN) || !this.anchored || !item) return undefined;
    let usingPower = false;
    const C = item.getCell();
    if (C) {
      if (C.charge < C.maxcharge) {
        C.give(C.chargerate * this.rechargeCoeff);
        this.usePowerOnce(250 * this.rechargeCoeff);
        usingPower = true;
      }
      this.refresh(usingPower);
    }
    if (item instanceof RechargeMagazine) {
      if (item.storedAmmo.length < item.maxAmmo && item.ammoType) {
        item.storedAmmo.push(world.spawn<AmmoCasing>(item.ammoType, item));
        this.usePowerOnce(200 * this.rechargeCoeff);
        usingPower = true;
      }
      this.refresh(usingPower);
    }
    return undefined;
  }

  override handleAtomDel(A: Parameters<Machinery["handleAtomDel"]>[0]) {
    super.handleAtomDel(A);
    if (A === this.charging) this.setCharging(null);
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (this.stat & (NOPOWER | BROKEN) || !this.anchored) return;
    if (this.charging instanceof EnergyGun) this.charging.cell?.empAct(severity);
    else if (this.charging instanceof StunBaton && this.charging.cell) this.charging.cell.charge = 0;
  }

  /** update_icon(using_power, scan) */
  private refresh(usingPower: boolean, scanning = false) {
    this.usingPower = usingPower;
    this.scanning = scanning;
    this.updateIcon();
  }
  override updateIconState() {
    if (this.stat & (NOPOWER | BROKEN) || !this.anchored || this.scanning) this.iconState = "rechargeroff";
    else if (this.panelOpen) this.iconState = "rechargeropen";
    else if (this.charging) this.iconState = this.usingPower ? "recharger1" : "recharger2";
    else this.iconState = "recharger0";
  }
}

/** /obj/machinery/cell_charger: it charges power cells */
export class CellCharger extends Machinery {
  override type = "/obj/machinery/cell_charger";
  charging: Cell | null = null;
  chargeRate = 500;

  refreshParts() {
    this.chargeRate = 500 * (partRating(this, CAPACITOR) || 1);
  }

  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    const C = this.charging;
    if (!C) return out;
    out.push({ icon: C.icon, state: C.iconState }, { icon: this.icon, state: "ccharger-on" });
    if (!(this.stat & (BROKEN | NOPOWER))) out.push({ icon: this.icon, state: `ccharger-o${Math.floor((C.percent() * 4) / 100)}` });
    return out;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`There's ${this.charging ? "a" : "no"} cell in the charger.`);
    if (this.charging) out.push(`Current charge: ${Math.round(this.charging.percent())}%.`);
    if (canRead(user, this)) out.push(`<span class='notice'>The status display reads: Charge rate at <b>${this.chargeRate}J</b> per cycle.</span>`);
    return out;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W instanceof Cell && !this.panelOpen) {
      const refuse = (why: string) => (user.toChat(`<span class='warning'>${why}</span>`), true);
      if (this.stat & BROKEN) return refuse(`${e(this.name)} is broken!`);
      if (!this.anchored) return refuse(`${e(this.name)} isn't attached to the ground!`);
      if (this.charging) return refuse("There is already a cell in the charger!");
      // There's no APC in this area, don't try to cheat power!
      if (!this.getTurf()?.area.powerEquip) return refuse(`${e(this.name)} blinks red as you try to insert the cell!`);
      if (!user.transferItemTo(W, this)) return true;
      this.charging = W;
      user.visibleMessage(`${e(user.name)} inserts a cell into ${e(this.name)}.`, `<span class='notice'>You insert a cell into ${e(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    if (!this.charging && this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, W)) return true;
    if (this.defaultDeconstructionCrowbar(user, W)) return true;
    if (!this.charging && W.toolBehaviour === "wrench") return void this.defaultUnfastenWrench(user, W), true;
    return super.attackBy(W, user, params);
  }

  /** deconstruct(): the cell is left behind */
  onDeconstruction() {
    this.charging?.forceMove(this.getTurf());
    this.charging = null;
  }
  override destroy() {
    this.charging?.qdel();
    this.charging = null;
    super.destroy();
  }

  /** removecell() */
  private removeCell() {
    this.charging?.updateIcon();
    this.charging = null;
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    const C = this.charging;
    if (!C) return false;
    user.putInHands(C);
    addFingerprint(C, user);
    user.visibleMessage(`${e(user.name)} removes ${e(C.name)} from ${e(this.name)}.`, `<span class='notice'>You remove ${e(C.name)} from ${e(this.name)}.</span>`);
    this.removeCell();
    return true;
  }
  override attackTk(user: Mob) {
    const C = this.charging;
    if (!C) return;
    C.forceMove(this.loc);
    user.toChat(`<span class='notice'>You telekinetically remove ${e(C.name)} from ${e(this.name)}.</span>`);
    this.removeCell();
  }
  override attackAI() {
    return false;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (!(this.stat & (BROKEN | NOPOWER))) this.charging?.empAct(severity);
  }

  override process(seconds: number): unknown {
    super.process(seconds);
    const C = this.charging;
    if (!C || !this.anchored || this.stat & (BROKEN | NOPOWER) || C.percent() >= 100) return undefined;
    this.usePowerOnce(this.chargeRate);
    C.give(this.chargeRate);
    this.updateIcon();
    return undefined;
  }
}

registerType("/obj/machinery/recharger", Recharger);
registerType("/obj/machinery/cell_charger", CellCharger);
