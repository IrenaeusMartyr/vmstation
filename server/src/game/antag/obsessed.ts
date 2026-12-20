// The Obsessed, ported from modules/antagonists/creep/creep.dm, datums/brain_damage/creepy_trauma.dm and
// modules/events/creep_awakening.dm. A brain trauma makes someone fixate on a crewmember: the voices want them
// stalked, photographed, hugged, their heirloom stolen or a coworker killed, and in the end the obsession dead.
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Photo } from "../items/camera";
import { familyHeirloomOf, HEIRLOOM_OWNERS } from "../quirks";
import { addMoodEvent, moodOf, SANITY_GREAT } from "../mood";
import { registerEvent } from "../events/events";
import { RoundEvent } from "../events/round_event";
import { getOrganByType } from "../medical/organs";
import { BrainTrauma, registerTrauma, gainTrauma, type SpeechArgs } from "../medical/traumas";
import { CIVILIAN_POSITIONS, ENGINEERING_POSITIONS, JOBS, MEDICAL_POSITIONS, NONHUMAN_POSITIONS, SCIENCE_POSITIONS, SECURITY_POSITIONS, SUPPLY_POSITIONS } from "../jobs";
import type { Mind } from "../mind";
import { AntagDatum, printObjectives, printPlayer, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { AssassinateObjective, getAllContents, Objective, StealObjective } from "./objective";
import { SpecialRole } from "./roles";
import { log, LogCategory } from "../../log";
import { pick, rand, shuffle, displayTimeText } from "../util";

const e = escapeHtml;
const OBSESSED_TRAUMA = "/datum/brain_trauma/special/obsessed";
/** How far the obsession can be and still count as near */
const OBSESSION_VIEW_RANGE = 7;
/** Three minutes away and the voices get angry */
const TIME_AWAY_SEVERE = 180000;
/** How long each Life() tick counts for */
const LIFE_TICK = 2000;

/** The objectives the voices choose three from */
enum ObsessionTask {
  SpendTime = "spendtime",
  Polaroid = "polaroid",
  Hug = "hug",
  Heirloom = "heirloom",
  Jealous = "jealous",
}

/** The obsessed antag datum of a mind, if it has one */
function creeperOf(mind: Mind | null): ObsessedAntag | null {
  return mind?.hasAntagDatum(ObsessedAntag) ?? null;
}

// ---- the objectives ----

/** /datum/objective/assassinate/obsessed: just a creepy version of assassinate */
class ObsessedAssassinateObjective extends AssassinateObjective {
  override updateExplanationText(): void {
    super.updateExplanationText();
    if (this.target?.current) this.explanationText = `Murder ${this.target.name}, the ${!this.targetRoleType ? this.target.assignedRole : this.target.specialRole}.`;
    else {
      log(LogCategory.Admin, `WARNING! ${this.owner?.userkey} obsessed objectives forged without an obsession!`);
      this.explanationText = "Free Objective";
    }
  }
}

/** The department a job belongs to; the later lists win, as in the original's chain of ifs */
function departmentOf(role: string | null, previous: string | null = null): string | null {
  let department = previous;
  if (!role) return department;
  if (SECURITY_POSITIONS.includes(role)) department = "security";
  if (ENGINEERING_POSITIONS.includes(role)) department = "engineering";
  if (MEDICAL_POSITIONS.includes(role)) department = "medical";
  if (SCIENCE_POSITIONS.includes(role)) department = "science";
  if (SUPPLY_POSITIONS.includes(role)) department = "supply";
  if (CIVILIAN_POSITIONS.includes(role)) department = "civilian";
  return department;
}

/** /datum/objective/assassinate/jealous: the target becomes someone in the obsession's department */
class JealousObjective extends AssassinateObjective {
  /** The obsession the coworker was picked from */
  old: Mind | null = null;

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.old = this.target ? this.findCoworker(this.target) : null;
    if (this.target?.current && this.old) this.explanationText = `Murder ${this.target.name}, ${this.old.name}'s coworker.`;
    else this.explanationText = "Free Objective";
  }

  /** find_coworker(): null means a free objective */
  private findCoworker(oldmind: Mind): Mind | null {
    if (!oldmind.assignedRole) return null;
    const viableCoworkers: Mind[] = [];
    const allCoworkers: Mind[] = [];
    // Command and silicons are left out: the heads have their own departments, and borgs can't be obsessions
    const chosenDepartment = departmentOf(oldmind.assignedRole);
    // As in the original, a job in no department keeps the previous person's
    let theirChosenDepartment: string | null = null;
    for (const H of world.instancesOf(Human)) {
      if (H.stat === Stat.Dead || !H.mind) continue;
      // The jealousy target has to have a job, and not be the obsession or obsessed
      if (!JOBS.has(H.mind.assignedRole ?? "") || H === oldmind.current || H.mind.hasAntagDatum(ObsessedAntag)) continue;
      allCoworkers.push(H.mind);
      theirChosenDepartment = departmentOf(H.mind.assignedRole, theirChosenDepartment);
      if (theirChosenDepartment !== chosenDepartment) continue;
      viableCoworkers.push(H.mind);
    }
    // Someone in the same department, or else anyone who works on the station
    if (viableCoworkers.length) this.target = pick(viableCoworkers);
    else if (allCoworkers.length) this.target = pick(allCoworkers);
    return oldmind;
  }
}

