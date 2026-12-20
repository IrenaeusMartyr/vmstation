// admin.dm's buttons and verbs: the admin newscaster, the Game Panel with its mode pickers and create panels
// (create_object.dm, create_turf.dm, create_mob.dm and html/create_object.html), rebooting and ending the round,
// Announce, Start Now, the entering, AI, respawn and guest toggles, the pre-game delay, Unprison, Podspawn and Spawn
// Cargo, the tinted welding helmets, the devil info, Create or modify area, kicking the lobby and dragging a ghost
// into a mob, and the greeting admins get when they log in or out
import { CloseCode, S2C } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../engine/atom";
import { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import { Turf } from "../engine/turf";
import { isSubtype, subtypesOf, typeExists } from "../engine/typetree";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { settings } from "../config";
import { log, LogCategory } from "../log";
import { prompts } from "../game/input";
import { addVerb } from "../game/verbs";
import { messageAdminsHtml } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { returnToLobby } from "../game/lobby";
import { SSticker } from "../game/ticker";
import { saveMode } from "../game/ticker";
import { modeTags, pickMode } from "../game/gamemodes/game_mode";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { displayTimeText, englishList } from "../game/util";
import { sendToLateJoin } from "../game/jobs";
import { isCentcomLevel } from "../game/levels";
import { minds } from "../game/mind";
import { Devil, isDevil } from "../game/antag/devil";
import { Carbon } from "../game/mobs/human";
import { Living } from "../game/mobs/living";
import { Cyborg } from "../game/mobs/silicon";
import { Observer } from "../game/mobs/observer";
import { createArea } from "../game/items/blueprints";
import { duplicateObject } from "../game/machinery/holodeck";
import { launchPod } from "../game/cargo/supplypod";
import { supplyPackMap, ADMIN_SPAWNED_1 } from "../game/cargo/packs";
import { FeedChannel, FeedMessage, newsNetwork, type WantedMessage } from "../game/machinery/newscaster";
import { weldingTint } from "../game/medical/internal_organs/eyes";
import { holderTopicHandlers } from "./topic";
import { holderHref } from "./player_panel";
import { markedDatumOf, pickClosestPath, locate, REF } from "./view_variables";
import { R_ADMIN, R_SERVER, R_SPAWN, R_VAREDIT, R_DEBUG } from "./rights";
import { restartWorld } from "./check_antagonists";
import { hrefTokenFormField } from "./holder";

const A = (args: Record<string, unknown>, text: string) => `<A ${holderHref(args)}>${text}</A>`;
const usrKey = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);
const adminLog = (text: string) => log(LogCategory.Admin, text);
const open = (p: Player, name: string, html: string, width: number, height: number, title = name, kind = "browse") =>
  p.openWindow({ id: `holder:${name}`, kind, title, width, height, data: { html } });

/** adminscrub(): the tags stripped out and cut to the limit */
export function adminscrub(t: string | null, limit = 1024): string {
  return (t ?? "").replace(/<[^>]*>/g, "").slice(0, limit);
}

// ---- the admin newscaster ----

const enum CasterScreen {
  Main = 0,
  Channels = 1,
  CreateChannel = 2,
  CreateStory = 3,
  StorySubmitted = 4,
  ChannelCreated = 5,
  StoryError = 6,
  ChannelError = 7,
  ShowChannel = 9,
  CensorStory = 10,
  DNotice = 11,
  CensorChannel = 12,
  DNoticeChannel = 13,
  Wanted = 14,
  WantedSubmitted = 15,
  WantedError = 16,
  WantedDeleted = 17,
  ViewWanted = 18,
  WantedEdited = 19,
}

const newWanted = (): WantedMessage => ({ active: false, criminal: "", body: "", scannedUser: null, isAdminMsg: false, img: null, photoFile: "" });
const rand9 = () => Math.floor(Math.random() * 10);

/** The holder's admincaster vars */
class AdminCaster {
  screen = CasterScreen.Main;
  feedChannel = new FeedChannel();
  feedMessage = new FeedMessage();
  wantedMessage = newWanted();
  signature = `Nanotrasen Officer #${rand9()}${rand9()}${rand9()}`;
}
const casters = new WeakMap<Player, AdminCaster>();
const casterOf = (p: Player) => {
  let c = casters.get(p);
  if (!c) {
    c = new AdminCaster();
    casters.set(p, c);
  }
  return c;
};

/** Feed datums by ref, for the censor links */
const feedRefs = new Map<string, FeedChannel | FeedMessage | import("../game/machinery/newscaster").FeedComment>();
let nextFeedRef = 1;
const feedRef = (d: FeedChannel | FeedMessage | import("../game/machinery/newscaster").FeedComment) => {
  for (const [k, v] of feedRefs) if (v === d) return k;
  const k = `feed${nextFeedRef++}`;
  feedRefs.set(k, d);
  return k;
};
const feedLocate = (k: unknown) => (typeof k === "string" ? feedRefs.get(k) ?? null : null);

const commentsLine = (n: number) => `${n} comment${n > 1 ? "s" : ""}`;

