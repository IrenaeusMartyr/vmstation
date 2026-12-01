// random ruins, like the original seedRuins: a handful of space ruins scattered around Deep Space and a few lava
// ruins stamped onto lavaland's unexplored wastes. every round's a bit different out there
import fs from "node:fs";
import path from "node:path";
import { world } from "../engine/world";
import type { Level } from "../engine/world";
import { DATA } from "../config";
import { log, LogCategory } from "../log";
import { shuffle } from "./util";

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

/** Space ruins for a fresh empty space level. Returns [file, x, y] for loadSpaceLevel */
export function pickSpaceRuins(width: number, height: number, fixed: [string, number, number][], budget = 8): [string, number, number][] {
  const taken: Box[] = fixed.map(([f, x, y]) => {
    const r = ruinsIn("RandomRuins/SpaceRuins").find((r) => r.file === f);
    return { x, y, w: r?.w ?? 20, h: r?.h ?? 20 };
  });
  const out: [string, number, number][] = [...fixed];
  const pool = shuffle(ruinsIn("RandomRuins/SpaceRuins", fixed.map(([f]) => path.basename(f))).filter((r) => r.w <= 70 && r.h <= 70));
  for (const r of pool) {
    if (out.length - fixed.length >= budget) break;
    for (let tries = 0; tries < 30; tries++) {
      const box = { x: 8 + Math.floor(Math.random() * (width - r.w - 16)), y: 8 + Math.floor(Math.random() * (height - r.h - 16)), w: r.w, h: r.h };
      if (taken.some((t) => overlaps(t, box))) continue;
      taken.push(box);
      out.push([r.file, box.x, box.y]);
      break;
    }
  }
  return out;
}

/** Lava ruins with a cost of 0, placed every round on top of the budget (the dwarf fortress, tgstation PR #27761) */
const FREE_LAVA_RUINS = ["lavaland_surface_dorffort.json"];

/** a few lava ruins onto lavaland, only where its all unexplored wasteland (never the mining base) */
export function placeLavaRuins(lvl: Level, budget = 5) {
  const ok = (x: number, y: number) => {
    const t = world.turfAt(x, y, lvl.z);
    return !!t && t.area.type.includes("/lavaland/surface/outdoors");
  };
  const placed: Box[] = [];
  const tryPlace = (r: Ruin, attempts: number) => {
    for (let tries = 0; tries < attempts; tries++) {
      const box = { x: 5 + Math.floor(Math.random() * (lvl.width - r.w - 10)), y: 5 + Math.floor(Math.random() * (lvl.height - r.h - 10)), w: r.w, h: r.h };
      if (placed.some((p) => overlaps(p, box, 8))) continue;
      // Check the corners and the middle are all wasteland, good enough
      const pts = [[box.x, box.y], [box.x + r.w - 1, box.y], [box.x, box.y + r.h - 1], [box.x + r.w - 1, box.y + r.h - 1], [box.x + (r.w >> 1), box.y + (r.h >> 1)]];
      if (!pts.every(([x, y]) => ok(x, y))) continue;
      world.placeTemplate(r.file, box.x, box.y, lvl.z);
      placed.push(box);
      return true;
    }
    return false;
  };
  const all = ruinsIn("RandomRuins/LavaRuins");
  let free = 0;
  for (const r of all.filter((r) => FREE_LAVA_RUINS.some((f) => r.file.endsWith(`/${f}`)))) if (tryPlace(r, 400)) free++;
  let n = 0;
  for (const r of shuffle(all.filter((r) => r.w <= 45 && r.h <= 45 && !FREE_LAVA_RUINS.some((f) => r.file.endsWith(`/${f}`))))) {
    if (n >= budget) break;
    if (tryPlace(r, 40)) n++;
  }
  log(LogCategory.Game, `lavaland ruins placed: ${n} (and ${free} free)`);
}
