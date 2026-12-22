// The Vigil (a departure, docs/2026-12-21-frontier.md): not a world, but what is left of the people of one. The Builders
// asked at ten doors when the star was going out. Nine opened on bare ground. At the nearest there were people, and they
// gave up the world they lived on to light the lamp, and lived in a ship beside it ever after to see that it stayed lit.
// She was given a drive to go anywhere in, and it was never used. Two hundred years ago the star took a breath, and she
// broke in three.
//
// The three pieces lie side by side with their insides showing: the bow, with the bridge and the watch room; the Street,
// a ring of front doors round an orchard that is still alive; the stern, with the berths, the reactor and the hold. What
// is torn, what is sealed, who lived where and what is hidden in the back of the wardrobe are dealt afresh each round,
// and she may lie either way round.
import { DRIFTS, barge, PADR, street } from "./planet_vigil_street";
import { bow } from "./planet_vigil_bow";
import { Dice, Wreck, blocked, finish, isVoid, isWall, settle, type Room } from "./planet_vigil_kit";
import * as L from "./planet_vigil_life";
import * as V from "./planet_vigil_parts";
import { sites } from "./planet_vigil_sites";
import { stern } from "./planet_vigil_stern";
import { PlanetGrid } from "./planet_builder";
import type { PlanetDef } from "./planet_parts";

const PLATES = 5;
const JARS = 6;
const near = (at: [number, number][], x: number, y: number, d: number) => at.some(([a, b]) => Math.hypot(a - x, b - y) < d);

