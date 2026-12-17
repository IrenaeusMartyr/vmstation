// Suspected alternate accounts. The admins are told which accounts a player seems to have and why; everybody else only
// that there is a suspicion, and only when the same browser signed in with both (an address is shared by a household)
import { settings } from "../config";
import { db } from "../database/db";
import { escapeHtml } from "../engine/atom";
import { world } from "../engine/world";
import { messageAdmins } from "../game/announce";
import { prompts } from "../game/input";
import type { Player } from "../net/player";

/** What was reported already since the server started: coming back after a dropped connection isn't news */
const reported = new Set<string>();

/** `seen`: the accounts this browser has signed in with, from its signed cookie */
export async function reportAltAccounts(p: Player, seen: readonly string[]): Promise<void> {
  const sameBrowser = [...new Set(seen)].filter((k) => k !== p.userkey);
  const sameAddress = (await db.relatedAccountsIp(p.userkey, p.ip)).filter((k) => !sameBrowser.includes(k));
  if (!sameBrowser.length && !sameAddress.length) return;
  const news = [p.userkey, ...sameBrowser.toSorted(), ...sameAddress.toSorted()].join(" ");
  // "You have logged in already with another key this round"
  if (world.clients().some((c) => c !== p && sameBrowser.includes(c.userkey))) {
    void prompts.alert(p, "You have logged in already with another key this round, please log out of this one NOW or risk being banned!", "", ["Ok"]);
  }
  if (reported.has(news)) return;
  reported.add(news);
  const why = [
    sameBrowser.length ? `signed in from the same browser as ${sameBrowser.join(", ")}` : "",
    sameAddress.length ? `connected from the same address as ${sameAddress.join(", ")}` : "",
  ].filter(Boolean);
  messageAdmins(`Suspected alt account: ${p.userkey} has ${why.join(", and ")}.`);
  if (!sameBrowser.length || !settings.auth.announceAlts || p.rank || p.holdRank) return;
  world.broadcast(`<span class='notice'>${escapeHtml(p.key)} is suspected to be somebody's alternate account.</span>`);
}
