// Station consoles: crew monitor, camera consoles, security & medical records. Ported from
// game/machinery/computer/{crew,camera,security,medical,warrant}.dm + datacore.dm.
// The medical record now includes your quirks (issue list: "implement quirk medical record")
import { medicalRecordText } from "../quirks";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";
import { Machinery } from "./machinery";
import { Human } from "../mobs/human";
import { Clothing } from "../items/items";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { Stat } from "../../engine/mob";
import { Holochip } from "./slots";
import { departmentBudgets } from "../economy";
import { stationTime } from "../util";

// ---- the datacore ----
export interface CrewRecord {
  id: number;
  name: string;
  rank: string;
  fingerprint: string;
  dna: string;
  bloodType: string;
  // Medical
  physStatus: string;
  mentalStatus: string;
  quirks: string[];
  medNotes: string;
  // Security
  criminal: "None" | "*Arrest*" | "Incarcerated" | "Paroled" | "Discharged";
  /** datacore.dm keeps three lists: citations (fines), minor crimes and major crimes */
  citations: CrimeEntry[];
  minorCrimes: CrimeEntry[];
  majorCrimes: CrimeEntry[];
  secNotes: string;
}
/** /datum/data/crime */
export interface CrimeEntry {
  dataId: number;
  crime: string;
  details: string;
  author: string;
  time: string;
  fine: number;
  paid: number;
}
export const datacore: CrewRecord[] = [];
let nextRecord = 1;
let securityCrimeCounter = 0;
/** The security records console's maxFine */
export const MAX_FINE = 1000;

export function createCrimeEntry(crime: string, details: string, author: string, fine = 0): CrimeEntry {
  return { dataId: ++securityCrimeCounter, crime, details, author, time: stationTime(world.time), fine, paid: 0 };
}

/** payCitation(): the money goes to the security budget */
export function payCitation(r: CrewRecord, dataId: number, amount: number) {
  const c = r.citations.find((x) => x.dataId === dataId);
  if (!c) return null;
  c.paid += amount;
  departmentBudgets.SEC += amount;
  return c;
}

/** Hooked up by the messaging server: an automated PDA message ("Security Citation") */
export const recordHooks: { notify: ((source: Atom, name: string, job: string, owner: string, text: string) => void) | null } = { notify: null };

export function addCrewRecord(h: Human) {
  if (datacore.some((r) => r.name === h.realName)) return;
  datacore.push({
    id: nextRecord++,
    name: h.realName,
    rank: h.job ?? "Unassigned",
    fingerprint: h.fingerprint,
    dna: h.dnaUE,
    bloodType: (h as any).bloodType ?? "O+",
    physStatus: "Active",
    mentalStatus: "Stable",
    quirks: [...h.quirks],
    // get_trait_string(medical = TRUE): each quirk's medical_record_text
    medNotes: medicalRecordText(h).join(" ") || "No notes.",
    criminal: "None",
    citations: [],
    minorCrimes: [],
    majorCrimes: [],
    secNotes: "No notes.",
  });
}
world.events.on("roundStart", () => {
  datacore.length = 0;
  for (const m of world.mobs) if (m instanceof Human && m.job) addCrewRecord(m);
});
world.events.on("latejoin", (h: Human) => addCrewRecord(h));

function recordData(r: CrewRecord, kind: "sec" | "med") {
  return kind === "med"
    ? { id: r.id, name: r.name, rank: r.rank, fields: [["Blood type", r.bloodType], ["DNA", r.dna], ["Physical status", r.physStatus], ["Mental status", r.mentalStatus], ["Quirks", r.quirks.join(", ") || "none"]], notes: r.medNotes }
    : { id: r.id, name: r.name, rank: r.rank, fields: [["Fingerprint", r.fingerprint], ["Criminal status", r.criminal]], citations: r.citations, minorCrimes: r.minorCrimes, majorCrimes: r.majorCrimes, notes: r.secNotes, criminal: r.criminal };
}

