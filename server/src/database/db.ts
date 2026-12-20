// The database. MariaDB via mysql2. Schema is in server/database/schema.sql
// if the db is turned off in settings everything still works, it just forgets stuff on reboot
// (prefs get saved to json files in server/data/runtime so your character survives at least)
import mysql from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { secret, settings, DATA } from "../config";
import { ipGroup } from "../net/client_ip";
import { info, warn } from "../log";
import { readJson } from "../util/json";
import { setTimeout as sleep } from "node:timers/promises";

type Row = Record<string, any>;

export interface BanRow {
  id: number;
  kind: "server" | "role" | "cluwne";
  /** "Server" for a server ban, else the job or role */
  role: string | null;
  reason: string;
  userkey: string | null;
  /** The banned player's Discord ID: bans follow the Discord account, whatever its key */
  discordId?: string | null;
  ip: string | null;
  computerid?: string | null;
  aUserkey: string;
  aIp?: string | null;
  aComputerid?: string | null;
  bantime: number;
  expires: number; // 0 = never
  roundId: number;
  appliesToAdmins?: boolean;
  who?: string | null;
  adminwho?: string | null;
  edits?: string | null;
  unbannedTime?: number | null;
  unbannedUserkey?: string | null;
  unbannedIp?: string | null;
  unbannedComputerid?: string | null;
  unbannedRoundId?: number | null;
}

/** A row of the round table, for the web admin panel */
export interface PastRound {
  id: number;
  started: string | null;
  ended: string | null;
  mode: string | null;
  result: string | null;
  map: string | null;
  station: string | null;
}

/** What the database kept of one round */
export interface RoundRecords {
  adminLog: { datetime: string; admin: string; operation: string; target: string; log: string }[];
  deaths: { time: string; name: string; job: string; area: string; userkey: string; lastAttacker: string; lastWords: string }[];
  connections: number;
}

/** The unban panel's search: null fields match anything */
export interface BanSearch {
  userkey: string | null;
  aUserkey: string | null;
  ip: string | null;
  computerid: string | null;
}

/** What an edit_ban() sets */
export interface BanEdit {
  /** Minutes from the ban time, or null for permanent */
  durationMinutes: number | null;
  reason: string;
  appliesToAdmins: boolean;
  userkey: string | null;
  ip: string | null;
  computerid: string | null;
  changeMessage: string;
}

/** The messages table's type column */
export enum MessageType {
  Memo = "memo",
  Message = "message",
  MessageSent = "message sent",
  Note = "note",
  Watchlist = "watchlist entry",
}

/** A note's severity, lowercase as stored */
export enum NoteSeverity {
  High = "high",
  Medium = "medium",
  Minor = "minor",
  None = "none",
}

/** A row of the messages table. Times are SQLtime() strings, "YYYY-MM-DD HH:MM:SS" */
export interface MessageRow {
  id: number;
  type: MessageType;
  targetuserkey: string;
  adminuserkey: string;
  text: string;
  timestamp: string;
  server: string | null;
  roundId: number;
  secret: boolean;
  expireTimestamp: string | null;
  severity: NoteSeverity | null;
  lasteditor: string | null;
  edits: string | null;
  deleted: boolean;
  deletedUserkey: string | null;
}

export type NewMessage = Pick<MessageRow, "type" | "targetuserkey" | "adminuserkey" | "text" | "timestamp" | "server" | "roundId" | "secret" | "expireTimestamp" | "severity">;

/** One update to a message; editText is appended to its edit log */
export interface MessageChange {
  text?: string;
  expireTimestamp?: string | null;
  severity?: NoteSeverity;
  toggleSecret?: boolean;
  type?: MessageType;
  deletedUserkey?: string;
  lasteditor?: string;
  editText?: string;
}

/** SQLtime(): a date as "YYYY-MM-DD HH:MM:SS" in server time */
export function sqlTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** A "YYYY-MM-DD HH:MM:SS" server time as a timestamp, NaN if it isn't one */
function parseSqlTime(t: unknown): number {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?: (\d{1,2}):(\d{1,2}):(\d{1,2}))?$/.exec(String(t ?? "").trim());
  if (!m) return NaN;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)).getTime();
}

/** An admin_ranks row */
export interface AdminRankRow {
  rank: string;
  flags: number;
  exclude_flags: number;
  can_edit_flags: number;
}
/** The Permissions Panel's Log tab row */
export interface AdminLogRow {
  datetime: string;
  round_id: number;
  admin_key: string;
  operation: string;
  target: string;
  log: string;
}

/** POLLTYPE_*: the poll_question polltype column */
export enum PollType {
  Option = "OPTION",
  Text = "TEXT",
  Rating = "NUMVAL",
  Multi = "MULTICHOICE",
  Irv = "IRV",
}
/** The intervals save_poll_data() puts into NOW() + INTERVAL */
export const POLL_INTERVALS: readonly string[] = ["SECOND", "MINUTE", "HOUR", "DAY", "WEEK", "MONTH", "YEAR"];

/** load_poll_data()'s poll row */
export interface PollQuestionRow {
  id: number;
  polltype: PollType;
  starttime: string;
  endtime: string;
  question: string;
  subtitle: string | null;
  adminonly: number;
  multiplechoiceoptions: number | null;
  dontshow: number;
  allow_revoting: number;
  votes: number;
  creator: string;
  future: number;
  minimum_playtime: number;
}
/** load_poll_data()'s option row */
export interface PollOptionRow {
  id: number;
  pollid: number;
  text: string;
  minval: number | null;
  maxval: number | null;
  descmin: string | null;
  descmid: string | null;
  descmax: string | null;
  default_percentage_calc: number;
}
/** What save_poll_data() writes; duration is a number with an interval or an end datetime without */
export interface PollQuestionSave {
  id: number | null;
  polltype: PollType;
  start: string | null;
  duration: number | string | null;
  interval: string | null;
  question: string;
  subtitle: string | null;
  adminonly: number;
  multiplechoiceoptions: number | null;
  createdbyUserkey: string;
  createdbyIp: string | null;
  dontshow: number;
  allowRevoting: number;
  minimumPlaytime: number;
}
export interface PollOptionSave {
  id: number | null;
  pollid: number;
  text: string;
  defaultPercentageCalc: number;
  rating?: { minval: number | null; maxval: number | null; descmin: string | null; descmid: string | null; descmax: string | null };
}
export interface PollVoteSave {
  id: number | null;
  pollid: number | null;
  optionid: number | null;
  userkey: string;
  ip: string;
  adminrank: string;
  rating: number | null;
}
interface MemPollQuestion {
  id: number;
  polltype: PollType;
  created: number;
  starttime: number;
  endtime: number;
  question: string;
  subtitle: string | null;
  adminonly: number;
  multiplechoiceoptions: number | null;
  createdby_userkey: string;
  createdby_ip: string | null;
  dontshow: number;
  allow_revoting: number;
  minimum_playtime: number;
  deleted: number;
}
interface MemPollVote {
  id: number;
  datetime: number;
  pollid: number | null;
  optionid: number | null;
  userkey: string;
  ip: string;
  adminrank: string;
  rating: number | null;
  deleted: number;
}
interface MemPollReply {
  id: number;
  datetime: number;
  pollid: number | null;
  userkey: string;
  ip: string;
  replytext: string;
  adminrank: string;
  deleted: number;
}

const RUNTIME = path.join(DATA, "runtime");
/** Error codes from a connection that failed or dropped, not from the query: worth one more try */
const TRANSIENT_DB_ERRORS: ReadonlySet<string> = new Set(["ETIMEDOUT", "ECONNRESET", "PROTOCOL_CONNECTION_LOST", "EPIPE"]);

/** Memory files written before the ckey to userkey rename: their field names and the new ones */
const LEGACY_FIELDS: Readonly<Record<string, string>> = {
  ckey: "userkey", aCkey: "aUserkey", unbannedCkey: "unbannedUserkey", deletedCkey: "deletedUserkey",
  adminckey: "adminuserkey", targetckey: "targetuserkey", createdby_ckey: "createdby_userkey",
};
function renameLegacyKeys(v: any): any {
  if (Array.isArray(v)) return v.map(renameLegacyKeys);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [Object.hasOwn(LEGACY_FIELDS, k) ? LEGACY_FIELDS[k] : k, renameLegacyKeys(x)]));
}

/**
 * A query whose answer decides who gets in, or what is written over, failed. query() reads a failure as "no rows",
 * which there would mean no ban, no such player or no saved character: these callers refuse instead of guessing
 */
export class DatabaseUnavailable extends Error {
  constructor() {
    super("the database is not answering");
  }
}
/** loadPrefs()'s answer when the saved preferences are there but can't be read: nothing may be saved over them */
export const PREFS_UNREADABLE = Symbol("preferences unreadable");

class Database {
  pool: mysql.Pool | null = null;
  /** Memory fallbacks when the db is off */
  private memBans: BanRow[] = [];
  private memPlaytime = new Map<string, Map<string, number>>();
  private memPolls: MemPollQuestion[] = [];
  private memPollOptions: (PollOptionRow & { deleted: number })[] = [];
  private memVotes: MemPollVote[] = [];
  private memTextReplies: MemPollReply[] = [];
  private memAdmins = new Map<string, string>();
  private memAdminRanks = new Map<string, AdminRankRow>();
  private memAdminLog: { id: number; datetime: string; round_id: number; adminuserkey: string; adminip: string; operation: string; target: string; log: string }[] = [];
  private memBooks: any[] = [];
  private memNotes: MessageRow[] = [];
  private memPlayers = new Map<string, string>();
  private memPlayerIps = new Map<string, string>();
  private memPlayerDiscord = new Map<string, string>();
  private memPlayerFlags = new Map<string, number>();
  private memRound = 0;
  private nextBanId = 1;

  get enabled() {
    return !!this.pool;
  }

  t(name: string) {
    return `\`${settings.database.prefix}${name}\``;
  }

  /** How long a boot waits for an enabled database before giving up, so the service manager starts it again */
  connectAttempts = 12;
  connectRetryMs = 5000;

  async init() {
    fs.mkdirSync(path.join(RUNTIME, "prefs"), { recursive: true });
    this.loadMemory();
    if (!settings.database.enabled) {
      info("database is disabled in settings; using JSON file storage");
      return;
    }
    // An enabled database is never swapped for the file store at boot: it has none of the bans, and hands out
    // userkeys the database gave to other accounts. Wait for it, then stop and let the service manager try again
    for (let attempt = 1; !(await this.connect()); attempt++) {
      if (attempt >= this.connectAttempts) throw new Error(`couldn't connect to the database (${this.errorMsg}) after ${this.connectAttempts} tries; not starting on the file store`);
      warn(`couldn't connect to the database (${this.errorMsg}), trying again in ${this.connectRetryMs / 1000}s (${attempt}/${this.connectAttempts})`);
      await sleep(this.connectRetryMs);
    }
  }

