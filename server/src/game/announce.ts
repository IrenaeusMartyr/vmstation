// station announcements and the security level. priority_announce() and set_security_level() from the original
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { log, LogCategory } from "../log";
import { ChatType } from "@vmstation/shared";

/** big red announcement to everyone (or one z-level). sound is optional */
export function priorityAnnounce(text: string, title = "Priority Announcement", sound: string | null = "sound/misc/notice2", sender = "") {
  const html = `<span class='announce'><h3 style='margin:0'>${escapeHtml(title)}</h3>${escapeHtml(text).replace(/\n/g, "<br>")}${sender ? `<br><span class='dim'>-${escapeHtml(sender)}</span>` : ""}</span>`;
  log(LogCategory.Game, `announcement "${title}": ${text}`);
  for (const p of world.players) {
    if (p.inLobby) continue;
    p.toChat(html, ChatType.Announce);
    if (sound) p.sendSound({ file: sound.replace(/\.ogg$/, ""), volume: 60, channel: "announce" });
  }
}

/** minor announcements (like the ai's) */
export function minorAnnounce(text: string, title = "Attention:") {
  for (const p of world.players) if (!p.inLobby) p.toChat(`<span class='announce'><b>${escapeHtml(title)}</b> ${escapeHtml(text)}</span>`, ChatType.Announce);
}

export const SEC_LEVELS = ["green", "blue", "red", "delta"] as const;
export type SecLevel = (typeof SEC_LEVELS)[number];
export const security = { level: "green" as SecLevel };

const SEC_TEXT: Record<SecLevel, { up: string; down: string }> = {
  green: { up: "", down: "All threats to the station have passed. All weapons need to be holstered and privacy laws are once again fully enforced." },
  blue: { up: "The station has received reliable information about possible hostile activity on the station. Security staff may have weapons visible, random searches are permitted.", down: "The immediate threat has passed. Security may no longer have weapons drawn at all times, but may continue to have them visible. Random searches are still allowed." },
  red: { up: "There is an immediate serious threat to the station. Security may have weapons unholstered at all times. Random searches are allowed and advised.", down: "The station's destruction has been averted. There is still however an immediate serious threat to the station. Security may have weapons unholstered at all times, random searches are allowed and advised." },
  delta: { up: "Destruction of the station is imminent. All crew are instructed to obey all instructions given by heads of staff. Any violations of these orders can be punished by death. This is not a drill.", down: "" },
};

export function setSecurityLevel(level: SecLevel) {
  if (level === security.level) return;
  const up = SEC_LEVELS.indexOf(level) > SEC_LEVELS.indexOf(security.level);
  security.level = level;
  const t = SEC_TEXT[level];
  priorityAnnounce(up ? t.up : t.down || t.up, `Attention! Security level ${up ? "elevated" : "lowered"} to ${level}:`, level === "delta" ? "sound/misc/airraid" : "sound/misc/notice1");
  world.events.emit("securityLevel", level);
}

/** the original message_admins(): a heads-up line in every online admin's chat */
export function messageAdmins(text: string) {
  log(LogCategory.Admin, text);
  for (const p of world.players) if (p.isAdmin()) p.toChat(`<span class='admin'><span class='prefix'>ADMIN LOG:</span> <span class='message'>${escapeHtml(text)}</span></span>`, ChatType.Admin);
}
