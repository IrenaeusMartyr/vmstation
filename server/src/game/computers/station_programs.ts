// Modular computer programs, part two. Ported from modules/modular_computers/file_system/programs: the power
// monitor, alarm monitor, supermatter monitor, NTNet diagnostics, P2P file transfer, the NTNRC chat client (and
// NTNet/NTNRC/conversation.dm), the AI integrity restorer and ID card modification.
import { dataCore, sortRecord } from "../datacore";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Human } from "../mobs/human";
import { AI } from "../mobs/silicon";
import { Observer } from "../mobs/observer";
import { Cable, getApc, type Powernet } from "../power/power";
import type { Apc } from "../power/apc";
import type { Area } from "../../engine/area";
import { theStationAreas } from "../../engine/area";
import type { Atom } from "../../engine/atom";
import { Supermatter } from "../power/engine";
import { airOf } from "../atmos/air";
import { powerMonitorData } from "../machinery/monitors";
import { regions, allRegionAccess, BLACKLISTED, HEAD_REGIONS } from "../machinery/idconsole";
import { IdCard } from "../items/items";
import { ACCESS, ACCESS_NAMES } from "../access";
import { JOBS, jobList, type Job } from "../jobs";
import { SSticker } from "../ticker";
import { displayPower } from "../antag/clockcult";
import { stationTime } from "../util";
import { log, LogCategory } from "../../log";
import { ntnet, NTNET_PEERTOPEER, NTNET_COMMUNICATION, NTNET_SOFTWAREDOWNLOAD, NTNET_SYSTEMCONTROL, NTNETSPEED_LOWSIGNAL, NTNETSPEED_HIGHSIGNAL, NTNETSPEED_ETHERNET } from "./ntnet";
import { e, link, Program, registerProgram, DataFile, PROGRAM_CONSOLE, PROGRAM_STATE_KILLED, type ComputerFile } from "./programs";

const clean = (s: unknown, max = 50) => String(s ?? "").replace(/[<>\\]/g, "").trim().slice(0, max);
const speedFor = (status: number) => [0, NTNETSPEED_LOWSIGNAL, NTNETSPEED_HIGHSIGNAL, NTNETSPEED_ETHERNET][status] ?? 0;

// ---- power monitor ----
/** power_monitor: the console's program version (keep in sync with machinery/monitors.ts) */
export class PowerMonitorProgram extends Program {
  static override path = "/datum/computer_file/program/power_monitor";
  override filename = "powermonitor";
  override filedesc = "Power Monitor";
  override programIconState = "power_monitor";
  override extendedDesc = "This program connects to sensors around the station to provide information about electrical systems";
  override uiHeader = "power_norm.gif";
  override transferAccess = ACCESS.engine;
  override usageFlags = PROGRAM_CONSOLE;
  override requiresNtnet = false;
  override networkDestination = "power monitoring system";
  override size = 9;
  attachedWire: Cable | null = null;
  localApc: Apc | null = null;
  history = { supply: [] as number[], demand: [] as number[] };
  recordSize = 60;
  recordInterval = 50;
  nextRecord = 0;
  override runProgram(user: Mob) {
    const ok = super.runProgram(user);
    this.search();
    this.history = { supply: [], demand: [] };
    return ok;
  }
  override processTick() {
    if (!this.getPowernet()) this.search();
    else this.record();
  }
  /** search(): the cable under the computer, or else the APC powering its area */
  search() {
    const T = this.computer?.physicalAtom().getTurf();
    this.attachedWire = (T?.contents.find((c) => c instanceof Cable) as Cable | undefined) ?? null;
    if (this.attachedWire) return;
    const A = T?.area;
    if (!A) return;
    this.localApc = getApc(A) as unknown as Apc | null;
    if (this.localApc && !this.localApc.terminal) this.localApc = null;
  }
  getPowernet(): Powernet | null {
    if (this.attachedWire || this.localApc?.terminal) return this.attachedWire ? this.attachedWire.powernet : this.localApc!.terminal!.powernet;
    return null;
  }
  record() {
    if (world.time < this.nextRecord) return;
    this.nextRecord = world.time + this.recordInterval;
    const net = this.getPowernet();
    if (net) this.history.supply.push(net.viewavail);
    if (this.history.supply.length > this.recordSize) this.history.supply.splice(0, 1);
    if (net) this.history.demand.push(net.viewload);
    if (this.history.demand.length > this.recordSize) this.history.demand.splice(0, 1);
  }
  ui() {
    const d = powerMonitorData(this.getPowernet(), this.history, this.recordSize, this.recordInterval) as Record<string, unknown> & { areas: { name: string; charge: number; load: string; charging: number; eqp: number; lgt: number; env: number }[] };
    if (!d.attached) return "<span class='bad'>No power network connected.</span>";
    const ch = (v: number) => `<span class='${v >= 2 ? "good" : "bad"}'>${v >= 2 ? "On" : "Off"} [${v === 1 || v === 3 ? "Auto" : "Manual"}]</span>`;
    const chg = (v: number) => `<span class='${v === 2 ? "good" : v === 1 ? "average" : "bad"}'>${v === 2 ? "Full" : v === 1 ? "Charging" : "Draining"}</span>`;
    let html = `<div class='statusDisplay'><b>Available:</b> ${d.supply}<br><b>Load:</b> ${d.demand}</div><table><tr><th>Area</th><th>Charge</th><th>Load</th><th>Status</th><th>Equipment</th><th>Lighting</th><th>Environment</th></tr>`;
    for (const a of d.areas) html += `<tr><td>${e(a.name)}</td><td>${Math.round(a.charge)} %</td><td>${a.load}</td><td>${chg(a.charging)}</td><td>${ch(a.eqp)}</td><td>${ch(a.lgt)}</td><td>${ch(a.env)}</td></tr>`;
    return `${html}</table>`;
  }
}

