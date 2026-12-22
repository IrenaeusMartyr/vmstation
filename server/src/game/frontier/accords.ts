// Accords (a departure, docs/2026-12-21-frontier.md): two crews who would sooner beat a third than each other. One is
// offered and taken at a chart table, by a captain or a mate. While it holds, neither side's guns, pods or sentries
// will be turned on the other, neither can draw the other's flags, and each sees where the other's ships are. It can be
// broken at any moment, by whoever is willing to pay for having broken it: everybody hears, and it costs influence.
// A faction can be party to one at a time, and nobody wins together.
import type { Mob } from "../../engine/mob";
import { escapeHtml as e } from "../../engine/atom";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { chartHooks } from "./charts";
import { FACTIONS, FACTION_IDS, factionOfMob, membersOf, postOfTitle, type FactionId } from "./factions";
import { addInfluence, tellFaction, tellReach } from "./influence";

interface Accord {
  a: FactionId;
  b: FactionId;
  since: number;
}
const accords: Accord[] = [];
/** Offers nobody has answered: who from, who to, and when it lapses */
const offers: { from: FactionId; to: FactionId; until: number }[] = [];
const OFFER_TIME = 1800;
export const BREAKING = 30;
/** How long before one that was broken can be made again with anybody, by whoever broke it */
const DISTRUST = 6000;
const broke = new Map<FactionId, number>();

export function clearAccords() {
  accords.length = offers.length = 0;
  broke.clear();
}
export const partnerOf = (f: FactionId | null | undefined): FactionId | null => {
  const A = f && accords.find((x) => x.a === f || x.b === f);
  return A ? (A.a === f ? A.b : A.a) : null;
};
export const allied = (a: FactionId | null | undefined, b: FactionId | null | undefined) => !!a && !!b && a !== b && partnerOf(a) === b;

chartHooks.friends = (a, b) => allied(a, b as FactionId);

/** What a faction nobody is playing says to an offer (rivals.ts): true when there is somebody there to think about it */
export const accordHooks = {
  /** Whether a faction nobody is playing has somebody aboard to ask */
  there: (_f: FactionId): boolean => false,
  asked: (_from: FactionId, _to: FactionId): boolean => false,
};
/** Shakes on it, for both */
export function seal(a: FactionId, b: FactionId) {
  for (let i = offers.length - 1; i >= 0; i--) if ([offers[i].from, offers[i].to].some((x) => x === a || x === b)) offers.splice(i, 1);
  accords.push({ a, b, since: world.time });
  tellReach("An accord", `<b style='color:${FACTIONS[a].color}'>${e(cap(the(a)))}</b> and <b style='color:${FACTIONS[b].color}'>${e(the(b))}</b> have shaken hands. Neither will fire on the other, or draw the other's flags, until one of them says otherwise.`, "sound/vm/space/contract_done.ogg");
}
export const offered = (from: FactionId, to: FactionId) => offers.some((o) => o.from === from && o.to === to && o.until > world.time);

const LEADS = ["captain", "mate"];
/** Captains and mates speak for a crew, or anybody does when she has neither */
export function speaksFor(user: Mob): FactionId | null {
  const f = factionOfMob(user);
  if (!f) return null;
  const post = (m: Mob) => postOfTitle(m.mind?.assignedRole ?? "")?.post ?? "";
  if (LEADS.includes(post(user))) return f;
  return membersOf(f).some((m) => !m.stat && LEADS.includes(post(m))) ? null : f;
}
const the = (f: FactionId) => FACTIONS[f].theName;

/** Offers an accord, or takes one that is on the table. A sentence when it can't be done */
export function offer(user: Mob, to: FactionId): string | null {
  const f = speaksFor(user);
  if (!f) return "That is for the captain to say, or the mate.";
  if (!FACTION_IDS.includes(to) || to === f) return "There is nobody of that name to talk to.";
  if (partnerOf(f)) return `We already have an accord, with ${the(partnerOf(f)!)}.`;
  if (partnerOf(to)) return `${cap(the(to))} have an accord with somebody else.`;
  const wait = (broke.get(f) ?? -Infinity) + DISTRUST - world.time;
  if (wait > 0) return `Nobody will take our word for anything for another ${Math.ceil(wait / 600)} minutes.`;
  const theirs = offers.findIndex((o) => o.from === to && o.to === f && o.until > world.time);
  if (theirs >= 0) {
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} took ${to}'s accord for ${f}`);
    seal(to, f);
    return null;
  }
  if (offers.some((o) => o.from === f && o.to === to && o.until > world.time)) return "They have our offer. They haven't answered.";
  if (!membersOf(to).length && !accordHooks.asked(f, to)) return "Nobody is there to answer.";
  offers.push({ from: f, to, until: world.time + OFFER_TIME });
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} offered ${to} an accord for ${f}`);
  tellFaction(f, `We have offered ${e(the(to))} an accord. They have three minutes to take it.`);
  tellFaction(to, `<b style='color:${FACTIONS[f].color}'>${e(cap(the(f)))}</b> offer an accord: no guns, no drawn flags, and each other's ships on the chart. The captain or mate can take it at a chart table in the next three minutes.`, "sound/vm/space/hail_in.ogg");
  return null;
}
export function breakAccord(user: Mob): string | null {
  const f = speaksFor(user);
  if (!f) return "That is for the captain to say, or the mate.";
  const other = partnerOf(f);
  if (!other) return "We have no accord with anybody.";
  accords.splice(accords.findIndex((x) => x.a === f || x.b === f), 1);
  broke.set(f, world.time);
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} broke ${f}'s accord with ${other}`);
  addInfluence(f, -BREAKING, "battles", `Broke our word to ${the(other)}.`);
  tellReach("An accord broken", `<b style='color:${FACTIONS[f].color}'>${e(cap(the(f)))}</b> have broken their accord with <b style='color:${FACTIONS[other].color}'>${e(the(other))}</b>. Everybody in the Reach has made a note of it.`, "sound/vm/space/marker_lost.ogg");
  return null;
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function accordData(user: Mob) {
  const f = factionOfMob(user);
  if (!f) return null;
  const now = offers.filter((o) => o.until > world.time);
  return {
    speaks: !!speaksFor(user), cost: BREAKING,
    others: FACTION_IDS.filter((x) => x !== f).map((x) => ({
      id: x, name: FACTIONS[x].name, color: FACTIONS[x].color, crew: membersOf(x).length, there: !!membersOf(x).length || accordHooks.there(x), with: partnerOf(x) ? FACTIONS[partnerOf(x)!].name : null, ours: allied(f, x),
      offered: now.some((o) => o.from === f && o.to === x), offers: now.some((o) => o.from === x && o.to === f),
    })),
  };
}
