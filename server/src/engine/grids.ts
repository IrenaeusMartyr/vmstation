// The sight and lighting grids (docs/MULTICORE-PLAN.md, phase 1): for each level, what every tile lets through and
// what lights it, kept up to date as things change rather than worked out again from the objects every time
// someone looks.
//
// A tile's facts are what the view code has always read off it:
//   opaque     the turf is opaque, or something standing on it is (Turf.blocksVision)
//   fullbright no dynamic lighting there: no area, an area without it, or the space plane
//   missing    no turf at all (off the map, or a hole a template left)
//   lights     the lights shining from it, in the order the turf, its contents and what they hold are found
//
// Whatever can change those marks the tile, and the tile is read again from its objects, by the same code as
// before, the next time anything asks. The marks are made where every change has to pass: an atom's loc (a
// setter, so a direct `loc =` is caught as well as setLoc()), its opacity, light and plane setters, a turf's
// area, an area's dynamic lighting and the four places a level's turfs are replaced. A mark that is missed
// shows as a difference in verifyGrids(), which reads every tile afresh and compares.
import type { Atom } from "./atom";
import type { Turf } from "./turf";
import type { Level } from "./world";

/** The tile has no turf */
export const TILE_MISSING = 1;
/** The tile blocks sight: an opaque turf, or an opaque thing standing on it */
export const TILE_OPAQUE = 2;
/** The tile isn't dynamically lit */
export const TILE_FULLBRIGHT = 4;

/** A light shining from a tile, as lightingAround() sends it, less the tile */
export interface TileLight {
  range: number;
  power: number;
  color: string;
}

/** Tiles to a side of a chunk. A chunk's version moves on whenever a tile in it changes */
export const CHUNK = 8;

export class LevelGrid {
  readonly w: number;
  readonly h: number;
  /** TILE_ flags, row major from the level's bottom left (x 1, y 1) */
  readonly tiles: Uint8Array;
  /** The lights on each tile, or undefined for none */
  readonly lights: (TileLight[] | undefined)[];
  readonly chunksW: number;
  /** Each chunk's version: the stamp of the last change in it */
  readonly chunkVersion: Float64Array;
  /** Tiles marked since the last sync, and a flag per tile so each is listed once */
  private dirty: number[] = [];
  private readonly dirtyFlag: Uint8Array;

  constructor(readonly level: Level) {
    this.w = level.width;
    this.h = level.height;
    const n = this.w * this.h;
    this.tiles = new Uint8Array(new SharedArrayBuffer(n));
    this.lights = new Array(n);
    this.dirtyFlag = new Uint8Array(n);
    this.chunksW = Math.ceil(this.w / CHUNK);
    this.chunkVersion = new Float64Array(this.chunksW * Math.ceil(this.h / CHUNK));
    for (let i = 0; i < n; i++) this.read(i);
  }

  /** Whether this grid still fits its level (a level's turfs are never swapped out whole, but if they were) */
  fits(level: Level) {
    return level === this.level && level.turfs.length === this.w * this.h;
  }

  mark(i: number) {
    if (this.dirtyFlag[i]) return;
    this.dirtyFlag[i] = 1;
    this.dirty.push(i);
  }

  get pending() {
    return this.dirty.length > 0;
  }

  /** Read every marked tile again; a chunk whose tiles changed gets a new version */
  sync() {
    if (!this.dirty.length) return;
    const dirty = this.dirty;
    this.dirty = [];
    for (const i of dirty) {
      this.dirtyFlag[i] = 0;
      const before = this.tiles[i];
      const lightsBefore = this.lights[i];
      this.read(i);
      if (this.tiles[i] !== before || !sameLights(lightsBefore, this.lights[i])) this.bump(i);
    }
  }

  private bump(i: number) {
    const x = i % this.w;
    const y = (i - x) / this.w;
    this.chunkVersion[Math.floor(y / CHUNK) * this.chunksW + Math.floor(x / CHUNK)] = ++stamp;
  }

  /** A tile's facts, read off its objects as the view code always has */
  private read(i: number) {
    const t = this.level.turfs[i];
    this.tiles[i] = tileFlags(t);
    this.lights[i] = t ? tileLights(t) : undefined;
  }

