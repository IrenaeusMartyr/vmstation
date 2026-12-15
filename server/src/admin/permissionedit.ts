// permissionedit.dm: the Permissions Panel with its log and management tabs, adding and removing admins, their ranks and the
// ranks' flags, permanently in the db or temporarily for the round, forced deadmins and readmins, and syncing lastadminrank
import type { Player } from "../net/player";
import { escapeHtml as e } from "../engine/atom";
import { world } from "../engine/world";
import { settings } from "../config";
import { log, LogCategory } from "../log";
import { db } from "../database/db";
import { prompts } from "../game/input";
import { addVerb } from "../game/verbs";
import { messageAdminsHtml } from "../game/announce";
import { SSticker } from "../game/ticker";
import { keyNameOf } from "./ahelp";
import { holderTopicHandlers } from "./topic";
import { holderHref } from "./player_panel";
import { AdminDatum, adminDatums, deadmins, protectedAdmins, holderOf } from "./holder";
import { ADMIN_FLAGS, AdminRankDatum, adminRanks, customRanks, protectedRanks, rights2text, R_DBRANKS, R_PERMISSIONS } from "./rights";

/** editrights' task */
enum EditRightsTask {
  Add = "add",
  Remove = "remove",
  Rank = "rank",
  Permissions = "permissions",
  Activate = "activate",
  Deactivate = "deactivate",
  Sync = "sync",
}
/** edit_admin_permissions()'s tabs */
enum PermissionsTab {
  Permissions = 0,
  Log = 1,
  Management = 2,
}

const A = (args: Record<string, unknown>, text: string, cls = "") => `<a${cls ? ` class='${cls}'` : ""} ${holderHref(args)}>${text}</a>`;
const kn = (p: Player) => keyNameOf(p, false);
const kna = (p: Player) => keyNameOf(p, true);
/** userkey() */
const userkey = (key: string | null | undefined) => String(key ?? "").toLowerCase().replace(/[^a-z0-9@]/g, "");
/** html/panels.css. The search box sticks to the top of the window's scrolling body, which is where a fixed one was in a browser window of its own */
const PANELS_CSS = `body {padding:0px;margin:0px;}
#top {position:sticky;top:0;z-index:1;margin:5px 10%;text-align:center;color:#000;background-color:#fff;border:2px solid #ccc;}
#main {position:relative;top:10px;left:3%;width:96%;text-align:center;z-index:0;}
#searchable {table-layout:fixed;width:100%;text-align:center;}
#searchable a {white-space:normal;}
tr.norm {background-color:#f4f4f4;}
tr.title {background-color:#ccc;}
tr.alt {background-color:#e7e7e7;}
.small {font-size:80%;}
a {text-decoration:none;}
a:hover {color:#d3d;}`;
const HR = (h: number) => `<hr style='background:#000000; border:0; height:${h}px'>`;

/** The admin_log rows permission changes write. As written, 'text' + :target is a numeric sum in MySQL, so these logs read 0 */
function adminLogEntry(p: Player, operation: string, target: string, logText: string) {
  return db.writeAdminLog({ roundId: SSticker.roundId, adminuserkey: p.userkey, adminip: p.ip, operation, target, log: logText });
}

