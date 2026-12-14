// Modular computer programs, part two. Ported from modules/modular_computers/file_system/programs: the power
// monitor, alarm monitor, supermatter monitor, NTNet diagnostics, P2P file transfer, the NTNRC chat client (with
// NTNet/NTNRC/conversation.dm), the AI integrity restorer and ID card modification.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Area } from "../../engine/area";
import { theStationAreas } from "../../engine/area";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Human } from "../mobs/human";
import type { AI } from "../mobs/silicon";
import { notifyGhostCloning } from "../mobs/observer";
import { rejectBadName } from "../mobs/naming";
import { Cable, getApc, displayPower, Terminal, type Powernet } from "../power/power";
import type { Apc } from "../power/apc";
import { Supermatter, SUPERMATTER_INACTIVE } from "../power/engine";
import { airOf } from "../atmos/air";
import { GASES } from "../atmos/gas";
import { dataCore, sortRecord } from "../datacore";
import { IdCard } from "../items/items";
import { ACCESS, ACCESS_NAMES, ALL_CENTCOM_JOBS, allCentcomAccess, allStationAccess, centcomAccess, centcomAccessDesc, regionAccesses, regionAccessesName } from "../access";
import { JOBS, jobList, ENGINEERING_POSITIONS, MEDICAL_POSITIONS, SCIENCE_POSITIONS, SECURITY_POSITIONS, SUPPLY_POSITIONS, CIVILIAN_POSITIONS, type Job } from "../jobs";
import { jobSlotClock, playerCount } from "../machinery/idconsole";
import { stationName } from "../station_name";
import { settings } from "../../config";
import { prompts } from "../input";
import { userkey, rand, pick, rejectBadText, sanitize, strippedInput, stripHtmlSimple, stationTimeTimestamp } from "../util";
import { isMiningLevel, isStationLevel } from "../levels";
import { log, LogCategory } from "../../log";
import { ntnet, NtnetFunction, NTNETSPEED_LOWSIGNAL, NTNETSPEED_HIGHSIGNAL, NTNETSPEED_ETHERNET, MIN_NTNET_LOGS, MAX_NTNET_LOGS } from "./ntnet";
import { Program, registerProgram, LogFile, ProgramState, PROGRAM_CONSOLE, type ComputerFile } from "./programs";
import { MC } from "./hardware";
import type { CardSlot, Printer } from "./hardware";

// ---- powermonitor.dm ----
/** /datum/computer_file/program/power_monitor: the console version is machinery/monitors.ts */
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
  override tguiId = "ntos_power_monitor";
  override uiX = 1200;
  override uiY = 1000;
  hasAlert = 0;
  attachedWire: Cable | null = null;
  localApc: Apc | null = null;
  history: { supply?: number[]; demand?: number[] } = {};
  recordSize = 60;
  recordInterval = 50;
  nextRecord = 0;

  override runProgram(user: Mob) {
    const ran = super.runProgram(user);
    this.search();
    this.history.supply = [];
    this.history.demand = [];
    return ran;
  }
  override processTick() {
    if (!this.getPowernet()) this.search();
    else this.record();
    return undefined;
  }
  /** search(): keep in sync with the console's version */
  search() {
    const T = this.computer?.getTurf() ?? null;
    this.attachedWire = (T?.contents.find((c) => c instanceof Cable) as Cable | undefined) ?? null;
    if (this.attachedWire) return;
    // Not directly on a wire: the APC powering its area, for that powernet instead
    const A = T?.area ?? null;
    if (!A) return;
    this.localApc = getApc(A) as unknown as Apc | null;
    if (!this.localApc) return;
    // This really shouldn't happen without badminnery
    if (!this.localApc.terminal) this.localApc = null;
  }
  getPowernet(): Powernet | null {
    if (this.attachedWire || this.localApc?.terminal) return this.attachedWire ? this.attachedWire.powernet : this.localApc!.terminal!.powernet;
    return null;
  }
  record() {
    if (world.time < this.nextRecord) return;
    this.nextRecord = world.time + this.recordInterval;
    const connectedPowernet = this.getPowernet();
    const supply = this.history.supply!;
    if (connectedPowernet) supply.push(connectedPowernet.viewavail);
    if (supply.length > this.recordSize) supply.splice(0, 1);
    const demand = this.history.demand!;
    if (connectedPowernet) demand.push(connectedPowernet.viewload);
    if (demand.length > this.recordSize) demand.splice(0, 1);
  }
  override uiData() {
    const connectedPowernet = this.getPowernet();
    const data = this.getHeaderData();
    data.stored = this.recordSize;
    data.interval = this.recordInterval / 10;
    data.attached = !!connectedPowernet;
    if (connectedPowernet) {
      data.supply = displayPower(connectedPowernet.viewavail);
      data.demand = displayPower(connectedPowernet.viewload);
    }
    data.history = this.history;
    const areas: Record<string, unknown>[] = [];
    if (connectedPowernet) {
      for (const term of connectedPowernet.nodes) {
        if (!(term instanceof Terminal)) continue;
        const A = term.master as Apc | null;
        if (!A?.isType("/obj/machinery/power/apc")) continue;
        areas.push({ name: A.area?.name, charge: A.cell ? A.cell.percent() : 0, load: displayPower(A.lastusedTotal), charging: A.charging, eqp: A.equipment, lgt: A.lighting, env: A.environ });
      }
    }
    data.areas = areas;
    return data;
  }
}

// ---- alarm.dm ----
type AlarmEntry = [Area, unknown, Atom[]];
/** GLOB.alarmdisplay: the alarm monitors that are running */
export const alarmDisplay: AlarmMonitor[] = [];

