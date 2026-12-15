// The web admin panel at /admin: administration without joining the game. The panel is the game client in
// panel mode: the admin is put on the station as an admin ghost (out of the lobby, or out of their body) with
// the admin panel docked beside the map, and adminwho shows them "(in panel)". Past rounds come from the
// database's round table and the round's log folder.
import fs from "node:fs";
import path from "node:path";
import type { Player } from "../net/player";
import { db, type PastRound, type RoundRecords } from "../database/db";
import { ADDRESS_LOG, LOG_DIR, readLogFile } from "../log";
import { world } from "../engine/world";
import { Living } from "../game/mobs/living";
import { Observer, ghostize, makeObserver } from "../game/mobs/observer";

/** How many past rounds the panel lists */
const PAST_ROUNDS_SHOWN = 100;
/** How many lines of a past round's log the panel sends at once */
const ROUND_LOG_LINES = 2000;
/** A log folder: logs/<day>/round-<id> */
const ROUND_DIR = /^round-(\d+)$/;
/** A log line: "[hh:mm:ss] CATEGORY: text" */
const LOG_LINE = /^\[(\d\d:\d\d:\d\d)\] ([A-Z]+): (.*)$/;

/** The ghost the panel made, so a later game login sends its owner back to the lobby instead */
const panelGhosts = new WeakSet<Observer>();

/** The admin opened the panel: an admin ghost on the station, wherever they were */
export function enterPanel(p: Player) {
  const M = p.mob;
  if (!M || p.inLobby || M.isType("/mob/dead/new_player")) {
    const ghost = makeObserver(p);
    // Watching from the panel, not playing: the ghost goes by the admin's key, not their character
    ghost.name = ghost.realName = p.key;
    ghost.adminGhost = true;
    panelGhosts.add(ghost);
    p.inLobby = false;
  } else if (M instanceof Living) {
    const ghost = ghostize(M, true);
    if (ghost instanceof Observer) ghost.adminGhost = true;
  } else if (M instanceof Observer) {
    M.adminGhost = true;
  }
  p.toChat("<span class='adminnotice'>You are in the admin panel. adminwho shows you as in the panel.</span>");
}

/** The admin came back through the game page: the panel's ghost is dropped and they go to the lobby */
export function leavePanel(p: Player): boolean {
  const M = p.mob;
  if (!(M instanceof Observer) || !panelGhosts.has(M)) return false;
  panelGhosts.delete(M);
  p.setMob(null);
  M.qdel();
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

/** The levels an admin in the panel can jump between */
export function panelLevels() {
  return world.levels.map((l) => ({ z: l.z, name: l.name, trait: l.trait }));
}
