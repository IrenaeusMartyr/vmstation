// The four planets of the overmap (a departure, docs/2026-12-20-space.md), each made fresh at boot on a level of its
// own: Verdance, a temperate world of woods and a stream with a small Nanotrasen colony; Isenmark, a wooded tundra
// where independent settlers live in igloos and speak only Sol Common; Vesper IX, under a sky of plasma, with
// Nanotrasen's abandoned works and the plasmamen's ruins; and Saffra, a desert where the orange spice blooms.
// Each has a landing pad any ship may take, and rock with ore in it. Who lives on them is up to the ghost role budget
// (spawner_budget.ts): every spawner here belongs to a group the budget keeps or clears.
import { world } from "../../engine/world";
import type { Level } from "../../engine/world";
import { defineType } from "../../engine/typetree";
import { NORTH } from "@vmstation/shared";
import { info } from "../../log";
import { PlanetGrid, fbm, valueNoise, type Legend } from "./planet_builder";
import { rand, pick } from "../util";

/** How big a planet's level is */
export const PLANET_SIZE = 140;
/** The level trait of a planet: never crosslinked with space */
export const PLANET_TRAIT = "planet";

/** The landing pad: a dock any ship fits, whichever side its airlock is on, its port in the middle, facing north */
export const PAD = { width: 48, height: 36, dwidth: 24, dheight: 18 };

export interface PlanetDef {
  id: string;
  name: string;
  desc: string;
  /** How it's drawn on the overmap */
  color: string;
  symbol: string;
  atmos: string;
  /** The ground it's made of, and its outdoor area */
  ground: string;
  area: string;
  build: (g: PlanetGrid, seed: number) => void;
  /** What the exploration console's survey says of it, beyond the air */
  survey: string[];
}

// ---- the types the planets are made of ----
const TERRAN_AIR = "o2=22;n2=82;TEMP=293.15";
const TUNDRA_AIR = "o2=22;n2=82;TEMP=245";
const TOXIC_AIR = "n2=35;plasma=65;TEMP=290";
const DESERT_AIR = "o2=21;n2=79;TEMP=318";

const F = (id: string) => `/turf/open/floor/planetary/${id}`;
/** The floor types every planet has, by the planet's air */
function planetFloor(id: string, parent: string, air: string, vars: Record<string, unknown> = {}) {
  defineType(F(id), parent, { initialGasMix: air, planetaryAtmos: true, baseturfs: { $type: F(id) }, ...vars });
}
planetFloor("grass", "/turf/open/floor/grass", TERRAN_AIR, { name: "grass", desc: "Real grass, for once.", baseturfs: { $type: F("dirt") } });
planetFloor("dirt", "/turf/open/floor/plating/dirt", TERRAN_AIR);
planetFloor("terran_pad", "/turf/open/floor/plating", TERRAN_AIR, { name: "landing pad" });
planetFloor("terran_wood", "/turf/open/floor/wood", TERRAN_AIR, { name: "wooden bridge" });
defineType("/turf/open/water/planetary", "/turf/open/water", { initialGasMix: TERRAN_AIR, baseturfs: { $type: F("dirt") }, desc: "Clear, cold stream water." });
planetFloor("snow", "/turf/open/floor/plating/asteroid/snow", TUNDRA_AIR, { slowdown: 1 });
planetFloor("ice", "/turf/open/floor/plating/ice", TUNDRA_AIR, { temperature: 245, baseturfs: { $type: F("snow") } });
planetFloor("tundra_pad", "/turf/open/floor/plating", TUNDRA_AIR, { name: "landing pad" });
planetFloor("ash", "/turf/open/floor/plating/asteroid", TOXIC_AIR, { name: "plasma-soaked dust", desc: "Fine dust, stained violet by the plasma in the air.", color: "#c8a6e6" });
planetFloor("toxic_plating", "/turf/open/floor/plating", TOXIC_AIR);
planetFloor("toxic_pad", "/turf/open/floor/plating", TOXIC_AIR, { name: "landing pad" });
planetFloor("toxic_plasmafloor", "/turf/open/floor/mineral/plasma", TOXIC_AIR);
planetFloor("sand", "/turf/open/floor/plating/beach/sand", DESERT_AIR, { name: "desert sand", desc: "Hot, fine sand, as far as the eye can see." });
planetFloor("desert_pad", "/turf/open/floor/plating", DESERT_AIR, { name: "landing pad" });
planetFloor("desert_plating", "/turf/open/floor/plating", DESERT_AIR);

