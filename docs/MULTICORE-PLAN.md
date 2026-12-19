# Multicore plan

How to make the server use more than one CPU core without changing what happens in a round. Written
2026-12-19 from measurements of the current code.

**Status:** phase 0 is done (2026-12-19). Phase 1 is next.

## Contents

1. [Summary](#summary)
2. [What "the same gameplay" means](#what-the-same-gameplay-means)
3. [Measurements](#measurements)
4. [Design](#design)
5. [The phases](#the-phases)
6. [What is not planned](#what-is-not-planned)
7. [Risks](#risks)
8. [Settings](#settings)
9. [Open questions](#open-questions)

## Summary

The server runs on one core. With 60 players moving about, one tick costs about 139 ms against a budget of
50 ms, so the game runs at roughly a third of its speed. 90% of that time is `SSnetwork` building each player's
view: lighting, line of sight and the list of atoms to send. None of that work changes the game. It only reads
the world. That is the work this plan moves to other cores.

The game itself stays on one thread, in the order it runs today. It has to: the code is a port of a
single-threaded game, and the order things happen in is the gameplay.

The plan, in order:

| phase | what | cores | why |
|---|---|---|---|
| 0 | A profiler and a replay test (done) | one | Proves every later phase changes nothing |
| 1 | Sight and lighting data kept in shared grids, updated only when a tile changes | one | The data the workers read. Also the largest single saving, on its own |
| 2 | A worker pool. Line of sight and lighting for every player computed in parallel | many | 58% of the tick at 60 players |
| 3 | The same grids and pool for what NPCs and bots see | many | Cuts a stall of over 300 ms that comes every two seconds |
| 4 | The scan for which atoms each player sees, on the workers | many | Most of the remaining 31% |
| 5 | Sockets and web pages on their own thread | many | Only if measurements after phase 4 ask for it |

Each phase ends with the measurements run again. The work stops when the target is met: 60 players with time
dilation under 3%, on a four-core machine.

## What "the same gameplay" means

Three rules. Every phase is held to them.

1. **Game code runs on one thread, in today's order.** Subsystems, input handlers, timers, everything a
   `sleep()` resumes and every database callback run where and when they do now. The code has 3,938 calls to
   `prob()`, `rand()` and `pick()` and 175 more to `Math.random()`, all drawing from one stream. Run two mobs'
   `life()` at the same time and the draws change hands, and the round goes differently. Subsystems also read
   what earlier subsystems wrote in the same tick.
2. **Workers only compute answers that depend on nothing but their input.** A worker is given numbers (a grid,
   an eye position, a range) and returns numbers (a mask of visible tiles). It never touches a game object, and
   it could not if it tried: JavaScript threads share typed arrays and nothing else. The same input gives the
   same output whichever worker computes it, and however many workers there are.
3. **The game thread never yields in the middle of a tick.** While it waits for workers it blocks. If it
   returned to the event loop, a player's input or a resumed `sleep()` could run halfway through a tick, which
   cannot happen today.

One thing does change, and it is the point: a tick takes less real time. Game time is counted in ticks
(`world.time` moves on by a fixed amount each tick), so a tick that takes 139 ms today still counts as 50 ms of
game time, and the round slows down. With the tick back under 50 ms the same round plays at its intended speed.

Rule 1 is checked by test, not by trust. With `Math.random` replaced by a seeded generator, this codebase
already replays exactly: two runs from the same seed, booting four maps with random ruins and caves and then
running 500 ticks with 15 players, gave the same world state and the same bytes in every packet (the stat
panel's packets were left out of the comparison and are not yet checked). Phase 0 turns that into a test which
compares a run with workers against a run without.

## Measurements

Taken on an 8-core development machine with Node 20.15.1 (the project asks for 26; run them again there).
BoxStation, CentCom, Lavaland and deep space: about 355,000 atoms, 300,100 turfs, 5 levels. The round had not
started, so the station was quiet. The players were humans spread over the station's floors, walking 70% of the
time and changing direction twice a second. 1,200 ticks were measured after 200 to warm up.

### Cost of a tick

| players | mean | p50 | p95 | p99 | `network` share |
|---|---|---|---|---|---|
| 0 | 8.3 ms | 0.05 ms | 3.9 ms | 369 ms | none |
| 20 | 50.7 ms | 43.6 ms | 71.5 ms | 251 ms | 85.7% |
| 40 | 93.3 ms | 72.6 ms | 165 ms | 336 ms | 90.2% |
| 60 | 139.0 ms | 101.7 ms | 317 ms | 600 ms | 90.4% |

The budget is 50 ms. A player costs about 2.1 ms per tick, so the server keeps up with about 20 moving players
today.

### Where the time goes at 60 players

By subsystem:

| subsystem | fires every | cost per fire | share of all time |
|---|---|---|---|
| `network` | tick | 125.5 ms | 90.4% |
| `npcpool` | 2 s | 287 ms | 5.2% |
| `input` | tick | 3.6 ms | 2.6% |
| `machines` | 2 s | 40.8 ms | 0.7% |
| `mobs` | 2 s | 17.5 ms | 0.3% |
| `Timer` | tick | 0.4 ms | 0.3% |
| `air` | 0.5 s | 3.9 ms | 0.3% |

Inside the tick, from a CPU profile:

| part | share of the tick | what it is |
|---|---|---|
| `Player.lightingAround` | 48.4% | Scans a 33 x 33 block of turfs and their contents for opacity and light sources, then traces a line from each light to each lit tile. For every player, every tick |
| `World.visibleMask` | 12.2% | Line of sight: 9.4% for the players' views and 2.8% for NPCs and bots. `Turf.blocksVision` walks the tile's contents each time it is asked |
| the rest of `Player.buildFrame` | about 31% | Walks the 225 tiles in view and their contents, and compares each atom with what the player was last sent |
| msgpack encoding | 1.7% | |
| NPC and bot AI | about 3% | Nearly all of it is the 2.8% of line of sight counted above: `world.inView()` computes a whole mask for each thing it checks |

### What the numbers say

* **The view pipeline is the problem, and it only reads.** It is 90% of the time and changes nothing in the
  game. It is also done separately for each player, so it splits across cores cleanly.
* **Most of it is repeated work.** The lighting block is rebuilt from the object graph for every player on
  every tick, whether or not anything in it changed.
* **There is a stall every two seconds with nobody on.** `npcpool`, `machines` and `mobs` all wait 20
  deciseconds, so they fire in the same tick: 259 + 41 + 10 ms on average at 0 players, and 369 ms at the p99.
* **Atmospherics costs almost nothing on a quiet station**: 0.3%. A breach or a plasma fire was not measured.
* **Booting is not a multicore problem.** It takes 40 to 45 s, and 76% of that is constructing atoms, which are
  game objects and have to be made on the game thread.

## Design

```
game thread (the one that exists today)
  tick:
    Timer, input, do_after, ... air, mobs, npcpool, machines, ...     unchanged, same order
    network (last):
      1. publish   write the tiles that changed this tick into the shared grids
      2. fork      hand one job per player to the pool
      3. join      take jobs itself, then block until all are done
      4. send      build each packet in player order, as today

worker threads (cores - 1 of them)
  block until a fork, take jobs, compute, write results, block again
  they hold no game objects and import no game code

shared memory
  per level: sightOpaque, lightOpaque, fullbright, the lights on each tile
  per job:   the input (eye, range, sight flags) and a slot for the result
```

**Threads, not processes.** `worker_threads` inside the one Node process. There is still one service, one
console, one log, and `build/run.sh` starts it the same way.

**Shared grids.** One typed array per level per property, backed by a `SharedArrayBuffer`. The game thread
writes them; workers read them. They are written only at a publish point, never while a fork is open, so a
worker never reads a half-written tile. Game code does not write the grids directly. It marks a tile dirty, and
the publish step rescans that one tile with the same code that scans it today.

**Kernels.** A kernel is a function over typed arrays: `viewMask`, the lighting trace, the atom scan. Kernels
live in their own folder and import nothing outside it. The same kernel runs on a worker and on the game
thread, so "threads off" is the same code run in a loop, not a second implementation.

**Fork and join without messages.** While the game thread is blocked it cannot receive `postMessage`, so the
hot path uses none. A control array holds an epoch, the job count, the next job to claim and the count done.
The game thread writes the jobs, raises the epoch and calls `Atomics.notify`. Each worker claims a job with
`Atomics.add`, writes its result into that job's slot and raises the done count. The game thread claims jobs
too, then `Atomics.wait`s for the rest. Results are read in player order, so which worker did which job does
not matter.

**When a worker fails.** The join has a timeout. Past it, the game thread computes whatever is unfinished
itself. A kernel's result depends only on its input, so computing a job twice is harmless. The worker is
logged and restarted. The round is not affected.

**Starting a TypeScript worker.** The server runs from source through `tsx`. A worker does not inherit that:
on Node 20.15 with tsx 4.23 both `new Worker("x.ts")` and passing `execArgv: ["--import", "tsx"]` fail with
`Unknown file extension ".ts"`. What works is a small `.mjs` entry that calls `register()` from `tsx/esm/api`
and then imports the `.ts` worker. This was tested, with a `SharedArrayBuffer` passed in and an import from
`server/src/engine`. Test it again on Node 26.

## The phases

### Phase 0: the harness (done)

No change to the game. Everything later is judged with these. All of it is in `server/bench/`, beside the
replay test.

* **The scene**, `server/bench/scene.ts`. Boots the game, puts players on the station and ticks the way
  `Master.start()` does: one tick, then a turn of the event loop, so what a timer resumes runs between ticks.
  With a seed it replaces `Math.random` before the game loads. With events on it adds every way a tile's sight
  or light changes: doors opening and closing, a carried flashlight, light switches, a wall knocked down, an
  explosion, the supply shuttle coming and going, a ghost, a ghost at the edge of a space level, the AI with its
  camera static, mesons, a t-ray scanner and a picture-in-picture window. It reports which of these happened,
  so a scene that quietly stops exercising one is caught.
* **Tick profiler**, `server/bench/tick_profile.ts`. `cd server && npx tsx bench/tick_profile.ts 60 1200`
  prints the cost per subsystem and the tick percentiles. `SCENARIO=round` readies the players in the lobby
  and starts a round with jobs and a mode; `breach` knocks a hole in the station's biggest room; `fire` fills it
  with plasma and lights it; `hostiles` lets a hundred space carp loose.
* **Replay test**, `server/test/multicore_replay.test.ts`. Runs the seeded scene in two processes, one with
  `VMSTATION_THREADS=0` and one with `auto`, and compares every packet sent to every player (type and bytes,
  in order), a digest of the world every 100 ticks (every mob's id, type, place, health and stat, the atom
  count, the time) and the number of random draws. It takes about a minute and runs with the other tests.
  Until phase 2 nothing reads `VMSTATION_THREADS`, so it checks that a run replays at all.

What it found:

* **The test environment's clock.** Tests don't start the Master, so under `VMSTATION_ENV=testing` game time
  moves on by a real 50 ms interval (`server/src/engine/world.ts`). Timers then fired whenever the wall clock
  said, and two boots from one seed drew a different number of random numbers. `VMSTATION_TEST_CLOCK=0` turns
  that clock off; the scene sets it. A server has no such clock: time moves only when the Master ticks.
* **The stat panel shows the real world's time.** Its Server Time and Time Dilation lines differ between runs,
  and as the panel is resent whenever its text changes, so does how often it is sent. The test compares the
  panel with those two lines blanked, recorded whenever what is left changes. Everything else replays byte for
  byte.
* **Node 20 has no iterator helpers.** `world.turfsInRange()` is a generator, and `.some()` on it throws on
  Node 20.15, which this machine runs, though the project's types (Node 26) allow it. The game's runtime viewer
  catches unhandled errors and carries on, so a scene that threw sat waiting for ever. The bench scripts now
  exit on an error.

The grid checker moved to phase 1, as there are no grids to check before it.

**Comparing with the code before a change.** Phases 1, 3 and 4 change what the game thread does, not only what
the workers do, so a run with threads off must also match the code before the change. Save a run first and
compare against it: `SEED=20261219 npx tsx bench/replay.ts 8 400 > before.txt` on the old commit, then
`MULTICORE_BASELINE=before.txt` when running the replay test on the new one.

### Phase 1: shared grids

Still one core. This is what the workers will read, and it removes the repeated work by itself.

* `server/src/engine/grids.ts`: for each level, `sightOpaque` (what `Turf.blocksVision` answers), `lightOpaque`
  and `fullbright` (what `lightingAround` works out per tile) and the lights on each tile, in the order
  `lightingAround` finds them today: the turf, then its contents, then what those hold.
* Tiles are marked dirty where the facts change. These places already exist: the `opacity` setter (it emits
  `opacityChanged`), `Atom.lightChanged()`, `Movable.setLoc()` for the tile left and the tile entered,
  the `turfChanged` event, and an area's lighting changing. An item inside a container or a hand dirties the
  tile its holder stands on.
* **Grid checker.** With `VMSTATION_GRID_VERIFY=1`, every few seconds the server rebuilds the grids from the
  game objects the old way and logs any tile that differs. On in tests and in `build/dev.sh`.
* `World.visibleMask`, `Turf.blocksVision` and `Player.lightingAround` read the grids. The 105 calls to
  `world.inView`, `world.view` and `world.oview` all go through `visibleMask`, so they need no change.
* A player's lighting is skipped when their eye, range and sight flags are unchanged and no tile in their block
  was dirtied.

The risk here is a missed dirty mark: a door closes and somebody still sees through it. The grid checker
exists to catch that, and the replay scene lists every case known.

Done when the replay test passes, the grid checker reports nothing over a full test run, and the profiler has
been run again.

### Phase 2: the worker pool, for sight and lighting

* `server/src/threads/`: the pool, the `.mjs` worker entry, the worker loop and the control array.
* `server/src/engine/kernels/`: `viewMask` and the lighting trace, moved here and reading typed arrays only.
* `SSnetwork` becomes publish, fork, join, send. Line-of-sight masks are one fork. Lighting is a second, and
  while the workers trace lights the game thread does the atom scan for each player, which needs only the
  masks.
* A worker returns indexes and bits, not packets: the mask, which tiles' opacity the client needs, which
  lights reach the view. The game thread builds the packet from its own data as it does today, so the strings
  and their order are the same bytes.
* Kernels allocate nothing per job. Each worker keeps its scratch arrays.

From the profile, this takes 58% of the tick off the game thread at 60 players, leaving it about 59 ms. That
is an estimate from the shares above, before any saving from phase 1, and is still over budget: phase 4 is
needed for 60 players.

Done when the replay test gives the same result with 0, 1, 3 and 7 workers.

### Phase 3: what NPCs and bots see

The stall every two seconds. About nine tenths of `npcpool`'s cost is line-of-sight masks computed again and
again for the same spot.

* `visibleMask` keeps its results, keyed by position and range and stamped with the version of the grid chunks
  the mask covers. A kept mask is used only if none of those chunks has changed since. An NPC that opens a door
  bumps the chunk, and the next NPC to look there computes afresh. The answer is always the one today's code
  would give.
* Before `npcpool`, `idlenpcpool` and the bots fire, the masks their mobs are about to ask for are computed on
  the pool in one fork. The AI then runs one mob after another, in today's order, and finds its masks ready.

Not to be done: moving these subsystems to different ticks, or spreading the mobs over several ticks. That
would smooth the stall and it would change when every NPC acts.

From the profile, the stall should fall from about 310 ms to about 80 ms. What is left is `machines` (41 ms)
and `mobs` (10 ms). They are game code and stay on the game thread, so that one tick in forty stays over
budget: under 2% of time dilation. Making `machines` cheaper is ordinary optimisation and not part of this plan.

Done when the replay test passes and `npcpool` has been measured again.

### Phase 4: the atom scan

What is left of `buildFrame`: for each player, walk the tiles in view and compare each atom with what was last
sent. To do it on a worker, the worker needs to know what stands on each tile.

* An atom table in shared memory, one row per atom that stands on a turf: id, kind (turf, mob, object),
  invisibility, appearance version, move version, direction, glide time, and flags for the rare cases below.
  Each tile has the list of its rows, in `contents` order.
* The rows are kept up to date at four places in the engine: creation and deletion, `Movable.setLoc()`,
  `Atom.changed()` (the one place the appearance version rises) and `invisibility`, which becomes a setter so
  its 82 assignments need no change.
* The worker does the scan and returns lists of ids: added, changed, moved, gone, and "ask the game thread".
  The game thread turns ids into packets. It calls `appearance()` only for atoms that were added or changed,
  which is the small part.
* Everything that depends on who is looking stays on the game thread: `visibleTo`, `appearanceFor`, HUD
  overlays, client images, pipes shown while ventcrawling. Atoms with such a hook carry the "ask" flag.
* A player whose view the kernel does not model is built by today's code on the game thread: an AI with camera
  static, and anyone with a picture-in-picture window open. There are few of them.

This is the largest change in the plan. It stays inside `server/src/engine` and `server/src/net`, and touches
no game code. Decide whether to start it from the phase 3 measurements.

Done when the replay test passes with every kind of viewer in the scene, and 60 players hold time dilation
under 3% on four cores.

### Phase 5: sockets and web pages (only if measured)

Encoding packets is 1.7% of the tick. Writing to sockets, serving the client, the wiki and the map editor, and
parsing database results happen between ticks on the same thread, and were not measured. Measure them in
production with `perf_hooks.monitorEventLoopDelay` before deciding anything.

If they matter, in order of cost:

1. Let nginx serve `/wiki` and the built client's files. This is a change to the install scripts, not the code.
2. Move `zlib.gzipSync` in `server/src/log.ts` off the game thread. It compresses a whole log file in one go.
3. Run the game in a worker and leave express and Colyseus on the main thread. Inputs cross in arrival order
   and are handled between ticks as now. Joining a room calls into the game directly (bans, loading a player),
   and every one of those calls would have to become a message. It is a lot of change for a small share.

## What is not planned

* **Splitting the station across threads** by level or department. Shuttles, teleporters, radio, power nets and
  the global lists cross every boundary, and the random stream would be split. It would be a different game.
* **Running subsystems side by side.** Machines use air, mobs breathe it, and each reads what the one before
  it wrote in the same tick.
* **Parallel atmospherics.** 0.3% of the time when quiet. It is order-dependent and has random calls in it.
  Measure a breach and a fire in phase 0. If it turns out to matter, it gets its own plan.
* **Sending a tick's frames during the next tick.** More throughput, and one tick of delay on everything a
  player sees.
* **A faster boot.** Atom construction cannot leave the game thread.
* **Rust, C++ or WebAssembly.** One language, run from source, no build step for the server.

## Risks

| risk | what goes wrong | what guards against it |
|---|---|---|
| A tile is not marked dirty | A player sees through a closed door, or a light stays on the wall after it was carried off | The grid checker; marks at the few places every change passes through; the replay scene |
| The game thread waits for ever | The server freezes | The join's timeout, then the work is done on the game thread |
| The worker entry breaks on a Node or tsx update | Workers don't start | The server starts with workers off and says so in the log; a test starts one worker |
| A kernel imports game code | Each worker loads the whole game: gigabytes of memory | Kernels import nothing outside their folder, checked by a test |
| A one or two core machine | Workers fight the game thread for the core | Workers default to off below three cores. Phase 1 helps these machines anyway |
| Setters on hot fields (phase 4) | The game thread gets slower | Measure with workers off before and after |
| The atom table fills up | No room for a new atom | Grow it at a publish point. Until then the view falls back to today's code |

## Settings

One new setting, in `.env` with the others:

* `VMSTATION_THREADS`: how many workers. `auto` is the number of cores less one, and none on a machine with
  fewer than three. `0` runs every kernel on the game thread.

And one for development: `VMSTATION_GRID_VERIFY=1`, the grid checker.

The Status tab already shows time dilation (`SStime_track`). It is the number to watch: it should stay at 0%.

## Open questions

1. How many cores does the production machine have? That sets the default and whether phase 4 is worth it.
4 cores
2. Is 60 players the target? `VMSTATION_MAX_PLAYERS` is 60, and the plan assumes it.
yes
3. Must packets be byte for byte the same, or only the game's state? The plan assumes byte for byte, because
   that is the easiest thing to test. It costs some care over the order of lists.
game state
4. The measurements were made in the lobby with a quiet station. A real round with a breach, fires and antag
   mobs may put `air` or `mobs` higher up the list. Phase 0 measures that before phase 1 starts.
