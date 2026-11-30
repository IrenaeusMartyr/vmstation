// Requests consoles. Message other departments, request help or supplies, verify with your ID or stamp it,
// shout for security, and (heads only) make a station announcement. Ported from machinery/requests_console.dm
import { cluwneDenied } from "../cluwne";
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER } from "./machinery";
import { Radio, FREQS, broadcast } from "../radio";
import { openUI, updateUIs, type UIHost } from "../ui";
import { minorAnnounce, messageAdmins } from "../announce";
import { ACCESS } from "../access";
import { stationTime } from "../util";
import { log, LogCategory } from "../../log";

export enum ReqPriority {
  None = 0,
  Normal = 1,
  High = 2,
  Extreme = 3,
}
/** Original departmentType bitflags */
const DEP_ASSISTANCE = 1;
const DEP_SUPPLIES = 2;
const DEP_INFORMATION = 4;

interface ReqMessage {
  from: string;
  fromDept: string;
  text: string;
  verified: string;
  stamped: string;
  priority: ReqPriority;
  time: string;
}

/** department name -> radio channel that gets a heads-up when it gets a message */
const NOTIFY_FREQ: Record<string, number> = {
  bridge: FREQS.Command, medbay: FREQS.Medical, science: FREQS.Science, engineering: FREQS.Engineering,
  security: FREQS.Security, cargobay: FREQS.Supply, mining: FREQS.Supply,
};
const ckey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const consoles = new Set<RequestsConsole>();

export class RequestsConsole extends Machinery implements UIHost {
  override type = "/obj/machinery/requests_console";
  /** Set by the messaging server (machinery/message_server.ts): did it go out, and did it arrive */
  static messageRoute: ((from: RequestsConsole, entry: { sendDpt: string; recDpt: string; message: string; stamp: string; idAuth: string; priority: string }) => { done: boolean; delivered: boolean }) | null = null;
  department = "Unknown";
  departmentType = 0;
  messages: ReqMessage[] = [];
  newMessagePriority = ReqPriority.None;
  silent = false;
  announcementConsole = false;
  open = false;
  hackState = false;
  /** The message being written + its auth stamps */
  draft = { to: "", text: "", priority: ReqPriority.Normal, verified: "", stamped: "" };
  announceAuth = false;
  emergency: string | null = null;
  radio: Radio | null = null;
  uiKind = "requests";
  uiSize: [number, number] = [460, 480];

