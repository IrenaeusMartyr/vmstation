// The round event lifecycle (modules/events/_event.dm). A control decides when an event may happen; each time it
// runs it makes a new event, which SSevents processes every two seconds: it starts, announces, ticks and ends when
// its counters say so, then cleans itself up.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { resolvedVars } from "../../engine/typetree";
import { Stat } from "../../engine/mob";
import { notifyGhosts, Observer } from "../mobs/observer";
import { Human } from "../mobs/human";
import type { Mob } from "../../engine/mob";
import type { Player } from "../../net/player";
import { messageAdmins } from "../announce";
import { pollGhostCandidates } from "../ghost_poll";
import { shuffle } from "../util";

/** SSevents wait: 20 deciseconds */
export const EVENT_TICK_MS = 2000;

/** A duration var from the typetree ("20 MINUTES", "30 SECONDS" or deciseconds), in deciseconds */
export function durationDs(v: unknown, fallback = 0): number {
  if (typeof v === "number") return v;
  const raw = (v as { $raw?: unknown } | null)?.$raw;
  if (typeof raw !== "string") return fallback;
  const m = /^\s*([\d.]+)\s*(MINUTES|SECONDS|HOURS)?\s*$/.exec(raw);
  if (!m) return fallback;
  const n = Number(m[1]);
  return m[2] === "MINUTES" ? n * 600 : m[2] === "SECONDS" ? n * 10 : m[2] === "HOURS" ? n * 36000 : n;
}

/** get_active_player_count(alive_check, afk_check, human_check) */
export function getActivePlayerCount(aliveCheck = false, afkCheck = false, humanCheck = false): number {
  let n = 0;
  for (const p of world.players) {
    const M = p.mob;
    if (!M || p.inLobby) continue;
    if (aliveCheck && M.stat !== Stat.Conscious) continue;
    if (afkCheck && p.isAfk()) continue;
    if (humanCheck && !(M instanceof Human)) continue;
    // Ghosts count if they were playing once
    if (M instanceof Observer && M.startedAsObserver) continue;
    n++;
  }
  return n;
}

/** What an event needs from the control that made it */
export interface EventControlInfo {
  name: string;
  /** alert_observers: ghosts and admins hear about this event */
  alertObservers: boolean;
  /** control.occurrences--: an event that never happened doesn't count */
  refund?(): void;
}

/** /datum/round_event. Times are in event ticks (two seconds) */
export class RoundEvent {
  static readonly TYPE: string = "/datum/round_event";
  control: EventControlInfo = { name: "", alertObservers: true };
  processing = true;
  /** When in the lifetime to call start() */
  startWhen = 0;
  /** When in the lifetime to call announce(); -1 never announces */
  announceWhen = 0;
  /** When in the lifetime the event ends */
  endWhen = 0;
  activeFor = 0;
  /** Alive, non-AFK human players when the event started */
  currentPlayers = 0;
  /** Can be faked by the false alarm event */
  fakeable = true;

  /** Reads the event's timing vars, then setup(). Not added to the running events until run() */
  constructor() {
    const v = resolvedVars(this.typePath());
    if (typeof v.startWhen === "number") this.startWhen = v.startWhen;
    if (typeof v.announceWhen === "number") this.announceWhen = v.announceWhen;
    if (typeof v.endWhen === "number") this.endWhen = v.endWhen;
    if (typeof v.fakeable === "boolean") this.fakeable = v.fakeable;
  }

  /** The round_event typepath (each subclass's static TYPE), for the timing vars the original gives it */
  typePath(): string {
    return (this.constructor as unknown as { TYPE: string }).TYPE;
  }

  /** Called once before processing, to randomise the timing */
  setup() {}
  /** Called once, when activeFor reaches startWhen */
  start() {}
  /** Called once, when activeFor reaches announceWhen; fake is true for the false alarm event */
  announce(_fake: boolean) {}
  /** Called every event tick between startWhen and endWhen */
  tick() {}
  /** Called once, when activeFor reaches endWhen */
  end() {}

  /** announce_to_ghosts(): a follow link to something the event made */
  announceToGhosts(atomOfInterest: Atom | null) {
    if (!this.control.alertObservers || !atomOfInterest) return;
    notifyGhosts(`${escapeHtml(this.control.name)} has an object of interest: ${escapeHtml(atomOfInterest.name)}!`, { source: atomOfInterest, action: "orbit", header: "Something's Interesting!" });
  }

  /** process(): one event tick */
  process() {
    if (!this.processing) return;
    const stage = (fn: () => void) => {
      this.processing = false;
      try {
        fn();
      } finally {
        this.processing = true;
      }
    };
    if (this.activeFor === this.startWhen) stage(() => this.start());
    if (this.activeFor === this.announceWhen) stage(() => this.announce(false));
    if (this.startWhen < this.activeFor && this.activeFor < this.endWhen) stage(() => this.tick());
    if (this.activeFor === this.endWhen) stage(() => this.end());
    // Everything is done, let's clean up
    if (this.activeFor >= this.endWhen && this.activeFor >= this.announceWhen && this.activeFor >= this.startWhen) {
      this.processing = false;
      this.kill();
    }
    this.activeFor++;
  }

