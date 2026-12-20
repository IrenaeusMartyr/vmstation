// Loads the converted .dmi spritesheets (png + json) on demand and works out which frame to draw.
// frame index = state.offset + frame * dirs + dirIndex, same layout byond uses
import Phaser from "phaser";
import { DMI_DIR_ORDER, NORTH, SOUTH, EAST, WEST, parseMaskedIcon, parseBlendedIcon, type MaskedIcon, type Overlay } from "@vmstation/shared";

export interface StateDef {
  offset: number;
  dirs: number;
  frames: number;
  /** Each frame's delay, in milliseconds */
  delay?: number[];
  loop?: number;
  rewind?: number;
}
export interface DmiMeta {
  width: number;
  height: number;
  columns: number;
  states: Record<string, StateDef>;
}

const metas = new Map<string, DmiMeta | null>();
const pending = new Map<string, Promise<DmiMeta | null>>();
const images = new Map<string, CanvasImageSource>();
let scene: Phaser.Scene | null = null;

export function bindIconScene(s: Phaser.Scene) {
  scene = s;
}

export function iconUrl(icon: string, ext: "png" | "json") {
  return `/assets/${icon}.${ext}`;
}

/** Returns cached meta right away (or undefined if not loaded yet) */
export function metaNow(icon: string): DmiMeta | null | undefined {
  return metas.get(icon);
}

export function loadIcon(icon: string): Promise<DmiMeta | null> {
  if (!icon) return Promise.resolve(null);
  if (metas.has(icon)) return Promise.resolve(metas.get(icon)!);
  const p = pending.get(icon);
  if (p) return p;
  const masked = parseMaskedIcon(icon);
  if (masked) {
    const job = loadMaskedIcon(icon, masked);
    pending.set(icon, job);
    return job;
  }
  const blended = parseBlendedIcon(icon);
  if (blended) {
    const job = loadBlendedIcon(icon, blended);
    pending.set(icon, job);
    return job;
  }
  const job = (async () => {
    try {
      const res = await fetch(iconUrl(icon, "json"));
      if (!res.ok) throw new Error(String(res.status));
      const meta = withMovementStates((await res.json()) as DmiMeta);
      const img = new Image();
      img.src = iconUrl(icon, "png");
      await img.decode();
      images.set(icon, img);
      if (scene && !scene.textures.exists(icon)) {
        scene.textures.addSpriteSheet(icon, img, { frameWidth: meta.width, frameHeight: meta.height });
      }
      metas.set(icon, meta);
      return meta;
    } catch {
      metas.set(icon, null); // Missing icon. Its fine, we just don't draw it
      return null;
    } finally {
      pending.delete(icon);
    }
  })();
  pending.set(icon, job);
  return job;
}

/**
 * A masked icon (shared maskedIcon()): the overlay's first frame kept only where the mask is opaque, in every direction
 * either has (a one-direction side standing for all), as Blend() with a white mask does. One state, named for the
 * overlay's
 */
async function loadMaskedIcon(key: string, m: MaskedIcon): Promise<DmiMeta | null> {
  try {
    const [om, mm] = await Promise.all([loadIcon(m.icon), loadIcon(m.maskIcon)]);
    const odef = om?.states[m.state];
    const mdef = mm?.states[m.maskState];
    if (!om || !mm || !odef || !mdef) {
      metas.set(key, null);
      return null;
    }
    const dirs = Math.max(odef.dirs, mdef.dirs);
    const canvas = document.createElement("canvas");
    canvas.width = mm.width * dirs;
    canvas.height = mm.height;
    const ctx = canvas.getContext("2d")!;
    // destination-in clears everything outside what it draws, so each direction is cut on its own canvas
    const cut = document.createElement("canvas");
    cut.width = mm.width;
    cut.height = mm.height;
    const cctx = cut.getContext("2d")!;
    for (let k = 0; k < dirs; k++) {
      const dir = DMI_DIR_ORDER[k];
      const oi = frameIndex(odef, dir, 0);
      const mi = frameIndex(mdef, dir, Math.min(m.maskFrame, mdef.frames - 1));
      cctx.globalCompositeOperation = "source-over";
      cctx.clearRect(0, 0, cut.width, cut.height);
      cctx.drawImage(images.get(m.icon)!, (oi % om.columns) * om.width, Math.floor(oi / om.columns) * om.height, om.width, om.height, 0, 0, om.width, om.height);
      cctx.globalCompositeOperation = "destination-in";
      cctx.drawImage(images.get(m.maskIcon)!, (mi % mm.columns) * mm.width, Math.floor(mi / mm.columns) * mm.height, mm.width, mm.height, 0, 0, mm.width, mm.height);
      ctx.drawImage(cut, k * mm.width, 0);
    }
    const meta: DmiMeta = { width: mm.width, height: mm.height, columns: dirs, states: { [m.state]: { offset: 0, dirs, frames: 1 } } };
    images.set(key, canvas);
    if (scene && !scene.textures.exists(key)) scene.textures.addSpriteSheet(key, canvas as unknown as HTMLImageElement, { frameWidth: mm.width, frameHeight: mm.height });
    metas.set(key, meta);
    return meta;
  } finally {
    pending.delete(key);
  }
}

