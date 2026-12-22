// The Reach's own traffic (a departure, docs/2026-12-21-frontier.md): Candlewick's freighters going about their
// business, and the Snuffers, who put out other people's lights and sell what was under them. They have no decks: they
// live on the overmap, on ships' sensors and at the wrong end of ships' guns. What a Snuffer sends aboard, though, is
// quite real. A broken one leaves a wreck, and whoever stops over it can haul its cargo onto their own pad.
import { escapeHtml as e } from "../../engine/atom";
import { world } from "../../engine/world";
import { info } from "../../log";
import { OVERMAP_SIZE, inSpace, sectors } from "../overmap/overmap";
import { pick, prob, rand } from "../util";
import { allContacts, contactById, distance, drifters, type Contact, type Drifter } from "./contacts";
import { boarded, breachSpot, drifterHooks, peace, send, SHOTS, underTruce, type Shooter, type ShotKind } from "./combat";
import { FACTIONS, FACTION_IDS, standings, type FactionId } from "./factions";
import { inNebula } from "./hazards";
import { deedHooks, addCredits, addInfluence, spend, tellFaction, tellReach } from "./influence";
import { SHELL } from "./parts";
import { secondsLeft } from "./round";
import { note, states, tellShip, type ShipState } from "./systems";
import { settings } from "../../config";

let count = 0;
const SNUFFERS = ["Cold Wick", "Pinch", "Last Match", "Wet Thumb", "Smoke After", "Dark by Nine", "Short Candle", "Gutterling", "No Moon", "Tallow Thief", "Damp Squib", "Blind Lamplighter"];
const FREIGHTERS = ["Patient Margaret", "Two Lefts", "Honest Weight", "Barley and Bolts", "Slow Dividend", "Kettle's On", "Third Mortgage", "Lamp Oil", "Nine Crates of Eels", "Fair Exchange"];

interface Class {
  hullName: string;
  desc: string;
  hull: number;
  shields: number;
  speed: number;
  signature: number;
  reload: number;
  shots: ShotKind[];
  boarders: number;
  worth: number;
}
const RAIDERS: Class[] = [
  { hullName: "Snuffer skiff", desc: "A lifeboat with a beam projector bolted to the roof and black paint over somebody else's name.", hull: 26, shields: 8, speed: 0.115, signature: 0.8, reload: 90, shots: ["laser"], boarders: 0, worth: 6 },
  { hullName: "Snuffer brig", desc: "A freighter once. The hold is a barracks now, and there is a gun where the crane was.", hull: 60, shields: 35, speed: 0.09, signature: 1, reload: 85, shots: ["laser", "slug", "slug"], boarders: 3, worth: 12 },
  { hullName: "Snuffer dousing-ship", desc: "The big one. Whoever built it took three ships apart to do it, and you can see the joins.", hull: 115, shields: 70, speed: 0.07, signature: 1.3, reload: 65, shots: ["slug", "breacher", "ion", "missile"], boarders: 5, worth: 25 },
];
const free = (list: string[]) => pick(list.filter((n) => ![...drifters.values()].some((D) => D.name === n)).concat(list.length ? [] : list)) ?? pick(list);

export function drifter(kind: Drifter["kind"], C: Partial<Class>, name: string, at: [number, number], color: string): Drifter {
  const D: Drifter = {
    id: `d${++count}`, kind, name, hullName: C.hullName ?? "freighter", desc: C.desc ?? "", color, x: at[0], y: at[1], vx: 0, vy: 0, hull: C.hull ?? 40, maxHull: C.hull ?? 40, shields: C.shields ?? 0, maxShields: C.shields ?? 0,
    signature: C.signature ?? 1, speed: C.speed ?? 0.06, tier: 1, prey: null, goal: null, nextShot: 0, boarders: C.boarders ?? 0, hold: [], hurtBy: new Map(), until: Infinity,
  };
  drifters.set(D.id, D);
  return D;
}

/** Somewhere in the dark: far from the lamp and from anybody's ship */
function dark(): [number, number] {
  let best: [number, number] = [2, 2];
  let score = -1;
  const lamp = sectors.get("candlewick") ?? { x: OVERMAP_SIZE / 2, y: OVERMAP_SIZE / 2 };
  for (let i = 0; i < 24; i++) {
    const p = { x: rand(1, OVERMAP_SIZE - 2), y: rand(1, OVERMAP_SIZE - 2) };
    const s = Math.min(distance(p, lamp) - 3, ...[...states.values()].map((st) => distance(p, st.S) - 2));
    if (s > score) [best, score] = [[p.x, p.y], s];
  }
  return best;
}

