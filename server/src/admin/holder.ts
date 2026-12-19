// holder2.dm's /datum/admins and admin_ranks.dm's load_admins() and load_admin_ranks(). A player's rank and holdRank
// are the rank names of the admin datum they are associated with (client.holder) or deadminned from
import { randomBytes } from "node:crypto";
import type { Player } from "../net/player";
import { world } from "../engine/world";
import { settings, type AdminRank } from "../config";
import { log, LogCategory } from "../log";
import { messageAdmins } from "../game/announce";
import { db } from "../database/db";
import { AdminRankDatum, adminRanks, customRanks, loadLegacyRanks, protectedRanks, R_AUTOADMIN, R_EVERYTHING } from "./rights";

/** /datum/admins */
export class AdminDatum {
  rank: AdminRankDatum;
  /** The userkey (or the settings' name for them) this datum belongs to */
  target: string;
  /** The clients associated with it: the admin in the game, and the admin in the web admin panel */
  readonly owners = new Set<Player>();
  /** holder.owner */
  get owner(): Player | null {
    return [...this.owners][0] ?? null;
  }
  deadmined = false;
  /** href_token: the token of the links written for this admin */
  readonly hrefToken = generateToken();
  /** Made from VMSTATION_ADMINS: the target is a Discord id or username there, not a userkey */
  readonly fromSettings: boolean;

  constructor(R: AdminRankDatum, userkey: string, forceActive = false, isProtected = false) {
    this.target = userkey;
    this.fromSettings = isProtected;
    this.rank = R;
    if (isProtected) protectedAdmins.set(this.target, this);
    // only admins with +AUTOADMIN start admined
    if (forceActive || R.rights & R_AUTOADMIN) this.activate();
    else this.deactivate();
  }

  /** activate() */
  activate() {
    deadmins.delete(this.target);
    adminDatums.set(this.target, this);
    this.deadmined = false;
    for (const C of clientsFor(this)) this.associate(C);
  }

  /** deactivate(): the rank held back so readmin can take it again */
  deactivate() {
    deadmins.set(this.target, this);
    adminDatums.delete(this.target);
    this.deadmined = true;
    const clients = new Set([...this.owners, ...clientsFor(this)]);
    for (const C of clients) world.events.emit("adminDeactivating", C);
    this.disassociate();
    for (const C of clients) {
      C.holdRank = this.rank.name;
      C.closeWindow("admin:panel");
    }
  }

  /** associate(): the client takes this datum's rank */
  associate(C: Player) {
    if (!matches(C, this)) {
      const msg = ` has attempted to associate with ${this.target}'s admin datum`;
      messageAdmins(`${C.key}${msg}`);
      log(LogCategory.Admin, `${C.key}${msg}`);
      return;
    }
    if (this.deadmined) this.activate();
    this.owners.add(C);
    C.rank = this.rank.name;
    C.holdRank = null;
  }

  /** disassociate(): the rank taken off its clients, who are returned */
  disassociate(): Player[] {
    const former = [...this.owners];
    for (const C of former) C.rank = null;
    this.owners.clear();
    return former;
  }

  /** check_if_greater_rights_than_holder(): they have no rights, we have all the rights, it's us, or we have all theirs and more */
  checkIfGreaterRightsThanHolder(other: AdminDatum | null): boolean {
    if (!other) return true;
    if (this.rank.rights === R_EVERYTHING) return true;
    if (this === other) return true;
    if (this.rank.rights !== other.rank.rights && (this.rank.rights & other.rank.rights) === other.rank.rights) return true;
    return false;
  }
}

/** GLOB.admin_datums */
export const adminDatums = new Map<string, AdminDatum>();
/** GLOB.deadmins */
export const deadmins = new Map<string, AdminDatum>();
/** GLOB.protected_admins: the settings' admins */
export const protectedAdmins = new Map<string, AdminDatum>();

type Identity = { userkey: string; discordId: string; username?: string };

/**
 * Whether a datum is this person's. An admin named in the settings is named by Discord id, or by their exact Discord
 * username: never by userkey, which is the username with its punctuation taken out (m.att and matt_ are both "matt"),
 * and an entry that is all digits is an id and never a username. Every other datum (the database's, the Permissions
 * Panel's, the console's op) is keyed by userkey, which belongs to one Discord account.
 */
function matches(C: Identity, D: { target: string; fromSettings: boolean }) {
  if (!D.fromSettings) return D.target === C.userkey;
  return settingsNameMatches(C, D.target);
}

/** matches() for one VMSTATION_ADMINS name */
export function settingsNameMatches(C: Identity, name: string): boolean {
  if (/^\d+$/.test(name)) return name === C.discordId;
  return !!C.username && name.toLowerCase() === C.username.toLowerCase();
}

/** Whether a logging in session has an admin datum, active or deadminned (IsBanned()'s admin check) */
export function sessionIsAdmin(s: Identity): boolean {
  return [...adminDatums.values(), ...deadmins.values()].some((D) => matches(s, D));
}
/** Whether a session may open the web admin panel: an admin, de-adminned or not, above mentor. The dev login's rank counts */
export function sessionOpensPanel(s: Identity): boolean {
  const ranks = [...adminDatums.values(), ...deadmins.values()].filter((D) => matches(s, D)).map((D) => D.rank.name);
  if (!ranks.length && settings.auth.devLogin && s.discordId.startsWith("dev:") && settings.auth.devLoginRank) ranks.push(settings.auth.devLoginRank);
  return ranks.some((rank) => rank !== "mentor");
}
/** GLOB.directory[target] */
function clientsFor(D: AdminDatum): Player[] {
  return world.clients().filter((C) => C.connected && matches(C, D));
}