/** /datum/computer_file/program/alarm_monitor */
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
  override tguiId = "ntos_station_alert";
  override uiX = 315;
  override uiY = 500;
  hasAlert = false;
  alarms: Record<string, Map<string, AlarmEntry>> = { Fire: new Map(), Atmosphere: new Map(), Power: new Map() };

  override processTick() {
    super.processTick();
    if (this.hasAlert) {
      this.programIconState = "alert-red";
      this.uiHeader = "alarm_red.gif";
      this.updateComputerIcon();
    } else {
      this.programIconState = "alert-green";
      this.uiHeader = "alarm_green.gif";
      this.updateComputerIcon();
    }
    return 1;
  }
  override uiData() {
    const data = this.getHeaderData();
    const alarms: Record<string, string[]> = {};
    for (const cls in this.alarms) alarms[cls] = [...this.alarms[cls].keys()];
    data.alarms = alarms;
    return data;
  }
  /** triggerAlarm(): station areas on the station, anything but ruins on the mining level */
  triggerAlarm(cls: string, A: Area, O: unknown, source: Atom) {
    if (isStationLevel(source.z)) {
      if (!theStationAreas().has(A.type)) return undefined;
    } else if (!isMiningLevel(source.z) || A.isType("/area/ruin")) return undefined;
    const L = this.alarms[cls];
    const alarm = L.get(A.name);
    if (alarm) {
      const sources = alarm[2];
      if (!sources.includes(source)) sources.push(source);
      return 1;
    }
    let C: unknown = null;
    if (O && Array.isArray(O)) {
      if (O.length === 1) C = O[0];
    } else if (O && (O as Atom).isType?.("/obj/machinery/camera")) C = O;
    L.set(A.name, [A, C ? C : O, [source]]);
    this.updateAlarmDisplay();
    return 1;
  }
  cancelAlarm(cls: string, A: Area, origin: Atom) {
    const L = this.alarms[cls];
    let cleared = false;
    const alarm = L.get(A.name);
    if (alarm) {
      const srcs = alarm[2];
      if (srcs.includes(origin)) srcs.splice(srcs.indexOf(origin), 1);
      if (srcs.length === 0) {
        cleared = true;
        L.delete(A.name);
      }
    }
    this.updateAlarmDisplay();
    return !cleared;
  }
  updateAlarmDisplay() {
    this.hasAlert = false;
    for (const cat in this.alarms) if (this.alarms[cat].size) this.hasAlert = true;
  }
  override runProgram(user: Mob) {
    const ran = super.runProgram(user);
    alarmDisplay.push(this);
    return ran;
  }
  override killProgram(forced = false) {
    const i = alarmDisplay.indexOf(this);
    if (i >= 0) alarmDisplay.splice(i, 1);
    return super.killProgram(forced);
  }
}
world.events.on("alarmTriggered", (cls: string, A: Area, source: Atom, cameras?: unknown) => {
  for (const P of [...alarmDisplay]) P.triggerAlarm(cls, A, cameras ?? null, source);
});
world.events.on("alarmCancelled", (cls: string, A: Area, source: Atom) => {
  for (const P of [...alarmDisplay]) P.cancelAlarm(cls, A, source);
});

// ---- sm_monitor.dm ----
/** /datum/computer_file/program/supermatter_monitor */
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
  override tguiId = "ntos_supermatter_monitor";
  override uiX = 600;
  override uiY = 400;
  lastStatus = SUPERMATTER_INACTIVE;
  supermatters: Supermatter[] | null = null;
  /** The crystal on screen */
  active: Supermatter | null = null;

  override processTick() {
    super.processTick();
    const newStatus = this.getStatus();
    if (this.lastStatus !== newStatus) {
      this.lastStatus = newStatus;
      this.uiHeader = `smmon_${this.lastStatus}.gif`;
      this.programIconState = `smmon_${this.lastStatus}`;
      this.computer?.updateIcon();
    }
    return undefined;
  }
  override runProgram(user: Mob) {
    const ran = super.runProgram(user);
    this.refresh();
    return ran;
  }
  override killProgram(forced = false) {
    this.active = null;
    this.supermatters = null;
    return super.killProgram(forced);
  }
  /** refresh(): the crystals on a tile, on the station, mining or our own level */
  refresh() {
    this.supermatters = [];
    const T = this.computer?.physicalAtom().getTurf();
    if (!T) return;
    for (const S of world.atoms.values()) {
      if (!(S instanceof Supermatter)) continue;
      // Delaminating, not within coverage, not on a tile
      if (!S.loc?.isTurf() || !(isStationLevel(S.z) || isMiningLevel(S.z) || S.z === T.z)) continue;
      this.supermatters.push(S);
    }
    if (!this.active || !this.supermatters.includes(this.active)) this.active = null;
  }
  getStatus() {
    let status = SUPERMATTER_INACTIVE;
    for (const S of this.supermatters ?? []) status = Math.max(status, S.getStatus());
    return status;
  }
  override uiData() {
    const data = this.getHeaderData();
    if (this.active) {
      const T = this.active.getTurf();
      if (!T) {
        this.active = null;
        this.refresh();
        return null;
      }
      const air = airOf(T);
      if (!air) {
        this.active = null;
        return null;
      }
      data.active = true;
      data.SM_integrity = this.active.getIntegrity();
      data.SM_power = this.active.power;
      data.SM_ambienttemp = air.temperature;
      data.SM_ambientpressure = air.pressure();
      const gasdata: { name: string; amount: number }[] = [];
      const total = air.totalMoles();
      for (const gasid in air.gases) gasdata.push({ name: GASES[gasid]?.name ?? gasid, amount: total ? Math.round((100 * air.gases[gasid]) / total * 100) / 100 : 0 });
      data.gases = gasdata;
    } else {
      const SMS: { area_name: string; integrity: number; uid: number }[] = [];
      for (const S of this.supermatters ?? []) {
        const A = S.getTurf()?.area;
        if (A) SMS.push({ area_name: A.name, integrity: S.getIntegrity(), uid: S.uid });
      }
      data.active = false;
      data.supermatters = SMS;
    }
    return data;
  }
  override act(user: Mob, action: string, params: Record<string, unknown>) {
    const parent = super.act(user, action, params);
    if (parent !== undefined) return parent;
    switch (action) {
      case "PRG_clear":
        this.active = null;
        return true;
      case "PRG_refresh":
        this.refresh();
        return true;
      case "PRG_set": {
        const newuid = Number(params.target);
        for (const S of this.supermatters ?? []) if (S.uid === newuid) this.active = S;
        return true;
      }
    }
    return undefined;
  }
}

// ---- ntmonitor.dm ----
/** /datum/computer_file/program/ntnetmonitor */
export class NtnetMonitor extends Program {
  static override path = "/datum/computer_file/program/ntnetmonitor";
  override filename = "ntmonitor";
  override filedesc = "NTNet Diagnostics and Monitoring";
  override programIconState = "comm_monitor";
  override extendedDesc = "This program monitors stationwide NTNet network, provides access to logging systems, and allows for configuration changes";
  override size = 12;
  override requiresNtnet = true;
  /** Network control is a more secure program */
  override requiredAccess = ACCESS.network;
  override availableOnNtnet = true;
  override tguiId = "ntos_net_monitor";

