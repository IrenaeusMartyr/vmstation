// datums/map_config.dm, config/maps.txt and SSmapping's map changing: which station map loads, the maps players can
// vote for or rotate to, and data/next_map.json carrying the choice over to the next boot
import fs from "node:fs";
import path from "node:path";
import { DATA, ROOT, settings } from "../config";
import { log, LogCategory, warn } from "../log";
import { world, type LevelLinks } from "../engine/world";
import { messageAdmins } from "./announce";
import { pickWeight } from "./util";

const MAPS_DIR = path.join(DATA, "maps");
const MAPS_TXT = path.join(ROOT, "server/data/original-config/maps.txt");
const NEXT_MAP = path.join(DATA, "runtime/next_map.json");
/** The map config every failure falls back to */
const DEFAULT_CONFIG = path.join(MAPS_DIR, "boxstation.json");

/** /datum/map_config: a station map's json, with what maps.txt says about it */
export class MapConfig {
  configFilename = DEFAULT_CONFIG;
  /** set to false by loadConfig() succeeding */
  defaulted = true;
  // From maps.txt
  configMaxUsers = 0;
  configMinUsers = 0;
  voteweight = 1;
  votable = false;
  // From the json, Box by default
  mapName = "Box Station";
  mapPath = "map_files/BoxStation";
  mapFile = "BoxStation.dmm";
  shuttles: Record<string, string> = { cargo: "cargo_box", ferry: "ferry_fancy", whiteship: "whiteship_box", emergency: "emergency_box" };
  /** The captain can buy a replacement emergency shuttle */
  allowCustomShuttles = true;
  /** traits: each z-level's ZTRAIT_UP and ZTRAIT_DOWN, for multi-z maps; empty for the default station traits */
  traits: LevelLinks[] = [];
  /** vmstation: the jobs the station has no place for, by title ("closed_jobs"), which get no slots */
  closedJobs: string[] = [];

  /** LoadConfig(): false, with the reason logged, if the json is missing or malformed */
  loadConfig(filename: string, errorIfMissing: boolean): boolean {
    if (!fs.existsSync(filename)) {
      if (errorIfMissing) warn(`map_config not found: ${filename}`);
      return false;
    }
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(fs.readFileSync(filename, "utf8"));
    } catch {
      warn(`map_config is not json: ${filename}`);
      return false;
    }
    this.configFilename = filename;
    if (typeof json.map_name !== "string") return void warn("map_name missing from json!"), false;
    this.mapName = json.map_name;
    if (typeof json.map_path !== "string") return void warn("map_path missing from json!"), false;
    this.mapPath = json.map_path;
    if (typeof json.map_file !== "string") return void warn("map_file missing from json!"), false;
    this.mapFile = json.map_file;
    if (!fs.existsSync(path.join(DATA, "maps", this.stationJson()))) return void warn(`Map file (${this.mapPath}/${this.mapFile}) does not exist!`), false;
    if (json.shuttles && typeof json.shuttles === "object") Object.assign(this.shuttles, json.shuttles);
    else if ("shuttles" in json) return void warn("map_config shuttles is not a list!"), false;
    // "traits": [{"Up": 1}, {"Up": 1, "Down": -1}, {"Down": -1}]; null or absent is the default
    if (Array.isArray(json.traits)) {
      this.traits = json.traits.map((level: Record<string, unknown>) => ({ up: Number(level?.Up) || undefined, down: Number(level?.Down) || undefined }));
    } else if (json.traits != null) return void warn("map_config traits is not a list!"), false;
    if (Array.isArray(json.closed_jobs)) this.closedJobs = json.closed_jobs.map(String);
    else if (json.closed_jobs != null) return void warn("map_config closed_jobs is not a list!"), false;
    this.allowCustomShuttles = json.allow_custom_shuttles !== false;
    this.defaulted = false;
    return true;
  }

  /** The converted map under data/maps: the original's .dmm, as json */
  stationJson(): string {
    return `${this.mapPath}/${this.mapFile.replace(/\.dmm$/, ".json")}`;
  }

  /** MakeNextMap(): this map becomes data/next_map.json */
  makeNextMap(): boolean {
    try {
      fs.mkdirSync(path.dirname(NEXT_MAP), { recursive: true });
      fs.copyFileSync(this.configFilename, NEXT_MAP);
      return true;
    } catch {
      return false;
    }
  }
}

/** load_map_config(): a map's json, or Box if it can't be read */
export function loadMapConfig(filename = NEXT_MAP, defaultToBox = false, errorIfMissing = true): MapConfig {
  const config = new MapConfig();
  if (defaultToBox) return config;
  if (!config.loadConfig(filename, errorIfMissing)) return new MapConfig();
  return config;
}

/** config.maplist and config.defaultmap, from maps.txt */
export const maplist = new Map<string, MapConfig>();
let defaultmap: MapConfig | null = null;

