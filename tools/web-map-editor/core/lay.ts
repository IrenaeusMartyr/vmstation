/** Laying cables, pipes and disposal pipes along a path: each tile gets the piece that joins the path up */
import { EAST, NORTH, SOUTH, WEST, dirTo, turnAround } from "@vmstation/shared";
import { place, removeAt } from "./edit";
import type { Joins } from "./join";
import { makeAtom, type Atom, type MapDoc } from "./map";

export interface Laying {
  what: "cable" | "pipe" | "disposal";
  /** One of PIPE_COLOURS, and where the pipe runs */
  colour: string;
  hidden: boolean;
  layer: number;
}

const CABLE: Atom = { type: "/obj/structure/cable" };
const PIPE = "/obj/machinery/atmospherics/pipe/";
const DISPOSAL = "/obj/structure/disposalpipe";
const SEGMENT = `${DISPOSAL}/segment`;
const ALL = NORTH | SOUTH | EAST | WEST;

/** A straight or bent piece's dir for the ways it opens */
function pieceDir(dirs: number): number {
  if (!(dirs & (EAST | WEST))) return SOUTH;
  if (!(dirs & (NORTH | SOUTH))) return EAST;
  return dirs;
}
const count = (dirs: number) => [NORTH, SOUTH, EAST, WEST].filter((d) => dirs & d).length;

/** The pipe that opens these ways: straight, bent, or a manifold */
export function pipeFor(dirs: number, how: Laying): Atom {
  const tail = `${how.colour}/${how.hidden ? "hidden" : "visible"}${how.layer === 2 ? "" : `/layer${how.layer}`}`;
  const n = count(dirs);
  if (n === 4) return { type: `${PIPE}manifold4w/${tail}` };
  const dir = n === 3 ? ALL & ~dirs : pieceDir(dirs);
  return makeAtom(`${PIPE}${n === 3 ? "manifold" : "simple"}/${tail}`, dir === SOUTH ? undefined : { dir });
}

/** What each tile of the path holds once it's laid, in order; null where nothing is changed */
export function lay(doc: MapDoc, z: number, path: [number, number][], how: Laying, joins: Joins): (readonly Atom[] | null)[] {
  return path.map(([x, y], i) => {
    if (!doc.inside(x, y, z)) return null;
    const here = doc.atoms(x, y, z);
    if (how.what === "cable") return here.some((a) => a.type.startsWith(CABLE.type)) ? null : place(here, CABLE);
    let dirs = 0;
    // Rows count down the screen and dirs up the map
    for (const n of [path[i - 1], path[i + 1]]) if (n) dirs |= dirTo(x, -y, n[0], -n[1]);
    if (how.what === "disposal") {
      if (here.some((a) => a.type.startsWith(DISPOSAL))) return null;
      const dir = pieceDir(dirs);
      return place(here, makeAtom(SEGMENT, dir === SOUTH ? undefined : { dir }));
    }
    const old = here.findIndex((a) => {
      const e = joins.ends(a);
      return !!e && !e.all && e.layer === how.layer;
    });
    if (old < 0) {
      // A pipe that ends beside another meets it, if that one is open this way
      if (count(dirs) === 1) {
        const ends = { dirs: ALL, layer: how.layer, all: false };
        const ahead = turnAround(dirs);
        if (!joins.meets(doc, x, y, z, ends, ahead)) for (const d of [NORTH, SOUTH, EAST, WEST]) if (!(dirs & d) && joins.meets(doc, x, y, z, ends, d)) return place(here, pipeFor(dirs | d, how));
      }
      return place(here, pipeFor(dirs, how));
    }
    // A vent, a pump or the like stays what it is: the path starts at its mouth
    if (!new RegExp(`^${PIPE}(simple|manifold|manifold4w)(/|$)`).test(here[old].type)) return null;
    const joined = joins.ends(here[old])!.dirs | dirs;
    return joined === joins.ends(here[old])!.dirs ? null : place(removeAt(here, old), pipeFor(joined, how));
  });
}