  /** run(): set up, and join the running events */
  run() {
    this.setup();
    runningEvents.add(this);
    processRunningEvents();
    return this;
  }

  /** kill(): no more processing */
  kill() {
    runningEvents.delete(this);
  }
}

/** The outcomes of a ghost role event's spawn_role() */
export enum SpawnStatus {
  /** The conditions aren't right yet; try again later */
  WaitingForSomething,
  NotEnoughPlayers,
  MapError,
  Successful,
}

/** MAX_SPAWN_ATTEMPT */
const MAX_SPAWN_ATTEMPT = 3;

/** /datum/round_event/ghost_role: polls ghosts and puts the volunteers into something */
export abstract class GhostRole extends RoundEvent {
  static override readonly TYPE: string = "/datum/round_event/ghost_role";
  /** Candidates asked before the ghosts, in priority order */
  priorityCandidates: Player[] = [];
  minimumRequired = 1;
  roleName = "debug rat with cancer";
  spawnedMobs: Mob[] = [];
  status: SpawnStatus | null = null;

  override start() {
    void this.trySpawning();
  }

  /** try_spawning(): the event does not run on until the spawning has been attempted */
  async trySpawning(retry = 0) {
    this.processing = false;
    this.status = await this.spawnRole();
    if (this.status === SpawnStatus.WaitingForSomething) {
      if (retry >= MAX_SPAWN_ATTEMPT) {
        messageAdmins(`${this.roleName} event has exceeded maximum spawn attempts. Aborting and refunding.`);
        this.control.refund?.();
        return;
      }
      // DM's 2^retry is a bitwise XOR
      const waittime = 300 * (2 ^ retry);
      messageAdmins(`The event will not spawn a ${this.roleName} until certain conditions are met. Waiting ${waittime / 10}s and then retrying.`);
      setTimeout(() => void this.trySpawning(retry + 1), waittime * 100);
      return;
    }
    if (this.status === SpawnStatus.MapError) messageAdmins(`${this.roleName} cannot be spawned due to a map error.`);
    else if (this.status === SpawnStatus.NotEnoughPlayers) messageAdmins(`${this.roleName} cannot be spawned due to lack of players signing up.`);
    else if (this.spawnedMobs.length) {
      messageAdmins(`${this.roleName} spawned successfully.`);
      for (const M of this.spawnedMobs) this.announceToGhosts(M);
    } else {
      messageAdmins(`${this.roleName} spawned successfully.`);
      messageAdmins("No mobs found in the `spawned_mobs` list, this is a bug.");
    }
    this.processing = true;
  }

  /** spawn_role(): put the candidates into their bodies */
  protected abstract spawnRole(): Promise<SpawnStatus>;

  /** get_candidates(): the priority candidates first, then the ghosts who volunteered, shuffled */
  protected async getCandidates(jobban: string | null, beSpecial: string | null): Promise<Player[]> {
    const regular = this.priorityCandidates.length < this.minimumRequired ? await pollGhostCandidates(`Do you wish to be considered for the special role of '${this.roleName}'?`, jobban, beSpecial) : [];
    return [...this.priorityCandidates, ...shuffle(regular)];
  }
}

/** SSevents.running */
export const runningEvents = new Set<RoundEvent>();
let processor: ReturnType<typeof setInterval> | null = null;

/** SSevents fire(): every running event is processed each event tick, while there are any */
function processRunningEvents() {
  if (processor) return;
  processor = setInterval(() => {
    for (const E of [...runningEvents]) {
      try {
        E.process();
      } catch (err) {
        console.warn(`round event ${E.typePath()} failed`, err);
        E.kill();
      }
    }
    if (!runningEvents.size && processor) {
      clearInterval(processor);
      processor = null;
    }
  }, EVENT_TICK_MS);
}

/** The timing and stage callbacks of an event that runs without a class of its own */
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

class CallbackEvent extends RoundEvent {
  constructor(private readonly ev: TimedEvent) {
    super();
    this.startWhen = ev.startWhen ?? 0;
    this.announceWhen = ev.announceWhen ?? 0;
    this.endWhen = ev.endWhen ?? 0;
    this.fakeable = false;
  }
  override start() {
    this.ev.start?.();
  }
  override announce() {
    this.ev.announce?.();
  }
  override tick() {
    this.ev.tick?.(this.activeFor);
  }
  override end() {
    this.ev.end?.();
  }
  override process() {
    // endWhen can change while it runs (the portal storm ends once everything's through)
    this.endWhen = this.ev.endWhen ?? 0;
    super.process();
  }
}

/** Run an event from its stage callbacks, processed like any other running event */
export function runTimedEvent(ev: TimedEvent) {
  const E = new CallbackEvent(ev).run();
  E.process();
  return E;
}

/** New rounds start clean */
export function stopTimedEvents() {
  runningEvents.clear();
  if (processor) clearInterval(processor);
  processor = null;
}
