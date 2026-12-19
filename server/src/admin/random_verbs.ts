// verbs/randomverbs.dm: the Special Verbs, Admin and Fun tab verbs. Messages to players (subtle, headset, narrates),
// godmode, mute, rejuvenate, gib, explosions and EM pulses, command reports, the shuttle, the security level,
// nukes, weather, mass zombie infection and cure, polymorph all, custom AI laws, the tip of the round, respawning a
// ghost as a xeno, a monkey or a new character, and forcing random names and appearances before the round.
import { createHash } from "node:crypto";
import { dataCore, findRecord, type DataRecord } from "../game/datacore";
import { hardsetDna } from "../game/genetics/dna";
import { escapeHtml as e } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { world } from "../engine/world";
import { Mob } from "../engine/mob";
import { LIGHTING_PLANE_ALPHA_INVISIBLE, LIGHTING_PLANE_ALPHA_VISIBLE } from "../game/medical/internal_organs/eyes";
import { Item } from "../engine/item";
import { Trait } from "../engine/traits";
import type { Player } from "../net/player";
import { playersByUserkey } from "../net/room";
import { log, LogCategory } from "../log";
import { settings } from "../config";
import { prompts } from "../game/input";
import { addVerb, adminContextItems } from "../game/verbs";
import { messageAdmins, priorityAnnounce, setSecurityLevel, SEC_LEVELS, type SecLevel } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { Living } from "../game/mobs/living";
import { Human } from "../game/mobs/human";
import { Observer } from "../game/mobs/observer";
import { explosion, empulse } from "../game/explosion";
import { printCommandReport } from "../game/machinery/comms";
import { changeCommandName, commandName } from "../game/station_name";
import { SSshuttle, ShuttleMode } from "../game/shuttle/emergency";
import { SSticker } from "../game/ticker";
import { SSweather } from "../game/weather";
import { subtypesOf } from "../engine/typetree";
import { zombieInfect } from "../game/mobs/zombies";
import { ZombieInfection } from "../game/mobs/zombies";
import { wabbajack } from "../game/combat/magic";
import { ionStorm, ADD_LAW_ONLY, ION_ANNOUNCE, ION_SILENT } from "../game/events/ion_storm";
import { Nuke } from "../game/antag/nukeops";
import { Mute, MUTE_NAMES, autoMute } from "../game/speech";
import { Stat } from "../engine/mob";
import { toUserkey } from "../auth/session";
import { defaultPreferences } from "../net/player";
import { copyPrefsTo, randomCharacter } from "../game/preferences";
import { equipRank, JOBS, landmarks, sendToLateJoin } from "../game/jobs";
import { registerUI } from "../game/ui";
import { antagRep } from "../game/antag_rep";
import { gameOptions } from "../game/gamemodes/game_options";
import { DB_FLAG_EXEMPT, getExpLiving, getExpReport, setDbPlayerFlags, updateFlagDb } from "../game/job_exp";
import { GOAL_TYPES, StationGoal, stationGoals } from "../game/station_goals/goals";
import { mindInitialize } from "../game/mind";
import { setComboDataHuds } from "../game/huds";
import { allAntagHuds, hasAntagHud } from "../game/antag/antag_hud";
import { SpecialRole } from "../game/antag/roles";
import { Traitor } from "../game/antag/traitor";
import { Wizard, wizardStart } from "../game/antag/wizard";
import { NukeOp, nukeopStart } from "../game/antag/nukeops";
import { Ninja } from "../game/antag/ninja";
import { makeJobSilicon } from "../game/mobs/silicon";
import { Silicon } from "../game/mobs/silicon";
import { pick } from "../game/util";
import { adminTicketLog } from "./ahelp";
import { R_ADMIN, R_FUN, R_DEBUG } from "./rights";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { checkAdminHref, hrefToken } from "./holder";

/** RADIO_CHANNEL_CENTCOM and RADIO_CHANNEL_SYNDICATE, who a headset message can come from */
export const enum HeadsetSender {
  CentCom = "CentCom",
  Syndicate = "Syndicate",
}

const adminLog = (text: string) => log(LogCategory.Admin, text);
const usr = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);
/** ADMIN_LOOKUPFLW(M) without the links: the mob's key name */
const lookup = (M: Mob) => keyName(M);

/** input() as anything in GLOB.mob_list: pick a mob by name */
export async function pickMob<T extends Mob = Mob>(p: Player, title: string, filter?: (m: Mob) => m is T): Promise<T | null> {
  if (!p.mob) return null;
  const mobs = [...world.mobs].filter((m): m is T => !m.destroyed && (!filter || filter(m))).sort((a, b) => a.name.localeCompare(b.name));
  const labels = mobs.map((m) => `${m.name}${m.userkey ? ` (${m.userkey})` : ""} [${m.id}]`);
  const choice = await prompts.choose(p.mob, title, labels);
  return choice === null ? null : (mobs[labels.indexOf(choice)] ?? null);
}

/** The verb's target: what was right clicked, or a pick from the mob list */
export async function mobArg<T extends Mob = Mob>(p: Player, args: Record<string, unknown>, title: string, filter?: (m: Mob) => m is T): Promise<T | null> {
  if (args.id !== undefined) {
    const a = world.get(Number(args.id));
    if (a instanceof Mob && (!filter || filter(a))) return a as T;
    return null;
  }
  return pickMob(p, title, filter);
}

/** An atom right clicked, or the admin's own turf */
export function atomArg(p: Player, args: Record<string, unknown>): Atom | null {
  if (args.id !== undefined) return world.get(Number(args.id)) ?? null;
  return p.mob?.getTurf() ?? null;
}

export const yes = async (p: Player, question: string, title: string, buttons = ["Yes", "No"]) => (p.mob ? prompts.alert(p.mob, question, title, buttons) : null);

/** cmd_admin_drop_everything() */
async function dropEverything(p: Player, M: Mob) {
  if (!p.checkRights(R_ADMIN)) return;
  if ((await yes(p, `Make ${M.name} drop everything?`, "Message")) !== "Yes") return;
  for (const W of [...M.contents]) {
    if (!(W instanceof Item)) continue;
    M.unequip(W, true);
    if (!W.destroyed) {
      const T = M.getTurf();
      if (T) W.forceMove(T);
      else W.qdel();
    }
  }
  M.updateIcon();
  adminLog(`${usr(p)} made ${keyName(M)} drop everything!`);
  const msg = `${usr(p)} made ${lookup(M)} drop everything!`;
  messageAdmins(msg);
  if (M.userkey) adminTicketLog(M.userkey, msg);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Drop Everything");
}

/** cmd_admin_subtle_message(): a voice in their head */
async function subtleMessage(p: Player, M: Mob) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  messageAdmins(`${usr(p)} has started answering ${lookup(M)}'s prayer.`);
  const msg = await prompts.text(p.mob, `Subtle PM to ${M.userkey ?? M.name}`, "Message:", 1024);
  if (!msg) {
    messageAdmins(`${usr(p)} decided not to answer ${lookup(M)}'s prayer`);
    return;
  }
  M.toChat(`<i>You hear a voice in your head... <b>${e(msg)}</i></b>`);
  adminLog(`SubtlePM: ${usr(p)} -> ${keyName(M)} : ${msg}`);
  const line = `SubtleMessage: ${usr(p)} -> ${keyName(M)} : ${msg}`;
  messageAdmins(line);
  if (M.userkey) adminTicketLog(M.userkey, line);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Subtle Message");
}