  override async act(user: Mob, action: string, params: Record<string, unknown>) {
    const parent = await super.act(user, action, params);
    if (parent !== undefined) return parent;
    switch (action) {
      case "resetIDS":
        ntnet.resetIDS();
        return true;
      case "toggleIDS":
        ntnet.toggleIDS();
        return true;
      case "toggleWireless": {
        // Turning it back on needs no prompt
        if (ntnet.settingDisabled) {
          ntnet.settingDisabled = false;
          return true;
        }
        // Wirelessly connected computers won't reconnect without NTNet, which may stop anyone turning it back on
        const response = await prompts.alert(user, "Really disable NTNet wireless? If your computer is connected wirelessly you won't be able to turn it back on! This will affect all connected wireless devices.", "NTNet shutdown", ["Yes", "No"]);
        if (response === "Yes") ntnet.settingDisabled = true;
        return true;
      }
      case "purgelogs":
        ntnet.purgeLogs();
        return true;
      case "updatemaxlogs": {
        const logcount = Number(await prompts.text(user, "", `Enter amount of logs to keep in memory (${MIN_NTNET_LOGS}-${MAX_NTNET_LOGS}):`, 1024));
        ntnet.updateMaxLogCount(logcount);
        return true;
      }
      case "toggle_function":
        ntnet.toggleFunction(Number(params.id));
        return true;
    }
    return undefined;
  }
  override uiData() {
    const data = this.getHeaderData();
    data.ntnetstatus = ntnet.checkFunction();
    data.ntnetrelays = ntnet.relays.length;
    data.idsstatus = ntnet.intrusionDetectionEnabled;
    data.idsalarm = ntnet.intrusionDetectionAlarm;
    data.config_softwaredownload = ntnet.settingSoftwaredownload;
    data.config_peertopeer = ntnet.settingPeertopeer;
    data.config_communication = ntnet.settingCommunication;
    data.config_systemcontrol = ntnet.settingSystemcontrol;
    data.ntnetlogs = ntnet.logs.map((entry) => ({ entry }));
    data.ntnetmaxlogs = ntnet.settingMaxlogcount;
    return data;
  }
}

// ---- nttransfer.dm ----
/** /datum/computer_file/program/nttransfer */
export class NtTransfer extends Program {
  static override path = "/datum/computer_file/program/nttransfer";
  private static nttransferUid = 0;
  override filename = "nttransfer";
  override filedesc = "P2P Transfer Client";
  override extendedDesc = "This program allows for simple file transfer via direct peer to peer connection.";
  override programIconState = "comm_logs";
  override size = 7;
  override requiresNtnet = true;
  override requiresNtnetFeature = NtnetFunction.PeerToPeer;
  override networkDestination = "other device via P2P tunnel";
  override availableOnNtnet = true;
  override tguiId = "ntos_net_transfer";
  /** Error screen */
  error = "";
  /** Optional password to download the file */
  serverPassword = "";
  /** File which is provided to clients */
  providedFile: ComputerFile | null = null;
  /** File which is being downloaded */
  downloadedFile: ComputerFile | null = null;
  connectedClients: NtTransfer[] = [];
  /** Client side: who we download from */
  remote: NtTransfer | null = null;
  /** Download progress in GQ */
  downloadCompletion = 0;
  /** Our connectivity speed in GQ/s */
  downloadNetspeed = 0;
  /** Displayed in the UI, the actual transfer speed */
  actualNetspeed = 0;
  uniqueToken = NtTransfer.nttransferUid++;
  /** Whether we show the program list and upload menu */
  uploadMenu = 0;

  override processTick() {
    // Server mode
    this.updateNetspeed();
    if (this.providedFile) {
      for (const C of [...this.connectedClients]) {
        // Limited by the slower device; a multicast, so every client runs at the same speed
        C.actualNetspeed = Math.min(C.downloadNetspeed, this.downloadNetspeed);
        C.downloadCompletion += C.actualNetspeed;
        if (C.downloadCompletion >= this.providedFile.size) C.finishDownload();
      }
    } else if (this.downloadedFile) {
      // Client mode
      if (!this.remote) this.crashDownload("Connection to remote server lost");
    }
    return undefined;
  }
  /** kill_program(): a server disconnects its clients, but stays listed with its file */
  override killProgram(forced = false) {
    // Client mode, clean up variables for next use
    if (this.downloadedFile) this.finalizeDownload();
    // Server mode, disconnect all clients
    if (this.providedFile) {
      for (const P of [...this.connectedClients]) P.crashDownload("Connection terminated by remote server");
      this.downloadedFile = null;
    }
    return super.killProgram(forced);
  }
  updateNetspeed() {
    this.downloadNetspeed = 0;
    switch (this.ntnetStatus) {
      case 1:
        this.downloadNetspeed = NTNETSPEED_LOWSIGNAL;
        break;
      case 2:
        this.downloadNetspeed = NTNETSPEED_HIGHSIGNAL;
        break;
      case 3:
        this.downloadNetspeed = NTNETSPEED_ETHERNET;
        break;
    }
  }
  /** finish_download(): stored on the drive, if it fits */
  finishDownload() {
    const hardDrive = this.computer?.hardDrive();
    if (!this.computer || !hardDrive || !hardDrive.storeFile(this.downloadedFile)) this.error = "I/O Error:  Unable to save file. Check your hard drive and try again.";
    this.finalizeDownload();
  }
  crashDownload(message: string | null) {
    this.error = message ? message : "An unknown error has occurred during download";
    this.finalizeDownload();
  }
  finalizeDownload() {
    if (this.remote) {
      const i = this.remote.connectedClients.indexOf(this);
      if (i >= 0) this.remote.connectedClients.splice(i, 1);
    }
    this.downloadedFile = null;
    this.remote = null;
    this.downloadCompletion = 0;
  }
  override async act(user: Mob, action: string, params: Record<string, unknown>) {
    const parent = await super.act(user, action, params);
    if (parent !== undefined) return parent;
    switch (action) {
      case "PRG_downloadfile": {
        for (const P of ntnet.fileservers) {
          if (`${P.uniqueToken}` === String(params.id)) {
            this.remote = P;
            break;
          }
        }
        if (!this.remote || !this.remote.providedFile) return undefined;
        if (this.remote.serverPassword) {
          const pass = rejectBadText(await prompts.text(user, "Password required", "Code 401 Unauthorized. Please enter password:", 512));
          if (pass !== this.remote.serverPassword) {
            this.error = "Incorrect Password";
            return undefined;
          }
        }
        this.downloadedFile = this.remote.providedFile.clone();
        this.remote.connectedClients.push(this);
        return true;
      }
      case "PRG_reset": {
        this.error = "";
        this.uploadMenu = 0;
        this.finalizeDownload();
        const i = ntnet.fileservers.indexOf(this);
        if (i >= 0) ntnet.fileservers.splice(i, 1);
        for (const T of [...this.connectedClients]) T.crashDownload("Remote server has forcibly closed the connection");
        this.providedFile = null;
        return true;
      }
      case "PRG_setpassword": {
        const pass = rejectBadText(await prompts.text(user, "Server security", "Enter new server password. Leave blank to cancel, input 'none' to disable password.", 512, "none"));
        if (!pass) return undefined;
        if (pass === "none") {
          this.serverPassword = "";
          return undefined;
        }
        this.serverPassword = pass;
        return true;
      }
      case "PRG_uploadfile": {
        const hardDrive = this.computer!.hardDrive()!;
        for (const F of hardDrive.storedFiles) {
          if (`${F.uid ?? ""}` !== String(params.id)) continue;
          if (F.unsendable) {
            this.error = "I/O Error: File locked.";
            return undefined;
          }
          // The access error is shown, but the file goes up anyway
          if (F instanceof Program && !F.canRun(user, false, null, true)) this.error = "Access Error: Insufficient rights to upload file.";
          this.providedFile = F;
          ntnet.fileservers.push(this);
          return undefined;
        }
        this.error = "I/O Error: Unable to locate file on hard drive.";
        return true;
      }
      case "PRG_uploadmenu":
        this.uploadMenu = 1;
        return undefined;
    }
    return undefined;
  }
  override uiData() {
    const data = this.getHeaderData();
    if (this.error) data.error = this.error;
    else if (this.downloadedFile) {
      data.downloading = 1;
      data.download_size = this.downloadedFile.size;
      data.download_progress = this.downloadCompletion;
      data.download_netspeed = this.actualNetspeed;
      data.download_name = `${this.downloadedFile.filename}.${this.downloadedFile.filetype}`;
    } else if (this.providedFile) {
      data.uploading = 1;
      data.upload_uid = this.uniqueToken;
      data.upload_clients = this.connectedClients.length;
      data.upload_haspassword = this.serverPassword ? 1 : 0;
      data.upload_filename = `${this.providedFile.filename}.${this.providedFile.filetype}`;
    } else if (this.uploadMenu) {
      const hardDrive = this.computer!.hardDrive()!;
      data.upload_filelist = hardDrive.storedFiles.map((F) => ({ uid: F.uid, filename: `${F.filename}.${F.filetype}`, size: F.size }));
    } else {
      data.servers = ntnet.fileservers.map((P) => ({ uid: P.uniqueToken, filename: `${P.providedFile!.filename}.${P.providedFile!.filetype}`, size: P.providedFile!.size, haspassword: P.serverPassword ? 1 : 0 }));
    }
    return data;
  }
}

