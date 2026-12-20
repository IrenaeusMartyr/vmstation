// Atmospherics machinery: the shared base for pipes and atmos devices (atmosmachinery.dm), pipelines
// (datum_pipeline.dm), the base pipe (pipes/pipes.dm) and the base component with its per-node gas mixtures
// (components/components_base.dm), plus the unary, binary and trinary device bases.
//
// Each device has `deviceType` nodes. After the map loads (or when one is built), atmosinit() finds the device on
// each node's side that connects back on the same piping layer, then build_network() floods pipes into pipelines.
// A pipeline is one gas mixture shared by all its pipes; components keep their own mixture per node and the
// pipeline averages everything connected to it (reconcile_air) whenever something changed.
import { STAGE_FIVE } from "../../engine/singularity_stage";
import { CARDINALS, dirTo, turnAround, turnDir } from "@vmstation/shared";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { BLIND, SEE_TURFS, type Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { Machinery, NO_POWER_USE } from "../machinery/machinery";
import { NODECONSTRUCT_1 } from "../machinery/construction";
import { Living } from "../mobs/living";
import { OpenTurf } from "../turfs/turfs";
import { GasMixture, gasHooks, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION, THERMAL_ENERGY } from "./gas";
import { SSair, returnAir, assumeAir, airUpdate } from "./air";
import { transferFingerprints, addFingerprint } from "../forensics";
import { warn } from "../../log";
import { pick } from "../util";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";

export const UNARY = 1;
export const BINARY = 2;
export const TRINARY = 3;
export const QUATERNARY = 4;
export const PIPING_LAYER_MIN = 1;
export const PIPING_LAYER_MAX = 3;
export const PIPING_LAYER_DEFAULT = 2;
export const PIPING_LAYER_P_X = 5;
export const PIPING_LAYER_P_Y = 5;
export const PIPING_LAYER_LCHANGE = 0.05;
export const PIPING_ALL_LAYER = 1 << 0;
export const PIPING_ONE_PER_TURF = 1 << 1;
export const PIPING_DEFAULT_LAYER_ONLY = 1 << 2;
export const PIPING_CARDINAL_AUTONORMALIZE = 1 << 3;
export const PIPE_VISIBLE_LEVEL = 2;
export const PIPE_HIDDEN_LEVEL = 1;
export const MAX_OUTPUT_PRESSURE = 4500;
export const MAX_TRANSFER_RATE = 200;
export const VOLUME_PUMP_LEAK_AMOUNT = 0.1;
const FLOOR_PLANE = -2;
const GAME_PLANE = -1;
const INVISIBILITY_MAXIMUM = 101;
const DIAGONALS = [5, 6, 9, 10];

/** getpipeimage(): an overlay of a pipe piece, shifted for its piping layer (PIPING_LAYER_SHIFT on the image's dir) */
export function getpipeimage(icon: string, state: string, dir: number, color: string | null = null, pipingLayer = 2): Overlay {
  const o: Overlay = { icon: icon.replace(/\.dmi$/, ""), state, dir };
  if (color) o.color = color;
  if (dir & (1 | 2)) o.px = (pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_X;
  if (dir & (4 | 8)) o.py = (pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_Y;
  return o;
}

/** canUseTopic(src, BE_CLOSE, FALSE, NO_TK) for the ctrl/alt-click shortcuts */
export function canUseTopicClose(user: Mob, target: Atom) {
  return user instanceof Living && !user.incapacitated() && user.adjacent(target);
}

/** get_edge_target_turf() */
function edgeTarget(from: Atom, dir: number) {
  const t = from.getTurf();
  const lvl = t ? world.level(t.z) : null;
  if (!t || !lvl) return null;
  let x = t.x;
  let y = t.y;
  if (dir & 1) y = lvl.height;
  if (dir & 2) y = 1;
  if (dir & 4) x = lvl.width;
  if (dir & 8) x = 1;
  return world.turfAt(x, y, t.z);
}

/** /obj/machinery/atmospherics */
export class AtmosMachinery extends Machinery {
  override type = "/obj/machinery/atmospherics";
  /** update_remote_sight(): from inside the pipes, the turfs through the blackness */
  override updateRemoteSight(user: Mob): boolean {
    user.sight |= SEE_TURFS | BLIND;
    return false;
  }
  override moveResist = Infinity;
  override idlePowerUsage = 0;
  override activePowerUsage = 0;
  override powerChannel = 3;
  override maxIntegrity = 200;
  canUnwrench: boolean | number = 0;
  initializeDirections = 0;
  pipeColor: string | null = null;
  pipingLayer = PIPING_LAYER_DEFAULT;
  pipeFlags = 0;
  deviceType = 0;
  nodes: (AtmosMachinery | null)[] = [];
  constructionType: string | null = null;
  /** icon_state as a pipe item */
  pipeState = "";
  on: boolean | number = false;
  /** 1 = hidden under floor tiles, 2 = always visible */
  override level = 2;
  /** New(loc, process = TRUE): whether SSair processes this (internal pumps of portable devices say no) */
  processAtmosMachinery = true;
  /** Set up by setup_atmos_machinery()/setup_template_machinery() or on_construction() */
  atmosInitialized = false;

  /** New(): normalise straight pieces, make the node list, join SSair.atmos_machinery and set the connection dirs */
  override initialize() {
    if (this.pipeFlags & PIPING_CARDINAL_AUTONORMALIZE) this.normalizeCardinalDirections();
    this.nodes = new Array(this.deviceType).fill(null);
    if (!this.armor) this.armor = { melee: 25, bullet: 10, laser: 10, energy: 100, bomb: 0, bio: 100, rad: 100, fire: 100, acid: 70 };
    super.initialize();
    // New(loc, process): the valves and pumps inside canisters and portable pumps aren't processed or networked
    if (this.processAtmosMachinery) SSair.atmosMachinery.add(this);
    this.setInitDirections();
    if (SSair.initialized && this.processAtmosMachinery) queueTemplateMachinery(this);
  }

  override destroy() {
    for (let i = 0; i < this.deviceType; i++) this.nullifyNode(i);
    SSair.atmosMachinery.delete(this);
    const T = this.getTurf();
    for (const c of [...this.contents]) (c as Atom & { forceMove?(x: Atom | null): void }).forceMove?.(T);
    super.destroy();
  }

  /** process_atmos(): devices override this; anything that doesn't leaves SSair.atmos_machinery */
  processAtmos(_seconds?: number): unknown {
    return "PROCESS_KILL";
  }

  destroyNetwork() {}
  buildNetwork() {}

  nullifyNode(i: number) {
    const N = this.nodes[i];
    if (N) {
      N.disconnect(this);
      this.nodes[i] = null;
    }
  }

  getInitDirections() {
    return this.initializeDirections;
  }

  /** getNodeConnects(): the first unused cardinal in the connection dirs, per node */
  getNodeConnects(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.deviceType; i++) {
      for (const D of CARDINALS) {
        if (D & this.getInitDirections()) {
          if (out.includes(D)) continue;
          out[i] = D;
          break;
        }
      }
    }
    return out;
  }

  normalizeCardinalDirections() {
    if (this.dir === 2) this.dir = 1;
    else if (this.dir === 8) this.dir = 4;
  }

  /** atmosinit(): find what each node connects to. Called after the air subsystem has set up turfs */
  atmosinit(nodeConnects?: number[]) {
    this.atmosInitialized = true;
    nodeConnects ??= this.getNodeConnects();
    for (let i = 0; i < this.deviceType; i++) {
      const T = this.getTurf()?.getStep(nodeConnects[i]);
      if (!T) continue;
      for (const target of T.contents) {
        if (target instanceof AtmosMachinery && this.canBeNode(target, i)) {
          this.nodes[i] = target;
          break;
        }
      }
    }
    this.updateIcon();
  }

  setPipingLayer(newLayer: number) {
    this.pipingLayer = this.pipeFlags & PIPING_DEFAULT_LAYER_ONLY ? PIPING_LAYER_DEFAULT : newLayer;
    this.updateIcon();
  }

  canBeNode(target: AtmosMachinery, _iteration: number) {
    return this.connectionCheck(target, this.pipingLayer);
  }

  /** findConnecting(): the device in that direction that connects back to us */
  findConnecting(direction: number, promptedLayer?: number): AtmosMachinery | null {
    const T = this.getTurf()?.getStep(direction);
    if (!T) return null;
    for (const target of T.contents) {
      if (!(target instanceof AtmosMachinery)) continue;
      if (target.initializeDirections & dirTo(target.x, target.y, this.x, this.y) && this.connectionCheck(target, promptedLayer)) return target;
    }
    return null;
  }

  connectionCheck(target: AtmosMachinery, givenLayer?: number) {
    return this.isConnectable(target, givenLayer) && target.isConnectable(this, givenLayer) && !!(target.initializeDirections & dirTo(target.x, target.y, this.x, this.y));
  }

  isConnectable(target: AtmosMachinery, givenLayer?: number, _heTypeCheck?: boolean) {
    givenLayer ??= this.pipingLayer;
    return target.pipingLayer === givenLayer || !!(target.pipeFlags & PIPING_ALL_LAYER);
  }

  pipelineExpansion(_reference?: Pipeline): (AtmosMachinery | null)[] {
    return this.nodes;
  }

  setInitDirections() {}

  returnPipenet(_A?: AtmosMachinery | null): Pipeline | null {
    return null;
  }
  returnPipenetAir(_reference: Pipeline): GasMixture | null {
    return null;
  }
  setPipenet(_reference: Pipeline, _A: AtmosMachinery) {}
  replacePipenet(_old: Pipeline, _new: Pipeline) {}
  addMember(_A: AtmosMachinery) {}

  disconnect(reference: AtmosMachinery) {
    if (reference instanceof Pipe) reference.destroyNetwork();
    const i = this.nodes.indexOf(reference);
    if (i >= 0) this.nodes[i] = null;
    this.updateIcon();
  }

  /** The gas this device holds, for wrenching and analyzers (atom/return_air() falls back to the turf's) */
  returnAir(): GasMixture | null {
    const T = this.getTurf();
    return T ? returnAir(T) : null;
  }
  returnAnalyzableAir(): GasMixture | GasMixture[] | null {
    return this.returnAir();
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    // Dropping a pipe fitting on a device lines it up with our layer
    if (item.isType("/obj/item/pipe")) {
      if (user.dropItem(item)) {
        (item as Item & { setPipingLayer?(l: number): void }).setPipingLayer?.(this.pipingLayer);
        return true;
      }
      return false;
    }
    return super.attackBy(item, user, params);
  }

  canUnwrenchBy(_user: Mob) {
    return !!this.canUnwrench;
  }

  override async wrenchAct(user: Mob, I: Item): Promise<boolean> {
    if (!this.canUnwrenchBy(user)) return false;
    const T = this.getTurf() as (Turf & { intact?: boolean }) | null;
    if (this.level === 1 && T && T.intact) {
      user.toChat("<span class='warning'>You must remove the plating first!</span>");
      return true;
    }
    const intAir = this.returnAir();
    const envAir = T ? returnAir(T) : null;
    addFingerprint(this, user);
    let unsafeWrenching = false;
    const internalPressure = (intAir?.pressure() ?? 0) - (envAir?.pressure() ?? 0);
    user.toChat(`<span class='notice'>You begin to unfasten ${e(this.name)}...</span>`);
    if (internalPressure > 2 * ONE_ATMOSPHERE) {
      user.toChat(`<span class='warning'>As you begin unwrenching ${e(this.name)} a gush of air blows in your face... maybe you should reconsider?</span>`);
      unsafeWrenching = true;
    }
    if (await I.useTool(this, user, 2000, 50)) {
      user.visibleMessage(`${e(user.name)} unfastens ${e(this.name)}.`, `<span class='notice'>You unfasten ${e(this.name)}.</span>`, "<span class='italics'>You hear ratchet.</span>");
      investigateLog(this, `was <span class='warning'>REMOVED</span> by ${keyName(user)}`, InvestigateSubject.Atmos);
      if (unsafeWrenching) this.unsafePressureRelease(user, internalPressure);
      this.deconstruct(true);
    }
    return true;
  }

  /** unsafe_pressure_release(): unwrenching a pressurised pipe throws you */
  unsafePressureRelease(user: Mob | null, pressures: number | null = null) {
    if (!user) return;
    if (!pressures) {
      const intAir = this.returnAir();
      const T = this.getTurf();
      pressures = (intAir?.pressure() ?? 0) - (T ? returnAir(T).pressure() : 0);
    }
    user.visibleMessage(`<span class='danger'>${e(user.name)} is sent flying by pressure!</span>`, "<span class='userdanger'>The pressure sends you flying!</span>");
    const dir = this.getTurf() && user.getTurf() && (this.x !== user.x || this.y !== user.y) ? dirTo(this.x, this.y, user.x, user.y) : pick(CARDINALS);
    const target = edgeTarget(user, dir);
    if (target) (user as Mob & { throwAt(t: Turf, r: number, s: number, th: Atom | null): unknown }).throwAt(target, pressures / 250, pressures / 1250, null);
  }

  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1) && this.canUnwrench && this.constructionType) {
      const stored = world.spawn<Item & { setPipingLayer?(l: number): void; makeFromExisting?(A: AtmosMachinery): void; objIntegrity: number; maxIntegrity: number }>(this.constructionType, this.getTurf(), { dir: this.dir, pipeType: this.type });
      stored.makeFromExisting?.(this);
      stored.setPipingLayer?.(this.pipingLayer);
      if (!disassembled) stored.objIntegrity = stored.maxIntegrity * 0.5;
      transferFingerprints(this, stored);
    }
    super.deconstruct(disassembled);
  }

  /** on_construction(): a freshly built pipe or device connects to its neighbours and joins their pipeline */
  onConstruction(objColor: string | null = null, setLayer = this.pipingLayer) {
    unqueueTemplateMachinery(this);
    if (this.canUnwrench && objColor) {
      this.color = objColor;
      this.pipeColor = objColor;
    }
    this.setPipingLayer(setLayer);
    const T = this.getTurf() as (Turf & { intact?: boolean }) | null;
    this.level = T?.intact ? 2 : 1;
    this.atmosinit();
    for (const A of this.pipelineExpansion()) {
      if (!(A instanceof AtmosMachinery)) continue;
      A.atmosinit();
      A.addMember(this);
    }
    this.buildNetwork();
  }

  // ---- carried by a shuttle ----
  /** afterShuttleMove(): what it was joined to and left behind is let go, and what it now lies against joined */
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    const around = CARDINALS.flatMap((D) => this.getTurf()?.getStep(D)?.contents ?? []);
    let missingNodes = false;
    for (let i = 0; i < this.deviceType; i++) {
      const node = this.nodes[i];
      if (node && !around.includes(node)) {
        node.disconnect(this);
        this.disconnect(node);
        node.buildNetwork();
      }
      if (!this.nodes[i]) missingNodes = true;
    }
    if (missingNodes) {
      this.atmosinit();
      for (const A of this.pipelineExpansion()) {
        if (!(A instanceof AtmosMachinery)) continue;
        A.atmosinit();
        if (A.returnPipenet()) A.addMember(this);
      }
      this.buildNetwork();
    } else this.updateIcon();
  }
  /** shuttleRotate(): its connections turn with it, each still to the same neighbour */
  override shuttleRotate(rotation: number) {
    const connects = this.getNodeConnects().map((D) => turnDir(D, rotation));
    super.shuttleRotate(rotation);
    this.setInitDirections();
    const turned = this.getNodeConnects();
    const nodes = [...this.nodes];
    connects.forEach((D, i) => {
      const at = turned.indexOf(D);
      if (at >= 0 && i < nodes.length) this.nodes[at] = nodes[i];
    });
  }

  /** Entered(): a crawler takes on the layer of the pipe it's in */
  override entered(AM: import("../../engine/movable").Movable, oldLoc: Atom | null) {
    super.entered?.(AM, oldLoc);
    if (AM instanceof Living) (AM as Living & { ventcrawlLayer?: number }).ventcrawlLayer = this.pipingLayer;
  }

  /** singularity_pull(): a big enough singularity rips pipes apart */
  override singularityPull(S: Atom, currentSize: number) {
    if (currentSize >= STAGE_FIVE) this.deconstruct(false);
    super.singularityPull(S, currentSize);
  }

  canCrawlThrough() {
    return true;
  }
  returnPipenets(): Pipeline[] {
    return [];
  }
  canSeePipes() {
    return true;
  }

  /** update_layer(): higher piping layers draw a touch above lower ones */
  updateLayer() {
    this.layer = Number(initial(this.type, "layer") ?? 2.35) + (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_LCHANGE;
  }
}

