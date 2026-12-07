// adminhelps. "help i got killed for no reason" (they did have a reason)
// tickets get a number, admins get a browser tab notification so they actually see it
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { ChatType } from "@vmstation/shared";
import { Mute, handleSpamPrevention } from "../game/speech";
import { emojiParse } from "../game/emoji";

export interface Ticket {
  id: number;
  ckey: string;
  opened: number;
  state: "open" | "closed" | "resolved";
  messages: { from: string; text: string; time: number; admin: boolean }[];
  handler: string | null;
}

export const tickets: Ticket[] = [];
let nextTicket = 1;

export function adminHelp(p: Player, text: string) {
  if (p.muted & Mute.Adminhelp) {
    p.toChat("<span class='danger'>You are muted from adminhelps.</span>");
    return;
  }
  if (handleSpamPrevention(p, text, Mute.Adminhelp)) return;
  text = text.slice(0, 2048);
  let t = tickets.find((x) => x.ckey === p.ckey && x.state === "open");
  if (!t) {
    t = { id: nextTicket++, ckey: p.ckey, opened: Date.now(), state: "open", messages: [], handler: null };
    tickets.push(t);
  }
  t.messages.push({ from: p.ckey, text, time: Date.now(), admin: false });
  log(LogCategory.Admin, `AHELP #${t.id} ${p.ckey}: ${text}`);
  const admins = [...world.players].filter((a) => a.isAdmin());
  const html = `<span class='adminhelp'>HELP #${t.id}: <a href='#' data-action='admin:ticket' data-id='${t.id}'>${escapeHtml(p.key)}</a> (${escapeHtml(p.mob?.name ?? "lobby")}): ${escapeHtml(text)}</span>`;
  for (const a of admins) {
    a.toChat(html, ChatType.AdminHelp);
    a.notify("Adminhelp", `${p.key}: ${text.slice(0, 80)}`);
    if (a.prefs.soundAdminhelp) a.sendSound({ file: "sound/effects/adminhelp", volume: 60, channel: "admin" });
  }
  p.toChat(`<span class='adminnotice'>PM to-<b>Admins</b>: ${escapeHtml(text)}</span>`, ChatType.AdminPm);
  if (!admins.length) p.toChat("<span class='notice'>No admins are online right now. Your ticket was logged and will be looked at later.</span>");
}

/** admin replies to a ticket / pms someone */
export function adminPM(from: Player, to: Player, text: string) {
  text = text.slice(0, 2048);
  const t = tickets.find((x) => x.ckey === to.ckey && x.state === "open") ?? tickets.find((x) => x.ckey === from.ckey && x.state === "open");
  if (t) {
    t.messages.push({ from: from.ckey, text, time: Date.now(), admin: from.isAdmin() });
    if (from.isAdmin() && !t.handler) t.handler = from.ckey;
  }
  log(LogCategory.Admin, `PM ${from.ckey}->${to.ckey}: ${text}`);
  // An admin's message gets its emoji
  const shown = from.isAdmin() ? emojiParse(escapeHtml(text)) : escapeHtml(text);
  if (from.isAdmin()) {
    to.toChat(`<span class='adminsay' style='font-size:1.3em'>-- Administrator private message --</span><br><span class='adminsay'>Admin PM from-<b><a href='#' data-action='admin:reply' data-ckey='${escapeHtml(from.ckey)}'>${escapeHtml(from.key)}</a></b>: ${shown}</span><br><i>Click on the administrator's name to reply.</i>`, ChatType.AdminPm);
    to.sendSound({ file: "sound/effects/adminhelp", volume: 60, channel: "admin" });
    to.notify("Admin PM", text.slice(0, 80));
  } else {
    to.toChat(`<span class='adminnotice'>Reply PM from-<b>${escapeHtml(from.key)}</b>: ${shown}</span>`, ChatType.AdminPm);
  }
  from.toChat(`<span class='adminnotice'>PM to-<b>${escapeHtml(to.key)}</b>: ${shown}</span>`, ChatType.AdminPm);
  for (const a of world.players) {
    if (a !== from && a !== to && a.isAdmin()) a.toChat(`<span class='adminnotice'>PM: ${escapeHtml(from.key)}-&gt;${escapeHtml(to.key)}: ${shown}</span>`, ChatType.AdminPm);
  }
}

export function closeTicket(admin: Player, id: number, state: "closed" | "resolved") {
  const t = tickets.find((x) => x.id === id);
  if (!t) return;
  t.state = state;
  t.handler = admin.ckey;
  log(LogCategory.Admin, `${admin.ckey} ${state} ticket #${id}`);
  const owner = [...world.players].find((p) => p.ckey === t.ckey);
  owner?.toChat(`<span class='adminnotice'>Your ticket #${id} has been ${state} by an admin.</span>`);
}

/** admin_ticket_log(): add a line to the interaction log of a player's open ticket, if they have one */
export function adminTicketLog(ckey: string, text: string) {
  const t = tickets.find((x) => x.ckey === ckey && x.state === "open");
  if (!t) return;
  t.messages.push({ from: "", text, time: Date.now(), admin: true });
}
