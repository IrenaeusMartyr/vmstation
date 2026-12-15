// The server and debug verbs: admin_verbs.dm's Deadmin and Readmin, diagnostics.dm (Display Air Status, Unfreeze
// Everyone, Radio report, Reload Admins), fps.dm, panicbunker.dm, getlogs.dm with files.dm's browse_files and
// file_spam_check, maprotation.dm, reestablish_db_connection.dm, cinematic.dm, tripAI.dm, machine_upgrade.dm,
// playsound.dm and possess.dm
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { hostAllowed, urlIsPublic } from "../net/public_address";
import { escapeHtml as e, type Atom } from "../engine/atom";
import { Mob } from "../engine/mob";
import { Obj, DANGEROUS_POSSESSION } from "../engine/obj";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { ADDRESS_LOG, log, LogCategory, LOG_DIR, readLogFile, roundLogDir } from "../log";
import { ROOT, loadSettings, settings } from "../config";
import { rankFor } from "../auth/session";
import { Master } from "../controllers/master";
import { db } from "../database/db";
import { prompts } from "../game/input";
import { addVerb, adminContextItems } from "../game/verbs";
import { messageAdmins, messageAdminsHtml } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { adminLookupFlw } from "../game/admin_links";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { SSticker } from "../game/ticker";
import { maplist, defaultMap, changemap, maprotate } from "../game/map_config";
import { SSradio } from "../game/radio_frequency";
import { atmosanalyzerScan } from "../game/atmos/machines";
import { cinematicIds, playCinematic } from "../game/cinematic";
import { chatOutputOf } from "../game/chat_output";
import { Machinery } from "../game/machinery/machinery";
import { StockPart } from "../game/machinery/construction";
import { Human } from "../game/mobs/human";
import { displayTimeText } from "../game/util";
import { deactivate } from "./deadmin";
import { holderOf, loadAdmins } from "./holder";
import { massModifyObjectVariables } from "./mass_edit_variables";
import { cmdAdminModAntagRep } from "./random_verbs";
import { holderTopicHandlers } from "./topic";
import { smite } from "./admin";
import { checkAntagonists } from "./check_antagonists";
import type { Item } from "../engine/item";
import { R_ADMIN, R_BAN, R_DEBUG, R_FUN, R_POSSESS, R_SERVER, R_SOUND, R_VAREDIT } from "./rights";

const tally = (name: string) => SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, name);
const usrKey = (p: Player) => keyName(p.mob ?? p.userkey);

// ---- admin_verbs.dm ----

/** deadmin(): shed your admin powers */
function deadmin(p: Player) {
  if (!p.rank) return;
  deactivate(p);
  p.toChat("<span class='interface'>You are now a normal player.</span>");
  log(LogCategory.Admin, `${p.key} deadmined themself.`);
  messageAdmins(`${p.key} deadmined themself.`);
  tally("Deadmin");
}

/** readmin(): regain your admin powers, from the deadmins list or the admin datums */
function readmin(p: Player) {
  const A = holderOf(p);
  if (A) A.associate(p);
  else if (p.holdRank) {
    // a rank given without a datum
    p.rank = p.holdRank;
    p.holdRank = null;
  } else {
    const msg = " is trying to readmin but they have no deadmin entry";
    messageAdmins(`${usrKey(p)}${msg}`);
    log(LogCategory.AdminPrivate, `${usrKey(p)}${msg}`);
    return;
  }
  p.toChat("<span class='interface'>You are now an admin.</span>");
  messageAdmins(`${p.key} re-adminned themselves.`);
  log(LogCategory.Admin, `${p.key} re-adminned themselves.`);
  tally("Readmin");
}

// ---- diagnostics.dm ----

/** air_status() */
function airStatus(p: Player, target: Atom | null) {
  if (!target?.isTurf() || !p.mob) return;
  atmosanalyzerScan(p.mob, target, true);
  tally("Show Air Status");
}

