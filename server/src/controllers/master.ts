// The Master Controller. Modelled on the /tg/ MC, in a simpler form.
// Every tick (50ms, 20fps like the original world.fps) we run the subsystems that are due.
// Each subsystem has a `wait` in deciseconds. SSmobs runs every 2s, SSinput every tick, etc
import { Datum } from "../engine/datum";
import { world } from "../engine/world";
import { info, warn } from "../log";
import { settings } from "../config";

/** /datum/controller/subsystem */
export abstract class Subsystem extends Datum {
  abstract name: string;
  /** Deciseconds between fires. 0.5 = every tick */
  wait = 1;
  /** Lower runs first */
  priority = 50;
  nextFire = 0;
  /** How long the last fire took, for the debug panel */
  lastCostMs = 0;
  totalCostMs = 0;
  fires = 0;
  /** Set false to pause it (admins can do this) */
  canFire = true;
  initialized = false;

  init(): void {}
  abstract fire(): void;

  stat() {
    return `${this.lastCostMs.toFixed(1)}ms (avg ${(this.totalCostMs / Math.max(1, this.fires)).toFixed(2)}ms)`;
  }
}

class MasterController {
  subsystems: Subsystem[] = [];
  private timer: NodeJS.Timeout | null = null;
  tickMs = 50;
  /** How bad is lag right now. 0-100 */
  tickUsage = 0;
  running = false;
  /** Whether the world is waiting for someone (an empty lobby): then nothing fires and no time passes */
  idle: () => boolean = () => false;

  add<T extends Subsystem>(ss: T): T {
    this.subsystems.push(ss);
    this.subsystems.sort((a, b) => a.priority - b.priority);
    return ss;
  }

  get<T extends Subsystem>(name: string): T | undefined {
    return this.subsystems.find((s) => s.name === name) as T | undefined;
  }

  /**
   * Subsystems whose init_order comes before SSatoms (30): here the maps' atoms initialize as they load, so these
   * initialize before the maps do, and initAll() leaves them be
   */
  initBeforeAtoms(...subsystems: Subsystem[]) {
    for (const ss of subsystems) {
      ss.init();
      ss.initialized = true;
    }
  }

  initAll() {
    for (const ss of this.subsystems) {
      if (ss.initialized) continue;
      const t = Date.now();
      try {
        ss.init();
        ss.initialized = true;
      } catch (e) {
        warn(`subsystem ${ss.name} failed to init: ${(e as Error).stack}`);
      }
      info(`initialized ${ss.name} in ${Date.now() - t}ms`);
    }
  }

  start() {
    this.tickMs = Math.round(1000 / (settings.server.tickRate || 20));
    this.running = true;
    const loop = () => {
      const started = Date.now();
      if (!this.idle()) this.tick();
      const cost = Date.now() - started;
      this.tickUsage = Math.round((cost / this.tickMs) * 100);
      if (this.running) this.timer = setTimeout(loop, Math.max(1, this.tickMs - cost));
    };
    this.timer = setTimeout(loop, this.tickMs);
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }

  tick() {
    world.tick++;
    world.time += this.tickMs / 100;
    for (const ss of this.subsystems) {
      if (!ss.canFire || !ss.initialized) continue;
      if (world.time < ss.nextFire) continue;
      ss.nextFire = world.time + ss.wait;
      const t = performance.now();
      try {
        ss.fire();
      } catch (e) {
        // One busted subsystem shouldn't take the whole server down. Log it and keep going
        warn(`subsystem ${ss.name} threw an error: ${(e as Error).stack}`);
        runtimeHook?.(e);
      }
      ss.lastCostMs = performance.now() - t;
      ss.totalCostMs += ss.lastCostMs;
      ss.fires++;
    }
  }
}

export const Master = new MasterController();

/** world/Error(), set by the runtime viewer */
let runtimeHook: ((e: unknown) => void) | null = null;
export function setRuntimeHook(fn: (e: unknown) => void) {
  runtimeHook = fn;
}

/** a simple list-processing subsystem: everything in `processing` gets process(seconds) called */
export class ProcessingSubsystem extends Subsystem {
  override name: string;
  processing = new Set<{ process(seconds: number): unknown; destroyed: boolean }>();
  constructor(name: string, wait: number, priority = 50) {
    super();
    this.name = name;
    this.wait = wait;
    this.priority = priority;
  }
  override fire() {
    const secs = this.wait / 10;
    for (const thing of this.processing) {
      if (thing.destroyed) {
        this.processing.delete(thing);
        continue;
      }
      try {
        if (thing.process(secs) === PROCESS_KILL) this.processing.delete(thing);
      } catch (e) {
        warn(`process() threw an error on ${String(thing)}: ${(e as Error).message}`);
        runtimeHook?.(e);
        this.processing.delete(thing); // Don't spam the same error 20 times a second
      }
    }
  }
}

export const PROCESS_KILL = "PROCESS_KILL";
