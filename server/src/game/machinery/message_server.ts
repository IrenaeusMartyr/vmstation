// The messaging server and its monitor. Ported from machinery/telecomms/machines/message_server.dm and
// machinery/telecomms/computers/message.dm. PDA and requests console messages go out through the receivers,
// and the bus hands them to a messaging server, which logs them and passes them on to the hub and
// broadcasters. A message nobody logs never arrives. The message monitor reads (and deletes, and forges)
// those logs, if you know the decryption key printed on the paper next to it
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { Computer } from "./computer";
import { Telecomms, Receiver, Hub, Bus, Broadcaster, hasTelecomms } from "./telecomms";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Pda } from "../items/items";
import { Paper } from "../items/paperwork";
import { rcRouting } from "./requests";
import { recordHooks } from "./consoles";
import { AI, Cyborg } from "../mobs/silicon";
import { isMalfAi } from "../antag/traitor";
import { pick, rand, stationTime } from "../util";
import { prompts } from "../input";
import { MAX_MESSAGE_LEN } from "../speech";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";

const FREQ_COMMON = 1459;
const FUNCTIONING = "This is an automated message. The messaging system is functioning correctly.";
const e = escapeHtml;

export interface PdaLog {
  id: number;
  sender: string;
  recipient: string;
  message: string;
}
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

export class MessageServer extends Telecomms {
  override type = "/obj/machinery/telecomms/message_server";
  pdaMsgs: PdaLog[] = [];
  rcMsgs: RcLog[] = [];
  /** null on the mapped preset: a random key is made at round start */
  decryptkey: string | null = "password";
  /** deciseconds of calibration before it works (15 minutes), counted from when it was built */
  calibrating = 9000;
  override initialize() {
    super.initialize();
    if (!this.decryptkey) this.decryptkey = generateKey();
    if (this.calibrating) {
      this.calibrating += world.time;
      this.say(`Calibrating... Estimated wait time: ${rand(3, 9)} minutes.`);
      this.logPda("System Administrator", "system", `This is an automated message. System calibration started at ${stationTime(world.time)}`);
    } else this.logPda("System Administrator", "system", FUNCTIONING);
  }
  /**
   * Only map-loaded machines get here. A plain server mapped in without the preset's settings (MiniStation)
   * would never link to the bus and would calibrate for the first 15 minutes, so treat it as one that has
   * been running all along
   */
  override lateInitialize() {
    if (!this.autolinkers.length) this.autolinkers = ["messaging"];
    super.lateInitialize();
    if (this.calibrating) {
      this.calibrating = 0;
      this.pdaMsgs = [];
      this.logPda("System Administrator", "system", FUNCTIONING);
    }
  }
  isCalibrating() {
    if (this.calibrating && this.calibrating <= world.time) {
      this.calibrating = 0;
      this.logPda("System Administrator", "system", FUNCTIONING);
      this.updateIcon();
    }
    return this.calibrating > 0;
  }
  logPda(recipient: string, sender: string, message: string) {
    const entry = { id: nextLogId++, sender, recipient, message };
    this.pdaMsgs.push(entry);
    return entry;
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.isCalibrating()) out.push("<span class='warning'>It's still calibrating.</span>");
    return out;
  }
}

