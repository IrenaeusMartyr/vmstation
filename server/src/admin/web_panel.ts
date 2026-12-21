// The web admin panel at /admin: a page of admin tools, for running the server without being in the game. Each panel is
// a session of its own (a Player in world.panels, never in world.players), so an admin can have it open beside the
// game, or without ever joining. It has no body, no ghost and no place in the lobby. Its map looks through a camera
// that is not in the world (game/mobs/panel_camera.ts). The admin channels, adminhelps, OOC, deadchat and the
// announcements reach it like any other admin. Past rounds come from the database's round table and the round's log
// folder.
import fs from "node:fs";
import path from "node:path";
import { ChatType, CloseCode, S2C, type AdminPanelPacket } from "@vmstation/shared";
import { Master, Subsystem } from "../controllers/master";
import type { Player } from "../net/player";
import { db, type PastRound, type RoundRecords } from "../database/db";
import { ADDRESS_LOG, LOG_DIR, readLogFile } from "../log";
import { world } from "../engine/world";
import { escapeHtml, type Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Movable } from "../engine/movable";
import { Camera } from "../game/machinery/camera";
import { cameranet } from "../game/silicon/cameranet";
import { prompts } from "../game/input";
import { PanelCamera } from "../game/mobs/panel_camera";
import { addVerb, adminContextItems, runVerb } from "../game/verbs";
import { registerUI } from "../game/ui";
import { adminPanelData, openAdminPanel, spawnAt } from "./admin";
import { holderOf } from "./holder";
import { R_ADMIN } from "./rights";

/** How many past rounds the panel lists */
const PAST_ROUNDS_SHOWN = 100;
/** How many lines of a past round's log the panel sends at once */
const ROUND_LOG_LINES = 2000;
/** A log folder: logs/<day>/round-<id> */
const ROUND_DIR = /^round-(\d+)$/;
/** A log line: "[hh:mm:ss] CATEGORY: text" */
const LOG_LINE = /^\[(\d\d:\d\d:\d\d)\] ([A-Z]+): (.*)$/;

/** The camera of a web admin panel, or null for a player */
export const panelCameraOf = (p: Player): PanelCamera | null => (p.mob instanceof PanelCamera ? p.mob : null);

/** The middle of a level */
function middleOf(z: number) {
  const L = world.level(z);
  return L ? world.turfAt(Math.floor(L.width / 2), Math.floor(L.height / 2), z) ?? null : null;
}

/** An admin opened the panel */
export function openPanel(p: Player) {
  // Closed again before it was ready
  if (!p.connected) return;
  p.inPanel = true;
  p.inLobby = false;
  const camera = new PanelCamera(`${p.key} (in panel)`);
  camera.client = p;
  camera.eye = middleOf(world.stationZ);
  // A tool that takes the admin somewhere (Jump to Mob, a follow link in the chat) opens the map there
  camera.onMoved = () => setWatching(p, true);
  camera.onPicked = (A) => runVerb(p, "context", { id: A.id });
  camera.onPlace = (T, what) => spawnAt(p, what.type, what.count, T);
  p.mob = camera;
  // The map is for using what it shows. Admin AI Interact switches that off
  p.aiInteract = true;
  camera.hasUnlimitedSiliconPrivilege = true;
  world.panels.add(p);
  sendPanelState(p);
  if (p.isAdmin()) openAdminPanel(p);
  tellAdmins(p, "opened the admin panel");
}

/** The panel's page was closed */
export function closePanel(p: Player) {
  holderOf(p)?.owners.delete(p);
  if (!world.panels.delete(p)) return;
  if (p.mob) p.mob.client = null;
  p.mob = null;
  tellAdmins(p, "closed the admin panel");
}

function tellAdmins(p: Player, what: string) {
  for (const a of world.clients()) if (a.isAdmin() && a !== p) a.toChat(`<span class='adminnotice'>${escapeHtml(p.key)} ${what}.</span>`, ChatType.Admin);
}

/** The map is sent only while it is open, and only to those who could ghost out and look (R_ADMIN) */
function setWatching(p: Player, open: boolean) {
  const watching = open && p.checkRights(R_ADMIN);
  if (watching !== p.watching) {
    p.watching = watching;
    if (p.mob) p.mob.heldDir = 0;
    p.resetView();
  }
  sendPanelState(p);
}

