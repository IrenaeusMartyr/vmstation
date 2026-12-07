// verbs/randomverbs.dm: the Special Verbs, Admin and Fun tab verbs. Messages to players (subtle, headset, narrates),
// godmode, mute, rejuvenate, gib, explosions and EM pulses, command reports, the shuttle, the security level,
// nukes, weather, mass zombie infection and cure, polymorph all, custom AI laws and the tip of the round.
import { escapeHtml as e } from "../engine/atom";
import type { Atom } from "../engine/atom";
import { world } from "../engine/world";
import { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import { Trait } from "../engine/traits";
import type { Player } from "../net/player";
import { playersByCkey } from "../net/room";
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
import { SSshuttle } from "../game/shuttle/emergency";
import { SSticker } from "../game/ticker";
import { SSweather, TYPES as WEATHER_TYPES } from "../game/weather";
import { zombieInfect } from "../game/mobs/zombies";
import { ZombieInfection } from "../game/mobs/zombies";
import { wabbajack } from "../game/combat/magic";
import { ionStorm, ADD_LAW_ONLY, ION_ANNOUNCE, ION_SILENT } from "../game/events/ion_storm";
import { Nuke } from "../game/antag/nukeops";
import { Mute } from "../game/speech";
import { adminTicketLog } from "./ahelp";
import { R_ADMIN, R_FUN, R_DEBUG } from "./rights";

/** RADIO_CHANNEL_CENTCOM and RADIO_CHANNEL_SYNDICATE, who a headset message can come from */
enum HeadsetSender {
  CentCom = "CentCom",
  Syndicate = "Syndicate",
}

const adminLog = (text: string) => log(LogCategory.Admin, text);
const usr = (p: Player) => (p.mob ? keyName(p.mob) : p.ckey);
/** ADMIN_LOOKUPFLW(M) without the links: the mob's key name */
const lookup = (M: Mob) => keyName(M);

/** input() as anything in GLOB.mob_list: pick a mob by name */
async function pickMob<T extends Mob = Mob>(p: Player, title: string, filter?: (m: Mob) => m is T): Promise<T | null> {
  if (!p.mob) return null;
  const mobs = [...world.mobs].filter((m): m is T => !m.destroyed && (!filter || filter(m))).sort((a, b) => a.name.localeCompare(b.name));
  const labels = mobs.map((m) => `${m.name}${m.ckey ? ` (${m.ckey})` : ""} [${m.id}]`);
  const choice = await prompts.choose(p.mob, title, labels);
  return choice === null ? null : (mobs[labels.indexOf(choice)] ?? null);
}

/** The verb's target: what was right clicked, or a pick from the mob list */
async function mobArg<T extends Mob = Mob>(p: Player, args: Record<string, unknown>, title: string, filter?: (m: Mob) => m is T): Promise<T | null> {
  if (args.id !== undefined) {
    const a = world.get(Number(args.id));
    if (a instanceof Mob && (!filter || filter(a))) return a as T;
    return null;
  }
  return pickMob(p, title, filter);
}

/** An atom right clicked, or the admin's own turf */
function atomArg(p: Player, args: Record<string, unknown>): Atom | null {
  if (args.id !== undefined) return world.get(Number(args.id)) ?? null;
  return p.mob?.getTurf() ?? null;
}

const yes = async (p: Player, question: string, title: string, buttons = ["Yes", "No"]) => (p.mob ? prompts.alert(p.mob, question, title, buttons) : null);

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
  if (M.ckey) adminTicketLog(M.ckey, msg);
}

/** cmd_admin_subtle_message(): a voice in their head */
async function subtleMessage(p: Player, M: Mob) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  messageAdmins(`${usr(p)} has started answering ${lookup(M)}'s prayer.`);
  const msg = await prompts.text(p.mob, `Subtle PM to ${M.ckey ?? M.name}`, "Message:", 1024);
  if (!msg) {
    messageAdmins(`${usr(p)} decided not to answer ${lookup(M)}'s prayer`);
    return;
  }
  M.toChat(`<i>You hear a voice in your head... <b>${e(msg)}</i></b>`);
  adminLog(`SubtlePM: ${usr(p)} -> ${keyName(M)} : ${msg}`);
  const line = `SubtleMessage: ${usr(p)} -> ${keyName(M)} : ${msg}`;
  messageAdmins(line);
  if (M.ckey) adminTicketLog(M.ckey, line);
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
}

