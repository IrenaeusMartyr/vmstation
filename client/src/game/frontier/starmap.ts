// The chart of the Lantern Reach (docs/2026-12-21-frontier.md): one canvas, drawn the same on the helm, the sensors, the
// tactical station and the war table. The server sends where everything is about once a second, and between times
// things go on moving as they were. The wheel zooms, dragging moves it, and a click is told to whoever is showing it.
import { h } from "../../ui/dom";

export interface ChartSector {
  id: string;
  name: string;
  x: number;
  y: number;
  kind: string;
  color: string;
  /** Survey markers there, and how many each colour holds */
  total: number;
  held: [string, number][];
  holder: string | null;
}
export interface ChartContact {
  id: string;
  name: string;
  kind: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  ours: boolean;
}
export interface Chart {
  size: number;
  me: { x: number; y: number; vx: number; vy: number; range: number; color: string; name: string; flying: boolean } | null;
  sectors: ChartSector[];
  contacts: ChartContact[];
  cells: [number, number, string][];
  storms: { x: number; y: number; r: number }[];
  course: { x: number; y: number } | null;
  truce: { x: number; y: number; r: number } | null;
  target: string | null;
}
export interface ChartPick {
  /** `point` is empty space, at x and y */
  kind: "sector" | "contact" | "point";
  id: string;
  x?: number;
  y?: number;
}

const INK = "#060913";
const LAMP = "#ffb84a";
const LABEL = '11px "Bahnschrift", "DIN Alternate", "Roboto Condensed", "Segoe UI", sans-serif';
/** The same dice for the same place, so that rocks and gas don't jump about */
function dice(x: number, y: number, n: number) {
  let v = Math.imul(x * 73 + 11, 374761393) ^ Math.imul(y * 91 + 7, 668265263) ^ Math.imul(n + 1, 982451653);
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
}
const withAlpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

export class StarMap {
  readonly el: HTMLElement;
  private readonly canvas = document.createElement("canvas");
  private readonly tip = h("div", { class: "fr-tip" });
  private chart: Chart | null = null;
  private at = 0;
  /** Pixels a sector, and the sector in the middle */
  private zoom = 0;
  private cx = 15;
  private cy = 15;
  private follow = true;
  private drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  private hover: ChartPick | null = null;
  private running = false;
  private trails = new Map<string, [number, number][]>();
  onPick: ((p: ChartPick) => void) | null = null;
  /** Guns' reach, drawn as rings round us */
  rings: { r: number; color: string }[] = [];

