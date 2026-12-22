// A ship too big to land (a departure, docs/2026-12-21-frontier.md): she has a level of her own, with space going by all
// round her, and never leaves it. On the overmap she is a ship like any other, and a place like any other as well: a
// sector that goes where she goes, so that smaller ships can come alongside and dock in her while she is under way.
import { NORTH, SOUTH } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import type { MapJson } from "../../engine/world";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { LevelTrait } from "../levels";
import { SSshuttle } from "../shuttle/emergency";
import { DockingPort, Shuttle, ShuttleMode, docks, shuttleClasses, transit } from "../shuttle/shuttle";
import { addSector, type OvermapShip, type Sector } from "./overmap";

const PORT_TYPE = "/obj/docking_port/mobile/world";
defineType(PORT_TYPE, "/obj/docking_port/mobile", { name: "world ship" });

/** Space kept clear round her on her level */
const MARGIN = 10;

export class WorldShip extends Shuttle {
  private spots: [number, number][] | null = null;
  private works: { at: number; list: Atom[] } | null = null;
  /** She stays where she is on her level, so where her tiles are is worked out once */
  override turfs(): Turf[] {
    if (!this.spots || this.spots.length !== this.tiles.length) this.spots = this.tiles.map((t) => this.worldPos(t));
    const out: Turf[] = [];
    for (const [x, y] of this.spots) {
      const T = world.turfAt(x, y, this.z);
      if (T) out.push(T);
    }
    return out;
  }
  /** Ships lying in her hangars or alongside */
  private guests() {
    return [...SSshuttle.shuttles.values()].filter((o) => o !== this && o.z === this.z);
  }
  /** Her own engines, and not those of a ship in her hangar. Looked over every ten seconds: there are a lot of rooms */
  override engines(): Atom[] {
    if (!this.works || world.time - this.works.at >= 100 || world.time < this.works.at) {
      const guests = this.guests();
      this.works = { at: world.time, list: super.engines().filter((E) => !guests.some((g) => g.isInShuttleBounds(E))) };
    }
    return this.works.list.filter((E) => !E.destroyed);
  }
  override mobsOnBoard(): Living[] {
    const out: Living[] = [];
    for (const M of world.instancesOf(Living)) if (!M.destroyed && M.z === this.z && M.loc?.isTurf() && this.isInShuttleBounds(M)) out.push(M);
    return out;
  }
  /** Not for anybody */
  override canMove() {
    return false;
  }
  override moveTo() {}
}
shuttleClasses.set(PORT_TYPE, WorldShip);

/** A ship loaded into a level of her own. Where a column and row of her drawing came out is `spot` */
export function loadWorldShip(id: string, map: MapJson): { ship: WorldShip; spot: (col: number, row: number) => [number, number] } | null {
  const [w, h] = map.size;
  const W = w + MARGIN * 2;
  const H = h + MARGIN * 2;
  const lvl = world.addLevel(map.name, LevelTrait.Transit, W, H);
  for (let y = 1; y <= H; y++) for (let x = 1; x <= W; x++) world.spawnTurfRaw("/turf/open/space/transit", x, y, lvl.z, "/area/space");
  const keys = Object.fromEntries(Object.entries(map.keys).map(([k, atoms]) => [k, atoms.map((a) => (a.type.startsWith("/obj/docking_port/mobile") ? { ...a, type: PORT_TYPE } : a))]));
  const sh = Shuttle.fromTemplate(id, { ...map, keys }, { x: MARGIN + 1, y: MARGIN + 1, z: lvl.z, mapId: null, corner: true });
  if (!(sh instanceof WorldShip)) return null;
  sh.room = { x: 1, y: 1, w: W, h: H };
  transit.worlds.set(lvl.z, sh);
  SSshuttle.linkup(sh, id, null);
  SSshuttle.register(sh);
  sh.mode = ShuttleMode.Call;
  sh.timer = Infinity;
  return { ship: sh, spot: (c, r) => [MARGIN + 1 + c, MARGIN + h - r] };
}

export interface Berth { id: string; name: string; x: number; y: number; width: number; height: number; dwidth: number; dheight: number; dir?: typeof NORTH | typeof SOUTH }
/** Somewhere aboard, or alongside, for another ship to dock */
export function addDock(z: number, B: Berth): DockingPort | null {
  const T = world.turfAt(B.x, B.y, z);
  if (!T) return null;
  const D = world.spawn<DockingPort>("/obj/docking_port/stationary", T, { mapId: B.id, name: B.name, width: B.width, height: B.height, dwidth: B.dwidth, dheight: B.dheight, dir: B.dir ?? NORTH });
  if (!docks.has(B.id)) docks.set(B.id, D);
  return D;
}

/** The place she is, for other ships: it goes where she goes */
export function sectorAboard(S: OvermapShip, about: Pick<Sector, "id" | "name" | "desc" | "color"> & { owner?: string }): Sector {
  const s = { ...about, levels: [S.shuttle.z], kind: "ship", symbol: "&#10041;", known: false, x: 0, y: 0 } as Sector;
  for (const k of ["x", "y", "vx", "vy"] as const) Object.defineProperty(s, k, { get: () => S[k], enumerable: true });
  return addSector(s);
}
