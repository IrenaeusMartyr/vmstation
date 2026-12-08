// Unary atmos devices, ported from modules/atmospherics/machinery/components/unary_devices: the air vent, the
// scrubber, the outlet injector, the portables connector, pressure tanks, heat exchangers and the thermomachines
// (freezers and heaters). Vents and scrubbers on the atmos control frequency report to their area's air alarms
// over the radio and take their commands the same way.
import type { Overlay } from "@vmstation/shared";
import { turnAround, turnDir } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { IDLE_POWER_USE, ACTIVE_POWER_USE } from "../machinery/machinery";
import { partRating } from "../machinery/construction";
import { openUI } from "../ui";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { Living } from "../mobs/living";
import { UnaryComponent, getpipeimage, canUseTopicClose, MAX_TRANSFER_RATE, PIPING_ONE_PER_TURF, PIPING_DEFAULT_LAYER_ONLY, PIPING_LAYER_DEFAULT, PIPING_LAYER_P_X, PIPING_LAYER_P_Y, Pipeline } from "./atmosmachinery";
import { GasMixture, GASES, gasId, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION, T20C, T0C, TCMB } from "./gas";
import { SSair, assumeAir, removeAir, returnAir, airUpdate, getAtmosAdjacentTurfs } from "./air";
import { SSradio, Signal, RadioFrequency, FREQ_ATMOS_CONTROL, RADIO_FROM_AIRALARM, RADIO_TO_AIRALARM } from "../radio_frequency";
import { row, btn, page, numericParam, clamp } from "./atmos_ui";
import { addFingerprint } from "../forensics";
import type { Turf } from "../../engine/turf";


const EXT_BOUND = 1;
const INT_BOUND = 2;
const NO_BOUND = 3;
const SIPHONING = 0;
const RELEASING = 1;
const SCRUBBING = 1;

/** The cap over a unary device's pipe connection */
function capImage(D: UnaryComponent, state: string, shifted = true): Overlay {
  return getpipeimage(D.icon, state, D.initializeDirections, null, shifted ? D.pipingLayer : PIPING_LAYER_DEFAULT);
}

/** Shared by vents and scrubbers: welding, the turn-it-off-first wrench check and the crawl-through rules */
abstract class VentBase extends UnaryComponent {
  override canUnwrench = 1;
  override level = 1;
  idTag: string | null = null;
  frequency = FREQ_ATMOS_CONTROL;
  radioConnection: RadioFrequency | null = null;
  radioFilterOut: string | null = null;
  radioFilterIn: string | null = null;
  abstract readonly ventNoun: string;

  override initialize() {
    super.initialize();
    if (!this.idTag) this.idTag = this.assignUidVents();
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    if (this.frequency) this.radioConnection = SSradio.addObject(this, this.frequency, this.radioFilterIn);
  }
  override canUnwrenchBy(user: Mob) {
    if (!super.canUnwrenchBy(user)) return false;
    if (this.on && this.isOperational()) {
      user.toChat(`<span class='warning'>You cannot unwrench ${e(this.name)}, turn it off first!</span>`);
      return false;
    }
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.welded) l.push("It seems welded shut.");
    return l;
  }
  override canCrawlThrough() {
    return !this.welded;
  }
  /** AltClick(): ventcrawlers climb in (mobs/ventcrawl.ts) */
  override altClick(user: Mob) {
    const out = { handled: false };
    world.events.emit("ventAltClick", user, this, out);
    return out.handled;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  override async welderAct(user: Mob, I: Item) {
    if (!(I as Item & { toolStartCheck?(u: Mob, amount: number): boolean }).toolStartCheck?.(user, 0) && !(I as Item & { isOn?(): boolean }).isOn?.()) return true;
    user.toChat(this.ventNoun === "vent" ? "<span class='notice'>You begin welding the vent...</span>" : "<span class='notice'>Now welding the scrubber.</span>");
    if (await I.useTool(this, user, 20, 50)) {
      if (!this.welded) {
        user.visibleMessage(this.ventNoun === "vent" ? `${e(user.name)} welds the vent shut.` : `${e(user.name)} welds the scrubber shut.`, this.ventNoun === "vent" ? "<span class='notice'>You weld the vent shut.</span>" : "You weld the scrubber shut.", this.ventNoun === "vent" ? "<span class='italics'>You hear welding.</span>" : "You hear welding.");
        this.welded = true;
      } else {
        user.visibleMessage(this.ventNoun === "vent" ? `${e(user.name)} unwelded the vent.` : `${e(user.name)} unwelds the scrubber.`, this.ventNoun === "vent" ? "<span class='notice'>You unweld the vent.</span>" : "You unweld the scrubber.", this.ventNoun === "vent" ? "<span class='italics'>You hear welding.</span>" : "You hear welding.");
        this.welded = false;
      }
      this.updateIcon();
      investigateLog(this, `was ${this.welded ? "welded shut" : "unwelded"} by ${keyName(user)}`, InvestigateSubject.Atmos);
      addFingerprint(this, user);
    }
    return true;
  }
  /** attack_alien(): xenos claw welded vents open */
  override async attackAlien(user: Mob) {
    if (!this.welded || !(await user.doAfter(20, this))) return true;
    user.visibleMessage(`${e(user.name)} furiously claws at ${e(this.name)}!`, `You manage to clear away the stuff blocking the ${this.ventNoun === "vent" ? "vent" : "scrubber."}`, "You hear loud scraping noises.");
    this.welded = false;
    this.updateIcon();
    this.playSound("sound/weapons/bladeslice.ogg", 100, true);
    return true;
  }
}

