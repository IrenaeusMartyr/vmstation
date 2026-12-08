// shuttles. Ported from modules/shuttle. a shuttle is a bunch of turfs in an /area/shuttle that
// gets picked up and put down somewhere else, rotated to match the dock. Emergency shuttle, arrivals,
// cargo, all the same machinery underneath
import fs from "node:fs";
import path from "node:path";
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import type { Area } from "../../engine/area";
import type { Movable } from "../../engine/movable";
import { registerType, create } from "../../engine/registry";
import { world } from "../../engine/world";
import { typeExists, resolvedVars } from "../../engine/typetree";
import { DATA } from "../../config";
import { info, warn, log, LogCategory } from "../../log";
import { Space } from "../turfs/turfs";
import { Living } from "../mobs/living";
import { airOf, airUpdateTurf, initTurfAir } from "../atmos/air";
import type { GasMixture } from "../atmos/gas";
import { OpenTurf } from "../turfs/turfs";
import { readJson } from "../../util/json";
import { SSblackbox, FeedbackType } from "../blackbox";

const ANGLE: Record<number, number> = { [NORTH]: 0, [EAST]: 90, [SOUTH]: 180, [WEST]: 270 };
const DIR_AT: Record<number, number> = { 0: NORTH, 90: EAST, 180: SOUTH, 270: WEST };

/** rotate a map-space offset clockwise by degrees */
function rotate(dx: number, dy: number, deg: number): [number, number] {
  switch (((deg % 360) + 360) % 360) {
    case 90: return [dy, -dx];
    case 180: return [-dx, -dy];
    case 270: return [-dy, dx];
    default: return [dx, dy];
  }
}

function rotateDir(dir: number, deg: number) {
  let out = 0;
  for (const d of [NORTH, EAST, SOUTH, WEST]) {
    if (!(dir & d)) continue;
    out |= DIR_AT[(((ANGLE[d] + deg) % 360) + 360) % 360];
  }
  return out || dir;
}

export class DockingPort extends Obj {
  override type = "/obj/docking_port";
  override anchored = true;
  mapId: string | null = null;
  width = 0;
  height = 0;
  dwidth = 0;
  dheight = 0;
  jsonKey: string | null = null;
  roundstartTemplate: string | null = null;
  override initialize() {
    super.initialize();
    this.invisibility = 101;
    if (this.mapId) docks.set(String(this.mapId), this);
  }
}

export const docks = new Map<string, DockingPort>();
/** /obj/docking_port/stationary: a spot shuttles dock at, which stays put while they come and go */
function isStationaryPort(a: import("../../engine/atom").Atom) {
  return a instanceof DockingPort && a.isType("/obj/docking_port/stationary");
}

interface Tile {
  /** Offset from the mobile port in the shuttle's own (template) frame */
  ox: number;
  oy: number;
}

interface Underlying {
  type: string;
  area: Area;
}

export class Shuttle {
  id: string;
  name: string;
  tiles: Tile[] = [];
  /** Current pivot (where the mobile port sits) */
  x = 0;
  y = 0;
  z = 0;
  /** Degrees the shuttle is rotated from its template */
  angle = 0;
  templateDir = NORTH;
  /** What was under each tile at the current spot, so we can put it back when we leave */
  underlying = new Map<string, Underlying>();
  currentDock: string | null = null;
  area: Area | null = null;

  constructor(id: string, name: string) {
    this.id = id;
    this.name = name;
  }

  worldPos(t: Tile, x = this.x, y = this.y, angle = this.angle): [number, number] {
    const [rx, ry] = rotate(t.ox, t.oy, angle);
    return [x + rx, y + ry];
  }

  turfs(): Turf[] {
    const out: Turf[] = [];
    for (const t of this.tiles) {
      const [x, y] = this.worldPos(t);
      const tt = world.turfAt(x, y, this.z);
      if (tt) out.push(tt);
    }
    return out;
  }

  /** Everything living on board */
  mobsOnBoard(): Living[] {
    const out: Living[] = [];
    for (const t of this.turfs()) for (const c of t.contents) if (c instanceof Living) out.push(c);
    return out;
  }

