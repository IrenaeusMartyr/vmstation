// The one and only Colyseus room. Everyone on the server is in here together.
// Colyseus does the websocket + reconnect plumbing, we do everything else ourselves
// (we don't use colyseus Schema state because SS13 needs per-player vision. You can't see through walls!)
import { Room, type Client, type AuthContext } from "@colyseus/core";
import { S2C, CloseCode, type HelloPacket } from "@vmstation/shared";
import { settings, ROOT, type AdminRank } from "../config";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { verifySession, type Session } from "../auth/session";
import { associateOnLogin, sessionIsAdmin } from "../admin/holder";
import { world } from "../engine/world";
import { Player, VIEW_HALF_W, VIEW_HALF_H, parallaxLayersMax } from "./player";
import { handleInput } from "./input";
import { log, info, LogCategory } from "../log";
import { Master } from "../controllers/master";

/** GLOB.changelog_hash: changes whenever docs/CHANGELOG.md does */
function changelogHash() {
  try {
    return createHash("md5").update(fs.readFileSync(path.join(ROOT, "docs/CHANGELOG.md"))).digest("hex");
  } catch {
    return "";
  }
}

/** SSparallax/Initialize(): planet_x_offset and planet_y_offset, rand(100, 160) for the round */
const PLANET = { planetX: 100 + Math.floor(Math.random() * 61), planetY: 100 + Math.floor(Math.random() * 61) };
import { game } from "../game/hooks";
import { stationName } from "../game/station_name";

/** players by ckey, survives disconnects so you can reconnect to your body */
export const playersByCkey = new Map<string, Player>();

export class StationRoom extends Room {
  override maxClients = 500; // Real limit is checked in onAuth so admins can bypass it

  override onCreate() {
    this.autoDispose = false;
    // A client that reserved a seat while the server was busy (the heavy first ticks after a boot, when everyone
    // is reconnecting at once) still gets in. Colyseus's 15 seconds was too short for that and threw
    // "seat reservation expired"
    this.setSeatReservationTime(60);
    this.onMessage("*", (client, type, payload) => {
      const p = (client as Client & { player?: Player }).player;
      if (!p) return;
      try {
        handleInput(p, String(type), payload);
      } catch (e) {
        console.warn(`input "${String(type)}" from ${p.ckey} threw an error: ${(e as Error).stack}`);
      }
    });
  }

  override async onAuth(client: Client, options: { token?: string }, context: AuthContext) {
    const session = verifySession(options?.token ?? "");
    if (!session) throw new Error("not signed in. go to /signin");
    const ip = Array.isArray(context.ip) ? context.ip[0] : String(context.ip ?? "");
    const isAdmin = sessionIsAdmin(session) || (settings.auth.devLogin && session.discordId.startsWith("dev:") && !!settings.auth.devLoginRank);
    const ban = await game.checkBan(session.ckey, ip, session.name, isAdmin);
    if (ban) throw new Error(`banned: ${ban}`);
    const existing = playersByCkey.get(session.ckey);
    const online = [...world.players].filter((p) => p.connected).length;
    if (!existing?.mob && !isAdmin && online >= settings.server.maxPlayers) {
      throw new Error(`server is full (${settings.server.maxPlayers} players). try again in a bit`);
    }
    (client as any).ip = ip;
    return session;
  }

  override async onJoin(client: Client, _options: unknown, session: Session) {
    let player = playersByCkey.get(session.ckey);
    const devRank = settings.auth.devLogin && session.discordId.startsWith("dev:") ? settings.auth.devLoginRank : null;
    if (player) {
      // Reconnecting to an existing player (maybe kick the old tab)
      if (player.conn && player.conn !== client) {
        player.send(S2C.kicked, { reason: "you logged in somewhere else" });
        player.conn.leave(CloseCode.LoggedInElsewhere);
      }
      // client/New(): the holder from GLOB.admin_datums, or readmin for GLOB.deadmins
      associateOnLogin(player, devRank);
    } else {
      player = new Player(session.ckey, session.name, session.discordId, session.avatar, null);
      player.username = session.username ?? "";
      associateOnLogin(player, devRank);
      playersByCkey.set(session.ckey, player);
      await game.loadPlayer(player);
    }
    player.ip = String((client as any).ip ?? "");
    player.conn = client;
    (client as Client & { player?: Player }).player = player;
    world.players.add(player);
    player.resetView();
    const hello: HelloPacket = {
      serverName: settings.server.name,
      tabTitle: settings.server.tabTitle,
      stationName: stationName(),
      ckey: player.ckey,
      displayName: player.key,
      rank: player.rank,
      links: settings.links,
      viewWidth: VIEW_HALF_W * 2 + 1,
      viewHeight: VIEW_HALF_H * 2 + 1,
      tickMs: Master.tickMs,
      changelogUrl: "/changelog",
      motd: settings.server.motd,
      parallax: { ...PLANET, stationZ: world.stationZ, layers: parallaxLayersMax(player.prefs.parallax) },
      changelogHash: changelogHash(),
      lastChangelog: player.prefs.lastChangelog ?? "",
      hotkeys: player.prefs.hotkeys,
    };
    client.send(S2C.hello, hello);
    log(LogCategory.Access, `${player.ckey} connected (${player.ip})`);
    info(`${player.ckey} joined`);
    game.playerConnected(player);
  }

  override async onLeave(client: Client, consented: boolean) {
    const player = (client as Client & { player?: Player }).player;
    if (!player || player.conn !== client) return;
    player.conn = null;
    log(LogCategory.Access, `${player.ckey} disconnected`);
    game.playerDisconnected(player);
    if (!consented) {
      try {
        // Keep their spot for 2 minutes. Wifi happens
        const back = await this.allowReconnection(client, 120);
        player.conn = back;
        (back as Client & { player?: Player }).player = player;
        player.resetView();
        game.playerConnected(player);
        return;
      } catch {
        // Didn't come back. Their mob stays SSD on the station like the original
      }
    }
    world.players.delete(player);
  }
}
