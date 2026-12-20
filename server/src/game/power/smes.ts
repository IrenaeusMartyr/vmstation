// The SMES (superconducting magnetic energy storage) unit. Ported from modules/power/smes.dm.
//
// An SMES charges from the powernet its terminal sits on and outputs into the powernet under itself. It is built
// from a machine frame; its capacitors set the input and output limits and its cells the capacity. Whatever it put
// out that the grid didn't use is handed back at the next powernet reset (restore()).
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { BROKEN } from "../machinery/machinery";
import { componentParts, partRating } from "../machinery/construction";
import { PowerMachine, Terminal, CableCoil, getCableNode, electrocuteMob, displayPower } from "./power";
import { updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import { messageAdmins } from "../announce";
import { roundInProgress } from "../gamemodes/round_state";
import { prob, clamp, rand } from "../util";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";

/** The rate of internal charge to external power */
const SMESRATE = 0.05;
const CARDINALS = [1, 2, 4, 8];
const turn180 = (d: number) => ({ 1: 2, 2: 1, 4: 8, 8: 4 } as Record<number, number>)[d] ?? 0;
const ABOVE_LIGHTING_PLANE = 16;

/** /obj/machinery/power/smes */
export class Smes extends PowerMachine implements UIHost {
  override type = "/obj/machinery/power/smes";
  override density = true;
  override usePower = 0;
  /** Maximum charge */
  capacity = 5e6;
  /** Actual charge */
  charge = 0;
  /** Attempting to charge */
  inputAttempt = true;
  /** Actually charging */
  inputting = true;
  /** How much power the SMES tries to charge by */
  inputLevel = 50000;
  /** The cap on inputLevel */
  inputLevelMax = 200000;
  /** How much charge was available from the input last tick */
  inputAvailable = 0;
  /** Attempting to output */
  outputAttempt = true;
  /** Actually outputting */
  outputting = true;
  /** How much power the SMES tries to output */
  outputLevel = 50000;
  /** The cap on outputLevel */
  outputLevelMax = 200000;
  /** How much power was actually output; less than outputLevel if the powernet returned some */
  outputUsed = 0;
  terminal: Terminal | null = null;

  uiKind = "smes";
  uiSize: [number, number] = [340, 440];

  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.terminal) l.push("<span class='warning'>This SMES has no power terminal!</span>");
    return l;
  }

  override initialize() {
    super.initialize();
    // Find the terminal pointing at us
    const here = this.getTurf();
    outer: for (const d of CARDINALS) {
      const T = here?.getStep(d);
      if (!T) continue;
      for (const term of T.contents) {
        if (term instanceof Terminal && term.dir === turn180(d)) {
          this.terminal = term;
          break outer;
        }
      }
    }
    if (!this.terminal) {
      this.stat |= BROKEN;
      return;
    }
    this.terminal.master = this;
    this.updateIcon();
  }

  /** RefreshParts(): capacitors set the input/output limits, cells the capacity */
  refreshParts() {
    const IO = partRating(this, "/obj/item/stock_parts/capacitor");
    this.inputLevelMax = 200000 * IO;
    this.outputLevelMax = 200000 * IO;
    let MC = 0;
    let C = 0;
    for (const PC of componentParts(this)) {
      if (!PC.isType("/obj/item/stock_parts/cell")) continue;
      const cell = PC as Item & { maxcharge: number; charge: number };
      MC += cell.maxcharge;
      C += cell.charge;
    }
    this.capacity = (MC / 15000) * 1e6;
    if (!this.isType("/obj/machinery/power/smes/engineering") && !this.charge) this.charge = (C / 15000) * 1e6;
  }

  override shouldHaveNode() {
    return true;
  }

  override screwdriverAct(user: Mob, I: Item): boolean {
    // default_deconstruction_screwdriver()
    this.panelOpen = !this.panelOpen;
    I.playToolSound(this);
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${escapeHtml(this.name)}.</span>`);
    this.iconState = this.panelOpen ? "smes-o" : "smes";
    this.updateIcon();
    return true;
  }

  /** default_change_direction_wrench(): turn it, and look for a terminal on the new side */
  override wrenchAct(user: Mob, I: Item) {
    if (!this.panelOpen) return false;
    this.dir = ({ 1: 4, 4: 2, 2: 8, 8: 1 } as Record<number, number>)[this.dir] ?? 2;
    I.playToolSound(this);
    user.toChat(`<span class='notice'>You rotate ${escapeHtml(this.name)}.</span>`);
    this.terminal = null;
    const T = this.getTurf()?.getStep(this.dir);
    for (const term of T?.contents ?? []) {
      if (term instanceof Terminal && term.dir === turn180(this.dir)) {
        this.terminal = term;
        term.master = this;
        user.toChat("<span class='notice'>Terminal found.</span>");
        break;
      }
    }
    if (!this.terminal) {
      user.toChat("<span class='alert'>No power terminal found.</span>");
      return true;
    }
    this.stat &= ~BROKEN;
    this.updateIcon();
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    // Building and linking a terminal
    if (I instanceof CableCoil) return this.buildTerminal(I, user);
    return super.attackBy(I, user, params);
  }

  private async buildTerminal(C: CableCoil, user: Mob) {
    const ut = user.getTurf();
    const here = this.getTurf();
    if (!ut || !here) return true;
    const dx = Math.sign(here.x - ut.x), dy = Math.sign(here.y - ut.y);
    // No diagonal clicks
    if (dx && dy) return true;
    if (this.terminal) {
      user.toChat("<span class='warning'>This SMES already has a power terminal!</span>");
      return true;
    }
    if (!this.panelOpen) {
      user.toChat("<span class='warning'>You must open the maintenance panel first!</span>");
      return true;
    }
    const T = ut as Turf;
    if (T.intact) {
      user.toChat("<span class='warning'>You must first remove the floor plating!</span>");
      return true;
    }
    if (C.amount < 10) {
      user.toChat("<span class='warning'>You need more wires!</span>");
      return true;
    }
    user.toChat("<span class='notice'>You start building the power terminal...</span>");
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    if (!(await user.doAfter(2000, this))) return true;
    if (C.destroyed || C.amount < 10) return true;
    // The connecting node cable, if there is one; an unlucky builder gets a shock
    const N = getCableNode(T);
    if (prob(50) && electrocuteMob(user, N, N ?? this, 1, true)) {
      doSparks(5, true, this);
      return true;
    }
    if (!this.terminal) {
      C.use(10);
      user.visibleMessage(`${escapeHtml(user.name)} has built a power terminal.`, "<span class='notice'>You build the power terminal.</span>");
      this.makeTerminal(T);
      this.terminal!.connectToNetwork();
      this.connectToNetwork();
    }
    return true;
  }

  override wirecutterAct(user: Mob, I: Item) {
    // Disassembling the terminal
    if (this.terminal && this.panelOpen) {
      void this.terminal.dismantle(user, I);
      return true;
    }
    return false;
  }

  /** crowbar: default_deconstruction_crowbar(), but not while a terminal is attached */
  override crowbarAct(user: Mob, _I: Item) {
    if (!this.panelOpen) return false;
    if (this.terminal) {
      user.toChat("<span class='warning'>You must first remove the power terminal!</span>");
      return true;
    }
    const T = this.getTurf();
    messageAdmins(`${this.name} has been deconstructed by ${keyName(user)} in ${areaCoord(T)}`);
    log(LogCategory.Game, `${this.name} has been deconstructed by ${keyName(user)} at ${areaCoord(this)}`);
    investigateLog(this, `SMES deconstructed by ${keyName(user)} at ${areaCoord(this)}`, InvestigateSubject.Singulo);
    this.onDeconstruction();
    this.deconstruct(true, user);
    return true;
  }

  /** on_deconstruction(): the cells keep the charge */
  onDeconstruction() {
    for (const cell of componentParts(this)) {
      if (!cell.isType("/obj/item/stock_parts/cell")) continue;
      const c = cell as Item & { charge: number; maxcharge: number };
      c.charge = (this.charge / this.capacity) * c.maxcharge;
    }
  }

  override destroy() {
    if (roundInProgress()) {
      const T = this.getTurf();
      messageAdmins(`SMES deleted at ${areaCoord(T)}`);
      log(LogCategory.Game, `SMES deleted at ${areaCoord(T)}`);
      investigateLog(this, `<font color='red'>deleted</font> at ${areaCoord(T)}`, InvestigateSubject.Singulo);
    }
    if (this.terminal) this.disconnectTerminal();
    super.destroy();
  }

  /** make_terminal(): a terminal on the given turf, pointing at us */
  makeTerminal(T: Turf) {
    this.terminal = world.spawn<Terminal>("/obj/machinery/power/terminal", T);
    const here = this.getTurf()!;
    this.terminal.dir = dirBetween(T, here);
    this.terminal.master = this;
    this.stat &= ~BROKEN;
  }

  override disconnectTerminal() {
    if (this.terminal) {
      this.terminal.master = null;
      this.terminal = null;
      this.stat |= BROKEN;
    }
  }

  override canTerminalDismantle() {
    return this.panelOpen;
  }

  override updateIconState() {}

  override buildOverlays(): Overlay[] {
    if (this.stat & BROKEN || this.panelOpen) return [];
    const o: Overlay[] = [{ icon: this.icon, state: `smes-op${this.outputting ? 1 : 0}`, layer: 0.1, plane: ABOVE_LIGHTING_PLANE }];
    if (this.inputting) o.push({ icon: this.icon, state: "smes-oc1", layer: 0.1, plane: ABOVE_LIGHTING_PLANE });
    else if (this.inputAttempt) o.push({ icon: this.icon, state: "smes-oc0", layer: 0.1, plane: ABOVE_LIGHTING_PLANE });
    const clevel = this.chargedisplay();
    if (clevel > 0) o.push({ icon: this.icon, state: `smes-og${clevel}`, layer: 0.1, plane: ABOVE_LIGHTING_PLANE });
    return o;
  }

  /** chargedisplay(): 0 to 5 */
  chargedisplay() {
    return clamp(Math.floor((5.5 * this.charge) / this.capacity), 0, 5);
  }

  override process() {
    if (this.stat & BROKEN) return undefined;
    if (this.isType("/obj/machinery/power/smes/magical")) {
      this.capacity = Infinity;
      this.charge = Infinity;
    }
    // Store the machine's state to see whether the overlays need updating
    const lastDisp = this.chargedisplay();
    const lastChrg = this.inputting;
    const lastOnln = this.outputting;
    // Inputting
    if (this.terminal && this.inputAttempt) {
      this.inputAvailable = this.terminal.surplus();
      if (this.inputting) {
        if (this.inputAvailable > 0) {
          // Charge at the set rate, limited to the spare capacity
          const load = Math.min(Math.min((this.capacity - this.charge) / SMESRATE, this.inputLevel), this.inputAvailable);
          this.charge += load * SMESRATE;
          this.terminal.addLoad(load);
        } else this.inputting = false;
      } else if (this.inputAttempt && this.inputAvailable > 0) this.inputting = true;
    } else this.inputting = false;
    // Outputting
    if (this.outputAttempt) {
      if (this.outputting) {
        // Limit the output to what is stored
        this.outputUsed = Math.min(this.charge / SMESRATE, this.outputLevel);
        // Add the output to the powernet on our side, if it exists. Excess may be recovered in restore()
        if (this.addAvail(this.outputUsed)) this.charge -= this.outputUsed * SMESRATE;
        else this.outputting = false;
        // Either no charge or the output set to 0
        if (this.outputUsed < 0.0001) {
          this.outputting = false;
          investigateLog(this, "lost power and turned <font color='red'>off</font>", InvestigateSubject.Singulo);
        }
      } else if (this.outputAttempt && this.charge > this.outputLevel && this.outputLevel > 0) this.outputting = true;
      else this.outputUsed = 0;
    } else this.outputting = false;
    // Only update the icon if the state changed
    if (lastDisp !== this.chargedisplay() || lastChrg !== this.inputting || lastOnln !== this.outputting) this.updateIcon();
    updateUIs(this);
    return undefined;
  }

  /** restore(): called at the powernet reset, it takes back any of last tick's output the grid didn't use */
  restore() {
    if (this.stat & BROKEN) return;
    if (!this.outputting) {
      this.outputUsed = 0;
      return;
    }
    const PN = this.powernet;
    if (!PN) return;
    // How much wasn't used on the network last tick, minus anything other SMES units took back
    let excess = PN.netexcess;
    excess = Math.min(this.outputUsed, excess);
    excess = Math.min((this.capacity - this.charge) / SMESRATE, excess);
    const clev = this.chargedisplay();
    this.charge += excess * SMESRATE;
    PN.netexcess -= excess;
    this.outputUsed -= excess;
    if (clev !== this.chargedisplay()) this.updateIcon();
  }

  uiData() {
    return {
      capacityPercent: Math.round((1000 * this.charge) / this.capacity) / 10,
      capacity: this.capacity,
      charge: this.charge,
      inputAttempt: this.inputAttempt,
      inputting: this.inputting,
      inputLevel: this.inputLevel,
      inputLevel_text: displayPower(this.inputLevel),
      inputLevelMax: this.inputLevelMax,
      inputAvailable: displayPower(this.inputAvailable),
      outputAttempt: this.outputAttempt,
      outputting: this.outputting,
      outputLevel: this.outputLevel,
      outputLevel_text: displayPower(this.outputLevel),
      outputLevelMax: this.outputLevelMax,
      outputUsed: displayPower(this.outputUsed),
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "tryinput":
        this.inputAttempt = !this.inputAttempt;
        this.logSmes(user);
        this.updateIcon();
        return true;
      case "tryoutput":
        this.outputAttempt = !this.outputAttempt;
        this.logSmes(user);
        this.updateIcon();
        return true;
      case "input":
      case "output":
        void this.adjustLevel(user, action, params);
        return true;
    }
    return false;
  }

  /** The "input" and "output" actions: min, max, a step, a typed value, or a number */
  private async adjustLevel(user: Mob, which: "input" | "output", params: Record<string, unknown>) {
    const max = which === "input" ? this.inputLevelMax : this.outputLevelMax;
    const current = which === "input" ? this.inputLevel : this.outputLevel;
    const target = params.target;
    const adjust = Number(params.adjust);
    let value: number | null = null;
    if (target === "input") value = await prompts.num(user, this.name, `New ${which} target (0-${max}):`);
    else if (target === "min") value = 0;
    else if (target === "max") value = max;
    else if (adjust) value = current + adjust;
    else if (target !== undefined && target !== null && !Number.isNaN(Number(target))) value = Number(target);
    if (value === null) return;
    if (which === "input") this.inputLevel = clamp(value, 0, this.inputLevelMax);
    else this.outputLevel = clamp(value, 0, this.outputLevelMax);
    this.logSmes(user);
    updateUIs(this);
  }

  /** log_smes() */
  logSmes(user: Mob | null) {
    const color = (good: boolean) => (good ? "<font color='green'>" : "<font color='red'>");
    const levels = `${color(this.inputLevel > this.outputLevel)}${this.inputLevel}/${this.outputLevel}</font>`;
    const output = `${color(this.outputAttempt)}${this.outputAttempt ? "on" : "off"}</font>`;
    const input = `${color(this.inputAttempt)}${this.inputAttempt ? "auto" : "off"}</font>`;
    investigateLog(this, `input/output; ${levels} | Charge: ${this.charge} | Output-mode: ${output} | Input-mode: ${input} by ${user ? keyName(user) : "outside forces"}`, InvestigateSubject.Singulo);
  }

  override empAct(severity: number) {
    super.empAct(severity);
    this.inputAttempt = !!rand(0, 1);
    this.inputting = this.inputAttempt;
    this.outputAttempt = !!rand(0, 1);
    this.outputting = this.outputAttempt;
    this.outputLevel = rand(0, this.outputLevelMax);
    this.inputLevel = rand(0, this.inputLevelMax);
    this.charge -= 1e6 / severity;
    if (this.charge < 0) this.charge = 0;
    this.updateIcon();
    this.logSmes(null);
  }
}

function dirBetween(from: Turf, to: Turf) {
  let d = 0;
  if (to.y > from.y) d |= 1;
  else if (to.y < from.y) d |= 2;
  if (to.x > from.x) d |= 4;
  else if (to.x < from.x) d |= 8;
  return d;
}

registerType("/obj/machinery/power/smes", Smes);
