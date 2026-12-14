// Login sessions are signed JWTs in a cookie. The websocket join passes the same token.
import jwt from "jsonwebtoken";
import { settings } from "../config";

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
}

export const COOKIE = "vmstation_session";

export function toUserkey(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "") || "nameless";
}

/** What rank does this person have? Appsettings admins.users can be keyed by discord username or discord id.
 *  On a testing server every dev login gets auth.devLoginRank */
export function rankFor(s: { discordId: string; username?: string; userkey: string }, users: Record<string, string>): string | null {
  return users[s.discordId] ?? (s.username ? users[s.username] ?? users[s.username.toLowerCase()] : undefined) ?? users[s.userkey]
    ?? (settings.auth.devLogin && s.discordId.startsWith("dev:") ? settings.auth.devLoginRank : null) ?? null;
}

export function signSession(s: Session): string {
  return jwt.sign(s, settings.auth.sessionSecret, { expiresIn: "30d" });
}

export function verifySession(token: string): Session | null {
  if (!token) return null;
  try {
    const s = jwt.verify(token, settings.auth.sessionSecret) as Session & { ckey?: string };
    // Tokens signed before the ckey to userkey rename carry the key as "ckey"
    if (!s.userkey && s.ckey) s.userkey = s.ckey;
    if (!s.userkey) return null;
    // a dev token minted on a testing server is NOT valid once dev login is off
    if (s.discordId.startsWith("dev:") && !settings.auth.devLogin) return null;
    return s;
  } catch {
    return null;
  }
}
