// The signal rack (docs/2026-12-21-frontier.md; server/src/game/frontier/wireless.ts): how far the crew's channels go and who
// is in reach of them, the keys and the cipher, and a dial to look for other people's channels on.
import { h } from "../../ui/dom";
import { registerWindow, type WinCtx } from "../windows";
import { dot, section } from "./parts";

interface SignalsData {
  ship: { name: string; color: string; faction: string } | null;
  ours: boolean;
  live: boolean;
  silent: boolean;
  cipher: boolean;
  keys: number;
  rekey: number;
  call: number;
  size: number;
  sectors: { name: string; x: number; y: number; color: string }[];
  relays: { kind: string; name: string; x: number; y: number; r: number; group: number }[];
  crew: { name: string; post: string; where: string; x: number; y: number; bars: number; on: boolean }[];
  listening: boolean;
  dial: number;
  band: number[];
  tuned: { name: string; color: string; strength: number; cipher: boolean } | null;
  heard: { ago: number; who: string; side: string; color: string; text: string; tongue: string | null }[];
}
const FONT = '11px "Bahnschrift", "DIN Alternate", "Roboto Condensed", "Segoe UI", sans-serif';

/** A canvas as wide as its window lets it be, kept from one packet to the next */
function sheet(c: WinCtx, key: string, tall: number, into: HTMLElement): { el: HTMLCanvasElement; g: CanvasRenderingContext2D; w: number; hgt: number } {
  const el = (c.state[key] ??= into.appendChild(h("canvas", { class: `sig-${key}` }))) as HTMLCanvasElement;
  const dpr = window.devicePixelRatio || 1;
  const w = el.clientWidth || 360;
  const hgt = tall || w;
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(hgt * dpr)) {
    el.width = Math.round(w * dpr);
    el.height = Math.round(hgt * dpr);
    el.style.height = `${hgt}px`;
  }
  const g = el.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hgt);
  return { el, g, w, hgt };
}
function drawReach(c: WinCtx, d: SignalsData, into: HTMLElement) {
  const { g, w } = sheet(c, "reach", 0, into);
  const k = w / d.size;
  const X = (x: number) => (x + 0.5) * k;
  const Y = (y: number) => w - (y + 0.5) * k;
  g.fillStyle = "#060913";
  g.fillRect(0, 0, w, w);
  g.strokeStyle = "rgba(120,140,190,0.08)";
  for (let i = 5; i < d.size; i += 5) for (const [a, b] of [[i * k, 0], [0, i * k]]) {
    g.beginPath();
    g.moveTo(a, b);
    g.lineTo(a || w, b || w);
    g.stroke();
  }
  const color = d.ship!.color;
  for (const R of d.relays) {
    const [x, y, r] = [X(R.x), Y(R.y), R.r * k];
    const glow = g.createRadialGradient(x, y, 0, x, y, r * 1.35);
    glow.addColorStop(0, `${color}38`);
    glow.addColorStop(0.72, `${color}1c`);
    glow.addColorStop(1, `${color}00`);
    g.fillStyle = glow;
    g.beginPath();
    g.arc(x, y, r * 1.35, 0, 7);
    g.fill();
    g.setLineDash(R.kind === "rack" ? [] : [3, 4]);
    g.strokeStyle = `${color}90`;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.stroke();
    g.setLineDash([]);
  }
  // Whoever can pass a word on to whom
  d.relays.forEach((a, i) => d.relays.slice(i + 1).forEach((b) => {
    if (a.group !== b.group || Math.hypot(a.x - b.x, a.y - b.y) > Math.max(a.r, b.r)) return;
    g.strokeStyle = `${color}b0`;
    g.beginPath();
    g.moveTo(X(a.x), Y(a.y));
    g.lineTo(X(b.x), Y(b.y));
    g.stroke();
  }));
  g.font = FONT;
  g.textAlign = "center";
  for (const s of d.sectors) {
    g.fillStyle = s.color;
    g.beginPath();
    g.arc(X(s.x), Y(s.y), 3, 0, 7);
    g.fill();
    g.fillStyle = "rgba(200,210,235,0.55)";
    g.fillText(s.name, X(s.x), Y(s.y) + 15);
  }
  for (const R of d.relays) {
    const [x, y] = [X(R.x), Y(R.y)];
    g.fillStyle = "#fff";
    if (R.kind === "mast") g.fillRect(x - 1, y - 9, 2, 9);
    else {
      g.beginPath();
      g.moveTo(x, y - 6);
      g.lineTo(x + 5, y + 5);
      g.lineTo(x - 5, y + 5);
      g.fill();
    }
  }
  if (!d.relays.length) {
    g.fillStyle = "#ff8a80";
    g.fillText(d.silent ? "Running silent: she hears, and says nothing" : "Nothing is carrying our channels", w / 2, 20);
  }
}
function drawBand(c: WinCtx, d: SignalsData, into: HTMLElement) {
  const { el, g, w, hgt } = sheet(c, "band", 96, into);
  el.title = "Click where the hiss stands up";
  el.onclick = (e) => c.act("dial", { at: Math.floor((e.offsetX / el.clientWidth) * d.band.length) });
  g.fillStyle = "#0a0d0b";
  g.fillRect(0, 0, w, hgt);
  const k = w / d.band.length;
  d.band.forEach((n, i) => {
    const near = Math.abs(i - d.dial) <= 4;
    g.fillStyle = near ? (d.tuned?.color ?? "#ffcf6a") : "#5f7f66";
    const tall = d.live ? (n / 100) * (hgt - 16) : 1;
    g.fillRect(i * k + 0.5, hgt - 12 - tall, Math.max(1, k - 1), tall);
  });
  g.strokeStyle = "#ffcf6a";
  g.beginPath();
  g.moveTo((d.dial + 0.5) * k, 0);
  g.lineTo((d.dial + 0.5) * k, hgt - 10);
  g.stroke();
  g.fillStyle = "rgba(255,255,255,0.4)";
  g.font = FONT;
  g.textAlign = "center";
  for (let i = 10; i < d.band.length; i += 10) g.fillText(String(i), i * k, hgt - 1);
}
const bars = (n: number) => h("span", { class: `sig-bars b${n}`, title: ["Nothing", "Barely", "Broken up", "Clear enough", "Clear"][n] }, ...[1, 2, 3, 4].map((i) => h("i", { class: i <= n ? "on" : "" })));
const ago = (s: number) => (s < 60 ? "just now" : `${Math.floor(s / 60)} min ago`);

