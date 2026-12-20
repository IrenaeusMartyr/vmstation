// sql_ban_system.dm and IsBanned.dm: the Banning Panel's form (key, IP and CID, the duration, server or role bans
// by department, the severity of the note it leaves), the Unbanning Panel's search with its pages, unbans and edits
// with the edit log, the ban cache each client keeps of the roles it is banned from, and the connection check that
// turns away the banned, guests and new players during the panic bunker
import { escapeHtml as e } from "../engine/atom";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { kickDiscordAccount } from "../net/room";
import { CloseCode } from "@vmstation/shared";
import { settings } from "../config";
import { log, logAddress, LogCategory } from "../log";
import { db, type BanSearch } from "../database/db";
import { prompts } from "../game/input";
import { addVerb } from "../game/verbs";
import { messageAdminsHtml } from "../game/announce";
import { keyName } from "../game/investigate";
import { SSticker } from "../game/ticker";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { displayTimeText } from "../game/util";
import { COMMAND_POSITIONS, SECURITY_POSITIONS, ENGINEERING_POSITIONS, MEDICAL_POSITIONS, SCIENCE_POSITIONS, SUPPLY_POSITIONS, NONHUMAN_POSITIONS, CIVILIAN_POSITIONS } from "../game/jobs";
import { SpecialRole } from "../game/antag/roles";
import { MessageType, NoteSeverity } from "../database/db";
import { createMessage } from "./messages";
import { adminTicketLog } from "./ahelp";
import { holderTopicHandlers } from "./topic";
import { applyCluwneBan, honkAtEverybody } from "./cluwne_ban";
import { holderHref } from "./player_panel";
import { datumFor, hrefTokenFormField } from "./holder";
import { R_BAN, R_PERMISSIONS, R_EVERYTHING } from "./rights";

/** What stands in a role's place for a cluwne ban: they can play, as a cluwne */
const CLUWNE = "Cluwne";
const MAX_ADMINBANS_PER_ADMIN = 1;
const MAX_ADMINBANS_PER_HEADMIN = 3;
const INTERVALS = ["SECOND", "MINUTE", "HOUR", "DAY", "WEEK", "MONTH", "YEAR"] as const;
type Interval = (typeof INTERVALS)[number];
const INTERVAL_MINUTES: Record<Interval, number> = { SECOND: 1 / 60, MINUTE: 1, HOUR: 60, DAY: 1440, WEEK: 10080, MONTH: 43200, YEAR: 525600 };

const userkeyOf = (key: string | null | undefined) => (key ?? "").toLowerCase().replace(/[^a-z0-9@]/g, "");
const usrKey = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);
const adminLogPrivate = (text: string) => log(LogCategory.AdminPrivate ?? LogCategory.Admin, text);
const sqlTime = (t: number) => new Date(t).toISOString().slice(0, 19).replace("T", " ");
const A = (args: Record<string, unknown>, text: string) => `<a ${holderHref(args)}>${text}</a>`;

/** rank.can_edit_rights: the flags an admin may hand out, which only those with +PERMISSIONS have */
const canEditRights = (p: Player) => (p.rights & R_PERMISSIONS ? p.rights : 0);
const isAdminUserkey = (userkey: string) => !!datumFor(userkey) || [...world.players].some((c) => c.userkey === userkey && (c.rank || c.holdRank));

/** build_ban_cache(): the roles a client is banned from, the admin-exempt ones skipped for admins */
export async function buildBanCache(C: Player) {
  const isAdmin = !!(C.rank || C.holdRank);
  C.banCache = new Set();
  C.roleBans.clear();
  for (const b of await db.banCacheRows(C.userkey, C.discordId)) {
    if (isAdmin && !b.appliesToAdmins) continue;
    const role = b.role ?? (b.kind === "server" ? "Server" : null);
    if (!role) continue;
    C.banCache.add(role);
    if (b.kind !== "cluwne" && role !== "Server") C.roleBans.set(role, { until: b.expires, reason: b.reason });
  }
}

/** is_banned_from(): banned from any of the roles */
export async function isBannedFrom(playerUserkey: string, roles: string | string[]): Promise<boolean> {
  if (!playerUserkey) return false;
  const list = Array.isArray(roles) ? roles : [roles];
  const C = [...world.players].find((c) => c.userkey === playerUserkey);
  if (C) {
    if (!C.banCache) await buildBanCache(C);
    return list.some((R) => C.banCache!.has(R));
  }
  const mustApplyToAdmins = isAdminUserkey(playerUserkey);
  return (await db.banCacheRows(playerUserkey)).some((b) => list.includes(b.role ?? "") && (!mustApplyToAdmins || !!b.appliesToAdmins));
}

/** What a ban keeps somebody from, as messages put it */
const bannedFromText = (roles: string[]) => (roles[0] === "Server" ? "the server" : roles[0] === CLUWNE ? "being anything but a cluwne" : ` Roles: ${roles.join(", ")}`);

/** ban_target_string() */
function banTargetString(playerKey: string | null, playerIp: string | null, playerCid: string | null): string {
  const out: string[] = [];
  if (playerKey) out.push(playerKey);
  else {
    out.push(playerIp || "NULL");
    out.push(playerCid || "NULL");
  }
  return out.join("/");
}

// ---- the panels ----

