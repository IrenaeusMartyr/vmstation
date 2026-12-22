// Work (a departure, docs/2026-12-21-frontier.md): Candlewick's board, and everybody at it. A contract is open to all
// four factions until one takes it; it is theirs then until it is done, given up, or its time runs out and it goes back
// on the wall. The board always has a handful, of different kinds, and what they ask for comes out of the round: worlds
// that are really there, raiders that are really out, markers somebody really has.
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { sectors, type Sector } from "../overmap/overmap";
import { pick, rand, shuffle } from "../util";
import { FACTIONS, FACTION_IDS, type FactionId } from "./factions";
import { addCredits, addInfluence, tellFaction } from "./influence";
import { discoveriesOn, discoveryHooks } from "./discoveries";
import { firstSurvey } from "./charts";
import { allMarkers, markerHooks, markersOn } from "./markers";
import { drifters } from "./contacts";
import { spawnRaider, trafficHooks } from "./traffic";
import { deliver, onPads } from "./trade";
import { Living } from "../mobs/living";
import { inHarbour, note, shipsOfFaction, type ShipState } from "./systems";
import { Stack } from "../items/items";
import { ItemBounty, randomBounty, type Bounty } from "../cargo/bounties";

export type ContractKind = "fetch" | "courier" | "log" | "survey" | "bounty" | "hold" | "letter";
export interface Contract {
  id: string;
  kind: ContractKind;
  title: string;
  from: string;
  desc: string;
  credits: number;
  influence: number;
  takenBy: FactionId | null;
  /** world.time it goes back on the board */
  until: number;
  /** What it counts, out of how many */
  done: number;
  need: number;
  /** What it is about, by kind */
  goods?: string;
  sector?: string;
  quarry?: string;
  marker?: string;
  letter?: Bounty;
}
export const board: Contract[] = [];
let serial = 0;
/** How long whoever takes one has, in deciseconds */
const TERM = 15000;
const BOARD_SIZE = 9;
/** How many a faction may hold at once */
export const LIMIT = 5;

const CLIENTS = ["the Harbourmaster", "a chandler with no change", "the Assay Office", "the tavern", "a man who won't give his name", "the lamp-keeper", "the port surgeon", "a widow with a ledger", "the Freighters' Mutual", "somebody's aunt"];
/** What Candlewick runs short of: a type, how many, its name, credits for the lot */
const WANTS: [string, number, number, string, number][] = [
  ["/obj/item/stack/sheet/mineral/gold", 10, 20, "sheets of gold", 60], ["/obj/item/stack/sheet/mineral/silver", 12, 24, "sheets of silver", 40], ["/obj/item/stack/sheet/mineral/titanium", 10, 25, "sheets of titanium", 45],
  ["/obj/item/stack/sheet/mineral/uranium", 6, 12, "sheets of uranium", 60], ["/obj/item/stack/sheet/mineral/diamond", 3, 6, "diamonds", 260], ["/obj/item/stack/sheet/animalhide", 4, 8, "hides", 120], ["/obj/item/reagent_containers/food/snacks/meat/slab", 8, 14, "slabs of meat", 50],
  ["/obj/item/reagent_containers/food/snacks/grown", 12, 24, "fresh vegetables or fruit", 30], ["/obj/item/reagent_containers/food/snacks/spice", 8, 16, "handfuls of Saffran spice", 90], ["/obj/item/stack/sheet/mineral/wood", 25, 50, "planks", 12],
  ["/obj/item/stack/sheet/animalhide/merrow_pearl", 3, 6, "pearls", 190], ["/obj/item/reagent_containers/food/snacks/merrow_oyster", 6, 12, "oysters", 55], ["/obj/item/gloam_culture", 2, 4, "jars of Gloam culture", 200], ["/obj/item/paper/carrow_tablet", 1, 3, "tablets from Carrow", 300],
];