registerWindow("ship_signals", (c) => {
  const d = c.data as SignalsData;
  if (!d.ship) return void section(c, "dead", "fr-page", 1, () => [h("p", { class: "bad" }, "This rack isn't joined to a ship.")]);
  c.body.style.setProperty("--ship", d.ship.color);
  if (!c.state.left) {
    const left = h("div", { class: "sig-left" });
    const right = h("div", { class: "sig-right" });
    c.body.append(h("div", { class: "sig" }, left, right));
    Object.assign(c.state, { left, right });
  }
  const left = c.state.left as HTMLElement;
  const right = c.state.right as HTMLElement;
  // ---- ours ----
  section(c, "ours", "", d.live, () => [h("h3", null, "Our channels"), !d.live && h("p", { class: "bad" }, "The rack is dark. Nobody hears us who isn't standing here.")], left);
  drawReach(c, d, left);
  section(c, "doing", "", [d.ours, d.live, d.cipher, d.keys, d.rekey > 0 ? Math.ceil(d.rekey / 5) : 0, d.call > 0 ? Math.ceil(d.call / 5) : 0], () => {
    const off = !d.ours || !d.live;
    return [
      h("div", { class: "fr-row sig-doing" },
        h("button", { disabled: off || d.call > 0, title: "One line, large, to every one of ours in reach", onclick: () => c.act("call") }, d.call > 0 ? `All hands (${d.call}s)` : "Call all hands"),
        h("button", { class: d.cipher ? "on" : "", disabled: off, title: "Nonsense to whoever is listening. It costs a quarter of the reach", onclick: () => c.act("cipher") }, d.cipher ? "Cipher on" : "Cipher off"),
        h("button", { disabled: off || d.rekey > 0, title: "Every headset one of ours is wearing gets new keys. Any other goes deaf, and we move on the dial", onclick: () => c.act("rekey") }, d.rekey > 0 ? `Change keys (${d.rekey}s)` : "Change the keys")),
      h("p", { class: "dim" }, `Key issue ${d.keys}. ${d.cipher ? "In cipher: three quarters of the reach, and nonsense to anyone else." : "In clear: full reach, and anyone who finds us on their dial hears it."}`),
    ];
  }, left);
  section(c, "crew", "sig-crew", d.crew.map((p) => [p.name, p.post, p.where, p.bars]), () => [
    h("h3", null, `Crew: ${d.crew.filter((p) => p.bars).length} of ${d.crew.length} in reach`),
    ...d.crew.map((p) => h("div", { class: p.bars ? "" : "no" }, bars(p.bars), h("b", null, p.name), h("span", { class: "dim" }, p.post), h("span", { class: "where" }, p.where))),
  ], left);
  // ---- theirs ----
  section(c, "theirs", "fr-row", d.listening, () => [h("h3", { class: "grow" }, "What is out there"), h("button", { class: d.listening ? "on" : "", onclick: () => c.act("listen") }, d.listening ? "Listening" : "Not listening")], right);
  drawBand(c, d, right);
  section(c, "tuned", "sig-tuned", [d.dial, d.tuned?.name, d.tuned && Math.round(d.tuned.strength / 5), d.tuned?.cipher], () => [
    h("button", { onclick: () => c.act("dial", { at: d.dial - 1 }) }, "\u2039"), h("b", { class: "num" }, String(d.dial)), h("button", { onclick: () => c.act("dial", { at: d.dial + 1 }) }, "\u203a"),
    d.tuned ? h("span", null, dot(d.tuned.color), h("b", { style: `color:${d.tuned.color}` }, d.tuned.name), ` at ${d.tuned.strength}%${d.tuned.cipher ? ", in cipher" : ""}`) : h("span", { class: "dim" }, "Only hiss. Turn to where it stands up; the nearer they are, the taller."),
  ], right);
  section(c, "heard", "sig-heard", d.heard.map((x) => [x.text, x.who, ago(x.ago)]), () => [
    h("h3", null, "Heard"),
    ...(d.heard.length ? d.heard.map((x) => h("div", { style: `--c:${x.color}` }, h("small", null, `${x.who}, ${x.side}. ${ago(x.ago)}${x.tongue ? `, in ${x.tongue}` : ""}`), h("p", null, x.text))) : [h("p", { class: "dim" }, "Nothing yet. What a rack picks up is said aloud to whoever is standing at it, and written down here.")]),
  ], right);
}, true);
