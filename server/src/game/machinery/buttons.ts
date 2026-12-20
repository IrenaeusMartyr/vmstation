// Buttons and the controllers inside them: game/machinery/buttons.dm, modules/assembly/doorcontrol.dm and the ticket
// machine's from modules/paperwork/ticketmachine.dm. A button pulses whatever assembly it holds; a screwdriver opens it
// to swap that and the access electronics, and the empty frame unwrenches from the wall
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, NOBLUDGEON, type Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { pathOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { transferFingerprints } from "../forensics";
import { Assembly } from "../items/assembly";
import { wallmountOffset } from "../objects/wallframes";
import { WIRE_BOLTS } from "../wires";
import { Airlock } from "./airlock";
import { AirlockElectronics } from "./door_assembly";
import { MACHINE_ELECTRIFIED_PERMANENT, MACHINE_NOT_ELECTRIFIED, PodDoor } from "./doors";
import { BROKEN, Machinery, NOPOWER } from "./machinery";
import { TicketMachine } from "./service_machines";
import { BodyContainer, Flasher, Igniter, MassDriver, Sparker } from "./station";

type Id = string | number | null;

/** /obj/item/assembly/control: opens and closes the blast doors on its channel */
export class DoorController extends Assembly {
  override type = "/obj/item/assembly/control";
  override attachable = true;
  mapId: Id = null;
  /** Whether doors left half open all go the same way */
  syncDoors = true;
  protected cooldown = false;
  /** usr: whoever pressed the button it's in */
  presser: Mob | null = null;

  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.mapId) out.push(`<span class='notice'>Its channel ID is '${e(String(this.mapId))}'.</span>`);
    return out;
  }
  override activate(): boolean {
    if (this.cooldown) return false;
    this.cooldown = true;
    this.operate();
    return true;
  }
  protected ready(delay: number) {
    this.addTimer(() => (this.cooldown = false), delay);
  }
  /** Everything of a kind on its channel */
  protected onChannel<T extends Obj & { mapId: Id }>(kind: abstract new (...args: never[]) => T): T[] {
    return [...world.instancesOf(kind)].filter((M) => M.mapId === this.mapId || (M.mapId !== null && String(M.mapId) === String(this.mapId)));
  }
  protected operate() {
    let opening: boolean | null = null;
    for (const M of this.onChannel(PodDoor)) {
      if (opening === null || !this.syncDoors) opening = M.density;
      void (opening ? M.open() : M.close());
    }
    this.ready(1000);
  }
}

/** What an airlock controller does to its airlocks */
enum AirlockFunction {
  Open = 1,
  IdScan = 2,
  Bolts = 4,
  Shock = 8,
  Safe = 16,
}

/** /obj/item/assembly/control/airlock */
export class AirlockController extends DoorController {
  override type = "/obj/item/assembly/control/airlock";
  override mapId: Id = "badmin";
  specialfunctions: number = AirlockFunction.Open;

  protected override operate() {
    const does = (f: AirlockFunction) => !!(this.specialfunctions & f);
    const doors = [...world.instancesOf(Airlock)].filter((D) => String(D.idTag || "") === String(this.mapId ?? ""));
    const closing = doors.some((D) => !D.density);
    for (const D of doors) {
      if (does(AirlockFunction.IdScan)) D.aiDisabledIdScanner = !D.aiDisabledIdScanner;
      if (does(AirlockFunction.Bolts) && !D.wires?.isCut(WIRE_BOLTS) && D.hasPower()) {
        D.locked = !D.locked;
        D.updateIcon();
      }
      // An electrified door stays electrified, for good; an unelectrified one is set unelectrified
      if (does(AirlockFunction.Shock)) D.setElectrified(D.secondsElectrified ? MACHINE_ELECTRIFIED_PERMANENT : MACHINE_NOT_ELECTRIFIED, this.presser);
      if (does(AirlockFunction.Safe)) D.safe = !D.safe;
    }
    if (does(AirlockFunction.Open)) for (const D of doors) void (closing ? D.close() : D.open());
    this.ready(1000);
  }
}

/** /obj/item/assembly/control/massdriver: the blast doors open, it fires, and six seconds later they close */
export class MassDriverController extends DoorController {
  override type = "/obj/item/assembly/control/massdriver";
  protected override operate() {
    for (const M of this.onChannel(PodDoor)) void M.open();
    this.addTimer(() => {
      for (const M of this.onChannel(MassDriver)) M.drive();
    }, 1000);
    this.addTimer(() => {
      for (const M of this.onChannel(PodDoor)) void M.close();
    }, 7000);
    this.ready(8000);
  }
}