/** edit_admin_permissions(): the admins with their ranks and flags, the log, or the management of the db's admins and ranks */
export async function editAdminPermissions(p: Player, action: PermissionsTab = PermissionsTab.Permissions, target: string | null = null, operation: string | null = null, page: unknown = 0) {
  if (!p.checkRights(R_PERMISSIONS)) return;
  const output = [`<style>${PANELS_CSS}</style>${A({ editrightsbrowser: 1 }, "[Permissions]")}`];
  if (action) output.push(` | ${A({ editrightsbrowserlog: 1, editrightspage: 0 }, "[Log]")} | ${A({ editrightsbrowsermanage: 1 }, "[Management]")}${HR(3)}`);
  else output.push(`<br>${A({ editrightsbrowserlog: 1, editrightspage: 0 }, "[Log]")}<br>${A({ editrightsbrowsermanage: 1 }, "[Management]")}`);
  if (action === PermissionsTab.Log) {
    const logsPerPage = 20;
    let pagecount = 0;
    const pageNum = Number(page) || 0;
    let logcount = await db.adminLogCount(target, operation);
    if (logcount === null) return;
    if (logcount > logsPerPage) {
      output.push("<br><b>Page: </b>");
      while (logcount > 0) {
        output.push(`|${A({ editrightsbrowserlog: 1, editrightstarget: target ?? "", editrightsoperation: operation ?? "", editrightspage: pagecount }, pagecount === pageNum ? `<b>[${pagecount}]</b>` : `[${pagecount}]`)}`);
        logcount -= logsPerPage;
        pagecount++;
      }
      output.push("|");
    }
    const rows = await db.adminLogSearch(target, operation, logsPerPage * pageNum, logsPerPage);
    if (!rows) return;
    for (const row of rows) {
      output.push(`<p style='margin:0px'><b>${e(row.datetime)} | Round ID ${row.round_id} | Admin ${e(row.admin_key)} | Operation ${e(row.operation)} on ${e(row.target)}</b><br>${e(row.log)}</p>${HR(3)}`);
    }
  }
  if (action === PermissionsTab.Management) {
    output.push("<h3>Admin userkeys with invalid ranks</h3>");
    const invalid = await db.adminsWithInvalidRanks();
    if (!invalid) return;
    for (const row of invalid) {
      output.push(`${e(row.key)} has non-existent rank ${e(row.rank)} | ${A({ editrightsbrowsermanage: 1, editrightschange: row.key }, "[Change Rank]")} | ${A({ editrightsbrowsermanage: 1, editrightsremove: row.key }, "[Remove]")}`);
      output.push(HR(1));
    }
    output.push("<h3>Unused ranks</h3>");
    const unused = await db.unusedAdminRanks();
    if (!unused) return;
    for (const row of unused) {
      output.push(`Rank ${e(row.rank)} is not held by any admin | ${A({ editrightsbrowsermanage: 1, editrightsremoverank: row.rank }, "[Remove]")}
			<br>Permissions: ${rights2text(Number(row.flags), " ")}
			<br>Denied: ${rights2text(Number(row.exclude_flags), " ", "-")}
			<br>Allowed to edit: ${rights2text(Number(row.can_edit_flags), " ", "*")}
			${HR(1)}`);
    }
  } else if (!action) {
    output.push(`<div id='top'><b>Search:</b> <input type='text' id='filter' value='' style='width:70%;' data-filter='searchablerows'></div><div id='main'><table id='searchable' cellspacing='0'>
		<thead><tr class='title'>
		<th style='width:150px;'>USERKEY ${A({ editrights: EditRightsTask.Add }, "[+]", "small")}</th>
		<th style='width:125px;'>RANK</th>
		<th style='width:40%;'>PERMISSIONS</th>
		<th style='width:20%;'>DENIED</th>
		<th style='width:40%;'>ALLOWED TO EDIT</th>
		</tr></thead><tbody id='searchablerows'>
		`);
    for (const [target, D] of [...adminDatums, ...deadmins]) {
      let admUserkey = target;
      if (D.owner) admUserkey = D.owner.key;
      const key = { key: admUserkey };
      const deadminlink = D.deadmined ? ` ${A({ editrights: EditRightsTask.Activate, ...key }, "[RA]", "small")}` : ` ${A({ editrights: EditRightsTask.Deactivate, ...key }, "[DA]", "small")}`;
      output.push("<tr>");
      output.push(`<td style='text-align:center;'>${e(admUserkey)}<br>${deadminlink}${A({ editrights: EditRightsTask.Remove, ...key }, "[-]", "small")}${A({ editrights: EditRightsTask.Sync, ...key }, "[SYNC TGDB]", "small")}</td>`);
      output.push(`<td>${A({ editrights: EditRightsTask.Rank, ...key }, e(D.rank.name))}</td>`);
      output.push(`<td>${A({ editrights: EditRightsTask.Permissions, ...key }, rights2text(D.rank.includeRights, " "), "small")}</td>`);
      output.push(`<td>${A({ editrights: EditRightsTask.Permissions, ...key }, rights2text(D.rank.excludeRights, " ", "-"), "small")}</td>`);
      output.push(`<td>${A({ editrights: EditRightsTask.Permissions, ...key }, rights2text(D.rank.canEditRights, " ", "*"), "small")}</td>`);
      output.push("</tr>");
    }
    // search.js's updateSearch() is the filter box's data-filter
    output.push("</tbody></table></div>");
  }
  p.openWindow({ id: "holder:editrights", kind: "byond", title: "Permissions Panel", width: 1000, height: 650, data: { html: `<!DOCTYPE html><html>${output.join("")}</html>` } });
}