export class RecordsConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/secure_data";
  kind: "sec" | "med" = "sec";
  uiKind = "records";
  uiSize: [number, number] = [520, 560];
  override initialize() {
    super.initialize();
    this.kind = this.isType("/obj/machinery/computer/med_data") ? "med" : "sec";
  }
  uiData(user: Mob) {
    return { kind: this.kind, allowed: this.allowed(user), records: datacore.map((r) => recordData(r, this.kind)) };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.allowed(user)) {
      this.deny(user);
      return false;
    }
    const r = datacore.find((x) => x.id === Number(params.id));
    if (!r) return false;
    const by = user instanceof Human ? user.realName : user.name;
    switch (action) {
      case "status":
        if (this.kind !== "sec") return false;
        if (!["None", "*Arrest*", "Incarcerated", "Paroled", "Discharged"].includes(String(params.value))) return false;
        r.criminal = params.value as CrewRecord["criminal"];
        log(LogCategory.Game, `${user.ckey} set ${r.name}'s criminal status to ${r.criminal}`);
        return true;
      case "crime": {
        if (this.kind !== "sec") return false;
        const crime = String(params.crime ?? "").trim().slice(0, 100);
        if (!crime) return false;
        const entry = createCrimeEntry(crime, String(params.details ?? "").slice(0, 300), by);
        (params.kind === "minor" ? r.minorCrimes : r.majorCrimes).push(entry);
        log(LogCategory.Game, `${user.ckey} added a ${params.kind === "minor" ? "minor" : "major"} crime to ${r.name}: ${crime}`);
        return true;
      }
      case "crime_delete": {
        if (this.kind !== "sec") return false;
        const list = params.kind === "citation" ? r.citations : params.kind === "minor" ? r.minorCrimes : r.majorCrimes;
        const i = list.findIndex((c) => c.dataId === Number(params.cid));
        if (i >= 0) list.splice(i, 1);
        return true;
      }
      case "citation": {
        if (this.kind !== "sec") return false;
        const crime = String(params.crime ?? "").trim().slice(0, 100);
        let fine = Math.floor(Number(params.fine));
        if (!crime) return false;
        if (!fine || fine < 0) {
          user.toChat("<span class='warning'>You're pretty sure that's not how money works.</span>");
          return false;
        }
        fine = Math.min(fine, MAX_FINE);
        r.citations.push(createCrimeEntry(crime, "", by, fine));
        recordHooks.notify?.(this, "Security Citation", "Citation Server", r.name, `You have been fined ${fine} credits for '${crime}'. Fines may be paid at security.`);
        log(LogCategory.Game, `${user.ckey} fined ${r.name} ${fine} credits for ${crime}`);
        return true;
      }
      case "pay":
        if (this.kind !== "sec") return false;
        return payWithHolochip(user, r, Number(params.cid));
      case "notes":
        if (this.kind === "sec") r.secNotes = String(params.text ?? "").slice(0, 1000);
        else r.medNotes = String(params.text ?? "").slice(0, 1000);
        return true;
      case "phys":
        if (this.kind === "med") r.physStatus = String(params.value ?? "Active").slice(0, 40);
        return true;
      case "mental":
        if (this.kind === "med") r.mentalStatus = String(params.value ?? "Stable").slice(0, 40);
        return true;
    }
    return false;
  }
}

