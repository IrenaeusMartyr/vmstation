// Tiny logger. Writes to console and to logs/<round>/game.log like the original server did
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config";

/** data/logs/: every round's log folder */
export const LOG_DIR = path.join(ROOT, "logs");
let currentFile: string | null = null;
let currentDir: string | null = null;
const listeners: ((line: string) => void)[] = [];

export function setRoundLog(roundId: number) {
  const day = new Date().toISOString().slice(0, 10);
  const dir = path.join(LOG_DIR, day, `round-${roundId}`);
  fs.mkdirSync(dir, { recursive: true });
  currentDir = dir;
  currentFile = path.join(dir, "game.log");
}

/** GLOB.log_directory: this round's log folder, once the round has one */
export function roundLogDir(): string | null {
  return currentDir;
}

/** log categories, same as the original log_* procs. The values end up in the log files */
export enum LogCategory {
  Game = "GAME",
  Attack = "ATTACK",
  Admin = "ADMIN",
  AdminPrivate = "ADMINPRIVATE",
  Access = "ACCESS",
  /** vmstation: every change to a bank account or a department's budget */
  Economy = "ECONOMY",
  Say = "SAY",
  Whisper = "WHISPER",
  Emote = "EMOTE",
  Radio = "RADIO",
  Telecomms = "TELECOMMS",
  Pda = "PDA",
  Ooc = "OOC",
  Mentor = "MENTOR",
  Looc = "LOOC",
  Dsay = "DSAY",
  Prayer = "PRAYER",
  Vote = "VOTE",
  Topic = "TOPIC",
  Mecha = "MECHA",
  /** vmstation: shuttle calls, recalls, launches and moves */
  Shuttle = "SHUTTLE",
  /** log_query_debug() */
  QueryDebug = "SQL",
}

export function log(category: LogCategory, msg: string) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${category}: ${msg}`;
  if (currentFile) fs.appendFile(currentFile, line + "\n", () => {});
  recent.push({ time: Date.now(), category, msg });
  if (recent.length > 5000) recent.shift();
  for (const l of listeners) l(line);
}

/** key_name() as the logs write it: userkey/name, or the name alone for those without a player */
function keyName(a: { name: string; userkey?: string | null } | null): string {
  if (!a) return "*null*";
  return a.userkey ? `${a.userkey}/${a.name}` : a.name;
}
type IndividualLogHook = (user: object, target: object, message: string, reverse: string) => void;
let individualLogHook: IndividualLogHook | null = null;
/** mob/log_message(), set by the individual logs */
export function setIndividualLogHook(fn: IndividualLogHook) {
  individualLogHook = fn;
}
/** log_combat(): "[user] [what_done] [target] with [object] [addition]" in the attack log, and in each mob's own */
export function logCombat(user: { name: string; userkey?: string | null } | null, target: { name: string; userkey?: string | null } | null, whatDone: string, object: { name: string } | string | null = null, addition: string | null = null) {
  const obj = object ? ` with ${typeof object === "string" ? object : object.name}` : "";
  log(LogCategory.Attack, `${keyName(user)} ${whatDone} ${keyName(target)}${obj}${addition ? ` ${addition}` : ""}`);
  if (!user || !target) return;
  const health = (target as { health?: unknown }).health;
  const hp = typeof health === "number" && (target as { isType?(t: string): boolean }).isType?.("/mob/living") ? ` (NEWHP: ${health}) ` : "";
  const postfix = `${obj}${addition ? ` ${addition}` : ""}${hp}`;
  individualLogHook?.(user, target, `has ${whatDone} ${keyName(target)}${postfix}`, `has been ${whatDone} by ${keyName(user)}${postfix}`);
}

/** The last few thousand log lines kept in memory for the admin log viewer */
export const recent: { time: number; category: string; msg: string }[] = [];

export function onLog(fn: (line: string) => void) {
  listeners.push(fn);
}

export function info(msg: string) {
  console.log(`\x1b[36m[vmstation]\x1b[0m ${msg}`);
}
export function warn(msg: string) {
  console.warn(`\x1b[33m[warn]\x1b[0m ${msg}`);
}