/** The key or userkey the topic names, then the datum among the admins and deadmins it belongs to */
const datumForKey = (adminUserkey: string, adminKey: string) => adminDatums.get(adminUserkey) ?? deadmins.get(adminUserkey) ?? adminDatums.get(adminKey) ?? deadmins.get(adminKey) ?? null;

/** edit_rights_topic() */
async function editRightsTopic(p: Player, hrefList: Record<string, unknown>) {
  if (!p.checkRights(R_PERMISSIONS)) {
    messageAdminsHtml(`${kna(p)} attempted to edit admin permissions without sufficient rights.`);
    log(LogCategory.Admin, `${kn(p)} attempted to edit admin permissions without sufficient rights.`);
    return;
  }
  const adminKey = String(hrefList.key ?? "");
  let adminUserkey = userkey(adminKey);
  let D = datumForKey(adminUserkey, adminKey);
  let useDb = false;
  const task = String(hrefList.editrights) as EditRightsTask;
  let legacyOnly = false;
  const skip = task === EditRightsTask.Activate || task === EditRightsTask.Deactivate || task === EditRightsTask.Sync;
  if (!settings.admins.legacySystem && settings.admins.protectLegacyAdmins && task === EditRightsTask.Rank) {
    if (protectedAdmins.has(adminUserkey) || protectedAdmins.has(adminKey)) {
      p.toChat("<span class='admin prefix'>Editing the rank of this admin is blocked by server configuration.</span>");
      return;
    }
  }
  if (!settings.admins.legacySystem && settings.admins.protectLegacyRanks && task === EditRightsTask.Permissions) {
    if (D && protectedRanks.includes(D.rank)) {
      p.toChat("<span class='admin prefix'>Editing the flags of this rank is blocked by server configuration.</span>");
      return;
    }
  }
  if (settings.admins.loadLegacyRanksOnly && (task === EditRightsTask.Add || task === EditRightsTask.Rank || task === EditRightsTask.Permissions)) {
    p.toChat("<span class='admin prefix'>Database rank loading is disabled, only temporary changes can be made to a rank's permissions and permanently creating a new rank is blocked.</span>");
    legacyOnly = true;
  }
  // check_rights(R_DBRANKS, FALSE); the database is always there (the memory store stands in when it's off)
  if (p.rights & R_DBRANKS && !skip) {
    const choice = await prompts.alert(p, "Permanent changes are saved to the database for future rounds, temporary changes will affect only the current round", "Permanent or Temporary?", ["Permanent", "Temporary", "Cancel"]);
    if (choice === "Cancel" || choice === null) return;
    useDb = choice === "Permanent";
    if (!world.clients().includes(p)) return;
  }
  if (task !== EditRightsTask.Add) {
    D = datumForKey(adminUserkey, adminKey);
    if (!D) return;
    const us = holderOf(p);
    if (task !== EditRightsTask.Sync && us && !us.checkIfGreaterRightsThanHolder(D)) {
      messageAdminsHtml(`${kna(p)} attempted to change the rank of ${e(adminKey)} without sufficient rights.`);
      log(LogCategory.Admin, `${kn(p)} attempted to change the rank of ${adminKey} without sufficient rights.`);
      return;
    }
    // the key is the datum's own (a settings name, or the online admin's key)
    adminUserkey = D.target;
  }
  switch (task) {
    case EditRightsTask.Add: {
      const added = await addAdmin(p, adminUserkey, adminKey, useDb);
      if (!added) return;
      await changeAdminRank(p, added.userkey, added.key, useDb, null, legacyOnly);
      break;
    }
    case EditRightsTask.Remove:
      await removeAdmin(p, adminUserkey, adminKey, useDb, D);
      break;
    case EditRightsTask.Rank:
      await changeAdminRank(p, adminUserkey, adminKey, useDb, D, legacyOnly);
      break;
    case EditRightsTask.Permissions:
      await changeAdminFlags(p, adminUserkey, adminKey, useDb, D!, legacyOnly);
      break;
    case EditRightsTask.Activate:
      forceReadmin(p, adminKey, D);
      break;
    case EditRightsTask.Deactivate:
      forceDeadmin(p, adminKey, D);
      break;
    case EditRightsTask.Sync:
      await syncLastadminrank(p, adminUserkey, adminKey, D);
      break;
  }
  await editAdminPermissions(p);
}

