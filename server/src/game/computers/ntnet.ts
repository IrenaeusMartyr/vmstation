// NTNet, the station's wireless network for modular computers. Ported from modules/NTNet/network.dm (the station
// network: logs, firewall settings, the software repository, chat channels and file servers) and relays.dm (the
// quantum relays that keep it up, and can be knocked over by a denial of service attack).
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN, EMPED, IDLE_POWER_USE, ACTIVE_POWER_USE } from "../machinery/machinery";
import { openUI, type UIHost } from "../ui";
import { stationTimeTimestamp } from "../util";
import type { Program } from "./programs";
import type { Conversation, NtTransfer } from "./station_programs";
import type { NtnetDos } from "./antag_programs";

/** The firewall's functions: toggle_function() and check_function() */
export const enum NtnetFunction {
  SoftwareDownload = 1,
  PeerToPeer = 2,
  Communication = 3,
  SystemControl = 4,
}
/** Download speeds by signal, in GQ a tick */
export const NTNETSPEED_LOWSIGNAL = 0.5, NTNETSPEED_HIGHSIGNAL = 1, NTNETSPEED_ETHERNET = 2;
export const MAX_NTNET_LOGS = 300, MIN_NTNET_LOGS = 10;

/** The programs NTNet offers: build_software_lists(), one of every program there is */
let softwareLists: { station: Program[]; antag: Program[] } | null = null;
/** Set by programs.ts: every program type, made fresh */
export const programFactory = { all: (): Program[] => [] };

/** SSnetworks.station_network */
export const ntnet = {
  relays: [] as NTNetRelay[],
  logs: [] as string[],
  chatChannels: [] as Conversation[],
  fileservers: [] as NtTransfer[],
  /** Amount of logs the system tries to keep in memory */
  settingMaxlogcount: 100,
  // These only affect wireless. LAN (consoles) are unaffected
  settingSoftwaredownload: true,
  settingPeertopeer: true,
  settingCommunication: true,
  settingSystemcontrol: true,
  /** Disables all wireless, whatever the relays are doing */
  settingDisabled: false,
  /** Whether the IDS warning system is enabled */
  intrusionDetectionEnabled: true,
  /** Set when there is an IDS warning due to malicious (antag) software */
  intrusionDetectionAlarm: false,

  get availableStationSoftware() {
    return buildSoftwareLists().station;
  },
  get availableAntagSoftware() {
    return buildSoftwareLists().antag;
  },

  /** check_relay_operation(): one working relay (on the level, if given) keeps the network up */
  checkRelayOperation(zlevel = 0) {
    for (const n of this.relays) {
      if (zlevel && n.z !== zlevel) continue;
      if (n.isOperational()) return true;
    }
    return false;
  },
  /** add_log(): the logs are kept to one more than the limit, as list.Copy() leaves them */
  addLog(logString: string, source: { networkTag(): string } | null = null) {
    let logText = `${stationTimeTimestamp(world.time)} - `;
    logText += source ? `${source.networkTag()} - ` : "*SYSTEM* - ";
    logText += logString;
    this.logs.push(logText);
    if (this.logs.length > this.settingMaxlogcount) this.logs = this.logs.slice(this.logs.length - this.settingMaxlogcount - 1);
  },
  /** check_function(): is NTNet up, and is the function allowed through the firewall */
  checkFunction(specificAction = 0) {
    if (!this.relays.length) return false;
    if (!this.checkRelayOperation()) return false;
    if (this.settingDisabled) return false;
    switch (specificAction) {
      case NtnetFunction.SoftwareDownload:
        return this.settingSoftwaredownload;
      case NtnetFunction.PeerToPeer:
        return this.settingPeertopeer;
      case NtnetFunction.Communication:
        return this.settingCommunication;
      case NtnetFunction.SystemControl:
        return this.settingSystemcontrol;
    }
    return true;
  },
  /** find_ntnet_file_by_name() */
  findNtnetFileByName(filename: string): Program | null {
    for (const P of this.availableStationSoftware) if (filename === P.filename) return P;
    for (const P of this.availableAntagSoftware) if (filename === P.filename) return P;
    return null;
  },
  resetIDS() {
    this.intrusionDetectionAlarm = false;
  },
  toggleIDS() {
    this.resetIDS();
    this.intrusionDetectionEnabled = !this.intrusionDetectionEnabled;
  },
  purgeLogs() {
    this.logs = [];
    this.addLog("-!- LOGS DELETED BY SYSTEM OPERATOR -!-");
  },
  updateMaxLogCount(lognumber: number) {
    if (!lognumber) return false;
    this.settingMaxlogcount = Math.max(MIN_NTNET_LOGS, Math.min(lognumber, MAX_NTNET_LOGS));
    this.addLog(`Configuration Updated. Now keeping ${this.settingMaxlogcount} logs in system memory.`);
    return true;
  },
  toggleFunction(fn: number) {
    if (!fn) return;
    switch (fn) {
      case NtnetFunction.SoftwareDownload:
        this.settingSoftwaredownload = !this.settingSoftwaredownload;
        this.addLog(`Configuration Updated. Wireless network firewall now ${this.settingSoftwaredownload ? "allows" : "disallows"} connection to software repositories.`);
        break;
      case NtnetFunction.PeerToPeer:
        this.settingPeertopeer = !this.settingPeertopeer;
        this.addLog(`Configuration Updated. Wireless network firewall now ${this.settingPeertopeer ? "allows" : "disallows"} peer to peer network traffic.`);
        break;
      case NtnetFunction.Communication:
        this.settingCommunication = !this.settingCommunication;
        this.addLog(`Configuration Updated. Wireless network firewall now ${this.settingCommunication ? "allows" : "disallows"} instant messaging and similar communication services.`);
        break;
      case NtnetFunction.SystemControl:
        this.settingSystemcontrol = !this.settingSystemcontrol;
        this.addLog(`Configuration Updated. Wireless network firewall now ${this.settingSystemcontrol ? "allows" : "disallows"} remote control of station's systems.`);
        break;
    }
  },
};

