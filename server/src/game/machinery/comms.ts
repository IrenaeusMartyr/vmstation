// The communications console. Ported from game/machinery/computer/communications.dm: log in with a head's ID,
// call or recall the shuttle, read and answer messages from Central Command, set the status displays, and for
// the captain announcements, alert levels, emergency maintenance access, the nuke code request and messages
// to Central Command (or, emagged, the Syndicate). The AI gets its own menu. The page is the original
// browser page.
import { Computer } from "./computer";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { renderPaper } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { EMAGGED } from "../../engine/obj";
import { closeUIFor, openUI, type UIHost } from "../ui";
import { SSshuttle, shuttleCallerList, ShuttleMode } from "../shuttle/emergency";
import { isReservedLevel, isStationLevel } from "../levels";
import { commandName, stationName } from "../station_name";
import { priorityAnnounce, minorAnnounce, messageAdminsHtml, AnnounceType, security, setSecurityLevel, SEC_LEVELS } from "../announce";
import { keycardState, makeMaintAllAccess, revokeMaintAllAccess } from "./keycard_auth";
import { statusDisplays } from "./status_display";
import { NOPOWER, BROKEN } from "./machinery";
import { Silicon } from "../mobs/silicon";
import { Living } from "../mobs/living";
import { activeAis } from "../silicon/upload";
import { IdCard } from "../items/items";
import { log, LogCategory } from "../../log";
import { ACCESS } from "../access";
import type { Atom } from "../../engine/atom";
import { prompts } from "../input";
import { MAX_MESSAGE_LEN, treatMessage, deadchatBroadcast, deadchatName } from "../speech";
import { htmlDecode, prob, rejectBadText, strippedInput, getAreaName } from "../util";
import { keyName, areaCoord } from "../investigate";
import { adminLookupFlw, centcomAnnounce, syndicateAnnounce, nukeRequest } from "../admin_links";
import { settings } from "../../config";
import { send2otherserver, registerWorldTopic } from "../../net/world_topic";
import { EMERGENCY_TEMPLATES, prerequisitesMet, type ShuttleTemplate } from "../shuttle/templates";
import { SSmapping } from "../map_config";
import { departmentBudgets } from "../economy";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;
const op = (operation: string, label: string, params: Record<string, unknown> = {}) => `<A href='#' data-act='${operation}' data-p='${e(JSON.stringify(params))}'>${label}</A>`;

/** GLOB.security_level's numbers, SEC_LEVEL_GREEN and SEC_LEVEL_BLUE */
const enum SecurityLevel {
  Green = 0,
  Blue = 1,
}

/** get_area_name(A, TRUE) */

const STATE_DEFAULT = 1, STATE_CALLSHUTTLE = 2, STATE_CANCELSHUTTLE = 3, STATE_MESSAGELIST = 4, STATE_VIEWMESSAGE = 5, STATE_DELMESSAGE = 6, STATE_STATUSDISPLAY = 7, STATE_ALERT_LEVEL = 8, STATE_CONFIRM_LEVEL = 9, STATE_TOGGLE_EMERGENCY = 10, STATE_PURCHASE = 11;
/** The pages that make a sound when somebody opens them */
const PAGE_SOUNDS: ReadonlyMap<number, string> = new Map([
  [STATE_CALLSHUTTLE, "terminal_prompt"],
  [STATE_CANCELSHUTTLE, "terminal_prompt"],
  [STATE_MESSAGELIST, "terminal_prompt_confirm"],
  [STATE_STATUSDISPLAY, "terminal_prompt_confirm"],
  [STATE_TOGGLE_EMERGENCY, "terminal_prompt"],
]);
/** Milliseconds a console's board waits between messages to Central Command */
const CC_COOLDOWN = 60000;
/** COMMUNICATION_COOLDOWN and COMMUNICATION_COOLDOWN_AI */
const COMMUNICATION_COOLDOWN = 30000;
const COMMUNICATION_COOLDOWN_AI = 30000;

/** SScommunications: when the crew and the silicons may next announce */
export const communications = { siliconMessageCooldown: 0, nonsiliconMessageCooldown: 0 };

/** SScommunications.can_announce() */
function canAnnounce(isSilicon: boolean): boolean {
  if (isSilicon && communications.siliconMessageCooldown > world.time) return false;
  if (!isSilicon && communications.nonsiliconMessageCooldown > world.time) return false;
  return true;
}

/** SScommunications.make_announcement() */
function commsMakeAnnouncement(user: Mob, isSilicon: boolean, input: string) {
  if (!canAnnounce(isSilicon)) return false;
  if (isSilicon) {
    minorAnnounce(htmlDecode(input), `${user.name} Announces:`);
    communications.siliconMessageCooldown = world.time + COMMUNICATION_COOLDOWN_AI;
  } else {
    priorityAnnounce(htmlDecode(user instanceof Living ? treatMessage(user, input) : input), "", "sound/misc/announce", AnnounceType.Captain);
    communications.nonsiliconMessageCooldown = world.time + COMMUNICATION_COOLDOWN;
  }
  log(LogCategory.Say, `${keyName(user)} (priority announcement): ${input}`);
  messageAdminsHtml(`${adminLookupFlw(user)} has made a priority announcement.`);
  return true;
}

