// The wizard mode, ported from gamemodes/wizard/wizard.dm: a wizard from the Space Wizards Federation attacks the
// station, and the round ends once every wizard is properly dead.
import { Living } from "../mobs/living";
import { Stat } from "../../engine/mob";
import { world } from "../../engine/world";
import type { Mind } from "../mind";
import { Wizard, wizardStart } from "../antag/wizard";
import { SpecialRole } from "../antag/roles";
import { Phylactery } from "../spells/wizard_spells2";
import { SSevents } from "../events/events";
import { namesFile } from "../strings";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { GameMode, registerGameMode } from "./game_mode";

/** /datum/game_mode/wizard */
export class WizardMode extends GameMode {
  readonly name = "wizard";
  override type = "/datum/game_mode/wizard";
  readonly configTag = "wizard";
  override reportType = "wizard";
  override antagFlag = SpecialRole.Wizard;
  override falseReportWeight = 10;
  override requiredPlayers = 20;
  override requiredEnemies = 1;
  override recommendedEnemies = 1;
  override enemyMinimumAge = 14;
  override roundEndsWithAntagDeath = true;
  override announceSpan = "danger";
  override announceText = "There is a space wizard attacking the station!\n<span class='danger'>Wizard</span>: Accomplish your objectives and cause mayhem on the station.\n<span class='notice'>Crew</span>: Eliminate the wizard before they can succeed!";
  private readonly wizards: Mind[] = [];

  override preSetup(): boolean {
    const wizard = this.antagPick(this.antagCandidates);
    this.wizards.push(wizard);
    wizard.assignedRole = SpecialRole.Wizard;
    wizard.specialRole = SpecialRole.Wizard;
    log(LogCategory.Game, `${wizard.userkey} has been selected as a Wizard`);
    const starts = wizardStart();
    if (!starts.length) {
      this.setupError = "No wizard starting location found";
      return false;
    }
    for (const wiz of this.wizards) this.preassignedSpawns.set(wiz, pick(starts));
    return true;
  }

  override postSetup(): boolean {
    for (const wizard of this.wizards) wizard.addAntagDatum(new Wizard());
    return super.postSetup();
  }

  override generateReport(): string {
    return `A dangerous Wizards' Federation individual by the name of ${pick(namesFile("wizardfirst"))} ${pick(namesFile("wizardsecond"))} has recently escaped confinement from an unlisted prison facility. This man is a dangerous mutant with the ability to alter himself and the world around him by what he and his leaders believe to be magic. If this man attempts an attack on your station, his execution is highly encouraged, as is the preservation of his body for later study.`;
  }

  override areSpecialAntagsDead(): boolean {
    for (const wizard of this.wizards) if (wizard.current instanceof Living && wizard.current.stat !== Stat.Dead) return false;
    // A lich's phylactery brings them back
    for (const P of world.instancesOf(Phylactery)) if (P.mindCurrent?.mind?.hasAntagDatum(Wizard)) return false;
    // If Summon Events was active, turn it off
    if (SSevents.wizardMode) {
      SSevents.toggleWizardmode();
      SSevents.resetFrequency();
    }
    return true;
  }

  // The original's set_round_result() and special_report() only act once `finished` is set, which nothing does
}
registerGameMode(WizardMode);
