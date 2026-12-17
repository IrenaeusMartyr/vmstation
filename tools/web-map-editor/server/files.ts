/** The files the editor works on: the maps under server/data/maps, the stamps, the type tree and the icon sheets */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MapDoc } from "../core/map";
import { kindOf, type TypeDef } from "../core/types";

export const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT = path.resolve(HERE, "../..");
export const MAPS = path.join(ROOT, "server/data/maps");
export const STAMPS = path.join(HERE, "stamps");
/** Where maps are saved, unless the game's own are to be changed */
export const SAVED_MAPS = path.join(HERE, "saved-maps");
export const TYPES = path.join(ROOT, "server/data/types");
export const ASSETS = path.join(ROOT, "client/public/assets");

/** What the request is refused with */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A folder of map files. Nothing outside it is read or written, whatever the path says */
export class MapFolder {
  constructor(readonly dir: string) {}

  private resolve(name: string): string {
    if (!/^[\w][\w .()+-]*(\/[\w][\w .()+-]*)*\.json$/.test(name)) throw new Refusal(400, "A map's name is letters, numbers, spaces, dots and dashes, and ends in .json");
    const full = path.join(this.dir, name);
    // A link in the folder could lead anywhere: the nearest folder that exists has to be in here for real
    if (!fs.existsSync(this.dir)) return full;
    let up = full;
    while (!fs.existsSync(up)) up = path.dirname(up);
    const real = fs.realpathSync(up);
    const home = fs.realpathSync(this.dir);
    if (real !== home && !real.startsWith(home + path.sep)) throw new Refusal(400, "That path leads out of the maps folder");
    return full;
  }

  /** Every map in the folder. The station configs beside them aren't maps */
  list(): { path: string; mtime: number; bytes: number }[] {
    const out: { path: string; mtime: number; bytes: number }[] = [];
    if (!fs.existsSync(this.dir)) return out;
    for (const e of fs.readdirSync(this.dir, { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || !e.name.endsWith(".json")) continue;
      const full = path.join(e.parentPath ?? e.path, e.name);
      const st = fs.statSync(full);
      if (st.size < 4096 && "map_file" in (readJson(full) as object)) continue;
      out.push({ path: path.relative(this.dir, full).split(path.sep).join("/"), mtime: st.mtimeMs, bytes: st.size });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  mtime(name: string): number | null {
    const full = this.resolve(name);
    return fs.existsSync(full) ? fs.statSync(full).mtimeMs : null;
  }

  read(name: string): { text: string; mtime: number } {
    const full = this.resolve(name);
    if (!fs.existsSync(full)) throw new Refusal(404, `There is no ${name}`);
    const mtime = fs.statSync(full).mtimeMs;
    return { text: fs.readFileSync(full, "utf8"), mtime };
  }

  /** Writes a map, if the file is still the one the editor last saw (`expect`, null for a new file, "any" to write over
   *  whatever is there). Goes through a temporary file, so there is never half a map */
  write(name: string, text: string, expect: number | null | "any"): number {
    const full = this.resolve(name);
    try {
      MapDoc.parse(text);
    } catch (e) {
      throw new Refusal(400, `Not saved: ${(e as Error).message}`);
    }
    if (expect !== "any" && this.mtime(name) !== expect) throw new Refusal(409, expect === null ? `${name} exists already` : `${name} was changed by something else since it was opened`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const tmp = `${full}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      fs.writeFileSync(tmp, text);
      if (fs.existsSync(full)) fs.chmodSync(tmp, fs.statSync(full).mode);
      fs.renameSync(tmp, full);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return fs.statSync(full).mtimeMs;
  }

  remove(name: string) {
    fs.rmSync(this.resolve(name));
  }
}

/** The game's maps with what was saved of them over them. Saving goes to a folder of its own: the game's are only read */
export class CopiedMaps {
  constructor(
    private readonly saved: MapFolder,
    private readonly game: MapFolder,
  ) {}

  list() {
    const saved = this.saved.list();
    const has = new Set(saved.map((m) => m.path));
    return [...saved, ...this.game.list().filter((m) => !has.has(m.path))].sort((a, b) => a.path.localeCompare(b.path));
  }
  mtime(name: string): number | null {
    return this.saved.mtime(name) ?? this.game.mtime(name);
  }
  read(name: string) {
    return (this.saved.mtime(name) === null ? this.game : this.saved).read(name);
  }
  write(name: string, text: string, expect: number | null | "any"): number {
    if (expect !== "any" && this.mtime(name) !== expect) throw new Refusal(409, expect === null ? `${name} exists already` : `${name} was changed by something else since it was opened`);
    return this.saved.write(name, text, "any");
  }
}

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
};

/** Every type the json has that can be on a map */
export function jsonTypes(): Record<string, TypeDef> {
  const out: Record<string, TypeDef> = {};
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".json") && !e.name.startsWith("_"))
        for (const [type, def] of Object.entries(readJson(p) as Record<string, TypeDef>)) {
          if (kindOf(type) === null && type !== "/atom" && type !== "/atom/movable" && type !== "/datum") continue;
          const name = def.vars?.name;
          if (typeof name === "string") def.vars.name = name.trim();
          out[type] = def;
        }
    }
  };
  walk(TYPES);
  return out;
}

/** Every icon sheet's layout in one go: [frame width, frame height, columns, {state: [offset, dirs, frames]}] */
export type Sheet = [number, number, number, Record<string, [number, number, number]>];
export function sheets(): Record<string, Sheet> {
  const out: Record<string, Sheet> = {};
  for (const icon of readJson(path.join(ASSETS, "icons/_index.json")) as string[]) {
    const meta = readJson(path.join(ASSETS, `${icon}.json`)) as { width?: number; height?: number; columns?: number; states?: Record<string, { offset: number; dirs: number; frames: number }> };
    if (!meta.states) continue;
    const states: Sheet[3] = {};
    for (const [name, s] of Object.entries(meta.states)) states[name] = [s.offset, s.dirs, s.frames];
    out[icon] = [meta.width ?? 32, meta.height ?? 32, meta.columns ?? 1, states];
  }
  return out;
}

/** When the game's code or types last changed, which is when what it answered before is out of date */
export function gameVersion(): string {
  let newest = 0;
  let count = 0;
  for (const dir of [path.join(ROOT, "server/src"), path.join(ROOT, "shared/src"), TYPES, path.join(HERE, "server")])
    for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      count++;
      newest = Math.max(newest, fs.statSync(path.join(e.parentPath ?? e.path, e.name)).mtimeMs);
    }
  return `${newest}/${count}`;
}
