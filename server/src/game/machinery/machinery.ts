// /obj/machinery - things that use power and do stuff every couple seconds
import { Obj, NODECONSTRUCT_1 } from "../../engine/obj";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { SSmachines, SSfastprocess } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import type { PowerChannel } from "../../engine/area";
import { doSparks } from "../effects/effects";
import { openUI, closeAllFor, type UIHost } from "../ui";
import { prob } from "../util";

// stat flags, same as the original
export const BROKEN = 1;
export const NOPOWER = 2;
export const MAINT = 4;
export const EMPED = 8;

// use_power
export const NO_POWER_USE = 0;
export const IDLE_POWER_USE = 1;
export const ACTIVE_POWER_USE = 2;

const CHANNELS: PowerChannel[] = ["equip", "equip", "light", "environ"]; // Original numbering: EQUIP=1 LIGHT=2 ENVIRON=3

export class Machinery extends Obj {
  override type = "/obj/machinery";
  override anchored = true;
  /** The original `id` var (buttons, shutters, brig doors, timers, flashers link up by it). Renamed so it doesn't fight our atom ids */
  mapId: string | number | null = null;
  stat = 0;
  usePower = IDLE_POWER_USE;
  idlePowerUsage = 0;
  activePowerUsage = 0;
  /** 1 = equip, 2 = light, 3 = environ (original numbers so the typetree works) */
  powerChannel = 1;
  panelOpen = false;
  /** critical_machine: exempts its area from the grid check, and an airlock from the grey tide */
  criticalMachine = false;
  /** A mob inside us (cryo, sleeper, cloner) */
  occupant: Mob | null = null;
  /** circuit board this was built from */
  circuit: string | null = null;
  /** what the board was set to (circuitboard settings), kept so deconstructing gives the same board back */
  circuitState: unknown = null;
  speedProcess = false;

  override initialize() {
    super.initialize();
    // circuit.apply_default_parts(): a machine with a board gets its default parts, then RefreshParts()
    if (this.circuit?.startsWith("/obj/item/circuitboard/machine")) (this as Machinery & { refreshParts?(): void }).refreshParts?.();
    if (!this.speedProcess) SSmachines.processing.add(this);
    else SSfastprocess.processing.add(this);
    this.powerChange();
  }

  override destroy() {
    SSmachines.processing.delete(this);
    SSfastprocess.processing.delete(this);
    closeAllFor(this);
    super.destroy();
  }

  get channel(): PowerChannel {
    return CHANNELS[this.powerChannel] ?? "equip";
  }

  /** Is the area this machine is in powered on our channel */
  powered(chan: PowerChannel = this.channel): boolean {
    if (!this.loc) return false;
    if (!this.usePower) return true;
    const area = this.getTurf()?.area;
    if (!area) return false;
    return area.powered(chan);
  }

  /** The apc flipped. Recheck NOPOWER */
  powerChange() {
    const had = !(this.stat & NOPOWER);
    if (this.powered()) this.stat &= ~NOPOWER;
    else this.stat |= NOPOWER;
    if (had !== !(this.stat & NOPOWER)) this.updateIcon();
  }

  /** use_power(): add to the area's usage on a channel (defaults to the machine's own) */
  usePowerOnce(amount: number, chan: PowerChannel = this.channel) {
    this.getTurf()?.area.usePower(amount, chan);
  }

  /** auto_use_power(): SSmachines charges every processing machine its idle or active draw after process() */
  autoUsePower() {
    if (!this.powered(this.channel)) return false;
    if (this.usePower === IDLE_POWER_USE) this.usePowerOnce(this.idlePowerUsage, this.channel);
    else if (this.usePower >= ACTIVE_POWER_USE) this.usePowerOnce(this.activePowerUsage, this.channel);
    return true;
  }

  isOperational() {
    return !(this.stat & (NOPOWER | BROKEN | MAINT));
  }

  /** Called every 2 seconds by SSmachines. A machine that doesn't process stops being processed (PROCESS_KILL), as in the original */
  process(_seconds: number): unknown {
    return PROCESS_KILL;
  }

  override objBreak() {
    if (this.stat & BROKEN) return;
    this.stat |= BROKEN;
    this.updateIcon();
  }

  override empAct(severity: number) {
    if (this.usePower && !this.stat) {
      this.stat |= EMPED;
      doSparks(2, this);
      this.addTimer(() => {
        this.stat &= ~EMPED;
        this.updateIcon();
      }, severity === 1 ? 300 : 150);
      this.updateIcon();
    }
  }

  /** Set by construction.ts: deconstruct() into a frame with the board and parts */
  static deconstructIntoFrame: (m: Machinery, user: Mob | null) => void = () => {};

  /** default_deconstruction_crowbar(): a crowbar through the open panel takes the machine apart */
  defaultDeconstructionCrowbar(user: Mob, I: Item, ignorePanel = false): boolean {
    if (!(this.panelOpen || ignorePanel) || this.flags1 & NODECONSTRUCT_1 || I.toolBehaviour !== "crowbar") return false;
    I.playToolSound(this, 50);
    Machinery.deconstructIntoFrame(this, user);
    return true;
  }

  /** Machines built on a machine board come apart with a crowbar once the panel is open */
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (this.circuit?.startsWith("/obj/item/circuitboard/machine") && this.defaultDeconstructionCrowbar(user, I)) return true;
    return super.crowbarAct(user, I);
  }

  /** Open the panel */
  override screwdriverAct(user: Mob, tool: Item): boolean | Promise<boolean> {
    if (!this.circuit || this.flags1 & NODECONSTRUCT_1) return false;
    this.panelOpen = !this.panelOpen;
    tool.playSound("sound/items/screwdriver.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
    return true;
  }

  /** A machine with a window does this on click */
  override attackHand(user: Mob): boolean {
    if ((this as unknown as UIHost).uiKind) {
      if (!this.isOperational() && !(this as any).uiWorksUnpowered) return false;
      openUI(user, this as unknown as Machinery & UIHost);
      return true;
    }
    return false;
  }

  override attackAI(user: Mob) {
    return this.attackHand(user);
  }

  /** Helper: beep and refuse */
  deny(user: Mob, msg = "Access denied.") {
    this.playSound("sound/machines/terminal_prompt_deny.ogg", 30, true);
    user.toChat(`<span class='warning'>${msg}</span>`);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.stat & BROKEN) l.push("<span class='notice'>It looks broken and non-functional.</span>");
    if (this.panelOpen) l.push("<span class='notice'>Its maintenance panel is open.</span>");
    return l;
  }
}

registerType("/obj/machinery", Machinery);
void prob;
