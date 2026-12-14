// antagonists. The antag datum + objectives framework, ported from modules/antagonists/_common.
// Each antag type (traitor, changeling, cultist...) lives in its own file and uses this
import { world } from "../../engine/world";
import { Datum } from "../../engine/datum";
import { toUserkey } from "../../auth/session";
import { isStationLevel } from "../levels";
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
import { messageAdmins } from "../announce";
import { keyName } from "../investigate";
import { prompts } from "../input";
import { MAX_MESSAGE_LEN } from "../speech";
import type { Objective } from "./objective";
import { AntagHud, allAntagHuds, setAntagHud } from "./antag_hud";
import { autoDeadmin } from "../../admin/deadmin";
import { settings } from "../../config";
import { pollGhostCandidates, isBannedFrom } from "../ghost_poll";
import { SpecialRole } from "./roles";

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

/** subtypesof(/datum/antagonist): a prototype maker for every antagonist class, for the traitor panel */
const antagFactories: (() => AntagDatum)[] = [];

/** Adds antagonist classes to the traitor panel */
export function registerAntag(...classes: (new () => AntagDatum)[]): void {
  for (const C of classes) antagFactories.push(() => new C());
}

/** Adds an antagonist whose constructor takes arguments, with a maker for its prototype */
export function registerAntagPrototype(make: () => AntagDatum): void {
  antagFactories.push(make);
}

/** GLOB.antag_prototypes: one of each antagonist, by panel category. They are taken back out of GLOB.antagonists */
export function antagPrototypes(): Map<string, AntagDatum[]> {
  const out = new Map<string, AntagDatum[]>();
  const types = subtypesOf("/datum/antagonist");
  const ordered = antagFactories.map((make) => make()).sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type));
  for (const A of ordered) {
    allAntags.splice(allAntags.indexOf(A), 1);
    const list = out.get(A.antagpanelCategory);
    if (list) list.push(A);
    else out.set(A.antagpanelCategory, [A]);
  }
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * /datum/antagonist: an antagonist role held by a mind. Give one with `mind.addAntagDatum(new X())`,
 * which sets the owner, makes or joins the team and calls onGain().
 */
export abstract class AntagDatum extends Datum {
  override type = "/datum/antagonist";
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
  /** show_name_in_check_antagonists: append the datum's name to the listing, for antagonists whose category is shared */
  showNameInCheckAntagonists = false;
  /** The alert each antagonist's greet() plays (traitors and brothers, changelings, cultists, nuke ops) */
  protected greetSound: string | null = null;
  /** Played to an antagonist who failed, with the round end report */
  protected failSound: string | null = null;