/** access_news_network() */
function accessNewsNetwork(p: Player) {
  if (!p.isAdmin()) return p.toChat("Error: you are not an admin!");
  const C = casterOf(p);
  const ch = C.feedChannel;
  let dat = "<HEAD><TITLE>Admin Newscaster</TITLE></HEAD><H3>Admin Newscaster Unit</H3>";
  const channelLinks = (key: string) => {
    if (!newsNetwork.channels.length) return "<I>No feed channels found active...</I><BR>";
    return newsNetwork.channels.map((CH) => `${A({ [key]: feedRef(CH) }, e(CH.channelName))} ${CH.censored ? "<FONT COLOR='red'>***</FONT>" : ""}<BR>`).join("");
  };
  switch (C.screen) {
    case CasterScreen.Main: {
      dat += "Welcome to the admin newscaster.<BR> Here you can add, edit and censor every newspiece on the network.";
      dat += "<BR>Feed channels and stories entered through here will be uneditable and handled as official news by the rest of the units.";
      dat += "<BR>Note that this panel allows full freedom over the news network, there are no constrictions except the few basic ones. Don't break things!</FONT>";
      if (newsNetwork.wantedIssue.active) dat += `<HR>${A({ ac_view_wanted: 1 }, "Read Wanted Issue")}`;
      dat += `<HR><BR>${A({ ac_create_channel: 1 }, "Create Feed Channel")}`;
      dat += `<BR>${A({ ac_view: 1 }, "View Feed Channels")}`;
      dat += `<BR>${A({ ac_create_feed_story: 1 }, "Submit new Feed story")}`;
      dat += `<BR><BR>${A({ ac_close: 1 }, "Exit")}`;
      const wantedAlready = newsNetwork.wantedIssue.active;
      dat += "<HR><B>Feed Security functions:</B><BR>";
      dat += `<BR>${A({ ac_menu_wanted: 1 }, `${wantedAlready ? "Manage" : "Publish"} "Wanted" Issue`)}`;
      dat += `<BR>${A({ ac_menu_censor_story: 1 }, "Censor Feed Stories")}`;
      dat += `<BR>${A({ ac_menu_censor_channel: 1 }, "Mark Feed Channel with Nanotrasen D-Notice (disables and locks the channel).")}`;
      dat += `<BR><HR>${A({ ac_set_signature: 1 }, `The newscaster recognises you as:<BR> <FONT COLOR='green'>${e(C.signature)}</FONT>`)}`;
      break;
    }
    case CasterScreen.Channels:
      dat += "Station Feed Channels<HR>";
      if (!newsNetwork.channels.length) dat += "<I>No active channels found...</I>";
      else {
        for (const CHANNEL of newsNetwork.channels) {
          if (CHANNEL.isAdminChannel) dat += `<B><FONT style='BACKGROUND-COLOR: LightGreen'>${A({ ac_show_channel: feedRef(CHANNEL) }, e(CHANNEL.channelName))}</FONT></B><BR>`;
          else dat += `<B>${A({ ac_show_channel: feedRef(CHANNEL) }, e(CHANNEL.channelName))} ${CHANNEL.censored ? "<FONT COLOR='red'>***</FONT>" : ""}<BR></B>`;
        }
      }
      dat += `<BR><HR>${A({ ac_refresh: 1 }, "Refresh")}`;
      dat += `<BR>${A({ ac_setScreen: 0 }, "Back")}`;
      break;
    case CasterScreen.CreateChannel:
      dat += "Creating new Feed Channel...";
      dat += `<HR><B>${A({ ac_set_channel_name: 1 }, "Channel Name")}:</B> ${e(ch.channelName)}<BR>`;
      dat += `<B>${A({ ac_set_signature: 1 }, "Channel Author")}:</B> <FONT COLOR='green'>${e(C.signature)}</FONT><BR>`;
      dat += `<B>${A({ ac_set_channel_lock: 1 }, "Will Accept Public Feeds")}:</B> ${ch.locked ? "NO" : "YES"}<BR><BR>`;
      dat += `<BR>${A({ ac_submit_new_channel: 1 }, "Submit")}<BR><BR>${A({ ac_setScreen: 0 }, "Cancel")}<BR>`;
      break;
    case CasterScreen.CreateStory:
      dat += "Creating new Feed Message...";
      dat += `<HR><B>${A({ ac_set_channel_receiving: 1 }, "Receiving Channel")}:</B> ${e(ch.channelName)}<BR>`;
      dat += `<B>Message Author:</B> <FONT COLOR='green'>${e(C.signature)}</FONT><BR>`;
      dat += `<B>${A({ ac_set_new_message: 1 }, "Message Body")}:</B> ${C.feedMessage.returnBody(-1)} <BR>`;
      dat += `<BR>${A({ ac_submit_new_message: 1 }, "Submit")}<BR><BR>${A({ ac_setScreen: 0 }, "Cancel")}<BR>`;
      break;
    case CasterScreen.StorySubmitted:
      dat += `Feed story successfully submitted to ${e(ch.channelName)}.<BR><BR>`;
      dat += `<BR>${A({ ac_setScreen: 0 }, "Return")}<BR>`;
      break;
    case CasterScreen.ChannelCreated:
      dat += `Feed Channel ${e(ch.channelName)} created successfully.<BR><BR>`;
      dat += `<BR>${A({ ac_setScreen: 0 }, "Return")}<BR>`;
      break;
    case CasterScreen.StoryError:
      dat += "<B><FONT COLOR='maroon'>ERROR: Could not submit Feed story to Network.</B></FONT><HR><BR>";
      if (ch.channelName === "") dat += "<FONT COLOR='maroon'>Invalid receiving channel name.</FONT><BR>";
      if (C.feedMessage.returnBody(-1) === "" || C.feedMessage.returnBody(-1) === "[REDACTED]") dat += "<FONT COLOR='maroon'>Invalid message body.</FONT><BR>";
      dat += `<BR>${A({ ac_setScreen: 3 }, "Return")}<BR>`;
      break;
    case CasterScreen.ChannelError:
      dat += "<B><FONT COLOR='maroon'>ERROR: Could not submit Feed Channel to Network.</B></FONT><HR><BR>";
      if (ch.channelName === "" || ch.channelName === "[REDACTED]") dat += "<FONT COLOR='maroon'>Invalid channel name.</FONT><BR>";
      if (newsNetwork.channels.some((FC) => FC.channelName === ch.channelName)) dat += "<FONT COLOR='maroon'>Channel name already in use.</FONT><BR>";
      dat += `<BR>${A({ ac_setScreen: 2 }, "Return")}<BR>`;
      break;
    case CasterScreen.ShowChannel:
      dat += `<B>${e(ch.channelName)}: </B><FONT SIZE=1>[created by: <FONT COLOR='maroon'>${e(ch.returnAuthor(-1))}</FONT>]</FONT><HR>`;
      if (ch.censored) {
        dat += "<FONT COLOR='red'><B>ATTENTION: </B></FONT>This channel has been deemed as threatening to the welfare of the station, and marked with a Nanotrasen D-Notice.<BR>";
        dat += "No further feed story additions are allowed while the D-Notice is in effect.</FONT><BR><BR>";
      } else if (!ch.messages.length) dat += "<I>No feed messages found in channel...</I><BR>";
      else {
        for (const MESSAGE of ch.messages) {
          dat += `-${MESSAGE.returnBody(-1)} <BR>`;
          if (MESSAGE.img && MESSAGE.photoFile) dat += `<img src='${e(MESSAGE.photoFile)}' width = '180'><BR><BR>`;
          dat += `<FONT SIZE=1>[Story by <FONT COLOR='maroon'>${e(MESSAGE.returnAuthor(-1))}</FONT>]</FONT><BR>`;
          dat += `${commentsLine(MESSAGE.comments.length)}:<br>`;
          for (const comment of MESSAGE.comments) dat += `${comment.body}<br><font size=1>${e(comment.author)} ${e(comment.timeStamp)}</font><br>`;
          dat += "<br>";
        }
      }
      dat += `<BR><HR>${A({ ac_refresh: 1 }, "Refresh")}`;
      dat += `<BR>${A({ ac_setScreen: 1 }, "Back")}`;
      break;
    case CasterScreen.CensorStory:
      dat += "<B>Nanotrasen Feed Censorship Tool</B><BR>";
      dat += "<FONT SIZE=1>NOTE: Due to the nature of news Feeds, total deletion of a Feed Story is not possible.<BR>";
      dat += "Keep in mind that users attempting to view a censored feed will instead see the [REDACTED] tag above it.</FONT>";
      dat += "<HR>Select Feed channel to get Stories from:<BR>";
      dat += channelLinks("ac_pick_censor_channel");
      dat += `<BR>${A({ ac_setScreen: 0 }, "Cancel")}`;
      break;
    case CasterScreen.DNotice:
      dat += "<B>Nanotrasen D-Notice Handler</B><HR>";
      dat += "<FONT SIZE=1>A D-Notice is to be bestowed upon the channel if the handling Authority deems it as harmful for the station's";
      dat += "morale, integrity or disciplinary behaviour. A D-Notice will render a channel unable to be updated by anyone, without deleting any feed";
      dat += "stories it might contain at the time. You can lift a D-Notice if you have the required access at any time.</FONT><HR>";
      dat += channelLinks("ac_pick_d_notice");
      dat += `<BR>${A({ ac_setScreen: 0 }, "Back")}`;
      break;
    case CasterScreen.CensorChannel:
      dat += `<B>${e(ch.channelName)}: </B><FONT SIZE=1>[ created by: <FONT COLOR='maroon'>${e(ch.returnAuthor(-1))}</FONT> ]</FONT><BR>`;
      dat += `<FONT SIZE=2>${A({ ac_censor_channel_author: feedRef(ch) }, ch.authorCensor ? "Undo Author censorship" : "Censor channel Author")}</FONT><HR>`;
      if (!ch.messages.length) dat += "<I>No feed messages found in channel...</I><BR>";
      else {
        for (const MESSAGE of ch.messages) {
          dat += `-${MESSAGE.returnBody(-1)} <BR><FONT SIZE=1>[Story by <FONT COLOR='maroon'>${e(MESSAGE.returnAuthor(-1))}</FONT>]</FONT><BR>`;
          dat += `<FONT SIZE=2>${A({ ac_censor_channel_story_body: feedRef(MESSAGE) }, MESSAGE.bodyCensor ? "Undo story censorship" : "Censor story")}  -  ${A({ ac_censor_channel_story_author: feedRef(MESSAGE) }, MESSAGE.authorCensor ? "Undo Author Censorship" : "Censor message Author")}</FONT><BR>`;
          dat += `${commentsLine(MESSAGE.comments.length)}: ${A({ ac_lock_comment: feedRef(MESSAGE) }, MESSAGE.locked ? "Unlock" : "Lock")}<br>`;
          for (const comment of MESSAGE.comments) dat += `${comment.body} ${A({ ac_del_comment: feedRef(comment), ac_del_comment_msg: feedRef(MESSAGE) }, "X")}<br><font size=1>${e(comment.author)} ${e(comment.timeStamp)}</font><br>`;
        }
      }
      dat += `<BR>${A({ ac_setScreen: 10 }, "Back")}`;
      break;
    case CasterScreen.DNoticeChannel:
      dat += `<B>${e(ch.channelName)}: </B><FONT SIZE=1>[ created by: <FONT COLOR='maroon'>${e(ch.returnAuthor(-1))}</FONT> ]</FONT><BR>`;
      dat += `Channel messages listed below. If you deem them dangerous to the station, you can ${A({ ac_toggle_d_notice: feedRef(ch) }, "Bestow a D-Notice upon the channel")}.<HR>`;
      if (ch.censored) {
        dat += "<FONT COLOR='red'><B>ATTENTION: </B></FONT>This channel has been deemed as threatening to the welfare of the station, and marked with a Nanotrasen D-Notice.<BR>";
        dat += "No further feed story additions are allowed while the D-Notice is in effect.</FONT><BR><BR>";
      } else if (!ch.messages.length) dat += "<I>No feed messages found in channel...</I><BR>";
      else for (const MESSAGE of ch.messages) dat += `-${MESSAGE.returnBody(-1)} <BR><FONT SIZE=1>[Story by <FONT COLOR='maroon'>${e(MESSAGE.returnAuthor(-1))}</FONT>]</FONT><BR>`;
      dat += `<BR>${A({ ac_setScreen: 11 }, "Back")}`;
      break;
    case CasterScreen.Wanted: {
      dat += "<B>Wanted Issue Handler:</B>";
      const wantedAlready = newsNetwork.wantedIssue.active;
      const endParam = wantedAlready ? 2 : 1;
      if (wantedAlready) dat += "<FONT SIZE=2><BR><I>A wanted issue is already in Feed Circulation. You can edit or cancel it below.</FONT></I>";
      dat += "<HR>";
      dat += `${A({ ac_set_wanted_name: 1 }, "Criminal Name")}: ${e(C.wantedMessage.criminal ?? "")} <BR>`;
      dat += `${A({ ac_set_wanted_desc: 1 }, "Description")}: ${e(C.wantedMessage.body ?? "")} <BR>`;
      if (wantedAlready) dat += `<B>Wanted Issue created by:</B><FONT COLOR='green'>${e(newsNetwork.wantedIssue.scannedUser ?? "")}</FONT><BR>`;
      else dat += `<B>Wanted Issue will be created under prosecutor:</B><FONT COLOR='green'>${e(C.signature)}</FONT><BR>`;
      dat += `<BR>${A({ ac_submit_wanted: endParam }, wantedAlready ? "Edit Issue" : "Submit")}`;
      if (wantedAlready) dat += `<BR>${A({ ac_cancel_wanted: 1 }, "Take down Issue")}`;
      dat += `<BR>${A({ ac_setScreen: 0 }, "Cancel")}`;
      break;
    }
    case CasterScreen.WantedSubmitted:
      dat += `<FONT COLOR='green'>Wanted issue for ${e(C.wantedMessage.criminal ?? "")} is now in Network Circulation.</FONT><BR><BR>`;
      dat += `<BR>${A({ ac_setScreen: 0 }, "Return")}<BR>`;
      break;
    case CasterScreen.WantedError:
      dat += "<B><FONT COLOR='maroon'>ERROR: Wanted Issue rejected by Network.</B></FONT><HR><BR>";
      if (C.wantedMessage.criminal === "" || C.wantedMessage.criminal === "[REDACTED]") dat += "<FONT COLOR='maroon'>Invalid name for person wanted.</FONT><BR>";
      if (C.wantedMessage.body === "" || C.wantedMessage.body === "[REDACTED]") dat += "<FONT COLOR='maroon'>Invalid description.</FONT><BR>";
      dat += `<BR>${A({ ac_setScreen: 0 }, "Return")}<BR>`;
      break;
    case CasterScreen.WantedDeleted:
      dat += "<B>Wanted Issue successfully deleted from Circulation</B><BR>";
      dat += `<BR>${A({ ac_setScreen: 0 }, "Return")}<BR>`;
      break;
    case CasterScreen.ViewWanted: {
      const W = newsNetwork.wantedIssue;
      dat += `<B><FONT COLOR ='maroon'>-- STATIONWIDE WANTED ISSUE --</B></FONT><BR><FONT SIZE=2>[Submitted by: <FONT COLOR='green'>${e(W.scannedUser ?? "")}</FONT>]</FONT><HR>`;
      dat += `<B>Criminal</B>: ${e(W.criminal ?? "")}<BR>`;
      dat += `<B>Description</B>: ${e(W.body ?? "")}<BR>`;
      dat += "<B>Photo:</B>: ";
      dat += W.img && W.photoFile ? `<BR><img src='${e(W.photoFile)}' width = '180'>` : "None";
      dat += `<BR>${A({ ac_setScreen: 0 }, "Back")}<BR>`;
      break;
    }
    case CasterScreen.WantedEdited:
      dat += `<FONT COLOR='green'>Wanted issue for ${e(C.wantedMessage.criminal ?? "")} successfully edited.</FONT><BR><BR>`;
      dat += `<BR>${A({ ac_setScreen: 0 }, "Return")}<BR>`;
      break;
    default:
      dat += "I'm sorry to break your immersion. This shit's bugged. Report this bug to Agouri, polyxenitopalidou@gmail.com";
  }
  open(p, "admincaster_main", dat, 400, 600, "Admin Newscaster");
}