// ---- pipelines (datum_pipeline.dm) ----

/** /datum/pipeline */
export class Pipeline {
  air: GasMixture = null as unknown as GasMixture;
  otherAirs = new Set<GasMixture>();
  members = new Set<Pipe>();
  otherAtmosmch = new Set<Component>();
  update = true;
  destroyed = false;
  constructor() {
    SSair.networks.add(this);
  }

  /** Destroy(): pipes keep their share of the gas until a new pipeline forms */
  qdel() {
    if (this.destroyed) return;
    this.destroyed = true;
    SSair.networks.delete(this);
    if (this.air && this.air.volume) this.temporarilyStoreAir();
    for (const P of this.members) if (P.parent === this) P.parent = null;
    for (const C of [...this.otherAtmosmch]) C.nullifyPipenet(this);
  }

  process() {
    if (this.update) {
      this.update = false;
      this.reconcileAir();
    }
    this.update = !!this.air.react(this);
  }

  /** build_pipeline(): flood out from a pipe or component, collecting pipes and the components at the edges */
  buildPipeline(base: AtmosMachinery) {
    let volume = 0;
    if (base instanceof Pipe) {
      volume = base.volume;
      this.members.add(base);
      if (base.airTemporary) {
        this.air = base.airTemporary;
        base.airTemporary = null;
      }
    } else this.addMachineryMember(base as Component);
    if (!this.air) this.air = new GasMixture();
    const possibleExpansions: AtmosMachinery[] = [base];
    while (possibleExpansions.length) {
      const borderline = possibleExpansions.shift()!;
      const result = borderline.pipelineExpansion(this);
      for (const P of result) {
        if (!(P instanceof AtmosMachinery)) continue;
        if (P instanceof Pipe) {
          if (this.members.has(P)) continue;
          if (P.parent && P.parent !== this && pipenetWarnings > 0) {
            warn(`build_pipeline(): ${P.type} added to a pipenet while still having one (pipes leading to the same spot stacking in one turf) around ${P.x},${P.y},${P.z}.`);
            if (--pipenetWarnings === 0) warn("build_pipeline(): further messages about pipenets will be suppressed");
          }
          this.members.add(P);
          possibleExpansions.push(P);
          volume += P.volume;
          P.parent = this;
          if (P.airTemporary) {
            this.air.merge(P.airTemporary);
            P.airTemporary = null;
          }
        } else {
          P.setPipenet(this, borderline);
          this.addMachineryMember(P as Component);
        }
      }
    }
    this.air.volume = volume;
  }

