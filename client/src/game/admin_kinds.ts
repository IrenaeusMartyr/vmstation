// admin windows. The revamped admin panel: a player list you can click, tickets, logs, round
// controls and the fun buttons, all in one place. The original had 40 popups for this. We have tabs
import { h, clear } from "../ui/dom";
import { registerWindow, type WinCtx } from "./windows";
import { askConfirm, askText } from "./dialogs";
import { BtnState, bar, button, section } from "./tgui_parts";
import { IN_PANEL, net } from "./net";

function tabs(c: WinCtx, names: string[]) {
  const cur = (c.state.tab ??= names[0]);
  return h("div", { class: "row" }, ...names.map((n) => h("button", { class: n === cur ? "selected" : "", onclick: () => { c.state.tab = n; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, n)));
}


/** What an admin's rights open, by the original rights flags */
export interface AdminRights {
  admin: boolean;
  server: boolean;
  debug: boolean;
  fun: boolean;
  ban: boolean;
  sound: boolean;
  spawn: boolean;
  permissions: boolean;
  poll: boolean;
}

/**
 * The admin panel's tabs: Players and Round need ADMIN, Fun needs FUN, SOUND or SPAWN, Server SERVER and Debug DEBUG.
 * Verbs has every admin verb the rank allows
 */
export function adminTabs(can: AdminRights): string[] {
  return [
    ...(can.admin ? ["Players"] : []), "Tickets", "Verbs",
    ...(can.admin || can.server ? ["Round"] : []),
    ...(can.fun || can.sound || can.spawn ? ["Fun"] : []),
    ...(can.server ? ["Server"] : []),
    ...(can.debug ? ["Debug"] : []),
  ];
}

registerWindow("adminpanel", (c) => {
  const d = c.data;
  const can = d.can as AdminRights;
  const names = adminTabs(can);
  // Opened on a tab (the Admin Verbs verb opens Verbs): once per request, so a refresh keeps the tab you are on
  if (d.openTab && d.openTab.n !== c.state.openTabN) {
    c.state.openTabN = d.openTab.n;
    c.state.tab = d.openTab.tab;
  }
  if (!names.includes(c.state.tab)) c.state.tab = names[0];
  // Searching for a verb from any tab shows the Verbs tab
  const search = h("input", { placeholder: "Search verbs...", "data-key": "q", value: c.state.q ?? "", style: "flex:1;min-width:120px" }) as HTMLInputElement;
  search.addEventListener("input", () => {
    c.state.q = search.value;
    if (search.value) c.state.tab = "Verbs";
    window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  });
  // The web admin panel's page has the tabs and these buttons in its own menu
  if (!IN_PANEL) c.body.append(
    tabs(c, names),
    h("div", { class: "row", style: "justify-content:space-between;align-items:center;gap:6px" },
      h("span", { class: "dim" }, `Rank: ${d.rank} (${d.rights})`),
      search,
      h("span", null,
        h("button", { onclick: () => c.act("refresh") }, "Refresh"),
        can.admin ? h("button", { onclick: () => c.act("rounds") }, "Past Rounds") : "",
        h("button", { onclick: async () => await askConfirm("De-admin? Use Readmin in the Admin tab to take your rank back.") && c.act("deadmin") }, "De-admin"),
      ),
    ),
  );
  // The web admin panel's page has no header row: its Verbs tab has the search box
  else if (c.state.tab === "Verbs") c.body.append(h("div", { class: "row" }, search));
  const tab = c.state.tab;
  if (tab === "Players") {
    const filter = h("input", { placeholder: "filter by userkey / name / job", "data-key": "pf", value: c.state.pf ?? "", style: "width:100%" }) as HTMLInputElement;
    filter.addEventListener("input", () => { c.state.pf = filter.value; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); });
    const q = (c.state.pf ?? "").toLowerCase();
    const t = h("table", null, h("tr", null, h("th", null, "Userkey"), h("th", null, "Mob"), h("th", null, "Job"), h("th", null, "Where"), h("th", null, "Actions")));
    for (const p of d.players) {
      const hay = `${p.userkey} ${p.mob?.name ?? ""} ${p.mob?.job ?? ""}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      const id = p.mob?.id;
      t.append(h("tr", null,
        h("td", null, p.userkey, p.rank ? h("span", { class: "dim" }, ` [${p.rank}]`) : "", p.connected ? "" : h("span", { class: "bad" }, " (dc)")),
        h("td", null, p.mob ? `${p.mob.name}${p.mob.type.startsWith("/mob/dead") ? " (ghost)" : p.mob.stat === 3 ? " (DEAD)" : ""}` : h("i", null, "lobby"), p.antag ? h("span", { class: "bad" }, ` [${p.antag}]`) : ""),
        h("td", null, p.mob?.job ?? ""),
        h("td", { class: "dim" }, p.mob?.area ?? ""),
        h("td", null,
          id ? h("button", { onclick: () => c.act("pp", { id }) }, "PP") : "",
          id ? h("button", { onclick: () => c.act("vv", { id }) }, "VV") : "",
          id ? h("button", { onclick: () => c.act("jumpto", { id }) }, "JMP") : "",
          id ? h("button", { onclick: () => c.act("follow", { id }) }, "FLW") : "",
          h("button", { onclick: async () => { const t = await askText(`PM ${p.userkey}`); if (t) c.act("pm", { userkey: p.userkey, text: t }); } }, "PM"),
          h("button", { onclick: () => c.act("notes", { userkey: p.userkey }) }, "N"),
          id ? h("button", { title: "Revive and fully heal", onclick: async () => await askConfirm(`Revive ${p.mob.name}?`) && c.act("heal", { id }) }, "REV") : "",
          p.mob && (p.mob.stat === 3 || p.mob.type.startsWith("/mob/dead")) ? h("button", { title: "Send back to the lobby to respawn", onclick: async () => await askConfirm(`Send ${p.userkey} back to the lobby?`) && c.act("respawn", { userkey: p.userkey }) }, "RSP") : "",
          id && p.mob.stat !== 3 && !p.mob.type.startsWith("/mob/dead") ? h("button", { onclick: () => c.act("smite", { id }) }, "SMT") : "",
        ),
      ));
    }
    c.body.append(filter, t);
  } else if (tab === "Verbs") {
    verbsTab(c);
  } else if (tab === "Tickets") {
    if (!d.tickets.length) c.body.append(h("div", { class: "dim" }, "No tickets. Peace and quiet."));
    for (const tk of d.tickets) {
      c.body.append(h("div", { class: "section" },
        h("h3", null, `#${tk.id} ${tk.userkey} - ${tk.state}${tk.handler ? ` (${tk.handler})` : ""}`),
        ...tk.messages.map((m: any) => h("div", null, h("span", { class: "dim" }, new Date(m.time).toLocaleTimeString() + " "), h("b", { class: m.admin ? "bad" : "" }, m.from), ": ", m.text)),
        h("div", { class: "row" },
          h("button", { onclick: async () => { const t = await askText(`Reply to ${tk.userkey}`); if (t) c.act("pm", { userkey: tk.userkey, text: t }); } }, "Reply"),
          h("button", { title: "The adminhelp sound and a flashing tab for them", onclick: () => c.act("ping", { userkey: tk.userkey }) }, "Ping"),
          h("button", { onclick: () => c.act("ticket", { ticket: tk.id, close: "resolved" }) }, "Resolve"),
          h("button", { onclick: () => c.act("ticket", { ticket: tk.id, close: "closed" }) }, "Close"),
        ),
      ));
    }
  } else if (tab === "Round") {
    c.body.append(
      h("div", { class: "section" }, h("h3", null, `Round ${d.round.id} - ${d.round.phase} - ${d.round.mode}${d.round.delayed ? " (DELAYED)" : ""}`),
        can.server ? h("div", { class: "row" },
          h("button", { onclick: () => c.act("startnow") }, "Start Now"),
          h("button", { onclick: () => c.act("delay") }, "Delay pre-game"),
          h("button", { onclick: async () => await askConfirm("End the round?") && c.act("endround") }, "End Round"),
          h("button", { onclick: async () => await askConfirm("Reboot the server?") && c.act("reboot") }, "Reboot"),
        ) : null,
        !can.admin ? null : h("div", { class: "row" }, "Mode: ", h("select", { onchange: (e: Event) => c.act("mode", { mode: (e.target as HTMLSelectElement).value }) }, ...d.modes.map((m: string) => h("option", { value: m, selected: m === d.round.mode }, m)))),
      ),
      h("div", { class: "section" }, h("h3", null, "Chat"),
        h("div", { class: "row" },
          ...["oocEnabled", "doocEnabled", "loocEnabled", "deadchatEnabled"].map((k) => h("button", { class: d.chat[k] ? "selected" : "", onclick: () => c.act("toggle", { what: k }) }, `${k.replace("Enabled", "").toUpperCase()}: ${d.chat[k] ? "on" : "off"}`)),
        ),
      ),
      h("div", { class: "section" }, h("h3", null, "Logs & Bans"),
        h("div", { class: "row" }, h("button", { onclick: () => c.act("logs") }, "View Logs"), h("button", { onclick: () => c.act("bans") }, "Ban Panel")),
      ),
    );
  } else if (tab === "Fun") {
    c.body.append(h("div", { class: "section" }, h("h3", null, "Announcements & Media"),
      h("div", { class: "row" },
        h("button", { onclick: async () => { const t = await askText("Announcement text"); if (t) c.act("announce", { text: t, title: await askText("Title", "Priority Announcement") ?? "" }); } }, "Announce"),
        h("button", { onclick: async () => { const u = await askText("Music URL (youtube or direct .ogg/.mp3)"); if (u) c.act("playurl", { url: u }); } }, "Play Music URL"),
        h("button", { onclick: () => c.act("stopsound") }, "Stop Music"),
        h("button", { onclick: async () => { const u = await askText("Lobby title screen image URL"); if (u) c.act("titlescreen", { url: u }); } }, "Set Title Screen"),
      )),
      IN_PANEL ? "" : h("div", { class: "section" }, h("h3", null, "Spawning"), h("div", { class: "row" }, h("button", { onclick: () => c.act("aghost") }, "Aghost"))),
      h("div", { class: "section" }, h("h3", null, "Trigger Event"), h("div", { class: "row" }, ...(d.events ?? []).map((e: any) => h("button", { onclick: async () => await askConfirm(`Trigger ${e.name}?`) && c.act("event", { event: e.id }) }, e.name)))),
    );
  } else if (tab === "Server" && d.server) {
    serverTab(c, d);
  } else if (tab === "Debug" && d.debug) {
    debugTab(c, d);
  }
});