  /** Pick the whole shuttle up and put it down on another dock */
  moveTo(x: number, y: number, z: number, dir: number, dockId: string | null) {
    const angle = (ANGLE[dir] ?? 0) - (ANGLE[this.templateDir] ?? 0);
    const deltaAngle = angle - this.angle;
    // 1. Collect what's on the shuttle now
    const cargo: { tile: Tile; type: string; vars: Record<string, unknown>; area: Area; things: Movable[]; air: GasMixture | null }[] = [];
    for (const tile of this.tiles) {
      const [ox, oy] = this.worldPos(tile);
      const t = world.turfAt(ox, oy, this.z);
      if (!t) continue;
      // Stationary docking ports belong to the spot, not the shuttle
      cargo.push({ tile, type: t.type, vars: { dir: t.dir, decals: (t as any).decals }, area: t.area, things: t.contents.filter((c) => !isStationaryPort(c)) as Movable[], air: airOf(t)?.copy() ?? null });
    }
    // 2. Put the old spot back the way it was
    for (const c of cargo) {
      const [ox, oy] = this.worldPos(c.tile);
      const t = world.turfAt(ox, oy, this.z);
      if (!t) continue;
      const under = this.underlying.get(`${ox},${oy}`);
      const ports = t.contents.filter(isStationaryPort);
      for (const m of c.things) m.loc = null;
      t.contents = [];
      const fresh = t.changeTurf(under?.type ?? "/turf/open/space");
      for (const p of ports) {
        p.loc = fresh;
        if (!fresh.contents.includes(p)) fresh.contents.push(p);
      }
      setArea(fresh, under?.area ?? world.getArea("/area/space"));
    }
    // 3. Land at the new spot
    this.underlying.clear();
    for (const c of cargo) {
      const [nx, ny] = this.worldPos(c.tile, x, y, angle);
      const t = world.turfAt(nx, ny, z);
      if (!t) continue;
      this.underlying.set(`${nx},${ny}`, { type: t.type, area: t.area });
      // Anything standing where we land gets crushed. The original gibbed mobs too. Don't stand in the dock
      for (const thing of [...t.contents] as Movable[]) {
        if (isStationaryPort(thing)) continue;
        if (thing instanceof Living) {
          thing.toChat("<span class='userdanger'>You are crushed by the arriving shuttle!</span>");
          log(LogCategory.Attack, `${thing.ckey ?? "npc"}/${thing.name} was crushed by shuttle ${this.id}`);
          SSblackbox.recordFeedback(FeedbackType.Tally, "shuttle_gib", 1, thing.type);
          thing.gib();
        } else thing.qdel();
      }
      const fresh = t.changeTurf(c.type, { dir: rotateDir(Number(c.vars.dir) || 2, deltaAngle) });
      if (Array.isArray(c.vars.decals)) (fresh as any).decals = c.vars.decals;
      // The air on the shuttle comes along for the ride
      if (fresh instanceof OpenTurf && c.air) fresh.air = c.air;
      setArea(fresh, c.area);
      for (const m of c.things) {
        m.loc = fresh;
        fresh.contents.push(m);
        m.dir = rotateDir(m.dir, deltaAngle);
        m.glideMs = 0;
        m.moveVersion++;
        m.changed();
        // movement_force KNOCKDOWN in the original. Buckle up kids
        if (m instanceof Living && !m.buckledTo && !m.lying) {
          m.toChat("<span class='warning'>The floor lurches beneath you!</span>");
          m.knockdown(30);
        }
      }
    }
    this.x = x;
    this.y = y;
    this.z = z;
    this.angle = angle;
    this.currentDock = dockId;
    for (const t of this.turfs()) airUpdateTurf(t, true);
    log(LogCategory.Game, `shuttle ${this.id} moved to ${dockId ?? `${x},${y},${z}`}`);
  }