  override initialize() {
    super.initialize();
    this.name = `${this.department} requests console`;
    consoles.add(this);
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.listening = false;
    this.updateIcon();
  }
  override qdel() {
    consoles.delete(this);
    super.qdel();
  }
  override updateIconState() {
    this.lightRange = this.stat & NOPOWER ? 0 : 1.4;
    this.lightColor = "#34D352";
    if (this.open) this.iconState = this.hackState ? "req_comp_rewired" : "req_comp_open";
    else if (this.stat & NOPOWER) this.iconState = "req_comp_off";
    else if (this.emergency || this.newMessagePriority === ReqPriority.Extreme) this.iconState = "req_comp3";
    else this.iconState = `req_comp${this.newMessagePriority}`;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("crowbar")) {
      this.open = !this.open;
      user.toChat(`<span class='notice'>You ${this.open ? "open" : "close"} the maintenance panel.</span>`);
      this.updateIcon();
      return true;
    }
    if (item.isTool("screwdriver")) {
      if (!this.open) return user.toChat("<span class='warning'>You must open the maintenance panel first!</span>"), true;
      this.hackState = !this.hackState;
      user.toChat(`<span class='notice'>You ${this.hackState ? "modify" : "reset"} the wiring.</span>`);
      this.updateIcon();
      return true;
    }
    const id = (item as Item & { getId?: () => { registeredName: string | null; assignment: string | null; access: number[] } | null }).getId?.();
    if (id) {
      this.draft.verified = `Verified by ${id.registeredName ?? "Unknown"} (${id.assignment ?? "Unknown"})`;
      this.announceAuth = this.announcementConsole && (id.access.includes(ACCESS.rc_announce) || this.hackState);
      if (this.announcementConsole && !this.announceAuth) user.toChat("<span class='warning'>You are not authorized to send announcements!</span>");
      updateUIs(this);
      return true;
    }
    if (item.isType("/obj/item/stamp")) {
      this.draft.stamped = `Stamped with the ${item.name}`;
      updateUIs(this);
      return true;
    }
    return super.attackBy(item, user);
  }

  uiData() {
    const others = [...consoles].filter((c) => c !== this && !c.destroyed);
    const depts = (flag: number) => [...new Set(others.filter((c) => c.departmentType & flag).map((c) => c.department))].sort();
    return {
      department: this.department,
      messages: this.messages,
      assistance: depts(DEP_ASSISTANCE),
      supplies: depts(DEP_SUPPLIES),
      information: depts(DEP_INFORMATION),
      draft: this.draft,
      silent: this.silent,
      announcementConsole: this.announcementConsole,
      announceAuth: this.announceAuth,
      emergency: this.emergency,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "read":
        this.newMessagePriority = ReqPriority.None;
        this.updateIcon();
        return true;
      case "silent":
        this.silent = !this.silent;
        return true;
      case "clearAuth":
        this.draft.verified = this.draft.stamped = "";
        this.announceAuth = false;
        return true;
      case "send": {
        if (cluwneDenied(user, "the requests console")) return false;
        const to = String(params.to ?? "");
        const text = String(params.text ?? "").trim().slice(0, 1024);
        const priority = Math.max(ReqPriority.Normal, Math.min(ReqPriority.Extreme, Number(params.priority) || ReqPriority.Normal)) as ReqPriority;
        if (!text || !to) return false;
        const targets = [...consoles].filter((c) => !c.destroyed && ckey(c.department) === ckey(to) && c.isOperational());
        log(LogCategory.Game, `${user.ckey} sent a requests console message from ${this.department} to ${to}: ${text}`);
        // Out through telecomms to the messaging server, which logs it for the message monitor
        const route = RequestsConsole.messageRoute?.(this, {
          sendDpt: this.department, recDpt: to, message: text,
          stamp: this.draft.stamped || "Unstamped", idAuth: this.draft.verified || "Unauthenticated",
          priority: priority === ReqPriority.Extreme ? "Extreme" : priority === ReqPriority.High ? "High" : "Normal",
        }) ?? { done: true, delivered: true };
        const sent = route.done && targets.length > 0;
        if (route.delivered) for (const c of targets) c.receive(this.department, text, this.draft.verified, this.draft.stamped, priority);
        user.toChat(sent ? "<span class='notice'>Message delivered.</span>" : "<span class='warning'>NOTICE: No server detected! Message not delivered.</span>");
        this.draft = { to: "", text: "", priority: ReqPriority.Normal, verified: "", stamped: "" };
        return true;
      }
      case "announce": {
        if (cluwneDenied(user, "the requests console")) return false;
        if (!this.announcementConsole || !this.announceAuth) return false;
        const text = String(params.text ?? "").trim().slice(0, 1024);
        if (!text) return false;
        minorAnnounce(text, `${this.department} Announcement:`);
        world.events.emit("newsArticle", text, this.department, "Station Announcements");
        log(LogCategory.Say, `${user.ckey} station announcement from ${this.department}: ${text}`);
        messageAdmins(`${user.ckey} has made a station announcement from ${this.name} at ${this.x},${this.y},${this.z}.`);
        this.announceAuth = false;
        return true;
      }
      case "emergency": {
        if (this.emergency) return false;
        const kind = String(params.kind);
        const freq = kind === "Security" ? FREQS.Security : kind === "Engineering" ? FREQS.Engineering : kind === "Medical" ? FREQS.Medical : 0;
        if (!freq || !this.radio) return false;
        this.emergency = kind;
        broadcast(this.radio, this, `${kind} emergency in ${this.department}!!`, "galactic_common", freq);
        this.updateIcon();
        this.addTimer(() => {
          this.emergency = null;
          this.updateIcon();
        }, 3000); // 5 minutes
        return true;
      }
    }
    return false;
  }

  receive(fromDept: string, text: string, verified: string, stamped: string, priority: ReqPriority) {
    const authentic = verified || stamped ? " (Authenticated)" : "";
    const alert = priority === ReqPriority.Extreme ? `EXTREME PRIORITY Alert from ${fromDept}${authentic}` : priority === ReqPriority.High ? `PRIORITY Alert from ${fromDept}${authentic}` : `Message from ${fromDept}${authentic}`;
    this.messages.unshift({ from: fromDept, fromDept, text, verified, stamped, priority, time: stationTime(world.time) });
    if (this.messages.length > 50) this.messages.length = 50;
    if (priority > this.newMessagePriority) this.newMessagePriority = priority;
    this.updateIcon();
    if (!this.silent || priority === ReqPriority.Extreme) {
      this.playSound("sound/machines/twobeep_high.ogg", 50, true);
      this.say(alert);
    }
    const freq = NOTIFY_FREQ[ckey(this.department)];
    if (freq && this.radio) broadcast(this.radio, this, `${alert}: ${text}`, "galactic_common", freq);
    updateUIs(this);
  }
}

registerType("/obj/machinery/requests_console", RequestsConsole);