// ---- NTNet/NTNRC/conversation.dm ----
/** /datum/ntnet_conversation: an NTNRC channel */
export class Conversation {
  private static ntnrcUid = 0;
  id: number;
  title = "Untitled Conversation";
  /** The channel's "administrator": its creator, to begin with */
  operator: ChatClient | null = null;
  messages: string[] = [];
  clients: ChatClient[] = [];
  password = "";

  constructor() {
    this.id = Conversation.ntnrcUid++;
    ntnet.chatChannels.push(this);
  }
  destroy() {
    const i = ntnet.chatChannels.indexOf(this);
    if (i >= 0) ntnet.chatChannels.splice(i, 1);
  }
  addMessage(message: string, username: string) {
    this.messages.push(`${stationTimeTimestamp(world.time)} ${username}: ${message}`);
    this.trimMessageList();
  }
  addStatusMessage(message: string) {
    this.messages.push(`${stationTimeTimestamp(world.time)} -!- ${message}`);
    this.trimMessageList();
  }
  /** trim_message_list(): Copy(len-50, 0) keeps the last fifty-one */
  trimMessageList() {
    if (this.messages.length <= 50) return;
    this.messages = this.messages.slice(this.messages.length - 51);
  }
  addClient(C: ChatClient) {
    this.clients.push(C);
    this.addStatusMessage(`${C.username} has joined the channel.`);
    // No operator, so the channel was empty: this user is the operator
    if (!this.operator) this.changeop(C);
  }
  removeClient(C: ChatClient) {
    if (!this.clients.includes(C)) return;
    this.clients.splice(this.clients.indexOf(C), 1);
    this.addStatusMessage(`${C.username} has left the channel.`);
    // Channel operator left, pick a new operator
    if (C === this.operator) {
      this.operator = null;
      if (this.clients.length) this.changeop(pick(this.clients));
    }
  }
  changeop(newop: ChatClient) {
    this.operator = newop;
    this.addStatusMessage(`Channel operator status transferred to ${newop.username}.`);
  }
  changeTitle(newtitle: string, client: ChatClient) {
    // Not authorised
    if (this.operator !== client) return false;
    this.addStatusMessage(`${client.username} has changed channel title from ${this.title} to ${newtitle}`);
    this.title = newtitle;
    return undefined;
  }
}

// ---- ntnrc_client.dm ----
/** /datum/computer_file/program/chatclient: its New() never calls the parent's, so it has no file uid */
export class ChatClient extends Program {
  static override path = "/datum/computer_file/program/chatclient";
  override filename = "ntnrc_client";
  override filedesc = "Chat Client";
  override programIconState = "command";
  override extendedDesc = "This program allows communication over NTNRC network";
  override size = 8;
  override requiresNtnet = true;
  override requiresNtnetFeature = NtnetFunction.Communication;
  override networkDestination = "NTNRC server";
  override uiHeader = "ntnrc_idle.gif";
  override availableOnNtnet = true;
  override tguiId = "ntos_net_chat";
  /** Used to generate the toolbar icon */
  lastMessage: string | null = null;
  username: string;
  channel: Conversation | null = null;
  /** Channel operator mode */
  operatorMode = 0;
  /** Administrator mode: invisible to other users, and past passwords */
  netadminMode = 0;

