// talking. say, radio, ooc, looc, deadchat, adminhelp, asay. All the ways to yell at each other
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { settings } from "../config";
import { Living } from "./mobs/living";
import { Observer, deadWith, followLink } from "./mobs/observer";
import { pick, prob } from "./util";
import { LANGUAGES, scramble, languageIcon } from "./languages";
import { runEmote } from "./emotes";
import { adminHelp } from "../admin/ahelp";
import { cluwneBanned, cluwneDenied } from "./cluwne";
import { ChatType } from "@vmstation/shared";

/** radio channel prefixes, same keys as the original (:e engineering, :s security...) */
export const RADIO_KEYS: Record<string, string> = {
  h: "department", r: "right ear", l: "left ear", i: "intercom", c: "Command", s: "Security", e: "Engineering",
  m: "Medical", n: "Science", u: "Supply", v: "Service", y: "CentCom", t: "Syndicate", b: "binary", g: "changeling", a: "alien", k: "monkey",
  o: "AI Private",
};

export const MUTE_IC = 1;
export const MUTE_OOC = 2;
export const MUTE_PRAY = 4;
export const MUTE_ADMINHELP = 8;
export const MUTE_DEADCHAT = 16;

export const chatState = { oocEnabled: true, loocEnabled: true, deadchatEnabled: true };

