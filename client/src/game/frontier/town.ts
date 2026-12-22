// The bell of a town (docs/2026-12-21-frontier.md; server/src/game/frontier/towns.ts): how its people are taking it, what they
// have and want, who they are, and what it would take to be the next size up.
import { h } from "../../ui/dom";
import { iconImg } from "../icons";
import { registerWindow } from "../windows";
import { gauge, section } from "./parts";

interface TownData {
  color: string;
  name: string;
  world: string;
  stage: number;
  stages: string[];
  next: string | null;
  live: boolean;
  marker: string;
  heart: number;
  alarm: boolean;
  born: string | null;
  worth: number;
  needs: { id: string; name: string; ok: boolean; text: string }[];
  trades: { id: string; name: string; does: string; n: number }[];
  folk: { id: number; icon: string; name: string; trade: string; own: string; doing: string; health: number; hungry: boolean; ill: boolean }[];
  pods: number;
}
const MOOD = (n: number) => (n >= 80 ? "singing" : n >= 60 ? "content" : n >= 40 ? "getting by" : n >= 20 ? "grumbling" : "talking about going back to sleep");

registerWindow("ship_town", (c) => {
  const d = c.data as TownData;
  c.body.style.setProperty("--ship", d.color);
  if (!c.state.page) c.body.append((c.state.page = h("div", { class: "fr-page" })));
  const page = c.state.page as HTMLElement;
  section(c, "head", "town-head", [d.name, d.world, d.stage, d.next, d.live, d.marker, d.born, d.alarm, d.worth], () => [
    h("div", { class: "fr-row" }, h("h2", null, d.name), h("button", { title: "Paint another name on the bell", onclick: () => c.act("name") }, "Rename"), h("span", { class: "grow" }),
      h("button", { onclick: () => c.act("ring") }, "Ring it"), h("button", { class: d.alarm ? "bad" : "", title: "Everybody indoors, and the watch to the green", onclick: () => c.act("alarm") }, d.alarm ? "Stand down" : "Sound the alarm")),
    h("div", { class: "town-stages" }, ...d.stages.slice(1).map((s, i) => h("span", { class: i + 1 <= d.stage ? "on" : i === d.stage ? "next" : "" }, s))),
    h("p", { class: "dim" }, d.next ? `Next, a ${d.next[0].toLowerCase()}${d.next.slice(1)}.` : `As good as it gets, on ${d.world}.`, d.born && ` ${d.born} was born here.`),
    d.live ? h("p", { class: "good" }, `Worth ${d.worth} influence a minute, under our flag at ${d.marker}.`) : h("p", { class: "bad" }, `Our flag isn't flying at ${d.marker}, and until it is the town counts for nothing.`),
  ], page);
  section(c, "heart", "", d.heart, () => [gauge("Heart", d.heart / 100, `${d.heart}: ${d.folk.length ? MOOD(d.heart) : "nobody here to ask"}`)], page);
  section(c, "needs", "town-needs", d.needs, () => d.needs.map((n) => h("div", { class: n.ok ? "ok" : "no" }, h("b", null, h("i", null, n.ok ? "\u2713" : "\u2717"), n.name), h("span", null, n.text))), page);
  section(c, "folk", "", [d.folk, d.pods, d.trades], () => [
    h("h3", null, d.folk.length ? `Living here: ${d.folk.length}` : "Nobody lives here yet"),
    h("p", { class: d.pods ? "gold" : "dim" }, d.pods ? `${d.pods} still asleep in ${d.pods === 1 ? "a pod" : "pods"} nearby. An empty hand wakes them, if there is a bed.` : "Bring sleepers' pods down from the vault. A pod can be pulled, and an empty hand wakes whoever is in it."),
    h("div", { class: "town-folk" }, ...d.folk.map((p) => h("div", { class: p.hungry || p.ill || p.health < 50 ? "no" : "" }, iconImg("icons/vm/space/town_people", p.icon, { size: 40 }),
      h("span", { class: "grow" }, h("b", null, p.name), h("small", null, p.ill ? "Ill. " : p.hungry ? "Hungry. " : "", p.doing)),
      h("select", { title: d.trades.find((t) => t.id === p.trade)?.does, onchange: (ev: Event) => c.act("trade", { id: p.id, trade: (ev.target as HTMLSelectElement).value }) },
        ...d.trades.map((t) => h("option", { value: t.id, selected: t.id === p.trade }, `${t.name}${t.id === p.own ? " *" : ""}`)))))),
    d.folk.length > 0 && h("p", { class: "dim" }, "* is what they came to do. They will try anything, at about half the pace, but only somebody who came to stand watch is given a gun."),
  ], page);
}, true);