/** The admin datum, active or deadminned, a player is or would be associated with */
export function holderOf(C: Player): AdminDatum | null {
  for (const D of [...adminDatums.values(), ...deadmins.values()]) if (D.owners.has(C) || matches(C, D)) return D;
  return null;
}
/** The datum for a userkey or settings name, active or deadminned */
export function datumFor(target: string): AdminDatum | null {
  return adminDatums.get(target) ?? deadmins.get(target) ?? null;
}

/** client/New()'s holder: the datum the logging in player belongs to, if any. The dev login's rank makes one for the round */
export function associateOnLogin(C: Player, devRank: AdminRank | null) {
  let D = holderOf(C);
  if (!D && devRank) {
    const R = adminRanks.find((r) => r.name === devRank);
    if (R) D = new AdminDatum(R, C.userkey, true);
  }
  if (!D) {
    C.rank = null;
    C.holdRank = null;
    return;
  }
  if (D.deadmined) {
    C.rank = null;
    C.holdRank = D.rank.name;
  } else D.associate(C);
}

/** load_admin_ranks(): the settings' ranks, then the db's unless the legacy system is on */
export async function loadAdminRanks(dbfail: boolean, noUpdate = false): Promise<boolean> {
  loadLegacyRanks();
  customRanks.clear();
  if (!settings.admins.legacySystem || dbfail) {
    if (settings.admins.loadLegacyRanksOnly) {
      if (!noUpdate) await syncRanksWithDb();
    } else {
      const rows = await db.loadAdminRanks();
      if (!rows) {
        messageAdmins("Error loading admin ranks from database. Loading from backup.");
        log(LogCategory.QueryDebug, "Error loading admin ranks from database. Loading from backup.");
        dbfail = true;
      } else {
        for (const row of rows) {
          // this rank was already loaded from the settings
          if (adminRanks.some((R) => R.name === row.rank)) continue;
          adminRanks.push(new AdminRankDatum(row.rank, Number(row.flags), Number(row.exclude_flags), Number(row.can_edit_flags)));
        }
      }
    }
  }
  return dbfail;
}

/** sync_ranks_with_db(): the protected ranks written to admin_ranks */
async function syncRanksWithDb() {
  await db.syncAdminRanks(protectedRanks.map((R) => ({ rank: R.name, flags: R.includeRights, excludeFlags: R.excludeRights, canEditFlags: R.canEditRights })));
}

/** load_admins(): every datum dropped, the settings' admins made first, then the db's unless the legacy system is on */
export async function loadAdmins(noUpdate = false) {
  let dbfail = false;
  if (!settings.admins.legacySystem && !db.pool) {
    messageAdmins("Failed to connect to database while loading admins. Loading from backup.");
    log(LogCategory.QueryDebug, "Failed to connect to database while loading admins. Loading from backup.");
    dbfail = true;
  }
  adminDatums.clear();
  for (const C of world.clients()) {
    C.rank = null;
    C.holdRank = null;
  }
  protectedAdmins.clear();
  deadmins.clear();
  dbfail = await loadAdminRanks(dbfail, noUpdate);
  const rankNames = new Map(adminRanks.map((R) => [R.name, R]));
  // the settings' admins are always made admins before sql loading is attempted
  for (const [key, rank] of Object.entries(settings.admins.users)) {
    const R = rankNames.get(rank);
    if (R) new AdminDatum(R, key, false, true);
  }
  if (!settings.admins.legacySystem || dbfail) {
    const rows = await db.loadAdmins();
    if (!rows) {
      messageAdmins("Error loading admins from database. Loading from backup.");
      log(LogCategory.QueryDebug, "Error loading admins from database. Loading from backup.");
    } else {
      for (const row of rows) {
        const adminUserkey = row.userkey.toLowerCase().replace(/[^a-z0-9@]/g, "");
        let skip = false;
        if (!rankNames.has(row.rank)) {
          messageAdmins(`${adminUserkey} loaded with invalid admin rank ${row.rank}.`);
          skip = true;
        }
        if (adminDatums.has(adminUserkey) || deadmins.has(adminUserkey)) skip = true;
        if (!skip) new AdminDatum(rankNames.get(row.rank)!, adminUserkey);
      }
    }
  }
  return dbfail;
}

/** GenerateToken(): a random token, of 128 bits rather than the original's 32 decimal digits */
function generateToken(): string {
  return randomBytes(16).toString("hex");
}
/** GLOB.href_token: the token of the links written for every admin at once */
const globalHrefToken = generateToken();

/** RawHrefToken(): the token of an admin link, this admin's own when the link is written for them alone */
export function rawHrefToken(p?: Player | null): string {
  if (p) for (const D of adminDatums.values()) if (D.owners.has(p)) return D.hrefToken;
  return globalHrefToken;
}
/** HrefToken(): an admin link's params with the token added */
export function hrefToken<T extends Record<string, unknown>>(args: T, p?: Player | null): T & { admin_token: string } {
  return { ...args, admin_token: rawHrefToken(p) };
}
/** HrefTokenFormField() */
export function hrefTokenFormField(p?: Player | null): string {
  return `<input type='hidden' name='admin_token' value='${rawHrefToken(p)}'>`;
}

/**
 * CheckAdminHref(): an admin link's action is taken only with the token the server put in it, so that markup a
 * player got into an admin's chat or a window can't be clicked into an admin action
 */
export function checkAdminHref(p: Player, params: Record<string, unknown>): boolean {
  const auth = params.admin_token;
  if (auth && (auth === rawHrefToken(p) || auth === globalHrefToken)) return true;
  const msg = !auth ? "no" : "a bad";
  messageAdmins(`${p.key} clicked an href with ${msg} authorization key!`);
  log(LogCategory.AdminPrivate, `${p.key} clicked an href with ${msg} authorization key! ${JSON.stringify(params)}`);
  return false;
}