/** The rock of each planet: plain, and with the asteroid's ores, mined out to the planet's floor */
const ORES: [string, number][] = [["iron", 40], ["plasma", 20], ["silver", 12], ["titanium", 11], ["gold", 10], ["uranium", 5], ["diamond", 1], ["bscrystal", 1]];
function planetRock(id: string, floor: string, air: string, parent = "/turf/closed/mineral", oreWeights: Record<string, number> = {}) {
  const common = { turfType: { $type: floor }, baseturfs: { $type: floor }, initialGasMix: air };
  defineType(`/turf/closed/mineral/planet/${id}`, parent, common);
  const chances: Record<string, number> = {};
  for (const [ore, w] of ORES) {
    const T = `/turf/closed/mineral/${ore}/planet/${id}`;
    defineType(T, `/turf/closed/mineral/${ore}`, common);
    chances[T] = oreWeights[ore] ?? w;
  }
  defineType(`/turf/closed/mineral/random/planet/${id}`, "/turf/closed/mineral/random", { ...common, mineralChance: 12, mineralSpawnChanceList: chances });
}
planetRock("terran", F("dirt"), TERRAN_AIR);
planetRock("tundra", F("snow"), TUNDRA_AIR, "/turf/closed/mineral/snowmountain");
planetRock("toxic", F("ash"), TOXIC_AIR, "/turf/closed/mineral", { plasma: 80 });
planetRock("desert", F("sand"), DESERT_AIR, "/turf/closed/mineral", { gold: 25, uranium: 10 });

/** The planets' areas: outside in daylight, and inside their buildings, which need no power */
const A = (id: string) => `/area/planet/${id}`;
defineType("/area/planet", "/area", {
  name: "Planet",
  iconState: "explored",
  hasGravity: 1,
  outdoors: true,
  requiresPower: true,
  alwaysUnpowered: true,
  poweralm: false,
  powerEnviron: false,
  powerEquip: false,
  powerLight: false,
  dynamicLighting: 0,
  ambientsounds: [],
  flags1: 0,
});
const LAVALAND_SOUNDS = ["sound/ambience/ambimine.ogg", "sound/ambience/ambicave.ogg", "sound/ambience/ambiruin.ogg", "sound/ambience/ambiruin2.ogg", "sound/ambience/ambidanger.ogg"];
function planetAreas(id: string, name: string, sounds: string[] = []) {
  defineType(A(id), "/area/planet", { name, ambientsounds: sounds });
  defineType(`${A(id)}/building`, A(id), { name: `${name} Settlement`, outdoors: false, requiresPower: false, alwaysUnpowered: false, powerEnviron: true, powerEquip: true, powerLight: true });
  defineType(`${A(id)}/ruin`, A(id), { name: `${name} Ruins`, outdoors: false, ambientsounds: LAVALAND_SOUNDS });
}
planetAreas("terran", "Verdance");
planetAreas("tundra", "Isenmark");
planetAreas("toxic", "Vesper IX", LAVALAND_SOUNDS);
planetAreas("desert", "Saffra", LAVALAND_SOUNDS);

// ---- what every planet has ----
/** Indestructible rock all round the edge, and mountains of the planet's rock inside it where the noise is high */
function edges(g: PlanetGrid, seed: number, wall: string, rock: string, band = 14) {
  for (let y = 1; y <= g.h; y++) {
    for (let x = 1; x <= g.w; x++) {
      const d = Math.min(x - 1, y - 1, g.w - x, g.h - y);
      if (d < 3) g.setTurf(x, y, wall);
      else if (d < band && fbm(x, y, 9, seed + 50) > 0.38 + (d / band) * 0.3) g.setTurf(x, y, rock);
    }
  }
}

