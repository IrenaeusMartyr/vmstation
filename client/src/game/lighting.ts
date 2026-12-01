// The original's lighting maths (code/modules/lighting), with no rendering in it so the server's tests can check it.
// Every light lights the corners of the turfs it can see (view() from its turf): LUM_FALLOFF by distance to the
// corner times its power, in its colour. Turfs with anything opaque on them give no corners of their own (so walls
// are lit through their neighbours' corners), and neither do turfs without dynamic lighting. Each corner's colour is
// scaled down if any channel goes over 1 and rounded to 1/64 (lighting_corner/update_objects()); a turf then blends
// its four corners across itself, and the result multiplies the world.

/** LIGHTING_HEIGHT: the lights' height off the floor on the pseudo z axis */
export const LIGHTING_HEIGHT = 1;
/** A turf's four corners as offsets into the corner grid: [right?, below?] */
const CORNER_OFFSETS: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];

export interface LightSource {
  x: number;
  y: number;
  range: number;
  power: number;
  color?: string;
}

/** The corner grid for a block of tiles: X0 is the leftmost tile, YT the top one; corner (i, j) is at the top left of
 *  tile (X0 + i, YT - j), i.e. world position (X0 + i - 0.5, YT - j + 0.5) */
export interface CornerGrid {
  X0: number;
  YT: number;
  /** corners across and down: tiles + 1 */
  CW: number;
  CH: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

/** parse_light_color(): the colour's channels as 0..1 (no colour is white) */
export function lightRgb(color: string | undefined): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color ?? "");
  if (!m) return [1, 1, 1];
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** LUM_FALLOFF(C, T) * light_power for a corner dx, dy tiles from the light */
export function lumFalloff(dx: number, dy: number, range: number, power: number) {
  return (1 - Math.min(1, Math.max(0, Math.sqrt(dx * dx + dy * dy + LIGHTING_HEIGHT) / Math.max(1, range)))) * power;
}

/** BYOND's view(): walk a line from the light to the tile; any opaque tile in between (not the ends) blocks it */
export function lineOfLight(x0: number, y0: number, x1: number, y1: number, opaque: Set<string>) {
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
    if ((x !== x1 || y !== y1) && opaque.has(`${x},${y}`)) return false;
  }
  return true;
}

/**
 * The summed light at every corner of a block of tiles. opaque and fullbright are "x,y" tile keys
 */
export function computeCorners(X0: number, YT: number, tilesW: number, tilesH: number, sources: LightSource[], opaque: Set<string>, fullbright: Set<string>): CornerGrid {
  const CW = tilesW + 1;
  const CH = tilesH + 1;
  const r = new Float32Array(CW * CH);
  const g = new Float32Array(CW * CH);
  const b = new Float32Array(CW * CH);
  for (const src of sources) {
    if (!src.power || src.range <= 0) continue;
    const [cr, cg, cb] = lightRgb(src.color);
    const R = Math.ceil(src.range);
    const done = new Set<number>();
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const tx = src.x + dx;
        const ty = src.y + dy;
        const key = `${tx},${ty}`;
        // get_corners(): nothing from opaque turfs or turfs without dynamic lighting
        if (opaque.has(key) || fullbright.has(key)) continue;
        if (!lineOfLight(src.x, src.y, tx, ty, opaque)) continue;
        for (const [hx, hy] of CORNER_OFFSETS) {
          const i = tx - X0 + hx;
          const j = YT - ty + hy;
          if (i < 0 || j < 0 || i >= CW || j >= CH) continue;
          const ci = j * CW + i;
          if (done.has(ci)) continue;
          done.add(ci);
          const lum = lumFalloff(tx + (hx ? 0.5 : -0.5) - src.x, ty + (hy ? -0.5 : 0.5) - src.y, src.range, src.power);
          if (lum === 0) continue;
          r[ci] += lum * cr;
          g[ci] += lum * cg;
          b[ci] += lum * cb;
        }
      }
    }
  }
  return { X0, YT, CW, CH, r, g, b };
}

/** lighting_corner/update_objects(): the colour a corner shows, 0..1 per channel */
export function cornerColour(grid: CornerGrid, ci: number): [number, number, number] {
  const mx = Math.max(grid.r[ci], grid.g[ci], grid.b[ci]);
  const f = mx > 1 ? 1 / mx : 1;
  const round = (v: number) => Math.round(Math.max(0, v) * 64) / 64;
  return [round(grid.r[ci] * f), round(grid.g[ci] * f), round(grid.b[ci] * f)];
}

/** The corner at world position (cx, cy) (cx, cy on half tiles) */
export function cornerAt(grid: CornerGrid, cx: number, cy: number): [number, number, number] {
  const i = Math.round(cx - grid.X0 + 0.5);
  const j = Math.round(grid.YT + 0.5 - cy);
  return cornerColour(grid, j * grid.CW + i);
}