  constructor() {
    super();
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

  /** The owner's userkey */
  get userkey(): string | null {
    return this.owner?.userkey ?? null;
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
    log(LogCategory.Game, `${this.userkey}/${current.realName} became ${this.name}`);
    if (!this.silent) this.greet();
    this.applyInnateEffects();
    this.giveAntagMoodies();
    const C = current.client;
    if (this.isBanned(current) && this.replaceBanned) void this.replaceBannedPlayer();
    else if (C?.rank && (settings.game.autoDeadminAntagonists || C.prefs.deadminAntagonist)) autoDeadmin(C);
  }

  /** is_banned(): the mob's player is banned from Syndicate roles or this one, or the mob is gone */
  private isBanned(M: Mob): boolean {
    if (M.destroyed) return true;
    const P = M.client ?? [...world.players].find((p) => p.userkey === M.userkey);
    return !!P && isBannedFrom(P, this.jobRank ?? SpecialRole.Syndicate);
  }

  /** replace_banned_player(): a willing ghost who isn't banned from the role takes the banned player's body */
  private async replaceBannedPlayer(): Promise<void> {
    const M = this.current;
    if (!M) return;
    const candidates = (await pollGhostCandidates(`Do you want to play as a ${this.name}?`, this.name, this.jobRank, 5)).filter(() => !M.destroyed);
    if (!candidates.length || this.current !== M) return;
    const C = pick(candidates);
    this.owner?.current?.toChat("Your mob has been taken over by a ghost! Appeal your job ban if you want to avoid this in the future!");
    messageAdmins(`${keyName(C.mob)} has taken control of (${keyName(M)}) to replace a jobbanned player.`);
    M.ghostize(false);
    const ghost = C.mob;
    C.setMob(M);
    M.userkey = C.userkey;
    if (this.owner) this.owner.userkey = C.userkey;
    if (ghost?.isType("/mob/dead")) ghost.qdel();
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
    this.objectives.forEach((o, i) => lines.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanationText)}`));
    current.toChat(lines.join("<br>"), ChatType.Info);
    if (this.greetSound) current.client?.sendSound({ file: this.greetSound, volume: 100 });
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
    const complete = this.objectives.every((o) => o.checkCompletion());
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

  /** admin_add(): an admin made someone into this. Some ask the admin first, so the traitor panel waits */
  adminAdd(newOwner: Mind, admin: Mob): void | Promise<void> {
    messageAdmins(`${escapeHtml(keyName(admin))} made ${escapeHtml(keyName(newOwner.current))} into ${escapeHtml(this.name)}.`);
    log(LogCategory.Admin, `${keyName(admin)} made ${keyName(newOwner.current)} into ${this.name}.`);
    newOwner.addAntagDatum(this);
  }

  /** admin_remove() */
  adminRemove(admin: Mob | null): void {
    if (!admin) return;
    messageAdmins(`${escapeHtml(keyName(admin))} has removed ${escapeHtml(this.name)} antagonist status from ${escapeHtml(keyName(this.owner?.current))}.`);
    log(LogCategory.Admin, `${keyName(admin)} has removed ${this.name} antagonist status from ${keyName(this.owner?.current)}.`);
    this.onRemoval();
  }

  /** show_in_antagpanel: false hides it from the traitor panel's add links, though a mind holding it still shows it */
  get showInAntagpanel(): boolean {
    return resolvedVars(this.type).showInAntagpanel !== false;
  }

  /** antagpanel_category: the traitor panel lists the antagonists of a category together */
  get antagpanelCategory(): string {
    return String(resolvedVars(this.type).antagpanelCategory ?? "Uncategorized");
  }

  /** edit_memory() */
  async editMemory(user: Mob): Promise<void> {
    const newMemo = await prompts.text(user, "Memory", "Write new memory", MAX_MESSAGE_LEN);
    if (newMemo === null) return;
    this.antagMemory = newMemo.trim().slice(0, MAX_MESSAGE_LEN - 1);
  }

  /** get_admin_commands(): extra buttons in the admin antagonist panel */
  getAdminCommands(): Map<string, (admin: Mob) => void> {
    return new Map();
  }

  /** antag_panel_data(): extra text for the admin antagonist panel */
  antagPanelData(): string {
    return "";
  }

  /** antag_listing_name(): the name shown in Check Antagonists, linking to the player panel or the mind's variables */
  antagListingName(): string {
    const owner = this.owner;
    if (!owner) return "Unassigned";
    const current = owner.current;
    if (current) return `${adminListingLink("pp", current.id, current.realName)} `;
    return `${adminListingLink("vvmind", this.id, owner.name ?? "?", "antag")} `;
  }

  /** antag_listing_status(): what admins should know about this antagonist at a glance */
  antagListingStatus(): string {
    const owner = this.owner;
    if (!owner) return "(Unassigned)";
    const current = owner.current;
    if (!current) return "<font color=red>(Body destroyed)</font>";
    if (current.stat === Stat.Dead) return "<font color=red>(DEAD)</font>";
    if (!current.client) return "(No client)";
    return "";
  }

  /** antag_listing_commands(): the PM, FLW and Show Objective cells */
  antagListingCommands(): string[] {
    const owner = this.owner;
    if (!owner) return [];
    return [
      adminListingLink("pm", toUserkey(owner.userkey ?? ""), "PM", "userkey"),
      owner.current ? adminListingLink("follow", owner.current.id, "FLW") : "",
      adminListingLink("objectives", this.id, "Show Objective", "antag"),
    ];
  }

  /** antag_listing_entry(): this antagonist's row in a Check Antagonists table */
  antagListingEntry(): string {
    const name = this.showNameInCheckAntagonists ? `${this.antagListingName()}(${escapeHtml(this.name)})` : this.antagListingName();
    return `<tr><td>${[name, this.antagListingStatus(), ...this.antagListingCommands()].join("</td><td>")}</td></tr>`;
  }

  /** is_gamemode_hero(): moves this antagonist's section to the top of Check Antagonists */
  isGamemodeHero(): boolean {
    return false;
  }

}

/**
 * /datum/team: a group of antagonist minds with shared objectives. Team antagonists create one in
 * createTeam() and return it from getTeam().
 */
export class AntagTeam extends Datum {
  override type = "/datum/team";
  readonly members: Mind[] = [];
  name = "team";
  memberName = "member";
  /** Common objectives; subtypes add and remove them */
  objectives: Objective[] = [];
  showRoundendReport = true;
  /** team_hud: every team has one; only a team with has_hud puts it in GLOB.huds and its members in it */
  protected readonly teamHud = new AntagHud(true, true);

  constructor(startingMembers: Mind[] = []) {
    super();
    allTeams.push(this);
    if (this.hasHud) allAntagHuds.push(this.teamHud);
    for (const m of startingMembers) this.addMember(m);
  }

  /** has_hud: whether the team has its own HUD */
  protected get hasHud(): boolean {
    return false;
  }

  /** hud_icon_state */
  protected get hudIconState(): string {
    return "traitor";
  }

  override destroy(): void {
    const i = allTeams.indexOf(this);
    if (i >= 0) allTeams.splice(i, 1);
    super.destroy();
  }

  isSolo(): boolean {
    return this.members.length === 1;
  }

  /** get_admin_commands(): the team's own links in the team panel */
  getAdminCommands(): Map<string, (admin: Mob) => void | Promise<void>> {
    return new Map();
  }

  addMember(member: Mind): void {
    if (this.hasHud) {
      // join_hud() runtimes on a mind without a body, and the member is never added
      if (!member.current) return;
      this.teamHud.joinHud(member.current);
      setAntagHud(member.current, this.hudIconState, true);
    }
    if (!this.members.includes(member)) this.members.push(member);
  }

  removeMember(member: Mind): void {
    if (this.hasHud) {
      this.teamHud.leaveHud(member.current);
      setAntagHud(member.current, null, true);
    }
    const i = this.members.indexOf(member);
    if (i >= 0) this.members.splice(i, 1);
  }

  /** get_team_antags(): this team's antagonist datums, optionally only those of a type (or exactly that type) */
  getTeamAntags(antagType?: abstract new (...args: never[]) => AntagDatum, specific = false): AntagDatum[] {
    return [...allAntags].filter((A) => A.getTeam() === this && (!antagType || (specific ? A.constructor === antagType : A instanceof antagType)));
  }

  /** antag_listing_entry(): the team's section in Check Antagonists */
  antagListingEntry(): string {
    return `<b>${this.antagListingName()}</b><br><table cellspacing=5>${this.getTeamAntags()
      .map((A) => A.antagListingEntry())
      .join("")}</table>${this.antagListingFooter()}`;
  }

  antagListingName(): string {
    return escapeHtml(this.name);
  }

  antagListingFooter(): string {
    return "";
  }

  /** is_gamemode_hero(): moves the team's section to the top of Check Antagonists */
  isGamemodeHero(): boolean {
    return false;
  }

  /** roundend_report(): the team's members, objectives and result */
  roundendReport(): string {
    if (!this.showRoundendReport) return "";
    const report = [`<span class='header'>${escapeHtml(this.name)}:</span>`, `The ${escapeHtml(this.memberName)}s were:`, printPlayerList(this.members)];
    if (this.objectives.length) {
      report.push("<span class='header'>Team had following objectives:</span>");
      let win = true;
      this.objectives.forEach((o, i) => {
        const done = o.checkCompletion();
        if (!done) win = false;
        report.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanationText)} ${done ? "<span class='greentext'>Success!</span>" : "<span class='redtext'>Fail.</span>"}`);
      });
      report.push(win ? `<span class='greentext'>The ${escapeHtml(this.name)} was successful!</span>` : `<span class='redtext'>The ${escapeHtml(this.name)} have failed!</span>`);
    }
    return `<div class='panel redborder'>${report.join("<br>")}</div>`;
  }
}

