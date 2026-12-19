// datums/helper_datums/getrev.dm: Show Server Revision, the commit the server runs and the round's informational settings.
import { execFileSync } from "node:child_process";
import { ROOT, settings } from "../config";
import { escapeHtml } from "../engine/atom";
import { addVerb } from "./verbs";
import { SSticker } from "./ticker";
import { gameOptions } from "./gamemodes/game_options";
import { gameModesForPopulation, modeTags } from "./gamemodes/game_mode";

/** The commit the server was started from, "" outside a git checkout */
const commit = ((): string => {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
})();

const flag = (on: boolean) => (on ? "1" : "0");

/** Each mode's share of the weights, as a percentage to one decimal */
function oddsLines(weights: [string, number][]): string[] {
  const sum = weights.reduce((total, [, weight]) => total + weight, 0);
  return weights.filter(([, weight]) => weight > 0).map(([tag, weight]) => `${escapeHtml(tag)} ${Math.round((weight / sum) * 1000) / 10}%`);
}

/** showrevinfo() */
export function revisionInfo(): string {
  const modes = modeTags().length;
  const lines = [""];
  if (SSticker.roundId) lines.push(`<b>Round ID:</b> ${SSticker.roundId}`);
  lines.push(commit ? `Local commit: ${commit}` : "No commit information");
  lines.push("<br><b>Current Informational Settings:</b>");
  lines.push(`Protect Authority Roles From Traitor: ${flag(gameOptions.protectRolesFromAntagonist)}`);
  lines.push(`Protect Assistant Role From Traitor: ${flag(gameOptions.protectAssistantFromAntagonist)}`);
  lines.push(`Enforce Human Authority: ${flag(settings.game.enforceHumanAuthority)}`);
  lines.push(`Allow Latejoin Antagonists: ${flag(gameOptions.allowLatejoinAntagonists)}`);
  lines.push(`Enforce Continuous Rounds: ${gameOptions.continuous.size} of ${modes} roundtypes`);
  lines.push(`Allow Midround Antagonists: ${gameOptions.midroundAntag.size} of ${modes} roundtypes`);
  if (gameOptions.showGameTypeOdds) {
    const all = [...gameOptions.probabilities];
    if (SSticker.phase === "playing") {
      const possible = gameModesForPopulation(SSticker.totalPlayersReady);
      const current = all.filter(([tag]) => possible.has(tag));
      if (current.length < all.length) lines.push("<b>Game Mode Odds for current round:</b>", ...oddsLines(current));
    }
    lines.push("<b>All Game Mode Odds:</b>", ...oddsLines(all));
  }
  return lines.join("<br>");
}

addVerb({ name: "showrevinfo", label: "Show Server Revision", category: "OOC", run: (p) => p.toChat(revisionInfo()) });
