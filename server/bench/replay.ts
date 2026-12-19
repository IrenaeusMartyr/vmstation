// One run of the replay scene, for test/multicore_replay.test.ts: prints a line "REPLAY <json>" with the hashes of
// everything the players were sent and of the world at checkpoints.
//
//   cd server && SEED=1 npx tsx bench/replay.ts [players] [ticks]
import { runScene } from "./scene";

// The game's runtime viewer catches unhandled errors and carries on, which would leave a broken run waiting for
// ever: an error here ends it
const r = await runScene({
  players: Number(process.argv[2] ?? 8),
  ticks: Number(process.argv[3] ?? 400),
  warmup: 0,
  seed: Number(process.env.SEED ?? 1),
  events: true,
  record: true,
}).catch((e) => {
  console.error(e);
  process.exit(1);
});
const { checkpoints, packetHashes, statHashes, packetCounts, randomDraws, happened, players, gridErrors, pool } = r;
console.log(`REPLAY ${JSON.stringify({ players, checkpoints, packetHashes, statHashes, packetCounts, randomDraws, happened, gridErrors: gridErrors.slice(0, 20), gridErrorCount: gridErrors.length, pool })}`);
process.exit(0);
