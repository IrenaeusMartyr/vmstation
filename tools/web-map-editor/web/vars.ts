/** Editing one var of an atom, with whatever suits what it holds: a compass, a colour, a wall of icons, plain text */
import { SOUTH } from "@vmstation/shared";
import { makeAtom, type Atom } from "../core/map";
import { varOf } from "../core/edit";
import type { App } from "./app";
import { dialog, h, iconButton } from "./dom";
import { tintOf } from "./sprites";
import { thumb } from "./thumbs";
import { searchTypes } from "./palette";

const DIRS: [number, string][] = [[9, "↖"], [1, "↑"], [5, "↗"], [8, "←"], [0, ""], [4, "→"], [10, "↙"], [2, "↓"], [6, "↘"]];
const DIR_NAMES: Record<number, string> = { 1: "North", 2: "South", 4: "East", 8: "West", 5: "Northeast", 9: "Northwest", 6: "Southeast", 10: "Southwest" };
/** What mappers set most, first */
const FIRST = ["name", "dir", "pixelX", "pixelY", "iconState", "color", "reqAccessTxt", "reqOneAccessTxt", "id", "idTag", "cTag", "network", "amount", "department", "layer", "desc"];
const COLOURS = new Set(["color", "lightColor", "pipeColor"]);

const plain = (v: unknown) => (v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));

/** What a typed-in value is, going by what the var usually holds */
export function parseVar(text: string, like: unknown): unknown {
  const t = text.trim();
  if (typeof like === "number") {
    const n = Number(t);
    if (t === "" || !Number.isFinite(n)) throw new Error("This is a number");
    return n;
  }
  if (typeof like === "string") return text;
  if (like !== null && like !== undefined) return JSON.parse(t) as unknown;
  // Nothing to go by: JSON if it reads as that, words if it doesn't
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return text;
  }
}

export function varEditor(app: App, atom: Atom, set: (name: string, value: unknown) => void, showAll: boolean, filter: string): HTMLElement[] {
  const defaults = app.tree.vars(atom.type);
  const own = atom.vars ?? {};
  const words = filter.toLowerCase().trim();
  const names = [...new Set([...Object.keys(own), ...FIRST.filter((n) => n in defaults), ...(showAll || words ? Object.keys(defaults).sort() : [])])].filter((n) => !words || n.toLowerCase().includes(words));
  names.sort((a, b) => Number(b in own) - Number(a in own));
  return names.map((name) => row(app, atom, name, defaults[name], name in own, set));
}

function row(app: App, atom: Atom, name: string, usual: unknown, isSet: boolean, set: (name: string, value: unknown) => void): HTMLElement {
  const value = varOf(app.tree, atom, name);
  const from = app.tree.definedBy(atom.type, name);
  const id = `var-${name}`;
  return h(
    "div",
    { class: `var${isSet ? " set" : ""}` },
    h("label", { for: id, title: isSet ? `Set on the map. The type has ${plain(usual) || "nothing"}` : from ? `From ${from}` : "" }, name),
    h("div", { class: "var-value" }, control(app, atom, name, value, usual, id, (v) => set(name, v))),
    isSet ? iconButton("reset", `Put ${name} back to the type's own`, () => set(name, undefined)) : h("span", { class: "icon-button gap" }),
  );
}

function control(app: App, atom: Atom, name: string, value: unknown, usual: unknown, id: string, set: (v: unknown) => void): HTMLElement | HTMLElement[] {
  const text = (v: unknown, like: unknown, extra: Record<string, unknown> = {}) => {
    const long = typeof v === "string" && (v.length > 40 || v.includes("\n"));
    const el = long ? h("textarea", { id, rows: "3", spellcheck: "false", ...extra }) : h("input", { id, type: typeof like === "number" ? "number" : "text", step: "any", spellcheck: "false", autocomplete: "off", ...extra });
    el.value = plain(v);
    const was = el.value;
    el.addEventListener("change", () => {
      if (el.value === was) return;
      try {
        el.setCustomValidity("");
        set(parseVar(el.value, like));
      } catch (e) {
        el.setCustomValidity((e as Error).message);
        el.reportValidity();
      }
    });
    el.addEventListener("keydown", (e) => {
      const key = (e as KeyboardEvent).key;
      if (key === "Enter" && !long) el.blur();
      else if (key === "Escape") {
        el.value = was;
        el.blur();
      } else return;
      e.stopPropagation();
    });
    return el;
  };

  if (name === "dir") {
    const now = typeof value === "number" ? value : SOUTH;
    return h("div", { class: "compass", id, role: "group", "aria-label": "Direction" }, DIRS.map(([d, arrow]) => (d ? h("button", { type: "button", "aria-pressed": String(d === now), "aria-label": DIR_NAMES[d], title: DIR_NAMES[d], onclick: () => set(d) }, arrow) : h("span", null))));
  }
  if (COLOURS.has(name)) {
    const pick = h("input", { type: "color", "aria-label": `Choose ${name}` });
    pick.value = tintOf(value)?.startsWith("#") ? tintOf(value)! : "#ffffff";
    pick.addEventListener("change", () => set(pick.value));
    return [pick, text(value ?? "", "")];
  }
  if (typeof usual === "boolean" || typeof value === "boolean") {
    const el = h("button", { id, type: "button", class: "switch", role: "switch", "aria-checked": String(!!value), onclick: () => set(!value) }, value ? "Yes" : "No");
    return el;
  }
  if (name === "iconState") {
    const go = h("button", { type: "button", onclick: () => void pickState(app, atom).then((s) => s !== null && set(s)) }, "Choose…");
    return [text(value ?? "", ""), go];
  }
  const path = (value as { $type?: string } | null)?.$type ?? (usual as { $type?: string } | null)?.$type;
  if (typeof path === "string") {
    const go = h("button", { type: "button", onclick: () => void pickType(app, "Choose a type", path.slice(0, path.indexOf("/", 1)) as string).then((t) => t && set({ $type: t })) }, "Choose…");
    const field = text((value as { $type?: string } | null)?.$type ?? "", "");
    field.addEventListener("change", (e) => {
      e.stopImmediatePropagation();
      set(field.value ? { $type: field.value } : null);
    }, true);
    return [field, go];
  }
  return text(value, usual ?? value);
}