/** /obj/item/assembly/control/igniter */
export class IgnitionController extends DoorController {
  override type = "/obj/item/assembly/control/igniter";
  protected override operate() {
    for (const M of this.onChannel(Sparker)) M.ignite();
    for (const M of this.onChannel(Igniter)) M.toggle();
    this.ready(3000);
  }
}

/** /obj/item/assembly/control/flasher */
export class FlasherController extends DoorController {
  override type = "/obj/item/assembly/control/flasher";
  protected override operate() {
    for (const M of this.onChannel(Flasher)) M.flash();
    this.ready(5000);
  }
}

/** /obj/item/assembly/control/crematorium */
export class CrematoriumController extends DoorController {
  override type = "/obj/item/assembly/control/crematorium";
  protected override operate() {
    for (const C of this.onChannel(BodyContainer)) C.cremate(this.presser);
    this.ready(5000);
  }
}

/** /obj/item/assembly/control/ticket_machine: calls the next customer */
export class TicketController extends DoorController {
  override type = "/obj/item/assembly/control/ticket_machine";
  linked: TicketMachine | null = null;
  protected override operate() {
    if (this.linked?.destroyed) this.linked = null;
    this.linked ??= this.mapId === null ? null : (this.onChannel(TicketMachine)[0] ?? null);
    this.linked?.increment();
    this.ready(1000);
  }
}

/** /obj/machinery/button */
export class Button extends Machinery {
  override type = "/obj/machinery/button";
  skin = "doorctrl";
  device: Assembly | null = null;
  board: AirlockElectronics | null = null;
  deviceType: unknown = null;
  /** Initialize(mapload, ndir, built): built from a wall frame, with its panel open and nothing in it */
  building = false;

  override initialize() {
    super.initialize();
    if (this.building) {
      [this.pixelX, this.pixelY] = wallmountOffset(this.dir, 24);
      this.panelOpen = true;
    }
    const type = pathOf(this.deviceType);
    if (!this.building && !this.device && type) this.device = world.spawn<Assembly>(type, this);
    if (this.reqAccess?.length || this.reqOneAccess?.length) {
      this.board = world.spawn<AirlockElectronics>("/obj/item/electronics/airlock", this);
      this.board.oneAccess = this.reqAccess?.length ? 0 : 1;
      this.board.accesses = [...((this.reqAccess?.length ? this.reqAccess : this.reqOneAccess) ?? [])];
    }
    if (!this.building) this.setupDevice();
    this.updateIcon();
  }
  override destroy() {
    this.device?.qdel();
    this.board?.qdel();
    this.device = this.board = null;
    super.destroy();
  }
  /** setup_device(): the controller in it works the button's channel */
  protected setupDevice() {
    if (this.mapId && this.device instanceof DoorController) this.device.mapId = this.mapId;
  }
  /** connect_to_shuttle(): the channel gets the shuttle's number on it */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    if (!this.mapId || !(this.device instanceof DoorController)) return;
    this.mapId = this.device.mapId = `${idnum}${this.mapId}`;
  }

  override updateIconState() {
    this.iconState = this.panelOpen ? "button-open" : this.stat & (NOPOWER | BROKEN) ? `${this.skin}-p` : this.skin;
  }
  override buildOverlays(): Overlay[] {
    const out: Overlay[] = [];
    if (!this.panelOpen) return out;
    if (this.device) out.push({ icon: this.icon, state: "button-device" });
    if (this.board) out.push({ icon: this.icon, state: "button-board" });
    return out;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (W.isTool("screwdriver")) {
      if (this.panelOpen || this.allowed(user)) {
        this.defaultDeconstructionScrewdriver(user, "button-open", this.skin, W);
        this.updateIcon();
      } else this.refuse(user, "Maintenance Access Denied");
      return true;
    }
    if (this.panelOpen) {
      if (!this.device && W instanceof Assembly) this.device = this.fit(W, user);
      else if (!this.board && W instanceof AirlockElectronics) {
        this.board = this.fit(W, user);
        if (this.board?.oneAccess) this.reqOneAccess = this.board.accesses;
        else if (this.board) this.reqAccess = this.board.accesses;
      } else if (!this.device && !this.board && W.isTool("wrench")) return this.unsecure(W, user);
      this.updateIcon();
      return true;
    }
    if (user.intent !== Intent.Harm && !(W.itemFlags & NOBLUDGEON)) return this.attackHand(user);
    return super.attackBy(W, user, params);
  }
  /** Something put into the open frame; null if it won't leave their hand */
  private fit<T extends Item>(W: T, user: Mob): T | null {
    if (!user.transferItemTo(W, this)) {
      user.toChat(`<span class='warning'>${e(W.name)} is stuck to you!</span>`);
      return null;
    }
    user.toChat(`<span class='notice'>You add ${e(W.name)} to the button.</span>`);
    return W;
  }
  private async unsecure(W: Item, user: Mob): Promise<boolean> {
    user.toChat("<span class='notice'>You start unsecuring the button frame...</span>");
    W.playToolSound(this);
    if (!(await W.useTool(this, user, 4000))) return true;
    user.toChat("<span class='notice'>You unsecure the button frame.</span>");
    transferFingerprints(this, world.spawn("/obj/item/wallframe/button", this.getTurf()));
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    this.qdel();
    return true;
  }

  override emagAct(_user: Mob | null): boolean {
    if (this.emagged) return false;
    this.reqAccess = [];
    this.reqOneAccess = [];
    this.playSound("sparks", 100, true);
    this.emagged = true;
    return true;
  }
  override attackAI(user: Mob): boolean {
    return this.panelOpen ? true : this.attackHand(user);
  }
  override attackRobot(user: Mob): boolean {
    return this.attackAI(user);
  }

  private refuse(user: Mob, why: string) {
    user.toChat(`<span class='danger'>${why}</span>`);
    this.flick(`${this.skin}-denied`);
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (this.panelOpen) {
      this.emptyFrame(user);
      return true;
    }
    if (this.stat & (NOPOWER | BROKEN)) return true;
    if (this.device && this.device.nextActivate > world.time) return true;
    if (!this.allowed(user)) {
      this.refuse(user, "Access Denied");
      return true;
    }
    this.usePowerOnce(5);
    this.iconState = `${this.skin}1`;
    if (this.device) {
      if (this.device instanceof DoorController) this.device.presser = user;
      log(LogCategory.Game, `${user.userkey} pressed ${this.name} (${this.mapId}) at (${this.x},${this.y},${this.z})`);
      this.device.pulsed();
    }
    this.addTimer(() => this.updateIcon(), 1500);
    return true;
  }
  /** A hand in the open frame: the electronics come out, or with none, the front panel changes */
  private emptyFrame(user: Mob) {
    if (!this.device && !this.board) {
      this.skin = this.skin === "doorctrl" ? "launcher" : "doorctrl";
      user.toChat("<span class='notice'>You change the button frame's front panel.</span>");
      return;
    }
    for (const I of [this.device, this.board]) I?.forceMove(this.getTurf());
    if (this.board) {
      this.reqAccess = [];
      this.reqOneAccess = [];
    }
    this.device = this.board = null;
    this.updateIcon();
    user.toChat("<span class='notice'>You remove electronics from the button frame.</span>");
  }
}

