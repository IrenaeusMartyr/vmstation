// Files and programs for modular computers. Ported from modules/modular_computers/file_system: computer_file.dm,
// data.dm, program.dm, program_events.dm, and the three programs every hard drive ships with (configurator.dm,
// ntdownloader.dm and file_browser.dm). Programs draw their screen as HTML in the computer's window.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { Observer } from "../mobs/observer";
import { stationTime } from "../util";
import { ntnet, NTNET_SOFTWAREDOWNLOAD, NTNETSPEED_LOWSIGNAL, NTNETSPEED_HIGHSIGNAL, NTNETSPEED_ETHERNET } from "./ntnet";
import type { ModularComputer } from "./computer";
import type { HardDrive } from "./hardware";

export const e = escapeHtml;
export const link = (act: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;

export const PROGRAM_ALL = ~0, PROGRAM_CONSOLE = 1, PROGRAM_LAPTOP = 2, PROGRAM_TABLET = 4;
export const PROGRAM_STATE_KILLED = 0, PROGRAM_STATE_BACKGROUND = 1, PROGRAM_STATE_ACTIVE = 2;

let fileUid = 0;

export class ComputerFile {
  filename = "NewFile";
  filetype = "XXX";
  /** In GQ */
  size = 1;
  holder: HardDrive | null = null;
  unsendable = false;
  undeletable = false;
  uid = fileUid++;
  /** A fresh copy of this file, with "(Copy)" on the name if asked */
  clone(rename = false): ComputerFile {
    const c = new (this.constructor as new () => ComputerFile)();
    c.unsendable = this.unsendable;
    c.undeletable = this.undeletable;
    c.size = this.size;
    c.filename = rename ? `${this.filename}(Copy)` : this.filename;
    c.filetype = this.filetype;
    return c;
  }
}

/** Text files */
export class DataFile extends ComputerFile {
  override filetype = "DAT";
  storedData = "";
  blockSize = 250;
  doNotEdit = false;
  override clone(rename = false): DataFile {
    const c = super.clone(rename) as DataFile;
    c.storedData = this.storedData;
    return c;
  }
  calculateSize() {
    this.size = Math.max(1, Math.round(this.storedData.length / this.blockSize));
  }
}

export abstract class Program extends ComputerFile {
  /** The original type path, which presets and the repository use */
  static path = "/datum/computer_file/program";
  override filetype = "PRG";
  override filename = "UnknownProgram";
  filedesc = "Unknown Program";
  extendedDesc = "N/A";
  /** Access needed to run it, and to download it */
  requiredAccess: number | null = null;
  transferAccess: number | null = null;
  programState = PROGRAM_STATE_KILLED;
  computer: ModularComputer | null = null;
  programIconState: string | null = null;
  requiresNtnet = false;
  requiresNtnetFeature = 0;
  ntnetStatus = 1;
  usageFlags = PROGRAM_ALL;
  /** What NTNet system it talks to, for the logs */
  networkDestination: string | null = null;
  availableOnNtnet = true;
  availableOnSyndinet = false;
  /** Shown in the header while it runs in the background */
  uiHeader: string | null = null;
  override clone(rename = false): Program {
    const c = super.clone(rename) as Program;
    c.requiredAccess = this.requiredAccess;
    c.filedesc = this.filedesc;
    c.programIconState = this.programIconState;
    c.requiresNtnet = this.requiresNtnet;
    c.requiresNtnetFeature = this.requiresNtnetFeature;
    c.usageFlags = this.usageFlags;
    return c;
  }
  generateNetworkLog(text: string) {
    return this.computer?.addLog(text) ?? false;
  }
  isSupportedByHardware(flag: number, loud = false, user: Mob | null = null) {
    if (flag & this.usageFlags) return true;
    if (loud && this.computer && user) user.toChat(`<span class='danger'>${e(this.computer.name)} flashes an "Hardware Error - Incompatible software" warning.</span>`);
    return false;
  }
  getSignal(feature = 0) {
    return this.computer?.getNtnetStatus(feature) ?? 0;
  }
  processTick() {}
  /** Whether the user's ID (worn, or in the card slot) has the access */
  canRun(user: Mob, loud = false, access: number | null = null, transfer = false) {
    const check = access ?? (transfer && this.transferAccess ? this.transferAccess : this.requiredAccess);
    if (!check) return true;
    if (!transfer && this.computer?.emagged) return true;
    if (user instanceof Observer && (user as Observer & { adminGhost?: boolean }).adminGhost) return true;
    if (user instanceof Silicon) return true;
    if (user instanceof Human) {
      const worn = user.getIdCard();
      const slotted = this.computer?.cardSlot()?.getId() ?? null;
      if (!worn && !slotted) {
        if (loud) user.toChat(`<span class='danger'>${e(this.computer?.name ?? "The computer")} flashes an "RFID Error - Unable to scan ID" warning.</span>`);
        return false;
      }
      const card = worn ?? slotted;
      if ((card?.access ?? []).includes(check)) return true;
      if (loud) user.toChat(`<span class='danger'>${e(this.computer?.name ?? "The computer")} flashes an "Access Denied" warning.</span>`);
    }
    return false;
  }
  runProgram(user: Mob) {
    if (!this.canRun(user, true)) return false;
    if (this.requiresNtnet && this.networkDestination) this.generateNetworkLog(`Connection opened to ${this.networkDestination}.`);
    this.programState = PROGRAM_STATE_ACTIVE;
    return true;
  }
  killProgram(_forced = false) {
    this.programState = PROGRAM_STATE_KILLED;
    if (this.networkDestination) this.generateNetworkLog(`Connection to ${this.networkDestination} closed.`);
    return true;
  }
  /** The program's screen */
  abstract ui(user: Mob): string;
  /** A click on the program's screen. PRG_ actions belong to the program */
  act(_user: Mob, _action: string, _params: Record<string, unknown>): boolean {
    return false;
  }
  // ---- events from the computer ----
  eventIdRemoved(_background: boolean, _slot: number) {}
  eventPowerFailure(_background: boolean) {
    this.killProgram(true);
  }
  eventNetworkFailure(background: boolean) {
    this.killProgram(true);
    const c = this.computer;
    if (!c) return;
    if (background) c.physicalAtom().visibleMessage(`<span class='danger'>${e(c.name)}'s screen displays a "Process ${e(this.filename)}.${this.filetype} (PID ${100 + Math.floor(Math.random() * 900)}) terminated - Network Error" error</span>`);
    else c.physicalAtom().visibleMessage(`<span class='danger'>${e(c.name)}'s screen briefly freezes and then shows "NETWORK ERROR - NTNet connection lost. Please retry. If problem persists contact your system administrator." error.</span>`);
  }
}

type ProgramCtor = (new () => Program) & { path: string };
/** Every program, by its original type path */
export const PROGRAMS = new Map<string, ProgramCtor>();
export function registerProgram(cls: ProgramCtor) {
  PROGRAMS.set(cls.path, cls);
}
export function makeProgram(path: string): Program | null {
  const C = PROGRAMS.get(path);
  return C ? new C() : null;
}
/** The NTNet software repository: one template of each program */
function repository() {
  const all = [...PROGRAMS.values()].map((C) => new C()).filter((p) => p.filename !== "UnknownProgram");
  return { station: all.filter((p) => p.availableOnNtnet), antag: all.filter((p) => p.availableOnSyndinet) };
}
export function findNtnetFile(name: string) {
  const r = repository();
  return r.station.find((p) => p.filename === name) ?? r.antag.find((p) => p.filename === name) ?? null;
}
export { repository as ntnetSoftware };

// ---- the hardware configuration tool ----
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
  ui() {
    const c = this.computer!;
    const hdd = c.hardDrive();
    const batt = c.battery();
    let html = `<h3>Hardware Configuration</h3><div class='statusDisplay'>`;
    html += `<b>Disk usage:</b> ${hdd?.usedCapacity ?? 0}/${hdd?.maxCapacity ?? 0} GQ<br>`;
    html += `<b>Power usage:</b> ${c.lastPowerUsage} W<br>`;
    if (batt?.cell) html += `<b>Battery:</b> ${Math.round(batt.cell.charge)}/${batt.cell.maxcharge} (${Math.round((batt.cell.charge / batt.cell.maxcharge) * 100)}%)<br>`;
    else if (batt) html += "<b>Battery:</b> Not connected<br>";
    html += "</div><h3>Hardware</h3>";
    for (const h of c.allComponents()) {
      html += `<div class='statusDisplay'><b>${e(h.name)}</b> (${h.powerUsage} W) `;
      html += h.critical ? "<i>critical</i>" : link("PC_toggle_component", h.enabled ? "Enabled" : "Disabled", { name: h.name });
      html += `<br><small>${e(h.desc ?? "")}</small></div>`;
    }
    return html;
  }
  override act(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "PC_toggle_component") return false;
    const h = this.computer?.findHardwareByName(String(params.name));
    if (h && !h.critical) h.enabled = !h.enabled;
    return true;
  }
}

