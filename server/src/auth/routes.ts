// Sign in with discord. That's the only way in (plus a dev login on testing servers)
import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import { settings } from "../config";
import { COOKIE, signSession, toUserkey, verifySession, rankFor, type Session } from "./session";
import { game } from "../game/hooks";
import { log, LogCategory } from "../log";
import { checkGuildMembership, discordScopes, GuildCheck, guildGateOn, guildRefusal, stampGuild } from "./discord_guild";

const DISCORD_API = "https://discord.com/api";

function redirectUri() {
  return settings.server.publicUrl.replace(/\/$/, "") + settings.auth.discord.redirectPath;
}

function setSession(res: Response, s: Session) {
  res.cookie(COOKIE, signSession(s), {
    httpOnly: true, // Js can't touch it. The game page asks /api/token for the websocket token instead
    sameSite: "lax",
    secure: settings.server.publicUrl.startsWith("https"),
    maxAge: 30 * 24 * 3600 * 1000,
  });
}

export function sessionFrom(req: Request): Session | null {
  return verifySession(req.cookies?.[COOKIE] ?? "");
}

export function installAuthRoutes(app: Express) {
  app.get("/auth/discord", (req, res) => {
    const { clientId } = settings.auth.discord;
    if (!clientId) {
      res.status(500).send("discord login isn't set up. put VMSTATION_DISCORD_CLIENT_ID and VMSTATION_DISCORD_CLIENT_SECRET in .env.local");
      return;
    }
    const state = crypto.randomBytes(16).toString("hex");
    res.cookie("oauth_state", state, { httpOnly: true, sameSite: "lax", maxAge: 10 * 60 * 1000 });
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
    if (!code || !state || state !== req.cookies?.oauth_state) {
      res.redirect("/signin?error=" + encodeURIComponent("login failed (bad state). try again"));
      return;
    }
    res.clearCookie("oauth_state");
    try {
      const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: settings.auth.discord.clientId,
          client_secret: settings.auth.discord.clientSecret,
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
      if (guildGateOn()) {
        const member = await checkGuildMembership(token.token_type, token.access_token);
        if (member !== GuildCheck.Member) {
          log(LogCategory.Access, `discord login refused for ${me.username} (${me.id}): ${member === GuildCheck.MissingRole ? "missing the role" : "not in the server"}`);
          res.clearCookie(COOKIE);
          res.redirect("/signin?error=" + encodeURIComponent(guildRefusal(member === GuildCheck.MissingRole)));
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
      log(LogCategory.Access, `discord login ${me.username} (${me.id}) as ${userkey}`);
      res.redirect("/game");
    } catch (e) {
      log(LogCategory.Access, `discord login failed: ${(e as Error).message}`);
      res.redirect("/signin?error=" + encodeURIComponent("discord said no. try again in a sec"));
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
    res.json({ ok: true, userkey });
  });

  app.post("/auth/logout", (_req, res) => {
    res.clearCookie(COOKIE);
    res.json({ ok: true });
  });

  // The websocket join needs the token. same-origin fetch only (no cors headers anywhere)
  app.get("/api/token", (req, res) => {
    const s = sessionFrom(req);
    if (!s) {
      res.status(401).json({ error: "not signed in" });
      return;
    }
    res.json({ token: req.cookies[COOKIE] });
  });

  app.get("/api/me", async (req, res) => {
    const s = sessionFrom(req);
    if (!s) {
      res.json({ signedIn: false, devLogin: settings.auth.devLogin, discord: !!settings.auth.discord.clientId });
      return;
    }
    const ban = await game.banInfo(s.userkey, req.ip, s.discordId);
    res.json({ signedIn: true, ...s, rank: rankFor(s, settings.admins.users), ban });
  });
}
