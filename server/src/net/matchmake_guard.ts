// Colyseus answers /matchmake itself, ahead of express, and puts its cross-origin headers on every other answer too.
// Here it gets its own route and nothing else. Left as it comes, anyone can reserve seats until the room is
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

/** Puts colyseus's request listener behind the checks, and everything but /matchmake straight to the app. Call it once the
 *  colyseus Server is listening, which is when it adds its listener */
export function installMatchmakeGuard(server: http.Server, app: http.RequestListener) {
  matchMaker.controller.exposedMethods = ["join"];
  // Its own error numbers are in Cloudflare's reserved range, which replaces the answer with a page of its own
  matchMaker.controller.standardHttpStatus = true;
  matchMaker.controller.getCorsHeaders = () => ({ "Access-Control-Allow-Origin": new URL(settings.server.publicUrl).origin, Vary: "Origin" });
  const listeners = server.listeners("request") as ((req: http.IncomingMessage, res: http.ServerResponse) => void)[];
  server.removeAllListeners("request");
  server.on("request", (req, res) => {
    if (!isMatchmake(req)) return app(req, res);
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
    for (const listener of listeners) listener.call(server, req, res);
  });
}
