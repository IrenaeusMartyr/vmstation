// Power networks, the power machinery base, cables, cable coils and terminals. Ported from modules/power/powernet.dm,
// power.dm, cable.dm and terminal.dm.
//
// This codebase uses the newer "smart cable": a cable has no endpoints, it links to the cable on every cardinal
// neighbour (linked_dirs), and a powernet is every cable that can reach every other. Powernets are kept up to date
// incrementally: laying a cable merges the networks around it, cutting one splits its neighbours off into fresh
// networks. Machines join the network of the cable node on their own tile (connect_to_network()).
//
// Every machines tick (SSmachines) each powernet resets: what generators added last tick (newavail) becomes this
// tick's avail, and consumers add to load. Anything left over is handed back to the SMES units that supplied it.
import { STAGE_FIVE } from "../../engine/singularity_stage";
import { globalProc } from "../../engine/datum";
import { CARDINALS } from "@vmstation/shared";
import { Obj } from "../../engine/obj";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import type { Area } from "../../engine/area";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { SSmachines } from "../../controllers/subsystems";
import { Machinery, NO_POWER_USE } from "../machinery/machinery";
import { NODECONSTRUCT_1 } from "../machinery/construction";
import { Stack } from "../items/items";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import { prob, rand, clamp } from "../util";
import { prompts } from "../input";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";

/** GLOB.CELLRATE: the conversion between a watt over one machines tick and a unit of cell charge */
export const CELLRATE = 0.002;
/** GLOB.CHARGELEVEL: the most of its capacity a cell can be charged by in one tick */
export const CHARGELEVEL = 0.001;
/** MAXCOIL */
export const MAXCOIL = 30;
/** STAGE_FIVE: the singularity size at which cables are torn up */
const INVISIBILITY_MAXIMUM = 101;

/** BYOND round(x, step) */
function roundTo(x: number, step: number) {
  return Math.round(x / step) * step;
}

/** DisplayPower() */
export function displayPower(powerused: number): string {
  if (powerused < 1000) return `${powerused} W`;
  if (powerused < 1000000) return `${roundTo(powerused * 0.001, 0.01)} kW`;
  if (powerused < 1000000000) return `${roundTo(powerused * 0.000001, 0.001)} MW`;
  return `${roundTo(powerused * 0.000000001, 0.0001)} GW`;
}

/** DisplayJoules() */
export function displayJoules(units: number): string {
  if (units < 1000) return `${roundTo(units, 0.1)} J`;
  if (units < 1000000) return `${roundTo(units * 0.001, 0.01)} kJ`;
  if (units < 1000000000) return `${roundTo(units * 0.000001, 0.01)} MJ`;
  return `${roundTo(units * 0.000000001, 0.01)} GJ`;
}

/** DisplayEnergy(): cell charge units as joules. One unit is 1 kJ with SSmachines at 2 seconds and CELLRATE 0.002 */
export function displayEnergy(units: number): string {
  return displayJoules((units * SSmachines.wait * 0.1) / CELLRATE);
}

// ---- the powernet datum ----

let powernetNumber = 0;

/** /datum/powernet: each contiguous network of cables and the machines connected to it */
export class Powernet {
  /** A unique id */
  number = ++powernetNumber;
  /** All cables */
  cables = new Set<Cable>();
  /** All connected machines */
  nodes = new Set<PowerMachine>();
  /** The current load on the powernet, increased by each machine as it processes */
  load = 0;
  /** What available power was gathered last tick, then becomes... */
  newavail = 0;
  /** ...the current available power in the powernet */
  avail = 0;
  /** The available power as it appears on the power console (gradually updated) */
  viewavail = 0;
  /** The load as it appears on the power console (gradually updated) */
  viewload = 0;
  /** Excess power on the powernet (typically avail - load) */
  netexcess = 0;
  /** Load applied to the powernet between power ticks */
  delayedload = 0;
  destroyed = false;

  constructor() {
    SSmachines.powernets.add(this);
  }