function fmtUptime(s: number) {
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60);
  return `${hh}h ${mm}m ${s % 60}s`;
}

// The server console, in game. Same commands as the terminal (type help), plus buttons for the common ones
function serverTab(c: WinCtx, d: any) {
  const sv = d.server;
  const out = h("div", { style: "font-family:monospace;font-size:11px;white-space:pre-wrap;height:220px;overflow-y:auto;background:#000;color:#ccc;padding:4px;border:1px solid #444" }, ...sv.log.map((l: string) => h("div", { style: l.startsWith(">") ? "color:#8f8" : "" }, l)));
  const input = h("input", { placeholder: "console command (help for a list)", "data-key": "cmd", value: c.state.cmd ?? "", style: "width:100%;font-family:monospace" }) as HTMLInputElement;
  const hist: string[] = (c.state.hist ??= []);
  let hi = hist.length;
  // What is being typed, and where the output was scrolled to, outlast a refresh
  input.addEventListener("input", () => (c.state.cmd = input.value));
  out.addEventListener("scroll", () => (c.state.scrolled = out.scrollTop + out.clientHeight < out.scrollHeight - 4 ? out.scrollTop : null));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && input.value.trim()) {
      hist.push(input.value);
      c.act("console", { line: input.value });
      input.value = c.state.cmd = "";
      c.state.scrolled = null;
    } else if (e.key === "ArrowUp" && hi > 0) input.value = hist[--hi];
    else if (e.key === "ArrowDown") input.value = hi < hist.length - 1 ? hist[++hi] : ((hi = hist.length), "");
  });
  const run = (line: string) => c.act("console", { line });
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Status"),
      h("div", null, `Uptime ${fmtUptime(sv.uptime)}, tick usage ${sv.tickUsage}%, memory ${sv.memoryMb} MB, node ${sv.node}`),
      h("div", null, `Players ${sv.stats.players}, mobs ${sv.stats.mobs}, atoms ${sv.stats.atoms}, z-levels ${sv.stats.levels}`),
    ),
    h("div", { class: "section" }, h("h3", null, "Commands"),
      h("div", { class: "row" },
        h("button", { onclick: () => run("status") }, "Status"),
        h("button", { onclick: () => run("who") }, "Who"),
        h("button", { onclick: async () => { const t = await askText("Broadcast as [SERVER]"); if (t) run(`say ${t}`); } }, "Server Say"),
        h("button", { onclick: () => run("bans") }, "List Bans"),
        h("button", { onclick: () => run("reload") }, "Reload Settings"),
        h("button", { onclick: () => run("help") }, "Help"),
        h("button", { class: "bad", onclick: async () => await askConfirm("Shut the server down? It will not restart on its own.") && run("stop") }, "Stop Server"),
      ),
      d.can.permissions ? h("div", { class: "row" },
        h("button", { onclick: async () => { const ck = await askText("userkey"); if (!ck) return; const r = await askText(`Rank for ${ck} (${sv.ranks.join(", ")})`, "admin"); if (r) c.act("setrank", { userkey: ck, rank: r }); } }, "Set Rank"),
      ) : null,
      h("div", { class: "row" },
        h("button", { onclick: () => c.act("poll") }, "Server Poll Management"),
      ),
    ),
    h("div", { class: "section" }, h("h3", null, "Console"), out, input),
  );
  out.scrollTop = c.state.scrolled ?? out.scrollHeight;
}

