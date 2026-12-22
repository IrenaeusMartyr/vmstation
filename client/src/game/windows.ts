// in-game windows. drag the title bar to move, drag the corner to resize, X to close.
// Every server UI (airlock wires, pdas, char setup, admin panels...) is a "kind" with a render function
import { CARDINALS, NORTH, SOUTH, WEST, type UIWindowPacket } from "@vmstation/shared";
import { h, clear } from "../ui/dom";
import { net } from "./net";
import { paintPicture, type PictureData } from "./picture";
import { iconImg } from "./icons";
import { askConfirm, askText } from "./dialogs";

export interface WinCtx {
  id: string;
  data: any;
  body: HTMLElement;
  /** send a ui action for this window */
  act(action: string, params?: Record<string, unknown>): void;
  close(): void;
  /** windows can stash state between re-renders (selected tab, scroll, typed text) */
  state: Record<string, any>;
}

type Renderer = (ctx: WinCtx) => void;

/**
 * Window kinds that were tgui interfaces in the original (nanotrasen theme). Every other kind was a
 * BYOND browser popup styled by html/browser/common.css.
 */
const TGUI_KINDS = new Set([
  "airalarm", "apc", "canister", "portable_pump", "portable_scrubber", "atmos_pump", "atmos_filter", "atmos_mixer", "thermomachine", "rpd", "space_heater", "cryo", "disposal_unit",
  "portable_generator", "turbine_computer", "solar_control", "spawners_menu", "notificationpanel", "vr_sleeper", "gulag_console", "gulag_item_reclaimer", "holodeck", "chemdispenser", "chemmaster", "chemheater", "chemsynthesizer", "smoke_machine", "acclimator", "synthesizer", "personal_crafting", "crewmonitor", "nuke", "operating",
  "orm", "powermonitor", "radio", "smes", "sleeper", "ssu", "mulebot", "mechbay", "nanitechamber", "nanitecloud", "nanitehub",
  "naniteprogrammer", "naniteremote", "atmoscontrol", "language_menu", "cargo", "uplink", "keycard", "airlock_wires", "alerts", "pandemic", "eightball",
  "supermatter_monitor", "synd_contract",
  "labor_claim_console", "launchpad_console", "launchpad_remote",
]);
/** Interfaces in the syndicate style */
const SYNDICATE_KINDS = new Set(["uplink", "synd_contract", "launchpad_remote"]);
/** The frontier's bridge windows, which have a look of their own (styles/frontier.css) */
const isFrontierKind = (kind: string) => kind.startsWith("ship_") || kind === "reach_table" || kind === "field_manual" || kind === "assay_bench";
export function themeFor(kind: string) {
  if (isFrontierKind(kind)) return "fr";
  return TGUI_KINDS.has(kind) ? "theme-tgui" : "theme-browser";
}
const renderers = new Map<string, Renderer>();
/** Kinds that change their own page in place: it isn't emptied for them on every update */
const patching = new Set<string>();
export function registerWindow(kind: string, fn: Renderer, patches = false) {
  renderers.set(kind, fn);
  if (patches) patching.add(kind);
}

interface Win {
  pkt: UIWindowPacket;
  el: HTMLElement;
  body: HTMLElement;
  state: Record<string, any>;
  /** performance.now() before which a click on it is ignored: just opened, or just uncovered by one closing over it */
  readyAt?: number;
  /** An update came while text in it was selected: drawn once the selection goes, so the text can be copied */
  stale?: boolean;
}

/** A field that holds typed text, as against a checkbox, a button or a dropdown */
const TEXT_FIELD = (el: Element) => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ["text", "search", "number", "email", "url", "password", "tel", ""].includes(el.type));

/** Text is selected inside this element */
function selectingIn(el: HTMLElement) {
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && !!sel.anchorNode && el.contains(sel.anchorNode);
}

/** How long a window that has just appeared under the pointer ignores clicks, so that a second click (or a double
 *  click) on the Yes of one of two stacked questions doesn't answer the one that was beneath it */
const CLICK_GUARD_MS = 400;

/** Where the web admin panel's page keeps the windows that are its sections: they fill the page instead of floating */
interface Dock {
  el: HTMLElement;
  /** Whether this window is one of the sections */
  holds(id: string): boolean;
  /** A section was opened, by the page or by the server */
  opened(id: string): void;
}

class WindowManager {
  root!: HTMLElement;
  private dock: Dock | null = null;
  wins = new Map<string, Win>();
  private z = 10;
  private cascade = 0;

