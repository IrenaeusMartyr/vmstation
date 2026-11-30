// The database. MariaDB via mysql2. Schema is in server/database/schema.sql
// if the db is turned off in settings everything still works, it just forgets stuff on reboot
// (prefs get saved to json files in server/data/runtime so your character survives at least)
import mysql from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { settings, DATA } from "../config";
import { info, warn } from "../log";
import { readJson } from "../util/json";

type Row = Record<string, any>;

export interface BanRow {
  id: number;
  kind: "server" | "role" | "cluwne";
  role: string | null;
  reason: string;
  ckey: string | null;
  ip: string | null;
  aCkey: string;
  bantime: number;
  expires: number; // 0 = never
  roundId: number;
}

const RUNTIME = path.join(DATA, "runtime");

class Database {
  pool: mysql.Pool | null = null;
  /** Memory fallbacks when the db is off */
  private memBans: BanRow[] = [];
  private memPlaytime = new Map<string, Map<string, number>>();
  private memPolls: any[] = [];
  private memVotes: { pollid: number; optionid: number; ckey: string }[] = [];
  private memBooks: any[] = [];
  private memNotes: any[] = [];
  private memRound = 0;
  private nextBanId = 1;

  get enabled() {
    return !!this.pool;
  }

  t(name: string) {
    return `\`${settings.database.prefix}${name}\``;
  }

  async init() {
    fs.mkdirSync(path.join(RUNTIME, "prefs"), { recursive: true });
    this.loadMemory();
    if (!settings.database.enabled) {
      info("database is disabled in settings; using JSON file storage");
      return;
    }
    try {
      this.pool = mysql.createPool({
        host: settings.database.host,
        port: settings.database.port,
        user: settings.database.user,
        password: settings.database.password,
        database: settings.database.database,
        connectionLimit: 10,
        charset: "utf8mb4",
      });
      await this.pool.query("SELECT 1");
      info(`connected to mariadb at ${settings.database.host}:${settings.database.port}/${settings.database.database}`);
    } catch (e) {
      warn(`couldn't connect to the database (${(e as Error).message}). falling back to file storage`);
      this.pool = null;
    }
  }