/** z > 6: CentCom, the station, lavaland and the first space levels came first; away missions and reserved space after */
function pastTheSixthLevel(z: number): boolean {
  const lvl = world.level(z);
  return !lvl || !["centcom", "station", "mining", "space"].includes(lvl.trait);
}

/** datum/comm_message: a message from Central Command, sometimes with answers to pick from */
export interface CommMessage {
  title: string;
  /** In the paper window's markdown: it is printed, and the console shows it as the paper does */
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
  /** Who is currently logged in? */
  authId = "Unknown";
  messages: CommMessage[] = [];
  currmsg: CommMessage | null = null;
  aicurrmsg: CommMessage | null = null;
  state = STATE_DEFAULT;
  aistate = STATE_DEFAULT;
  tmpAlertlevel = 0;
  statMsg1: string | null = null;
  statMsg2: string | null = null;
  /** The board's lastTimeUsed: when Central Command was last messaged from here */
  lastTimeUsed = 0;
  /** The page shown last, kept when drawing it again runs away */
  private lastPage = "";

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
  /** checkCCcooldown() */
  checkCCcooldown(): boolean {
    return !(this.lastTimeUsed + CC_COOLDOWN > world.time);
  }
  /** overrideCooldown() */
  overrideCooldown() {
    this.lastTimeUsed = 0;
  }
  /** add_message() */
  addMessage(m: CommMessage) {
    this.messages.push(m);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    // ui_interact(): too far away
    if (pastTheSixthLevel(this.z)) return user.toChat("<span class='boldannounce'>Unable to establish a connection</span>: You're too far away from the station!"), true;
    openUI(user, this);
    return true;
  }
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item instanceof IdCard) {
      this.attackHand(user);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    if (this.authenticated === 1) this.authenticated = 2;
    user?.toChat("<span class='danger'>You scramble the communication routing circuits!</span>");
    this.playSound("sound/machines/terminal_alert.ogg", 50, false);
    return true;
  }

  // ---- the pages ----
  /** The crew's pages that make a sound when drawn; the AI's don't */
  uiInteracted(user: Mob) {
    const sound = user instanceof Silicon ? undefined : PAGE_SOUNDS.get(this.state);
    if (sound) this.playSound(`sound/machines/${sound}.ogg`, 50, false);
  }
  uiData(user: Mob, depth = 0): { html: string } {
    let dat = "";
    if (SSshuttle.mode === ShuttleMode.Call) {
      const timeleft = SSshuttle.timeLeft();
      dat += `<B>Emergency shuttle</B>\n<BR>\nETA: ${Math.trunc(timeleft / 60) % 60}:${String(timeleft % 60).padStart(2, "0")}`;
    }
    if (user instanceof Silicon) {
      const dat2 = this.interactAi(user, depth);
      if (dat2 !== null) this.lastPage = dat + dat2;
      return { html: this.lastPage };
    }
    switch (this.state) {
      case STATE_DEFAULT:
        if (this.authenticated) {
          if (SSshuttle.emergencyCallAmount) {
            if (SSshuttle.emergencyLastCallLoc) dat += `Most recent shuttle call/recall traced to: <b>${e(SSshuttle.emergencyLastCallLoc.name)}</b><BR>`;
            else dat += "Unable to trace most recent shuttle call/recall signal.<BR>";
          }
          dat += `Logged in as: ${e(this.authId)}`;
          dat += "<BR>";
          dat += `<BR>[ ${op("logout", "Log Out")} ]<BR>`;
          dat += "<BR><B>General Functions</B>";
          dat += `<BR>[ ${op("messagelist", "Message List")} ]`;
          if (SSshuttle.mode === ShuttleMode.Idle || SSshuttle.mode === ShuttleMode.Recall) dat += `<BR>[ ${op("callshuttle", "Call Emergency Shuttle")} ]`;
          else dat += `<BR>[ ${op("cancelshuttle", "Cancel Shuttle Call")} ]`;
          dat += `<BR>[ ${op("status", "Set Status Display")} ]`;
          if (this.authenticated === 2) {
            dat += "<BR><BR><B>Captain Functions</B>";
            dat += `<BR>[ ${op("announce", "Make a Captain's Announcement")} ]`;
            const crossServersCount = Object.keys(settings.comms.crossServer).length;
            if (crossServersCount) dat += `<BR>[ ${op("crossserver", `Send a message to ${crossServersCount === 1 ? "an " : ""}allied station${crossServersCount > 1 ? "s" : ""}`)} ]`;
            if (SSmapping.config.allowCustomShuttles) dat += `<BR>[ ${op("purchase_menu", "Purchase Shuttle")} ]`;
            dat += `<BR>[ ${op("changeseclevel", "Change Alert Level")} ]`;
            dat += `<BR>[ ${op("emergencyaccess", "Emergency Maintenance Access")} ]`;
            dat += `<BR>[ ${op("nukerequest", "Request Nuclear Authentication Codes")} ]`;
            if (!(this.objFlags & EMAGGED)) dat += `<BR>[ ${op("MessageCentCom", "Send Message to CentCom")} ]`;
            else {
              dat += `<BR>[ ${op("MessageSyndicate", "Send Message to [UNKNOWN]")} ]`;
              dat += `<BR>[ ${op("RestoreBackup", "Restore Backup Routing Data")} ]`;
            }
          }
        } else dat += `<BR>[ ${op("login", "Log In")} ]`;
        break;
      case STATE_CALLSHUTTLE:
        dat += this.callShuttleForm(false);
        break;
      case STATE_CANCELSHUTTLE:
        dat += `<form name='cancelshuttle' id='cancelshuttle' data-act='cancelshuttle2' style='display: inline'>`;
        dat += `<BR>Are you sure you want to cancel the shuttle? [ <a href='#' data-submit='1'>Cancel</a> ]`;
        break;
      case STATE_MESSAGELIST:
        dat += "Messages:";
        this.messages.forEach((M, i) => (dat += `<BR>${op("viewmessage", M.title, { "message-num": i + 1 })}`));
        break;
      case STATE_VIEWMESSAGE:
        if (this.currmsg) {
          dat += `<B>${escapeHtml(this.currmsg.title)}</B><BR><BR>${renderPaper(this.currmsg.content)}`;
          if (!this.currmsg.answered && this.currmsg.possibleAnswers.length) this.currmsg.possibleAnswers.forEach((answer, i) => (dat += `<br>[ ${op("respond", `Answer : ${answer}`, { answer: i + 1 })} ]`));
          else if (this.currmsg.answered) dat += `<br> Archived Answer : ${this.currmsg.possibleAnswers[this.currmsg.answered - 1]}`;
          dat += `<BR><BR>[ ${op("delmessage", "Delete")} ]`;
        } else {
          // The AI's state is the one set, so drawing the page again comes back here, over and over until it gives up
          this.aistate = STATE_MESSAGELIST;
          return { html: this.lastPage };
        }
        break;
      case STATE_DELMESSAGE:
        if (this.currmsg) dat += `Are you sure you want to delete this message? [ ${op("delmessage2", "OK")} | ${op("viewmessage", "Cancel")} ]`;
        else {
          this.state = STATE_MESSAGELIST;
          return depth < 1 ? this.uiData(user, depth + 1) : { html: this.lastPage };
        }
        break;
      case STATE_STATUSDISPLAY:
        dat += this.statusPage();
        break;
      case STATE_ALERT_LEVEL:
        dat += this.alertPage("securitylevel");
        break;
      case STATE_CONFIRM_LEVEL:
        dat += `Current alert level: ${security.level}<BR>`;
        dat += `Confirm the change to: ${SEC_LEVELS[this.tmpAlertlevel] ?? ""}<BR>`;
        dat += `${op("swipeidseclevel", "Swipe ID")} to confirm change.<BR>`;
        break;
      case STATE_TOGGLE_EMERGENCY:
        dat += this.emergencyPage("");
        break;
      case STATE_PURCHASE:
        dat += `Budget: ${departmentBudgets.CAR} Credits.<BR>`;
        dat += "<BR>";
        dat += "<b>Caution: Purchasing dangerous shuttles may lead to mutiny and/or death.</b><br>";
        dat += "<BR>";
        for (const S of EMERGENCY_TEMPLATES) {
          if (S.canBeBought === false || S.creditCost === undefined) continue;
          dat += `${e(S.name)} | ${S.creditCost} Credits<BR>`;
          dat += `${e(S.description ?? "")}<BR>`;
          if (S.prerequisites) dat += `Prerequisites: ${e(S.prerequisites)}<BR>`;
          dat += `${op("buyshuttle", "(<font color=red><i>Purchase</i></font>)", { chosen_shuttle: S.suffix })}<BR><BR>`;
        }
        break;
    }
    dat += `<BR><BR>[ ${this.state !== STATE_DEFAULT ? `${op("main", "Main Menu")} | ` : ""}${op("mach_close", "Close")} ]`;
    this.lastPage = dat;
    return { html: dat };
  }
  /** get_call_shuttle_form() (its reason field's colouring never runs: the attribute quoting swallows the handlers) */
  private callShuttleForm(aiInterface: boolean) {
    let dat = `<form name='callshuttle' id='callshuttle' data-act='${aiInterface ? "ai-callshuttle2" : "callshuttle2"}' style='display: inline'>`;
    dat += "<b>Nature of emergency:</b><BR> <input type='text' id='reasonfield' name='call' style='width:250px; background-color:#FFDDDD;'>";
    dat += "<BR>Are you sure you want to call the shuttle? [ <a href='#' data-submit='1'>Call</a> ]";
    return dat;
  }
  private statusPage() {
    let dat = "Set Status Displays<BR>";
    dat += `[ ${op("setstat", "Clear", { statdisp: "blank" })} ]<BR>`;
    dat += `[ ${op("setstat", "Shuttle ETA", { statdisp: "shuttle" })} ]<BR>`;
    dat += `[ ${op("setstat", "Message", { statdisp: "message" })} ]`;
    dat += `<ul><li> Line 1: ${op("setmsg1", this.statMsg1 ? this.statMsg1 : "(none)")}`;
    dat += `<li> Line 2: ${op("setmsg2", this.statMsg2 ? this.statMsg2 : "(none)")}</ul><br>`;
    dat += `[ Alert: ${op("setstat", "None", { statdisp: "alert", alert: "default" })} |`;
    dat += ` ${op("setstat", "Red Alert", { statdisp: "alert", alert: "redalert" })} |`;
    dat += ` ${op("setstat", "Lockdown", { statdisp: "alert", alert: "lockdown" })} |`;
    dat += ` ${op("setstat", "Biohazard", { statdisp: "alert", alert: "biohazard" })} ]<BR><HR>`;
    return dat;
  }
  private alertPage(action: string) {
    let dat = `Current alert level: ${security.level}<BR>`;
    if (security.level === "delta") dat += "<font color='red'><b>The self-destruct mechanism is active. Find a way to deactivate the mechanism to lower the alert level or evacuate.</b></font>";
    else {
      dat += `${op(action, "Blue", { newalertlevel: SecurityLevel.Blue })}<BR>`;
      dat += op(action, "Green", { newalertlevel: SecurityLevel.Green });
    }
    return dat;
  }
  /** The Cancel links go to viewmessage, as the original's do */
  private emergencyPage(prefix: string) {
    if (keycardState.emergencyAccess) return `<b>Emergency Maintenance Access is currently <font color='red'>ENABLED</font></b><BR>Restore maintenance access restrictions? <BR>[ ${op(`${prefix}disableemergency`, "OK")} | ${op(`${prefix}viewmessage`, "Cancel")} ]`;
    return `<b>Emergency Maintenance Access is currently <font color='green'>DISABLED</font></b><BR>Lift access restrictions on maintenance and external airlocks? <BR>[ ${op(`${prefix}enableemergency`, "OK")} | ${op(`${prefix}viewmessage`, "Cancel")} ]`;
  }
  /** interact_ai(): the AI's own menu; null when it drew the page again itself */
  private interactAi(user: Mob, depth: number): string | null {
    let dat = "";
    switch (this.aistate) {
      case STATE_DEFAULT:
        if (SSshuttle.emergencyCallAmount) {
          if (SSshuttle.emergencyLastCallLoc) dat += `Latest emergency signal trace attempt successful.<BR>Last signal origin: <b>${e(SSshuttle.emergencyLastCallLoc.name)}</b>.<BR>`;
          else dat += "Latest emergency signal trace attempt failed.<BR>";
        }
        dat += this.authenticated ? `Current login: ${e(this.authId)}` : "Current login: None";
        dat += "<BR><BR><B>General Functions</B>";
        dat += `<BR>[ ${op("ai-messagelist", "Message List")} ]`;
        if (SSshuttle.mode === ShuttleMode.Idle) dat += `<BR>[ ${op("ai-callshuttle", "Call Emergency Shuttle")} ]`;
        dat += `<BR>[ ${op("ai-status", "Set Status Display")} ]`;
        dat += "<BR><BR><B>Special Functions</B>";
        dat += `<BR>[ ${op("ai-announce", "Make an Announcement")} ]`;
        dat += `<BR>[ ${op("ai-changeseclevel", "Change Alert Level")} ]`;
        dat += `<BR>[ ${op("ai-emergencyaccess", "Emergency Maintenance Access")} ]`;
        break;
      case STATE_CALLSHUTTLE:
        dat += this.callShuttleForm(true);
        break;
      case STATE_MESSAGELIST:
        dat += "Messages:";
        this.messages.forEach((M, i) => (dat += `<BR>${op("ai-viewmessage", M.title, { "message-num": i + 1 })}`));
        break;
      case STATE_VIEWMESSAGE:
        if (this.aicurrmsg) {
          dat += `<B>${escapeHtml(this.aicurrmsg.title)}</B><BR><BR>${renderPaper(this.aicurrmsg.content)}`;
          if (!this.aicurrmsg.answered && this.aicurrmsg.possibleAnswers.length) this.aicurrmsg.possibleAnswers.forEach((answer, i) => (dat += `<br>[ ${op("ai-respond", `Answer : ${answer}`, { answer: i + 1 })} ]`));
          else if (this.aicurrmsg.answered) dat += `<br> Archived Answer : ${this.aicurrmsg.possibleAnswers[this.aicurrmsg.answered - 1]}`;
          dat += `<BR><BR>[ ${op("ai-delmessage", "Delete")} ]`;
        } else {
          this.aistate = STATE_MESSAGELIST;
          if (depth < 1) this.lastPage = this.uiData(user, depth + 1).html;
          return null;
        }
        break;
      case STATE_DELMESSAGE:
        if (this.aicurrmsg) dat += `Are you sure you want to delete this message? [ ${op("ai-delmessage2", "OK")} | ${op("ai-viewmessage", "Cancel")} ]`;
        else {
          this.aistate = STATE_MESSAGELIST;
          if (depth < 1) this.lastPage = this.uiData(user, depth + 1).html;
          return null;
        }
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
    dat += `<BR><BR>[ ${this.aistate !== STATE_DEFAULT ? `${op("ai-main", "Main Menu")} | ` : ""}${op("mach_close", "Close")} ]`;
    return dat;
  }

  // ---- Topic() ----
  async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    // The Close link is Topic() on the user
    if (action === "mach_close") {
      user.unsetMachine();
      closeUIFor(user, this);
      return false;
    }
    if (!(user as Mob & { canUseTopic?(A: Atom, beClose?: boolean): boolean }).canUseTopic?.(this, !(user instanceof Silicon))) return false;
    // Can only use in transit and on SS13
    if (!isStationLevel(this.z) && !isReservedLevel(this.z)) return user.toChat("<span class='boldannounce'>Unable to establish a connection</span>: You're too far away from the station!"), false;
    user.setMachine(this);
    const sound = (s: string, volume = 50) => this.playSound(`sound/machines/${s}.ogg`, volume, false);
    switch (action) {
      // main interface
      case "main":
        this.state = STATE_DEFAULT;
        sound("terminal_prompt_deny");
        break;
      case "login": {
        const I = idCardHandFirst(user);
        if (I) {
          if (this.checkAccessList(I.access)) {
            this.authenticated = 1;
            this.authId = `${I.registeredName ?? ""} (${I.assignment ?? ""})`;
            if (I.access.includes(ACCESS.captain)) this.authenticated = 2;
            sound("terminal_on");
          }
          if (this.objFlags & EMAGGED) {
            this.authenticated = 2;
            this.authId = "Unknown";
            user.toChat(`<span class='warning'>${e(this.name)} lets out a quiet alarm as its login is overridden.</span>`);
            sound("terminal_on");
            sound("terminal_alert", 25);
            if (prob(25)) for (const AI of activeAis()) AI.client?.sendSound({ file: "sound/machines/terminal_alert", volume: 10 });
          }
        }
        break;
      }
      case "logout":
        this.authenticated = 0;
        sound("terminal_off");
        break;
      case "swipeidseclevel": {
        let I: unknown = (user as Mob & { getActiveHeld?(): unknown }).getActiveHeld?.();
        if (I && (I as Item).isType?.("/obj/item/pda")) I = (I as { id?: unknown }).id;
        if (I instanceof IdCard) {
          if (I.access.includes(ACCESS.captain)) {
            const oldLevel = security.level;
            if (!this.tmpAlertlevel) this.tmpAlertlevel = SecurityLevel.Green;
            if (this.tmpAlertlevel < SecurityLevel.Green) this.tmpAlertlevel = SecurityLevel.Green;
            // Cannot engage delta with this
            if (this.tmpAlertlevel > SecurityLevel.Blue) this.tmpAlertlevel = SecurityLevel.Blue;
            setSecurityLevel(SEC_LEVELS[this.tmpAlertlevel]);
            if (security.level !== oldLevel) {
              user.toChat("<span class='notice'>Authorization confirmed. Modifying security level.</span>");
              sound("terminal_prompt_confirm");
              // Only notify people if an actual change happened
              this.securityLevelNotice(user, "with");
            }
            this.tmpAlertlevel = 0;
          } else {
            user.toChat("<span class='warning'>You are not authorized to do this!</span>");
            sound("terminal_prompt_deny");
            this.tmpAlertlevel = 0;
          }
          this.state = STATE_DEFAULT;
        } else {
          user.toChat("<span class='warning'>You need to swipe your ID!</span>");
          sound("terminal_prompt_deny");
        }
        break;
      }
      case "announce":
        if (this.authenticated === 2) {
          sound("terminal_prompt");
          await this.makeAnnouncement(user, false);
        }
        break;
      case "crossserver":
        if (this.authenticated === 2) {
          if (!this.checkCCcooldown()) {
            user.toChat("<span class='warning'>Arrays recycling.  Please stand by.</span>");
            sound("terminal_prompt_deny");
            return true;
          }
          const input = strippedInput(await prompts.text(user, "Send a message to an allied station.", "Please choose a message to transmit to allied stations.  Please be aware that this process is very expensive, and abuse will lead to... termination.", MAX_MESSAGE_LEN));
          if (!input || !this.inViewOf(user) || !this.checkCCcooldown()) return true;
          sound("terminal_prompt_confirm");
          send2otherserver(stationName(), input, "Comms_Console");
          minorAnnounce(input, "Outgoing message to allied station");
          log(LogCategory.Say, `${keyName(user)} (message to the other server): ${input}`);
          messageAdminsHtml(`${adminLookupFlw(user)} has sent a message to the other server.`);
          deadchatBroadcast(" has sent an outgoing message to the other station(s).", deadchatName(user.realName), { follow: user });
          this.lastTimeUsed = world.time;
        }
        break;
      case "purchase_menu":
        this.state = STATE_PURCHASE;
        break;
      case "buyshuttle":
        if (this.authenticated === 2) {
          const S = EMERGENCY_TEMPLATES.find((t) => t.suffix === params.chosen_shuttle);
          if (S) this.buyShuttle(user, S);
        }
        break;
      case "callshuttle":
        this.state = STATE_DEFAULT;
        if (this.authenticated) this.state = STATE_CALLSHUTTLE;
        break;
      case "callshuttle2":
        if (this.authenticated) {
          SSshuttle.requestEvac(user, String(params.call ?? ""));
          if (SSshuttle.timer) this.postStatus("shuttle");
        }
        this.state = STATE_DEFAULT;
        break;
      case "cancelshuttle":
        this.state = STATE_DEFAULT;
        if (this.authenticated) this.state = STATE_CANCELSHUTTLE;
        break;
      case "cancelshuttle2":
        if (this.authenticated) SSshuttle.cancelEvac(user);
        this.state = STATE_DEFAULT;
        break;
      case "messagelist":
        this.currmsg = null;
        this.state = STATE_MESSAGELIST;
        break;
      case "viewmessage":
        this.state = STATE_VIEWMESSAGE;
        if (!this.currmsg) {
          if (params["message-num"] !== undefined) {
            const msgnum = Number(params["message-num"]);
            // messages[msgnum] out of bounds is a runtime, the state left as it is
            if (!(msgnum >= 1 && msgnum <= this.messages.length)) return true;
            this.currmsg = this.messages[msgnum - 1];
          } else this.state = STATE_MESSAGELIST;
        }
        break;
      case "delmessage":
        this.state = this.currmsg ? STATE_DELMESSAGE : STATE_MESSAGELIST;
        break;
      case "delmessage2":
        if (this.authenticated) {
          if (this.currmsg) {
            if (this.aicurrmsg === this.currmsg) this.aicurrmsg = null;
            this.messages = this.messages.filter((m) => m !== this.currmsg);
            this.currmsg = null;
          }
          this.state = STATE_MESSAGELIST;
        } else this.state = STATE_VIEWMESSAGE;
        break;
      case "respond": {
        const answer = Number(params.answer) || 0;
        if (!this.currmsg || !answer || this.currmsg.possibleAnswers.length < answer) this.state = STATE_MESSAGELIST;
        else {
          if (!this.currmsg.answered) {
            this.currmsg.answered = answer;
            log(LogCategory.Game, `${keyName(user)} answered ${this.currmsg.title} comm message. Answer : ${this.currmsg.answered}`);
            // answer_callback.InvokeAsync() without a check: a message with no callback runtimes here
            if (!this.currmsg.answerCallback) return true;
            const callback = this.currmsg.answerCallback;
            setImmediate(() => callback(answer));
          }
          this.state = STATE_VIEWMESSAGE;
        }
        break;
      }
      case "status":
        this.state = STATE_STATUSDISPLAY;
        break;
      case "securitylevel":
        this.tmpAlertlevel = Number(params.newalertlevel) || 0;
        this.state = STATE_CONFIRM_LEVEL;
        break;
      case "changeseclevel":
        this.state = STATE_ALERT_LEVEL;
        break;
      case "emergencyaccess":
        this.state = STATE_TOGGLE_EMERGENCY;
        break;
      case "enableemergency":
      case "disableemergency": {
        const enable = action === "enableemergency";
        if (enable) makeMaintAllAccess();
        else revokeMaintAllAccess();
        const what = `${enable ? "enabled" : "disabled"} emergency maintenance access`;
        log(LogCategory.Game, `${keyName(user)} ${what}.`);
        messageAdminsHtml(`${adminLookupFlw(user)} ${escapeHtml(what)}.`);
        deadchatBroadcast(` ${what} at ${deadchatName(getAreaName(user))}.`, deadchatName(user.realName), { follow: user });
        this.state = STATE_DEFAULT;
        break;
      }

      // Status display stuff
      case "setstat":
        this.playSound("terminal_type", 50, false);
        switch (params.statdisp) {
          case "message":
            this.postStatus("message", this.statMsg1, this.statMsg2);
            break;
          case "alert":
            this.postStatus("alert", String(params.alert ?? ""));
            break;
          default:
            this.postStatus(String(params.statdisp ?? ""));
        }
        break;
      case "setmsg1":
        this.statMsg1 = rejectBadText(await prompts.text(user, "Enter Message Text", "Line 1", 1024, this.statMsg1 ?? ""), 40);
        break;
      case "setmsg2":
        this.statMsg2 = rejectBadText(await prompts.text(user, "Enter Message Text", "Line 2", 1024, this.statMsg2 ?? ""), 40);
        break;

      // OMG CENTCOM LETTERHEAD
      case "MessageCentCom":
        if (this.authenticated) {
          if (!this.checkCCcooldown()) {
            user.toChat("<span class='warning'>Arrays recycling.  Please stand by.</span>");
            return true;
          }
          const input = strippedInput(await prompts.text(user, "Send a message to CentCom.", "Please choose a message to transmit to CentCom via quantum entanglement.  Please be aware that this process is very expensive, and abuse will lead to... termination.  Transmission does not guarantee a response.", MAX_MESSAGE_LEN));
          if (!input || !this.inViewOf(user) || !this.checkCCcooldown()) return true;
          sound("terminal_prompt_confirm");
          centcomAnnounce(input, user);
          user.toChat("<span class='notice'>Message transmitted to Central Command.</span>");
          log(LogCategory.Say, `${keyName(user)} (CentCom announcement): ${input}`);
          deadchatBroadcast(` has messaged CentCom, "${input}" at ${deadchatName(getAreaName(user))}.`, deadchatName(user.realName), { follow: user });
          this.lastTimeUsed = world.time;
        }
        break;
      // OMG SYNDICATE ...LETTERHEAD
      case "MessageSyndicate":
        if (this.authenticated && this.objFlags & EMAGGED) {
          if (!this.checkCCcooldown()) {
            user.toChat("<span class='warning'>Arrays recycling.  Please stand by.</span>");
            sound("terminal_prompt_deny");
            return true;
          }
          const input = strippedInput(await prompts.text(user, "Send a message to /??????/.", "Please choose a message to transmit to [ABNORMAL ROUTING COORDINATES] via quantum entanglement.  Please be aware that this process is very expensive, and abuse will lead to... termination. Transmission does not guarantee a response.", MAX_MESSAGE_LEN));
          if (!input || !this.inViewOf(user) || !this.checkCCcooldown()) return true;
          sound("terminal_prompt_confirm");
          syndicateAnnounce(input, user);
          user.toChat("<span class='danger'>SYSERR @l(19833)of(transmit.dm): !@$ MESSAGE TRANSMITTED TO SYNDICATE COMMAND.</span>");
          log(LogCategory.Say, `${keyName(user)} (Syndicate announcement): ${input}`);
          deadchatBroadcast(` has messaged the Syndicate, "${input}" at ${deadchatName(getAreaName(user))}.`, deadchatName(user.realName), { follow: user });
          this.lastTimeUsed = world.time;
        }
        break;
      case "RestoreBackup":
        user.toChat("<span class='notice'>Backup routing data restored!</span>");
        sound("terminal_prompt_confirm");
        this.objFlags &= ~EMAGGED;
        break;
      // When there's no other way
      case "nukerequest":
        if (this.authenticated === 2) {
          if (!this.checkCCcooldown()) {
            user.toChat("<span class='warning'>Arrays recycling. Please stand by.</span>");
            return true;
          }
          const input = strippedInput(await prompts.text(user, "Self Destruct Code Request.", "Please enter the reason for requesting the nuclear self-destruct codes. Misuse of the nuclear request system will not be tolerated under any circumstances.  Transmission does not guarantee a response.", MAX_MESSAGE_LEN));
          if (!input || !this.inViewOf(user) || !this.checkCCcooldown()) return true;
          nukeRequest(input, user);
          user.toChat("<span class='notice'>Request sent.</span>");
          log(LogCategory.Say, `${keyName(user)} has requested the nuclear codes from CentCom`);
          priorityAnnounce(`The codes for the on-station nuclear self-destruct have been requested by ${user.name}. Confirmation or denial of this request will be sent shortly.`, "Nuclear Self Destruct Codes Requested", "sound/ai/commandreport");
          this.lastTimeUsed = world.time;
        }
        break;

      // AI interface
      case "ai-main":
        this.aicurrmsg = null;
        this.aistate = STATE_DEFAULT;
        break;
      case "ai-callshuttle":
        this.aistate = STATE_CALLSHUTTLE;
        break;
      case "ai-callshuttle2":
        SSshuttle.requestEvac(user, String(params.call ?? ""));
        this.aistate = STATE_DEFAULT;
        break;
      case "ai-messagelist":
        this.aicurrmsg = null;
        this.aistate = STATE_MESSAGELIST;
        break;
      case "ai-viewmessage":
        this.aistate = STATE_VIEWMESSAGE;
        if (!this.aicurrmsg) {
          if (params["message-num"] !== undefined) {
            const msgnum = Number(params["message-num"]);
            if (!(msgnum >= 1 && msgnum <= this.messages.length)) return true;
            this.aicurrmsg = this.messages[msgnum - 1];
          } else this.aistate = STATE_MESSAGELIST;
        }
        break;
      case "ai-delmessage":
        this.aistate = this.aicurrmsg ? STATE_DELMESSAGE : STATE_MESSAGELIST;
        break;
      case "ai-delmessage2":
        if (this.aicurrmsg) {
          if (this.currmsg === this.aicurrmsg) this.currmsg = null;
          this.messages = this.messages.filter((m) => m !== this.aicurrmsg);
          this.aicurrmsg = null;
        }
        this.aistate = STATE_MESSAGELIST;
        break;
      case "ai-respond": {
        const answer = Number(params.answer) || 0;
        if (!this.aicurrmsg || !answer || this.aicurrmsg.possibleAnswers.length < answer) this.aistate = STATE_MESSAGELIST;
        else {
          if (!this.aicurrmsg.answered) {
            this.aicurrmsg.answered = answer;
            log(LogCategory.Game, `${keyName(user)} answered ${this.aicurrmsg.title} comm message. Answer : ${this.aicurrmsg.answered}`);
            const callback = this.aicurrmsg.answerCallback;
            if (callback) setImmediate(() => callback(answer));
          }
          this.aistate = STATE_VIEWMESSAGE;
        }
        break;
      }
      case "ai-status":
        this.aistate = STATE_STATUSDISPLAY;
        break;
      case "ai-announce":
        await this.makeAnnouncement(user, true);
        break;
      case "ai-securitylevel": {
        this.tmpAlertlevel = Number(params.newalertlevel) || 0;
        const oldLevel = security.level;
        if (!this.tmpAlertlevel) this.tmpAlertlevel = SecurityLevel.Green;
        if (this.tmpAlertlevel < SecurityLevel.Green) this.tmpAlertlevel = SecurityLevel.Green;
        // Cannot engage delta with this
        if (this.tmpAlertlevel > SecurityLevel.Blue) this.tmpAlertlevel = SecurityLevel.Blue;
        setSecurityLevel(SEC_LEVELS[this.tmpAlertlevel]);
        // Only notify people if an actual change happened
        if (security.level !== oldLevel) this.securityLevelNotice(user, "from");
        this.tmpAlertlevel = 0;
        this.aistate = STATE_DEFAULT;
        break;
      }
      case "ai-changeseclevel":
        this.aistate = STATE_ALERT_LEVEL;
        break;
      case "ai-emergencyaccess":
        this.aistate = STATE_TOGGLE_EMERGENCY;
        break;
      case "ai-enableemergency":
      case "ai-disableemergency": {
        const enable = action === "ai-enableemergency";
        if (enable) makeMaintAllAccess();
        else revokeMaintAllAccess();
        const what = `${enable ? "enabled" : "disabled"} emergency maintenance access`;
        log(LogCategory.Game, `${keyName(user)} ${what}.`);
        messageAdminsHtml(`${adminLookupFlw(user)} ${escapeHtml(what)}.`);
        deadchatBroadcast(` ${what}.`, deadchatName(user.realName), { follow: user });
        this.aistate = STATE_DEFAULT;
        break;
      }
      default:
        return false;
    }
    return true;
  }

  /** usr in view(1, src) */
  private inViewOf(user: Mob): boolean {
    const t = user.getTurf();
    const here = this.getTurf();
    return !!t && !!here && t.z === here.z && Math.max(Math.abs(t.x - here.x), Math.abs(t.y - here.y)) <= 1;
  }

  /** The logs and notices when the alert level changes from a console */
  private securityLevelNotice(user: Mob, preposition: string) {
    const level = security.level;
    log(LogCategory.Game, `${keyName(user)} has changed the security level to ${level} ${preposition} ${this.name} at ${areaCoord(user)}.`);
    messageAdminsHtml(`${adminLookupFlw(user)} has changed the security level to ${escapeHtml(level)} ${escapeHtml(preposition)} ${escapeHtml(this.name)} at ${escapeHtml(areaCoord(user))}.`);
    deadchatBroadcast(` has changed the security level to ${level} ${preposition} ${escapeHtml(this.name)} at ${deadchatName(getAreaName(user))}.`, deadchatName(user.realName), { follow: user });
  }

  /** buyshuttle: a replacement emergency shuttle, paid for from the cargo budget */
  private buyShuttle(user: Mob, S: ShuttleTemplate) {
    if (SSshuttle.mode !== ShuttleMode.Recall && SSshuttle.mode !== ShuttleMode.Idle) return user.toChat("It's a bit late to buy a new shuttle, don't you think?");
    if (SSshuttle.shuttlePurchased) return user.toChat("A replacement shuttle has already been purchased.");
    if (!prerequisitesMet(S)) return user.toChat("You have not met the requirements for purchasing this shuttle.");
    const cost = S.creditCost ?? Infinity;
    if (!(departmentBudgets.CAR >= cost)) return user.toChat("Not enough credits.");
    SSshuttle.shuttlePurchased = true;
    SSshuttle.unloadPreview();
    SSshuttle.loadTemplate(S);
    SSshuttle.existingShuttle = SSshuttle.emergency;
    SSshuttle.actionLoad(S);
    departmentBudgets.CAR -= cost;
    minorAnnounce(`${user.realName} has purchased ${S.name} for ${cost} credits.`, "Shuttle Purchase");
    messageAdminsHtml(`${adminLookupFlw(user)} purchased ${escapeHtml(S.name)}.`);
    SSblackbox.recordFeedback(FeedbackType.Text, "shuttle_purchase", 1, S.name);
  }

  /** make_announcement() */
  async makeAnnouncement(user: Mob, isSilicon: boolean) {
    if (!canAnnounce(isSilicon)) return user.toChat("Intercomms recharging. Please stand by.");
    const input = strippedInput(await prompts.text(user, "What?", "Please choose a message to announce to the station crew.", MAX_MESSAGE_LEN));
    if (!input || !(user as Mob & { canUseTopic?(A: Atom, beClose?: boolean): boolean }).canUseTopic?.(this, !(user instanceof Silicon))) return;
    commsMakeAnnouncement(user, isSilicon, input);
    deadchatBroadcast(` made a priority announcement from ${deadchatName(getAreaName(user))}.`, deadchatName(user.realName), { follow: user });
  }

  /** post_status(): a signal on the status display frequency */
  postStatus(command: string, data1: string | null = null, data2: string | null = null) {
    switch (command) {
      case "blank":
      case "shuttle":
        statusDisplays.mode = command;
        break;
      case "message":
        statusDisplays.mode = "message";
        statusDisplays.message1 = data1 ?? "";
        statusDisplays.message2 = data2 ?? "";
        break;
      case "alert":
        statusDisplays.mode = "alert";
        statusDisplays.picture = data1 ?? "";
        break;
    }
  }
}

