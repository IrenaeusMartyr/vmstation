// admin.dm's show_player_panel(): one mob's options. Its rank, playtime, heal, related accounts, antagonist reputation,
// VV, traitor panel, borg panel, PM, messages, follow and logs, kick, ban and notes, prison and the lobby, the mutes,
// jumping, getting and sending, narrating, the language menu, the transformations and the other actions. Every link
// goes to the admin Topic().
import { escapeHtml as e } from "../engine/atom";
import { Mob } from "../engine/mob";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { db } from "../database/db";
import { keyName } from "../game/investigate";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { antagRep } from "../game/antag_rep";
import { getExpLiving } from "../game/job_exp";
import { Mute } from "../game/speech";
import { settings } from "../config";
import { Human } from "../game/mobs/human";
import { Observer } from "../game/mobs/observer";
import { LogSource } from "../game/individual_log";
import { addVerb } from "../game/verbs";
import { mobArg } from "./random_verbs";
import { hrefToken } from "./holder";

/** A link into the admin Topic() */
export const holderHref = (args: Record<string, unknown>) => `href='#' data-action='ui' data-ui='holder' data-act='topic' data-p='${e(JSON.stringify(hrefToken(args)))}'`;
const A = (args: Record<string, unknown>, text: string) => `<A ${holderHref(args)}>${text}</A>`;
/** A link into View Variables */
const vvHref = (args: Record<string, unknown>) => `href='#' data-action='ui' data-ui='vv' data-act='topic' data-p='${e(JSON.stringify(hrefToken(args)))}'`;

