// Space transitions (modules/mapping/space_management/space_level.dm, space_transition.dm): the levels linked through
// space are laid out at random on a grid, each next to the ones already placed, and drifting off an edge of one comes
// out at the far side of its neighbour that way (or, with none that way, of the furthest level the other way). Each
// space turf within TRANSITIONEDGE of the edge keeps where it leads, and from beside it you can see there.
import { world, type Level } from "../engine/world";
import { Space } from "./turfs/turfs";
import type { Turf } from "../engine/turf";
import { clamp, pick } from "./util";

/** ZTRAIT_LINKAGE; a level without one has no transitions (UNAFFECTED) */
export enum Linkage {
  SelfLooping = "Self",
  Crosslinked = "Cross",
}

/** Distance from the edge to move to another level */
export const TRANSITIONEDGE = 7;

const NORTH = 1;
const SOUTH = 2;
const EAST = 4;
const WEST = 8;

/** The linkage each kind of level has (ZTRAITS_STATION, ZTRAITS_SPACE and the empty level are crosslinked) */
const LEVEL_LINKAGE: Partial<Record<string, Linkage>> = { station: Linkage.Crosslinked, port: Linkage.Crosslinked, space: Linkage.Crosslinked, empty: Linkage.Crosslinked };

/** /datum/space_level */
export class SpaceLevel {
  readonly neighbours = new Map<number, SpaceLevel>();
  readonly linkage: Linkage | undefined;
  /** Its imaginary place on the grid */
  xi = 0;
  yi = 0;

  constructor(readonly level: Level) {
    this.linkage = LEVEL_LINKAGE[level.trait];
    // set_linkage()
    if (this.linkage === Linkage.SelfLooping) for (const d of [NORTH, SOUTH, EAST, WEST]) this.neighbours.set(d, this);
  }

  /** set_neigbours(): link up with the placed points beside this one */
  setNeighbours(points: Iterable<TransitionPoint>) {
    for (const P of points) {
      if (!P.spl) continue;
      if (P.x === this.xi) {
        if (P.y === this.yi + 1) {
          this.neighbours.set(NORTH, P.spl);
          P.spl.neighbours.set(SOUTH, this);
        } else if (P.y === this.yi - 1) {
          this.neighbours.set(SOUTH, P.spl);
          P.spl.neighbours.set(NORTH, this);
        }
      } else if (P.y === this.yi) {
        if (P.x === this.xi + 1) {
          this.neighbours.set(EAST, P.spl);
          P.spl.neighbours.set(WEST, this);
        } else if (P.x === this.xi - 1) {
          this.neighbours.set(WEST, P.spl);
          P.spl.neighbours.set(EAST, this);
        }
      }
    }
  }
}

/** /datum/space_transition_point: a cell of the layout grid */
class TransitionPoint {
  readonly neighbours = new Set<TransitionPoint>();
  spl: SpaceLevel | null = null;
  constructor(
    readonly x: number,
    readonly y: number,
  ) {}

  setNeighbours(grid: TransitionPoint[][]) {
    const maxX = grid.length;
    const maxY = grid[0].length;
    this.neighbours.clear();
    if (this.x + 1 <= maxX) this.neighbours.add(grid[this.x][this.y - 1]);
    if (this.x - 1 >= 1) this.neighbours.add(grid[this.x - 2][this.y - 1]);
    if (this.y + 1 <= maxY) this.neighbours.add(grid[this.x - 1][this.y]);
    if (this.y - 1 >= 1) this.neighbours.add(grid[this.x - 1][this.y - 2]);
  }
}

/** The opposite direction */
const reverse = (d: number) => (d === NORTH ? SOUTH : d === SOUTH ? NORTH : d === EAST ? WEST : EAST);

/** setup_map_transitions(): lay the crosslinked levels out and point every edge space turf at where it leads */
/** SSmapping.z_list */
let zList: SpaceLevel[] = [];
export const spaceLevels = (): readonly SpaceLevel[] => zList;

