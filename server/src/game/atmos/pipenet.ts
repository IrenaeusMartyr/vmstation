// Pipe networks. Ported (simplified) from modules/atmospherics/machinery + datum_pipeline.dm.
// After the maps load, every pipe and atmos component figures out what its neighbours are, connected pipes
// become pipelines (one shared gas mixture each), and components move gas between pipelines and rooms:
// Vents push the distro into rooms, scrubbers pull the bad stuff into the waste loop, pumps/filters/mixers
// in atmospherics shuffle it all around. vents/scrubbers that aren't hooked to any pipe keep the old
// "always fed" behaviour so ruins and odd maps still breathe
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { GasMixture, R_IDEAL_GAS_EQUATION, ONE_ATMOSPHERE, T20C, TCMB, GASES, GAS_PATHS } from "./gas";
import { airOf, SSair } from "./air";
import { Pipe } from "./pipes";
import { Subsystem, Master } from "../../controllers/master";
import { openUI } from "../ui";
import { log, LogCategory } from "../../log";

const N = 1, S = 2, E = 4, W = 8;
const CARDINALS = [N, S, E, W];
const opp = (d: number) => ({ 1: 2, 2: 1, 4: 8, 8: 4 }[d] ?? 0);
/** Byond turn(dir, angle) for cardinals. Positive = counter clockwise */
const turn = (d: number, angle: number) => {
  const ccw = [N, W, S, E];
  const i = ccw.indexOf(d);
  if (i < 0) return d;
  const steps = (((angle / 90) % 4) + 4) % 4;
  return ccw[(i + steps) % 4];
};
const MAX_PIPE_PRESSURE = 4500;
const PIPE_VOLUME = 70;

/** Anything that plugs into pipes: pipes themselves and the components */
type Device = Machinery & { pipingLayer?: number };

export class Pipeline {
  air = new GasMixture(PIPE_VOLUME);
  pipes: Pipe[] = [];
  heatExchangers: Pipe[] = [];
}

/** Which directions a device connects in, in order (node1, node2, node3 for components) */
export function nodeDirs(d: Device): number[] {
  const dir = d.dir || S;
  const t = d.type;
  if (t.includes("/pipe/manifold4w") || t.includes("/heat_exchanging/manifold4w")) return CARDINALS;
  if (t.includes("/pipe/manifold") || t.includes("/heat_exchanging/manifold")) return CARDINALS.filter((c) => c !== dir);
  if (t.includes("/pipe/")) {
    // Straight pipes face one way and connect both ends, bent ones use the diagonal dir as the two ends
    if (CARDINALS.includes(dir)) return [dir, opp(dir)];
    return CARDINALS.filter((c) => dir & c);
  }
  if (t.includes("/components/unary/")) return [dir];
  // Circulators plug in at their sides: node1 (the outlet) and node2 (the inlet), swapped when flipped
  if (t.includes("/binary/circulator")) return (d as unknown as { flipped?: boolean }).flipped ? [turn(dir, 270), turn(dir, 90)] : [turn(dir, 90), turn(dir, 270)];
  if (t.includes("/components/binary/")) return [opp(dir), dir]; // node1 = in (back), node2 = out (front)
  if (t.includes("/components/trinary/")) {
    const flipped = !!(d as unknown as { flipped?: boolean }).flipped || t.includes("flipped");
    let n1 = turn(dir, 180);
    const n2 = turn(dir, -90);
    let n3 = dir;
    if (flipped) {
      n1 = turn(n1, 180);
      n3 = turn(n3, 180);
    }
    return [n1, n2, n3];
  }
  return [];
}

function layerOf(d: Device) {
  // a lot of layer variants only say it in the type name (vent_scrubber/on/layer3)
  const m = d.type.match(/\/layer([123])(?:\/|$)/);
  return m ? Number(m[1]) : Number(d.pipingLayer ?? 2);
}
function layersMatch(a: Device, b: Device) {
  return a.type.includes("layer_manifold") || b.type.includes("layer_manifold") || layerOf(a) === layerOf(b);
}

