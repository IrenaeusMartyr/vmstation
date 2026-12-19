/** The left side's other tabs: finding and replacing, checking the map over, and kept stamps */
import { type Check, runChecks } from "../core/checks";
import { changeHits, copy, find, type Hit, type Query, rectHeight, rectWidth, withVar } from "../core/edit";
import { makeAtom, MapDoc } from "../core/map";
import { kindOf } from "../core/types";
import { api, type FileInfo } from "./api";
import type { App } from "./app";
import { ask, dialog, fill, h, icon, iconButton, segments } from "./dom";
import { thumb } from "./thumbs";
import { parseVar, pickType } from "./vars";

const HITS_SHOWN = 300;
const PROBLEMS_SHOWN = 100;

export function findPanel(app: App) {
  const type = h("input", { type: "text", placeholder: "/obj/machinery/light", "aria-label": "Type to find", spellcheck: "false" });
  const subtypes = h("input", { type: "checkbox", checked: true });
  const varName = h("input", { type: "text", placeholder: "variable", "aria-label": "Only with this variable", spellcheck: "false" });
  const varValue = h("input", { type: "text", placeholder: "any value set", "aria-label": "Only with this value", spellcheck: "false" });
  let where: "map" | "level" | "selection" = "map";
  let hits: Hit[] = [];
  const places = h("div");
  const results = h("div", { class: "scroll results" });
  const actions = h("div", { class: "find-actions" });

  const query = (): Query | null => {
    const q: Query = { type: type.value.trim(), subtypes: subtypes.checked };
    const name = varName.value.trim();
    if (!q.type && !name) return null;
    if (name) {
      q.varName = name;
      if (varValue.value !== "") {
        try {
          q.varValue = parseVar(varValue.value, q.type ? app.tree.vars(q.type)[name] : undefined);
        } catch (e) {
          q.varValue = varValue.value;
          void e;
        }
      }
    }
    return q;
  };
  const run = () => {
    const t = app.tab;
    const q = query();
    if (!t || !q) {
      hits = [];
      fill(actions);
      return fill(results, h("p", { class: "note" }, "Give a type, or the name of a variable, or both."));
    }
    hits = find(t.doc, app.tree, q, where === "map" ? null : { z: t.z, rect: where === "selection" ? t.selection : null });
    draw();
  };
  const change = (label: string, f: Parameters<typeof changeHits>[2]) => {
    const t = app.tab;
    if (!t) return;
    let n = 0;
    t.doc.step(label, () => (n = changeHits(t.doc, hits, f)));
    app.toast(`Changed ${n.toLocaleString()}. Ctrl+Z puts them back.`);
    run();
  };
  const draw = () => {
    const kinds = new Set(hits.map((x) => kindOf(x.atom.type)));
    const loose = !kinds.has("turf") && !kinds.has("area");
    const setName = h("input", { type: "text", placeholder: "variable", "aria-label": "Variable to set", spellcheck: "false" });
    const setValue = h("input", { type: "text", placeholder: "value, empty to reset", "aria-label": "Value to set", spellcheck: "false" });
    fill(
      actions,
      hits.length
        ? [
            h("div", { class: "bar" },
              h("button", { type: "button", onclick: () => void pickType(app, `Replace ${hits.length.toLocaleString()} with`, type.value.slice(0, type.value.indexOf("/", 1) + 1 || undefined)).then((to) => {
                if (!to) return;
                // A turf in an object's place would leave the tile with two, or none
                const ground = (k: string | null) => (k === "turf" || k === "area" ? k : "thing");
                if ([...kinds].some((k) => ground(k) !== ground(kindOf(to)))) return app.toast("A turf can only become a turf, an area an area, and a thing a thing", "error");
                change(`Replace with ${app.tree.name(to)}`, (a) => makeAtom(to, a.vars));
              }) }, "Replace with…"),
              loose ? h("button", { type: "button", class: "danger", onclick: () => change("Delete what was found", () => null) }, "Delete all") : null,
            ),
            h("div", { class: "pair" }, setName, setValue, h("button", { type: "button", onclick: () => {
              const n = setName.value.trim();
              if (!/^[A-Za-z_]\w*$/.test(n)) return app.toast("Name the variable to set", "error");
              try {
                change(`Set ${n}`, (a) => withVar(app.tree, a, n, setValue.value === "" ? undefined : parseVar(setValue.value, app.tree.vars(a.type)[n])));
              } catch (e) {
                app.toast((e as Error).message, "error");
              }
            } }, "Set on all")),
          ]
        : null,
    );
    fill(
      results,
      h("p", { class: "note" }, hits.length ? `${hits.length.toLocaleString()} found${hits.length > HITS_SHOWN ? `, the first ${HITS_SHOWN} listed` : ""}` : "None on this map."),
      hits.slice(0, HITS_SHOWN).map((x) => {
        const c = app.coords(x.x, x.y, x.z);
        return h("button", { type: "button", class: "atom", title: x.atom.type, onclick: () => app.goTo(x.x, x.y, x.z, x.atom) }, thumb(x.atom), h("span", { class: "type-name" }, h("b", null, typeof x.atom.vars?.name === "string" ? x.atom.vars.name : app.tree.name(x.atom.type)), h("small", null, x.atom.type)), h("span", { class: "badge" }, `${c.x}, ${c.y}${app.tab!.doc.depth > 1 ? `, ${c.z}` : ""}`));
      }),
    );
  };
  const drawPlaces = () => fill(places, segments("Where", [["map", "Whole map"], ["level", "This level"], ["selection", "Selection"]], where, (v) => ((where = v), drawPlaces(), run())));
  for (const el of [type, varName, varValue]) el.addEventListener("keydown", (e) => e.key === "Enter" && run());
  subtypes.addEventListener("change", run);
  drawPlaces();
  app.on(["tab"], () => ((hits = []), fill(results), fill(actions)));
  app.findType = (t, here = false) => {
    app.openPanel?.("find");
    type.value = t;
    varName.value = varValue.value = "";
    where = here ? "selection" : "map";
    subtypes.checked = !here;
    drawPlaces();
    run();
  };
  return {
    el: h("div", { class: "panel" },
      h("div", { class: "pair" }, type, iconButton("pick", "Use the brush's type", () => app.brush && ((type.value = app.brush.type), run()))),
      h("label", { class: "check" }, subtypes, "Its subtypes too"),
      h("div", { class: "pair" }, varName, varValue),
      places,
      h("button", { type: "button", class: "primary", onclick: run }, "Find"),
      actions,
      results,
    ),
    focus: () => type.focus(),
  };
}

