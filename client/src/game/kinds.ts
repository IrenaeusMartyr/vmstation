// window renderers for normal player stuff. admin ones live in admin_kinds.ts
import { h, clear } from "../ui/dom";
import { registerWindow, type WinCtx } from "./windows";
import { iconImg } from "./icons";
import { net } from "./net";
import { C2S } from "@vmstation/shared";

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

// ---- stacks (metal sheet crafting) ----
registerWindow("stack", (c) => {
  c.body.append(h("div", null, `Amount left: ${c.data.amount}`));
  (c.data.recipes as { title: string; cost: number }[]).forEach((r, i) => {
    c.body.append(h("div", { class: "row" }, h("button", { disabled: r.cost > c.data.amount, onclick: () => c.act("build", { index: i }) }, r.title), h("span", { class: "dim" }, `(${r.cost} sheet${r.cost === 1 ? "" : "s"})`)));
  });
});

// ---- pda ----
registerWindow("pda", (c) => {
  const d = c.data;
  const tab = (c.state.tab ??= "home");
  const tabs = h("div", { class: "row" }, ...["home", "programs", "messenger", "notes"].map((t) => h("button", { class: t === tab ? "selected" : "", onclick: () => { c.state.tab = t; rerender(c); } }, t)));
  c.body.append(h("div", { class: "section" }, h("b", null, `${d.owner ?? "Unknown"}`), ` - ${d.job ?? ""}`, h("div", { class: "dim" }, d.time ? `Station time: ${d.time}` : ""), d.id ? h("div", null, `ID: ${d.id.name} (${d.id.assignment})`, " ", h("button", { onclick: () => c.act("eject") }, "Eject")) : h("div", { class: "dim" }, "No ID inserted")), tabs);
  if (tab === "home") {
    c.body.append(h("div", { class: "row" }, h("button", { onclick: () => c.act("silent") }, d.silent ? "Ringer: off" : "Ringer: on"), h("input", { "data-key": "tone", value: d.ringtone, style: "width:80px" }), h("button", { onclick: () => c.act("ringtone", { text: (c.body.querySelector("[data-key=tone]") as HTMLInputElement).value }) }, "Set ringtone")));
    c.body.append(h("div", { class: "row" }, d.cart ? h("span", null, `Cartridge: ${d.cart.name} `, h("button", { onclick: () => c.act("ejectcart") }, "Eject")) : h("span", { class: "dim" }, "No cartridge inserted")));
  } else if (tab === "programs") {
    // cartridge programs. the server sends pre-escaped rows, we just lay them out
    const sc = d.screen as { title: string; rows: { text?: string; buttons?: { label: string; act: string; params?: Record<string, unknown>; on?: boolean }[]; input?: { key: string; placeholder: string } }[] } | null;
    if (sc) {
      const box = h("div", { class: "section" }, h("div", { class: "row" }, h("button", { onclick: () => c.act("prog", { id: "" }) }, "Main Menu")), h("h3", null, sc.title));
      for (const r of sc.rows) {
        const row = h("div", { class: "row", style: "margin:3px 0" });
        if (r.text) row.append(h("span", { html: r.text }));
        if (r.input) row.append(h("input", { "data-key": `pi_${r.input.key}`, placeholder: r.input.placeholder, style: "width:180px" }));
        for (const b of r.buttons ?? []) row.append(h("button", { class: b.on ? "selected" : "", onclick: () => {
          const params: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(b.params ?? {})) params[k] = typeof v === "string" && v.startsWith("$") ? (c.body.querySelector(`[data-key=pi_${v.slice(1)}]`) as HTMLInputElement | null)?.value ?? "" : v;
          c.act(b.act, params);
        } }, b.label));
        box.append(row);
      }
      c.body.append(box);
    } else {
      const secs = new Map<string, { id: string; label: string }[]>();
      for (const p of d.programs as { id: string; label: string; section: string }[]) (secs.get(p.section) ?? secs.set(p.section, []).get(p.section)!).push(p);
      for (const [name, progs] of secs) c.body.append(h("div", { class: "section" }, h("h3", null, name), ...progs.map((p) => h("div", null, h("a", { href: "#", onclick: (ev: Event) => { ev.preventDefault(); c.act("prog", { id: p.id }); } }, p.label)))));
    }
  } else if (tab === "messenger") {
    const input = h("input", { "data-key": "msg", placeholder: "message...", style: "width:100%", value: c.state.msg ?? "" }) as HTMLInputElement;
    input.addEventListener("input", () => (c.state.msg = input.value));
    c.body.append(input, h("div", { class: "section" }, h("h3", null, "Contacts"), ...(d.contacts as { ref: number; name: string }[]).map((p) => h("div", null, h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); if (!input.value.trim()) return; c.act("send", { ref: p.ref, text: input.value }); c.state.msg = ""; } }, p.name)))));
    c.body.append(h("div", { class: "section" }, h("h3", null, "Messages"), ...(d.messages as { from: string; text: string; time: string }[]).map((m) => h("div", null, h("span", { class: "dim" }, `[${m.time}] `), h("b", null, m.from), ": ", m.text))));
  } else {
    const ta = h("textarea", { "data-key": "note", style: "width:100%; height:200px" }) as HTMLTextAreaElement;
    ta.value = c.state.note ?? d.note;
    ta.addEventListener("input", () => (c.state.note = ta.value));
    c.body.append(ta, h("button", { onclick: () => c.act("note", { text: ta.value }) }, "Save"));
  }
});

