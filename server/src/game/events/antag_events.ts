// The antagonist events from modules/events: abductors, blob, lone operative (admin only), the fake nuclear
// explosion (badmin only) and the departmental uprising (admin only, wizard event). The ghost role events poll
// ghosts and drop the volunteers in.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { Human, randomName } from "../mobs/human";
import { AntagDatum } from "../antag/antag";
import { makeAbductorTeam } from "../antag/abductor";
import { Overmind } from "../antag/blob";
import { NukeOp, nukeState } from "../antag/nukeops";
import { giveUplink } from "../antag/traitor";
import { equipOutfit, landmarks } from "../jobs";
import { registerEvent } from "./events";
import { pollGhosts } from "../ghost_poll";
import { priorityAnnounce, messageAdmins } from "../announce";
import { playCinematic } from "../cinematic";
import { log, LogCategory } from "../../log";
import { pick, rand, shuffle } from "../util";

/** makeBody(): a fresh human for a ghost */
function makeBody(t: import("../../engine/turf").Turf) {
  const h = world.spawn<Human>("/mob/living/carbon/human", t);
  h.name = h.realName = randomName(h.gender ?? "male");
  return h;
}

// ---- abductors ----
registerEvent({ id: "abductor", name: "Abductors", path: "/datum/round_event_control/abductor", fallbackWeight: 10, maxOccurrences: 1, minPlayers: 20, run: () => void (async () => {
  const candidates = shuffle(await pollGhosts("Do you want to play as an abductor?", 30));
  if (candidates.length < 2) return;
  const spot = world.levelsWithTrait("centcom")[0];
  const t = spot ? world.turfAt(Math.round(spot.width / 2), Math.round(spot.height / 2), spot.z) : null;
  if (!t) return;
  const [pa, ps] = candidates;
  const agent = makeBody(t), scientist = makeBody(t);
  pa.setMob(agent);
  ps.setMob(scientist);
  const team = makeAbductorTeam(agent, scientist);
  if (!team) {
    // ABDUCTOR_MAX_TEAMS: no ship left for another team
    messageAdmins("Abductor event failed: no free abductor ship.");
    return;
  }
  log(LogCategory.Game, `${ps.ckey} has been selected as abductor scientist, ${pa.ckey} as abductor agent (event).`);
})() });

// ---- blob ----
registerEvent({ id: "blob", name: "Blob", path: "/datum/round_event_control/blob", fallbackWeight: 10, maxOccurrences: 1, minPlayers: 20, run: () => void (async () => {
  const starts = landmarks("/obj/effect/landmark/blobstart");
  if (!starts.length) return;
  const candidates = await pollGhosts("Do you want to play as a blob overmind?", 30);
  if (!candidates.length) return;
  const p = pick(candidates);
  const t = pick(starts).getTurf()!;
  // become_overmind()
  const o = world.spawn<Overmind>("/mob/camera/blob", t);
  o.name = o.realName = `Blob Overmind (${rand(1, 999)})`;
  p.setMob(o);
  o.spawnTile(t, "core");
  o.toChat("<span class='big bold' style='color:#80a020'>You are the Blob!</span><br>Click tiles next to your blob to expand (4 resources). Use the buttons to build strong blobs, nodes, factories and resource blobs. Protect your core!");
  messageAdmins(`${e(p.ckey)} has been made into a blob overmind by an event.`);
  log(LogCategory.Game, `${p.ckey} was spawned as a blob overmind by an event.`);
  // announceWhen = -1: the event announces itself only through the blob's own outbreak alert
  setTimeout(() => priorityAnnounce("Confirmed outbreak of level 5 biohazard aboard the station. All personnel must contain the outbreak.", "Biohazard Alert", "sound/ai/outbreak5"), 5 * 60 * 1000);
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
