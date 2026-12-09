// window renderers for normal player stuff. Admin ones live in admin_kinds.ts
import { h, clear } from "../ui/dom";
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

// ---- pda ----
// the PDA, laid out like the original PDA.dm browse() page: olive background, monospace text,
// underlined black links with the pda_icons images
const PDA_ICON: Record<string, string> = {
  honk: "honk", trombone: "honk", manifest: "notes", status: "status", power: "power", medrec: "medical", scan1: "scanner",
  secrec: "cuffs", supply: "crate", bots: "medbot", custodial: "bucket", signaler: "signaler", news: "notes", scan3: "reagent",
  scan4: "reagent", scan5: "reagent", door: "rdoor", virus: "boom", atmos: "atmos", light: "flashlight",
};
const PDA_SECTIONS: [string, string][] = [["General", "General Functions"], ["Engineering", "Engineering Functions"], ["Medical", "Medical Functions"], ["Security", "Security Functions"], ["Quartermaster", "Quartermaster Functions:"], ["Utilities", "Utilities"]];
const pdaImg = (name: string) => h("img", { src: `/assets/pda_icons/pda_${name}.png`, class: "pda-img" });

registerWindow("pda", (c) => {
  const d = c.data;
  const mode: string = (c.state.mode ??= "home");
  const go = (m: string) => { c.state.mode = m; rerender(c); };
  const link = (label: Node | string, fn: () => void, icon?: string) => h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); fn(); } }, icon ? pdaImg(icon) : "", label);
  c.body.classList.add("pda");
  const sc = d.screen as { title: string; rows: { text?: string; buttons?: { label: string; act: string; params?: Record<string, unknown>; on?: boolean }[]; input?: { key: string; placeholder: string } }[] } | null;
  const atHome = mode === "home" && !sc;
  // Top bar: Refresh | Eject cartridge | Return
  const bar = h("div", null, link("Refresh", () => c.act("refresh"), "refresh"));
  if (d.cart) bar.append(" | ", link(`Eject ${d.cart.name}`, () => c.act("ejectcart"), "eject"));
  if (!atHome) bar.append(" | ", link("Return", () => (sc ? c.act("prog", { id: "" }) : go(mode === "messages" ? "messenger" : "home")), "menu"));
  c.body.append(bar, h("br"));

  if (sc) {
    c.body.append(h("h4", null, sc.title));
    for (const r of sc.rows) {
      const row = h("div");
      if (r.text) row.append(h("span", { html: r.text }));
      if (r.input) row.append(h("input", { "data-key": `pi_${r.input.key}`, placeholder: r.input.placeholder }));
      for (const btn of r.buttons ?? []) {
        row.append(" ", link(btn.on ? h("b", null, btn.label) : btn.label, () => {
          const params: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(btn.params ?? {})) params[k] = typeof v === "string" && v.startsWith("$") ? (c.body.querySelector(`[data-key=pi_${v.slice(1)}]`) as HTMLInputElement | null)?.value ?? "" : v;
          c.act(btn.act, params);
        }));
      }
      c.body.append(row);
    }
    return;
  }
  if (mode === "home") {
    c.body.append(
      h("h2", null, "PERSONAL DATA ASSISTANT v.1.2"),
      `Owner: ${d.owner ?? "Unknown"}, ${d.job ?? ""}`, h("br"),
      "ID: ", d.id ? link(`${d.id.name}, ${d.id.assignment}`, () => c.act("eject")) : "----------", h("br"), h("br"),
      `${d.time ?? ""}`, h("br"),
      `${new Date().toLocaleString("en-US", { month: "short", day: "2-digit" })} ${new Date().getFullYear() + 540}`, h("br"), h("br"),
    );
    const progs = (d.programs ?? []) as { id: string; label: string; section: string }[];
    for (const [key, heading] of PDA_SECTIONS) {
      const items = progs.filter((p) => p.section === key).map((p) => h("li", null, link(p.label, () => c.act("prog", { id: p.id }), PDA_ICON[p.id] ?? "blank")));
      if (key === "General") items.unshift(h("li", null, link("Notekeeper", () => go("notes"), "notes")), h("li", null, link("Messenger", () => go("messenger"), "mail")));
      if (!items.length) continue;
      c.body.append(h("h4", null, heading), h("ul", null, ...items));
    }
  } else if (mode === "notes") {
    c.body.append(h("h4", null, pdaImg("notes"), " Notekeeper V2.2"));
    if (c.state.editing) {
      const ta = h("textarea", { "data-key": "note", style: "width:100%; height:200px" }) as HTMLTextAreaElement;
      ta.value = c.state.note ?? d.note;
      ta.addEventListener("input", () => (c.state.note = ta.value));
      c.body.append(ta, h("br"), link("Save", () => { c.act("note", { text: ta.value }); c.state.editing = false; rerender(c); }));
    } else {
      c.body.append(link("Edit", () => { c.state.editing = true; rerender(c); }), h("hr"), h("div", { style: "white-space:pre-wrap" }, d.note ?? ""));
    }
  } else if (mode === "messenger") {
    c.body.append(
      h("h4", null, pdaImg("mail"), " SpaceMessenger V3.9.6"),
      link(`Ringer: ${d.silent ? "Off" : "On"}`, () => c.act("silent"), "bell"), " | ",
      link("Set Ringtone", () => { const t = window.prompt("Set your ringtone", d.ringtone ?? ""); if (t !== null) c.act("ringtone", { text: t }); }, "bell"), " | ",
      link("Messages", () => go("messages"), "mail"), h("br"),
      h("h4", null, pdaImg("menu"), " Detected PDAs"),
    );
    const contacts = (d.contacts ?? []) as { ref: number; name: string }[];
    c.body.append(contacts.length
      ? h("ul", null, ...contacts.map((p) => h("li", null, link(p.name, () => { const t = window.prompt(`Message to ${p.name}`); if (t && t.trim()) c.act("send", { ref: p.ref, text: t }); }))))
      : h("div", null, "No other PDAS located"));
  } else if (mode === "messages") {
    c.body.append(h("h4", null, pdaImg("mail"), " SpaceMessenger V3.9.6"), h("h4", null, pdaImg("mail"), " Messages"));
    for (const m of (d.messages ?? []) as { from: string; text: string; time: string }[]) c.body.append(h("div", null, `[${m.time}] `, h("b", null, m.from), `: ${m.text}`));
  }
});

