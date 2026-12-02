// Addiction, ported from reagents/chemistry/holder.dm (addiction_list, addiction_tick) and the base
// /datum/reagent addiction_act_stage procs. Reaching a reagent's addiction_threshold makes you addicted;
// every sixth metabolism tick each addiction moves a stage on unless you have the reagent in you.
// Stages 1-39 nag you more and more; past 40 you get over it.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Carbon } from "../mobs/human";
import { REAGENTS } from "./holder";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

export interface Addiction { path: string; stage: number }
type Addicted = Carbon & { addictions?: Addiction[]; addictionTick?: number };

export function addictionsOf(m: Carbon): Addiction[] {
  return ((m as Addicted).addictions ??= []);
}

/** add an addiction directly (the Junkie quirk) */
export function addAddiction(m: Carbon, path: string) {
  const list = addictionsOf(m);
  const a = list.find((x) => x.path === path);
  if (a) return a;
  const n = { path, stage: 0 };
  list.push(n);
  return n;
}

function stage(m: Carbon, a: Addiction) {
  const name = escapeHtml(REAGENTS.get(a.path)?.name ?? "it");
  if (!prob(30)) return;
  if (a.stage < 10) m.toChat(`<span class='notice'>You feel like having some ${name} right about now.</span>`);
  else if (a.stage < 20) m.toChat(`<span class='notice'>You feel like you need ${name}. You just can't get enough.</span>`);
  else if (a.stage < 30) m.toChat(`<span class='danger'>You have an intense craving for ${name}.</span>`);
  else m.toChat(`<span class='boldannounce'>You're not feeling good at all! You really need some ${name}.</span>`);
}

world.events.on("metabolizeAddictions", (m: Carbon) => {
  const am = m as Addicted;
  const list = addictionsOf(m);
  for (const r of m.reagents.list) {
    const def = REAGENTS.get(r.path);
    if (def?.addictionThreshold && r.volume >= def.addictionThreshold && !list.some((a) => a.path === r.path)) {
      list.push({ path: r.path, stage: 0 });
      log(LogCategory.Game, `${m.ckey ?? "npc"}/${m.name} has become addicted to ${def.name} at ${r.volume} units.`);
    }
    for (const a of list) if (a.path === r.path) a.stage = -15; // satisfied for a good while
  }
  am.addictionTick = (am.addictionTick ?? 1) + 1;
  if (am.addictionTick < 6) return;
  am.addictionTick = 1;
  for (const a of [...list]) {
    a.stage++;
    if (a.stage >= 40) {
      list.splice(list.indexOf(a), 1);
      m.toChat(`<span class='notice'>You feel like you've gotten over your need for ${escapeHtml(REAGENTS.get(a.path)?.name ?? "it")}.</span>`);
    } else if (a.stage >= 1) stage(m, a);
  }
});
