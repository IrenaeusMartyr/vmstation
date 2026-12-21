// The map view. a phaser scene that draws whatever the server says we can see.
// No movement prediction on purpose: the server is the boss, we just glide between tiles
// smoothly like byond did. Clicks get pixel perfect hit testing like byond too
import { TITLE_ART } from "../ui/title_screen";
import { playCinematic, preloadCinematic } from "./cinematic";
import { RadialMenu } from "./radial";
import Phaser from "phaser";
import { showCard } from "./frontier/card";
import type { AtomSnapshot, Appearance, FramePacket, Overlay, FxPacket, LightingPacket, RunechatPacket } from "@vmstation/shared";
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { bindIconScene, loadIcon, metaNow, frameAt, animLength, frameIndex, colorToInt, colourMatrixOf, iconImg, type StateDef } from "./icons";
import { iconOptions, onIconOptions } from "./icon_options";
import { net } from "./net";
import { isAltClick } from "./alt_click";
import { Pictures } from "./pictures";
import { Hud } from "./hud";
import { makeMaptext } from "./maptext";
import { drawRunechat, loadRunechatFonts, type RunechatIcon } from "./runechat_text";
import { computeCorners, cornerColour, type LightSource } from "./lighting";
import { animateClientColor } from "./client_color";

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
  /** Drawn as nothing (the see-through space plane) */
  hidden?: boolean;
}

/** chatmessage.dm's timings (milliseconds), decay factors and sizes */
const CHAT_MESSAGE_SPAWN_TIME = 200;
const CHAT_MESSAGE_EOL_FADE = 700;
const CHAT_MESSAGE_EXP_DECAY = 0.7;
const CHAT_MESSAGE_HEIGHT_DECAY = 0.9;
const CHAT_MESSAGE_APPROX_LHEIGHT = 11;
/** The icons runechat puts in front of the words */
const CHAT_ICONS = "icons/UI_Icons/chat/chat_icons";

/** A runechat message: how far it has been pushed up, and its lifespan from when it appeared */
interface RuneMessage {
  body: Phaser.GameObjects.Container;
  /** Its texture, removed with it */
  key: string;
  offset: number;
  /** Where it is going: its offset once the push it's in has played */
  target: number;
  height: number;
  approxLines: number;
  /** animate_start and animate_lifespan, in milliseconds of the scene's clock */
  start: number;
  lifespan: number;
  timer: Phaser.Time.TimerEvent | null;
}
let runechatTextures = 0;

const PROGRESS_ICON = "icons/effects/progessbar";
const PROGRESS_HEIGHT = 6;
const PROGRESS_FADE = 500;
interface ProgressBar {
  id: number;
  sprite: Phaser.GameObjects.Sprite;
  states: Record<string, StateDef>;
  start: number;
  dur: number;
  /** How far up over the atom it is, in pixels */
  rise: number;
}

interface AtomView {
  id: number;
  snap: AtomSnapshot;
  container: Phaser.GameObjects.Container;
  sprites: SpriteInfo[];
  emissive: SpriteInfo[];
  x: number;
  y: number;
  /** When it came to its tile, counting every arrival: of two atoms on one layer, the later one is drawn on top */
  arrival: number;
  glide: { fx: number; fy: number; tx: number; ty: number; start: number; dur: number } | null;
  flick: { state: string; until: number } | null;
  /** The runechat messages over it, oldest first (client.seen_messages for this atom) */
  bubble: RuneMessage[];
  /** Its messages waiting on their icons, kept in the order they came */
  runeChain?: Promise<void>;
  /** The progress bars over it, lowest first (user.progressbars for this atom) */
  progress: ProgressBar[];
  /** A running transform animation (animate() on translate matrices) */
  animation?: Phaser.Tweens.TweenChain;
  /** The sprites the running animation moves, from where they were drawn, and how to put them where it has got to.
   *  A rebuild (any appearance change) draws new sprites, which are bound in their place */
  animBind?: { sprites: Phaser.GameObjects.Sprite[]; base: (readonly [number, number])[]; apply(): void };
  /** Status display text and friends (maptext.ts) */
  maptext?: Phaser.GameObjects.Text;
}

/** Tile coords -> world pixel center */
export function tileCenter(x: number, y: number) {
  return { x: (x - 1) * TILE + TILE / 2, y: -(y - 1) * TILE - TILE / 2 };
}

/** PARALLAX_LOOP_TIME: 2.5 seconds for a speed 1 layer to stream its whole length past in hyperspace */
const PARALLAX_LOOP_TIME_MS = 2500;
/** The width and height of a parallax layer's picture */
const PARALLAX_SIZE = 480;
/** How long an animation waits for the atom it's for to arrive */
const PENDING_ANIMATION_MS = 1000;
/** PLANE_SPACE: space turfs */
const PLANE_SPACE = -95;
/** How much deeper each arrival is drawn: the order within a layer and a row, and never more than a row for the first ten million */
const ARRIVAL_DEPTH = 1e-11;
/** BYOND's values for the colours weather goes by the name of */
const NAMED_COLORS: Record<string, string> = { green: "#00c000" };
/** GAME_PLANE: the default plane, -1 in the original and 0 for most atoms here; FLOOR_PLANE (-2) and below are not on it */
const GAME_PLANES: ReadonlySet<number> = new Set([-1, 0]);
/** AMBIENT_OCCLUSION: filter(type="drop_shadow", x=0, y=0, size=4, color="#04080FAA") on the game plane */
const AO_COLOUR = 0x04080f;
const AO_STRENGTH = 0xaa / 0xff;
const AO_SIZE = 4;

export class MapScene extends Phaser.Scene {
  atoms = new Map<number, AtomView>();
  /** Animations sent for atoms whose snapshots haven't arrived yet (things animated as they're made), by atom id */
  private pendingAnimations = new Map<number, { f: FxPacket; at: number }>();
  tiles = new Map<string, Set<number>>();
  worldLayer!: Phaser.GameObjects.Layer;
  /** The game plane: everything on GAME_PLANES that isn't a turf, drawn together so its drop shadow is one pass */
  private gamePlaneLayer!: Phaser.GameObjects.Layer;
  hudLayer!: Phaser.GameObjects.Layer;
  hudCam!: Phaser.Cameras.Scene2D.Camera;
  /** The open radial menu */
  radial!: RadialMenu;
  hud!: Hud;
  /** The picture-in-picture windows */
  pictures!: Pictures;
  viewW = 15;
  viewH = 15;
  eye = { x: 0, y: 0, z: 0, follow: undefined as number | undefined, px: 0, py: 0 };
  visible: FramePacket["visible"] | null = null;
  /** hud icons per atom (only this player's huds see them) */
  private huds = new Map<number, Overlay[]>();
  /** The map planes' transform (rotatium, skewium), BYOND's [a, b, d, e] with y up */
  private screen = { a: 1, b: 0, d: 0, e: 1 };
  private screenTween: Phaser.Tweens.Tween | null = null;
  private mask!: Phaser.GameObjects.Graphics;
  /** The AI camera net's static: one animated tile per obscured turf */
  private camStatic: FramePacket["camStatic"] = null;
  private weather: FramePacket["weather"] = null;
  private weatherImages: { img: Phaser.GameObjects.Image; def: StateDef }[] = [];
  private staticImages: Phaser.GameObjects.Image[] = [];
  private staticDef: StateDef | null = null;
  private aiDetect: FramePacket["aiDetect"] = null;
  private aiDetectImages: Phaser.GameObjects.TileSprite[] = [];
  private light!: Phaser.GameObjects.RenderTexture;
  /** One pixel per lighting corner, stretched over the view with linear filtering: the original's corner gradient */
  private lightCorners!: Phaser.Textures.CanvasTexture;
  private lightImage!: Phaser.GameObjects.Image;
  private lastLight = 0;
  /** Something that can change the lighting happened since the last redraw */
  private lightDirty = true; // ugly fix but it should work *IRENAEUS*
  private animated = new Set<SpriteInfo>();
  private dragFrom: { id: number; hud?: string; movable?: string; x: number; y: number } | null = null;
  /** The server's view of the lighting around us (lights, opaque and unlit tiles), seen or not */
  private lightingData: LightingPacket | null = null;
  /** shows/hides lighting (admins and ghosts toggle this) */
  lightingOn = true;
  /** The viewer's lighting_alpha (night vision) */
  lightingAlpha = 255;

  constructor() {
    super("map");
  }

