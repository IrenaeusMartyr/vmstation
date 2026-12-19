# Multicore plan

How to make the server use more than one CPU core without changing what happens in a round. Written
2026-12-19 from measurements of the current code.

**Status:** done (2026-12-19). Phases 0 to 4 are built, and the target is met: 60 players with time dilation of
1.1 to 2.1%, against 3%, with three workers. Phase 5 waits on measurements from production. See
[Where it ended](#where-it-ended).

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

| phase | what | cores | why | done |
|---|---|---|---|---|
| 0 | A profiler and a replay test | one | Proves every later phase changes nothing | yes |
| 1 | Sight and lighting data kept in shared grids, updated only when a tile changes | one | The data the workers read. Also the largest single saving, on its own | yes |
| 2 | A worker pool. Line of sight and lighting for every player computed in parallel | many | 58% of the tick at 60 players | yes, the lighting |
| 3 | The same grids and pool for what NPCs and bots see | many | Cuts a stall of over 300 ms that comes every two seconds | yes, with phase 1's kept masks and no pool |
| 4 | The scan for which atoms each player sees, on the workers | many | Most of the remaining 31% | yes, on the game thread: unchanged tiles are skipped |
| 5 | Sockets and web pages on their own thread | many | Only if measurements after phase 4 ask for it | waits on production |

Each phase ends with the measurements run again. The work stops when the target is met: 60 players with time
dilation under 3%, on a four-core machine.

### Where it ended

The target is met. With 60 players walking about, a tick takes 13 to 15 ms on average, against 139 ms before,
and the time dilation is 1.1 to 2.1% with three workers ([Measurements](#after-phases-1-to-4)).

Most of the saving came from not doing the same work twice, not from more cores. The grids, the kept
line-of-sight masks and the skipped tiles of phases 1, 3 and 4 all run on the game thread, and with no workers
they alone bring 60 players to 2 to 3%. The workers trace each player's lighting, and take another 2 to
3 ms off the tick at 60 players. The pool is there for the next pure kernel that is worth a fork.

The rules held throughout: one game thread, in the order it always ran, and every packet the same, byte for
byte, as the code before phase 1, with 0, 1, 3 and 7 workers.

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

### After phases 1 and 2

The same profiler, 1,200 ticks after 200, on the same machine, with no workers and with three (what `auto`
gives a four-core machine). The players were walking, with no events. "Round", "breach", "fire" and "hostiles"
are the profiler's scenarios, with 40 players. Each cell is the mean tick, its p99, and the time dilation.

| case | no workers | three workers |
|---|---|---|
| 0 players | 1.2 ms, 38 ms, 0.0% | 1.1 ms, 34 ms, 0.0% |
| 20 players | 10.0 ms, 56 ms, 1.1% | 7.2 ms, 51 ms, 0.1% |
| 40 players | 16.4 ms, 66 ms, 2.9% | 17.3 ms, 82 ms, 2.3% |
| 60 players | 27.5 ms, 154 ms, 5.5% | 22.3 ms, 99 ms, 3.3% |
| round | 20.9 ms, 124 ms, 3.0% | 18.9 ms, 86 ms, 2.9% |
| breach | 18.3 ms, 121 ms, 2.6% | 17.5 ms, 74 ms, 2.1% |
| fire | 18.5 ms, 96 ms, 3.3% | 17.1 ms, 85 ms, 2.3% |
| hostiles | 18.4 ms, 147 ms, 5.3% | 17.5 ms, 165 ms, 5.1% |

Phase 1 did most of it: at 60 players the tick fell from 139 ms to under 30 ms on one core. The workers took
another 5 ms off at 60 players. The stall every two seconds was gone (`npcpool` 9 ms a fire, from 287 ms), but
60 players were still over the target, and a hundred carp brought it back (`idlenpcpool` 118 ms a fire).

### After phases 1 to 4

The same profiler and settings. The 60-player and hostile cases were run as pairs, the phase 2 commit and then
this one, twice over, so that both saw the same load on the machine (it was in use, and one run can differ from
the next by a fifth). The others are this commit alone, with three workers. Mean tick, p99, time dilation.

| case | phase 2 | phases 1 to 4 |
|---|---|---|
| 60 players, three workers | 23.0 ms, 108 to 128 ms, 2.9 to 3.4% | 12.9 to 14.5 ms, 60 to 109 ms, 1.1 to 2.1% |
| 60 players, no workers | 23.8 to 24.3 ms, 98 to 104 ms, 3.7 to 4.0% | 15.3 to 17.0 ms, 83 to 107 ms, 2.0 to 3.0% |
| hostiles, three workers | 17.2 to 20.4 ms, 147 to 175 ms, 4.9 to 6.6% | 9.3 to 9.5 ms, 105 to 107 ms, 2.4 to 2.6% |
| 0 players | | 1.0 ms, 27 ms, 0.0% |
| 20 players | | 4.0 ms, 35 ms, 0.0% |
| 40 players | | 13.0 ms, 75 ms, 1.5% |
| round | | 12.2 ms, 76 ms, 1.3% |
| breach | | 8.9 ms, 60 ms, 0.5% |
| fire | | 9.8 ms, 66 ms, 0.9% |

At 60 players with three workers, `network` is 10 ms a tick (19.5 ms before phases 3 and 4) and `machines` 17 ms
a fire (32 ms). The target is met: 60 players under 3% on what a four-core machine runs, three workers beside the
game thread. These were measured on the eight-core development machine; run them again on the production one.

What the time dilation that is left is made of, from the profiler's over-budget report at 60 players: one tick
in thirty to forty is over 50 ms, and in it `network` takes about 30 ms, `machines` 15, `mobs` 9 and `npcpool` 6. Two
things land in the same tick on their own. Every two seconds `machines`, `mobs` and `npcpool` fire together, and
`mobs` and `Mood` update every human's health and mood, which makes every player's HUD be sent again on the next
`network`. And when many players step on the same tick, their views take in a row of new tiles each, whose atoms
are sent afresh. All of that is game code or packets built from game objects, on the game thread by rule 1.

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
hot path uses none. A control array holds an epoch, the job count and the count done, and each job has a status
word. The game thread writes the jobs, raises the epoch and calls `Atomics.notify`. Each worker claims a job by
moving its status from waiting to claimed with `Atomics.compareExchange`, writes its result into that job's slot,
marks it done and raises the done count. (A single "next job" counter, as first planned, lets a worker that wakes
late claim a job of the next fork with the last one's count.) The game thread claims jobs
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

### Phase 1: shared grids (done)

Still one core. This is what the workers read, and it removed most of the repeated work by itself.

As built, in `server/src/engine/grids.ts`:

* For each level, one byte per tile (missing, opaque, fullbright) in a `SharedArrayBuffer`, and the lights on
  each tile in the order `lightingAround` found them: the turf, then its contents, then what those hold. One
  opacity serves both sight and light: `Turf.blocksVision` and the lighting asked the same question.
* Every 8 x 8 chunk of a level has a version, taken from one counter that only rises. A view's version is the
  highest of its chunks', so a block that has not changed has the same version as when it was last read.
* Tiles are marked dirty, and read again from their objects the next time the grid is asked for. Marks come
  from: an atom's `loc` (made a setter, so an assignment that bypasses `setLoc()` is caught too), its opacity,
  its light, a turf's plane, a turf's area, an area's dynamic lighting, and the four places that replace a
  level's turfs. An atom marks the tile its top holder stands on.
* **Grid checker.** With `VMSTATION_GRID_VERIFY=1`, every 100 ticks `SSnetwork` reads every tile afresh and logs
  any that the grids missed. It is on in `build/dev.sh` and in the replay test, and reported nothing there or in
  a session with the client. It lives in `SSnetwork`, not in a subsystem of its own: a new subsystem is a
  datum, takes an id, and moves every atom's id by one, which changes every packet (see Risks).
* `World.visibleMask` reads the grid, and keeps its masks, keyed by eye, range and level and stamped with the
  view's version. This was phase 3's first step, and it came cheap here. A kept mask is shared, so callers must
  not write to it.
* `Player.lightingAround` reads the grids, and a player's lighting is not worked out again while their block's
  version, place and sight mask are unchanged.

Results, on one core, at 60 players with every event in the scene (the profiler attached): the tick fell from
104.9 ms to 21.9 ms on average, and `npcpool` from 169 ms to under 16 ms a fire. The replay matched the code
before the phase, byte for byte.

### Phase 2: the worker pool, for sight and lighting (done)

As built:

* `server/src/threads/`: `pool.ts` (the pool and its control array), `worker.mjs` (the entry that registers
  tsx), `worker.ts` (the loop), and `jobs.ts` (the job kinds and their layout in a shared arena).
* `server/src/engine/kernels/lighting.ts`: the lighting trace over typed arrays. Line of sight stayed on the
  game thread: with phase 1's kept masks it was no longer worth a fork.
* `SSnetwork` gathers each player's lighting block from the grids, forks the traces, works on them too, joins,
  then builds the packets in player order. A trace is only forked when the player's lighting has to be worked
  out again. Near the edge of a level, where a tile shows the level beyond, the frame does it itself.
* A worker returns bits: which tiles' opacity the client needs, which tiles are fullbright, which lights are
  kept. The game thread builds the packet from its own data, so it is the same bytes.
* `VMSTATION_THREADS` sets the number of workers. A worker that has not finished in two seconds is logged, the
  game thread does what is left, and the workers are started again.
* `test/worker_pool.test.ts` checks the pool's answers against the kernel run alone, that workers take jobs,
  the recovery from a stuck worker, and that nothing a worker imports reaches game code.

The replay test gives the same packets, world and random draws with 0, 1, 3 and 7 workers, and the same as
the code before phase 1. Measured results are under [After phases 1 and 2](#after-phases-1-and-2).

### Phase 3: what NPCs and bots see (done, without the pool)

The stall every two seconds. About nine tenths of `npcpool`'s cost was line-of-sight masks computed again and
again for the same spot.

* `visibleMask` keeps its results, keyed by eye, range and level and stamped with the version of the grid
  chunks the mask covers, as planned. It was built in phase 1. The answer is always the one the code before
  gave.
* Computing the NPCs' masks ahead on the pool was not built. With the kept masks, most of what an NPC asks for
  is already there, and what was left of `npcpool` is the AI itself: target searches that ask `isType()` of
  every atom in range. Phase 4's `isSubtype()` change is what helped there.

Not done, as planned: moving these subsystems to different ticks, or spreading the mobs over several ticks.

Measured, with 60 players walking about, `npcpool` fell from 287 ms a fire to 7 ms. With a hundred carp and 40
players, from 26 ms to 21 ms, and `idlenpcpool` from 118 ms to 54 ms. What is left in the two-second tick is game
code: `machines` (17 to 25 ms), `mobs` (10 to 15 ms) and the NPCs' AI. It stays on the game thread, and is now
most of the time dilation that remains (see [Measurements](#after-phases-1-to-4)).

### Phase 4: the atom scan (done, on the game thread)

What was left of `buildFrame`: for each player, every tick, walk the tiles in view and compare each atom with
what was last sent. The plan was to give the walk to the workers, with every atom on a turf copied into a table
in shared memory. Measured after phase 2, almost all of the walk was answering the same question again: a tile
whose atoms had not changed gave the same answer as the tick before. So the walk now skips those tiles, on the
game thread, and the shared atom table was not built.

As built:

* `Turf.viewVersion` rises whenever what a viewer is sent from that tile may have changed: something arrives
  or leaves (the `loc` setter from phase 1), or the turf or something on it changes its appearance
  (`appearanceVersion`, raised by `changed()`), moves (`moveVersion`) or its invisibility. All three are now
  setters, so none of their many callers changed. The one class that declared `invisibility` as a field sets
  it in its constructor instead.
* Each player keeps, for each tile in view, what the last frame found there: the tile's version, whether it
  was in sight, the entries of the atoms that were sent, and the atoms that must be asked every frame. Those are
  mobs and what the data HUDs tag (their HUD icons change with nothing on the tile changing) and anything only
  some can see (`visibleTo()`). If the version and the sight are the same as in the frame just before, the
  atoms sent are marked seen and only the asked ones are asked again.
* "Seen this frame" is a frame number on each known atom rather than a set built every frame. What is not
  marked by the end is taken off the client's map, in the order it always was.
* The skip is off for the views that send more than the tiles in view, or a tile's atoms differently: by the
  edge of a level, through camera static, with a picture-in-picture window, a t-ray scanner, pipes shown,
  diagnostic marks or client images. Those frames are built as before. It also starts over whenever who looks,
  how they see (sight flags, see-invisible) or the level changes.

With 60 players walking about, 98% of the tiles in view are skipped. The replay test gives the same packets as
the code before phase 1.

Two more savings came from the profiles taken here, neither of them threads:

* `isSubtype()`, behind every `isType()`, walked the type's parents on each call. It now keeps each type's
  ancestors. `machines` fell from 32 ms to 17 ms a fire, and NPC target searches, which ask `isType()` of every
  atom in range, got cheaper.
* The tick profiler now says what the ticks over budget were made of, which is what the time dilation is.

What would move the scan to the workers, if it is ever needed: the shared atom table described in the first
draft of this phase, fed by the same setters that now raise `viewVersion`. After the skip, what is left of the
scan is mostly the work for things that changed (making the snapshot of an atom newly in view, its HUD icons),
and that needs game objects, so a worker could take little of it.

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
| A tile is not marked dirty | A player sees through a closed door, or a light stays on the wall after it was carried off | The grid checker; marks at the few places every change passes through (setters, so no caller is missed); the replay scene |
| A tile's `viewVersion` does not rise | A player is not sent something that changed on a tile in view | It rises in the setters of `loc`, `invisibility`, `appearanceVersion` and `moveVersion`, which every change passes through; anything that depends on the viewer is asked every frame; the replay compares every packet with the code before |
| The game thread waits for ever | The server freezes | The join's timeout, then the work is done on the game thread and the workers start again (tested) |
| The worker entry breaks on a Node or tsx update | Workers don't start | It is logged. The game thread claims jobs too, so whatever no worker takes, it does: the game goes on, on one core. `test/worker_pool.test.ts` starts workers |
| A kernel imports game code | Each worker loads the whole game: gigabytes of memory | Kernels import nothing outside their folder, checked by `test/worker_pool.test.ts` |
| A one or two core machine | Workers fight the game thread for the core | Workers default to off below three cores. Phases 1, 3 and 4 help these machines anyway |
| Setters on hot fields | The game thread gets slower | Measured with workers off before and after: it got faster, the setters cost less than what they let it skip |
| A datum made at startup by this work | Every atom's id after it moves by one, so the replay no longer matches the code before (it happened: the grid checker was a subsystem at first) | Checks and bookkeeping go in an existing subsystem or in module state, not in a new datum |

## Settings

One new setting, in `.env` with the others (commented out there, as `auto` is the default):

* `VMSTATION_THREADS`: how many workers. `auto` is the number of cores less one, and none on a machine with
  fewer than three. `0` runs every kernel on the game thread.

And one for development: `VMSTATION_GRID_VERIFY=1`, the grid checker. `build/dev.sh` turns it on.

The Status tab already shows time dilation (`SStime_track`). It is the number to watch: it should stay at 0%.

## Open questions

Answered, with what the answer meant for the work:

1. How many cores does the production machine have? Four. `auto` gives it three workers, which is what the
   measurements were taken with.
2. Is 60 players the target? Yes.
3. Must packets be byte for byte the same, or only the game's state? The game's state. The work kept the
   packets the same byte for byte anyway, as that is what the replay test can check, and it cost nothing extra.
   A later change that alters packets but not the game would need a weaker comparison in the test.
4. Does a real round with a breach, fires and antag mobs put `air` or `mobs` higher up the list? Measured
   (round, breach, fire, hostiles): `air` stayed small. A hundred carp made the NPC subsystems the largest cost
   of the slow ticks. `isSubtype()` keeping each type's ancestors took `idlenpcpool` from 118 ms a fire to 54.

Still open: the numbers on the production machine itself, and phase 5's measurements of what happens between
ticks there.
