// Loads the text files in server/data/strings (names, tips, ion laws...). Copied from the original repo
import fs from "node:fs";
import path from "node:path";
import { DATA } from "../config";
import { readJson } from "../util/json";

const cache = new Map<string, string[]>();

/** lines from strings/<file>, comments and blanks skipped */
export function stringsFile(file: string): string[] {
  const hit = cache.get(file);
  if (hit) return hit;
  let lines: string[] = [];
  try {
    lines = fs
      .readFileSync(path.join(DATA, "strings", file), "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
  } catch {
    lines = [];
  }
  cache.set(file, lines);
  return lines;
}

export function namesFile(name: string): string[] {
  const l = stringsFile(`names/${name}.txt`);
  return l.length ? l : ["Nameless"];
}

/** strings(): a JSON list from the strings directory, or another one under the data */
export function jsonStrings<T = any>(file: string, directory = "strings"): T {
  return readJson(path.join(DATA, directory, file)) as T;
}

const jsonCache = new Map<string, Record<string, string[]>>();
/** pick_list_replacements(): a line from a strings JSON list, each @pick(key) in it replaced by a line of that list */
export function pickListReplacements(file: string, key: string): string {
  let lines = jsonCache.get(file);
  if (!lines) jsonCache.set(file, (lines = jsonStrings<Record<string, string[]>>(file)));
  const L = lines;
  const pickOne = (list: string[]) => list[Math.floor(Math.random() * list.length)];
  const expand = (s: string, d = 0): string => s.replace(/@pick\((\w+)\)/g, (_m, k: string) => (d < 4 && L[k]?.length ? expand(pickOne(L[k]), d + 1) : ""));
  return expand(L[key]?.length ? pickOne(L[key]) : "");
}
