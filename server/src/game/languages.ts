// Languages, ported from code/modules/language. The /datum/language and /datum/language_holder
// types come from the typetree. /vm/station's additions, Sol Common (humans) and Squipple
// (squidpeople), are written in DM in tools/scripts/port-scripts/vm_dm/ and generated into the same file.
// The holders are engine/language_holder.ts; this file supplies the data, the scrambler,
// the tongue rules and the Language Menu.
import { subtypesOf, resolvedVars, isSubtype } from "../engine/typetree";
import type { Mob } from "../engine/mob";
import { Movable } from "../engine/movable";
import { Carbon } from "./mobs/human";
import { escapeHtml } from "../engine/atom";
import { languageIconClass } from "@vmstation/shared";
import type { Player } from "../net/player";
import { addVerb } from "./verbs";
import { registerUI } from "./ui";
import { R_ADMIN } from "../admin/rights";
import { pick, rand } from "./util";
import { LanguageHolder, LanguageKnowledge, type LanguageHolderDef } from "../engine/language_holder";
import { messageAdminsHtml } from "./announce";
import { keyName } from "./investigate";
import { log, LogCategory } from "../log";

// language flags (code/__DEFINES/language.dm)
export const NO_STUTTER = 1;
export const TONGUELESS_SPEECH = 2;
export const LANGUAGE_HIDE_ICON_IF_UNDERSTOOD = 4;
export const LANGUAGE_HIDE_ICON_IF_NOT_UNDERSTOOD = 8;

export interface Language {
  id: string;
  path: string;
  name: string;
  desc: string;
  key: string;
  syllables: string[];
  spaceChance: number;
  sentenceChance: number;
  defaultPriority: number;
  flags: number;
  speechVerb: string;
  askVerb: string;
  exclaimVerb: string;
  whisperVerb: string;
  icon: string;
  iconFile: string;
  /** The original keeps the last 50 scrambles per language so repeated lines scramble the same way */
  cache: Map<string, string>;
}

export const LANGUAGES: Record<string, Language> = {};
const BY_PATH = new Map<string, string>();
const ID_MAP: Record<string, string> = { common: "galactic_common", uncommon: "galactic_uncommon" };

const HOLDERS = new Map<string, LanguageHolderDef>();
const TYPE_HOLDER = new Map<string, LanguageHolderDef | null>();

const pathOf = (v: unknown): string | null => (v && typeof v === "object" && "$type" in v ? String((v as { $type: string }).$type) : typeof v === "string" ? v : null);

function addLanguage(l: Omit<Language, "cache">) {
  LANGUAGES[l.id] = { ...l, cache: new Map() };
  BY_PATH.set(l.path, l.id);
}

export function languageByPath(path: string): string | null {
  return BY_PATH.get(path) ?? null;
}

export function loadLanguages() {
  for (const p of subtypesOf("/datum/language")) {
    const v = resolvedVars(p);
    const short = p.split("/").pop()!;
    addLanguage({
      id: ID_MAP[short] ?? short,
      path: p,
      name: String(v.name ?? short),
      desc: String(v.desc ?? "A language."),
      key: String(v.key ?? ""),
      syllables: Array.isArray(v.syllables) ? (v.syllables as unknown[]).map(String) : [],
      spaceChance: Number(v.spaceChance ?? 55),
      sentenceChance: Number(v.sentenceChance ?? 5),
      defaultPriority: Number(v.defaultPriority ?? 0),
      flags: Number(v.flags ?? 0),
      speechVerb: String(v.speechVerb ?? "says"),
      askVerb: String(v.askVerb ?? "asks"),
      exclaimVerb: String(v.exclaimVerb ?? "exclaims"),
      whisperVerb: String(v.whisperVerb ?? "whispers"),
      icon: String(v.iconState ?? "popcorn"),
      iconFile: typeof v.icon === "string" ? v.icon.replace(/\.dmi$/, "") : "icons/misc/language",
    });
  }
  for (const p of ["/datum/language_holder", ...subtypesOf("/datum/language_holder")]) {
    const v = resolvedVars(p);
    const ids = (x: unknown) => (Array.isArray(x) ? x.map(pathOf).map((q) => (q ? languageByPath(q) : null)).filter((q): q is string => !!q) : []);
    const only = pathOf(v.onlySpeaksLanguage);
    HOLDERS.set(p, { languages: ids(v.languages), shadow: ids(v.shadowLanguages), onlySpeaks: only ? languageByPath(only) : null, universal: p === "/datum/language_holder/universal" });
  }

  Carbon.tongueRule = tongueCanSpeak;
  Movable.languageInfo = {
    holderFor(type: string) {
      if (!TYPE_HOLDER.has(type)) {
        const h = pathOf(resolvedVars(type).initialLanguageHolder);
        TYPE_HOLDER.set(type, (h && HOLDERS.get(h)) || HOLDERS.get("/datum/language_holder") || null);
      }
      return TYPE_HOLDER.get(type) ?? null;
    },
    priority: (id) => LANGUAGES[id]?.defaultPriority ?? 0,
    flags: (id) => LANGUAGES[id]?.flags ?? 0,
    all: () => Object.keys(LANGUAGES),
  };
}

