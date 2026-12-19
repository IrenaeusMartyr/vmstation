// The tick profiler (docs/MULTICORE-PLAN.md, phase 0): where a tick's time goes with N players on the station.
//
//   cd server && npx tsx bench/tick_profile.ts [players] [ticks]
//
// EVENTS=1 adds the doors, lights, bomb, shuttle and special viewers of the replay scene. SEED=n seeds the run.
// JSON=1 prints the result as JSON instead of a table. SCENARIO=round, breach, fire or hostiles adds what bench/scene.ts
// says of it.
import { runScene } from "./scene";

const players = Number(process.argv[2] ?? 60);
const ticks = Number(process.argv[3] ?? 1200);
// The game's runtime viewer catches unhandled errors and carries on, which would leave a broken run waiting for
// ever: an error here ends it
const r = await runScene({
  players,
  ticks,
  warmup: 200,
  events: process.env.EVENTS === "1",
  scenario: (process.env.SCENARIO || undefined) as "round" | "breach" | "fire" | "hostiles" | undefined,
  seed: process.env.SEED ? Number(process.env.SEED) : undefined,
}).catch((e) => {
  console.error(e);
  process.exit(1);
});

const sorted = [...r.tickMs].sort((a, b) => a - b);
const pct = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
const mean = r.tickMs.reduce((a, b) => a + b, 0) / r.tickMs.length;
// Time dilation as SStime_track works it out: a tick that runs over its 50 ms starts the next one late, and the game
// falls behind the real world by the overrun
const budget = 50;
const dilation = (r.tickMs.reduce((a, c) => a + Math.max(budget, c), 0) / (r.tickMs.length * budget) - 1) * 100;
const rows = [...r.subsystems].sort((a, b) => b.totalMs - a.totalMs);
const sum = rows.reduce((a, s) => a + s.totalMs, 0);

if (process.env.JSON === "1") {
  console.log(JSON.stringify({ players: r.players, ticks, mean, dilation, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: pct(1), subsystems: rows, over: r.over }));
} else {
  console.log(`\nplayers ${r.players}, ticks ${ticks}, boot ${r.bootMs} ms, atoms ${r.atoms}, turfs ${r.turfs}, levels ${r.levels}`);
  console.log(`tick: mean ${mean.toFixed(2)} ms, p50 ${pct(0.5).toFixed(2)}, p95 ${pct(0.95).toFixed(2)}, p99 ${pct(0.99).toFixed(2)}, max ${pct(1).toFixed(2)} (budget 50), time dilation ${dilation.toFixed(1)}%`);
  console.log(`encoding: ${r.encodeMs.toFixed(0)} ms, ${(r.bytes / 1024).toFixed(0)} KiB in ${r.packets} packets`);
  for (const s of rows.slice(0, 20)) {
    console.log(`${s.name.padEnd(18)} wait ${String(s.wait).padStart(5)}  fires ${String(s.fires).padStart(5)}  total ${s.totalMs.toFixed(0).padStart(7)} ms  ${((s.totalMs / sum) * 100).toFixed(1).padStart(5)}%  per fire ${(s.totalMs / s.fires).toFixed(2)} ms`);
  }
  // What the time dilation is made of: the ticks over budget, and what ran in them
  const o = r.over;
  console.log(`\nover budget: ${o.ticks} ticks, ${o.ms.toFixed(0)} ms over in all; time spent in those ticks:`);
  for (const [name, ms] of Object.entries(o.bySubsystem).sort((a, b) => b[1] - a[1]).slice(0, 10)) {
    console.log(`${name.padEnd(20)} ${ms.toFixed(0).padStart(7)} ms  ${(ms / Math.max(1, o.ticks)).toFixed(1).padStart(6)} ms a tick`);
  }
}
process.exit(0);
