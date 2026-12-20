// Airlock cycling. Ported from game/machinery/embedded_controller/access_controller.dm: an access console runs a
// pair of airlocks (virology's, for instance) so only one is ever open, and access buttons beside each door ask it
// to cycle you through. Doors are bolted shut when closed and unbolted to open. An emag strips the access checks
import { world } from "../../engine/world";

import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER } from "./machinery";
import { Airlock } from "./airlock";
import { openUI, updateUIs, type UIHost } from "../ui";

const link = (label: string, act: string) => `<a href='#' data-act='${act}'>${label}</a>`;
const CLOSING = 1, OPENING = 2, CYCLE = 3, CYCLE_EXTERIOR = 4, CYCLE_INTERIOR = 5;
const airlockTagged = (tag: string) => (tag ? ([...world.instancesOf(Airlock)].find((a) => a.idTag === tag) as Airlock | undefined) ?? null : null);

export class DoorButtons extends Machinery {
  override type = "/obj/machinery/doorButtons";
  idSelf = "";
  override attackBy(_item: Item, user: Mob) {
    return this.attackHand(user);
  }
  lateInitialize() {
    this.findObjsByTag();
  }
  findObjsByTag() {}
  /** removeMe(): an airlock is gone, and shouldn't be held on to */
  removeMe(_airlock: Airlock) {}
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    this.reqAccess = [];
    this.reqOneAccess = [];
    this.playSound("sparks", 100, true);
    user?.toChat("<span class='warning'>You short out the access controller.</span>");
    return true;
  }
}

export class AccessButton extends DoorButtons {
  override type = "/obj/machinery/doorButtons/access_button";
  idDoor = "";
  door: Airlock | null = null;
  controller: AirlockController | null = null;
  busy = false;
  override findObjsByTag() {
    this.controller = ([...world.instancesOf(AirlockController)].find((a) => a.idSelf === this.idSelf) as AirlockController | undefined) ?? null;
    this.door = airlockTagged(this.idDoor);
  }
  override removeMe(airlock: Airlock) {
    if (airlock === this.door) this.door = null;
  }
  override attackHand(user: Mob) {
    if (this.busy) return true;
    if (!this.allowed(user)) return user.toChat("<span class='warning'>Access denied.</span>"), true;
    if (!this.controller || !this.door) this.findObjsByTag();
    const c = this.controller;
    const d = this.door;
    if (!c || c.busy || !d || c.stat & NOPOWER) return true;
    this.busy = true;
    this.updateIcon();
    if (d.density) {
      if (!c.exterior || !c.interior || (c.exterior.density && c.interior.density)) c.onlyOpen(d);
      else void c.cycleClose(d);
    } else c.onlyClose(d);
    this.addTimer(() => {
      this.busy = false;
      this.updateIcon();
    }, 2000);
    return true;
  }
  override updateIconState() {
    this.iconState = this.stat & NOPOWER ? "access_button_off" : this.busy ? "access_button_cycle" : "access_button_standby";
  }
}