  /** SSdbcore.failed_connections */
  failedConnections = 0;
  private lastError = "";

  /** SSdbcore.ErrorMsg() */
  get errorMsg() {
    return this.lastError;
  }

  /** SSdbcore.Connect(): true when connected */
  async connect(): Promise<boolean> {
    if (this.pool) return true;
    if (!settings.database.enabled) return false;
    const pool = mysql.createPool({
      host: settings.database.host,
      port: settings.database.port,
      user: settings.database.user,
      password: secret("databasePassword"),
      database: settings.database.database,
      connectionLimit: 10,
      charset: "utf8mb4",
    });
    try {
      await pool.query("SELECT 1");
    } catch (e) {
      this.lastError = (e as Error).message;
      this.failedConnections++;
      void pool.end().catch(() => {});
      return false;
    }
    this.pool = pool;
    info(`connected to mariadb at ${settings.database.host}:${settings.database.port}/${settings.database.database}`);
    return true;
  }

  /** SSdbcore.Disconnect() */
  async disconnect() {
    const pool = this.pool;
    this.pool = null;
    await pool?.end().catch(() => {});
  }

  /**
   * pool.query(), tried once more when the connection, not the query, failed. A query started while the map loads
   * opens its connection, the load then holds the event loop past mysql2's connect timeout, and the timeout fires
   * before the finished connect is seen: every bookcase filled at roundstart logged "connect ETIMEDOUT". The second
   * try runs with the loop free
   */
  private async send(sql: string, params: unknown[]) {
    const pool = this.pool!;
    try {
      return await pool.query(sql, params);
    } catch (e) {
      if (!TRANSIENT_DB_ERRORS.has((e as { code?: string }).code ?? "") || this.pool !== pool) throw e;
      return await pool.query(sql, params);
    }
  }

