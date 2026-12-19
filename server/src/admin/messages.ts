// sql_message_system.dm: notes, messages, memos and watchlist entries. Admins create, edit, expire, delete and browse
// them in the note panel; players get their messages and admins the memos when they connect, and admins are told
// when someone on the watchlist connects.
import { escapeHtml as e } from "../engine/atom";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { playersByUserkey } from "../net/room";
import { db, MessageType, NoteSeverity, sqlTime, type MessageRow } from "../database/db";
import { settings } from "../config";
import { log, LogCategory } from "../log";
import { prompts } from "../game/input";
import { registerUI } from "../game/ui";
import { addVerb } from "../game/verbs";
import { messageAdmins } from "../game/announce";
import { keyName } from "../game/investigate";
import { SSticker } from "../game/ticker";
import { adminTicketLog } from "./ahelp";
import { R_ADMIN } from "./rights";

/** Types whose rows belong to one player; memos are for every admin */
const PER_PLAYER = new Set([MessageType.Note, MessageType.Message, MessageType.Watchlist]);
const RULER = "<hr style='background:#000000; border:0; height:3px'>";
const THIN_RULER = "<hr style='background:#000000; border:0; height:1px'>";
const ALPHABET = "abcdefghijklmnopqrstuvwxyz".split("");
const UI = "messages";
const MAX_TEXT = 2048;

