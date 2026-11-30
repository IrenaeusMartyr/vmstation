// admin windows. the revamped admin panel: a player list you can click, tickets, logs, round
// controls and the fun buttons, all in one place. the og had 40 popups for this. we have tabs
import { h, clear } from "../ui/dom";
import { registerWindow, type WinCtx } from "./windows";

function tabs(c: WinCtx, names: string[]) {
  const cur = (c.state.tab ??= names[0]);
  return h("div", { class: "row" }, ...names.map((n) => h("button", { class: n === cur ? "selected" : "", onclick: () => { c.state.tab = n; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, n)));
}

function prompt2(label: string, def = "") {
  const v = window.prompt(label, def);
  return v === null ? null : v;
}

registerWindow("adminpanel", (c) => {
  const d = c.data;
  c.body.append(tabs(c, ["Players", "Tickets", "Round", "Fun", "Server"]), h("button", { style: "float:right", onclick: () => c.act("refresh") }, "Refresh"));
  const tab = c.state.tab;
  if (tab === "Players") {
    const filter = h("input", { placeholder: "filter by ckey / name / job", "data-key": "pf", value: c.state.pf ?? "", style: "width:100%" }) as HTMLInputElement;
    filter.addEventListener("input", () => { c.state.pf = filter.value; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); });
    const q = (c.state.pf ?? "").toLowerCase();
    const t = h("table", null, h("tr", null, h("th", null, "Ckey"), h("th", null, "Mob"), h("th", null, "Job"), h("th", null, "Where"), h("th", null, "Actions")));
    for (const p of d.players) {
      const hay = `${p.ckey} ${p.mob?.name ?? ""} ${p.mob?.job ?? ""}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      const id = p.mob?.id;
      t.append(h("tr", null,
        h("td", null, p.ckey, p.rank ? h("span", { class: "dim" }, ` [${p.rank}]`) : "", p.connected ? "" : h("span", { class: "bad" }, " (dc)")),
        h("td", null, p.mob ? `${p.mob.name}${p.mob.stat === 3 ? " (DEAD)" : ""}` : h("i", null, "lobby"), p.antag ? h("span", { class: "bad" }, ` [${p.antag}]`) : ""),
        h("td", null, p.mob?.job ?? ""),
        h("td", { class: "dim" }, p.mob?.area ?? ""),
        h("td", null,
          id ? h("button", { onclick: () => c.act("pp", { id }) }, "PP") : "",
          id ? h("button", { onclick: () => c.act("vv", { id }) }, "VV") : "",
          id ? h("button", { onclick: () => c.act("jumpto", { id }) }, "JMP") : "",
          id ? h("button", { onclick: () => c.act("follow", { id }) }, "FLW") : "",
          h("button", { onclick: () => { const t = prompt2(`PM ${p.ckey}`); if (t) c.act("pm", { ckey: p.ckey, text: t }); } }, "PM"),
          h("button", { onclick: () => c.act("notes", { ckey: p.ckey }) }, "N"),
        ),
      ));
    }
    c.body.append(filter, t);
  } else if (tab === "Tickets") {
    if (!d.tickets.length) c.body.append(h("div", { class: "dim" }, "No tickets. Peace and quiet."));
    for (const tk of d.tickets) {
      c.body.append(h("div", { class: "section" },
        h("h3", null, `#${tk.id} ${tk.ckey} - ${tk.state}${tk.handler ? ` (${tk.handler})` : ""}`),
        ...tk.messages.map((m: any) => h("div", null, h("span", { class: "dim" }, new Date(m.time).toLocaleTimeString() + " "), h("b", { class: m.admin ? "bad" : "" }, m.from), ": ", m.text)),
        h("div", { class: "row" },
          h("button", { onclick: () => { const t = prompt2(`Reply to ${tk.ckey}`); if (t) c.act("pm", { ckey: tk.ckey, text: t }); } }, "Reply"),
          h("button", { onclick: () => c.act("ticket", { ticket: tk.id, close: "resolved" }) }, "Resolve"),
          h("button", { onclick: () => c.act("ticket", { ticket: tk.id, close: "closed" }) }, "Close"),
        ),
      ));
    }
  } else if (tab === "Round") {
    c.body.append(
      h("div", { class: "section" }, h("h3", null, `Round ${d.round.id} - ${d.round.phase} - ${d.round.mode}${d.round.delayed ? " (DELAYED)" : ""}`),
        h("div", { class: "row" },
          h("button", { onclick: () => c.act("startnow") }, "Start Now"),
          h("button", { onclick: () => c.act("delay") }, d.round.delayed ? "Undelay" : "Delay"),
          h("button", { onclick: () => confirm("End the round?") && c.act("endround") }, "End Round"),
          h("button", { onclick: () => confirm("Reboot the server?") && c.act("reboot") }, "Reboot"),
        ),
        h("div", { class: "row" }, "Mode: ", h("select", { onchange: (e: Event) => c.act("mode", { mode: (e.target as HTMLSelectElement).value }) }, ...d.modes.map((m: string) => h("option", { value: m, selected: m === d.round.mode }, m)))),
      ),
      h("div", { class: "section" }, h("h3", null, "Chat"),
        h("div", { class: "row" },
          ...["oocEnabled", "loocEnabled", "deadchatEnabled"].map((k) => h("button", { class: d.chat[k] ? "selected" : "", onclick: () => c.act("toggle", { what: k }) }, `${k.replace("Enabled", "").toUpperCase()}: ${d.chat[k] ? "on" : "off"}`)),
        ),
      ),
      h("div", { class: "section" }, h("h3", null, "Logs & Bans"),
        h("div", { class: "row" }, h("button", { onclick: () => c.act("logs") }, "View Logs"), h("button", { onclick: () => c.act("bans") }, "Ban Panel")),
      ),
    );
  } else if (tab === "Fun") {
    c.body.append(h("div", { class: "section" }, h("h3", null, "Announcements & Media"),
      h("div", { class: "row" },
        h("button", { onclick: () => { const t = prompt2("Announcement text"); if (t) c.act("announce", { text: t, title: prompt2("Title", "Priority Announcement") ?? "" }); } }, "Announce"),
        h("button", { onclick: () => { const u = prompt2("Music URL (youtube or direct .ogg/.mp3)"); if (u) c.act("playurl", { url: u }); } }, "Play Music URL"),
        h("button", { onclick: () => c.act("stopsound") }, "Stop Music"),
        h("button", { onclick: () => { const u = prompt2("Lobby title screen image URL"); if (u) c.act("titlescreen", { url: u }); } }, "Set Title Screen"),
      )),
      h("div", { class: "section" }, h("h3", null, "Spawning"), h("div", { class: "row" }, h("button", { onclick: () => c.act("aghost") }, "Aghost"))),
      h("div", { class: "section" }, h("h3", null, "Trigger Event"), h("div", { class: "row" }, ...(d.events ?? []).map((e: any) => h("button", { onclick: () => confirm(`Trigger ${e.name}?`) && c.act("event", { event: e.id }) }, e.name)))),
    );
  } else {
    c.body.append(h("div", { class: "dim" }, `Your rank: ${d.rank}. Server stuff lives in the console (type help).`));
  }
});

