// Antagonist reputation, the USE_ANTAG_REP half of SSpersistence. Players bank reputation by playing jobs, and the
// antagonist raffle (game_mode/antag_pick) lets them spend some of it as extra tickets. The bank is saved at round
// end; what a player gained is lost if they were AFK, dying or dead when the roundstart logout report ran.
import fs from "node:fs";
import path from "node:path";
import { DATA } from "../config";
import { log, LogCategory } from "../log";
import { gameOptions } from "./gamemodes/game_options";
import { world } from "../engine/world";

/** FILE_ANTAG_REP */
const FILE_ANTAG_REP = path.join(DATA, "runtime/AntagReputation.json");

/** SSpersistence.antag_rep: each userkey's banked reputation */
export const antagRep = new Map<string, number>();
/** SSpersistence.antag_rep_change: this round's changes, committed at round end */
export const antagRepChange = new Map<string, number>();

/** LoadAntagReputation() */
export function loadAntagReputation(): void {
  let json: string;
  try {
    json = fs.readFileSync(FILE_ANTAG_REP, "utf8");
  } catch {
    return;
  }
  try {
    antagRep.clear();
    for (const [userkey, rep] of Object.entries(JSON.parse(json) as Record<string, number>)) antagRep.set(userkey, Number(rep) || 0);
  } catch {
    log(LogCategory.Game, "Failed to load antag reputation. File likely corrupt.");
  }
}

/** CollectAntagReputation(): adds the round's changes to the bank, between 0 and ANTAG_REP_MAXIMUM, and saves it */
export function collectAntagReputation(): void {
  const maximum = gameOptions.antagRepMaximum;
  for (const [userkey, change] of antagRepChange) antagRep.set(userkey, Math.max(0, Math.min((antagRep.get(userkey) ?? 0) + change, maximum)));
  antagRepChange.clear();
  fs.mkdirSync(path.dirname(FILE_ANTAG_REP), { recursive: true });
  fs.writeFileSync(FILE_ANTAG_REP, JSON.stringify(Object.fromEntries(antagRep)));
}

// SSpersistence.CollectData()
world.events.on("collectData", () => {
  if (gameOptions.useAntagRep) collectAntagReputation();
});

/** antag_rep_change[userkey] += amount */
export function addAntagRepChange(userkey: string, amount: number): void {
  antagRepChange.set(userkey, (antagRepChange.get(userkey) ?? 0) + amount);
}
