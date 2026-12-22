// The physic case (docs/2026-12-21-frontier.md; server/src/game/frontier/ailments.ts): five simples to put together two at a
// time, and a surgeon's notes on what each pair did to whoever had it.
import { h } from "../../ui/dom";
import { iconImg } from "../icons";
import { registerWindow } from "../windows";
import { redraw, section } from "./parts";

interface PhysicData {
  color: string;
  simples: { id: string; n: number; from: string }[];
  room: number;
  page: string;
  here: { name: string; has: string }[];
  ailments: { id: string; name: string; desc: string; guard: string; world: string; color: string; tried: Record<string, number>; met: boolean; first: string | null }[];
}
const ICON = "icons/vm/space/physic";
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const SAID = ["Neither", "One of them", "That's it"];

registerWindow("ship_physic", (c) => {
  const d = c.data as PhysicData;
  c.body.style.setProperty("--ship", d.color);
  if (!c.state.page) c.body.append((c.state.page = h("div", { class: "fr-page" })));
  const page = c.state.page as HTMLElement;
  const picked = (c.state.picked ??= []) as string[];
  // Whoever was looked at last opens the notes at what they have
  if (d.page !== c.state.from) {
    c.state.from = d.page;
    if (d.page) c.state.open = d.page;
  }
  const open = (c.state.open as string) || d.here[0]?.has || d.ailments[0]?.id;
  const A = d.ailments.find((x) => x.id === open);
  const pair = (a: string, b: string) => [a, b].sort((x, y) => d.simples.findIndex((s) => s.id === x) - d.simples.findIndex((s) => s.id === y)).join("+");
  const toggle = (id: string) => {
    const i = picked.indexOf(id);
    if (i >= 0) picked.splice(i, 1);
    else {
      if (picked.length > 1) picked.shift();
      picked.push(id);
    }
    redraw(c);
  };
  section(c, "racks", "", [d.simples, picked, open, A?.tried], () => {
    const said = picked.length === 2 && A ? A.tried[pair(picked[0], picked[1])] : undefined;
    const short = picked.find((p) => !d.simples.find((s) => s.id === p)?.n);
    return [
      h("div", { class: "phy-racks" }, ...d.simples.map((s) => h("button", { class: picked.includes(s.id) ? "on" : "", title: `From ${s.from}`, onclick: () => toggle(s.id) },
        iconImg(ICON, s.id, { size: 48 }), h("b", null, cap(s.id)), h("span", { class: "phy-pips" }, ...Array.from({ length: d.room }, (_, i) => h("i", { class: i < s.n ? "on" : "" }))), h("small", null, s.from)))),
      h("div", { class: "fr-row" }, h("button", { class: "go", disabled: picked.length < 2 || !!short, onclick: () => c.act("mix", { a: picked[0], b: picked[1] }) }, picked.length === 2 ? `Put ${picked[0]} and ${picked[1]} in a vial` : "Pick two"),
        h("span", { class: said === 2 ? "good" : "dim" }, short ? `No ${short} in the case.` : said !== undefined ? `For ${A!.name}: ${SAID[said].toLowerCase()}.` : picked.length === 2 && A ? `Not tried for ${A.name}.` : "")),
    ];
  }, page);
  section(c, "here", "", d.here, () => (d.here.length ? [h("div", { class: "phy-here" }, ...d.here.map((p) => {
    const x = d.ailments.find((a) => a.id === p.has);
    return h("button", { onclick: () => { c.state.open = p.has; redraw(c); } }, iconImg(ICON, p.has, { size: 32 }), h("span", null, h("b", null, p.name), h("small", null, x?.name ?? p.has)));
  }))] : []), page);
  section(c, "notes", "", [d.ailments, open, picked], () => [
    h("h3", null, "Notes"),
    h("div", { class: "phy-tabs" }, ...d.ailments.map((a) => h("button", { class: a.id === open ? "on" : a.met ? "" : "no", style: `--c:${a.color}`, title: a.name, onclick: () => { c.state.open = a.id; redraw(c); } }, iconImg(ICON, a.id, { size: 32 }), Object.values(a.tried).includes(2) && h("i", null, "\u2713")))),
    A && h("div", { class: "phy-page", style: `--c:${A.color}` },
      h("div", null, h("b", null, cap(A.name)), h("small", null, ` ${A.world}`), h("p", null, A.desc), h("p", { class: "dim" }, `${cap(A.guard)} keeps it off.`), A.first && h("p", { class: "dim" }, `First cured by ${A.first}.`)),
      h("table", { class: "phy-grid" }, h("tr", null, h("td"), ...d.simples.slice(1).map((s) => h("th", null, iconImg(ICON, s.id, { size: 24 })))),
        ...d.simples.slice(0, -1).map((r, i) => h("tr", null, h("th", null, iconImg(ICON, r.id, { size: 24 })), ...d.simples.slice(1).map((s, j) => {
          if (j < i) return h("td", { class: "off" });
          const n = A.tried[`${r.id}+${s.id}`];
          const on = picked.includes(r.id) && picked.includes(s.id);
          return h("td", null, h("button", { class: `${n === undefined ? "" : `t${n}`}${on ? " on" : ""}`, title: `${cap(r.id)} and ${s.id}: ${n === undefined ? "not tried" : SAID[n].toLowerCase()}`, onclick: () => { c.state.picked = [r.id, s.id]; redraw(c); } }, n === undefined ? "" : ["\u2717", "\u00bd", "\u2713"][n]));
        }))))),
    h("p", { class: "dim" }, "Two of the five cure each thing, and it is a different two every round. Give a vial to somebody who has it: the notes keep what it did. Once we know, a vial also keeps it off anybody who hasn't had it."),
  ], page);
}, true);