  addMachineryMember(C: Component) {
    this.otherAtmosmch.add(C);
    const G = C.returnPipenetAir(this);
    if (!G) {
      warn(`addMachineryMember: null gas mixture added to a pipeline from ${C.type} at ${C.x},${C.y},${C.z}`);
      return;
    }
    this.otherAirs.add(G);
  }

  addMember(A: AtmosMachinery, N: AtmosMachinery) {
    if (A instanceof Pipe) {
      if (A.parent) this.merge(A.parent);
      A.parent = this;
      for (const I of A.pipelineExpansion()) {
        if (!(I instanceof Pipe) || I.parent === this || !I.parent) continue;
        this.merge(I.parent);
      }
      if (!this.members.has(A)) {
        this.members.add(A);
        this.air.volume += A.volume;
      }
    } else {
      A.setPipenet(this, N);
      this.addMachineryMember(A as Component);
    }
  }

  merge(E: Pipeline) {
    if (E === this) return;
    this.air.volume += E.air.volume;
    for (const S of E.members) {
      this.members.add(S);
      S.parent = this;
    }
    this.air.merge(E.air);
    for (const C of E.otherAtmosmch) C.replacePipenet(E, this);
    for (const C of E.otherAtmosmch) this.otherAtmosmch.add(C);
    for (const G of E.otherAirs) this.otherAirs.add(G);
    E.members.clear();
    E.otherAtmosmch.clear();
    this.update = true;
    E.qdel();
  }

