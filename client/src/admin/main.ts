// The web admin panel (/admin): a page of admin tools that runs the server without being in the game. Its sections are
// the admin windows of the game, opened from the menu at the left and filling the page; what they open in turn (a
// player's options, notes, a question) floats over it. The admin channels, adminhelps and OOC are at the right. The
// map is a section like the rest, and nothing of it is loaded or sent until it is opened.
import "../styles/base.css";
import "../styles/game.css";
import "../styles/ui-themes.css";
import "../styles/goonchat-white.css";
import "../styles/goonchat-dark.css";
import "../styles/admin.css";
import { S2C, C2S, type AdminPanelPacket, type ChatMessage, type ClientPrefsPacket, type ContextPacket, type FramePacket, type FxPacket, type HelloPacket, type HudPacket, type RadialPacket, type RunechatPacket, type SoundPacket, type StatTab, type UIWindowPacket } from "@vmstation/shared";
import { h } from "../ui/dom";
import { net } from "../game/net";
import { chat, type SayMode } from "../game/chat";
import { windows } from "../game/windows";
import { sound } from "../game/sound";
import { adminTabs, type AdminRights } from "../game/admin_kinds";
import { openLink } from "../game/dialogs";
import { showContext } from "../game/context_menu";
import "../game/kinds";
import "../game/kinds_machines";
import "../game/kinds_paper";
import "../game/kinds_language";
import "../game/kinds_toys";
import "../game/kinds_contract";
import "../game/kinds_mining";
import "../game/kinds_launchpad";
import "../game/kinds_atmos";
import "../game/kinds_tgui";
import "../game/kinds_schedule";
import type { MapView } from "./map_view";

/** The window the panel's tabs are in (server/src/admin/admin.ts) */
const PANEL = "admin:panel";
const MAP = "map";

interface Section {
  /** One of the panel window's tabs, or the window the section is */
  id: string;
  label: string;
  icon: string;
  needs: (can: AdminRights) => boolean;
  /** Asks the server for the section's window. The tabs are in a window that is always there */
  open?: () => void;
}
const tab = (id: string, icon: string): Section => ({ id, label: id, icon, needs: (can) => adminTabs(can).includes(id) });
const verb = (id: string, label: string, icon: string, name: string, needs: Section["needs"]): Section => ({ id, label, icon, needs, open: () => net.verb(name) });
const action = (id: string, label: string, icon: string, name: string, needs: Section["needs"]): Section => ({ id, label, icon, needs, open: () => net.ui("admin", name) });

const MENU: { heading: string; sections: Section[] }[] = [
  { heading: "Round", sections: [
    tab("Players", "fa-users"),
    tab("Tickets", "fa-life-ring"),
    tab("Verbs", "fa-th-list"),
    tab("Round", "fa-clock"),
    verb("checkantags:panel", "Antagonists", "fa-user-secret", "check_antagonists", (can) => can.admin),
    { id: MAP, label: "Map", icon: "fa-map", needs: (can) => can.admin, open: () => net.ui("panel", "map", { open: true }) },
  ] },
  { heading: "Records", sections: [
    action("admin:logs", "Logs", "fa-list", "logs", (can) => can.admin),
    action("admin:rounds", "Past rounds", "fa-history", "rounds", (can) => can.admin),
    action("messages:panel", "Notes and watchlist", "fa-sticky-note", "messages", (can) => can.admin),
    verb("holder:banpanel", "Ban", "fa-gavel", "ban_panel", (can) => can.ban),
    verb("holder:unbanpanel", "Bans", "fa-unlock", "unban_panel", (can) => can.ban),
    verb("holder:plpanel", "Polls", "fa-poll", "poll_panel", (can) => can.poll),
  ] },
  { heading: "Tools", sections: [
    tab("Fun", "fa-magic"),
    verb("secrets:panel", "Secrets", "fa-eye-slash", "secrets", () => true),
    verb("forceevent", "Events", "fa-bolt", "forceEvent", (can) => can.fun),

  ] },
  { heading: "Server", sections: [
    tab("Server", "fa-server"),
    verb("serverschedule:panel", "Schedule", "fa-calendar", "server_schedule", (can) => can.server),
    verb("holder:editrights", "Permissions", "fa-key", "edit_admin_permissions", (can) => can.permissions),
    tab("Debug", "fa-bug"),
  ] },
];
const SECTIONS = MENU.flatMap((m) => m.sections);
/** The sections that are a window of their own */
const WINDOWS = new Set(SECTIONS.filter((s) => s.open && s.id !== MAP).map((s) => s.id));