/** findConnecting(): the device plugged into this one's node in that direction, on the same layer */
export function findConnecting(d: Device, dir: number): Device | null {
  if (!nodeDirs(d).includes(dir)) return null;
  const t = d.getTurf()?.getStep(dir);
  if (!t) return null;
  for (const o of t.contents) {
    if (!(o instanceof Machinery) || o === d || !o.type.startsWith("/obj/machinery/atmospherics/")) continue;
    if (nodeDirs(o).includes(opp(dir)) && layersMatch(d, o)) return o;
  }
  return null;
}

export const pipenet = {
  /** Component -> the pipeline on each of its nodes (null = nothing plugged in) */
  nodes: new Map<Device, (Pipeline | null)[]>(),
  pipelines: [] as Pipeline[],
};

/** Which pipeline a pipe belongs to (meters, analyzers) */
const pipeLines = new Map<Pipe, Pipeline>();
export function pipelineOf(p: Pipe): Pipeline | null {
  return pipeLines.get(p) ?? null;
}

/** Wire up everything. Called once all maps are loaded */
export function buildPipenets() {
  const devices = [...world.instancesOf(Machinery)].filter((a) => a.type.startsWith("/obj/machinery/atmospherics/") && !!a.getTurf());
  const at = new Map<string, Device[]>();
  for (const d of devices) {
    const t = d.getTurf()!;
    const k = `${t.x},${t.y},${t.z}`;
    if (!at.has(k)) at.set(k, []);
    at.get(k)!.push(d);
  }
  const neighbour = (d: Device, dir: number): Device | null => {
    const t = d.getTurf()!.getStep(dir);
    if (!t) return null;
    for (const o of at.get(`${t.x},${t.y},${t.z}`) ?? []) if (o !== d && nodeDirs(o).includes(opp(dir)) && layersMatch(d, o)) return o;
    return null;
  };
  // pipes flood fill into pipelines
  const lineOf = pipeLines;
  lineOf.clear();
  pipenet.pipelines = [];
  for (const d of devices) {
    if (!(d instanceof Pipe) || lineOf.has(d)) continue;
    const line = new Pipeline();
    const stack: Pipe[] = [d];
    lineOf.set(d, line);
    while (stack.length) {
      const p = stack.pop()!;
      line.pipes.push(p);
      if (p.type.includes("heat_exchanging")) line.heatExchangers.push(p);
      for (const dir of nodeDirs(p)) {
        const n = neighbour(p, dir);
        if (n instanceof Pipe && !lineOf.has(n)) {
          lineOf.set(n, line);
          stack.push(n);
        }
      }
    }
    line.air = new GasMixture(PIPE_VOLUME * line.pipes.length);
    line.air.temperature = T20C;
    pipenet.pipelines.push(line);
  }
  // Components grab the pipeline on each node. Two components touching directly share a tiny pipeline
  pipenet.nodes.clear();
  const direct = new Map<string, Pipeline>();
  for (const d of devices) {
    if (d instanceof Pipe) continue;
    const nodes = nodeDirs(d).map((dir) => {
      const n = neighbour(d, dir);
      if (!n) return null;
      if (n instanceof Pipe) return lineOf.get(n) ?? null;
      const key = [d.id, n.id].sort().join("-");
      if (!direct.has(key)) {
        const line = new Pipeline();
        line.air = new GasMixture(200);
        direct.set(key, line);
        pipenet.pipelines.push(line);
      }
      return direct.get(key)!;
    });
    pipenet.nodes.set(d, nodes);
  }
  log(LogCategory.Game, `pipenets built: ${pipenet.pipelines.length} pipelines, ${pipenet.nodes.size} components`);
}

/** pipes got added or removed (wrench, RPD, explosion...): rebuild everything but keep the gas where it was.
 * Each pipe takes its slice of its old line, and each component pair keeps its little shared line */
export function rebuildPipenets() {
  const pipeShare = new Map<Pipe, GasMixture>();
  for (const line of pipenet.pipelines) {
    if (!line.pipes.length || line.air.totalMoles() <= 0) continue;
    const per = 1 / line.pipes.length;
    for (const p of line.pipes) if (!p.destroyed) pipeShare.set(p, line.air.copy().removeRatio(per));
  }
  buildPipenets();
  for (const line of pipenet.pipelines) for (const p of line.pipes) {
    const g = pipeShare.get(p);
    if (g) line.air.merge(g);
  }
}