/** Rocky hills scattered inside */
function hills(g: PlanetGrid, seed: number, rock: string, threshold: number, ground: (t: string) => boolean) {
  for (let y = 4; y <= g.h - 3; y++) {
    for (let x = 4; x <= g.w - 3; x++) {
      if (ground(g.getTurf(x, y)!) && fbm(x, y, 14, seed + 90) > threshold) g.setTurf(x, y, rock);
    }
  }
}

/** The landing pad, its bottom edge at py and its port in the middle; ground cleared around it */
function landingPad(g: PlanetGrid, px: number, py: number, floor: string, id: string, name: string, area: string) {
  for (let y = py - 2; y < py + PAD.height + 2; y++) {
    for (let x = px - PAD.dwidth - 2; x < px - PAD.dwidth + PAD.width + 2; x++) {
      if (!g.inside(x, y)) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, floor);
      g.setArea(x, y, area);
    }
  }
  g.add(px, py + PAD.dheight, "/obj/docking_port/stationary", { id, name, dir: NORTH, ...PAD });
}

/** Things scattered on free ground: each tile has the chance the function gives it */
function scatter(g: PlanetGrid, ground: (t: string) => boolean, chance: (x: number, y: number) => number, what: () => string) {
  for (let y = 4; y <= g.h - 3; y++) {
    for (let x = 4; x <= g.w - 3; x++) {
      if (g.free(x, y, ground) && Math.random() < chance(x, y)) g.add(x, y, what());
    }
  }
}

/** A clear patch of ground for a prefab: no rock, nothing in the way */
function clearFor(g: PlanetGrid, x0: number, y0: number, w: number, h: number, floor: string, area: string) {
  for (let y = y0 - 1; y <= y0 + h; y++) {
    for (let x = x0 - 1; x <= x0 + w; x++) {
      if (!g.inside(x, y)) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, floor);
      g.setArea(x, y, area);
    }
  }
}

const spawner = (type: string, group: string) => ({ type, vars: { budgetGroup: group } });

// ================= Verdance: woods, a stream and the colony =================
function buildTerran(g: PlanetGrid, seed: number) {
  const grass = F("grass");
  const dirt = F("dirt");
  const water = "/turf/open/water/planetary";
  const area = A("terran");
  const isGround = (t: string) => t === grass || t === dirt;
  edges(g, seed, "/turf/closed/indestructible/rock", "/turf/closed/mineral/random/planet/terran");
  hills(g, seed, "/turf/closed/mineral/random/planet/terran", 0.74, isGround);
  // Dirt in the open, where the grass thins
  for (let y = 4; y <= g.h - 3; y++) for (let x = 4; x <= g.w - 3; x++) if (g.getTurf(x, y) === grass && fbm(x, y, 7, seed + 7) < 0.3) g.setTurf(x, y, dirt);
  // The stream, wandering from the north edge to the south
  let sx = rand(40, g.w - 40);
  for (let y = g.h - 3; y >= 4; y--) {
    sx += Math.round((valueNoise(0, y, 9, seed + 3) - 0.5) * 3);
    sx = Math.max(10, Math.min(g.w - 10, sx));
    const width = 2 + (valueNoise(5, y, 13, seed + 4) > 0.6 ? 1 : 0);
    for (let dx = -1; dx <= width; dx++) {
      const x = sx + dx;
      if (dx === -1 || dx === width) {
        if (isGround(g.getTurf(x, y) ?? "")) g.setTurf(x, y, dirt);
      } else g.setTurf(x, y, water);
    }
  }
  // The woods: trees thick where the noise says forest, bushes and flowers everywhere
  const forest = (x: number, y: number) => fbm(x, y, 18, seed + 11);
  scatter(g, isGround, (x, y) => (forest(x, y) > 0.55 ? 0.35 : 0.015), () => pick(["/obj/structure/flora/tree/jungle/small", "/obj/structure/flora/tree/pine", "/obj/structure/flora/tree/jungle/small"]));
  scatter(g, isGround, () => 0.08, () => pick(["/obj/structure/flora/ausbushes/sparsegrass", "/obj/structure/flora/ausbushes/fullgrass", "/obj/structure/flora/ausbushes/brflowers", "/obj/structure/flora/ausbushes/ppflowers", "/obj/structure/flora/ausbushes/leafybush", "/obj/structure/flora/ausbushes/fernybush", "/obj/structure/flora/rock/pile"]));
  // The pad in the south, the colony beside the stream north of it
  const px = Math.round(g.w / 2);
  landingPad(g, px, 12, F("terran_pad"), "verdance_pad", "Verdance colony landing pad", area);
  const cx = px - 12;
  const cy = 12 + PAD.height + 6;
  clearFor(g, cx, cy, 26, 18, grass, area);
  terranColony(g, cx, cy);
  // A bridge wherever the stream crosses the colony's road
  for (let x = 4; x <= g.w - 3; x++) {
    const y = cy - 2;
    if (g.getTurf(x, y) === water) g.setTurf(x, y, F("terran_wood"));
  }
}

