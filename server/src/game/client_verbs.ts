// client/verbs/ooc.dm, admin/verbs/pray.dm and the chat toggles of preferences_toggles.dm: the message of the day and
// the admin notice, ignoring players on OOC, tracked playtime, OOC colours, the server policy, praying, and switching
// OOC, deadchat, prayers and radio chatter on and off
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Trait } from "../engine/traits";
import type { Player } from "../net/player";
import { settings } from "../config";
import { log, LogCategory } from "../log";
import { ChatType } from "@vmstation/shared";
import { addVerb } from "./verbs";
import { prompts } from "./input";
import { messageAdmins } from "./announce";
import { keyName } from "./investigate";
import { savePreferences, sanitizeOoccolor } from "./preferences";
import { sanitize } from "./util";
import { getExpReport } from "./job_exp";
import { getPolicy, PolicyKeyword } from "./policy";
import { chatState, toggleOoc, toggleDooc, handleSpamPrevention, Mute, sayState } from "./speech";
import { Observer } from "./mobs/observer";
import { BrainMob } from "./mobs/brain";
import { Living } from "./mobs/living";
import { Human } from "./mobs/human";
import { isCultist } from "./antag/cult";
import { religion } from "./religion/religion";
import { R_ADMIN, R_FUN } from "../admin/rights";
import { SSblackbox, FeedbackType } from "./blackbox";
import { adminSc, adminFullMonty } from "./admin_links";

/** MAX_MESSAGE_LEN */
const MAX_MESSAGE_LEN = 1024;

/** GLOB.admin_notice: an announcement for the round that everyone joining sees */
let adminNotice = "";

/** new_player/Login(): the message of the day and the admin notice, for someone arriving in the lobby */
export function showLoginMessages(p: Player): void {
  if (settings.server.motd) p.toChat(`<div class="motd">${escapeHtml(settings.server.motd)}</div>`);
  if (adminNotice) p.toChat(`<span class='notice'><b>Admin Notice:</b>\n \t ${escapeHtml(adminNotice)}</span>`);
}

// ---- OOC colours ----

