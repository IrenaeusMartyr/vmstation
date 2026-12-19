// mob/log_message() (mob_helpers.dm): each mob's own log of what it did and had done to it, kept on the mob and on the
// player's details (by userkey, across rounds), and individual_logging.dm's panel that shows them.
import { escapeHtml as e, type Atom } from "../engine/atom";
import { Mob } from "../engine/mob";
import { setIndividualLogHook } from "../log";

/** LOG_ flags */
export const enum LogType {
  Attack = 1 << 0,
  Say = 1 << 1,
  Whisper = 1 << 2,
  Emote = 1 << 3,
  Dsay = 1 << 4,
  Pda = 1 << 5,
  Chat = 1 << 6,
  Comment = 1 << 7,
  Telecomms = 1 << 8,
  Ooc = 1 << 9,
  Admin = 1 << 10,
  Ownership = 1 << 11,
  Game = 1 << 12,
  AdminPrivate = 1 << 13,
  Asay = 1 << 14,
  Mecha = 1 << 15,
  Virus = 1 << 16,
  Cloning = 1 << 17,
}
/** INDIVIDUAL_ log groups */
export const INDIVIDUAL_ATTACK_LOG = LogType.Attack;
export const INDIVIDUAL_SAY_LOG = LogType.Say | LogType.Whisper | LogType.Dsay;
export const INDIVIDUAL_EMOTE_LOG = LogType.Emote;
export const INDIVIDUAL_COMMS_LOG = LogType.Pda | LogType.Chat | LogType.Comment | LogType.Telecomms;
export const INDIVIDUAL_OOC_LOG = LogType.Ooc | LogType.Admin;
export const INDIVIDUAL_SHOW_ALL_LOG = (1 << 18) - 1;
export const enum LogSource {
  Client = "Client",
  Mob = "Mob",
}

type Logging = Map<number, [string, string][]>;
/** mob.logging */
const mobLogging = new WeakMap<Mob, Logging>();
/** client.player_details.logging */
const playerLogging = new Map<string, Logging>();

const timeStamp = () => new Date().toISOString().slice(11, 19);
const keyName = (M: Mob) => (M.userkey ? `${M.userkey}/(${M.name})` : M.name);
const locName = (A: Atom) => {
  const T = A.getTurf();
  return T ? `(${T.area.name} (${T.x},${T.y},${T.z}))` : "(INVALID LOCATION)";
};

/** mob/log_message(): into the mob's log and its player's */
export function logMessage(src: Atom | null | undefined, message: string, type: LogType, color: string | null = null) {
  if (!(src instanceof Mob) || !message) return;
  let logging = mobLogging.get(src);
  if (!logging) mobLogging.set(src, (logging = new Map()));
  let own = logging.get(type);
  if (!own) logging.set(type, (own = []));
  const coloredMessage = color ? (color[0] === "#" ? `<font color=${color}>${message}</font>` : `<font color='${color}'>${message}</font>`) : message;
  const entry: [string, string] = [`${own.length + 1}[${timeStamp()}] ${keyName(src)} ${locName(src)}`, coloredMessage];
  own.push(entry);
  const C = src.client;
  if (C) {
    let pl = playerLogging.get(C.userkey);
    if (!pl) playerLogging.set(C.userkey, (pl = new Map()));
    let list = pl.get(type);
    if (!list) pl.set(type, (list = []));
    list.push(entry);
  }
}

/** log_talk(): a quoted message with its tag */
export function logTalk(src: Atom | null | undefined, message: string, type: LogType, tag: string | null = null, forcedBy: string | null = null) {
  logMessage(src, `${tag ? `(${tag}) ` : ""}"${message}"${forcedBy ? ` FORCED by ${forcedBy}` : ""}`, type);
}

// log_combat()'s user.log_message() and target.log_message()
setIndividualLogHook((user, target, message, reverse) => {
  logMessage(user as Atom, message, LogType.Attack, "red");
  if (user !== target) logMessage(target as Atom, reverse, LogType.Attack, "orange");
});

function panelLink(M: Mob, logType: number, logSrc: LogSource, label: string, selectedSrc: string, selectedType: number) {
  const slabel = selectedType === logType && selectedSrc === logSrc ? `<b>[${label}]</b>` : label;
  return `<a href='#' data-act='topic' data-p='${e(JSON.stringify({ individuallog: M.id, log_type: logType, log_src: logSrc }))}'>${slabel}</a>`;
}

/** show_individual_logging_panel() */
export function individualLoggingPanel(M: Mob, source: string = LogSource.Client, type: number = INDIVIDUAL_ATTACK_LOG): string {
  const ntype = Number(type);
  const links = (src: LogSource) =>
    [
      panelLink(M, INDIVIDUAL_ATTACK_LOG, src, "Attack Log", source, ntype),
      panelLink(M, INDIVIDUAL_SAY_LOG, src, "Say Log", source, ntype),
      panelLink(M, INDIVIDUAL_EMOTE_LOG, src, "Emote Log", source, ntype),
      panelLink(M, INDIVIDUAL_COMMS_LOG, src, "Comms Log", source, ntype),
      panelLink(M, INDIVIDUAL_OOC_LOG, src, "OOC Log", source, ntype),
      panelLink(M, INDIVIDUAL_SHOW_ALL_LOG, src, "Show All", source, ntype),
    ].join(" | ");
  let dat = "";
  if (M.client) dat += `<center><p>Client</p></center><center>${links(LogSource.Client)}</center>`;
  else dat += "<p> No client attached to mob </p>";
  dat += "<hr style='background:#000000; border:0; height:1px'>";
  dat += `<center><p>Mob</p></center><center>${links(LogSource.Mob)}</center>`;
  dat += "<hr style='background:#000000; border:0; height:1px'>";
  let logSource = mobLogging.get(M) ?? new Map();
  // if client doesn't exist just fall back to the mob log
  if (source === LogSource.Client && M.client) logSource = playerLogging.get(M.client.userkey) ?? new Map();
  for (const [logType, entries] of logSource) {
    if (!(logType & ntype)) continue;
    for (const [entry, msg] of [...entries].reverse()) dat += `<font size=2px><b>${entry}</b><br>${msg}</font><br>`;
    dat += "<hr>";
  }
  return dat;
}
