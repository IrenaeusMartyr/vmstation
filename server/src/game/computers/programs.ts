// Files and programs for modular computers. Ported from modules/modular_computers/file_system: computer_file.dm,
// data.dm, program.dm, program_events.dm, and the three programs every hard drive ships with (configurator.dm,
// ntdownloader.dm and file_browser.dm). Each program's ui_data() goes to its own tgui window (client kinds_ntos.ts).
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { prompts } from "../input";
import { htmlDecode, stationTimeTimestamp, strippedInput } from "../util";
import { world } from "../../engine/world";
import { parseMarkdownBasic } from "../machinery/newscaster";
import { ntnet, programFactory, NtnetFunction, NTNETSPEED_LOWSIGNAL, NTNETSPEED_HIGHSIGNAL, NTNETSPEED_ETHERNET } from "./ntnet";
import type { ModularComputer } from "./computer";
import type { HardDrive } from "./hardware";

export const e = escapeHtml;
/** A link in a server-built page that sends an action back */
export const link = (act: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;

/** usage_flags: the devices a program runs on */
export const PROGRAM_ALL = ~0, PROGRAM_CONSOLE = 1, PROGRAM_LAPTOP = 2, PROGRAM_TABLET = 4;
/** program_state */
export const enum ProgramState {
  Killed = 0,
  Background = 1,
  Active = 2,
}
/** CRAYON_FONT and PRINTER_FONT */
const CRAYON_FONT = "Comic Sans MS", PRINTER_FONT = "Times New Roman";
/** What a program's ui_act() and its parent's answer */
export type ActResult = boolean | void | Promise<boolean | void>;

/** /datum/computer_file */
export class ComputerFile {
  private static fileUid = 0;
  /** No spacebars. Full names are [filename].[filetype] */
  filename = "NewFile";
  filetype = "XXX";
  /** File size in GQ. Integers only! */
  size = 1;
  /** The drive that holds this file */
  holder: HardDrive | null = null;
  /** Whether the file may be sent to someone via NTNet transfer or other means */
  unsendable = false;
  /** Prevents deletion, renaming and the like */
  undeletable = false;
  uid: number | null = null;
  /** New(): `skipNew` for the types whose New() never calls the parent's, and so never get a uid */
  constructor(skipNew = false) {
    if (!skipNew) this.uid = ComputerFile.fileUid++;
  }
  /** Destroy(): off its drive, and killed if it's the program running */
  destroy() {
    const holder = this.holder;
    if (!holder) return;
    holder.removeFile(this);
    if (holder.computer && holder.computer.activeProgram === (this as unknown)) holder.computer.killProgram(true);
    this.holder = null;
  }
  /** clone(): an independent copy, with "(Copy)" on the name if asked */
  clone(rename = false): ComputerFile {
    const temp = new (this.constructor as new () => ComputerFile)();
    temp.unsendable = this.unsendable;
    temp.undeletable = this.undeletable;
    temp.size = this.size;
    temp.filename = rename ? `${this.filename}(Copy)` : this.filename;
    temp.filetype = this.filetype;
    return temp;
  }
}

/** /datum/computer_file/data: data in string format */
export class DataFile extends ComputerFile {
  storedData = "";
  override filetype = "DAT";
  blockSize = 250;
  /** Whether the user will be reminded that the file probably shouldn't be edited */
  doNotEdit = false;
  override clone(rename = false): DataFile {
    const temp = super.clone(rename) as DataFile;
    temp.storedData = this.storedData;
    return temp;
  }
  /** calculate_size(): from the amount of characters in the saved string */
  calculateSize() {
    this.size = Math.max(1, Math.floor(this.storedData.length / this.blockSize));
  }
}

/** /datum/computer_file/data/logfile */
export class LogFile extends DataFile {
  override filetype = "LOG";
}

/** /datum/computer_file/program: executable programs that do things */
export abstract class Program extends ComputerFile {
  /** The original type path, which presets and the repository use */
  static path = "/datum/computer_file/program";
  override filetype = "PRG";
  /** Must be unique to be downloadable from NTNet */
  override filename = "UnknownProgram";
  /** Access required to run the program */
  requiredAccess: number | null = null;
  /** Access required to download or file host the program */
  transferAccess: number | null = null;
  programState = ProgramState.Killed;
  /** The device running this program */
  computer: ModularComputer | null = null;
  /** User-friendly name of this program */
  filedesc = "Unknown Program";
  extendedDesc = "N/A";
  /** Program-specific screen icon state */
  programIconState: string | null = null;
  /** Crashes if the NTNet connection is lost */
  requiresNtnet = false;
  /** The NTNet function it needs, if any */
  requiresNtnetFeature = 0;
  /** Updated every tick by the computer running it, for calculations */
  ntnetStatus = 1;
  usageFlags = PROGRAM_ALL;
  /** What NTNet server or system this program connects to, for the logs */
  networkDestination: string | null = null;
  availableOnNtnet = true;
  /** Downloadable from SyndiNet (an emagged computer) */
  availableOnSyndinet = false;
  /** The tgui interface */
  tguiId: string | null = null;
  /** A custom tgui style */
  uiStyle: string | null = null;
  uiX = 575;
  uiY = 700;
  /** A header image shown in the computer's UI while this runs in the background (icons/program_icons) */
  uiHeader: string | null = null;

  constructor(comp: ModularComputer | null = null, skipNew = false) {
    super(skipNew);
    if (comp && !skipNew) this.computer = comp;
  }
  override destroy() {
    this.computer = null;
    super.destroy();
  }
  override clone(rename = false): Program {
    const temp = super.clone(rename) as Program;
    temp.requiredAccess = this.requiredAccess;
    temp.filedesc = this.filedesc;
    temp.programIconState = this.programIconState;
    temp.requiresNtnet = this.requiresNtnet;
    temp.requiresNtnetFeature = this.requiresNtnetFeature;
    temp.usageFlags = this.usageFlags;
    return temp;
  }
  /** update_computer_icon() */
  updateComputerIcon() {
    this.computer?.updateIcon();
  }
  /** generate_network_log() */
  generateNetworkLog(text: string) {
    return this.computer ? this.computer.addLog(text) : false;
  }
  isSupportedByHardware(hardwareFlag = 0, loud = false, user: Mob | null = null) {
    if (!(hardwareFlag & this.usageFlags)) {
      if (loud && this.computer && user) user.toChat(`<span class='danger'>${e(this.computer.theName(true))} flashes an "Hardware Error - Incompatible software" warning.</span>`);
      return false;
    }
    return true;
  }
  getSignal(specificAction = 0) {
    return this.computer ? this.computer.getNtnetStatus(specificAction) : 0;
  }
  /** Called by the device running us, once every tick */
  processTick(): unknown {
    return 1;
  }
  /**
   * can_run(): only the worn ID is ever read, since the card slot is looked up only once it's already been found.
   * Emagged computers run anything, but don't download it
   */
  canRun(user: Mob, loud = false, accessToCheck: number | null = null, transfer = false): boolean {
    if (!accessToCheck) accessToCheck = transfer && this.transferAccess ? this.transferAccess : this.requiredAccess;
    if (!accessToCheck) return true;
    if (!transfer && this.computer?.emagged) return true;
    if (user.isType("/mob/dead/observer") && user.hasUnlimitedAccess()) return true;
    if (user instanceof Silicon) return true;
    if (user instanceof Human) {
      // The card slot is never looked at: the original checks it before fetching it
      const D = null as { getAccess(): number[] } | null;
      const I = user.getIdcard(true);
      if (!I && !D) {
        if (loud) user.toChat(`<span class='danger'>${e(this.computer?.theName(true) ?? "")} flashes an "RFID Error - Unable to scan ID" warning.</span>`);
        return false;
      }
      if (I) {
        if (I.getAccess().includes(accessToCheck)) return true;
      } else if (D) {
        if (D.getAccess().includes(accessToCheck)) return true;
      }
      if (loud) user.toChat(`<span class='danger'>${e(this.computer?.theName(true) ?? "")} flashes an "Access Denied" warning.</span>`);
    }
    return false;
  }
  /** get_header_data() */
  getHeaderData(): Record<string, unknown> {
    return this.computer ? this.computer.getHeaderData() : {};
  }
  /** run_program(): on startup, once can_run() says yes */
  runProgram(user: Mob) {
    if (this.canRun(user, true)) {
      if (this.requiresNtnet && this.networkDestination) this.generateNetworkLog(`Connection opened to ${this.networkDestination}.`);
      this.programState = ProgramState.Active;
      return true;
    }
    return false;
  }
  /** kill_program() */
  killProgram(_forced = false) {
    this.programState = ProgramState.Killed;
    if (this.networkDestination) this.generateNetworkLog(`Connection to ${this.networkDestination} closed.`);
    return true;
  }
  /** ui_data() */
  uiData(_user: Mob): Record<string, unknown> | null {
    return this.getHeaderData();
  }
  /** ui_act(): the header's PC_ buttons first, then what the program does with PRG_ actions */
  act(user: Mob, action: string, _params: Record<string, unknown>): ActResult {
    const computer = this.computer;
    if (!computer) return;
    switch (action) {
      case "PC_exit":
        computer.killProgram(false, user);
        return true;
      case "PC_shutdown":
        computer.shutdownComputer();
        return true;
      case "PC_minimize":
        computer.minimize(user);
        return;
    }
  }
  // ---- events, sent by the computer ----
  /** event_idremoved(): before the card is gone */
  eventIdRemoved(_background: boolean, _slot: number) {}
  /** event_powerfailure() */
  eventPowerFailure(_background: boolean) {
    this.killProgram(true);
  }
  /** event_networkfailure() */
  eventNetworkFailure(background: boolean) {
    this.killProgram(true);
    const c = this.computer;
    if (!c) return;
    if (background) c.visibleMessage(`<span class='danger'>${e(c.theName(true))}'s screen displays an "Process ${this.filename}.${this.filetype} (PID ${100 + Math.floor(Math.random() * 900)}) terminated - Network Error" error</span>`);
    else c.visibleMessage(`<span class='danger'>${e(c.theName(true))}'s screen briefly freezes and then shows "NETWORK ERROR - NTNet connection lost. Please retry. If problem persists contact your system administrator." error.</span>`);
  }
}

type ProgramCtor = (new (comp?: ModularComputer | null) => Program) & { path: string };
/** Every program, by its original type path */
const PROGRAMS = new Map<string, ProgramCtor>();
export function registerProgram(cls: ProgramCtor) {
  PROGRAMS.set(cls.path, cls);
}
export function makeProgram(path: string): Program | null {
  const C = PROGRAMS.get(path);
  return C ? new C() : null;
}
programFactory.all = () => [...PROGRAMS.values()].map((C) => new C());

/** The status bar's link speeds */
export function netspeedFor(status: number) {
  switch (status) {
    case 1:
      return NTNETSPEED_LOWSIGNAL;
    case 2:
      return NTNETSPEED_HIGHSIGNAL;
    case 3:
      return NTNETSPEED_ETHERNET;
  }
  return 0;
}

// ---- configurator.dm ----
/** /datum/computer_file/program/computerconfig: toggles the computer's hardware */
export class ComputerConfig extends Program {
  static override path = "/datum/computer_file/program/computerconfig";
  override filename = "compconfig";
  override filedesc = "Hardware Configuration Tool";
  override extendedDesc = "This program allows configuration of computer's hardware";
  override programIconState = "generic";
  override unsendable = true;
  override undeletable = true;
  override size = 4;
  override availableOnNtnet = false;
  override requiresNtnet = false;
  override tguiId = "ntos_configuration";
  movable: ModularComputer | null = null;

  override uiData() {
    this.movable = this.computer;
    const movable = this.movable;
    if (!movable) return null;
    const hardDrive = movable.hardDrive();
    const batteryModule = movable.battery();
    const data = this.getHeaderData();
    data.disk_size = hardDrive?.maxCapacity;
    data.disk_used = hardDrive?.usedCapacity;
    data.power_usage = movable.lastPowerUsage;
    data.battery_exists = batteryModule ? 1 : 0;
    const cell = batteryModule?.battery;
    if (cell) {
      data.battery_rating = cell.maxcharge;
      data.battery_percent = Math.floor(cell.percent());
      data.battery = { max: cell.maxcharge, charge: Math.round(cell.charge) };
    }
    data.hardware = [...movable.allComponents.values()].map((H) => ({ name: H.name, desc: H.desc, enabled: H.enabled, critical: H.critical, powerusage: H.powerUsage }));
    return data;
  }
  override act(user: Mob, action: string, params: Record<string, unknown>): ActResult {
    if (super.act(user, action, params)) return true;
    if (action === "PC_toggle_component") {
      const H = this.movable?.findHardwareByName(String(params.name));
      if (H) H.enabled = !H.enabled;
      return true;
    }
  }
}

// ---- ntdownloader.dm ----
/** /datum/computer_file/program/ntnetdownload: software from the NT repositories */
export class NtnetDownload extends Program {
  static override path = "/datum/computer_file/program/ntnetdownload";
  override filename = "ntndownloader";
  override filedesc = "Software Download Tool";
  override programIconState = "generic";
  override extendedDesc = "This program allows downloads of software from official NT repositories";
  override unsendable = true;
  override undeletable = true;
  override size = 4;
  override requiresNtnet = true;
  override requiresNtnetFeature = NtnetFunction.SoftwareDownload;
  override availableOnNtnet = false;
  override uiHeader = "downloader_finished.gif";
  override tguiId = "ntos_net_downloader";
  downloadedFile: Program | null = null;
  hackedDownload = false;
  /** GQ of downloaded data */
  downloadCompletion = 0;
  downloadNetspeed = 0;
  downloaderror = "";
  myComputer: ModularComputer | null = null;

  beginFileDownload(filename: string) {
    if (this.downloadedFile) return false;
    const PRG = ntnet.findNtnetFileByName(filename);
    if (!PRG) return false;
    // Attempting to download antag only program, but without having emagged computer. No.
    if (PRG.availableOnSyndinet && !this.computer?.emagged) return false;
    const hardDrive = this.computer?.hardDrive();
    if (!this.computer || !hardDrive || !hardDrive.canStoreFile(PRG)) return false;
    this.uiHeader = "downloader_running.gif";
    if (ntnet.availableStationSoftware.includes(PRG)) {
      this.generateNetworkLog(`Began downloading file ${PRG.filename}.${PRG.filetype} from NTNet Software Repository.`);
      this.hackedDownload = false;
    } else if (ntnet.availableAntagSoftware.includes(PRG)) {
      this.generateNetworkLog(`Began downloading file **ENCRYPTED**.${PRG.filetype} from unspecified server.`);
      this.hackedDownload = true;
    } else {
      this.generateNetworkLog(`Began downloading file ${PRG.filename}.${PRG.filetype} from unspecified server.`);
      this.hackedDownload = false;
    }
    this.downloadedFile = PRG.clone();
    return true;
  }
  abortFileDownload() {
    if (!this.downloadedFile) return;
    this.generateNetworkLog(`Aborted download of file ${this.hackedDownload ? "**ENCRYPTED**" : `${this.downloadedFile.filename}.${this.downloadedFile.filetype}`}.`);
    this.downloadedFile = null;
    this.downloadCompletion = 0;
    this.uiHeader = "downloader_finished.gif";
  }
  completeFileDownload() {
    if (!this.downloadedFile) return;
    this.generateNetworkLog(`Completed download of file ${this.hackedDownload ? "**ENCRYPTED**" : `${this.downloadedFile.filename}.${this.downloadedFile.filetype}`}.`);
    const hardDrive = this.computer?.hardDrive();
    // The download failed
    if (!this.computer || !hardDrive || !hardDrive.storeFile(this.downloadedFile)) this.downloaderror = "I/O ERROR - Unable to save file. Check whether you have enough free space on your hard drive and whether your hard drive is properly connected. If the issue persists contact your system administrator for assistance.";
    this.downloadedFile = null;
    this.downloadCompletion = 0;
    this.uiHeader = "downloader_finished.gif";
  }
  override processTick() {
    if (!this.downloadedFile) return;
    if (this.downloadCompletion >= this.downloadedFile.size) this.completeFileDownload();
    // We're limited by our local connectivity
    this.downloadNetspeed = netspeedFor(this.ntnetStatus);
    this.downloadCompletion += this.downloadNetspeed;
  }
  override act(user: Mob, action: string, params: Record<string, unknown>): ActResult {
    if (super.act(user, action, params)) return true;
    switch (action) {
      case "PRG_downloadfile":
        if (!this.downloadedFile) this.beginFileDownload(String(params.filename));
        return true;
      case "PRG_reseterror":
        if (this.downloaderror) {
          this.downloadCompletion = 0;
          this.downloadNetspeed = 0;
          this.downloadedFile = null;
          this.downloaderror = "";
        }
        return true;
    }
    return false;
  }
  override uiData(user: Mob) {
    this.myComputer = this.computer;
    const myComputer = this.myComputer;
    if (!myComputer) return null;
    const data = this.getHeaderData();
    if (this.downloaderror) data.error = this.downloaderror;
    else if (this.downloadedFile) {
      data.downloadname = this.downloadedFile.filename;
      data.downloaddesc = this.downloadedFile.filedesc;
      data.downloadsize = this.downloadedFile.size;
      data.downloadspeed = this.downloadNetspeed;
      data.downloadcompletion = Math.round(this.downloadCompletion * 10) / 10;
    } else {
      const hardDrive = myComputer.hardDrive();
      data.disk_size = hardDrive?.maxCapacity;
      data.disk_used = hardDrive?.usedCapacity;
      const allEntries: unknown[] = [];
      for (const P of ntnet.availableStationSoftware) {
        // Only those programs our user can run will show in the list
        if (!P.canRun(user, false, null, true) || hardDrive?.findFileByName(P.filename)) continue;
        allEntries.push({ filename: P.filename, filedesc: P.filedesc, fileinfo: P.extendedDesc, compatibility: this.checkCompatibility(P), size: P.size });
      }
      data.hackedavailable = 0;
      // On an emagged computer there's some "bonus" software
      if (myComputer.emagged) {
        const hackedPrograms: unknown[] = [];
        for (const P of ntnet.availableAntagSoftware) {
          if (hardDrive?.findFileByName(P.filename)) continue;
          data.hackedavailable = 1;
          hackedPrograms.push({ filename: P.filename, filedesc: P.filedesc, fileinfo: P.extendedDesc, size: P.size });
        }
        data.hacked_programs = hackedPrograms;
      }
      data.downloadable_programs = allEntries;
    }
    return data;
  }
  checkCompatibility(P: Program) {
    const hardflag = this.computer?.hardwareFlag ?? 0;
    if (P.isSupportedByHardware(hardflag, false)) return "Compatible";
    return "Incompatible!";
  }
  override killProgram(forced = false) {
    this.abortFileDownload();
    return super.killProgram(forced);
  }
}

// ---- file_browser.dm ----
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** parse_tags(): the paper tags the file manager understands, then basic markdown */
export function parseTags(t: string) {
  const now = new Date();
  const pairs: [string, string][] = [
    ["[center]", "<center>"], ["[/center]", "</center>"], ["[br]", "<BR>"], ["\n", "<BR>"], ["[b]", "<B>"], ["[/b]", "</B>"],
    ["[i]", "<I>"], ["[/i]", "</I>"], ["[u]", "<U>"], ["[/u]", "</U>"], ["[time]", stationTimeTimestamp(world.time)],
    ["[date]", `${MONTHS[now.getMonth()]} ${String(now.getDate()).padStart(2, "0")} ${now.getFullYear() + 540}`],
    ["[large]", "<font size=\"4\">"], ["[/large]", "</font>"], ["[h1]", "<H1>"], ["[/h1]", "</H1>"], ["[h2]", "<H2>"], ["[/h2]", "</H2>"],
    ["[h3]", "<H3>"], ["[/h3]", "</H3>"], ["[*]", "<li>"], ["[hr]", "<HR>"], ["[small]", "<font size = \"1\">"], ["[/small]", "</font>"],
    ["[list]", "<ul>"], ["[/list]", "</ul>"], ["[table]", "<table border=1 cellspacing=0 cellpadding=3 style='border: 1px solid black;'>"],
    ["[/table]", "</td></tr></table>"], ["[grid]", "<table>"], ["[/grid]", "</td></tr></table>"], ["[row]", "</td><tr>"], ["[tr]", "</td><tr>"],
    ["[td]", "<td>"], ["[cell]", "<td>"], ["[tab]", "&nbsp;&nbsp;&nbsp;&nbsp;"],
  ];
  // replacetext() is case-insensitive
  for (const [a, b] of pairs) t = t.replace(new RegExp(a.replace(/[[\]/*]/g, "\\$&"), "gi"), () => b);
  return parseMarkdownBasic(t);
}
/** prepare_printjob(): fields to fill in, for printing */
function preparePrintjob(t: string) {
  t = t.replace(/\[field\]/gi, "<span class=\"paper_field\"></span>");
  t = t.replace(/\[sign\]/gi, "<span class=\"paper_field\"></span>");
  t = parseTags(t);
  return t.replace(/(?:%s(?:ign)|%f(?:ield))(?=\s|$)/gi, "<span class=\"paper_field\"></span>");
}

/** /datum/computer_file/program/filemanager */
export class FileManager extends Program {
  static override path = "/datum/computer_file/program/filemanager";
  override filename = "filemanager";
  override filedesc = "File Manager";
  override extendedDesc = "This program allows management of files.";
  override programIconState = "generic";
  override size = 8;
  override requiresNtnet = false;
  override availableOnNtnet = false;
  override undeletable = true;
  override tguiId = "ntos_file_manager";
  openFile: string | null = null;
  error: string | null = null;

  override async act(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean | void> {
    if (await super.act(user, action, params)) return true;
    const computer = this.computer!;
    const HDD = computer.hardDrive();
    const RHDD = computer.portableDrive();
    const printer = computer.printer();
    switch (action) {
      case "PRG_openfile":
        this.openFile = String(params.name);
        return true;
      case "PRG_newtextfile": {
        const newname = strippedInput(await prompts.text(user, "File rename", "Enter file name or leave blank to cancel:", 50), 50);
        if (!newname) return true;
        if (!HDD) return true;
        const F = new DataFile();
        F.filename = newname;
        F.filetype = "TXT";
        HDD.storeFile(F);
        return true;
      }
      case "PRG_deletefile": {
        if (!HDD) return true;
        const file = HDD.findFileByName(String(params.name));
        if (!file || file.undeletable) return true;
        HDD.removeFile(file);
        return true;
      }
      case "PRG_usbdeletefile": {
        if (!RHDD) return true;
        const file = RHDD.findFileByName(String(params.name));
        if (!file || file.undeletable) return true;
        RHDD.removeFile(file);
        return true;
      }
      case "PRG_closefile":
        this.openFile = null;
        this.error = null;
        return true;
      case "PRG_clone": {
        if (!HDD) return true;
        const F = HDD.findFileByName(String(params.name));
        if (!F) return true;
        HDD.storeFile(F.clone(true));
        return true;
      }
      case "PRG_rename": {
        if (!HDD) return true;
        const file = HDD.findFileByName(String(params.name));
        if (!file) return true;
        const newname = strippedInput(await prompts.text(user, "File rename", "Enter new file name:", 50, file.filename), 50);
        if (file && newname) file.filename = newname;
        return true;
      }
      case "PRG_edit": {
        if (!this.openFile) return true;
        if (!HDD) return true;
        const F = HDD.findFileByName(this.openFile);
        if (!(F instanceof DataFile)) return true;
        if (F.doNotEdit && (await prompts.alert(user, "WARNING: This file is not compatible with editor. Editing it may result in permanently corrupted formatting or damaged data consistency. Edit anyway?", "Incompatible File", ["No", "Yes"])) === "No") return true;
        // 16384 is the limit for file length in characters, eight papers' worth
        const raw = await prompts.text(user, "Text Editor", `Editing file ${this.openFile}. You may use most tags used in paper formatting:`, 16384, htmlDecode(F.storedData));
        // stripped_multiline_input() with no_trim
        const newtext = raw === null ? null : e(raw).slice(0, 16383);
        if (!newtext) return;
        const backup = F.clone();
        HDD.removeFile(F);
        F.storedData = newtext;
        F.calculateSize();
        // Too large to store: show what they wrote so it isn't lost, and put the old one back
        if (!HDD.storeFile(F)) {
          this.error = `I/O error: Unable to overwrite file. Hard drive is probably full. You may want to backup your changes before closing this window:<br><br>${F.storedData}<br><br>`;
          HDD.storeFile(backup);
        }
        return true;
      }
      case "PRG_printfile": {
        if (!this.openFile) return true;
        if (!HDD) return true;
        const F = HDD.findFileByName(this.openFile);
        if (!(F instanceof DataFile)) return true;
        if (!printer) {
          this.error = "Missing Hardware: Your computer does not have required hardware to complete this operation.";
          return true;
        }
        if (!printer.printText(`<font face="${computer.emagged ? CRAYON_FONT : PRINTER_FONT}">${preparePrintjob(F.storedData)}</font>`, this.openFile)) {
          this.error = "Hardware error: Printer was unable to print the file. It may be out of paper.";
          return true;
        }
        return true;
      }
      case "PRG_copytousb": {
        if (!HDD || !RHDD) return true;
        const F = HDD.findFileByName(String(params.name));
        if (!F) return true;
        RHDD.storeFile(F.clone(false));
        return true;
      }
      case "PRG_copyfromusb": {
        if (!HDD || !RHDD) return true;
        const F = RHDD.findFileByName(String(params.name));
        if (!F) return true;
        HDD.storeFile(F.clone(false));
        return true;
      }
    }
  }
  override uiData() {
    const data = this.getHeaderData();
    const HDD = this.computer?.hardDrive();
    const RHDD = this.computer?.portableDrive();
    if (this.error) data.error = this.error;
    const listing = (files: ComputerFile[]) => files.map((F) => ({ name: F.filename, type: F.filetype, size: F.size, undeletable: F.undeletable }));
    if (this.openFile) {
      if (!this.computer || !HDD) data.error = "I/O ERROR: Unable to access hard drive.";
      else {
        const file = HDD.findFileByName(this.openFile);
        if (!(file instanceof DataFile)) data.error = "I/O ERROR: Unable to open file.";
        else {
          data.filedata = parseTags(file.storedData);
          data.filename = `${file.filename}.${file.filetype}`;
        }
      }
    } else if (!this.computer || !HDD) data.error = "I/O ERROR: Unable to access hard drive.";
    else {
      data.files = listing(HDD.storedFiles);
      if (RHDD) {
        data.usbconnected = 1;
        data.usbfiles = listing(RHDD.storedFiles);
      }
    }
    return data;
  }
}

registerProgram(ComputerConfig);
registerProgram(NtnetDownload);
registerProgram(FileManager);
