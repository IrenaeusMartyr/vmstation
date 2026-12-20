// The worker pool (src/threads/pool.ts, docs/MULTICORE-PLAN.md phase 2): its jobs come out as the game thread works them
// out alone, its workers really do some of them, and a worker that never finishes costs a wait, not the answer.
// It loads no game, so it is quick.
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

// A worker loads what worker.ts imports and nothing else. Were a kernel to import game code, every worker would load
// the whole game. So what it can reach, following the imports that are not type-only, is held to the kernels' folder,
// threads/ and Node's own modules
test("a worker loads no game code", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const src = path.resolve(import.meta.dirname, "../src");
  const allowed = [path.join(src, "threads"), path.join(src, "engine/kernels")];
  const reached = new Set<string>();
  const visit = (file: string) => {
    if (reached.has(file)) return;
    reached.add(file);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)) {
      if (m[1]) continue;
      const spec = m[2];
      if (spec.startsWith("node:")) continue;
      assert.ok(spec.startsWith("."), `${path.relative(src, file)} imports ${spec}: a worker loads only Node's modules and its own`);
      const target = path.resolve(path.dirname(file), spec) + (spec.endsWith(".ts") ? "" : ".ts");
      assert.ok(allowed.some((dir) => target.startsWith(dir + path.sep)), `${path.relative(src, file)} imports ${spec}, outside threads/ and engine/kernels/`);
      visit(target);
    }
  };
  visit(path.join(src, "threads/worker.ts"));
  assert.ok(reached.has(path.join(src, "engine/kernels/lighting.ts")), "the walk follows the imports");
});

test("worker pool", { timeout: 12000000 }, async () => {
  const { pool, threadCount } = await import("../src/threads/pool");
  const { JobKind, lightingLayout, writeLighting, readLighting } = await import("../src/threads/jobs");
  const { traceLights } = await import("../src/engine/kernels/lighting");

  assert.equal(threadCount("0"), 0);
  assert.equal(threadCount("3"), 3);
  assert.equal(threadCount("nonsense"), 0);

  // A seeded generator, so a failure can be run again
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  /** A random lighting block, like a view's with its margin */
  const block = () => {
    const half = 7;
    const M = 9;
    const sw = half * 2 + 1;
    const w = sw + M * 2;
    const n = w * w;
    const op = Uint8Array.from({ length: n }, () => (rnd() < 0.3 ? 1 : 0));
    const full = Uint8Array.from({ length: n }, () => (rnd() < 0.05 ? 1 : 0));
    const sight = rnd() < 0.2 ? null : Uint8Array.from({ length: sw * sw }, () => (rnd() < 0.6 ? 1 : 0));
    const count = Math.floor(rnd() * 30);
    const col = Array.from({ length: count }, () => Math.floor(rnd() * w));
    const row = Array.from({ length: count }, () => Math.floor(rnd() * w));
    const range = Array.from({ length: count }, () => 1 + rnd() * 7);
    return { w, h: w, margin: M, sw, sh: sw, op, full, sight, col, row, range };
  };
  /** What the game thread works out alone */
  const expected = (b: ReturnType<typeof block>) => {
    const n = b.w * b.h;
    const out = { opaque: new Uint8Array(n), fullbright: new Uint8Array(n), kept: new Uint8Array(b.col.length) };
    traceLights({
      ...b, count: b.col.length, col: Int32Array.from(b.col), row: Int32Array.from(b.row), range: Float64Array.from(b.range),
      opaqueOut: out.opaque, fullbrightOut: out.fullbright, keptOut: out.kept,
      scratchLit: new Uint8Array(n), scratchNeeded: new Uint8Array(n), scratchBlockers: new Int32Array(n),
    });
    return out;
  };
  const jobsFor = (blocks: ReturnType<typeof block>[], got: unknown[]) =>
    blocks.map((b, i) => ({
      kind: JobKind.Lighting,
      bytes: lightingLayout(b.w, b.h, b.sw, b.sh, b.col.length).bytes,
      write: (v: any, at: number) => writeLighting(v, at, b),
      read: (v: any, at: number) => {
        const o = readLighting(v, at);
        got[i] = { opaque: o.opaque.slice(), fullbright: o.fullbright.slice(), kept: o.kept.slice() };
      },
    }));

  // The same answers with no workers and with three, over many forks, the arena and table growing on the way
  for (const workers of [0, 3]) {
    pool.start(workers);
    assert.equal(pool.threads, workers);
    const before = { ...pool.stats };
    for (let fork = 0; fork < 40; fork++) {
      const blocks = Array.from({ length: 1 + Math.floor(rnd() * (fork < 30 ? 20 : 120)) }, block);
      const got: unknown[] = [];
      pool.run(jobsFor(blocks, got));
      blocks.forEach((b, i) => assert.deepEqual(got[i], expected(b), `${workers} workers, fork ${fork}, job ${i}`));
    }
    if (workers) assert.ok(pool.stats.byWorkers > before.byWorkers, "the workers did some of the jobs");
    else assert.equal(pool.stats.byWorkers, before.byWorkers, "with none, the game thread did them all");
  }

  // A worker that doesn't finish: the game thread waits so long, does what is left, and starts the workers again
  pool.start(2);
  pool.joinTimeoutMs = 300;
  const waitForWorkers = () => new Promise((resolve) => setTimeout(resolve, 1500));
  await waitForWorkers();
  const stall = (ms: number) => ({ kind: JobKind.Stall, bytes: 8, write: (v: any, at: number) => (v.i32[at >> 2] = ms), read: () => {} });
  const blocks = Array.from({ length: 40 }, block);
  const got: unknown[] = [];
  const started = performance.now();
  // Plenty of stalls: each costs the game thread 50 ms, so the workers wake and take some, and are left holding them
  pool.run([...jobsFor(blocks, got), ...Array.from({ length: 10 }, () => stall(5000))]);
  const took = performance.now() - started;
  assert.ok(took < 3000, `didn't wait for the stuck workers (${took.toFixed(0)} ms)`);
  blocks.forEach((b, i) => assert.deepEqual(got[i], expected(b), `after a stall, job ${i}`));
  assert.equal(pool.stats.recoveries, 1, "the game thread finished the fork");
  assert.equal(pool.threads, 2, "started again");
  // And the new workers work, once they have started (until then the game thread does every job, as it should)
  pool.joinTimeoutMs = 2000;
  await waitForWorkers();
  const before = pool.stats.byWorkers;
  for (let fork = 0; fork < 20; fork++) {
    const more = Array.from({ length: 30 }, block);
    const out: unknown[] = [];
    pool.run(jobsFor(more, out));
    more.forEach((b, i) => assert.deepEqual(out[i], expected(b)));
  }
  assert.ok(pool.stats.byWorkers > before, "the new workers did some of the jobs");
  pool.stop();
});
