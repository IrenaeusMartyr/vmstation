// Movement without gravity (atoms_movable.dm Process_Spacemove and newtonian_move, mob_movement.dm
// Process_Spacemove and get_spacemove_backup, carbon_movement.dm, human_movement.dm, robot_movement.dm,
// controllers/subsystem/spacedrift.dm) and the jetpack (objects/items/tanks/jetpack.dm).
// With no gravity a mob can only move if it has something to push off from: a wall, a lattice within a tile, or
// anything solid next to it (pushing off a loose object sends that object the other way). Jetpacks, thruster
// implants, flight packs and cyborg ion thrusters let it move freely. Anything that moves under no gravity keeps
// drifting the same way, a tile every half second, until it can stop.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { dirOffset, dirTo } from "@vmstation/shared";
import { Living } from "./living";
import { Human, Carbon } from "./human";
import { Tank } from "../atmos/machines";
import { hasGravity } from "../power/gravity";
import { airOf } from "../atmos/air";
import { Subsystem, Master } from "../../controllers/master";

/** No gravity on this turf: space, a space area, or a station deck whose gravity generator is down */
export function noGravity(t: Turf | null): boolean {
  if (!t) return false;
  if (t.isType("/turf/open/space") || t.area.type.startsWith("/area/space")) return true;
  return !hasGravity(t);
}

/** turn(dir, 180) */
function reverseDir(dir: number) {
  const [dx, dy] = dirOffset(dir);
  let d = 0;
  if (dy < 0) d |= 1;
  if (dy > 0) d |= 2;
  if (dx < 0) d |= 4;
  if (dx > 0) d |= 8;
  return d;
}

/** mob_negates_gravity(): magboots, flight and the like, a cyborg's magpulse, or a drone */
function negatesGravity(M: Mob) {
  return !!(M as Mob & { hasTrait?(t: Trait): boolean }).hasTrait?.(Trait.NegatesGravity) || !!(M as Mob & { magpulse?: boolean }).magpulse || !!(M as Mob & { mobNegatesGravity?(): boolean }).mobNegatesGravity?.();
}

/** /atom/movable/Process_Spacemove(): gravity, being pulled or thrown, being inside something, or a lattice nearby */
export function movableSpacemove(AM: Movable): boolean {
  const T = AM.getTurf();
  if (!noGravity(T)) return true;
  if (AM.pulledBy) return true;
  if (AM.throwing) return true;
  if (!AM.loc?.isTurf()) return true;
  // Not realistic, but it makes pushing things in space easier
  for (const t of [T!, ...world.neighbours(T!, true)]) if (t.contents.some((c) => c.isType("/obj/structure/lattice"))) return true;
  return false;
}

/**
 * get_spacemove_backup(): a wall, or something solid that won't let the mob through, next to it. Anchored things win
 * straight away; a loose one is used if nothing better is found.
 */
export function getSpacemoveBackup(M: Mob): Atom | null {
  const T = M.getTurf();
  if (!T) return null;
  let found: Atom | null = null;
  for (const turf of world.neighbours(T, true)) {
    if (!turf.isType("/turf/open/space") && (turf.density || negatesGravity(M))) return turf;
    for (const AM of turf.contents) {
      if (AM === M.buckledTo) continue;
      if ((AM as Mob).buckledTo !== undefined && (AM as Mob).buckledTo) continue;
      const blocks = AM.density || !AM.canPass(M, turf, T);
      if (!blocks) continue;
      if ((AM as Movable).anchored) return AM;
      if (M.pulling === AM) continue;
      found = AM;
    }
  }
  return found;
}

/** /atom/movable/get_spacemove_backup(): a dense turf, or a solid object next to it (anchored ones win) */
export function getMovableSpacemoveBackup(AM: Movable): Atom | null {
  const T = AM.getTurf();
  if (!T) return null;
  let dense: Atom | null = null;
  for (const turf of world.neighbours(T, true)) {
    if (turf.density) return turf;
    for (const O of turf.contents) {
      if (O === AM) continue;
      if (O.density || !O.canPass(AM, turf, T)) {
        if ((O as Movable).anchored) return O;
        dense = O;
        break;
      }
    }
  }
  return dense;
}