/** /obj/machinery/button/door */
export class DoorButton extends Button {
  override type = "/obj/machinery/button/door";
  /** Works airlocks rather than blast doors, and how */
  normaldoorcontrol = 0;
  specialfunctions: number = AirlockFunction.Open;
  syncDoors = true;

  protected override setupDevice() {
    if (!this.device) {
      if (this.normaldoorcontrol) this.device = world.spawn<AirlockController>("/obj/item/assembly/control/airlock", this, { specialfunctions: this.specialfunctions });
      else this.device = world.spawn<DoorController>("/obj/item/assembly/control", this, { syncDoors: this.syncDoors });
    }
    super.setupDevice();
  }
}

/** /obj/machinery/button/ticket_machine: linked to another machine with a multitool holding it */
export class TicketButton extends Button {
  override type = "/obj/machinery/button/ticket_machine";
  override multitoolAct(user: Mob, I: Item): boolean {
    const buffer = (I as Item & { buffer?: Atom | null }).buffer;
    if ((buffer && !(buffer instanceof TicketMachine)) || !(this.device instanceof TicketController)) return false;
    this.device.linked = (buffer as TicketMachine | null | undefined) ?? null;
    this.mapId = this.device.mapId = null;
    user.toChat(`<span class='warning'>You've linked ${e(this.name)} to ${e(this.device.linked?.name ?? "")}.</span>`);
    return true;
  }
}

registerType("/obj/item/assembly/control", DoorController);
registerType("/obj/item/assembly/control/airlock", AirlockController);
registerType("/obj/item/assembly/control/massdriver", MassDriverController);
registerType("/obj/item/assembly/control/igniter", IgnitionController);
registerType("/obj/item/assembly/control/flasher", FlasherController);
registerType("/obj/item/assembly/control/crematorium", CrematoriumController);
registerType("/obj/item/assembly/control/ticket_machine", TicketController);
registerType("/obj/machinery/button", Button);
registerType("/obj/machinery/button/door", DoorButton);
registerType("/obj/machinery/button/ticket_machine", TicketButton);
