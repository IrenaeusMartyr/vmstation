// The PDA (items/devices/PDA/PDA.dm and PDA_types.dm): the pea-green monochrome lcd of tomorrow. A browse window of
// menus (the hub, the notekeeper, the messenger, the atmospheric scan and whatever the cartridge adds), an ID slot,
// a pen slot, a pAI slot, a flashlight, scanners, and messages sent through the message servers. The silicons'
// built-in PDAs and their message commands are here too.
import { logTalk, LogType } from "../individual_log";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, SuicideDamage, type ItemAttachment } from "../../engine/item";
import { classFor, registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Stat } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { ChatType } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { IdCard } from "./items";
import { Cartridge, CART } from "./cartridges";
import { Photo, type Picture } from "./camera";
import { Paper } from "./paperwork";
import { PdaMessagingSignal } from "../machinery/message_server";
import { openUI, closeUIFor, registerUI, type UIHost } from "../ui";
import { addFingerprint } from "../forensics";
import { addVerb } from "../verbs";
import { prompts } from "../input";
import { healthScan } from "../medical/medical";
import { returnAir } from "../atmos/air";
import { GASES } from "../atmos/gas";
import { alertDrones } from "../mobs/drone";
import type { PodDoor } from "../machinery/doors";
import { parseMarkdown } from "../machinery/newscaster";
import { followLink } from "../mobs/observer";
import { explosion } from "../explosion";
import { hotspotExpose } from "../atmos/air";
import { log, LogCategory } from "../../log";
import { getViewablePdas, cmdSendPdamesg, cmdShowMessageLog, cmdTogglePdaReceiver, cmdTogglePdaSilent, type PdaSilicon } from "../pda_messenger";
import { gibberish, prob, pTheyre, sanitize, stationTimeTimestamp, strippedInput } from "../util";

/** scanmode */
export enum PdaScanner {
  None = 0,
  Medical = 1,
  /** unused */
  Forensics = 2,
  Reagent = 3,
  Halogen = 4,
  Gas = 5,
}
/** 2 MINUTES */
const PDA_SPAM_DELAY = 1200;
const T0C = 273.15;
const PEN_FONT = "Verdana";

/** font_index */
enum PdaFont {
  Mono = 0,
  Share = 1,
  Orbitron = 2,
  Vt = 3,
}
const FONT_MODES: Record<PdaFont, string> = {
  [PdaFont.Mono]: "font-family:monospace;",
  [PdaFont.Share]: "font-family:\"Share Tech Mono\", monospace;letter-spacing:0px;",
  [PdaFont.Orbitron]: "font-family:\"Orbitron\", monospace;letter-spacing:0px; font-size:15px",
  [PdaFont.Vt]: "font-family:\"VT323\", monospace;letter-spacing:1px;",
};
/** The pda_style preference (MONO, SHARE, ORBITRON, VT) */
const STYLE_FONTS: Record<string, PdaFont> = { Monospaced: PdaFont.Mono, "Share Tech Mono": PdaFont.Share, Orbitron: PdaFont.Orbitron, VT323: PdaFont.Vt };

/** The things that slide into the pen slot */
const CONTAINED_ITEM = ["/obj/item/pen", "/obj/item/toy/crayon", "/obj/item/lipstick", "/obj/item/flashlight/pen", "/obj/item/clothing/mask/cigarette"];

/** PDAIMG(): one of the pda_icons */
export const pdaImg = (what: string) => `<img class='pda16x16' src='/assets/pda_icons/pda_${what}.png'>`;

/** Something attached to a PDA that listens to it (the uplink) */
export interface PdaAttachment extends ItemAttachment {
  /** COMSIG_PDA_CHANGE_RINGTONE: true stops the ringtone change */
  ringtoneChanged?(user: Mob, ringtone: string): boolean;
  /** COMSIG_PDA_CHECK_DETONATE: true when it keeps the PDA from being blown up */
  blocksDetonation?(): boolean;
}

