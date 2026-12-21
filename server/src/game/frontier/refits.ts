// Refits (a departure, docs/2026-12-21-frontier.md): what Candlewick's yard will do to a ship lying in harbour. Each one
// changes what she is for good, or until the yard takes it out again, and a hull has room for only so many, so two
// ships of one kind end up as two different ships. Most ask for more than money: the yard wants to see a logbook with
// something in it, because it is the crews that have found things out who know what to ask for. Each faction has one
// that nobody else can order.
import { FACTIONS, type FactionId } from "./factions";
import { log, LogCategory } from "../../log";
import type { Mob } from "../../engine/mob";
import { currentSector, inSpace } from "../overmap/overmap";
import { spend, addCredits, tellFaction } from "./influence";
import { logbook } from "./discoveries";
import { maxShields, note, tellShip, type ShipState } from "./systems";
import { escapeHtml as e } from "../../engine/atom";

export interface Refit {
  id: string;
  name: string;
  desc: string;
  /** What it comes to, in a few words */
  does: string;
  cost: number;
  /** Entries in the faction's logbook before the yard will do it */
  finds: number;
  only?: FactionId;
  change(st: ShipState, k: 1 | -1): void;
}
const scale = (n: number, by: number, k: 1 | -1) => (k > 0 ? n * by : n / by);
export const REFITS: Refit[] = [
  { id: "loop", name: "Second reactor loop", does: "+2 power", cost: 2600, finds: 6, desc: "Another ring of pipe round the same fire. The yard asks you not to stand between the two.", change: (st, k) => void (st.spec.power += 2 * k) },
  { id: "banks", name: "Capacitor banks", does: "+30% shields", cost: 1800, finds: 3, desc: "Racks of them, down both sides, humming very slightly out of tune.", change: (st, k) => void (st.spec.shields = Math.round(scale(st.spec.shields, 1.3, k))) },
  { id: "ribs", name: "Doubled ribs", does: "+30 frame", cost: 1500, finds: 0, desc: "A second skeleton inside the first. She groans more, and minds less.", change: (st, k) => {
    st.spec.integrity += 30 * k;
    st.hull = Math.max(1, Math.min(st.spec.integrity, st.hull + 30 * k));
  } },
  { id: "dish", name: "Long dish", does: "+35% sensor range", cost: 1300, finds: 3, desc: "It was made to listen for one particular star, and is quite happy listening to anything else.", change: (st, k) => void (st.spec.sensors = scale(st.spec.sensors, 1.35, k)) },
  { id: "bells", name: "Belled thrusters", does: "+18% speed", cost: 1700, finds: 0, desc: "Same fire, longer throat. Everything not lashed down will tell you about it.", change: (st, k) => void (st.tune.engines = scale(st.tune.engines, 1.18, k)) },
  { id: "hoists", name: "Shell hoists", does: "guns ready 30% sooner", cost: 1900, finds: 4, desc: "Chains and a cradle that swing the breech home for you. Mind your fingers. The shells still want fetching.", change: (st, k) => void (st.tune.guns = scale(st.tune.guns, 1.43, k)) },
  { id: "cradles", name: "Spare pod cradles", does: "pods ready in half the time", cost: 900, finds: 0, desc: "The next pod already stands behind the one you are in, which is a comfort of a kind.", change: (st, k) => void (st.tune.pods = scale(st.tune.pods, 0.5, k)) },
  { id: "lab", only: "nanotrasen", name: "Company laboratory", does: "discoveries worth a quarter more", cost: 1600, finds: 5, desc: "A clean bench, a slow centrifuge and a printer that knows the journals' house styles.", change: (st, k) => void (st.tune.finds = scale(st.tune.finds, 1.25, k)) },
  { id: "lance", only: "lizard", name: "Sun lance", does: "beams do 60% more to a hull", cost: 2000, finds: 4, desc: "Eight lenses in a gilded throat. The priest-gunners say a word at each.", change: (st, k) => void (st.tune.lance = scale(st.tune.lance, 1.6, k)) },
  { id: "paint", only: "syndicate", name: "Night paint", does: "seen from 40% less far", cost: 1900, finds: 4, desc: "It is not black. Nobody who has looked at it for long is prepared to say what it is.", change: (st, k) => void (st.spec.signature = scale(st.spec.signature, 0.6, k)) },
  { id: "holds", only: "settlers", name: "Deep holds", does: "goods fetch a fifth more", cost: 1500, finds: 2, desc: "Room to wait for the right price, and somebody's uncle at the assay office.", change: (st, k) => void (st.tune.prices = scale(st.tune.prices, 1.2, k)) },
];
export const berthsFor = (st: ShipState) => (st.spec.flagship ? 3 : 2);
const inYard = (st: ShipState) => !inSpace(st.S) && currentSector(st.S)?.id === "candlewick";
/** What the yard gives back for one it takes out */
const BACK = 0.5;

export function refit(st: ShipState, id: string, user: Mob): string | null {
  const R = REFITS.find((x) => x.id === id);
  if (!R || (R.only && R.only !== st.faction)) return "The yard doesn't do that.";
  if (!inYard(st)) return "The yard is at Candlewick. She has to be lying in harbour.";
  if (st.refits.has(id)) return "She has that already.";
  if (st.refits.size >= berthsFor(st)) return `There is room in her for ${berthsFor(st)} refits. Have one taken out first.`;
  const known = logbook[st.faction].length;
  if (known < R.finds) return `The yard wants to see ${R.finds} entries in our logbook first. We have ${known}.`;
  if (!spend(st.faction, R.cost)) return `That costs ${R.cost} credits, and the purse hasn't got it.`;
  st.refits.add(id);
  R.change(st, 1);
  note(st, `The yard has fitted her: ${R.name.toLowerCase()}, ${R.does}.`);
  tellShip(st, `The yard's people come aboard with a crane, and go away again without it. <b>${e(R.name)}</b>: ${e(R.does)}.`, "sound/vm/space/reactor_hum.ogg", 60);
  tellFaction(st.faction, `The ${e(st.spec.name)} has a new refit: <b>${e(R.name)}</b>.`);
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} had ${id} fitted to ${st.spec.name}`);
  return null;
}
export function unfit(st: ShipState, id: string, user: Mob): string | null {
  const R = REFITS.find((x) => x.id === id);
  if (!R || !st.refits.has(id)) return "She hasn't got that.";
  if (!inYard(st)) return "The yard is at Candlewick. She has to be lying in harbour.";
  st.refits.delete(id);
  R.change(st, -1);
  st.shields = Math.min(st.shields, maxShields(st));
  addCredits(st.faction, R.cost * BACK);
  note(st, `The yard has taken out the ${R.name.toLowerCase()}, and paid ${R.cost * BACK} for it.`);
  log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} had ${id} taken out of ${st.spec.name}`);
  return null;
}
export const refitData = (st: ShipState) => ({
  yard: inYard(st), room: berthsFor(st), known: logbook[st.faction].length,
  list: REFITS.filter((R) => !R.only || R.only === st.faction).map((R) => ({ id: R.id, name: R.name, desc: R.desc, does: R.does, cost: R.cost, finds: R.finds, own: R.only ? FACTIONS[R.only].name : null, fitted: st.refits.has(R.id), back: Math.round(R.cost * BACK) })),
});
