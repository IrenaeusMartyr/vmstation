// The antagonist events from modules/events: abductors, blob, lone operative (admin only), the fake nuclear
// explosion (badmin only) and the departmental uprising (admin only, wizard event). The ghost role events poll
// ghosts and drop the volunteers in.
import { stationName } from "../station_name";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { Human, randomName } from "../mobs/human";
import { AntagDatum } from "../antag/antag";
import { makeAbductorTeam } from "../antag/abductor";
import { blobEventSpawn } from "../antag/blob/index";
import { NukeOp, nukeState } from "../antag/nukeops";
import { giveUplink } from "../antag/traitor";
import { equipOutfit, landmarks, spawnPointFor } from "../jobs";
import { applyPrefsToHuman } from "../preferences";
import type { Player } from "../../net/player";
import { registerEvent } from "./events";
import { pollGhosts } from "../ghost_poll";
import { priorityAnnounce, messageAdmins } from "../announce";
import { playCinematic } from "../cinematic";
import { runTimedEvent } from "./round_event";
import { log, LogCategory } from "../../log";
import { pick, rand, shuffle } from "../util";

/** makeBody(): a fresh human for a ghost */
function makeBody(t: import("../../engine/turf").Turf) {
  const h = world.spawn<Human>("/mob/living/carbon/human", t);
  h.name = h.realName = randomName(h.gender ?? "male");
  return h;
}

// ---- abductors ----
/** makeBody(): a new human at a latejoin spot with the ghost's own character, played by them */
function makeBodyFor(p: Player): Human | null {
  const T = spawnPointFor("", true);
  if (!T) return null;
  const h = world.spawn<Human>("/mob/living/carbon/human", T);
  applyPrefsToHuman(h, p);
  const old = p.mob;
  p.setMob(h);
  if (old && old !== h && old.isType("/mob/dead")) old.qdel();
  return h;
}
/** /datum/round_event/ghost_role/abductor: two volunteers become a new team, while ships last */
registerEvent({ id: "abductor", name: "Abductors", path: "/datum/round_event_control/abductor", fallbackWeight: 10, maxOccurrences: 1, minPlayers: 20, run: () => void (async () => {
  const candidates = (await pollGhosts("Do you want to play as an abductor?", 30)).filter((p) => !p.roleBans.has("abductor"));
  // minimum_required = 2
  if (candidates.length < 2) return;
  const pa = candidates.splice(Math.floor(Math.random() * candidates.length), 1)[0];
  const ps = candidates.splice(Math.floor(Math.random() * candidates.length), 1)[0];
  const agent = makeBodyFor(pa);
  const scientist = makeBodyFor(ps);
  if (!agent || !scientist) return;
  if (!makeAbductorTeam(agent, scientist)) messageAdmins("Abductor event failed: no free abductor ship (MAP_ERROR).");
})() });

// ---- blob ----
// /datum/round_event/ghost_role/blob: announceWhen = -1, so it only announces when faked; the real blob's core makes
// its own outbreak announcement three minutes after it is placed
registerEvent({ id: "blob", name: "Blob", path: "/datum/round_event_control/blob", fallbackWeight: 10, maxOccurrences: 1, minPlayers: 20, run: () => void (async () => {
  if (!landmarks("/obj/effect/landmark/blobstart").length) return;
  const candidates = (await pollGhosts("Do you want to play as a blob overmind?", 30)).filter((p) => !p.roleBans.has("blob"));
  if (!candidates.length) return;
  blobEventSpawn(pick(candidates));
})() });