/** admin_headset_message(): a reply over their headset from CentCom or the Syndicate */
export async function adminHeadsetMessage(p: Player, M: Mob, sender: HeadsetSender | null = null) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  if (!(M instanceof Human)) {
    p.toChat("This can only be used on instances of type /mob/living/carbon/human");
    return;
  }
  if (!M.slots.ears?.isType("/obj/item/radio/headset")) {
    p.toChat("The person you are trying to contact is not wearing a headset.");
    return;
  }
  if (!sender) {
    const choice = await prompts.choose(p.mob, "Who is the message from?", [HeadsetSender.CentCom, HeadsetSender.Syndicate]);
    if (!choice) return;
    sender = choice as HeadsetSender;
  }
  messageAdmins(`${usr(p)} has started answering ${keyName(M)}'s ${sender} request.`);
  const input = await prompts.text(p.mob, `Outgoing message from ${sender}`, `Please enter a message to reply to ${keyName(M)} via their headset.`, 1024);
  if (!input) {
    messageAdmins(`${usr(p)} decided not to answer ${keyName(M)}'s ${sender} request.`);
    return;
  }
  adminLog(`${usr(p)} reply to ${keyName(M)}: ${input}`);
  messageAdmins(`${usr(p)} replied to ${keyName(M)}'s ${sender} message with: "${input}"`);
  const syndicate = sender === HeadsetSender.Syndicate;
  M.toChat(`You hear something crackle in your ears for a moment before a voice speaks.  "Please stand by for a message from ${syndicate ? "your benefactor" : "Central Command"}.  Message as follows${syndicate ? ", agent." : ":"} <span class='bold'>${e(input)}.</span> Message ends."`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Headset Message");
}

/** cmd_admin_world_narrate() */
async function worldNarrate(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const msg = await prompts.text(p.mob, "Enter the text you wish to appear to everyone:", "Message:", 2048);
  if (!msg) return;
  for (const c of world.players) c.toChat(msg);
  adminLog(`GlobalNarrate: ${usr(p)} : ${msg}`);
  messageAdmins(`${usr(p)} Sent a global narrate`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Global Narrate");
}

/** cmd_admin_direct_narrate() */
async function directNarrate(p: Player, target: Mob | null) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const M = target ?? (await pickMob(p, "Direct narrate to whom?", (m): m is Mob => !!m.client));
  if (!M) return;
  const msg = await prompts.text(p.mob, "Enter the text you wish to appear to your target:", "Message:", 2048);
  if (!msg) return;
  M.toChat(msg);
  adminLog(`DirectNarrate: ${usr(p)} to (${M.name}/${M.userkey}): ${msg}`);
  const line = `DirectNarrate: ${usr(p)} to (${M.name}/${M.userkey}): ${msg}`;
  messageAdmins(line);
  if (M.userkey) adminTicketLog(M.userkey, line);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Direct Narrate");
}

/** cmd_admin_local_narrate(): everyone in view of the atom */
async function localNarrate(p: Player, A: Atom | null) {
  if (!p.checkRights(R_ADMIN) || !A || !p.mob) return;
  const range = await prompts.num(p.mob, "Narrate to mobs within how many tiles:", "Range:");
  if (!range) return;
  const msg = await prompts.text(p.mob, "Enter the text you wish to appear to everyone within view:", "Message:", 2048);
  if (!msg) return;
  for (const M of world.mobsInView(A, range)) M.toChat(msg);
  adminLog(`LocalNarrate: ${usr(p)} at ${areaCoord(A)}: ${msg}`);
  messageAdmins(`LocalNarrate: ${usr(p)} at ${areaCoord(A)}: ${msg}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Local Narrate");
}

/** cmd_admin_godmode() */
function godmode(p: Player, M: Mob) {
  if (!p.checkRights(R_ADMIN) || !(M instanceof Living)) return;
  if (M.hasTrait(Trait.Godmode)) M.traits.delete(Trait.Godmode);
  else M.traits.add(Trait.Godmode, "admin");
  const on = M.hasTrait(Trait.Godmode);
  p.toChat(`<span class='adminnotice'>Toggled ${on ? "ON" : "OFF"}</span>`);
  adminLog(`${usr(p)} has toggled ${keyName(M)}'s nodamage to ${on ? "On" : "Off"}`);
  const msg = `${usr(p)} has toggled ${lookup(M)}'s nodamage to ${on ? "On" : "Off"}`;
  messageAdmins(msg);
  if (M.userkey) adminTicketLog(M.userkey, msg);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Godmode", on ? "Enabled" : "Disabled"]);
}


/** cmd_admin_mute(): toggle one mute on a player, or the spam automute */
export function cmdAdminMute(by: Player | null, whom: string, muteType: Mute, automute = false) {
  const muteString = MUTE_NAMES.get(muteType);
  if (!whom || !muteString) return;
  const C = playersByUserkey.get(whom);
  if (!C) return;
  if (automute) return autoMute(C, muteType);
  if (!by?.isAdmin()) return;
  let muteunmute: string;
  if ((C.muted & muteType) === muteType) {
    muteunmute = "unmuted";
    C.muted &= ~muteType;
  } else {
    muteunmute = "muted";
    C.muted |= muteType;
  }
  adminLog(`${usr(by)} has ${muteunmute} ${keyName(whom)} from ${muteString}`);
  messageAdmins(`${usr(by)} has ${muteunmute} ${keyName(whom)} from ${muteString}.`);
  C.toChat(`You have been ${muteunmute} from ${muteString} by ${by.key}.`);
}

/** cmd_admin_add_freeform_ai_law(): an ion storm that only adds this law */
async function addFreeformAiLaw(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const input = await prompts.text(p.mob, "What?", "Please enter anything you want the AI to do. Anything. Serious.", 1024);
  if (!input) return;
  adminLog(`Admin ${usr(p)} has added a new AI law - ${input}`);
  messageAdmins(`Admin ${usr(p)} has added a new AI law - ${input}`);
  const showLog = await yes(p, "Show ion message?", "Message");
  ionStorm({ ...ADD_LAW_ONLY, announceEvent: showLog === "Yes" ? ION_ANNOUNCE : ION_SILENT, ionMessage: input });
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Add Custom AI Law");
}

/** cmd_admin_rejuvenate() */
function rejuvenate(p: Player, M: Mob) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  if (!(M instanceof Living)) {
    p.toChat("Cannot revive a ghost");
    return;
  }
  M.revive(true, true);
  adminLog(`${usr(p)} healed / revived ${keyName(M)}`);
  const msg = `Admin ${usr(p)} healed / revived ${lookup(M)}!`;
  messageAdmins(msg);
  if (M.userkey) adminTicketLog(M.userkey, msg);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Rejuvinate");
}

/** How a command report goes out: the admin is asked, it is read out to the crew, or it is printed classified at the consoles. */
export type CommandReportMode = "ask" | "announce" | "classified";

/**
 * cmd_admin_create_centcom_report(). Announced, the report is read out to the crew and printed at the
 * communications consoles; otherwise it is only printed there, classified. With replyTo it answers that mob's request.
 */
export async function createCentcomReport(p: Player, mode: CommandReportMode = "ask", replyTo: Mob | null = null) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  if (replyTo) messageAdmins(`${usr(p)} has started answering ${keyName(replyTo)}'s ${HeadsetSender.CentCom} request.`);
  const input = await prompts.text(p.mob, "What?", "Enter a Command Report. Ensure it makes sense IC.", 4096);
  if (!input) {
    if (replyTo) messageAdmins(`${usr(p)} decided not to answer ${keyName(replyTo)}'s ${HeadsetSender.CentCom} request.`);
    return;
  }
  if (mode === "ask") {
    const confirm = await yes(p, "Do you want to announce the contents of the report to the crew?", "Announce", ["Yes", "No", "Cancel"]);
    if (confirm === "Yes") mode = "announce";
    else if (confirm === "No") mode = "classified";
    else return;
  }
  const announced = mode === "announce";
  if (announced) priorityAnnounce(input, "", "sound/ai/commandreport");
  printCommandReport(input, `${announced ? "" : "Classified "}${commandName()} Update`, !announced);
  adminLog(`${usr(p)} has created a command report: ${input}`);
  messageAdmins(replyTo ? `${usr(p)} replied to ${keyName(replyTo)}'s ${HeadsetSender.CentCom} message with a ${announced ? "command announcement" : "classified command report"}: "${input}"` : `${usr(p)} has created a command report`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Create Command Report");
}

