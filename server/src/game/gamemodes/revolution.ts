// The revolution modes, ported from gamemodes/revolution/revolution.dm: a few head revolutionaries try to
// overthrow the heads of staff. Extended revolution doesn't end when they win or lose; speedy revolution arms
// the station's nukes twenty minutes in.
import { world } from "../../engine/world";
import type { Mind } from "../mind";
import { Human } from "../mobs/human";
import { Monkey } from "../mobs/monkey";
import { HeadRevolutionary, RevolutionTeam } from "../antag/revolution";
import { MutinyObjective, consideredAfk, consideredAlive } from "../antag/objective";
import { SpecialRole } from "../antag/roles";
import { getLivingHeads, getLivingSec } from "../jobs";
import { isStationLevel } from "../levels";
import { SSshuttle } from "../shuttle/emergency";
import { log, LogCategory } from "../../log";
import { pick, shuffle } from "../util";
import { GameMode, NewsReport, registerGameMode, type RoundResult } from "./game_mode";
import { gameOptions } from "./game_options";

/** How the revolution ended, once it has */
enum RevolutionResult {
  Ongoing = 0,
  RevsWon = 1,
  HeadsWon = 2,
}

/** /datum/game_mode/revolution */
export class RevolutionMode extends GameMode {
  readonly name: string = "revolution";
  override type = "/datum/game_mode/revolution";
  readonly configTag: string = "revolution";
  override reportType = "revolution";
  override antagFlag = SpecialRole.Rev;
  override falseReportWeight = 10;
  override restrictedJobs = ["Security Officer", "Warden", "Detective", "AI", "Cyborg", "Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"];
  // Any head present
  override requiredJobs: Record<string, number>[] = [{ Captain: 1 }, { "Head of Personnel": 1 }, { "Head of Security": 1 }, { "Chief Engineer": 1 }, { "Research Director": 1 }, { "Chief Medical Officer": 1 }];
  override requiredPlayers = 30;
  override requiredEnemies = 2;
  override recommendedEnemies = 3;
  override enemyMinimumAge = 14;
  override announceSpan = "Revolution";
  override announceText = "Some crewmembers are attempting a coup!\n<span class='danger'>Revolutionaries</span>: Expand your cause and overthrow the heads of staff by execution or otherwise.\n<span class='notice'>Crew</span>: Prevent the revolutionaries from taking over the station.";

  protected finished = RevolutionResult.Ongoing;
  protected checkCounter = 0;
  private readonly maxHeadrevs = 3;
  private revolution: RevolutionTeam | null = null;
  private headrevCandidates: Mind[] = [];
  /** Whether the round ends once either side has won */
  protected endWhenHeadsDead = true;

  override preSetup(): boolean {
    this.restrictProtectedJobs();
    for (let i = 0; i < this.maxHeadrevs && this.antagCandidates.length; i++) {
      const lenin = this.antagPick(this.antagCandidates);
      this.antagCandidates.splice(this.antagCandidates.indexOf(lenin), 1);
      this.headrevCandidates.push(lenin);
      lenin.restrictedRoles = [...this.restrictedJobs];
    }
    if (this.headrevCandidates.length < this.requiredEnemies) {
      this.setupError = "Not enough headrev candidates";
      return false;
    }
    return true;
  }

  override postSetup(): boolean {
    const heads = getLivingHeads();
    const sec = getLivingSec();
    const weightedScore = Math.min(Math.max(Math.floor(heads.length - (8 - sec.length) / 3), 1), this.maxHeadrevs);
    // Anyone still in the lobby is replaced by someone who made it onto the station
    for (const revMind of [...this.headrevCandidates]) {
      if (revMind.current) continue;
      this.headrevCandidates.splice(this.headrevCandidates.indexOf(revMind), 1);
      for (const lenin of shuffle([...this.antagCandidates])) {
        this.antagCandidates.splice(this.antagCandidates.indexOf(lenin), 1);
        // Don't make the same mistake again
        if (!lenin.current) continue;
        // Don't make the head of security a replacement head revolutionary; they can still be another antagonist
        if (this.restrictedJobs.includes(lenin.assignedRole ?? "")) {
          this.antagCandidates.push(lenin);
          continue;
        }
        this.headrevCandidates.push(lenin);
        break;
      }
    }
    while (weightedScore < this.headrevCandidates.length) {
      const trotsky = pick(this.headrevCandidates);
      this.antagCandidates.push(trotsky);
      this.headrevCandidates.splice(this.headrevCandidates.indexOf(trotsky), 1);
    }
    this.revolution = new RevolutionTeam();
    for (const revMind of this.headrevCandidates) {
      log(LogCategory.Game, `${revMind.userkey} has been selected as a head rev`);
      const newHead = new HeadRevolutionary();
      newHead.giveFlash = true;
      newHead.giveHud = true;
      newHead.removeClumsy = true;
      revMind.addAntagDatum(newHead, this.revolution);
    }
    this.revolution.updateObjectives();
    this.revolution.updateHeads();
    SSshuttle.registerHostileEnvironment(this);
    return super.postSetup();
  }

