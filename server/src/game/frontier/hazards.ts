// What lies between the worlds (a departure, docs/2026-12-21-frontier.md): the Lantern's own heat, a belt of rock, banks
// of nebula and the ion storms that wander through them. Each covers cells of the overmap and does something to a ship
// inside it. A rock hits a ship that goes through the belt too fast; the nebula hides whatever is in it and blinds it;
// a storm strips shields and shorts machines; the star cooks anybody who comes too near.
import { prob, rand } from "../util";
import { OVERMAP_SIZE, sectors } from "../overmap/overmap";

export type HazardKind = "heat" | "belt" | "nebula" | "storm";
export const HAZARD_INFO: Record<HazardKind, { name: string; warning: string; color: string }> = {
  heat: { name: "the Lantern's glare", warning: "Hull temperature rising. Come away from the star.", color: "#ff8a30" },
  belt: { name: "the Gravel", warning: "Entering the Gravel. Half speed or less, or it will come in through the wall.", color: "#8a7a68" },
  nebula: { name: "a nebula bank", warning: "Entering a nebula bank. Sensors are short, and so is everyone else's sight of us.", color: "#9a5ad0" },
  storm: { name: "an ion storm", warning: "Ion storm! Shields are bleeding off.", color: "#50c8ff" },
};

/** The still ones, by cell */
export const cells = new Map<string, HazardKind>();
export interface Storm {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}
export const storms: Storm[] = [];
const key = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;
const CENTRE = Math.floor(OVERMAP_SIZE / 2);

/** What a ship at a place is in, the worst first */
export function hazardAt(x: number, y: number): HazardKind | null {
  if (storms.some((S) => Math.hypot(S.x - x, S.y - y) <= S.radius)) return "storm";
  return cells.get(key(x, y)) ?? null;
}
/** Whether it is hidden by gas, whatever else is there */
export const inNebula = (x: number, y: number) => cells.get(key(x, y)) === "nebula";

const busy = (x: number, y: number, clear: number) => [...sectors.values()].some((s) => Math.hypot(s.x - x, s.y - y) <= clear);
const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < OVERMAP_SIZE && y < OVERMAP_SIZE;

export function layHazards() {
  cells.clear();
  storms.length = 0;
  // The star, and the cells round it
  for (let x = CENTRE - 1; x <= CENTRE + 1; x++) for (let y = CENTRE - 1; y <= CENTRE + 1; y++) cells.set(key(x, y), "heat");
  // The Gravel: a broken ring with gaps in it, so there is always a way round
  const gap = Math.random() * Math.PI * 2;
  for (let x = 0; x < OVERMAP_SIZE; x++) {
    for (let y = 0; y < OVERMAP_SIZE; y++) {
      const d = Math.hypot(x - CENTRE, y - CENTRE);
      if (d < 9.2 || d > 10.8) continue;
      const a = (Math.atan2(y - CENTRE, x - CENTRE) - gap + Math.PI * 4) % ((Math.PI * 2) / 3);
      if (a < 0.45 || busy(x, y, 1) || prob(18)) continue;
      cells.set(key(x, y), "belt");
    }
  }
  // Banks of gas: each a walk of a dozen or so cells
  for (let n = 0; n < 6; n++) {
    let x = rand(3, OVERMAP_SIZE - 4);
    let y = rand(3, OVERMAP_SIZE - 4);
    for (let i = 0; i < 26; i++) {
      if (inside(x, y) && !cells.has(key(x, y)) && !busy(x, y, 0.5)) cells.set(key(x, y), "nebula");
      if (prob(50)) x += prob(50) ? 1 : -1;
      else y += prob(50) ? 1 : -1;
      x = Math.max(1, Math.min(OVERMAP_SIZE - 2, x));
      y = Math.max(1, Math.min(OVERMAP_SIZE - 2, y));
    }
  }
  for (let n = 0; n < 3; n++) storms.push(newStorm(n + 1));
}

function newStorm(id: number): Storm {
  const a = Math.random() * Math.PI * 2;
  const r = 5 + Math.random() * 9;
  const way = Math.random() * Math.PI * 2;
  const speed = 0.008 + Math.random() * 0.012;
  return { id, x: CENTRE + Math.cos(a) * r, y: CENTRE + Math.sin(a) * r, vx: Math.cos(way) * speed, vy: Math.sin(way) * speed, radius: 1.1 + Math.random() * 0.9 };
}

/** Once a second: the storms drift, turn back at the edge of the map, and are pushed off by Candlewick's lamp */
export function moveStorms() {
  const lamp = sectors.get("candlewick");
  for (const S of storms) {
    S.x += S.vx;
    S.y += S.vy;
    if (S.x < 1 || S.x > OVERMAP_SIZE - 2) S.vx = Math.abs(S.vx) * (S.x < 1 ? 1 : -1);
    if (S.y < 1 || S.y > OVERMAP_SIZE - 2) S.vy = Math.abs(S.vy) * (S.y < 1 ? 1 : -1);
    if (lamp) {
      const d = Math.hypot(S.x - lamp.x, S.y - lamp.y);
      if (d < S.radius + 1.5) {
        const v = Math.hypot(S.vx, S.vy);
        S.vx = ((S.x - lamp.x) / (d || 1)) * v;
        S.vy = ((S.y - lamp.y) / (d || 1)) * v;
      }
    }
  }
}
