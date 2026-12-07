// /turf - the floor (and walls, and space). One per tile, they never move.
import { dirOffset } from "@vmstation/shared";
import { Atom } from "./atom";
import type { Movable } from "./movable";
import type { Mob } from "./mob";
import type { Area } from "./area";
import { world } from "./world";
import { initial } from "./typetree";

/** assemble_baseturfs() results by starting type */
const createdBaseturfLists = new Map<string, string | string[]>();
/** initial(T.baseturfs): a type's own baseturf (the typetree stores it as a type reference) */
function initialBaseturf(type: string): string {
  const v = initial<unknown>(type, "baseturfs");
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "$type" in (v as object)) return String((v as { $type: string }).$type);
  return type;
}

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

  override initialize() {
    super.initialize();
    this.assembleBaseturfs();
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

  /**
   * ChangeTurf(): replace this turf with a different type; contents stay put. The new turf keeps this one's stack of
   * baseturfs unless it's given its own. Returns the new turf.
   */
  changeTurf(newType: string, vars?: Record<string, unknown>, flags = 0, newBaseturfs?: string | string[]): Turf {
    return world.changeTurf(this, newType, vars, flags, newBaseturfs);
  }

  /**
   * assemble_baseturfs(): the stack of turfs under this one, bottom first, built from each type's own baseturfs.
   * A floor's is [baseturf_bottom, plating]; a plating's just baseturf_bottom.
   */
  assembleBaseturfs(fakeBaseturfType?: string | string[]) {
    let current: string;
    if (fakeBaseturfType) {
      if (Array.isArray(fakeBaseturfType)) {
        this.baseturfs = [...fakeBaseturfType];
        return this.baseturfs;
      }
      current = fakeBaseturfType;
    } else {
      // Already assembled
      if (Array.isArray(this.baseturfs)) return this.baseturfs;
      current = this.baseturfs || this.type;
    }
    const key = current;
    const made = createdBaseturfLists.get(key);
    if (made) {
      this.baseturfs = Array.isArray(made) ? [...made] : made;
      return this.baseturfs;
    }
    let next = initialBaseturf(current);
    if (current === next) {
      createdBaseturfLists.set(key, current);
      this.baseturfs = current;
      return current;
    }
    const list = [current];
    for (let i = 0; current !== next; i++) {
      // A baseturfs list over 100 long is an infinite loop
      if (i > 100) break;
      list.unshift(next);
      current = next;
      next = initialBaseturf(current);
    }
    const result = list.length === 1 ? list[0] : list;
    createdBaseturfLists.set(key, result);
    this.baseturfs = Array.isArray(result) ? [...result] : result;
    return this.baseturfs;
  }

  /** fire_act(): COMSIG_ATOM_FIRE_ACT, for what is coating the turf (thermite) */
  override fireAct(temp: number, volume: number): void {
    world.events.emit("turfFireAct", this, temp, volume);
  }

  /** ScrapeAway(): take off the top layers and become the turf below them. The very bottom never goes away */
  scrapeAway(amount = 1, flags = 0): Turf {
    if (!amount) return this;
    if (Array.isArray(this.baseturfs) && this.baseturfs.length) {
      let newBaseturfs: string[] | string = [...this.baseturfs];
      let turfType = newBaseturfs[Math.max(0, newBaseturfs.length - amount)];
      while (turfType.startsWith("/turf/baseturf_skipover")) {
        amount++;
        if (amount > newBaseturfs.length) break;
        turfType = newBaseturfs[Math.max(0, newBaseturfs.length - amount)];
      }
      newBaseturfs.length -= Math.min(amount, newBaseturfs.length - 1);
      if (newBaseturfs.length === 1) newBaseturfs = newBaseturfs[0];
      return this.changeTurf(turfType, undefined, flags, newBaseturfs);
    }
    const base = this.baseturfs as string;
    if (base === this.type) return this;
    return this.changeTurf(base, undefined, flags, base);
  }

  /** PlaceOnTop(): build a turf on top of this one, which becomes part of its baseturfs */
  placeOnTop(fakeTurfType: string, flags = 0): Turf {
    const stack = Array.isArray(this.baseturfs) ? [...this.baseturfs] : [this.baseturfs];
    stack.push(this.type);
    return this.changeTurf(fakeTurfType, undefined, flags, stack);
  }

  /** ReplaceWithLattice(): scrape a layer away and leave a lattice */
  replaceWithLattice(): Turf {
    const T = this.scrapeAway();
    world.spawn("/obj/structure/lattice", T);
    return T;
  }

  /** explosion_level and explosion_id: the strongest severity this tile took in the explosion now passing through */
  explosionLevel = 0;
  explosionId = 0;
  /** is_shielded(): something on the tile protects what's under the floor from lesser explosions */
  isShielded(): boolean {
    return false;
  }
  /**
   * turf/contents_explosion(): everything on the tile takes the explosion, except what's hidden under the floor (or
   * under a shielding structure) when it isn't devastating
   */
  override contentsExplosion(severity: number, target?: Atom) {
    let affectingLevel: number;
    if (severity === 1) affectingLevel = 1;
    else if (this.isShielded()) affectingLevel = 3;
    else if (this.intact) affectingLevel = 2;
    else affectingLevel = 1;
    for (const A of [...this.contents]) {
      if (A.destroyed) continue;
      const level = (A as Atom & { level?: number }).level ?? (initial<number>(A.type, "level") ?? 2);
      if (level < affectingLevel) continue;
      if ("exCheck" in A && !(A as Movable).exCheck(this.explosionId)) continue;
      A.exAct(severity, target);
    }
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