export function checksPanel(app: App) {
  const results = h("div", { class: "scroll results" });
  const summary = h("p", { class: "note" }, "Looks for unknown types, loose cables and pipes, areas with no APC, things placed twice, and more.");
  const open = new Set<string>();
  let checks: Check[] = [];
  const run = () => {
    const t = app.tab;
    if (!t) return;
    checks = runChecks(t.doc, app.tree, app.sprites.joins);
    draw();
  };
  const draw = () => {
    const n = checks.reduce((sum, c) => sum + c.problems.length, 0);
    summary.textContent = n ? `${n.toLocaleString()} things to look at. Not all of them are wrong: ruins are meant to be broken.` : "Nothing found. This map is clean.";
    fill(
      results,
      checks.filter((c) => c.problems.length).map((c) =>
        h("details", { open: open.has(c.id), ontoggle: (e: Event) => void ((e.target as HTMLDetailsElement).open ? open.add(c.id) : open.delete(c.id)) },
          h("summary", null, h("span", { class: `dot ${c.level}`, title: c.level }), h("b", null, c.title), h("span", { class: "badge" }, c.problems.length.toLocaleString())),
          h("p", { class: "note" }, c.why),
          c.id === "twice" ? h("button", { type: "button", onclick: () => fixTwice(c) }, "Keep one of each") : null,
          c.problems.slice(0, PROBLEMS_SHOWN).map((p) => {
            const at = app.coords(p.x, p.y, p.z);
            return h("button", { type: "button", class: "atom", onclick: () => app.goTo(p.x, p.y, p.z, p.atom) }, p.atom ? thumb(p.atom) : h("span", { class: "thumb" }), h("span", { class: "type-name" }, h("span", null, p.text)), h("span", { class: "badge" }, `${at.x}, ${at.y}`));
          }),
          c.problems.length > PROBLEMS_SHOWN ? h("p", { class: "note" }, `and ${(c.problems.length - PROBLEMS_SHOWN).toLocaleString()} more`) : null,
        ),
      ),
    );
  };
  const fixTwice = (c: Check) => {
    const t = app.tab;
    if (!t) return;
    t.doc.step("Remove doubles", () => changeHits(t.doc, c.problems.map((p) => ({ x: p.x, y: p.y, z: p.z, atom: p.atom!, i: t.doc.atoms(p.x, p.y, p.z).lastIndexOf(p.atom!) })), () => null));
    run();
  };
  app.on(["tab"], () => {
    checks = [];
    fill(results);
  });
  return { el: h("div", { class: "panel" }, h("button", { type: "button", class: "primary", onclick: run }, "Check this map"), summary, results), focus: run };
}