registerWindow("playerpanel", (c) => {
  const d = c.data;
  const id = d.id;
  const ban = (kind: string) => {
    const reason = prompt2("Ban reason");
    if (!reason) return;
    const minutes = Number(prompt2("Minutes (0 = permanent)", "0") ?? "0");
    const roles = kind === "role" ? (prompt2("Roles/jobs, comma separated (e.g. Security Officer,traitor)") ?? "").split(",").map((x) => x.trim()).filter(Boolean) : undefined;
    c.act("ban", { ckey: d.ckey, kind, reason, minutes, roles });
  };
  c.body.append(
    h("div", { class: "section" },
      h("h3", null, `${d.name} (${d.realName})`),
      h("div", null, `ckey: ${d.ckey ?? "none"} ${d.connected ? "" : "(not connected)"} ${d.rank ? `[${d.rank}]` : ""}`),
      h("div", null, `type: ${d.type}`), h("div", null, `job: ${d.job ?? "-"}   stat: ${["conscious", "soft crit", "unconscious", "dead"][d.stat] ?? d.stat}   health: ${d.health ?? "-"}`),
      h("div", null, `area: ${d.area} (${d.pos.join(", ")})`), h("div", null, `playtime: ${Math.round(d.livingMinutes / 60)}h`),
      d.antags.length ? h("div", { class: "bad" }, `antag: ${d.antags.join(", ")}`) : null,
    ),
    h("div", { class: "section" }, h("h3", null, "Actions"),
      h("div", { class: "row" },
        h("button", { onclick: () => c.act("vv", { id }) }, "View Vars"),
        h("button", { onclick: () => c.act("jumpto", { id }) }, "Jump To"),
        h("button", { onclick: () => c.act("get", { id }) }, "Get"),
        h("button", { onclick: () => c.act("follow", { id }) }, "Follow"),
        h("button", { onclick: () => c.act("heal", { id }) }, "Heal"),
        h("button", { onclick: () => { const t = prompt2("PM"); if (t) c.act("pm", { ckey: d.ckey, text: t }); } }, "PM"),
        h("button", { onclick: () => c.act("notes", { ckey: d.ckey }) }, "Notes"),
      ),
      h("div", { class: "row" },
        h("button", { onclick: () => c.act("appearance", { id }) }, "Edit Appearance"),
        h("button", { onclick: () => { const o = prompt2("Outfit type path", "/datum/outfit/job/assistant"); if (o) c.act("outfit", { id, outfit: o }); } }, "Select Equipment"),
        ...["lightning", "brain", "bread", "cluwne", "gib"].map((k) => h("button", { onclick: () => confirm(`Smite with ${k}?`) && c.act("smite", { id, kind: k }) }, `Smite: ${k}`)),
      ),
      h("div", { class: "row" },
        h("button", { onclick: () => c.act("mute", { ckey: d.ckey, flag: 1 }) }, "Mute IC"),
        h("button", { onclick: () => c.act("mute", { ckey: d.ckey, flag: 2 }) }, "Mute OOC"),
        h("button", { onclick: () => c.act("mute", { ckey: d.ckey, flag: 8 }) }, "Mute Ahelp"),
        h("button", { onclick: () => c.act("mute", { ckey: d.ckey, flag: 16 }) }, "Mute Deadchat"),
      ),
      h("div", { class: "row" },
        h("button", { onclick: () => { const r = prompt2("Kick reason"); if (r !== null) c.act("kick", { ckey: d.ckey, reason: r }); } }, "Kick"),
        h("button", { class: "bad", onclick: () => ban("server") }, "Ban"),
        h("button", { onclick: () => ban("role") }, "Job/Role Ban"),
        h("button", { onclick: () => ban("cluwne") }, "CLUWNE BAN"),
      ),
    ),
  );
});

