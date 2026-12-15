// The game page. Builds the layout (map | stat + chat), starts phaser, wires the network up
import "../styles/base.css";
import "../styles/game.css";
import "../styles/ui-themes.css";
import "../styles/goonchat-white.css";
import "../styles/goonchat-dark.css";
import Phaser from "phaser";
import { S2C, C2S, ChatType, type FramePacket, type ChatMessage, type HudPacket, type StatTab, type LobbyPacket, type UIWindowPacket, type SoundPacket, type FxPacket, type RadialPacket, type HelloPacket, type RunechatPacket, type ClientPrefsPacket } from "@vmstation/shared";
import { h, clear } from "../ui/dom";
import { IN_PANEL, net } from "./net";
import { MapScene, mapHooks } from "./map";
import { chat } from "./chat";
import { stat } from "./stat";
import { lobby } from "./lobby";
import { windows, registerWindow } from "./windows";
import { sound } from "./sound";
import { iconDataUrl } from "./icons";
import { input } from "./input";
import "./kinds";
import "./admin_kinds";
import "./kinds_machines";
import "./kinds_paper";
import "./kinds_language";
import "./kinds_religion";
import "./kinds_greed";
import "./kinds_toys";
import "./kinds_ntos";
import "./kinds_mining";
import "./kinds_launchpad";
import "./kinds_schedule";
import { askText, openLink } from "./dialogs";

let hello: HelloPacket | null = null;
let scene: MapScene | null = null;
const pendingFrames: FramePacket[] = [];

// ---- layout ----
const app = document.getElementById("app")!;
const mapPane = h("div", { class: "map-pane" });
/** The name of whatever the mouse is over, at the map's bottom left */
const hoverHint = h("div", { class: "hover-hint", hidden: true });
mapPane.append(hoverHint);
const statPane = h("div", { class: "stat-pane" });
const chatPane = h("div", { class: "chat-pane" });
// The classic skin button row: rules, wiki, source, bug report. Filled in once the server says hello
const linkBar = h("div", { class: "link-bar" });
const side = h("div", { class: "side" }, linkBar, statPane, h("div", { class: "splitter-h" }), chatPane);
const windowsLayer = h("div", { class: "windows" });
// The web admin panel (/admin): the admin panel docked at the left, beside the map
const panelDock = IN_PANEL ? h("div", { class: "panel-dock" }) : null;
app.append(h("div", { class: "layout" }, ...(panelDock ? [panelDock] : []), mapPane, h("div", { class: "splitter-v" }), side), windowsLayer);
windows.mount(windowsLayer);
if (panelDock) windows.setDock(panelDock);
stat.mount(statPane);
chat.mount(chatPane);
lobby.mount(mapPane);

// Remember splitter positions
const saved = JSON.parse(localStorage.getItem("vm-layout") ?? "{}");
if (saved.side) side.style.width = `${saved.side}px`;
if (saved.stat) statPane.style.height = `${saved.stat}px`;
function saveLayout() {
  localStorage.setItem("vm-layout", JSON.stringify({ side: side.offsetWidth, stat: statPane.offsetHeight }));
}

// Drag the vertical bar to resize the right side, the horizontal one to move the stat/chat split
const vbar = app.querySelector(".splitter-v") as HTMLElement;
vbar.addEventListener("mousedown", (e) => {
  e.preventDefault();
  const move = (m: MouseEvent) => {
    side.style.width = `${Math.max(260, Math.min(window.innerWidth - 320, window.innerWidth - m.clientX))}px`;
    game.scale.refresh();
  };
  const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); saveLayout(); };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
});
const hbar = side.querySelector(".splitter-h") as HTMLElement;
hbar.addEventListener("mousedown", (e) => {
  e.preventDefault();
  // From the stat pane's own top (the link bar sits above it), keeping the bar where it was grabbed
  const top = statPane.getBoundingClientRect().top;
  const grab = e.clientY - statPane.getBoundingClientRect().bottom;
  const room = side.getBoundingClientRect().bottom - top - hbar.offsetHeight;
  const move = (m: MouseEvent) => { statPane.style.height = `${Math.max(60, Math.min(room - 120, m.clientY - grab - top))}px`; };
  const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); saveLayout(); };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
});