/** The RPLY link on a CentCom request: answer over their headset, with an announcement, or with a report printed at the consoles. */
export async function centcomReply(p: Player, M: Mob) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const how = await prompts.choose(p.mob, `Reply to ${M.realName || M.name}'s CentCom request by:`, [...CENTCOM_REPLIES]);
  if (how === "Headset") await adminHeadsetMessage(p, M, HeadsetSender.CentCom);
  else if (how === "Announcement") await createCentcomReport(p, "announce", M);
  else if (how === "Report") await createCentcomReport(p, "classified", M);
}

/** The ways an admin can answer a CentCom request. */
export const CENTCOM_REPLIES = ["Headset", "Announcement", "Report"] as const;

/** cmd_change_command_name() */
async function changeCommandNameVerb(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const input = await prompts.text(p.mob, "What?", "Please input a new name for Central Command.", 64);
  if (!input) return;
  changeCommandName(input);
  messageAdmins(`${usr(p)} has changed Central Command's name to ${input}`);
  adminLog(`${usr(p)} has changed the Central Command name to: ${input}`);
}

/** cmd_admin_explosion() */
async function adminExplosion(p: Player, O: Atom | null) {
  if (!p.checkRights(R_ADMIN) || !p.mob || !O) return;
  const ask = (what: string) => prompts.num(p.mob!, "Input", `Range of ${what}. -1 to none`);
  const devastation = await ask("total devastation");
  if (devastation === null) return;
  const heavy = await ask("heavy impact");
  if (heavy === null) return;
  const light = await ask("light impact");
  if (light === null) return;
  const flash = await ask("flash");
  if (flash === null) return;
  const flames = await ask("flames");
  if (flames === null) return;
  if (devastation === -1 && heavy === -1 && light === -1 && flash === -1 && flames === -1) return;
  if ((devastation > 20 || heavy > 20 || light > 20 || flames > 20) && (await yes(p, "Are you sure you want to do this? It will laaag.", "Confirmation")) === "No") return;
  explosion(O, devastation, heavy, light, flash, true, false, flames);
  adminLog(`${usr(p)} created an explosion (${devastation},${heavy},${light},${flames}) at ${areaCoord(O)}`);
  messageAdmins(`${usr(p)} created an explosion (${devastation},${heavy},${light},${flames}) at ${areaCoord(O)}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Explosion");
}

/** cmd_admin_emp() */
async function adminEmp(p: Player, O: Atom | null) {
  if (!p.checkRights(R_ADMIN) || !p.mob || !O) return;
  const heavy = await prompts.num(p.mob, "Input", "Range of heavy pulse.");
  if (heavy === null) return;
  const light = await prompts.num(p.mob, "Input", "Range of light pulse.");
  if (light === null) return;
  if (!heavy && !light) return;
  empulse(O, heavy, light);
  adminLog(`${usr(p)} created an EM Pulse (${heavy},${light}) at ${areaCoord(O)}`);
  messageAdmins(`${usr(p)} created an EM Pulse (${heavy},${light}) at ${areaCoord(O)}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "EM Pulse");
}

/** cmd_admin_gib(). Gibbing here always leaves the brain with the rest of the remains */
async function adminGib(p: Player, M: Mob) {
  if (!p.checkRights(R_ADMIN)) return;
  const confirm = await yes(p, "Drop a brain?", "Confirm", ["Yes", "No", "Cancel"]);
  if (confirm === "Cancel" || confirm === null || M.destroyed) return;
  adminLog(`${usr(p)} has gibbed ${keyName(M)}`);
  messageAdmins(`${usr(p)} has gibbed ${keyName(M)}`);
  if (M instanceof Observer) {
    const T = M.getTurf();
    if (T) world.spawn("/obj/effect/gibspawner/generic", T);
    return;
  }
  if (M instanceof Living) M.gib();
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Gib");
}