/** fix_next_move(): Unfreeze Everyone */
function fixNextMove(p: Player) {
  let largestMoveTime = 0;
  let largestClickTime = 0;
  let largestMoveMob: Mob | null = null;
  let largestClickMob: Mob | null = null;
  const now = Date.now();
  // next_move and next_click are wall-clock milliseconds here, the delays are shown in frames as the original did
  const frames = (ms: number) => Math.round(ms / Master.tickMs);
  for (const M of world.mobs) {
    if (!M.client) continue;
    const nextMove = frames(M.nextMove - now);
    const nextClick = frames(M.nextClick - now);
    if (nextMove >= largestMoveTime) {
      largestMoveMob = M;
      largestMoveTime = nextMove > 0 ? nextMove : 1;
    }
    if (nextClick >= largestClickTime) {
      largestClickMob = M;
      largestClickTime = nextClick > 0 ? nextClick : 0;
    }
    log(LogCategory.Admin, `DEBUG: ${keyName(M)}  next_move = ${M.nextMove}  lastDblClick = ${M.nextClick}  world.time = ${world.time}`);
    M.nextMove = 1;
    M.nextClick = 0;
  }
  const frameTime = (n: number) => displayTimeText((n * Master.tickMs) / 100);
  messageAdminsHtml(`${largestMoveMob ? adminLookupFlw(largestMoveMob) : ""} had the largest move delay with ${largestMoveTime} frames / ${frameTime(largestMoveTime)}!`);
  messageAdminsHtml(`${largestClickMob ? adminLookupFlw(largestClickMob) : ""} had the largest click delay with ${largestClickTime} frames / ${frameTime(largestClickTime)}!`);
  messageAdmins(`world.time = ${world.time}`);
  tally("Unfreeze Everyone");
  void p;
}

/** radio_report() */
function radioReport(p: Player) {
  let output = "<b>Radio Report</b><hr>";
  for (const [fq, fqs] of SSradio.frequencies) {
    output += `<b>Freq: ${fq}</b><br>`;
    if (!fqs) {
      output += "&nbsp;&nbsp;<b>ERROR</b><br>";
      continue;
    }
    for (const [filter, f] of fqs.devices) {
      if (!f) {
        output += `&nbsp;&nbsp;${e(filter)}: ERROR<br>`;
        continue;
      }
      output += `&nbsp;&nbsp;${e(filter)}: ${f.size}<br>`;
      for (const device of f) output += `&nbsp;&nbsp;&nbsp;&nbsp;${e(device.name)} (${e(areaCoord(device))})<br>`;
    }
  }
  p.openWindow({ id: "radioreport", kind: "browse", title: "Radio Report", width: 480, height: 600, data: { html: output } });
  tally("Show Radio Report");
}

/** reload_admins(): load_admins() reads the admin list again and every client takes its rank from it */
async function reloadAdmins(p: Player) {
  if (!p.rank) return;
  if ((await prompts.alert(p, "Are you sure you want to reload all admins?", "Confirm", ["Yes", "No"])) !== "Yes") return;
  const fresh = loadSettings().admins;
  settings.admins.users = fresh.users;
  settings.admins.ranks = fresh.ranks;
  for (const C of world.players) if (C.rank) world.events.emit("adminDeactivating", C);
  await loadAdmins();
  tally("Reload All Admins");
  messageAdminsHtml(`${e(usrKey(p))} manually reloaded admins`);
}

// ---- fps.dm ----

/** set_server_fps() */
async function setServerFps(p: Player) {
  if (!p.checkRights(R_DEBUG)) return;
  const cfgFps = settings.server.tickRate;
  const worldFps = Math.round(1000 / Master.tickMs);
  const newFps = Math.round((await prompts.num(p, "FPS", `Sets game frames-per-second. Can potentially break the game (default: ${cfgFps})`, worldFps)) ?? 0);
  if (newFps <= 0) return p.toChat("<span class='danger'>Error: set_server_fps(): Invalid world.fps value. No changes made.</span>");
  if (newFps > cfgFps * 1.5) {
    if ((await prompts.alert(p, `You are setting fps to a high value:\n\t${newFps} frames-per-second\n\tconfig.fps = ${cfgFps}`, "Warning!", ["Confirm", "ABORT-ABORT-ABORT"])) !== "Confirm") return;
  }
  const msg = `${usrKey(p)} has modified world.fps to ${newFps}`;
  log(LogCategory.Admin, msg);
  messageAdmins(msg);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Set Server FPS", String(newFps)]);
  settings.server.tickRate = newFps;
  // world.change_fps()
  Master.tickMs = Math.round(1000 / newFps);
}

// ---- panicbunker.dm ----

/** panicbunker() */
async function panicbunker(p: Player) {
  if (!settings.database.enabled) return p.toChat("<span class='adminnotice'>The Database is not enabled!</span>");
  const newPb = !settings.game.panicBunker;
  settings.game.panicBunker = newPb;
  log(LogCategory.Admin, `${usrKey(p)} has toggled the Panic Bunker, it is now ${newPb ? "on" : "off"}`);
  messageAdminsHtml(`${e(usrKey(p))} has toggled the Panic Bunker, it is now ${newPb ? "enabled" : "disabled"}.`);
  if (newPb && !(await db.connect())) messageAdmins("The Database is not connected! Panic bunker will not work until the connection is reestablished.");
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle Panic Bunker", newPb ? "Enabled" : "Disabled"]);
}

// ---- getlogs.dm and files.dm ----