// ---- loading / reconnecting overlay ----
// a little screen with the logo, some flavour text and (when reconnecting) a countdown + retry button
const FLAVOUR = [
  "Spawning space carp...", "Charging the SMES...", "Hiding the nuke disk...", "Teaching the clown to read...",
  "Polishing the supermatter (don't)...", "Filling the canisters with plasma...", "Losing the captain's spare ID...",
  "Feeding Runtime...", "Bolting the armory...", "Spacing the clown...",
];
const overlay = h("div", { class: "overlay" });
document.body.append(overlay);
let overlayTimer: number | null = null;
function showOverlay(big: string, small = "", opts: { retry?: boolean; signin?: boolean } = {}) {
  clear(overlay);
  const flavour = h("div", { class: "flavour" }, FLAVOUR[Math.floor(Math.random() * FLAVOUR.length)]);
  const count = h("div", { class: "small" });
  overlay.append(
    h("img", { class: "logo", src: "/favicon.png", alt: "" }),
    h("div", { class: "big" }, big),
    h("div", { class: "spinner" }),
    h("div", { class: "small" }, small),
    count,
    flavour,
    h("div", { class: "row" },
      opts.retry ? h("button", { onclick: () => net.retryNow() }, "Reconnect now") : null,
      opts.signin ? h("button", { onclick: () => (location.href = "/signin") }, "Back to sign in") : null,
    ),
  );
  overlay.style.display = "flex";
  if (overlayTimer) window.clearInterval(overlayTimer);
  let tick = 0;
  overlayTimer = window.setInterval(() => {
    if (++tick % 4 === 0) flavour.textContent = FLAVOUR[Math.floor(Math.random() * FLAVOUR.length)];
    if (opts.retry && net.attempts) {
      const secs = Math.max(0, Math.ceil((net.nextRetryAt - Date.now()) / 1000));
      count.textContent = `attempt ${net.attempts}${secs ? `, trying again in ${secs}s` : ", trying now..."}`;
    }
  }, 500);
}
function hideOverlay() {
  overlay.style.display = "none";
  if (overlayTimer) window.clearInterval(overlayTimer);
  overlayTimer = null;
}
showOverlay("Connecting to the station...", "Loading Space Station 13");
let rebooting = false;
net.onStatus = (s, detail) => {
  if (s === "connected") {
    hideOverlay();
    chat.doneLoading();
    rebooting = false;
  } else if (s === "reconnecting") {
    showOverlay(rebooting ? "The server is rebooting for the next round..." : "Connection lost. Reconnecting...", detail ?? "hang tight, you'll be back in a sec", { retry: true, signin: true });
    scene?.clearAll();
  } else if (s === "dead") showOverlay("Disconnected.", detail ?? "", { signin: true });
};

// ---- phaser ----
const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: mapPane,
  pixelArt: true,
  backgroundColor: "#000000",
  scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
  scene: [MapScene],
  input: { mouse: { preventDefaultWheel: false } },
  disableContextMenu: true,
});
// The panel's dock resizes from its edge, which the window's resize event doesn't see
if (panelDock) {
  new ResizeObserver(() => {
    game.scale.getParentBounds();
    game.scale.refresh();
  }).observe(mapPane);
}
mapHooks.ready = (s) => {
  scene = s;
  scene.events.on("contextmenu", (pos: { x: number; y: number }) => (contextPos = pos));
  scene.events.on("hovername", (name: string) => {
    hoverHint.textContent = name;
    hoverHint.hidden = !name;
  });
  // change_view(): with auto_fit_viewport the map pane follows the view
  scene.events.on("viewsize", () => autoFitViewport && window.setTimeout(fitViewport, 1000));
  if (pendingPrefs) {
    scene.hud.setStyle(pendingPrefs.uiStyle);
    scene.setAmbientOcclusion(pendingPrefs.ambientOcclusion);
  }
  if (hello) scene.setViewSize(hello.viewWidth, hello.viewHeight);
  if (hello) scene.setParallax(hello.parallax);
  for (const f of pendingFrames.splice(0)) scene.applyFrame(f);
};

