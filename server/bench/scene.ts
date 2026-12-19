// The scene that the tick profiler and the multicore replay test run (docs/MULTICORE-PLAN.md, phase 0): the game
// booted, players on the station walking about, and, with events on, everything that changes what a tile lets
// through or what lights it. It ticks the way Master.start() does: one tick, then back to the event loop.
//
// Nothing of the game is imported at the top of this file. With a seed, Math.random is replaced before the game
// loads, so the whole run, the boot's random ruins and caves included, plays out the same every time.
import { createHash, type Hash } from "node:crypto";
import { pack } from "msgpackr";
import { writeFileSync } from "node:fs";

export interface SceneOptions {
  /** Humans walking about, besides the special viewers that events add */
  players: number;
  /** Ticks measured, after the warm up */
  ticks: number;
  /** Ticks run before measuring (first frames, the JIT) */
  warmup?: number;
  /** Seeds Math.random. Without one the run is random, as on a real server */
  seed?: number;
  /** Doors, lights, a turf change, an explosion, a shuttle and the special viewers */
  events?: boolean;
  /** Hash every packet and the world at checkpoints, for the replay test */
  record?: boolean;
  /**
   * What else is going on, for the profiler. round: the walkers ready up in the lobby and the round starts, with
   * jobs and a game mode. breach: a hole in the hull of a busy room. fire: a room full of burning plasma. hostiles:
   * a hundred space carp let loose on the station
   */
  scenario?: "round" | "breach" | "fire" | "hostiles";
}

export interface SceneResult {
  bootMs: number;
  atoms: number;
  turfs: number;
  levels: number;
  players: number;
  /** Real milliseconds each measured tick took, in order */
  tickMs: number[];
  /** Per subsystem over the measured ticks */
  subsystems: { name: string; wait: number; fires: number; totalMs: number }[];
  /** The ticks over the 50 ms budget, which make the time dilation: how many, by how much in all, and the time each
   *  subsystem took in them */
  over: { ticks: number; ms: number; bySubsystem: Record<string, number> };
  encodeMs: number;
  bytes: number;
  packets: number;
  /** With record: the world's digest at each checkpoint, by name */
  checkpoints: Record<string, string>;
  /** With record: a hash of every packet each player was sent, in order, by player. The stat panel's are apart, without
   *  the lines that show the real world's clock */
  packetHashes: Record<string, string>;
  statHashes: Record<string, string>;
  /** With record: how many packets of each type were sent */
  packetCounts: Record<string, number>;
  /** How many times Math.random was called */
  randomDraws: number;
  /** What the events did, so a scene that quietly stopped exercising something is noticed */
  happened: string[];
  /** With record: the tiles the sight and lighting grids had wrong, checked every 50 ticks (engine/grids.ts) */
  gridErrors: string[];
  /** The worker pool's forks and jobs, and how many of the jobs the workers did */
  pool: { threads: number; forks: number; jobs: number; byWorkers: number; recoveries: number };
}

/** mulberry32: small, fast and good enough to stand in for Math.random */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS = [1, 2, 4, 8];

