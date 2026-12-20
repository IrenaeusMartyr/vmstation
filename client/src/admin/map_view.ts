// The admin panel's map: the game's own view of a place, looked at through a camera that is not in the round. The
// arrows or WASD pan it. It is used as an AI uses its cameras: a click works a door, a machine or a console, Shift, Ctrl
// and Alt do to it what they do for an AI, and a click on a camera looks through that one. A click on anything else
// opens its window or examines it. The right button lists what can be done to a thing, a double click follows
// somebody, and a ghost dragged onto a mob puts its player in it
import Phaser from "phaser";
import { NORTH, SOUTH, EAST, WEST, type AdminPanelPacket, type FramePacket, type FxPacket, type HelloPacket, type HudPacket, type RadialPacket, type RunechatPacket } from "@vmstation/shared";
import { h } from "../ui/dom";
import { net } from "../game/net";
import { MapScene, mapHooks } from "../game/map";
import { setContextPos } from "../game/context_menu";

const PAN_KEYS: Readonly<Record<string, number>> = {
  ArrowUp: NORTH, ArrowDown: SOUTH, ArrowLeft: WEST, ArrowRight: EAST,
  KeyW: NORTH, KeyS: SOUTH, KeyA: WEST, KeyD: EAST,
};

/** The tools that work where the map looks, and what they ask for */
const TOOLS: [label: string, verb: string, title: string][] = [
  ["Go to area", "admin_jumptoarea", "Look at an area"],
  ["Go to player", "admin_jumptokey", "Look at a player"],
  ["Go to mob", "admin_jumptomob", "Look at a mob"],
  ["Spawn", "admin_spawn", "Spawn something where you next click on the map"],
  ["Build mode", "togglebuildmodeself", "Build with the buttons at the top left of the map"],
  ["View range", "toggle_view_range", "See more or less of the map at once"],
];

const HELP = "Click a door, a machine or a camera to use it, and anything else to open its window or examine it. Airlocks: Shift opens and closes, Ctrl bolts, Alt electrifies, Ctrl+Shift is emergency access. Right-click for the menu (Emag, View Variables and more), double-click somebody to follow them, drag a ghost onto a mob to put that player in it";

export class MapView {
  private scene: MapScene | null = null;
  private readonly pending: ((s: MapScene) => void)[] = [];
  private readonly place = h("span", { class: "admin-place" });
  private readonly network = h("button", { title: "Choose the camera network to go through", onclick: () => net.ui("panel", "network") });
  private readonly camera = h("button", { title: "Choose a camera of this network", onclick: () => net.ui("panel", "camera") });
  private readonly levels = h("select", { title: "Level", onchange: () => net.ui("panel", "level", { z: Number(this.levels.value) }) });
  private readonly held = new Set<string>();
  private readonly game: Phaser.Game;

  constructor(private readonly pane: HTMLElement, hello: HelloPacket | null) {
    const view = h("div", { class: "admin-map-view" });
    const hint = h("div", { class: "hover-hint", hidden: true });
    pane.append(
      h("div", { class: "admin-map-tools" }, this.levels, ...TOOLS.map(([label, verb, title]) => h("button", { title, onclick: () => net.verb(verb) }, label)),
        h("button", { title: "Show or hide the dark", onclick: () => net.ui("panel", "darkness") }, "Darkness"),
        h("button", { title: "Whether clicks use what they land on", onclick: () => net.verb("toggle_AI_interact") }, "Use devices on/off"),
        h("span", { class: "admin-feeds" }, this.network,
          h("button", { title: "The camera before this one", onclick: () => net.ui("panel", "last_camera") }, "\u25C0"), this.camera,
          h("button", { title: "The next camera", onclick: () => net.ui("panel", "next_camera") }, "\u25B6")),
        h("i", { class: "fas fa-question-circle admin-map-help", title: HELP }), this.place),
      view,
    );
    view.append(hint);
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: view,
      pixelArt: true,
      backgroundColor: "#000000",
      scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
      scene: [MapScene],
      input: { mouse: { preventDefaultWheel: false } },
      disableContextMenu: true,
    });
    // Where a click's menu opens: the server answers a left click with one too
    view.addEventListener("pointerup", (e) => setContextPos({ x: e.clientX, y: e.clientY }), true);
    mapHooks.ready = (s) => {
      this.scene = s;
      s.events.on("hovername", (name: string) => {
        hint.textContent = name;
        hint.hidden = !name;
      });
      if (hello) {
        s.setViewSize(hello.viewWidth, hello.viewHeight);
        s.setParallax(hello.parallax);
      }
      for (const f of this.pending.splice(0)) f(s);
    };
    window.addEventListener("keydown", (e) => this.key(e, true));
    window.addEventListener("keyup", (e) => this.key(e, false));
    window.addEventListener("blur", () => this.release());
  }

  private with(f: (s: MapScene) => void) {
    if (this.scene) f(this.scene);
    else this.pending.push(f);
  }

  frame(f: FramePacket) {
    this.with((s) => s.applyFrame(f));
  }
  hud(d: HudPacket) {
    this.with((s) => s.hud.set(d));
  }
  fx(f: FxPacket) {
    this.with((s) => s.fx(f));
  }
  runechat(r: RunechatPacket) {
    this.with((s) => s.runechat(r));
  }
  radial(r: RadialPacket) {
    this.with((s) => s.radial.apply(r));
  }

  /**
   * About to be hidden behind another section. Hidden, the pane measures 0 by 0, and a WebGL canvas resized to that
   * has no framebuffer: the error stops Phaser for good and the map stays black. Asleep, it doesn't resize
   */
  away() {
    this.release();
    if (this.game.loop.running) this.game.loop.sleep();
  }
  /** Shown again: awake, and fitted to the pane as it is now */
  shown() {
    if (!this.game.loop.running) this.game.loop.wake();
    this.game.scale.refresh();
  }

  /** Closed: the server forgets what it has sent, and sends all of it again when the map is opened */
  clear() {
    this.pending.length = 0;
    this.scene?.clearAll();
    this.release();
  }

  setState(d: AdminPanelPacket | null) {
    if (!d) return;
    const at = d.place;
    this.place.textContent = at ? `${at.following ? `Following ${at.following}: ` : ""}${at.area} (${at.x}, ${at.y}, ${at.z})` : "";
    this.network.textContent = `Network: ${d.feed?.network ?? "all"}`;
    this.camera.textContent = d.feed?.camera ?? "Camera...";
    if (this.levels.options.length !== d.levels.length) this.levels.replaceChildren(...d.levels.map((l) => h("option", { value: String(l.z) }, `${l.z}: ${l.name}`)));
    if (at && document.activeElement !== this.levels) this.levels.value = String(at.z);
  }

  private key(e: KeyboardEvent, down: boolean) {
    if (!(e.code in PAN_KEYS)) return;
    if (!down) {
      if (this.held.delete(e.code)) this.pan();
      return;
    }
    const a = document.activeElement as HTMLElement | null;
    if (this.pane.hidden || e.ctrlKey || e.altKey || e.metaKey || (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable))) return;
    e.preventDefault();
    if (e.repeat || this.held.has(e.code)) return;
    this.held.add(e.code);
    this.pan();
  }
  private pan() {
    let dir = 0;
    for (const k of this.held) dir |= PAN_KEYS[k];
    if ((dir & NORTH) && (dir & SOUTH)) dir &= ~(NORTH | SOUTH);
    if ((dir & EAST) && (dir & WEST)) dir &= ~(EAST | WEST);
    net.move(dir);
  }
  private release() {
    if (!this.held.size) return;
    this.held.clear();
    net.move(0);
  }
}
