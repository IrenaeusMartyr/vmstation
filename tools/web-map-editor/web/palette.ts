/** The type browser: search, the brushes used last and the ones kept, and the whole tree. Only the rows in sight exist */
import type { Atom } from "../core/map";
import { kindOf, type Kind, type TypeTree } from "../core/types";
import type { App } from "./app";
import { fill, h, icon, iconButton, menuAt } from "./dom";
import { keep, load } from "./store";
import { thumb } from "./thumbs";

const ROW = 38;
const SPARE_ROWS = 6;
const KINDS: [Kind, string][] = [["turf", "Turfs"], ["obj", "Objects"], ["mob", "Mobs"], ["area", "Areas"]];

/** Types that have every word of the search in their path or name, the closest first */
export function searchTypes(tree: TypeTree, text: string, among: string[]): string[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return among;
  const out: [number, string][] = [];
  for (const path of among) {
    const name = tree.name(path).toLowerCase();
    const low = path.toLowerCase();
    if (!words.every((w) => low.includes(w) || name.includes(w))) continue;
    const last = low.slice(low.lastIndexOf("/") + 1);
    const whole = words.join(" ");
    // The thing itself before its many kinds, and the thing before what only mentions it
    const rank = low === whole ? 0 : name === whole || last === whole.replace(/ /g, "_") ? 1 : name.startsWith(whole) || last.startsWith(words[0]) ? 2 : words.every((w) => name.includes(w)) ? 3 : 4;
    out.push([rank * 1000 + path.length, path]);
  }
  return out.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1)).map((o) => o[1]);
}

interface Row {
  path: string;
  depth: number;
  branch: boolean;
}