  mount(root: HTMLElement) {
    this.root = root;
    // windows with local-only tabs ask to be redrawn with this
    window.addEventListener("win-rerender", (e) => {
      const w = this.wins.get((e as CustomEvent).detail);
      if (w) this.render(w);
    });
    // A window that held off its updates for a selection catches up when the selection is gone
    document.addEventListener("selectionchange", () => {
      for (const w of this.wins.values()) if (w.stale && !selectingIn(w.body)) this.render(w);
    });
  }

  setDock(dock: Dock) {
    this.dock = dock;
  }
  /** Draws one docked window in place of the others; null for none */
  showDocked(id: string | null) {
    for (const w of this.wins.values()) if (this.dock?.holds(w.pkt.id)) w.el.hidden = w.pkt.id !== id;
  }
  /** Changes a window's own state (the tab it shows) and draws it again */
  setState(id: string, state: Record<string, unknown>) {
    const w = this.wins.get(id);
    if (!w) return;
    Object.assign(w.state, state);
    this.render(w);
  }

  open(pkt: UIWindowPacket) {
    const existing = this.wins.get(pkt.id);
    if (existing) {
      // A different interface in the same window (a computer running another program) takes its own theme and size
      if (existing.pkt.kind !== pkt.kind) {
        existing.el.className = `win ${themeFor(pkt.kind)}${SYNDICATE_KINDS.has(pkt.kind) ? " syndicate" : ""}`;
        if (pkt.width) existing.el.style.width = `${Math.min(pkt.width, this.root.clientWidth - 20)}px`;
        if (pkt.height) existing.el.style.height = `${Math.min(pkt.height, this.root.clientHeight - 20)}px`;
        existing.state = {};
      }
      existing.pkt = pkt;
      existing.el.querySelector(".t")!.textContent = pkt.title;
      this.render(existing);
      this.focus(existing);
      if (this.dock?.holds(pkt.id)) this.dock.opened(pkt.id);
      return;
    }
    const body = h("div", { class: "win-body" });
    if (this.dock?.holds(pkt.id)) {
      const el = h("div", { class: `win docked ${themeFor(pkt.kind)}` }, h("div", { class: "win-title" }, h("span", { class: "t" }, pkt.title)), body);
      const win: Win = { pkt, el, body, state: {} };
      this.dock.el.append(el);
      this.wins.set(pkt.id, win);
      this.render(win);
      this.dock.opened(pkt.id);
      return;
    }
    const title = h("div", { class: "win-title" }, h("span", { class: "t" }, pkt.title), h("button", { onclick: () => this.close(pkt.id, true), title: "close" }, "X"));
    const resize = h("div", { class: "win-resize" });
    const w = Math.min(pkt.width ?? 400, this.root.clientWidth - 20);
    const hh = Math.min(pkt.height ?? 300, this.root.clientHeight - 20);
    const left = Math.max(0, (this.root.clientWidth - w) / 2 + (this.cascade % 6) * 24 - 60);
    const top = Math.max(0, (this.root.clientHeight - hh) / 2 + (this.cascade % 6) * 24 - 60);
    this.cascade++;
    const el = h("div", { class: `win ${themeFor(pkt.kind)}${SYNDICATE_KINDS.has(pkt.kind) ? " syndicate" : ""}`, style: { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${hh}px` } }, title, body, resize);
    const win: Win = { pkt, el, body, state: {}, readyAt: performance.now() + CLICK_GUARD_MS };
    // Swallowed before any of its buttons or links see it, while the guard lasts
    const guard = (e: Event) => {
      if (performance.now() >= (win.readyAt ?? 0)) return;
      e.stopPropagation();
      e.preventDefault();
    };
    el.addEventListener("click", guard, true);
    el.addEventListener("mousedown", () => this.focus(win));
    drag(title, el, false);
    drag(resize, el, true);
    this.root.append(el);
    this.wins.set(pkt.id, win);
    this.focus(win);
    this.render(win);
  }

  update(id: string, data: unknown) {
    const w = this.wins.get(id);
    if (!w) return;
    // send_byjax(): one element of an open browse() page changes in place, the rest of the page left as it is
    const patch = (data as { byjax?: ByjaxPatch } | null)?.byjax;
    if (patch) {
      replaceContent(w.body, patch);
      return;
    }
    w.pkt.data = data;
    // The page refreshes itself: not under an open dropdown, which would close
    const active = document.activeElement;
    if (this.dock?.holds(id) && active instanceof HTMLSelectElement && w.body.contains(active)) {
      active.addEventListener("blur", () => this.render(w), { once: true });
      active.addEventListener("change", () => active.blur(), { once: true });
      return;
    }
    if (selectingIn(w.body)) {
      w.stale = true;
      return;
    }
    this.render(w);
  }

  close(id: string, tellServer = false) {
    const w = this.wins.get(id);
    if (!w) return;
    // The windows it covered are uncovered under the pointer: they don't take a click for a moment
    const r = w.el.getBoundingClientRect();
    for (const o of this.wins.values()) {
      if (o === w || o.el.classList.contains("docked")) continue;
      const q = o.el.getBoundingClientRect();
      if (q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top) o.readyAt = Math.max(o.readyAt ?? 0, performance.now() + CLICK_GUARD_MS);
    }
    w.el.remove();
    this.wins.delete(id);
    window.dispatchEvent(new CustomEvent("win-closed", { detail: id }));
    if (id.startsWith("client_dialog:") || id.startsWith("link:")) return;
    if (tellServer) net.send("ui:close", { id });
  }

  closeTop() {
    let top: Win | null = null;
    for (const w of this.wins.values()) {
      if (this.dock?.holds(w.pkt.id)) continue;
      if (!top || Number(w.el.style.zIndex) > Number(top.el.style.zIndex)) top = w;
    }
    if (top) this.close(top.pkt.id, true);
    return !!top;
  }

  /** SStgui.close_user_uis(): every interface shut, the questions still waiting for an answer left open */
  closeInterfaces() {
    for (const id of [...this.wins.keys()]) if (!this.dock?.holds(id) && !/^(client_dialog|link|picker):/.test(id)) this.close(id, true);
  }

  private focus(w: Win) {
    if (this.dock?.holds(w.pkt.id)) return;
    w.el.style.zIndex = String(++this.z);
  }

  /** A page that keeps itself up to date: handed over as it is, except when the window was showing something else */
  private patch(w: Win, fn: Renderer) {
    if (w.state.patching !== w.pkt.kind) {
      clear(w.body);
      w.state = { patching: w.pkt.kind };
    }
    fn(this.context(w));
  }
  private context(w: Win): WinCtx {
    const id = w.pkt.id;
    // Ids like "admin:panel" route to the "admin" handler on the server
    const uiId = id.includes(":") && !id.startsWith("atom-") ? id.split(":")[0] : id;
    return { id, data: w.pkt.data, body: w.body, state: w.state, act: (action, params = {}) => net.ui(uiId, action, params), close: () => this.close(id, true) };
  }

  private render(w: Win) {
    w.stale = false;
    // A ghost watching: the window shows but its controls don't work (the server ignores them anyway)
    w.el.classList.toggle("readonly", !!w.pkt.readOnly);
    const fn = renderers.get(w.pkt.kind) ?? renderers.get("generic")!;
    if (patching.has(w.pkt.kind)) return this.patch(w, fn);
    // Keep scroll position across refreshes, otherwise lists jump around every second. So do the parts of a window
    // that scroll by themselves, marked with data-scroll
    const scroll = w.body.scrollTop;
    const inner = new Map([...w.body.querySelectorAll<HTMLElement>("[data-scroll]")].map((e) => [e.dataset.scroll!, [e.scrollTop, e.scrollLeft]]));
    const active = document.activeElement as HTMLInputElement | null;
    const inBody = !!active && w.body.contains(active);
    const activeName = inBody ? active!.getAttribute("data-key") : null;
    const caret = activeName ? active!.selectionStart : null;
    // The field being typed in keeps what was typed or pasted into it, and its selection. One with no data-key is
    // found again by its place among the window's fields
    const FIELDS = "input, textarea, select";
    const fieldAt = inBody && !activeName ? [...w.body.querySelectorAll(FIELDS)].indexOf(active!) : -1;
    const typed = inBody && TEXT_FIELD(active!) ? { value: active!.value, start: active!.selectionStart, end: active!.selectionEnd } : null;
    clear(w.body);
    fn(this.context(w));
    w.body.scrollTop = scroll;
    for (const e of w.body.querySelectorAll<HTMLElement>("[data-scroll]")) {
      const at = inner.get(e.dataset.scroll!);
      if (at) [e.scrollTop, e.scrollLeft] = at;
    }
    if (activeName) {
      const again = w.body.querySelector(`[data-key="${activeName}"]`) as HTMLInputElement | null;
      if (again) {
        if (typed && TEXT_FIELD(again) && again.value !== typed.value) again.value = typed.value;
        again.focus();
        if (typed && TEXT_FIELD(again)) try { again.setSelectionRange(typed.start, typed.end); } catch { /* Number inputs don't do this */ }
        else if (caret !== null && "setSelectionRange" in again) try { again.setSelectionRange(caret, caret); } catch { /* Number inputs don't do this */ }
      }
    } else if (fieldAt >= 0) {
      const again = w.body.querySelectorAll(FIELDS)[fieldAt] as HTMLInputElement | undefined;
      if (again && again.tagName === active!.tagName && again.type === active!.type) {
        // Not told to the window's own handlers, which may send each change to the server and so redraw again
        if (typed && again.value !== typed.value) again.value = typed.value;
        again.focus();
        if (typed) try { again.setSelectionRange(typed.start, typed.end); } catch { /* Number inputs don't do this */ }
      }
    }
  }
}

function drag(handle: HTMLElement, el: HTMLElement, resize: boolean) {
  handle.addEventListener("mousedown", (e) => {
    if ((e.target as HTMLElement).tagName === "BUTTON") return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY;
    const r = el.getBoundingClientRect();
    const pr = el.parentElement!.getBoundingClientRect();
    const move = (m: MouseEvent) => {
      if (resize) {
        el.style.width = `${Math.max(180, r.width + m.clientX - sx)}px`;
        el.style.height = `${Math.max(80, r.height + m.clientY - sy)}px`;
      } else {
        el.style.left = `${Math.min(pr.width - 60, Math.max(-r.width + 60, r.left - pr.left + m.clientX - sx))}px`;
        el.style.top = `${Math.min(pr.height - 24, Math.max(0, r.top - pr.top + m.clientY - sy))}px`;
      }
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  });
}

export const windows = new WindowManager();

// The fallback: just dump the data so at least you can see something
registerWindow("generic", (c) => {
  c.body.append(h("pre", { style: "white-space: pre-wrap; font-size: 11px" }, JSON.stringify(c.data, null, 2)));
});

// html blob from the server (round end report, manifest). Server escapes everything it puts in
registerWindow("html", (c) => {
  c.body.append(h("div", { html: String(c.data?.html ?? "") }));
});

/** A link into another datum's Topic(): data-ui and data-act name it, and its params are data-p (as JSON) and any other data-* */
export function uiLink(a: HTMLElement): { ui?: string; act?: string; params: Record<string, unknown> } {
  const { action: _action, ui, act, p, ...rest } = a.dataset;
  try {
    return { ui, act, params: { ...rest, ...JSON.parse(p ?? "{}") } };
  } catch {
    return { ui, act, params: rest };
  }
}

// A BYOND browse() page from a machine (library consoles and friends). The server builds the original
// HTML and escapes everything in it; links carry data-act (the action), data-p (params as JSON),
// data-prompt (ask for text first, sent as params.value) and data-confirm (ask yes/no first); data-submit links submit
// the form they are in
function browsePage(c: WinCtx) {
  const page = h("div", { class: "browse-page", html: String(c.data?.html ?? "") });
  page.addEventListener("click", async (ev) => {
    // A link that submits the form it sits in (the original's onclick='submit()')
    // A link that swaps an element's contents with the other contents it keeps (the ID console's showAll() and hideAll())
    const swapper = (ev.target as HTMLElement).closest("a[data-swap]") as HTMLElement | null;
    if (swapper) {
      ev.preventDefault();
      const slot = page.querySelector<HTMLElement>(`#${CSS.escape(swapper.dataset.swap!)}`);
      if (slot) {
        const other = slot.dataset.alt ?? "";
        slot.dataset.alt = slot.innerHTML;
        slot.innerHTML = other;
      }
      return;
    }
    const submitter = (ev.target as HTMLElement).closest("a[data-submit]") as HTMLElement | null;
    if (submitter) {
      ev.preventDefault();
      submitter.closest("form")?.requestSubmit();
      return;
    }
    const a = (ev.target as HTMLElement).closest("a[data-act]") as HTMLElement | null;
    if (!a) return;
    ev.preventDefault();
    let params: Record<string, unknown> = {};
    try {
      params = JSON.parse(a.dataset.p ?? "{}");
    } catch {
      params = {};
    }
    if (a.dataset.confirm && !(await askConfirm(a.dataset.confirm))) return;
    if (a.dataset.prompt) {
      const v = await askText(a.dataset.prompt);
      if (v === null) return;
      params.value = v;
    }
    // A link into another datum's Topic() (the admin panels' ?_src_=holder and ?_src_=vars links)
    if (a.dataset.action === "ui") params = { ...uiLink(a).params, ...params };
    if (a.dataset.ui) net.ui(a.dataset.ui, a.dataset.act!, params);
    else c.act(a.dataset.act!, params);
  });
  // A dropdown whose options each carry their own params (View Variables' handle_dropdown())
  page.addEventListener("change", (ev) => {
    const sel = (ev.target as HTMLElement).closest("select[data-dropdown]") as HTMLSelectElement | null;
    if (!sel || !sel.value) return;
    let params: Record<string, unknown> = {};
    try {
      params = JSON.parse(sel.value);
    } catch {
      return;
    }
    sel.selectedIndex = 0;
    if (sel.dataset.ui) net.ui(sel.dataset.ui, sel.dataset.act ?? "topic", params);
    else c.act(sel.dataset.act ?? "topic", params);
  });
  // A search box that hides the list items without its text (View Variables' updateSearch())
  page.addEventListener("input", (ev) => {
    const box = (ev.target as HTMLElement).closest("input[data-filter]") as HTMLInputElement | null;
    if (!box) return;
    const list = page.querySelector<HTMLElement>(`#${CSS.escape(box.dataset.filter!)}`);
    if (!list) return;
    const filter = box.value.toLowerCase();
    // data-filter-empty='hide': nothing listed until something is searched for
    const showAll = box.dataset.filterEmpty !== "hide";
    for (const li of list.children) (li as HTMLElement).style.display = (!filter ? showAll : (li.textContent ?? "").toLowerCase().includes(filter)) ? "" : "none";
  });
  // Right-click links: data-ract and data-rp, the href's right-click variant
  page.addEventListener("contextmenu", (ev) => {
    const a = (ev.target as HTMLElement).closest("a[data-ract]") as HTMLElement | null;
    if (!a) return;
    ev.preventDefault();
    let params: Record<string, unknown> = {};
    try {
      params = JSON.parse(a.dataset.rp ?? "{}");
    } catch {
      params = {};
    }
    c.act(a.dataset.ract!, params);
  });
  // Fields that change colour once edited (the ID console's markRed())
  page.addEventListener("change", (ev) => {
    const field = (ev.target as HTMLElement).closest("input[data-changed-bg]") as HTMLInputElement | null;
    if (field) field.style.backgroundColor = field.dataset.changedBg!;
  });
  // Forms carry data-act and data-p the same way; submitting sends their named inputs along in the params
  page.addEventListener("submit", (ev) => {
    const form = (ev.target as HTMLElement).closest("form[data-act]") as HTMLFormElement | null;
    if (!form) return;
    ev.preventDefault();
    let params: Record<string, unknown> = {};
    try {
      params = JSON.parse(form.dataset.p ?? "{}");
    } catch {
      params = {};
    }
    formFields(form, params);
    c.act(form.dataset.act!, params);
  });
  // browse_rsc()'d photos: canvases naming a picture sent alongside, drawn at the width asked for
  const pictures = (c.data?.pictures ?? {}) as Record<string, PictureData>;
  for (const canvas of page.querySelectorAll<HTMLCanvasElement>("canvas[data-picture]")) {
    const pic = pictures[canvas.dataset.picture!];
    if (!pic) continue;
    canvas.style.width = `${canvas.getAttribute("width") ?? 180}px`;
    canvas.style.imageRendering = "pixelated";
    void paintPicture(canvas, pic, 1);
  }
  // get_asset_datum(/datum/asset/spritesheet/...): spans naming an icon and state get its 32x32 sprite
  for (const span of page.querySelectorAll<HTMLElement>("span[data-icon]")) span.replaceWith(iconImg(span.dataset.icon!, span.dataset.state ?? "", { size: 32 }));
  // show_character_previews(): the character in each cardinal direction, one under the other, or grouped for a photoshoot
  const preview = c.data?.preview as { icon: string; state: string; overlays: { icon: string; state: string; color?: string }[] } | null | undefined;
  const holder = page.querySelector<HTMLElement>("[data-preview]");
  if (holder && preview && holder.dataset.preview === "photoshoot") {
    holder.style.cssText += ";position:relative;width:160px;height:96px";
    for (const [dir, left, bottom] of PHOTOSHOOT) {
      const img = iconImg(preview.icon, preview.state, { dir, size: 64, overlays: preview.overlays });
      img.style.cssText += `;position:absolute;left:${left}px;bottom:${bottom}px`;
      holder.append(img);
    }
  } else if (holder && preview) {
    holder.style.display = "flex";
    holder.style.flexDirection = "column";
    for (const dir of CARDINALS) holder.append(iconImg(preview.icon, preview.state, { dir, size: 64, overlays: preview.overlays }));
  }
  c.body.append(page);
}
/** A form's fields as an href_list: a field given more than once (a multiple select) becomes a list */
/** jQuery UI's sortable() on a list: its items dragged up and down into a new order */
function sortable(list: HTMLElement) {
  let dragged: HTMLElement | null = null;
  for (const li of list.children) (li as HTMLElement).draggable = true;
  list.addEventListener("dragstart", (ev) => {
    dragged = (ev.target as HTMLElement).closest("li");
    ev.dataTransfer?.setData("text/plain", "");
  });
  list.addEventListener("dragover", (ev) => {
    const over = (ev.target as HTMLElement).closest("li");
    if (!dragged || !over || over === dragged || over.parentElement !== list) return;
    ev.preventDefault();
    const box = over.getBoundingClientRect();
    list.insertBefore(dragged, ev.clientY > box.top + box.height / 2 ? over.nextSibling : over);
  });
  list.addEventListener("drop", (ev) => ev.preventDefault());
  list.addEventListener("dragend", () => {
    dragged = null;
  });
}
function formFields(form: HTMLFormElement, into: Record<string, unknown>, submitter?: HTMLElement | null) {
  const seen = new Set<string>();
  // the submit button pressed is sent with its name and value, as BYOND's form submission does
  const named = submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : null;
  for (const [k, v] of new FormData(form, named?.name ? named : null)) {
    const value = String(v);
    if (!seen.has(k)) {
      seen.add(k);
      into[k] = value;
    } else into[k] = Array.isArray(into[k]) ? [...(into[k] as string[]), value] : [into[k], value];
  }
}
registerWindow("browse", browsePage);
/** makeERTPreviewIcon(): the ways the dummy faces, and where each stands in the picture */
const PHOTOSHOOT: readonly [dir: number, left: number, bottom: number][] = [[NORTH, 48, 32], [WEST, 0, 16], [SOUTH, 96, 0]];

interface ByjaxPatch {
  id: string;
  html: string;
  callback?: string;
}
/** js_byjax's replaceContent(): the element's contents replaced, then the named callback run */
function replaceContent(body: HTMLElement, patch: ByjaxPatch) {
  const parent = body.querySelector<HTMLElement>(`#${CSS.escape(patch.id)}`);
  if (parent) parent.innerHTML = patch.html ?? "";
  if (patch.callback === "dropdowns") dropdowns(body);
}
/** js_dropdowns' dropdowns(): each new 'header' div folds the 'links' div at the same place in the page */
function dropdowns(body: HTMLElement) {
  const divs = body.getElementsByTagName("div");
  const headers: HTMLElement[] = [];
  const links: HTMLElement[] = [];
  for (const div of Array.from(divs)) {
    if (div.className === "header") {
      div.className = "header closed";
      div.innerHTML = `${div.innerHTML} +`;
      headers.push(div);
    }
    if (div.className === "links") {
      div.className = "links hidden";
      links.push(div);
    }
  }
  headers.forEach((header, i) => {
    const elem = links[i];
    if (!elem) return;
    header.onclick = () => {
      if (elem.className.search("visible") >= 0) {
        elem.className = elem.className.replace("visible", "hidden");
        header.className = header.className.replace("open", "closed");
        header.innerHTML = header.innerHTML.replace("-", "+");
      } else {
        elem.className = elem.className.replace("hidden", "visible");
        header.className = header.className.replace("closed", "open");
        header.innerHTML = header.innerHTML.replace("+", "-");
      }
    };
  });
}
/** A browse() page with its own script: dropdowns() on load, and a Topic sent back every second (the exosuit
 * pages' SSticker()), with the H.O.N.K.'s random colours */
/** The page's own <style> rules, kept to its window: body is the page itself, everything else is looked for inside it */
function scopeStyles(html: string, scope: string) {
  return html.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_m, css: string) => {
    const rules = css.replace(/([^{}]+)\{/g, (_r, selectors: string) => {
      const scoped = selectors.split(",").map((sel) => {
        const s = sel.trim();
        if (!s) return s;
        if (/^(html|body)$/i.test(s)) return `${scope}`;
        return `${scope} ${s.replace(/^(html|body)\s+/i, "")}`;
      });
      return `${scoped.join(", ")} {`;
    });
    return `<style>${rules}</style>`;
  });
}
registerWindow("byond", (c) => {
  const scope = `[data-win="${CSS.escape(c.id)}"] .browse-page`;
  c.body.dataset.win = c.id;
  c.data = { ...c.data, html: scopeStyles(String(c.data?.html ?? ""), scope) };
  browsePage(c);
  const page = c.body.querySelector<HTMLElement>(".browse-page");
  // <form action="byond://" method="get">: its fields come back as the href_list
  page?.addEventListener("submit", (ev) => {
    const form = ev.target;
    if (!(form instanceof HTMLFormElement)) return;
    ev.preventDefault();
    // The sorted lists fill their hidden fields first, as the IRV ballot's $('form').submit() does
    for (const list of form.querySelectorAll<HTMLElement>("[data-sortable]")) {
      const into = form.querySelector<HTMLInputElement>(`#${CSS.escape(list.dataset.sortable!)}`);
      if (into) into.value = [...list.children].map((li) => li.getAttribute(list.dataset.sortableAttr ?? "id") ?? "").join(",");
    }
    const p: Record<string, unknown> = {};
    formFields(form, p, (ev as SubmitEvent).submitter);
    c.act("topic", p);
  });
  // The listpicker's locked switches: onclick='return false'
  page?.addEventListener("click", (ev) => {
    const label = (ev.target as HTMLElement).closest("label");
    if (label?.querySelector("input[data-locked]")) ev.preventDefault();
  });
  if (page) for (const list of page.querySelectorAll<HTMLElement>("[data-sortable]")) sortable(list);
  if (c.data?.dropdowns) dropdowns(c.body);
  const tick = c.data?.tick as { act: string; p: Record<string, unknown>; randColours?: boolean } | undefined;
  if (c.state.tick) clearInterval(c.state.tick);
  if (!tick) return;
  const randColour = () => `rgb(${[0, 1, 2].map(() => Math.floor(Math.random() * 255)).join(",")})`;
  c.state.tick = setInterval(() => {
    if (!c.body.isConnected) return clearInterval(c.state.tick);
    c.act(tick.act, tick.p);
    if (tick.randColours && page) {
      page.style.color = randColour();
      page.style.background = randColour();
    }
  }, 1000);
});

