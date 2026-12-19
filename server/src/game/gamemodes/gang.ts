// The gang war mode. It was removed from /tg/station in 2018 and vm/station brings it back: two or three gangs,
// each led by a pair of bosses, fight over territory until one of them holds a dominator long enough.
import type { Mind } from "../mind";
import { BOSSES_PER_GANG, startGangWar } from "../antag/gang";
import { SpecialRole } from "../antag/roles";
import { gameOptions } from "./game_options";
import { GameMode, registerGameMode } from "./game_mode";

/** At this many players a third gang joins the fight */
const THREE_GANG_POPULATION = 40;
/** The weight secret gives the mode when the config doesn't list it */
const DEFAULT_PROBABILITY = 2;

/** The gang war mode */
export class GangMode extends GameMode {
  readonly name = "gang";
  readonly configTag = "gang";
  override reportType = "gang";
  override antagFlag = SpecialRole.Gangster;
  override requiredPlayers = 20;
  override requiredEnemies = BOSSES_PER_GANG;
  override recommendedEnemies = 2 * BOSSES_PER_GANG;
  override restrictedJobs = ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "Head of Personnel", "AI", "Cyborg"];
  override announceSpan = "danger";
  override announceText = "A violent turf war has erupted on the station!\n<span class='danger'>Gangsters</span>: Take over the station with a dominator.\n<span class='notice'>Crew</span>: The gangs will try to keep you on the station. Successfully evacuate the station to win.";

  private readonly bosses: Mind[] = [];
  private gangCount = 2;

  override get probability(): number {
    return gameOptions.probabilities.get(this.configTag) ?? DEFAULT_PROBABILITY;
  }

  override preSetup(): boolean {
    this.restrictProtectedJobs();
    this.gangCount = this.numPlayers() >= THREE_GANG_POPULATION ? 3 : 2;
    for (let i = 0; i < this.gangCount * BOSSES_PER_GANG && this.antagCandidates.length; i++) {
      const boss = this.antagPick(this.antagCandidates);
      this.antagCandidates.splice(this.antagCandidates.indexOf(boss), 1);
      this.bosses.push(boss);
      this.markAntagonist(boss, SpecialRole.Gangster);
    }
    if (this.bosses.length >= this.requiredEnemies) return true;
    this.setupError = "Not enough gang boss candidates";
    return false;
  }

  override postSetup(): boolean {
    // Only as many gangs as there are bosses to lead them
    startGangWar(this.bosses, Math.min(this.gangCount, Math.ceil(this.bosses.length / BOSSES_PER_GANG)));
    return super.postSetup();
  }

  override generateReport(): string {
    return "Cybersun Industries has been reported to be backing street gangs in your sector, supplying them with territory-claiming spraycans and station takeover devices. Gang leaders recruit with modified pens and will try to hold a dominator long enough to seize the station's systems. Watch for unusual graffiti, and evacuate the station before a takeover completes.";
  }
}
registerGameMode(GangMode);