function rerender(c: WinCtx) {
  // local re-render trick: the window manager re-renders on update, so fake one
  const ev = new CustomEvent("win-rerender", { detail: c.id });
  window.dispatchEvent(ev);
}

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

// ---- character setup ----
registerWindow("prefs", (c) => {
  const d = c.data;
  const p = d.prefs;
  const send = (patch: Record<string, unknown>) => net.send(C2S.prefs, patch);
  const tab = (c.state.tab ??= "character");
  const tabs = h("div", { class: "row" }, ...["character", "occupation", "antagonists", "quirks", "game", "keybinds"].map((t) => h("button", { class: t === tab ? "selected" : "", onclick: () => { c.state.tab = t; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, t)));
  c.body.append(tabs);
  const select = (key: string, options: string[], value: string) => {
    const s = h("select", { onchange: (e: Event) => send({ [key]: (e.target as HTMLSelectElement).value }) }, ...options.map((o) => h("option", { value: o, selected: o === value }, o)));
    return s;
  };
  const color = (key: string, value: string) => h("input", { type: "color", value, onchange: (e: Event) => send({ [key]: (e.target as HTMLInputElement).value }) });
  if (tab === "character") {
    // the preview doll, all four directions, dressed for your top job
    if (d.preview) {
      const pv = d.preview as { job: string; icon: string; state: string; overlays: { icon: string; state: string; color?: string }[] };
      c.body.append(h("div", { class: "section preview-doll" },
        ...[2, 1, 4, 8].map((dir) => iconImg(pv.icon, pv.state, { dir, size: 64, overlays: pv.overlays })),
        h("div", { class: "dim" }, `as ${pv.job}`),
      ));
    }
    const name = h("input", { "data-key": "name", value: p.realName, maxlength: "42" }) as HTMLInputElement;
    c.body.append(h("div", { class: "section" },
      h("h3", null, "Identity"),
      h("div", { class: "row" }, "Name: ", name, h("button", { onclick: () => send({ realName: name.value }) }, "Set"), h("label", null, h("input", { type: "checkbox", checked: p.randomName, onchange: (e: Event) => send({ randomName: (e.target as HTMLInputElement).checked }) }), " always random")),
      h("div", { class: "row" }, "Gender: ", select("gender", ["male", "female", "plural"], p.gender), " Age: ", h("input", { type: "number", min: "17", max: "85", value: p.age, style: "width:60px", onchange: (e: Event) => send({ age: Number((e.target as HTMLInputElement).value) }) })),
      h("div", { class: "row" }, "Species: ", h("select", { onchange: (e: Event) => send({ species: (e.target as HTMLSelectElement).value }) }, ...d.species.map((s: any) => h("option", { value: s.id, selected: s.id === p.species }, s.name)))),
      h("div", { class: "dim" }, d.species.find((s: any) => s.id === p.species)?.blurb ?? ""),
    ), h("div", { class: "section" },
      h("h3", null, "Body"),
      h("div", { class: "row" }, "Skin tone: ", select("skinTone", d.skinTones, p.skinTone)),
      h("div", { class: "row" }, "Hair: ", select("hairStyle", d.hair, p.hairStyle), color("hairColor", p.hairColor)),
      h("div", { class: "row" }, "Facial hair: ", select("facialHairStyle", d.facialHair, p.facialHairStyle), color("facialHairColor", p.facialHairColor)),
      h("div", { class: "row" }, "Eyes: ", color("eyeColor", p.eyeColor)),
      h("div", { class: "row" }, "Underwear: ", select("underwear", d.underwear, p.underwear)),
      h("div", { class: "row" }, "Undershirt: ", select("undershirt", d.undershirt, p.undershirt)),
      h("div", { class: "row" }, "Socks: ", select("socks", d.socks, p.socks)),
      h("div", { class: "row" }, "Backpack: ", select("backpack", d.backpacks, p.backpack)),
    ), p.species === "lizard" ? h("div", { class: "section" },
      h("h3", null, "Lizard features"),
      h("div", { class: "row" }, "Body colour: ", color("mutantColor", p.mutantColor ?? "#66cc66")),
      ...Object.entries(d.lizard as Record<string, string[]>).map(([part, opts]) => h("div", { class: "row" }, `${part}: `, h("select", { onchange: (e: Event) => send({ features: { ...(p.features ?? {}), [part]: (e.target as HTMLSelectElement).value } }) }, ...opts.map((o) => h("option", { value: o, selected: (p.features ?? {})[part] === o }, o))))),
    ) : "");
  } else if (tab === "occupation") {
    const levels = ["never", "low", "medium", "high"];
    const t = h("table");
    let dept = "";
    for (const j of d.jobs) {
      if (j.department !== dept) {
        dept = j.department;
        t.append(h("tr", null, h("th", { colspan: "2" }, dept)));
      }
      const cur = p.jobPrefs[j.title] ?? "never";
      t.append(h("tr", { style: `background:${j.color}22` },
        h("td", null, j.title),
        h("td", null, j.ban ? h("span", { class: "bad" }, j.ban) : h("a", { href: "#", onclick: (e: Event) => {
          e.preventDefault();
          const next = levels[(levels.indexOf(cur) + 1) % 4];
          const jp = { ...p.jobPrefs };
          if (next === "never") delete jp[j.title];
          else {
            if (next === "high") for (const k of Object.keys(jp)) if (jp[k] === "high") jp[k] = "medium";
            jp[j.title] = next;
          }
          send({ jobPrefs: jp });
        } }, cur.toUpperCase())),
      ));
    }
    c.body.append(h("div", { class: "row" }, h("label", null, h("input", { type: "checkbox", checked: p.joinAsAssistant, onchange: (e: Event) => send({ joinAsAssistant: (e.target as HTMLInputElement).checked }) }), " Be an Assistant if preferences unavailable")), t);
  } else if (tab === "antagonists") {
    for (const r of d.antagRoles) {
      const on = p.beSpecial.includes(r);
      c.body.append(h("div", { class: "row" }, h("button", { class: on ? "selected" : "", onclick: () => send({ beSpecial: on ? p.beSpecial.filter((x: string) => x !== r) : [...p.beSpecial, r] }) }, on ? "Yes" : "No"), r));
    }
  } else if (tab === "quirks") {
    c.body.append(h("div", { class: "dim" }, "Quirks show up in your medical record."));
    for (const q of d.quirks) {
      const on = p.quirks.includes(q);
      c.body.append(h("div", { class: "row" }, h("button", { class: on ? "selected" : "", onclick: () => send({ quirks: on ? p.quirks.filter((x: string) => x !== q) : [...p.quirks, q] }) }, on ? "Yes" : "No"), q));
    }
  } else if (tab === "game") {
    c.body.append(h("div", { class: "section" },
      h("h3", null, "Game"),
      h("div", { class: "row" }, "OOC colour: ", color("ooccolor", p.ooccolor)),
      h("div", { class: "row" }, "AI core display: ", select("aiCore", ["ai", "claude", "chatgpt", "gemini", "grok"], p.aiCore)),
      h("div", { class: "row" }, "Ghost form: ", select("ghostForm", d.ghostForms, p.ghostForm)),
    ));
  } else if (tab === "keybinds") {
    // issue #9: keybinds live right in the preferences now
    window.dispatchEvent(new CustomEvent("render-keybinds", { detail: c.body }));
  }
});

void clear;

// ---- syndicate uplink ----
registerWindow("uplink", (c) => {
  const d = c.data;
  const cats = [...new Set((d.items as any[]).map((i) => i.category))];
  const cur = (c.state.cat ??= cats[0]);
  c.body.append(
    h("div", { class: "row" }, h("b", { class: "bad" }, `Telecrystals: ${d.tc}`)),
    h("div", { class: "row" }, ...cats.map((k) => h("button", { class: k === cur ? "selected" : "", onclick: () => { c.state.cat = k; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, k))),
    ...(d.items as any[]).filter((i) => i.category === cur).map((i) => h("div", { class: "section" },
      h("div", { class: "row" }, h("b", null, i.name), h("button", { disabled: i.cost > d.tc, onclick: () => c.act("buy", { path: i.path }) }, `${i.cost} TC`)),
      h("div", { class: "dim" }, i.desc))),
  );
});

registerWindow("lingevo", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "row" }, h("b", null, `Genetic points: ${d.points}`)),
    ...d.powers.map((p: any) => h("div", { class: "section" }, h("div", { class: "row" }, h("b", null, p.name), p.owned ? h("span", { class: "good" }, "Evolved") : h("button", { disabled: p.cost > d.points, onclick: () => c.act("buy", { id: p.id }) }, `Evolve (${p.cost})`)), h("div", { class: "dim" }, p.desc))));
});