/** findtext(x, " ") == 1: the leading spaces cut off one at a time */
const trimLeading = (t: string) => t.replace(/^ +/, "");

holderTopicHandlers.push(async (p, href) => {
  const keys = Object.keys(href).filter((k) => k.startsWith("ac_") && href[k] !== undefined && href[k] !== null && href[k] !== "");
  if (!keys.length) return false;
  if (!p.checkRights(R_ADMIN) || !p.mob) return true;
  const usr = p.mob;
  const C = casterOf(p);
  const has = (k: string) => keys.includes(k);
  if (has("ac_close")) {
    p.closeWindow("holder:admincaster_main");
    return true;
  }
  if (has("ac_view_wanted")) C.screen = CasterScreen.ViewWanted;
  else if (has("ac_set_channel_name")) C.feedChannel.channelName = trimLeading(strippedInputText(await prompts.text(usr, "Network Channel Handler", "Provide a Feed Channel Name.", 1024, "")));
  else if (has("ac_set_channel_lock")) C.feedChannel.locked = !C.feedChannel.locked;
  else if (has("ac_submit_new_channel")) {
    const check = newsNetwork.channels.some((FC) => FC.channelName === C.feedChannel.channelName);
    if (C.feedChannel.channelName === "" || C.feedChannel.channelName === "[REDACTED]" || check) C.screen = CasterScreen.ChannelError;
    else if ((await prompts.alert(usr, "Please confirm Feed channel creation.", "Network Channel Handler", ["Confirm", "Cancel"])) === "Confirm") {
      newsNetwork.createChannel(C.feedChannel.channelName, C.signature, C.feedChannel.locked, true);
      SSblackbox.recordFeedback(FeedbackType.Tally, "newscaster_channels", 1, C.feedChannel.channelName);
      adminLog(`${usrKey(p)} created command feed channel: ${C.feedChannel.channelName}!`);
      C.screen = CasterScreen.ChannelCreated;
    }
  } else if (has("ac_set_channel_receiving")) {
    const available = newsNetwork.channels.map((F) => F.channelName);
    C.feedChannel.channelName = adminscrub(await prompts.choose(usr, "Choose receiving Feed Channel.", available));
  } else if (has("ac_set_new_message")) {
    C.feedMessage.body = trimLeading(adminscrub(await prompts.text(usr, "Network Channel Handler", "Write your Feed story.", 1024, "")));
  } else if (has("ac_submit_new_message")) {
    if (C.feedMessage.returnBody(-1) === "" || C.feedMessage.returnBody(-1) === "[REDACTED]" || C.feedChannel.channelName === "") C.screen = CasterScreen.StoryError;
    else {
      newsNetwork.submitArticle(C.feedMessage.returnBody(-1), C.signature, C.feedChannel.channelName, null, true);
      SSblackbox.recordFeedback(FeedbackType.Amount, "newscaster_stories", 1);
      C.screen = CasterScreen.StorySubmitted;
    }
    adminLog(`${usrKey(p)} submitted a feed story to channel: ${C.feedChannel.channelName}!`);
  } else if (has("ac_create_channel")) C.screen = CasterScreen.CreateChannel;
  else if (has("ac_create_feed_story")) C.screen = CasterScreen.CreateStory;
  else if (has("ac_menu_censor_story")) C.screen = CasterScreen.CensorStory;
  else if (has("ac_menu_censor_channel")) C.screen = CasterScreen.DNotice;
  else if (has("ac_menu_wanted")) {
    if (newsNetwork.wantedIssue.active) {
      C.wantedMessage.criminal = newsNetwork.wantedIssue.criminal;
      C.wantedMessage.body = newsNetwork.wantedIssue.body;
    }
    C.screen = CasterScreen.Wanted;
  } else if (has("ac_set_wanted_name")) C.wantedMessage.criminal = trimLeading(adminscrub(await prompts.text(usr, "Network Security Handler", "Provide the name of the Wanted person.", 1024, "")));
  else if (has("ac_set_wanted_desc")) C.wantedMessage.body = trimLeading(adminscrub(await prompts.text(usr, "Network Security Handler", "Provide the a description of the Wanted person and any other details you deem important.", 1024, "")));
  else if (has("ac_submit_wanted")) {
    const inputParam = Number(href.ac_submit_wanted);
    if (C.wantedMessage.criminal === "" || C.wantedMessage.body === "") C.screen = CasterScreen.WantedError;
    else if ((await prompts.alert(usr, `Please confirm Wanted Issue ${inputParam === 1 ? "creation." : "edit."}`, "Network Security Handler", ["Confirm", "Cancel"])) === "Confirm") {
      // 1 submits a new wanted issue, 2 only edits the existing one
      if (inputParam === 1) {
        newsNetwork.submitWanted(C.wantedMessage.criminal ?? "", C.wantedMessage.body ?? "", C.signature, null, true, true);
        C.screen = CasterScreen.WantedSubmitted;
      } else {
        newsNetwork.submitWanted(C.wantedMessage.criminal ?? "", C.wantedMessage.body ?? "", C.signature, null);
        C.screen = CasterScreen.WantedEdited;
      }
      adminLog(`${usrKey(p)} issued a Station-wide Wanted Notification for ${C.wantedMessage.criminal}!`);
    }
  } else if (has("ac_cancel_wanted")) {
    if ((await prompts.alert(usr, "Please confirm Wanted Issue removal.", "Network Security Handler", ["Confirm", "Cancel"])) === "Confirm") {
      newsNetwork.deleteWanted();
      C.screen = CasterScreen.WantedDeleted;
    }
  } else if (has("ac_censor_channel_author")) (feedLocate(href.ac_censor_channel_author) as FeedChannel).toggleCensorAuthor();
  else if (has("ac_censor_channel_story_author")) (feedLocate(href.ac_censor_channel_story_author) as FeedMessage).toggleCensorAuthor();
  else if (has("ac_censor_channel_story_body")) (feedLocate(href.ac_censor_channel_story_body) as FeedMessage).toggleCensorBody();
  else if (has("ac_pick_d_notice")) {
    C.feedChannel = feedLocate(href.ac_pick_d_notice) as FeedChannel;
    C.screen = CasterScreen.DNoticeChannel;
  } else if (has("ac_toggle_d_notice")) (feedLocate(href.ac_toggle_d_notice) as FeedChannel).toggleCensorDclass();
  else if (has("ac_view")) C.screen = CasterScreen.Channels;
  else if (href.ac_setScreen !== undefined) {
    // Brings us to the main menu and resets all fields
    C.screen = Number(href.ac_setScreen);
    if (C.screen === CasterScreen.Main) {
      C.feedChannel = new FeedChannel();
      C.feedMessage = new FeedMessage();
      C.wantedMessage = newWanted();
    }
  } else if (has("ac_show_channel")) {
    C.feedChannel = feedLocate(href.ac_show_channel) as FeedChannel;
    C.screen = CasterScreen.ShowChannel;
  } else if (has("ac_pick_censor_channel")) {
    C.feedChannel = feedLocate(href.ac_pick_censor_channel) as FeedChannel;
    C.screen = CasterScreen.CensorChannel;
  } else if (has("ac_set_signature")) C.signature = adminscrub(await prompts.text(usr, "Network Identity Handler", "Provide your desired signature.", 1024, ""));
  else if (has("ac_del_comment")) {
    const FC = feedLocate(href.ac_del_comment);
    const FM = feedLocate(href.ac_del_comment_msg) as FeedMessage;
    FM.comments = FM.comments.filter((c) => c !== FC);
  } else if (has("ac_lock_comment")) {
    const FM = feedLocate(href.ac_lock_comment) as FeedMessage;
    FM.locked = !FM.locked;
  }
  accessNewsNetwork(p);
  return true;
});