const VALID_EXTENSIONS = ["txt", "log", "htm", "html"];
/** FTPDELAY: 200 tick delay to discourage spam */
const FTPDELAY = 200;
/** ADMIN_FTPDELAY_MODIFIER: admins get to spam files faster since we ~trust~ them! */
const ADMIN_FTPDELAY_MODIFIER = 0.5;
/** GLOB.fileaccess_timer */
let fileaccessTimer = 0;

/** flist(): a folder's entries, folders ending in "/" */
const flist = (dir: string) => {
  try {
    // a link is left out: it could lead out of the folder
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() || d.isFile()).map((d) => (d.isDirectory() ? `${d.name}/` : d.name)).sort();
  } catch {
    return [];
  }
};

/**
 * The real path of a file under a folder, or null when it is not there or not inside it. Links are resolved first, and
 * "inside" is by path.relative(): a prefix test would let logs-old/ pass for logs/
 */
export function insideFolder(root: string, rel: string): string | null {
  try {
    const base = fs.realpathSync(root);
    const full = fs.realpathSync(path.join(base, rel));
    const within = path.relative(base, full);
    return within && !within.startsWith("..") && !path.isAbsolute(within) ? full : null;
  } catch {
    return null;
  }
}

/** browse_files(): walk down from the root, a file at a time, and return the file picked */
async function browseFiles(p: Player, root: string, maxIterations = 10): Promise<string | null> {
  let rel = "";
  for (let i = 0; i < maxIterations; i++) {
    // Players' addresses are for those who may ban
    const choices = flist(path.join(root, rel)).filter((f) => !f.startsWith(ADDRESS_LOG) || p.checkRights(R_BAN));
    if (rel !== "") choices.unshift("/");
    const choice = await prompts.choose(p, "Choose a file to access:", choices);
    if (choice === null || choice === undefined) return null;
    if (choice === "/") {
      rel = "";
      continue;
    }
    rel += choice;
    // didn't choose a directory, no need to iterate again
    if (!rel.endsWith("/")) break;
  }
  const validExt = new RegExp(`\\.(${VALID_EXTENSIONS.join("|")})(\\.gz)?$`, "i");
  const full = insideFolder(root, rel);
  if (!full || !fs.statSync(full).isFile() || !validExt.test(full)) {
    p.toChat(`<font color='red'>Error: browse_files(): File not found/Invalid file(${e(rel)}).</font>`);
    return null;
  }
  return full;
}

/** file_spam_check() */
function fileSpamCheck(p: Player): boolean {
  const timeToWait = fileaccessTimer - world.time;
  if (timeToWait > 0) {
    p.toChat(`<font color='red'>Error: file_spam_check(): Spam. Please wait ${displayTimeText(timeToWait)}.</font>`);
    return true;
  }
  let delay = FTPDELAY;
  if (p.rank) delay *= ADMIN_FTPDELAY_MODIFIER;
  fileaccessTimer = world.time + delay;
  return false;
}

/** browseserverlogs() */
async function browseServerLogs(p: Player, root = LOG_DIR) {
  const file = await browseFiles(p, root);
  if (!file) return;
  if (fileSpamCheck(p)) return;
  const shown = path.relative(fs.realpathSync(LOG_DIR), file);
  messageAdminsHtml(`${e(usrKey(p))} accessed file: ${e(shown)}`);
  // Open (in your system's text editor) runs the file on the client's machine, which a browser can't
  const choice = await prompts.alert(p, "View (in game), Open (in your system's text editor), or Download?", shown, ["View", "Open", "Download"]);
  const text = readLogFile(file);
  switch (choice) {
    case "View":
      p.openWindow({ id: `viewfile.${shown}`, kind: "browse", title: shown, width: 800, height: 600, data: { html: `<pre style='word-wrap: break-word;'>${e(text)}</pre>` } });
      break;
    case "Open":
    case "Download": {
      const { ftp } = await import("../game/input");
      ftp(p, text, path.basename(file));
      break;
    }
    default:
      return;
  }
  p.toChat(`Attempting to send ${e(shown)}, this may take a fair few minutes if the file is very large.`);
}

// ---- maprotation.dm ----

/** forcerandomrotate() */
async function forceRandomRotate(p: Player) {
  if ((await prompts.alert(p, "Force a random map rotation to trigger?", "Rotate map?", ["Yes", "Cancel"])) !== "Yes") return;
  messageAdminsHtml(`${e(usrKey(p))} is forcing a random map rotation.`);
  log(LogCategory.Admin, `${usrKey(p)} is forcing a random map rotation.`);
  SSticker.maprotatechecked = true;
  maprotate();
}

