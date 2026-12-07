// antagonists. The antag datum + objectives framework, ported from modules/antagonists/_common.
// Each antag type (traitor, changeling, cultist...) lives in its own file and uses this
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import type { Atom } from "../../engine/atom";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SSshuttle } from "../shuttle/emergency";
import { log, LogCategory } from "../../log";
import { pick, shuffle, prob } from "../util";
import type { Player } from "../../net/player";
import { Stat } from "../../engine/mob";
import { ChatType } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import type { Mind } from "../mind";
import { addMoodEvent, clearMoodEvent } from "../mood";

export abstract class Objective {
  abstract explanation: string;
  owner: AntagDatum | null;
  /** The team this objective belongs to, for team objectives */
  team: AntagTeam | null = null;
  completed = false;
  constructor(owner: AntagDatum | null) {
    this.owner = owner;
  }
  abstract check(): boolean;
}

/** Crew humans (not the owner) to pick as targets */
export function possibleTargets(exclude: Human[]): Human[] {
  return [...world.mobs].filter((m): m is Human => m instanceof Human && !!m.ckey && m.stat !== Stat.Dead && !exclude.includes(m) && !!m.job);
}

export class AssassinateObjective extends Objective {
  target: Human | null = null;
  explanation = "Free objective.";
  constructor(owner: AntagDatum) {
    super(owner);
    const t = shuffle(possibleTargets([owner.body!]))[0];
    if (t) {
      this.target = t;
      this.explanation = `Assassinate ${t.realName}, the ${t.job}.`;
    }
  }
  check() {
    const t = this.target;
    return !t || t.destroyed || t.stat === Stat.Dead || t.z !== world.stationZ && !SSshuttle.escaped(t);
  }
}

export class ProtectObjective extends Objective {
  target: Human | null = null;
  explanation = "Free objective.";
  constructor(owner: AntagDatum) {
    super(owner);
    const t = shuffle(possibleTargets([owner.body!]))[0];
    if (t) {
      this.target = t;
      this.explanation = `Protect ${t.realName}, the ${t.job}.`;
    }
  }
  check() {
    return !this.target || (!this.target.destroyed && this.target.stat !== Stat.Dead);
  }
}

interface StealTarget {
  name: string;
  path: string;
}
let stealTargets: StealTarget[] | null = null;
function loadStealTargets() {
  if (stealTargets) return stealTargets;
  stealTargets = [];
  for (const p of subtypesOf("/datum/objective_item/steal")) {
    const v = resolvedVars(p);
    const target = (v.targetitem as any)?.$type ?? v.targetitem;
    if (typeof v.name === "string" && typeof target === "string" && typeExists(target) && !(v.special_equipment)) stealTargets.push({ name: v.name, path: target });
  }
  if (!stealTargets.length) stealTargets.push({ name: "the captain's antique laser gun", path: "/obj/item/gun/energy/laser/captain" });
  return stealTargets;
}

export class StealObjective extends Objective {
  target: StealTarget;
  explanation: string;
  constructor(owner: AntagDatum) {
    super(owner);
    this.target = pick(loadStealTargets());
    this.explanation = `Steal ${this.target.name}.`;
  }
  check() {
    const b = this.owner?.body;
    if (!b) return false;
    const has = (a: Atom): boolean => a.contents.some((c) => c.isType(this.target.path) || has(c));
    return has(b);
  }
}

export class EscapeObjective extends Objective {
  explanation = "Escape on the shuttle or an escape pod alive and without being in custody.";
  check() {
    const b = this.owner?.body;
    return !!b && SSshuttle.escaped(b) && !b.handcuffed;
  }
}
export class SurviveObjective extends Objective {
  explanation = "Stay alive until the end.";
  check() {
    return !!this.owner?.body && this.owner?.body.stat !== Stat.Dead;
  }
}
export class MartyrObjective extends Objective {
  explanation = "Die a glorious death.";
  check() {
    return !this.owner?.body || this.owner?.body.stat === Stat.Dead;
  }
}
export class HijackObjective extends Objective {
  explanation = "Hijack the emergency shuttle by hacking its navigational protocols through the control console (alt click emergency shuttle console).";
  check() {
    const em = SSshuttle.emergency;
    if (!em || SSshuttle.mode !== "endgame" || !this.owner?.body || !SSshuttle.escaped(this.owner?.body)) return false;
    // Nobody else alive on board who isn't also an antag
    return em.mobsOnBoard().every((m) => m === this.owner?.body || m.stat === Stat.Dead || !(m instanceof Human) || !!m.mind?.isAntag());
  }
}

