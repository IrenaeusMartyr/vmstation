// adminhelp.dm and adminpm.dm: tickets. A ticket opens when a player adminhelps or an admin PMs them, keeps a log of
// every interaction, and is closed, resolved, rejected or marked as an IC issue from the links beside it; the
// ticket manager lists them by state in the Tickets stat panel. Admin PMs go between an admin and a player (or two
// admins), with the keyword lookup that links the names mentioned in a message
import { escapeHtml as e } from "../engine/atom";
import { Mob } from "../engine/mob";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { ChatType, type StatTab } from "@vmstation/shared";
import { Mute, handleSpamPrevention, sayState } from "../game/speech";
import { emojiParse } from "../game/emoji";
import { prompts } from "../game/input";
import { addVerb, clientStatTabs } from "../game/verbs";
import { registerUI } from "../game/ui";
import { messageAdminsHtml } from "../game/announce";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { displayTimeText, sanitize } from "../game/util";
import { adminFullMontyNoname } from "../game/admin_links";
import { holderTopicHandlers } from "./topic";
import { findStealthKey } from "./admin_verbs";
import { R_ADMIN, R_BAN, R_DEBUG, R_SERVER } from "./rights";
import { TimerFlag, deltimer, globalProc } from "../engine/datum";
import { hrefToken } from "./holder";

/** MAX_MESSAGE_LEN */
const MAX_MESSAGE_LEN = 1024;
/** The ahelp verb comes back this long after a ticket is opened (2 minutes) */
const ADMINHELP_COOLDOWN = 120000;
const FOURSPACES = "&nbsp;&nbsp;&nbsp;&nbsp;";

export const enum AhelpState {
  Active = 1,
  Closed = 2,
  Resolved = 3,
}

/** GLOB.directory[userkey]: an admin in the game and in the web admin panel at once is reached where they were last active */
const playerOf = (userkey: string) =>
  world.clients().filter((c) => c.userkey === userkey).sort((a, b) => Number(b.connected) - Number(a.connected) || b.lastInput - a.lastInput)[0] ?? null;
const admins = () => world.clients().filter((c) => !!c.rank);
const adminLogPrivate = (text: string) => log(LogCategory.AdminPrivate, text);
/** `?_src_=holder;ahelp=ref;ahelp_action=x` */
const holderLink = (args: Record<string, unknown>, text: string) => `<A href='#' data-action='ui' data-ui='holder' data-act='topic' data-p='${e(JSON.stringify(hrefToken(args)))}'>${text}</A>`;

/** key_name(): the key (or Administrator for a stealthed admin when the name is left out), linked to a PM if asked */
export function keyNameOf(whom: Player | Mob | string | null | undefined, includeLink: unknown = null, includeName = true): string {
  if (!whom) return "*null*";
  let C: Player | null = null;
  let M: Mob | null = null;
  let key: string | null;
  let userkey: string | null;
  if (typeof whom === "string") {
    key = whom;
    userkey = whom.toLowerCase().replace(/[^a-z0-9@]/g, "");
    C = playerOf(userkey);
    M = C?.mob ?? null;
  } else if (whom instanceof Mob) {
    M = whom;
    C = M.client;
    key = userkey = M.userkey ?? C?.userkey ?? null;
  } else {
    C = whom;
    M = C.mob;
    key = C.key;
    userkey = C.userkey;
  }
  let out = "";
  if (!userkey) includeLink = false;
  if (key) {
    if (C && C.rank && C.fakekey && !includeName) {
      if (includeLink) out += `<a href='#' data-action='ui' data-ui='client' data-act='topic' data-p='${e(JSON.stringify({ priv_msg: findStealthKeyOf(C) }))}'>`;
      out += "Administrator";
    } else {
      if (includeLink) out += `<a href='#' data-action='ui' data-ui='client' data-act='topic' data-p='${e(JSON.stringify({ priv_msg: userkey }))}'>`;
      out += e(key);
    }
    if (!C) out += "[DC]";
    if (includeLink) out += "</a>";
  } else out += "*no key*";
  if (includeName) {
    if (M) {
      if (M.realName) out += `/(${e(M.realName)})`;
      else if (M.name) out += `/(${e(M.name)})`;
    }
  }
  return out;
}
/** key_name_admin() */
const keyNameAdmin = (whom: Player | Mob | string | null | undefined, includeName = true) => keyNameOf(whom, true, includeName);
const plainKeyName = (whom: Player | Mob | string | null | undefined) => keyNameOf(whom).replace(/<[^>]*>/g, "");

/** findStealthKey(): an admin's "@number" */
const findStealthKeyOf = (C: Player) => findStealthKey(C) ?? C.userkey;