// ---- the software downloader ----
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
  override requiresNtnetFeature = NTNET_SOFTWAREDOWNLOAD;
  override availableOnNtnet = false;
  override uiHeader = "downloader_finished.gif";
  downloading: Program | null = null;
  hackedDownload = false;
  /** GQ downloaded so far */
  completion = 0;
  netspeed = 0;
  error = "";
  beginDownload(name: string) {
    const c = this.computer;
    if (this.downloading || !c) return false;
    const prg = findNtnetFile(name);
    if (!prg) return false;
    // Antag software needs an emagged computer
    if (prg.availableOnSyndinet && !c.emagged) return false;
    const hdd = c.hardDrive();
    if (!hdd || !hdd.canStoreFile(prg)) return false;
    this.uiHeader = "downloader_running.gif";
    this.hackedDownload = prg.availableOnSyndinet && !prg.availableOnNtnet;
    this.generateNetworkLog(this.hackedDownload ? `Began downloading file **ENCRYPTED**.${prg.filetype} from unspecified server.` : `Began downloading file ${prg.filename}.${prg.filetype} from NTNet Software Repository.`);
    this.downloading = prg.clone();
    return true;
  }
  abortDownload() {
    if (!this.downloading) return;
    this.generateNetworkLog(`Aborted download of file ${this.hackedDownload ? "**ENCRYPTED**" : `${this.downloading.filename}.${this.downloading.filetype}`}.`);
    this.downloading = null;
    this.completion = 0;
    this.uiHeader = "downloader_finished.gif";
  }
  completeDownload() {
    if (!this.downloading) return;
    this.generateNetworkLog(`Completed download of file ${this.hackedDownload ? "**ENCRYPTED**" : `${this.downloading.filename}.${this.downloading.filetype}`}.`);
    if (!this.computer?.hardDrive()?.storeFile(this.downloading)) this.error = "I/O ERROR - Unable to save file. Check whether you have enough free space on your hard drive and whether your hard drive is properly connected. If the issue persists contact your system administrator for assistance.";
    this.downloading = null;
    this.completion = 0;
    this.uiHeader = "downloader_finished.gif";
  }
  override processTick() {
    if (!this.downloading) return;
    if (this.completion >= this.downloading.size) return this.completeDownload();
    // We're only limited by our own connection
    this.netspeed = [0, NTNETSPEED_LOWSIGNAL, NTNETSPEED_HIGHSIGNAL, NTNETSPEED_ETHERNET][this.ntnetStatus] ?? 0;
    this.completion += this.netspeed;
  }
  override killProgram(forced = false) {
    this.abortDownload();
    return super.killProgram(forced);
  }
  ui(user: Mob) {
    const c = this.computer!;
    if (this.error) return `<h3>Download error</h3><div class='statusDisplay'>${e(this.error)}</div>${link("PRG_reseterror", "Reset")}`;
    if (this.downloading) {
      const d = this.downloading;
      return `<h3>Downloading</h3><div class='statusDisplay'><b>${e(d.filename)}</b>: ${e(d.filedesc)}<br>${Math.round(this.completion * 10) / 10}/${d.size} GQ at ${this.netspeed} GQ/s</div>`;
    }
    const hdd = c.hardDrive();
    let html = `<div class='statusDisplay'><b>Disk usage:</b> ${hdd?.usedCapacity ?? 0}/${hdd?.maxCapacity ?? 0} GQ</div><h3>NTNet Software Repository</h3>`;
    const repo = repository();
    for (const p of repo.station) {
      // Only what the user could run, and only what we haven't got
      if (!p.canRun(user, false, null, true) || hdd?.findFileByName(p.filename)) continue;
      html += `<div class='statusDisplay'><b>${e(p.filedesc)}</b> (${p.size} GQ) ${link("PRG_downloadfile", "Download", { filename: p.filename })}<br><small>${e(p.extendedDesc)}</small><br>${p.isSupportedByHardware(c.hardwareFlag) ? "Compatible" : "<span class='bad'>Incompatible!</span>"}</div>`;
    }
    if (c.emagged) {
      const hacked = repo.antag.filter((p) => !hdd?.findFileByName(p.filename));
      if (hacked.length) {
        html += "<h3><span class='bad'>*UNKNOWN* Software Repository</span></h3>";
        for (const p of hacked) html += `<div class='statusDisplay'><b>${e(p.filedesc)}</b> (${p.size} GQ) ${link("PRG_downloadfile", "Download", { filename: p.filename })}<br><small>${e(p.extendedDesc)}</small></div>`;
      }
    }
    return html;
  }
  override act(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "PRG_downloadfile") {
      if (!this.downloading) this.beginDownload(String(params.filename));
      return true;
    }
    if (action === "PRG_reseterror") {
      if (this.error) {
        this.completion = this.netspeed = 0;
        this.downloading = null;
        this.error = "";
      }
      return true;
    }
    return false;
  }
}