  /** Destroy(): clear every reference to us */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const C of [...this.cables]) {
      this.cables.delete(C);
      C.powernet = null;
    }
    for (const M of [...this.nodes]) {
      this.nodes.delete(M);
      M.powernet = null;
    }
    SSmachines.powernets.delete(this);
  }

  isEmpty() {
    return !this.cables.size && !this.nodes.size;
  }

  /** remove_cable(): if the powernet is then empty, delete it */
  removeCable(C: Cable) {
    this.cables.delete(C);
    C.powernet = null;
    if (this.isEmpty()) this.destroy();
  }

  /** add_cable() */
  addCable(C: Cable) {
    if (C.powernet) {
      if (C.powernet === this) return;
      C.powernet.removeCable(C);
    }
    C.powernet = this;
    this.cables.add(C);
  }

  /** remove_machine(): if the powernet is then empty, delete it */
  removeMachine(M: PowerMachine) {
    this.nodes.delete(M);
    M.powernet = null;
    if (this.isEmpty()) this.destroy();
  }

  /** add_machine() */
  addMachine(M: PowerMachine) {
    if (M.powernet) {
      if (M.powernet === this) return;
      M.disconnectFromNetwork();
    }
    M.powernet = this;
    this.nodes.add(M);
  }

  /** reset(): called at the start of every machines tick */
  reset() {
    // See if there's a surplus of power remaining in the powernet and store unused power in the SMES units
    this.netexcess = this.avail - this.load;
    if (this.netexcess > 100 && this.nodes.size) {
      for (const S of this.nodes) if (S.isType("/obj/machinery/power/smes")) (S as PowerMachine & { restore(): void }).restore();
    }
    // Update the power consoles
    this.viewavail = Math.floor(0.8 * this.viewavail + 0.2 * this.avail);
    this.viewload = Math.floor(0.8 * this.viewload + 0.2 * this.load);
    // Reset the powernet
    this.load = this.delayedload;
    this.delayedload = 0;
    this.avail = this.newavail;
    this.newavail = 0;
  }

  /** get_electrocute_damage() */
  getElectrocuteDamage() {
    if (this.avail >= 1000) return clamp(20 + Math.floor(this.avail / 25000), 20, 195) + rand(-5, 5);
    return 0;
  }
}

// ---- power machinery base ----

/** /obj/machinery/power */
export class PowerMachine extends Machinery {
  override type = "/obj/machinery/power";
  override anchored = true;
  override usePower = NO_POWER_USE;
  override idlePowerUsage = 0;
  override activePowerUsage = 0;
  powernet: Powernet | null = null;

  override destroy() {
    this.disconnectFromNetwork();
    const T = this.getTurf();
    if (T) globalProc.addTimer(() => updateCableIconsOnTurf(T), 300);
    super.destroy();
  }

  // All power generation is handled in addAvail(). Machines use addLoad(), surplus() and avail(); things that are
  // not machines use addDelayedload(), delayedSurplus() and newavail().

  /** should_have_node(): whether the cable under this machine shows a node */
  shouldHaveNode() {
    return false;
  }
  addAvail(amount: number) {
    if (this.powernet) {
      this.powernet.newavail += amount;
      return true;
    }
    return false;
  }
  addLoad(amount: number) {
    if (this.powernet) this.powernet.load += amount;
  }
  surplus() {
    if (this.powernet) return clamp(this.powernet.avail - this.powernet.load, 0, this.powernet.avail);
    return 0;
  }
  avail() {
    return this.powernet ? this.powernet.avail : 0;
  }
  addDelayedload(amount: number) {
    if (this.powernet) this.powernet.delayedload += amount;
  }
  delayedSurplus() {
    if (this.powernet) return clamp(this.powernet.newavail - this.powernet.delayedload, 0, this.powernet.newavail);
    return 0;
  }
  newavail() {
    return this.powernet ? this.powernet.newavail : 0;
  }
  /** disconnect_terminal(): machines without a terminal do nothing */
  disconnectTerminal() {}
  /** can_terminal_dismantle() */
  canTerminalDismantle() {
    return false;
  }

  /** connect_to_network(): join the powernet of the node cable on our turf, or of the terminal there */
  connectToNetwork(): boolean {
    const T = this.loc;
    if (!T || !T.isTurf()) return false;
    const C = getCableNode(T as Turf);
    if (!C || !C.powernet) {
      const term = (T as Turf).contents.find((c): c is Terminal => c instanceof Terminal);
      if (!term || !term.powernet) return false;
      term.powernet.addMachine(this);
      return true;
    }
    C.powernet.addMachine(this);
    return true;
  }

  /** disconnect_from_network() */
  disconnectFromNetwork(): boolean {
    if (!this.powernet) return false;
    this.powernet.removeMachine(this);
    return true;
  }