export function nodesOf(d: Device): (Pipeline | null)[] {
  return pipenet.nodes.get(d) ?? [];
}

/** moles that bring `mix` from its pressure up to `target` kPa */
function molesFor(mix: GasMixture, target: number, temp = mix.temperature || T20C) {
  return Math.max(0, ((target - mix.pressure()) * mix.volume) / (R_IDEAL_GAS_EQUATION * Math.max(TCMB, temp)));
}

/** Pump: push gas from `from` into `to` until `to` hits target pressure */
function pumpTo(from: GasMixture, to: GasMixture, target: number) {
  if (to.pressure() >= target || from.totalMoles() <= 0) return 0;
  const want = Math.min(molesFor(to, target, from.temperature), from.totalMoles());
  if (want <= 0) return 0;
  to.merge(from.remove(want));
  return want;
}

/** gas flows from high pressure to low pressure until they're even (valves, passive gates) */
function equalize(a: GasMixture, b: GasMixture, ratio = 0.5) {
  a.share(b, ratio);
}

class PipenetSubsystem extends Subsystem {
  name = "Pipenets";
  override wait = 10; // 1 second
  fire() {
    // Heat exchange pipes dump their heat into space (or the room they're in)
    for (const line of pipenet.pipelines) {
      if (!line.heatExchangers.length || line.air.totalMoles() <= 0) continue;
      for (const p of line.heatExchangers) {
        const t = p.getTurf();
        const env = airOf(t);
        if (!env) line.air.temperature += (TCMB - line.air.temperature) * 0.02 / Math.max(1, line.heatExchangers.length / 10);
        else {
          const avg = (line.air.temperature + env.temperature) / 2;
          line.air.temperature += (avg - line.air.temperature) * 0.05;
        }
      }
    }
  }
}
export const SSpipenet = Master.add(new PipenetSubsystem());

