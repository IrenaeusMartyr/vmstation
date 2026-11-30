// /turf - the floor (and walls, and space). one per tile, they never move.
import { dirOffset } from "@vmstation/shared";
import { Atom } from "./atom";
import type { Movable } from "./movable";
import type { Area } from "./area";
import { world } from "./world";

export class Turf extends Atom {
  override type = "/turf";

  // turfs know where they are directly, no need to walk up the loc chain
  private tx = 0;
  private ty = 0;
  private tz = 0;
  override get x() { return this.tx; }
  override get y() { return this.ty; }
  override get z() { return this.tz; }
  /** only the world should call this, when it places the turf */
  setCoords(x: number, y: number, z: number) {
    this.tx = x;
    this.ty = y;
    this.tz = z;
  }
  area!: Area;

  /** walls and stuff. open turfs override to false */
  blocksAir = false;
  /** whether this is a floor-ish turf (for stuff like "can i build here") */
  intact = true;
  /** the turf to change to when this one gets destroyed (walls -> plating etc) */
  baseturfs: string | string[] = "/turf/open/space";
  /** footstep sound categories (original FOOTSTEP_*), see game/footsteps.ts */
  footstep: string | null = null;
  barefootstep: string | null = null;
  clawfootstep: string | null = null;
  heavyfootstep: string | null = null;
  /** slippery? 0 = no. set by water/lube */
  wet = 0;
  /** turfs are on the floor plane */
  thermalConductivity = 0.05;
  heatCapacity = 1;

  override isTurf(): this is Turf {
    return true;
  }

  /** the turf one step away. null at map edge */
  getStep(dir: number): Turf | null {
    const [dx, dy] = dirOffset(dir);
    return world.turfAt(this.x + dx, this.y + dy, this.z);
  }

  /** first thing that'd stop `mover` entering from `from`. null if the coast is clear */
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

  /** blocks line of sight? walls do, and so does anything opaque on the tile */
  get blocksVision(): boolean {
    if (this.opacity) return true;
    for (const c of this.contents) if (c.opacity) return true;
    return false;
  }

  /** replace this turf with a different type. contents stay put. returns the new turf */
  changeTurf(newType: string, vars?: Record<string, unknown>): Turf {
    return world.changeTurf(this, newType, vars);
  }

  /** turn this turf into its base turf (wall -> plating, plating -> space) */
  scrapeAway(): Turf {
    const base = Array.isArray(this.baseturfs) ? this.baseturfs[this.baseturfs.length - 1] : this.baseturfs;
    return this.changeTurf(base || "/turf/open/space");
  }

  override appearance() {
    const a = super.appearance();
    if (!this.area || !this.area.dynamicLighting || this.plane === -95) a.fullbright = true;
    return a;
  }

  /** stuff on this tile that matches a type */
  locate<T extends Atom = Atom>(type: string): T | undefined {
    return this.contents.find((c) => c.isType(type)) as T | undefined;
  }
}