function terranColony(g: PlanetGrid, x0: number, y0: number) {
  const house = `${A("terran")}/building`;
  const wall = "/turf/closed/wall/mineral/wood";
  const wood = "/turf/open/floor/wood";
  const group = "verdance_colony";
  const legend: Record<string, Legend> = {
    "#": { turf: wall, area: house, clear: true },
    "_": { turf: wood, area: house, clear: true },
    ",": { turf: F("dirt"), clear: true },
    D: { turf: wood, area: house, clear: true, objs: ["/obj/structure/mineral_door/wood"] },
    M: { turf: wood, area: house, clear: true, objs: [spawner("/obj/effect/mob_spawn/human/colonist/mayor", group)] },
    S: { turf: wood, area: house, clear: true, objs: [spawner("/obj/effect/mob_spawn/human/colonist", group)] },
    b: { turf: wood, area: house, clear: true, objs: ["/obj/structure/bed", "/obj/item/bedsheet"] },
    t: { turf: wood, area: house, clear: true, objs: ["/obj/structure/table/wood", "/obj/item/paper", "/obj/item/pen", { type: "/obj/item/stamp", vars: { name: "colony mayor's rubber stamp" } }] },
    T: { turf: wood, area: house, clear: true, objs: ["/obj/structure/table/wood", "/obj/item/reagent_containers/food/snacks/grown/wheat", "/obj/item/kitchen/knife"] },
    c: { turf: wood, area: house, clear: true, objs: [{ type: "/obj/structure/chair/wood", vars: { dir: NORTH } }] },
    p: { turf: F("dirt"), clear: true, objs: ["/obj/machinery/hydroponics/soil"] },
    k: { turf: wood, area: house, clear: true, objs: ["/obj/structure/closet/crate/wooden", "/obj/item/stack/sheet/metal/fifty", "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/sheet/mineral/wood/fifty", "/obj/item/stack/rods/fifty"] },
    r: { turf: wood, area: house, clear: true, objs: ["/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/shovel/spade", "/obj/item/cultivator", "/obj/item/hatchet", "/obj/item/storage/bag/plants", "/obj/item/reagent_containers/glass/bucket"] },
    s: { turf: wood, area: house, clear: true, objs: ["/obj/structure/table/wood", "/obj/item/seeds/wheat", "/obj/item/seeds/potato", "/obj/item/seeds/carrot", "/obj/item/seeds/tomato", "/obj/item/seeds/corn", "/obj/item/seeds/apple"] },
    x: { turf: wood, area: house, clear: true, objs: ["/obj/machinery/seed_extractor"] },
    G: { turf: wood, area: house, clear: true, objs: ["/obj/machinery/biogenerator"] },
    w: { turf: F("dirt"), clear: true, objs: ["/obj/structure/reagent_dispensers/watertank"] },
    f: { turf: F("dirt"), clear: true, objs: ["/obj/structure/bonfire"] },
  };
  g.stamp(x0, y0, [
    "..........................",
    ".#######.....##########...",
    ".#M____#.....#S__S__S_#...",
    ".#_ct__#.....#________#...",
    ".#_____#.....#b__b__b_#...",
    ".#_____#.....#________#...",
    ".###D###.....#####D####...",
    "....,,,,,,,,,,,,,,,,,.....",
    "....,..pppp.....,.........",
    "....,..pppp.....,..######.",
    "....,..pppp..f..,..#kr__#.",
    "....,...........,..#x_G_#.",
    "....,,,,,,,,,,,,,,,D____#.",
    "....w..............#s_T_#.",
    "...................######.",
    "..........................",
  ], legend);
}