// ---- alarm monitor ----
/** GLOB.alarmdisplay: the running alarm monitor programs */
export const alarmDisplay = new Set<AlarmMonitor>();

export class AlarmMonitor extends Program {
  static override path = "/datum/computer_file/program/alarm_monitor";
  override filename = "alarmmonitor";
  override filedesc = "Alarm Monitor";
  override uiHeader = "alarm_green.gif";
  override programIconState = "alert-green";
  override extendedDesc = "This program provides visual interface for station's alarm system.";
  override requiresNtnet = true;
  override networkDestination = "alarm monitoring network";
  override size = 5;
  hasAlert = false;
  alarmLists: Record<string, Map<string, { area: Area; cameras: unknown; sources: Set<unknown> }>> = { Fire: new Map(), Atmosphere: new Map(), Power: new Map() };
  override processTick() {
    const state = this.hasAlert ? "alert-red" : "alert-green";
    this.programIconState = state;
    this.uiHeader = this.hasAlert ? "alarm_red.gif" : "alarm_green.gif";
    this.computer?.updateIcon();
  }
  /** triggerAlarm(): station alarms from station areas, plus the mining level outside its ruins */
  triggerAlarm(cls: string, A: Area, O: unknown, source: Atom) {
    if (source.z === world.stationZ) {
      if (!theStationAreas().has(A.type)) return false;
    } else if (world.level(source.z)?.trait !== "mining" || A.isType("/area/ruin")) return false;
    const L = this.alarmLists[cls];
    if (!L) return false;
    const existing = L.get(A.name);
    if (existing) {
      existing.sources.add(source);
      return true;
    }
    L.set(A.name, { area: A, cameras: O, sources: new Set([source]) });
    this.updateAlarmDisplay();
    return true;
  }
  cancelAlarm(cls: string, A: Area, origin: unknown) {
    const L = this.alarmLists[cls];
    if (!L) return false;
    let cleared = false;
    const alarm = L.get(A.name);
    if (alarm) {
      alarm.sources.delete(origin);
      if (!alarm.sources.size) {
        cleared = true;
        L.delete(A.name);
      }
    }
    this.updateAlarmDisplay();
    return !cleared;
  }
  updateAlarmDisplay() {
    this.hasAlert = Object.values(this.alarmLists).some((L) => L.size > 0);
  }
  override runProgram(user: Mob) {
    const ok = super.runProgram(user);
    alarmDisplay.add(this);
    return ok;
  }
  override killProgram(forced = false) {
    alarmDisplay.delete(this);
    return super.killProgram(forced);
  }
  ui() {
    let html = "";
    for (const [cls, L] of Object.entries(this.alarmLists)) html += `<h3>${cls} Alarms</h3><div class='statusDisplay'>${L.size ? [...L.keys()].map((n) => `&bull; ${e(n)}`).join("<br>") : "<i>No alarms</i>"}</div>`;
    return html;
  }
}
world.events.on("alarmTriggered", (cls: string, A: Area, source: Atom, cameras?: unknown) => {
  for (const p of alarmDisplay) p.triggerAlarm(cls, A, cameras ?? null, source);
});
world.events.on("alarmCancelled", (cls: string, A: Area, source: Atom) => {
  for (const p of alarmDisplay) p.cancelAlarm(cls, A, source);
});

// ---- supermatter monitor ----
const SM_INACTIVE = 0, SM_NORMAL = 1, SM_NOTIFY = 2, SM_WARNING = 3, SM_DANGER = 4, SM_EMERGENCY = 5, SM_DELAMINATING = 6;
function smStatus(s: Supermatter) {
  const air = airOf(s.getTurf());
  if (!air) return SM_DELAMINATING;
  const integrity = s.integrity();
  if (integrity < 5) return SM_DELAMINATING;
  if (integrity < 25) return SM_EMERGENCY;
  if (integrity < 50) return SM_DANGER;
  if (integrity < 100 || air.temperature > 10000) return SM_WARNING;
  if (air.temperature > 8000) return SM_NOTIFY;
  if (s.power > 5) return SM_NORMAL;
  return SM_INACTIVE;
}
export class SupermatterMonitor extends Program {
  static override path = "/datum/computer_file/program/supermatter_monitor";
  override filename = "smmonitor";
  override filedesc = "Supermatter Monitoring";
  override uiHeader = "smmon_0.gif";
  override programIconState = "smmon_0";
  override extendedDesc = "This program connects to specially calibrated supermatter sensors to provide information on the status of supermatter-based engines.";
  override requiresNtnet = true;
  override transferAccess = ACCESS.construction;
  override networkDestination = "supermatter monitoring system";
  override size = 5;
  lastStatus = SM_INACTIVE;
  crystals: Supermatter[] = [];
  active: Supermatter | null = null;
  refresh() {
    const z = this.computer?.physicalAtom().z;
    this.crystals = [...world.atoms.values()].filter((a): a is Supermatter => {
      if (!(a instanceof Supermatter) || !a.loc?.isTurf?.()) return false;
      const trait = world.level(a.z)?.trait;
      return trait === "station" || trait === "mining" || a.z === z;
    });
    if (this.active && !this.crystals.includes(this.active)) this.active = null;
  }
  override runProgram(user: Mob) {
    const ok = super.runProgram(user);
    this.refresh();
    return ok;
  }
  override killProgram(forced = false) {
    this.active = null;
    this.crystals = [];
    return super.killProgram(forced);
  }
  override processTick() {
    const status = this.crystals.reduce((m, s) => Math.max(m, smStatus(s)), SM_INACTIVE);
    if (status !== this.lastStatus) {
      this.lastStatus = status;
      this.uiHeader = `smmon_${status}.gif`;
      this.programIconState = `smmon_${status}`;
      this.computer?.updateIcon();
    }
  }
  ui() {
    const a = this.active;
    if (a && !a.destroyed) {
      const air = airOf(a.getTurf());
      if (!air) return `Sensor error. ${link("PRG_clear", "Back")}`;
      const total = air.totalMoles();
      let html = `<div class='statusDisplay'><b>Core integrity:</b> ${a.integrity()}%<br><b>Relative EER:</b> ${Math.round(a.power)} MeV/cm3<br><b>Temperature:</b> ${Math.round(air.temperature)} K<br><b>Pressure:</b> ${Math.round(air.pressure())} kPa</div><h3>Gas composition</h3>`;
      for (const [gas, moles] of Object.entries(air.gases)) html += `${e(gas)}: ${total ? Math.round((100 * Number(moles)) / total * 100) / 100 : 0}%<br>`;
      return `${html}<br>${link("PRG_clear", "Back")}`;
    }
    let html = `${link("PRG_refresh", "Refresh")}<h3>Detected supermatter crystals</h3>`;
    if (!this.crystals.length) html += "<i>None detected.</i>";
    for (const s of this.crystals) html += `<div class='statusDisplay'>${e(s.getTurf()?.area?.name ?? "Unknown")}: ${s.integrity()}% integrity ${link("PRG_set", "Details", { target: s.id })}</div>`;
    return html;
  }
  override act(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "PRG_clear") this.active = null;
    else if (action === "PRG_refresh") this.refresh();
    else if (action === "PRG_set") this.active = this.crystals.find((s) => s.id === Number(params.target)) ?? null;
    else return false;
    return true;
  }
}

