// admin_investigate.dm: the per-subject investigate logs (`investigate_log`) and the admin "Investigate" verb
// that browses them. Each subject is its own html file in the round's log folder; the lines are also kept
// in memory so the viewer works before the round has a log folder.
import fs from "node:fs";
import path from "node:path";
import { type Atom, escapeHtml } from "../engine/atom";
import { roundLogDir } from "../log";
import { Mob } from "../engine/mob";

/** INVESTIGATE_* from __DEFINES/logging.dm. The values are the log file names */
export enum InvestigateSubject {
  Atmos = "atmos",
  Botany = "botany",
  Cargo = "cargo",
  Experimentor = "experimentor",
  Gravity = "gravity",
  Records = "records",
  Singulo = "singulo",
  Supermatter = "supermatter",
  Telesci = "telesci",
  Wires = "wires",
  Portal = "portals",
  Research = "research",
  Hallucinations = "hallucinations",
  Radiation = "radiation",
  Exonet = "exonet",
  Nanites = "nanites",
  Presents = "presents",
  /** hydroponics.dm logs kudzu planted in a tray under its own "kudzu" file */
  Kudzu = "kudzu",
}

/** The subjects the Investigate verb lists, in the original's order */
export const INVESTIGATE_SUBJECTS: readonly InvestigateSubject[] = [
  InvestigateSubject.Research,
  InvestigateSubject.Exonet,
  InvestigateSubject.Portal,
  InvestigateSubject.Singulo,
  InvestigateSubject.Wires,
  InvestigateSubject.Telesci,
  InvestigateSubject.Gravity,
  InvestigateSubject.Records,
  InvestigateSubject.Cargo,
  InvestigateSubject.Supermatter,
  InvestigateSubject.Atmos,
  InvestigateSubject.Experimentor,
  InvestigateSubject.Botany,
  InvestigateSubject.Hallucinations,
  InvestigateSubject.Radiation,
  InvestigateSubject.Nanites,
  InvestigateSubject.Presents,
];

const lines = new Map<string, string[]>();
/** The round log folder the in-memory lines belong to; a new folder starts them over */
let linesDir: string | null = null;

/** time_stamp(): the wall clock time as hh:mm:ss */
export function timeStamp(): string {
  return new Date().toISOString().slice(11, 19);
}

/** What can write to an investigate log: any atom, or a shuttle standing in for its mobile docking port */
export interface Investigable {
  readonly id: number | string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** atom/proc/investigate_log */
export function investigateLog(src: Investigable, message: string, subject: InvestigateSubject) {
  if (!message || !subject) return;
  const dir = roundLogDir();
  if (dir !== linesDir) {
    lines.clear();
    linesDir = dir;
  }
  const line = `${timeStamp()} [${src.id}] (${src.x},${src.y},${src.z}) || ${escapeHtml(src.name)} ${message}<br>`;
  let list = lines.get(subject);
  if (!list) lines.set(subject, (list = []));
  list.push(line);
  if (dir) fs.appendFileSync(path.join(dir, `${subject}.html`), line + "\n");
}

/** The lines logged under a subject this round, or null when nothing was (fexists on the subject's file) */
export function investigateLines(subject: string): readonly string[] | null {
  return lines.get(subject) ?? null;
}

/** key_name(): "key/(real name)" for a mob ("[DC]" after the key when it has no client, "*no key*" without a
 * key), the userkey for a string, "[name]" for any other atom */
export function keyName(whom: Atom | string | null | undefined): string {
  if (!whom) return "*null*";
  if (typeof whom === "string") return whom;
  if (!(whom instanceof Mob)) return `[${whom.name}]`;
  const userkey = whom.userkey ?? whom.client?.userkey;
  const key = userkey ? `${userkey}${whom.client ? "" : "[DC]"}` : "*no key*";
  return `${key}/(${whom.realName || whom.name})`;
}

/** AREACOORD(): the area name and coordinates of an atom's turf */
export function areaCoord(A: Atom | null | undefined): string {
  const T = A?.getTurf();
  if (!T) return "nonexistent location";
  return `${T.area.name} (${T.x}, ${T.y}, ${T.z})`;
}

/** loc_name(): "(AREACOORD)" of where an atom is */
export function locName(A: Atom | null | undefined): string {
  if (!A) return "(INVALID LOCATION)";
  if (A.getTurf()) return `(${areaCoord(A)})`;
  return A.loc ? "(UNKNOWN (?, ?, ?))" : "(NULL)";
}
