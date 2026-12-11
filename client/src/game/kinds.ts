// window renderers for normal player stuff. Admin ones live in admin_kinds.ts
import { h } from "../ui/dom";
import { registerWindow, type WinCtx } from "./windows";
import { iconImg } from "./icons";
import { net } from "./net";
import { C2S, JoblessRole } from "@vmstation/shared";

// ---- storage (backpacks, boxes) ----
registerWindow("storage", (c) => {
  const grid = h("div", { class: "grid" });
  for (const it of c.data.items as { id: number; name: string; icon: string; state: string; overlays?: any[] }[]) {
    const cell = h("div", { class: "itemcell", title: it.name }, iconImg(it.icon, it.state, { overlays: it.overlays }), h("div", null, it.name));
    cell.addEventListener("click", (e) => c.act(e.shiftKey ? "examine" : "take", { id: it.id }));
    cell.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      c.act("use", { id: it.id });
    });
    grid.append(cell);
  }
  for (let i = c.data.items.length; i < c.data.slots; i++) grid.append(h("div", { class: "itemcell", style: "opacity:.3; min-height:50px" }));
  c.body.append(h("div", { class: "dim" }, "Click to take out, shift-click to examine. Click with an item in hand to use it on something inside."), grid);
});

// ---- airlock wires (hacking!) ----
registerWindow("airlock_wires", (c) => {
  const t = h("table");
  for (const w of c.data.wires as { color: string; cut: boolean; signaler?: boolean }[]) {
    t.append(h("tr", null,
      h("td", { style: `color:${w.color}; font-weight:bold` }, w.color),
      h("td", null, w.cut ? h("span", { class: "bad" }, "cut") : ""),
      h("td", null, h("button", { onclick: () => c.act("cut", { color: w.color }) }, w.cut ? "Mend" : "Cut"), " ", h("button", { onclick: () => c.act("pulse", { color: w.color }) }, "Pulse"), " ", h("button", { onclick: () => c.act("attach", { color: w.color }) }, w.signaler ? "Detach" : "Attach")),
    ));
  }
  c.body.append(h("div", { class: "section" }, h("h3", null, "Wires"), t), h("div", { class: "section" }, ...(c.data.status as string[]).map((s) => h("div", null, s))));
});

// ---- stacks: stack.dm's ui_interact(), the amount left and the recipe list (or a submenu of it) ----
type StackEntry =
  | { separator: true }
  | { sublist: number; title: string }
  | { make: number; title: string; canBuild: boolean; multipliers: { n: number; label: string }[] };
registerWindow("stack", (c) => {
  const sublist = c.data.sublist as number | null;
  const link = (label: string, params: Record<string, unknown>, action = "make") =>
    h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.act(action, params); } }, label);
  const body = h("div", null, `Amount Left: ${c.data.amount}`, h("br"));
  const entries = c.data.entries as StackEntry[];
  entries.forEach((E, i) => {
    if ("separator" in E) return void body.append(h("hr"));
    if (i > 0 && !("separator" in entries[i - 1])) body.append(h("br"));
    if ("sublist" in E) return void body.append(link(E.title, { sublist: E.sublist }, "sublist"));
    if (!E.canBuild) return void body.append(E.title);
    body.append(link(E.title, { sublist, make: E.make, multiplier: 1 }), "  ");
    if (E.multipliers.length) {
      body.append(" |");
      // The original's multiple links leave out the submenu, so they pick from the top level list
      for (const m of E.multipliers) body.append(" ", link(m.label, { make: E.make, multiplier: m.n }));
    }
  });
  c.body.append(body);
});

// ---- polls ----
registerWindow("polls", (c) => {
  const d = c.data;
  if (!d.polls.length) c.body.append(h("div", { class: "dim" }, "No polls running right now."));
  for (const p of d.polls) {
    const can = d.myMinutes >= p.minimumMinutes;
    const total = Object.values(p.results as Record<string, number>).reduce((a: number, b) => a + (b as number), 0) || 1;
    c.body.append(h("div", { class: "section" },
      h("h3", null, p.question),
      h("div", { class: "dim" }, `Ends ${new Date(p.endsAt).toLocaleString()}. Needs ${Math.round(p.minimumMinutes / 60)}h playtime to vote.`),
      ...p.options.map((o: { id: number; text: string }) => h("div", { class: "row" },
        h("button", { class: p.myVote === o.id ? "selected" : "", disabled: !can, onclick: () => c.act("vote", { poll: p.id, option: o.id }) }, o.text),
        h("span", { class: "dim" }, `${Math.round(((p.results[o.id] ?? 0) / total) * 100)}%`),
      )),
      can ? null : h("div", { class: "bad" }, `You need ${Math.ceil((p.minimumMinutes - d.myMinutes) / 60)} more hours to vote.`),
    ));
  }
});

