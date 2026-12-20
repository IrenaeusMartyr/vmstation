// /turf - the floor (and walls, and space). One per tile, they never move.
import { dirOffset, dirTo, turnAround, UP, DOWN, type Overlay } from "@vmstation/shared";
import { Atom, BulletAct, escapeHtml, INVISIBILITY_ABSTRACT, ON_BORDER_1, PREVENT_CLICK_UNDER_1 } from "./atom";
import type { Projectile } from "../game/combat/weapons";
import type { Obj } from "./obj";
import { LETPASSTHROW, type Movable } from "./movable";
import type { Mob } from "./mob";
import type { Item } from "./item";
import type { Area } from "./area";
import { world } from "./world";
import { markAtom } from "./grids";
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

/** CHANGETURF_* flags (turf_flags.dm) */
export const enum ChangeTurfFlag {
  /** skip AfterChange() */
  DeferChange = 1,
  /** don't gather air from nearby turfs to fill the new turf */
  IgnoreAir = 2,
  /** change even to the same type */
  ForceOp = 4,
  /** PlaceOnTop() on an uninitialised turf: just instance it */
  Skip = 8,
  /** inherit the old turf's air; implies IgnoreAir */
  InheritAir = 16,
  /** recalculate the adjacent atmos turfs at once rather than queueing it */
  RecalcAdjacent = 32,
}

/** GLOB.blacklisted_automated_baseturfs: never put in baseturfs except at initialisation or explicitly */
const BLACKLISTED_AUTOMATED_BASETURFS = ["/turf/open/space", "/turf/baseturf_bottom"];

