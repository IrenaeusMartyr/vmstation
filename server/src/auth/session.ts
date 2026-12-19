// Login sessions are signed JWTs in a cookie. The websocket join is given a one-use ticket for the session instead
// of the token itself, so a script on the page never holds anything worth stealing for longer than 30 seconds.
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA, secret, settings } from "../config";

export interface Session {
  /** Discord user id, or "dev:<name>" for testing logins */
  discordId: string;
  /** byond-style userkey: lowercase letters and numbers only */
  userkey: string;
  /** Display name */
  name: string;
  /** The discord username (unique, lowercase). This is what VMSTATION_ADMINS is keyed by */
  username?: string;
  avatar: string | null;
  /** The Discord server and role this session was last checked against (discord_guild.ts), and when */
  guild?: string;
  guildCheckedAt?: number;
  /** When the player signed in with Discord (seconds since the epoch): renewed tokens keep it, and none outlives it by
   *  more than SESSION_MAX_SECONDS */
  signedInAt?: number;
}

/** A verified session, with when its token was signed and when it runs out (seconds since the epoch) */
export type VerifiedSession = Session & { iat: number; exp: number };

export const COOKIE = "vmstation_session";
/** How long a token lasts. One that is used gets a fresh one once it is half spent (routes.ts) */
export const SESSION_SECONDS = 7 * 24 * 3600;
/** How long a sign-in lasts at most, however often it is used: then the player signs in again */
export const SESSION_MAX_SECONDS = 30 * 24 * 3600;
/** How long a websocket ticket lasts */
const TICKET_MS = 30_000;
const MAX_TICKETS = 5000;

export function toUserkey(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "") || "nameless";
}

/** What rank does this person have? VMSTATION_ADMINS names an admin by Discord id, or by their exact Discord username.
 *  Never by userkey (the username without its punctuation: m.att and matt_ are both "matt"), and a name that is all
 *  digits is an id, never a username. On a testing server every dev login gets auth.devLoginRank */
export function rankFor(s: { discordId: string; username?: string; userkey: string }, users: Record<string, string>): string | null {
  for (const [name, rank] of Object.entries(users)) {
    if (/^\d+$/.test(name) ? name === s.discordId : !!s.username && name.toLowerCase() === s.username.toLowerCase()) return rank;
  }
  return (settings.auth.devLogin && s.discordId.startsWith("dev:") ? settings.auth.devLoginRank : null) ?? null;
}

// ---- revocation: every token of an account signed at or before a moment stops working ----
const REVOKED_FILE = path.join(DATA, "runtime/session_revocations.json");
let revoked: Map<string, number> | null = null;

function revocations(): Map<string, number> {
  if (revoked) return revoked;
  revoked = new Map();
  try {
    const now = Math.floor(Date.now() / 1000);
    for (const [id, at] of Object.entries(JSON.parse(fs.readFileSync(REVOKED_FILE, "utf8")) as Record<string, number>)) {
      // A revocation older than the longest token has nothing left to revoke
      if (typeof at === "number" && now - at <= SESSION_SECONDS) revoked.set(id, at);
    }
  } catch {
    // No file yet
  }
  return revoked;
}

/** Logging out, a ban and losing admin all end every session the account has, wherever the token went */
export function revokeSessions(discordId: string) {
  const all = revocations();
  all.set(discordId, Math.floor(Date.now() / 1000));
  for (const [ticket, t] of tickets) if (t.session.discordId === discordId) tickets.delete(ticket);
  try {
    fs.mkdirSync(path.dirname(REVOKED_FILE), { recursive: true });
    fs.writeFileSync(REVOKED_FILE, JSON.stringify(Object.fromEntries(all)), { mode: 0o600 });
  } catch {
    // Still revoked for as long as this process lives
  }
}

/** Discord's epoch: its ids count milliseconds from the first second of 2015 in their top 42 bits */
const DISCORD_EPOCH = 1420070400000;
/** How many days old a Discord account is: its id is a snowflake that carries the time it was made. Infinity for what is not one */
export function discordAccountAgeDays(discordId: string, now = Date.now()): number {
  if (!/^\d{1,20}$/.test(discordId)) return Infinity;
  const created = Number(BigInt(discordId) >> 22n) + DISCORD_EPOCH;
  return (now - created) / 86_400_000;
}

