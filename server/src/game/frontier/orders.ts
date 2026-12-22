// Orders (a departure, docs/2026-12-21-frontier.md): what each faction came to the Reach to do, in four acts. Influence
// says who is winning; these say what a crew ought to try next, and why it in particular would want to. When every
// order of an act is done the next is unsealed. They are kept at the chart table and on the status tab, they pay as
// they are done, and they ask of each faction the thing it is best at.
import { escapeHtml as e } from "../../engine/atom";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { sectors } from "../overmap/overmap";
import { partnerOf } from "./accords";
import { surveyCount } from "./charts";
import { bestStage, towns, townsfolk } from "./towns";
import { tallied } from "./contracts";
import { logbook } from "./discoveries";
import { FACTIONS, FACTION_IDS, membersOf, standings, type FactionId } from "./factions";
import { addCredits, addInfluence, tally, tellFaction } from "./influence";
import { known } from "./knowledge";
import { allMarkers, hold, markerHooks, markersOn } from "./markers";
import { Sentry } from "./sentry";
import { shipsOfFaction } from "./systems";

/** What can't be read off the state of things is counted as it happens */
interface Deeds {
  sold: number;
  robbed: number;
  broken: number;
  crippled: number;
  drawn: number;
  answered: number;
}
const none = (): Deeds => ({ sold: 0, robbed: 0, broken: 0, crippled: 0, drawn: 0, answered: 0 });
const deeds: Record<FactionId, Deeds> = Object.fromEntries(FACTION_IDS.map((f) => [f, none()])) as never;
export const did = (f: FactionId | null | undefined, what: keyof Deeds, n = 1) => {
  if (f) deeds[f][what] += n;
};

const mine = (f: FactionId) => allMarkers().filter((M) => M.holder === f);
const heldWorlds = (f: FactionId, minutes = 0) => new Set(mine(f).filter((M) => world.time - M.heldSince >= minutes * 600).map((M) => M.z)).size;
const majorities = (f: FactionId) => [...sectors.values()].filter((s) => (s.kind === "planet" || s.kind === "derelict") && hold(s).majority === f).length;
const whole = (f: FactionId) => Math.max(0, ...[...sectors.values()].filter((s) => s.kind === "planet").map((s) => (markersOn(s).length ? markersOn(s).filter((M) => M.holder === f).length / markersOn(s).length : 0)));
const mostOnOne = (f: FactionId) => {
  const by = new Map<string, number>();
  for (const E of logbook[f]) by.set(E.sector, (by.get(E.sector) ?? 0) + 1);
  by.delete("deep space");
  return Math.max(0, ...by.values());
};
const guarded = (f: FactionId) => mine(f).filter((M) => [...world.instancesOf(Sentry)].some((S) => !S.destroyed && !S.wrecked && S.side === f && S.z === M.z && Math.max(Math.abs(S.x - M.x), Math.abs(S.y - M.y)) <= 7)).length;

interface Order {
  title: string;
  text: string;
  need: number;
  so: (f: FactionId) => number;
}
interface Act {
  title: string;
  text: string;
  orders: Order[];
}
const o = (title: string, need: number, so: Order["so"], text: string): Order => ({ title, text, need, so });