/** add_admin(): the new admin's userkey, asked for when not given, refused if already an admin; permanently a NEW ADMIN row */
async function addAdmin(p: Player, adminUserkey: string, adminKey: string, useDb: boolean): Promise<{ userkey: string; key: string } | null> {
  let out: string;
  if (adminUserkey) out = adminUserkey;
  else {
    adminKey = (await prompts.text(p, "Admin key", "New admin's key", 64)) ?? "";
    out = userkey(adminKey);
  }
  if (!out) return null;
  if (!adminUserkey && (adminDatums.has(out) || deadmins.has(out))) {
    p.toChat(`<span class='danger'>${e(adminKey)} is already an admin.</span>`);
    return null;
  }
  if (useDb) {
    // if an admin exists without a datum they won't be caught by the above
    const inDb = await db.adminRankInDb(out);
    if (inDb === null) return null;
    if (inDb !== undefined) {
      p.toChat(`<span class='danger'>${e(adminKey)} already listed in admin database. Check the Management tab if they don't appear in the list of admins.</span>`);
      return null;
    }
    if (!(await db.addAdminToDb(out))) return null;
    if (!(await adminLogEntry(p, "add admin", out, "0"))) return null;
  }
  return { userkey: out, key: adminKey };
}

/** remove_admin() */
async function removeAdmin(p: Player, adminUserkey: string, adminKey: string, useDb: boolean, D: AdminDatum | null) {
  if ((await prompts.alert(p, `Are you sure you want to remove ${adminUserkey}?`, "Confirm Removal", ["Do it", "Cancel"])) !== "Do it") return;
  adminDatums.delete(adminUserkey);
  deadmins.delete(adminUserkey);
  for (const formerOwner of D?.disassociate() ?? []) formerOwner.holdRank = null;
  const how = useDb ? "permanently" : "temporarily";
  const m1 = `${kna(p)} removed ${e(adminKey)} from the admins list ${how}`;
  const m2 = `${kn(p)} removed ${adminKey} from the admins list ${how}`;
  if (useDb) {
    if (!(await db.removeAdminFromDb(adminUserkey))) return;
    if (!(await adminLogEntry(p, "remove admin", adminUserkey, "0"))) return;
    await syncLastadminrank(p, adminUserkey, adminKey, null);
  }
  messageAdminsHtml(m1);
  log(LogCategory.Admin, m2);
}

/** force_readmin() */
function forceReadmin(p: Player, adminKey: string, D: AdminDatum | null) {
  if (!D || !D.deadmined) return;
  D.activate();
  messageAdminsHtml(`${kna(p)} forcefully readmined ${e(adminKey)}`);
  log(LogCategory.Admin, `${kn(p)} forcefully readmined ${adminKey}`);
}

/** force_deadmin(): logged first so the deadmined admin sees it */
function forceDeadmin(p: Player, adminKey: string, D: AdminDatum | null) {
  if (!D || D.deadmined) return;
  messageAdminsHtml(`${kna(p)} forcefully deadmined ${e(adminKey)}`);
  log(LogCategory.Admin, `${kn(p)} forcefully deadmined ${adminKey}`);
  D.deactivate();
}

