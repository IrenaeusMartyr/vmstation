// The map view. a phaser scene that draws whatever the server says we can see.
// No movement prediction on purpose: the server is the boss, we just glide between tiles
// smoothly like byond did. Clicks get pixel perfect hit testing like byond too
import Phaser from "phaser";
import type { AtomSnapshot, Appearance, FramePacket, Overlay, FxPacket } from "@vmstation/shared";
import { SOUTH } from "@vmstation/shared";
import { bindIconScene, loadIcon, metaNow, frameAt, frameIndex, colorToInt, type StateDef } from "./icons";
import { net } from "./net";
import { Hud } from "./hud";

export const TILE = 32;

/** main.ts hooks in here to find out when the scene is up */
export const mapHooks = { ready: (_s: MapScene) => {} };

interface SpriteInfo {
  sprite: Phaser.GameObjects.Sprite;
  icon: string;
  state: string;
  dir: number; // 0 = inherit
  def?: StateDef;
  started: number;
  oneShot: boolean;
  emissive: boolean;
  ov?: Overlay;
  view: AtomView;
}

interface AtomView {
  id: number;
  snap: AtomSnapshot;
  container: Phaser.GameObjects.Container;
  sprites: SpriteInfo[];
  emissive: SpriteInfo[];
  x: number;
  y: number;
  glide: { fx: number; fy: number; tx: number; ty: number; start: number; dur: number } | null;
  flick: { state: string; until: number } | null;
  bubble: Phaser.GameObjects.Text[];
  progress: { bar: Phaser.GameObjects.Graphics; start: number; dur: number } | null;
  /** Status display text and friends (original maptext). Plain text, "\n" for new lines, optional "#rrggbb|" color prefix */
  maptext?: Phaser.GameObjects.Text;
}

/** Tile coords -> world pixel center */
export function tileCenter(x: number, y: number) {
  return { x: (x - 1) * TILE + TILE / 2, y: -(y - 1) * TILE - TILE / 2 };
}

export class MapScene extends Phaser.Scene {
  atoms = new Map<number, AtomView>();
  tiles = new Map<string, Set<number>>();
  worldLayer!: Phaser.GameObjects.Layer;
  hudLayer!: Phaser.GameObjects.Layer;
  hudCam!: Phaser.Cameras.Scene2D.Camera;
  hud!: Hud;
  viewW = 15;
  viewH = 15;
  eye = { x: 0, y: 0, z: 0, follow: undefined as number | undefined };
  visible: FramePacket["visible"] | null = null;
  /** hud icons per atom (only this player's huds see them) */
  private huds = new Map<number, Overlay[]>();
  private mask!: Phaser.GameObjects.Graphics;
  private light!: Phaser.GameObjects.RenderTexture;
  private lightBrush!: Phaser.GameObjects.Image;
  private lastLight = 0;
  /** Something that can change the lighting happened since the last redraw */
  private lightDirty = true; // ugly fix but it should work *IRENAEUS*
  private animated = new Set<SpriteInfo>();
  private dragFrom: { id: number; slot?: string; x: number; y: number } | null = null;
  /** shows/hides lighting (admins and ghosts toggle this) */
  lightingOn = true;
  /** The viewer's lighting_alpha (night vision) */
  lightingAlpha = 255;

  constructor() {
    super("map");
  }

  create() {
    bindIconScene(this);
    this.worldLayer = this.add.layer();
    this.hudLayer = this.add.layer();
    this.cameras.main.setBackgroundColor("#000000");
    this.hudCam = this.cameras.add(0, 0, 10, 10);
    this.hudCam.ignore(this.worldLayer);
    this.cameras.main.ignore(this.hudLayer);
    this.mask = this.add.graphics();
    this.worldLayer.add(this.mask);
    this.mask.setDepth(99000);
    // Lighting: a dark render texture with holes cut out where lights are
    this.makeLightBrush();
    this.light = this.add.renderTexture(0, 0, (this.viewW + 4) * TILE, (this.viewH + 4) * TILE).setOrigin(0, 0);
    this.worldLayer.add(this.light);
    this.light.setDepth(15000);
    this.hud = new Hud(this);
    this.input.mouse?.disableContextMenu();
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.on("pointerup", (p: Phaser.Input.Pointer) => this.onPointerUp(p));
    this.scale.on("resize", () => this.layoutCameras());
    this.layoutCameras();
    mapHooks.ready(this);
  }

