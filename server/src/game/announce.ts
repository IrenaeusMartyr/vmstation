// Station announcements and the security level. priority_announce() and set_security_level() from the original
import { stage } from "./events/stage";
import { frontierGame, isFrontier } from "./frontier/mode";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { log, LogCategory } from "../log";
import { ChatType } from "@vmstation/shared";
import { commandName } from "./station_name";
import { SSblackbox, FeedbackType } from "./blackbox";

/** The kinds of priority announcement with their own header (priority_announce()'s type) */
export enum AnnounceType {
  Priority = "Priority",
  Captain = "Captain",
}

/**
 * priority_announce(): a headed announcement to every player in the round who can hear it. Without a type it is a
 * Central Command update (or comes from senderOverride) and is filed with the newscaster's station announcements.
 */
export function priorityAnnounce(text: string, title = "", sound: string | null = "sound/ai/attention", type: AnnounceType | null = null, senderOverride = "") {
  if (!text) return;
  const elsewhere = stage()?.announce;
  if (elsewhere) return elsewhere(text, title, sound);
  let announcement = "";
  if (type === AnnounceType.Priority) {
    announcement += "<h1 class='alert'>Priority Announcement</h1>";
    if (title) announcement += `<br><h2 class='alert'>${escapeHtml(title)}</h2>`;
  } else if (type === AnnounceType.Captain) {
    announcement += "<h1 class='alert'>Captain Announces</h1>";
    world.events.emit("newsArticle", escapeHtml(text), "Captain's Announcement", "Station Announcements");
  } else {
    announcement += `<h1 class='alert'>${senderOverride ? escapeHtml(senderOverride) : `${escapeHtml(commandName())} Update`}</h1>`;
    if (title) announcement += `<br><h2 class='alert'>${escapeHtml(title)}</h2>`;
    if (!senderOverride) {
      if (title === "") world.events.emit("newsArticle", escapeHtml(text), "Central Command Update", "Station Announcements");
      else world.events.emit("newsArticle", `${escapeHtml(title)}<br><br>${escapeHtml(text)}`, "Central Command", "Station Announcements");
    }
  }
  announcement += `<br><span class='alert'>${escapeHtml(text).replace(/\n/g, "<br>")}</span><br><br>`;
  log(LogCategory.Game, `announcement "${title}": ${text}`);
  for (const p of world.players) {
    if (p.inLobby || (isFrontier() && !frontierGame.hearsStation(p))) continue;
    if (p.mob && !p.mob.canHear()) continue;
    p.toChat(`<span class='announce'>${announcement}</span>`, ChatType.Announce);
    if (sound && p.prefs.hearAnnouncements) p.sendSound({ file: sound.replace(/\.ogg$/, ""), volume: 100 });
  }
}

/** minor_announce(): a smaller red notice to every player in the round who can hear it; alert picks the sharper chime */
export function minorAnnounce(message: string, title = "Attention:", alert = false) {
  if (!message) return;
  for (const p of world.players) {
    if (p.inLobby || (isFrontier() && !frontierGame.hearsStation(p))) continue;
    if (p.mob && !p.mob.canHear()) continue;
    p.toChat(`<span class='big bold'><font color='red'>${escapeHtml(title)}</font><br>${escapeHtml(message)}</span><br>`, ChatType.Announce);
    if (p.prefs.hearAnnouncements) p.sendSound({ file: alert ? "sound/misc/notice1" : "sound/misc/notice2", volume: 100 });
  }
}

export const SEC_LEVELS = ["green", "blue", "red", "delta"] as const;
export type SecLevel = (typeof SEC_LEVELS)[number];
export const security = { level: "green" as SecLevel };

const SEC_TEXT: Record<SecLevel, { up: string; down: string }> = {
  green: { up: "", down: "All threats to the station have passed. Security may not have weapons visible, privacy laws are once again fully enforced." },
  blue: { up: "The station has received reliable information about possible hostile activity on the station. Security staff may have weapons visible, random searches are permitted.", down: "The immediate threat has passed. Security may no longer have weapons drawn at all times, but may continue to have them visible. Random searches are still allowed." },
  red: { up: "There is an immediate serious threat to the station. Security may have weapons unholstered at all times. Random searches are allowed and advised. Additionally, access requirements on some doors have been lifted.", down: "The station's destruction has been averted. There is still however an immediate serious threat to the station. Security may have weapons unholstered at all times, random searches are allowed and advised." },
  delta: { up: "Destruction of the station is imminent. All crew are instructed to obey all instructions given by heads of staff. Any violations of these orders can be punished by death. This is not a drill.", down: "" },
};

export function setSecurityLevel(level: SecLevel) {
  if (level === security.level) return;
  const old = security.level;
  const up = SEC_LEVELS.indexOf(level) > SEC_LEVELS.indexOf(old);
  security.level = level;
  const t = SEC_TEXT[level];
  switch (level) {
    case "green":
      minorAnnounce(t.down, "Attention! Security level lowered to green:");
      break;
    case "blue":
      if (up) minorAnnounce(t.up, "Attention! Security level elevated to blue:", true);
      else minorAnnounce(t.down, "Attention! Security level lowered to blue:");
      break;
    case "red":
      minorAnnounce(up ? t.up : t.down, "Attention! Code red!", up);
      break;
    case "delta":
      minorAnnounce(t.up, "Attention! Delta security level reached!", true);
      break;
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "security_level_changes", 1, level);
  world.events.emit("securityLevel", level, old);
}

/** The original message_admins(): a heads-up line in every online admin's chat */
export function messageAdmins(text: string) {
  log(LogCategory.Admin, text);
  toAdmins(escapeHtml(text));
}

/** message_admins() with markup the caller built (ticket and ban links), anything a player wrote already escaped */
export function messageAdminsHtml(html: string) {
  log(LogCategory.Admin, html.replace(/<[^>]*>/g, ""));
  toAdmins(html);
}

function toAdmins(html: string) {
  for (const p of world.clients()) if (p.isAdmin()) p.toChat(`<span class='admin'><span class='prefix'>ADMIN LOG:</span> <span class='message'>${html}</span></span>`, ChatType.Admin);
}
