// News of the Reach (a departure, docs/2026-12-21-frontier.md): every quarter of an hour or so something happens that is
// everybody's business. Candlewick rings its bell and says what. A world's ground is suddenly worth more, a piece of the
// star comes down in somebody's field, a mint ship wants company, the star flares, the price of something doubles, or
// the Snuffers come for the Lamp itself. Each one is a reason for two crews to be in the same place.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { defineType, initial } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { info } from "../../log";
import { settings } from "../../config";
import { inSpace, sectors, type Sector } from "../overmap/overmap";
import { pick, prob, rand } from "../util";
import { GreatLamp, LAMP } from "./candlewick_parts";
import { hitShip, truce } from "./combat";
// Loaded first, for what it hangs on the breaking of raiders
import "./contracts";
import { distance, drifters, type Drifter } from "./contacts";
import { FACTIONS, FACTION_IDS, membersOf, type FactionId } from "./factions";
import { inNebula } from "./hazards";
import { addCredits, addInfluence, tellReach } from "./influence";
import { markerHooks, markersOn } from "./markers";
import { ways } from "./raids";
import { secondsLeft } from "./round";
import { note, shakeShip, states, tellShip } from "./systems";
import { drifter, spawnRaider, trafficHooks } from "./traffic";
import { tradeHooks } from "./trade";

const ICON = "icons/vm/space/fr_events";
const BELL = "sound/vm/space/reach_bell.ogg";
/** Minutes before the first, and deciseconds from the end of one to the next */
const FIRST = 14;
const GAP: [number, number] = [5400, 9000];

// ---- a piece of the star ----
export const SHARD = "/obj/item/lantern_shard";
export const CRATER = "/obj/structure/star_crater";
defineType(SHARD, "/obj/item", {
  name: "shard of the Lantern", desc: "A splinter of the star, as long as your forearm. It is still lit. It isn't hot, exactly; it is more that everything else is cold. Candlewick will pay a great deal for it, and so will your own people's vanity: put it on the cargo pad.",
  icon: ICON, iconState: "shard", itemState: "candle", wClass: 4, force: 12, throwforce: 14, throwRange: 4, lightRange: 6, lightPower: 1.1, lightColor: "#ffa040", resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1, attackVerb: ["seared", "stabbed", "lit up"],
});
defineType(CRATER, "/obj/structure", { name: "crater", desc: "Something came down here from a long way up.", icon: `${ICON}_big`, iconState: "crater_hot", pixelX: -32, pixelY: -32, anchored: true, density: false, layer: 2.05, lightRange: 4, lightPower: 0.8, lightColor: "#ff8020", resistanceFlags: 0x40 | 0x20 | 0x10 | 0x1 });
export class LanternShard extends Item {
  override type = SHARD;
}
registerType(SHARD, LanternShard);

// ---- what there is to happen ----
interface Happening {
  kind: string;
  /** For the status tab */
  news: string;
  until: number;
  tick?: () => void;
  end?: () => void;
}
let now: Happening | null = null;
let next = 0;
let lastKind = "";
export const happening = () => now;
export const eventNews = () => {
  if (!now) return null;
  const left = Math.max(0, Math.ceil((now.until - world.time) / 600));
  return `${now.news} (${left} min)`;
};

const worlds = () => [...sectors.values()].filter((s) => (s.kind === "planet" || s.kind === "derelict") && markersOn(s).length);
const planets = () => worlds().filter((s) => s.kind === "planet");
const colour = (s: { name: string; color?: string }) => `<b style='color:${s.color ?? "#ffb84a"}'>${e(s.name)}</b>`;
const flagships = () => [...states.values()];

/** One world's markers pay three times over */
function rush(): Happening | null {
  // Somewhere worth fighting over: contested or empty, not one crew's back garden
  const s = pick(worlds().filter((w) => new Set(markersOn(w).map((M) => M.holder)).size > 1).concat(worlds()));
  if (!s) return null;
  const why = pick(["An assay from the ground there has come back twice, because nobody believed it the first time.", "Three houses on the exchange are buying the place sight unseen.", "Somebody has written a very popular song about it."]);
  tellReach("Harbour news: a rush", `${why} For the next ten minutes every marker on ${colour(s)} pays <b>three times over</b>, in influence and in tolls.`, BELL);
  return { kind: "rush", news: `Markers on ${s.name} pay triple`, until: world.time + 6000, end: () => tellReach("Harbour news", `The rush on ${colour(s)} is over. The song is already out of date.`, null) };
}