/** userkey(): lowercase, letters and digits only */
const userkeyOf = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");
const link = (label: string, action: string, params: Record<string, unknown> = {}, extra = "") =>
  `<a href='#' data-act='${action}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;

/** key_name(usr) for the admin at the keyboard */
const userKeyName = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);

/** A userkey's display name, or the userkey itself (IFNULL(byond_key, userkey)) */
async function keyOf(userkey: string | null): Promise<string> {
  if (!userkey) return "";
  return (await db.playerKey(userkey)) ?? userkey;
}

/** STR_TO_DATE(:expire_time,'%Y-%c-%d %T') > NOW(): a valid expiry later than now, as SQLtime(), or null */
export function parseExpiry(text: string): string | null {
  const m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{1,2}):(\d{1,2}))?\s*$/.exec(text);
  if (!m) return null;
  const [y, mo, d, h = "0", mi = "0", s = "0"] = m.slice(1);
  const when = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  if (Number.isNaN(when.getTime()) || when.getMonth() !== Number(mo) - 1 || when <= new Date()) return null;
  return sqlTime(when);
}

interface CreateOptions {
  targetKey?: string | null;
  adminUserkey?: string;
  text?: string;
  timestamp?: string;
  server?: string;
  secret?: boolean;
  logged?: boolean;
  browse?: boolean;
  /** "" for no expiry, so the admin is not asked */
  expiry?: string | null;
  severity?: NoteSeverity | null;
}

/** create_message(): asks for whatever was not given, stores it, logs it and shows the panel */
export async function createMessage(p: Player | null, type: MessageType, o: CreateOptions = {}) {
  const user = p?.mob ?? null;
  let targetKey = o.targetKey ?? null;
  let targetUserkey = targetKey ? userkeyOf(targetKey) : "";
  if (!targetKey && PER_PLAYER.has(type)) {
    if (!user) return;
    const newKey = await prompts.text(user, "Enter a key or userkey", `Who would you like to create a ${type} for?`, 32);
    if (!newKey) return;
    const newUserkey = userkeyOf(newKey);
    // a lookup that failed asks too
    if (!(await db.playerSeen(newUserkey).catch(() => false))) {
      const answer = await prompts.alert(user, `${newKey}/(${newUserkey}) has not been seen before, are you sure you want to create a ${type} for them?`, "Unknown userkey", ["Yes", "No", "Cancel"]);
      if (answer !== "Yes") return;
    }
    targetUserkey = newUserkey;
    targetKey = newKey;
  }
  const adminUserkey = o.adminUserkey ?? p?.userkey;
  if (!adminUserkey) return;
  if (!targetUserkey) targetUserkey = adminUserkey;
  if (!targetKey) targetKey = targetUserkey;
  let text = o.text;
  if (!text) {
    if (!user) return;
    text = (await prompts.text(user, `Create ${type}`, `Write your ${type}`, MAX_TEXT)) ?? "";
    if (!text) return;
  }
  const timestamp = o.timestamp ?? sqlTime(new Date());
  const server = o.server ?? (settings.game.serverSqlName || null);
  let secret = o.secret;
  if (secret === undefined) {
    if (!user) return;
    const answer = await prompts.alert(user, "Hide note from being viewed by players?", "Secret note?", ["Yes", "No", "Cancel"]);
    if (answer === "Yes") secret = true;
    else if (answer === "No") secret = false;
    else return;
  }
  let expiry = o.expiry === "" ? null : (o.expiry ?? null);
  if (o.expiry === undefined && user) {
    if ((await prompts.alert(user, "Set an expiry time? Expired messages are hidden like deleted ones.", "Expiry time?", ["Yes", "No", "Cancel"])) === "Yes") {
      const expireTime = await prompts.text(user, "Set expiry time", `Set expiry time for ${type} as format YYYY-MM-DD HH:MM:SS. All times in server time. HH:MM:SS is optional and 24-hour. Must be later than current time for obvious reasons.`, 32);
      if (!expireTime) return;
      expiry = parseExpiry(expireTime);
      if (!expiry) {
        p?.toChat("Datetime entered is improperly formatted or not later than current server time.");
        return;
      }
    }
  }
  let severity = o.severity ?? null;
  if (type === MessageType.Note && o.severity === undefined) {
    if (!user) return;
    const choice = await prompts.choose(user, "Set the severity of the note.", ["High", "Medium", "Minor", "None"]);
    if (!choice) return;
    severity = choice.toLowerCase() as NoteSeverity;
  }
  await db.createMessage({ type, targetuserkey: targetUserkey, adminuserkey: adminUserkey, text, timestamp, server, roundId: SSticker.roundId, secret, expireTimestamp: expiry, severity });
  if (o.logged === false) return;
  const forWhom = PER_PLAYER.has(type) ? ` for ${targetKey}` : "";
  const who = p ? userKeyName(p) : adminUserkey;
  log(LogCategory.AdminPrivate, `${who} has created a ${type}${forWhom}: ${text}`);
  messageAdmins(`${who} has created a ${type}${forWhom}:\n${text}`);
  adminTicketLog(targetUserkey, `${who} has created a ${type}${forWhom}`);
  adminTicketLog(targetUserkey, text);
  if (!p) return;
  if (o.browse) await browseMessages(p, { type });
  else await browseMessages(p, { targetUserkey, agegate: true });
}

/** Where to go once a message changed: the type's list, or its player's page */
async function rebrowse(p: Player, browse: boolean, type: MessageType, targetUserkey: string) {
  if (browse) await browseMessages(p, { type });
  else await browseMessages(p, { targetUserkey, agegate: true });
}

/** delete_message() */
export async function deleteMessage(p: Player, id: number, browse = false) {
  const m = await db.message(id);
  await db.updateMessage(id, { deletedUserkey: p.userkey });
  const type = m?.type;
  const targetKey = await keyOf(m?.targetuserkey ?? null);
  const what = `${type}${type && PER_PLAYER.has(type) ? " for" : " made by"} ${targetKey}`;
  log(LogCategory.AdminPrivate, `${userKeyName(p)} has deleted a ${what}: ${m?.text ?? ""}`);
  messageAdmins(`${userKeyName(p)} has deleted a ${what}:\n${m?.text ?? ""}`);
  if (m) await rebrowse(p, browse, m.type, m.targetuserkey);
}

/** edit_message() */
export async function editMessage(p: Player, id: number, browse = false) {
  const m = await db.message(id);
  if (!m || !p.mob) return;
  const targetKey = await keyOf(m.targetuserkey);
  const adminKey = (await db.playerKey(m.adminuserkey)) ?? m.targetuserkey;
  const newText = await prompts.text(p.mob, `New ${m.type}`, `Input new ${m.type}`, MAX_TEXT);
  if (!newText) return;
  await db.updateMessage(id, { text: newText, lasteditor: p.userkey, editText: `Edited by ${p.key} on ${sqlTime(new Date())} from<br>${e(m.text)}<br>to<br>${e(newText)}<hr>` });
  const forWhom = PER_PLAYER.has(m.type) ? ` for ${targetKey}` : "";
  log(LogCategory.AdminPrivate, `${userKeyName(p)} has edited a ${m.type} ${forWhom} made by ${adminKey} from ${m.text} to ${newText}`);
  messageAdmins(`${userKeyName(p)} has edited a ${m.type} ${forWhom} made by ${adminKey} from\n${m.text}\nto\n${newText}`);
  await rebrowse(p, browse, m.type, m.targetuserkey);
}

/** edit_message_expiry(): -1 removes the expiry */
export async function editMessageExpiry(p: Player, id: number, browse = false) {
  const m = await db.message(id);
  if (!m || !p.mob) return;
  const targetKey = await keyOf(m.targetuserkey);
  const adminKey = await keyOf(m.adminuserkey);
  const oldExpiry = m.expireTimestamp;
  const expireTime = await prompts.text(p.mob, "Set expiry time", `Set expiry time for ${m.type} as format YYYY-MM-DD HH:MM:SS. All times in server time. HH:MM:SS is optional and 24-hour. Must be later than current time for obvious reasons. Enter -1 to remove expiry time.`, 32);
  if (!expireTime) return;
  let newExpiry: string;
  if (expireTime === "-1") newExpiry = "non-expiring";
  else {
    const parsed = parseExpiry(expireTime);
    if (!parsed) {
      p.toChat("Datetime entered is improperly formatted or not later than current server time.");
      return;
    }
    newExpiry = parsed;
  }
  await db.updateMessage(id, { expireTimestamp: expireTime === "-1" ? null : newExpiry, lasteditor: p.userkey, editText: `Expiration time edited by ${p.key} on ${sqlTime(new Date())} from ${oldExpiry} to ${newExpiry}<hr>` });
  const forWhom = PER_PLAYER.has(m.type) ? ` for ${targetKey}` : "";
  log(LogCategory.AdminPrivate, `${userKeyName(p)} has edited the expiration time of a ${m.type} ${forWhom} made by ${adminKey} from ${oldExpiry} to ${newExpiry}`);
  messageAdmins(`${userKeyName(p)} has edited the expiration time of a ${m.type} ${forWhom} made by ${adminKey} from ${oldExpiry} to ${newExpiry}`);
  await rebrowse(p, browse, m.type, m.targetuserkey);
}

/** edit_message_severity() */
export async function editMessageSeverity(p: Player, id: number) {
  const m = await db.message(id);
  if (!m || !p.mob) return;
  const targetKey = await keyOf(m.targetuserkey);
  const adminKey = await keyOf(m.adminuserkey);
  const oldSeverity = m.severity ?? "NA";
  const choice = await prompts.choose(p.mob, "Set the severity of the note.", [NoteSeverity.High, NoteSeverity.Medium, NoteSeverity.Minor, NoteSeverity.None]);
  if (!choice) return;
  const newSeverity = choice as NoteSeverity;
  await db.updateMessage(id, { severity: newSeverity, lasteditor: p.userkey, editText: `Note severity edited by ${p.key} on ${sqlTime(new Date())} from ${oldSeverity} to ${newSeverity}<hr>` });
  log(LogCategory.AdminPrivate, `${userKeyName(p)} has edited the severity of a ${m.type} for ${targetKey} made by ${adminKey} from ${oldSeverity} to ${newSeverity}`);
  messageAdmins(`${userKeyName(p)} has edited the severity time of a ${m.type} for ${targetKey} made by ${adminKey} from ${oldSeverity} to ${newSeverity}`);
  await browseMessages(p, { targetUserkey: m.targetuserkey, agegate: true });
}

/** toggle_message_secrecy() */
export async function toggleMessageSecrecy(p: Player, id: number) {
  const m = await db.message(id);
  if (!m) return;
  const targetKey = await keyOf(m.targetuserkey);
  const adminKey = (await db.playerKey(m.adminuserkey)) ?? m.targetuserkey;
  const now = m.secret ? "not secret" : "secret";
  await db.updateMessage(id, { toggleSecret: true, lasteditor: p.userkey, editText: `Made ${now} by ${p.key} on ${sqlTime(new Date())}<hr>` });
  log(LogCategory.AdminPrivate, `${userKeyName(p)} has toggled ${targetKey}'s ${m.type} made by ${adminKey} to ${now}`);
  messageAdmins(`${userKeyName(p)} has toggled ${targetKey}'s ${m.type} made by ${adminKey} to ${now}`);
  await browseMessages(p, { targetUserkey: m.targetuserkey, agegate: true });
}

