// The world. holds every z-level, every atom by id, and the helpers that need to see
// the whole map (line of sight, hearing, spawning). There is only one world. Obviously
import fs from "node:fs";
import { EventEmitter } from "node:events";
import path from "node:path";
import type { FxPacket } from "@vmstation/shared";
import { DATA } from "../config";
import { info, warn, log } from "../log";
import { create, applyVars } from "./registry";
import type { Atom } from "./atom";
import { ChangeTurfFlag, type Turf } from "./turf";
import type { Area } from "./area";
import type { Movable } from "./movable";
import { MessageType, type Mob } from "./mob";
import type { Player } from "../net/player";
import { typeExists, isSubtype, defineType } from "./typetree";
import { ChatType } from "@vmstation/shared";
import { readJson } from "../util/json";
import { fireTimers, setTimerClock, TICK_LAG } from "./datum";
import { viewMask } from "./view";
import { gridOf, markTile, setGridLevels, TILE_MISSING, TILE_OPAQUE, type LevelGrid } from "./grids";

/** How many of visibleMask()'s answers are kept before they are all let go */
const MASKS_KEPT = 20000;
import { playSoundLocal, SOUND_RANGE, type SoundOptions } from "./sound";

export interface Level {
  z: number;
  name: string;
  /** "station", "centcom", "mining", "space", "away", "reserved" */
  trait: string;
  width: number;
  height: number;
  turfs: (Turf | null)[];
  /** ZTRAIT_UP: how many levels up the level above is (multi-z maps) */
  up?: number;
  /** ZTRAIT_DOWN: how many levels up the level below is (a negative number) */
  down?: number;
}

/** A level's ZTRAIT_UP and ZTRAIT_DOWN, as a map config gives them */
export interface LevelLinks {
  up?: number;
  down?: number;
}

export interface MapAtom {
  type: string;
  vars?: Record<string, unknown>;
}
export interface MapJson {
  name: string;
  size: [number, number, number];
  keys: Record<string, MapAtom[]>;
  levels: string[][];
}

/** The speech and emote systems plug in here (see game/speech.ts) so the engine doesn't import game code */
export interface SpeechSystem {
  say(speaker: Mob, message: string): void;
  /** atom/movable/say(): a thing that isn't a mob speaking, heard like anyone (runechat, radios) */
  thingSay(speaker: Movable, message: string, spans: string[], language: string | null): void;
  deadchat(speaker: Mob, message: string): void;
}
export interface EmoteSystem {
  run(mob: Mob, act: string, intentional: boolean, message?: string): void;
}

const EMPTY: ReadonlySet<never> = new Set();
/** Whoever sees invisible things of this level sees the darkness, and nothing in it */
const INVISIBILITY_LIGHTING = 20;
/** The lighting object's luminosity: a tile this dark has no light on it at all */
const DARK = 1e-6;

class World {
  levels: Level[] = [];
  atoms = new Map<number, Atom>();
  areas = new Map<string, Area>();
  players = new Set<Player>();
  /** The admins in the web admin panel (/admin). They are on the server but not in the game: no body, no ghost, no
   *  place in the lobby, and nothing in the round counts them (admin/web_panel.ts) */
  panels = new Set<Player>();
  /** Everyone connected: the players, and the admins in the web admin panel */
  clients(): Player[] {
    return [...this.players, ...this.panels];
  }
  /** The web admin panels whose map is open with this place in view: they read what is said and seen there */
  panelsWatching(source: Atom, range: number): Mob[] {
    if (!this.panels.size) return [];
    const c = source.getTurf();
    if (!c) return [];
    const out: Mob[] = [];
    for (const p of this.panels) {
      const t = p.watching ? p.eyeTurf() : null;
      if (t && p.mob && t.z === c.z && Math.abs(t.x - c.x) <= range && Math.abs(t.y - c.y) <= range) out.push(p.mob);
    }
    return out;
  }
  mobs = new Set<Mob>();
  doAfters = new Set<Mob>();
  /** Stuff currently flying through the air. SSthrowing moves it */
  flying = new Set<Movable>();
  /** Deciseconds since the server started. Like world.time */
  time = 0;
  tick = 0;
  startedAt = Date.now();
  /** Game wide events: "mobDeath", "roundStart", "roundEnd", "playerJoined" etc */
  /** The game wide hook bus. Lots of systems listen for the same events (roundStart has a dozen), that's fine */
  events = (() => {
    const e = new EventEmitter();
    e.setMaxListeners(200);
    return e;
  })();
  speech!: SpeechSystem;
  emotes!: EmoteSystem;
  /** Hooks the game layer fills in */
  ghostizeHook: ((mob: Mob, canReenter: boolean) => Mob | null) | null = null;
  /** return_air()'s pressure on a turf, in kPa */
  pressureAt: (t: Turf) => number = () => 101.325;
  /** atoms that want process() called. Machines etc register here via subsystems */
  pendingInit: Atom[] = [];
  /** Atoms spawned by map atoms while they initialised; they get lateInitialize() with the map's own */
  private spawnedDuringMapload: Atom[] = [];
  /** What map atoms made while initialising since the last call, for a loader's second pass (shuttle templates) */
  takeSpawnedDuringMapload(): Atom[] {
    const spawned = this.spawnedDuringMapload;
    this.spawnedDuringMapload = [];
    return spawned;
  }
  /** queue_smooth(): atoms waiting for SSicon_smooth to smooth them */
  readonly smoothQueue = new Set<Atom>();
  queueSmooth(A: Atom) {
    if (A.smooth) this.smoothQueue.add(A);
  }
  /** queue_smooth_neighbors(): everything smooth within a tile of it */
  queueSmoothNeighbors(A: Atom) {
    for (const T of this.turfsInRange(A, 1)) {
      if (T !== A) this.queueSmooth(T);
      for (const C of T.contents) if (C !== A) this.queueSmooth(C);
    }
  }
  loading = false;
  /** set while atoms placed by a map load initialise (Initialize(mapload) in the original) */
  mapload = false;