/** unary/vent_pump: releases pipe air into the room up to a pressure (or siphons it out) */
export class VentPump extends VentBase {
  override type = "/obj/machinery/atmospherics/components/unary/vent_pump";
  readonly ventNoun = "vent";
  override usePower = IDLE_POWER_USE;
  pumpDirection = RELEASING;
  pressureChecks = EXT_BOUND;
  externalPressureBound = ONE_ATMOSPHERE;
  internalPressureBound = 0;
  override pipeState = "uvent";

  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/atmospherics/components/unary/vent_pump/high_volume") && this.airs[0]) this.airs[0].volume = 1000;
  }
  override destroy() {
    const A = this.getTurf()?.area;
    if (A && this.idTag) {
      A.airVentNames.delete(this.idTag);
      A.airVentInfo.delete(this.idTag);
    }
    SSradio.removeObject(this, this.frequency);
    this.radioConnection = null;
    super.destroy();
  }
  override updateIconNopipes() {
    this.deviceOverlays = this.showpipe ? [capImage(this, "vent_cap")] : [];
    if (this.welded) {
      this.iconState = "vent_welded";
      return;
    }
    if (!this.nodes[0] || !this.on || !this.isOperational()) {
      if (this.iconState === "vent_welded") {
        this.iconState = "vent_off";
        return;
      }
      this.iconState = this.pumpDirection & RELEASING ? "vent_out-off" : "vent_in-off";
      return;
    }
    // The original compares against ("vent_out-off" || ...), which is only "vent_out-off"
    if (this.iconState === "vent_out-off") {
      this.iconState = this.pumpDirection & RELEASING ? "vent_out" : "vent_in";
      this.flick(this.pumpDirection & RELEASING ? "vent_out-starting" : "vent_in-starting");
      return;
    }
    this.iconState = this.pumpDirection & RELEASING ? "vent_out" : "vent_in";
  }
  override processAtmos() {
    if (!this.isOperational()) return undefined;
    if (!this.nodes[0]) this.on = false;
    if (!this.on || this.welded) return undefined;
    const airContents = this.airs[0];
    const T = this.getTurf();
    if (!airContents || !T) return undefined;
    const environment = returnAir(T);
    const environmentPressure = environment.pressure();
    if (this.pumpDirection & RELEASING) {
      let pressureDelta = 10000;
      if (this.pressureChecks & EXT_BOUND) pressureDelta = Math.min(pressureDelta, this.externalPressureBound - environmentPressure);
      if (this.pressureChecks & INT_BOUND) pressureDelta = Math.min(pressureDelta, airContents.pressure() - this.internalPressureBound);
      if (pressureDelta > 0 && airContents.temperature > 0) {
        const transferMoles = (pressureDelta * environment.volume) / (airContents.temperature * R_IDEAL_GAS_EQUATION);
        assumeAir(T, airContents.remove(transferMoles));
        airUpdate(this, false);
      }
    } else {
      let pressureDelta = 10000;
      if (this.pressureChecks & EXT_BOUND) pressureDelta = Math.min(pressureDelta, environmentPressure - this.externalPressureBound);
      if (this.pressureChecks & INT_BOUND) pressureDelta = Math.min(pressureDelta, this.internalPressureBound - airContents.pressure());
      if (pressureDelta > 0 && environment.temperature > 0) {
        const transferMoles = (pressureDelta * airContents.volume) / (environment.temperature * R_IDEAL_GAS_EQUATION);
        airContents.merge(removeAir(T, transferMoles));
        airUpdate(this, false);
      }
    }
    this.updateParents();
    return undefined;
  }
  broadcastStatus() {
    if (!this.radioConnection || !this.idTag) return;
    const data = {
      tag: this.idTag,
      frequency: this.frequency,
      device: "VP",
      timestamp: world.time,
      power: this.on,
      direction: this.pumpDirection ? "release" : "siphon",
      checks: this.pressureChecks,
      internal: this.internalPressureBound,
      external: this.externalPressureBound,
      sigtype: "status",
    };
    const A = this.getTurf()?.area;
    if (A) {
      if (!A.airVentNames.has(this.idTag)) {
        this.name = `${A.name} vent pump #${A.airVentNames.size + 1}`;
        A.airVentNames.set(this.idTag, this.name);
      }
      A.airVentInfo.set(this.idTag, data);
    }
    this.radioConnection.postSignal(this, new Signal(data), this.radioFilterOut);
  }
  override atmosinit(nodeConnects?: number[]) {
    this.radioFilterIn = this.frequency === FREQ_ATMOS_CONTROL ? RADIO_FROM_AIRALARM : null;
    this.radioFilterOut = this.frequency === FREQ_ATMOS_CONTROL ? RADIO_TO_AIRALARM : null;
    if (this.frequency) this.setFrequency(this.frequency);
    this.broadcastStatus();
    super.atmosinit(nodeConnects);
  }
  receiveSignal(signal: Signal) {
    if (!this.isOperational()) return;
    const d = signal.data;
    if (!d.tag || d.tag !== this.idTag || d.sigtype !== "command") return;
    const sender = d.user as Atom | undefined;
    const n = (v: unknown) => Number(v) || 0;
    if ("purge" in d) {
      this.pressureChecks &= ~EXT_BOUND;
      this.pumpDirection = SIPHONING;
    }
    if ("stabilize" in d) {
      this.pressureChecks |= EXT_BOUND;
      this.pumpDirection = RELEASING;
    }
    if ("power" in d) this.on = !!n(d.power);
    if ("power_toggle" in d) this.on = !this.on;
    if ("checks" in d) {
      const old = this.pressureChecks;
      this.pressureChecks = n(d.checks);
      if (this.pressureChecks !== old) investigateLog(this, `pressure checks were set to ${this.pressureChecks} by ${keyName(sender)}`, InvestigateSubject.Atmos);
    }
    if ("checks_toggle" in d) this.pressureChecks = this.pressureChecks ? 0 : NO_BOUND;
    if ("direction" in d) this.pumpDirection = n(d.direction);
    if ("set_internal_pressure" in d) {
      const old = this.internalPressureBound;
      this.internalPressureBound = clamp(n(d.set_internal_pressure), 0, ONE_ATMOSPHERE * 50);
      if (old !== this.internalPressureBound) investigateLog(this, `internal pressure was set to ${this.internalPressureBound} by ${keyName(sender)}`, InvestigateSubject.Atmos);
    }
    if ("set_external_pressure" in d) {
      const old = this.externalPressureBound;
      this.externalPressureBound = clamp(n(d.set_external_pressure), 0, ONE_ATMOSPHERE * 50);
      if (old !== this.externalPressureBound) investigateLog(this, `external pressure was set to ${this.externalPressureBound} by ${keyName(sender)}`, InvestigateSubject.Atmos);
    }
    if ("reset_external_pressure" in d) this.externalPressureBound = ONE_ATMOSPHERE;
    if ("reset_internal_pressure" in d) this.internalPressureBound = 0;
    if ("adjust_internal_pressure" in d) this.internalPressureBound = clamp(this.internalPressureBound + n(d.adjust_internal_pressure), 0, ONE_ATMOSPHERE * 50);
    if ("adjust_external_pressure" in d) this.externalPressureBound = clamp(this.externalPressureBound + n(d.adjust_external_pressure), 0, ONE_ATMOSPHERE * 50);
    if ("init" in d) {
      this.name = String(d.init);
      return;
    }
    if ("status" in d) return void this.broadcastStatus();
    this.broadcastStatus();
    this.updateIcon();
  }
}

