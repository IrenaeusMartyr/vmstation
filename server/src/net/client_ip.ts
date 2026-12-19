// Where a connection's address comes from: the socket, or a reverse proxy's header when one is trusted. Every
// place that needs a player's address (ban checks, the logs, the rate limits) asks clientIp(), so the HTTP routes
// and the websocket always agree.
import type http from "node:http";
import net from "node:net";
import type express from "express";
import { settings } from "../config";
import { warn } from "../log";

/** VMSTATION_TRUST_PROXY: who may say what a client's address is */
export const enum TrustProxy {
  /** No proxy: the socket's address. Forwarding headers sent by clients are dropped */
  None = "",
  /** Behind Cloudflare: CF-Connecting-IP, believed only from Cloudflare's own addresses or from this machine (a tunnel, or a local proxy) */
  Cloudflare = "cloudflare",
  /** Behind a reverse proxy of your own (nginx, caddy): X-Real-IP, or the last X-Forwarded-For entry, which is the one that proxy wrote */
  Proxy = "proxy",
}

/** https://www.cloudflare.com/ips/ (VMSTATION_CLOUDFLARE_RANGES replaces the list) */
const CLOUDFLARE_RANGES = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

let cloudflare: { key: string; list: net.BlockList } | null = null;
function cloudflareList(): net.BlockList {
  const ranges = settings.server.cloudflareRanges.length ? settings.server.cloudflareRanges : CLOUDFLARE_RANGES;
  const key = ranges.join(",");
  if (cloudflare?.key === key) return cloudflare.list;
  const list = new net.BlockList();
  for (const range of ranges) {
    const [address, prefix] = range.split("/");
    const family = net.isIP(address);
    if (family) list.addSubnet(address, Number(prefix ?? (family === 4 ? 32 : 128)), family === 4 ? "ipv4" : "ipv6");
  }
  cloudflare = { key, list };
  return list;
}

/** ::ffff:1.2.3.4 is 1.2.3.4 */
const plain = (address: string) => (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(address) ? address.slice(7) : address);
const isLoopback = (address: string) => {
  const a = plain(address);
  return a === "::1" || a.startsWith("127.");
};
/** VMSTATION_TRUSTED_PROXIES as a list, made again whenever the setting changes */
let trusted: { key: string; list: net.BlockList } | null = null;
function trustedProxyList(): net.BlockList {
  const key = settings.server.trustedProxies.join(",");
  if (trusted?.key === key) return trusted.list;
  const list = new net.BlockList();
  for (const range of settings.server.trustedProxies) {
    const [address, prefix] = range.split("/");
    const family = net.isIP(address);
    if (family) list.addSubnet(address, Number(prefix ?? (family === 4 ? 32 : 128)), family === 4 ? "ipv4" : "ipv6");
  }
  trusted = { key, list };
  return list;
}
/** The proxy's header counts only from this machine or from VMSTATION_TRUSTED_PROXIES: a client that reaches the port
 *  directly can write it itself */
function fromTrustedProxy(peer: string): boolean {
  const a = plain(peer);
  const family = net.isIP(a);
  return isLoopback(a) || (family !== 0 && trustedProxyList().check(a, family === 4 ? "ipv4" : "ipv6"));
}
/** Headers that disagree are said once a minute at most: a proxy that passes on a client's own X-Real-IP */
let lastDisagreement = -Infinity;

function fromCloudflare(peer: string): boolean {
  const a = plain(peer);
  const family = net.isIP(a);
  return isLoopback(a) || (family !== 0 && cloudflareList().check(a, family === 4 ? "ipv4" : "ipv6"));
}
const header = (req: http.IncomingMessage, name: string) => {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[v.length - 1] : v ?? "").trim();
};

/** The connection's own address as the rewrite first saw it (rewriteForwarding() replaces the headers it was read from) */
const resolved = new WeakMap<http.IncomingMessage, string>();

/** The address of whoever is at the far end of a request */
export function clientIp(req: http.IncomingMessage): string {
  const known = resolved.get(req);
  if (known !== undefined) return known;
  const peer = req.socket?.remoteAddress ?? "";
  let ip = peer;
  const mode = settings.server.trustProxy;
  if (mode === TrustProxy.Cloudflare) {
    // A client that reaches the port directly can write this header itself, so it only counts from Cloudflare
    const cf = header(req, "cf-connecting-ip");
    if (cf && net.isIP(cf) && fromCloudflare(peer)) ip = cf;
  } else if (mode === TrustProxy.Proxy && fromTrustedProxy(peer)) {
    // One trusted hop. X-Forwarded-For grows from the left with whatever the client sent; the proxy's own entry is the last
    const real = header(req, "x-real-ip");
    const forwarded = header(req, "x-forwarded-for").split(",").map((x) => x.trim()).filter(Boolean).pop() ?? "";
    const named = settings.server.proxyHeader === "x-forwarded-for" ? forwarded : real || forwarded;
    if (real && forwarded && real !== forwarded && Date.now() - lastDisagreement > 60_000) {
      lastDisagreement = Date.now();
      warn(`X-Real-IP (${real}) and the last X-Forwarded-For entry (${forwarded}) disagree: the proxy may be passing on a header the client wrote. Have it set ${settings.server.proxyHeader === "x-forwarded-for" ? "X-Forwarded-For" : "X-Real-IP"} itself (see the README)`);
    }
    if (named && net.isIP(named)) ip = named;
  }
  resolved.set(req, ip);
  return ip;
}

/**
 * Replaces a request's forwarding headers with the one address clientIp() settled on, before colyseus reads the
 * client's address from them (it takes X-Real-IP, then X-Forwarded-For, then the socket). A client can't name its
 * own address to dodge an IP ban.
 */
export function rewriteForwarding(req: http.IncomingMessage) {
  const ip = clientIp(req);
  delete req.headers["x-forwarded-for"];
  req.headers["x-real-ip"] = ip;
}

/** Installs the rewrite on websocket upgrades (before colyseus's handler) and on every express request */
export function installClientIp(server: http.Server, app: express.Express) {
  server.prependListener("upgrade", rewriteForwarding);
  app.use((req, _res, next) => {
    rewriteForwarding(req);
    next();
  });
}

/** An address as bans and limits group it: an IPv6 /64 is one subscriber, who changes the rest at will */
export function ipGroup(address: string): string {
  const a = plain(address);
  if (net.isIP(a) !== 6) return a;
  // Expand to eight groups, keep the first four
  const [head, tail = ""] = a.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = a.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "").toLowerCase()).join(":") + "::/64";
}
