// Precise pixel points and trajectories for projectiles (datums/position_point_vector.dm), and the hitscan beam visuals
// (game/objects/effects/temporary_visuals/projectiles: projectile_effects.dm, tracer.dm)
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { Effect } from "../effects/effects";
import { getLine } from "../util";

/** world.icon_size */
const ICON_SIZE = 32;

/** MODULUS(): x - y * round(x / y), round() with one argument flooring */
export const modulus = (x: number, y: number) => x - y * Math.floor(x / y);
const sinDeg = (a: number) => Math.sin((a * Math.PI) / 180);
const cosDeg = (a: number) => Math.cos((a * Math.PI) / 180);
/** ATAN2(x, y): the angle of (x, y) in degrees, signed by y */
export function atan2Byond(x: number, y: number): number {
  if (!x && !y) return 0;
  const a = (Math.acos(x / Math.sqrt(x * x + y * y)) * 180) / Math.PI;
  return y >= 0 ? a : -a;
}

/** /datum/point: a precise point on the map in absolute pixel locations, from the edge of the map. The - 16 - 1 is
 *  intentionally 17, because of how tiles work: without it things get put on the wrong turf */
export class Point {
  x = 0;
  y = 0;
  z = 0;

  /** New(): from map coordinates and pixel offsets */
  constructor(tileX: number | null = null, tileY: number | null = null, tileZ: number | null = null, pX = 0, pY = 0) {
    this.initializeLocation(tileX, tileY, tileZ, pX, pY);
  }

  /** RETURN_PRECISE_POINT(A): where an atom is drawn */
  static of(A: Atom): Point {
    return new Point(A.x, A.y, A.z, A.pixelX, A.pixelY);
  }

  initializeLocation(tileX: number | null, tileY: number | null, tileZ: number | null, pX = 0, pY = 0) {
    if (tileX !== null) this.x = (tileX - 1) * ICON_SIZE + ICON_SIZE / 2 + pX + 1;
    if (tileY !== null) this.y = (tileY - 1) * ICON_SIZE + ICON_SIZE / 2 + pY + 1;
    if (tileZ !== null) this.z = tileZ;
  }

  copyTo(p: Point = new Point()): Point {
    p.x = this.x;
    p.y = this.y;
    p.z = this.z;
    return p;
  }

  /** move_atom_to_src() */
  moveAtomToSrc(AM: Movable) {
    AM.forceMove(this.returnTurf());
    AM.pixelX = this.returnPx();
    AM.pixelY = this.returnPy();
  }

  returnTurf(): Turf | null {
    return world.turfAt(Math.ceil(this.x / ICON_SIZE), Math.ceil(this.y / ICON_SIZE), this.z);
  }

  returnPx() {
    return modulus(this.x, ICON_SIZE) - 16 - 1;
  }

  returnPy() {
    return modulus(this.y, ICON_SIZE) - 16 - 1;
  }
}

/** /datum/point/vector: a point that moves `speed` pixels an iteration along a BYOND angle (north 0, clockwise) */
export class PointVector extends Point {
  /** pixels per iteration */
  speed = 32;
  iteration = 0;
  angle = 0;
  /** calculated x/y movement amounts to prevent having to do trig every step */
  mpx = 0;
  mpy = 0;
  /** just like before, pixels from the edge of the map. This is set in initialize_location() */
  startingX = 0;
  startingY = 0;
  startingZ = 0;

  constructor(tileX: number | null = null, tileY: number | null = null, tileZ: number | null = null, pX = 0, pY = 0, angle = 0, speed: number | null = null, initialIncrement = 0) {
    super(tileX, tileY, tileZ, pX, pY);
    this.initializeTrajectory(speed, angle);
    if (initialIncrement) this.increment(initialIncrement);
  }

  /** RETURN_POINT_VECTOR_INCREMENT(ATOM, ANGLE, SPEED, AMT) */
  static fromAtom(A: Atom, angle: number, speed: number, amount = 0): PointVector {
    return new PointVector(A.x, A.y, A.z, A.pixelX, A.pixelY, angle, speed, amount);
  }

  override initializeLocation(tileX: number | null, tileY: number | null, tileZ: number | null, pX = 0, pY = 0) {
    super.initializeLocation(tileX, tileY, tileZ, pX, pY);
    this.startingX = this.x;
    this.startingY = this.y;
    this.startingZ = this.z;
  }

  override copyTo(v: PointVector = new PointVector()): PointVector {
    super.copyTo(v);
    v.speed = this.speed;
    v.iteration = this.iteration;
    v.angle = this.angle;
    v.mpx = this.mpx;
    v.mpy = this.mpy;
    v.startingX = this.startingX;
    v.startingY = this.startingY;
    v.startingZ = this.startingZ;
    return v;
  }

