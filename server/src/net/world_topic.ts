// world/Topic() and datums/world_topic.dm: other servers reach this one through /topic, a query string naming the
// handler by one of its keys. Handlers needing the comms key get "Bad Key" without it. send2otherserver() is the
// sending half, every cross_server in turn.
import type { Express } from "express";
import crypto from "node:crypto";
import { secret, settings } from "../config";
import { log, LogCategory } from "../log";
import { clientIp } from "./client_ip";
import { limitByAddress } from "./rate_limit";

interface WorldTopic {
  /** require_comms_key */
  requireCommsKey: boolean;
  /** log: whether the call is written to the topic log */
  log: boolean;
  run(input: Map<string, string>): string | void;
}

const topicHandlers = new Map<string, WorldTopic>();
/** The header the comms key travels in */
export const COMMS_KEY_HEADER = "x-comms-key";

/** A /datum/world_topic subtype, by its keyword */
export function registerWorldTopic(keyword: string, handler: WorldTopic) {
  if (keyword === "key") throw new Error(`world topic ${keyword}: has keyword 'key'`);
  if (topicHandlers.has(keyword)) throw new Error(`world topic ${keyword}: the same keyword twice`);
  topicHandlers.set(keyword, handler);
}

/** world/Topic(): the first handler whose keyword is among the input's keys */
export function worldTopic(T: string, addr: string, headerKey?: string): string | void {
  const input = new Map(new URLSearchParams(T));
  let handler: WorldTopic | undefined;
  for (const [keyword, H] of topicHandlers) {
    if (input.has(keyword)) {
      handler = H;
      break;
    }
  }
  // The key is never written down, wherever it came
  if ((!handler || handler.log) && settings.comms.logWorldTopic) log(LogCategory.Topic, `"${T.replace(/(^|&)key=[^&]*/g, "$1key=***")}", from:${addr}`);
  if (!handler) return;
  // TryRun(): the key from its header, or from the query string as older servers send it
  const keyValid = commsKeyValid(headerKey ?? input.get("key"));
  if (handler.requireCommsKey && !keyValid) return "Bad Key";
  input.delete("key");
  return handler.run(input);
}

/** The comms key, compared in constant time. With no key configured nothing is valid: an empty key is not a key */
export function commsKeyValid(given: string | undefined): boolean {
  const key = secret("commsKey");
  if (!key || typeof given !== "string") return false;
  const a = crypto.createHash("sha256").update(key).digest();
  const b = crypto.createHash("sha256").update(given).digest();
  return crypto.timingSafeEqual(a, b);
}

/** send2otherserver(): a message for every allied server, the type its handler's keyword */
export function send2otherserver(source: string, msg: string, type = "Ahelp") {
  const commsKey = secret("commsKey");
  if (!commsKey) return;
  const message = new URLSearchParams({ message_sender: source, message: msg, source: `(${settings.comms.crossCommsName})` });
  const params = `${message.toString()}&${encodeURIComponent(type)}`;
  for (const address of Object.values(settings.comms.crossServer)) {
    // The key must never cross the network in the clear
    if (!/^https:/i.test(address) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/i.test(address)) {
      log(LogCategory.Topic, `not sending to ${address}: VMSTATION_CROSS_SERVER addresses must be https`);
      continue;
    }
    // world.Export(): fire and forget
    // the key in a header: query strings end up in proxy and access logs
    fetch(`${address}?${params}`, { headers: { [COMMS_KEY_HEADER]: commsKey }, redirect: "error" }).catch(() => undefined);
  }
}

/** Whether other servers have anything to reach here: only with a comms key set */
export const crossCommsOn = () => !!secret("commsKey");

export function installWorldTopicRoute(app: Express) {
  app.get("/topic", limitByAddress(30, 60_000), (req, res) => {
    // With cross-server comms off there is no /topic at all
    if (!crossCommsOn()) return void res.status(404).end();
    const q = req.originalUrl.indexOf("?");
    const out = worldTopic(q >= 0 ? req.originalUrl.slice(q + 1) : "", clientIp(req), req.get(COMMS_KEY_HEADER));
    res.type("text/plain").send(out ?? "");
  });
}