/** colorooc(): "Set Your OOC Color". Admins only: the original also allowed BYOND members */
async function colorOoc(p: Player): Promise<void> {
  if (!p.checkRights(R_ADMIN)) return;
  const colour = await prompts.colour(p, "OOC color", "Please select your OOC color.");
  if (colour) {
    p.prefs.ooccolor = sanitizeOoccolor(colour);
    savePreferences(p);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Set OOC Color");
}

/** set_ooc(): "Set Player OOC Color", the colour every player's OOC is drawn in */
async function setOoc(p: Player): Promise<void> {
  const colour = await prompts.colour(p, "Set Player OOC Color", "Modifies player OOC Color");
  if (colour) chatState.oocColor = sanitizeOoccolor(colour);
}

// ---- ignoring ----

/** ignore_key(): toggle a player on the ignore list */
function ignoreKey(p: Player, C: Player, displayedKey: string): void {
  const i = p.prefs.ignoring.indexOf(C.key);
  if (i >= 0) p.prefs.ignoring.splice(i, 1);
  else p.prefs.ignoring.push(C.key);
  p.toChat(`You are ${p.prefs.ignoring.includes(C.key) ? "now" : "no longer"} ignoring ${escapeHtml(displayedKey)} on the OOC channel.`);
  savePreferences(p);
}

/** select_ignore(): "Ignore". A ghost sees other ghosts by their ghost's name as well */
async function selectIgnore(p: Player): Promise<void> {
  if (!p.mob) return;
  const seeGhostNames = p.mob instanceof Observer;
  const choices = new Map<string, Player>();
  let displayedChoicename = "";
  for (const C of world.players) {
    if (!C.connected) continue;
    displayedChoicename = C.key;
    if (C.mob instanceof Observer && seeGhostNames) choices.set(`${C.mob.name}(${displayedChoicename})`, C);
    else choices.set(displayedChoicename, C);
  }
  const labels = [...choices.keys()].sort((a, b) => a.localeCompare(b));
  const selection = await prompts.choose(p.mob, "Please, select a player!", labels);
  const C = selection === null ? undefined : choices.get(selection);
  if (!C) return;
  if (C === p) {
    p.toChat("You can't ignore yourself.");
    return;
  }
  // The name passed on is the last one built above, as in the original
  ignoreKey(p, C, displayedChoicename);
}

// ---- playtime, policy ----

/** self_playtime(): "View tracked playtime" */
async function selfPlaytime(p: Player): Promise<void> {
  if (!settings.game.useExpTracking) {
    p.toChat("<span class='notice'>Sorry, tracking is currently disabled.</span>");
    return;
  }
  const body = `<BR>Playtime:${await getExpReport(p)}`;
  p.openWindow({ id: `playerplaytime:${p.userkey}`, kind: "browse", title: `Playtime for ${p.key}`, width: 550, height: 615, data: { html: body } });
}

/** get_policy_keywords(): the mob's type, its job and special role, its antagonists, its species or its brain's MMI */
function policyKeywords(M: Mob): string[] {
  const keywords: string[] = [M.type];
  const mind = M.mind;
  if (mind) {
    if (mind.assignedRole) keywords.push(mind.assignedRole);
    if (mind.specialRole) keywords.push(mind.specialRole);
    for (const A of mind.antagDatums) keywords.push(A.type);
  }
  if (M instanceof BrainMob && M.container) keywords.push(M.container.type);
  if (M instanceof Human) {
    keywords.push(M.species.type);
  }
  return keywords;
}

/** policy(): "Show Policy", the server rules for the character being played */
function showPolicy(p: Player): void {
  if (!p.mob) return;
  const policytext = [getPolicy(PolicyKeyword.VerbHeader) ?? "", "<hr>"];
  let anything = false;
  for (const keyword of policyKeywords(p.mob)) {
    const text = getPolicy(keyword);
    if (!text) continue;
    policytext.push(text, "<hr>");
    anything = true;
  }
  if (!anything) policytext.push("No related rules found.");
  p.openWindow({ id: "policy", kind: "browse", title: "Policy", width: 400, height: 500, data: { html: policytext.join("") } });
}

// ---- praying ----

/** pray(): a message to the gods, which is to say the admins. Chaplains, cultists and the spiritual are marked out */
export function pray(M: Mob, text: string): void {
  // This is here to try to identify lag problems
  if (sayState.disabled) return void M.toChat("<span class='danger'>Speech is currently admin-disabled.</span>");
  let msg = text.slice(0, MAX_MESSAGE_LEN - 1);
  if (!msg) return;
  log(LogCategory.Prayer, `${M.client?.key ?? M.userkey}/(${M.name}): ${msg}`);
  const C = M.client;
  if (C) {
    if (C.muted & Mute.Pray) {
      M.toChat("<span class='danger'>You cannot pray (muted).</span>");
      return;
    }
    if (handleSpamPrevention(C, msg, Mute.Pray)) return;
  }
  let cross = "bible";
  let fontColor = "purple";
  let prayerType = "PRAYER";
  let deity: string | null = null;
  const chaplain = M instanceof Human && M.job === "Chaplain";
  if (chaplain) {
    cross = "kingyellow";
    fontColor = "blue";
    prayerType = "CHAPLAIN PRAYER";
    if (religion.deity) deity = religion.deity;
  } else if (isCultist(M)) {
    cross = "tome";
    fontColor = "red";
    prayerType = "CULTIST PRAYER";
    deity = "Nar'Sie";
  } else if (M instanceof Living && M.traits.has(Trait.Spiritual)) {
    cross = "holylight";
    fontColor = "blue";
    prayerType = "SPIRITUAL PRAYER";
  }
  const msgTmp = escapeHtml(msg);
  msg = `<span class='adminnotice'><span data-icon='icons/obj/storage' data-state='${cross}'></span><b><font color=${fontColor}>${prayerType}${deity ? ` (to ${escapeHtml(deity)})` : ""}: </font>${adminFullMonty(M)} ${adminSc(M)}:</b> <span class='linkify'>${msgTmp}</span></span>`;
  for (const A of world.players) {
    if (!A.isAdmin() || !A.prefs.listenPrayers) continue;
    A.toChat(msg, ChatType.Admin);
    if (A.prefs.soundPrayers && chaplain) A.sendSound({ file: "sound/effects/pray", volume: 100 });
  }
  M.toChat(`<span class='info'>You pray to the gods: "${msgTmp}"</span>`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Prayer");
}

// ---- admin switches ----

/** toggleooc(): "Toggle OOC" */
export function toggleOocVerb(p: Player): void {
  toggleOoc();
  log(LogCategory.Admin, `${keyName(p.userkey)} toggled OOC.`);
  messageAdmins(`${keyName(p.userkey)} toggled OOC.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle OOC", chatState.oocEnabled ? "Enabled" : "Disabled"]);
}

/** toggleoocdead(): "Toggle Dead OOC" */
export function toggleDoocVerb(p: Player): void {
  toggleDooc();
  log(LogCategory.Admin, `${keyName(p.userkey)} toggled OOC.`);
  messageAdmins(`${keyName(p.userkey)} toggled Dead OOC.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle Dead OOC", chatState.doocEnabled ? "Enabled" : "Disabled"]);
}

/** set_admin_notice(): an announcement everyone joining this round sees; blank removes it */
async function setAdminNotice(p: Player): Promise<void> {
  if (!p.isAdmin() || !p.mob) return;
  const notice = await prompts.text(p.mob, "Set Notice", "Set a public notice for this round. Everyone who joins the server will see it.\n(Leaving it blank will delete the current notice):", MAX_MESSAGE_LEN);
  if (notice === null || notice === adminNotice) return;
  if (notice === "") {
    messageAdmins(`${keyName(p.userkey)} removed the admin notice.`);
    log(LogCategory.Admin, `${keyName(p.userkey)} removed the admin notice:\n${adminNotice}`);
  } else {
    messageAdmins(`${keyName(p.userkey)} set the admin notice.`);
    log(LogCategory.Admin, `${keyName(p.userkey)} set the admin notice:\n${notice}`);
    world.broadcast(`<span class='adminnotice'><b>Admin Notice:</b>\n \t ${escapeHtml(notice)}</span>`);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Set Admin Notice");
  adminNotice = notice;
}

// ---- the verbs ----

addVerb({ name: "motd", label: "MOTD", category: "OOC", run: (p) => {
  if (settings.server.motd) p.toChat(`<div class="motd">${escapeHtml(settings.server.motd)}</div>`);
  else p.toChat("<span class='notice'>The Message of the Day has not been set.</span>");
} });
addVerb({ name: "admin_notice", label: "Adminnotice", category: "Admin", run: (p) => {
  if (adminNotice) p.toChat(`<span class='boldnotice'>Admin Notice:</span>\n \t ${escapeHtml(adminNotice)}`);
  else p.toChat("<span class='notice'>There are no admin notices at the moment.</span>");
} });
addVerb({ name: "self_playtime", label: "View tracked playtime", category: "OOC", available: () => settings.game.useExpTracking, run: (p) => void selfPlaytime(p) });
addVerb({ name: "select_ignore", label: "Ignore", category: "OOC", run: (p) => void selectIgnore(p) });
addVerb({ name: "policy", label: "Show Policy", category: "OOC", run: (p) => showPolicy(p) });
addVerb({ name: "pray", label: "Pray", category: "IC", run: async (p, a) => {
  const M = p.mob;
  if (!M) return;
  const text = typeof a.text === "string" ? a.text : await prompts.text(M, "Pray", "", MAX_MESSAGE_LEN);
  if (text) pray(M, text);
} });
const NO_MEMORY_WHEN_DEAD = "<span class='danger'>You are dead! You have no mind to store memory!</span>";
// mob.dm memory() and add_memory(): the character's notes, with their objectives under them
addVerb({ name: "memory", label: "Notes", category: "IC", run: (p) => {
  const M = p.mob;
  if (!M) return;
  if (M instanceof Observer) M.toChat(NO_MEMORY_WHEN_DEAD);
  else if (M.mind) M.mind.showMemory(M);
  else M.toChat("You don't have a mind datum for some reason, so you can't look at your notes, if you had any.");
} });
/** memory_throttle_time: a note every five seconds */
const nextNote = new WeakMap<Mob, number>();
addVerb({ name: "add_memory", label: "Add Note", category: "IC", run: async (p, a) => {
  const M = p.mob;
  if (!M) return;
  if (M instanceof Observer) return M.toChat(NO_MEMORY_WHEN_DEAD);
  if (!M.mind) {
    M.toChat("You don't have a mind datum for some reason, so you can't add a note to it.");
    return;
  }
  const msg = typeof a.text === "string" ? a.text : await prompts.text(M, "Add Note", "", MAX_MESSAGE_LEN);
  if (!msg || !M.mind || world.time < (nextNote.get(M) ?? 0)) return;
  nextNote.set(M, world.time + 50);
  M.mind.storeMemory(sanitize(msg.slice(0, MAX_MESSAGE_LEN - 1)));
} });
addVerb({ name: "colorooc", label: "Set Your OOC Color", category: "Preferences", available: (p) => p.checkRights(R_ADMIN), run: (p) => void colorOoc(p) });
// etips.dm: the examine tooltips on inventory items
addVerb({ name: "toggle_tips", label: "Toggle Examine Tooltips", category: "Preferences", run: (p) => {
  p.prefs.enableTips = !p.prefs.enableTips;
  savePreferences(p);
  p.mob?.updateHud();
  p.toChat(`<span class='danger'>Examine tooltips ${p.prefs.enableTips ? "en" : "dis"}abled.</span>`);
} });
addVerb({ name: "change_tip_delay", label: "Set Examine Tooltip Delay", category: "Preferences", run: async (p) => {
  if (!p.mob) return;
  const raw = await prompts.text(p.mob, "Enter tooltip delay", "Enter the tooltip delay in milliseconds (default: 500)", 10);
  // text2num(): anything that isn't a number is no delay at all
  const indelay = raw === null ? Number.NaN : Number.parseFloat(raw);
  p.prefs.tipDelay = Number.isFinite(indelay) ? indelay : 0;
  savePreferences(p);
  p.mob.updateHud();
  p.toChat(`<span class='danger'>Tooltip delay set to ${Number.isFinite(indelay) ? indelay : ""} milliseconds.</span>`);
} });

// Admin verbs
addVerb({ name: "toggleooc", label: "Toggle OOC", category: "Server", rights: R_ADMIN, run: (p) => toggleOocVerb(p) });
addVerb({ name: "toggleoocdead", label: "Toggle Dead OOC", category: "Server", rights: R_ADMIN, run: (p) => toggleDoocVerb(p) });
addVerb({ name: "set_admin_notice", label: "Set Admin Notice", category: "Special Verbs", rights: 0, run: (p) => void setAdminNotice(p) });
addVerb({ name: "set_ooc", label: "Set Player OOC Color", category: "Fun", rights: R_FUN, run: (p) => void setOoc(p) });
addVerb({ name: "reset_ooc", label: "Reset Player OOC Color", category: "Fun", rights: R_FUN, run: () => {
  chatState.oocColor = null;
} });