export interface BrowseOptions {
  type?: MessageType;
  targetUserkey?: string;
  /** A letter, 1 for everyone or 2 for userkeys not starting with a letter */
  index?: string | number;
  /** The player's own view: no links, no secret notes */
  linkless?: boolean;
  /** The watchlist, only the players online */
  filter?: boolean;
  /** Fade old notes and hide the stale ones */
  agegate?: boolean;
}

/** One row of a type listing (memos, the watchlist) */
async function typeRow(type: MessageType, m: MessageRow) {
  let out = "<b>";
  if (type === MessageType.Watchlist) out += `${e(await keyOf(m.targetuserkey))} | `;
  out += `${m.timestamp} | ${e(m.server ?? "")} | ${e(await keyOf(m.adminuserkey))}`;
  if (m.expireTimestamp) out += ` | Expires ${m.expireTimestamp}`;
  out += "</b>";
  out += ` ${link("Change Expiry Time", "editmessageexpiryempty", { id: m.id })}`;
  out += ` ${link("Delete", "deletemessageempty", { id: m.id })}`;
  out += ` ${link("Edit", "editmessageempty", { id: m.id })}`;
  if (m.lasteditor) out += ` <font size='2'>Last edit by ${e(await keyOf(m.lasteditor))} ${link("(Click here to see edit log)", "messageedits", { id: m.id })}</font>`;
  return `${out}<br>${e(m.text)}${THIN_RULER}`;
}

