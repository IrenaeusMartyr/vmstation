// Who and Adminwho, from code/modules/client/verbs/who.dm: who is on, as much of it as the one asking may know
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import { Stat, type Mob } from "../engine/mob";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { R_ADMIN } from "../admin/rights";
import { adminQue } from "./admin_links";
import { chatOutputOf } from "./chat_output";
import { keyName } from "./investigate";
import { Observer } from "./mobs/observer";
import { AI, Silicon } from "./mobs/silicon";
import { addVerb } from "./verb_registry";

const GRAY = (text: string) => `<font color='darkgray'><b>${text}</b></font>`;

/** is_special_character(): an antagonist. A cyborg never is, and an AI only with a law zero of its own */
function isSpecialCharacter(M: Mob): boolean {
  if (M instanceof AI) return !!M.laws?.zeroth && !!M.mind?.specialRole;
  return !(M instanceof Silicon) && !!M.mind?.isAntag();
}

/** " (as fakekey)", for the admins who can tell */
const stealthed = (C: Player) => (C.rank && C.fakekey ? ` <i>(as ${e(C.fakekey)})</i>` : "");
const ping = (C: Player) => ` (${Math.round(chatOutputOf(C).avgPing)}ms)`;

/** What an admin ghost reads of someone: the character, its state, and whether it is an antagonist */
function advancedEntry(C: Player): string {
  const M = C.mob;
  let entry = "";
  if (C.inLobby || !M) entry += ` - ${GRAY("In Lobby")}`;
  else {
    entry += ` - Playing as ${e(M.realName || M.name)}`;
    if (M.stat === Stat.Dead) entry += M instanceof Observer && M.startedAsObserver ? " - <font color='gray'>Observing</font>" : " - <b>DEAD</b>";
    else if (M.stat === Stat.Unconscious) entry += ` - ${GRAY("Unconscious")}`;
    if (isSpecialCharacter(M)) entry += " - <b><font color='red'>Antagonist</font></b>";
  }
  return M ? `${entry} ${adminQue(M)}` : entry;
}

function who(p: Player) {
  const clients = [...world.players].filter((C) => C.connected);
  let lines: string[];
  if (!p.rank) lines = clients.map((C) => e((C.rank && C.fakekey) || C.key) + ping(C));
  else {
    // An admin who is a ghost, or only has the admin panel open, reads everybody's character and state
    const advanced = p.checkRights(R_ADMIN) && (p.inPanel || p.mob instanceof Observer);
    if (advanced && p.mob instanceof Observer && !p.mob.startedAsObserver) log(LogCategory.Admin, `${keyName(p.mob)} checked advanced who in-round`);
    lines = clients.map((C) => e(C.key) + stealthed(C) + (advanced ? advancedEntry(C) : "") + ping(C));
  }
  p.toChat(`<b>Current Players:</b><br>${lines.sort((a, b) => a.localeCompare(b)).join("<br>")}<br><b>Total Players: ${lines.length}</b>`);
}

function whereabouts(C: Player): string {
  if (C.inPanel) return "In panel";
  if (C.inLobby || !C.mob) return "Lobby";
  return C.mob instanceof Observer ? "Observing" : "Playing";
}

/** Whoever has given up their powers with Deadmin has no rank here, and isn't listed to anyone */
function adminwho(p: Player) {
  const inGame = new Set([...world.players].filter((C) => C.connected).map((C) => C.userkey));
  const admins = world.clients().filter((C) => C.connected && C.rank && !(C.inPanel && inGame.has(C.userkey)));
  const lines = p.rank
    ? admins.map((C) => `${e(C.key)} is a ${e(C.rank!)}${stealthed(C)} - ${whereabouts(C)}${C.isAfk() ? " (AFK)" : ""}`)
    : admins.filter((C) => !C.isAfk() && !C.fakekey).map((C) => `${e(C.key)} is a ${e(C.rank!)}`);
  p.toChat(`<b>Current Admins:</b><br>${lines.join("<br>")}`);
}

addVerb({ name: "who", label: "Who", category: "OOC", run: who });
addVerb({ name: "adminwho", label: "Adminwho", category: "Admin", run: adminwho });