const ADMIN_PANELS_CSS = `.inputlabel { position: relative; padding-left: 26px; cursor: pointer; display: inline-block; margin: 2px; }
.inputlabel input { position: absolute; z-index: -1; opacity: 0; }
.inputbox { position: absolute; top: 2px; left: 0; height: 16px; width: 16px; background: #e6e6e6; }
.inputlabel input:checked ~ .inputbox { background: #2aa1c0; }
.inputlabel input:disabled ~ .inputbox { pointer-events: none; background: #e6e6e6; opacity: 0.6; }
.banned { background-color: #ff5555; }
.row { width: 100%; }
.column { display: inline-block; vertical-align: top; }
.left { width: 360px; }
.hidden { display: none; }`;
const BAN_PANEL_CSS = `.middle { width: 80px; } .right { width: 150px; } .reason { resize: none; min-height: 40px; width: 340px; }
.rolegroup { padding: 3px; width: 430px; border: none; text-align: center; outline: none; display: inline-block; }
.long { width: 860px; } .content { text-align: center; }
.command { background-color: #948f02; } .security { background-color: #a30000; } .engineering { background-color: #fb5613; }
.medical { background-color: #337296; } .science { background-color: #993399; } .supply { background-color: #a8732b; }
.silicon { background-color: #ff00ff; } .abstract { background-color: #708090; } .service { background-color: #6eaa2c; }
.ghostandotherroles { background-color: #5c00e6; } .antagonistpositions { background-color: #6d3f40; }`;
const UNBAN_PANEL_CSS = `body { margin: 0; }
.searchbar { overflow: hidden; background-color: #272727; position: sticky; top: 0; width: 100%; font-weight: bold; text-align: center; line-height: 30px; z-index: 1; }
.main { padding: 16px; margin-top: 20px; text-align: center; }
.banbox { position: relative; width: 90%; display: table; flex-direction: column; border: 1px solid #161616; margin-right: auto; margin-left: auto; margin-bottom: 10px; border-radius: 3px; }
.header { width: 100%; background-color:rgba(0,0,0,0.3); } .container { display: table; width: 100%; }
.reason { display: table-cell; width: 90%; } .edit { display: table-cell; width: 10%; }
.banned { background-color:#ff5555; } .unbanned { background-color:#00b75c; }`;

const checkbox = (label: string, name: string, checked: boolean, extra = "", boxClass = "") =>
  `<label class='inputlabel checkbox'>${label}<input type='checkbox' name='${e(name)}' value='1'${checked ? " checked" : ""}${extra}><div class='inputbox${boxClass}'></div></label>`;
const radio = (label: string, name: string, value: string, checked: boolean, disabled: boolean) =>
  `<label class='inputlabel radio'>${label}<input type='radio' name='${name}' value='${value}'${checked ? " checked" : ""}${disabled ? " disabled" : ""}><div class='inputbox'></div></label>`;

interface BanPanelArgs {
  playerKey?: string | null;
  playerIp?: string | null;
  playerCid?: string | null;
  role?: string | null;
  /** null for permanent */
  duration?: number | string | null;
  appliesToAdmins?: boolean;
  reason?: string | null;
  editId?: number | null;
  page?: number | null;
  adminKey?: string | null;
}

