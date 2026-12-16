/** Turning and mirroring: a brush, one atom, or a whole copied block */
import { EAST, NORTH, SOUTH, WEST, turnDir } from "@vmstation/shared";
import type { Atom } from "./map";
import { numberOf, withVar, type Clip } from "./edit";
import { kindOf, type TypeTree } from "./types";

/** Whether an atom faces a way at all. Turning a block shouldn't give every table in it a dir */
export type Faces = (a: Atom) => boolean;
export type Turn = "left" | "right" | "across" | "down";

const MIRROR: Record<"across" | "down", (d: number) => number> = {
  across: (d) => (d & (NORTH | SOUTH)) | (d & EAST ? WEST : 0) | (d & WEST ? EAST : 0),
  down: (d) => (d & (EAST | WEST)) | (d & NORTH ? SOUTH : 0) | (d & SOUTH ? NORTH : 0),
};
export const turnedDir = (d: number, how: Turn) => (how === "across" || how === "down" ? MIRROR[how](d) : turnDir(d, how === "right" ? 90 : -90));

/** An atom turned about the middle of its tile: the way it faces and how far it's pushed off the middle */
export function turnAtom(tree: TypeTree, atom: Atom, how: Turn, faces: Faces): Atom {
  const kind = kindOf(atom.type);
  if (kind === "area") return atom;
  let out = atom;
  if (faces(atom)) {
    let dir = turnedDir(numberOf(tree, atom, "dir", SOUTH), how);
    // A bent pipe or disposal is one of the diagonals, and a mirrored one is another: the same rule does for both
    if (dir === 0) dir = SOUTH;
    out = withVar(tree, out, "dir", dir);
  }
  if (kind === "turf") return out;
  const x = numberOf(tree, atom, "pixelX");
  const y = numberOf(tree, atom, "pixelY");
  if (!x && !y) return out;
  // pixelY points up
  const [nx, ny] = { right: [y, -x], left: [-y, x], across: [-x, y], down: [x, -y] }[how];
  return withVar(tree, withVar(tree, out, "pixelX", nx + 0), "pixelY", ny + 0);
}

export function turnClip(tree: TypeTree, clip: Clip, how: Turn, faces: Faces): Clip {
  const swap = how === "left" || how === "right";
  const width = swap ? clip.height : clip.width;
  const height = swap ? clip.width : clip.height;
  const cells: Clip["cells"] = new Array(clip.cells.length).fill(null);
  clip.cells.forEach((atoms, i) => {
    const x = i % clip.width;
    const y = Math.floor(i / clip.width);
    const [nx, ny] = { right: [clip.height - 1 - y, x], left: [y, clip.width - 1 - x], across: [clip.width - 1 - x, y], down: [x, clip.height - 1 - y] }[how];
    cells[ny * width + nx] = atoms && atoms.map((a) => turnAtom(tree, a, how, faces));
  });
  return { width, height, cells };
}