/** time_stamp() */
const timeStamp = () => new Date().toTimeString().slice(0, 8);
/** gameTimestamp(): the round time of a world.time */
const gameTimestamp = (wtime: number) => {
  const s = Math.floor(wtime / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
};

// ---- the tickets ----

/** /datum/admin_help */
export class AdminHelp {
  private static ticketCounter = 0;
  id: number;
  name: string;
  state = AhelpState.Active;
  openedAt: number;
  closedAt: number | null = null;
  /** semi-misnomer, it's the person who ahelped/was bwoinked */
  initiator: Player | null;
  initiatorUserkey: string;
  initiatorKeyName: string;
  heardByNoAdmins = false;
  /** use addInteraction() or, preferably, adminTicketLog() */
  interactions: string[] = [];

  /** New(): msg is the title, usually the ahelp text; isBwoink when an admin PM started it */
  constructor(msg: string, C: Player, isBwoink: boolean, usr: Player | null) {
    msg = sanitize(msg.slice(0, MAX_MESSAGE_LEN));
    this.id = ++AdminHelp.ticketCounter;
    this.openedAt = world.time;
    this.name = msg;
    this.initiator = C;
    this.initiatorUserkey = C.userkey;
    this.initiatorKeyName = keyNameOf(C, false, true);
    if (C.currentTicket) {
      // This is a bug
      C.currentTicket.addInteraction("Ticket erroneously left open by code", null);
      C.currentTicket.close(null);
    }
    C.currentTicket = this;
    this.timeoutVerb();
    if (isBwoink) {
      this.addInteraction(`<font color='blue'>${keyNameAdmin(usr)} PM'd ${this.linkedReplyName()}</font>`, usr);
      messageAdminsHtml(`<font color='blue'>Ticket ${this.ticketHref(`#${this.id}`)} created</font>`);
    } else {
      this.messageNoRecipient(msg);
      // tell us how many were on
      const adminNumberPresent = adminCounts(R_BAN).present.length;
      adminLogPrivate(`Ticket #${this.id}: ${plainKeyName(C)}: ${this.name} - heard by ${adminNumberPresent} non-AFK admins who have +BAN.`);
      if (adminNumberPresent <= 0) {
        C.toChat("<span class='notice'>No active admins are online.</span>");
        this.heardByNoAdmins = true;
      }
    }
    ahelpTickets.active.push(this);
  }

  addInteraction(formattedMessage: string, usr: Player | null) {
    if (this.heardByNoAdmins && usr && usr.userkey !== this.initiatorUserkey) this.heardByNoAdmins = false;
    this.interactions.push(`${timeStamp()}: ${formattedMessage}`);
  }

  /** Removes the ahelp verb and returns it after 2 minutes */
  timeoutVerb() {
    const C = this.initiator;
    if (!C) return;
    C.adminhelpBlocked = true;
    deltimer(C.adminhelpTimer);
    C.adminhelpTimer = globalProc.addTimer(() => giveAdminhelpVerb(C), ADMINHELP_COOLDOWN, TimerFlag.Stoppable);
  }

  private fullMonty() {
    let out = this.initiator?.mob ? adminFullMontyNoname(this.initiator.mob) : "";
    if (this.state === AhelpState.Active) out += this.closureLinks();
    return out;
  }

  private closureLinks() {
    const a = (action: string, text: string) => ` (${holderLink({ ahelp: this.id, ahelp_action: action }, text)})`;
    return a("reject", "REJT") + a("icissue", "IC") + a("close", "CLOSE") + a("resolve", "RSLVE");
  }

  private linkedReplyName() {
    return holderLink({ ahelp: this.id, ahelp_action: "reply" }, this.initiatorKeyName);
  }

  ticketHref(msg: string, action = "ticket") {
    return holderLink({ ahelp: this.id, ahelp_action: action }, msg);
  }

  /** message from the initiator without a target, all admins will see this */
  messageNoRecipient(msg: string) {
    const adminMsg = `<span class='adminnotice'><span class='adminhelp'>Ticket ${this.ticketHref(`#${this.id}`)}</span><b>: ${this.linkedReplyName()} ${this.fullMonty()}:</b> <span class='linkify'>${keywordsLookup(msg)}</span></span>`;
    this.addInteraction(`<font color='red'>${this.linkedReplyName()}: ${msg}</font>`, this.initiator);
    adminLogPrivate(`Ticket #${this.id}: ${plainKeyName(this.initiator ?? this.initiatorUserkey)}: ${msg}`);
    // send this msg to all admins
    for (const X of admins()) {
      if (X.prefs.soundAdminhelp) X.sendSound({ file: "sound/effects/adminhelp", volume: 100, channel: "admin" });
      X.windowFlash(true);
      X.toChat(adminMsg, ChatType.AdminHelp);
    }
    // show it to the person adminhelping too
    this.initiator?.toChat(`<span class='adminnotice'>PM to-<b>Admins</b>: <span class='linkify'>${msg}</span></span>`, ChatType.AdminPm);
  }

  /** Reopen a closed ticket */
  reopen(usr: Player) {
    if (this.state === AhelpState.Active) return usr.toChat("<span class='warning'>This ticket is already open.</span>");
    if (ahelpTickets.userkey2ActiveTicket(this.initiatorUserkey)) return usr.toChat("<span class='warning'>This user already has an active ticket, cannot reopen this one.</span>");
    ahelpTickets.active.push(this);
    ahelpTickets.closed = ahelpTickets.closed.filter((t) => t !== this);
    ahelpTickets.resolved = ahelpTickets.resolved.filter((t) => t !== this);
    if (this.state === AhelpState.Closed) SSblackbox.recordFeedback(FeedbackType.Tally, "ahelp_stats", -1, "closed");
    else if (this.state === AhelpState.Resolved) SSblackbox.recordFeedback(FeedbackType.Tally, "ahelp_stats", -1, "resolved");
    this.state = AhelpState.Active;
    this.closedAt = null;
    if (this.initiator) this.initiator.currentTicket = this;
    this.addInteraction(`<font color='purple'>Reopened by ${keyNameAdmin(usr)}</font>`, usr);
    const msg = `<span class='adminhelp'>Ticket ${this.ticketHref(`#${this.id}`)} reopened by ${keyNameAdmin(usr)}.</span>`;
    messageAdminsHtml(msg);
    adminLogPrivate(msg);
    SSblackbox.recordFeedback(FeedbackType.Tally, "ahelp_stats", 1, "reopened");
    // can only be done from here, so refresh it
    this.ticketPanel(usr);
  }

  private removeActive() {
    if (this.state !== AhelpState.Active) return;
    this.closedAt = world.time;
    ahelpTickets.active = ahelpTickets.active.filter((t) => t !== this);
    if (this.initiator?.currentTicket === this) this.initiator.currentTicket = null;
  }

  /** Mark open ticket as closed/meme */
  close(usr: Player | null, keyName = keyNameAdmin(usr), silent = false) {
    if (this.state !== AhelpState.Active) return;
    this.removeActive();
    this.state = AhelpState.Closed;
    ahelpTickets.listInsert(this);
    this.addInteraction(`<font color='red'>Closed by ${keyName}.</font>`, usr);
    if (!silent) {
      SSblackbox.recordFeedback(FeedbackType.Tally, "ahelp_stats", 1, "closed");
      const msg = `Ticket ${this.ticketHref(`#${this.id}`)} closed by ${keyName}.`;
      messageAdminsHtml(msg);
      adminLogPrivate(msg);
    }
  }

  /** Mark open ticket as resolved/legitimate, returns ahelp verb */
  resolve(usr: Player | null = null, keyName = keyNameAdmin(usr), silent = false) {
    if (this.state !== AhelpState.Active) return;
    this.removeActive();
    this.state = AhelpState.Resolved;
    ahelpTickets.listInsert(this);
    const C = this.initiator;
    if (C) globalProc.addTimer(() => giveAdminhelpVerb(C), 5000);
    this.addInteraction(`<font color='green'>Resolved by ${keyName}.</font>`, usr);
    C?.toChat("<span class='adminhelp'>Your ticket has been resolved by an admin. The Adminhelp verb will be returned to you shortly.</span>");
    if (!silent) {
      SSblackbox.recordFeedback(FeedbackType.Tally, "ahelp_stats", 1, "resolved");
      const msg = `Ticket ${this.ticketHref(`#${this.id}`)} resolved by ${keyName}`;
      messageAdminsHtml(msg);
      adminLogPrivate(msg);
    }
  }

  /** Close and return ahelp verb, use if ticket is incoherent */
  reject(usr: Player | null, keyName = keyNameAdmin(usr)) {
    if (this.state !== AhelpState.Active) return;
    const C = this.initiator;
    if (C) {
      giveAdminhelpVerb(C);
      C.sendSound({ file: "sound/effects/adminhelp", volume: 100, channel: "admin" });
      C.toChat("<font color='red' size='4'><b>- AdminHelp Rejected! -</b></font>");
      C.toChat("<font color='red'><b>Your admin help was rejected.</b> The adminhelp verb has been returned to you so that you may try again.</font>");
      C.toChat("Please try to be calm, clear, and descriptive in admin helps, do not assume the admin has seen any related events, and clearly state the names of anybody you are reporting.");
    }
    SSblackbox.recordFeedback(FeedbackType.Tally, "ahelp_stats", 1, "rejected");
    const msg = `Ticket ${this.ticketHref(`#${this.id}`)} rejected by ${keyName}`;
    messageAdminsHtml(msg);
    adminLogPrivate(msg);
    this.addInteraction(`Rejected by ${keyName}.`, usr);
    this.close(usr, keyNameAdmin(usr), true);
  }

  /** Resolve ticket with IC Issue message */
  icIssue(usr: Player | null, keyName = keyNameAdmin(usr)) {
    if (this.state !== AhelpState.Active) return;
    let msg = "<font color='red' size='4'><b>- AdminHelp marked as IC issue! -</b></font><br>";
    msg += "<font color='red'>Your issue has been determined by an administrator to be an in character issue and does NOT require administrator intervention at this time. For further resolution you should pursue options that are in character.</font>";
    this.initiator?.toChat(msg);
    SSblackbox.recordFeedback(FeedbackType.Tally, "ahelp_stats", 1, "IC");
    msg = `Ticket ${this.ticketHref(`#${this.id}`)} marked as IC by ${keyName}`;
    messageAdminsHtml(msg);
    adminLogPrivate(msg);
    this.addInteraction(`Marked as IC issue by ${keyName}`, usr);
    this.resolve(usr, keyNameAdmin(usr), true);
  }

  /** Show the ticket panel */
  ticketPanel(usr: Player) {
    let dat = `<html><head><title>Ticket #${this.id}</title></head>`;
    dat += `<h4>Admin Help Ticket #${this.id}: ${this.linkedReplyName()}</h4>`;
    dat += "<b>State: ";
    switch (this.state) {
      case AhelpState.Active:
        dat += "<font color='red'>OPEN</font>";
        break;
      case AhelpState.Resolved:
        dat += "<font color='green'>RESOLVED</font>";
        break;
      case AhelpState.Closed:
        dat += "CLOSED";
        break;
      default:
        dat += "UNKNOWN";
    }
    dat += `</b>${FOURSPACES}${this.ticketHref("Refresh")}${FOURSPACES}${this.ticketHref("Re-Title", "retitle")}`;
    if (this.state !== AhelpState.Active) dat += `${FOURSPACES}${this.ticketHref("Reopen", "reopen")}`;
    dat += `<br><br>Opened at: ${gameTimestamp(this.openedAt)} (Approx ${displayTimeText(world.time - this.openedAt)} ago)`;
    if (this.closedAt) dat += `<br>Closed at: ${gameTimestamp(this.closedAt)} (Approx ${displayTimeText(world.time - this.closedAt)} ago)`;
    dat += "<br><br>";
    if (this.initiator) dat += `<b>Actions:</b> ${this.fullMonty()}<br>`;
    else dat += `<b>DISCONNECTED</b>${FOURSPACES}${this.closureLinks()}<br>`;
    dat += "<br><b>Log:</b><br><br>";
    for (const I of this.interactions) dat += `${I}<br>`;
    usr.openWindow({ id: `holder:ahelp${this.id}`, kind: "browse", title: `Ticket #${this.id}`, width: 620, height: 480, data: { html: dat } });
  }

  async retitle(usr: Player) {
    const newTitle = await prompts.text(usr, "Rename Ticket", "Enter a title for the ticket", MAX_MESSAGE_LEN, this.name);
    if (newTitle) {
      this.name = newTitle;
      // not saying the original name cause it could be a long ass message
      const msg = `Ticket ${this.ticketHref(`#${this.id}`)} titled ${e(this.name)} by ${keyNameAdmin(usr)}`;
      messageAdminsHtml(msg);
      adminLogPrivate(msg);
    }
    // we have to be here to do this
    this.ticketPanel(usr);
  }

  /** Forwarded action from admin/Topic */
  async action(usr: Player, action: string) {
    switch (action) {
      case "ticket":
        return this.ticketPanel(usr);
      case "retitle":
        return this.retitle(usr);
      case "reject":
        return this.reject(usr);
      case "reply":
        return cmdAhelpReply(usr, this.initiator);
      case "icissue":
        return this.icIssue(usr);
      case "close":
        return this.close(usr);
      case "resolve":
        return this.resolve(usr);
      case "reopen":
        return this.reopen(usr);
    }
  }
}

/** GLOB.ahelp_tickets: the ticket manager */
export const ahelpTickets = {
  active: [] as AdminHelp[],
  closed: [] as AdminHelp[],
  resolved: [] as AdminHelp[],

  ticketById(id: number): AdminHelp | null {
    return [...this.active, ...this.closed, ...this.resolved].find((AH) => AH.id === id) ?? null;
  },
  ticketsByUserkey(userkey: string): AdminHelp[] {
    return [...this.active, ...this.closed, ...this.resolved].filter((AH) => AH.initiatorUserkey === userkey);
  },
  /** ListInsert(): into its state's list, in id order */
  listInsert(newTicket: AdminHelp) {
    const list = newTicket.state === AhelpState.Active ? this.active : newTicket.state === AhelpState.Closed ? this.closed : this.resolved;
    const i = list.findIndex((AH) => AH.id > newTicket.id);
    if (i >= 0) list.splice(i, 0, newTicket);
    else list.push(newTicket);
  },
  /** opens the ticket listings for one of the 3 states */
  browseTickets(usr: Player, state: AhelpState) {
    const [l2b, title] = state === AhelpState.Active ? [this.active, "Active Tickets"] : state === AhelpState.Closed ? [this.closed, "Closed Tickets"] : state === AhelpState.Resolved ? [this.resolved, "Resolved Tickets"] : [null, ""];
    if (!l2b) return;
    let dat = `<html><head><title>${title}</title></head>`;
    dat += `${holderLink({ ahelp_tickets: state }, "Refresh")}<br><br>`;
    for (const AH of l2b) dat += `<span class='adminnotice'><span class='adminhelp'>Ticket #${AH.id}</span>: ${holderLink({ ahelp: AH.id, ahelp_action: "ticket" }, `${AH.initiatorKeyName}: ${e(AH.name)}`)}</span><br>`;
    usr.openWindow({ id: `holder:ahelp_list${state}`, kind: "browse", title, width: 600, height: 480, data: { html: dat } });
  },
  /** Tickets statpanel */
  statEntry(): StatTab {
    const lines: [string, string][] = [];
    const clicks: Record<number, { ui: string; act: string; params?: Record<string, unknown> }> = {};
    const listClick = (state: AhelpState) => ({ ui: "holder", act: "topic", params: hrefToken({ ahelp_tickets: state }) });
    let numDisconnected = 0;
    clicks[lines.length] = listClick(AhelpState.Active);
    lines.push(["Active Tickets:", String(this.active.length)]);
    for (const AH of this.active) {
      if (AH.initiator) {
        clicks[lines.length] = { ui: "holder", act: "topic", params: hrefToken({ ahelp: AH.id, ahelp_action: "ticket" }) };
        lines.push([`#${AH.id}. ${AH.initiatorKeyName.replace(/<[^>]*>/g, "")}:`, AH.name]);
      } else ++numDisconnected;
    }
    if (numDisconnected) {
      clicks[lines.length] = listClick(AhelpState.Active);
      lines.push(["Disconnected:", String(numDisconnected)]);
    }
    clicks[lines.length] = listClick(AhelpState.Closed);
    lines.push(["Closed Tickets:", String(this.closed.length)]);
    clicks[lines.length] = listClick(AhelpState.Resolved);
    lines.push(["Resolved Tickets:", String(this.resolved.length)]);
    return { name: "Tickets", lines, clicks };
  },
  /** Reassociate still open ticket if one exists */
  clientLogin(C: Player) {
    C.currentTicket = this.userkey2ActiveTicket(C.userkey);
    if (C.currentTicket) {
      C.currentTicket.initiator = C;
      C.currentTicket.addInteraction("Client reconnected.", C);
    }
  },
  /** Dissasociate ticket */
  clientLogout(C: Player) {
    if (C.currentTicket) {
      C.currentTicket.addInteraction("Client disconnected.", C);
      C.currentTicket.initiator = null;
      C.currentTicket = null;
    }
  },
  /** Get a ticket given a userkey */
  userkey2ActiveTicket(userkey: string): AdminHelp | null {
    return this.active.find((AH) => AH.initiatorUserkey === userkey) ?? null;
  },
};

/** The open ticket of a userkey */
export const ticketOf = (userkey: string) => ahelpTickets.userkey2ActiveTicket(userkey);

clientStatTabs.push((p) => (p.rank ? [ahelpTickets.statEntry()] : []));
world.events.on("playerConnected", (p: Player) => ahelpTickets.clientLogin(p));
world.events.on("playerDisconnected", (p: Player) => ahelpTickets.clientLogout(p));

/** giveadminhelpverb() */
function giveAdminhelpVerb(C: Player) {
  C.adminhelpBlocked = false;
  deltimer(C.adminhelpTimer);
  C.adminhelpTimer = null;
}

/** /client/verb/adminhelp() */
export async function adminHelp(p: Player, msg: string) {
  if (p.adminhelpBlocked) return;
  // This is here to try to identify lag problems
  if (sayState.disabled) return p.toChat("<span class='danger'>Speech is currently admin-disabled.</span>");
  // handle muting and automuting
  if (p.muted & Mute.Adminhelp) return p.toChat("<span class='danger'>Error: Admin-PM: You cannot send adminhelps (Muted).</span>");
  if (handleSpamPrevention(p, msg, Mute.Adminhelp)) return;
  msg = msg.trim();
  if (!msg) return;
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Adminhelp");
  if (p.currentTicket) {
    if ((await prompts.alert(p, "You already have a ticket open. Is this for the same issue?", "", ["Yes", "No"])) !== "No") {
      if (p.currentTicket) {
        p.currentTicket.messageNoRecipient(msg);
        p.currentTicket.timeoutVerb();
        return;
      }
      p.toChat("<span class='warning'>Ticket not found, creating new one...</span>");
    } else {
      p.currentTicket.addInteraction(`${keyNameAdmin(p)} opened a new ticket.`, p);
      p.currentTicket.close(p);
    }
  }
  // New(): a lobby player has no mob here, so only the text is checked
  if (!sanitize(msg.slice(0, MAX_MESSAGE_LEN))) return;
  new AdminHelp(msg, p, false, p);
}

/** admin_ticket_log(): what can be a client, userkey, or mob; returns the ticket it went into */
export function adminTicketLog(what: Player | Mob | string | null | undefined, message: string): AdminHelp | null {
  let C: Player | null = null;
  if (what instanceof Mob) C = what.client;
  else if (what && typeof what !== "string") C = what;
  if (C?.currentTicket) {
    C.currentTicket.addInteraction(message, null);
    return C.currentTicket;
  }
  if (typeof what === "string") {
    const AH = ahelpTickets.userkey2ActiveTicket(what);
    if (AH) {
      AH.addInteraction(message, null);
      return AH;
    }
  }
  return null;
}

/** get_admin_counts() */
export function adminCounts(requiredflags = R_BAN) {
  const out = { total: [] as Player[], noflags: [] as Player[], afk: [] as Player[], stealth: [] as Player[], present: [] as Player[] };
  for (const X of admins()) {
    out.total.push(X);
    if (requiredflags !== 0 && !X.checkRights(requiredflags)) out.noflags.push(X);
    else if (X.isAfk()) out.afk.push(X);
    else if (X.fakekey) out.stealth.push(X);
    else out.present.push(X);
  }
  return out;
}

/** ircadminwho() */
export function ircAdminWho(): string {
  const keys = admins().map((C) => `${C.key}${C.fakekey ? "(Stealth)" : ""}${C.isAfk() ? "(AFK)" : ""}`);
  return `Admins: ${[...new Set(keys)].join(", ")}`;
}

/** These words are ignored by the parser when comparing message contents for names. MUST BE IN LOWER CASE! */
const ADMINHELP_IGNORED_WORDS = ["unknown", "the", "a", "an", "of", "monkey", "alien", "as", "i"];
const userkeyWord = (w: string) => w.toLowerCase().replace(/[^a-z0-9@]/g, "");

/** keywords_lookup(): the names of mobs in a message linked to their more-info and follow links */
export function keywordsLookup(msg: string, irc = false): string {
  const msglist = msg.split(" ");
  const surnames = new Map<string, Mob>();
  const forenames = new Map<string, Mob>();
  const userkeys = new Map<string, Mob>();
  let founds = "";
  for (const M of world.mobs) {
    const indexing = [M.realName, M.name];
    if (M.mind?.name) indexing.push(M.mind.name);
    for (const string of indexing) {
      if (!string) continue;
      const L = string.split(" ");
      let surnameFound = 0;
      // surnames
      for (let i = L.length - 1; i >= 0; i--) {
        const word = userkeyWord(L[i]);
        if (word) {
          surnames.set(word, M);
          surnameFound = i;
          break;
        }
      }
      // forenames
      for (let i = 0; i < surnameFound; i++) {
        const word = userkeyWord(L[i]);
        if (word) forenames.set(word, M);
      }
      // userkeys
      if (M.userkey) userkeys.set(M.userkey, M);
    }
  }
  let aiFound = false;
  let out = "";
  const mobsFound: Mob[] = [];
  for (const originalWord of msglist) {
    const word = userkeyWord(originalWord);
    if (word && !ADMINHELP_IGNORED_WORDS.includes(word)) {
      if (word === "ai") aiFound = true;
      else {
        const found = userkeys.get(word) ?? surnames.get(word) ?? forenames.get(word);
        if (found && !mobsFound.includes(found)) {
          mobsFound.push(found);
          if (!aiFound && found.isType("/mob/living/silicon/ai")) aiFound = true;
          const isAntag = !!found.mind?.specialRole;
          founds += `Name: ${found.name}(${found.realName}) Key: ${found.userkey} Userkey: ${found.userkey} ${isAntag ? "(Antag)" : ""} `;
          out += `${originalWord}<font size='1' color='${isAntag ? "red" : "black"}'>(${holderLink({ adminmoreinfo: found.id }, "?")}|${holderLink({ adminplayerobservefollow: found.id }, "F")})</font> `;
          continue;
        }
      }
    }
    out += `${originalWord} `;
  }
  if (irc) return founds === "" ? "Search Failed" : founds;
  return out;
}

// ---- admin PMs ----

/** cmd_ahelp_reply() */
export async function cmdAhelpReply(p: Player, whom: Player | string | null) {
  if (p.muted & Mute.Adminhelp) return p.toChat("<span class='danger'>Error: Admin-PM: You are unable to use admin PM-s (muted).</span>");
  let C: Player | null = null;
  if (typeof whom === "string") {
    let key = whom;
    if (key.startsWith("@")) key = findStealthKey(p, key) ?? key;
    C = playerOf(key);
  } else C = whom;
  if (!C) {
    if (p.rank) p.toChat("<span class='danger'>Error: Admin-PM: Client not found.</span>");
    return;
  }
  if (C.currentTicket) messageAdminsHtml(`${keyNameAdmin(p)} has started replying to ${keyNameOf(C, true, false)}'s admin help.`);
  const msg = await prompts.text(p, `Private message to ${C.rank && C.fakekey ? "an Administrator" : plainKeyName(C)}.`, "Message:", 65536);
  if (!msg) return messageAdminsHtml(`${keyNameAdmin(p)} has cancelled their reply to ${keyNameOf(C, true, false)}'s admin help.`);
  await cmdAdminPm(p, C, msg);
}

/** cmd_admin_pm(): src is the sender; whom is a client or a userkey (or a stealth key) */
export async function cmdAdminPm(p: Player, whom: Player | string | null, msg: string | null) {
  if (p.muted & Mute.Adminhelp) return p.toChat("<span class='danger'>Error: Admin-PM: You are unable to use admin PM-s (muted).</span>");
  if (!p.rank && !p.currentTicket) {
    p.toChat("<span class='danger'>You can no longer reply to this ticket, please open another one by using the Adminhelp verb if need be.</span>");
    p.toChat(`<span class='notice'>Message: ${e(msg ?? "")}</span>`);
    return;
  }
  let recipient: Player | null = null;
  if (typeof whom === "string") {
    let key = whom;
    if (key.startsWith("@")) key = findStealthKey(p, key) ?? key;
    recipient = playerOf(key);
  } else recipient = whom;
  if (!recipient) {
    if (p.rank) {
      p.toChat("<span class='danger'>Error: Admin-PM: Client not found.</span>");
      if (msg) p.toChat(e(msg));
      return;
    }
    // you want to continue if there's no message instead of returning now
    if (msg) return void p.currentTicket?.messageNoRecipient(msg);
  }
  // get message text, limit it's length and clean/escape html
  if (!msg) {
    const target = recipient;
    msg = (await prompts.text(p, `Private message to ${target && target.rank && target.fakekey ? "an Administrator" : plainKeyName(target)}.`, "Message:", 65536))?.trim() ?? null;
    if (!msg) return;
    if (p.muted & Mute.Adminhelp) return p.toChat("<span class='danger'>Error: Admin-PM: You are unable to use admin PM-s (muted).</span>");
    if (!recipient || !world.clients().includes(recipient)) {
      if (p.rank) p.toChat("<span class='danger'>Error: Admin-PM: Client not found.</span>");
      else p.currentTicket?.messageNoRecipient(msg);
      return;
    }
  }
  if (!recipient) return;
  if (handleSpamPrevention(p, msg, Mute.Adminhelp)) return;
  // clean the message if it's not sent by a high-rank admin
  if (!p.checkRights(R_SERVER | R_DEBUG)) {
    msg = sanitize(msg.slice(0, MAX_MESSAGE_LEN)).trim();
    if (!msg) return;
  }
  const rawmsg = msg;
  if (p.rank) msg = emojiParse(msg);
  const keywordparsedmsg = keywordsLookup(msg);
  if (recipient.rank) {
    if (p.rank) {
      // both are admins
      recipient.toChat(`<span class='danger'>Admin PM from-<b>${keyNameOf(p, recipient, true)}</b>: <span class='linkify'>${keywordparsedmsg}</span></span>`, ChatType.AdminPm);
      p.toChat(`<span class='notice'>Admin PM to-<b>${keyNameOf(recipient, p, true)}</b>: <span class='linkify'>${keywordparsedmsg}</span></span>`, ChatType.AdminPm);
      // omg this is dumb, just fill in both their tickets
      const interactionMessage = `<font color='purple'>PM from-<b>${keyNameOf(p, recipient, true)}</b> to-<b>${keyNameOf(recipient, p, true)}</b>: ${keywordparsedmsg}</font>`;
      adminTicketLog(p, interactionMessage);
      // reeee
      if (recipient !== p) adminTicketLog(recipient, interactionMessage);
    } else {
      // recipient is an admin but sender is not
      const replymsg = `Reply PM from-<b>${keyNameOf(p, recipient, true)}</b>: <span class='linkify'>${keywordparsedmsg}</span>`;
      adminTicketLog(p, `<font color='red'>${replymsg}</font>`);
      recipient.toChat(`<span class='danger'>${replymsg}</span>`, ChatType.AdminPm);
      p.toChat(`<span class='notice'>PM to-<b>Admins</b>: <span class='linkify'>${msg}</span></span>`, ChatType.AdminPm);
    }
    // play the receiving admin the adminhelp sound (if they have them enabled)
    if (recipient.prefs.soundAdminhelp) recipient.sendSound({ file: "sound/effects/adminhelp", volume: 100, channel: "admin" });
  } else if (p.rank) {
    // sender is an admin but recipient is not. Do BIG RED TEXT
    if (!recipient.currentTicket && sanitize(msg.slice(0, MAX_MESSAGE_LEN))) new AdminHelp(msg, recipient, true, p);
    recipient.toChat("<font color='red' size='4'><b>-- Administrator private message --</b></font>", ChatType.AdminPm);
    recipient.toChat(`<span class='adminsay'>Admin PM from-<b>${keyNameOf(p, recipient, false)}</b>: <span class='linkify'>${msg}</span></span>`, ChatType.AdminPm);
    recipient.toChat("<span class='adminsay'><i>Click on the administrator's name to reply.</i></span>", ChatType.AdminPm);
    p.toChat(`<span class='notice'>Admin PM to-<b>${keyNameOf(recipient, p, true)}</b>: <span class='linkify'>${msg}</span></span>`, ChatType.AdminPm);
    adminTicketLog(recipient, `<font color='purple'>PM From ${keyNameAdmin(p)}: ${keywordparsedmsg}</font>`);
    // always play non-admin recipients the adminhelp sound
    recipient.sendSound({ file: "sound/effects/adminhelp", volume: 100, channel: "admin" });
  } else {
    // neither are admins
    return p.toChat("<span class='danger'>Error: Admin-PM: Non-admin to non-admin PM communication is forbidden.</span>");
  }
  recipient.windowFlash(true);
  adminLogPrivate(`PM: ${plainKeyName(p)}->${plainKeyName(recipient)}: ${rawmsg}`);
  // we don't use message_admins here because the sender/receiver might get it too
  for (const X of admins()) {
    if (X !== p && X !== recipient) X.toChat(`<span class='notice'><B>PM: ${keyNameOf(p, X, false)}-&gt;${keyNameOf(recipient, X, false)}:</B> ${keywordparsedmsg}</span>`, ChatType.AdminPm);
  }
}

/** The older callers: one message from one client to another */
export const adminPM = (from: Player, to: Player, text: string) => cmdAdminPm(from, to, text);

/** cmd_admin_pm_panel(): pick a client to PM */
async function cmdAdminPmPanel(p: Player) {
  if (!p.rank) return p.toChat("<span class='danger'>Error: Admin-PM-Panel: Only administrators may use this command.</span>");
  const targets = new Map<string, Player>();
  for (const T of world.players) {
    if (T.mob) {
      if (T.inLobby || T.mob.isType("/mob/dead/new_player")) targets.set(`(New Player) - ${T.key}`, T);
      else if (T.mob.isType("/mob/dead/observer")) targets.set(`${T.mob.name}(Ghost) - ${T.key}`, T);
      else targets.set(`${T.mob.realName}(as ${T.mob.name}) - ${T.key}`, T);
    } else targets.set(`(No Mob) - ${T.key}`, T);
  }
  const target = await prompts.choose(p, "Admin PM: To whom shall we send a message?", [...targets.keys()].sort());
  await cmdAdminPm(p, target ? targets.get(target) ?? null : null, null);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Admin PM");
}

/** cmd_admin_pm_context(): right clicking a mob */
async function cmdAdminPmContext(p: Player, M: Mob | null) {
  if (!p.rank) return p.toChat("<span class='danger'>Error: Admin-PM-Context: Only administrators may use this command.</span>");
  if (!M?.client) return;
  await cmdAdminPm(p, M.client, null);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Admin PM Mob");
}

/** The older admin panel's ticket list */
export function panelTickets() {
  const all = [...ahelpTickets.active, ...ahelpTickets.closed, ...ahelpTickets.resolved].sort((a, b) => a.id - b.id);
  return all.slice(-50).reverse().map((AH) => ({
    id: AH.id,
    userkey: AH.initiatorUserkey,
    state: AH.state === AhelpState.Active ? "open" : AH.state === AhelpState.Closed ? "closed" : "resolved",
    handler: null,
    messages: AH.interactions.map((text) => ({ from: "", text: text.replace(/<[^>]*>/g, ""), time: Date.now(), admin: false })),
  }));
}

/** The older admin panel's close and resolve buttons */
export function closeTicket(admin: Player, id: number, state: "closed" | "resolved") {
  const AH = ahelpTickets.ticketById(id);
  if (!AH) return;
  if (state === "resolved") AH.resolve(admin);
  else AH.close(admin);
}

holderTopicHandlers.push(async (p, href) => {
  if (href.ahelp !== undefined && href.ahelp !== "") {
    if (!p.checkRights(R_ADMIN)) return true;
    const AH = ahelpTickets.ticketById(Number(href.ahelp));
    if (AH) await AH.action(p, String(href.ahelp_action ?? ""));
    else p.toChat(`Ticket ${e(String(href.ahelp))} has been deleted!`);
    return true;
  }
  if (href.ahelp_tickets !== undefined && href.ahelp_tickets !== "") {
    ahelpTickets.browseTickets(p, Number(href.ahelp_tickets) as AhelpState);
    return true;
  }
  return false;
});

/** /client/Topic(): priv_msg, the reply link any player can follow */
registerUI("client", async (p, action, params) => {
  if (action !== "topic") return;
  if (typeof params.priv_msg === "string" || typeof params.priv_msg === "number") await cmdAdminPm(p, String(params.priv_msg), null);
});

addVerb({ name: "cmd_admin_pm_panel", label: "Admin PM", category: "Admin", rights: 0, run: (p) => cmdAdminPmPanel(p) });
addVerb({ name: "cmd_admin_pm_context", label: "Admin PM Mob", category: "hidden", rights: 0, run: (p, a) => cmdAdminPmContext(p, a.id !== undefined ? world.get<Mob>(Number(a.id)) ?? null : null) });