// A page from our own site (the wiki manuals). Same origin only, no random websites in here
registerWindow("iframe", (c) => {
  const url = String(c.data?.url ?? "");
  if (!url.startsWith("/") || url.startsWith("//")) return;
  c.body.style.padding = "0";
  c.body.append(h("iframe", { src: url, style: "width:100%; height:100%; border:0; background:#fff" }));
});

// type-some-text (emagged clone pod directives, anything else the server wants words for)
registerWindow("textinput", (c) => {
  const area = h("textarea", { "data-key": "text", maxlength: String(c.data.maxLength ?? 500), style: "width: 100%; height: 90px; box-sizing: border-box" }) as HTMLTextAreaElement;
  area.value = c.state.text ?? String(c.data.value ?? "");
  area.addEventListener("input", () => (c.state.text = area.value));
  const ok = h("button", { onclick: () => {
    net.ui(c.data.ui, c.data.action, { ...(c.data.extra ?? {}), [c.data.arg]: area.value });
    c.close();
  } }, "OK");
  c.body.append(h("div", { style: "margin-bottom: 6px" }, String(c.data.prompt ?? "")), area, h("div", { style: "margin-top: 6px; text-align: right" }, ok));
  setTimeout(() => area.focus(), 0);
});

// input() as color: BYOND's colour picker, a swatch beside the hex code, which can also be typed
registerWindow("colorinput", (c) => {
  const start = /^#[0-9a-f]{6}$/i.test(String(c.data.value ?? "")) ? String(c.data.value) : "#000000";
  const picker = h("input", { type: "color", style: "width: 64px; height: 40px; padding: 0; border: 0; vertical-align: middle" }) as HTMLInputElement;
  const hex = h("input", { maxlength: "7", style: "width: 80px; margin-left: 8px; font-family: monospace; vertical-align: middle" }) as HTMLInputElement;
  picker.value = hex.value = c.state.colour ?? start;
  picker.addEventListener("input", () => (c.state.colour = hex.value = picker.value));
  hex.addEventListener("input", () => {
    const v = hex.value.trim();
    const full = v.startsWith("#") ? v : `#${v}`;
    if (/^#[0-9a-f]{6}$/i.test(full)) c.state.colour = picker.value = full.toLowerCase();
  });
  const send = (v: string | null) => {
    net.ui(c.data.ui, c.data.action, { ...(c.data.extra ?? {}), [c.data.arg]: v });
    c.close();
  };
  const ok = h("button", { onclick: () => send(picker.value) }, "OK");
  const cancel = h("button", { onclick: () => send(null), style: "margin-left: 6px" }, "Cancel");
  c.body.append(h("div", { style: "margin-bottom: 6px" }, String(c.data.prompt ?? "")), h("div", null, picker, hex), h("div", { style: "margin-top: 10px; text-align: right" }, ok, cancel));
  setTimeout(() => picker.focus(), 0);
});

const FILE_PIECE = 32768;
const FILE_PIECES_AT_ONCE = 5;
// input() as file: a file from the player's computer, its text sent back to the server
registerWindow("fileinput", (c) => {
  const input = h("input", { type: "file" }) as HTMLInputElement;
  const ok: HTMLButtonElement = h("button", { onclick: () => {
    const f = input.files?.[0];
    if (!f) return;
    ok.disabled = true;
    // In pieces the server takes as messages, a few at a time under its rate limit
    void f.text().then(async (text) => {
      for (let i = 0, n = 0; i < text.length; ) {
        let end = Math.min(i + FILE_PIECE, text.length);
        // not through the middle of a character
        if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--;
        net.ui(c.data.ui, "filepiece", { [c.data.arg]: text.slice(i, end), name: f.name });
        i = end;
        if (++n % FILE_PIECES_AT_ONCE === 0) await new Promise((r) => setTimeout(r, 500));
      }
      net.ui(c.data.ui, c.data.action, { ...(c.data.extra ?? {}), [c.data.arg]: "" });
      c.close();
    });
  } }, "OK");
  c.body.append(h("div", { style: "margin-bottom: 6px" }, String(c.data.prompt ?? "")), input, h("div", { style: "margin-top: 6px; text-align: right" }, ok));
});

// ftp(): the server hands the player a file to save
registerWindow("ftp", (c) => {
  const blob = new Blob([String(c.data.content ?? "")], { type: "application/octet-stream" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = String(c.data.name ?? "file");
  c.body.append(h("div", null, "Saving ", a.download, "..."));
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    c.close();
  }, 0);
});

// alert(): a message and a row of buttons, the answer goes back to the server
registerWindow("alert", (c) => {
  const buttons = (c.data.buttons as string[]).map((b) => h("button", { onclick: () => {
    if (c.data.ui) net.ui(c.data.ui, c.data.action, { ...(c.data.extra ?? {}), [c.data.arg]: b });
    else net.verb(c.data.verb, { ...(c.data.extra ?? {}), [c.data.arg]: b });
    c.close();
  } }, b));
  c.body.append(h("div", { style: "margin-bottom: 10px; white-space: pre-wrap" }, String(c.data.message ?? "")), h("div", { style: "text-align: center" }, ...buttons));
});

// pick-one-from-a-list (teleport, orbit, smite)
registerWindow("picker", (c) => {
  const filter = h("input", { placeholder: "search...", "data-key": "filter", value: c.state.filter ?? "" }) as HTMLInputElement;
  const list = h("div");
  const draw = () => {
    clear(list);
    const q = (c.state.filter ?? "").toLowerCase();
    for (const o of c.data.options as { id: string; name: string }[]) {
      if (q && !o.name.toLowerCase().includes(q)) continue;
      list.append(h("div", null, h("a", { href: "#", onclick: (e: Event) => {
        e.preventDefault();
        if (c.data.ui) net.ui(c.data.ui, c.data.action, { ...(c.data.extra ?? {}), [c.data.arg]: o.id });
        else net.verb(c.data.verb, { [c.data.arg]: o.id });
        c.close();
      } }, o.name)));
    }
  };
  filter.addEventListener("input", () => {
    c.state.filter = filter.value;
    draw();
  });
  c.body.append(filter, list);
  draw();
  setTimeout(() => filter.focus(), 0);
});
