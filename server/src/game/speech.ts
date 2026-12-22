// talking. say, radio, ooc, looc, deadchat, adminhelp, asay. All the ways to yell at each other
import { logTalk, LogType } from "./individual_log";
import { markHeardSpeech } from "./hearing";
import { createChatMessage, flickSpeechBubble, sayTest, wantsRunechat } from "./runechat";
import { world } from "../engine/world";
import { escapeHtml, HEAR_1 } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { settings } from "../config";
import { icFilter } from "./ic_filter";
import { Living } from "./mobs/living";
import { Carbon, Human } from "./mobs/human";
import { Trait, SPECIES_TRAIT } from "../engine/traits";
import { resolvedVars } from "../engine/typetree";
import { airOf as airOfTurf } from "./atmos/air";
import { ONE_ATMOSPHERE } from "./atmos/gas";
import { Observer, followLink } from "./mobs/observer";
import { deadWith } from "./dead_chat";
import { pick, prob, rand } from "./util";
import { LANGUAGES, comprehend, scramble, tongueHooks, languageIcon } from "./languages";
import { runEmote } from "./emote";
import { cluwneBanned, cluwneDenied, cluwneOutOfCharacterDenied, honkify } from "./cluwne";

/** What a cluwne-banned player can still say, in honks */
const CLUWNE_MODES: readonly string[] = ["", "say", "whisper"];
import { ChatType } from "@vmstation/shared";
import { prompts } from "./input";
import { emojiParse } from "./emoji";
import { messageAdmins } from "./announce";
import { keyName } from "./investigate";
import { R_ADMIN } from "../admin/rights";
import { SSblackbox, FeedbackType } from "./blackbox";
import type { InternalRadio } from "./items/implants";
import { getRadioName, getRadioSpan, RADIO_CHANNELS } from "./communications";
import { Movable } from "../engine/movable";
import { ITALICS, NOPASS, REDUCE_RANGE, type Item } from "../engine/item";
import { jsonStrings } from "./strings";
import type { Turf } from "../engine/turf";

/** The role ban that keeps someone out of OOC */
const ROLE_OOC = "OOC";

/** radio channel prefixes, same keys as the original (:e engineering, :s security...) */
export const RADIO_KEYS: Record<string, string> = {
  h: "department", r: "right ear", l: "left ear", i: "intercom", c: "Command", s: "Security", e: "Engineering",
  m: "Medical", n: "Science", u: "Supply", v: "Service", y: "CentCom", t: "Syndicate", b: "binary", g: "changeling", a: "alien", k: "monkey",
  o: "AI Private",
};

/** MUTE_* (__DEFINES/admin.dm): what a player is muted from, as bit flags on Player.muted */
export enum Mute {
  IC = 1 << 0,
  OOC = 1 << 1,
  Pray = 1 << 2,
  Adminhelp = 1 << 3,
  Deadchat = 1 << 4,
  All = ~0,
}

/** GLOB.ooc_allowed, GLOB.dooc_allowed (OOC for the dead), the LOOC and deadchat switches, and GLOB.OOC_COLOR: the
 * colour every non-admin OOC message is drawn in, null for the stylesheet's own */
export const chatState = { oocEnabled: true, doocEnabled: true, loocEnabled: true, deadchatEnabled: true, oocColor: null as string | null };

/** toggle_ooc(): set OOC on or off (or flip it), telling everyone when it changes */
export function toggleOoc(toggle: boolean | null = null): void {
  if (toggle !== null) {
    if (toggle === chatState.oocEnabled) return;
    chatState.oocEnabled = toggle;
  } else chatState.oocEnabled = !chatState.oocEnabled;
  world.broadcast(`<B>The OOC channel has been globally ${chatState.oocEnabled ? "enabled" : "disabled"}.</B>`);
}

/** toggle_dooc(): set OOC for the dead on or off, or flip it */
export function toggleDooc(toggle: boolean | null = null): void {
  if (toggle !== null) {
    if (toggle === chatState.doocEnabled) return;
    chatState.doocEnabled = toggle;
  } else chatState.doocEnabled = !chatState.doocEnabled;
}

/** What each mute covers, for the mute messages */
export const MUTE_NAMES = new Map<Mute, string>([
  [Mute.IC, "IC (say and emote)"],
  [Mute.OOC, "OOC"],
  [Mute.Pray, "pray"],
  [Mute.Adminhelp, "adminhelp, admin PM and ASAY"],
  [Mute.Deadchat, "deadchat and DSAY"],
  [Mute.All, "everything"],
]);

/** cmd_admin_mute() called by the spam filter: the mute is applied and the admins told */
export function autoMute(C: Player, muteType: Mute): void {
  const muteString = MUTE_NAMES.get(muteType);
  if (!muteString) return;
  C.muted |= muteType;
  log(LogCategory.Admin, `SPAM AUTOMUTE: auto-muted ${keyName(C.userkey)} from ${muteString}`);
  messageAdmins(`SPAM AUTOMUTE: auto-muted ${keyName(C.userkey)} from ${muteString}.`);
  C.toChat(`You have been auto-muted from ${muteString} by the SPAM AUTOMUTE system. Contact an admin.`);
}

/** SPAM_TRIGGER_WARNING and SPAM_TRIGGER_AUTOMUTE: identical messages before the warning and the automute */
const SPAM_TRIGGER_WARNING = 5;
const SPAM_TRIGGER_AUTOMUTE = 10;

/**
 * handle_spam_prevention(): true if the message is dropped. More than SPAM_TRIGGER_AUTOMUTE messages in five seconds
 * are suppressed, and twice that mutes the sender; with AUTOMUTE_ON, repeating the same message mutes them too.
 */
export function handleSpamPrevention(p: Player, message: string, muteType: Mute): boolean {
  p.totalMessageCount += 1;
  // The count acted on, kept through a reset
  const cache = p.totalMessageCount;
  if (p.totalCountReset <= world.time) {
    p.totalMessageCount = 0;
    p.totalCountReset = world.time + 50;
  }
  if (cache >= SPAM_TRIGGER_AUTOMUTE * 2) {
    p.totalMessageCount = 0;
    p.totalCountReset = 0;
    autoMute(p, muteType);
    return true;
  }
  if (cache >= SPAM_TRIGGER_AUTOMUTE) return true;
  if (settings.game.automuteOn && !p.isAdmin() && p.lastMessage === message) {
    p.lastMessageCount++;
    if (p.lastMessageCount >= SPAM_TRIGGER_AUTOMUTE) {
      p.toChat("<span class='danger'>You have exceeded the spam filter limit for identical messages. An auto-mute was applied.</span>");
      autoMute(p, muteType);
      return true;
    }
    if (p.lastMessageCount >= SPAM_TRIGGER_WARNING) p.toChat("<span class='danger'>You are nearing the spam filter limit for identical messages.</span>");
    return false;
  }
  p.lastMessage = message;
  p.lastMessageCount = 0;
  return false;
}