/** A splinter of the star, on somebody's ground */
function fall(): Happening | null {
  // Out of doors, not on top of a marker, and somewhere that can be walked to from one: some are shut in, so it looks about
  let found: { s: Sector; T: Turf } | null = null;
  for (let i = 0; i < 12 && !found; i++) {
    const s = pick(planets().filter((p) => p.id !== "vane"));
    if (!s) return null;
    const T = pick([...ways(pick(markersOn(s)), 60).keys()].filter((X) => X.area.outdoors && !markersOn(s).some((M) => distance(M, X) < 13)));
    // And in the open: under a tree it would never be seen
    if (T && (i > 8 || ![...world.turfsInRange(T, 2)].some((X) => X.density || X.contents.some((A) => A.density)))) found = { s, T };
  }
  if (!found) return null;
  const { s, T } = found;
  const M = markersOn(s).sort((a, b) => distance(a, T) - distance(b, T))[0];
  const crater = world.spawn(CRATER, T);
  const star = world.spawn<LanternShard>(SHARD, T);
  T.playSound("sound/vm/space/shard_fall.ogg", 100, false, 60);
  for (const L of world.mobsInView(T, 12)) L.client?.sendFx({ kind: "shake", duration: 1500, strength: 2 });
  for (const p of world.players) if (p.mob?.z === T.z && p.connected) p.sendSound({ file: "sound/vm/space/shard_fall", volume: 45 });
  tellReach("Harbour news: a falling star", `A piece of the Lantern has come down on ${colour(s)}, about ${Math.round(distance(M, T) / 5) * 5} paces ${bearing(M, T)} of <b>${e(M.place)}</b>. It is worth <b>1500 credits and 20 influence</b> to whoever puts it on their own cargo pad.`, BELL);
  return {
    kind: "fall", news: `A piece of the star lies on ${s.name}`, until: world.time + 9000,
    tick: () => {
      // Sold, or lost for good
      if (star.destroyed && now) now.until = world.time;
    },
    end: () => {
      crater.iconState = "crater";
      crater.lightRange = 0;
      crater.updateIcon();
      if (star.destroyed) return;
      tellReach("Harbour news", "Nobody has brought the piece of the star in. The harbour has stopped looking up. The price stands.", null);
    },
  };
}
export function bearing(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const turn = Math.round(Math.atan2(b.x - a.x, b.y - a.y) / (Math.PI / 4));
  return ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][(turn + 8) % 8];
}
tradeHooks.sold = (st, A) => {
  if (!(A instanceof LanternShard)) return;
  addInfluence(st.faction, 20, "contracts", `Brought in a piece of the Lantern.`);
  tellReach("Harbour news", `<b style='color:${FACTIONS[st.faction].color}'>${e(st.spec.name)}</b> has brought in a piece of the Lantern. It is in a glass case already, and the case is warm.`);
};