// ================= Isenmark: a frozen forest and the igloos =================
function buildTundra(g: PlanetGrid, seed: number) {
  const snow = F("snow");
  const area = A("tundra");
  const isGround = (t: string) => t === snow;
  edges(g, seed, "/turf/closed/indestructible/rock/snow", "/turf/closed/mineral/planet/tundra");
  hills(g, seed, "/turf/closed/mineral/random/planet/tundra", 0.75, isGround);
  // Frozen lakes
  for (let y = 4; y <= g.h - 3; y++) for (let x = 4; x <= g.w - 3; x++) if (g.getTurf(x, y) === snow && fbm(x, y, 16, seed + 21) < 0.27) g.setTurf(x, y, F("ice"));
  const forest = (x: number, y: number) => fbm(x, y, 16, seed + 13);
  scatter(g, isGround, (x, y) => (forest(x, y) > 0.5 ? 0.3 : 0.02), () => pick(["/obj/structure/flora/tree/pine", "/obj/structure/flora/tree/pine", "/obj/structure/flora/tree/dead"]));
  scatter(g, isGround, () => 0.05, () => pick(["/obj/structure/flora/grass/both", "/obj/structure/flora/grass/brown", "/obj/structure/flora/grass/green", "/obj/structure/flora/rock/icy", "/obj/structure/flora/rock/pile/icy", "/obj/structure/flora/stump"]));
  const px = Math.round(g.w / 2) + rand(-20, 20);
  landingPad(g, px, 12, F("tundra_pad"), "isenmark_pad", "Isenmark landing field", area);
  // The settlement: three igloos round a fire, away from the pad
  const vx = Math.min(g.w - 40, Math.max(12, px + pick([-45, 30])));
  const vy = 12 + PAD.height + 12;
  clearFor(g, vx, vy, 26, 20, snow, area);
  tundraVillage(g, vx, vy);
}

function tundraVillage(g: PlanetGrid, x0: number, y0: number) {
  const inside = `${A("tundra")}/building`;
  const wall = "/turf/closed/wall/mineral/snow";
  const floor = "/turf/open/floor/wood";
  const group = "isenmark_settlers";
  const legend: Record<string, Legend> = {
    "#": { turf: wall, area: inside, clear: true },
    "_": { turf: floor, area: inside, clear: true },
    D: { turf: floor, area: inside, clear: true, objs: ["/obj/structure/mineral_door/wood"] },
    S: { turf: floor, area: inside, clear: true, objs: [spawner("/obj/effect/mob_spawn/human/tundra_settler", group)] },
    b: { turf: floor, area: inside, clear: true, objs: ["/obj/structure/bed", "/obj/item/bedsheet/brown"] },
    h: { turf: floor, area: inside, clear: true, objs: ["/obj/structure/fireplace"] },
    k: { turf: floor, area: inside, clear: true, objs: ["/obj/structure/closet/crate/wooden", "/obj/item/clothing/suit/hooded/wintercoat", "/obj/item/clothing/shoes/winterboots", "/obj/item/twohanded/spear", "/obj/item/hatchet", "/obj/item/flashlight/lantern"] },
    m: { turf: floor, area: inside, clear: true, objs: ["/obj/structure/table/wood", "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/item/reagent_containers/food/snacks/meat/slab", "/obj/item/kitchen/knife"] },
    f: { turf: F("snow"), clear: true, objs: ["/obj/structure/bonfire/prelit"] },
    l: { turf: F("snow"), clear: true, objs: ["/obj/item/stack/sheet/mineral/wood/fifty"] },
  };
  const igloo = ["..###..", ".#___#.", "#__S__#", "#_b_k_#", "#__h__#", ".#_m_#.", "..#D#.."];
  g.stamp(x0, y0 + 12, igloo, legend);
  g.stamp(x0 + 9, y0 + 13, igloo, legend);
  g.stamp(x0 + 18, y0 + 12, igloo, legend);
  g.stamp(x0 + 12, y0 + 6, ["f.l"], legend);
}

