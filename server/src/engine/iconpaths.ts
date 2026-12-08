// Byond icon paths are case insensitive and end in .dmi. Ours are case sensitive and don't.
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
    // No index (assets not ported yet?) - paths pass through untouched
  }
}

export function dmiPath(p: string | null | undefined): string {
  if (!p) return "";
  const clean = p.replace(/\.dmi$/i, "");
  if (!index) load();
  return index!.get(clean.toLowerCase()) ?? clean;
}

/** icon_states(): every state of an icon file, in the sheet's order */
export function iconStates(p: string): string[] {
  try {
    const sheet = readJson(path.join(ROOT, `client/public/assets/${dmiPath(p)}.json`)) as { states?: Record<string, unknown> };
    return Object.keys(sheet.states ?? {});
  } catch {
    return [];
  }
}
