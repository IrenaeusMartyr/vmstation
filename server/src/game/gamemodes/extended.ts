// The extended modes, ported from gamemodes/extended/extended.dm: no antagonists at roundstart. Secret extended
// keeps that a secret; announced extended tells everyone, and authorizes every station goal.
import { priorityAnnounce } from "../announce";
import { stationName } from "../station_name";
import { GOAL_TYPES, stationGoals } from "../station_goals/goals";
import { GameMode, registerGameMode } from "./game_mode";

/** /datum/game_mode/extended */
export class SecretExtendedMode extends GameMode {
  readonly name: string = "secret extended";
  override type = "/datum/game_mode/extended";
  readonly configTag: string = "secret_extended";
  override reportType = "extended";
  override falseReportWeight = 5;
  override requiredPlayers = 0;
  override announceSpan = "notice";
  override announceText = "Just have fun and enjoy the game!";

  override preSetup(): boolean {
    return true;
  }

  override generateReport(): string {
    return "The transmission mostly failed to mention your sector. It is possible that there is nothing in the Syndicate that could threaten your station during this shift.";
  }
}

/** /datum/game_mode/extended/announced */
export class ExtendedMode extends SecretExtendedMode {
  override readonly name = "extended";
  override type = "/datum/game_mode/extended/announced";
  override readonly configTag = "extended";
  override falseReportWeight = 0;

  /** Every station goal, all reported at once */
  override generateStationGoals(): void {
    for (const T of GOAL_TYPES) {
      const G = new T();
      stationGoals.push(G);
      G.onReport();
    }
  }

  override sendIntercept(): void {
    priorityAnnounce(`Thanks to the tireless efforts of our security and intelligence divisions, there are currently no credible threats to ${stationName()}. All station construction projects have been authorized. Have a secure shift!`, "Security Report", "sound/ai/commandreport");
  }
}

registerGameMode(SecretExtendedMode);
registerGameMode(ExtendedMode);
