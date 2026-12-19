// twitterize() (__HELPERS/text.dm): turns a list of overheard phrases into tweet sized lines for a JSON file, the way
// Poly's speech is exported under LOG_TWITTER. Lines with links, e-mail addresses or anything outside printable
// ASCII are dropped, leading junk is trimmed, trailing punctuation is boiled down to one mark, and the new lines go
// in front of the old ones, which fall off once there are more than storemax.
import fs from "node:fs";
import path from "node:path";
import { settings } from "../config";

const IS_WEBSITE = /http|www.|[a-z0-9_-]+.(com|org|net|mil|edu)+/i;
const IS_EMAIL = /[a-z0-9_-]+@[a-z0-9_-]+.[a-z0-9_-]+/i;
const IS_ALPHANUMERIC = /[a-z0-9]+/i;
const IS_PUNCTUATION = /[.!?]+/;
const ALL_INVALID_SYMBOLS = /[^ -~]+/;

/** One phrase made tweetable, or null when it isn't worth keeping */
function tidyPhrase(text: string): string | null {
  if (IS_WEBSITE.test(text) || IS_EMAIL.test(text) || ALL_INVALID_SYMBOLS.test(text) || !IS_ALPHANUMERIC.test(text)) return null;
  // Everything before the first letter or digit goes
  const start = text.search(IS_ALPHANUMERIC);
  let buffer = text.slice(start);
  // The punctuation after the last letter or digit is boiled down to one mark
  let punctbuffer = "";
  let cutoff = buffer.length;
  for (let pos = buffer.length - 1; pos >= 0; pos--) {
    const ch = buffer[pos];
    if (IS_ALPHANUMERIC.test(ch)) break;
    if (IS_PUNCTUATION.test(ch)) {
      punctbuffer = ch + punctbuffer;
      cutoff = pos;
    }
  }
  if (punctbuffer) {
    const exclaim = punctbuffer.includes("!");
    const question = punctbuffer.includes("?");
    const periods = exclaim || question ? 0 : [...punctbuffer].filter((c) => c === ".").length;
    if (exclaim) punctbuffer = question ? "?!" : "!";
    else if (question) punctbuffer = "?";
    // A single period is dropped
    else if (periods) punctbuffer = periods > 1 ? "..." : "";
    buffer = buffer.slice(0, cutoff) + punctbuffer;
  }
  return IS_ALPHANUMERIC.test(buffer) ? buffer : null;
}

/** twitterize(): adds the phrases to <dir>/<filename>.json */
export function twitterize(proposed: readonly string[], dir: string, filename: string, cullshort = 1, storemax = 1000): void {
  if (!settings.game.logTwitter) return;
  const accepted: string[] = [];
  for (const string of proposed) {
    const buffer = tidyPhrase(string);
    if (!buffer || buffer.length > 280 || buffer.length <= cullshort || accepted.includes(buffer)) continue;
    accepted.push(buffer);
  }
  const log = path.join(dir, `${filename}.json`);
  let oldentries: string[] = [];
  try {
    const oldjson = JSON.parse(fs.readFileSync(log, "utf8")) as { data?: unknown };
    if (Array.isArray(oldjson.data)) oldentries = oldjson.data.filter((x): x is string => typeof x === "string");
  } catch {
    oldentries = [];
  }
  // A line heard again moves back to the front
  oldentries = oldentries.filter((old) => !accepted.includes(old));
  const finalized = [...accepted, ...oldentries].slice(0, storemax);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(log, JSON.stringify({ data: finalized }));
}
