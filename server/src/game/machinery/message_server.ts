// The messaging server, its signals and its monitor. Ported from machinery/telecomms/machines/message_server.dm and
// machinery/telecomms/computers/message.dm. PDA and requests console messages go out to the receivers as messaging
// signals, and the bus hands them to a messaging server, which logs them and passes them on to the hub and
// broadcasters. A message nobody logs never arrives. The message monitor reads (and deletes, and forges) those logs,
// if you know the decryption key printed on the paper next to it
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { Computer } from "./computer";
import { Telecomms } from "./telecomms";
import { SubspaceSignal, telecommsList, type SignalData } from "../broadcasting";
import { FREQ_COMMON } from "../communications";
import { openUI, updateUIs, registerUI, type UIHost } from "../ui";
import type { Picture } from "../items/camera";
import type { Pda } from "../items/pda";
import { allPdas, getViewablePdas } from "../pda_messenger";
import { Paper, paperFromHtml } from "../items/paperwork";
import { rcRouting, deliverRcSignal, ReqPriority, type RcSignal } from "./requests";
import { recordHooks } from "./consoles";
import { AI, Cyborg } from "../mobs/silicon";
import { isMalfAi } from "../antag/traitor";
import { pick, rand, stationTime } from "../util";
import { prompts } from "../input";
import { MAX_MESSAGE_LEN } from "../speech";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import type { Overlay } from "@vmstation/shared";

const MESSAGE_SERVER_FUNCTIONING_MESSAGE = "This is an automated message. The messaging system is functioning correctly.";
const e = escapeHtml;

/** /datum/data_pda_msg */
export interface PdaLog {
  id: number;
  sender: string;
  recipient: string;
  message: string;
  /** attached photo */
  picture: Picture | null;
}
/** /datum/data_rc_msg */
export interface RcLog {
  id: number;
  sendDpt: string;
  recDpt: string;
  message: string;
  stamp: string;
  idAuth: string;
  priority: string;
}
let nextLogId = 1;

/** /datum/data_pda_msg/New() */
function newPdaLog(paramRec: string | null, paramSender: string | null, paramMessage: string | null, paramPhoto: Picture | null = null): PdaLog {
  const M: PdaLog = { id: nextLogId++, recipient: paramRec || "Unspecified", sender: paramSender || "Unspecified", message: paramMessage || "Blank", picture: paramPhoto };
  pdaLogs.set(M.id, M);
  return M;
}
/** The logged messages, for their photo links */
const pdaLogs = new Map<number, PdaLog>();

/** /datum/data_pda_msg/Topic(): the attached photo */
registerUI("pdaphoto", (p, _action, params) => showPdaPhoto(p, pdaLogs.get(Number(params.log))));
function showPdaPhoto(p: Parameters<Parameters<typeof registerUI>[1]>[0], M: PdaLog | undefined) {
  if (!M?.picture || !p.mob) return;
  p.openWindow({ id: "pdaphoto", kind: "browse", title: "PDA Photo", width: M.picture.w * 32, height: M.picture.h * 32, data: { html: "<canvas data-picture='pda_photo.png' width='192'></canvas>", pictures: { "pda_photo.png": M.picture } } });
}

/** /datum/data_rc_msg/New() */
function newRcLog(paramRec?: string, paramSender?: string, paramMessage?: string, paramStamp?: string, paramIdAuth?: string, paramPriority?: number): RcLog {
  let priority = "Normal";
  if (paramPriority) {
    switch (paramPriority) {
      case ReqPriority.Normal:
        priority = "Normal";
        break;
      case ReqPriority.High:
        priority = "High";
        break;
      case ReqPriority.Extreme:
        priority = "Extreme";
        break;
      default:
        priority = "Undetermined";
    }
  }
  return { id: nextLogId++, recDpt: paramRec || "Unspecified", sendDpt: paramSender || "Unspecified", message: paramMessage || "Blank", stamp: paramStamp || "Unstamped", idAuth: paramIdAuth || "Unauthenticated", priority };
}