const worlds = (): Sector[] => [...sectors.values()].filter((s) => s.kind === "planet");
const make = (c: Omit<Contract, "id" | "from" | "takenBy" | "until" | "done"> & { from?: string }): Contract => ({ from: pick(CLIENTS), ...c, id: `c${++serial}`, takenBy: null, until: 0, done: 0 });
const MAKERS: Record<ContractKind, () => Contract | null> = {
  fetch: () => {
    const [goods, lo, hi, name, each] = pick(WANTS);
    if (!typeExists(goods) || board.some((c) => c.goods === goods)) return null;
    const need = rand(lo, hi);
    return make({ kind: "fetch", title: `Wanted: ${need} ${name}`, desc: "Set them on your cargo pad and hand them in from the contracts board. In one go or a bit at a time.", credits: need * each, influence: 8, need, goods });
  },
  courier: () => {
    const s = pick(worlds());
    const M = s && pick(markersOn(s).filter((m) => m.markerName));
    if (!M) return null;
    return make({ kind: "courier", title: `Parcel for ${M.markerName}`, desc: `A sealed parcel for ${M.markerName}, on ${s.name}. It is sent up to your cargo pad when you take the work. Leave it at the foot of the survey marker there. Don't shake it.`, credits: rand(9, 14) * 100, influence: 8, need: 1, sector: s.id, marker: M.markerName });
  },
  log: () => {
    const s = pick(worlds().filter((x) => discoveriesOn(x.levels).filter((D) => !D.loggedBy.length).length >= 2));
    if (!s) return null;
    return make({ kind: "log", title: `What is on ${s.name}?`, from: "the lamp-keeper", desc: `Two things on ${s.name} that you haven't written down before, logged with a field scanner.`, credits: 1000, influence: 8, need: 2, sector: s.id });
  },
  survey: () => {
    const s = pick([...sectors.values()].filter((x) => (x.kind === "planet" || x.kind === "derelict") && !firstSurvey.has(x.id) && !board.some((c) => c.sector === x.id && c.kind === "survey")));
    if (!s) return null;
    return make({ kind: "survey", title: `Soundings of ${s.name}`, from: "the Harbourmaster", desc: `A survey of ${s.name} from orbit, by a ship's sensors.`, credits: 500, influence: 5, need: 1, sector: s.id });
  },
  bounty: () => {
    if (board.filter((c) => c.kind === "bounty").length >= 2) return null;
    const tier = rand(1, 3);
    const D = spawnRaider(tier);
    const c = make({ kind: "bounty", title: `Bounty: the ${D.name}`, from: "the Freighters' Mutual", desc: `A ${D.hullName}. ${D.desc} Break her. She was last seen ${D.x < 15 ? "west" : "east"} of the Lantern, ${D.y < 15 ? "low" : "high"} on the chart.`, credits: 700 * tier + 300, influence: 6 + tier * 4, need: 1, quarry: D.id });
    D.contract = c.id;
    return c;
  },
  hold: () => {
    const M = pick(allMarkers().filter((m) => m.markerName && m.sector()?.kind === "planet"));
    const s = M?.sector();
    if (!M || !s || board.some((c) => c.marker === M.markerName)) return null;
    return make({ kind: "hold", title: `Somebody to mind ${M.markerName}`, desc: `Keep a flag, any flag so long as it is yours, flying at ${M.markerName}, on ${s.name}, for eight minutes together. The client would like it quiet for a while.`, credits: 1100, influence: 10, need: 480, sector: s.id, marker: M.markerName });
  },
  letter: () => letter(),
};
/** Central Command still posts its wants to the old station, and Candlewick opens the letters: the station game's own
 *  bounties (cargo/bounties.ts), for a galley, a garden, a sick bay or a workbench, each to be worked to exactly */
export function letter(): Contract | null {
  if (board.filter((c) => c.letter).length >= 3) return null;
  const B = randomBounty();
  // Exosuits don't fit on a pad
  if (!B.name || B.type.startsWith("/datum/bounty/item/mech") || board.some((c) => c.letter && !(c.letter.compatibleWith(B) && B.compatibleWith(c.letter)))) return null;
  const need = B instanceof ItemBounty ? B.requiredCount : Number(/\/(\d+)/.exec(B.completionString())?.[1] ?? 1);
  return make({ kind: "letter", title: `By letter: ${B.name.replace(/^\w/, (x) => x.toUpperCase())}`, from: "Central Command, by post", desc: B.description, credits: Math.min(4000, Math.max(300, Math.round(B.reward * 0.4))), influence: Math.min(14, 5 + Math.floor(B.reward / 1500)), need, letter: B });
}
/** Fills the board up */
export function fillBoard() {
  for (let tries = 0; board.filter((c) => !c.takenBy).length < BOARD_SIZE && tries < 40; tries++) {
    const kinds = shuffle(Object.keys(MAKERS) as ContractKind[]);
    const c = kinds.sort((a, b) => board.filter((x) => x.kind === a).length - board.filter((x) => x.kind === b).length)[tries % 3 ? 0 : 1];
    let made: Contract | null = null;
    try {
      made = MAKERS[c]();
    } catch {
      made = null;
    }
    if (!made && tries % 2) made = MAKERS[pick(kinds)]();
    if (made) board.push(made);
  }
}