/** can_hijack: how an antagonist alone on the shuttle affects a hijack */
export enum HijackStance {
  /** Doesn't stop a hijack, but won't hijack either */
  Neutral = 0,
  /** Needs to be aboard for the shuttle to be hijacked */
  Hijacker = 1,
  /** Stops a hijack just like a crewmember would */
  Prevent = 2,
}

type AntagClass = abstract new (...args: never[]) => AntagDatum;

/** Every antagonist datum that exists (GLOB.antagonists) */
export const allAntags: AntagDatum[] = [];

/**
 * /datum/antagonist: an antagonist role held by a mind. Give one with `mind.addAntagDatum(new X())`,
 * which sets the owner, makes or joins the team and calls onGain().
 */
export abstract class AntagDatum {
  name = "Antagonist";
  /** Section of the round end report; datums in the same category are shown together */
  roundendCategory = "other antagonists";
  /** show_in_roundend: some roles (ash walkers) don't get a round end section */
  showInRoundend = true;
  /** If false, the round type can still convert while this antagonist is alive */
  preventRoundtypeConversion = true;
  owner: Mind | null = null;
  /** Hides the gain and loss texts */
  silent = false;
  canCoexistWithOthers = true;
  /** Antagonist types this one can't share a mind with (typecache_datum_blacklist) */
  protected readonly datumBlacklist: AntagClass[] = [];
  /** The preference and ban role this antagonist is checked against (job_rank) */
  jobRank: string | null = null;
  /** Replace a job-banned player with a ghost when they are given this role */
  replaceBanned = true;
  objectives: Objective[] = [];
  /** Removed with the datum */
  antagMemory = "";
  /** Mood event id given while the role lasts */
  protected antagMoodlet: string | null = null;
  canHijack = HijackStance.Neutral;
  /** Colour of the role name in the greeting */
  roleColor = "#ff0000";
  /** The alert each antagonist's greet() plays (traitors and brothers, changelings, cultists, nuke ops) */
  protected greetSound: string | null = null;
  /** Played to an antagonist who failed, with the round end report */
  protected failSound: string | null = null;

  constructor() {
    allAntags.push(this);
  }

  /** The body the owner is in, if it is a human (most antagonist code wants one) */
  get body(): Human | null {
    const c = this.owner?.current;
    return c instanceof Human ? c : null;
  }

  /** The owner's current mob, whatever it is */
  get current(): Mob | null {
    return this.owner?.current ?? null;
  }

  /** The owner's ckey */
  get ckey(): string | null {
    return this.owner?.key ?? null;
  }

  /** can_be_owned(): no duplicates, and nothing on the blacklist */
  canBeOwned(newOwner: Mind): boolean {
    const tested = newOwner ?? this.owner;
    if (tested.antagDatums.some((a) => a.constructor === this.constructor)) return false;
    for (const other of tested.antagDatums) {
      if (other.datumBlacklist.some((type) => this instanceof type)) return false;
    }
    return true;
  }

  /** Called before the owner is assigned; returns the datum to actually give (a subtype, usually this) */
  specialization(_newOwner: Mind): AntagDatum {
    return this;
  }

  /** on_body_transfer(): the owner moved to a new body */
  onBodyTransfer(oldBody: Mob | null, newBody: Mob | null): void {
    this.removeInnateEffects(oldBody);
    this.applyInnateEffects(newBody);
  }

  /** HUDs and special abilities that live on the body */
  applyInnateEffects(_mobOverride: Mob | null = null): void {}

  removeInnateEffects(_mobOverride: Mob | null = null): void {}

  /** Join the given team, or make one for team antagonists */
  createTeam(_team: AntagTeam | null): void {}

  getTeam(): AntagTeam | null {
    return null;
  }

  /** on_gain(): the datum was just given to a mind */
  onGain(): void {
    const current = this.current;
    if (!current) return;
    log(LogCategory.Game, `${this.ckey}/${current.realName} became ${this.name}`);
    if (!this.silent) this.greet();
    this.applyInnateEffects();
    this.giveAntagMoodies();
  }

