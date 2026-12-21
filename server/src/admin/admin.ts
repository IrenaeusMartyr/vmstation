// admin verbs. The ranks (low to high): mentor, moderator, admin,
// superadmin, developer, gamemaster. set them in VMSTATION_ADMINS
import { showTraitorPanel } from "./traitor_panel";
import { addVerb, adminContextItems } from "../game/verbs";
import { applyCluwneBan, honkAtEverybody } from "./cluwne_ban";
import { world } from "../engine/world";
import { escapeHtml, Atom } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import type { Turf } from "../engine/turf";
import type { Player } from "../net/player";
import { kickDiscordAccount, playersByUserkey } from "../net/room";
import { Living } from "../game/mobs/living";
import { Human } from "../game/mobs/human";
import { Observer, ghostize } from "../game/mobs/observer";
import { returnToLobby } from "../game/lobby";
import { SSticker, reboot } from "../game/ticker";
import { restartWorld } from "./check_antagonists";
import { displayTimeText, pick, prob, rand } from "../game/util";
import { modeTags } from "../game/gamemodes/game_mode";
import { typeExists, subtypesOf } from "../engine/typetree";
import { db } from "../database/db";
import { log, recent, LogCategory } from "../log";
import { addConsoleCommand, runConsoleLine, consoleCommands } from "../console/console";
import { R_ADMIN, R_BAN, R_FUN, R_SERVER, R_DEBUG, R_POLL, R_VAREDIT, R_SOUND, R_SPAWN, R_PERMISSIONS, rightsToString } from "./rights";
import { pollListPanel } from "./poll_management";
import { holderOf, rawHrefToken } from "./holder";
import { Master } from "../controllers/master";
import { airOf } from "../game/atmos/air";
import { reloadSettings } from "../config";
import { registerUI } from "../game/ui";
import { panelFollow, pastRounds, roundLog } from "./web_panel";
import { adminPM, panelTickets, closeTicket, adminTicketLog } from "./ahelp";
import { beam } from "../game/effects/beam";
import { explosion } from "../game/explosion";
import { debrisLocs } from "../game/gamemodes/meteors";
import { spawnRod } from "../game/effects/immovable_rod";
import { puzzleImprison } from "../game/mining/lavaland_ruins";
import { Floor } from "../game/turfs/turfs";
import { browseMessages } from "./messages";
import { cmdAdminMute, cmdAdminModAntagRep, showExpPanel, adminHeadsetMessage, centcomReply, HeadsetSender } from "./random_verbs";
import { deadmin } from "./deadmin";
import { antagRep } from "../game/antag_rep";
import { getExpLiving } from "../game/job_exp";
import { Mute } from "../game/speech";
import { chatState } from "../game/speech";
import { toggleOocVerb, toggleDoocVerb } from "../game/client_verbs";
import { equipOutfit } from "../game/jobs";
import { SKIN_TONES, accessories } from "../game/mobs/appearance_data";
import { allSpecies, featureAccessoryKind } from "../game/mobs/species";
/** The dna.features chosen from sprite accessories (the preferences' features list, less the colours) */
const ALL_PARTS = ["tail_lizard", "tail_human", "snout", "horns", "ears", "wings", "frills", "spines", "body_markings", "legs"];
const partOptions = (part: string) => {
  const kind = featureAccessoryKind(part);
  return kind ? accessories(kind) : [];
};
import { ChatType, CARDINALS, CloseCode, NORTH, S2C } from "@vmstation/shared";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { prompts } from "../game/input";
import { CentcomPod, launchPod } from "../game/cargo/supplypod";
import { openPodLauncher, LaunchChoice, DamageChoice, ExplosionChoice } from "./podlauncher";
import { SSshuttle } from "../game/shuttle/emergency";
import { messageAdmins, messageAdminsHtml } from "../game/announce";
import { areaCoord, keyName } from "../game/investigate";
import { Nuke, randomNukecode } from "../game/antag/nukeops";
import { printCommandReport } from "../game/machinery/comms";
import { makePowernets } from "../game/power/power";
import { SSmachines } from "../controllers/subsystems";
import { panelTargets, panelVerbs } from "./verb_panel";