/** unary/vent_scrubber: filters gases out of the room into the waste loop, or siphons everything */
export class Scrubber extends VentBase {
  override type = "/obj/machinery/atmospherics/components/unary/vent_scrubber";
  readonly ventNoun = "scrubber";
  override usePower = IDLE_POWER_USE;
  override idlePowerUsage = 10;
  override activePowerUsage = 60;
  /** 0 siphoning, 1 scrubbing */
  scrubbing = SCRUBBING;
  /** Gas ids to filter (the original keeps /datum/gas paths; mappers may give ids) */
  filterTypes: string[] = ["co2"];
  volumeRate = 200;
  /** Acts on the 3x3 area around it */
  widenet: boolean | number = 0;
  adjacentTurfs: Turf[] = [];
  override pipeState = "scrubber";

  override initialize() {
    super.initialize();
    this.filterTypes = (Array.isArray(this.filterTypes) ? this.filterTypes : []).map((f) => gasId(String(f)));
  }
  override destroy() {
    const A = this.getTurf()?.area;
    if (A && this.idTag) {
      A.airScrubNames.delete(this.idTag);
      A.airScrubInfo.delete(this.idTag);
    }
    SSradio.removeObject(this, this.frequency);
    this.radioConnection = null;
    this.adjacentTurfs = [];
    super.destroy();
  }
  /** auto_use_power(): a scrubber's draw grows with each filter and with widenet */
  override process(seconds: number) {
    if (this.widenet) this.checkTurfs();
    if (!this.on || this.welded || !this.isOperational() || !this.powered()) return undefined;
    let amount = this.idlePowerUsage;
    if (this.scrubbing & SCRUBBING) amount += this.idlePowerUsage * this.filterTypes.length;
    else amount = this.activePowerUsage;
    if (this.widenet) amount += amount * (this.adjacentTurfs.length * (this.adjacentTurfs.length / 2));
    this.usePowerOnce(amount);
    void seconds;
    return undefined;
  }
  override updateIconNopipes() {
    this.deviceOverlays = this.showpipe ? [capImage(this, "scrub_cap")] : [];
    if (this.welded) this.iconState = "scrub_welded";
    else if (!this.nodes[0] || !this.on || !this.isOperational()) this.iconState = "scrub_off";
    else if (this.scrubbing & SCRUBBING) this.iconState = this.widenet ? "scrub_wide" : "scrub_on";
    else this.iconState = "scrub_purge";
  }
  override setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    this.radioConnection = SSradio.addObject(this, this.frequency, this.radioFilterIn);
  }
  broadcastStatus() {
    if (!this.radioConnection || !this.idTag) return false;
    const fTypes = Object.values(GASES).map((g) => ({ gas_id: g.id, gas_name: g.name, enabled: this.filterTypes.includes(g.id) }));
    const data = { tag: this.idTag, frequency: this.frequency, device: "VS", timestamp: world.time, power: this.on, scrubbing: this.scrubbing, widenet: this.widenet, filter_types: fTypes, sigtype: "status" };
    const A = this.getTurf()?.area;
    if (A) {
      if (!A.airScrubNames.has(this.idTag)) {
        this.name = `${A.name} air scrubber #${A.airScrubNames.size + 1}`;
        A.airScrubNames.set(this.idTag, this.name);
      }
      A.airScrubInfo.set(this.idTag, data);
    }
    this.radioConnection.postSignal(this, new Signal(data), this.radioFilterOut);
    return true;
  }
  override atmosinit(nodeConnects?: number[]) {
    const initialFrequency = Number(initial(this.type, "frequency") ?? FREQ_ATMOS_CONTROL);
    this.radioFilterIn = this.frequency === initialFrequency ? RADIO_FROM_AIRALARM : null;
    this.radioFilterOut = this.frequency === initialFrequency ? RADIO_TO_AIRALARM : null;
    if (this.frequency) this.setFrequency(this.frequency);
    this.broadcastStatus();
    this.checkTurfs();
    super.atmosinit(nodeConnects);
  }
  override processAtmos() {
    if (this.welded || !this.isOperational()) return false;
    if (!this.nodes[0] || !this.on) {
      this.on = false;
      return false;
    }
    this.scrub(this.getTurf());
    if (this.widenet) for (const tile of this.adjacentTurfs) this.scrub(tile);
    return true;
  }
  scrub(tile: Turf | null) {
    if (!tile) return false;
    const environment = returnAir(tile);
    const airContents = this.airs[0];
    if (!airContents) return false;
    if (airContents.pressure() >= 50 * ONE_ATMOSPHERE) return false;
    if (this.scrubbing & SCRUBBING) {
      if (this.filterTypes.some((g) => g in environment.gases)) {
        const transferMoles = Math.min(1, this.volumeRate / environment.volume) * environment.totalMoles();
        const removed = removeAir(tile, transferMoles);
        if (!removed) return false;
        const filteredOut = new GasMixture();
        filteredOut.temperature = removed.temperature;
        for (const gas of this.filterTypes) {
          if (!(gas in removed.gases)) continue;
          filteredOut.gases[gas] = removed.gases[gas];
          removed.gases[gas] = 0;
        }
        removed.garbageCollect();
        airContents.merge(filteredOut);
        assumeAir(tile, removed);
        airUpdate(tile, false);
      }
    } else {
      const transferMoles = environment.totalMoles() * (this.volumeRate / environment.volume);
      airContents.merge(removeAir(tile, transferMoles));
      airUpdate(tile, false);
    }
    this.updateParents();
    return true;
  }
  /** check_turfs(): the open cardinal turfs, and diagonals that share air with both of their cardinals */
  checkTurfs() {
    const T = this.getTurf();
    this.adjacentTurfs = T ? getAtmosAdjacentTurfs(T, true) : [];
  }
  receiveSignal(signal: Signal) {
    const d = signal.data;
    if (!this.isOperational() || !d.tag || d.tag !== this.idTag || d.sigtype !== "command") return;
    const sender = d.user as Atom | undefined;
    const n = (v: unknown) => Number(v) || 0;
    if ("power" in d) this.on = !!n(d.power);
    if ("power_toggle" in d) this.on = !this.on;
    if ("widenet" in d) this.widenet = n(d.widenet);
    if ("toggle_widenet" in d) this.widenet = !this.widenet;
    const oldScrubbing = this.scrubbing;
    if ("scrubbing" in d) this.scrubbing = n(d.scrubbing);
    if ("toggle_scrubbing" in d) this.scrubbing = this.scrubbing ? 0 : 1;
    if (this.scrubbing !== oldScrubbing) investigateLog(this, `was toggled to ${this.scrubbing ? "scrubbing" : "siphon"} mode by ${keyName(sender)}`, InvestigateSubject.Atmos);
    if ("toggle_filter" in d) {
      const g = gasId(String(d.toggle_filter));
      const i = this.filterTypes.indexOf(g);
      if (i >= 0) this.filterTypes.splice(i, 1);
      else this.filterTypes.push(g);
    }
    if ("set_filters" in d) this.filterTypes = (d.set_filters as unknown[]).map((g) => gasId(String(g)));
    if ("init" in d) {
      this.name = String(d.init);
      return;
    }
    if ("status" in d) return void this.broadcastStatus();
    this.broadcastStatus();
    this.updateIcon();
  }
}