/** Pay towards a citation with the holochip in your hands (Topic "Pay" in security.dm and warrant.dm) */
export function payWithHolochip(user: Mob, r: CrewRecord, dataId: number) {
  const c = r.citations.find((x) => x.dataId === dataId);
  if (!c) return false;
  const chip = [user.getActiveHeld(), user.getInactiveHeld()].find((i): i is Holochip => i instanceof Holochip);
  if (!chip) {
    user.toChat("<span class='warning'>Fines can only be paid with holochips</span>");
    return false;
  }
  const pay = chip.credits;
  if (!pay) {
    user.toChat(`<span class='warning'>${escapeHtml(chip.name)} doesn't seem to be worth anything!</span>`);
    return false;
  }
  const diff = c.fine - c.paid;
  payCitation(r, dataId, pay);
  user.toChat(`<span class='notice'>You have paid ${pay} credit${pay === 1 ? "" : "s"} towards your fine</span>`);
  if (pay >= diff) {
    user.toChat("<span class='notice'>The fine has been paid in full</span>");
    log(LogCategory.Game, `Citation paid off: ${c.crime}, fine ${c.fine}, paid by ${user.ckey}`);
  }
  chip.qdel();
  return true;
}

/** warrant.dm: the security warrant console, where the crew look up (and pay) their own record */
export class WarrantConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/warrant";
  uiKind = "browse";
  uiSize: [number, number] = [600, 400];
  authenticated: string | null = null;
  current: CrewRecord | null = null;
  uiTitle() {
    return "Security Warrant Console";
  }
  uiData() {
    const e = escapeHtml;
    const link = (label: string, act: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${e(act)}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    let dat = "Logged in as: ";
    if (!this.authenticated) return { html: `${dat}${link("------------", "login")}<hr>` };
    dat += `${link(e(this.authenticated), "logout")}<hr>`;
    const r = this.current;
    if (!r) return { html: `${dat}<span>** No security record found for this ID **</span>` };
    const background: Record<string, string> = { "*Arrest*": "background-color:#990000;", Incarcerated: "background-color:#CD6500;", Paroled: "background-color:#CD6500;", Discharged: "background-color:#006699;", None: "background-color:#4F7529;" };
    const notice = r.criminal === "*Arrest*" ? "<br>**REPORT TO THE BRIG**" : "";
    dat += "<font size='4'><b>Warrant Data</b></font>";
    dat += `<table><tr><td>Name:</td><td>&nbsp;${e(r.name)}&nbsp;</td></tr><tr><td>ID:</td><td>&nbsp;${r.id}&nbsp;</td></tr></table>`;
    dat += `Criminal Status:<br><div style='${background[r.criminal] ?? ""} padding: 3px; text-align: center;'><strong>${e(r.criminal)}${notice}</strong></div>`;
    dat += "<br><br>Citations:<table style='text-align:center;' border='1' cellspacing='0' width='100%'><tr><th>Crime</th><th>Fine</th><th>Author</th><th>Time Added</th><th>Amount Due</th><th>Make Payment</th></tr>";
    for (const c of r.citations) {
      const owed = c.fine - c.paid;
      dat += `<tr><td>${e(c.crime)}</td><td>$${c.fine}</td><td>${e(c.author)}</td><td>${e(c.time)}</td>`;
      dat += owed > 0 ? `<td>$${owed}</td><td>${link("[Pay]", "pay", { cid: c.dataId })}</td>` : "<td colspan='2'>All Paid Off</td>";
      dat += "</tr>";
    }
    dat += "</table>";
    for (const [title, list] of [["Minor Crimes", r.minorCrimes], ["Major Crimes", r.majorCrimes]] as const) {
      dat += `<br>${title}:<table style='text-align:center;' border='1' cellspacing='0' width='100%'><tr><th>Crime</th><th>Details</th><th>Author</th><th>Time Added</th></tr>`;
      for (const c of list) dat += `<tr><td>${e(c.crime)}</td><td>${e(c.details)}</td><td>${e(c.author)}</td><td>${e(c.time)}</td></tr>`;
      dat += "</table>";
    }
    return { html: dat };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "login": {
        const name = (user instanceof Human ? user.getIdCard()?.registeredName : null) as string | null | undefined;
        if (!name) return false;
        this.authenticated = name;
        this.current = datacore.find((r) => r.name === name) ?? null;
        this.playSound("sound/machines/terminal_on.ogg", 50, false);
        return true;
      }
      case "logout":
        this.current = null;
        this.authenticated = null;
        this.playSound("sound/machines/terminal_off.ogg", 50, false);
        return true;
      case "pay":
        if (!this.current) return false;
        if (payWithHolochip(user, this.current, Number(params.cid))) this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
        return true;
    }
    return false;
  }
}