// ---- NTNet diagnostics ----
export class NtnetMonitor extends Program {
  static override path = "/datum/computer_file/program/ntnetmonitor";
  override filename = "ntmonitor";
  override filedesc = "NTNet Diagnostics and Monitoring";
  override programIconState = "comm_monitor";
  override extendedDesc = "This program monitors stationwide NTNet network, provides access to logging systems, and allows for configuration changes";
  override size = 12;
  override requiresNtnet = true;
  override requiredAccess = ACCESS.network;
  ui() {
    const onoff = (v: boolean) => (v ? "<span class='good'>ENABLED</span>" : "<span class='bad'>DISABLED</span>");
    let html = `<div class='statusDisplay'><b>WIRELESS CONNECTIVITY:</b> ${ntnet.checkFunction() ? "<span class='good'>ONLINE</span>" : "<span class='bad'>OFFLINE</span>"} ${link("toggleWireless", ntnet.disabled ? "Enable" : "Disable", {}, ntnet.disabled ? "" : " data-confirm='Really disable NTNet wireless? If your computer is connected wirelessly you will not be able to turn it back on! This will affect all connected wireless devices.'")}<br>`;
    html += `<b>Active relays:</b> ${ntnet.relays.length}</div>`;
    html += `<h3>Firewall</h3><div class='statusDisplay'>Software downloads: ${onoff(ntnet.softwareDownload)} ${link("toggle_function", "Toggle", { id: NTNET_SOFTWAREDOWNLOAD })}<br>Peer to peer traffic: ${onoff(ntnet.peerToPeer)} ${link("toggle_function", "Toggle", { id: NTNET_PEERTOPEER })}<br>Communication systems: ${onoff(ntnet.communication)} ${link("toggle_function", "Toggle", { id: NTNET_COMMUNICATION })}<br>Remote system control: ${onoff(ntnet.systemControl)} ${link("toggle_function", "Toggle", { id: NTNET_SYSTEMCONTROL })}</div>`;
    html += `<h3>Intrusion detection</h3><div class='statusDisplay'>IDS: ${onoff(ntnet.intrusionDetection)} ${link("toggleIDS", "Toggle")}<br>${ntnet.intrusionAlarm ? `<span class='bad'>NETWORK INCURSION DETECTED</span> ${link("resetIDS", "Reset")}` : "No intrusions detected."}</div>`;
    html += `<h3>System log</h3>${link("purgelogs", "Purge logs", {}, " data-confirm='Delete all logs?'")} ${link("updatemaxlogs", `Keep ${ntnet.maxLogs} logs`, {}, " data-prompt='Enter amount of logs to keep in memory (10-300):'")}<div class='statusDisplay'><small>${ntnet.logs.map(e).join("<br>")}</small></div>`;
    return html;
  }
  override act(_user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "resetIDS": ntnet.resetIDS(); return true;
      case "toggleIDS": ntnet.toggleIDS(); return true;
      case "toggleWireless": ntnet.disabled = !ntnet.disabled; return true;
      case "purgelogs": ntnet.purgeLogs(); return true;
      case "updatemaxlogs": ntnet.updateMaxLogs(Number(params.value) || 0); return true;
      case "toggle_function": ntnet.toggleFunction(Number(params.id)); return true;
    }
    return false;
  }
}