/** A link in the PDA's window: Topic() with these params */
export const pdaLink = (label: string, params: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${e(JSON.stringify(params))}'>${label}</a>`;

const typePath = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** /obj/item/pda */
export class Pda extends Item implements UIHost {
  override type = "/obj/item/pda";
  /** String name of owner */
  owner: string | null = null;
  cartridge: Cartridge | null = null;
  /** What menu the PDA shows: 0 is the hub; the rest are built in or the cartridge's */
  mode = 0;
  /** Overlaid for message alerts */
  iconAlert = "pda-r";
  fontIndex = PdaFont.Mono;
  fontMode = FONT_MODES[PdaFont.Mono];
  backgroundColor = "#808000";
  scanmode = PdaScanner.None;
  /** Is the flashlight on? */
  fon = false;
  fLum = 2.3;
  silent = false;
  /** Messenger disabled */
  toff = false;
  /** Current texts. null in the original, which appends as nothing */
  private texts = "";
  get tnote(): string {
    return this.texts;
  }
  set tnote(value: string | null) {
    this.texts = value ?? "";
  }
  lastText = 0;
  lastEveryone = 0;
  lastNoise = 0;
  ttone = "beep";
  /** Honks left from honk.exe */
  honkamt = 0;
  mimeamt = 0;
  note = "Congratulations, your station has chosen the Thinktronic 5230 Personal Data Assistant!";
  notehtml = "";
  /** What's in the notekeeper came from a paper */
  notescanned = false;
  /** Hidden from the PDA list */
  hidden = false;
  emped = 0;
  /** Whether it's been picked up before, for the font and colour from the preferences */
  private beenEquipped = false;
  idCard: IdCard | null = null;
  ownjob: string | null = null;
  pai: Item | null = null;
  /** A scanned photo, sent with the next message */
  picture: Picture | null = null;
  /** The pen, crayon, lipstick, penlight or cigarette in its slot */
  insertedItem: Item | null = null;
  overlaysXOffset = 0;
  underlineFlag = true;
  uiKind = "browse";
  uiSize: [number, number] = [400, 450];

  override initialize() {
    super.initialize();
    if (this.fon) this.lightRange = this.fLum;
    const cart = typePath(initial(this.type, "defaultCartridge"));
    if (cart) this.cartridge = world.spawn<Cartridge>(cart, this);
    this.insertedItem = world.spawn<Item>(typePath(initial(this.type, "insertedItem")) ?? "/obj/item/pen", this);
    this.updateIcon();
  }

  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const deathMessage = (await this.msgInput(user)) || "i ded";
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is sending a message to the Grim Reaper! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.tnote += `<i><b>&rarr; To The Grim Reaper:</b></i><br>${deathMessage}<br>`;
    return SuicideDamage.Brute;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.idCard && !this.insertedItem) return l;
    if (this.idCard) l.push("<span class='notice'>Alt-click to remove the id.</span>");
    if (this.insertedItem && !this.loc?.isTurf()) l.push(`<span class='notice'>Ctrl-click to remove ${e(this.insertedItem.name)}.</span>`);
    return l;
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (this.beenEquipped || !user.client) return;
    const prefs = user.client.prefs;
    this.backgroundColor = String(prefs.pdaColor ?? "#808000");
    this.fontIndex = STYLE_FONTS[String(prefs.pdaStyle)] ?? PdaFont.Mono;
    this.fontMode = FONT_MODES[this.fontIndex];
    this.beenEquipped = true;
  }

  /** update_label() */
  updateLabel() {
    this.name = `PDA-${this.owner} (${this.ownjob})`;
  }

  /** GetAccess() */
  override getAccess(): number[] {
    return this.idCard ? [...this.idCard.access] : [];
  }

  getId() {
    return this.idCard;
  }

  /** COMSIG_PDA_CHECK_DETONATE: COMPONENT_PDA_NO_DETONATE */
  blocksDetonation(): boolean {
    return (this.attachments as PdaAttachment[]).some((attachment) => attachment.blocksDetonation?.());
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    const overlay = (state: string) => o.push({ icon: this.icon, state, px: this.overlaysXOffset });
    if (this.idCard) overlay("id_overlay");
    if (this.insertedItem) overlay("insert_overlay");
    if (this.fon) overlay("light_overlay");
    if (this.pai) overlay((this.pai as Item & { pai?: unknown }).pai ? "pai_overlay" : "pai_off_overlay");
    if (this.alerted) o.push({ icon: this.icon, state: this.iconAlert });
    return o;
  }
  /** add_overlay(icon_alert): until the next update_icon() */
  private alerted = false;
  override updateIcon() {
    this.alerted = false;
    super.updateIcon();
  }

  /** MouseDrop(): dragged onto yourself, it opens */
  mouseDragTo(over: Atom, M: Mob): boolean {
    if (M === over && M instanceof Living && M.canUseTopic(this, true, false, true)) {
      this.attackSelf(M);
      return true;
    }
    return false;
  }

  override attackSelfTk(user: Mob) {
    user.toChat("<span class='warning'>The PDA's capacitive touch screen doesn't seem to respond!</span>");
  }

  override attackSelf(user: Mob): unknown {
    this.interact(user);
    return undefined;
  }

  /** interact() */
  interact(user: Mob) {
    if (!user.isAdvancedToolUser()) {
      user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return;
    }
    user.setMachine(this);
    openUI(user, this);
  }

  uiTitle() {
    return "Personal Data Assistant";
  }

  /** Topic() asks for itself */
  uiCanUse(_user: Mob) {
    return true;
  }

  uiAutoUpdate() {
    return false;
  }

  uiData(user: Mob) {
    const L = pdaLink;
    let dat = `<div style='background:${this.backgroundColor};${this.fontMode}'><style>.pda ul,.pda ol{list-style-type: none;}.pda a, .pda a:link, .pda a:visited, .pda a:active, .pda a:hover { color: #000000;text-decoration:none; }.pda img {border-style:none;}.pda a img{padding-right: 9px;}</style><div class='pda'>`;
    dat += L(`${pdaImg("refresh")}Refresh`, { choice: "Refresh" });
    if (this.cartridge && this.mode === 0) dat += ` | ${L(`${pdaImg("eject")}Eject ${e(this.cartridge.name)}`, { choice: "Eject" })}`;
    if (this.mode) dat += ` | ${L(`${pdaImg("menu")}Return`, { choice: "Return" })}`;
    if (this.mode === 0) {
      dat += "<div align=\"center\">";
      dat += `<br>${L("Toggle Font", { choice: "Toggle_Font" })}`;
      dat += ` | ${L("Change Color", { choice: "Change_Color" })}`;
      dat += ` | ${L("Toggle Underline", { choice: "Toggle_Underline" })}`;
      dat += "</div>";
    }
    dat += "<br>";
    if (!this.owner) {
      dat += "Warning: No owner information entered.  Please swipe card.<br><br>";
      dat += L(`${pdaImg("refresh")}Retry`, { choice: "Refresh" });
    } else dat += this.menu(user);
    dat += "</div></div>";
    if (this.underlineFlag) dat = dat.replaceAll("text-decoration:none", "text-decoration:underline");
    else dat = dat.replaceAll("text-decoration:underline", "text-decoration:none");
    const pictures = this.cartridge?.pictures ?? {};
    return { html: dat, pictures };
  }

  private menu(user: Mob) {
    const L = pdaLink;
    const C = this.cartridge;
    let dat = "";
    switch (this.mode) {
      case 0: {
        dat += "<h2>PERSONAL DATA ASSISTANT v.1.2</h2>";
        dat += `Owner: ${e(this.owner ?? "")}, ${e(this.ownjob ?? "")}<br>`;
        dat += `ID: ${L(this.idCard ? `${e(this.idCard.registeredName ?? "")}, ${e(this.idCard.assignment ?? "")}` : "----------", { choice: "Authenticate" })}`;
        dat += `<br>${L(this.idCard ? "Update PDA Info" : "", { choice: "UpdateInfo" })}<br><br>`;
        const now = new Date();
        dat += `${stationTimeTimestamp(world.time)}<br>`;
        dat += `${now.toLocaleString("en-US", { month: "short" })} ${String(now.getDate()).padStart(2, "0")} ${now.getFullYear() + 540}`;
        dat += "<br><br>";
        dat += "<h4>General Functions</h4><ul>";
        dat += `<li>${L(`${pdaImg("notes")}Notekeeper`, { choice: "1" })}</li>`;
        dat += `<li>${L(`${pdaImg("mail")}Messenger`, { choice: "2" })}</li>`;
        if (C) {
          if (C.has(CART.CLOWN)) {
            dat += `<li>${L(`${pdaImg("honk")}Honk Synthesizer`, { choice: "Honk" })}</li>`;
            dat += `<li>${L(`${pdaImg("honk")}Sad Trombone`, { choice: "Trombone" })}</li>`;
          }
          if (C.has(CART.MANIFEST)) dat += `<li>${L(`${pdaImg("notes")}View Crew Manifest`, { choice: "41" })}</li>`;
          if (C.has(CART.STATUS_DISPLAY)) dat += `<li>${L(`${pdaImg("status")}Set Status Display`, { choice: "42" })}</li>`;
          dat += "</ul>";
          if (C.has(CART.ENGINE)) dat += `<h4>Engineering Functions</h4><ul><li>${L(`${pdaImg("power")}Power Monitor`, { choice: "43" })}</li></ul>`;
          if (C.has(CART.MEDICAL)) {
            dat += "<h4>Medical Functions</h4><ul>";
            dat += `<li>${L(`${pdaImg("medical")}Medical Records`, { choice: "44" })}</li>`;
            dat += `<li>${L(`${pdaImg("scanner")}${this.scanmode === PdaScanner.Medical ? "Disable" : "Enable"} Medical Scanner`, { choice: "Medical Scan" })}</li>`;
            dat += "</ul>";
          }
          if (C.has(CART.SECURITY)) dat += `<h4>Security Functions</h4><ul><li>${L(`${pdaImg("cuffs")}Security Records`, { choice: "45" })}</li></ul>`;
          if (C.has(CART.QUARTERMASTER)) {
            dat += "<h4>Quartermaster Functions:</h4><ul>";
            dat += `<li>${L(`${pdaImg("crate")}Supply Records`, { choice: "47" })}</li>`;
            dat += `<li>${L(`${pdaImg("crate")}Ore Silo Logs`, { choice: "48" })}</li>`;
            dat += "</ul>";
          }
        }
        dat += "</ul>";
        dat += "<h4>Utilities</h4><ul>";
        if (C) {
          if (C.botAccessFlags) dat += `<li>${L(`${pdaImg("medbot")}Bots Access`, { choice: "54" })}</li>`;
          if (C.has(CART.JANITOR)) dat += `<li>${L(`${pdaImg("bucket")}Custodial Locator`, { choice: "49" })}</li>`;
          if (C.radio) dat += `<li>${L(`${pdaImg("signaler")}Signaler System`, { choice: "40" })}</li>`;
          if (C.has(CART.NEWSCASTER)) dat += `<li>${L(`${pdaImg("notes")}Newscaster Access `, { choice: "53" })}</li>`;
          if (C.has(CART.REAGENT_SCANNER)) dat += `<li>${L(`${pdaImg("reagent")}${this.scanmode === PdaScanner.Reagent ? "Disable" : "Enable"} Reagent Scanner`, { choice: "Reagent Scan" })}</li>`;
          if (C.has(CART.ENGINE)) dat += `<li>${L(`${pdaImg("reagent")}${this.scanmode === PdaScanner.Halogen ? "Disable" : "Enable"} Halogen Counter`, { choice: "Halogen Counter" })}</li>`;
          if (C.has(CART.ATMOS)) dat += `<li>${L(`${pdaImg("reagent")}${this.scanmode === PdaScanner.Gas ? "Disable" : "Enable"} Gas Scanner`, { choice: "Gas Scan" })}</li>`;
          if (C.has(CART.REMOTE_DOOR)) dat += `<li>${L(`${pdaImg("rdoor")}Toggle Remote Door`, { choice: "Toggle Door" })}</li>`;
          if (C.has(CART.DRONEPHONE)) dat += `<li>${L(`${pdaImg("dronephone")}Drone Phone`, { choice: "Drone Phone" })}</li>`;
        }
        dat += `<li>${L(`${pdaImg("atmos")}Atmospheric Scan`, { choice: "3" })}</li>`;
        dat += `<li>${L(`${pdaImg("flashlight")}${this.fon ? "Disable" : "Enable"} Flashlight`, { choice: "Light" })}</li>`;
        if (this.pai) {
          if (this.pai.loc !== this) {
            this.pai = null;
            this.updateIcon();
          } else {
            dat += `<li>${L("pAI Device Configuration", { choice: "pai", option: "1" })}</li>`;
            dat += `<li>${L("Eject pAI Device", { choice: "pai", option: "2" })}</li>`;
          }
        }
        dat += "</ul>";
        break;
      }
      case 1:
        dat += `<h4>${pdaImg("notes")} Notekeeper V2.2</h4>`;
        dat += `${L("Edit", { choice: "Edit" })}<br>`;
        if (this.notescanned) dat += "(This is a scanned image, editing it may cause some text formatting to change.)<br>";
        dat += `<HR><font face="${PEN_FONT}">${!this.notehtml ? this.note : this.notehtml}</font>`;
        break;
      case 2: {
        dat += `<h4>${pdaImg("mail")} SpaceMessenger V3.9.6</h4>`;
        dat += `${L(`${pdaImg("bell")}Ringer: ${this.silent ? "Off" : "On"}`, { choice: "Toggle Ringer" })} | `;
        dat += `${L(`${pdaImg("mail")}Send / Receive: ${this.toff ? "Off" : "On"}`, { choice: "Toggle Messenger" })} | `;
        dat += `${L(`${pdaImg("bell")}Set Ringtone`, { choice: "Ringtone" })} | `;
        dat += `${L(`${pdaImg("mail")}Messages`, { choice: "21" })}<br>`;
        if (C) dat += C.messageHeader();
        dat += `<h4>${pdaImg("menu")} Detected PDAs</h4><ul>`;
        let count = 0;
        if (!this.toff) {
          for (const P of getViewablePdas().sort((a, b) => a.name.localeCompare(b.name))) {
            if (P === this) continue;
            dat += `<li>${L(e(P.name), { choice: "Message", target: P.id })}`;
            if (C) dat += C.messageSpecial(P);
            dat += "</li>";
            count++;
          }
        }
        dat += "</ul>";
        if (count === 0) dat += "None detected.<br>";
        else if (C?.spamEnabled) dat += L("Send To All", { choice: "MessageAll" });
        break;
      }
      case 21:
        dat += `<h4>${pdaImg("mail")} SpaceMessenger V3.9.6</h4>`;
        dat += L(`${pdaImg("blank")}Clear Messages`, { choice: "Clear" });
        dat += `<h4>${pdaImg("mail")} Messages</h4>`;
        dat += this.tnote;
        dat += "<br>";
        break;
      case 3: {
        dat += `<h4>${pdaImg("atmos")} Atmospheric Readings</h4>`;
        const T = user.loc;
        if (!T?.isTurf()) dat += "Unable to obtain a reading.<br>";
        else {
          const environment = returnAir(T.getTurf()!);
          const pressure = environment.pressure();
          const totalMoles = environment.totalMoles();
          dat += `Air Pressure: ${Math.round(pressure * 10) / 10} kPa<br>`;
          if (totalMoles) {
            for (const [id, moles] of Object.entries(environment.gases)) {
              const gasLevel = moles / totalMoles;
              if (gasLevel > 0) dat += `${GASES[id]?.name ?? id}: ${Math.round(gasLevel * 100 * 100) / 100}%<br>`;
            }
          }
          dat += `Temperature: ${Math.round(environment.temperature - T0C)}&deg;C<br>`;
        }
        dat += "<br>";
        break;
      }
      default:
        // menu 4 doesn't really exist: it redirects to the hub
        dat += C?.generateMenu(user) ?? "";
    }
    return dat;
  }

  uiAct(user: Mob, _action: string, params: Record<string, unknown>) {
    const href: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) href[k] = String(v);
    if (href.cart) void this.cartridge?.topic(user, href);
    else void this.topic(user, href);
    return false;
  }

  /** Topic() */
  async topic(U: Mob, href: Record<string, string>) {
    if (!(U instanceof Living) || !U.canUseTopic(this, true, false, true) || href.close) {
      U.unsetMachine();
      closeUIFor(U, this);
      return;
    }
    addFingerprint(this, U);
    U.setMachine(this);
    const C = this.cartridge;
    switch (href.choice) {
      // BASIC FUNCTIONS
      case "Refresh":
        break;
      case "Toggle_Font":
        this.fontIndex = ((this.fontIndex + 1) % 4) as PdaFont;
        this.fontMode = FONT_MODES[this.fontIndex];
        break;
      case "Change_Color": {
        const newColor = await prompts.colour(U, this.backgroundColor, "Please enter a color name or hex value (Default is '#808000').", this.backgroundColor);
        if (newColor) this.backgroundColor = newColor;
        break;
      }
      case "Toggle_Underline":
        this.underlineFlag = !this.underlineFlag;
        break;
      case "Return":
        if (this.mode <= 9) this.mode = 0;
        else {
          this.mode = Math.round(this.mode / 10);
          // Fix for cartridges: redirects to the hub
          if (this.mode === 4 || this.mode === 5) this.mode = 0;
        }
        break;
      case "Authenticate":
        this.idCheck(U);
        break;
      case "UpdateInfo":
        if (!this.idCard) break;
        this.ownjob = this.idCard.assignment;
        if (this.idCard.isType("/obj/item/card/id/syndicate")) this.owner = this.idCard.registeredName;
        this.updateLabel();
        break;
      case "Eject":
        if (C) {
          U.putInHands(C);
          U.toChat(`<span class='notice'>You remove ${e(C.name)} from ${e(this.name)}.</span>`);
          this.scanmode = PdaScanner.None;
          C.hostPda = null;
          this.cartridge = null;
          this.updateIcon();
        }
        break;
      // MENU FUNCTIONS
      case "0":
        this.mode = 0;
        break;
      case "1":
        this.mode = 1;
        break;
      case "2":
        this.mode = 2;
        break;
      case "21":
        this.mode = 21;
        break;
      case "3":
        this.mode = 3;
        break;
      case "4":
        this.mode = 0;
        break;
      // MAIN FUNCTIONS
      case "Light":
        this.toggleLight(U);
        break;
      case "Medical Scan":
        if (this.scanmode === PdaScanner.Medical) this.scanmode = PdaScanner.None;
        else if (C?.has(CART.MEDICAL)) this.scanmode = PdaScanner.Medical;
        break;
      case "Reagent Scan":
        if (this.scanmode === PdaScanner.Reagent) this.scanmode = PdaScanner.None;
        else if (C?.has(CART.REAGENT_SCANNER)) this.scanmode = PdaScanner.Reagent;
        break;
      case "Halogen Counter":
        if (this.scanmode === PdaScanner.Halogen) this.scanmode = PdaScanner.None;
        else if (C?.has(CART.ENGINE)) this.scanmode = PdaScanner.Halogen;
        break;
      case "Honk":
        if (!(this.lastNoise && world.time < this.lastNoise + 20)) {
          this.playSound("sound/items/bikehorn.ogg", 50, true);
          this.lastNoise = world.time;
        }
        break;
      case "Trombone":
        if (!(this.lastNoise && world.time < this.lastNoise + 20)) {
          this.playSound("sound/misc/sadtrombone.ogg", 50, true);
          this.lastNoise = world.time;
        }
        break;
      case "Gas Scan":
        if (this.scanmode === PdaScanner.Gas) this.scanmode = PdaScanner.None;
        else if (C?.has(CART.ATMOS)) this.scanmode = PdaScanner.Gas;
        break;
      case "Drone Phone": {
        const alertS = await prompts.choose(U, "Ping Drones: Alert severity level", ["Low", "Medium", "High", "Critical"]);
        const A = U.getTurf()?.area;
        if (A && alertS && !U.destroyed) {
          const msg = `<span class='boldnotice'>NON-DRONE PING: ${e(U.name)}: ${alertS} priority alert in ${e(A.name)}!</span>`;
          alertDrones(msg, true, U);
          U.toChat(msg);
        }
        break;
      }
      // NOTEKEEPER FUNCTIONS
      case "Edit": {
        const raw = await prompts.text(U, this.name, "Please enter message", 3 * 1024, this.note);
        const n = raw === null ? null : strippedInput(raw, 3 * 1024);
        if (U.adjacent(this) && this.loc === U) {
          if (this.mode === 1 && n) {
            this.note = n;
            this.notehtml = parseMarkdown(n, U);
            this.notescanned = false;
          }
        } else {
          closeUIFor(U, this);
          return;
        }
        break;
      }
      // MESSENGER FUNCTIONS
      case "Toggle Messenger":
        this.toff = !this.toff;
        break;
      case "Toggle Ringer":
        this.silent = !this.silent;
        break;
      case "Clear":
        this.tnote = null;
        break;
      case "Ringtone": {
        const t = await prompts.text(U, this.name, "Please enter new ringtone", 1024, this.ttone);
        if (U.adjacent(this) && this.loc === U && t) {
          if ((this.attachments as PdaAttachment[]).some((attachment) => attachment.ringtoneChanged?.(U, t))) {
            closeUIFor(U, this);
            return;
          }
          this.ttone = sanitize(t).slice(0, 19);
        } else {
          closeUIFor(U, this);
          return;
        }
        break;
      }
      case "Message": {
        const P = world.get(Number(href.target));
        await this.createMessage(U, P instanceof Pda && !P.destroyed ? P : null);
        break;
      }
      case "MessageAll":
        await this.sendToAll(U);
        break;
      case "cart":
        if (C) await C.special(U, href);
        else {
          closeUIFor(U, this);
          return;
        }
        break;
      // SYNDICATE FUNCTIONS
      case "Toggle Door":
        if (C?.has(CART.REMOTE_DOOR)) {
          for (const M of world.instancesOf(classFor("/obj/machinery/door/poddoor") as unknown as typeof PodDoor)) {
            if (String(M.mapId) !== C.remoteDoorId) continue;
            if (M.density) void M.open();
            else void M.close();
          }
        }
        break;
      // pAI FUNCTIONS
      case "pai":
        if (!this.pai) break;
        if (href.option === "1") this.pai.attackSelf(U);
        else if (href.option === "2") {
          U.putInHands(this.pai);
          U.toChat(`<span class='notice'>You remove the pAI from the ${e(this.name)}.</span>`);
        }
        break;
      // LINK FUNCTIONS: the cartridge's menus
      default:
        this.mode = Math.max(Number(href.choice) || 0, 0);
    }
    this.afterTopic(U, href);
  }

  /** The end of Topic(): clear the message light, honk.exe, and the window refreshed or closed */
  afterTopic(U: Mob, href: Record<string, string>) {
    if (this.mode === 2 || this.mode === 21) this.updateIcon();
    if (this.honkamt > 0 && prob(60)) {
      this.honkamt--;
      this.playSound("sound/items/bikehorn.ogg", 30, true);
    }
    if (U.machine === this && href.skiprefresh !== "1") this.attackSelf(U);
    else {
      U.unsetMachine();
      closeUIFor(U, this);
    }
  }

  /** remove_id() */
  removeId(user: Mob) {
    if (user.isType("/mob/living/silicon") || !(user instanceof Living) || !user.canUseTopic(this, true, false, true)) return;
    if (!this.idCard) return;
    user.putInHands(this.idCard);
    user.toChat(`<span class='notice'>You remove the ID from the ${e(this.name)}.</span>`);
    this.idCard = null;
    this.updateIcon();
  }

  /** msg_input() */
  async msgInput(U: Mob): Promise<string | null> {
    let t = strippedInput(await prompts.text(U, this.name, "Please enter message", 1024));
    if (!t || this.toff) return null;
    if (!(U instanceof Living) || !U.canUseTopic(this, true)) return null;
    if (this.emped) t = gibberish(t, 100);
    return t;
  }

  /** send_message() */
  async sendMessage(user: Mob, targets: (Atom | null)[], everyone = false) {
    let message = await this.msgInput(user);
    if (!message || !targets.length) return;
    if ((this.lastText && world.time < this.lastText + 10) || (everyone && this.lastEveryone && world.time < this.lastEveryone + PDA_SPAM_DELAY)) return;
    if (prob(1)) message += "\nSent from my PDA";
    const stringTargets: string[] = [];
    for (const P of targets) if (P instanceof Pda && P.owner && P.ownjob) stringTargets.push(`${P.owner} (${P.ownjob})`);
    for (const M of targets) {
      // A reply to a message from a console reaches whoever it was pretending to be
      const monitor = M as (Atom & { customSender?: string; customJob?: string }) | null;
      if (monitor?.isType("/obj/machinery/computer/message_monitor")) stringTargets.push(`${monitor.customSender} (${monitor.customJob})`);
    }
    if (!stringTargets.length) return;
    const signal = new PdaMessagingSignal(this, { name: `${this.owner}`, job: `${this.ownjob}`, message, targets: stringTargets });
    if (this.picture) signal.data.photo = this.picture;
    signal.sendToReceivers();
    // If it didn't reach, note that fact
    if (!signal.data.done) {
      user.toChat("<span class='notice'>ERROR: Server isn't responding.</span>");
      return;
    }
    const targetText = signal.formatTarget();
    this.tnote += `<i><b>&rarr; To ${e(targetText)}:</b></i><br>${signal.formatMessage()}<br>`;
    // Show it to ghosts
    const ghostMessage = `<span class='name'>${e(this.owner ?? "")} </span><span class='game say'>PDA Message</span> --> <span class='name'>${e(targetText)}</span>: <span class='message'>${signal.formatMessage()}</span>`;
    for (const p of world.players) {
      if (!p.mob?.isType("/mob/dead/observer") || p.prefs.ghostPda === false) continue;
      p.toChat(`${followLink(user)} ${ghostMessage}`, ChatType.Pda);
    }
    log(LogCategory.Pda, `${user.userkey}/(${user.name}) (PDA: ${initial(this.type, "name")} to ${targetText}) "${message}"`);
    logTalk(user, message, LogType.Pda, `PDA: ${initial(this.type, "name")} to ${targetText}`);
    user.toChat(`<span class='info'>Message sent to ${e(targetText)}: "${message}"</span>`);
    this.picture = null;
    this.lastText = world.time;
    if (everyone) this.lastEveryone = world.time;
  }

  /** receive_message() */
  receiveMessage(signal: PdaMessagingSignal) {
    const source = signal.source;
    this.tnote += `<i><b>&larr; From ${pdaLink(e(String(signal.data.name ?? "")), { choice: "Message", target: source?.id })} (${e(String(signal.data.job ?? ""))}):</b></i><br>${signal.formatMessage()}<br>`;
    if (!this.silent) {
      this.playSound("sound/machines/twobeep_high.ogg", 50, true);
      this.audibleMessage(`*${e(this.ttone)}*`, 3);
    }
    // Search for the holder of the PDA; maybe it's a pAI
    let L: Living | null = null;
    if (this.loc instanceof Living) L = this.loc;
    else for (let A = this.loc; A; A = A.loc) if (A.isType("/mob/living/silicon")) {
      L = A as Living;
      break;
    }
    if (L && L.stat !== Stat.Unconscious) {
      let reply = `(<a href='#' data-action='ui' data-ui='pda' data-act='topic' data-pda='${this.id}' data-choice='Message' data-skiprefresh='1' data-target='${source?.id ?? ""}'>Reply</a>)`;
      let hrefstart = "";
      let hrefend = "";
      if (L.isType("/mob/living/silicon/ai")) {
        hrefstart = `<a href='#' data-action='ui' data-ui='ai' data-act='track' data-name='${e(String(signal.data.name ?? ""))}'>`;
        hrefend = "</a>";
      }
      if (signal.data.automated) reply = "[Automated Message]";
      L.toChat(`<b>Message from ${hrefstart}${e(String(signal.data.name ?? ""))} (${e(String(signal.data.job ?? ""))})${hrefend}, </b>${signal.formatMessage()} ${reply}`, ChatType.Pda);
    }
    this.updateIcon();
    this.alerted = true;
    this.changed();
  }

  /** send_to_all() */
  async sendToAll(U: Mob) {
    if (this.lastEveryone && world.time < this.lastEveryone + PDA_SPAM_DELAY) {
      U.toChat("<span class='warning'>Send To All function is still on cooldown.</span>");
      return;
    }
    await this.sendMessage(U, getViewablePdas(), true);
  }

  /** create_message() */
  async createMessage(U: Mob, P: Atom | null) {
    await this.sendMessage(U, [P]);
  }

  override altClick(user: Mob) {
    super.altClick(user);
    if (this.idCard) this.removeId(user);
    else this.removePen(user);
    return true;
  }

  override ctrlClick(user: Mob) {
    super.ctrlClick(user);
    // stops the user from dragging the PDA by ctrl-clicking it
    if (this.loc?.isTurf()) return true;
    this.removePen(user);
    return true;
  }

  /** toggle_light() */
  toggleLight(user: Mob) {
    if (user.isType("/mob/living/silicon") || !(user instanceof Living) || !user.canUseTopic(this, true)) return;
    if (this.fon) {
      this.fon = false;
      this.lightRange = 0;
    } else if (this.fLum) {
      this.fon = true;
      this.lightRange = this.fLum;
    }
    this.updateIcon();
  }

  /** remove_pen() */
  removePen(user: Mob) {
    if (user.isType("/mob/living/silicon") || !(user instanceof Living) || !user.canUseTopic(this, true, false, true)) return;
    if (this.insertedItem) {
      const I = this.insertedItem;
      user.putInHands(I);
      user.toChat(`<span class='notice'>You remove ${e(I.name)} from ${e(this.name)}.</span>`);
      this.insertedItem = null;
      this.updateIcon();
    } else user.toChat("<span class='warning'>This PDA does not have a pen in it!</span>");
  }

  /** id_check(): trying to insert or remove an id */
  idCheck(user: Mob, I: IdCard | null = null): boolean {
    if (!I) {
      if (this.idCard && user.contents.includes(this)) {
        this.removeId(user);
        return true;
      }
      const held = user.getActiveHeld();
      if (held instanceof IdCard) I = held;
    }
    if (I?.registeredName) {
      if (!user.transferItemTo(I, this)) return false;
      const oldId = this.idCard;
      this.idCard = I;
        if (oldId) user.putInHands(oldId);
      this.updateIcon();
    }
    return true;
  }

  override attackBy(C: Item, user: Mob, params?: Record<string, unknown>) {
    if (C instanceof Cartridge && !this.cartridge) {
      if (!user.transferItemTo(C, this)) return true;
      this.cartridge = C;
      C.hostPda = this;
      user.toChat(`<span class='notice'>You insert ${e(C.name)} into ${e(this.name)}.</span>`);
      this.updateIcon();
    } else if (C instanceof IdCard) {
      if (!C.registeredName) {
        user.toChat(`<span class='warning'>${e(this.name)} rejects the ID!</span>`);
        return true;
      }
      if (!this.owner) {
        this.owner = C.registeredName;
        this.ownjob = C.assignment;
        this.updateLabel();
        user.toChat("<span class='notice'>Card scanned.</span>");
      } else {
        if (!this.idCheck(user, C)) return true;
        user.toChat(`<span class='notice'>You put the ID into ${e(this.name)}'s slot.</span>`);
        this.updateSelfDialog(user);
        return true;
      }
      this.updateSelfDialog(user);
    } else if (C.isType("/obj/item/paicard") && !this.pai) {
      if (!user.transferItemTo(C, this)) return true;
      this.pai = C;
      user.toChat(`<span class='notice'>You slot ${e(C.name)} into ${e(this.name)}.</span>`);
      this.updateIcon();
      this.updateSelfDialog(user);
    } else if (CONTAINED_ITEM.some((t) => C.isType(t))) {
      if (this.insertedItem) user.toChat(`<span class='warning'>There is already ${e(this.insertedItem.name)} in ${e(this.name)}!</span>`);
      else {
        if (!user.transferItemTo(C, this)) return true;
        user.toChat(`<span class='notice'>You slide ${e(C.name)} into ${e(this.name)}.</span>`);
        this.insertedItem = C;
        this.updateIcon();
      }
    } else if (C instanceof Photo) {
      this.picture = C.picture;
      user.toChat(`<span class='notice'>You scan ${e(C.name)}.</span>`);
    } else return super.attackBy(C, user, params);
    return true;
  }

  /** updateSelfDialog(): the window refreshed for whoever's using it */
  private updateSelfDialog(user: Mob) {
    if (user.machine === this) openUI(user, this);
  }

  override attack(C: Mob, user: Mob): unknown {
    if (!(C instanceof Living) || !C.isType("/mob/living/carbon")) return super.attack(C, user);
    switch (this.scanmode) {
      case PdaScanner.Medical:
        C.visibleMessage(`<span class='alert'>${e(user.name)} has analyzed ${e(C.name)}'s vitals!</span>`);
        healthScan(user, C, 1);
        addFingerprint(this, user);
        break;
      case PdaScanner.Halogen: {
        C.visibleMessage(`<span class='warning'>${e(user.name)} has analyzed ${e(C.name)}'s radiation levels!</span>`);
        user.toChat(`<span class='notice'>Analyzing Results for ${e(C.name)}:</span>`);
        const radiation = (C as Living & { radiation?: number }).radiation ?? 0;
        if (radiation) user.toChat(`<font color='green'>Radiation Level: </font><font color='black'>${radiation}</font>`);
        else user.toChat("<span class='notice'>No radiation detected.</span>");
        break;
      }
    }
    return super.attack(C, user);
  }

  override afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(A, user, proximity, params);
    if (!proximity) return;
    switch (this.scanmode) {
      case PdaScanner.Reagent: {
        const R = (A as Atom & { reagents?: { reagentList: { name: string }[] } | null }).reagents;
        if (R) {
          if (R.reagentList.length > 0) {
            const reagentsLength = R.reagentList.length;
            user.toChat(`<span class='notice'>${reagentsLength} chemical agent${reagentsLength > 1 ? "s" : ""} found.</span>`);
            for (const re of R.reagentList) user.toChat(`<span class='notice'>\t ${e(re.name)}</span>`);
          } else user.toChat(`<span class='notice'>No active chemical agents found in ${e(A.name)}.</span>`);
        } else user.toChat(`<span class='notice'>No significant chemical agents found in ${e(A.name)}.</span>`);
        break;
      }
      case PdaScanner.Gas:
        void A.analyzerAct(user, this);
        break;
    }
    if (!this.scanmode && A instanceof Paper && this.owner) {
      if (!A.info) {
        user.toChat("<span class='warning'>Unable to scan! Paper is blank.</span>");
        return;
      }
      this.notehtml = A.info;
      this.note = e(this.notehtml.replaceAll("<BR>", "[br]").replaceAll("<li>", "[*]").replaceAll("<ul>", "[list]").replaceAll("</ul>", "[/list]"));
      this.notescanned = true;
      user.toChat("<span class='notice'>Paper scanned. Saved to PDA's notekeeper.</span>");
    }
  }

  /** explode() */
  explode() {
    const T = this.getTurf();
    if (this.loc?.isType("/mob")) (this.loc as Mob).toChat(`<span class='userdanger'>Your ${e(this.name)} explodes!</span>`);
    else this.visibleMessage(`<span class='danger'>${e(this.name)} explodes!</span>`, "<span class='warning'>You hear a loud *pop*!</span>");
    if (T) {
      hotspotExpose(T, 700, 125);
      if (this.cartridge?.isType("/obj/item/cartridge/virus/syndicate")) explosion(T, -1, 1, 3, 4);
      else explosion(T, -1, -1, 2, 3);
    }
    this.qdel();
  }

  override destroy() {
    this.idCard?.qdel();
    this.idCard = null;
    this.cartridge?.qdel();
    this.cartridge = null;
    this.pai?.qdel();
    this.pai = null;
    this.insertedItem?.qdel();
    this.insertedItem = null;
    super.destroy();
  }

  /** emp_act(): passed on to what's inside, and the messages come out garbled for a while */
  override empAct(severity: number) {
    super.empAct(severity);
    for (const A of [...this.contents]) A.empAct(severity);
    this.emped += 1;
    this.addTimer(() => (this.emped -= 1), 200 * severity);
  }
}