export function buildVigil(g: PlanetGrid, seed: number): void {
  const dice = new Dice(seed);
  const W = new Wreck(dice, seed);
  // The orchard always kept its air. Of the rest, three did: among the school, a shop, the chart room and the berths
  const air = dice.shuffle([true, true, true, false]);
  const F = bow(W, air[0]);
  const M = street(W, [air[1], air[2]]);
  const S = stern(W, air[3]);
  sites(W);

  // What ties the pieces together: her own ribs, and the cables somebody ran afterwards
  const [f, m, s] = [F.H.floors(), M.H.floors(), S.H.floors()];
  const part = (all: Set<string>, ok: (x: number, y: number) => boolean) => new Set([...all].filter((k) => ok(...(k.split(",").map(Number) as [number, number]))));
  W.span(part(m, (x, y) => x < 52 && y > 82 && y < 97), part(f, (x) => x > 28), "rib");
  W.span(part(m, (x, y) => x > 88 && y > 82 && y < 97), part(s, (x) => x < 112), "rib");
  W.span(part(m, (x, y) => x < 60 && y > 100), part(f, (_, y) => y > 100), "cable");
  W.span(part(m, (x, y) => x > 80 && y > 100), part(s, (_, y) => y > 104), "cable");

  // Who is walking about in her
  const empty = (x: number, y: number) => !isVoid(W.g.getTurf(x, y)) && !isWall(W.g.getTurf(x, y)) && !W.g.objsAt(x, y).some((a) => !a.type.startsWith("/obj/effect")) && !W.sealed.has(`${x},${y}`);
  const walkers: [number, number][] = [];
  const post = (R: Room, n: number, type: string, apart: number, at = walkers) => {
    for (const k of dice.shuffle([...R.tiles])) {
      if (n <= 0) return;
      const [x, y] = k.split(",").map(Number);
      if (!empty(x, y) || near(at, x, y, apart)) continue;
      at.push([x, y]);
      W.g.add(x, y, type);
      n--;
    }
  };
  for (const R of dice.shuffle([...F.foes]).slice(0, 3)) post(R, 1, L.LATE_WATCH, 9);
  post(M.H.rooms[0], 3, L.LATE_WATCH, 18);
  for (const R of dice.shuffle([...S.foes]).slice(0, 3)) post(R, 1, L.LATE_WATCH, 9);
  const moths: [number, number][] = [];
  for (const { x, y } of dice.shuffle([...W.lamps])) if (moths.length < 14 && !near(moths, x, y, 9) && !W.sealed.has(`${x},${y}`) && !isVoid(W.g.getTurf(x, y))) moths.push([x, y]), W.g.add(x, y, L.MOTH);

  // Either way round, with the barge alongside
  const mirrored = dice.chance(0.5);
  const X = (x: number) => (mirrored ? V.SIZE + 1 - x : x);
  const turn = (k: string) => { const [x, y] = k.split(","); return `${X(Number(x))},${y}`; };
  const N = new Wreck(dice, seed);
  for (const k of W.shut) N.shut.add(turn(k));
  settle(W, N.g, mirrored);
  for (const k of W.vital) N.vital.add(turn(k));
  for (const k of W.sealed) N.sealed.add(turn(k));
  barge(N);
  const home: [number, number] = [PADR.x0 - 2, PADR.y0 + 10];
  const deck = N.reach(...home);
  const ring = new Set([...m].map(turn));
  N.span(deck, part(ring, (x, y) => Math.abs(x - 70) < 9 && y < 74), "rib");
  N.span(deck, part(ring, (x) => x < 62), "cable");
  N.span(deck, part(ring, (x) => x > 80), "cable");
  N.mend(...home);

  // Live ends, where she is torn
  const ends: [number, number][] = [];
  const torn: [number, number][] = [];
  for (let y = PADR.y1 + 14; y <= V.SIZE - 6; y++) for (let x = 6; x <= V.SIZE - 5; x++) if (N.g.getTurf(x, y) === V.BUCKLED && !blocked(N.g, x, y)) torn.push([x, y]);
  for (const [x, y] of dice.shuffle(torn)) if (ends.length < 7 && !near(ends, x, y, 13)) ends.push([x, y]), N.g.add(x, y, L.LIVE_END);

  // What is hidden. The plates and the jars are all this side of the doors that want them
  const open = new Set<string>();
  {
    const all = N.reach(...home);
    const queue = [home.join(",")];
    open.add(queue[0]);
    for (const k of queue) {
      const [x, y] = k.split(",").map(Number);
      for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const n = `${x + dx},${y + dy}`;
        if (open.has(n) || !all.has(n) || N.g.objsAt(x + dx, y + dy).some((a) => a.type === V.PORTAL)) continue;
        open.add(n);
        queue.push(n);
      }
    }
  }
  const hides = dice.shuffle(W.hides.map((h) => ({ ...h, x: X(h.x) })).filter((h) => open.has(`${h.x},${h.y}`)));
  if (hides.length < PLATES + JARS) throw new Error(`the Vigil: only ${hides.length} places left to hide things`);
  const spread: [number, number][] = [];
  const hide = () => {
    let i = hides.findIndex((h) => !near(spread, h.x, h.y, 14));
    if (i < 0) i = 0;
    const [h] = hides.splice(i, 1);
    spread.push([h.x, h.y]);
    return h;
  };
  for (let i = 0; i < PLATES; i++) { const h = hide(); const p = L.logPlate(i); N.g.add(h.x, h.y, p.type, p.vars); }
  for (let i = 0; i < JARS; i++) { const h = hide(); N.g.add(h.x, h.y, L.JAR); }
  const small = dice.shuffle(DRIFTS.slice());
  for (const h of hides) { const it = small.pop(); if (it) N.g.add(h.x, h.y, it.type, it.vars); }

  // What drifts beside her: big things well clear of any walk, small things anywhere
  const clear = (x: number, y: number, r: number, up = r) => {
    for (let j = -r; j <= up; j++) for (let i = -r; i <= r; i++) if (!isVoid(N.g.getTurf(x + i, y + j))) return false;
    return true;
  };
  const big: [number, number][] = [];
  for (let y = 1; y <= V.SIZE; y++) for (let x = 1; x <= V.SIZE; x++) if (N.g.objsAt(x, y).some((a) => a.type === V.NOZZLE)) big.push([x, y]);
  const spots: [number, number][] = [];
  for (let y = 4; y <= V.SIZE - 5; y++) for (let x = 4; x <= V.SIZE - 3; x++) if (isVoid(N.g.getTurf(x, y))) spots.push([x, y]);
  for (const [x, y] of dice.shuffle(spots)) {
    if (big.length >= 17) break;
    if (near(big, x, y, 9) || !clear(x, y, 2, 4)) continue;
    big.push([x, y]);
    N.g.add(x, y, V.CHUNKS[big.length % 4]);
  }
  const breaks: [number, number][] = [];
  for (let y = PADR.y1 + 12; y <= V.SIZE - 4; y++) for (let x = 4; x <= V.SIZE - 3; x++) if (N.g.getTurf(x, y) === V.BUCKLED) breaks.push([x, y]);
  const bits: [number, number][] = [];
  for (const [x, y] of dice.shuffle(spots)) {
    if (bits.length >= 190) break;
    // Thick by the breaks, thin away from them
    let far = 99;
    for (const [a, b] of breaks) far = Math.min(far, Math.hypot(a - x, b - y));
    if (near(bits, x, y, far < 5 ? 1.5 : far < 11 ? 3 : 8) || near(big, x, y, 3) || !clear(x, y, far < 5 ? 0 : 1)) continue;
    bits.push([x, y]);
    N.g.add(x, y, dice.chance(0.84) ? dice.pick(V.SHARDS) : dice.pick(V.DRIFTING), { pixelX: dice.int(-8, 8), pixelY: dice.int(-8, 8) });
  }
  settle(N, g, false);
  finish(g, seed, dice);
}

export const VIGIL: PlanetDef = {
  id: "vigil",
  name: "The Vigil",
  desc: "Not a world: a ship, three thousand years old and broken in three, keeping station beside the Lantern as if she had been told to. Nobody has ever answered a hail. Candlewick's lighthouse keeper says that now and then, at what would be the change of watch, somebody aboard her shows a light.",
  color: "#b8c8ff",
  symbol: "V",
  atmos: V.VIGIL_AIR,
  ground: V.VOID,
  area: V.OUT,
  build: buildVigil,
  survey: ["A ship, in three pieces, and larger than anything flying. Suits on: she holds air in some rooms and not in others, and the doors know which.", "A salvage barge is made fast alongside. Land on that.", "Power in one part of her, or something that draws it. Movement on a regular round."],
  weather: L.STILLNESS,
};
