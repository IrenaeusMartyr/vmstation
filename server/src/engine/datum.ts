import { isSubtype } from "./typetree";
import { warn } from "../log";

// The mother of all things. Every object in the game is a datum.
// In DM you had /datum. Here you have Datum. Revolutionary stuff

let nextId = 1;

/** The addtimer() flags (__DEFINES/subsystems.dm) */
export enum TimerFlag {
  /** Don't run if a timer with the same callback, arguments and wait is already pending */
  Unique = 1 << 0,
  /** With Unique: replace the pending timer instead */
  Override = 1 << 1,
  /** Real time rather than game time */
  ClientTime = 1 << 2,
  /** Returns an id that deltimer() can stop */
  Stoppable = 1 << 3,
  /** With Unique: the wait is left out of the comparison */
  NoHashWait = 1 << 4,
  /** Runs again every wait until deleted */
  Loop = 1 << 5,
}

/** A stoppable timer's id */
export type TimerId = string;

/** world.tick_lag, in deciseconds: no timer waits less than a tick */
export const TICK_LAG = 0.5;

/** /datum/timedevent */
class TimedEvent {
  id: TimerId | null = null;
  /** A client time timer's real time handle */
  handle: NodeJS.Timeout | null = null;
  /** world.time it runs at; for a client time timer, the real time in milliseconds */
  timeToRun = 0;
  /** Its place among the timers due on the same tick: the order they were made in */
  order = 0;
  spent = false;
  constructor(readonly owner: Datum, readonly callback: () => void, readonly wait: number, readonly flags: number, public hash: string | null) {}
}

/** SStimer's bookkeeping: unique hashes and the stoppable ids */
const timerHashes = new Map<string, TimedEvent>();
const timerIds = new Map<TimerId, TimedEvent>();
let nextTimerId = 1;
let nextOrder = 0;

/** world.time, which the world hands us (it imports this module, so we can't import it) */
let gameTime: () => number = () => 0;
export function setTimerClock(now: () => number) {
  gameTime = now;
}

/** SStimer's buckets: the game time timers, soonest first, and in the order they were made within a tick */
const queue: TimedEvent[] = [];
const sooner = (a: TimedEvent, b: TimedEvent) => a.timeToRun < b.timeToRun || (a.timeToRun === b.timeToRun && a.order < b.order);
function enqueue(timer: TimedEvent) {
  queue.push(timer);
  let i = queue.length - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (!sooner(queue[i], queue[parent])) break;
    [queue[i], queue[parent]] = [queue[parent], queue[i]];
    i = parent;
  }
}
function dequeue(): TimedEvent | undefined {
  const top = queue[0];
  const last = queue.pop();
  if (queue.length && last) {
    queue[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let best = i;
      if (l < queue.length && sooner(queue[l], queue[best])) best = l;
      if (r < queue.length && sooner(queue[r], queue[best])) best = r;
      if (best === i) break;
      [queue[i], queue[best]] = [queue[best], queue[i]];
      i = best;
    }
  }
  return top;
}

function deleteTimer(timer: TimedEvent) {
  if (timer.handle) clearTimeout(timer.handle);
  timer.handle = null;
  timer.spent = true;
  if (timer.flags & TimerFlag.Unique && timer.hash && timerHashes.get(timer.hash) === timer) timerHashes.delete(timer.hash);
  if (timer.id) timerIds.delete(timer.id);
  timer.owner.forgetTimer(timer);
}

/** bucketJoin(): a timer is due wait deciseconds of game time from now. Client time timers count real time */
function scheduleTimer(timer: TimedEvent) {
  if (timer.flags & TimerFlag.ClientTime) {
    timer.timeToRun = Date.now() + timer.wait * 100;
    timer.handle = setTimeout(() => {
      timer.handle = null;
      runTimer(timer);
    }, timer.wait * 100);
    return;
  }
  timer.timeToRun = gameTime() + timer.wait;
  timer.order = nextOrder++;
  enqueue(timer);
}

/** A due timer's callback, then it is deleted, or a looping one waits again from now */
function runTimer(timer: TimedEvent) {
  if (timer.spent) return;
  if (timer.owner.destroyed) return deleteTimer(timer);
  try {
    timer.callback();
  } catch (e) {
    warn(`timer on ${timer.owner} threw an error: ${(e as Error).stack}`);
  }
  if (timer.spent) return;
  if (timer.flags & TimerFlag.Loop) scheduleTimer(timer);
  else deleteTimer(timer);
}