/** /datum/signal/subspace/messaging: goes to a message server instead of a telecomms server */
export class MessagingSignal extends SubspaceSignal {
  override serverType = "/obj/machinery/telecomms/message_server";
  /** the log entry the message server made of it */
  logged: PdaLog | RcLog | null = null;

  constructor(initSource: Atom, initData: SignalData) {
    super(initData);
    this.frequency = FREQ_COMMON;
    this.source = initSource;
    const T = initSource.getTurf();
    this.levels = [T?.z ?? 0];
    if (!("reject" in this.data)) this.data.reject = true;
  }

  override copy(): MessagingSignal {
    const Ctor = this.constructor as new (s: Atom, d: SignalData) => MessagingSignal;
    const copy = new Ctor(this.source!, { ...this.data });
    copy.original = this;
    copy.levels = this.levels;
    return copy;
  }
}

/** /datum/signal/subspace/messaging/pda */
export class PdaMessagingSignal extends MessagingSignal {
  get targets(): string[] {
    return (this.data.targets as string[] | undefined) ?? [];
  }

  /** format_target() */
  formatTarget(): string {
    if (this.targets.length > 1) return "Everyone";
    return this.targets[0];
  }

  /** format_message(): the message in quotes, with a link to its photo once logged */
  formatMessage(): string {
    if (this.logged && this.data.photo) return `"${this.data.message}" (<a href='#' data-action='ui' data-ui='pdaphoto' data-act='photo' data-log='${this.logged.id}'>Photo</a>)`;
    return `"${this.data.message}"`;
  }

  override broadcast() {
    // Can only go through if a message server logs it
    if (!this.logged) return;
    for (const P of [...allPdas()]) {
      if (this.targets.includes(`${P.owner} (${P.ownjob})`)) P.receiveMessage(this);
    }
  }
}

/** /datum/signal/subspace/messaging/rc */
export class RcMessagingSignal extends MessagingSignal {
  override broadcast() {
    // Like /pda, only if logged
    if (!this.logged) return;
    deliverRcSignal(this.data.rc as RcSignal);
  }
}

export class MessageServer extends Telecomms {
  override type = "/obj/machinery/telecomms/message_server";
  pdaMsgs: PdaLog[] = [];
  rcMsgs: RcLog[] = [];
  /** null on the mapped preset: a random key is made at round start */
  decryptkey: string | null = "password";
  /** Initialize adds world.time to it, then it becomes 0 when that time has passed and the machine works (15 minutes) */
  calibrating = 9000;

  override initialize() {
    super.initialize();
    if (!this.decryptkey) this.decryptkey = generateKey();
    if (this.calibrating) {
      this.calibrating += world.time;
      this.say(`Calibrating... Estimated wait time: ${rand(3, 9)} minutes.`);
      this.pdaMsgs.push(newPdaLog("System Administrator", "system", `This is an automated message. System calibration started at ${stationTime(world.time)}`));
    } else this.pdaMsgs.push(newPdaLog("System Administrator", "system", MESSAGE_SERVER_FUNCTIONING_MESSAGE));
  }

  override destroy() {
    // Monitors aren't in the telecomms list, so this never finds one
    for (const monitor of telecommsList) if (monitor instanceof MessageMonitor && monitor.linkedServer === this) monitor.linkedServer = null;
    super.destroy();
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.calibrating) out.push("<span class='warning'>It's still calibrating.</span>");
    return out;
  }

  override process(seconds: number): unknown {
    super.process(seconds);
    if (this.calibrating && this.calibrating <= world.time) {
      this.calibrating = 0;
      this.pdaMsgs.push(newPdaLog("System Administrator", "system", MESSAGE_SERVER_FUNCTIONING_MESSAGE));
    }
    return undefined;
  }

  override receiveInformation(signal: SubspaceSignal, _machineFrom: Telecomms | null) {
    // can't log non-message signals
    if (!(signal instanceof MessagingSignal) || !signal.data.message || !this.on || this.calibrating) return;
    // log the signal
    if (signal instanceof PdaMessagingSignal) {
      const M = newPdaLog(signal.formatTarget(), `${signal.data.name} (${signal.data.job})`, String(signal.data.message), (signal.data.photo as Picture | undefined) ?? null);
      this.pdaMsgs.push(M);
      signal.logged = M;
    } else if (signal instanceof RcMessagingSignal) {
      const rc = signal.data.rc as RcSignal;
      const M = newRcLog(rc.recDpt, rc.sendDpt, rc.message, rc.stamped, rc.verified, rc.priority);
      signal.logged = M;
      // don't log messages not from a department but allow them to work
      if (rc.sendDpt) this.rcMsgs.push(M);
    }
    signal.data.reject = false;
    // pass it along to either the hub or the broadcaster
    if (!this.relayInformation(signal, "/obj/machinery/telecomms/hub")) this.relayInformation(signal, "/obj/machinery/telecomms/broadcaster");
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.calibrating) o.push({ icon: this.icon, state: "message_server_calibrate" });
    return o;
  }
}

