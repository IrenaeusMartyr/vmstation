// get_lumcount(), from modules/lighting: how lit a turf is, 0 to 1. The client draws the lighting, so the server
// works the number out the way the original's lighting corners did: every light source in view adds
// power * colour * falloff to each of the turf's four corners, where falloff is
// 1 - clamp01(sqrt(dx² + dy² + LIGHTING_HEIGHT) / light_range), and the corners are averaged over three channels.
// Areas without dynamic lighting are always fully lit.
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import type { Turf } from "../engine/turf";

const LIGHTING_HEIGHT = 1;
/** The furthest a light source reaches in the original (MAX_RANGE of the biggest sources) */
const SEARCH = 8;

function rgb(color: string | null | undefined): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(color ?? "");
  if (!m) return [1, 1, 1];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Every light source within reach of a turf, with the turf it shines from */
function sourcesNear(t: Turf): [Atom, Turf][] {
  const out: [Atom, Turf][] = [];
  for (const o of world.turfsInRange(t, SEARCH)) {
    if (o.lightRange > 0) out.push([o, o]);
    for (const a of o.contents) {
      if (a.lightRange > 0) out.push([a, o]);
      // light_source top_atom: something carried shines from its holder's tile
      for (const c of a.contents) if (c.lightRange > 0) out.push([c, o]);
    }
  }
  return out;
}

export function getLumcount(t: Turf, minlum = 0, maxlum = 1): number {
  if (!t.area || !t.area.dynamicLighting) return 1;
  let total = 0;
  const corners: [number, number][] = [[t.x - 0.5, t.y - 0.5], [t.x + 0.5, t.y - 0.5], [t.x - 0.5, t.y + 0.5], [t.x + 0.5, t.y + 0.5]];
  for (const [src, at] of sourcesNear(t)) {
    if (src.lightPower === 0) continue;
    if (at !== t && !world.lineOfSight(at, t)) continue;
    const range = Math.max(1, src.lightRange);
    const [r, g, b] = rgb(src.lightColor);
    for (const [cx, cy] of corners) {
      const d = Math.sqrt((cx - at.x) ** 2 + (cy - at.y) ** 2 + LIGHTING_HEIGHT);
      const falloff = 1 - Math.min(1, Math.max(0, d / range));
      if (falloff <= 0) continue;
      total += falloff * src.lightPower * (r + g + b);
    }
  }
  total /= 12;
  total = (total - minlum) / (maxlum - minlum);
  return Math.min(1, Math.max(0, total));
}
world.lumcount = (T) => getLumcount(T);
