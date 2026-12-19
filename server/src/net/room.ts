// The one and only Colyseus room. Everyone on the server is in here together.
// Colyseus does the websocket + reconnect plumbing, we do everything else ourselves
// (we don't use colyseus Schema state because SS13 needs per-player vision. You can't see through walls!)
import { Room, type Client, type AuthContext } from "@colyseus/core";
import { S2C, CloseCode, type HelloPacket } from "@vmstation/shared";
import { settings, ROOT, type AdminRank } from "../config";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { takeTicket, type Session } from "../auth/session";
import { GUILD_RECHECK_MS, guildGateOn, sessionPassesGuild } from "../auth/discord_guild";
import { associateOnLogin, sessionIsAdmin, sessionOpensPanel } from "../admin/holder";
import { world } from "../engine/world";
import { Player, VIEW_HALF_W, VIEW_HALF_H, parallaxLayersMax } from "./player";
import { handleInput } from "./input";
import { log, logAddress, info, LogCategory } from "../log";
import { Master } from "../controllers/master";

/** GLOB.changelog_hash: changes whenever docs/CHANGELOG.md does. Hashed again only when the file's time changes, not on every join */
let changelog: { mtime: number; hash: string } | null = null;
function changelogHash() {
  try {
    const file = path.join(ROOT, "docs/CHANGELOG.md");
    const mtime = fs.statSync(file).mtimeMs;
    if (changelog?.mtime !== mtime) changelog = { mtime, hash: createHash("md5").update(fs.readFileSync(file)).digest("hex") };
    return changelog.hash;
  } catch {
    return "";
  }
}

/** SSparallax/Initialize(): planet_x_offset and planet_y_offset, rand(100, 160) for the round */
const PLANET = { planetX: 100 + Math.floor(Math.random() * 61), planetY: 100 + Math.floor(Math.random() * 61) };
import { game } from "../game/hooks";
import { stationName } from "../game/station_name";
import { messageAdmins } from "../game/announce";

/** How long a dropped player still counts as on the server (their body stays either way) */
const LINGER_MS = 120_000;

/** Who a join was let in as: what the static onAuth hands to onJoin */
interface JoinAuth {
  session: Session;
  ip: string;
  /** The other accounts this browser has signed in with (the signed cookie's list) */
  seen: string[];
}
/** When each connected player's Discord server membership was last checked (their session's stamp) */
const guildStamps = new WeakMap<Player, number>();
/**
 * The Discord server gate, for those already playing: a membership check holds for a day, and whoever's has run out
 * is sent back to sign in (which checks it again). Someone removed from the Discord server is off the game within
 * the day, connected or not. Returns the userkeys dropped
 */
export function dropExpiredGuildMembers(now = Date.now()): string[] {
  if (!guildGateOn()) return [];
  const dropped: string[] = [];
  for (const p of world.clients()) {
    if (!p.conn || p.discordId.startsWith("dev:")) continue;
    if (now - (guildStamps.get(p) ?? 0) < GUILD_RECHECK_MS) continue;
    p.send("kicked", { reason: "Your Discord server membership needs checking. Sign in again to carry on." });
    p.conn.leave(CloseCode.Kicked);
    log(LogCategory.Access, `${p.userkey} was sent to sign in again: their Discord server membership check has run out`);
    dropped.push(p.userkey);
  }
  return dropped;
}
setInterval(() => dropExpiredGuildMembers(), 60_000).unref();

/**
 * analyzeClientData()'s report: this browser has signed in with an account that is banned. The list is the signed
 * cookie's, so it is the server's own record and not what the browser says about itself
 */
export async function reportBannedAccounts(player: Player, seen: readonly string[]) {
  for (const userkey of seen) {
    if (userkey === player.userkey || (await game.banInfo(userkey, ""))?.kind !== "server") continue;
    // Uh oh this fucker has a history of playing on a banned account!!
    messageAdmins(`${player.userkey} has a cookie from a banned account! (Matched: ${userkey})`);
    log(LogCategory.AdminPrivate, `${player.userkey} has a cookie from a banned account! (Matched: ${userkey})`);
    return;
  }
}

/** One join request is authorised once, however often colyseus retries it (the ticket is spent the first time) */
const authorised = new WeakMap<object, Promise<JoinAuth>>();