/**
 * A link in the Check Antagonists window. The window routes data-act to the checkantags UI handler, with the atom
 * id, antagonist datum id or userkey under `key`
 */
export function adminListingLink(act: string, id: number | string, text: string, key = "id"): string {
  // A private message asks for its text first, like the original priv_msg link
  const prompt = act === "pm" ? " data-prompt='Private message:'" : "";
  return `<a href='#' data-act='${act}' data-p='${escapeHtml(JSON.stringify({ [key]: id }))}'${prompt}>${escapeHtml(text)}</a>`;
}

/** GLOB.antagonist_teams */
export const allTeams: AntagTeam[] = [];

/** printplayer(): "key was name the job and survived/died", optionally noting a survivor who fled the station */
export function printPlayer(mind: Mind | null, fleecheck = false): string {
  if (!mind) return "";
  const jobtext = mind.assignedRole ? ` the <b>${escapeHtml(mind.assignedRole)}</b>` : "";
  let text = `<b>${escapeHtml(mind.userkey ?? "")}</b> was <b>${escapeHtml(mind.name ?? "")}</b>${jobtext} and`;
  const current = mind.current;
  if (!current) return `${text} <span class='redtext'>had their body destroyed</span>`;
  text += current.stat === Stat.Dead ? " <span class='redtext'>died</span>" : " <span class='greentext'>survived</span>";
  if (fleecheck) {
    const T = current.getTurf();
    if (!T || !isStationLevel(T.z)) text += " while <span class='redtext'>fleeing the station</span>";
  }
  if (current.realName !== mind.name) text += ` as <b>${escapeHtml(current.realName)}</b>`;
  return text;
}

