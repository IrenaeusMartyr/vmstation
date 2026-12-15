// random ruins, like the original seedRuins: a handful of space ruins scattered around Deep Space and a few lava
// ruins stamped onto lavaland's unexplored wastes. every round's a bit different out there
import fs from "node:fs";
import path from "node:path";
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import type { Level } from "../engine/world";
import { DATA } from "../config";
import { log, LogCategory } from "../log";
import { shuffle } from "./util";
import { subtypesOf, resolvedVars, typeExists } from "../engine/typetree";
import { settings } from "../config";

interface Ruin {
  file: string;
  w: number;
  h: number;
}

function ruinsIn(dir: string, skip: string[] = []): Ruin[] {
  const full = path.join(DATA, "maps", dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full).filter((f) => f.endsWith(".json") && !skip.includes(f)).map((f) => {
    // Just the size from the header, no need to parse the whole thing
    const head = fs.readFileSync(path.join(full, f), "utf8").slice(0, 200);
    const m = head.match(/"size": \[(\d+), (\d+)/);
    return { file: `${dir}/${f}`, w: Number(m?.[1] ?? 0), h: Number(m?.[2] ?? 0) };
  }).filter((r) => r.w > 0 && r.h > 0);
}

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box, pad = 4) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/** Space ruins for a fresh empty space level: seedRuins() on SPACE_BUDGET with the ruin datums' costs, always-place
 * ruins first. Returns [file, x, y] for loadSpaceLevel. `fixed` ruins (the DJ station) are always there */
export function pickSpaceRuins(width: number, height: number, fixed: [string, number, number][], budget = settings.game.spaceBudget): [string, number, number][] {
  const taken: Box[] = fixed.map(([f, x, y]) => {
    const r = ruinsIn("RandomRuins/SpaceRuins").find((r) => r.file === f);
    return { x, y, w: r?.w ?? 20, h: r?.h ?? 20 };
  });
  const out: [string, number, number][] = [...fixed];
  const templates = ruinTemplates("/datum/map_template/ruin/space", "RandomRuins/SpaceRuins").filter((r) => !fixed.some(([f]) => f === r.file));
  const forced = templates.filter((r) => r.alwaysPlace && r.cost <= budget);
  let available = new Map(templates.filter((r) => !r.unpickable && r.cost <= budget).map((r) => [r, r.placementWeight] as const));
  const edge = 7 + 15;
  const place = (r: RuinTemplate) => {
    for (let tries = 0; tries < PLACEMENT_TRIES; tries++) {
      if (width - 2 * edge - r.w < 0 || height - 2 * edge - r.h < 0) return false;
      const box = { x: edge + Math.floor(Math.random() * (width - 2 * edge - r.w)), y: edge + Math.floor(Math.random() * (height - 2 * edge - r.h)), w: r.w, h: r.h };
      if (taken.some((t) => overlaps(t, box, 0))) continue;
      taken.push(box);
      out.push([r.file, box.x, box.y]);
      return true;
    }
    return false;
  };
  while (budget > 0 && (available.size || forced.length)) {
    let r: RuinTemplate;
    if (forced.length) r = forced.shift()!;
    else {
      const total = [...available.values()].reduce((a, b) => a + b, 0);
      let roll = Math.random() * total;
      r = [...available.keys()][0];
      for (const [k, w] of available) if ((roll -= w) <= 0) {
        r = k;
        break;
      }
    }
    if (!place(r)) {
      for (const k of [...available.keys()]) if (k.id === r.id) available.delete(k);
      continue;
    }
    budget -= r.cost;
    if (!r.allowDuplicates) for (const k of [...available.keys()]) if (k.id === r.id) available.delete(k);
    for (const bad of r.neverSpawnWith) for (const k of [...available.keys()]) if (k.path === bad || k.path.startsWith(`${bad}/`)) available.delete(k);
    available = new Map([...available].filter(([k]) => k.cost <= budget));
  }
  log(LogCategory.Game, `space ruins: ${out.length - fixed.length} placed, ${budget} budget left`);
  return out;
}

const PLACEMENT_TRIES = 100;

// ---- seedRuins() (modules/mapping/ruins.dm), for lavaland ----
const TRANSITIONEDGE = 7;
const SPACERUIN_MAP_EDGE_PAD = 15;

/** /datum/map_template/ruin */
export interface RuinTemplate {
  path: string;
  name: string;
  id: string;
  file: string;
  w: number;
  h: number;
  cost: number;
  alwaysPlace: boolean;
  unpickable: boolean;
  placementWeight: number;
  allowDuplicates: boolean;
  neverSpawnWith: string[];
  description: string;
}

/** GLOB.ruin_landmarks: /obj/effect/landmark/ruin, each with the template placed there */
export const ruinLandmarks: (Atom & { ruinTemplate?: RuinTemplate })[] = [];
const pathList = (v: unknown): string[] => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.keys(v) : []).map((x) => (typeof x === "string" ? x : (x as { $type?: string }).$type ?? "")).filter(Boolean);

