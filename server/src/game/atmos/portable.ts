// Portable atmospherics, ported from modules/atmospherics/machinery/portable: the shared base (a gas mixture, a
// connector port it can be wrenched to, and a tank it can hold), gas canisters with their release valve (an
// internal passive gate) and the prototype's valve timer, portable pumps (an internal pressure pump) and portable
// scrubbers, including the huge stationary ones.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery, BROKEN, NO_POWER_USE, IDLE_POWER_USE, ACTIVE_POWER_USE } from "../machinery/machinery";
import { NODECONSTRUCT_1 } from "../machinery/construction";
import { Living } from "../mobs/living";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { messageAdmins as adminNotice } from "../announce";
import { prob, rand } from "../util";
import { GasMixture, GASES, gasId, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION, T0C, T20C, O2STANDARD, N2STANDARD, MOLES_GAS_VISIBLE } from "./gas";
import { SSair, returnAir, assumeAir, airUpdate, getAtmosAdjacentTurfs } from "./air";
import { PortablesConnector } from "./unary_devices";
import { PassiveGate, GasPump } from "./binary_devices";
import { row, btn, page, numericParam, clamp } from "./atmos_ui";
import { prompts } from "../input";
import { ACCESS } from "../access";


type HeldTank = Item & { air: GasMixture };

/** /obj/machinery/portable_atmospherics */
export abstract class PortableAtmospherics extends Machinery implements UIHost {
  override type = "/obj/machinery/portable_atmospherics";
  override usePower = NO_POWER_USE;
  override maxIntegrity = 250;
  override anchored = false;
  airContents = new GasMixture();
  connectedPort: PortablesConnector | null = null;
  holding: HeldTank | null = null;
  volume = 0;
  maximumPressure = 90 * ONE_ATMOSPHERE;
  uiKind = "tgui_page";
  uiSize: [number, number] = [420, 415];
  uiWorksUnpowered = true;

  override initialize() {
    super.initialize();
    SSair.atmosMachinery.add(this);
    this.armor = { melee: 0, bullet: 0, laser: 0, energy: 100, bomb: 0, bio: 100, rad: 100, fire: 60, acid: 30, ...(this.armor ?? {}) };
    this.airContents = new GasMixture(this.volume);
    this.airContents.temperature = T20C;
  }
  override destroy() {
    SSair.atmosMachinery.delete(this);
    this.disconnect();
    super.destroy();
  }
  override powerChange() {}

  override exAct(severity: number) {
    if (severity === 1 && !(this.resistanceFlags & 64)) {
      const T = this.getTurf();
      if (T) {
        assumeAir(T, this.airContents);
        airUpdate(T, false);
      }
    }
    super.exAct(severity);
  }

  /** process_atmos(): a disconnected device's gas reacts on its own */
  processAtmos(_seconds?: number): unknown {
    if (!this.connectedPort) this.airContents.react(this);
    return undefined;
  }
  returnAir() {
    return this.airContents;
  }
  returnAnalyzableAir() {
    return this.airContents;
  }

