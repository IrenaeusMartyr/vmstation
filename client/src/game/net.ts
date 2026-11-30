// the connection to the server. colyseus does the socket, we do the yelling.
// handles reconnecting when ur wifi flakes out (or when the server reboots between rounds)
import { Client, type Room } from "colyseus.js";
import { C2S } from "@vmstation/shared";

type Handler = (payload: any) => void;

class Net {
  room: Room | null = null;
  private handlers = new Map<string, Handler[]>();
  private client: Client;
  /** set when the server told us to go away (ban, kick). dont auto reconnect then */
  noReconnect = false;
  status: "connecting" | "connected" | "reconnecting" | "dead" = "connecting";
  onStatus: (s: Net["status"], detail?: string) => void = () => {};

  constructor() {
    // in vite dev the page is on :5173 but the game server is on :3000
    const dev = (import.meta as any).env?.DEV;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const host = dev ? `${location.hostname}:3000` : location.host;
    this.client = new Client(`${proto}://${host}`);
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
    const res = await fetch("/api/token");
    if (res.status === 401) {
      location.href = "/signin";
      return;
    }
    const { token } = await res.json();
    try {
      const room = await this.client.join("station", { token });
      this.attach(room);
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      if (msg.startsWith("banned")) {
        this.noReconnect = true;
        location.href = "/signin";
        return;
      }
      this.setStatus("reconnecting", msg);
      setTimeout(() => this.connect(), 3000);
    }
  }

  private attach(room: Room) {
    this.room = room;
    this.setStatus("connected");
    room.onMessage("*", (type, payload) => this.dispatch(String(type), payload));
    room.onLeave((code) => {
      this.room = null;
      if (this.noReconnect) {
        this.setStatus("dead");
        return;
      }
      // the server reboots between rounds. keep trying til it comes back
      this.setStatus("reconnecting", code === 4000 ? "logged in somewhere else" : undefined);
      if (code === 4000) return;
      setTimeout(() => this.connect(), 1500);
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
      // not connected, whatever
    }
  }

  // shortcuts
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
