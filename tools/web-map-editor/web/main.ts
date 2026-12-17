/** Puts the editor together: the page, the commands and their keys, and the pointer on the map */
import { rectHeight, rectOf, rectWidth } from "../core/edit";
import type { Atom } from "../core/map";
import { CATEGORIES, type Category, kindOf, PIPE_COLOURS, TypeTree } from "../core/types";
import { api } from "./api";
import { App, type ToolId, VIEWS } from "./app";
import { backToOriginal, type Command, commandList, downloadMap, goToPlace, helpDialog, newMap, openFile, openMap, renameMap, resizeMap, saveAs } from "./dialogs";
import { closeMenu, fill, h, iconButton, menuAt, segments } from "./dom";
import { brushBox, inspector, layers, minimap } from "./inspector";
import { palette } from "./palette";
import { checksPanel, findPanel, stampsPanel } from "./panels";
import { Sprites } from "./sprites";
import { load } from "./store";
import { startThumbs, thumb } from "./thumbs";
import { makeTools, outline, pickAt, type Point } from "./tools";
import { MapView, type Shown } from "./view";

const ZOOM_STEP = 1.25;
const MAC = /Mac/.test(navigator.platform);

async function main() {
  const wanted = location.hash.length > 1 ? decodeURI(location.hash.slice(1)) : null;
  const start = await api.start();
  const tree = new TypeTree(start.types);
  const sprites = new Sprites(tree, start.sheets);
  startThumbs(sprites);
  const app = new App(tree, sprites);

  // ---- the page ----
  const menus = h("nav", { class: "menus", "aria-label": "Menus" });
  const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Open maps" });
  const state = h("button", { type: "button", class: "state" });
  const rail = h("div", { class: "rail", role: "toolbar", "aria-label": "Tools", "aria-orientation": "vertical" });
  const options = h("div", { class: "options" });
  const stage = h("div", { class: "stage", tabindex: "0", "aria-label": "The map" });
  const status = h("footer", { class: "status" });
  const welcome = h("div", { class: "welcome" });
  const left = h("aside", { class: "left" });
  const right = h("aside", { class: "right" });
  document.body.replaceChildren(h("header", { class: "top" }, menus, tabs, state), rail, left, h("main", null, options, stage, welcome, h("div", { class: "toasts", "aria-live": "polite" })), right, status);

  const shown = { ...Object.fromEntries(CATEGORIES.map((c) => [c.id, c.id === "area" ? "off" : "on"])), ...load("shown", {}) } as Record<Category, Shown>;
  const view = new MapView(stage, sprites, tree, shown);
  app.view = view;
  view.grid = load("grid", false);
  const tools = makeTools(app);

  const panels = { place: palette(app), find: findPanel(app), checks: checksPanel(app), stamps: stampsPanel(app) };
  type PanelId = keyof typeof panels;
  const panelNames: [PanelId, string][] = [["place", "Place"], ["find", "Find"], ["checks", "Check"], ["stamps", "Stamps"]];
  let panel: PanelId = "place";
  const showPanel = (id: PanelId) => {
    panel = id;
    fill(left, h("div", { class: "panel-tabs", role: "tablist" }, panelNames.map(([p, label]) => h("button", { type: "button", role: "tab", "aria-selected": String(p === panel), onclick: () => (showPanel(p), p !== "place" && panels[p].focus()) }, label))), panels[id].el);
  };
  app.openPanel = showPanel;
  showPanel("place");
  right.append(h("div", { class: "right-scroll" }, inspector(app), brushBox(app)), layers(app), minimap(app));

  // ---- commands ----
  const has = () => !!app.tab;
  const tool = (id: ToolId, label: string): Command => ({ id, label, menu: "Tools", keys: [tools[id].key], run: () => app.setTool(id), checked: () => app.tool === id });
  const selectAll = () => app.tab && app.select(rectOf(0, 0, app.tab.doc.width - 1, app.tab.doc.height - 1));
  const startPaste = () => (app.clip ? app.setTool("paste") : app.toast("Nothing copied yet"));
  const save = async () => app.tab && (app.tab.path ? app.save(app.tab) : saveAs(app, app.tab));
  const closeTab = () => app.tab && app.close(app.tab, (t) => saveAs(app, t));
  const C = "Ctrl+";
  const commands: Command[] = [
    { id: "new", label: "New map…", menu: "File", keys: ["Alt+N"], run: () => newMap(app) },
    { id: "open", label: "Open…", menu: "File", keys: [`${C}O`], run: () => openMap(app) },
    ...(api.hosted ? [{ id: "openFile", label: "Open a file from this computer…", menu: "File", run: () => openFile(app) } satisfies Command] : []),
    { id: "save", label: "Save", menu: "File", keys: [`${C}S`], run: save, when: has },
    { id: "saveAs", label: "Save as…", menu: "File", keys: [`${C}Shift+S`], run: () => app.tab && saveAs(app, app.tab), when: has },
    { id: "saveAll", label: "Save all", menu: "File", keys: [`${C}Alt+S`], when: has, run: async () => {
      for (const t of app.tabs) if (t.doc.dirty) await (t.path ? app.save(t) : saveAs(app, t));
    } },
    ...(api.hosted ? [{ id: "download", label: "Download to this computer", menu: "File", run: () => downloadMap(app), when: has } satisfies Command] : []),
    { id: "close", label: "Close map", menu: "File", keys: ["Alt+W"], run: closeTab, when: has },
    { id: "undo", label: "Undo", menu: "Edit", keys: [`${C}Z`], run: () => app.undo(), when: () => !!app.tab?.doc.undoStack.length },
    { id: "redo", label: "Redo", menu: "Edit", keys: [`${C}Shift+Z`, `${C}Y`], run: () => app.redo(), when: () => !!app.tab?.doc.redoStack.length },
    { id: "cut", label: "Cut", menu: "Edit", keys: [`${C}X`], when: has, run: () => {
      if (app.copySelection()) app.deleteSelection(!app.tab?.picked, "Cut");
    } },
    { id: "copy", label: "Copy", menu: "Edit", keys: [`${C}C`], run: () => app.copySelection(), when: has },
    { id: "paste", label: "Paste", menu: "Edit", keys: [`${C}V`], run: startPaste, when: has },
    { id: "delete", label: "Delete", menu: "Edit", keys: ["Delete", "Backspace"], run: () => app.deleteSelection(), when: has },
    { id: "empty", label: "Empty the tiles", menu: "Edit", keys: ["Shift+Delete"], run: () => app.deleteSelection(true, "Empty tiles"), when: has },
    { id: "all", label: "Select all", menu: "Edit", keys: [`${C}A`], run: selectAll, when: has },
    { id: "none", label: "Select nothing", menu: "Edit", keys: ["Escape"], quiet: true, run: () => escape() },
    { id: "right", label: "Turn right", menu: "Edit", keys: ["R"], run: () => app.turn("right") },
    { id: "left", label: "Turn left", menu: "Edit", keys: ["Shift+R"], run: () => app.turn("left") },
    { id: "across", label: "Mirror across", menu: "Edit", keys: ["F"], run: () => app.turn("across") },
    { id: "down", label: "Mirror down", menu: "Edit", keys: ["Shift+F"], run: () => app.turn("down") },
    { id: "find", label: "Find and replace", menu: "Map", keys: [`${C}H`], run: () => (showPanel("find"), panels.find.focus()) },
    { id: "check", label: "Check for problems", menu: "Map", keys: ["F8"], run: () => (showPanel("checks"), panels.checks.focus()), when: has },
    { id: "goto", label: "Go to a tile…", menu: "Map", keys: [`${C}G`], run: () => goToPlace(app), when: has },
    { id: "rename", label: "Rename…", menu: "Map", run: () => renameMap(app), when: has },
    { id: "resize", label: "Resize…", menu: "Map", run: () => resizeMap(app), when: has },
    { id: "up", label: "Level up", menu: "Map", keys: ["PageUp"], run: () => app.tab && app.setLevel(app.tab.z + 1), when: () => (app.tab?.doc.depth ?? 1) > 1 },
    { id: "dn", label: "Level down", menu: "Map", keys: ["PageDown"], run: () => app.tab && app.setLevel(app.tab.z - 1), when: () => (app.tab?.doc.depth ?? 1) > 1 },
    { id: "stamp", label: "Keep the selection as a stamp…", menu: "Map", run: () => app.saveStamp?.(), when: () => !!app.tab?.selection },
    api.hosted
      ? { id: "original", label: "Back to the original…", menu: "Map", run: () => backToOriginal(app), when: () => !!app.tab?.path }
      : { id: "reload", label: "Read the game's types and sprites again", menu: "Map", run: () => void reload() },
    { id: "types", label: "Search types", menu: "View", keys: [`${C}F`, "/"], run: () => (showPanel("place"), panels.place.focus()) },
    { id: "in", label: "Zoom in", menu: "View", keys: ["+", "="], run: () => view.zoomAt(ZOOM_STEP), when: has },
    { id: "out", label: "Zoom out", menu: "View", keys: ["-"], run: () => view.zoomAt(1 / ZOOM_STEP), when: has },
    { id: "real", label: "Real size", menu: "View", keys: ["0"], run: () => view.scene && view.zoomAt(32 / view.scene.camera.zoom), when: has },
    { id: "fit", label: "See the whole map", menu: "View", keys: ["Home"], run: () => view.fit(), when: has },
    { id: "grid", label: "Grid", menu: "View", keys: [`${C}'`], checked: () => view.grid, run: () => {
      view.grid = !view.grid;
      localStorage.setItem("map-editor.grid", String(view.grid));
      view.refresh();
    } },
    { id: "changes", label: "Mark unsaved changes", menu: "View", keys: ["Alt+C"], checked: () => app.showChanges, run: () => {
      app.showChanges = !app.showChanges;
      app.emit("tab");
    } },
    ...VIEWS.map((v, i): Command => ({ id: `view-${v.id}`, label: `Show: ${v.label}`, menu: "View", keys: [`Alt+${i + 1}`], run: () => app.setShown(v.shown) })),
    tool("select", "Select"), tool("brush", "Brush"), tool("rect", "Rectangle"), tool("fill", "Fill"), tool("erase", "Erase"), tool("pick", "Pick up a brush"), tool("lay", "Lay cables and pipes"),
    { id: "smaller", label: "Smaller brush", menu: "Tools", keys: ["["], quiet: true, run: () => app.setOption({ size: Math.max(1, app.options.size - 1) }) },
    { id: "bigger", label: "Bigger brush", menu: "Tools", keys: ["]"], quiet: true, run: () => app.setOption({ size: Math.min(15, app.options.size + 1) }) },
    { id: "pin", label: "Pin the brush", menu: "Tools", quiet: true, run: () => app.brush && app.pin(app.brush) },
    { id: "everything", label: "Do anything…", menu: "View", keys: [`${C}K`, `${C}P`], run: () => commandList(app, commands) },
    { id: "help", label: "Keys and the mouse", menu: "View", keys: ["?", "F1"], run: () => helpDialog(commands) },
  ];
  const shownKeys = (k?: string) => (k && MAC ? k.replace("Ctrl+", "⌘").replace("Alt+", "⌥").replace("Shift+", "⇧") : k);
  const byKey = new Map<string, Command>();
  for (const c of commands) for (const k of c.keys ?? []) byKey.set(k.toLowerCase(), c);

  for (const name of ["File", "Edit", "Map", "View", "Tools"] as const)
    menus.append(
      h("button", { type: "button", "aria-haspopup": "menu", onclick: (e: MouseEvent) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        menuAt(r.left, r.bottom + 2, commands.filter((c) => c.menu === name && !c.quiet).map((c) => ({ label: c.label, keys: shownKeys(c.keys?.[0]), run: c.run, disabled: c.when && !c.when(), checked: c.checked?.() })));
      } }, name),
    );

  const reload = async () => {
    await api.reload().catch((e) => app.fail(e));
    const fresh = await api.start().catch((e) => (app.fail(e), null));
    if (!fresh) return;
    tree.add(fresh.types);
    sprites.forget(fresh.sheets);
    view.stale();
    app.emit("types", "doc");
    app.toast("Read the types and sprites again");
  };

  // ---- what the panels show ----
  const drawTabs = () => {
    fill(
      tabs,
      app.tabs.map((t) =>
        h("div", { class: `tab${t === app.tab ? " current" : ""}`, title: t.path ?? "Not saved yet" },
          h("button", { type: "button", role: "tab", "aria-selected": String(t === app.tab), onclick: () => app.show(t), onauxclick: (e: MouseEvent) => e.button === 1 && void app.close(t, (x) => saveAs(app, x)) }, t.doc.dirty ? h("span", { class: "unsaved", title: "Unsaved changes" }) : null, app.name(t)),
          iconButton("close", `Close ${app.name(t)}`, () => void app.close(t, (x) => saveAs(app, x))),
        ),
      ),
      iconButton("plus", "Open a map (Ctrl+O)", () => void openMap(app)),
    );
    document.title = app.tab ? `${app.tab.doc.dirty ? "• " : ""}${app.name(app.tab)} - map editor` : "Map editor";
    welcome.hidden = has();
    options.hidden = !has();
    if (!has())
      fill(
        welcome,
        h("h1", null, "Map editor"),
        h("div", { class: "bar" }, h("button", { type: "button", class: "primary", onclick: () => void openMap(app) }, "Open a map"), api.hosted ? h("button", { type: "button", onclick: () => openFile(app) }, "Open a file") : null, h("button", { type: "button", onclick: () => void newMap(app) }, "New map")),
        app.recentMaps.length ? h("ul", null, app.recentMaps.map((p) => h("li", null, h("button", { type: "button", class: "link", onclick: () => void app.open(p) }, p)))) : null,
        api.hosted ? h("p", { class: "note" }, "The editor runs in your browser, and the maps you save stay there: the game and its server aren't changed. File > Download to this computer gives you a map's file.") : null,
      );
    history.replaceState(null, "", app.tab?.path ? `#${encodeURI(app.tab.path)}` : location.pathname);
  };
  app.on(["tabs", "doc"], drawTabs);

  const drawTools = () => {
    fill(rail, (Object.keys(tools) as ToolId[]).filter((id) => id !== "paste").map((id) => iconButton(tools[id].icon, `${tools[id].label} (${tools[id].key})`, () => app.setTool(id), { "aria-pressed": String(app.tool === id) })));
    const o = app.options;
    const extra: (HTMLElement | null)[] = [];
    const size = () => h("label", { class: "inline" }, "Size", h("input", { type: "range", min: "1", max: "15", value: String(o.size), oninput: (e: Event) => {
      const el = e.target as HTMLInputElement;
      o.size = Number(el.value);
      el.nextElementSibling!.textContent = el.value;
      view.refresh();
    }, onchange: () => app.setOption({}) }), h("output", null, o.size));
    if (app.tool === "brush") extra.push(size());
    else if (app.tool === "rect") extra.push(segments("Rectangle", [["filled", "Filled"], ["outline", "Outline"]], o.rect, (v) => app.setOption({ rect: v })));
    else if (app.tool === "fill") extra.push(segments("Fill", [["turf", "Same turf"], ["area", "Same area"], ["room", "Inside the walls"]], o.fill, (v) => app.setOption({ fill: v })));
    else if (app.tool === "erase") extra.push(segments("Erase", [["top", "What's on top"], ["objects", "All objects"], ["brush", "The brush's type"]], o.erase, (v) => app.setOption({ erase: v })), o.erase === "top" ? null : size());
    else if (app.tool === "paste") extra.push(segments("Paste", [["everything", "Everything"], ["objects", "Only objects"], ["ground", "Only turfs and areas"]], o.paste, (v) => app.setOption({ paste: v })), iconButton("turnLeft", "Turn left (Shift+R)", () => app.turn("left")), iconButton("turnRight", "Turn right (R)", () => app.turn("right")), iconButton("across", "Mirror across (F)", () => app.turn("across")));
    else if (app.tool === "lay") {
      const set = (l: Partial<typeof o.lay>) => app.setOption({ lay: { ...o.lay, ...l } });
      extra.push(segments("Lay", [["cable", "Cable"], ["pipe", "Pipe"], ["disposal", "Disposals"]], o.lay.what, (what) => set({ what })));
      if (o.lay.what === "pipe") {
        const colour = h("select", { "aria-label": "Pipe", onchange: (e: Event) => set({ colour: (e.target as HTMLSelectElement).value }) }, Object.keys(PIPE_COLOURS).map((c) => h("option", { value: c, selected: c === o.lay.colour }, c)));
        extra.push(colour, segments("Where it runs", [["hidden", "Under the floor"], ["visible", "On the floor"]], o.lay.hidden ? "hidden" : "visible", (v) => set({ hidden: v === "hidden" })), segments("Layer", [["1", "1"], ["2", "2"], ["3", "3"]], String(o.lay.layer), (v) => set({ layer: Number(v) })));
      }
    }
    const depth = app.tab?.doc.depth ?? 1;
    fill(options, extra, h("p", { class: "hint" }, tools[app.tool].hint()), depth > 1 ? segments("Level", Array.from({ length: depth }, (_, i): [string, string] => [String(i), `z${i + 1}`]), String(app.tab!.z), (v) => app.setLevel(Number(v))) : null);
    stage.style.cursor = tools[app.tool].cursor;
  };
  app.on(["tool", "selection", "tab", "brush", "types"], drawTools);

  /** How much of the editor is in the browser's storage */
  let kept = 1;
  const drawState = () => {
    const { looks } = app;
    if (looks.state === "ready" && kept < 1) {
      state.hidden = false;
      state.className = "state";
      state.textContent = `Downloading: ${Math.floor(kept * 100)}%`;
      state.title = "The maps and sprites are being put in your browser's storage. You can use the editor meanwhile. Once it's all there, it opens without the website.";
      return;
    }
    state.hidden = looks.state === "ready";
    state.className = `state ${looks.state}`;
    state.textContent = looks.state === "starting" ? "Starting the game's code…" : "Plain icons only";
    state.title = looks.state === "starting" ? "Until it's up, things that the game's code draws have their plain icon" : `The game's code didn't start, so airlocks, APCs and the like have their plain icon. Click to try again.\n\n${looks.error ?? ""}`;
  };
  state.addEventListener("click", () => app.looks.state === "failed" && void reload());
  app.on(["looks"], drawState);

  let hover: Point | null = null;
  let said = "";
  const drawStatus = () => {
    const t = app.tab;
    const key = t ? [t.id, t.z, hover?.tx, hover?.ty, t.camera.zoom, t.doc.undoStack.length, t.doc.redoStack.length, JSON.stringify(t.selection)].join() : "none";
    if (key === said) return;
    said = key;
    if (!t) return fill(status, h("span", null, `${tree.placeable().length.toLocaleString()} types`));
    const at = hover && t.doc.inside(hover.tx, hover.ty) ? hover : null;
    const atoms = at ? t.doc.atoms(at.tx, at.ty, t.z) : [];
    const area = atoms.find((a) => kindOf(a.type) === "area");
    const label = (a: Atom) => (typeof a.vars?.name === "string" ? a.vars.name : tree.name(a.type));
    const c = at ? app.coords(at.tx, at.ty) : null;
    const s = t.selection;
    fill(
      status,
      h("span", { class: "coords" }, c ? `${c.x}, ${c.y}${t.doc.depth > 1 ? `, ${c.z}` : ""}` : ""),
      area ? h("b", null, label(area)) : null,
      h("span", { class: "under" }, atoms.filter((a) => a !== area).map(label).reverse().join(", ")),
      s && rectWidth(s) * rectHeight(s) > 1 ? h("span", null, `${rectWidth(s)} × ${rectHeight(s)} selected`) : null,
      h("span", null, `${Math.round((t.camera.zoom / 32) * 100)}%`),
    );
  };
  app.frames.add(drawStatus);
  view.onFrame = () => {
    for (const fn of app.frames) fn();
  };

  view.paintMarks = (ctx, v) => {
    const t = app.tab;
    if (!t) return;
    if (app.showChanges) {
      ctx.fillStyle = "rgb(92 200 255 / .35)";
      for (const i of t.doc.changedTiles(t.z)) {
        const p = v.toView(i % t.doc.width, Math.floor(i / t.doc.width));
        ctx.fillRect(p.x, p.y, t.camera.zoom, t.camera.zoom);
      }
    }
    const edge = v.toView(0, 0);
    const far = v.toView(t.doc.width, t.doc.height);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgb(255 255 255 / .25)";
    ctx.strokeRect(edge.x - 0.5, edge.y - 0.5, far.x - edge.x + 1, far.y - edge.y + 1);
    if (t.selection) outline(ctx, v, t.selection, "#f0b24a", true);
    const atom = app.pickedAtom();
    if (atom && t.picked) {
      const parts = sprites.parts(atom, t.doc, t.picked.x, t.picked.y, t.z);
      if (parts.length) {
        const k = t.camera.zoom / 32;
        const p = v.toView(t.picked.x, t.picked.y + 1);
        const x0 = Math.min(...parts.map((q) => q.x));
        const y0 = Math.min(...parts.map((q) => q.y));
        const x1 = Math.max(...parts.map((q) => q.x + q.w));
        const y1 = Math.max(...parts.map((q) => q.y + q.h));
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#5cc8ff";
        ctx.strokeRect(p.x + x0 * k, p.y - y1 * k, (x1 - x0) * k, (y1 - y0) * k);
      }
    }
    if (app.flash) {
      const left = app.flash.until - performance.now();
      if (left <= 0) app.flash = null;
      else {
        const p = v.toView(app.flash.x + 0.5, app.flash.y + 0.5);
        ctx.beginPath();
        ctx.arc(p.x, p.y, t.camera.zoom * (0.7 + (left / 1200) * 2), 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = `rgb(240 178 74 / ${left / 1200})`;
        ctx.stroke();
        v.refresh();
      }
    }
    tools[app.tool].marks(ctx, v, hover);
  };

  // ---- the pointer ----
  const point = (e: PointerEvent | MouseEvent): Point => {
    const p = view.toMap(e.clientX, e.clientY);
    return { ...p, tx: Math.floor(p.x), ty: Math.floor(p.y), shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey };
  };
  let panning: { x: number; y: number } | null = null;
  let space = false;
  let working = false;
  stage.addEventListener("pointerdown", (e) => {
    if (!app.tab) return;
    closeMenu();
    stage.focus({ preventScroll: true });
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (e.button === 1 || (e.button === 0 && space)) {
      panning = { x: e.clientX, y: e.clientY };
      stage.setPointerCapture(e.pointerId);
      stage.style.cursor = "grabbing";
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    hover = point(e);
    // Alt on what's selected copies it as it's dragged; anywhere else it picks up a brush
    const block = app.tool === "select" && app.tab.selection && rectWidth(app.tab.selection) * rectHeight(app.tab.selection) > 1 && app.isSelected(hover.tx, hover.ty);
    if (e.altKey && !block && app.tool !== "rect" && app.tool !== "paste") {
      const atom = pickAt(app, hover);
      if (atom) app.setBrush(atom, app.tool === "select" || app.tool === "erase" || app.tool === "lay");
      return;
    }
    stage.setPointerCapture(e.pointerId);
    working = true;
    tools[app.tool].down(hover);
    view.refresh();
  });
  stage.addEventListener("pointermove", (e) => {
    if (!app.tab) return;
    if (panning) {
      view.pan(e.clientX - panning.x, e.clientY - panning.y);
      panning = { x: e.clientX, y: e.clientY };
      return;
    }
    // The browser gives one event a frame; what it skipped is drawn too
    const events = working && e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e];
    for (const ev of events) {
      hover = point(ev);
      if (working) tools[app.tool].move(hover, true);
    }
    view.refresh();
  });
  const letGo = (e: PointerEvent) => {
    if (panning) {
      panning = null;
      stage.style.cursor = space ? "grab" : tools[app.tool].cursor;
      app.remember();
      return;
    }
    if (!working) return;
    working = false;
    if (e.type === "pointercancel") tools[app.tool].cancel();
    else tools[app.tool].up(point(e));
    view.refresh();
  };
  stage.addEventListener("pointerup", letGo);
  stage.addEventListener("pointercancel", letGo);
  stage.addEventListener("pointerleave", () => {
    if (!working) hover = null;
    view.refresh();
  });
  stage.addEventListener("wheel", (e) => {
    if (!app.tab) return;
    e.preventDefault();
    // Lines or pages on some mice, pixels on others; a touchpad's sideways swipe pans
    const unit = e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? 300 : 1;
    if (e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey)) view.pan(-(e.deltaX || e.deltaY) * unit, 0);
    else view.zoomAt(Math.exp(-Math.max(-160, Math.min(160, e.deltaY * unit * (e.ctrlKey ? 4 : 1))) * 0.0022), e.clientX, e.clientY);
    hover = point(e);
  }, { passive: false });
  stage.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const t = app.tab;
    if (!t) return;
    const p = point(e);
    if (!t.doc.inside(p.tx, p.ty)) return;
    const found = view.under(p.x, p.y);
    const here = t.doc.atoms(p.tx, p.ty, t.z);
    const top = found.find((f) => !["turf", "area"].includes(kindOf(f.atom.type)!)) ?? found[0];
    const ground = (a: Atom) => ["turf", "area"].indexOf(kindOf(a.type)!);
    // What's under the pointer first, be it from the tile beside this one, then the rest of the tile from the top down
    const listed = found.filter((f) => ground(f.atom) < 0).map(({ x, y, i, atom }) => ({ x, y, i, atom }));
    for (const i of [...here.keys()].sort((a, b) => ground(here[a]) - ground(here[b]) || b - a))
      if (!listed.some((f) => f.x === p.tx && f.y === p.ty && f.i === i)) listed.push({ x: p.tx, y: p.ty, i, atom: here[i] });
    const keepBlock = app.isSelected(p.tx, p.ty);
    if (!keepBlock) app.select(rectOf(p.tx, p.ty, p.tx, p.ty));
    menuAt(e.clientX, e.clientY, [
      ...listed.map(({ x, y, i, atom: a }) => ({ label: typeof a.vars?.name === "string" ? a.vars.name : tree.name(a.type), icon: thumb(a, 24), run: () => app.select(rectOf(x, y, x, y), { x, y, i }) })),
      null,
      ...(top ? [{ label: `Use ${tree.name(top.atom.type)} as the brush`, run: () => app.setBrush(top.atom) }, { label: `Find every ${tree.name(top.atom.type)}`, run: () => app.findType?.(top.atom.type) }] : []),
      ...(top && !["turf", "area"].includes(kindOf(top.atom.type)!) ? [{ label: `Delete ${tree.name(top.atom.type)}`, run: () => app.deleteAtom(top.x, top.y, top.i) }] : []),
      null,
      { label: "Copy", keys: shownKeys("Ctrl+C"), run: () => app.copySelection() },
      { label: "Paste", keys: shownKeys("Ctrl+V"), run: startPaste, disabled: !app.clip },
    ]);
  });

  // ---- keys ----
  const escape = () => {
    if (working) {
      working = false;
      tools[app.tool].cancel();
    } else if (app.tool === "paste") app.setTool("select");
    else if (app.tab?.picked) app.select(app.tab.selection);
    else app.select(null);
    view.refresh();
  };
  const typing = (el: EventTarget | null) => el instanceof HTMLInputElement ? !["checkbox", "range", "color"].includes(el.type) : el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
  addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const busy = typing(e.target);
    // Copying, undoing and the like belong to the box that's being typed in
    if (busy && (!ctrl || /^[zxcvay]$/i.test(e.key)) && !/^F\d/.test(e.key)) return;
    if (e.key === " " && !busy && !(e.target instanceof HTMLButtonElement)) {
      space = true;
      if (!panning) stage.style.cursor = "grab";
      return e.preventDefault();
    }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const arrow = arrows[e.key];
    if (arrow && !busy && !ctrl) {
      const n = e.shiftKey ? 8 : 1;
      if (app.tool === "select" && app.tab?.selection && (app.tab.picked || rectWidth(app.tab.selection) * rectHeight(app.tab.selection) > 1)) app.nudge(arrow[0] * n, arrow[1] * n, e.altKey);
      else view.pan(-arrow[0] * 96 * n, -arrow[1] * 96 * n);
      return e.preventDefault();
    }
    // Digit and letter keys by where they are, as Alt turns them into something else on some keyboards
    const name = e.altKey && /^(Key|Digit)/.test(e.code) ? e.code.replace(/^(Key|Digit)/, "") : e.key;
    const mods = `${ctrl ? "ctrl+" : ""}${e.altKey ? "alt+" : ""}${e.shiftKey && (name.length > 1 || /[a-z]/i.test(name)) ? "shift+" : ""}`;
    const command = byKey.get(mods + name.toLowerCase());
    if (!command) return;
    e.preventDefault();
    if (!command.when || command.when()) void command.run();
  });
  addEventListener("keyup", (e) => {
    if (e.key !== " ") return;
    space = false;
    if (!panning) stage.style.cursor = tools[app.tool].cursor;
  });
  addEventListener("blur", () => (space = false));
  addEventListener("focus", () => void app.checkFiles());
  addEventListener("beforeunload", (e) => {
    app.remember();
    if (app.tabs.some((t) => t.doc.dirty)) e.preventDefault();
  });
  addEventListener("hashchange", () => {
    const path = decodeURI(location.hash.slice(1));
    if (path && path !== app.tab?.path) void app.open(path);
  });

  // ---- the game's code ----
  const moreTypes = async () => {
    const more = await api.types().catch(() => ({}));
    if (!Object.keys(more).length) return;
    tree.add(more);
    sprites.retype();
    view.stale();
    app.emit("types", "doc", "selection");
  };
  void moreTypes();
  api.events((e) => {
    if (e.types) void moreTypes();
    if (e.kept !== undefined) {
      kept = e.kept;
      drawState();
    }
    if (e.newer)
      app.toast("There is a newer map editor, with the game's latest maps and sprites", "info", { label: "Download it", run: () => {
        api.update?.().then(() => location.reload(), (err) => app.fail(err));
      } });
    if (!e.state) return;
    app.looks = { state: e.state, error: e.error };
    if (e.state === "ready") sprites.askAgain();
    app.emit("looks");
  });
  app.on(["clip", "tool", "shown"], () => view.refresh());

  drawTabs();
  drawTools();
  drawState();
  await app.restore(wanted);
  // For looking into things from the console
  Object.assign(window, { mapEditor: app });
}

main().catch((e: Error) => {
  document.body.replaceChildren(h("p", { class: "loading" }, `The editor couldn't start: ${e.message}`));
  console.error(e);
});