/** cmd_admin_world_narrate() */
async function worldNarrate(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const msg = await prompts.text(p.mob, "Enter the text you wish to appear to everyone:", "Message:", 2048);
  if (!msg) return;
  for (const c of world.players) c.toChat(msg);
  adminLog(`GlobalNarrate: ${usr(p)} : ${msg}`);
  messageAdmins(`${usr(p)} Sent a global narrate`);
}

/** cmd_admin_direct_narrate() */
async function directNarrate(p: Player, target: Mob | null) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const M = target ?? (await pickMob(p, "Direct narrate to whom?", (m): m is Mob => !!m.client));
  if (!M) return;
  const msg = await prompts.text(p.mob, "Enter the text you wish to appear to your target:", "Message:", 2048);
  if (!msg) return;
  M.toChat(msg);
  adminLog(`DirectNarrate: ${usr(p)} to (${M.name}/${M.ckey}): ${msg}`);
  const line = `DirectNarrate: ${usr(p)} to (${M.name}/${M.ckey}): ${msg}`;
  messageAdmins(line);
  if (M.ckey) adminTicketLog(M.ckey, line);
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
  if (M.ckey) adminTicketLog(M.ckey, msg);
}

const MUTE_NAMES = new Map<Mute, string>([
  [Mute.IC, "IC (say and emote)"],
  [Mute.OOC, "OOC"],
  [Mute.Pray, "pray"],
  [Mute.Adminhelp, "adminhelp, admin PM and ASAY"],
  [Mute.Deadchat, "deadchat and DSAY"],
  [Mute.All, "everything"],
]);

/** cmd_admin_mute(): toggle one mute on a player, or the spam automute */
export function cmdAdminMute(by: Player | null, whom: string, muteType: Mute, automute = false) {
  const muteString = MUTE_NAMES.get(muteType);
  if (!whom || !muteString) return;
  const C = playersByCkey.get(whom);
  if (!C) return;
  if (automute) {
    C.muted |= muteType;
    adminLog(`SPAM AUTOMUTE: auto-muted ${keyName(whom)} from ${muteString}`);
    messageAdmins(`SPAM AUTOMUTE: auto-muted ${keyName(whom)} from ${muteString}.`);
    C.toChat(`You have been auto-muted from ${muteString} by the SPAM AUTOMUTE system. Contact an admin.`);
    return;
  }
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
}

/** cmd_admin_rejuvenate() */
function rejuvenate(p: Player, M: Mob) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  if (!(M instanceof Living)) {
    p.toChat("Cannot revive a ghost");
    return;
  }
  M.fullyHeal(true);
  adminLog(`${usr(p)} healed / revived ${keyName(M)}`);
  const msg = `Admin ${usr(p)} healed / revived ${lookup(M)}!`;
  messageAdmins(msg);
  if (M.ckey) adminTicketLog(M.ckey, msg);
}

/** cmd_admin_create_centcom_report() */
async function createCentcomReport(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const input = await prompts.text(p.mob, "What?", "Enter a Command Report. Ensure it makes sense IC.", 4096);
  if (!input) return;
  const confirm = await yes(p, "Do you want to announce the contents of the report to the crew?", "Announce", ["Yes", "No", "Cancel"]);
  let announceCommandReport = true;
  if (confirm === "Yes") {
    priorityAnnounce(input, "", "sound/ai/commandreport");
    announceCommandReport = false;
  } else if (confirm !== "No") return;
  printCommandReport(input, `${announceCommandReport ? "Classified " : ""}${commandName()} Update`, announceCommandReport);
  adminLog(`${usr(p)} has created a command report: ${input}`);
  messageAdmins(`${usr(p)} has created a command report`);
}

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
}

/** cmd_admin_gib_self() */
async function gibSelf(p: Player) {
  if ((await yes(p, "You sure?", "Confirm")) !== "Yes") return;
  adminLog(`${usr(p)} used gibself.`);
  messageAdmins(`${usr(p)} used gibself.`);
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
}

/** EMERGENCY_AT_LEAST_DOCKED */
const emergencyAtLeastDocked = () => !["idle", "called", "recalled"].includes(SSshuttle.mode);

/** admin_call_shuttle() */
async function adminCallShuttle(p: Player) {
  if (emergencyAtLeastDocked() || !p.checkRights(R_ADMIN)) return;
  if ((await yes(p, "You sure?", "Confirm")) !== "Yes") return;
  SSshuttle.call("", p.ckey);
  adminLog(`${usr(p)} admin-called the emergency shuttle.`);
  messageAdmins(`${usr(p)} admin-called the emergency shuttle.`);
}