  // ---- levels ----
  addLevel(name: string, trait: string, width: number, height: number): Level {
    const z = this.levels.length + 1;
    const level: Level = { z, name, trait, width, height, turfs: new Array(width * height).fill(null) };
    this.levels.push(level);
    return level;
  }

  level(z: number): Level | undefined {
    return this.levels[z - 1];
  }

  levelsWithTrait(trait: string) {
    return this.levels.filter((l) => l.trait === trait);
  }

  get stationZ(): number {
    return this.levelsWithTrait("station")[0]?.z ?? 1;
  }

  /** SSmapping.get_turf_above(): the turf over this one, by the level's ZTRAIT_UP */
  turfAbove(T: Turf | null): Turf | null {
    const offset = T ? this.level(T.z)?.up : 0;
    return T && offset ? this.turfAt(T.x, T.y, T.z + offset) : null;
  }

  /** SSmapping.get_turf_below(): the turf under this one, by the level's ZTRAIT_DOWN */
  turfBelow(T: Turf | null): Turf | null {
    const offset = T ? this.level(T.z)?.down : 0;
    return T && offset ? this.turfAt(T.x, T.y, T.z + offset) : null;
  }

  turfAt(x: number, y: number, z: number): Turf | null {
    const lvl = this.levels[z - 1];
    if (!lvl || x < 1 || y < 1 || x > lvl.width || y > lvl.height) return null;
    return lvl.turfs[(y - 1) * lvl.width + (x - 1)];
  }

  // ---- atoms ----
  register(a: Atom) {
    this.atoms.set(a.id, a);
    // Index it under its class and every class above it, so finding all the consoles of a kind doesn't mean
    // walking every atom in the world (there are hundreds of thousands)
    for (let c = a.constructor; c && c !== Object; c = Object.getPrototypeOf(c)) {
      let set = this.byClass.get(c);
      if (!set) this.byClass.set(c, (set = new Set()));
      set.add(a);
    }
  }
  forget(a: Atom) {
    this.atoms.delete(a.id);
    for (let c = a.constructor; c && c !== Object; c = Object.getPrototypeOf(c)) this.byClass.get(c)?.delete(a);
  }
  private byClass = new Map<unknown, Set<Atom>>();
  /** Every live atom of this class or a subclass of it. Don't add or remove atoms while walking it */
  instancesOf<T extends Atom>(cls: abstract new (...args: never[]) => T): ReadonlySet<T> {
    return (this.byClass.get(cls) as Set<T> | undefined) ?? EMPTY;
  }
  get<T extends Atom = Atom>(id: number): T | undefined {
    return this.atoms.get(id) as T | undefined;
  }

  /** Make a thing at a place. Like new /obj/foo(loc). vars override typetree defaults */
  spawn<T extends Atom = Atom>(type: string, loc: Atom | null, vars?: Record<string, unknown>): T {
    // a path written with a trailing slash is the same type, as in DM
    if (type.length > 1 && type.endsWith("/")) type = type.slice(0, -1);
    if (!typeExists(type)) warn(`spawning unknown type ${type}; using a generic atom`);
    if (isSubtype(type, "/turf")) {
      const t = loc?.getTurf();
      if (!t) throw new Error("can't spawn a turf in nullspace");
      return this.changeTurf(t, type, vars) as unknown as T;
    }
    if (isSubtype(type, "/area")) return this.getArea(type) as unknown as T;
    const thing = create<T>(type, vars);
    this.register(thing);
    if (loc) (thing as unknown as Movable).setLoc(loc, false);
    if (this.loading) this.pendingInit.push(thing);
    else {
      // Made by something initialising off the map (a window spawner's windows): it gets the second pass too
      if (this.mapload) this.spawnedDuringMapload.push(thing);
      thing.initialize();
    }
    // For whatever wants to know about everything made from now on (RPG loot)
    if (this.events.listenerCount("atomSpawned")) this.events.emit("atomSpawned", thing);
    return thing;
  }

