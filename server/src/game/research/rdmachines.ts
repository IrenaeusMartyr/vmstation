// research/rdmachines.dm and wires/r_n_d.dm: every device that links into the R&D console. A screwdriver opens the
// panel (and unlinks it), a crowbar takes it apart, wire tools reach the wires through the open panel, and items go
// in through Insert_Item(). The wires: hack and disable toggle when pulsed and follow the cut, shock does nothing
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { initial } from "../../engine/typetree";
import { Machinery, BROKEN, NOPOWER } from "../machinery/machinery";
import { Wires, isWireTool, WIRE_HACK, WIRE_DISABLE, WIRE_SHOCK } from "../wires";
import { electrocuteMob } from "../power/power";
import { doSparks } from "../effects/effects";
import { prob } from "../util";

const REFILLABLE = 1 << 2;
const DRAINABLE = 1 << 3;

/** The R&D console, as its devices see it */
export interface RndConsoleLink {
  linkedDestroy: RndMachine | null;
  linkedLathe: RndMachine | null;
  linkedImprinter: RndMachine | null;
  updateUsrDialog(): void;
}

/** /datum/wires/rnd */
class RndWires extends Wires {
  override holderType = "/obj/machinery/rnd";
  override randomize = true;
  constructor(private readonly R: RndMachine) {
    super(R, [WIRE_HACK, WIRE_DISABLE, WIRE_SHOCK]);
    this.addDuds(5);
    this.setup();
  }
  override interactable() {
    return this.R.panelOpen;
  }
  override getStatus() {
    return [`The red light is ${this.R.disabled ? "off" : "on"}.`, `The blue light is ${this.R.hacked ? "off" : "on"}.`];
  }
  override onPulse(wire: string) {
    if (wire === WIRE_HACK) this.R.hacked = !this.R.hacked;
    else if (wire === WIRE_DISABLE) this.R.disabled = !this.R.disabled;
  }
  override onCut(wire: string, mend: boolean) {
    if (wire === WIRE_HACK) this.R.hacked = !mend;
    else if (wire === WIRE_DISABLE) this.R.disabled = !mend;
  }
}

/** /obj/machinery/rnd */
export class RndMachine extends Machinery {
  override type = "/obj/machinery/rnd";
  busy = false;
  hacked = false;
  /** allow console link. */
  consoleLink = true;
  requiresConsole = true;
  disabled = false;
  linkedConsole: RndConsoleLink | null = null;
  /** the item loaded inside the machine (currently only used by experimentor and destructive analyzer) */
  loadedItem: Item | null = null;
  wires: Wires | null = null;
  /** reagents.flags: production machines are open containers */
  reagentFlags = 0;

  resetBusy() {
    this.busy = false;
  }

  override initialize() {
    super.initialize();
    this.wires = new RndWires(this);
  }
  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    super.destroy();
  }

  shock(user: Mob, prb: number) {
    if (this.stat & (BROKEN | NOPOWER)) return false; // unpowered, no shock
    if (!prob(prb)) return false;
    doSparks(5, this);
    return !!electrocuteMob(user, this.getTurf()?.area, this, 0.7, true);
  }

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const base = String(initial(this.type, "iconState") ?? this.iconState);
    if (this.defaultDeconstructionScrewdriver(user, `${base}_t`, base, O)) {
      if (this.linkedConsole) this.disconnectConsole();
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, O)) return true;
    if (this.panelOpen && isWireTool(O)) {
      this.wires?.interact(user);
      return true;
    }
    // inserting reagents into the machine
    if (this.reagentFlags & REFILLABLE && ((O as Item & { reagentFlags?: number }).reagentFlags ?? 0) & DRAINABLE) return false;
    const inserted = this.insertItem(O, user);
    if (inserted instanceof Promise) return inserted.then((r) => r || this.parentAttackBy(O, user) || super.attackBy(O, user, params));
    if (inserted) return true;
    if (this.parentAttackBy(O, user)) return true;
    return super.attackBy(O, user, params);
  }

  /** COMSIG_PARENT_ATTACKBY: what the machine's components do with the item, once the machine itself hasn't */
  protected parentAttackBy(_O: Item, _user: Mob) {
    return false;
  }

  /** disconnect_console(): to disconnect the machine from the r&d console it's linked to */
  disconnectConsole() {
    this.linkedConsole = null;
  }

  /** Insert_Item(): handle inserting items or reagents */
  insertItem(_I: Item, _user: Mob): boolean | Promise<boolean> {
    return false;
  }

  /** is_insertion_ready(): whether the machine can have an item inserted in its current state */
  isInsertionReady(user: Mob) {
    const name = e(this.name);
    if (this.panelOpen) return user.toChat(`<span class='warning'>You can't load ${name} while it's opened!</span>`), false;
    if (this.disabled) return user.toChat(`<span class='warning'>The insertion belts of ${name} won't engage!</span>`), false;
    if (this.requiresConsole && !this.linkedConsole) return user.toChat(`<span class='warning'>${name} must be linked to an R&D console first!</span>`), false;
    if (this.busy) return user.toChat(`<span class='warning'>${name} is busy right now.</span>`), false;
    if (this.stat & BROKEN) return user.toChat(`<span class='warning'>${name} is broken.</span>`), false;
    if (this.stat & NOPOWER) return user.toChat(`<span class='warning'>${name} has no power.</span>`), false;
    if (this.loadedItem) return user.toChat(`<span class='warning'>${name} is already loaded.</span>`), false;
    return true;
  }

  /** on_deconstruction(): we eject the loaded item */
  onDeconstruction() {
    this.loadedItem?.forceMove(this.loc);
  }

  /** AfterMaterialInsert(): the sheet's colour flashes on the lathe */
  afterMaterialInsert(typeInserted: string, _idInserted: unknown, amountInserted: number) {
    let stackName: string;
    if (typeInserted.startsWith("/obj/item/stack/ore/bluespace_crystal")) {
      stackName = "bluespace";
      this.usePowerOnce(2000 / 10);
    } else {
      stackName = String(initial(typeInserted, "name") ?? "");
      this.usePowerOnce(Math.min(1000, amountInserted / 100));
    }
    const overlay = { icon: this.icon, state: `protolathe_${stackName}` };
    this.addOverlay(overlay);
    this.addTimer(() => this.cutOverlay(overlay), 10);
  }
}
