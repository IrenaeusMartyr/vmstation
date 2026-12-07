// The traitor modes, ported from gamemodes/traitor/traitor.dm, traitor/double_agents.dm, brother/traitor_bro.dm
// and changeling/traitor_chan.dm. All four pick traitors the same way; the others add their own antagonists.
import type { Human } from "../mobs/human";
import type { Mind } from "../mind";
import { AI } from "../mobs/silicon";
import { allAntags, type AntagDatum, AssassinateObjective, EscapeObjective } from "../antag/antag";
import { Traitor, rollCodewords } from "../antag/traitor";
import { MalfAntag } from "../antag/malf";
import { BrotherTeam, BloodBrother } from "../antag/brothers";
import { Changeling } from "../antag/changeling";
import { SpecialRole } from "../antag/roles";
import { prob, rand, shuffle } from "../util";
import { GameMode, registerGameMode } from "./game_mode";
import { gameOptions } from "./game_options";

/** /datum/game_mode/traitor */
export class TraitorMode extends GameMode {
  readonly name: string = "traitor";
  readonly configTag: string = "traitor";
  override reportType = "traitor";
  override antagFlag: SpecialRole = SpecialRole.Traitor;
  /** Reports of traitors are pretty common */
  override falseReportWeight = 20;
  /** Cyborgs are part of the AI: if it's a traitor, so are they */
  override restrictedJobs = ["Cyborg"];
  override protectedJobs = ["Security Officer", "Warden", "Detective", "Head of Security", "Captain"];
  override requiredPlayers = 0;
  override requiredEnemies = 1;
  override recommendedEnemies = 4;
  override rerollFriendly = true;
  override enemyMinimumAge = 0;
  override announceSpan = "danger";
  override announceText = "There are Syndicate agents on the station!\n<span class='danger'>Traitors</span>: Accomplish your objectives.\n<span class='notice'>Crew</span>: Do not let the traitors succeed!";

  /** The special role name the picked minds are given */
  protected traitorName = "traitor";
  protected readonly preTraitors: Mind[] = [];
  /** The traitor limit when TRAITOR_SCALING_COEFF is off */
  protected traitorsPossible = 4;
  /** Extra traitors for the modes built on this one */
  protected numModifier = 0;
  /** Whether the mode fails to start without a traitor */
  protected traitorsRequired = true;

  override preSetup(): boolean {
    this.restrictProtectedJobs();
    const players = this.numPlayers();
    const tsc = gameOptions.traitorScalingCoeff;
    const numTraitors = tsc
      ? Math.max(1, Math.min(Math.round(players / (tsc * 2)) + 2 + this.numModifier, Math.round(players / tsc) + this.numModifier))
      : Math.max(1, Math.min(players, this.traitorsPossible));
    for (let j = 0; j < numTraitors && this.antagCandidates.length; j++) {
      const traitor = this.antagPick(this.antagCandidates);
      this.preTraitors.push(traitor);
      this.markAntagonist(traitor, this.traitorName);
      this.antagCandidates.splice(this.antagCandidates.indexOf(traitor), 1);
    }
    if (this.traitorsRequired && !this.preTraitors.length) {
      this.setupError = "Not enough traitor candidates";
      return false;
    }
    return true;
  }

  override postSetup(): boolean {
    rollCodewords();
    for (const traitor of this.preTraitors) this.addTimer(() => traitor.addAntagDatum(this.newTraitorDatum(traitor)), rand(10, 100));
    super.postSetup();
    // Not ready until every traitor has their role
    this.gamemodeReady = false;
    this.addTimer(() => (this.gamemodeReady = true), 101);
    return true;
  }

  /** antag_datum: a traitor, or a traitor AI when the mind is in the AI core */
  protected newTraitorDatum(mind: Mind): AntagDatum {
    return mind.current instanceof AI ? new MalfAntag(mind.current) : new Traitor();
  }

  override makeAntagChance(character: Human): void {
    const tsc = gameOptions.traitorScalingCoeff;
    const joined = this.joinedPlayerCount();
    const cap = Math.min(Math.round(joined / (tsc * 2)) + 2 + this.numModifier, Math.round(joined / tsc) + this.numModifier);
    const count = traitorCount() + this.preTraitors.length;
    // The upper cap on latejoin antagonists
    if (count >= cap) return;
    if (count <= cap - 2 || prob(100 / (tsc * 2))) {
      if (this.latejoinEligible(character, SpecialRole.Traitor) && character.mind) this.addLatejoinTraitor(character.mind);
    }
  }

  /** add_latejoin_traitor() */
  protected addLatejoinTraitor(character: Mind): void {
    character.addAntagDatum(this.newTraitorDatum(character));
  }

  override generateReport(): string {
    return "Although more specific threats are commonplace, you should always remain vigilant for Syndicate agents aboard your station. Syndicate communications have implied that many Nanotrasen employees are Syndicate agents with hidden memories that may be activated at a moment's notice, so it's possible that these agents might not even know their positions.";
  }
}

