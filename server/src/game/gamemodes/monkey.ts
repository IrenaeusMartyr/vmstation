// The monkey mode, ported from gamemodes/monkey/monkey.dm: a few crewmembers carry Jungle Fever, and the
// infected monkeys win if one of them escapes to CentCom.
import { Stat } from "../../engine/mob";
import { world } from "../../engine/world";
import type { Mind } from "../mind";
import { Human } from "../mobs/human";
import { addMonkeyLeader, apeInfectees, checkMonkeyVictory, hasJungleFever } from "../antag/monkey";
import { SpecialRole } from "../antag/roles";
import { isStationLevel } from "../levels";
import { SSshuttle, ShuttleMode } from "../shuttle/emergency";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { GameMode, RoundConversion, registerGameMode, type RoundResult } from "./game_mode";

/** /datum/game_mode/monkey */
export class MonkeyMode extends GameMode {
  readonly name = "monkey";
  override type = "/datum/game_mode/monkey";
  readonly configTag = "monkey";
  override reportType = "monkey";
  override antagFlag = SpecialRole.Monkey;
  override falseReportWeight = 1;
  override requiredPlayers = 20;
  override requiredEnemies = 1;
  override recommendedEnemies = 1;
  override restrictedJobs = ["Cyborg", "AI"];
  override announceSpan = "Monkey";
  override announceText = "One or more crewmembers have been infected with Jungle Fever! Crew: Contain the outbreak. None of the infected monkeys may escape alive to CentCom. Monkeys: Ensure that your kind lives on! Rise up against your captors!";
  private readonly carriers: Mind[] = [];
  private readonly playersPerCarrier = 30;

  override preSetup(): boolean {
    const carriersToMake = Math.max(Math.round(this.numPlayers() / this.playersPerCarrier), 1);
    for (let j = 0; j < carriersToMake && this.antagCandidates.length; j++) {
      const carrier = pick(this.antagCandidates);
      this.carriers.push(carrier);
      carrier.specialRole = "Monkey Leader";
      carrier.restrictedRoles = [...this.restrictedJobs];
      log(LogCategory.Game, `${carrier.userkey} has been selected as a Jungle Fever carrier`);
      this.antagCandidates.splice(this.antagCandidates.indexOf(carrier), 1);
    }
    if (!this.carriers.length) {
      this.setupError = "No monkey candidates";
      return false;
    }
    return true;
  }

  override postSetup(): boolean {
    for (const carrier of this.carriers) addMonkeyLeader(carrier);
    return super.postSetup();
  }

  override checkFinished(forceEnding = false): boolean {
    if (SSshuttle.mode === ShuttleMode.Endgame || this.stationWasNuked) return true;
    if (this.roundConverted === RoundConversion.None) {
      for (const monkeyMind of apeInfectees()) {
        this.continuousSanityChecked = true;
        if (monkeyMind.current && monkeyMind.current.stat !== Stat.Dead) return false;
      }
      for (const H of world.instancesOf(Human)) {
        if (H.stat === Stat.Dead || !isStationLevel(H.z)) continue;
        if (H.mind && H.client && hasJungleFever(H)) return false;
      }
    }
    return super.checkFinished(forceEnding);
  }

  override setRoundResult(): RoundResult {
    const result = super.setRoundResult();
    result.modeResult = checkMonkeyVictory() ? "win - monkey win" : "loss - staff stopped the monkeys";
    return result;
  }

  override specialReport(): string {
    if (checkMonkeyVictory()) return "<div class='panel redborder'><span class='redtext big'>The monkeys have overthrown their captors! Eeek eeeek!!</span></div>";
    return "<div class='panel redborder'><span class='redtext big'>The staff managed to contain the monkey infestation!</span></div>";
  }

  override generateReport(): string {
    return `Reports of an ancient ${pick(["retrovirus", "flesh eating bacteria", "disease", "magical curse blamed on viruses", "banana blight"])} outbreak that turn humans into monkeys has been reported in your quadrant.  Any such infections may be treated with banana juice.  If an outbreak occurs, ensure the station is quarantined to prevent a largescale outbreak at CentCom.`;
  }
}
registerGameMode(MonkeyMode);