  /**
   * jumpToNullSpace(): the shuttle and everything aboard simply cease, all but ghosts, landmarks and docking ports,
   * and the spot it sat on is put back as it was
   */
  jumpToNullSpace() {
    for (const tile of this.tiles) {
      const [x, y] = this.worldPos(tile);
      const t = world.turfAt(x, y, this.z);
      if (!t) continue;
      for (const thing of [...t.contents]) {
        if (thing.isType("/mob/dead") || thing.isType("/obj/effect/landmark") || thing instanceof DockingPort) continue;
        thing.qdel();
      }
      const under = this.underlying.get(`${x},${y}`);
      const ports = t.contents.filter(isStationaryPort);
      const kept = t.contents.filter((c) => !isStationaryPort(c));
      t.contents = [];
      const fresh = t.changeTurf(under?.type ?? "/turf/open/space");
      for (const thing of [...ports, ...kept]) {
        thing.loc = fresh;
        if (!fresh.contents.includes(thing)) fresh.contents.push(thing);
      }
      setArea(fresh, under?.area ?? world.getArea("/area/space"));
      airUpdateTurf(fresh, true);
    }
    this.underlying.clear();
    this.tiles = [];
    this.currentDock = null;
  }

  /** First time placement from a template json */
  static fromTemplate(id: string, file: string, dock: DockingPort): Shuttle | null {
    const full = path.join(DATA, "maps", "shuttles", file.endsWith(".json") ? file : `${file}.json`);
    if (!fs.existsSync(full)) {
      warn(`shuttle template ${file} is missing`);
      return null;
    }
    const map = readJson(full) as { size: [number, number, number]; keys: Record<string, { type: string; vars?: Record<string, unknown> }[]>; levels: string[][] };
    const [w, h] = map.size;
    const rows = map.levels[0];
    // find the mobile port. Its position is our pivot
    let px = 0, py = 0, pdir = NORTH, pname = id;
    let portId = id;
    for (let r = 0; r < rows.length; r++) {
      const keys = rows[r].split(" ");
      for (let c = 0; c < keys.length; c++) {
        for (const a of map.keys[keys[c]] ?? []) {
          if (a.type.startsWith("/obj/docking_port/mobile")) {
            px = c + 1;
            py = h - r;
            pdir = Number(a.vars?.dir ?? (create(a.type) as any).dir ?? NORTH);
            pname = String(a.vars?.name ?? pname);
            // The mobile port's id ("mining", "arrivals", "syndicate"...) is what consoles look for
            const pid = a.vars?.id ?? resolvedVars(a.type).id;
            if (typeof pid === "string" && pid) portId = pid;
          }
        }
      }
    }
    const sh = new Shuttle(portId, pname);
    sh.templateDir = pdir;
    sh.angle = (ANGLE[dock.dir] ?? 0) - (ANGLE[pdir] ?? 0);
    sh.x = dock.x;
    sh.y = dock.y;
    sh.z = dock.z;
    sh.currentDock = String(dock.mapId);
    world.loading = true;
    for (let r = 0; r < rows.length; r++) {
      const keys = rows[r].split(" ");
      for (let c = 0; c < keys.length; c++) {
        const cell = map.keys[keys[c]] ?? [];
        const areaDef = cell.find((a) => a.type.startsWith("/area"));
        const turfDef = cell.find((a) => a.type.startsWith("/turf"));
        if (!areaDef || areaDef.type.startsWith("/area/template_noop")) continue;
        const tile: Tile = { ox: c + 1 - px, oy: h - r - py };
        sh.tiles.push(tile);
        const [x, y] = sh.worldPos(tile);
        const t = world.turfAt(x, y, sh.z);
        if (!t) continue;
        sh.underlying.set(`${x},${y}`, { type: t.type, area: t.area });
        for (const thing of [...t.contents]) if (!isStationaryPort(thing)) thing.qdel();
        let fresh = t;
        if (turfDef && !turfDef.type.startsWith("/turf/template_noop") && typeExists(turfDef.type)) {
          fresh = t.changeTurf(turfDef.type, { ...(turfDef.vars ?? {}), dir: rotateDir(Number(turfDef.vars?.dir ?? 2), sh.angle) });
        }
        const area = world.getArea(areaDef.type, areaDef.vars);
        sh.area = area;
        setArea(fresh, area);
        for (const a of cell) {
          if (a.type.startsWith("/turf") || a.type.startsWith("/area") || !typeExists(a.type)) continue;
          const thing = world.spawn(a.type, fresh, a.vars);
          thing.dir = rotateDir(thing.dir, sh.angle);
          // Pixel offsets rotate too (wall mounted stuff)
          if (sh.angle) {
            const [rx, ry] = rotate(thing.pixelX, thing.pixelY, sh.angle);
            thing.pixelX = rx;
            thing.pixelY = ry;
          }
        }
      }
    }
    world.loading = false;
    const pending = world.pendingInit;
    world.pendingInit = [];
    // Templates load through the map loader in the original, so their atoms initialise with mapload set
    world.mapload = true;
    try {
      for (const a of pending) a.initialize();
    } finally {
      world.mapload = false;
    }
    for (const a of pending) (a as any).lateInitialize?.();
    // fresh templates get their proper initial air (they replaced space, which would make them vacuum)
    for (const t of sh.turfs()) {
      initTurfAir(t);
      airUpdateTurf(t, true);
    }
    info(`loaded shuttle ${id} (${file}) at ${dock.mapId}`);
    return sh;
  }
}

