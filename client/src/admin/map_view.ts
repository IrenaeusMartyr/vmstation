// The admin panel's map: the game's own view of a place, looked at through a camera that is not in the round. The
// arrows or WASD pan it. A click lists what can be done to what is under the mouse, Shift and a click examines it, and
// a double click follows it
import Phaser from "phaser";
import { NORTH, SOUTH, EAST, WEST, type AdminPanelPacket, type FramePacket, type FxPacket, type HelloPacket, type HudPacket, type RadialPacket, type RunechatPacket } from "@vmstation/shared";
import { h } from "../ui/dom";
import { net } from "../game/net";
import { MapScene, mapHooks } from "../game/map";
import { setContextPos } from "../game/context_menu";
import { sound } from "../game/sound";

const PAN_KEYS: Readonly<Record<string, number>> = {
  ArrowUp: NORTH, ArrowDown: SOUTH, ArrowLeft: WEST, ArrowRight: EAST,
  KeyW: NORTH, KeyS: SOUTH, KeyA: WEST, KeyD: EAST,
};

/** The tools that work where the map looks, and what they ask for */
const TOOLS: [label: string, verb: string, title: string][] = [
  ["Go to area", "admin_jumptoarea", "Look at an area"],
  ["Go to player", "admin_jumptokey", "Look at a player"],
  ["Go to mob", "admin_jumptomob", "Look at a mob"],
  ["Spawn", "admin_spawn", "Spawn something at the middle of the map"],
  ["Build mode", "togglebuildmodeself", "Build with the buttons at the top left of the map"],
  ["View range", "toggle_view_range", "See more or less of the map at once"],
];

export class MapView {
  private scene: MapScene | null = null;
  private readonly pending: ((s: MapScene) => void)[] = [];
  private readonly place = h("span", { class: "admin-place" });
  private readonly levels = h("select", { title: "Level", onchange: () => net.ui("panel", "level", { z: Number(this.levels.value) }) });
  private readonly held = new Set<string>();

  constructor(private readonly pane: HTMLElement, hello: HelloPacket | null) {
    const view = h("div", { class: "admin-map-view" });
    const hint = h("div", { class: "hover-hint", hidden: true });
    pane.append(
      h("div", { class: "admin-map-tools" }, this.levels, ...TOOLS.map(([label, verb, title]) => h("button", { title, onclick: () => net.verb(verb) }, label)),
        h("button", { title: "Show or hide the dark", onclick: () => net.ui("panel", "darkness") }, "Darkness"), this.place),
      view,
    );
    view.append(hint);
    new Phaser.Game({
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
    if (f.eye) sound.listener = { x: f.eye.x, y: f.eye.y };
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