// ---- syndicate uplink ----
interface UplinkEntry {
  name: string;
  cost: number;
  desc: string;
}

registerWindow("uplink", (c) => {
  const d = c.data as { telecrystals: number; lockable: boolean; categories: { name: string; items: UplinkEntry[] | null }[] };
  const selected = d.categories.find((category) => category.items !== null);
  c.body.append(
    h("div", { class: "row" },
      h("b", { class: "bad" }, `Telecrystals: ${d.telecrystals}`), " ",
      d.lockable ? h("button", { onclick: () => c.act("lock") }, "Lock") : ""),
    h("div", { class: "row" }, ...d.categories.map((category) => h("button", { class: category === selected ? "selected" : "", onclick: () => c.act("select", { category: category.name }) }, category.name))),
    ...(selected?.items ?? []).map((entry) => h("div", { class: "section" },
      h("div", { class: "row" }, h("b", null, entry.name), h("button", { disabled: entry.cost > d.telecrystals, onclick: () => c.act("buy", { item: entry.name }) }, `${entry.cost} TC`)),
      h("div", { class: "dim" }, entry.desc))),
  );
});

// ---- the changeling's cellular emporium (tgui "CellularEmporium") ----
interface EmporiumAbility {
  name: string;
  desc: string;
  helptext: string;
  owned: boolean;
  dna_cost: number;
  can_purchase: boolean;
}

registerWindow("cellular_emporium", (c) => {
  const d = c.data;
  const search = String(c.state.search ?? "").toLowerCase();
  const abilities = (d.abilities as EmporiumAbility[]).filter((a) => !search || a.name.toLowerCase().includes(search) || a.desc.toLowerCase().includes(search));
  c.body.append(
    h("div", { class: "row" },
      h("b", null, `Genetic Points: ${d.genetic_points_remaining}`), " ",
      h("button", { disabled: !d.can_readapt, onclick: () => c.act("readapt") }, "Readapt"),
      h("input", { type: "text", placeholder: "Search abilities", value: c.state.search ?? "", onchange: (e: Event) => { c.state.search = (e.target as HTMLInputElement).value; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } })),
    h("div", { class: "dim" }, `Absorbed DNA: ${d.absorbed_dna_count}`),
    ...abilities.map((a) => h("div", { class: "section" },
      h("div", { class: "row" },
        h("b", null, a.name), " ",
        a.owned
          ? h("span", { class: "good" }, "Evolved")
          : h("button", { disabled: !a.can_purchase, onclick: () => c.act("evolve", { name: a.name }) }, `Evolve (${a.dna_cost})`)),
      h("div", null, a.desc),
      h("div", { class: "dim" }, a.helptext))),
  );
});

registerWindow("gangtool", (c) => {
  const d = c.data;
  c.body.append(
    h("div", { class: "section" }, h("h3", null, `${d.gang} Gang`), h("div", null, `Influence: ${d.influence}`), h("div", null, `Members: ${d.members}`), h("div", { class: "dim" }, `Territories: ${d.territories.join(", ") || "none"}`)),
    ...d.shop.map((s: any) => h("div", { class: "row" }, h("button", { disabled: s.cost > d.influence, onclick: () => c.act("buy", { id: s.id }) }, `${s.name} (${s.cost})`))),
  );
});

