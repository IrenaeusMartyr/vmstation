// /turf - the floor (and walls, and space). One per tile, they never move.
import { dirOffset } from "@vmstation/shared";
import { Atom } from "./atom";
import type { Movable } from "./movable";
import type { Mob } from "./mob";
import type { Area } from "./area";
import { world } from "./world";

export class Turf extends Atom {
  /** turf/attack_hand(): drags whatever the user is pulling onto this tile */
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    world.events.emit("movePulled", user, this);
    return false;
  }
  override type = "/turf";

  // Turfs know where they are directly, no need to walk up the loc chain
  private tx = 0;
  private ty = 0;
  private tz = 0;
  override get x() { return this.tx; }
  override get y() { return this.ty; }
  override get z() { return this.tz; }
  /** Only the world should call this, when it places the turf */
  setCoords(x: number, y: number, z: number) {
    this.tx = x;
    this.ty = y;
    this.tz = z;
  }
  area!: Area;

  /** Walls and stuff. Open turfs override to false */
  blocksAir = false;
  /** Whether this is a floor-ish turf (for stuff like "can i build here") */
  intact = true;
  /** The turf to change to when this one gets destroyed (walls -> plating etc) */
  baseturfs: string | string[] = "/turf/open/space";
  /** footstep sound categories (original FOOTSTEP_*), see game/footsteps.ts */
  footstep: string | null = null;
  barefootstep: string | null = null;
  clawfootstep: string | null = null;
  heavyfootstep: string | null = null;
  /** Slippery? 0 = no. Set by water/lube */
  wet = 0;
  // LINDA_turf_tile.dm: the turf's own (solid) temperature and its heat exchange
  thermalConductivity = 0.05;
  heatCapacity = 1;
  temperature = 293.15;
  temperatureArchived = 0;
  /** Open turfs air can flow to */
  atmosAdjacentTurfs: Set<Turf> | null = null;
  /** Directions in which superconduction is blocked (firelocks) */
  atmosSuperconductivity = 0;
  archivedCycle = 0;
  currentCycle = 0;
  /** Set when fire got hot enough to melt this turf */
  toBeDestroyed = false;
  maxFireTemperatureSustained = 0;

  override isTurf(): this is Turf {
    return true;
  }

  /** The turf one step away. null at map edge */
  getStep(dir: number): Turf | null {
    const [dx, dy] = dirOffset(dir);
    return world.turfAt(this.x + dx, this.y + dy, this.z);
  }

  /** First thing that'd stop `mover` entering from `from`. null if the coast is clear */
  blockerFor(mover: Movable, from: Turf | null): Atom | null {
    if (!this.canPass(mover, this, from)) return this;
    for (const thing of this.contents) {
      if (thing === mover) continue;
      if (!thing.canPass(mover, this, from)) return thing;
    }
    return null;
  }

  /** is there something dense here (besides `except`)? */
  isBlocked(except?: Atom): boolean {
    if (this.density) return true;
    return this.contents.some((c) => c !== except && c.density);
  }

  /** Blocks line of sight? Walls do, and so does anything opaque on the tile */
  get blocksVision(): boolean {
    if (this.opacity) return true;
    for (const c of this.contents) if (c.opacity) return true;
    return false;
  }

  /** Replace this turf with a different type. contents stay put. Returns the new turf */
  changeTurf(newType: string, vars?: Record<string, unknown>, flags = 0): Turf {
    return world.changeTurf(this, newType, vars, flags);
  }

  /** Turn this turf into its base turf (wall -> plating, plating -> space) */
  scrapeAway(flags = 0): Turf {
    const base = Array.isArray(this.baseturfs) ? this.baseturfs[this.baseturfs.length - 1] : this.baseturfs;
    return this.changeTurf(base || "/turf/open/space", undefined, flags);
  }

  override appearance() {
    const a = super.appearance();
    if (!this.area || !this.area.dynamicLighting || this.plane === -95) a.fullbright = true;
    return a;
  }

  /** Stuff on this tile that matches a type */
  locate<T extends Atom = Atom>(type: string): T | undefined {
    return this.contents.find((c) => c.isType(type)) as T | undefined;
  }
}
