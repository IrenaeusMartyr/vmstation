// client.color: a colour matrix over the game world (the HUD has NO_CLIENT_COLOR), as a colour matrix post effect on
// the map's camera. The mob's highest priority client colour sets it; animate(client, color = ...) runs through
// matrices and back to it. Without WebGL it is an SVG feColorMatrix on the canvas instead: Firefox draws a WebGL
// canvas under an SVG filter black, so that is only the fallback
import type Phaser from "phaser";
import type { ClientColorStep } from "@vmstation/shared";

/** BYOND's twelve-number colour matrix: the red, green and blue rows, then the constant row */
type ColorMatrix = readonly number[];

const IDENTITY: ColorMatrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const FILTER_ID = "client-color";

let canvas: HTMLCanvasElement | null = null;
/** The map's camera, whose post effect the colour is, and that effect while there is a colour */
let camera: Phaser.Cameras.Scene2D.Camera | null = null;
let fx: Phaser.FX.ColorMatrix | null = null;
/** The mob's client colour, which an animation returns to */
let base: ColorMatrix = IDENTITY;
let current: ColorMatrix = IDENTITY;
let colorMatrix: SVGFEColorMatrixElement | null = null;
let animation = 0;

/** The hidden SVG holding the filter the canvas points at */
function matrixElement(): SVGFEColorMatrixElement {
  if (colorMatrix) return colorMatrix;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.style.position = "absolute";
  const filter = document.createElementNS(ns, "filter");
  filter.id = FILTER_ID;
  filter.setAttribute("color-interpolation-filters", "sRGB");
  colorMatrix = document.createElementNS(ns, "feColorMatrix");
  colorMatrix.setAttribute("type", "matrix");
  filter.append(colorMatrix);
  svg.append(filter);
  document.body.append(svg);
  return colorMatrix;
}

/** BYOND's r' = r*rr + g*gr + b*br + cr as feColorMatrix's four rows of five */
function toFeValues(m: ColorMatrix): string {
  const [rr, rg, rb, gr, gg, gb, br, bg, bb, cr, cg, cb] = m;
  return [rr, gr, br, 0, cr, rg, gg, bg, 0, cg, rb, gb, bb, 0, cb, 0, 0, 0, 1, 0].join(" ");
}

function isIdentity(m: ColorMatrix): boolean {
  return m.every((v, i) => v === IDENTITY[i]);
}

/** The same matrix as Phaser's ColorMatrix: four rows of five, the constants out of 255 */
function toPhaserValues(m: ColorMatrix): number[] {
  const [rr, rg, rb, gr, gg, gb, br, bg, bb, cr, cg, cb] = m;
  return [rr, gr, br, 0, cr * 255, rg, gg, bg, 0, cg * 255, rb, gb, bb, 0, cb * 255, 0, 0, 0, 1, 0];
}

function apply(): void {
  if (camera?.postFX) {
    if (canvas) canvas.style.filter = "";
    if (isIdentity(current)) {
      if (fx) camera.postFX.remove(fx as unknown as Phaser.FX.Controller);
      fx = null;
      return;
    }
    fx ??= camera.postFX.addColorMatrix();
    fx.set(toPhaserValues(current));
    return;
  }
  if (!canvas) return;
  if (isIdentity(current)) {
    canvas.style.filter = "";
    return;
  }
  matrixElement().setAttribute("values", toFeValues(current));
  canvas.style.filter = `url(#${FILTER_ID})`;
}

/** The canvas, and the map's camera when the game draws with WebGL */
export function setClientCanvas(c: HTMLCanvasElement, cam?: Phaser.Cameras.Scene2D.Camera): void {
  canvas = c;
  const webgl = cam && cam.postFX ? cam : null;
  if (webgl !== camera) {
    if (fx && camera?.postFX) camera.postFX.remove(fx as unknown as Phaser.FX.Controller);
    fx = null;
    camera = webgl;
  }
  apply();
}

/** update_client_colour(): the highest priority client colour, or none. Every HUD update carries it, so only a change
 * of colour replaces whatever an animation left behind */
export function setClientColour(matrix: number[] | null | undefined): void {
  const next = matrix?.length === 12 ? matrix : IDENTITY;
  if (next.every((v, i) => v === base[i])) return;
  cancelAnimationFrame(animation);
  base = next;
  current = base;
  apply();
}

/** SINE_EASING|EASE_OUT */
const sineOut = (t: number) => Math.sin((t * Math.PI) / 2);

/** animate(client, color = ...): through each step's matrix over its own time (0 sets it at once), staying on the last.
 * A null matrix is the mob's client colour */
export function animateClientColor(steps: ClientColorStep[]): void {
  cancelAnimationFrame(animation);
  const old = base;
  const queue = steps.map((s) => ({ to: s.matrix ?? old, ms: s.ms, ease: s.easeOut ? sineOut : (t: number) => t }));
  let from = current;
  let started = performance.now();
  const frame = (now: number) => {
    const step = queue[0];
    if (!step) return;
    const t = step.ms > 0 ? Math.min(1, (now - started) / step.ms) : 1;
    const k = step.ease(t);
    current = from.map((v, i) => v + (step.to[i] - v) * k);
    apply();
    if (t >= 1) {
      queue.shift();
      from = step.to;
      started = now;
    }
    if (queue.length) animation = requestAnimationFrame(frame);
  };
  animation = requestAnimationFrame(frame);
}
