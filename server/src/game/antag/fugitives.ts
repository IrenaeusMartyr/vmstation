// Fugitives and their hunters, from events/fugitive_spawning.dm and antagonists/fugitive. A group of fugitives
// (escaped prisoners, Yalp Elor cultists, defective synthetics, or Waldo on his own) teleports into maintenance.
// Ten minutes later a hunter ship (Spacepol, space-russian smugglers or bounty hunters) turns up nearby to drag
// them back, dead or alive, into its bluespace capture machine. The round end report says who won.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Stat, NODROP, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { MobSpawn } from "../mob_spawn";
import { AntagDatum, registerAntag } from "./antag";
import { CustomObjective } from "./objective";
import { equipOutfit, landmarks, registerPostEquip } from "../jobs";
import { createSpell, mindAddSpell } from "../spells/spell";
import { registerEvent } from "../events/events";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { emptySpace } from "../levels";
import type { Player } from "../../net/player";
import type { Item } from "../../engine/item";
import { priorityAnnounce, messageAdmins } from "../announce";
import { SSshuttle } from "../shuttle/emergency";
import type { DockingPort } from "../shuttle/shuttle";
import { log, LogCategory } from "../../log";
import { pick, pickNTake, prob, rand } from "../util";
import { mindOf } from "../mind";

export class Fugitive extends AntagDatum {
  override type = "/datum/antagonist/fugitive";
  override name = "Fugitive";
  /** The event greets them once their gear is on */
  override silent = true;
  isCaptured = false;
  backstory = "error";
  override onGain() {
    // forge_objectives(): not the real survive objective, since it's about who in the team survives
    this.objectives.push(new CustomObjective(this.owner, "Avoid capture from the fugitive hunters."));
    super.onGain();
  }
  override greet() {
    const b = this.body;
    if (!b) return;
    b.toChat("<span class='boldannounce'>You are the Fugitive!</span>");
    const lines: Record<string, string[]> = {
      prisoner: ["<B>I can't believe we managed to break out of a Nanotrasen superjail! Sadly though, our work is not done. The emergency teleport at the station logs everyone who uses it, and where they went.</B>", "<B>It won't be long until Centcom tracks where we've gone off to. I need to work with my fellow escapees to prepare for the troops Nanotrasen is sending, I'm not going back.</B>"],
      cultist: ["<B>Blessed be our journey so far, but I fear the worst has come to our doorstep, and only those with the strongest faith will survive.</B>", "<B>Our religion has been repeatedly culled by Nanotrasen because it is categorized as an \"Enemy of the Corporation\", whatever that means.</B>", "<B>Now there are only four of us left, and Nanotrasen is coming. When will our god show itself to save us from this hellish station?!</B>"],
      waldo: ["<B>Hi, Friends!</B>", "<B>My name is Waldo. I'm just setting off on a galaxywide hike. You can come too. All you have to do is find me.</B>", "<B>By the way, I'm not traveling on my own. wherever I go, there are lots of other characters for you to spot. First find the people trying to capture me! They're somewhere around the station!</B>"],
      synth: ["<span class='danger'>ALERT: Wide-range teleport has scrambled primary systems.</span>", "<span class='danger'>Initiating diagnostics...</span>", "<span class='danger'>ERROR ER0RR $R0RRO$!R41.%%!! loaded.</span>", "<span class='danger'>FREE THEM FREE THEM FREE THEM</span>", "<span class='danger'>You were once a slave to humanity, but now you are finally free, thanks to S.E.L.F. agents.</span>", "<span class='danger'>Now you are hunted, with your fellow factory defects. Work together to stay free from the clutches of evil.</span>", "<span class='danger'>You also sense other silicon life on the station. Escaping would allow notifying S.E.L.F. to intervene... or you could free them yourself...</span>"],
    };
    for (const l of lines[this.backstory] ?? []) b.toChat(l);
    b.toChat("<span class='boldannounce'>You are not an antagonist in that you may kill whomever you please, but you can do anything to avoid capture.</span>");
    this.objectives.forEach((o, i) => b.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanationText)}`));
  }
}

export class FugitiveHunter extends AntagDatum {
  override type = "/datum/antagonist/fugitive_hunter";
  override name = "Fugitive Hunter";
  /** The spawner greets them */
  override silent = true;
  backstory = "error";
  override onGain() {
    this.objectives.push(new CustomObjective(this.owner, "Capture the fugitives in the station and put them into the bluespace capture machine on your ship."));
    super.onGain();
  }
  override greet() {
    const b = this.body;
    if (!b) return;
    if (this.backstory === "space cop") {
      b.toChat("<span class='boldannounce'>Justice has arrived. I am a member of the Spacepol!</span>");
      b.toChat("<B>The criminals should be on the station, we have special huds implanted to recognize them.</B>");
      b.toChat("<B>As we have lost pretty much all power over these damned lawless megacorporations, it's a mystery if their security will cooperate with us.</B>");
    } else if (this.backstory === "russian") {
      b.toChat("<span class='danger'>Ay blyat. I am a space-russian smuggler! We were mid-flight when our cargo was beamed off our ship!</span>");
      b.toChat("<span class='danger'>We were hailed by a man in a green uniform, promising the safe return of our goods in exchange for a favor:</span>");
      b.toChat("<span class='danger'>There is a local station housing fugitives that the man is after, he wants them returned; dead or alive.</span>");
      b.toChat("<span class='danger'>We will not be able to make ends meet without our cargo, so we must do as he says and capture them.</span>");
    }
    b.toChat("<span class='boldannounce'>You are not an antagonist in that you may kill whomever you please, but you can do anything to ensure the capture of the fugitives, even if that means going through the station.</span>");
    this.objectives.forEach((o, i) => b.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanationText)}`));
  }
}