/** unary/outlet_injector: pours its pipe's gas into the room; atmos consoles control the tank injectors by radio */
export class OutletInjector extends UnaryComponent {
  override type = "/obj/machinery/atmospherics/components/unary/outlet_injector";
  override usePower = IDLE_POWER_USE;
  override canUnwrench = 1;
  override shiftUnderlayOnly = false;
  override level = 1;
  override pipeState = "injector";
  injecting = 0;
  volumeRate = 50;
  frequency = 0;
  radioConnection: RadioFrequency | null = null;
  uiKind = "tgui_page";
  uiSize: [number, number] = [310, 115];
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }
  override updateIconNopipes() {
    // Everything is already shifted, so the cap isn't
    this.deviceOverlays = this.showpipe ? [getpipeimage(this.icon, "inje_cap", this.initializeDirections)] : [];
    this.iconState = !this.nodes[0] || !this.on || !this.isOperational() ? "inje_off" : "inje_on";
  }
  override powerChange() {
    const old = this.stat;
    super.powerChange();
    if (old !== this.stat) this.updateIcon();
  }
  override processAtmos() {
    this.injecting = 0;
    if (!this.on || !this.isOperational()) return undefined;
    const airContents = this.airs[0];
    const T = this.getTurf();
    if (!airContents || !T) return undefined;
    if (airContents.temperature > 0) {
      const transferMoles = (airContents.pressure() * this.volumeRate) / (airContents.temperature * R_IDEAL_GAS_EQUATION);
      assumeAir(T, airContents.remove(transferMoles));
      airUpdate(this, false);
      this.updateParents();
    }
    return undefined;
  }
  /** inject(): one puff while switched off */
  inject() {
    if (this.on || this.injecting || !this.isOperational()) return;
    const airContents = this.airs[0];
    const T = this.getTurf();
    if (!airContents || !T) return;
    this.injecting = 1;
    if (airContents.temperature > 0) {
      const transferMoles = (airContents.pressure() * this.volumeRate) / (airContents.temperature * R_IDEAL_GAS_EQUATION);
      assumeAir(T, airContents.remove(transferMoles));
      this.updateParents();
    }
    this.flick("inje_inject");
  }
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    if (this.frequency) this.radioConnection = SSradio.addObject(this, this.frequency);
  }
  broadcastStatus() {
    this.radioConnection?.postSignal(this, new Signal({ tag: this.mapId, device: "AO", power: this.on, volume_rate: this.volumeRate, sigtype: "status" }));
  }
  override atmosinit(nodeConnects?: number[]) {
    this.setFrequency(this.frequency);
    this.broadcastStatus();
    super.atmosinit(nodeConnects);
  }
  receiveSignal(signal: Signal) {
    const d = signal.data;
    if (!d.tag || d.tag !== this.mapId || d.sigtype !== "command") return;
    if ("power" in d) this.on = !!Number(d.power);
    if ("power_toggle" in d) this.on = !this.on;
    if ("inject" in d) {
      this.inject();
      return;
    }
    if ("set_volume_rate" in d) this.volumeRate = clamp(Number(d.set_volume_rate) || 0, 0, this.airs[0]?.volume ?? 200);
    this.addTimer(() => this.broadcastStatus(), 2);
    if (!("status" in d)) this.updateIcon();
  }
  override canUnwrenchBy(user: Mob) {
    if (!super.canUnwrenchBy(user)) return false;
    if (this.on && this.isOperational()) {
      user.toChat(`<span class='warning'>You cannot unwrench ${e(this.name)}, turn it off first!</span>`);
      return false;
    }
    return true;
  }
  override attackHand(user: Mob) {
    if (!this.uiAllowed(user)) return true;
    openUI(user, this);
    return true;
  }
  uiData() {
    return page([
      row("Power", btn("power", this.on ? "On" : "Off", {}, !!this.on)),
      row("Transfer Rate", `${btn("rate", `${Math.round(this.volumeRate)} L/s`, { rate: "input" }, false, `New transfer rate (0-${MAX_TRANSFER_RATE} L/s):`)} ${btn("rate", "Max", { rate: "max" }, this.volumeRate >= MAX_TRANSFER_RATE)}`),
    ]);
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.uiAllowed(user)) return false;
    let changed = false;
    if (action === "power") {
      this.on = !this.on;
      investigateLog(this, `was turned ${this.on ? "on" : "off"} by ${keyName(user)}`, InvestigateSubject.Atmos);
      changed = true;
    } else if (action === "rate") {
      const v = numericParam(params, "rate", MAX_TRANSFER_RATE);
      if (v !== null) {
        this.volumeRate = clamp(v, 0, MAX_TRANSFER_RATE);
        investigateLog(this, `was set to ${this.volumeRate} L/s by ${keyName(user)}`, InvestigateSubject.Atmos);
        changed = true;
      }
    }
    this.updateIcon();
    this.broadcastStatus();
    return changed;
  }
}

