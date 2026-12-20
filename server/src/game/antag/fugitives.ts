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
import { AntagDatum, AntagTeam, allAntags, printPlayer, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { CustomObjective } from "./objective";
import { equipOutfit, landmarks, registerPostEquip, registerPreEquip } from "../jobs";
import { IdCard } from "../items/items";
import { getSpecies } from "../mobs/species";
import { stationName } from "../station_name";
import { notifyGhosts } from "../mobs/observer";
import { createSpell, mindAddSpell } from "../spells/spell";
import { registerEvent } from "../events/events";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { emptySpace } from "../levels";
import type { Player } from "../../net/player";
import type { Item } from "../../engine/item";
import { priorityAnnounce, messageAdmins, messageAdminsHtml } from "../announce";
import { SSshuttle } from "../shuttle/emergency";
import type { DockingPort } from "../shuttle/shuttle";
import { log, LogCategory } from "../../log";
import { capitalize, pick, pickNTake, prob, rand } from "../util";
import { mindOf } from "../mind";
import { Pinpointer } from "../items/gear";

/** The result of the hunt, worst for the hunters last */
export enum FugitiveResult {
  BadassHunter,
  PostmortemHunter,
  MajorHunter,
  HunterVictory,
  MinorHunter,
  Stalemate,
  MinorFugitive,
  FugitiveVictory,
  MajorFugitive,
}

/** Every fugitive datum with an owner */
function ownedFugitives(): Fugitive[] {
  return allAntags.filter((A): A is Fugitive => A instanceof Fugitive && !!A.owner);
}

/** /datum/team/fugitive */
export class FugitiveTeam extends AntagTeam {
  override type = "/datum/team/fugitive";

  /** Shows the number of fugitives, but not whether they won, in case there is no security */
  override roundendReport(): string {
    const fugitives = ownedFugitives();
    if (!fugitives.length) return "";
    const result = [`<div class='panel redborder'><B>${fugitives.length}</B> ${fugitives.length === 1 ? "fugitive" : "fugitives"} took refuge on ${e(stationName())}!`];
    for (const antag of fugitives) if (antag.owner) result.push(`<b>${printPlayer(antag.owner)}</b>`);
    // The original never closes the panel
    return result.join("<br>");
  }
}

export class Fugitive extends AntagDatum {
  override type = "/datum/antagonist/fugitive";
  override name = "Fugitive";
  override roundendCategory = "Fugitive";
  /** The event greets them */
  override silent = true;
  override preventRoundtypeConversion = false;
  fugitiveTeam: FugitiveTeam | null = null;
  isCaptured = false;
  backstory = "error";

  override applyInnateEffects(mobOverride: Mob | null = null): void {
    joinAntagHud(AntagHudKind.Fugitive, mobOverride ?? this.owner?.current ?? null, "fugitive");
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    leaveAntagHud(AntagHudKind.Fugitive, mobOverride ?? this.owner?.current ?? null);
  }

  override onGain() {
    // forge_objectives(): not the real survive objective, since it's about who in the team survives
    this.objectives.push(new CustomObjective(this.owner, "Avoid capture from the fugitive hunters."));
    super.onGain();
  }

  override greet(backstory = this.backstory) {
    const owner = this.owner;
    owner?.current?.toChat("<span class='boldannounce'>You are the Fugitive!</span>");
    this.backstory = backstory;
    const lines: Partial<Record<string, string[]>> = {
      prisoner: ["<B>I can't believe we managed to break out of a Nanotrasen superjail! Sadly though, our work is not done. The emergency teleport at the station logs everyone who uses it, and where they went.</B>", "<B>It won't be long until Centcom tracks where we've gone off to. I need to work with my fellow escapees to prepare for the troops Nanotrasen is sending, I'm not going back.</B>"],
      cultist: ["<B>Blessed be our journey so far, but I fear the worst has come to our doorstep, and only those with the strongest faith will survive.</B>", "<B>Our religion has been repeatedly culled by Nanotrasen because it is categorized as an \"Enemy of the Corporation\", whatever that means.</B>", "<B>Now there are only four of us left, and Nanotrasen is coming. When will our god show itself to save us from this hellish station?!</B>"],
      waldo: ["<B>Hi, Friends!</B>", "<B>My name is Waldo. I'm just setting off on a galaxywide hike. You can come too. All you have to do is find me.</B>", "<B>By the way, I'm not traveling on my own. wherever I go, there are lots of other characters for you to spot. First find the people trying to capture me! They're somewhere around the station!</B>"],
      // A departure: the original sends the synth's diagnostics to the datum itself, so nobody reads them
      synth: ["<span class='danger'>ALERT: Wide-range teleport has scrambled primary systems.</span>", "<span class='danger'>Initiating diagnostics...</span>", "<span class='danger'>ERROR ER0RR $R0RRO$!R41.%%!! loaded.</span>", "<span class='danger'>FREE THEM FREE THEM FREE THEM</span>", "<span class='danger'>You were once a slave to humanity, but now you are finally free, thanks to S.E.L.F. agents.</span>", "<span class='danger'>Now you are hunted, with your fellow factory defects. Work together to stay free from the clutches of evil.</span>", "<span class='danger'>You also sense other silicon life on the station. Escaping would allow notifying S.E.L.F. to intervene... or you could free them yourself...</span>"],
    };
    for (const l of lines[this.backstory] ?? []) owner?.current?.toChat(l);
    owner?.current?.toChat("<span class='boldannounce'>You are not an antagonist in that you may kill whomever you please, but you can do anything to avoid capture.</span>");
    owner?.announceObjectives();
  }

  /** create_team(): join the team any other fugitive has, or start one */
  override createTeam(newTeam: AntagTeam | null) {
    if (!newTeam) {
      for (const H of allAntags) {
        if (!(H instanceof Fugitive) || !H.owner) continue;
        if (H.fugitiveTeam) {
          this.fugitiveTeam = H.fugitiveTeam;
          return;
        }
      }
      this.fugitiveTeam = new FugitiveTeam();
      return;
    }
    if (newTeam instanceof FugitiveTeam) this.fugitiveTeam = newTeam;
  }

  override getTeam(): FugitiveTeam | null {
    return this.fugitiveTeam;
  }
}

/** /datum/team/fugitive_hunters */
export class FugitiveHunterTeam extends AntagTeam {
  override type = "/datum/team/fugitive_hunters";
  backstory = "error";

  /** update_objectives(): a blank objective, since the round end roster is what counts */
  updateObjectives() {
    const O = new CustomObjective(null);
    O.team = this;
    this.objectives = [O];
  }

  /** all_hunters_dead(): the original counts the hunters that are neither human nor dead */
  private allHuntersDead(): boolean {
    let deadBoys = 0;
    for (const hunterMind of this.members) {
      const current = hunterMind.current;
      if (!(current instanceof Human || current?.stat === Stat.Dead)) deadBoys++;
    }
    return deadBoys >= this.members.length;
  }

  /** get_result(): nothing when there were no fugitives */
  getResult(): FugitiveResult | null {
    // assemble_fugitive_results()
    const fugitivesCounted = ownedFugitives();
    const fugitivesCaptured = fugitivesCounted.filter((A) => A.isCaptured);
    const huntersDead = this.allHuntersDead();
    if (!fugitivesCounted.length) return null;
    if (fugitivesCaptured.length) {
      if (fugitivesCaptured.length === fugitivesCounted.length) {
        // "Every fugitive alive" tests the list of dead fugitives rather than its length, so it never holds
        if (huntersDead) return FugitiveResult.PostmortemHunter;
        return FugitiveResult.MajorHunter;
      }
      if (!huntersDead) return FugitiveResult.HunterVictory;
      return FugitiveResult.MinorHunter;
    }
    // The hunters lost. "Every fugitive survived" tests the list of dead fugitives rather than its length, and "any
    // fugitive lived" compares the two lists, so neither ever holds
    if (!huntersDead) return FugitiveResult.MinorFugitive;
    return FugitiveResult.Stalemate;
  }

  override roundendReport(): string {
    if (!this.members.length) return "";
    const story = this.backstory;
    const Story = capitalize(story);
    const result = [`<div class='panel redborder'>...And <B>${this.members.length}</B> ${e(story)}s tried to hunt them down!`];
    for (const M of this.members) result.push(`<b>${printPlayer(M)}</b>`);
    const outcome: Record<FugitiveResult, [string, string, string]> = {
      [FugitiveResult.BadassHunter]: ["greentext", `Badass ${Story} Victory!`, `The ${story}s managed to capture every fugitive, alive!`],
      [FugitiveResult.PostmortemHunter]: ["greentext", `Postmortem ${Story} Victory!`, `The ${story}s managed to capture every fugitive, but all of them died! Spooky!`],
      [FugitiveResult.MajorHunter]: ["greentext", `Major ${Story} Victory`, `The ${story}s managed to capture every fugitive, dead or alive.`],
      [FugitiveResult.HunterVictory]: ["greentext", `${Story} Victory`, `The ${story}s managed to capture a fugitive, dead or alive.`],
      [FugitiveResult.MinorHunter]: ["greentext", `Minor ${Story} Victory`, `All the ${story}s died, but managed to capture a fugitive, dead or alive.`],
      [FugitiveResult.Stalemate]: ["neutraltext", "Bloody Stalemate", "Everyone died, and no fugitives were recovered!"],
      [FugitiveResult.MinorFugitive]: ["redtext", "Minor Fugitive Victory", "All the fugitives died, but none were recovered!"],
      [FugitiveResult.FugitiveVictory]: ["redtext", "Fugitive Victory", `A fugitive survived, and no bodies were recovered by the ${story}s.`],
      [FugitiveResult.MajorFugitive]: ["redtext", "Major Fugitive Victory", "All of the fugitives survived and avoided capture!"],
    };
    const r = this.getResult();
    // No result: either bugged or no fugitives showed
    const [cls, title, text] = r === null ? ["neutraltext", "Prank Call!", `${Story}s were called, yet there were no fugitives...?`] : outcome[r];
    result.push(`<span class='${cls} big'>${e(title)}</span>`, `<B>${e(text)}</B>`, "</div>");
    return result.join("<br>");
  }
}

export class FugitiveHunter extends AntagDatum {
  override type = "/datum/antagonist/fugitive_hunter";
  override name = "Fugitive Hunter";
  override roundendCategory = "Fugitive";
  /** The spawner greets them */
  override silent = true;
  override preventRoundtypeConversion = false;
  hunterTeam: FugitiveHunterTeam | null = null;
  backstory = "error";

  override applyInnateEffects(mobOverride: Mob | null = null): void {
    joinAntagHud(AntagHudKind.Fugitive, mobOverride ?? this.owner?.current ?? null, "fugitive_hunter");
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    leaveAntagHud(AntagHudKind.Fugitive, mobOverride ?? this.owner?.current ?? null);
  }

  override onGain() {
    // forge_objectives(): not an actual objective, since it's about round end rosters
    this.objectives.push(new CustomObjective(this.owner, "Capture the fugitives in the station and put them into the bluespace capture machine on your ship."));
    super.onGain();
  }

  override greet() {
    const owner = this.owner;
    if (this.backstory === "space cop") {
      owner?.current?.toChat("<span class='boldannounce'>Justice has arrived. I am a member of the Spacepol!</span>");
      owner?.current?.toChat("<B>The criminals should be on the station, we have special huds implanted to recognize them.</B>");
      owner?.current?.toChat("<B>As we have lost pretty much all power over these damned lawless megacorporations, it's a mystery if their security will cooperate with us.</B>");
    }
    // A departure: the original sends the russians' story to the datum itself, so nobody reads it
    if (this.backstory === "russian") for (const l of ["<span class='danger'>Ay blyat. I am a space-russian smuggler! We were mid-flight when our cargo was beamed off our ship!</span>", "<span class='danger'>We were hailed by a man in a green uniform, promising the safe return of our goods in exchange for a favor:</span>", "<span class='danger'>There is a local station housing fugitives that the man is after, he wants them returned; dead or alive.</span>", "<span class='danger'>We will not be able to make ends meet without our cargo, so we must do as he says and capture them.</span>"]) owner?.current?.toChat(l);
    owner?.current?.toChat("<span class='boldannounce'>You are not an antagonist in that you may kill whomever you please, but you can do anything to ensure the capture of the fugitives, even if that means going through the station.</span>");
    owner?.announceObjectives();
  }

  /** create_team(): join the hunters any other hunter has, or start a team with this hunter's backstory */
  override createTeam(newTeam: AntagTeam | null) {
    if (!newTeam) {
      for (const H of allAntags) {
        if (!(H instanceof FugitiveHunter) || !H.owner) continue;
        if (H.hunterTeam) {
          this.hunterTeam = H.hunterTeam;
          return;
        }
      }
      this.hunterTeam = new FugitiveHunterTeam();
      this.hunterTeam.backstory = this.backstory;
      this.hunterTeam.updateObjectives();
      return;
    }
    if (newTeam instanceof FugitiveHunterTeam) this.hunterTeam = newTeam;
  }

  override getTeam(): FugitiveHunterTeam | null {
    return this.hunterTeam;
  }
}

/** /obj/machinery/fugitive_capture: drag a fugitive in and they're gone for good */
export class FugitiveCapture extends Machinery {
  override type = "/obj/machinery/fugitive_capture";
  override density = true;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Add a prisoner by dragging them into the machine.</span>");
    return l;
  }
  override async mouseDrop(target: Atom, user: Mob) {
    if (!(user instanceof Living) || user.stat || user.lying || !user.adjacent(this) || !(target instanceof Human) || !target.adjacent(user)) return false;
    // A mindless body stops the original here, before any message
    if (!target.mind) return true;
    const fug = target.mind.hasAntagDatum(Fugitive);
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
    // So they cannot suicide, for the round end
    if (h.client) h.ghostize(true);
  }
}
registerType("/obj/machinery/fugitive_capture", FugitiveCapture);