export function setupMapTransitions() {
  zList = world.levels.map((l) => new SpaceLevel(l));
  const SLS = zList.filter((D) => D.linkage === Linkage.Crosslinked);
  // The grid is sized by every level, crosslinked or not
  const confSetLen = zList.length;
  const size = confSetLen * 2 + 1;
  const pointGrid: TransitionPoint[][] = [];
  for (let i = 1; i <= size; i++) {
    const column: TransitionPoint[] = [];
    for (let j = 1; j <= size; j++) column.push(new TransitionPoint(i, j));
    pointGrid.push(column);
  }
  for (const column of pointGrid) for (const pnt of column) pnt.setNeighbours(pointGrid);
  let P = pointGrid[confSetLen][confSetLen];
  const possiblePoints = new Set<TransitionPoint>();
  const usedPoints = new Set<TransitionPoint>();
  while (SLS.length) {
    const D = SLS.splice(Math.floor(Math.random() * SLS.length), 1)[0];
    D.xi = P.x;
    D.yi = P.y;
    P.spl = D;
    for (const n of P.neighbours) possiblePoints.add(n);
    usedPoints.add(P);
    for (const u of usedPoints) possiblePoints.delete(u);
    D.setNeighbours(usedPoints);
    P = pick([...possiblePoints]);
  }

  for (const I of zList) {
    if (!I.neighbours.size) continue;
    const maxx = I.level.width;
    const maxy = I.level.height;
    // The four edge blocks (north, south, east, west), and where each comes out on the other level
    const xBeginning = [1, 1, maxx - TRANSITIONEDGE, 1];
    const yBeginning = [maxy - TRANSITIONEDGE, 1, 1 + TRANSITIONEDGE, 1 + TRANSITIONEDGE];
    const xEnding = [maxx, maxx, maxx, 1 + TRANSITIONEDGE];
    const yEnding = [maxy, 1 + TRANSITIONEDGE, maxy - TRANSITIONEDGE, maxy - TRANSITIONEDGE];
    const xTransition = [1, 1, TRANSITIONEDGE + 2, maxx - TRANSITIONEDGE - 1];
    const yTransition = [TRANSITIONEDGE + 2, maxy - TRANSITIONEDGE - 1, 1, 1];
    for (let side = 0; side < 4; side++) {
      let dirside = 2 ** side;
      let D = I;
      const next = D.neighbours.get(dirside);
      if (next && next !== D) D = next;
      else {
        // Nothing that way: wrap round to the furthest level the other way
        dirside = reverse(dirside);
        for (let n = D.neighbours.get(dirside); n && n !== D; n = D.neighbours.get(dirside)) D = n;
      }
      const zdestination = D.level.z;
      for (let x = xBeginning[side]; x <= xEnding[side]; x++) {
        for (let y = yBeginning[side]; y <= yEnding[side]; y++) {
          const S = world.turfAt(x, y, I.level.z);
          if (!(S instanceof Space)) continue;
          S.destinationX = xTransition[side] === 1 ? S.x : xTransition[side];
          S.destinationY = yTransition[side] === 1 ? S.y : yTransition[side];
          S.destinationZ = zdestination;
        }
      }
    }
  }
}

/** The z values of every crosslinked level (each /datum/space_level with linkage CROSSLINKED in SSmapping.z_list) */
export function crosslinkedLevels(): number[] {
  return world.levels.filter((l) => LEVEL_LINKAGE[l.trait] === Linkage.Crosslinked).map((l) => l.z);
}

/** How far the next level shows past the edge (world.view) */
const MIRAGE_RANGE = 7;
/**
 * mirage_border.dm: past the last tile of space before a linked level's edge, you see the level it leads to. What is
 * drawn in place of this tile, if it is past one
 */
export function mirageTurf(x: number, y: number, z: number): Turf | null {
  const lvl = world.level(z);
  if (!lvl) return null;
  const edgeX = clamp(x, TRANSITIONEDGE + 1, lvl.width - TRANSITIONEDGE);
  const edgeY = clamp(y, TRANSITIONEDGE + 1, lvl.height - TRANSITIONEDGE);
  // Anything further in than the edge itself is just space
  const onEdge = edgeX === TRANSITIONEDGE + 1 || edgeX === lvl.width - TRANSITIONEDGE || edgeY === TRANSITIONEDGE + 1 || edgeY === lvl.height - TRANSITIONEDGE;
  if (!onEdge || Math.abs(x - edgeX) > MIRAGE_RANGE || Math.abs(y - edgeY) > MIRAGE_RANGE) return null;
  const edge = world.turfAt(edgeX, edgeY, z);
  if (!(edge instanceof Space) || !edge.destinationZ) return null;
  return world.turfAt(edge.destinationX + x - edgeX, edge.destinationY + y - edgeY, edge.destinationZ);
}