export class AirlockController extends DoorButtons implements UIHost {
  override type = "/obj/machinery/doorButtons/airlock_controller";
  idInterior = "";
  idExterior = "";
  interior: Airlock | null = null;
  exterior: Airlock | null = null;
  busy = 0;
  lostPower = false;
  uiKind = "browse";
  uiSize: [number, number] = [330, 200];
  override findObjsByTag() {
    this.interior = airlockTagged(this.idInterior);
    this.exterior = airlockTagged(this.idExterior);
  }
  override removeMe(airlock: Airlock) {
    if (airlock === this.interior) this.interior = null;
    else if (airlock === this.exterior) this.exterior = null;
  }
  override destroy() {
    for (const A of world.instancesOf(AccessButton)) if (A.controller === this) A.controller = null;
    super.destroy();
  }
  override attackHand(user: Mob) {
    if (!this.interior || !this.exterior) this.findObjsByTag();
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this);
  }
  uiData() {
    const state = (a: Airlock | null) => (!a ? "missing" : a.density ? (a.locked ? "closed and locked" : "closed") : "open");
    let dat = `<b>Exterior airlock:</b> ${state(this.exterior)}<br><b>Interior airlock:</b> ${state(this.interior)}<br><br>`;
    if (this.busy) dat += "<span class='average'>Cycling...</span>";
    else {
      dat += `${link("Cycle to exterior", "cycle_exterior")} ${link("Cycle to interior", "cycle_interior")}<br>`;
      dat += `${link("Open exterior", "open_exterior")} ${link("Close exterior", "close_exterior")}<br>`;
      dat += `${link("Open interior", "open_interior")} ${link("Close interior", "close_interior")}`;
    }
    return { html: dat };
  }
  uiAct(user: Mob, action: string) {
    if (this.busy) return false;
    if (!this.allowed(user)) return user.toChat("<span class='warning'>Access denied.</span>"), false;
    const which = action.endsWith("exterior") ? this.exterior : this.interior;
    if (action.startsWith("close")) this.onlyClose(which);
    else if (action.startsWith("cycle")) void this.cycleClose(which);
    else if (action.startsWith("open")) this.onlyOpen(which);
    else return false;
    return true;
  }
  onlyOpen(a: Airlock | null) {
    if (!a) return;
    this.busy = CLOSING;
    this.updateIcon();
    this.openDoor(a);
  }
  onlyClose(a: Airlock | null) {
    if (!a) return;
    this.busy = CLOSING;
    void this.closeDoor(a);
  }
  /** Shut and bolt it. Crushes whatever's in the way: it's a manual door after all */
  async closeDoor(a: Airlock) {
    if (a.density) {
      this.goIdle();
      return false;
    }
    this.updateIcon();
    a.safe = false;
    a.unbolt();
    if (await a.close()) {
      if (this.stat & NOPOWER || this.lostPower || a.destroyed) {
        this.goIdle(true);
        return false;
      }
      a.bolt();
      this.goIdle(true);
      return true;
    }
    this.goIdle(true);
    return false;
  }
  /** Shut the far door, then (in process) open this one */
  async cycleClose(a: Airlock | null) {
    if (!a || !this.exterior || !this.interior) return;
    if (this.exterior.density === this.interior.density || !a.density) return;
    this.busy = CYCLE;
    this.updateIcon();
    if (a === this.interior) {
      if (await this.closeDoor(this.exterior)) this.busy = CYCLE_INTERIOR;
    } else if (await this.closeDoor(this.interior)) this.busy = CYCLE_EXTERIOR;
  }
  cycleOpen(a: Airlock | null) {
    if (!a) return this.goIdle(true);
    const other = a === this.exterior ? this.interior : this.exterior;
    if (other && (!other.density || !other.locked)) return;
    if (this.busy !== OPENING) {
      this.busy = OPENING;
      this.openDoor(a);
    }
  }
  openDoor(a: Airlock) {
    if (this.exterior && this.interior && (!this.exterior.density || !this.interior.density)) return this.goIdle(true);
    a.unbolt();
    void this.doOpenDoor(a);
  }
  /** do_openDoor(): (stat | NOPOWER) is always true, so it bolts unless power was lost */
  async doOpenDoor(a: Airlock) {
    if (await a.open()) {
      if (!this.lostPower && !a.destroyed) a.bolt();
    }
    this.goIdle(true);
  }
  goIdle(update = false) {
    this.lostPower = false;
    this.busy = 0;
    if (update) this.updateIcon();
    updateUIs(this);
  }
  override process() {
    if (this.stat & NOPOWER) return;
    if (this.busy === CYCLE_EXTERIOR) this.cycleOpen(this.exterior);
    else if (this.busy === CYCLE_INTERIOR) this.cycleOpen(this.interior);
  }
  override updateIconState() {
    this.iconState = this.stat & NOPOWER ? "access_control_off" : this.busy || this.lostPower ? "access_control_process" : "access_control_standby";
  }
}

registerType("/obj/machinery/doorButtons", DoorButtons);
registerType("/obj/machinery/doorButtons/access_button", AccessButton);
registerType("/obj/machinery/doorButtons/airlock_controller", AirlockController);

world.events.on("airlockRemoved", (A: Airlock) => {
  for (const D of world.instancesOf(DoorButtons)) D.removeMe(A);
});