// ---- P2P transfer ----
let transferUid = 0;
/** NTNet's file servers: transfer programs sharing a file */
export const fileservers = new Set<NtTransfer>();
export class NtTransfer extends Program {
  static override path = "/datum/computer_file/program/nttransfer";
  override filename = "nttransfer";
  override filedesc = "P2P Transfer Client";
  override extendedDesc = "This program allows for simple file transfer via direct peer to peer connection.";
  override programIconState = "comm_logs";
  override size = 7;
  override requiresNtnet = true;
  override requiresNtnetFeature = NTNET_PEERTOPEER;
  override networkDestination = "other device via P2P tunnel";
  error = "";
  serverPassword = "";
  providedFile: ComputerFile | null = null;
  downloadedFile: ComputerFile | null = null;
  clients = new Set<NtTransfer>();
  remote: NtTransfer | null = null;
  completion = 0;
  netspeed = 0;
  actualNetspeed = 0;
  token = transferUid++;
  uploadMenu = false;
  override processTick() {
    this.netspeed = speedFor(this.ntnetStatus);
    if (this.providedFile) {
      // Everyone downloads at the slower of the two ends
      for (const c of [...this.clients]) {
        c.actualNetspeed = Math.min(c.netspeed, this.netspeed);
        c.completion += c.actualNetspeed;
        if (c.completion >= this.providedFile.size) c.finishDownload();
      }
    } else if (this.downloadedFile && !this.remote) this.crashDownload("Connection to remote server lost");
  }
  override killProgram(forced = false) {
    if (this.downloadedFile) this.finalizeDownload();
    if (this.providedFile) {
      for (const c of [...this.clients]) c.crashDownload("Connection terminated by remote server");
      fileservers.delete(this);
      this.providedFile = null;
    }
    return super.killProgram(forced);
  }
  finishDownload() {
    if (!this.computer?.hardDrive()?.storeFile(this.downloadedFile)) this.error = "I/O Error:  Unable to save file. Check your hard drive and try again.";
    this.finalizeDownload();
  }
  crashDownload(msg: string) {
    this.error = msg || "An unknown error has occurred during download";
    this.finalizeDownload();
  }
  finalizeDownload() {
    this.remote?.clients.delete(this);
    this.downloadedFile = null;
    this.remote = null;
    this.completion = 0;
  }
  ui() {
    if (this.error) return `<div class='statusDisplay'><span class='bad'>${e(this.error)}</span></div>${link("PRG_reset", "Reset")}`;
    if (this.downloadedFile) return `<h3>Downloading ${e(this.downloadedFile.filename)}.${this.downloadedFile.filetype}</h3><div class='statusDisplay'>${Math.round(this.completion * 10) / 10}/${this.downloadedFile.size} GQ at ${this.actualNetspeed} GQ/s</div>${link("PRG_reset", "Cancel")}`;
    if (this.providedFile) return `<h3>Sharing ${e(this.providedFile.filename)}.${this.providedFile.filetype}</h3><div class='statusDisplay'>Server ID: ${this.token}<br>Clients: ${this.clients.size}<br>Password: ${this.serverPassword ? "set" : "none"}</div>${link("PRG_setpassword", "Set password", {}, " data-prompt=\"Enter new server password. Leave blank to cancel, input 'none' to disable password.\"")} ${link("PRG_reset", "Stop sharing")}`;
    if (this.uploadMenu) {
      let html = "<h3>Choose a file to share</h3>";
      for (const f of this.computer?.hardDrive()?.storedFiles ?? []) html += `${link("PRG_uploadfile", `${e(f.filename)}.${f.filetype}`, { id: f.uid })} (${f.size} GQ)<br>`;
      return `${html}<br>${link("PRG_reset", "Back")}`;
    }
    let html = `${link("PRG_uploadmenu", "Share a file")}<h3>Available files</h3>`;
    if (!fileservers.size) html += "<i>No files are being shared.</i>";
    for (const s of fileservers) if (s.providedFile) html += `<div class='statusDisplay'>${e(s.providedFile.filename)}.${s.providedFile.filetype} (${s.providedFile.size} GQ)${s.serverPassword ? " <i>password</i>" : ""} ${link("PRG_downloadfile", "Download", { id: s.token }, s.serverPassword ? " data-prompt='Code 401 Unauthorized. Please enter password:'" : "")}</div>`;
    return html;
  }
  override act(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "PRG_downloadfile": {
        const r = [...fileservers].find((s) => s.token === Number(params.id));
        if (!r?.providedFile) return true;
        if (r.serverPassword && clean(params.value) !== r.serverPassword) {
          this.error = "Incorrect Password";
          return true;
        }
        this.remote = r;
        this.downloadedFile = r.providedFile.clone();
        r.clients.add(this);
        return true;
      }
      case "PRG_reset":
        this.error = "";
        this.uploadMenu = false;
        this.finalizeDownload();
        fileservers.delete(this);
        for (const c of [...this.clients]) c.crashDownload("Remote server has forcibly closed the connection");
        this.providedFile = null;
        return true;
      case "PRG_setpassword": {
        const p = clean(params.value);
        if (!p) return true;
        this.serverPassword = p === "none" ? "" : p;
        return true;
      }
      case "PRG_uploadfile": {
        const f = this.computer?.hardDrive()?.storedFiles.find((x) => x.uid === Number(params.id));
        if (!f) {
          this.error = "I/O Error: Unable to locate file on hard drive.";
          return true;
        }
        if (f.unsendable) {
          this.error = "I/O Error: File locked.";
          return true;
        }
        if (f instanceof Program && !f.canRun(user, false, null, true)) {
          this.error = "Access Error: Insufficient rights to upload file.";
          return true;
        }
        this.providedFile = f;
        fileservers.add(this);
        return true;
      }
      case "PRG_uploadmenu":
        this.uploadMenu = true;
        return true;
    }
    return false;
  }
}

