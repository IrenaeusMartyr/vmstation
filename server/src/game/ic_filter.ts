// The in-character word filter (configuration.dm's LoadChatFilter() and in_character_filter.txt): words that stop a
// say() from being sent
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { info } from "../log";

const FILTER_FILE = path.join(ROOT, "server/data/original-config/in_character_filter.txt");

/** REGEX_QUOTE() */
const regexQuote = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** config.ic_filter_regex: \b(word|word...)\b, case ignored; null when the file lists none */
function loadChatFilter(): RegExp | null {
  if (!fs.existsSync(FILTER_FILE)) return null;
  info("Loading config file in_character_filter.txt...");
  const inCharacterFilter: string[] = [];
  for (const line of fs.readFileSync(FILTER_FILE, "utf8").split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith("#")) continue;
    inCharacterFilter.push(regexQuote(line));
  }
  return inCharacterFilter.length ? new RegExp(`\\b(${inCharacterFilter.join("|")})\\b`, "i") : null;
}

export const icFilter: { regex: RegExp | null } = { regex: loadChatFilter() };

/** syncRegex()'s show_filtered_ic_chat: each filtered word in the warning in bold */
export function showFilteredIcChat(message: string): string {
  const re = icFilter.regex;
  return re ? message.replace(new RegExp(re.source, "ig"), "<span class='boldwarning'>$1</span>") : message;
}
