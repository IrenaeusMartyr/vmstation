// Requests consoles (machinery/requests_console.dm): ask a department for assistance or supplies or relay information,
// validated by ID and stamped; shout an emergency to security, engineering or medical; and, from the heads' consoles,
// make a station-wide announcement. Messages go out as a signal through telecomms, and the messaging server logs them
import { cluwneDenied } from "../cluwne";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER } from "./machinery";
import { Radio, FREQS, broadcast } from "../radio";
import { openUI, updateUIs, type UIHost } from "../ui";
import { minorAnnounce, messageAdmins } from "../announce";
import { ACCESS } from "../access";
import { prompts } from "../input";
import { MAX_MESSAGE_LEN, treatMessage } from "../speech";
import { Living } from "../mobs/living";
import { stationTime } from "../util";
import { link } from "../computers/programs";
import { addFingerprint } from "../forensics";
import { log, LogCategory } from "../../log";

export enum ReqPriority {
  None = 0,
  Normal = 1,
  High = 2,
  Extreme = 3,
}

/** departmentType bitflags (REQ_DEP_TYPE_*) */
export enum ReqDepartment {
  Assistance = 1 << 0,
  Supplies = 1 << 1,
  Information = 1 << 2,
}

export enum ReqScreen {
  Main = 0,
  ReqAssistance = 1,
  ReqSupplies = 2,
  Relay = 3,
  Write = 4,
  Choose = 5,
  Sent = 6,
  Err = 7,
  ViewMsgs = 8,
  Authenticate = 9,
  Announce = 10,
}

enum ReqEmergency {
  Security = 1,
  Engineering = 2,
  Medical = 3,
}

/** /datum/signal/subspace/messaging/rc's data */
export interface RcSignal {
  oreUpdate?: boolean;
  sender: string;
  recDpt?: string;
  sendDpt?: string;
  message: string;
  verified?: string;
  stamped?: string;
  priority: ReqPriority;
  notifyFreq?: number;
}

const assistanceDepartments: string[] = [];
const suppliesDepartments: string[] = [];
const informationDepartments: string[] = [];
/** req_console_ckey_departments: ckey(department) to the department */
const ckeyDepartments = new Map<string, string>();
const consoles = new Set<RequestsConsole>();

/** ckey(): lowercase, letters, digits and the at sign */
const ckey = (s: string) => s.toLowerCase().replace(/[^a-z0-9@]/g, "");

/** reject_bad_text(): nothing too long, no <, >, \ or /, no control or high characters, and something besides spaces */
function rejectBadText(text: string | null, maxLength = 512): string | null {
  if (text === null || text.length > maxLength) return null;
  let nonWhitespace = false;
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c === 60 || c === 62 || c === 92 || c === 47 || c >= 127 || c < 32) return null;
    if (c !== 32) nonWhitespace = true;
  }
  return nonWhitespace ? text : null;
}

/**
 * send_to_receivers() for a requests console signal: out through telecomms to the messaging server, which logs it.
 * Set by machinery/message_server.ts; `done` once a server had it, `logged` if it can be delivered
 */
export const rcRouting: { route: ((source: Atom, signal: RcSignal) => { done: boolean; logged: boolean }) | null } = { route: null };

/** Send a requests console signal and, if the server logged it, broadcast() it to the consoles it's for. Returns `done` */
export function sendRcSignal(source: Atom, signal: RcSignal): boolean {
  const r = rcRouting.route?.(source, signal) ?? { done: true, logged: true };
  if (!r.logged) return r.done;
  const recDpt = ckey(signal.recDpt ?? "");
  for (const C of [...consoles]) {
    if (ckey(C.department) === recDpt || (signal.oreUpdate && C.receiveOreUpdates)) C.createMessage(signal.sender, signal.sendDpt ?? "", signal.message, signal.verified ?? "", signal.stamped ?? "", signal.priority, signal.notifyFreq ?? 0);
  }
  return r.done;
}