/** show_player_panel() */
export async function showPlayerPanel(p: Player, M: Mob | null) {
  if (!p.isAdmin()) return;
  log(LogCategory.Admin, `${p.mob ? keyName(p.mob) : p.userkey} checked the individual player panel for ${M ? keyName(M) : "null"}${p.mob instanceof Observer ? "" : " while in game"}.`);
  if (!M || M.destroyed) return p.toChat("You seem to be selecting a mob that doesn't exist anymore.");
  const ref = M.id;
  const C = M.client;
  let body = `Options panel for <b>${e(M.name)}</b>`;
  if (C) {
    body += ` played by <b>${e(C.key)}</b> `;
    body += `[${A({ editrights: C.rank ? "rank" : "add", key: C.key }, C.rank ?? "Player")}]`;
    if (settings.game.useExpTracking) body += `[${A({ getplaytimewindow: ref }, getExpLiving(C))}]`;
  }
  const newPlayer = M.isType("/mob/dead/new_player");
  if (newPlayer) body += " <B>Hasn't Entered Game</B> ";
  else body += ` [${A({ revive: ref }, "Heal")}] `;
  if (C) {
    body += `<br>[<b>First Seen:</b> ${e((await db.playerJoinDate(C.userkey)) ?? "")}]`;
    body += "<br><br><b>Show related accounts by:</b> ";
    body += `[ ${A({ showrelatedacc: "ip", client: C.userkey }, "IP")} ]`;
    const rep = antagRep.get(M.userkey ?? "") ?? 0;
    body += `<br><br>Antagonist reputation: ${rep}`;
    body += `<br>${A({ modantagrep: "add", mob: ref }, "[increase]")} `;
    body += `${A({ modantagrep: "subtract", mob: ref }, "[decrease]")} `;
    body += `${A({ modantagrep: "set", mob: ref }, "[set]")} `;
    body += A({ modantagrep: "zero", mob: ref }, "[zero]");
    body += "<br>";
  }
  body += "<br><br>[ ";
  body += `<a ${vvHref({ Vars: ref })}>VV</a> - `;
  if (M.mind) body += `${A({ traitor: ref }, "TP")} - `;
  else body += `${A({ initmind: ref }, "Init Mind")} - `;
  if (M.isType("/mob/living/silicon/robot")) body += `${A({ borgpanel: ref }, "BP")} - `;
  body += `${A({ priv_msg: M.userkey }, "PM")} - `;
  body += `${A({ subtlemessage: ref }, "SM")} - `;
  if (M instanceof Human && M.mind) body += `${A({ HeadsetMessage: ref }, "HM")} - `;
  body += `${A({ adminplayerobservefollow: ref }, "FLW")} - `;
  // Default to client logs if available
  const source = C ? LogSource.Client : LogSource.Mob;
  body += `${A({ individuallog: ref, log_src: source }, "LOGS")}] <br>`;
  body += `<b>Mob type</b> = ${M.type}<br><br>`;
  body += `${A({ boot2: ref }, "Kick")} | `;
  body += `${A({ newbankey: M.userkey, ...(C ? { newbanip: C.ip } : {}) }, "Ban")} | `;
  body += `${A({ showmessageuserkey: M.userkey }, "Notes | Messages | Watchlist")} | `;
  if (C) {
    body += `| ${A({ sendtoprison: ref }, "Prison")} | `;
    body += ` ${A({ sendbacktolobby: ref }, "Send back to Lobby")} | `;
    const muted = C.muted;
    const mute = (type: Mute, label: string) => A({ mute: M.userkey, mute_type: type }, `<font color='${muted & type ? "red" : "blue"}'>${label}</font>`);
    body += "<br><b>Mute: </b> ";
    body += `[${mute(Mute.IC, "IC")} | ${mute(Mute.OOC, "OOC")} | ${mute(Mute.Pray, "PRAY")} | ${mute(Mute.Adminhelp, "ADMINHELP")} | ${mute(Mute.Deadchat, "DEADCHAT")}]`;
    body += `(${mute(Mute.All, "toggle all")})`;
  }
  body += "<br><br>";
  body += `${A({ jumpto: ref }, "<b>Jump to</b>")} | `;
  body += `${A({ getmob: ref }, "Get")} | `;
  body += A({ sendmob: ref }, "Send To");
  body += "<br><br>";
  body += `${A({ traitor: ref }, "Traitor panel")} | `;
  body += `${A({ narrateto: ref }, "Narrate to")} | `;
  body += `${A({ subtlemessage: ref }, "Subtle message")} | `;
  body += A({ languagemenu: ref }, "Language Menu");
  if (C && !newPlayer) {
    body += "<br><br><b>Transformation:</b><br>";
    body += M instanceof Human ? "<B>Human</B> | " : `${A({ humanone: ref }, "Humanize")} | `;
    body += M.isType("/mob/living/carbon/monkey") ? "<B>Monkeyized</B> | " : `${A({ monkeyone: ref }, "Monkeyize")} | `;
    body += M.isType("/mob/living/simple_animal/pet/dog/corgi") ? "<B>Corgized</B> | " : `${A({ corgione: ref }, "Corgize")} | `;
    if (M.isType("/mob/living/silicon/ai")) body += "<B>Is an AI</B> ";
    else if (M instanceof Human) {
      body += `${A({ makeai: ref }, "Make AI")} | `;
      body += `${A({ makerobot: ref }, "Make Robot")} | `;
      body += `${A({ makealien: ref }, "Make Alien")} | `;
      body += `${A({ makeslime: ref }, "Make Slime")} | `;
      body += `${A({ makeblob: ref }, "Make Blob")} | `;
    }
    body += M.isType("/mob/living/simple_animal") ? `${A({ makeanimal: ref }, "Re-Animalize")} | ` : `${A({ makeanimal: ref }, "Animalize")} | `;
    body += "<br><br>";
    body += "<b>Rudimentary transformation:</b><font size=2><br>These transformations only create a new mob type and copy stuff over. They do not take into account MMIs and similar mob-specific things. The buttons in 'Transformations' are preferred, when possible.</font><br>";
    const sm = (kind: string, label: string) => A({ simplemake: kind, mob: ref }, label);
    body += `${sm("observer", "Observer")} | `;
    body += `[ Alien: ${sm("drone", "Drone")}, ${sm("hunter", "Hunter")}, ${sm("sentinel", "Sentinel")}, ${sm("praetorian", "Praetorian")}, ${sm("queen", "Queen")}, ${sm("larva", "Larva")} ] `;
    body += `${sm("human", "Human")} `;
    body += `[ slime: ${sm("slime", "Baby")}, ${sm("adultslime", "Adult")} ] `;
    body += `${sm("monkey", "Monkey")} | ${sm("robot", "Cyborg")} | ${sm("cat", "Cat")} | ${sm("runtime", "Runtime")} | ${sm("corgi", "Corgi")} | ${sm("ian", "Ian")} | ${sm("crab", "Crab")} | ${sm("coffee", "Coffee")} | `;
    body += `[ Construct: ${sm("constructarmored", "Juggernaut")} , ${sm("constructbuilder", "Artificer")} , ${sm("constructwraith", "Wraith")} ] `;
    body += sm("shade", "Shade");
    body += "<br>";
  }
  if (C) {
    body += "<br><br><b>Other actions:</b><br>";
    body += `${A({ forcespeech: ref }, "Forcesay")} | `;
    body += `${A({ tdome1: ref }, "Thunderdome 1")} | `;
    body += `${A({ tdome2: ref }, "Thunderdome 2")} | `;
    body += `${A({ tdomeadmin: ref }, "Thunderdome Admin")} | `;
    body += `${A({ tdomeobserve: ref }, "Thunderdome Observer")} | `;
  }
  body += "<br>";
  p.openWindow({ id: `holder:adminplayeropts-${ref}`, kind: "browse", title: `Options for ${M.userkey ?? M.name}`, width: 550, height: 515, data: { html: body } });
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Player Panel");
}

addVerb({ name: "show_player_panel", label: "Show Player Panel", category: "Admin", rights: 0, run: async (p, a) => {
  const M = await mobArg(p, a, "Show Player Panel");
  if (M) await showPlayerPanel(p, M);
} });