/** stripped_input()'s result as text, a cancel being "" */
const strippedInputText = (t: string | null) => (t === null ? "" : e(t).slice(0, 1023).trim());

// ---- the Game Panel ----

/** Game() */
export function gamePanel(p: Player) {
  if (!p.isAdmin()) return;
  let dat = `<center><B>Game Panel</B></center><hr>\n${A({ c_mode: 1 }, "Change Game Mode")}<br>`;
  if (SSticker.modeChoice === "secret") dat += `${A({ f_secret: 1 }, "(Force Secret Mode)")}<br>`;
  dat += `<BR>${A({ create_object: 1 }, "Create Object")}<br>`;
  dat += `${A({ quick_create_object: 1 }, "Quick Create Object")}<br>`;
  dat += `${A({ create_turf: 1 }, "Create Turf")}<br>`;
  dat += `${A({ create_mob: 1 }, "Create Mob")}<br>`;
  const marked = markedDatumOf(p);
  if (marked && marked instanceof Object && "x" in marked && "loc" in marked) dat += `${A({ dupe_marked_datum: 1 }, "Duplicate Marked Datum")}<br>`;
  open(p, "admin2", dat, 210, 200, "Game Panel");
}

const modeName = (tag: string) => pickMode(tag).name;

/** HandleCMode() */
function handleCMode(p: Player) {
  if (!p.checkRights(R_ADMIN)) return;
  let dat = "<B>What mode do you wish to play?</B><HR>";
  for (const mode of modeTags()) dat += `${A({ c_mode2: mode }, e(modeName(mode)))}<br>`;
  dat += `${A({ c_mode2: "secret" }, "Secret")}<br>`;
  dat += `${A({ c_mode2: "random" }, "Random")}<br>`;
  dat += `Now: ${e(SSticker.modeChoice)}`;
  open(p, "c_mode", dat, 300, 400, "c_mode");
}

