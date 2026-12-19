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

/** R_DEFAULT: what a rank has when made without rights */
export const R_DEFAULT = R_AUTOADMIN;

/** GLOB.bitfields["admin_flags"]: input_bitfield()'s names for the flags */
export const ADMIN_FLAGS: Record<string, number> = {
  BUILDMODE: R_BUILD, ADMIN: R_ADMIN, BAN: R_BAN, FUN: R_FUN, SERVER: R_SERVER, DEBUG: R_DEBUG, POSSESS: R_POSSESS, PERMISSIONS: R_PERMISSIONS,
  STEALTH: R_STEALTH, POLL: R_POLL, VAREDIT: R_VAREDIT, SOUNDS: R_SOUND, SPAWN: R_SPAWN, AUTOLOGIN: R_AUTOADMIN, DBRANKS: R_DBRANKS,
};

/**
 * admin_ranks.txt. The original ranks were Moderator < Trial Admin < Badmin < Game Admin < Game Master, plus Coder on the side.
 * Ours map onto them. R_SERVER (the server console) is superadmin and gamemaster only. Every rank starts with R_DEFAULT (AUTOADMIN),
 * and only ranks that keep it start admined: the developer excludes it and starts deadminned, as the Coder did.
 * Flags are included, -excluded, or *editable in the Permissions Panel
 */
export const DEFAULT_RANK_RIGHTS: Record<AdminRank, string> = {
  mentor: "",
  moderator: "ADMIN AUTOADMIN",
  admin: "ADMIN BAN SPAWN VAREDIT POSSESS POLL BUILD FUN SOUND AUTOADMIN",
  developer: "DEBUG VAREDIT SPAWN POLL -AUTOADMIN",
  superadmin: "ADMIN BAN SPAWN VAREDIT POSSESS POLL BUILD FUN SERVER STEALTH SOUND DEBUG AUTOADMIN",
  gamemaster: "EVERYTHING *EVERYTHING",
};

/** "ADMIN BAN -FUN *POLL": the included, excluded and editable flags */
export function parseRankRights(s: string): { include: number; exclude: number; edit: number } {
  const out = { include: 0, exclude: 0, edit: 0 };
  for (const tok of s.split(/[\s,]+/).filter(Boolean)) {
    const flag = RIGHT_NAMES[tok.replace(/^[+*-]/, "").toUpperCase()] ?? 0;
    if (tok.startsWith("-")) out.exclude |= flag;
    else if (tok.startsWith("*")) out.edit |= flag;
    else out.include |= flag;
  }
  return out;
}

/** "ADMIN BAN -FUN" style string to flags, same syntax as admin_ranks.txt */
export function parseRights(s: string): number {
  const r = parseRankRights(s);
  return r.include & ~r.exclude;
}

/** /datum/admin_rank */
export class AdminRankDatum {
  name: string;
  rights = R_DEFAULT;
  excludeRights = 0;
  includeRights = 0;
  canEditRights = 0;

  constructor(name: string, initRights = 0, initExcludeRights = 0, initEditRights = 0) {
    this.name = name;
    if (initRights) this.rights = initRights;
    this.includeRights = this.rights;
    if (initExcludeRights) {
      this.excludeRights = initExcludeRights;
      this.rights &= ~this.excludeRights;
    }
    if (initEditRights) this.canEditRights = initEditRights;
  }

  toString() {
    return this.name;
  }
}

/** GLOB.admin_ranks */
export const adminRanks: AdminRankDatum[] = [];
/** GLOB.protected_ranks: the ranks from the settings */
export const protectedRanks: AdminRankDatum[] = [];
/** The ranks change_admin_flags() clones for a single admin, kept out of GLOB.admin_ranks */
export const customRanks = new Map<string, AdminRankDatum>();

/** load_admin_ranks()'s admin_ranks.txt part: the settings' ranks, protected */
export function loadLegacyRanks() {
  adminRanks.length = 0;
  protectedRanks.length = 0;
  for (const name of Object.keys(DEFAULT_RANK_RIGHTS) as AdminRank[]) {
    const r = parseRankRights(settings.admins.ranks?.[name] ?? DEFAULT_RANK_RIGHTS[name]);
    // process_keyword() on a new rank, which starts with R_DEFAULT
    const R = new AdminRankDatum(name);
    R.rights |= r.include;
    R.includeRights |= r.include;
    R.rights &= ~r.exclude;
    R.excludeRights |= r.exclude;
    R.canEditRights |= r.edit;
    adminRanks.push(R);
    protectedRanks.push(R);
  }
}

/** A rank by name, from GLOB.admin_ranks or the single-admin ranks */
export function rankNamed(name: string): AdminRankDatum | null {
  if (!adminRanks.length) loadLegacyRanks();
  return adminRanks.find((R) => R.name === name) ?? customRanks.get(name) ?? null;
}

export function rightsOf(rank: string | null): number {
  if (!rank) return 0;
  return rankNamed(rank)?.rights ?? 0;
}

export function rightsToString(r: number): string {
  if ((r & R_EVERYTHING) === R_EVERYTHING) return "EVERYTHING";
  const names = ["BUILD", "ADMIN", "BAN", "FUN", "SERVER", "DEBUG", "POSSESS", "PERMISSIONS", "STEALTH", "POLL", "VAREDIT", "SOUND", "SPAWN", "AUTOADMIN", "DBRANKS"];
  return names.filter((_, i) => r & (1 << i)).join(" ") || "NONE";
}

/** rights2text(): each flag with the separator and prefix before it, or NONE */
export function rights2text(rights: number | null, seperator = "", prefix = "+"): string {
  seperator += prefix;
  let out = "";
  const r = rights ?? 0;
  for (const [flag, name] of [[R_BUILD, "BUILDMODE"], [R_ADMIN, "ADMIN"], [R_BAN, "BAN"], [R_FUN, "FUN"], [R_SERVER, "SERVER"], [R_DEBUG, "DEBUG"], [R_POSSESS, "POSSESS"], [R_PERMISSIONS, "PERMISSIONS"], [R_STEALTH, "STEALTH"], [R_POLL, "POLL"], [R_VAREDIT, "VAREDIT"], [R_SOUND, "SOUND"], [R_SPAWN, "SPAWN"], [R_AUTOADMIN, "AUTOLOGIN"], [R_DBRANKS, "DBRANKS"]] as const) {
    if (r & flag) out += `${seperator}${name}`;
  }
  return out || "NONE";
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