// ---- NTNRC chat ----
let convUid = 0;
export class Conversation {
  id = convUid++;
  title = "Untitled Conversation";
  operator: ChatClient | null = null;
  messages: string[] = [];
  clients: ChatClient[] = [];
  password = "";
  constructor() {
    chatChannels.add(this);
  }
  addMessage(text: string, username: string) {
    this.messages.push(`${stationTime(world.time)} ${username}: ${text}`);
    this.trim();
  }
  addStatus(text: string) {
    this.messages.push(`${stationTime(world.time)} -!- ${text}`);
    this.trim();
  }
  trim() {
    if (this.messages.length > 50) this.messages.splice(0, this.messages.length - 50);
  }
  addClient(c: ChatClient) {
    this.clients.push(c);
    this.addStatus(`${c.username} has joined the channel.`);
    // An empty channel's first arrival runs it
    if (!this.operator) this.changeOp(c);
  }
  removeClient(c: ChatClient) {
    if (!this.clients.includes(c)) return;
    this.clients = this.clients.filter((x) => x !== c);
    this.addStatus(`${c.username} has left the channel.`);
    if (c === this.operator) {
      this.operator = null;
      if (this.clients.length) this.changeOp(this.clients[Math.floor(Math.random() * this.clients.length)]);
    }
  }
  changeOp(c: ChatClient) {
    this.operator = c;
    this.addStatus(`Channel operator status transferred to ${c.username}.`);
  }
  destroy() {
    chatChannels.delete(this);
    for (const c of this.clients) if (c.channel === this) c.channel = null;
  }
}
export const chatChannels = new Set<Conversation>();
world.events.on("roundStart", () => {
  for (const c of [...chatChannels]) c.destroy();
  fileservers.clear();
});

export class ChatClient extends Program {
  static override path = "/datum/computer_file/program/chatclient";
  override filename = "ntnrc_client";
  override filedesc = "Chat Client";
  override programIconState = "command";
  override extendedDesc = "This program allows communication over NTNRC network";
  override size = 8;
  override requiresNtnet = true;
  override requiresNtnetFeature = NTNET_COMMUNICATION;
  override networkDestination = "NTNRC server";
  override uiHeader = "ntnrc_idle.gif";
  username = `DefaultUser${100 + Math.floor(Math.random() * 900)}`;
  channel: Conversation | null = null;
  /** Invisible to the channel, ignores passwords */
  netadminMode = false;
  lastMessage: string | null = null;
  override processTick() {
    const latest = this.channel?.messages[this.channel.messages.length - 1] ?? null;
    if (this.programState !== PROGRAM_STATE_KILLED && this.computer?.activeProgram === this) {
      this.uiHeader = "ntnrc_idle.gif";
      this.lastMessage = latest;
      return;
    }
    // In the background, flag new messages
    this.uiHeader = latest && latest !== this.lastMessage ? "ntnrc_new.gif" : "ntnrc_idle.gif";
  }
  override killProgram(forced = false) {
    this.channel?.removeClient(this);
    this.channel = null;
    return super.killProgram(forced);
  }
  ui() {
    const c = this.channel;
    if (!c) {
      let html = `<div class='statusDisplay'>Nickname: <b>${e(this.username)}</b> ${link("PRG_changename", "Change", {}, " data-prompt='Enter new nickname or leave blank to cancel:'")}${this.netadminMode ? " <span class='bad'>ADMIN MODE</span>" : ""} ${link("PRG_toggleadmin", "Admin mode")}</div>`;
      html += `${link("PRG_newchannel", "New channel", {}, " data-prompt='Enter channel name or leave blank to cancel:'")}<h3>Channels</h3>`;
      for (const ch of chatChannels) if (ch.title) html += `${link("PRG_joinchannel", e(ch.title), { id: ch.id }, ch.password && !this.netadminMode ? " data-prompt='Access Denied. Enter password:'" : "")}<br>`;
      return html;
    }
    const op = c.operator === this || this.netadminMode;
    let html = `<h3>${e(c.title)}</h3><div class='statusDisplay' style='max-height:300px;overflow-y:auto'>${c.messages.map(e).join("<br>")}</div>`;
    html += `${link("PRG_speak", "Say", {}, " data-prompt='Enter message or leave blank to cancel:'")} ${link("PRG_savelog", "Save log", {}, " data-prompt='Enter desired logfile name (.log) or leave blank to cancel:'")} ${link("PRG_leavechannel", "Leave")}`;
    if (op) html += `<br>${link("PRG_renamechannel", "Rename", {}, " data-prompt='Enter new channel name or leave blank to cancel:'")} ${link("PRG_setpassword", "Password", {}, " data-prompt=\"Enter new password for this channel. Leave blank to cancel, enter 'nopassword' to remove password completely:\"")} ${link("PRG_deletechannel", "Delete", {}, " data-confirm='Delete this channel?'")}`;
    html += `<h3>Users</h3>${c.clients.map((x) => e(x.username)).join("<br>")}`;
    return html;
  }
  override act(user: Mob, action: string, params: Record<string, unknown>) {
    const c = this.channel;
    switch (action) {
      case "PRG_speak": {
        const text = clean(params.value, 500);
        if (!text || !c) return true;
        c.addMessage(text, this.username);
        log(LogCategory.Say, `${user.ckey} (as ${this.username}) to NTNRC channel ${c.title}: ${text}`);
        return true;
      }
      case "PRG_joinchannel": {
        const ch = [...chatChannels].find((x) => x.id === Number(params.id));
        if (!ch) return true;
        if (this.netadminMode) {
          // No join message, no password: an invisible admin
          this.channel = ch;
          return true;
        }
        if (ch.password && clean(params.value) !== ch.password) return true;
        ch.addClient(this);
        this.channel = ch;
        return true;
      }
      case "PRG_leavechannel":
        c?.removeClient(this);
        this.channel = null;
        return true;
      case "PRG_newchannel": {
        const title = clean(params.value);
        if (!title) return true;
        const ch = new Conversation();
        ch.title = title;
        ch.addClient(this);
        ch.operator = this;
        this.channel = ch;
        return true;
      }
      case "PRG_toggleadmin":
        if (this.netadminMode) {
          this.netadminMode = false;
          c?.removeClient(this);
          this.channel = null;
          return true;
        }
        if (this.canRun(user, true, ACCESS.network)) {
          c?.removeClient(this);
          this.channel = null;
          this.netadminMode = true;
        }
        return true;
      case "PRG_changename": {
        const n = clean(params.value);
        if (!n) return true;
        c?.addStatus(`${this.username} is now known as ${n}.`);
        this.username = n;
        return true;
      }
      case "PRG_savelog": {
        const n = clean(params.value);
        if (!n || !c) return true;
        const f = new DataFile();
        f.filetype = "LOG";
        f.filename = n;
        f.storedData = `[b]Logfile dump from NTNRC channel ${escapeHtml(c.title)}[/b][br]${c.messages.map((m) => `${escapeHtml(m)}[br]`).join("")}[b]Logfile dump completed.[/b]`;
        f.calculateSize();
        const hdd = this.computer?.hardDrive();
        if (!hdd) this.computer?.physicalAtom().visibleMessage(`${e(this.computer.name)} shows an "I/O Error - Hard drive connection error" warning.`);
        else if (!hdd.storeFile(f)) this.computer?.physicalAtom().visibleMessage(`${e(this.computer.name)} shows an "I/O Error - Hard drive may be full. Please free some space and try again. Required space: ${f.size}GQ" warning.`);
        return true;
      }
      case "PRG_renamechannel": {
        if (!c || (c.operator !== this && !this.netadminMode)) return true;
        const n = clean(params.value);
        if (!n) return true;
        c.addStatus(`Channel renamed from ${c.title} to ${n} by operator.`);
        c.title = n;
        return true;
      }
      case "PRG_deletechannel":
        if (c && (c.operator === this || this.netadminMode)) {
          c.destroy();
          this.channel = null;
        }
        return true;
      case "PRG_setpassword": {
        if (!c || (c.operator !== this && !this.netadminMode)) return true;
        const p = clean(params.value);
        if (!p) return true;
        c.password = p === "nopassword" ? "" : p;
        return true;
      }
    }
    return false;
  }
}

