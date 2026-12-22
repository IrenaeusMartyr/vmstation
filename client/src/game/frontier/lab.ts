// The assay bench (docs/2026-12-21-frontier.md; server/src/game/frontier/lab.ts): what is under the lens and the rows run on
// it so far, what is waiting in the drawer, and the papers a crew can write with what it has learned.
import { h } from "../../ui/dom";
import { iconImg } from "../icons";
import { registerWindow } from "../windows";
import { redraw, section } from "./parts";

interface Sample { id: number; kind: string; label: string; from: string; color: string; worth: number }
interface LabData {
  dead?: boolean;
  color: string;
  data: number;
  reagents: string[];
  last: string | null;
  busy: "row" | "alone" | null;
  wait: number;
  drawer: Sample[];
  assay: { kind: string; label: string; from: string; places: number; reagents: number; tries: number; rows: { set: number[]; right: number; near: number }[]; hint: string | null; worth: number } | null;
  counts: Record<string, number>;
  project: { id: string; name: string; by: string; part: number } | null;
  projects: { id: string; name: string; desc: string; does: string; cost: number; own: boolean; wants: [string, number, number][]; known: boolean; no: string | null; first: string | null; make: { label: string; cost: number } | null }[];
}
const KIND: Record<string, string> = { life: "living", mineral: "mineral", relic: "relic", air: "air" };
/** Each reagent has a mark of its own, for whoever can't go by the colour */
const MARKS = ["\u25b2", "\u25a0", "\u2739", "\u25cf", "\u2744", "\u266a"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const vial = (d: LabData, n: number | null, on?: () => void, label = "") =>
  h(on ? "button" : "span", { class: `lab-vial r${n ?? "x"}`, onclick: on, title: n === null ? label || "Empty" : cap(d.reagents[n]) }, n === null ? "" : MARKS[n]);

registerWindow("assay_bench", (c) => {
  const d = c.data as LabData;
  if (d.dead) return void section(c, "dead", "fr-page", 1, () => [h("p", { class: "bad" }, "This bench isn't aboard a ship.")]);
  c.body.style.setProperty("--ship", d.color);
  const tab = (c.state.tab as string) ?? "Bench";
  section(c, "tabs", "fr-tabs", [tab, d.data, d.project && Math.floor(d.project.part * 50)], () => [
    ...["Bench", "Papers"].map((t) => h("button", { class: t === tab ? "on" : "", onclick: () => ((c.state.tab = t), redraw(c)) }, t)),
    h("span", { class: "grow" }),
    d.project && h("span", { class: "dim" }, `Writing up ${d.project.name}: ${Math.floor(d.project.part * 100)}%`),
    h("b", { class: "gold" }, `${d.data} data`),
  ]);
  if (!c.state.page) c.body.append((c.state.page = h("div", { class: "fr-page" })));
  const page = c.state.page as HTMLElement;
  if (c.state.shown !== tab) {
    c.state.shown = tab;
    page.replaceChildren();
    for (const k of ["assay", "drawer", "papers"]) delete c.state.sections?.[k];
  }
  if (tab === "Papers") {
    section(c, "papers", "", [d.projects, d.project?.id, d.counts], () => [
      h("p", { class: "dim" }, `Assayed so far: ${Object.entries(d.counts).map(([k, n]) => `${n} ${KIND[k]}`).join(", ")}. One paper at a time, and whoever files one first has the credit for it.`),
      h("div", { class: "fr-wares" }, ...d.projects.map((P) => h("div", { class: `fr-ware${P.known ? " fitted" : ""}` },
        h("b", null, P.name, P.own && h("span", { class: "own" }, "ours only")), h("span", { class: "does" }, P.does), h("p", null, P.desc),
        h("footer", null,
          P.known ? h("span", { class: "good" }, "Filed") : h("span", { class: "gold" }, `${P.cost} data`),
          !P.known && P.wants.map(([k, n, has]) => h("span", { class: has >= n ? "dim" : "bad" }, `${Math.min(has, n)}/${n} ${KIND[k]}`)),
          P.first && !P.known && h("span", { class: "dim" }, `filed by ${P.first}`),
          P.make && h("button", { onclick: () => c.act("make", { id: P.id }) }, `${P.make.label}, ${P.make.cost} cr`),
          !P.known && (d.project?.id === P.id ? h("span", { class: "good" }, "on the bench") : h("button", { disabled: !!P.no, title: P.no ?? "Write it up", onclick: () => c.act("project", { id: P.id }) }, "Write it up")))))),
    ], page);
    return;
  }
  const A = d.assay;
  // The row being set belongs to whoever is looking, and is cleared when another sample goes under the lens
  const key = A ? `${A.label}/${A.from}` : "";
  if (c.state.key !== key) {
    c.state.key = key;
    c.state.set = A ? new Array<number | null>(A.places).fill(null) : [];
  }
  const set = c.state.set as (number | null)[];
  const put = (n: number) => {
    const i = set.indexOf(null);
    if (i >= 0) set[i] = n;
    redraw(c);
  };
  section(c, "assay", "lab-assay", [A, set, d.busy, d.busy ? d.wait : 0, d.last], () => {
    if (!A) return [
      h("h3", null, "Under the lens: nothing"),
      d.last && h("p", { class: "good" }, d.last),
      h("p", { class: "dim" }, d.drawer.length ? "Pick a sample out of the drawer." : "The drawer is empty. Take a sample case down to a world: rock, ore, water, ground, plants, beasts, the air, and a piece of everything a field scanner logs."),
    ];
    const full = set.every((x) => x !== null);
    return [
      h("h3", null, `${cap(A.label)}, ${A.from}`),
      h("p", { class: "dim" }, `It is made of ${A.places} things in a certain order. Set a row and run it: the bench says how many are right, and how many are in it but in another place. ${A.tries - A.rows.length} of ${A.tries} rows left. The fewer you need, the more we learn.`),
      A.hint && h("p", { class: "gold" }, A.hint),
      h("div", { class: "lab-rows" }, ...A.rows.map((r) => h("div", { class: "fr-row" }, ...r.set.map((n) => vial(d, n)), h("span", { class: "lab-said" }, h("b", { class: "good" }, `${r.right} right`), h("span", { class: "gold" }, `${r.near} elsewhere`))))),
      h("div", { class: "fr-row lab-set" }, ...set.map((n, i) => vial(d, n, () => { set[i] = null; redraw(c); }, "Pick a reagent below")),
        h("button", { class: "go", disabled: !full || !!d.busy, onclick: () => c.act("run", { set: [...set] }) }, d.busy === "row" ? "Running..." : "Run it"),
        A.rows.length > 0 && h("button", { disabled: !!d.busy, onclick: () => { c.state.set = [...A.rows[A.rows.length - 1].set]; redraw(c); } }, "Copy the last row")),
      h("div", { class: "fr-row lab-shelf" }, ...d.reagents.slice(0, A.reagents).map((r, n) => h("button", { class: `lab-jar r${n}`, disabled: full, onclick: () => put(n) }, h("i", null, MARKS[n]), cap(r)))),
      h("div", { class: "fr-row" }, h("button", { disabled: !!d.busy, title: "Three quarters of a minute, for half of what there is to learn", onclick: () => c.act("alone") }, d.busy === "alone" ? `Working it out: ${d.wait}s` : "Leave it to the bench"), h("span", { class: "dim" }, "It gets there by itself, slowly, and learns half as much.")),
    ];
  }, page);
  section(c, "drawer", "", [d.drawer, !!A], () => [
    h("h3", null, `Drawer: ${d.drawer.length}`),
    h("div", { class: "lab-drawer" }, ...d.drawer.map((s) => h("button", { disabled: !!A, title: A ? "Finish what is under the lens first" : "Put it under the lens", onclick: () => c.act("load", { id: s.id }) }, iconImg("icons/vm/space/ship_stores", `sample_${s.kind}`, { size: 32 }), h("span", null, h("b", null, cap(s.label)), h("small", { style: `color:${s.color}` }, s.from)), h("span", { class: "gold" }, `${s.worth}`)))),
  ], page);
}, true);
