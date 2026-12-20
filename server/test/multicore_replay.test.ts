// The multicore replay test (docs/MULTICORE-PLAN.md, phase 0). The replay scene (bench/scene.ts) is run twice from
// the same seed, each in a process of its own, and the two runs must agree on everything: each player's packets,
// byte for byte and in order, the world at every checkpoint, and the number of random draws. The runs differ in
// VMSTATION_THREADS: the first computes everything on the game thread, the second as a live server would.
//
// MULTICORE_BASELINE=file also compares both with a run of the code before a change: the output of
// `SEED=20261219 npx tsx bench/replay.ts 8 400` on the old commit (docs/MULTICORE-PLAN.md, phase 0)
import { test } from "node:test";
import assert from "node:assert";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SERVER = path.resolve(import.meta.dirname, "..");
const SEED = "20261219";
const PLAYERS = "8";
const TICKS = "400";

/** The REPLAY line of a run's output */
const replayOf = (out: string) => {
  const line = out.split("\n").find((l) => l.startsWith("REPLAY "));
  return line ? JSON.parse(line.slice(7)) : null;
};

/** Everything two runs must agree on */
function sameRun(actual: any, expected: any, what: string) {
  assert.deepEqual(actual.checkpoints, expected.checkpoints, `${what}: the world is the same at every checkpoint`);
  assert.equal(actual.randomDraws, expected.randomDraws, `${what}: the same number of random draws`);
  assert.deepEqual(actual.packetCounts, expected.packetCounts, `${what}: the same packets of each type`);
  assert.deepEqual(actual.packetHashes, expected.packetHashes, `${what}: every player was sent the same bytes`);
  assert.deepEqual(actual.statHashes, expected.statHashes, `${what}: and the same stat panels`);
}

function run(threads: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "bench/replay.ts", PLAYERS, TICKS], {
      cwd: SERVER,
      env: { ...process.env, SEED, VMSTATION_THREADS: threads },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", (code) => {
      const replay = replayOf(out);
      if (code !== 0 || !replay) return reject(new Error(`replay with VMSTATION_THREADS=${threads} exited ${code}:\n${out.slice(-2000)}`));
      resolve(replay);
    });
  });
}

test("multicore replay", { timeout: 60000000 }, async () => {
  const [single, threaded] = await Promise.all([run("0"), run("auto")]);
  // The scene has to have done what it is there for, or matching proves little
  for (const what of ["flashlight carried", "t-ray on", "picture in picture", "camera static", "edge of space", "door", "light switch", "turf changed", "explosion", "shuttle moved"]) {
    assert.ok(single.happened.includes(what), `the scene's ${what} happened`);
  }
  assert.ok(single.packetCounts.frame > 1000, "frames were sent");
  assert.deepEqual(single.gridErrors, [], "the sight and lighting grids kept up with every change");
  assert.equal(single.pool.threads, 0, "VMSTATION_THREADS=0 has no workers");
  assert.ok(single.pool.jobs > 100, "the game thread ran the lighting jobs");
  // Without this a pool whose workers never started would pass: the game thread takes every job left waiting
  if (threaded.pool.threads) assert.ok(threaded.pool.byWorkers > 0, "the workers did some of the jobs");
  sameRun(threaded, single, "with threads");
  const baseline = process.env.MULTICORE_BASELINE;
  if (baseline) {
    const before = replayOf(fs.readFileSync(baseline, "utf8"));
    assert.ok(before, `${baseline} has a REPLAY line`);
    sameRun(single, before, "against the baseline");
  }
});
