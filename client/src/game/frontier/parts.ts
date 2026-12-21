// What the frontier's windows are built from (docs/2026-12-21-frontier.md). Their figures change every second, and a page
// thrown away and drawn again that often loses clicks and scrolling, so each window is a frame of sections and only a
// section whose own figures have changed is drawn again, and never while a button in it is held down.
import { h } from "../../ui/dom";
import type { WinCtx } from "../windows";

export interface ShipLine {
  name: string;
  hull: string;
  color: string;
  frame: number;
  shields: number;
  maxShields: number;
  shieldsUp: boolean;
  alert: boolean;
  silent: boolean;
  crippled: boolean;
  fuel: number;
  where: string;
  log: { text: string; bad: boolean; ago: number }[];
}

type Kid = Node | string | null | false | undefined | Kid[];
interface Section {
  el: HTMLElement;
  json: string;
  held: boolean;
  again: (() => void) | null;
}
/** A piece of a window that is drawn again only when `data` changes */
export function section(c: WinCtx, key: string, cls: string, data: unknown, build: () => Kid[], into: HTMLElement = c.body) {
  const all: Record<string, Section> = (c.state.sections ??= {});
  let S = all[key];
  if (!S) {
    const el = h("div", { class: cls });
    S = all[key] = { el, json: "", held: false, again: null };
    const sec = S;
    el.addEventListener("mousedown", () => {
      sec.held = true;
      window.addEventListener("mouseup", () => setTimeout(() => {
        sec.held = false;
        sec.again?.();
        sec.again = null;
      }), { once: true });
    });
    into.append(el);
  }
  const json = JSON.stringify(data) ?? "";
  if (json === S.json) return S.el;
  const sec = S;
  const draw = () => {
    sec.json = json;
    const focus = document.activeElement;
    // A field being typed in is left alone
    if (focus instanceof HTMLInputElement && sec.el.contains(focus)) return void (sec.json = "");
    sec.el.replaceChildren(...(h("div", null, ...build()).childNodes as unknown as Node[]));
  };
  if (sec.held) sec.again = draw;
  else draw();
  return sec.el;
}
/** Draws a window's tabs or other choices of its own again */
export const redraw = (c: WinCtx) => window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));

const tone = (part: number) => (part < 0.25 ? "var(--fr-bad)" : part < 0.55 ? "#e8c04a" : "var(--fr-good)");
export function gauge(label: string, part: number, text: string, color = tone(part)) {
  return h("span", { class: "fr-gauge", title: `${label}: ${text}` }, label, h("i", null, h("i", { style: `width:${Math.round(Math.max(0, Math.min(1, part)) * 100)}%;background:${color}` })), text);
}
/** Along the top of every station: which ship, where she is and how she is holding up */
export function shipBar(c: WinCtx, S: ShipLine | null) {
  if (!S) return;
  const { log: _log, ...rest } = S;
  section(c, "bar", "fr-bar", rest, () => [
    h("b", { style: `color:${S.color}` }, S.name),
    h("span", { class: "where" }, S.where),
    S.alert && h("span", { class: "alert" }, "Red alert"),
    S.silent && h("span", { class: "quiet" }, "Running silent"),
    S.crippled && h("span", { class: "bad" }, "Frame broken"),
    gauge("Shields", S.maxShields ? S.shields / S.maxShields : 0, S.shieldsUp ? `${S.shields}` : "down", S.shieldsUp ? "#6fa8ff" : "#4a5878"),
    gauge("Frame", S.frame / 100, `${S.frame}%`),
    gauge("Plasma", S.fuel / 100, `${S.fuel}%`),
  ]).style.setProperty("--ship", S.color);
}
const ago = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`);
export function logSection(c: WinCtx, S: ShipLine, into: HTMLElement) {
  section(c, "log", "fr-log", S.log.map((l) => [l.text, l.bad, l.ago < 60 ? Math.floor(l.ago / 10) : ago(l.ago)]), () => [
    h("h3", null, "Ship's log"),
    ...(S.log.length ? S.log.map((l) => h("div", { class: l.bad ? "bad" : "" }, `${ago(l.ago)} ago: ${l.text}`)) : [h("div", null, "Nothing yet.")]),
  ], into);
}
/** The chart on the left and the station's own business on the right */
export function twoPanes(c: WinCtx): { left: HTMLElement; side: HTMLElement } {
  if (!c.state.panes) {
    const left = h("div", { class: "fr-map", style: "display:contents" });
    const side = h("div", { class: "fr-side" });
    c.body.append(h("div", { class: "fr-main" }, left, side));
    c.state.panes = { left, side };
  }
  return c.state.panes;
}
export const dot = (color: string | null) => h("span", { class: "fr-dot", style: `--c:${color ?? "#5d6985"}` });
export const credits = (n: number) => `${n.toLocaleString("en")} cr`;
export const clock = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