export const contractsOf = (f: FactionId) => board.filter((c) => c.takenBy === f);
export function take(st: ShipState, id: string, user: Mob): string | null {
  const c = board.find((x) => x.id === id);
  if (!c || c.takenBy) return "Somebody has that one.";
  if (contractsOf(st.faction).length >= LIMIT) return `We have ${LIMIT} on already. Finish one.`;
  c.takenBy = st.faction;
  c.until = world.time + (c.letter ? TERM * 2 : TERM);
  tellFaction(st.faction, `${e(user.name)} has taken work from ${e(c.from)}: <b>${e(c.title)}</b>. ${e(c.desc)}`, "sound/vm/space/contract_new.ogg");
  if (c.kind === "courier") sendParcel(st, c);
  return null;
}
function sendParcel(st: ShipState, c: Contract) {
  deliver(st, c.title, [["/obj/item/storage/box", 1]], true, 80, (made) => {
    for (const A of made) {
      A.name = `parcel for ${c.marker}`;
      A.desc = "Sealed with wax and three kinds of tape. Something in it shifts when you turn it over, slightly later than it should.";
      (A as Atom & { contractId?: string }).contractId = c.id;
      A.updateIcon();
    }
  });
}
export function giveUp(st: ShipState, id: string): string | null {
  const c = board.find((x) => x.id === id && x.takenBy === st.faction);
  if (!c) return "That isn't ours.";
  release(c);
  note(st, `Gave up: ${c.title}.`);
  return null;
}
function release(c: Contract) {
  c.takenBy = null;
  c.until = 0;
  // A letter keeps its own count of what was sent
  if (!c.letter) c.done = 0;
}
function finish(c: Contract) {
  const f = c.takenBy;
  if (!f) return;
  board.splice(board.indexOf(c), 1);
  addCredits(f, c.credits);
  addInfluence(f, c.influence, "contracts", `Work done: ${c.title}.`);
  tellFaction(f, `${e(c.from[0].toUpperCase() + c.from.slice(1))} pays up: <b>${c.credits}</b> credits for <b>${e(c.title)}</b>.`, "sound/vm/space/contract_done.ogg");
  tallied[f]++;
}
export const tallied: Record<FactionId, number> = { nanotrasen: 0, lizard: 0, syndicate: 0, settlers: 0 };

/** How much of a letter's want has been met: its own count, whatever it counts in */
const shipped = (c: Contract) => Number(/^[\d.]+/.exec(c.letter!.completionString())?.[0] ?? 0) || (c.letter!.canClaim() ? 1 : 0);
/** Hands in what is on the pad towards a contract for goods */
export function handIn(st: ShipState, id: string): string | null {
  const c = board.find((x) => x.id === id && x.takenBy === st.faction);
  if (!c?.goods && !c?.letter) return "There is nothing to hand in for that.";
  let given = 0;
  if (c.letter) {
    for (const top of onPads(st)) {
      for (const A of [top, ...top.getAllContents()].reverse()) {
        if (A.destroyed || A instanceof Living || A.getAllContents().some((x) => x instanceof Living) || !c.letter.appliesTo(A)) continue;
        c.letter.ship(A);
        given++;
        c.done = Math.min(c.need, shipped(c));
        (A as Atom & { qdel(): void }).qdel();
      }
    }
    if (!given) return "None of what they want is on the pad.";
    note(st, `Handed in for ${c.title}: ${c.letter.completionString()}.`);
    if (c.letter.canClaim()) finish(c);
    return null;
  }
  const goods = c.goods!;
  for (const top of onPads(st)) {
    for (const A of [top, ...top.getAllContents()]) {
      if (A.destroyed || !A.isType(goods) || WANTS.some(([t]) => t !== goods && t.startsWith(`${goods}/`) && A.isType(t)) || c.done >= c.need) continue;
      if (A instanceof Stack) {
        const n = Math.min(A.amount, c.need - c.done);
        if (!A.use(n)) continue;
        c.done += n;
        given += n;
      } else {
        (A as Atom & { qdel(): void }).qdel();
        c.done++;
        given++;
      }
    }
  }
  if (!given) return "None of what they want is on the pad.";
  note(st, `Handed in ${given} for ${c.title}: ${c.done} of ${c.need}.`);
  if (c.done >= c.need) finish(c);
  return null;
}

