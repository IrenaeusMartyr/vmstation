// Loads config/appsettings.json, then appsettings.<env>.json, then appsettings.local.json on top.
// Later files win. Objects get merged deep, arrays get replaced (merging arrays is cursed)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson as readJsonc } from "./util/json";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA = path.join(ROOT, "server/data");

export type AdminRank = "mentor" | "moderator" | "admin" | "developer" | "superadmin" | "gamemaster";

export interface AppSettings {
  server: {
    name: string; port: number; publicUrl: string; tabTitle: string; maxPlayers: number;
    tickRate: number; map: string; mapRotation: string[]; lobbyCountdownSeconds: number; motd: string;
  };
  auth: { discord: { clientId: string; clientSecret: string; redirectPath: string }; sessionSecret: string; devLogin: boolean; devLoginRank: AdminRank | null };
  admins: { users: Record<string, AdminRank>; ranks?: Partial<Record<AdminRank, string>> };
  database: { enabled: boolean; host: string; port: number; user: string; password: string; database: string; prefix: string };
  links: Record<string, string>;
  game: { jobPlaytimeRequirements: boolean; enforceHumanAuthority: boolean; bombCap: { devastation: number; heavy: number; light: number; flash: number }; pollMinimumHours: number; allowedRandomEvents: boolean;
    /** ALLOW_HOLIDAYS: celebrate real-world holidays (greetings, Christmas trees, holiday events) */
    allowHolidays?: boolean;
    /** Away mission maps (paths under server/data/maps), one gets picked each boot. Empty = no gateway trips */
    awayMissions: string[]; gatewayDelayMinutes: number };
  /** Songs are urls (direct .ogg/.mp3 or youtube). We can't ship copyrighted music, so bring your own */
}
export interface JukeboxSong { title: string; url: string; lengthSeconds?: number }

function deepMerge(base: any, over: any): any {
  if (over === undefined) return base;
  if (typeof base !== "object" || base === null || Array.isArray(base) || typeof over !== "object" || over === null || Array.isArray(over)) return over;
  const out: any = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = deepMerge(base[k], v);
  }
  return out;
}

function readJson(file: string): any {
  if (!fs.existsSync(file)) return undefined;
  try {
    return readJsonc(file);
  } catch (e) {
    throw new Error(`The config file ${file} is not valid JSON: ${(e as Error).message}`);
  }
}

export const ENVIRONMENT = process.env.VMSTATION_ENV ?? (process.env.NODE_ENV === "production" ? "production" : "development");
export const IS_PRODUCTION = process.env.NODE_ENV === "production" || ENVIRONMENT === "production";

export function loadSettings(): AppSettings {
  const dir = path.join(ROOT, "config");
  let cfg = readJson(path.join(dir, "appsettings.json"));
  cfg = deepMerge(cfg, readJson(path.join(dir, `appsettings.${ENVIRONMENT}.json`)));
  cfg = deepMerge(cfg, readJson(path.join(dir, "appsettings.local.json")));
  if (process.env.VMSTATION_PORT) {
    cfg.server.port = Number(process.env.VMSTATION_PORT);
    cfg.server.publicUrl = cfg.server.publicUrl.replace(/:\d+(?=\/?$)/, `:${cfg.server.port}`);
  }
  if (process.env.VMSTATION_LOBBY_SECONDS) cfg.server.lobbyCountdownSeconds = Number(process.env.VMSTATION_LOBBY_SECONDS);
  // NO dev login in prod. Not even if you ask nicely. Not even if your config says so
  if (IS_PRODUCTION && cfg.auth.devLogin) {
    console.warn("[config] devLogin is not allowed in production; disabling it");
    cfg.auth.devLogin = false;
  }
  return cfg as AppSettings;
}

export let settings = loadSettings();
export function reloadSettings() {
  settings = loadSettings();
  return settings;
}
