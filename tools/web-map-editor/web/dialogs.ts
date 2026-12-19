/** The dialogs: opening and making maps, saving under a name, sizes, places, and everything the editor can do by name */
import { MapDoc, MAX_LEVELS, MAX_SIDE } from "../core/map";
import { api } from "./api";
import type { App, Tab } from "./app";
import { ask, dialog, fill, h } from "./dom";
import { pickType } from "./vars";

export interface Command {
  id: string;
  label: string;
  menu: "File" | "Edit" | "Map" | "View" | "Tools";
  keys?: string[];
  run: () => unknown;
  when?: () => boolean;
  checked?: () => boolean;
  /** Not in the menu, only by its key and in the list of everything */
  quiet?: boolean;
}

/** A browser has begun a download well before this */
const DOWNLOAD_STARTS_MS = 60_000;

/** A list narrowed by typing, chosen from with the arrows and Enter */
function chooser<T>(title: string, placeholder: string, items: T[], show: (t: T) => { name: string; detail: string; more?: string }): Promise<T | null> {
  return dialog<T>(title, (done) => {
    let found = items;
    let at = 0;
    const list = h("div", { class: "pick-list", role: "listbox" });
    const draw = () => {
      fill(list, found.slice(0, 200).map((t, i) => {
        const s = show(t);
        return h("button", { type: "button", role: "option", "aria-selected": String(i === at), tabindex: "-1", onclick: () => done(t) }, h("span", { class: "type-name" }, h("b", null, s.name), h("small", null, s.detail)), s.more ? h("kbd", null, s.more) : null);
      }));
      if (!found.length) list.append(h("p", { class: "note" }, "Nothing matches."));
      list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    };
    const search = h("input", { type: "search", placeholder, "aria-label": placeholder, autofocus: true, spellcheck: "false" });
    search.addEventListener("input", () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      found = items.filter((t) => {
        const s = show(t);
        const text = `${s.name} ${s.detail}`.toLowerCase();
        return words.every((w) => text.includes(w));
      });
      at = 0;
      draw();
    });
    search.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") at = Math.min(found.length - 1, at + 1);
      else if (e.key === "ArrowUp") at = Math.max(0, at - 1);
      else if (e.key === "Enter") return found[at] !== undefined ? done(found[at]) : undefined;
      else return;
      e.preventDefault();
      draw();
    });
    draw();
    return [search, list];
  }, true);
}

export async function openMap(app: App) {
  const maps = await api.maps.list().catch((e) => (app.fail(e), null));
  if (!maps) return;
  const rank = (p: string) => {
    const i = app.recentMaps.indexOf(p);
    return i < 0 ? 999 : i;
  };
  // The recent ones first, then the stations, then the biggest
  maps.sort((a, b) => rank(a.path) - rank(b.path) || Number(!!b.station) - Number(!!a.station) || b.bytes - a.bytes);
  const file = await chooser("Open a map", `Search ${maps.length} maps`, maps, (m) => ({ name: m.path.slice(m.path.lastIndexOf("/") + 1).replace(/\.json$/, ""), detail: m.path, more: m.yours ? "yours" : rank(m.path) < 999 ? "recent" : m.station ? "station" : undefined }));
  if (file) await app.open(file.path);
}

/** On the website: a map file from the computer, such as one that was downloaded before or came from somebody else */
export function openFile(app: App) {
  const field = h("input", { type: "file", accept: ".json,application/json" });
  field.addEventListener("change", () => void (async () => {
    const file = field.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      MapDoc.parse(text);
      await app.open(await api.bring!(file.name, text));
    } catch (e) {
      app.toast(`${file.name} can't be opened: ${(e as Error).message}`, "error");
    }
  })());
  field.click();
}

/** On the website: the map as a file on the computer, as it is now */
export function downloadMap(app: App) {
  const t = app.tab;
  if (!t) return;
  t.doc.commit();
  const name = t.path ? t.path.slice(t.path.lastIndexOf("/") + 1) : `${t.doc.name.replace(/[^\w .()+-]+/g, "_")}.json`;
  const link = h("a", { href: URL.createObjectURL(new Blob([t.doc.serialize()], { type: "application/json" })), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), DOWNLOAD_STARTS_MS);
}