function setArea(t: Turf, area: Area) {
  const old = t.area;
  if (old === area) return;
  if (old) {
    const i = old.turfs.indexOf(t);
    if (i >= 0) old.turfs.splice(i, 1);
  }
  t.area = area;
  area.turfs.push(t);
}

/**
 * hyperspace_sound(): the engines winding up, flying and winding down. Heard from the nearest engine by anyone
 * within the shuttle's size, and as a distant rumble from two and a half times that
 */
export function hyperspaceSound(sh: Shuttle, phase: "begin" | "progress" | "end") {
  const turfs = sh.turfs();
  if (!turfs.length) return;
  const xs = turfs.map((t) => t.x);
  const ys = turfs.map((t) => t.y);
  const range = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 1;
  const longRange = range * 2.5;
  const engines = turfs.flatMap((t) => t.contents.filter((c) => c.isType("/obj/structure/shuttle/engine")));
  const distant = engines[0] ?? turfs.flatMap((t) => t.contents.filter((c) => c.isType("/obj/machinery/door")))[0] ?? turfs[0];
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  for (const p of world.players) {
    const m = p.mob;
    const t = m?.getTurf();
    if (!m || !t || t.z !== sh.z) continue;
    const far = dist(t, distant);
    if (far <= range) {
      let src = distant;
      for (const e of engines) if (dist(t, e) < dist(t, src)) src = e;
      p.sendSound({ file: `sound/effects/hyperspace_${phase}`, volume: 100, x: src.x, y: src.y });
    } else if (far <= longRange) p.sendSound({ file: `sound/effects/hyperspace_${phase}_distance`, volume: 100, x: distant.x, y: distant.y });
  }
}

/** hyperspace. Shuttles sit here while flying */
export class TransitTurf extends Space {
  override type = "/turf/open/space/transit";
  override initialize() {
    super.initialize();
    const ns = this.dir === NORTH || this.dir === SOUTH;
    this.iconState = `speedspace_${ns ? "ns" : "ew"}_${((this.x + this.y * 3) % 15) + 1}`;
  }
  // Stepping off a moving shuttle into hyperspace yeets you to a random spot on the station z. The original did this too
  override entered(thing: Movable, oldLoc: import("../../engine/atom").Atom | null) {
    super.entered(thing, oldLoc);
    if ((thing as any).isType?.("/obj/effect") || (thing as any).isType?.("/mob/dead")) return;
    thing.addTimer(() => {
      if (thing.loc !== this) return;
      const z = world.stationZ;
      const lvl = world.level(z)!;
      for (let i = 0; i < 50; i++) {
        const t = world.turfAt(Math.floor(Math.random() * lvl.width) + 1, Math.floor(Math.random() * lvl.height) + 1, z);
        if (t instanceof Space) {
          thing.forceMove(t);
          return;
        }
      }
    }, 5);
  }
}

registerType("/obj/docking_port", DockingPort);
registerType("/turf/open/space/transit", TransitTurf);