/** HandleFSecret() */
async function handleFSecret(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  if (SSticker.hasRoundStarted()) return void (await prompts.alert(p.mob, "The game has already started.", "", ["OK"]));
  if (SSticker.modeChoice !== "secret") return void (await prompts.alert(p.mob, "The game mode has to be secret!", "", ["OK"]));
  let dat = "<B>What game mode do you want to force secret to be? Use this if you want to change the game mode, but want the players to believe it's secret. This will only work if the current game mode is secret.</B><HR>";
  for (const mode of modeTags()) dat += `${A({ f_secret2: mode }, e(modeName(mode)))}<br>`;
  dat += `${A({ f_secret2: "secret" }, "Random (default)")}<br>`;
  dat += `Now: ${e(SSticker.secretForceMode)}`;
  open(p, "f_secret", dat, 300, 400, "f_secret");
}

/** html/create_object.html, with its list of types, title and the panel's ref filled in */
function createObjectHtml(title: string, types: string[]) {
  const options = types.map((t) => `<option value='${e(t)}'>${e(t)}</option>`).join("");
  return `<html><head><title>${e(title)}</title><style type="text/css">body { font-size: 9pt; font-family: Verdana, sans-serif; } h1, h2, h3, h4, h5, h6 { color: #00f; font-family: Georgia, Arial, sans-serif; } img { border: 0px; } p.lic { font-size: 6pt; }</style></head>
<body>
	<form name="spawner" action="byond://" method="get">${hrefTokenFormField()}
		Type <input type="text" name="filter" value="" data-filter="object_list" data-filter-empty="hide" style="width:280px;height:25"> <input type="button" value="Search"><br>
		Offset: <input type="text" name="offset" value="x,y,z" style="width:250px">
		A <input type="radio" name="offset_type" value="absolute">
		R <input type="radio" name="offset_type" value="relative" checked="checked"><br>
		Number: <input type="text" name="object_count" value="1" style="width:30px">
		Dir: <input type="text" name="object_dir" value="" style="width:30px">
		Name: <input type="text" name="object_name" value="" style="width:180px"><br>
		Where:
			<select name='object_where' style="width:320px">
				<option value='onfloor'>On floor below own mob</option>
				<option value='frompod'>On floor below own mob, dropped via supply pod</option>
				<option value='inhand'>In own mob's hand</option>
				<option value='inmarked'>In marked object</option>
			</select>
		<br><br>
		<select name="object_list" id="object_list" size="18" multiple style="width:98%">${options}</select><br>
		<input type="submit" value="spawn">
	</form>
</body></html>`;
}
const typesof = (root: string) => [root, ...subtypesOf(root)];
const createPanelHtml = new Map<string, string>();
function createPanel(p: Player, name: string, title: string, root: string) {
  let html = createPanelHtml.get(name);
  if (!html) {
    html = createObjectHtml(title, typesof(root));
    createPanelHtml.set(name, html);
  }
  open(p, name, html, 425, 475, title, "byond");
}

/** quick_create_object() */
const CREATE_OBJECT_FORMS = ["/obj", "/obj/structure", "/obj/machinery", "/obj/effect", "/obj/item", "/obj/item/clothing", "/obj/item/stack", "/obj/item", "/obj/item/reagent_containers", "/obj/item/gun"];
async function quickCreateObject(p: Player) {
  if (!p.mob) return;
  const path = await prompts.choose(p.mob, "Path: Select the path of the object you wish to create.", [...new Set(CREATE_OBJECT_FORMS)]);
  if (!path) return;
  createPanel(p, `qco${path}`, `Create ${path}`, path);
}

const VALID_DIRS = [1, 2, 4, 8, 5, 6, 9, 10];

/** Topic()'s object_list: the create panels' spawn button */
async function spawnObjectList(p: Player, href: Record<string, unknown>) {
  const usr = p.mob;
  if (!usr) return;
  const loc = usr.loc;
  const dirtyPaths: unknown[] = typeof href.object_list === "string" ? [href.object_list] : Array.isArray(href.object_list) ? href.object_list : [];
  const paths: string[] = [];
  for (const dirty of dirtyPaths) {
    const path = String(dirty);
    if (!typeExists(path)) continue;
    if (!isSubtype(path, "/obj") && !isSubtype(path, "/turf") && !isSubtype(path, "/mob") && !["/obj", "/turf", "/mob"].includes(path)) continue;
    paths.push(path);
  }
  if (paths.length > 5) return void (await prompts.alert(usr, "Select fewer object types, (max 5).", "", ["OK"]));
  const offset = String(href.offset ?? "").split(",");
  const number = Math.min(100, Math.max(1, Number(href.object_count) || 0));
  const X = offset.length > 0 ? Number(offset[0]) || 0 : 0;
  const Y = offset.length > 1 ? Number(offset[1]) || 0 : 0;
  const Z = offset.length > 2 ? Number(offset[2]) || 0 : 0;
  let objDir: number | null = Number(href.object_dir) || null;
  if (objDir && !VALID_DIRS.includes(objDir)) objDir = null;
  const objName = e(String(href.object_name ?? ""));
  let where = String(href.object_where ?? "");
  if (!["onfloor", "frompod", "inhand", "inmarked"].includes(where)) where = "onfloor";
  let target: Atom | null = null;
  switch (where) {
    case "inhand":
      if (!(usr instanceof Carbon) && !(usr instanceof Cyborg)) {
        p.toChat("Can only spawn in hand when you're a carbon mob or cyborg.");
        where = "onfloor";
      }
      target = usr;
      break;
    case "inmarked": {
      const marked = markedDatumOf(p);
      if (!marked) return p.toChat("You don't have any object marked. Abandoning spawn.");
      if (!(marked instanceof Object && "loc" in marked && "x" in marked)) return p.toChat("The object you have marked cannot be used as a target. Target must be of type /atom. Abandoning spawn.");
      target = marked as Atom;
      break;
    }
  }
  if (where === "onfloor" || where === "frompod") {
    if (href.offset_type === "absolute") target = world.turfAt(X, Y, Z);
    else if (href.offset_type === "relative" && loc) target = world.turfAt(loc.x + X, loc.y + Y, loc.z + Z);
  }
  let pod: import("../game/cargo/supplypod").SupplyPod | null = null;
  if (target) {
    if (where === "frompod") pod = world.spawn("/obj/structure/closet/supplypod/centcompod", null);
    for (const path of paths) {
      for (let i = 0; i < number; i++) {
        if (isSubtype(path, "/turf") || path === "/turf") {
          const N = (target as Turf).changeTurf?.(path);
          if (N && objName) N.name = objName;
          continue;
        }
        const O = world.spawn(path, where === "frompod" ? pod : target);
        if (O.destroyed) continue;
        O.flags1 |= ADMIN_SPAWNED_1;
        if (objDir) O.dir = objDir;
        if (objName) {
          O.name = objName;
          if (O instanceof Mob) O.realName = objName;
        }
        if (where === "inhand" && usr instanceof Living && O instanceof Item) {
          usr.putInHands(O);
          if (usr instanceof Cyborg && usr.module) {
            usr.module.addModule(O, true, true);
            usr.activateModule(O);
          }
        }
      }
    }
  }
  if (pod) launchPod(target as Turf, pod);
  const list = englishList(paths);
  const anyMob = paths.some((path) => path === "/mob" || isSubtype(path, "/mob"));
  if (number === 1) {
    adminLog(`${usrKey(p)} created a ${list}`);
    if (anyMob) messageAdminsHtml(`${e(usrKey(p))} created a ${e(list)}`);
  } else {
    adminLog(`${usrKey(p)} created ${number}ea ${list}`);
    if (anyMob) messageAdminsHtml(`${e(usrKey(p))} created ${number}ea ${e(list)}`);
  }
}