export const CAMPAIGNS: Record<FactionId, { name: string; acts: Act[] }> = {
  nanotrasen: {
    name: "The Register",
    acts: [
      { title: "Measure it", text: "The survey office wants numbers. It isn't particular which, so long as there are a great many and nobody else has them.", orders: [
        o("Survey two worlds from orbit", 2, surveyCount, "Bring her over a world, stop, and survey it from the sensors station."),
        o("Log three discoveries", 3, (f) => logbook[f].length, "Field scanners are in the landing party's lockers. Follow the ticking."),
      ] },
      { title: "Name it", text: "What has been measured can be named, and what has been named can be put on a letterhead.", orders: [
        o("Fly the flag on two worlds at once", 2, (f) => heldWorlds(f), "One marker on each will do. The shareholders like a map with more than one pin in it."),
        o("Finish two contracts", 2, (f) => tallied[f], "Goodwill is an asset. The contracts board is where it is kept."),
      ] },
      { title: "File it", text: "First to file. It is on the coffee cups. It has never been explained to anyone what happens to whoever files second.", orders: [
        o("Be first to log eight things", 8, (f) => logbook[f].filter((x) => x.first).length, "Only what nobody else has logged counts, on the ground or between the worlds."),
        o("File three papers", 3, (f) => known[f].size, "Samples from the worlds, an assay bench, and somebody with the patience for it. Papers are written up at the same bench."),
      ] },
      { title: "Own it", text: "Legal has found the seller. He doesn't exist and never owned the Reach. The company would like it to be true anyway by the time that gets out.", orders: [
        o("Survey eight worlds", 8, surveyCount, "All of them, more or less. Leave out one if it is trying to kill you."),
        o("Fly the flag on five worlds at once", 5, (f) => heldWorlds(f), "Five pins."),
      ] },
    ],
  },
  lizard: {
    name: "Nine Noons",
    acts: [
      { title: "The first noon", text: "A world is the Empire's when its standard has stood there at noon. The Star-Reader has ruled that out here noon lasts eight minutes, wherever you are standing.", orders: [
        o("Stand a standard for a noon", 1, (f) => heldWorlds(f, 8), "Plant one, and see that it is still there eight minutes later."),
        o("Log three discoveries", 3, (f) => logbook[f].length, "The Emperor will ask what is there. 'Rocks' was not well received last time."),
      ] },
      { title: "The second", text: "The Snuffers put out lamps. There is an old word for people who do that, and it isn't said in front of the hearth.", orders: [
        o("Break two of the Snuffers' ships", 2, (f) => deeds[f].broken, "Or any that fly dark. Honour doesn't ask how big they were, but the ancestors will."),
        o("Noon on two worlds", 2, (f) => heldWorlds(f, 8), "Two standards, on two worlds, eight minutes each."),
      ] },
      { title: "The hour of the claw", text: "A thing given is a gift, and a thing found is luck. A thing taken, in daylight, from somebody who was looking: that is a song.", orders: [
        o("Draw two flags of another crew's", 2, (f) => deeds[f].drawn, "By hand. Snuffing one with a gun from orbit would be easier, and nobody would sing it."),
        o("Hold most of a world", 1, majorities, "More than half its markers, all at once."),
      ] },
      { title: "The ninth noon", text: "The ship is named for the one after the last. Nobody alive has seen it. The hearth has been burning since the first, to be there for it.", orders: [
        o("Cripple another crew's ship", 1, (f) => deeds[f].crippled, "Challenge her first. It costs nothing, and she may even accept."),
        o("Noon on five worlds", 5, (f) => heldWorlds(f, 8), "Five standards standing, eight minutes each, together."),
      ] },
    ],
  },
  syndicate: {
    name: "The Prospectus",
    acts: [
      { title: "Seed capital", text: "The board has invested in a survey ship. It would like, before the end of the quarter, to be told what it is surveying and how much that is by the crate.", orders: [
        o("Sell 1000 credits of goods", 1000, (f) => deeds[f].sold, "Ore, hides, spice, curios. Put it on the cargo pad; the requisitions console does the rest."),
        o("Look into a signal", 1, (f) => deeds[f].answered, "There are things adrift between the worlds. Some of them are opportunities."),
      ] },
      { title: "Leverage", text: "One doesn't fight competitors. One acquires an interest in their difficulties.", orders: [
        o("Hold three markers", 3, (f) => mine(f).length, "Recurring revenue."),
        o("Draw a flag of another crew's", 1, (f) => deeds[f].drawn, "A hostile bid. She runs quieter than any ship here: be gone before they arrive."),
      ] },
      { title: "Acquisitions", text: "There is a strongbox behind every requisitions console in the Reach. The board finds this charming.", orders: [
        o("Empty another crew's strongbox", 1, (f) => deeds[f].robbed, "Go aboard by pod, or while she lies somewhere quiet, and give it twenty seconds with an empty hand."),
        o("Have 9000 credits in the purse", 9000, (f) => standings[f].credits, "All at once. Resist the shop."),
      ] },
      { title: "Monopoly", text: "The prospectus, page one: 'a dominant position'. Pages two to forty are about liability, and have been removed.", orders: [
        o("Hold most of two worlds", 2, majorities, "More than half the markers on each, at the same time."),
        o("Sell 6000 credits of goods", 6000, (f) => deeds[f].sold, "In all, since you got here."),
      ] },
    ],
  },
  settlers: {
    name: "Somewhere to Live",
    acts: [
      { title: "Look about you", text: "Nobody aboard has seen a sky in forty years. Pick one. Take your time, but not all of it: the others are looking too.", orders: [
        o("Log three things on one world", 3, mostOnOne, "Get to know a place before you ask it to put up with you."),
        o("Plant a flag", 1, (f) => mine(f).length, "It isn't a claim so much as a gatepost."),
      ] },
      { title: "A roof and a gate", text: "The charter has a page on where to dig the well, and one on what to do about neighbours. The second is much longer.", orders: [
        o("Set a sentry over a flag of ours", 1, guarded, "They come in a case from the requisitions console. The marshal says it isn't unfriendly, it's only pointed."),
        o("Hang the bell", 1, () => towns().length, "It is in the hold, in a quilt. Carry it down to one of our markers and use it in your hand. That is a town, whatever it looks like."),
      ] },
      { title: "Neighbours", text: "Four beds to a house, and a name on every pod in the vault. The rest of them are waiting to be asked.", orders: [
        o("Wake eight people and keep them", 8, townsfolk, "Pull their pods down with the lander, to a town with beds free. An empty hand turns the key."),
        o("Be in an accord with another crew", 1, (f) => (partnerOf(f) ? 1 : 0), "Ask at the chart table. Ask again if they laugh."),
      ] },
      { title: "The town", text: "It has a bell and a smell of bread. What it wants now is to still be there next year.", orders: [
        o("Hold every marker on a world", 100, (f) => Math.floor(whole(f) * 100), "All of them, at once. That is the parish boundary."),
        o("Raise a town", 4, bestStage, "A camp, a hamlet, a village, a town: the bell says what it wants next."),
      ] },
    ],
  },
};
/** What each order of an act is worth */
const PAYS: [number, number][] = [[8, 300], [15, 600], [25, 1000], [40, 2000]];