export class RequestsConsole extends Machinery implements UIHost {
  override type = "/obj/machinery/requests_console";
  department = "Unknown";
  /** Which lists the department is offered in (ReqDepartment flags); none, and it can only be replied to */
  departmentType = 0;
  messages: string[] = [];
  newMessagePriority = ReqPriority.None;
  screen = ReqScreen.Main;
  /** Doesn't beep for anything but extreme priority */
  silent = false;
  hackState = false;
  announcementConsole = false;
  open = false;
  announceAuth = false;
  msgVerified = "";
  msgStamped = "";
  message = "";
  toDepartment = "";
  priority: number = ReqPriority.None;
  radio: Radio | null = null;
  /** The emergency dispatched from here, until it clears */
  emergency: string | null = null;
  receiveOreUpdates = false;
  uiKind = "browse";
  uiSize: [number, number] = [450, 440];

  override initialize() {
    super.initialize();
    this.name = `${this.department} requests console`;
    consoles.add(this);
    if (this.departmentType) {
      if (this.departmentType & ReqDepartment.Assistance && !assistanceDepartments.includes(this.department)) assistanceDepartments.push(this.department);
      if (this.departmentType & ReqDepartment.Supplies && !suppliesDepartments.includes(this.department)) suppliesDepartments.push(this.department);
      if (this.departmentType & ReqDepartment.Information && !informationDepartments.includes(this.department)) informationDepartments.push(this.department);
    }
    ckeyDepartments.set(ckey(this.department), this.department);
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.listening = false;
    this.updateIcon();
  }

