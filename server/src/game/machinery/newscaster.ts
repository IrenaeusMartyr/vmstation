// Newscasters and the station news network (machinery/newscaster.dm): feed channels and their stories, comments,
// the wanted issue, the security unit's censorship and D-Notices, printing The Griffon, and the newspaper itself,
// whose pages keep whatever the network's censors had done by the time it was printed
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Item, SuicideDamage } from "../../engine/item";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { deltimer, type TimerId } from "../../engine/datum";
import type { ReagentContainer } from "../reagents/containers";
import { openUI, type UIHost } from "../ui";
import { Human } from "../mobs/human";
import { IdCard } from "../items/items";
import { isPda } from "../pda_messenger";
import { Photo, type Picture } from "../items/camera";
import type { SiliconCamera } from "../items/photography";
import { Intent } from "../../engine/mob";
import { prompts } from "../input";
import { link } from "../computers/programs";
import { stationTime, rand, pTheyre, pTheir } from "../util";
import { log, LogCategory, roundLogDir } from "../../log";
import { SSblackbox, FeedbackType } from "../blackbox";
import { MAX_MESSAGE_LEN } from "../speech";

const MAX_NAME_LEN = 42;
const PEN_FONT = "Verdana";
const SIGNFONT = "Times New Roman";
/** suicide_act()'s damage type */
const TOXLOSS = 1 << 2;
const REDACTED = "[REDACTED]";

/** stripped_input() and stripped_multiline_input(): HTML-encoded, then cut to one short of the length and trimmed */
const strippedInput = (text: string | null, maxLength = MAX_MESSAGE_LEN) => e(text ?? "").slice(0, maxLength - 1).trim();