/** What a client sends when it joins: its one-use ticket from /api/token, and whether it is the web admin panel */
interface JoinOptions {
  token?: string;
  panel?: boolean;
  /** The browser's IANA time zone, for the server schedule's times */
  timezone?: string;
}

/** players by userkey, survives disconnects so you can reconnect to your body */
export const playersByUserkey = new Map<string, Player>();

/** Kicks and bans follow the Discord account, not the key: every connection of the account is dropped. Returns the keys dropped */
export function kickDiscordAccount(discordId: string, reason: string, code: CloseCode.Kicked | CloseCode.Banned = CloseCode.Kicked): string[] {
  const dropped: string[] = [];
  for (const p of world.clients()) {
    if (p.discordId !== discordId || !p.conn) continue;
    p.send("kicked", { reason, banned: code === CloseCode.Banned });
    p.conn.leave(code);
    dropped.push(p.key);
  }
  return dropped;
}

/** The rank the dev login gives, on servers that have it on */
const devRankOf = (session: Session): AdminRank | null => (settings.auth.devLogin && session.discordId.startsWith("dev:") ? settings.auth.devLoginRank : null);

/** The first thing a connection is told */
function helloFor(player: Player): HelloPacket {
  return {
    serverName: settings.server.name,
    tabTitle: settings.server.tabTitle,
    stationName: stationName(),
    userkey: player.userkey,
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
    altClickKey: player.prefs.altClickKey,
  };
}

export class StationRoom extends Room {
  override maxClients = 500; // Real limit is checked in onAuth so admins can bypass it

  override onCreate() {
    this.autoDispose = false;
    // A client that reserved a seat while the server was busy (the heavy first ticks after a boot, when everyone
    // is reconnecting at once) still gets in. Colyseus's 15 seconds was too short for that and threw
    // "seat reservation expired"
    this.seatReservationTimeout = 60;
    this.onMessage("*", (client, type, payload) => {
      const p = (client as Client & { player?: Player }).player;
      if (!p) return;
      try {
        handleInput(p, String(type), payload);
      } catch (e) {
        console.warn(`input "${String(type)}" from ${p.userkey} threw an error: ${(e as Error).stack}`);
      }
    });
  }

  /**
   * Static, so it runs when the join is requested, before a seat is reserved: someone with no ticket can't hold
   * seats. Every way into the room comes through here, a kicked or banned player coming back included, as there
   * is no reconnecting to a held seat.
   */
  static override onAuth(_token: string, options: JoinOptions, context: AuthContext): Promise<JoinAuth> {
    let auth = authorised.get(context);
    if (!auth) authorised.set(context, (auth = StationRoom.authorise(options, context)));
    return auth;
  }

  private static async authorise(options: JoinOptions, context: AuthContext): Promise<JoinAuth> {
    const session = takeTicket(options?.token);
    if (!session) throw new Error("not signed in. go to /signin");
    if (!sessionPassesGuild(session)) throw new Error("your Discord server membership needs checking. sign in again at /signin");
    const ip = Array.isArray(context.ip) ? context.ip[0] : String(context.ip ?? "");
    const isAdmin = sessionIsAdmin(session) || !!devRankOf(session);
    const ban = await game.checkBan(session.userkey, ip, session.name, isAdmin, session.discordId);
    if (ban) throw new Error(`banned: ${ban}`);
    // The web admin panel is for admins only. It is not a player: neither the player limit nor the schedule is its concern
    if (options?.panel && !sessionOpensPanel(session)) throw new Error("not an admin: the admin panel is for admins");
    const existing = playersByUserkey.get(session.userkey);
    // A userkey belongs to one Discord account. Nobody else walks into its body, preferences and bans
    if (existing && existing.discordId !== session.discordId) throw new Error("that key belongs to another account. sign in again at /signin");
    const online = [...world.players].filter((p) => p.connected).length;
    // Outside the server schedule's hours only admins get in, and those still in a round running past closing time
    if (!existing?.mob && !isAdmin && !game.scheduleInfo().open) throw new Error("server closed: see the schedule at /signin");
    if (!existing?.mob && !isAdmin && online >= settings.server.maxPlayers) {
      throw new Error(`server is full (${settings.server.maxPlayers} players). try again in a bit`);
    }
    return { session, ip, seen: session.seen ?? [] };
  }

