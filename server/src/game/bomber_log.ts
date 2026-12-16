// log_bomber() (__HELPERS/_logging.dm): who set off what and where, in the game log, their own log, the Bombing List and
// the admins' chat
import { escapeHtml as e, type Atom } from "../engine/atom";
import { log, LogCategory } from "../log";
import { addBomber } from "../admin/secrets_logs";
import { adminLookupFlw, adminVerboseJmp } from "./admin_links";
import { messageAdminsHtml } from "./announce";
import { Mob } from "../engine/mob";
import { logMessage, LogType } from "./individual_log";
import { areaCoord, keyName, locName } from "./investigate";

/** `details` goes before the bomb's name and `additional` after where it is, as in "has primed a", "for detonation" */
export function logBomber(user: Atom | null | undefined, details: string, bomb: Atom | null, additional: string | null = null, messageAdmins = true): void {
  const end = `${additional ? ` ${additional}` : ""}.`;
  const message = `${details}${bomb ? ` ${bomb.name} at ${areaCoord(bomb)}` : ""}${end}`;
  log(LogCategory.Game, user ? `${keyName(user)} ${message} ${locName(user)}` : message);
  logMessage(user, message, LogType.Game);
  addBomber(user ? `${keyName(user)} at ${areaCoord(user)} ${message}` : message);
  if (!messageAdmins) return;
  const who = user ? `${user instanceof Mob ? adminLookupFlw(user) : e(keyName(user))} at ${adminVerboseJmp(user)} ` : "";
  messageAdminsHtml(`${who}${e(details)}${bomb ? ` ${e(bomb.name)} at ${adminVerboseJmp(bomb)}` : ""}${e(end)}`);
}