// ---- the file manager ----
/** The paper-style tags the editor understands */
export function parseTags(t: string) {
  const pairs: [string, string][] = [
    ["[center]", "<center>"], ["[/center]", "</center>"], ["[br]", "<BR>"], ["\n", "<BR>"], ["[b]", "<B>"], ["[/b]", "</B>"],
    ["[i]", "<I>"], ["[/i]", "</I>"], ["[u]", "<U>"], ["[/u]", "</U>"], ["[time]", stationTime(world.time)], ["[large]", "<font size=\"4\">"],
    ["[/large]", "</font>"], ["[h1]", "<H1>"], ["[/h1]", "</H1>"], ["[h2]", "<H2>"], ["[/h2]", "</H2>"], ["[h3]", "<H3>"], ["[/h3]", "</H3>"],
    ["[*]", "<li>"], ["[hr]", "<HR>"], ["[small]", "<font size = \"1\">"], ["[/small]", "</font>"], ["[list]", "<ul>"], ["[/list]", "</ul>"],
    ["[table]", "<table border=1 cellspacing=0 cellpadding=3 style='border: 1px solid black;'>"], ["[/table]", "</td></tr></table>"],
    ["[grid]", "<table>"], ["[/grid]", "</td></tr></table>"], ["[row]", "</td><tr>"], ["[tr]", "</td><tr>"], ["[td]", "<td>"], ["[cell]", "<td>"],
    ["[tab]", "&nbsp;&nbsp;&nbsp;&nbsp;"],
  ];
  // The text was escaped when it was saved, so only these tags turn into HTML
  for (const [a, b] of pairs) t = t.split(a).join(b);
  return t;
}

