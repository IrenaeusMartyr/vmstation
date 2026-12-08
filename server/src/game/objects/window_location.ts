// valid_window_location() (__HELPERS/game.dm): whether a window, windoor or windoor assembly could sit on an edge of a
// tile. Stack recipes and windoor assemblies ask
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";

/** FULLTILE_WINDOW_DIR: the dir of a window filling its whole tile */
export const FULLTILE_WINDOW_DIR = 5;

/** valid_window_location(): nothing else on this edge of the tile */
export function validWindowLocation(t: Turf | null, dir: number, ignore: unknown = null) {
  if (!t) return false;
  for (const o of t.contents) {
    if (o === ignore) continue;
    if ((o.isType("/obj/machinery/door/window") || o.isType("/obj/structure/windoor_assembly")) && (o.dir === dir || dir === FULLTILE_WINDOW_DIR)) return false;
    if (o.isType("/obj/structure/window") && (o.dir === dir || o.dir === FULLTILE_WINDOW_DIR || (o as Atom & { fulltile?: boolean }).fulltile || dir === FULLTILE_WINDOW_DIR)) return false;
  }
  return true;
}