/** cmd_admin_gib_self() */
async function gibSelf(p: Player) {
  if ((await yes(p, "You sure?", "Confirm")) !== "Yes") return;
  adminLog(`${usr(p)} used gibself.`);
  messageAdmins(`${usr(p)} used gibself.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Gib Self");
  if (p.mob instanceof Living) p.mob.gib();
}

/** cmd_admin_check_contents(): everything they carry, however deep */
function checkContents(p: Player, M: Mob) {
  const all: Atom[] = [];
  const walk = (a: Atom) => {
    for (const c of a.contents) {
      all.push(c);
      walk(c);
    }
  };
  walk(M);
  for (const t of all) p.toChat(e(t.name));
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Check Contents");
}

/** toggle_view_range(): the default view or a custom one */
async function toggleViewRange(p: Player) {
  const DEFAULT_VIEW = 7;
  if (p.viewRange === DEFAULT_VIEW) {
    if (!p.mob) return;
    const choice = await prompts.choose(p.mob, "Select view range:", ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "128"]);
    if (!choice) return;
    p.setViewRange(Number(choice));
  } else p.setViewRange(DEFAULT_VIEW);
  adminLog(`${usr(p)} changed their view range to ${p.viewRange}.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Change View Range", String(p.viewRange)]);
}

/** EMERGENCY_AT_LEAST_DOCKED */
const emergencyAtLeastDocked = () => SSshuttle.mode !== ShuttleMode.Idle && SSshuttle.mode !== ShuttleMode.Call && SSshuttle.mode !== ShuttleMode.Recall;

/** admin_call_shuttle() */
async function adminCallShuttle(p: Player) {
  if (emergencyAtLeastDocked() || !p.checkRights(R_ADMIN)) return;
  if ((await yes(p, "You sure?", "Confirm")) !== "Yes") return;
  SSshuttle.request(null, "", false);
  adminLog(`${usr(p)} admin-called the emergency shuttle.`);
  messageAdmins(`${usr(p)} admin-called the emergency shuttle.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Call Shuttle");
}

/** admin_cancel_shuttle() */
async function adminCancelShuttle(p: Player) {
  if ((await yes(p, "You sure?", "Confirm")) !== "Yes") return;
  if (emergencyAtLeastDocked()) return;
  SSshuttle.cancel(null);
  adminLog(`${usr(p)} admin-recalled the emergency shuttle.`);
  messageAdmins(`${usr(p)} admin-recalled the emergency shuttle.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Cancel Shuttle");
}

/** toggle_random_events() */
function toggleRandomEvents(p: Player) {
  settings.game.allowedRandomEvents = !settings.game.allowedRandomEvents;
  const on = settings.game.allowedRandomEvents;
  p.toChat(on ? "Random events enabled" : "Random events disabled");
  messageAdmins(`Admin ${usr(p)} has ${on ? "enabled" : "disabled"} random events.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle Random Events", on ? "Enabled" : "Disabled"]);
}

/** admin_change_sec_level(): the announcement only, delta does not arm anything */
async function changeSecLevel(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const level = await prompts.choose(p.mob, "Set Security Level", [...SEC_LEVELS]);
  if (!level) return;
  setSecurityLevel(level as SecLevel);
  adminLog(`${usr(p)} changed the security level to ${level}`);
  messageAdmins(`${usr(p)} changed the security level to ${level}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, `Set Security Level ${level.charAt(0).toUpperCase()}${level.slice(1)}`);
}

/** toggle_nuke() */
async function toggleNuke(p: Player) {
  if (!p.checkRights(R_DEBUG) || !p.mob) return;
  const nukes = [...world.atoms.values()].filter((a): a is Nuke => a instanceof Nuke && !a.destroyed);
  const labels = nukes.map((n) => `${n.name} (${n.x}, ${n.y}, ${n.z}) [${n.id}]`);
  const choice = await prompts.choose(p.mob, "Toggle Nuke", labels);
  const N = choice === null ? null : nukes[labels.indexOf(choice)];
  if (!N) return;
  if (!N.timing) {
    const newtime = await prompts.num(p.mob, "Activate Nuke", "Set activation timer.");
    if (!newtime) return;
    N.timerSet = newtime;
  }
  N.setSafety();
  N.setActive();
  adminLog(`${usr(p)} ${N.timing ? "activated" : "deactivated"} a nuke at ${areaCoord(N)}.`);
  messageAdmins(`${usr(p)} ${N.timing ? "activated" : "deactivated"} a nuke at ${areaCoord(N)}.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle Nuke", N.timing ? "1" : "0"]);
}

/** toggle_combo_hud(): the advanced data HUDs and every antag HUD at once, full-bright with the Combo HUD Lighting preference */
export function toggleComboHud(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const M = p.mob;
  const addingHud = !hasAntagHud(M);
  setComboDataHuds(M, addingHud);
  for (const H of allAntagHuds) {
    if (addingHud) H.addHudTo(M);
    else H.removeHudFrom(M);
  }
  if (p.prefs.comboHudLighting) M.lightingAlpha = addingHud ? LIGHTING_PLANE_ALPHA_INVISIBLE : LIGHTING_PLANE_ALPHA_VISIBLE;
  // update_sight(): a carbon's works its lighting out again from its eyes, as the original's does
  (M as Mob & { updateSight?(): void }).updateSight?.();
  p.toChat(`You toggled your admin combo HUD ${addingHud ? "ON" : "OFF"}.`);
  messageAdmins(`${usr(p)} toggled their admin combo HUD ${addingHud ? "ON" : "OFF"}.`);
  adminLog(`${usr(p)} toggled their admin combo HUD ${addingHud ? "ON" : "OFF"}.`);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Toggle Combo HUD", addingHud ? "Enabled" : "Disabled"]);
}

/** run_weather() */
async function runWeather(p: Player) {
  if (!p.isAdmin() || !p.mob) return;
  const choice = await prompts.choose(p.mob, "Choose a weather", subtypesOf("/datum/weather"));
  if (!choice) return;
  const z = await prompts.num(p.mob, "Z-Level", "Z-Level to target?");
  if (z === null) return;
  SSweather.runWeather(choice, [z]);
  messageAdmins(`${usr(p)} started weather of type ${choice} on the z-level ${z}.`);
  adminLog(`${usr(p)} started weather of type ${choice} on the z-level ${z}.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Run Weather");
}

/** mass_zombie_infection(): a latent tumour in every human */
async function massZombieInfection(p: Player) {
  if (!p.checkRights(R_ADMIN)) return;
  if ((await yes(p, "Please confirm you want to add latent zombie organs in all humans?", "Confirm Zombies")) !== "Yes") return;
  for (const H of world.mobs) if (H instanceof Human) zombieInfect(H, true);
  messageAdmins(`${usr(p)} added a latent zombie infection to all humans.`);
  adminLog(`${usr(p)} added a latent zombie infection to all humans.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Mass Zombie Infection");
}

/** mass_zombie_cure(): only the latent tumours go */
async function massZombieCure(p: Player) {
  if (!p.checkRights(R_ADMIN)) return;
  if ((await yes(p, "Please confirm you want to cure all zombies?", "Confirm Zombie Cure")) !== "Yes") return;
  for (const I of [...world.atoms.values()]) if (I instanceof ZombieInfection && I.isType("/obj/item/organ/zombie_infection/nodamage")) I.qdel();
  messageAdmins(`${usr(p)} cured all zombies.`);
  adminLog(`${usr(p)} cured all zombies.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Mass Zombie Cure");
}

/** polymorph_all(): the bolt of change on every living mob */
async function polymorphAll(p: Player) {
  if (!p.checkRights(R_ADMIN)) return;
  if ((await yes(p, "Please confirm you want polymorph all mobs?", "Confirm Polymorph")) !== "Yes") return;
  const mobs = [...world.mobs].filter((m): m is Living => m instanceof Living && m.stat !== 2).sort(() => Math.random() - 0.5);
  const whoDidIt = usr(p);
  messageAdmins(`${whoDidIt} started polymorphed all living mobs.`);
  adminLog(`${whoDidIt} polymorphed all living mobs.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Polymorph All");
  for (const M of mobs) {
    if (M.destroyed) continue;
    M.audibleMessage("<span class='italics'>...wabbajack...wabbajack...</span>");
    M.playSound("sound/magic/staff_change.ogg", 50, true, -1);
    wabbajack(M);
  }
  messageAdmins(`Mass polymorph started by ${whoDidIt} is complete.`);
}

/** show_tip(): the tip of the round, sent now if the round is already under way */
async function showTip(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const input = await prompts.text(p.mob, "Tip", "Please specify your tip that you want to send to the players.", 1024);
  if (!input) return;
  SSticker.selectedTip = input;
  // If we've already tipped, then send it straight away
  if (SSticker.tipped) SSticker.sendTipOfTheRound();
  messageAdmins(`${usr(p)} sent a tip of the round.`);
  adminLog(`${usr(p)} sent "${input}" as the Tip of the Round.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Show Tip");
}

const isHuman = (m: Mob): m is Human => m instanceof Human;
const isLiving = (m: Mob): m is Living => m instanceof Living;

addVerb({ name: "cmd_admin_drop_everything", label: "Drop Everything", category: "hidden", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Drop Everything"); if (M) await dropEverything(p, M); } });
addVerb({ name: "cmd_admin_subtle_message", label: "Subtle Message", category: "Special Verbs", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Subtle Message"); if (M) await subtleMessage(p, M); } });
addVerb({ name: "cmd_admin_headset_message", label: "Headset Message", category: "Special Verbs", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Headset Message"); if (M) await adminHeadsetMessage(p, M); } });
addVerb({ name: "cmd_admin_world_narrate", label: "Global Narrate", category: "Special Verbs", rights: R_ADMIN, run: (p) => worldNarrate(p) });
addVerb({ name: "cmd_admin_direct_narrate", label: "Direct Narrate", category: "Special Verbs", rights: R_ADMIN, run: (p, a) => directNarrate(p, a.id !== undefined ? (world.get<Mob>(Number(a.id)) ?? null) : null) });
addVerb({ name: "cmd_admin_local_narrate", label: "Local Narrate", category: "Special Verbs", rights: R_ADMIN, run: (p, a) => localNarrate(p, atomArg(p, a)) });
addVerb({ name: "cmd_admin_godmode", label: "Godmode", category: "Special Verbs", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Godmode"); if (M) godmode(p, M); } });
addVerb({ name: "cmd_admin_add_freeform_ai_law", label: "Add Custom AI law", category: "Fun", rights: R_FUN, run: (p) => addFreeformAiLaw(p) });
addVerb({ name: "cmd_admin_rejuvenate", label: "Rejuvenate", category: "Special Verbs", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Rejuvenate"); if (M) rejuvenate(p, M); } });
addVerb({ name: "cmd_admin_create_centcom_report", label: "Create Command Report", category: "Special Verbs", rights: R_ADMIN, run: (p) => createCentcomReport(p) });
addVerb({ name: "cmd_admin_centcom_announcement", label: "Command Announcement", category: "Special Verbs", rights: R_ADMIN, run: (p) => createCentcomReport(p, "announce") });
addVerb({ name: "cmd_admin_classified_report", label: "Classified Command Report", category: "Special Verbs", rights: R_ADMIN, run: (p) => createCentcomReport(p, "classified") });
addVerb({ name: "cmd_change_command_name", label: "Change Command Name", category: "Special Verbs", rights: R_ADMIN, run: (p) => changeCommandNameVerb(p) });
addVerb({ name: "cmd_admin_explosion", label: "Explosion", category: "hidden", rights: R_ADMIN, run: (p, a) => adminExplosion(p, atomArg(p, a)) });
addVerb({ name: "cmd_admin_emp", label: "EM Pulse", category: "hidden", rights: R_ADMIN, run: (p, a) => adminEmp(p, atomArg(p, a)) });
addVerb({ name: "cmd_admin_gib", label: "Gib", category: "hidden", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Gib"); if (M) await adminGib(p, M); } });
addVerb({ name: "cmd_admin_gib_self", label: "Gibself", category: "Fun", rights: R_FUN, run: (p) => gibSelf(p) });
addVerb({ name: "cmd_admin_check_contents", label: "Check Contents", category: "Special Verbs", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Check Contents", isLiving); if (M) checkContents(p, M); } });
addVerb({ name: "toggle_view_range", label: "Change View Range", category: "Special Verbs", rights: R_ADMIN, run: (p) => toggleViewRange(p) });
addVerb({ name: "admin_call_shuttle", label: "Call Shuttle", category: "Admin", rights: R_ADMIN, run: (p) => adminCallShuttle(p) });
addVerb({ name: "admin_cancel_shuttle", label: "Cancel Shuttle", category: "Admin", rights: R_ADMIN, run: (p) => adminCancelShuttle(p) });
addVerb({ name: "toggle_random_events", label: "Toggle random events on/off", category: "Server", rights: R_FUN, run: (p) => toggleRandomEvents(p) });
addVerb({ name: "admin_change_sec_level", label: "Set Security Level", category: "Special Verbs", rights: R_FUN, run: (p) => changeSecLevel(p) });
addVerb({ name: "toggle_nuke", label: "Toggle Nuke", category: "Fun", rights: R_FUN, run: (p) => toggleNuke(p) });
addVerb({ name: "run_weather", label: "Run Weather", category: "Fun", rights: R_FUN, run: (p) => runWeather(p) });
addVerb({ name: "mass_zombie_infection", label: "Mass Zombie Infection", category: "Fun", rights: R_FUN, run: (p) => massZombieInfection(p) });
addVerb({ name: "mass_zombie_cure", label: "Mass Zombie Cure", category: "Fun", rights: R_FUN, run: (p) => massZombieCure(p) });
addVerb({ name: "polymorph_all", label: "Polymorph All", category: "Fun", rights: R_FUN, run: (p) => polymorphAll(p) });
// The combo HUD comes off with the powers that gave it
world.events.on("adminDeactivating", (p: Player) => {
  if (p.mob && hasAntagHud(p.mob)) toggleComboHud(p);
});
addVerb({ name: "toggle_combo_hud", label: "Toggle Combo HUD", category: "Admin", rights: R_ADMIN, run: (p) => toggleComboHud(p) });
addVerb({ name: "show_tip", label: "Show Tip", category: "Admin", rights: R_ADMIN, run: (p) => showTip(p) });

/** The xeno castes an admin can spawn, and their types */
const XENO_CASTES: Record<string, string> = {
  Queen: "/mob/living/carbon/alien/humanoid/royal/queen",
  Praetorian: "/mob/living/carbon/alien/humanoid/royal/praetorian",
  Hunter: "/mob/living/carbon/alien/humanoid/hunter",
  Sentinel: "/mob/living/carbon/alien/humanoid/sentinel",
  Drone: "/mob/living/carbon/alien/humanoid/drone",
  Larva: "/mob/living/carbon/alien/larva",
};

/** GLOB.xeno_spawn */
const xenoSpawn = () => landmarks("/obj/effect/landmark/xeno_spawn").flatMap((l) => l.getTurf() ?? []);

/** mob.key = key: the player with that key, if connected, takes the mob */
function giveKey(M: Mob, userkey: string): void {
  const player = playersByUserkey.get(userkey);
  if (player) player.setMob(M);
  else M.userkey = userkey;
}

/** create_xeno(): a dead player who wants to be an alien, or the given key, as the caste the admin picks */
async function createXeno(p: Player, userkey: string | null): Promise<boolean> {
  if (!p.mob) return false;
  if (!userkey) {
    const candidates: string[] = [];
    for (const P of world.players) {
      const M = P.mob;
      if (!M || M.stat !== Stat.Dead) continue;
      if (!P.prefs.beSpecial.includes(SpecialRole.Alien)) continue;
      if (P.isAfk()) continue;
      if (M.mind?.current && M.mind.current.stat !== Stat.Dead) continue;
      candidates.push(P.userkey);
    }
    if (candidates.length) userkey = await prompts.choose(p.mob, "Suitable Candidates", candidates);
    else p.toChat("<span class='danger'>Error: create_xeno(): no suitable candidates.</span>");
  }
  if (!userkey) return false;
  const alienCaste = await prompts.choose(p.mob, "Pick a caste", Object.keys(XENO_CASTES));
  if (!alienCaste || !XENO_CASTES[alienCaste]) return false;
  const spawns = xenoSpawn();
  const spawnHere = spawns.length ? pick(spawns) : null;
  const newXeno = world.spawn<Mob>(XENO_CASTES[alienCaste], spawnHere);
  if (!spawnHere) sendToLateJoin(newXeno, false);
  giveKey(newXeno, userkey);
  const msg = `${usr(p)} has spawned ${userkey} as a filthy xeno ${alienCaste}.`;
  messageAdmins(msg);
  adminTicketLog(userkey, msg);
  return true;
}

/**
 * respawn_character(): a ghost back in the game. Their old mind comes along if nothing else is using it, so an
 * alien or a monkey can come back as one, and antagonists get their gear again. The mind counts as unused when its
 * body has no player (the original clears mind.active when the key leaves a living body).
 * The original looks the character up in the locked crew records first; there are no such records here, so the
 * character is always a random one and the player is always asked about the records and the arrival announcement.
 */
async function respawnCharacter(p: Player): Promise<Mob | null> {
  if (!p.checkRights(R_ADMIN) || !p.mob) return null;
  const input = toUserkey((await prompts.text(p.mob, "Key", "Please specify which key will be respawned.", 64)) ?? "");
  if (!input) return null;
  const G = [...world.players].find((P) => P.mob instanceof Observer && toUserkey(P.userkey) === input);
  const ghost = G?.mob;
  if (!G || !ghost) {
    p.toChat("<font color='red'>There is no active key like that in the game or the person is not currently a ghost.</font>");
    return null;
  }
  const mind = ghost.mind;
  const freeMind = !!mind && !mind.current?.client;

  if (mind && freeMind) {
    // An alien comes back as the caste they were
    if (mind.assignedRole === SpecialRole.Alien) {
      if ((await yes(p, "This character appears to have been an alien. Would you like to respawn them as such?", "")) === "Yes") {
        const spawns = xenoSpawn();
        const T = spawns.length ? pick(spawns) : null;
        const caste = mind.specialRole ?? "";
        if (caste === "Larva" || !XENO_CASTES[caste]) {
          await createXeno(p, G.userkey);
          return null;
        }
        const newXeno = world.spawn<Mob>(XENO_CASTES[caste], T);
        if (!T) sendToLateJoin(newXeno, false);
        mind.transferTo(newXeno);
        G.setMob(newXeno);
        newXeno.toChat("You have been fully respawned. Enjoy the game.");
        const msg = `${usr(p)} has respawned ${G.userkey} as a filthy xeno.`;
        messageAdmins(msg);
        adminTicketLog(G.userkey, msg);
        return newXeno;
      }
    } else if (ghost.realName.toLowerCase().includes("monkey")) {
      if ((await yes(p, "This character appears to have been a monkey. Would you like to respawn them as such?", "")) === "Yes") {
        const newMonkey = world.spawn<Mob>("/mob/living/carbon/monkey", null);
        sendToLateJoin(newMonkey);
        mind.transferTo(newMonkey);
        G.setMob(newMonkey);
        newMonkey.toChat("You have been fully respawned. Enjoy the game.");
        const msg = `${usr(p)} has respawned ${G.userkey} as a filthy xeno.`;
        messageAdmins(msg);
        adminTicketLog(G.userkey, msg);
        return newMonkey;
      }
    }
  }

  // Otherwise a human: as their locked record has them, or a fresh random character
  let newCharacter: Mob = world.spawn<Human>("/mob/living/carbon/human", null);
  const H = newCharacter as Human;
  sendToLateJoin(H);
  let recordFound: DataRecord | null = null;
  if (mind && freeMind) {
    // Not an exact science, but it does the trick more often than not
    const id = createHash("md5").update(`${ghost.realName}${mind.assignedRole ?? ""}`).digest("hex");
    recordFound = findRecord("id", id, dataCore.locked);
  }
  if (recordFound) {
    const f = recordFound.fields;
    H.realName = String(f.name ?? "");
    H.gender = f.gender as Human["gender"];
    H.age = Number(f.age);
    hardsetDna(H, { ui: f.identity ?? null, newrealName: f.name ?? null, newbloodType: f.blood_type ?? null, species: f.species ?? null, newfeatures: f.features ?? null });
  } else {
    const A = defaultPreferences(G.userkey);
    randomCharacter(A);
    H.gender = A.gender;
    H.age = A.age;
    H.realName = A.realName;
    copyPrefsTo(H, A);
  }
  H.name = H.realName;

  if (mind && freeMind) mind.transferTo(H);
  else mindInitialize(H);
  const newMind = H.mind!;
  if (!newMind.assignedRole) newMind.assignedRole = "Assistant";
  G.setMob(H);

  const admin = usr(p);
  const playerUserkey = G.userkey;

  // Antagonists get their gear back
  const traitor = newMind.hasAntagDatum(Traitor);
  if (traitor) {
    equipRank(H, newMind.assignedRole, true, G);
    traitor.equip();
  }
  switch (newMind.specialRole) {
    case SpecialRole.Wizard: {
      H.forceMove(pick(wizardStart()));
      newMind.hasAntagDatum(Wizard, true)?.equipWizard();
      break;
    }
    case SpecialRole.Syndicate: {
      H.forceMove(pick(nukeopStart()));
      newMind.hasAntagDatum(NukeOp, true)?.equipOp();
      break;
    }
    case SpecialRole.Ninja: {
      const ninjaSpawn = landmarks("/obj/effect/landmark/carpspawn").flatMap((l) => l.getTurf() ?? []);
      newMind.hasAntagDatum(Ninja)?.equipSpaceNinja();
      if (ninjaSpawn.length) H.forceMove(pick(ninjaSpawn));
      break;
    }
    default:
      // They may also be a cyborg or an AI
      if (newMind.assignedRole === "Cyborg" || newMind.assignedRole === "AI") newCharacter = makeJobSilicon(H, newMind.assignedRole, false, G);
      else newCharacter = equipRank(H, newMind.assignedRole, true, G);
  }

  // With no crew record, the player decides whether the station hears about them
  if (!(newCharacter instanceof Silicon) && !recordFound && newMind.assignedRole !== newMind.specialRole) {
    if ((await prompts.alert(newCharacter, "Warning: No data core entry detected. Would you like to announce the arrival of this character by adding them to various databases, such as medical records?", "", ["No", "Yes"])) === "Yes" && newCharacter instanceof Human) {
      dataCore.manifestInject(newCharacter);
    }
    if ((await prompts.alert(newCharacter, "Would you like an active AI to announce this character?", "", ["No", "Yes"])) === "Yes") world.events.emit("announceArrival", newCharacter, newMind.assignedRole);
  }

  const msg = `${admin} has respawned ${playerUserkey} as ${newCharacter.realName}.`;
  messageAdmins(msg);
  adminTicketLog(playerUserkey, msg);
  newCharacter.toChat("You have been fully respawned. Enjoy the game.");
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Respawn Character");
  return newCharacter;
}

/** everyone_random() and randomized_names(): toggles the config before the round starts */
async function forceRandom(p: Player, appearances: boolean) {
  if (SSticker.phase === "playing" || SSticker.phase === "ending") {
    p.toChat("Nope you can't do this, the game's already started. This only works before rounds!");
    return;
  }
  const key = appearances ? "forceRandomNamesAndAppearances" : "forceRandomNames";
  if (settings.game[key]) {
    settings.game[key] = false;
    messageAdmins(`Admin ${usr(p)} has disabled "${appearances ? "Everyone is Special" : "Randomized Names"}" mode.`);
    p.toChat("Disabled.");
    return;
  }
  const notifyPlayers = await yes(p, "Do you want to notify the players?", "Options", ["Yes", "No", "Cancel"]);
  if (notifyPlayers === "Cancel" || notifyPlayers === null) return;
  adminLog(`Admin ${usr(p)} has forced the players to have random appearances.`);
  messageAdmins(`Admin ${usr(p)} has forced the players to have random appearances.`);
  if (notifyPlayers === "Yes") world.broadcast(`<span class='adminnotice'>Admin ${e(p.userkey)} has forced the players to have completely random ${appearances ? "identities" : "names"}!</span>`);
  p.toChat("<i>Remember: you can always disable the randomness by using the verb again, assuming the round hasn't started yet</i>.");
  settings.game[key] = true;
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, appearances ? "Make Everyone Random" : "Randomized Names");
}

addVerb({ name: "respawn_character", label: "Respawn Character", category: "Special Verbs", rights: R_ADMIN, run: (p) => void respawnCharacter(p) });
addVerb({ name: "everyone_random", label: "Make Everyone Random", category: "Fun", rights: R_FUN, run: (p) => forceRandom(p, true) });
addVerb({ name: "randomized_names", label: "Make Everyones Name Random", category: "Fun", rights: R_FUN, run: (p) => forceRandom(p, false) });

/** manage_free_slots(): every job's filled and open slots, with links to change them */
function manageFreeSlots(p: Player): void {
  if (!p.checkRights(R_ADMIN)) return;
  const link = (action: string, title: string, text: string) => `<a href='#' data-act='${action}' data-p='${e(JSON.stringify({ title }))}'>${text}</a>`;
  const dat = ["<table>"];
  let count = 0;
  for (const job of JOBS.values()) {
    count++;
    dat.push(`<tr><td>${e(job.title)}:</td> <td>${job.currentPositions}/${job.totalPositions < 0 ? " (unlimited)" : job.totalPositions}`);
    dat.push("</td><td>");
    if (job.totalPositions >= 0) {
      dat.push(`${link("customjobslot", job.title, "Custom")} | ${link("addjobslot", job.title, "Add 1")} | `);
      dat.push(job.totalPositions > job.currentPositions ? `${link("removejobslot", job.title, "Remove")} | ` : "Remove | ");
      dat.push(`${link("unlimitjobslot", job.title, "Unlimit")}</td>`);
    } else dat.push(`${link("limitjobslot", job.title, "Limit")}</td>`);
  }
  p.openWindow({ id: "jobmanagement:panel", kind: "browse", title: "Manage Free Slots", width: 520, height: Math.min(100 + count * 20, 650), data: { html: dat.join("") } });
}

/** The job slot links from Topic() */
registerUI("jobmanagement", async (p, action, params) => {
  if (!p.checkRights(R_ADMIN)) return;
  const job = JOBS.get(String(params.title));
  if (!job) return;
  switch (action) {
    case "addjobslot":
      job.totalPositions += 1;
      break;
    case "customjobslot": {
      const newtime = p.mob ? await prompts.num(p.mob, "Add wanted posters", "How many jebs do you want?") : null;
      if (!newtime) {
        p.toChat("Setting to amount of positions filled for the job");
        job.totalPositions = job.currentPositions;
      } else job.totalPositions = newtime;
      break;
    }
    case "removejobslot":
      if (job.totalPositions - job.currentPositions > 0) job.totalPositions -= 1;
      break;
    case "unlimitjobslot":
      job.totalPositions = -1;
      break;
    case "limitjobslot":
      job.totalPositions = job.currentPositions;
      break;
    default:
      return;
  }
  manageFreeSlots(p);
});

/** modify_goals(): the round's station goals, to announce or remove, and a link to add one */
function modifyGoals(p: Player): void {
  let dat = "";
  stationGoals.forEach((S, i) => {
    const ref = e(JSON.stringify(hrefToken({ index: i }, p)));
    dat += `${e(S.name)} - <a href='#' data-act='announce' data-p='${ref}'>Announce</a> | <a href='#' data-act='remove' data-p='${ref}'>Remove</a><br>`;
  });
  dat += `<br><a href='#' data-act='add_station_goal' data-p='${e(JSON.stringify(hrefToken({}, p)))}'>Add New Goal</a>`;
  p.openWindow({ id: "goals:panel", kind: "browse", title: "goals", width: 400, height: 400, data: { html: dat } });
}

/** The station goal links: station_goal/Topic() and the add_station_goal link of Topic() */
registerUI("goals", async (p, action, params) => {
  // station_goal/Topic(): the admin's token is checked too
  if (!p.checkRights(R_ADMIN) || !checkAdminHref(p, params)) return;
  if (action === "add_station_goal") {
    if (!p.mob) return;
    const typeChoices = [StationGoal, ...GOAL_TYPES].map((C) => new C());
    const picked = await prompts.choose(p.mob, "Choose goal type", typeChoices.map((G) => G.type));
    const G = typeChoices.find((g) => g.type === picked);
    if (!G) return;
    if (G.type === "/datum/station_goal") {
      const newname = await prompts.text(p.mob, "", "Enter goal name:", 256);
      if (!newname) return;
      G.name = newname;
      const description = await prompts.text(p.mob, "", "Enter CentCom message contents:", 4096);
      if (!description) return;
      G.reportMessage = description;
    }
    messageAdmins(`${usr(p)} created "${G.name}" station goal.`);
    stationGoals.push(G);
    modifyGoals(p);
    return;
  }
  const S = stationGoals[Number(params.index)];
  if (!S) return;
  if (action === "announce") {
    S.onReport();
    S.sendReport();
  } else if (action === "remove") stationGoals.splice(stationGoals.indexOf(S), 1);
});

/**
 * GLOB.traits_by_type[/mob]: the traits an admin can give a mob, by define name. The original also lists TRAIT_DEAF,
 * TRAIT_HUSK, TRAIT_NEARSIGHT and others that are not traits here (deafness, husking and the like are kept on the mob
 * by other means); its /obj/item and /obj/item/bodypart lists are left out because items carry no traits here.
 */
const MOB_TRAITS = new Map<string, Trait>([
  ["TRAIT_BLIND", Trait.Blind],
  ["TRAIT_MUTE", Trait.Mute],
  ["TRAIT_FAT", Trait.Fat],
  ["TRAIT_BADDNA", Trait.BadDna],
  ["TRAIT_CLUMSY", Trait.Clumsy],
  ["TRAIT_DUMB", Trait.Dumb],
  ["TRAIT_MONKEYLIKE", Trait.MonkeyLike],
  ["TRAIT_PACIFISM", Trait.Pacifism],
  ["TRAIT_IGNORESLOWDOWN", Trait.IgnoreSlowdown],
  ["TRAIT_DEATHCOMA", Trait.DeathComa],
  ["TRAIT_FAKEDEATH", Trait.FakeDeath],
  ["TRAIT_DISFIGURED", Trait.Disfigured],
  ["TRAIT_XENO_HOST", Trait.XenoHost],
  ["TRAIT_STUNIMMUNE", Trait.StunImmune],
  ["TRAIT_SLEEPIMMUNE", Trait.SleepImmune],
  ["TRAIT_PUSHIMMUNE", Trait.PushImmune],
  ["TRAIT_SHOCKIMMUNE", Trait.ShockImmune],
  ["TRAIT_STABLEHEART", Trait.StableHeart],
  ["TRAIT_RESISTHEAT", Trait.ResistHeat],
  ["TRAIT_RESISTHEATHANDS", Trait.ResistHeatHands],
  ["TRAIT_RESISTCOLD", Trait.ResistCold],
  ["TRAIT_RESISTHIGHPRESSURE", Trait.ResistHighPressure],
  ["TRAIT_RESISTLOWPRESSURE", Trait.ResistLowPressure],
  ["TRAIT_RADIMMUNE", Trait.RadImmune],
  ["TRAIT_VIRUSIMMUNE", Trait.VirusImmune],
  ["TRAIT_NODISMEMBER", Trait.NoDismember],
  ["TRAIT_NOFIRE", Trait.NoFire],
  ["TRAIT_NOHUNGER", Trait.NoHunger],
  ["TRAIT_EASYDISMEMBER", Trait.EasyDismember],
  ["TRAIT_LIMBATTACHMENT", Trait.LimbAttachment],
  ["TRAIT_EASYLIMBDISABLE", Trait.EasyLimbDisable],
  ["TRAIT_NOBREATH", Trait.NoBreath],
  ["TRAIT_ANTIMAGIC", Trait.AntiMagic],
  ["TRAIT_HOLY", Trait.Holy],
  ["TRAIT_NOCRITDAMAGE", Trait.NoCritDamage],
  ["TRAIT_NOSLIPWATER", Trait.NoSlipWater],
  ["TRAIT_NOSLIPALL", Trait.NoSlip],
  ["TRAIT_NODEATH", Trait.NoDeath],
  ["TRAIT_NOHARDCRIT", Trait.NoHardCrit],
  ["TRAIT_NOSOFTCRIT", Trait.NoSoftCrit],
  ["TRAIT_MINDSHIELD", Trait.Mindshield],
  ["TRAIT_PARALYSIS_L_ARM", Trait.ParalysisLArm],
  ["TRAIT_PARALYSIS_R_ARM", Trait.ParalysisRArm],
  ["TRAIT_PARALYSIS_L_LEG", Trait.ParalysisLLeg],
  ["TRAIT_PARALYSIS_R_LEG", Trait.ParalysisRLeg],
  ["TRAIT_DISK_VERIFIER", Trait.DiskVerifier],
  ["TRAIT_NOMOBSWAP", Trait.NoMobSwap],
  ["TRAIT_SURGEON", Trait.Surgeon],
  ["TRAIT_LAW_ENFORCEMENT_METABOLISM", Trait.LawEnforcementMetabolism],
  ["TRAIT_OIL_FRIED", Trait.OilFried],
]);

/** modify_traits(): add a trait from the list, or remove one from all or one of its sources */
async function modifyTraits(p: Player, D: Living): Promise<void> {
  if (!p.mob) return;
  const addOrRemove = await prompts.choose(p.mob, "Trait Remove/Add", ["Add", "Remove"]);
  if (!addOrRemove) return;
  const available = new Map<string, Trait>();
  if (addOrRemove === "Add") for (const [name, t] of MOB_TRAITS) available.set(name, t);
  else {
    // generate_trait_name_map(): the define name where there is one, otherwise the trait itself
    const traitNameMap = new Map([...MOB_TRAITS].map(([name, t]) => [t, name]));
    for (const t of D.traits) available.set(traitNameMap.get(t) ?? t, t);
  }
  const chosenName = await prompts.choose(p.mob, "Trait", [...available.keys()]);
  const chosen = chosenName ? available.get(chosenName) : undefined;
  if (!chosen) return;
  if (addOrRemove === "Add") {
    // No choice of source here, to keep it quick: View Variables can do that
    D.traits.add(chosen, "adminabuse");
    return;
  }
  const specific = await prompts.choose(p.mob, "Trait Remove/Add", ["All", "Specific"]);
  if (!specific) return;
  if (specific === "All") {
    D.traits.delete(chosen);
    return;
  }
  const source = await prompts.choose(p.mob, "Trait Remove/Add", D.traits.sourcesOf(chosen));
  if (!source) return;
  D.traits.delete(chosen, source);
}

addVerb({ name: "modify_traits", label: "Modify Traits", category: "hidden", rights: R_ADMIN, run: (p, a) => {
  const D = world.get(Number(a.id));
  if (D instanceof Living) void modifyTraits(p, D);
} });
/** The antagonist reputation operations of the player panel */
export enum AntagRepOperation {
  Add = "add",
  Subtract = "subtract",
  Set = "set",
  Zero = "zero",
}

/** cmd_admin_mod_antag_rep(): changes a player's banked antagonist reputation */
export async function cmdAdminModAntagRep(p: Player, C: Player | undefined, operation: string): Promise<void> {
  if (!p.checkRights(R_ADMIN) || !C || !p.mob) return;
  let logText: string;
  if (operation === AntagRepOperation.Zero) {
    logText = "Set to 0";
    antagRep.delete(C.userkey);
  } else {
    const prompt = operation === AntagRepOperation.Set ? "Please enter the new reputation value:" : `Please enter the amount of reputation to ${operation}:`;
    const msg = await prompts.num(p.mob, prompt, "Message:");
    if (!msg) return;
    const maximum = gameOptions.antagRepMaximum;
    const current = antagRep.get(C.userkey) ?? 0;
    if (operation === AntagRepOperation.Set) {
      logText = `Set to ${msg}`;
      antagRep.set(C.userkey, Math.max(0, Math.min(msg, maximum)));
    } else if (operation === AntagRepOperation.Add) {
      logText = `Added ${msg}`;
      antagRep.set(C.userkey, Math.min(current + msg, maximum));
    } else if (operation === AntagRepOperation.Subtract) {
      logText = `Subtracted ${msg}`;
      antagRep.set(C.userkey, Math.max(current - msg, 0));
    } else {
      p.toChat(`Invalid operation for antag rep modification: ${e(operation)} by user ${e(usr(p))}`);
      return;
    }
    if ((antagRep.get(C.userkey) ?? 0) <= 0) antagRep.delete(C.userkey);
  }
  const who = C.mob ? keyName(C.mob) : C.userkey;
  adminLog(`${usr(p)}: Modified ${who}'s antagonist reputation ${logText}`);
  messageAdmins(`${usr(p)}: Modified ${who}'s antagonist reputation (${logText})`);
}

/** cmd_admin_check_player_exp(): every connected player's living time, each linking to their full report */
function checkPlayerExp(p: Player): void {
  if (!p.checkRights(R_ADMIN)) return;
  if (!settings.game.useExpTracking) {
    p.toChat("<span class='warning'>Tracking is disabled in the server configuration file.</span>");
    return;
  }
  const msg = ["Playtime:<BR><UL>"];
  for (const C of world.players) {
    if (!C.connected) continue;
    const who = C.mob ? keyName(C.mob) : C.userkey;
    msg.push(`<LI> - ${e(who)}: <a href='#' data-act='getplaytimewindow' data-p='${e(JSON.stringify({ userkey: C.userkey }))}'>${getExpLiving(C)}</a></LI>`);
  }
  msg.push("</UL>");
  p.openWindow({ id: "playtime:check", kind: "browse", title: "Playtime Report", width: 480, height: 480, data: { html: msg.join("") } });
}

/** cmd_show_exp_panel(): one player's exp report, with the exempt toggle */
export async function showExpPanel(p: Player, C: Player | undefined): Promise<void> {
  if (!p.checkRights(R_ADMIN)) return;
  if (!C) {
    p.toChat("<span class='danger'>ERROR: Client not found.</span>");
    return;
  }
  if (!settings.game.useExpTracking) {
    p.toChat("<span class='warning'>Tracking is disabled in the server configuration file.</span>");
    return;
  }
  const body = `<BR>Playtime:${await getExpReport(C)}<a href='#' data-act='toggleexempt' data-p='${e(JSON.stringify({ userkey: C.userkey }))}'>Toggle Exempt status</a>`;
  p.openWindow({ id: `playtime:${C.userkey}`, kind: "browse", title: `Playtime for ${C.key}`, width: 550, height: 615, data: { html: body } });
}

/** toggle_exempt_status(): unlocks, or locks again, every playtime-locked job for a player */
async function toggleExemptStatus(p: Player, C: Player | undefined): Promise<void> {
  if (!p.checkRights(R_ADMIN)) return;
  if (!C) {
    p.toChat("<span class='danger'>ERROR: Client not found.</span>");
    return;
  }
  if (!(await setDbPlayerFlags(C))) p.toChat("<span class='danger'>ERROR: Unable read player flags from database. Please check logs.</span>");
  const newstate = !(C.dbFlags & DB_FLAG_EXEMPT);
  if (!(await updateFlagDb(C, DB_FLAG_EXEMPT, newstate))) {
    p.toChat("<span class='danger'>ERROR: Unable to update player flags. Please check logs.</span>");
    return;
  }
  const who = C.mob ? keyName(C.mob) : C.userkey;
  messageAdmins(`${usr(p)} has ${newstate ? "activated" : "deactivated"} job exp exempt status on ${who}`);
  adminLog(`${usr(p)} has ${newstate ? "activated" : "deactivated"} job exp exempt status on ${who}`);
}

/** The playtime window links */
registerUI("playtime", (p, action, params) => {
  const C = [...world.players].find((x) => x.userkey === String(params.userkey));
  if (action === "getplaytimewindow") void showExpPanel(p, C);
  else if (action === "toggleexempt") void toggleExemptStatus(p, C);
});

addVerb({ name: "cmd_admin_check_player_exp", label: "Player Playtime", category: "Admin", rights: R_ADMIN, run: (p) => checkPlayerExp(p) });
addVerb({ name: "modify_goals", label: "Modify goals", category: "Debug", rights: R_ADMIN, run: (p) => modifyGoals(p) });
addVerb({ name: "cmd_admin_list_open_jobs", label: "Manage Job Slots", category: "Admin", rights: R_ADMIN, run: (p) => {
  manageFreeSlots(p);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Manage Job Slots");
} });

// The right click menu: the verbs that take a mob or an atom
adminContextItems.push((p, target) => {
  const items: { label: string; verb: string; args: Record<string, unknown> }[] = [];
  const id = target.id;
  if (!p.checkRights(R_ADMIN)) return items;
  if (target instanceof Mob) {
    items.push(
      { label: "Drop Everything", verb: "cmd_admin_drop_everything", args: { id } },
      { label: "Subtle Message", verb: "cmd_admin_subtle_message", args: { id } },
      { label: "Direct Narrate", verb: "cmd_admin_direct_narrate", args: { id } },
      { label: "Godmode", verb: "cmd_admin_godmode", args: { id } },
      { label: "Rejuvenate", verb: "cmd_admin_rejuvenate", args: { id } },
      { label: "Gib", verb: "cmd_admin_gib", args: { id } },
    );
    if (isHuman(target)) items.push({ label: "Headset Message", verb: "cmd_admin_headset_message", args: { id } });
    if (isLiving(target)) items.push({ label: "Check Contents", verb: "cmd_admin_check_contents", args: { id } }, { label: "Modify Traits", verb: "modify_traits", args: { id } });
  }
  items.push(
    { label: "Local Narrate", verb: "cmd_admin_local_narrate", args: { id } },
    { label: "Explosion", verb: "cmd_admin_explosion", args: { id } },
    { label: "EM Pulse", verb: "cmd_admin_emp", args: { id } },
  );
  return items;
});
