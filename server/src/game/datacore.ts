// The data core, ported from datums/datacore.dm and the record helpers in __HELPERS/_lists.dm. Four record lists,
// the way the original kept them: general (name, rank, looks and photos), medical, security (with the citation,
// minor and major crime lists) and the locked records admins respawn people from. A crew member's records share
// one hex id; manifest_inject() writes all four, get_manifest() draws the crew manifest table
import { createHash } from "node:crypto";
import { world } from "../engine/world";
import { htmlDecode, paperPlain } from "./util";
import type { Human } from "./mobs/human";
import type { Mind } from "./mind";
import type { Player } from "../net/player";
import { JOBS, COMMAND_POSITIONS, SECURITY_POSITIONS, ENGINEERING_POSITIONS, MEDICAL_POSITIONS, SCIENCE_POSITIONS, SUPPLY_POSITIONS, CIVILIAN_POSITIONS, NONHUMAN_POSITIONS } from "./jobs";
import { flatHumanIcon, type FlatLayer } from "./preferences";
import type { Photo, Picture } from "./items/camera";
import { medicalRecordText } from "./quirks";
import { getDNA } from "./genetics/dna";
import { adjustDepartment, Department } from "./economy";

/** The criminal statuses a security record can hold */
export enum CriminalStatus {
  None = "None",
  Arrest = "*Arrest*",
  Incarcerated = "Incarcerated",
  Paroled = "Paroled",
  Discharged = "Discharged",
}

/** /datum/data/crime */
export class CrimeEntry {
  name = "crime";
  crimeName = "";
  crimeDetails = "";
  author = "";
  time = "";
  fine = 0;
  paid = 0;
  dataId = 0;
}

/** A record's fields, by the original's keys. Comments are com_1, com_2... */
export interface RecordFields {
  id?: string;
  name?: string;
  rank?: string;
  real_rank?: string;
  age?: number | string;
  species?: string;
  fingerprint?: string;
  p_stat?: string;
  m_stat?: string;
  gender?: string;
  photo_front?: Photo | null;
  photo_side?: Photo | null;
  blood_type?: string;
  b_dna?: string;
  mi_dis?: string;
  mi_dis_d?: string;
  ma_dis?: string;
  ma_dis_d?: string;
  alg?: string;
  alg_d?: string;
  cdi?: string;
  cdi_d?: string;
  notes?: string;
  criminal?: string;
  citation?: CrimeEntry[];
  mi_crim?: CrimeEntry[];
  ma_crim?: CrimeEntry[];
  identity?: string;
  features?: Record<string, string>;
  image?: FlatLayer[];
  mindref?: Mind | null;
  [comment: `com_${number}`]: string | undefined;
}
export type RecordFieldName = keyof RecordFields;

/** /datum/data/record */
export class DataRecord {
  name = "record";
  fields: RecordFields = {};
}