/** ban_panel() */
export async function banPanel(p: Player, a: BanPanelArgs = {}) {
  const playerKey = a.playerKey ?? "";
  const playerIp = a.playerIp ?? "";
  const playerCid = a.playerCid ?? "";
  const duration = a.duration === undefined ? 144000 : a.duration;
  const role = a.role ?? null;
  const editId = a.editId ?? null;
  const panelHeight = editId ? 240 : 620;
  const out: string[] = [`<html><head><title>Banning Panel</title><style>${ADMIN_PANELS_CSS}\n${BAN_PANEL_CSS}</style></head><body><form method='get' action='byond://'>${hrefTokenFormField()}`];
  out.push(`<label class='inputlabel checkbox'>Key:<input type='checkbox' id='keycheck' name='keycheck' value='1'${playerKey ? " checked" : ""}><div class='inputbox'></div></label>
	<input type='text' name='keytext' size='26' value='${e(playerKey)}'>
	<label class='inputlabel checkbox'>IP:<input type='checkbox' id='ipcheck' name='ipcheck' value='1'${duration === null ? " checked" : ""}><div class='inputbox'></div></label>
	<input type='text' name='iptext' size='18' value='${e(playerIp)}'>
	<label class='inputlabel checkbox'>CID:<input type='checkbox' id='cidcheck' name='cidcheck' value='1' checked><div class='inputbox'></div></label>
	<input type='text' name='cidtext' size='14' value='${e(playerCid)}'>
	<br>
	<label class='inputlabel checkbox'>Use IP and CID from last connection of key<input type='checkbox' id='lastconn' name='lastconn' value='1' ${(duration === null && !playerIp) || !playerCid ? " checked" : ""}><div class='inputbox'></div></label>
	<label class='inputlabel checkbox'>Applies to Admins<input type='checkbox' id='applyadmins' name='applyadmins' value='1'${a.appliesToAdmins ? " checked" : ""}><div class='inputbox'></div></label>
	<input type='submit' value='Submit'>
	<br>
	<div class='row'>
		<div class='column left'>
			Duration type
			<br>
			${radio("Permanent", "radioduration", "permanent", duration === null, false)}
			<br>
			${radio("Temporary", "radioduration", "temporary", !!duration, false)}
			<input type='text' name='duration' size='7' value='${duration ?? ""}'>
			<div class="select">
				<select name='intervaltype'>
					<option value='SECOND'>Seconds</option>
					<option value='MINUTE' selected>Minutes</option>
					<option value='HOUR'>Hours</option>
					<option value='DAY'>Days</option>
					<option value='WEEK'>Weeks</option>
					<option value='MONTH'>Months</option>
					<option value='YEAR'>Years</option>
				</select>
			</div>
		</div>
		<div class='column middle'>
			Ban type
			<br>
			${radio("Server", "radioban", "server", role === "Server", !!editId)}
			<br>
			${radio("Role", "radioban", "role", role !== "Server" && role !== CLUWNE, !!editId)}
			<br>
			${radio("Cluwne", "radioban", "cluwne", role === CLUWNE, !!editId)}
		</div>
		<div class='column right'>
			Severity
			<br>
			${radio("None", "radioseverity", "none", false, !!editId)}
			${radio("Medium", "radioseverity", "medium", false, !!editId)}
			<br>
			${radio("Minor", "radioseverity", "minor", false, !!editId)}
			${radio("High", "radioseverity", "high", false, !!editId)}
		</div>
		<div class='column'>
			Reason
			<br>
			<textarea class='reason' name='reason'>${e(a.reason ?? "")}</textarea>
		</div>
	</div>`);
  if (editId) {
    out.push(`${checkbox("Mirror edits to matching bans", "mirroredit", false)}
		<input type='hidden' name='editid' value='${editId}'>
		<input type='hidden' name='oldkey' value='${e(playerKey)}'>
		<input type='hidden' name='oldip' value='${e(playerIp)}'>
		<input type='hidden' name='oldcid' value='${e(playerCid)}'>
		<input type='hidden' name='oldapplies' value='${a.appliesToAdmins ? 1 : 0}'>
		<input type='hidden' name='oldduration' value='${duration ?? ""}'>
		<input type='hidden' name='oldreason' value='${e(a.reason ?? "")}'>
		<input type='hidden' name='page' value='${a.page ?? ""}'>
		<input type='hidden' name='adminkey' value='${e(a.adminKey ?? "")}'>
		<br>
		When ticked, edits here will also affect bans created with matching userkey, IP, CID and time. Use this to edit all role bans which were made at the same time.`);
  } else {
    out.push("<input type='hidden' name='roleban_delimiter' value='1'>");
    // there's not always a client to use the bancache of so to avoid many individual queries we'll build a cache to use here
    const bannedFrom = playerKey ? await db.bannedRoles(userkeyOf(playerKey)) : [];
    const box = (job: string) => (bannedFrom.includes(job) ? " banned" : "");
    let breakCounter = 0;
    out.push("<div class='row'><div class='column'><label class='rolegroup command'><input type='checkbox' name='Command' class='hidden'>Command</label><div class='content'>");
    // all heads are listed twice; for simplicity this also includes the captain even though it doesn't do anything
    for (const job of COMMAND_POSITIONS) {
      if (breakCounter > 0 && breakCounter % 3 === 0) out.push("<br>");
      out.push(checkbox(job, job, false, ` id='${e(job)}_com' class='Command'`, box(job)));
      breakCounter++;
    }
    out.push("</div></div>");
    // standard departments all have identical handling
    const jobLists: Record<string, readonly string[]> = { Security: SECURITY_POSITIONS, Engineering: ENGINEERING_POSITIONS, Medical: MEDICAL_POSITIONS, Science: SCIENCE_POSITIONS, Supply: SUPPLY_POSITIONS };
    for (const [department, jobs] of Object.entries(jobLists)) {
      // the first element is the department head
      out.push(`<div class='column'><label class='rolegroup ${userkeyOf(department)}'><input type='checkbox' name='${department}' class='hidden'>${department}</label><div class='content'>`);
      out.push(checkbox(jobs[0], jobs[0], false, ` id='${e(jobs[0])}_dep' class='${department}'`, box(jobs[0])));
      breakCounter = 1;
      for (const job of jobs.slice(1)) {
        if (breakCounter % 3 === 0) out.push("<br>");
        out.push(checkbox(job, job, false, ` class='${department}'`, box(job)));
        breakCounter++;
      }
      out.push("</div></div>");
    }
    // departments/groups that don't have command staff
    const headless: Record<string, readonly string[]> = { Silicon: NONHUMAN_POSITIONS, Abstract: ["Appearance", "Emote", "Deadchat", "OOC"] };
    for (const [department, jobs] of Object.entries(headless)) {
      out.push(`<div class='column'><label class='rolegroup ${userkeyOf(department)}'><input type='checkbox' name='${department}' class='hidden'>${department}</label><div class='content'>`);
      breakCounter = 0;
      for (const job of jobs) {
        if (breakCounter > 0 && breakCounter % 3 === 0) out.push("<br>");
        out.push(checkbox(job, job, false, ` class='${department}'`, box(job)));
        breakCounter++;
      }
      out.push("</div></div>");
    }
    const R = SpecialRole;
    const longLists: Record<string, readonly string[]> = {
      Service: CIVILIAN_POSITIONS,
      "Ghost and Other Roles": [R.Brainwashed, R.Deathsquad, R.Drone, R.Lavaland, R.MindTransfer, R.Posibrain, R.Sentience],
      // ROLE_REV_HEAD is excluded from this because rev jobbans are handled by ROLE_REV
      "Antagonist Positions": [R.Abductor, R.Alien, R.Blob, R.Brother, R.Changeling, R.Cultist, R.Devil, R.InternalAffairs, R.Malf, R.Monkey, R.Ninja, R.Operative, R.Overthrow, R.Rev, R.Revenant, R.RevHead, R.ServantOfRatvar, R.Syndicate, R.Traitor, R.Wizard, R.Hive],
    };
    for (const [department, jobs] of Object.entries(longLists)) {
      out.push(`<div class='column'><label class='rolegroup long ${userkeyOf(department)}'><input type='checkbox' name='${department}' class='hidden'>${department}</label><div class='content'>`);
      breakCounter = 0;
      for (const job of jobs) {
        if (breakCounter > 0 && breakCounter % 10 === 0) out.push("<br>");
        out.push(checkbox(job, job, false, ` class='${userkeyOf(department)}'`, box(job)));
        breakCounter++;
      }
      out.push("</div></div>");
    }
    out.push("</div>");
  }
  out.push("</form></body></html>");
  p.openWindow({ id: "holder:banpanel", kind: "byond", title: "Banning Panel", width: 910, height: panelHeight, data: { html: out.join("") } });
}

/** The role checkboxes' hidden department toggles */
const ROLE_GROUP_NAMES = ["Command", "Security", "Engineering", "Medical", "Science", "Supply", "Silicon", "Abstract", "Service", "Ghost and Other Roles", "Antagonist Positions"];
/** The form's own fields, everything else after roleban_delimiter being a role to ban */
const BAN_FORM_FIELDS = new Set(["keycheck", "keytext", "ipcheck", "iptext", "cidcheck", "cidtext", "lastconn", "applyadmins", "radioduration", "duration", "intervaltype", "radioban", "radioseverity", "reason", "roleban_delimiter", "src", "admin_token"]);