export class Turf extends Atom {
  /**
   * Rises whenever what a viewer is sent from this tile may have changed: something arrives or leaves, or the turf or
   * something on it changes its appearance, moves (moveVersion) or its invisibility. A player's view (net/player.ts)
   * asks the tile's atoms again only when it has risen since they last did
   */
  viewVersion = 0;
  /** The area's overlays are drawn over each of its turfs */
  override buildOverlays(): Overlay[] {
    return this.area ? [...this.area.overlays] : [];
  }
  /** slowdown: added to the movement delay of whoever walks on it */
  slowdown = 0;
  /** How much of an explosion it stops while dense */
  explosionBlock = 0;
  /** If a spent casing should sizzle when it lands here */
  bulletSizzle = false;
  /** The sound a spent casing makes bouncing off it */
  bulletBounceSound: string | null = "sound/weapons/bulletremove.ogg";
  /** singularity_act(): the hidden pipes and wires under an intact floor go with it, then a layer is scraped away */
  override singularityAct(_currentSize = 0, _S: Atom | null = null): number {
    if (this.intact) {
      // this is for deleting things like wires contained in the turf
      for (const O of [...this.contents]) {
        if (!O.isType("/obj") || (O as Atom & { level?: number }).level !== 1) continue;
        // INVISIBILITY_MAXIMUM, which this port gives hidden underfloor things as INVISIBILITY_ABSTRACT
        if (O.invisibility === INVISIBILITY_ABSTRACT) O.singularityAct();
      }
    }
    this.scrapeAway();
    return 2;
  }
  /** acid_act(): what's on it (and not under the floor) is splashed, and a puddle of acid is left or topped up */
  override acidAct(acidpwr: number, acidVolume: number, _bodyzoneHit: string | null = null): boolean {
    // alien acid power
    const acidType = acidpwr >= 200 ? "/obj/effect/acid/alien" : "/obj/effect/acid";
    let hasAcidEffect = false;
    for (const AM of [...this.contents]) {
      if (!AM.isType("/obj")) continue;
      const O = AM as Obj;
      // hidden under the floor
      if (this.intact && O.level === 1) continue;
      if (O.isType(acidType)) {
        // capping acid level to limit power of the acid (from the acid's level, as the original has it)
        O.acidLevel = Math.min(O.level + acidVolume * acidpwr, 12000);
        hasAcidEffect = true;
        continue;
      }
      O.acidAct(acidpwr, acidVolume);
    }
    if (!hasAcidEffect) world.spawn(acidType, this, { acidPwr: acidpwr, acidAmt: acidVolume });
    return true;
  }
  /** acid_melt(): what alien acid does when it's eaten through */
  acidMelt() {}
  /** bullet_act(): a turf it hit still lets it hit something else standing there */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    let r = super.bulletAct(P, defZone);
    if (r !== BulletAct.ForcePierce) r = BulletAct.Turf;
    return r;
  }
  override allowDrop() {
    return true;
  }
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
  /** The area the turf is in. A setter, as the area decides whether the tile is dynamically lit (engine/grids.ts) */
  private _area!: Area;
  get area(): Area {
    return this._area;
  }
  set area(v: Area) {
    if (v === this._area) return;
    this._area = v;
    markAtom(this);
  }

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

  /** tiled_dirt: the dirt on it joins up into patches */
  tiledDirt = false;
  /** fixed_underlay: what shows past the corner cut off a diagonal wall, instead of the turf beside it */
  fixedUnderlay: Record<string, unknown> | null = null;

  override initialize() {
    super.initialize();
    this.assembleBaseturfs();
    if (this.smooth) world.queueSmooth(this);
    // The turfs above and below hear this one is new (multiz_turf_new and COMSIG_TURF_MULTIZ_NEW)
    let T = world.turfAbove(this);
    if (T) {
      T.multizTurfNew(this, DOWN);
      world.events.emit("turfMultizNew", T, this, DOWN);
    }
    T = world.turfBelow(this);
    if (T) {
      T.multizTurfNew(this, UP);
      world.events.emit("turfMultizNew", T, this, UP);
    }
  }

  /** turf/Destroy()'s part: the turfs above and below hear this one is gone */
  multizDestroyed() {
    world.turfAbove(this)?.multizTurfDel(this, DOWN);
    world.turfBelow(this)?.multizTurfDel(this, UP);
  }

  /** multiz_turf_del(): the turf above or below (dir is where this one is from it) went */
  multizTurfDel(_T: Turf, _dir: number) {}

  /** multiz_turf_new(): a new turf above or below */
  multizTurfNew(_T: Turf, _dir: number) {}

  /** above() */
  above(): Turf | null {
    return getStepMultiz(this, UP);
  }

  /** below() */
  below(): Turf | null {
    return getStepMultiz(this, DOWN);
  }

  /** zPassIn(): can something come into this turf going that way (direction is the way it travels). A might be null */
  zPassIn(_A: Movable | null, _direction: number, _source: Turf | null): boolean {
    return false;
  }

  /** zPassOut(): can something leave this turf going that way */
  zPassOut(_A: Movable | null, _direction: number, _destination: Turf | null): boolean {
    return false;
  }

  /** zAirIn(): can air come in going that way */
  zAirIn(_direction: number, _source: Turf): boolean {
    return false;
  }

  /** zAirOut(): can air leave going that way */
  zAirOut(_direction: number, _source: Turf): boolean {
    return false;
  }

  /** zImpact(): something fell onto this turf from `levels` above. Anything here can catch it, or it keeps falling */
  zImpact(A: Movable, levels = 1): boolean {
    for (const thing of [...this.contents]) if (thing.interceptZImpact(A, levels)) return false;
    if (this.zFall(A, ++levels)) return false;
    A.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} crashes into ${escapeHtml(this.name)}!</span>`);
    A.onZImpact(this, levels);
    return true;
  }

  /** can_zFall() */
  canZFall(A: Movable, _levels: number | null = 1, target: Turf | null = null): boolean {
    return this.zPassOut(A, DOWN, target) && !!target?.zPassIn(A, DOWN, this);
  }

  /** zFall(): drop something through this turf to the one below */
  zFall(A: Movable, levels = 1, force = false): boolean {
    const target = getStepMultiz(this, DOWN);
    if (!target || (!A.isType("/obj") && !A.isType("/mob"))) return false;
    if (!force && (!this.canZFall(A, levels, target) || !A.canZFall(this, levels, target, DOWN))) return false;
    A.visibleMessage(`<span class='danger'>${escapeHtml(A.name)} falls through ${escapeHtml(this.name)}!</span>`);
    A.zfalling = true;
    A.forceMove(target);
    A.zfalling = false;
    target.zImpact(A, levels);
    return true;
  }

  /** The turf one step away. null at map edge */
  getStep(dir: number): Turf | null {
    const [dx, dy] = dirOffset(dir);
    return world.turfAt(this.x + dx, this.y + dy, this.z);
  }

  /** Adjacent(): the same turf, or one step away with nothing on a border in between; diagonally, through either
   * corner that can be passed (LETPASSTHROW things like tables don't count) */
  override adjacent(neighbor: Atom, target: Atom | null = null, mover: Movable | null = null): boolean {
    const T0 = neighbor.getTurf();
    if (T0 === this) return true;
    if (!T0 || T0.z !== this.z || Math.max(Math.abs(T0.x - this.x), Math.abs(T0.y - this.y)) > 1) return false;
    // Non diagonal case: check for border blockages
    if (T0.x === this.x || T0.y === this.y) {
      return T0.clickCross(dirTo(T0.x, T0.y, this.x, this.y), true, target, mover) && this.clickCross(dirTo(this.x, this.y, T0.x, T0.y), true, target, mover);
    }
    // Diagonal case: through either of the two corners
    const inDir = dirTo(T0.x, T0.y, this.x, this.y);
    for (const d of [inDir & 3, inDir & 12]) {
      // Could not leave T0 in that direction
      if (!T0.clickCross(d, true, target, mover)) continue;
      const T1 = T0.getStep(d);
      if (!T1 || T1.density) continue;
      // Couldn't enter or couldn't leave T1
      if (!T1.clickCross(dirTo(T1.x, T1.y, this.x, this.y), false, target, mover) || !T1.clickCross(dirTo(T1.x, T1.y, T0.x, T0.y), false, target, mover)) continue;
      // Could not enter this turf
      if (!this.clickCross(dirTo(this.x, this.y, T1.x, T1.y), true, target, mover)) continue;
      // We don't care about our own density
      return true;
    }
    return false;
  }

  /** ClickCross(): uninterrupted airspace out of this turf that way. A dense border object facing that way blocks it,
   * as does (unless borderOnly) any other dense object without LETPASSTHROW */
  /** AllowClick(): someone standing on a turf can reach out of it */
  override allowClick(): boolean {
    return true;
  }

  /** IsObscured(): anything dense on it that stops clicks under it */
  override isObscured(): boolean {
    return this.contents.some((AM) => AM.flags1 & PREVENT_CLICK_UNDER_1 && AM.density);
  }

  clickCross(targetDir: number, borderOnly: boolean, targetAtom: Atom | null = null, mover: Movable | null = null): boolean {
    for (const O of this.contents) {
      if (!O.isType("/obj")) continue;
      const step = this.getStep(targetDir);
      if ((mover && step && O.canPass(mover, step, this)) || (!mover && !O.density)) continue;
      // LETPASSTHROW is for anything you can click through
      if (O === targetAtom || O === mover || ((O as Movable).passFlags & LETPASSTHROW)) continue;
      if (O.flags1 & ON_BORDER_1) {
        // Full tile windows are just diagonals mechanically
        if (O.dir & targetDir || O.dir & (O.dir - 1)) return false;
      } else if (!borderOnly) {
        return false;
      }
    }
    return true;
  }

  /** What `mover` would bump into entering from `from`: the turf itself, else something on the turf's border, else
   *  whatever is on top (a window covers its grille). null if the coast is clear */
  blockerFor(mover: Movable, from: Turf | null): Atom | null {
    if (!this.canPass(mover, this, from)) return this;
    let firstbump: Atom | null = null;
    for (const thing of this.contents) {
      if (thing === mover || thing === mover.loc || thing.canPass(mover, this, from)) continue;
      if (!firstbump || ((thing.layer > firstbump.layer || thing.flags1 & ON_BORDER_1) && !(firstbump.flags1 & ON_BORDER_1))) firstbump = thing;
    }
    return firstbump;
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

  /**
   * PlaceOnTop(): build on top of this turf, which goes into the baseturfs underneath (a closed turf doesn't). Given
   * baseturfs, the last becomes the turf and the rest go under it; given a fake turf type, that's the turf, with the
   * new baseturfs (or, without any, its own as at roundstart) on top of the old. The area can change the arguments
   */
  placeOnTop(newBaseturfs: string | string[] | null, fakeTurfType: string | null = null, flags = 0, vars?: Record<string, unknown>): Turf {
    const nb = newBaseturfs === null ? null : Array.isArray(newBaseturfs) ? [...newBaseturfs] : [newBaseturfs];
    // A hook so areas can modify the incoming args
    flags = this.area.placeOnTopReact(nb, fakeTurfType, flags);
    const closed = this.isType("/turf/closed");
    const base = Array.isArray(this.baseturfs) ? [...this.baseturfs] : [this.baseturfs];
    if (fakeTurfType) {
      if (!nb) {
        // No baseturfs list, so one from the turf type
        if (!closed) base.push(this.type);
        const newT = this.changeTurf(fakeTurfType, vars, flags);
        newT.assembleBaseturfs(initialBaseturf(fakeTurfType));
        const own = (Array.isArray(newT.baseturfs) ? newT.baseturfs : [newT.baseturfs]).filter((t) => !BLACKLISTED_AUTOMATED_BASETURFS.some((b) => t === b || t.startsWith(`${b}/`)));
        // The old baseturfs are put underneath
        newT.baseturfs = [...base, ...own];
        return newT;
      }
      if (!closed) base.push(this.type);
      base.push(...nb);
      return this.changeTurf(fakeTurfType, vars, flags, base);
    }
    if (!closed) base.push(this.type);
    const changeType = nb?.pop() ?? null;
    if (nb?.length) base.push(...nb);
    if (!changeType) return this;
    return this.changeTurf(changeType, undefined, flags, base);
  }

  /** TerraformTurf(): a wrapper for ChangeTurf() that some turfs refuse */
  terraformTurf(path: string, newBaseturf?: string | string[], flags = 0): Turf | null {
    return this.changeTurf(path, undefined, flags, newBaseturf);
  }

  /** AfterChange(): called after a turf has been replaced in ChangeTurf() */
  afterChange(_flags: number) {
    this.levelupdate();
    // update firedoor adjacency
    const turfsToCheck = new Set<Turf>([...world.neighbours(this).filter((T) => !T.density), this]);
    for (const T of turfsToCheck) for (const FD of T.contents) (FD as Atom & { calculateAffectingAreas?(): void }).calculateAffectingAreas?.();
    world.queueSmoothNeighbors(this);
    this.handleTurfChange(this);
  }

  /** levelupdate(): what lies under the floor hides under an intact one */
  levelupdate() {
    for (const O of this.contents) if (O.isType("/obj") && (O as Obj).level === 1) (O as Obj).hide(this.intact);
  }

  /** RemoveLattice(): removes all signs of lattice on the turf */
  removeLattice() {
    this.locate("/obj/structure/lattice")?.qdel();
  }

  /** PlaceOnBottom(): put the given baseturfs (or the fake turf type's own) underneath the current ones */
  placeOnBottom(newBaseturfs: string | string[] | null, fakeTurfType: string | null = null) {
    let nb = newBaseturfs;
    if (fakeTurfType) {
      if (!nb) {
        const oldBaseturfs = Array.isArray(this.baseturfs) ? [...this.baseturfs] : [this.baseturfs];
        this.assembleBaseturfs(fakeTurfType);
        const own = Array.isArray(this.baseturfs) ? this.baseturfs : [this.baseturfs];
        this.baseturfs = [...own.filter((t) => !BLACKLISTED_AUTOMATED_BASETURFS.some((b) => t === b || t.startsWith(`${b}/`))), ...oldBaseturfs];
        return;
      }
      nb = Array.isArray(nb) ? [...nb, fakeTurfType] : [nb, fakeTurfType];
    }
    const base = Array.isArray(this.baseturfs) ? this.baseturfs : [this.baseturfs];
    this.baseturfs = [...(nb === null ? [] : Array.isArray(nb) ? nb : [nb]), ...base];
  }

  /** copyTurf(): make T this turf's type, look and direction */
  copyTurf(T: Turf, _copyAir = false): Turf {
    if (T.type !== this.type) T = T.changeTurf(this.type);
    if (T.iconState !== this.iconState) T.iconState = this.iconState;
    if (T.icon !== this.icon) T.icon = this.icon;
    if (this.color) {
      T.atomColours = this.atomColours ? [...this.atomColours] : null;
      T.updateAtomColour();
    }
    if (T.dir !== this.dir) T.dir = this.dir;
    return T;
  }

  /** CopyOnTop(): copy an existing turf and put it on top */
  copyOnTop(copytarget: Turf, ignoreBottom = 1, depth = Infinity, copyAir = false): Turf {
    const newBaseturfs = [...(Array.isArray(this.baseturfs) ? this.baseturfs : [this.baseturfs]), this.type];
    if (depth) {
      let targetBaseturfs: string[] | null = null;
      if (Array.isArray(copytarget.baseturfs) && copytarget.baseturfs.length) {
        const len = copytarget.baseturfs.length;
        const start = Math.max(1 + ignoreBottom, Math.min(1 + len - depth, len));
        targetBaseturfs = copytarget.baseturfs.slice(start - 1);
      } else if (!ignoreBottom) targetBaseturfs = [copytarget.baseturfs as string];
      if (targetBaseturfs) {
        const strip = newBaseturfs.filter((t) => BLACKLISTED_AUTOMATED_BASETURFS.some((b) => t === b || t.startsWith(`${b}/`)));
        newBaseturfs.push(...targetBaseturfs.filter((t) => !strip.includes(t)));
      }
    }
    const newT = copytarget.copyTurf(this, copyAir);
    newT.baseturfs = newBaseturfs;
    return newT;
  }

  /** Melt(): whatever happens after a high temperature fire dies out or thermite works. Returns the new turf */
  melt(): Turf {
    return this.scrapeAway();
  }

  /** can_have_cabling() */
  canHaveCabling(): boolean {
    return true;
  }

  /** can_lay_cable() */
  canLayCable(): boolean {
    return this.canHaveCabling() && !this.intact;
  }

  /** turf/attackby(): a cable coil lays a cable on a turf that can take one and has none */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (super.attackBy(item, user, params) === true) return true;
    if (this.canLayCable() && item.isType("/obj/item/stack/cable_coil")) {
      if (this.contents.some((c) => c.isType("/obj/structure/cable"))) return false;
      (item as Item & { placeTurf(T: Turf, user: Mob): unknown }).placeTurf(this, user);
      return true;
    }
    if (item.isType("/obj/item/stack/pipe_cleaner_coil") ? this.canHaveCabling() : item.isType("/obj/item/twohanded/rcl")) {
      (item as Item & { layPipeCleaner(T: Turf, user: Mob): void }).layPipeCleaner(this, user);
      return item.isType("/obj/item/stack/pipe_cleaner_coil");
    }
    return false;
  }

  /** is_transition_turf(): a tile that carries what drifts onto it to another z-level */
  isTransitionTurf(): boolean {
    return false;
  }

  /** handle_fall(): a forced fall, with a thud where there's gravity, drops everything held */
  handleFall(faller: Mob, forced: boolean) {
    if (!forced) return;
    if (Atom.gravityLevelOf(this) > 0) this.playSound("bodyfall", 50, true);
    faller.dropAllHeld();
  }

  /** phase_damage_creatures(): hurts and knocks out creatures on this turf, except U (NINJACODE) */
  phaseDamageCreatures(damage: number, U: Mob | null = null) {
    for (const M of [...this.contents]) {
      if (M === U || !M.isType("/mob/living")) continue;
      const L = M as Mob & { adjustBruteLoss(n: number): void; unconscious(ms: number): void };
      L.adjustBruteLoss(damage);
      L.unconscious(damage * 400);
    }
    for (const M of [...this.contents]) if (M.isType("/obj/mecha")) (M as Obj).takeDamage(damage * 2, "brute", "melee", true);
  }

  /** Bless() */
  bless() {
    world.spawn("/obj/effect/blessing", this);
  }

  /** Distance(): with every direction of movement */
  distance(T: Turf): number {
    return Math.max(Math.abs(this.x - T.x), Math.abs(this.y - T.y));
  }

  /** Distance_cardinal(): only cardinal movement, cheaper for bots and anything else that only moves in cardinals */
  distanceCardinal(T: Turf | null): number {
    if (!T) return 0;
    return Math.abs(this.x - T.x) + Math.abs(this.y - T.y);
  }

  /** photograph(): an image of the turf and up to limit + 1 of the visible things on it */
  photograph(limit = 20): Overlay[] {
    const I: Overlay[] = [{ icon: this.icon, state: this.iconState, dir: this.dir, layer: this.layer }];
    for (const A of this.contents) {
      if (A.invisibility) continue;
      I.push({ icon: A.icon, state: A.iconState, dir: A.dir, layer: A.layer });
      if (limit) limit--;
      else return I;
    }
    return I;
  }

  /** get_smooth_underlay_icon(): what a smoothing neighbour shows of this turf under its corners */
  getSmoothUnderlayIcon(underlay: Overlay, _askingTurf: Turf, adjacencyDir: number): boolean {
    underlay.icon = this.icon;
    underlay.state = this.iconState;
    underlay.dir = adjacencyDir;
    return true;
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

/** get_step_multiz(): a step that can go up or down a level as well */
export function getStepMultiz(ref: Atom | null, dir: number): Turf | null {
  const T = ref?.getTurf() ?? null;
  if (dir & UP) return world.turfAbove(T)?.getStep(dir & ~UP) ?? null;
  if (dir & DOWN) return world.turfBelow(T)?.getStep(dir & ~DOWN) ?? null;
  return T?.getStep(dir) ?? null;
}

/** get_dir_multiz(): the way from one turf to another, with UP or DOWN when it's on the level above or below */
export function getDirMultiz(us: Atom | null, them: Atom | null): number {
  const a = us?.getTurf() ?? null;
  const b = them?.getTurf() ?? null;
  if (!a || !b) return 0;
  if (a.z === b.z) return dirTo(a.x, a.y, b.x, b.y);
  let T = a.above();
  let dir = 0;
  if (T && T.z === b.z) dir = UP;
  else {
    T = a.below();
    if (T && T.z === b.z) dir = DOWN;
    else return dirTo(a.x, a.y, b.x, b.y);
  }
  return dir | dirTo(a.x, a.y, b.x, b.y);
}

/** dir_inverse_multiz() */
export function dirInverseMultiz(dir: number): number {
  let holder = dir & (UP | DOWN);
  if (holder === 0 || holder === (UP | DOWN)) return turnAround(dir);
  dir = turnAround(dir & ~(UP | DOWN));
  holder = holder === UP ? DOWN : UP;
  return dir | holder;
}

/** SPACE_ICON_STATE */
export function spaceIconState(T: Turf): string {
  return String(Math.abs((T.x + T.y) ^ (~(T.x * T.y) + T.z)) % 25);
}