  /** temporarily_store_air(): each pipe keeps its share of the gas by volume */
  temporarilyStoreAir() {
    for (const member of this.members) {
      const t = new GasMixture(member.volume);
      t.copyFrom(this.air);
      for (const id in t.gases) t.gases[id] *= member.volume / this.air.volume;
      t.temperature = this.air.temperature;
      member.airTemporary = t;
    }
  }

  /** temperature_interact(): heat exchange pipes trading heat with the tile they're on */
  temperatureInteract(target: Turf | null, shareVolume: number, thermalConductivity: number) {
    if (!target) return;
    const air = this.air;
    const totalHeatCapacity = air.heatCapacity();
    const partialHeatCapacity = totalHeatCapacity * (shareVolume / air.volume);
    if (target instanceof OpenTurf) {
      const targetTemperature = getTemperature(target);
      const targetHeatCapacity = getHeatCapacity(target);
      if (target.blocksAir) {
        if (target.heatCapacity > 0 && partialHeatCapacity > 0) {
          const delta = air.temperature - targetTemperature;
          const heat = thermalConductivity * delta * ((partialHeatCapacity * targetHeatCapacity) / (partialHeatCapacity + targetHeatCapacity));
          air.temperature -= heat / totalHeatCapacity;
          takeTemperature(target, heat / targetHeatCapacity);
        }
      } else {
        const delta = air.temperature - targetTemperature;
        const sharerHeatCapacity = targetHeatCapacity;
        if (!(sharerHeatCapacity > 0 && partialHeatCapacity > 0)) return 1;
        const heat = thermalConductivity * delta * ((partialHeatCapacity * sharerHeatCapacity) / (partialHeatCapacity + sharerHeatCapacity));
        air.temperature += -heat / totalHeatCapacity;
        takeTemperature(target, heat / sharerHeatCapacity);
      }
    } else if (target.heatCapacity > 0 && partialHeatCapacity > 0) {
      const delta = air.temperature - target.temperature;
      const heat = thermalConductivity * delta * ((partialHeatCapacity * target.heatCapacity) / (partialHeatCapacity + target.heatCapacity));
      air.temperature -= heat / totalHeatCapacity;
    }
    this.update = true;
  }

