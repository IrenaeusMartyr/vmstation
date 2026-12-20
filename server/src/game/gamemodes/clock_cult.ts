// The clockwork cult mode, ported from gamemodes/clock_cult/clock_cult.dm: a handful of servants of Ratvar start
// on Reebe and must defend the Ark of the Clockwork Justiciar until it activates.
import type { Mind } from "../mind";
import type { Turf } from "../../engine/turf";
import { Human } from "../mobs/human";
import { addServant, clockState, equipServant, loadReebe } from "../antag/clockcult";
import { SpecialRole } from "../antag/roles";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pickNTake } from "../util";
import { GameMode, NewsReport, registerGameMode, type RoundResult } from "./game_mode";

/** Every roundstart has at least this many servants */
const BASE_SERVANTS = 4;
const MAX_SERVANTS = 8;
/** One more servant for every ten players above thirty */
const SERVANT_POPULATION_THRESHOLD = 30;
const PLAYERS_PER_EXTRA_SERVANT = 10;
/** The Ark waits thirty minutes plus one per five players, to a maximum of thirty-five */
const BASE_ARK_MINUTES = 3000;
const MAX_ARK_MINUTES = 3500;
const PLAYERS_PER_ARK_MINUTE = 5;

/** /datum/game_mode/clockwork_cult */
export class ClockworkCultMode extends GameMode {
  readonly name = "clockwork cult";
  override type = "/datum/game_mode/clockwork_cult";
  readonly configTag = "clockwork_cult";
  override reportType = "clockwork_cult";
  override antagFlag = SpecialRole.ServantOfRatvar;
  override falseReportWeight = 10;
  override requiredPlayers = 24;
  override requiredEnemies = 4;
  override recommendedEnemies = 4;
  override enemyMinimumAge = 14;
  // Silicons can eventually be converted
  override protectedJobs = ["AI", "Cyborg", "Security Officer", "Warden", "Detective", "Head of Security", "Captain"];
  override restrictedJobs = ["Chaplain", "Captain"];
  override announceSpan = "brass";
  override announceText = "Servants of Ratvar are trying to summon the Justiciar!\n<span class='brass'>Servants</span>: Construct defenses to protect the Ark. Sabotage the station!\n<span class='notice'>Crew</span>: Stop the servants before they can summon the Clockwork Justiciar.";

  private readonly servantsToServe: Mind[] = [];
  /** In minutes, how long the Ark waits before it activates */
  private arkTime = BASE_ARK_MINUTES;

  override preSetup(): boolean {
    if (!loadReebe()) {
      messageAdmins("Reebe failed to load!");
      log(LogCategory.Game, "Reebe failed to load!");
      this.setupError = "Reebe failed to load";
      return false;
    }
    clockState.modeActive = true;
    this.restrictProtectedJobs();
    const players = this.numPlayers();
    let starterServants = BASE_SERVANTS;
    if (players > SERVANT_POPULATION_THRESHOLD) starterServants += Math.floor((players - SERVANT_POPULATION_THRESHOLD) / PLAYERS_PER_EXTRA_SERVANT);
    starterServants = Math.min(starterServants, MAX_SERVANTS);
    for (; starterServants > 0 && this.antagCandidates.length; starterServants--) {
      const servant = this.antagPick(this.antagCandidates);
      this.antagCandidates.splice(this.antagCandidates.indexOf(servant), 1);
      this.servantsToServe.push(servant);
      servant.assignedRole = SpecialRole.ServantOfRatvar;
      servant.specialRole = SpecialRole.ServantOfRatvar;
    }
    // Servants have no job, so the ticker spawns them straight onto Reebe
    this.spreadOverSpawns((mind, spawn) => this.preassignedSpawns.set(mind, spawn));
    this.arkTime = Math.min(BASE_ARK_MINUTES + Math.round(players / PLAYERS_PER_ARK_MINUTE), MAX_ARK_MINUTES);
    return true;
  }

  override postSetup(): boolean {
    this.spreadOverSpawns((servant, spawn) => {
      log(LogCategory.Game, `${servant.userkey} was made an initial servant of Ratvar`);
      const L = servant.current;
      if (!L) return;
      L.forceMove(spawn);
      this.greetServant(servant);
      if (L instanceof Human) equipServant(L);
      addServant(L, true);
    });
    clockState.ark?.finalCountdown(this.arkTime);
    return super.postSetup();
  }

  /** Hands out the servant spawns, cycling through them again once all are used */
  private spreadOverSpawns(place: (servant: Mind, spawn: Turf) => void): void {
    let spawns: Turf[] = [];
    for (const servant of this.servantsToServe) {
      if (!spawns.length) spawns = [...clockState.servantSpawns];
      const spawn = pickNTake(spawns);
      if (spawn) place(servant, spawn);
    }
  }

  /** greet_servant() */
  private greetServant(servant: Mind): void {
    const M = servant.current;
    if (!M) return;
    M.toChat("<span class='bold large_brass'>You are a servant of Ratvar, the Clockwork Justiciar!</span>");
    M.toChat(`<span class='brass'>You have approximately <b>${this.arkTime}</b> minutes until the Ark activates.</span>`);
    M.toChat("<span class='brass'>Unlock <b>Script</b> scripture by converting a new servant.</span>");
    M.toChat("<span class='brass'><b>Application</b> scripture will be unlocked halfway until the Ark's activation.</span>");
    M.client?.playSoundLocal({ file: "sound/ambience/antag/clockcultalr.ogg", volume: 100 });
  }

  override checkFinished(forceEnding = false): boolean {
    // Doesn't end until the Ark is destroyed or completed
    if (clockState.ark && !clockState.ratvarAwakens) return false;
    return super.checkFinished(forceEnding);
  }

  override setRoundResult(): RoundResult {
    const result = super.setRoundResult();
    if (clockState.gatewayActivated) {
      result.newsReport = NewsReport.ClockSummon;
      result.modeResult = "win - servants completed their objective (summon ratvar)";
    } else {
      result.newsReport = NewsReport.CultFailure;
      result.modeResult = "loss - servants failed their objective (summon ratvar)";
    }
    return result;
  }

  override generateReport(): string {
    return "Bluespace monitors near your sector have detected a continuous stream of patterned fluctuations since the station was completed. It is most probable that a powerful entity from a very far distance away is using to the station as a vector to cross that distance through bluespace. The theoretical power required for this would be monumental, and if the entity is hostile, it would need to rely on a single central power source - disrupting or destroying that power source would be the best way to prevent said entity from causing harm to company personnel or property.\n\nKeep a sharp on any crew that appear to be oddly-dressed or using what appear to be magical powers, as these crew may be defectors working for this entity and utilizing highly-advanced technology to cross the great distance at will. If they should turn out to be a credible threat, the task falls on you and your crew to dispatch it in a timely manner.";
  }
}
registerGameMode(ClockworkCultMode);