  connect(newPort: PortablesConnector | null) {
    if (this.connectedPort || !newPort || newPort.connectedDevice) return false;
    if (newPort.loc !== this.getTurf()) return false;
    this.connectedPort = newPort;
    newPort.connectedDevice = this;
    newPort.parents[0]?.reconcileAir();
    this.anchored = true;
    this.pixelX = newPort.pixelX;
    this.pixelY = newPort.pixelY;
    this.updateIcon();
    return true;
  }
  disconnect() {
    if (!this.connectedPort) return false;
    this.anchored = false;
    this.connectedPort.connectedDevice = null;
    this.connectedPort = null;
    this.pixelX = 0;
    this.pixelY = 0;
    this.updateIcon();
    return true;
  }
  /** Move(): moving off the port disconnects it */
  override afterMove(oldLoc: import("../../engine/atom").Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.disconnect();
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.adjacent(this) || user.incapacitated()) return false;
    if (this.holding) {
      user.toChat(`<span class='notice'>You remove ${e(this.holding.name)} from ${e(this.name)}.</span>`);
      this.replaceTank(user, true);
    }
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.holding) l.push(`<span class='notice'>${e(this.name)} contains ${e(this.holding.name)}. Alt-click ${e(this.name)} to remove it.</span><span class='notice'>Click ${e(this.name)} with another gas tank to hot swap ${e(this.holding.name)}.</span>`);
    return l;
  }

  replaceTank(user: Mob | null, _closeValve: boolean, newTank: HeldTank | null = null) {
    if (this.holding) {
      this.holding.forceMove(this.getTurf());
      if (user && user.adjacent(this) && !user.isType("/mob/living/silicon") && !(user.isType("/mob/dead") && user.hasUnlimitedAccess())) user.putInHands(this.holding);
    }
    this.holding = newTank;
    this.updateIcon();
    return true;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W.isType("/obj/item/tank")) {
      if (this.stat & BROKEN) return true;
      if (!user.transferItemTo(W, this)) return true;
      user.toChat(`<span class='notice'>${this.holding ? `In one smooth motion you pop ${e(this.holding.name)} out of ${e(this.name)}'s connector and replace it with ${e(W.name)}` : `You insert ${e(W.name)} into ${e(this.name)}`}.</span>`);
      this.replaceTank(user, false, W as HeldTank);
      this.updateIcon();
      return true;
    }
    if (W.isTool("wrench")) {
      if (this.stat & BROKEN) return true;
      if (this.connectedPort) {
        this.disconnect();
        W.playSound("sound/items/ratchet.ogg", 50, true);
        user.visibleMessage(`${e(user.name)} disconnects ${e(this.name)}.`, `<span class='notice'>You unfasten ${e(this.name)} from the port.</span>`, "<span class='italics'>You hear a ratchet.</span>");
        this.updateIcon();
        return true;
      }
      const possiblePort = this.getTurf()?.contents.find((c): c is PortablesConnector => c instanceof PortablesConnector);
      if (!possiblePort) return void user.toChat("<span class='notice'>Nothing happens.</span>"), true;
      if (!this.connect(possiblePort)) return void user.toChat(`<span class='notice'>${e(this.name)} failed to connect to the port.</span>`), true;
      W.playSound("sound/items/ratchet.ogg", 50, true);
      user.visibleMessage(`${e(user.name)} connects ${e(this.name)}.`, `<span class='notice'>You fasten ${e(this.name)} to the port.</span>`, "<span class='italics'>You hear a ratchet.</span>");
      this.updateIcon();
      return true;
    }
    // attacked_by(): light hits just clang
    if (W.force < 10 && !(this.stat & BROKEN)) {
      this.takeDamage(0);
      return true;
    }
    investigateLog(this, `was smacked with ${W.name} by ${keyName(user)}.`, InvestigateSubject.Atmos);
    return super.attackBy(W, user, params);
  }

  /** physical_state: the window needs you next to it (or holding the tank, or being a silicon) */
  uiCanUse(user: Mob) {
    if (user.isType("/mob/living/silicon")) return true;
    return user.adjacent(this) && !user.incapacitated();
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  abstract uiData(user: Mob): unknown;
  abstract uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | Promise<boolean>;
}

const CAN_DEFAULT_RELEASE_PRESSURE = ONE_ATMOSPHERE;
const CANISTER_UPDATE_HOLDING = 1 << 0;
const CANISTER_UPDATE_CONNECTED = 1 << 1;
const CANISTER_UPDATE_EMPTY = 1 << 2;
const CANISTER_UPDATE_LOW = 1 << 3;
const CANISTER_UPDATE_MEDIUM = 1 << 4;
const CANISTER_UPDATE_FULL = 1 << 5;
const CANISTER_UPDATE_DANGER = 1 << 6;
const LABEL2TYPES: Record<string, string> = {
  n2: "/obj/machinery/portable_atmospherics/canister/nitrogen",
  o2: "/obj/machinery/portable_atmospherics/canister/oxygen",
  co2: "/obj/machinery/portable_atmospherics/canister/carbon_dioxide",
  plasma: "/obj/machinery/portable_atmospherics/canister/toxins",
  n2o: "/obj/machinery/portable_atmospherics/canister/nitrous_oxide",
  no2: "/obj/machinery/portable_atmospherics/canister/nitryl",
  bz: "/obj/machinery/portable_atmospherics/canister/bz",
  air: "/obj/machinery/portable_atmospherics/canister/air",
  "water vapor": "/obj/machinery/portable_atmospherics/canister/water_vapor",
  tritium: "/obj/machinery/portable_atmospherics/canister/tritium",
  "hyper-noblium": "/obj/machinery/portable_atmospherics/canister/nob",
  stimulum: "/obj/machinery/portable_atmospherics/canister/stimulum",
  pluoxium: "/obj/machinery/portable_atmospherics/canister/pluoxium",
  caution: "/obj/machinery/portable_atmospherics/canister",
  miasma: "/obj/machinery/portable_atmospherics/canister/miasma",
};