// ---- components ----
export abstract class Component extends Machinery {
  on = false;
  pipingLayer = 2;
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  nodes() {
    return nodesOf(this);
  }
  uiKind = "tgui_page";
  uiSize: [number, number] = [340, 160];
  /** The rows of the device's window (the original atmos_* tgui templates) */
  uiRows(): string[] {
    return [row("Power", `${btn("power", "On", {}, this.on)} ${btn("power", "Off", {}, !this.on)}`)];
  }
  uiData() {
    return { html: `<div class='statusDisplay'>${this.uiRows().join("")}<div class='clearBoth'></div></div>` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const v = Number(params.value);
    switch (action) {
      case "power":
        this.on = !this.on;
        log(LogCategory.Game, `${user.ckey} turned ${this.on ? "on" : "off"} ${this.name} at ${this.x},${this.y}`);
        break;
      case "pressure":
        if ("targetPressure" in this) (this as unknown as BinaryPump).targetPressure = params.max ? MAX_PIPE_PRESSURE : Number.isFinite(v) ? Math.max(0, Math.min(MAX_PIPE_PRESSURE, v)) : (this as unknown as BinaryPump).targetPressure;
        break;
      case "rate":
        if ("transferRate" in this) (this as unknown as VolumePump).transferRate = params.max ? 200 : Number.isFinite(v) ? Math.max(0, Math.min(200, v)) : (this as unknown as VolumePump).transferRate;
        break;
      default:
        return this.deviceAct(user, action, params);
    }
    this.updateIcon();
    return true;
  }
  /** Device-specific controls */
  deviceAct(_user: Mob, _action: string, _params: Record<string, unknown>): boolean {
    return false;
  }
  override attackHand(user: Mob) {
    if (this.stat & BROKEN) return false;
    openUI(user, this);
    return true;
  }
}

/** A tgui LabeledList row */
const row = (label: string, value: string) => `<div class='line'><div class='statusLabel'>${label}:</div><div class='statusValue'>${value}</div></div>`;
/** A tgui button: selected ones are green */
const btn = (act: string, label: string, params: Record<string, unknown> = {}, selected = false, extra = "") => `<a href='#' class='${selected ? "linkOn" : ""}' data-act='${act}' data-p='${escapeHtml(JSON.stringify(params))}'${extra}>${label}</a>`;

export class BinaryPump extends Component {
  override type = "/obj/machinery/atmospherics/components/binary/pump";
  targetPressure = ONE_ATMOSPHERE;
  override updateIconState() {
    this.iconState = this.on && !(this.stat & NOPOWER) ? "pump_on" : "pump_off";
  }
  override uiRows() {
    return [...super.uiRows(), row("Output Pressure", `${btn("pressure", `${Math.round(this.targetPressure)} kPa`, {}, false, " data-prompt='Output pressure (kPa):'")} ${btn("pressure", "Max", { max: 1 }, this.targetPressure >= MAX_PIPE_PRESSURE)}`)];
  }
  override process() {
    super.process(1);
    const [a, b] = this.nodes();
    if (this.on && a && b && !(this.stat & NOPOWER)) pumpTo(a.air, b.air, Math.min(this.targetPressure, MAX_PIPE_PRESSURE));
    return undefined;
  }
}

export class VolumePump extends Component {
  override type = "/obj/machinery/atmospherics/components/binary/volume_pump";
  transferRate = 200;
  override updateIconState() {
    this.iconState = this.on && !(this.stat & NOPOWER) ? "volpump_on" : "volpump_off";
  }
  override uiRows() {
    return [...super.uiRows(), row("Transfer Rate", `${btn("rate", `${Math.round(this.transferRate)} L/s`, {}, false, " data-prompt='Transfer rate (L/s):'")} ${btn("rate", "Max", { max: 1 }, this.transferRate >= 200)}`)];
  }
  override process() {
    super.process(1);
    const [a, b] = this.nodes();
    if (!this.on || !a || !b || this.stat & NOPOWER || b.air.pressure() > MAX_PIPE_PRESSURE) return undefined;
    const ratio = Math.min(1, (this.transferRate * 2) / Math.max(1, a.air.volume));
    b.air.merge(a.air.removeRatio(ratio));
    return undefined;
  }
}

export class PassiveGate extends Component {
  override type = "/obj/machinery/atmospherics/components/binary/passive_gate";
  targetPressure = ONE_ATMOSPHERE;
  override updateIconState() {
    this.iconState = this.on ? "passgate_on" : "passgate_off";
  }
  override process() {
    super.process(1);
    const [a, b] = this.nodes();
    if (this.on && a && b && a.air.pressure() > b.air.pressure() && b.air.pressure() < this.targetPressure) pumpTo(a.air, b.air, Math.min(this.targetPressure, a.air.pressure()));
    return undefined;
  }
}

export class Valve extends Component {
  override type = "/obj/machinery/atmospherics/components/binary/valve";
  open = false;
  override initialize() {
    super.initialize();
    this.on = this.open || this.type.includes("/open");
  }
  override updateIconState() {
    const base = this.type.includes("digital") ? "dvalve" : "mvalve";
    this.iconState = `${base}${this.on ? 1 : 0}`;
  }
  /** Manual valves just turn by hand */
  override attackHand(user: Mob) {
    if (this.stat & BROKEN) return false;
    this.on = !this.on;
    user.visibleMessage(`${escapeHtml(user.name)} ${this.on ? "opens" : "closes"} ${escapeHtml(this.name)}.`, `<span class='notice'>You ${this.on ? "open" : "close"} ${escapeHtml(this.name)}.</span>`);
    log(LogCategory.Game, `${user.ckey} ${this.on ? "opened" : "closed"} ${this.name} at ${this.x},${this.y}`);
    this.updateIcon();
    return true;
  }
  override process() {
    super.process(1);
    const [a, b] = this.nodes();
    if (this.on && a && b) equalize(a.air, b.air);
    return undefined;
  }
}


export class GasFilter extends Component {
  override type = "/obj/machinery/atmospherics/components/trinary/filter";
  transferRate = 200;
  filterType = "";
  flipped = false;
  gasId() {
    const f = String(this.filterType ?? "");
    return GAS_PATHS[f] ?? (GASES[f] ? f : "");
  }
  override updateIconState() {
    this.iconState = `filter_${this.on && !(this.stat & NOPOWER) ? "on" : "off"}${this.flipped ? "_f" : ""}`;
  }
  override uiRows() {
    const g = this.gasId();
    return [
      ...super.uiRows(),
      row("Transfer Rate", `${btn("rate", `${Math.round(this.transferRate)} L/s`, {}, false, " data-prompt='Transfer rate (L/s):'")} ${btn("rate", "Max", { max: 1 }, this.transferRate >= 200)}`),
      row("Filter", [btn("gas", "Nothing", { gas: "" }, !g), ...Object.keys(GASES).map((id) => btn("gas", escapeHtml(GASES[id]?.name ?? id), { gas: id }, g === id))].join(" ")),
    ];
  }
  override uiSize: [number, number] = [390, 220];
  override deviceAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "gas") return false;
    const g = String(params.gas ?? "");
    if (g && !GASES[g]) return false;
    this.filterType = g;
    return true;
  }
  override process() {
    super.process(1);
    const [input, filtered, rest] = this.nodes();
    if (!this.on || !input || !rest || this.stat & NOPOWER || rest.air.pressure() > MAX_PIPE_PRESSURE) return undefined;
    const removed = input.air.removeRatio(Math.min(1, (this.transferRate * 2) / Math.max(1, input.air.volume)));
    const g = this.gasId();
    if (g && filtered && removed.get(g) > 0) {
      const moles = removed.get(g);
      removed.set(g, 0);
      const out = new GasMixture(removed.volume);
      out.temperature = removed.temperature;
      out.set(g, moles);
      filtered.air.merge(out);
    }
    rest.air.merge(removed);
    return undefined;
  }
}