/** printplayerlist() */
export function printPlayerList(minds: Mind[], fleecheck = false): string {
  return `<ul class='playerlist'>${minds.map((M) => `<li>${printPlayer(M, fleecheck)}</li>`).join("")}</ul>`;
}

/** printobjectives() */
export function printObjectives(objectives: Objective[]): string {
  return objectives
    .map((o, i) => `<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanationText)} ${o.checkCompletion() ? "<span class='greentext'>Success!</span>" : "<span class='redtext'>Fail.</span>"}`)
    .join("<br>");
}

/**
 * antag_report(): every team's report, then the remaining antagonists sorted by round end category, each category in
 * its own panel with that category's header and footer
 */
export function antagReport(): string {
  const result: string[] = [];
  let antagonists = allAntags.filter((A) => A.owner);
  for (const T of allTeams) {
    result.push(T.roundendReport());
    antagonists = antagonists.filter((X) => X.getTeam() !== T);
    result.push(" ");
  }
  // cmp_antag_category: a stable, alphabetical sort
  antagonists.sort((a, b) => (a.roundendCategory < b.roundendCategory ? -1 : a.roundendCategory > b.roundendCategory ? 1 : 0));
  let currentCategory: string | null = null;
  let previous: AntagDatum | null = null;
  for (const A of antagonists) {
    if (!A.showInRoundend) continue;
    if (A.roundendCategory !== currentCategory) {
      if (previous) result.push(previous.roundendReportFooter(), "</div>");
      result.push("<div class='panel redborder'>", A.roundendReportHeader());
      currentCategory = A.roundendCategory;
      previous = A;
    }
    result.push(A.roundendReport(), "<br><br>");
  }
  if (antagonists.length) result.push(antagonists[antagonists.length - 1].roundendReportFooter(), "</div>");
  return result.join("");
}

/** /datum/antagonist/custom: made by the traitor panel, for custom objectives */
export class CustomAntag extends AntagDatum {
  override type = "/datum/antagonist/custom";
  override showNameInCheckAntagonists = true;
  private customTeam: AntagTeam | null = null;

  override createTeam(team: AntagTeam | null): void {
    this.customTeam = team;
  }

  override getTeam(): AntagTeam | null {
    return this.customTeam;
  }

  /** admin_add(): it needs a name first */
  override async adminAdd(newOwner: Mind, admin: Mob): Promise<void> {
    const customName = await prompts.text(admin, "Custom antag", "Custom antagonist name:", MAX_MESSAGE_LEN);
    if (!customName) return;
    this.name = customName;
    return super.adminAdd(newOwner, admin);
  }
}
registerAntag(CustomAntag);