  /** Applies `screen` around the view's centre on top of the world camera's own transform, each frame */
  private transformWorldCamera() {
    const cam = this.cameras.main;
    const preRender = cam.preRender.bind(cam);
    cam.preRender = () => {
      preRender();
      const s = this.screen;
      if (s.a === 1 && s.b === 0 && s.d === 0 && s.e === 1) return;
      // BYOND's y points up and the screen's down: flipping both axes' sense negates the off-diagonal terms
      const ka = s.a;
      const kb = -s.b;
      const kd = -s.d;
      const ke = s.e;
      const m = (cam as unknown as { matrix: Phaser.GameObjects.Components.TransformMatrix }).matrix;
      const cx = cam.width / 2;
      const cy = cam.height / 2;
      const tx = m.tx - cx;
      const ty = m.ty - cy;
      m.setTransform(ka * m.a + kb * m.b, kd * m.a + ke * m.b, ka * m.c + kb * m.d, kd * m.c + ke * m.d, ka * tx + kb * ty + cx, kd * tx + ke * ty + cy);
    };
  }

  create() {
    bindIconScene(this);
    // The cinematic's sheet is big; fetch it once things have settled
    window.setTimeout(() => preloadCinematic(), 20000);
    this.worldLayer = this.add.layer();
    this.hudLayer = this.add.layer();
    this.radial = new RadialMenu(this, this.worldLayer, (id) => {
      const v = this.atoms.get(id);
      return v ? { x: v.container.x, y: v.container.y } : null;
    });
    void this.radial.load();
    this.cameras.main.setBackgroundColor("#000000");
    this.hudCam = this.cameras.add(0, 0, 10, 10);
    this.hudCam.ignore(this.worldLayer);
    this.cameras.main.ignore(this.hudLayer);
    this.transformWorldCamera();
    this.gamePlaneLayer = this.add.layer();
    this.worldLayer.add(this.gamePlaneLayer);
    // Above every game-plane turf (plane 0's bucket tops out below 1000), below the planes over it
    this.gamePlaneLayer.setDepth(999);
    this.applyOcclusion();
    this.mask = this.add.graphics();
    this.worldLayer.add(this.mask);
    this.mask.setDepth(99000);
    // Lighting: the original's lighting plane, multiplied over the world (BLEND_MULTIPLY), one colour per corner
    this.light = this.add.renderTexture(0, 0, (this.viewW + 4) * TILE, (this.viewH + 4) * TILE).setOrigin(0, 0);
    this.light.setBlendMode(Phaser.BlendModes.MULTIPLY);
    if (this.game.renderer.type === Phaser.CANVAS) {
      // Phaser's canvas feature test for the newer blend modes can fail (it checks with an image that hasn't loaded
      // yet), leaving MULTIPLY as plain source-over and the lighting painted over the world. Every browser we run on
      // has them
      const modes = (this.game.renderer as Phaser.Renderer.Canvas.CanvasRenderer).blendModes as string[];
      modes[Phaser.BlendModes.MULTIPLY] = "multiply";
      modes[Phaser.BlendModes.SCREEN] = "screen";
    }
    this.worldLayer.add(this.light);
    this.light.setDepth(15000);
    this.makeLightCorners();
    this.pictures = new Pictures(this);
    this.hud = new Hud(this);
    this.input.mouse?.disableContextMenu();
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.on("pointerup", (p: Phaser.Input.Pointer) => this.onPointerUp(p));
    this.input.on("pointerupoutside", () => this.dropDragImg());
    // MouseWheelOn(): Shift and the wheel widen or narrow a ghost's view (wheel up narrows it). Browsers may turn a
    // shifted wheel sideways, so either axis counts
    this.game.canvas.addEventListener("wheel", (e) => {
      if (!e.shiftKey) return;
      const delta = e.deltaY || e.deltaX;
      if (!delta) return;
      e.preventDefault();
      net.verb("add_view_range", { input: delta < 0 ? -1 : 1 });
    }, { passive: false });
    this.input.on("pointermove", (p: Phaser.Input.Pointer) => {
      this.mouseDrag(p);
      this.dragPointer(p);
      this.radial.hover(p.worldX, p.worldY);
      this.hoverHint(p);
    });
    this.input.on("gameout", () => {
      this.setHoverName("");
    });
    this.scale.on("resize", () => this.layoutCameras());
    // The Icons options: a new size or scaling mode lays the cameras out again, and textures loaded later follow
    onIconOptions(() => this.layoutCameras());
    this.textures.on(Phaser.Textures.Events.ADD, (key: string) => {
      if (this.smooth) this.filterTexture(key);
    });
    this.layoutCameras();
    mapHooks.ready(this);
  }

  private glow: Phaser.GameObjects.Image | null = null;
  private glowImage() {
    if (this.glow) return this.glow;
    const icon = "icons/mob/screen_full";
    const meta = metaNow(icon);
    const def = meta?.states.nightvision;
    if (!def) {
      void loadIcon(icon);
      return null;
    }
    this.glow = this.make.image({ key: icon, frame: frameIndex(def, SOUTH, 0), add: false }).setOrigin(0, 0).setBlendMode(Phaser.BlendModes.ADD);
    return this.glow;
  }

  private makeLightCorners() {
    this.lightCorners = this.textures.createCanvas("lightcorners", this.viewW + 5, this.viewH + 5)!;
    this.lightImage = this.make.image({ key: "lightcorners", add: false }).setOrigin(0, 0).setScale(TILE);
  }

  setViewSize(w: number, h: number) {
    const changed = w !== this.viewW || h !== this.viewH;
    this.viewW = w;
    this.viewH = h;
    if (changed) this.events.emit("viewsize");
    this.light.resize((w + 4) * TILE, (h + 4) * TILE);
    this.lightCorners.setSize(w + 5, h + 5);
    this.layoutCameras();
  }

  /** Fit the 15x15 view into whatever space the map pane has */
  layoutCameras() {
    const W = this.scale.width;
    const H = this.scale.height;
    // icon-size (the Icons menu): 0 stretches the view to fit the pane; a size draws each tile that many pixels
    // across, the middle of the view shown when the pane is too small for all of it
    const fit = Math.max(0.5, Math.min(W / (this.viewW * TILE), H / (this.viewH * TILE)));
    const zoom = iconOptions.size ? iconOptions.size / TILE : fit;
    const vw = Math.min(W, Math.floor(this.viewW * TILE * zoom));
    const vh = Math.min(H, Math.floor(this.viewH * TILE * zoom));
    this.applyScaling(zoom);
    const vx = Math.floor((W - vw) / 2);
    const vy = Math.floor((H - vh) / 2);
    for (const cam of [this.cameras.main, this.hudCam]) {
      cam.setViewport(vx, vy, vw, vh);
      cam.setZoom(zoom);
    }
    this.hudCam.centerOn((this.viewW * TILE) / 2, (this.viewH * TILE) / 2);
    this.pictures?.layout();
    this.hud?.layout();
  }

