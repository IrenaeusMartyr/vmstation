// items/charter.dm: the captain's station charter (and the Nanotrasen banner) names the station once; a name in the
// standard format is approved at once, anything else goes to the admins and is approved a minute later unless rejected
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { deltimer, TimerFlag, type TimerId } from "../../engine/datum";
import { ChatType } from "@vmstation/shared";
import { prompts } from "../input";
import { stationName, setStationName } from "../station_name";
import { stringsFile } from "../strings";
import { minorAnnounce, messageAdmins } from "../announce";
import { keyName } from "../investigate";
import { displayTimeText, strippedInput } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { R_ADMIN } from "../../admin/rights";

/** MAX_CHARTER_LEN */
const MAX_CHARTER_LEN = 80;

/** \Roman[i] */
function roman(n: number): string {
  const map: [number, string][] = [[90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of map) {
    while (n >= v) {
      out += s;
      n -= v;
    }
  }
  return out;
}

/**
 * GLOB.station_numerals: Greek letters, the phonetic alphabet, numbers as words and generate_number_strings(), whose
 * list starts with 198 empty entries (list/L[198]) before the numbers and numerals are added after them
 */
function stationNumerals(): string[] {
  const numbers: string[] = new Array<string>(198).fill("");
  for (let i = 1; i <= 99; i++) numbers.push(String(i), roman(i));
  return [...stringsFile("greek_letters.txt"), ...stringsFile("phonetic_alphabet.txt"), ...stringsFile("numbers_as_words.txt"), ...numbers];
}

/** standard_station_regex: [prefix ]name[ ]suffix numeral, the prefixes with an empty one (station_prefixes + "") */
let standardStationRegex: RegExp | null = null;
function standardRegex(): RegExp {
  if (!standardStationRegex) {
    const prefixes = [...stringsFile("station_prefixes.txt"), ""].join("|");
    const names = stringsFile("station_names.txt").join("|");
    const suffixes = stringsFile("station_suffixes.txt").join("|");
    const numerals = stationNumerals().join("|");
    standardStationRegex = new RegExp(`^((${prefixes}) )?((${names}) ?)(${suffixes}) (${numerals})$`);
  }
  return standardStationRegex;
}

/** /obj/item/station_charter */
class StationCharter extends Item {
  used = false;
  nameType = "station";
  responseTimerId: TimerId | null = null;
  approvalTime = 600;

  override attackSelf(user: Mob) {
    void this.propose(user);
  }

  private async propose(user: Mob) {
    if (this.used) return user.toChat(`The ${this.nameType} has already been named.`);
    if (this.responseTimerId) return user.toChat("You're still waiting for approval from your employers about your proposed name change, it'd be best to wait for now.");
    const newName = strippedInput(await prompts.text(user, "", `What do you want to name ${stationName()}? Keep in mind particularly terrible names may be rejected by your employers, while names using the standard format, will automatically be accepted.`, MAX_CHARTER_LEN), MAX_CHARTER_LEN);
    if (this.responseTimerId) return user.toChat("You're still waiting for approval from your employers about your proposed name change, it'd be best to wait for now.");
    if (!newName) return;
    log(LogCategory.Game, `${keyName(user)} has proposed to name the station as ${newName}`);
    if (standardRegex().test(newName)) {
      user.toChat("Your name has been automatically approved.");
      this.renameStation(newName, user.name, user.realName, keyName(user));
      return;
    }
    user.toChat("Your name has been sent to your employers for approval.");
    // Autoapproves after a certain time
    const uname = user.name;
    const urealName = user.realName;
    const ukey = keyName(user);
    this.responseTimerId = this.addTimer(() => this.renameStation(newName, uname, urealName, ukey), this.approvalTime, TimerFlag.Stoppable);
    const admin = (act: string, label: string) => `(<a href='#' data-action='ui' data-ui='admin' data-act='${act}' data-id='${user.id}'>${label}</a>)`;
    const reject = `(<a href='#' data-action='ui' data-ui='charter' data-act='reject_custom_name' data-id='${this.id}'>REJECT</a>)`;
    for (const p of world.players) {
      if (p.isAdmin()) p.toChat(`<span class='adminnotice'><b><font color=orange>CUSTOM STATION RENAME:</font></b>${e(keyName(user))} ${admin("pp", "?")} ${admin("follow", "FLW")} proposes to rename the ${this.nameType} to ${newName} (will autoapprove in ${displayTimeText(this.approvalTime)}). ${reject}</span>`, ChatType.Admin);
    }
  }

  /** reject_proposed() */
  rejectProposed(user: Mob | null, ukey: string) {
    if (!user) return;
    if (!this.responseTimerId) return;
    this.getTurf()?.visibleMessage("<span class='warning'>The proposed changes disappear from " + e(this.name) + "; it looks like they've been rejected.</span>");
    const m = `${ukey} has rejected the proposed station name.`;
    messageAdmins(m);
    log(LogCategory.Admin, m);
    deltimer(this.responseTimerId);
    this.responseTimerId = null;
  }

  /** rename_station() */
  protected renameStation(designation: string, uname: string, urealName: string, ukey: string) {
    setStationName(designation);
    minorAnnounce(`${urealName} has designated your station as ${stationName()}`, "Captain's Charter", false);
    log(LogCategory.Game, `${ukey} has renamed the station as ${stationName()}.`);
    this.name = `station charter for ${stationName()}`;
    this.desc = `An official document entrusting the governance of ${stationName()} and surrounding space to Captain ${uname}.`;
    SSblackbox.recordFeedback(FeedbackType.Text, "station_renames", 1, stationName());
    this.used = true;
  }
}

/** /obj/item/station_charter/flag: the Nanotrasen banner, for claiming planets */
class StationCharterFlag extends StationCharter {
  override nameType = "planet";

  protected override renameStation(designation: string, uname: string, urealName: string, ukey: string) {
    setStationName(designation);
    minorAnnounce(`${urealName} has designated the planet as ${stationName()}`, "Captain's Banner", false);
    log(LogCategory.Game, `${ukey} has renamed the planet as ${stationName()}.`);
    this.name = `banner of ${stationName()}`;
    this.desc = `The banner bears the official coat of arms of Nanotrasen, signifying that ${stationName()} has been claimed by Captain ${uname} in the name of the company.`;
    SSblackbox.recordFeedback(FeedbackType.Text, "station_renames", 1, stationName());
    this.used = true;
  }
}

registerType("/obj/item/station_charter", StationCharter);
registerType("/obj/item/station_charter/flag", StationCharterFlag);

// Topic()'s reject_custom_name
registerUI("charter", (p, action, params) => {
  if (action !== "reject_custom_name" || !p.checkRights(R_ADMIN)) return;
  const charter = world.atoms.get(Number(params.id));
  if (charter instanceof StationCharter) charter.rejectProposed(p.mob, p.mob ? keyName(p.mob) : p.userkey);
});