const GOODS: [string, number, number][] = [
  ["/obj/item/stack/sheet/mineral/plasma", 8, 20], ["/obj/item/stack/sheet/plasteel", 5, 15], ["/obj/item/stack/sheet/mineral/gold", 4, 10], ["/obj/item/stack/sheet/mineral/silver", 5, 12], ["/obj/item/stack/sheet/mineral/titanium", 6, 14],
  ["/obj/item/stack/sheet/metal", 20, 50], ["/obj/item/storage/firstaid/regular", 1, 2], [`${SHELL}/slug`, 1, 3], [`${SHELL}/breacher`, 1, 2], [`${SHELL}/ion`, 1, 2], [`${SHELL}/missile`, 1, 2], ["/obj/item/gun/energy/laser", 1, 1], ["/obj/item/stack/medical/gauze", 1, 3],
];
function stock(tier: number): [string, number][] {
  const out: [string, number][] = [];
  for (let i = 0; i < 2 + tier * 2; i++) {
    const [type, lo, hi] = pick(GOODS);
    out.push([type, rand(lo, hi)]);
  }
  return out;
}
export function spawnRaider(tier: number, at: [number, number] = dark(), name = free(SNUFFERS)): Drifter {
  const C = RAIDERS[Math.max(1, Math.min(3, tier)) - 1];
  const D = drifter("raider", C, name, at, "#ff5a5a");
  D.tier = tier;
  D.hold = stock(tier);
  return D;
}
function spawnFreighter(): Drifter | null {
  const lamp = sectors.get("candlewick");
  if (!lamp) return null;
  const D = drifter("trader", { hullName: "Candlewick freighter", desc: "Fat, slow, and somebody's whole living.", hull: 45, shields: 20, speed: 0.05, signature: 1.2 }, free(FREIGHTERS), [lamp.x, lamp.y], "#ffd98a");
  D.hold = stock(2);
  return D;
}

/** What is left of one: its hold, adrift, for a quarter of an hour */
function wreckOf(D: Drifter) {
  const W = drifter("wreck", { hullName: "wreck", desc: `What is left of the ${D.name}. Something in her hold still has a transponder on it.`, hull: 1, speed: 0, signature: 0.9 }, `wreck of the ${D.name}`, [D.x, D.y], "#9a9a9a");
  W.hold = D.hold;
  W.until = world.time + 9000;
  W.vx = D.vx * 0.1;
  W.vy = D.vy * 0.1;
}
export const trafficHooks = { broken: (_D: Drifter, _by: FactionId | null) => {} };
drifterHooks.broken = (D, by) => {
  drifters.delete(D.id);
  wreckOf(D);
  const who = [...D.hurtBy].sort((a, b) => b[1] - a[1])[0]?.[0] ?? by.faction;
  trafficHooks.broken(D, who ?? null);
  if (D.kind === "raider" && who) {
    deedHooks.did(who, "broken");
    const worth = RAIDERS[D.tier - 1].worth;
    addInfluence(who, worth, "battles", `The ${D.hullName} ${D.name} is broken.`);
    addCredits(who, worth * 40);
    tellFaction(who, `Candlewick pays the bounty on the <b>${e(D.name)}</b>: ${worth * 40} credits. Her wreck is adrift where she died.`);
  } else if (D.kind === "trader" && by.faction) {
    addInfluence(by.faction, -20, "battles", `${by.name} fired on an honest freighter.`);
    tellReach("Candlewick Harbour", `The freighter <b>${e(D.name)}</b> has been lost with her lamp lit. <b style='color:${FACTIONS[by.faction].color}'>${e(by.name)}</b> did it, and everybody knows.`);
  }
};

/** Steers something towards a place, no faster than it goes */
function towards(D: Drifter, x: number, y: number, part = 1) {
  const d = Math.hypot(x - D.x, y - D.y);
  const want = Math.min(D.speed * part, d);
  const tx = d ? ((x - D.x) / d) * want : 0;
  const ty = d ? ((y - D.y) / d) * want : 0;
  const k = 0.25;
  D.vx += (tx - D.vx) * k;
  D.vy += (ty - D.vy) * k;
}

