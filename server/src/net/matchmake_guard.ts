// Colyseus answers /matchmake itself, ahead of express. Left as it comes, anyone can reserve seats until the room is
// full, make extra rooms and post bodies of any size, from any site. This narrows it to what the game's own page
// does: join the one room, from this origin, a few times a minute, with a small body. The room's static onAuth
// (room.ts) then refuses a join with no ticket before a seat is reserved.
import type http from "node:http";
import { matchMaker } from "@colyseus/core";
import { settings } from "../config";
import { clientIp, ipGroup, rewriteForwarding } from "./client_ip";
import { RateLimit } from "./rate_limit";

/** The largest join request body: a ticket, two flags and a time zone */
const MAX_BODY = 4096;
const joins = new RateLimit(30, 60_000);

const isMatchmake = (req: http.IncomingMessage) => (req.url ?? "").includes(`/${matchMaker.controller.matchmakeRoute}`);

/** Wraps the http server's request listeners (colyseus's among them). Call it after the colyseus Server is made */
export function installMatchmakeGuard(server: http.Server) {
  matchMaker.controller.exposedMethods = ["join"];
  matchMaker.controller.getCorsHeaders = () => ({ "Access-Control-Allow-Origin": new URL(settings.server.publicUrl).origin, Vary: "Origin" });
  const listeners = server.listeners("request") as ((req: http.IncomingMessage, res: http.ServerResponse) => void)[];
  server.removeAllListeners("request");
  server.on("request", (req, res) => {
    if (isMatchmake(req)) {
      // express never sees these, so its middleware didn't settle the client's address
      rewriteForwarding(req);
      const refuse = (status: number) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: status, error: status === 429 ? "too many join requests. wait a minute" : "request refused" }));
        req.destroy();
      };
      if (!joins.take(ipGroup(clientIp(req)))) return refuse(429);
      if (Number(req.headers["content-length"] ?? 0) > MAX_BODY) return refuse(413);
      let size = 0;
      req.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY) req.destroy();
      });
    }
    for (const listener of listeners) listener.call(server, req, res);
  });
}
