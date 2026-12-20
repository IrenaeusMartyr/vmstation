// telecomunications.dm, machine_interactions.dm, the telecomms machines and the two monitoring consoles. A headset's
// subspace signal reaches the receivers, which pass it to a hub (or a bus). The hub sends it to the buses, which have a
// processor decompress it and hand it to the server for their frequency to log; the server sends it back through the
// hub to the relays (each adding its z-level) and the broadcasters, which broadcast it to every radio on those levels
import { createHash } from "node:crypto";
import { world } from "../../engine/world";
import { globalProc } from "../../engine/datum";
import { addFingerprint } from "../forensics";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { inRange } from "../../engine/mob";
import { distance } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN, EMPED, NO_POWER_USE } from "./machinery";
import { Computer } from "./computer";
import type { UIHost } from "../ui";
import { prompts } from "../input";
import { Multitool } from "../items/multitool";
import { telecommsList, type Signal, type SignalReceiver, SubspaceSignal, VocalSignal } from "../broadcasting";
import { FREQ_SYNDICATE, MAX_FREQ, MIN_FREQ, Transmission, formatFrequency } from "../communications";
import { scramble } from "../languages";
import { MAX_MESSAGE_LEN } from "../speech";
import { gibberish, prob, rand, rejectBadText, strippedInput } from "../util";
import { TK } from "../genetics/mutation";

const e = escapeHtml;