/** crew monitoring console: suit sensors */
export class CrewMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/crew";
  uiKind = "crewmonitor";
  uiSize: [number, number] = [520, 520];
  uiData() {
    return crewMonitorData();
  }
  uiAct() {
    return false;
  }
}

/** GLOB.crewmonitor: everyone on the station (and CentCom) with their suit sensors on, at their sensor level */
export function crewMonitorData() {
  const out: unknown[] = [];
  {
    for (const m of world.mobs) {
      if (!(m instanceof Human) || m.z !== world.stationZ && m.z !== 1) continue;
      const u = m.slots.w_uniform;
      const mode = u instanceof Clothing ? u.sensorMode : 0;
      if (!mode) continue;
      const card = m.getIdCard();
      out.push({
        name: card?.registeredName ?? "Unknown",
        job: card?.assignment ?? "",
        alive: m.stat !== Stat.Dead,
        vitals: mode >= 2 ? { oxy: Math.round(m.oxyLoss), tox: Math.round(m.toxLoss), burn: Math.round(m.fireLoss), brute: Math.round(m.bruteLoss) } : null,
        area: mode >= 3 ? m.getTurf()?.area.name ?? "?" : null,
        pos: mode >= 3 ? [m.x, m.y] : null,
      });
    }
  }
  return { crew: out };
}

/** Security cameras. Your view jumps to the camera until you move or close the window */
export class Camera extends Machinery {
  override type = "/obj/machinery/camera";
  cTag: string | null = null;
  network: string[] = ["ss13"];
  status = true;
  /** The assembly it was built from (or that it takes apart into) */
  assembly: import("./camera_assembly").CameraAssembly | null = null;
  override initialize() {
    super.initialize();
    this.usePower = 0;
  }
  override powerChange() {}
  async wirecutterAct(user: Mob) {
    this.status = !this.status;
    this.iconState = this.status ? "camera" : "camera1";
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} ${this.status ? "reactivates" : "deactivates"} ${escapeHtml(this.name)}!</span>`);
    log(LogCategory.Game, `${user.ckey} ${this.status ? "enabled" : "disabled"} camera ${this.cTag}`);
    return true;
  }
}

export class CameraConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/security";
  network: string[] = ["ss13"];
  uiKind = "cameras";
  uiSize: [number, number] = [360, 520];
  viewers = new Map<Mob, Atom>();
  uiData() {
    const cams = [...world.instancesOf(Camera)].filter((a) => a.status && a.cTag && a.network.some((n) => this.network.includes(n))) as Camera[];
    return { cameras: cams.map((c) => ({ id: c.id, name: c.cTag })).sort((a, b) => String(a.name).localeCompare(String(b.name))) };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "view") {
      const cam = world.get(Number(params.id));
      if (!(cam instanceof Camera) || !cam.status) return false;
      user.eye = cam;
      this.viewers.set(user, cam);
      user.toChat(`<span class='notice'>Now viewing ${escapeHtml(cam.cTag ?? "camera")}. Move to stop watching.</span>`);
      return false;
    }
    if (action === "stop") {
      user.eye = null;
      return false;
    }
    return false;
  }
}

registerType("/obj/machinery/computer/secure_data", RecordsConsole);
registerType("/obj/machinery/computer/med_data", RecordsConsole);
registerType("/obj/machinery/computer/crew", CrewMonitor);
registerType("/obj/machinery/computer/warrant", WarrantConsole);
registerType("/obj/machinery/camera", Camera);
registerType("/obj/machinery/computer/security", CameraConsole);