// The original Debug verbs: controller overview, powernets, del-all, air status...
function debugTab(c: WinCtx, d: any) {
  const t = h("table", null, h("tr", null, h("th", null, "Subsystem"), h("th", null, "Wait"), h("th", null, "Last"), h("th", null, "Avg"), h("th", null, "Fires"), h("th", null, "")));
  for (const ss of d.debug.subsystems) {
    t.append(h("tr", null,
      h("td", { class: ss.paused ? "bad" : "" }, ss.name), h("td", null, `${ss.wait}ds`), h("td", null, `${ss.cost.toFixed(2)}ms`), h("td", null, `${ss.avg.toFixed(2)}ms`), h("td", null, String(ss.fires)),
      h("td", null, h("button", { onclick: () => c.act("sspause", { name: ss.name }) }, ss.paused ? "Resume" : "Pause")),
    ));
  }
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Debug"),
      h("div", { class: "row" },
        h("button", { onclick: () => c.act("makepowernets") }, "Make Powernets"),
        h("button", { onclick: () => c.act("airstatus") }, "Air Status (here)"),
        h("button", { onclick: () => c.act("atomcounts") }, "Atom Counts"),
        h("button", { onclick: () => c.act("reloadconfig") }, "Reload Configuration"),
      ),
      h("div", { class: "row" },
        h("button", { onclick: async () => { const ty = await askText("Delete all of type (subtypes included)", "/obj/item/"); if (ty && await askConfirm(`Delete every ${ty}?`)) c.act("delall", { type: ty }); } }, "Delete All Of Type"),
        h("button", { onclick: async () => { const v = await askText("x,y,z"); if (!v) return; const [x, y, z] = v.split(",").map(Number); c.act("jumpcoord", { x, y, z }); } }, "Jump To Coordinate"),
      ),
    ),
    h("div", { class: "section" }, h("h3", null, "Controller"), t),
  );
}

