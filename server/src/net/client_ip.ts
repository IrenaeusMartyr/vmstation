// Where a connection's address comes from: the socket, or a reverse proxy's header when one is trusted
import type http from "node:http";
import type express from "express";
import { settings } from "../config";

/** VMSTATION_TRUST_PROXY: who may say what a client's address is */
export const enum TrustProxy {
  /** No proxy: the socket's address. Forwarding headers sent by clients are dropped */
  None = "",
  /** Behind Cloudflare: CF-Connecting-IP, which Cloudflare sets and clients cannot forge through it */
  Cloudflare = "cloudflare",
  /** Behind a reverse proxy of your own (nginx, caddy) that sets X-Real-IP or X-Forwarded-For */
  Proxy = "proxy",
}

const FORWARDING_HEADERS = ["x-real-ip", "x-forwarded-for"] as const;

/**
 * Rewrites a websocket upgrade's forwarding headers before colyseus reads the client's address from them
 * (it takes X-Real-IP, then X-Forwarded-For, then the socket). Untrusted ones are dropped so a client can't name
 * its own address to dodge an IP ban; behind Cloudflare, X-Real-IP is set from CF-Connecting-IP.
 */
function rewriteForwarding(req: http.IncomingMessage) {
  const mode = settings.server.trustProxy;
  if (mode === TrustProxy.Proxy) return;
  const cf = req.headers["cf-connecting-ip"];
  for (const h of FORWARDING_HEADERS) delete req.headers[h];
  if (mode === TrustProxy.Cloudflare && typeof cf === "string" && cf) req.headers["x-real-ip"] = cf;
}

/** Installs the rewrite on the http server (before colyseus's upgrade handler) and express's trust proxy setting */
export function installClientIp(server: http.Server, app: express.Express) {
  server.prependListener("upgrade", rewriteForwarding);
  app.use((req, _res, next) => {
    rewriteForwarding(req);
    next();
  });
  if (settings.server.trustProxy !== TrustProxy.None) app.set("trust proxy", true);
}