// ---- AI integrity restorer ----
export class AiDiag extends Program {
  static override path = "/datum/computer_file/program/aidiag";
  override filename = "aidiag";
  override filedesc = "AI Integrity Restorer";
  override programIconState = "generic";
  override extendedDesc = "This program is capable of reconstructing damaged AI systems. Requires direct AI connection via intellicard slot.";
  override size = 12;
  override usageFlags = PROGRAM_CONSOLE;
  override transferAccess = ACCESS.heads;
  restoring = false;
  slot() {
    const s = this.computer?.aiSlot();
    return s && s.checkFunctionality() ? s : null;
  }
  card() {
    const s = this.slot();
    return s?.enabled ? (s.storedCard as (typeof s.storedCard & { ai?: AI | null; flush?: boolean }) | null) : null;
  }
  ai(): AI | null {
    return this.card()?.ai ?? null;
  }
  override processTick() {
    if (!this.restoring) return;
    const card = this.card();
    const slot = this.slot();
    const ai = this.ai();
    if (!ai || !card) {
      this.restoring = false;
      if (slot) slot.locked = false;
      return;
    }
    if (card.flush) {
      slot!.locked = false;
      this.restoring = false;
      return;
    }
    slot!.locked = true;
    ai.adjustOxyLoss(-1, false);
    ai.adjustFireLoss(-1, false);
    ai.adjustToxLoss(-1, false);
    ai.adjustBruteLoss(-1);
    if (ai.health >= 0 && ai.stat === Stat.Dead) {
      ai.revive(false);
      const p = [...world.players].find((x) => x.ckey === ai.ckey);
      if (p && p.mob instanceof Observer) {
        const ghost = p.mob;
        p.setMob(ai);
        ghost.qdel();
      }
    }
    if (ai.health >= 100) {
      slot!.locked = false;
      this.restoring = false;
    }
  }
  override killProgram(forced = false) {
    this.restoring = false;
    return super.killProgram(forced);
  }
  ui() {
    const card = this.card();
    if (!card) return "<span class='bad'>Please insert an intelliCard.</span>";
    const ai = this.ai();
    if (!ai) return "<span class='bad'>No AI located</span>";
    if (card.flush) return "<span class='bad'>Flush in progress</span>";
    const L = ai.laws;
    let laws = "";
    if (L.zeroth) laws += `<b>0:</b> ${e(L.zeroth)}<br>`;
    let n = 1;
    for (const l of [...L.inherent, ...L.supplied]) if (l) laws += `<b>${n++}:</b> ${e(l)}<br>`;
    let html = `<div class='statusDisplay'><b>${e(ai.name)}</b><br><b>Integrity:</b> ${Math.round((ai.health + 100) / 2)}%<br>${ai.stat === Stat.Dead ? "<span class='bad'>AI non-functional</span>" : "<span class='good'>AI functional</span>"}</div><h3>Laws</h3>${laws}<br>`;
    html += this.restoring ? "Reconstruction in progress..." : link("PRG_beginReconstruction", "Begin Reconstruction");
    return `${html} ${link("PRG_eject", "Eject card")}`;
  }
  override act(user: Mob, action: string) {
    const ai = this.ai();
    if (!ai) this.restoring = false;
    if (action === "PRG_beginReconstruction") {
      if (ai && ai.health < 100) {
        this.restoring = true;
        const ghost = [...world.players].find((p) => p.ckey === ai.ckey && p.mob instanceof Observer);
        ghost?.toChat("<span class='ghostalert'>Your core files are being restored! Return to your body if you want to be revived.</span>");
      }
      return true;
    }
    if (action === "PRG_eject") {
      this.slot()?.tryEject(0, user);
      return true;
    }
    return false;
  }
}

