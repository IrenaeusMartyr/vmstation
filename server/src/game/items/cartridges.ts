// PDA cartridges (items/devices/PDA/cart.dm and virus_cart.dm): the chips that turn a PDA from a pager into a
// records terminal, a bot remote, a power monitor, a custodial locator or (with the right chip) a bomb detonator.
// Each adds menus to its PDA (generate_menu) and answers the links in them (Topic).
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { dirTo } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { Bot, botsList, MULE_BOT } from "../mobs/bots/bot";
import { Mulebot } from "../mobs/bots/mulebot";
import { dataCore, findRecord, sortRecord, type DataRecord } from "../datacore";
import { PowerMonitor } from "../machinery/monitors";
import { Apc } from "../power/apc";
import { Terminal, displayPower } from "../power/power";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { statusDisplays } from "../machinery/status_display";
import { newsNetwork, type FeedChannel } from "../machinery/newscaster";
import { cargo, supplyShuttle } from "../cargo/cargo";
import { ShuttleMode } from "../shuttle/shuttle";
import { isStationLevel } from "../levels";
import { oreSilos } from "../components/remote_materials";
import { siloLogsOf } from "../mining/silo";
import { IntegratedSignaler, sanitizeFrequency, formatFrequency } from "./integrated_signaler";
import { addUplink, uplinkOf } from "../uplink/uplink";
import { stringsFile } from "../strings";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, rejectBadText } from "../util";
import type { Picture } from "./camera";
import type { Pda } from "./pda";

export const CART = {
  SECURITY: 1 << 0,
  ENGINE: 1 << 1,
  ATMOS: 1 << 2,
  MEDICAL: 1 << 3,
  MANIFEST: 1 << 4,
  CLOWN: 1 << 5,
  MIME: 1 << 6,
  JANITOR: 1 << 7,
  REAGENT_SCANNER: 1 << 8,
  NEWSCASTER: 1 << 9,
  REMOTE_DOOR: 1 << 10,
  STATUS_DISPLAY: 1 << 11,
  QUARTERMASTER: 1 << 12,
  HYDROPONICS: 1 << 13,
  DRONEPHONE: 1 << 14,
} as const;

