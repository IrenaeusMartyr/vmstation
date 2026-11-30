// the stat panel (top right). tabs for Status, OOC, IC, Ghost, Admin etc. click verbs to run them
import type { StatTab } from "@vmstation/shared";
import { h, clear } from "../ui/dom";
import { net } from "./net";

class StatPanel {
  tabsEl!: HTMLElement;
  body!: HTMLElement;
  tabs: StatTab[] = [];
  current = "Status";

  mount(root: HTMLElement) {
    this.tabsEl = h("div", { class: "stat-tabs" });
    this.body = h("div", { class: "stat-body" });
    root.append(this.tabsEl, this.body);
  }

  set(tabs: StatTab[]) {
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
      for (const [k, v] of tab.lines) table.append(h("tr", null, h("td", null, k), h("td", null, v)));
      this.body.append(table);
    }
    if (tab.verbs?.length) {
      const grid = h("div", { class: "stat-verbs" });
      for (const v of tab.verbs) grid.append(h("a", { onclick: () => net.verb(v.name) }, v.label));
      this.body.append(grid);
    }
  }
}

export const stat = new StatPanel();
