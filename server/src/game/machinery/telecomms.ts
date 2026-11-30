// telecomms, the real chain. ported from machinery/telecomms/*. a subspace radio message goes:
// receiver (or a relay on another z, via the hub) -> hub -> bus -> processor (decompresses it, skip it and the
// message comes out garbled) -> bus -> server (logs it) -> hub -> broadcasters (and relays) -> every radio on
// those z levels. machines link up by matching autolinker tags within 20 tiles (hubs and relays reach any z).
// cut power to a bus and its departments go dark. kill the processors and everyone sounds like a fax machine
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN, EMPED } from "./machinery";
import { Computer } from "./computer";
import { openUI, type UIHost } from "../ui";
import { stationTime, pick, prob } from "../util";
import { log, LogCategory } from "../../log";

const MIN_FREQ = 1441, MAX_FREQ = 1489;

export interface LogEntry {
  name: string;
  job: string;
  message: string;
  freq: number;
  time: string;
  corrupt: boolean;
}

export class Telecomms extends Machinery {
  override type = "/obj/machinery/telecomms";
  autolinkers: string[] = [];
  freqListening: number[] = [];
  network = "NULL";

  longRangeLink = false;
  /** the panel power toggle (on = toggled && powered && not broken/emped) */
  toggled = true;
  links = new Set<Telecomms>();
  traffic = 0;
  /** comms blackout event */
  emped = false;
  override initialize() {
    super.initialize();
    // Original presets that listen to every common frequency
    if (this.isType("/obj/machinery/telecomms/receiver/preset_right") || this.isType("/obj/machinery/telecomms/bus/preset_four")) {
      for (let f = MIN_FREQ; f <= MAX_FREQ; f += 2) if (!this.freqListening.includes(f)) this.freqListening.push(f);
    }
    if (this.isType("/obj/machinery/telecomms/hub") || this.isType("/obj/machinery/telecomms/relay")) this.longRangeLink = true;
    if (this.mapId && typeof this.mapId === "string") this.name = this.mapId;
    this.updateIcon();
  }
  lateInitialize() {
    for (const a of world.atoms.values()) if (a instanceof Telecomms) this.addLink(a);
  }
  addLink(t: Telecomms) {
    if (t === this) return;
    const same = t.z === this.z && Math.max(Math.abs(t.x - this.x), Math.abs(t.y - this.y)) <= 20;
    if (!same && !(this.longRangeLink && t.longRangeLink)) return;
    if (this.autolinkers.some((a) => t.autolinkers.includes(a))) {
      this.links.add(t);
      t.links.add(this);
    }
  }
  get on() {
    return this.toggled && !(this.stat & (BROKEN | NOPOWER | EMPED)) && !this.emped;
  }
  listens(freq: number) {
    return !this.freqListening.length || this.freqListening.includes(freq);
  }
  linked<T extends Telecomms>(cls: abstract new (...a: never[]) => T, freq?: number): T[] {
    return [...this.links].filter((m): m is T => m instanceof cls && m.on && (freq === undefined || m.listens(freq)) && (m.z === this.z || this.longRangeLink || m.longRangeLink));
  }
  base() {
    return String(this.iconState).replace(/(_o)?(_off)?$/, "");
  }
  override updateIconState() {
    const b = this.base();
    this.iconState = `${b}${this.panelOpen ? "_o" : ""}${this.on ? "" : "_off"}`;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [];
  }
  // ---- the multitool menu (original machine_interactions.dm): power, frequencies ----
  uiKind = "tcommsmachine";
  uiSize: [number, number] = [380, 360];
  override attackHand(user: Mob) {
    if (!user.getActiveHeld()?.isTool("multitool") && !user.isType("/mob/living/silicon")) return user.toChat("<span class='warning'>You need a multitool to configure this.</span>"), true;
    openUI(user, this);
    return true;
  }
  uiData() {
    return { name: this.name, on: this.on, toggled: this.toggled, network: this.network, freqs: this.freqListening.map((f) => (f / 10).toFixed(1)), links: [...this.links].map((l) => l.name), traffic: this.traffic };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!user.getActiveHeld()?.isTool("multitool") && !user.isType("/mob/living/silicon")) return false;
    if (action === "toggle") {
      this.toggled = !this.toggled;
      log(LogCategory.Game, `${user.ckey} toggled ${this.name} ${this.toggled ? "on" : "off"}`);
      this.updateIcon();
      return true;
    }
    if (action === "addfreq") {
      const f = Math.round(Number(params.value) * 10);
      if (f >= 1201 && f <= 1599 && !this.freqListening.includes(f)) this.freqListening.push(f);
      return true;
    }
    if (action === "delfreq") {
      const f = Math.round(Number(params.value) * 10);
      this.freqListening = this.freqListening.filter((x) => x !== f);
      return true;
    }
    return false;
  }
}
export class Receiver extends Telecomms {
  override type = "/obj/machinery/telecomms/receiver";
}
export class Hub extends Telecomms {
  override type = "/obj/machinery/telecomms/hub";
}
export class Bus extends Telecomms {
  override type = "/obj/machinery/telecomms/bus";
  changeFrequency = 0;
}
export class Processor extends Telecomms {
  override type = "/obj/machinery/telecomms/processor";
  processMode = true;
}
export class Server extends Telecomms {
  override type = "/obj/machinery/telecomms/server";
  logEntries: LogEntry[] = [];
  totalTraffic = 0;
  log(e: LogEntry) {
    this.logEntries.push(e);
    if (this.logEntries.length > 400) this.logEntries.shift();
    this.totalTraffic++;
  }
}
export class Broadcaster extends Telecomms {
  override type = "/obj/machinery/telecomms/broadcaster";
}
export class Relay extends Telecomms {
  override type = "/obj/machinery/telecomms/relay";
  broadcasting = true;
  receiving = true;
}

