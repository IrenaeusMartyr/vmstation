// The worker pool (docs/MULTICORE-PLAN.md, phase 2). The game runs on one thread, in the order it always has; the
// pool only takes work that depends on nothing but its input and returns numbers: a kernel (engine/kernels/) run over
// typed arrays. The same kernels run here when there are no workers, so VMSTATION_THREADS=0 is the same code.
//
// No messages pass on the hot path. The jobs' inputs and outputs live in one shared arena; a control array holds
// the fork's epoch, the job count and how many are done, and each job has a status word. The game thread writes
// the jobs, raises the epoch and wakes the workers; everyone, the game thread included, claims jobs by
// compare-and-swap on their status, so no job is done twice and a worker that wakes late can only take a job of
// the fork that is open. The game thread then blocks until all are done. It never yields to the event loop
// mid-tick, so nothing of the game can run while the workers work.
import { Worker, MessageChannel, type MessagePort } from "node:worker_threads";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { warn, info } from "../log";
import { runJob, arenaViews, CTRL, STATUS, TABLE_WORDS, type ArenaViews, type JobKind } from "./jobs";


/** VMSTATION_THREADS: how many workers. auto is a core less than the machine has, and none below three cores */
export function threadCount(setting = process.env.VMSTATION_THREADS ?? "auto"): number {
  if (setting === "auto") {
    const cores = os.availableParallelism();
    return cores >= 3 ? cores - 1 : 0;
  }
  const n = Math.floor(Number(setting));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** A job handed to the pool */
export interface PoolJob {
  kind: JobKind;
  /** Bytes it needs in the arena, inputs and outputs together */
  bytes: number;
  /** Writes the inputs at `at` */
  write(views: ArenaViews, at: number): void;
  /** Reads the outputs back, after the join */
  read(views: ArenaViews, at: number): void;
}

/** The buffers a set of workers shares with the game thread */
interface Shared {
  ctrl: Int32Array;
  /** Per job: its kind, its offset in the arena, its status */
  table: Int32Array;
  arena: ArenaViews;
}

const newShared = (jobs = 64, bytes = 1 << 20): Shared => ({
  ctrl: new Int32Array(new SharedArrayBuffer(4 * CTRL.Size)),
  table: new Int32Array(new SharedArrayBuffer(4 * TABLE_WORDS * jobs)),
  arena: arenaViews(new SharedArrayBuffer(bytes)),
});

class Pool {
  /** Forks run, jobs run, how many of those the workers did rather than the game thread, and how often a stuck
   *  worker had the game thread finish the fork */
  readonly stats = { forks: 0, jobs: 0, byWorkers: 0, recoveries: 0 };
  /** How long the game thread waits for the workers before it does what is left itself */
  joinTimeoutMs = 2000;
  private workers: { worker: Worker; port: MessagePort }[] = [];
  private shared = newShared();
  private size = 0;

  /** Start this many workers (none: every job runs on the game thread) */
  start(count: number) {
    this.stop();
    this.size = count;
    for (let i = 0; i < count; i++) this.spawn();
    if (count) info(`worker pool: ${count} worker${count === 1 ? "" : "s"}`);
  }

  get threads() {
    return this.workers.length;
  }

  private spawn() {
    const { port1, port2 } = new MessageChannel();
    const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), "worker.mjs");
    const { ctrl, table, arena } = this.shared;
    const worker = new Worker(entry, {
      workerData: { ctrl: ctrl.buffer, table: table.buffer, arena: arena.u8.buffer, port: port2 },
      transferList: [port2],
    });
    worker.unref();
    port1.unref();
    worker.on("error", (e) => warn(`a worker failed: ${(e as Error).stack ?? e}`));
    this.workers.push({ worker, port: port1 });
  }

  /** The workers are told to stop and let go; the next ones get buffers of their own */
  stop() {
    const { ctrl } = this.shared;
    Atomics.store(ctrl, CTRL.Shutdown, 1);
    Atomics.add(ctrl, CTRL.Epoch, 1);
    Atomics.notify(ctrl, CTRL.Epoch);
    for (const { worker } of this.workers) void worker.terminate();
    this.workers = [];
    this.shared = newShared(this.shared.table.length / TABLE_WORDS, this.shared.arena.u8.length);
  }

  /** Bigger buffers, if the fork needs them. They reach the workers before the generation that names them */
  private fit(jobs: number, bytes: number) {
    const s = this.shared;
    const tableTooSmall = s.table.length < jobs * TABLE_WORDS;
    const arenaTooSmall = s.arena.u8.length < bytes;
    if (!tableTooSmall && !arenaTooSmall) return;
    if (tableTooSmall) s.table = new Int32Array(new SharedArrayBuffer(4 * TABLE_WORDS * Math.max(jobs, (s.table.length / TABLE_WORDS) * 2)));
    if (arenaTooSmall) s.arena = arenaViews(new SharedArrayBuffer(Math.max(bytes, s.arena.u8.length * 2)));
    const generation = Atomics.load(s.ctrl, CTRL.Generation) + 1;
    for (const { port } of this.workers) port.postMessage({ generation, table: s.table.buffer, arena: s.arena.u8.buffer });
    Atomics.store(s.ctrl, CTRL.Generation, generation);
  }

  /** Run every job, on the workers and this thread, and read back what they worked out */
  run(jobs: PoolJob[]) {
    const n = jobs.length;
    if (!n) return;
    const offsets: number[] = [];
    let bytes = 0;
    for (const job of jobs) {
      offsets.push(bytes);
      bytes += (job.bytes + 7) & ~7;
    }
    this.fit(n, bytes);
    this.stats.forks++;
    this.stats.jobs += n;
    const { ctrl, table, arena } = this.shared;
    // Done is zeroed before any job can be claimed: a worker that wakes late may take one of these as soon as its
    // status says waiting, and what it finishes must count
    Atomics.store(ctrl, CTRL.Done, 0);
    Atomics.store(ctrl, CTRL.Count, n);
    for (let i = 0; i < n; i++) {
      jobs[i].write(arena, offsets[i]);
      table[i * TABLE_WORDS] = jobs[i].kind;
      table[i * TABLE_WORDS + 1] = offsets[i];
      Atomics.store(table, i * TABLE_WORDS + 2, STATUS.Waiting);
    }
    let restart = false;
    if (!this.workers.length) {
      // No workers: the same kernels, one after another, on this thread
      for (let i = 0; i < n; i++) runJob(table[i * TABLE_WORDS] as JobKind, arena, offsets[i]);
    } else {
      Atomics.add(ctrl, CTRL.Epoch, 1);
      Atomics.notify(ctrl, CTRL.Epoch);
      // This thread works too
      let mine = 0;
      for (let i = 0; i < n; i++) {
        if (Atomics.compareExchange(table, i * TABLE_WORDS + 2, STATUS.Waiting, STATUS.Claimed) !== STATUS.Waiting) continue;
        runJob(table[i * TABLE_WORDS] as JobKind, arena, offsets[i]);
        Atomics.store(table, i * TABLE_WORDS + 2, STATUS.Done);
        Atomics.add(ctrl, CTRL.Done, 1);
        mine++;
      }
      this.stats.byWorkers += n - mine;
      const deadline = performance.now() + this.joinTimeoutMs;
      for (;;) {
        const done = Atomics.load(ctrl, CTRL.Done);
        if (done >= n) break;
        const left = deadline - performance.now();
        if (left <= 0) {
          // A worker is stuck: what it hasn't finished is done here. A kernel's answer depends only on its input, so
          // a job done twice comes out the same both times
          warn(`a worker didn't finish within ${this.joinTimeoutMs} ms: the game thread does the rest, and the workers start again`);
          for (let i = 0; i < n; i++) if (Atomics.load(table, i * TABLE_WORDS + 2) !== STATUS.Done) runJob(table[i * TABLE_WORDS] as JobKind, arena, offsets[i]);
          restart = true;
          this.stats.recoveries++;
          break;
        }
        Atomics.wait(ctrl, CTRL.Done, done, left);
      }
    }
    for (let i = 0; i < n; i++) jobs[i].read(arena, offsets[i]);
    // New workers with new buffers: the stuck one keeps the old, and has nothing left that anyone reads
    if (restart) this.start(this.size);
  }
}

export const pool = new Pool();