/** build_software_lists(): every program with a name, for station and antag download */
function buildSoftwareLists() {
  if (softwareLists) return softwareLists;
  softwareLists = { station: [], antag: [] };
  for (const prog of programFactory.all()) {
    if (prog.filename === "UnknownProgram" || prog.filetype !== "PRG") continue;
    if (prog.availableOnNtnet) softwareLists.station.push(prog);
    if (prog.availableOnSyndinet) softwareLists.antag.push(prog);
  }
  return softwareLists;
}

/** A fresh station network, as a new world makes it */
function resetNetwork() {
  ntnet.logs = [];
  for (const C of [...ntnet.chatChannels]) C.destroy();
  ntnet.chatChannels = [];
  ntnet.fileservers = [];
  ntnet.settingMaxlogcount = 100;
  ntnet.settingSoftwaredownload = ntnet.settingPeertopeer = ntnet.settingCommunication = ntnet.settingSystemcontrol = true;
  ntnet.settingDisabled = false;
  ntnet.intrusionDetectionEnabled = true;
  ntnet.intrusionDetectionAlarm = false;
  ntnet.addLog("NTNet logging system activated.");
}
resetNetwork();
world.events.on("roundStart", resetNetwork);

/** /obj/machinery/ntnet_relay */
export class NTNetRelay extends Machinery implements UIHost {
  override type = "/obj/machinery/ntnet_relay";
  /** Set to false if the relay was turned off */
  enabled = true;
  /** Set if the relay failed due to a (D)DoS attack */
  dosFailure = false;
  /** Backwards reference for qdel() */
  dosSources: NtnetDos[] = [];
  uid = 0;
  private static glUid = 1;
  /** Amount of DoS "packets" in this relay's buffer */
  dosOverload = 0;
  /** Amount of DoS "packets" in buffer required to crash the relay */
  dosCapacity = 500;
  /** Amount of DoS "packets" dissipated over time */
  dosDissipate = 1;
  uiKind = "ntnet_relay";
  uiSize: [number, number] = [500, 300];
  uiTitle() {
    return "NTNet Quantum Relay";
  }
  override initialize() {
    this.uid = NTNetRelay.glUid++;
    ntnet.relays.push(this);
    ntnet.addLog(`New quantum relay activated. Current amount of linked relays: ${ntnet.relays.length}`);
    super.initialize();
  }
  override destroy() {
    ntnet.relays = ntnet.relays.filter((r) => r !== this);
    ntnet.addLog(`Quantum relay connection severed. Current amount of linked relays: ${ntnet.relays.length}`);
    for (const D of this.dosSources) {
      D.target = null;
      D.error = "Connection to quantum relay severed";
    }
    super.destroy();
  }
  override isOperational() {
    if (this.stat & (BROKEN | NOPOWER | EMPED)) return false;
    if (this.dosFailure) return false;
    if (!this.enabled) return false;
    return true;
  }
  override updateIconState() {
    this.iconState = this.isOperational() ? "bus" : "bus_off";
  }
  override process() {
    this.usePower = this.isOperational() ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    this.updateIcon();
    if (this.dosOverload) this.dosOverload = Math.max(0, this.dosOverload - this.dosDissipate);
    // If DoS traffic exceeded capacity, crash
    if (this.dosOverload > this.dosCapacity && !this.dosFailure) {
      this.dosFailure = true;
      this.updateIcon();
      ntnet.addLog("Quantum relay switched from normal operation mode to overload recovery mode.");
    }
    // If the DoS buffer reaches 0 again, restart
    if (this.dosOverload === 0 && this.dosFailure) {
      this.dosFailure = false;
      this.updateIcon();
      ntnet.addLog("Quantum relay switched from overload recovery mode to normal operation mode.");
    }
    return undefined;
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiData() {
    return { enabled: this.enabled, dos_capacity: this.dosCapacity, dos_overload: this.dosOverload, dos_crashed: this.dosFailure };
  }
  uiAct(_user: Mob, action: string) {
    switch (action) {
      case "restart":
        this.dosOverload = 0;
        this.dosFailure = false;
        this.updateIcon();
        ntnet.addLog("Quantum relay manually restarted from overload recovery mode to normal operation mode.");
        return true;
      case "toggle":
        this.enabled = !this.enabled;
        ntnet.addLog(`Quantum relay manually ${this.enabled ? "enabled" : "disabled"}.`);
        this.updateIcon();
        return true;
    }
    return false;
  }
}

registerType("/obj/machinery/ntnet_relay", NTNetRelay);