/** ban_parse_href() */
export async function banParseHref(p: Player, href: Record<string, unknown>) {
  if (!p.checkRights(R_BAN)) return;
  const str = (k: string) => (typeof href[k] === "string" ? (href[k] as string) : "");
  const errorState: string[] = [];
  let playerKey: string | null = null;
  let ipCheck = false;
  let playerIp: string | null = null;
  let cidCheck = false;
  let playerCid: string | null = null;
  let useLastConnection = false;
  let duration: string | null = null;
  let interval = "";
  let severity = "";
  const changes: [string, string][] = [];
  const rolesToBan: string[] = [];
  if (href.keycheck) {
    playerKey = str("keytext");
    if (!playerKey) errorState.push("Key was ticked but none was provided.");
  }
  if (href.ipcheck) ipCheck = true;
  if (href.cidcheck) cidCheck = true;
  if (href.lastconn) {
    if (playerKey) useLastConnection = true;
  } else {
    if (ipCheck) {
      playerIp = str("iptext");
      if (!playerIp && !useLastConnection) errorState.push("IP was ticked but none was provided.");
    }
    if (cidCheck) {
      playerCid = str("cidtext");
      if (!playerCid && !useLastConnection) errorState.push("CID was ticked but none was provided.");
    }
  }
  if (!useLastConnection && !playerIp && !playerCid && !playerKey) errorState.push("At least a key, IP or CID must be provided.");
  if (useLastConnection && !ipCheck && !cidCheck) errorState.push("Use last connection was ticked, but neither IP nor CID was.");
  const appliesToAdmins = !!href.applyadmins;
  switch (href.radioduration) {
    case "permanent":
      duration = null;
      break;
    case "temporary":
      duration = str("duration");
      interval = str("intervaltype");
      if (!duration) errorState.push("Temporary ban was selected but no duration was provided.");
      break;
    default:
      errorState.push("No duration was selected.");
  }
  const reason = str("reason");
  if (!reason) errorState.push("No reason was provided.");
  const editId = href.editid ? Number(href.editid) : null;
  if (editId) {
    const oldKey = str("oldkey");
    const oldIp = str("oldip");
    const oldCid = str("oldcid");
    if ((playerKey ?? "") !== oldKey) changes.push(["Key", `${oldKey} to ${playerKey ?? ""}`]);
    if ((playerIp ?? "") !== oldIp) changes.push(["IP", `${oldIp} to ${playerIp ?? ""}`]);
    if ((playerCid ?? "") !== oldCid) changes.push(["CID", `${oldCid} to ${playerCid ?? ""}`]);
    const oldApplies = Number(href.oldapplies) || 0;
    if (Number(appliesToAdmins) !== oldApplies) changes.push(["Applies to admins", `${oldApplies} to ${Number(appliesToAdmins)}`]);
    if ((duration ?? "") !== str("oldduration")) changes.push(["Duration", `${str("oldduration")} MINUTE to ${duration ?? ""} ${interval}`]);
    if (reason !== str("oldreason")) changes.push(["Reason", `${e(str("oldreason"))}<br>to<br>${e(reason)}`]);
    if (!changes.length) errorState.push("No changes were detected.");
    if (errorState.length) return p.toChat(`<span class='danger'>Ban not edited because the following errors were present:\n${errorState.join("\n")}</span>`);
    return editBan(p, { banId: editId, playerKey, ipCheck, playerIp, cidCheck, playerCid, useLastConnection, appliesToAdmins, duration, interval, reason, mirrorEdit: !!href.mirroredit, oldKey, oldIp, oldCid, oldApplies: !!oldApplies, adminKey: str("adminkey"), page: Number(href.page) || 0, changes });
  }
  severity = str("radioseverity");
  if (!severity) errorState.push("No severity was selected.");
  switch (href.radioban) {
    case "server":
      rolesToBan.push("Server");
      break;
    case "cluwne":
      if (!playerKey) errorState.push("A cluwne ban needs a key.");
      rolesToBan.push(CLUWNE);
      break;
    case "role": {
      // everything after roleban_delimiter is a role to ban, the department toggles removed
      const keys = Object.keys(href).filter((k) => !ROLE_GROUP_NAMES.includes(k) && !BAN_FORM_FIELDS.has(k) && !["editid", "mirroredit"].includes(k));
      if (!keys.length) errorState.push("Role ban was selected but no roles to ban were selected.");
      else for (const k of keys) if (!rolesToBan.includes(k)) rolesToBan.push(k);
      break;
    }
    default:
      errorState.push("No ban type was selected.");
  }
  if (errorState.length) return p.toChat(`<span class='danger'>Ban not created because the following errors were present:\n${errorState.join("\n")}</span>`);
  await createBan(p, { playerKey, ipCheck, playerIp, cidCheck, playerCid, useLastConnection, appliesToAdmins, duration, interval, severity, reason, rolesToBan });
}

interface CreateBanArgs {
  playerKey: string | null;
  ipCheck: boolean;
  playerIp: string | null;
  cidCheck: boolean;
  playerCid: string | null;
  useLastConnection: boolean;
  appliesToAdmins: boolean;
  duration: string | null;
  interval: string;
  severity: string;
  reason: string;
  rolesToBan: string[];
}

/** The admin ban limit: false (and the warning) once reached */
async function underAdminBanLimit(p: Player): Promise<boolean> {
  const adminbanCount = await db.adminBanCount(p.userkey);
  let maxAdminbans = MAX_ADMINBANS_PER_ADMIN;
  // edit rights are a more effective way to check hierarchical rank since many non-headmins have R_PERMISSIONS now
  if (R_EVERYTHING && !(R_EVERYTHING & canEditRights(p))) maxAdminbans = MAX_ADMINBANS_PER_HEADMIN;
  if (adminbanCount >= maxAdminbans) {
    p.toChat(`<span class='danger'>You've already logged ${maxAdminbans} admin ban(s) or more. Do not abuse this function!</span>`);
    return false;
  }
  return true;
}