registerWindow("vv", (c) => {
  const filter = h("input", { placeholder: "filter vars", "data-key": "f", value: c.state.f ?? "", style: "width:100%" }) as HTMLInputElement;
  const t = h("table");
  const draw = () => {
    clear(t);
    const q = (c.state.f ?? "").toLowerCase();
    for (const [k, v] of c.data.vars as [string, string][]) {
      if (q && !k.toLowerCase().includes(q)) continue;
      t.append(h("tr", null, h("td", null, h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); const nv = prompt2(`New value for ${k}`, v); if (nv !== null) c.act("setvar", { id: c.data.id, var: k, value: nv }); } }, k)), h("td", { style: "word-break:break-all" }, v)));
    }
  };
  filter.addEventListener("input", () => { c.state.f = filter.value; draw(); });
  c.body.append(filter, t);
  draw();
});

registerWindow("logs", (c) => {
  const cat = h("select", { onchange: (e: Event) => c.act("logs", { category: (e.target as HTMLSelectElement).value, filter: c.state.q ?? "" }) }, h("option", { value: "" }, "all"), ...c.data.categories.map((x: string) => h("option", { value: x }, x)));
  const q = h("input", { placeholder: "search", "data-key": "q", value: c.state.q ?? "" }) as HTMLInputElement;
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { c.state.q = q.value; c.act("logs", { filter: q.value, category: (cat as HTMLSelectElement).value }); } });
  c.body.append(h("div", { class: "row" }, cat, q), h("div", { style: "font-family:monospace; font-size:11px" }, ...c.data.lines.slice().reverse().map((l: any) => h("div", null, h("span", { class: "dim" }, new Date(l.time).toLocaleTimeString() + " "), h("b", null, l.category), " ", l.msg))));
});