  /** attackby(): lay a wire from the turf you are standing on */
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (W instanceof CableCoil) {
      const T = user.loc as Turf | null;
      if (!T?.isTurf() || T.intact || !T.isType("/turf/open/floor")) return true;
      if (getDist(this, user) > 1) return true;
      W.placeTurf(T, user);
      return true;
    }
    return super.attackBy(W, user, params);
  }

  /** get_connections(): the cables without a powernet on the neighbouring turfs */
  getConnections(): Cable[] {
    const out: Cable[] = [];
    const here = this.getTurf();
    for (const card of CARDINALS) {
      const T = here?.getStep(card);
      if (T) for (const C of T.contents) if (C instanceof Cable && !C.powernet) out.push(C);
    }
    return out;
  }
  /** get_marked_connections(): every cable on the neighbouring turfs */
  getMarkedConnections(): Cable[] {
    const out: Cable[] = [];
    const here = this.getTurf();
    for (const card of CARDINALS) {
      const T = here?.getStep(card);
      if (T) for (const C of T.contents) if (C instanceof Cable) out.push(C);
    }
    return out;
  }
  /** get_indirect_connections(): the cables without a powernet on our own turf */
  getIndirectConnections(): Cable[] {
    return (this.getTurf()?.contents ?? []).filter((C): C is Cable => C instanceof Cable && !C.powernet);
  }
}

function getDist(a: Atom, b: Atom) {
  const A = a.getTurf(), B = b.getTurf();
  if (!A || !B) return Infinity;
  return Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y));
}

/** update_cable_icons_on_turf() */
export function updateCableIconsOnTurf(T: Turf) {
  for (const C of T.contents) if (C instanceof Cable) C.updateIcon();
}

/** turf/get_cable_node(): the first cable on the turf, if it can have any */
export function getCableNode(T: Turf): Cable | null {
  if (!T.canHaveCabling()) return null;
  for (const C of T.contents) {
    if (C instanceof Cable) {
      C.updateIcon();
      return C;
    }
  }
  return null;
}

/** area/get_apc() */
export function getApc(A: Area): (PowerMachine & ApcLike) | null {
  return (A.apc as (PowerMachine & ApcLike) | null) ?? null;
}

// ---- powernet handling ----

/** propagate_network(): replace the old powernet with a new one throughout the network */
export function propagateNetwork(C: Cable, PN: Powernet, skipAssignedPowernets = false) {
  const foundMachines: PowerMachine[] = [];
  const cables = new Set<Cable>([C]);
  for (const working of cables) {
    for (const entry of working.getCableConnections(skipAssignedPowernets)) cables.add(entry);
  }
  for (const entry of cables) {
    PN.addCable(entry);
    foundMachines.push(...entry.getMachineConnections(skipAssignedPowernets));
  }
  // Now that the powernet is set, connect the machines found to it
  for (const PM of foundMachines) {
    if (!PM.connectToNetwork()) PM.disconnectFromNetwork();
  }
}

/** merge_powernets(): the bigger network (in cable count) absorbs the other */
export function mergePowernets(net1: Powernet | null, net2: Powernet | null): Powernet | undefined {
  if (!net1 || !net2 || net1 === net2) return undefined;
  if (net1.cables.size < net2.cables.size) [net1, net2] = [net2, net1];
  for (const C of [...net2.cables]) net1.addCable(C);
  for (const Node of [...net2.nodes]) {
    if (!Node.connectToNetwork()) Node.disconnectFromNetwork();
  }
  return net1;
}

/** SSmachines.makepowernets(): build every powernet from scratch */
export function makePowernets() {
  for (const PN of [...SSmachines.powernets]) (PN as Powernet).destroy();
  SSmachines.powernets.clear();
  for (const PC of cableList) {
    if (!PC.powernet) {
      const fresh = new Powernet();
      fresh.addCable(PC);
      propagateNetwork(PC, PC.powernet!);
    }
  }
  connectTerminals();
}
SSmachines.makePowernets = makePowernets;

/** SSmachines.setup_template_powernets(): cables loaded after the round started */
export function setupTemplatePowernets(cables: Cable[]) {
  for (const PC of cables) {
    if (!PC.powernet && !PC.destroyed) {
      const fresh = new Powernet();
      fresh.addCable(PC);
      propagateNetwork(PC, PC.powernet!);
    }
  }
}

/** Terminals with no cable under them connect what else is on their tile */
function connectTerminals() {
  for (const T of terminals) if (!T.powernet) T.connectToNetwork();
}

