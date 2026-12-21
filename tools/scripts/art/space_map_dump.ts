// Dumps what a planet or a ship of the overmap looks like, tile by tile, for space_map_preview.py to draw. It loads the
// game's types and makes the map as the server does at boot (walls joined, machines with their lights), on a level of
// its own, with no database and nothing ticking.
// usage, from server/: npx tsx ../tools/scripts/art/space_map_dump.ts <verdance|isenmark|vesper|saffra|lizard_scout|syndicate_explorer|seed_ship|a map json under data/maps> <out.json>
import fs from "node:fs";

process.env.VMSTATION_ENV ??= "testing";
// The same seed draws the same map: the planets deal their sites out with Math.random
function seedRandom() {
  let n = Number(process.env.SEED ?? 4242) >>> 0;
  Math.random = () => {
    n = (n + 0x6d2b79f5) >>> 0;
    let t = n;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const [what, out] = process.argv.slice(2);
if (!what || !out) {
  console.error("usage: space_map_dump.ts <planet or ship> <out.json>");
  process.exit(2);
}

const { world } = await import("../../../server/src/engine/world");
const { loadTypetree } = await import("../../../server/src/engine/typetree");
const { loadReagents } = await import("../../../server/src/game/reagents/holder");
const { SSresearch } = await import("../../../server/src/game/research/techweb");
await import("../../../server/src/game/index");
loadTypetree();
loadReagents();
SSresearch.load();
const { SSiconSmooth } = await import("../../../server/src/game/smoothing");
const { PLANETS, PLANET_SIZE } = await import("../../../server/src/game/overmap/planets");
const { PlanetGrid } = await import("../../../server/src/game/overmap/planet_builder");
const { SHIP_TEMPLATES } = await import("../../../server/src/game/overmap/ships");
await import("../../../server/src/game/frontier/ships/index");
const { FRONTIER_PLANETS } = await import("../../../server/src/game/frontier/worlds");
const { buildCandlewick } = await import("../../../server/src/game/frontier/candlewick");
SHIP_TEMPLATES.candlewick = buildCandlewick;

const P = [...PLANETS, ...FRONTIER_PLANETS].find((p) => p.id === what);
seedRandom();
let map;
// The game's own handlers keep a server alive through an error: here one is the end of it
process.on("uncaughtException", (e) => {
  console.error(e);
  process.exit(1);
});
process.on("unhandledRejection", (e) => {
  console.error(e);
  process.exit(1);
});
try {
if (P) {
  const g = new PlanetGrid(PLANET_SIZE, PLANET_SIZE, P.ground, P.area);
  P.build(g, Number(process.env.SEED ?? 4242));
  map = g.toMap(P.name);
} else if (SHIP_TEMPLATES[what]) map = SHIP_TEMPLATES[what]();
else if (what.endsWith(".json")) map = world.readMap(what);
else {
  console.error(`no planet or ship called ${what}`);
  process.exit(2);
}
} catch (e) {
  console.error(`${what} can't be drawn: ${(e as Error).message}`);
  process.exit(1);
}
const [lvl] = world.loadMap(map, P ? "planet" : "space");
SSiconSmooth.flush();

interface Drawn {
  x: number;
  y: number;
  t: string;
  a: unknown;
}
const drawn: Drawn[] = [];
const areas: Record<string, number> = {};
const areaAt: number[] = [];
const dark: number[] = [];
for (const T of lvl.turfs) {
  if (!T) continue;
  const an = T.area.type;
  areas[an] ??= Object.keys(areas).length;
  areaAt[(T.y - 1) * lvl.width + (T.x - 1)] = areas[an];
  const ta = T.appearance();
  if (T.type !== "/turf/open/space") drawn.push({ x: T.x, y: T.y, t: T.type, a: ta });
  for (const c of T.contents) {
    try {
      const a = c.appearance();
      if (a.invisible && !c.type.startsWith("/obj/effect/mob_spawn") && !c.type.startsWith("/obj/docking_port")) continue;
      if (!a.icon && !a.overlays?.length) continue;
      drawn.push({ x: T.x, y: T.y, t: c.type, a });
    } catch {
      // Something that can't say what it looks like outside a round
    }
  }
}
fs.writeFileSync(out, JSON.stringify({ name: map.name, w: lvl.width, h: lvl.height, areas: Object.keys(areas), areaAt, dark, drawn }));
console.log(`${map.name}: ${lvl.width}x${lvl.height}, ${drawn.length} sprites -> ${out}`);
process.exit(0);