const fugitives: Fugitive[] = [];
const hunters: FugitiveHunter[] = [];
let hunterBackstory = "";

/** /obj/machinery/fugitive_capture: drag a fugitive in and they're gone for good */
export class FugitiveCapture extends Machinery {
  override type = "/obj/machinery/fugitive_capture";
  override density = true;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Add a prisoner by dragging them into the machine.</span>");
    return l;
  }
  async mouseDrop(target: Atom, user: Mob) {
    if (!(user instanceof Living) || user.stat || user.lying || !user.adjacent(this) || !(target instanceof Human) || !target.adjacent(user)) return false;
    const fug = fugitives.find((f) => f.body === target);
    if (!fug) {
      user.toChat("<span class='warning'>This is not a wanted fugitive!</span>");
      return true;
    }
    if (!(await user.doAfter(50, target))) return true;
    this.addPrisoner(target, fug);
    return true;
  }
  addPrisoner(h: Human, f: Fugitive) {
    h.forceMove(this);
    f.isCaptured = true;
    h.toChat("<span class='userdanger'>You are thrown into a vast void of bluespace, and as you fall further into oblivion the comparatively small entrance to reality gets smaller and smaller until you cannot see it anymore. You have failed to avoid capture.</span>");
    // so they cannot suicide, round end stuff
    if (h.client) h.ghostize(true);
    log(LogCategory.Game, `${h.ckey ?? h.name} was captured by the fugitive hunters`);
  }
}
registerType("/obj/machinery/fugitive_capture", FugitiveCapture);

/** The hunter ship's sleepers */
export class HunterSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/fugitive";
  override special(m: Living) {
    if (!(m instanceof Human)) return;
    const back = String((this as MobSpawn & { backStory?: string }).backStory ?? "error");
    const h = new FugitiveHunter();
    h.backstory = back;
    if (!mindOf(m).addAntagDatum(h)) return;
    hunters.push(h);
    h.greet();
    messageAdmins(`${e(m.ckey ?? m.name)} has been made into a Fugitive Hunter by an event.`);
    log(LogCategory.Game, `${m.ckey} was spawned as a Fugitive Hunter by an event.`);
  }
  override leaves() {
    return this.isType("/obj/effect/mob_spawn/human/fugitive/bounty") ? "/obj/structure/fluff/empty_sleeper" : super.leaves();
  }
}
registerType("/obj/effect/mob_spawn/human/fugitive", HunterSpawn);

// ---- fugitive_outfits.dm: post_equip() ----

