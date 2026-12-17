// Tiny logger. Writes to console and to logs/<round>/game.log like the original server did
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { ROOT, settings } from "./config";

/** data/logs/: every round's log folder */
export const LOG_DIR = path.join(ROOT, "logs");
let currentFile: string | null = null;
let currentDir: string | null = null;
const listeners: ((line: string) => void)[] = [];
/** The file the lines carrying players' network addresses go to: read with BAN rights, where game.log needs only ADMIN */
export const ADDRESS_LOG = "address.log";
/** How much this round has written to its folder through log(), against LOG_ROUND_MAX_MB */
let roundBytes = 0;
let roundCapped = false;
/** Day folders older than this are compressed in place */
const COMPRESS_AFTER_DAYS = 2;
const DAY_DIR = /^\d{4}-\d\d-\d\d$/;
const ROUND_DIR = /^round-(\d+)$/;

export function setRoundLog(roundId: number) {
  const day = new Date().toISOString().slice(0, 10);
  const dir = path.join(LOG_DIR, day, `round-${roundId}`);
  fs.mkdirSync(dir, { recursive: true });
  currentDir = dir;
  currentFile = path.join(dir, "game.log");
  roundBytes = 0;
  roundCapped = false;
  try {
    tidyLogs();
  } catch (err) {
    warn(`tidying the old logs failed: ${(err as Error).message}`);
  }
}

/**
 * The old rounds' folders: those past DB_RETENTION_DAYS or DB_RETENTION_ROUNDS are deleted (0 keeps them for good),
 * and the files of those older than a couple of days are gzipped where they lie. Returns what it deleted and compressed
 */
export function tidyLogs(root = LOG_DIR, now = Date.now(), retentionDays = settings.database.retentionDays, retentionRounds = settings.database.retentionRounds): { deleted: string[]; compressed: string[] } {
  const done = { deleted: [] as string[], compressed: [] as string[] };
  if (!fs.existsSync(root)) return done;
  if (retentionRounds > 0) done.deleted.push(...dropOldRounds(root, retentionRounds));
  for (const day of fs.readdirSync(root)) {
    if (!DAY_DIR.test(day)) continue;
    const age = (now - Date.parse(`${day}T00:00:00Z`)) / 86_400_000;
    const dir = path.join(root, day);
    if (retentionDays > 0 && age > retentionDays + 1) {
      fs.rmSync(dir, { recursive: true, force: true });
      done.deleted.push(day);
    } else if (age > COMPRESS_AFTER_DAYS) {
      const walk = (d: string) => {
        for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
          const full = path.join(d, ent.name);
          if (ent.isDirectory()) walk(full);
          else if (ent.isFile() && /\.(log|html?|txt|json)$/i.test(ent.name)) {
            fs.writeFileSync(`${full}.gz`, zlib.gzipSync(fs.readFileSync(full)), { mode: 0o640 });
            fs.rmSync(full);
            done.compressed.push(path.relative(root, full));
          }
        }
      };
      walk(dir);
    }
  }
  return done;
}

/** Deletes all but the newest rounds' folders, and the days left empty. The round being played counts as one */
function dropOldRounds(root: string, keep: number): string[] {
  const rounds = fs.readdirSync(root).filter((day) => DAY_DIR.test(day)).flatMap((day) =>
    fs.readdirSync(path.join(root, day)).filter((dir) => ROUND_DIR.test(dir)).map((dir) => ({ day, dir, id: Number(ROUND_DIR.exec(dir)![1]) })));
  rounds.sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id);
  const dropped: string[] = [];
  for (const { day, dir } of rounds.slice(keep)) {
    const full = path.join(root, day, dir);
    if (full === currentDir) continue;
    fs.rmSync(full, { recursive: true, force: true });
    dropped.push(path.join(day, dir));
    if (!fs.readdirSync(path.join(root, day)).length) fs.rmdirSync(path.join(root, day));
  }
  return dropped;
}

/** A log file's text, whether or not it has been compressed since */
export function readLogFile(file: string): string {
  if (file.endsWith(".gz")) return zlib.gunzipSync(fs.readFileSync(file)).toString("utf8");
  if (!fs.existsSync(file) && fs.existsSync(`${file}.gz`)) return zlib.gunzipSync(fs.readFileSync(`${file}.gz`)).toString("utf8");
  return fs.readFileSync(file, "utf8");
}

/**
 * What players type reaches the logs and the console: a line break would start a forged log line, and an escape
 * sequence would drive the terminal of whoever is attached. A line break is written as \n; the other control
 * characters are dropped
 */
export function plainLine(msg: string): string {
  return String(msg).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => (c === "\n" ? "\\n" : c === "\t" ? " " : ""));
}

/** Append to a file of this round's folder, until the round has written LOG_ROUND_MAX_MB */
function writeRound(file: string, line: string) {
  if (roundCapped) return;
  roundBytes += line.length + 1;
  const cap = settings.logs.roundMaxMb * 1024 * 1024;
  if (cap > 0 && roundBytes > cap) {
    roundCapped = true;
    fs.appendFile(file, `[${new Date().toISOString().slice(11, 19)}] GAME: this round's log has reached ${settings.logs.roundMaxMb} MB and is closed (VMSTATION_LOG_ROUND_MAX_MB)\n`, () => {});
    warn(`this round's log has reached ${settings.logs.roundMaxMb} MB: nothing more is written to it`);
    return;
  }
  fs.appendFile(file, line + "\n", () => {});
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
  msg = plainLine(msg);
  const line = `[${new Date().toISOString().slice(11, 19)}] ${category}: ${msg}`;
  if (currentFile) writeRound(currentFile, line);
  recent.push({ time: Date.now(), category, msg });
  if (recent.length > 5000) recent.shift();
  for (const l of listeners) l(line);
}

/**
 * A log line about a player's network address. The line goes to the log without the address; the address goes with
 * it to address.log, which only those who may ban can open (the round logs are open to every rank with ADMIN)
 */
export function logAddress(category: LogCategory, msg: string, address: string) {
  log(category, msg);
  if (!currentDir || !address) return;
  writeRound(path.join(currentDir, ADDRESS_LOG), `[${new Date().toISOString().slice(11, 19)}] ${category}: ${plainLine(msg)} (${plainLine(address)})`);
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
  console.log(`\x1b[36m[vmstation]\x1b[0m ${plainLine(msg)}`);
}
export function warn(msg: string) {
  console.warn(`\x1b[33m[warn]\x1b[0m ${plainLine(msg)}`);
}