// ---- network handlers ----
net.on(S2C.hello, (d: HelloPacket) => {
  hello = d;
  document.title = tabTitle();
  linkBar.replaceChildren(...([["Changelog", ""], ["Rules", d.links.rules], ["Wiki", d.links.wiki], ["Source", d.links.sourceCode], ["Discord", d.links.discord], ["Report a Bug", d.links.bugReport]] as const)
    .filter(([label, url]) => label === "Changelog" || url)
    .map(([label, url]) => h("button", { class: label === "Report a Bug" ? "bug" : "", onclick: () => (url ? openLink(url, label) : void showChangelog()) }, label)));
  scene?.setViewSize(d.viewWidth, d.viewHeight);
  scene?.setParallax(d.parallax);
  scene?.clearAll();
  maybeShowChangelog();
  input.setHotkeys(d.hotkeys);
});
net.on(S2C.macro, (d: { hotkeys: boolean }) => input.setHotkeys(d.hotkeys));
// The preferences the client applies itself
let autoFitViewport = false;
/** world.fps: the server's tick rate, what a client fps of 0 syncs with */
const WORLD_FPS = 20;
/** Prefs that came before the map scene was ready */
let pendingPrefs: ClientPrefsPacket | null = null;
/** client.fps: the frame rate the map draws at; 0 is the server's own rate (world.fps) */
function setFps(fps: number) {
  const loop = game.loop as Phaser.Core.TimeStep & { _limitRate: number };
  loop.fpsLimit = fps > 0 ? fps : WORLD_FPS;
  loop.hasFpsLimit = true;
  loop._limitRate = 1000 / loop.fpsLimit;
}
/** fit_viewport(): the map pane as wide as the view's aspect ratio makes its height, the side panel taking the rest */
function fitViewport() {
  if (!scene) return;
  const desired = Math.round(mapPane.clientHeight * (scene.viewW / scene.viewH));
  if (mapPane.clientWidth === desired) return;
  side.style.width = `${Math.max(260, window.innerWidth - desired - vbar.offsetWidth)}px`;
  game.scale.refresh();
  saveLayout();
}
net.on(S2C.clientPrefs, (d: ClientPrefsPacket) => {
  scene?.hud.setStyle(d.uiStyle);
  scene?.setAmbientOcclusion(d.ambientOcclusion);
  setFps(d.fps);
  autoFitViewport = d.autoFitViewport;
  sound.setAdminMusicVolume(d.adminMusicVolume);
  chat.setMusicVolume(d.adminMusicVolume);
  pendingPrefs = d;
});
net.on(S2C.fitViewport, () => fitViewport());
net.on(S2C.inputGet, (d: { id: number }) => net.send(C2S.inputText, { id: d.id, text: chat.inputBoxText() }));
net.on(S2C.inputSet, (d: { text: string }) => chat.setInputText(d.text ?? ""));
// window_flash(): the tab's title blinks until the player looks at it
net.on(S2C.windowFlash, () => {
  if (document.hidden || !document.hasFocus()) flashTab("(!)");
});
// world.name: the station's name is the tab's title
net.on(S2C.stationName, (d: { name: string }) => {
  if (hello) hello.stationName = d.name;
  if (!flashTimer) document.title = tabTitle();
});
// client.mouse_pointer_icon: the icon's "all" state over the map, or the default pointer
net.on(S2C.mousePointer, (d: { icon: string | null }) => {
  if (!d.icon) {
    mapPane.style.cursor = "";
    return;
  }
  void iconDataUrl(d.icon, "all").then((url) => {
    if (url) mapPane.style.cursor = `url(${url}) 16 16, auto`;
  });
});
net.on(S2C.parallaxPref, (d: { layers: number }) => scene?.setParallaxLayers(d.layers));
net.on(S2C.frame, (f: FramePacket) => {
  if (!scene) {
    pendingFrames.push(f);
    return;
  }
  scene.applyFrame(f);
  if (f.eye) {
    sound.listener = { x: f.eye.x, y: f.eye.y };
    sound.updateJukebox();
  }
  if (f.eye || f.add) lobby.show(false);
});
net.on(S2C.chat, (msgs: ChatMessage[]) => {
  chat.add(msgs);
});
net.on(S2C.chatEhjax, (data: string) => chat.ehjaxCallback(data));
net.on(S2C.hud, (d: HudPacket) => scene?.hud.set(d));
net.on(S2C.stat, (tabs: StatTab[]) => stat.set(tabs));
net.on(S2C.lobby, (d: LobbyPacket) => {
  lobby.set(d);
  // The lobby packet only comes when you're not in a mob on the map
  if (!scene?.atoms.size) lobby.show(true);
});
net.on(S2C.uiOpen, (w: UIWindowPacket) => windows.open(w));
net.on(S2C.uiUpdate, (u: { id: string; data: unknown }) => windows.update(u.id, u.data));
net.on(S2C.uiClose, (u: { id: string }) => windows.close(u.id));
net.on(S2C.sound, (s: SoundPacket) => void sound.play(s));
net.on(S2C.fx, (f: FxPacket) => scene?.fx(f));
net.on(S2C.radial, (r: RadialPacket) => scene?.radial.apply(r));
net.on(S2C.runechat, (r: RunechatPacket) => scene?.runechat(r));
net.on(S2C.kicked, (k: { reason: string; reconnect?: boolean; banned?: boolean }) => {
  if (k.reconnect) {
    rebooting = true;
    return;
  }
  net.noReconnect = true;
  showOverlay(k.banned ? "You have been banned." : "You were disconnected.", k.reason, { signin: true });
  if (k.banned) setTimeout(() => (location.href = "/signin"), 4000);
});
net.on("open:link", (d: { url: string }) => openLink(d.url));
net.on("open:say", (d: { mode: any }) => chat.focus(d.mode));
net.on("open:changelog", () => void showChangelog());
net.on("ai:announce", async () => {
  const t = await askText("A.I. Announcement (read out loud to the station):");
  if (t) net.verb("ai_announce", { text: t });
});
type ContextItem = { label: string; verb: string; args?: Record<string, unknown> };
net.on("context", (d: { id: number; name: string; items: ContextItem[]; atoms?: { id: number; name: string; items: ContextItem[] }[] }) => showContext(d));