export function stampsPanel(app: App) {
  const list = h("div", { class: "scroll results" });
  const load = async () => {
    const files = await api.stamps.list().catch(() => [] as FileInfo[]);
    fill(list, files.length ? files.map((f) => card(f)) : h("p", { class: "note" }, "No stamps yet. Select a room, a machine with its pipes, anything you'll want again, and keep it."));
  };
  const name = (f: FileInfo) => f.path.replace(/\.json$/, "");
  const card = (f: FileInfo) => {
    const size = h("small");
    const picture = h("canvas", { class: "stamp-picture", width: "96", height: "96" });
    const doc = api.stamps.read(f.path).then((r) => MapDoc.parse(r.text));
    void doc.then((d) => {
      size.textContent = `${d.width} × ${d.height}`;
      const draw = () => {
        const ctx = picture.getContext("2d")!;
        ctx.clearRect(0, 0, 96, 96);
        const s = Math.min(32, 96 / Math.max(d.width, d.height));
        const parts = [];
        for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) for (const a of d.atoms(x, y, 0)) if (!a.type.startsWith("/area")) for (const part of app.sprites.parts(a, d, x, y, 0)) parts.push({ part, x, y });
        parts.sort((a, b) => a.part.depth - b.part.depth || a.y - b.y);
        const missing = new Set<string>();
        for (const p of parts) app.sprites.draw(ctx, p.part, (96 - d.width * s) / 2 + p.x * s, (96 - d.height * s) / 2 + (p.y + 1) * s, s / 32, missing);
      };
      draw();
      const again = () => (picture.isConnected ? draw() : app.sprites.listeners.delete(again));
      app.sprites.listeners.add(again);
    }, () => (size.textContent = "can't be read"));
    return h("div", { class: "stamp" },
      h("button", { type: "button", title: "Put it down", onclick: () => void doc.then((d) => {
        app.clip = copy(d, { x0: 0, y0: 0, x1: d.width - 1, y1: d.height - 1 }, 0, (a) => !a.type.includes("/template_noop"));
        app.emit("clip");
        app.setTool("paste");
      }, (e) => app.fail(e)) }, picture, h("span", null, h("b", null, name(f)), size)),
      iconButton("trash", `Delete the stamp ${name(f)}`, async () => {
        if ((await ask(`Delete the stamp “${name(f)}”?`, "Its file is deleted. This can't be undone here.", [{ label: "Cancel", value: "no" }, { label: "Delete", value: "yes", danger: true }])) !== "yes") return;
        await api.stamps.remove(f.path).catch((e) => app.fail(e));
        void load();
      }),
    );
  };
  app.saveStamp = () => void (async () => {
    const t = app.tab;
    const r = t?.selection;
    if (!t || !r) return app.toast("Select the tiles to keep first");
    const title = await dialog<string>("Keep as a stamp", (done) => {
      const field = h("input", { type: "text", "aria-label": "Name", placeholder: "small airlock", autofocus: true });
      const go = () => field.value.trim() && done(field.value.trim());
      field.addEventListener("keydown", (e) => e.key === "Enter" && go());
      return [h("label", { class: "field" }, "Name", field), h("footer", null, h("button", { type: "button", class: "primary", onclick: go }, "Keep"))];
    });
    if (!title) return;
    const clip = copy(t.doc, r, t.z, app.touchable);
    const doc = MapDoc.create(title, rectWidth(r), rectHeight(r), 1, [{ type: "/turf/template_noop" }, { type: "/area/template_noop" }]);
    doc.step("stamp", () => clip.cells.forEach((atoms, i) => atoms && doc.set(i % clip.width, Math.floor(i / clip.width), 0, atoms)));
    try {
      await api.stamps.write(`${title}.json`, doc.serialize(), null);
      app.toast(`Kept ${title}`);
      app.openPanel?.("stamps");
      void load();
    } catch (e) {
      app.fail(e);
    }
  })();
  return { el: h("div", { class: "panel" }, h("button", { type: "button", onclick: () => app.saveStamp?.() }, icon("plus") as unknown as Node, "Keep the selection"), list), focus: () => void load() };
}