  returnAir(): GasMixture[] {
    return [...this.otherAirs, this.air].filter(Boolean);
  }

  /** reconcile_air(): everything this pipeline touches (through open valves and connected portables too) evens out */
  reconcileAir() {
    const GL: GasMixture[] = [];
    const PL: Pipeline[] = [this];
    for (let i = 0; i < PL.length; i++) {
      const P = PL[i];
      if (!P) continue;
      GL.push(...P.otherAirs, P.air);
      for (const atmosmch of P.otherAtmosmch) atmosmch.reconcileLinks(PL, GL);
    }
    let totalThermalEnergy = 0;
    let totalHeatCapacity = 0;
    const total = new GasMixture(0);
    for (const G of GL) {
      total.volume += G.volume;
      for (const id in G.gases) total.gases[id] = (total.gases[id] ?? 0) + G.gases[id];
      totalHeatCapacity += G.heatCapacity();
      totalThermalEnergy += THERMAL_ENERGY(G);
    }
    total.temperature = totalHeatCapacity ? totalThermalEnergy / totalHeatCapacity : 0;
    if (total.volume > 0) {
      for (const G of GL) {
        G.copyFrom(total);
        for (const id in G.gases) G.gases[id] *= G.volume / total.volume;
      }
    }
  }
}
let pipenetWarnings = 10;

// GetTemperature()/GetHeatCapacity()/TakeTemperature() on open turfs (space ignores TakeTemperature)
const getTemperature = (T: OpenTurf) => T.air?.temperature ?? T.temperature;
const getHeatCapacity = (T: OpenTurf) => T.air?.heatCapacity() ?? T.heatCapacity;
function takeTemperature(T: OpenTurf, temp: number) {
  if (T.isType("/turf/open/space") || !T.air) return;
  T.air.temperature += temp;
  airUpdate(T, false);
}

