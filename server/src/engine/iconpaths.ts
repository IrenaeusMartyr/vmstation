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

const sizes = new Map<string, { width: number; height: number }>();
/** icon(file).Width() and Height(): an icon file's frame size, 32 by 32 when its sheet is missing */
export function iconSize(p: string): { width: number; height: number } {
  const key = dmiPath(p);
  let size = sizes.get(key);
  if (!size) {
    try {
      const sheet = readJson(path.join(ROOT, `client/public/assets/${key}.json`)) as { width?: number; height?: number };
      size = { width: sheet.width ?? 32, height: sheet.height ?? 32 };
    } catch {
      size = { width: 32, height: 32 };
    }
    sizes.set(key, size);
  }
  return size;
}

const stateSets = new Map<string, Set<string>>();
/** (state in icon_states(file)), the file's states read once */
export function hasIconState(p: string, state: string): boolean {
  const key = dmiPath(p);
  let states = stateSets.get(key);
  if (!states) stateSets.set(key, (states = new Set(iconStates(p))));
  return states.has(state);
}
