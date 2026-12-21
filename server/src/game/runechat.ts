// Runechat (datums/chatmessage.dm): what someone says floats over their head for whoever heard it, in a colour made
// from their voice. The server works out the text, colour, classes and icons for each listener; the client stacks,
// decays and fades the messages as SSrunechat did. Listeners with runechat turned off get the talk.dmi speech bubble
// instead. As current tgstation's runechat, a departure from this version's: over what holds the speaker on the map, a
// yell's bold, emotes in italics behind their icon, the language's icon, colour by voice, the emphasis marks, the
// emote and ghost preferences, and the client's pixel fonts and stacking (client/src/game/runechat_text.ts)
import { createHash } from "node:crypto";
import { S2C, type RunechatPacket } from "@vmstation/shared";
import type { Atom } from "../engine/atom";
import { Turf } from "../engine/turf";
import { Mob } from "../engine/mob";
import { Movable } from "../engine/movable";
import { SSticker } from "./ticker";
import { htmlDecode, rand } from "./util";
import { languageIconFor } from "./languages";

/** CHAT_MESSAGE_MAX_LENGTH: the longest a listener can set */
export const CHAT_MESSAGE_MAX_LENGTH = 110;
/** CHAT_MESSAGE_LIFESPAN, in deciseconds */
const CHAT_MESSAGE_LIFESPAN = 50;
/** How long the speech bubble is flicked for, in deciseconds */
const SPEECH_BUBBLE_DURATION = 30;

/** CM_COLOR_SAT_MIN/MAX, CM_COLOR_LUM_MIN/MAX: the pastel range of name colours */
const CM_COLOR_SAT_MIN = 0.6;
const CM_COLOR_SAT_MAX = 0.7;
const CM_COLOR_LUM_MIN = 0.65;
const CM_COLOR_LUM_MAX = 0.75;

/** atom.chat_color, chat_color_darkened and chat_color_name: the colours worked out for an atom's current name */
const chatColors = new WeakMap<Atom, { name: string; color: string | null; darkened: string | null }>();

/** colorize_string()'s static seed */
const rseed = rand(1, 26);

/** num2hex(): the rounded-down number in `len` hex digits */
function num2hex(num: number, len: number): string {
  let n = Math.floor(Math.abs(num));
  let out = "";
  for (let i = 0; i < len; i++) {
    out = "0123456789abcdef"[n % 16] + out;
    n = Math.floor(n / 16);
  }
  return out;
}

/**
 * colorize_string(): a pastel colour for a name, the same all round. A hue that rounds to the sixth sixty degrees
 * matches no section, and the colour comes out as nothing
 */
export function colorizeString(name: string, satShift = 1, lumShift = 1): string | null {
  const hash = createHash("md5").update(`${name}${SSticker.roundId || ""}`).digest("hex").slice(rseed - 1, rseed + 5);
  const h = parseInt(hash.slice(0, 2), 16) * (360 / 255);
  let s = (parseInt(hash.slice(2, 4), 16) >> 2) * ((CM_COLOR_SAT_MAX - CM_COLOR_SAT_MIN) / 63) + CM_COLOR_SAT_MIN;
  let l = (parseInt(hash.slice(4, 6), 16) >> 2) * ((CM_COLOR_LUM_MAX - CM_COLOR_LUM_MIN) / 63) + CM_COLOR_LUM_MIN;
  s *= Math.max(0, Math.min(1, satShift));
  l *= Math.max(0, Math.min(1, lumShift));
  const hInt = Math.floor(h / 60);
  let c = (1 - Math.abs(2 * l - 1)) * s;
  let x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  let m = l - c * 0.5;
  x = (x + m) * 255;
  c = (c + m) * 255;
  m *= 255;
  switch (hInt) {
    case 0: return `#${num2hex(c, 2)}${num2hex(x, 2)}${num2hex(m, 2)}`;
    case 1: return `#${num2hex(x, 2)}${num2hex(c, 2)}${num2hex(m, 2)}`;
    case 2: return `#${num2hex(m, 2)}${num2hex(c, 2)}${num2hex(x, 2)}`;
    case 3: return `#${num2hex(m, 2)}${num2hex(x, 2)}${num2hex(c, 2)}`;
    case 4: return `#${num2hex(x, 2)}${num2hex(m, 2)}${num2hex(c, 2)}`;
    case 5: return `#${num2hex(c, 2)}${num2hex(m, 2)}${num2hex(x, 2)}`;
  }
  return null;
}

/** The atom's chat colours, worked out again when the name they come from has changed: its voice for what it says,
 *  the face it shows for its emotes (chat_color_name_to_use) */
function chatColorsOf(target: Atom, name: string) {
  let cc = chatColors.get(target);
  if (!cc || cc.name !== name) {
    cc = { name, color: colorizeString(name), darkened: colorizeString(name, 0.85, 0.85) };
    chatColors.set(target, cc);
  }
  return cc;
}

