// Raids (a departure, docs/2026-12-21-frontier.md): the Snuffers put out lights on the ground as well as in space. Now
// and then a launch of theirs comes down near a marker that somebody holds, more often one of the leader's. Whoever
// holds it is told where and how many. The party walks to the marker, and if it is left alone there it draws the flag
// and goes. A crew that comes down on it, a guard who stayed or a sentry gun can stop it, and is paid for having done so.
import type { Turf } from "../../engine/turf";
import type { Structure } from "../objects/structures";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { info } from "../../log";
import { settings } from "../../config";
import { HostileAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { sectorOfLevel } from "../overmap/overmap";
import { pick, rand } from "../util";
import { factionOfMob, membersOf, standings, type FactionId } from "./factions";
import { addCredits, addInfluence, tellFaction } from "./influence";
import { allMarkers, type SurveyMarker } from "./markers";
import { secondsLeft } from "./round";
import { Sentry } from "./sentry";

interface Raid {
  M: SurveyMarker;
  holder: FactionId;
  party: HostileAnimal[];
  pod: Structure;
  /** Each tile's next step towards the marker */
  way: Map<Turf, Turf>;
  /** Seconds the party has stood at the marker with nobody to stop it */
  alone: number;
  until: number;
  leaving: boolean;
}
export const raids: Raid[] = [];
let next = 0;

/** Minutes before the first, and between one and the next */
const FIRST = 20;
const GAP: [number, number] = [3000, 6000];
/** Seconds alone at a marker before the flag is down */
const DRAW = 40;
/** How long a party stays before it gives up, in deciseconds */
const STAY = 3600;
const LANDERS = ["/mob/living/simple_animal/hostile/pirate/melee/space", "/mob/living/simple_animal/hostile/pirate/melee/space", "/mob/living/simple_animal/hostile/pirate/ranged/space"];
/** What a landing party that has been stopped is worth */
const WORTH = 5;

const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const DEADLY = ["/turf/open/chasm", "/turf/open/lava", "/turf/open/space", "/turf/open/water/deep"];
const footing = (T: Turf | null): T is Turf => !!T && T.isType("/turf/open") && !DEADLY.some((t) => T.isType(t)) && !/deep/.test(T.type);

/** Every tile within reach of a marker on foot, with the way back to it */
function ways(M: SurveyMarker, depth: number): Map<Turf, Turf> {
  const start = M.getTurf()!;
  const way = new Map<Turf, Turf>();
  let edge: Turf[] = [start];
  for (let d = 0; d < depth && edge.length; d++) {
    const out: Turf[] = [];
    for (const T of edge) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const N = world.turfAt(T.x + dx, T.y + dy, T.z);
        if (!footing(N) || N === start || way.has(N) || N.isBlocked()) continue;
        way.set(N, T);
        out.push(N);
      }
    }
    edge = out;
  }
  return way;
}

/** A party comes down for one marker */
export function startRaid(M: SurveyMarker, n: number): Raid | null {
  const holder = M.holder;
  if (!holder) return null;
  const way = ways(M, 22);
  const spots = [...way.keys()].filter((T) => cheb(T, M) >= 10);
  const T = pick(spots.length ? spots : [...way.keys()]);
  if (!T) return null;
  const pod = world.spawn<Structure>("/obj/structure/spent_pod", T, { name: "Snuffer launch", desc: "Black paint over somebody else's name. The hatch is open, and the engine is still ticking." });
  T.playSound("sound/vm/space/pod_impact.ogg", 90, false, 16);
  const party = Array.from({ length: n }, () => {
    const L = world.spawn<HostileAnimal>(pick(LANDERS), T);
    L.name = "Snuffer";
    return L;
  });
  const R: Raid = { M, holder, party, pod, way, alone: 0, until: world.time + STAY, leaving: false };
  raids.push(R);
  const s = sectorOfLevel(M.z);
  tellFaction(holder, `<b style='color:#ff6060'>Snuffers are down at ${e(M.place)}${s ? `, ${e(s.name)}` : ""}: ${n} of them, making for our flag.</b> If nobody stops them they will have it out of the ground in a minute or two.`, "sound/vm/space/marker_lost.ogg");
  info(`the Reach: ${n} Snuffers land at ${M.place} (${s?.id})`);
  return R;
}
const defended = (R: Raid) => {
  for (const L of world.mobsInView(R.M, 8)) if (L instanceof Living && !L.stat && factionOfMob(L) === R.holder) return true;
  for (const S of world.instancesOf(Sentry)) if (!S.destroyed && !S.wrecked && S.side === R.holder && S.z === R.M.z && cheb(S, R.M) <= 7) return true;
  return false;
};
function finish(R: Raid) {
  raids.splice(raids.indexOf(R), 1);
  // The launch goes when nobody is by to see it, and what is left of the party in it
  const away = () => {
    const seen = !R.pod.destroyed && world.mobsInView(R.pod, 9).some((M) => M.client);
    if (seen) return void R.pod.addTimer(away, 300);
    for (const L of R.party) if (!L.destroyed && !L.stat) L.qdel();
    if (!R.pod.destroyed) R.pod.qdel();
  };
  if (!R.pod.destroyed) R.pod.addTimer(away, 100);
}

/** Every two seconds */
export function tickRaids() {
  for (const R of [...raids]) {
    const alive = R.party.filter((L) => !L.destroyed && !L.stat);
    if (!alive.length) {
      if (R.M.holder === R.holder) {
        const s = sectorOfLevel(R.M.z);
        addInfluence(R.holder, WORTH, "battles", `Held ${R.M.place}${s ? `, ${s.name},` : ""} against the Snuffers.`);
        addCredits(R.holder, 200);
      }
      finish(R);
      continue;
    }
    if (R.M.holder !== R.holder || world.time >= R.until) {
      if (R.M.holder === R.holder) tellFaction(R.holder, `The Snuffers at ${e(R.M.place)} have thought better of it.`);
      finish(R);
      continue;
    }
    let there = false;
    for (const L of alive) {
      const T = L.getTurf();
      if (T && cheb(L, R.M) <= 2) there = true;
      // One with a fight on its hands sees to that first
      else if (T && !L.target) for (let i = 0; i < 3; i++) L.addTimer(() => {
        const to = !L.target && !L.stat ? R.way.get(L.getTurf()!) : null;
        if (to) L.stepTo(to);
      }, 1 + i * 6);
    }
    if (there && !defended(R)) R.alone += 2;
    if (R.alone >= DRAW) {
      R.M.visibleMessage(`<span class='danger'>The Snuffers haul the flag out of ${e(R.M.name)} and break the staff across a knee.</span>`);
      R.M.lose(null);
    }
  }
  const left = secondsLeft();
  if (left === null || world.time < next) return;
  next = world.time + rand(...GAP);
  if (settings.game.frontierMinutes - left / 60 < FIRST || raids.length >= 2) return;
  // Only a crew that has somebody to tell is raided; the more it leads by, the more it is worth raiding
  const held = allMarkers().filter((M) => M.holder && !raids.some((R) => R.M === M) && membersOf(M.holder).length);
  if (!held.length) return;
  const worth = (M: SurveyMarker) => 20 + standings[M.holder!].influence;
  let n = Math.random() * held.reduce((sum, M) => sum + worth(M), 0);
  const M = held.find((x) => (n -= worth(x)) <= 0) ?? held[0];
  startRaid(M, Math.min(5, 2 + Math.floor(membersOf(M.holder!).length / 3)));
}
export function startRaids() {
  raids.length = 0;
  next = world.time + 6000;
}
