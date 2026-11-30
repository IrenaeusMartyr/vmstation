// Languages, ported from code/modules/language. The /datum/language and /datum/language_holder
// types come from the typetree; /vm/station adds Sol Common (humans) and Squipple (squidpeople).
// Holder state lives on the mob (engine/mob.ts); this file supplies the data, the scrambler,
// the tongue rules and the Language Menu.
import { subtypesOf, resolvedVars, isSubtype } from "../engine/typetree";
import { Mob } from "../engine/mob";
import { Carbon } from "./mobs/human";
import { escapeHtml } from "../engine/atom";
import type { Player } from "../net/player";
import { addVerb } from "./verbs";
import { registerUI } from "./ui";
import { R_ADMIN } from "../admin/rights";
import { pick, rand } from "./util";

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
  /** the original keeps the last 50 scrambles per language so repeated lines scramble the same way */
  cache: Map<string, string>;
}

export const LANGUAGES: Record<string, Language> = {};
const BY_PATH = new Map<string, string>();
const ID_MAP: Record<string, string> = { common: "galactic_common", uncommon: "galactic_uncommon" };

interface HolderDef { languages: string[]; shadow: string[]; onlySpeaks: string | null; all: boolean }
const HOLDERS = new Map<string, HolderDef>();
const MOB_HOLDER = new Map<string, HolderDef | null>();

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
      iconFile: "icons/misc/language",
    });
  }
  // /vm/station additions
  addLanguage({
    id: "sol_common", path: "/datum/language/sol_common", name: "Sol Common",
    desc: "The language of old Earth. A mixture of English, Chinese and European.",
    key: "e", syllables: ["tra", "nes", "ver", "lo", "ka", "mi", "dor", "sol", "terr", "ae", "ul", "ish", "eng", "lan", "es", "an", "da", "ri", "pol"],
    spaceChance: 45, sentenceChance: 5, defaultPriority: 95, flags: TONGUELESS_SPEECH,
    speechVerb: "says", askVerb: "asks", exclaimVerb: "exclaims", whisperVerb: "whispers", icon: "earth", iconFile: "icons/vm/language",
  });
  addLanguage({
    id: "squipple", path: "/datum/language/squipple", name: "Squipple",
    desc: "The burbling, bubbly language of squidpeople.",
    key: "q", syllables: ["blub", "squi", "pp", "gl", "orp", "lub", "bl", "ip", "squee", "plip", "glub", "ub", "oo", "pop"],
    spaceChance: 50, sentenceChance: 5, defaultPriority: 90, flags: 0,
    speechVerb: "burbles", askVerb: "bubbles", exclaimVerb: "squelches", whisperVerb: "gurgles", icon: "squid", iconFile: "icons/vm/language",
  });

  for (const p of subtypesOf("/datum/language_holder")) {
    const v = resolvedVars(p);
    const ids = (x: unknown) => (Array.isArray(x) ? x.map(pathOf).map((q) => (q ? languageByPath(q) : null)).filter((q): q is string => !!q) : []);
    const only = pathOf(v.onlySpeaksLanguage);
    HOLDERS.set(p, { languages: ids(v.languages), shadow: ids(v.shadowLanguages), onlySpeaks: only ? languageByPath(only) : null, all: p === "/datum/language_holder/universal" });
  }

  Carbon.tongueRule = tongueCanSpeak;
  Mob.languageInfo = {
    holderFor(type: string) {
      if (!MOB_HOLDER.has(type)) {
        const h = pathOf(resolvedVars(type).initialLanguageHolder);
        MOB_HOLDER.set(type, (h && HOLDERS.get(h)) || HOLDERS.get("/datum/language_holder") || null);
      }
      return MOB_HOLDER.get(type) ?? null;
    },
    priority: (id) => LANGUAGES[id]?.defaultPriority ?? 0,
    flags: (id) => LANGUAGES[id]?.flags ?? 0,
    all: () => Object.keys(LANGUAGES),
  };
}