  constructor() {
    super(null, true);
    this.username = `DefaultUser${rand(100, 999)}`;
  }
  override async act(user: Mob, action: string, params: Record<string, unknown>) {
    const parent = await super.act(user, action, params);
    if (parent !== undefined) return parent;
    switch (action) {
      case "PRG_speak": {
        if (!this.channel) return true;
        const message = rejectBadText(await prompts.text(user, "", "Enter message or leave blank to cancel: ", 512));
        if (!message || !this.channel) return true;
        this.channel.addMessage(message, this.username);
        log(LogCategory.Pda, `CHAT: ${user.userkey ?? user.name}/(${user.name}) as ${this.username} to channel ${this.channel.title}: "${message}"`);
        return true;
      }
      case "PRG_joinchannel": {
        const C = ntnet.chatChannels.find((chan) => chan.id === Number(params.id)) ?? null;
        if (!C) return true;
        if (this.netadminMode) {
          // Bypasses normal leave/join and passwords. Technically makes the user invisible to others
          this.channel = C;
          return true;
        }
        if (C.password) {
          const password = rejectBadText(await prompts.text(user, "", "Access Denied. Enter password:", 512));
          if (C && password === C.password) {
            C.addClient(this);
            this.channel = C;
          }
          return true;
        }
        C.addClient(this);
        this.channel = C;
        return true;
      }
      case "PRG_leavechannel":
        this.channel?.removeClient(this);
        this.channel = null;
        return true;
      case "PRG_newchannel": {
        const channelTitle = rejectBadText(await prompts.text(user, "", "Enter channel name or leave blank to cancel:", 512));
        if (!channelTitle) return true;
        const C = new Conversation();
        C.addClient(this);
        C.operator = this;
        this.channel = C;
        C.title = channelTitle;
        return true;
      }
      case "PRG_toggleadmin":
        if (this.netadminMode) {
          this.netadminMode = 0;
          if (this.channel) {
            // We shouldn't be in the channel's user list, but just in case...
            this.channel.removeClient(this);
            this.channel = null;
          }
          return true;
        }
        if (this.canRun(user, true, ACCESS.network)) {
          if (this.channel) {
            const response = await prompts.alert(user, "Really engage admin-mode? You will be disconnected from your current channel!", "NTNRC Admin mode", ["Yes", "No"]);
            if (response !== "Yes") return true;
            if (this.channel) {
              this.channel.removeClient(this);
              this.channel = null;
            }
          }
          this.netadminMode = 1;
        }
        return true;
      case "PRG_changename": {
        const newname = sanitize((await prompts.text(user, "", "Enter new nickname or leave blank to cancel:", 512)) ?? "");
        if (!newname) return true;
        this.channel?.addStatusMessage(`${this.username} is now known as ${newname}.`);
        this.username = newname;
        return true;
      }
      case "PRG_savelog": {
        if (!this.channel) return true;
        const logname = strippedInput(await prompts.text(user, "", "Enter desired logfile name (.log) or leave blank to cancel:", 1024));
        if (!logname || !this.channel) return true;
        // An HTML-compliant file that can actually be viewed or printed
        const logfile = new LogFile();
        logfile.filename = logname;
        logfile.storedData = `[b]Logfile dump from NTNRC channel ${this.channel.title}[/b][BR]`;
        for (const logstring of this.channel.messages) logfile.storedData += `${logstring}[BR]`;
        logfile.storedData += "[b]Logfile dump completed.[/b]";
        logfile.calculateSize();
        const computer = this.computer!;
        const hardDrive = computer.hardDrive();
        if (!hardDrive || !hardDrive.storeFile(logfile)) {
          if (!hardDrive) computer.physicalAtom().visibleMessage(`${computer.theName(true)} shows an "I/O Error - Hard drive connection error" warning.`);
          // In 99.9% of cases our drive is full
          else computer.physicalAtom().visibleMessage(`${computer.theName(true)} shows an "I/O Error - Hard drive may be full. Please free some space and try again. Required space: ${logfile.size}GQ" warning.`);
        }
        return true;
      }
      case "PRG_renamechannel": {
        if (!this.operatorMode || !this.channel) return true;
        const newname = rejectBadText(await prompts.text(user, "", "Enter new channel name or leave blank to cancel:", 512));
        if (!newname || !this.channel) return true;
        this.channel.addStatusMessage(`Channel renamed from ${this.channel.title} to ${newname} by operator.`);
        this.channel.title = newname;
        return true;
      }
      case "PRG_deletechannel":
        if (this.channel && (this.channel.operator === this || this.netadminMode)) {
          this.channel.destroy();
          this.channel = null;
        }
        return true;
      case "PRG_setpassword": {
        if (!this.channel || (this.channel.operator !== this && !this.netadminMode)) return true;
        const newpassword = sanitize((await prompts.text(user, "", "Enter new password for this channel. Leave blank to cancel, enter 'nopassword' to remove password completely:", 512)) ?? "");
        if (!this.channel || !newpassword || (this.channel.operator !== this && !this.netadminMode)) return true;
        if (newpassword === "nopassword") this.channel.password = "";
        else this.channel.password = newpassword;
        return true;
      }
    }
    return undefined;
  }
  /** process_tick(): a running client is always idle; only a killed one compares its last message */
  override processTick() {
    super.processTick();
    if (this.programState !== ProgramState.Killed) {
      this.uiHeader = "ntnrc_idle.gif";
      // Remember the last message, or null with none in the channel
      if (this.channel) this.lastMessage = this.channel.messages.length ? (this.channel.messages[this.channel.messages.length - 2] ?? null) : null;
      else this.lastMessage = null;
      return 1;
    }
    if (this.channel && this.channel.messages.length) this.uiHeader = this.lastMessage === (this.channel.messages[this.channel.messages.length - 2] ?? null) ? "ntnrc_idle.gif" : "ntnrc_new.gif";
    else this.uiHeader = "ntnrc_idle.gif";
    return undefined;
  }
  override killProgram(forced = false) {
    if (this.channel) {
      this.channel.removeClient(this);
      this.channel = null;
    }
    return super.killProgram(forced);
  }
  override uiData() {
    const data = this.getHeaderData();
    data.adminmode = this.netadminMode;
    if (this.channel) {
      data.title = this.channel.title;
      data.messages = this.channel.messages.map((msg) => ({ msg }));
      data.clients = this.channel.clients.map((cl) => ({ name: cl.username }));
      this.operatorMode = this.channel.operator === this ? 1 : 0;
      data.is_operator = this.operatorMode || this.netadminMode;
    } else {
      // Channel selection screen
      data.all_channels = ntnet.chatChannels.filter((conv) => conv && conv.title).map((conv) => ({ chan: conv.title, id: conv.id }));
    }
    return data;
  }
}

// ---- airestorer.dm ----
const enum AiCheck {
  Ai = 0,
  Slot = 1,
  Card = 2,
}
type Aicard = Atom & { flush: boolean; AI: AI | null };
/** /datum/computer_file/program/aidiag */
export class AiDiag extends Program {
  static override path = "/datum/computer_file/program/aidiag";
  override filename = "aidiag";
  override filedesc = "AI Integrity Restorer";
  override programIconState = "generic";
  override extendedDesc = "This program is capable of reconstructing damaged AI systems. Requires direct AI connection via intellicard slot.";
  override size = 12;
  override requiresNtnet = false;
  override usageFlags = PROGRAM_CONSOLE;
  override transferAccess = ACCESS.heads;
  override availableOnNtnet = true;
  override tguiId = "ntos_ai_restorer";
  override uiX = 600;
  override uiY = 400;
  restoring = false;

