// The right click menu: the verbs of everything on a tile, asked of the server and shown where the mouse was
import type { ContextAtom, ContextItem, ContextPacket } from "@vmstation/shared";
import { h } from "../ui/dom";
import { iconImg } from "./icons";
import { net } from "./net";

/** Three quarters of a tile: small, and a crayon can still be told from a pen */
const PREVIEW_SIZE = 24;

let pos = { x: 0, y: 0 };
/** Where the next menu opens, on the page */
export function setContextPos(at: { x: number; y: number }) {
  pos = at;
}

let shown: HTMLElement | null = null;

/** Moves the menu back inside the view it belongs to */
function keepInView(el: HTMLElement, bounds: DOMRect) {
  const r = el.getBoundingClientRect();
  let left = r.left;
  let top = r.top;
  if (r.right > bounds.right) left = bounds.right - r.width;
  if (r.bottom > bounds.bottom) top = bounds.bottom - r.height;
  el.style.left = `${Math.max(bounds.left, left)}px`;
  el.style.top = `${Math.max(bounds.top, top)}px`;
}

/** Shows the menu, kept inside `bounds` */
export function showContext(d: ContextPacket, bounds: DOMRect) {
  shown?.remove();
  const el = h("div", { class: "context-menu", style: { left: `${pos.x}px`, top: `${pos.y}px` } });
  const verbLink = (it: ContextItem) => h("a", { onclick: () => { net.verb(it.verb, it.args ?? {}); el.remove(); } }, it.label);
  const named = ({ name, look }: ContextAtom) => h("span", { class: "named" }, iconImg(look.icon, look.state, { ...look, size: PREVIEW_SIZE }), name);
  if (d.atoms.length < 2) {
    el.append(h("div", { class: "head" }, named(d.atoms[0])), ...d.items.map(verbLink));
  } else {
    // Several things on the tile: one entry each, its verbs in a submenu (BYOND's right click)
    for (const a of d.atoms) {
      const sub = h("div", { class: "context-menu sub" }, ...a.items.map(verbLink));
      el.append(h("div", { class: "entry" }, named(a), h("span", { class: "arrow" }, "\u25B8"), sub));
    }
  }
  document.body.append(el);
  keepInView(el, bounds);
  // a submenu opens to the left, or higher up, when it would leave the view
  for (const entry of el.querySelectorAll<HTMLElement>(".entry")) {
    entry.addEventListener("mouseenter", () => {
      const sub = entry.querySelector<HTMLElement>(".sub");
      if (!sub) return;
      sub.style.left = sub.style.right = sub.style.top = "";
      const r = sub.getBoundingClientRect();
      if (r.right > bounds.right) {
        sub.style.left = "auto";
        sub.style.right = "100%";
      }
      if (r.bottom > bounds.bottom) sub.style.top = `${Math.max(bounds.top - entry.getBoundingClientRect().top, bounds.bottom - r.bottom - 1)}px`;
    });
  }
  shown = el;
  setTimeout(() => window.addEventListener("mousedown", function close(e) {
    if (!el.contains(e.target as Node)) {
      el.remove();
      window.removeEventListener("mousedown", close);
    }
  }), 0);
}