/** portable_atmospherics/canister */
export class Canister extends PortableAtmospherics {
  override type = "/obj/machinery/portable_atmospherics/canister";
  override density = true;
  valveOpen = false;
  pump: PassiveGate | null = null;
  releaseLog = "";
  override volume = 1000;
  filled = 0.5;
  gasType: string | null = null;
  releasePressure = ONE_ATMOSPHERE;
  canMaxReleasePressure = ONE_ATMOSPHERE * 10;
  canMinReleasePressure = ONE_ATMOSPHERE / 10;
  override maxIntegrity = 250;
  override integrityFailure = 100;
  override pressureResistance = 7 * ONE_ATMOSPHERE;
  temperatureResistance = 1000 + T0C;
  starterTemp = 0;
  prototype = false;
  valveTimer = 0;
  timerSet = 30;
  defaultTimerSet = 30;
  minimumTimerSet = 1;
  maximumTimerSet = 300;
  timing = false;
  restricted = false;
  update = 0;
  override uiSize: [number, number] = [420, 405];

  override initialize() {
    super.initialize();
    this.armor = { melee: 50, bullet: 50, laser: 50, energy: 100, bomb: 10, bio: 100, rad: 100, fire: 80, acid: 50 };
    this.createGas();
    // The valve is a passive gate that isn't part of any pipe network
    this.pump = world.spawn<PassiveGate>("/obj/machinery/atmospherics/components/binary/passive_gate", this, { processAtmosMachinery: false });
    this.pump.on = true;
    this.pump.stat = 0;
    this.pump.buildNetwork();
    this.updateIcon();
  }
  /** New(loc, existing_mixture) */
  copyMixture(existing: GasMixture) {
    this.airContents.copyFrom(existing);
  }
  override destroy() {
    this.pump?.qdel();
    this.pump = null;
    super.destroy();
  }
  /** interact(): restricted canisters want access */
  override attackHand(user: Mob) {
    if (!this.allowed(user)) {
      user.toChat("<span class='warning'>Error - Unauthorized User</span>");
      this.playSound("sound/misc/compiler-failure.ogg", 50, true);
      return true;
    }
    return super.attackHand(user);
  }
  createGas() {
    const air = this.airContents;
    if (this.isType("/obj/machinery/portable_atmospherics/canister/air")) {
      air.gases.o2 = (O2STANDARD * this.maximumPressure * this.filled * air.volume) / (R_IDEAL_GAS_EQUATION * air.temperature);
      air.gases.n2 = (N2STANDARD * this.maximumPressure * this.filled * air.volume) / (R_IDEAL_GAS_EQUATION * air.temperature);
      return;
    }
    if (!this.gasType) return;
    const id = gasId(String(this.gasType));
    if (this.starterTemp) air.temperature = this.starterTemp;
    air.gases[id] = (this.maximumPressure * this.filled * air.volume) / (R_IDEAL_GAS_EQUATION * air.temperature);
    if (this.starterTemp) air.temperature = this.starterTemp;
  }
  getTimeLeft() {
    return this.timing ? Math.round(Math.max(0, this.valveTimer - world.time) / 10) : this.timerSet;
  }
  setActive() {
    this.timing = !this.timing;
    if (this.timing) this.valveTimer = world.time + this.timerSet * 10;
    this.updateIcon();
  }
  private canOverlays: Overlay[] = [];
  override updateIconState() {
    if (this.stat & BROKEN) {
      this.canOverlays = [];
      const base = String(initial(this.type, "iconState") ?? "yellow");
      this.iconState = `${base}-1`;
      return;
    }
    const last = this.update;
    this.update = 0;
    if (this.holding) this.update |= CANISTER_UPDATE_HOLDING;
    if (this.connectedPort) this.update |= CANISTER_UPDATE_CONNECTED;
    const pressure = this.airContents.pressure();
    if (pressure < 10) this.update |= CANISTER_UPDATE_EMPTY;
    else if (pressure < 5 * ONE_ATMOSPHERE) this.update |= CANISTER_UPDATE_LOW;
    else if (pressure < 10 * ONE_ATMOSPHERE) this.update |= CANISTER_UPDATE_MEDIUM;
    else if (pressure < 40 * ONE_ATMOSPHERE) this.update |= CANISTER_UPDATE_FULL;
    else this.update |= CANISTER_UPDATE_DANGER;
    if (this.update === last) return;
    const o: Overlay[] = [];
    const ov = (state: string) => o.push({ icon: this.icon, state });
    if (this.update & CANISTER_UPDATE_HOLDING) ov("can-open");
    if (this.update & CANISTER_UPDATE_CONNECTED) ov("can-connector");
    if (this.update & CANISTER_UPDATE_LOW) ov("can-o0");
    else if (this.update & CANISTER_UPDATE_MEDIUM) ov("can-o1");
    else if (this.update & CANISTER_UPDATE_FULL) ov("can-o2");
    else if (this.update & CANISTER_UPDATE_DANGER) ov("can-o3");
    this.canOverlays = o;
  }
  override buildOverlays() {
    return this.canOverlays;
  }
  override temperatureExpose(_air: unknown, exposedTemperature: number) {
    if (exposedTemperature > this.temperatureResistance) this.takeDamage(5, "burn", "melee", false);
  }
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      if (!(this.stat & BROKEN)) this.canisterBreak();
      const metal = world.spawn<Item & { amount: number }>("/obj/item/stack/sheet/metal", this.getTurf());
      metal.amount = disassembled ? 10 : 5;
    }
    this.qdel();
  }
  override async welderAct(user: Mob, I: Item) {
    if (user.intent === "harm") return false;
    if (this.stat & BROKEN) {
      if (!(I as Item & { toolStartCheck?(u: Mob, a: number): boolean }).toolStartCheck?.(user, 0) && !(I as Item & { isOn?(): boolean }).isOn?.()) return true;
      user.toChat(`<span class='notice'>You begin cutting ${e(this.name)} apart...</span>`);
      if (await I.useTool(this, user, 30, 50)) this.deconstruct(true);
    } else user.toChat(`<span class='warning'>You cannot slice ${e(this.name)} apart when it isn't broken!</span>`);
    return true;
  }
  override objBreak() {
    if (this.stat & BROKEN || this.flags1 & NODECONSTRUCT_1) return;
    this.canisterBreak();
  }
  canisterBreak() {
    this.disconnect();
    const expelled = this.airContents.remove(this.airContents.totalMoles());
    const T = this.getTurf();
    if (T) assumeAir(T, expelled);
    airUpdate(this, false);
    this.stat |= BROKEN;
    this.density = false;
    this.playSound("sound/effects/spray.ogg", 10, true, -3);
    this.updateIcon();
    investigateLog(this, "was destroyed.", InvestigateSubject.Atmos);
    if (this.holding && T) {
      this.holding.forceMove(T);
      this.holding = null;
    }
  }
  override replaceTank(user: Mob | null, closeValve: boolean, newTank: HeldTank | null = null) {
    const r = super.replaceTank(user, closeValve, newTank);
    if (r) {
      if (closeValve) {
        this.valveOpen = false;
        this.updateIcon();
        investigateLog(this, `Valve was <b>closed</b> by ${keyName(user)}.<br>`, InvestigateSubject.Atmos);
      } else if (this.valveOpen && this.holding) investigateLog(this, `${keyName(user)} started a transfer into ${this.holding.name}.<br>`, InvestigateSubject.Atmos);
    }
    return r;
  }
  override processAtmos() {
    super.processAtmos();
    if (this.stat & BROKEN) return "PROCESS_KILL";
    if (this.timing && this.valveTimer < world.time) {
      this.valveOpen = !this.valveOpen;
      this.timing = false;
    }
    const pump = this.pump!;
    if (this.valveOpen) {
      const T = this.getTurf();
      pump.airs[0] = this.airContents;
      pump.airs[1] = this.holding ? this.holding.air : T ? returnAir(T) : null;
      pump.targetPressure = this.releasePressure;
      pump.processAtmos();
      if (!this.holding) airUpdate(this, false);
    } else {
      pump.airs[0] = null;
      pump.airs[1] = null;
    }
    this.updateIcon();
    return undefined;
  }
  uiData() {
    const r = (n: number) => Math.round(n || 0);
    const rows = [
      row("Tank Pressure", `${r(this.airContents.pressure())} kPa`),
      row("Port", this.connectedPort ? "Connected" : "Not Connected"),
      row("Release Pressure", `${btn("pressure", "Reset", { pressure: "reset" })} ${btn("pressure", "Min", { pressure: "min" })} ${btn("pressure", `${r(this.releasePressure)} kPa`, { pressure: "input" }, false, `New release pressure (${this.canMinReleasePressure}-${this.canMaxReleasePressure} kPa):`)} ${btn("pressure", "Max", { pressure: "max" })}`),
      row("Release Valve", btn("valve", this.valveOpen ? "Open" : "Closed", {}, this.valveOpen)),
      row("Label", btn("relabel", "Relabel")),
    ];
    if (this.prototype) {
      rows.push(row("Access", btn("restricted", this.restricted ? "Restricted to Engineering" : "Public", {}, this.restricted)));
      rows.push(row("Valve Timer", `${btn("timer", "Reset", { change: "reset" }, false)} ${btn("timer", "-", { change: "decrease" })} ${btn("timer", `${this.getTimeLeft()} s`, { change: "input" }, false, "Set time to valve toggle.")} ${btn("timer", "+", { change: "increase" })} ${btn("timer", this.timing ? "Stop" : "Start", { change: "toggle_timer" }, this.timing)}`));
    }
    rows.push(row("Holding Tank", this.holding ? `${e(this.holding.name)} (${r(this.holding.air.pressure())} kPa) ${btn("eject", "Eject")}` : "No Holding Tank"));
    return page(rows);
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    let changed = false;
    switch (action) {
      case "relabel": {
        const label = await prompts.choose(user, "New canister label:", Object.keys(LABEL2TYPES));
        const newtype = label ? LABEL2TYPES[label] : null;
        if (newtype && this.uiCanUse(user)) {
          this.name = String(initial(newtype, "name") ?? this.name);
          this.desc = String(initial(newtype, "desc") ?? this.desc);
          this.iconState = String(initial(newtype, "iconState") ?? this.iconState);
        }
        break;
      }
      case "restricted":
        this.restricted = !this.restricted;
        if (this.restricted) this.reqAccess = [ACCESS.engine];
        else {
          this.reqAccess = [];
          changed = true;
        }
        break;
      case "pressure": {
        const p = params.pressure;
        let pressure: number | null = null;
        if (p === "reset") pressure = CAN_DEFAULT_RELEASE_PRESSURE;
        else if (p === "min") pressure = this.canMinReleasePressure;
        else if (p === "max") pressure = this.canMaxReleasePressure;
        else pressure = numericParam(params, "pressure", this.canMaxReleasePressure);
        if (pressure !== null) {
          this.releasePressure = clamp(Math.round(pressure), this.canMinReleasePressure, this.canMaxReleasePressure);
          investigateLog(this, `was set to ${this.releasePressure} kPa by ${keyName(user)}.`, InvestigateSubject.Atmos);
          changed = true;
        }
        break;
      }
      case "valve": {
        this.valveOpen = !this.valveOpen;
        let logmsg: string;
        if (this.valveOpen) {
          logmsg = `Valve was <b>opened</b> by ${keyName(user)}, starting a transfer into the ${this.holding?.name ?? "air"}.<br>`;
          if (!this.holding) {
            const danger: [string, number][] = [];
            for (const id in this.airContents.gases) {
              const def = GASES[id];
              if (!def?.dangerous) continue;
              if (this.airContents.gases[id] > (def.molesVisible || MOLES_GAS_VISIBLE)) danger.push([def.name, this.airContents.gases[id]]);
            }
            if (danger.length) {
              const T = this.getTurf();
              adminNotice(`${keyName(user)} opened a canister that contains the following at ${T?.area.name ?? "?"} (${this.x},${this.y},${this.z}):`);
              for (const [name, moles] of danger) adminNotice(`${name}: ${moles} moles.`);
            }
          }
        } else logmsg = `Valve was <b>closed</b> by ${keyName(user)}, stopping the transfer into the ${this.holding?.name ?? "air"}.<br>`;
        investigateLog(this, logmsg, InvestigateSubject.Atmos);
        this.releaseLog += logmsg;
        changed = true;
        break;
      }
      case "timer":
        switch (params.change) {
          case "reset":
            this.timerSet = this.defaultTimerSet;
            break;
          case "decrease":
            this.timerSet = Math.max(this.minimumTimerSet, this.timerSet - 10);
            break;
          case "increase":
            this.timerSet = Math.min(this.maximumTimerSet, this.timerSet + 10);
            break;
          case "input": {
            const N = Number(params.value);
            if (!N) return false;
            this.timerSet = clamp(N, this.minimumTimerSet, this.maximumTimerSet);
            log(LogCategory.Admin, `${keyName(user)} has activated a prototype valve timer`);
            changed = true;
            break;
          }
          case "toggle_timer":
            this.setActive();
            break;
        }
        break;
      case "eject":
        if (this.holding) {
          if (this.valveOpen) {
            adminNotice(`${keyName(user)} removed ${this.holding.name} from ${this.name} with valve still open at ${this.x},${this.y},${this.z} releasing contents into the air.`);
            investigateLog(this, `${keyName(user)} removed the ${this.holding.name}, leaving the valve open and transferring into the <span class='boldannounce'>air</span>.`, InvestigateSubject.Atmos);
          }
          this.replaceTank(user, false);
          changed = true;
        }
        break;
    }
    this.updateIcon();
    return changed;
  }
}