export interface Transmission {
  delivered: boolean;
  levels: Set<number>;
  /** >0 = the processors were skipped, message comes out garbled */
  compression: number;
}

/** does this station have a telecomms network at all? (no tcomms = radios just work, like the minimaps) */
export function hasTelecomms(): boolean {
  for (const a of world.atoms.values()) if (a instanceof Telecomms && a.z === world.stationZ) return true;
  return false;
}

/** run a message through the network. Original receiver.receive_signal -> ... -> broadcaster.receive_information */
export function transmit(sourceZ: number, freq: number, entry: Omit<LogEntry, "freq" | "time" | "corrupt">): Transmission {
  const out: Transmission = { delivered: false, levels: new Set(), compression: 35 + Math.floor(Math.random() * 31) };
  let processed = false;
  const served = new Set<Server>();
  const hubOut = (h: Hub) => {
    for (const r of h.linked(Relay)) if (r.broadcasting) out.levels.add(r.z);
    for (const b of h.linked(Broadcaster)) {
      out.delivered = true;
      out.levels.add(b.z);
    }
  };
  const busRoute = (bus: Bus) => {
    if (bus.linked(Processor, freq).some((p) => p.processMode)) processed = true;
    // Original try_send: the right server, else a hub, else a broadcaster
    const servers = bus.linked(Server, freq);
    if (servers.length) {
      for (const s of servers) {
        served.add(s);
        const hubs = s.linked(Hub, freq);
        if (hubs.length) hubs.forEach(hubOut);
        else for (const b of s.linked(Broadcaster)) {
          out.delivered = true;
          out.levels.add(b.z);
        }
      }
      return;
    }
    const hubs = bus.linked(Hub, freq);
    if (hubs.length) return hubs.forEach(hubOut);
    for (const b of bus.linked(Broadcaster)) {
      out.delivered = true;
      out.levels.add(b.z);
    }
  };
  for (const a of world.atoms.values()) {
    if (!(a instanceof Receiver) || !a.on || !a.listens(freq)) continue;
    // can this receiver hear the source z? its own z, or any receiving relay its hub knows about
    const hubs = a.linked(Hub, freq);
    const hears = a.z === sourceZ || hubs.some((h) => h.linked(Relay).some((r) => r.receiving && r.z === sourceZ));
    if (!hears) continue;
    a.traffic++;
    if (hubs.length) for (const h of hubs) h.linked(Bus, freq).forEach(busRoute);
    else a.linked(Bus, freq).forEach(busRoute);
  }
  if (processed) out.compression = 0;
  const corrupt = out.compression > 0;
  for (const s of served) s.log({ ...entry, freq, time: stationTime(world.time), corrupt, ...(corrupt ? { name: gibberish(entry.name, out.compression + 50), job: gibberish(entry.job, out.compression + 50), message: gibberish(entry.message, out.compression + 50) } : {}) });
  return out;
}