  /** areas are singletons per type */
  getArea(type: string, vars?: Record<string, unknown>): Area {
    // A map can var-edit an area (its name): in BYOND that's a separate area instance from the plain type
    const key = typeof vars?.name === "string" ? `${type}#${vars.name}` : type;
    let a = this.areas.get(key);
    if (!a) {
      a = create<Area>(type, vars);
      this.register(a);
      this.areas.set(key, a);
      if (this.loading) this.pendingInit.push(a);
      else a.initialize();
    }
    return a;
  }

  /** Swap a turf for a different type. contents stay, the old turf is gone forever. */
  changeTurf(old: Turf, newType: string, vars?: Record<string, unknown>, flags = 0, newBaseturfs?: string | string[]): Turf {
    const lvl = this.level(old.z)!;
    // The bottom of every stack is the z-level's own base turf: lava on lavaland, space everywhere else
    if (newType === "/turf/baseturf_bottom") newType = lvl.trait === "mining" ? "/turf/open/lava/smooth/lava_land_surface" : "/turf/open/space";
    else if (newType === "/turf/open/space/basic") newType = "/turf/open/space";
    if (newType === old.type && !vars && !(flags & ChangeTurfFlag.ForceOp)) return old;
    const oldBaseturfs = old.baseturfs;
    const fresh = create<Turf>(newType, vars);
    fresh.setCoords(old.x, old.y, old.z);
    fresh.area = old.area;
    this.register(fresh);
    lvl.turfs[(old.y - 1) * lvl.width + (old.x - 1)] = fresh;
    markTile(old.x, old.y, old.z);
    const ai = old.area.turfs.indexOf(old);
    if (ai >= 0) old.area.turfs[ai] = fresh;
    for (const c of [...old.contents]) {
      c.loc = fresh;
      fresh.contents.push(c);
    }
    old.contents = [];
    // turf/Destroy(): the turfs above and below hear it went
    old.multizDestroyed();
    // qdel(src): just get the side effects and call Destroy
    old.qdel();
    fresh.initialize();
    fresh.baseturfs = newBaseturfs ?? (Array.isArray(oldBaseturfs) ? [...oldBaseturfs] : oldBaseturfs);
    fresh.explosionId = old.explosionId;
    fresh.explosionLevel = old.explosionLevel;
    this.events.emit("turfChanged", fresh, old, flags);
    if (!(flags & ChangeTurfFlag.DeferChange)) fresh.afterChange(flags);
    return fresh;
  }