/** /obj/item/pda/ai: the silicons' built-in PDA, which can't explode and has no screen */
export class AiPda extends Pda {
  override type = "/obj/item/pda/ai";
  override attackSelf(_user: Mob): unknown {
    // For the clown virus
    if (this.honkamt > 0 && prob(60)) {
      this.honkamt--;
      this.loc?.playSound("sound/items/bikehorn.ogg", 30, true);
    }
    return undefined;
  }
  override blocksDetonation() {
    return true;
  }
}

/** /obj/item/pda/captain: too well protected for a detomatix */
export class CaptainPda extends Pda {
  override type = "/obj/item/pda/captain";
  override blocksDetonation() {
    return true;
  }
}

// The Reply link in a received message
registerUI("pda", (p, _action, params) => {
  const P = world.get(Number(params.pda));
  if (!(P instanceof Pda) || !p.mob) return;
  const href: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) href[k] = String(v);
  void P.topic(p.mob, href);
});

// ---- verbs ----
/** The PDA a user has on them (in hand first) */
function carriedPda(M: Mob): Pda | null {
  const held = M.held.find((I): I is Pda => I instanceof Pda);
  if (held) return held;
  const stack: Atom[] = [...M.contents];
  while (stack.length) {
    const A = stack.shift()!;
    if (A instanceof Pda) return A;
    stack.push(...A.contents);
  }
  return null;
}