  /** on_removal() */
  onRemoval(): void {
    this.removeInnateEffects();
    this.clearAntagMoodies();
    const owner = this.owner;
    if (owner) {
      const i = owner.antagDatums.indexOf(this);
      if (i >= 0) owner.antagDatums.splice(i, 1);
      if (!this.silent && owner.current) this.farewell();
    }
    if (owner) this.getTeam()?.removeMember(owner);
    const j = allAntags.indexOf(this);
    if (j >= 0) allAntags.splice(j, 1);
  }

  /** greet(): the text an antagonist sees when they get the role. Most roles override it */
  greet(): void {}

  /** The standard "You are the X!" announcement with the objectives, used by roles without a custom greeting */
  protected announceRole(): void {
    const current = this.current;
    if (!current) return;
    const lines = [`<span class='big bold' style='color:${this.roleColor}'>You are the ${escapeHtml(this.name)}!</span>`];
    this.objectives.forEach((o, i) => lines.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanation)}`));
    current.toChat(lines.join("<br>"), ChatType.Info);
    if (this.greetSound) current.client?.sendSound({ file: this.greetSound, volume: 100 });
    current.client?.notify("You are an antagonist!", this.name);
  }

  farewell(): void {}

  private giveAntagMoodies(): void {
    const current = this.current;
    if (this.antagMoodlet && current instanceof Living) addMoodEvent(current, "antag_moodlet", this.antagMoodlet);
  }

  private clearAntagMoodies(): void {
    const current = this.current;
    if (this.antagMoodlet && current instanceof Living) clearMoodEvent(current, "antag_moodlet");
  }

  /** roundend_report(): this antagonist's line in the round end report */
  roundendReport(): string {
    const report = [printPlayer(this.owner)];
    if (this.objectives.length) report.push(printObjectives(this.objectives));
    const complete = this.objectives.every((o) => o.check());
    if (complete) report.push(`<span class='greentext big'>The ${escapeHtml(this.name)} was successful!</span>`);
    else {
      report.push(`<span class='redtext big'>The ${escapeHtml(this.name)} has failed!</span>`);
      if (this.failSound) this.current?.client?.sendSound({ file: this.failSound, volume: 100 });
    }
    return report.join("<br>");
  }

  /** Displayed at the start of this datum's round end category */
  roundendReportHeader(): string {
    return `<span class='header'>The ${escapeHtml(this.roundendCategory)} were:</span><br>`;
  }

  /** Displayed at the end of this datum's round end category */
  roundendReportFooter(): string {
    return "";
  }

  /** enabled_in_preferences() */
  enabledInPreferences(mind: Mind): boolean {
    if (!this.jobRank) return true;
    const p = mind.current?.client;
    return !!p && p.prefs.beSpecial.includes(this.jobRank);
  }

  /** admin_add(): an admin made someone into this */
  adminAdd(newOwner: Mind, admin: Mob): void {
    log(LogCategory.Admin, `${admin.ckey} made ${newOwner.key} into ${this.name}.`);
    newOwner.addAntagDatum(this);
  }

  /** admin_remove() */
  adminRemove(admin: Mob): void {
    log(LogCategory.Admin, `${admin.ckey} has removed ${this.name} antagonist status from ${this.ckey}.`);
    this.onRemoval();
  }

  /** get_admin_commands(): extra buttons in the admin antagonist panel */
  getAdminCommands(): Map<string, (admin: Mob) => void> {
    return new Map();
  }

  /** antag_panel_data(): extra text for the admin antagonist panel */
  antagPanelData(): string {
    return "";
  }

  /** Standard traitor-style objective roll: 2 targets + escape/hijack/martyr */
  rollObjectives(count = 2) {
    for (let i = 0; i < count; i++) {
      const roll = Math.random();
      if (roll < 0.5) this.objectives.push(new AssassinateObjective(this));
      else if (roll < 0.6) this.objectives.push(new ProtectObjective(this));
      else this.objectives.push(new StealObjective(this));
    }
    if (prob(5)) this.objectives.push(new HijackObjective(this));
    else if (prob(5)) this.objectives.push(new MartyrObjective(this));
    else this.objectives.push(new EscapeObjective(this));
  }
}

/**
 * /datum/team: a group of antagonist minds with shared objectives. Team antagonists create one in
 * createTeam() and return it from getTeam().
 */
export class AntagTeam {
  readonly members: Mind[] = [];
  name = "team";
  memberName = "member";
  /** Common objectives; subtypes add and remove them */
  objectives: Objective[] = [];
  showRoundendReport = true;

  constructor(startingMembers: Mind[] = []) {
    allTeams.push(this);
    for (const m of startingMembers) this.addMember(m);
  }

  isSolo(): boolean {
    return this.members.length === 1;
  }

  addMember(member: Mind): void {
    if (!this.members.includes(member)) this.members.push(member);
  }

  removeMember(member: Mind): void {
    const i = this.members.indexOf(member);
    if (i >= 0) this.members.splice(i, 1);
  }

  /** roundend_report(): the team's members, objectives and result */
  roundendReport(): string {
    if (!this.showRoundendReport) return "";
    const report = [`<span class='header'>${escapeHtml(this.name)}:</span>`, `The ${escapeHtml(this.memberName)}s were:`, printPlayerList(this.members)];
    if (this.objectives.length) {
      report.push("<span class='header'>Team had following objectives:</span>");
      let win = true;
      this.objectives.forEach((o, i) => {
        const done = o.check();
        if (!done) win = false;
        report.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanation)} ${done ? "<span class='greentext'>Success!</span>" : "<span class='redtext'>Fail.</span>"}`);
      });
      report.push(win ? `<span class='greentext'>The ${escapeHtml(this.name)} was successful!</span>` : `<span class='redtext'>The ${escapeHtml(this.name)} have failed!</span>`);
    }
    return `<div class='panel redborder'>${report.join("<br>")}</div>`;
  }
}

