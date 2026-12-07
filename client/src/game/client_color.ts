// client.color: a colour matrix over the whole view, as an SVG feColorMatrix on the game canvas, animated between
// matrices like animate(client, color = ...). The monochrome client colour shares the canvas filter.
import type { ClientColorStep } from "@vmstation/shared";

/** BYOND's twelve-number colour matrix: the red, green and blue rows, then the constant row */
type ColorMatrix = readonly number[];

const IDENTITY: ColorMatrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const FILTER_ID = "client-color";

let canvas: HTMLCanvasElement | null = null;
let monochrome = false;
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

function apply(): void {
  if (!canvas) return;
  const filters: string[] = [];
  if (!isIdentity(current)) {
    matrixElement().setAttribute("values", toFeValues(current));
    filters.push(`url(#${FILTER_ID})`);
  }
  if (monochrome) filters.push("grayscale(100%)");
  canvas.style.filter = filters.join(" ");
}

export function setClientCanvas(c: HTMLCanvasElement): void {
  canvas = c;
  apply();
}

/** The monochrome client colour (datum/client_colour/monochrome) */
export function setMonochrome(on: boolean): void {
  if (on === monochrome) return;
  monochrome = on;
  apply();
}

/** SINE_EASING|EASE_OUT */
const sineOut = (t: number) => Math.sin((t * Math.PI) / 2);

/** client.color = the first step's matrix at once, then animate() through the rest, each over its own time */
export function animateClientColor(steps: ClientColorStep[]): void {
  cancelAnimationFrame(animation);
  const queue = steps.map((s) => ({ to: s.matrix ?? IDENTITY, ms: s.ms, ease: s.easeOut ? sineOut : (t: number) => t }));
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
