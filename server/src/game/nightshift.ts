// Night shift, from controllers/subsystem/nightshift.dm and the APC/light parts of apc.dm and lighting.dm. Between
// 19:30 and 07:30 station time the station's lights dim to a warm glow, unless the station is at red alert or
// worse. ENABLE_NIGHT_SHIFTS turns the automatic switching on; admins can force it either way from the Secrets
// panel, and each APC has its own night lighting switch.
import { world } from "../engine/world";
import { theStationAreas } from "../engine/area";
import { Subsystem, Master } from "../controllers/master";
import { settings } from "../config";
import { priorityAnnounce, security, SEC_LEVELS } from "./announce";
import { log, LogCategory } from "../log";

/** SSticker.gametime_offset: the round starts at 12:00 station time */
const GAMETIME_OFFSET = 432000;
const DAY = 864000;
let roundStartTime = 0;
world.events.on("roundStart", () => {
  roundStartTime = world.time;
});
/** station_time(): deciseconds since midnight, station time */
export const stationTimeDs = () => (((world.time - roundStartTime) + GAMETIME_OFFSET) % DAY + DAY) % DAY;

interface NightshiftAPC {
  area: { isType(t: string): boolean; type: string } | null;
  setNightshift(on: boolean): void;
}

export class NightshiftSubsystem extends Subsystem {
  name = "Night Shift";
  // once a minute
  override wait = 600;
  active = false;
  /** 19:30 and 07:30 */
  startTime = 702000;
  endTime = 270000;
  /** nightshift_first_check: give the round 30 seconds first */
  firstCheck = 300;
  highSecurityMode = false;

  constructor() {
    super();
    this.canFire = settings.game.nightShifts;
  }

  fire() {
    if (world.time - roundStartTime < this.firstCheck) return;
    this.checkNightshift();
  }

  announce(message: string) {
    priorityAnnounce(message, "Automated Lighting System Announcement", "sound/misc/notice2");
  }

  checkNightshift() {
    const emergency = SEC_LEVELS.indexOf(security.level) >= SEC_LEVELS.indexOf("red");
    let announcing = true;
    const time = stationTimeDs();
    let night = time < this.endTime || time > this.startTime;
    if (this.highSecurityMode !== emergency) {
      this.highSecurityMode = emergency;
      if (night) {
        announcing = false;
        this.announce(emergency ? "Disabling night lighting: Station is in a state of emergency." : "Restoring night lighting configuration to normal operation.");
      }
    }
    if (emergency) night = false;
    if (this.active !== night) this.updateNightshift(night, announcing);
  }

  /** update_nightshift(): every station APC switches its lights over */
  updateNightshift(active: boolean, announce = true) {
    this.active = active;
    if (announce) {
      this.announce(active
        ? "Good evening, crew. To reduce power consumption and stimulate the circadian rhythms of some species, all of the lights aboard the station have been dimmed for the night."
        : "Good morning, crew. As it is now day time, all of the lights aboard the station have been restored to their former brightness.");
    }
    log(LogCategory.Game, `night shift ${active ? "started" : "ended"}`);
    for (const a of world.atoms.values()) {
      if (!a.isType("/obj/machinery/power/apc")) continue;
      const apc = a as unknown as NightshiftAPC;
      if (apc.area && theStationAreas().has(apc.area.type)) apc.setNightshift(active);
    }
  }
}
export const SSnightshift = new NightshiftSubsystem();
Master.add(SSnightshift);

/** The Secrets panel's "Set Night Shift Mode": On, Off, or back to Automatic */
export function setNightShiftMode(mode: "On" | "Off" | "Automatic") {
  if (mode === "Automatic") {
    if (settings.game.nightShifts) {
      SSnightshift.canFire = true;
      SSnightshift.fire();
    } else SSnightshift.updateNightshift(false, true);
    return;
  }
  SSnightshift.canFire = false;
  SSnightshift.updateNightshift(mode === "On", true);
}
