// Pipes, ported from modules/atmospherics/machinery/pipes: straight and bent pipes, 3- and 4-way manifolds, the
// layer adaptor, heat-exchanging pipes and junctions, and the coloured mapping variants (mapping.dm), which the
// original generated with macros and so never made it into the typetree; they are rebuilt here on demand.
import type { Overlay } from "@vmstation/shared";
import { CARDINALS, dirTo, turnAround } from "@vmstation/shared";
import { addTypeFallback, typeExists } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { Living } from "../mobs/living";
import { T20C, WINDOW_HEAT_TRANSFER_COEFFICIENT, WALL_HEAT_TRANSFER_COEFFICIENT } from "./gas";
import { returnAir, heat2colourR, heat2colourG, heat2colourB } from "./air";
import { AtmosMachinery, Pipe, getpipeimage, BINARY, TRINARY, QUATERNARY, PIPING_CARDINAL_AUTONORMALIZE, PIPING_ALL_LAYER, PIPING_DEFAULT_LAYER_ONLY, PIPING_LAYER_DEFAULT, PIPING_LAYER_MIN, PIPING_LAYER_MAX, PIPING_LAYER_LCHANGE, PIPING_LAYER_P_X, PIPING_LAYER_P_Y } from "./atmosmachinery";
import { initial } from "../../engine/typetree";

const DIAGONALS = [5, 6, 9, 10];
const GAS_PIPE_VISIBLE_LAYER = 2.47;
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;

// ---- mapping.dm: the coloured pipe helpers ----
const HELPERS: Record<string, { color: string | null; name?: string }> = {
  general: { color: null },
  yellow: { color: hex(255, 198, 0) },
  cyan: { color: hex(0, 255, 249) },
  green: { color: hex(30, 255, 0) },
  orange: { color: hex(255, 129, 25) },
  purple: { color: hex(128, 0, 182) },
  dark: { color: hex(69, 69, 69) },
  brown: { color: hex(178, 100, 56) },
  violet: { color: hex(64, 0, 128) },
  scrubbers: { color: hex(255, 0, 0), name: "scrubbers pipe" },
  supply: { color: hex(0, 0, 255), name: "air supply pipe" },
  supplymain: { color: hex(130, 43, 255), name: "main air supply pipe" },
};
const ICONBASE: Record<string, string> = { simple: "pipe11", manifold: "manifold", manifold4w: "manifold4w" };
const PATTERN = /^\/obj\/machinery\/atmospherics\/pipe\/(simple|manifold4w|manifold)\/(\w+?)(?:\/(visible|hidden))?(?:\/layer([13]))?$/;
addTypeFallback((p) => {
  const m = p.match(PATTERN);
  if (!m) return null;
  const [, shape, colorName, vis, layer] = m;
  const helper = HELPERS[colorName];
  if (!helper) return null;
  const parent = p.slice(0, p.lastIndexOf("/"));
  const vars: Record<string, unknown> = {};
  if (!vis) {
    vars.pipeColor = helper.color;
    vars.color = helper.color;
    if (helper.name) vars.name = helper.name;
  } else if (!layer) {
    if (vis === "visible") {
      vars.level = 2;
      vars.layer = GAS_PIPE_VISIBLE_LAYER;
    } else vars.level = 1;
  } else {
    vars.pipingLayer = Number(layer);
    vars.iconState = `${ICONBASE[shape]}-${layer}`;
  }
  return { parent: typeExists(parent) ? parent : `/obj/machinery/atmospherics/pipe/${shape}`, vars };
});

/** pipe/simple: a one metre straight or bent pipe */
export class SimplePipe extends Pipe {
  override type = "/obj/machinery/atmospherics/pipe/simple";
  override deviceType = BINARY;
  override pipeFlags = PIPING_CARDINAL_AUTONORMALIZE;
  override constructionType: string | null = "/obj/item/pipe/binary/bendable";
  override pipeState = "simple";
  override setInitDirections() {
    if (DIAGONALS.includes(this.dir)) {
      this.initializeDirections = this.dir;
      return;
    }
    this.initializeDirections = this.dir === 1 || this.dir === 2 ? 1 | 2 : 4 | 8;
  }
  override updateIconState() {
    this.iconState = `pipe${this.nodes[0] ? 1 : 0}${this.nodes[1] ? 1 : 0}-${this.pipingLayer}`;
    this.updateLayer();
  }
}