// ================= Vesper IX: plasma, and what was left there =================
function buildToxic(g: PlanetGrid, seed: number) {
  const ash = F("ash");
  const area = A("toxic");
  const isGround = (t: string) => t === ash;
  edges(g, seed, "/turf/closed/indestructible/rock", "/turf/closed/mineral/random/planet/toxic", 16);
  hills(g, seed, "/turf/closed/mineral/random/planet/toxic", 0.68, isGround);
  scatter(g, isGround, () => 0.03, () => pick(["/obj/structure/flora/rock", "/obj/structure/flora/rock/pile"]));
  const px = Math.round(g.w / 2);
  landingPad(g, px, 12, F("toxic_pad"), "vesper_pad", "Vesper IX landing pad", area);
  // Nanotrasen's works west of the pad, the plasmamen's ruins further off to the east
  const wx = Math.max(10, px - PAD.dwidth - 26);
  const wy = 12 + PAD.height + 4;
  clearFor(g, wx, wy, 20, 13, ash, area);
  toxicWorks(g, wx, wy);
  const rx = Math.min(g.w - 26, px + 30);
  const ry = g.h - 40;
  clearFor(g, rx, ry, 16, 13, ash, area);
  plasmamanRuins(g, rx, ry);
}

function toxicWorks(g: PlanetGrid, x0: number, y0: number) {
  const ruin = `${A("toxic")}/ruin`;
  const plating = F("toxic_plating");
  const legend: Record<string, Legend> = {
    "#": { turf: "/turf/closed/wall/r_wall", area: ruin, clear: true },
    g: { turf: plating, area: ruin, clear: true, objs: ["/obj/structure/girder/reinforced"] },
    "_": { turf: plating, area: ruin, clear: true },
    c: { turf: plating, area: ruin, clear: true, objs: ["/obj/machinery/portable_atmospherics/canister/toxins"] },
    m: { turf: plating, area: ruin, clear: true, objs: ["/obj/structure/frame/machine"] },
    o: { turf: plating, area: ruin, clear: true, objs: ["/obj/structure/frame/computer"] },
    k: { turf: plating, area: ruin, clear: true, objs: ["/obj/structure/closet/crate/engineering", { type: "/obj/item/stack/sheet/mineral/plasma", vars: { amount: 30 } }, "/obj/item/pickaxe", "/obj/item/gps/mining"] },
    p: { turf: plating, area: ruin, clear: true, objs: ["/obj/machinery/power/port_gen/pacman"] },
    r: { turf: plating, area: ruin, clear: true, objs: ["/obj/effect/decal/remains/human", "/obj/item/clothing/mask/gas"] },
    s: { turf: plating, area: ruin, clear: true, objs: ["/obj/structure/sign/warning/nosmoking"] },
    d: { turf: plating, area: ruin, clear: true, objs: ["/obj/effect/decal/cleanable/dirt"] },
  };
  g.stamp(x0, y0, [
    "####g#####g#####g###",
    "#c_c_d_m_m_d__o__o_#",
    "#______d_______d___g",
    "#c_c__k____r_______#",
    "g__d___________k___#",
    "#__m___________p___#",
    "#_d____o__d____p__d#",
    "##g#______####g#####",
    "...#__d___#.........",
    "...#_k____s.........",
    "...###g####.........",
  ], legend);
}