const PUMP_OUT = "out";
const PUMP_IN = "in";
const PUMP_MAX_PRESSURE = ONE_ATMOSPHERE * 25;
const PUMP_MIN_PRESSURE = ONE_ATMOSPHERE / 10;
const PUMP_DEFAULT_PRESSURE = ONE_ATMOSPHERE;

/** portable_atmospherics/pump: an internal pressure pump moving gas in or out of its tank */
export class PortablePump extends PortableAtmospherics {
  override type = "/obj/machinery/portable_atmospherics/pump";
  override density = true;
  on = false;
  direction = PUMP_OUT;
  pump: GasPump | null = null;
  override volume = 1000;
  override initialize() {
    super.initialize();
    this.pump = world.spawn<GasPump>("/obj/machinery/atmospherics/components/binary/pump", this, { processAtmosMachinery: false });
    this.pump.on = true;
    this.pump.stat = 0;
    this.pump.buildNetwork();
  }
  override destroy() {
    const T = this.getTurf();
    if (T) {
      assumeAir(T, this.airContents);
      airUpdate(T, false);
    }
    this.pump?.qdel();
    this.pump = null;
    super.destroy();
  }
  private pumpOverlays: Overlay[] = [];
  override updateIconState() {
    this.iconState = `psiphon:${this.on ? 1 : 0}`;
    this.pumpOverlays = [];
    if (this.holding) this.pumpOverlays.push({ icon: this.icon, state: "siphon-open" });
    if (this.connectedPort) this.pumpOverlays.push({ icon: this.icon, state: "siphon-connector" });
  }
  override buildOverlays() {
    return this.pumpOverlays;
  }
  override processAtmos() {
    super.processAtmos();
    const pump = this.pump!;
    if (!this.on) {
      pump.airs[0] = null;
      pump.airs[1] = null;
      return undefined;
    }
    const T = this.getTurf();
    const room = T ? returnAir(T) : null;
    if (this.direction === PUMP_OUT) {
      pump.airs[0] = this.holding ? this.holding.air : this.airContents;
      pump.airs[1] = this.holding ? this.airContents : room;
    } else {
      pump.airs[0] = this.holding ? this.airContents : room;
      pump.airs[1] = this.holding ? this.holding.air : this.airContents;
    }
    pump.processAtmos();
    if (!this.holding) airUpdate(this, false);
    return undefined;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (!this.isOperational()) return;
    if (prob(50 / severity)) this.on = !this.on;
    if (prob(100 / severity)) this.direction = PUMP_OUT;
    if (this.pump) this.pump.targetPressure = rand(0, 100 * ONE_ATMOSPHERE);
    this.updateIcon();
  }
  override replaceTank(user: Mob | null, closeValve: boolean, newTank: HeldTank | null = null) {
    const r = super.replaceTank(user, closeValve, newTank);
    if (r) {
      if (closeValve) {
        if (this.on) {
          this.on = false;
          this.updateIcon();
        }
      } else if (this.on && this.holding && this.direction === PUMP_OUT) investigateLog(this, `${keyName(user)} started a transfer into ${this.holding.name}.<br>`, InvestigateSubject.Atmos);
    }
    return r;
  }
  uiData() {
    const r = (n: number) => Math.round(n || 0);
    const target = this.pump?.targetPressure ?? 0;
    return page([
      row("Pressure", `${r(this.airContents.pressure())} kPa`),
      row("Port", this.connectedPort ? "Connected" : "Not Connected"),
      row("Pump", btn("power", this.on ? "On" : "Off", {}, this.on)),
      row("Direction", btn("direction", this.direction === PUMP_OUT ? "Out" : "In")),
      row("Target Pressure", `${btn("pressure", "Reset", { pressure: "reset" })} ${btn("pressure", "Min", { pressure: "min" })} ${btn("pressure", `${r(target)} kPa`, { pressure: "input" }, false, `New release pressure (${PUMP_MIN_PRESSURE}-${PUMP_MAX_PRESSURE} kPa):`)} ${btn("pressure", "Max", { pressure: "max" })}`),
      row("Holding Tank", this.holding ? `${e(this.holding.name)} (${r(this.holding.air.pressure())} kPa) ${btn("eject", "Eject")}` : "No Holding Tank"),
    ]);
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    let changed = false;
    switch (action) {
      case "power":
        this.on = !this.on;
        if (this.on && !this.holding) {
          const plasma = this.airContents.gases.plasma;
          const n2o = this.airContents.gases.n2o;
          if (n2o || plasma) {
            const what = `${n2o ? "N2O" : ""}${n2o && plasma ? " & " : ""}${plasma ? "Plasma" : ""}`;
            adminNotice(`${keyName(user)} turned on a pump that contains ${what} at ${this.x},${this.y},${this.z}`);
            log(LogCategory.Admin, `${keyName(user)} turned on a pump that contains ${what} at ${this.getTurf()?.area.name ?? "?"} (${this.x},${this.y},${this.z})`);
          }
        } else if (this.on && this.direction === PUMP_OUT) investigateLog(this, `${keyName(user)} started a transfer into ${this.holding?.name}.<br>`, InvestigateSubject.Atmos);
        changed = true;
        break;
      case "direction":
        if (this.direction === PUMP_OUT) this.direction = PUMP_IN;
        else {
          if (this.on && this.holding) investigateLog(this, `${keyName(user)} started a transfer into ${this.holding.name}.<br>`, InvestigateSubject.Atmos);
          this.direction = PUMP_OUT;
        }
        changed = true;
        break;
      case "pressure": {
        const p = params.pressure;
        let pressure: number | null;
        if (p === "reset") pressure = PUMP_DEFAULT_PRESSURE;
        else if (p === "min") pressure = PUMP_MIN_PRESSURE;
        else if (p === "max") pressure = PUMP_MAX_PRESSURE;
        else pressure = numericParam(params, "pressure", PUMP_MAX_PRESSURE);
        if (pressure !== null && this.pump) {
          this.pump.targetPressure = clamp(Math.round(pressure), PUMP_MIN_PRESSURE, PUMP_MAX_PRESSURE);
          investigateLog(this, `was set to ${this.pump.targetPressure} kPa by ${keyName(user)}.`, InvestigateSubject.Atmos);
          changed = true;
        }
        break;
      }
      case "eject":
        if (this.holding) {
          this.replaceTank(user, false);
          changed = true;
        }
        break;
    }
    this.updateIcon();
    return changed;
  }
}