  override process(): void {
    this.checkCounter++;
    if (this.checkCounter >= 5) {
      if (this.finished === RevolutionResult.Ongoing) this.checkWin();
      this.checkCounter = 0;
    }
  }

  override checkWin(): boolean {
    if (this.checkRevVictory()) this.finished = RevolutionResult.RevsWon;
    else if (this.checkHeadsVictory()) this.finished = RevolutionResult.HeadsWon;
    return false;
  }

  override checkFinished(forceEnding = false): boolean {
    if (gameOptions.continuous.has("revolution")) {
      if (this.finished !== RevolutionResult.Ongoing) SSshuttle.clearHostileEnvironment(this);
      return super.checkFinished(forceEnding);
    }
    if (this.finished !== RevolutionResult.Ongoing && this.endWhenHeadsDead) return true;
    return super.checkFinished(forceEnding);
  }

  /** check_rev_victory(): every mutiny objective done */
  private checkRevVictory(): boolean {
    return (this.revolution?.objectives ?? []).every((O) => !(O instanceof MutinyObjective) || O.checkCompletion());
  }

  /** check_heads_victory(): no head revolutionary left alive and active on the station */
  private checkHeadsVictory(): boolean {
    for (const revMind of this.revolution?.headRevolutionaries() ?? []) {
      const T = revMind.current?.getTurf();
      if (consideredAfk(revMind) || !consideredAlive(revMind) || !T || !isStationLevel(T.z)) continue;
      if (revMind.current instanceof Human || revMind.current instanceof Monkey) return false;
    }
    return true;
  }

  override setRoundResult(): RoundResult {
    const result = super.setRoundResult();
    if (this.finished === RevolutionResult.RevsWon) {
      result.modeResult = "win - heads killed";
      result.newsReport = NewsReport.RevsWin;
    } else if (this.finished === RevolutionResult.HeadsWon) {
      result.modeResult = "loss - rev heads killed";
      result.newsReport = NewsReport.RevsLose;
    }
    return result;
  }

  override specialReport(): string {
    if (this.finished === RevolutionResult.RevsWon) return "<div class='panel redborder'><span class='redtext big'>The heads of staff were killed or exiled! The revolutionaries win!</span></div>";
    if (this.finished === RevolutionResult.HeadsWon) return "<div class='panel redborder'><span class='redtext big'>The heads of staff managed to stop the revolution!</span></div>";
    return "";
  }

  override generateReport(): string {
    return "Employee unrest has spiked in recent weeks, with several attempted mutinies on heads of staff. Some crew have been observed using flashbulb devices to blind their colleagues, who then follow their orders without question and work towards dethroning departmental leaders. Watch for behavior such as this with caution. If the crew attempts a mutiny, you and your heads of staff are fully authorized to execute them using lethal weaponry - they will be later cloned and interrogated at Central Command.";
  }
}

/** /datum/game_mode/revolution/extended: the round goes on after the revolution is decided */
export class ExtendedRevolutionMode extends RevolutionMode {
  override readonly name = "extended_revolution";
  override type = "/datum/game_mode/revolution/extended";
  override readonly configTag = "extended_revolution";
  protected override endWhenHeadsDead = false;
}

/** /datum/game_mode/revolution/speedy: twenty minutes in, every idle nuke on the station starts counting down */
export class SpeedyRevolutionMode extends RevolutionMode {
  override readonly name = "speedy_revolution";
  override type = "/datum/game_mode/revolution/speedy";
  override readonly configTag = "speedy_revolution";
  protected override endWhenHeadsDead = false;
  private endtime = 0;
  private nukesArmed = false;

  override preSetup(): boolean {
    this.endtime = world.time + 20 * 60 * 1000;
    return super.preSetup();
  }

  override process(): void {
    super.process();
    if (this.checkCounter === 0 && world.time > this.endtime && !this.nukesArmed) {
      this.nukesArmed = true;
      world.events.emit("speedyRevolutionNukes");
    }
  }
}

registerGameMode(RevolutionMode);
registerGameMode(ExtendedRevolutionMode);
registerGameMode(SpeedyRevolutionMode);
