/** The right side: what's on the selected tile and its variables, the brush, what's shown, and the whole map small */
import { place, rectHeight, rectWidth, removeAt, withVar } from "../core/edit";
import type { Atom } from "../core/map";
import { CATEGORIES, kindOf } from "../core/types";
import { type App, VIEWS } from "./app";
import { fill, h, icon, iconButton } from "./dom";
import { thumb } from "./thumbs";
import { addVar, varEditor } from "./vars";
import { keep, load } from "./store";
import type { Shown } from "./view";

/** Variables that stay folded and filtered as another atom is picked */
interface VarsShown {
  all: boolean;
  filter: string;
}

function varsOf(app: App, atom: Atom, set: (name: string, value: unknown) => void, shown: VarsShown, redraw: () => void): HTMLElement {
  const total = Object.keys(app.tree.vars(atom.type)).length;
  const search = h("input", { type: "search", placeholder: `Filter ${total} variables`, "aria-label": "Filter variables" });
  search.value = shown.filter;
  const list = h("div", { class: "vars" });
  const draw = () => fill(list, varEditor(app, atom, set, shown.all, shown.filter));
  search.addEventListener("input", () => {
    shown.filter = search.value;
    draw();
  });
  draw();
  return h("div", { class: "var-box" }, search, list, shown.filter ? null : h("button", { type: "button", class: "link", onclick: () => ((shown.all = !shown.all), redraw()) }, shown.all ? "Show only the usual ones" : `Show all ${total}`), addVar(app, atom, set));
}

export function inspector(app: App): HTMLElement {
  const el = h("section", { class: "inspector" });
  const shown: VarsShown = { all: false, filter: "" };
  let dragged = -1;

  const draw = () => {
    const t = app.tab;
    // Someone is typing in here: what they're on stays until they're done
    if (el.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && document.activeElement.type === "search") return;
    const top = el.querySelector(".stack")?.scrollTop ?? 0;
    if (!t?.selection) return fill(el, h("h2", null, "Tile"), h("p", { class: "note" }, "Nothing selected. Click something on the map to see what it's made of."));
    const r = t.selection;
    if (rectWidth(r) * rectHeight(r) > 1) return drawBlock();
    const [x, y] = [r.x0, r.y0];
    const atoms = t.doc.atoms(x, y, t.z);
    const at = app.coords(x, y);
    const rows = atoms.map((atom, i) => ({ atom, i })).reverse();
    // The turf and area are last in the file and first underfoot
    rows.sort((a, b) => Number(kindOf(a.atom.type) === "area") - Number(kindOf(b.atom.type) === "area") || Number(kindOf(a.atom.type) === "turf") - Number(kindOf(b.atom.type) === "turf"));
    const loose = (a: Atom) => !["turf", "area"].includes(kindOf(a.type)!);
    const move = (from: number, to: number) => {
      const atom = atoms[from];
      if (from === to || !atom || !loose(atom) || !atoms[to] || !loose(atoms[to])) return;
      const rest = removeAt(atoms, from);
      rest.splice(to, 0, atom);
      app.step("Reorder", (doc, z) => doc.set(x, y, z, rest));
      app.select(r, { x, y, i: to });
    };
    const picked = t.picked && t.picked.x === x && t.picked.y === y ? t.picked.i : -1;
    const atom = atoms[picked];
    fill(
      el,
      h("h2", null, "Tile", h("small", null, `${at.x}, ${at.y}${t.doc.depth > 1 ? `, ${at.z}` : ""}`)),
      h(
        "div",
        { class: "stack", role: "listbox", "aria-label": "What's on the tile, top first" },
        rows.map(({ atom: a, i }) =>
          h(
            "div",
            {
              class: `atom${i === picked ? " picked" : ""}${app.tree.exists(a.type) ? "" : " unknown"}${app.touchable(a) ? "" : " dimmed"}`,
              role: "option",
              tabindex: "0",
              "aria-selected": String(i === picked),
              draggable: loose(a),
              title: a.type,
              onclick: () => app.select(r, i === picked ? null : { x, y, i }),
              onkeydown: (e: KeyboardEvent) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), app.select(r, { x, y, i })),
              ondblclick: () => app.setBrush(a),
              ondragstart: () => (dragged = i),
              ondragover: (e: DragEvent) => loose(a) && e.preventDefault(),
              ondrop: (e: DragEvent) => (e.preventDefault(), move(dragged, i)),
            },
            thumb(a),
            h("span", { class: "type-name" }, h("b", null, typeof a.vars?.name === "string" ? a.vars.name : app.tree.name(a.type)), h("small", null, app.tree.exists(a.type) ? a.type : `Unknown type ${a.type}`)),
            a.vars ? h("span", { class: "badge", title: `${Object.keys(a.vars).length} variables set on the map` }, Object.keys(a.vars).length) : null,
          ),
        ),
      ),
      atom
        ? h(
            "div",
            { class: "picked-box" },
            h(
              "div",
              { class: "bar" },
              h("button", { type: "button", onclick: () => app.setBrush(atom) }, "Use as brush"),
              loose(atom) ? iconButton("up", "Move up the pile", () => move(picked, picked + 1)) : null,
              loose(atom) ? iconButton("down", "Move down the pile", () => move(picked, picked - 1)) : null,
              iconButton("turnLeft", "Turn left (Shift+R)", () => app.turn("left")),
              iconButton("turnRight", "Turn right (R)", () => app.turn("right")),
              loose(atom) ? iconButton("copy", "Double it", () => app.step("Duplicate", (doc, z) => doc.set(x, y, z, place(atoms, atom)))) : null,
              iconButton("search", "Find every one of these", () => app.findType?.(atom.type)),
              loose(atom) ? iconButton("trash", "Delete", () => app.deleteAtom(x, y, picked)) : null,
            ),
            h("p", { class: "path" }, atom.type),
            varsOf(app, atom, (n, v) => app.setVar(n, v), shown, draw),
          )
        : h("p", { class: "note" }, "Click one to see and set its variables. Drag them to change which is on top."),
    );
    const stack = el.querySelector(".stack");
    if (stack) stack.scrollTop = top;
  };

  const drawBlock = () => {
    const t = app.tab!;
    const r = t.selection!;
    const counts = new Map<string, number>();
    for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) for (const a of t.doc.atoms(x, y, t.z)) counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
    const list = [...counts].sort((a, b) => b[1] - a[1]);
    fill(
      el,
      h("h2", null, "Selection", h("small", null, `${rectWidth(r)} × ${rectHeight(r)}`)),
      h("div", { class: "bar" }, h("button", { type: "button", onclick: () => app.copySelection() }, "Copy"), h("button", { type: "button", onclick: () => app.saveStamp?.() }, "Keep as a stamp"), iconButton("turnLeft", "Turn left", () => app.turn("left")), iconButton("turnRight", "Turn right", () => app.turn("right")), iconButton("across", "Mirror across", () => app.turn("across")), iconButton("trash", "Delete the objects", () => app.deleteSelection())),
      h("div", { class: "stack tall" }, list.map(([type, n]) => h("div", { class: "atom", title: type, role: "button", tabindex: "0", onclick: () => app.findType?.(type, true) }, thumb({ type }), h("span", { class: "type-name" }, h("b", null, app.tree.name(type)), h("small", null, type)), h("span", { class: "badge" }, n)))),
    );
  };
  app.on(["selection", "doc", "tab", "types", "shown"], draw);
  draw();
  return el;
}