function plasmamanRuins(g: PlanetGrid, x0: number, y0: number) {
  const ruin = `${A("toxic")}/ruin`;
  const floor = F("toxic_plasmafloor");
  const group = "vesper_plasmamen";
  const legend: Record<string, Legend> = {
    "#": { turf: "/turf/closed/wall/mineral/plasma", area: ruin, clear: true },
    "_": { turf: floor, area: ruin, clear: true },
    "x": { turf: F("ash"), area: ruin, clear: true, objs: ["/obj/structure/flora/rock/pile"] },
    S: { turf: floor, area: ruin, clear: true, objs: [spawner("/obj/effect/mob_spawn/human/plasmaman_native", group)] },
    t: { turf: floor, area: ruin, clear: true, objs: ["/obj/structure/table", "/obj/item/stack/sheet/mineral/plasma"] },
    b: { turf: floor, area: ruin, clear: true, objs: ["/obj/structure/bed"] },
    k: { turf: floor, area: ruin, clear: true, objs: ["/obj/structure/closet/crate", "/obj/item/tank/internals/plasmaman/belt/full", "/obj/item/clothing/under/plasmaman", "/obj/item/clothing/head/helmet/space/plasmaman"] },
  };
  g.stamp(x0, y0, [
    "..##########....",
    ".#__________#...",
    "#__S_____b___#..",
    "#__t___x_____#..",
    "#____#####___#..",
    "#__S_#...#_b_#..",
    "#____#...#___#..",
    ".#k__x...x__k#..",
    "..####...####...",
  ], legend);
}

// ================= Saffra: sand, and the spice =================
function buildDesert(g: PlanetGrid, seed: number) {
  const sand = F("sand");
  const area = A("desert");
  const isGround = (t: string) => t === sand;
  edges(g, seed, "/turf/closed/indestructible/rock", "/turf/closed/mineral/random/planet/desert", 10);
  hills(g, seed, "/turf/closed/mineral/random/planet/desert", 0.72, isGround);
  // The spice blooms in fields where the noise is high
  const field = (x: number, y: number) => fbm(x, y, 11, seed + 31);
  scatter(g, isGround, (x, y) => (field(x, y) > 0.62 ? 0.45 : 0), () => "/obj/structure/spice_deposit");
  scatter(g, isGround, () => 0.01, () => pick(["/obj/structure/flora/rock", "/obj/structure/flora/rock/pile", "/obj/effect/decal/remains/human"]));
  const px = Math.round(g.w / 2) + rand(-15, 15);
  landingPad(g, px, 12, F("desert_pad"), "saffra_pad", "Saffra landing pad", area);
  // A harvester that came for the spice and never left
  const wx = Math.max(10, Math.min(g.w - 22, px + pick([-40, 30])));
  const wy = 12 + PAD.height + rand(10, 30);
  clearFor(g, wx, wy, 14, 8, sand, area);
  harvesterWreck(g, wx, wy);
}

function harvesterWreck(g: PlanetGrid, x0: number, y0: number) {
  const ruin = `${A("desert")}/ruin`;
  const plating = F("desert_plating");
  const legend: Record<string, Legend> = {
    "#": { turf: "/turf/closed/wall/mineral/titanium", area: ruin, clear: true },
    "_": { turf: plating, area: ruin, clear: true },
    g: { turf: plating, area: ruin, clear: true, objs: ["/obj/structure/girder"] },
    s: { turf: plating, area: ruin, clear: true, objs: ["/obj/item/reagent_containers/food/snacks/spice", "/obj/item/reagent_containers/food/snacks/spice"] },
    k: { turf: plating, area: ruin, clear: true, objs: ["/obj/structure/closet/crate", "/obj/item/reagent_containers/food/snacks/spice", "/obj/item/gps", "/obj/item/storage/box/survival", "/obj/item/shovel"] },
    r: { turf: plating, area: ruin, clear: true, objs: ["/obj/effect/decal/remains/human", "/obj/item/paper/spice_journal"] },
    e: { turf: plating, area: ruin, clear: true, objs: ["/obj/structure/shuttle/engine/propulsion/burst"] },
  };
  g.stamp(x0, y0, [
    "..####g###....",
    ".#__s___k_#...",
    "e____r____g...",
    ".#_s___s__#...",
    "..##g#####....",
  ], legend);
}