/** /datum/objective/spendtime: time near the obsession, counted down by the trauma */
export class SpendTimeObjective extends Objective {
  override name = "spendtime";
  /** Milliseconds still to spend */
  timer = 180000;
  private rolled = false;

  override updateExplanationText(): void {
    // Admins can set their own
    if (!this.rolled) {
      this.rolled = true;
      this.timer += pick([-60000, 0]);
    }
    const creeper = creeperOf(this.owner);
    if (this.target?.current && creeper?.trauma) {
      creeper.trauma.attachedObsessedObj = this;
      this.explanationText = `Spend ${displayTimeText(this.timer)} around ${this.target.name} while they're alive.`;
    } else this.explanationText = "Free Objective";
  }

  override checkCompletion(): boolean {
    return this.timer <= 0 || this.explanationText === "Free Objective";
  }
}

/** /datum/objective/hug */
class HugObjective extends Objective {
  override name = "hugs";
  hugsNeeded = 0;

  override updateExplanationText(): void {
    super.updateExplanationText();
    if (!this.hugsNeeded) this.hugsNeeded = rand(4, 6);
    if (this.target?.current && creeperOf(this.owner)) this.explanationText = `Hug ${this.target.name} ${this.hugsNeeded} times while they're alive.`;
    else this.explanationText = "Free Objective";
  }

  override checkCompletion(): boolean {
    const creeper = creeperOf(this.owner);
    if (!creeper?.trauma || !this.hugsNeeded) return true;
    return creeper.trauma.obsessionHugCount >= this.hugsNeeded;
  }
}

/** /datum/objective/polaroid: a picture of the target, with the obsessed in it too */
class PolaroidObjective extends Objective {
  override name = "polaroid";

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = this.target?.current ? `Take a photo with ${this.target.name} while they're alive.` : "Free Objective";
  }

  override checkCompletion(): boolean {
    const target = this.target?.current;
    for (const M of this.getOwners()) {
      if (!(M.current instanceof Living)) continue;
      const self = M.current;
      // Photos in cheesewheels, books and the like count
      for (const I of getAllContents(self)) {
        const picture = I instanceof Photo ? I.picture : null;
        // You're in the picture, and so are they, alive
        if (picture && target && picture.mobsSeen?.includes(self.id) && picture.mobsSeen.includes(target.id) && !picture.deadSeen?.includes(target.id)) return true;
      }
    }
    return false;
  }
}

/** /datum/objective/steal/heirloom_thief: the obsession's family heirloom */
class HeirloomThiefObjective extends StealObjective {
  override name = "heirloomthief";
  heirloom: Item | null = null;

  setHeirloom(heirloom: Item): void {
    this.heirloom = heirloom;
    this.stealTarget = heirloom.type;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = this.heirloom && this.target ? `Steal ${this.target.name}'s family heirloom, the ${this.heirloom.name} they cherish.` : "Free Objective";
  }
}

// ---- the antagonist ----

/** /datum/antagonist/obsessed */
export class ObsessedAntag extends AntagDatum {
  override showNameInCheckAntagonists = true;
  override type = "/datum/antagonist/obsessed";
  override name = "Obsessed";
  override jobRank = SpecialRole.Obsessed;
  override roundendCategory = "obsessed";
  override roleColor = "#bd5fb5";
  // The trauma greets them
  override silent = true;
  trauma: ObsessedTrauma | null = null;