/** SSticker.mode.traitors: every mind holding a traitor role */
function traitorCount(): number {
  return allAntags.filter((a) => a.owner && (a instanceof Traitor || a instanceof MalfAntag)).length;
}

/** /datum/game_mode/traitor/internal_affairs: every agent hunts the next one along the ring */
export class InternalAffairsMode extends TraitorMode {
  override readonly name = "Internal Affairs";
  override readonly configTag = "internal_affairs";
  override reportType = "internal_affairs";
  override falseReportWeight = 10;
  override requiredPlayers = 25;
  override requiredEnemies = 5;
  override recommendedEnemies = 8;
  override rerollFriendly = false;
  override antagFlag = SpecialRole.InternalAffairs;
  override announceText = "There are Nanotrasen Internal Affairs Agents trying to kill each other!\n<span class='danger'>IAA</span>: Eliminate your targets and protect yourself!\n<span class='notice'>Crew</span>: Stop the IAA agents before they can cause too much mayhem.";
  protected override traitorName = "Nanotrasen Internal Affairs Agent";
  protected override traitorsPossible = 10;
  protected override numModifier = 4;
  /** target_list: each agent's mark */
  private targetList = new Map<Mind, Mind>();
  /** late_joining_list: latejoin agents wait until there are enough of them to make a ring */
  private lateJoiningList: Mind[] = [];

  override postSetup(): boolean {
    this.targetList = ringOf(this.preTraitors);
    return super.postSetup();
  }

  protected override newTraitorDatum(mind: Mind): AntagDatum {
    const agent = new Traitor();
    agent.name = "Internal Affairs Agent";
    const target = this.targetList.get(mind);
    if (target) {
      agent.giveObjectives = false;
      const kill = new AssassinateObjective(agent);
      kill.target = target.current as Human | null;
      kill.explanation = `Assassinate ${target.name}, the ${target.assignedRole ?? "crewmember"}. They're an agent too, and someone is coming for you.`;
      agent.objectives.push(kill, new EscapeObjective(agent));
    }
    return agent;
  }

  protected override addLatejoinTraitor(character: Mind): void {
    this.checkPotentialAgents();
    if (this.lateJoiningList.length < rand(3, 4)) {
      this.lateJoiningList.push(character);
      return;
    }
    this.targetList = ringOf(shuffle(this.lateJoiningList));
    for (const traitor of this.targetList.keys()) {
      traitor.specialRole = this.traitorName;
      super.addLatejoinTraitor(traitor);
    }
    this.lateJoiningList = [];
  }

  /** check_potential_agents(): waiting agents who died or disconnected drop out */
  private checkPotentialAgents(): void {
    this.lateJoiningList = this.lateJoiningList.filter((m) => {
      const H = m.current;
      return !!H && H.isType("/mob/living/carbon/human") && H.stat !== 2 && !!H.client;
    });
  }

  override generateReport(): string {
    return "Nanotrasen denies any accusations of placing internal affairs agents onboard your station to eliminate inconvenient employees.  Any further accusations against CentCom for such actions will be met with a conversation with an official internal affairs agent.";
  }
}

/** Each mind's target is the next one in the list, and the last one's is the first */
function ringOf(agents: readonly Mind[]): Map<Mind, Mind> {
  const ring = new Map<Mind, Mind>();
  agents.forEach((m, i) => ring.set(m, agents[(i + 1) % agents.length]));
  return ring;
}

/** /datum/game_mode/traitor/bros: teams of blood brothers alongside the traitors */
export class TraitorBrothersMode extends TraitorMode {
  override readonly name = "traitor+brothers";
  override readonly configTag = "traitorbro";
  override restrictedJobs = ["AI", "Cyborg"];
  override announceText = "There are Syndicate agents and Blood Brothers on the station!\n<span class='danger'>Traitors</span>: Accomplish your objectives.\n<span class='danger'>Blood Brothers</span>: Accomplish your objectives.\n<span class='notice'>Crew</span>: Do not let the traitors or brothers succeed!";
  /** Only teams are possible */
  protected override traitorsRequired = false;
  private readonly preBrotherTeams: BrotherTeam[] = [];
  /** The team limit when BROTHER_SCALING_COEFF is off */
  private static readonly TEAM_AMOUNT = 2;
  private static readonly MIN_TEAM_SIZE = 2;