  /** Whether textures are sampled smoothly, as last applied */
  private smooth = false;
  /** Textures that keep their own filter whatever the scaling mode (the lighting's corner colours blend) */
  private readonly ownFilter = new Set(["lightcorners"]);
  /**
   * zoom-mode (the Icons menu's Scaling Mode): Nearest Neighbor ("distort") samples the nearest pixel, Bilinear
   * ("blur") blends, and Point Sampling ("normal") is sharp at a whole zoom and blended at any other
   */
  private applyScaling(zoom: number) {
    const smooth = iconOptions.mode === "blur" || (iconOptions.mode === "normal" && !Number.isInteger(zoom));
    if (smooth === this.smooth) return;
    this.smooth = smooth;
    for (const key of this.textures.getTextureKeys()) this.filterTexture(key);
  }
  private filterTexture(key: string) {
    if (this.ownFilter.has(key)) return;
    this.textures.get(key).setFilter(this.smooth ? Phaser.Textures.FilterMode.LINEAR : Phaser.Textures.FilterMode.NEAREST);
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
    if (f.lighting) {
      this.lightingData = f.lighting;
      this.lightDirty = true;
    }
    if (f.lightingAlpha !== undefined) {
      this.lightingAlpha = f.lightingAlpha;
      this.lightDirty = true;
      this.pictures.relight();
    }
    if (f.visible) {
      this.visible = f.visible;
      this.drawMask();
    }
    if (f.eye) {
      this.setParallaxMovedir(f.eye.movedir ?? 0, !this.eye.x || f.eye.follow !== this.eye.follow);
      this.eye = { x: f.eye.x, y: f.eye.y, z: f.eye.z, follow: f.eye.follow, px: f.eye.px ?? 0, py: f.eye.py ?? 0 };
      this.drawMask();
    }
    if (f.camStatic !== undefined) {
      this.camStatic = f.camStatic;
      this.drawStatic();
    }
    if (f.weather !== undefined) {
      this.weather = f.weather;
      this.drawWeather();
    }
    if (f.pictures) this.pictures.set(f.pictures);
    if (f.aiDetect !== undefined) {
      this.aiDetect = f.aiDetect;
      this.drawAiDetect();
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

  /** How many times an atom has come to a tile in view */
  private arrivals = 0;
  addAtom(a: AtomSnapshot) {
    if (this.atoms.has(a.id)) this.removeAtom(a.id);
    const c = tileCenter(a.x, a.y);
    const container = this.add.container(c.x, c.y);
    this.worldLayer.add(container);
    const v: AtomView = { id: a.id, snap: a, container, sprites: [], emissive: [], x: a.x, y: a.y, arrival: ++this.arrivals, glide: null, flick: null, bubble: [], progress: [] };
    this.atoms.set(a.id, v);
    this.indexAtom(v, true);
    this.rebuild(v);
    this.occlude(v);
    const pending = this.pendingAnimations.get(a.id);
    if (pending) {
      this.pendingAnimations.delete(a.id);
      if (Date.now() - pending.at < PENDING_ANIMATION_MS) this.fx(pending.f);
    }
  }

  /** prefs.ambientocclusion: whether the game plane casts its drop shadow */
  private ambientOcclusion = true;
  setAmbientOcclusion(on: boolean) {
    if (on === this.ambientOcclusion) return;
    this.ambientOcclusion = on;
    this.applyOcclusion();
  }
  /** The drop shadow on the game plane to fix some stupid ass shadow bug that destroyed my laptop */
  private applyOcclusion() {
    const fx = this.gamePlaneLayer?.postFX;
    if (!fx) return;
    const want = this.ambientOcclusion && this.renderer.type === Phaser.WEBGL;
    const has = fx.list.length > 0;
    if (want === has) return;
    if (want) fx.addGlow(AO_COLOUR, AO_STRENGTH * 2, 0, false, 0.1, AO_SIZE);
    else fx.clear();
  }
  /** Puts an atom on the game plane's layer when it's a non-turf on GAME_PLANES, else straight in the world */
  private occlude(v: AtomView) {
    const layer = this.planeLayer(v);
    if (v.container.displayList !== layer) layer.add(v.container);
  }
  private planeLayer(v: AtomView) {
    return !v.snap.turf && GAME_PLANES.has(v.snap.plane ?? 0) ? this.gamePlaneLayer : this.worldLayer;
  }

  updateAtom(u: Partial<Appearance> & { id: number }) {
    const v = this.atoms.get(u.id);
    if (!v) return;
    // Full appearance comes over the wire, so optional fields that are missing mean "cleared"
    const keep = { id: v.snap.id, x: v.snap.x, y: v.snap.y, z: v.snap.z, turf: v.snap.turf };
    v.snap = { ...keep, ...(u as Appearance) } as AtomSnapshot;
    this.rebuild(v);
    this.occlude(v);
  }

  moveAtom(id: number, x: number, y: number, glide: number, dir: number) {
    const v = this.atoms.get(id);
    if (!v) return;
    this.indexAtom(v, false);
    const from = { x: v.container.x, y: v.container.y };
    // Even on the tile it was already on: it may have left and come back, or been moved to the top
    v.arrival = ++this.arrivals;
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

  // ---- progress bars (datum/progressbar): each rises over the atom, above any that are there already ----
  private async startProgress(v: AtomView, id: number, dur: number) {
    const start = performance.now();
    const meta = await loadIcon(PROGRESS_ICON);
    if (!meta || this.atoms.get(v.id) !== v) return;
    const sprite = this.add.sprite(v.container.x, v.container.y, PROGRESS_ICON, frameIndex(meta.states.prog_bar_0, SOUTH, 0)).setAlpha(0).setDepth(21000);
    this.worldLayer.add(sprite);
    const bar: ProgressBar = { id, sprite, states: meta.states, start, dur, rise: 0 };
    v.progress.push(bar);
    this.tweens.add({ targets: sprite, alpha: 1, duration: PROGRESS_FADE, ease: "Sine.easeInOut" });
    this.stackProgress(v);
  }
  private drawProgress(v: AtomView, bar: ProgressBar, done: number, failed = false) {
    const state = `prog_bar_${Math.round(done * 20) * 5}`;
    const def = (failed && bar.states[`${state}_fail`]) || bar.states[state];
    if (def) bar.sprite.setFrame(frameIndex(def, SOUTH, 0));
    bar.sprite.setPosition(v.container.x, v.container.y - bar.rise);
  }
  /** Over: it fades where it is, red if it was cut short, and those above it come down */
  private endProgress(v: AtomView, bar: ProgressBar, failed = false) {
    v.progress.splice(v.progress.indexOf(bar), 1);
    if (failed) this.drawProgress(v, bar, Math.min(1, (performance.now() - bar.start) / bar.dur), true);
    this.tweens.add({ targets: bar.sprite, alpha: 0, duration: PROGRESS_FADE, onComplete: () => bar.sprite.destroy() });
    this.stackProgress(v);
  }
  private stackProgress(v: AtomView) {
    v.progress.forEach((bar, i) => this.tweens.add({ targets: bar, rise: 32 + PROGRESS_HEIGHT * i, duration: PROGRESS_FADE, ease: "Sine.easeInOut" }));
  }

  removeAtom(id: number) {
    this.huds.delete(id);
    const v = this.atoms.get(id);
    if (!v) return;
    this.indexAtom(v, false);
    for (const s of [...v.sprites, ...v.emissive]) this.animated.delete(s);
    for (const s of v.emissive) s.sprite.destroy();
    for (const b of v.bubble) this.dropRunechat(b);
    for (const bar of v.progress) bar.sprite.destroy();
    v.container.destroy();
    this.atoms.delete(id);
  }

  clearAll() {
    for (const id of [...this.atoms.keys()]) this.removeAtom(id);
    this.visible = null;
    this.mask.clear();
    this.camStatic = null;
    this.drawStatic();
    this.aiDetect = null;
    this.drawAiDetect();
    this.weather = null;
    this.drawWeather();
    this.pictures.clear();
  }

  private updateDepth(v: AtomView) {
    const s = v.snap;
    // Planes are buckets, layers sort within. y-ish tiebreak so lower stuff draws over upper stuff on the same layer
    const depth = (s.plane ?? 0) * 1000 + (s.layer ?? 2) * 10 + (s.turf ? 0 : 0.5) - v.y * 0.0001 + v.arrival * ARRIVAL_DEPTH;
    v.container.setDepth(depth);
    for (const e of v.emissive) e.sprite.setDepth(e.ov?.over !== undefined ? depth + (e.ov.over - (s.layer ?? 2)) * 10 : 16000 + (e.ov?.layer ?? 0));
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
    // It goes where the atom's pixel offset puts it: on the wall, for what hangs on one
    if (s.maptext) v.maptext = makeMaptext(this, s.maptext, (s.px ?? 0) - TILE / 2, TILE / 2 - (s.py ?? 0), s.maptextAt);
    v.container.setVisible(!s.invisible);
    v.container.setAngle(s.turn ?? 0);
    v.container.setScale(s.resize ?? 1);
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
    // A running animation carries on with the new sprites
    if (v.animBind) {
      v.animBind.sprites = v.sprites.map((i) => i.sprite);
      v.animBind.base = v.animBind.sprites.map((sp) => [sp.x, sp.y] as const);
      v.animBind.apply();
    }
    this.updateDepth(v);
  }

  private makeSprite(v: AtomView, l: Overlay & { main?: boolean }, main: boolean): SpriteInfo | null {
    if (!l.icon) return null;
    const s = v.snap;
    // Drawn apart from the atom: what glows over the darkness, and what has a layer of its own
    const emissive = (l.plane ?? 0) >= 15 || l.over !== undefined;
    const sprite = this.make.sprite({ x: 0, y: 0, add: false });
    sprite.setOrigin(0, 1);
    const px = (main ? s.px ?? 0 : (s.px ?? 0) + (l.px ?? 0)) - TILE / 2;
    const py = TILE / 2 - (main ? s.py ?? 0 : (s.py ?? 0) + (l.py ?? 0));
    sprite.setPosition(px, py);
    // Vertical squish (dwarves). Origin is bottom-left so the feet stay on the floor
    if (s.scale) sprite.setScale(1, s.scale);
    const tint = colorToInt(l.color);
    if (tint !== null) sprite.setTint(tint);
    const matrix = colourMatrixOf(l.color);
    if (matrix) sprite.preFX?.addColorMatrix().set(matrix);
    if (l.alpha !== undefined) sprite.setAlpha(l.alpha / 255);
    sprite.setVisible(false);
    const info: SpriteInfo = { sprite, icon: l.icon, state: l.state, dir: l.dir ?? 0, started: performance.now(), oneShot: false, emissive, ov: l, view: v };
    if (l.over !== undefined && s.invisible) info.hidden = true;
    // The space plane is see-through: the parallax behind it is the starfield (parallax_white/parallax planes). Hyperspace
    // streams past on its own turfs
    if ((main ? s.plane : l.plane) === PLANE_SPACE && !l.state.startsWith("speedspace") && !this.parallaxDisabled()) info.hidden = true;
    if (emissive) {
      (l.over === undefined ? this.worldLayer : this.planeLayer(v)).add(sprite);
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
    if (info.ov?.crop) info.sprite.setCrop(...info.ov.crop);
    // Scaled around its middle: the bottom-left origin moves out by half the growth
    const k = info.ov?.resize;
    if (k && k !== 1 && !(info.ov as { main?: boolean }).main) {
      const w = info.sprite.width;
      const h = info.sprite.height;
      info.sprite.setScale(k);
      info.sprite.x -= (w * (k - 1)) / 2;
      info.sprite.y += (h * (k - 1)) / 2;
    }
    // Turned around its middle: the origin moves from the bottom left to the centre
    const turn = (info.ov as Overlay | undefined)?.turn;
    if (turn && !(info.ov as { main?: boolean }).main) {
      const w = info.sprite.width;
      const h = info.sprite.height;
      info.sprite.setOrigin(0.5, 0.5);
      info.sprite.x += w / 2;
      info.sprite.y -= h / 2;
      info.sprite.setAngle(turn);
    }
    if (info.ov?.flip) info.sprite.setFlipX(true);
    info.sprite.setVisible(!info.hidden);
    if (def.frames > 1 && !info.hidden) this.animated.add(info);
  }

  // ---- per frame ----
  override update(time: number) {
    const now = performance.now();
    this.radial.follow();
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
      for (const bar of [...v.progress]) {
        const done = Math.min(1, (now - bar.start) / bar.dur);
        this.drawProgress(v, bar, done);
        if (done >= 1) this.endProgress(v, bar);
      }
      if (v.bubble.length) this.placeRunechat(v);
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
    for (const { img, def } of this.weatherImages) img.setFrame(frameIndex(def, SOUTH, frameAt(def, now, false)));
    if (this.staticImages.length && this.staticDef) {
      const frame = frameIndex(this.staticDef, SOUTH, frameAt(this.staticDef, now, false));
      for (const img of this.staticImages) img.setFrame(frame);
    }
    this.pictures.update(now);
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
    let cx: number | null = null;
    let cy = 0;
    if (f) {
      cx = f.container.x;
      cy = f.container.y;
    } else if (this.eye.x) {
      const c = tileCenter(this.eye.x, this.eye.y);
      cx = c.x;
      cy = c.y;
    }
    if (cx === null) return;
    // client.pixel_x/pixel_y push the camera off the eye (BYOND's y runs up)
    cx += (this.eye.px * TILE) / 32;
    cy -= (this.eye.py * TILE) / 32;
    cam.centerOn(cx, cy);
    this.updateParallax(cx, cy);
  }

  // ---- parallax (_onclick/hud/parallax.dm) ----
  /** This round's planet position and the station z, from the hello packet */
  parallaxInfo: { planetX: number; planetY: number; stationZ: number; layers: number } | null = null;
  private parallaxLayers: { sprite: Phaser.GameObjects.TileSprite | Phaser.GameObjects.Image; speed: number; planet: boolean }[] = [];
  private parallaxLoading = false;
  /** client.parallax_movedir: the way a shuttle in hyperspace flies past the stars, 0 when there's no flight */
  private movedir = 0;
  /** The animation that gave the layers, or null before the first: winding up and then streaming, or slowing down */
  private hyperspace: { dir: number; since: number; phase: "windup" | "loop" | "slowdown" } | null = null;

  setParallax(info: { planetX: number; planetY: number; stationZ: number; layers: number } | undefined) {
    this.parallaxInfo = info ?? null;
    this.removeParallax();
  }
  /** update_parallax_pref(): remove_parallax() then create_parallax() with the new number of layers */
  setParallaxLayers(layers: number) {
    if (this.parallaxInfo) this.parallaxInfo.layers = layers;
    this.removeParallax();
    // Space shows as itself only with parallax disabled
    for (const v of this.atoms.values()) if (v.snap.plane === PLANE_SPACE) this.rebuild(v);
  }
  private removeParallax() {
    for (const l of this.parallaxLayers) l.sprite.destroy();
    this.parallaxLayers = [];
    this.parallaxLoading = false;
  }
  /** PARALLAX_DISABLE: space is drawn as itself rather than see-through over the stars */
  parallaxDisabled() {
    return this.parallaxInfo?.layers === 0;
  }
  /**
   * create_parallax(): at the default preference, layer_1 (speed 0.6), layer_2 (1) and the planet (3, only over a
   * station level). They sit behind the space plane, which is see-through here, so stars show only where space is.
   * Each layer shifts `speed` pixels per tile the view moves, so they drift slowly against the station; the planet's
   * offset is absolute, from the round's planet position. On a shuttle in hyperspace they stream past
   */
  private updateParallax(cx: number, cy: number) {
    if (!this.parallaxLayers.length) {
      if (this.parallaxLoading) return;
      this.parallaxLoading = true;
      const icon = "icons/effects/parallax";
      void loadIcon(icon).then((meta) => {
        if (!meta) return;
        const add = (state: string, speed: number, planet: boolean) => {
          const def = meta.states[state];
          if (!def) return;
          const frame = frameIndex(def, SOUTH, 0);
          const sprite = planet ? this.add.image(0, 0, icon, frame) : this.add.tileSprite(0, 0, this.viewW * TILE, this.viewH * TILE, icon, frame);
          sprite.setOrigin(0, 0);
          // layers add onto each other over black; the planet is drawn over them as it is
          if (!planet) sprite.setBlendMode(Phaser.BlendModes.ADD);
          this.worldLayer.add(sprite);
          sprite.setDepth(-1e9 + speed);
          this.parallaxLayers.push({ sprite, speed, planet });
        };
        // parallax_layers_cached in order, cut to parallax_layers_max
        const layers: [string, number, boolean][] = [["layer1", 0.6, false], ["layer2", 1, false], ["planet", 3, true], ["layer3", 1.4, false]];
        for (const [state, speed, planet] of layers.slice(0, this.parallaxInfo?.layers ?? 3)) add(state, speed, planet);
      });
      return;
    }
    const w = this.viewW * TILE;
    const h = this.viewH * TILE;
    const left = cx - w / 2;
    const top = cy - h / 2;
    // The view's position in tiles (BYOND x east, y north)
    const tx = cx / TILE;
    const ty = -cy / TILE;
    const now = performance.now();
    for (const l of this.parallaxLayers) {
      if (l.planet) {
        const img = l.sprite as Phaser.GameObjects.Image;
        const info = this.parallaxInfo;
        img.setVisible(!!info && this.eye.z === info.stationZ);
        if (!info) continue;
        // offset = -(pos - planet_offset) * speed pixels, from the view's bottom left corner (CENTER-7)
        const ox = -(tx - info.planetX) * l.speed;
        const oy = -(ty - info.planetY) * l.speed;
        img.setPosition(left + ox, top + h - PARALLAX_SIZE - oy);
        continue;
      }
      const ts = l.sprite as Phaser.GameObjects.TileSprite;
      if (ts.width !== w || ts.height !== h) ts.setSize(w, h);
      ts.setPosition(left, top);
      const shift = this.hyperspaceShift(l.speed, now);
      ts.setTilePosition(tx * l.speed - shift.right, -ty * l.speed + shift.up);
    }
  }
  /** set_parallax_movedir(): the stars wind up to full speed as a flight starts and slow down as it ends. A view that
   *  has only just come aboard (skip_windups) finds them streaming already */
  private setParallaxMovedir(dir: number, skipWindup: boolean) {
    if (dir === this.movedir) return;
    const since = performance.now();
    if (dir) this.hyperspace = { dir, since, phase: skipWindup ? "loop" : "windup" };
    else this.hyperspace = skipWindup ? null : { dir: this.movedir, since, phase: "slowdown" };
    this.movedir = dir;
  }
  /** How far hyperspace has a layer from its place just now: each pass brings it back there from one picture ahead */
  private hyperspaceShift(speed: number, now: number): { right: number; up: number } {
    const h = this.hyperspace;
    if (!h) return { right: 0, up: 0 };
    const passes = (now - h.since) / (PARALLAX_LOOP_TIME_MS / speed);
    let ahead: number;
    if (h.phase === "slowdown") ahead = passes < 1 ? (1 - passes) ** 2 : 0;
    else if (h.phase === "windup" && passes < 1) ahead = 1 - passes ** 2;
    else ahead = 1 - (passes % 1);
    ahead *= PARALLAX_SIZE;
    return {
      right: h.dir === EAST ? ahead : h.dir === WEST ? -ahead : 0,
      up: h.dir === NORTH ? ahead : h.dir === SOUTH ? -ahead : 0,
    };
  }

  /** Black out tiles we can't see (behind walls) */
  /** cameravis.dmi over every obscured turf, above the world and its lighting (CAMERA_STATIC_PLANE) */
  private drawStatic() {
    for (const img of this.staticImages) img.destroy();
    this.staticImages = [];
    const st = this.camStatic;
    if (!st) return;
    const icon = "icons/effects/cameravis";
    const meta = metaNow(icon);
    if (meta === undefined) {
      void loadIcon(icon).then(() => this.drawStatic());
      return;
    }
    if (!meta) return;
    this.staticDef = meta.states[""] ?? null;
    if (!this.staticDef) return;
    const f = frameAt(this.staticDef, performance.now(), false);
    for (let row = 0; row < st.h; row++) {
      for (let col = 0; col < st.w; col++) {
        if (st.mask[row * st.w + col] !== "1") continue;
        const x = st.x0 + col;
        const y = st.y0 - row;
        const img = this.add.image((x - 1) * TILE, -y * TILE, icon, frameIndex(this.staticDef, SOUTH, f)).setOrigin(0, 0);
        this.worldLayer.add(img);
        img.setDepth(17000);
        img.setAlpha(st.alpha / 255);
        this.staticImages.push(img);
      }
    }
    this.worldLayer.sortChildrenFlag = true;
  }

  /** weather_effects.dmi over the tiles of the areas under weather: above everything on them but beneath the lighting
   *  (AREA_LAYER on BLACKNESS_PLANE), or just above the open floor (ABOVE_OPEN_TURF_LAYER on FLOOR_PLANE) */
  private drawWeather() {
    for (const { img } of this.weatherImages) img.destroy();
    this.weatherImages = [];
    const W = this.weather;
    if (!W) return;
    const icon = "icons/effects/weather_effects";
    const meta = metaNow(icon);
    if (meta === undefined) {
      void loadIcon(icon).then(() => this.drawWeather());
      return;
    }
    const now = performance.now();
    for (let i = 0; i < W.mask.length; i++) {
      const kind = W.kinds[Number(W.mask[i]) - 1];
      const def = kind && meta?.states[kind.state];
      if (!def) continue;
      const x = W.x0 + (i % W.w);
      const y = W.y0 - Math.floor(i / W.w);
      const img = this.add.image((x - 1) * TILE, -y * TILE, icon, frameIndex(def, SOUTH, frameAt(def, now, false))).setOrigin(0, 0);
      const tint = colorToInt(kind.color && (NAMED_COLORS[kind.color] ?? kind.color));
      if (tint !== null) img.setTint(tint);
      this.worldLayer.add(img);
      img.setDepth(kind.floor ? -2000 + 2.04 * 10 : 1000);
      this.weatherImages.push({ img, def });
    }
    this.worldLayer.sortChildrenFlag = true;
  }

  /** DATA_HUD_AI_DETECT: alphacolors.dmi at alpha 100 in each eye's colour over every turf the eye sees, on the game
   *  plane at ABOVE_ALL_MOB_LAYER */
  private drawAiDetect() {
    for (const img of this.aiDetectImages) img.destroy();
    this.aiDetectImages = [];
    const blocks = this.aiDetect;
    if (!blocks?.length) return;
    const icon = "icons/effects/alphacolors";
    const meta = metaNow(icon);
    if (meta === undefined) {
      void loadIcon(icon).then(() => this.drawAiDetect());
      return;
    }
    const def = meta?.states[""];
    if (!def) return;
    for (const b of blocks) {
      const img = this.add.tileSprite((b.x0 - 1) * TILE, -b.y1 * TILE, (b.x1 - b.x0 + 1) * TILE, (b.y1 - b.y0 + 1) * TILE, icon, frameIndex(def, SOUTH, 0)).setOrigin(0, 0);
      img.setTint(Number.parseInt(b.color.slice(1), 16));
      img.setAlpha(100 / 255);
      this.worldLayer.add(img);
      img.setDepth(-1000 + 4.5 * 10 + 0.5);
      this.aiDetectImages.push(img);
    }
    this.worldLayer.sortChildrenFlag = true;
  }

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

  /**
   * The original's lighting (modules/lighting): every light lights the corners of the turfs it can see, by
   * LUM_FALLOFF (1 - sqrt(dx² + dy² + LIGHTING_HEIGHT) / range) times its power and colour. Turfs with something
   * opaque on them give no corners of their own, so walls are lit only through their neighbours'. A corner brighter
   * than 1 in any channel is scaled down, everything rounds to 1/64, and each turf blends its four corners across
   * itself. The result multiplies the world: unlit is black, full light is untouched. Turfs without dynamic
   * lighting (space, fullbright areas) stay fully lit. lighting_alpha (night vision, ghost darkness) lets some of
   * the world through the dark.
   */
  drawLighting() {
    const vis = this.visible;
    const rt = this.light;
    rt.clear();
    rt.setVisible(this.lightingOn && !!vis && this.lightingAlpha > 0);
    if (!vis || !this.lightingOn) return;
    rt.setAlpha(this.lightingAlpha / 255);
    const ox = (vis.x0 - 3) * TILE;
    const oy = -(vis.y0 + 2) * TILE;
    rt.setPosition(ox, oy);
    this.paintLighting(rt, this.lightCorners, this.lightImage, vis.x0 - 2, vis.y0 + 2, vis.w + 4, vis.h + 4, this.lightingData, () => {
      // see_through_darkness: the human HUD adds screen_full.dmi's "nightvision" glow onto the lighting plane, so
      // the dark right around you (and around your body once you're dead) isn't quite pitch black
      if (this.hud.data.kind === "human") {
        const glow = this.glowImage();
        if (glow) {
          glow.setDisplaySize(vis.w * TILE, vis.h * TILE);
          rt.draw(glow, 2 * TILE, 2 * TILE);
        } else this.lightDirty = true;
      }
    });
  }

  /** Paints the lighting of N by M tiles from (X0, YT) at their top left, with anything else that lies on the lighting
   *  plane but under the tiles that have no lighting of their own */
  paintLighting(rt: Phaser.GameObjects.RenderTexture, corners: Phaser.Textures.CanvasTexture, image: Phaser.GameObjects.Image, X0: number, YT: number, N: number, M: number, L: LightingPacket | null, under?: () => void) {
    // The tiles under the texture, and their corner grid (corner i,j sits at pixel i*TILE, j*TILE of the texture)
    const CW = N + 1;
    const CH = M + 1;
    const opaque = new Set<string>();
    const fullbright = new Set<string>();
    const sources: LightSource[] = [];
    if (L) {
      // From the server: everything around the view, whether we can see it or not
      for (let row = 0; row < L.h; row++) {
        for (let col = 0; col < L.w; col++) {
          const k = row * L.w + col;
          if (L.opaque[k] === "1") opaque.add(this.tileKey(L.x0 + col, L.y0 - row));
          if (L.fullbright[k] === "1") fullbright.add(this.tileKey(L.x0 + col, L.y0 - row));
        }
      }
      for (const src of L.sources) sources.push(src);
    }
    const grid = computeCorners(X0, YT, N, M, sources, opaque, fullbright);
    // lighting_corner/update_objects(): scale so no channel goes over 1, round to 1/64
    const ctx = corners.getContext();
    const img = ctx.createImageData(CW, CH);
    for (let ci = 0; ci < CW * CH; ci++) {
      const [r, g, b] = cornerColour(grid, ci);
      img.data[ci * 4] = r * 255;
      img.data[ci * 4 + 1] = g * 255;
      img.data[ci * 4 + 2] = b * 255;
      img.data[ci * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    corners.refresh();
    corners.setFilter(Phaser.Textures.FilterMode.LINEAR);
    // Stretch the corners over the tiles: pixel centres land on the corners, linear filtering blends between them
    rt.draw(image, -TILE / 2, -TILE / 2);
    under?.();
    // No lighting object here: full brightness
    const ox = (X0 - 1) * TILE;
    const oy = -YT * TILE;
    for (const k of fullbright) {
      const [x, y] = k.split(",").map(Number);
      if (x < X0 || x >= X0 + N || y > YT || y <= YT - M) continue;
      rt.fill(0xffffff, 1, (x - 1) * TILE - ox, -y * TILE - oy, TILE, TILE);
    }
  }

  // ---- fx ----
  fx(f: FxPacket) {
    if (f.kind === "maptext" && f.text && f.x !== undefined && f.y !== undefined) {
      // flick_overlay() of an image with maptext: shown for a moment, to this viewer only
      const c = tileCenter(f.x, f.y);
      const t = this.add.text(c.x, c.y, f.text, { fontFamily: "monospace", fontSize: "8px", color: f.color ?? "#ffffff", resolution: 3 }).setOrigin(0.5, 0.5).setAlpha(180 / 255);
      this.worldLayer.add(t);
      t.setDepth(20000);
      this.time.delayedCall(f.duration ?? 800, () => t.destroy());
      return;
    }
    if (f.kind === "splash") {
      // obj/screen/splash: the title screen over the view, fading away as you arrive
      const host = this.game.canvas.parentElement;
      if (!host) return;
      const el = document.createElement("div");
      el.style.cssText = `position:absolute; inset:0; pointer-events:none; z-index:5; background:#000 url(${TITLE_ART}) no-repeat 0 0 / 500% 400%; image-rendering:pixelated; opacity:1`;
      host.append(el);
      requestAnimationFrame(() => {
        el.style.transition = `opacity ${f.duration ?? 3000}ms linear`;
        el.style.opacity = "0";
      });
      setTimeout(() => el.remove(), (f.duration ?? 3000) + 100);
      return;
    }
    if (f.kind === "card" && f.title) {
      const host = this.game.canvas.parentElement;
      if (host) showCard(host, f.title, f.text ?? "", f.color ?? "#ffb84a", f.duration ?? 5500);
      return;
    }
    if (f.kind === "cinematic" && f.steps?.length) {
      const host = this.game.canvas.parentElement;
      if (host) void playCinematic(host, f.icon ?? "icons/effects/station_explosion", f.steps, f.duration ?? 0);
      return;
    }
    if (f.kind === "color" && f.colorSteps) {
      animateClientColor(f.colorSteps);
      return;
    }
    if (f.kind === "screen" && f.matrix) {
      this.screenTween?.stop();
      const [a, b, d, e] = f.matrix;
      const back = f.back;
      const duration = f.duration ?? 500;
      this.screenTween = this.tweens.add({
        targets: this.screen,
        a, b, d, e,
        duration,
        ease: "Quad.easeInOut",
        onComplete: () => {
          if (!back) return;
          this.screenTween = this.tweens.add({ targets: this.screen, a: back[0], b: back[1], d: back[2], e: back[3], duration, ease: "Quad.easeInOut", yoyo: true, repeat: -1 });
        },
      });
      return;
    }
    if (f.kind === "animate" && f.id !== undefined) {
      const a = this.atoms.get(f.id);
      if (!a) {
        const now = Date.now();
        for (const [id, p] of this.pendingAnimations) if (now - p.at >= PENDING_ANIMATION_MS) this.pendingAnimations.delete(id);
        this.pendingAnimations.set(f.id, { f, at: now });
        return;
      }
      a.animation?.destroy();
      a.animation = undefined;
      a.animBind = undefined;
      const baseAlpha = a.container.alpha;
      // Only a fade has a say in the alpha; otherwise it stays the atom's own to change
      const fades = !!f.offsets?.some((o) => o.alpha !== undefined);
      const grows = !!f.offsets?.some((o) => o.scale !== undefined);
      const offset = { px: 0, py: 0, alpha: baseAlpha * 255, turn: 0, scale: 1 };
      const bind: NonNullable<AtomView["animBind"]> = {
        sprites: a.sprites.map((s) => s.sprite),
        base: [],
        apply: () => {
          const rad = (offset.turn * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          bind.sprites.forEach((s, i) => {
            if (!s.active) return;
            // Turned about the sprite's middle: the origin moved by the middle's offset less its rotated offset
            const vx = (0.5 - s.originX) * s.displayWidth;
            const vy = (0.5 - s.originY) * s.displayHeight;
            s.setAngle(offset.turn);
            s.setPosition(bind.base[i][0] + offset.px + vx - (vx * cos - vy * sin), bind.base[i][1] - offset.py + vy - (vx * sin + vy * cos));
          });
          if (fades) a.container.setAlpha(offset.alpha / 255);
          if (grows) a.container.setScale((a.snap.resize ?? 1) * offset.scale);
        },
      };
      bind.base = bind.sprites.map((s) => [s.x, s.y] as const);
      const apply = bind.apply;
      if (!f.offsets?.length) return;
      a.animBind = bind;
      a.animation = this.tweens.chain({
        targets: offset,
        loop: f.loop ? -1 : 0,
        tweens: f.offsets.map((o) => ({ px: o.px, py: o.py, ...(o.alpha !== undefined && { alpha: o.alpha }), ...(o.turn !== undefined && { turn: o.turn }), ...(o.scale !== undefined && { scale: o.scale }), duration: o.ms, onUpdate: apply })),
        onStop: () => ((offset.px = offset.py = offset.turn = 0), (offset.scale = 1), (offset.alpha = baseAlpha * 255), apply(), a.animBind === bind && (a.animBind = undefined)),
      });
      return;
    }
    if (f.kind === "shake") {
      // shake_camera()'s strength is in tiles; Phaser's intensity is a fraction of the view (15 tiles across)
      this.cameras.main.shake(f.duration ?? 300, f.strength !== undefined ? Math.min(0.05, f.strength / 15) : 0.01);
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
        // do_item_attack_animation(): the effect or the item over the target for half a second, fading to alpha 175
        // over the first 0.3 seconds
        void loadIcon(f.icon).then((meta) => {
          const def = meta?.states[f.state ?? ""];
          if (!meta || !def || !t.container.active) return;
          const x = t.container.x;
          const y = t.container.y;
          const img = this.add.sprite(x, y, f.icon!, frameIndex(def, SOUTH, 0));
          this.worldLayer.add(img);
          img.setDepth(20000);
          if (f.effect) {
            // An effect (punch, kick, claw...) is an animation: play its frames once, at their own pace
            let frame = 0;
            const step = () => {
              if (!img.active || frame + 1 >= def.frames) return;
              frame++;
              img.setFrame(frameIndex(def, SOUTH, frame));
              this.time.delayedCall(Math.max(50, (def.delay?.[frame] ?? 1) * 100), step);
            };
            if (def.frames > 1) this.time.delayedCall(Math.max(50, (def.delay?.[0] ?? 1) * 100), step);
          } else {
            // The item used, at three quarters of its size, coming in from the attacker's side (from above when
            // they hit themselves)
            img.setScale(0.75);
            const dx = a ? Math.sign(t.x - a.x) : 0;
            const dy = a ? Math.sign(t.y - a.y) : 0;
            if (!dx && !dy) img.y = y - 16;
            else img.setPosition(x - dx * 16, y + dy * 16);
          }
          this.tweens.add({ targets: img, alpha: 175 / 255, x, y, duration: 300 });
          this.time.delayedCall(500, () => img.destroy());
        });
      }
      return;
    }
    if (f.kind === "flick") {
      const t = f.target !== undefined ? this.atoms.get(f.target) : f.id !== undefined ? this.atoms.get(f.id) : undefined;
      if (f.state === "progress" && t) {
        const running = t.progress.find((b) => b.id === f.id);
        if (f.duration) void this.startProgress(t, f.id ?? 0, f.duration);
        else if (running) this.endProgress(t, running, true);
        return;
      }
      if (f.state === "flip" && t) {
        this.tweens.add({ targets: t.container, angle: (t.snap.turn ?? 0) + 360, duration: f.duration ?? 400, onComplete: () => t.container.setAngle(t.snap.turn ?? 0) });
        return;
      }
      if (f.overlay && t && f.icon && f.state) {
        // flick_overlay_view(): an icon state over the atom for a while, following it as it moves
        const icon = f.icon;
        const state = f.state;
        void loadIcon(icon).then((meta) => {
          const def = meta?.states[state];
          if (!meta || !def || !t.container.active) return;
          const img = this.add.sprite(-TILE / 2 + (f.px ?? 0), TILE / 2 - (f.py ?? 0), icon, frameIndex(def, SOUTH, 0)).setOrigin(0, 1);
          const tint = colorToInt(f.color);
          if (tint !== null) img.setTint(tint);
          t.container.add(img);
          let frame = 0;
          const step = () => {
            if (!img.active || def.frames <= 1) return;
            frame = (frame + 1) % def.frames;
            img.setFrame(frameIndex(def, SOUTH, frame));
            this.time.delayedCall(Math.max(50, (def.delay?.[frame] ?? 1) * 100), step);
          };
          if (def.frames > 1) this.time.delayedCall(Math.max(50, (def.delay?.[0] ?? 1) * 100), step);
          this.time.delayedCall(f.duration ?? 800, () => img.destroy());
        });
        return;
      }
      if (f.icon && f.x !== undefined && f.y !== undefined && (f.fall !== undefined || f.rise)) {
        // A drop pod coming in at an angle from 400 pixels out, or flying back up 200 pixels (supplypod.dm DPfall)
        const c = tileCenter(f.x, f.y);
        const ang = ((f.fall ?? 90) * Math.PI) / 180;
        const from = f.rise ? c : { x: c.x + Math.cos(ang) * 400, y: c.y - Math.sin(ang) * 400 };
        const to = f.rise ? { x: c.x, y: c.y - 200 } : c;
        void loadIcon(f.icon).then((meta) => {
          const def = meta?.states[f.state ?? ""];
          if (!meta || !def) return;
          const img = this.add.sprite(from.x, from.y, f.icon!, frameIndex(def, SOUTH, 0));
          this.worldLayer.add(img);
          img.setDepth(20000);
          if (!f.rise) img.setAngle(90 - f.fall!);
          this.tweens.add({ targets: img, x: to.x, y: to.y, duration: f.duration ?? 400, onComplete: () => img.destroy() });
        });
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
        // No duration given: play the state's animation once through, like BYOND's flick()
        let duration = f.duration;
        if (duration === undefined) {
          const def = metaNow(t.snap.icon)?.states[f.state];
          duration = def ? animLength(def) : 500;
        }
        t.flick = { state: f.state, until: performance.now() + duration };
        this.rebuild(t);
      }
    }
  }

  /**
   * runechat (datums/chatmessage.dm, as current tgstation has it): a message over the atom that fades in at the top of
   * it, pushes up the older ones it would cover and shortens their lives (more for each message and line), then fades
   * out. The words are drawn by runechat_text.ts, behind the radio's or the emote's icon and the language's
   */
  runechat(pkt: RunechatPacket) {
    const v = this.atoms.get(pkt.target);
    if (!v) return;
    // The icons load first, and the messages over one atom keep the order they came in
    const wanted: { icon: string; state: string }[] = [];
    if (pkt.classes.includes("virtual-speaker")) wanted.push({ icon: CHAT_ICONS, state: "radio" });
    else if (pkt.classes.includes("emote")) wanted.push({ icon: CHAT_ICONS, state: "emote" });
    if (pkt.lang) wanted.push(pkt.lang);
    const ready = Promise.all([loadRunechatFonts(), ...wanted.map((w) => loadIcon(w.icon))]);
    v.runeChain = (v.runeChain ?? Promise.resolve()).then(() => ready).then((loaded) => {
      if (this.atoms.get(pkt.target) !== v) return;
      const icons: RunechatIcon[] = [];
      wanted.forEach((w, i) => {
        const def = (loaded[i + 1] as Awaited<ReturnType<typeof loadIcon>>)?.states[w.state];
        if (!def || !this.textures.exists(w.icon)) return;
        const f = this.textures.getFrame(w.icon, frameIndex(def, SOUTH, 0));
        if (f) icons.push({ source: f.source.image as CanvasImageSource, x: f.cutX, y: f.cutY, w: f.cutWidth, h: f.cutHeight });
      });
      this.showRunechat(v, pkt, icons);
    });
  }

  private showRunechat(v: AtomView, pkt: RunechatPacket, icons: RunechatIcon[]) {
    const { canvas, height: mheight } = drawRunechat(pkt, icons);
    const key = `runechat_${++runechatTextures}`;
    this.textures.addCanvas(key, canvas);
    const image = this.add.image(0, 0, key).setOrigin(0.5, 1);
    const body = this.add.container(0, 0, [image]);
    this.worldLayer.add(body);
    body.setDepth(25000).setAlpha(0);
    const now = this.time.now;
    const msg: RuneMessage = { body, key, offset: 0, target: 0, height: mheight, approxLines: Math.max(1, mheight / CHAT_MESSAGE_APPROX_LHEIGHT), start: now, lifespan: pkt.lifespan * 100, timer: null };
    // Older messages the new one would cover move up, each just clear of the one under it (the original moves a
    // message up by the new one's height when it starts under the new one's top, which leaves lines of other
    // heights overlapping)
    let floor = mheight;
    for (const m of [...v.bubble].reverse()) {
      if (m.target < floor) {
        m.target = floor;
        this.tweens.killTweensOf(m);
        this.tweens.add({ targets: m, offset: m.target, duration: CHAT_MESSAGE_SPAWN_TIME });
      }
      floor = m.target + m.height;
    }
    // Those not yet fading live shorter, the more messages and lines there are
    let idx = 1;
    let combinedHeight = msg.approxLines;
    for (const m of v.bubble) {
      combinedHeight += m.approxLines;
      const timeSpent = now - m.start;
      const beforeFade = m.lifespan - CHAT_MESSAGE_EOL_FADE;
      if (timeSpent >= beforeFade) continue;
      const remaining = beforeFade * CHAT_MESSAGE_EXP_DECAY ** idx++ * CHAT_MESSAGE_HEIGHT_DECAY ** combinedHeight;
      // animate_lifespan, from here on, as the original keeps it (animate_start stays where it was)
      m.lifespan = remaining + CHAT_MESSAGE_EOL_FADE;
      this.scheduleRunechat(v, m, now + remaining);
    }
    v.bubble.push(msg);
    this.tweens.add({ targets: body, alpha: 1, duration: CHAT_MESSAGE_SPAWN_TIME });
    this.scheduleRunechat(v, msg, now + msg.lifespan - CHAT_MESSAGE_EOL_FADE);
    this.placeRunechat(v);
  }

  /** Its end of life at this time: it fades out, then goes */
  private scheduleRunechat(v: AtomView, m: RuneMessage, at: number) {
    m.timer?.remove();
    m.timer = this.time.delayedCall(Math.max(0, at - this.time.now), () => {
      this.tweens.add({ targets: m.body, alpha: 0, duration: CHAT_MESSAGE_EOL_FADE });
      m.timer = this.time.delayedCall(CHAT_MESSAGE_EOL_FADE, () => {
        this.dropRunechat(m);
        v.bubble = v.bubble.filter((b) => b !== m);
      });
    });
  }

  private dropRunechat(m: RuneMessage) {
    m.timer?.remove();
    m.body.destroy();
    if (this.textures.exists(m.key)) this.textures.remove(m.key);
  }

  /**
   * Each message starts at the top of the atom (pixel_z = maptext_height, a tile), plus however far the newer ones
   * pushed it. A sprite taller than a tile (megafauna, the xeno queen, mechs) is measured by its tallest part, so the
   * words clear its head: a departure
   */
  private placeRunechat(v: AtomView) {
    let h = TILE;
    for (const s of v.sprites) if (!s.hidden && s.sprite.visible && s.sprite.alpha > 0) h = Math.max(h, TILE / 2 - (s.sprite.y - s.sprite.displayHeight * s.sprite.originY));
    for (const m of v.bubble) m.body.setPosition(Math.round(v.container.x), Math.round(v.container.y + TILE / 2 - h - m.offset));
  }

  // ---- clicking ----
  /** The camera a point of the map is seen through: a picture-in-picture window's, or the main one */
  private cameraAt(p: Phaser.Input.Pointer) {
    return this.pictures.at(p.x, p.y)?.camera ?? this.cameras.main;
  }
  /** Which atom is under the pointer. top-most first, pixel perfect for normal atoms */
  pick(p: Phaser.Input.Pointer): AtomView | null {
    const picture = this.pictures.at(p.x, p.y);
    // A window's border hides what's behind it
    if (picture && !picture.camera) return null;
    const wp = this.cameraAt(p).getWorldPoint(p.x, p.y);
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
    const wp = this.cameraAt(p).getWorldPoint(p.x, p.y);
    const px = Math.floor(((wp.x % TILE) + TILE) % TILE);
    const py = TILE - 1 - Math.floor(((wp.y % TILE) + TILE) % TILE);
    return { px, py };
  }

  /** screen-loc as mouse_angle_from_client() reads it: the mouse in pixels from the eye's place on the screen */
  private screenOffset(p: Phaser.Input.Pointer) {
    const mid = this.cameras.main.midPoint;
    return { sx: Math.round(((p.worldX - mid.x) * 32) / TILE + this.eye.px), sy: Math.round(((mid.y - p.worldY) * 32) / TILE + this.eye.py) };
  }
  /** client/MouseDown: only while the active item takes it */
  private mouseDownActive = false;
  private lastMouseDrag = 0;
  private mouseInput(p: Phaser.Input.Pointer) {
    return { id: this.pick(p)?.id ?? 0, ...this.tilePixel(p), ...this.screenOffset(p) };
  }
  /** client/MouseDrag: what's under the mouse as it moves with the button held, a packet a tick at most */
  private mouseDrag(p: Phaser.Input.Pointer) {
    if (!this.mouseDownActive || !p.isDown) return;
    const now = performance.now();
    if (now - this.lastMouseDrag < 50) return;
    this.lastMouseDrag = now;
    net.send("mousedrag", this.mouseInput(p));
  }

  private onPointerDown(p: Phaser.Input.Pointer) {
    const hudHit = this.hud.pick(p);
    if (hudHit) {
      const movable = this.hud.movableAt(hudHit);
      this.dragFrom = { id: hudHit.itemId ?? 0, hud: hudHit.el.key, ...(movable ? { movable } : {}), x: p.x, y: p.y };
      return;
    }
    const picture = this.pictures.at(p.x, p.y);
    if (picture && !picture.camera) {
      this.dragFrom = { id: 0, movable: `picture:${picture.id}`, x: p.x, y: p.y };
      return;
    }
    const v = this.pick(p);
    this.dragFrom = v ? { id: v.id, x: p.x, y: p.y } : null;
    if (p.button === 0 && this.hud.data.mouseDown) {
      this.mouseDownActive = true;
      net.send("mousedown", this.mouseInput(p));
    }
  }

  /** The picture under the cursor while something is dragged (mouse_drag_pointer = MOUSE_ACTIVE_POINTER) */
  private dragImg: { id: number; el: HTMLImageElement } | null = null;

  /** What a drag of this atom shows under the cursor: the thing itself if its mouse_drag_pointer says so. Everything
   *  on the HUD (held, worn, in the open bag) is an item, and every item's does */
  private dragLook(id: number) {
    const v = this.atoms.get(id);
    if (v) return v.snap.dragPointer ? v.snap : null;
    const d = this.hud.data;
    return [...(d.slots ?? []).map((s) => s.item), ...(d.storage?.items ?? [])].find((i) => i?.id === id) ?? null;
  }

  /** BYOND draws what is being dragged as the cursor, once the mouse has moved far enough for a drag */
  private dragPointer(p: Phaser.Input.Pointer) {
    const from = this.dragFrom;
    if (!from || from.movable || !from.id || !p.isDown) return this.dropDragImg();
    if (!this.dragImg && Math.hypot(p.x - from.x, p.y - from.y) <= 8) return;
    if (this.dragImg?.id !== from.id) {
      this.dropDragImg();
      const look = this.dragLook(from.id);
      if (!look) return;
      const size = Math.round(TILE * this.cameras.main.zoom);
      const el = iconImg(look.icon, look.state, { dir: "dir" in look ? look.dir : undefined, overlays: look.overlays, color: typeof look.color === "string" ? look.color : undefined, alpha: "alpha" in look ? look.alpha : undefined, size });
      Object.assign(el.style, { position: "fixed", pointerEvents: "none", zIndex: "100000", imageRendering: "pixelated" });
      document.body.append(el);
      this.dragImg = { id: from.id, el };
    }
    const ev = p.event as MouseEvent;
    const el = this.dragImg.el;
    el.style.left = `${ev.clientX - el.width / 2}px`;
    el.style.top = `${ev.clientY - el.height / 2}px`;
  }
  /** The drag is over: no picture under the cursor */
  private dropDragImg() {
    this.dragImg?.el.remove();
    this.dragImg = null;
  }

  private onPointerUp(p: Phaser.Input.Pointer) {
    this.dropDragImg();
    // client/MouseUp comes before the Click
    if (this.mouseDownActive) {
      this.mouseDownActive = false;
      net.send("mouseup", this.mouseInput(p));
    }
    if (p.button === 0 && this.radial.click(p.worldX, p.worldY)) {
      this.dragFrom = null;
      return;
    }
    const ev = p.event as MouseEvent;
    const mods = { shift: ev.shiftKey, ctrl: ev.ctrlKey, alt: isAltClick(ev) };
    const button = p.button === 2 ? "right" : p.button === 1 ? "middle" : "left";
    const from = this.dragFrom;
    this.dragFrom = null;
    const hudHit = this.hud.pick(p);
    // Let go over what it was pressed on, it's a click however far the mouse went in between (MouseDrop() with
    // over == src is Click()); a button that can be moved is put where it was let go
    const same = from && !from.movable && (from.hud ? hudHit?.el.key === from.hud && (hudHit.itemId ?? 0) === from.id : !hudHit && this.pick(p)?.id === from.id);
    const moved = from && !same && Math.hypot(p.x - from.x, p.y - from.y) > 8;
    if (moved && from?.movable) {
      // An action button or the toggle dragged: onto another button to swap, anywhere else to put it there
      const loc = this.hud.dropLoc(p);
      if (from.movable.startsWith("picture:")) return void this.hud.dropPicture(Number(from.movable.slice(8)), p);
      if (from.movable === "acttoggle") return void net.hud("actiontoggledrag", { loc });
      const over = this.hud.movableAt(hudHit);
      net.hud("actiondrag", { id: from.movable.slice(4), over: over && over !== "acttoggle" ? over.slice(4) : null, loc });
      return;
    }
    if (moved && from) {
      // Drag and drop
      if (!from.id) return;
      if (hudHit?.slot) net.send("drag", { from: from.id, to: "slot", slot: hudHit.slot });
      // Over another thing in the bag, or over a button: never through it to the map behind
      else if (hudHit) {
        if (hudHit.itemId && hudHit.itemId !== from.id) net.send("drag", { from: from.id, to: hudHit.itemId });
      } else {
        const target = this.pick(p);
        if (target && target.id !== from.id) net.send("drag", { from: from.id, to: target.id });
      }
      return;
    }
    if (hudHit) {
      // What's held, worn, in the open bag or a cyborg's tool is an atom like those on the map
      if ((hudHit.slot || hudHit.action === "storage:item" || hudHit.action === "robot:item") && this.openContext(hudHit.itemId, button, mods, ev)) return;
      this.hud.click(hudHit, button, mods);
      return;
    }
    const picture = this.pictures.at(p.x, p.y);
    if (picture && !picture.camera) return void net.hud("picture", { id: picture.id, button: "select" });
    const v = this.pick(p);
    if (!v) return;
    if (this.openContext(v.id, button, mods, ev)) return;
    // BYOND sends Click, then DblClick for the second click of a double click
    const now = performance.now();
    const dbl = button === "left" && this.lastClick?.id === v.id && now - this.lastClick.at < 400;
    this.lastClick = dbl ? null : { id: v.id, at: now };
    net.send("click", { id: v.id, button, ...mods, ...this.tilePixel(p), ...this.screenOffset(p), ...(dbl ? { dbl: true } : {}) });
  }
  private lastClick: { id: number; at: number } | null = null;

  /** A plain right click asks for the atom's menu */
  private openContext(id: number | undefined, button: string, mods: { shift: boolean; ctrl: boolean; alt: boolean }, ev: MouseEvent): boolean {
    if (!id || button !== "right" || mods.shift || mods.ctrl || mods.alt) return false;
    net.verb("context", { id });
    this.events.emit("contextmenu", { x: ev.clientX, y: ev.clientY });
    return true;
  }

  /** The name of what's under the mouse, for the hint at the bottom left of the map */
  private hoverName = "";
  private hoverHint(p: Phaser.Input.Pointer) {
    const hudHit = this.hud.pick(p);
    if (hudHit) return this.setHoverName((hudHit.itemId && this.atoms.get(hudHit.itemId)?.snap.name) || hudHit.el.label || "");
    if (this.radial.hoveredName) return this.setHoverName(this.radial.hoveredName);
    this.setHoverName(this.pick(p)?.snap.name ?? "");
  }
  private setHoverName(name: string) {
    if (name === this.hoverName) return;
    this.hoverName = name;
    this.events.emit("hovername", name);
  }
}