/** config.LoadMapList() */
export function loadMapList(): void {
  maplist.clear();
  defaultmap = null;
  let text = "";
  try {
    text = fs.readFileSync(MAPS_TXT, "utf8");
  } catch {
    return;
  }
  let currentmap: MapConfig | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || t.startsWith("#")) continue;
    const pos = t.indexOf(" ");
    const command = (pos >= 0 ? t.slice(0, pos) : t).toLowerCase();
    const data = pos >= 0 ? t.slice(pos + 1) : "";
    if (!command) continue;
    if (!currentmap && command !== "map") continue;
    switch (command) {
      case "map":
        currentmap = loadMapConfig(path.join(MAPS_DIR, `${data}.json`));
        if (currentmap.defaulted) {
          log(LogCategory.Game, `Failed to load map config for ${data}!`);
          currentmap = null;
        }
        break;
      case "minplayers":
      case "minplayer":
        currentmap!.configMinUsers = Number(data);
        break;
      case "maxplayers":
      case "maxplayer":
        currentmap!.configMaxUsers = Number(data);
        break;
      case "weight":
      case "voteweight":
        currentmap!.voteweight = Number(data);
        break;
      case "default":
      case "defaultmap":
        defaultmap = currentmap;
        break;
      case "votable":
        currentmap!.votable = true;
        break;
      case "endmap":
        maplist.set(currentmap!.mapName, currentmap!);
        currentmap = null;
        break;
      case "disabled":
        currentmap = null;
        break;
      default:
        log(LogCategory.Game, `Unknown command in map vote config: '${command}'`);
    }
  }
}

/** config.defaultmap: the map non-voters count towards */
export function defaultMap(): MapConfig | null {
  return defaultmap;
}

/** SSmapping.config: the station map this round, and SSmapping.next_map_config */
export const SSmapping = {
  config: new MapConfig(),
  nextMapConfig: null as MapConfig | null,
  /** A map vote picked the next map, so the rotation leaves it be */
  mapVoted: false,
};

/** SSmapping.PreInit(): the map data/next_map.json names, or Box */
export function loadStationConfig(): MapConfig {
  SSmapping.config = loadMapConfig(NEXT_MAP, false, false);
  return SSmapping.config;
}

/** FORCE_MAP: the given station regardless of next_map.json, with its config if data/maps has one */
export function forceMapConfig(stationJson: string, name: string): MapConfig {
  for (const f of fs.readdirSync(MAPS_DIR)) {
    if (!f.endsWith(".json")) continue;
    const config = new MapConfig();
    if (config.loadConfig(path.join(MAPS_DIR, f), false) && config.stationJson() === stationJson) return (SSmapping.config = config);
  }
  // A debug map with no config: Box's shuttles, under its own name
  const config = new MapConfig();
  config.mapName = name;
  config.mapPath = path.dirname(stationJson);
  config.mapFile = path.basename(stationJson, ".json") + ".dmm";
  return (SSmapping.config = config);
}

/** changemap(): write next_map.json for the given map */
export function changemap(VM: MapConfig): boolean {
  if (!VM.makeNextMap()) {
    SSmapping.nextMapConfig = loadMapConfig(NEXT_MAP, true);
    messageAdmins(`Failed to set new map with next_map.json for ${VM.mapName}! Using default as backup!`);
    return false;
  }
  SSmapping.nextMapConfig = VM;
  return true;
}

/** maprotate(): pick the next map, weighted by preferred maps (PREFERENCE_MAP_VOTING) and each map's player limits */
export function maprotate(): boolean {
  if (SSmapping.mapVoted) {
    SSmapping.mapVoted = false;
    return false;
  }
  const players = [...world.players].filter((p) => p.connected).length;
  const mapvotes = new Map<string, number>();
  const pmv = settings.game.preferenceMapVoting;
  if (pmv) {
    for (const c of world.players) {
      if (!c.connected) continue;
      const vote = c.prefs.preferredMap;
      if (!vote) {
        if (defaultmap) mapvotes.set(defaultmap.mapName, (mapvotes.get(defaultmap.mapName) ?? 0) + 1);
        continue;
      }
      mapvotes.set(vote, (mapvotes.get(vote) ?? 0) + 1);
    }
  } else for (const M of maplist.keys()) mapvotes.set(M, 1);
  for (const [map, votes] of [...mapvotes]) {
    const VM = maplist.get(map);
    if (!VM || VM.voteweight <= 0 || (VM.configMinUsers > 0 && players < VM.configMinUsers) || (VM.configMaxUsers > 0 && players > VM.configMaxUsers)) {
      mapvotes.delete(map);
      continue;
    }
    if (pmv) mapvotes.set(map, votes * VM.voteweight);
  }
  const pickedmap = pickWeight(Object.fromEntries(mapvotes));
  if (!pickedmap) return false;
  const VM = maplist.get(pickedmap)!;
  messageAdmins(`Randomly rotating map to ${VM.mapName}`);
  const changed = changemap(VM);
  if (changed && VM.mapName !== SSmapping.config.mapName) world.broadcast(`<span class='boldannounce'>Map rotation has chosen ${VM.mapName} for next round!</span>`);
  return changed;
}