const SCRUBBING_DEFAULT = ["plasma", "co2", "n2o", "bz", "no2", "tritium", "nob", "water_vapor"];

/** portable_atmospherics/scrubber: filters the listed gases out of the room (or a held tank) into its tank */
export class PortableScrubber extends PortableAtmospherics {
  override type = "/obj/machinery/portable_atmospherics/scrubber";
  override density = true;
  on = false;
  volumeRate = 1000;
  overpressureM = 80;
  override volume = 1000;
  scrubbing: string[] = [...SCRUBBING_DEFAULT];
  override uiSize: [number, number] = [420, 435];
  override initialize() {
    super.initialize();
    this.scrubbing = (Array.isArray(this.scrubbing) ? this.scrubbing : SCRUBBING_DEFAULT).map((g) => gasId(String(g)));
  }
  override destroy() {
    const T = this.getTurf();
    if (T) {
      assumeAir(T, this.airContents);
      airUpdate(T, false);
    }
    super.destroy();
  }
  private scrubOverlays: Overlay[] = [];
  override updateIconState() {
    this.iconState = `pscrubber:${this.on ? 1 : 0}`;
    this.scrubOverlays = [];
    if (this.holding) this.scrubOverlays.push({ icon: this.icon, state: "scrubber-open" });
    if (this.connectedPort) this.scrubOverlays.push({ icon: this.icon, state: "scrubber-connector" });
  }
  override buildOverlays() {
    return this.scrubOverlays;
  }
  override processAtmos() {
    super.processAtmos();
    if (!this.on) return undefined;
    if (this.holding) this.scrub(this.holding.air);
    else {
      const T = this.getTurf();
      if (T) this.scrub(returnAir(T));
    }
    return undefined;
  }
  scrub(mixture: GasMixture) {
    if (this.airContents.pressure() >= this.overpressureM * ONE_ATMOSPHERE) return;
    const transferMoles = Math.min(1, this.volumeRate / mixture.volume) * mixture.totalMoles();
    const filtering = mixture.remove(transferMoles);
    const filtered = new GasMixture();
    if (!filtering) return;
    filtered.temperature = filtering.temperature;
    for (const gas of this.scrubbing) {
      if (!(gas in filtering.gases)) continue;
      filtered.gases[gas] = filtering.gases[gas];
      filtering.gases[gas] = 0;
    }
    filtering.garbageCollect();
    this.airContents.merge(filtered);
    mixture.merge(filtering);
    if (!this.holding) airUpdate(this, false);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (!this.isOperational()) return;
    if (prob(50 / severity)) this.on = !this.on;
    this.updateIcon();
  }
  override replaceTank(user: Mob | null, closeValve: boolean, newTank: HeldTank | null = null) {
    const r = super.replaceTank(user, closeValve, newTank);
    if (r) {
      if (closeValve) {
        if (this.on) {
          this.on = false;
          this.updateIcon();
        }
      } else if (this.on && this.holding) investigateLog(this, `${keyName(user)} started a transfer into ${this.holding.name}.<br>`, InvestigateSubject.Atmos);
    }
    return r;
  }
  uiData() {
    const r = (n: number) => Math.round(n || 0);
    return page([
      row("Pressure", `${r(this.airContents.pressure())} kPa`),
      row("Port", this.connectedPort ? "Connected" : "Not Connected"),
      row("Power", btn("power", this.on ? "On" : "Off", {}, this.on)),
      row("Filters", Object.values(GASES).map((g) => btn("toggle_filter", e(g.name), { val: g.id }, this.scrubbing.includes(g.id))).join(" ")),
      row("Holding Tank", this.holding ? `${e(this.holding.name)} (${r(this.holding.air.pressure())} kPa) ${btn("eject", "Eject")}` : "No Holding Tank"),
    ]);
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    let changed = false;
    switch (action) {
      case "power":
        this.on = !this.on;
        changed = true;
        break;
      case "eject":
        if (this.holding) {
          this.replaceTank(user, false);
          changed = true;
        }
        break;
      case "toggle_filter": {
        const g = gasId(String(params.val));
        const i = this.scrubbing.indexOf(g);
        if (i >= 0) this.scrubbing.splice(i, 1);
        else this.scrubbing.push(g);
        changed = true;
        break;
      }
    }
    this.updateIcon();
    return changed;
  }
}

