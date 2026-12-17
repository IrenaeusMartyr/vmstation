// player_age: how many days ago a player first connected, and the jobs and antagonists that ask for a number of them
import { discordAccountAgeDays } from "../auth/session";
import { settings } from "../config";
import { db } from "../database/db";
import { escapeHtml } from "../engine/atom";
import type { Player } from "../net/player";
import { messageAdmins } from "./announce";

/** available_in_days(): how many more days until the player is old enough. 0 unless the server restricts by age, or
 * without a database to tell the age by */
export function daysUntilOldEnough(p: Player, minimum: number): number {
  if (!settings.game.useAgeRestrictionForJobs || p.playerAge < 0) return 0;
  return Math.max(0, minimum - p.playerAge);
}

/** The part of client/New() that reads the player's age from the database and tells the admins of new players */
export async function setPlayerAge(p: Player): Promise<void> {
  const notify = settings.game.notifyNewPlayerAge;
  const accountAge = Math.floor(discordAccountAgeDays(p.discordId));
  if (accountAge < notify) {
    messageAdmins(`${escapeHtml(p.key)} is a new Discord account ${accountAge} day${accountAge === 1 ? "" : "s"} old.`);
  }
  const age = await db.playerAge(p.userkey);
  if (age === null) return;
  p.playerAge = Math.max(0, age);
  if (age === -1) {
    if (notify >= 0) messageAdmins(`New user: ${escapeHtml(p.key)} is connecting here for the first time.`);
  } else if (age < notify) messageAdmins(`New user: ${escapeHtml(p.key)} just connected with an age of ${age} day${age === 1 ? "" : "s"}`);
  if (settings.game.useAccountAgeForJobs && Number.isFinite(accountAge)) p.playerAge = accountAge;
}