// ---- ID card modification ----
export class CardMod extends Program {
  static override path = "/datum/computer_file/program/card_mod";
  override filename = "cardmod";
  override filedesc = "ID Card Modification";
  override programIconState = "id";
  override extendedDesc = "Program for programming employee ID cards to access parts of the station.";
  override transferAccess = ACCESS.heads;
  override size = 8;
  /** 0 manifest, 1 modify, 2 manage job slots */
  modMode = 1;
  authenticated = false;
  /** A department head rather than the HoP or captain */
  minor = false;
  regionAccess = new Set<number>();
  subordinates = new Set<string>();
  openedPositions = new Map<string, number>();
  lastSlotChange = 0;
  override eventIdRemoved(_background: boolean, slot: number) {
    if (!slot || slot === 2) this.logout();
  }
  logout() {
    this.authenticated = this.minor = false;
    this.regionAccess.clear();
    this.subordinates.clear();
  }
  target(): IdCard | null {
    const c = this.computer?.cardSlot()?.storedCard;
    return c instanceof IdCard ? c : null;
  }
  auth(): IdCard | null {
    const c = this.computer?.cardSlot()?.storedCard2;
    return c instanceof IdCard ? c : null;
  }
  authorized() {
    if (this.authenticated) return true;
    const card = this.auth();
    if (!card) return false;
    this.regionAccess.clear();
    this.subordinates.clear();
    if (card.access.includes(ACCESS.change_ids)) {
      this.minor = false;
      this.authenticated = true;
      return true;
    }
    const addSubs = (head: string) => {
      for (const j of jobList()) if (j.departmentHead.includes(head)) this.subordinates.add(j.title);
    };
    if (card.access.includes(ACCESS.hop)) {
      this.regionAccess.add(1).add(6);
      addSubs("Head of Personnel");
    }
    for (const [acc, head, region] of HEAD_REGIONS) {
      if (card.access.includes(ACCESS[acc])) {
        this.regionAccess.add(region);
        addSubs(head);
      }
    }
    if (!this.regionAccess.size) return false;
    this.minor = true;
    this.authenticated = true;
    return true;
  }
  editable() {
    if (!this.minor) return new Set(allRegionAccess());
    const s = new Set<number>();
    for (const r of this.regionAccess) for (const a of regions()[r - 1]?.access ?? []) s.add(a);
    return s;
  }
  canOpen(j: Job) {
    if (BLACKLISTED.has(j.title)) return "denied";
    const crew = [...world.players].filter((p) => p.mob && !p.inLobby).length;
    if (j.totalPositions > crew * 0.3) return "denied";
    if (Date.now() - this.lastSlotChange < 30_000 && (this.openedPositions.get(j.title) ?? 0) >= 0) return "cooldown";
    return "ok";
  }
  canClose(j: Job) {
    if (BLACKLISTED.has(j.title) || j.totalPositions <= j.currentPositions) return "denied";
    if ((this.openedPositions.get(j.title) ?? 0) > 0) return "ok";
    if (Date.now() - this.lastSlotChange < 30_000) return "cooldown";
    return "ok";
  }
  ui() {
    const slot = this.computer?.cardSlot();
    const printer = this.computer?.printer();
    if (!slot && this.modMode === 1) this.modMode = 0;
    const authed = this.authorized();
    let html = `${link("PRG_switchm", "Access Modification", { target: "mod" })} ${link("PRG_switchm", "Crew Manifest", { target: "manifest" })} ${link("PRG_switchm", "Job Management", { target: "manage" })}${printer ? ` ${link("PRG_print", "Print")}` : ""}<hr>`;
    if (this.modMode === 0) {
      html += "<h3>Crew Manifest</h3>";
      for (const t of sortRecord(dataCore.general, "name")) html += `${t.fields.name} - ${t.fields.rank}<br>`;
      return html;
    }
    if (this.modMode === 2) {
      html += "<h3>Job Management</h3><table>";
      for (const j of jobList()) {
        if (j.silicon || BLACKLISTED.has(j.title)) continue;
        const canAct = authed && !this.minor;
        const o = this.canOpen(j), c = this.canClose(j);
        html += `<tr><td>${e(j.title)}</td><td>${j.currentPositions}/${j.totalPositions}</td><td>${canAct && o === "ok" ? link("PRG_open_job", "Open Position", { target: j.title }) : o === "cooldown" ? "Cooldown" : "Denied"}</td><td>${canAct && c === "ok" ? link("PRG_close_job", "Close Position", { target: j.title }) : c === "cooldown" ? "Cooldown" : "Denied"}</td></tr>`;
      }
      return `${html}</table>`;
    }
    const t = this.target();
    const a = this.auth();
    html += `<div class='statusDisplay'><b>Authorization:</b> ${link("PRG_eject", a ? e(a.name) : "-----", { target: "auth" })}<br><b>Target:</b> ${link("PRG_eject", t ? e(t.name) : "-----", { target: "id" })}</div>`;
    if (!authed || !t) return html;
    html += `<div class='statusDisplay'><b>Registered name:</b> ${link("PRG_edit", e(t.registeredName ?? "-----"), { name: 1 }, " data-prompt='Enter name.'")}<br><b>Assignment:</b> ${e(t.assignment ?? "Unassigned")}`;
    if (this.subordinates.has(t.assignment ?? "") || t.assignment === "Assistant" || !this.minor) html += ` ${link("PRG_terminate", "Terminate", {}, " data-confirm='Terminate this employee?'")}`;
    html += "</div>";
    if (!this.minor) {
      html += "<h3>Assign a job</h3>";
      html += jobList().filter((j) => !j.silicon).map((j) => link("PRG_assign", e(j.title), { assign_target: j.title })).join(" ") + ` ${link("PRG_assign", "Custom", { assign_target: "Custom" }, " data-prompt='Enter a custom job assignment.'")}`;
    }
    const ed = this.editable();
    regions().forEach((r, i) => {
      if (this.minor && !this.regionAccess.has(i + 1)) return;
      html += `<h3>${e(r.name)}</h3>`;
      html += r.access.filter((x) => ed.has(x)).map((x) => link("PRG_access", t.access.includes(x) ? `<b>${e(ACCESS_NAMES[x] ?? `Access ${x}`)}</b>` : e(ACCESS_NAMES[x] ?? `Access ${x}`), { access_target: x, allowed: t.access.includes(x) ? 1 : 0 })).join(" ");
    });
    return html;
  }
  override act(user: Mob, action: string, params: Record<string, unknown>) {
    const slot = this.computer?.cardSlot();
    if (!slot) return false;
    const t = this.target();
    switch (action) {
      case "PRG_switchm":
        this.modMode = params.target === "manifest" ? 0 : params.target === "manage" ? 2 : 1;
        return true;
      case "PRG_eject": {
        const which = params.target === "auth" ? 2 : 1;
        const card = which === 2 ? slot.storedCard2 : slot.storedCard;
        if (card) {
          // manifest_modify(): ejecting either card files the target card's assignment
          if (t) dataCore.manifestModify(t.registeredName ?? "", t.assignment ?? "");
          if (which === 2) this.logout();
          if (card instanceof IdCard) card.updateLabel();
          slot.tryEject(which, user);
        } else {
          const held = (user as Mob & { getActiveHeld?(): unknown }).getActiveHeld?.();
          if (held instanceof IdCard && user.transferItemTo(held, slot)) {
            if (which === 2) slot.storedCard2 = held;
            else slot.storedCard = held;
          }
        }
        return true;
      }
      case "PRG_print": {
        const printer = this.computer?.printer();
        if (!printer) return true;
        let ok: boolean;
        if (this.modMode && t && this.authorized()) {
          const by = this.auth()?.registeredName ?? (user instanceof Human ? user.getIdCard()?.registeredName : null) ?? "Unknown";
          ok = printer.printText(`<h4>Access Report</h4><u>Prepared By:</u> ${e(by)}<br><u>For:</u> ${e(t.registeredName ?? "Unregistered")}<br><hr><u>Assignment:</u> ${e(t.assignment ?? "")}<br><u>Access:</u><br>${t.access.map((x) => `  ${e(ACCESS_NAMES[x] ?? "")}`).join("")}`, "access report");
        } else ok = printer.printText(`<h4>Crew Manifest</h4><br>${dataCore.getManifest(false)}`, `crew manifest (${stationTime(world.time)})`);
        if (!ok) user.toChat("<span class='notice'>Hardware error: Printer was unable to print the file. It may be out of paper.</span>");
        else this.computer?.physicalAtom().visibleMessage(`<span class='notice'>${e(this.computer.name)} prints out paper.</span>`);
        return true;
      }
      case "PRG_terminate":
        if (!t || !this.authorized()) return true;
        if (!this.minor || this.subordinates.has(t.assignment ?? "") || t.assignment === "Assistant") {
          t.assignment = "Unassigned";
          const all = new Set(allRegionAccess());
          t.access = t.access.filter((x) => !all.has(x));
          t.updateLabel();
        }
        return true;
      case "PRG_edit": {
        if (!t || !this.authorized()) return true;
        const n = String(params.value ?? "").replace(/[^A-Za-z0-9 .'\-]/g, "").trim().slice(0, 42);
        if (n) {
          t.registeredName = n;
          t.updateLabel();
        } else this.computer?.physicalAtom().visibleMessage(`<span class='notice'>${e(this.computer.name)} buzzes rudely.</span>`);
        return true;
      }
      case "PRG_assign": {
        if (!t || !this.authorized() || this.minor) return true;
        const title = String(params.assign_target ?? "");
        if (title === "Custom") {
          const custom = clean(params.value, 45);
          if (custom) t.assignment = custom;
          t.updateLabel();
          return true;
        }
        const job = JOBS.get(title);
        if (!job) return user.toChat(`<span class='warning'>No log exists for this job: ${e(title)}</span>`), true;
        const all = new Set(allRegionAccess());
        t.access = [...new Set([...t.access.filter((x) => !all.has(x)), ...(job.access.length ? job.access : job.minimalAccess)])];
        t.assignment = title;
        t.updateLabel();
        log(LogCategory.Game, `${user.ckey} assigned ${t.registeredName}'s ID to ${title} with a modular computer`);
        return true;
      }
      case "PRG_access": {
        if (!t || !this.authorized()) return true;
        const x = Number(params.access_target);
        if (!this.editable().has(x)) return true;
        t.access = t.access.filter((y) => y !== x);
        if (!Number(params.allowed)) t.access.push(x);
        return true;
      }
      case "PRG_open_job":
      case "PRG_close_job": {
        if (!this.authorized() || this.minor) return true;
        const j = JOBS.get(String(params.target));
        if (!j) return true;
        const opened = this.openedPositions.get(j.title) ?? 0;
        if (action === "PRG_open_job") {
          if (this.canOpen(j) !== "ok") return true;
          if (opened >= 0) this.lastSlotChange = Date.now();
          j.totalPositions++;
          this.openedPositions.set(j.title, opened + 1);
        } else {
          if (this.canClose(j) !== "ok") return true;
          if (opened <= 0) this.lastSlotChange = Date.now();
          j.totalPositions--;
          this.openedPositions.set(j.title, opened - 1);
        }
        return true;
      }
    }
    return false;
  }
}

for (const p of [PowerMonitorProgram, AlarmMonitor, SupermatterMonitor, NtnetMonitor, NtTransfer, ChatClient, AiDiag, CardMod]) registerProgram(p);