export class GasMixer extends Component {
  override type = "/obj/machinery/atmospherics/components/trinary/mixer";
  targetPressure = ONE_ATMOSPHERE;
  node1Concentration = 0.5;
  node2Concentration = 0.5;
  flipped = false;
  override updateIconState() {
    this.iconState = `mixer_${this.on && !(this.stat & NOPOWER) ? "on" : "off"}${this.flipped ? "_f" : ""}`;
  }
  override uiRows() {
    return [
      ...super.uiRows(),
      row("Output Pressure", `${btn("pressure", `${Math.round(this.targetPressure)} kPa`, {}, false, " data-prompt='Output pressure (kPa):'")} ${btn("pressure", "Max", { max: 1 }, this.targetPressure >= MAX_PIPE_PRESSURE)}`),
      row("Node 1", btn("node1", `${Math.round(this.node1Concentration * 100)}%`, {}, false, " data-prompt='Node 1 percentage (0-100):'")),
      row("Node 2", btn("node2", `${Math.round(this.node2Concentration * 100)}%`, {}, false, " data-prompt='Node 2 percentage (0-100):'")),
    ];
  }
  override deviceAct(_user: Mob, action: string, params: Record<string, unknown>) {
    const v = Number(params.value);
    if ((action !== "node1" && action !== "node2") || !Number.isFinite(v)) return false;
    const pct = Math.max(0, Math.min(100, v)) / 100;
    this.node1Concentration = action === "node1" ? pct : 1 - pct;
    this.node2Concentration = 1 - this.node1Concentration;
    return true;
  }
  override process() {
    super.process(1);
    const [in1, in2, out] = this.nodes();
    if (!this.on || !in1 || !in2 || !out || this.stat & NOPOWER) return undefined;
    const want = molesFor(out.air, Math.min(this.targetPressure, MAX_PIPE_PRESSURE));
    if (want <= 0) return undefined;
    // Like the original: aim for the ratio, and if an input can't keep up, scale both down so the mix stays right
    let a = want * this.node1Concentration;
    let b = want * this.node2Concentration;
    const ratio = Math.min(1, a > 0 ? in1.air.totalMoles() / a : 1, b > 0 ? in2.air.totalMoles() / b : 1);
    a *= ratio;
    b *= ratio;
    if (a + b <= 0) return undefined;
    out.air.merge(in1.air.remove(a));
    out.air.merge(in2.air.remove(b));
    return undefined;
  }
}