// A reaction in a pipeline happens on the turf of a random member pipe (fusion's radiation and particles)
const turfLocationOf = gasHooks.locationOf;
gasHooks.locationOf = (holder) => {
  if (holder instanceof Pipeline) {
    const members = [...holder.members];
    return members.length ? pick(members).getTurf() : null;
  }
  return turfLocationOf ? turfLocationOf(holder) : null;
};

// ---- the base pipe (pipes/pipes.dm) ----

/** /obj/machinery/atmospherics/pipe */
export class Pipe extends AtmosMachinery {
  override type = "/obj/machinery/atmospherics/pipe";
  /** Gas held while the pipeline is being rebuilt */
  airTemporary: GasMixture | null = null;
  volume = 0;
  override level = 1;
  override usePower = NO_POWER_USE;
  override canUnwrench = 1;
  parent: Pipeline | null = null;
  override canBuckle = true;
  override buckleRequiresRestraints = true;
  override buckleLying = -1;

  override initialize() {
    if (this.pipeColor) this.color = this.pipeColor;
    this.volume = 35 * this.deviceType;
    super.initialize();
  }

  override nullifyNode(i: number) {
    const oldN = this.nodes[i];
    super.nullifyNode(i);
    oldN?.buildNetwork();
  }

  override destroyNetwork() {
    this.parent?.qdel();
    this.parent = null;
  }

  override buildNetwork() {
    if (!this.parent || this.parent.destroyed) {
      this.parent = new Pipeline();
      this.parent.buildPipeline(this);
    }
  }

  override atmosinit(nodeConnects?: number[]) {
    const T = this.getTurf() as (Turf & { intact?: boolean }) | null;
    this.hide(!!T?.intact);
    super.atmosinit(nodeConnects);
  }

  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    this.hide(!!(this.getTurf() as (Turf & { intact?: boolean }) | null)?.intact);
  }

  /** hide(): hidden pipes go invisible under intact floor tiles */
  override hide(intact: boolean) {
    if (this.level === 1 && this.loc?.isTurf()) this.invisibility = intact ? INVISIBILITY_MAXIMUM : 0;
    this.updateIcon();
  }

  releaseAirToTurf() {
    if (!this.airTemporary) return;
    const T = this.getTurf();
    if (T) assumeAir(T, this.airTemporary);
    airUpdate(this, false);
  }

  override returnAir() {
    return this.parent?.air ?? null;
  }
  override returnAnalyzableAir() {
    return this.parent?.air ?? null;
  }
  removeAir(amount: number) {
    return this.parent ? this.parent.air.remove(amount) : new GasMixture();
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/pipe_meter")) {
      user.dropItem(item);
      (item as Item & { setAttachLayer?(l: number): void }).setAttachLayer?.(this.pipingLayer);
      return true;
    }
    return super.attackBy(item, user, params);
  }

  override returnPipenet() {
    return this.parent;
  }
  override setPipenet(P: Pipeline) {
    this.parent = P;
  }
  override addMember(A: AtmosMachinery) {
    this.parent?.addMember(A, this);
  }

  override destroy() {
    this.parent?.qdel();
    this.parent = null;
    this.releaseAirToTurf();
    this.airTemporary = null;
    const T = this.getTurf();
    if (T) {
      for (const meter of [...T.contents]) {
        if (!meter.isType("/obj/machinery/meter") || (meter as Atom & { target?: unknown }).target !== this) continue;
        const PM = world.spawn("/obj/item/pipe_meter", T);
        transferFingerprints(meter, PM);
        meter.qdel();
      }
    }
    super.destroy();
  }

  override updateIcon() {
    super.updateIcon();
    this.updateAlpha();
  }
  updateAlpha() {
    this.alpha = this.invisibility ? 64 : 255;
  }
  updateNodeIcon() {
    for (const N of this.nodes) N?.updateIcon();
  }
  override returnPipenets() {
    return this.parent ? [this.parent] : [];
  }

  /** run_obj_armor(): light melee hits don't hurt pipes */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: import("../../engine/obj").ArmorType = "melee", sound = true) {
    if (flag === "melee" && amount < 12) return 0;
    return super.takeDamage(amount, damageType, flag, sound);
  }

  paint(paintColor: string) {
    this.color = paintColor;
    this.pipeColor = paintColor;
    this.updateNodeIcon();
    return true;
  }
}

// ---- components (components/components_base.dm) ----

/** /obj/machinery/atmospherics/components */
export class Component extends AtmosMachinery {
  override type = "/obj/machinery/atmospherics/components";
  welded = false;
  showpipe = false;
  /** Layer shifting only moves the pipe underlays, not the device itself */
  shiftUnderlayOnly = true;
  parents: (Pipeline | null)[] = [];
  airs: (GasMixture | null)[] = [];
  /** Overlays the device draws on top of itself (update_icon_nopipes) */
  deviceOverlays: Overlay[] = [];
  private pipeUnderlays: Overlay[] = [];

  override initialize() {
    this.parents = new Array(this.deviceType).fill(null);
    this.airs = [];
    for (let i = 0; i < this.deviceType; i++) this.airs.push(new GasMixture(200));
    super.initialize();
  }