registerWindow("textview", (c) => {
  c.body.append(h("pre", { style: "font-size:11px;white-space:pre-wrap" }, c.data.text));
});

registerWindow("playerpanel", (c) => {
  const d = c.data;
  const id = d.id;
  const ban = async (kind: string) => {
    const reason = await askText("Ban reason");
    if (!reason) return;
    const minutes = Number(await askText("Minutes (0 = permanent)", "0") ?? "0");
    const roles = kind === "role" ? (await askText("Roles/jobs, comma separated (e.g. Security Officer,traitor)") ?? "").split(",").map((x) => x.trim()).filter(Boolean) : undefined;
    c.act("ban", { userkey: d.userkey, kind, reason, minutes, roles });
  };
  c.body.append(
    h("div", { class: "section" },
      h("h3", null, `${d.name} (${d.realName})`),
      h("div", null, `userkey: ${d.userkey ?? "none"} ${d.connected ? "" : "(not connected)"} ${d.rank ? `[${d.rank}]` : ""}`),
      h("div", null, `type: ${d.type}`), h("div", null, `job: ${d.job ?? "-"}   stat: ${["conscious", "soft crit", "unconscious", "dead"][d.stat] ?? d.stat}   health: ${d.health ?? "-"}`),
      h("div", null, `area: ${d.area} (${d.pos.join(", ")})`), d.expLiving !== null ? h("div", null, "playtime: [", h("a", { href: "#", onclick: (ev: Event) => { ev.preventDefault(); c.act("playtime", { userkey: d.userkey }); } }, d.expLiving), "]") : null,
      d.antags.length ? h("div", { class: "bad" }, `antag: ${d.antags.join(", ")}`) : null,
      d.antagRep !== null ? h("div", null, `Antagonist reputation: ${d.antagRep} `,
        ...[["add", "increase"], ["subtract", "decrease"], ["set", "set"], ["zero", "zero"]].map(([operation, label]) =>
          h("a", { href: "#", onclick: (ev: Event) => { ev.preventDefault(); c.act("modantagrep", { id, userkey: d.userkey, operation }); } }, `[${label}] `))) : null,
    ),
    h("div", { class: "section" }, h("h3", null, "Actions"),
      h("div", { class: "row" },
        h("button", { onclick: () => c.act("vv", { id }) }, "View Vars"),
        h("button", { onclick: () => c.act("jumpto", { id }) }, "Jump To"),
        h("button", { onclick: () => c.act("get", { id }) }, "Get"),
        h("button", { onclick: () => c.act("follow", { id }) }, "Follow"),
        h("button", { onclick: () => c.act("heal", { id }) }, "Heal"),
        h("button", { onclick: () => c.act("traitor", { id }) }, "Traitor panel"),
        h("button", { onclick: async () => { const t = await askText("PM"); if (t) c.act("pm", { userkey: d.userkey, text: t }); } }, "PM"),
        h("button", { onclick: () => c.act("notes", { userkey: d.userkey }) }, "Notes"),
      ),
      h("div", { class: "row" },
        h("button", { onclick: () => c.act("appearance", { id }) }, "Edit Appearance"),
        h("button", { onclick: async () => { const o = await askText("Outfit type path", "/datum/outfit/job/assistant"); if (o) c.act("outfit", { id, outfit: o }); } }, "Select Equipment"),
        h("button", { onclick: () => c.act("smite", { id }) }, "Smite"),
      ),
      h("div", { class: "row" },
        h("button", { onclick: () => c.act("mute", { userkey: d.userkey, flag: 1 }) }, "Mute IC"),
        h("button", { onclick: () => c.act("mute", { userkey: d.userkey, flag: 2 }) }, "Mute OOC"),
        h("button", { onclick: () => c.act("mute", { userkey: d.userkey, flag: 8 }) }, "Mute Ahelp"),
        h("button", { onclick: () => c.act("mute", { userkey: d.userkey, flag: 16 }) }, "Mute Deadchat"),
      ),
      h("div", { class: "row" },
        h("button", { onclick: async () => { const r = await askText("Kick reason"); if (r !== null) c.act("kick", { userkey: d.userkey, reason: r }); } }, "Kick"),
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
      t.append(h("tr", null, h("td", null, h("a", { href: "#", onclick: async (e: Event) => { e.preventDefault(); const nv = await askText(`New value for ${k}`, v); if (nv !== null) c.act("setvar", { id: c.data.id, var: k, value: nv }); } }, k)), h("td", { style: "word-break:break-all" }, v)));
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
  const t = h("table", null, h("tr", null, h("th", null, "#"), h("th", null, "userkey"), h("th", null, "kind"), h("th", null, "expires"), h("th", null, "reason"), h("th", null, "")));
  for (const b of c.data.bans) t.append(h("tr", null, h("td", null, b.id), h("td", null, b.userkey), h("td", null, b.kind + (b.role ? ` (${b.role})` : "")), h("td", null, b.expires ? new Date(b.expires).toLocaleString() : "never"), h("td", null, b.reason), h("td", null, h("button", { onclick: async () => await askConfirm("Unban?") && c.act("unban", { banId: b.id }) }, "Unban"))));
  c.body.append(t);
});

registerWindow("spawn", (c) => {
  const q = h("input", { placeholder: "search types (e.g. toolbox)", "data-key": "q", value: c.state.q ?? c.data.q ?? "", style: "width:100%" }) as HTMLInputElement;
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { c.state.q = q.value; c.act("searchtypes", { q: q.value }); } });
  c.body.append(q, h("div", { class: "dim" }, IN_PANEL ? "Enter to search, then click one and click the map where it goes (with the map closed, it goes at the middle of the map)." : "Enter to search, click to spawn under you."), ...c.data.results.map((t: string) => h("div", null, h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.act("spawn", { type: t, count: 1 }); } }, t))));
});

