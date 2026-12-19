// A worker of the pool (threads/pool.ts): sleeps until a fork, takes jobs until none are left, sleeps again. It holds
// no game objects and loads nothing of the game, only the jobs and their kernels.
import { workerData, receiveMessageOnPort, type MessagePort } from "node:worker_threads";
import { arenaViews, runJob, CTRL, STATUS, TABLE_WORDS, type JobKind } from "./jobs";

const data = workerData as { ctrl: SharedArrayBuffer; table: SharedArrayBuffer; arena: SharedArrayBuffer; port: MessagePort };
const ctrl = new Int32Array(data.ctrl);
let table = new Int32Array(data.table);
let arena = arenaViews(data.arena);
let generation = 0;

/** The table and arena the game thread replaced, from the port: they were sent before the generation was raised */
function catchUp() {
  for (;;) {
    const want = Atomics.load(ctrl, CTRL.Generation);
    if (want === generation) return;
    const got = receiveMessageOnPort(data.port);
    if (!got) continue;
    const m = got.message as { generation: number; table: SharedArrayBuffer; arena: SharedArrayBuffer };
    table = new Int32Array(m.table);
    arena = arenaViews(m.arena);
    generation = m.generation;
  }
}

let epoch = Atomics.load(ctrl, CTRL.Epoch);
for (;;) {
  Atomics.wait(ctrl, CTRL.Epoch, epoch);
  epoch = Atomics.load(ctrl, CTRL.Epoch);
  if (Atomics.load(ctrl, CTRL.Shutdown)) break;
  catchUp();
  const count = Atomics.load(ctrl, CTRL.Count);
  for (let i = 0; i < count; i++) {
    const status = i * TABLE_WORDS + 2;
    if (Atomics.compareExchange(table, status, STATUS.Waiting, STATUS.Claimed) !== STATUS.Waiting) continue;
    runJob(table[i * TABLE_WORDS] as JobKind, arena, table[i * TABLE_WORDS + 1]);
    Atomics.store(table, status, STATUS.Done);
    Atomics.add(ctrl, CTRL.Done, 1);
    Atomics.notify(ctrl, CTRL.Done);
  }
}