/** The brush and what's set on it */
export function brushBox(app: App): HTMLElement {
  const el = h("section", { class: "brush-box" });
  const shown: VarsShown = { all: false, filter: "" };
  let open = false;
  const draw = () => {
    const b = app.brush;
    if (!b) return fill(el, h("h2", null, "Brush"), h("p", { class: "note" }, "Choose a type on the left."));
    const n = Object.keys(b.vars ?? {}).length;
    fill(
      el,
      h("h2", null, "Brush", iconButton("pin", app.isPinned(b) ? "Unpin this brush" : "Pin this brush", () => app.pin(b), { "aria-pressed": String(app.isPinned(b)) })),
      h("div", { class: "atom", title: b.type }, thumb(b, 40), h("span", { class: "type-name" }, h("b", null, typeof b.vars?.name === "string" ? b.vars.name : app.tree.name(b.type)), h("small", null, b.type))),
      h("button", { type: "button", class: "link", "aria-expanded": String(open), onclick: () => ((open = !open), draw()) }, open ? "Hide its variables" : n ? `${n} variable${n === 1 ? "" : "s"} set. Edit` : "Set variables on it"),
      open ? varsOf(app, b, (name, v) => app.setBrush(withVar(app.tree, b, name, v), false), shown, draw) : null,
    );
  };
  app.on(["brush", "types"], draw);
  draw();
  return el;
}

/** A heading that folds what's below it away, and stays as it was left */
function folding(id: string, title: string, redraw: () => void) {
  let open = load(`open.${id}`, true);
  return {
    get open() {
      return open;
    },
    heading: (...more: Node[]) =>
      h("h2", null, h("button", { type: "button", class: `fold${open ? " open" : ""}`, "aria-expanded": String(open), onclick: () => (keep(`open.${id}`, (open = !open)), redraw()) }, icon("right") as unknown as Node, title), ...more),
  };
}

const NEXT: Record<Shown, Shown> = { on: "dim", dim: "off", off: "on" };
const SAYS: Record<Shown, string> = { on: "shown", dim: "dimmed, and left alone by the tools", off: "hidden, and left alone by the tools" };

