// What goes wrong aboard (a departure, docs/2026-12-21-frontier.md): the station game's random events, and the things that
// come out of the vents in them, happening to one ship at a time. Every flagship with people awake in her has a quarter of
// an hour's peace to begin with, and then something every ten or so. What it can be goes by how many there are to deal
// with it: vermin and bad vents for one, a lifesign in the ducting for four, and for the worst of it somebody who is dead
// has to want to be it. Nothing comes while she is in a fight. Each event is the original's own, on a stage (events/stage.ts).
import { escapeHtml as e } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Area } from "../../engine/area";
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";
import { blobHooks } from "../antag/blob/overmind";
import { SSevents } from "../events/events";
import { onStage, type Stage } from "../events/stage";
import { prompts } from "../input";
import { isStationLevel } from "../levels";
import { Observer } from "../mobs/observer";
import { AI } from "../mobs/silicon";
import { rand } from "../util";
import { FACTIONS } from "./factions";
import { addInfluence, tellReach } from "./influence";
import { hasStation, isFrontier } from "./mode";
import { aboard, note, stateAboard, states, tellShip, type ShipState } from "./systems";

/** Minutes of peace to begin with, and deciseconds between one thing and the next */
const FIRST: [number, number] = [10, 16];
const GAP: [number, number] = [5400, 9000];
/** How long after a hit she counts as fighting */
const FIGHT = 1800;

/** The old station, for events that are the station's: what isn't on it isn't in them */
export const STATION: Stage = { id: "station", name: "", has: (A) => { const T = A.getTurf(); return !!T && isStationLevel(T.z); }, floors: () => null, areas: () => null, announce: null };

const stages = new Map<string, Stage>();
export function stageOf(st: ShipState): Stage {
  let S = stages.get(st.spec.id);
  if (!S) {
    const id = st.spec.id;
    const ship = () => states.get(id)!;
    S = {
      id, name: st.spec.name,
      has: (A) => stateAboard(A)?.spec.id === id,
      floors: () => ship().S.shuttle.turfs().filter((T: Turf) => T.isType("/turf/open/floor") && !T.type.includes("airless") && !T.isBlocked()),
      areas: () => [...new Set<Area>(ship().S.shuttle.turfs().filter((T: Turf) => T.isType("/turf/open/floor") && !T.type.includes("airless")).map((T: Turf) => T.area))],
      announce: (text, title, sound) => {
        // Written for a station by somebody who has never seen a ship
        const said = text.replace(/\bstation-wide\b/gi, "shipwide").replace(/\bstation\b/g, "ship").replace(/\bStation\b/g, "Ship").replace(/Central Command/g, FACTIONS[ship().faction].name);
        tellShip(ship(), `${title ? `<b>${e(title)}.</b> ` : ""}${e(said)}`, sound);
        note(ship(), title || said.slice(0, 80), true);
      },
    };
    stages.set(id, S);
  }
  return S;
}

interface Trouble {
  id: string;
  weight: number;
  /** People awake aboard */
  crew: number;
  /** Needs a volunteer among the dead */
  ghosts?: number;
  /** Needs a mind aboard for it to happen to */
  mind?: boolean;
  /** Minutes into the round */
  from?: number;
  /** No more than one of it to a round */
  once?: boolean;
}
const t = (id: string, weight: number, crew = 1, more: Partial<Trouble> = {}): Trouble => ({ id, weight, crew, ...more });
export const TROUBLES: readonly Trouble[] = [
  // For one, or two
  t("mice_migration", 12), t("vent_clog", 10), t("vent_clog_beer", 5), t("electrical_storm", 10), t("camera_failure", 6, 1, { mind: true }), t("sentience", 8, 1, { ghosts: 1 }),
  t("falsealarm", 6), t("brand_intelligence", 5, 2), t("fake_virus", 5, 2), t("grid_check", 8, 2), t("spontaneous_appendicitis", 6, 2), t("mass_hallucination", 5, 2), t("vent_clog_plasma_decon", 3, 2),
  // For a few
  t("grey_tide", 6, 3), t("spacevine", 8, 3), t("spider_infestation", 5, 3, { from: 20 }), t("ion_storm", 8, 3, { mind: true }), t("anomaly", 6, 3), t("anomaly_flux", 6, 3), t("anomaly_bluespace", 5, 3),
  t("anomaly_grav", 6, 3), t("anomaly_pyro", 6, 3), t("brain_trauma", 5, 3), t("disease_outbreak", 5, 3, { from: 20 }), t("heart_attack", 4, 3), t("wormholes", 3, 3),
  t("vent_clog_threatening", 4, 3), t("portal_storm_syndicate", 3, 4, { from: 30, once: true }), t("portal_storm_narsie", 2, 4, { from: 30, once: true }), t("anomaly_vortex", 3, 4, { from: 30 }),
  t("vent_clog_catastrophic", 2, 4, { from: 30 }), t("obsessed", 5, 4, { once: true }),
  // Stowaways
  t("morph", 8, 3, { ghosts: 1, from: 15, once: true }), t("nightmare", 8, 3, { ghosts: 1, from: 15, once: true }), t("revenant", 7, 3, { ghosts: 1, from: 20, once: true }),
  t("sentient_disease", 6, 4, { ghosts: 1, from: 20, once: true }), t("spawn_swarmer", 6, 4, { ghosts: 1, from: 25, once: true }), t("devil", 5, 4, { ghosts: 1, from: 15, once: true }),
  t("alien_infestation", 6, 5, { ghosts: 1, from: 30, once: true }), t("slaughter", 3, 5, { ghosts: 1, from: 40, once: true }), t("ninja", 5, 5, { ghosts: 1, from: 30, once: true }),
  t("blob", 4, 6, { ghosts: 1, from: 40, once: true }), t("abductor", 5, 5, { ghosts: 2, from: 25, once: true }), t("space_dragon", 3, 6, { ghosts: 1, from: 60, once: true }),
];

