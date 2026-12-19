// The devil modes, ported from gamemodes/devil: devils buying the crew's souls, and the devil agents variant in
// which each devil also races a rival to own the most souls.
import type { Mind } from "../mind";
import { Devil, OutsellObjective, addDevilObjectives, makeDevil } from "../antag/devil";
import { SpecialRole } from "../antag/roles";
import { Human } from "../mobs/human";
import { log, LogCategory } from "../../log";
import { gameOptions } from "./game_options";
import { GameMode, registerGameMode } from "./game_mode";

/** The objectives every roundstart devil is handed */
const DEVIL_OBJECTIVE_COUNT = 2;

/** /datum/game_mode/devil */
export class DevilMode extends GameMode {
  readonly name: string = "devil";
  override type = "/datum/game_mode/devil";
  readonly configTag: string = "devil";
  override reportType = "devil";
  override antagFlag = SpecialRole.Devil;
  override falseReportWeight = 1;
  override protectedJobs = ["Lawyer", "Curator", "Chaplain", "Head of Security", "Captain", "AI"];
  override requiredPlayers = 0;
  override requiredEnemies = 1;
  override recommendedEnemies = 4;
  override rerollFriendly = true;
  override enemyMinimumAge = 0;
  override announceText = "There are devils onboard the station!\n<span class='danger'>Devils</span>: Purchase souls and tempt the crew to sin!\n<span class='notice'>Crew</span>: Resist the lure of sin and remain pure!";

  /** The devil limit when TRAITOR_SCALING_COEFF is off */
  protected traitorsPossible = 4;
  /** Extra devils on top of the scaled count */
  protected numModifier = 0;
  protected minimumDevils = 1;
  protected readonly devils: Mind[] = [];

  override preSetup(): boolean {
    this.restrictProtectedJobs();
    const players = this.numPlayers();
    const tsc = gameOptions.traitorScalingCoeff;
    const numDevils = tsc
      ? Math.max(this.minimumDevils, Math.min(Math.floor(players / (tsc * 3)) + 2 + this.numModifier, Math.floor(players / (tsc * 1.5)) + this.numModifier))
      : Math.max(this.minimumDevils, Math.min(players, this.traitorsPossible));
    for (let j = 0; j < numDevils && this.antagCandidates.length; j++) {
      const devil = this.antagPick(this.antagCandidates);
      this.antagCandidates.splice(this.antagCandidates.indexOf(devil), 1);
      this.devils.push(devil);
      this.markAntagonist(devil, SpecialRole.Devil);
      log(LogCategory.Game, `${devil.userkey} has been selected as a ${SpecialRole.Devil}`);
    }
    if (this.devils.length >= this.requiredEnemies) return true;
    this.setupError = "Not enough devil candidates";
    return false;
  }

  override postSetup(): boolean {
    for (const devil of this.devils) this.postSetupFinalize(devil);
    return super.postSetup();
  }

  /** Roundstart devils are ascendable */
  private postSetupFinalize(devil: Mind): void {
    if (!(devil.current instanceof Human)) return;
    makeDevil(devil.current, true);
    this.addDevilObjectives(devil, DEVIL_OBJECTIVE_COUNT);
  }

  protected addDevilObjectives(devil: Mind, quantity: number): void {
    addDevilObjectives(devil, quantity);
  }

  override generateReport(): string {
    return "Infernal creatures have been seen nearby offering great boons in exchange for souls.  This is considered theft against Nanotrasen, as all employment contracts contain a lien on the employee's soul.  If anyone sells their soul in error, contact an attorney to overrule the sale.  Be warned that if the devil purchases enough souls, a gateway to hell may open.";
  }
}

/** /datum/game_mode/devil/devil_agents: every devil is set against the next one in line */
export class DevilAgentsMode extends DevilMode {
  override readonly name = "Devil Agents";
  override type = "/datum/game_mode/devil/devil_agents";
  override readonly configTag = "devil_agents";
  override requiredPlayers = 25;
  override requiredEnemies = 3;
  override recommendedEnemies = 8;
  override rerollFriendly = false;
  protected override traitorsPossible = 10;
  protected override numModifier = 4;
  protected override minimumDevils = 3;
  override announceText = "There are devil agents onboard the station, trying to outbid each other!\n<span class='danger'>Devils</span>: Purchase souls and interfere with your rivals!\n<span class='notice'>Crew</span>: Resist the lure of sin and remain pure!";

  /** Each devil's rival */
  private readonly devilTargets = new Map<Mind, Mind>();

  override postSetup(): boolean {
    this.devils.forEach((devil, i) => this.devilTargets.set(devil, this.devils[(i + 1) % this.devils.length]));
    return super.postSetup();
  }

  protected override addDevilObjectives(devil: Mind, quantity: number): void {
    super.addDevilObjectives(devil, quantity - this.giveOutsellObjective(devil));
  }

  /** give_outsell_objective(): the number of objectives it added */
  private giveOutsellObjective(devil: Mind): number {
    const targetMind = this.devilTargets.get(devil);
    if (!targetMind) return 0;
    const outsell = new OutsellObjective(devil);
    outsell.target = targetMind;
    outsell.updateExplanationText();
    // As in the original, the objective lands in the rival's datum, not this devil's
    targetMind.hasAntagDatum(Devil)?.objectives.push(outsell);
    return 1;
  }
}

registerGameMode(DevilMode);
registerGameMode(DevilAgentsMode);