  async query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.pool) return [];
    try {
      const [rows] = await this.send(sql, params);
      return rows as T[];
    } catch (e) {
      warn(`sql error: ${(e as Error).message} in ${sql.slice(0, 120)}`);
      return [];
    }
  }

  async exec(sql: string, params: unknown[] = []): Promise<number> {
    if (!this.pool) return 0;
    try {
      const [res] = await this.send(sql, params);
      return (res as mysql.ResultSetHeader).insertId ?? 0;
    } catch (e) {
      warn(`sql error: ${(e as Error).message} in ${sql.slice(0, 120)}`);
      return 0;
    }
  }

  // ---- memory mode persistence (bans + playtime in a json so testing survives reboots) ----
  private memFile() {
    return path.join(RUNTIME, "memory-db.json");
  }
  private loadMemory() {
    try {
      const d = renameLegacyKeys(readJson(this.memFile()));
      this.memBans = d.bans ?? [];
      this.nextBanId = d.nextBanId ?? 1;
      this.memRound = d.round ?? 0;
      this.memPolls = d.polls ?? [];
      this.memPollOptions = d.pollOptions ?? [];
      this.memVotes = d.votes ?? [];
      this.memTextReplies = d.pollReplies ?? [];
      this.memAdmins = new Map(Object.entries(d.admins ?? {}));
      this.memAdminRanks = new Map(Object.entries(d.adminRanks ?? {}));
      this.memAdminLog = d.adminLog ?? [];
      // the earlier OPTION-only polls kept their options inside the poll and their votes without ids or the vote columns
      for (const q of this.memPolls as (MemPollQuestion & { options?: { id: number; text: string }[] })[]) {
        q.starttime ??= q.created ?? 0;
        q.adminonly ??= 0;
        q.dontshow ??= 0;
        q.allow_revoting ??= 0;
        q.subtitle ??= null;
        q.multiplechoiceoptions ??= null;
        q.createdby_ip ??= null;
        q.deleted = q.deleted ? 1 : 0;
        if (!q.options) continue;
        for (const o of q.options) {
          const id = this.nextMemId(this.memPollOptions);
          this.memPollOptions.push({ id, pollid: q.id, text: o.text, minval: null, maxval: null, descmin: null, descmid: null, descmax: null, default_percentage_calc: 1, deleted: 0 });
          for (const v of this.memVotes) if (v.pollid === q.id && v.optionid === o.id && !v.id) v.optionid = -id;
        }
        delete q.options;
      }
      for (const v of this.memVotes) {
        if (v.optionid !== null && v.optionid < 0) v.optionid = -v.optionid;
        v.id ||= this.nextMemId(this.memVotes);
        v.deleted ??= 0;
        v.ip ??= "";
        v.adminrank ??= "Player";
        v.rating ??= null;
        v.datetime ??= 0;
      }
      this.memBooks = d.books ?? [];
      this.memNotes = (d.notes ?? []).map((r: Partial<MessageRow> & { timestamp: string | number; round_id?: number }) => ({
        server: null,
        secret: false,
        expireTimestamp: null,
        severity: null,
        lasteditor: null,
        edits: null,
        deleted: false,
        deletedUserkey: null,
        ...r,
        roundId: r.roundId ?? r.round_id ?? 0,
        timestamp: typeof r.timestamp === "number" ? sqlTime(new Date(r.timestamp)) : r.timestamp,
      }));
      this.memPlayers = new Map(Object.entries(d.players ?? {}));
      this.memPlayerIps = new Map(Object.entries(d.playerIps ?? {}));
      this.memPlayerDiscord = new Map(Object.entries(d.playerDiscord ?? {}));
      this.memPlayerFlags = new Map(Object.entries(d.playerFlags ?? {}));
      for (const [userkey, jobs] of Object.entries(d.playtime ?? {})) this.memPlaytime.set(userkey, new Map(Object.entries(jobs as Record<string, number>)));
    } catch {
      // No file yet, fresh start
    }
  }
  saveMemory() {
    if (this.pool) return;
    const playtime: Record<string, Record<string, number>> = {};
    for (const [k, m] of this.memPlaytime) playtime[k] = Object.fromEntries(m);
    fs.writeFileSync(this.memFile(), JSON.stringify({ bans: this.memBans, nextBanId: this.nextBanId, round: this.memRound, playtime, polls: this.memPolls, pollOptions: this.memPollOptions, votes: this.memVotes, pollReplies: this.memTextReplies, admins: Object.fromEntries(this.memAdmins), adminRanks: Object.fromEntries(this.memAdminRanks), adminLog: this.memAdminLog, books: this.memBooks, notes: this.memNotes, players: Object.fromEntries(this.memPlayers), playerIps: Object.fromEntries(this.memPlayerIps), playerDiscord: Object.fromEntries(this.memPlayerDiscord), playerFlags: Object.fromEntries(this.memPlayerFlags) }, null, 1));
  }

  // ---- rounds ----
  async newRound(): Promise<number> {
    if (!this.pool) {
      this.memRound++;
      this.saveMemory();
      return this.memRound;
    }
    return this.exec(`INSERT INTO ${this.t("round")} (initialize_datetime, start_datetime, server_name) VALUES (NOW(), NOW(), ?)`, [settings.server.name]);
  }

  async endRound(id: number) {
    await this.exec(`UPDATE ${this.t("round")} SET end_datetime = NOW() WHERE id = ?`, [id]);
  }

  /** The web admin panel's round list: the newest rounds the round table has, empty without a database */
  async pastRounds(take: number): Promise<PastRound[]> {
    if (!this.pool) return [];
    const rows = await this.tryQuery<Row>(
      `SELECT id, DATE_FORMAT(start_datetime, '%Y-%m-%d %H:%i:%s') AS started, DATE_FORMAT(end_datetime, '%Y-%m-%d %H:%i:%s') AS ended, game_mode, game_mode_result, end_state, map_name, station_name FROM ${this.t("round")} ORDER BY id DESC LIMIT ?`,
      [take],
    );
    return (rows ?? []).map((r) => ({ id: Number(r.id), started: r.started ?? null, ended: r.ended ?? null, mode: r.game_mode ?? null, result: r.game_mode_result ?? r.end_state ?? null, map: r.map_name ?? null, station: r.station_name ?? null }));
  }

  /** The web admin panel's round records: what the database kept of one round */
  async roundRecords(roundId: number): Promise<RoundRecords> {
    if (!this.pool) {
      return { adminLog: this.memAdminLog.filter((r) => r.round_id === roundId).map((r) => ({ datetime: r.datetime, admin: this.memPlayers.get(r.adminuserkey) ?? r.adminuserkey, operation: r.operation, target: r.target, log: r.log })), deaths: [], connections: 0 };
    }
    const adminLog = await this.tryQuery<Row>(`SELECT DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS datetime, adminuserkey AS admin, operation, target, log FROM ${this.t("admin_log")} WHERE round_id = ? ORDER BY datetime`, [roundId]);
    const deaths = await this.tryQuery<Row>(`SELECT DATE_FORMAT(tod, '%H:%i:%s') AS time, name, job, pod AS area, byondkey AS userkey, lakey AS lastAttacker, last_words AS lastWords FROM ${this.t("death")} WHERE round_id = ? ORDER BY tod`, [roundId]);
    const conns = await this.tryQuery<Row>(`SELECT COUNT(DISTINCT userkey) AS n FROM ${this.t("connection_log")} WHERE round_id = ?`, [roundId]);
    return { adminLog: (adminLog ?? []) as RoundRecords["adminLog"], deaths: (deaths ?? []) as RoundRecords["deaths"], connections: Number(conns?.[0]?.n ?? 0) };
  }

  // ---- players ----
  async userkeyForDiscord(discordId: string, wanted: string, displayName = wanted): Promise<string> {
    if (!this.pool) {
      // A dev login's id is its key
      if (discordId.startsWith("dev:")) return wanted;
      // The file store keeps the same promise the database does: one Discord account to a userkey. Two usernames
      // that boil down to the same key (b.ob and bob_) are not the same player
      for (const [userkey, id] of this.memPlayerDiscord) if (id === discordId) return userkey;
      let userkey = wanted;
      for (let i = 2; this.memPlayerDiscord.has(userkey); i++) userkey = `${wanted}${i}`;
      this.memPlayerDiscord.set(userkey, discordId);
      this.memPlayers.set(userkey, displayName);
      this.saveMemory();
      return userkey;
    }
    // The key is only handed out once the row that says it is this account's has been read back: a lookup that
    // failed is not "nobody has it", and another first sign-in may take the same key between the look and the
    // INSERT (both keys are unique, so that INSERT fails and the next look finds whose it is)
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await this.mustQuery(`SELECT userkey FROM ${this.t("player")} WHERE discord_id = ?`, [discordId]);
      if (existing[0]) return existing[0].userkey;
      // userkey taken by someone else? Stick numbers on it until its free
      let userkey = wanted;
      for (let i = 2; (await this.mustQuery(`SELECT 1 FROM ${this.t("player")} WHERE userkey = ?`, [userkey])).length; i++) userkey = `${wanted}${i}`;
      await this.tryExec(`INSERT INTO ${this.t("player")} (userkey, discord_id, display_name, firstseen, lastseen) VALUES (?, ?, ?, NOW(), NOW())`, [userkey, discordId, displayName]);
    }
    throw new DatabaseUnavailable();
  }

  async touchPlayer(userkey: string, discordId: string, name: string, ip: string, rank: string | null, roundId: number) {
    if (!this.pool) {
      this.memPlayers.set(userkey, name);
      this.memPlayerIps.set(userkey, ip);
      this.memPlayerDiscord.set(userkey, discordId);
      this.saveMemory();
      return;
    }
    await this.exec(
      `INSERT INTO ${this.t("player")} (userkey, discord_id, display_name, firstseen, firstseen_round_id, lastseen, lastseen_round_id, ip, lastadminrank)
       VALUES (?, ?, ?, NOW(), ?, NOW(), ?, ?, ?)
       ON DUPLICATE KEY UPDATE lastseen = NOW(), lastseen_round_id = VALUES(lastseen_round_id), ip = VALUES(ip), display_name = VALUES(display_name), lastadminrank = VALUES(lastadminrank)`,
      [userkey, discordId, name, roundId, roundId, ip, rank ?? "Player"],
    );
    await this.exec(`INSERT INTO ${this.t("connection_log")} (datetime, round_id, userkey, ip) VALUES (NOW(), ?, ?, ?)`, [roundId, userkey, ip]);
  }

  /** client.player_join_date: when the userkey was first seen */
  async playerJoinDate(userkey: string): Promise<string | null> {
    if (!this.pool) return null;
    const r = await this.query(`SELECT DATE(firstseen) AS d FROM ${this.t("player")} WHERE userkey = ?`, [userkey]);
    return r[0]?.d ? String(r[0].d instanceof Date ? r[0].d.toISOString().slice(0, 10) : r[0].d) : null;
  }

  /** client.player_age: the days since the userkey was first seen, -1 if it never connected before, null without a database */
  async playerAge(userkey: string): Promise<number | null> {
    if (!this.pool) return null;
    // Signing in with Discord adds the player before they first connect, so a connection on record is what says
    // they have been here (lastseen_round_id is 0 both before the first connection and in the first lobby)
    if (!(await this.connectedBefore(userkey))) return -1;
    const r = await this.query(`SELECT DATEDIFF(NOW(), firstseen) AS days FROM ${this.t("player")} WHERE userkey = ?`, [userkey]);
    return r[0] ? Number(r[0].days) : -1;
  }

  /** client.related_accounts_ip: the other userkeys that have connected from this address */
  async relatedAccountsIp(userkey: string, ip: string): Promise<string[]> {
    if (!ip) return [];
    if (!this.pool) return [...this.memPlayerIps].filter(([k, theirs]) => theirs === ip && k !== userkey).map(([k]) => k);
    const r = await this.query(`SELECT DISTINCT userkey FROM ${this.t("connection_log")} WHERE ip = ? AND userkey != ?`, [ip, userkey]);
    return r.map((x) => String(x.userkey));
  }

  /** What getipintel.net said of an address the last time it was asked (admin/ipintel.ts) */
  async ipIntel(ip: string): Promise<{ intel: number; at: number } | null> {
    if (!this.pool) return null;
    const r = await this.query(`SELECT intel, TIMESTAMPDIFF(SECOND, date, NOW()) AS age FROM ${this.t("ipintel")} WHERE ip = ?`, [ip]);
    return r.length ? { intel: Number(r[0].intel), at: Date.now() - Number(r[0].age) * 1000 } : null;
  }
  async saveIpIntel(ip: string, intel: number): Promise<void> {
    if (this.pool) await this.exec(`INSERT INTO ${this.t("ipintel")} (ip, intel) VALUES (?, ?) ON DUPLICATE KEY UPDATE intel = VALUES(intel), date = NOW()`, [ip, intel]);
  }

  /** The saved preferences, null for a player with none, or PREFS_UNREADABLE when they are there but can't be read */
  async loadPrefs(userkey: string): Promise<Record<string, unknown> | null | typeof PREFS_UNREADABLE> {
    if (this.pool) {
      const r = await this.tryQuery(`SELECT preferences FROM ${this.t("player")} WHERE userkey = ?`, [userkey]);
      if (!r) return PREFS_UNREADABLE;
      if (!r[0]?.preferences) return null;
      try {
        return JSON.parse(r[0].preferences);
      } catch {
        warn(`the saved preferences of ${userkey} are not valid JSON`);
        return PREFS_UNREADABLE;
      }
    }
    const file = path.join(RUNTIME, "prefs", `${userkey}.json`);
    if (!fs.existsSync(file)) return null;
    try {
      return readJson(file);
    } catch (e) {
      warn(`the saved preferences of ${userkey} can't be read: ${(e as Error).message}`);
      return PREFS_UNREADABLE;
    }
  }

  async savePrefs(userkey: string, prefs: unknown) {
    const json = JSON.stringify(prefs);
    if (this.pool) {
      await this.exec(`UPDATE ${this.t("player")} SET preferences = ? WHERE userkey = ?`, [json, userkey]);
      return;
    }
    fs.writeFileSync(path.join(RUNTIME, "prefs", `${userkey}.json`), JSON.stringify(prefs, null, 1));
  }

  // ---- playtime ----
  /** Adds minutes to a job (and the Living/Ghost totals). this is what the original forgot to actually do */
  async addPlaytime(userkey: string, job: string, minutes: number) {
    if (!this.pool) {
      const m = this.memPlaytime.get(userkey) ?? new Map<string, number>();
      m.set(job, (m.get(job) ?? 0) + minutes);
      this.memPlaytime.set(userkey, m);
      return;
    }
    await this.exec(`INSERT INTO ${this.t("role_time")} (userkey, job, minutes) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE minutes = minutes + VALUES(minutes)`, [userkey, job, minutes]);
  }

  async playtime(userkey: string): Promise<Record<string, number>> {
    if (!this.pool) return Object.fromEntries(this.memPlaytime.get(userkey) ?? []);
    const rows = await this.query(`SELECT job, minutes FROM ${this.t("role_time")} WHERE userkey = ?`, [userkey]);
    return Object.fromEntries(rows.map((r) => [r.job, Number(r.minutes)]));
  }

  // ---- bans ----
  private rowToBan(r: Row): BanRow {
    const t = (v: unknown) => (v ? new Date(v as string).getTime() : null);
    return {
      id: r.id, kind: r.kind, role: r.role, reason: r.reason, userkey: r.userkey, ip: r.ip, discordId: r.discord_id ?? null, computerid: r.computerid ?? null, aUserkey: r.a_userkey,
      aIp: r.a_ip ?? null, aComputerid: r.a_computerid ?? null,
      bantime: new Date(r.bantime).getTime(), expires: r.expiration_time ? new Date(r.expiration_time).getTime() : 0, roundId: r.round_id,
      appliesToAdmins: !!r.applies_to_admins, who: r.who ?? null, adminwho: r.adminwho ?? null, edits: r.edits ?? null,
      unbannedTime: t(r.unbanned_datetime), unbannedUserkey: r.unbanned_userkey ?? null, unbannedIp: r.unbanned_ip ?? null,
      unbannedComputerid: r.unbanned_computerid ?? null, unbannedRoundId: r.unbanned_round_id ?? null,
    };
  }

  /**
   * The rounds, deaths, statistics, population counts and connections older than DB_RETENTION_DAYS, or from before
   * the newest DB_RETENTION_ROUNDS rounds, are deleted, as the logs are. Bans, notes, playtime, polls, the library and the admin
   * log are never touched
   */
  async pruneOldRounds(): Promise<void> {
    if (!this.pool) return;
    const { retentionDays: days, retentionRounds: rounds } = settings.database;
    const TIME = "'%Y-%m-%d %H:%i:%s'";
    const byDays: string = days > 0 ? (await this.query(`SELECT DATE_FORMAT(NOW() - INTERVAL ? DAY, ${TIME}) AS at`, [days]))[0]?.at ?? "" : "";
    // Up to when the newest round that isn't kept was over
    const byRounds: string = rounds > 0 ? (await this.query(`SELECT DATE_FORMAT(COALESCE(end_datetime, initialize_datetime), ${TIME}) AS at FROM ${this.t("round")} ORDER BY id DESC LIMIT 1 OFFSET ?`, [rounds]))[0]?.at ?? "" : "";
    const before = byDays > byRounds ? byDays : byRounds;
    if (!before) return;
    for (const [table, date] of [["round", "initialize_datetime"], ["death", "tod"], ["feedback", "datetime"], ["legacy_population", "time"], ["connection_log", "datetime"]]) {
      // By its key and not its date, which has no index: a delete that reads the whole table would hold up the round's own rows
      const last = (await this.query(`SELECT MAX(id) AS id FROM ${this.t(table)} WHERE ${date} <= ?`, [before]))[0]?.id;
      if (last) await this.exec(`DELETE FROM ${this.t(table)} WHERE id <= ?`, [last]);
    }
    // Asked again when it's needed, so it doesn't go by rounds: the service answers only so many times a day
    if (byDays) await this.exec(`DELETE FROM ${this.t("ipintel")} WHERE date <= ?`, [byDays]);
  }

  /** The Discord ID behind a userkey, or null for a key never seen */
  async discordIdFor(userkey: string | null): Promise<string | null> {
    if (!userkey) return null;
    if (!this.pool) return this.memPlayerDiscord.get(userkey) ?? null;
    return (await this.query(`SELECT discord_id FROM ${this.t("player")} WHERE userkey = ?`, [userkey]))[0]?.discord_id ?? null;
  }

  /** A ban on this userkey, or on the Discord account behind it */
  private banOn(b: BanRow, userkey: string | null, discordId: string | null) {
    return (!!userkey && b.userkey === userkey) || (!!discordId && b.discordId === discordId);
  }

  /**
   * Whether a ban's address covers a player's: the same IPv4 address, or the same IPv6 /64. A /64 is one customer's
   * network, and they change address inside it at will
   */
  private ipCovers(banIp: string | null | undefined, ip: string | null | undefined) {
    return !!banIp && !!ip && ipGroup(banIp) === ipGroup(ip);
  }

  /** A ban still in force: not lifted and not expired */
  private banActive(b: BanRow, now = Date.now()) {
    return !b.unbannedTime && (!b.expires || b.expires > now);
  }

  /** is_banned_from_with_details(): the bans in force on a userkey, IP or CID for one role, newest first */
  async bansMatching(userkey: string | null, ip: string | null, computerid: string | null, role: string, knownDiscordId?: string): Promise<BanRow[]> {
    const discordId = knownDiscordId ?? (await this.discordIdFor(userkey));
    if (!this.pool) {
      return this.memBans
        .filter((b) => (b.role ?? (b.kind === "server" ? "Server" : null)) === role && (this.banOn(b, userkey, discordId) || this.ipCovers(b.ip, ip) || (computerid && b.computerid === computerid)) && this.banActive(b))
        .sort((a, b) => b.bantime - a.bantime);
    }
    const rows = await this.mustQuery(
      // an IPv6 player: every IPv6 ban is fetched and matched on its /64 here, as addresses are stored the way they were typed
      `SELECT * FROM ${this.t("ban")} WHERE role = ? AND (userkey = ? OR discord_id = ? OR ip = ? OR computerid = ? OR (? AND ip LIKE '%:%')) AND unbanned_datetime IS NULL AND (expiration_time IS NULL OR expiration_time > NOW()) ORDER BY bantime DESC`,
      [role, userkey, discordId, ip, computerid, !!ip && ip.includes(":")],
    );
    return rows.map((r) => this.rowToBan(r)).filter((b) => this.banOn(b, userkey, discordId) || this.ipCovers(b.ip, ip) || (!!computerid && b.computerid === computerid));
  }

  /** build_ban_cache(): every ban in force on a userkey, with whether it applies to admins */
  async banCacheRows(userkey: string, knownDiscordId?: string): Promise<BanRow[]> {
    const discordId = knownDiscordId ?? (await this.discordIdFor(userkey));
    if (!this.pool) return this.memBans.filter((b) => this.banOn(b, userkey, discordId) && this.banActive(b));
    const rows = await this.query(`SELECT * FROM ${this.t("ban")} WHERE (userkey = ? OR discord_id = ?) AND unbanned_datetime IS NULL AND (expiration_time IS NULL OR expiration_time > NOW())`, [userkey, discordId]);
    return rows.map((r) => this.rowToBan(r));
  }

  /** The roles other than Server a userkey is banned from */
  async bannedRoles(userkey: string): Promise<string[]> {
    return (await this.banCacheRows(userkey)).filter((b) => b.role && b.role.toLowerCase() !== "server").map((b) => b.role!);
  }

  /** COUNT(DISTINCT bantime) of the admin bans an admin has in force */
  async adminBanCount(aUserkey: string): Promise<number> {
    if (!this.pool) return new Set(this.memBans.filter((b) => b.aUserkey === aUserkey && b.appliesToAdmins && this.banActive(b)).map((b) => b.bantime)).size;
    const rows = await this.query(
      `SELECT COUNT(DISTINCT bantime) AS n FROM ${this.t("ban")} WHERE a_userkey = ? AND applies_to_admins = 1 AND unbanned_datetime IS NULL AND (expiration_time IS NULL OR expiration_time > NOW())`,
      [aUserkey],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** MassInsert() of the ban rows, all with the same ban time */
  async insertBans(rows: Omit<BanRow, "id" | "bantime">[]): Promise<boolean> {
    const bantime = Date.now();
    for (const b of rows) b.discordId ??= await this.discordIdFor(b.userkey);
    if (!this.pool) {
      for (const b of rows) this.memBans.push({ ...b, id: this.nextBanId++, bantime });
      this.saveMemory();
      return true;
    }
    for (const b of rows) {
      const id = await this.exec(
        `INSERT INTO ${this.t("ban")} (bantime, round_id, kind, role, expiration_time, applies_to_admins, reason, userkey, discord_id, ip, computerid, a_userkey, a_ip, a_computerid, who, adminwho) VALUES (FROM_UNIXTIME(? / 1000), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [bantime, b.roundId, b.kind, b.role, b.expires ? new Date(b.expires) : null, b.appliesToAdmins ? 1 : 0, b.reason, b.userkey, b.discordId ?? null, b.ip, b.computerid ?? null, b.aUserkey, b.aIp ?? null, b.aComputerid ?? null, b.who ?? null, b.adminwho ?? null],
      );
      if (!id) return false;
    }
    return true;
  }

  private banSearchMatches(b: BanRow, s: BanSearch) {
    return (!s.userkey || b.userkey === s.userkey) && (!s.aUserkey || b.aUserkey === s.aUserkey) && (!s.ip || b.ip === s.ip) && (!s.computerid || b.computerid === s.computerid);
  }

  /** The unban panel's count */
  async banSearchCount(s: BanSearch): Promise<number> {
    if (!this.pool) return this.memBans.filter((b) => this.banSearchMatches(b, s)).length;
    const rows = await this.query(
      `SELECT COUNT(id) AS n FROM ${this.t("ban")} WHERE (? IS NULL OR userkey = ?) AND (? IS NULL OR a_userkey = ?) AND (? IS NULL OR ip = ?) AND (? IS NULL OR computerid = ?)`,
      [s.userkey, s.userkey, s.aUserkey, s.aUserkey, s.ip, s.ip, s.computerid, s.computerid],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** The unban panel's page of bans, newest first */
  async banSearch(s: BanSearch, skip: number, take: number): Promise<BanRow[]> {
    if (!this.pool) return this.memBans.filter((b) => this.banSearchMatches(b, s)).sort((a, b) => b.id - a.id).slice(skip, skip + take);
    const rows = await this.query(
      `SELECT * FROM ${this.t("ban")} WHERE (? IS NULL OR userkey = ?) AND (? IS NULL OR a_userkey = ?) AND (? IS NULL OR ip = ?) AND (? IS NULL OR computerid = ?) ORDER BY id DESC LIMIT ?, ?`,
      [s.userkey, s.userkey, s.aUserkey, s.aUserkey, s.ip, s.ip, s.computerid, s.computerid, skip, take],
    );
    return rows.map((r) => this.rowToBan(r));
  }

  async banById(id: number): Promise<BanRow | null> {
    if (!this.pool) return this.memBans.find((b) => b.id === id) ?? null;
    const rows = await this.query(`SELECT * FROM ${this.t("ban")} WHERE id = ?`, [id]);
    return rows.length ? this.rowToBan(rows[0]) : null;
  }

  /** unban(): the ban marked lifted, by whom and when */
  async liftBan(id: number, adminUserkey: string, adminIp: string | null, adminCid: string | null, roundId: number) {
    if (!this.pool) {
      const b = this.memBans.find((x) => x.id === id);
      if (b) Object.assign(b, { unbannedTime: Date.now(), unbannedUserkey: adminUserkey, unbannedIp: adminIp, unbannedComputerid: adminCid, unbannedRoundId: roundId });
      this.saveMemory();
      return;
    }
    await this.exec(`UPDATE ${this.t("ban")} SET unbanned_datetime = NOW(), unbanned_userkey = ?, unbanned_ip = ?, unbanned_computerid = ?, unbanned_round_id = ? WHERE id = ?`, [adminUserkey, adminIp, adminCid, roundId, id]);
  }

  /** edit_ban(): one ban, or with mirroring every ban made at the same time on the same key, IP and CID */
  async editBans(id: number, mirror: { bantime: number; userkey: string | null; ip: string | null; computerid: string | null } | null, e: BanEdit) {
    const discordId = await this.discordIdFor(e.userkey);
    const targets = (b: BanRow) => (mirror ? b.bantime === mirror.bantime && (!mirror.userkey || b.userkey === mirror.userkey) && (!mirror.ip || b.ip === mirror.ip) && (!mirror.computerid || b.computerid === mirror.computerid) : b.id === id);
    if (!this.pool) {
      for (const b of this.memBans.filter(targets)) {
        Object.assign(b, { expires: e.durationMinutes === null ? 0 : b.bantime + e.durationMinutes * 60_000, appliesToAdmins: e.appliesToAdmins, reason: e.reason, userkey: e.userkey, discordId, ip: e.ip, computerid: e.computerid, edits: `${b.edits ?? ""}${e.changeMessage}` });
      }
      this.saveMemory();
      return;
    }
    const where = mirror
      ? `bantime = FROM_UNIXTIME(? / 1000)${mirror.userkey ? " AND userkey = ?" : ""}${mirror.ip ? " AND ip = ?" : ""}${mirror.computerid ? " AND computerid = ?" : ""}`
      : "id = ?";
    const whereArgs = mirror ? [mirror.bantime, ...[mirror.userkey, mirror.ip, mirror.computerid].filter((x) => x)] : [id];
    await this.exec(
      `UPDATE ${this.t("ban")} SET expiration_time = IF(? IS NULL, NULL, bantime + INTERVAL ? MINUTE), applies_to_admins = ?, reason = ?, userkey = ?, discord_id = ?, ip = ?, computerid = ?, edits = CONCAT(IFNULL(edits,''), ?) WHERE ${where}`,
      [e.durationMinutes, e.durationMinutes, e.appliesToAdmins ? 1 : 0, e.reason, e.userkey, discordId, e.ip, e.computerid, e.changeMessage, ...whereArgs],
    );
  }

  /** The player table's key, IP and CID from their last connection */
  async playerLastConnection(userkey: string): Promise<{ key: string; ip: string | null; computerid: string | null } | null> {
    if (!this.pool) {
      const name = this.memPlayers.get(userkey);
      return name === undefined ? null : { key: name, ip: this.memPlayerIps.get(userkey) ?? null, computerid: null };
    }
    const rows = await this.query(`SELECT display_name, ip FROM ${this.t("player")} WHERE userkey = ?`, [userkey]);
    return rows.length ? { key: rows[0].display_name, ip: rows[0].ip || null, computerid: null } : null;
  }

  async activeBans(userkey: string, ip?: string, knownDiscordId?: string): Promise<BanRow[]> {
    const now = Date.now();
    const discordId = knownDiscordId ?? (await this.discordIdFor(userkey));
    if (!this.pool) return this.memBans.filter((b) => (this.banOn(b, userkey, discordId) || (this.ipCovers(b.ip, ip) && b.kind === "server")) && !b.unbannedTime && (!b.expires || b.expires > now));
    const rows = await this.mustQuery(
      `SELECT * FROM ${this.t("ban")} WHERE (userkey = ? OR discord_id = ? OR (? IS NOT NULL AND kind = 'server' AND (ip = ? OR (? AND ip LIKE '%:%')))) AND unbanned_datetime IS NULL AND (expiration_time IS NULL OR expiration_time > NOW())`,
      [userkey, discordId, ip ?? null, ip ?? null, !!ip && ip.includes(":")],
    );
    return rows.map((r) => this.rowToBan(r)).filter((b) => this.banOn(b, userkey, discordId) || (this.ipCovers(b.ip, ip) && b.kind === "server"));
  }

  async allBans(userkey?: string): Promise<BanRow[]> {
    if (!this.pool) return this.memBans.filter((b) => (!userkey || b.userkey === userkey) && !b.unbannedTime);
    const rows = userkey
      ? await this.query(`SELECT * FROM ${this.t("ban")} WHERE userkey = ? AND unbanned_datetime IS NULL ORDER BY id DESC`, [userkey])
      : await this.query(`SELECT * FROM ${this.t("ban")} WHERE unbanned_datetime IS NULL ORDER BY id DESC LIMIT 200`);
    return rows.map((r) => this.rowToBan(r));
  }

  async addBan(b: Omit<BanRow, "id" | "bantime">): Promise<number> {
    b.discordId ??= await this.discordIdFor(b.userkey);
    if (!this.pool) {
      const id = this.nextBanId++;
      this.memBans.push({ ...b, id, bantime: Date.now() });
      this.saveMemory();
      return id;
    }
    return this.exec(
      `INSERT INTO ${this.t("ban")} (bantime, round_id, kind, role, expiration_time, reason, userkey, discord_id, ip, a_userkey) VALUES (NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.roundId, b.kind, b.role, b.expires ? new Date(b.expires) : null, b.reason, b.userkey, b.discordId, b.ip, b.aUserkey],
    );
  }

  async unban(id: number, adminUserkey: string) {
    if (!this.pool) {
      this.memBans = this.memBans.filter((b) => b.id !== id);
      this.saveMemory();
      return;
    }
    await this.exec(`UPDATE ${this.t("ban")} SET unbanned_datetime = NOW(), unbanned_userkey = ? WHERE id = ?`, [adminUserkey, id]);
  }

  // ---- polls (poll_management.dm and new_player/poll.dm's queries) ----
  /** warn_execute(): the result, or null when the query failed */
  private async tryQuery<T = Row>(sql: string, params: unknown[] = []): Promise<T[] | null> {
    if (!this.pool) return null;
    try {
      const [rows] = await this.send(sql, params);
      return rows as T[];
    } catch (e) {
      warn(`sql error: ${(e as Error).message} in ${sql.slice(0, 120)}`);
      return null;
    }
  }
  /** tryQuery() for the answers that decide who gets in: a failure throws DatabaseUnavailable */
  private async mustQuery<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    const rows = await this.tryQuery<T>(sql, params);
    if (!rows) throw new DatabaseUnavailable();
    return rows;
  }
  private async tryExec(sql: string, params: unknown[] = []): Promise<mysql.ResultSetHeader | null> {
    return (await this.tryQuery(sql, params)) as unknown as mysql.ResultSetHeader | null;
  }
  private nextMemId(rows: { id: number }[]) {
    return rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  }
  private memPollVoteCount(q: MemPollQuestion) {
    if (q.polltype === "TEXT") return this.memTextReplies.filter((t) => t.pollid === q.id && !t.deleted).length;
    return new Set(this.memVotes.filter((v) => v.pollid === q.id && !v.deleted).map((v) => v.userkey)).size;
  }

  /** load_poll_data(): every poll not yet ended, with its vote count, author and whether it starts in the future, then their options */
  async loadPolls(): Promise<{ polls: PollQuestionRow[]; options: PollOptionRow[] } | null> {
    if (!this.pool) {
      const now = Date.now();
      const polls = this.memPolls.filter((q) => now < q.endtime && !q.deleted).map((q): PollQuestionRow => ({
        id: q.id, polltype: q.polltype, starttime: sqlTime(new Date(q.starttime)), endtime: sqlTime(new Date(q.endtime)), question: q.question, subtitle: q.subtitle,
        adminonly: q.adminonly, multiplechoiceoptions: q.multiplechoiceoptions, dontshow: q.dontshow, allow_revoting: q.allow_revoting,
        votes: this.memPollVoteCount(q), creator: this.memPlayers.get(q.createdby_userkey) ?? q.createdby_userkey, future: q.starttime > now ? 1 : 0, minimum_playtime: q.minimum_playtime,
      }));
      const ids = new Set(polls.map((q) => q.id));
      // as written, the options are not filtered on deleted
      return { polls, options: this.memPollOptions.filter((o) => ids.has(o.pollid)).map(({ deleted: _deleted, ...o }) => o) };
    }
    const Q = this.t("poll_question");
    const polls = await this.tryQuery<PollQuestionRow>(
      `SELECT id, polltype, DATE_FORMAT(starttime, '%Y-%m-%d %H:%i:%s') AS starttime, DATE_FORMAT(endtime, '%Y-%m-%d %H:%i:%s') AS endtime, question, subtitle, adminonly, multiplechoiceoptions, dontshow, allow_revoting,
      IF(polltype='TEXT', (SELECT COUNT(userkey) FROM ${this.t("poll_textreply")} AS t WHERE t.pollid = q.id AND deleted = 0), (SELECT COUNT(DISTINCT userkey) FROM ${this.t("poll_vote")} AS v WHERE v.pollid = q.id AND deleted = 0)) AS votes,
      IFNULL((SELECT display_name FROM ${this.t("player")} AS p WHERE p.userkey = q.createdby_userkey), createdby_userkey) AS creator, IF(starttime > NOW(), 1, 0) AS future, minimum_playtime
      FROM ${Q} AS q WHERE NOW() < endtime AND deleted = 0`,
    );
    if (!polls) return null;
    if (!polls.length) return { polls, options: [] };
    const options = await this.tryQuery<PollOptionRow>(`SELECT id, text, minval, maxval, descmin, descmid, descmax, default_percentage_calc, pollid FROM ${this.t("poll_option")} WHERE pollid IN (?)`, [polls.map((q) => q.id)]);
    if (!options) return { polls, options: [] };
    return { polls, options };
  }

  /** save_poll_data()'s INSERT ... ON DUPLICATE KEY UPDATE, then the poll's id, start and end times and whether it is a future poll */
  async savePoll(s: PollQuestionSave): Promise<{ id: number; starttime: string; endtime: string; future: number } | null> {
    const interval = s.interval && POLL_INTERVALS.includes(s.interval) ? s.interval : null;
    if (!this.pool) {
      const now = new Date();
      let end: number;
      if (interval) {
        const d = new Date(now);
        const n = Number(s.duration);
        if (!Number.isFinite(n)) return null;
        switch (interval) {
          case "SECOND": d.setSeconds(d.getSeconds() + n); break;
          case "MINUTE": d.setMinutes(d.getMinutes() + n); break;
          case "HOUR": d.setHours(d.getHours() + n); break;
          case "DAY": d.setDate(d.getDate() + n); break;
          case "WEEK": d.setDate(d.getDate() + n * 7); break;
          case "MONTH": d.setMonth(d.getMonth() + n); break;
          case "YEAR": d.setFullYear(d.getFullYear() + n); break;
        }
        end = d.getTime();
      } else end = parseSqlTime(s.duration);
      const start = s.start === null ? null : parseSqlTime(s.start);
      if (Number.isNaN(end) || Number.isNaN(start)) return null;
      let q = s.id === null ? undefined : this.memPolls.find((x) => x.id === s.id);
      if (!q) {
        q = {
          id: s.id ?? this.nextMemId(this.memPolls), polltype: s.polltype, created: now.getTime(), starttime: start ?? now.getTime(), endtime: end, question: s.question, subtitle: s.subtitle,
          adminonly: s.adminonly, multiplechoiceoptions: s.multiplechoiceoptions, createdby_userkey: s.createdbyUserkey, createdby_ip: s.createdbyIp, dontshow: s.dontshow,
          allow_revoting: s.allowRevoting, minimum_playtime: s.minimumPlaytime, deleted: 0,
        };
        this.memPolls.push(q);
      } else {
        // the update sets starttime = :start_datetime, which a NOT NULL column refuses
        if (start === null) return null;
        Object.assign(q, { starttime: start, endtime: end, question: s.question, subtitle: s.subtitle, adminonly: s.adminonly, multiplechoiceoptions: s.multiplechoiceoptions, dontshow: s.dontshow, allow_revoting: s.allowRevoting });
      }
      this.saveMemory();
      return { id: q.id, starttime: sqlTime(new Date(q.starttime)), endtime: sqlTime(new Date(q.endtime)), future: q.starttime > Date.now() ? 1 : 0 };
    }
    const endSql = interval ? `NOW() + INTERVAL ? ${interval}` : "?";
    const res = await this.tryExec(
      `INSERT INTO ${this.t("poll_question")} (id, polltype, created_datetime, starttime, endtime, question, subtitle, adminonly, multiplechoiceoptions, createdby_userkey, createdby_ip, dontshow, allow_revoting, minimum_playtime)
      VALUES (?, ?, NOW(), COALESCE(?, NOW()), ${endSql}, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE starttime = ?, endtime = ${endSql}, question = ?, subtitle = ?, adminonly = ?, multiplechoiceoptions = ?, dontshow = ?, allow_revoting = ?`,
      [s.id, s.polltype, s.start, s.duration, s.question, s.subtitle, s.adminonly, s.multiplechoiceoptions, s.createdbyUserkey, s.createdbyIp, s.dontshow, s.allowRevoting, s.minimumPlaytime,
        s.start, s.duration, s.question, s.subtitle, s.adminonly, s.multiplechoiceoptions, s.dontshow, s.allowRevoting],
    );
    if (!res) return null;
    const id = s.id ?? res.insertId;
    const row = await this.tryQuery<{ starttime: string; endtime: string; future: number }>(
      `SELECT DATE_FORMAT(starttime, '%Y-%m-%d %H:%i:%s') AS starttime, DATE_FORMAT(endtime, '%Y-%m-%d %H:%i:%s') AS endtime, IF(starttime > NOW(), 1, 0) AS future FROM ${this.t("poll_question")} WHERE id = ?`,
      [id],
    );
    if (!row?.[0]) return null;
    return { id, ...row[0] };
  }

  /** save_option(): INSERT ... ON DUPLICATE KEY UPDATE, the rating columns only for rating polls; the option's id */
  async savePollOption(o: PollOptionSave): Promise<number | null> {
    if (!this.pool) {
      let row = o.id === null ? undefined : this.memPollOptions.find((x) => x.id === o.id);
      if (row === undefined) {
        row = { id: o.id ?? this.nextMemId(this.memPollOptions), pollid: o.pollid, text: o.text, minval: null, maxval: null, descmin: null, descmid: null, descmax: null, default_percentage_calc: o.defaultPercentageCalc, deleted: 0 };
        this.memPollOptions.push(row);
      }
      Object.assign(row, { pollid: o.pollid, text: o.text, default_percentage_calc: o.defaultPercentageCalc }, o.rating ?? {});
      this.saveMemory();
      return row.id;
    }
    const values: Record<string, unknown> = { text: o.text, default_percentage_calc: o.defaultPercentageCalc, pollid: o.pollid, id: o.id };
    if (o.rating) Object.assign(values, o.rating);
    const cols = Object.keys(values);
    const res = await this.tryExec(
      `INSERT INTO ${this.t("poll_option")} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")}) ON DUPLICATE KEY UPDATE ${cols.map((k) => `${k} = VALUES(${k})`).join(", ")}`,
      Object.values(values),
    );
    if (!res) return null;
    return o.id ?? res.insertId;
  }

  /** CALL set_poll_deleted(): the question, its options, votes and text replies all marked deleted */
  async deletePoll(id: number | null): Promise<boolean> {
    if (!this.pool) {
      for (const rows of [this.memPolls.filter((q) => q.id === id), this.memPollOptions.filter((o) => o.pollid === id), this.memVotes.filter((v) => v.pollid === id), this.memTextReplies.filter((t) => t.pollid === id)]) for (const r of rows) r.deleted = 1;
      this.saveMemory();
      return true;
    }
    for (const table of ["poll_question", "poll_option", "poll_vote", "poll_textreply"]) {
      if (!(await this.tryExec(`UPDATE ${this.t(table)} SET deleted = 1 WHERE ${table === "poll_question" ? "id" : "pollid"} = ?`, [id]))) return false;
    }
    return true;
  }

  /** clear_poll_votes(): every vote, or every reply for a text poll, marked deleted */
  async clearPollVotes(id: number | null, text: boolean): Promise<boolean> {
    if (!this.pool) {
      for (const r of text ? this.memTextReplies : this.memVotes) if (r.pollid === id) r.deleted = 1;
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`UPDATE ${this.t(text ? "poll_textreply" : "poll_vote")} SET deleted = 1 WHERE pollid = ?`, [id]));
  }

  /** delete_option(): the option and its votes marked deleted. The INNER JOIN means an option nobody voted for is left as it is */
  async deletePollOption(optionId: number): Promise<boolean> {
    if (!this.pool) {
      const votes = this.memVotes.filter((v) => v.optionid === optionId);
      if (votes.length) {
        for (const v of votes) v.deleted = 1;
        for (const o of this.memPollOptions) if (o.id === optionId) o.deleted = 1;
      }
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`UPDATE ${this.t("poll_option")} AS o INNER JOIN ${this.t("poll_vote")} AS v ON o.id = v.optionid SET o.deleted = 1, v.deleted = 1 WHERE o.id = ?`, [optionId]));
  }

  /** A player's standing votes on a poll: id, option and rating */
  async pollVotesOf(pollid: number | null, userkey: string): Promise<{ id: number; optionid: number | null; rating: number | null }[] | null> {
    if (!this.pool) return this.memVotes.filter((v) => v.pollid === pollid && v.userkey === userkey && !v.deleted).map((v) => ({ id: v.id, optionid: v.optionid, rating: v.rating }));
    return this.tryQuery(`SELECT id, optionid, rating FROM ${this.t("poll_vote")} WHERE pollid = ? AND userkey = ? AND deleted = 0`, [pollid, userkey]);
  }

  /** A player's reply to a text poll, "" if none */
  async pollReplyOf(pollid: number | null, userkey: string): Promise<string | null> {
    if (!this.pool) return this.memTextReplies.find((t) => t.pollid === pollid && t.userkey === userkey && !t.deleted)?.replytext ?? "";
    const rows = await this.tryQuery<{ replytext: string }>(`SELECT replytext FROM ${this.t("poll_textreply")} WHERE pollid = ? AND userkey = ? AND deleted = 0`, [pollid, userkey]);
    if (!rows) return null;
    return rows[0]?.replytext ?? "";
  }

  /** vote_on_poll_handler()'s triple state: null if the query failed, no row if the poll isn't running, otherwise the player's vote id or null */
  async validatePollVote(pollid: number | null, userkey: string, text: boolean): Promise<{ running: boolean; voteId: number | null } | null> {
    if (!this.pool) {
      const now = Date.now();
      const q = this.memPolls.find((x) => x.id === pollid && !x.deleted && x.starttime <= now && now <= x.endtime);
      if (!q) return { running: false, voteId: null };
      const vote = (text ? this.memTextReplies : this.memVotes).find((r) => r.userkey === userkey && r.pollid === pollid && !r.deleted);
      return { running: true, voteId: vote?.id ?? null };
    }
    const rows = await this.tryQuery<{ vote: number | null }>(
      `SELECT (SELECT id FROM ${this.t(text ? "poll_textreply" : "poll_vote")} WHERE userkey = ? AND pollid = ? AND deleted = 0 LIMIT 1) AS vote FROM ${this.t("poll_question")} WHERE NOW() BETWEEN starttime AND endtime AND deleted = 0 AND id = ?`,
      [userkey, pollid, pollid],
    );
    if (!rows) return null;
    if (!rows[0]) return { running: false, voteId: null };
    return { running: true, voteId: rows[0].vote === null ? null : Number(rows[0].vote) };
  }

  /** The option, rating, multiple choice and IRV votes: inserted, or with duplicateKey updated in place by id (SSdbcore.MassInsert) */
  async insertPollVotes(rows: PollVoteSave[], duplicateKey = false): Promise<boolean> {
    if (!rows.length) return true;
    if (!this.pool) {
      for (const r of rows) {
        const existing = duplicateKey && r.id !== null ? this.memVotes.find((v) => v.id === r.id) : undefined;
        if (existing) Object.assign(existing, { datetime: Date.now(), optionid: r.optionid, ip: r.ip, adminrank: r.adminrank, rating: r.rating });
        else this.memVotes.push({ id: this.nextMemId(this.memVotes), datetime: Date.now(), pollid: r.pollid, optionid: r.optionid, userkey: r.userkey, ip: r.ip, adminrank: r.adminrank, rating: r.rating, deleted: 0 });
      }
      this.saveMemory();
      return true;
    }
    const res = await this.tryExec(
      `INSERT INTO ${this.t("poll_vote")} (id, datetime, pollid, optionid, userkey, ip, adminrank, rating) VALUES ${rows.map(() => "(?, NOW(), ?, ?, ?, ?, ?, ?)").join(", ")}${duplicateKey ? " ON DUPLICATE KEY UPDATE datetime = VALUES(datetime), optionid = VALUES(optionid), ip = VALUES(ip), adminrank = VALUES(adminrank), rating = VALUES(rating)" : ""}`,
      rows.flatMap((r) => [r.id, r.pollid, r.optionid, r.userkey, r.ip, r.adminrank, r.rating]),
    );
    return !!res;
  }

  /** vote_on_poll_text(): the reply inserted, or updated in place by its id */
  async savePollReply(r: { id: number | null; pollid: number | null; userkey: string; ip: string; replytext: string; adminrank: string }): Promise<boolean> {
    if (!this.pool) {
      const existing = r.id !== null ? this.memTextReplies.find((t) => t.id === r.id) : undefined;
      if (existing) Object.assign(existing, { datetime: Date.now(), ip: r.ip, replytext: r.replytext, adminrank: r.adminrank });
      else this.memTextReplies.push({ id: this.nextMemId(this.memTextReplies), datetime: Date.now(), pollid: r.pollid, userkey: r.userkey, ip: r.ip, replytext: r.replytext, adminrank: r.adminrank, deleted: 0 });
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(
      `INSERT INTO ${this.t("poll_textreply")} (id, datetime, pollid, userkey, ip, replytext, adminrank) VALUES (?, NOW(), ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE datetime = NOW(), ip = ?, replytext = ?, adminrank = ?`,
      [r.id, r.pollid, r.userkey, r.ip, r.replytext, r.adminrank, r.ip, r.replytext, r.adminrank],
    ));
  }

  /** Every vote a player has on a poll marked deleted, for the multiple choice and IRV re-inserts */
  async deletePollVotesOf(pollid: number | null, userkey: string): Promise<boolean> {
    if (!this.pool) {
      for (const v of this.memVotes) if (v.pollid === pollid && v.userkey === userkey) v.deleted = 1;
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`UPDATE ${this.t("poll_vote")} SET deleted = 1 WHERE pollid = ? AND userkey = ?`, [pollid, userkey]));
  }

  /** new_player_panel()'s query_get_new_polls: a running poll the player hasn't voted on or replied to; null if the query failed */
  async hasNewPolls(userkey: string, isAdmin: boolean): Promise<boolean | null> {
    if (!this.pool) {
      const now = Date.now();
      return this.memPolls.some((q) => (!q.adminonly || isAdmin) && q.starttime <= now && now <= q.endtime && !q.deleted
        && !this.memVotes.some((v) => v.pollid === q.id && v.userkey === userkey && !v.deleted) && !this.memTextReplies.some((t) => t.pollid === q.id && t.userkey === userkey && !t.deleted));
    }
    const rows = await this.tryQuery(
      `SELECT id FROM ${this.t("poll_question")} WHERE (adminonly = 0 OR ? = 1) AND NOW() BETWEEN starttime AND endtime AND deleted = 0
      AND id NOT IN (SELECT pollid FROM ${this.t("poll_vote")} WHERE userkey = ? AND deleted = 0)
      AND id NOT IN (SELECT pollid FROM ${this.t("poll_textreply")} WHERE userkey = ? AND deleted = 0)`,
      [isAdmin ? 1 : 0, userkey, userkey],
    );
    return rows ? rows.length > 0 : null;
  }

  // ---- admins and admin ranks (admin_ranks.dm and permissionedit.dm's queries) ----
  /** load_admin_ranks(): every rank in admin_ranks, null if the query failed */
  async loadAdminRanks(): Promise<AdminRankRow[] | null> {
    if (!this.pool) return [...this.memAdminRanks.values()];
    return this.tryQuery<AdminRankRow>(`SELECT \`rank\`, flags, exclude_flags, can_edit_flags FROM ${this.t("admin_ranks")}`);
  }
  /** load_admins(): every admin in admin, by rank */
  async loadAdmins(): Promise<{ userkey: string; rank: string }[] | null> {
    if (!this.pool) return [...this.memAdmins].map(([userkey, rank]) => ({ userkey, rank })).sort((a, b) => a.rank.localeCompare(b.rank));
    return this.tryQuery(`SELECT userkey, \`rank\` FROM ${this.t("admin")} ORDER BY \`rank\``);
  }
  /** sync_ranks_with_db(): the settings' ranks inserted, or updated in place */
  async syncAdminRanks(rows: { rank: string; flags: number; excludeFlags: number; canEditFlags: number }[]) {
    if (!rows.length) return;
    if (!this.pool) {
      for (const r of rows) this.memAdminRanks.set(r.rank, { rank: r.rank, flags: r.flags, exclude_flags: r.excludeFlags, can_edit_flags: r.canEditFlags });
      this.saveMemory();
      return;
    }
    await this.tryExec(
      `INSERT INTO ${this.t("admin_ranks")} (\`rank\`, flags, exclude_flags, can_edit_flags) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")} ON DUPLICATE KEY UPDATE flags = VALUES(flags), exclude_flags = VALUES(exclude_flags), can_edit_flags = VALUES(can_edit_flags)`,
      rows.flatMap((r) => [r.rank, r.flags, r.excludeFlags, r.canEditFlags]),
    );
  }
  /** An admin's rank in the admin table: undefined if they aren't in it, null if the query failed */
  async adminRankInDb(userkey: string): Promise<string | undefined | null> {
    if (!this.pool) return this.memAdmins.get(userkey);
    const rows = await this.tryQuery<{ rank: string }>(`SELECT \`rank\` FROM ${this.t("admin")} WHERE userkey = ?`, [userkey]);
    if (!rows) return null;
    return rows[0]?.rank;
  }
  async addAdminToDb(userkey: string): Promise<boolean> {
    if (!this.pool) {
      this.memAdmins.set(userkey, "NEW ADMIN");
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`INSERT INTO ${this.t("admin")} (userkey, \`rank\`) VALUES (?, 'NEW ADMIN')`, [userkey]));
  }
  async removeAdminFromDb(userkey: string): Promise<boolean> {
    if (!this.pool) {
      this.memAdmins.delete(userkey);
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`DELETE FROM ${this.t("admin")} WHERE userkey = ?`, [userkey]));
  }
  async setAdminRankInDb(userkey: string, rank: string): Promise<boolean> {
    if (!this.pool) {
      if (this.memAdmins.has(userkey)) this.memAdmins.set(userkey, rank);
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`UPDATE ${this.t("admin")} SET \`rank\` = ? WHERE userkey = ?`, [rank, userkey]));
  }
  /** A rank's flags in admin_ranks: undefined if it isn't there, null if the query failed */
  async adminRankRow(rank: string): Promise<AdminRankRow | undefined | null> {
    if (!this.pool) return this.memAdminRanks.get(rank);
    const rows = await this.tryQuery<AdminRankRow>(`SELECT \`rank\`, flags, exclude_flags, can_edit_flags FROM ${this.t("admin_ranks")} WHERE \`rank\` = ?`, [rank]);
    if (!rows) return null;
    return rows[0];
  }
  /** A new rank with no flags */
  async addAdminRankToDb(rank: string): Promise<boolean> {
    if (!this.pool) {
      this.memAdminRanks.set(rank, { rank, flags: 0, exclude_flags: 0, can_edit_flags: 0 });
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`INSERT INTO ${this.t("admin_ranks")} (\`rank\`, flags, exclude_flags, can_edit_flags) VALUES (?, '0', '0', '0')`, [rank]));
  }
  async setAdminRankFlags(rank: string, flags: number, excludeFlags: number, canEditFlags: number): Promise<boolean> {
    if (!this.pool) {
      const row = this.memAdminRanks.get(rank);
      if (row) Object.assign(row, { flags, exclude_flags: excludeFlags, can_edit_flags: canEditFlags });
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`UPDATE ${this.t("admin_ranks")} SET flags = ?, exclude_flags = ?, can_edit_flags = ? WHERE \`rank\` = ?`, [flags, excludeFlags, canEditFlags, rank]));
  }
  /** Whether any admin holds a rank, null if the query failed */
  async adminRankHeld(rank: string): Promise<boolean | null> {
    if (!this.pool) return [...this.memAdmins.values()].includes(rank);
    const rows = await this.tryQuery(`SELECT 1 FROM ${this.t("admin")} WHERE \`rank\` = ?`, [rank]);
    return rows ? rows.length > 0 : null;
  }
  async removeAdminRankFromDb(rank: string): Promise<boolean> {
    if (!this.pool) {
      this.memAdminRanks.delete(rank);
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(`DELETE FROM ${this.t("admin_ranks")} WHERE \`rank\` = ?`, [rank]));
  }
  /** The Management tab's admins whose rank isn't in admin_ranks */
  async adminsWithInvalidRanks(): Promise<{ key: string; rank: string }[] | null> {
    if (!this.pool) return [...this.memAdmins].filter(([, rank]) => !this.memAdminRanks.has(rank)).map(([userkey, rank]) => ({ key: this.memPlayers.get(userkey) ?? userkey, rank }));
    const A = this.t("admin");
    const R = this.t("admin_ranks");
    const P = this.t("player");
    return this.tryQuery(`SELECT IFNULL((SELECT display_name FROM ${P} WHERE ${P}.userkey = ${A}.userkey), userkey) AS \`key\`, ${A}.\`rank\` AS \`rank\` FROM ${A} LEFT JOIN ${R} ON ${R}.\`rank\` = ${A}.\`rank\` WHERE ${R}.\`rank\` IS NULL`);
  }
  /** The Management tab's ranks no admin holds */
  async unusedAdminRanks(): Promise<AdminRankRow[] | null> {
    if (!this.pool) return [...this.memAdminRanks.values()].filter((r) => ![...this.memAdmins.values()].includes(r.rank));
    const A = this.t("admin");
    const R = this.t("admin_ranks");
    return this.tryQuery(`SELECT ${R}.\`rank\` AS \`rank\`, flags, exclude_flags, can_edit_flags FROM ${R} LEFT JOIN ${A} ON ${A}.\`rank\` = ${R}.\`rank\` WHERE ${A}.\`rank\` IS NULL`);
  }
  /** sync_lastadminrank() */
  async syncLastAdminRank(userkey: string, rank: string): Promise<boolean> {
    if (!this.pool) return true;
    return !!(await this.tryExec(`UPDATE ${this.t("player")} SET lastadminrank = ? WHERE userkey = ?`, [rank, userkey]));
  }
  /** The permissions changes' admin_log rows */
  async writeAdminLog(e: { roundId: number; adminuserkey: string; adminip: string; operation: string; target: string; log: string }): Promise<boolean> {
    if (!this.pool) {
      this.memAdminLog.push({ id: this.memAdminLog.length + 1, datetime: sqlTime(new Date()), round_id: e.roundId, adminuserkey: e.adminuserkey, adminip: e.adminip, operation: e.operation, target: e.target, log: e.log });
      this.saveMemory();
      return true;
    }
    return !!(await this.tryExec(
      `INSERT INTO ${this.t("admin_log")} (datetime, round_id, adminuserkey, adminip, operation, target, log) VALUES (NOW(), ?, ?, ?, ?, ?, ?)`,
      [e.roundId, e.adminuserkey, e.adminip, e.operation, e.target, e.log.slice(0, 1000)],
    ));
  }
  /** The Log tab's count, by admin and operation when given */
  async adminLogCount(target: string | null, operation: string | null): Promise<number | null> {
    if (!this.pool) return this.memAdminLog.filter((r) => (target === null || r.adminuserkey === target) && (operation === null || r.operation === operation)).length;
    const rows = await this.tryQuery<{ c: number }>(`SELECT COUNT(id) AS c FROM ${this.t("admin_log")} WHERE (? IS NULL OR adminuserkey = ?) AND (? IS NULL OR operation = ?)`, [target, target, operation, operation]);
    if (!rows) return null;
    return Number(rows[0]?.c ?? 0);
  }
  /** The Log tab's page: newest first, the target as its key; as written it filters the target (not the admin) by the userkey */
  async adminLogSearch(target: string | null, operation: string | null, skip: number, take: number): Promise<AdminLogRow[] | null> {
    if (!this.pool) {
      return this.memAdminLog
        .filter((r) => (target === null || r.target === target) && (operation === null || r.operation === operation))
        .sort((a, b) => b.datetime.localeCompare(a.datetime) || b.id - a.id)
        .slice(skip, skip + take)
        .map((r) => ({ datetime: r.datetime, round_id: r.round_id, admin_key: this.memPlayers.get(r.adminuserkey) ?? r.adminuserkey, operation: r.operation, target: this.memPlayers.get(r.target) ?? r.target, log: r.log }));
    }
    const L = this.t("admin_log");
    const P = this.t("player");
    return this.tryQuery<AdminLogRow>(
      `SELECT DATE_FORMAT(datetime, '%Y-%m-%d %H:%i:%s') AS datetime, round_id, IFNULL((SELECT display_name FROM ${P} WHERE userkey = adminuserkey), adminuserkey) AS admin_key, operation, IF(userkey IS NULL, target, display_name) AS target, log
      FROM ${L} LEFT JOIN ${P} ON target = userkey WHERE (? IS NULL OR userkey = ?) AND (? IS NULL OR operation = ?) ORDER BY datetime DESC LIMIT ?, ?`,
      [target, target, operation, operation, skip, take],
    );
  }

  // ---- library ----
  async searchBooks(term: string): Promise<any[]> {
    if (!this.pool) return this.memBooks.filter((b) => !b.deleted && (b.title.toLowerCase().includes(term.toLowerCase()) || b.author.toLowerCase().includes(term.toLowerCase()))).slice(0, 50);
    return this.query(`SELECT id, author, title, category FROM ${this.t("library")} WHERE deleted IS NULL AND (title LIKE ? OR author LIKE ?) LIMIT 50`, [`%${term}%`, `%${term}%`]);
  }
  /** the library console search: author/title substrings and a category ("Any" for all), paged */
  async listBooks(author: string, title: string, category: string, skip: number, take: number): Promise<{ rows: any[]; count: number }> {
    if (!this.pool) {
      const all = this.memBooks.filter((b) => !b.deleted && b.author.toLowerCase().includes(author.toLowerCase()) && b.title.toLowerCase().includes(title.toLowerCase()) && (category === "Any" || b.category === category));
      return { rows: all.slice(skip, skip + take), count: all.length };
    }
    const where = `deleted IS NULL AND author LIKE ? AND title LIKE ? AND (? = 'Any' OR category = ?)`;
    const args = [`%${author}%`, `%${title}%`, category, category];
    const count = Number((await this.query(`SELECT COUNT(id) AS n FROM ${this.t("library")} WHERE ${where}`, args))[0]?.n ?? 0);
    const rows = await this.query(`SELECT id, author, title, category FROM ${this.t("library")} WHERE ${where} LIMIT ?, ?`, [...args, skip, take]);
    return { rows, count };
  }
  async getBook(id: number): Promise<any | null> {
    if (!this.pool) return this.memBooks.find((b) => b.id === id && !b.deleted) ?? null;
    return (await this.query(`SELECT * FROM ${this.t("library")} WHERE id = ? AND deleted IS NULL`, [id]))[0] ?? null;
  }
  async addBook(author: string, title: string, content: string, category: string, userkey: string, roundId: number) {
    if (!this.pool) {
      const id = this.memBooks.length + 1;
      this.memBooks.push({ id, author, title, content, category, userkey, datetime: Date.now(), round_id_created: roundId });
      this.saveMemory();
      return id;
    }
    return this.exec(`INSERT INTO ${this.t("library")} (author, title, content, category, userkey, datetime, round_id_created) VALUES (?, ?, ?, ?, ?, NOW(), ?)`, [author, title, content, category, userkey, roundId]);
  }

  // ---- messages: notes, messages, memos and watchlist entries (sql_message_system.dm) ----
  async createMessage(m: NewMessage): Promise<number> {
    if (!this.pool) {
      const id = this.memNotes.reduce((n, r: MessageRow) => Math.max(n, r.id), 0) + 1;
      this.memNotes.push({ ...m, id, lasteditor: null, edits: null, deleted: false, deletedUserkey: null });
      this.saveMemory();
      return id;
    }
    return this.exec(
      `INSERT INTO ${this.t("messages")} (type, targetuserkey, adminuserkey, text, timestamp, server, round_id, secret, expire_timestamp, severity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [m.type, m.targetuserkey, m.adminuserkey, m.text, m.timestamp, m.server, m.roundId, m.secret ? 1 : 0, m.expireTimestamp, m.severity],
    );
  }
  /** A message that has not been deleted */
  async message(id: number): Promise<MessageRow | null> {
    if (!this.pool) return this.memNotes.find((r: MessageRow) => r.id === id && !r.deleted) ?? null;
    return (await this.query<MessageRow>(`${this.messageSelect()} WHERE id = ? AND deleted = 0`, [id]))[0] ?? null;
  }
  /** Any message, deleted or not (the edit log link) */
  async messageEdits(id: number): Promise<string | null> {
    if (!this.pool) return this.memNotes.find((r: MessageRow) => r.id === id)?.edits ?? null;
    return (await this.query<{ edits: string | null }>(`SELECT edits FROM ${this.t("messages")} WHERE id = ?`, [id]))[0]?.edits ?? null;
  }
  /** Change a message. An edit log entry is appended to its edits */
  async updateMessage(id: number, change: MessageChange) {
    if (!this.pool) {
      const r: MessageRow | undefined = this.memNotes.find((x: MessageRow) => x.id === id);
      if (!r) return;
      if (change.text !== undefined) r.text = change.text;
      if (change.expireTimestamp !== undefined) r.expireTimestamp = change.expireTimestamp;
      if (change.severity !== undefined) r.severity = change.severity;
      if (change.toggleSecret) r.secret = !r.secret;
      if (change.type !== undefined) r.type = change.type;
      if (change.deletedUserkey !== undefined) {
        r.deleted = true;
        r.deletedUserkey = change.deletedUserkey;
      }
      if (change.lasteditor !== undefined) r.lasteditor = change.lasteditor;
      if (change.editText !== undefined) r.edits = (r.edits ?? "") + change.editText;
      this.saveMemory();
      return;
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    const set = (sql: string, v?: unknown) => {
      sets.push(sql);
      if (v !== undefined) params.push(v);
    };
    if (change.text !== undefined) set("text = ?", change.text);
    if (change.expireTimestamp !== undefined) set("expire_timestamp = ?", change.expireTimestamp);
    if (change.severity !== undefined) set("severity = ?", change.severity);
    if (change.toggleSecret) set("secret = NOT secret");
    if (change.type !== undefined) set("type = ?", change.type);
    if (change.deletedUserkey !== undefined) {
      set("deleted = 1");
      set("deleted_userkey = ?", change.deletedUserkey);
    }
    if (change.lasteditor !== undefined) set("lasteditor = ?", change.lasteditor);
    if (change.editText !== undefined) set("edits = CONCAT(IFNULL(edits,''), ?)", change.editText);
    if (!sets.length) return;
    await this.exec(`UPDATE ${this.t("messages")} SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
  }
  /** Live (not deleted, not expired) messages of one type, for everyone, or only one player's where the type is per player */
  async messagesOfType(type: MessageType, targetuserkey?: string): Promise<MessageRow[]> {
    const now = sqlTime(new Date());
    if (!this.pool) return this.memNotes.filter((r: MessageRow) => r.type === type && !r.deleted && (!r.expireTimestamp || r.expireTimestamp > now) && (targetuserkey === undefined || r.targetuserkey === targetuserkey));
    return this.query<MessageRow>(
      `${this.messageSelect()} WHERE type = ? AND deleted = 0 AND (expire_timestamp > NOW() OR expire_timestamp IS NULL)${targetuserkey === undefined ? "" : " AND targetuserkey = ?"}`,
      targetuserkey === undefined ? [type] : [type, targetuserkey],
    );
  }
  /** A player's live notes, messages and watchlist entries, newest first */
  async messagesFor(targetuserkey: string): Promise<MessageRow[]> {
    const now = sqlTime(new Date());
    if (!this.pool) {
      return this.memNotes
        .filter((r: MessageRow) => r.type !== MessageType.Memo && r.targetuserkey === targetuserkey && !r.deleted && (!r.expireTimestamp || r.expireTimestamp > now))
        .sort((a: MessageRow, b: MessageRow) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
    }
    return this.query<MessageRow>(`${this.messageSelect()} WHERE type <> 'memo' AND targetuserkey = ? AND deleted = 0 AND (expire_timestamp > NOW() OR expire_timestamp IS NULL) ORDER BY timestamp DESC`, [targetuserkey]);
  }
  /** The userkeys with live non-memo messages whose userkey matches the pattern, in order */
  async messageTargets(pattern: RegExp): Promise<string[]> {
    const now = sqlTime(new Date());
    const live = this.pool
      ? (await this.query<{ targetuserkey: string }>(`SELECT DISTINCT targetuserkey FROM ${this.t("messages")} WHERE type <> 'memo' AND deleted = 0 AND (expire_timestamp > NOW() OR expire_timestamp IS NULL)`)).map((r) => r.targetuserkey)
      : this.memNotes.filter((r: MessageRow) => r.type !== MessageType.Memo && !r.deleted && (!r.expireTimestamp || r.expireTimestamp > now)).map((r: MessageRow) => r.targetuserkey);
    return [...new Set(live)].filter((c) => pattern.test(c)).sort();
  }
  /** The most recent live message about a player */
  async latestMessage(targetuserkey: string): Promise<MessageRow | null> {
    const now = sqlTime(new Date());
    if (!this.pool) {
      const live = this.memNotes.filter((r: MessageRow) => r.targetuserkey === targetuserkey && !r.deleted && (!r.expireTimestamp || r.expireTimestamp > now));
      return live.sort((a: MessageRow, b: MessageRow) => (a.timestamp < b.timestamp ? 1 : -1))[0] ?? null;
    }
    return (await this.query<MessageRow>(`${this.messageSelect()} WHERE targetuserkey = ? AND deleted = 0 AND (expire_timestamp > NOW() OR expire_timestamp IS NULL) ORDER BY timestamp DESC LIMIT 1`, [targetuserkey]))[0] ?? null;
  }
  private messageSelect() {
    const time = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`;
    return `SELECT id, type, targetuserkey, adminuserkey, text, ${time("timestamp")} AS timestamp, server, round_id AS roundId, secret, ${time("expire_timestamp")} AS expireTimestamp, severity, lasteditor, edits, deleted, deleted_userkey AS deletedUserkey FROM ${this.t("messages")}`;
  }

  /** Whether a userkey has ever connected */
  /** The player table's flags, or null for an unknown player */
  async playerFlags(userkey: string): Promise<number | null> {
    if (!this.pool) return this.memPlayers.has(userkey) ? (this.memPlayerFlags.get(userkey) ?? 0) : null;
    const r = await this.query(`SELECT flags FROM ${this.t("player")} WHERE userkey = ?`, [userkey]);
    return r.length ? Number(r[0].flags) : null;
  }

  async setPlayerFlags(userkey: string, flags: number): Promise<boolean> {
    if (!this.pool) {
      if (!this.memPlayers.has(userkey)) return false;
      this.memPlayerFlags.set(userkey, flags);
      this.saveMemory();
      return true;
    }
    await this.exec(`UPDATE ${this.t("player")} SET flags = ? WHERE userkey = ?`, [flags, userkey]);
    return true;
  }

  /** Whether the userkey has ever connected: signing in alone, which adds the player, doesn't count */
  async playerSeen(userkey: string): Promise<boolean> {
    if (!this.pool) return this.memPlayerIps.has(userkey);
    return this.connectedBefore(userkey);
  }
  /** A connection of the userkey's on record. A failed lookup throws: the panic bunker doesn't take it for "never" */
  private async connectedBefore(userkey: string): Promise<boolean> {
    return (await this.mustQuery(`SELECT 1 FROM ${this.t("connection_log")} WHERE userkey = ? LIMIT 1`, [userkey])).length > 0;
  }
  /** The display name ("byond_key") a userkey last connected with, or null */
  async playerKey(userkey: string): Promise<string | null> {
    if (!this.pool) return this.memPlayers.get(userkey) ?? null;
    return (await this.query<{ display_name: string }>(`SELECT display_name FROM ${this.t("player")} WHERE userkey = ?`, [userkey]))[0]?.display_name ?? null;
  }

  /** The original binds the suicide flag under a misspelt name, so it is never recorded and the column keeps its default */
  async logDeath(d: Record<string, unknown>) {
    await this.exec(
      `INSERT INTO ${this.t("death")} (round_id, tod, pod, x_coord, y_coord, z_coord, name, job, special, byondkey, lakey, bruteloss, brainloss, fireloss, oxyloss, toxloss, cloneloss, staminaloss, last_words)
       VALUES (?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [d.roundId, d.pod, d.x, d.y, d.z, d.name, d.job, d.special, d.userkey, d.lakey, d.brute, d.brain, d.fire, d.oxy, d.tox, d.clone, d.stamina, d.lastWords],
    );
  }

  async adminLog(admin: string, operation: string, target: string, text: string, roundId: number) {
    if (!this.pool) {
      this.memAdminLog.push({ id: this.memAdminLog.length + 1, datetime: sqlTime(new Date()), round_id: roundId, adminuserkey: admin, adminip: "", operation, target, log: text.slice(0, 1000) });
      return;
    }
    await this.exec(`INSERT INTO ${this.t("admin_log")} (datetime, round_id, adminuserkey, operation, target, log) VALUES (NOW(), ?, ?, ?, ?, ?)`, [roundId, admin, operation, target, text.slice(0, 1000)]);
  }
}

export const db = new Database();