const DIR_TEXT: Record<number, string> = { 1: "north", 2: "south", 4: "east", 8: "west", 5: "northeast", 9: "northwest", 6: "southeast", 10: "southwest" };
/** add_tspace(): padded with spaces after, to a length */
const addTspace = (t: string, n: number) => t.padEnd(n, " ");
/** add_lspace(): padded with spaces before, to a length */
const addLspace = (t: string | number, n: number) => String(t).padStart(n, " ");
/** PDAIMG() */
const pdaImg = (what: string) => `<img class='pda16x16' src='/assets/pda_icons/pda_${what}.png'>`;
/** A link in the PDA window that goes to the cartridge's Topic() */
const cartLink = (label: string, params: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${e(JSON.stringify({ cart: 1, ...params }))}'>${label}</a>`;

/** /obj/item/cartridge */
export class Cartridge extends Item {
  override type = "/obj/item/cartridge";
  radio: IntegratedSignaler | null = null;
  /** Bit flags for cartridge access */
  access = 0;
  remoteDoorId = "";
  /** SEC_BOT | MULE_BOT | FLOOR_BOT | CLEAN_BOT | MED_BOT | FIRE_BOT */
  botAccessFlags = 0;
  /** Enables "Send to All" */
  spamEnabled = 0;
  hostPda: Pda | null = null;
  menu = "";
  /** General, medical and security records */
  active1: DataRecord | null = null;
  active2: DataRecord | null = null;
  active3: DataRecord | null = null;
  powmonitor: PowerMonitor | null = null;
  powermonitors: PowerMonitor[] = [];
  /** For the status displays */
  message1: string | null = null;
  message2: string | null = null;
  currentChannel: string | null = null;
  activeBot: Bot | null = null;
  /** browse_rsc()'d newscaster photos for the PDA window */
  pictures: Record<string, Picture> = {};

  override initialize() {
    super.initialize();
    this.access = Number(initial(this.type, "access") ?? 0) | 0;
    if (this.loc?.isType("/obj/item/pda")) this.hostPda = this.loc as Pda;
    if (this.isType("/obj/item/cartridge/signal") || this.isType("/obj/item/cartridge/rd") || this.isType("/obj/item/cartridge/captain")) this.radio = world.spawn<IntegratedSignaler>("/obj/item/integrated_signaler", this);
  }

  has(flag: number) {
    return (this.access & flag) !== 0;
  }

  /** post_status() */
  private postStatus(command: string, data1: string | null = null, data2: string | null = null) {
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

  /** generate_menu() */
  generateMenu(user: Mob): string {
    const P = this.hostPda;
    if (!P) return "";
    switch (P.mode) {
      case 40: {
        const r = this.radio;
        if (!r) break;
        this.menu = `<h4>${pdaImg("signaler")} Remote Signaling System</h4>`;
        this.menu += `
${cartLink("Send Signal", { choice: "Send Signal" })}<BR>
Frequency:
${cartLink("-", { choice: "Signal Frequency", sfreq: -10 })}
${cartLink("-", { choice: "Signal Frequency", sfreq: -2 })}
${formatFrequency(r.frequency)}
${cartLink("+", { choice: "Signal Frequency", sfreq: 2 })}
${cartLink("+", { choice: "Signal Frequency", sfreq: 10 })}<br>
<br>
Code:
${cartLink("-", { choice: "Signal Code", scode: -5 })}
${cartLink("-", { choice: "Signal Code", scode: -1 })}
${r.code}
${cartLink("+", { choice: "Signal Code", scode: 1 })}
${cartLink("+", { choice: "Signal Code", scode: 5 })}<br>`;
        break;
      }
      case 41:
        this.menu = `<h4>${pdaImg("notes")} Crew Manifest</h4>`;
        this.menu += "Entries cannot be modified from this terminal.<br><br>";
        for (const t of sortRecord(dataCore.general, "name")) this.menu += `${e(String(t.fields.name))} - ${e(String(t.fields.rank))}<br>`;
        this.menu += "<br>";
        break;
      case 42:
        this.menu = `<h4>${pdaImg("status")} Station Status Display Interlink</h4>`;
        this.menu += `[ ${cartLink("Clear", { choice: "Status", statdisp: "blank" })} ]<BR>`;
        this.menu += `[ ${cartLink("Shuttle ETA", { choice: "Status", statdisp: "shuttle" })} ]<BR>`;
        this.menu += `[ ${cartLink("Message", { choice: "Status", statdisp: "message" })} ]`;
        this.menu += `<ul><li> Line 1: ${cartLink(this.message1 ? e(this.message1) : "(none)", { choice: "Status", statdisp: "setmsg1" })}`;
        this.menu += `<li> Line 2: ${cartLink(this.message2 ? e(this.message2) : "(none)", { choice: "Status", statdisp: "setmsg2" })}</ul><br>`;
        this.menu += `[ Alert: ${cartLink("None", { choice: "Status", statdisp: "alert", alert: "default" })} |`;
        this.menu += ` ${cartLink("Red Alert", { choice: "Status", statdisp: "alert", alert: "redalert" })} |`;
        this.menu += ` ${cartLink("Lockdown", { choice: "Status", statdisp: "alert", alert: "lockdown" })} |`;
        this.menu += ` ${cartLink("Biohazard", { choice: "Status", statdisp: "alert", alert: "biohazard" })} ]<BR>`;
        break;
      case 43: {
        this.menu = `<h4>${pdaImg("power")} Power Monitors - Please select one</h4><BR>`;
        this.powmonitor = null;
        this.powermonitors = [];
        const pdaTurf = this.getTurf();
        for (const pMon of world.instancesOf(PowerMonitor)) {
          // functional, on our z-level (limited signal strength), and not a secret one on a ruin
          if (pMon.stat & (NOPOWER | BROKEN)) continue;
          if (pdaTurf?.z !== pMon.z) continue;
          if (pMon.isSecretMonitor) continue;
          this.powermonitors.push(pMon);
        }
        if (!this.powermonitors.length) this.menu += "<span class='danger'>No connection<BR></span>";
        else {
          this.menu += "<FONT SIZE=-1>";
          this.powermonitors.forEach((pMon, i) => (this.menu += `${cartLink(`${e(pMon.name)} - ${e(pMon.getTurf()?.area.name ?? "")} `, { choice: "Power Select", target: i + 1 })}<BR>`));
          this.menu += "</FONT>";
        }
        break;
      }
      case 433: {
        this.menu = `<h4>${pdaImg("power")} Power Monitor </h4><BR>`;
        const net = this.powmonitor?.getPowernet();
        if (!this.powmonitor || !net) this.menu += "<span class='danger'>No connection<BR></span>";
        else {
          const L: Apc[] = [];
          for (const term of net.nodes) if (term instanceof Terminal && term.master instanceof Apc) L.push(term.master);
          this.menu += `<PRE>Location: ${e(this.powmonitor.getTurf()?.area.name ?? "")}<BR>Total power: ${displayPower(net.viewavail)}<BR>Total load:  ${displayPower(net.viewload)}<BR>`;
          this.menu += "<FONT SIZE=-1>";
          if (L.length > 0) {
            this.menu += "Area                           Eqp./Lgt./Env.  Load   Cell<HR>";
            const S = [" Off", "AOff", "  On", " AOn"];
            const chg = ["N", "C", "F"];
            for (const A of L) {
              this.menu += e(addTspace(A.area?.name ?? "", 30).slice(0, 29));
              this.menu += ` ${S[A.equipment]} ${S[A.lighting]} ${S[A.environ]} ${addLspace(displayPower(A.lastusedTotal), 6)}  ${A.cell ? `${addLspace(Math.round(A.cell.percent()), 3)}% ${chg[A.charging]}` : "  N/C"}<BR>`;
            }
          }
          this.menu += "</FONT></PRE>";
        }
        break;
      }
      case 44:
        this.menu = `<h4>${pdaImg("medical")} Medical Record List</h4>`;
        for (const R of sortRecord(dataCore.general, "name")) this.menu += `${cartLink(`${e(String(R.fields.id))}: ${e(String(R.fields.name))}`, { choice: "Medical Records", target: R.fields.id })}<br>`;
        this.menu += "<br>";
        break;
      case 441:
        this.menu = `<h4>${pdaImg("medical")} Medical Record</h4>`;
        this.menu += this.generalRecord();
        this.menu += `<h4>${pdaImg("medical")} Medical Data</h4>`;
        if (this.active2 && dataCore.medical.includes(this.active2)) {
          const F = this.active2.fields;
          this.menu += `Blood Type: ${F.blood_type}<br><br>`;
          this.menu += `Minor Disabilities: ${F.mi_dis}<br>`;
          this.menu += `Details: ${F.mi_dis_d}<br><br>`;
          this.menu += `Major Disabilities: ${F.ma_dis}<br>`;
          this.menu += `Details: ${F.ma_dis_d}<br><br>`;
          this.menu += `Allergies: ${F.alg}<br>`;
          this.menu += `Details: ${F.alg_d}<br><br>`;
          this.menu += `Current Diseases: ${F.cdi}<br>`;
          this.menu += `Details: ${F.cdi_d}<br><br>`;
          this.menu += `Important Notes: ${F.notes}<br>`;
        } else this.menu += "<b>Record Lost!</b><br>";
        this.menu += "<br>";
        break;
      case 45:
        this.menu = `<h4>${pdaImg("cuffs")} Security Record List</h4>`;
        for (const R of sortRecord(dataCore.general, "name")) this.menu += `${cartLink(`${e(String(R.fields.id))}: ${e(String(R.fields.name))}`, { choice: "Security Records", target: R.fields.id })}<br>`;
        this.menu += "<br>";
        break;
      case 451: {
        this.menu = `<h4>${pdaImg("cuffs")} Security Record</h4>`;
        this.menu += this.generalRecord();
        this.menu += `<h4>${pdaImg("cuffs")} Security Data</h4>`;
        if (this.active3 && dataCore.security.includes(this.active3)) {
          const F = this.active3.fields;
          const crimes = (list: typeof F.mi_crim) => {
            let t = `<table style="text-align:center;" border="1" cellspacing="0" width="100%">
<tr>
<th>Crime</th>
<th>Details</th>
<th>Author</th>
<th>Time Added</th>
</tr>`;
            for (const c of list ?? []) t += `<tr><td>${c.crimeName}</td><td>${c.crimeDetails}</td><td>${c.author}</td><td>${c.time}</td></tr>`;
            return `${t}</table>`;
          };
          this.menu += `Criminal Status: ${F.criminal}<br>`;
          this.menu += "<BR>\nMinor Crimes:";
          this.menu += crimes(F.mi_crim);
          this.menu += "<BR>\nMajor Crimes:";
          this.menu += crimes(F.ma_crim);
          this.menu += "<BR>\nImportant Notes:<br>";
          this.menu += `${F.notes}`;
        } else this.menu += "<b>Record Lost!</b><br>";
        this.menu += "<br>";
        break;
      }
      case 47: {
        this.menu = `<h4>${pdaImg("crate")} Supply Record Interlink</h4>`;
        this.menu += "<BR><B>Supply shuttle</B><BR>";
        this.menu += "Location: ";
        const supply = supplyShuttle();
        if (supply?.mode === ShuttleMode.Call) this.menu += `Moving to ${!isStationLevel(supply.z) ? "station" : "CentCom"} (${supply.timeLeft(600)} Mins)`;
        else this.menu += `At ${supply && !isStationLevel(supply.z) ? "CentCom" : "station"}`;
        this.menu += "<BR>Current approved orders: <BR><ol>";
        for (const SO of cargo.shoppinglist) this.menu += `<li>#${SO.id} - ${e(SO.pack.name)} approved by ${e(SO.orderer ?? "")} ${SO.reason ? `(${e(SO.reason)})` : ""}</li>`;
        this.menu += "</ol>";
        this.menu += "Current requests: <BR><ol>";
        for (const SO of cargo.requestlist) this.menu += `<li>#${SO.id} - ${e(SO.pack.name)} requested by ${e(SO.orderer ?? "")}</li>`;
        this.menu += "</ol><font size=\"-3\">Upgrade NOW to Space Parts & Space Vendors PLUS for full remote order control and inventory management.";
        break;
      }
      case 48: {
        this.menu = `<h4>${pdaImg("crate")} Ore Silo Logs</h4>`;
        const silo = oreSilos.default;
        if (silo) {
          const logs = siloLogsOf(silo);
          const len = logs.length;
          let i = 0;
          for (const entry of logs) {
            if (++i > 30) {
              this.menu += "(... older logs not shown ...)";
              break;
            }
            this.menu += `${len - i}. ${entry.formatted}<br><br>`;
          }
          if (i === 0) this.menu += "Nothing!";
        } else this.menu += "<b>No ore silo detected!</b>";
        break;
      }
      case 49: {
        this.menu = `<h4>${pdaImg("bucket")} Persistent Custodial Object Locator</h4>`;
        const cl = this.getTurf();
        if (cl) {
          this.menu += `Current Orbital Location: <b>[${cl.x},${cl.y}]</b>`;
          const locate = (label: string, found: Atom[], extra: (A: Atom) => string) => {
            let ldat = "";
            for (const M of found) {
              const ml = M.getTurf();
              if (!ml || ml.z !== cl.z) continue;
              const here = this.getTurf()!;
              const direction = dirTo(here.x, here.y, ml.x, ml.y);
              ldat += `${label} - <b>[${ml.x},${ml.y} (${(DIR_TEXT[direction] ?? "").toUpperCase()})]</b> - ${extra(M)}<br>`;
            }
            return ldat || "None";
          };
          const volume = (A: Atom) => (A as Atom & { reagents?: { totalVolume: number } | null }).reagents?.totalVolume ?? 0;
          this.menu += "<h4>Located Mops:</h4>";
          this.menu += locate("Mop", [...world.atoms.values()].filter((A) => A.isType("/obj/item/mop") && !A.destroyed), (M) => (volume(M) ? "Wet" : "Dry"));
          this.menu += "<h4>Located Janitorial Cart:</h4>";
          this.menu += locate("Cart", [...world.atoms.values()].filter((A) => A.isType("/obj/structure/janitorialcart") && !A.destroyed), (B) => `Water level: ${volume(B)}/100`);
          this.menu += "<h4>Located Cleanbots:</h4>";
          this.menu += locate("Cleanbot", [...world.mobs].filter((B) => B.isType("/mob/living/simple_animal/bot/cleanbot") && B.stat !== 2), (B) => ((B as Bot).on ? "Online" : "Offline"));
        } else this.menu += "ERROR: Unable to determine current location.";
        this.menu += `<br><br>${cartLink("Refresh GPS Locator", { choice: "49" })}`;
        break;
      }
      case 53: {
        this.menu = `<h4>${pdaImg("notes")} Newscaster Access</h4>`;
        this.menu += `<br> Current Newsfeed: ${cartLink(this.currentChannel ? e(this.currentChannel) : "None", { choice: "Newscaster Switch Channel" })} <br>`;
        const current = this.currentFeed();
        if (!current) {
          this.menu += "<h5> ERROR : NO CHANNEL FOUND </h5>";
          return this.menu;
        }
        this.pictures = {};
        let i = 1;
        for (const msg of current.messages) {
          this.menu += `-${msg.returnBody(-1)} <BR><FONT SIZE=1>[Story by <FONT COLOR='maroon'>${e(msg.returnAuthor(-1))}</FONT>]</FONT><BR>`;
          this.menu += `<b><font size=1>${msg.comments.length} comment${msg.comments.length > 1 ? "s" : ""}</font></b><br>`;
          if (msg.img) {
            this.pictures[`tmp_photo${i}.png`] = msg.img;
            this.menu += `<canvas data-picture='tmp_photo${i}.png' width='180'></canvas><BR>`;
          }
          i++;
          for (const comment of msg.comments) this.menu += `<font size=1><small>${comment.body}</font><br><font size=1><small><small><small>${e(comment.author)} ${comment.timeStamp}</small></small></small></small></font><br>`;
        }
        this.menu += `<br> ${cartLink("Post Message", { choice: "Newscaster Message" })}`;
        break;
      }
      case 54:
        this.menu = `<h4>${pdaImg("medbot")} Bots Interlink</h4>`;
        this.botControl(user);
        break;
      case 99:
        this.menu = `<h5> ERROR : NOT AUTHORIZED ${P.idCard ? "" : "- ID SLOT EMPTY"} </h5>`;
        break;
    }
    return this.menu;
  }

  private generalRecord() {
    let t = "";
    if (this.active1 && dataCore.general.includes(this.active1)) {
      const F = this.active1.fields;
      t += `Name: ${F.name} ID: ${F.id}<br>`;
      t += `Gender: ${F.gender}<br>`;
      t += `Age: ${F.age}<br>`;
      t += `Rank: ${F.rank}<br>`;
      t += `Fingerprint: ${F.fingerprint}<br>`;
      t += `Physical Status: ${F.p_stat}<br>`;
      t += `Mental Status: ${F.m_stat}<br>`;
    } else t += "<b>Record Lost!</b><br>";
    return `${t}<br>`;
  }

  private currentFeed(): FeedChannel | null {
    let current: FeedChannel | null = null;
    for (const chan of newsNetwork.channels) if (chan.channelName === this.currentChannel) current = chan;
    return current;
  }

  /** Topic() */
  async topic(user: Mob, href: Record<string, string>) {
    if (!(user instanceof Living) || !user.canUseTopic(this, !user.isType("/mob/living/silicon"))) {
      user.unsetMachine();
      if (this.hostPda) (await import("../ui")).closeUIFor(user, this.hostPda);
      return;
    }
    const P = this.hostPda;
    switch (href.choice) {
      case "Medical Records":
        this.active1 = findRecord("id", href.target ?? "", dataCore.general);
        if (this.active1) this.active2 = findRecord("id", href.target, dataCore.medical);
        if (P) P.mode = 441;
        if (!this.active2) this.active1 = null;
        break;
      case "Security Records":
        this.active1 = findRecord("id", href.target, dataCore.general);
        if (this.active1) this.active3 = findRecord("id", href.target, dataCore.security);
        if (P) P.mode = 451;
        if (!this.active3) this.active1 = null;
        break;
      case "Send Signal":
        if (this.radio) queueMicrotask(() => this.radio?.sendActivation(user));
        break;
      case "Signal Frequency":
        if (this.radio) this.radio.setFrequency(sanitizeFrequency(this.radio.frequency + Number(href.sfreq)));
        break;
      case "Signal Code":
        if (this.radio) this.radio.code = Math.max(1, Math.min(100, Math.round(this.radio.code + Number(href.scode))));
        break;
      case "Status":
        switch (href.statdisp) {
          case "message":
            this.postStatus("message", this.message1, this.message2);
            break;
          case "alert":
            this.postStatus("alert", href.alert);
            break;
          case "setmsg1":
            this.message1 = rejectBadText(await prompts.text(user, "Enter Message Text", "Line 1", 1024, this.message1 ?? ""), 40);
            break;
          case "setmsg2":
            this.message2 = rejectBadText(await prompts.text(user, "Enter Message Text", "Line 2", 1024, this.message2 ?? ""), 40);
            break;
          default:
            this.postStatus(href.statdisp);
        }
        break;
      case "Power Select":
        this.powmonitor = this.powermonitors[Number(href.target) - 1] ?? null;
        if (P) P.mode = 433;
        break;
      case "Supply Orders":
        if (P) P.mode = 47;
        break;
      case "Newscaster Access":
        if (P) P.mode = 53;
        break;
      case "Newscaster Message": {
        if (!P) break;
        const hostPdaOwnerName = P.idCard ? `${P.idCard.registeredName} (${P.idCard.assignment})` : "Unknown";
        const message = await P.msgInput(user);
        const current = this.currentFeed();
        // no channel picked runtimes here, as in the original
        if (!current) return;
        if (current.locked && current.author !== hostPdaOwnerName) {
          P.mode = 99;
          await P.topic(user, { choice: "Refresh" });
          return;
        }
        newsNetwork.submitArticle(message ?? "", P.owner ?? "", this.currentChannel ?? "");
        await P.topic(user, { choice: String(P.mode) });
        return;
      }
      case "Newscaster Switch Channel":
        if (!P) break;
        this.currentChannel = await P.msgInput(user);
        await P.topic(user, { choice: String(P.mode) });
        return;
    }
    // Bot control, ripped from radios for being laggy and terrible
    if (href.op) {
      switch (href.op) {
        case "control": {
          const B = world.get(Number(href.bot));
          this.activeBot = B instanceof Bot && botsList.has(B) ? B : null;
          break;
        }
        case "botlist":
          this.activeBot = null;
          break;
        case "summon":
          this.activeBot?.botControl("summon", user, P?.getAccess() ?? []);
          break;
        default:
          // Every other bot command goes to the bot itself
          this.activeBot?.botControl(href.op, user);
      }
    }
    // MULEbots need different arguments, as they go through the receiver wire
    if (href.mule && this.activeBot instanceof Mulebot) await this.activeBot.botControl(href.mule, user, [], true);
    if (!P) return;
    P.attackSelf(user);
  }

  /** bot_control() */
  private botControl(user: Mob) {
    const B = this.activeBot;
    if (B) {
      this.menu += `<B>${e(B.name)}</B><BR> Status: (${cartLink(`${pdaImg("refresh")}<i>refresh</i>`, { op: "control", bot: B.id })})<BR>`;
      this.menu += `Model: ${e(B.model)}<BR>`;
      this.menu += `Location: ${e(B.getTurf()?.area.name ?? "")}<BR>`;
      this.menu += `Mode: ${B.getMode()}`;
      if (B.allowPai) {
        this.menu += "<BR>pAI: ";
        const pai = B.paicard?.pai;
        if (pai) {
          this.menu += e(pai.name);
          if (B.coreAllowed(user)) this.menu += ` (${cartLink("<i>eject</i>", { op: "ejectpai" })})`;
        } else this.menu += "<i>none</i>";
      }
      if (B.botType === MULE_BOT && B instanceof Mulebot) {
        const Load = B.load;
        this.menu += `<BR>Current Load: ${!Load ? "<i>none</i>" : `${e(Load.name)} (${cartLink("<i>unload</i>", { mule: "unload" })})`}<BR>`;
        this.menu += `Destination: ${B.destination ? e(B.destination) : "<i>None</i>"} (${cartLink("<i>set</i>", { mule: "destination" })})<BR>`;
        this.menu += `Set ID: ${e(B.suffix)} ${cartLink("<i> Modify</i>", { mule: "setid" })}<BR>`;
        this.menu += `Power: ${B.cell ? B.cell.percent() : 0}%<BR>`;
        this.menu += `Home: ${!B.homeDestination ? "<i>none</i>" : e(B.homeDestination)}<BR>`;
        this.menu += `Delivery Reporting: ${cartLink(B.reportDelivery ? "(<B>On</B>)" : "(<B>Off</B>)", { mule: "report" })}<BR>`;
        this.menu += `Auto Return Home: ${cartLink(B.autoReturn ? "(<B>On</B>)" : "(<B>Off</B>)", { mule: "autoret" })}<BR>`;
        this.menu += `Auto Pickup Crate: ${cartLink(B.autoPickup ? "(<B>On</B>)" : "(<B>Off</B>)", { mule: "autopick" })}<BR><BR>`;
        this.menu += `[${cartLink("Stop", { mule: "stop" })}] `;
        this.menu += `[${cartLink("Proceed", { mule: "go" })}] `;
        this.menu += `[${cartLink("Return Home", { mule: "home" })}]<BR>`;
      } else {
        this.menu += `<BR>[${cartLink("Stop Patrol", { op: "patroloff" })}] `;
        this.menu += `[${cartLink("Start Patrol", { op: "patrolon" })}] `;
        this.menu += `[${cartLink("Summon Bot", { op: "summon" })}]<BR>`;
        this.menu += "Keep an ID inserted to upload access codes upon summoning.";
      }
      this.menu += `<HR>${cartLink(`${pdaImg("back")}Return to bot list`, { op: "botlist" })}`;
    } else {
      this.menu += `<BR>${cartLink(`${pdaImg("refresh")}Scan for active bots`, { op: "botlist" })}<BR><BR>`;
      const zlevel = this.getTurf()?.z;
      let botcount = 0;
      for (const Bot of botsList) {
        // Only switched-on, remotely controllable bots of our types on the same z-level
        if (!Bot.on || Bot.z !== zlevel || Bot.remoteDisabled || !(this.botAccessFlags & Bot.botType)) continue;
        this.menu += `${cartLink(`<b>${e(Bot.name)}</b> (${Bot.getMode()})`, { op: "control", bot: Bot.id })}<BR>`;
        botcount++;
      }
      if (!botcount) this.menu += "No bots found.<BR>";
    }
  }

  /** message_header(): a line the cartridge adds to the top of the messenger */
  messageHeader(): string {
    return "";
  }

  /** message_special(): something added after each messaging target */
  messageSpecial(_target: Pda): string {
    return "";
  }

  /** special(): the cartridge's own abilities */
  async special(_user: Mob, _params: Record<string, string>): Promise<void> {}
}

/** /obj/item/cartridge/virus */
export class VirusCartridge extends Cartridge {
  override type = "/obj/item/cartridge/virus";
  charges = 5;

  /** send_virus() */
  protected sendVirus(_target: Pda | null, _U: Mob) {}

  override messageHeader() {
    return `<b>${this.charges} viral files left.</b><HR>`;
  }

  override messageSpecial(target: Pda) {
    // Sanity check, this shouldn't be possible
    if (!this.loc?.isType("/obj/item/pda")) return "";
    return ` (<a href='#' data-act='topic' data-p='${e(JSON.stringify({ choice: "cart", special: "virus", target: target.id }))}'>*Send Virus*</a>)`;
  }

  override async special(user: Mob, params: Record<string, string>) {
    const P = world.get(Number(params.target));
    this.sendVirus(P?.isType("/obj/item/pda") && !P.destroyed ? (P as Pda) : null, user);
  }

  /** The common start of every send_virus(): out of charges, or no such PDA */
  protected sendable(target: Pda | null, U: Mob): target is Pda {
    if (this.charges <= 0) {
      U.toChat("<span class='notice'>Out of charges.</span>");
      return false;
    }
    if (!target || target.toff) {
      U.toChat("PDA not found.");
      return false;
    }
    this.charges--;
    return true;
  }
}

/** /obj/item/cartridge/virus/clown: honk.exe */
export class ClownCartridge extends VirusCartridge {
  override type = "/obj/item/cartridge/virus/clown";
  protected override sendVirus(target: Pda | null, U: Mob) {
    if (!this.sendable(target, U)) return;
    U.toChat("<span class='notice'>Virus Sent!</span>");
    target.honkamt = rand(15, 20);
  }
}

/** /obj/item/cartridge/virus/mime */
export class MimeCartridge extends VirusCartridge {
  override type = "/obj/item/cartridge/virus/mime";
  protected override sendVirus(target: Pda | null, U: Mob) {
    if (!this.sendable(target, U)) return;
    U.toChat("<span class='notice'>Virus Sent!</span>");
    target.silent = true;
    target.ttone = "silence";
  }
}

/** /obj/item/cartridge/virus/syndicate: the Detomatix */
export class DetomatixCartridge extends VirusCartridge {
  override type = "/obj/item/cartridge/virus/syndicate";
  protected override sendVirus(target: Pda | null, U: Mob) {
    if (!this.sendable(target, U)) return;
    let difficulty = 0;
    const tc = target.cartridge;
    if (tc) {
      for (let bits = tc.access & (CART.MEDICAL | CART.SECURITY | CART.ENGINE | CART.CLOWN | CART.JANITOR | CART.MANIFEST); bits; bits &= bits - 1) difficulty++;
      // manifest access has extra snowflake difficulty
      if (tc.has(CART.MANIFEST)) difficulty++;
      else difficulty += 2;
    }
    if (target.blocksDetonation() || prob(difficulty * 15)) U.toChat(`<span class='danger'>An error flashes on your ${e(this.name)}.</span>`);
    else {
      log(LogCategory.Attack, `${U.userkey}/(${U.name}) triggered a PDA explosion on ${target.name}${!U.mind?.isAntag() ? " (TRIGGED BY NON-ANTAG)" : ""}`);
      U.toChat("<span class='notice'>Success!</span>");
      target.explode();
    }
  }
}

/** /obj/item/cartridge/virus/frame: the F.R.A.M.E., which plants an uplink */
export class FrameCartridge extends VirusCartridge {
  override type = "/obj/item/cartridge/virus/frame";
  telecrystals = 0;

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/stack/telecrystal")) {
      const n = (item as Item & { amount: number }).amount ?? 1;
      this.telecrystals += n;
      user.unequip(item, true);
      item.qdel();
      user.toChat(`<span class='notice'>You slot ${n} telecrystal${n === 1 ? "" : "s"} into ${e(this.name)}. The next time it's used, it will also give telecrystals.</span>`);
      return true;
    }
    return super.attackBy(item, user, params);
  }

  protected override sendVirus(target: Pda | null, U: Mob) {
    if (!this.sendable(target, U)) return;
    const lockCode = `${rand(100, 999)} ${pick(stringsFile("phonetic_alphabet.txt"))}`;
    U.toChat(`<span class='notice'>Virus Sent!  The unlock code to the target is: ${e(lockCode)}</span>`);
    let hiddenUplink = uplinkOf(target);
    if (!hiddenUplink) {
      hiddenUplink = addUplink(target);
      hiddenUplink.unlockCode = lockCode;
    }
    // Temporarily hide the PDA's crystals, so you can't steal telecrystals
    else hiddenUplink.hiddenCrystals += hiddenUplink.telecrystals;
    hiddenUplink.telecrystals = this.telecrystals;
    this.telecrystals = 0;
    hiddenUplink.active = true;
  }
}

registerType("/obj/item/cartridge", Cartridge);
registerType("/obj/item/cartridge/virus", VirusCartridge);
registerType("/obj/item/cartridge/virus/clown", ClownCartridge);
registerType("/obj/item/cartridge/virus/mime", MimeCartridge);
registerType("/obj/item/cartridge/virus/syndicate", DetomatixCartridge);
registerType("/obj/item/cartridge/virus/frame", FrameCartridge);
