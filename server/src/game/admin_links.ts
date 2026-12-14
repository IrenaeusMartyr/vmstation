// The admin links after a name (__DEFINES/admin.dm's ADMIN_FULLMONTY and ADMIN_LOOKUPFLW) and pray.dm's messages from a
// communications console to the admins: CentCom, the Syndicate and the nuke code request
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { ChatType } from "@vmstation/shared";
import { areaCoord, keyName } from "./investigate";

/** MAX_MESSAGE_LEN */
const MAX_MESSAGE_LEN = 1024;

/** A link to the admin panel's action on a mob */
const adminLink = (M: Mob, act: string, label: string) => `(<a href='#' data-action='ui' data-ui='admin' data-act='${act}' data-id='${M.id}'>${label}</a>)`;

/** ADMIN_FULLMONTY(): the admin links after a name: player panel, view variables and follow */
export function adminFullMonty(M: Mob): string {
  return `${escapeHtml(keyName(M))} ${adminLink(M, "pp", "PP")} ${adminLink(M, "vv", "VV")} ${adminLink(M, "follow", "FLW")}`;
}

/** ADMIN_FULLMONTY_NONAME(): the player panel, view variables, subtle message, follow, traitor panel, individual logs,
 *  smite and spawn cookie links */
export function adminFullMontyNoname(M: Mob): string {
  const l = (args: Record<string, unknown>, label: string) => `(<a href='#' data-action='ui' data-ui='holder' data-act='topic' data-p='${escapeHtml(JSON.stringify(args))}'>${label}</a>)`;
  const vv = `(<a href='#' data-action='ui' data-ui='vv' data-act='topic' data-p='${escapeHtml(JSON.stringify({ Vars: M.id }))}'>VV</a>)`;
  return `${l({ adminplayeropts: M.id }, "PP")} ${vv} ${l({ subtlemessage: M.id }, "SM")} ${l({ adminplayerobservefollow: M.id }, "FLW")} ${l({ traitor: M.id }, "TP")} ${l({ individuallog: M.id }, "LOGS")} ${l({ adminsmite: M.id }, "SMITE")}`;
}

/** ADMIN_LOOKUPFLW(): the name with a follow link */
export function adminLookupFlw(M: Mob): string {
  return `${escapeHtml(keyName(M))} ${adminLink(M, "follow", "FLW")}`;
}

/** ADMIN_JMP(): a link that jumps the admin to its coordinates */
export function adminJmp(A: Atom): string {
  return `(<a href='#' data-action='ui' data-ui='admin' data-act='jumpcoord' data-x='${A.x}' data-y='${A.y}' data-z='${A.z}'>JMP</a>)`;
}

/** ADMIN_VERBOSEJMP(): the area and coordinates, and the jump link */
export function adminVerboseJmp(A: Atom | null | undefined): string {
  return A ? `${areaCoord(A)} ${adminJmp(A)}` : "nonexistent location";
}

/** The admins' copy of a message sent from a communications console; every console's cooldown starts over */
function commandMessage(text: string, header: string, Sender: Mob) {
  const msg = escapeHtml(text).slice(0, MAX_MESSAGE_LEN - 1);
  for (const A of world.players) if (A.isAdmin()) A.toChat(`<span class='adminnotice'><b>${header}${adminFullMonty(Sender)} ${headerLinks(Sender, header)}:</b> ${msg}</span>`, ChatType.Admin);
  world.events.emit("overrideCommsCooldown");
}
/** ADMIN_CENTCOM_REPLY, ADMIN_SYNDICATE_REPLY and ADMIN_SET_SD_CODE */
function headerLinks(Sender: Mob, header: string): string {
  if (header.includes("SYNDICATE")) return adminLink(Sender, "syndicatereply", "RPLY");
  const reply = adminLink(Sender, "centcomreply", "RPLY");
  if (!header.includes("NUKE CODE REQUEST")) return reply;
  return `${reply} (<a href='#' data-action='ui' data-ui='admin' data-act='set_selfdestruct_code'>SETCODE</a>)`;
}

/** CentCom_announce() */
export function centcomAnnounce(text: string, Sender: Mob) {
  commandMessage(text, "<font color=orange>CENTCOM:</font>", Sender);
}

/** Syndicate_announce() */
export function syndicateAnnounce(text: string, Sender: Mob) {
  commandMessage(text, "<font color=crimson>SYNDICATE:</font>", Sender);
}

/** Nuke_request() */
export function nukeRequest(text: string, Sender: Mob) {
  commandMessage(text, "<font color=orange>NUKE CODE REQUEST:</font>", Sender);
}