// ---- layout ----
const title = h("b", { class: "admin-title" }, "Admin panel");
const status = h("span", { class: "admin-status" });
const who = h("span", { class: "admin-who" });
const menu = h("nav", { class: "admin-menu" });
const dock = h("div", { class: "admin-dock" });
const mapPane = h("div", { class: "admin-map", hidden: true });
const notice = h("div", { class: "admin-notice" }, "Connecting...");
const chatPane = h("aside", { class: "chat-pane admin-chat" });
const bar = h("div", { class: "splitter-v" });
const windowsLayer = h("div", { class: "windows" });
document.getElementById("app")!.append(
  h("div", { class: "admin-layout" },
    h("header", { class: "admin-header" }, title, status, who, h("a", { class: "btn", href: "/game", target: "_blank", rel: "noopener" }, "Join the game")),
    h("div", { class: "admin-body" }, menu, h("main", { class: "admin-main" }, notice, dock, mapPane), bar, chatPane),
  ),
  windowsLayer,
);
const CHAT_WIDTH = "vm-admin-chat";
const savedWidth = Number(localStorage.getItem(CHAT_WIDTH));
if (savedWidth) chatPane.style.width = `${savedWidth}px`;
bar.addEventListener("mousedown", (e) => {
  e.preventDefault();
  const move = (m: MouseEvent) => { chatPane.style.width = `${Math.max(260, Math.min(window.innerWidth - 560, window.innerWidth - m.clientX))}px`; };
  const up = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    localStorage.setItem(CHAT_WIDTH, String(chatPane.offsetWidth));
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
});
windows.mount(windowsLayer);
const MODES: readonly SayMode[] = ["asay", "ooc", "dsay", "msay", "command"];
chat.mount(chatPane, MODES, { idle: "Message the channel at the left, Enter to send", focused: "Enter to send" });

// ---- the sections ----
let hello: HelloPacket | null = null;
let state: AdminPanelPacket | null = null;
let rights: AdminRights | null = null;
/** The section the page shows */
let current = "";

windows.setDock({
  el: dock,
  holds: (id) => id === PANEL || WINDOWS.has(id),
  opened: (id) => {
    if (id !== PANEL) return show(id);
    if (!rights) readRights();
    if (!current) show(sections()[0].id);
  },
});

const sections = () => SECTIONS.filter((s) => rights && s.needs(rights));

function readRights() {
  const before = JSON.stringify(rights);
  rights = (windows.wins.get(PANEL)?.pkt.data as { can?: AdminRights } | undefined)?.can ?? null;
  if (JSON.stringify(rights) !== before) drawMenu();
}

function drawMenu() {
  // Emptied and filled again, the menu would scroll back to the top on every update
  const scroll = menu.scrollTop;
  menu.replaceChildren(...MENU.flatMap((m) => {
    const open = m.sections.filter((s) => rights && s.needs(rights));
    if (!open.length) return [];
    return [h("h3", null, m.heading), ...open.map((s) => h("button", { class: s.id === current ? "selected" : "", onclick: () => choose(s) }, h("i", { class: `fas ${s.icon}` }), " ", s.label, badge(s)))];
  }));
  menu.scrollTop = scroll;
}

/** How many adminhelps are open, beside Tickets */
function badge(s: Section) {
  if (s.id !== "Tickets") return null;
  const open = ((windows.wins.get(PANEL)?.pkt.data as { tickets?: { state: string }[] } | undefined)?.tickets ?? []).filter((t) => t.state === "open").length;
  return open ? h("span", { class: "admin-badge" }, open) : null;
}

/** The menu: a window already here is shown at once, and asked for again so that it is up to date */
function choose(s: Section) {
  if (!s.open || s.id === MAP || windows.wins.has(s.id)) show(s.id);
  s.open?.();
  if (!s.open) net.ui("admin", "refresh");
}

function show(id: string) {
  if (current === MAP && id !== MAP) closeMap();
  current = id;
  const isTab = !WINDOWS.has(id) && id !== MAP;
  if (isTab) windows.setState(PANEL, { tab: id });
  windows.showDocked(id === MAP ? null : isTab ? PANEL : id);
  dock.hidden = id === MAP;
  mapPane.hidden = id !== MAP;
  if (id === MAP) {
    if (map) map.shown();
    else void openMap();
  }
  drawMenu();
}

/** A section's window was closed (by the server, once its job is done): back to the first section */
window.addEventListener("win-closed", (e) => {
  const id = (e as CustomEvent<string>).detail;
  if (id === PANEL) {
    rights = null;
    drawMenu();
    if (current !== MAP) current = "";
    return;
  }
  if (id === current) show(sections()[0]?.id ?? "");
});

// ---- the map ----
let map: MapView | null = null;
/** What arrived for the map before it had loaded */
let waiting: FramePacket[] = [];
async function openMap() {
  const { MapView } = await import("./map_view");
  if (map || current !== MAP) return;
  map = new MapView(mapPane, hello);
  map.setState(state);
  for (const f of waiting.splice(0)) map.frame(f);
}
function closeMap() {
  net.ui("panel", "map", { open: false });
  waiting = [];
  map?.clear();
  map?.away();
}