/** A language's own scramble() (codespeak.dm). It gets what was said, and returns what the others hear */
const OWN_SCRAMBLE = new Map<string, (input: string) => string>();
export function setScrambler(language: string, own: (input: string) => string) {
  OWN_SCRAMBLE.set(language, own);
}

/** Not in the original: how the frontier's languages are heard and learned (frontier/tongues.ts) */
export const tongueHooks = {
  /** The same word is always the same sound, and a listener follows the words they know */
  wordwise: false,
  knowsWord: (_listener: Movable, _language: string, _word: string): boolean => false,
  heard: (_listener: Mob, _language: string, _text: string): void => {},
  learning: (_listener: Movable): { id: string; name: string; icon: string; iconFile: string; share: number }[] => [],
};
const LETTERS = /[\p{L}\p{N}']+/gu;
const SOUNDS = new Map<string, string>();
/** The sound a word is in a language: always the same one, about as long, and with its capital if it had one */
export function wordIn(word: string, language: string): string {
  const lang = LANGUAGES[language];
  if (!lang?.syllables.length || /^\p{N}+$/u.test(word)) return word;
  const low = word.toLowerCase();
  const key = `${language}:${low}`;
  let out = SOUNDS.get(key);
  if (!out) {
    let n = 2166136261;
    for (const c of key) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
    out = "";
    do {
      n = Math.imul(n ^ (n >>> 15), 2246822519) + 0x9e3779b9;
      out += lang.syllables[(n >>> 7) % lang.syllables.length];
    } while (out.length < low.length - 1);
    if (SOUNDS.size > 5000) SOUNDS.clear();
    SOUNDS.set(key, out);
  }
  if (word.length > 1 && word === word.toUpperCase() && word !== low) return out.toUpperCase();
  return word[0] !== low[0] ? out[0].toUpperCase() + out.slice(1) : out;
}
/** What a listener makes of a language they don't have: on the frontier the words they know, the names of things, and
 *  sounds for the rest */
export function comprehend(listener: Movable, input: string, language: string): string {
  if (!tongueHooks.wordwise || OWN_SCRAMBLE.has(language) || !LANGUAGES[language]?.syllables.length) return scramble(input, language);
  return input.replace(LETTERS, (word, at: number) => {
    // A capital in the middle of a sentence is somebody's name, or somewhere's
    const name = word.length > 2 && /^\p{Lu}\p{Ll}/u.test(word) && /[^.!?"\s]\s+$/.test(input.slice(0, at));
    return name || tongueHooks.knowsWord(listener, language, word.toLowerCase()) ? word : wordIn(word, language);
  });
}

/** The sentence ending a scramble keeps */
export function sentenceEnding(input: string): string {
  const end = input.slice(-1);
  return end && "!?.".includes(end) ? end : "";
}

/** datum/language/scramble: syllables until the length matches, the original sentence ending kept */
export function scramble(input: string, language: string): string {
  const lang = LANGUAGES[language];
  if (!lang) return input;
  const own = OWN_SCRAMBLE.get(language);
  if (!own && !lang.syllables.length) return input.replace(/\S/g, (c) => (Math.random() < 0.5 ? "*" : c)); // stars()
  const hit = lang.cache.get(input);
  if (hit) {
    lang.cache.delete(input);
    lang.cache.set(input, hit);
    return hit;
  }
  let out = "";
  if (own) out = own(input);
  else {
    let capitalize = true;
    while (out.length < input.length) {
      let next = pick(lang.syllables);
      if (capitalize) {
        next = next.charAt(0).toUpperCase() + next.slice(1);
        capitalize = false;
      }
      out += next;
      const chance = rand(0, 100);
      if (chance <= lang.sentenceChance) {
        out += ". ";
        capitalize = true;
      } else if (chance <= lang.spaceChance) out += " ";
    }
    out = out.trim();
    if (out.endsWith(".")) out = out.slice(0, -1);
    out += sentenceEnding(input);
  }
  lang.cache.set(input, out);
  if (lang.cache.size > 50) lang.cache.delete(lang.cache.keys().next().value!);
  return out;
}

/** datum/language/display_icon + get_icon: the icon shown before a message, or "" */
export function languageIcon(language: string, hearer: Movable): string {
  const lang = LANGUAGES[language];
  if (!lang) return "";
  const understands = "understands" in hearer ? (hearer as Mob).understands(language) : !!hearer.hasLanguage(language);
  if (lang.flags & LANGUAGE_HIDE_ICON_IF_UNDERSTOOD && understands) return "";
  if (lang.flags & LANGUAGE_HIDE_ICON_IF_NOT_UNDERSTOOD && !understands) return "";
  return `<span class='licon ${escapeHtml(languageIconClass(lang.iconFile, lang.icon))}' title='${escapeHtml(lang.name)}'></span> `;
}

/** display_icon_type(): the icon runechat puts in front of the words, where the language shows one to this hearer */
export function languageIconFor(language: string | null, hearer: Movable): { icon: string; state: string } | null {
  const lang = language ? LANGUAGES[language] : undefined;
  if (!lang || !lang.icon) return null;
  const understands = "understands" in hearer ? (hearer as Mob).understands(language!) : !!hearer.hasLanguage(language!);
  if (lang.flags & LANGUAGE_HIDE_ICON_IF_UNDERSTOOD && understands) return null;
  if (lang.flags & LANGUAGE_HIDE_ICON_IF_NOT_UNDERSTOOD && !understands) return null;
  return { icon: lang.iconFile, state: lang.icon };
}

/** language/get_spoken_verb */
export function spokenVerb(language: string, text: string): string | null {
  const lang = LANGUAGES[language];
  if (!lang) return null;
  const end = text.slice(-1);
  return end === "!" ? lang.exclaimVerb : end === "?" ? lang.askVerb : lang.speechVerb;
}

// ---- tongues (obj/item/organ/tongue languages_possible) ----
const TONGUE_BASE = ["galactic_common", "galactic_uncommon", "draconic", "codespeak", "monkey", "narsie", "beachbum", "ratvar", "aphasia", "piratespeak", "sol_common", "squipple", "dwarvish"];
const TONGUE_ALIEN = ["xenocommon", "galactic_common", "draconic", "ratvar", "monkey"];

/** Not in the original: a language any ordinary mouth can manage (frontier/tongues.ts) */
export const everyTongueSpeaks = (id: string) => void TONGUE_BASE.push(id);

/** tongue/could_speak_in_language. Robotic voiceboxes speak anything */
export function tongueCanSpeak(tongueType: string, language: string): boolean {
  if (isSubtype(tongueType, "/obj/item/organ/tongue/robot")) return true;
  if (isSubtype(tongueType, "/obj/item/organ/tongue/alien")) return TONGUE_ALIEN.includes(language);
  return TONGUE_BASE.includes(language);
}

// ---- the Language Menu (datum/language_menu) ----
/** The holder each player's menu was opened on: the language menu is tied to its holder */
const MENUS = new WeakMap<Player, LanguageHolder>();

/** ui_data(): the languages the holder has, and every other one for admins and observers */
function menuData(p: Player, holder: LanguageHolder) {
  const AM = holder.getAtom();
  const admin = p.checkRights(R_ADMIN) || !!AM?.isType("/mob/dead/observer");
  const all = Object.values(LANGUAGES);
  return {
    isLiving: !!AM?.isType("/mob/living"),
    admin,
    omnitongue: admin ? holder.omnitongue : false,
    learning: AM ? tongueHooks.learning(AM) : [],
    languages: all.filter((l) => holder.hasLanguage(l.id)).map((l) => ({
      id: l.id, name: l.name, desc: l.desc, key: l.key, icon: l.icon, iconFile: l.iconFile,
      isDefault: holder.selectedDefaultLanguage === l.id, shadow: holder.hasLanguage(l.id) === LanguageKnowledge.Shadowed, canSpeak: AM ? AM.canSpeakLanguage(l.id) : false,
    })),
    unknown: admin ? all.filter((l) => !holder.hasLanguage(l.id)).map((l) => ({ id: l.id, name: l.name, desc: l.desc, key: l.key })) : [],
  };
}

/** open_language_menu(): on the holder of whoever opens it (the mind's, for a living mob with one) */
export function openLanguageMenu(p: Player, holder = p.mob?.getLanguageHolder() ?? null) {
  if (!p.mob || !holder) return;
  MENUS.set(p, holder);
  p.openWindow({ id: "language_menu", kind: "language_menu", title: "Language Menu", width: 700, height: 800, data: menuData(p, holder) });
}

registerUI("language_menu", (p, action, params) => {
  const holder = MENUS.get(p);
  const user = p.mob;
  if (!holder || !user) return;
  const AM = holder.getAtom();
  // language_menu_state: admins, or whoever the holder belongs to
  const isAdmin = p.checkRights(R_ADMIN);
  if (!isAdmin && AM !== user) return;
  const id = String(params.id ?? "");
  const language = LANGUAGES[id] ?? null;
  const observer = !!AM?.isType("/mob/dead/observer");
  switch (action) {
    case "select_default":
      if (language && AM?.canSpeakLanguage(id)) holder.selectedDefaultLanguage = id;
      break;
    case "grant_language":
      if ((isAdmin || observer) && language) {
        holder.grantLanguage(id);
        if (isAdmin) {
          messageAdminsHtml(`${escapeHtml(keyName(user))} granted the ${escapeHtml(language.name)} language to ${escapeHtml(keyName(AM))}.`);
          log(LogCategory.Admin, `${keyName(user)} granted the language ${language.name} to ${keyName(AM)}.`);
        }
      }
      break;
    case "remove_language":
      if ((isAdmin || observer) && language) {
        holder.removeLanguage(id);
        if (isAdmin) {
          messageAdminsHtml(`${escapeHtml(keyName(user))} removed the ${escapeHtml(language.name)} language to ${escapeHtml(keyName(AM))}.`);
          log(LogCategory.Admin, `${keyName(user)} removed the language ${language.name} to ${keyName(AM)}.`);
        }
      }
      break;
    case "toggle_omnitongue":
      if (isAdmin || observer) {
        holder.omnitongue = !holder.omnitongue;
        if (isAdmin) {
          messageAdminsHtml(`${escapeHtml(keyName(user))} ${holder.omnitongue ? "enabled" : "disabled"} the ability to speak all languages (that they know) of ${escapeHtml(keyName(AM))}.`);
          log(LogCategory.Admin, `${keyName(user)} ${holder.omnitongue ? "enabled" : "disabled"} the ability to speak all languages (that_they know) of ${keyName(AM)}.`);
        }
      }
      break;
  }
  p.updateWindow("language_menu", menuData(p, holder));
});

addVerb({ name: "language_menu", label: "Open Language Menu", category: "IC", available: (p) => !!p.mob, run: (p) => openLanguageMenu(p) });
