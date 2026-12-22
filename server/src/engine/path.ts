// A* over turfs, cardinal steps only (like the original get_path_to with Distance_cardinal). Bots, mules and anything
// else that wants to walk somewhere on purpose use this. It asks the same questions a real step would
// (checkExit on the way out, blockerFor on the way in), and lets the caller wave through blockers it can open (doors)
import type { Atom } from "./atom";
import type { Movable } from "./movable";
import type { Turf } from "./turf";

const DIRS = [1, 2, 4, 8];

export interface PathOpts {
  /** Give up after looking at this many turfs */
  maxNodes?: number;
  /** Blockers we can deal with (doors we have access to). return true = treat as open */
  passThrough?: (blocker: Atom) => boolean;
  /** Turfs to not path through */
  avoid?: Turf | null;
  /** Turfs that are no way to anywhere, though somebody could stand on them */
  bars?: (t: Turf) => boolean;
  /** Stop when within this many tiles of the goal (0 = on it) */
  minDist?: number;
}

const key = (t: Turf) => `${t.x},${t.y}`;
const manhattan = (a: Turf, b: Turf) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

function canStep(mover: Movable, from: Turf, to: Turf, opts: PathOpts): boolean {
  if (to === opts.avoid || opts.bars?.(to)) return false;
  for (const c of from.contents) if (c !== mover && !c.checkExit(mover, to) && !opts.passThrough?.(c)) return false;
  if (!to.canPass(mover, to, from)) return false;
  for (const c of to.contents) if (c !== mover && !c.canPass(mover, to, from) && !opts.passThrough?.(c)) return false;
  return true;
}

/** List of turfs from (not including) `start` to `goal`, or null if there's no way */
export function findPath(mover: Movable, start: Turf, goal: Turf, opts: PathOpts = {}): Turf[] | null {
  if (start.z !== goal.z) return null;
  const maxNodes = opts.maxNodes ?? 2000;
  const minDist = opts.minDist ?? 0;
  const open: { t: Turf; f: number }[] = [{ t: start, f: manhattan(start, goal) }];
  const g = new Map<string, number>([[key(start), 0]]);
  const came = new Map<string, Turf>();
  const closed = new Set<string>();
  let seen = 0;
  while (open.length && seen++ < maxNodes) {
    // Tiny maps, tiny open lists: a sorted array is plenty
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const { t: cur } = open.splice(bi, 1)[0];
    const ck = key(cur);
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (manhattan(cur, goal) <= minDist) {
      const out: Turf[] = [];
      let n: Turf | undefined = cur;
      while (n && n !== start) {
        out.push(n);
        n = came.get(key(n));
      }
      return out.reverse();
    }
    for (const d of DIRS) {
      const nb = cur.getStep(d);
      if (!nb) continue;
      const nk = key(nb);
      if (closed.has(nk)) continue;
      // The goal itself can be occupied (that's who we're going to arrest/heal/hug)
      if (nb !== goal && !canStep(mover, cur, nb, opts)) continue;
      const ng = (g.get(ck) ?? 0) + 1;
      if (ng < (g.get(nk) ?? Infinity)) {
        g.set(nk, ng);
        came.set(nk, cur);
        open.push({ t: nb, f: ng + manhattan(nb, goal) });
      }
    }
  }
  return null;
}
