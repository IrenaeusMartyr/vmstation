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