/** adminchangemap() */
async function adminChangeMap(p: Player) {
  const choices = new Map<string, (typeof maplist extends Map<string, infer V> ? V : never)>();
  for (const VM of maplist.values()) {
    let mapname = VM.mapName;
    if (VM === defaultMap()) mapname += " (Default)";
    if (VM.configMinUsers > 0 || VM.configMaxUsers > 0) {
      mapname += ` [${VM.configMinUsers > 0 ? VM.configMinUsers : 0}-${VM.configMaxUsers > 0 ? VM.configMaxUsers : "inf"}]`;
    }
    choices.set(mapname, VM);
  }
  const chosen = await prompts.choose(p, "Choose a map to change to", [...choices.keys()]);
  if (!chosen) return;
  SSticker.maprotatechecked = true;
  const VM = choices.get(chosen);
  if (!VM) return;
  messageAdminsHtml(`${e(usrKey(p))} is changing the map to ${e(VM.mapName)}`);
  log(LogCategory.Admin, `${usrKey(p)} is changing the map to ${VM.mapName}`);
  // The original then announces the change only when changemap() returns 0, which it never does (TRUE or null)
  changemap(VM);
}

// ---- reestablish_db_connection.dm ----

/** reestablish_db_connection() */
async function reestablishDbConnection(p: Player) {
  if (!settings.database.enabled) return p.toChat("<span class='adminnotice'>The Database is not enabled!</span>");
  if (db.enabled) {
    if (!p.checkRights(R_DEBUG)) {
      await prompts.alert(p, "The database is already connected! (Only those with +debug can force a reconnection)", "The database is already connected!", ["Ok"]);
      return;
    }
    if ((await prompts.alert(p, "The database is already connected! If you *KNOW* that this is incorrect, you can force a reconnection", "The database is already connected!", ["Force Reconnect", "Cancel"])) !== "Force Reconnect") return;
    await db.disconnect();
    log(LogCategory.Admin, `${usrKey(p)} has forced the database to disconnect`);
    messageAdminsHtml(`${e(usrKey(p))} has <b>forced</b> the database to disconnect!`);
    tally("Force Reestablished Database Connection");
  }
  log(LogCategory.Admin, `${usrKey(p)} is attempting to re-established the DB Connection`);
  messageAdminsHtml(`${e(usrKey(p))} is attempting to re-established the DB Connection`);
  tally("Reestablished Database Connection");
  db.failedConnections = 0;
  if (!(await db.connect())) messageAdmins(`Database connection failed: ${db.errorMsg}`);
  else messageAdmins("Database connection re-established");
}

// ---- cinematic.dm, tripAI.dm, machine_upgrade.dm ----

/** cinematic() */
async function cinematic(p: Player) {
  const choice = await prompts.choose(p, "Cinematic", cinematicIds());
  if (choice) void playCinematic(choice, "world");
}

/** triple_ai(): Create AI Triumvirate */
function tripleAi(p: Player) {
  // current_state > GAME_STATE_PREGAME
  if (SSticker.phase !== "lobby") return p.toChat("This option is currently only usable during pregame. This may change at a later date.");
  if (SSticker.triai) {
    SSticker.triai = false;
    p.toChat("Only one AI will be spawned at round start.");
    messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} has toggled off triple AIs at round start.</span>`);
  } else {
    SSticker.triai = true;
    p.toChat("There will be an AI Triumvirate at round start.");
    messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} has toggled on triple AIs at round start.</span>`);
  }
}

/** machine_upgrade(): Tweak Component Ratings */
async function machineUpgrade(p: Player, M: Atom | null) {
  if (!(M instanceof Machinery)) return;
  const newRating = (await prompts.num(p, "Num", "Enter new rating:")) ?? 0;
  const parts = Machinery.componentPartsOf(M);
  if (newRating && parts.length) {
    for (const P of parts) if (P instanceof StockPart) P.rating = newRating;
    (M as Machinery & { refreshParts?(): void }).refreshParts?.();
  }
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Machine Upgrade", String(newRating)]);
}

// ---- playsound.dm ----

/** S as sound: a sound from the game's own files, by its path */
async function soundArg(p: Player, title: string): Promise<string | null> {
  const S = (await prompts.text(p, title, "Sound file (sound/...):", 256, ""))?.trim().replace(/\.ogg$/, "") ?? "";
  if (!S) return null;
  if (!/^[\w/.-]+$/.test(S) || S.includes("..") || !fs.existsSync(path.join(ROOT, "client/public/assets", `${S}.ogg`))) {
    p.toChat(`<span class='warning'>${e(S)} is not a sound.</span>`);
    return null;
  }
  return S;
}