export function signSession(s: Session): string {
  const { iat: _iat, exp: _exp, ...payload } = s as Session & { iat?: number; exp?: number };
  // Signed strictly after the account's last revocation, so signing in again right after logging out works
  const iat = Math.max(Math.floor(Date.now() / 1000), (revocations().get(s.discordId) ?? 0) + 1);
  const signedInAt = payload.signedInAt ?? iat;
  // A renewed token runs out with the sign-in, never later
  const expiresIn = Math.max(1, Math.min(SESSION_SECONDS, signedInAt + SESSION_MAX_SECONDS - iat));
  return jwt.sign({ ...payload, signedInAt, iat }, secret("session"), { algorithm: "HS256", expiresIn });
}

export function verifySession(token: string): VerifiedSession | null {
  if (!token || !secret("session")) return null;
  try {
    const s = jwt.verify(token, secret("session"), { algorithms: ["HS256"] }) as VerifiedSession & { ckey?: string };
    // Tokens signed before the ckey to userkey rename carry the key as "ckey"
    if (!s.userkey && s.ckey) s.userkey = s.ckey;
    if (!s.userkey || typeof s.discordId !== "string") return null;
    // Tokens from before signedInAt count from when they were signed
    s.signedInAt ??= s.iat;
    if (s.signedInAt + SESSION_MAX_SECONDS <= Date.now() / 1000) return null;
    // a dev token minted on a testing server is NOT valid once dev login is off
    if (s.discordId.startsWith("dev:") && !settings.auth.devLogin) return null;
    const revokedAt = revocations().get(s.discordId);
    if (revokedAt !== undefined && s.iat <= revokedAt) return null;
    return s;
  } catch {
    return null;
  }
}

// ---- the accounts a browser has signed in with ----
/** The cookie's name */
export const SEEN_COOKIE = "vm_seen";
export const SEEN_SECONDS = 400 * 24 * 3600;
const SEEN_KEPT = 5;

/**
 * The userkeys this browser has signed in with, newest last, signed: it stands in for the chat's connection history
 * (which the browser kept itself, address included, and could rewrite). The browser can throw the cookie away but
 * cannot forge or edit it
 */
export function signSeen(before: readonly string[], userkey: string): string {
  const seen = [...before.filter((k) => k !== userkey), userkey].slice(-SEEN_KEPT);
  return jwt.sign({ seen }, secret("session"), { algorithm: "HS256", expiresIn: SEEN_SECONDS });
}
export function readSeen(token: unknown): string[] {
  if (typeof token !== "string" || !token) return [];
  try {
    const { seen } = jwt.verify(token, secret("session"), { algorithms: ["HS256"] }) as { seen?: unknown };
    return Array.isArray(seen) ? seen.filter((k): k is string => typeof k === "string" && k.length <= 64).slice(-SEEN_KEPT) : [];
  } catch {
    return [];
  }
}

// ---- websocket tickets ----
const tickets = new Map<string, { session: Session; seen: string[]; expires: number }>();

/** A ticket the game page hands to the websocket join: good once, for 30 seconds. `seen` is the browser's other accounts */
export function issueTicket(s: Session, seen: string[] = []): string {
  const now = Date.now();
  if (tickets.size >= MAX_TICKETS) for (const [k, t] of tickets) if (t.expires <= now) tickets.delete(k);
  if (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value!);
  const ticket = crypto.randomBytes(32).toString("base64url");
  const { iat: _iat, exp: _exp, ...session } = s as Session & { iat?: number; exp?: number };
  tickets.set(ticket, { session, seen: seen.filter((k) => k !== s.userkey), expires: now + TICKET_MS });
  return ticket;
}

/** The session a ticket was issued for. The ticket is spent whether or not it was still good */
export function takeTicket(ticket: unknown): (Session & { seen?: string[] }) | null {
  if (typeof ticket !== "string" || !ticket) return null;
  const t = tickets.get(ticket);
  if (!t) return null;
  tickets.delete(ticket);
  if (t.expires <= Date.now()) return null;
  if (t.session.discordId.startsWith("dev:") && !settings.auth.devLogin) return null;
  return { ...t.session, seen: t.seen };
}