/** SStimer's fire(): every timer due by now runs, soonest first */
export function fireTimers(now: number) {
  const due: TimedEvent[] = [];
  while (queue.length && queue[0].timeToRun <= now) {
    const timer = dequeue()!;
    if (!timer.spent) due.push(timer);
  }
  for (const timer of due) runTimer(timer);
}

/**
 * sleep(): resume after this many deciseconds of game time. Like the original's, a wait of 0 or less only lets
 * whatever else is running go first
 */
export function sleep(deciseconds: number): Promise<void> {
  if (!(deciseconds > 0)) return new Promise((resolve) => setImmediate(resolve));
  return new Promise((resolve) => globalProc.addTimer(resolve, deciseconds));
}

/** deltimer(): stop a stoppable timer; false if it had already run or there was none */
export function deltimer(id: TimerId | null | undefined): boolean {
  if (!id) return false;
  const timer = timerIds.get(id);
  if (!timer || timer.spent) return false;
  deleteTimer(timer);
  return true;
}

/** timeleft(): deciseconds until a stoppable timer runs, or null */
export function timeleft(id: TimerId | null | undefined): number | null {
  const timer = id ? timerIds.get(id) : undefined;
  if (!timer || timer.spent) return null;
  if (timer.flags & TimerFlag.ClientTime) return Math.max(0, (timer.timeToRun - Date.now()) / 100);
  return Math.max(0, timer.timeToRun - gameTime());
}

export class Datum {
  /** Unique id, also used over the network to refer to atoms */
  readonly id = nextId++;
  /** The original type path, like "/obj/item/toy/waterballoon". used for istype checks and map data */
  type = "/datum";
  /** true once qdel'd. if you're holding a ref to something and this is true, LET GO */
  destroyed = false;
  /** active_timers: the timers whose callbacks belong to us, deleted with us */
  private readonly activeTimers = new Set<TimedEvent>();

  /** Called right after spawning + vars applied. Like Initialize() in tg */
  initialize(): void {}

  /** Clean up refs here. Call super.destroy() at the end please */
  destroy(): void {
    for (const t of [...this.activeTimers]) deleteTimer(t);
  }

  /** Queue delete. Don't reuse the object after this */
  qdel() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.destroy();
  }

  /**
   * addtimer(): run `fn` on us after `deciseconds` (at least a tick), unless we're deleted first. A Unique timer needs a
   * `key` naming the proc and its arguments, which stands in for the original's callback hash. Returns the id of a
   * Stoppable timer (the pending one's, when a Unique timer is already waiting), otherwise null
   */
  addTimer(fn: () => void, deciseconds: number, flags = 0, key: string | null = null): TimerId | null {
    const wait = Math.max(Math.ceil(deciseconds / TICK_LAG) * TICK_LAG, TICK_LAG);
    let hash: string | null = null;
    if (flags & TimerFlag.Unique) {
      if (key === null) throw new Error(`addTimer: a unique timer on ${this} needs a key`);
      hash = [this.id, key, flags & TimerFlag.NoHashWait ? "" : wait, flags & TimerFlag.ClientTime].join("|");
      const pending = timerHashes.get(hash);
      if (pending && !pending.spent) {
        if (!(flags & TimerFlag.Override)) return pending.flags & TimerFlag.Stoppable ? pending.id : null;
        deleteTimer(pending);
      }
    }
    const timer = new TimedEvent(this, () => {
      if (!this.destroyed) fn();
    }, wait, flags, hash);
    if (hash) timerHashes.set(hash, timer);
    if (flags & TimerFlag.Stoppable) {
      timer.id = String(nextTimerId++);
      timerIds.set(timer.id, timer);
    }
    this.activeTimers.add(timer);
    scheduleTimer(timer);
    return timer.id;
  }

  /** Our part of /datum/timedevent/Destroy() */
  forgetTimer(timer: TimedEvent) {
    this.activeTimers.delete(timer);
  }

  /** istype(). Checks the original type path tree so map types work too */
  isType(base: string): boolean {
    return this.type === base || isSubtype(this.type, base);
  }

  toString() {
    return `${this.type}#${this.id}`;
  }
}

/** GLOBAL_PROC: the owner of timers that belong to no datum, so nothing's deletion stops them */
export const globalProc = new Datum();