  override destroy() {
    this.radio?.qdel();
    this.radio = null;
    consoles.delete(this);
    super.destroy();
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override updateIconState() {
    this.lightRange = this.stat & NOPOWER ? 0 : 1.4;
    this.lightPower = 0.7;
    this.lightColor = "#34D352";
    if (this.open) this.iconState = this.hackState ? "req_comp_rewired" : "req_comp_open";
    else if (this.stat & NOPOWER) this.iconState = "req_comp_off";
    else if (this.emergency || this.newMessagePriority === ReqPriority.Extreme) this.iconState = "req_comp3";
    else if (this.newMessagePriority === ReqPriority.High) this.iconState = "req_comp2";
    else if (this.newMessagePriority === ReqPriority.Normal) this.iconState = "req_comp1";
    else this.iconState = "req_comp0";
  }

  /** With the panel open there's no screen to show */
  override attackHand(user: Mob) {
    if (this.open) return true;
    user.setMachine(this);
    openUI(user, this);
    return true;
  }

  uiTitle() {
    return `${this.department} Requests Console`;
  }

  /** ui_interact(): the screens. Showing the main menu drops the announcement authentication, and viewing the messages
   * marks every console of the department read */
  uiData(user: Mob) {
    let dat = "";
    const back = (label = "<< Back") => `${link("setScreen", label, { screen: ReqScreen.Main })}<BR>`;
    switch (this.screen) {
      case ReqScreen.Main:
        this.announceAuth = false;
        if (this.newMessagePriority === ReqPriority.Normal) dat += "<div class='notice'>There are new messages</div><BR>";
        else if (this.newMessagePriority === ReqPriority.High) dat += "<div class='notice'>There are new <b>PRIORITY</b> messages</div><BR>";
        else if (this.newMessagePriority === ReqPriority.Extreme) dat += "<div class='notice'>There are new <b>EXTREME PRIORITY</b> messages</div><BR>";
        dat += `${link("setScreen", "View Messages", { screen: ReqScreen.ViewMsgs })}<BR><BR>`;
        dat += `${link("setScreen", "Request Assistance", { screen: ReqScreen.ReqAssistance })}<BR>`;
        dat += `${link("setScreen", "Request Supplies", { screen: ReqScreen.ReqSupplies })}<BR>`;
        dat += `${link("setScreen", "Relay Anonymous Information", { screen: ReqScreen.Relay })}<BR><BR>`;
        if (!this.emergency) {
          dat += `${link("emergency", "Emergency: Security", { emergency: ReqEmergency.Security })}<BR>`;
          dat += `${link("emergency", "Emergency: Engineering", { emergency: ReqEmergency.Engineering })}<BR>`;
          dat += `${link("emergency", "Emergency: Medical", { emergency: ReqEmergency.Medical })}<BR><BR>`;
        } else dat += `<B><font color='red'>${this.emergency} has been dispatched to this location.</font></B><BR><BR>`;
        if (this.announcementConsole) dat += `${link("setScreen", "Send Station-wide Announcement", { screen: ReqScreen.Announce })}<BR><BR>`;
        dat += this.silent ? `Speaker ${link("setSilent", "OFF", { silent: 0 })}` : `Speaker ${link("setSilent", "ON", { silent: 1 })}`;
        break;
      case ReqScreen.ReqAssistance:
        dat += "Which department do you need assistance from?<BR><BR>" + this.departmentsTable(assistanceDepartments);
        break;
      case ReqScreen.ReqSupplies:
        dat += "Which department do you need supplies from?<BR><BR>" + this.departmentsTable(suppliesDepartments);
        break;
      case ReqScreen.Relay:
        dat += "Which department would you like to send information to?<BR><BR>" + this.departmentsTable(informationDepartments);
        break;
      case ReqScreen.Sent:
        dat += `<span class='good'>Message sent.</span><BR><BR>${back()}`;
        break;
      case ReqScreen.Err:
        dat += `<span class='bad'>An error occurred.</span><BR><BR>${back()}`;
        break;
      case ReqScreen.ViewMsgs: {
        for (const C of consoles) {
          if (C.department !== this.department) continue;
          C.newMessagePriority = ReqPriority.None;
          C.updateIcon();
        }
        this.newMessagePriority = ReqPriority.None;
        this.updateIcon();
        // The most recent at the top
        for (const msg of [...this.messages].reverse()) dat += `<div class='block'>${msg}</div>`;
        dat += `<BR>${back("<< Back to Main Menu")}`;
        break;
      }
      case ReqScreen.Authenticate:
        dat += "<B>Message Authentication</B><BR><BR>";
        dat += `<b>Message for ${this.toDepartment}: </b>${this.message}<BR><BR>`;
        dat += "<div class='notice'>You may authenticate your message now by scanning your ID or your stamp</div><BR>";
        dat += `<b>Validated by:</b> ${this.msgVerified || "<i>Not Validated</i>"}<br>`;
        dat += `<b>Stamped by:</b> ${this.msgStamped || "<i>Not Stamped</i>"}<br><br>`;
        dat += `${link("send", "Send Message")}<BR>`;
        dat += `<BR>${back("<< Discard Message")}`;
        break;
      case ReqScreen.Announce: {
        dat += "<h3>Station-wide Announcement</h3>";
        dat += this.announceAuth ? "<div class='notice'>Authentication accepted</div><BR>" : "<div class='notice'>Swipe your card to authenticate yourself</div><BR>";
        dat += `<b>Message: </b>${this.message || "<i>No Message</i>"}<BR>`;
        dat += `${link("writeAnnouncement", `${this.message ? "Edit" : "Write"} Message`)}<BR><BR>`;
        const adminGhost = user.isType("/mob/dead") && user.hasUnlimitedAccess();
        dat += (this.announceAuth || adminGhost) && this.message ? `${link("sendAnnouncement", "Announce Message")}<BR>` : "<span class='linkOff'>Announce Message</span><BR>";
        dat += `<BR>${back()}`;
        break;
      }
    }
    return { html: dat };
  }

  /** departments_table(): every department of the list but its own, at normal or high priority (extreme once rewired) */
  private departmentsTable(departments: string[]) {
    let dat = "<table width='100%'>";
    for (const dpt of departments) {
      if (dpt === this.department) continue;
      dat += "<tr>";
      dat += `<td width='55%'>${dpt}</td>`;
      dat += `<td width='45%'>${link("write", "Normal", { write: ckey(dpt), priority: ReqPriority.Normal })} ${link("write", "High", { write: ckey(dpt), priority: ReqPriority.High })}`;
      if (this.hackState) dat += link("write", "EXTREME", { write: ckey(dpt), priority: ReqPriority.Extreme });
      dat += "</td></tr>";
    }
    dat += "</table>";
    dat += `<BR>${link("setScreen", "<< Back", { screen: ReqScreen.Main })}<BR>`;
    return dat;
  }

  /** Topic() */
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (cluwneDenied(user, "the requests console")) return false;
    user.setMachine(this);
    addFingerprint(this, user);
    switch (action) {
      case "write": {
        const write = rejectBadText(String(params.write ?? ""));
        if (!write) break;
        // write holds the ckey of the receiving department
        this.toDepartment = ckey(write);
        if (!ckeyDepartments.has(this.toDepartment)) break;
        const newMessage = rejectBadText(await prompts.text(user, "Awaiting Input", "Write your message:", MAX_MESSAGE_LEN))?.slice(0, MAX_MESSAGE_LEN);
        if (!newMessage) break;
        this.toDepartment = ckeyDepartments.get(this.toDepartment)!;
        this.message = newMessage;
        this.screen = ReqScreen.Authenticate;
        // A reply from a received message has no priority, and clamps up to normal
        this.priority = Math.min(Math.max(Number(params.priority) || 0, ReqPriority.Normal), ReqPriority.Extreme);
        break;
      }
      case "writeAnnouncement": {
        const newMessage = rejectBadText(await prompts.text(user, "Awaiting Input", "Write your message:", MAX_MESSAGE_LEN))?.slice(0, MAX_MESSAGE_LEN);
        if (newMessage) {
          this.message = newMessage;
          this.priority = ReqPriority.Normal;
        } else {
          this.message = "";
          this.announceAuth = false;
          this.screen = ReqScreen.Main;
        }
        break;
      }
      case "sendAnnouncement": {
        if (!this.announcementConsole) return false;
        if (user instanceof Living) this.message = treatMessage(user, this.message);
        minorAnnounce(this.message, `${this.department} Announcement:`);
        world.events.emit("newsArticle", this.message, this.department, "Station Announcements");
        log(LogCategory.Say, `${user.ckey ?? user.name} station announcement from ${this.name}: ${this.message}`);
        const T = user.getTurf();
        messageAdmins(`${user.ckey ?? user.name} has made a station announcement from ${this.name} at ${T?.area.name ?? "nowhere"} (${user.x},${user.y},${user.z}).`);
        this.announceAuth = false;
        this.message = "";
        this.screen = ReqScreen.Main;
        break;
      }
      case "emergency": {
        if (this.emergency) break;
        let freq = 0;
        switch (Number(params.emergency)) {
          case ReqEmergency.Security:
            freq = FREQS.Security;
            this.emergency = "Security";
            break;
          case ReqEmergency.Engineering:
            freq = FREQS.Engineering;
            this.emergency = "Engineering";
            break;
          case ReqEmergency.Medical:
            freq = FREQS.Medical;
            this.emergency = "Medical";
            break;
        }
        if (freq && this.radio) {
          this.radio.setFrequency(freq);
          broadcast(this.radio, this, `${this.emergency} emergency in ${this.department}!!`, "galactic_common", freq);
          this.updateIcon();
          this.addTimer(() => this.clearEmergency(), 3000);
        }
        break;
      }
      case "send": {
        if (!this.message || !this.toDepartment || !this.priority) break;
        // The original's `"cargobay" || "mining"` is only ever "cargobay": mining gets no heads-up
        const notifyFreq: Record<string, number> = { bridge: FREQS.Command, medbay: FREQS.Medical, science: FREQS.Science, engineering: FREQS.Engineering, security: FREQS.Security, cargobay: FREQS.Supply };
        const done = sendRcSignal(this, {
          sender: this.department,
          recDpt: this.toDepartment,
          sendDpt: this.department,
          message: this.message,
          verified: this.msgVerified,
          stamped: this.msgStamped,
          priority: this.priority,
          notifyFreq: notifyFreq[ckey(this.toDepartment)],
        });
        this.screen = done ? ReqScreen.Sent : ReqScreen.Err;
        break;
      }
      case "setScreen": {
        const setScreen = Math.min(Math.max(Number(params.screen) || 0, ReqScreen.Main), ReqScreen.Announce) as ReqScreen;
        if (setScreen === ReqScreen.Main) {
          this.toDepartment = this.msgVerified = this.msgStamped = this.message = "";
          this.priority = -1;
        } else if (setScreen === ReqScreen.Announce && !this.announcementConsole) return false;
        this.screen = setScreen;
        break;
      }
      case "setSilent":
        this.silent = !!Number(params.silent);
        break;
    }
    updateUIs(this);
    return true;
  }

