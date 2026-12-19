// SSticker.send_news_report(): the Nanotrasen News Network's word on how the round went, for every allied server.
import { settings } from "../config";
import { send2otherserver } from "../net/world_topic";
import { NewsReport } from "./gamemodes/game_mode";
import { stationName } from "./station_name";

const NEWS_SOURCE = "Nanotrasen News Network";

const NEWS_MESSAGES: ReadonlyMap<NewsReport, (station: string) => string> = new Map<NewsReport, (station: string) => string>([
  [NewsReport.NukeSyndicateBase, (s) => `In a daring raid, the heroic crew of ${s} detonated a nuclear device in the heart of a terrorist base.`],
  [NewsReport.StationDestroyedNuke, (s) => `We would like to reassure all employees that the reports of a Syndicate backed nuclear attack on ${s} are, in fact, a hoax. Have a secure day!`],
  [NewsReport.StationEvacuated, (s) => `The crew of ${s} has been evacuated amid unconfirmed reports of enemy activity.`],
  [NewsReport.BlobWin, (s) => `${s} was overcome by an unknown biological outbreak, killing all crew on board. Don't let it happen to you! Remember, a clean work station is a safe work station.`],
  [NewsReport.BlobNuke, (s) => `${s} is currently undergoing decontanimation after a controlled burst of radiation was used to remove a biological ooze. All employees were safely evacuated prior, and are enjoying a relaxing vacation.`],
  [NewsReport.BlobDestroyed, (s) => `${s} is currently undergoing decontamination procedures after the destruction of a biological hazard. As a reminder, any crew members experiencing cramps or bloating should report immediately to security for incineration.`],
  [NewsReport.CultEscape, (s) => `Security Alert: A group of religious fanatics have escaped from ${s}.`],
  [NewsReport.CultFailure, (s) => `Following the dismantling of a restricted cult aboard ${s}, we would like to remind all employees that worship outside of the Chapel is strictly prohibited, and cause for termination.`],
  [NewsReport.CultSummon, (s) => `Company officials would like to clarify that ${s} was scheduled to be decommissioned following meteor damage earlier this year. Earlier reports of an unknowable eldritch horror were made in error.`],
  [NewsReport.NukeMiss, (s) => `The Syndicate have bungled a terrorist attack ${s}, detonating a nuclear weapon in empty space nearby.`],
  [NewsReport.OperativesKilled, (s) => `Repairs to ${s} are underway after an elite Syndicate death squad was wiped out by the crew.`],
  [NewsReport.OperativeSkirmish, (s) => `A skirmish between security forces and Syndicate agents aboard ${s} ended with both sides bloodied but intact.`],
  [NewsReport.RevsWin, (s) => `Company officials have reassured investors that despite a union led revolt aboard ${s} there will be no wage increases for workers.`],
  [NewsReport.RevsLose, (s) => `${s} quickly put down a misguided attempt at mutiny. Remember, unionizing is illegal!`],
  [NewsReport.WizardKilled, (s) => `Tensions have flared with the Space Wizard Federation following the death of one of their members aboard ${s}.`],
  [NewsReport.StationNuked, (s) => `${s} activated its self destruct device for unknown reasons. Attempts to clone the Captain so he can be arrested and executed are underway.`],
  [NewsReport.ClockSummon, (s) => `The garbled messages about hailing a mouse and strange energy readings from ${s} have been discovered to be an ill-advised, if thorough, prank by a clown.`],
  [NewsReport.ClockSilicons, (s) => `The project started by ${s} to upgrade their silicon units with advanced equipment have been largely successful, though they have thus far refused to release schematics in a violation of company policy.`],
  [NewsReport.ClockProselytization, (s) => `The burst of energy released near ${s} has been confirmed as merely a test of a new weapon. However, due to an unexpected mechanical error, their communications system has been knocked offline.`],
  [NewsReport.ShuttleHijack, (s) => `During routine evacuation procedures, the emergency shuttle of ${s} had its navigation protocols corrupted and went off course, but was recovered shortly after.`],
]);

/** The message a report makes, if it makes one */
export function newsMessage(report: NewsReport | null): string | undefined {
  return report === null ? undefined : NEWS_MESSAGES.get(report)?.(stationName());
}

export function sendNewsReport(report: NewsReport | null): void {
  if (!Object.keys(settings.comms.crossServer).length) return;
  const message = newsMessage(report);
  if (message) send2otherserver(NEWS_SOURCE, message, "News_Report");
}