  constructor() {
    this.el = h("div", { class: "fr-map" }, this.canvas, this.tip,
      h("div", { class: "fr-map-keys" },
        h("button", { title: "Closer", onclick: () => this.zoomBy(1.35) }, "+"),
        h("button", { title: "Further", onclick: () => this.zoomBy(1 / 1.35) }, "\u2212"),
        h("button", { title: "Follow the ship", onclick: () => { this.follow = true; } }, "\u2316"),
      ));
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY < 0 ? 1.18 : 1 / 1.18, e);
    }, { passive: false });
    this.canvas.addEventListener("mousedown", (e) => {
      this.drag = { x: e.clientX, y: e.clientY, cx: this.cx, cy: this.cy, moved: false };
    });
    this.canvas.addEventListener("mousemove", (e) => {
      if (this.drag && e.buttons) {
        const dx = e.clientX - this.drag.x;
        const dy = e.clientY - this.drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;
        if (this.drag.moved) {
          this.follow = false;
          this.cx = this.drag.cx - dx / this.zoom;
          this.cy = this.drag.cy + dy / this.zoom;
        }
      }
      this.hover = this.under(e);
      this.canvas.style.cursor = this.hover ? "pointer" : this.drag?.moved ? "grabbing" : "crosshair";
      this.showTip(e);
    });
    this.canvas.addEventListener("mouseleave", () => {
      this.hover = null;
      this.tip.style.display = "none";
    });
    this.canvas.addEventListener("mouseup", (e) => {
      const moved = this.drag?.moved;
      this.drag = null;
      if (moved) return;
      const [x, y] = this.toMap(e);
      const size = this.chart?.size ?? 0;
      const p = this.under(e) ?? (x >= -0.5 && y >= -0.5 && x < size && y < size ? { kind: "point" as const, id: "", x, y } : null);
      if (p) this.onPick?.(p);
    });
  }

  set(chart: Chart) {
    this.chart = chart;
    this.at = performance.now();
    for (const C of [...chart.contacts, ...(chart.me ? [{ ...chart.me, id: "me" }] : [])]) {
      const t = this.trails.get(C.id) ?? [];
      const last = t[t.length - 1];
      if (!last || Math.hypot(last[0] - C.x, last[1] - C.y) > 0.12) t.push([C.x, C.y]);
      if (t.length > 26) t.shift();
      this.trails.set(C.id, t);
    }
    if (!this.running) {
      this.running = true;
      requestAnimationFrame(this.frame);
    }
  }
  private zoomBy(k: number, e?: MouseEvent) {
    const before = e ? this.toMap(e) : null;
    this.zoom = Math.max(this.fit(), Math.min(90, this.zoom * k));
    if (before && e && !this.follow) {
      const after = this.toMap(e);
      this.cx += before[0] - after[0];
      this.cy += before[1] - after[1];
    }
  }
  private fit() {
    return Math.min(this.canvas.clientWidth, this.canvas.clientHeight) / ((this.chart?.size ?? 31) + 1);
  }
  private toMap(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [this.cx + (e.clientX - r.left - r.width / 2) / this.zoom, this.cy - (e.clientY - r.top - r.height / 2) / this.zoom];
  }
  private px(x: number, y: number): [number, number] {
    return [this.canvas.clientWidth / 2 + (x - this.cx) * this.zoom, this.canvas.clientHeight / 2 - (y - this.cy) * this.zoom];
  }
  private now(C: { x: number; y: number; vx: number; vy: number }): [number, number] {
    const s = Math.min(2, (performance.now() - this.at) / 1000);
    return [C.x + C.vx * s, C.y + C.vy * s];
  }
  private under(e: MouseEvent): ChartPick | null {
    if (!this.chart || !this.zoom) return null;
    const [mx, my] = this.toMap(e);
    const near = 11 / this.zoom;
    let best: ChartPick | null = null;
    let bestD = near;
    for (const C of this.chart.contacts) {
      const [x, y] = this.now(C);
      const d = Math.hypot(x - mx, y - my);
      if (d < bestD) [best, bestD] = [{ kind: "contact", id: C.id }, d];
    }
    if (best) return best;
    bestD = Math.max(near, 0.45);
    for (const s of this.chart.sectors) {
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bestD) [best, bestD] = [{ kind: "sector", id: s.id }, d];
    }
    return best;
  }
  private showTip(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    const p = this.hover;
    if (!p || !this.chart) return void (this.tip.style.display = "none");
    const me = this.chart.me;
    const far = (x: number, y: number) => (me ? `, ${Math.hypot(x - me.x, y - me.y).toFixed(1)} sectors off` : "");
    if (p.kind === "contact") {
      const C = this.chart.contacts.find((c) => c.id === p.id);
      this.tip.textContent = C ? `${C.name}${far(C.x, C.y)}` : "";
    } else {
      const s = this.chart.sectors.find((x) => x.id === p.id);
      this.tip.textContent = s ? `${s.name}${far(s.x, s.y)}${s.total ? `. ${s.total} markers, ${s.held.reduce((n, [, k]) => n + k, 0)} held` : ""}` : "";
    }
    this.tip.style.display = "block";
    this.tip.style.left = `${Math.min(r.width - 180, e.clientX - r.left + 12)}px`;
    this.tip.style.top = `${e.clientY - r.top + 14}px`;
  }

  private readonly frame = () => {
    if (!this.canvas.isConnected) {
      this.running = false;
      return;
    }
    this.draw();
    requestAnimationFrame(this.frame);
  };

  private draw() {
    this.words = [];
    const M = this.chart;
    const w = this.canvas.clientWidth;
    const H = this.canvas.clientHeight;
    if (!M || !w || !H) return;
    const dpr = window.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(H * dpr);
    }
    if (!this.zoom) this.zoom = Math.max(this.fit(), M.me ? 26 : 0);
    const mid = (M.size - 1) / 2;
    if (this.follow) {
      const [fx, fy] = M.me ? this.now(M.me) : [mid, mid];
      this.cx = fx;
      this.cy = fy;
    }
    // Never further off the edge of the chart than there is something to see
    const spanX = Math.max(0, (M.size + 1) / 2 - w / 2 / this.zoom);
    const spanY = Math.max(0, (M.size + 1) / 2 - H / 2 / this.zoom);
    this.cx = Math.max(mid - spanX, Math.min(mid + spanX, this.cx));
    this.cy = Math.max(mid - spanY, Math.min(mid + spanY, this.cy));
    const g = this.canvas.getContext("2d")!;
    const t = performance.now() / 1000;
    const z = this.zoom;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = INK;
    g.fillRect(0, 0, w, H);
    this.stars(g, w, H, t);
    this.lantern(g, mid, z, t);
    this.orbits(g, M, mid, z);
    this.gas(g, M, z);
    this.rocks(g, M, z);
    for (const S of M.storms) this.storm(g, S, z, t);
    if (M.truce) this.ring(g, M.truce.x, M.truce.y, M.truce.r * z, withAlpha(LAMP, 0.35), [2, 5]);
    if (M.me) {
      const [mx, my] = this.now(M.me);
      const [px, py] = this.px(mx, my);
      const r = M.me.range * z;
      const G = g.createRadialGradient(px, py, r * 0.5, px, py, r);
      G.addColorStop(0, "rgba(120,220,255,0)");
      G.addColorStop(1, "rgba(120,220,255,0.07)");
      g.fillStyle = G;
      g.beginPath();
      g.arc(px, py, r, 0, Math.PI * 2);
      g.fill();
      this.ring(g, mx, my, r, "rgba(130,220,255,0.35)", [6, 6]);
      if (M.me.flying) {
        // The dish going round
        const a = (t * 0.7) % (Math.PI * 2);
        g.strokeStyle = "rgba(130,220,255,0.22)";
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.cos(a) * r, py + Math.sin(a) * r);
        g.stroke();
      }
      for (const R of this.rings) this.ring(g, mx, my, R.r * z, R.color, []);
      if (M.course) {
        const [tx, ty] = this.px(M.course.x, M.course.y);
        g.strokeStyle = LAMP;
        g.globalAlpha = 0.8;
        g.setLineDash([4, 6]);
        g.lineDashOffset = -t * 14;
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(tx, ty);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
      }
    }
    for (const s of M.sectors) if (s.kind !== "star") this.sector(g, s, z, t);
    for (const C of M.contacts) this.contact(g, C, z, t, C.id === M.target);
    if (M.me) this.contact(g, { ...M.me, id: "me", kind: "ship", ours: true }, z, t, false, true);
  }

  private stars(g: CanvasRenderingContext2D, w: number, H: number, t: number) {
    for (let i = 0; i < 190; i++) {
      const depth = 0.15 + dice(i, 3, 1) * 0.35;
      const x = (((dice(i, 1, 0) * 1400 - this.cx * this.zoom * depth) % w) + w) % w;
      const y = (((dice(i, 2, 0) * 1100 + this.cy * this.zoom * depth) % H) + H) % H;
      const a = 0.18 + dice(i, 4, 2) * 0.5;
      g.fillStyle = `rgba(${dice(i, 5, 3) > 0.7 ? "255,224,180" : "190,210,255"},${a * (0.8 + 0.2 * Math.sin(t * (0.5 + depth * 3) + i))})`;
      const s = dice(i, 6, 4) > 0.9 ? 2 : 1;
      g.fillRect(x, y, s, s);
    }
  }
  private lantern(g: CanvasRenderingContext2D, mid: number, z: number, t: number) {
    const [x, y] = this.px(mid, mid);
    const r = z * (4.4 + 0.12 * Math.sin(t * 0.8));
    const G = g.createRadialGradient(x, y, 0, x, y, r);
    G.addColorStop(0, "rgba(255,238,190,0.95)");
    G.addColorStop(0.1, "rgba(255,190,90,0.75)");
    G.addColorStop(0.25, "rgba(255,140,40,0.26)");
    G.addColorStop(1, "rgba(255,120,30,0)");
    g.fillStyle = G;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#fff3d0";
    g.beginPath();
    g.arc(x, y, z * 0.36, 0, Math.PI * 2);
    g.fill();
  }
  private orbits(g: CanvasRenderingContext2D, M: Chart, mid: number, z: number) {
    const [x, y] = this.px(mid, mid);
    g.lineWidth = 1;
    for (const s of M.sectors) {
      if (s.kind !== "planet" && s.kind !== "station" && !s.total) continue;
      g.strokeStyle = "rgba(255,200,120,0.09)";
      g.beginPath();
      g.arc(x, y, Math.hypot(s.x - mid, s.y - mid) * z, 0, Math.PI * 2);
      g.stroke();
    }
  }
  private gas(g: CanvasRenderingContext2D, M: Chart, z: number) {
    g.globalCompositeOperation = "lighter";
    for (const [x, y, k] of M.cells) {
      if (k !== "n") continue;
      for (let i = 0; i < 3; i++) {
        const [px, py] = this.px(x + dice(x, y, i) - 0.5, y + dice(x, y, i + 9) - 0.5);
        const r = z * (0.9 + dice(x, y, i + 5) * 0.8);
        if (px < -r || py < -r || px > this.canvas.clientWidth + r || py > this.canvas.clientHeight + r) continue;
        const G = g.createRadialGradient(px, py, 0, px, py, r);
        const tint = dice(x, y, i + 20) > 0.5 ? "150,70,210" : "80,70,190";
        G.addColorStop(0, `rgba(${tint},0.13)`);
        G.addColorStop(1, `rgba(${tint},0)`);
        g.fillStyle = G;
        g.fillRect(px - r, py - r, r * 2, r * 2);
      }
    }
    g.globalCompositeOperation = "source-over";
  }
  private rocks(g: CanvasRenderingContext2D, M: Chart, z: number) {
    for (const [x, y, k] of M.cells) {
      if (k !== "b") continue;
      const n = z > 40 ? 16 : z > 22 ? 9 : 5;
      for (let i = 0; i < n; i++) {
        const [px, py] = this.px(x + dice(x, y, i) - 0.5, y + dice(x, y, i + 40) - 0.5);
        if (px < 0 || py < 0 || px > this.canvas.clientWidth || py > this.canvas.clientHeight) continue;
        const r = Math.max(0.7, z * (0.012 + dice(x, y, i + 80) * 0.03));
        const v = 90 + Math.floor(dice(x, y, i + 120) * 70);
        g.fillStyle = `rgb(${v},${v - 12},${v - 26})`;
        g.beginPath();
        g.arc(px, py, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  private storm(g: CanvasRenderingContext2D, S: { x: number; y: number; r: number }, z: number, t: number) {
    const [x, y] = this.px(S.x, S.y);
    const r = S.r * z;
    const flash = Math.sin(t * 7 + S.x * 3) > 0.96 ? 0.35 : 0;
    const G = g.createRadialGradient(x, y, 0, x, y, r);
    G.addColorStop(0, `rgba(90,200,255,${0.3 + flash})`);
    G.addColorStop(0.7, `rgba(60,140,230,${0.14 + flash * 0.5})`);
    G.addColorStop(1, "rgba(40,100,200,0)");
    g.fillStyle = G;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "rgba(170,230,255,0.4)";
    g.lineWidth = 1;
    for (let arm = 0; arm < 3; arm++) {
      g.beginPath();
      for (let i = 0; i <= 14; i++) {
        const a = t * 0.5 + (arm * Math.PI * 2) / 3 + i * 0.22;
        const d = (r * i) / 15;
        if (i) g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
        else g.moveTo(x, y);
      }
      g.stroke();
    }
  }
  private ring(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, dash: number[]) {
    const [px, py] = this.px(x, y);
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.setLineDash(dash);
    g.beginPath();
    g.arc(px, py, r, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }

  /** Where words are already, this frame: a second label on the same spot is moved clear of the first */
  private words: [number, number, number][] = [];
  private label(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, bold = false) {
    g.font = bold ? `bold ${LABEL}` : LABEL;
    const half = g.measureText(text).width / 2 + 3;
    for (let i = 0; i < 5 && this.words.some(([a, b, w]) => Math.abs(a - x) < half + w && Math.abs(b - y) < 13); i++) y -= 13;
    this.words.push([x, y, half]);
    g.textAlign = "center";
    g.lineWidth = 3;
    g.strokeStyle = "rgba(4,6,14,0.85)";
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }
  /** One arc for each marker, in the colour of whoever holds it. How far out they reach */
  private arcs(g: CanvasRenderingContext2D, s: ChartSector, x: number, y: number, r: number): number {
    if (!s.total) return r;
    const each = (Math.PI * 2) / s.total;
    const held: string[] = s.held.flatMap(([c, n]) => Array(n).fill(c));
    for (let i = 0; i < s.total; i++) {
      g.strokeStyle = held[i] ?? "rgba(200,210,230,0.28)";
      g.lineWidth = held[i] ? 3 : 1.5;
      g.beginPath();
      g.arc(x, y, r + 4, -Math.PI / 2 + i * each + 0.09, -Math.PI / 2 + (i + 1) * each - 0.09);
      g.stroke();
    }
    return r + 4;
  }
  private sector(g: CanvasRenderingContext2D, s: ChartSector, z: number, t: number) {
    const [x, y] = this.px(s.x, s.y);
    const over = this.hover?.kind === "sector" && this.hover.id === s.id;
    let r = Math.max(5, z * 0.3);
    if (s.kind === "planet") {
      const mid = ((this.chart?.size ?? 31) - 1) / 2;
      // Lit from the side the star is on
      const d = Math.hypot(mid - s.x, mid - s.y) || 1;
      const lx = x + ((mid - s.x) / d) * r * 0.55;
      const ly = y - ((mid - s.y) / d) * r * 0.55;
      const G = g.createRadialGradient(lx, ly, r * 0.1, x, y, r);
      G.addColorStop(0, "#fff");
      G.addColorStop(0.22, s.color);
      G.addColorStop(0.75, withAlpha(s.color, 0.55));
      G.addColorStop(1, "#0a0d18");
      g.fillStyle = "#0a0d18";
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = G;
      g.fill();
      r = this.arcs(g, s, x, y, r);
    } else if (s.kind === "station") {
      const glow = 0.55 + 0.25 * Math.sin(t * 2.2);
      const G = g.createRadialGradient(x, y, 0, x, y, r * 2.4);
      G.addColorStop(0, withAlpha(LAMP, glow));
      G.addColorStop(1, withAlpha(LAMP, 0));
      g.fillStyle = G;
      g.beginPath();
      g.arc(x, y, r * 2.4, 0, Math.PI * 2);
      g.fill();
      // A lighthouse on its rock
      g.fillStyle = "#c9b58c";
      g.beginPath();
      g.ellipse(x, y + r * 0.55, r, r * 0.5, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#f2e3bd";
      g.fillRect(x - r * 0.2, y - r * 0.6, r * 0.4, r);
      g.fillStyle = LAMP;
      g.fillRect(x - r * 0.28, y - r * 0.95, r * 0.56, r * 0.38);
    } else if (s.total) {
      // A great ship in three pieces, side by side
      g.fillStyle = "#0a0d18";
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = s.color;
      for (const [dx, up, down] of [[-0.55, 0.5, 0.55], [0, 0.72, 0.72], [0.55, 0.62, 0.45]]) {
        g.beginPath();
        g.moveTo(x + dx * r, y - up * r);
        g.lineTo(x + (dx + 0.2) * r, y - (up - 0.25) * r);
        g.lineTo(x + (dx + 0.17) * r, y + down * r);
        g.lineTo(x + (dx - 0.17) * r, y + (down - 0.16) * r);
        g.lineTo(x + (dx - 0.2) * r, y - (up - 0.25) * r);
        g.fill();
      }
      // One lamp, on the watch
      g.fillStyle = withAlpha(LAMP, 0.6 + 0.4 * Math.sin(t * 1.3));
      g.fillRect(x + r * 0.49, y - r * 0.4, Math.max(1.5, r * 0.13), Math.max(1.5, r * 0.13));
      r = this.arcs(g, s, x, y, r);
    } else {
      g.strokeStyle = s.color;
      g.lineWidth = 1.4;
      g.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.4;
        const d = r * (0.5 + dice(s.x, s.y, i) * 0.5);
        g.moveTo(x + Math.cos(a) * d * 0.4, y + Math.sin(a) * d * 0.4);
        g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
      }
      g.stroke();
    }
    if (over) this.ring(g, s.x, s.y, r + 5, "rgba(255,255,255,0.7)", []);
    if (z > 15 || over) this.label(g, s.name, x, y + r + 14, s.holder ?? (s.kind === "station" ? LAMP : "#dfe6f5"), !!s.holder);
  }
  private contact(g: CanvasRenderingContext2D, C: ChartContact, z: number, t: number, target: boolean, me = false) {
    const [mx, my] = this.now(C);
    const [x, y] = this.px(mx, my);
    const trail = this.trails.get(C.id);
    if (trail && trail.length > 1) {
      for (let i = 1; i < trail.length; i++) {
        const [ax, ay] = this.px(...trail[i - 1]);
        const [bx, by] = this.px(...trail[i]);
        g.strokeStyle = withAlpha(C.color, (i / trail.length) * 0.4);
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.stroke();
      }
    }
    const s = me ? 8 : 6.5;
    if (C.kind === "signal") {
      // Rings going out from it, as something calling would be
      g.strokeStyle = C.color;
      g.lineWidth = 1.2;
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.35 + i / 3) % 1;
        g.globalAlpha = 1 - k;
        g.beginPath();
        g.arc(x, y, 3 + k * 13, 0, Math.PI * 2);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = C.color;
      g.beginPath();
      g.arc(x, y, 2.6, 0, Math.PI * 2);
      g.fill();
    } else if (C.kind === "wreck") {
      g.strokeStyle = C.color;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x - 4, y - 4);
      g.lineTo(x + 4, y + 4);
      g.moveTo(x + 4, y - 4);
      g.lineTo(x - 4, y + 4);
      g.stroke();
    } else {
      const a = Math.hypot(C.vx, C.vy) > 0.004 ? Math.atan2(-C.vy, C.vx) : -Math.PI / 2;
      g.save();
      g.translate(x, y);
      g.rotate(a);
      if (C.kind === "raider") {
        g.shadowColor = C.color;
        g.shadowBlur = 6 + 3 * Math.sin(t * 5);
      }
      g.fillStyle = C.color;
      g.strokeStyle = me ? "#fff" : "rgba(4,6,14,0.9)";
      g.lineWidth = 1.4;
      g.beginPath();
      if (C.kind === "trader") g.rect(-s, -s * 0.55, s * 2, s * 1.1);
      else {
        g.moveTo(s * 1.3, 0);
        g.lineTo(-s, s * 0.8);
        g.lineTo(-s * 0.45, 0);
        g.lineTo(-s, -s * 0.8);
        g.closePath();
      }
      g.fill();
      g.stroke();
      g.restore();
    }
    if (target) {
      const b = 13 + Math.sin(t * 6) * 1.5;
      g.strokeStyle = "#ff5040";
      g.lineWidth = 2;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        g.beginPath();
        g.moveTo(x + sx * b, y + sy * (b - 5));
        g.lineTo(x + sx * b, y + sy * b);
        g.lineTo(x + sx * (b - 5), y + sy * b);
        g.stroke();
      }
    }
    const over = this.hover?.kind === "contact" && this.hover.id === C.id;
    if (me ? z > 40 : z > 22 || over || target) this.label(g, C.name, x, y - 13, C.color, target || me);
  }
}
