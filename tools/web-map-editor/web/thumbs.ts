/** Little pictures of atoms in lists, drawn when they come into sight and again when their sprite arrives */
import type { Atom } from "../core/map";
import { h } from "./dom";
import type { Sprites } from "./sprites";

const shown = new Map<HTMLCanvasElement, { atom: Atom; missing: Set<string> }>();
let sprites: Sprites;

export function startThumbs(s: Sprites) {
  sprites = s;
  s.listeners.add((arrived) => {
    for (const [canvas, t] of shown) {
      if (!canvas.isConnected) shown.delete(canvas);
      else if ([...t.missing].some((m) => arrived.has(m))) t.missing = sprites.thumb(canvas, t.atom);
    }
  });
}
export function thumb(atom: Atom, size = 32): HTMLCanvasElement {
  const canvas = h("canvas", { class: "thumb", width: size, height: size, "aria-hidden": "true" });
  shown.set(canvas, { atom, missing: sprites.thumb(canvas, atom) });
  return canvas;
}