export async function runScene(opts: SceneOptions): Promise<SceneResult> {
  // Before anything of the game is loaded
  process.env.VMSTATION_ENV = "testing";
  process.env.VMSTATION_MIMIC_PRODUCTION = "false";
  process.env.VMSTATION_NO_AWAY = "1";
  // Time moves on only when the scene ticks, as on a server, and not by the wall clock as in the other tests
  process.env.VMSTATION_TEST_CLOCK = "0";
  let draws = 0;
  const source = opts.seed !== undefined ? seeded(opts.seed) : Math.random;
  // SCENE_TRACE_DRAWS=file: where every draw came from, one line each, to find where two runs part
  const trace: string[] | null = process.env.SCENE_TRACE_DRAWS ? [] : null;
  Math.random = () => {
    draws++;
    if (trace) trace.push(new Error().stack!.split("\n").slice(2, 5).map((l) => l.trim().replace(/^at /, "").replace(/\(.*\/server\//, "(")).join(" < "));
    return source();
  };
  if (trace) process.on("exit", () => writeFileSync(process.env.SCENE_TRACE_DRAWS!, trace.join("\n")));

  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { Player } = await import("../src/net/player");
  const { verifyGrids } = await import("../src/engine/grids");
  const { pool, threadCount } = await import("../src/threads/pool");
  // VMSTATION_THREADS as on a server; none unless it is set, so a run is the game thread's alone
  pool.start(threadCount(process.env.VMSTATION_THREADS ?? "0"));

  const t0 = Date.now();
  await bootGame();
  Master.initAll();
  const bootMs = Date.now() - t0;
  let turfs = 0;
  for (const L of world.levels) for (const t of L.turfs) if (t) turfs++;

  const result: SceneResult = {
    bootMs, atoms: world.atoms.size, turfs, levels: world.levels.length, players: 0,
    tickMs: [], subsystems: [], over: { ticks: 0, ms: 0, bySubsystem: {} }, encodeMs: 0, bytes: 0, packets: 0,
    checkpoints: {}, packetHashes: {}, statHashes: {}, packetCounts: {}, randomDraws: 0, happened: [], gridErrors: [], pool: { threads: 0, forks: 0, jobs: 0, byWorkers: 0, recoveries: 0 },
  };
  const hashes = new Map<string, Hash>();
  const statHashes = new Map<string, Hash>();
  let measuring = false;

  // A connection that packs what it is sent the way the socket would, and keeps nothing
  const connect = (p: any) => {
    p.conn = {
      send(type: string, payload: unknown) {
        const t = performance.now();
        const bytes = pack(payload);
        if (measuring) {
          result.encodeMs += performance.now() - t;
          result.bytes += bytes.length;
          result.packets++;
        }
        if (!opts.record) return;
        if (type === "stat") return recordStat(p.userkey, payload as { lines: [string, string][] }[]);
        result.packetCounts[type] = (result.packetCounts[type] ?? 0) + 1;
        let h = hashes.get(p.userkey);
        if (!h) hashes.set(p.userkey, (h = createHash("sha1")));
        h.update(type).update(bytes);
      },
      leave() {},
    };
  };
  // The stat panel shows the server's clock and the time dilation, which are the real world's and differ from run to
  // run; and as it is sent again whenever its text changes, so does how often it is sent. What is left of it is
  // recorded whenever that changes
  const lastStat = new Map<string, string>();
  const WALL_CLOCK_LINES = new Set(["Server Time", "Time Dilation"]);
  const recordStat = (userkey: string, tabs: { lines: [string, string][] }[]) => {
    const json = JSON.stringify(tabs.map((tab) => ({ ...tab, lines: tab.lines.map(([k, v]) => [k, WALL_CLOCK_LINES.has(k) ? "" : v]) })));
    if (lastStat.get(userkey) === json) return;
    lastStat.set(userkey, json);
    let h = statHashes.get(userkey);
    if (!h) statHashes.set(userkey, (h = createHash("sha1")));
    h.update(json);
  };
  const players: any[] = [];
  const addPlayer = (name: string, mob: any) => {
    const p: any = new Player(name, name, `id_${name}`, null, null);
    connect(p);
    p.inLobby = false;
    world.players.add(p);
    p.setMob(mob);
    players.push(p);
    return p;
  };

  const station = world.level(world.stationZ)!;
  const floors: any[] = [];
  for (const t of station.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) floors.push(t);
  }
  const walkers: any[] = [];
  if (opts.scenario === "round") await startRound();
  else {
    for (let i = 0; i < opts.players; i++) {
      const here = floors[Math.floor((i + 0.5) * (floors.length / opts.players))];
      walkers.push(addPlayer(`walker${i}`, world.spawn<any>("/mob/living/carbon/human", here)));
    }
  }

  /** The walkers ready up with a spread of jobs, and the round starts: they come out of the lobby as the crew */
  async function startRound() {
    const { SSticker } = await import("../src/game/ticker");
    const { JoblessRole } = await import("@vmstation/shared");
    const JOBS = ["Assistant", "Station Engineer", "Medical Doctor", "Security Officer", "Scientist", "Cargo Technician", "Botanist", "Cook", "Janitor", "Chemist", "Atmospheric Technician", "Shaft Miner", "Roboticist", "Bartender", "Detective", "Geneticist", "Clown", "Chaplain"];
    const lobby: any[] = [];
    for (let i = 0; i < opts.players; i++) {
      const p: any = new Player(`walker${i}`, `walker${i}`, `id_walker${i}`, null, null);
      connect(p);
      p.inLobby = true;
      p.ready = true;
      p.prefs.beSpecial = [];
      p.prefs.jobPrefs = { [JOBS[i % JOBS.length]]: "high" };
      p.prefs.joblessRole = JoblessRole.BeOverflow;
      world.players.add(p);
      lobby.push(p);
    }
    await SSticker.setupRound();
    for (const p of lobby) {
      players.push(p);
      if (p.mob && !p.inLobby) walkers.push(p);
    }
    if (SSticker.phase !== "playing") throw new Error(`the round didn't start: ${SSticker.phase}`);
  }

  /** Scripted changes, by tick from the start of the run */
  const events = new Map<number, (() => void)[]>();
  const at = (tick: number, fn: () => void) => events.set(tick, [...(events.get(tick) ?? []), fn]);
  const every = (period: number, fn: () => void) => {
    for (let t = period; t < (opts.warmup ?? 0) + opts.ticks; t += period) at(t, fn);
  };
  const happened = (what: string) => {
    if (!result.happened.includes(what)) result.happened.push(what);
  };
  if (opts.events) await addEvents();
  if (opts.scenario === "breach" || opts.scenario === "fire") await airScenario(opts.scenario);
  if (opts.scenario === "hostiles") {
    for (let i = 0; i < 100; i++) world.spawn("/mob/living/simple_animal/hostile/carp", floors[Math.floor((i + 0.25) * (floors.length / 100))]);
  }

  /** The station's biggest open room: a hole knocked in it, or plasma let into it and lit */
  async function airScenario(kind: "breach" | "fire") {
    const { returnAir, hotspotExpose, SSair } = await import("../src/game/atmos/air");
    const byArea = new Map<any, any[]>();
    for (const t of floors) if (t.area) byArea.set(t.area, [...(byArea.get(t.area) ?? []), t]);
    const [room] = [...byArea.values()].sort((a, b) => b.length - a.length);
    const middle = room[Math.floor(room.length / 2)];
    if (kind === "breach") {
      for (const T of [...world.turfsInRange(middle, 1)]) T.changeTurf("/turf/open/space");
      happened("breach");
    } else {
      for (const T of room) {
        const air = returnAir(T);
        air.set("plasma", (air.get("plasma") ?? 0) + 20);
        SSair.addToActive(T);
      }
      hotspotExpose(middle, 1000, 500);
      happened("fire");
    }
  }

  /** The things in view that a viewer's frame depends on, and the turfs near it */
  async function addEvents() {
    const { explosion } = await import("../src/game/explosion");
    const { SSshuttle } = await import("../src/game/shuttle/emergency");
    const { PictureInPicture } = await import("../src/game/picture_in_picture");
    const near = (t: any, type: string, range: number): any => {
      for (const T of world.turfsInRange(t, range)) {
        if (T.isType(type)) return T;
        for (const c of T.contents) if (c.isType(type)) return c;
      }
      return null;
    };
    const centre = floors[Math.floor(floors.length / 2)];

    // A human with mesons on (sees walls through walls), one with a lit flashlight, one with a t-ray scanner on
    const meson = world.spawn<any>("/mob/living/carbon/human", centre);
    meson.equipToSlot(world.spawn<any>("/obj/item/clothing/glasses/meson", centre), "glasses", true);
    addPlayer("mesons", meson);
    const lamp = world.spawn<any>("/mob/living/carbon/human", floors[Math.floor(floors.length / 3)]);
    const flashlight = world.spawn<any>("/obj/item/flashlight", lamp.loc);
    lamp.putInHands(flashlight);
    flashlight.attackSelf(lamp);
    if (flashlight.on) happened("flashlight carried");
    walkers.push(addPlayer("lamp", lamp));
    const tray = world.spawn<any>("/mob/living/carbon/human", floors[Math.floor(floors.length / 4)]);
    const scanner = world.spawn<any>("/obj/item/t_scanner", tray.loc);
    tray.putInHands(scanner);
    addPlayer("tray", tray);
    scanner.attackSelf(tray);
    if (scanner.on) happened("t-ray on");

    // A ghost walking about, and one at the edge of the station's level looking into the next
    const ghost = world.spawn<any>("/mob/dead/observer", floors[Math.floor(floors.length * 0.6)]);
    walkers.push(addPlayer("ghost", ghost));
    const edge = world.turfAt(10, Math.floor(station.height / 2), world.stationZ);
    if (edge) addPlayer("edge", world.spawn<any>("/mob/dead/observer", edge));

    // The AI, with its eye and the camera static
    const aiCore = near(centre, "/turf/open/floor", 3) ?? centre;
    const ai = world.spawn<any>("/mob/living/silicon/ai", aiCore);
    addPlayer("ai", ai);
    const { game } = await import("../src/game/hooks");
    const { mirageTurf } = await import("../src/game/space_transition");
    at(5, () => {
      if (game.cameraStatic(ai)) happened("camera static");
      const e = edge && [...world.turfsInRange(edge, 7)].some((T: any) => mirageTurf(T.x, T.y, T.z));
      if (e) happened("edge of space");
    });

    // A picture-in-picture window on a walker's screen
    if (walkers[0]) {
      const pic = new PictureInPicture();
      pic.setViewSize(5, 5, false);
      pic.setViewCenter(floors[Math.floor(floors.length * 0.7)]);
      pic.showTo(walkers[0]);
      happened("picture in picture");
    }

    // Doors near the walkers open and close, light switches flip, every so often
    const doors = walkers.map((p) => near(p.mob.getTurf(), "/obj/machinery/door/airlock", 7)).filter(Boolean);
    every(40, () => {
      for (const d of doors) {
        if (d.destroyed) continue;
        void (d.density ? d.open() : d.close());
        happened("door");
      }
    });
    const switches = walkers.map((p) => near(p.mob.getTurf(), "/obj/machinery/light_switch", 7)).filter(Boolean);
    every(60, () => {
      for (const s of switches) {
        if (s.destroyed) continue;
        s.attackHand(walkers[0].mob);
        happened("light switch");
      }
    });

    // A wall knocked down beside the meson viewer, a bomb near a walker, the supply shuttle coming and going
    at(100, () => {
      const wall = near(meson.getTurf(), "/turf/closed/wall", 6);
      if (wall) {
        wall.changeTurf("/turf/open/floor/plating");
        happened("turf changed");
      }
    });
    at(150, () => {
      const T = walkers[walkers.length - 1]?.mob?.getTurf();
      if (T) {
        explosion(T, 1, 2, 3, null, false);
        happened("explosion");
      }
    });
    every(120, () => {
      const M = SSshuttle.getShuttle("supply");
      if (!M) return;
      if (SSshuttle.toggleShuttle("supply", "supply_home", "supply_away", false) === 0) happened("shuttle moved");
    });
  }

  /** The world as the game sees it: every mob's place and health, how many atoms, the time */
  const digest = () => {
    const h = createHash("sha1");
    for (const m of world.mobs) h.update(`${m.id},${m.type},${m.x},${m.y},${m.z},${(m as any).health ?? ""},${m.stat};`);
    h.update(`|${world.atoms.size}|${world.time}|${world.tick}|${draws}`);
    return h.digest("hex").slice(0, 16);
  };
  if (opts.record) result.checkpoints.boot = digest();

  const total = (opts.warmup ?? 0) + opts.ticks;
  // Every tick is followed by a turn of the event loop, as under Master.start(): what a timer resumed (a door's
  // sleep) runs between ticks, not in the middle of the next one
  const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
  for (let i = 0; i < total; i++) {
    if (i === opts.warmup) {
      measuring = true;
      for (const ss of Master.subsystems) {
        ss.totalCostMs = 0;
        ss.fires = 0;
      }
    }
    if (i % 10 === 0) for (const p of walkers) if (p.mob && !p.mob.destroyed) p.mob.heldDir = Math.random() < 0.7 ? DIRS[Math.floor(Math.random() * 4)] : 0;
    for (const fn of events.get(i) ?? []) fn();
    const before = Master.subsystems.map((ss) => ss.totalCostMs);
    const t = performance.now();
    Master.tick();
    const took = performance.now() - t;
    if (measuring) {
      result.tickMs.push(took);
      if (took > 50) {
        result.over.ticks++;
        result.over.ms += took - 50;
        let inSubsystems = 0;
        Master.subsystems.forEach((ss, j) => {
          const d = ss.totalCostMs - before[j];
          if (d <= 0) return;
          inSubsystems += d;
          result.over.bySubsystem[ss.name] = (result.over.bySubsystem[ss.name] ?? 0) + d;
        });
        result.over.bySubsystem["(between subsystems)"] = (result.over.bySubsystem["(between subsystems)"] ?? 0) + took - inSubsystems;
      }
    }
    await yieldToLoop();
    if (opts.record && i % 100 === 99) result.checkpoints[`t${i + 1}`] = digest();
    if (opts.record && i % 50 === 49) result.gridErrors.push(...verifyGrids().map((e) => `tick ${i + 1}: ${e}`));
  }

  result.players = players.length;
  result.subsystems = Master.subsystems.filter((s) => s.fires).map((s) => ({ name: s.name, wait: s.wait, fires: s.fires, totalMs: s.totalCostMs }));
  for (const [k, h] of hashes) result.packetHashes[k] = h.digest("hex").slice(0, 16);
  for (const [k, h] of statHashes) result.statHashes[k] = h.digest("hex").slice(0, 16);
  result.randomDraws = draws;
  result.pool = { threads: pool.threads, ...pool.stats };
  return result;
}