export class OutletInjector extends Component {
  override type = "/obj/machinery/atmospherics/components/unary/outlet_injector";
  volumeRate = 50;
  override updateIconState() {
    this.iconState = this.on && !(this.stat & NOPOWER) ? "inje_on" : "inje_off";
  }
  override process() {
    super.process(1);
    const [line] = this.nodes();
    const t = this.getTurf();
    const air = airOf(t);
    if (!this.on || !line || !air || this.stat & NOPOWER || line.air.totalMoles() <= 0) return undefined;
    air.merge(line.air.removeRatio(Math.min(1, this.volumeRate / Math.max(1, line.air.volume))));
    SSair.active.add(t as never);
    return undefined;
  }
}

export class PortablesConnector extends Component {
  override type = "/obj/machinery/atmospherics/components/unary/portables_connector";
  override attackHand() {
    return false;
  }
  /** a canister wrenched down on top of us shares its gas with the pipe */
  override process() {
    super.process(1);
    const [line] = this.nodes();
    if (!line) return undefined;
    const can = this.getTurf()?.contents.find((c) => c.isType("/obj/machinery/portable_atmospherics") && (c as { anchored?: boolean }).anchored) as (Atom & { air?: GasMixture }) | undefined;
    if (can?.air) equalize(can.air, line.air, 0.5);
    return undefined;
  }
}

export class Thermomachine extends Component {
  override type = "/obj/machinery/atmospherics/components/unary/thermomachine";
  targetTemperature = T20C;
  heatCapacity = 5000;
  override updateIconState() {
    const base = this.type.includes("heater") ? "heater" : "freezer";
    this.iconState = this.on && !(this.stat & NOPOWER) ? `${base}_1` : base;
  }
  override uiRows() {
    const air = this.nodes()[0]?.air;
    return [
      row("Temperature", `${Math.round(air?.temperature ?? 0)} K`),
      row("Pressure", `${Math.round(air?.pressure() ?? 0)} kPa`),
      ...super.uiRows(),
      row("Target Temperature", `${btn("target", `${Math.round(this.targetTemperature)} K`, {}, false, " data-prompt='Target temperature (K):'")} ${btn("target", "Min", { set: 73 })} ${btn("target", "Max", { set: 593 })} ${btn("target", "Reset", { set: T20C })}`),
    ];
  }
  override uiSize: [number, number] = [380, 200];
  override deviceAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "target") return false;
    const v = params.set !== undefined ? Number(params.set) : Number(params.value);
    if (!Number.isFinite(v)) return false;
    this.targetTemperature = Math.max(73, Math.min(593, v));
    return true;
  }
  override process() {
    super.process(1);
    const [line] = this.nodes();
    if (!this.on || !line || this.stat & NOPOWER || line.air.totalMoles() <= 0) return undefined;
    const cap = line.air.heatCapacity();
    const t = line.air.temperature;
    line.air.temperature = (cap * t + this.heatCapacity * this.targetTemperature) / (cap + this.heatCapacity);
    return undefined;
  }
}

registerType("/obj/machinery/atmospherics/components/binary/pump", BinaryPump);
registerType("/obj/machinery/atmospherics/components/binary/volume_pump", VolumePump);
registerType("/obj/machinery/atmospherics/components/binary/passive_gate", PassiveGate);
registerType("/obj/machinery/atmospherics/components/binary/valve", Valve);
registerType("/obj/machinery/atmospherics/components/trinary/filter", GasFilter);
registerType("/obj/machinery/atmospherics/components/trinary/mixer", GasMixer);
registerType("/obj/machinery/atmospherics/components/unary/outlet_injector", OutletInjector);
registerType("/obj/machinery/atmospherics/components/unary/portables_connector", PortablesConnector);
registerType("/obj/machinery/atmospherics/components/unary/thermomachine", Thermomachine);