/** The runechat preferences that decide whether someone sees a message over this speaker (runechat_prefs_check()):
 *  emotes want see_rc_emotes, and a ghost's emotes chat_on_ghosts too */
export function wantsRunechat(M: Mob, speaker: Atom, emote = false): boolean {
  const prefs = M.client?.prefs;
  if (!prefs || prefs.chatOnMap === false) return false;
  if (prefs.seeChatNonMob === false && !(speaker instanceof Mob)) return false;
  if (emote && prefs.seeRcEmotes === false) return false;
  if (emote && speaker.isType("/mob/dead/observer") && prefs.chatOnGhosts === false) return false;
  return true;
}

/**
 * get_atom_on_turf(): what is on the map of something held, worn or shut inside something else. A departure from this
 * version's runechat, as later tgstation does it: the original hangs the message on the speaker itself, which the map
 * doesn't draw while it's in a hand, a pocket, a locker, a mech or a sleeper, so nothing showed
 */
function shownOn(target: Atom): Atom {
  let at = target;
  for (let loc = at.loc; loc && !(loc instanceof Turf); loc = at.loc) at = loc;
  return at;
}

/**
 * /datum/chatmessage/New() and generate_image(): spans stripped, clipped to the listener's limit, URL schemes taken
 * out; nothing for whitespace. Non-mobs are small, radio messages get the radio icon, and italics are darker. It shows
 * over whatever holds the speaker on the map, in the speaker's own colour and size
 */
function generateMessage(owner: Mob, text: string, target: Atom, extraClasses: string[], lang: RunechatPacket["lang"] | null = null, lifespan = CHAT_MESSAGE_LIFESPAN): void {
  const client = owner.client;
  if (!client) return;
  text = text.replace(/<\/?span[^>]*>/gi, "");
  const maxlen = Math.max(1, Math.min(CHAT_MESSAGE_MAX_LENGTH, Number(client.prefs.maxChatLength) || CHAT_MESSAGE_MAX_LENGTH));
  const chars = [...text];
  if (chars.length > maxlen) text = `${chars.slice(0, maxlen).join("")}...`;
  text = text.replace(/[A-Za-z][A-Za-z0-9+\-.]*:\/\//g, "");
  if (/^\s*$/.test(text)) return;
  const classes = [...extraClasses];
  if (!(target instanceof Mob) && !classes.includes("small")) classes.push("small");
  // Why are you yelling?
  if ([...text].slice(-2).join("") === "!!" && !classes.includes("yell")) classes.push("yell");
  // The voice says who's speaking; the face shows who's emoting
  const cc = chatColorsOf(target, classes.includes("emote") ? target.name : target.getVoice());
  const color = classes.includes("italics") ? cc.darkened : cc.color;
  const pkt: RunechatPacket = { target: shownOn(target).id, text, color, classes, lifespan };
  if (lang) pkt.lang = lang;
  client.send(S2C.runechat, pkt);
}

/**
 * mob/create_chat_message(): over the source when it came through a radio (not our own voice on the radio), in what
 * the listener makes of the language, unquoted
 */
export function createChatMessage(M: Mob, speaker: Atom, text: (speaker: Atom) => string, spans: readonly string[], language: string | null = null): void {
  const classes = [...spans];
  const originalSpeaker = speaker;
  if (speaker.isType("/atom/movable/virtualspeaker") && speaker instanceof Movable) {
    speaker = speaker.getSource() ?? speaker;
    if (!classes.includes("virtual-speaker")) classes.push("virtual-speaker");
  }
  if (originalSpeaker !== M && speaker === M) return;
  generateMessage(M, text(speaker), speaker, classes, languageIconFor(language, M));
}

/**
 * An emote over its maker's head, in italics behind the emote icon (EMOTE_MESSAGE), for those who saw or heard it with
 * runechat and its emotes on. Not in the original, whose runechat is speech only; later tgstation shows emotes this way
 */
export function createEmoteMessage(M: Mob, emoter: Atom, text: string): void {
  if (!wantsRunechat(M, emoter, true)) return;
  // Emotes are chat HTML; the map draws plain text
  generateMessage(M, htmlDecode(text.replace(/<[^>]*>/g, "")), emoter, ["emote", "italics"]);
}

/** say_test(): which talk.dmi bubble a line gets */
export function sayTest(text: string): string {
  const ending = text.slice(-1);
  if (ending === "?") return "1";
  if (ending === "!") return "2";
  return "0";
}

/** send_speech()'s speech bubble: flicked over the speaker for the listeners who have runechat off */
export function flickSpeechBubble(speaker: Atom, state: string, listeners: Iterable<Mob>): void {
  for (const M of listeners) {
    if (!M.client || M.client.prefs.chatOnMap !== false) continue;
    M.client.sendFx({ kind: "flick", id: speaker.id, icon: "icons/mob/talk", state, duration: SPEECH_BUBBLE_DURATION * 100, overlay: true });
  }
}