discoveryHooks.logged = (f, s) => {
  for (const c of [...contractsOf(f)]) if (c.kind === "log" && c.sector === s?.id && ++c.done >= c.need) finish(c);
};
discoveryHooks.surveyed = (f, s) => {
  for (const c of [...contractsOf(f)]) if (c.kind === "survey" && c.sector === s.id) finish(c);
};
trafficHooks.broken = (D, by) => {
  const c = board.find((x) => x.quarry === D.id);
  if (!c) return;
  // Whoever breaks her is paid, whoever had taken the work
  if (by) {
    c.takenBy = by;
    finish(c);
  } else board.splice(board.indexOf(c), 1);
};
markerHooks.changed = (M, by) => {
  for (const c of board) if (c.kind === "hold" && c.marker === M.markerName && c.takenBy && c.takenBy !== by) c.done = 0;
};

/** Every two seconds */
export function tickContracts(seconds = 2) {
  for (const c of [...board]) {
    if (c.takenBy && world.time >= c.until) {
      tellFaction(c.takenBy, `Time is up on <b>${e(c.title)}</b>. It has gone back on the board.`);
      release(c);
    }
    if (c.kind === "survey" && !c.takenBy && firstSurvey.has(c.sector!)) board.splice(board.indexOf(c), 1);
    if (c.kind === "bounty" && !drifters.has(c.quarry!)) board.splice(board.indexOf(c), 1);
    if (!c.takenBy) continue;
    const M = c.marker ? allMarkers().find((m) => m.markerName === c.marker) : null;
    if (c.kind === "hold" && M?.holder === c.takenBy) {
      c.done = Math.min(c.need, c.done + seconds);
      if (c.done >= c.need) finish(c);
    } else if (c.kind === "courier" && M) {
      const T = M.getTurf();
      for (const N of T ? world.turfsInRange(T, 1) : []) {
        const parcel = N.contents.find((A) => (A as Atom & { contractId?: string }).contractId === c.id);
        if (!parcel) continue;
        (parcel as Atom & { qdel(): void }).qdel();
        M.playSound("sound/vm/space/contract_done.ogg", 40);
        finish(c);
        break;
      }
    }
  }
  if (world.time >= nextFill) {
    nextFill = world.time + 600;
    fillBoard();
  }
}
let nextFill = 0;
export function startContracts() {
  board.length = 0;
  serial = 0;
  for (const f of FACTION_IDS) tallied[f] = 0;
  fillBoard();
  nextFill = world.time + 600;
}

/** What a contracts board shows a ship's crew, or anybody at Candlewick */
export function contractData(f: FactionId | null, st: ShipState | null) {
  const show = (c: Contract) => ({
    id: c.id, kind: c.kind, title: c.title, from: c.from, desc: c.desc, credits: c.credits, influence: c.influence, done: Math.floor(c.done), need: c.need, goods: !!c.goods || !!c.letter,
    left: c.until ? Math.max(0, Math.round((c.until - world.time) / 10)) : 0,
  });
  return {
    faction: f ? { name: FACTIONS[f].name, color: FACTIONS[f].color } : null,
    limit: LIMIT,
    mine: f ? contractsOf(f).map(show) : [],
    open: board.filter((c) => !c.takenBy).map(show),
    others: board.filter((c) => c.takenBy && c.takenBy !== f).map((c) => ({ title: c.title, by: FACTIONS[c.takenBy!].name, color: FACTIONS[c.takenBy!].color })),
    pad: !!st,
    harbour: !!st && inHarbour(st),
  };
}
/** Which ship a parcel goes to for somebody at the port's own board */
export const nearestShip = (f: FactionId): ShipState | null => shipsOfFaction(f).sort((a, b) => Number(b.spec.flagship) - Number(a.spec.flagship))[0] ?? null;
