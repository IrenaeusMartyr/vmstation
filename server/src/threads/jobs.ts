// What the worker pool's jobs look like in shared memory, and how one is run (docs/MULTICORE-PLAN.md, phase 2).
// Both the game thread and the workers load this. It imports kernels and nothing of the game.
import { isMainThread } from "node:worker_threads";
import { traceLights, type LightTrace } from "../engine/kernels/lighting";

/** The control array's words */
export const enum CTRL {
  /** Raised once per fork; the workers sleep on it */
  Epoch = 0,
  /** Jobs in the fork */
  Count = 1,
  /** Jobs finished */
  Done = 2,
  /** Raised when the table or arena is replaced: the new ones are waiting on the worker's port */
  Generation = 3,
  /** Set when the workers are to stop */
  Shutdown = 4,
  Size = 8,
}

/** A job's status word */
export const enum STATUS {
  Waiting = 0,
  Claimed = 1,
  Done = 2,
}

/** Words per job in the table: kind, offset, status */
export const TABLE_WORDS = 3;

export const enum JobKind {
  /** Player.lightingAround()'s trace */
  Lighting = 1,
  /** For the pool's test: a worker holds on to it for the milliseconds in its first word, the game thread for a
   *  hundredth of that (long enough for the workers to take some while it is busy) */
  Stall = 2,
}

/** Views of one arena buffer */
export interface ArenaViews {
  u8: Uint8Array;
  i32: Int32Array;
  f64: Float64Array;
}

export const arenaViews = (buffer: SharedArrayBuffer): ArenaViews => ({
  u8: new Uint8Array(buffer),
  i32: new Int32Array(buffer),
  f64: new Float64Array(buffer),
});

/** A lighting job's header, in 32 bit words from its start: the sizes, then where each array starts */
const enum LH {
  W = 0,
  H,
  Margin,
  SW,
  SH,
  HasSight,
  Count,
  Op,
  Full,
  Sight,
  Col,
  Row,
  Range,
  OutOpaque,
  OutFull,
  OutKept,
  Size,
}

const align8 = (n: number) => (n + 7) & ~7;

/** Where a lighting job's arrays go, in bytes from its start, and how many bytes it takes */
export function lightingLayout(w: number, h: number, sw: number, sh: number, count: number) {
  const n = w * h;
  let at = align8(4 * LH.Size);
  const take = (bytes: number) => {
    const here = at;
    at = align8(at + bytes);
    return here;
  };
  const layout = {
    op: take(n),
    full: take(n),
    sight: take(sw * sh),
    col: take(4 * count),
    row: take(4 * count),
    range: take(8 * count),
    outOpaque: take(n),
    outFull: take(n),
    outKept: take(count),
    bytes: 0,
  };
  layout.bytes = at;
  return layout;
}

export interface LightingInput {
  w: number;
  h: number;
  margin: number;
  sw: number;
  sh: number;
  op: Uint8Array;
  full: Uint8Array;
  sight: Uint8Array | null;
  /** The lights: each one's column and row in the block, and its range */
  col: ArrayLike<number>;
  row: ArrayLike<number>;
  range: ArrayLike<number>;
}

/** Write a lighting job at `at`; it must have lightingLayout()'s bytes there */
export function writeLighting(v: ArenaViews, at: number, job: LightingInput) {
  const count = job.col.length;
  const L = lightingLayout(job.w, job.h, job.sw, job.sh, count);
  const head = at >> 2;
  const words = [job.w, job.h, job.margin, job.sw, job.sh, job.sight ? 1 : 0, count, L.op, L.full, L.sight, L.col, L.row, L.range, L.outOpaque, L.outFull, L.outKept];
  for (let i = 0; i < words.length; i++) v.i32[head + i] = words[i];
  v.u8.set(job.op, at + L.op);
  v.u8.set(job.full, at + L.full);
  if (job.sight) v.u8.set(job.sight, at + L.sight);
  for (let s = 0; s < count; s++) {
    v.i32[((at + L.col) >> 2) + s] = job.col[s];
    v.i32[((at + L.row) >> 2) + s] = job.row[s];
    v.f64[((at + L.range) >> 3) + s] = job.range[s];
  }
}

/** A lighting job's outputs, as views into the arena: read them before the next fork */
export function readLighting(v: ArenaViews, at: number) {
  const head = at >> 2;
  const n = v.i32[head + LH.W] * v.i32[head + LH.H];
  const count = v.i32[head + LH.Count];
  return {
    opaque: v.u8.subarray(at + v.i32[head + LH.OutOpaque], at + v.i32[head + LH.OutOpaque] + n),
    fullbright: v.u8.subarray(at + v.i32[head + LH.OutFull], at + v.i32[head + LH.OutFull] + n),
    kept: v.u8.subarray(at + v.i32[head + LH.OutKept], at + v.i32[head + LH.OutKept] + count),
  };
}

/** This thread's scratch for the lighting trace, grown to the largest block yet */
let scratch = { n: 0, lit: new Uint8Array(0), needed: new Uint8Array(0), blockers: new Int32Array(0) };

function runLighting(v: ArenaViews, at: number) {
  const head = at >> 2;
  const word = (i: LH) => v.i32[head + i];
  const w = word(LH.W);
  const h = word(LH.H);
  const sw = word(LH.SW);
  const sh = word(LH.SH);
  const count = word(LH.Count);
  const n = w * h;
  if (scratch.n < n) scratch = { n, lit: new Uint8Array(n), needed: new Uint8Array(n), blockers: new Int32Array(n) };
  const bytes = (off: LH, len: number) => v.u8.subarray(at + word(off), at + word(off) + len);
  const trace: LightTrace = {
    w, h, margin: word(LH.Margin), sw, sh,
    op: bytes(LH.Op, n),
    full: bytes(LH.Full, n),
    sight: word(LH.HasSight) ? bytes(LH.Sight, sw * sh) : null,
    count,
    col: v.i32.subarray((at + word(LH.Col)) >> 2, ((at + word(LH.Col)) >> 2) + count),
    row: v.i32.subarray((at + word(LH.Row)) >> 2, ((at + word(LH.Row)) >> 2) + count),
    range: v.f64.subarray((at + word(LH.Range)) >> 3, ((at + word(LH.Range)) >> 3) + count),
    opaqueOut: bytes(LH.OutOpaque, n),
    fullbrightOut: bytes(LH.OutFull, n),
    keptOut: bytes(LH.OutKept, count),
    scratchLit: scratch.lit,
    scratchNeeded: scratch.needed,
    scratchBlockers: scratch.blockers,
  };
  traceLights(trace);
}

/** Run the job of this kind at `at` */
export function runJob(kind: JobKind, v: ArenaViews, at: number) {
  switch (kind) {
    case JobKind.Lighting:
      return runLighting(v, at);
    case JobKind.Stall: {
      const until = performance.now() + v.i32[at >> 2] / (isMainThread ? 100 : 1);
      while (performance.now() < until);
      return;
    }
  }
}
