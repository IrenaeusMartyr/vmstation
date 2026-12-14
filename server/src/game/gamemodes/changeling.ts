// The changeling mode, ported from gamemodes/changeling/changeling.dm: alien shapeshifters have infiltrated the
// crew. With enough of them they may share a team objective.
import type { Mind } from "../mind";
import type { Human } from "../mobs/human";
import { CHANGELING_TEAM_OBJECTIVES, Changeling, changelingRound } from "../antag/changeling";
import { SpecialRole } from "../antag/roles";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { gameOptions } from "./game_options";
import { GameMode, joinedPlayerCount, registerGameMode } from "./game_mode";

/** The chance of a team objective, per changeling */
const TEAM_OBJECTIVE_CHANCE_PER_LING = 20;

/** /datum/game_mode/changeling */
export class ChangelingMode extends GameMode {
  readonly name = "changeling";
  override type = "/datum/game_mode/changeling";
  readonly configTag = "changeling";
  override reportType = "changeling";
  override antagFlag = SpecialRole.Changeling;
  override falseReportWeight = 10;
  override restrictedJobs = ["AI", "Cyborg"];
  override protectedJobs = ["Security Officer", "Warden", "Detective", "Head of Security", "Captain"];
  override requiredPlayers = 15;
  override requiredEnemies = 1;
  override recommendedEnemies = 4;
  override rerollFriendly = true;
  override announceSpan = "green";
  override announceText = "Alien changelings have infiltrated the crew!\n<span class='green'>Changelings</span>: Accomplish the objectives assigned to you.\n<span class='notice'>Crew</span>: Root out and eliminate the changeling menace.";

  /** The changeling limit when CHANGELING_SCALING_COEFF is off */
  private static readonly CHANGELING_AMOUNT = 4;
  private readonly changelings: Mind[] = [];

  override preSetup(): boolean {
    this.restrictProtectedJobs();
    const players = this.numPlayers();
    const csc = gameOptions.changelingScalingCoeff;
    const numChangelings = csc
      ? Math.max(1, Math.min(Math.floor(players / (csc * 2)) + 2, Math.floor(players / csc)))
      : Math.max(1, Math.min(players, ChangelingMode.CHANGELING_AMOUNT));
    if (!this.antagCandidates.length) {
      this.setupError = "Not enough changeling candidates";
      return false;
    }
    for (let i = 0; i < numChangelings && this.antagCandidates.length; i++) {
      const changeling = this.antagPick(this.antagCandidates);
      this.antagCandidates.splice(this.antagCandidates.indexOf(changeling), 1);
      this.changelings.push(changeling);
      this.markAntagonist(changeling, SpecialRole.Changeling);
    }
    return true;
  }

  override postSetup(): boolean {
    // Decide whether the changelings get a team objective, handed out as they forge their objectives
    const possibleTeamObjectives = CHANGELING_TEAM_OBJECTIVES.filter((T) => this.changelings.length >= T.minLings);
    if (possibleTeamObjectives.length && prob(TEAM_OBJECTIVE_CHANCE_PER_LING * this.changelings.length)) {
      changelingRound.teamObjectiveType = pick(possibleTeamObjectives);
    }
    for (const changeling of this.changelings) {
      log(LogCategory.Game, `${changeling.userkey} has been selected as a changeling`);
      const datum = new Changeling();
      datum.teamMode = true;
      changeling.addAntagDatum(datum);
    }
    return super.postSetup();
  }

  /** make_antag_chance(): latejoiners can be changelings too, up to a cap */
  override makeAntagChance(character: Human): void {
    const csc = gameOptions.changelingScalingCoeff;
    const joined = joinedPlayerCount();
    const cap = Math.min(Math.floor(joined / (csc * 2)) + 2, Math.floor(joined / csc));
    if (this.changelings.length >= cap) return;
    if (this.changelings.length > cap - 2 && !prob(100 - csc * 2)) return;
    if (!this.latejoinEligible(character, SpecialRole.Changeling) || !character.mind) return;
    character.mind.addAntagDatum(new Changeling());
    this.changelings.push(character.mind);
  }

  override generateReport(): string {
    return `The Gorlex Marauders have announced the successful raid and destruction of Central Command containment ship #S-${rand(1111, 9999)}. This ship housed only a single prisoner - codenamed "Thing", and it was highly adaptive and extremely dangerous. We have reason to believe that the Thing has allied with the Syndicate, and you should note that likelihood of the Thing being sent to a station in this sector is highly likely. It may be in the guise of any crew member. Trust nobody - suspect everybody. Do not announce this to the crew, as paranoia may spread and inhibit workplace efficiency.`;
  }
}
registerGameMode(ChangelingMode);