const banMessage = (by: Player, appliesToAdmins: boolean, roles: string[], reason: string, timeMessage: string, permanent: boolean) => {
  const appealUrl = settings.links.banappeals ?? "";
  return `<span class='boldannounce'>You have been ${appliesToAdmins ? "admin " : ""}banned by ${e(by.key)} from ${e(bannedFromText(roles))}.\nReason: ${e(reason)}</span><br><span class='danger'>This ban is ${permanent ? "permanent." : `temporary, it will be removed in ${timeMessage}.`} The round ID is ${SSticker.roundId}.</span><br><span class='danger'>To appeal this ban go to ${e(appealUrl)}</span>`;
};

/** qdel(client): the client is disconnected, with every other connection of its Discord account */
const disconnect = (C: Player) => kickDiscordAccount(C.discordId, "You have been banned.", CloseCode.Banned);

/** create_ban() */
async function createBan(p: Player, a: CreateBanArgs) {
  if (!p.checkRights(R_BAN) || !p.mob) return;
  let playerKey = a.playerKey;
  let playerIp = a.playerIp;
  let playerCid = a.playerCid;
  const playerUserkey = userkeyOf(playerKey);
  if (playerUserkey) {
    const last = await db.playerLastConnection(playerUserkey);
    if (last) {
      playerKey = last.key;
      if (a.useLastConnection) {
        if (a.ipCheck) playerIp = last.ip;
        if (a.cidCheck) playerCid = last.computerid;
      }
    } else {
      const q = a.useLastConnection
        ? `${playerKey}/(${playerUserkey}) has not been seen before, unable to use IP and CID from last connection. Are you sure you want to create a ban for them?`
        : `${playerKey}/(${playerUserkey}) has not been seen before, are you sure you want to create a ban for them?`;
      if ((await prompts.alert(p.mob, q, "Unknown key", ["Yes", "No", "Cancel"])) !== "Yes") return;
    }
  }
  const adminUserkey = p.userkey;
  if (a.appliesToAdmins && !(await underAdminBanLimit(p))) return;
  const duration = a.duration === null ? null : Number(a.duration);
  const interval: Interval = (INTERVALS as readonly string[]).includes(a.interval) ? (a.interval as Interval) : "MINUTE";
  // no DisplayTimeText because our duration is of variable interval type
  let timeMessage = `${duration} ${interval.toLowerCase()}`;
  if ((duration ?? 0) > 100) timeMessage += "s";
  const roles = a.rolesToBan;
  const noteReason = `Banned from ${bannedFromText(roles)} ${duration === null ? "permanently" : `for ${timeMessage}`} - ${a.reason}`;
  const clientsOnline = [...world.players];
  // deadmins aren't included since they wouldn't show up on adminwho
  const adminsOnline = clientsOnline.filter((C) => C.rank);
  const who = clientsOnline.map((C) => C.key).join(", ");
  const adminwho = adminsOnline.map((C) => C.key).join(", ");
  const kn = usrKey(p);
  const expires = duration === null ? 0 : Date.now() + duration * INTERVAL_MINUTES[interval] * 60_000;
  const cluwne = roles[0] === CLUWNE;
  const rows = roles.map((role) => ({
    kind: cluwne ? ("cluwne" as const) : role === "Server" ? ("server" as const) : ("role" as const),
    role: cluwne ? null : role,
    reason: a.reason,
    userkey: playerUserkey || null,
    ip: playerIp || null,
    computerid: playerCid || null,
    aUserkey: adminUserkey,
    aIp: p.ip || null,
    aComputerid: null,
    expires,
    roundId: SSticker.roundId,
    appliesToAdmins: a.appliesToAdmins,
    who,
    adminwho,
  }));
  if (!(await db.insertBans(rows))) return;
  const target = banTargetString(playerKey, playerIp, playerCid);
  const msg = `has created a ${duration === null ? "permanent" : `temporary ${timeMessage}`} ${a.appliesToAdmins ? "admin " : ""}${roles[0] === "Server" ? "server ban" : cluwne ? "cluwne ban" : `role ban from ${roles.length} roles`} for ${target}.`;
  const rolesListed = roles[0] === "Server" || cluwne ? [] : roles;
  adminLogPrivate(`${kn} ${msg}${rolesListed.length ? ` Roles: ${rolesListed.join(", ")}` : ""} Reason: ${a.reason}`);
  messageAdminsHtml(e(`${kn} ${msg}${rolesListed.length ? ` Roles: ${rolesListed.join("\n")}` : ""}\nReason: ${a.reason}`));
  if (playerUserkey) {
    const severity = (Object.values(NoteSeverity) as string[]).includes(a.severity) ? (a.severity as NoteSeverity) : null;
    await createMessage(p, MessageType.Note, { targetKey: playerUserkey, adminUserkey, text: noteReason, secret: false, logged: false, browse: false, expiry: "", severity });
  }
  const C = [...world.players].find((x) => x.userkey === playerUserkey) ?? null;
  adminTicketLog(playerUserkey, e(msg));
  if (cluwne) {
    honkAtEverybody();
    if (C) applyCluwneBan(C, expires, a.reason);
    return;
  }
  let isAdmin = false;
  const notify = async (target: Player) => {
    await buildBanCache(target);
    target.toChat(banMessage(p, a.appliesToAdmins, roles, a.reason, timeMessage, duration === null));
    if (target.rank || target.holdRank) isAdmin = true;
    if (roles[0] === "Server" && (!isAdmin || (isAdmin && a.appliesToAdmins))) disconnect(target);
  };
  if (C) await notify(C);
  if (roles[0] === "Server") resolveTicket(playerUserkey);
  for (const i of [...world.players]) if (i !== C && ((playerIp && i.ip === playerIp) || (playerCid && false))) await notify(i);
}

/** AH.Resolve(): the banned player's open ticket is closed */
function resolveTicket(userkey: string) {
  void import("./ahelp").then((m) => m.ticketOf(userkey)?.resolve());
}

