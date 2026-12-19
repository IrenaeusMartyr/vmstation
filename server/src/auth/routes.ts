// Sign in with discord. That's the only way in (plus a dev login on testing servers)
import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import { secret, settings, IS_PRODUCTION } from "../config";
import { COOKIE, SEEN_COOKIE, SEEN_SECONDS, SESSION_MAX_SECONDS, SESSION_SECONDS, issueTicket, readSeen, signSeen, revokeSessions, discordAccountAgeDays, signSession, toUserkey, verifySession, rankFor, type Session } from "./session";
import { clientIp } from "../net/client_ip";
import { limitByAddress } from "../net/rate_limit";
import { game } from "../game/hooks";
import { DatabaseUnavailable } from "../database/db";
import { log, LogCategory } from "../log";
import { checkGuildMembership, discordScopes, GuildCheck, guildGateOn, stampGuild } from "./discord_guild";

const DISCORD_API = "https://discord.com/api";

function redirectUri() {
  return settings.server.publicUrl.replace(/\/$/, "") + settings.auth.discord.redirectPath;
}

/** Cookies are https-only in production and wherever the public address is https */
const secureCookies = () => IS_PRODUCTION || settings.server.publicUrl.startsWith("https");
/** The __Host- prefix makes the browser refuse the cookie from a subdomain or over http */
const cookieName = (name: string) => (secureCookies() ? `__Host-${name}` : name);
const cookieOptions = () => ({ httpOnly: true, sameSite: "lax" as const, secure: secureCookies(), path: "/" });

function setSession(res: Response, s: Session) {
  // Js can't touch it. The game page asks /api/token for a one-use websocket ticket instead
  res.cookie(cookieName(COOKIE), signSession(s), { ...cookieOptions(), maxAge: SESSION_SECONDS * 1000 });
}

/** The signed in session. Given the response too, a token that is half spent is replaced with a fresh one */
export function sessionFrom(req: Request, res?: Response): Session | null {
  const s = verifySession(req.cookies?.[cookieName(COOKIE)] ?? "");
  // A renewal can't carry a sign-in past SESSION_MAX_SECONDS (signSession() caps it), so one that would gain nothing isn't sent
  if (s && res && s.exp - Date.now() / 1000 < SESSION_SECONDS / 2 && s.exp < (s.signedInAt ?? s.iat) + SESSION_MAX_SECONDS) setSession(res, s);
  return s;
}

/** The sign-in page's errors, by the code it is sent (the wording lives in the client, so a link can't make the page say anything) */
const signinError = (code: "state" | "discord" | "guild" | "role" | "age" | "database") => `/signin?error=${code}`;

/** A POST that a browser says came from another site is refused (forced logout, forced dev login). Requests with no Origin are not from a page */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const o = new URL(origin);
    return o.origin === new URL(settings.server.publicUrl).origin || o.host === req.headers.host;
  } catch {
    return false;
  }
}

/** Add the account to the browser's signed list of those it has signed in with (the join checks them for bans) */
function rememberAccount(req: Request, res: Response, userkey: string) {
  const name = cookieName(SEEN_COOKIE);
  res.cookie(name, signSeen(readSeen(req.cookies?.[name]), userkey), { ...cookieOptions(), maxAge: SEEN_SECONDS * 1000 });
}

