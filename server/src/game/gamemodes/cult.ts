// The cult mode, ported from gamemodes/cult/cult.dm: a few crewmembers start in the cult of Nar'Sie.
import type { Mind } from "../mind";
import { Cultist, checkCultVictory, cultState, equipCultist, setupCultObjectives } from "../antag/cult";
import { SpecialRole } from "../antag/roles";
import { Human } from "../mobs/human";
import { prob } from "../util";
import { GameMode, NewsReport, registerGameMode, type RoundResult } from "./game_mode";

/** Roughly one cultist at roundstart per this many players */
const CULT_SCALING_COEFFICIENT = 9.3;

/** /datum/game_mode/cult */
export class CultMode extends GameMode {
  readonly name = "cult";
  override type = "/datum/game_mode/cult";
  readonly configTag = "cult";
  override reportType = "cult";
  override antagFlag = SpecialRole.Cultist;
  override falseReportWeight = 10;
  override restrictedJobs = ["Chaplain", "AI", "Cyborg", "Security Officer", "Warden", "Detective", "Head of Security", "Captain", "Head of Personnel"];
  override protectedJobs: string[] = [];
  override requiredPlayers = 29;
  override requiredEnemies = 4;
  override recommendedEnemies = 4;
  override enemyMinimumAge = 14;
  override announceSpan = "cult";
  override announceText = "Some crew members are trying to start a cult to Nar'Sie!\n<span class='cult'>Cultists</span>: Carry out Nar'Sie's will.\n<span class='notice'>Crew</span>: Prevent the cult from expanding and drive it out.";

  /** cultists_to_cult: the minds picked in pre_setup() */
  private readonly cultistsToCult: Mind[] = [];

  override preSetup(): boolean {
    this.restrictProtectedJobs();
    const players = this.numPlayers();
    this.recommendedEnemies = 1 + Math.floor(players / CULT_SCALING_COEFFICIENT);
    // How close the population is to adding another cultist, as a percentage
    const remaining = (players % CULT_SCALING_COEFFICIENT) * 10;
    if (prob(remaining)) this.recommendedEnemies++;
    for (let i = 0; i < this.recommendedEnemies && this.antagCandidates.length; i++) {
      const cultist = this.antagPick(this.antagCandidates);
      this.antagCandidates.splice(this.antagCandidates.indexOf(cultist), 1);
      this.cultistsToCult.push(cultist);
      this.markAntagonist(cultist, SpecialRole.Cultist);
    }
    if (this.cultistsToCult.length >= this.requiredEnemies) return true;
    this.setupError = "Not enough cultist candidates";
    return false;
  }

  override postSetup(): boolean {
    cultState.active = true;
    cultState.sacrificed = false;
    cultState.summoned = false;
    for (const mind of this.cultistsToCult) {
      if (!mind.addAntagDatum(new Cultist())) continue;
      if (mind.current instanceof Human) equipCultist(mind.current);
    }
    // Wait until every cultist is in, so none of them is picked as the sacrifice
    setupCultObjectives();
    return super.postSetup();
  }

  override setRoundResult(): RoundResult {
    const result = super.setRoundResult();
    if (checkCultVictory()) {
      result.modeResult = "win - cult win";
      result.newsReport = NewsReport.CultSummon;
    } else {
      result.modeResult = "loss - staff stopped the cult";
      result.newsReport = NewsReport.CultFailure;
    }
    return result;
  }

  override generateReport(): string {
    return "Some stations in your sector have reported evidence of blood sacrifice and strange magic. Ties to the Wizards' Federation have been proven not to exist, and many employees have disappeared; even Central Command employees light-years away have felt strange presences and at times hysterical compulsions. Interrogations point towards this being the work of the cult of Nar'Sie. If evidence of this cult is discovered aboard your station, extreme caution and extreme vigilance must be taken going forward, and all resources should be devoted to stopping this cult. Note that holy water seems to weaken and eventually return the minds of cultists that ingest it, and mindshield implants will prevent conversion altogether.";
  }
}
registerGameMode(CultMode);