/** A movable pushing off a loose backup sends the backup the other way; true if it moved */
export function pushOff(backup: Atom, movementDir: number): boolean {
  if (!movementDir || (backup as Movable).anchored || !("inertiaDir" in backup)) return false;
  return newtonianMove(backup as Movable, reverseDir(movementDir));
}

/** Process_Spacemove(): whether a movable can move (or stop drifting) right now */
export function processSpacemove(AM: Movable, movementDir = 0): boolean {
  // mecha/Process_Spacemove(): its thrusters are only used for its own steps, but anything solid nearby holds it
  if (AM.isType("/obj/mecha")) return movableSpacemove(AM) || !!getMovableSpacemoveBackup(AM);
  if (!(AM instanceof Living) && !AM.isType("/mob")) return movableSpacemove(AM);
  const M = AM as unknown as Mob;
  // A spacewalking mob, or the movable rules
  if ((M as Mob & { spacewalk?: boolean }).spacewalk || movableSpacemove(AM)) return true;
  // Mobs with their own Process_Spacemove() (blob mobs hold on to any blob next to them)
  if ((M as Mob & { processSpacemoveOverride?(): boolean }).processSpacemoveOverride?.()) return true;
  const backup = getSpacemoveBackup(M);
  if (backup) {
    // Pushing off something loose sends it the other way
    if (movementDir && !(backup as Movable).anchored && "inertiaDir" in backup) {
      if (newtonianMove(backup as Movable, reverseDir(movementDir))) M.toChat(`<span class='info'>You push off of ${escapeHtml(backup.name)} to propel yourself.</span>`);
    }
    return true;
  }
  // human: the species can have its own way of moving (ethereal flight, wings)
  if (M instanceof Human && (M.species as { spaceMove?(h: Human): boolean }).spaceMove?.(M)) return true;
  if (M instanceof Carbon) {
    if (!M.loc?.isTurf()) return false;
    // A flight pack in flight
    const F = (M as Human).slots?.back as (Item & { flight?: boolean }) | null;
    if (F?.isType("/obj/item/flightpack") && F.flight) return true;
    // A thruster implant that is switched on
    const imp = M.contents.find((o) => o.isType("/obj/item/organ/cyberimp/chest/thrusters")) as (Item & { thrust?(): boolean }) | undefined;
    if (imp && movementDir && imp.thrust?.()) return true;
    const J = getJetpack(M);
    if (J && (movementDir || J.stabilizers) && J.allowThrust(0.01, M)) return true;
    return false;
  }
  // robot: ion thrusters
  const R = M as Mob & { ionpulseThrust?(): boolean };
  if (R.ionpulseThrust?.()) return true;
  return false;
}

/** newtonian_move(): starts (or stops) a movable drifting; returns true if it drifts */
export function newtonianMove(AM: Movable, direction: number): boolean {
  if (!AM.loc || processSpacemove(AM, 0)) {
    AM.inertiaDir = 0;
    return false;
  }
  AM.inertiaDir = direction;
  if (!direction) return true;
  AM.inertiaLastLoc = AM.loc;
  SSspacedrift.processing.add(AM);
  return true;
}

/** get_jetpack(): the jetpack on the back or, for a human, the one built into their hardsuit */
export function getJetpack(M: Mob): Jetpack | null {
  const H = M as Human;
  if (!H.slots) return null;
  const back = H.slots.back;
  if (back instanceof Jetpack) return back;
  if (!(M instanceof Human)) return null;
  const suit = H.slots.wear_suit as (Item & { suitJetpack?: SuitJetpack | null }) | null;
  return suit?.isType("/obj/item/clothing/suit/space/hardsuit") ? suit.suitJetpack ?? null : null;
}

/** /obj/item/tank/jetpack */
export class Jetpack extends Tank {
  override type = "/obj/item/tank/jetpack";
  on = false;
  stabilizers = false;
  /** full_speed: a speed boost while floating */
  fullSpeed = true;

