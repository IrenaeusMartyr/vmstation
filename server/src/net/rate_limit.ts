// Fixed-window rate limits for the HTTP routes and the websocket, by whatever key the caller counts on
import type express from "express";
import { clientIp, ipGroup } from "./client_ip";

export class RateLimit {
  private hits = new Map<string, { n: number; reset: number }>();
  constructor(private readonly max: number, private readonly windowMs: number) {}

  /** Counts one more for this key. False once it is over the limit for the window */
  take(key: string, now = Date.now()): boolean {
    let h = this.hits.get(key);
    if (!h || h.reset <= now) {
      if (this.hits.size > 20_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
      h = { n: 0, reset: now + this.windowMs };
      this.hits.set(key, h);
    }
    return ++h.n <= this.max;
  }
}

/** Express middleware: so many requests per window from one address (an IPv6 /64 counts as one) */
export function limitByAddress(max: number, windowMs: number): express.RequestHandler {
  const limit = new RateLimit(max, windowMs);
  return (req, res, next) => {
    if (limit.take(ipGroup(clientIp(req)))) return next();
    res.status(429).type("text/plain").send("slow down");
  };
}