/** A link in a browse window, the original's href list as the params */
function href(label: string, params: Record<string, unknown>): string {
  return `<a href='#' data-act='topic' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
}

/** issiliconoradminghost() */
function isSiliconOrAdminGhost(user: Mob): boolean {
  return user.isType("/mob/living/silicon") || (user.isType("/mob/dead/observer") && user.hasUnlimitedAccess());
}

/**
 * /obj/machinery/can_interact() with the default interaction flags (silicons allowed, including through an open panel):
 * unpowered or broken machines and open panels refuse the hands, which must be adjacent unless telekinetic
 */
function machineCanInteract(M: Machinery, user: Mob): boolean {
  const silicon = isSiliconOrAdminGhost(user);
  if (M.stat & (NOPOWER | BROKEN)) return false;
  if (M.panelOpen && !silicon) return false;
  if (!silicon && !user.adjacent(M)) {
    const H = user as Mob & { hasMutation?(type: string): boolean };
    if (!(user.isType("/mob/living/carbon") && H.hasMutation?.(TK))) return false;
  }
  return true;
}

/** /obj/machinery/Topic(): true when the click is refused */
function machineTopicRefused(M: Machinery, user: Mob): boolean {
  if (!machineCanInteract(M, user)) return true;
  const L = user as Mob & { canUseTopic?(A: Atom, beClose?: boolean): boolean };
  if (L.canUseTopic && !L.canUseTopic(M)) return true;
  addFingerprint(M, user);
  return false;
}

export class Telecomms extends Machinery implements SignalReceiver, UIHost {
  override type = "/obj/machinery/telecomms";
  override criticalMachine = true;
  /** machines this one is linked to */
  links: Telecomms[] = [];
  /** grows with traffic */
  traffic = 0;
  /** traffic lost each tick (50 gigabytes/second * netspeed) */
  netspeed = 5;
  /** tags to link with */
  autolinkers: string[] = [];
  override mapId: string | number | null = "NULL";
  network = "NULL";
  /** frequencies to tune into: if none, listens to all */
  freqListening: number[] = [];
  on = true;
  /** whether it's switched on */
  toggled = true;
  /** links across z-levels or the far side of the map (relays and hubs) */
  longRangeLink = false;
  /** hide: a hidden machine. The var's name is taken by hide(), so it's read from the typetree */
  hidden = false;
  /** the window's last feedback line */
  temp = "";
  /** INITIALIZE_HINT_LATELOAD was returned */
  protected lateload = false;

  uiKind = "browse";
  uiSize: [number, number] = [520, 500];

  override initialize() {
    if (initial(this.type, "hide")) this.hidden = true;
    super.initialize();
    telecommsList.push(this);
    if (world.mapload && this.autolinkers.length) this.lateload = true;
  }

  /** LateInitialize(): link with everything matching within 20 tiles, or anywhere when long range */
  lateInitialize() {
    if (!this.lateload) return;
    this.lateload = false;
    const candidates: Telecomms[] = [];
    if (this.longRangeLink) {
      for (const T of telecommsList) if (T instanceof Telecomms) candidates.push(T);
    } else {
      const here = this.getTurf();
      for (const A of world.inRange(this, 20)) if (A instanceof Telecomms && A.getTurf() !== here) candidates.push(A);
    }
    for (const T of candidates) this.addLink(T);
  }

  override destroy() {
    const i = telecommsList.indexOf(this);
    if (i >= 0) telecommsList.splice(i, 1);
    for (const comm of telecommsList) if (comm instanceof Telecomms) comm.links = comm.links.filter((l) => l !== this);
    this.links = [];
    super.destroy();
  }

  /** add_link(): used in autolinking */
  addLink(T: Telecomms) {
    const position = this.getTurf();
    const tPosition = T.getTurf();
    if (position?.z === tPosition?.z || (this.longRangeLink && T.longRangeLink)) {
      if (this === T) return;
      for (const x of this.autolinkers) {
        if (T.autolinkers.includes(x)) {
          if (!this.links.includes(T)) this.links.push(T);
          if (!T.links.includes(this)) T.links.push(this);
        }
      }
    }
  }

  /** relay_information(): to every linked machine of the filter's type, at most `amount` of them. Returns how many */
  relayInformation(signal: SubspaceSignal, filter: string | null, copysig = false, amount = 20): number | undefined {
    if (!this.on) return undefined;
    let sendCount = 0;
    // Apply some lag based on traffic rates
    const netlag = Math.floor(this.traffic / 50) * 100;
    if (netlag > (signal.data.slow ?? 0)) signal.data.slow = netlag;
    for (const machine of [...this.links]) {
      if (filter && !machine.isType(filter)) continue;
      if (!machine.on) continue;
      if (amount && sendCount >= amount) break;
      if (this.z !== machine.loc?.z && !this.longRangeLink && !machine.longRangeLink) continue;
      sendCount++;
      if (machine.isFreqListening(signal)) machine.traffic++;
      machine.receiveInformation(copysig ? signal.copy() : signal, this);
    }
    if (sendCount > 0 && this.isFreqListening(signal)) this.traffic++;
    return sendCount;
  }

  /** relay_direct_information(): straight to one machine */
  relayDirectInformation(signal: SubspaceSignal, machine: Telecomms) {
    machine.receiveInformation(signal, this);
  }

  /** receive_information(): from linked machinery */
  receiveInformation(_signal: SubspaceSignal, _machineFrom: Telecomms | null): void {}

  /** receive_signal(): straight from a radio; only receivers and all-in-ones take it */
  receiveSignal(_signal: Signal): void {}

  isFreqListening(signal: Signal | null): boolean {
    return !!signal && (!this.freqListening.length || this.freqListening.includes(signal.frequency));
  }

  override updateIconState() {
    const base = initial<string>(this.type, "iconState") ?? "";
    if (this.on) this.iconState = this.panelOpen ? `${base}_o` : base;
    else this.iconState = this.panelOpen ? `${base}_o_off` : `${base}_off`;
  }

  /** update_power(): on if toggled, powered and neither broken nor EMPed */
  updatePower() {
    if (this.toggled) this.on = !(this.stat & (BROKEN | NOPOWER | EMPED));
    else this.on = false;
  }

  override process(_seconds: number): unknown {
    this.updatePower();
    this.updateIcon();
    if (this.traffic > 0) this.traffic -= this.netspeed;
    return undefined;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (prob(100 / severity) && !(this.stat & EMPED)) {
      this.stat |= EMPED;
      const duration = (300 * 1000) / severity;
      this.addTimer(() => this.deEmp(), rand(duration - 2000, duration + 2000));
    }
  }

  /** de_emp() */
  deEmp() {
    this.stat &= ~EMPED;
  }

  // The original has no screwdriver or crowbar act here: both go through attackby
  override screwdriverAct(): boolean {
    return false;
  }

  override crowbarAct(): boolean {
    return false;
  }

  override attackBy(P: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const base = initial<string>(this.type, "iconState") ?? "";
    let iconClosed = base;
    let iconOpen = `${base}_o`;
    if (!this.on) {
      iconClosed = `${base}_off`;
      iconOpen = `${base}_o_off`;
    }
    if (this.defaultDeconstructionScrewdriver(user, iconOpen, iconClosed, P)) return true;
    // Using a multitool lets you access the machine's interface
    if (P.toolBehaviour === "multitool") {
      this.attackHand(user);
      return false;
    }
    if (this.defaultDeconstructionCrowbar(user, P)) return true;
    return super.attackBy(P, user, params);
  }

  override attackHand(user: Mob): boolean {
    if (!machineCanInteract(this, user)) return false;
    // ui_interact(): you need a multitool to use this, or be silicon
    if (!this.holdsMultitool(user)) return false;
    return super.attackHand(user);
  }

  uiCanUse(user: Mob): boolean {
    return machineCanInteract(this, user);
  }

  uiTitle(): string {
    return this.name;
  }

  /** ui_interact(): needs a multitool in hand, unless silicon */
  uiData(user: Mob) {
    const P = this.getMultitool(user);
    let dat = `<font face = "Courier"><center><H3>${e(this.name)} Access</H3></center>`;
    dat += `<br>${this.temp}<br>`;
    dat += `<br>Power Status: ${href(this.toggled ? "On" : "Off", { input: "toggle" })}`;
    if (this.on && this.toggled) {
      dat += `<br>Identification String: ${href(this.mapId !== "" && this.mapId ? e(String(this.mapId)) : "NULL", { input: "id" })}`;
      dat += `<br>Network: ${href(e(this.network), { input: "network" })}`;
      dat += `<br>Prefabrication: ${this.autolinkers.length ? "TRUE" : "FALSE"}`;
      if (this.hidden) dat += "<br>Shadow Link: ACTIVE</a>";
      // Show additional options for certain machines
      dat += this.optionsMenu();
      dat += "<br>Linked Network Entities: <ol>";
      let i = 0;
      for (const T of this.links) {
        i++;
        if (T.hidden && !this.hidden) continue;
        dat += `<li>[0x${T.id.toString(16)}] ${e(T.name)} (${e(String(T.mapId))})  ${href("[X]", { unlink: i })}</li>`;
      }
      dat += "</ol>";
      dat += "<br>Filtering Frequencies: ";
      i = 0;
      if (this.freqListening.length) {
        for (const x of this.freqListening) {
          i++;
          dat += `${formatFrequency(x)} GHz${href("[X]", { delete: x })}${i < this.freqListening.length ? "; " : ""}`;
        }
      } else dat += "NONE";
      dat += `<br>  ${href("[Add Filter]", { input: "freq" })}`;
      dat += "<hr>";
      if (P) {
        const T = P.buffer;
        if (T instanceof Telecomms) dat += `<br><br>MULTITOOL BUFFER: ${e(T.name)} (${e(String(T.mapId))}) ${href("[Link]", { link: 1 })} ${href("[Flush]", { flush: 1 })}`;
        else dat += `<br><br>MULTITOOL BUFFER: ${href("[Add Machine]", { buffer: 1 })}`;
      }
    }
    dat += "</font>";
    this.temp = "";
    return { html: dat };
  }

  /** You need a multitool to use this, or be silicon */
  private holdsMultitool(user: Mob): boolean {
    return user.isType("/mob/living/silicon") || user.getActiveHeld() instanceof Multitool;
  }


  /** get_multitool(): the one in hand, or the AI's own */
  getMultitool(user: Mob): Multitool | null {
    const held = user.getActiveHeld();
    if (!user.isType("/mob/living/silicon") && held instanceof Multitool) return held;
    if (user.isType("/mob/living/silicon/ai")) return (user as Mob & { aiMulti: Multitool | null }).aiMulti;
    if (user.isType("/mob/living/silicon/robot") && inRange(user, this, 1) && held instanceof Multitool) return held;
    return null;
  }

  /** Options_Menu(): additional options for certain machines */
  optionsMenu(): string {
    return "";
  }

  /** Options_Topic() */
  async optionsTopic(_user: Mob, _params: Record<string, unknown>): Promise<void> {}

  /** Topic() */
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (machineTopicRefused(this, user)) return false;
    if (!this.holdsMultitool(user)) return false;
    const P = this.getMultitool(user);

    switch (params.input) {
      case "toggle":
        this.toggled = !this.toggled;
        this.temp = `<font color = #666633>-% ${e(this.name)} has been ${this.toggled ? "activated" : "deactivated"}.</font>`;
        this.updatePower();
        break;
      case "id": {
        const input = await prompts.text(user, this.name, "Specify the new ID for this machine", MAX_MESSAGE_LEN, String(this.mapId ?? ""));
        const newid = rejectBadText(input)?.slice(0, MAX_MESSAGE_LEN - 1) ?? null;
        if (newid && this.canAccess(user)) {
          this.mapId = newid;
          this.temp = `<font color = #666633>-% New ID assigned: "${e(newid)}" %-</font>`;
        }
        break;
      }
      case "network": {
        const newnet = strippedInput(await prompts.text(user, this.name, "Specify the new network for this machine. This will break all current links.", MAX_MESSAGE_LEN, this.network));
        if (newnet && this.canAccess(user)) {
          if (newnet.length > 15) this.temp = "<font color = #666633>-% Too many characters in new network tag %-</font>";
          else {
            for (const T of this.links) T.links = T.links.filter((l) => l !== this);
            this.network = newnet;
            this.links = [];
            this.temp = `<font color = #666633>-% New network tag assigned: "${this.network}" %-</font>`;
          }
        }
        break;
      }
      case "freq": {
        let newfreq = await prompts.num(user, this.name, "Specify a new frequency to filter (GHz). Decimals assigned automatically.", Number(this.network) || undefined);
        if (newfreq && this.canAccess(user)) {
          // shift the decimal one place
          if (String(newfreq).includes(".")) newfreq *= 10;
          if (newfreq === FREQ_SYNDICATE) this.temp = `<font color = #FF0000>-% Error: Interference preventing filtering frequency: "${newfreq} GHz" %-</font>`;
          else if (!this.freqListening.includes(newfreq) && newfreq < 10000) {
            this.freqListening.push(newfreq);
            this.temp = `<font color = #666633>-% New frequency filter assigned: "${newfreq} GHz" %-</font>`;
          }
        }
        break;
      }
    }

    if (params.delete !== undefined) {
      // changed the layout about to workaround a pesky runtime -- Doohl
      const x = Number(params.delete);
      this.temp = `<font color = #666633>-% Removed frequency filter ${x} %-</font>`;
      const i = this.freqListening.indexOf(x);
      if (i >= 0) this.freqListening.splice(i, 1);
    }

    if (params.unlink !== undefined) {
      const n = Number(params.unlink);
      if (n <= this.links.length) {
        const T = this.links[n - 1];
        if (T) {
          this.temp = `<font color = #666633>-% Removed [0x${T.id.toString(16)}] ${e(T.name)} from linked entities. %-</font>`;
          // Remove link entries from both T and src
          T.links = T.links.filter((l) => l !== this);
          this.links = this.links.filter((l) => l !== T);
        } else this.temp = "<font color = #666633>-% Unable to locate machine to unlink from, try again. %-</font>";
      }
    }

    if (params.link !== undefined && P) {
      const T = P.buffer;
      if (T instanceof Telecomms && T !== this) {
        if (!T.links.includes(this)) T.links.push(this);
        if (!this.links.includes(T)) this.links.push(T);
        this.temp = `<font color = #666633>-% Successfully linked with [0x${T.id.toString(16)}] ${e(T.name)} %-</font>`;
      } else this.temp = "<font color = #666633>-% Unable to acquire buffer %-</font>";
    }

    // The original doesn't check for a multitool here: a cyborg out of reach has none, and the click runtimes
    if (params.buffer !== undefined && P) {
      P.buffer = this;
      this.temp = `<font color = #666633>-% Successfully stored [0x${this.id.toString(16)}] ${e(this.name)} in buffer %-</font>`;
    }

    if (params.flush !== undefined && P) {
      this.temp = "<font color = #666633>-% Buffer successfully flushed. %-</font>";
      P.buffer = null;
    }

    await this.optionsTopic(user, params);
    this.updateUsrDialog();
    return true;
  }

  /** canAccess(): silicons, or someone standing next to it */
  canAccess(user: Mob): boolean {
    return user.isType("/mob/living/silicon") || inRange(user, this, 1);
  }
}