  private makeLightBrush() {
    const size = 256;
    const tex = this.textures.createCanvas("lightbrush", size, size)!;
    const ctx = tex.getContext();
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.5, "rgba(255,255,255,0.75)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    tex.refresh();
    this.lightBrush = this.make.image({ key: "lightbrush", add: false });
  }

  setViewSize(w: number, h: number) {
    this.viewW = w;
    this.viewH = h;
    this.light.resize((w + 4) * TILE, (h + 4) * TILE);
    this.layoutCameras();
  }

  /** Fit the 15x15 view into whatever space the map pane has */
  layoutCameras() {
    const W = this.scale.width;
    const H = this.scale.height;
    const zoom = Math.max(0.5, Math.min(W / (this.viewW * TILE), H / (this.viewH * TILE)));
    const vw = Math.floor(this.viewW * TILE * zoom);
    const vh = Math.floor(this.viewH * TILE * zoom);
    const vx = Math.floor((W - vw) / 2);
    const vy = Math.floor((H - vh) / 2);
    for (const cam of [this.cameras.main, this.hudCam]) {
      cam.setViewport(vx, vy, vw, vh);
      cam.setZoom(zoom);
    }
    this.hudCam.centerOn((this.viewW * TILE) / 2, (this.viewH * TILE) / 2);
    this.hud?.layout();
  }

  // ---- the frame packet ----
  applyFrame(f: FramePacket) {
    if (f.remove || f.add || f.update || f.move || f.visible || f.eye) this.lightDirty = true;
    if (f.remove) for (const id of f.remove) this.removeAtom(id);
    if (f.add) for (const a of f.add) this.addAtom(a);
    if (f.update) for (const u of f.update) this.updateAtom(u);
    // med/sec hud icons for this viewer
    if (f.huds) for (const [id, ov] of Object.entries(f.huds)) {
      if (ov.length) this.huds.set(Number(id), ov);
      else this.huds.delete(Number(id));
      const v = this.atoms.get(Number(id));
      if (v) this.rebuild(v);
    }
    if (f.move) for (const m of f.move) this.moveAtom(m.id, m.x, m.y, m.glide, m.dir);
    if (f.view && (f.view.w !== this.viewW || f.view.h !== this.viewH)) {
      this.setViewSize(f.view.w, f.view.h);
      this.hud.layout();
      this.lightDirty = true;
    }
    if (f.lightingAlpha !== undefined) {
      this.lightingAlpha = f.lightingAlpha;
      this.lightDirty = true;
    }
    if (f.visible) {
      this.visible = f.visible;
      this.drawMask();
    }
    if (f.eye) {
      this.eye = { x: f.eye.x, y: f.eye.y, z: f.eye.z, follow: f.eye.follow };
      this.drawMask();
    }
  }

  private tileKey(x: number, y: number) {
    return `${x},${y}`;
  }

  private indexAtom(v: AtomView, add: boolean) {
    const k = this.tileKey(v.x, v.y);
    let s = this.tiles.get(k);
    if (add) {
      if (!s) this.tiles.set(k, (s = new Set()));
      s.add(v.id);
    } else s?.delete(v.id);
  }