export function palette(app: App) {
  const { tree } = app;
  let kinds = new Set<Kind>(load<Kind[]>("kinds", []));
  let here = false;
  const open = new Set<string>(load("openTypes", ["/turf", "/turf/open", "/turf/closed"]));
  let rows: Row[] = [];
  let cursor = -1;

  const search = h("input", { type: "search", placeholder: "Search types: “glass airlock”, “wall”…", "aria-label": "Search types", spellcheck: "false", autocomplete: "off" });
  const filters = h("div", { class: "chips" });
  const quick = h("div", { class: "quick" });
  const body = h("div", { class: "rows" });
  const scroll = h("div", { class: "scroll", tabindex: "0", role: "listbox", "aria-label": "Types" }, body);
  const count = h("p", { class: "note" });

  const used = () => {
    const doc = app.tab?.doc;
    const out = new Set<string>();
    if (doc) for (const c of new Set(doc.levels.flat())) for (const a of c.atoms) out.add(a.type);
    return out;
  };

  const build = () => {
    const text = search.value.trim();
    let all = tree.placeable();
    if (here) {
      const u = used();
      all = [...u].sort();
    }
    if (kinds.size) all = all.filter((p) => kinds.has(kindOf(p)!));
    rows = [];
    if (text || here) rows = searchTypes(tree, text, all).map((path) => ({ path, depth: 0, branch: false }));
    else {
      const walk = (path: string, depth: number) => {
        const kids = tree.children(path);
        rows.push({ path, depth, branch: kids.length > 0 });
        if (open.has(path)) for (const k of kids) walk(k, depth + 1);
      };
      for (const root of ["/turf", "/obj", "/mob", "/area"]) if (!kinds.size || kinds.has(kindOf(root)!)) walk(root, 0);
    }
    cursor = -1;
    count.textContent = text || here ? (rows.length ? `${rows.length.toLocaleString()} types` : "Nothing matches. Try fewer words, or another filter.") : "";
    body.style.height = `${rows.length * ROW}px`;
    draw(true);
  };

  let drawn = "";
  const draw = (force = false) => {
    const first = Math.max(0, Math.floor(scroll.scrollTop / ROW) - SPARE_ROWS);
    const last = Math.min(rows.length, Math.ceil((scroll.scrollTop + scroll.clientHeight) / ROW) + SPARE_ROWS);
    const key = `${first}-${last}`;
    if (!force && key === drawn) return;
    drawn = key;
    const searching = !!search.value.trim() || here;
    fill(
      body,
      rows.slice(first, last).map((r, n) => {
        const i = first + n;
        const real = tree.exists(r.path);
        const atom: Atom = { type: r.path };
        const last2 = r.path.slice(r.path.lastIndexOf("/") + 1);
        return h(
          "div",
          {
            class: `type-row${i === cursor ? " cursor" : ""}${app.brush?.type === r.path ? " current" : ""}`,
            role: "option",
            "aria-selected": String(app.brush?.type === r.path),
            style: `top:${i * ROW}px;padding-left:${searching ? 8 : 4 + r.depth * 14}px`,
            title: r.path,
            onclick: () => choose(i),
            oncontextmenu: (e: MouseEvent) => {
              e.preventDefault();
              menuAt(e.clientX, e.clientY, [
                { label: app.isPinned(atom) ? "Unpin" : "Pin for later", run: () => app.pin(atom) },
                { label: "Find on this map", run: () => app.findType?.(r.path) },
                { label: "Copy the path", run: () => void navigator.clipboard.writeText(r.path) },
              ]);
            },
          },
          searching ? null : r.branch ? iconButton("right", open.has(r.path) ? "Fold" : "Unfold", (e) => (e.stopPropagation(), toggle(r.path)), { class: `twist${open.has(r.path) ? " open" : ""}`, tabindex: "-1" }) : h("span", { class: "twist" }),
          // A turf that names no sprite is only there for its subtypes: its sheet's nameless one is an error sign
          real && (kindOf(r.path) !== "turf" || tree.vars(r.path).iconState) ? thumb(atom) : h("span", { class: "thumb" }),
          h("span", { class: "type-name" }, h("b", null, searching ? tree.name(r.path) : last2), h("small", null, searching ? r.path : real && tree.name(r.path) !== last2 ? tree.name(r.path) : "")),
        );
      }),
    );
  };

  const toggle = (path: string) => {
    if (!open.delete(path)) open.add(path);
    keep("openTypes", [...open]);
    build();
  };
  const choose = (i: number) => {
    const r = rows[i];
    if (!r) return;
    cursor = i;
    if (tree.exists(r.path)) app.setBrush({ type: r.path });
    // A folder with nothing of its own to put down only opens
    if (r.branch && (!open.has(r.path) || !tree.exists(r.path))) toggle(r.path);
    else draw(true);
  };
  const moveCursor = (by: number) => {
    cursor = Math.max(0, Math.min(rows.length - 1, cursor + by));
    const top = cursor * ROW;
    if (top < scroll.scrollTop) scroll.scrollTop = top;
    else if (top + ROW > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = top + ROW - scroll.clientHeight;
    draw(true);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") moveCursor(1);
    else if (e.key === "ArrowUp") moveCursor(-1);
    else if (e.key === "Enter") choose(Math.max(0, cursor));
    else if (e.key === "ArrowRight" && e.target !== search && rows[cursor]?.branch && !open.has(rows[cursor].path)) toggle(rows[cursor].path);
    else if (e.key === "ArrowLeft" && e.target !== search && open.has(rows[cursor]?.path)) toggle(rows[cursor].path);
    else if (e.key === "Escape") {
      if (search.value) {
        search.value = "";
        build();
      } else (document.activeElement as HTMLElement).blur();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  search.addEventListener("keydown", keys);
  scroll.addEventListener("keydown", keys);
  search.addEventListener("input", () => {
    scroll.scrollTop = 0;
    build();
  });
  scroll.addEventListener("scroll", () => draw());
  new ResizeObserver(() => draw()).observe(scroll);

  const drawFilters = () =>
    fill(
      filters,
      KINDS.map(([k, label]) =>
        h("button", { type: "button", "aria-pressed": String(kinds.has(k)), onclick: () => {
          if (!kinds.delete(k)) kinds = new Set([k]);
          keep("kinds", [...kinds]);
          drawFilters();
          build();
        } }, label),
      ),
      h("button", { type: "button", "aria-pressed": String(here), title: "Only the types this map has already", onclick: () => ((here = !here), drawFilters(), build()) }, "On this map"),
    );

  const drawQuick = () => {
    const strip = (label: string, atoms: Atom[]) =>
      atoms.length
        ? h("section", null, h("h3", null, label), h("div", { class: "strip" }, atoms.map((a) => h("button", { type: "button", class: "swatch", title: `${tree.name(a.type)}\n${a.type}${a.vars ? `\n${JSON.stringify(a.vars)}` : ""}`, "aria-label": tree.name(a.type), onclick: () => app.setBrush(a), oncontextmenu: (e: MouseEvent) => (e.preventDefault(), app.pin(a)) }, thumb(a)))))
        : null;
    const pins = app.pinned.filter((a) => tree.exists(a.type));
    fill(quick, strip("Pinned", pins), strip("Recent", app.recent.filter((a) => tree.exists(a.type)).slice(0, 16)));
  };

  app.on(["brush"], () => (drawQuick(), draw(true)));
  app.on(["types"], () => (drawQuick(), build()));
  app.on(["tab"], () => here && build());
  drawFilters();
  drawQuick();
  queueMicrotask(build);
  return {
    el: h("div", { class: "panel" }, h("div", { class: "search" }, icon("search") as unknown as Node, search), filters, quick, count, scroll),
    focus: () => (search.focus(), search.select()),
  };
}