/** The receiver: takes subspace signals from headsets and passes them to a hub, or failing that a bus */
export class Receiver extends Telecomms {
  override type = "/obj/machinery/telecomms/receiver";

  override initialize() {
    super.initialize();
    // Common and other radio frequencies for people to freely use
    if (this.isType("/obj/machinery/telecomms/receiver/preset_right")) {
      for (let i = MIN_FREQ; i <= MAX_FREQ; i += 2) if (!this.freqListening.includes(i)) this.freqListening.push(i);
    }
  }

  override receiveSignal(signal: Signal) {
    if (!this.on || !(signal instanceof SubspaceSignal) || !this.checkReceiveLevel(signal) || signal.transmissionMethod !== Transmission.Subspace) return;
    if (!this.isFreqListening(signal)) return;
    signal.levels = [];
    // send the signal to the hub if possible, or a bus otherwise
    if (!this.relayInformation(signal, "/obj/machinery/telecomms/hub")) this.relayInformation(signal, "/obj/machinery/telecomms/bus");
  }

  /** check_receive_level(): our level, or the level of a receiving relay linked to one of our hubs */
  checkReceiveLevel(signal: SubspaceSignal): boolean {
    if (signal.levels.includes(this.z)) return true;
    for (const H of this.links) {
      if (!(H instanceof Hub)) continue;
      for (const R of H.links) {
        // `R.can_receive(signal) && R.z in signal.levels`: the `in` binds last, so this asks whether the
        // result of the && is in the levels
        if (R instanceof Relay && signal.levels.includes(Number(R.canReceive(signal) && R.z))) return true;
      }
    }
    return false;
  }
}