/** How far each has got: the act, and which of its orders are done. A thing done stays done */
const at: Record<FactionId, { act: number; done: boolean[] }> = Object.fromEntries(FACTION_IDS.map((f) => [f, { act: 0, done: [] }])) as never;
export const progress = (f: FactionId) => at[f];

export function clearOrders() {
  for (const f of FACTION_IDS) {
    at[f] = { act: 0, done: [] };
    deeds[f] = none();
  }
}
const current = (f: FactionId): Act | null => CAMPAIGNS[f].acts[at[f].act] ?? null;

/** The orders in hand, for the welcome */
export function ordersHtml(f: FactionId): string {
  const A = current(f);
  if (!A) return "";
  return `<b style='color:${FACTIONS[f].color}'>${e(CAMPAIGNS[f].name)}: ${e(A.title)}</b><br><i>${e(A.text)}</i>${A.orders.map((x, i) => `<br>${at[f].done[i] ? "&#10003;" : "&#8226;"} <b>${e(x.title)}.</b> ${e(x.text)}`).join("")}`;
}

/** Every two seconds */
export function tickOrders() {
  if (!tally.open) return;
  for (const f of FACTION_IDS) {
    const A = current(f);
    if (!A || !membersOf(f).length) continue;
    const S = at[f];
    A.orders.forEach((x, i) => {
      if (S.done[i] || x.so(f) < x.need) return;
      S.done[i] = true;
      const [influence, credits] = PAYS[S.act];
      log(LogCategory.Game, `frontier: ${f} did "${x.title}"`);
      addInfluence(f, influence, "contracts", `Orders carried out: ${x.title[0].toLowerCase()}${x.title.slice(1)}.`);
      addCredits(f, credits);
    });
    if (!A.orders.every((_, i) => S.done[i])) continue;
    S.act++;
    S.done = [];
    if (current(f)) tellFaction(f, `<div style='border-left:4px solid ${FACTIONS[f].color};padding-left:8px'>New orders are unsealed.<br>${ordersHtml(f)}</div>`, "sound/vm/space/contract_new.ogg");
    else tellFaction(f, `<b>Every order we were given is carried out.</b> Whatever happens to the Reach now, ${e(FACTIONS[f].answersTo)} can have no complaints.`, "sound/vm/space/contract_done.ogg");
  }
}

/** For the chart table */
export function ordersData(f: FactionId | null) {
  const A = f && current(f);
  if (!f) return null;
  return {
    name: CAMPAIGNS[f].name, act: at[f].act + 1, acts: CAMPAIGNS[f].acts.length, title: A ? A.title : "Done", text: A ? A.text : "Every order is carried out.", pays: A ? PAYS[at[f].act] : null,
    orders: A ? A.orders.map((x, i) => ({ title: x.title, text: x.text, done: !!at[f].done[i], has: Math.min(x.need, Math.floor(at[f].done[i] ? x.need : x.so(f))), need: x.need })) : [],
  };
}
/** For the status tab: what is left to do */
export const ordersLines = (f: FactionId): string[] => ordersData(f)!.orders.filter((x) => !x.done).map((x) => `${x.title}${x.need > 1 ? ` (${x.need === 100 ? `${x.has}%` : `${x.has} of ${x.need}`})` : ""}`);

const wasDrawn = markerHooks.drawn;
markerHooks.drawn = (M, was, by) => {
  wasDrawn(M, was, by);
  if (by !== was) did(by, "drawn");
};