  /** say_mod(): it blares its extreme alerts */
  sayVerb(input: string) {
    return input.endsWith("!!!") ? "blares" : null;
  }

  clearEmergency() {
    this.emergency = null;
    this.updateIcon();
  }

  /** createmessage(): filed with a reply link to the sending department, announced unless silenced (never for extreme
   * priority), and told to the department's radio channel */
  createMessage(source: string, sourceDepartment: string, message: string, msgVerified: string, msgStamped: string, priority: ReqPriority, radioFreq: number) {
    let sending = `${message}<br>`;
    if (msgVerified) sending += `${msgVerified}<br>`;
    if (msgStamped) sending += `${msgStamped}<br>`;
    const linkedSender = sourceDepartment ? link("write", sourceDepartment, { write: ckey(sourceDepartment) }) : source || "unknown";
    const authentic = msgVerified || msgStamped ? " (Authenticated)" : "";
    let alert = `Message from ${source}${authentic}`;
    let silenced = this.silent;
    let header = `<b>From:</b> ${linkedSender} Received: ${stationTime(world.time)}<BR>`;
    switch (priority) {
      case ReqPriority.Normal:
        if (this.newMessagePriority < ReqPriority.Normal) {
          this.newMessagePriority = ReqPriority.Normal;
          this.updateIcon();
        }
        break;
      case ReqPriority.High:
        header = `<span class='bad'>High Priority</span><BR>${header}`;
        alert = `PRIORITY Alert from ${source}${authentic}`;
        if (this.newMessagePriority < ReqPriority.High) {
          this.newMessagePriority = ReqPriority.High;
          this.updateIcon();
        }
        break;
      case ReqPriority.Extreme:
        header = `<span class='bad'>!!!Extreme Priority!!!</span><BR>${header}`;
        alert = `EXTREME PRIORITY Alert from ${source}${authentic}`;
        silenced = false;
        if (this.newMessagePriority < ReqPriority.Extreme) {
          this.newMessagePriority = ReqPriority.Extreme;
          this.updateIcon();
        }
        break;
    }
    this.messages.push(`${header}${sending}`);
    if (!silenced) {
      this.playSound("sound/machines/twobeep_high.ogg", 50, true);
      this.say(alert);
    }
    if (radioFreq && this.radio) {
      this.radio.setFrequency(radioFreq);
      broadcast(this.radio, this, `${alert}: <i>${message}</i>`, "galactic_common", radioFreq);
    }
    updateUIs(this);
  }