/** The comments on a record, com_1 upwards until the first gap */
/** A record field as it goes on a printout: the consoles keep it as the HTML they show, and paper is markdown */
export function recordPlain(v: unknown): string {
  const t = Array.isArray(v) ? "/list" : v === undefined || v === null ? "" : String(v);
  return paperPlain(htmlDecode(t.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")));
}

export function recordComments(R: DataRecord): string[] {
  const out: string[] = [];
  for (let counter = 1; R.fields[`com_${counter}`]; counter++) out.push(R.fields[`com_${counter}`]!);
  return out;
}

/** /datum/datacore */
class DataCore {
  medical: DataRecord[] = [];
  medicalPrintCount = 0;
  general: DataRecord[] = [];
  security: DataRecord[] = [];
  securityPrintCount = 0;
  securityCrimeCounter = 0;
  /** The characters spawned this round; can't be changed in game. Admins respawn from these */
  locked: DataRecord[] = [];
  /** manifest_inject()'s static record_id_num */
  private recordIdNum = 1001;

  /** Record/Destroy(): out of every list */
  deleteRecord(R: DataRecord) {
    for (const list of [this.medical, this.security, this.general, this.locked]) {
      const i = list.indexOf(R);
      if (i >= 0) list.splice(i, 1);
    }
  }

  createCrimeEntry(cname = "", cdetails = "", author = "", time = "", fine = 0) {
    const c = new CrimeEntry();
    c.crimeName = cname;
    c.crimeDetails = cdetails;
    c.author = author;
    c.time = time;
    c.fine = fine;
    c.paid = 0;
    c.dataId = ++this.securityCrimeCounter;
    return c;
  }

  private securityById(id: string | undefined) {
    return this.security.find((R) => R.fields.id === id) ?? null;
  }
  private addCrime(id: string | undefined, crime: CrimeEntry, list: "citation" | "mi_crim" | "ma_crim") {
    const R = this.securityById(id);
    if (!R) return;
    const crimes = (R.fields[list] ??= []);
    if (!crimes.includes(crime)) crimes.push(crime);
  }
  private removeCrime(id: string | undefined, cDataId: unknown, list: "citation" | "mi_crim" | "ma_crim") {
    const R = this.securityById(id);
    const crimes = R?.fields[list];
    if (!crimes) return;
    const i = crimes.findIndex((c) => c.dataId === Number(cDataId));
    if (i >= 0) crimes.splice(i, 1);
  }
  addCitation(id: string | undefined, crime: CrimeEntry) {
    this.addCrime(id, crime, "citation");
  }
  removeCitation(id: string | undefined, cDataId: unknown) {
    this.removeCrime(id, cDataId, "citation");
  }
  /** payCitation(): the money towards the fine goes to the security budget */
  payCitation(id: string | undefined, cDataId: unknown, amount: number) {
    const crime = this.securityById(id)?.fields.citation?.find((c) => c.dataId === Number(cDataId));
    if (!crime) return;
    crime.paid = crime.paid + amount;
    adjustDepartment(Department.Security, amount);
  }
  addMinorCrime(id: string | undefined, crime: CrimeEntry) {
    this.addCrime(id, crime, "mi_crim");
  }
  removeMinorCrime(id: string | undefined, cDataId: unknown) {
    this.removeCrime(id, cDataId, "mi_crim");
  }
  addMajorCrime(id: string | undefined, crime: CrimeEntry) {
    this.addCrime(id, crime, "ma_crim");
  }
  removeMajorCrime(id: string | undefined, cDataId: unknown) {
    this.removeCrime(id, cDataId, "ma_crim");
  }

  /** manifest_modify(): a new assignment on the general record of that name */
  manifestModify(name: string, assignment: string) {
    const found = findRecord("name", name, this.general);
    if (found) found.fields.rank = assignment;
  }

  /** get_manifest(): the crew by department in a table; the OOC flag changes nothing, as in the original */
  getManifest(monochrome = false, _ooc = false) {
    const heads = new Map<string, string>();
    const groups: [string, readonly string[], Map<string, string>][] = [
      ["Security", SECURITY_POSITIONS, new Map()],
      ["Engineering", ENGINEERING_POSITIONS, new Map()],
      ["Medical", MEDICAL_POSITIONS, new Map()],
      ["Science", SCIENCE_POSITIONS, new Map()],
      ["Supply", SUPPLY_POSITIONS, new Map()],
      ["Civilian", CIVILIAN_POSITIONS, new Map()],
      ["Silicon", NONHUMAN_POSITIONS, new Map()],
    ];
    const misc = new Map<string, string>();
    for (const t of this.general) {
      const name = String(t.fields.name ?? "");
      const rank = String(t.fields.rank ?? "");
      let department = false;
      if (COMMAND_POSITIONS.includes(rank)) {
        heads.set(name, rank);
        department = true;
      }
      for (const [, positions, list] of groups) {
        if (positions.includes(rank)) {
          list.set(name, rank);
          department = true;
        }
      }
      if (!department && !heads.has(name)) misc.set(name, rank);
    }
    let dat =
      "<head><style>" +
      ".manifest {border-collapse:collapse;}" +
      `.manifest td, th {border:1px solid ${monochrome ? "black" : "#DEF; background-color:white; color:black"}; padding:.25em}` +
      `.manifest th {height: 2em; ${monochrome ? "border-top-width: 3px" : "background-color: #48C; color:white"}}` +
      `.manifest tr.head th { ${monochrome ? "border-top-width: 1px" : "background-color: #488;"} }` +
      `.manifest tr.alt td {${monochrome ? "border-top-width: 2px" : "background-color: #DEF"}}` +
      "</style></head>" +
      "<table class=\"manifest\" width='350px'>" +
      "<tr class='head'><th>Name</th><th>Rank</th></tr>";
    let even = false;
    const section = (title: string, list: Map<string, string>) => {
      if (!list.size) return;
      dat += `<tr><th colspan=3>${title}</th></tr>`;
      for (const [name, rank] of list) {
        dat += `<tr${even ? " class='alt'" : ""}><td>${name}</td><td>${rank}</td></tr>`;
        even = !even;
      }
    };
    section("Heads", heads);
    for (const [title, , list] of groups) section(title, list);
    section("Miscellaneous", misc);
    dat += "</table>";
    return dat;
  }

  /** manifest_inject(): the four records for a crew member, unless their role is their special role */
  manifestInject(H: Human, C: Player | null = null) {
    const mind = H.mind;
    if (!mind || mind.assignedRole === mind.specialRole) return;
    const assignment = mind.assignedRole ? mind.assignedRole : H.job ? H.job : "Unassigned";
    const id = (this.recordIdNum++).toString(16).padStart(6, "0");
    const client = C ?? H.client;
    const job = JOBS.get(mind.assignedRole ?? "") ?? null;
    const image = flatHumanIcon(job, client?.prefs ?? null);
    const picture = (dir: number): Picture => ({
      name: H.name,
      desc: `This is ${H.name}.`,
      caption: "",
      w: 1,
      h: 1,
      atoms: [{ x: 0, y: 0, icon: image[0].icon, state: image[0].state, dir, layer: 4, overlays: image.slice(1).map((l) => ({ ...l, dir })) }],
      mobsSeen: [],
      deadSeen: [],
      hasBlueprints: false,
    });
    // new /obj/item/photo(null, picture): named after the picture outright
    const newPhoto = (P: Picture) => {
      const photo = world.spawn<Photo>("/obj/item/photo", null);
      photo.setPicture(P, true, true, true);
      return photo;
    };
    const photoFront = newPhoto(picture(2));
    const photoSide = newPhoto(picture(8));
    const gender = H.gender === "male" ? "Male" : H.gender === "female" ? "Female" : "Other";

    const G = new DataRecord();
    G.fields = {
      id,
      name: H.realName,
      rank: assignment,
      age: H.age,
      species: H.species.name,
      fingerprint: H.fingerprint,
      p_stat: "Active",
      m_stat: "Stable",
      gender,
      photo_front: photoFront,
      photo_side: photoSide,
    };
    this.general.push(G);

    const M = new DataRecord();
    const quirkNotes = medicalRecordText(H);
    M.fields = {
      id,
      name: H.realName,
      blood_type: H.bloodType,
      b_dna: H.dnaUE,
      mi_dis: "None",
      mi_dis_d: "No minor disabilities have been declared.",
      ma_dis: "None",
      ma_dis_d: "No major disabilities have been diagnosed.",
      alg: "None",
      alg_d: "No allergies have been detected in this patient.",
      cdi: "None",
      cdi_d: "No diseases have been diagnosed at the moment.",
      notes: quirkNotes.length ? quirkNotes.join("<br>") : "None",
    };
    this.medical.push(M);

    const S = new DataRecord();
    S.fields = { id, name: H.realName, criminal: CriminalStatus.None, citation: [], mi_crim: [], ma_crim: [], notes: "No notes." };
    this.security.push(S);

    // The original sets the general record's gender again here rather than the locked one's
    const L = new DataRecord();
    L.fields = {
      id: createHash("md5").update(`${H.realName}${mind.assignedRole ?? ""}`).digest("hex"),
      name: H.realName,
      rank: mind.assignedRole ?? undefined,
      age: H.age,
      gender: H.gender,
      blood_type: H.bloodType,
      b_dna: H.dnaUE,
      identity: getDNA(H).uniIdentity,
      species: H.species.id,
      features: { ...H.features },
      image,
      mindref: mind,
    };
    G.fields.gender = gender;
    this.locked.push(L);
  }
}

export const dataCore = new DataCore();

/** find_record(): the first record in the list whose field matches */
export function findRecord<K extends RecordFieldName>(field: K, value: RecordFields[K], list: readonly DataRecord[]) {
  return list.find((R) => R.fields[field] === value) ?? null;
}

/** sortRecord(): by a field's text, ascending or descending */
export function sortRecord(list: readonly DataRecord[], field: string, order = 1) {
  const key = (R: DataRecord) => String((R.fields as Record<string, unknown>)[field] ?? "");
  return [...list].sort((a, b) => (order >= 0 ? key(a).localeCompare(key(b)) : key(b).localeCompare(key(a))));
}

/** The security record kept under a name, the way the HUDs, turrets and scanners look people up */
export function securityRecordOf(name: string) {
  return findRecord("name", name, dataCore.security);
}