registerWindow("spellbook", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "row" }, h("b", null, `Spell points: ${d.points}`)),
    ...d.spells.map((s: any) => h("div", { class: "section" }, h("div", { class: "row" }, h("b", null, s.name), h("span", { class: "dim" }, `cooldown ${s.cooldown}s`), s.owned ? h("span", { class: "good" }, "Learned") : h("button", { disabled: s.cost > d.points, onclick: () => c.act("learn", { id: s.id }) }, `Learn (${s.cost})`)), h("div", { class: "dim" }, s.desc))));
});

registerWindow("gangtool", (c) => {
  const d = c.data;
  c.body.append(
    h("div", { class: "section" }, h("h3", null, `${d.gang} Gang`), h("div", null, `Influence: ${d.influence}`), h("div", null, `Members: ${d.members}`), h("div", { class: "dim" }, `Territories: ${d.territories.join(", ") || "none"}`)),
    ...d.shop.map((s: any) => h("div", { class: "row" }, h("button", { disabled: s.cost > d.influence, onclick: () => c.act("buy", { id: s.id }) }, `${s.name} (${s.cost})`))),
  );
});

registerWindow("crafting", (c) => {
  const d = c.data;
  const cats = [...new Set((d.recipes as any[]).map((r) => r.category))];
  const cur = (c.state.cat ??= cats[0]);
  const onlyCan = !!c.state.onlyCan;
  c.body.append(
    h("div", { class: "row" }, h("label", null, h("input", { type: "checkbox", checked: onlyCan, onchange: (e: Event) => { c.state.onlyCan = (e.target as HTMLInputElement).checked; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }), " only show what I can make"), h("button", { onclick: () => c.act("refresh") }, "Refresh")),
    h("div", { class: "row" }, h("select", { onchange: (e: Event) => { c.state.cat = (e.target as HTMLSelectElement).value; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, ...cats.map((k) => h("option", { value: k, selected: k === cur }, k)))),
    ...(d.recipes as any[]).filter((r) => r.category === cur && (!onlyCan || r.can)).map((r) => h("div", { class: "row" }, h("button", { disabled: !r.can, onclick: () => c.act("craft", { id: r.id }) }, "Craft"), h("b", null, r.name), h("span", { class: "dim" }, r.reqs))),
  );
});