/** get_idcard(TRUE): the active hand, the other hand, then the ID slot */
function idCardHandFirst(user: Mob): IdCard | null {
  const M = user as Mob & { getActiveHeld?(): Item | null; getInactiveHeld?(): Item | null; slots?: Record<string, Item | null> };
  for (const I of [M.getActiveHeld?.(), M.getInactiveHeld?.(), M.slots?.wear_id]) {
    const id = (I as (Item & { getId?(): unknown }) | null | undefined)?.getId?.();
    if (id instanceof IdCard) return id;
  }
  return null;
}

// CentCom_announce() and its kind reset every console's cooldown
world.events.on("overrideCommsCooldown", () => {
  for (const C of world.instancesOf(CommsConsole)) C.overrideCooldown();
});

// datums/world_topic.dm's comms_console: a message from an allied station
registerWorldTopic("Comms_Console", {
  requireCommsKey: true,
  log: true,
  run(input) {
    minorAnnounce(input.get("message") ?? "", `Incoming message from ${input.get("message_sender") ?? ""}`);
    for (const CM of world.instancesOf(CommsConsole)) CM.overrideCooldown();
  },
});

// news_report: how an allied station's round ended
registerWorldTopic("News_Report", {
  requireCommsKey: true,
  log: true,
  run: (input) => minorAnnounce(input.get("message") ?? "", `Breaking Update From ${input.get("message_sender") ?? ""}`),
});

registerType("/obj/machinery/computer/communications", CommsConsole);