/** The hub: the heart of the network, passing signals between relays, buses and broadcasters */
export class Hub extends Telecomms {
  override type = "/obj/machinery/telecomms/hub";
  override longRangeLink = true;
  override netspeed = 40;

  override receiveInformation(signal: SubspaceSignal, machineFrom: Telecomms | null) {
    if (!this.isFreqListening(signal)) return;
    if (machineFrom?.isType("/obj/machinery/telecomms/receiver")) {
      // It's probably compressed so send it to the bus
      this.relayInformation(signal, "/obj/machinery/telecomms/bus", true);
    } else {
      // Send it to each relay so their levels get added...
      this.relayInformation(signal, "/obj/machinery/telecomms/relay");
      // Then broadcast that signal to
      this.relayInformation(signal, "/obj/machinery/telecomms/broadcaster");
    }
  }
}

/** The bus: sends signals to a processor, then on to the server, a hub or a broadcaster */
export class Bus extends Telecomms {
  override type = "/obj/machinery/telecomms/bus";
  override netspeed = 40;
  changeFrequency = 0;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/telecomms/bus/preset_four")) {
      for (let i = MIN_FREQ; i <= MAX_FREQ; i += 2) if (!this.freqListening.includes(i)) this.freqListening.push(i);
    }
  }

  override receiveInformation(signal: SubspaceSignal, machineFrom: Telecomms | null) {
    if (!(signal instanceof SubspaceSignal) || !this.isFreqListening(signal)) return;
    if (this.changeFrequency && signal.frequency !== FREQ_SYNDICATE) signal.frequency = this.changeFrequency;
    // Signal must be ready (stupid assuming machine), let's send it
    if (!machineFrom?.isType("/obj/machinery/telecomms/processor") && machineFrom !== this) {
      // send to one linked processor unit
      if (this.relayInformation(signal, "/obj/machinery/telecomms/processor")) return;
      // failed to send to a processor, relay information anyway
      signal.data.slow = (signal.data.slow ?? 0) + rand(1, 5) * 100;
    }
    // Try sending it!
    const trySend = [signal.serverType, "/obj/machinery/telecomms/hub", "/obj/machinery/telecomms/broadcaster"];
    let i = 0;
    for (const send of trySend) {
      if (i) signal.data.slow = (signal.data.slow ?? 0) + rand(0, 1) * 100;
      i++;
      if (this.relayInformation(signal, send)) break;
    }
  }

  override optionsMenu(): string {
    return `<br>Change Signal Frequency: ${href(this.changeFrequency ? `YES (${this.changeFrequency})` : "NO", { change_freq: 1 })}`;
  }

  override async optionsTopic(user: Mob, params: Record<string, unknown>) {
    if (!params.change_freq) return;
    let newfreq = await prompts.num(user, this.name, "Specify a new frequency for new signals to change to. Enter null to turn off frequency changing. Decimals assigned automatically.", Number(this.network) || undefined);
    if (!this.canAccess(user)) return;
    if (newfreq) {
      // shift the decimal one place
      if (String(newfreq).includes(".")) newfreq *= 10;
      if (newfreq < 10000) {
        this.changeFrequency = newfreq;
        this.temp = `<font color = #666633>-% New frequency to change to assigned: "${newfreq} GHz" %-</font>`;
      }
    } else {
      this.changeFrequency = 0;
      this.temp = "<font color = #666633>-% Frequency changing deactivated %-</font>";
    }
  }
}