/** unban_panel() */
export async function unbanPanel(p: Player, playerKey: string | null = null, adminKey: string | null = null, playerIp: string | null = null, playerCid: string | null = null, page = 0) {
  if (!p.checkRights(R_BAN)) return;
  const out: string[] = [`<html><head><title>Unbanning Panel</title><style>${UNBAN_PANEL_CSS}</style></head><body><div class='searchbar'>`];
  out.push(`<form method='get' action='byond://'>${hrefTokenFormField()}
	Key:<input type='text' name='searchunbankey' size='18' value='${e(playerKey ?? "")}'>
	Admin Key:<input type='text' name='searchunbanadminkey' size='18' value='${e(adminKey ?? "")}'>
	IP:<input type='text' name='searchunbanip' size='12' value='${e(playerIp ?? "")}'>
	CID:<input type='text' name='searchunbancid' size='10' value='${e(playerCid ?? "")}'>
	<input type='submit' value='Search'>
	</form>
	</div>
	<div class='main'>
	`);
  if (playerKey || adminKey || playerIp || playerCid) {
    const bansperpage = 10;
    const search: BanSearch = { userkey: userkeyOf(playerKey) || null, aUserkey: userkeyOf(adminKey) || null, ip: playerIp || null, computerid: playerCid || null };
    let bancount = await db.banSearchCount(search);
    const searchArgs = { unbankey: playerKey ?? "", unbanadminkey: adminKey ?? "", unbanip: playerIp ?? "", unbancid: playerCid ?? "" };
    if (bancount > bansperpage) {
      out.push("<b>Page: </b>");
      let pagecount = 1;
      const pagelist: string[] = [];
      while (bancount > 0) {
        pagelist.push(A({ unbanpagecount: pagecount - 1, ...searchArgs }, pagecount === page ? `<b>[${pagecount}]</b>` : `[${pagecount}]`));
        bancount -= bansperpage;
        pagecount++;
      }
      out.push(pagelist.join(" | "));
    }
    const now = Date.now();
    for (const ban of await db.banSearch(search, bansperpage * page, bansperpage)) {
      const role = ban.role ?? (ban.kind === "server" ? "Server" : CLUWNE);
      // make the href for unban here so only the search parameters are passed
      const unbanHref = A({ unbanid: ban.id, ...searchArgs, unbanrole: role, unbanpage: page }, "Unban");
      const expired = ban.expires && ban.expires < now;
      const duration = ban.expires ? Math.round((ban.expires - ban.bantime) / 60_000) : null;
      const bKey = (ban.userkey && (await db.playerKey(ban.userkey))) ?? ban.userkey;
      const aKey = (await db.playerKey(ban.aUserkey)) ?? ban.aUserkey;
      const unbanKey = ban.unbannedUserkey ? (await db.playerKey(ban.unbannedUserkey)) ?? ban.unbannedUserkey : null;
      const target = banTargetString(bKey, ban.ip, ban.computerid ?? null);
      out.push(`<div class='banbox'><div class='header ${ban.unbannedTime ? "unbanned" : "banned"}'><b>${e(target)}</b>${ban.appliesToAdmins ? " <b>ADMIN</b>" : ""} banned by <b>${e(aKey)}</b> from <b>${e(role)}</b> on <b>${sqlTime(ban.bantime)}</b> during round <b>#${ban.roundId}</b>.<br>`);
      if (!ban.expires) out.push("<b>Permanent ban</b>.");
      else out.push(`Duration of <b>${displayTimeText((duration ?? 0) * 60_000)}</b>, <b>${expired ? "expired" : "expires"}</b> on <b>${sqlTime(ban.expires)}</b>.`);
      if (ban.unbannedTime) out.push(`<br>Unbanned by <b>${e(unbanKey ?? "")}</b> on <b>${sqlTime(ban.unbannedTime)}</b> during round <b>#${ban.unbannedRoundId ?? 0}</b>.`);
      out.push(`</div><div class='container'><div class='reason'>${e(ban.reason)}</div><div class='edit'>`);
      if (!expired && !ban.unbannedTime) {
        out.push(`${A({ editbanid: ban.id, editbankey: bKey ?? "", editbanip: ban.ip ?? "", editbancid: ban.computerid ?? "", editbanrole: role, editbanduration: duration ?? "", editbanadmins: ban.appliesToAdmins ? 1 : 0, editbanreason: ban.reason, editbanpage: page, editbanadminkey: aKey }, "Edit")}<br>${unbanHref}`);
      }
      if (ban.edits) out.push(`<br>${A({ unbanlog: ban.id }, "Edit log")}`);
      out.push("</div></div></div>");
    }
    out.push("</div>");
  }
  out.push("</body></html>");
  p.openWindow({ id: "holder:unbanpanel", kind: "byond", title: "Unbanning Panel", width: 850, height: 600, data: { html: out.join("") } });
}

/** unban() */
async function unban(p: Player, banId: number, playerKey: string | null, playerIp: string | null, playerCid: string | null, role: string, page: number, adminKey: string | null) {
  if (!p.checkRights(R_BAN) || !p.mob) return;
  const target = banTargetString(playerKey, playerIp, playerCid);
  if ((await prompts.alert(p.mob, `Please confirm unban of ${target} from ${role}.`, "Unban confirmation", ["Yes", "No"])) === "No") return;
  const kn = usrKey(p);
  await db.liftBan(banId, p.userkey, p.ip || null, null, SSticker.roundId);
  adminLogPrivate(`${kn} has unbanned ${target} from ${role}.`);
  messageAdminsHtml(`${e(kn)} has unbanned ${e(target)} from ${e(role)}.`);
  const C = [...world.players].find((x) => x.userkey === userkeyOf(playerKey)) ?? null;
  if (C) {
    await buildBanCache(C);
    // They're a cluwne until this body is gone, but the next one is their own
    if (role === CLUWNE) C.cluwneUntil = 0;
    C.toChat(`<span class='boldannounce'>${e(p.key)} has removed a ban from ${e(role)} for your key.</span>`);
  }
  for (const i of [...world.players]) {
    if (i === C || !(playerIp && i.ip === playerIp)) continue;
    await buildBanCache(i);
    i.toChat(`<span class='boldannounce'>${e(p.key)} has removed a ban from ${e(role)} for your IP or CID.</span>`);
  }
  await unbanPanel(p, playerKey, adminKey, playerIp, playerCid, page);
}