type PortableDevice = Atom & { airContents: GasMixture; disconnect(): void };

/** unary/portables_connector: canisters and portable pumps wrench onto it to join the pipe network */
export class PortablesConnector extends UnaryComponent {
  override type = "/obj/machinery/atmospherics/components/unary/portables_connector";
  override canUnwrench = 1;
  override usePower = 0;
  override level = 0;
  override pipeFlags = PIPING_ONE_PER_TURF;
  override pipeState = "connector";
  connectedDevice: PortableDevice | null = null;
  override initialize() {
    super.initialize();
    if (this.airs[0]) this.airs[0].volume = 0;
  }
  override destroy() {
    this.connectedDevice?.disconnect();
    super.destroy();
  }
  override updateIconNopipes() {
    this.iconState = "connector";
    this.deviceOverlays = this.showpipe ? [capImage(this, "connector_cap")] : [];
  }
  override processAtmos() {
    if (!this.connectedDevice) return undefined;
    this.updateParents();
    return undefined;
  }
  override canUnwrenchBy(user: Mob) {
    if (!super.canUnwrenchBy(user)) return false;
    if (this.connectedDevice) {
      user.toChat(`<span class='warning'>You cannot unwrench ${e(this.name)}, detach ${e(this.connectedDevice.name)} first!</span>`);
      return false;
    }
    return true;
  }
  /** reconcile_air(): a connected canister's gas evens out with the pipe */
  override reconcileLinks(_PL: Pipeline[], GL: GasMixture[]) {
    if (this.connectedDevice) GL.push(this.connectedDevice.airContents);
  }
}