/** change_admin_rank(): a rank the editor can give, or a new one copying the old rank's rights */
async function changeAdminRank(p: Player, adminUserkey: string, adminKey: string, useDb: boolean, D: AdminDatum | null, legacyOnly: boolean) {
  const rankNames = new Map<string, AdminRankDatum | null>();
  if (!useDb || !legacyOnly) rankNames.set("*New Rank*", null);
  const canEdit = holderOf(p)?.rank.canEditRights ?? 0;
  for (const R of adminRanks) if ((R.rights & canEdit) === R.rights) rankNames.set(R.name, R);
  let newRank = await prompts.choose(p, "New rank", [...rankNames.keys()]);
  if (newRank === "*New Rank*") newRank = await prompts.text(p, "New custom rank", "Please input a new rank", 32);
  if (!newRank) return;
  let R = rankNames.get(newRank) ?? null;
  // rank with that name doesn't exist yet - make it
  if (!R) {
    // duplicate our previous admin_rank but with a new name, or a blank new admin_rank
    R = D ? new AdminRankDatum(newRank, D.rank.rights) : new AdminRankDatum(newRank);
    adminRanks.push(R);
  }
  const how = useDb ? "permanently" : "temporarily";
  const m1 = `${kna(p)} edited the admin rank of ${e(adminKey)} to ${e(newRank)} ${how}`;
  const m2 = `${kn(p)} edited the admin rank of ${adminKey} to ${newRank} ${how}`;
  if (useDb) {
    // if a player was tempminned before having a permanent change made to their rank they won't yet be in the db
    const inDb = await db.adminRankInDb(adminUserkey);
    if (inDb === null) return;
    if (inDb === undefined) await addAdmin(p, adminUserkey, adminKey, true);
    // similarly if a temp rank is created it won't be in the db if someone is permanently changed to it
    const rankInDb = await db.adminRankRow(newRank);
    if (rankInDb === null) return;
    if (rankInDb === undefined) {
      if (!(await db.addAdminRankToDb(newRank))) return;
      if (!(await adminLogEntry(p, "add rank", newRank, "0"))) return;
    }
    if (!(await db.setAdminRankInDb(adminUserkey, newRank))) return;
    if (!(await adminLogEntry(p, "change admin rank", adminUserkey, "0"))) return;
  }
  if (D) {
    // they were previously an admin: disassociated, given the rank, and associated again if online
    const clients = D.disassociate();
    D.rank = R;
    for (const C of clients) {
      if (!D.deadmined) D.associate(C);
      else C.holdRank = R.name;
    }
  } else new AdminDatum(R, adminUserkey, true);
  messageAdminsHtml(m1);
  log(LogCategory.Admin, m2);
}

/** change_admin_flags(): the included, excluded and editable flags; permanently for every admin of the rank, or temporarily as a rank of their own */
async function changeAdminFlags(p: Player, adminUserkey: string, adminKey: string, useDb: boolean, D: AdminDatum, legacyOnly: boolean) {
  const canEdit = holderOf(p)?.rank.canEditRights ?? 0;
  const affects = useDb ? "This will affect ALL admins with this rank." : `This will affect only the current admin ${e(adminKey)}`;
  let newFlags = await prompts.bitfield(p, `Include permission flags<br>${affects}`, ADMIN_FLAGS, D.rank.includeRights, 350, 590, undefined, canEdit);
  if (newFlags === null) return;
  const newExcludeFlags = await prompts.bitfield(p, `Exclude permission flags<br>Flags enabled here will be removed from a rank.<br>Note these take precedence over included flags.<br>${affects}`, ADMIN_FLAGS, D.rank.excludeRights, 350, 670, "red", canEdit);
  if (newExcludeFlags === null) return;
  const newCanEditFlags = await prompts.bitfield(p, `Editable permission flags<br>These are the flags this rank is allowed to edit if they have access to the permissions panel.<br>They will be unable to modify admins to a rank that has a flag not included here.<br>${affects}`, ADMIN_FLAGS, D.rank.canEditRights, 350, 710, undefined, canEdit);
  if (newCanEditFlags === null) return;
  const what = useDb ? ` rank ${D.rank.name} permanently` : `${adminKey} temporarily`;
  const m1 = `${kna(p)} edited the permissions of ${e(what)}`;
  const m2 = `${kn(p)} edited the permissions of ${what}`;
  if (useDb || legacyOnly) {
    const rankName = D.rank.name;
    const old = await db.adminRankRow(rankName);
    if (old === null) return;
    if (!(await db.setAdminRankFlags(rankName, newFlags, newExcludeFlags, newCanEditFlags))) return;
    const logMessage = `Permissions of ${rankName} changed from${rights2text(old ? Number(old.flags) : null, " ")}${rights2text(old ? Number(old.exclude_flags) : null, " ", "-")}${rights2text(old ? Number(old.can_edit_flags) : null, " ", "*")} to${rights2text(newFlags, " ")}${rights2text(newExcludeFlags, " ", "-")}${rights2text(newCanEditFlags, " ", "*")}`;
    if (!(await adminLogEntry(p, "change rank flags", rankName, logMessage))) return;
    for (const R of adminRanks) {
      if (R.name !== D.rank.name) continue;
      // as written, the excluded flags come off the included ones too
      R.rights = newFlags &= ~newExcludeFlags;
      R.excludeRights = newExcludeFlags;
      R.includeRights = newFlags;
      R.canEditRights = newCanEditFlags;
    }
    for (const other of [...adminDatums.values(), ...deadmins.values()]) {
      if (other.rank.name !== D.rank.name) continue;
      for (const C of other.disassociate()) other.associate(C);
    }
  } else {
    const clients = D.disassociate();
    if (!D.rank.name.includes(`(${adminUserkey})`)) {
      // not a modified subrank: a copy of the rank for this admin alone, so the others keep theirs
      D.rank = new AdminRankDatum(`${D.rank.name}(${adminUserkey})`, newFlags, newExcludeFlags, newCanEditFlags);
      customRanks.set(D.rank.name, D.rank);
    } else {
      D.rank.rights = newFlags &= ~newExcludeFlags;
      D.rank.includeRights = newFlags;
      D.rank.excludeRights = newExcludeFlags;
      D.rank.canEditRights = newCanEditFlags;
    }
    for (const C of clients) D.associate(C);
  }
  messageAdminsHtml(m1);
  log(LogCategory.Admin, m2);
}