/** Original Gibberish() */
export function gibberish(t: string, p: number) {
  let s = "";
  for (const ch of t) {
    let letter = ch;
    if (prob(50)) {
      if (p >= 70) letter = "";
      for (let j = 0, n = Math.floor(Math.random() * 3); j < n; j++) letter += pick(["#", "@", "*", "&", "%", "$", "/", "<", ">", ";", "*", "*", "*", "*", "*", "*", "*"]);
    }
    s += letter;
  }
  return s;
}

// ---- the consoles: telecomms monitor (network map) and server log browser ----
export class TelecommsMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/telecomms/monitor";
  network = "tcommsat";
  uiKind = "tcommsmonitor";
  uiSize: [number, number] = [460, 520];
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const machines = [...world.atoms.values()].filter((a): a is Telecomms => a instanceof Telecomms && a.network === this.network && a.z === this.z);
    return { network: this.network, machines: machines.map((m) => ({ id: m.id, name: m.name, on: m.on, kind: m.type.split("/")[3], freqs: m.freqListening.length > 20 ? "all common" : m.freqListening.map((f) => (f / 10).toFixed(1)).join(", ") || "all", links: [...m.links].map((l) => l.name), traffic: m.traffic })) };
  }
  uiAct(_u: Mob, action: string, params: Record<string, unknown>) {
    if (action === "network") {
      this.network = String(params.value ?? "").replace(/[^\w]/g, "").slice(0, 15) || "tcommsat";
      return true;
    }
    return false;
  }
}
export class ServerLogBrowser extends Computer implements UIHost {
  override type = "/obj/machinery/computer/telecomms/server";
  selected: number | null = null;
  uiKind = "tcommslogs";
  uiSize: [number, number] = [520, 560];
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const servers = [...world.atoms.values()].filter((a): a is Server => a instanceof Server && a.z === this.z);
    const s = servers.find((x) => x.id === this.selected) ?? null;
    return { servers: servers.map((x) => ({ id: x.id, name: x.name, on: x.on, traffic: x.totalTraffic })), selected: s ? { name: s.name, logs: s.logEntries.slice(-60).reverse() } : null };
  }
  uiAct(_u: Mob, action: string, params: Record<string, unknown>) {
    if (action === "select") this.selected = Number(params.id) || null;
    else if (action === "clear") {
      const s = world.get(Number(params.id));
      if (s instanceof Server) s.logEntries = [];
    } else return false;
    return true;
  }
}

registerType("/obj/machinery/telecomms", Telecomms);
registerType("/obj/machinery/telecomms/receiver", Receiver);
registerType("/obj/machinery/telecomms/hub", Hub);
registerType("/obj/machinery/telecomms/bus", Bus);
registerType("/obj/machinery/telecomms/processor", Processor);
registerType("/obj/machinery/telecomms/server", Server);
registerType("/obj/machinery/telecomms/broadcaster", Broadcaster);
registerType("/obj/machinery/telecomms/relay", Relay);
registerType("/obj/machinery/computer/telecomms/monitor", TelecommsMonitor);
registerType("/obj/machinery/computer/telecomms/server", ServerLogBrowser);