/** play_sound(): Play Global Sound */
async function playSound(p: Player) {
  if (!p.checkRights(R_SOUND)) return;
  const S = await soundArg(p, "Play Global Sound");
  if (!S) return;
  let vol = await prompts.num(p, "", "What volume would you like the sound to play at?", 100);
  if (!vol) return;
  vol = Math.max(1, Math.min(100, vol));
  const res = await prompts.alert(p, "Show the title of this song to the players?", "", ["Yes", "No", "Cancel"]);
  if (res === "Yes") world.broadcast(`<span class='boldannounce'>An admin played: ${e(S)}</span>`);
  else if (res === "Cancel") return;
  log(LogCategory.Admin, `${usrKey(p)} played sound ${S}`);
  messageAdminsHtml(`${e(usrKey(p))} played sound ${e(S)}`);
  for (const C of world.players) {
    // the admin music volume preference scales it; at 0 it isn't heard
    if (!C.prefs.hearMidis || !C.prefs.adminMusicVolume) continue;
    C.sendSound({ file: S, volume: vol * (C.prefs.adminMusicVolume / 100), channel: "admin", wait: true });
  }
  tally("Play Global Sound");
}

/** play_local_sound() */
async function playLocalSound(p: Player) {
  if (!p.checkRights(R_SOUND)) return;
  const S = await soundArg(p, "Play Local Sound");
  if (!S) return;
  log(LogCategory.Admin, `${usrKey(p)} played a local sound ${S}`);
  messageAdminsHtml(`${e(usrKey(p))} played a local sound ${e(S)}`);
  p.mob?.getTurf()?.playSound(S, 50, false);
  tally("Play Local Sound");
}

/** GLOB.is_http_protocol */
const IS_HTTP_PROTOCOL = /^https?:\/\//;