// Character customization editor. Every field of a human's looks in one window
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
      ...Object.entries(d.lizard as Record<string, string[]>).map(([part, opts]) => row(`Feature: ${part}`, select(part, opts, vals.features))),
    ),
    h("div", { class: "row" }, h("button", { onclick: () => c.act("setappearance", { id: d.id, values: vals }) }, "Apply")),
  );
});

// ---- borgopanel.ract: the borg panel ----
interface BorgPanelData {
  borg: { ref: string; name: string; emagged: boolean; active_module: string; lawupdate: boolean; lockdown: boolean; scrambledcodes: boolean };
  upgrades: { name: string; installed: boolean; type: string }[];
  laws: string[];
  channels: { name: string; installed: boolean }[];
  cell: { missing: boolean; maxcharge: number; charge: number };
  modules: { name: string; type: string }[];
  ais: { name: string; ref: string; connected: boolean }[];
}
registerWindow("borgopanel", (c) => {
  const d = c.data as BorgPanelData;
  const check = (on: boolean) => (on ? "check-square-o" : "square-o");
  const sel = (on: boolean) => (on ? BtnState.Selected : null);
  const titleRow = (title: string, ...kids: (HTMLElement | null)[]) => h("div", { class: "row", style: "justify-content:space-between;align-items:center" }, h("h3", null, title), ...kids);
  c.body.append(
    h("div", { class: "section part-display" },
      titleRow(d.borg.name, button(c, "Rename", "rename", undefined, null, "pencil")),
      section("Status",
        button(c, "Emagged", "toggle_emagged", undefined, sel(d.borg.emagged), check(d.borg.emagged)),
        button(c, "Locked down", "toggle_lockdown", undefined, sel(d.borg.lockdown), check(d.borg.lockdown)),
        button(c, "Scrambled codes", "toggle_scrambledcodes", undefined, sel(d.borg.scrambledcodes), check(d.borg.scrambledcodes)),
      ),
      section("Charge",
        !d.cell.missing ? bar(0, d.cell.maxcharge, d.cell.charge, null, `${Math.round(d.cell.charge)} / ${Math.round(d.cell.maxcharge)}`) : h("span", { class: "warning" }, "Cell missing"),
        button(c, "Set", "set_charge", undefined, null, "pencil"),
        button(c, "Change", "change_cell", undefined, null, "eject"),
        button(c, "Remove", "remove_cell", undefined, BtnState.Danger, "trash"),
      ),
      section("Radio channels", ...d.channels.map((ch) => button(c, ch.name, "toggle_radio", { channel: ch.name }, sel(ch.installed), check(ch.installed)))),
      section("Module", ...d.modules.map((m) => button(c, m.name, "setmodule", { module: m.type }, sel(d.borg.active_module === m.type), check(d.borg.active_module === m.type)))),
      section("Upgrades", ...d.upgrades.map((u) => button(c, u.name, "toggle_upgrade", { upgrade: u.type }, sel(u.installed), check(u.installed)))),
      section("Master AI", ...d.ais.map((ai) => button(c, ai.name, "slavetoai", { slavetoai: ai.ref }, sel(ai.connected), check(ai.connected)))),
    ),
    h("div", { class: "section part-display" },
      titleRow("Laws", button(c, "Lawsync", "toggle_lawupdate", undefined, sel(d.borg.lawupdate), check(d.borg.lawupdate))),
      ...d.laws.map((l) => h("p", null, l)),
    ),
  );
});