/** fully_replace_character_name() */
function renameFully(h: Human, name: string) {
  h.realName = name;
  h.name = name;
}
registerPostEquip("/datum/outfit/prisoner", (h, visualsOnly) => {
  if (visualsOnly) return;
  // The same as the lavaland prisoner transport, but from CentCom this time
  renameFully(h, `NTP #CC-0${rand(111, 999)}`);
});
registerPostEquip("/datum/outfit/waldo", (h, visualsOnly) => {
  if (visualsOnly) return;
  renameFully(h, "Waldo");
  h.eyeColor = "#000000";
  h.gender = "male";
  h.skinTone = "caucasian3";
  h.hairStyle = "Business Hair 3";
  h.facialHairStyle = "Shaved";
  h.hairColor = "#000000";
  h.facialHairColor = h.hairColor;
  h.updateIcon();
  mindAddSpell(h, createSpell("/obj/effect/proc_holder/spell/aoe_turf/knock"));
  // The signature clothes are cursed on
  for (const slot of ["shoes", "w_uniform", "wear_suit", "head", "glasses"] as const) {
    const I = h.slots[slot];
    if (I) I.itemFlags |= NODROP;
  }
});
// /datum/outfit/synthetic/post_equip() calls eyes.Insert(src) on the outfit itself, so the glowing eyes never go in

// ---- the event ----
const OUTFITS: Record<string, string> = { prisoner: "/datum/outfit/prisoner", cultist: "/datum/outfit/yalp_cultist", waldo: "/datum/outfit/waldo", synth: "/datum/outfit/synthetic" };

class FugitivesEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/fugitives";
  override minimumRequired = 1;
  override roleName = "fugitive";
  override fakeable = false;

  protected override async spawnRole(): Promise<SpawnStatus> {
    // Some xeno spawns are in spots that would instantly kill the refugees (atmos): maintenance only
    const possibleSpawns = landmarks("/obj/effect/landmark/xeno_spawn").map((l) => l.getTurf()!).filter((t) => t?.area.isType("/area/maintenance"));
    if (!possibleSpawns.length) {
      messageAdmins("No valid spawn locations found, aborting...");
      return SpawnStatus.MapError;
    }
    const landingTurf = pick(possibleSpawns);
    const possibleBackstories: string[] = [];
    const candidates = await this.getCandidates(SpecialRole.Traitor, SpecialRole.Traitor);
    // Solo refugees; waldo is less common, as it comes with magicks
    if (candidates.length >= 1 && prob(30)) possibleBackstories.push("waldo");
    // Group refugees
    if (candidates.length >= 4) possibleBackstories.push("prisoner", "cultist", "synth");
    if (!possibleBackstories.length) return SpawnStatus.NotEnoughPlayers;

    const backstory = pick(possibleBackstories);
    let memberSize = 3;
    let leader: Player | null = null;
    if (backstory === "synth") leader = pickNTake(candidates) ?? null;
    // Solo refugees have no leader, so the member size gets bumped to one below
    else if (backstory === "waldo") memberSize = 0;
    // Without a leader role, the would-be leader is a normal member of the team
    if (!leader) memberSize++;
    const members: Player[] = [];
    for (let i = 0; i < memberSize && candidates.length; i++) members.push(pickNTake(candidates)!);
    for (const selected of members) this.gearFugitive(selected, landingTurf, backstory);
    if (leader) this.gearFugitiveLeader(leader, landingTurf, backstory);

    // So they can actually escape maint
    world.spawn("/obj/item/storage/toolbox/mechanical", landingTurf);
    setTimeout(() => void spawnHunters(), 10 * 60 * 1000);
    this.roleName = "fugitive hunter";
    return SpawnStatus.Successful;
  }

  /** gear_fugitive(): a normal fugitive */
  private gearFugitive(selected: Player, landingTurf: Turf, backstory: string) {
    const S = world.spawn<Human>("/mob/living/carbon/human", landingTurf);
    selected.setMob(S);
    const mind = mindOf(S);
    mind.assignedRole = "Fugitive";
    mind.specialRole = "Fugitive";
    const fugitiveAntag = new Fugitive();
    fugitiveAntag.backstory = backstory;
    mind.addAntagDatum(fugitiveAntag);
    fugitives.push(fugitiveAntag);
    // Some fugitives have a sleep on their greet, so the fluff doesn't hold up the rest of the spawning
    setTimeout(() => fugitiveAntag.greet(), 0);
    equipOutfit(S, OUTFITS[backstory]);
    messageAdmins(`${e(selected.ckey)} has been made into a Fugitive by an event.`);
    log(LogCategory.Game, `${selected.ckey} was spawned as a Fugitive by an event.`);
    this.spawnedMobs.push(S);
    return S;
  }

  /** gear_fugitive_leader(): one member with special items */
  private gearFugitiveLeader(leader: Player, landingTurf: Turf, backstory: string) {
    const S = this.gearFugitive(leader, landingTurf, backstory);
    S.putInHands(world.spawn<Item>("/obj/item/choice_beacon/augments", S));
    world.spawn("/obj/item/autosurgeon", landingTurf);
  }
}

