// The lighting trace (docs/MULTICORE-PLAN.md, phase 2): of the lights in a block of tiles, which reach a tile that an
// eye's picture draws on, and so which tiles' opacity the client needs to draw them. Player.lightingAround() gathers
// the block from the grids, and this works out the rest: on the game thread, or on a worker, the same code either
// way. It reads and writes typed arrays only and imports nothing, so a worker can run it without the game.

/** '0' and '1', the characters the packet's tile strings are made of */
const ZERO = 48;
const ONE = 49;

export interface LightTrace {
  /** The block: w x h tiles, row major from its top left */
  w: number;
  h: number;
  /** How far the block reaches past the view on each side */
  margin: number;
  /** 1 where a tile blocks light, and where it isn't dynamically lit */
  op: Uint8Array;
  full: Uint8Array;
  /** The tiles in sight (sw x sh, the view without the margin), or null for an eye that sees through walls */
  sight: Uint8Array | null;
  sw: number;
  sh: number;
  /** The lights: the column and row of each one's tile in the block, and its range */
  count: number;
  col: Int32Array;
  row: Int32Array;
  range: Float64Array;
  /** Out: the packet's opaque and fullbright strings as characters, and 1 for each light that is sent */
  opaqueOut: Uint8Array;
  fullbrightOut: Uint8Array;
  keptOut: Uint8Array;
  /** Scratch, at least w * h long, used while it works */
  scratchLit: Uint8Array;
  scratchNeeded: Uint8Array;
  scratchBlockers: Int32Array;
}

/**
 * With sight, only what the eye's own picture needs: the lights that reach a tile in sight (or one beside it, as tiles
 * share their corners), and the opacity of those tiles and of whatever stops such a light short of them. Without, the
 * whole block and every light
 */
export function traceLights(t: LightTrace) {
  const { w, h, op, full, sight, opaqueOut, fullbrightOut, keptOut } = t;
  const n = w * h;
  if (!sight) {
    for (let i = 0; i < n; i++) {
      opaqueOut[i] = op[i] ? ONE : ZERO;
      fullbrightOut[i] = full[i] ? ONE : ZERO;
    }
    for (let s = 0; s < t.count; s++) keptOut[s] = 1;
    return;
  }
  const M = t.margin;
  // The tiles whose corners the eye's picture draws on: those in sight and their neighbours
  const lit = t.scratchLit;
  lit.fill(0, 0, n);
  for (let my = 0; my < t.sh; my++) {
    for (let mx = 0; mx < t.sw; mx++) {
      if (!sight[my * t.sw + mx]) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) lit[(my + M + dy) * w + mx + M + dx] = 1;
    }
  }
  // What is sent the opacity of: those tiles, and whatever stops a kept light short of one
  const needed = t.scratchNeeded;
  needed.set(lit.subarray(0, n));
  const blockers = t.scratchBlockers;
  for (let s = 0; s < t.count; s++) {
    const sc = t.col[s];
    const sr = t.row[s];
    const R = Math.ceil(t.range[s]);
    let reaches = false;
    let nb = 0;
    for (let tr = Math.max(0, sr - R); tr <= Math.min(h - 1, sr + R); tr++) {
      for (let tc = Math.max(0, sc - R); tc <= Math.min(w - 1, sc + R); tc++) {
        const ti = tr * w + tc;
        // get_corners(): nothing lands on opaque turfs or turfs without dynamic lighting
        if (!lit[ti] || op[ti] || full[ti]) continue;
        const blocker = firstBlocker(op, w, sc, sr, tc, tr);
        if (blocker < 0) reaches = true;
        else blockers[nb++] = blocker;
      }
    }
    keptOut[s] = reaches ? 1 : 0;
    if (!reaches) continue;
    for (let b = 0; b < nb; b++) needed[blockers[b]] = 1;
  }
  for (let i = 0; i < n; i++) {
    opaqueOut[i] = op[i] && needed[i] ? ONE : ZERO;
    fullbrightOut[i] = full[i] && lit[i] ? ONE : ZERO;
  }
}

/** lineOfLight() on the grid: the first opaque tile strictly between the two, or -1 for a clear line */
function firstBlocker(op: Uint8Array, w: number, c0: number, r0: number, c1: number, r1: number) {
  const dx = Math.abs(c1 - c0);
  const dy = Math.abs(r1 - r0);
  const sx = c0 < c1 ? 1 : -1;
  const sy = r0 < r1 ? 1 : -1;
  let err = dx - dy;
  let c = c0;
  let r = r0;
  while (c !== c1 || r !== r1) {
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      c += sx;
    }
    if (e2 < dx) {
      err += dx;
      r += sy;
    }
    if ((c !== c1 || r !== r1) && op[r * w + c]) return r * w + c;
  }
  return -1;
}