// ---- the camera feeds ----
const cameraName = (C: Camera) => C.cTag ?? C.name;
/** The network whose cameras a panel goes through, and the camera it was last on */
const feeds = new WeakMap<Player, { network: string | null; camera: Camera | null }>();
function feedState(p: Player) {
  let f = feeds.get(p);
  if (!f) feeds.set(p, (f = { network: null, camera: null }));
  return f;
}
function feedOf(p: Player): AdminPanelPacket["feed"] {
  const { network, camera } = feedState(p);
  const on = camera && !camera.destroyed && camera.getTurf() === p.mob?.getTurf();
  return { network, camera: on ? cameraName(camera) : null };
}
/** The cameras of a network, or every one, by name */
function camerasOn(network: string | null): Camera[] {
  return [...cameranet.cameras]
    .filter((C): C is Camera => C instanceof Camera && !C.destroyed && !!C.getTurf() && (network === null || C.network.includes(network)))
    .sort((a, b) => cameraName(a).localeCompare(cameraName(b), undefined, { numeric: true }));
}
/** A camera in a cyborg or an assembly goes where that goes */
function watchCamera(p: Player, C: Camera | undefined) {
  const eye = panelCameraOf(p);
  if (!eye || !C) return;
  feedState(p).camera = C;
  if (C.loc?.isTurf()) eye.forceMove(C);
  else eye.follow(C);
}
async function chooseNetwork(p: Player) {
  if (!p.mob) return;
  const all = "every network";
  const names = [...new Set(camerasOn(null).flatMap((C) => C.network))].sort();
  const chosen = await prompts.choose(p.mob, "Which camera network would you like to view?", [all, ...names]);
  if (!chosen || !p.checkRights(R_ADMIN)) return;
  const f = feedState(p);
  f.network = chosen === all ? null : chosen;
  watchCamera(p, camerasOn(f.network)[0]);
}
async function chooseCamera(p: Player) {
  if (!p.mob) return;
  const cameras = new Map<string, Camera>();
  for (const C of camerasOn(feedState(p).network)) cameras.set(`${cameraName(C)}${C.canUse() ? "" : " (Deactivated)"}${cameras.has(cameraName(C)) ? ` #${C.id}` : ""}`, C);
  const chosen = await prompts.choose(p.mob, "Which camera should the map look through?", [...cameras.keys()]);
  if (chosen && p.checkRights(R_ADMIN)) watchCamera(p, cameras.get(chosen));
}
function stepCamera(p: Player, by: 1 | -1) {
  const { network, camera } = feedState(p);
  const cameras = camerasOn(network);
  const at = camera ? cameras.indexOf(camera) : -1;
  watchCamera(p, cameras[at < 0 ? (by > 0 ? 0 : cameras.length - 1) : (at + by + cameras.length) % cameras.length]);
}
// A click on a camera looks through it, as an AI's does
world.events.on("cameraAttackAI", (C: Camera, user: Mob) => {
  if (user instanceof PanelCamera && user.client) watchCamera(user.client, C);
});

const sentStates = new WeakMap<Player, string>();
function sendPanelState(p: Player) {
  const camera = panelCameraOf(p);
  const T = camera?.getTurf();
  const state: AdminPanelPacket = {
    rank: p.rank,
    heldRank: p.holdRank,
    canMap: p.checkRights(R_ADMIN),
    mapOpen: p.watching,
    place: T && p.checkRights(R_ADMIN) ? { area: T.area.name, x: T.x, y: T.y, z: T.z, following: camera?.following?.name ?? null } : null,
    feed: p.checkRights(R_ADMIN) ? feedOf(p) : null,
    levels: world.levels.map((L) => ({ z: L.z, name: L.name })),
  };
  const json = JSON.stringify(state);
  if (sentStates.get(p) === json) return;
  sentStates.set(p, json);
  p.send(S2C.adminPanel, state);
}

const sentData = new WeakMap<Player, string>();
/** Keeps the open panels up to date, and lets go of whoever has stopped being an admin */
class PanelSubsystem extends Subsystem {
  override name = "Admin Panels";
  override wait = 20;
  override fire() {
    for (const p of [...world.panels]) {
      if (!p.rank && !p.holdRank) {
        p.send(S2C.kicked, { reason: "You are not an admin any more." });
        p.conn?.leave(CloseCode.Kicked);
        continue;
      }
      if (p.watching && !p.checkRights(R_ADMIN)) setWatching(p, false);
      else sendPanelState(p);
      if (!p.isAdmin()) continue;
      const data = adminPanelData(p);
      const json = JSON.stringify(data);
      if (sentData.get(p) === json) continue;
      sentData.set(p, json);
      p.updateWindow("admin:panel", data);
    }
  }
}
Master.add(new PanelSubsystem());

registerUI("panel", (p, action, params) => {
  const camera = panelCameraOf(p);
  if (!camera) return;
  switch (action) {
    // The page opens its sections itself: one is opened again after Readmin
    case "open":
      if (p.isAdmin()) openAdminPanel(p);
      return;
    case "map":
      setWatching(p, params.open === true);
      return;
    case "level": {
      const T = middleOf(Number(params.z));
      if (T && p.checkRights(R_ADMIN)) camera.forceMove(T);
      return;
    }
    case "network":
      if (p.checkRights(R_ADMIN)) void chooseNetwork(p);
      return;
    case "camera":
      if (p.checkRights(R_ADMIN)) void chooseCamera(p);
      return;
    case "next_camera":
    case "last_camera":
      if (p.checkRights(R_ADMIN)) stepCamera(p, action === "next_camera" ? 1 : -1);
      return;
    case "darkness":
      camera.toggleDarkness();
      return;
  }
});

addVerb({ name: "panel_follow", label: "Follow", category: "hidden", rights: R_ADMIN, available: (p) => p.inPanel, run: (p, a) => {
  const target = world.get(Number(a.id));
  if (target) panelFollow(p, target);
} });
adminContextItems.push((p, target) => (p.inPanel && target instanceof Movable && p.checkRights(R_ADMIN) ? [{ label: "Follow", verb: "panel_follow", args: { id: target.id } }] : []));

/** Follow something from the panel. Returns whether this is a panel, which has no ghost to do it with */
export function panelFollow(p: Player, target: Atom | null | undefined): boolean {
  const camera = panelCameraOf(p);
  if (!camera) return false;
  if (target instanceof Movable && p.checkRights(R_ADMIN)) camera.follow(target);
  return true;
}

/** Every round's log folder, by round id */
function roundDirs(): Map<number, string> {
  const dirs = new Map<number, string>();
  if (!fs.existsSync(LOG_DIR)) return dirs;
  for (const day of fs.readdirSync(LOG_DIR)) {
    const dayDir = path.join(LOG_DIR, day);
    if (!fs.statSync(dayDir).isDirectory()) continue;
    for (const r of fs.readdirSync(dayDir)) {
      const m = ROUND_DIR.exec(r);
      if (m) dirs.set(Number(m[1]), path.join(dayDir, r));
    }
  }
  return dirs;
}

/** The round list: the database's rounds, and any round that only has a log folder */
export async function pastRounds(): Promise<(PastRound & { hasLog: boolean })[]> {
  const dirs = roundDirs();
  const rounds = new Map<number, PastRound & { hasLog: boolean }>();
  for (const r of await db.pastRounds(PAST_ROUNDS_SHOWN)) rounds.set(r.id, { ...r, hasLog: dirs.has(r.id) });
  for (const [id, dir] of dirs) {
    if (rounds.has(id)) continue;
    rounds.set(id, { id, started: `${path.basename(path.dirname(dir))}`, ended: null, mode: null, result: null, map: null, station: null, hasLog: true });
  }
  return [...rounds.values()].sort((a, b) => b.id - a.id).slice(0, PAST_ROUNDS_SHOWN);
}

export interface RoundLog {
  id: number;
  lines: { time: string; category: string; text: string }[];
  categories: string[];
  /** The other files in the round's log folder (singulo.html and the like) */
  files: string[];
  records: RoundRecords;
  truncated: boolean;
}

/** One past round: its game.log (filtered), and what the database kept */
export async function roundLog(id: number, category: string, filter: string): Promise<RoundLog> {
  const dir = roundDirs().get(id);
  const all: RoundLog["lines"] = [];
  const files: string[] = [];
  if (dir) {
    for (const f of fs.readdirSync(dir)) if (!f.startsWith("game.log") && !f.startsWith(ADDRESS_LOG)) files.push(f);
    const game = path.join(dir, "game.log");
    if (fs.existsSync(game) || fs.existsSync(`${game}.gz`)) {
      for (const line of readLogFile(game).split("\n")) {
        const m = LOG_LINE.exec(line);
        if (m) all.push({ time: m[1], category: m[2], text: m[3] });
      }
    }
  }
  const needle = filter.toLowerCase();
  const lines = all.filter((l) => (!category || l.category === category) && (!needle || l.text.toLowerCase().includes(needle)));
  return {
    id,
    lines: lines.slice(-ROUND_LOG_LINES),
    categories: [...new Set(all.map((l) => l.category))].sort(),
    files,
    records: await db.roundRecords(id),
    truncated: lines.length > ROUND_LOG_LINES,
  };
}