/** GenerateKey(): three words mashed together, like "drunkclown7" */
function generateKey() {
  return pick(["the", "if", "of", "as", "in", "a", "you", "from", "to", "an", "too", "little", "snow", "dead", "drunk", "rosebud", "duck", "al", "le"])
    + pick(["diamond", "beer", "mushroom", "assistant", "clown", "captain", "twinkie", "security", "nuke", "small", "big", "escape", "yellow", "gloves", "monkey", "engine", "nuclear", "ai"])
    + pick(["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]);
}

const servers = () => [...world.instancesOf(MessageServer)].filter((a) => !a.destroyed);
const working = (s: MessageServer) => s.on && !s.isCalibrating();

export interface MessageRoute {
  /** it reached a broadcaster (signal.data["done"]) */
  done: boolean;
  /** the messaging server that logged it; without one nothing gets delivered */
  server: MessageServer | null;
}

/**
 * send_to_receivers() for a messaging signal: receivers hearing the source's z -> (hub ->) bus -> messaging
 * server (logs it) -> hub -> broadcasters. A bus with no server sends it straight on, unlogged
 */
export function routeMessage(source: Atom): MessageRoute {
  // No telecomms on this map at all: messages just work, like radios do
  if (!hasTelecomms()) return { done: true, server: null };
  const out: MessageRoute = { done: false, server: null };
  const z = source.getTurf()?.z ?? source.z;
  const reachBroadcaster = (from: Telecomms) => {
    const hubs = from.linked(Hub, FREQ_COMMON);
    if (hubs.some((h) => h.linked(Broadcaster).length > 0)) out.done = true;
    else if (from.linked(Broadcaster).length) out.done = true;
  };
  const viaBus = (bus: Bus) => {
    const ms = bus.linked(MessageServer).find(working);
    if (ms) {
      out.server ??= ms;
      reachBroadcaster(ms);
    } else reachBroadcaster(bus);
  };
  for (const a of [...world.instancesOf(Receiver)]) {
    if (!a.on || !a.listens(FREQ_COMMON)) continue;
    const hubs = a.linked(Hub, FREQ_COMMON);
    const hears = a.z === z || hubs.some((h) => h.linked(Telecomms).some((r) => r.type.includes("/relay") && r.z === z));
    if (!hears) continue;
    if (hubs.length) for (const h of hubs) h.linked(Bus, FREQ_COMMON).forEach(viaBus);
    else a.linked(Bus, FREQ_COMMON).forEach(viaBus);
  }
  return out;
}

// PDA messages: logged by the server, delivered only if logged
Pda.messageRoute = (from, target, text) => {
  const r = routeMessage(from);
  const logged = !hasTelecomms() || !!r.server;
  r.server?.logPda(`${target.owner} (${target.ownjob})`, `${from.owner} (${from.ownjob})`, text);
  return { done: r.done, delivered: logged };
};

// Requests console messages, same route. Messages that don't come from a department aren't logged, but still go out
rcRouting.route = (from, signal) => {
  const r = routeMessage(from);
  const priorities: Record<number, string> = { 1: "Normal", 2: "High", 3: "Extreme" };
  if (r.server && signal.sendDpt) r.server.rcMsgs.push({
    id: nextLogId++,
    recDpt: signal.recDpt || "Unspecified",
    sendDpt: signal.sendDpt,
    message: signal.message || "Blank",
    stamp: signal.stamped || "Unstamped",
    idAuth: signal.verified || "Unauthenticated",
    priority: signal.priority ? priorities[signal.priority] ?? "Undetermined" : "Normal",
  });
  return { done: r.done, logged: !hasTelecomms() || !!r.server };
};

// Automated PDA messages (security citations): sent from the console, through the server
recordHooks.notify = (source, name, job, owner, text) => {
  const r = routeMessage(source);
  if (hasTelecomms() && !r.server) return;
  for (const a of [...world.instancesOf(Pda)]) {
    if (a.owner !== owner) continue;
    r.server?.logPda(`${a.owner} (${a.ownjob})`, `${name} (${job})`, text);
    a.receiveMessage(name, job, text);
    log(LogCategory.Pda, `(PDA: ${job}) sent "${text}" to ${a.owner}`);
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
    doSparks(5, this);
    // The key comes out on a scrambled printout, which makes emagging it hard to get away with
    const paper = world.spawn<MonitorKey>("/obj/item/paper/monitorkey", this.getTurf());
    paper.print(this.linkedServer);
    paper.info += "<br><br><font color='red'>£%@%(*$%&(£&?*(%&£/{}</font>";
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
    let dat = `<center><font color='blue'>${this.message}</font></center>`;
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
          dat += `<tr><td width='5%'><center>${link("<span style='color: rgb(255,0,0)'>X</span>", "delete_logs", { id: m.id })}</center></td><td width='15%'>${e(m.sender)}</td><td width='15%'>${e(m.recipient)}</td><td width='300px'>${e(m.message)}</td></tr>`;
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
        if (newkey.length > 3 && newkey.length <= 16 && this.linkedServer) {
          this.linkedServer.decryptkey = newkey;
          log(LogCategory.Game, `${user.ckey ?? user.name} changed the message server key`);
        }
        this.message = "<span class='notice'>NOTICE: Decryption key set.</span>";
        break;
      }
      case "hack": {
        if (!hasHackSoftware(user) || !this.linkedServer) break;
        this.hacking = true;
        this.screen = MonitorScreen.Hacked;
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
        const pdas = ([...world.instancesOf(Pda)] as Pda[]).filter((P) => P.owner && !P.hidden).sort((a, b) => a.name.localeCompare(b.name));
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
        // Straight into the server's log and out to the PDA
        this.linkedServer!.logPda(`${to.owner} (${to.ownjob})`, `${this.customSender} (${this.customJob})`, this.customMessage);
        to.receiveMessage(this.customSender, this.customJob, this.customMessage);
        log(LogCategory.Pda, `(PDA: ${this.name} | ${user.name}) sent "${this.customMessage}" to ${to.owner} (${to.ownjob})`);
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
    this.info = `<center><h2>Daily Key Reset</h2></center><br>The new message monitor key is '${server.decryptkey}'.<br>Please keep this a secret and away from the clown.<br>If necessary, change the password to a more secure one.`;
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