/** The processor: decompresses signals and hands them back to the bus */
export class Processor extends Telecomms {
  override type = "/obj/machinery/telecomms/processor";
  /** 1 = uncompress signals, 0 = compress signals */
  processMode = 1;

  override receiveInformation(signal: SubspaceSignal, machineFrom: Telecomms | null) {
    if (!this.isFreqListening(signal)) return;
    // even more compressed signal
    if (!this.processMode) signal.data.compression = 100;
    // uncompress subspace signal
    else if (signal.data.compression) signal.data.compression = 0;
    if (machineFrom?.isType("/obj/machinery/telecomms/bus")) this.relayDirectInformation(signal, machineFrom);
    else {
      // no bus detected - send the signal to servers instead
      signal.data.slow = (signal.data.slow ?? 0) + rand(5, 10) * 100;
      this.relayInformation(signal, signal.serverType);
    }
  }
}

/** /datum/comm_log_entry */
export interface CommLogEntry {
  inputType: string;
  name: string;
  parameters: { mobtype?: string; name?: string; job?: string; message?: string; language?: string | null };
}

/** The server: logs vocal traffic, then sends it on to the hub or a broadcaster */
export class Server extends Telecomms {
  override type = "/obj/machinery/telecomms/server";
  logEntries: CommLogEntry[] = [];
  /** gigabytes (over 1024 is terabytes) */
  totaltraffic = 0;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/telecomms/server/presets")) this.name = String(this.mapId);
    // Common and other radio frequencies for people to freely use
    if (this.isType("/obj/machinery/telecomms/server/presets/common")) {
      for (let i = MIN_FREQ; i <= MAX_FREQ; i += 2) if (!this.freqListening.includes(i)) this.freqListening.push(i);
    }
    if (this.isType("/obj/machinery/telecomms/server/presets/common/birdstation")) this.freqListening = [];
  }

  override receiveInformation(signal: SubspaceSignal, _machineFrom: Telecomms | null) {
    // can't log non-vocal signals
    if (!(signal instanceof VocalSignal) || !signal.data.message || !this.isFreqListening(signal)) return;
    // add current traffic to total traffic
    if (this.traffic > 0) this.totaltraffic += this.traffic;
    // Delete particularly old logs
    if (this.logEntries.length >= 400) this.logEntries.splice(0, 1);

    const entry: CommLogEntry = {
      inputType: "Speech File",
      name: "data packet (#)",
      parameters: { mobtype: signal.virt.source?.type, name: signal.data.name, job: signal.data.job, message: signal.data.message, language: signal.language },
    };
    // If the signal is still compressed, make the log entry gibberish
    const compression = signal.data.compression ?? 0;
    if (compression > 0) {
      entry.inputType = "Corrupt File";
      entry.parameters.name = gibberish(signal.data.name ?? "", compression + 50);
      entry.parameters.job = gibberish(signal.data.job ?? "", compression + 50);
      entry.parameters.message = gibberish(signal.data.message, compression + 50);
    }
    // Give the log a name and store it
    const identifier = String(rand(-1000, 1000) + world.time);
    entry.name = `data packet (${createHash("md5").update(identifier).digest("hex")})`;
    this.logEntries.push(entry);

    if (!this.relayInformation(signal, "/obj/machinery/telecomms/hub")) this.relayInformation(signal, "/obj/machinery/telecomms/broadcaster");
  }
}

/** GLOB.recentmessages: recently broadcast messages, so a signal reaching several broadcasters goes out once */
let recentMessages: string[] = [];
/** GLOB.message_delay: keeps the clearing of the recent messages in step */
let messageDelay = false;

/** The broadcaster: sends processed messages out to every radio on its level and those relays added */
export class Broadcaster extends Telecomms {
  override type = "/obj/machinery/telecomms/broadcaster";

  override receiveInformation(signal: SubspaceSignal, _machineFrom: Telecomms | null) {
    // Don't broadcast rejected signals
    if (!(signal instanceof SubspaceSignal)) return;
    if (signal.data.reject) return;
    if (!signal.data.message) return;
    // Prevents massive radio spam
    signal.markDone();
    const original = signal.original;
    if (original && "compression" in signal.data) original.data.compression = signal.data.compression;
    const T = this.getTurf();
    if (T && !signal.levels.includes(T.z)) signal.levels.push(T.z);

    const signalMessage = `${signal.frequency}:${signal.data.message}:${signal.data.name}`;
    if (recentMessages.includes(signalMessage)) return;
    recentMessages.push(signalMessage);

    const send = () => {
      signal.broadcast();
      if (!messageDelay) {
        messageDelay = true;
        globalProc.addTimer(() => {
          messageDelay = false;
          recentMessages = [];
        }, 1000);
      }
      // Do a snazzy animation!
      this.flick("broadcaster_send");
    };
    // simulate the network lag if necessary
    const slow = signal.data.slow ?? 0;
    if (slow > 0) this.addTimer(send, slow);
    else send();
  }

  override destroy() {
    // In case message_delay is left on, otherwise it won't reset the list and people can't say the same thing twice anymore
    if (messageDelay) messageDelay = false;
    super.destroy();
  }
}

