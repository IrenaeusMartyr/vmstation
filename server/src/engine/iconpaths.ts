// byond icon paths are case insensitive and end in .dmi. ours are case sensitive and don't.
// dmiPath() fixes both using the icon index that dmi2sheet.py writes
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { readJson } from "../util/json";

let index: Map<string, string> | null = null;

function load() {
  index = new Map();
  try {
    const list = readJson(path.join(ROOT, "client/public/assets/icons/_index.json")) as string[];
    for (const p of list) index.set(p.toLowerCase(), p);
  } catch {
    // no index (assets not ported yet?) - paths pass through untouched
  }
}

export function dmiPath(p: string | null | undefined): string {
  if (!p) return "";
  const clean = p.replace(/\.dmi$/i, "");
  if (!index) load();
  return index!.get(clean.toLowerCase()) ?? clean;
}