/** GenerateKey(): three words mashed together, like "drunkclown7" */
function generateKey() {
  return pick(["the", "if", "of", "as", "in", "a", "you", "from", "to", "an", "too", "little", "snow", "dead", "drunk", "rosebud", "duck", "al", "le"])
    + pick(["diamond", "beer", "mushroom", "assistant", "clown", "captain", "twinkie", "security", "nuke", "small", "big", "escape", "yellow", "gloves", "monkey", "engine", "nuclear", "ai"])
    + pick(["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]);
}

/** The message servers in GLOB.telecomms_list, in the order they were made */
const servers = () => telecommsList.filter((a): a is MessageServer => a instanceof MessageServer);

// Requests console messages, the same way
rcRouting.route = (source, rc) => {
  const signal = new RcMessagingSignal(source, { message: rc.message, rc });
  signal.sendToReceivers();
  return !!signal.data.done;
};

// The security records console's citations: an automated message to every PDA its owner has
recordHooks.notify = (source, name, job, owner, text) => {
  for (const P of [...allPdas()]) {
    if (P.owner !== owner) continue;
    const signal = new PdaMessagingSignal(source, { name, job, message: text, targets: [`${P.owner} (${P.ownjob})`], automated: 1 });
    signal.sendToReceivers();
    log(LogCategory.Pda, `(PDA: Citation Server) sent "${text}" to ${signal.formatTarget()}`);
  }
};

// ---- the message monitor console ----
enum MonitorScreen {
  Main = 0,
  Logs = 1,
  Hacked = 2,
  CustomMsg = 3,
  RequestLogs = 4,
}
const NOSERVER = "<span class='alert'>ALERT: No server detected.</span>";
const INCORRECTKEY = "<span class='warning'>ALERT: Incorrect decryption key!</span>";
const DEFAULTMSG = "<span class='notice'>Welcome. Please select an option.</span>";
const REBOOTMSG = "<span class='warning'>%$&(£: Critical %$$@ Error // !RestArting! <lOadiNg backUp iNput ouTput> - ?pLeaSe wAit!</span>";
const BINARY = "0100001001110010011101010111010001100101001011010110011001101111011100100110001101101001011011100110011100100000011001100110111101110010001000000111001101100101011100100111011001100101011100100010000001101011011001010111100100101110";

function link(label: string, act: string, params: Record<string, unknown> = {}) {
  return `<a href='#' data-act='${e(act)}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
}

/** stripped_input(): trimmed and HTML-encoded */
const stripInput = (text: string | null) => e(text ?? "").trim().slice(0, MAX_MESSAGE_LEN);

/** Malf AIs and emagged borgs can brute-force the key (hack_software) */
function hasHackSoftware(m: Mob) {
  return (m instanceof Cyborg && m.emagged) || (m instanceof AI && isMalfAi(m));
}

export class MessageMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/message_monitor";
  uiKind = "browse";
  uiSize: [number, number] = [700, 700];
  linkedServer: MessageServer | null = null;
  screen = MonitorScreen.Main;
  hacking = false;
  message = "<span class='notice'>System bootup complete. Please select an option.</span>";
  auth = false;
  customSender = "System Administrator";
  customRecipient: Pda | null = null;
  customJob = "Admin";
  customMessage = "This is a test, please ignore.";

  lateInitialize() {
    this.linkedServer ??= servers()[0] ?? null;
  }
  serverDown() {
    const s = this.linkedServer;
    return !s || s.destroyed || !!(s.stat & (NOPOWER | BROKEN));
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  override attackBy(item: import("../../engine/item").Item, user: Mob) {
    // Stops people from just unscrewing the monitor and putting it back to get it working again
    if (this.emagged && item.isTool("screwdriver")) {
      user.toChat("<span class='warning'>It is too hot to mess with!</span>");
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    if (!this.linkedServer) {
      user?.toChat("<span class='notice'>A no server error appears on the screen.</span>");
      return false;
    }
    this.emagged = true;
    this.screen = MonitorScreen.Hacked;
    doSparks(5, true, this);
    // The key comes out on a scrambled printout, which makes emagging it hard to get away with
    const paper = world.spawn<MonitorKey>("/obj/item/paper/monitorkey", this.getTurf());
    paper.print(this.linkedServer);
    paper.info += `\n\n${paperFromHtml("<font color='red'>£%@%(*$%&(£&?*(%&£/{}</font>")}`;
    this.addTimer(() => {
      this.emagged = false;
      updateUIs(this);
    }, 100 * (this.linkedServer.decryptkey?.length ?? 8));
    this.message = REBOOTMSG;
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    if (this.hacking || this.emagged) this.message = REBOOTMSG;
    const s = this.linkedServer;
    const power = s && s.on ? "<font color='green'>[On]</font>" : "<font color='red'>[Off]</font>";
    // the original's font tag is missing its closing bracket
    let dat = `<center><font color='blue'${this.message}</font></center>`;
    if (this.auth) dat += `<h4><dd>${link("&#09;<font color='green'>[Authenticated]</font>", "auth")}&#09;/ Server Power: ${link(power, "active")}</h4>`;
    else dat += `<h4><dd>${link("&#09;<font color='red'>[Unauthenticated]</font>", "auth")}&#09;/ Server Power: <u>${power}</u></h4>`;
    if (this.hacking || this.emagged) this.screen = MonitorScreen.Hacked;
    else if (!this.auth || this.serverDown()) {
      if (this.serverDown()) this.message = NOSERVER;
      this.screen = MonitorScreen.Main;
    }
    switch (this.screen) {
      case MonitorScreen.Main: {
        let i = 0;
        dat += `<dd>${link(`&#09;${++i}. Link To A Server`, "find")}</dd>`;
        if (this.auth) {
          if (this.serverDown()) dat += "<dd><a>&#09;ERROR: Server not found!</a><br></dd>";
          else {
            dat += `<dd>${link(`&#09;${++i}. View Message Logs `, "view_logs")}<br></dd>`;
            dat += `<dd>${link(`&#09;${++i}. View Request Console Logs `, "view_requests")}<br></dd>`;
            dat += `<dd>${link(`&#09;${++i}. Clear Message Logs`, "clear_logs")}<br></dd>`;
            dat += `<dd>${link(`&#09;${++i}. Clear Request Console Logs`, "clear_requests")}<br></dd>`;
            dat += `<dd>${link(`&#09;${++i}. Set Custom Key`, "pass")}<br></dd>`;
            dat += `<dd>${link(`&#09;${++i}. Send Admin Message`, "msg")}<br></dd>`;
          }
        } else for (let n = ++i; n <= 7; n++) dat += `<dd><font color='blue'>&#09;${n}. ---------------</font><br></dd>`;
        if (hasHackSoftware(user)) dat += `<dd>${link("<i><font color='Red'>*&@#. Bruteforce Key</font></i>", "hack")}<br></dd>`;
        else dat += "<br>";
        if (!this.auth) dat += "<br><hr><dd><span class='notice'>Please authenticate with the server in order to show additional options.</span>";
        else dat += "<br><hr><dd><span class='warning'>Reg, #514 forbids sending messages to a Head of Staff containing Erotic Rendering Properties.</span>";
        break;
      }
      case MonitorScreen.Logs: {
        dat += `<center>${link("Back", "back")} - ${link("Refresh", "refresh")}</center><hr>`;
        dat += "<table border='1' width='100%'><tr><th width='5%'>X</th><th width='15%'>Sender</th><th width='15%'>Recipient</th><th width='300px'>Message</th></tr>";
        for (const m of (s?.pdaMsgs ?? []).slice(0, 3000)) {
          dat += `<tr><td width='5%'><center>${link("<span style='color: rgb(255,0,0)'>X</span>", "delete_logs", { id: m.id })}</center></td><td width='15%'>${e(m.sender)}</td><td width='15%'>${e(m.recipient)}</td><td width='300px'>${e(m.message)}${m.picture ? ` ${link("(Photo)", "photo", { id: m.id })}` : ""}</td></tr>`;
        }
        dat += "</table>";
        break;
      }
      case MonitorScreen.Hacked:
        if (user instanceof AI || user instanceof Cyborg) {
          dat += "Brute-forcing for server key.<br> It will take 20 seconds for every character that the password has.";
          dat += "In the meantime, this console can reveal your true intentions if you let someone access it. Make sure no humans enter the room during that time.";
        } else dat += BINARY.match(/.{1,55}/g)!.join("<br>");
        break;
      case MonitorScreen.CustomMsg: {
        const who = this.customRecipient ? e(this.customRecipient.owner ?? "?") : "NONE";
        dat += `<center>${link("Back", "back")} - ${link("Reset", "select", { what: "Reset" })}</center><hr>`;
        dat += `<table border='1' width='100%'><tr><td width='20%'>${link("Sender", "select", { what: "Sender" })}</td>`;
        dat += `<td width='20%'>${link("Sender's Job", "select", { what: "RecJob" })}</td>`;
        dat += `<td width='20%'>${link("Recipient", "select", { what: "Recepient" })}</td>`;
        dat += `<td width='300px'>${link("Message", "select", { what: "Message" })}</td></tr>`;
        dat += `<tr><td width='20%'>${this.customSender}</td><td width='20%'>${this.customJob}</td><td width='20%'>${who}</td><td width='300px'>${this.customMessage}</td></tr>`;
        dat += `</table><br><center>${link("Send", "select", { what: "Send" })}</center>`;
        break;
      }
      case MonitorScreen.RequestLogs: {
        dat += `<center>${link("Back", "back")} - ${link("Refresh", "refresh")}</center><hr>`;
        dat += "<table border='1' width='100%'><tr><th width='5%'>X</th><th width='15%'>Sending Dep.</th><th width='15%'>Receiving Dep.</th><th width='300px'>Message</th><th width='15%'>Stamp</th><th width='15%'>ID Auth.</th><th width='15%'>Priority.</th></tr>";
        for (const r of (s?.rcMsgs ?? []).slice(0, 3000)) {
          dat += `<tr><td width='5%'><center>${link("<span style='color: rgb(255,0,0)'>X</span>", "delete_requests", { id: r.id })}</center></td><td width='15%'>${e(r.sendDpt)}</td><td width='15%'>${e(r.recDpt)}</td><td width='300px'>${e(r.message)}</td><td width='15%'>${e(r.stamp)}</td><td width='15%'>${e(r.idAuth)}</td><td width='15%'>${e(r.priority)}</td></tr>`;
        }
        dat += "</table>";
        break;
      }
    }
    this.message = DEFAULTMSG;
    return { html: dat };
  }
  /** Topic(). Every action ends by showing the screen again */
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const needServer = () => {
      if (this.serverDown()) {
        this.message = NOSERVER;
        return false;
      }
      return true;
    };
    switch (action) {
      case "auth":
        if (!needServer()) break;
        if (this.auth) {
          this.auth = false;
          this.screen = MonitorScreen.Main;
        } else {
          const dkey = (await prompts.text(user, "", "Please enter the decryption key.", MAX_MESSAGE_LEN))?.trim();
          if (dkey) {
            if (this.linkedServer?.decryptkey === dkey) this.auth = true;
            else this.message = INCORRECTKEY;
          }
        }
        break;
      case "active":
        if (needServer() && this.auth) {
          this.linkedServer!.toggled = !this.linkedServer!.toggled;
          this.linkedServer!.updateIcon();
        }
        break;
      case "find": {
        const list = servers();
        if (list.length > 1) {
          // Cancelling the choice unlinks it, and still says it was selected
          const names = list.map((S) => S.name);
          const choice = await prompts.choose(user, "Please select a server.", names);
          this.linkedServer = choice === null ? null : list[names.indexOf(choice)];
          this.message = "<span class='alert'>NOTICE: Server selected.</span>";
        } else if (list.length) {
          this.linkedServer = list[0];
          this.message = "<span class='notice'>NOTICE: Only Single Server Detected - Server selected.</span>";
        } else this.message = NOSERVER;
        break;
      }
      case "view_logs":
        if (needServer() && this.auth) this.screen = MonitorScreen.Logs;
        break;
      case "clear_logs":
        if (needServer() && this.auth) {
          this.linkedServer!.pdaMsgs = [];
          this.message = "<span class='notice'>NOTICE: Logs cleared.</span>";
        }
        break;
      case "clear_requests":
        if (needServer() && this.auth) {
          this.linkedServer!.rcMsgs = [];
          this.message = "<span class='notice'>NOTICE: Logs cleared.</span>";
        }
        break;
      case "pass": {
        if (!needServer() || !this.auth) break;
        const dkey = stripInput(await prompts.text(user, "", "Please enter the decryption key.", MAX_MESSAGE_LEN));
        if (!dkey) break;
        if (this.linkedServer?.decryptkey !== dkey) {
          this.message = INCORRECTKEY;
          break;
        }
        const newkey = ((await prompts.text(user, "", "Please enter the new key (3 - 16 characters max):", MAX_MESSAGE_LEN)) ?? "").trim();
        // Whatever the length, it reports the key set: the warnings are overwritten before anyone sees them
        if (newkey.length > 3 && newkey.length <= 16 && this.linkedServer) this.linkedServer.decryptkey = newkey;
        this.message = "<span class='notice'>NOTICE: Decryption key set.</span>";
        break;
      }
      case "hack": {
        if (!hasHackSoftware(user)) break;
        this.hacking = true;
        this.screen = MonitorScreen.Hacked;
        // with no linked server the original runtimes here, and the console stays hacking for good
        if (!this.linkedServer) return false;
        // 20 seconds for every character of the key. If the server's gone by then, it never finishes
        this.addTimer(() => {
          if (!this.linkedServer || user.destroyed) return;
          this.bruteForce(user);
          updateUIs(this);
        }, 100 * (this.linkedServer.decryptkey?.length ?? 0));
        break;
      }
      case "delete_logs":
        if (this.screen === MonitorScreen.Logs) {
          if (!needServer()) break;
          this.linkedServer!.pdaMsgs = this.linkedServer!.pdaMsgs.filter((m) => m.id !== Number(params.id));
          this.message = "<span class='notice'>NOTICE: Log Deleted!</span>";
        }
        break;
      case "delete_requests":
        if (this.screen === MonitorScreen.RequestLogs) {
          if (!needServer()) break;
          this.linkedServer!.rcMsgs = this.linkedServer!.rcMsgs.filter((m) => m.id !== Number(params.id));
          this.message = "<span class='notice'>NOTICE: Log Deleted!</span>";
        }
        break;
      case "msg":
        if (needServer() && this.auth) this.screen = MonitorScreen.CustomMsg;
        break;
      case "select":
        if (!needServer()) {
          this.screen = MonitorScreen.Main;
          break;
        }
        await this.select(user, String(params.what));
        break;
      case "view_requests":
        if (needServer() && this.auth) this.screen = MonitorScreen.RequestLogs;
        break;
      case "back":
        this.screen = MonitorScreen.Main;
        break;
      case "refresh":
        break;
      case "photo":
        // /datum/data_pda_msg/Topic()
        if (user.client) showPdaPhoto(user.client as never, this.linkedServer?.pdaMsgs.find((m) => m.id === Number(params.id)));
        return false;
      default:
        return false;
    }
    return true;
  }

  /** The fake message's fields, and sending it */
  private async select(user: Mob, what: string) {
    switch (what) {
      case "Reset":
        this.resetMessage();
        break;
      case "Sender":
        this.customSender = stripInput(await prompts.text(user, "", "Please enter the sender's name.", MAX_MESSAGE_LEN)) || this.customSender;
        break;
      case "Recepient": {
        const pdas = getViewablePdas().sort((a, b) => a.name.localeCompare(b.name));
        if (!pdas.length) {
          this.customRecipient = null;
          break;
        }
        const names = pdas.map((P) => P.name);
        const choice = await prompts.choose(user, "Select a PDA from the list.", names);
        this.customRecipient = choice === null ? null : pdas[names.indexOf(choice)];
        break;
      }
      case "RecJob":
        this.customJob = stripInput(await prompts.text(user, "", "Please enter the sender's job.", MAX_MESSAGE_LEN)) || this.customJob;
        break;
      case "Message":
        this.customMessage = stripInput(await prompts.text(user, "", "Please enter your message.", MAX_MESSAGE_LEN)) || this.customMessage;
        break;
      case "Send": {
        if (!this.customSender) this.customSender = "UNKNOWN";
        const to = this.customRecipient;
        if (!to) {
          this.message = "<span class='notice'>NOTICE: No recepient selected!</span>";
          break;
        }
        if (!this.customMessage) {
          this.message = "<span class='notice'>NOTICE: No message entered!</span>";
          break;
        }
        const signal = new PdaMessagingSignal(this, { name: `${this.customSender}`, job: `${this.customJob}`, message: this.customMessage, targets: [`${to.owner} (${to.ownjob})`] });
        // this will log the signal and transmit it to the target
        this.linkedServer!.receiveInformation(signal, null);
        log(LogCategory.Pda, `(PDA: ${this.name} | ${user.name}) sent "${this.customMessage}" to ${signal.formatTarget()}`);
        break;
      }
    }
  }

  /** BruteForce() */
  private bruteForce(user: Mob) {
    if (!this.linkedServer) user.toChat("<span class='warning'>Could not complete brute-force: Linked Server Disconnected!</span>");
    else user.toChat(`<span class='warning'>Brute-force completed! The key is '${e(this.linkedServer.decryptkey ?? "")}'.</span>`);
    this.hacking = false;
    this.screen = MonitorScreen.Main;
  }

  /** ResetMessage() */
  private resetMessage() {
    this.customSender = "System Administrator";
    this.customRecipient = null;
    this.customMessage = "This is a test, please ignore.";
    this.customJob = "Admin";
  }
}

/** The paper next to the console with today's key on it */
export class MonitorKey extends Paper {
  override type = "/obj/item/paper/monitorkey";
  lateInitialize() {
    if (this.info) return;
    const server = servers().find((x) => x.isType("/obj/machinery/telecomms/message_server/preset") && x.decryptkey);
    if (server) this.print(server);
  }
  print(server: MessageServer) {
    this.info = paperFromHtml(`<center><h2>Daily Key Reset</h2></center><br>The new message monitor key is '${server.decryptkey}'.<br>Please keep this a secret and away from the clown.<br>If necessary, change the password to a more secure one.`);
    this.updateIcon();
  }
}

/** A decorational representation of SSblackbox, usually placed alongside the message server */
export class BlackboxRecorder extends Machinery {
  override type = "/obj/machinery/blackbox_recorder";
}

registerType("/obj/machinery/telecomms/message_server", MessageServer);
registerType("/obj/machinery/computer/message_monitor", MessageMonitor);
registerType("/obj/item/paper/monitorkey", MonitorKey);
registerType("/obj/machinery/blackbox_recorder", BlackboxRecorder);