  /** The newest version of the chunks over a block of tiles (x and y from 1, clipped to the level) */
  versionOf(x0: number, y0: number, x1: number, y1: number): number {
    const cx0 = Math.floor((Math.max(1, x0) - 1) / CHUNK);
    const cy0 = Math.floor((Math.max(1, y0) - 1) / CHUNK);
    const cx1 = Math.floor((Math.min(this.w, x1) - 1) / CHUNK);
    const cy1 = Math.floor((Math.min(this.h, y1) - 1) / CHUNK);
    let v = 0;
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) v = Math.max(v, this.chunkVersion[cy * this.chunksW + cx]);
    return v;
  }
}

/** Every change anywhere gets the next stamp, so a newer version is always a larger number */
let stamp = 0;

function sameLights(a: TileLight[] | undefined, b: TileLight[] | undefined) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].range !== b[i].range || a[i].power !== b[i].power || a[i].color !== b[i].color) return false;
  return true;
}

/** A tile's TILE_ flags, from its objects: Turf.blocksVision, and lightingAround()'s test for fullbright */
export function tileFlags(t: Turf | null | undefined): number {
  if (!t) return TILE_MISSING;
  let f = 0;
  if (t.blocksVision) f |= TILE_OPAQUE;
  if (!t.area || !t.area.dynamicLighting || t.plane === -95) f |= TILE_FULLBRIGHT;
  return f;
}

/** The lights shining from a tile, in lightingAround()'s order: the turf, then each thing on it and what it holds */
export function tileLights(t: Turf): TileLight[] | undefined {
  let out: TileLight[] | undefined;
  const add = (a: Atom) => {
    if (a.lightRange > 0 && a.lightPower) (out ??= []).push({ range: a.lightRange, power: a.lightPower, color: a.lightColor });
  };
  add(t);
  for (const c of t.contents) {
    add(c);
    for (const cc of c.contents) add(cc);
  }
  return out;
}

/** The grids, by z; made the first time a level is looked at */
const grids: (LevelGrid | undefined)[] = [];
/** Whether any grid has been made: until then there is nothing to mark (the map loading moves every atom once) */
let anyGrid = false;
export const gridsInUse = () => anyGrid;
/** world.levels, handed over by the world (it imports this module) */
let levelsOf: () => Level[] = () => [];
export function setGridLevels(levels: () => Level[]) {
  levelsOf = levels;
}

/** A level's grid, up to date. Undefined for a level that doesn't exist */
export function gridOf(z: number): LevelGrid | undefined {
  const level = levelsOf()[z - 1];
  if (!level) return undefined;
  let g = grids[z - 1];
  if (!g || !g.fits(level)) {
    g = grids[z - 1] = new LevelGrid(level);
    anyGrid = true;
  }
  else g.sync();
  return g;
}

/** Mark a tile by its coordinates. Nothing to do for a level nobody has looked at yet: its grid is read whole */
export function markTile(x: number, y: number, z: number) {
  const g = grids[z - 1];
  if (!g || x < 1 || y < 1 || x > g.w || y > g.h) return;
  g.mark((y - 1) * g.w + (x - 1));
}

/** Mark the tile an atom is on, however deep inside things it is. A turf marks itself */
export function markAtom(A: Atom | null) {
  if (!anyGrid || !A) return;
  const T = A.getTurf();
  if (T) markTile(T.x, T.y, T.z);
}

/** Every tile read afresh and compared with its grid: the tiles a missed mark left wrong, as "x,y,z: what" */
export function verifyGrids(): string[] {
  const wrong: string[] = [];
  for (let z = 1; z <= grids.length; z++) {
    const g = grids[z - 1];
    if (!g) continue;
    const level = levelsOf()[z - 1];
    if (!level || !g.fits(level)) continue;
    g.sync();
    for (let i = 0; i < g.w * g.h; i++) {
      const t = level.turfs[i];
      const flags = tileFlags(t);
      const lights = t ? tileLights(t) : undefined;
      if (flags === g.tiles[i] && sameLights(lights, g.lights[i])) continue;
      const x = (i % g.w) + 1;
      const y = Math.floor(i / g.w) + 1;
      wrong.push(`${x},${y},${z}: flags ${g.tiles[i]} should be ${flags}, lights ${JSON.stringify(g.lights[i] ?? [])} should be ${JSON.stringify(lights ?? [])}`);
    }
  }
  return wrong;
}

/** Forget every grid (a test that rebuilds the world) */
export function resetGrids() {
  grids.length = 0;
  anyGrid = false;
}