const STATES_SHOWN = 400;
/** Every state of an atom's icon, to choose one by looking */
function pickState(app: App, atom: Atom): Promise<string | null> {
  return dialog<string>("Icon state", (done) => {
    const vars = { ...atom.vars };
    const sheet = app.sprites.sheet(varOf(app.tree, atom, "icon"));
    const states = Object.keys(sheet?.[3] ?? {});
    const grid = h("div", { class: "states" });
    const draw = (text: string) => {
      const found = states.filter((s) => s.toLowerCase().includes(text.toLowerCase()));
      grid.replaceChildren(
        ...found.slice(0, STATES_SHOWN).map((s) => h("button", { type: "button", title: s || "(no name)", onclick: () => done(s) }, stateThumb(app, makeAtom(atom.type, { ...vars, iconState: s })), h("span", null, s || "(no name)"))),
      );
      if (!found.length) grid.append(h("p", { class: "note" }, states.length ? "No state has that in its name." : "This type has no icon."));
    };
    const search = h("input", { type: "search", placeholder: `Search ${states.length} states`, "aria-label": "Search states", autofocus: true });
    search.addEventListener("input", () => draw(search.value));
    draw("");
    return [search, grid];
  }, true);
}
/** The bare state, not what the game's code would make of the whole thing */
function stateThumb(app: App, atom: Atom) {
  const v = app.tree.vars(atom.type);
  return thumb({ type: "/obj/effect", vars: { icon: atom.vars?.icon ?? v.icon, iconState: atom.vars?.iconState, dir: atom.vars?.dir ?? v.dir ?? SOUTH } });
}

const TYPES_SHOWN = 150;
export function pickType(app: App, title: string, within = ""): Promise<string | null> {
  return dialog<string>(title, (done) => {
    const all = app.tree.placeable().filter((p) => p.startsWith(within));
    const list = h("div", { class: "pick-list" });
    const draw = (text: string) =>
      list.replaceChildren(...searchTypes(app.tree, text, all).slice(0, TYPES_SHOWN).map((p) => h("button", { type: "button", onclick: () => done(p) }, thumb({ type: p }), h("span", { class: "type-name" }, h("b", null, app.tree.name(p)), h("small", null, p)))));
    const search = h("input", { type: "search", placeholder: "Search types", "aria-label": "Search types", autofocus: true, spellcheck: "false" });
    search.addEventListener("input", () => draw(search.value));
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (list.firstElementChild as HTMLElement | null)?.click();
    });
    draw("");
    return [search, list];
  }, true);
}

/** A box for a var the type doesn't list */
export function addVar(app: App, atom: Atom, set: (name: string, value: unknown) => void): HTMLElement {
  const name = h("input", { type: "text", placeholder: "Another variable", "aria-label": "Variable name", spellcheck: "false", list: "var-names" });
  const value = h("input", { type: "text", placeholder: "Value", "aria-label": "Its value", spellcheck: "false" });
  const list = h("datalist", { id: "var-names" }, Object.keys(app.tree.vars(atom.type)).sort().map((n) => h("option", { value: n })));
  const go = () => {
    const n = name.value.trim();
    if (!/^[A-Za-z_]\w*$/.test(n)) return app.toast("A variable's name is letters, numbers and underscores", "error");
    try {
      set(n, parseVar(value.value, app.tree.vars(atom.type)[n]));
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };
  for (const el of [name, value]) el.addEventListener("keydown", (e) => e.key === "Enter" && go());
  return h("div", { class: "add-var" }, name, value, iconButton("plus", "Set it", go), list);
}
