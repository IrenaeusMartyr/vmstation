// The chat's server half, from goonchat's browserOutput.dm: the chatOutput each client has, answering the chat's
// Topic() calls (doneLoading, ping, debug, analyzeClientData, setMusicVolume), sending it instructions and data
// (ehjax_send: pangs, the IC filter's regexes, the client's connection details, admin music), and SSping, which
// pangs every client's chat every three seconds so it can tell the connection is alive and time a ping
import { S2C } from "@vmstation/shared";
import type { Player } from "../net/player";
import { world } from "../engine/world";
import { Subsystem, Master } from "../controllers/master";
import { game } from "./hooks";
import { icFilter } from "./ic_filter";
import { messageAdmins } from "./announce";
import { keyName } from "./investigate";
import { log, LogCategory, info } from "../log";

/** GLOB.is_http_protocol */
const IS_HTTP_PROTOCOL = /^https?:\/\//i;

/** One row of the chat's saved connection history */
interface ConnectionRow {
  userkey?: string;
  /** Histories saved before the ckey to userkey rename name the key "ckey" */
  ckey?: string;
  ip?: string;
  compid?: string;
}

/** /datum/chatOutput */
export class ChatOutput {
  /** Has the client loaded the browser output area? */
  loaded = false;
  /** Has the client sent a cookie for analysis */
  cookieSent = false;
  /** Contains the connection history passed from chat cookie */
  connectionHistory: ConnectionRow[] = [];

  constructor(readonly owner: Player) {}

  /** Topic(): the chat calling one of our procs */
  async topic(proc: string, params: Record<string, unknown>) {
    let data: string | null = null;
    switch (proc) {
      case "doneLoading":
        this.doneLoading();
        break;
      case "debug":
        this.debug(String(params.error ?? ""));
        break;
      case "ping":
        data = this.ping();
        break;
      case "analyzeClientData":
        await this.analyzeClientData(String(params.cookie ?? ""));
        break;
      case "setMusicVolume":
        await this.setMusicVolume(String(params.volume ?? ""));
        break;
    }
    if (data) this.ehjaxSend(data);
  }

  /** doneLoading(): called on chat output done-loading by JS */
  doneLoading() {
    if (this.loaded) return;
    this.loaded = true;
    this.sendClientData();
    this.syncRegex();
  }

  /** syncRegex(): the IC filter's words shown in bold in the warning a filtered message gets */
  syncRegex() {
    const regexes: Record<string, [string, string, string]> = {};
    if (icFilter.regex) regexes.show_filtered_ic_chat = [icFilter.regex.source, "ig", "<span class='boldwarning'>$1</span>"];
    if (Object.keys(regexes).length) this.ehjaxSend({ syncRegex: regexes });
  }

  /** ehjax_send() */
  ehjaxSend(data: string | Record<string, unknown>) {
    this.owner.send(S2C.chatEhjax, typeof data === "string" ? data : JSON.stringify(data));
  }

  /** sendMusic(): admin music, by http(s) only */
  sendMusic(music: string, extraData: { pitch?: number; start?: number; end?: number } | null = null) {
    if (!IS_HTTP_PROTOCOL.test(music)) return;
    const musicData: Record<string, unknown> = { adminMusic: encodeURIComponent(encodeURIComponent(music)) };
    if (extraData && Object.keys(extraData).length) {
      musicData.musicRate = extraData.pitch;
      musicData.musicSeek = extraData.start;
      musicData.musicHalt = extraData.end;
    }
    this.ehjaxSend(musicData);
  }

  /** stopMusic() */
  stopMusic() {
    this.ehjaxSend("stopMusic");
  }

  /** setMusicVolume(): the chat's slider is the admin music volume preference */
  async setMusicVolume(volume = "") {
    if (!volume) return;
    const { setAdminMusicVolume } = await import("./preferences");
    setAdminMusicVolume(this.owner, Number(volume) || 0);
  }

  /** sendClientData(): the client's connection details, for the chat to save */
  sendClientData() {
    this.ehjaxSend({ clientData: { userkey: this.owner.userkey, ip: this.owner.ip, compid: "" } });
  }

  /** analyzeClientData(): the connection history the chat saved; one from a banned account is reported */
  async analyzeClientData(cookie = "") {
    if (!cookie) return;
    if (cookie !== "none") {
      let connData: { connData?: ConnectionRow[] } | null = null;
      try {
        connData = JSON.parse(cookie);
      } catch {
        connData = null;
      }
      if (connData && typeof connData === "object" && Array.isArray(connData.connData) && connData.connData.length) {
        this.connectionHistory = connData.connData.map((row) => (row && typeof row === "object" && !row.userkey && row.ckey ? { userkey: row.ckey, ip: row.ip, compid: row.compid } : row));
        let found: ConnectionRow | null = null;
        for (let i = this.connectionHistory.length - 1; i >= 0; i--) {
          const row = this.connectionHistory[i];
          // Passed malformed history object (there is no computer id outside BYOND)
          if (!row || typeof row !== "object" || !row.userkey || !row.ip) return;
          if (await game.checkBan(String(row.userkey), String(row.ip))) {
            found = row;
            break;
          }
        }
        // Uh oh this fucker has a history of playing on a banned account!!
        if (found) {
          const who = keyName(this.owner.mob ?? this.owner.userkey);
          messageAdmins(`${who} has a cookie from a banned account! (Matched: ${found.userkey}, ${found.ip}, ${found.compid ?? ""})`);
          log(LogCategory.AdminPrivate, `${who} has a cookie from a banned account! (Matched: ${found.userkey}, ${found.ip}, ${found.compid ?? ""})`);
        }
      }
    }
    this.cookieSent = true;
  }

  /** ping(): called by the js client every time it's panged */
  ping() {
    return "pong";
  }

  /** debug(): called by the js client on a js error */
  debug(error: string) {
    info(`[${new Date().toISOString().slice(0, 19).replace("T", " ")}] Client: ${this.owner.key ?? this.owner.userkey} triggered JS error: ${error.slice(0, 1000)}`);
  }
}

const outputs = new WeakMap<Player, ChatOutput>();
/** client.chatOutput */
export function chatOutputOf(p: Player): ChatOutput {
  let C = outputs.get(p);
  if (!C) outputs.set(p, (C = new ChatOutput(p)));
  return C;
}

/** SSping: every three seconds a "pang" (or a "softPang" for whoever's idled three seconds) to every loaded chat */
class PingSubsystem extends Subsystem {
  name = "Ping";
  override wait = 30;
  fire() {
    for (const C of world.players) {
      if (!C.connected) continue;
      const out = chatOutputOf(C);
      if (!out.loaded) continue;
      // softPang isn't handled anywhere but it'll always reset the opts.lastPang.
      out.ehjaxSend(C.isAfk(2900) ? "softPang" : "pang");
    }
  }
}
export const SSping = new PingSubsystem();
Master.add(SSping);

/** SSserver_maint's Shutdown(): every chat is told the server is restarting */
export function chatRoundRestart() {
  for (const C of world.players) if (C.connected) chatOutputOf(C).ehjaxSend("roundrestart");
}
