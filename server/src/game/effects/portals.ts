// Portals (game/objects/effects/portals.dm). A portal sends whatever walks into it to its linked portal, or to a fixed
// turf, by do_teleport on its channel. Hard-linked pairs close together; a portal can join the air of its two ends.
// create_portal_pair() opens a pair (hand teleporters, the exosuit wormhole generator), and permanent portals on the
// map find their partner by id.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Effect } from "./effects";
import { doTeleport, getTeleportTurf, TELEPORT_CHANNEL_BLUESPACE, TELEPORT_CHANNEL_WORMHOLE } from "./teleport";
import { Observer } from "../mobs/observer";
import { Mecha } from "../mecha/mecha";
import { Projectile } from "../combat/weapons";
import { Megafauna } from "../mining/megafauna";
import { OpenTurf } from "../turfs/turfs";
import { airUpdateTurf, atmosCanPass } from "../atmos/air";
import { messageAdmins } from "../announce";
import { pick } from "../util";

const CARDINALS = [1, 2, 4, 8];

/** Whoever made a portal hears when it closes (on_portal_destroy()) */
export interface PortalCreator {
  onPortalDestroy(P: Portal): void;
}

/** Every portal in the world (GLOB.portals) */
const portals = new Set<Portal>();

/** create_portal_pair(): a portal at the source and one near the destination, hard-linked, closing after lifespan */
export function createPortalPair(source: Turf | null, destination: Turf | null, creator: PortalCreator | null = null, lifespan = 30000, accuracy = 0, newtype = "/obj/effect/portal", atmosLinkOverride: boolean | null = null): [Portal, Portal] | null {
  if (!source || !destination) {
    return null;
  }
  const actualDestination = getTeleportTurf(destination, accuracy);
  if (!actualDestination) {
    return null;
  }
  const P1 = world.spawn<Portal>(newtype, source);
  P1.setUp(creator, lifespan, null, false, null, atmosLinkOverride);
  const P2 = world.spawn<Portal>(newtype, actualDestination);
  P2.setUp(creator, lifespan, P1, true, null, atmosLinkOverride);
  P1.linkPortal(P2);
  P1.hardlinked = true;
  return [P1, P2];
}

/** try_move_adjacent(): steps it to a free tile beside it, trying the given direction first */
export function tryMoveAdjacent(AM: Movable, trydir = 0): boolean {
  const T = AM.getTurf();
  if (!T) {
    return false;
  }
  for (const direction of trydir ? [trydir, ...CARDINALS.filter((d) => d !== trydir)] : CARDINALS) {
    const dest: Turf | null = T.getStep(direction);
    if (dest && AM.canStepTo(dest) && !dest.blockerFor(AM, T)) {
      AM.forceMove(dest);
      return true;
    }
  }
  return false;
}

/** /obj/effect/portal */
export class Portal extends Effect {
  override type = "/obj/effect/portal";
  /** Big enough for an exosuit */
  mechSized = false;
  linked: Portal | null = null;
  /** Requires a linked portal at all times: without one it closes, and closing it closes the other */
  hardlinked = true;
  teleportChannel = TELEPORT_CHANNEL_BLUESPACE;
  private creator: PortalCreator | null = null;
  /** For a portal that goes to a turf rather than another portal */
  hardTarget: Turf | null = null;
  /** Joins the air of its two ends */
  atmosLink = false;
  private atmosSource: OpenTurf | null = null;
  private atmosDestination: OpenTurf | null = null;
  allowAnchored = false;
  /** How far from its target it drops you */
  innateAccuracyPenalty = 0;
  /** The last tick it made sparks, so a crowd going through makes one set */
  private lastEffect = -1;

  override initialize() {
    super.initialize();
    portals.add(this);
  }

  /** Initialize()'s arguments: who made it, how long it lasts, what it links to */
  setUp(creator: PortalCreator | null, lifespan = 0, linked: Portal | null = null, automaticLink = false, hardTargetOverride: Turf | null = null, atmosLinkOverride: boolean | null = null): void {
    if (lifespan > 0) {
      this.addTimer(() => this.qdel(), lifespan);
    }
    if (atmosLinkOverride !== null) {
      this.atmosLink = atmosLinkOverride;
    }
    this.linkPortal(linked);
    this.hardlinked = automaticLink;
    this.creator = creator;
    if (hardTargetOverride) {
      this.hardTarget = hardTargetOverride;
    }
  }

  /** Move(): portals don't stack */
  override canStepTo(dest: Turf): boolean {
    return !dest.contents.some((c) => c instanceof Portal);
  }

  override attackBy(_item: Item, user: Mob): boolean {
    if (world.adjacent(user, this)) {
      user.forceMove(this.getTurf());
      return true;
    }
    return false;
  }

  override crossed(AM: Movable, oldLoc: Atom | null) {
    if (AM instanceof Observer) {
      return;
    }
    if (this.linked && oldLoc?.getTurf() === this.linked.getTurf()) {
      return;
    }
    this.teleport(AM);
  }

  override attackTk(_user: Mob): void {}

  override attackHand(user: Mob): boolean {
    if (user.getTurf() === this.getTurf()) {
      this.teleport(user);
    }
    if (world.adjacent(user, this)) {
      user.forceMove(this.getTurf());
    }
    return true;
  }

  override attackGhost(user: Mob): boolean {
    return this.teleport(user, true);
  }