/** datum/language/scramble: syllables until the length matches, the original sentence ending kept */
export function scramble(input: string, language: string): string {
  const lang = LANGUAGES[language];
  if (!lang) return input;
  if (!lang.syllables.length) return input.replace(/\S/g, (c) => (Math.random() < 0.5 ? "*" : c)); // stars()
  const hit = lang.cache.get(input);
  if (hit) {
    lang.cache.delete(input);
    lang.cache.set(input, hit);
    return hit;
  }
  let out = "";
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
  const end = input.slice(-1);
  if ("!?.".includes(end) && end) out += end;
  lang.cache.set(input, out);
  if (lang.cache.size > 50) lang.cache.delete(lang.cache.keys().next().value!);
  return out;
}

/** datum/language/display_icon + get_icon: the icon shown before a message, or "" */
export function languageIcon(language: string, hearer: Mob): string {
  const lang = LANGUAGES[language];
  if (!lang) return "";
  const understands = hearer.understands(language);
  if (lang.flags & LANGUAGE_HIDE_ICON_IF_UNDERSTOOD && understands) return "";
  if (lang.flags & LANGUAGE_HIDE_ICON_IF_NOT_UNDERSTOOD && !understands) return "";
  const file = lang.iconFile === "icons/vm/language" ? "vm" : "misc";
  return `<span class='licon licon-${file}-${escapeHtml(lang.icon)}' title='${escapeHtml(lang.name)}'></span> `;
}

/** language/get_spoken_verb */
export function spokenVerb(language: string, text: string): string | null {
  const lang = LANGUAGES[language];
  if (!lang) return null;
  const end = text.slice(-1);
  return end === "!" ? lang.exclaimVerb : end === "?" ? lang.askVerb : lang.speechVerb;
}

// ---- tongues (obj/item/organ/tongue languages_possible) ----
const TONGUE_BASE = ["galactic_common", "galactic_uncommon", "draconic", "codespeak", "monkey", "narsie", "beachbum", "ratvar", "aphasia", "piratespeak", "sol_common", "squipple"];
const TONGUE_ALIEN = ["xenocommon", "galactic_common", "draconic", "ratvar", "monkey"];

/** tongue/could_speak_in_language. robotic voiceboxes speak anything */
export function tongueCanSpeak(tongueType: string, language: string): boolean {
  if (isSubtype(tongueType, "/obj/item/organ/tongue/robot")) return true;
  if (isSubtype(tongueType, "/obj/item/organ/tongue/alien")) return TONGUE_ALIEN.includes(language);
  return TONGUE_BASE.includes(language);
}

// ---- the Language Menu (datum/language_menu) ----
function menuData(p: Player) {
  const m = p.mob!;
  const admin = p.checkRights(R_ADMIN) || m.isType("/mob/dead/observer");
  const known = Object.values(LANGUAGES).filter((l) => m.hasLanguage(l.id));
  return {
    isLiving: m.isType("/mob/living"),
    admin,
    omnitongue: m.omnitongue,
    languages: known.map((l) => ({
      id: l.id, name: l.name, desc: l.desc, key: l.key, icon: l.icon, iconFile: l.iconFile,
      isDefault: m.selectedLanguage === l.id, shadow: m.hasLanguage(l.id) === "shadowed", canSpeak: m.canSpeakLanguage(l.id),
    })),
    unknown: admin ? Object.values(LANGUAGES).filter((l) => !m.hasLanguage(l.id)).map((l) => ({ id: l.id, name: l.name, desc: l.desc, key: l.key })) : [],
  };
}

export function openLanguageMenu(p: Player) {
  if (!p.mob) return;
  p.openWindow({ id: "language_menu", kind: "language_menu", title: "Language Menu", width: 700, height: 800, data: menuData(p) });
}

registerUI("language_menu", (p, action, params) => {
  const m = p.mob;
  if (!m) return;
  const id = String(params.id ?? "");
  const admin = p.checkRights(R_ADMIN);
  switch (action) {
    case "select_default":
      if (LANGUAGES[id] && m.canSpeakLanguage(id)) m.selectedLanguage = id;
      break;
    case "grant_language":
      if (admin && LANGUAGES[id]) m.grantLanguage(id);
      break;
    case "remove_language":
      if (admin) m.removeLanguage(id);
      break;
    case "toggle_omnitongue":
      if (admin) m.omnitongue = !m.omnitongue;
      break;
  }
  p.updateWindow("language_menu", menuData(p));
});

addVerb({ name: "language_menu", label: "Open Language Menu", category: "IC", available: (p) => !!p.mob, run: (p) => openLanguageMenu(p) });