/**
 * A blended icon (shared blendedIcon()): the base's first frame, the other overlaid with its lower left corner at
 * (x, y) counted from 1, then every pixel of the swap colour cleared
 */
async function loadBlendedIcon(key: string, b: { icon: string; state: string; overIcon: string; overState: string; x: number; y: number; swapColor: string }): Promise<DmiMeta | null> {
  try {
    const [bm, om] = await Promise.all([loadIcon(b.icon), loadIcon(b.overIcon)]);
    const bdef = bm?.states[b.state];
    const odef = om?.states[b.overState];
    if (!bm || !om || !bdef || !odef) {
      metas.set(key, null);
      return null;
    }
    const canvas = document.createElement("canvas");
    canvas.width = bm.width;
    canvas.height = bm.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const bi = frameIndex(bdef, SOUTH, 0);
    const oi = frameIndex(odef, SOUTH, 0);
    ctx.drawImage(images.get(b.icon)!, (bi % bm.columns) * bm.width, Math.floor(bi / bm.columns) * bm.height, bm.width, bm.height, 0, 0, bm.width, bm.height);
    // BYOND counts y up from the bottom
    ctx.drawImage(images.get(b.overIcon)!, (oi % om.columns) * om.width, Math.floor(oi / om.columns) * om.height, om.width, om.height, b.x - 1, -(b.y - 1), om.width, om.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hex = b.swapColor.replace("#", "");
    const [r, g, bl] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    for (let i = 0; i < data.data.length; i += 4) {
      if (data.data[i] === r && data.data[i + 1] === g && data.data[i + 2] === bl && data.data[i + 3] === 255) data.data[i + 3] = 0;
    }
    ctx.putImageData(data, 0, 0);
    const meta: DmiMeta = { width: bm.width, height: bm.height, columns: 1, states: { [b.state]: { offset: 0, dirs: 1, frames: 1 } } };
    images.set(key, canvas);
    if (scene && !scene.textures.exists(key)) scene.textures.addSpriteSheet(key, canvas as unknown as HTMLImageElement, { frameWidth: bm.width, frameHeight: bm.height });
    metas.set(key, meta);
    return meta;
  } finally {
    pending.delete(key);
  }
}

/** Which column in the state's dir block for a facing */
export function dirIndex(def: StateDef, dir: number): number {
  if (def.dirs <= 1) return 0;
  if (def.dirs === 4) {
    // Diagonals on a 4 dir icon use the east/west sprite, like byond
    if (dir & EAST) return 2;
    if (dir & WEST) return 3;
    if (dir & NORTH) return 1;
    return 0;
  }
  const i = DMI_DIR_ORDER.indexOf(dir);
  return i < 0 ? 0 : i;
}

/** A state that only exists as a movement state is drawn at rest too, as BYOND does (the bolas) */
export function withMovementStates(meta: DmiMeta): DmiMeta {
  for (const key of Object.keys(meta.states)) {
    if (!key.endsWith(":move")) continue;
    const name = key.slice(0, -":move".length);
    meta.states[name] ??= meta.states[key];
  }
  return meta;
}

export function findState(meta: DmiMeta, state: string): StateDef | undefined {
  return meta.states[state] ?? (state === "" ? undefined : undefined);
}

/** How long one pass of a state's animation takes, in ms (flick() plays exactly this long) */
export function animLength(def: StateDef): number {
  if (def.frames <= 1) return 100;
  const delays = (def.delay ?? []).map((d) => Math.max(50, d));
  while (delays.length < def.frames) delays.push(100);
  let total = delays.slice(0, def.frames).reduce((a, d) => a + d, 0);
  if (def.rewind) for (let i = def.frames - 2; i > 0; i--) total += delays[i];
  return total;
}

/** frame number at a point in time (ms since the animation started) */
export function frameAt(def: StateDef, elapsedMs: number, oneShot: boolean): number {
  if (def.frames <= 1) return 0;
  const delays = (def.delay ?? []).map((d) => Math.max(50, d));
  while (delays.length < def.frames) delays.push(100);
  const seq: number[] = [];
  for (let i = 0; i < def.frames; i++) seq.push(i);
  if (def.rewind) for (let i = def.frames - 2; i > 0; i--) seq.push(i);
  const total = seq.reduce((a, f) => a + delays[f], 0);
  const loops = def.loop ?? 0;
  if ((oneShot || loops > 0) && elapsedMs >= total * Math.max(1, loops)) return seq[seq.length - 1];
  let t = elapsedMs % total;
  for (const f of seq) {
    if (t < delays[f]) return f;
    t -= delays[f];
  }
  return seq[seq.length - 1];
}

export function frameIndex(def: StateDef, dir: number, frame: number) {
  return def.offset + frame * def.dirs + dirIndex(def, dir);
}

export function isAnimated(def: StateDef | undefined) {
  return !!def && def.frames > 1;
}

// ---- DOM rendering (hud slots in windows, chat icons, storage windows) ----
const domCache = new Map<string, string>();

/** Draws an icon state into a data url, its overlays with it as the map does (underlays, tints, offsets and all) */
export async function iconDataUrl(icon: string, state: string, dir = SOUTH, overlays: Overlay[] = [], color?: string): Promise<string | null> {
  const key = JSON.stringify([icon, state, dir, overlays, color]);
  const hit = domCache.get(key);
  if (hit) return hit;
  const main: Overlay = { icon, state, color };
  const drawn: { l: Overlay; meta: DmiMeta; def: StateDef }[] = [];
  for (const l of [main, ...overlays]) {
    const meta = await loadIcon(l.icon);
    const def = meta?.states[l.state];
    if (meta && def) drawn.push({ l, meta, def });
  }
  if (!drawn.length) return null;
  // The picture is as big as the icon itself, or as its first overlay if the icon is empty
  const canvas = document.createElement("canvas");
  canvas.width = drawn[0].meta.width;
  canvas.height = drawn[0].meta.height;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  // A layer under 0 is an underlay
  drawn.sort((a, b) => (a.l.layer ?? 0) - (b.l.layer ?? 0));
  for (const { l, meta: { width, height, columns }, def } of drawn) {
    const img = images.get(l.icon)!;
    const idx = frameIndex(def, l.dir || dir, 0);
    const [cx, cy, cw, ch] = l.crop ?? [0, 0, width, height];
    const sx = (idx % columns) * width + cx;
    const sy = Math.floor(idx / columns) * height + cy;
    const tmp = document.createElement("canvas");
    tmp.width = width;
    tmp.height = height;
    const tctx = tmp.getContext("2d")!;
    tctx.drawImage(img, sx, sy, cw, ch, cx, cy, cw, ch);
    if (l.color && l.color[0] === "#") {
      // Multiply tint but keep the alpha, the byond way
      tctx.globalCompositeOperation = "multiply";
      tctx.fillStyle = l.color.length === 4 ? `#${[...l.color.slice(1)].map((c) => c + c).join("")}` : l.color;
      tctx.fillRect(0, 0, width, height);
      tctx.globalCompositeOperation = "destination-in";
      tctx.drawImage(img, sx, sy, cw, ch, cx, cy, cw, ch);
    }
    // Every sprite stands on the tile's bottom left corner, and pixel_y points up. Scaled and turned around its middle
    ctx.save();
    ctx.globalAlpha = (l.alpha ?? 255) / 255;
    ctx.translate((l.px ?? 0) + width / 2, canvas.height - (l.py ?? 0) - height / 2);
    if (l.turn) ctx.rotate((l.turn * Math.PI) / 180);
    if (l.resize) ctx.scale(l.resize, l.resize);
    ctx.drawImage(tmp, -width / 2, -height / 2);
    ctx.restore();
  }
  const url = canvas.toDataURL();
  domCache.set(key, url);
  return url;
}

/** An <img> that fills itself in once the icon loads */
export function iconImg(icon: string, state: string, opts: { dir?: number; size?: number; overlays?: Overlay[]; color?: string; alpha?: number; title?: string } = {}) {
  const img = document.createElement("img");
  img.className = "dmi-icon";
  img.width = img.height = opts.size ?? 32;
  if (opts.title) img.title = opts.title;
  if (opts.alpha !== undefined) img.style.opacity = String(opts.alpha / 255);
  void iconDataUrl(icon, state, opts.dir ?? SOUTH, opts.overlays ?? [], opts.color).then((u) => {
    if (u) img.src = u;
  });
  return img;
}

/** "#rgb" / "#rrggbb" -> 0xrrggbb for phaser tints */
/** The prefix of a colour matrix sent as a colour (atom.color = list(...) in the original) */
const COLOUR_MATRIX_PREFIX = "matrix:";
/**
 * A BYOND colour matrix (rr,rg,rb,ra, gr,gg,gb,ga, br,bg,bb,ba, ar,ag,ab,aa, cr,cg,cb,ca: each input channel's share of
 * each output, then the constants) as Phaser's ColorMatrix wants it: each output channel's row, offsets out of 255
 */
export function colourMatrixOf(c: string | undefined | null): number[] | null {
  if (!c?.startsWith(COLOUR_MATRIX_PREFIX)) return null;
  const m = c.slice(COLOUR_MATRIX_PREFIX.length).split(",").map(Number);
  if (m.length !== 20 || m.some((x) => !Number.isFinite(x))) return null;
  const out: number[] = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) out.push(m[col * 4 + row]);
    out.push(m[16 + row] * 255);
  }
  return out;
}

export function colorToInt(c: string | undefined | null): number | null {
  if (!c || c[0] !== "#") return null;
  let hex = c.slice(1);
  if (hex.length === 3) hex = [...hex].map((x) => x + x).join("");
  if (hex.length < 6) return null;
  return parseInt(hex.slice(0, 6), 16);
}