// ---- lone operative ----
/** /datum/antagonist/nukeop/lone: one operative with the full kit and the station self-destruct's code */
class LoneOperative extends NukeOp {
  override name = "Lone Operative";
}
registerEvent({ id: "operative", name: "Lone Operative", path: "/datum/round_event_control/operative", fallbackWeight: 0, maxOccurrences: 1, run: () => void (async () => {
  const candidates = await pollGhosts("Do you want to play as a lone operative?", 30);
  if (!candidates.length) return;
  const spots = landmarks("/obj/effect/landmark/carpspawn").map((l) => l.getTurf()!).filter(Boolean);
  if (!spots.length) return;
  const p = pick(candidates);
  const h = makeBody(pick(spots));
  p.setMob(h);
  equipOutfit(h, "/datum/outfit/syndicate/full");
  // assign_nuke(): the station's self-destruct takes the code they memorised
  if (!nukeState.code) nukeState.code = String(rand(10000, 99999));
  const op = new LoneOperative(h);
  op.leader = true;
  op.onGain();
  op.greet();
  // /datum/outfit/syndicate/full: 25 telecrystals in the radio
  const radio = h.slots.ears ?? h.getActiveHeld();
  if (radio) {
    const u = giveUplink(radio, h, 25, true);
    h.toChat(`<span class='notice'>Your uplink is in your ${e(radio.name)}: use it in hand and type the code <b>${e(u.code)}</b> as its frequency... or just use the Uplink button.</span>`);
  }
  messageAdmins(`${e(p.ckey)} has been made into lone operative by an event.`);
  log(LogCategory.Game, `${p.ckey} was spawned as a lone operative by an event.`);
})() });

// ---- the fake nuclear explosion ----
registerEvent({ id: "wiz_fake_explosion", name: "Fake Nuclear Explosion", path: "/datum/round_event_control/wizard/fake_explosion", fallbackWeight: 0, maxOccurrences: 1, wizard: true, run: () => {
  for (const p of world.players) p.sendSound({ file: "sound/machines/alarm", volume: 100 });
  setTimeout(() => void playCinematic("fake", "world"), 10_000);
} });

// ---- departmental uprising ----
const UPRISINGS: Record<string, { jobs: string[]; names: string[] }> = {
  // God help you
  grey: { jobs: ["Assistant"], names: ["Assa", "Mainte", "Tunnel", "Gris", "Grey", "Liath", "Grigio", "Ass", "Assi"] },
  white: { jobs: ["Chief Medical Officer", "Medical Doctor", "Chemist", "Geneticist", "Virologist"], names: ["Mede", "Healtha", "Recova", "Chemi", "Geneti", "Viro", "Psych"] },
  yellow: { jobs: ["Chief Engineer", "Station Engineer", "Atmospheric Technician"], names: ["Atomo", "Engino", "Power", "Teleco"] },
  purple: { jobs: ["Research Director", "Scientist", "Roboticist"], names: ["Sci", "Griffa", "Explosi", "Mecha", "Xeno"] },
  brown: { jobs: ["Quartermaster", "Cargo Technician", "Shaft Miner"], names: ["Cargo", "Guna", "Suppli", "Mule", "Crate", "Ore", "Mini", "Shaf"] },
  // the few, the proud, the technically aligned
  whatevercolorrepresentstheservicepeople: { jobs: ["Bartender", "Cook", "Botanist", "Clown", "Mime", "Janitor", "Chaplain"], names: ["Honka", "Boozo", "Fatu", "Danka", "Mimi", "Libra", "Jani", "Religi"] },
};
const NATION_SUFFIXES = ["stan", "topia", "land", "nia", "ca", "tova", "dor", "ador", "tia", "sia", "ano", "tica", "tide", "cis", "marea", "co", "taoide", "slavia", "stotzka"];
export class Separatist extends AntagDatum {
  override id = "separatist";
  override name = "Separatists";
  nation = "Nation";
  override greet() {
    this.body?.toChat(`<B>You are a separatist! ${e(this.nation)} forever! Protect the sovereignty of your newfound land with your comrades in arms!</B>`);
    this.greeted = true;
  }
}
registerEvent({ id: "wiz_deprevolt", name: "Departmental Uprising", path: "/datum/round_event_control/wizard/deprevolt", fallbackWeight: 0, maxOccurrences: 1, wizard: true, run: () => {
  const tide = UPRISINGS[pick(Object.keys(UPRISINGS))];
  const nation = pick(tide.names) + pick(NATION_SUFFIXES);
  const citizens: Human[] = [];
  for (const m of world.mobs) {
    if (!(m instanceof Human) || !m.ckey || !m.job || m.antags.size || m.stat === Stat.Dead || !tide.jobs.includes(m.job)) continue;
    const s = new Separatist(m);
    s.nation = nation;
    s.onGain();
    s.greet();
    citizens.push(m);
    log(LogCategory.Attack, `${m.ckey} was made into a separatist, long live ${nation}!`);
  }
  if (citizens.length) messageAdmins(`The nation of ${e(nation)} has been formed. Affected jobs are ${e(tide.jobs.join(","))}`);
} });

