// The connection to the server. Colyseus does the socket, we do the yelling.
// Handles reconnecting when your wifi flakes out (or when the server reboots between rounds)
import { Client, type Room } from "@colyseus/sdk";
import { C2S, CloseCode } from "@vmstation/shared";
import { browserTimezone } from "../ui/schedule";

type Handler = (payload: any) => void;

/** How long a dropped connection has to come back before it counts as lost (ms): until then it is tried at once, then
 * every second, and the player isn't told */
export const RECONNECT_GRACE = 3000;
const QUICK_RETRY = 1000;
/** The first try after the server said it is rebooting */
const REBOOT_RETRY = 1500;

/** This is the web admin panel's page (/admin), not the game's */
export const IN_PANEL = document.body.classList.contains("admin-page");

class Net {
  room: Room | null = null;
  private handlers = new Map<string, Handler[]>();
  private client: Client;
  /** set when the server told us to go away (ban, kick). Don't auto reconnect then */
  noReconnect = false;
  status: "connecting" | "connected" | "reconnecting" | "dead" = "connecting";
  onStatus: (s: Net["status"], detail?: string) => void = () => {};
  /** The server said it is rebooting for the next round */
  rebooting = false;
  /** When the connection dropped, until it is back */
  private droppedAt: number | null = null;
  /** Reconnect attempts since the connection was given up for lost, and when the next one fires (for the overlay countdown) */
  attempts = 0;
  nextRetryAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  /** try again in `ms`. the delay backs off a bit so a dead server doesn't get hammered */
  private retry(ms: number, quick = false) {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (!quick) this.attempts++;
    this.nextRetryAt = Date.now() + ms;
    this.retryTimer = setTimeout(() => void this.connect(), ms);
  }
  /** The "reconnect now" button */
  retryNow() {
    if (this.room || this.noReconnect) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    void this.connect();
  }

  constructor() {
    // The game server serves the page too (in dev it runs vite inside itself), so the websocket is on the same host
    const proto = location.protocol === "https:" ? "wss" : "ws";
    this.client = new Client(`${proto}://${location.host}`);
  }

  on(type: string, fn: Handler) {
    const list = this.handlers.get(type) ?? [];
    list.push(fn);
    this.handlers.set(type, list);
  }

  private dispatch(type: string, payload: unknown) {
    for (const fn of this.handlers.get(type) ?? []) {
      try {
        fn(payload);
      } catch (e) {
        console.error(`handler for ${type} blew up`, e);
      }
    }
  }

  async connect() {
    this.setStatus(this.room ? "reconnecting" : "connecting");
    try {
      // The token fetch fails too while the server is down, so it lives inside the try
      const res = await fetch("/api/token");
      if (res.status === 401) {
        location.href = "/signin";
        return;
      }
      const { token } = await res.json();
      const room = await this.client.join("station", { token, panel: IN_PANEL, timezone: browserTimezone() });
      this.attach(room);
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      if (msg.startsWith("not an admin")) {
        this.noReconnect = true;
        location.href = "/game";
        return;
      }
      // Closed by the server schedule: the sign-in page counts down to opening time
      if (msg.startsWith("banned") || msg.startsWith("server closed")) {
        this.noReconnect = true;
        location.href = "/signin";
        return;
      }
      this.setStatus("reconnecting", /fetch|network|json/i.test(msg) ? "the server isn't answering yet" : msg);
      const quick = !this.rebooting && this.droppedAt !== null && Date.now() - this.droppedAt < RECONNECT_GRACE;
      this.retry(quick ? QUICK_RETRY : Math.min(15_000, 2000 + this.attempts * 1000), quick);
    }
  }

  private attach(room: Room) {
    this.room = room;
    this.attempts = 0;
    this.droppedAt = null;
    this.rebooting = false;
    // The server holds no seat for a dropped connection: coming back is an ordinary join with a new ticket (retry())
    room.reconnection.enabled = false;
    this.setStatus("connected");
    room.onMessage("*", (type, payload) => this.dispatch(String(type), payload));
    room.onLeave((code) => {
      this.room = null;
      if (this.noReconnect) {
        this.setStatus("dead");
        return;
      }
      // The server reboots between rounds. Keep trying until it comes back
      if (code === CloseCode.LoggedInElsewhere) {
        this.setStatus("dead", "you logged in somewhere else");
        return;
      }
      this.droppedAt = Date.now();
      this.setStatus("reconnecting");
      if (this.rebooting) this.retry(REBOOT_RETRY);
      else this.retry(0, true);
    });
  }

  private setStatus(s: Net["status"], detail?: string) {
    this.status = s;
    this.onStatus(s, detail);
  }

  send(type: string, payload: unknown = {}) {
    try {
      this.room?.send(type, payload);
    } catch {
      // Not connected, whatever
    }
  }

  // Shortcuts
  move(dir: number) {
    this.send(C2S.move, { dir });
  }
  verb(name: string, args: Record<string, unknown> = {}) {
    this.send(C2S.verb, { name, args });
  }
  hud(action: string, extra: Record<string, unknown> = {}) {
    this.send(C2S.hud, { action, ...extra });
  }
  ui(id: string, action: string, params: Record<string, unknown> = {}) {
    this.send(C2S.ui, { id, action, params });
  }
}

export const net = new Net();