/** On the website: a map as it came with the editor, without what was done to it since */
export async function backToOriginal(app: App) {
  const path = app.tab?.path;
  if (!path) return;
  if ((await ask("Back to the original?", `${path} will be as it came with the editor. What you did to it is gone; files you downloaded stay where they are.`, [{ label: "Cancel", value: "no" }, { label: "Back to the original", value: "yes", danger: true }])) !== "yes") return;
  try {
    await api.original!(path);
    await app.reread(app.tab!);
  } catch (e) {
    app.fail(e);
  }
}

export async function commandList(app: App, commands: Command[]) {
  const list = commands.filter((c) => !c.when || c.when());
  const c = await chooser("Do anything", "Type what you want to do", list, (x) => ({ name: x.label, detail: x.menu, more: x.keys?.[0] }));
  void c?.run();
}

const number = (label: string, value: number, max: number, min = 1) => {
  const el = h("input", { type: "number", min: String(min), max: String(max), required: true });
  el.value = String(value);
  return { el, row: h("label", { class: "field" }, label, el), get: () => Math.round(Number(el.value)) };
};
const typeField = (app: App, label: string, value: string, within: string) => {
  const el = h("input", { type: "text", spellcheck: "false", required: true });
  el.value = value;
  return { el, row: h("div", { class: "field" }, label, h("div", { class: "pair" }, el, h("button", { type: "button", onclick: () => void pickType(app, label, within).then((t) => t && (el.value = t)) }, "Choose…"))), get: () => el.value.trim() };
};
/** A form that's checked before it's taken */
const form = (children: Parameters<typeof h>[2], action: string, go: () => void) =>
  h("form", { onsubmit: (e: Event) => (e.preventDefault(), go()) }, children, h("footer", null, h("button", { type: "submit", class: "primary" }, action)));

export async function newMap(app: App) {
  const doc = await dialog<MapDoc>("New map", (done) => {
    const name = h("input", { type: "text", required: true, autofocus: true, placeholder: "Abandoned lab" });
    const [w, hgt, d] = [number("Width", 32, MAX_SIDE), number("Height", 32, MAX_SIDE), number("Levels", 1, MAX_LEVELS)];
    const turf = typeField(app, "Turf", "/turf/open/space/basic", "/turf");
    const area = typeField(app, "Area", "/area/space", "/area");
    return form([h("label", { class: "field" }, "Name", name), h("div", { class: "three" }, w.row, hgt.row, d.row), turf.row, area.row, h("p", { class: "note" }, "For a ruin or a shuttle, /turf/template_noop and /area/template_noop leave what's beneath alone.")], "Make it", () => {
      for (const t of [turf.get(), area.get()]) if (!app.tree.exists(t)) return app.toast(`There is no type ${t}`, "error");
      done(MapDoc.create(name.value.trim(), w.get(), hgt.get(), d.get(), [{ type: turf.get() }, { type: area.get() }]));
    });
  });
  if (doc) app.addTab(doc, null, null);
}

/** Saves under another name. Says whether it was */
export async function saveAs(app: App, tab: Tab): Promise<boolean> {
  const path = await dialog<string>("Save as", (done) => {
    const field = h("input", { type: "text", required: true, autofocus: true, spellcheck: "false", list: "map-folders" });
    field.value = tab.path ?? `${tab.doc.name.replace(/[^\w .()+-]+/g, "_")}.json`;
    const folders = h("datalist", { id: "map-folders" });
    void api.maps.list().then((maps) => fill(folders, [...new Set(maps.map((m) => m.path.slice(0, m.path.lastIndexOf("/") + 1)))].map((f) => h("option", { value: f + field.value.slice(field.value.lastIndexOf("/") + 1) }))), () => {});
    return form([h("label", { class: "field" }, "File", field), folders], "Save", () => {
      const v = field.value.trim().replace(/^\/+/, "");
      done(v.endsWith(".json") ? v : `${v}.json`);
    });
  });
  return !!path && app.save(tab, path);
}

