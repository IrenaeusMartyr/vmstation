// languages. the og had /datum/language/*, we read their names/syllables out of the typetree
// and add sol common for humans (new for vm/station, its the earth one)
import { subtypesOf, resolvedVars } from "../engine/typetree";
import { prob, pick } from "./util";

export interface Language {
  id: string;
  name: string;
  key: string;
  syllables: string[];
  spaceChance: number;
  sentenceChance: number;
  /** icon in icons/misc/language (or icons/vm/language for our new ones) */
  icon: string;
  iconFile: string;
}

export const LANGUAGES: Record<string, Language> = {};

const ID_MAP: Record<string, string> = { common: "galactic_common", uncommon: "galactic_uncommon" };

export function loadLanguages() {
  for (const p of subtypesOf("/datum/language")) {
    const v = resolvedVars(p);
    const short = p.split("/").pop()!;
    const id = ID_MAP[short] ?? short;
    LANGUAGES[id] = {
      id,
      name: String(v.name ?? short),
      key: String(v.key ?? ""),
      syllables: Array.isArray(v.syllables) ? (v.syllables as string[]).map(String) : ["blah"],
      spaceChance: Number(v.spaceChance ?? 55),
      sentenceChance: Number(v.sentenceChance ?? 5),
      icon: String(v.iconState ?? "popcorn"),
      iconFile: "icons/misc/language",
    };
  }
  // sol common! humans only. the language of old earth, spoken by people who miss it
  LANGUAGES.sol_common = {
    id: "sol_common",
    name: "Sol Common",
    key: "1",
    syllables: ["tra", "nes", "ver", "lo", "ka", "mi", "dor", "sol", "terr", "ae", "ul", "ish", "eng", "lan", "es", "an", "da", "ri", "pol"],
    spaceChance: 45,
    sentenceChance: 5,
    icon: "earth",
    iconFile: "icons/vm/language",
  };
  // the monkey language took key 1 in the og. monkeys get bumped to 2, sorry monkeys
  if (LANGUAGES.monkey) LANGUAGES.monkey.key = "2";
  // a couple of species languages the og didn't define as datums but we use
  for (const [id, name, icon] of [["calcic", "Calcic", "calcic"], ["sylvan", "Sylvan", "plant"], ["buzzwords", "Buzzwords", "buzz"], ["dwarvish", "Dwarvish", "golem"]] as const) {
    if (!LANGUAGES[id]) LANGUAGES[id] = { id, name, key: "", syllables: ["kra", "dum", "gor", "zak", "bzz", "sk", "ar"], spaceChance: 50, sentenceChance: 5, icon, iconFile: "icons/misc/language" };
  }
}

/** turns a sentence into gibberish for people who don't speak the language */
export function scramble(text: string, language: string): string {
  const lang = LANGUAGES[language];
  if (!lang) return text;
  const words = Math.max(1, Math.round(text.length / 4));
  let out = "";
  for (let i = 0; i < words; i++) {
    out += pick(lang.syllables);
    if (i < words - 1 && prob(lang.spaceChance)) out += " ";
    else if (i < words - 1 && prob(lang.sentenceChance)) out += ". ";
  }
  const end = /[!?]$/.test(text) ? text.slice(-1) : ".";
  return out.charAt(0).toUpperCase() + out.slice(1) + end;
}