  /** admin_add(): obsession comes from the brain trauma */
  override adminAdd(newOwner: Mind, admin: Mob): void {
    const C = newOwner.current;
    if (!(C instanceof Carbon)) {
      admin.toChat(`${this.roundendCategory} come from a brain trauma, so they need to at least be a carbon!`);
      return;
    }
    if (!C.contents.some((O) => O.isType("/obj/item/organ/brain"))) {
      admin.toChat(`${this.roundendCategory} come from a brain trauma, so they need to HAVE A BRAIN.`);
      return;
    }
    log(LogCategory.Admin, `${admin.userkey} made ${newOwner.userkey} into ${this.name}.`);
    gainTrauma(C, OBSESSED_TRAUMA);
  }

  override greet(): void {
    const current = this.owner?.current;
    if (!current) return;
    current.client?.playSoundLocal({ file: "sound/ambience/antag/creepalert", volume: 100 });
    current.toChat("<span class='boldannounce'>You are the Obsessed!</span>");
    current.toChat("<B>The Voices have reached out to you, and are using you to complete their evil deeds.</B>");
    const obsession = this.trauma?.obsession ?? null;
    current.toChat(`<B>You don't know their connection, but The Voices compel you to stalk ${e(obsession?.name ?? "someone")}, forcing them into a state of constant paranoia.</B>`);
    current.toChat("<B>The Voices will retaliate if you fail to complete your tasks or spend too long away from your target.</B>");
    current.toChat("<span class='boldannounce'>This role does NOT enable you to otherwise surpass what's deemed creepy behavior per the rules.</span>");
    this.owner?.announceObjectives();
  }

  override applyInnateEffects(mobOverride: Mob | null = null): void {
    joinAntagHud(AntagHudKind.Obsessed, mobOverride ?? this.owner?.current ?? null, "obsessed");
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    leaveAntagHud(AntagHudKind.Obsessed, mobOverride ?? this.owner?.current ?? null);
  }

  override onRemoval(): void {
    const trauma = this.trauma;
    this.trauma = null;
    // Off the mind first, so the trauma going doesn't remove this datum a second time
    super.onRemoval();
    trauma?.qdel();
  }

  /** forge_objectives(): three of the tasks, then the murder */
  forgeObjectives(obsessionMind: Mind): void {
    const objectivesLeft = [ObsessionTask.SpendTime, ObsessionTask.Polaroid, ObsessionTask.Hug];
    const kill = new ObsessedAssassinateObjective(this.owner);
    kill.target = obsessionMind;
    const obsessionBody = obsessionMind.current;
    // Oh, they have an heirloom? Well you know we have to steal that
    const familyHeirloom = obsessionBody instanceof Human ? familyHeirloomOf(obsessionBody) : null;
    if (familyHeirloom) objectivesLeft.push(ObsessionTask.Heirloom);
    // With no coworkers, jealousy picks someone else on the station, so it is never free
    if (obsessionMind.assignedRole && obsessionMind.assignedRole !== "Captain") objectivesLeft.push(ObsessionTask.Jealous);
    for (let i = 0; i < 3; i++) {
      const chosen = objectivesLeft.splice(rand(0, objectivesLeft.length - 1), 1)[0];
      switch (chosen) {
        case ObsessionTask.SpendTime: {
          const spendtime = new SpendTimeObjective(this.owner);
          spendtime.target = obsessionMind;
          this.objectives.push(spendtime);
          break;
        }
        case ObsessionTask.Polaroid: {
          const polaroid = new PolaroidObjective(this.owner);
          polaroid.target = obsessionMind;
          this.objectives.push(polaroid);
          break;
        }
        case ObsessionTask.Hug: {
          const hug = new HugObjective(this.owner);
          hug.target = obsessionMind;
          this.objectives.push(hug);
          break;
        }
        case ObsessionTask.Heirloom: {
          const heirloomThief = new HeirloomThiefObjective(this.owner);
          // Stealing doesn't need a target, but the explanation wants the obsession's name
          heirloomThief.target = obsessionMind;
          heirloomThief.setHeirloom(familyHeirloom!);
          this.objectives.push(heirloomThief);
          break;
        }
        case ObsessionTask.Jealous: {
          const jealous = new JealousObjective(this.owner);
          // Rerolled into a coworker by the objective itself
          jealous.target = obsessionMind;
          this.objectives.push(jealous);
          break;
        }
      }
    }
    // The murder goes last: it has to be done last to greentext
    this.objectives.push(kill);
    for (const O of this.objectives) O.updateExplanationText();
  }