/** The harbour's mint ship, that would like company */
function convoy(): Happening | null {
  const lamp = sectors.get("candlewick");
  const far = planets().sort((a, b) => distance(b, lamp!) - distance(a, lamp!)).slice(0, 3);
  const to = lamp && pick(far);
  if (!lamp || !to) return null;
  const from: [number, number] = [lamp.x, lamp.y];
  const D = drifter("trader", { hullName: "harbour mint ship", desc: "Every credit in the Reach was struck aboard her. She has one lamp, no guns, and a hold that makes people thoughtful.", hull: 90, shields: 40, speed: Math.max(0.03, Math.min(0.05, distance(lamp, to) / 420)), signature: 2 }, "Legal Tender", from, "#ffe27a");
  D.errand = { x: to.x, y: to.y };
  D.hold = [["/obj/item/stack/sheet/mineral/gold", 50], ["/obj/item/stack/sheet/mineral/silver", 50], ["/obj/item/stack/sheet/mineral/diamond", 6]];
  // Two Snuffers lie in wait on the way
  const wolves = [0.45, 0.7].map((k) => {
    const W = spawnRaider(prob(50) ? 2 : 1, [lamp.x + (to.x - lamp.x) * k + rand(-1, 1) * 1.6, lamp.y + (to.y - lamp.y) * k + rand(-1, 1) * 1.6]);
    return W;
  });
  const beside = new Map<FactionId, number>();
  tellReach("Harbour news: the mint ship sails", `The <b>Legal Tender</b> leaves Candlewick for ${colour(to)} with the season's coin, and there are Snuffers on the road. Whoever keeps within two sectors of her for a minute and sees her in has <b>12 influence and 800 credits</b> from the harbour. Whoever robs her has the harbour's opinion of them.`, BELL);
  return {
    kind: "convoy", news: `The mint ship is bound for ${to.name}`, until: world.time + 9000,
    tick: () => {
      if (!drifters.has(D.id)) return void (now && (now.until = world.time));
      for (const f of new Set(flagships().filter((st) => inSpace(st.S) && distance(st.S, D) <= 2).map((st) => st.faction))) beside.set(f, (beside.get(f) ?? 0) + 2);
      for (const W of wolves) {
        if (!drifters.has(W.id) || W.prey) continue;
        W.errand = distance(W, D) < 4 ? D : undefined;
        if (distance(W, D) < 1.2 && prob(18)) bite(W, D);
      }
      if (distance(D, to) < 0.4 && now) now.until = world.time;
    },
    end: () => {
      for (const W of wolves) W.errand = undefined;
      if (!drifters.has(D.id)) return;
      drifters.delete(D.id);
      const helped = FACTION_IDS.filter((f) => (beside.get(f) ?? 0) >= 60);
      for (const f of helped) {
        addInfluence(f, 12, "contracts", "Saw the mint ship safely in.");
        addCredits(f, 800);
      }
      tellReach("Harbour news", `The <b>Legal Tender</b> is in at ${colour(to)}, coin and all.${helped.length ? ` The harbour thanks ${helped.map((f) => `<b style='color:${FACTIONS[f].color}'>${e(FACTIONS[f].theName)}</b>`).join(" and ")}.` : " She came alone, and says she won't forget it."}`, null);
    },
  };
}
function bite(W: Drifter, D: Drifter) {
  const n = rand(3, 7);
  const took = Math.min(D.shields, n);
  D.shields -= took;
  D.hull -= n - took;
  if (D.hull > 0) return;
  drifters.delete(D.id);
  const wreck = drifter("wreck", { hullName: "wreck", desc: "What is left of the Legal Tender. The coin is still aboard; the Snuffers never learned to count past the guns.", hull: 1, speed: 0, signature: 2 }, "wreck of the Legal Tender", [D.x, D.y], "#ffe27a");
  wreck.hold = D.hold;
  wreck.until = world.time + 9000;
  tellReach("Harbour news", `The <b>Legal Tender</b> is gone: the <b>${e(W.name)}</b> had her. Her hold is adrift where she died, for whoever is quickest, and the harbour would sooner it was you than them.`);
}

/** The star breathes out */
function flare(): Happening | null {
  const hits = world.time + 900;
  const over = hits + 450;
  tellReach("Harbour news: the Lantern is going to flare", "The harbour's glass says the star will flare in <b>a minute and a half</b>. Be down on a world, in dock, or in a nebula bank; or have your shields up. It will be over in less than a minute.", BELL);
  let said = false;
  return {
    kind: "flare", news: "The star is going to flare", until: over,
    tick: () => {
      if (world.time < hits) return;
      if (now) now.news = "The star is flaring";
      if (!said) {
        said = true;
        for (const p of world.players) if (p.connected && !p.inLobby) {
          p.sendSound({ file: "sound/vm/space/star_flare", volume: 60 });
          p.sendFx({ kind: "shake", duration: 2500, strength: 0.6 });
        }
        for (const st of states.values()) if (inSpace(st.S)) tellShip(st, "<b style='color:#ffa234'>The star flares. Every shadow aboard points the same way.</b>");
      }
      for (const st of states.values()) {
        if (!inSpace(st.S) || inNebula(st.S.x, st.S.y)) continue;
        if (st.shieldsUp && st.shields > 0) {
          st.shields = Math.max(0, st.shields - 2);
          st.shieldsRest = world.time + 40;
        } else if (prob(30)) {
          hitShip(st, "heat", null);
          shakeShip(st, 0.6, 700);
        }
      }
    },
    end: () => {
      tellReach("Harbour news", "The flare has passed. Every dish in the Reach is ringing with it, and for once that is useful: <b>every ship has the whole chart</b>.");
      for (const st of states.values()) note(st, "The flare lit everything: the chart is whole.");
      eventHooks.chartAll();
    },
  };
}

