// Blood brothers, ported from modules/antagonists/brother/brother.dm: teams of two or three with shared
// objectives and no uplink, who know each other from the start.
import { escapeHtml } from "../../engine/atom";
import { AntagDatum, AntagTeam, HijackStance, printPlayer, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud } from "./antag_hud";
import { AssassinateObjective, DestroyObjective, EscapeObjective, HijackObjective, MaroonObjective, StealObjective, activeAIs, type Objective } from "./objective";
import { SpecialRole } from "./roles";
import { gameOptions } from "../gamemodes/game_options";
import { joinedPlayerCount } from "../gamemodes/game_mode";
import { pick, prob } from "../util";
import { world } from "../../engine/world";
import { Stat, type Mob } from "../../engine/mob";
import { Living } from "../mobs/living";
import type { Mind } from "../mind";
import { prompts } from "../input";
import { messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { SSticker } from "../ticker";

/** The places a team can be told to meet. Each one is only given out once */
const meetingAreas = ["The Bar", "Dorms", "Escape Dock", "Arrivals", "Holodeck", "Primary Tool Storage", "Recreation Area", "Chapel", "Library"];

/** /datum/team/brother_team */
export class BrotherTeam extends AntagTeam {
  override name = "brotherhood";
  override memberName = "blood brother";
  meetingArea: string | null = null;

  protected override get hasHud(): boolean {
    return true;
  }

  protected override get hudIconState(): string {
    return "brother";
  }

  override antagListingName(): string {
    return `${escapeHtml(this.name)} blood brothers`;
  }

  override isSolo(): boolean {
    return false;
  }

  /** pick_meeting_area() */
  pickMeetingArea(): void {
    if (!meetingAreas.length) return;
    this.meetingArea = pick(meetingAreas);
    meetingAreas.splice(meetingAreas.indexOf(this.meetingArea), 1);
  }

  /** update_name(): the members' last names */
  updateName(): void {
    this.name = this.members.map((M) => (M.name ?? "").split(" ").pop()).join(" & ");
  }

  override roundendReport(): string {
    const parts = [`<span class='header'>The blood brothers of ${escapeHtml(this.name)} were:</span>`];
    for (const M of this.members) parts.push(printPlayer(M));
    let win = true;
    this.objectives.forEach((objective, i) => {
      const done = objective.checkCompletion();
      if (!done) win = false;
      parts.push(`<B>Objective #${i + 1}</B>: ${escapeHtml(objective.explanationText)} ${done ? "<span class='greentext'>Success!</span>" : "<span class='redtext'>Fail.</span>"}`);
    });
    parts.push(win ? "<span class='greentext'>The blood brothers were successful!</span>" : "<span class='redtext'>The blood brothers have failed!</span>");
    return `<div class='panel redborder'>${parts.join("<br>")}</div>`;
  }

  /** add_objective(): shared by the team, with a target nobody in it is already after */
  private addObjective(O: Objective, needsTarget = false): void {
    O.team = this;
    if (needsTarget) O.findTarget([this]);
    O.updateExplanationText();
    this.objectives.push(O);
  }

  /** forge_brother_objectives() */
  forgeBrotherObjectives(): void {
    this.objectives = [];
    const isHijacker = prob(10);
    const count = Math.max(1, gameOptions.brotherObjectivesAmount + (this.members.length > 2 ? 1 : 0) - (isHijacker ? 1 : 0));
    for (let i = 1; i <= count; i++) this.forgeSingleObjective();
    if (isHijacker) {
      if (!this.objectives.some((O) => O instanceof HijackObjective)) this.addObjective(new HijackObjective());
    } else if (!this.objectives.some((O) => O instanceof EscapeObjective)) this.addObjective(new EscapeObjective());
  }

  /** forge_single_objective() */
  private forgeSingleObjective(): void {
    if (!prob(50)) {
      this.addObjective(new StealObjective(), true);
      return;
    }
    if (activeAIs().length && prob(100 / Math.max(1, joinedPlayerCount()))) this.addObjective(new DestroyObjective(), true);
    else if (prob(30)) this.addObjective(new MaroonObjective(), true);
    else this.addObjective(new AssassinateObjective(), true);
  }
}

/** /datum/antagonist/brother */
export class BloodBrother extends AntagDatum {
  override type = "/datum/antagonist/brother";
  protected override greetSound = "sound/ambience/antag/tatoralert";
  override name = "Brother";
  override jobRank = SpecialRole.Brother;
  protected override antagMoodlet = "focused";
  override canHijack = HijackStance.Hijacker;
  private readonly specialRole = SpecialRole.Brother;
  private team: BrotherTeam | null = null;

  override createTeam(team: AntagTeam | null): void {
    if (team instanceof BrotherTeam) this.team = team;
  }

  override getTeam(): BrotherTeam | null {
    return this.team;
  }

  override onGain(): void {
    if (this.owner) SSticker.mode?.brothers.push(this.owner);
    if (this.team) this.objectives.push(...this.team.objectives);
    if (this.owner) this.owner.specialRole = this.specialRole;
    // finalize_brother(): the hidden brother HUD, which removal never leaves
    joinAntagHud(AntagHudKind.Brother, this.owner?.current ?? null, "brother");
    if (this.greetSound) this.owner?.current?.client?.playSoundLocal({ file: this.greetSound, volume: 100 });
    super.onGain();
  }

  override onRemoval(): void {
    const brothers = SSticker.mode?.brothers;
    if (brothers && this.owner && brothers.includes(this.owner)) brothers.splice(brothers.indexOf(this.owner), 1);
    this.owner?.current?.toChat(`<span class='userdanger'>You are no longer the ${this.specialRole}!</span>`);
    if (this.owner) this.owner.specialRole = null;
    super.onRemoval();
  }

  /** admin_add(): the admin picks the other brother from the living, and the two get a team of their own */
  override adminAdd(newOwner: Mind, admin: Mob): Promise<void> {
    return this.adminAddBrother(newOwner, admin);
  }

  private async adminAddBrother(newOwner: Mind, admin: Mob): Promise<void> {
    const candidates = new Map<string, Mind>();
    for (const L of world.mobs) {
      if (!(L instanceof Living) || L.stat === Stat.Dead || !L.mind || L.mind === newOwner || !this.canBeOwned(L.mind)) continue;
      candidates.set(L.mind.name ?? "", L.mind);
    }
    const choice = await prompts.choose(admin, "Choose the blood brother.", [...candidates.keys()]);
    if (!choice) return;
    const bro = candidates.get(choice)!;
    const T = new BrotherTeam();
    T.addMember(newOwner);
    T.addMember(bro);
    T.pickMeetingArea();
    T.forgeBrotherObjectives();
    newOwner.addAntagDatum(new BloodBrother(), T);
    bro.addAntagDatum(new BloodBrother(), T);
    T.updateName();
    messageAdminsHtml(`${escapeHtml(keyName(admin))} made ${escapeHtml(keyName(newOwner.current))} and ${escapeHtml(keyName(bro.current))} into blood brothers.`);
    log(LogCategory.Admin, `${keyName(admin)} made ${keyName(newOwner.current)} and ${keyName(bro.current)} into blood brothers.`);
  }

  override antagPanelData(): string {
    return `Conspirators : ${this.getBrotherNames()}]`;
  }

  /** get_brother_names(): "A, B and C" */
  private getBrotherNames(): string {
    const brothers = (this.team?.members ?? []).filter((M) => M !== this.owner);
    let text = "";
    brothers.forEach((M, i) => {
      text += M.name ?? "";
      if (i === brothers.length - 2) text += " and ";
      else if (i !== brothers.length - 1) text += ", ";
    });
    return text;
  }

  /** give_meeting_area() */
  private giveMeetingArea(): void {
    const current = this.owner?.current;
    if (!current || !this.team?.meetingArea) return;
    current.toChat(`<B>Your designated meeting area:</B> ${escapeHtml(this.team.meetingArea)}`);
    this.antagMemory += `<b>Meeting Area</b>: ${escapeHtml(this.team.meetingArea)}<br>`;
  }

  override greet(): void {
    const current = this.owner?.current;
    if (!current) return;
    current.toChat(`<span class='alertsyndie'>You are the ${escapeHtml(this.owner?.specialRole ?? "")} of ${escapeHtml(this.getBrotherNames())}.</span>`);
    current.toChat(`The Syndicate only accepts those that have proven themselves. Prove yourself and prove your ${this.team?.memberName ?? "blood brother"}s by completing your objectives together!`);
    this.owner?.announceObjectives();
    this.giveMeetingArea();
  }
}
registerAntag(BloodBrother);
