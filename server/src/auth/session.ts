// login sessions are signed JWTs in a cookie. the websocket join passes the same token.
import jwt from "jsonwebtoken";
import { settings } from "../config";

export interface Session {
  /** discord user id, or "dev:<name>" for testing logins */
  discordId: string;
  /** byond-style ckey: lowercase letters and numbers only */
  ckey: string;
  /** display name */
  name: string;
  avatar: string | null;
}

export const COOKIE = "vmstation_session";

export function toCkey(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "") || "nameless";
}

export function signSession(s: Session): string {
  return jwt.sign(s, settings.auth.sessionSecret, { expiresIn: "30d" });
}

export function verifySession(token: string): Session | null {
  if (!token) return null;
  try {
    const s = jwt.verify(token, settings.auth.sessionSecret) as Session;
    // a dev token minted on a testing server is NOT valid once dev login is off
    if (s.discordId.startsWith("dev:") && !settings.auth.devLogin) return null;
    return s;
  } catch {
    return null;
  }
}