function rerender(c: WinCtx) {
  // Local re-render trick: the window manager re-renders on update, so fake one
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
// character setup, laid out like the original preferences.dm ShowChoices(): three tab links,
// Identity and Body tables, occupation and quirk choices as their own pages
registerWindow("prefs", (c) => {
  const d = c.data;
  const p = d.prefs;
  const send = (patch: Record<string, unknown>) => net.send(C2S.prefs, patch);
  const redraw = () => window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  const tab = (c.state.tab ??= "character");
  const page: string = c.state.page ?? "";
  const link = (label: string, fn: () => void, on = false) => h("button", { class: on ? "selected" : "", onclick: fn }, label);
  const pick = (title: string, key: string, options: (string | { id: string; name: string })[], cur: string) => {
    const opts = options.map((o) => (typeof o === "string" ? { id: o, name: o } : o));
    return h("select", { title, onchange: (e: Event) => send({ [key]: (e.target as HTMLSelectElement).value }) }, ...opts.map((o) => h("option", { value: o.id, selected: o.id === cur }, o.name)));
  };
  const colour = (key: string, value: string) => {
    const input = h("input", { type: "color", value, style: "display:none", onchange: (e: Event) => send({ [key]: (e.target as HTMLInputElement).value }) }) as HTMLInputElement;
    return h("span", null, h("span", { style: `border:1px solid #161616; background-color:${value}; display:inline-block; width:2.2em` }, " "), " ", link("Change", () => input.click()), input);
  };
  const b = (t: string) => h("b", null, t);
  const br = () => h("br");

  c.body.append(h("div", { style: "text-align:center" },
    link("Character Settings", () => { c.state.tab = "character"; c.state.page = ""; redraw(); }, tab === "character"),
    link("Game Preferences", () => { c.state.tab = "game"; c.state.page = ""; redraw(); }, tab === "game"),
    link("OOC Preferences", () => { c.state.tab = "ooc"; c.state.page = ""; redraw(); }, tab === "ooc"),
  ), h("hr"));

  if (page === "jobs") {
    // SetChoices(): job titles in their department colour, a priority link each
    const levels = ["never", "low", "medium", "high"];
    const label: Record<string, string> = { never: "NEVER", low: "Low", medium: "Medium", high: "High" };
    const t = h("table", { width: "100%", style: "border-collapse:collapse" });
    for (const j of d.jobs) {
      const cur = p.jobPrefs[j.title] ?? "never";
      t.append(h("tr", { style: `background-color:${j.color}` },
        h("td", { style: "color:#000; text-align:right; width:60%; padding-right:8px" }, j.department === "Command" ? h("b", null, j.title) : j.title),
        h("td", { style: "color:#000" }, j.ban ? h("span", { style: "color:#b00e0e" }, `[${j.ban}]`) : h("a", { href: "#", style: "color:#000; background:none; border:0", onclick: (e: Event) => {
          e.preventDefault();
          const next = levels[(levels.indexOf(cur) + 1) % 4];
          const jp = { ...p.jobPrefs };
          if (next === "never") delete jp[j.title];
          else {
            if (next === "high") for (const k of Object.keys(jp)) if (jp[k] === "high") jp[k] = "medium";
            jp[j.title] = next;
          }
          send({ jobPrefs: jp });
        } }, label[cur])),
      ));
    }
    c.body.append(h("div", { style: "text-align:center" }, h("b", null, "Choose occupation chances"), br(), h("span", { class: "dim" }, "Unavailable occupations are crossed out."), br(), br()), t, br(),
      h("div", { style: "text-align:center" },
        link(p.joblessRole === JoblessRole.BeRandomJob ? "Get random job if preferences unavailable"
          : p.joblessRole === JoblessRole.ReturnToLobby ? "Return to lobby if preferences unavailable"
          : `Be an ${d.overflowRole} if preferences unavailable`, () => send({ cycleJoblessRole: true })), br(), br(),
        link("Done", () => { c.state.page = ""; redraw(); })));
    return;
  }
  if (page === "quirks") {
    // SetQuirks(): the original quirk menu
    const q = d.quirks as { max: number; positive: number; balance: number; list: { name: string; desc: string; value: number; cost: number; has: boolean; locked: string | null }[] };
    const done = () => { c.state.page = ""; redraw(); };
    c.body.append(
      h("div", { style: "text-align:center" }, b("Choose quirk setup")), br(),
      h("div", { style: "text-align:center" }, "Left-click to add or remove quirks. You need negative quirks to have positive ones.", br(), "Quirks are applied at roundstart and cannot normally be removed."),
      h("div", { style: "text-align:center" }, link("Done", done)),
      h("hr"),
      h("div", { style: "text-align:center" }, b("Current quirks:"), ` ${p.quirks.length ? p.quirks.join(", ") : "None"}`),
      h("div", { style: "text-align:center" }, `${q.positive} / ${q.max} max positive quirks`, br(), b("Quirk balance remaining:"), ` ${q.balance}`), br(),
    );
    for (const x of q.list) {
      const colour = x.value === 0 ? "#AAAAFF" : x.value > 0 ? "#AAFFAA" : "#FFAAAA";
      const name = h("span", { style: `color:${colour}` }, x.name);
      if (x.locked) {
        c.body.append(h("div", null, name, ` - ${x.desc} `, h("span", { style: "color:red" }, b(`LOCKED: ${x.locked}`))));
      } else {
        const cost = x.cost > 0 ? `+${x.cost}` : String(x.cost);
        c.body.append(h("div", null, link(`${x.has ? "Remove" : "Take"} (${cost} pts.)`, () => send({ toggleQuirk: x.name })), " ", x.has ? h("b", null, name) : name, ` - ${x.desc}`));
      }
    }
    c.body.append(br(), h("div", { style: "text-align:center" }, link("Reset Quirks", () => send({ resetQuirks: true }))));
    return;
  }

  if (tab === "character") {
    // the character slots, the current one highlighted (preferences.dm changeslot)
    c.body.append(h("div", { style: "text-align:center" }, ...(d.slotNames as string[]).map((n, i) => link(n, () => send({ changeSlot: i + 1 }), d.defaultSlot === i + 1))));
    c.body.append(
      h("div", { style: "text-align:center" }, h("h2", null, "Occupation Choices"), link("Set Occupation Preferences", () => { c.state.page = "jobs"; redraw(); })),
      h("div", { style: "text-align:center" }, h("h2", null, "Quirk Setup"), link("Configure Quirks", () => { c.state.page = "quirks"; redraw(); })),
      h("div", { style: "text-align:center" }, b("Current Quirks: "), p.quirks.length ? p.quirks.join(", ") : "None"),
    );
    const preview = d.preview
      ? (() => {
        const pv = d.preview as { job: string; icon: string; state: string; overlays: { icon: string; state: string; color?: string }[] };
        return h("div", { class: "preview-doll" }, ...[2, 1, 4, 8].map((dir) => iconImg(pv.icon, pv.state, { dir, size: 64, overlays: pv.overlays })));
      })()
      : "";
    c.body.append(h("h2", null, "Identity"), h("table", { width: "100%" }, h("tr", null,
      h("td", { width: "75%", valign: "top" },
        b("Name: "), link(p.realName, () => { const n = window.prompt("Choose your character's name:", p.realName); if (n) send({ realName: n }); }), " ",
        link("Random Name", () => send({ randomizeName: true })), br(),
        b("Always Random Name: "), link(p.randomName ? "Yes" : "No", () => send({ randomName: !p.randomName })), br(), br(),
        b("Gender: "), link(p.gender === "male" ? "Male" : p.gender === "female" ? "Female" : "Plural", () => send({ gender: p.gender === "male" ? "female" : "male" })), br(),
        b("Age: "), link(String(p.age), () => { const a = window.prompt("Choose your character's age (17-85):", String(p.age)); if (a) send({ age: Number(a) }); }), br(),
        b("Special Names:"), br(),
        // The role names, a line break between each group
        ...(d.customNames as { id: string; prefName: string; qdesc: string; group: string; value: string }[]).flatMap((n, i, all) => [
          i && all[i - 1].group !== n.group ? br() : "",
          link(`${n.prefName}: ${n.value}`, () => { const v = window.prompt(`Choose your character's ${n.qdesc}:`, n.value); if (v !== null) send({ customName: { id: n.id, name: v } }); }), " ",
        ]), br(), br(),
        b("Custom Job Preferences:"), br(),
        b("Preferred Security Department: "), pick("Preferred security department", "preferedSecurityDepartment", d.securityDepartments, p.preferedSecurityDepartment ?? "Random"), br(),
      ),
      h("td", { valign: "top" }, preview),
    )));
    c.body.append(h("h2", null, "Body"), h("table", { width: "100%" }, h("tr", null,
      h("td", { width: "24%", valign: "top" },
        b("Species:"), br(), pick("Species", "species", d.species.map((x: any) => ({ id: x.id, name: x.name })), p.species), br(),
        b("Underwear:"), br(), pick("Underwear", "underwear", d.underwear, p.underwear), br(),
        b("Undershirt:"), br(), pick("Undershirt", "undershirt", d.undershirt, p.undershirt), br(),
        b("Socks:"), br(), pick("Socks", "socks", d.socks, p.socks), br(),
        b("Backpack:"), br(), pick("Backpack", "backpack", d.backpacks, p.backpack), br(),
        b("Uplink Spawn Location:"), br(), pick("Uplink Spawn Location", "uplinkSpawnLoc", d.uplinkSpawnLocs, p.uplinkSpawnLoc ?? "PDA"), br(),
      ),
      h("td", { valign: "top", width: "21%" },
        h("h3", null, "Skin Tone"), pick("Skin tone", "skinTone", d.skinTones, p.skinTone), br(),
        h("h3", null, "Eye Color"), colour("eyeColor", p.eyeColor),
        p.species === "lizard" || p.species === "squid" ? h("div", null, h("h3", null, "Mutant Color"), colour("mutantColor", p.mutantColor ?? "#66cc66")) : "",
        p.species === "ethereal" ? h("div", null, h("h3", null, "Ethereal Color"), pick("Ethereal color", "mutantColor", d.etherealColors ?? [], p.mutantColor ?? "#97ee63")) : "",
      ),
      h("td", { valign: "top", width: "21%" },
        h("h3", null, "Hair Style"), pick("Hair", "hairStyle", d.hair, p.hairStyle), br(), colour("hairColor", p.hairColor), br(),
        h("h3", null, "Facial Hair Style"), pick("Facial hair", "facialHairStyle", d.facialHair, p.facialHairStyle), br(), colour("facialHairColor", p.facialHairColor),
      ),
      d.mutantParts?.[p.species]
        ? h("td", { valign: "top" }, ...Object.entries(d.mutantParts[p.species] as Record<string, { label: string; options: string[]; value: string }>).flatMap(([part, def]) => [
          h("h3", null, def.label),
          h("select", { onchange: (e: Event) => send({ features: { ...(p.features ?? {}), [part]: (e.target as HTMLSelectElement).value } }) }, ...def.options.map((o) => h("option", { value: o, selected: def.value === o }, o))),
        ]))
        : "",
    )));
  } else if (tab === "game") {
    c.body.append(h("table", { width: "100%" }, h("tr", null,
      h("td", { width: "340px", valign: "top" },
        h("h2", null, "General Settings"),
        b("AI Core Display: "), pick("AI core", "aiCore", ["ai", "claude", "chatgpt", "gemini", "grok"], p.aiCore), br(),
        b("Show Runechat Chat Bubbles: "), link(p.chatOnMap !== false ? "Enabled" : "Disabled", () => send({ chatOnMap: p.chatOnMap === false })), br(),
        b("Runechat message char limit: "), link(String(p.maxChatLength ?? 110), () => { const v = window.prompt("Choose the max character length of shown Runechat messages. Valid range is 1 to 110 (default: 110))", String(p.maxChatLength ?? 110)); if (v !== null && v.trim() !== "" && !isNaN(Number(v))) send({ maxChatLength: Number(v) }); }), br(),
        b("See Runechat for non-mobs: "), link(p.seeChatNonMob !== false ? "Enabled" : "Disabled", () => send({ seeChatNonMob: p.seeChatNonMob === false })), br(),
        br(),
        b("Keybindings: "), link(p.hotkeys ? "Hotkeys" : "Default", () => send({ toggleHotkeys: true })), br(),
        br(),
        ...(d.preferredMaps ? [b("Preferred Map: "), pick("Choose your preferred map. This will be used to help weight random map selection.", "preferredMap", d.preferredMaps.options, p.preferredMap ?? ""), br()] : []),
        b("Ghost Ears: "), link(p.ghostEars !== false ? "All Speech" : "Nearest Creatures", () => send({ ghostEars: p.ghostEars === false })), br(),
        b("Ghost Radio: "), link(p.ghostRadio !== false ? "All Messages" : "No Messages", () => send({ ghostRadio: p.ghostRadio === false })), br(),
        b("Ghost Sight: "), link(p.ghostSight !== false ? "All Emotes" : "Nearest Creatures", () => send({ ghostSight: p.ghostSight === false })), br(),
        b("Ghost Whispers: "), link(p.ghostWhispers !== false ? "All Speech" : "Nearest Creatures", () => send({ ghostWhispers: p.ghostWhispers === false })), br(),
        b("Ghost PDA: "), link(p.ghostPda !== false ? "All Messages" : "Nearest Creatures", () => send({ ghostPda: p.ghostPda === false })), br(),
        b("Ghost Form: "), pick("Ghost form", "ghostForm", d.ghostForms, p.ghostForm), br(),
        b("Ghost Orbit: "), pick("Ghost orbit", "ghostOrbit", d.ghostOrbits, p.ghostOrbit), br(),
        b("Ghost Accessories: "), pick("Ghost accessories", "ghostAccs", [{ id: "full", name: "full accessories" }, { id: "dir", name: "only directional sprites" }, { id: "none", name: "default sprites" }], p.ghostAccs ?? "full"), br(),
        b("Ghosts of Others: "), pick("Ghosts of others", "ghostOthers", [{ id: "their", name: "their setting" }, { id: "default", name: "default sprites" }, { id: "simple", name: "white ghost" }], p.ghostOthers ?? "their"), br(),
        b("Ghost HUD: "), link(p.ghostHud !== false ? "Shown" : "Hidden", () => send({ ghostHud: p.ghostHud === false })), br(),
        b("Inquisitive Ghost: "), link(p.inquisitiveGhost !== false ? "Yes" : "No", () => send({ inquisitiveGhost: p.inquisitiveGhost === false })), br(),
      ),
      h("td", { valign: "top" },
        h("h2", null, "Special Role Settings"),
        ...d.antagRoles.flatMap((r: string) => {
          const on = p.beSpecial.includes(r);
          return [b(`Be ${r}: `), link(on ? "Yes" : "No", () => send({ beSpecial: on ? p.beSpecial.filter((x: string) => x !== r) : [...p.beSpecial, r] })), br()];
        }),
      ),
    )));
  } else {
    c.body.append(h("h2", null, "OOC Settings"), b("OOC Color: "), colour("ooccolor", p.ooccolor));
  }
});

void clear;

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
