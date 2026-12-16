/**
 * What the tools do to tiles. A filter says which atoms may be touched: what the mapper has hidden or dimmed is left
 * alone by everything here.
 */
import { atomSignature, makeAtom, MapDoc, sameValue, tidy, type Atom } from "./map";
import { kindOf, type TypeTree } from "./types";

export type Filter = (a: Atom) => boolean;
export const ANY: Filter = () => true;

/** Both corners included, whichever way it was dragged */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export const rectOf = (ax: number, ay: number, bx: number, by: number): Rect => ({ x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) });
export const rectWidth = (r: Rect) => r.x1 - r.x0 + 1;
export const rectHeight = (r: Rect) => r.y1 - r.y0 + 1;
export const inRect = (r: Rect, x: number, y: number) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
export function clipRect(r: Rect, doc: MapDoc): Rect | null {
  const c = { x0: Math.max(0, r.x0), y0: Math.max(0, r.y0), x1: Math.min(doc.width - 1, r.x1), y1: Math.min(doc.height - 1, r.y1) };
  return c.x0 <= c.x1 && c.y0 <= c.y1 ? c : null;
}
export function* tilesOf(r: Rect): Generator<[number, number]> {
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) yield [x, y];
}

const isGround = (a: Atom) => kindOf(a.type) === "turf" || kindOf(a.type) === "area";

/** A turf or an area takes the place of the tile's own; anything else goes on top of what's there */
export function place(atoms: readonly Atom[], atom: Atom): Atom[] {
  const kind = kindOf(atom.type);
  if (kind === "turf" || kind === "area") return tidy([...atoms.filter((a) => kindOf(a.type) !== kind), atom]);
  const ground = atoms.findIndex(isGround);
  return ground < 0 ? [...atoms, atom] : [...atoms.slice(0, ground), atom, ...atoms.slice(ground)];
}

/** place(), but not a second time on a tile that has exactly this already */
export function paint(atoms: readonly Atom[], atom: Atom): readonly Atom[] {
  const sig = atomSignature(atom);
  return atoms.some((a) => atomSignature(a) === sig) ? atoms : place(atoms, atom);
}

export const removeAt = (atoms: readonly Atom[], i: number) => atoms.filter((_, n) => n !== i);
export const replaceAt = (atoms: readonly Atom[], i: number, atom: Atom) => atoms.map((a, n) => (n === i ? atom : a));

/** An atom with a var set, or with its type's own again when that's what it is set to */
export function withVar(tree: TypeTree, atom: Atom, name: string, value: unknown): Atom {
  const vars = { ...atom.vars };
  const defaults = tree.vars(atom.type);
  if (value === undefined || (name in defaults && sameValue(defaults[name], value))) delete vars[name];
  else vars[name] = value;
  return makeAtom(atom.type, vars);
}

/** A var as the atom has it: its own, or its type's */
export const varOf = (tree: TypeTree, atom: Atom, name: string): unknown => (atom.vars && name in atom.vars ? atom.vars[name] : tree.vars(atom.type)[name]);
export function numberOf(tree: TypeTree, atom: Atom, name: string, otherwise = 0): number {
  const v = varOf(tree, atom, name);
  return typeof v === "number" ? v : otherwise;
}

/** A block of tiles off a map. null for a tile there's nothing of */
export interface Clip {
  width: number;
  height: number;
  cells: (readonly Atom[] | null)[];
}

export function copy(doc: MapDoc, r: Rect, z: number, filter: Filter = ANY): Clip {
  const cells: Clip["cells"] = [];
  for (const [x, y] of tilesOf(r)) {
    const atoms = doc.atoms(x, y, z).filter(filter);
    cells.push(atoms.length ? atoms : null);
  }
  return { width: rectWidth(r), height: rectHeight(r), cells };
}

export type PasteMode = "everything" | "objects" | "ground";

/** What a tile is once a clip's is put on it: the clip's turf and area in place of its own, and the clip's objects in
 *  place of its own, or on top of them with "objects" */
export function pasted(here: readonly Atom[], clip: readonly Atom[], mode: PasteMode, filter: Filter = ANY): Atom[] {
  const incoming = clip.filter((a) => filter(a) && (mode === "everything" || isGround(a) === (mode === "ground")));
  let out = mode === "everything" ? here.filter((a) => isGround(a) || !filter(a)) : here.slice();
  for (const a of incoming) out = place(out, a);
  return out;
}

/** The top left corner of the clip at (x0, y0) */
export function paste(doc: MapDoc, clip: Clip, x0: number, y0: number, z: number, mode: PasteMode = "everything", filter: Filter = ANY) {
  clip.cells.forEach((atoms, i) => {
    const x = x0 + (i % clip.width);
    const y = y0 + Math.floor(i / clip.width);
    if (atoms && doc.inside(x, y, z)) doc.set(x, y, z, pasted(doc.atoms(x, y, z), atoms, mode, filter));
  });
}

/** The objects taken off, and with `ground` the turf and area emptied too */
export function clear(doc: MapDoc, r: Rect, z: number, ground: boolean, filter: Filter = ANY) {
  const blank = doc.blank();
  for (const [x, y] of tilesOf(r)) {
    let out: Atom[] = doc.atoms(x, y, z).filter((a) => isGround(a) || !filter(a));
    if (ground) for (const b of blank) if (out.some((a) => kindOf(a.type) === kindOf(b.type) && filter(a))) out = place(out, b);
    doc.set(x, y, z, out);
  }
}