/** The shared update_icon() of the manifolds: a centre piece plus a stub towards each connected node */
function manifoldOverlays(P: Pipe, center: string): Overlay[] {
  const out: Overlay[] = [{ icon: P.icon, state: center, px: (P.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_X, py: (P.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_Y }];
  for (const N of P.nodes) if (N) out.push(getpipeimage(P.icon, `pipe-${P.pipingLayer}`, dirTo(P.x, P.y, N.x, N.y)));
  return out;
}

/** pipe/manifold: a 3-way manifold, open on every side but its dir */
export class ManifoldPipe extends Pipe {
  override type = "/obj/machinery/atmospherics/pipe/manifold";
  override deviceType = TRINARY;
  override constructionType: string | null = "/obj/item/pipe/trinary";
  override pipeState = "manifold";
  override setInitDirections() {
    this.initializeDirections = (1 | 2 | 4 | 8) & ~this.dir;
  }
  override updateIconState() {
    this.updateLayer();
  }
  override buildOverlays() {
    return manifoldOverlays(this, "manifold_center");
  }
}

/** pipe/manifold4w: a 4-way manifold */
export class Manifold4wPipe extends Pipe {
  override type = "/obj/machinery/atmospherics/pipe/manifold4w";
  override deviceType = QUATERNARY;
  override initializeDirections = 1 | 2 | 4 | 8;
  override constructionType: string | null = "/obj/item/pipe/quaternary";
  override pipeState = "manifold4w";
  override setInitDirections() {
    this.initializeDirections = 1 | 2 | 4 | 8;
  }
  override updateIconState() {
    this.updateLayer();
  }
  override buildOverlays() {
    return manifoldOverlays(this, "manifold4w_center");
  }
}

/** pipe/layer_manifold: the layer adaptor joins every piping layer in a straight line */
export class LayerManifold extends Pipe {
  override type = "/obj/machinery/atmospherics/pipe/layer_manifold";
  override pipeFlags = PIPING_ALL_LAYER | PIPING_DEFAULT_LAYER_ONLY | PIPING_CARDINAL_AUTONORMALIZE;
  override pipingLayer = PIPING_LAYER_DEFAULT;
  override deviceType = 0;
  override constructionType: string | null = "/obj/item/pipe/binary";
  override pipeState = "manifoldlayer";
  frontNodes: (AtmosMachinery | null)[] = [];
  backNodes: (AtmosMachinery | null)[] = [];
  override initialize() {
    this.frontNodes = [];
    this.backNodes = [];
    super.initialize();
    this.iconState = "manifoldlayer_center";
  }
  override destroy() {
    this.nullifyAllNodes();
    super.destroy();
  }
  nullifyAllNodes() {
    const needsNullifying = this.getAllConnectedNodes();
    this.frontNodes = [];
    this.backNodes = [];
    this.nodes = [];
    for (const A of needsNullifying) {
      if (!A) continue;
      A.disconnect(this);
      A.buildNetwork();
    }
  }
  getAllConnectedNodes() {
    return [...this.frontNodes, ...this.backNodes, ...this.nodes];
  }
  override updateIconState() {
    this.iconState = "manifoldlayer_center";
    this.layer = Number(initial(this.type, "layer") ?? 2.35) + PIPING_LAYER_MAX * PIPING_LAYER_LCHANGE;
  }
  override buildOverlays() {
    const out: Overlay[] = [];
    for (const node of [...this.frontNodes, ...this.backNodes]) if (node) out.push(...this.attachedImages(node));
    return out;
  }
  attachedImages(A: AtmosMachinery): Overlay[] {
    const dir = dirTo(this.x, this.y, A.x, A.y);
    if (A instanceof LayerManifold) return [this.attachedImage(dir, PIPING_LAYER_MIN)];
    return [this.attachedImage(dir, A.pipingLayer, A.pipeColor)];
  }
  attachedImage(pDir: number, pLayer: number, pColor: string | null = null): Overlay {
    const I = getpipeimage(this.icon, "pipe", pDir, pColor, pLayer);
    I.layer = -0.01;
    return I;
  }
  override setInitDirections() {
    // The original's switch tests NORTH || SOUTH (= NORTH) and EAST || WEST (= EAST); dirs are normalised anyway
    if (this.dir === 1) this.initializeDirections = 1 | 2;
    else if (this.dir === 4) this.initializeDirections = 4 | 8;
  }
  override isConnectable(target: AtmosMachinery, givenLayer?: number) {
    if (!givenLayer) return true;
    return super.isConnectable(target, givenLayer);
  }
  findAllConnections() {
    this.frontNodes = [];
    this.backNodes = [];
    const newNodes: AtmosMachinery[] = [];
    for (let iter = PIPING_LAYER_MIN; iter <= PIPING_LAYER_MAX; iter++) {
      const foundfront = this.findConnecting(this.dir, iter);
      const foundback = this.findConnecting(turnAround(this.dir), iter);
      this.frontNodes.push(foundfront);
      this.backNodes.push(foundback);
      if (foundfront && !foundfront.destroyed) newNodes.push(foundfront);
      if (foundback && !foundback.destroyed) newNodes.push(foundback);
    }
    this.updateIcon();
    return newNodes;
  }
  override atmosinit() {
    this.atmosInitialized = true;
    this.normalizeCardinalDirections();
    this.findAllConnections();
    const T = this.getTurf() as (Turf & { intact?: boolean }) | null;
    this.hide(!!T?.intact);
  }
  override setPipingLayer() {
    this.pipingLayer = PIPING_LAYER_DEFAULT;
  }
  override pipelineExpansion() {
    return this.getAllConnectedNodes();
  }
  override disconnect(reference: AtmosMachinery) {
    if (reference instanceof Pipe) reference.destroyNetwork();
    for (const list of [this.nodes, this.frontNodes, this.backNodes]) {
      for (let i = 0; i < list.length; i++) if (list[i] === reference) list[i] = null;
    }
    this.updateIcon();
  }
  /** relaymove(): pushing sideways inside the adaptor changes which layer a crawler is on */
  relaymoveLayer(user: Living & { ventcrawlLayer?: number }, dir: number) {
    if (this.initializeDirections & dir) return false;
    const layer = user.ventcrawlLayer ?? PIPING_LAYER_DEFAULT;
    if ((1 | 4) & dir) user.ventcrawlLayer = Math.max(PIPING_LAYER_MIN, Math.min(PIPING_LAYER_MAX, layer + 1));
    if ((2 | 8) & dir) user.ventcrawlLayer = Math.max(PIPING_LAYER_MIN, Math.min(PIPING_LAYER_MAX, layer - 1));
    const n = user.ventcrawlLayer!;
    user.toChat(`You align yourself with the ${n}${n === 1 ? "st" : n === 2 ? "nd" : "rd"} output.`);
    return true;
  }
}

// ---- heat exchanging pipes (pipes/heat_exchange) ----

/** pipe/heat_exchanging: trades heat with the tile it's on, glows when hot, and cooks anyone strapped to it */
export class HeatExchangingPipe extends Pipe {
  override type = "/obj/machinery/atmospherics/pipe/heat_exchanging";
  override level = 2;
  minimumTemperatureDifference = 20;
  thermalConductivity = WINDOW_HEAT_TRANSFER_COEFFICIENT;
  /** Stops small temperature changes refreshing the glow */
  iconTemperature = T20C;
  override initialize() {
    super.initialize();
    this.color = "#404040";
  }
  override isConnectable(target: AtmosMachinery, givenLayer?: number, heTypeCheck = true) {
    if (target instanceof HeatExchangingPipe !== heTypeCheck) return false;
    return super.isConnectable(target, givenLayer);
  }
  override hide() {}
  override processAtmos() {
    const pipeAir = this.returnAir();
    if (!pipeAir || !this.parent) return undefined;
    const T = this.loc as Turf | null;
    let environmentTemperature = 0;
    if (T?.isTurf()) {
      if (T.isType("/turf/open/lava")) environmentTemperature = 5000;
      else if (T.blocksAir) environmentTemperature = T.temperature;
      else environmentTemperature = returnAir(T).temperature;
    } else environmentTemperature = (T as Turf | null)?.temperature ?? 0;
    if (Math.abs(environmentTemperature - pipeAir.temperature) > this.minimumTemperatureDifference) this.parent.temperatureInteract(T, this.volume, this.thermalConductivity);
    // Mobs strapped to us share our temperature
    const buckled = this.buckledMobs.filter((m): m is Living => m instanceof Living);
    if (buckled.length) {
      const hc = pipeAir.heatCapacity();
      const heatSource = buckled[0];
      const avgTemp = (pipeAir.temperature * hc + heatSource.bodytemperature * buckled.length * 3500) / (hc + buckled.length * 3500);
      for (const L of buckled) L.bodytemperature = avgTemp;
      pipeAir.temperature = avgTemp;
    }
    return undefined;
  }
  /** process(): glow with heat, and burn whoever is buckled on once it passes 1000K */
  override process(seconds: number) {
    super.process(seconds);
    if (!this.parent) return undefined;
    const pipeAir = this.parent.air;
    if (pipeAir.temperature && (this.iconTemperature > 500 || pipeAir.temperature > 500)) {
      if (Math.abs(pipeAir.temperature - this.iconTemperature) > 10) {
        this.iconTemperature = pipeAir.temperature;
        let r = heat2colourR(this.iconTemperature);
        let g = heat2colourG(this.iconTemperature);
        let b = heat2colourB(this.iconTemperature);
        if (this.iconTemperature < 2000) {
          const scale = (this.iconTemperature - 500) / 1500;
          r = 64 + (r - 64) * scale;
          g = 64 + (g - 64) * scale;
          b = 64 + (b - 64) * scale;
        }
        this.color = hex(r, g, b);
      }
    }
    const heatLimit = 1000;
    if (pipeAir.temperature > heatLimit + 1) {
      for (const m of this.buckledMobs) if (m instanceof Living) m.applyDamage(4 * Math.log(pipeAir.temperature - heatLimit), "burn", "chest");
    }
    return undefined;
  }
}

export class HeSimplePipe extends HeatExchangingPipe {
  override type = "/obj/machinery/atmospherics/pipe/heat_exchanging/simple";
  override deviceType = BINARY;
  override pipeFlags = PIPING_CARDINAL_AUTONORMALIZE;
  override constructionType: string | null = "/obj/item/pipe/binary/bendable";
  override pipeState = "he";
  override setInitDirections() {
    if (DIAGONALS.includes(this.dir)) {
      this.initializeDirections = this.dir;
      return;
    }
    this.initializeDirections = this.dir === 1 || this.dir === 2 ? 1 | 2 : 4 | 8;
  }
  override updateIconState() {
    this.iconState = `pipe${this.nodes[0] ? 1 : 0}${this.nodes[1] ? 1 : 0}-${this.pipingLayer}`;
    this.updateLayer();
  }
}

export class HeManifold extends HeatExchangingPipe {
  override type = "/obj/machinery/atmospherics/pipe/heat_exchanging/manifold";
  override deviceType = TRINARY;
  override constructionType: string | null = "/obj/item/pipe/trinary";
  override pipeState = "he_manifold";
  override setInitDirections() {
    this.initializeDirections = (1 | 2 | 4 | 8) & ~this.dir;
  }
  override updateIconState() {
    this.updateLayer();
  }
  override buildOverlays() {
    return manifoldOverlays(this, "manifold_center");
  }
}

export class HeManifold4w extends HeatExchangingPipe {
  override type = "/obj/machinery/atmospherics/pipe/heat_exchanging/manifold4w";
  override deviceType = QUATERNARY;
  override initializeDirections = 1 | 2 | 4 | 8;
  override constructionType: string | null = "/obj/item/pipe/quaternary";
  override pipeState = "he_manifold4w";
  override setInitDirections() {
    this.initializeDirections = 1 | 2 | 4 | 8;
  }
  override updateIconState() {
    this.updateLayer();
  }
  override buildOverlays() {
    return manifoldOverlays(this, "manifold4w_center");
  }
}

/** heat_exchanging/junction: joins a regular pipe (in front) to heat-exchanging pipe (behind) */
export class HeJunction extends HeatExchangingPipe {
  override type = "/obj/machinery/atmospherics/pipe/heat_exchanging/junction";
  override minimumTemperatureDifference = 300;
  override thermalConductivity = WALL_HEAT_TRANSFER_COEFFICIENT;
  override deviceType = BINARY;
  override constructionType: string | null = "/obj/item/pipe/directional";
  override pipeState = "junction";
  override setInitDirections() {
    this.initializeDirections = this.dir === 1 || this.dir === 2 ? 1 | 2 : 4 | 8;
  }
  override getNodeConnects() {
    return [turnAround(this.dir), this.dir];
  }
  override isConnectable(target: AtmosMachinery, givenLayer?: number) {
    if (this.dir === dirTo(target.x, target.y, this.x, this.y)) return super.isConnectable(target, givenLayer, false);
    return super.isConnectable(target, givenLayer, true);
  }
  override updateIconState() {
    this.iconState = `pipe${this.nodes[0] ? 1 : 0}${this.nodes[1] ? 1 : 0}-${this.pipingLayer}`;
    this.updateLayer();
  }
}

registerType("/obj/machinery/atmospherics/pipe/simple", SimplePipe);
registerType("/obj/machinery/atmospherics/pipe/manifold", ManifoldPipe);
registerType("/obj/machinery/atmospherics/pipe/manifold4w", Manifold4wPipe);
registerType("/obj/machinery/atmospherics/pipe/layer_manifold", LayerManifold);
registerType("/obj/machinery/atmospherics/pipe/heat_exchanging", HeatExchangingPipe);
registerType("/obj/machinery/atmospherics/pipe/heat_exchanging/simple", HeSimplePipe);
registerType("/obj/machinery/atmospherics/pipe/heat_exchanging/manifold", HeManifold);
registerType("/obj/machinery/atmospherics/pipe/heat_exchanging/manifold4w", HeManifold4w);
registerType("/obj/machinery/atmospherics/pipe/heat_exchanging/junction", HeJunction);
void CARDINALS;