const PIRATES = ["/mob/living/simple_animal/hostile/pirate/melee/space", "/mob/living/simple_animal/hostile/pirate/melee/space", "/mob/living/simple_animal/hostile/pirate/ranged/space"];
/** Snuffers through the side of a ship: real ones, with knives */
export function boardShip(st: ShipState, D: { name: string; x: number; y: number }, n: number) {
  const T = breachSpot(st, D);
  if (!T) return;
  world.spawn("/obj/structure/spent_pod", T);
  T.playSound("sound/vm/space/pod_impact.ogg", 95, false, 14);
  for (let i = 0; i < n; i++) {
    const M = world.spawn(pick(PIRATES), T);
    M.name = "Snuffer boarder";
  }
  boarded(st, T, D.name);
}

function shoot(D: Drifter, P: Contact) {
  if (world.time < peace.until) return;
  const C = RAIDERS[D.tier - 1];
  D.nextShot = world.time + C.reload + rand(-15, 25);
  const from: Shooter = { name: D.name, x: D.x, y: D.y, faction: null };
  const kind = pick(C.shots);
  send(kind, SHOTS[kind].aim - 0.18 - distance(D, P) * 0.1 - (inNebula(P.x, P.y) ? 0.2 : 0), from, P, null);
}
/** Minutes a crew that hasn't yet moved its ship is left alone, reading the manual */
const GRACE = 25;
const berths = new WeakMap<ShipState, [number, number]>();
/** Whether a ship is still where the round found it, early on: there is nothing aboard worth the shot */
function unproven(st: ShipState): boolean {
  const at = berths.get(st);
  if (!at) return false;
  if (minutes() < GRACE && inSpace(st.S) && Math.hypot(st.S.x - at[0], st.S.y - at[1]) < 0.8) return true;
  berths.delete(st);
  return false;
}
/** What the Snuffers came for: some of the purse, and away */
function rob(D: Drifter, st: ShipState) {
  D.goal = null;
  const took = Math.min(1000, Math.floor(standings[st.faction].credits * 0.15));
  if (took > 0) spend(st.faction, took);
  note(st, `${D.name} has what she came for.`, true);
  tellFaction(st.faction, `<b>${e(D.name)}</b> has gone through ${e(st.spec.name)}'s strongbox${took > 0 ? ` for ${took} credits` : " and found it empty"}, and left her where she lies. Plasteel at the engineering station will brace the frame.`);
}
function hunt(D: Drifter) {
  const lamp = sectors.get("candlewick");
  if (D.errand) {
    towards(D, D.errand.x, D.errand.y);
    const P = allContacts().filter((C) => C.ship && inSpace(C.ship.S) && !underTruce(C) && distance(D, C) <= 1.7).sort((a, b) => distance(D, a) - distance(D, b))[0];
    if (P && world.time >= D.nextShot) shoot(D, P);
    return;
  }
  // Hurt, or under the lamp: away
  if (D.hull < D.maxHull * 0.22 || underTruce(D)) {
    const from = D.prey ? contactById(D.prey) : null;
    const away = underTruce(D) && lamp ? lamp : (from ?? lamp);
    if (away) return towards(D, D.x + (D.x - away.x || 1) * 5, D.y + (D.y - away.y || 1) * 5);
  }
  let P: Contact | null = contactById(D.prey);
  const huntable = (C: Contact) => !!C.ship && !C.ship.crippled && inSpace(C.ship.S) && !underTruce(C) && distance(D, C) <= 4.5 * Math.min(1.6, C.signature) && C.ship.S.shuttle.mobsOnBoard().some((M) => M.client) && !unproven(C.ship);
  // A crew that is beaten is robbed, and left to it
  if (P?.ship?.crippled && distance(D, P) <= 1.7) {
    rob(D, P.ship);
    P = D.prey = null as never;
  }
  if (P && (!huntable(P) || distance(D, P) > 7)) P = D.prey = null as never;
  if (!P) {
    const seen = allContacts().filter(huntable).sort((a, b) => distance(D, a) - distance(D, b));
    P = seen[0] ?? null;
    if (P) {
      D.prey = P.id;
      if (P.ship) {
        note(P.ship, `${D.name} is making for us.`, true);
        tellShip(P.ship, `<span class='warning'>Sensors: the ${e(D.hullName)} <b>${e(D.name)}</b> has turned towards us.</span>`, "sound/vm/space/sensor_contact.ogg");
      }
    }
  }
  if (P?.ship) {
    const d = distance(D, P);
    // In to where the guns bear, then alongside and with her
    if (d > 1.1) towards(D, P.x + P.vx * 4, P.y + P.vy * 4);
    else {
      D.vx += (P.vx - D.vx) * 0.3;
      D.vy += (P.vy - D.vy) * 0.3;
    }
    if (d <= 1.7 && world.time >= D.nextShot) shoot(D, P);
    if (D.boarders > 0 && d <= 1.2 && !P.ship.shieldsUp && P.ship.hull < P.ship.spec.integrity * 0.75 && prob(4)) {
      const n = D.boarders;
      D.boarders = 0;
      boardShip(P.ship, D, n);
    }
    return;
  }
  // Nobody about: from one dark place to another
  if (!D.goal || Math.hypot(D.goal[0] - D.x, D.goal[1] - D.y) < 0.6) D.goal = [rand(1, OVERMAP_SIZE - 2), rand(1, OVERMAP_SIZE - 2)];
  if (lamp && Math.hypot(D.goal[0] - lamp.x, D.goal[1] - lamp.y) < 3) D.goal = null;
  else towards(D, D.goal[0], D.goal[1], 0.6);
}
function trade(D: Drifter) {
  if (!D.goal || Math.hypot(D.goal[0] - D.x, D.goal[1] - D.y) < 0.4) {
    if (D.goal && prob(97)) return towards(D, D.x, D.y);
    const places = [...sectors.values()].filter((s) => s.kind === "planet" || s.kind === "station");
    if (!places.length) return;
    const s = pick(places);
    D.goal = [s.x, s.y];
  }
  towards(D, D.goal[0], D.goal[1]);
}