/** browse_messages(): the note panel */
export async function browseMessages(p: Player, o: BrowseOptions = {}) {
  let output = "";
  if (!o.linkless) {
    output += link("All", "nonalpha", { index: 1 }) + link("#", "nonalpha", { index: 2 });
    for (const letter of ALPHABET) output += link(letter, "showmessages", { index: letter });
    output += link("Memos", "showmemo") + link("Watchlist", "showwatch");
    output += `<br>${link("Search", "searchmessages", {}, " data-prompt='Search for a userkey'")}${o.index !== undefined ? ` ${e(String(o.index))}` : ""}<br>`;
  }
  if (o.type === MessageType.Memo || o.type === MessageType.Watchlist) {
    if (o.type === MessageType.Memo) output += `<h2><center>Admin memos</h2>${link("Add memo", "addmemo")}</center>`;
    else {
      output += `<h2><center>Watchlist entries</h2>${link("Add watchlist entry", "addwatchempty")}`;
      output += o.filter ? `${link("Unfilter clients", "showwatch")}</center>` : `${link("Filter offline clients", "showwatchfilter")}</center>`;
    }
    output += RULER;
    for (const m of await db.messagesOfType(o.type)) {
      if (o.type === MessageType.Watchlist && o.filter && !playersByUserkey.has(m.targetuserkey)) continue;
      output += await typeRow(o.type, m);
    }
  }
  if (o.targetUserkey) output += await playerPage(o.targetUserkey, !!o.linkless, !!o.agegate);
  if (o.index !== undefined && o.index !== "") {
    output += `<center>${link("Add message", "addmessageempty")}${link("Add watchlist entry", "addwatchempty")}${link("Add note", "addnoteempty")}</center>${RULER}`;
    const index = String(o.index).toLowerCase();
    const search = index === "1" ? /^./ : index === "2" ? /^[^a-z]/ : new RegExp(`^${index.replace(/[^a-z0-9]/g, "")}`);
    for (const userkey of await db.messageTargets(search)) output += `${link(e(await keyOf(userkey)), "showmessageuserkey", { userkey })}<br>`;
  } else if (!o.type && !o.targetUserkey) {
    output += `<center>${link("Add message", "addmessageempty")}${link("Add watchlist entry", "addwatchempty")}${link("Add note", "addnoteempty")}</center>${RULER}`;
  }
  p.openWindow({ id: `${UI}:panel`, kind: "browse", title: "Manage player notes", width: 1000, height: 500, data: { html: output } });
}

