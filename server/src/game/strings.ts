// loads the text files in server/data/strings (names, tips, ion laws...). copied from the original repo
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

export function jsonStrings<T = any>(file: string): T {
  return readJson(path.join(DATA, "strings", file)) as T;
}