  override preSetup(): boolean {
    this.restrictProtectedJobs();
    const possibleBrothers = this.getPlayersForRole(SpecialRole.Brother);
    const bsc = gameOptions.brotherScalingCoeff;
    const numTeams = bsc ? Math.max(1, Math.round(this.numPlayers() / bsc)) : TraitorBrothersMode.TEAM_AMOUNT;
    for (let j = 1; j <= numTeams; j++) {
      if (possibleBrothers.length < TraitorBrothersMode.MIN_TEAM_SIZE || this.antagCandidates.length <= this.requiredEnemies) break;
      const team = new BrotherTeam();
      const teamSize = prob(10) ? Math.min(3, possibleBrothers.length) : 2;
      for (let k = 1; k <= teamSize; k++) {
        const bro = this.antagPick(possibleBrothers);
        possibleBrothers.splice(possibleBrothers.indexOf(bro), 1);
        const index = this.antagCandidates.indexOf(bro);
        if (index >= 0) this.antagCandidates.splice(index, 1);
        team.addMember(bro);
        this.markAntagonist(bro, "brother");
      }
      this.preBrotherTeams.push(team);
    }
    return super.preSetup();
  }

  override postSetup(): boolean {
    for (const team of this.preBrotherTeams) {
      team.pickMeetingArea();
      team.forgeBrotherObjectives();
      for (const M of team.members) M.addAntagDatum(new BloodBrother(), team);
      team.updateName();
    }
    return super.postSetup();
  }

  override generateReport(): string {
    return "It's Syndicate recruiting season. Be alert for potential Syndicate infiltrators, but also watch out for disgruntled employees trying to defect. Unlike Nanotrasen, the Syndicate prides itself in teamwork and will only recruit pairs that share a brotherly trust.";
  }
}

/** /datum/game_mode/traitor/changeling: changelings alongside the traitors */
export class TraitorChangelingMode extends TraitorMode {
  override readonly name = "traitor+changeling";
  override readonly configTag = "traitorchan";
  override reportType = "traitorchan";
  override falseReportWeight = 10;
  override restrictedJobs = ["AI", "Cyborg"];
  override requiredPlayers = 25;
  override requiredEnemies = 1;
  override recommendedEnemies = 3;
  override announceSpan = "Traitors and Changelings";
  override announceText = "There are alien creatures on the station along with some syndicate operatives out for their own gain! Do not let the changelings or the traitors succeed!";
  protected override traitorsPossible = 3;
  private readonly changelings: Mind[] = [];
  /** The changeling limit when CHANGELING_SCALING_COEFF is off */
  private static readonly CHANGELING_AMOUNT = 1;

  override canStart(readyPlayers: Parameters<GameMode["canStart"]>[0]): boolean {
    if (!super.canStart(readyPlayers)) return false;
    return this.getPlayersForRole(SpecialRole.Changeling).length >= this.requiredEnemies;
  }

  override preSetup(): boolean {
    this.restrictProtectedJobs();
    const possibleChangelings = this.getPlayersForRole(SpecialRole.Changeling);
    const players = this.numPlayers();
    const csc = gameOptions.changelingScalingCoeff;
    const numChangelings = csc
      ? Math.max(1, Math.min(Math.round(players / (csc * 4)) + 2, Math.round(players / (csc * 2))))
      : Math.max(1, Math.min(players, TraitorChangelingMode.CHANGELING_AMOUNT / 2));
    if (!possibleChangelings.length) return false;
    for (let j = 0; j < numChangelings && possibleChangelings.length; j++) {
      const changeling = this.antagPick(possibleChangelings);
      const index = this.antagCandidates.indexOf(changeling);
      if (index >= 0) this.antagCandidates.splice(index, 1);
      possibleChangelings.splice(possibleChangelings.indexOf(changeling), 1);
      this.markAntagonist(changeling, SpecialRole.Changeling);
      this.changelings.push(changeling);
    }
    return super.preSetup();
  }

  override postSetup(): boolean {
    for (const changeling of this.changelings) changeling.addAntagDatum(new Changeling());
    return super.postSetup();
  }

  override makeAntagChance(character: Human): void {
    const csc = gameOptions.changelingScalingCoeff;
    const joined = this.joinedPlayerCount();
    const cap = Math.min(Math.round(joined / (csc * 4)) + 2, Math.round(joined / (csc * 2)));
    if (this.changelings.length >= cap) {
      super.makeAntagChance(character);
      return;
    }
    if (this.changelings.length <= cap - 2 || prob(100 / (csc * 4))) {
      if (this.latejoinEligible(character, SpecialRole.Changeling) && character.mind) {
        character.mind.addAntagDatum(new Changeling());
        this.changelings.push(character.mind);
      }
    }
    if (character.destroyed) return;
    super.makeAntagChance(character);
  }

  override generateReport(): string {
    return "The Syndicate has started some experimental research regarding humanoid shapeshifting.  There are rumors that this technology will be field tested on a Nanotrasen station for infiltration purposes.  Be advised that support personel may also be deployed to defend these shapeshifters. Trust nobody - suspect everybody. Do not announce this to the crew, as paranoia may spread and inhibit workplace efficiency.";
  }
}

registerGameMode(TraitorMode);
registerGameMode(InternalAffairsMode);
registerGameMode(TraitorBrothersMode);
registerGameMode(TraitorChangelingMode);
