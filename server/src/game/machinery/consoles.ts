// Station consoles: crew monitor, camera consoles, security & medical records. Ported from
// game/machinery/computer/{crew,camera,security,medical}.dm + datacore.dm.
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
  crimes: { crime: string; details: string; author: string; time: string }[];
  secNotes: string;
}
export const datacore: CrewRecord[] = [];
let nextRecord = 1;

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
    crimes: [],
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
    : { id: r.id, name: r.name, rank: r.rank, fields: [["Fingerprint", r.fingerprint], ["Criminal status", r.criminal]], crimes: r.crimes, notes: r.secNotes, criminal: r.criminal };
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
      case "crime":
        if (this.kind !== "sec") return false;
        r.crimes.push({ crime: String(params.crime ?? "").slice(0, 100), details: String(params.details ?? "").slice(0, 300), author: by, time: new Date().toLocaleTimeString() });
        return true;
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

/** crew monitoring console: suit sensors */
export class CrewMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/crew";
  uiKind = "crewmonitor";
  uiSize: [number, number] = [520, 520];
  uiData() {
    const out: unknown[] = [];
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
    return { crew: out };
  }
  uiAct() {
    return false;
  }
}

/** Security cameras. Your view jumps to the camera until you move or close the window */
export class Camera extends Machinery {
  override type = "/obj/machinery/camera";
  cTag: string | null = null;
  network: string[] = ["ss13"];
  status = true;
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
    const cams = [...world.atoms.values()].filter((a) => a instanceof Camera && a.status && a.cTag && a.network.some((n) => this.network.includes(n))) as Camera[];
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
registerType("/obj/machinery/camera", Camera);
registerType("/obj/machinery/computer/security", CameraConsole);