export class FileManager extends Program {
  static override path = "/datum/computer_file/program/filemanager";
  override filename = "filemanager";
  override filedesc = "File Manager";
  override extendedDesc = "This program allows management of files.";
  override programIconState = "generic";
  override size = 8;
  override availableOnNtnet = false;
  override undeletable = true;
  openFile: string | null = null;
  error: string | null = null;
  ui() {
    const c = this.computer!;
    const hdd = c.hardDrive();
    const usb = c.portableDrive();
    let html = "";
    if (this.error) html += `<div class='statusDisplay'><span class='bad'>${this.error}</span></div>`;
    if (this.openFile) {
      const f = hdd?.findFileByName(this.openFile);
      if (!hdd) return `${html}I/O ERROR: Unable to access hard drive.`;
      if (!(f instanceof DataFile)) return `${html}I/O ERROR: Unable to open file. ${link("PRG_closefile", "Close")}`;
      html += `<h3>${e(f.filename)}.${f.filetype}</h3>${link("PRG_edit", "Edit", {}, " data-prompt='Editing file. You may use most tags used in paper formatting:'")} ${link("PRG_printfile", "Print")} ${link("PRG_closefile", "Close")}`;
      return `${html}<div class='statusDisplay'>${parseTags(f.storedData)}</div>`;
    }
    if (!hdd) return `${html}I/O ERROR: Unable to access hard drive.`;
    const row = (f: ComputerFile, usbSide: boolean) => {
      let r = `<tr><td>${e(f.filename)}.${f.filetype}</td><td>${f.size} GQ</td><td>`;
      if (usbSide) {
        r += link("PRG_copyfromusb", "Copy to drive", { name: f.filename });
        if (!f.undeletable) r += ` ${link("PRG_usbdeletefile", "Delete", { name: f.filename }, " data-confirm='Delete this file?'")}`;
      } else {
        if (f instanceof DataFile) r += `${link("PRG_openfile", "Open", { name: f.filename })} `;
        if (!f.undeletable) r += `${link("PRG_rename", "Rename", { name: f.filename }, " data-prompt='Enter new file name:'")} ${link("PRG_clone", "Clone", { name: f.filename })} ${link("PRG_deletefile", "Delete", { name: f.filename }, " data-confirm='Delete this file?'")} `;
        if (usb) r += link("PRG_copytousb", "Copy to disk", { name: f.filename });
      }
      return `${r}</td></tr>`;
    };
    html += `<h3>Files</h3><table>${hdd.storedFiles.map((f) => row(f, false)).join("")}</table>${link("PRG_newtextfile", "New text file", {}, " data-prompt='Enter file name or leave blank to cancel:'")}`;
    if (usb) html += `<h3>Data disk</h3><table>${usb.storedFiles.map((f) => row(f, true)).join("")}</table>`;
    return html;
  }
  override act(_user: Mob, action: string, params: Record<string, unknown>) {
    const c = this.computer!;
    const hdd = c.hardDrive();
    const usb = c.portableDrive();
    const name = String(params.name ?? "");
    const clean = (s: unknown, max: number) => String(s ?? "").replace(/[<>]/g, "").trim().slice(0, max);
    switch (action) {
      case "PRG_openfile":
        this.openFile = name;
        return true;
      case "PRG_closefile":
        this.openFile = this.error = null;
        return true;
      case "PRG_newtextfile": {
        const n = clean(params.value, 50);
        if (!n || !hdd) return true;
        const f = new DataFile();
        f.filename = n;
        f.filetype = "TXT";
        hdd.storeFile(f);
        return true;
      }
      case "PRG_deletefile": {
        const f = hdd?.findFileByName(name);
        if (f && !f.undeletable) hdd!.removeFile(f);
        return true;
      }
      case "PRG_usbdeletefile": {
        const f = usb?.findFileByName(name);
        if (f && !f.undeletable) usb!.removeFile(f);
        return true;
      }
      case "PRG_clone": {
        const f = hdd?.findFileByName(name);
        if (f) hdd!.storeFile(f.clone(true));
        return true;
      }
      case "PRG_rename": {
        const f = hdd?.findFileByName(name);
        const n = clean(params.value, 50);
        if (f && n && !f.undeletable) f.filename = n;
        return true;
      }
      case "PRG_edit": {
        if (!this.openFile || !hdd) return true;
        const f = hdd.findFileByName(this.openFile);
        if (!(f instanceof DataFile)) return true;
        // 16384 characters, eight papers' worth
        const text = escapeHtml(String(params.value ?? "")).slice(0, 16384);
        if (!text) return true;
        const backup = f.clone();
        hdd.removeFile(f);
        f.storedData = text;
        f.calculateSize();
        if (!hdd.storeFile(f)) {
          // Too big: put the old one back and show them what they wrote so it isn't lost
          this.error = `I/O error: Unable to overwrite file. Hard drive is probably full. You may want to backup your changes before closing this window:<br><br>${f.storedData}<br><br>`;
          hdd.storeFile(backup);
        }
        return true;
      }
      case "PRG_printfile": {
        if (!this.openFile || !hdd) return true;
        const f = hdd.findFileByName(this.openFile);
        if (!(f instanceof DataFile)) return true;
        const printer = c.printer();
        if (!printer) {
          this.error = "Missing Hardware: Your computer does not have required hardware to complete this operation.";
          return true;
        }
        const font = c.emagged ? "Comic Sans MS" : "Times New Roman";
        if (!printer.printText(`<font face="${font}">${parseTags(f.storedData.replace(/\[(field|sign)\]/g, "<span class=\"paper_field\"></span>"))}</font>`, this.openFile)) this.error = "Hardware error: Printer was unable to print the file. It may be out of paper.";
        return true;
      }
      case "PRG_copytousb": {
        const f = hdd?.findFileByName(name);
        if (f && usb) usb.storeFile(f.clone());
        return true;
      }
      case "PRG_copyfromusb": {
        const f = usb?.findFileByName(name);
        if (f && hdd) hdd.storeFile(f.clone());
        return true;
      }
    }
    return false;
  }
}

registerProgram(ComputerConfig);
registerProgram(NtnetDownload);
registerProgram(FileManager);
void ntnet;