const WANTED: [string, string][] = [
  ["/obj/item/stack/ore", "ore of any kind"], ["/obj/item/stack/sheet/animalhide", "hides"], ["/obj/item/reagent_containers/food/snacks/spice", "Saffran spice"], ["/obj/item/reagent_containers/food/snacks/meat", "meat"], ["/obj/item/gloam_culture", "Gloam cultures"],
  ["/obj/item/stack/sheet/mineral", "precious metals and stone"], ["/obj/item/stack/sheet/animalhide/merrow_pearl", "Merrow pearls"], ["/obj/item/paper/carrow_tablet", "Carrow tablets"], ["/obj/item/reagent_containers/food/snacks/grown", "fresh greens"],
];
let wants: string | null = null;
tradeHooks.factor = (A: Atom) => (wants && A.isType(wants) && !A.isType("/obj/item/stack/sheet/mineral/plasma") ? 2 : 1);
/** Something is wanted */
function market(): Happening {
  const [type, name] = pick(WANTED);
  wants = type;
  const why = pick(["A buyer with a fast ship and no sense is in harbour.", "The last cargo turned out to be a painting of one.", "The chandler has made a bet."]);
  tellReach("Harbour news: a good price", `${why} For the next twelve minutes Candlewick pays <b>double</b> for <b>${e(name)}</b>, on any ship's pad.`, BELL);
  return { kind: "market", news: `Candlewick pays double for ${name}`, until: world.time + 7200, end: () => void (wants = null) };
}

/** The Snuffers come for the Lamp */
let dark = 0;
let grateful = 0;
tradeHooks.dear = () => (world.time < dark ? 1.5 : world.time < grateful ? 0.8 : 1);
function lampOut() {
  dark = world.time + 3600;
  truce.lit = false;
  for (const L of world.instancesOf(GreatLamp)) {
    L.iconState = "lamp_out";
    L.lightRange = 0;
    L.updateIcon();
  }
}
function lampLit() {
  dark = 0;
  truce.lit = true;
  for (const L of world.instancesOf(GreatLamp)) {
    L.iconState = "lamp";
    L.lightRange = Number(initial(LAMP, "lightRange") ?? 17);
    L.updateIcon();
  }
}
function siege(): Happening | null {
  const lamp = sectors.get("candlewick");
  if (!lamp || !truce.lit) return null;
  const a = Math.random() * Math.PI * 2;
  const D = spawnRaider(3, [Math.min(29, Math.max(1, lamp.x + Math.cos(a) * 13)), Math.min(29, Math.max(1, lamp.y + Math.sin(a) * 13))], "The Long Dark");
  D.hull = D.maxHull = 170;
  D.signature = 3;
  D.contract = "siege";
  D.errand = lamp;
  D.speed = Math.max(0.018, distance(D, lamp) / 480);
  let out = false;
  tellReach("Harbour news: the Long Dark", "The biggest ship the Snuffers have is under way, and she isn't hiding: she is coming <b>for the Lamp</b>. She will be here in about eight minutes. The harbour has no guns of its own. It has twice her usual bounty, and it has its prices, and it will be generous with both.", BELL);
  return {
    kind: "siege", news: "The Long Dark is coming for the Lamp", until: world.time + 12000,
    tick: () => {
      if (!drifters.has(D.id)) {
        if (now) now.until = world.time;
        return;
      }
      if (!out && distance(D, lamp) < 0.6) {
        out = true;
        lampOut();
        if (now) [now.news, now.until] = ["The Lamp is out: no truce at Candlewick", world.time + 3600];
        tellReach("The Lamp is out", "<b style='color:#ff6060'>There is no light at Candlewick.</b> Harbour law goes by that lamp: until it is lit again, in about six minutes, <b>guns may be run out in harbour water</b>, and everything in the shops is half as dear again.", "sound/vm/space/marker_lost.ogg");
      }
    },
    end: () => {
      const lost = drifters.has(D.id);
      if (lost) drifters.delete(D.id);
      if (out) {
        lampLit();
        tellReach("The Lamp is lit", `Somebody went up the shaft with a taper in their teeth. The lamp is lit, harbour law stands, and ${lost ? "the Long Dark has gone back to wherever it is always night" : "the Long Dark isn't there to see it"}.`);
      }
      if (!lost && !out) {
        grateful = world.time + 7200;
        tellReach("Harbour news", "The Long Dark is broken, and the Lamp never so much as flickered. For the next twelve minutes everything at Candlewick is <b>a fifth cheaper</b>. The tavern isn't charging at all, and will regret it.");
      }
    },
  };
}
const wasBroken = trafficHooks.broken;
trafficHooks.broken = (D, by) => {
  wasBroken(D, by);
  chained(D, by);
};
function chained(D: Drifter, by: FactionId | null) {
  if (D.contract !== "siege" || !by) return;
  addInfluence(by, 25, "battles", "Broke the Long Dark.");
  addCredits(by, 1000);
  for (const [f, n] of D.hurtBy) if (f !== by && n >= 30) {
    addInfluence(f, 12, "battles", "Helped to break the Long Dark.");
    addCredits(f, 500);
  }
}