// The web admin panel's past rounds: the database's round table and the log folders
registerWindow("pastrounds", (c) => {
  const t = h("table", null, h("tr", null, h("th", null, "Round"), h("th", null, "Started"), h("th", null, "Ended"), h("th", null, "Mode"), h("th", null, "Result"), h("th", null, "Map"), h("th", null, "")));
  for (const r of c.data.rounds) {
    t.append(h("tr", null,
      h("td", null, String(r.id), r.id === c.data.current ? h("span", { class: "good" }, " (now)") : ""),
      h("td", null, r.started ?? ""), h("td", null, r.ended ?? ""), h("td", null, r.mode ?? ""), h("td", null, r.result ?? ""), h("td", null, r.map ?? ""),
      h("td", null, h("button", { onclick: () => c.act("roundlog", { round: r.id }) }, r.hasLog ? "Logs" : "Records")),
    ));
  }
  if (!c.data.rounds.length) c.body.append(h("div", { class: "dim" }, "No rounds recorded yet."));
  c.body.append(t);
});

registerWindow("roundlog", (c) => {
  const d = c.data;
  const refine = (category: string, filter: string) => c.act("roundlog", { round: d.id, category, filter, refine: true });
  const cat = h("select", { "data-key": "cat", onchange: (e: Event) => { c.state.cat = (e.target as HTMLSelectElement).value; refine(c.state.cat, c.state.q ?? ""); } },
    h("option", { value: "" }, "all"), ...d.categories.map((x: string) => h("option", { value: x, selected: x === c.state.cat }, x)));
  const q = h("input", { placeholder: "search (Enter)", "data-key": "q", value: c.state.q ?? "" }) as HTMLInputElement;
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { c.state.q = q.value; refine(c.state.cat ?? "", q.value); } });
  const names = ["Log", "Admin actions", "Deaths"];
  const cur = (c.state.tab ??= names[0]);
  c.body.append(
    h("div", { class: "row" }, ...names.map((n) => h("button", { class: n === cur ? "selected" : "", onclick: () => { c.state.tab = n; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, n)),
      h("span", { class: "dim" }, `${d.records.connections} players connected`), d.files.length ? h("span", { class: "dim" }, ` - other files: ${d.files.join(", ")}`) : ""),
  );
  if (cur === "Log") {
    c.body.append(
      h("div", { class: "row" }, cat, q, d.truncated ? h("span", { class: "dim" }, "showing the last lines; search to narrow it") : ""),
      d.lines.length ? h("div", { style: "font-family:monospace; font-size:11px" }, ...d.lines.map((l: any) => h("div", null, h("span", { class: "dim" }, `${l.time} `), h("b", null, l.category), " ", l.text)))
        : h("div", { class: "dim" }, "No log lines for this round on this server."),
    );
  } else if (cur === "Admin actions") {
    const t = h("table", null, h("tr", null, h("th", null, "Time"), h("th", null, "Admin"), h("th", null, "Operation"), h("th", null, "Target"), h("th", null, "Log")));
    for (const a of d.records.adminLog) t.append(h("tr", null, h("td", null, a.datetime), h("td", null, a.admin), h("td", null, a.operation), h("td", null, a.target), h("td", null, a.log)));
    c.body.append(d.records.adminLog.length ? t : h("div", { class: "dim" }, "No admin actions recorded."));
  } else {
    const t = h("table", null, h("tr", null, h("th", null, "Time"), h("th", null, "Name"), h("th", null, "Job"), h("th", null, "Where"), h("th", null, "Userkey"), h("th", null, "Last attacker"), h("th", null, "Last words")));
    for (const x of d.records.deaths) t.append(h("tr", null, h("td", null, x.time), h("td", null, x.name), h("td", null, x.job), h("td", null, x.area), h("td", null, x.userkey), h("td", null, x.lastAttacker), h("td", null, x.lastWords)));
    c.body.append(d.records.deaths.length ? t : h("div", { class: "dim" }, "No deaths recorded (deaths are kept with the database on)."));
  }
});

