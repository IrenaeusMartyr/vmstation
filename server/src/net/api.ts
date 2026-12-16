// Small http api for the web pages (sign in page, lobby screen, changelog)
import type { Express } from "express";
import fs from "node:fs";
import path from "node:path";
import { settings, DATA, ROOT } from "../config";
import { world } from "../engine/world";
import { game } from "../game/hooks";
import { mapEditorBytes } from "./map_editor";

export function installApiRoutes(app: Express) {
  app.get("/api/config", (_req, res) => {
    res.json({
      serverName: settings.server.name,
      tabTitle: settings.server.tabTitle,
      links: settings.links,
      players: [...world.players].filter((p) => p.connected).length,
      maxPlayers: settings.server.maxPlayers,
      discord: !!settings.auth.discord.clientId,
      devLogin: settings.auth.devLogin,
      // Only the Discord server's members play: its invite link for the sign-in page
      guildOnly: !!settings.auth.discord.guild.id,
      guildInvite: settings.auth.discord.guild.id ? settings.auth.discord.guild.invite : "",
      // The server schedule, for its countdown
      schedule: game.scheduleInfo(),
      // The size of the map editor's download, null when there is none
      mapEditor: mapEditorBytes(),
    });
  });
  // The player facing changelog (docs/CHANGELOG.md), shown when joining like the original
  // Read again only when the file's time changes, not on every request
  let changelog: { mtime: number; text: string } | null = null;
  app.get("/api/changelog", (_req, res) => {
    const file = path.join(ROOT, "docs/CHANGELOG.md");
    let text = "# Changelog\n\nnothing yet!";
    try {
      const mtime = fs.statSync(file).mtimeMs;
      if (changelog?.mtime !== mtime) changelog = { mtime, text: fs.readFileSync(file, "utf8") };
      text = changelog.text;
    } catch {
      changelog = null;
    }
    res.type("text/plain").send(text);
  });
  app.get("/changelog", (_req, res) => res.redirect("/game#changelog"));
  void DATA;
}