export function layers(app: App): HTMLElement {
  const el = h("section", { class: "layers" });
  const onlyThis = (id: string) => app.setShown(Object.fromEntries(CATEGORIES.map((o) => [o.id, o.id === id ? "on" : o.id === "turf" ? "dim" : "off"])));
  const draw = () => {
    if (!fold.open) return fill(el, fold.heading());
    const { shown } = app.view;
    const same = VIEWS.find((v) => CATEGORIES.every((c) => v.shown[c.id] === shown[c.id]));
    fill(
      el,
      fold.heading(),
      h("div", { class: "chips" }, VIEWS.map((v, i) => h("button", { type: "button", "aria-pressed": String(v === same), title: `Alt+${i + 1}`, onclick: () => app.setShown(v.shown) }, v.label))),
      h("div", { class: "layer-grid" }, CATEGORIES.map((c) => h("button", { type: "button", class: `layer ${shown[c.id]}`, title: `${c.label}: ${SAYS[shown[c.id]]}. Click to change, Shift+click for only this`, "aria-label": `${c.label}, ${SAYS[shown[c.id]]}`, onclick: (e: MouseEvent) => (e.shiftKey ? onlyThis(c.id) : app.setShown({ [c.id]: NEXT[shown[c.id]] })) }, icon3(shown[c.id]), c.label))),
    );
  };
  const fold = folding("layers", "Layers", draw);
  app.on(["shown"], draw);
  draw();
  return el;
}
const icon3 = (s: Shown) => icon({ on: "eye", dim: "dim", off: "eyeOff" }[s]) as unknown as Node;

const MINI = 150;
export function minimap(app: App): HTMLElement {
  const base = document.createElement("canvas");
  const canvas = h("canvas", { class: "minimap", "aria-label": "The whole map. Click to go there" });
  const size = h("small");
  let timer = 0;
  let waiting = false;

  const notable = (atoms: readonly Atom[]) => atoms.find((a) => a.type.startsWith("/obj/machinery/door/") || a.type.startsWith("/obj/structure/window") || a.type.startsWith("/obj/effect/spawner/structure/window")) ?? atoms.find((a) => kindOf(a.type) === "turf");
  const paintBase = () => {
    timer = 0;
    const t = app.tab;
    if (!t) return;
    const { doc } = t;
    base.width = doc.width;
    base.height = doc.height;
    const ctx = base.getContext("2d")!;
    waiting = false;
    const known = new Map<unknown, string>();
    doc.levels[t.z].forEach((cell, i) => {
      let c = known.get(cell);
      if (c === undefined) {
        const a = notable(cell.atoms);
        const avg = a ? (app.tree.isType(a.type, "/turf/open/space") ? "#0b0d12" : app.sprites.average(a)) : "#000";
        if (avg === null) waiting = true;
        known.set(cell, (c = avg ?? "#333"));
      }
      ctx.fillStyle = c;
      ctx.fillRect(i % doc.width, Math.floor(i / doc.width), 1, 1);
    });
    draw();
  };
  const soon = (ms: number) => (timer ||= window.setTimeout(paintBase, ms));
  const draw = () => {
    const t = app.tab;
    canvas.hidden = !t;
    size.textContent = t ? `${t.doc.width} × ${t.doc.height}${t.doc.depth > 1 ? ` × ${t.doc.depth}` : ""}` : "";
    if (!t) return;
    const k = Math.min(MINI / t.doc.width, MINI / t.doc.height);
    const ratio = devicePixelRatio || 1;
    const w = Math.round(t.doc.width * k);
    const hgt = Math.round(t.doc.height * k);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(hgt * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(hgt * ratio);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${hgt}px`;
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.imageSmoothingEnabled = k < 1;
    ctx.drawImage(base, 0, 0, w, hgt);
    const b = app.view.bounds();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#f0b24a";
    ctx.strokeRect(b.x0 * k + 0.75, b.y0 * k + 0.75, Math.max(4, (b.x1 - b.x0 + 1) * k - 1.5), Math.max(4, (b.y1 - b.y0 + 1) * k - 1.5));
  };
  const go = (e: PointerEvent) => {
    const t = app.tab;
    if (!t || !(e.buttons & 1)) return;
    const r = canvas.getBoundingClientRect();
    t.camera.x = ((e.clientX - r.left) / r.width) * t.doc.width;
    t.camera.y = ((e.clientY - r.top) / r.height) * t.doc.height;
    app.view.refresh();
  };
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    go(e);
  });
  canvas.addEventListener("pointermove", go);
  app.on(["tab"], paintBase);
  app.on(["doc"], () => soon(400));
  app.sprites.listeners.add(() => waiting && soon(300));
  app.frames.add(draw);
  const el = h("section", { class: "minimap-box" });
  const fold = folding("map", "Map", () => layOut());
  const layOut = () => fill(el, fold.heading(size), fold.open ? canvas : null);
  layOut();
  return el;
}