export function resizeMap(app: App) {
  const t = app.tab;
  if (!t) return;
  const { doc } = t;
  let anchor = 4;
  return dialog<true>("Resize the map", (done) => {
    const [w, hgt, d] = [number("Width", doc.width, MAX_SIDE), number("Height", doc.height, MAX_SIDE), number("Levels", doc.depth, MAX_LEVELS)];
    const grid = h("div", { class: "anchor", role: "group", "aria-label": "Where the map stays" });
    const note = h("p", { class: "note" });
    const offset = () => [Math.floor(((w.get() - doc.width) * (anchor % 3)) / 2), Math.floor(((hgt.get() - doc.height) * Math.floor(anchor / 3)) / 2)];
    const draw = () => {
      fill(grid, Array.from({ length: 9 }, (_, i) => h("button", { type: "button", "aria-pressed": String(i === anchor), "aria-label": `${["Top", "Middle", "Bottom"][Math.floor(i / 3)]} ${["left", "centre", "right"][i % 3]}`, onclick: () => ((anchor = i), draw()) })));
      const cut = w.get() < doc.width || hgt.get() < doc.height || d.get() < doc.depth;
      note.textContent = cut ? "What's outside the new size is cut off. Undo brings it back." : "New tiles are empty.";
    };
    for (const n of [w, hgt, d]) n.el.addEventListener("input", draw);
    draw();
    return form([h("div", { class: "three" }, w.row, hgt.row, d.row), h("div", { class: "field" }, "Where the map stays", grid), note], "Resize", () => {
      const [ox, oy] = offset();
      doc.resize(w.get(), hgt.get(), d.get(), ox, oy);
      done(true);
      app.view.fit();
    });
  });
}

export async function renameMap(app: App) {
  const t = app.tab;
  if (!t) return;
  const name = await dialog<string>("Rename the map", (done) => {
    const field = h("input", { type: "text", required: true, autofocus: true });
    field.value = t.doc.name;
    return form([h("label", { class: "field" }, "The name inside the file", field), h("p", { class: "note" }, "The file keeps its own name. Use Save as to change that.")], "Rename", () => done(field.value.trim()));
  });
  if (name) t.doc.rename(name);
}

export async function goToPlace(app: App) {
  const t = app.tab;
  if (!t) return;
  const at = await dialog<number[]>("Go to", (done) => {
    const field = h("input", { type: "text", required: true, autofocus: true, placeholder: "127, 98", inputmode: "numeric", pattern: "\\s*\\d+[\\s,;]+\\d+([\\s,;]+\\d+)?\\s*" });
    return form([h("label", { class: "field" }, "x, y, as the game counts them", field)], "Go", () => done(field.value.trim().split(/[\s,;]+/).map(Number)));
  });
  if (!at) return;
  const [x, y, z = t.z + 1] = at;
  if (!t.doc.inside(x - 1, t.doc.height - y, z - 1)) return app.toast(`That's off the map, which is ${t.doc.width} × ${t.doc.height}${t.doc.depth > 1 ? ` × ${t.doc.depth}` : ""}`, "error");
  app.goTo(x - 1, t.doc.height - y, z - 1);
}

export function helpDialog(commands: Command[]) {
  const mouse: [string, string][] = [
    ["Scroll", "Zoom in and out where the pointer is"],
    ["Drag with the middle button, or Space and drag", "Move around"],
    ["Alt+click", "Take what's there as the brush, with any tool"],
    ["Right-click", "What's on the tile, and what to do with it"],
    ["Click again", "Pick the next thing down"],
    ["Alt+drag a selection", "Copy it there"],
    ["Shift+drag what's picked", "Shift it by pixels"],
  ];
  const rows = (list: [string, string][]) => h("dl", { class: "help" }, list.map(([k, what]) => [h("dt", null, k.split(" / ").map((x) => h("kbd", null, x))), h("dd", null, what)]));
  const menus = [...new Set(commands.map((c) => c.menu))];
  return dialog("Keys and the mouse", () => h("div", { class: "help-columns" }, h("section", null, h("h3", null, "The mouse"), rows(mouse)), menus.map((m) => h("section", null, h("h3", null, m), rows(commands.filter((c) => c.menu === m && c.keys).map((c) => [c.keys!.join(" / "), c.label]))))), true);
}