/** The messages, watchlist entries and notes about one player */
async function playerPage(targetUserkey: string, linkless: boolean, agegate: boolean) {
  const messageData: string[] = [];
  const watchData: string[] = [];
  const noteData: string[] = [];
  let skipped = 0;
  let targetKey: string | null = null;
  const nfd = settings.game.noteFreshDays;
  const nsd = settings.game.noteStaleDays;
  for (const m of await db.messagesFor(targetUserkey)) {
    if (m.type === MessageType.Memo) continue;
    if (linkless && m.secret) continue;
    targetKey = await keyOf(m.targetuserkey);
    const age = (Date.now() - new Date(m.timestamp.replace(" ", "T")).getTime()) / 86_400_000;
    let alphaText = "";
    if (agegate && m.type === MessageType.Note && nsd > nfd) {
      let alpha = Math.max(15, Math.min(100, 100 - (age - nfd) * (85 / (nsd - nfd))));
      if (alpha < 100) {
        if (alpha <= 15) {
          if (skipped) {
            skipped++;
            continue;
          }
          alpha = 10;
          skipped = 1;
        }
        alphaText = `filter: alpha(opacity=${alpha}); opacity: ${alpha / 100};`;
      }
    }
    let data = `<div style='margin:0px;${alphaText}'><p class='severity'>`;
    if (m.severity) data += `<img src='/assets/notes/${m.severity}_button.png' height='24' width='24'></img> `;
    data += `<b>${m.timestamp} | ${e(m.server ?? "")} | ${e(await keyOf(m.adminuserkey))}${m.secret ? " | <i>- Secret</i>" : ""}`;
    if (m.expireTimestamp) data += ` | Expires ${m.expireTimestamp}`;
    data += "</b></p><center>";
    if (!linkless) {
      if (m.type === MessageType.Note) {
        const label = m.severity ? (m.severity === NoteSeverity.None ? "No" : m.severity[0].toUpperCase() + m.severity.slice(1)) : "N/A";
        data += link(`${label} Severity`, "editmessageseverity", { id: m.id });
      }
      data += ` ${link("Change Expiry Time", "editmessageexpiry", { id: m.id })}`;
      data += ` ${link("Delete", "deletemessage", { id: m.id })}`;
      if (m.type === MessageType.Note) data += ` ${link(m.secret ? "<b>Secret</b>" : "Not secret", "secretmessage", { id: m.id })}`;
      if (m.type === MessageType.MessageSent) {
        data += " <font size='2'>Message has been sent</font>";
        if (m.lasteditor) data += "|";
      } else data += ` ${link("Edit", "editmessage", { id: m.id })}`;
      if (m.lasteditor) data += ` <font size='2'>Last edit by ${e(await keyOf(m.lasteditor))} ${link("(Click here to see edit log)", "messageedits", { id: m.id })}</font>`;
    }
    data += "</div></center>";
    data += `<p style='${alphaText}'>${e(m.text)}</p><hr style='background:#000000; border:0; height:1px; ${alphaText}'>`;
    if (m.type === MessageType.Message || m.type === MessageType.MessageSent) messageData.push(data);
    else if (m.type === MessageType.Watchlist) watchData.push(data);
    else if (m.type === MessageType.Note) noteData.push(data);
  }
  targetKey ??= (await db.playerKey(targetUserkey)) ?? "";
  let out = `<h2><center>${e(targetKey)}</center></h2><center>`;
  if (!linkless) {
    out += link("Add note", "addnote", { key: targetKey });
    out += ` ${link("Add message", "addmessage", { key: targetKey })}`;
    out += ` ${link("Add to watchlist", "addwatch", { key: targetKey })}`;
    out += ` ${link("Refresh page", "showmessageuserkey", { userkey: targetUserkey })}</center>`;
  } else out += ` ${link("Refresh page", "showmessageuserkeylinkless", { userkey: targetUserkey })}</center>`;
  out += RULER;
  out += "<h2>Messages</h2>" + messageData.join("");
  out += "<h2>Watchlist</h2>" + watchData.join("");
  out += "<h2>Notes</h2>" + noteData.join("");
  if (!linkless) {
    if (agegate) {
      if (skipped) out += `<center>${link(`Show ${skipped} hidden messages`, "showmessageuserkey", { userkey: targetUserkey, showall: 1 }, " style='position: relative; top: -3em;'")}</center>`;
      else out += `<center>${link("Show All", "showmessageuserkey", { userkey: targetUserkey, showall: 1 })}</center>`;
    } else out += `<center>${link("Hide Old", "showmessageuserkey", { userkey: targetUserkey })}</center>`;
  }
  return out;
}

/** get_message_output(): what a connecting player or admin is shown. Messages are marked sent once shown */
export async function getMessageOutput(type: MessageType, targetUserkey: string): Promise<string> {
  let output = "";
  const perPlayer = type === MessageType.Message || type === MessageType.Watchlist;
  for (const m of await db.messagesOfType(type, perPlayer ? targetUserkey : undefined)) {
    const adminKey = await keyOf(m.adminuserkey);
    if (type === MessageType.Message) {
      output += `<font color='red' size='3'><b>Admin message left by <span class='prefix'>${e(adminKey)}</span> on ${m.timestamp}</b></font>`;
      output += `<br><font color='red'>${e(m.text)}</font><br>`;
      await db.updateMessage(m.id, { type: MessageType.MessageSent });
    } else if (type === MessageType.Watchlist) {
      messageAdmins(`Notice: ${keyName(targetUserkey)} has been on the watchlist since ${m.timestamp} and has just connected - Reason: ${m.text}`);
    } else if (type === MessageType.Memo) {
      output += `<span class='memo'>Memo by <span class='prefix'>${e(adminKey)}</span> on ${m.timestamp}`;
      if (m.lasteditor) output += `<br><span class='memoedit'>Last edit by ${e(await keyOf(m.lasteditor))}</span>`;
      output += `<br>${e(m.text)}</span><br>`;
    }
  }
  return output;
}