/** admin_cancel_shuttle() */
async function adminCancelShuttle(p: Player) {
  if ((await yes(p, "You sure?", "Confirm")) !== "Yes") return;
  if (emergencyAtLeastDocked()) return;
  SSshuttle.recall(p.ckey);
  adminLog(`${usr(p)} admin-recalled the emergency shuttle.`);
  messageAdmins(`${usr(p)} admin-recalled the emergency shuttle.`);
}

/** toggle_random_events() */
function toggleRandomEvents(p: Player) {
  settings.game.allowedRandomEvents = !settings.game.allowedRandomEvents;
  const on = settings.game.allowedRandomEvents;
  p.toChat(on ? "Random events enabled" : "Random events disabled");
  messageAdmins(`Admin ${usr(p)} has ${on ? "enabled" : "disabled"} random events.`);
}

/** admin_change_sec_level(): the announcement only, delta does not arm anything */
async function changeSecLevel(p: Player) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  const level = await prompts.choose(p.mob, "Set Security Level", [...SEC_LEVELS]);
  if (!level) return;
  setSecurityLevel(level as SecLevel);
  adminLog(`${usr(p)} changed the security level to ${level}`);
  messageAdmins(`${usr(p)} changed the security level to ${level}`);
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
}

/** run_weather() */
async function runWeather(p: Player) {
  if (!p.isAdmin() || !p.mob) return;
  const choice = await prompts.choose(p.mob, "Weather", WEATHER_TYPES.map((t) => t.id));
  if (!choice) return;
  const z = await prompts.num(p.mob, "Z-Level", "Z-Level to target?");
  if (z === null) return;
  SSweather.run(choice, [z]);
  messageAdmins(`${usr(p)} started weather of type ${choice} on the z-level ${z}.`);
  adminLog(`${usr(p)} started weather of type ${choice} on the z-level ${z}.`);
}

/** mass_zombie_infection(): a latent tumour in every human */
async function massZombieInfection(p: Player) {
  if (!p.checkRights(R_ADMIN)) return;
  if ((await yes(p, "Please confirm you want to add latent zombie organs in all humans?", "Confirm Zombies")) !== "Yes") return;
  for (const H of world.mobs) if (H instanceof Human) zombieInfect(H, true);
  messageAdmins(`${usr(p)} added a latent zombie infection to all humans.`);
  adminLog(`${usr(p)} added a latent zombie infection to all humans.`);
}

/** mass_zombie_cure(): only the latent tumours go */
async function massZombieCure(p: Player) {
  if (!p.checkRights(R_ADMIN)) return;
  if ((await yes(p, "Please confirm you want to cure all zombies?", "Confirm Zombie Cure")) !== "Yes") return;
  for (const I of [...world.atoms.values()]) if (I instanceof ZombieInfection && I.isType("/obj/item/organ/zombie_infection/nodamage")) I.qdel();
  messageAdmins(`${usr(p)} cured all zombies.`);
  adminLog(`${usr(p)} cured all zombies.`);
}

/** polymorph_all(): the bolt of change on every living mob */
async function polymorphAll(p: Player) {
  if (!p.checkRights(R_ADMIN)) return;
  if ((await yes(p, "Please confirm you want polymorph all mobs?", "Confirm Polymorph")) !== "Yes") return;
  const mobs = [...world.mobs].filter((m): m is Living => m instanceof Living && m.stat !== 2).sort(() => Math.random() - 0.5);
  const whoDidIt = usr(p);
  messageAdmins(`${whoDidIt} started polymorphed all living mobs.`);
  adminLog(`${whoDidIt} polymorphed all living mobs.`);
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
  SSticker.tip = input;
  if (SSticker.phase !== "lobby") for (const c of world.players) c.toChat(`<span class='purple'><b>Tip of the round: </b>${e(input)}</span>`);
  messageAdmins(`${usr(p)} sent a tip of the round.`);
  adminLog(`${usr(p)} sent "${input}" as the Tip of the Round.`);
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
addVerb({ name: "show_tip", label: "Show Tip", category: "Admin", rights: R_ADMIN, run: (p) => showTip(p) });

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
    if (isLiving(target)) items.push({ label: "Check Contents", verb: "cmd_admin_check_contents", args: { id } });
  }
  items.push(
    { label: "Local Narrate", verb: "cmd_admin_local_narrate", args: { id } },
    { label: "Explosion", verb: "cmd_admin_explosion", args: { id } },
    { label: "EM Pulse", verb: "cmd_admin_emp", args: { id } },
  );
  return items;
});
