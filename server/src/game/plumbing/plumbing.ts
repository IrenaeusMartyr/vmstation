// The plumbing component and ductnets, from datums/components/plumbing.dm, datums/ductnet.dm and
// __DEFINES/plumbing.dm: what plumbing machines supply and demand in which directions, the nets of ducts that join
// them, and SSfluids, which asks every demander's suppliers for reagents.
import { CARDINALS, NORTH, SOUTH, EAST, WEST, turnDir } from "@vmstation/shared";
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { world } from "../../engine/world";
import { Master, ProcessingSubsystem } from "../../controllers/master";
import type { Reagents } from "../reagents/holder";

export const enum DuctLayer {
  First = 1,
  Second = 2,
  Third = 4,
  Fourth = 8,
  Fifth = 16,
}
export const DUCT_LAYER_DEFAULT = DuctLayer.Third;

/** SSfluids: SS_TICKER with a wait of 20 ticks, a second at twenty frames a second */
export const SSfluids = Master.add(new ProcessingSubsystem("Fluids", 1000));

/** What a ductnet needs from the ducts it holds (ducts.ts), kept as an interface so the two modules don't import each other */
export interface DuctLike extends Atom {
  duct: Ductnet | null;
  neighbours: DuctLike[];
  attemptConnect(): void;
}

const DIR_ANGLE: Record<number, number> = { [NORTH]: 0, [EAST]: 90, [SOUTH]: 180, [WEST]: 270 };
/** BYOND's turn(), counter-clockwise */
const turn = (dir: number, angle: number) => turnDir(dir, -angle);

/** /datum/ductnet: we handle the unity part of plumbing. We track who is connected to who */
export class Ductnet {
  suppliers: Plumbing[] = [];
  demanders: Plumbing[] = [];
  ducts: DuctLike[] = [];
  capacity = 0;
  destroyed = false;

  /** Add a duct to our network */
  addDuct(D: DuctLike | null) {
    if (!D || this.ducts.includes(D)) return;
    this.ducts.push(D);
    D.duct = this;
  }

  /** Remove a duct from our network and commit suicide, because this is probably easier than to check who that duct was connected to and what part of us was lost */
  removeDuct(ducting: DuctLike) {
    this.destroyNetwork(false);
    // we destroyed the network, so now we tell the disconnected ducts neighbours they can start making a new ductnet
    for (const D of [...ducting.neighbours]) D.attemptConnect();
    this.destroyed = true;
  }

  /** Add a plumbing object to either demanders or suppliers */
  addPlumber(P: Plumbing, dir: number) {
    if (!P.canAdd(this, dir)) return;
    P.ducts.set(dir, this);
    if (dir & P.supplyConnects) this.suppliers.push(P);
    else if (dir & P.demandConnects) this.demanders.push(P);
  }

  /** Remove a plumber. We dont delete ourselves because ductnets dont persist through plumbing objects */
  removePlumber(P: Plumbing) {
    // we're probably only in one of these, but Remove() is inherently sane so this is fine
    removeOne(this.suppliers, P);
    removeOne(this.demanders, P);
    for (const [dir, net] of [...P.ducts]) if (net === this) P.ducts.delete(dir);
  }

  /** We combine ductnets. This occurs when someone connects to seperate sets of fluid ducts */
  assimilate(D: Ductnet) {
    this.ducts.push(...D.ducts);
    this.suppliers.push(...D.suppliers);
    this.demanders.push(...D.demanders);
    for (const P of [...D.suppliers, ...D.demanders]) {
      // all your ducts are belong to us
      for (const [dir, net] of P.ducts) if (net === D) P.ducts.set(dir, this);
    }
    // forget your old master
    for (const M of D.ducts) M.duct = this;
    D.destroyed = true;
  }

  /** Destroy the network and tell all our ducts and plumbers we are gone */
  destroyNetwork(del = true) {
    for (const P of [...this.suppliers, ...this.demanders]) this.removePlumber(P);
    for (const D of this.ducts) D.duct = null;
    if (del) this.destroyed = true;
  }
}