  addAtom(a: AtomSnapshot) {
    if (this.atoms.has(a.id)) this.removeAtom(a.id);
    const c = tileCenter(a.x, a.y);
    const container = this.add.container(c.x, c.y);
    this.worldLayer.add(container);
    const v: AtomView = { id: a.id, snap: a, container, sprites: [], emissive: [], x: a.x, y: a.y, glide: null, flick: null, bubble: [], progress: null };
    this.atoms.set(a.id, v);
    this.indexAtom(v, true);
    this.rebuild(v);
  }

  updateAtom(u: Partial<Appearance> & { id: number }) {
    const v = this.atoms.get(u.id);
    if (!v) return;
    // Full appearance comes over the wire, so optional fields that are missing mean "cleared"
    const keep = { id: v.snap.id, x: v.snap.x, y: v.snap.y, z: v.snap.z, turf: v.snap.turf };
    v.snap = { ...keep, ...(u as Appearance) } as AtomSnapshot;
    this.rebuild(v);
  }

  moveAtom(id: number, x: number, y: number, glide: number, dir: number) {
    const v = this.atoms.get(id);
    if (!v) return;
    this.indexAtom(v, false);
    const from = { x: v.container.x, y: v.container.y };
    v.x = x;
    v.y = y;
    v.snap.x = x;
    v.snap.y = y;
    this.indexAtom(v, true);
    const to = tileCenter(x, y);
    if (glide > 0 && Math.abs(from.x - to.x) <= TILE * 2 && Math.abs(from.y - to.y) <= TILE * 2) {
      // One network tick of slack, so the sprite is still gliding when the next step arrives instead of stopping
      v.glide = { fx: from.x, fy: from.y, tx: to.x, ty: to.y, start: performance.now(), dur: glide <= 300 ? glide + 50 : glide };
    } else {
      v.glide = null;
      v.container.setPosition(to.x, to.y);
    }
    if (dir && dir !== v.snap.dir) {
      v.snap.dir = dir;
      this.rebuild(v);
    }
    this.updateDepth(v);
  }

  removeAtom(id: number) {
    this.huds.delete(id);
    const v = this.atoms.get(id);
    if (!v) return;
    this.indexAtom(v, false);
    for (const s of [...v.sprites, ...v.emissive]) this.animated.delete(s);
    for (const s of v.emissive) s.sprite.destroy();
    for (const b of v.bubble) b.destroy();
    v.progress?.bar.destroy();
    v.container.destroy();
    this.atoms.delete(id);
  }

  clearAll() {
    for (const id of [...this.atoms.keys()]) this.removeAtom(id);
    this.visible = null;
    this.mask.clear();
  }

  private updateDepth(v: AtomView) {
    const s = v.snap;
    // Planes are buckets, layers sort within. y-ish tiebreak so lower stuff draws over upper stuff on the same layer
    const depth = (s.plane ?? 0) * 1000 + (s.layer ?? 2) * 10 + (s.turf ? 0 : 0.5) - v.y * 0.0001 + (v.id % 1000) * 0.0000001;
    v.container.setDepth(depth);
    for (const e of v.emissive) e.sprite.setDepth(16000 + (e.ov?.layer ?? 0));
  }

