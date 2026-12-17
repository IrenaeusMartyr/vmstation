// The stat panel (top right). tabs for Status, OOC, IC, Ghost, Admin etc. Click verbs to run them
import type { StatTab } from "@vmstation/shared";
import { h, clear } from "../ui/dom";
import { net } from "./net";
import { isAltClick } from "./alt_click";
import { iconImg } from "./icons";

class StatPanel {
  tabsEl!: HTMLElement;
  body!: HTMLElement;
  tabs: StatTab[] = [];
  current = "Status";
  private lastFocus: number | undefined;

  mount(root: HTMLElement) {
    this.tabsEl = h("div", { class: "stat-tabs" });
    this.body = h("div", { class: "stat-body" });
    root.append(this.tabsEl, this.body);
  }

  set(tabs: StatTab[]) {
    // A tab that asks for focus gets it every time its focus number changes (each alt click on a turf)
    const fresh = tabs.find((t) => t.focus !== undefined && t.focus !== this.lastFocus);
    if (fresh) {
      this.current = fresh.name;
      this.lastFocus = fresh.focus;
    }
    this.tabs = tabs;
    if (!tabs.some((t) => t.name === this.current)) this.current = tabs[0]?.name ?? "Status";
    this.render();
  }

  render() {
    clear(this.tabsEl);
    for (const t of this.tabs) {
      this.tabsEl.append(h("button", { class: t.name === this.current ? "selected" : "", onclick: () => { this.current = t.name; this.render(); } }, t.name));
    }
    clear(this.body);
    const tab = this.tabs.find((t) => t.name === this.current);
    if (!tab) return;
    if (tab.lines.length) {
      const table = h("table");
      tab.lines.forEach(([k, v], i) => {
        // statclick lines: the value is a link
        const click = tab.clicks?.[i];
        const value = click ? h("a", { onclick: () => net.ui(click.ui, click.act, click.params ?? {}) }, v) : v;
        table.append(h("tr", null, h("td", null, k), h("td", null, value)));
      });
      this.body.append(table);
    }
    if (tab.atoms?.length) {
      const list = h("div", { class: "stat-atoms" });
      for (const a of tab.atoms) {
        const row = h("div", { class: "stat-atom" }, iconImg(a.icon, a.state, { size: 32 }), h("span", null, a.name));
        // Clicking an entry clicks the thing itself, modifiers and all
        row.addEventListener("mousedown", (e) => {
          e.preventDefault();
          const button = e.button === 2 ? "right" : e.button === 1 ? "middle" : "left";
          net.send("click", { id: a.id, button, shift: e.shiftKey, ctrl: e.ctrlKey, alt: isAltClick(e), px: 16, py: 16 });
        });
        row.addEventListener("contextmenu", (e) => e.preventDefault());
        list.append(row);
      }
      this.body.append(list);
    }
    if (tab.verbs?.length) {
      const grid = h("div", { class: "stat-verbs" });
      for (const v of tab.verbs) grid.append(h("a", { onclick: () => net.verb(v.name) }, v.label));
      this.body.append(grid);
    }
  }
}

export const stat = new StatPanel();