  linkPortal(newlink: Portal | null): void {
    this.linked = newlink;
    if (this.atmosLink) {
      this.linkAtmos();
    }
  }

  private linkAtmos(): boolean {
    if (this.atmosSource || this.atmosDestination) {
      this.unlinkAtmos();
    }
    const here = this.getTurf();
    if (!(here instanceof OpenTurf)) {
      return false;
    }
    const there = this.linked ? this.linked.getTurf() : this.hardTarget;
    if (!(there instanceof OpenTurf)) {
      return false;
    }
    if (here.atmosAdjacentTurfs?.has(there) || there.atmosAdjacentTurfs?.has(here)) { // Already linked!
      return false;
    }
    this.atmosSource = here;
    this.atmosDestination = there;
    (here.atmosAdjacentTurfs ??= new Set()).add(there);
    (there.atmosAdjacentTurfs ??= new Set()).add(here);
    airUpdateTurf(here);
    airUpdateTurf(there);
    return true;
  }

  private unlinkAtmos(): void {
    const source = this.atmosSource;
    const destination = this.atmosDestination;
    if (source && destination && !world.adjacent(source, destination) && !atmosCanPass(destination, source)) {
      source.atmosAdjacentTurfs?.delete(destination);
      destination.atmosAdjacentTurfs?.delete(source);
    }
    this.atmosSource = null;
    this.atmosDestination = null;
  }

  override destroy() {
    this.creator?.onPortalDestroy(this);
    this.creator = null;
    portals.delete(this);
    this.unlinkAtmos();
    const linked = this.linked;
    this.linked = null;
    if (this.hardlinked && linked && !linked.destroyed) {
      linked.qdel();
    }
    super.destroy();
  }

  /** teleport(): returns whether it went through */
  teleport(M: Movable, force = false): boolean {
    if (!force && (M instanceof Effect || (M instanceof Mecha && !this.mechSized) || !(M instanceof Obj || M instanceof Mob))) { // Things that shouldn't teleport.
      return false;
    }
    const realTarget = this.getLinkTargetTurf();
    if (!realTarget) {
      return false;
    }
    if (!force && !(M instanceof Mecha) && !(M instanceof Projectile) && M.anchored && !this.allowAnchored) {
      return false;
    }
    if (M instanceof Megafauna) {
      messageAdmins(`${M.name} has used a portal at ${this.x},${this.y},${this.z}.`);
    }
    let noEffects = false;
    if (this.lastEffect === world.time) {
      noEffects = true;
    } else {
      this.lastEffect = world.time;
    }
    if (doTeleport(M, realTarget, { precision: this.innateAccuracyPenalty, noEffects, channel: this.teleportChannel })) {
      if (M instanceof Projectile) {
        M.ignoreSourceCheck = true;
      }
      return true;
    }
    return false;
  }

  protected getLinkTargetTurf(): Turf | null {
    if (!this.linked || this.linked.destroyed) {
      if (this.hardlinked) {
        this.qdel();
      }
      if (!this.hardTarget || this.hardTarget.destroyed) {
        this.hardTarget = null;
        return null;
      }
      this.linked = null;
      return this.hardTarget;
    }
    return this.linked.getTurf();
  }
}

/** /obj/effect/portal/anom: the exosuit wormhole generator's */
export class AnomalousPortal extends Portal {
  override type = "/obj/effect/portal/anom";
  override mechSized = true;
  override teleportChannel = TELEPORT_CHANNEL_WORMHOLE;
}

/** /obj/effect/portal/permanent: one of a mapped pair that share an id */
export class PermanentPortal extends Portal {
  override type = "/obj/effect/portal/permanent";
  override hardlinked = false;
  /** id, set in the map */
  mapId: string | null = null;

  override initialize() {
    super.initialize();
    this.setLinked();
  }

  protected getLinked(): PermanentPortal[] {
    if (!this.mapId) {
      return [];
    }
    return [...portals].filter((P): P is PermanentPortal => P !== this && P instanceof PermanentPortal && P.mapId === this.mapId);
  }

  protected setLinked(): void {
    const possible = this.getLinked();
    if (!possible.length) {
      return;
    }
    for (const other of possible) {
      other.linked = this;
    }
    this.linked = pick(possible);
  }

  override teleport(M: Movable, force = false): boolean {
    // try to search for a new one if something was var edited etc
    this.setLinked();
    return super.teleport(M, force);
  }
}

/** /obj/effect/portal/permanent/one_way: no return portal. The kept end deletes the others and goes to one of them */
export class OneWayPortal extends PermanentPortal {
  override type = "/obj/effect/portal/permanent/one_way";
  private possibleExits: Turf[] = [];
  /** Whether this is the end that stays */
  keep = false;

  protected override setLinked(): void {
    if (!this.keep) { // wait for a keep portal to set
      return;
    }
    for (const other of this.getLinked()) {
      const T = other.getTurf();
      if (T) {
        this.possibleExits.push(T);
      }
      other.qdel();
    }
    if (this.possibleExits.length) {
      this.hardTarget = pick(this.possibleExits);
    }
  }
}

registerType("/obj/effect/portal", Portal);
registerType("/obj/effect/portal/anom", AnomalousPortal);
registerType("/obj/effect/portal/permanent", PermanentPortal);
registerType("/obj/effect/portal/permanent/one_way", OneWayPortal);