/** list.Remove(): the last match */
function removeOne<T>(list: T[], item: T) {
  const i = list.lastIndexOf(item);
  if (i >= 0) list.splice(i, 1);
}

/** A movable that holds reagents, as everything plumbed does */
export type PlumbedAtom = Movable & { reagents: Reagents | null };

const components = new WeakMap<Atom, Plumbing>();
/** GetComponent(/datum/component/plumbing) */
export function plumbingOf(A: Atom): Plumbing | null {
  return components.get(A) ?? null;
}

/** /datum/component/plumbing */
export class Plumbing {
  static readonly DEMAND_CONNECTS: number = 0;
  static readonly SUPPLY_CONNECTS: number = 0;
  /** Indexed by direction: the ductnet of the duct pointing that way */
  ducts = new Map<number, Ductnet>();
  /** Shortcut to our parent's reagent holder */
  reagents: Reagents | null;
  /** TRUE if we wanna add proper pipe outlets under our parent object */
  useOverlays = true;
  /** We can't just cut all of the parent's overlays, so we'll track them here */
  ducterlays: Overlay[] = [];
  /** Directions in which we act as a supplier */
  supplyConnects: number;
  /** Directions in which we act as a demander */
  demandConnects: number;
  /** FALSE to pretty much just not exist in the plumbing world so we can be moved, TRUE to go plumbo mode */
  active = false;
  /** If TRUE connects will spin with the parent object visually and codually */
  turnConnects: boolean;
  destroyed = false;

  /** Initialize(start, _turn_connects); turn_connects for whether or not we spin with the object to change our pipes */
  constructor(
    readonly parent: PlumbedAtom,
    start = true,
    turnConnects = true,
  ) {
    const self = this.constructor as typeof Plumbing;
    this.demandConnects = self.DEMAND_CONNECTS;
    this.supplyConnects = self.SUPPLY_CONNECTS;
    this.reagents = parent.reagents;
    this.turnConnects = turnConnects;
    components.set(parent, this);
    if (start) this.enable();
    if (this.useOverlays) this.createOverlays();
  }

  process() {
    if (!this.demandConnects || !this.reagents) {
      SSfluids.processing.delete(this);
      return;
    }
    if (this.reagents.total < this.reagents.maxVolume) for (const D of CARDINALS) if (D & this.demandConnects) this.sendRequest(D);
  }

  /** Can we be added to the ductnet? */
  canAdd(D: Ductnet | null, dir: number): boolean {
    if (!this.active) return false;
    if (!dir || !D) return false;
    if (this.ducts.has(dir)) return false;
    return true;
  }

  /** Called from in process(). Only calls processRequest(), but can be overwritten for children with special behaviour */
  sendRequest(dir: number) {
    this.processRequest(10, null, dir);
  }

  /** Check who can give us what we want, and how many each of them will give us */
  processRequest(amount: number, reagent: string | null, dir: number) {
    const net = this.ducts.get(dir);
    if (!net) return;
    const validSuppliers = net.suppliers.filter((supplier) => supplier.canGive(amount, reagent));
    for (const give of validSuppliers) give.transferTo(this, amount / validSuppliers.length, reagent);
  }

  /** Returns TRUE when they can give the specified amount and reagent. Called by processRequest */
  canGive(amount: number, reagent: string | null): boolean {
    if (!this.reagents || amount <= 0) return false;
    // only asked for one type of reagent
    if (reagent) return this.reagents.has(reagent);
    // take whatever
    return this.reagents.total > 0;
  }

  /** This is where the reagent is actually transferred and is thus the finish point of our process() */
  transferTo(target: Plumbing, amount: number, reagent: string | null): boolean {
    if (!this.reagents || !target?.reagents) return false;
    if (reagent) this.reagents.transferIdTo(target.reagents, reagent, amount);
    else this.reagents.transferTo(target.reagents, amount);
    return true;
  }