/** client/New(): memos for admins, the watchlist notice, then any messages left for the player */
async function onConnect(p: Player) {
  if (p.isAdmin()) {
    const memos = await getMessageOutput(MessageType.Memo, p.userkey);
    if (memos) p.toChat(memos);
  }
  await getMessageOutput(MessageType.Watchlist, p.userkey);
  const messages = await getMessageOutput(MessageType.Message, p.userkey);
  if (messages) p.toChat(messages);
}
world.events.on("playerConnected", (p: Player) => void onConnect(p));

/** The note panel's links (the admin Topic() hrefs) */
registerUI(UI, async (p, action, params) => {
  const id = Number(params.id);
  const key = typeof params.key === "string" ? params.key : undefined;
  const userkey = typeof params.userkey === "string" ? userkeyOf(params.userkey) : "";
  // The player's own view needs no rights
  if (action === "showmessageuserkeylinkless") {
    if (userkey === p.userkey || p.checkRights(R_ADMIN)) await browseMessages(p, { targetUserkey: userkey, linkless: true });
    return;
  }
  if (!p.checkRights(R_ADMIN)) return;
  const confirmDelete = async () => !!p.mob && (await prompts.alert(p.mob, "Delete message/note?", "", ["Yes", "No"])) === "Yes";
  switch (action) {
    case "addmessage":
      return createMessage(p, MessageType.Message, { targetKey: key, secret: false });
    case "addnote":
      return createMessage(p, MessageType.Note, { targetKey: key });
    case "addwatch":
      return createMessage(p, MessageType.Watchlist, { targetKey: key, secret: true });
    case "addmemo":
      return createMessage(p, MessageType.Memo, { secret: false, browse: true });
    case "addmessageempty":
      return createMessage(p, MessageType.Message, { secret: false });
    case "addnoteempty":
      return createMessage(p, MessageType.Note);
    case "addwatchempty":
      return createMessage(p, MessageType.Watchlist, { secret: true });
    case "deletemessage":
      if (await confirmDelete()) await deleteMessage(p, id);
      return;
    case "deletemessageempty":
      if (await confirmDelete()) await deleteMessage(p, id, true);
      return;
    case "editmessage":
      return editMessage(p, id);
    case "editmessageempty":
      return editMessage(p, id, true);
    case "editmessageexpiry":
      return editMessageExpiry(p, id);
    case "editmessageexpiryempty":
      return editMessageExpiry(p, id, true);
    case "editmessageseverity":
      return editMessageSeverity(p, id);
    case "secretmessage":
      return toggleMessageSecrecy(p, id);
    case "searchmessages":
      return browseMessages(p, { index: String(params.value ?? "") });
    case "nonalpha":
      return browseMessages(p, { index: Number(params.index) });
    case "showmessages":
      return browseMessages(p, { index: String(params.index ?? "") });
    case "showmemo":
      return browseMessages(p, { type: MessageType.Memo });
    case "showwatch":
      return browseMessages(p, { type: MessageType.Watchlist });
    case "showwatchfilter":
      return browseMessages(p, { type: MessageType.Watchlist, filter: true });
    case "showmessageuserkey":
      return browseMessages(p, { targetUserkey: userkey, agegate: !params.showall });
    case "messageedits": {
      const edits = await db.messageEdits(id);
      if (edits !== null) p.openWindow({ id: `${UI}:edits`, kind: "browse", title: "Note edits", width: 500, height: 400, data: { html: edits } });
      return;
    }
  }
});

/** client/proc/self_notes(): "View Admin Remarks" */
addVerb({
  name: "self_notes",
  label: "View Admin Remarks",
  category: "OOC",
  run: (p) => {
    if (!settings.game.seeOwnNotes) {
      p.toChat("<span class='notice'>Sorry, that function is not enabled on this server.</span>");
      return;
    }
    return browseMessages(p, { targetUserkey: p.userkey, linkless: true });
  },
});