/** play_web_sound(): Play Internet Sound through youtube-dl */
async function playWebSound(p: Player) {
  if (!p.checkRights(R_SOUND)) return;
  const ytdl = settings.game.invokeYoutubedl;
  if (!ytdl) return p.toChat("<span class='boldwarning'>Youtube-dl was not configured, action unavailable</span>");
  let webSoundInput = await prompts.text(p, "Play Internet Sound via youtube-dl", "Enter content URL (supported sites only, leave blank to stop playing)", 1024, "");
  if (typeof webSoundInput === "string") {
    let webSoundUrl = "";
    let stopWebSounds = false;
    const musicExtraData: { start?: number; end?: number } = {};
    if (webSoundInput.length) {
      webSoundInput = webSoundInput.trim();
      if (webSoundInput.includes(":") && !IS_HTTP_PROTOCOL.test(webSoundInput)) {
        p.toChat("<span class='boldwarning'>Non-http(s) URIs are not allowed.</span>");
        p.toChat("<span class='warning'>For youtube-dl shortcuts like ytsearch: please use the appropriate full url from the website.</span>");
        return;
      }
      // The server makes this request itself: never to its own machine, its private network or a metadata service
      if (!(await urlIsPublic(/^https?:\/\//i.test(webSoundInput) ? webSoundInput : `https://${webSoundInput}`))) {
        p.toChat("<span class='boldwarning'>BLOCKED: that address is not on the public internet.</span>");
        return;
      }
      // shelleo(), without a shell: the url is one argument. YOUTUBEDL_PROXY sends it out through a proxy, so the site sees that address and not this server's
      const proxy = settings.game.youtubedlProxy ? ["--proxy", settings.game.youtubedlProxy] : [];
      const output = await new Promise<{ errorlevel: number; stdout: string; stderr: string }>((resolve) => {
        execFile(ytdl, [...proxy, "--geo-bypass", "--format", "bestaudio[ext=mp3]/best[ext=mp4][height<=360]/bestaudio[ext=m4a]/bestaudio[ext=aac]", "--dump-single-json", "--no-playlist", "--", webSoundInput!], { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
          resolve({ errorlevel: err ? Number((err as NodeJS.ErrnoException & { code?: unknown }).code) || 1 : 0, stdout: String(stdout), stderr: String(stderr) });
        });
      });
      if (!output.errorlevel) {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(output.stdout);
        } catch (err) {
          p.toChat("<span class='boldwarning'>Youtube-dl JSON parsing FAILED:</span>");
          p.toChat(`<span class='warning'>${e(String(err))}: ${e(output.stdout)}</span>`);
          return;
        }
        if (data.url) {
          webSoundUrl = String(data.url);
          const title = String(data.title);
          let webpageUrl = e(title);
          if (data.webpage_url) webpageUrl = `<a href="${e(String(data.webpage_url))}">${e(title)}</a>`;
          musicExtraData.start = data.start_time as number;
          musicExtraData.end = data.end_time as number;
          const res = await prompts.alert(p, `Show the title of and link to this song to the players?\n${title}`, "", ["No", "Yes", "Cancel"]);
          if (res === "Yes") world.broadcast(`<span class='boldannounce'>An admin played: ${webpageUrl}</span>`);
          else if (res === "Cancel") return;
          SSblackbox.recordFeedback(FeedbackType.NestedTally, "played_url", 1, [p.userkey, webSoundInput]);
          log(LogCategory.Admin, `${usrKey(p)} played web sound: ${webSoundInput}`);
          messageAdmins(`${usrKey(p)} played web sound: ${webSoundInput}`);
        }
      } else {
        p.toChat("<span class='boldwarning'>Youtube-dl URL retrieval FAILED:</span>");
        // the last line says what went wrong; the rest can quote whatever the far end answered
        p.toChat(`<span class='warning'>${e(output.stderr.trim().split("\n").pop()?.slice(0, 300) ?? "")}</span>`);
      }
    } else {
      // pressed ok with blank
      log(LogCategory.Admin, `${usrKey(p)} stopped web sound`);
      messageAdmins(`${usrKey(p)} stopped web sound`);
      webSoundUrl = "";
      stopWebSounds = true;
    }
    if (webSoundUrl && !IS_HTTP_PROTOCOL.test(webSoundUrl)) {
      p.toChat("<span class='boldwarning'>BLOCKED: Content URL not using http(s) protocol</span>");
      p.toChat("<span class='warning'>The media provider returned a content URL that isn't using the HTTP or HTTPS protocol</span>");
      return;
    }
    if (webSoundUrl && !hostAllowed(webSoundUrl, settings.game.musicHosts)) {
      p.toChat("<span class='boldwarning'>BLOCKED: the song is served from a host that is not in VMSTATION_MUSIC_HOSTS</span>");
      p.toChat(`<span class='warning'>${e(new URL(webSoundUrl).hostname)}</span>`);
      return;
    }
    if (webSoundUrl || stopWebSounds) {
      for (const C of world.players) {
        const out = chatOutputOf(C);
        if (!C.prefs.hearMidis || !out.loaded) continue;
        if (!stopWebSounds) out.sendMusic(webSoundUrl, musicExtraData);
        else out.stopMusic();
      }
    }
  }
  tally("Play Internet Sound");
}

/** set_round_end_sound(): SSticker.SetRoundEndSound() */
async function setRoundEndSound(p: Player) {
  if (!p.checkRights(R_SOUND)) return;
  const S = await soundArg(p, "Set Round End Sound");
  if (!S) return;
  SSticker.roundEndSound = S;
  log(LogCategory.Admin, `${usrKey(p)} set the round end sound to ${S}`);
  messageAdminsHtml(`${e(usrKey(p))} set the round end sound to ${e(S)}`);
  tally("Set Round End Sound");
}

/** stop_sounds(): Stop All Playing Sounds */
function stopSounds(p: Player) {
  if (!p.rank) return;
  log(LogCategory.Admin, `${usrKey(p)} stopped all currently playing sounds.`);
  messageAdminsHtml(`${e(usrKey(p))} stopped all currently playing sounds.`);
  for (const C of world.players) {
    if (!C.mob && !C.inLobby) continue;
    C.sendSound({ file: "", volume: 0, stop: true });
    const out = chatOutputOf(C);
    if (out.loaded) out.stopMusic();
  }
  tally("Stop All Playing Sounds");
}

// ---- possess.dm ----

/** possess(): Possess Obj */
function possess(p: Player, O: Atom | null) {
  const usr = p.mob;
  if (!(O instanceof Obj) || !usr) return;
  if (O.objFlags & DANGEROUS_POSSESSION && settings.game.forbidSinguloPossession) return p.toChat(`${e(O.name)} is too powerful for you to possess.`);
  const T = O.getTurf();
  const where = T ? `at ${areaCoord(T)}` : "at an unknown location";
  log(LogCategory.Admin, `${usrKey(p)} has possessed ${O.name} (${O.type}) ${where}`);
  messageAdmins(`${usrKey(p)} has possessed ${O.name} (${O.type}) ${where}`);
  // If you're not already possessing something...
  if (!usr.controlObject) usr.nameArchive = usr.realName;
  usr.forceMove(O);
  usr.realName = O.name;
  usr.name = O.name;
  usr.resetPerspective(O);
  usr.controlObject = O;
  tally("Possess Object");
}

/** release(): Release Obj */
function release(p: Player) {
  const usr = p.mob;
  if (!usr) return;
  // if you have a name archived and if you are actually relassing an object
  if (usr.controlObject && usr.nameArchive) {
    usr.realName = usr.nameArchive;
    usr.nameArchive = "";
    usr.name = usr.realName;
    if (usr instanceof Human) usr.name = usr.visibleName();
  }
  usr.forceMove(usr.controlObject?.getTurf() ?? null);
  usr.resetPerspective();
  usr.controlObject = null;
  tally("Release Object");
}

/** Mobs given the possess and release verbs by Give Possessing Verbs */
const possessingVerbs = new WeakSet<Mob>();
const canPossess = (p: Player) => p.checkRights(R_POSSESS) || (!!p.mob && possessingVerbs.has(p.mob));

// ---- the verbs ----
// Unfreeze Everyone, Radio report, Create AI Triumvirate, Mass Edit Variables, Modify Antagonist Reputation and Give
// Possessing Verbs are procs no admin verb list grants; they are kept hidden, reachable as the original's were by name

addVerb({ name: "deadmin", label: "Deadmin", category: "Admin", available: (p) => !!p.rank, run: (p) => deadmin(p) });
addVerb({ name: "readmin", label: "Readmin", category: "Admin", available: (p) => !p.rank && !!p.holdRank, run: (p) => readmin(p) });
addVerb({ name: "reload_admins", label: "Reload Admins", category: "Admin", rights: 0, run: (p) => void reloadAdmins(p) });
addVerb({ name: "air_status", label: "Display Air Status", category: "hidden", rights: R_DEBUG, run: (p, a) => airStatus(p, world.get(Number(a.id)) ?? p.mob?.getTurf() ?? null) });
addVerb({ name: "fix_next_move", label: "Unfreeze Everyone", category: "hidden", rights: R_DEBUG, run: (p) => fixNextMove(p) });
addVerb({ name: "radio_report", label: "Radio report", category: "hidden", rights: R_DEBUG, run: (p) => radioReport(p) });
addVerb({ name: "set_server_fps", label: "Set Server FPS", category: "Debug", rights: R_DEBUG, run: (p) => void setServerFps(p) });
addVerb({ name: "panicbunker", label: "Toggle Panic Bunker", category: "Server", rights: R_SERVER, run: (p) => void panicbunker(p) });
addVerb({ name: "getserverlogs", label: "Get Server Logs", category: "Admin", rights: R_ADMIN, run: (p) => void browseServerLogs(p) });
addVerb({ name: "getcurrentlogs", label: "Get Current Logs", category: "Admin", rights: R_ADMIN, run: (p) => void browseServerLogs(p, roundLogDir() ?? LOG_DIR) });
addVerb({ name: "forcerandomrotate", label: "Trigger Random Map Rotation", category: "Server", rights: R_SERVER, run: (p) => void forceRandomRotate(p) });
addVerb({ name: "adminchangemap", label: "Change Map", category: "Server", rights: R_SERVER, run: (p) => void adminChangeMap(p) });
addVerb({ name: "reestablish_db_connection", label: "Reestablish DB Connection", category: "Special Verbs", rights: 0, run: (p) => void reestablishDbConnection(p) });
addVerb({ name: "cinematic", label: "cinematic", category: "hidden", rights: R_FUN, run: (p) => void cinematic(p) });
addVerb({ name: "triple_ai", label: "Create AI Triumvirate", category: "hidden", rights: R_SERVER, run: (p) => tripleAi(p) });
addVerb({ name: "machine_upgrade", label: "Tweak Component Ratings", category: "hidden", rights: R_DEBUG, run: (p, a) => void machineUpgrade(p, world.get(Number(a.id)) ?? null) });
addVerb({ name: "play_sound", label: "Play Global Sound", category: "Fun", rights: R_SOUND, run: (p) => void playSound(p) });
addVerb({ name: "play_local_sound", label: "Play Local Sound", category: "Fun", rights: R_SOUND, run: (p) => void playLocalSound(p) });
addVerb({ name: "play_web_sound", label: "Play Internet Sound", category: "Fun", rights: R_SOUND, available: () => !!settings.game.invokeYoutubedl, run: (p) => void playWebSound(p) });
addVerb({ name: "set_round_end_sound", label: "Set Round End Sound", category: "Fun", rights: R_SOUND, run: (p) => void setRoundEndSound(p) });
addVerb({ name: "stop_sounds", label: "Stop All Playing Sounds", category: "Debug", rights: 0, run: (p) => stopSounds(p) });
addVerb({ name: "possess", label: "Possess Obj", category: "hidden", available: canPossess, run: (p, a) => possess(p, world.get(Number(a.id)) ?? null) });
addVerb({ name: "release", label: "Release Obj", category: "Object", available: canPossess, run: (p) => release(p) });
addVerb({ name: "givetestverbs", label: "Give Possessing Verbs", category: "hidden", rights: R_DEBUG, run: (p, a) => {
  const M = world.get(Number(a.id));
  if (!(M instanceof Mob)) return;
  possessingVerbs.add(M);
  tally("Give Possessing Verbs");
} });

// cmd_mass_modify_object_variables(atom/A, var_name) and cmd_admin_mod_antag_rep(client/C in GLOB.clients, operation)
addVerb({ name: "cmd_mass_modify_object_variables", label: "Mass Edit Variables", category: "hidden", rights: R_VAREDIT, run: (p, a) => {
  const A = world.get(Number(a.id));
  if (A) void massModifyObjectVariables(p, A, typeof a.var === "string" ? a.var : null);
} });
addVerb({ name: "cmd_admin_mod_antag_rep", label: "Modify Antagonist Reputation", category: "hidden", rights: R_ADMIN, run: async (p, a) => {
  let C = typeof a.userkey === "string" ? [...world.players].find((x) => x.userkey === a.userkey) : undefined;
  if (!C) {
    const keys = [...world.players].map((x) => x.key);
    const k = await prompts.choose(p, "C", keys);
    C = [...world.players].find((x) => x.key === k);
  }
  if (!C) return;
  const operation = typeof a.operation === "string" ? a.operation : await prompts.text(p, "Modify Antagonist Reputation", "operation", 16, "");
  if (operation === null) return;
  await cmdAdminModAntagRep(p, C, operation);
} });

// The right click entries for the verbs that take an atom
adminContextItems.push((p, target) => {
  const items: { label: string; verb: string; args: Record<string, unknown> }[] = [];
  if (p.checkRights(R_DEBUG)) {
    if (target.isTurf()) items.push({ label: "Display Air Status", verb: "air_status", args: { id: target.id } });
    if (target instanceof Machinery) items.push({ label: "Tweak Component Ratings", verb: "machine_upgrade", args: { id: target.id } });
    if (target instanceof Mob) items.push({ label: "Give Possessing Verbs", verb: "givetestverbs", args: { id: target.id } });
  }
  if (p.checkRights(R_VAREDIT)) items.push({ label: "Mass Edit Variables", verb: "cmd_mass_modify_object_variables", args: { id: target.id } });
  if (target instanceof Obj && canPossess(p)) items.push({ label: "Possess Obj", verb: "possess", args: { id: target.id } });
  return items;
});

// ---- topic.dm's adminspawncookie, adminsmite, check_antagonist and slowquery ----
holderTopicHandlers.push(async (p, href) => {
  const has = (k: string) => href[k] !== undefined && href[k] !== null && href[k] !== "";
  if (has("adminspawncookie")) {
    if (!p.checkRights(R_ADMIN | R_FUN)) return true;
    const H = world.get(Number(href.adminspawncookie));
    if (!(H instanceof Human)) {
      p.toChat("This can only be used on instances of type /mob/living/carbon/human.");
      return true;
    }
    const cookie = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/cookie", H);
    if (H.putInHands(cookie)) H.updateInhands();
    else {
      cookie.qdel();
      log(LogCategory.Admin, `${keyName(H)} has their hands full, so they did not receive their cookie, spawned by ${usrKey(p)}.`);
      messageAdmins(`${keyName(H)} has their hands full, so they did not receive their cookie, spawned by ${usrKey(p)}.`);
      return true;
    }
    log(LogCategory.Admin, `${keyName(H)} got their cookie, spawned by ${usrKey(p)}.`);
    messageAdmins(`${keyName(H)} got their cookie, spawned by ${usrKey(p)}.`);
    SSblackbox.recordFeedback(FeedbackType.Amount, "admin_cookies_spawned", 1);
    H.toChat("<span class='adminnotice'>Your prayers have been answered!! You received the <b>best cookie</b>!</span>");
    H.client?.sendSound({ file: "sound/effects/pray_chaplain", volume: 100 });
    return true;
  }
  if (has("adminsmite")) {
    if (!p.checkRights(R_ADMIN | R_FUN)) return true;
    const H = world.get(Number(href.adminsmite));
    // locate() in GLOB.mob_list, as a carbon/human
    if (!(H instanceof Human)) {
      p.toChat("This can only be used on instances of type /mob/living/carbon/human");
      return true;
    }
    await smite(p, H);
    return true;
  }
  if (has("check_antagonist")) {
    if (!p.checkRights(R_ADMIN)) return true;
    checkAntagonists(p);
    return true;
  }
  if (has("slowquery")) {
    if (!p.checkRights(R_ADMIN)) return true;
    const answer = href.slowquery;
    if (answer === "yes") {
      log(LogCategory.QueryDebug, `${p.key} | Reported a server hang`);
      if ((await prompts.alert(p, "Had you just press any admin buttons?", "Query server hang report", ["Yes", "No"])) === "Yes") {
        const response = await prompts.text(p, "Query server hang report", "What were you just doing?", 1024, "");
        if (response) log(LogCategory.QueryDebug, `${p.key} | ${response}`);
      }
    } else if (answer === "no") log(LogCategory.QueryDebug, `${p.key} | Reported no server hang`);
    return true;
  }
  return false;
});
