// The original /datum/round_event lifecycle (modules/events/_event.dm). SSevents processes running events every two
// seconds; on each tick the event starts, announces, ticks and ends when its counters say so, then cleans itself up.
// Events that only need a one-shot run() don't use this.

/** SSevents wait: 20 deciseconds */
export const EVENT_TICK_MS = 2000;

export interface TimedEvent {
  /** activeFor values (in event ticks) for each stage. All default to 0 */
  startWhen?: number;
  announceWhen?: number;
  endWhen?: number;
  start?(): void;
  announce?(): void;
  tick?(activeFor: number): void;
  end?(): void;
}

const running = new Set<{ ev: TimedEvent; timer: ReturnType<typeof setInterval> }>();

/** Run a round event the way SSevents does: process() every event tick until kill() */
export function runTimedEvent(ev: TimedEvent) {
  const startWhen = ev.startWhen ?? 0, announceWhen = ev.announceWhen ?? 0;
  // endWhen can change while it runs (the portal storm ends once everything's through)
  const endWhenNow = () => ev.endWhen ?? 0;
  let activeFor = 0;
  const entry = { ev, timer: null as unknown as ReturnType<typeof setInterval> };
  const process = () => {
    try {
      if (activeFor === startWhen) ev.start?.();
      if (activeFor === announceWhen) ev.announce?.();
      if (startWhen < activeFor && activeFor < endWhenNow()) ev.tick?.(activeFor);
      if (activeFor === endWhenNow()) ev.end?.();
    } catch (err) {
      console.warn("round event failed", err);
    }
    // Everything is done, let's clean up
    if (activeFor >= endWhenNow() && activeFor >= announceWhen && activeFor >= startWhen) {
      clearInterval(entry.timer);
      running.delete(entry);
    }
    activeFor++;
  };
  entry.timer = setInterval(process, EVENT_TICK_MS);
  running.add(entry);
  process();
}

/** New rounds start clean */
export function stopTimedEvents() {
  for (const r of running) clearInterval(r.timer);
  running.clear();
}
