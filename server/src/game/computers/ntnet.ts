// NTNet, the station's wireless network for modular computers. Ported from modules/NTNet/network.dm (the station
// network: logs, firewall settings, the software repository) and relays.dm (the quantum relays that keep it up,
// and can be knocked over by a denial of service attack).
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN, IDLE_POWER_USE, ACTIVE_POWER_USE } from "../machinery/machinery";
import { openUI, type UIHost } from "../ui";
import { stationTime } from "../util";

export const NTNET_SOFTWAREDOWNLOAD = 1, NTNET_PEERTOPEER = 2, NTNET_COMMUNICATION = 3, NTNET_SYSTEMCONTROL = 4;
export const NTNETSPEED_LOWSIGNAL = 0.5, NTNETSPEED_HIGHSIGNAL = 1, NTNETSPEED_ETHERNET = 2;
const MAX_NTNET_LOGS = 300, MIN_NTNET_LOGS = 10;

/** SSnetworks.station_network */
export const ntnet = {
  relays: [] as NTNetRelay[],
  logs: [] as string[],
  maxLogs: 100,
  softwareDownload: true,
  peerToPeer: true,
  communication: true,
  systemControl: true,
  /** Turns all wireless off, whatever the relays say */
  disabled: false,
  intrusionDetection: true,
  intrusionAlarm: false,

  addLog(text: string, source?: { networkTag(): string } | null) {
    this.logs.push(`${stationTime(world.time)} - ${source ? `${source.networkTag()} - ` : "*SYSTEM* - "}${text}`);
    if (this.logs.length > this.maxLogs) this.logs.splice(0, this.logs.length - this.maxLogs);
  },
  relayOperational(z?: number) {
    return this.relays.some((r) => (z === undefined || r.z === z) && r.isOperational());
  },
  /** Is NTNet up, and is a particular feature allowed through the firewall */
  checkFunction(feature = 0) {
    if (!this.relays.length || !this.relayOperational() || this.disabled) return false;
    switch (feature) {
      case NTNET_SOFTWAREDOWNLOAD: return this.softwareDownload;
      case NTNET_PEERTOPEER: return this.peerToPeer;
      case NTNET_COMMUNICATION: return this.communication;
      case NTNET_SYSTEMCONTROL: return this.systemControl;
    }
    return true;
  },
  toggleFunction(feature: number) {
    switch (feature) {
      case NTNET_SOFTWAREDOWNLOAD:
        this.softwareDownload = !this.softwareDownload;
        this.addLog(`Configuration Updated. Wireless network firewall now ${this.softwareDownload ? "allows" : "disallows"} connection to software repositories.`);
        break;
      case NTNET_PEERTOPEER:
        this.peerToPeer = !this.peerToPeer;
        this.addLog(`Configuration Updated. Wireless network firewall now ${this.peerToPeer ? "allows" : "disallows"} peer to peer network traffic.`);
        break;
      case NTNET_COMMUNICATION:
        this.communication = !this.communication;
        this.addLog(`Configuration Updated. Wireless network firewall now ${this.communication ? "allows" : "disallows"} instant messaging and similar communication services.`);
        break;
      case NTNET_SYSTEMCONTROL:
        this.systemControl = !this.systemControl;
        this.addLog(`Configuration Updated. Wireless network firewall now ${this.systemControl ? "allows" : "disallows"} remote control of station's systems.`);
        break;
    }
  },
  resetIDS() {
    this.intrusionAlarm = false;
  },
  toggleIDS() {
    this.resetIDS();
    this.intrusionDetection = !this.intrusionDetection;
  },
  purgeLogs() {
    this.logs = [];
    this.addLog("-!- LOGS DELETED BY SYSTEM OPERATOR -!-");
  },
  updateMaxLogs(n: number) {
    if (!n) return;
    this.maxLogs = Math.max(MIN_NTNET_LOGS, Math.min(n, MAX_NTNET_LOGS));
    this.addLog(`Configuration Updated. Now keeping ${this.maxLogs} logs in system memory.`);
  },
};

function resetNetwork() {
  ntnet.logs = [];
  ntnet.maxLogs = 100;
  ntnet.softwareDownload = ntnet.peerToPeer = ntnet.communication = ntnet.systemControl = true;
  ntnet.disabled = false;
  ntnet.intrusionDetection = true;
  ntnet.intrusionAlarm = false;
  ntnet.addLog("NTNet logging system activated.");
}
resetNetwork();
world.events.on("roundStart", resetNetwork);

export class NTNetRelay extends Machinery implements UIHost {
  override type = "/obj/machinery/ntnet_relay";
  enabled = true;
  /** Crashed by too much denial of service traffic */
  dosFailure = false;
  dosOverload = 0;
  dosCapacity = 500;
  dosDissipate = 1;
  /** The DoS programs aimed at us, so they can be told when we go away */
  dosSources = new Set<{ target: NTNetRelay | null; error: string }>();
  uiKind = "tgui_page";
  uiSize: [number, number] = [500, 300];
  override initialize() {
    super.initialize();
    ntnet.relays.push(this);
    ntnet.addLog(`New quantum relay activated. Current amount of linked relays: ${ntnet.relays.length}`);
    this.updateIcon();
  }
  override destroy() {
    ntnet.relays = ntnet.relays.filter((r) => r !== this);
    ntnet.addLog(`Quantum relay connection severed. Current amount of linked relays: ${ntnet.relays.length}`);
    for (const d of this.dosSources) {
      d.target = null;
      d.error = "Connection to quantum relay severed";
    }
    super.destroy();
  }
  override isOperational() {
    return !(this.stat & (BROKEN | NOPOWER)) && !this.dosFailure && this.enabled;
  }
  override updateIconState() {
    this.iconState = this.isOperational() ? "bus" : "bus_off";
  }
  override process() {
    this.usePower = this.isOperational() ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    if (this.dosOverload) this.dosOverload = Math.max(0, this.dosOverload - this.dosDissipate);
    if (this.dosOverload > this.dosCapacity && !this.dosFailure) {
      this.dosFailure = true;
      ntnet.addLog("Quantum relay switched from normal operation mode to overload recovery mode.");
    }
    if (this.dosOverload === 0 && this.dosFailure) {
      this.dosFailure = false;
      ntnet.addLog("Quantum relay switched from overload recovery mode to normal operation mode.");
    }
    this.updateIcon();
    return super.process(2);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiData() {
    const status = this.dosFailure ? "<span class='bad'>OVERLOADED</span>" : this.enabled ? "<span class='good'>ONLINE</span>" : "<span class='average'>DISABLED</span>";
    let html = `<div class='statusDisplay'><b>Status:</b> ${status}<br><b>Network buffer:</b> ${this.dosOverload}/${this.dosCapacity} GQ</div><br>`;
    html += `<a href='#' data-act='toggle'>${this.enabled ? "Disable" : "Enable"}</a>`;
    if (this.dosFailure) html += ` <a href='#' data-act='restart'>Purge buffer and restart</a>`;
    return { html };
  }
  uiAct(_user: Mob, action: string) {
    if (action === "restart") {
      this.dosOverload = 0;
      this.dosFailure = false;
      ntnet.addLog("Quantum relay manually restarted from overload recovery mode to normal operation mode.");
    } else if (action === "toggle") {
      this.enabled = !this.enabled;
      ntnet.addLog(`Quantum relay manually ${this.enabled ? "enabled" : "disabled"}.`);
    } else return false;
    this.updateIcon();
    return true;
  }
}

registerType("/obj/machinery/ntnet_relay", NTNetRelay);