/** GLOB.antagonist_teams */
export const allTeams: AntagTeam[] = [];

/** printplayer(): "name (key) the job and survived/died" */
export function printPlayer(mind: Mind | null): string {
  if (!mind) return "";
  const current = mind.current;
  let text = `<b>${escapeHtml(mind.key ?? "?")}</b> was <b>${escapeHtml(mind.name ?? "?")}</b> the ${escapeHtml(mind.assignedRole ?? "Unassigned")} and`;
  if (!current) text += " <span class='redtext'>had their body destroyed</span>";
  else if (current.stat === Stat.Dead) text += " <span class='redtext'>died</span>";
  else text += " <span class='greentext'>survived</span>";
  return text;
}

/** printplayerlist() */
export function printPlayerList(minds: Mind[]): string {
  return minds.map(printPlayer).join("<br>");
}

/** printobjectives() */
export function printObjectives(objectives: Objective[]): string {
  return objectives
    .map((o, i) => `<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanation)} ${o.check() ? "<span class='greentext'>Success!</span>" : "<span class='redtext'>Fail.</span>"}`)
    .join("<br>");
}

/** The round end antagonist section: teams first, then the datums grouped by category */
export function antagReport(): string {
  const parts: string[] = [];
  const reportedTeams = new Set<AntagTeam>();
  for (const team of allTeams) {
    if (!team.members.length) continue;
    reportedTeams.add(team);
    const r = team.roundendReport();
    if (r) parts.push(r);
  }
  const groups = new Map<string, AntagDatum[]>();
  for (const a of allAntags) {
    if (!a.showInRoundend || !a.owner) continue;
    const team = a.getTeam();
    if (team && reportedTeams.has(team) && !a.objectives.length) continue;
    groups.set(a.roundendCategory, [...(groups.get(a.roundendCategory) ?? []), a]);
  }
  for (const list of groups.values()) {
    parts.push(`<div class='panel redborder'>${list[0].roundendReportHeader()}${list.map((a) => a.roundendReport()).join("<br><br>")}${list[0].roundendReportFooter()}</div>`);
  }
  return parts.join("");
}

/** pick people for a role at roundstart, respecting prefs + role bans + protected jobs */
export function pickCandidates(players: Player[], role: string, count: number, protectedJobs = ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "AI", "Cyborg"]): Human[] {
  const out: Human[] = [];
  for (const p of shuffle(players.filter((p) => p.mob instanceof Human && p.prefs.beSpecial.includes(role) && !p.roleBans.has(role) && !p.roleBans.has("Syndicate")))) {
    const h = p.mob as Human;
    if (protectedJobs.includes(h.job ?? "") || h.mind?.isAntag()) continue;
    out.push(h);
    if (out.length >= count) break;
  }
  return out;
}