  /** rebuild all the sprites for an atom from its appearance */
  private rebuild(v: AtomView) {
    const s = v.snap;
    for (const sp of [...v.sprites, ...v.emissive]) {
      this.animated.delete(sp);
      sp.sprite.destroy();
    }
    v.sprites = [];
    v.emissive = [];
    v.maptext?.destroy();
    v.maptext = undefined;
    if (s.maptext) {
      const m = /^(#[0-9a-fA-F]{3,6})\|/.exec(s.maptext);
      const txt = this.make.text({ x: 0, y: 1, add: false, text: m ? s.maptext.slice(m[0].length) : s.maptext, style: { fontFamily: "monospace", fontSize: "7px", color: m ? m[1] : "#ffffff", align: "center", resolution: 3 } });
      txt.setOrigin(0.5, 0.5);
      v.maptext = txt;
    }
    v.container.setVisible(!s.invisible);
    v.container.setAngle(s.turn ?? 0);
    v.container.setAlpha((s.alpha ?? 255) / 255);
    const layers: (Overlay & { main?: boolean })[] = [];
    if (s.icon && s.state !== undefined) layers.push({ icon: s.icon, state: s.state, color: s.color, layer: 0, px: 0, py: 0, main: true });
    for (const o of s.overlays ?? []) layers.push(o);
    for (const o of this.huds.get(s.id) ?? []) layers.push(o);
    layers.sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
    for (const l of layers) {
      const info = this.makeSprite(v, l, !!l.main);
      if (!info) continue;
      if (info.emissive) v.emissive.push(info);
      else v.sprites.push(info);
    }
    if (v.maptext) v.container.add(v.maptext); // on top of the icon
    this.updateDepth(v);
  }

  private makeSprite(v: AtomView, l: Overlay & { main?: boolean }, main: boolean): SpriteInfo | null {
    if (!l.icon) return null;
    const s = v.snap;
    const emissive = (l.plane ?? 0) >= 15;
    const sprite = this.make.sprite({ x: 0, y: 0, add: false });
    sprite.setOrigin(0, 1);
    const px = (main ? s.px ?? 0 : (s.px ?? 0) + (l.px ?? 0)) - TILE / 2;
    const py = TILE / 2 - (main ? s.py ?? 0 : (s.py ?? 0) + (l.py ?? 0));
    sprite.setPosition(px, py);
    // Vertical squish (dwarves). Origin is bottom-left so the feet stay on the floor
    if (s.scale) sprite.setScale(1, s.scale);
    const tint = colorToInt(l.color);
    if (tint !== null) sprite.setTint(tint);
    if (l.alpha !== undefined) sprite.setAlpha(l.alpha / 255);
    sprite.setVisible(false);
    const info: SpriteInfo = { sprite, icon: l.icon, state: l.state, dir: l.dir ?? 0, started: performance.now(), oneShot: false, emissive, ov: l, view: v };
    if (emissive) {
      this.worldLayer.add(sprite);
    } else v.container.add(sprite);
    const meta = metaNow(l.icon);
    if (meta === undefined) {
      void loadIcon(l.icon).then(() => {
        if (sprite.active) this.applyFrame0(v, info);
      });
    } else this.applyFrame0(v, info);
    return info;
  }

  private applyFrame0(v: AtomView, info: SpriteInfo) {
    const meta = metaNow(info.icon);
    if (!meta) return;
    const state = (info.ov as { main?: boolean } | undefined)?.main && v.flick ? v.flick.state : info.state;
    const def = meta.states[state] ?? meta.states[info.state];
    if (!def) return;
    info.def = def;
    info.oneShot = (def.loop ?? 0) > 0;
    const dir = info.dir || v.snap.dir || SOUTH;
    info.sprite.setTexture(info.icon, frameIndex(def, dir, 0));
    info.sprite.setVisible(true);
    if (def.frames > 1) this.animated.add(info);
  }

  // ---- per frame ----
  override update(time: number) {
    const now = performance.now();
    for (const v of this.atoms.values()) {
      if (v.glide) {
        const t = Math.min(1, (now - v.glide.start) / v.glide.dur);
        v.container.setPosition(v.glide.fx + (v.glide.tx - v.glide.fx) * t, v.glide.fy + (v.glide.ty - v.glide.fy) * t);
        if (t >= 1) v.glide = null;
      }
      if (v.flick && now > v.flick.until) {
        v.flick = null;
        this.rebuild(v);
      }
      if (v.progress) {
        const p = Math.min(1, (now - v.progress.start) / v.progress.dur);
        v.progress.bar.clear();
        v.progress.bar.fillStyle(0x000000, 0.7).fillRect(v.container.x - 14, v.container.y - 26, 28, 5);
        v.progress.bar.fillStyle(p < 1 ? 0x44cc44 : 0x88ff88, 1).fillRect(v.container.x - 13, v.container.y - 25, 26 * p, 3);
        if (p >= 1) {
          v.progress.bar.destroy();
          v.progress = null;
        }
      }
      for (let i = 0; i < v.bubble.length; i++) v.bubble[i].setPosition(v.container.x, v.container.y - 22 - (v.bubble.length - 1 - i) * 12);
    }
    for (const info of this.animated) {
      if (!info.sprite.active || !info.def) {
        this.animated.delete(info);
        continue;
      }
      const dir = info.dir || info.view.snap.dir || SOUTH;
      const f = frameAt(info.def, now - info.started, info.oneShot);
      info.sprite.setFrame(frameIndex(info.def, dir, f));
    }
    // emissive overlays follow their atom, pixel offset and all (wall mounted machines' lights sit on the wall with them)
    for (const v of this.atoms.values()) for (const e of v.emissive) e.sprite.setPosition(v.container.x + (v.snap.px ?? 0) + (e.ov?.px ?? 0) - TILE / 2, v.container.y + TILE / 2 - (v.snap.py ?? 0) - (e.ov?.py ?? 0));
    this.followCamera();
    if (this.lightDirty && time - this.lastLight > 100) {
      this.lastLight = time;
      this.lightDirty = false;
      this.drawLighting();
    }
    this.hud.update(now);
  }

  private followCamera() {
    const cam = this.cameras.main;
    const f = this.eye.follow !== undefined ? this.atoms.get(this.eye.follow) : undefined;
    if (f) cam.centerOn(f.container.x, f.container.y);
    else if (this.eye.x) {
      const c = tileCenter(this.eye.x, this.eye.y);
      cam.centerOn(c.x, c.y);
    }
  }

  /** Black out tiles we can't see (behind walls) */
  drawMask() {
    const m = this.mask;
    m.clear();
    const vis = this.visible;
    if (!vis) return;
    m.fillStyle(0x000000, 1);
    for (let row = 0; row < vis.h; row++) {
      for (let col = 0; col < vis.w; col++) {
        if (vis.mask[row * vis.w + col] === "1") continue;
        const x = vis.x0 + col;
        const y = vis.y0 - row;
        m.fillRect((x - 1) * TILE, -y * TILE, TILE, TILE);
      }
    }
    // And a fat border around the view so gliding doesn't show stale tiles
    const left = (vis.x0 - 1) * TILE, top = -vis.y0 * TILE, w = vis.w * TILE, h = vis.h * TILE;
    m.fillRect(left - TILE * 3, top - TILE * 3, w + TILE * 6, TILE * 3);
    m.fillRect(left - TILE * 3, top + h, w + TILE * 6, TILE * 3);
    m.fillRect(left - TILE * 3, top, TILE * 3, h);
    m.fillRect(left + w, top, TILE * 3, h);
  }

  /** Cheap lighting. darkness everywhere that's not fullbright, then erase circles around light sources */
  drawLighting() {
    const vis = this.visible;
    const rt = this.light;
    rt.clear();
    if (!vis || !this.lightingOn) return;
    const ox = (vis.x0 - 3) * TILE;
    const oy = -(vis.y0 + 2) * TILE;
    rt.setPosition(ox, oy);
    const darkness = 0.88 * (this.lightingAlpha / 255);
    for (let row = -2; row < vis.h + 2; row++) {
      for (let col = -2; col < vis.w + 2; col++) {
        const x = vis.x0 + col;
        const y = vis.y0 - row;
        const ids = this.tiles.get(this.tileKey(x, y));
        let lit = false;
        if (ids) for (const id of ids) {
          const a = this.atoms.get(id);
          if (a?.snap.turf && a.snap.fullbright) lit = true;
        }
        if (!lit) rt.fill(0x000000, darkness, (x - 1) * TILE - ox, -y * TILE - oy, TILE, TILE);
      }
    }
    // Only the view and a margin as wide as the biggest light matter: lights further out can't reach it
    const MARGIN = 9;
    const minX = vis.x0 - MARGIN, maxX = vis.x0 + vis.w + MARGIN, maxY = vis.y0 + MARGIN, minY = vis.y0 - vis.h - MARGIN;
    const near: AtomView[] = [];
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const ids = this.tiles.get(this.tileKey(x, y));
        if (ids) for (const id of ids) {
          const a = this.atoms.get(id);
          if (a) near.push(a);
        }
      }
    }
    // Which tiles block light (walls, closed doors, opaque windows)
    const opaque = new Set<string>();
    for (const v of near) if (v.snap.opaque) opaque.add(this.tileKey(v.snap.x, v.snap.y));
    const brush = this.lightBrush;
    const litTiles = new Set<string>();
    const touched = new Set<string>();
    for (const v of near) {
      const l = v.snap.light;
      if (!l || l.range <= 0) continue;
      const size = (l.range * 2 + 1) * TILE * 1.1;
      brush.setDisplaySize(size, size);
      brush.setAlpha(Math.min(1, 0.55 + l.power * 0.45));
      // Lighting is per tile, like BYOND's: the light sits on its tile, so it lines up with the shadows below
      const c = tileCenter(v.snap.x, v.snap.y);
      rt.erase(brush, c.x - ox, c.y - oy);
      // Shadows: every tile in range that the light can actually see. Walls themselves get lit, what's behind them doesn't
      const lx = v.snap.x;
      const ly = v.snap.y;
      const r = Math.ceil(l.range);
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const k = this.tileKey(lx + dx, ly + dy);
          touched.add(k);
          if (!litTiles.has(k) && this.lineOfLight(lx, ly, lx + dx, ly + dy, opaque)) litTiles.add(k);
        }
      }
    }
    // Put the darkness back on tiles a brush leaked onto through a wall
    for (const k of touched) {
      if (litTiles.has(k)) continue;
      const [x, y] = k.split(",").map(Number);
      if (this.isFullbright(x, y)) continue;
      rt.fill(0x000000, darkness, (x - 1) * TILE - ox, -y * TILE - oy, TILE, TILE);
    }
  }

  private isFullbright(x: number, y: number) {
    const ids = this.tiles.get(this.tileKey(x, y));
    if (ids) for (const id of ids) if (this.atoms.get(id)?.snap.fullbright) return true;
    return false;
  }

  /** Walk a line from the light to the tile. Any opaque tile in between (not counting the ends) blocks it */
  private lineOfLight(x0: number, y0: number, x1: number, y1: number, opaque: Set<string>) {
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let x = x0;
    let y = y0;
    while (x !== x1 || y !== y1) {
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
      if ((x !== x1 || y !== y1) && opaque.has(this.tileKey(x, y))) return false;
    }
    return true;
  }

  // ---- fx ----
  fx(f: FxPacket) {
    if (f.kind === "flash") {
      // White screen that fades out, over everything (hud camera)
      const g = this.add.rectangle(0, 0, this.viewW * TILE, this.viewH * TILE, 0xffffff, 1).setOrigin(0, 0);
      this.hudLayer.add(g);
      g.setDepth(1000);
      this.tweens.add({ targets: g, alpha: 0, duration: f.duration ?? 1000, ease: "Quad.easeIn", onComplete: () => g.destroy() });
      return;
    }
    if (f.kind === "shake") {
      this.cameras.main.shake(f.duration ?? 300, 0.01);
      return;
    }
    if (f.kind === "attack" && f.id !== undefined) {
      const a = this.atoms.get(f.id);
      const t = f.target !== undefined ? this.atoms.get(f.target) : undefined;
      if (a && t && a !== t) {
        const dx = Math.sign(t.x - a.x) * 6;
        const dy = -Math.sign(t.y - a.y) * 6;
        this.tweens.add({ targets: a.sprites.map((s) => s.sprite), x: `+=${dx}`, y: `+=${dy}`, duration: 50, yoyo: true });
      }
      if (t && f.icon) {
        void loadIcon(f.icon).then((meta) => {
          const def = meta?.states[f.state ?? ""];
          if (!meta || !def) return;
          const img = this.add.sprite(t.container.x, t.container.y, f.icon!, frameIndex(def, SOUTH, 0)).setAlpha(0.9);
          this.worldLayer.add(img);
          img.setDepth(20000);
          this.tweens.add({ targets: img, alpha: 0, y: img.y - 6, duration: 400, onComplete: () => img.destroy() });
        });
      }
      return;
    }
    if (f.kind === "flick") {
      const t = f.target !== undefined ? this.atoms.get(f.target) : f.id !== undefined ? this.atoms.get(f.id) : undefined;
      if (f.state === "progress" && t) {
        t.progress?.bar.destroy();
        t.progress = null;
        if ((f.duration ?? 0) > 0) {
          const bar = this.add.graphics();
          this.worldLayer.add(bar);
          bar.setDepth(21000);
          t.progress = { bar, start: performance.now(), dur: f.duration! };
        }
        return;
      }
      if (f.state === "flip" && t) {
        this.tweens.add({ targets: t.container, angle: (t.snap.turn ?? 0) + 360, duration: f.duration ?? 400, onComplete: () => t.container.setAngle(t.snap.turn ?? 0) });
        return;
      }
      if (f.icon && f.x !== undefined && f.y !== undefined) {
        // Pointing arrows and friends
        const c = t ? { x: t.container.x, y: t.container.y } : tileCenter(f.x, f.y);
        void loadIcon(f.icon).then((meta) => {
          const def = meta?.states[f.state ?? ""];
          if (!meta || !def) return;
          const img = this.add.sprite(c.x, c.y - 12, f.icon!, frameIndex(def, SOUTH, 0));
          this.worldLayer.add(img);
          img.setDepth(20000);
          this.tweens.add({ targets: img, y: c.y - 20, duration: 300, yoyo: true, repeat: 2, onComplete: () => img.destroy() });
        });
        return;
      }
      if (t && f.state) {
        t.flick = { state: f.state, until: performance.now() + (f.duration ?? 500) };
        this.rebuild(t);
      }
    }
  }

  /** runechat. The little text over peoples heads */
  speechBubble(id: number, text: string, color = "#ffffff") {
    const v = this.atoms.get(id);
    if (!v) return;
    const t = this.add.text(v.container.x, v.container.y - 22, text.length > 60 ? text.slice(0, 57) + "..." : text, {
      fontFamily: "Verdana, sans-serif",
      fontSize: "7px",
      color,
      stroke: "#000000",
      strokeThickness: 2,
      align: "center",
      wordWrap: { width: 110 },
      resolution: 4,
    });
    this.worldLayer.add(t);
    t.setOrigin(0.5, 1).setDepth(25000);
    v.bubble.push(t);
    if (v.bubble.length > 3) v.bubble.shift()!.destroy();
    // The original runechat lingered way too long (issue list). 3.5s + a bit per character, capped
    const life = Math.min(7000, 3500 + text.length * 40);
    this.time.delayedCall(life, () => {
      this.tweens.add({ targets: t, alpha: 0, duration: 300, onComplete: () => {
        t.destroy();
        v.bubble = v.bubble.filter((b) => b !== t);
      } });
    });
  }

  // ---- clicking ----
  /** Which atom is under the pointer. top-most first, pixel perfect for normal atoms */
  pick(p: Phaser.Input.Pointer): AtomView | null {
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    const tx = Math.floor(wp.x / TILE) + 1;
    const ty = Math.floor(-wp.y / TILE) + 1;
    // Check this tile and neighbours (big icons and pixel offsets can stick out)
    const candidates: AtomView[] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const ids = this.tiles.get(this.tileKey(tx + dx, ty + dy));
        if (ids) for (const id of ids) candidates.push(this.atoms.get(id)!);
      }
    candidates.sort((a, b) => b.container.depth - a.container.depth);
    for (const v of candidates) {
      if (!v || v.snap.invisible || v.snap.mouseOpacity === 0) continue;
      if (v.snap.mouseOpacity === 2) {
        if (v.x === tx && v.y === ty) return v;
        continue;
      }
      if (this.hitTest(v, wp.x, wp.y)) return v;
    }
    // Nothing pixel hit? The turf then
    const ids = this.tiles.get(this.tileKey(tx, ty));
    if (ids) for (const id of ids) if (this.atoms.get(id)?.snap.turf) return this.atoms.get(id)!;
    return null;
  }

  private hitTest(v: AtomView, wx: number, wy: number) {
    for (const info of v.sprites) {
      const s = info.sprite;
      if (!s.visible || !s.frame) continue;
      const b = s.getBounds();
      if (!b.contains(wx, wy)) continue;
      const lx = Math.floor(wx - b.x);
      const ly = Math.floor(wy - b.y);
      const alpha = this.textures.getPixelAlpha(lx, ly, s.texture.key, s.frame.name);
      if (alpha && alpha > 0) return true;
    }
    return false;
  }

  /** Pixel within the tile, for placing things on tables at the right spot */
  private tilePixel(p: Phaser.Input.Pointer) {
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    const px = Math.floor(((wp.x % TILE) + TILE) % TILE);
    const py = TILE - 1 - Math.floor(((wp.y % TILE) + TILE) % TILE);
    return { px, py };
  }

  private onPointerDown(p: Phaser.Input.Pointer) {
    const hudHit = this.hud.pick(p);
    if (hudHit) {
      this.dragFrom = hudHit.itemId ? { id: hudHit.itemId, slot: hudHit.slot, x: p.x, y: p.y } : null;
      return;
    }
    const v = this.pick(p);
    this.dragFrom = v ? { id: v.id, x: p.x, y: p.y } : null;
  }

  private onPointerUp(p: Phaser.Input.Pointer) {
    const ev = p.event as MouseEvent;
    const mods = { shift: ev.shiftKey, ctrl: ev.ctrlKey, alt: ev.altKey };
    const button = p.button === 2 ? "right" : p.button === 1 ? "middle" : "left";
    const from = this.dragFrom;
    this.dragFrom = null;
    const hudHit = this.hud.pick(p);
    const moved = from && Math.hypot(p.x - from.x, p.y - from.y) > 8;
    if (moved && from) {
      // Drag and drop
      if (hudHit?.slot) net.send("drag", { from: from.id, to: "slot", slot: hudHit.slot });
      else {
        const target = this.pick(p);
        if (target && target.id !== from.id) net.send("drag", { from: from.id, to: target.id });
      }
      return;
    }
    if (hudHit) {
      this.hud.click(hudHit, button, mods);
      return;
    }
    const v = this.pick(p);
    if (!v) return;
    if (button === "right" && !mods.shift && !mods.ctrl && !mods.alt) {
      net.verb("context", { id: v.id });
      this.events.emit("contextmenu", { x: ev.clientX, y: ev.clientY });
      return;
    }
    // BYOND sends Click, then DblClick for the second click of a double click
    const now = performance.now();
    const dbl = button === "left" && this.lastClick?.id === v.id && now - this.lastClick.at < 400;
    this.lastClick = dbl ? null : { id: v.id, at: now };
    net.send("click", { id: v.id, button, ...mods, ...this.tilePixel(p), ...(dbl ? { dbl: true } : {}) });
  }
  private lastClick: { id: number; at: number } | null = null;
}