// ---- portal storms ----
/** get_random_station_turf(): a random floor tile in a station area */
function randomStationTurf() {
  const lvl = world.level(world.stationZ);
  if (!lvl) return null;
  for (let i = 0; i < 200; i++) {
    const t = lvl.turfs[Math.floor(Math.random() * lvl.turfs.length)];
    if (t && !t.density && t.isType("/turf/open/floor") && t.area.requiresPower) return t;
  }
  return null;
}
/** spawn_effects(): a green energy ball flickers over the spot, with a crack of lightning */
function stormEffect(t: import("../../engine/turf").Turf | null) {
  if (!t) return log(LogCategory.Game, "Portal Storm failed to spawn effect due to an invalid location.");
  world.fx({ kind: "flick", icon: "icons/obj/tesla_engine/energy_ball", state: "energy_ball_fast", x: t.x, y: t.y, duration: 1500, color: "#00FF00" } as never, t);
  t.playSound("sound/magic/lightningbolt.ogg", rand(80, 100), true);
}
function portalStorm(bosses: Record<string, number>, hostiles: Record<string, number>) {
  const numBosses = Object.values(bosses).reduce((a, b) => a + b, 0);
  const numHostiles = Object.values(hostiles).reduce((a, b) => a + b, 0);
  const bossSpawn = Array.from({ length: numBosses }, randomStationTurf);
  const hostileSpawn = Array.from({ length: numHostiles }, randomStationTurf);
  const bossLeft = { ...bosses }, hostileLeft = { ...hostiles };
  const startWhen = 7;
  let nextBoss = startWhen + Math.ceil((2 * numHostiles) / Math.max(1, numBosses));
  const spawnMob = (table: Record<string, number>, spots: (import("../../engine/turf").Turf | null)[]) => {
    const types = Object.keys(table).filter((k) => table[k] > 0);
    if (!types.length) return;
    const type = pick(types);
    table[type]--;
    const t = spots.splice(Math.floor(Math.random() * spots.length), 1)[0];
    if (!t) return;
    world.spawn(type, t);
    stormEffect(t);
  };
  let endWhen = 999;
  const ev = {
    startWhen,
    announceWhen: 1,
    get endWhen() {
      return endWhen;
    },
    announce: () => {
      for (const p of world.players) p.sendSound({ file: "sound/magic/lightning_chargeup", volume: 100 });
      setTimeout(() => priorityAnnounce(`Massive bluespace anomaly detected en route to ${stationName()}. Brace for impact.`), 8000);
      setTimeout(() => {
        for (const p of world.players) p.sendSound({ file: "sound/magic/lightningbolt", volume: 100 });
      }, 10000);
    },
    tick: (activeFor: number) => {
      stormEffect(randomStationTurf());
      if (activeFor % 2 === 0) spawnMob(hostileLeft, hostileSpawn);
      if (numBosses && activeFor === nextBoss) {
        nextBoss += Math.ceil(numHostiles / numBosses);
        spawnMob(bossLeft, bossSpawn);
      }
      // time_to_end()
      const hostilesLeft = Object.values(hostileLeft).some((n) => n > 0), bossesLeft = Object.values(bossLeft).some((n) => n > 0);
      if (!hostilesLeft && !bossesLeft) endWhen = activeFor;
      if (!numHostiles && numBosses) endWhen = activeFor;
    },
  };
  runTimedEvent(ev);
}
registerEvent({ id: "portal_storm_syndicate", name: "Portal Storm: Syndicate Shocktroops", path: "/datum/round_event_control/portal_storm_syndicate", fallbackWeight: 2, minPlayers: 15, earliest: 30, run: () => portalStorm(
  { "/mob/living/simple_animal/hostile/syndicate/melee/space/stormtrooper": 2 },
  { "/mob/living/simple_animal/hostile/syndicate/melee/space": 8, "/mob/living/simple_animal/hostile/syndicate/ranged/space": 2 },
) });
registerEvent({ id: "portal_storm_narsie", name: "Portal Storm: Constructs", path: "/datum/round_event_control/portal_storm_narsie", fallbackWeight: 0, maxOccurrences: 0, run: () => portalStorm(
  { "/mob/living/simple_animal/hostile/construct/builder": 6 },
  { "/mob/living/simple_animal/hostile/construct/armored/hostile": 8, "/mob/living/simple_animal/hostile/construct/wraith/hostile": 6 },
) });