interface EditBanArgs {
  banId: number;
  playerKey: string | null;
  ipCheck: boolean;
  playerIp: string | null;
  cidCheck: boolean;
  playerCid: string | null;
  useLastConnection: boolean;
  appliesToAdmins: boolean;
  duration: string | null;
  interval: string;
  reason: string;
  mirrorEdit: boolean;
  oldKey: string;
  oldIp: string;
  oldCid: string;
  oldApplies: boolean;
  adminKey: string;
  page: number;
  changes: [string, string][];
}

/** edit_ban() */
async function editBan(p: Player, a: EditBanArgs) {
  if (!p.checkRights(R_BAN) || !p.mob) return;
  let playerKey = a.playerKey;
  let playerIp = a.playerIp;
  let playerCid = a.playerCid;
  const playerUserkey = userkeyOf(playerKey);
  const bantime = (await db.banById(a.banId))?.bantime ?? 0;
  if (playerUserkey) {
    const last = await db.playerLastConnection(playerUserkey);
    if (last) {
      playerKey = last.key;
      if (a.useLastConnection) {
        if (a.ipCheck) playerIp = last.ip;
        if (a.cidCheck) playerCid = last.computerid;
      }
    } else {
      const q = a.useLastConnection
        ? `${playerKey}/(${playerUserkey}) has not been seen before, unable to use IP and CID from last connection. Are you sure you want to edit a ban for them?`
        : `${playerKey}/(${playerUserkey}) has not been seen before, are you sure you want to edit a ban for them?`;
      if ((await prompts.alert(p.mob, q, "Unknown key", ["Yes", "No", "Cancel"])) !== "Yes") return;
    }
  }
  if (a.appliesToAdmins && a.appliesToAdmins !== a.oldApplies && !(await underAdminBanLimit(p))) return;
  const interval: Interval = (INTERVALS as readonly string[]).includes(a.interval) ? (a.interval as Interval) : "MINUTE";
  const changesText = a.changes.map(([k, v]) => `${k}: ${v}`);
  const changesKeys = a.changes.map(([k]) => k);
  const changeMessage = `${e(p.key)} edited the following ${changesText.join(", ")}<hr>`;
  const duration = a.duration ? Number(a.duration) * INTERVAL_MINUTES[interval] : null;
  await db.editBans(a.banId, a.mirrorEdit ? { bantime, userkey: userkeyOf(a.oldKey) || null, ip: a.oldIp || null, computerid: a.oldCid || null } : null, {
    durationMinutes: duration,
    reason: a.reason,
    appliesToAdmins: a.appliesToAdmins,
    userkey: playerUserkey || null,
    ip: playerIp || null,
    computerid: playerCid || null,
    changeMessage,
  });
  const changesKeysText = changesKeys.join(", ");
  const kn = usrKey(p);
  // if a ban doesn't have a key it must have an ip and/or a cid to have reached this point normally
  const whose = a.oldKey ? a.oldKey : `${a.oldIp}-${a.oldCid}`;
  adminLogPrivate(`${kn} has edited the ${changesKeysText} of a ban for ${whose}.`);
  messageAdminsHtml(`${e(kn)} has edited the ${e(changesKeysText)} of a ban for ${e(whose)}.`);
  const C = [...world.players].find((x) => x.userkey === userkeyOf(a.oldKey)) ?? null;
  if (C) {
    await buildBanCache(C);
    C.toChat(`<span class='boldannounce'>${e(p.key)} has edited the ${e(changesKeysText)} of a ban for your key.</span>`);
  }
  for (const i of [...world.players]) {
    if (i === C || !(a.oldIp && i.ip === a.oldIp)) continue;
    await buildBanCache(i);
    i.toChat(`<span class='boldannounce'>${e(p.key)} has edited the ${e(changesKeysText)} of a ban for your IP or CID.</span>`);
  }
  await unbanPanel(p, playerKey, null, null, null, a.page);
}

/** ban_log() */
async function banLog(p: Player, banId: number) {
  if (!p.checkRights(R_BAN)) return;
  const ban = await db.banById(banId);
  if (!ban) return;
  p.openWindow({ id: "holder:baneditlog", kind: "browse", title: "Ban edit log", width: 400, height: 400, data: { html: ban.edits ?? "" } });
}

holderTopicHandlers.push(async (p, href) => {
  const has = (k: string) => href[k] !== undefined && href[k] !== null && href[k] !== "";
  const str = (k: string) => (typeof href[k] === "string" ? (href[k] as string) : href[k] === undefined || href[k] === null ? null : String(href[k]));
  if (has("newbankey")) {
    await banPanel(p, { playerKey: str("newbankey"), playerIp: str("newbanip"), playerCid: str("newbancid") });
    return true;
  }
  // check for ban panel, intervaltype is used as it's the only value which will always be present
  if (has("intervaltype")) {
    await banParseHref(p, href);
    return true;
  }
  if (href.searchunbankey !== undefined || href.searchunbanadminkey !== undefined || href.searchunbanip !== undefined || href.searchunbancid !== undefined) {
    if (!p.checkRights(R_BAN)) return true;
    await unbanPanel(p, str("searchunbankey"), str("searchunbanadminkey"), str("searchunbanip"), str("searchunbancid"));
    return true;
  }
  if (href.unbanpagecount !== undefined) {
    if (!p.checkRights(R_BAN)) return true;
    await unbanPanel(p, str("unbankey"), str("unbanadminkey"), str("unbanip"), str("unbancid"), Number(href.unbanpagecount) || 0);
    return true;
  }
  if (has("editbanid")) {
    if (!p.checkRights(R_BAN)) return true;
    const duration = str("editbanduration");
    await banPanel(p, { playerKey: str("editbankey"), playerIp: str("editbanip"), playerCid: str("editbancid"), role: str("editbanrole"), duration: duration ? Number(duration) : null, appliesToAdmins: !!Number(href.editbanadmins), reason: str("editbanreason"), editId: Number(href.editbanid), page: Number(href.editbanpage) || 0, adminKey: str("editbanadminkey") });
    return true;
  }
  if (has("unbanid")) {
    if (!p.checkRights(R_BAN)) return true;
    await unban(p, Number(href.unbanid), str("unbankey"), str("unbanip"), str("unbancid"), str("unbanrole") ?? "", Number(href.unbanpage) || 0, str("unbanadminkey"));
    return true;
  }
  if (has("unbanlog")) {
    await banLog(p, Number(href.unbanlog));
    return true;
  }
  return false;
});

