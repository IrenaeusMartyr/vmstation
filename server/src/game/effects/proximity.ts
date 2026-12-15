// The proximity monitor. Ported from game/objects/effects/proximity.dm.
//
// A monitor lays an invisible checker on every turf within its range of the host; anything crossing a checker is
// handed to the receiver's HasProximity(). When the host moves, the checkers are laid out again around it and the
// receiver is told about the host itself. A host that isn't on a turf only watches its own loc, unless the monitor
// is told to look through to the turf (wire: assemblies wired into something).
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { AbstractEffect, Effect } from "./effects";

/** The monitors registered on each host's COMSIG_MOVABLE_MOVED */
const monitorsByHost = new Map<Atom, Set<ProximityMonitor>>();

function registerMove(host: Atom, M: ProximityMonitor) {
  let set = monitorsByHost.get(host);
  if (!set) monitorsByHost.set(host, (set = new Set()));
  set.add(M);
}
function unregisterMove(host: Atom, M: ProximityMonitor) {
  const set = monitorsByHost.get(host);
  if (!set) return;
  set.delete(M);
  if (!set.size) monitorsByHost.delete(host);
}

/** RANGE_TURFS(range, center) */
function rangeTurfs(range: number, center: Turf): Turf[] {
  const out: Turf[] = [];
  for (let y = center.y - range; y <= center.y + range; y++) {
    for (let x = center.x - range; x <= center.x + range; x++) {
      const T = world.turfAt(x, y, center.z);
      if (T) out.push(T);
    }
  }
  return out;
}

/** /datum/proximity_monitor */
export class ProximityMonitor {
  /** The atom we are tracking */
  host: Atom | null = null;
  /** The atom that receives HasProximity() calls */
  hasproxReceiver: Atom | null = null;
  lastHostLoc: Atom | null;
  checkers: ProximityChecker[] = [];
  currentRange: number;
  /** Don't check turfs in range if the host's loc isn't a turf */
  ignoreIfNotOnTurf: boolean;
  /** Look through to the turf when the host is in something: assemblies wired into an explosive */
  wire = false;
  constructor(host: Atom, range: number, ignoreIfNotOnTurf = true) {
    this.lastHostLoc = host.loc;
    this.ignoreIfNotOnTurf = ignoreIfNotOnTurf;
    this.currentRange = range;
    this.setHost(host);
  }
  /** SetHost() */
  setHost(H: Atom, R: Atom | null = null) {
    if (H === this.host) return;
    if (this.host) unregisterMove(this.host, this);
    if (R) this.hasproxReceiver = R;
    // Default case
    else if (this.hasproxReceiver === this.host) this.hasproxReceiver = H;
    this.host = H;
    registerMove(H, this);
    this.lastHostLoc = H.loc;
    this.setRange(this.currentRange, true);
  }
  destroy() {
    if (this.host) unregisterMove(this.host, this);
    this.host = null;
    this.lastHostLoc = null;
    this.hasproxReceiver = null;
    for (const c of this.checkers) c.qdel();
    this.checkers = [];
  }
  /** HandleMove() */
  handleMove() {
    const host = this.host;
    if (!host) return;
    const newHostLoc = host.loc;
    if (this.lastHostLoc === newHostLoc) return;
    this.lastHostLoc = newHostLoc;
    const currRange = this.currentRange;
    this.setRange(currRange, true);
    // If we are processing, we're guaranteed to be a movable
    if (currRange) this.hasproxReceiver?.hasProximity(host as Movable);
  }
  /** SetRange(): true when the range changed (or a rebuild was forced) */
  setRange(range: number, forceRebuild = false): boolean {
    if (!forceRebuild && range === this.currentRange) return false;
    this.currentRange = range;
    const host = this.host;
    if (!host) return true;
    const checkers = this.checkers;
    const oldCheckersLen = checkers.length;
    let locToUse: Atom | null = this.ignoreIfNotOnTurf ? host.loc : host.getTurf();
    // It makes assemblies attached on wires work
    if (this.wire && locToUse && !locToUse.isTurf()) locToUse = locToUse.getTurf();
    if (!locToUse?.isTurf()) {
      // Only check the host's loc
      if (range) {
        let pc: ProximityChecker;
        if (oldCheckersLen) {
          pc = checkers.pop()!;
          for (const c of checkers) c.qdel();
          checkers.length = 0;
        } else pc = ProximityChecker.make(locToUse, this);
        checkers.push(pc);
      }
      return true;
    }
    const turfs = rangeTurfs(range, locToUse as Turf);
    const oldCheckersUsed = Math.min(turfs.length, oldCheckersLen);
    // Reuse what we can
    for (let i = 0; i < oldCheckersLen; i++) {
      if (i < oldCheckersUsed) checkers[i].forceMove(turfs[i]);
      // Delete the leftovers
      else checkers[i].qdel();
    }
    // Create what we lack
    if (oldCheckersLen < turfs.length) for (let i = oldCheckersUsed; i < turfs.length; i++) checkers.push(ProximityChecker.make(turfs[i], this));
    else checkers.length = oldCheckersUsed;
    return true;
  }
}

/** /obj/effect/abstract/proximity_checker */
export class ProximityChecker extends AbstractEffect {
  override type = "/obj/effect/abstract/proximity_checker";
  monitor: ProximityMonitor | null = null;
  static make(loc: Atom | null, monitor: ProximityMonitor): ProximityChecker {
    const pc = world.spawn<ProximityChecker>("/obj/effect/abstract/proximity_checker", loc);
    pc.monitor = monitor;
    return pc;
  }
  override destroy() {
    this.monitor = null;
    super.destroy();
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    // set waitfor = FALSE
    const receiver = this.monitor?.hasproxReceiver;
    if (receiver) queueMicrotask(() => receiver.hasProximity(AM));
  }
}

world.events.on("movableMoved", (AM: Atom) => {
  const set = monitorsByHost.get(AM);
  if (!set) return;
  for (const M of [...set]) M.handleMove();
});

registerType("/obj/effect/abstract/proximity_checker", ProximityChecker);