/** GLOB.say_disabled: Disable all communication verbs, to identify lag problems */
export const sayState = { disabled: false };
const SAY_DISABLED_MESSAGE = "<span class='danger'>Speech is currently admin-disabled.</span>";

/** Entry point from the network */
export function handleSay(p: Player, raw: string, mode: string) {
  let text = raw.replace(/[\r\n\t]+/g, " ").trim();
  if (!text) return;
  const mob = p.mob;
  // The web admin panel is out of the game: nothing to speak, whisper or emote with
  if (p.inPanel && ["", "say", "whisper", "me"].includes(mode)) {
    p.toChat("<span class='warning'>The admin panel is not in the game. Use OOC, or one of the admin channels.</span>");
    return;
  }
  // Cluwne banned: talking, whispering and emotes come out as honks; nothing else gets through, OOC and LOOC included
  if (cluwneBanned(p)) {
    if (!CLUWNE_MODES.includes(mode) || !mob) return void cluwneDenied(p, mode || "that");
    // radio and channel prefixes just come out of your mouth
    text = text.replace(/^(;|[:.#]\S\s*)/, "").trim();
    if (!text) return;
    text = honkify(text);
  }
  // say, whisper, me, deadchat, OOC and the adminhelp check it; the admin channels and LOOC don't
  if (sayState.disabled && !["asay", "msay", "dsay", "looc"].includes(mode)) return void p.toChat(SAY_DISABLED_MESSAGE);
  switch (mode) {
    case "ooc":
      return void ooc(p, text);
    case "looc":
      return looc(p, text);
    case "adminhelp":
      return void import("../admin/ahelp").then(({ adminHelp }) => adminHelp(p, text));
    case "asay":
      return asay(p, text);
    case "msay":
      return msay(p, text);
    case "dsay":
      if (p.isAdmin()) dsay(p, text);
      return;
    case "me":
      if (mob) return customEmote(mob, text);
      return;
    case "whisper":
      if (mob) return speak(mob, text, "whisper");
      return;
    default:
      if (!mob) return void ooc(p, text); // Lobby people typing in the say bar get ooc. The original did this too
      if (text.startsWith("*")) return mob.emote(text.slice(1), true);
      mob.say(text);
  }
}

/** Muted from speaking in character, or stopped by the spam filter */
export function cannotSendIC(p: Player | null, message: string, ignoreSpam = false): boolean {
  if (!p) return false;
  if (p.muted & Mute.IC) return p.toChat("You cannot send IC messages (muted)."), true;
  return !ignoreSpam && handleSpamPrevention(p, message, Mute.IC);
}

/** can_speak_basic()'s half of that */
function mutedIC(p: Player | null) {
  if (!p || !(p.muted & Mute.IC)) return false;
  p.toChat("<span class='danger'>You cannot speak in IC (muted).</span>");
  return true;
}

/** The start of a message that was probably meant for the game: a radio or say prefix, or "say" */
const IN_GAME_PREFIXES = [".", ";", ":", "#"];

/** client/verb/ooc() */
export async function ooc(p: Player, text: string): Promise<void> {
  if (cluwneOutOfCharacterDenied(p, "OOC")) return;
  // Players in the lobby have no mob; the original's new_player was one, and could never be dead
  const mob = p.mob;
  if (!p.isAdmin()) {
    if (!chatState.oocEnabled) {
      p.toChat("<span class='danger'>OOC is globally muted.</span>");
      return;
    }
    if (!chatState.doocEnabled && mob?.stat === Stat.Dead) {
      p.toChat("<span class='danger'>OOC for dead mobs has been turned off.</span>");
      return;
    }
    if (p.muted & Mute.OOC) {
      p.toChat("<span class='danger'>You cannot use OOC (muted).</span>");
      return;
    }
  }
  if (p.isRoleBanned(ROLE_OOC)) {
    p.toChat("<span class='danger'>You have been banned from OOC.</span>");
    return;
  }
  const raw = text.slice(0, MAX_MESSAGE_LEN - 1);
  if (!raw) return;
  const msg = emojiParse(escapeHtml(raw));
  // Prompts go to a mob, so only a player with one can be asked
  if (mob && (IN_GAME_PREFIXES.includes(raw.charAt(0)) || raw.slice(0, 4).toLowerCase().includes("say"))) {
    const answer = await prompts.alert(mob, `Your message "${raw}" looks like it was meant for in game communication, say it in OOC?`, "Meant for OOC?", ["No", "Yes"]);
    if (answer !== "Yes") return;
  }
  if (!p.isAdmin()) {
    if (handleSpamPrevention(p, raw, Mute.OOC)) return;
    if (raw.includes("byond://")) {
      p.toChat("<B>Advertising other servers is not allowed.</B>");
      log(LogCategory.Admin, `${keyName(p.userkey)} has attempted to advertise in OOC: ${raw}`);
      messageAdmins(`${keyName(p.userkey)} has attempted to advertise in OOC: ${msg}`);
      return;
    }
  }
  if (!p.prefs.listenOoc) {
    p.toChat("<span class='danger'>You have OOC muted.</span>");
    return;
  }
  log(LogCategory.Ooc, `${p.userkey}: ${raw}`);
  logTalk(p.mob, raw, LogType.Ooc);
  const keyname = escapeHtml(p.key);
  const body = `<span class='prefix'>OOC:</span> <EM>${keyname}:</EM> <span class='message linkify'>${msg}</span>`;
  const plain = chatState.oocColor ? `<font color='${chatState.oocColor}'><b>${body}</b></font>` : `<span class='ooc'>${body}</span>`;
  let html = plain;
  if (p.isAdmin()) {
    if (p.checkRights(R_ADMIN)) {
      const colour = settings.game.allowAdminOoccolor && p.prefs.ooccolor ? `<font color=${p.prefs.ooccolor}>` : "";
      html = `<span class='adminooc'>${colour}${body}</span>${colour ? "</font>" : ""}`;
    } else html = `<span class='adminobserverooc'>${body}</span>`;
  }
  for (const C of world.clients()) {
    if (!C.connected || !C.prefs.listenOoc) continue;
    if (!p.isAdmin() && C.prefs.ignoring.includes(p.key)) continue;
    C.toChat(html, ChatType.Ooc);
  }
}

export function looc(p: Player, text: string) {
  if (cluwneOutOfCharacterDenied(p, "LOOC")) return;
  if (p.muted & Mute.OOC) return p.toChat("<span class='danger'>You cannot use OOC (muted).</span>");
  if (!chatState.loocEnabled && !p.isAdmin()) return;
  const mob = p.mob;
  if (!mob) return void ooc(p, text);
  text = text.slice(0, 512);
  log(LogCategory.Looc, `${p.userkey}: ${text}`);
  const html = `<span class='looc'><span class='prefix'>LOOC:</span> <span class='name'>${escapeHtml(mob.name)}</span>: <span class='message'>${escapeHtml(text)}</span></span>`;
  const sent = new Set<Player>();
  for (const m of world.mobsInView(mob, 7)) {
    if (m.client && !sent.has(m.client)) {
      sent.add(m.client);
      m.client.toChat(html, ChatType.Looc);
    }
  }
  for (const a of world.clients()) if (a.isAdmin() && !sent.has(a)) a.toChat(html.replace("LOOC:", `LOOC (${escapeHtml(p.userkey)}):`), ChatType.Looc);
}

export function asay(p: Player, text: string) {
  if (!p.isAdmin()) return;
  log(LogCategory.AdminPrivate, `ASAY ${p.userkey}: ${text}`);
  const customAsayColor = settings.game.allowAdminAsaycolor && p.prefs.asaycolor ? p.prefs.asaycolor : "#FF4500";
  const html = `<span class='admin_channel'>ADMIN: <span class='name'>${escapeHtml(p.key)}</span>: <font color='${customAsayColor}'><span class='message linkify'>${emojiParse(escapeHtml(text))}</span></font></span>`;
  for (const a of world.clients()) if (a.isAdmin()) a.toChat(html, ChatType.AdminChat);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Asay");
}

export function msay(p: Player, text: string) {
  if (!p.isMentor()) return;
  log(LogCategory.Mentor, `MSAY ${p.userkey}: ${text}`);
  const html = `<span class='mentor_channel'>MENTOR: <span class='name'>${escapeHtml(p.key)}</span>: <span class='message'>${escapeHtml(text)}</span></span>`;
  for (const a of world.clients()) if (a.isMentor()) a.toChat(html, ChatType.AdminChat);
}

/** FOLLOW_OR_TURF_LINK(), FOLLOW_LINK() and TURF_LINK(): a ghost's way there */
function deadchatLink(follow: Atom | null | undefined, turf: Turf | null | undefined): string {
  if (follow) return followLink(follow);
  return turf ? `<a href='#' data-action='ui' data-ui='ghost' data-act='jump' data-x='${turf.x}' data-y='${turf.y}' data-z='${turf.z}'>(T)</a>` : "";
}

export interface DeadchatOptions {
  follow?: Atom | null;
  turf?: Turf | null;
  speakerKey?: string | null;
  type?: "deathrattle" | "arrivalrattle";
}

/**
 * deadchat_broadcast(): a line for the dead, the admins who listen in, and whoever can hear the dead. `message` and
 * `source` are HTML: names in them have to be escaped
 */
export function deadchatBroadcast(message: string, source = "", opts: DeadchatOptions = {}): void {
  const html = `<span class='deadsay'>${source}<span class='linkify'>${message}</span></span>`;
  for (const pl of world.clients()) {
    const m = pl.mob;
    const override = (pl.isAdmin() && pl.prefs.listenDeadchat) || (m instanceof Living && m.hasTrait(Trait.SixthSense));
    if (!override && m?.stat !== Stat.Dead) continue;
    if (opts.speakerKey && pl.prefs.ignoring.includes(opts.speakerKey)) continue;
    // DISABLE_DEATHRATTLE and DISABLE_ARRIVALRATTLE
    if (opts.type && pl.prefs[opts.type] === false) continue;
    const link = m instanceof Observer || pl.inPanel ? deadchatLink(opts.follow, opts.turf) : "";
    pl.toChat(link ? `${link} ${html}` : html, ChatType.Deadchat);
  }
}

/** A name as deadchat_broadcast()'s callers write it */
export const deadchatName = (name: string): string => `<span class='name'>${escapeHtml(name)}</span>`;

/** say_dead(): the dead talking among themselves */
export function sayDead(mob: Mob, message: string): void {
  const p = mob.client;
  if (mob.destroyed) return;
  if (p?.isRoleBanned(ROLE_OOC)) return mob.toChat("<span class='danger'>You have been banned from deadchat.</span>");
  if (p) {
    if (p.muted & Mute.Deadchat) return mob.toChat("<span class='danger'>You cannot talk in deadchat (muted).</span>");
    if (!chatState.deadchatEnabled && !p.isAdmin()) return;
    if (handleSpamPrevention(p, message, Mute.Deadchat)) return;
  }
  let name = mob.realName || mob.name;
  let altName = "";
  if (mob instanceof Observer && mob.deadchatName) name = mob.deadchatName;
  else if (mob.mind?.name) {
    if (mob.mind.name !== name) altName = ` (died as ${escapeHtml(name)})`;
    name = mob.mind.name;
  }
  log(LogCategory.Say, `DEAD ${p?.userkey ?? "?"} (${name}): ${message}`);
  logTalk(mob, message, LogType.Say);
  const source = `<span class='game'><span class='prefix'>DEAD:</span> ${deadchatName(name)}${altName}`;
  deadchatBroadcast(` <span class='message'>${emojiParse(sayQuote(mob, message, [], null))}</span></span>`, source, { follow: mob, speakerKey: p?.key ?? null });
}

/** client/dsay(): an admin speaks to the dead, under an assumed name in Stealth Mode */
export function dsay(p: Player, message: string): void {
  if (p.muted & Mute.Deadchat) return p.toChat("<span class='danger'>You cannot send DSAY messages (muted).</span>");
  if (handleSpamPrevention(p, message, Mute.Deadchat)) return;
  log(LogCategory.Dsay, `${p.userkey}: ${message}`);
  logTalk(p.mob, message, LogType.Dsay);
  if (!message) return;
  const nicknames = p.fakekey ? jsonStrings<Record<"ranks" | "names", string[]>>("admin_nicknames.json", "original-config") : null;
  const rankName = nicknames ? pick(nicknames.ranks) : String(p.rank);
  const adminName = nicknames ? pick(nicknames.names) : p.key;
  const html = `<span class='game deadsay'><span class='prefix'>DEAD:</span> <span class='name'>${escapeHtml(rankName)}(${escapeHtml(adminName)})</span> says, <span class='message'>"${emojiParse(escapeHtml(message))}"</span></span>`;
  for (const pl of world.clients()) if (pl.mob && (pl.mob.stat === Stat.Dead || (pl.isAdmin() && pl.prefs.listenDeadchat))) pl.toChat(html, ChatType.Deadchat);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Dsay");
}

// ---- saying things (mob/say.dm, mob/living/say.dm, carbon/say.dm, human/say.dm, game/say.dm, saymode.dm) ----

// message modes (__DEFINES/say.dm)
export const MODE_HEADSET = "headset";
export const MODE_ROBOT = "robot";
export const MODE_R_HAND = "right hand";
export const MODE_L_HAND = "left hand";
export const MODE_INTERCOM = "intercom";
export const MODE_BINARY = "binary";
export const MODE_WHISPER = "whisper";
export const MODE_WHISPER_CRIT = "whispercrit";
export const MODE_DEPARTMENT = "department";
export const MODE_ADMIN = "admin";
export const MODE_DEADMIN = "deadmin";
export const MODE_ALIEN = "alientalk";
export const MODE_HOLOPAD = "holopad";
export const MODE_CHANGELING = "changeling";
export const MODE_VOCALCORDS = "cords";
export const MODE_MONKEY = "monkeyhive";
// spans
export const SPAN_ROBOT = "robot";
export const SPAN_YELL = "yell";
export const SPAN_ITALICS = "italics";
export const SPAN_SANS = "sans";
export const SPAN_PAPYRUS = "papyrus";
export const SPAN_REALLYBIG = "reallybig";
export const SPAN_COMMAND = "command_headset";
export const SPAN_CLOWN = "clown";
/** EAVESDROP_EXTRA_RANGE: how far past a whisper's range it can be overheard, with letters missing */
const EAVESDROP_EXTRA_RANGE = 1;
/** SOUND_MINIMUM_PRESSURE */
const SOUND_MINIMUM_PRESSURE = 10;
export const MAX_MESSAGE_LEN = 1024;
export const MAX_BROADCAST_LEN = 512;
const HEALTH_THRESHOLD_DEAD = -100;
const HEALTH_THRESHOLD_FULLCRIT = -30;

/** GLOB.department_radio_keys */
const DEPARTMENT_RADIO_KEYS: Record<string, string> = {
  r: MODE_R_HAND, l: MODE_L_HAND, i: MODE_INTERCOM, h: MODE_DEPARTMENT, c: "Command", n: "Science", m: "Medical", e: "Engineering",
  s: "Security", u: "Supply", v: "Service", t: "Syndicate", y: "CentCom", p: MODE_ADMIN, d: MODE_DEADMIN, o: "AI Private", x: MODE_VOCALCORDS,
};
/** SSradio.saymodes: the keys with their own handling */
const SAYMODES: Record<string, string> = { g: MODE_CHANGELING, a: MODE_ALIEN, x: MODE_VOCALCORDS, b: MODE_BINARY, h: MODE_HOLOPAD, k: MODE_MONKEY };
/** Modes whose prefix is a single character */
const ONE_CHARACTER_PREFIX = new Set([MODE_HEADSET, MODE_ROBOT, MODE_WHISPER]);
const CRIT_ALLOWED_MODES = new Set([MODE_WHISPER, MODE_CHANGELING, MODE_ALIEN]);
const UNCONSCIOUS_ALLOWED_MODES = new Set([MODE_CHANGELING, MODE_ALIEN]);
const EAVESDROPPING_MODES = new Set([MODE_WHISPER, MODE_WHISPER_CRIT]);

/** The COMSIG_MOB_SAY arguments: what's said, and how it's dressed */
export interface SpeechArgs {
  message: string;
  spans: string[];
  language: string | null;
  mode: string | null;
  /** COMPONENT_UPPERCASE_SPEECH */
  uppercase: boolean;
}

/** get_key(): the character after a : or . prefix */
function getKey(message: string): string | null {
  const key = message.charAt(0);
  if (key === ":" || key === ".") return message.charAt(1).toLowerCase();
  return null;
}

/** get_message_mode(), with silicon/get_message_mode() (the headset key is the robot mode) and ai/get_message_mode() (:h is the holopad) */
function getMessageMode(mob: Living, message: string): string | null {
  if (mob.isType("/mob/living/silicon/ai") && [":h", ":H", ".h", ".H", "#h", "#H"].includes(message.slice(0, 2))) return MODE_HOLOPAD;
  const mode = mobMessageMode(message);
  if (mob.isType("/mob/living/silicon") && mode === MODE_HEADSET) return MODE_ROBOT;
  return mode;
}

/** mob/living/get_message_mode() */
function mobMessageMode(message: string): string | null {
  const key = message.charAt(0);
  if (key === "#") return MODE_WHISPER;
  if (key === ";") return MODE_HEADSET;
  if (message.length > 2 && (key === ":" || key === ".")) return DEPARTMENT_RADIO_KEYS[message.charAt(1).toLowerCase()] ?? null;
  return null;
}

// ---- message treatments (mob_helpers.dm) ----

/** stars(): letters lost to distance or static */
export function stars(n: string, pr = 25): string {
  if (pr <= 0) return "";
  if (pr >= 100) return n;
  let t = "";
  for (let i = 0; i < Math.min(n.length, MAX_BROADCAST_LEN); i++) t += n[i] === " " || prob(pr) ? n[i] : "*";
  if (n.length > MAX_BROADCAST_LEN) t += "...";
  return t;
}

/** slur(): drunk speech */
export function slur(phrase: string): string {
  let out = "";
  for (let ch of phrase) {
    if (rand(1, 3) === 3) {
      const l = ch.toLowerCase();
      if (l === "o") ch = "u";
      if (l === "s") ch = "ch";
      if (l === "a") ch = "ah";
      if (l === "u") ch = "oo";
      if (l === "c") ch = "k";
    }
    if (rand(1, 20) === 20) {
      if (ch === " ") ch = "...huuuhhh...";
      if (ch === ".") ch = " *BURP*.";
    }
    const r = rand(1, 20);
    if (r === 1) ch += "'";
    else if (r === 10) ch += ch;
    else if (r === 20) ch += ch + ch;
    out += ch;
  }
  return out;
}

/** cultslur(): the speech of a stun talisman's victim */
export function cultslur(phrase: string): string {
  let out = "";
  for (let ch of phrase) {
    if (rand(1, 2) === 2) {
      const l = ch.toLowerCase();
      if (l === "o") ch = "u";
      if (l === "t") ch = "ch";
      if (l === "a") ch = "ah";
      if (l === "u") ch = "oo";
      if (l === "c") ch = " NAR ";
      if (l === "s") ch = " SIE ";
    }
    if (rand(1, 4) === 4) {
      if (ch === " ") ch = " no hope... ";
      if (ch === "H") ch = " IT COMES... ";
    }
    const r = rand(1, 15);
    if (r === 1) ch = "'";
    else if (r === 2) ch += "agn";
    else if (r === 3) ch = "fth";
    else if (r === 4) ch = "nglu";
    else if (r === 5) ch = "glor";
    out += ch;
  }
  return out;
}

const STUTTER_LETTERS = new Set("bcdfghjklmnpqrstvwxyz".split(""));
/** stutter() */
export function stutter(n: string): string {
  let t = "";
  for (let letter of n) {
    if (prob(80) && STUTTER_LETTERS.has(letter.toLowerCase())) {
      if (prob(10)) letter = `${letter}-${letter}-${letter}-${letter}`;
      else if (prob(20)) letter = `${letter}-${letter}-${letter}`;
      else if (prob(5)) letter = "";
      else letter = `${letter}-${letter}`;
    }
    t += letter;
  }
  return t.slice(0, MAX_MESSAGE_LEN);
}

/** derpspeech(): the speech of the badly brain damaged */
export function derpspeech(message: string, stuttering: number): string {
  message = message.replaceAll(" am ", " ").replaceAll(" is ", " ").replaceAll(" are ", " ").replaceAll("you", "u").replaceAll("help", "halp").replaceAll("grief", "grife").replaceAll("space", "spess").replaceAll("carp", "crap").replaceAll("reason", "raisin");
  if (prob(50)) {
    message = message.toUpperCase();
    message += stutter(pick(["!", "!!", "!!!"]));
  }
  if (!stuttering && prob(15)) message = stutter(message);
  return message;
}

/** unintelligize(): the words of a message shuffled and stripped of punctuation */
export function unintelligize(message: string): string {
  let prefix = message.charAt(0);
  if (prefix === ";") message = message.slice(1);
  else if (prefix === ":" || prefix === "#") {
    prefix += message.charAt(1);
    message = message.slice(2);
  } else prefix = "";
  const words = message.split(" ");
  const rearranged: string[] = [];
  while (words.length) {
    let cword = words.splice(Math.floor(Math.random() * words.length), 1)[0];
    while (cword.length && /[.,;!:?]$/.test(cword)) cword = cword.slice(0, -1);
    if (cword.length) rearranged.push(cword);
  }
  return prefix + rearranged.join(" ");
}

/** Ellipsis(): words lost to a last breath */
function ellipsis(original: string, chance = 50, keepWords = false): string {
  if (chance <= 0) return "...";
  if (chance >= 100) return original;
  const out: string[] = [];
  for (const w of original.split(" ")) {
    if (prob(chance)) {
      out.push("...");
      if (!keepWords) continue;
    }
    out.push(w);
  }
  return out.join(" ");
}

/** treat_message(): the speaker's impediments */
export function treatMessage(mob: Living, message: string): string {
  if (mob.hasTrait(Trait.UnintelligibleSpeech)) message = unintelligize(message);
  if (mob.derpspeech) message = derpspeech(message, mob.stuttering);
  if (mob.stuttering) message = stutter(message);
  if (mob.slurring) message = slur(message);
  if (mob.cultslurring) message = cultslur(message);
  return message.charAt(0).toUpperCase() + message.slice(1);
}

// ---- composing what is heard (game/say.dm) ----

/** attach_spans() */
export function attachSpans(input: string, spans: string[]): string {
  return `<span class='${spans.map((s) => `${s} `).join("")}'>${input}</span>`;
}

/** The verbs a speaker uses (verb_say, verb_ask, verb_exclaim, verb_yell, verb_whisper) */
function verbOf(speaker: Atom, which: "verbSay" | "verbAsk" | "verbExclaim" | "verbYell" | "verbWhisper"): string {
  const v = (speaker as Atom & Record<string, unknown>)[which];
  if (typeof v === "string" && v) return v;
  return { verbSay: "says", verbAsk: "asks", verbExclaim: "exclaims", verbYell: "yells", verbWhisper: "whispers" }[which];
}

/** p_their(), p_them(): by the speaker's gender */
function pronoun(A: Atom, which: "their" | "them"): string {
  const g = (A as Atom & { gender?: string }).gender;
  if (g === "male") return which === "their" ? "his" : "him";
  if (g === "female") return "her";
  if (g === "neuter") return which === "their" ? "its" : "it";
  return which;
}

/** say_mod(): the verb a speaker uses for this message */
export function sayMod(speaker: Atom, input: string, mode: string | null): string {
  // A type's own say_mod (the requests console blaring)
  const own = (speaker as Atom & { sayVerb?(input: string): string | null }).sayVerb?.(input);
  if (own) return own;
  // simple_animal/say_mod(): the say verb is picked from speak_emote, and kept
  const emotes = (speaker as Atom & { speakEmote?: unknown }).speakEmote;
  if (Array.isArray(emotes) && emotes.length) (speaker as Atom & { verbSay?: string }).verbSay = String(pick(emotes));
  if (speaker instanceof Living) {
    // human/say_mod(): the species' verb, and slurring before anything else
    if (speaker instanceof Human && speaker.slurring) return "slurs";
    if (mode === MODE_WHISPER) return verbOf(speaker, "verbWhisper");
    if (mode === MODE_WHISPER_CRIT) return `${verbOf(speaker, "verbWhisper")} in ${pronoun(speaker, "their")} last breath`;
    if (speaker.stuttering) return "stammers";
    if (speaker.derpspeech) return "gibbers";
  }
  if (input.endsWith("!!")) return verbOf(speaker, "verbYell");
  if (input.endsWith("?")) return verbOf(speaker, "verbAsk");
  if (input.endsWith("!")) return verbOf(speaker, "verbExclaim");
  // A tongue's say_mod replaces the species' while it's in
  if (speaker instanceof Human) {
    const T = speaker.contents.find((o) => (o as Atom & { slot?: string; owner?: unknown }).slot === "tongue" && (o as Atom & { owner?: unknown }).owner === speaker) as (Atom & { sayMod?: string | null }) | undefined;
    return T?.sayMod ?? speaker.species?.sayMod ?? "says";
  }
  return verbOf(speaker, "verbSay");
}

/** GLOB.emphasis_types: what a speaker can wrap words in, and the tag each becomes (later tgstation's) */
const EMPHASIS: Record<string, string> = { "|": "i", "+": "b", "_": "u", "^": "small" };
const EMPHASIS_RE = /(\\?[|+_^])(.+?)\1/g;

/**
 * apply_message_emphasis(): |italics|, +bold+, _underline_ and ^small^, a backslash before the mark to write it as
 * is. A departure, as current tgstation does it, in the chat and over the speaker's head alike (client runechat_text.ts)
 */
export function applyMessageEmphasis(input: string): string {
  return input.replace(EMPHASIS_RE, (_m, mark: string, inner: string) => {
    const tag = EMPHASIS[mark];
    if (tag) return `<${tag}>${inner}</${tag}>`;
    const bare = mark.slice(1);
    return `${bare}${inner}${bare}`;
  });
}

/** say_quote(): the verb and the quoted, spanned message, with its emphasis */
export function sayQuote(speaker: Atom, input: string, spans: string[], mode: string | null, markup: (escaped: string) => string = (escaped) => escaped): string {
  if (!input) input = "...";
  const s = [...spans];
  if (input.endsWith("!!") && !s.includes(SPAN_YELL)) s.push(SPAN_YELL);
  return `${sayMod(speaker, input, mode)}, "${attachSpans(markup(applyMessageEmphasis(escapeHtml(input))), s)}"`;
}

/** compose_message(): what a listener sees of a line of speech, with the channel's colour and name over the radio */
export function composeMessage(listener: Movable, speaker: Atom, language: string | null, raw: string, spans: string[], mode: string | null, radioFreq = 0): string {
  const spanpart1 = `<span class='${radioFreq ? getRadioSpan(radioFreq) : "game say"}'>`;
  const freqpart = radioFreq ? `[${escapeHtml(getRadioName(radioFreq))}] ` : "";
  const namepart = escapeHtml(`${speaker.getVoice()}${speaker.getAltName()}`);
  const messagepart = ` <span class='message'>${langTreat(listener, speaker, language, raw, spans, mode)}</span></span>`;
  const languageicon = language ? languageIcon(language, listener) : "";
  const L = listener as Movable & Partial<SpeechComposer>;
  const trackHref = L.composeTrackHref?.(speaker, namepart) ?? "";
  const job = L.composeJob?.(speaker, language, raw, radioFreq) ?? "";
  return `${spanpart1}<span class='name'>${freqpart}${languageicon}${trackHref}${namepart}${job}</span>${messagepart}`;
}

/** The listeners that dress the speaker's name (the AI: a link to track them, and their job over the radio) */
export interface SpeechComposer {
  composeTrackHref(speaker: Atom, namepart: string): string;
  composeJob(speaker: Atom, language: string | null, raw: string, radioFreq: number): string;
}

/**
 * lang_treat(): quoted if the listener knows the language, scrambled if not; a virtual speaker quotes as its source.
 * Unquoted (for runechat), it's just the words
 */
function langTreat(listener: Movable, speaker: Atom, language: string | null, raw: string, spans: string[], mode: string | null, noQuote = false): string {
  const quoter = (speaker instanceof Movable ? speaker.getSource() : null) ?? speaker;
  const understands = listener instanceof Mob ? listener.understands(language) : !language || !!listener.hasLanguage(language);
  if (understands) return noQuote ? raw : sayQuote(quoter, raw, spans, mode, listener instanceof Mob ? (escaped) => markHeardSpeech(listener, escaped) : undefined);
  if (language) return noQuote ? comprehend(listener, raw, language) : sayQuote(quoter, comprehend(listener, raw, language), spans, mode);
  return "makes a strange sound.";
}

/**
 * Hear()'s runechat check: the living who are awake and can hear, ghosts and imaginary friends, with it turned on
 * (and on for things that aren't mobs, if it's one of those talking)
 */
function seesRunechat(M: Mob, speaker: Atom): boolean {
  if (!wantsRunechat(M, speaker)) return false;
  if (M instanceof Living) return M.stat !== Stat.Unconscious && M.canHear();
  return M instanceof Observer || M.isType("/mob/camera/imaginary_friend");
}

// ---- speaking ----

/** can_speak_vocal(): mute, muzzled, a mime, out of breath or silenced */
export function canSpeakVocal(mob: Living): boolean {
  if (mob.hasTrait(Trait.Mute)) return false;
  // ai/IsVocal()
  if (settings.game.silentAi && mob.isType("/mob/living/silicon/ai")) return false;
  if (mob instanceof Human) {
    if ((mob.slots.wear_mask as (Atom & { muzzle?: boolean }) | null)?.muzzle) return false;
    if (mob.miming) return false;
    // human/IsVocal(): no lungs, no voice, unless the species never breathes
    if (!mob.traits.sourcesOf(Trait.NoBreath).includes(SPECIES_TRAIT) && !mob.contents.some((o) => (o as Atom & { slot?: string; owner?: unknown }).slot === "lungs" && (o as Atom & { owner?: unknown }).owner === mob)) return false;
  }
  if (mob instanceof Carbon && mob.silent) return false;
  return true;
}

/**
 * living/say(): prefixes pick a mode (radio, whisper, hivemind), the speaker's state limits what they can say, the
 * message is treated for their impediments and dressed in spans, the radio takes its share, and the rest is heard
 */
export function livingSay(mob: Living, message: string, opts: { spans?: string[]; language?: string | null; forced?: string | null } = {}) {
  const p = mob.client;
  const spans = [...(opts.spans ?? [])];
  let language = opts.language ?? null;
  // The filter doesn't act on the sanitized message, but the raw message. vmstation: the stupid (TRAIT_DUMB) say
  // what they like
  const icBlocked = !!p && !opts.forced && !mob.hasTrait(Trait.Dumb) && !!icFilter.regex?.test(message);
  message = message.trim().slice(0, MAX_MESSAGE_LEN);
  if (!message) return;
  if (icBlocked) {
    // The filter warning message shows the sanitized message though
    mob.toChat(`<span class='warning'>That message contained a word prohibited in IC chat! Consider reviewing the server rules.\n<span replaceRegex='show_filtered_ic_chat'>"${escapeHtml(message)}"</span></span>`);
    SSblackbox.recordFeedback(FeedbackType.Tally, "ic_blocked_words", 1, icFilter.regex!.exec(message)?.[0].toLowerCase() ?? "");
    return;
  }
  const talkKey = getKey(message);
  const saymode = talkKey ? SAYMODES[talkKey] ?? null : null;
  let messageMode = getMessageMode(mob, message);
  const originalMessage = message;
  const inCritical = mob.stat === Stat.SoftCrit || (mob.stat === Stat.Unconscious && mob.health <= mob.critThreshold);
  if (messageMode && ONE_CHARACTER_PREFIX.has(messageMode)) message = message.slice(1);
  else if (messageMode || saymode) message = message.slice(2);
  if (message.startsWith(" ")) message = message.slice(1);
  if (messageMode === MODE_ADMIN) {
    if (p) asay(p, message);
    return;
  }
  if (messageMode === MODE_DEADMIN) {
    if (p?.isAdmin()) dsay(p, message);
    return;
  }
  if (mob.stat === Stat.Dead) return sayDead(mob, originalMessage);
  if (mutedIC(p)) return;
  // can_speak_basic(): forced speech skips the spam filter
  if (p && !opts.forced && handleSpamPrevention(p, originalMessage, Mute.IC)) return;
  if (inCritical) {
    if (!CRIT_ALLOWED_MODES.has(saymode ?? messageMode ?? "")) return;
  } else if (mob.stat === Stat.Unconscious) {
    if (!UNCONSCIOUS_ALLOWED_MODES.has(saymode ?? messageMode ?? "")) return;
  }
  // Things that take over speech entirely (abductor mind links, dullahan heads, a shunted AI's parent)
  const takeover = { handled: false };
  world.events.emit("preSpeak", mob, originalMessage, takeover);
  if (takeover.handled) return;
  // The comma language prefix: ",x"
  const lm = message.match(/^,(\S)/);
  if (lm) {
    const lang = Object.values(LANGUAGES).find((l) => l.key && l.key === lm[1].toLowerCase());
    if (lang) {
      // No, you can't speak a language just because you know its key
      if (mob.canSpeakLanguage(lang.id)) language = lang.id;
      message = message.slice(2);
      if (message.startsWith(" ")) message = message.slice(1);
    }
  }
  language ??= mob.defaultLanguage();
  // The saymodes: hiveminds, binary, vocal cords. Each eats the message unless it lets it through
  if (saymode && !handleSaymode(mob, saymode, message, language)) return;
  if (!canSpeakVocal(mob)) {
    mob.toChat("<span class='warning'>You find yourself unable to speak!</span>");
    return;
  }
  let messageRange = 7;
  let succumbed = false;
  const fullcrit = mob.stat === Stat.Unconscious && mob.health <= HEALTH_THRESHOLD_FULLCRIT;
  if ((inCritical && !fullcrit) || messageMode === MODE_WHISPER) {
    messageRange = 1;
    messageMode = MODE_WHISPER;
    log(LogCategory.Whisper, `${mob.userkey ?? "npc"}/${mob.name}: ${message}`);
    logTalk(mob, message, LogType.Whisper);
    if (fullcrit) {
      // Cut short, the last words trail off
      const healthDiff = Math.floor(-HEALTH_THRESHOLD_DEAD + mob.health);
      const len = message.length;
      message = message.slice(0, Math.max(0, healthDiff - 1)) + (len > healthDiff ? "-.." : "...");
      message = ellipsis(message, 10, true);
      mob.lastWords = message;
      messageMode = MODE_WHISPER_CRIT;
      succumbed = true;
    }
  } else {
    log(LogCategory.Say, `${mob.userkey ?? "npc"}/${mob.name}: ${message}`);
    logTalk(mob, message, LogType.Say);
    mob.sayLog.push(`"${message}"`);
  }
  message = treatMessage(mob, message);
  // COMSIG_MOB_SAY: tongues, genes, brain traumas and anything else that changes what's said
  const args: SpeechArgs = { message, spans, language, mode: messageMode, uppercase: false };
  world.events.emit("mobSay", mob, args);
  const out = { text: args.message };
  world.events.emit("modifySpeech", mob, out);
  message = args.uppercase ? out.text.toUpperCase() : out.text;
  if (!message || !message.trim()) return;
  const speechSpan = mob.speechSpan;
  if (speechSpan && !spans.includes(speechSpan)) spans.push(speechSpan);
  if (language) for (const s of languageSpans(language)) if (!spans.includes(s)) spans.push(s);
  const R = mob as Living & Partial<RadioSpeaker>;
  const radioReturn = R.radioSay ? R.radioSay(message, messageMode, spans, language) : livingRadio(mob, message, messageMode, spans, language);
  if (radioReturn & ITALICS && !spans.includes(SPAN_ITALICS)) spans.push(SPAN_ITALICS);
  if (radioReturn & REDUCE_RANGE) messageRange = 1;
  if (radioReturn & NOPASS) return;
  // No screams in space, unless you're next to someone; thin air italicises
  const env = airOfTurf(mob.getTurf());
  const pressure = env ? env.pressure() : 0;
  if (pressure < SOUND_MINIMUM_PRESSURE) messageRange = 1;
  if (pressure < ONE_ATMOSPHERE * 0.4 && !spans.includes(SPAN_ITALICS)) spans.push(SPAN_ITALICS);
  sendSpeech(mob, message, messageRange, spans, language, messageMode);
  if (succumbed) {
    mob.toChat(composeMessage(mob, mob, language, message, spans, messageMode));
    mob.succumb(true);
  }
  return true;
}

/** language spans (ratvarian and the machine languages speak in the robot font) */
function languageSpans(language: string): string[] {
  const path = LANGUAGES[language]?.path;
  const v = path ? resolvedVars(path).spans : null;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** saymode/handle_message(): false to stop the message here */
function handleSaymode(mob: Living, mode: string, message: string, language: string | null): boolean {
  switch (mode) {
    case MODE_CHANGELING:
    case MODE_ALIEN:
    case MODE_MONKEY: {
      // The hiveminds never let the message through
      const result = { handled: false };
      world.events.emit("hivemindSay", mob, message, result, mode === MODE_CHANGELING ? "changeling" : mode === MODE_ALIEN ? "alien" : "monkey");
      return mode === MODE_MONKEY && !result.handled;
    }
    case MODE_BINARY: {
      // everything that uses .b: silicons, drones, blobbernauts and spores, swarmers
      const chat = mob as Living & { swarmerChat?(m: string): void; blobChat?(m: string): void; droneChat?(m: string): void };
      if (mob.isType("/mob/living/simple_animal/hostile/swarmer")) chat.swarmerChat?.(message);
      else if (mob.isType("/mob/living/simple_animal/hostile/blob")) chat.blobChat?.(message);
      else if (mob.isType("/mob/living/simple_animal/drone")) chat.droneChat?.(message);
      else if (binarycheck(mob)) robotTalk(mob, message);
      return false;
    }
    case MODE_HOLOPAD: {
      const result = { handled: false };
      world.events.emit("holopadSay", mob, message, language, result);
      return !result.handled;
    }
    case MODE_VOCALCORDS:
      world.events.emit("vocalCordsSay", mob, message);
      return false;
  }
  return true;
}

/** The mobs whose radio() is their own: human/radio(), silicon/radio() and the rest, each calling livingRadio() for ..() */
export interface RadioSpeaker {
  radioSay(message: string, mode: string | null, spans: string[], language: string | null): number;
}

/** living/radio(): an internal radio implant, the hands, the intercoms in reach. The share of the message that goes over the radio */
export function livingRadio(mob: Living, message: string, mode: string | null, spans: string[], language: string | null): number {
  const imp = mob.contents.find((c) => c.isType("/obj/item/implant/radio")) as (Atom & Partial<InternalRadio>) | undefined;
  if (imp?.radio?.on) {
    if (mode === MODE_HEADSET) {
      imp.radio.talkInto(mob, message, null, spans, language);
      return ITALICS | REDUCE_RANGE;
    }
    if (mode === MODE_DEPARTMENT || (mode !== null && mode in RADIO_CHANNELS)) {
      imp.radio.talkInto(mob, message, mode, spans, language);
      return ITALICS | REDUCE_RANGE;
    }
  }
  switch (mode) {
    case MODE_WHISPER:
      return ITALICS;
    case MODE_R_HAND:
    case MODE_L_HAND: {
      // get_held_items_for_side(all = TRUE): the first hand on that side, held or empty
      const side = mob.held.filter((_, i) => (mode === MODE_R_HAND ? i % 2 === 1 : i % 2 === 0));
      for (const hand of side) {
        if (hand) return hand.talkInto(mob, message, null, spans, language);
        return ITALICS | REDUCE_RANGE;
      }
      break;
    }
    case MODE_INTERCOM:
      for (const I of world.inRange(mob, 1)) if (I.isType("/obj/item/radio/intercom") && world.inView(mob, I, 1)) (I as Item).talkInto(mob, message, null, spans, language);
      return ITALICS | REDUCE_RANGE;
    case MODE_BINARY:
      // Does not return 0 since this is only reached by humans, not borgs or AIs
      return ITALICS | REDUCE_RANGE;
  }
  return 0;
}

/** binarycheck(): whether a mob speaks and hears binary */
function binarycheck(M: Mob): boolean {
  return !!(M as Mob & { binarycheck?(): boolean }).binarycheck?.();
}

/** living/robot_talk(): binary chat, to everyone who understands it and the dead */
export function robotTalk(speaker: Living, message: string) {
  log(LogCategory.Say, `${speaker.userkey ?? "npc"}/${speaker.name}: ${message}`);
  // ezmode for taters
  let desig = "Default Cyborg";
  if (speaker.isType("/mob/living/silicon")) {
    const S = speaker as Living & { designation?: string; job?: string | null };
    desig = `${S.designation ?? ""} ${S.job ?? ""}`.trimStart();
  }
  const messageA = sayQuote(speaker, message, [], null);
  const rendered = `Robotic Talk, <span class='name'>${escapeHtml(speaker.name)}</span> <span class='message'>${messageA}</span>`;
  for (const p of world.players) {
    const M = p.mob;
    if (!M) continue;
    if (binarycheck(M)) {
      if (M.isType("/mob/living/silicon/ai")) M.toChat(`<span class='binarysay'>Robotic Talk, <a href='#' data-action='ui' data-ui='ai' data-act='track' data-name='${escapeHtml(speaker.name)}'><span class='name'>${escapeHtml(speaker.name)} (${escapeHtml(desig)})</span></a> <span class='message'>${messageA}</span></span>`, ChatType.Radio);
      else M.toChat(`<span class='binarysay'>${rendered}</span>`, ChatType.Radio);
    }
    if (M instanceof Observer) {
      // If the AI talks on binary chat, we still want to follow its camera eye, like if it talked on the radio
      const following = speaker.isType("/mob/living/silicon/ai") ? (speaker as Living & { eyeobj?: Atom | null }).eyeobj ?? speaker : speaker;
      M.toChat(`<span class='binarysay'>${followLink(following)} ${rendered}</span>`, ChatType.Radio);
    }
  }
}

/**
 * living/send_speech(): everyone who can hear it, and the dead who listen from anywhere. Whispers carry a tile
 * further than their range, with letters missing. The words can come out somewhere other than the speaker (`source`:
 * the holopad an AI talks through)
 */
export function sendSpeech(speaker: Atom, message: string, range: number, spans: string[], language: string | null, mode: string | null, source: Atom = speaker) {
  const eavesdropRange = mode && EAVESDROPPING_MODES.has(mode) ? EAVESDROP_EXTRA_RANGE : 0;
  const listening = new Set<Mob>([...world.mobsInView(source, range + eavesdropRange).filter((M) => M.flags1 & HEAR_1), ...world.panelsWatching(source, range + eavesdropRange)]);
  const theDead = new Set<Mob>();
  if ((speaker as Mob).client) {
    for (const M of deadWith(mode && EAVESDROPPING_MODES.has(mode) ? "ghostWhispers" : "ghostEars")) {
      if (!M.client) continue;
      listening.add(M);
      theDead.add(M);
    }
  }
  const eavesdropping = eavesdropRange ? stars(message) : "";
  for (const M of listening) {
    const far = eavesdropRange && Math.max(Math.abs(M.x - source.x), Math.abs(M.y - source.y)) > range && !theDead.has(M);
    hear(M, speaker, language, far ? eavesdropping : message, spans, mode);
  }
  // The living's speech bubble, for those with runechat off
  if (speaker instanceof Living) flickSpeechBubble(speaker, `${speaker.bubbleIcon}${sayTest(message)}`, listening);
  // Voice analyzers, parrots, pAIs, radios and holopads listen too
  world.events.emit("hear", speaker, message, language ?? "", mode === MODE_WHISPER || mode === MODE_WHISPER_CRIT ? "whisper" : "say", range, source, spans, mode);
}

/**
 * Hear(): living/Hear (the deaf only see someone talking, and nothing of the radio) and observer/Hear (a link to follow
 * whoever said it: over the radio, the speaker behind it, or the AI's eye)
 */
export function hear(M: Mob, speaker: Atom, language: string | null, raw: string, spans: string[], mode: string | null, radioFreq = 0) {
  // Map text, before the message is changed for the chat
  // A whisper shows in italics, smaller and darker, so it can be told from speech: a departure, as later tgstation does
  const whispered = mode === MODE_WHISPER || mode === MODE_WHISPER_CRIT;
  if (seesRunechat(M, speaker)) createChatMessage(M, speaker, (source) => langTreat(M, source, language, raw, spans, mode, true), whispered && !spans.includes(SPAN_ITALICS) ? [...spans, SPAN_ITALICS] : spans, language);
  world.events.emit("movableHear", M, raw);
  let heard = raw;
  // COMSIG_MOVABLE_HEAR: brain traumas and the like can change what a listener hears, their own words included
  const out = { text: heard };
  world.events.emit("modifyHeard", M, speaker, out);
  heard = out.text;
  (M as Mob & { heardSpeech?(s: Atom, t: string, l: string | null, radioFreq: number): void }).heardSpeech?.(speaker, raw, language, radioFreq);
  // the listeners whose Hear() keeps the whole message as they'd have seen it (slimes)
  const composed = M as Mob & { heardMessage?(message: string, s: Atom, radioFreq: number): void };
  composed.heardMessage?.(composeMessage(M, speaker, language, heard, spans, mode, radioFreq), speaker, radioFreq);
  if (!M.client) return;
  const deaf = M instanceof Living && !M.canHear();
  if (deaf) {
    if (speaker !== M) {
      if (!radioFreq && M.canSee(speaker)) M.toChat(`<span class='name'>${escapeHtml(speaker.name)}</span> ${verbOf(speaker, "verbSay")} something but you cannot hear ${pronoun(speaker, "them")}.`, ChatType.Say);
    } else M.toChat("<span class='notice'>You can't hear yourself!</span>", ChatType.Say);
    return;
  }
  const html = composeMessage(M, speaker, language, heard, spans, mode, radioFreq);
  if (language && speaker !== M) tongueHooks.heard(M, language, heard);
  if (radioFreq) {
    if (M instanceof Observer) {
      const V = speaker instanceof Movable ? speaker.getSource() : null;
      const toFollow = (V?.isType("/mob/living/silicon/ai") ? (V as Atom & { aiEye?: Atom | null }).aiEye : V) ?? speaker;
      M.toChat(`${followLink(toFollow)} ${html}`, ChatType.Radio);
    } else M.hearMessage(html, ChatType.Radio, null);
    return;
  }
  M.hearMessage(html, mode === MODE_WHISPER || mode === MODE_WHISPER_CRIT ? ChatType.Whisper : ChatType.Say, speaker);
}

/** The say entry point for any mob: the living go through living/say(); others just speak */
export function speak(mob: Mob, message: string, mode: "say" | "whisper" = "say") {
  if (mob instanceof Living) {
    livingSay(mob, mode === "whisper" ? `#${message}` : message);
    return;
  }
  const p = mob.client;
  if (mutedIC(p)) return;
  if (mob.stat === Stat.Dead) return sayDead(mob, message);
  message = message.trim().slice(0, MAX_MESSAGE_LEN);
  if (!message || !mob.canSpeak()) return;
  sendSpeech(mob, message, 7, [], mob.defaultLanguage(), null);
}

/** Everyone in range hears it (used by things that speak without a living speaker's say chain) */
export function hearSay(speaker: Atom, text: string, language: string, mode: "say" | "whisper", range: number) {
  sendSpeech(speaker, text, range, [], language, mode === "whisper" ? MODE_WHISPER : null);
}

/** me_verb() */
export function customEmote(mob: Mob, text: string) {
  mob.emote("me", true, escapeHtml(text.slice(0, MAX_MESSAGE_LEN).trim()));
}

// Plug into the world so engine code (mob.say, mob.emote) can find us
world.speech = {
  say: (m, msg) => speak(m, msg),
  thingSay: (thing, msg, spans, language) => sendSpeech(thing, msg, 7, spans, language, null),
  deadchat: (m, msg) => sayDead(m, msg),
};
world.emotes = { run: runEmote };
void settings;