  override roundendReportHeader(): string {
    return "<span class='header'>Someone became obsessed!</span><br>";
  }

  override roundendReport(): string {
    const report = [`<b>${printPlayer(this.owner)}</b>`];
    let objectivesComplete = true;
    if (this.objectives.length) {
      report.push(printObjectives(this.objectives));
      objectivesComplete = this.objectives.every((O) => O.checkCompletion());
    }
    const data = this.trauma;
    if (data) {
      if (data.totalTimeCreeping > 0) report.push(`<span class='greentext'>The ${e(this.name)} spent a total of ${displayTimeText(data.totalTimeCreeping)} being near ${e(data.obsession?.name ?? "")}!</span>`);
      else report.push(`<span class='redtext'>The ${e(this.name)} did not go near their obsession the entire round! That's extremely impressive!</span>`);
    } else {
      report.push(`<span class='redtext'>The ${e(this.name)} had no trauma attached to their antagonist ways! Either it bugged out or an admin incorrectly gave this good samaritan antag and it broke! You might as well show yourself!!</span>`);
    }
    if (!this.objectives.length || objectivesComplete) report.push(`<span class='greentext big'>The ${e(this.name)} was successful!</span>`);
    else report.push(`<span class='redtext big'>The ${e(this.name)} has failed!</span>`);
    return report.join("<br>");
  }
}

// ---- the trauma ----

/** find_obsession(): a living player's human with a station job, who isn't us */
function findObsession(owner: Carbon): Living | null {
  const possibleTargets: Living[] = [];
  // Nobody falls for nuke ops they never met
  for (const P of world.players) {
    const M = P.mob;
    if (!M?.mind || M.stat === Stat.Dead || M instanceof Observer || M.isType("/mob/living/brain") || !M.client || M === owner || !JOBS.has(M.mind.assignedRole ?? "")) continue;
    if (M.mind.current instanceof Human) possibleTargets.push(M.mind.current);
  }
  return possibleTargets.length ? pick(possibleTargets) : null;
}

/** social_interaction(): trying to talk to them goes badly; true when the words don't come out */
function socialInteraction(owner: Carbon): boolean {
  owner.stuttering = Math.max(3, owner.stuttering);
  owner.blurEyes(10);
  switch (rand(1, 4)) {
    case 1:
      owner.client?.sendFx({ kind: "shake", duration: 1500 } as never);
      owner.vomit();
      return true;
    case 2:
      owner.emote("cough");
      owner.dizziness += 10;
      return true;
    case 3:
      owner.toChat("<span class='userdanger'>You feel your heart lurching in your chest...</span>");
      owner.stun(2000);
      owner.client?.sendFx({ kind: "shake", duration: 1500 } as never);
      return false;
    default:
      owner.toChat("<span class='warning'>You faint.</span>");
      owner.unconscious(8000);
      return true;
  }
}

/** /datum/brain_trauma/special/obsessed */
class ObsessedTrauma extends BrainTrauma {
  obsession: Living | null = null;
  attachedObsessedObj: SpendTimeObjective | null = null;
  private antagonist: ObsessedAntag | null = null;
  /** It's a lot better to store if the owner is watching the obsession than checking it twice between two procs */
  private viewing = false;
  /** Just for roundend fun */
  totalTimeCreeping = 0;
  private timeSpentAway = 0;
  obsessionHugCount = 0;

  override onGain() {
    const owner = this.owner!;
    // Setup, linking, etc. Admins may have set one
    if (!this.obsession) {
      this.obsession = findObsession(owner);
      // We didn't find one
      if (!this.obsession) {
        this.loseText = "";
        this.qdel();
        return;
      }
    }
    this.gainText = "<span class='warning'>You hear a sickening, raspy voice in your head. It wants one small task of you...</span>";
    owner.mind?.addAntagDatum(new ObsessedAntag());
    const antagonist = owner.mind?.hasAntagDatum(ObsessedAntag) ?? null;
    this.antagonist = antagonist;
    if (antagonist) antagonist.trauma = this;
    super.onGain();
    // Antag stuff
    if (!antagonist) return;
    antagonist.forgeObjectives(this.obsession.mind!);
    antagonist.greet();
  }

