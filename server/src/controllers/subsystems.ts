// The always-on subsystems. Game specific ones (ticker, air, jobs) live in game/
import { Master, ProcessingSubsystem, Subsystem, PROCESS_KILL } from "./master";
import { warn } from "../log";
import { world } from "../engine/world";
import { fireTimers, TICK_LAG } from "../engine/datum";
import { verifyGrids } from "../engine/grids";
import { pool, type PoolJob } from "../threads/pool";

/** SStimer (controllers/subsystem/timer.dm): every tick, the timers due by world.time run */
class TimerSubsystem extends Subsystem {
  override name = "Timer";
  override wait = TICK_LAG;
  override priority = 0;
  override fire() {
    fireTimers(world.time);
  }
}
export const SStimer = Master.add(new TimerSubsystem());

/** Moves mobs while their player holds a direction key. No prediction, server says where you are */
class InputSubsystem extends Subsystem {
  override name = "input";
  override wait = 50;
  override priority = 1;
  override fire() {
    const now = world.time;
    for (const p of world.clients()) {
      const mob = p.mob;
      if (!mob || !mob.heldDir || mob.destroyed) continue;
      // Steps happen on server ticks, so let one through up to half a tick early instead of making it wait
      // a whole extra tick (that made 100ms steps take 150ms and stutter)
      if (now < mob.nextStep - TICK_LAG / 2) continue;
      mob.clientMove(mob.heldDir);
    }
  }
}

class DoAfterSubsystem extends Subsystem {
  override name = "do_after";
  override wait = 50;
  override priority = 2;
  override fire() {
    const now = world.time;
    for (const m of [...world.doAfters]) m.tickDoAfters(now);
  }
}

/** SSthrowing (controllers/subsystem/throwing.dm): every tick, each throw in flight moves on */
class ThrowingSubsystem extends Subsystem {
  override name = "throwing";
  override wait = 50;
  override priority = 25;
  override fire() {
    for (const AM of [...world.flying]) {
      if (AM.destroyed || !AM.throwing) {
        world.flying.delete(AM);
        continue;
      }
      AM.throwing.tick();
    }
  }
}

export const SSinput = Master.add(new InputSubsystem());
export const SSdoAfter = Master.add(new DoAfterSubsystem());
export const SSthrowing = Master.add(new ThrowingSubsystem());
/** A powernet as SSmachines sees it (game/power/power.ts) */
interface MachinesPowernet {
  reset(): void;
}
type ProcessingMachine = { process(seconds: number): unknown; destroyed: boolean; usePower?: number; autoUsePower?(): unknown };

/** SSmachines (controllers/subsystem/machines.dm): every two seconds each powernet resets its power state, then every
 * processing machine processes and is charged its idle or active power draw */
class MachinesSubsystem extends ProcessingSubsystem {
  declare processing: Set<ProcessingMachine>;
  powernets = new Set<MachinesPowernet>();
  /** makepowernets(), registered by the power code */
  makePowernets: () => void = () => {};
  constructor() {
    super("machines", 2000, 40);
  }
  override init() {
    this.makePowernets();
    this.fire();
  }
  override fire() {
    for (const PN of [...this.powernets]) PN.reset();
    const seconds = this.wait / 1000;
    // currentrun[currentrun.len], then len--: the newest machine goes first. On a grid that is short of power this is
    // who gets it, as each machine takes what those before it left
    const currentrun = [...this.processing];
    for (let i = currentrun.length - 1; i >= 0; i--) {
      const thing = currentrun[i];
      if (thing.destroyed) {
        this.processing.delete(thing);
        continue;
      }
      let r: unknown;
      try {
        r = thing.process(seconds);
      } catch (e) {
        warn(`process() threw an error on ${String(thing)}: ${(e as Error).message}`);
        this.processing.delete(thing);
        continue;
      }
      if (r !== PROCESS_KILL) {
        if (thing.usePower) thing.autoUsePower?.();
      } else this.processing.delete(thing);
    }
  }
}
export const SSmachines = Master.add(new MachinesSubsystem());
/** SSobj: process() every two seconds (welders, cigarettes, burning things, smoke) */
export const SSobj = Master.add(new ProcessingSubsystem("objects", 2000, 41));
/** SSprocessing: process() every second (datums that tick on their own, like internal affairs agents) */
export const SSprocessing = Master.add(new ProcessingSubsystem("processing", 1000, 43));
/** Really fast stuff every 0.2s (beams, conveyor belts) */
export const SSfastprocess = Master.add(new ProcessingSubsystem("fastprocess", 200, 42));

/** mobs Life() every 2 seconds */
class MobsSubsystem extends Subsystem {
  override name = "mobs";
  override wait = 2000;
  override priority = 30;
  override fire() {
    for (const m of [...world.mobs]) {
      if (m.destroyed) {
        world.mobs.delete(m);
        continue;
      }
      // Life() does nothing mid-transformation, or out of the world
      if (m.notransform || !m.loc) continue;
      try {
        // IS_IN_STASIS(): the body is held still, only fire keeps burning
        const frozen = m as typeof m & { stasisFrom?: unknown; stasisLife?(s: number): void };
        if (frozen.stasisFrom) frozen.stasisLife?.(2);
        else m.life(2);
      } catch (e) {
        console.warn(`life() threw an error on ${m}: ${(e as Error).stack}`);
      }
    }
  }
}
export const SSmobs = Master.add(new MobsSubsystem());

/** Sends everyone their frame at the end of every tick. Runs LAST */
class NetworkSubsystem extends Subsystem {
  override name = "network";
  override wait = 50;
  override priority = 1000;
  override fire() {
    const clients = world.clients();
    // Each player's lighting, worked out together on the worker pool, before the frames are built one by one
    const jobs: PoolJob[] = [];
    for (const p of clients) {
      const job = p.lightingJob();
      if (job) jobs.push(job);
    }
    pool.run(jobs);
    for (const p of clients) p.flush();
    if (GRID_VERIFY && world.tick % 100 === 0) checkGrids();
  }
}

/**
 * VMSTATION_GRID_VERIFY=1 (build/dev.sh): every five seconds the sight and lighting grids are read afresh from the
 * objects, and a tile that a missed mark left wrong is logged (engine/grids.ts). Part of SSnetwork rather than a
 * subsystem of its own: a subsystem is a datum, and one more would give every atom after it another id
 */
const GRID_VERIFY = process.env.VMSTATION_GRID_VERIFY === "1";
function checkGrids() {
  const wrong = verifyGrids();
  if (wrong.length) warn(`the sight and lighting grids missed ${wrong.length} change${wrong.length === 1 ? "" : "s"}, first: ${wrong.slice(0, 5).join("; ")}`);
}
export const SSnetwork = Master.add(new NetworkSubsystem());