/** unary/tank: a pressure tank full of one gas at 25 atmospheres */
export class PressureTank extends UnaryComponent {
  override type = "/obj/machinery/atmospherics/components/unary/tank";
  override maxIntegrity = 800;
  override density = true;
  override pipeFlags = PIPING_ONE_PER_TURF;
  volume = 10000;
  gasType: string | null = null;
  override initialize() {
    super.initialize();
    const air = this.airs[0]!;
    air.volume = this.volume;
    air.temperature = T20C;
    const airContents = () => (25 * ONE_ATMOSPHERE * air.volume) / (R_IDEAL_GAS_EQUATION * air.temperature);
    if (this.gasType) {
      const id = gasId(String(this.gasType));
      air.gases[id] = airContents();
      this.name = `${this.name} (${GASES[id]?.name ?? id})`;
    }
    if (this.isType("/obj/machinery/atmospherics/components/unary/tank/air")) {
      air.gases.o2 = airContents() * 0.2;
      air.gases.n2 = airContents() * 0.8;
    }
    this.setPipingLayer(this.pipingLayer);
  }
}

/** unary/heat_exchanger: two exchangers facing each other even out their temperatures */
export class HeatExchanger extends UnaryComponent {
  override type = "/obj/machinery/atmospherics/components/unary/heat_exchanger";
  override canUnwrench = 1;
  override shiftUnderlayOnly = false;
  override pipeState = "heunary";
  partner: HeatExchanger | null = null;
  updateCycle = 0;
  override updateIconState() {
    if (this.nodes[0]) {
      this.iconState = "he1";
      if (this.nodes[0].color) this.color = this.nodes[0].color;
    } else this.iconState = "he0";
    this.pixelX = this.dir & (1 | 2) ? (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_X : 0;
    this.pixelY = this.dir & (4 | 8) ? (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_Y : 0;
  }
  override buildOverlays() {
    return [];
  }
  override atmosinit(nodeConnects?: number[]) {
    if (!this.partner) {
      const T = this.getTurf()?.getStep(turnAround(this.dir));
      for (const target of T?.contents ?? []) {
        if (!(target instanceof HeatExchanger)) continue;
        // target.dir & get_dir(src, target)
        if (target.dir & turnAround(this.dir)) {
          this.partner = target;
          target.partner = this;
          break;
        }
      }
    }
    super.atmosinit(nodeConnects);
  }
  override processAtmos() {
    if (!this.partner || SSair.timesFired <= this.updateCycle) return undefined;
    this.updateCycle = SSair.timesFired;
    this.partner.updateCycle = SSair.timesFired;
    const air = this.airs[0];
    const partnerAir = this.partner.airs[0];
    if (!air || !partnerAir) return undefined;
    const airHc = air.heatCapacity();
    const otherHc = partnerAir.heatCapacity();
    const combined = airHc + otherHc;
    const oldTemp = air.temperature;
    const otherOldTemp = partnerAir.temperature;
    if (combined > 0) {
      const newTemp = (partnerAir.temperature * otherHc + airHc * air.temperature) / combined;
      air.temperature = newTemp;
      partnerAir.temperature = newTemp;
    }
    if (Math.abs(oldTemp - air.temperature) > 1) this.updateParents();
    if (Math.abs(otherOldTemp - partnerAir.temperature) > 1) this.partner.updateParents();
    return undefined;
  }
}

/** unary/thermomachine: a freezer or heater that pulls its pipe's gas towards a set temperature */
export class Thermomachine extends UnaryComponent {
  override type = "/obj/machinery/atmospherics/components/unary/thermomachine";
  override density = true;
  override maxIntegrity = 300;
  override pipeFlags = PIPING_ONE_PER_TURF | PIPING_DEFAULT_LAYER_ONLY;
  iconStateOff = "freezer";
  iconStateOn = "freezer_1";
  iconStateOpen = "freezer-o";
  minTemperature = 0;
  maxTemperature = 0;
  targetTemperature = T20C;
  heatCapacity = 0;
  /** Mappers can disable interaction */
  interactive = true;
  uiKind = "tgui_page";
  uiSize: [number, number] = [400, 240];

  override initialize() {
    super.initialize();
    this.armor = { melee: 0, bullet: 0, laser: 0, energy: 100, bomb: 0, bio: 100, rad: 100, fire: 80, acid: 30 };
    this.initializeDirections = this.dir;
    this.refreshParts();
    if (this.isType("/obj/machinery/atmospherics/components/unary/thermomachine/freezer/on") && this.targetTemperature === Number(initial(this.type, "targetTemperature") ?? T20C)) this.targetTemperature = this.minTemperature;
    if (this.isType("/obj/machinery/atmospherics/components/unary/thermomachine/freezer/on/coldroom")) this.targetTemperature = T0C - 80;
  }
  override onConstruction() {
    super.onConstruction(null, this.dir);
  }
  /** RefreshParts(): matter bins set the heat capacity; lasers widen the temperature range */
  refreshParts() {
    const B = partRating(this, "/obj/item/stock_parts/matter_bin");
    this.heatCapacity = 5000 * (B - 1) ** 2;
    const L = partRating(this, "/obj/item/stock_parts/micro_laser");
    if (this.isType("/obj/machinery/atmospherics/components/unary/thermomachine/freezer")) {
      this.minTemperature = Math.max(T0C - (Number(initial(this.type, "minTemperature") ?? 170) + L * 15), TCMB);
    } else if (this.isType("/obj/machinery/atmospherics/components/unary/thermomachine/heater")) {
      this.maxTemperature = T20C + Number(initial(this.type, "maxTemperature") ?? 140) * L;
    }
  }
  override updateIconState() {
    super.updateIconState();
    if (this.panelOpen) this.iconState = this.iconStateOpen;
    else if (this.on && this.isOperational()) this.iconState = this.iconStateOn;
    else this.iconState = this.iconStateOff;
  }
  override updateIconNopipes() {
    this.deviceOverlays = this.showpipe ? [getpipeimage(this.icon, "scrub_cap", this.initializeDirections)] : [];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The thermostat is set to ${this.targetTemperature}K (${(T0C - this.targetTemperature) * -1}C).</span>`);
    if (user.adjacent(this) || user.isType("/mob/dead")) {
      l.push(`<span class='notice'>The status display reads: Efficiency <b>${(this.heatCapacity / 5000) * 100}%</b>.</span>`);
      l.push(`<span class='notice'>Temperature range <b>${this.minTemperature}K - ${this.maxTemperature}K (${(T0C - this.minTemperature) * -1}C - ${(T0C - this.maxTemperature) * -1}C)</b>.</span>`);
    }
    return l;
  }
  override processAtmos() {
    if (!this.on || !this.nodes[0]) return undefined;
    const airContents = this.airs[0];
    if (!airContents) return undefined;
    const airHc = airContents.heatCapacity();
    const combined = this.heatCapacity + airHc;
    const oldTemperature = airContents.temperature;
    if (combined > 0) airContents.temperature = (this.heatCapacity * this.targetTemperature + airHc * airContents.temperature) / combined;
    const delta = Math.abs(oldTemperature - airContents.temperature);
    if (delta > 1) {
      this.activePowerUsage = (this.heatCapacity * delta) / 10 + this.idlePowerUsage;
      this.updateParents();
    } else this.activePowerUsage = this.idlePowerUsage;
    return 1;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  /** default_deconstruction_screwdriver(), only while switched off */
  override screwdriverAct(user: Mob, tool: Item) {
    if (this.on) return false;
    return super.screwdriverAct(user, tool);
  }
  /** default_change_direction_wrench(): rotate with the panel open, then reconnect on the new side */
  override async wrenchAct(user: Mob, I: Item) {
    if (!this.panelOpen) return super.wrenchAct(user, I);
    I.playSound("sound/items/ratchet.ogg", 50, true);
    this.dir = turnDir(this.dir, 90);
    user.toChat(`<span class='notice'>You rotate ${e(this.name)}.</span>`);
    this.setInitDirections();
    const node = this.nodes[0];
    if (node) {
      node.disconnect(this);
      this.nodes[0] = null;
    }
    const p = this.parents[0];
    if (p) this.nullifyPipenet(p);
    this.atmosinit();
    const newNode = this.nodes[0];
    if (newNode) {
      newNode.atmosinit();
      newNode.addMember(this);
    }
    this.buildNetwork();
    return true;
  }
  override ctrlClick(user: Mob) {
    if (!(user instanceof Living) || !canUseTopicClose(user, this)) return false;
    this.on = !this.on;
    this.updateIcon();
    return true;
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !canUseTopicClose(user, this)) return false;
    if (this.isType("/obj/machinery/atmospherics/components/unary/thermomachine/freezer")) this.targetTemperature = this.minTemperature;
    else if (this.isType("/obj/machinery/atmospherics/components/unary/thermomachine/heater")) this.targetTemperature = this.maxTemperature;
    else return false;
    return true;
  }
  override attackHand(user: Mob) {
    if (!this.interactive || !this.uiAllowed(user)) return true;
    openUI(user, this);
    return true;
  }
  uiData() {
    const air1 = this.airs[0];
    const initialTarget = Number(initial(this.type, "targetTemperature") ?? T20C);
    return page([
      row("Temperature", `${(air1?.temperature ?? 0).toFixed(2)} K`),
      row("Pressure", `${(air1?.pressure() ?? 0).toFixed(2)} kPa`),
      row("Power", btn("power", this.on ? "On" : "Off", {}, !!this.on)),
      row(
        "Target Temperature",
        `${btn("target", "Min", { target: this.minTemperature })} ${btn("target", "-", { adjust: -10 })} ${btn("target", `${this.targetTemperature.toFixed(2)} K`, { target: "input" }, false, `Set new target (${this.minTemperature}-${this.maxTemperature} K):`)} ${btn("target", "+", { adjust: 10 })} ${btn("target", "Max", { target: this.maxTemperature })} ${btn("target", "Reset", { target: initialTarget })}`,
      ),
    ]);
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.interactive || !this.uiAllowed(user)) return false;
    let changed = false;
    if (action === "power") {
      this.on = !this.on;
      this.usePower = this.on ? ACTIVE_POWER_USE : IDLE_POWER_USE;
      investigateLog(this, `was turned ${this.on ? "on" : "off"} by ${keyName(user)}`, InvestigateSubject.Atmos);
      changed = true;
    } else if (action === "target") {
      const adjust = Number(params.adjust);
      let target: number | null = null;
      if (params.target === "input") target = params.value === undefined ? null : Number(params.value);
      else if (adjust) target = this.targetTemperature + adjust;
      else if (Number.isFinite(Number(params.target))) target = Number(params.target);
      if (target !== null && Number.isFinite(target)) {
        this.targetTemperature = clamp(target, this.minTemperature, this.maxTemperature);
        investigateLog(this, `was set to ${this.targetTemperature} K by ${keyName(user)}`, InvestigateSubject.Atmos);
        changed = true;
      }
    }
    this.updateIcon();
    return changed;
  }
}
void numericParam;

registerType("/obj/machinery/atmospherics/components/unary/vent_pump", VentPump);
registerType("/obj/machinery/atmospherics/components/unary/vent_scrubber", Scrubber);
registerType("/obj/machinery/atmospherics/components/unary/outlet_injector", OutletInjector);
registerType("/obj/machinery/atmospherics/components/unary/portables_connector", PortablesConnector);
registerType("/obj/machinery/atmospherics/components/unary/tank", PressureTank);
registerType("/obj/machinery/atmospherics/components/unary/heat_exchanger", HeatExchanger);
registerType("/obj/machinery/atmospherics/components/unary/thermomachine", Thermomachine);