export const eventHooks = { chartAll: () => {} };
/** How likely each is against the others, and the minute it may first come */
const KINDS: Record<string, { odds: number; from: number; make: () => Happening | null }> = {
  rush: { odds: 5, from: 0, make: rush },
  fall: { odds: 5, from: 0, make: fall },
  convoy: { odds: 4, from: 20, make: convoy },
  flare: { odds: 3, from: 20, make: flare },
  market: { odds: 3, from: 0, make: market },
  siege: { odds: 3, from: 45, make: siege },
};
export const EVENT_KINDS = Object.keys(KINDS);

/** Has one happen now. The one going on, if any, ends first */
export function startEvent(kind: string): Happening | null {
  const K = KINDS[kind];
  if (!K) return null;
  finish();
  now = K.make();
  if (now) {
    lastKind = kind;
    info(`the Reach: event: ${now.news}`);
  }
  return now;
}
let after: string | null = null;
/** Has one happen as soon as whatever is going on is over */
export function comeNext(kind: string) {
  if (now) after = kind;
  else startEvent(kind);
}
function finish() {
  const was = now;
  now = null;
  was?.end?.();
}
/** Every two seconds */
export function tickEvents() {
  const left = secondsLeft();
  if (left === null) return;
  if (now) {
    now.tick?.();
    if (now && world.time >= now.until) {
      finish();
      next = world.time + rand(...GAP);
      if (after) startEvent(after);
      after = null;
    }
    return;
  }
  const m = settings.game.frontierMinutes - left / 60;
  // Nothing new in the last minutes: people have enough to do
  if (m < FIRST || left < 600 || world.time < next || !FACTION_IDS.some((f) => membersOf(f).length)) return;
  const can = Object.entries(KINDS).filter(([k, K]) => k !== lastKind && m >= K.from);
  let n = Math.random() * can.reduce((sum, [, K]) => sum + K.odds, 0);
  const [kind] = can.find(([, K]) => (n -= K.odds) <= 0) ?? can[0];
  if (!startEvent(kind)) next = world.time + 600;
}
export function clearEvents() {
  now = null;
  wants = null;
  dark = grateful = next = 0;
  lastKind = "";
  after = null;
  truce.lit = true;
}
markerHooks.worth = (s: Sector) => (now?.kind === "rush" && now.news.includes(` ${s.name} `) ? 3 : 1);
