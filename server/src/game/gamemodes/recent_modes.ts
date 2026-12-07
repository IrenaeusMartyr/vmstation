// SSpersistence's recent modes: the config tags of the last three rounds' modes, saved at round end, which
// REPEATED_MODE_ADJUST uses to make a mode less likely to come up again soon after it was played.
import fs from "node:fs";
import path from "node:path";
import { DATA } from "../../config";
import { gameOptions } from "./game_options";

const RECENT_MODES_FILE = path.join(DATA, "runtime/RecentModes.json");

/** SSpersistence.saved_modes: the last three rounds' modes, most recent first. Empty slots match no mode */
export const savedModes: (string | null)[] = [null, null, null];

/** LoadRecentModes() */
export function loadRecentModes(): void {
  let json: { data?: unknown } | null;
  try {
    json = JSON.parse(fs.readFileSync(RECENT_MODES_FILE, "utf8"));
  } catch {
    return;
  }
  if (!json || !Array.isArray(json.data)) return;
  savedModes.length = 0;
  for (const tag of json.data) savedModes.push(typeof tag === "string" ? tag : null);
}

/** CollectRoundtype(): this round's mode goes to the front */
export function collectRoundtype(configTag: string): void {
  savedModes[2] = savedModes[1];
  savedModes[1] = savedModes[0];
  savedModes[0] = configTag;
  fs.mkdirSync(path.dirname(RECENT_MODES_FILE), { recursive: true });
  fs.writeFileSync(RECENT_MODES_FILE, JSON.stringify({ data: savedModes }));
}

/** The weight get_runnable_modes() gives a mode: cut by REPEATED_MODE_ADJUST for each recent round it was played */
export function repeatedModeWeight(configTag: string, weight: number): number {
  const adjust = gameOptions.repeatedModeAdjust;
  if (savedModes.length !== 3 || adjust.length !== 3) return weight;
  let adjustment = 0;
  savedModes.forEach((tag, i) => {
    if (tag === configTag) adjustment += adjust[i];
  });
  return weight * ((100 - adjustment) / 100);
}
