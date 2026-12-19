// /vm/station server entry point. Boots the game, starts the web server + websocket,
// and opens the admin console so you can type commands like a minecraft server operator
import express from "express";
import cookieParser from "cookie-parser";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { settings, ROOT, ENVIRONMENT } from "./config";
import { info, warn } from "./log";
import { installAuthRoutes, sessionFrom } from "./auth/routes";
import { sessionPassesGuild } from "./auth/discord_guild";
import { StationRoom } from "./net/room";
import { bootGame } from "./game";
import { Master } from "./controllers/master";
import { pool, threadCount } from "./threads/pool";
import { startConsole } from "./console/console";
import { installApiRoutes } from "./net/api";
import { installMapEditorRoute } from "./net/map_editor";
import { installWorldTopicRoute } from "./net/world_topic";
import { clientIp, installClientIp } from "./net/client_ip";
import { installMatchmakeGuard } from "./net/matchmake_guard";
import { limitByAddress } from "./net/rate_limit";
import { securityHeaders } from "./net/security_headers";
import { game } from "./game/hooks";
import { JUKEBOX_SOUNDS, JUKEBOX_URL } from "./game/machinery/jukebox";
import { sessionIsAdmin, sessionOpensPanel } from "./admin/holder";

const DEV_CLIENT = process.env.VMSTATION_DEV_CLIENT === "1";

process.on("uncaughtException", (e) => warn(`uncaught exception (continuing): ${e.stack}`));
process.on("unhandledRejection", (e) => warn(`unhandled rejection (continuing): ${(e as Error)?.stack ?? e}`));

async function main() {
  info(`starting /vm/station in ${ENVIRONMENT} mode`);
  await bootGame();

  const app = express();
  app.disable("x-powered-by");
  const server = http.createServer(app);
  installClientIp(server, app);
  app.use(securityHeaders(DEV_CLIENT));
  app.use(["/game", "/admin", "/signin", "/api"], limitByAddress(240, 60_000));
  app.use(express.json({ limit: "256kb" }));
  app.use(cookieParser());
  installAuthRoutes(app);
  installApiRoutes(app);
  installWorldTopicRoute(app);

  const client = path.join(ROOT, "client");
  const dist = path.join(client, "dist");
  const wiki = path.join(ROOT, "wiki/dist");
  // build/dev.sh sets this: the client is served live from source through vite (hot reload), on this same port.
  // Otherwise it's the prebuilt client/dist from build/build.sh
  const vite = DEV_CLIENT
    ? await (await import("vite")).createServer({
        configFile: path.join(client, "vite.config.ts"),
        server: { middlewareMode: true },
        appType: "custom",
      })
    : null;
  const page = (file: string) => async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!vite) return res.sendFile(path.join(dist, file));
    try {
      const html = await vite.transformIndexHtml(req.originalUrl, fs.readFileSync(path.join(client, file), "utf8"));
      res.type("html").send(html);
    } catch (e) {
      next(e);
    }
  };
  app.get("/", (_req, res) => res.redirect("/signin"));
  app.get("/signin", page("signin.html"));
  installMapEditorRoute(app);
  // Signed out, or server banned, goes to the sign-in page (which shows the ban and its time left)
  app.get("/game", async (req, res, next) => {
    const s = sessionFrom(req, res);
    if (!s) return res.redirect("/signin");
    const ban = await game.banInfo(s.userkey, clientIp(req), s.discordId);
    if (ban && ban.kind !== "cluwne" && !sessionIsAdmin(s)) return res.redirect("/signin");
    // Only the Discord server's members: an old or unchecked session goes back through Discord to be checked
    if (!sessionPassesGuild(s)) return res.redirect("/auth/discord");
    return page("game.html")(req, res, next);
  });
  // The web admin panel: admins only, signed in (the rank check is the room's too)
  app.get("/admin", async (req, res, next) => {
    const s = sessionFrom(req);
    if (!s) return res.redirect("/signin");
    if (!sessionPassesGuild(s)) return res.redirect("/auth/discord");
    if (!sessionOpensPanel(s)) return res.redirect("/game");
    return page("admin.html")(req, res, next);
  });
  if (fs.existsSync(wiki)) app.use("/wiki", express.static(wiki, { extensions: ["html"] }));
  app.use(JUKEBOX_URL, express.static(JUKEBOX_SOUNDS, { index: false, maxAge: "1h" }));
  if (vite) app.use(vite.middlewares);
  else app.use(express.static(dist, { index: false, maxAge: "1h" }));

  // maxPayload: enough for the longest text a window takes, and for one piece of a file (game/input.ts)
  const gameServer = new Server({ greet: false, transport: new WebSocketTransport({ server, maxPayload: 256 * 1024 }) });
  gameServer.define("station", StationRoom);
  await gameServer.listen(settings.server.port, settings.server.host || undefined);
  // listen() has just wrapped the server's request handler in colyseus's own; nothing is answered before this
  installMatchmakeGuard(server, app);
  // Make the one room exist right away so the station is ticking even with nobody on
  const { matchMaker } = await import("@colyseus/core");
  await matchMaker.createRoom("station", {});
  // VMSTATION_THREADS: the workers that take each player's lighting off the game thread (docs/MULTICORE-PLAN.md)
  pool.start(threadCount());
  Master.start();
  info(`listening on ${settings.server.publicUrl} (port ${settings.server.port})`);
  info(settings.server.host
    ? `bound to ${settings.server.host}: reachable only ${/^(127\.|::1$|localhost$)/.test(settings.server.host) ? "from this machine (a tunnel or a reverse proxy here). Set VMSTATION_HOST=0.0.0.0 to listen on every interface" : "on that address"}`
    : "bound to every interface");
  if (!vite && !fs.existsSync(dist)) warn("client/dist is missing; run build/build.sh first or the website will return 404");
  startConsole();
}

main().catch((e) => {
  console.error("failed to start:", e);
  process.exit(1);
});