/** parsemarkdown_basic_step1(): the markdown, with escapes held back */
function markdownStep1(t: string, limited = false) {
  t = t.replace(/\$/g, "$-").split("\\\\").join("$1").split("\\**").join("$2").split("\\*").join("$3").split("\\__").join("$4").split("\\_").join("$5");
  t = t.split("\\^").join("$6").split("\\((").join("$7").split("\\))").join("$8").split("\\|").join("$9").split("\\%").join("$0");
  t = t.split("!").join("$a");
  if (!limited) {
    t = t.split("((").join("<font size=\"1\">").split("))").join("</font>");
    t = t.replace(/(-){3,}/gm, "<hr>");
    t = t.replace(/^\((-){3,}\)$/gm, "$1");
    // Lists
    const tlist = t.split("\n");
    let listlevel = -1;
    let singlespace = -1;
    for (let i = 0; i < tlist.length; i++) {
      let line = tlist[i];
      const countAsterisk = line.replace(/[^*]+/g, "").length;
      if (countAsterisk % 2 === 1 && /^\s*\*/.test(line)) {
        let countW = line.replace(/^( *)\*.*$/, "$1").length;
        line = line.replace(/^ *(\*.*)$/, "$1");
        if (singlespace === -1 && countW === 2) singlespace = listlevel === 0 ? 0 : 1;
        if (singlespace === 0) countW = countW % 2 ? Math.floor(countW / 2 + 0.25) : countW / 2;
        line = line.replace(/\*/, "<li>");
        while (listlevel < countW) {
          line = `<ul>${line}`;
          listlevel++;
        }
        while (listlevel > countW) {
          line = `</ul>${line}`;
          listlevel--;
        }
      } else {
        while (listlevel >= 0) {
          line = `</ul>${line}`;
          listlevel--;
        }
      }
      tlist[i] = line;
    }
    t = tlist.join("\n");
    while (listlevel >= 0) {
      t += "</ul>";
      listlevel--;
    }
  } else t = t.split("((").join("").split("))").join("");
  t = t.replace(/^#(?!#) ?(.+)$/gm, "<h2>$1</h2>");
  t = t.replace(/^##(?!#) ?(.+)$/gm, "<h3>$1</h3>");
  t = t.replace(/^###(?!#) ?(.+)$/gm, "<h4>$1</h4>");
  t = t.replace(/^#### ?(.+)$/gm, "<h5>$1</h5>");
  t = t.replace(/\*([^*]*)\*/g, "<i>$1</i>");
  t = t.replace(/_([^_]*)_/g, "<i>$1</i>");
  t = t.split("<i></i>").join("!").split("</i><i>").join("!");
  t = t.replace(/!([^!]+)!/g, "<b>$1</b>");
  t = t.replace(/\^([^^]+)\^/g, "<font size=\"4\">$1</font>");
  t = t.replace(/\|([^|]+)\|/g, "<center>$1</center>");
  return t.split("!").join("</i><i>");
}

/** parsemarkdown_basic_step2(): the escapes put back */
function markdownStep2(t: string) {
  t = t.split("$a").join("!").split("$1").join("\\").split("$2").join("**").split("$3").join("*").split("$4").join("__").split("$5").join("_");
  return t.split("$6").join("^").split("$7").join("((").split("$8").join("))").split("$9").join("|").split("$0").join("%").split("$-").join("$");
}

/** parsemarkdown_basic(): the markdown alone, no signatures or fields */
export function parseMarkdownBasic(t: string, limited = false) {
  return markdownStep2(markdownStep1(t, limited));
}

/** parsemarkdown(): markdown, signatures and fields, line breaks */
export function parseMarkdown(t: string, user: Mob | null = null) {
  if (!t) return "";
  t = t.replace(/[^\S\r\n ]/g, "  ");
  t = markdownStep1(t);
  const realName = (user as (Mob & { realName?: string }) | null)?.realName ?? user?.name ?? "";
  t = t.replace(/%s(?:ign)?(?=\s|$)/gim, user ? `<font face="${SIGNFONT}"><i>${realName}</i></font>` : "<span class=\"paper_field\"></span>");
  t = t.replace(/%f(?:ield)?(?=\s|$)/gim, "<span class=\"paper_field\"></span>");
  t = markdownStep2(t);
  t = t.replace(/(?:\r\n?|\n)/g, "<br>");
  return t.split("  ").join("&nbsp;&nbsp;");
}

/** REF(): what the links point at */
let nextRef = 1;

export class FeedComment {
  readonly ref = nextRef++;
  constructor(public author: string, public body: string, public timeStamp: string) {}
}

export class FeedMessage {
  readonly ref = nextRef++;
  author = "";
  body = "";
  /** The network's action count at each censoring (positive) and uncensoring (negative), for newspapers */
  authorCensorTime: number[] = [];
  bodyCensorTime: number[] = [];
  isAdminMessage = false;
  img: Picture | null = null;
  timeStamp = "";
  comments: FeedComment[] = [];
  locked = false;
  caption = "";
  creationTime = 0;
  authorCensor = false;
  bodyCensor = false;
  photoFile = "";

  /** returnAuthor(-1): as censored now; otherwise as given */
  returnAuthor(censor: boolean | -1) {
    if (censor === -1) censor = this.authorCensor;
    return censor ? newsNetwork.redactedText : this.author;
  }
  returnBody(censor: boolean | -1) {
    if (censor === -1) censor = this.bodyCensor;
    return censor ? newsNetwork.redactedText : this.body;
  }
  toggleCensorAuthor() {
    this.authorCensorTime.push(this.authorCensor ? -newsNetwork.lastAction : newsNetwork.lastAction);
    this.authorCensor = !this.authorCensor;
    newsNetwork.lastAction++;
  }
  toggleCensorBody() {
    this.bodyCensorTime.push(this.bodyCensor ? -newsNetwork.lastAction : newsNetwork.lastAction);
    this.bodyCensor = !this.bodyCensor;
    newsNetwork.lastAction++;
  }
}

export class FeedChannel {
  readonly ref = nextRef++;
  channelName = "";
  messages: FeedMessage[] = [];
  locked = false;
  author = "";
  /** Under a D-Notice */
  censored = false;
  authorCensorTime: number[] = [];
  dclassCensorTime: number[] = [];
  authorCensor = false;
  isAdminChannel = false;

  returnAuthor(censor: boolean | -1) {
    if (censor === -1) censor = this.authorCensor;
    return censor ? newsNetwork.redactedText : this.author;
  }
  toggleCensorDclass() {
    this.dclassCensorTime.push(this.censored ? -newsNetwork.lastAction : newsNetwork.lastAction);
    this.censored = !this.censored;
    newsNetwork.lastAction++;
  }
  toggleCensorAuthor() {
    this.authorCensorTime.push(this.authorCensor ? -newsNetwork.lastAction : newsNetwork.lastAction);
    this.authorCensor = !this.authorCensor;
    newsNetwork.lastAction++;
  }
}

export interface WantedMessage {
  active: boolean;
  criminal: string | null;
  body: string | null;
  scannedUser: string | null;
  isAdminMsg: boolean;
  img: Picture | null;
  photoFile: string;
}

/** save_photo(): the picture kept in the round's log folder under the start of its hash */
function savePhoto(photo: Picture) {
  const json = JSON.stringify(photo.atoms);
  const photoFile = crypto.createHash("md5").update(json).digest("hex").slice(0, 5);
  const dir = roundLogDir();
  if (dir) {
    const file = path.join(dir, "photos", `${photoFile}.json`);
    try {
      if (!fs.existsSync(file)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(photo));
      }
    } catch {
      // The log folder isn't writable; the story keeps its picture all the same
    }
  }
  return photoFile;
}

/** GLOB.news_network */
export const newsNetwork = {
  channels: [] as FeedChannel[],
  wantedIssue: { active: false, criminal: null, body: null, scannedUser: null, isAdminMsg: false, img: null, photoFile: "" } as WantedMessage,
  lastAction: 0,
  redactedText: REDACTED,

  createChannel(channelName: string, author: string, locked: boolean, adminChannel = false) {
    const c = new FeedChannel();
    c.channelName = channelName;
    c.author = author;
    c.locked = locked;
    c.isAdminChannel = adminChannel;
    this.channels.push(c);
    return c;
  },

  /** SubmitArticle(): onto the first channel by that name (or none), every caster alerted either way */
  submitArticle(msg: string, author: string, channelName: string, picture: Picture | null = null, adminMessage = false, allowComments = true) {
    const m = new FeedMessage();
    m.author = author;
    m.body = msg;
    m.timeStamp = stationTime(world.time);
    m.isAdminMessage = adminMessage;
    m.locked = !allowComments;
    if (picture) {
      m.img = picture;
      m.caption = picture.caption;
      m.photoFile = savePhoto(picture);
    }
    this.channels.find((c) => c.channelName === channelName)?.messages.push(m);
    for (const N of casters) N.newsAlert(channelName);
    this.lastAction++;
    m.creationTime = this.lastAction;
    return m;
  },

  /** submitWanted(): only a new one alerts the casters and changes their screens */
  submitWanted(criminal: string, body: string, scannedUser: string, picture: Picture | null, adminMsg = false, newMessage = false) {
    const w = this.wantedIssue;
    w.active = true;
    w.criminal = criminal;
    w.body = body;
    w.scannedUser = scannedUser;
    w.isAdminMsg = adminMsg;
    if (picture) {
      w.img = picture;
      w.photoFile = savePhoto(picture);
    }
    if (newMessage) {
      for (const N of casters) {
        N.newsAlert(null);
        N.updateIcon();
      }
    }
  },

  deleteWanted() {
    const w = this.wantedIssue;
    w.active = false;
    w.criminal = null;
    w.body = null;
    w.scannedUser = null;
    w.img = null;
    for (const N of casters) N.updateIcon();
  },
};
newsNetwork.createChannel("Station Announcements", "SS13", true);
world.events.on("newsArticle", (body: string, author: string, channel: string) => newsNetwork.submitArticle(body, author, channel));

/** GLOB.allCasters */
const casters: Newscaster[] = [];

/** The newscaster's screens */
export enum NewsScreen {
  Main = 0,
  Channels = 1,
  CreateChannel = 2,
  CreateStory = 3,
  StorySubmitted = 4,
  ChannelCreated = 5,
  StoryError = 6,
  ChannelError = 7,
  Print = 8,
  ViewChannel = 9,
  CensorStories = 10,
  DNotices = 11,
  CensorChannel = 12,
  DNoticeChannel = 13,
  Wanted = 14,
  WantedPublished = 15,
  WantedError = 16,
  WantedDeleted = 17,
  ViewWanted = 18,
  WantedEdited = 19,
  Printed = 20,
  NoPaper = 21,
}

const isSilicon = (m: Mob) => m.isType("/mob/living/silicon");

/** A silicon's job: the AI and pAI have theirs from the start, a cyborg from being made one */
function siliconJob(m: Mob) {
  if (m.isType("/mob/living/silicon/ai")) return "AI";
  if (m.isType("/mob/living/silicon/pai")) return "Personal AI";
  return "Cyborg";
}

export class Newscaster extends Machinery implements UIHost {
  override type = "/obj/machinery/newscaster";
  /** Initialize(mapload, ndir, building): built from a wall frame */
  building = false;
  screen = NewsScreen.Main;
  paperRemaining = 15;
  securityCaster = false;
  unitNo = 0;
  alertDelay = 500;
  alert = false;
  scannedUser = "Unknown";
  msg = "";
  picture: Picture | null = null;
  channelName = "";
  cLocked = false;
  viewingChannel: FeedChannel | null = null;
  allowComments = true;
  private alertTimer: TimerId | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [400, 600];

  override initialize() {
    super.initialize();
    if (this.building) {
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -32 : 32;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -32 : 32) : 0;
    }
    casters.push(this);
    this.unitNo = casters.length;
    this.updateIcon();
  }

  override destroy() {
    const i = casters.indexOf(this);
    if (i >= 0) casters.splice(i, 1);
    this.viewingChannel = null;
    this.picture = null;
    super.destroy();
  }

  override updateIconState() {
    if (this.stat & (NOPOWER | BROKEN)) this.iconState = "newscaster_off";
    else this.iconState = newsNetwork.wantedIssue.active ? "newscaster_wanted" : "newscaster_normal";
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (!(this.stat & (NOPOWER | BROKEN)) && !newsNetwork.wantedIssue.active && this.alert) o.push({ icon: this.icon, state: "newscaster_alert" });
    const hp = (this.objIntegrity * 100) / this.maxIntegrity;
    if (hp >= 75) return o;
    o.push({ icon: this.icon, state: hp >= 50 ? "crack1" : hp >= 25 ? "crack2" : "crack3" });
    return o;
  }

  /** power_change(): back on at once, off after a flicker */
  override powerChange() {
    if (this.stat & BROKEN) return;
    if (this.powered()) {
      this.stat &= ~NOPOWER;
      this.updateIcon();
    } else {
      this.addTimer(() => {
        this.stat |= NOPOWER;
        this.updateIcon();
      }, rand(0, 15));
    }
  }

  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Machinery["takeDamage"]>[2] = "melee", sound = true) {
    const r = super.takeDamage(amount, damageType, flag, sound);
    this.updateIcon();
    return r;
  }

  override objBreak() {
    if (!(this.stat & BROKEN) && !(this.flags1 & NODECONSTRUCT_1)) {
      this.stat |= BROKEN;
      this.playSound("sound/effects/glassbr3.ogg", 100, true);
      this.updateIcon();
    }
  }

  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      world.spawn<Item & { amount: number }>("/obj/item/stack/sheet/metal", this.loc).amount = 2;
      world.spawn("/obj/item/shard", this.loc);
      world.spawn("/obj/item/shard", this.loc);
    }
    this.qdel();
  }

  private removeAlert() {
    this.alert = false;
    this.updateIcon();
  }

  newsAlert(channel: string | null) {
    if (channel) {
      this.say(`Breaking news from ${channel}!`);
      this.alert = true;
      this.updateIcon();
      deltimer(this.alertTimer);
      this.alertTimer = this.addTimer(() => {
        this.alertTimer = null;
        this.removeAlert();
      }, this.alertDelay);
      this.playSound("sound/machines/twobeep_high.ogg", 75, true);
    } else {
      this.say("Attention! Wanted issue distributed!");
      this.playSound("sound/machines/warning-buzzer.ogg", 75, true);
    }
  }

  // ---- the interface ----
  override attackHand(user: Mob) {
    if (!(user instanceof Human || isSilicon(user))) return false;
    openUI(user, this);
    return true;
  }

  override attackPaw(user: Mob) {
    if (user.intent !== Intent.Harm) user.toChat("<span class='warning'>The newscaster controls are far too complicated for your tiny brain!</span>");
    else this.takeDamage(5, "brute", "melee");
    return true;
  }

  override async attackBy(I: Item, user: Mob) {
    if (I.isTool("wrench")) {
      user.toChat(`<span class='notice'>You start ${this.anchored ? "un" : ""}securing ${e(this.name)}...</span>`);
      I.playToolSound(this);
      if (await I.useTool(this, user, 60)) {
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        if (this.stat & BROKEN) {
          user.toChat(`<span class='warning'>The broken remains of ${e(this.name)} fall on the ground.</span>`);
          world.spawn<Item & { amount: number }>("/obj/item/stack/sheet/metal", this.loc).amount = 5;
          world.spawn("/obj/item/shard", this.loc);
          world.spawn("/obj/item/shard", this.loc);
        } else {
          user.toChat(`<span class='notice'>You ${this.anchored ? "un" : ""}secure ${e(this.name)}.</span>`);
          world.spawn("/obj/item/wallframe/newscaster", this.loc);
        }
        this.qdel();
      }
      return true;
    }
    if (I.isTool("welder") && user.intent !== Intent.Harm) {
      if (this.stat & BROKEN) {
        if (!I.toolStartCheck(user, 0)) return true;
        user.visibleMessage(`${e(user.name)} is repairing ${e(this.name)}.`, `<span class='notice'>You begin repairing ${e(this.name)}...</span>`, "<span class='italics'>You hear welding.</span>");
        if (await I.useTool(this, user, 40, 50)) {
          if (!(this.stat & BROKEN)) return true;
          user.toChat(`<span class='notice'>You repair ${e(this.name)}.</span>`);
          this.objIntegrity = this.maxIntegrity;
          this.stat &= ~BROKEN;
          this.updateIcon();
        }
      } else user.toChat(`<span class='notice'>${e(this.name)} does not need repairs.</span>`);
      return true;
    }
    return super.attackBy(I, user);
  }

  uiTitle() {
    return `Newscaster Unit #${this.unitNo}`;
  }

  /** Topic()'s reach: inside you (a pAI's), next to it on a turf, or a silicon */
  uiCanUse(user: Mob) {
    if (!(user instanceof Human || isSilicon(user))) return false;
    if (this.loc === user) return true;
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (isSilicon(user)) return true;
    return !user.incapacitated() && !!this.loc?.isTurf() && user.adjacent(this);
  }

  /** scan_user(): who the ID worn says you are */
  scanUser(user: Mob) {
    if (user instanceof Human) {
      const worn = user.slots.wear_id;
      if (isPda(worn)) this.scannedUser = worn.idCard ? `${worn.idCard.registeredName ?? ""} (${worn.idCard.assignment ?? ""})` : "Unknown";
      else if (worn instanceof IdCard) this.scannedUser = `${worn.registeredName ?? ""} (${worn.assignment ?? ""})`;
      else this.scannedUser = "Unknown";
    } else if (isSilicon(user)) this.scannedUser = `${user.name} (${siliconJob(user)})`;
  }

  private channelList(act: string) {
    if (!newsNetwork.channels.length) return "<I>No feed channels found active...</I><BR>";
    return newsNetwork.channels.map((c) => `${link(act, c.channelName, { ref: c.ref })} ${c.censored ? "<FONT COLOR='red'>***</FONT>" : ""}<BR>`).join("");
  }

  uiData(user: Mob) {
    this.scanUser(user);
    const pictures: Record<string, Picture> = {};
    const back = (s: NewsScreen, label = "Back") => link("setScreen", label, { s });
    const me = e(this.scannedUser);
    const N = newsNetwork;
    const V = this.viewingChannel;
    let dat = "";
    switch (this.screen) {
      case NewsScreen.Main:
        dat += `Welcome to Newscasting Unit #${this.unitNo}.<BR> Interface & News networks Operational.`;
        dat += "<BR><FONT SIZE=1>Property of Nanotrasen Inc</FONT>";
        if (N.wantedIssue.active) dat += `<HR>${link("view_wanted", "Read Wanted Issue")}`;
        dat += `<HR><BR>${link("create_channel", "Create Feed Channel")}`;
        dat += `<BR>${link("view", "View Feed Channels")}`;
        dat += `<BR>${link("create_feed_story", "Submit new Feed story")}`;
        dat += `<BR>${link("menu_paper", "Print newspaper")}`;
        dat += `<BR>${link("refresh", "Re-scan User")}`;
        dat += `<BR><BR>${link("close", "Exit")}`;
        if (this.securityCaster) {
          dat += "<HR><B>Feed Security functions:</B><BR>";
          dat += `<BR>${link("menu_wanted", `${N.wantedIssue.active ? "Manage" : "Publish"} "Wanted" Issue`)}`;
          dat += `<BR>${link("menu_censor_story", "Censor Feed Stories")}`;
          dat += `<BR>${link("menu_censor_channel", "Mark Feed Channel with Nanotrasen D-Notice")}`;
        }
        dat += `<BR><HR>The newscaster recognises you as: <FONT COLOR='green'>${me}</FONT>`;
        break;
      case NewsScreen.Channels:
        dat += "Station Feed Channels<HR>";
        if (!N.channels.length) dat += "<I>No active channels found...</I>";
        for (const c of N.channels) {
          if (c.isAdminChannel) dat += `<B><FONT style='BACKGROUND-COLOR: LightGreen '>${link("show_channel", c.channelName, { ref: c.ref })}</FONT></B><BR>`;
          else dat += `<B>${link("show_channel", c.channelName, { ref: c.ref })} ${c.censored ? "<FONT COLOR='red'>***</FONT>" : ""}<BR></B>`;
        }
        dat += `<BR><HR>${link("refresh", "Refresh")}<BR>${back(NewsScreen.Main)}`;
        break;
      case NewsScreen.CreateChannel:
        dat += "Creating new Feed Channel...";
        dat += `<HR><B>${link("set_channel_name", "Channel Name")}:</B> ${this.channelName}<BR>`;
        dat += `<B>Channel Author:</B> <FONT COLOR='green'>${me}</FONT><BR>`;
        dat += `<B>${link("set_channel_lock", "Will Accept Public Feeds")}:</B> ${this.cLocked ? "NO" : "YES"}<BR><BR>`;
        dat += `<BR>${link("submit_new_channel", "Submit")}<BR><BR>${back(NewsScreen.Main, "Cancel")}<BR>`;
        break;
      case NewsScreen.CreateStory:
        dat += "Creating new Feed Message...";
        dat += `<HR><B>${link("set_channel_receiving", "Receiving Channel")}:</B> ${this.channelName}<BR>`;
        dat += `<B>Message Author:</B> <FONT COLOR='green'>${me}</FONT><BR>`;
        dat += `<B>${link("set_new_message", "Message Body")}:</B> <BR><font face="${PEN_FONT}">${parseMarkdown(this.msg, user)}</font><BR>`;
        dat += `<B>${link("set_attachment", "Attach Photo")}:</B>  ${this.picture ? "Photo Attached" : "No Photo"}</BR>`;
        dat += `<B>${link("set_comment", `Comments ${this.allowComments ? "Enabled" : "Disabled"}`)}</B><BR>`;
        dat += `<BR>${link("submit_new_message", "Submit")}<BR><BR>${back(NewsScreen.Main, "Cancel")}<BR>`;
        break;
      case NewsScreen.StorySubmitted:
        dat += `Feed story successfully submitted to ${this.channelName}.<BR><BR><BR>${back(NewsScreen.Main, "Return")}<BR>`;
        break;
      case NewsScreen.ChannelCreated:
        dat += `Feed Channel ${this.channelName} created successfully.<BR><BR><BR>${back(NewsScreen.Main, "Return")}<BR>`;
        break;
      case NewsScreen.StoryError:
        dat += "<B><FONT COLOR='maroon'>ERROR: Could not submit Feed story to Network.</B></FONT><HR><BR>";
        if (this.channelName === "") dat += "<FONT COLOR='maroon'>Invalid receiving channel name.</FONT><BR>";
        if (this.scannedUser === "Unknown") dat += "<FONT COLOR='maroon'>Channel author unverified.</FONT><BR>";
        if (this.msg === "" || this.msg === REDACTED) dat += "<FONT COLOR='maroon'>Invalid message body.</FONT><BR>";
        dat += `<BR>${back(NewsScreen.CreateStory, "Return")}<BR>`;
        break;
      case NewsScreen.ChannelError:
        dat += "<B><FONT COLOR='maroon'>ERROR: Could not submit Feed Channel to Network.</B></FONT><HR><BR>";
        if (this.existingAuthors().includes(this.scannedUser)) dat += "<FONT COLOR='maroon'>There is already a Feed channel under your name.</FONT><BR>";
        if (this.channelName === "" || this.channelName === REDACTED) dat += "<FONT COLOR='maroon'>Invalid channel name.</FONT><BR>";
        if (N.channels.some((c) => c.channelName === this.channelName)) dat += "<FONT COLOR='maroon'>Channel name already in use.</FONT><BR>";
        if (this.scannedUser === "Unknown") dat += "<FONT COLOR='maroon'>Channel author unverified.</FONT><BR>";
        dat += `<BR>${back(NewsScreen.CreateChannel, "Return")}<BR>`;
        break;
      case NewsScreen.Print: {
        const total = N.channels.length;
        let active = total;
        let messages = 0;
        for (const c of N.channels) {
          if (!c.censored) messages += c.messages.length;
          else active--;
        }
        dat += `Network currently serves a total of ${total} Feed channels, ${active} of which are active, and a total of ${messages} Feed Stories.`;
        dat += `<BR><BR><B>Liquid Paper remaining:</B> ${this.paperRemaining * 100} cm^3`;
        dat += `<BR><BR>${link("print_paper", "Print Paper")}<BR>${back(NewsScreen.Main, "Cancel")}`;
        break;
      }
      case NewsScreen.ViewChannel:
        if (!V) break;
        dat += `<B>${V.channelName}: </B><FONT SIZE=1>[created by: <FONT COLOR='maroon'>${e(V.returnAuthor(-1))}</FONT>]</FONT><HR>`;
        if (V.censored) {
          dat += "<FONT COLOR='red'><B>ATTENTION: </B></FONT>This channel has been deemed as threatening to the welfare of the station, and marked with a Nanotrasen D-Notice.<BR>";
          dat += "No further feed story additions are allowed while the D-Notice is in effect.</FONT><BR><BR>";
        } else if (!V.messages.length) dat += "<I>No feed messages found in channel...</I><BR>";
        else {
          let i = 0;
          for (const M of V.messages) {
            i++;
            dat += `-${M.returnBody(-1)} <BR>`;
            if (M.img) {
              pictures[`tmp_photo${i}.png`] = M.img;
              dat += `<canvas data-picture='tmp_photo${i}.png' width='180'></canvas><BR>`;
              if (M.caption) dat += `${e(M.caption)}<BR>`;
              dat += "<BR>";
            }
            dat += `<FONT SIZE=1>[Story by <FONT COLOR='maroon'>${e(M.returnAuthor(-1))} </FONT>] - (${M.timeStamp})</FONT><BR>`;
            dat += `<b><font size=1>${M.comments.length} comment${M.comments.length > 1 ? "s" : ""}</font></b><br>`;
            for (const C of M.comments) dat += `<font size=1><small>${C.body}</font><br><font size=1><small><small><small>${e(C.author)} ${C.timeStamp}</small></small></small></small></font><br>`;
            dat += M.locked ? "<b>Comments locked</b><br>" : `${link("new_comment", "Comment", { ref: M.ref })}<br>`;
          }
        }
        dat += `<BR><HR>${link("refresh", "Refresh")}<BR>${back(NewsScreen.Channels)}`;
        break;
      case NewsScreen.CensorStories:
        dat += "<B>Nanotrasen Feed Censorship Tool</B><BR>";
        dat += "<FONT SIZE=1>NOTE: Due to the nature of news Feeds, total deletion of a Feed Story is not possible.<BR>";
        dat += "Keep in mind that users attempting to view a censored feed will instead see the [REDACTED] tag above it.</FONT>";
        dat += "<HR>Select Feed channel to get Stories from:<BR>";
        dat += this.channelList("pick_censor_channel");
        dat += `<BR>${back(NewsScreen.Main, "Cancel")}`;
        break;
      case NewsScreen.DNotices:
        dat += "<B>Nanotrasen D-Notice Handler</B><HR>";
        dat += "<FONT SIZE=1>A D-Notice is to be bestowed upon the channel if the handling Authority deems it as harmful for the station's";
        dat += "morale, integrity or disciplinary behaviour. A D-Notice will render a channel unable to be updated by anyone, without deleting any feed";
        dat += "stories it might contain at the time. You can lift a D-Notice if you have the required access at any time.</FONT><HR>";
        dat += this.channelList("pick_d_notice");
        dat += `<BR>${back(NewsScreen.Main)}`;
        break;
      case NewsScreen.CensorChannel:
        if (!V) break;
        dat += `<B>${V.channelName}: </B><FONT SIZE=1>[ created by: <FONT COLOR='maroon'>${e(V.returnAuthor(-1))}</FONT> ]</FONT><BR>`;
        dat += `<FONT SIZE=2>${link("censor_channel_author", V.authorCensor ? "Undo Author censorship" : "Censor channel Author", { ref: V.ref })}</FONT><HR>`;
        if (!V.messages.length) dat += "<I>No feed messages found in channel...</I><BR>";
        for (const M of V.messages) {
          dat += `-${M.returnBody(-1)} <BR><FONT SIZE=1>[Story by <FONT COLOR='maroon'>${e(M.returnAuthor(-1))}</FONT>]</FONT><BR>`;
          dat += `<FONT SIZE=2>${link("censor_channel_story_body", M.bodyCensor ? "Undo story censorship" : "Censor story", { ref: M.ref })}  -  ${link("censor_channel_story_author", M.authorCensor ? "Undo Author Censorship" : "Censor message Author", { ref: M.ref })}</FONT><BR>`;
          dat += `${M.comments.length} comment${M.comments.length > 1 ? "s" : ""}: ${link("lock_comment", M.locked ? "Unlock" : "Lock", { ref: M.ref })}<br>`;
          for (const C of M.comments) dat += `${C.body} ${link("del_comment", "X", { ref: C.ref, msg: M.ref })}<br><font size=1>${e(C.author)} ${C.timeStamp}</font><br>`;
        }
        dat += `<BR>${back(NewsScreen.CensorStories)}`;
        break;
      case NewsScreen.DNoticeChannel:
        if (!V) break;
        dat += `<B>${V.channelName}: </B><FONT SIZE=1>[ created by: <FONT COLOR='maroon'>${e(V.returnAuthor(-1))}</FONT> ]</FONT><BR>`;
        dat += `Channel messages listed below. If you deem them dangerous to the station, you can ${link("toggle_d_notice", "Bestow a D-Notice upon the channel", { ref: V.ref })}.<HR>`;
        if (V.censored) {
          dat += "<FONT COLOR='red'><B>ATTENTION: </B></FONT>This channel has been deemed as threatening to the welfare of the station, and marked with a Nanotrasen D-Notice.<BR>";
          dat += "No further feed story additions are allowed while the D-Notice is in effect.</FONT><BR><BR>";
        } else if (!V.messages.length) dat += "<I>No feed messages found in channel...</I><BR>";
        else for (const M of V.messages) dat += `-${M.returnBody(-1)} <BR><FONT SIZE=1>[Story by <FONT COLOR='maroon'>${e(M.returnAuthor(-1))}</FONT>]</FONT><BR>`;
        dat += `<BR>${back(NewsScreen.DNotices)}`;
        break;
      case NewsScreen.Wanted: {
        dat += "<B>Wanted Issue Handler:</B>";
        const already = N.wantedIssue.active;
        if (already) dat += "<FONT SIZE=2><BR><I>A wanted issue is already in Feed Circulation. You can edit or cancel it below.</FONT></I>";
        dat += "<HR>";
        dat += `${link("set_wanted_name", "Criminal Name")}: ${this.channelName} <BR>`;
        dat += `${link("set_wanted_desc", "Description")}: ${this.msg} <BR>`;
        dat += `${link("set_attachment", "Attach Photo")}: ${this.picture ? "Photo Attached" : "No Photo"}</BR>`;
        if (already) dat += `<B>Wanted Issue created by:</B><FONT COLOR='green'>${e(N.wantedIssue.scannedUser ?? "")}</FONT><BR>`;
        else dat += `<B>Wanted Issue will be created under prosecutor:</B><FONT COLOR='green'>${me}</FONT><BR>`;
        dat += `<BR>${link("submit_wanted", already ? "Edit Issue" : "Submit", { n: already ? 2 : 1 })}`;
        if (already) dat += `<BR>${link("cancel_wanted", "Take down Issue")}`;
        dat += `<BR>${back(NewsScreen.Main, "Cancel")}`;
        break;
      }
      case NewsScreen.WantedPublished:
        dat += `<FONT COLOR='green'>Wanted issue for ${this.channelName} is now in Network Circulation.</FONT><BR><BR><BR>${back(NewsScreen.Main, "Return")}<BR>`;
        break;
      case NewsScreen.WantedError:
        dat += "<B><FONT COLOR='maroon'>ERROR: Wanted Issue rejected by Network.</B></FONT><HR><BR>";
        if (this.channelName === "" || this.channelName === REDACTED) dat += "<FONT COLOR='maroon'>Invalid name for person wanted.</FONT><BR>";
        if (this.scannedUser === "Unknown") dat += "<FONT COLOR='maroon'>Issue author unverified.</FONT><BR>";
        if (this.msg === "" || this.msg === REDACTED) dat += "<FONT COLOR='maroon'>Invalid description.</FONT><BR>";
        dat += `<BR>${back(NewsScreen.Main, "Return")}<BR>`;
        break;
      case NewsScreen.WantedDeleted:
        dat += `<B>Wanted Issue successfully deleted from Circulation</B><BR><BR>${back(NewsScreen.Main, "Return")}<BR>`;
        break;
      case NewsScreen.ViewWanted:
        if (N.wantedIssue.active) {
          dat += `<B><FONT COLOR ='maroon'>-- STATIONWIDE WANTED ISSUE --</B></FONT><BR><FONT SIZE=2>[Submitted by: <FONT COLOR='green'>${e(N.wantedIssue.scannedUser ?? "")}</FONT>]</FONT><HR>`;
          dat += `<B>Criminal</B>: ${N.wantedIssue.criminal ?? ""}<BR>`;
          dat += `<B>Description</B>: ${N.wantedIssue.body ?? ""}<BR>`;
          dat += "<B>Photo:</B>: ";
          if (N.wantedIssue.img) {
            pictures["tmp_photow.png"] = N.wantedIssue.img;
            dat += "<BR><canvas data-picture='tmp_photow.png' width='180'></canvas>";
          } else dat += "None";
        } else dat += "No current wanted issue found.<BR><BR>";
        dat += `<BR><BR>${back(NewsScreen.Main)}<BR>`;
        break;
      case NewsScreen.WantedEdited:
        dat += `<FONT COLOR='green'>Wanted issue for ${this.channelName} successfully edited.</FONT><BR><BR><BR>${back(NewsScreen.Main, "Return")}<BR>`;
        break;
      case NewsScreen.Printed:
        dat += `<FONT COLOR='green'>Printing successful. Please receive your newspaper from the bottom of the machine.</FONT><BR><BR>${back(NewsScreen.Main, "Return")}`;
        break;
      case NewsScreen.NoPaper:
        dat += `<FONT COLOR='maroon'>Unable to print newspaper. Insufficient paper. Please notify maintenance personnel to refill machine storage.</FONT><BR><BR>${back(NewsScreen.Main, "Return")}`;
        break;
    }
    return { html: dat, pictures };
  }

  /** The authors of every channel, as shown */
  private existingAuthors() {
    return newsNetwork.channels.map((c) => (c.authorCensor ? newsNetwork.redactedText : c.author));
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const N = newsNetwork;
    const V = this.viewingChannel;
    const ref = Number(params.ref);
    user.setMachine(this);
    this.scanUser(user);
    switch (action) {
      case "close":
        user.client?.closeWindow(`ui:${this.id}`);
        return false;
      case "set_channel_name": {
        let name = strippedInput(await prompts.text(user, "Network Channel Handler", "Provide a Feed Channel Name", MAX_NAME_LEN), MAX_NAME_LEN);
        while (name.startsWith(" ")) name = name.slice(1);
        this.channelName = name;
        return true;
      }
      case "set_channel_lock":
        this.cLocked = !this.cLocked;
        return true;
      case "submit_new_channel": {
        const taken = N.channels.some((c) => c.channelName === this.channelName);
        if (this.channelName === "" || this.channelName === REDACTED || this.scannedUser === "Unknown" || taken || this.existingAuthors().includes(this.scannedUser)) this.screen = NewsScreen.ChannelError;
        else if ((await prompts.alert(user, "Please confirm Feed channel creation", "Network Channel Handler", ["Confirm", "Cancel"])) === "Confirm") {
          this.scanUser(user);
          N.createChannel(this.channelName, this.scannedUser, this.cLocked);
          SSblackbox.recordFeedback(FeedbackType.Text, "newscaster_channels", 1, this.channelName);
          this.screen = NewsScreen.ChannelCreated;
        }
        return true;
      }
      case "set_channel_receiving": {
        const available = N.channels.filter((F) => (!F.locked || F.author === this.scannedUser) && !F.censored).map((F) => F.channelName);
        this.channelName = (await prompts.choose(user, "Choose receiving Feed Channel", available)) ?? "";
        return true;
      }
      case "set_new_message": {
        const temp = strippedInput(await prompts.text(user, "Network Channel Handler", "Write your Feed story", MAX_MESSAGE_LEN, this.msg)).trim();
        if (temp) this.msg = temp;
        return true;
      }
      case "set_attachment":
        await this.attachPhoto(user);
        return true;
      case "submit_new_message":
        if (this.msg === "" || this.msg === REDACTED || this.scannedUser === "Unknown" || this.channelName === "") this.screen = NewsScreen.StoryError;
        else {
          N.submitArticle(`<font face="${PEN_FONT}">${parseMarkdown(this.msg, user)}</font>`, this.scannedUser, this.channelName, this.picture, false, this.allowComments);
          SSblackbox.recordFeedback(FeedbackType.Amount, "newscaster_stories", 1);
          this.screen = NewsScreen.StorySubmitted;
          this.msg = "";
        }
        return true;
      case "create_channel":
        this.screen = NewsScreen.CreateChannel;
        return true;
      case "create_feed_story":
        this.screen = NewsScreen.CreateStory;
        return true;
      case "menu_paper":
        this.screen = NewsScreen.Print;
        return true;
      case "print_paper":
        if (!this.paperRemaining) this.screen = NewsScreen.NoPaper;
        else {
          this.printPaper();
          this.screen = NewsScreen.Printed;
        }
        return true;
      case "menu_censor_story":
        this.screen = NewsScreen.CensorStories;
        return true;
      case "menu_censor_channel":
        this.screen = NewsScreen.DNotices;
        return true;
      case "menu_wanted":
        if (N.wantedIssue.active) {
          this.channelName = N.wantedIssue.criminal ?? "";
          this.msg = N.wantedIssue.body ?? "";
        }
        this.screen = NewsScreen.Wanted;
        return true;
      case "set_wanted_name":
        this.channelName = strippedInput(await prompts.text(user, "Network Security Handler", "Provide the name of the Wanted person", MAX_MESSAGE_LEN));
        return true;
      case "set_wanted_desc":
        this.msg = strippedInput(await prompts.text(user, "Network Security Handler", "Provide a description of the Wanted person and any other details you deem important", MAX_MESSAGE_LEN));
        return true;
      case "submit_wanted": {
        const inputParam = Number(params.n);
        if (this.msg === "" || this.channelName === "" || this.scannedUser === "Unknown") this.screen = NewsScreen.WantedError;
        else if ((await prompts.alert(user, `Please confirm Wanted Issue ${inputParam === 1 ? "creation." : "edit."}`, "Network Security Handler", ["Confirm", "Cancel"])) === "Confirm") {
          this.scanUser(user);
          // One: a new wanted issue; two: an edit of the one out
          if (inputParam === 1) {
            N.submitWanted(this.channelName, this.msg, this.scannedUser, this.picture, false, true);
            this.screen = NewsScreen.WantedPublished;
          } else {
            if (N.wantedIssue.isAdminMsg) {
              await prompts.alert(user, "The wanted issue has been distributed by a Nanotrasen higherup. You cannot edit it.", "Ok", ["Ok"]);
              return false;
            }
            N.submitWanted(this.channelName, this.msg, this.scannedUser, this.picture);
            this.screen = NewsScreen.WantedEdited;
          }
        }
        return true;
      }
      case "cancel_wanted":
        if (N.wantedIssue.isAdminMsg) {
          await prompts.alert(user, "The wanted issue has been distributed by a Nanotrasen higherup. You cannot take it down.", "Ok", ["Ok"]);
          return false;
        }
        if ((await prompts.alert(user, "Please confirm Wanted Issue removal", "Network Security Handler", ["Confirm", "Cancel"])) === "Confirm") {
          N.deleteWanted();
          this.screen = NewsScreen.WantedDeleted;
        }
        return true;
      case "view_wanted":
        this.screen = NewsScreen.ViewWanted;
        return true;
      case "censor_channel_author": {
        const FC = N.channels.find((c) => c.ref === ref);
        if (!FC) return false;
        if (FC.isAdminChannel) {
          await prompts.alert(user, "This channel was created by a Nanotrasen Officer. You cannot censor it.", "Ok", ["Ok"]);
          return false;
        }
        FC.toggleCensorAuthor();
        return true;
      }
      case "censor_channel_story_author": {
        const M = V?.messages.find((m) => m.ref === ref);
        if (!M) return false;
        if (M.isAdminMessage) {
          await prompts.alert(user, "This message was created by a Nanotrasen Officer. You cannot censor its author.", "Ok", ["Ok"]);
          return false;
        }
        M.toggleCensorAuthor();
        return true;
      }
      case "censor_channel_story_body": {
        const M = V?.messages.find((m) => m.ref === ref);
        if (!M) return false;
        if (M.isAdminMessage) {
          await prompts.alert(user, "This channel was created by a Nanotrasen Officer. You cannot censor it.", "Ok", ["Ok"]);
          return false;
        }
        M.toggleCensorBody();
        return true;
      }
      case "pick_d_notice":
        this.viewingChannel = N.channels.find((c) => c.ref === ref) ?? null;
        this.screen = NewsScreen.DNoticeChannel;
        return true;
      case "toggle_d_notice": {
        const FC = N.channels.find((c) => c.ref === ref);
        if (!FC) return false;
        if (FC.isAdminChannel) {
          await prompts.alert(user, "This channel was created by a Nanotrasen Officer. You cannot place a D-Notice upon it.", "Ok", ["Ok"]);
          return false;
        }
        FC.toggleCensorDclass();
        return true;
      }
      case "view":
        this.screen = NewsScreen.Channels;
        return true;
      case "setScreen":
        this.screen = Number(params.s) as NewsScreen;
        if (this.screen === NewsScreen.Main) {
          this.scannedUser = "Unknown";
          this.msg = "";
          this.cLocked = false;
          this.channelName = "";
          this.viewingChannel = null;
        }
        return true;
      case "show_channel":
        this.viewingChannel = N.channels.find((c) => c.ref === ref) ?? null;
        this.screen = NewsScreen.ViewChannel;
        return true;
      case "pick_censor_channel":
        this.viewingChannel = N.channels.find((c) => c.ref === ref) ?? null;
        this.screen = NewsScreen.CensorChannel;
        return true;
      case "new_comment": {
        const FM = V?.messages.find((m) => m.ref === ref);
        const cominput = strippedInput(await prompts.text(user, "New comment", "Write your message:", MAX_MESSAGE_LEN)).slice(0, 140);
        if (cominput && FM) {
          this.scanUser(user);
          FM.comments.push(new FeedComment(this.scannedUser, cominput, stationTime(world.time)));
          log(LogCategory.Pda, `COMMENT: ${user.userkey ?? user.name}/(${user.name}) (as ${this.scannedUser}) commented on message ${FM.returnBody(-1)} -- ${cominput}`);
        }
        return true;
      }
      case "del_comment": {
        const FM = V?.messages.find((m) => m.ref === Number(params.msg));
        const FC = FM?.comments.find((c) => c.ref === ref);
        if (!FM || !FC) return false;
        FM.comments.splice(FM.comments.indexOf(FC), 1);
        return true;
      }
      case "lock_comment": {
        const FM = V?.messages.find((m) => m.ref === ref);
        if (!FM) return false;
        FM.locked = !FM.locked;
        return true;
      }
      case "set_comment":
        this.allowComments = !this.allowComments;
        return true;
      case "refresh":
        return true;
    }
    return false;
  }

  /** AttachPhoto(): the photo in hand, or for a silicon one from its camera (a slaved cyborg's AI's) */
  async attachPhoto(user: Mob) {
    const photo = user.held.find((i): i is Photo => i instanceof Photo);
    if (photo) this.picture = photo.picture;
    if (!isSilicon(user)) return;
    let targetcam: SiliconCamera | null = null;
    const S = user as Mob & { aicamera?: SiliconCamera | null; connectedAi?: (Mob & { aicamera?: SiliconCamera | null }) | null };
    if (user.isType("/mob/living/silicon/ai") || user.isType("/mob/living/silicon/pai")) targetcam = S.aicamera ?? null;
    else if (user.isType("/mob/living/silicon/robot")) targetcam = S.connectedAi ? S.connectedAi.aicamera ?? null : S.aicamera ?? null;
    else user.toChat("<span class='warning'>You cannot interface with silicon photo uploading!</span>");
    if (!targetcam?.stored.length) {
      user.toChat("<span class='boldannounce'>No images saved</span>");
      return;
    }
    const selection = await targetcam.selectPicture(user);
    if (selection) this.picture = selection;
  }

  /** print_paper(): the network as it stands, with the wanted issue if one is out */
  printPaper() {
    SSblackbox.recordFeedback(FeedbackType.Amount, "newspapers_printed", 1);
    const P = world.spawn<Newspaper>("/obj/item/newspaper", null);
    P.newsContent.push(...newsNetwork.channels);
    const W = newsNetwork.wantedIssue;
    if (W.active) {
      P.wantedAuthor = W.scannedUser;
      P.wantedCriminal = W.criminal;
      P.wantedBody = W.body;
      if (W.img) P.wantedPhoto = W.img;
    }
    P.forceMove(this.loc);
    P.creationTime = newsNetwork.lastAction;
    this.paperRemaining--;
  }
}