// The admin panel's Verbs tab (tg's AdminVerbPanel.tsx): categories with favourites and your own, a searchable verb
// list with stars, and a target for the verbs that take one. The admin menus' buttons (the secrets, the Game Panel's
// links, the one-click antagonists) are verbs here, each under its menu's category
const VERB_FAVS = "vm-adminverb-favs";
const VERB_CATS = "vm-adminverb-cats";
const VERB_RECENT = "vm-adminverb-recent";
const FAVOURITES = "Favourites";
const RECENT = "Recent";
const ALL = "All";
/** How many verbs Recent keeps */
const RECENT_KEPT = 15;
function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") as T;
  } catch {
    return fallback;
  }
}
function verbsTab(c: WinCtx) {
  const verbs: { name: string; label: string; category: string }[] = c.data.verbs ?? [];
  const favs = new Set<string>(stored<string[]>(VERB_FAVS, []));
  // Your own categories: a name and the verbs in it
  const mine = stored<Record<string, string[]>>(VERB_CATS, {});
  const saveFavs = () => localStorage.setItem(VERB_FAVS, JSON.stringify([...favs]));
  const saveMine = () => localStorage.setItem(VERB_CATS, JSON.stringify(mine));
  const rerender = () => window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  const builtIn = [...new Set(verbs.map((v) => v.category))];
  const cat: string = (c.state.cat ??= ALL);
  const q = (c.state.q ?? "").toLowerCase();
  // The verbs last run, newest first
  const recent = stored<string[]>(VERB_RECENT, []);
  const inCat = (v: { name: string; category: string }) =>
    cat === ALL || (cat === FAVOURITES ? favs.has(v.name) : cat === RECENT ? recent.includes(v.name) : mine[cat] ? mine[cat].includes(v.name) : v.category === cat);
  let shown = verbs.filter((v) => inCat(v) && (!q || v.label.toLowerCase().includes(q) || v.name.toLowerCase().includes(q)));
  if (cat === RECENT) shown = shown.sort((a, b) => recent.indexOf(a.name) - recent.indexOf(b.name));
  const selected = verbs.find((v) => v.name === c.state.verb) ?? null;
  const run = (name: string) => {
    localStorage.setItem(VERB_RECENT, JSON.stringify([name, ...recent.filter((n) => n !== name)].slice(0, RECENT_KEPT)));
    net.ui("adminverbs", "invoke", { verb: name, id: c.state.target ?? null, admin_token: c.data.adminToken });
  };

  const catButton = (n: string, extra?: HTMLElement) => h("div", { class: "row" }, h("button", { class: n === cat ? "selected" : "", style: "flex:1;text-align:left", onclick: () => { c.state.cat = n; rerender(); } }, n), extra ?? "");
  const newCat = h("input", { placeholder: "New category...", "data-key": "newcat", style: "width:100%" }) as HTMLInputElement;
  newCat.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !newCat.value.trim() || mine[newCat.value.trim()]) return;
    mine[newCat.value.trim()] = [];
    saveMine();
    rerender();
  });
  const left = h("div", { "data-scroll": "verbcats", style: "width:170px;flex:0 0 auto;overflow:auto;border-right:1px solid var(--border);padding-right:4px" },
    h("h3", null, "Categories"),
    catButton(ALL), catButton(FAVOURITES), catButton(RECENT),
    ...Object.keys(mine).map((n) => catButton(n, h("button", { title: "delete this category", onclick: () => { delete mine[n]; saveMine(); if (c.state.cat === n) c.state.cat = ALL; rerender(); } }, "x"))),
    newCat,
    h("hr"),
    ...builtIn.map((n) => catButton(n)),
  );

  const middle = h("div", { "data-scroll": "verblist", style: "flex:1;overflow:auto;padding:0 4px" },
    q ? h("div", { class: "dim" }, `${shown.length} found for "${c.state.q}"${cat === ALL ? "" : ` in ${cat}`}`) : "",
    ...shown.flatMap((v, i) => [
      // All of them, or a search: under a heading for each category, as they're sorted by it
      (cat === ALL || q) && cat !== RECENT && v.category !== shown[i - 1]?.category ? h("h3", { style: "margin:8px 0 2px" }, v.category) : "",
      h("div", { class: "row" },
        h("button", { title: favs.has(v.name) ? "unfavourite" : "favourite", onclick: () => { if (favs.has(v.name)) favs.delete(v.name); else favs.add(v.name); saveFavs(); rerender(); } }, favs.has(v.name) ? "★" : "☆"),
        h("button", { class: v.name === c.state.verb ? "selected" : "", style: "flex:1;text-align:left", title: `${v.category}: double-click to run`, onclick: () => { c.state.verb = v.name; rerender(); }, ondblclick: () => run(v.name) }, v.label, cat !== ALL && !q && cat !== v.category ? h("span", { class: "dim" }, `  ${v.category}`) : ""),
      ),
    ]),
    shown.length ? "" : h("div", { class: "dim" }, "No verbs here."),
  );

  const tfilter = h("input", { placeholder: "Filter targets", "data-key": "tq", value: c.state.tq ?? "", style: "width:100%" }) as HTMLInputElement;
  tfilter.addEventListener("input", () => { c.state.tq = tfilter.value; rerender(); });
  const tq = (c.state.tq ?? "").toLowerCase();
  const table = h("table", null, h("tr", null, h("th", null, "Name"), h("th", null, "Job"), h("th", null, "Userkey")));
  for (const t of c.data.targets as { id: number; name: string; job: string; userkey: string }[]) {
    if (tq && !`${t.name} ${t.job} ${t.userkey}`.toLowerCase().includes(tq)) continue;
    table.append(h("tr", { class: t.id === c.state.target ? "selected" : "", style: `cursor:pointer;${t.id === c.state.target ? "background:var(--accent);color:#fff" : ""}`, onclick: () => { c.state.target = c.state.target === t.id ? null : t.id; rerender(); } },
      h("td", null, t.name), h("td", null, t.job), h("td", null, t.userkey)));
  }
  const addTo = Object.keys(mine).length && selected
    ? h("select", { onchange: (e: Event) => { const n = (e.target as HTMLSelectElement).value; if (n && !mine[n].includes(selected.name)) { mine[n].push(selected.name); saveMine(); rerender(); } } },
      h("option", { value: "" }, "Add to category..."), ...Object.keys(mine).map((n) => h("option", { value: n }, n)))
    : "";
  const right = h("div", { "data-scroll": "verbtarget", style: "width:300px;flex:0 0 auto;overflow:auto;border-left:1px solid var(--border);padding-left:4px;display:flex;flex-direction:column" },
    h("div", { class: "section" },
      h("h3", null, selected ? selected.label : "No verb selected"),
      selected ? h("div", { class: "dim" }, `${selected.category} (${selected.name})`) : "",
      h("div", { class: "row" },
        h("button", { disabled: !selected, onclick: () => selected && run(selected.name) }, c.state.target ? "Run on target" : "Run"),
        c.state.target ? h("button", { onclick: () => { c.state.target = null; rerender(); } }, "Clear target") : "",
        addTo,
      ),
    ),
    h("div", { class: "row" }, h("b", null, "Target"), h("button", { onclick: () => c.act("refresh") }, "Refresh")),
    tfilter, table,
  );
  c.body.append(h("div", { style: "display:flex;gap:4px;height:480px" }, left, middle, right));
}
