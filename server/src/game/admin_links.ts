// The admin links after a name (__DEFINES/admin.dm's ADMIN_FULLMONTY and ADMIN_LOOKUPFLW) and pray.dm's messages from a
// communications console to the admins: CentCom, the Syndicate and the nuke code request
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { ChatType } from "@vmstation/shared";
import { areaCoord, keyName } from "./investigate";
import { hrefToken } from "../admin/holder";

/** MAX_MESSAGE_LEN */
const MAX_MESSAGE_LEN = 1024;

/** A link to the admin panel's action on a mob */
const adminLink = (M: Mob, act: string, label: string) => `(<a href='#' data-action='ui' data-ui='admin' data-act='${act}' data-id='${M.id}'>${label}</a>)`;

/** A holder Topic link */
const holderLink = (args: Record<string, unknown>, label: string) => `(<a href='#' data-action='ui' data-ui='holder' data-act='topic' data-p='${escapeHtml(JSON.stringify(hrefToken(args)))}'>${label}</a>)`;

/** ADMIN_FULLMONTY(): the name, then every admin link */
export function adminFullMonty(M: Mob): string {
  return `${escapeHtml(keyName(M))} ${adminFullMontyNoname(M)}`;
}

/** ADMIN_FULLMONTY_NONAME(): more info, the player panel, view variables, subtle message, follow, traitor panel,
 *  individual logs and smite links */
export function adminFullMontyNoname(M: Mob): string {
  const vv = `(<a href='#' data-action='ui' data-ui='vv' data-act='topic' data-p='${escapeHtml(JSON.stringify(hrefToken({ Vars: M.id })))}'>VV</a>)`;
  return `${holderLink({ adminmoreinfo: M.id }, "?")} ${holderLink({ adminplayeropts: M.id }, "PP")} ${vv} ${holderLink({ subtlemessage: M.id }, "SM")} ${adminFlw(M)} ${holderLink({ traitor: M.id }, "TP")} ${holderLink({ individuallog: M.id }, "LOGS")} ${holderLink({ adminsmite: M.id }, "SMITE")}`;
}

/** ADMIN_QUE(): more info */
export function adminQue(M: Mob): string {
  return holderLink({ adminmoreinfo: M.id }, "?");
}

/** ADMIN_SC(): spawn a cookie */
export function adminSc(M: Mob): string {
  return holderLink({ adminspawncookie: M.id }, "SC");
}

/** ADMIN_FLW(): orbit it */
export function adminFlw(A: Atom): string {
  return holderLink({ adminplayerobservefollow: A.id }, "FLW");
}

/** ADMIN_LOOKUPFLW(): the name with the more info and follow links */
export function adminLookupFlw(M: Mob): string {
  return `${escapeHtml(keyName(M))}${holderLink({ adminmoreinfo: M.id }, "?")} ${holderLink({ adminplayerobservefollow: M.id }, "FLW")}`;
}

/** ADMIN_JMP(): a link that jumps the admin to its coordinates */
export function adminJmp(A: Atom): string {
  return `(<a href='#' data-action='ui' data-ui='admin' data-act='jumpcoord' data-x='${A.x}' data-y='${A.y}' data-z='${A.z}'>JMP</a>)`;
}

/** ADMIN_VERBOSEJMP(): the area and coordinates, and the jump link */
export function adminVerboseJmp(A: Atom | null | undefined): string {
  return A ? `${areaCoord(A)} ${adminJmp(A)}` : "nonexistent location";
}

/** ADMIN_RETRIEVE_BOH_ITEMS() */
export function adminRetrieveBohItems(tear: Atom): string {
  return holderLink({ retrieveboh: tear.id }, "RETRIEVE CONSUMED ITEMS");
}

/** The admins' copy of a message sent from a communications console; every console's cooldown starts over */
function commandMessage(text: string, header: string, Sender: Mob) {
  const msg = escapeHtml(text).slice(0, MAX_MESSAGE_LEN - 1);
  for (const A of world.clients()) if (A.isAdmin()) A.toChat(`<span class='adminnotice'><b>${header}${adminFullMonty(Sender)} ${headerLinks(Sender, header)}:</b> ${msg}</span>`, ChatType.Admin);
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
