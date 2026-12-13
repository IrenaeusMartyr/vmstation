// world/Topic() and datums/world_topic.dm: other servers reach this one through /topic, a query string naming the
// handler by one of its keys. Handlers needing the comms key get "Bad Key" without it. send2otherserver() is the
// sending half, every cross_server in turn.
import type { Express } from "express";
import { settings } from "../config";
import { log, LogCategory } from "../log";

interface WorldTopic {
  /** require_comms_key */
  requireCommsKey: boolean;
  /** log: whether the call is written to the topic log */
  log: boolean;
  run(input: Map<string, string>): string | void;
}

const topicHandlers = new Map<string, WorldTopic>();

/** A /datum/world_topic subtype, by its keyword */
export function registerWorldTopic(keyword: string, handler: WorldTopic) {
  if (keyword === "key") throw new Error(`world topic ${keyword}: has keyword 'key'`);
  if (topicHandlers.has(keyword)) throw new Error(`world topic ${keyword}: the same keyword twice`);
  topicHandlers.set(keyword, handler);
}

/** world/Topic(): the first handler whose keyword is among the input's keys */
export function worldTopic(T: string, addr: string): string | void {
  const input = new Map(new URLSearchParams(T));
  let handler: WorldTopic | undefined;
  for (const [keyword, H] of topicHandlers) {
    if (input.has(keyword)) {
      handler = H;
      break;
    }
  }
  if ((!handler || handler.log) && settings.comms.logWorldTopic) log(LogCategory.Topic, `"${T}", from:${addr}`);
  if (!handler) return;
  // TryRun()
  const keyValid = settings.comms.key === input.get("key");
  if (handler.requireCommsKey && !keyValid) return "Bad Key";
  input.delete("key");
  return handler.run(input);
}

/** send2otherserver(): a message for every allied server, the type its handler's keyword */
export function send2otherserver(source: string, msg: string, type = "Ahelp") {
  const commsKey = settings.comms.key;
  if (!commsKey) return;
  const message = new URLSearchParams({ message_sender: source, message: msg, source: `(${settings.comms.crossCommsName})`, key: commsKey });
  const params = `${message.toString()}&${encodeURIComponent(type)}`;
  for (const address of Object.values(settings.comms.crossServer)) {
    // world.Export(): fire and forget
    fetch(`${address}?${params}`).catch(() => undefined);
  }
}

export function installWorldTopicRoute(app: Express) {
  app.get("/topic", (req, res) => {
    const q = req.originalUrl.indexOf("?");
    const out = worldTopic(q >= 0 ? req.originalUrl.slice(q + 1) : "", req.ip ?? "");
    res.type("text/plain").send(out ?? "");
  });
}