holderTopicHandlers.push(async (p, href) => {
  const has = (k: string) => href[k] !== undefined && href[k] !== null && href[k] !== "";
  if (has("c_mode")) {
    handleCMode(p);
    return true;
  }
  if (has("f_secret")) {
    await handleFSecret(p);
    return true;
  }
  if (has("c_mode2")) {
    if (!p.checkRights(R_ADMIN | R_SERVER) || !p.mob) return true;
    const mode = String(href.c_mode2);
    if (SSticker.hasRoundStarted()) {
      if ((await prompts.alert(p.mob, "The game has already started. Would you like to save this as the default mode effective next round?", "Save mode", ["Yes", "Cancel"])) === "Yes") saveMode(mode);
      handleCMode(p);
      return true;
    }
    SSticker.modeChoice = mode;
    adminLog(`${usrKey(p)} set the mode as ${mode}.`);
    messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} set the mode as ${e(mode)}.</span>`);
    world.broadcast(`<span class='adminnotice'><b>The mode is now: ${e(mode)}</b></span>`);
    gamePanel(p);
    if ((await prompts.alert(p.mob, "Would you like to save this as the default mode for the server?", "Save mode", ["Yes", "No"])) === "Yes") saveMode(SSticker.modeChoice);
    handleCMode(p);
    return true;
  }
  if (has("f_secret2")) {
    if (!p.checkRights(R_ADMIN | R_SERVER) || !p.mob) return true;
    if (SSticker.hasRoundStarted()) return void (await prompts.alert(p.mob, "The game has already started.", "", ["OK"])), true;
    if (SSticker.modeChoice !== "secret") return void (await prompts.alert(p.mob, "The game mode has to be secret!", "", ["OK"])), true;
    SSticker.secretForceMode = String(href.f_secret2);
    adminLog(`${usrKey(p)} set the forced secret mode as ${SSticker.secretForceMode}.`);
    messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} set the forced secret mode as ${e(SSticker.secretForceMode)}.</span>`);
    gamePanel(p);
    await handleFSecret(p);
    return true;
  }
  const create: [string, string, string, string][] = [["create_object", "create_object", "Create Object", "/obj"], ["create_turf", "create_turf", "Create Turf", "/turf"], ["create_mob", "create_mob", "Create Mob", "/mob"]];
  for (const [key, name, title, root] of create) {
    if (!has(key)) continue;
    if (p.checkRights(R_SPAWN)) createPanel(p, name, title, root);
    return true;
  }
  if (has("quick_create_object")) {
    if (p.checkRights(R_SPAWN)) await quickCreateObject(p);
    return true;
  }
  if (has("dupe_marked_datum")) {
    if (!p.checkRights(R_SPAWN)) return true;
    const marked = markedDatumOf(p) as Atom | null;
    if (marked && "loc" in marked) duplicateObject(marked, p.mob?.getTurf() ?? null, false, false);
    return true;
  }
  if (href.object_list !== undefined) {
    if (p.checkRights(R_SPAWN)) await spawnObjectList(p, href);
    return true;
  }
  if (has("admincheckdevilinfo")) {
    if (!p.checkRights(R_ADMIN)) return true;
    const M = locate(href.admincheckdevilinfo);
    if (M instanceof Living) outputDevilInfo(p, M);
    return true;
  }
  if (has("kick_all_from_lobby")) {
    if (!p.checkRights(R_ADMIN) || !p.mob) return true;
    if (SSticker.phase === "playing") {
      const afkonly = !!Number(href.afkonly);
      if ((await prompts.alert(p.mob, `Are you sure you want to kick all ${afkonly ? "AFK" : ""} clients from the lobby??`, "Message", ["Yes", "Cancel"])) !== "Yes") {
        p.toChat("Kick clients from lobby aborted");
        return true;
      }
      const listkicked = kickClientsInLobby(`<span class='danger'>You were kicked from the lobby by ${p.fakekey ? "an Administrator" : e(p.key)}.</span>`, afkonly);
      const strkicked = listkicked.join(", ");
      messageAdminsHtml(`${e(usrKey(p))} has kicked ${afkonly ? "all AFK" : "all"} clients from the lobby. ${listkicked.length} clients kicked: ${e(strkicked || "--")}`);
      adminLog(`${usrKey(p)} has kicked ${afkonly ? "all AFK" : "all"} clients from the lobby. ${listkicked.length} clients kicked: ${strkicked || "--"}`);
    } else p.toChat("You may only use this when the game is running.");
    return true;
  }
  return false;
});

// ---- the verbs ----

/** end_round() */
async function endRound(p: Player) {
  if (!p.isAdmin() || !p.mob) return;
  const confirm = await prompts.alert(p.mob, "End the round and  restart the game world?", "End Round", ["Yes", "Cancel"]);
  if (confirm === "Yes") {
    SSticker.forceEnding = true;
    SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "End Round");
  }
}

/** announce() */
async function announce(p: Player) {
  if (!p.isAdmin() || !p.mob) return;
  let message = await prompts.text(p.mob, "Admin Announce", "Global message to send:", 65536);
  if (message) {
    if (!p.checkRights(R_SERVER)) message = adminscrub(message, 500);
    world.broadcast(`<span class='adminnotice'><b>${p.fakekey ? "Administrator" : e(p.key)} Announces:</b></span>\n \t ${message}`);
    adminLog(`Announce: ${usrKey(p)} : ${message}`);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Announce");
}

/** startnow() */
function startNow(p: Player): boolean {
  if (SSticker.phase === "lobby" || !SSticker.initialized) {
    SSticker.startImmediately = true;
    adminLog(`${p.key} has started the game.`);
    const msg = !SSticker.initialized ? " (The server is still setting up, but the round will be started as soon as possible.)" : "";
    messageAdminsHtml(`<font color='blue'>${e(p.key)} has started the game.${msg}</font>`);
    SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Start Now");
    return true;
  }
  p.toChat("<font color='red'>Error: Start Now: Game has already started.</font>");
  return false;
}

const toggleFeedback = (name: string, on: boolean) => SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, [name, on ? "Enabled" : "Disabled"]);