/** The relay: carries signals between z-levels, linked to a hub */
export class Relay extends Telecomms {
  override type = "/obj/machinery/telecomms/relay";
  override longRangeLink = true;
  broadcasting = true;
  receiving = true;

  override initialize() {
    super.initialize();
    // We want lateloaded presets to autolink (lateloaded aways, ruins and shuttles)
    if (this.autolinkers.length) {
      this.lateload = true;
      // Outside a map load, SSatoms late-initialises it straight away
      if (!world.mapload) this.lateInitialize();
    }
  }

  override receiveInformation(signal: SubspaceSignal, _machineFrom: Telecomms | null) {
    // Add our level and send it back
    const T = this.getTurf();
    if (this.canSend(signal) && T && !signal.levels.includes(T.z)) signal.levels.push(T.z);
  }

  /** can(): checks to see if it can send or receive */
  can(signal: Signal): boolean {
    if (!this.on) return false;
    if (!this.isFreqListening(signal)) return false;
    return true;
  }

  canSend(signal: Signal): boolean {
    if (!this.can(signal)) return false;
    return this.broadcasting;
  }

  canReceive(signal: Signal): boolean {
    if (!this.can(signal)) return false;
    return this.receiving;
  }

  override optionsMenu(): string {
    let dat = "";
    dat += `<br>Broadcasting: ${href(this.broadcasting ? "YES" : "NO", { broadcast: 1 })}`;
    dat += `<br>Receiving:    ${href(this.receiving ? "YES" : "NO", { receive: 1 })}`;
    return dat;
  }

  override async optionsTopic(_user: Mob, params: Record<string, unknown>) {
    if (params.receive) {
      this.receiving = !this.receiving;
      this.temp = "<font color = #666633>-% Receiving mode changed. %-</font>";
    }
    if (params.broadcast) {
      this.broadcasting = !this.broadcasting;
      this.temp = "<font color = #666633>-% Broadcasting mode changed. %-</font>";
    }
  }
}

/** The all-in-one mainframe: receives and broadcasts by itself. An intercepting one only takes the Syndicate frequency */
export class AllInOne extends Telecomms {
  override type = "/obj/machinery/telecomms/allinone";
  override usePower = NO_POWER_USE;
  intercept = false;

  override initialize() {
    super.initialize();
    if (this.intercept) this.freqListening = [FREQ_SYNDICATE];
  }

  override receiveSignal(signal: Signal) {
    // receives on subspace only
    if (!(signal instanceof SubspaceSignal) || signal.transmissionMethod !== Transmission.Subspace) return;
    // has to be on to receive messages
    if (!this.on || !this.isFreqListening(signal)) return;
    // has to be syndicate or on the right level
    if (!this.intercept && !signal.levels.includes(this.z) && !signal.levels.includes(0)) return;
    // Decompress the signal and mark it done; an intercepted signal is broadcast to agents anywhere
    if (this.intercept) signal.levels.push(0);
    signal.data.compression = 0;
    signal.markDone();
    // simulate the network lag if necessary
    const slow = signal.data.slow ?? 0;
    if (slow > 0) this.addTimer(() => signal.broadcast(), slow);
    else signal.broadcast();
  }

  override attackBy(P: Item, user: Mob): boolean {
    if (P.toolBehaviour === "multitool") return this.attackHand(user);
    return false;
  }
}

/** The screens of the two monitoring consoles */
enum ConsoleScreen {
  Main = 0,
  Viewing = 1,
}