  initializeTrajectory(pixelSpeed: number | null, newAngle: number) {
    if (pixelSpeed !== null) this.speed = pixelSpeed;
    this.setAngle(newAngle);
  }

  setAngle(newAngle: number) {
    this.angle = newAngle;
    this.updateOffsets();
  }

  updateOffsets() {
    this.mpx = sinDeg(this.angle) * this.speed;
    this.mpy = cosDeg(this.angle) * this.speed;
  }

  setSpeed(newSpeed: number | null) {
    if (newSpeed === null || this.speed === newSpeed) return;
    this.speed = newSpeed;
    this.updateOffsets();
  }

  increment(multiplier = 1) {
    this.iteration++;
    this.x += this.mpx * multiplier;
    this.y += this.mpy * multiplier;
  }

  /** return_vector_after_increments() */
  returnVectorAfterIncrements(amount = 7, multiplier = 1, forceSimulate = false): PointVector {
    const v = this.copyTo();
    if (forceSimulate) for (let i = 0; i < amount; i++) v.increment(multiplier);
    else v.increment(multiplier * amount);
    return v;
  }
}

/** point_midpoint_points(): obviously will not support multiZ calculations! Same for the two below */
export function pointMidpointPoints(a: Point, b: Point): Point {
  const P = new Point();
  P.x = a.x + (b.x - a.x) / 2;
  P.y = a.y + (b.y - a.y) / 2;
  P.z = a.z;
  return P;
}
export const pixelLengthBetweenPoints = (a: Point, b: Point) => Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
export const angleBetweenPoints = (a: Point, b: Point) => atan2Byond(b.y - a.y, b.x - a.x);

/** /obj/effect/projectile: the tracers, muzzle flashes and impacts of hitscan beams */
export class ProjectileEffect extends Effect {
  override type = "/obj/effect/projectile";

  /** apply_vars(): the look at a pixel offset, stretched along its length and turned to the angle */
  applyVars(angleOverride: number, pX = 0, pY = 0, colorOverride: string | null = null, scaling = 1, newLoc: Atom | null = null, increment = 0) {
    this.pixelX = pX;
    this.pixelY = pY;
    if (colorOverride) this.color = colorOverride;
    this.scaleY = scaling;
    this.turn = angleOverride;
    // If you want to null it just delete it...
    if (newLoc !== null) this.forceMove(newLoc);
    for (let i = 0; i < increment; i++) {
      this.pixelX += Math.round(sinDeg(angleOverride) + 16 * sinDeg(angleOverride) * 2);
      this.pixelY += Math.round(cosDeg(angleOverride) + 16 * cosDeg(angleOverride) * 2);
    }
  }
}

/** /obj/effect/projectile_lighting: the light a beam leaves along its line for a moment */
export class ProjectileLighting extends Effect {
  override type = "/obj/effect/projectile_lighting";
  owner: string | null = null;
  /** Initialize(mapload, color, range, intensity, owner_key) */
  setup(color: string | null, range: number, intensity: number, ownerKey: string) {
    this.lightRange = range;
    this.lightPower = intensity;
    if (color) this.lightColor = color;
    this.owner = ownerKey;
  }
}

/** generate_tracer_between_points(): do not pass z-crossing points as that will not be properly supported! */
export function generateTracerBetweenPoints(starting: Point, ending: Point, beamType: string, color: string | null, qdelIn = 500, lightRange = 2, lightColorOverride: string | null = null, lightIntensity = 1, instanceKey = ""): ProjectileEffect | null {
  const midpoint = pointMidpointPoints(starting, ending);
  const PB = world.spawn<ProjectileEffect>(beamType, null);
  if (lightColorOverride === null) lightColorOverride = color;
  PB.applyVars(angleBetweenPoints(starting, ending), midpoint.returnPx(), midpoint.returnPy(), color, pixelLengthBetweenPoints(starting, ending) / ICON_SIZE, midpoint.returnTurf(), 0);
  if (lightRange > 0 && lightIntensity > 0) {
    const from = starting.returnTurf();
    const to = ending.returnTurf();
    if (from && to) {
      for (const T of getLine(from, to)) {
        if (T.contents.some((PL) => PL instanceof ProjectileLighting && PL.owner === instanceKey)) continue;
        const PL = world.spawn<ProjectileLighting>("/obj/effect/projectile_lighting", T);
        PL.setup(lightColorOverride, lightRange, lightIntensity, instanceKey);
        PL.addTimer(() => PL.qdel(), qdelIn > 0 ? qdelIn : 500);
      }
    }
  }
  if (qdelIn) PB.addTimer(() => PB.qdel(), qdelIn);
  return PB;
}

registerType("/obj/effect/projectile", ProjectileEffect);
registerType("/obj/effect/projectile_lighting", ProjectileLighting);
