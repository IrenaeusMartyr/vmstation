// The response headers every page and API answer carries.
import type express from "express";
import { settings } from "../config";

/**
 * Everything the game draws from server text goes through innerHTML, so the policy is what makes an escaping slip
 * harmless: scripts only from this origin and never inline, no plugins, frames only from here and the music player.
 * Vite's dev client needs inline scripts and its own websocket, so the script rules are left off in build/dev.sh.
 */
export function contentSecurityPolicy(devClient: boolean, publicUrl = settings.server.publicUrl, musicHosts: readonly string[] = settings.game.musicHosts): string {
  const host = new URL(publicUrl).host;
  // Admin music plays from wherever its address names, unless MUSIC_HOSTS narrows it
  const media = musicHosts.length ? musicHosts.map((h) => `https://${h}`).join(" ") : "https:";
  return [
    "default-src 'self'",
    devClient ? "" : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://cdn.discordapp.com",
    `media-src 'self' data: blob: ${media}`,
    "font-src 'self' data:",
    `connect-src 'self' ws://${host} wss://${host}${devClient ? " ws: wss:" : ""}`,
    "frame-src 'self' https://www.youtube-nocookie.com",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].filter(Boolean).join("; ");
}

export function securityHeaders(devClient: boolean): express.RequestHandler {
  return (_req, res, next) => {
    res.setHeader("Content-Security-Policy", contentSecurityPolicy(devClient));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (settings.server.publicUrl.startsWith("https")) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    next();
  };
}