/** Telecomms monitor: probes a network for its machines and shows how they're linked */
export class TelecommsMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/telecomms/monitor";
  screen = ConsoleScreen.Main;
  /** the machines located by the computer */
  machinelist: Telecomms[] = [];
  selectedMachine: Telecomms | null = null;
  /** the network to probe */
  network = "NULL";
  temp = "";
  uiKind = "browse";
  uiSize: [number, number] = [575, 400];

  override attackHand(user: Mob): boolean {
    if (!machineCanInteract(this, user)) return false;
    return super.attackHand(user);
  }

  uiCanUse(user: Mob): boolean {
    return machineCanInteract(this, user);
  }

  uiTitle(): string {
    return "Telecommunications Monitor";
  }

  uiData(_user: Mob) {
    let dat = "<center><b>Telecommunications Monitor</b></center>";
    if (this.screen === ConsoleScreen.Main) {
      dat += `<br>${this.temp}<br><br>`;
      dat += `<br>Current Network: ${href(e(this.network), { network: 1 })}<br>`;
      if (this.machinelist.length) {
        dat += "<br>Detected Network Entities:<ul>";
        for (const T of this.machinelist) dat += `<li>${href(`[0x${T.id.toString(16)}] ${e(T.name)}`, { viewmachine: String(T.mapId) })} (${e(String(T.mapId))})</li>`;
        dat += "</ul>";
        dat += `<br>${href("[Flush Buffer]", { operation: "release" })}`;
      } else dat += href("[Probe Network]", { operation: "probe" });
    } else if (this.screen === ConsoleScreen.Viewing && this.selectedMachine) {
      const S = this.selectedMachine;
      dat += `<br>${this.temp}<br>`;
      dat += `<center>${href("[Main Menu]", { operation: "mainmenu" })}</center>`;
      dat += `<br>Current Network: ${e(this.network)}<br>`;
      dat += `Selected Network Entity: ${e(S.name)} (${e(String(S.mapId))})<br>`;
      dat += "Linked Entities: <ol>";
      for (const T of S.links) if (!T.hidden) dat += `<li>${href(`[0x${T.id.toString(16)}] ${e(T.name)}`, { viewmachine: String(T.mapId) })} (${e(String(T.mapId))})</li>`;
      dat += "</ol>";
    }
    this.temp = "";
    return { html: dat };
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (machineTopicRefused(this, user)) return false;
    if (params.viewmachine !== undefined) {
      this.screen = ConsoleScreen.Viewing;
      const found = this.machinelist.find((T) => String(T.mapId) === String(params.viewmachine));
      if (found) this.selectedMachine = found;
    }
    switch (params.operation) {
      case "release":
        this.machinelist = [];
        this.screen = ConsoleScreen.Main;
        break;
      case "mainmenu":
        this.screen = ConsoleScreen.Main;
        break;
      case "probe":
        if (this.machinelist.length > 0) this.temp = "<font color = #D70B00>- FAILED: CANNOT PROBE WHEN BUFFER FULL -</font color>";
        else {
          for (const T of world.inRange(this, 25)) if (T instanceof Telecomms && T.network === this.network) this.machinelist.push(T);
          if (!this.machinelist.length) this.temp = `<font color = #D70B00>- FAILED: UNABLE TO LOCATE NETWORK ENTITIES IN [${e(this.network)}] -</font color>`;
          else this.temp = `<font color = #336699>- ${this.machinelist.length} ENTITIES LOCATED & BUFFERED -</font color>`;
          this.screen = ConsoleScreen.Main;
        }
        break;
    }
    if (params.network !== undefined) {
      const newnet = strippedInput(await prompts.text(user, "Comm Monitor", "Which network do you want to view?", MAX_MESSAGE_LEN, this.network));
      if (newnet && ((user.z === this.z && distance(user, this) <= 1) || user.isType("/mob/living/silicon"))) {
        if (newnet.length > 15) this.temp = "<font color = #D70B00>- FAILED: NETWORK TAG STRING TOO LENGHTLY -</font color>";
        else {
          this.network = newnet;
          this.screen = ConsoleScreen.Main;
          this.machinelist = [];
          this.temp = `<font color = #336699>- NEW NETWORK TAG SET IN ADDRESS [${this.network}] -</font color>`;
        }
      }
    }
    this.updateUsrDialog();
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    const r = super.attackBy(I, user, params);
    this.updateUsrDialog();
    return r;
  }
}

/** The race of whoever spoke a logged message, as far as Nanotrasen can tell */
function oratorRace(C: CommLogEntry): string {
  const mobtype = C.parameters.mobtype ?? "";
  const isPath = (p: string) => mobtype === p || mobtype.startsWith(`${p}/`);
  if (isPath("/mob/living/carbon/human") || isPath("/mob/living/brain")) return "Humanoid";
  // NT knows a lot about slimes, but not aliens. Can identify slimes
  if (isPath("/mob/living/simple_animal/slime")) return "Slime";
  if (isPath("/mob/living/carbon/monkey")) return "Monkey";
  // sometimes M gets deleted prematurely for AIs... just check the job
  if (isPath("/mob/living/silicon") || C.parameters.job === "AI") return "Artificial Life";
  // isobj() of a type path is never true
  if (isPath("/mob/living/simple_animal")) return "Domestic Animal";
  return "<i>Unidentifiable</i>";
}