/** The character customization editor (feature list): change anyone's looks without var editing 12 things */
const APPEARANCE_KEYS = ["realName", "gender", "age", "speciesId", "skinTone", "hairStyle", "hairColor", "facialHairStyle", "facialHairColor", "eyeColor"] as const;
function openAppearanceEditor(admin: Player, h: Human) {
  admin.openWindow({
    id: `admin:appearance:${h.id}`,
    kind: "adminappearance",
    title: `Appearance - ${h.realName}`,
    width: 420,
    height: 560,
    data: {
      id: h.id,
      current: { ...Object.fromEntries(APPEARANCE_KEYS.map((k) => [k, (h as any)[k]])), mutantColor: `#${h.features.mcolor}`, features: h.features },
      species: allSpecies().map((s) => ({ id: s.id, name: s.name })),
      skinTones: Object.keys(SKIN_TONES),
      hair: ["Bald", ...accessories("hair").map((a) => a.name)],
      facialHair: ["Shaved", ...accessories("facial_hair").map((a) => a.name)],
      lizard: Object.fromEntries(ALL_PARTS.map((k) => [k, partOptions(k).map((o) => o.name)])),
    },
  });
}
function applyAppearance(admin: Player, h: Human, v: Record<string, unknown>) {
  const str = (k: string, max = 64) => (typeof v[k] === "string" ? (v[k] as string).slice(0, max) : undefined);
  const color = (k: string) => (typeof v[k] === "string" && /^#[0-9a-fA-F]{6}$/.test(v[k] as string) ? (v[k] as string) : undefined);
  const name = str("realName", 42)?.replace(/[<>]/g, "").trim();
  if (name) h.realName = h.name = name;
  if (v.gender === "male" || v.gender === "female" || v.gender === "plural") h.gender = v.gender;
  if (Number.isFinite(Number(v.age))) h.age = Math.max(17, Math.min(85, Math.floor(Number(v.age))));
  const sp = str("speciesId");
  if (sp && sp !== h.speciesId && allSpecies().some((s) => s.id === sp)) h.setSpecies(sp);
  const tone = str("skinTone");
  if (tone && SKIN_TONES[tone]) h.skinTone = tone;
  const hair = str("hairStyle");
  if (hair && (hair === "Bald" || accessories("hair").some((a) => a.name === hair))) h.hairStyle = hair;
  const fh = str("facialHairStyle");
  if (fh && (fh === "Shaved" || accessories("facial_hair").some((a) => a.name === fh))) h.facialHairStyle = fh;
  for (const k of ["hairColor", "facialHairColor", "eyeColor"] as const) {
    const c = color(k);
    if (c) h[k] = c;
  }
  const mcolor = color("mutantColor");
  if (mcolor) h.features.mcolor = mcolor.slice(1);
  if (v.features && typeof v.features === "object") {
    for (const [part, val] of Object.entries(v.features as Record<string, unknown>)) {
      if (ALL_PARTS.includes(part) && typeof val === "string" && partOptions(part).some((o) => o.name === val)) h.features[part] = val;
    }
  }
  h.updateIcon();
  adminLog(admin, "appearance", h.name, `edited the appearance of ${h.userkey ?? "npc"}/${h.realName}`);
}

let evCache: { id: string; name: string }[] = [];
function eventListCached() {
  return evCache;
}
void import("../game/events/events").then((m) => (evCache = m.eventList()));

function adminLog(p: Player, op: string, target: string, text: string) {
  log(LogCategory.Admin, `${p.userkey} ${op} ${target}: ${text}`);
  void db.adminLog(p.userkey, op, target, text, SSticker.roundId);
  for (const a of world.clients()) if (a.isAdmin()) a.toChat(`<span class='adminnotice'>${escapeHtml(p.key)} ${escapeHtml(text)}</span>`, ChatType.Admin);
}

/** Turns an atom into the view-variables list. Only plain data, functions skipped */
export function viewVariables(a: Atom): [string, string][] {
  const out: [string, string][] = [];
  const seen = new Set<string>();
  let proto: object | null = a;
  const keys: string[] = [];
  while (proto && proto !== Object.prototype) {
    for (const k of Object.getOwnPropertyNames(proto)) if (!seen.has(k)) { seen.add(k); keys.push(k); }
    proto = Object.getPrototypeOf(proto);
  }
  for (const k of keys.sort()) {
    if (k.startsWith("_") || k === "constructor") continue;
    let v: unknown;
    try {
      v = (a as any)[k];
    } catch {
      continue;
    }
    if (typeof v === "function") continue;
    let s: string;
    if (v && typeof v === "object") {
      if ((v as Atom).id !== undefined && (v as Atom).type) s = `${(v as Atom).name ?? ""} (${(v as Atom).type}#${(v as Atom).id})`;
      else if (Array.isArray(v)) s = `list(${v.length})`;
      else if (v instanceof Map || v instanceof Set) s = `${v.constructor.name}(${v.size})`;
      else {
        try { s = JSON.stringify(v).slice(0, 200); } catch { s = "[object]"; }
      }
    } else s = String(v);
    out.push([k, s]);
  }
  return out;
}

export function openPlayerPanel(admin: Player, target: Mob) {
  const tp = target.client ?? [...world.players].find((p) => p.userkey === target.userkey) ?? null;
  admin.openWindow({
    id: `admin:pp:${target.id}`,
    kind: "playerpanel",
    title: `Player Panel - ${target.name}`,
    width: 520,
    height: 560,
    data: {
      id: target.id,
      name: target.name,
      realName: target.realName,
      userkey: target.userkey,
      type: target.type,
      job: (target as Human).job ?? null,
      stat: target.stat,
      health: (target as Living).health ?? null,
      connected: !!tp?.connected,
      rank: tp?.rank ?? null,
      expLiving: tp ? getExpLiving(tp) : null,
      antagRep: tp ? (antagRep.get(tp.userkey) ?? 0) : null,
      muted: tp?.muted ?? 0,
      antags: target.mind ? target.mind.antagDatums.map((a) => a.name) : [],
      area: target.getTurf()?.area.name ?? "nullspace",
      pos: [target.x, target.y, target.z],
    },
  });
}

/** Each time the panel is opened on a tab, so the client can tell a new request from data it has seen */
let tabRequests = 0;

/**
 * The big admin panel: players, tickets, every admin verb with a search, the round controls, the fun buttons and
 * the server's. A lot nicer than the original. `tab` opens it on that tab
 */
export function openAdminPanel(p: Player, tab?: string) {
  p.openWindow({
    id: "admin:panel",
    kind: "adminpanel",
    title: "Admin Panel",
    width: 860,
    height: 620,
    data: { ...adminPanelData(p), ...(tab ? { openTab: { tab, n: ++tabRequests } } : {}) },
  });
}

/** What the panel's tabs show. An admin is sent only the tabs their rank opens */
export function adminPanelData(p: Player) {
  const r = p.rights;
  return {
    rank: p.rank,
    rights: rightsToString(r),
    can: { admin: !!(r & R_ADMIN), server: !!(r & R_SERVER), debug: !!(r & R_DEBUG), fun: !!(r & R_FUN), ban: !!(r & R_BAN), sound: !!(r & R_SOUND), spawn: !!(r & R_SPAWN), permissions: !!(r & R_PERMISSIONS), poll: !!(r & R_POLL) },
    server: r & R_SERVER ? serverData() : null,
    debug: r & R_DEBUG ? debugData() : null,
    players: !(r & R_ADMIN) ? [] : [...world.players].map((x) => ({
      userkey: x.userkey,
      key: x.key,
      connected: x.connected,
      mob: x.mob ? { id: x.mob.id, name: x.mob.name, type: x.mob.type, stat: x.mob.stat, job: (x.mob as Human).job ?? null, area: x.mob.getTurf()?.area.name ?? "" } : null,
      rank: x.rank,
      minutes: x.livingMinutes,
      antag: x.mob?.mind ? x.mob.mind.antagDatums.map((a) => a.name).join(", ") : "",
    })),
    tickets: panelTickets(),
    verbs: panelVerbs(p),
    // what the Verbs tab sends with a verb, as the admin links carry it
    adminToken: rawHrefToken(p),
    targets: r & R_ADMIN ? panelTargets() : [],
    round: { id: SSticker.roundId, phase: SSticker.phase, mode: SSticker.mode?.name ?? SSticker.modeChoice, delayed: SSticker.phase === "lobby" && SSticker.getTimeLeft() < 0 },
    modes: ["secret", ...modeTags()],
    events: eventListCached(),
    chat: chatState,
  };
}

const consoleLog: string[] = [];
const startedAt = Date.now();

function serverData() {
  const s = world.stats();
  return {
    uptime: Math.floor((Date.now() - startedAt) / 1000),
    stats: s,
    tickUsage: Master.tickUsage,
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    node: process.version,
    commands: consoleCommands().map((c) => ({ name: c.name, help: c.help })),
    log: consoleLog.slice(-200),
    ranks: ["none", "mentor", "moderator", "admin", "developer", "superadmin", "gamemaster"],
  };
}

function debugData() {
  return {
    subsystems: Master.subsystems.map((x) => ({ name: x.name, wait: x.wait, cost: x.lastCostMs, avg: x.totalCostMs / Math.max(1, x.fires), fires: x.fires, paused: !x.canFire })),
  };
}

/** Original check_rights() per panel action. 0 = any admin. Actions missing here are refused */
const ACTION_RIGHTS: Record<string, number> = {
  refresh: 0, deadmin: 0, vv: 0, follow: 0, pm: 0, ticket: 0, stopsound: 0, ping: 0,
  rounds: R_ADMIN, roundlog: R_ADMIN, messages: R_ADMIN, respawn: R_ADMIN,
  pp: R_ADMIN, heal: R_ADMIN, jumpto: R_ADMIN, get: R_ADMIN, kick: R_ADMIN, mute: R_ADMIN, notes: R_ADMIN | R_BAN, logs: R_ADMIN, playtime: R_ADMIN, modantagrep: R_ADMIN, traitor: R_ADMIN, trigger_centcom_recall: R_ADMIN,
  centcomreply: R_ADMIN, syndicatereply: R_ADMIN, set_selfdestruct_code: R_ADMIN,
  mode: R_ADMIN, toggle: R_ADMIN, announce: R_ADMIN, aghost: R_ADMIN, jumpcoord: R_ADMIN,
  setvar: R_VAREDIT,
  ban: R_BAN, unban: R_BAN, bans: R_BAN,
  startnow: R_SERVER, delay: R_SERVER, endround: R_SERVER, reboot: R_SERVER, console: R_SERVER, setrank: R_PERMISSIONS,
  spawn: R_SPAWN, searchtypes: R_SPAWN, cancel_place: R_SPAWN,
  smite: R_FUN, appearance: R_FUN, setappearance: R_FUN, outfit: R_FUN, titlescreen: R_FUN, event: R_FUN,
  playurl: R_SOUND,
  poll: R_POLL,
  sspause: R_DEBUG, makepowernets: R_DEBUG, delall: R_DEBUG | R_SERVER, airstatus: R_DEBUG, reloadconfig: R_DEBUG | R_SERVER, atomcounts: R_DEBUG,
};

registerUI("admin", async (p, action, params) => {
  if (!p.isAdmin()) return;
  const need = ACTION_RIGHTS[action];
  if (need === undefined || !p.checkRights(need)) {
    p.toChat("<span class='warning'>You do not have the rights to do that.</span>");
    return;
  }
  const target = params.id !== undefined ? world.get<Mob>(Number(params.id)) : undefined;
  const tp = typeof params.userkey === "string" ? playersByUserkey.get(params.userkey) : target?.client ?? undefined;
  switch (action) {
    case "refresh":
      p.updateWindow("admin:panel", adminPanelData(p));
      return;
    case "deadmin":
      deadmin(p);
      return;
    case "pp":
      if (target instanceof Mob) openPlayerPanel(p, target);
      return;
    case "vv":
      if (target) p.openWindow({ id: `admin:vv:${target.id}`, kind: "vv", title: `VV: ${target.name}`, width: 560, height: 600, data: { id: target.id, vars: viewVariables(target) } });
      return;
    case "setvar":
      if (!target) return;
      return setVar(p, target, String(params.var), String(params.value));
    case "traitor":
      if (!p.checkRights(R_ADMIN)) return;
      if (!SSticker.hasRoundStarted()) {
        p.toChat("The game hasn't started yet!");
        return;
      }
      if (target) showTraitorPanel(p, target);
      return;
    case "heal":
      if (target instanceof Living) {
        target.revive(true, true);
        adminLog(p, "heal", target.name, `healed ${target.name}`);
      }
      return;
    case "jumpto":
      if (target && p.mob) {
        const t = target.getTurf();
        if (t) p.mob.forceMove(t);
      }
      return;
    case "get":
      if (target instanceof Mob && p.mob) {
        const t = p.mob.getTurf();
        if (t) target.forceMove(t);
        adminLog(p, "get", target.name, `teleported ${target.name} to themselves`);
      }
      return;
    case "follow":
      if (!panelFollow(p, target) && target && p.mob instanceof Observer) p.mob.orbit(target);
      return;
    // Topic()'s CentComReply: the headset, an announcement or a report at the consoles
    case "centcomreply":
      if (target instanceof Mob) await centcomReply(p, target);
      return;
    // SyndicateReply: a headset message back to whoever messaged from a console
    case "syndicatereply":
      if (target instanceof Mob) await adminHeadsetMessage(p, target, HeadsetSender.Syndicate);
      return;
    // set_selfdestruct_code: a new code on every self-destruct terminal
    case "set_selfdestruct_code": {
      const code = randomNukecode();
      for (const SD of world.instancesOf(Nuke)) if (SD.isType("/obj/machinery/nuclearbomb/selfdestruct")) SD.rCode = code;
      messageAdmins(`${keyName(p.userkey)} has set the self-destruct code to "${code}".`);
      return;
    }
    case "pm":
      if (tp && typeof params.text === "string" && params.text.trim()) adminPM(p, tp, params.text.trim());
      return;
    case "kick":
      if (tp?.conn) {
        kickDiscordAccount(tp.discordId, String(params.reason ?? "kicked by an admin"));
        adminLog(p, "kick", tp.userkey, `kicked ${tp.userkey}: ${params.reason ?? ""}`);
      }
      return;
    case "mute":
      if (tp) cmdAdminMute(p, tp.userkey, Number(params.flag) as Mute);
      return;
    case "ban":
      return doBan(p, String(params.userkey ?? target?.userkey ?? ""), params);
    case "unban":
      await db.unban(Number(params.banId), p.userkey);
      return;
    case "bans": {
      const bans = await db.allBans(typeof params.userkey === "string" ? params.userkey : undefined);
      p.openWindow({ id: "admin:bans", kind: "bans", title: "Ban Panel", width: 640, height: 520, data: { bans } });
      return;
    }
    case "modantagrep":
      await cmdAdminModAntagRep(p, tp, String(params.operation ?? ""));
      if (target) openPlayerPanel(p, target);
      return;
    case "playtime":
      await showExpPanel(p, playersByUserkey.get(String(params.userkey ?? "")));
      return;
    case "notes":
      await browseMessages(p, { targetUserkey: String(params.userkey ?? ""), agegate: true });
      return;
    // The notes, messages, memos and watchlist entries of everyone
    case "messages":
      await browseMessages(p);
      return;
    case "ticket":
      if (params.close) closeTicket(p, Number(params.ticket), params.close === "resolved" ? "resolved" : "closed");
      p.updateWindow("admin:panel", adminPanelData(p));
      return;
    case "logs": {
      const filter = String(params.filter ?? "").toLowerCase();
      const cat = String(params.category ?? "");
      const lines = recent.filter((l) => (!cat || l.category === cat) && (!filter || l.msg.toLowerCase().includes(filter))).slice(-500);
      p.openWindow({ id: "admin:logs", kind: "logs", title: "Logs", width: 720, height: 560, data: { lines, categories: [...new Set(recent.map((l) => l.category))] } });
      return;
    }
    case "trigger_centcom_recall":
      void triggerCentcomRecall(p);
      return;
    case "startnow":
      // startnow()
      if (SSticker.phase === "lobby") {
        SSticker.startImmediately = true;
        log(LogCategory.Admin, `${p.key} has started the game.`);
        messageAdminsHtml(`<font color='blue'>${escapeHtml(p.key)} has started the game.</font>`);
        SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Start Now");
      } else p.toChat("<font color='red'>Error: Start Now: Game has already started.</font>");
      return;
    case "delay": {
      // delay(): a new countdown in seconds, -1 for indefinite
      if (!p.mob) return;
      const seconds = await prompts.num(p.mob, "Set Delay", "Set a new time in seconds. Set -1 for indefinite delay.", Math.floor(SSticker.getTimeLeft() / 10));
      if (SSticker.phase !== "lobby") {
        await prompts.alert(p.mob, "Too late... The game has already started!", "", ["OK"]);
        return;
      }
      if (!seconds) return;
      const newtime = seconds * 10;
      SSticker.setTimeLeft(newtime);
      if (newtime < 0) {
        world.broadcast("<b>The game start has been delayed.</b>");
        log(LogCategory.Admin, `${p.key} delayed the round start.`);
      } else {
        world.broadcast(`<b>The game will start in ${displayTimeText(newtime)}.</b>`);
        for (const c of world.players) c.sendSound({ file: "sound/ai/attention", volume: 100 });
        log(LogCategory.Admin, `${p.key} set the pre-game delay to ${displayTimeText(newtime)}.`);
      }
      SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Delay Game Start");
      return;
    }
    case "mode":
      if (SSticker.phase === "lobby" && (params.mode === "secret" || modeTags().includes(String(params.mode)))) {
        SSticker.modeChoice = String(params.mode);
        adminLog(p, "mode", "round", `set the mode to ${params.mode}`);
      }
      return;
    case "endround":
      SSticker.forceEnding = true;
      SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "End Round");
      SSticker.endRound(`Round ended by ${p.key}.`);
      return;
    case "reboot":
      await restartWorld(p);
      return;
    case "toggle":
      if (params.what === "oocEnabled") toggleOocVerb(p);
      else if (params.what === "doocEnabled") toggleDoocVerb(p);
      else if (params.what === "loocEnabled" || params.what === "deadchatEnabled") {
        const k = params.what;
        chatState[k] = !chatState[k];
        adminLog(p, "toggle", k, `toggled ${k} ${chatState[k] ? "on" : "off"}`);
      }
      p.updateWindow("admin:panel", adminPanelData(p));
      return;
    case "announce":
      if (typeof params.text === "string") {
        world.broadcast(`<span class='announce'><b>${escapeHtml(params.title as string || "Priority Announcement")}</b><br>${escapeHtml(params.text)}</span>`, ChatType.Announce);
        adminLog(p, "announce", "station", `made an announcement: ${params.text}`);
        SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Announce");
      }
      return;
    case "spawn":
      return doSpawn(p, String(params.type ?? ""), Number(params.count) || 1);
    case "cancel_place": {
      const camera = p.mob as (Mob & { placing?: unknown }) | null;
      if (camera && "placing" in camera && camera.placing) {
        camera.placing = null;
        p.toChat("<span class='adminnotice'>Not spawning it after all.</span>", ChatType.Admin);
      }
      return;
    }
    case "searchtypes": {
      const q = String(params.q ?? "").toLowerCase();
      const hits = [...subtypesOf("/obj"), ...subtypesOf("/mob"), ...subtypesOf("/turf")].filter((t) => t.includes(q)).slice(0, 200);
      p.updateWindow("admin:spawn", { results: hits, q });
      return;
    }
    case "smite":
      if (target instanceof Living) await smite(p, target);
      return;
    case "aghost":
      if (p.mob instanceof Observer) {
        if (p.mob.body) p.mob.reenterCorpse();
      } else if (p.mob && !p.inPanel) {
        const body = p.mob;
        const g = ghostize(body, true) as Observer | null;
        if (g) g.adminGhost = true;
        if (!body.userkey) body.userkey = `@${p.key}`;
      }
      return;
    case "appearance":
      if (target instanceof Human) openAppearanceEditor(p, target);
      return;
    case "setappearance":
      if (target instanceof Human && params.values && typeof params.values === "object") applyAppearance(p, target, params.values as Record<string, unknown>);
      return;
    case "outfit":
      if (target instanceof Human && typeof params.outfit === "string" && typeExists(params.outfit)) {
        for (const i of target.allItems()) i.qdel();
        equipOutfit(target, params.outfit);
        adminLog(p, "outfit", target.name, `changed ${target.name}'s equipment to ${params.outfit}`);
      }
      return;
    case "titlescreen":
      if (typeof params.url === "string" && /^https?:\/\//.test(params.url)) {
        SSticker.titleScreen = params.url;
        SSticker.broadcastLobby();
        adminLog(p, "titlescreen", "lobby", `changed the lobby title screen to ${params.url}`);
      }
      return;
    case "playurl":
      // Play music from a url (youtube links get embedded client side). Everyone can mute admin music
      if (typeof params.url === "string" && /^https?:\/\//.test(params.url)) {
        for (const x of world.players) if (x.prefs.hearMidis) x.sendSound({ file: "", url: params.url, volume: 50, channel: "admin" });
        adminLog(p, "playurl", "everyone", `played ${params.url}`);
      }
      return;
    case "event":
      if (typeof params.event === "string") {
        await (await import("../game/events/events")).adminForceEvent(p, params.event);
      }
      return;
    // ---- Server tab (R_SERVER): the server console, in game ----
    case "console": {
      const line = String(params.line ?? "").slice(0, 500).trim();
      if (!line) return;
      adminLog(p, "console", "server", `ran console command: ${line}`);
      const out = await runConsoleLine(line, p.rights);
      consoleLog.push(`> ${line}`, ...(out ? out.split("\n") : []));
      if (consoleLog.length > 300) consoleLog.splice(0, consoleLog.length - 300);
      for (const a of world.clients()) if (a.checkRights(R_SERVER)) a.updateWindow("admin:panel", adminPanelData(a));
      return;
    }
    case "setrank": {
      if (!tp) return;
      const rank = String(params.rank ?? "");
      const out = await runConsoleLine(rank === "none" ? `deop ${tp.userkey}` : `op ${tp.userkey} ${rank}`, p.rights);
      adminLog(p, "setrank", tp.userkey, `set the rank of ${tp.userkey} to ${rank}`);
      p.toChat(`<span class='adminnotice'>${escapeHtml(out)}</span>`);
      p.updateWindow("admin:panel", adminPanelData(p));
      return;
    }
    case "poll": {
      if (!p.checkRights(R_POLL)) return;
      pollListPanel(p);
      return;
    }
    // ---- Debug tab (R_DEBUG): the original Debug verbs ----
    case "sspause": {
      const ss = Master.get(String(params.name ?? ""));
      if (!ss) return;
      ss.canFire = !ss.canFire;
      adminLog(p, "sspause", ss.name, `${ss.canFire ? "resumed" : "paused"} subsystem ${ss.name}`);
      p.updateWindow("admin:panel", adminPanelData(p));
      return;
    }
    case "makepowernets": {
      makePowernets();
      adminLog(p, "makepowernets", "world", `rebuilt the powernets (${SSmachines.powernets.size} nets)`);
      return;
    }
    case "delall": {
      const type = String(params.type ?? "");
      if (!typeExists(type)) return p.toChat("<span class='warning'>No such type.</span>");
      let n = 0;
      for (const a of [...world.atoms.values()]) {
        if (a.isTurf() || !(a.type === type || a.type.startsWith(type + "/"))) continue;
        if (a instanceof Mob && a.client) continue;
        a.qdel();
        n++;
      }
      adminLog(p, "delall", type, `deleted all ${n} instances of ${type}`);
      return;
    }
    case "airstatus": {
      const t = p.eyeTurf();
      const air = airOf(t);
      if (!t || !air) return p.toChat("<span class='notice'>No air here.</span>");
      const gases = Object.entries(air.gases).map(([g, m]) => `${g}: ${m.toFixed(2)} mol (${((m / Math.max(air.totalMoles(), 1e-6)) * 100).toFixed(1)}%)`).join("<br>");
      p.toChat(`<span class='notice'><b>Air status at ${t.x},${t.y},${t.z}</b> (${escapeHtml(t.area.name)})<br>Pressure: ${air.pressure().toFixed(2)} kPa, temperature: ${air.temperature.toFixed(1)} K (${(air.temperature - 273.15).toFixed(1)} C)<br>${gases || "vacuum"}</span>`);
      return;
    }
    case "reloadconfig":
      reloadSettings();
      adminLog(p, "reloadconfig", "server", "reloaded the configuration");
      return;
    case "atomcounts": {
      const counts = new Map<string, number>();
      for (const a of world.atoms.values()) counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
      const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([t, n]) => `${n}\t${t}`).join("\n");
      p.openWindow({ id: "admin:atomcounts", kind: "textview", title: "Atom Counts", width: 520, height: 560, data: { text: top } });
      return;
    }
    case "jumpcoord": {
      const [x, y, z] = [Number(params.x), Number(params.y), Number(params.z)];
      const t = world.turfAt(x, y, z);
      if (t && p.mob) p.mob.forceMove(t);
      return;
    }
    case "stopsound":
      for (const x of world.clients()) x.sendSound({ file: "", volume: 0, channel: "admin", stop: true });
      return;
    // The web admin panel: get a player's attention (the adminhelp sound and a flashing tab, whatever their prefs)
    case "ping":
      if (tp?.connected) {
        tp.sendSound({ file: "sound/effects/adminhelp", volume: 100, channel: "admin" });
        tp.windowFlash(true);
        tp.toChat(`<span class='adminhelp'>${escapeHtml(p.fakekey ? "An administrator" : p.key)} is trying to get your attention.</span>`);
        adminTicketLog(tp.userkey, `${escapeHtml(p.key)} pinged ${escapeHtml(tp.key)}.`);
      }
      return;
    // The panel's Respawn: a ghost (or a dead body's player) back to the lobby, as the player panel's "Send back to Lobby"
    case "respawn": {
      if (!tp?.connected || !tp.mob) return;
      const M = tp.mob;
      if (!(M instanceof Observer) && !(M instanceof Living && M.stat === Stat.Dead)) return p.toChat("<span class='notice'>Only the dead and ghosts can be sent back to the lobby.</span>");
      adminLog(p, "respawn", tp.userkey, `sent ${tp.userkey} back to the lobby`);
      messageAdminsHtml(`${escapeHtml(p.key)} has sent ${escapeHtml(tp.key)} back to the Lobby.`);
      returnToLobby(tp);
      if (M instanceof Observer) M.qdel();
      return;
    }
    case "rounds":
      p.openWindow({ id: "admin:rounds", kind: "pastrounds", title: "Past Rounds", width: 640, height: 520, data: { rounds: await pastRounds(), current: SSticker.roundId } });
      return;
    case "roundlog": {
      const id = Number(params.round);
      if (!Number.isInteger(id) || id < 0) return;
      const data = await roundLog(id, String(params.category ?? ""), String(params.filter ?? "").slice(0, 200));
      const open = { id: "admin:roundlog", kind: "roundlog", title: `Round ${id}`, width: 820, height: 600, data };
      if (params.refine) p.updateWindow(open.id, data);
      else p.openWindow(open);
      return;
    }
  }
});