/** The newspaper's three kinds of page */
enum PaperScreen {
  Cover = 0,
  Channel = 1,
  Last = 2,
}

/** /obj/item/newspaper: The Griffon, as the network stood when it was printed */
export class Newspaper extends Item implements UIHost {
  override type = "/obj/item/newspaper";
  screen = PaperScreen.Cover;
  currPage = 0;
  newsContent: FeedChannel[] = [];
  scribble = "";
  scribblePage: number | null = null;
  wantedAuthor: string | null = null;
  wantedCriminal: string | null = null;
  wantedBody: string | null = null;
  wantedPhoto: Picture | null = null;
  creationTime = 0;
  uiKind = "browse";
  uiSize: [number, number] = [300, 400];

  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is focusing intently on ${e(this.name)}! It looks like ${pTheyre(user)} trying to commit sudoku... until ${pTheir(user)} eyes light up with realization!</span>`);
    user.say(";JOURNALISM IS MY CALLING! EVERYBODY APPRECIATES UNBIASED REPORTI-GLORF");
    const W = world.spawn<ReagentContainer>("/obj/item/reagent_containers/food/drinks/bottle/whiskey", user.loc);
    this.playSound("sound/items/drink.ogg", rand(10, 50), true);
    if (user instanceof Human) W.reagents.transferTo(user.reagents, W.reagents.total);
    user.visibleMessage(`<span class='suicide'>${e(user.name)} downs the contents of ${e(W.name)} in one gulp! Shoulda stuck to sudoku!</span>`);
    return SuicideDamage.Tox;
  }

  override attackSelf(user: Mob) {
    if (user instanceof Human) openUI(user, this);
    else user.toChat("The paper is full of unintelligible symbols!");
  }

  /** The channel pages, between the cover and the last page (each render counted them anew) */
  get pages() {
    return this.newsContent.length;
  }

  uiTitle() {
    return this.name;
  }

  uiCanUse(user: Mob) {
    return user instanceof Human && (this.loc === user || (!!this.loc?.isTurf() && user.adjacent(this)));
  }

  /** notContent(): whether a censorship was in force when this was printed */
  notContent(L: number[]) {
    for (let i = L.length - 1; i >= 0; i--) {
      if (this.creationTime <= Math.abs(L[i])) continue;
      return L[i] > 0;
    }
    return false;
  }

  uiData(_user: Mob) {
    const pictures: Record<string, Picture> = {};
    let dat = "";
    const scribble = () => (this.scribblePage === this.currPage ? `<BR><I>There is a small scribble near the end of this page... It reads: "${this.scribble}"</I>` : "");
    switch (this.screen) {
      case PaperScreen.Cover:
        dat += "<DIV ALIGN='center'><B><FONT SIZE=6>The Griffon</FONT></B></div>";
        dat += "<DIV ALIGN='center'><FONT SIZE=2>Nanotrasen-standard newspaper, for use on Nanotrasen? Space Facilities</FONT></div><HR>";
        if (!this.newsContent.length) {
          if (this.wantedAuthor) dat += `Contents:<BR><ul><B><FONT COLOR='red'>**</FONT>Important Security Announcement<FONT COLOR='red'>**</FONT></B> <FONT SIZE=2>[page ${this.pages + 2}]</FONT><BR></ul>`;
          else dat += "<I>Other than the title, the rest of the newspaper is unprinted...</I>";
        } else {
          dat += "Contents:<BR><ul>";
          if (this.wantedAuthor) dat += `<B><FONT COLOR='red'>**</FONT>Important Security Announcement<FONT COLOR='red'>**</FONT></B> <FONT SIZE=2>[page ${this.pages + 2}]</FONT><BR>`;
          this.newsContent.forEach((NP, i) => (dat += `<B>${NP.channelName}</B> <FONT SIZE=2>[page ${i + 2}]</FONT><BR>`));
          dat += "</ul>";
        }
        dat += scribble();
        dat += `<HR><DIV STYLE='float:right;'>${link("next_page", "Next Page")}</DIV> <div style='float:left;'>${link("close", "Done reading")}</DIV>`;
        break;
      case PaperScreen.Channel: {
        // news_content[curr_page], counted from one
        const C = this.newsContent[this.currPage - 1];
        if (!C) break;
        dat += `<FONT SIZE=4><B>${C.channelName}</B></FONT><FONT SIZE=1> [created by: <FONT COLOR='maroon'>${e(C.returnAuthor(this.notContent(C.authorCensorTime)))}</FONT>]</FONT><BR><BR>`;
        if (this.notContent(C.dclassCensorTime)) dat += "This channel was deemed dangerous to the general welfare of the station and therefore marked with a <B><FONT COLOR='red'>D-Notice</B></FONT>. Its contents were not transferred to the newspaper at the time of printing.";
        else if (!C.messages.length) dat += "No Feed stories stem from this channel...";
        else {
          let i = 0;
          for (const M of C.messages) {
            if (M.creationTime > this.creationTime) {
              if (i === 0) dat += "No Feed stories stem from this channel...";
              break;
            }
            if (i === 0) dat += "<ul>";
            i++;
            dat += `-${M.returnBody(this.notContent(M.bodyCensorTime))} <BR>`;
            if (M.img) {
              pictures[`tmp_photo${i}.png`] = M.img;
              dat += `<canvas data-picture='tmp_photo${i}.png' width='180'></canvas><BR>`;
            }
            dat += `<FONT SIZE=1>[Story by <FONT COLOR='maroon'>${e(M.returnAuthor(this.notContent(M.authorCensorTime)))}</FONT>]</FONT><BR><BR>`;
          }
          dat += "</ul>";
        }
        dat += scribble();
        dat += `<BR><HR><DIV STYLE='float:left;'>${link("prev_page", "Previous Page")}</DIV> <DIV STYLE='float:right;'>${link("next_page", "Next Page")}</DIV>`;
        break;
      }
      case PaperScreen.Last:
        if (this.wantedAuthor !== null) {
          dat += "<DIV STYLE='float:center;'><FONT SIZE=4><B>Wanted Issue:</B></FONT SIZE></DIV><BR><BR>";
          dat += `<B>Criminal name</B>: <FONT COLOR='maroon'>${this.wantedCriminal ?? ""}</FONT><BR>`;
          dat += `<B>Description</B>: ${this.wantedBody ?? ""}<BR>`;
          dat += "<B>Photo:</B>: ";
          if (this.wantedPhoto) {
            pictures["tmp_photow.png"] = this.wantedPhoto;
            dat += "<BR><canvas data-picture='tmp_photow.png' width='180'></canvas>";
          } else dat += "None";
        } else dat += "<I>Apart from some uninteresting classified ads, there's nothing on this page...</I>";
        dat += scribble();
        dat += `<HR><DIV STYLE='float:left;'>${link("prev_page", "Previous Page")}</DIV>`;
        break;
    }
    dat += `<BR><HR><div align='center'>${this.currPage + 1}</div>`;
    return { html: dat, pictures };
  }

  uiAct(user: Mob, action: string) {
    user.setMachine(this);
    if (action === "close") {
      user.client?.closeWindow(`ui:${this.id}`);
      return false;
    }
    if (action === "next_page") {
      if (this.currPage === this.pages + 1) return false;
      // The middle runs to the end; the cover to the middle
      if (this.currPage === this.pages) this.screen = PaperScreen.Last;
      else if (this.currPage === 0) this.screen = PaperScreen.Channel;
      this.currPage++;
      this.playSound("pageturn", 50, true);
    } else if (action === "prev_page") {
      if (this.currPage === 0) return false;
      if (this.currPage === 1) this.screen = PaperScreen.Cover;
      else if (this.currPage === this.pages + 1) this.screen = PaperScreen.Channel;
      this.currPage--;
      this.playSound("pageturn", 50, true);
    }
    return this.loc?.isType("/mob") ?? false;
  }

  override async attackBy(W: Item, user: Mob) {
    if (!W.isType("/obj/item/pen")) return super.attackBy(W, user);
    if (!(user instanceof Human || user.isType("/mob/living/silicon"))) {
      user.toChat(`<span class='notice'>You scribble illegibly on ${e(this.name)}!</span>`);
      return true;
    }
    if (this.scribblePage === this.currPage) {
      user.toChat("<span class='notice'>There's already a scribble in this page... You wouldn't want to make things too cluttered, would you?</span>");
      return true;
    }
    const s = strippedInput(await prompts.text(user, "Newspaper", "Write something", MAX_MESSAGE_LEN));
    if (!s) return true;
    if (user.incapacitated() || !(this.loc === user || user.adjacent(this))) return true;
    this.scribblePage = this.currPage;
    this.scribble = s;
    this.attackSelf(user);
    return true;
  }
}

registerType("/obj/machinery/newscaster", Newscaster);
registerType("/obj/item/newspaper", Newspaper);
