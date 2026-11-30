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
import { registerUI } from "../ui";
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
  const devices = [...world.atoms.values()].filter((a): a is Device => a instanceof Machinery && a.type.startsWith("/obj/machinery/atmospherics/") && !!a.getTurf());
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
  /** The one-line menu atmos techs poke at */
  menuOptions(): { id: string; name: string }[] {
    return [{ id: "power", name: this.on ? "Turn off" : "Turn on" }];
  }
  menu(id: string, value: string, user: Mob) {
    if (id === "power") {
      this.on = !this.on;
      log(LogCategory.Game, `${user.ckey} turned ${this.on ? "on" : "off"} ${this.name} at ${this.x},${this.y}`);
    }
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (this.stat & BROKEN) return false;
    user.client?.openWindow({ id: `picker:atmoscomp${this.id}`, kind: "picker", title: escapeHtml(this.name), width: 300, height: 260, data: { ui: "atmoscomp", action: "menu", arg: "opt", extra: { device: this.id }, options: this.menuOptions() } });
    return true;
  }
  /** Settings that need a number typed in */
  askNumber(user: Mob, key: string, prompt: string) {
    user.client?.openWindow({ id: `textinput:atmos${this.id}`, kind: "textinput", title: escapeHtml(this.name), width: 300, height: 180, data: { ui: "atmoscomp", action: "set", arg: "text", extra: { device: this.id, key }, prompt, maxLength: 10 } });
  }
}

export class BinaryPump extends Component {
  override type = "/obj/machinery/atmospherics/components/binary/pump";
  targetPressure = ONE_ATMOSPHERE;
  override updateIconState() {
    this.iconState = this.on && !(this.stat & NOPOWER) ? "pump_on" : "pump_off";
  }
  override menuOptions() {
    return [...super.menuOptions(), { id: "target", name: `Output pressure: ${Math.round(this.targetPressure)} kPa` }];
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
  override menuOptions() {
    return [...super.menuOptions(), { id: "rate", name: `Transfer rate: ${Math.round(this.transferRate)} L/s` }];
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
  override menuOptions() {
    return [{ id: "power", name: this.on ? "Close the valve" : "Open the valve" }];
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
  override menuOptions() {
    return [...super.menuOptions(), { id: "gas", name: `Filtering: ${this.gasId() || "nothing"} (click to change)` }];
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
  override menuOptions() {
    return [...super.menuOptions(), { id: "target", name: `Output pressure: ${Math.round(this.targetPressure)} kPa` }, { id: "ratio", name: `Node 1: ${Math.round(this.node1Concentration * 100)}% (click to change)` }];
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
  override menuOptions() {
    return [];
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
  override menuOptions() {
    return [...super.menuOptions(), { id: "temp", name: `Target: ${Math.round(this.targetTemperature)} K` }];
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

registerUI("atmoscomp", (p, action, params) => {
  const d = world.get(Number(params.device));
  const u = p.mob;
  if (!(d instanceof Component) || !u || !u.adjacent(d)) return;
  if (action === "menu") {
    const opt = String(params.opt ?? "");
    if (opt === "target") return d.askNumber(u, "targetPressure", "Target pressure (kPa, max 4500)");
    if (opt === "rate") return d.askNumber(u, "transferRate", "Transfer rate (L/s, max 200)");
    if (opt === "temp") return d.askNumber(u, "targetTemperature", "Target temperature (K, 73 to 593)");
    if (opt === "ratio") return d.askNumber(u, "node1Concentration", "Node 1 percentage (0-100)");
    if (opt === "gas" && d instanceof GasFilter) {
      u.client?.openWindow({ id: `picker:filtergas${d.id}`, kind: "picker", title: "Filter gas", width: 260, height: 320, data: { ui: "atmoscomp", action: "gas", arg: "gas", extra: { device: d.id }, options: [{ id: "", name: "Nothing" }, ...Object.keys(GASES).map((g) => ({ id: g, name: g }))] } });
      return;
    }
    d.menu(opt, "", u);
  }
  if (action === "gas" && d instanceof GasFilter) d.filterType = String(params.gas ?? "");
  if (action === "set") {
    const v = Number(params.text);
    if (!Number.isFinite(v)) return;
    const key = String(params.key);
    if (key === "targetPressure" && "targetPressure" in d) (d as BinaryPump).targetPressure = Math.max(0, Math.min(MAX_PIPE_PRESSURE, v));
    if (key === "transferRate" && "transferRate" in d) (d as VolumePump).transferRate = Math.max(0, Math.min(200, v));
    if (key === "targetTemperature" && "targetTemperature" in d) (d as Thermomachine).targetTemperature = Math.max(73, Math.min(593, v));
    if (key === "node1Concentration" && d instanceof GasMixer) {
      d.node1Concentration = Math.max(0, Math.min(100, v)) / 100;
      d.node2Concentration = 1 - d.node1Concentration;
    }
  }
  d.updateIcon();
});

registerType("/obj/machinery/atmospherics/components/binary/pump", BinaryPump);
registerType("/obj/machinery/atmospherics/components/binary/volume_pump", VolumePump);
registerType("/obj/machinery/atmospherics/components/binary/passive_gate", PassiveGate);
registerType("/obj/machinery/atmospherics/components/binary/valve", Valve);
registerType("/obj/machinery/atmospherics/components/trinary/filter", GasFilter);
registerType("/obj/machinery/atmospherics/components/trinary/mixer", GasMixer);
registerType("/obj/machinery/atmospherics/components/unary/outlet_injector", OutletInjector);
registerType("/obj/machinery/atmospherics/components/unary/portables_connector", PortablesConnector);
registerType("/obj/machinery/atmospherics/components/unary/thermomachine", Thermomachine);