// ---- IsBanned ----

/** IsBanned()'s messages to admins are only sent the first time a userkey is checked */
const checkeduserkeys = new Map<string, number>();

/** world/IsBanned(): the reason a connection is refused, or null to let it in */
export async function isBanned(key: string, userkey: string, address: string, isAdmin: boolean, discordId?: string): Promise<{ reason: string; desc: string } | null> {
  if (!key || !address) {
    logAddress(LogCategory.Access, `Failed Login (invalid data): ${key}`, address);
    return { reason: "invalid login data", desc: `Error: Could not check ban status, Please try again. Error message: Your computer provided invalid or blank information to the server on connection (byond username, IP, and Computer ID.) Provided information for reference: Username:'${key}' IP:'${address}' Computer ID:''. (If you continue to get this error, please restart byond or contact byond support.)` };
  }
  const C = [...world.players].find((x) => x.userkey === userkey && x.connected);
  // don't recheck connected clients
  if (C && address === C.ip) return null;
  const count = checkeduserkeys.get(userkey) ?? 0;
  checkeduserkeys.set(userkey, count + 1);
  const message = !count;
  const { whitelist } = settings.auth;
  if (!C && whitelist.length && !whitelist.includes(userkey) && !(discordId && whitelist.includes(discordId))) {
    if (!isAdmin) {
      log(LogCategory.Access, `Failed Login: ${key} - Not on whitelist`);
      return { reason: "whitelist", desc: "\nReason: You are not on the white list for this server" };
    }
    const msg = `The admin ${key} has been allowed to bypass the whitelist`;
    log(LogCategory.Admin, msg);
    if (message) messageAdminsHtml(`<span class='adminnotice'>${e(msg)}</span>`);
  }
  // Guest Checking
  if (!C && isGuestKey(key)) {
    if (settings.game.guestBan) {
      log(LogCategory.Access, `Failed Login: ${key} - Guests not allowed`);
      return { reason: "guest", desc: "\nReason: Guests not allowed. Please sign in with a byond account." };
    }
    if (settings.game.panicBunker && db.enabled) {
      log(LogCategory.Access, `Failed Login: ${key} - Guests not allowed during panic bunker`);
      return { reason: "guest", desc: "\nReason: Sorry but the server is currently not accepting connections from never before seen players or guests. If you have played on this server with a byond account before, please log in to the byond account you have played from." };
    }
  }
  for (const i of await db.bansMatching(userkey, address, null, "Server", discordId)) {
    if (isAdmin) {
      if (i.appliesToAdmins) {
        const msg = `Admin ${key} is admin banned, and has been disallowed access.`;
        log(LogCategory.Admin, msg);
        if (message) messageAdminsHtml(e(msg));
      } else {
        const msg = `Admin ${key} has been allowed to bypass a matching non-admin ban on ${i.userkey ?? ""} ${i.ip ?? ""}-${i.computerid ?? ""}.`;
        log(LogCategory.Admin, msg);
        if (message) messageAdminsHtml(e(msg));
        continue;
      }
    }
    let expires = "This is a permanent ban.";
    if (i.expires) expires = ` The ban is for ${displayTimeText(Math.round((i.expires - i.bantime) / 60_000) * 60_000)} and expires on ${sqlTime(i.expires)} (server time).`;
    const bKey = (i.userkey && (await db.playerKey(i.userkey))) ?? i.userkey ?? "";
    const aKey = (await db.playerKey(i.aUserkey)) ?? i.aUserkey;
    const desc = `You, or another user of this computer or connection (${bKey}) is banned from playing here.
				The ban reason is: ${i.reason}
				This ban (BanID #${i.id}) was applied by ${aKey} on ${sqlTime(i.bantime)} during round ID ${i.roundId}.
				${expires}`;
    logAddress(LogCategory.Access, `Failed Login: ${key} - Banned (#${i.id})`, address);
    return { reason: "Banned", desc };
  }
  return null;
}

/** IsGuestKey(): BYOND's guest keys */
const isGuestKey = (key: string) => /^Guest-\d+$/.test(key);

/** client/New()'s panic bunker: a never before seen key is turned away */
export async function panicBunkerRefuses(p: { key: string; userkey: string }, isAdmin: boolean): Promise<string | null> {
  if (!settings.game.panicBunker || isAdmin || !db.enabled) return null;
  if (await db.playerSeen(p.userkey)) return null;
  log(LogCategory.Access, `Failed Login: ${p.key} - New account attempting to connect during panic bunker`);
  messageAdminsHtml(`<span class='adminnotice'>Failed Login: ${e(p.key)} - New account attempting to connect during panic bunker</span>`);
  return settings.game.panicBunkerMessage;
}

addVerb({ name: "ban_panel", label: "Banning Panel", category: "Admin", rights: R_BAN, run: async (p) => { await banPanel(p); SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Banning Panel"); } });
addVerb({ name: "unban_panel", label: "Unbanning Panel", category: "Admin", rights: R_BAN, run: async (p) => { await unbanPanel(p); SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Unbanning Panel"); } });

/** banpanel links from the player panel and elsewhere: the panel for a key */
export const banPanelFor = (p: Player, key: string, role: string | null = null) => banPanel(p, { playerKey: key, role });
void isAdminUserkey;