addVerb({
  name: "verb_toggle_light",
  label: "Toggle Flashlight",
  category: "Object",
  available: (p) => !!p.mob && carriedPda(p.mob) !== null,
  run: (p) => {
    const P = p.mob && carriedPda(p.mob);
    if (P) P.toggleLight(p.mob!);
  },
});

addVerb({
  name: "verb_remove_id",
  label: "Eject ID",
  category: "Object",
  available: (p) => !!p.mob && carriedPda(p.mob) !== null,
  run: (p) => {
    const P = p.mob && carriedPda(p.mob);
    if (!P) return;
    if (P.idCard) P.removeId(p.mob!);
    else p.mob!.toChat("<span class='warning'>This PDA does not have an ID in it!</span>");
  },
});

addVerb({
  name: "verb_remove_pen",
  label: "Remove Pen",
  category: "Object",
  available: (p) => !!p.mob && carriedPda(p.mob) !== null,
  run: (p) => {
    const P = p.mob && carriedPda(p.mob);
    if (P) P.removePen(p.mob!);
  },
});

const pdaSilicon = (m: Mob | null | undefined): PdaSilicon | null => (m && m.isType("/mob/living/silicon") && "aiPDA" in m ? (m as PdaSilicon) : null);
addVerb({
  name: "cmd_toggle_pda_receiver",
  label: "PDA - Toggle Sender/Receiver",
  category: "AI Commands",
  available: (p) => pdaSilicon(p.mob) !== null,
  run: (p) => {
    const S = pdaSilicon(p.mob);
    if (S) cmdTogglePdaReceiver(S);
  },
});
addVerb({
  name: "cmd_toggle_pda_silent",
  label: "PDA - Toggle Ringer",
  category: "AI Commands",
  available: (p) => pdaSilicon(p.mob) !== null,
  run: (p) => {
    const S = pdaSilicon(p.mob);
    if (S) cmdTogglePdaSilent(S);
  },
});

registerType("/obj/item/pda", Pda);
registerType("/obj/item/pda/ai", AiPda);
registerType("/obj/item/pda/captain", CaptainPda);