  override onLife() {
    const owner = this.owner!;
    const obsession = this.obsession;
    if (!obsession || obsession.stat === Stat.Dead) {
      // Important: makes sure you no longer stutter when happy if you murdered them while viewing
      this.viewing = false;
      return;
    }
    const here = owner.getTurf();
    const there = obsession.getTurf();
    if (!here || !there || here.z !== there.z || Math.max(Math.abs(here.x - there.x), Math.abs(here.y - there.y)) > OBSESSION_VIEW_RANGE) {
      // They are further than our view range, they are not viewing us
      this.viewing = false;
      this.outOfView();
      // So we're not searching everything in view every tick
      return;
    }
    this.viewing = world.inView(owner, obsession, OBSESSION_VIEW_RANGE);
    if (!this.viewing) return this.outOfView();
    addMoodEvent(owner, "creeping", "creeping", obsession.name);
    this.totalTimeCreeping += LIFE_TICK;
    this.timeSpentAway = 0;
    // If an objective needs to tick down, we can do that since traumas coexist with the antagonist datum
    if (this.attachedObsessedObj) this.attachedObsessedObj.timer -= LIFE_TICK;
  }

  /** out_of_view() */
  private outOfView() {
    this.timeSpentAway += LIFE_TICK;
    addMoodEvent(this.owner, "creeping", this.timeSpentAway > TIME_AWAY_SEVERE ? "notcreepingsevere" : "notcreeping", this.obsession?.name);
  }

  override onLose(silent = false) {
    super.onLose(silent);
    // Off the datum first, so its removal doesn't cure this trauma a second time
    if (this.antagonist?.trauma === this) this.antagonist.trauma = null;
    this.owner!.mind?.removeAntagDatum(ObsessedAntag);
  }

  override handleSpeech(speech: SpeechArgs) {
    if (!this.viewing) return;
    const mood = moodOf(this.owner);
    if (mood && mood.sanity >= SANITY_GREAT && socialInteraction(this.owner!)) speech.text = "";
  }

  override onHug(_hugger: Living, hugged: Living) {
    if (hugged === this.obsession) this.obsessionHugCount++;
  }
}
registerTrauma(OBSESSED_TRAUMA, ObsessedTrauma);

// ---- the event ----

/** /datum/round_event/obsessed: one crewmember who opted in wakes up obsessed */
class ObsessedEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/obsessed";
  override fakeable = false;
  override start() {
    for (const P of shuffle([...world.players])) {
      const H = P.mob;
      if (!(H instanceof Human) || !H.client || !P.prefs.beSpecial.includes(SpecialRole.Obsessed)) continue;
      if (H.stat === Stat.Dead) continue;
      // Station jobs only, without the nonhuman ones: no ashwalkers stalking crew they never met
      const role = H.mind?.assignedRole ?? "";
      if (!JOBS.has(role) || NONHUMAN_POSITIONS.includes(role)) continue;
      if (H.mind?.hasAntagDatum(ObsessedAntag)) continue;
      if (!getOrganByType(H, "/obj/item/organ/brain")) continue;
      gainTrauma(H, OBSESSED_TRAUMA);
      this.announceToGhosts(H);
      break;
    }
  }
}
registerEvent({ id: "obsessed", name: "Obsession Awakening", path: "/datum/round_event_control/obsessed", fallbackWeight: 10, maxOccurrences: 1, minPlayers: 20, event: ObsessedEvent });
registerAntag(ObsessedAntag);

/** /datum/component/heirloom/examine(): its owner, the dead and whoever is obsessed with its owner know it */
world.events.on("examineExtra", (A: Atom, user: Mob, lines: string[]) => {
  const heirloom = HEIRLOOM_OWNERS.get(A);
  if (!heirloom) return;
  const { owner, familyName } = heirloom;
  if (user.mind === owner) lines.push(`<span class='notice'>It is your precious ${e(familyName)} family heirloom. Keep it safe!</span>`);
  else if (user.isType("/mob/dead/observer")) lines.push(`<span class='notice'>It is the ${e(familyName)} family heirloom, belonging to ${e(owner.name ?? "")}.</span>`);
  else if (creeperOf(user.mind as Mind | null)?.trauma?.obsession?.mind === owner) lines.push(`<span class='nicegreen'>This must be ${e(owner.name ?? "")}'s family heirloom! It smells just like them...</span>`);
});