// ---- network handlers ----
function setNotice(...what: (Node | string)[]) {
  notice.replaceChildren(...what);
  notice.hidden = !what.length;
}
net.onStatus = (s, detail) => {
  if (s === "connected") {
    setNotice();
    sound.stopAll();
    chat.doneLoading();
    return;
  }
  for (const id of [...windows.wins.keys()]) windows.close(id);
  current = "";
  state = null;
  map?.clear();
  map?.away();
  mapPane.hidden = true;
  dock.hidden = false;
  if (s === "dead") setNotice(`Disconnected${detail ? `: ${detail}` : "."}`, h("div", null, h("button", { onclick: () => location.reload() }, "Open the panel here")));
  else setNotice(s === "reconnecting" ? "Connection lost. Reconnecting..." : "Connecting...", h("div", { class: "dim" }, detail ?? ""));
};
net.on(S2C.hello, (d: HelloPacket) => {
  hello = d;
  title.textContent = `${d.serverName} admin panel`;
  document.title = pageTitle();
});
net.on(S2C.adminPanel, (d: AdminPanelPacket) => {
  const before = state;
  state = d;
  who.textContent = d.rank ? `${hello?.displayName ?? ""}, ${d.rank}` : "";
  map?.setState(d);
  if (!d.rank) {
    setNotice("You are de-adminned.", h("div", null, h("button", { onclick: () => net.verb("readmin") }, `Take back your rank (${d.heldRank ?? "none"})`)));
    return;
  }
  if (before && !before.rank) {
    setNotice();
    net.ui("panel", "open");
  }
  // Something took the map somewhere (Jump to Mob, a follow link): the map is shown
  if (d.mapOpen && !before?.mapOpen && current !== MAP) show(MAP);
  else if (!d.mapOpen && before?.mapOpen && current === MAP) show(sections()[0]?.id ?? "");
});
net.on(S2C.uiOpen, (w: UIWindowPacket) => windows.open(w));
net.on(S2C.uiUpdate, (u: { id: string; data: unknown }) => {
  windows.update(u.id, u.data);
  if (u.id !== PANEL) return;
  readRights();
  drawMenu();
});
net.on(S2C.uiClose, (u: { id: string }) => windows.close(u.id));
net.on(S2C.chat, (msgs: ChatMessage[]) => chat.add(msgs));
net.on(S2C.chatEhjax, (data: string) => chat.ehjaxCallback(data));
net.on(S2C.clientPrefs, (d: ClientPrefsPacket) => {
  sound.setAdminMusicVolume(d.adminMusicVolume);
  chat.setMusicVolume(d.adminMusicVolume);
});
net.on(S2C.stat, (tabs: StatTab[]) => {
  const lines = tabs.find((t) => t.name === "Status")?.lines ?? [];
  status.replaceChildren(...lines.map(([k, v]) => h("span", null, `${k}: `, h("b", null, v))));
});
net.on(S2C.sound, (s: SoundPacket) => void sound.play(s));
net.on(S2C.ping, (d: { id: number }) => net.send(C2S.ping, { id: d.id }));
net.on(S2C.windowFlash, () => {
  if (document.hidden || !document.hasFocus()) flashTab();
});
net.on(S2C.kicked, (k: { reason: string; reconnect?: boolean }) => {
  if (k.reconnect) return;
  net.noReconnect = true;
  setTimeout(() => setNotice(k.reason, h("div", null, h("a", { class: "btn", href: "/admin" }, "Open the panel again"))), 0);
});
net.on("open:link", (d: { url: string }) => openLink(d.url));
net.on(S2C.frame, (f: FramePacket) => {
  if (current !== MAP) return;
  if (map) map.frame(f);
  else waiting.push(f);
});
net.on(S2C.hud, (d: HudPacket) => map?.hud(d));
net.on(S2C.fx, (f: FxPacket) => map?.fx(f));
net.on(S2C.runechat, (r: RunechatPacket) => map?.runechat(r));
net.on(S2C.radial, (r: RadialPacket) => map?.radial(r));
net.on("context", (d: ContextPacket) => showContext(d, mapPane.getBoundingClientRect()));

// ---- an adminhelp: the tab blinks until it is looked at ----
const pageTitle = () => `${hello?.serverName ?? "/vm/station 13"} admin panel`;
let flashTimer: number | null = null;
function flashTab() {
  if (flashTimer) return;
  let on = false;
  flashTimer = window.setInterval(() => { document.title = (on = !on) ? `(!) ${pageTitle()}` : pageTitle(); }, 800);
}
function stopFlash() {
  if (!flashTimer || document.hidden || !document.hasFocus()) return;
  window.clearInterval(flashTimer);
  flashTimer = null;
  document.title = pageTitle();
}
window.addEventListener("focus", stopFlash);
document.addEventListener("visibilitychange", stopFlash);

sound.unlockOnGesture();
void net.connect();
