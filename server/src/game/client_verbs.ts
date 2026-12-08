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
import { saveAll } from "./preferences";
import { getExpReport } from "./job_exp";
import { getPolicy, PolicyKeyword } from "./policy";
import { chatState, toggleOoc, toggleDooc, handleSpamPrevention, Mute } from "./speech";
import { Observer } from "./mobs/observer";
import { BrainMob } from "./mobs/brain";
import { Living } from "./mobs/living";
import { Human } from "./mobs/human";
import { isCultist } from "./antag/cult";
import { religion } from "./religion/religion";
import { R_ADMIN, R_FUN } from "../admin/rights";
import { SSblackbox, FeedbackType } from "./blackbox";

/** MAX_MESSAGE_LEN */
const MAX_MESSAGE_LEN = 1024;

/** GLOB.admin_notice: an announcement for the round that everyone joining sees */
let adminNotice = "";

/** new_player/Login(): the message of the day and the admin notice, for someone arriving in the lobby */
export function showLoginMessages(p: Player): void {
  if (settings.server.motd) p.toChat(`<div class="motd">${escapeHtml(settings.server.motd)}</div>`);
  if (adminNotice) p.toChat(`<span class='notice'><b>Admin Notice:</b>\n \t ${escapeHtml(adminNotice)}</span>`);
}

/** The admin links after a name in prayers: player panel, view variables and follow */
function adminFullMonty(M: Mob): string {
  const link = (act: string, label: string) => `(<a href='#' data-action='ui' data-ui='admin' data-act='${act}' data-id='${M.id}'>${label}</a>)`;
  return `${escapeHtml(keyName(M))} ${link("pp", "PP")} ${link("vv", "VV")} ${link("follow", "FLW")}`;
}

// ---- OOC colours ----