// The personal crafting menu (tgui personal_crafting.ract): the category and subcategory arrows, the craftable-only
// and compact toggles, the filter (not in compact mode), and each recipe's requirements, catalysts and tools
registerWindow("personal_crafting", (c) => {
  const d = c.data;
  const tooltip = (r: any) => `${r.req_text ? `REQUIREMENTS: ${r.req_text} ` : ""}${r.catalyst_text ? `CATALYSTS: ${r.catalyst_text} ` : ""}${r.tool_text ? `TOOLS: ${r.tool_text}` : ""}`;
  const title = `${d.category}${d.subcategory ? ` : ${d.subcategory} ` : ""}`;
  if (d.busy) {
    c.body.append(h("div", { class: "section" }, h("h3", null, title), h("div", null, "Crafting...")));
    return;
  }
  const filter = String(c.state.filter ?? "").toLowerCase();
  const nav = h("div", { class: "section" }, h("h3", null, title),
    h("div", { class: "row" },
      h("button", { onclick: () => c.act("backwardCat") }, `\u25C0 ${d.prev_cat}`),
      h("button", { onclick: () => c.act("forwardCat") }, `\u25B6 ${d.next_cat}`),
      h("button", { onclick: () => c.act("toggle_recipes") }, d.display_craftable_only ? "Showing Craftable Recipes" : "Showing All Recipes"),
      h("button", { class: d.display_compact ? "selected" : "", onclick: () => c.act("toggle_compact") }, "Compact")),
    d.subcategory ? h("div", { class: "row" },
      h("button", { onclick: () => c.act("backwardSubCat") }, `\u25C0 ${d.prev_subcat}`),
      h("button", { onclick: () => c.act("forwardSubCat") }, `\u25B6 ${d.next_subcat}`)) : h("span"));
  if (!d.display_compact) {
    const input = h("input", { type: "text", placeholder: "Filter..", value: c.state.filter ?? "" }) as HTMLInputElement;
    input.addEventListener("change", () => { c.state.filter = input.value; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); });
    nav.append(input);
  }
  const shown = (r: any) => !filter || String(r.name).toLowerCase().includes(filter);
  const recipes: [any, boolean][] = [...(d.can_craft as any[]).map((r): [any, boolean] => [r, true]), ...(d.display_craftable_only ? [] : (d.cant_craft as any[]).map((r): [any, boolean] => [r, false]))];
  if (d.display_compact) {
    c.body.append(nav, h("div", { class: "section" }, ...recipes.map(([r, can]) => h("div", { class: "row" },
      h("span", { class: "label" }, r.name),
      h("button", { title: tooltip(r), disabled: !can, onclick: () => can && c.act("make", { recipe: r.ref }) }, "Craft")))));
    return;
  }
  c.body.append(nav, ...recipes.filter(([r]) => shown(r)).map(([r, can]) => h("div", { class: "section" }, h("h3", null, r.name),
    r.req_text ? h("div", { class: "row" }, h("span", { class: "label" }, "Requirements"), r.req_text) : h("span"),
    r.catalyst_text ? h("div", { class: "row" }, h("span", { class: "label" }, "Catalysts"), r.catalyst_text) : h("span"),
    r.tool_text ? h("div", { class: "row" }, h("span", { class: "label" }, "Tools"), r.tool_text) : h("span"),
    can ? h("div", { class: "row" }, h("button", { onclick: () => c.act("make", { recipe: r.ref }) }, "Craft")) : h("span"))));
});

// ---- the clockwork slab (clockcult tgui "clockwork_slab"): scripture by tier, quickbinds, and the Recollection ----
registerWindow("clockwork_slab", (c) => {
  const d = c.data;
  const act = (action: string, params: Record<string, unknown> = {}) => c.act(action, { slab: d.slab, ...params });
  const html = (s: string) => {
    const el = h("span");
    el.innerHTML = s;
    return el;
  };
  const top = h("div", { class: "row" },
    html(d.power),
    h("button", { onclick: () => act("toggle") }, d.recollection ? "Scripture" : "Recollection"));
  if (d.recollection) {
    c.body.append(top,
      h("div", { class: "row" }, ...(d.categories as { name: string; desc: string }[]).map((k) => h("button", { title: k.desc, onclick: () => act("rec_category", { category: k.name }) }, k.name))),
      h("div", null, html(d.recText)), h("div", null, html(d.recSection)), h("div", null, html(d.recBinds)));
    return;
  }
  const tiers = h("div", { class: "row" }, ...(d.tiers as string[]).map((t) => h("button", { class: t === d.selected ? "selected" : "", onclick: () => act("select", { category: t }) }, t)));
  const rows = (d.scripture as any[]).map((s) => h("div", { class: "section" },
    h("div", { class: "row" },
      h("span", { title: s.tip }, html(s.name)),
      html(s.descname),
      h("button", { title: s.tip, onclick: () => act("recite", { category: s.type }) }, `Recite ${s.required}`),
      s.quickbind ? h("button", { onclick: () => act("bind", { category: s.type }) }, s.bound ? h("span", null, "Unbind ", html(s.bound)) : "Quickbind") : h("span"),
      s.invokers ? html(s.invokers) : h("span")),
    h("div", { class: "dim" }, s.tip)));
  c.body.append(top, tiers, h("div", null, html(d.tierInfo)), h("div", null, html(d.scriptureColors)), ...rows);
});