  override attackBy(item: Item, user: Mob) {
    if (item.isTool("crowbar")) {
      user.toChat(`<span class='notice'>You ${this.open ? "close" : "open"} the maintenance panel.</span>`);
      this.open = !this.open;
      this.updateIcon();
      return true;
    }
    if (item.isTool("screwdriver")) {
      if (this.open) {
        this.hackState = !this.hackState;
        user.toChat(this.hackState ? "<span class='notice'>You modify the wiring.</span>" : "<span class='notice'>You reset the wiring.</span>");
        this.updateIcon();
      } else user.toChat("<span class='warning'>You must open the maintenance panel first!</span>");
      return true;
    }
    const ID = (item as Item & { getId?(): { registeredName: string | null; assignment: string | null; access: number[] } | null }).getId?.();
    if (ID) {
      if (this.screen === ReqScreen.Authenticate) {
        this.msgVerified = `<font color='green'><b>Verified by ${ID.registeredName} (${ID.assignment})</b></font>`;
        updateUIs(this);
      }
      if (this.screen === ReqScreen.Announce) {
        this.announceAuth = ID.access.includes(ACCESS.rc_announce);
        if (!this.announceAuth) user.toChat("<span class='warning'>You are not authorized to send announcements!</span>");
        updateUIs(this);
      }
      return true;
    }
    if (item.isType("/obj/item/stamp")) {
      if (this.screen === ReqScreen.Authenticate) {
        this.msgStamped = `<span class='boldnotice'>Stamped with the ${item.name}</span>`;
        updateUIs(this);
      }
      return true;
    }
    return super.attackBy(item, user);
  }
}

registerType("/obj/machinery/requests_console", RequestsConsole);
