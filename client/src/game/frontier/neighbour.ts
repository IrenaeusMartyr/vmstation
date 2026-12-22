// Somebody who lives on a world (docs/2026-12-21-frontier.md; server/src/game/frontier/neighbours.ts): what they think of us,
// what they want, and what they would do for us.
import { h } from "../../ui/dom";
import { iconImg } from "../icons";
import { registerWindow } from "../windows";
import { credits, section } from "./parts";

interface LocalData {
  dead?: boolean;
  color: string;
  name: string;
  icon: string;
  desc: string;
  world: string;
  regard: number;
  rank: string;
  steps: number[];
  kin: { name: string; color: string } | null;
  others: { name: string; color: string; regard: number }[];
  want: { text: string; given: number; need: number; credits: number; ready: boolean } | null;
  wait: number;
  ask: string | null;
  gift: string | null;
  giftName: string;
  hands: string | null;
  post: string | null;
}
const STEPS = ["Knows us", "Friends", "Family"];

registerWindow("ship_neighbour", (c) => {
  const d = c.data as LocalData;
  if (d.dead) return void section(c, "dead", "fr-page", 1, () => [h("p", { class: "dim" }, "They nod, and wait for you to say whose you are.")]);
  c.body.style.setProperty("--ship", d.color);
  if (!c.state.page) c.body.append((c.state.page = h("div", { class: "fr-page" })));
  const page = c.state.page as HTMLElement;
  section(c, "who", "nb-who", [d.name, d.kin], () => [
    iconImg("icons/vm/space/neighbours", d.icon, { size: 80 }),
    h("div", null, h("h2", null, d.name), h("small", null, d.world), h("p", null, d.desc), d.kin && h("p", { style: `color:${d.kin.color}` }, `Has declared for ${d.kin.name}.`)),
  ], page);
  section(c, "regard", "nb-regard", [d.regard, d.others], () => [
    h("div", { class: "fr-row" }, h("span", { class: "grow" }, "To them we are ", h("b", null, d.rank)), h("span", { class: "num" }, `${d.regard}`)),
    h("div", { class: "nb-bar" }, h("i", { style: `width:${d.regard}%;background:${d.color}` }), ...d.others.map((o) => h("b", { title: `${o.name}: ${o.regard}`, style: `left:${o.regard}%;background:${o.color}` })), ...d.steps.map((n, i) => h("span", { class: d.regard >= n ? "on" : "", style: `left:${n}%` }, STEPS[i]))),
  ], page);
  section(c, "want", "nb-want", [d.want, d.want ? 0 : d.wait], () => [
    h("h3", null, "What they want"),
    d.want
      ? h("div", { class: "fr-row" }, h("span", { class: "grow" }, h("b", null, d.want.text[0].toUpperCase() + d.want.text.slice(1)), h("br"), h("span", { class: "dim" }, `${d.want.given ? `${d.want.given} of ${d.want.need} so far. ` : ""}${credits(d.want.credits)}, four influence, and their good opinion.`)), h("button", { class: "go", disabled: !d.want.ready, title: d.want.ready ? "" : "Put it on the cloth, or in a crate on the cloth, or hold it", onclick: () => c.act("give") }, d.want.ready ? "Hand it over" : "Not here yet"))
      : h("p", { class: "dim" }, `Nothing, for the moment.${d.wait > 0 ? ` Ask again in ${d.wait}s.` : ""}`),
  ], page);
  section(c, "favours", "nb-favours", [d.ask, d.gift, d.hands, d.post], () => [
    h("h3", null, "What they would do for us"),
    ...([["ask", "Ask the way", "To something on this world that isn't in our log.", d.ask], ["gift", `Take ${d.giftName}`, "Once, for a friend.", d.gift], ["hands", "Ask for two people", d.post ? `They would stand by our flag at ${d.post}.` : "They would stand by a flag of ours here.", d.hands]] as const).map(([act, label, what, no]) =>
      h("div", { class: "fr-row" }, h("span", { class: "grow" }, h("b", null, label), h("br"), h("span", { class: "dim" }, what)), h("button", { disabled: !!no, onclick: () => c.act(act) }, no ?? "Ask"))),
    h("p", { class: "dim" }, "Clearing a Snuffer camp here, finding what cures the place, and mapping it all count with them too. Quartermasters get more out of a delivery."),
  ], page);
}, true);