  /** We create our luxurious piping overlays/underlays, to indicate where we do what */
  createOverlays() {
    const AM = this.parent;
    for (const I of this.ducterlays) AM.cutOverlay(I);
    this.ducterlays = [];
    for (const D of CARDINALS) {
      // red because red is mean and it takes; blue is nice and gives
      let color: string;
      if (D & this.demandConnects) color = "red";
      else if (D & this.supplyConnects) color = "blue";
      else continue;
      // underneath the parent
      let I: Overlay;
      if (this.turnConnects) {
        const direction = D === NORTH ? "north" : D === SOUTH ? "south" : D === EAST ? "east" : "west";
        I = { icon: "icons/obj/plumbing/plumbers", state: `${direction}-${color}`, layer: -1 };
      } else I = { icon: "icons/obj/plumbing/plumbers", state: color, layer: -1, dir: D };
      AM.addOverlay(I);
      this.ducterlays.push(I);
    }
  }

  /** We stop acting like a plumbing thing and disconnect if we are, so we can safely be moved and stuff */
  disable() {
    if (!this.active) return;
    SSfluids.processing.delete(this);
    for (const D of [...this.ducts.values()]) D.removePlumber(this);
    this.active = false;
    this.reconnectDucts();
  }

  /** Settle wherever we are, and start behaving like a piece of plumbing */
  enable() {
    if (this.active) return;
    this.updateDir();
    this.active = true;
    if (this.demandConnects) SSfluids.processing.add(this);
    this.reconnectDucts();
  }

  private reconnectDucts() {
    for (const D of CARDINALS) {
      if (!(D & (this.demandConnects | this.supplyConnects))) continue;
      const T = this.parent.getTurf()?.getStep(D);
      if (!T) continue;
      for (const duct of [...T.contents]) if (duct.isType("/obj/machinery/duct")) (duct as unknown as DuctLike).attemptConnect();
    }
  }

  /** Toggle our machinery on or off, from default_unfasten_wrench's hook with the new anchored state */
  toggleActive(newState: boolean) {
    if (newState) this.enable();
    else this.disable();
  }

  /** We update our connects only when we settle down by taking our current and original direction to find our new connects */
  updateDir() {
    if (!this.turnConnects) return;
    const self = this.constructor as typeof Plumbing;
    const newDir = this.parent.dir;
    const angle = 180 - (DIR_ANGLE[newDir] ?? 0);
    if (newDir === SOUTH) {
      this.demandConnects = self.DEMAND_CONNECTS;
      this.supplyConnects = self.SUPPLY_CONNECTS;
      return;
    }
    let newDemand = 0;
    let newSupply = 0;
    for (const D of CARDINALS) {
      if (D & self.DEMAND_CONNECTS) newDemand += turn(D, angle);
      if (D & self.SUPPLY_CONNECTS) newSupply += turn(D, angle);
    }
    this.demandConnects = newDemand;
    this.supplyConnects = newSupply;
  }

  /** COMSIG_PARENT_PREQDELETED, and the component going with its parent */
  remove() {
    this.disable();
    components.delete(this.parent);
    this.destroyed = true;
  }
}

/** Has one pipe input that only takes, example is manual output pipe */
export class SimpleDemandPlumbing extends Plumbing {
  static override readonly DEMAND_CONNECTS = NORTH;
}
/** Has one pipe output that only supplies. Example is liquid pump and manual input pipe */
export class SimpleSupplyPlumbing extends Plumbing {
  static override readonly SUPPLY_CONNECTS = NORTH;
}
/** Input and output, like a holding tank */
export class TankPlumbing extends Plumbing {
  static override readonly DEMAND_CONNECTS = WEST;
  static override readonly SUPPLY_CONNECTS = EAST;
}

// COMSIG_MOVABLE_MOVED: moved out of place, it stops being plumbing
world.events.on("movableMoved", (AM: Atom) => {
  const P = components.get(AM);
  if (P) P.disable();
});
// COMSIG_OBJ_DEFAULT_UNFASTEN_WRENCH: wrenched down it plumbs in, unwrenched it lets go
world.events.on("objUnfastenWrench", (O: Atom, anchored: boolean) => {
  const P = components.get(O);
  if (P) P.toggleActive(anchored);
});