/** /obj/item/pinpointer/shuttle: points back to the hunters' own ship */
export class ShuttlePinpointer extends Pinpointer {
  override type = "/obj/item/pinpointer/shuttle";
  override scanForTarget() {
    const ship = SSshuttle.getShuttle("huntership");
    this.tracked = ship ? world.turfAt(ship.x, ship.y, ship.z) : null;
  }
}
registerType("/obj/item/pinpointer/shuttle", ShuttlePinpointer);

/** The hunter ship's sleepers */
export class HunterSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/fugitive";
  /** The hunters' backstory, which their greeting and their team's report use */
  backStory = "error";
  override initialize() {
    super.initialize();
    notifyGhosts("Hunters are waking up looking for refugees!", { source: this, action: "attack", ignoreKey: "fugitive" });
  }
  override special(m: Living) {
    const fughunter = new FugitiveHunter();
    fughunter.backstory = this.backStory;
    mindOf(m).addAntagDatum(fughunter);
    fughunter.greet();
    messageAdminsHtml(`${e(m.userkey ?? m.name)} has been made into a Fugitive Hunter by an event.`);
    log(LogCategory.Game, `${m.userkey} was spawned as a Fugitive Hunter by an event.`);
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

/** The hunters' ID cards name them and their trade */
function labelId(h: Human, assignment: string) {
  const W = h.slots.wear_id;
  if (!(W instanceof IdCard)) return;
  W.assignment = assignment;
  W.registeredName = h.realName;
  W.updateLabel();
}
registerPostEquip("/datum/outfit/spacepol", (h, visualsOnly) => {
  if (!visualsOnly) labelId(h, "Police Officer");
});
registerPreEquip("/datum/outfit/russiancorpse/hunter", (_h, v) => {
  if (prob(50)) v.head = "/obj/item/clothing/head/ushanka";
});
registerPostEquip("/datum/outfit/bountyarmor", (h, visualsOnly) => {
  if (!visualsOnly) labelId(h, "Bounty Hunter");
});
// The hook hunter's card is labelled by a post_equip() written for /datum/outfit/bountygrapple, which no hunter wears
registerPostEquip("/datum/outfit/bountysynth", (h, visualsOnly) => {
  if (visualsOnly) return;
  // set_species() disguises the synth as its old species, then assume_disguise() with the synth itself drops it
  h.setSpecies("synth");
  h.species = getSpecies("synth");
  h.updateIcon();
  labelId(h, "Bounty Hunter");
});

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
    this.addTimer(() => void spawnHunters(), 10 * 60 * 10);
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
    mind.addAntagDatum(fugitiveAntag);
    fugitiveAntag.greet(backstory);
    equipOutfit(S, OUTFITS[backstory]);
    messageAdminsHtml(`${e(selected.userkey)} has been made into a Fugitive by an event.`);
    log(LogCategory.Game, `${selected.userkey} was spawned as a Fugitive by an event.`);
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

registerAntag(Fugitive, FugitiveHunter);
