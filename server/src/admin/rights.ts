// admin rights, ported from the original vmstation (code/__DEFINES/admin.dm and config/admin_ranks.txt).
// Every rank is a set of R_* flags and every admin tool checks the flag it needs, exactly like
// check_rights() in the original. The rank to flags table can be overridden in the settings (VMSTATION_RANK_*)
import { settings, type AdminRank } from "../config";

export const R_BUILD = 1 << 0;
export const R_ADMIN = 1 << 1;
export const R_BAN = 1 << 2;
export const R_FUN = 1 << 3;
export const R_SERVER = 1 << 4;
export const R_DEBUG = 1 << 5;
export const R_POSSESS = 1 << 6;
export const R_PERMISSIONS = 1 << 7;
export const R_STEALTH = 1 << 8;
export const R_POLL = 1 << 9;
export const R_VAREDIT = 1 << 10;
export const R_SOUND = 1 << 11;
export const R_SPAWN = 1 << 12;
export const R_AUTOADMIN = 1 << 13;
export const R_DBRANKS = 1 << 14;
export const R_EVERYTHING = (1 << 15) - 1;

export const RIGHT_NAMES: Record<string, number> = {
  BUILD: R_BUILD, BUILDMODE: R_BUILD, ADMIN: R_ADMIN, BAN: R_BAN, FUN: R_FUN, SERVER: R_SERVER, DEBUG: R_DEBUG,
  POSSESS: R_POSSESS, PERMISSIONS: R_PERMISSIONS, RIGHTS: R_PERMISSIONS, STEALTH: R_STEALTH, POLL: R_POLL,
  VAREDIT: R_VAREDIT, SOUND: R_SOUND, SOUNDS: R_SOUND, SPAWN: R_SPAWN, CREATE: R_SPAWN, AUTOADMIN: R_AUTOADMIN,
  DBRANKS: R_DBRANKS, EVERYTHING: R_EVERYTHING,
};

/**
 * The original ranks were Moderator < Trial Admin < Badmin < Game Admin < Game Master, plus Coder on the side.
 * Ours map onto them. R_SERVER (the server console) is superadmin and gamemaster only
 */
export const DEFAULT_RANK_RIGHTS: Record<AdminRank, string> = {
  mentor: "",
  moderator: "ADMIN AUTOADMIN",
  admin: "ADMIN BAN SPAWN VAREDIT POSSESS POLL BUILD FUN SOUND AUTOADMIN",
  developer: "DEBUG VAREDIT SPAWN POLL",
  superadmin: "ADMIN BAN SPAWN VAREDIT POSSESS POLL BUILD FUN SERVER STEALTH SOUND DEBUG AUTOADMIN",
  gamemaster: "EVERYTHING",
};

/** "ADMIN BAN -FUN" style string to flags, same syntax as admin_ranks.txt */
export function parseRights(s: string): number {
  let r = 0;
  for (const tok of s.split(/[\s,]+/).filter(Boolean)) {
    const neg = tok.startsWith("-");
    const flag = RIGHT_NAMES[tok.replace(/^[+-]/, "").toUpperCase()] ?? 0;
    r = neg ? r & ~flag : r | flag;
  }
  return r;
}

export function rightsOf(rank: AdminRank | null): number {
  if (!rank) return 0;
  const custom = settings.admins.ranks?.[rank];
  return parseRights(custom ?? DEFAULT_RANK_RIGHTS[rank] ?? "");
}

export function rightsToString(r: number): string {
  if ((r & R_EVERYTHING) === R_EVERYTHING) return "EVERYTHING";
  const names = ["BUILD", "ADMIN", "BAN", "FUN", "SERVER", "DEBUG", "POSSESS", "PERMISSIONS", "STEALTH", "POLL", "VAREDIT", "SOUND", "SPAWN", "AUTOADMIN", "DBRANKS"];
  return names.filter((_, i) => r & (1 << i)).join(" ") || "NONE";
}

/** check_if_greater_rights_than(): they have no rights, we have all the rights, it's us, or we have all theirs and more */
export function checkIfGreaterRightsThan(us: { rights: number; isAdmin(): boolean }, other: { rights: number; isAdmin(): boolean } | null): boolean {
  if (!us.isAdmin()) return false;
  if (!other || !other.isAdmin()) return true;
  if (us.rights === R_EVERYTHING) return true;
  if (us === other) return true;
  if (us.rights !== other.rights && (us.rights & other.rights) === other.rights) return true;
  return false;
}