function setVar(p: Player, target: Atom, name: string, value: string) {
  const t = target as any;
  if (!(name in t) || typeof t[name] === "function" || ["id", "type", "loc", "contents"].includes(name)) return;
  const cur = t[name];
  let v: unknown = value;
  if (typeof cur === "number") v = Number(value);
  else if (typeof cur === "boolean") v = value === "true" || value === "1";
  else if (cur === null && value === "null") v = null;
  t[name] = v;
  (target as any).updateIcon?.();
  if (target instanceof Living) target.updateHealth();
  adminLog(p, "setvar", target.name, `set ${target.name}.${name} to ${value}`);
}

async function doBan(p: Player, userkey: string, params: Record<string, unknown>) {
  if (!p.checkRights(R_BAN) || !userkey) return;
  const minutes = Number(params.minutes) || 0;
  const kind = params.kind === "role" ? "role" : params.kind === "cluwne" ? "cluwne" : "server";
  const reason = String(params.reason ?? "no reason given").slice(0, 2000);
  const roles = Array.isArray(params.roles) ? (params.roles as string[]) : [null];
  const tp = playersByUserkey.get(userkey);
  const expires = minutes ? Date.now() + minutes * 60000 : 0;
  for (const role of roles) {
    await db.addBan({ kind, role: kind === "role" ? role : null, reason, userkey, ip: kind === "server" ? tp?.ip ?? null : null, aUserkey: p.userkey, expires, roundId: SSticker.roundId });
  }
  adminLog(p, "ban", userkey, `${kind}-banned ${userkey}${kind === "role" ? ` from ${roles.join(", ")}` : ""} ${minutes ? `for ${minutes} minutes` : "permanently"}: ${reason}`);
  if (kind === "cluwne") honkAtEverybody();
  if (!tp) return;
  if (kind === "server" && tp.conn) {
    kickDiscordAccount(tp.discordId, `You have been banned. Reason: ${reason}`, CloseCode.Banned);
  } else if (kind === "role") {
    for (const r of roles) if (r) tp.roleBans.set(r, { until: expires, reason });
    tp.toChat(`<span class='boldannounce'>You have been banned from ${escapeHtml(roles.join(", "))}. Reason: ${escapeHtml(reason)}</span>`);
  } else if (kind === "cluwne") {
    applyCluwneBan(tp, expires, reason);
  }
}