/** Who is awake aboard to have it happen to */
const awake = (st: ShipState) => aboard(st).filter((M) => M.client && M.stat === Stat.Conscious && !M.isType("/mob/dead"));
const ghosts = () => [...world.players].filter((p) => p.connected && !p.inLobby && p.mob instanceof Observer).length;
let next = new Map<string, number>();
let had = new Set<string>();
let started = 0;
export function clearAboard() {
  next = new Map();
  had = new Set();
  started = world.time;
}

/** What could happen to her now */
export function troubles(st: ShipState): Trouble[] {
  const n = awake(st).length, dead = ghosts(), minutes = (world.time - started) / 600;
  const mind = [...world.instancesOf(AI)].some((A) => A.stat !== Stat.Dead && stateAboard(A) === st);
  return TROUBLES.filter((T) => n >= T.crew && dead >= (T.ghosts ?? 0) && minutes >= (T.from ?? 0) && (!T.mind || mind) && !(T.once && had.has(T.id)));
}
/** One of the original's events, aboard her */
export function befall(st: ShipState, id: string): boolean {
  log(LogCategory.Game, `frontier: ${id} aboard ${st.spec.name}`);
  had.add(id);
  return onStage(stageOf(st), () => SSevents.trigger(id));
}

export function tickAboard() {
  if (!settings.game.frontierTrouble) return;
  for (const st of states.values()) {
    if (!st.spec.flagship) continue;
    const at = next.get(st.spec.id);
    if (at === undefined) {
      next.set(st.spec.id, started + rand(FIRST[0] * 600, FIRST[1] * 600));
      continue;
    }
    if (world.time < at) continue;
    // One thing at a time
    if (!awake(st).length || st.crippled || world.time - (st.loudUntil || -FIGHT) < FIGHT || st.hazard) {
      next.set(st.spec.id, world.time + 600);
      continue;
    }
    next.set(st.spec.id, world.time + rand(GAP[0], GAP[1]));
    const can = troubles(st);
    let r = Math.random() * can.reduce((n, T) => n + T.weight, 0);
    const T = can.find((X) => (r -= X.weight) <= 0);
    if (T) befall(st, T.id);
  }
}

/** Where an admin wants the event they are forcing: null for nowhere after all */
export async function pickStage(admin: Player): Promise<Stage | null> {
  const places = new Map<string, Stage>();
  if (hasStation()) places.set("The old station", STATION);
  for (const st of states.values()) places.set(st.spec.name, stageOf(st));
  if (!admin.mob) return STATION;
  const choice = await prompts.choose(admin.mob, "Where is it to happen?", [...places.keys()], { title: "Trigger Event", message: "Where is it to happen?" });
  return choice ? (places.get(choice) ?? null) : null;
}

if (isFrontier()) {
  blobHooks.consumed = (by, home) => {
    const st = states.get(home.id);
    if (!st) return;
    st.shieldsUp = false;
    note(st, "Nobody is answering. The walls are.", true);
    addInfluence(st.faction, -40, "battles");
    tellReach("Word on the open channel", `<b style='color:${FACTIONS[st.faction].color}'>${e(st.spec.name)}</b> has stopped answering. Somebody went alongside to look, and says that she is <b>full</b>. ${e(by.realName)} has the bridge.`, "sound/vm/space/marker_lost.ogg");
  };
}