// ---- right click menu ----
/** The game's view on the page, which menus stay inside */
function viewBounds(): DOMRect {
  const r = mapPane.getBoundingClientRect();
  return r.width && r.height ? r : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}
/** Moves a fixed menu back inside the game's view */
function keepInView(el: HTMLElement) {
  const bounds = viewBounds();
  const r = el.getBoundingClientRect();
  let left = r.left;
  let top = r.top;
  if (r.right > bounds.right) left = bounds.right - r.width;
  if (r.bottom > bounds.bottom) top = bounds.bottom - r.height;
  el.style.left = `${Math.max(bounds.left, left)}px`;
  el.style.top = `${Math.max(bounds.top, top)}px`;
}
let contextPos = { x: 0, y: 0 };
let contextEl: HTMLElement | null = null;
function showContext(d: { name: string; items: ContextItem[]; atoms?: { id: number; name: string; items: ContextItem[] }[] }) {
  contextEl?.remove();
  const el = h("div", { class: "context-menu", style: { left: `${contextPos.x}px`, top: `${contextPos.y}px` } });
  const verbLink = (it: ContextItem) => h("a", { onclick: () => { net.verb(it.verb, it.args ?? {}); el.remove(); } }, it.label);
  if (!d.atoms || d.atoms.length < 2) {
    el.append(h("div", { class: "head" }, d.name), ...d.items.map(verbLink));
  } else {
    // Several things on the tile: one entry each, its verbs in a submenu (BYOND's right click)
    for (const a of d.atoms) {
      const sub = h("div", { class: "context-menu sub" }, ...a.items.map(verbLink));
      el.append(h("div", { class: "entry" }, h("span", null, a.name), h("span", { class: "arrow" }, "\u25B8"), sub));
    }
  }
  document.body.append(el);
  keepInView(el);
  // a submenu opens to the left, or higher up, when it would leave the game's view
  for (const entry of el.querySelectorAll<HTMLElement>(".entry")) {
    entry.addEventListener("mouseenter", () => {
      const sub = entry.querySelector<HTMLElement>(".sub");
      if (!sub) return;
      sub.style.left = sub.style.right = sub.style.top = "";
      const bounds = viewBounds();
      const r = sub.getBoundingClientRect();
      if (r.right > bounds.right) {
        sub.style.left = "auto";
        sub.style.right = "100%";
      }
      if (r.bottom > bounds.bottom) sub.style.top = `${Math.max(bounds.top - entry.getBoundingClientRect().top, bounds.bottom - r.bottom - 1)}px`;
    });
  }
  contextEl = el;
  setTimeout(() => window.addEventListener("mousedown", function close(e) {
    if (!el.contains(e.target as Node)) {
      el.remove();
      window.removeEventListener("mousedown", close);
    }
  }), 0);
}