/** Every ruin datum under a template type whose map we have */
export function ruinTemplates(base: string, dir: string): RuinTemplate[] {
  // BYOND finds a map file whatever capitals the template spelled it with (thederelict.dmm is TheDerelict.dmm on disk)
  const sizes = new Map(ruinsIn(dir).map((r) => [path.basename(r.file).toLowerCase(), r]));
  const out: RuinTemplate[] = [];
  for (const p of subtypesOf(base)) {
    const v = resolvedVars(p);
    if (typeof v.suffix !== "string" || !v.suffix) continue;
    const r = sizes.get(v.suffix.replace(/\.dmm$/i, ".json").toLowerCase());
    if (!r) continue;
    out.push({
      path: p,
      name: String(v.name ?? p),
      id: String(v.mapId ?? v.id ?? p),
      file: r.file,
      w: r.w,
      h: r.h,
      cost: Number(v.cost ?? 0),
      alwaysPlace: !!v.alwaysPlace,
      unpickable: !!v.unpickable,
      placementWeight: Number(v.placementWeight ?? 1),
      allowDuplicates: v.allowDuplicates !== false && v.allowDuplicates !== 0,
      neverSpawnWith: pathList(v.neverSpawnWith),
      description: String(v.description ?? ""),
    });
  }
  return out;
}

/** turf flag NO_RUINS_1: already part of a ruin */
const noRuins = new Set<string>();

/** try_to_place(): a random spot well inside the level where every turf is in the allowed area */
function tryToPlace(r: RuinTemplate, lvl: Level, allowed: string): boolean {
  for (let sanity = PLACEMENT_TRIES; sanity > 0; sanity--) {
    const wb = TRANSITIONEDGE + SPACERUIN_MAP_EDGE_PAD + Math.round(r.w / 2);
    const hb = TRANSITIONEDGE + SPACERUIN_MAP_EDGE_PAD + Math.round(r.h / 2);
    if (lvl.width - wb < wb || lvl.height - hb < hb) return false;
    const cx = wb + Math.floor(Math.random() * (lvl.width - 2 * wb + 1));
    const cy = hb + Math.floor(Math.random() * (lvl.height - 2 * hb + 1));
    // get_affected_turfs(central_turf, centered = TRUE)
    const x0 = cx - Math.round(r.w / 2);
    const y0 = cy - Math.round(r.h / 2);
    let valid = true;
    const turfs = [];
    for (let x = x0; x < x0 + r.w && valid; x++) {
      for (let y = y0; y < y0 + r.h; y++) {
        const t = world.turfAt(x, y, lvl.z);
        if (!t || !(t.area.type === allowed || t.area.type.startsWith(`${allowed}/`)) || noRuins.has(`${x},${y},${lvl.z}`)) {
          valid = false;
          break;
        }
        turfs.push(t);
      }
    }
    if (!valid) continue;
    // Monsters and ash plants already there get out of the way
    for (const t of turfs) for (const c of [...t.contents]) if (c.isType("/mob/living/simple_animal") || c.isType("/obj/structure/flora/ash")) c.qdel();
    world.placeTemplate(r.file, x0, y0, lvl.z);
    for (const t of turfs) noRuins.add(`${t.x},${t.y},${t.z}`);
    const mark = world.turfAt(cx, cy, lvl.z);
    if (mark && typeExists("/obj/effect/landmark/ruin")) {
      const landmark = world.spawn<Atom & { ruinTemplate?: RuinTemplate }>("/obj/effect/landmark/ruin", mark);
      landmark.name = r.name;
      landmark.ruinTemplate = r;
      ruinLandmarks.push(landmark);
    }
    log(LogCategory.Game, `Ruin "${r.name}" placed at (${cx}, ${cy}, ${lvl.z})`);
    return true;
  }
  return false;
}

/** seedRuins(): always-place ruins first, then weighted picks until the budget's spent */
export function seedRuins(lvl: Level, budget: number, allowed: string, templates: RuinTemplate[]) {
  const forced: RuinTemplate[] = [];
  let available = new Map<RuinTemplate, number>();
  for (const r of templates) {
    if (r.cost > budget) continue;
    if (r.alwaysPlace) forced.push(r);
    if (r.unpickable) continue;
    available.set(r, r.placementWeight);
  }
  const placed: string[] = [];
  while (budget > 0 && (available.size || forced.length)) {
    let pickRuin: RuinTemplate;
    const isForced = forced.length > 0;
    if (isForced) pickRuin = forced.shift()!;
    else {
      const total = [...available.values()].reduce((a, b) => a + b, 0);
      let roll = Math.random() * total;
      pickRuin = [...available.keys()][0];
      for (const [r, w] of available) {
        roll -= w;
        if (roll <= 0) {
          pickRuin = r;
          break;
        }
      }
    }
    const ok = tryToPlace(pickRuin, lvl, allowed);
    if (!ok) {
      for (const r of [...available.keys()]) if (r.id === pickRuin.id) available.delete(r);
      log(LogCategory.Game, `Failed to place ${pickRuin.name} ruin.`);
    } else {
      placed.push(pickRuin.name);
      budget -= pickRuin.cost;
      if (!pickRuin.allowDuplicates) for (const r of [...available.keys()]) if (r.id === pickRuin.id) available.delete(r);
      for (const bad of pickRuin.neverSpawnWith) for (const r of [...available.keys()]) if (r.path === bad || r.path.startsWith(`${bad}/`)) available.delete(r);
    }
    available = new Map([...available].filter(([r]) => r.cost <= budget));
  }
  log(LogCategory.Game, `Ruin loader finished with ${budget} left to spend: ${placed.join(", ")}`);
  return placed;
}

/** SSmapping: lavaland's ruins, in its unexplored wastes, on the LAVALAND_BUDGET */
export function placeLavaRuins(lvl: Level, budget = settings.game.lavalandBudget) {
  return seedRuins(lvl, budget, "/area/lavaland/surface/outdoors/unexplored", ruinTemplates("/datum/map_template/ruin/lavaland", "RandomRuins/LavaRuins"));
}
