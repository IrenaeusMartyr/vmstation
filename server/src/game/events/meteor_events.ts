// The meteor events, from modules/events/meteor_wave.dm, major_dust.dm, meateor_wave.dm and dust.dm (space dust and
// the sandstorm). A wave announces itself, then throws five meteors every third event tick for two minutes.
import { world } from "../../engine/world";
import { priorityAnnounce } from "../announce";
import { spawnMeteors, METEORS_NORMAL, METEORS_THREATENING, METEORS_CATASTROPHIC, METEORS_MEATY, METEORS_DUST, METEORS_SPOOKY } from "../gamemodes/meteors";
import { registerEvent, eventHooks } from "./events";
import { RoundEvent, stopTimedEvents } from "./round_event";
import { pick } from "../util";
import { HALLOWEEN } from "../holidays";
import { log, LogCategory } from "../../log";

type MeteorTable = typeof METEORS_NORMAL;

class MeteorWave extends RoundEvent {
  static override readonly TYPE: string = "/datum/round_event/meteor_wave";
  waveType: MeteorTable | null = null;
  waveName = "normal";
  override setup() {
    if (!this.waveType) this.determineWaveType();
  }
  /** determine_wave_type() */
  private determineWaveType() {
    switch (this.waveName) {
      case "normal":
        this.waveType = METEORS_NORMAL;
        break;
      case "threatening":
        this.waveType = METEORS_THREATENING;
        break;
      case "catastrophic":
        this.waveType = eventHooks.holidayActive(HALLOWEEN) ? METEORS_SPOOKY : METEORS_CATASTROPHIC;
        break;
      case "meaty":
        this.waveType = METEORS_MEATY;
        break;
      case "space dust":
        this.waveType = METEORS_DUST;
        break;
      case "halloween":
        this.waveType = METEORS_SPOOKY;
        break;
      default:
        log(LogCategory.Game, `WARNING: Wave name of ${this.waveName} not recognised.`);
        this.kill();
    }
  }
  override announce() {
    priorityAnnounce("Meteors have been detected on collision course with the station.", "Meteor Alert", "sound/ai/meteors");
  }
  override tick() {
    // Meteor list types are defined in gamemodes/meteor.ts
    if (this.activeFor % 3 === 0 && this.waveType) spawnMeteors(5, this.waveType);
  }
}
class MeteorWaveThreatening extends MeteorWave {
  static override readonly TYPE = "/datum/round_event/meteor_wave/threatening";
  override waveName = "threatening";
}
class MeteorWaveCatastrophic extends MeteorWave {
  static override readonly TYPE = "/datum/round_event/meteor_wave/catastrophic";
  override waveName = "catastrophic";
}
class MeteorWaveMeaty extends MeteorWave {
  static override readonly TYPE = "/datum/round_event/meteor_wave/meaty";
  override waveName = "meaty";
  override announce() {
    priorityAnnounce("Meaty ores have been detected on collision course with the station.", "Oh crap, get the mop.", "sound/ai/meteors");
  }
}
class MajorDust extends MeteorWave {
  static override readonly TYPE = "/datum/round_event/meteor_wave/major_dust";
  override waveName = "space dust";
  override announce() {
    const reason = pick([
      "The station is passing through a debris cloud, expect minor damage to external fittings and fixtures.",
      `Nanotrasen Superweapons Division is testing a new prototype ${pick(["field", "projection", "nova", "super-colliding", "reactive"])} ${pick(["cannon", "artillery", "tank", "cruiser", "[REDACTED]"])}, some mild debris is expected.`,
      "A neighbouring station is throwing rocks at you. (Perhaps they've grown tired of your messages.)",
    ]);
    priorityAnnounce(reason, "Collision Alert", "sound/ai/attention");
  }
}
class SpaceDust extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/space_dust";
  override start() {
    spawnMeteors(1, METEORS_DUST);
  }
}
class Sandstorm extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/sandstorm";
  override tick() {
    spawnMeteors(10, METEORS_DUST);
  }
}

registerEvent({ id: "meteor_wave", name: "Meteor Wave: Normal", path: "/datum/round_event_control/meteor_wave", fallbackWeight: 4, event: MeteorWave });
registerEvent({ id: "meteor_wave_threatening", name: "Meteor Wave: Threatening", path: "/datum/round_event_control/meteor_wave/threatening", fallbackWeight: 5, event: MeteorWaveThreatening });
registerEvent({ id: "meteor_wave_catastrophic", name: "Meteor Wave: Catastrophic", path: "/datum/round_event_control/meteor_wave/catastrophic", fallbackWeight: 7, event: MeteorWaveCatastrophic });
registerEvent({ id: "meteor_wave_meaty", name: "Meteor Wave: Meaty", path: "/datum/round_event_control/meteor_wave/meaty", fallbackWeight: 2, event: MeteorWaveMeaty });
registerEvent({ id: "major_dust", name: "Major Space Dust", path: "/datum/round_event_control/meteor_wave/major_dust", fallbackWeight: 8, event: MajorDust });
registerEvent({ id: "space_dust", name: "Minor Space Dust", path: "/datum/round_event_control/space_dust", fallbackWeight: 200, event: SpaceDust });
registerEvent({ id: "sandstorm", name: "Sandstorm", path: "/datum/round_event_control/sandstorm", fallbackWeight: 0, event: Sandstorm });

// A new round starts with no events running
world.events.on("roundStart", () => stopTimedEvents());