export type FloodBy = "turf" | "area" | "room";
const BARRIERS = ["/obj/machinery/door/", "/obj/structure/falsewall", "/obj/effect/spawner/structure/window"];
const isBarrier = (a: Atom) => a.type.startsWith("/turf/closed") || BARRIERS.some((b) => a.type.startsWith(b)) || (a.type.startsWith("/obj/structure/window") && a.type.includes("/fulltile"));

/** The tiles joined to this one, side to side, that have the same turf, or the same area, or aren't walled off from it */
export function flood(doc: MapDoc, x: number, y: number, z: number, by: FloodBy, within: Rect | null): [number, number][] {
  const key = (atoms: readonly Atom[]) => {
    if (by === "room") return atoms.some(isBarrier) ? "wall" : "open";
    const ground = atoms.find((a) => kindOf(a.type) === by);
    return ground ? (by === "turf" ? ground.type : atomSignature(ground)) : "";
  };
  if (!doc.inside(x, y, z) || (within && !inRect(within, x, y))) return [];
  const want = key(doc.atoms(x, y, z));
  const seen = new Uint8Array(doc.width * doc.height);
  const out: [number, number][] = [];
  const todo: [number, number][] = [[x, y]];
  seen[y * doc.width + x] = 1;
  while (todo.length) {
    const [cx, cy] = todo.pop()!;
    out.push([cx, cy]);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!doc.inside(nx, ny, z) || seen[ny * doc.width + nx] || (within && !inRect(within, nx, ny))) continue;
      seen[ny * doc.width + nx] = 1;
      if (key(doc.atoms(nx, ny, z)) === want) todo.push([nx, ny]);
    }
  }
  return out;
}

/** The tiles of a straight drag, with none skipped */
export function line(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  let err = dx + dy;
  for (let x = x0, y = y0; ; ) {
    out.push([x, y]);
    if (x === x1 && y === y1) return out;
    const e = 2 * err;
    if (e >= dy) {
      err += dy;
      x += x0 < x1 ? 1 : -1;
    }
    if (e <= dx) {
      err += dx;
      y += y0 < y1 ? 1 : -1;
    }
  }
}

/** A path from tile to tile along the sides only, longest side first, for what joins up that way (cables, pipes) */
export function elbow(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [[x0, y0]];
  let x = x0;
  let y = y0;
  const across = () => {
    while (x !== x1) out.push([(x += Math.sign(x1 - x)), y]);
  };
  const along = () => {
    while (y !== y1) out.push([x, (y += Math.sign(y1 - y))]);
  };
  if (Math.abs(x1 - x0) >= Math.abs(y1 - y0)) across(), along();
  else along(), across();
  return out;
}

// ---- find and replace ----
export interface Query {
  type: string;
  subtypes: boolean;
  /** Only the ones whose var is this, set on the map or by their type */
  varName?: string;
  varValue?: unknown;
}
export interface Hit {
  x: number;
  y: number;
  z: number;
  /** Its place in the tile's list */
  i: number;
  atom: Atom;
}

export function matches(tree: TypeTree, q: Query, a: Atom): boolean {
  if (q.type && (q.subtypes ? !(a.type === q.type || a.type.startsWith(`${q.type}/`) || tree.isType(a.type, q.type)) : a.type !== q.type)) return false;
  return !q.varName || sameValue(varOf(tree, a, q.varName), q.varValue) || (q.varValue === undefined && !!a.vars && q.varName in a.vars);
}

export function find(doc: MapDoc, tree: TypeTree, q: Query, within: { z: number; rect: Rect | null } | null): Hit[] {
  const out: Hit[] = [];
  const known = new Map<Atom, boolean>();
  for (let z = 0; z < doc.depth; z++) {
    if (within && within.z !== z) continue;
    const r = within?.rect ?? { x0: 0, y0: 0, x1: doc.width - 1, y1: doc.height - 1 };
    for (const [x, y] of tilesOf(r))
      doc.atoms(x, y, z).forEach((atom, i) => {
        let hit = known.get(atom);
        if (hit === undefined) known.set(atom, (hit = matches(tree, q, atom)));
        if (hit) out.push({ x, y, z, i, atom });
      });
  }
  return out;
}

/** Every hit turned into what `change` makes of it, or taken off for null. Hits that are no longer there are left */
export function changeHits(doc: MapDoc, hits: Hit[], change: (a: Atom) => Atom | null): number {
  const tiles = new Map<number, Hit[]>();
  for (const h of hits) {
    const i = doc.index(h.x, h.y, h.z);
    (tiles.get(i) ?? tiles.set(i, []).get(i)!).push(h);
  }
  let n = 0;
  for (const list of tiles.values()) {
    const { x, y, z } = list[0];
    const here = doc.atoms(x, y, z);
    const out: Atom[] = [];
    here.forEach((a, i) => {
      if (!list.some((h) => h.i === i && h.atom === a)) return void out.push(a);
      n++;
      const to = change(a);
      if (to) out.push(to);
    });
    doc.set(x, y, z, tidy(out));
  }
  return n;
}