function doSpawn(p: Player, type: string, count: number) {
  if (!p.checkRights(R_SPAWN) || !typeExists(type) || !p.mob) return;
  // The web admin panel with its map open: the next click on the map says where it goes
  const camera = p.mob as Mob & { placing?: { type: string; count: number } | null };
  if (p.inPanel && p.watching && "placing" in camera) {
    camera.placing = { type, count };
    p.toChat(`<span class='adminnotice'>Click the map where the ${escapeHtml(type)} goes (Shift-click to put down more). <a href='#' data-action='ui' data-ui='admin' data-act='cancel_place'>Cancel</a></span>`, ChatType.Admin);
    return;
  }
  const t = p.mob.getTurf();
  if (!t) return void p.toChat("<span class='warning'>There is nowhere to put it.</span>");
  spawnAt(p, type, count, t);
}

/** The Spawn window's choice put down at a place */
export function spawnAt(p: Player, type: string, count: number, t: Turf) {
  if (!p.checkRights(R_SPAWN) || !typeExists(type)) return;
  for (let i = 0; i < Math.min(count, 50); i++) world.spawn(type, t);
  adminLog(p, "spawn", type, `spawned ${count}x ${type} at ${areaCoord(t)}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Spawn Atom");
}

/** pick_closest_path(): the atom types whose path contains the text, one of them chosen if there are several */
async function pickClosestPath(user: Mob, value: string): Promise<string | null> {
  const found = [...subtypesOf("/obj"), ...subtypesOf("/mob"), ...subtypesOf("/turf")].filter((path) => path.toLowerCase().includes(value.toLowerCase()));
  if (!found.length) return null;
  if (found.length === 1) return found[0];
  return prompts.choose(user, "Select a type", found);
}

/** ADMIN_PUNISHMENT_*: the smite list */
const enum Punishment {
  Lightning = "Lightning bolt",
  Braindamage = "Brain damage",
  Gib = "Gib",
  Bsa = "Bluespace Artillery Device",
  Fireball = "Fireball",
  Rod = "Immovable Rod",
  SupplypodQuick = "Supply Pod (Quick)",
  Supplypod = "Supply Pod",
  Mazing = "Puzzle",
}
const PUNISHMENT_LIST: readonly Punishment[] = [Punishment.Lightning, Punishment.Braindamage, Punishment.Gib, Punishment.Bsa, Punishment.Fireball, Punishment.Rod, Punishment.SupplypodQuick, Punishment.Supplypod, Punishment.Mazing];

/** client/smite(): DIVINE SMITING */
export async function smite(p: Player, target: Living) {
  if (!p.checkRights(R_ADMIN) || !p.checkRights(R_FUN)) return;
  const punishment = (await prompts.choose(p, "Choose a punishment", [...PUNISHMENT_LIST])) as Punishment | null;
  if (target.destroyed || !punishment) return;
  switch (punishment) {
    case Punishment.Lightning: {
      const T = target.getTurf()?.getStep(NORTH)?.getStep(NORTH) ?? null;
      if (T) beam(T, target, `lightning${rand(1, 12)}`, "icons/effects/beam", 5);
      target.adjustFireLoss(75);
      if (target instanceof Human) target.electrocutionAnimation(40);
      target.toChat("<span class='userdanger'>The gods have punished you for your sins!</span>");
      break;
    }
    case Punishment.Braindamage:
      target.adjustOrganLoss("brain", 199, 199);
      break;
    case Punishment.Gib:
      target.gib(false);
      break;
    case Punishment.Bsa:
      bluespaceArtillery(p, target);
      break;
    case Punishment.Fireball:
      world.spawn("/obj/effect/temp_visual/target", target.getTurf());
      break;
    case Punishment.Rod: {
      const T = target.getTurf();
      if (!T) break;
      const [startT, endT] = debrisLocs(pick([...CARDINALS]), T.z);
      if (startT) spawnRod("/obj/effect/immovablerod", startT, endT, target);
      break;
    }
    case Punishment.SupplypodQuick: {
      const targetPath = await prompts.text(p, "Typepath", 'Enter typepath of an atom you\'d like to send with the pod (type "empty" to send an empty pod):', 1024, "/obj/item/reagent_containers/food/snacks/grown/harebell");
      const pod = world.spawn<CentcomPod>("/obj/structure/closet/supplypod/centcompod", null);
      pod.damage = 40;
      pod.explosionSize = [0, 0, 0, 2];
      pod.effectStun = true;
      // The user pressed "Cancel"
      if (targetPath === null) return;
      // if you didn't type empty, we want to load the pod with a delivery
      if (targetPath !== "empty") {
        const delivery = typeExists(targetPath) ? targetPath : p.mob ? await pickClosestPath(p.mob, targetPath) : null;
        if (!delivery) {
          await prompts.alert(p, "ERROR: Incorrect / improper path given.", "", ["OK"]);
          return;
        }
        world.spawn(delivery, pod);
      }
      launchPod(target.getTurf(), pod);
      break;
    }
    case Punishment.Supplypod: {
      const plaunch = openPodLauncher(p);
      plaunch.specificTarget = target;
      plaunch.launchChoice = LaunchChoice.AllAtOnce;
      plaunch.damageChoice = DamageChoice.Custom;
      plaunch.explosionChoice = ExplosionChoice.Custom;
      // bring the mother fuckin ruckus
      plaunch.tempPod.damage = 40;
      plaunch.tempPod.explosionSize = [0, 0, 0, 2];
      plaunch.tempPod.effectStun = true;
      plaunch.refreshWindow();
      // We return here because punish_log() is handled by the centcom_podlauncher datum
      return;
    }
    case Punishment.Mazing:
      if (!puzzleImprison(target)) return p.toChat("<span class='warning'>Imprisonment failed!</span>");
      break;
  }
  punishLog(p, target, punishment);
}

/** punish_log() */
function punishLog(p: Player, whom: Mob, punishment: string) {
  const msg = `${keyName(p.mob ?? p.userkey)} punished ${keyName(whom)} with ${punishment}.`;
  messageAdmins(msg);
  adminTicketLog(whom, escapeHtml(msg));
  log(LogCategory.Admin, msg);
}

/** bluespace_artillery() */
function bluespaceArtillery(p: Player, target: Living) {
  if (!p.checkRights(R_FUN)) return;
  explosion(target.loc, 0, 0, 0, 0);
  const T = target.getTurf();
  if (T instanceof Floor) {
    if (prob(80)) T.breakTileToPlating();
    else T.breakTile();
  }
  if (target.health <= 1) target.gib(true, true);
  else {
    target.adjustBruteLoss(Math.min(99, target.health - 1));
    target.paralyze(400);
    target.stuttering = 20;
  }
}

/** trigger_centcom_recall(): CentCom turns the called shuttle round, with the on-call admiral's notes */
async function triggerCentcomRecall(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const message = await prompts.text(p.mob, "Admiral Message", "Enter message from the on-call admiral to be put in the recall report.", 1024, SSshuttle.randomAdmiralMessage());
  if (!message) return;
  messageAdmins(`${p.key} triggered a CentCom recall, with the admiral message of: ${message}`);
  log(LogCategory.Game, `${p.key} triggered a CentCom recall, with the message of: ${message}`);
  SSshuttle.centcomRecall(SSshuttle.timer, message, (text) => printCommandReport(text, "", true));
}

// ---- emagging anything from the right click menu ----
// Not in the original: an admin emags whatever can be emagged (doors, lockers, machines, cyborgs) without an emag
const emaggable = (A: Atom) => A.emagAct !== Atom.prototype.emagAct;
adminContextItems.push((p, target) => (p.checkRights(R_FUN) && emaggable(target) ? [{ label: "Emag", verb: "admin_emag", args: { id: target.id } }] : []));
addVerb({ name: "admin_emag", label: "Emag", category: "hidden", rights: R_FUN, run: (p, a) => {
  const A = world.get(Number(a.id));
  if (!A || A.destroyed || !p.mob || !emaggable(A)) return;
  const done = A.emagAct(p.mob);
  p.toChat(`<span class='adminnotice'>${done ? "Emagged" : "Nothing happened to"} ${escapeHtml(A.name)}.</span>`, ChatType.Admin);
  if (done) adminLog(p, "emag", A.name, `emagged ${A.name} (${A.type}) at ${areaCoord(A.getTurf())}`);
} });

// ---- verbs in the Admin tab ----
addVerb({ name: "admin_panel", label: "Admin Panel", category: "Admin", rights: 0, run: (p) => openAdminPanel(p) });
addVerb({ name: "admin_logs", label: "View Logs", category: "Admin", rights: R_ADMIN, run: (p) => { void import("../game/ui").then((m) => m.handleUIAction(p, "admin", "logs", {})); } });
addVerb({ name: "admin_aghost", label: "Aghost", category: "Admin", rights: R_ADMIN, run: (p) => { void import("../game/ui").then((m) => m.handleUIAction(p, "admin", "aghost", {})); } });
addVerb({ name: "admin_spawn", label: "Spawn", category: "Admin", rights: R_SPAWN, run: (p) => p.openWindow({ id: "admin:spawn", kind: "spawn", title: "Spawn Atom", width: 480, height: 520, data: { results: [], q: "" } }) });
addVerb({ name: "admin_dsay", label: "Dsay", category: "Admin", rights: 0, run: (p) => p.send("open:say", { mode: "dsay" }) });
addVerb({ name: "admin_asay", label: "Asay", category: "Admin", rights: 0, run: (p) => p.send("open:say", { mode: "asay" }) });

// Context menu actions route here
for (const [name, action, label] of [["admin_pp", "pp", "Player Panel"], ["admin_heal", "heal", "Heal"], ["admin_jumpto", "jumpto", "Jump To"]] as const) {
  addVerb({ name, label, category: "hidden", rights: 0, run: (p, a) => { void import("../game/ui").then((m) => m.handleUIAction(p, ChatType.Admin, action, a)); } });
}
addVerb({ name: "admin_delete", label: "Delete", category: "hidden", rights: R_SPAWN | R_DEBUG, run: (p, a) => {
  const t = world.get(Number(a.id));
  if (!t || t.isTurf()) return;
  if (t instanceof Mob && t.client) return; // No deleting players, use the smite menu
  adminLog(p, "delete", t.name, `deleted ${t.name} (${t.type})`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Delete");
  t.qdel();
} });
addVerb({ name: "admin_smite_menu", label: "Smite", category: "hidden", rights: R_FUN, run: (p, a) => {
  const t = world.get(Number(a.id));
  if (t instanceof Living) void smite(p, t);
} });

// ---- console commands for the server operator ----
addConsoleCommand({ name: "start", help: "start the round now", run: () => { SSticker.startImmediately = true; return "starting"; } });
addConsoleCommand({ name: "delay", help: "delay <seconds> - set the round start countdown (-1 delays indefinitely)", run: (a) => { const n = Number(a[0]); if (!a[0] || !Number.isFinite(n)) return "usage: delay <seconds>"; SSticker.setTimeLeft(n * 10); return n < 0 ? "delayed" : `starting in ${n}s`; } });
addConsoleCommand({ name: "mode", help: "mode <name> - set next mode (secret, extended, traitor...)", run: (a) => { if (a[0] === "secret" || modeTags().includes(a[0])) { SSticker.modeChoice = a[0]; return `mode set to ${a[0]}`; } return `modes: secret ${modeTags().join(" ")}`; } });
addConsoleCommand({ name: "endround", help: "end the round", run: () => { SSticker.endRound("Round ended from the server console."); } });
addConsoleCommand({ name: "reboot", help: "reboot the world (restarts if run via build/run.sh)", run: () => { reboot(); return "rebooting"; } });
addConsoleCommand({ name: "ban", rights: R_BAN, help: "ban <userkey> <minutes|0> <reason...>", run: async (a) => {
  await db.addBan({ kind: "server", role: null, reason: a.slice(2).join(" ") || "banned from console", userkey: a[0], ip: null, aUserkey: "CONSOLE", expires: Number(a[1]) ? Date.now() + Number(a[1]) * 60000 : 0, roundId: SSticker.roundId });
  const tp = playersByUserkey.get(a[0]);
  tp?.conn?.leave(CloseCode.Banned);
  return `banned ${a[0]}`;
} });
addConsoleCommand({ name: "unban", rights: R_BAN, help: "unban <ban id>", run: async (a) => { await db.unban(Number(a[0]), "CONSOLE"); return "unbanned"; } });
addConsoleCommand({ name: "bans", rights: R_BAN, help: "bans [userkey] - list active bans", run: async (a) => (await db.allBans(a[0])).map((b) => `  #${b.id} ${b.userkey} ${b.kind}${b.role ? `(${b.role})` : ""} ${b.expires ? new Date(b.expires).toISOString() : "perm"}: ${b.reason}`).join("\n") || "  no bans" });
addConsoleCommand({ name: "announce", help: "announce <text> - priority announcement", run: (a) => { world.broadcast(`<span class='announce'><b>Priority Announcement</b><br>${escapeHtml(a.join(" "))}</span>`, ChatType.Announce); } });