/** scrubber/huge: the big stationary scrubbers, which also work the tiles around them */
export class HugeScrubber extends PortableScrubber {
  override type = "/obj/machinery/portable_atmospherics/scrubber/huge";
  override anchored = true;
  override activePowerUsage = 500;
  override idlePowerUsage = 10;
  override overpressureM = 200;
  override volumeRate = 1500;
  override volume = 50000;
  movable = false;
  override updateIconState() {
    this.iconState = `scrubber:${this.on ? 1 : 0}`;
  }
  override buildOverlays() {
    return [];
  }
  override process(seconds: number) {
    // Huge scrubbers draw power like a machine
    return Machinery.prototype.process.call(this, seconds);
  }
  override processAtmos() {
    if ((!this.anchored && !this.movable) || !this.isOperational()) {
      this.on = false;
      this.updateIcon();
    }
    this.usePower = this.on ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    if (!this.on) return undefined;
    super.processAtmos();
    if (!this.holding) {
      const T = this.getTurf();
      if (T) for (const AT of getAtmosAdjacentTurfs(T, true)) this.scrub(returnAir(AT));
    }
    return undefined;
  }
  /** default_unfasten_wrench(); unanchoring a fixed one switches it off */
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W.isTool("wrench")) {
      user.toChat(`<span class='notice'>You begin ${this.anchored ? "un" : ""}securing ${e(this.name)}...</span>`);
      W.playSound("sound/items/ratchet.ogg", 50, true);
      if (await W.useTool(this, user, 20, 50)) {
        this.anchored = !this.anchored;
        user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
        if (!this.movable) this.on = false;
      }
      return true;
    }
    return super.attackBy(W, user, params);
  }
  override powerChange() {
    Machinery.prototype.powerChange.call(this);
  }
}

registerType("/obj/machinery/portable_atmospherics", PortableAtmospherics as unknown as new () => PortableAtmospherics);
registerType("/obj/machinery/portable_atmospherics/canister", Canister);
registerType("/obj/machinery/portable_atmospherics/pump", PortablePump);
registerType("/obj/machinery/portable_atmospherics/scrubber", PortableScrubber);
registerType("/obj/machinery/portable_atmospherics/scrubber/huge", HugeScrubber);