/** toggleenter() */
function toggleEnter(p: Player) {
  SSticker.enterAllowed = !SSticker.enterAllowed;
  world.broadcast(SSticker.enterAllowed ? "<B>New players may now enter the game.</B>" : "<B>New players may no longer enter the game.</B>");
  adminLog(`${usrKey(p)} toggled new player game entering.`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} toggled new player game entering.</span>`);
  toggleFeedback("Toggle Entering", SSticker.enterAllowed);
}

/** toggleAI() */
function toggleAI(p: Player) {
  const alai = settings.game.allowAi;
  settings.game.allowAi = !alai;
  world.broadcast(alai ? "<B>The AI job is no longer chooseable.</B>" : "<B>The AI job is chooseable now.</B>");
  adminLog(`${usrKey(p)} toggled AI allowed.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle AI", !alai ? "Disabled" : "Enabled"]);
}

/** toggleaban() */
function toggleRespawn(p: Player) {
  const newNores = !settings.game.norespawn;
  settings.game.norespawn = newNores;
  world.broadcast(!newNores ? "<B>You may now respawn.</B>" : "<B>You may no longer respawn :(</B>");
  messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} toggled respawn to ${!newNores ? "On" : "Off"}.</span>`);
  adminLog(`${usrKey(p)} toggled respawn to ${!newNores ? "On" : "Off"}.`);
  toggleFeedback("Toggle Respawn", !newNores);
}

/** delay() */
async function delay(p: Player) {
  if (!p.mob) return;
  let newtime = await prompts.num(p.mob, "Set Delay", "Set a new time in seconds. Set -1 for indefinite delay.", Math.floor(SSticker.getTimeLeft() / 1000));
  if (SSticker.phase !== "lobby") return void (await prompts.alert(p.mob, "Too late... The game has already started!", "", ["OK"]));
  if (!newtime) return;
  newtime *= 1000;
  SSticker.setTimeLeft(newtime);
  if (newtime < 0) {
    world.broadcast("<b>The game start has been delayed.</b>");
    adminLog(`${usrKey(p)} delayed the round start.`);
  } else {
    world.broadcast(`<b>The game will start in ${displayTimeText(newtime)}.</b>`);
    for (const c of world.players) c.sendSound({ file: "sound/ai/attention", volume: 100 });
    adminLog(`${usrKey(p)} set the pre-game delay to ${displayTimeText(newtime)}.`);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Delay Game Start");
}

/** unprison() */
async function unprison(p: Player, M: Mob) {
  if (isCentcomLevel(M.z)) {
    sendToLateJoin(M);
    messageAdminsHtml(`${e(usrKey(p))} has unprisoned ${e(keyName(M))}`);
    adminLog(`${usrKey(p)} has unprisoned ${keyName(M)}`);
  } else if (p.mob) await prompts.alert(p.mob, `${M.name} is not prisoned.`, "", ["OK"]);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Unprison");
}

/** podspawn_atom() */
async function podspawnAtom(p: Player, object: string | null) {
  if (!p.checkRights(R_SPAWN)) return;
  const chosen = await pickClosestPath(p, object);
  if (!chosen) return;
  const T = p.mob?.getTurf() ?? null;
  if (!T) return;
  if (isSubtype(chosen, "/turf")) T.changeTurf(chosen);
  else {
    const pod = world.spawn<import("../game/cargo/supplypod").SupplyPod>("/obj/structure/closet/supplypod/centcompod", null);
    const A = world.spawn(chosen, pod);
    A.flags1 |= ADMIN_SPAWNED_1;
    launchPod(T, pod);
  }
  adminLog(`${usrKey(p)} pod-spawned ${chosen} at ${areaCoord(p.mob)}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Podspawn Atom");
}

/** spawn_cargo() */
async function spawnCargo(p: Player, object: string | null) {
  if (!p.checkRights(R_SPAWN)) return;
  const chosen = await pickClosestPath(p, object, ["/datum/supply_pack"]);
  if (!chosen || chosen === "/datum/supply_pack") return;
  const S = supplyPackMap().get(chosen);
  if (!S) return;
  S.adminSpawned = true;
  S.generate(p.mob?.getTurf() ?? null);
  adminLog(`${usrKey(p)} spawned cargo pack ${chosen} at ${areaCoord(p.mob)}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Spawn Cargo");
}

/** toggletintedweldhelmets() */
function toggleTintedWeldHelmets(p: Player) {
  weldingTint.enabled = !weldingTint.enabled;
  world.broadcast(weldingTint.enabled ? "<B>The tinted_weldhelh has been enabled!</B>" : "<B>The tinted_weldhelh has been disabled!</B>");
  adminLog(`${usrKey(p)} toggled tinted_weldhelh.`);
  messageAdminsHtml(`${e(usrKey(p))} toggled tinted_weldhelh.`);
  toggleFeedback("Toggle Tinted Welding Helmets", weldingTint.enabled);
}

/** toggleguests() */
function toggleGuests(p: Player) {
  const newGuestBan = !settings.game.guestBan;
  settings.game.guestBan = newGuestBan;
  world.broadcast(newGuestBan ? "<B>Guests may no longer enter the game.</B>" : "<B>Guests may now enter the game.</B>");
  adminLog(`${usrKey(p)} toggled guests game entering ${!newGuestBan ? "" : "dis"}allowed.`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} toggled guests game entering ${!newGuestBan ? "" : "dis"}allowed.</span>`);
  toggleFeedback("Toggle Guests", !newGuestBan);
}

/** output_all_devil_info() */
export function outputAllDevilInfo(p: Player) {
  let devilNumber = 0;
  for (const D of minds) {
    const devil = D.antagDatums.find((a): a is Devil => a instanceof Devil);
    if (!devil) continue;
    devilNumber++;
    p.toChat(`Devil #${devilNumber}:<br><br>${devil.printDevilInfo()}`);
  }
  if (!devilNumber) p.toChat("<b>No Devils located</b>");
}

/** output_devil_info() */
export function outputDevilInfo(p: Player, M: Living) {
  if (isDevil(M)) {
    const devil = M.mind?.antagDatums.find((a): a is Devil => a instanceof Devil);
    if (devil) p.toChat(devil.printDevilInfo());
  } else p.toChat(`<b>${e(M.name)} is not a devil.`);
}

/** kick_clients_in_lobby(): returns the keys of the kicked clients */
export function kickClientsInLobby(message: string | null, kickOnlyAfk = false): string[] {
  const kicked: string[] = [];
  for (const C of [...world.players]) {
    if (!(C.inLobby || C.mob?.isType("/mob/dead/new_player"))) continue;
    // Ignore clients who are not afk
    if (kickOnlyAfk && !C.isAfk()) continue;
    if (message) C.toChat(message);
    kicked.push(C.key);
    C.conn?.leave(CloseCode.Kicked);
  }
  return kicked;
}