/** remove_rank(): a db rank no admin holds */
async function removeRank(p: Player, adminRank: string) {
  if (!adminRank) return;
  const canEdit = holderOf(p)?.rank.canEditRights ?? 0;
  for (const R of adminRanks) {
    // as written, !(R.rights & can_edit) == R.rights: only a rank with no rights at all, sharing none with the editor's, is refused
    if (R.name === adminRank && Number(!(R.rights & canEdit)) === R.rights) {
      p.toChat("<span class='admin prefix'>You don't have edit rights to all the rights this rank has, rank deletion not permitted.</span>");
      return;
    }
  }
  if (!settings.admins.legacySystem && settings.admins.protectLegacyRanks && protectedRanks.some((R) => R.name === adminRank)) {
    p.toChat("<span class='admin prefix'>Deletion of protected ranks is not permitted, it must be removed from admin_ranks.txt.</span>");
    return;
  }
  if (settings.admins.loadLegacyRanksOnly) {
    p.toChat("<span class='admin prefix'>Rank deletion not permitted while database rank loading is disabled.</span>");
    return;
  }
  const held = await db.adminRankHeld(adminRank);
  if (held === null) return;
  if (held) {
    p.toChat("<span class='danger'>Error: Rank deletion attempted while rank still used; Tell a coder, this shouldn't happen.</span>");
    return;
  }
  if ((await prompts.alert(p, `Are you sure you want to remove ${adminRank}?`, "Confirm Removal", ["Do it", "Cancel"])) !== "Do it") return;
  const m1 = `${kna(p)} removed rank ${e(adminRank)} permanently`;
  const m2 = `${kn(p)} removed rank ${adminRank} permanently`;
  if (!(await db.removeAdminRankFromDb(adminRank))) return;
  if (!(await adminLogEntry(p, "remove rank", adminRank, "0"))) return;
  messageAdminsHtml(m1);
  log(LogCategory.Admin, m2);
}

/** sync_lastadminrank(): the player table's lastadminrank set to their rank, or Player */
async function syncLastadminrank(p: Player, adminUserkey: string, adminKey: string, D: AdminDatum | null) {
  const sqlrank = D ? D.rank.name : "Player";
  if (!(await db.syncLastAdminRank(adminUserkey, sqlrank))) return;
  p.toChat(`<span class='admin'>Sync of ${e(adminKey)} successful.</span>`);
}

// topic.dm's editrights keys
holderTopicHandlers.push(async (p, href) => {
  if (href.editrightsbrowser) {
    await editAdminPermissions(p, PermissionsTab.Permissions);
    return true;
  }
  if (href.editrightsbrowserlog) {
    const target = href.editrightstarget ? String(href.editrightstarget) : null;
    const operation = href.editrightsoperation ? String(href.editrightsoperation) : null;
    await editAdminPermissions(p, PermissionsTab.Log, target, operation, href.editrightspage);
    return true;
  }
  if (href.editrightsbrowsermanage) {
    if (href.editrightschange) await changeAdminRank(p, userkey(String(href.editrightschange)), String(href.editrightschange), true, null, false);
    else if (href.editrightsremove) await removeAdmin(p, userkey(String(href.editrightsremove)), String(href.editrightsremove), true, null);
    else if (href.editrightsremoverank) await removeRank(p, String(href.editrightsremoverank));
    await editAdminPermissions(p, PermissionsTab.Management);
    return true;
  }
  if (href.editrights) {
    await editRightsTopic(p, href);
    return true;
  }
  return false;
});

addVerb({ name: "edit_admin_permissions", label: "Permissions Panel", category: "Admin", rights: R_PERMISSIONS, run: (p) => void editAdminPermissions(p) });