  override async onJoin(client: Client, options: JoinOptions, auth: JoinAuth) {
    const { session, ip, seen } = auth;
    let player = playersByUserkey.get(session.userkey);
    if (player && player.discordId !== session.discordId) throw new Error("that key belongs to another account");
    const devRank = devRankOf(session);
    if (options?.panel) return this.joinPanel(client, options, auth, devRank);
    if (player) {
      // Reconnecting to an existing player (maybe kick the old tab)
      if (player.conn && player.conn !== client) {
        player.send(S2C.kicked, { reason: "you logged in somewhere else" });
        player.conn.leave(CloseCode.LoggedInElsewhere);
      }
      player.username = session.username ?? "";
      // client/New(): the holder from GLOB.admin_datums, or readmin for GLOB.deadmins
      associateOnLogin(player, devRank);
    } else {
      player = new Player(session.userkey, session.name, session.discordId, session.avatar, null);
      player.username = session.username ?? "";
      associateOnLogin(player, devRank);
      playersByUserkey.set(session.userkey, player);
      // The address first: loading the player records the connection with it
      player.ip = ip;
      try {
        await game.loadPlayer(player);
      } catch (e) {
        // A player whose bans or records couldn't be read doesn't join, and leaves nothing half made behind
        playersByUserkey.delete(session.userkey);
        log(LogCategory.Access, `${session.userkey} couldn't join: ${(e as Error).message}`);
        throw new Error("the server can't read your records right now. try again in a moment");
      }
    }
    player.ip = ip;
    guildStamps.set(player, session.guildCheckedAt ?? 0);
    const tz = options?.timezone;
    if (game.validTimezone(tz)) player.timezone = tz;
    player.conn = client;
    (client as Client & { player?: Player }).player = player;
    world.players.add(player);
    player.resetView();
    client.send(S2C.hello, helloFor(player));
    logAddress(LogCategory.Access, `${player.userkey} connected`, player.ip);
    info(`${player.userkey} joined`);
    game.playerConnected(player);
    void reportBannedAccounts(player, seen);
    game.checkConnection(player, seen);
  }

  /**
   * The web admin panel: a connection of its own beside the admin's game, or without one. It isn't a player, so it
   * takes no place on the server, leaves the game tab alone, and nothing of it lingers once it is closed
   */
  private async joinPanel(client: Client, options: JoinOptions, { session, ip }: JoinAuth, devRank: AdminRank | null) {
    for (const open of [...world.panels]) {
      if (open.userkey !== session.userkey) continue;
      open.send(S2C.kicked, { reason: "you opened the admin panel somewhere else" });
      open.conn?.leave(CloseCode.LoggedInElsewhere);
      open.conn = null;
      game.panelClosed(open);
    }
    const panel = new Player(session.userkey, session.name, session.discordId, session.avatar, null);
    panel.username = session.username ?? "";
    panel.ip = ip;
    panel.inPanel = true;
    panel.conn = client;
    guildStamps.set(panel, session.guildCheckedAt ?? 0);
    if (game.validTimezone(options.timezone)) panel.timezone = options.timezone;
    (client as Client & { player?: Player }).player = panel;
    associateOnLogin(panel, devRank);
    client.send(S2C.hello, helloFor(panel));
    logAddress(LogCategory.Access, `${panel.userkey} opened the admin panel`, panel.ip);
    await game.panelOpened(panel);
  }

  override onLeave(client: Client) {
    const player = (client as Client & { player?: Player }).player;
    if (!player || player.conn !== client) return;
    player.conn = null;
    if (player.inPanel) {
      logAddress(LogCategory.Access, `${player.userkey} closed the admin panel`, player.ip);
      game.panelClosed(player);
      return;
    }
    log(LogCategory.Access, `${player.userkey} disconnected`);
    game.playerDisconnected(player);
    // Wifi happens: they count as on the server for two minutes, and coming back is an ordinary join (ticket, ban
    // check and all). No seat is held for the old connection: a held seat let a kicked or banned player straight
    // back in. Their mob stays SSD on the station like the original
    setTimeout(() => {
      if (!player.conn) world.players.delete(player);
    }, LINGER_MS).unref();
  }
}
