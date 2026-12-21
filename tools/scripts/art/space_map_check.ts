// Walks a planet or a ship of the overmap as a player would and says what a picture doesn't: floor that nobody can
// reach from the docking port, doors with something dense standing in them, two dense things on one tile, fittings
// hung where there is no wall behind them, and, for a ship, whether every thruster has a heater and every fuel port a
// bank to fill. It makes the map as space_map_dump.ts does.
// usage, from server/: npx tsx ../tools/scripts/art/space_map_check.ts <verdance|isenmark|vesper|saffra|lizard_scout|syndicate_explorer|seed_ship>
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
const [what] = process.argv.slice(2);
if (!what) {
  console.error("usage: space_map_check.ts <planet or ship>");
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
const { PLANETS, PLANET_SIZE } = await import("../../../server/src/game/overmap/planets");
const { PlanetGrid } = await import("../../../server/src/game/overmap/planet_builder");
const { SHIP_TEMPLATES } = await import("../../../server/src/game/overmap/ships");
await import("../../../server/src/game/frontier/ships/index");
const { FRONTIER_PLANETS } = await import("../../../server/src/game/frontier/worlds");
const { buildCandlewick } = await import("../../../server/src/game/frontier/candlewick");
SHIP_TEMPLATES.candlewick = buildCandlewick;
const eng = await import("../../../server/src/game/overmap/engines");

process.on("uncaughtException", (e) => {
  console.error(e);
  process.exit(1);
});
const P = [...PLANETS, ...FRONTIER_PLANETS].find((p) => p.id === what);
seedRandom();
let map;
if (P) {
  const g = new PlanetGrid(PLANET_SIZE, PLANET_SIZE, P.ground, P.area);
  P.build(g, Number(process.env.SEED ?? 4242));
  map = g.toMap(P.name);
} else if (SHIP_TEMPLATES[what]) map = SHIP_TEMPLATES[what]();
else {
  console.error(`no planet or ship called ${what}`);
  process.exit(2);
}
const [lvl] = world.loadMap(map, P ? "planet" : "space");
// The map's rows are written north first: what the checks say is in those rows and columns, from 0
const at = (T: { x: number; y: number }) => `(${T.x - 1},${lvl.height - T.y})`;
const short = (t: string) => t.split("/").slice(-2).join("/");
let faults = 0;
const say = (kind: string, lines: string[], max = 12) => {
  if (!lines.length) return;
  faults += lines.length;
  console.log(`\n${kind}: ${lines.length}`);
  for (const l of lines.slice(0, max)) console.log(`  ${l}`);
  if (lines.length > max) console.log(`  ... and ${lines.length - max} more`);
};

type A = any;
const isDoor = (a: A) => a.isType("/obj/machinery/door") || a.isType("/obj/structure/mineral_door") || a.isType("/obj/structure/plasticflaps") || a.isType("/obj/structure/fence/door");
const edge = (a: A) => (a.isType("/obj/structure/window") && !a.fulltile) || a.isType("/obj/machinery/door/window") || a.isType("/obj/structure/railing");
const blocks = (a: A) => a.density && !isDoor(a) && !edge(a) && !a.isType("/mob") && !a.isType("/obj/effect/mob_spawn");
const turfs: A[] = lvl.turfs.filter(Boolean);
const open = (T: A) => !T.density && !T.isType("/turf/open/space") && ![...T.contents].some(blocks);

// ---- what can be walked to from where a ship puts its crew down ----
const ports = turfs.filter((T) => [...T.contents].some((a: A) => a.isType("/obj/docking_port")));
const seen = new Set<A>();
const queue: A[] = ports.filter(open);
if (!queue.length && ports.length) queue.push(...ports.flatMap((T) => world.neighbours(T, true)).filter(open));
for (const T of queue) seen.add(T);
while (queue.length) {
  const T = queue.pop();
  for (const N of world.neighbours(T)) {
    if (seen.has(N) || !open(N)) continue;
    seen.add(N);
    queue.push(N);
  }
}
if (!ports.length) say("no docking port to start from", ["nothing was walked"]);
const lost = new Set<A>(turfs.filter((T) => open(T) && !seen.has(T) && !T.isType("/turf/open/floor/plating/airless") && !T.isType("/turf/open/lava") && !T.isType("/turf/open/chasm")));
const pockets: string[] = [];
while (lost.size) {
  const [first] = lost;
  const pocket = [first];
  lost.delete(first);
  for (let i = 0; i < pocket.length; i++)
    for (const N of world.neighbours(pocket[i]))
      if (lost.delete(N)) pocket.push(N);
  const inside = pocket.filter((T) => !T.area.outdoors && !T.area.type.includes("/planet/"));
  // Out of doors a pocket of ground walled in by rock is the land; what is told of is a room, or a wide field
  if (P && !inside.length && pocket.length < 40) continue;
  pockets.push(`${pocket.length} tiles from ${at(pocket[0])} in ${short(pocket[0].area.type)} (${short(pocket[0].type)})`);
}
say("floor that can't be walked to", pockets);
if (process.env.WALK_MAP) {
  for (let y = lvl.height; y >= 1; y--) {
    let row = "";
    for (let x = 1; x <= lvl.width; x++) {
      const T: A = world.turfAt(x, y, lvl.z);
      row += !T || T.isType("/turf/open/space") ? " " : T.density ? "#" : seen.has(T) ? "." : open(T) ? "?" : "o";
    }
    console.log(row);
  }
}

// ---- what stands where it shouldn't ----
const inDoor: string[] = [];
const stacked: string[] = [];
const hung: string[] = [];
const piped: string[] = [];
const onWall = new Map<string, string[]>();
const solid = (B: A) => !!B && (B.density || [...B.contents].some((c: A) => c.isType("/obj/structure/window") || c.isType("/obj/structure/grille") || c.isType("/obj/structure/falsewall")));
for (const T of turfs) {
  const here: A[] = [...T.contents];
  const dense = here.filter(blocks);
  // Shutters over a window are meant to be there
  const door = here.find((a) => isDoor(a) && !a.isType("/obj/machinery/door/firedoor") && !a.isType("/obj/machinery/door/poddoor") && !a.isType("/obj/machinery/door/window"));
  if (door && dense.length) inDoor.push(`${at(T)} ${short(door.type)} with ${dense.map((a) => short(a.type)).join(", ")}`);
  if (door && T.density) inDoor.push(`${at(T)} ${short(door.type)} in a wall`);
  // A machine on a table is how a table is used
  // and a crate takes in what stands on its tile when the map is made
  if (dense.length > 1 && !dense.some((a) => a.isType("/obj/structure/table") || a.isType("/obj/structure/closet/crate")) && !dense.every((a) => a.isType("/obj/structure/closet") || a.isType("/obj/machinery/portable_atmospherics") || a.isType("/obj/structure/grille") || a.isType("/obj/structure/window")))
    stacked.push(`${at(T)} ${dense.map((a) => short(a.type)).join(" + ")}`);
  if (T.density && here.some((a) => a.density && !a.isType("/obj/structure/sign") && !a.isType("/obj/effect") && !a.isType("/obj/structure/falsewall") && !a.isType("/obj/docking_port")))
    stacked.push(`${at(T)} in ${short(T.type)}: ${here.filter((a) => a.density).map((a) => short(a.type)).join(" + ")}`);
  // Two pipes of one layer on a tile lead to the same spot, and the pipenet is built wrong
  const layers = new Map<string, string[]>();
  for (const a of here.filter((a) => a.isType("/obj/machinery/atmospherics") && !a.isType("/obj/machinery/atmospherics/components/unary/portables_connector") && !a.isType("/obj/machinery/atmospherics/components/unary/tank"))) {
    const k = String(a.pipingLayer ?? 2);
    layers.set(k, [...(layers.get(k) ?? []), short(a.type)]);
  }
  for (const v of layers.values()) if (v.length > 1) piped.push(`${at(T)} ${v.join(" + ")}`);
  for (const a of here) {
    const px = a.pixelX ?? 0;
    const py = a.pixelY ?? 0;
    if (Math.abs(px) < 20 && Math.abs(py) < 20) continue;
    if (a.isType("/obj/item") && !a.isType("/obj/item/radio/intercom")) continue;
    // A tree's sprite is wider than its tile, and is set back to stand on it
    if (a.isType("/obj/structure/flora") || a.isType("/mob") || a.isType("/obj/effect")) continue;
    const B = world.turfAt(T.x + (Math.abs(px) >= 20 ? Math.sign(px) : 0), T.y + (Math.abs(py) >= 20 ? Math.sign(py) : 0), T.z);
    if (!solid(B)) hung.push(`${at(T)} ${short(a.type)} hangs on ${B ? short(B.type) : "nothing"}`);
    else {
      const k = `${B.x},${B.y}`;
      onWall.set(k, [...(onWall.get(k) ?? []), `${short(a.type)} from ${at(T)}`]);
    }
  }
  // A light says with its dir which wall it is on
  for (const a of here) {
    if (!a.isType("/obj/machinery/light") || a.isType("/obj/machinery/light/floor")) continue;
    const [dx, dy] = a.dir === 1 ? [0, 1] : a.dir === 2 ? [0, -1] : a.dir === 4 ? [1, 0] : [-1, 0];
    const B = world.turfAt(T.x + dx, T.y + dy, T.z);
    if (!solid(B)) hung.push(`${at(T)} ${short(a.type)} hangs on ${B ? short(B.type) : "nothing"}`);
  }
}
say("a door with something in it", inDoor);
say("too much on one tile", stacked);
say("hung where there is no wall", hung);
say("pipes stacked on one tile", piped);
say("two fittings on one piece of wall", [...onWall.values()].filter((v) => v.length > 1).map((v) => v.join(" and ")));

// ---- a ship's engines ----
if (!P) {
  const all: A[] = turfs.flatMap((T) => [...T.contents]);
  const thrusters = all.filter((a) => a instanceof eng.Thruster);
  const heaters = all.filter((a) => a instanceof eng.EngineHeater);
  const fuelPorts = all.filter((a) => a instanceof eng.FuelPort);
  say("thrusters with no heater", thrusters.filter((t) => !t.heater()).map((t) => at(t.getTurf())));
  say("fuel ports with no bank", fuelPorts.filter((f) => !f.bank().length).map((f) => at(f.getTurf())));
  const fed = new Set(fuelPorts.flatMap((f) => f.bank()));
  say("heaters no fuel port fills", heaters.filter((h) => !fed.has(h)).map((h) => at(h.getTurf())));
  const dock = all.find((a) => a.isType("/obj/docking_port/mobile"));
  if (dock) {
    const D = dock.getTurf();
    const xs = turfs.filter((T) => !T.isType("/turf/open/space")).map((T) => T.x - D.x);
    const ys = turfs.filter((T) => !T.isType("/turf/open/space")).map((T) => T.y - D.y);
    const [w, e, s, n] = [-Math.min(...xs), Math.max(...xs), -Math.min(...ys), Math.max(...ys)];
    console.log(`\nfrom its port: ${w} west, ${e} east, ${n} north, ${s} south (a pad takes 24, 23, 17, 18)`);
    if (w > 24 || e > 23 || n > 17 || s > 18) say("too big for a landing pad", [`${w} west, ${e} east, ${n} north, ${s} south`]);
  }
  console.log(`${thrusters.length} thrusters, ${heaters.length} heaters, ${fuelPorts.length} fuel ports`);
}

// ---- and what there is of each thing a room needs ----
const count = (type: string) => turfs.reduce((n, T) => n + [...T.contents].filter((a: A) => a.isType(type)).length, 0);
console.log(
  `\n${map.name}: ${seen.size} tiles walked; ${count("/obj/machinery/light")} lights, ${count("/obj/machinery/power/apc")} APCs, ${count("/obj/machinery/airalarm")} air alarms, ` +
    `${count("/obj/machinery/atmospherics/components/unary/vent_pump")} vents, ${count("/obj/machinery/door")} doors, ${count("/obj/effect/mob_spawn")} sleepers`,
);
console.log(faults ? `${faults} things to look at` : "nothing wrong that a walk can find");
process.exit(0);