  /** get_ai(): the slot, the card in it, or the AI on that card */
  getAi(cardcheck: AiCheck.Slot): ReturnType<NonNullable<AiDiag["computer"]>["aiSlot"]>;
  getAi(cardcheck: AiCheck.Card): Aicard | null;
  getAi(cardcheck?: AiCheck.Ai): AI | null;
  getAi(cardcheck: AiCheck = AiCheck.Ai): unknown {
    const aiSlot = this.computer ? this.computer.aiSlot() : null;
    if (this.computer && aiSlot && aiSlot.checkFunctionality()) {
      if (cardcheck === AiCheck.Slot) return aiSlot;
      if (aiSlot.enabled && aiSlot.storedCard) {
        if (cardcheck === AiCheck.Card) return aiSlot.storedCard;
        const card = aiSlot.storedCard as unknown as Aicard;
        if (card.AI) return card.AI;
      }
    }
    return null;
  }
  override act(user: Mob, action: string, params: Record<string, unknown>) {
    const parent = super.act(user, action, params);
    if (parent !== undefined) return parent;
    const A = this.getAi();
    if (!A) this.restoring = false;
    switch (action) {
      case "PRG_beginReconstruction":
        if (A && A.health < 100) {
          this.restoring = true;
          notifyGhostCloning(A, "Your core files are being restored!", "sound/effects/genetics", this.computer);
        }
        return true;
      case "PRG_eject": {
        const aiSlot = this.computer!.aiSlot();
        if (aiSlot && aiSlot.storedCard) {
          aiSlot.tryEject(0, user);
          return true;
        }
        return undefined;
      }
    }
    return undefined;
  }
  override processTick() {
    super.processTick();
    // Checked here so the AI isn't looked for all the time
    if (!this.restoring) return undefined;
    const cardhold = this.getAi(AiCheck.Card);
    const aiSlot = this.getAi(AiCheck.Slot);
    const A = this.getAi();
    if (!A || !cardhold) {
      // The AI was removed: stop the restoration
      this.restoring = false;
      if (aiSlot) aiSlot.locked = false;
      return undefined;
    }
    if (cardhold.flush) {
      aiSlot!.locked = false;
      this.restoring = false;
      return undefined;
    }
    aiSlot!.locked = true;
    A.adjustOxyLoss(-1, false);
    A.adjustFireLoss(-1, false);
    A.adjustToxLoss(-1, false);
    A.adjustBruteLoss(-1, false);
    A.updateHealth();
    if (A.health >= 0 && A.stat === Stat.Dead) A.revive();
    // Finished restoring
    if (A.health >= 100) {
      aiSlot!.locked = false;
      this.restoring = false;
    }
    return true;
  }
  override uiData() {
    const data = this.getHeaderData();
    // The program already does the necessary checks
    const AI = this.getAi();
    const aicard = this.getAi(AiCheck.Card);
    if (!aicard) {
      data.nocard = true;
      data.error = "Please insert an intelliCard.";
    } else if (!AI) data.error = "No AI located";
    else {
      const cardhold = AI.loc as unknown as Aicard;
      if (cardhold.flush) data.error = "Flush in progress";
      else {
        data.name = AI.name;
        data.restoring = this.restoring;
        data.laws = AI.laws.getLawList(true);
        data.health = (AI.health + 100) / 2;
        data.isDead = AI.stat === Stat.Dead;
        data.ai_laws = AI.laws.getLawList(true);
      }
    }
    return data;
  }
  override killProgram(forced = false) {
    this.restoring = false;
    return super.killProgram(forced);
  }
}

// ---- card.dm ----
const enum JobChange {
  Denied = 0,
  Allowed = 1,
  Cooldown = -2,
}
const enum ModMode {
  Manifest = 0,
  Modify = 1,
  Manage = 2,
}
/** /datum/computer_file/program/card_mod */
export class CardMod extends Program {
  static override path = "/datum/computer_file/program/card_mod";
  override filename = "cardmod";
  override filedesc = "ID Card Modification";
  override programIconState = "id";
  override extendedDesc = "Program for programming employee ID cards to access parts of the station.";
  override transferAccess = ACCESS.heads;
  override requiresNtnet = false;
  override size = 8;
  override tguiId = "ntos_card";
  override uiX = 600;
  override uiY = 700;
  modMode: ModMode = ModMode.Modify;
  isCentcom = 0;
  showAssignments = 0;
  minor = 0;
  authenticated = 0;
  regIds: number[] = [];
  regionAccess: number[] | null = null;
  headSubordinates: string[] | null = null;
  /** Which department this computer has access to. 0 = all departments */
  targetDept = 0;
  changePositionCooldown = 30;
  /** Jobs you cannot open new positions for */
  blacklisted = ["AI", "Assistant", "Cyborg", "Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"];
  /** The scaling factor of max total positions in relation to the people on board, in %: a limit of 6 at 20 players */
  maxRelativePositions = 30;
  /** Opened positions per job, so they can be closed again at once */
  openedPositions = new Map<string, number>();