const pendingTemplateCables = new Set<Cable>();
let templateQueued = false;
function queueTemplateCable(C: Cable | null) {
  if (C) pendingTemplateCables.add(C);
  if (templateQueued) return;
  templateQueued = true;
  queueMicrotask(() => {
    templateQueued = false;
    const list = [...pendingTemplateCables];
    pendingTemplateCables.clear();
    setupTemplatePowernets(list);
    connectTerminals();
  });
}

type ApcLike = { terminal: Terminal | null; cell: (Item & { charge: number; use(n: number): boolean; getElectrocuteDamage(): number }) | null; area: Area | null };
type CellLike = Item & { charge: number; use(n: number): boolean; getElectrocuteDamage(): number };

/**
 * electrocute_mob(): shock a mob from a power source and drain the energy it took.
 * The source can be an area (its APC), a cable (its powernet), a powernet, a power cell or an APC. Returns the
 * energy drained.
 */
export function electrocuteMob(M: Mob | null, powerSource: Area | Cable | Powernet | Atom | null | undefined, source: Atom, siemensCoeff = 1, distCheck = false): number {
  if (!M || !(M instanceof Living) || M.loc?.isType("/obj/mecha")) return 0;
  if (distCheck && getDist(source, M) > 1) return 0;
  if (M instanceof Human) {
    const G = M.slots.gloves;
    if (G && G.siemensCoefficient === 0) return 0;
  }
  let sourceArea: Area | null = null;
  let src: unknown = powerSource;
  if (src && (src as Atom).isType?.("/area")) {
    sourceArea = src as Area;
    src = getApc(sourceArea);
  }
  if (src instanceof Cable) src = src.powernet;
  let PN: Powernet | null = null;
  let cell: CellLike | null = null;
  if (src instanceof Powernet) PN = src;
  else if (src && (src as Atom).isType?.("/obj/item/stock_parts/cell")) cell = src as CellLike;
  else if (src && (src as Atom).isType?.("/obj/machinery/power/apc")) {
    const apc = src as PowerMachine & ApcLike;
    cell = apc.cell;
    if (apc.terminal) PN = apc.terminal.powernet;
  } else if (!src) return 0;
  else {
    log(LogCategory.Admin, `ERROR: electrocute_mob(${M.name}, ${String(src)}, ${source.name}): wrong power_source`);
    return 0;
  }
  if (!cell && !PN) return 0;
  const PNDamage = PN ? PN.getElectrocuteDamage() : 0;
  const cellDamage = cell ? cell.getElectrocuteDamage() : 0;
  let shockDamage = 0;
  let usingNet: boolean;
  if (PNDamage >= cellDamage) {
    usingNet = true;
    shockDamage = PNDamage;
  } else {
    usingNet = false;
    shockDamage = cellDamage;
  }
  const drainedHp = M.electrocuteAct(shockDamage, source, siemensCoeff) || 0;
  log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} was electrocuted by ${source.name}`);
  const drainedEnergy = drainedHp * 20;
  if (sourceArea) sourceArea.usePower(drainedEnergy / CELLRATE, "equip");
  else if (usingNet && PN) {
    const drainedPower = drainedEnergy / CELLRATE;
    PN.delayedload += Math.min(drainedPower, Math.max(PN.newavail - PN.delayedload, 0));
  } else if (cell) cell.use(drainedEnergy);
  return drainedEnergy;
}

// ---- cables ----

/** GLOB.cable_list */
export const cableList = new Set<Cable>();

/** GLOB.wire_node_generating_types: things that aren't power machines but still give the cable under them a node */
const WIRE_NODE_GENERATING_TYPES = ["/obj/structure/grille"];

const UNDER_SMES = -1;
const UNDER_TERMINAL = 1;

/** /obj/structure/cable */
export class Cable extends Obj {
  override type = "/obj/structure/cable";
  override anchored = true;
  /** Underfloor */
  override level = 1;
  /** Bitflag of the directions this cable links to */
  linkedDirs = 0;
  /** Used for the sprite */
  node = false;
  powernet: Powernet | null = null;

  override initialize() {
    super.initialize();
    const T = this.getTurf();
    if (this.level === 1 && T) this.hide(T.intact);
    cableList.add(this);
    this.connectWire();
    // Cables loaded after SSmachines built the powernets (shuttles, ruins, away missions) get theirs once the load ends
    if (SSmachines.initialized && world.mapload) queueTemplateCable(this);
  }

  /** beforeShuttleMove(): cut from the network it leaves behind */
  override beforeShuttleMove() {
    this.cutCableFromPowernet(false);
  }
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    const T = this.getTurf();
    if (this.level === 1 && T) this.hide(T.intact);
    this.connectWire(true);
    this.propogateIfNoNetwork();
  }

  /** connect_wire(): link to the cables on every cardinal neighbour. An SMES never links to its own terminal */
  connectWire(clearBeforeUpdating = false) {
    let underThing = 0;
    if (clearBeforeUpdating) this.linkedDirs = 0;
    let searchParent: PowerMachine | null = null;
    const here = this.getTurf();
    if (!here) return;
    for (const P of here.contents) {
      if (P instanceof Terminal) {
        underThing = UNDER_TERMINAL;
        searchParent = P;
        break;
      }
      if (P.isType("/obj/machinery/power/smes")) {
        underThing = UNDER_SMES;
        searchParent = P as PowerMachine;
        break;
      }
    }
    for (const checkDir of CARDINALS) {
      const TB = here.getStep(checkDir);
      if (!TB) continue;
      // Don't link an SMES to its terminal. During map loading a terminal may not have found its SMES yet, so an
      // unclaimed terminal (or SMES) counts as linked too
      if (underThing === UNDER_SMES) {
        const term = TB.contents.find((c): c is Terminal => c instanceof Terminal);
        if (term && (!term.master || term.master === searchParent)) continue;
      } else if (underThing === UNDER_TERMINAL) {
        const S = TB.contents.find((c) => c.isType("/obj/machinery/power/smes")) as (PowerMachine & { terminal: Terminal | null }) | undefined;
        if (S && (!S.terminal || S.terminal === searchParent)) continue;
      }
      const inverse = turn180(checkDir);
      for (const C of TB.contents) {
        if (!(C instanceof Cable)) continue;
        this.linkedDirs |= checkDir;
        C.linkedDirs |= inverse;
        C.updateIcon();
      }
    }
    this.updateIcon();
  }

  override destroy() {
    // Clear the linked indicator bitflags
    const here = this.getTurf();
    for (const checkDir of CARDINALS) {
      if (!(this.linkedDirs & checkDir)) continue;
      const C = here?.getStep(checkDir)?.contents.find((c): c is Cable => c instanceof Cable);
      if (C) {
        C.linkedDirs &= ~turn180(checkDir);
        C.updateIcon();
      }
    }
    if (this.powernet) this.cutCableFromPowernet();
    cableList.delete(this);
    super.destroy();
  }

  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const coil = world.spawn<CableCoil>("/obj/item/stack/cable_coil", this.getTurf());
      coil.amount = 1;
      coil.updateIcon();
    }
    this.qdel();
  }

  /** hide(): underfloor cables are invisible under an intact floor */
  override hide(intact: boolean) {
    if (this.level === 1 && this.loc?.isTurf()) this.invisibility = intact ? INVISIBILITY_MAXIMUM : 0;
    this.updateIcon();
  }

  override updateIconState() {
    if (!this.linkedDirs) {
      this.iconState = "noconnection";
      return;
    }
    const dirs = CARDINALS.filter((d) => this.linkedDirs & d).map(String);
    let dirString = dirs.join("-");
    if (dirs.length > 1) {
      for (const O of this.getTurf()?.contents ?? []) {
        if (!(O instanceof Obj)) continue;
        if (WIRE_NODE_GENERATING_TYPES.includes(O.type)) {
          dirString += "-node";
          break;
        } else if (O instanceof PowerMachine && O.shouldHaveNode()) {
          dirString += "-node";
          break;
        }
      }
    }
    this.iconState = dirString;
  }

  /** handlecable(): wirecutters cut it, a multitool reads the power passing through */
  override attackBy(W: Item, user: Mob): boolean {
    const T = this.getTurf();
    if (!T || T.intact) return false;
    if (W.isTool("wirecutter")) {
      if (this.shock(user, 50)) return true;
      user.visibleMessage(`${escapeHtml(user.name)} cuts the cable.`, "<span class='notice'>You cut the cable.</span>");
      investigateLog(this, `was cut by ${keyName(user)} in ${areaCoord(this)}`, InvestigateSubject.Wires);
      this.deconstruct();
      return true;
    }
    if (W.isTool("multitool")) {
      if (this.powernet && this.powernet.avail > 0) user.toChat(`<span class='danger'>Total power: ${displayPower(this.powernet.avail)}\nLoad: ${displayPower(this.powernet.load)}\nExcess power: ${displayPower(this.surplus())}</span>`);
      else user.toChat("<span class='danger'>The cable is not powered.</span>");
      this.shock(user, 5, 0.2);
      return true;
    }
    return false;
  }

  /** shock(): shock the user with probability prb */
  shock(user: Mob, prb: number, siemensCoeff = 1) {
    if (!prob(prb)) return false;
    if (electrocuteMob(user, this.powernet, this, siemensCoeff)) {
      doSparks(5, true, this);
      return true;
    }
    return false;
  }

  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct();
  }

  // ---- power ----
  addAvail(amount: number) {
    if (this.powernet) this.powernet.newavail += amount;
  }
  addLoad(amount: number) {
    if (this.powernet) this.powernet.load += amount;
  }
  surplus() {
    if (this.powernet) return clamp(this.powernet.avail - this.powernet.load, 0, this.powernet.avail);
    return 0;
  }
  avail() {
    return this.powernet ? this.powernet.avail : 0;
  }
  addDelayedload(amount: number) {
    if (this.powernet) this.powernet.delayedload += amount;
  }
  delayedSurplus() {
    if (this.powernet) return clamp(this.powernet.newavail - this.powernet.delayedload, 0, this.powernet.newavail);
    return 0;
  }
  newavail() {
    return this.powernet ? this.powernet.newavail : 0;
  }

  // ---- cable laying helpers ----

  /** mergeConnectedNetworks(): merge with the powernet of the cable in a direction */
  mergeConnectedNetworks(direction: number) {
    const inverseDir = !direction ? 0 : turn180(direction);
    const TB = this.getTurf()?.getStep(direction);
    if (!TB) return;
    for (const C of TB.contents) {
      if (!(C instanceof Cable) || C === this) continue;
      if (!(C.linkedDirs & inverseDir)) continue;
      // A matching cable without a powernet gets one (this should not happen)
      if (!C.powernet) new Powernet().addCable(C);
      if (this.powernet) mergePowernets(this.powernet, C.powernet);
      else C.powernet!.addCable(this);
    }
  }

  /** mergeConnectedNetworksOnTurf(): connect the power machines on our turf */
  mergeConnectedNetworksOnTurf() {
    const toConnect: PowerMachine[] = [];
    this.node = false;
    if (!this.powernet) new Powernet().addCable(this);
    for (const AM of this.getTurf()?.contents ?? []) {
      if (AM.isType("/obj/machinery/power/apc")) {
        const N = AM as PowerMachine & ApcLike;
        // APCs are connected through their terminal
        if (!N.terminal) continue;
        if (N.terminal.powernet === this.powernet) continue;
        toConnect.push(N.terminal);
      } else if (AM instanceof PowerMachine) {
        if (AM.powernet === this.powernet) continue;
        toConnect.push(AM);
      }
    }
    for (const PM of toConnect) {
      this.node = true;
      if (!PM.connectToNetwork()) PM.disconnectFromNetwork();
    }
  }

  /** get_cable_connections() */
  getCableConnections(_powernetlessOnly = false): Cable[] {
    const out: Cable[] = [];
    const here = this.getTurf();
    for (const checkDir of CARDINALS) {
      if (!(this.linkedDirs & checkDir)) continue;
      const T = here?.getStep(checkDir);
      const C = T?.contents.find((c): c is Cable => c instanceof Cable);
      if (C) out.push(C);
    }
    return out;
  }

  /** get_machine_connections(): the anchored power machines on our turf */
  getMachineConnections(powernetlessOnly = false): PowerMachine[] {
    const out: PowerMachine[] = [];
    for (const P of this.getTurf()?.contents ?? []) {
      if (!(P instanceof PowerMachine)) continue;
      if (!powernetlessOnly || !P.powernet) if (P.anchored) out.push(P);
    }
    return out;
  }

  /** auto_propogate_cut_cable() */
  autoPropogateCutCable(O: Cable) {
    if (O && !O.destroyed) propagateNetwork(O, new Powernet());
  }

  /** propogate_if_no_network(): if propagation runs into another network, that one is used instead */
  propogateIfNoNetwork() {
    if (this.powernet) return;
    propagateNetwork(this, new Powernet(), true);
  }

  /** cut_cable_from_powernet(): cut the powernet at this cable and rebuild the networks on either side */
  cutCableFromPowernet(remove = true) {
    if (!this.powernet) return;
    const terminal = this.getTurf()?.contents.find((c): c is Terminal => c instanceof Terminal);
    const T1 = this.getTurf();
    if (!T1) return;
    // Clear the powernet of any machines on the tile first
    for (const P of [...T1.contents]) if (P instanceof PowerMachine) P.disconnectFromNetwork();
    const PList: Cable[] = [];
    for (const dirCheck of CARDINALS) {
      if (!(this.linkedDirs & dirCheck)) continue;
      const C = T1.getStep(dirCheck)?.contents.find((c): c is Cable => c instanceof Cable);
      if (C) PList.push(C);
    }
    // Take the cut cable off its turf and powernet so that propagate_network doesn't count it
    if (remove) this.forceMove(null);
    this.powernet.removeCable(this);
    // What stands on a terminal is still connected through it
    if (remove && terminal && !terminal.destroyed) terminal.connectToNetwork();
    let first = true;
    for (const O of PList) {
      if (first) {
        first = false;
        continue;
      }
      // Deferred, so that a singularity or explosion destroying a line of X cables doesn't rebuild the network X times
      queueMicrotask(() => O.autoPropogateCutCable(O));
    }
  }
}

function turn180(dir: number) {
  return ({ 1: 2, 2: 1, 4: 8, 8: 4 } as Record<number, number>)[dir] ?? 0;
}

// ---- the cable coil ----

/** /obj/item/stack/cable_coil */
export class CableCoil extends Stack {
  override type = "/obj/item/stack/cable_coil";
  override maxAmount = MAXCOIL;
  override singularName = "cable piece";
  override mergeType = "/obj/item/stack/cable_coil";
  itemColor = "red";

  override initialize() {
    // /cut has no amount set and starts with one or two pieces
    if (this.isType("/obj/item/stack/cable_coil/cut") && !this.amount) this.amount = rand(1, 2);
    super.initialize();
    this.pixelX = rand(-2, 2);
    this.pixelY = rand(-2, 2);
    this.updateIcon();
  }

  override updateIconState() {
    this.iconState = `coil${this.amount < 3 ? this.amount : ""}`;
    this.name = `cable ${this.amount < 3 ? "piece" : "coil"}`;
  }

  /** cyborg/attack_self(): pick a cable colour */
  override attackSelf(user: Mob) {
    if (!this.isType("/obj/item/stack/cable_coil/cyborg")) return super.attackSelf(user);
    void prompts.choose(user, "Pick a cable color.", ["red", "yellow", "green", "blue", "pink", "orange", "cyan", "white"]).then((c) => {
      if (!c) return;
      this.itemColor = c;
      this.updateIcon();
    });
  }

  /** attack(): cable mends the burnt wiring of a robotic limb */
  override attack(H: Mob, user: Mob) {
    if (!(H instanceof Human)) return super.attack(H, user);
    const zone = checkZoneOf(user.zoneSelected);
    if (zone === "chest" || H.missingLimbs.has(zone) || !H.roboticLimbs.has(zone)) return super.attack(H, user);
    void (async () => {
      if (user === H) {
        user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts to fix some of the wires in ${escapeHtml(H.name)}'s ${zoneName(zone)}.</span>`, `<span class='notice'>You start fixing some of the wires in ${H === user ? "your" : `${escapeHtml(H.name)}'s`} ${zoneName(zone)}.</span>`);
        if (!(await user.doMob(H, 5000))) return true;
      }
      const { itemHealRobotic } = await import("../mobs/limbs");
      if (itemHealRobotic(H, user, 0, 15)) this.use(1);
      return true;
    })();
  }

  /** give(): add cable to the stack */
  give(extra: number) {
    this.amount = Math.min(this.maxAmount, this.amount + extra);
    this.updateIcon();
  }

  /** get_new_cable() */
  getNewCable(location: Turf): Cable {
    return world.spawn<Cable>("/obj/structure/cable", location);
  }

  /** place_turf(): called when the coil is clicked on a turf */
  placeTurf(T: Turf, user: Mob): Cable | null {
    if (!user.loc?.isTurf()) return null;
    if (!T.isTurf() || T.intact || !T.canHaveCabling()) {
      user.toChat("<span class='warning'>You can only lay cables on catwalks and plating!</span>");
      return null;
    }
    if (this.amount < 1) {
      user.toChat("<span class='warning'>There is no cable left!</span>");
      return null;
    }
    if (getDist(T, user) > 1) {
      user.toChat("<span class='warning'>You can't lay cable at a place that far away!</span>");
      return null;
    }
    if (T.contents.some((c) => c instanceof Cable)) {
      user.toChat("<span class='warning'>There's already a cable at that position!</span>");
      return null;
    }
    const C = this.getNewCable(T);
    // Give the cable a new powernet; it is merged with its neighbours' right after
    new Powernet().addCable(C);
    for (const dirCheck of CARDINALS) C.mergeConnectedNetworks(dirCheck);
    C.mergeConnectedNetworksOnTurf();
    this.use(1);
    if (C.shock(user, 50)) {
      if (prob(50)) {
        const coil = world.spawn<CableCoil>("/obj/item/stack/cable_coil", C.getTurf());
        coil.amount = 1;
        coil.updateIcon();
        C.deconstruct();
      }
    }
    return C;
  }
}

