/**
 * The game's own code, in a process of its own (server/looks_process.ts starts it). It makes each atom a map holds on a
 * bare tile, as the server does when a map loads, and answers with its appearance: airlocks with their frames, APCs with
 * their lights, mineral walls where they really stand. The editor works without it, with the plain icons, so a server
 * that doesn't compile at the moment only costs the looks.
 *
 * No database, no subsystems ticking, nothing saved.
 */
import type { Appearance } from "@vmstation/shared";
import type { Atom } from "../../../server/src/engine/atom";
import type { Look, LooksReply, LooksRequest } from "../core/looks";
import { isMarker, kindOf } from "../core/types";

process.env.VMSTATION_ENV ??= "testing";

const reply = (m: LooksReply) => process.send!(m);

/** The bare tile things are made on, with room around it for what looks at its neighbours */
const SIZE = 9;
const MIDDLE = 5;
const FLOOR = "/turf/open/floor/plating";

// What an atom rolls when it is made (where on the tile it lies, mostly) comes out in the middle, so a look is the same
// every time. Code that rolls until it likes the result gets real numbers after a while
const realRandom = Math.random;
const STEADY_ROLLS = 40;
let rolls = 0;
const steadyRandom = () => (rolls++ < STEADY_ROLLS ? 0.5 : realRandom());

async function main() {
  const { world } = await import("../../../server/src/engine/world");
  const { loadTypetree, allTypes } = await import("../../../server/src/engine/typetree");
  const { loadReagents } = await import("../../../server/src/game/reagents/holder");
  const { SSresearch } = await import("../../../server/src/game/research/techweb");
  await import("../../../server/src/game/index");
  loadTypetree();
  loadReagents();
  SSresearch.load();

  const types: Record<string, unknown> = {};
  for (const [path, def] of allTypes()) if (kindOf(path) !== null) types[path] = def;
  // Functions and the like don't survive the trip; the editor has no use for them
  reply({ kind: "types", types: JSON.parse(JSON.stringify(types)) as Record<string, never> });

  const level = world.addLevel("looks", "station", SIZE, SIZE);
  for (let y = 1; y <= SIZE; y++) for (let x = 1; x <= SIZE; x++) world.spawnTurfRaw(FLOOR, x, y, level.z);
  const tile = () => world.turfAt(MIDDLE, MIDDLE, level.z)!;

  const clean = () => {
    const middle = tile();
    for (const t of level.turfs) {
      if (!t) continue;
      for (const c of [...t.contents]) {
        try {
          c.qdel();
        } catch {
          // Half made: taken off by hand below
        }
      }
      t.contents.length = 0;
      // Remade even where it's the same type still: a decal leaves its mark on the turf, and is gone itself
      if (t.type !== FLOOR || t === middle || (t as { decals?: unknown[] }).decals?.length) world.changeTurf(t, FLOOR, {});
    }
    world.smoothQueue.clear();
    world.takeSpawnedDuringMapload();
  };

  const look = (type: string, vars?: Record<string, unknown>): Look | null => {
    const kind = kindOf(type);
    if (kind === null || kind === "area" || isMarker(type)) return null;
    rolls = 0;
    Math.random = steadyRandom;
    world.mapload = true;
    let made: Atom | null = null;
    try {
      made = world.spawn(type, tile(), vars ? structuredClone(vars) : undefined);
      (made as Atom & { lateInitialize?(): void }).lateInitialize?.();
      if (made.destroyed) return null;
      const a: Appearance = made.appearance();
      if (!a.icon && !a.overlays?.length) return null;
      const out: Look = { icon: a.icon, state: a.state, dir: a.dir, layer: a.layer, plane: a.plane };
      if (a.color) out.color = a.color;
      if (a.alpha !== undefined) out.alpha = a.alpha;
      if (a.px) out.px = a.px;
      if (a.py) out.py = a.py;
      if (a.turn) out.turn = a.turn;
      if (a.resize) out.resize = a.resize;
      if (a.overlays) out.overlays = JSON.parse(JSON.stringify(a.overlays));
      const pipe = made as Atom & { initializeDirections?: number; pipingLayer?: number; pipeFlags?: number };
      if (pipe.initializeDirections) out.pipe = { dirs: pipe.initializeDirections, layer: pipe.pipingLayer ?? 2, all: !!((pipe.pipeFlags ?? 0) & 1) };
      if ((made as Atom & { shouldHaveNode?(): boolean }).shouldHaveNode?.()) out.node = true;
      return out;
    } catch (e) {
      if (process.env.LOOKS_DEBUG) console.error(type, e);
      return null;
    } finally {
      world.mapload = false;
      Math.random = realRandom;
      clean();
    }
  };

  process.on("message", (m: LooksRequest) => {
    reply({ kind: "looks", id: m.id, looks: m.atoms.map((a) => look(a.type, a.vars)) });
  });
  reply({ kind: "ready" });
}

// A timer some atom left behind is nothing to die over
process.on("uncaughtException", (e) => console.error(e));
process.on("unhandledRejection", (e) => console.error(e));
process.on("disconnect", () => process.exit(0));
main().catch((e: Error) => {
  reply({ kind: "failed", error: e.stack ?? e.message });
  process.exit(1);
});