/** Entry point from the network */
export function handleSay(p: Player, raw: string, mode: string) {
  let text = raw.replace(/[\r\n\t]+/g, " ").trim();
  if (!text) return;
  const mob = p.mob;
  // Cluwne banned: in-world speech only (game/cluwne.ts)
  if (cluwneBanned(p)) {
    if (!["say", "whisper", "me", ""].includes(mode) || !mob || mob.isType("/mob/dead") || mob.stat === Stat.Dead) return void cluwneDenied(p, mode && !["say", ""].includes(mode) ? mode : "deadchat");
    // radio and channel prefixes just come out of your mouth
    text = text.replace(/^(;|[:.#]\S\s*)/, "").trim();
    if (!text) return;
  }
  switch (mode) {
    case "ooc":
      return ooc(p, text);
    case "looc":
      return looc(p, text);
    case "adminhelp":
      return adminHelp(p, text);
    case "asay":
      return asay(p, text);
    case "msay":
      return msay(p, text);
    case "dsay":
      if (p.isAdmin()) return deadchatFrom(p.key, text, "ADMIN", p);
      return;
    case "me":
      if (mob) return customEmote(mob, text);
      return;
    case "whisper":
      if (mob) return speak(mob, text, "whisper");
      return;
    default:
      if (!mob) return ooc(p, text); // Lobby people typing in the say bar get ooc. The original did this too
      if (text.startsWith("*")) return mob.emote(text.slice(1));
      mob.say(text);
  }
}

function isMuted(p: Player, flag: number) {
  if (p.muted & flag) {
    p.toChat("<span class='danger'>You are muted.</span>", ChatType.Warning);
    return true;
  }
  return false;
}

export function ooc(p: Player, text: string) {
  if (isMuted(p, MUTE_OOC)) return;
  if (!chatState.oocEnabled && !p.isAdmin()) {
    p.toChat("<span class='danger'>OOC is globally muted.</span>", ChatType.Warning);
    return;
  }
  if (Date.now() - p.lastOOC < 500 && !p.isAdmin()) return;
  p.lastOOC = Date.now();
  text = text.slice(0, 1024);
  log(LogCategory.Ooc, `${p.ckey}: ${text}`);
  const color = p.isAdmin() ? "#c43b23" : p.prefs.ooccolor || "#002eb8";
  const tag = p.rank ? `<span class='prefix'>[${escapeHtml(rankTag(p.rank))}]</span> ` : "";
  const html = `<span class='ooc'><span class='prefix'>OOC:</span> ${tag}<span class='name' style='color:${p.isAdmin() ? color : "inherit"}'>${escapeHtml(p.key)}</span>: <span class='message linkify'>${escapeHtml(text)}</span></span>`;
  world.broadcast(html, ChatType.Ooc);
}

function rankTag(rank: string) {
  return rank.toUpperCase();
}

export function looc(p: Player, text: string) {
  if (isMuted(p, MUTE_OOC)) return;
  if (!chatState.loocEnabled && !p.isAdmin()) return;
  const mob = p.mob;
  if (!mob) return ooc(p, text);
  text = text.slice(0, 512);
  log(LogCategory.Looc, `${p.ckey}: ${text}`);
  const html = `<span class='looc'><span class='prefix'>LOOC:</span> <span class='name'>${escapeHtml(mob.name)}</span>: <span class='message'>${escapeHtml(text)}</span></span>`;
  const sent = new Set<Player>();
  for (const m of world.mobsInView(mob, 7)) {
    if (m.client && !sent.has(m.client)) {
      sent.add(m.client);
      m.client.toChat(html, ChatType.Looc);
    }
  }
  for (const a of world.players) if (a.isAdmin() && !sent.has(a)) a.toChat(html.replace("LOOC:", `LOOC (${escapeHtml(p.ckey)}):`), ChatType.Looc);
}

export function asay(p: Player, text: string) {
  if (!p.isAdmin()) return;
  log(LogCategory.AdminPrivate, `ASAY ${p.ckey}: ${text}`);
  const html = `<span class='admin_channel'>ADMIN: <span class='name'>${escapeHtml(p.key)}</span>: <span class='message linkify'>${escapeHtml(text)}</span></span>`;
  for (const a of world.players) if (a.isAdmin()) a.toChat(html, ChatType.AdminChat);
}

export function msay(p: Player, text: string) {
  if (!p.isMentor()) return;
  log(LogCategory.Mentor, `MSAY ${p.ckey}: ${text}`);
  const html = `<span class='mentor_channel'>MENTOR: <span class='name'>${escapeHtml(p.key)}</span>: <span class='message'>${escapeHtml(text)}</span></span>`;
  for (const a of world.players) if (a.isMentor()) a.toChat(html, ChatType.AdminChat);
}

/** Original deadchat_broadcast(): a game event line for the dead ("Bob triggered Red Alert at the Bridge.") */
export function deadchatBroadcast(message: string, speaker = "", opts: { follow?: Atom | null; type?: "deathrattle" | "arrivalrattle" } = {}) {
  const html = `<span class='game deadsay'><span class='prefix'>DEAD:</span> ${speaker ? `<span class='name'>${escapeHtml(speaker)}</span>` : ""}${escapeHtml(message)}</span>`;
  for (const pl of world.players) {
    const m = pl.mob;
    // DISABLE_DEATHRATTLE / DISABLE_ARRIVALRATTLE
    if (opts.type && pl.prefs[opts.type] === false) continue;
    if (opts.follow && m instanceof Observer) {
      pl.toChat(`${followLink(opts.follow)} ${html}`, ChatType.Deadchat);
      continue;
    }
    // TRAIT_SIXTHSENSE (the death whispers trauma) lets the living hear the dead
    const sixth = !!(m as { traits?: Set<string> } | null)?.traits?.has("sixthsense");
    if (pl.isAdmin() || (m && (m.stat === Stat.Dead || m instanceof Observer || sixth))) pl.toChat(html, ChatType.Deadchat);
  }
}

/** deadchat. Ghosts and the dead can always hear it. Admins too */
export function deadchatFrom(name: string, text: string, rankLabel: string | null, from: Player | null) {
  if (from && isMuted(from, MUTE_DEADCHAT)) return;
  if (!chatState.deadchatEnabled && !from?.isAdmin()) return;
  log(LogCategory.Dsay, `${from?.ckey ?? "?"} (${name}): ${text}`);
  const html = `<span class='game deadsay'><span class='prefix'>DEAD:</span> <span class='name'>${escapeHtml(name)}</span>${rankLabel ? ` (${rankLabel})` : ""} <span class='message'>says, "${escapeHtml(text)}"</span></span>`;
  for (const pl of world.players) {
    const m = pl.mob;
    if (pl.isAdmin() || (m && (m.stat === Stat.Dead || m instanceof Observer))) pl.toChat(html, ChatType.Deadchat);
  }
}

/** Says, asks, exclaims, yells. Same verbs as the original */
function sayVerb(text: string, whisper: boolean, speaker?: Atom) {
  if (whisper) return "whispers";
  if (text.endsWith("!!")) return "yells";
  if (text.endsWith("!")) return "exclaims";
  if (text.endsWith("?")) return "asks";
  // say_mod: moths flutter
  return (speaker as { species?: { sayMod?: string } } | undefined)?.species?.sayMod ?? "says";
}

/** Stutters, slurs, cluwne honks, etc */
function applyAccents(mob: Mob, text: string): string {
  if (!(mob instanceof Living)) return text;
  if (mob.stuttering) text = text.replace(/\b([b-df-hj-np-tv-z])/gi, (m) => (prob(40) ? `${m}-${m}` : m));
  if (mob.slurring || mob.drunkenness > 30) text = text.replace(/[aeiou]/gi, (m) => (prob(25) ? m + m : m)).replace(/s/g, () => (prob(30) ? "sh" : "s"));
  if (mob.brainLoss >= 60 && prob(20)) text = text.toUpperCase() + pick(["", "", " XD", " WHAT"]);
  // Genetics (smile, swedish, chav, elvis, hulk...) and anything else that wants to mangle speech
  const out = { text };
  world.events.emit("modifySpeech", mob, out);
  return out.text;
}

/** The actual say. Handles radio prefixes, languages, hearing */
export function speak(mob: Mob, message: string, mode: "say" | "whisper" = "say") {
  const p = mob.client;
  if (p && isMuted(p, MUTE_IC)) return;
  if (mob.stat === Stat.Dead) return deadchatFrom(mob.realName || mob.name, message, null, p);
  if (mob.stat !== Stat.Conscious) {
    // Crit whisper, your last words
    if (mob.stat === Stat.SoftCrit) mode = "whisper";
    else return;
  }
  if (!mob.canSpeak() || (mob instanceof Living && mob.silent)) {
    mob.toChat("<span class='warning'>You find yourself unable to speak!</span>");
    return;
  }
  // Things that replace talking entirely (abductor mind links)
  const takeover = { handled: false };
  world.events.emit("preSpeak", mob, message, takeover);
  if (takeover.handled) return;
  let radio: string | null = null;
  let text = message;
  if (text.startsWith(";")) {
    radio = "Common";
    text = text.slice(1).trim();
  } else if (text.startsWith(":") || text.startsWith(".") || text.startsWith("#")) {
    const key = text.charAt(1).toLowerCase();
    if (RADIO_KEYS[key]) {
      radio = RADIO_KEYS[key];
      text = text.slice(2).trim();
    }
  }
  // language prefix ,x (get_message_language). An unknown or unspeakable language falls back to the default
  let language = mob.defaultLanguage();
  const lm = text.match(/^,(\S)\s*/);
  if (lm) {
    const lang = Object.values(LANGUAGES).find((l) => l.key && l.key === lm[1].toLowerCase());
    if (lang) {
      text = text.slice(lm[0].length);
      if (mob.canSpeakLanguage(lang.id)) language = lang.id;
    }
  }
  if (!language) {
    mob.toChat("<span class='warning'>You find yourself unable to speak!</span>");
    return;
  }
  if (!text) return;
  text = applyAccents(mob, text.slice(0, 1024));
  // a trauma (a phobia's trigger word) can swallow the whole message
  if (!text.trim()) return;
  text = text.charAt(0).toUpperCase() + text.slice(1);
  if (!/[.!?~]$/.test(text)) text += ".";
  log(mode === "whisper" ? LogCategory.Whisper : LogCategory.Say, `${mob.ckey ?? "npc"}/${mob.name}: ${radio ? `[${radio}] ` : ""}${text}`);

  // Hiveminds (:g changelings, :a xenos, :k monkeys) don't make a sound
  if (radio === "changeling" || radio === "alien" || radio === "monkey") {
    const result = { handled: false };
    world.events.emit("hivemindSay", mob, text, result, radio);
    if (result.handled) return;
    radio = null;
  }
  if (radio) {
    const sent = (mob as any).talkIntoRadio?.(text, radio, language);
    if (sent) mode = "whisper"; // People next to you still hear you mumble into your headset
  }
  const range = mode === "whisper" ? 1 : 7;
  hearSay(mob, text, language, mode, range);
}

/** Everyone in range hears it. Whispers are garbled further than 1 tile away */
export function hearSay(speaker: Atom, text: string, language: string, mode: "say" | "whisper", range: number) {
  const verb = sayVerb(text, mode === "whisper", speaker);
  const listeners = world.mobsInView(speaker, mode === "whisper" ? 2 : range);
  // the_dead: ghosts with ghost ears (or ghost whispers) hear speech from anywhere, in full
  const dead = (speaker as Mob).client ? deadWith(mode === "whisper" ? "ghostWhispers" : "ghostEars", listeners) : [];
  for (const m of [...listeners, ...dead]) {
    if (m instanceof Living && m.earDeaf && m !== speaker) continue;
    const dist = Math.max(Math.abs(m.x - speaker.x), Math.abs(m.y - speaker.y));
    let heard = text;
    if (mode === "whisper" && dist > 1 && !dead.includes(m)) heard = heard.replace(/\S/g, (c) => (prob(60) ? "." : c));
    if (!m.understands(language)) heard = scramble(heard, language);
    // COMSIG_MOVABLE_HEAR: brain traumas (mind echo) can change what a listener hears
    if (m !== speaker) {
      const hear = { text: heard };
      world.events.emit("modifyHeard", m, speaker, hear);
      heard = hear.text;
    }
    const langIcon = languageIcon(language, m);
    const html = `<span class='game say'><span class='name'>${escapeHtml(speaker.name)}</span> ${langIcon}<span class='message'>${verb}, "${escapeHtml(heard)}"</span></span>`;
    // Silicons get read out with the robot voice (feature list: AI TTS)
    const robot = speaker.isType("/mob/living/silicon") ? heard : undefined;
    m.hearMessage(html, mode === "whisper" ? ChatType.Whisper : ChatType.Say, speaker, heard, robot);
    (m as any).heardSpeech?.(speaker, text, language);
  }
  // Things like voice analyzers, parrots and pAIs listen too
  world.events.emit("hear", speaker, text, language, mode);
}

export function customEmote(mob: Mob, text: string) {
  const p = mob.client;
  if (p && isMuted(p, MUTE_IC)) return;
  if (mob.stat === Stat.Dead) return;
  text = escapeHtml(text.slice(0, 512));
  log(LogCategory.Emote, `${mob.ckey}/${mob.name}: ${text}`);
  mob.visibleMessage(`<span class='emote'><b>${escapeHtml(mob.name)}</b> ${text}</span>`);
}

// Plug into the world so engine code (mob.say, mob.emote) can find us
world.speech = {
  say: (m, msg) => speak(m, msg),
  deadchat: (m, msg) => deadchatFrom(m.realName || m.name, msg, null, m.client),
};
world.emotes = { run: runEmote };
void settings;