  /** ui_action_click(): the jetpack toggle and the stabilizer toggle (the internals button stays the tank's) */
  override attackSelf(user: Mob) {
    this.cycle(user);
  }
  toggleStabilizers(user: Mob) {
    if (!this.on) return;
    this.stabilizers = !this.stabilizers;
    user.toChat(`<span class='notice'>You turn the jetpack stabilization ${this.stabilizers ? "on" : "off"}.</span>`);
  }
  /** cycle() */
  cycle(user: Mob) {
    if (user.incapacitated()) return;
    if (!this.on) {
      this.turnOn(user);
      user.toChat("<span class='notice'>You turn the jetpack on.</span>");
    } else {
      this.turnOff(user);
      user.toChat("<span class='notice'>You turn the jetpack off.</span>");
    }
  }
  /** turn_on(): the ion trail starts, every move uses a little gas, and floating is faster */
  turnOn(user: Mob) {
    this.on = true;
    this.iconState = `${this.baseIconState()}-on`;
    jetpackUsers.set(user, this);
    world.events.emit("ionTrail", this, true);
    if (this.fullSpeed) (user as Human).movespeedModifiers?.set("jetpack", -0.25);
  }
  /** turn_off() */
  turnOff(user?: Mob | null) {
    this.on = false;
    this.stabilizers = false;
    this.iconState = this.baseIconState();
    world.events.emit("ionTrail", this, false);
    if (user) {
      if (jetpackUsers.get(user) === this) jetpackUsers.delete(user);
      (user as Human).movespeedModifiers?.delete("jetpack");
    }
  }
  private baseIconState() {
    return String(this.iconState).replace(/-on$/, "");
  }
  /** allow_thrust(): the gas goes out into the room; an empty jetpack switches off */
  allowThrust(num: number, user: Mob | null): boolean {
    if (!this.on) return false;
    if (num < 0.005 || this.air.totalMoles() < num) {
      this.turnOff(user);
      return false;
    }
    const removed = this.air.remove(num);
    if (removed.totalMoles() < 0.005) {
      this.turnOff(user);
      return false;
    }
    const T = user?.getTurf();
    if (T) airOf(T)?.merge(removed);
    return true;
  }
}

/** Who is wearing a switched-on jetpack, for move_react() */
const jetpackUsers = new Map<Mob, Jetpack>();