  neighbours(t: Turf, diagonals = false): Turf[] {
    const out: Turf[] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        if (!diagonals && dx && dy) continue;
        const n = this.turfAt(t.x + dx, t.y + dy, t.z);
        if (n) out.push(n);
      }
    return out;
  }

  /** Puts a brand new turf on an empty spot (building fresh z-levels like transit). No neighbour updates */
  spawnTurfRaw(type: string, x: number, y: number, z: number, areaType = "/area/space"): Turf {
    const lvl = this.level(z)!;
    const area = this.getArea(areaType);
    const turf = create<Turf>(type);
    turf.setCoords(x, y, z);
    turf.area = area;
    area.turfs.push(turf);
    this.register(turf);
    lvl.turfs[(y - 1) * lvl.width + (x - 1)] = turf;
    markTile(x, y, z);
    if (this.loading) this.pendingInit.push(turf);
    else turf.initialize();
    return turf;
  }

  // ---- map loading ----
  /** Loads a converted map json as a new z-level (or levels, if the map has more than one) */
  loadMap(file: string | MapJson, trait: string, links: LevelLinks[] = []): Level[] {
    const map = typeof file === "string" ? this.readMap(file) : file;
    const [w, h] = map.size;
    const out: Level[] = [];
    const started = Date.now();
    this.loading = true;
    let atoms = 0;
    for (const rows of map.levels) {
      const lvl = this.addLevel(map.name, trait, w, h);
      // The levels' traits are set before anything on them initialises
      const link = links[out.length];
      if (link?.up) lvl.up = link.up;
      if (link?.down) lvl.down = link.down;
      out.push(lvl);
      atoms += this.stampRows(map, rows, 1, 1, lvl.z);
      this.fillEmpty(lvl);
    }
    this.finishLoading();
    info(`loaded map ${map.name} (${w}x${h}x${map.levels.length}, ${atoms} atoms) in ${Date.now() - started}ms`);
    return out;
  }

  /** A converted map's json, from data/maps unless it is a full path */
  readMap(file: string): MapJson {
    return readJson(path.isAbsolute(file) ? file : path.join(DATA, "maps", file)) as MapJson;
  }

  /** map types the converter never saw (the original only gave them procs, like /obj/item/defibrillator/loaded)
   * become copies of their closest ancestor. Only for map loading, so typos elsewhere still fail */
  private mapType(path: string): boolean {
    if (typeExists(path)) return true;
    let cur = path;
    for (let up = 0; up < 2; up++) {
      cur = cur.slice(0, cur.lastIndexOf("/"));
      if (cur.split("/").length < 3) return false;
      if (typeExists(cur)) {
        defineType(path, cur, {});
        return true;
      }
    }
    return false;
  }

  /** any cell nobody put a turf in becomes space */
  private fillEmpty(lvl: Level) {
    for (let y = 1; y <= lvl.height; y++) for (let x = 1; x <= lvl.width; x++) if (!lvl.turfs[(y - 1) * lvl.width + (x - 1)]) this.spawnTurfRaw("/turf/open/space", x, y, lvl.z);
  }

  /** initialize everything spawned while loading */
  private finishLoading() {
    this.loading = false;
    const pending = this.pendingInit;
    this.pendingInit = [];
    // the original's Initialize(mapload): true while map-placed atoms initialise
    this.mapload = true;
    for (const a of pending) {
      // replaced while the level initialised (a random rock rolling its ore, a seam spreading into it)
      if (a.destroyed) continue;
      try {
        a.initialize();
      } catch (e) {
        warn(`initialize() failed for ${a.type}: ${(e as Error).stack}`);
      }
    }
    this.mapload = false;
    // a second pass for things that need all their neighbours to exist (smoothing, cables, pipes), as SSicon_smooth
    // smooths each level once everything on it exists
    const spawned = this.spawnedDuringMapload;
    this.spawnedDuringMapload = [];
    for (const a of [...pending, ...spawned]) if (!a.destroyed) (a as any).lateInitialize?.();
  }

  /** Writes map rows into a level with the bottom-left corner at (x0, y0). Only fills empty cells, and
   * template_noop turfs stay empty so whatever fills the level later shows through */
  private stampRows(map: MapJson, rows: string[], x0: number, y0: number, z: number, overwrite = false): number {
    const lvl = this.level(z)!;
    let atoms = 0;
    for (let r = 0; r < rows.length; r++) {
      const y = y0 + rows.length - 1 - r; // First row is the top of the map
      const keys = rows[r].split(" ");
      for (let xi = 0; xi < keys.length; xi++) {
        const x = x0 + xi;
        const cell = map.keys[keys[xi]];
        if (!cell || x < 1 || y < 1 || x > lvl.width || y > lvl.height) continue;
        const old = lvl.turfs[(y - 1) * lvl.width + (x - 1)];
        if (old && !overwrite) continue;
        let turfDef: MapAtom | undefined;
        let areaDef: MapAtom | undefined;
        for (const a of cell) {
          if (a.type.startsWith("/turf")) turfDef = a;
          else if (a.type.startsWith("/area")) areaDef = a;
        }
        if (turfDef?.type.startsWith("/turf/template_noop")) continue;
        if (old) {
          // ruins dropped onto an existing level at boot: the old turf and everything on it make way
          for (const c of [...old.contents]) c.qdel();
          const ai = old.area.turfs.indexOf(old);
          if (ai >= 0) old.area.turfs.splice(ai, 1);
          (old as { destroyed: boolean }).destroyed = true;
          this.forget(old);
          lvl.turfs[(y - 1) * lvl.width + (x - 1)] = null as unknown as Turf;
          markTile(x, y, z);
        }
        const areaType = !areaDef || areaDef.type.startsWith("/area/template_noop") ? "/area/space" : areaDef.type;
        const area = this.getArea(areaType, areaDef?.vars);
        const turf = create<Turf>(turfDef?.type ?? "/turf/open/space", turfDef?.vars);
        turf.setCoords(x, y, z);
        turf.area = area;
        area.turfs.push(turf);
        this.register(turf);
        lvl.turfs[(y - 1) * lvl.width + (x - 1)] = turf;
        markTile(x, y, z);
        this.pendingInit.push(turf);
        atoms++;
        for (const a of cell) {
          if (a.type.startsWith("/turf") || a.type.startsWith("/area")) continue;
          if (!this.mapType(a.type)) continue; // Stuff that was deleted from the codebase but left in maps. Classic
          this.spawn(a.type, turf, this.mapVars(a.vars, z));
          atoms++;
        }
      }
    }
    return atoms;
  }

  /** Stamp a template onto an existing level, replacing what's there (lavaland ruins). bottom-left at (x0, y0) */
  placeTemplate(file: string, x0: number, y0: number, z: number): { w: number; h: number } | null {
    const full = path.isAbsolute(file) ? file : path.join(DATA, "maps", file);
    if (!fs.existsSync(full)) return null;
    const map = readJson(full) as MapJson;
    this.loading = true;
    for (const rows of map.levels) this.stampRows(map, rows, x0, y0, z, true);
    this.finishLoading();
    return { w: map.size[0], h: map.size[1] };
  }

  /**
   * load_map(cropMap = TRUE, no_changeturf = FALSE) over levels already there, from level z0 on: in the box, each turf
   * changes into the map's (keeping what is on it), takes the map's area and gets the map's objects again, which then
   * initialise. Returns how many levels the map has.
   */
  reloadRegion(file: string, z0: number, xLow: number, yLow: number, xHigh: number, yHigh: number): number {
    const map = this.readMap(file);
    this.loading = true;
    map.levels.forEach((rows, li) => {
      if (this.level(z0 + li)) this.buildRows(map, rows, 1, 1, z0 + li, { xLow, yLow, xHigh, yHigh });
    });
    this.finishLoading();
    return map.levels.length;
  }

  /** map_template/load(): the map built over what is already there, its turfs on top of the old ones */
  /**
   * A mapped object's own vars. Off the station, a req_access_txt or req_one_access_txt the map gives replaces the
   * type's access, as if the map had also set req_access = null: a departure. The original keeps the type's and reads
   * the map's codes only when req_access is empty, so the hotel's fridge, meat freezer and boozeomat stayed kitchen and
   * bar locked to its staff, and the away missions' cabinets and medicine vendors to theirs. The station's maps keep the
   * original's reading
   */
  private mapVars(vars: Record<string, unknown> | undefined, z: number): Record<string, unknown> | undefined {
    if (!vars || "reqAccess" in vars || this.level(z)?.trait === "station") return vars;
    const set = (k: string) => typeof vars[k] === "string" && vars[k] !== "0" && vars[k] !== "";
    if (!set("reqAccessTxt") && !set("reqOneAccessTxt")) return vars;
    return { ...vars, reqAccess: null, ...(set("reqOneAccessTxt") ? { reqOneAccess: null } : {}) };
  }

  loadTemplate(map: MapJson, x0: number, y0: number, z: number) {
    this.loading = true;
    this.buildRows(map, map.levels[0], x0, y0, z, null, true);
    this.finishLoading();
  }

  /** build_coordinate() over turfs that exist: each takes the map's area, turf and objects, and keeps what is on it */
  private buildRows(map: MapJson, rows: string[], x0: number, y0: number, z: number, box: { xLow: number; yLow: number; xHigh: number; yHigh: number } | null, placeOnTop = false) {
    for (let r = 0; r < rows.length; r++) {
      const y = y0 + rows.length - 1 - r;
      if (box && (y < box.yLow || y > box.yHigh)) continue;
      const keys = rows[r].split(" ");
      for (let xi = 0; xi < keys.length; xi++) {
        const x = x0 + xi;
        const cell = map.keys[keys[xi]];
        let old = this.turfAt(x, y, z);
        if (!cell || !old || (box && (x < box.xLow || x > box.xHigh))) continue;
        let turfDef: MapAtom | undefined;
        let areaDef: MapAtom | undefined;
        for (const a of cell) {
          if (a.type.startsWith("/turf")) turfDef = a;
          else if (a.type.startsWith("/area")) areaDef = a;
        }
        if (areaDef && !areaDef.type.startsWith("/area/template_noop")) {
          const area = this.getArea(areaDef.type, areaDef.vars);
          if (area !== old.area) {
            const ai = old.area.turfs.indexOf(old);
            if (ai >= 0) old.area.turfs.splice(ai, 1);
            old.area = area;
            area.turfs.push(old);
          }
        }
        if (turfDef && !turfDef.type.startsWith("/turf/template_noop")) {
          if (placeOnTop) old = old.placeOnTop(null, turfDef.type, 0, turfDef.vars);
          // ChangeTurf() to the same type does nothing
          else if (turfDef.type !== old.type) old = this.changeTurf(old, turfDef.type, turfDef.vars);
        }
        for (const a of cell) {
          if (a.type.startsWith("/turf") || a.type.startsWith("/area") || !this.mapType(a.type)) continue;
          this.spawn(a.type, old, this.mapVars(a.vars, z));
        }
      }
    }
  }

  /** An empty space level with ruin templates stamped into it. ruins = [file, x, y] (bottom-left corner) */
  loadSpaceLevel(name: string, trait: string, width: number, height: number, ruins: [string, number, number][]): Level {
    const lvl = this.addLevel(name, trait, width, height);
    this.loading = true;
    for (const [file, x0, y0] of ruins) {
      const map = readJson(path.join(DATA, "maps", file)) as MapJson;
      for (const rows of map.levels) this.stampRows(map, rows, x0, y0, lvl.z);
    }
    this.fillEmpty(lvl);
    this.finishLoading();
    info(`made space level ${name} (z${lvl.z}) with ${ruins.length} ruins`);
    return lvl;
  }

  // ---- vision ----
  /** visibleMask()'s answers, by place and size, with the grid version they were worked out at */
  private readonly masks = new Map<string, { grid: LevelGrid; version: number; mask: Uint8Array }>();
  /**
   * Which turfs can be seen from (cx,cy) within a box of halfW x halfH: BYOND's view() (engine/view.ts). Opaque turfs
   * are visible themselves, they just hide what's behind them. Returns a Uint8Array mask, row major,
   * (2*halfW+1) wide, top row = highest y. The array may be one handed out before, to anyone who asked the same:
   * read it, never write to it
   */
  visibleMask(cx: number, cy: number, z: number, halfW: number, halfH: number, xray = false): Uint8Array {
    if (xray) return new Uint8Array((halfW * 2 + 1) * (halfH * 2 + 1)).fill(1);
    // A tile with no turf blocks sight, as does one that is off the map or on a level that doesn't exist
    const g = gridOf(z);
    if (!g) return viewMask(halfW, halfH, () => true);
    // The same view from the same place is the same mask, until a tile in it changes: kept, and handed out again
    const key = `${cx},${cy},${z},${halfW},${halfH}`;
    const version = g.versionOf(cx - halfW, cy - halfH, cx + halfW, cy + halfH);
    const kept = this.masks.get(key);
    if (kept && kept.grid === g && kept.version === version) return kept.mask;
    const { tiles, w, h } = g;
    const left = cx - halfW;
    const top = cy + halfH;
    const mask = viewMask(halfW, halfH, (mx, my) => {
      const x = left + mx;
      const y = top - my;
      return x < 1 || y < 1 || x > w || y > h || (tiles[(y - 1) * w + (x - 1)] & (TILE_MISSING | TILE_OPAQUE)) !== 0;
    });
    if (this.masks.size >= MASKS_KEPT) this.masks.clear();
    this.masks.set(key, { grid: g, version, mask });
    return mask;
  }

  /** Can `viewer` see `target`? (in range and not behind a wall) */
  inView(viewer: Atom, target: Atom, range = 7): boolean {
    const a = viewer.getTurf();
    const b = target.getTurf();
    if (!a || !b || a.z !== b.z) return false;
    if (Math.abs(a.x - b.x) > range || Math.abs(a.y - b.y) > range) return false;
    if (target.holds?.(viewer) || viewer.holds?.(target)) return true;
    return this.sees(a, b, range);
  }

  /** Whether turf b is in view() of turf a within range: the same tiles an eye at a is sent */
  sees(a: Turf, b: Turf, range: number, mask = this.visibleMask(a.x, a.y, a.z, range, range)): boolean {
    if (a.z !== b.z) return false;
    const dx = b.x - a.x;
    const dy = a.y - b.y;
    if (Math.abs(dx) > range || Math.abs(dy) > range) return false;
    return mask[(dy + range) * (range * 2 + 1) + dx + range] === 1;
  }

  /** oview(range, center): the turfs in sight of the center's turf and what's on them, without the center itself and
   * what it holds, row by row from the top */
  oview(center: Atom, range: number): Atom[] {
    const c = center.getTurf();
    if (!c) return [];
    const mask = this.visibleMask(c.x, c.y, c.z, range, range);
    const w = range * 2 + 1;
    const out: Atom[] = [];
    for (let my = 0; my < w; my++) {
      for (let mx = 0; mx < w; mx++) {
        if (!mask[my * w + mx]) continue;
        const t = this.turfAt(c.x - range + mx, c.y + range - my, c.z);
        if (!t) continue;
        if (t !== center) out.push(t);
        for (const a of t.contents) if (a !== center && a.loc !== center) out.push(a);
      }
    }
    return out;
  }

  /** view(range, center): as oview(), but with the center and what's on its turf too */
  view(center: Atom, range: number): Atom[] {
    const c = center.getTurf();
    if (!c) return [];
    const mask = this.visibleMask(c.x, c.y, c.z, range, range);
    const w = range * 2 + 1;
    const out: Atom[] = [];
    for (let my = 0; my < w; my++) {
      for (let mx = 0; mx < w; mx++) {
        if (!mask[my * w + mx]) continue;
        const t = this.turfAt(c.x - range + mx, c.y + range - my, c.z);
        if (!t) continue;
        out.push(t, ...t.contents);
      }
    }
    return out;
  }

  /** Simple bresenham line check. The last tile can be opaque (you can see a wall) */
  lineOfSight(a: Turf, b: Turf): boolean {
    let x0 = a.x, y0 = a.y;
    const x1 = b.x, y1 = b.y;
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    while (!(x0 === x1 && y0 === y1)) {
      const e2 = err * 2;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
      if (x0 === x1 && y0 === y1) break;
      const t = this.turfAt(x0, y0, a.z);
      if (!t || t.blocksVision) return false;
    }
    return true;
  }

  /** Everything that can see this turf from within range. hearers(), viewers() etc */
  mobsInView(center: Atom, range = 7): Mob[] {
    const c = center.getTurf();
    if (!c) return [];
    const out: Mob[] = [];
    // view() is symmetric enough to work out once from the center, and only when someone's in range
    let mask: Uint8Array | null = null;
    for (const m of this.mobs) {
      const t = m.getTurf();
      if (!t || t.z !== c.z) continue;
      if (Math.abs(t.x - c.x) > range || Math.abs(t.y - c.y) > range) continue;
      if (m.holds(center) || center === m) {
        out.push(m);
        continue;
      }
      mask ??= this.visibleMask(c.x, c.y, c.z, range, range);
      if (this.sees(c, t, range, mask)) out.push(m);
    }
    return out;
  }

  /** All atoms within range of a turf (a square, like range() in dm) */
  *inRange(center: Atom, range: number): Generator<Atom> {
    const c = center.getTurf();
    if (!c) return;
    for (let x = c.x - range; x <= c.x + range; x++)
      for (let y = c.y - range; y <= c.y + range; y++) {
        const t = this.turfAt(x, y, c.z);
        if (!t) continue;
        yield t;
        for (const thing of t.contents) yield thing;
      }
  }

  /** spiral_range(): the center's turf and contents, then each ring outwards, clockwise from the top */
  *spiralRange(center: Atom, dist: number, orange = false): Generator<Atom> {
    const c = center.getTurf();
    if (!c) return;
    const visit = (x: number, y: number): Atom[] => {
      const T = this.turfAt(x, y, c.z);
      return T ? [T, ...T.contents] : [];
    };
    if (!orange) yield* visit(c.x, c.y);
    for (let d = 1; d <= dist; d++) {
      for (let x = c.x - d + 1; x <= c.x + d; x++) yield* visit(x, c.y + d);
      for (let y = c.y - d; y <= c.y + d - 1; y++) yield* visit(c.x + d, y);
      for (let x = c.x - d; x <= c.x + d - 1; x++) yield* visit(x, c.y - d);
      for (let y = c.y - d + 1; y <= c.y + d; y++) yield* visit(c.x - d, y);
    }
  }

  *turfsInRange(center: Atom, range: number): Generator<Turf> {
    const c = center.getTurf();
    if (!c) return;
    for (let x = c.x - range; x <= c.x + range; x++)
      for (let y = c.y - range; y <= c.y + range; y++) {
        const t = this.turfAt(x, y, c.z);
        if (t) yield t;
      }
  }

  /** a.Adjacent(b) */
  adjacent(a: Atom, b: Atom): boolean {
    return a.adjacent(b);
  }

  // ---- messages, sounds & fx ----
  /** Everyone who can see `source` gets a message. selfMsg goes to `self` instead */
  visibleMessage(source: Atom, msg: string, selfMsg?: string, blindMsg?: string, self?: Mob | null, range = 7, onShown?: (m: Mob) => void) {
    const T = source.getTurf();
    if (!T) return;
    const inside = source !== T && source.loc !== T;
    let dark: boolean | null = null;
    for (const m of this.mobsInView(source, range)) {
      if (!m.client) continue;
      let shown = msg;
      let sighted = true;
      if (m === source || m === self) {
        if (m === self && selfMsg) shown = selfMsg;
      } else {
        // Out of sight: invisible to them, inside something, or in the dark for those who aren't blind to darkness
        const sees = m.viewSeeInvisible();
        if (sees < source.invisibility || inside || (sees >= INVISIBILITY_LIGHTING && (dark ??= this.lumcount(T) <= DARK))) {
          if (!blindMsg) continue;
          shown = blindMsg;
          sighted = false;
        }
      }
      m.showMessage(shown, MessageType.Visual, blindMsg ?? "", MessageType.Audible, ChatType.Emote);
      if (sighted) onShown?.(m);
    }
    for (const m of this.panelsWatching(source, range)) m.toChat(msg, ChatType.Emote);
  }
  /** get_lumcount(), filled in by game/lighting.ts */
  lumcount: (T: Turf) => number = () => 1;

  /** audible_message(): everyone with the source in view, whatever they're inside */
  audibleMessage(source: Atom, msg: string, range = 7, deafMsg?: string, onShown?: (m: Mob) => void) {
    // A ghost's audible emotes only reach those who can perceive ghosts
    const ghostly = (source as Atom & { isMob?(): boolean }).isMob?.() && source.invisibility > 0;
    const near = new Set(this.mobsInView(source, range));
    for (const m of [...near, ...this.panelsWatching(source, range)]) {
      if (!m.client) continue;
      if (ghostly && m !== source && source.invisibility > m.viewSeeInvisible()) continue;
      m.showMessage(msg, MessageType.Audible, deafMsg, MessageType.Visual, ChatType.Emote);
      if (near.has(m)) onShown?.(m);
    }
  }

  private sfx: Record<string, string[]> | null = null;
  /** "gunshot" -> one of the gunshot files. Same sound sets as the original get_sfx() (server/data/sfx.json) */
  resolveSound(file: string): string {
    if (file.includes("/")) return file;
    if (!this.sfx) {
      try {
        this.sfx = readJson(path.join(DATA, "sfx.json"));
      } catch {
        this.sfx = {};
      }
    }
    // a couple of keys the guns use that aren't in get_sfx() in this version
    const aliases: Record<string, string[]> = { gunshot: ["sound/weapons/gunshot"] };
    const list = this.sfx![file] ?? aliases[file];
    return list?.length ? list[Math.floor(Math.random() * list.length)] : file;
  }

  /** playsound(): a sound at a place, for the living and the dead on its level within range. They hear it where their
   *  bodies are, whatever they may be looking through */
  playSound(source: Atom, file: string, volume: number, vary = false, extraRange = 0, opts: SoundOptions = {}) {
    const c = source.getTurf();
    // Typetree sound vars are sometimes lists (hitsound, usesound). Pick one like the original pick() did
    const raw = file as unknown;
    if (Array.isArray(raw)) file = raw.length ? String(raw[Math.floor(Math.random() * raw.length)]) : "";
    if (!c || !file || typeof file !== "string") return;
    file = this.resolveSound(file);
    const range = SOUND_RANGE + extraRange;
    const hearers = opts.stoppedByWalls ? new Set(this.mobsInView(c, range)) : null;
    for (const p of this.players) {
      const M = p.mob;
      const t = M?.hearsSurroundings ? M.getTurf() : null;
      if (!M || !t || t.z !== c.z || Math.abs(t.x - c.x) > range || Math.abs(t.y - c.y) > range) continue;
      if (hearers && !hearers.has(M)) continue;
      playSoundLocal(M, c, file, volume, vary, opts);
    }
  }

  fx(pkt: FxPacket, near: Atom) {
    const c = near.getTurf();
    if (!c) return;
    for (const p of this.players) {
      const t = p.eyeTurf();
      // flick() on something you can't see shows you nothing
      if (p.mob && p.mob !== near && near.invisibility > p.mob.viewSeeInvisible()) continue;
      if (t && t.z === c.z && Math.abs(t.x - c.x) <= 12 && Math.abs(t.y - c.y) <= 10) p.sendFx(pkt);
    }
  }

  /** message to every connected player */
  broadcast(html: string, type: ChatType = ChatType.Info) {
    for (const p of this.clients()) p.toChat(html, type);
  }

  ghostize(mob: Mob, canReenter: boolean): Mob | null {
    return this.ghostizeHook ? this.ghostizeHook(mob, canReenter) : null;
  }

  /** for the console and admin tools */
  stats() {
    return { atoms: this.atoms.size, mobs: this.mobs.size, players: this.players.size, levels: this.levels.length, time: this.time };
  }
}

export const world = new World();
setTimerClock(() => world.time);
setGridLevels(() => world.levels);
// The tests don't start the Master. Game time still moves on as it would, a tick for every 50 milliseconds, with the
// timers due by then fired, and nothing else. A busy machine that runs the clock a little late gets those ticks back;
// time spent stuck in one long synchronous call (a boot) is lost, as a server's overrun ticks are.
// VMSTATION_TEST_CLOCK=0 turns it off, for what ticks the Master itself and must not have time move on behind its
// back by the wall clock (the multicore replay scene, bench/scene.ts)
if (process.env.VMSTATION_ENV === "testing" && process.env.VMSTATION_TEST_CLOCK !== "0") {
  const LATE_MS = 250;
  let ticked = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (now - ticked > LATE_MS) ticked = now - 50;
    for (; ticked + 50 <= now; ticked += 50) {
      world.tick++;
      world.time += TICK_LAG;
      fireTimers(world.time);
    }
  }, 50).unref();
}
export { applyVars };
void log;