/** sanitize_ooccolor(): the colour with its lightness held to 40% at most, so it reads on the chat background */
function sanitizeOoccolor(color: string): string {
  const r = parseInt(color.slice(1, 3), 16) / 255;
  const g = parseInt(color.slice(3, 5), 16) / 255;
  const b = parseInt(color.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  const L = Math.min(l, 0.4);
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  let rgb: number[];
  if (s === 0) rgb = [L, L, L];
  else {
    const q = L < 0.5 ? L * (1 + s) : L + s - L * s;
    const p = 2 * L - q;
    rgb = [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
  }
  return `#${rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`;
}

const HEX_COLOUR = /^#?[0-9a-f]{6}$/i;

/** input() as color: a hex colour, or null if cancelled or not a colour */
async function inputColour(p: Player, title: string, prompt: string): Promise<string | null> {
  if (!p.mob) return null;
  const raw = (await prompts.text(p.mob, title, prompt, 7))?.trim();
  if (!raw || !HEX_COLOUR.test(raw)) return null;
  return raw.startsWith("#") ? raw : `#${raw}`;
}

/** colorooc(): "Set Your OOC Color". Admins only: the original also allowed BYOND members */
async function colorOoc(p: Player): Promise<void> {
  if (!p.checkRights(R_ADMIN)) return;
  const colour = await inputColour(p, "OOC color", "Please select your OOC color.");
  if (colour) {
    p.prefs.ooccolor = sanitizeOoccolor(colour);
    saveAll(p);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Set OOC Color");
}

/** set_ooc(): "Set Player OOC Color", the colour every player's OOC is drawn in */
async function setOoc(p: Player): Promise<void> {
  const colour = await inputColour(p, "Set Player OOC Color", "Modifies player OOC Color");
  if (colour) chatState.oocColor = sanitizeOoccolor(colour);
}

// ---- ignoring ----

/** ignore_key(): toggle a player on the ignore list */
function ignoreKey(p: Player, C: Player, displayedKey: string): void {
  const i = p.prefs.ignoring.indexOf(C.key);
  if (i >= 0) p.prefs.ignoring.splice(i, 1);
  else p.prefs.ignoring.push(C.key);
  p.toChat(`You are ${p.prefs.ignoring.includes(C.key) ? "now" : "no longer"} ignoring ${escapeHtml(displayedKey)} on the OOC channel.`);
  saveAll(p);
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
  p.openWindow({ id: `playerplaytime:${p.ckey}`, kind: "browse", title: `Playtime for ${p.key}`, width: 550, height: 615, data: { html: body } });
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
    const species = M.speciesPath();
    if (species) keywords.push(species);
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
  let msg = text.slice(0, MAX_MESSAGE_LEN - 1);
  if (!msg) return;
  log(LogCategory.Prayer, `${M.client?.key ?? M.ckey}/(${M.name}): ${msg}`);
  const C = M.client;
  if (C) {
    if (C.muted & Mute.Pray) {
      M.toChat("<span class='danger'>You cannot pray (muted).</span>");
      return;
    }
    if (handleSpamPrevention(C, msg, Mute.Pray)) return;
  }
  let fontColor = "purple";
  let prayerType = "PRAYER";
  let deity: string | null = null;
  const chaplain = M.mind?.assignedRole === "Chaplain";
  if (chaplain) {
    fontColor = "blue";
    prayerType = "CHAPLAIN PRAYER";
    if (religion.deity) deity = religion.deity;
  } else if (isCultist(M)) {
    fontColor = "red";
    prayerType = "CULTIST PRAYER";
    deity = "Nar'Sie";
  } else if (M instanceof Living && M.traits.has(Trait.Spiritual)) {
    fontColor = "blue";
    prayerType = "SPIRITUAL PRAYER";
  }
  const msgTmp = escapeHtml(msg);
  msg = `<span class='adminnotice'><b><font color=${fontColor}>${prayerType}${deity ? ` (to ${escapeHtml(deity)})` : ""}: </font>${adminFullMonty(M)}:</b> <span class='linkify'>${msgTmp}</span></span>`;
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
  log(LogCategory.Admin, `${keyName(p.ckey)} toggled OOC.`);
  messageAdmins(`${keyName(p.ckey)} toggled OOC.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle OOC", chatState.oocEnabled ? "Enabled" : "Disabled"]);
}

/** toggleoocdead(): "Toggle Dead OOC" */
export function toggleDoocVerb(p: Player): void {
  toggleDooc();
  log(LogCategory.Admin, `${keyName(p.ckey)} toggled OOC.`);
  messageAdmins(`${keyName(p.ckey)} toggled Dead OOC.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle Dead OOC", chatState.doocEnabled ? "Enabled" : "Disabled"]);
}

/** set_admin_notice(): an announcement everyone joining this round sees; blank removes it */
async function setAdminNotice(p: Player): Promise<void> {
  if (!p.isAdmin() || !p.mob) return;
  const notice = await prompts.text(p.mob, "Set Notice", "Set a public notice for this round. Everyone who joins the server will see it.\n(Leaving it blank will delete the current notice):", MAX_MESSAGE_LEN);
  if (notice === null || notice === adminNotice) return;
  if (notice === "") {
    messageAdmins(`${keyName(p.ckey)} removed the admin notice.`);
    log(LogCategory.Admin, `${keyName(p.ckey)} removed the admin notice:\n${adminNotice}`);
  } else {
    messageAdmins(`${keyName(p.ckey)} set the admin notice.`);
    log(LogCategory.Admin, `${keyName(p.ckey)} set the admin notice:\n${notice}`);
    world.broadcast(`<span class='adminnotice'><b>Admin Notice:</b>\n \t ${escapeHtml(notice)}</span>`);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Set Admin Notice");
  adminNotice = notice;
}

/** A chat_toggles or toggles switch: flip the preference, save, and say what it does now */
type PrefSwitch = "listenOoc" | "listenBankCard" | "listenRadio" | "listenDeadchat" | "listenPrayers" | "soundAdminhelp" | "soundPrayers";
function flip(p: Player, pref: PrefSwitch, describe: (on: boolean) => string): void {
  p.prefs[pref] = !p.prefs[pref];
  saveAll(p);
  p.toChat(describe(p.prefs[pref]));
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
addVerb({ name: "colorooc", label: "Set Your OOC Color", category: "Preferences", available: (p) => p.checkRights(R_ADMIN), run: (p) => void colorOoc(p) });
addVerb({ name: "listen_ooc", label: "Show/Hide OOC", category: "Preferences", run: (p) => flip(p, "listenOoc", (on) => `You will ${on ? "now" : "no longer"} see messages on the OOC channel.`) });
// etips.dm: the examine tooltips on inventory items
addVerb({ name: "toggle_tips", label: "Toggle Examine Tooltips", category: "Preferences", run: (p) => {
  p.prefs.enableTips = !p.prefs.enableTips;
  saveAll(p);
  p.mob?.updateHud();
  p.toChat(`<span class='danger'>Examine tooltips ${p.prefs.enableTips ? "en" : "dis"}abled.</span>`);
} });
addVerb({ name: "change_tip_delay", label: "Set Examine Tooltip Delay", category: "Preferences", run: async (p) => {
  if (!p.mob) return;
  const raw = await prompts.text(p.mob, "Enter tooltip delay", "Enter the tooltip delay in milliseconds (default: 500)", 10);
  // text2num(): anything that isn't a number is no delay at all
  const indelay = raw === null ? Number.NaN : Number.parseFloat(raw);
  p.prefs.tipDelay = Number.isFinite(indelay) ? indelay : 0;
  saveAll(p);
  p.mob.updateHud();
  p.toChat(`<span class='danger'>Tooltip delay set to ${Number.isFinite(indelay) ? indelay : ""} milliseconds.</span>`);
} });
addVerb({ name: "listen_bank_card", label: "Show/Hide Income Updates", category: "Preferences", run: (p) => flip(p, "listenBankCard", (on) => `You will ${on ? "now" : "no longer"} be notified when you get paid.`) });

// Admin preferences (Prefs - Admin)
addVerb({ name: "toggleadminhelpsound", label: "Hear/Silence Adminhelps", category: "Prefs - Admin", rights: 0, run: (p) => flip(p, "soundAdminhelp", (on) => `You will ${on ? "now" : "no longer"} hear a sound when adminhelps arrive.`) });
addVerb({ name: "toggle_hear_radio", label: "Show/Hide Radio Chatter", category: "Prefs - Admin", rights: 0, run: (p) => flip(p, "listenRadio", (on) => `You will ${on ? "now" : "no longer"} see radio chatter from nearby radios or speakers`) });
addVerb({ name: "deadchat", label: "Show/Hide Deadchat", category: "Prefs - Admin", rights: R_ADMIN, run: (p) => flip(p, "listenDeadchat", (on) => `You will ${on ? "now" : "no longer"} see deadchat.`) });
addVerb({ name: "toggleprayers", label: "Show/Hide Prayers", category: "Prefs - Admin", rights: R_ADMIN, run: (p) => flip(p, "listenPrayers", (on) => `You will ${on ? "now" : "no longer"} see prayerchat.`) });
addVerb({ name: "toggle_prayer_sound", label: "Hear/Silence Prayer Sounds", category: "Prefs - Admin", rights: R_ADMIN, run: (p) => flip(p, "soundPrayers", (on) => `You will ${on ? "now" : "no longer"} hear a sound when prayers arrive.`) });

// Admin verbs
addVerb({ name: "toggleooc", label: "Toggle OOC", category: "Server", rights: R_ADMIN, run: (p) => toggleOocVerb(p) });
addVerb({ name: "toggleoocdead", label: "Toggle Dead OOC", category: "Server", rights: R_ADMIN, run: (p) => toggleDoocVerb(p) });
addVerb({ name: "set_admin_notice", label: "Set Admin Notice", category: "Special Verbs", rights: 0, run: (p) => void setAdminNotice(p) });
addVerb({ name: "set_ooc", label: "Set Player OOC Color", category: "Fun", rights: R_FUN, run: (p) => void setOoc(p) });
addVerb({ name: "reset_ooc", label: "Reset Player OOC Color", category: "Fun", rights: R_FUN, run: () => {
  chatState.oocColor = null;
} });