export const PLANETS: PlanetDef[] = [
  {
    id: "verdance", name: "Verdance", desc: "A temperate world of woods and running water, with a Nanotrasen farming colony.", color: "#5ed36a", symbol: "&#9679;", atmos: TERRAN_AIR, ground: F("grass"), area: A("terran"), build: buildTerran,
    survey: ["Breathable atmosphere, standard pressure and temperature.", "Extensive forest cover and a freshwater stream.", "Settlement: a Nanotrasen agricultural colony, four registered colonists."],
  },
  {
    id: "isenmark", name: "Isenmark", desc: "A frozen, wooded world. An independent settlement keeps to itself.", color: "#bfe9ff", symbol: "&#9679;", atmos: TUNDRA_AIR, ground: F("snow"), area: A("tundra"), build: buildTundra,
    survey: ["Breathable atmosphere, well below freezing: cold weather gear advised.", "Pine forest and frozen lakes.", "Settlement: unregistered, independent. The inhabitants are not known to speak Galactic Common."],
  },
  {
    id: "vesper", name: "Vesper IX", desc: "A world under a sky of plasma. Nanotrasen mined it once.", color: "#c069ff", symbol: "&#9679;", atmos: TOXIC_AIR, ground: F("ash"), area: A("toxic"), build: buildToxic,
    survey: ["Toxic atmosphere: plasma, no oxygen. Internals required; plasmamen excepted.", "Rich plasma deposits.", "Structures: an abandoned Nanotrasen extraction site, and older ruins of unknown make."],
  },
  {
    id: "saffra", name: "Saffra", desc: "A hot desert world. The sand is streaked with orange.", color: "#ffb347", symbol: "&#9679;", atmos: DESERT_AIR, ground: F("sand"), area: A("desert"), build: buildDesert,
    survey: ["Breathable atmosphere, hot.", "Dune fields. Spectral lines of an unknown organic compound, concentrated in orange deposits.", "Structures: one wrecked vessel."],
  },
];

/** The planets' levels, by planet */
export const planetLevels = new Map<string, Level>();

/** Every planet made and loaded, each on its own level */
export function loadPlanets(): Map<string, Level> {
  const out = planetLevels;
  for (const P of PLANETS) {
    const started = Date.now();
    const g = new PlanetGrid(PLANET_SIZE, PLANET_SIZE, P.ground, P.area);
    P.build(g, rand(1, 1_000_000));
    const [lvl] = world.loadMap(g.toMap(P.name), PLANET_TRAIT);
    out.set(P.id, lvl);
    info(`planet ${P.name}: z${lvl.z} in ${Date.now() - started}ms`);
  }
  return out;
}

/** The air of a planet, as the survey reads it */
export function describeAtmos(gas: string): string {
  const parts = Object.fromEntries(gas.split(";").map((kv) => kv.split("=")));
  const t = Number(parts.TEMP ?? 293.15);
  const gases = Object.entries(parts).filter(([k]) => k !== "TEMP");
  const total = gases.reduce((n, [, v]) => n + Number(v), 0) || 1;
  const names: Record<string, string> = { o2: "oxygen", n2: "nitrogen", co2: "carbon dioxide", plasma: "plasma", n2o: "nitrous oxide" };
  const mix = gases.map(([k, v]) => `${Math.round((Number(v) / total) * 100)}% ${names[k] ?? k}`).join(", ");
  return `${mix}; ${Math.round(t - 273.15)}&deg;C`;
}