registerWindow("bans", (c) => {
  const t = h("table", null, h("tr", null, h("th", null, "#"), h("th", null, "ckey"), h("th", null, "kind"), h("th", null, "expires"), h("th", null, "reason"), h("th", null, "")));
  for (const b of c.data.bans) t.append(h("tr", null, h("td", null, b.id), h("td", null, b.ckey), h("td", null, b.kind + (b.role ? ` (${b.role})` : "")), h("td", null, b.expires ? new Date(b.expires).toLocaleString() : "never"), h("td", null, b.reason), h("td", null, h("button", { onclick: () => confirm("Unban?") && c.act("unban", { banId: b.id }) }, "Unban"))));
  c.body.append(t);
});

registerWindow("notes", (c) => {
  const ta = h("textarea", { "data-key": "note", style: "width:100%;height:60px", placeholder: "add a note" }) as HTMLTextAreaElement;
  c.body.append(ta, h("button", { onclick: () => c.act("notes", { ckey: c.data.ckey, text: ta.value }) }, "Add Note"), ...c.data.notes.map((n: any) => h("div", { class: "section" }, h("div", { class: "dim" }, `${new Date(n.timestamp).toLocaleString()} by ${n.adminckey}`), n.text)));
});

registerWindow("spawn", (c) => {
  const q = h("input", { placeholder: "search types (e.g. toolbox)", "data-key": "q", value: c.state.q ?? c.data.q ?? "", style: "width:100%" }) as HTMLInputElement;
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { c.state.q = q.value; c.act("searchtypes", { q: q.value }); } });
  c.body.append(q, h("div", { class: "dim" }, "Enter to search, click to spawn under you."), ...c.data.results.map((t: string) => h("div", null, h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.act("spawn", { type: t, count: 1 }); } }, t))));
});

// character customization editor. every field of a human's looks in one window
registerWindow("adminappearance", (c) => {
  const d = c.data;
  const cur = d.current as Record<string, any>;
  const vals: Record<string, any> = { ...cur, features: { ...(cur.features ?? {}) } };
  const row = (label: string, input: HTMLElement) => h("div", { class: "row", style: "align-items:center;gap:6px;margin:3px 0" }, h("label", { style: "width:130px" }, label), input);
  const select = (key: string, options: (string | { id: string; name: string })[], target: Record<string, any> = vals) => {
    const sel = h("select", { onchange: (e: Event) => (target[key] = (e.target as HTMLSelectElement).value) },
      ...options.map((o) => {
        const id = typeof o === "string" ? o : o.id;
        return h("option", { value: id, ...(target[key] === id ? { selected: "" } : {}) }, typeof o === "string" ? o : o.name);
      }));
    return sel;
  };
  const text = (key: string, type = "text") => h("input", { type, value: String(vals[key] ?? ""), oninput: (e: Event) => (vals[key] = (e.target as HTMLInputElement).value) });
  c.body.append(
    h("div", { class: "section" },
      row("Name", text("realName")),
      row("Gender", select("gender", ["male", "female", "plural"])),
      row("Age", text("age", "number")),
      row("Species", select("speciesId", d.species)),
      row("Skin tone", select("skinTone", d.skinTones)),
      row("Hair", select("hairStyle", d.hair)),
      row("Hair colour", text("hairColor", "color")),
      row("Facial hair", select("facialHairStyle", d.facialHair)),
      row("Facial hair colour", text("facialHairColor", "color")),
      row("Eye colour", text("eyeColor", "color")),
      row("Mutant colour", text("mutantColor", "color")),
      ...Object.entries(d.lizard as Record<string, string[]>).map(([part, opts]) => row(`Lizard ${part}`, select(part, opts, vals.features))),
    ),
    h("div", { class: "row" }, h("button", { onclick: () => c.act("setappearance", { id: d.id, values: vals }) }, "Apply")),
  );
});