  /** update_icon_nopipes(): the device's own sprite */
  updateIconNopipes() {}

  /** update_icon(): the device, then the pipe stubs under it when the pipes are showing */
  override updateIconState() {
    this.updateIconNopipes();
    this.pipeUnderlays = [];
    const T = this.getTurf() as (Turf & { intact?: boolean }) | null;
    if (!T) return;
    if (this.level === 2 || !T.intact) {
      this.showpipe = true;
      this.plane = GAME_PLANE;
    } else {
      this.showpipe = false;
      this.plane = FLOOR_PLANE;
    }
    if (!this.showpipe) return;
    let connected = 0;
    for (const node of this.nodes) {
      if (!node) continue;
      const img = this.getPipeUnderlay("pipe_intact", dirTo(this.x, this.y, node.x, node.y), node.pipeColor);
      this.pipeUnderlays.push(img);
      connected |= img.dir ?? 0;
    }
    for (const direction of CARDINALS) if (this.initializeDirections & direction && !(connected & direction)) this.pipeUnderlays.push(this.getPipeUnderlay("pipe_exposed", direction));
    if (!this.shiftUnderlayOnly) {
      this.pixelX = this.dir & (1 | 2) ? (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_X : 0;
      this.pixelY = this.dir & (4 | 8) ? (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_Y : 0;
    }
  }
  override buildOverlays(): Overlay[] {
    return [...this.pipeUnderlays, ...this.deviceOverlays];
  }

  getPipeUnderlay(state: string, dir: number, color: string | null = null): Overlay {
    const o = getpipeimage("icons/obj/atmospherics/components/binary_devices", state, dir, color, this.shiftUnderlayOnly ? this.pipingLayer : 2);
    o.layer = -1;
    return o;
  }

  override nullifyNode(i: number) {
    if (this.nodes[i]) {
      const p = this.parents[i];
      if (p) this.nullifyPipenet(p);
      this.airs[i] = null;
    }
    super.nullifyNode(i);
  }

  override onConstruction(objColor: string | null = null, setLayer = this.pipingLayer) {
    super.onConstruction(objColor, setLayer);
    this.updateParents();
  }

  override buildNetwork() {
    for (let i = 0; i < this.deviceType; i++) {
      if (this.parents[i]) continue;
      const P = new Pipeline();
      this.parents[i] = P;
      P.buildPipeline(this);
    }
  }

  nullifyPipenet(reference: Pipeline) {
    const i = this.parents.indexOf(reference);
    if (i < 0) return;
    const air = this.airs[i];
    if (air) reference.otherAirs.delete(air);
    reference.otherAtmosmch.delete(this);
    this.parents[i] = null;
  }

  override returnPipenetAir(reference: Pipeline) {
    return this.airs[this.parents.indexOf(reference)] ?? null;
  }

  override pipelineExpansion(reference?: Pipeline) {
    if (reference) return [this.nodes[this.parents.indexOf(reference)] ?? null];
    return super.pipelineExpansion();
  }

  override setPipenet(reference: Pipeline, A: AtmosMachinery) {
    const i = this.nodes.indexOf(A);
    if (i >= 0) this.parents[i] = reference;
  }

  override returnPipenet(A: AtmosMachinery | null = this.nodes[0]) {
    const i = this.nodes.indexOf(A);
    return i >= 0 ? this.parents[i] : null;
  }

  override replacePipenet(Old: Pipeline, New: Pipeline) {
    const i = this.parents.indexOf(Old);
    if (i >= 0) this.parents[i] = New;
  }

  override addMember(A: AtmosMachinery) {
    const P = this.returnPipenet(A);
    if (!P) {
      warn(`null.addMember() called by ${this.type} at ${this.x},${this.y},${this.z}`);
      return;
    }
    P.addMember(A, this);
  }

  /** Links reconcile_air() follows through this device: open valves and connected portables */
  reconcileLinks(_PL: Pipeline[], _GL: GasMixture[]) {}

  override unsafePressureRelease(user: Mob | null, pressures: number | null = null) {
    super.unsafePressureRelease(user, pressures);
    const T = this.getTurf();
    if (!T || pressures === null) return;
    const environment = returnAir(T);
    let lost = 0;
    let timesLost = 0;
    for (let i = 0; i < this.deviceType; i++) {
      const air = this.airs[i];
      if (!air) continue;
      lost += (pressures * environment.volume) / (air.temperature * R_IDEAL_GAS_EQUATION);
      timesLost++;
    }
    if (!timesLost) return;
    const sharedLoss = lost / timesLost;
    let toRelease: GasMixture | null = null;
    for (let i = 0; i < this.deviceType; i++) {
      const air = this.airs[i];
      if (!air) continue;
      if (!toRelease) toRelease = air.remove(sharedLoss);
      else toRelease.merge(air.remove(sharedLoss));
    }
    assumeAir(T, toRelease);
    airUpdate(this, true);
  }

  /** update_parents(): the pipelines on our nodes need to reconcile next tick */
  updateParents() {
    for (let i = 0; i < this.deviceType; i++) {
      if (!this.parents[i]) {
        warn("Component is missing a pipenet! Rebuilding...");
        this.buildNetwork();
      }
      const parent = this.parents[i];
      if (parent) parent.update = true;
    }
  }

  override returnPipenets() {
    const out: Pipeline[] = [];
    for (const N of this.nodes) {
      const P = this.returnPipenet(N);
      if (P) out.push(P);
    }
    return out;
  }

  /** ui_status(): the window refuses anyone without access */
  uiAllowed(user: Mob) {
    if (this.allowed(user)) return true;
    user.toChat("<span class='danger'>Access denied.</span>");
    return false;
  }

  override returnAnalyzableAir() {
    return this.airs.filter((a): a is GasMixture => !!a);
  }
}

/** /obj/machinery/atmospherics/components/unary */
export class UnaryComponent extends Component {
  override type = "/obj/machinery/atmospherics/components/unary";
  override deviceType = UNARY;
  override pipeFlags = PIPING_ONE_PER_TURF;
  override constructionType: string | null = "/obj/item/pipe/directional";
  uid = "";
  override setInitDirections() {
    this.initializeDirections = this.dir;
  }
  override onConstruction(objColor: string | null = null, setLayer = this.pipingLayer) {
    super.onConstruction(objColor, setLayer);
    this.updateIcon();
  }
  override hide(_intact: boolean) {
    this.updateIcon();
  }
  assignUidVents() {
    this.uid = String(glUid++);
    return this.uid;
  }
}
let glUid = 1;

/** /obj/machinery/atmospherics/components/binary */
export class BinaryComponent extends Component {
  override type = "/obj/machinery/atmospherics/components/binary";
  override deviceType = BINARY;
  override setInitDirections() {
    this.initializeDirections = this.dir === 1 || this.dir === 2 ? 1 | 2 : 4 | 8;
  }
  override hide(_intact: boolean) {
    this.updateIcon();
  }
  override getNodeConnects() {
    return [turnAround(this.dir), this.dir];
  }
}

/** /obj/machinery/atmospherics/components/trinary: node 1 at the back, node 2 to the side, node 3 in front (flipping swaps 1 and 3) */
export class TrinaryComponent extends Component {
  override type = "/obj/machinery/atmospherics/components/trinary";
  override deviceType = TRINARY;
  override pipeFlags = PIPING_ONE_PER_TURF;
  flipped = false;
  override setInitDirections() {
    const map: Record<number, number> = { 1: 4 | 1 | 2, 2: 2 | 8 | 1, 4: 4 | 8 | 2, 8: 8 | 1 | 4 };
    this.initializeDirections = map[this.dir] ?? 0;
  }
  override getNodeConnects() {
    // turn(dir, -90) is clockwise in BYOND; turnDir is clockwise for positive angles
    let n1 = turnAround(this.dir);
    const n2 = turnDir(this.dir, 90);
    let n3 = this.dir;
    if (this.flipped) {
      n1 = turnAround(n1);
      n3 = turnAround(n3);
    }
    return [n1, n2, n3];
  }
}


// ---- setup (SSair.setup_atmos_machinery, setup_pipenets, setup_template_machinery) ----

/** setup_atmos_machinery() then setup_pipenets(): every device finds its nodes, then the networks are built */
export function setupAtmosMachinery() {
  const all = [...world.instancesOf(AtmosMachinery)].filter((A) => !A.destroyed && A.getTurf() && A.processAtmosMachinery);
  for (const A of all) A.atmosinit();
  for (const A of all) A.buildNetwork();
}

SSair.machinerySetup.push(setupAtmosMachinery);

/** Machinery loaded after the air subsystem started (shuttles, away missions, ruins) is set up once the load ends */
const pendingTemplate = new Set<AtmosMachinery>();
let templateQueued = false;
function queueTemplateMachinery(A: AtmosMachinery) {
  pendingTemplate.add(A);
  if (templateQueued) return;
  templateQueued = true;
  queueMicrotask(() => {
    templateQueued = false;
    const list = [...pendingTemplate].filter((M) => !M.destroyed && !M.atmosInitialized && M.getTurf());
    pendingTemplate.clear();
    setupTemplateMachinery(list);
  });
}
function unqueueTemplateMachinery(A: AtmosMachinery) {
  pendingTemplate.delete(A);
}
/** setup_template_machinery() */
export function setupTemplateMachinery(atmosMachines: AtmosMachinery[]) {
  for (const A of atmosMachines) A.atmosinit();
  for (const A of atmosMachines) A.buildNetwork();
}


registerType("/obj/machinery/atmospherics", AtmosMachinery);
registerType("/obj/machinery/atmospherics/pipe", Pipe);
registerType("/obj/machinery/atmospherics/components", Component);
registerType("/obj/machinery/atmospherics/components/unary", UnaryComponent);
registerType("/obj/machinery/atmospherics/components/binary", BinaryComponent);
registerType("/obj/machinery/atmospherics/components/trinary", TrinaryComponent);
void DIAGONALS;
void Turf;