function checkZoneOf(z: string): string {
  const map: Record<string, string> = { eyes: "head", mouth: "head", groin: "chest", l_hand: "l_arm", r_hand: "r_arm", l_foot: "l_leg", r_foot: "r_leg" };
  return map[z] ?? z;
}
function zoneName(z: string) {
  return ({ head: "head", chest: "chest", l_arm: "left arm", r_arm: "right arm", l_leg: "left leg", r_leg: "right leg" } as Record<string, string>)[z] ?? z;
}

// ---- the terminal ----

const terminals = new Set<Terminal>();

/**
 * /obj/machinery/power/terminal: the underfloor wiring an APC or SMES connects to the grid through. Without a cable
 * under it, it still carries power for what stands on it: the generator on the merchant freighter's charges the
 * freighter's SMES that way
 */
export class Terminal extends PowerMachine {
  override type = "/obj/machinery/power/terminal";
  override level = 1;
  master: PowerMachine | null = null;

  override initialize() {
    super.initialize();
    const T = this.getTurf();
    if (this.level === 1 && T) this.hide(T.intact);
    terminals.add(this);
    if (SSmachines.initialized && world.mapload) queueTemplateCable(null);
  }

  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    const T = this.getTurf();
    if (this.level === 1 && T) this.hide(T.intact);
  }

  override destroy() {
    terminals.delete(this);
    if (this.master) {
      this.master.disconnectTerminal();
      this.master = null;
    }
    // Nothing on the tile is connected through it any more
    const T = this.getTurf();
    if (T && !getCableNode(T)) for (const P of T.contents) if (P instanceof PowerMachine) P.disconnectFromNetwork();
    super.destroy();
  }

  /** connect_to_network(): to the cable here, or else a network of its own for the machines on the tile */
  override connectToNetwork(): boolean {
    if (super.connectToNetwork()) return true;
    const T = this.getTurf();
    if (!T) return false;
    new Powernet().addMachine(this);
    for (const P of T.contents) if (P instanceof PowerMachine && P !== this && P.anchored && !P.powernet) P.connectToNetwork();
    return true;
  }

  override shouldHaveNode() {
    return true;
  }

  override hide(intact: boolean) {
    if (intact) {
      this.invisibility = INVISIBILITY_MAXIMUM;
      this.iconState = "term-f";
    } else {
      this.invisibility = 0;
      this.iconState = "term";
    }
  }

  /** dismantle(): cut the terminal's cables */
  async dismantle(user: Mob, I: Item) {
    const T = this.loc;
    if (T?.isTurf() && (T as Turf).intact) {
      user.toChat("<span class='warning'>You must first expose the power terminal!</span>");
      return;
    }
    if (this.master && !this.master.canTerminalDismantle()) return;
    user.visibleMessage(`${escapeHtml(user.name)} dismantles the power terminal from ${escapeHtml(this.master?.name ?? "nothing")}.`, "<span class='notice'>You begin to cut the cables...</span>");
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    if (await I.useTool(this, user, 5000)) {
      if (this.master && !this.master.canTerminalDismantle()) return;
      if (prob(50) && electrocuteMob(user, this.powernet, this, 1, true)) {
        if (this.master) doSparks(5, true, this.master);
        return;
      }
      const coil = world.spawn<CableCoil>("/obj/item/stack/cable_coil", this.getTurf());
      coil.amount = 10;
      coil.updateIcon();
      user.toChat("<span class='notice'>You cut the cables and dismantle the power terminal.</span>");
      this.qdel();
    }
  }

  override wirecutterAct(user: Mob, I: Item) {
    void this.dismantle(user, I);
    return true;
  }
}


registerType("/obj/structure/cable", Cable);
registerType("/obj/item/stack/cable_coil", CableCoil);
registerType("/obj/machinery/power", PowerMachine);
registerType("/obj/machinery/power/terminal", Terminal);
