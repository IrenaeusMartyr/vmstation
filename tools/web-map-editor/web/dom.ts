/** Small helpers for making the page */
type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k in el && typeof v !== "string") (el as unknown as Props)[k] = v;
    else if (k === "value") (el as unknown as Props).value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, children);
  return el;
}
export function add(el: Node, children: Child[]) {
  for (const c of children) {
    if (Array.isArray(c)) add(el, c);
    else if (c !== null && c !== undefined && c !== false) el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
}
export function fill(el: Element, ...children: Child[]) {
  el.replaceChildren();
  add(el, children);
}

const ICONS: Record<string, string> = {
  select: "M5 3l13 9-6 1.2L9 19z",
  brush: "M19 3l2 2-9.5 9.5-3-3zM7.5 13l3.5 3.5C10 20 6 21 3 20.5 5 19 4.500 14 7.5 13z",
  rect: "M4 6h16v12H4zM4 6v12M20 6v12",
  fill: "M10 3l8 8-7.500 7.500-8-8zM10 3v6M20 14s2 2.500 2 4a2 2 0 01-4 0c0-1.500 2-4 2-4z",
  erase: "M14 4l6 6-9 9H7l-4-4zM9 9l6 6M11 19h10",
  pick: "M14 4l1-1a2.800 2.800 0 016 0 2.800 2.800 0 010 4l-1 2-5-5zM15.500 7.500L6 17l-3 4 4-3 9.500-9.500",
  lay: "M3 18h6a3 3 0 003-3V9a3 3 0 013-3h6M3 15v6M21 3v6",
  paste: "M8 4h8v3H8zM8 5H5v16h14V5h-3M9 12h6M9 16h6",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  copy: "M8 8h12v12H8zM16 8V4H4v12h4",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z",
  eyeOff: "M3 3l18 18M10 5.200A10 10 0 0112 5c6 0 10 7 10 7a17 17 0 01-3.500 4M6 7a17 17 0 00-4 5s4 7 10 7a10 10 0 004-.8",
  dim: "M12 4a8 8 0 100 16 8 8 0 000-16zM12 4v16",
  pin: "M9 3h6l-1 7 4 4H6l4-4zM12 14v7",
  reset: "M4 5v5h5M4.500 10A8 8 0 1112 20",
  search: "M10.500 4a6.500 6.500 0 100 13 6.500 6.500 0 000-13zM15.500 15.500L21 21",
  turnRight: "M20 5v5h-5M19.500 10A8 8 0 1012 20",
  turnLeft: "M4 5v5h5M4.500 10A8 8 0 1112 20",
  across: "M12 3v18M9 7L3 17h6zM15 7l6 10h-6z",
  right: "M9 5l7 7-7 7",
  check: "M4 12l5 5L20 6",
};
export function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", ICONS[name] ?? "");
  svg.append(p);
  return svg;
}

export function iconButton(name: string, label: string, onclick: (e: MouseEvent) => void, extra: Props = {}): HTMLButtonElement {
  return h("button", { type: "button", "aria-label": label, title: label, onclick, ...extra, class: `icon-button ${(extra.class as string) ?? ""}` }, icon(name) as unknown as Node);
}

/** One of a few choices, as buttons side by side */
export function segments<T extends string>(label: string, options: [T, string][], value: T, set: (v: T) => void): HTMLElement {
  return h("div", { class: "segments", role: "group", "aria-label": label }, options.map(([v, text]) => h("button", { type: "button", "aria-pressed": String(v === value), onclick: () => set(v) }, text)));
}

/** A dialog that gives its answer, or null when it's closed without one */
export function dialog<T>(title: string, build: (done: (v: T | null) => void) => Child, wide = false): Promise<T | null> {
  return new Promise((resolve) => {
    const el = h("dialog", { class: wide ? "wide" : "", "aria-label": title });
    let answer: T | null = null;
    const done = (v: T | null) => {
      answer = v;
      el.close();
    };
    add(el, [h("header", null, h("h2", null, title), iconButton("close", "Close", () => done(null))), build(done)]);
    el.addEventListener("close", () => {
      el.remove();
      resolve(answer);
    });
    el.addEventListener("mousedown", (e) => {
      if (e.target === el) done(null);
    });
    // Closing gives the focus back to the button that opened this. The Enter that closed it mustn't press that too
    el.addEventListener("keydown", (e) => {
      if (!el.open) e.preventDefault();
    });
    document.body.append(el);
    el.showModal();
    ((el.querySelector("[autofocus]") ?? el.querySelector("input, footer button")) as HTMLElement | null)?.focus();
  });
}

export function ask(title: string, text: string, actions: { label: string; value: string; primary?: boolean; danger?: boolean }[]): Promise<string | null> {
  return dialog<string>(title, (done) => [h("p", { class: "dialog-text" }, text), h("footer", null, actions.map((a) => h("button", { type: "button", class: a.primary ? "primary" : a.danger ? "danger" : "", autofocus: a.primary, onclick: () => done(a.value) }, a.label)))]);
}

export function menuAt(x: number, y: number, items: ({ label: string; icon?: Node; keys?: string; run: () => void; disabled?: boolean; checked?: boolean } | null)[]) {
  closeMenu();
  const el = h(
    "div",
    { class: "menu", role: "menu" },
    items.map((i) =>
      i
        ? h(
            "button",
            {
              type: "button",
              role: i.checked === undefined ? "menuitem" : "menuitemcheckbox",
              "aria-checked": i.checked === undefined ? undefined : String(i.checked),
              disabled: i.disabled,
              onclick: () => {
                closeMenu();
                i.run();
              },
            },
            h("span", { class: "menu-icon" }, i.icon ?? (i.checked ? (icon("check") as unknown as Node) : null)),
            h("span", { class: "menu-label" }, i.label),
            i.keys ? h("kbd", null, i.keys) : null,
          )
        : h("hr"),
    ),
  );
  document.body.append(el);
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  el.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  el.addEventListener("keydown", (e) => {
    const all = [...el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") all[(at + 1) % all.length]?.focus();
    else if (e.key === "ArrowUp") all[(at - 1 + all.length) % all.length]?.focus();
    else if (e.key === "Escape") closeMenu();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  menu = el;
}
let menu: HTMLElement | null = null;
export function closeMenu() {
  menu?.remove();
  menu = null;
}
addEventListener("pointerdown", (e) => {
  if (menu && !menu.contains(e.target as Node)) closeMenu();
}, true);
addEventListener("blur", closeMenu);
