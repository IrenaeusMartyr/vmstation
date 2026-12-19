// The cyborg recharging station (machinery/rechargestation.dm): charges and resupplies whoever is shut inside, cyborgs
// and ethereals alike, and repairs cyborgs with better parts
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { distance, type Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { addFingerprint } from "../forensics";
import type { Cell } from "../power/cell";
import { componentParts, partRating } from "./construction";
import { ACTIVE_POWER_USE, BROKEN, IDLE_POWER_USE, Machinery, NOPOWER } from "./machinery";

const MANIPULATOR = "/obj/item/stock_parts/manipulator";

export class RechargeStation extends Machinery {
  override type = "/obj/machinery/recharge_station";
  override stateOpen = true;
  override occupantTypecache = ["/mob/living/silicon/robot", "/mob/living/carbon/human"];
  rechargeSpeed = 0;
  repairs = 0;

  override initialize() {
    super.initialize();
    this.updateIcon();
  }

  refreshParts() {
    const parts = componentParts(this);
    this.rechargeSpeed = partRating(this, "/obj/item/stock_parts/capacitor") * 100;
    this.repairs = partRating(this, MANIPULATOR) - parts.filter((P) => P.isType(MANIPULATOR)).length;
    for (const C of parts) if (C.isType("/obj/item/stock_parts/cell")) this.rechargeSpeed *= (C as Cell).maxcharge / 10000;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (distance(user, this) > 1 && !user.isType("/mob/dead/observer")) return out;
    out.push(`<span class='notice'>The status display reads: Recharging <b>${this.rechargeSpeed}J</b> per cycle.</span>`);
    if (this.repairs) out.push(`<span class='notice'>${escapeHtml(this.name)} has been upgraded to support automatic repairs.</span>`);
    return out;
  }

  override process(): unknown {
    if (this.isOperational() && this.occupant) world.events.emit("borgChargerOccupant", this.occupant, this.rechargeSpeed, this.repairs);
    return undefined;
  }

  /** relaymove(): anyone inside who tries to leave opens it */
  relaymove(user: Mob) {
    if (!user.stat) this.openMachine();
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (this.stat & (BROKEN | NOPOWER)) return;
    this.occupant?.empAct(severity);
    this.openMachine();
  }

  override attackBy(P: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.stateOpen && this.defaultDeconstructionScrewdriver(user, "borgdecon2", "borgcharger0", P)) return true;
    if (this.defaultPryOpen(user, P) || this.defaultDeconstructionCrowbar(user, P)) return true;
    return super.attackBy(P, user, params);
  }
  /** Only an open one has its hatch within reach */
  override screwdriverAct() {
    return false;
  }

  /** interact() */
  override attackHand(user: Mob) {
    if (!this.canInteract(user)) return false;
    if (this.stateOpen) this.closeMachine();
    else this.openMachine();
    return true;
  }
  override openMachine(drop = true) {
    super.openMachine(drop);
    this.usePower = IDLE_POWER_USE;
  }
  override closeMachine(target: Movable | null = null) {
    super.closeMachine(target);
    if (!this.occupant) return;
    this.usePower = ACTIVE_POWER_USE; // It always tries to charge, even if it can't.
    addFingerprint(this, this.occupant as Mob);
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  override updateIconState() {
    if (!this.isOperational()) this.iconState = this.stateOpen ? "borgcharger-u0" : "borgcharger-u1";
    else if (this.panelOpen) this.iconState = "borgdecon2";
    else if (this.stateOpen) this.iconState = "borgcharger0";
    else this.iconState = this.occupant ? "borgcharger1" : "borgcharger2";
  }
  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    this.updateIcon();
  }
}

registerType("/obj/machinery/recharge_station", RechargeStation);