/** cmd_ghost_drag(): true when the drag was trapped */
export async function cmdGhostDrag(p: Player, frommob: Observer, tomob: Mob): Promise<boolean> {
  // this is the exact two check rights checks required to edit a userkey with vv.
  if (!p.checkRights(R_VAREDIT) || !p.checkRights(R_SPAWN | R_DEBUG)) return false;
  if (!frommob.userkey || !p.mob) return false;
  let question = "";
  if (tomob.userkey) question = `This mob already has a user (${tomob.userkey}) in control of it! `;
  question += `Are you sure you want to place ${frommob.name}(${frommob.userkey}) in control of ${tomob.name}?`;
  if ((await prompts.alert(p.mob, question, "Place ghost in control of mob?", ["Yes", "No"])) !== "Yes") return true;
  // make sure the mobs don't go away while we waited for a response
  if (frommob.destroyed || tomob.destroyed) return true;
  tomob.ghostize(false);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} has put ${e(frommob.userkey ?? "")} in control of ${e(tomob.name)}.</span>`);
  adminLog(`${usrKey(p)} stuffed ${frommob.userkey} into ${tomob.name}.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Ghost Drag Control");
  if (frommob.client) frommob.client.setMob(tomob);
  else tomob.userkey = frommob.userkey;
  frommob.qdel();
  return true;
}
// observer/MouseDrop(): an admin who is a ghost drags another ghost onto a mob
world.events.on("mouseDropOnto", (from: Atom, to: Atom, user: Mob, out: { handled: boolean }) => {
  if (!(from instanceof Observer) || !(user instanceof Observer) || !user.client?.isAdmin()) return;
  if (!(to instanceof Living) && !(to instanceof Mob && to.isType("/mob/camera"))) return;
  out.handled = true;
  void cmdGhostDrag(user.client, from, to);
});

/** /client/proc/adminGreet(): the other admins hear of an admin logging in or out mid-round */
export function adminGreet(p: Player, logout = false) {
  if (!SSticker.hasRoundStarted()) return;
  let string = "";
  if (logout && settings.admins.announceAdminLogout) string = `Admin logout: ${e(keyName(p.mob ?? p.userkey))}`;
  else if (!logout && settings.admins.announceAdminLogin && p.prefs.announceLogin) string = `Admin login: ${e(keyName(p.mob ?? p.userkey))}`;
  if (string) messageAdminsHtml(string);
}

/** /mob/verb/abandon_mob(): back to the lobby, if respawning is allowed */
function abandonMob(p: Player) {
  const usr = p.mob;
  if (!usr || settings.game.norespawn) return;
  if (!(usr instanceof Living ? usr.stat === 2 : usr instanceof Observer) || !SSticker) return p.toChat("<span class='boldnotice'>You must be dead to use this!</span>");
  log(LogCategory.Game, `${keyName(usr)} used abandon mob.`);
  p.toChat("<span class='boldnotice'>Please roleplay correctly!</span>");
  returnToLobby(p);
}

const mobArgOf = async (p: Player, a: Record<string, unknown>, title: string): Promise<Mob | null> => {
  if (a.id !== undefined) {
    const M = world.get(Number(a.id));
    return M instanceof Mob ? M : null;
  }
  if (!p.mob) return null;
  const mobs = [...world.mobs].filter((m) => !m.destroyed);
  const names = mobs.map((m) => `${m.name} (${m.userkey ?? "no key"}) #${m.id}`);
  const pickName = await prompts.choose(p.mob, title, names);
  return pickName ? mobs[names.indexOf(pickName)] ?? null : null;
};

addVerb({ name: "access_news_network", label: "Access Newscaster Network", category: "Fun", rights: R_ADMIN, run: (p) => accessNewsNetwork(p) });
addVerb({ name: "Game", label: "Game Panel", category: "Admin", rights: R_ADMIN, run: (p) => gamePanel(p) });
// The Game Panel's links, as verbs of the Admin Panel
addVerb({ name: "game_panel_c_mode", label: "Change Game Mode", category: "Game Panel", rights: R_ADMIN, panelOnly: true, run: (p) => handleCMode(p) });
addVerb({ name: "game_panel_f_secret", label: "Force Secret Mode", category: "Game Panel", rights: R_ADMIN, panelOnly: true, available: () => SSticker.modeChoice === "secret", run: (p) => handleFSecret(p) });
addVerb({ name: "game_panel_create_object", label: "Create Object", category: "Game Panel", rights: R_SPAWN, panelOnly: true, run: (p) => createPanel(p, "create_object", "Create Object", "/obj") });
addVerb({ name: "game_panel_quick_create_object", label: "Quick Create Object", category: "Game Panel", rights: R_SPAWN, panelOnly: true, run: (p) => quickCreateObject(p) });
addVerb({ name: "game_panel_create_turf", label: "Create Turf", category: "Game Panel", rights: R_SPAWN, panelOnly: true, run: (p) => createPanel(p, "create_turf", "Create Turf", "/turf") });
addVerb({ name: "game_panel_create_mob", label: "Create Mob", category: "Game Panel", rights: R_SPAWN, panelOnly: true, run: (p) => createPanel(p, "create_mob", "Create Mob", "/mob") });
addVerb({ name: "game_panel_dupe_marked_datum", label: "Duplicate Marked Datum", category: "Game Panel", rights: R_SPAWN, panelOnly: true, available: (p) => { const m = markedDatumOf(p); return !!m && m instanceof Object && "x" in m && "loc" in m; }, run: (p) => { const marked = markedDatumOf(p) as Atom | null; if (marked && "loc" in marked) duplicateObject(marked, p.mob?.getTurf() ?? null, false, false); } });
addVerb({ name: "restart", label: "Reboot World", category: "Server", rights: R_SERVER, run: (p) => restartWorld(p) });
addVerb({ name: "end_round", label: "End Round", category: "Server", rights: R_SERVER, run: (p) => endRound(p) });
addVerb({ name: "announce", label: "Announce", category: "Special Verbs", rights: R_ADMIN, run: (p) => announce(p) });
addVerb({ name: "startnow", label: "Start Now", category: "Server", rights: R_SERVER, run: (p) => void startNow(p) });
addVerb({ name: "toggleenter", label: "Toggle Entering", category: "Server", rights: R_SERVER, run: (p) => toggleEnter(p) });
addVerb({ name: "toggleAI", label: "Toggle AI", category: "Server", rights: R_SERVER, run: (p) => toggleAI(p) });
addVerb({ name: "toggleaban", label: "Toggle Respawn", category: "Server", rights: R_SERVER, run: (p) => toggleRespawn(p) });
addVerb({ name: "delay", label: "Delay pre-game", category: "Server", rights: R_SERVER, run: (p) => delay(p) });
addVerb({ name: "unprison", label: "Unprison", category: "Admin", rights: R_ADMIN, run: async (p, a) => { const M = await mobArgOf(p, a, "Unprison"); if (M) await unprison(p, M); } });
addVerb({ name: "podspawn_atom", label: "Podspawn", category: "Debug", rights: R_SPAWN, run: (p, a) => podspawnAtom(p, typeof a.object === "string" ? a.object : null) });
addVerb({ name: "spawn_cargo", label: "Spawn Cargo", category: "Debug", rights: R_SPAWN, run: (p, a) => spawnCargo(p, typeof a.object === "string" ? a.object : null) });
addVerb({ name: "toggletintedweldhelmets", label: "Toggle tinted welding helmes", category: "Debug", rights: R_DEBUG, run: (p) => toggleTintedWeldHelmets(p) });
addVerb({ name: "toggleguests", label: "Toggle guests", category: "Server", rights: R_SERVER, run: (p) => toggleGuests(p) });
addVerb({ name: "create_or_modify_area", label: "Create or modify area", category: "Debug", rights: R_DEBUG, run: (p) => { if (p.mob) void createArea(p.mob); } });
addVerb({ name: "abandon_mob", label: "Respawn", category: "OOC", run: (p) => abandonMob(p) });

void REF;
void Turf;
