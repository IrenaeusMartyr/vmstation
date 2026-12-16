/** What the game's code says an atom looks like (server/looks.ts makes them, web/sprites.ts draws them) */
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "./map";
import type { TypeDef } from "./types";

export interface Look {
  icon: string;
  state: string;
  dir: number;
  layer: number;
  plane: number;
  color?: string;
  alpha?: number;
  px?: number;
  py?: number;
  turn?: number;
  resize?: number;
  overlays?: Overlay[];
  /** Atmos machinery: the ways it opens, the piping layer it is on, and whether it joins every layer */
  pipe?: PipeEnds;
  /** Power machines: a cable under it ends in a node */
  node?: boolean;
}

export interface PipeEnds {
  dirs: number;
  layer: number;
  all: boolean;
}

export interface LooksRequest {
  id: number;
  atoms: Atom[];
}

export type LooksReply =
  | { kind: "types"; types: Record<string, TypeDef> }
  | { kind: "ready" }
  | { kind: "looks"; id: number; looks: (Look | null)[] }
  | { kind: "failed"; error: string };

/** What was made out ahead of time: the looks themselves, and by signature which of them (null for the type's own icon) */
export interface LookList {
  looks: Look[];
  by: Record<string, number | null>;
}

/** The vars that only move, turn or colour a look */
const ON_TOP = { dir: "dir", pixelX: "px", pixelY: "py", color: "color", alpha: "alpha", layer: "layer" } as const;

/** The look of an atom from a list: its own, or its type's with the atom's vars on top where nobody made this one out */
export function lookFor(list: LookList, atom: Atom, signature: string): Look | null {
  const at = (key: string) => {
    const i = list.by[key];
    return i === undefined ? undefined : i === null ? null : list.looks[i];
  };
  const own = at(signature);
  if (own !== undefined) return own;
  const { vars = {} } = atom;
  const turned = typeof vars.dir === "number" ? at(`${atom.type}{dir=${vars.dir}}`) : undefined;
  const base = turned ?? at(atom.type);
  // Another icon is another thing: best drawn as the atom says
  if (!base || "icon" in vars || "iconState" in vars) return null;
  const look: Look = { ...base };
  for (const [name, field] of Object.entries(ON_TOP)) if (name in vars && (typeof vars[name] === "number" || name === "color")) Object.assign(look, { [field]: vars[name] });
  return look;
}