  async query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.pool) return [];
    try {
      const [rows] = await this.pool.query(sql, params);
      return rows as T[];
    } catch (e) {
      warn(`sql error: ${(e as Error).message} in ${sql.slice(0, 120)}`);
      return [];
    }
  }

  async exec(sql: string, params: unknown[] = []): Promise<number> {
    if (!this.pool) return 0;
    try {
      const [res] = await this.pool.query(sql, params);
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
      const d = readJson(this.memFile());
      this.memBans = d.bans ?? [];
      this.nextBanId = d.nextBanId ?? 1;
      this.memRound = d.round ?? 0;
      this.memPolls = d.polls ?? [];
      this.memVotes = d.votes ?? [];
      this.memBooks = d.books ?? [];
      this.memNotes = d.notes ?? [];
      for (const [ckey, jobs] of Object.entries(d.playtime ?? {})) this.memPlaytime.set(ckey, new Map(Object.entries(jobs as Record<string, number>)));
    } catch {
      // No file yet, fresh start
    }
  }
  saveMemory() {
    if (this.pool) return;
    const playtime: Record<string, Record<string, number>> = {};
    for (const [k, m] of this.memPlaytime) playtime[k] = Object.fromEntries(m);
    fs.writeFileSync(this.memFile(), JSON.stringify({ bans: this.memBans, nextBanId: this.nextBanId, round: this.memRound, playtime, polls: this.memPolls, votes: this.memVotes, books: this.memBooks, notes: this.memNotes }, null, 1));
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

  // ---- players ----
  async ckeyForDiscord(discordId: string, wanted: string, displayName = wanted): Promise<string> {
    if (!this.pool) return discordId.startsWith("dev:") ? wanted : `${wanted}`;
    const existing = await this.query(`SELECT ckey FROM ${this.t("player")} WHERE discord_id = ?`, [discordId]);
    if (existing[0]) return existing[0].ckey;
    // ckey taken by someone else? Stick numbers on it until its free
    let ckey = wanted;
    for (let i = 2; (await this.query(`SELECT 1 FROM ${this.t("player")} WHERE ckey = ?`, [ckey])).length; i++) ckey = `${wanted}${i}`;
    await this.exec(`INSERT INTO ${this.t("player")} (ckey, discord_id, display_name, firstseen, lastseen) VALUES (?, ?, ?, NOW(), NOW())`, [ckey, discordId, displayName]);
    return ckey;
  }

  async touchPlayer(ckey: string, discordId: string, name: string, ip: string, rank: string | null, roundId: number) {
    if (!this.pool) return;
    await this.exec(
      `INSERT INTO ${this.t("player")} (ckey, discord_id, display_name, firstseen, firstseen_round_id, lastseen, lastseen_round_id, ip, lastadminrank)
       VALUES (?, ?, ?, NOW(), ?, NOW(), ?, ?, ?)
       ON DUPLICATE KEY UPDATE lastseen = NOW(), lastseen_round_id = VALUES(lastseen_round_id), ip = VALUES(ip), display_name = VALUES(display_name), lastadminrank = VALUES(lastadminrank)`,
      [ckey, discordId, name, roundId, roundId, ip, rank ?? "Player"],
    );
    await this.exec(`INSERT INTO ${this.t("connection_log")} (datetime, round_id, ckey, ip) VALUES (NOW(), ?, ?, ?)`, [roundId, ckey, ip]);
  }

  async loadPrefs(ckey: string): Promise<Record<string, unknown> | null> {
    if (this.pool) {
      const r = await this.query(`SELECT preferences FROM ${this.t("player")} WHERE ckey = ?`, [ckey]);
      if (r[0]?.preferences) {
        try {
          return JSON.parse(r[0].preferences);
        } catch {
          return null;
        }
      }
      return null;
    }
    try {
      return readJson(path.join(RUNTIME, "prefs", `${ckey}.json`));
    } catch {
      return null;
    }
  }

  async savePrefs(ckey: string, prefs: unknown) {
    const json = JSON.stringify(prefs);
    if (this.pool) {
      await this.exec(`UPDATE ${this.t("player")} SET preferences = ? WHERE ckey = ?`, [json, ckey]);
      return;
    }
    fs.writeFileSync(path.join(RUNTIME, "prefs", `${ckey}.json`), JSON.stringify(prefs, null, 1));
  }

  // ---- playtime ----
  /** Adds minutes to a job (and the Living/Ghost totals). this is what the original forgot to actually do */
  async addPlaytime(ckey: string, job: string, minutes: number) {
    if (!this.pool) {
      const m = this.memPlaytime.get(ckey) ?? new Map<string, number>();
      m.set(job, (m.get(job) ?? 0) + minutes);
      this.memPlaytime.set(ckey, m);
      return;
    }
    await this.exec(`INSERT INTO ${this.t("role_time")} (ckey, job, minutes) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE minutes = minutes + VALUES(minutes)`, [ckey, job, minutes]);
  }

  async playtime(ckey: string): Promise<Record<string, number>> {
    if (!this.pool) return Object.fromEntries(this.memPlaytime.get(ckey) ?? []);
    const rows = await this.query(`SELECT job, minutes FROM ${this.t("role_time")} WHERE ckey = ?`, [ckey]);
    return Object.fromEntries(rows.map((r) => [r.job, Number(r.minutes)]));
  }

  // ---- bans ----
  private rowToBan(r: Row): BanRow {
    return {
      id: r.id, kind: r.kind, role: r.role, reason: r.reason, ckey: r.ckey, ip: r.ip, aCkey: r.a_ckey,
      bantime: new Date(r.bantime).getTime(), expires: r.expiration_time ? new Date(r.expiration_time).getTime() : 0, roundId: r.round_id,
    };
  }

  async activeBans(ckey: string, ip?: string): Promise<BanRow[]> {
    const now = Date.now();
    if (!this.pool) return this.memBans.filter((b) => (b.ckey === ckey || (ip && b.ip === ip && b.kind === "server")) && (!b.expires || b.expires > now));
    const rows = await this.query(
      `SELECT * FROM ${this.t("ban")} WHERE (ckey = ? OR (? IS NOT NULL AND ip = ? AND kind = 'server')) AND unbanned_datetime IS NULL AND (expiration_time IS NULL OR expiration_time > NOW())`,
      [ckey, ip ?? null, ip ?? null],
    );
    return rows.map((r) => this.rowToBan(r));
  }

  async allBans(ckey?: string): Promise<BanRow[]> {
    if (!this.pool) return this.memBans.filter((b) => !ckey || b.ckey === ckey);
    const rows = ckey
      ? await this.query(`SELECT * FROM ${this.t("ban")} WHERE ckey = ? AND unbanned_datetime IS NULL ORDER BY id DESC`, [ckey])
      : await this.query(`SELECT * FROM ${this.t("ban")} WHERE unbanned_datetime IS NULL ORDER BY id DESC LIMIT 200`);
    return rows.map((r) => this.rowToBan(r));
  }

  async addBan(b: Omit<BanRow, "id" | "bantime">): Promise<number> {
    if (!this.pool) {
      const id = this.nextBanId++;
      this.memBans.push({ ...b, id, bantime: Date.now() });
      this.saveMemory();
      return id;
    }
    return this.exec(
      `INSERT INTO ${this.t("ban")} (bantime, round_id, kind, role, expiration_time, reason, ckey, ip, a_ckey) VALUES (NOW(), ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.roundId, b.kind, b.role, b.expires ? new Date(b.expires) : null, b.reason, b.ckey, b.ip, b.aCkey],
    );
  }

  async unban(id: number, adminCkey: string) {
    if (!this.pool) {
      this.memBans = this.memBans.filter((b) => b.id !== id);
      this.saveMemory();
      return;
    }
    await this.exec(`UPDATE ${this.t("ban")} SET unbanned_datetime = NOW(), unbanned_ckey = ? WHERE id = ?`, [adminCkey, id]);
  }

  // ---- polls ----
  async activePolls(): Promise<any[]> {
    if (!this.pool) return this.memPolls.filter((p) => p.endtime > Date.now() && !p.deleted);
    const qs = await this.query(`SELECT * FROM ${this.t("poll_question")} WHERE NOW() BETWEEN starttime AND endtime AND deleted = 0`);
    for (const q of qs) q.options = await this.query(`SELECT id, text FROM ${this.t("poll_option")} WHERE pollid = ? AND deleted = 0`, [q.id]);
    return qs;
  }

  async createPoll(question: string, options: string[], hours: number, minimumMinutes: number, by: string) {
    if (!this.pool) {
      const id = this.memPolls.length + 1;
      this.memPolls.push({ id, polltype: "OPTION", question, endtime: Date.now() + hours * 3600000, minimum_playtime: minimumMinutes, createdby_ckey: by, options: options.map((text, i) => ({ id: i + 1, text })) });
      this.saveMemory();
      return id;
    }
    const id = await this.exec(
      `INSERT INTO ${this.t("poll_question")} (polltype, created_datetime, starttime, endtime, question, createdby_ckey, minimum_playtime) VALUES ('OPTION', NOW(), NOW(), DATE_ADD(NOW(), INTERVAL ? HOUR), ?, ?, ?)`,
      [hours, question, by, minimumMinutes],
    );
    for (const o of options) await this.exec(`INSERT INTO ${this.t("poll_option")} (pollid, text) VALUES (?, ?)`, [id, o]);
    return id;
  }

  async vote(pollid: number, optionid: number, ckey: string) {
    if (!this.pool) {
      this.memVotes = this.memVotes.filter((v) => !(v.pollid === pollid && v.ckey === ckey));
      this.memVotes.push({ pollid, optionid, ckey });
      this.saveMemory();
      return;
    }
    await this.exec(`UPDATE ${this.t("poll_vote")} SET deleted = 1 WHERE pollid = ? AND ckey = ?`, [pollid, ckey]);
    await this.exec(`INSERT INTO ${this.t("poll_vote")} (datetime, pollid, optionid, ckey) VALUES (NOW(), ?, ?, ?)`, [pollid, optionid, ckey]);
  }

  async pollResults(pollid: number): Promise<Record<number, number>> {
    const out: Record<number, number> = {};
    if (!this.pool) {
      for (const v of this.memVotes) if (v.pollid === pollid) out[v.optionid] = (out[v.optionid] ?? 0) + 1;
      return out;
    }
    const rows = await this.query(`SELECT optionid, COUNT(*) c FROM ${this.t("poll_vote")} WHERE pollid = ? AND deleted = 0 GROUP BY optionid`, [pollid]);
    for (const r of rows) out[r.optionid] = Number(r.c);
    return out;
  }

  async myVote(pollid: number, ckey: string): Promise<number | null> {
    if (!this.pool) return this.memVotes.find((v) => v.pollid === pollid && v.ckey === ckey)?.optionid ?? null;
    const r = await this.query(`SELECT optionid FROM ${this.t("poll_vote")} WHERE pollid = ? AND ckey = ? AND deleted = 0 ORDER BY id DESC LIMIT 1`, [pollid, ckey]);
    return r[0]?.optionid ?? null;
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
  async addBook(author: string, title: string, content: string, category: string, ckey: string, roundId: number) {
    if (!this.pool) {
      const id = this.memBooks.length + 1;
      this.memBooks.push({ id, author, title, content, category, ckey, datetime: Date.now(), round_id_created: roundId });
      this.saveMemory();
      return id;
    }
    return this.exec(`INSERT INTO ${this.t("library")} (author, title, content, category, ckey, datetime, round_id_created) VALUES (?, ?, ?, ?, ?, NOW(), ?)`, [author, title, content, category, ckey, roundId]);
  }

  // ---- notes ----
  async addNote(target: string, admin: string, text: string, type = "note", roundId = 0) {
    if (!this.pool) {
      this.memNotes.push({ id: this.memNotes.length + 1, type, targetckey: target, adminckey: admin, text, timestamp: Date.now(), round_id: roundId });
      this.saveMemory();
      return;
    }
    await this.exec(`INSERT INTO ${this.t("messages")} (type, targetckey, adminckey, text, timestamp, round_id) VALUES (?, ?, ?, ?, NOW(), ?)`, [type, target, admin, text, roundId]);
  }
  async notes(target: string): Promise<any[]> {
    if (!this.pool) return this.memNotes.filter((n) => n.targetckey === target && !n.deleted);
    return this.query(`SELECT * FROM ${this.t("messages")} WHERE targetckey = ? AND deleted = 0 ORDER BY timestamp DESC`, [target]);
  }

  async logDeath(d: Record<string, unknown>) {
    await this.exec(
      `INSERT INTO ${this.t("death")} (round_id, tod, pod, x_coord, y_coord, z_coord, name, job, byondkey, bruteloss, brainloss, fireloss, oxyloss, toxloss, cloneloss, staminaloss, last_words, suicide)
       VALUES (?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [d.roundId, d.pod, d.x, d.y, d.z, d.name, d.job, d.ckey, d.brute, d.brain, d.fire, d.oxy, d.tox, d.clone, d.stamina, d.lastWords ?? null, d.suicide ? 1 : 0],
    );
  }

  async adminLog(admin: string, operation: string, target: string, text: string, roundId: number) {
    await this.exec(`INSERT INTO ${this.t("admin_log")} (datetime, round_id, adminckey, operation, target, log) VALUES (NOW(), ?, ?, ?, ?, ?)`, [roundId, admin, operation, target, text.slice(0, 1000)]);
  }
}

export const db = new Database();
