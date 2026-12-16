// Asking ghosts (or a group of players) whether they want to be something (__HELPERS/game.dm): a question on each
// one's screen, and whoever said yes in time and is still there when the poll ends
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Player } from "../net/player";
import type { GameMode } from "./gamemodes/game_mode";
import { prompts } from "./input";
import { POLL_IGNORE, Observer } from "./mobs/observer";
import { displayTimeText } from "./util";

/** is_banned_from(userkey, list(role, ROLE_SYNDICATE)) */
export function isBannedFrom(p: Player, role: string): boolean {
  return p.isRoleBanned(role) || p.isRoleBanned("Syndicate");
}

interface PollOptions {
  /** gametypeCheck: those too new to be this game mode's antagonist aren't asked */
  gametypeCheck?: GameMode | null;
  /** be_special_flag: only those who opted into this role are asked */
  beSpecialFlag?: string | null;
  seconds?: number;
  /** ignore_category: those ignoring it this round (GLOB.poll_ignore) aren't asked, and the question offers to */
  ignoreCategory?: string | null;
  flashwindow?: boolean;
}

/** pollGhostCandidates() */
export function pollGhostCandidates(question: string, jobbanType: string | null, options: PollOptions = {}): Promise<Player[]> {
  return pollCandidates(question, jobbanType, options, [...world.players].filter((p) => p.mob instanceof Observer));
}

/** pollCandidates(): whoever of the group answered yes in time, wasn't banned from the role and is still in the same mob */
export async function pollCandidates(question: string, jobbanType: string | null, options: PollOptions, group: Player[]): Promise<Player[]> {
  const { gametypeCheck = null, beSpecialFlag = null, seconds = 30, ignoreCategory = null, flashwindow = true } = options;
  const result = new Set<Player>();
  const asked = new Map<Player, Player["mob"]>();
  // Tests don't wait half a minute
  const duration = seconds * (process.env.VMSTATION_ENV === "testing" ? 10 : 1000);
  const ends = Date.now() + duration;
  for (const p of group) {
    if (!p.mob) continue;
    if (ignoreCategory && POLL_IGNORE.get(ignoreCategory)?.has(p.userkey)) continue;
    if (beSpecialFlag && !p.prefs?.beSpecial?.includes(beSpecialFlag)) continue;
    if (gametypeCheck && !gametypeCheck.ageCheck(p)) continue;
    if (jobbanType && isBannedFrom(p, jobbanType)) continue;
    asked.set(p, p.mob);
    void showCandidatePollWindow(p, seconds, duration, ends, question, result, ignoreCategory, flashwindow);
  }
  await new Promise((resolve) => setTimeout(resolve, duration));
  // Those who logged off or got another body during the wait are out
  return [...result].filter((p) => p.connected && p.mob === asked.get(p));
}

/** showCandidatePollWindow() */
async function showCandidatePollWindow(p: Player, seconds: number, duration: number, ends: number, question: string, candidates: Set<Player>, ignoreCategory: string | null, flashwindow: boolean): Promise<void> {
  // Alerting them to their consideration
  p.sendSound({ file: "sound/misc/notice2", volume: 100 });
  if (flashwindow) p.windowFlash();
  const buttons = ignoreCategory ? ["Yes", "No", "Never for this round"] : ["Yes", "No"];
  switch (await prompts.askuser(p, escapeHtml(question), `Please answer in ${displayTimeText(seconds * 10)}!`, buttons, duration)) {
    case "Yes":
      p.toChat("<span class='notice'>Choice registered: Yes.</span>");
      if (ends <= Date.now()) {
        p.toChat("<span class='danger'>Sorry, you answered too late to be considered!</span>");
        p.sendSound({ file: "sound/machines/buzz-sigh", volume: 100 });
      } else candidates.add(p);
      break;
    case "No":
      p.toChat("<span class='danger'>Choice registered: No.</span>");
      break;
    case "Never for this round":
      POLL_IGNORE.get(ignoreCategory!)?.add(p.userkey);
      p.toChat("<span class='danger'>Choice registered: Never for this round.</span>");
      break;
  }
}