  constructor(comp: ConstructorParameters<typeof Program>[0] = null) {
    super(comp);
    // addtimer(SetConfigCooldown, 0)
    setTimeout(() => this.setConfigCooldown(), 0);
  }
  setConfigCooldown() {
    this.changePositionCooldown = settings.game.idConsoleJobslotDelay;
  }
  override eventIdRemoved(_background: boolean, slot: number) {
    // No slot means both are removed
    if (!slot || slot === 2) {
      this.minor = 0;
      this.authenticated = 0;
      this.headSubordinates = null;
      this.regionAccess = null;
    }
  }
  jobBlacklisted(jobtitle: string) {
    return this.blacklisted.includes(jobtitle);
  }
  canOpenJob(job: Job | undefined): JobChange {
    if (job && !this.jobBlacklisted(job.title)) {
      if (job.totalPositions <= playerCount() * (this.maxRelativePositions / 100)) {
        const delta = world.time / 10 - jobSlotClock.last;
        if (this.changePositionCooldown < delta || (this.openedPositions.get(job.title) ?? 0) < 0) return JobChange.Allowed;
        return JobChange.Cooldown;
      }
      return JobChange.Denied;
    }
    return JobChange.Denied;
  }
  canCloseJob(job: Job | undefined): JobChange {
    if (job && !this.jobBlacklisted(job.title)) {
      if (job.totalPositions > job.currentPositions) {
        const delta = world.time / 10 - jobSlotClock.last;
        if (this.changePositionCooldown < delta || (this.openedPositions.get(job.title) ?? 0) > 0) return JobChange.Allowed;
        return JobChange.Cooldown;
      }
      return JobChange.Denied;
    }
    return JobChange.Denied;
  }
  formatJobs(jobs: readonly string[]) {
    const idCard = this.computer!.cardSlot()!.storedCard;
    return jobs.map((job) => ({ display_name: job.replaceAll("&nbsp", " "), target_rank: idCard && idCard.assignment ? idCard.assignment : "Unassigned", job }));
  }
  override async act(user: Mob, action: string, params: Record<string, unknown>) {
    const parent = await super.act(user, action, params);
    if (parent !== undefined) return parent;
    let cardSlot: CardSlot | null = null;
    let printer: Printer | null = null;
    const computer = this.computer;
    if (computer) {
      cardSlot = computer.cardSlot();
      printer = computer.printer();
      if (!cardSlot) return undefined;
    }
    let userIdCard: IdCard | null = null;
    const idCard = cardSlot!.storedCard;
    const authCard = cardSlot!.storedCard2;
    if (authCard) userIdCard = authCard;
    else if (user instanceof Human) userIdCard = user.getIdcard(true);

    switch (action) {
      case "PRG_switchm":
        if (params.target === "mod") this.modMode = ModMode.Modify;
        else if (params.target === "manifest") this.modMode = ModMode.Manifest;
        else if (params.target === "manage") this.modMode = ModMode.Manage;
        break;
      case "PRG_togglea":
        this.showAssignments = this.showAssignments ? 0 : 1;
        break;
      case "PRG_print":
        // Never offered without a printer
        if (computer && printer) {
          if (this.modMode) {
            if (this.authorized()) {
              let contents = `<h4>Access Report</h4>
									<u>Prepared By:</u> ${userIdCard && userIdCard.registeredName ? userIdCard.registeredName : "Unknown"}<br>
									<u>For:</u> ${idCard!.registeredName ? idCard!.registeredName : "Unregistered"}<br>
									<hr>
									<u>Assignment:</u> ${idCard!.assignment}<br>
									<u>Access:</u><br>
								`;
              const knownAccessRights = allStationAccess();
              for (const A of idCard!.access) if (knownAccessRights.includes(A)) contents += `  ${ACCESS_NAMES[A] ?? ""}`;
              if (!printer.printText(contents, "access report")) {
                user.toChat("<span class='notice'>Hardware error: Printer was unable to print the file. It may be out of paper.</span>");
                return undefined;
              }
              computer.physicalAtom().visibleMessage(`<span class='notice'>${computer.theName(true)} prints out paper.</span>`);
            }
          } else {
            const contents = `<h4>Crew Manifest</h4>
									<br>
									${dataCore.getManifest(false)}
									`;
            if (!printer.printText(contents, `crew manifest (${stationTimeTimestamp(world.time)})`)) {
              user.toChat("<span class='notice'>Hardware error: Printer was unable to print the file. It may be out of paper.</span>");
              return undefined;
            }
            computer.physicalAtom().visibleMessage(`<span class='notice'>${computer.theName(true)} prints out paper.</span>`);
          }
        }
        break;
      case "PRG_eject":
        if (computer && cardSlot) {
          switch (params.target) {
            case "id":
              if (idCard) {
                dataCore.manifestModify(idCard.registeredName ?? "", idCard.assignment ?? "");
                cardSlot.tryEject(1, user);
              } else {
                const I = user.getActiveHeld();
                if (I instanceof IdCard) {
                  if (!user.transferItemTo(I, computer)) return undefined;
                  cardSlot.storedCard = I;
                }
              }
              break;
            case "auth":
              if (authCard) {
                if (idCard) dataCore.manifestModify(idCard.registeredName ?? "", idCard.assignment ?? "");
                this.headSubordinates = null;
                this.regionAccess = null;
                this.authenticated = 0;
                this.minor = 0;
                cardSlot.tryEject(2, user);
              } else {
                const I = user.getActiveHeld();
                if (I instanceof IdCard) {
                  if (!user.transferItemTo(I, computer)) return undefined;
                  cardSlot.storedCard2 = I;
                }
              }
              break;
          }
        }
        break;
      case "PRG_terminate":
        // No authorisation is asked for
        if (computer && (this.headSubordinates?.includes(idCard!.assignment ?? "") || idCard!.assignment === "Assistant")) {
          idCard!.assignment = "Unassigned";
          this.removeNtAccess(idCard!);
          idCard!.updateLabel();
        }
        break;
      case "PRG_edit":
        if (computer && this.authorized()) {
          if (params.name) {
            const tempName = rejectBadName(await prompts.text(user, "Name", "Enter name.", 1024, idCard!.registeredName ?? ""));
            if (tempName) {
              idCard!.registeredName = tempName;
              idCard!.updateLabel();
            } else computer.physicalAtom().visibleMessage(`<span class='notice'>${computer.name} buzzes rudely.</span>`);
          }
        }
        break;
      case "PRG_assign":
        if (computer && this.authorized() && idCard) {
          const t1 = String(params.assign_target ?? "");
          if (t1 === "Custom") {
            // Custom jobs work as an impromptu alt title, mainly for sechuds
            const tempT = rejectBadText(await prompts.text(user, "Assignment", "Enter a custom job assignment.", 1024, idCard.assignment ?? ""), 45);
            if (tempT) idCard.assignment = tempT;
          } else {
            let access: number[] = [];
            if (this.isCentcom) access = centcomAccess(t1) ?? [];
            else {
              const jobdatum = jobList().find((J) => userkey(J.title) === userkey(t1));
              if (!jobdatum) {
                user.toChat(`<span class='warning'>No log exists for this job: ${t1}</span>`);
                return undefined;
              }
              access = jobdatum.getAccess();
            }
            this.removeNtAccess(idCard);
            this.applyAccess(idCard, access);
            idCard.assignment = t1;
            idCard.updateLabel();
          }
        }
        break;
      case "PRG_access":
        // "0" is still a truthy string, so a denied access goes through as well
        if (params.allowed !== undefined && params.allowed !== null && params.allowed !== "" && computer && this.authorized()) {
          const accessType = Number(params.access_target);
          const accessAllowed = Number(params.allowed);
          if ((this.isCentcom ? allCentcomAccess() : allStationAccess()).includes(accessType)) {
            idCard!.access = idCard!.access.filter((a) => a !== accessType);
            if (!accessAllowed) idCard!.access.push(accessType);
          }
        }
        break;
      case "PRG_open_job": {
        const editJobTarget = String(params.target);
        const j = JOBS.get(editJobTarget);
        if (!j) return false;
        if (this.canOpenJob(j) !== JobChange.Allowed) return false;
        if ((this.openedPositions.get(editJobTarget) ?? 0) >= 0) jobSlotClock.last = world.time / 10;
        j.totalPositions++;
        this.openedPositions.set(editJobTarget, (this.openedPositions.get(editJobTarget) ?? 0) + 1);
        break;
      }
      case "PRG_close_job": {
        const editJobTarget = String(params.target);
        const j = JOBS.get(editJobTarget);
        if (!j) return false;
        if (this.canCloseJob(j) !== JobChange.Allowed) return false;
        // Instant closing without the cooldown, for a position opened before
        if ((this.openedPositions.get(editJobTarget) ?? 0) <= 0) jobSlotClock.last = world.time / 10;
        j.totalPositions--;
        this.openedPositions.set(editJobTarget, (this.openedPositions.get(editJobTarget) ?? 0) - 1);
        break;
      }
      case "PRG_regsel": {
        const regsel = Number(params.region);
        if (this.regIds.includes(regsel)) this.regIds = this.regIds.filter((r) => r !== regsel);
        else this.regIds.push(regsel);
        break;
      }
    }
    return true;
  }
  removeNtAccess(idCard: IdCard) {
    const strip = new Set([...allStationAccess(), ...allCentcomAccess()]);
    idCard.access = idCard.access.filter((a) => !strip.has(a));
  }
  applyAccess(idCard: IdCard, accesses: number[]) {
    for (const a of accesses) if (!idCard.access.includes(a)) idCard.access.push(a);
  }
  override uiData() {
    const data = this.getHeaderData();
    let cardSlot: CardSlot | null = null;
    let printer: Printer | null = null;
    if (this.computer) {
      cardSlot = this.computer.cardSlot();
      printer = this.computer.printer();
    }
    data.mmode = this.modMode;
    let authed: number | null | undefined = 0;
    if (this.computer && cardSlot) {
      const authCard = cardSlot.storedCard2;
      data.auth_name = authCard ? stripHtmlSimple(authCard.name) : "-----";
      authed = this.authorized();
    }
    if (this.modMode === ModMode.Manage) {
      const pos: Record<string, unknown>[] = [];
      for (const job of jobList()) {
        if (this.blacklisted.includes(job.title)) continue;
        const statusOpen = this.buildManage(job, true);
        const statusClose = this.buildManage(job, false);
        pos.push({ title: job.title, current: job.currentPositions, total: job.totalPositions, status_open: authed && !this.minor ? statusOpen.enable : 0, status_close: authed && !this.minor ? statusClose.enable : 0, desc_open: statusOpen.desc, desc_close: statusClose.desc });
      }
      data.slots = pos;
    }
    data.station_name = stationName();
    if (!this.modMode) data.manifest = sortRecord(dataCore.general, "name").map((t) => ({ name: t.fields.name, rank: t.fields.rank }));
    data.assignments = this.showAssignments;
    if (this.computer) {
      data.have_id_slot = !!cardSlot;
      data.have_printer = !!printer;
      // We can't modify IDs when there is no card reader
      if (!cardSlot && this.modMode === ModMode.Modify) this.modMode = ModMode.Manifest;
    } else {
      data.have_id_slot = 0;
      data.have_printer = 0;
    }
    data.centcom_access = this.isCentcom;
    data.authenticated = authed;
    if (this.modMode === ModMode.Modify && this.computer) {
      if (cardSlot) {
        const idCard = cardSlot.storedCard;
        data.has_id = !!idCard;
        data.id_rank = idCard && idCard.assignment ? escapeHtml(idCard.assignment) : "Unassigned";
        data.id_owner = idCard && idCard.registeredName ? escapeHtml(idCard.registeredName) : "-----";
        data.id_name = idCard ? stripHtmlSimple(idCard.name) : "-----";
        if (this.showAssignments) {
          data.engineering_jobs = this.formatJobs(ENGINEERING_POSITIONS);
          data.medical_jobs = this.formatJobs(MEDICAL_POSITIONS);
          data.science_jobs = this.formatJobs(SCIENCE_POSITIONS);
          data.security_jobs = this.formatJobs(SECURITY_POSITIONS);
          data.cargo_jobs = this.formatJobs(SUPPLY_POSITIONS);
          data.civilian_jobs = this.formatJobs(CIVILIAN_POSITIONS);
          data.centcom_jobs = this.formatJobs(ALL_CENTCOM_JOBS);
        }
      }
      // The card slot is read here without a check
      const idCard = cardSlot!.storedCard;
      if (idCard) {
        if (this.isCentcom) data.all_centcom_access = allCentcomAccess().map((access) => ({ desc: centcomAccessDesc(access).replaceAll("&nbsp", " "), ref: access, allowed: idCard.access.includes(access) ? 1 : 0 }));
        else {
          const regions: Record<string, unknown>[] = [];
          for (let i = 1; i <= 7; i++) {
            if ((this.minor || this.targetDept) && !this.regionAccess?.includes(i)) continue;
            const accesses: Record<string, unknown>[] = [];
            if (this.regIds.includes(i)) {
              for (const access of regionAccesses(i)) if (ACCESS_NAMES[access]) accesses.push({ desc: ACCESS_NAMES[access].replaceAll("&nbsp", " "), ref: access, allowed: idCard.access.includes(access) ? 1 : 0 });
            }
            regions.push({ name: regionAccessesName(i), regid: i, selected: this.regIds.includes(i) ? 1 : null, accesses });
          }
          data.regions = regions;
        }
      }
    }
    data.minor = this.targetDept || this.minor ? 1 : 0;
    return data;
  }
  buildManage(job: Job, open = false) {
    let out = "Denied";
    const canChange = open ? this.canOpenJob(job) : this.canCloseJob(job);
    let enable = 0;
    if (canChange === JobChange.Allowed) {
      out = open ? "Open Position" : "Close Position";
      enable = 1;
    } else if (canChange === JobChange.Cooldown) {
      const timeToWait = Math.round(this.changePositionCooldown - (world.time / 10 - jobSlotClock.last));
      const mins = Math.floor(timeToWait / 60);
      const seconds = timeToWait - 60 * mins;
      out = `Cooldown ongoing: ${mins}:${seconds < 10 ? `0${seconds}` : `${seconds}`}`;
    } else out = "Denied";
    return { enable, desc: out };
  }
  /** authorized(): null once it fails, as it falls off the end */
  authorized(): number | null {
    if (!this.authenticated && this.computer) {
      const cardSlot = this.computer.cardSlot();
      const authCard = cardSlot?.storedCard2;
      if (authCard) {
        this.regionAccess = [];
        if (authCard.getAccess().includes(ACCESS.change_ids)) {
          this.minor = 0;
          this.authenticated = 1;
          return 1;
        }
        const add = (r: number) => {
          if (!this.regionAccess!.includes(r)) this.regionAccess!.push(r);
        };
        if (authCard.access.includes(ACCESS.hop) && (this.targetDept === 1 || !this.targetDept)) {
          add(1);
          add(6);
          this.getSubordinates("Head of Personnel");
        }
        if (authCard.access.includes(ACCESS.hos) && (this.targetDept === 2 || !this.targetDept)) {
          add(2);
          this.getSubordinates("Head of Security");
        }
        if (authCard.access.includes(ACCESS.cmo) && (this.targetDept === 3 || !this.targetDept)) {
          add(3);
          this.getSubordinates("Chief Medical Officer");
        }
        if (authCard.access.includes(ACCESS.rd) && (this.targetDept === 4 || !this.targetDept)) {
          add(4);
          this.getSubordinates("Research Director");
        }
        if (authCard.access.includes(ACCESS.ce) && (this.targetDept === 5 || !this.targetDept)) {
          add(5);
          this.getSubordinates("Chief Engineer");
        }
        if (this.regionAccess.length) {
          this.minor = 1;
          this.authenticated = 1;
          return 1;
        }
      }
      return null;
    }
    return this.authenticated;
  }
  /** get_subordinates(): starts the list over, so only the last head's staff stay on it */
  getSubordinates(rank: string) {
    this.headSubordinates = [];
    for (const job of jobList()) if (job.departmentHead.includes(rank)) this.headSubordinates.push(job.title);
  }
}

for (const P of [PowerMonitorProgram, AlarmMonitor, SupermatterMonitor, NtnetMonitor, NtTransfer, ChatClient, AiDiag, CardMod]) registerProgram(P);