export function installAuthRoutes(app: Express) {
  app.use((req, res, next) => {
    if (req.method !== "POST" || sameOrigin(req)) return next();
    res.status(403).json({ error: "cross-site request refused" });
  });
  app.use(["/auth", "/api/token", "/api/me"], limitByAddress(60, 60_000));
  app.get("/auth/discord", (req, res) => {
    const { clientId } = settings.auth.discord;
    if (!clientId) {
      res.status(500).send("discord login isn't set up. put VMSTATION_DISCORD_CLIENT_ID and VMSTATION_DISCORD_CLIENT_SECRET in .env.local");
      return;
    }
    const state = crypto.randomBytes(16).toString("hex");
    res.cookie(cookieName("oauth_state"), state, { ...cookieOptions(), maxAge: 10 * 60 * 1000 });
    const url = new URL("https://discord.com/oauth2/authorize");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri());
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", discordScopes());
    url.searchParams.set("state", state);
    url.searchParams.set("prompt", "none");
    res.redirect(url.toString());
  });

  app.get(settings.auth.discord.redirectPath, async (req, res) => {
    const code = String(req.query.code ?? "");
    const state = String(req.query.state ?? "");
    if (!code || !state || state !== req.cookies?.[cookieName("oauth_state")]) {
      res.redirect(signinError("state"));
      return;
    }
    res.clearCookie(cookieName("oauth_state"), cookieOptions());
    try {
      const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: settings.auth.discord.clientId,
          client_secret: secret("discordClient"),
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri(),
        }),
      });
      if (!tokenRes.ok) throw new Error(`token exchange ${tokenRes.status}`);
      const token = (await tokenRes.json()) as { access_token: string; token_type: string };
      const meRes = await fetch(`${DISCORD_API}/users/@me`, { headers: { Authorization: `${token.token_type} ${token.access_token}` } });
      if (!meRes.ok) throw new Error(`users/@me ${meRes.status}`);
      const me = (await meRes.json()) as { id: string; username: string; global_name?: string; avatar?: string };
      // A banned player's next account is minutes old: DISCORD_MIN_ACCOUNT_DAYS turns those away
      const minDays = settings.auth.discord.minAccountDays;
      if (minDays > 0 && discordAccountAgeDays(me.id) < minDays) {
        log(LogCategory.Access, `discord login refused for ${me.username} (${me.id}): the account is younger than ${minDays} days`);
        res.clearCookie(cookieName(COOKIE), cookieOptions());
        res.redirect(signinError("age"));
        return;
      }
      if (guildGateOn()) {
        const member = await checkGuildMembership(token.token_type, token.access_token);
        if (member !== GuildCheck.Member) {
          log(LogCategory.Access, `discord login refused for ${me.username} (${me.id}): ${member === GuildCheck.MissingRole ? "missing the role" : "not in the server"}`);
          res.clearCookie(cookieName(COOKIE), cookieOptions());
          res.redirect(signinError(member === GuildCheck.MissingRole ? "role" : "guild"));
          return;
        }
      }
      const userkey = await game.userkeyForDiscord(me.id, toUserkey(me.username));
      const session: Session = {
        discordId: me.id,
        userkey,
        name: me.global_name || me.username,
        username: me.username.toLowerCase(),
        avatar: me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=64` : null,
      };
      setSession(res, stampGuild(session));
      rememberAccount(req, res, userkey);
      log(LogCategory.Access, `discord login ${me.username} (${me.id}) as ${userkey}`);
      // Where Play opens the game in a tab of its own
      res.redirect("/signin");
    } catch (e) {
      log(LogCategory.Access, `discord login failed: ${(e as Error).message}`);
      // no session is made on a userkey the database couldn't confirm
      res.redirect(signinError(e instanceof DatabaseUnavailable ? "database" : "discord"));
    }
  });

  // Testing servers only. Production refuses (see config.ts + session.ts)
  app.post("/auth/dev", (req, res) => {
    if (!settings.auth.devLogin) {
      res.status(403).json({ error: "dev login is off" });
      return;
    }
    const name = String(req.body?.name ?? "").slice(0, 30) || "tester";
    const userkey = toUserkey(name);
    setSession(res, { discordId: `dev:${userkey}`, userkey, name, username: userkey, avatar: null });
    rememberAccount(req, res, userkey);
    res.json({ ok: true, userkey });
  });

  // Signing out ends every session the account has, not only this browser's cookie
  app.post("/auth/logout", (req, res) => {
    const s = sessionFrom(req);
    if (s) revokeSessions(s.discordId);
    res.clearCookie(cookieName(COOKIE), cookieOptions());
    res.json({ ok: true });
  });

  // The websocket join needs to say who it is. It gets a ticket good once, for 30 seconds: the session token itself
  // never reaches a script. Same-origin fetch only (no cors headers anywhere)
  app.get("/api/token", (req, res) => {
    const s = sessionFrom(req, res);
    if (!s) {
      res.status(401).json({ error: "not signed in" });
      return;
    }
    res.set("Cache-Control", "no-store").json({ token: issueTicket(s, readSeen(req.cookies?.[cookieName(SEEN_COOKIE)])) });
  });

  app.get("/api/me", async (req, res) => {
    const s = sessionFrom(req);
    if (!s) {
      res.json({ signedIn: false, devLogin: settings.auth.devLogin, discord: !!settings.auth.discord.clientId });
      return;
    }
    const ban = await game.banInfo(s.userkey, clientIp(req), s.discordId);
    const { discordId, userkey, name, username, avatar } = s;
    res.json({ signedIn: true, discordId, userkey, name, username, avatar, rank: rankFor(s, settings.admins.users), ban });
  });
}