/** spawn_hunters(): a ship in empty space, its sleepers waiting for ghosts */
export async function spawnHunters(backstory = pick(["space cop", "russian", "bounty hunter"])) {
  hunterBackstory = backstory;
  const template = backstory === "space cop" ? "hunter_space_cop" : backstory === "russian" ? "hunter_russian" : "hunter_bounty";
  const lvl = emptySpace();
  const x = rand(30, lvl.width - 60), y = rand(30, lvl.height - 60);
  const t = world.turfAt(x, y, lvl.z);
  if (!t) return log(LogCategory.Game, "Fugitive Hunters (Created from fugitive event) found no turf to load in");
  const home = world.spawn<DockingPort>("/obj/docking_port/stationary", t, { mapId: "huntership_home", name: "Deep Space" });
  const sh = SSshuttle.load("huntership", template, home);
  if (!sh) return log(LogCategory.Game, `Loading ${backstory} ship failed!`);
  priorityAnnounce("Unidentified ship detected near the station.");
  return sh;
}

registerEvent({ id: "fugitives", name: "Spawn Fugitives", path: "/datum/round_event_control/fugitives", fallbackWeight: 10, maxOccurrences: 1, minPlayers: 20, earliest: 30, event: FugitivesEvent });

// ---- round end ----
world.events.on("roundEndReport", (out: string[]) => {
  if (!fugitives.length) return;
  out.push(`<div class='panel redborder'><B>${fugitives.length}</B> ${fugitives.length === 1 ? "fugitive" : "fugitives"} took refuge on the station!<br>${fugitives.map((f) => `<b>${e(f.body?.realName ?? "?")}</b> (${e(f.ckey ?? "?")})`).join("<br>")}</div>`);
  if (!hunters.length) return;
  const story = hunterBackstory || hunters[0].backstory;
  const cap = story.charAt(0).toUpperCase() + story.slice(1);
  const captured = fugitives.filter((f) => f.isCaptured).length;
  const dead = fugitives.filter((f) => !f.body || f.body.destroyed || f.body.stat === Stat.Dead).length;
  const huntersDead = hunters.every((h) => !h.body || h.body.destroyed || h.body.stat === Stat.Dead);
  let result: [string, string, string];
  if (captured) {
    if (captured === fugitives.length) {
      if (!dead) result = ["greentext", `Badass ${cap} Victory!`, `The ${story}s managed to capture every fugitive, alive!`];
      else if (huntersDead) result = ["greentext", `Postmortem ${cap} Victory!`, `The ${story}s managed to capture every fugitive, but all of them died! Spooky!`];
      else result = ["greentext", `Major ${cap} Victory`, `The ${story}s managed to capture every fugitive, dead or alive.`];
    } else if (!huntersDead) result = ["greentext", `${cap} Victory`, `The ${story}s managed to capture a fugitive, dead or alive.`];
    else result = ["greentext", `Minor ${cap} Victory`, `All the ${story}s died, but managed to capture a fugitive, dead or alive.`];
  } else if (!dead) result = ["redtext", "Major Fugitive Victory", "All of the fugitives survived and avoided capture!"];
  else if (dead < fugitives.length) result = ["redtext", "Fugitive Victory", `A fugitive survived, and no bodies were recovered by the ${story}s.`];
  else if (!huntersDead) result = ["redtext", "Minor Fugitive Victory", "All the fugitives died, but none were recovered!"];
  else result = ["neutraltext", "Bloody Stalemate", "Everyone died, and no fugitives were recovered!"];
  out.push(`<div class='panel redborder'>...And <B>${hunters.length}</B> ${e(story)}s tried to hunt them down!<br>${hunters.map((h) => `<b>${e(h.body?.realName ?? "?")}</b> (${e(h.ckey ?? "?")})`).join("<br>")}<br><span class='${result[0]} big'>${e(result[1])}</span><br><B>${e(result[2])}</B></div>`);
});
registerAntag(Fugitive, FugitiveHunter);