/** How long since the round began, in minutes */
const minutes = () => {
  const left = secondsLeft();
  return left === null ? 0 : settings.game.frontierMinutes - left / 60;
};
let nextRaider = 0;
let nextFreighter = 0;
/** Once a second */
export function tickTraffic() {
  for (const D of [...drifters.values()]) {
    if (world.time >= D.until) {
      drifters.delete(D.id);
      continue;
    }
    if (D.kind === "raider") hunt(D);
    else if (D.kind === "trader") D.errand ? towards(D, D.errand.x, D.errand.y) : trade(D);
    D.x = Math.min(OVERMAP_SIZE - 1, Math.max(0, D.x + D.vx));
    D.y = Math.min(OVERMAP_SIZE - 1, Math.max(0, D.y + D.vy));
    if (D.kind !== "wreck") D.shields = Math.min(D.maxShields, D.shields + D.maxShields * 0.01);
  }
  if (secondsLeft() === null) return;
  const crewed = [...states.values()].filter((st) => st.S.shuttle.mobsOnBoard().some((M) => M.client)).length;
  // The Snuffers come once the crews have found their feet, more of them for more ships, and worse as the round goes on
  if (world.time >= nextRaider) {
    const m = minutes();
    nextRaider = world.time + rand(1500, 3000);
    const there = [...drifters.values()].filter((D) => D.kind === "raider" && !D.contract).length;
    if (m >= 10 && there < Math.min(5, 1 + crewed)) {
      const tier = m > 70 && prob(35) ? 3 : m > 30 && prob(50) ? 2 : 1;
      const D = spawnRaider(tier);
      info(`the Reach: a ${D.hullName}, ${D.name}, at ${D.x},${D.y}`);
    }
  }
  if (world.time >= nextFreighter) {
    nextFreighter = world.time + rand(1200, 2400);
    if ([...drifters.values()].filter((D) => D.kind === "trader").length < 4) spawnFreighter();
  }
}
/** A few of each to begin with */
export function startTraffic() {
  drifters.clear();
  for (const st of states.values()) if (inSpace(st.S)) berths.set(st, [st.S.x, st.S.y]);
  count = 0;
  for (let i = 0; i < 3; i++) spawnFreighter();
  nextRaider = world.time + 3000;
  nextFreighter = world.time + 600;
}
/** Factions that have somebody playing for them */
export const played = (): FactionId[] => FACTION_IDS.filter((f) => [...states.values()].some((st) => st.faction === f));
