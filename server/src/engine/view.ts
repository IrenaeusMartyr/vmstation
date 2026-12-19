// BYOND's view(): which turfs an eye sees, after Lummox JR's description of the algorithm
// (byond.com/forum/post/2130277). It is not a raycast. A diagonal pass works out from the eye ring by ring (the
// squares of max(dx, dy)), a straight pass diamond by diamond (dx + dy) lets through only what the diagonal pass
// reached, and the walls and corners between seen tiles are seen too. Opaque tiles that are reached are seen; they
// only hide what's behind them. BYOND's lighting step (dark turfs drop out of view()) is left to the client, which
// draws the darkness itself.

/** A view box's tiles grouped by ring and by diamond, cached per size since every eye with the same view shares them */
interface ViewShape {
  w: number;
  h: number;
  byRing: Int32Array[];
  byDiamond: Int32Array[];
}
const shapes = new Map<string, ViewShape>();

function shape(halfW: number, halfH: number): ViewShape {
  const key = `${halfW},${halfH}`;
  const hit = shapes.get(key);
  if (hit) return hit;
  const w = halfW * 2 + 1;
  const h = halfH * 2 + 1;
  const rings: number[][] = [];
  const diamonds: number[][] = [];
  for (let my = 0; my < h; my++) {
    for (let mx = 0; mx < w; mx++) {
      const dx = Math.abs(mx - halfW);
      const dy = Math.abs(my - halfH);
      (rings[Math.max(dx, dy)] ??= []).push(my * w + mx);
      (diamonds[dx + dy] ??= []).push(my * w + mx);
    }
  }
  const made = { w, h, byRing: Array.from(rings, (r) => Int32Array.from(r ?? [])), byDiamond: Array.from(diamonds, (d) => Int32Array.from(d ?? [])) };
  shapes.set(key, made);
  return made;
}

/** Whether any of a tile's 8 neighbours holds `v` */
function neighbourIs(grid: Int32Array, w: number, h: number, i: number, v: number): boolean {
  const mx = i % w;
  const my = (i - mx) / w;
  for (let y = Math.max(0, my - 1); y <= Math.min(h - 1, my + 1); y++) {
    for (let x = Math.max(0, mx - 1); x <= Math.min(w - 1, mx + 1); x++) {
      if ((x !== mx || y !== my) && grid[y * w + x] === v) return true;
    }
  }
  return false;
}

/**
 * The tiles an eye at the middle of a (2*halfW+1) x (2*halfH+1) box sees. `opaque` says whether the tile at a box
 * position (column, row; row 0 is the top) blocks sight. Returns the mask, row major, 1 for seen.
 */
export function viewMask(halfW: number, halfH: number, opaque: (mx: number, my: number) => boolean): Uint8Array {
  const { w, h, byRing, byDiamond } = shape(halfW, halfH);
  const n = w * h;
  const opq = new Uint8Array(n);
  for (let my = 0; my < h; my++) for (let mx = 0; mx < w; mx++) opq[my * w + mx] = opaque(mx, my) ? 1 : 0;
  // vis2: the diagonal pass. A tile of ring d+1 next to a tile of ring d that was reached is reached (-1 when opaque)
  const vis2 = new Int32Array(n);
  for (let d = 0; d + 1 < byRing.length; d++) {
    for (const i of byRing[d + 1]) if (neighbourIs(vis2, w, h, i, d)) vis2[i] = opq[i] ? -1 : d + 1;
  }
  // vis: the straight pass, diamond by diamond, open tiles only where the diagonal pass got to
  const vis = new Int32Array(n);
  for (let d = 0; d + 1 < byDiamond.length; d++) {
    for (const i of byDiamond[d + 1]) {
      if (!neighbourIs(vis, w, h, i, d)) continue;
      if (opq[i]) vis[i] = -1;
      else if (vis2[i] !== 0) vis[i] = d + 1;
    }
  }
  vis[halfH * w + halfW] = 1;
  // Walls between seen tiles (both sides seen) and the corners of seen rooms
  const seen = (mx: number, my: number) => mx >= 0 && my >= 0 && mx < w && my < h && vis[my * w + mx] !== 0;
  const isOpaque = (mx: number, my: number) => mx >= 0 && my >= 0 && mx < w && my < h && opq[my * w + mx] === 1;
  const walls: number[] = [];
  for (let my = 0; my < h; my++) {
    for (let mx = 0; mx < w; mx++) {
      const i = my * w + mx;
      if (!opq[i] || vis[i] !== 0) continue;
      if ((seen(mx + 1, my) && seen(mx - 1, my)) || (seen(mx, my + 1) && seen(mx, my - 1))) {
        walls.push(i);
        continue;
      }
      for (const [ox, oy] of DIAGONALS) {
        const x = mx + ox;
        const y = my + oy;
        if (seen(x, y) && !isOpaque(x, y) && seen(x, my) && seen(mx, y) && isOpaque(x, my) && isOpaque(mx, y)) {
          walls.push(i);
          break;
        }
      }
    }
  }
  for (const i of walls) vis[i] = -1;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = vis[i] !== 0 ? 1 : 0;
  return out;
}

const DIAGONALS: readonly (readonly [number, number])[] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