// ---- browser integration: tab notifications for ahelps, defibs, cloning etc ----
/** The tab's title: the station's name (world.name), else the configured title */
function tabTitle() {
  return hello?.stationName || hello?.tabTitle || hello?.serverName || document.title;
}
let flashTimer: number | null = null;
/** The title blinks until the player comes back to the tab */
function flashTab(text: string) {
  if (flashTimer) return;
  let on = false;
  flashTimer = window.setInterval(() => {
    document.title = (on = !on) ? `${text} ${tabTitle()}` : tabTitle();
  }, 800);
}
function stopFlash() {
  if (!flashTimer || document.hidden || !document.hasFocus()) return;
  window.clearInterval(flashTimer);
  flashTimer = null;
  document.title = tabTitle();
}
window.addEventListener("focus", stopFlash);
document.addEventListener("visibilitychange", stopFlash);

// ---- changelog, shown when you join if there's something new ----
async function showChangelog() {
  const md = await fetch("/api/changelog").then((r) => r.text());
  windows.open({ id: "changelog", kind: "markdown", title: "Changelog", width: 560, height: 520, data: { md } });
  // Read: remember it for this player on the server, and un-bold the button
  if (hello?.changelogHash && hello.lastChangelog !== hello.changelogHash) {
    hello.lastChangelog = hello.changelogHash;
    net.verb("changelog_seen", { hash: hello.changelogHash });
  }
  changelogButton()?.classList.remove("new");
}
/**
 * A player's very first visit opens the changelog once. After that it never pops up by itself: like the original
 * (client/New), the Changelog button goes bold when there's something they haven't read
 */
function maybeShowChangelog() {
  if (!hello?.changelogHash) return;
  if (!hello.lastChangelog) {
    // Already read one on this browser before the server kept track: count that as their once
    if (localStorage.getItem("vm-changelog-seen")) {
      localStorage.removeItem("vm-changelog-seen");
      net.verb("changelog_seen", { hash: "read-before" });
      hello.lastChangelog = "read-before";
    } else return void showChangelog();
  }
  if (hello.lastChangelog !== hello.changelogHash) changelogButton()?.classList.add("new");
}
function changelogButton() {
  return [...linkBar.querySelectorAll("button")].find((b) => b.textContent === "Changelog") ?? null;
}

/** Tiny markdown renderer for the changelog and books (headers, lists, bold, italics, links) */
export function renderMarkdown(md: string): HTMLElement {
  const out = h("div");
  const inline = (t: string) =>
    t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>").replace(/`(.+?)`/g, "<code>$1</code>")
      .replace(/\[(.+?)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  let list: HTMLElement | null = null;
  for (const line of md.split("\n")) {
    const m = line.match(/^(#{1,4})\s+(.*)/);
    if (m) {
      list = null;
      out.append(h(`h${Math.min(4, m[1].length + 1)}` as "h2", { html: inline(m[2]) }));
    } else if (/^\s*[-*]\s+/.test(line)) {
      if (!list) out.append((list = h("ul")));
      list.append(h("li", { html: inline(line.replace(/^\s*[-*]\s+/, "")) }));
    } else if (line.trim()) {
      list = null;
      out.append(h("p", { html: inline(line) }));
    } else list = null;
  }
  return out;
}
registerWindow("markdown", (c) => c.body.append(renderMarkdown(String(c.data.md ?? ""))));


// Browsers don't let you play audio until you click something
window.addEventListener("mousedown", () => sound.ctx?.resume(), { once: true });

// Poke around from the browser console: vm.scene().atoms etc
(window as any).vm = { scene: () => scene, net, windows, chat };

input.install();
// F2: .screenshot auto, saving the game view without asking where (the original's Shift check read "shift", a key
// name that never comes, so it always saved automatically)
input.onScreenshot = () => {
  scene?.game.renderer.snapshot((img) => {
    if (!(img instanceof HTMLImageElement)) return;
    const a = document.createElement("a");
    a.href = img.src;
    a.download = `screenshot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
    a.click();
  });
};
// Alt-click is a game action (list a tile's contents, open bags): stop the browser turning alt+mousedown into a
// text selection or a native drag of whatever's under the pointer, and stop native drags of images and the canvas
window.addEventListener("mousedown", (e) => {
  const t = e.target as HTMLElement | null;
  if (e.altKey && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) e.preventDefault();
}, true);
window.addEventListener("dragstart", (e) => {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === "IMG" || t.tagName === "CANVAS" || (e.altKey && !t.draggable))) e.preventDefault();
}, true);

// Sound unlocks on the first click or key press (browsers block it until then)
sound.unlockOnGesture();
net.connect();
