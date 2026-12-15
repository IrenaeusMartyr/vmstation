// Fluid ducts, from modules/plumbing/ducts.dm: smart ducts that join whatever is beside them into ductnets (by layer
// and colour), the "dumb" layer-manifold that joins every layer, wrenching them down and loose, and dragging one duct
// onto another with a wrench in hand to force the connection.
import { CARDINALS, NORTH, SOUTH, EAST, WEST, dirTo, turnAround } from "@vmstation/shared";
import { ColourPriority, escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { addFingerprint } from "../forensics";
import { warn } from "../../log";
import { DuctLayer, DUCT_LAYER_DEFAULT, Ductnet, plumbingOf, type DuctLike, type Plumbing } from "./plumbing";

export class Duct extends Machinery implements DuctLike {
  override type = "/obj/machinery/duct";
  /** Bitfield with the directions we're connected in */
  connects = 0;
  /** Set to TRUE to disable smart duct behaviour */
  dumb = false;
  /** Whether we allow our connects to be changed after initialization or not */
  lockConnects = false;
  /** Our ductnet, which tracks what we're connected to */
  duct: Ductnet | null = null;
  /** Amount we can transfer per process. Note that the ductnet can carry as much as the lowest capacity duct */
  capacity = 10;
  /** The color of our duct */
  ductColor: string | null = null;
  /** TRUE to ignore colors, so yeah we also connect with other colors without issue */
  ignoreColors = false;
  /** 1, 2, 4, 8, 16 */
  ductLayer: number = DUCT_LAYER_DEFAULT;
  /** Whether we allow our layers to be altered */
  lockLayers = false;
  /** TRUE to let colors connect when forced with a wrench, false to just not do that at all */
  colorToColorSupport = true;
  /** Whether to even bother with plumbing code or not */
  active = true;
  /** Track ducts we're connected to. Mainly for ducts we connect to that we normally wouldn't, like different layers and colors, for when we regenerate the ducts */
  neighbours: Duct[] = [];

  /** Initialize(mapload, no_anchor, color_of_duct, layer_of_duct, force_connects), passed as spawn vars */
  noAnchor = false;
  colorOfDuct: string | null = null;
  layerOfDuct: number = DUCT_LAYER_DEFAULT;
  forceConnects = 0;

  override initialize() {
    super.initialize();
    if (this.noAnchor) {
      this.active = false;
      this.anchored = false;
    } else if (!this.canAnchor()) {
      warn("Overlapping ducts detected");
      this.qdel();
      return;
    }
    // skip change_connects() because we're still initializing and we need to set our connects at one point
    if (this.forceConnects) this.connects = this.forceConnects;
    if (!this.lockLayers) this.ductLayer = this.layerOfDuct;
    if (!this.ignoreColors) this.ductColor = this.colorOfDuct;
    if (this.ductColor) this.addAtomColour(this.ductColor, ColourPriority.Fixed);
    this.handleLayer();
    for (const D of [...(this.loc?.contents ?? [])]) {
      if (D === this || !(D instanceof Duct)) continue;
      // replace with dropping or something
      if (D.ductLayer & this.ductLayer) {
        this.qdel();
        return;
      }
    }
    if (this.active) this.attemptConnect();
  }

  /** Start looking around us for stuff to connect to */
  attemptConnect() {
    // All connects are gathered here again either way, we might as well reset it so they properly update when reconnecting
    this.resetConnects();
    for (const D of CARDINALS) {
      if (this.dumb && !(D & this.connects)) continue;
      const T = this.getTurf()?.getStep(D);
      if (!T) continue;
      for (const AM of [...T.contents]) if (this.connectNetwork(AM as Movable, D)) this.addConnects(D);
    }
    this.updateIcon();
  }

  /** See if whatever we found can be connected to */
  connectNetwork(AM: Atom, direction: number, ignoreColor = false): boolean {
    if (AM instanceof Duct) return this.connectDuct(AM, direction, ignoreColor);
    const plumber = plumbingOf(AM);
    if (!plumber) return false;
    return this.connectPlumber(plumber, direction);
  }

  /** Connect to a duct */
  connectDuct(D: Duct, direction: number, _ignoreColor = false): boolean {
    const oppositeDir = turnAround(direction);
    if (!this.active || !D.active) return false;
    if (!this.dumb && D.dumb && !(oppositeDir & D.connects)) return false;
    // we eliminated a few more scenario in attempt connect
    if (this.dumb && D.dumb && !(this.connects & D.connects)) return false;
    // check if we're not just comparing two null values
    if (this.duct === D.duct && this.duct) {
      this.addNeighbour(D);
      D.addConnects(oppositeDir);
      D.updateIcon();
      // tell the current pipe to also update its sprite
      return true;
    }
    // we cool
    if (!this.neighbours.includes(D)) {
      if (this.ductColor !== D.ductColor && !(this.ignoreColors || D.ignoreColors)) return false;
      if (!(this.ductLayer & D.ductLayer)) return false;
    }
    if (D.duct) {
      if (this.duct) this.duct.assimilate(D.duct);
      else D.duct.addDuct(this);
    } else if (this.duct) this.duct.addDuct(D);
    else {
      this.createDuct();
      this.duct!.addDuct(D);
    }
    this.addNeighbour(D);
    // tell our buddy its time to pass on the torch of connecting to pipes. This shouldn't ever infinitely loop since it only works on pipes that havent been indoctrinated
    D.attemptConnect();
    return true;
  }

  /** Connect to a plumbing object */
  connectPlumber(P: Plumbing, direction: number): boolean {
    const oppositeDir = turnAround(direction);
    // plumbing devices don't support multilayering. 3 is the default layer so we only use that
    if (this.ductLayer !== DUCT_LAYER_DEFAULT) return false;
    if (!P.active) return false;
    // they should never, ever have supply and demand connects overlap or catastrophic failure
    const compDirections = P.supplyConnects + P.demandConnects;
    if (oppositeDir & compDirections) {
      if (!this.duct) this.createDuct();
      this.duct!.addPlumber(P, oppositeDir);
      return true;
    }
    return false;
  }

  /** We disconnect ourself from our neighbours. We also destroy our ductnet and tell our neighbours to make a new one */
  disconnectDuct() {
    this.anchored = false;
    this.active = false;
    if (this.duct) this.duct.removeDuct(this);
    this.loseNeighbours();
    this.resetConnects();
    this.updateIcon();
  }

  /** Create a new duct datum */
  createDuct() {
    this.duct = new Ductnet();
    this.duct.addDuct(this);
  }

  /** Add a duct as neighbour. This means we're connected and will connect again if we ever regenerate */
  addNeighbour(D: Duct) {
    if (!this.neighbours.includes(D)) this.neighbours.push(D);
    if (!D.neighbours.includes(this)) D.neighbours.push(this);
  }

  /** Remove all our neighbours, and remove us from our neighbours as well */
  loseNeighbours() {
    for (const D of this.neighbours) {
      const i = D.neighbours.indexOf(this);
      if (i >= 0) D.neighbours.splice(i, 1);
    }
    this.neighbours = [];
  }

  /** Add a connect direction */
  addConnects(newConnects: number) {
    if (!this.lockConnects) this.connects |= newConnects;
  }

  /** Remove our connects */
  resetConnects() {
    if (!this.lockConnects) this.connects = 0;
  }

  /** Get a list of the ducts we can connect to if we are dumb */
  getAdjacentDucts(): Duct[] {
    const adjacents: Duct[] = [];
    for (const A of CARDINALS) {
      if (!(A & this.connects)) continue;
      const T = this.getTurf()?.getStep(A);
      for (const D of T?.contents ?? []) if (D instanceof Duct && turnAround(A) & D.connects && D.active) adjacents.push(D);
    }
    return adjacents;
  }

  override updateIconState() {
    let tempIcon = String(initial(this.type, "iconState") ?? "nduct");
    for (const D of CARDINALS) {
      if (!(D & this.connects)) continue;
      if (D === NORTH) tempIcon += "_n";
      if (D === SOUTH) tempIcon += "_s";
      if (D === EAST) tempIcon += "_e";
      if (D === WEST) tempIcon += "_w";
    }
    this.iconState = tempIcon;
  }

  /** Update the layer we are on */
  handleLayer() {
    // it's a bitfield, but it's fine because it only works when there's one layer, and multiple layers should be handled differently
    const offset = ({ [DuctLayer.First]: -10, [DuctLayer.Second]: -5, [DuctLayer.Third]: 0, [DuctLayer.Fourth]: 5, [DuctLayer.Fifth]: 10 } as Record<number, number>)[this.ductLayer];
    this.pixelX = offset as number;
    this.pixelY = offset as number;
  }

  /** wrench_act(): I can also be the RPD */
  override wrenchAct(user: Mob, I: Item): boolean {
    super.wrenchAct(user, I);
    addFingerprint(this, user);
    I.playToolSound(this);
    if (this.anchored) {
      user.visibleMessage(`${e(user.name)} unfastens the ${e(this.name)}.`, `<span class='notice'>You unfasten the ${e(this.name)}.</span>`, "<span class='italics'>You hear ratcheting.</span>");
      this.disconnectDuct();
    } else if (this.canAnchor()) {
      this.anchored = true;
      this.active = true;
      user.visibleMessage(`${e(user.name)} fastens the ${e(this.name)}.`, `<span class='notice'>You fasten the ${e(this.name)}.</span>`, "<span class='italics'>You hear ratcheting.</span>");
      this.attemptConnect();
    }
    return true;
  }

  /** Collection of all the sanity checks to prevent us from stacking ducts that shouldnt be stacked */
  canAnchor(T: Turf | null = null): boolean {
    T ??= this.getTurf();
    for (const D of T?.contents ?? []) {
      if (!(D instanceof Duct)) continue;
      // the original checks its own anchoring here, not the other duct's
      if (!this.anchored) continue;
      for (const A of CARDINALS) if (A & this.connects && A & D.connects) return false;
    }
    return true;
  }

  /** doMove() */
  override forceMove(dest: Atom | null): boolean {
    const r = super.forceMove(dest);
    this.disconnectDuct();
    this.anchored = false;
    return r;
  }

  override destroy() {
    this.disconnectDuct();
    super.destroy();
  }

  /** MouseDrop_T(): another duct dragged onto this one with a wrench in hand forces the connection */
  override mouseDrop(A: Atom, user: Mob): boolean {
    if (!(A instanceof Duct)) return false;
    const D = A;
    const I = user.getActiveHeld();
    if (I?.toolBehaviour !== "wrench") {
      user.toChat("<span class='warning'>You need to be holding a wrench in your active hand to do that!</span>");
      return true;
    }
    const T = this.getTurf();
    const DT = D.getTurf();
    if (!T || !DT || T.z !== DT.z || Math.max(Math.abs(T.x - DT.x), Math.abs(T.y - DT.y)) !== 1) return true;
    const direction = dirTo(T.x, T.y, DT.x, DT.y);
    if (!(CARDINALS as readonly number[]).includes(direction)) return true;
    this.connectNetwork(D, direction, true);
    this.addConnects(direction);
    this.updateIcon();
    return true;
  }
}

/** Has a total of 5 layers and doesnt give a shit about color. It's also dumb so doesnt autoconnect */
export class MultilayeredDuct extends Duct {
  override type = "/obj/machinery/duct/multilayered";

  override updateIconState() {
    this.iconState = String(initial(this.type, "iconState") ?? "multiduct");
    if (this.connects & NORTH || this.connects & SOUTH) {
      this.iconState += "_vertical";
      this.pixelX = -15;
      this.pixelY = -15;
    } else {
      this.iconState += "_horizontal";
      this.pixelX = -10;
      this.pixelY = -12;
    }
  }

  /** Don't connect to other multilayered stuff because honestly it shouldnt be done */
  override connectDuct(D: Duct, direction: number, ignoreColor = false): boolean {
    if (D instanceof MultilayeredDuct) return false;
    return super.connectDuct(D, direction, ignoreColor);
  }
}

registerType("/obj/machinery/duct", Duct);
registerType("/obj/machinery/duct/multilayered", MultilayeredDuct);