/** /obj/item/tank/jetpack/suit: the hardsuit upgrade, fed by the tank in suit storage */
export class SuitJetpack extends Jetpack {
  override type = "/obj/item/tank/jetpack/suit";
  override fullSpeed = false;
  override attackSelf() {}
  wearer(): Human | null {
    const suit = this.loc;
    const h = suit?.loc;
    return suit?.isType("/obj/item/clothing/suit/space/hardsuit") && h instanceof Human && h.slots.wear_suit === suit ? h : null;
  }
  /** cycle(): only on a hardsuit being worn, with a tank in suit storage */
  override cycle(user: Mob) {
    if (!this.loc?.isType("/obj/item/clothing/suit/space/hardsuit")) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} must be connected to a hardsuit!</span>`);
    const h = this.wearer();
    if (!h || h !== user) return;
    if (!this.on && !h.slots.s_store?.isType("/obj/item/tank/internals")) return user.toChat("<span class='warning'>You need a tank in your suit storage!</span>");
    super.cycle(user);
  }
  /** The hardsuit's toggle */
  toggle(user: Mob) {
    this.cycle(user);
  }
  /** allow_thrust(): the gas comes from the tank in suit storage */
  override allowThrust(num: number, user: Mob | null): boolean {
    if (!this.on) return false;
    const tank = this.wearer()?.slots.s_store as (Item & { air?: { totalMoles(): number; remove(n: number): { totalMoles(): number } } }) | null | undefined;
    if (!tank?.isType("/obj/item/tank/internals") || !tank.air || num < 0.005 || tank.air.totalMoles() < num) {
      this.turnOff(user);
      return false;
    }
    const removed = tank.air.remove(num);
    if (removed.totalMoles() < 0.005) {
      this.turnOff(user);
      return false;
    }
    const T = user?.getTurf();
    if (T) airOf(T)?.merge(removed as never);
    return true;
  }
}

// The client's Move(): no gravity and nothing to push off from means no moving
world.events.on("preMove", (m: Mob, dir: number, out: { blocked: boolean }) => {
  if (!(m instanceof Living) || m.buckledTo || !m.loc?.isTurf()) return;
  if (!processSpacemove(m, dir)) out.blocked = true;
});

// Moved(): a step under no gravity keeps going; a jetpack wearer's move uses a little gas (move_react)
world.events.on("newtonianMove", (AM: Movable, dir: number) => {
  const J = jetpackUsers.get(AM as unknown as Mob);
  if (J) {
    if (J.on) J.allowThrust(0.01, AM as unknown as Mob);
    else jetpackUsers.delete(AM as unknown as Mob);
  }
  newtonianMove(AM, dir);
});

/** SSspacedrift: drifting movables take a step every half second until they can stop */
export class SpaceDriftSubsystem extends Subsystem {
  name = "Space Drift";
  override wait = 5;
  processing = new Set<Movable>();
  fire() {
    for (const AM of [...this.processing]) {
      if (AM.destroyed) {
        this.processing.delete(AM);
        continue;
      }
      if (AM.inertiaNextMove > world.time) continue;
      if (!AM.loc || AM.loc !== AM.inertiaLastLoc || processSpacemove(AM, 0)) AM.inertiaDir = 0;
      if (!AM.inertiaDir) {
        AM.inertiaLastLoc = null;
        this.processing.delete(AM);
        continue;
      }
      const oldDir = AM.dir;
      const oldLoc = AM.loc;
      AM.inertiaMoving = true;
      AM.step(AM.inertiaDir);
      AM.inertiaMoving = false;
      AM.inertiaNextMove = world.time + AM.inertiaMoveDelay;
      if (AM.loc === oldLoc) AM.inertiaDir = 0;
      AM.dir = oldDir;
      AM.inertiaLastLoc = AM.loc;
    }
  }
}
export const SSspacedrift = Master.add(new SpaceDriftSubsystem());

registerType("/obj/item/tank/jetpack", Jetpack);
registerType("/obj/item/tank/jetpack/suit", SuitJetpack);

// Paralysed legs (brain trauma paralysis, the Paraplegic quirk): no walking. Crawling still works, and a
// wheelchair (handled before this hook) still moves you
world.events.on("preMove", (m: Mob, _dir: number, out: { blocked: boolean }) => {
  const traits = (m as { traits?: { has(t: Trait): boolean } }).traits;
  if (traits?.has(Trait.ParalysisLLeg) && traits.has(Trait.ParalysisRLeg) && !m.buckledTo && !(m as { lying?: boolean }).lying) out.blocked = true;
});

/** Move_Pulled(): click a tile next to what you're pulling to drag it there */
export function movePulled(AM: Movable, A: Atom): boolean {
  const pulling = AM.pulling;
  if (!pulling) return false;
  const moveForce = (AM as Movable & { moveForce?: number }).moveForce ?? 1000;
  if (pulling.anchored || pulling.moveResist > moveForce || !world.adjacent(pulling, AM)) {
    AM.stopPulling();
    return false;
  }
  // Buckled to something that disallows pulling
  if (pulling instanceof Living && (pulling.buckledTo as (Movable & { bucklePreventsPull?: boolean }) | null)?.bucklePreventsPull) {
    AM.stopPulling();
    return false;
  }
  if (A === AM.loc && pulling.density) return false;
  const from = pulling.loc;
  const to = A.getTurf();
  if (!from?.isTurf() || !to) return false;
  const dir = dirTo(from.x, from.y, to.x, to.y);
  if (!processSpacemove(AM, dir)) return false;
  pulling.step(dir);
  return true;
}
world.events.on("movePulled", (AM: Movable, A: Atom) => void movePulled(AM, A));