/** Telecomms server monitor: reads (and, with access, deletes) the servers' logs */
export class ServerMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/telecomms/server";
  screen = ConsoleScreen.Main;
  /** the servers located by the computer */
  servers: Server[] = [];
  selectedServer: Server | null = null;
  network = "NULL";
  temp = "";
  /** translates nonhuman speech */
  universalTranslate = false;
  uiKind = "browse";
  uiSize: [number, number] = [575, 400];

  override attackHand(user: Mob): boolean {
    if (!machineCanInteract(this, user)) return false;
    return super.attackHand(user);
  }

  uiCanUse(user: Mob): boolean {
    return machineCanInteract(this, user);
  }

  uiTitle(): string {
    return "Telecommunication Server Monitor";
  }

  uiData(user: Mob) {
    let dat = "<center><b>Telecommunications Server Monitor</b></center>";
    if (this.screen === ConsoleScreen.Main) {
      dat += `<br>${this.temp}<br>`;
      dat += `<br>Current Network: ${href(e(this.network), { network: 1 })}<br>`;
      if (this.servers.length) {
        dat += "<br>Detected Telecommunication Servers:<ul>";
        for (const T of this.servers) dat += `<li>${href(`[0x${T.id.toString(16)}] ${e(T.name)}`, { viewserver: String(T.mapId) })} (${e(String(T.mapId))})</li>`;
        dat += "</ul>";
        dat += `<br>${href("[Flush Buffer]", { operation: "release" })}`;
      } else dat += `<br>No servers detected. Scan for servers: ${href("[Scan]", { operation: "scan" })}`;
    } else if (this.screen === ConsoleScreen.Viewing && this.selectedServer) {
      const S = this.selectedServer;
      dat += `<br>${this.temp}<br>`;
      dat += `<center>${href("[Main Menu]", { operation: "mainmenu" })}     ${href("[Refresh]", { operation: "refresh" })}</center>`;
      dat += `<br>Current Network: ${e(this.network)}`;
      dat += `<br>Selected Server: ${e(String(S.mapId))}`;
      if (S.totaltraffic >= 1024) dat += `<br>Total recorded traffic: ${Math.floor(S.totaltraffic / 1024)} Terrabytes<br><br>`;
      else dat += `<br>Total recorded traffic: ${S.totaltraffic} Gigabytes<br><br>`;
      dat += "Stored Logs: <ol>";
      let i = 0;
      for (const C of S.logEntries) {
        i++;
        if (C.inputType === "Speech File") {
          dat += `<li><font color = #008F00>${e(C.name)}</font>  <font color = #FF0000>${href("[X]", { delete: i })}</font><br>`;
          dat += `<u><font color = #18743E>Data type</font></u>: ${C.inputType}<br>`;
          dat += `<u><font color = #18743E>Source</font></u>: ${e(C.parameters.name ?? "")} (Job: ${e(C.parameters.job ?? "")})<br>`;
          dat += `<u><font color = #18743E>Class</font></u>: ${oratorRace(C)}<br>`;
          let message = C.parameters.message ?? "";
          const language = C.parameters.language ?? null;
          // based on lang_treat
          if (this.universalTranslate || (language && user.hasLanguage(language))) message = `"${e(message)}"`;
          else if (language) message = `"${e(scramble(message, language))}"`;
          else message = "<i>(unintelligible)</i>";
          dat += `<u><font color = #18743E>Contents</font></u>: ${message}<br>`;
          dat += "</li><br>";
        } else if (C.inputType === "Execution Error") {
          dat += `<li><font color = #990000>${e(C.name)}</font>  ${href("[X]", { delete: i })}<br>`;
          dat += `<u><font color = #787700>Error</font></u>: "${e(C.parameters.message ?? "")}"<br>`;
          dat += "</li><br>";
        } else {
          dat += `<li><font color = #000099>${e(C.name)}</font>  ${href("[X]", { delete: i })}<br>`;
          dat += `<u><font color = #18743E>Data type</font></u>: ${C.inputType}<br>`;
          dat += "<u><font color = #18743E>Contents</font></u>: <i>(unintelligible)</i><br>";
          dat += "</li><br>";
        }
      }
      dat += "</ol>";
    }
    this.temp = "";
    return { html: dat };
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (machineTopicRefused(this, user)) return false;
    if (params.viewserver !== undefined) {
      this.screen = ConsoleScreen.Viewing;
      const found = this.servers.find((T) => String(T.mapId) === String(params.viewserver));
      if (found) this.selectedServer = found;
    }
    switch (params.operation) {
      case "release":
        this.servers = [];
        this.screen = ConsoleScreen.Main;
        break;
      case "mainmenu":
        this.screen = ConsoleScreen.Main;
        break;
      case "scan":
        if (this.servers.length > 0) this.temp = "<font color = #D70B00>- FAILED: CANNOT PROBE WHEN BUFFER FULL -</font color>";
        else {
          for (const T of world.inRange(this, 25)) if (T instanceof Server && T.network === this.network) this.servers.push(T);
          if (!this.servers.length) this.temp = `<font color = #D70B00>- FAILED: UNABLE TO LOCATE SERVERS IN [${e(this.network)}] -</font color>`;
          else this.temp = `<font color = #336699>- ${this.servers.length} SERVERS PROBED & BUFFERED -</font color>`;
          this.screen = ConsoleScreen.Main;
        }
        break;
    }
    if (params.delete !== undefined) {
      if (!this.allowed(user) && !this.emagged) {
        user.toChat("<span class='danger'>ACCESS DENIED.</span>");
        return false;
      }
      if (this.selectedServer) {
        const n = Number(params.delete);
        const D = this.selectedServer.logEntries[n - 1];
        if (D) {
          this.temp = `<font color = #336699>- DELETED ENTRY: ${e(D.name)} -</font color>`;
          this.selectedServer.logEntries.splice(n - 1, 1);
        }
      } else this.temp = "<font color = #D70B00>- FAILED: NO SELECTED MACHINE -</font color>";
    }
    if (params.network !== undefined) {
      const newnet = strippedInput(await prompts.text(user, "Comm Monitor", "Which network do you want to view?", MAX_MESSAGE_LEN, this.network));
      if (newnet && ((user.z === this.z && distance(user, this) <= 1) || user.isType("/mob/living/silicon"))) {
        if (newnet.length > 15) this.temp = "<font color = #D70B00>- FAILED: NETWORK TAG STRING TOO LENGHTLY -</font color>";
        else {
          this.network = newnet;
          this.screen = ConsoleScreen.Main;
          this.servers = [];
          this.temp = `<font color = #336699>- NEW NETWORK TAG SET IN ADDRESS [${this.network}] -</font color>`;
        }
      }
    }
    this.updateUsrDialog();
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    const r = super.attackBy(I, user, params);
    this.updateUsrDialog();
    return r;
  }
}

registerType("/obj/machinery/telecomms", Telecomms);
registerType("/obj/machinery/telecomms/receiver", Receiver);
registerType("/obj/machinery/telecomms/hub", Hub);
registerType("/obj/machinery/telecomms/bus", Bus);
registerType("/obj/machinery/telecomms/processor", Processor);
registerType("/obj/machinery/telecomms/server", Server);
registerType("/obj/machinery/telecomms/broadcaster", Broadcaster);
registerType("/obj/machinery/telecomms/relay", Relay);
registerType("/obj/machinery/telecomms/allinone", AllInOne);
registerType("/obj/machinery/computer/telecomms/monitor", TelecommsMonitor);
registerType("/obj/machinery/computer/telecomms/server", ServerMonitor);
