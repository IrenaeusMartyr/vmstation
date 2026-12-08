// The communications console. Ported from game/machinery/computer/communications.dm: log in with a head's ID,
// call or recall the shuttle, read and answer messages from Central Command, set the status displays, and for
// the captain announcements, alert levels, emergency maintenance access, the nuke code request and messages
// to Central Command (or, emagged, the Syndicate). The AI gets its own menu. The page is the original
// browser page.
import { Computer } from "./computer";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { EMAGGED } from "../../engine/obj";
import { closeUIFor, openUI, type UIHost } from "../ui";
import { SSshuttle, shuttleCallerList, ShuttleMode } from "../shuttle/emergency";
import { isCentcomLevel, isReservedLevel, isStationLevel } from "../levels";
import { commandName } from "../station_name";
import { priorityAnnounce, minorAnnounce, messageAdmins, AnnounceType, security, setSecurityLevel, SEC_LEVELS } from "../announce";
import { keycardState, makeMaintAllAccess, revokeMaintAllAccess } from "./keycard_auth";
import { statusDisplays } from "./status_display";
import { NOPOWER, BROKEN } from "./machinery";
import { Silicon, AI } from "../mobs/silicon";
import { IdCard } from "../items/items";
import { log, LogCategory } from "../../log";
import { ACCESS } from "../access";
import { ChatType } from "@vmstation/shared";
import { EMERGENCY_TEMPLATES, prerequisitesMet, type ShuttleTemplate } from "../shuttle/templates";
import { SSmapping } from "../map_config";
import { departmentBudgets } from "../economy";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;
const op = (operation: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<A href='#' data-act='${operation}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</A>`;

const STATE_DEFAULT = 1, STATE_CALLSHUTTLE = 2, STATE_CANCELSHUTTLE = 3, STATE_MESSAGELIST = 4, STATE_VIEWMESSAGE = 5, STATE_DELMESSAGE = 6, STATE_STATUSDISPLAY = 7, STATE_ALERT_LEVEL = 8, STATE_CONFIRM_LEVEL = 9, STATE_TOGGLE_EMERGENCY = 10, STATE_PURCHASE = 11;
/** Deciseconds between messages to Central Command, shared by every console like the board's lastTimeUsed */
const CC_COOLDOWN = 600;
/** Deciseconds between announcements (SScommunications) */
const ANNOUNCE_COOLDOWN = 600;

let lastCentcomMessage = -Infinity;
const lastAnnounce = new Map<string, number>();

/** datum/comm_message: a message from Central Command, sometimes with answers to pick from */
export interface CommMessage {
  title: string;
  content: string;
  possibleAnswers: string[];
  answered: number;
  answerCallback?: (answer: number) => void;
}

/** datum/comm_message's constructor */
export function newCommMessage(title: string, content: string, possibleAnswers: string[] = [], answerCallback?: (answer: number) => void): CommMessage {
  return { title, content, possibleAnswers, answered: 0, answerCallback };
}

/**
 * SScommunications.send_message(): every working console on the station gets the message, and prints it when print is
 * set. A unique message is shared, so the first answer is everyone's; otherwise each console gets its own copy.
 */
export function sendCommMessage(sending: CommMessage, print = true, unique = false) {
  for (const C of [...world.instancesOf(CommsConsole)]) {
    if (C.stat & (BROKEN | NOPOWER) || !isStationLevel(C.z)) continue;
    C.messages.push(unique ? sending : newCommMessage(sending.title, sending.content, [...sending.possibleAnswers]));
    if (print) {
      const P = world.spawn<Item & { info: string }>("/obj/item/paper", C.getTurf()!);
      P.name = `paper - '${sending.title}'`;
      P.info = sending.content;
      P.updateIcon();
    }
  }
}

/** print_command_report() */
export function printCommandReport(text: string, title = "", announce = true) {
  if (!title) title = `Classified ${commandName()} Update`;
  if (announce) priorityAnnounce("A report has been downloaded and printed out at all communications consoles.", "Incoming Classified Message", "sound/ai/commandreport");
  sendCommMessage(newCommMessage(title, text));
}

export class CommsConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/communications";
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  /** 0 logged out, 1 head of staff, 2 captain */
  authenticated = 0;
  authId = "Unknown";
  messages: CommMessage[] = [];
  currmsg: CommMessage | null = null;
  aicurrmsg: CommMessage | null = null;
  state = STATE_DEFAULT;
  aistate = STATE_DEFAULT;
  tmpAlertlevel = 0;
  statMsg1 = "";
  statMsg2 = "";

  override initialize() {
    super.initialize();
    shuttleCallerList.add(this);
  }
  override destroy() {
    shuttleCallerList.delete(this);
    SSshuttle.autoEvac();
    super.destroy();
  }
  /** Broken consoles can't call the shuttle */
  canCallShuttle() {
    return !(this.stat & BROKEN);
  }
  uiTitle() {
    return "Communications Console";
  }
  /** Only on the station or in transit */
  connected() {
    return isStationLevel(this.z) || isReservedLevel(this.z) || isCentcomLevel(this.z);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (!this.connected()) return user.toChat("<span class='boldannounce'>Unable to establish a connection</span>: You're too far away from the station!"), true;
    openUI(user, this);
    return true;
  }
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof IdCard) return this.attackHand(user);
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.objFlags |= EMAGGED;
    if (this.authenticated === 1) this.authenticated = 2;
    user?.toChat("<span class='danger'>You scramble the communication routing circuits!</span>");
    this.playSound("sound/machines/terminal_alert.ogg", 50, false);
    return true;
  }
  ccReady() {
    return world.time - lastCentcomMessage >= CC_COOLDOWN;
  }

  // ---- the pages ----
  uiData(user: Mob) {
    let dat = "";
    if (SSshuttle.mode === ShuttleMode.Call) {
      const t = SSshuttle.timeLeft();
      dat += `<B>Emergency shuttle</B>\n<BR>\nETA: ${Math.floor(t / 60) % 60}:${String(t % 60).padStart(2, "0")}`;
    }
    if (user instanceof Silicon) return { html: dat + this.aiPage() };
    switch (this.state) {
      case STATE_DEFAULT:
        if (this.authenticated) {
          if (SSshuttle.emergencyCallAmount) {
            if (SSshuttle.emergencyLastCallLoc) dat += `Most recent shuttle call/recall traced to: <b>${e(SSshuttle.emergencyLastCallLoc.name)}</b><BR>`;
            else dat += "Unable to trace most recent shuttle call/recall signal.<BR>";
          }
          dat += `Logged in as: ${e(this.authId)}<BR><BR>[ ${op("logout", "Log Out")} ]<BR>`;
          dat += `<BR><B>General Functions</B><BR>[ ${op("messagelist", "Message List")} ]`;
          dat += SSshuttle.mode === ShuttleMode.Idle || SSshuttle.mode === ShuttleMode.Recall ? `<BR>[ ${op("callshuttle", "Call Emergency Shuttle")} ]` : `<BR>[ ${op("cancelshuttle", "Cancel Shuttle Call")} ]`;
          dat += `<BR>[ ${op("status", "Set Status Display")} ]`;
          if (this.authenticated === 2) {
            dat += "<BR><BR><B>Captain Functions</B>";
            dat += `<BR>[ ${op("announce", "Make a Captain's Announcement", {}, " data-prompt='Please choose a message to announce to the station crew.'")} ]`;
            if (SSmapping.config.allowCustomShuttles) dat += `<BR>[ ${op("purchase_menu", "Purchase Shuttle")} ]`;
            dat += `<BR>[ ${op("changeseclevel", "Change Alert Level")} ]`;
            dat += `<BR>[ ${op("emergencyaccess", "Emergency Maintenance Access")} ]`;
            dat += `<BR>[ ${op("nukerequest", "Request Nuclear Authentication Codes", {}, " data-prompt='Please enter the reason for requesting the nuclear self-destruct codes. Misuse of the nuclear request system will not be tolerated under any circumstances.  Transmission does not guarantee a response.'")} ]`;
            if (!this.emagged) dat += `<BR>[ ${op("MessageCentCom", "Send Message to CentCom", {}, " data-prompt='Please choose a message to transmit to CentCom via quantum entanglement.  Please be aware that this process is very expensive, and abuse will lead to... termination.  Transmission does not guarantee a response.'")} ]`;
            else {
              dat += `<BR>[ ${op("MessageSyndicate", "Send Message to [UNKNOWN]", {}, " data-prompt='Please choose a message to transmit to [ABNORMAL ROUTING COORDINATES] via quantum entanglement.  Please be aware that this process is very expensive, and abuse will lead to... termination. Transmission does not guarantee a response.'")} ]`;
              dat += `<BR>[ ${op("RestoreBackup", "Restore Backup Routing Data")} ]`;
            }
          }
        } else dat += `<BR>[ ${op("login", "Log In")} ]`;
        break;
      case STATE_CALLSHUTTLE:
        dat += `<b>Nature of emergency:</b><BR>Are you sure you want to call the shuttle? [ ${op("callshuttle2", "Call", {}, " data-prompt='Nature of emergency:'")} ]`;
        break;
      case STATE_CANCELSHUTTLE:
        dat += `<BR>Are you sure you want to cancel the shuttle? [ ${op("cancelshuttle2", "Cancel")} ]`;
        break;
      case STATE_MESSAGELIST:
        dat += "Messages:";
        this.messages.forEach((m, i) => (dat += `<BR>${op("viewmessage", e(m.title), { n: i })}`));
        break;
      case STATE_VIEWMESSAGE:
        if (this.currmsg) dat += this.messagePage(this.currmsg, "respond", "delmessage");
        else this.state = STATE_MESSAGELIST;
        break;
      case STATE_DELMESSAGE:
        dat += `Are you sure you want to delete this message? [ ${op("delmessage2", "OK")} | ${op("viewmessage", "Cancel")} ]`;
        break;
      case STATE_STATUSDISPLAY:
        dat += this.statusPage();
        break;
      case STATE_ALERT_LEVEL:
        dat += this.alertPage("securitylevel");
        break;
      case STATE_CONFIRM_LEVEL:
        dat += `Current alert level: ${security.level}<BR>Confirm the change to: ${SEC_LEVELS[this.tmpAlertlevel - 1] ?? "green"}<BR>${op("swipeidseclevel", "Swipe ID")} to confirm change.<BR>`;
        break;
      case STATE_TOGGLE_EMERGENCY:
        dat += this.emergencyPage("");
        break;
      case STATE_PURCHASE:
        dat += `Budget: ${departmentBudgets.CAR} Credits.<BR><BR><b>Caution: Purchasing dangerous shuttles may lead to mutiny and/or death.</b><br><BR>`;
        for (const S of EMERGENCY_TEMPLATES) {
          if (S.canBeBought === false || S.creditCost === undefined) continue;
          dat += `${e(S.name)} | ${S.creditCost} Credits<BR>${e(S.description ?? "")}<BR>`;
          if (S.prerequisites) dat += `Prerequisites: ${e(S.prerequisites)}<BR>`;
          dat += `${op("buyshuttle", "(<font color=red><i>Purchase</i></font>)", { chosen_shuttle: S.suffix })}<BR><BR>`;
        }
        break;
    }
    dat += `<BR><BR>[ ${this.state !== STATE_DEFAULT ? `${op("main", "Main Menu")} | ` : ""}${op("close", "Close")} ]`;
    return { html: dat };
  }
  messagePage(m: CommMessage, respond: string, del: string) {
    let dat = `<B>${e(m.title)}</B><BR><BR>${m.content}`;
    if (!m.answered && m.possibleAnswers.length) m.possibleAnswers.forEach((a, i) => (dat += `<br>[ ${op(respond, `Answer : ${e(a)}`, { answer: i + 1 })} ]`));
    else if (m.answered) dat += `<br> Archived Answer : ${e(m.possibleAnswers[m.answered - 1] ?? "")}`;
    return `${dat}<BR><BR>[ ${op(del, "Delete")} ]`;
  }
  statusPage() {
    let dat = "Set Status Displays<BR>";
    dat += `[ ${op("setstat", "Clear", { statdisp: "blank" })} ]<BR>[ ${op("setstat", "Shuttle ETA", { statdisp: "shuttle" })} ]<BR>[ ${op("setstat", "Message", { statdisp: "message" })} ]`;
    dat += `<ul><li> Line 1: ${op("setmsg1", e(this.statMsg1 || "(none)"), {}, " data-prompt='Line 1'")}<li> Line 2: ${op("setmsg2", e(this.statMsg2 || "(none)"), {}, " data-prompt='Line 2'")}</ul><br>`;
    dat += `[ Alert: ${op("setstat", "None", { statdisp: "alert", alert: "default" })} | ${op("setstat", "Red Alert", { statdisp: "alert", alert: "redalert" })} | ${op("setstat", "Lockdown", { statdisp: "alert", alert: "lockdown" })} | ${op("setstat", "Biohazard", { statdisp: "alert", alert: "biohazard" })} ]<BR><HR>`;
    return dat;
  }
  alertPage(action: string) {
    let dat = `Current alert level: ${security.level}<BR>`;
    if (security.level === "delta") dat += "<font color='red'><b>The self-destruct mechanism is active. Find a way to deactivate the mechanism to lower the alert level or evacuate.</b></font>";
    else dat += `${op(action, "Blue", { level: 2 })}<BR>${op(action, "Green", { level: 1 })}`;
    return dat;
  }
  emergencyPage(prefix: string) {
    return keycardState.emergencyAccess
      ? `<b>Emergency Maintenance Access is currently <font color='red'>ENABLED</font></b><BR>Restore maintenance access restrictions? <BR>[ ${op(`${prefix}disableemergency`, "OK")} | ${op(`${prefix}main`, "Cancel")} ]`
      : `<b>Emergency Maintenance Access is currently <font color='green'>DISABLED</font></b><BR>Lift access restrictions on maintenance and external airlocks? <BR>[ ${op(`${prefix}enableemergency`, "OK")} | ${op(`${prefix}main`, "Cancel")} ]`;
  }
  /** interact_ai: the AI's own menu */
  aiPage() {
    let dat = "";
    switch (this.aistate) {
      case STATE_DEFAULT:
        if (SSshuttle.emergencyCallAmount) {
          if (SSshuttle.emergencyLastCallLoc) dat += `Latest emergency signal trace attempt successful.<BR>Last signal origin: <b>${e(SSshuttle.emergencyLastCallLoc.name)}</b>.<BR>`;
          else dat += "Latest emergency signal trace attempt failed.<BR>";
        }
        dat += `Current login: ${this.authenticated ? e(this.authId) : "None"}`;
        dat += `<BR><BR><B>General Functions</B><BR>[ ${op("ai-messagelist", "Message List")} ]`;
        if (SSshuttle.mode === ShuttleMode.Idle) dat += `<BR>[ ${op("ai-callshuttle", "Call Emergency Shuttle")} ]`;
        dat += `<BR>[ ${op("ai-status", "Set Status Display")} ]`;
        dat += `<BR><BR><B>Special Functions</B><BR>[ ${op("ai-announce", "Make an Announcement", {}, " data-prompt='Please choose a message to announce to the station crew.'")} ]`;
        dat += `<BR>[ ${op("ai-changeseclevel", "Change Alert Level")} ]<BR>[ ${op("ai-emergencyaccess", "Emergency Maintenance Access")} ]`;
        break;
      case STATE_CALLSHUTTLE:
        dat += `<b>Nature of emergency:</b><BR>Are you sure you want to call the shuttle? [ ${op("ai-callshuttle2", "Call", {}, " data-prompt='Nature of emergency:'")} ]`;
        break;
      case STATE_MESSAGELIST:
        dat += "Messages:";
        this.messages.forEach((m, i) => (dat += `<BR>${op("ai-viewmessage", e(m.title), { n: i })}`));
        break;
      case STATE_VIEWMESSAGE:
        if (this.aicurrmsg) dat += this.messagePage(this.aicurrmsg, "ai-respond", "ai-delmessage");
        else this.aistate = STATE_MESSAGELIST;
        break;
      case STATE_DELMESSAGE:
        dat += `Are you sure you want to delete this message? [ ${op("ai-delmessage2", "OK")} | ${op("ai-viewmessage", "Cancel")} ]`;
        break;
      case STATE_STATUSDISPLAY:
        dat += this.statusPage();
        break;
      case STATE_ALERT_LEVEL:
        dat += this.alertPage("ai-securitylevel");
        break;
      case STATE_TOGGLE_EMERGENCY:
        dat += this.emergencyPage("ai-");
        break;
    }
    return `${dat}<BR><BR>[ ${this.aistate !== STATE_DEFAULT ? `${op("ai-main", "Main Menu")} | ` : ""}${op("close", "Close")} ]`;
  }

  // ---- actions ----
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.connected()) return user.toChat("<span class='boldannounce'>Unable to establish a connection</span>: You're too far away from the station!"), false;
    const value = String(params.value ?? "").replace(/[<>]/g, "").trim();
    const sound = (s: string) => this.playSound(`sound/machines/${s}.ogg`, 50, false);
    switch (action) {
      case "close":
        closeUIFor(user, this);
        return false;
      case "main":
        this.state = STATE_DEFAULT;
        sound("terminal_prompt_deny");
        return true;
      case "login": {
        const id = (user as Mob & { getIdCard?(): IdCard | null }).getIdCard?.() ?? null;
        if (id instanceof IdCard && this.checkAccessList(id.access)) {
          this.authenticated = id.access.includes(ACCESS.captain) ? 2 : 1;
          this.authId = `${id.registeredName ?? "Unknown"} (${id.assignment ?? "Unassigned"})`;
          sound("terminal_on");
        }
        if (this.emagged) {
          this.authenticated = 2;
          this.authId = "Unknown";
          user.toChat(`<span class='warning'>${e(this.name)} lets out a quiet alarm as its login is overridden.</span>`);
          sound("terminal_on");
          this.playSound("sound/machines/terminal_alert.ogg", 25, false);
          if (Math.random() < 0.25) for (const m of world.mobs) if (m instanceof AI) m.client?.sendSound({ file: "sound/machines/terminal_alert", volume: 10 });
        }
        return true;
      }
      case "logout":
        this.authenticated = 0;
        sound("terminal_off");
        return true;
      case "swipeidseclevel": {
        const held = (user as Mob & { getActiveHeld?(): unknown }).getActiveHeld?.();
        const pdaId = (held as { id?: unknown } | null)?.id;
        const id = held instanceof IdCard ? held : pdaId instanceof IdCard ? pdaId : null;
        if (!id) return user.toChat("<span class='warning'>You need to swipe your ID!</span>"), sound("terminal_prompt_deny"), true;
        if (id.access.includes(ACCESS.captain)) {
          // Green or blue from here; red needs the keycard devices
          const level = SEC_LEVELS[Math.max(1, Math.min(2, this.tmpAlertlevel || 1)) - 1];
          const old = security.level;
          setSecurityLevel(level);
          if (security.level !== old) {
            user.toChat("<span class='notice'>Authorization confirmed. Modifying security level.</span>");
            sound("terminal_prompt_confirm");
            this.notifyAdmins(user, `changed the security level to ${level}`);
          }
        } else {
          user.toChat("<span class='warning'>You are not authorized to do this!</span>");
          sound("terminal_prompt_deny");
        }
        this.tmpAlertlevel = 0;
        this.state = STATE_DEFAULT;
        return true;
      }
      case "announce":
        if (this.authenticated === 2) {
          sound("terminal_prompt");
          this.makeAnnouncement(user, value, false);
        }
        return true;
      case "purchase_menu":
        this.state = STATE_PURCHASE;
        return true;
      case "buyshuttle":
        if (this.authenticated === 2) {
          const S = EMERGENCY_TEMPLATES.find((t) => t.suffix === params.chosen_shuttle);
          if (S) this.buyShuttle(user, S);
        }
        return true;
      case "callshuttle":
        this.state = this.authenticated ? STATE_CALLSHUTTLE : STATE_DEFAULT;
        sound("terminal_prompt");
        return true;
      case "callshuttle2":
        if (this.authenticated) {
          SSshuttle.requestEvac(user, value);
          if (SSshuttle.timer) this.postStatus("shuttle", "");
        }
        this.state = STATE_DEFAULT;
        return true;
      case "cancelshuttle":
        this.state = this.authenticated ? STATE_CANCELSHUTTLE : STATE_DEFAULT;
        sound("terminal_prompt");
        return true;
      case "cancelshuttle2":
        if (this.authenticated) SSshuttle.cancelEvac(user);
        this.state = STATE_DEFAULT;
        return true;
      case "messagelist":
        this.currmsg = null;
        this.state = STATE_MESSAGELIST;
        sound("terminal_prompt_confirm");
        return true;
      case "viewmessage":
        this.state = STATE_VIEWMESSAGE;
        if (!this.currmsg) {
          if (params.n !== undefined) this.currmsg = this.messages[Number(params.n)] ?? null;
          if (!this.currmsg) this.state = STATE_MESSAGELIST;
        }
        return true;
      case "delmessage":
        this.state = this.currmsg ? STATE_DELMESSAGE : STATE_MESSAGELIST;
        return true;
      case "delmessage2":
        if (!this.authenticated) {
          this.state = STATE_VIEWMESSAGE;
          return true;
        }
        if (this.currmsg) {
          if (this.aicurrmsg === this.currmsg) this.aicurrmsg = null;
          this.messages = this.messages.filter((m) => m !== this.currmsg);
          this.currmsg = null;
        }
        this.state = STATE_MESSAGELIST;
        return true;
      case "respond":
        this.respond(user, this.currmsg, Number(params.answer));
        this.state = this.currmsg ? STATE_VIEWMESSAGE : STATE_MESSAGELIST;
        return true;
      case "status":
        this.state = STATE_STATUSDISPLAY;
        sound("terminal_prompt_confirm");
        return true;
      case "securitylevel":
        this.tmpAlertlevel = Number(params.level) || 0;
        this.state = STATE_CONFIRM_LEVEL;
        return true;
      case "changeseclevel":
        this.state = STATE_ALERT_LEVEL;
        return true;
      case "emergencyaccess":
        this.state = STATE_TOGGLE_EMERGENCY;
        sound("terminal_prompt");
        return true;
      case "enableemergency":
      case "disableemergency":
      case "ai-enableemergency":
      case "ai-disableemergency": {
        const on = action === "enableemergency" || action === "ai-enableemergency";
        if (on) makeMaintAllAccess();
        else revokeMaintAllAccess();
        this.notifyAdmins(user, `${on ? "enabled" : "disabled"} emergency maintenance access`);
        if (action.startsWith("ai-")) this.aistate = STATE_DEFAULT;
        else this.state = STATE_DEFAULT;
        return true;
      }
      case "setstat":
        this.postStatus(String(params.statdisp), String(params.alert ?? ""));
        return true;
      case "setmsg1":
        this.statMsg1 = value.slice(0, 40);
        return true;
      case "setmsg2":
        this.statMsg2 = value.slice(0, 40);
        return true;
      case "MessageCentCom":
      case "MessageSyndicate": {
        const syndie = action === "MessageSyndicate";
        if (!this.authenticated || (syndie && !this.emagged)) return true;
        if (!this.ccReady()) return user.toChat("<span class='warning'>Arrays recycling.  Please stand by.</span>"), sound("terminal_prompt_deny"), true;
        if (!value || !user.adjacent(this)) return true;
        sound("terminal_prompt_confirm");
        this.messageToCommand(user, value.slice(0, 1000), syndie ? "SYNDICATE" : "CENTCOM");
        user.toChat(syndie ? "<span class='danger'>SYSERR @l(19833)of(transmit.dm): !@$ MESSAGE TRANSMITTED TO SYNDICATE COMMAND.</span>" : "<span class='notice'>Message transmitted to Central Command.</span>");
        lastCentcomMessage = world.time;
        return true;
      }
      case "RestoreBackup":
        user.toChat("<span class='notice'>Backup routing data restored!</span>");
        sound("terminal_prompt_confirm");
        this.objFlags &= ~EMAGGED;
        return true;
      case "nukerequest":
        if (this.authenticated !== 2) return true;
        if (!this.ccReady()) return user.toChat("<span class='warning'>Arrays recycling. Please stand by.</span>"), true;
        if (!value || !user.adjacent(this)) return true;
        this.messageToCommand(user, value.slice(0, 1000), "NUKE CODE REQUEST");
        user.toChat("<span class='notice'>Request sent.</span>");
        log(LogCategory.Game, `${user.ckey} requested the nuclear codes from CentCom: ${value}`);
        priorityAnnounce(`The codes for the on-station nuclear self-destruct have been requested by ${user.name}. Confirmation or denial of this request will be sent shortly.`, "Nuclear Self Destruct Codes Requested", "sound/ai/commandreport");
        lastCentcomMessage = world.time;
        return true;

      // ---- the AI's menu ----
      case "ai-main":
        this.aicurrmsg = null;
        this.aistate = STATE_DEFAULT;
        return true;
      case "ai-callshuttle":
        this.aistate = STATE_CALLSHUTTLE;
        return true;
      case "ai-callshuttle2":
        SSshuttle.requestEvac(user, value);
        this.aistate = STATE_DEFAULT;
        return true;
      case "ai-messagelist":
        this.aicurrmsg = null;
        this.aistate = STATE_MESSAGELIST;
        return true;
      case "ai-viewmessage":
        this.aistate = STATE_VIEWMESSAGE;
        if (!this.aicurrmsg) {
          if (params.n !== undefined) this.aicurrmsg = this.messages[Number(params.n)] ?? null;
          if (!this.aicurrmsg) this.aistate = STATE_MESSAGELIST;
        }
        return true;
      case "ai-delmessage":
        this.aistate = this.aicurrmsg ? STATE_DELMESSAGE : STATE_MESSAGELIST;
        return true;
      case "ai-delmessage2":
        if (this.aicurrmsg) {
          if (this.currmsg === this.aicurrmsg) this.currmsg = null;
          this.messages = this.messages.filter((m) => m !== this.aicurrmsg);
          this.aicurrmsg = null;
        }
        this.aistate = STATE_MESSAGELIST;
        return true;
      case "ai-respond":
        this.respond(user, this.aicurrmsg, Number(params.answer));
        this.aistate = this.aicurrmsg ? STATE_VIEWMESSAGE : STATE_MESSAGELIST;
        return true;
      case "ai-status":
        this.aistate = STATE_STATUSDISPLAY;
        return true;
      case "ai-announce":
        this.makeAnnouncement(user, value, true);
        return true;
      case "ai-securitylevel": {
        const level = SEC_LEVELS[Math.max(1, Math.min(2, Number(params.level) || 1)) - 1];
        const old = security.level;
        setSecurityLevel(level);
        if (security.level !== old) this.notifyAdmins(user, `changed the security level to ${level}`);
        this.aistate = STATE_DEFAULT;
        return true;
      }
      case "ai-changeseclevel":
        this.aistate = STATE_ALERT_LEVEL;
        return true;
      case "ai-emergencyaccess":
        this.aistate = STATE_TOGGLE_EMERGENCY;
        return true;
    }
    return false;
  }

  /** buyshuttle: a replacement emergency shuttle, paid for from the cargo budget */
  private buyShuttle(user: Mob, S: ShuttleTemplate) {
    if (SSshuttle.mode !== ShuttleMode.Recall && SSshuttle.mode !== ShuttleMode.Idle) return user.toChat("It's a bit late to buy a new shuttle, don't you think?");
    if (SSshuttle.shuttlePurchased) return user.toChat("A replacement shuttle has already been purchased.");
    if (!prerequisitesMet(S)) return user.toChat("You have not met the requirements for purchasing this shuttle.");
    const cost = S.creditCost ?? Infinity;
    if (departmentBudgets.CAR < cost) return user.toChat("Not enough credits.");
    SSshuttle.shuttlePurchased = true;
    SSshuttle.unloadPreview();
    SSshuttle.loadTemplate(S);
    SSshuttle.existingShuttle = SSshuttle.emergency;
    SSshuttle.actionLoad(S);
    departmentBudgets.CAR -= cost;
    minorAnnounce(`${user.realName} has purchased ${S.name} for ${cost} credits.`, "Shuttle Purchase");
    messageAdmins(`${user.ckey}/${user.realName} purchased ${S.name}.`);
    SSblackbox.recordFeedback(FeedbackType.Text, "shuttle_purchase", 1, S.name);
  }
  respond(user: Mob, m: CommMessage | null, answer: number) {
    if (!m || !answer || m.possibleAnswers.length < answer || m.answered) return;
    m.answered = answer;
    log(LogCategory.Game, `${user.ckey} answered ${m.title} comm message. Answer : ${m.possibleAnswers[answer - 1]}`);
    m.answerCallback?.(answer);
  }
  makeAnnouncement(user: Mob, text: string, silicon: boolean) {
    const key = silicon ? "ai" : "crew";
    if (world.time - (lastAnnounce.get(key) ?? -Infinity) < ANNOUNCE_COOLDOWN) return user.toChat("Intercomms recharging. Please stand by.");
    if (!text) return;
    lastAnnounce.set(key, world.time);
    const msg = text.slice(0, 2000);
    if (silicon) minorAnnounce(msg, `${user.name} Announces:`);
    else priorityAnnounce(msg, "", "sound/misc/announce", AnnounceType.Captain);
    log(LogCategory.Game, `${user.ckey} made a priority announcement: ${msg}`);
  }
  postStatus(command: string, picture: string) {
    switch (command) {
      case "blank":
      case "shuttle":
        statusDisplays.mode = command;
        break;
      case "message":
        statusDisplays.mode = "message";
        statusDisplays.message1 = this.statMsg1;
        statusDisplays.message2 = this.statMsg2;
        break;
      case "alert":
        statusDisplays.mode = "alert";
        statusDisplays.picture = picture.replace(/[^a-z]/g, "");
        break;
    }
  }
  messageToCommand(user: Mob, text: string, to: string) {
    log(LogCategory.Admin, `${to} message from ${user.ckey}/${user.name}: ${text}`);
    for (const a of world.players) if (a.isAdmin()) {
      a.toChat(`<span class='adminnotice'><b>${to}: <a href='#' data-action='admin:reply' data-ckey='${e(user.ckey ?? "")}'>${e(user.name)}</a>:</b> ${e(text)}</span>`, ChatType.Admin);
      a.notify(`${to}`, text.slice(0, 80));
    }
  }
  private notifyAdmins(user: Mob, what: string) {
    log(LogCategory.Game, `${user.ckey} ${what} with ${this.name} at ${this.x},${this.y},${this.z}`);
    for (const a of world.players) if (a.isAdmin()) a.toChat(`<span class='adminnotice'>${e(user.ckey ?? "?")}/${e(user.name)} ${e(what)}</span>`, ChatType.Admin);
  }
}

registerType("/obj/machinery/computer/communications", CommsConsole);
