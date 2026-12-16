// Check Antagonists (modules/admin/check_antagonists.dm): the Round Status window. The game mode, round duration and
// emergency shuttle with their controls, the continuous round settings, the player counts, and every antagonist
// grouped by team and then by round end category, with the mode's own antagonists at the top
import { traitorPanel } from "./traitor_panel";
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import { Stat } from "../engine/mob";
import type { Player } from "../net/player";
import { playersByUserkey } from "../net/room";
import { addVerb } from "../game/verbs";
import { registerUI, handleUIAction } from "../game/ui";
import { SSticker, reboot } from "../game/ticker";
import { SSshuttle, ShuttleMode } from "../game/shuttle/emergency";
import { gameOptions } from "../game/gamemodes/game_options";
import { AntagDatum, AntagTeam, allAntags } from "../game/antag/antag";
import { Observer } from "../game/mobs/observer";
import { isCentcomLevel } from "../game/levels";
import { messageAdmins, messageAdminsHtml, minorAnnounce } from "../game/announce";
import { secretsHooks } from "./secrets";
import { displayTimeText } from "../game/util";
import { log, LogCategory } from "../log";
import { R_ADMIN, R_SERVER } from "./rights";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { checkTeams } from "./team_panel";
import { prompts } from "../game/input";

const WINDOW = "checkantags:panel";

/** The rights each action needs, from the original Topic() checks. Actions missing here are refused */
const ACTION_RIGHTS: Record<string, number> = {
  refresh: R_ADMIN, pp: R_ADMIN, vv: 0, vvmind: 0, follow: 0, pm: 0, objectives: R_ADMIN,
  call_shuttle: R_ADMIN, edit_shuttle_time: R_SERVER, toggle_continuous: R_ADMIN, toggle_midround_antag: R_ADMIN,
  alter_midround_time_limit: R_ADMIN, alter_midround_life_limit: R_ADMIN, toggle_noncontinuous_behavior: R_ADMIN,
  end_round: R_ADMIN, delay_round_end: R_SERVER, ctf_toggle: R_ADMIN, rebootworld: R_SERVER, check_teams: R_ADMIN,
};

/** A link back to this window's handler */
function link(act: string, text: string, params: Record<string, unknown> = {}, extra = ""): string {
  return `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${text}</a>`;
}

/** The roundend_category sort (cmp_antag_category) */
function compareCategory(a: AntagDatum, b: AntagDatum): number {
  return a.roundendCategory < b.roundendCategory ? -1 : a.roundendCategory > b.roundendCategory ? 1 : 0;
}

/** build_antag_listing(): team sections, then the solo antagonists grouped by category; gamemode heroes go first */
export function buildAntagListing(): string {
  const sections: string[] = [];
  const prioritySections: string[] = [];
  const teams = new Set<AntagTeam>();
  let antagonists: AntagDatum[] = [];
  for (const A of allAntags) {
    if (!A.owner) continue;
    const team = A.getTeam();
    if (team) teams.add(team);
    antagonists.push(A);
  }
  for (const T of teams) {
    antagonists = antagonists.filter((X) => X.getTeam() !== T);
    (T.isGamemodeHero() ? prioritySections : sections).push(T.antagListingEntry());
  }
  // A stable sort, like sortTim
  antagonists.sort(compareCategory);
  let current: string[] = [];
  antagonists.forEach((antag, i) => {
    const next = antagonists[i + 1];
    if (!current.length) current.push(`<b>${e(capitalize(antag.roundendCategory))}</b><br>`, "<table cellspacing=5>");
    current.push(antag.antagListingEntry());
    if (!next || next.roundendCategory !== antag.roundendCategory) {
      current.push("</table>");
      (antag.isGamemodeHero() ? prioritySections : sections).push(current.join(""));
      current = [];
    }
  });
  return [...prioritySections, ...sections].join("<br>");
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The emergency shuttle's ETA as minutes:seconds, linking to the timer editor */
function shuttleEta(): string {
  const timeleft = SSshuttle.timeLeft();
  return `ETA: ${link("edit_shuttle_time", `${Math.floor(timeleft / 60) % 60}:${String(timeleft % 60).padStart(2, "0")}`)}<BR>`;
}

/** The player counts at the bottom of the round status */
function playerCounts(): string {
  const connected = world.players.size;
  let lobby = 0;
  for (const p of world.players) if (!p.mob) lobby++;
  let observers = 0;
  let observersConnected = 0;
  let living = 0;
  let livingConnected = 0;
  let livingAntagonist = 0;
  let brains = 0;
  let other = 0;
  let livingSkipped = 0;
  let drones = 0;
  for (const M of world.mobs) {
    if (!M.userkey || M.destroyed) continue;
    const isBrain = M.isType("/mob/living/brain");
    if (M.stat !== Stat.Dead && M.mind && !isBrain && !(M instanceof Observer)) {
      if (M.isType("/mob/living/simple_animal/drone")) {
        drones++;
        continue;
      }
      if (isCentcomLevel(M.z)) {
        livingSkipped++;
        continue;
      }
      living++;
      if (M.mind.isAntag()) livingAntagonist++;
      if (M.client) livingConnected++;
    } else if (M.stat === Stat.Dead || M instanceof Observer) {
      observers++;
      if (M.client) observersConnected++;
    } else if (isBrain) {
      brains++;
    } else {
      other++;
    }
  }
  let out = `<BR><b><font color='blue' size='3'>Players:|${connected - lobby} ingame|${connected} connected|${lobby} lobby|</font></b>`;
  out += `<BR><b><font color='green'>Living Players:|${livingConnected} active|${living - livingConnected} disconnected|${livingAntagonist} antagonists|</font></b>`;
  out += `<BR><b><font color='#bf42f4'>SKIPPED [On centcom Z-level]: ${livingSkipped} living players|${drones} living drones|</font></b>`;
  out += `<BR><b><font color='red'>Dead/Observing players:|${observersConnected} active|${observers - observersConnected} disconnected|${brains} brains|</font></b>`;
  if (other) out += `<BR><span class='userdanger'>${other} players in invalid state or the statistics code is bugged!</span>`;
  return out;
}

/** check_antagonists(): the Round Status page */
export function roundStatusHtml(): string | null {
  const mode = SSticker.mode;
  if (SSticker.phase !== "playing" || !mode) return null;
  const tag = mode.configTag;
  const dat: string[] = ["<h1><B>Round Status</B></h1>"];
  if (mode.replacementMode) {
    dat.push(`Former Game Mode: <B>${e(mode.name)}</B><BR>`, `Replacement Game Mode: <B>${e(mode.replacementMode.name)}</B><BR>`);
  } else {
    dat.push(`Current Game Mode: <B>${e(mode.name)}</B><BR>`);
  }
  dat.push(`Round Duration: <B>${displayTimeText((Date.now() - SSticker.roundStartedAt) / 100)}</B><BR>`, "<B>Emergency shuttle</B><BR>");
  if (SSshuttle.mode === ShuttleMode.Idle || SSshuttle.mode === ShuttleMode.Recall) {
    dat.push(`${link("call_shuttle", "Call Shuttle", { which: 1 })}<br>`);
  } else if (SSshuttle.mode === ShuttleMode.Call) {
    dat.push(shuttleEta(), `${link("call_shuttle", "Send Back", { which: 2 })}<br>`);
  } else {
    dat.push(shuttleEta());
  }
  const continuous = gameOptions.continuous.has(tag);
  const midround = gameOptions.midroundAntag.has(tag);
  dat.push("<B>Continuous Round Status</B><BR>", link("toggle_continuous", continuous ? "Continue if antagonists die" : "End on antagonist death"));
  dat.push(continuous ? `, ${link("toggle_midround_antag", midround ? "creating replacement antagonists" : "not creating new antagonists")}<BR>` : "<BR>");
  if (midround) {
    dat.push(`Time limit: ${link("alter_midround_time_limit", `${gameOptions.midroundAntagTimeCheck} minutes into round`, {}, " data-prompt='Enter new maximum time'")}<BR>`);
    dat.push(`Living crew limit: ${link("alter_midround_life_limit", `${gameOptions.midroundAntagLifeCheck * 100}% of crew alive`, {}, " data-prompt='Enter new life ratio'")}<BR>`);
    dat.push(`If limits past: ${link("toggle_noncontinuous_behavior", mode.roundEndsWithAntagDeath ? "End The Round" : "Continue As Extended")}<BR>`);
  }
  dat.push(`${link("end_round", "End Round Now")}<br>`);
  const delayExtra = SSticker.delayEnd
    ? ` data-confirm='${e(`Really cancel current round end delay? The reason for the current delay is: "${SSticker.adminDelayNotice ?? ""}"`)}'`
    : " data-prompt='Enter a reason for delaying the round end'";
  dat.push(`${link("delay_round_end", SSticker.delayEnd ? "End Round Normally" : "Delay Round End", {}, delayExtra)}<br>`);
  dat.push(`${link("ctf_toggle", "Enable/Disable CTF")}<br>`, `${link("rebootworld", "Reboot World", {}, " data-confirm='Reboot the world?'")}<br>`, link("check_teams", "Check Teams"));
  dat.push(playerCounts(), "<br><br>", buildAntagListing());
  return dat.join("");
}

/** Opens (or refreshes) the Round Status window */
export function checkAntagonists(p: Player): void {
  const html = roundStatusHtml();
  if (html === null) {
    p.toChat("<span class='warning'>The game hasn't started yet!</span>");
    return;
  }
  p.openWindow({ id: WINDOW, kind: "browse", title: "Round Status", width: 500, height: 500, data: { html: `${link("refresh", "Refresh")}<br>${html}` } });
}

/** A Yes/No question in its own window, standing in for alert() */
function confirm(p: Player, question: string, act: string, step: number): void {
  const html = `<p>${e(question)}</p>${link(act, "Yes", { step })} &middot; ${link(act, "No", { step: -1 })}`;
  p.openWindow({ id: "checkantags:confirm", kind: "browse", title: "Confirmation", width: 420, height: 160, data: { html } });
}

/** The variables of a mind without a body, for the name link of a destroyed antagonist */
function viewMind(p: Player, antag: AntagDatum): void {
  const mind = antag.owner;
  if (!mind) return;
  const rows = Object.entries(mind)
    .filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v))
    .map(([k, v]) => `<tr><td>${e(k)}</td><td>${e(String(v))}</td></tr>`);
  p.openWindow({ id: `checkantags:mind:${antag.id}`, kind: "browse", title: `VV: ${mind.name ?? "mind"}`, width: 480, height: 520, data: { html: `<table>${rows.join("")}</table>` } });
}

function adminNotice(text: string): void {
  messageAdminsHtml(`<span class='adminnotice'>${text}</span>`);
}

registerUI("checkantags", async (p, action, params) => {
  if (!p.isAdmin()) return;
  const need = ACTION_RIGHTS[action];
  if (need === undefined || !p.checkRights(need)) {
    p.toChat("<span class='warning'>You do not have the rights to do that.</span>");
    return;
  }
  const mode = SSticker.mode;
  const who = e(p.key);
  const antag = params.antag !== undefined ? allAntags.find((A) => A.id === Number(params.antag)) : undefined;
  switch (action) {
    case "refresh":
      break;
    case "pp":
    case "vv":
    case "follow":
      await handleUIAction(p, "admin", action, { id: params.id });
      return;
    case "pm": {
      const userkey = String(params.userkey ?? "");
      if (!playersByUserkey.get(userkey)) {
        p.toChat("<span class='warning'>They are not connected.</span>");
        return;
      }
      await handleUIAction(p, "admin", "pm", { userkey, text: params.value });
      return;
    }
    case "vvmind":
      if (antag) viewMind(p, antag);
      return;
    case "objectives":
      // The traitor Topic: its own round start check, then the owner's traitor panel
      if (!SSticker.hasRoundStarted()) {
        p.toChat("The game hasn't started yet!");
        return;
      }
      if (antag?.owner) traitorPanel(p, antag.owner);
      return;
    case "call_shuttle": {
      if (SSshuttle.mode !== ShuttleMode.Idle && SSshuttle.mode !== ShuttleMode.Call && SSshuttle.mode !== ShuttleMode.Recall) return;
      if (Number(params.which) === 2) {
        // Sending back anything but a called shuttle does nothing, though it's logged as a call
        const called = SSshuttle.mode === ShuttleMode.Call;
        SSshuttle.cancel(null);
        log(LogCategory.Admin, called ? `${p.key} sent the Emergency Shuttle back.` : `${p.key} called the Emergency Shuttle.`);
        adminNotice(called ? `${who} sent the Emergency Shuttle back.` : `${who} called the Emergency Shuttle to the station.`);
      } else {
        SSshuttle.request(null, "", false);
        log(LogCategory.Admin, `${p.key} called the Emergency Shuttle.`);
        adminNotice(`${who} called the Emergency Shuttle to the station.`);
      }
      break;
    }
    case "edit_shuttle_time": {
      const timer = Number(params.value);
      if (!timer) return;
      SSshuttle.setTimer(timer * 10);
      log(LogCategory.Admin, `${p.key} edited the Emergency Shuttle's timeleft to ${timer} seconds.`);
      minorAnnounce(`The emergency shuttle will reach its destination in ${SSshuttle.timeLeft(600)} minutes.`);
      adminNotice(`${who} edited the Emergency Shuttle's timeleft to ${timer} seconds.`);
      break;
    }
    case "toggle_continuous":
      if (!mode) return;
      if (gameOptions.continuous.has(mode.configTag)) gameOptions.continuous.delete(mode.configTag);
      else gameOptions.continuous.add(mode.configTag);
      adminNotice(`${who} toggled the round to ${gameOptions.continuous.has(mode.configTag) ? "continue if all antagonists die" : "end with the antagonists"}.`);
      break;
    case "toggle_midround_antag":
      if (!mode) return;
      if (gameOptions.midroundAntag.has(mode.configTag)) gameOptions.midroundAntag.delete(mode.configTag);
      else gameOptions.midroundAntag.add(mode.configTag);
      adminNotice(`${who} toggled the round to ${gameOptions.midroundAntag.has(mode.configTag) ? "use" : "skip"} the midround antag system.`);
      break;
    case "alter_midround_time_limit": {
      const timer = Number(params.value);
      if (!timer) return;
      gameOptions.midroundAntagTimeCheck = timer;
      adminNotice(`${who} edited the maximum midround antagonist time to ${timer} minutes.`);
      break;
    }
    case "alter_midround_life_limit": {
      const ratio = Number(params.value);
      if (!ratio) return;
      gameOptions.midroundAntagLifeCheck = ratio / 100;
      adminNotice(`${who} edited the midround antagonist living crew ratio to ${ratio}% alive.`);
      break;
    }
    case "toggle_noncontinuous_behavior":
      if (!mode) return;
      mode.roundEndsWithAntagDeath = !mode.roundEndsWithAntagDeath;
      adminNotice(`${who} edited the midround antagonist system to ${mode.roundEndsWithAntagDeath ? "end the round" : "continue as extended"} upon failure.`);
      break;
    case "end_round": {
      // Two confirmations, like the original pair of alerts
      const step = Number(params.step ?? 0);
      p.closeWindow("checkantags:confirm");
      if (step === 0) {
        adminNotice(`${who} is considering ending the round.`);
        confirm(p, "This will end the round, are you SURE you want to do this?", "end_round", 1);
      } else if (step === 1) {
        confirm(p, "Final Confirmation: End the round NOW?", "end_round", 2);
      } else if (step === 2) {
        adminNotice(`${who} has ended the round.`);
        SSticker.forceEnding = true;
      } else {
        adminNotice(`${who} decided against ending the round.`);
      }
      return;
    }
    case "delay_round_end": {
      if (!SSticker.delayEnd) {
        if (typeof params.value !== "string") return;
        SSticker.adminDelayNotice = params.value;
      } else {
        SSticker.adminDelayNotice = null;
      }
      SSticker.delayEnd = !SSticker.delayEnd;
      const msg = `${SSticker.delayEnd ? "delayed" : "undelayed"} the round end ${SSticker.delayEnd ? `for reason: ${SSticker.adminDelayNotice}` : "."}`;
      log(LogCategory.Admin, `${p.key} ${msg}`);
      messageAdminsHtml(`${who} ${e(msg)}`);
      // Undelayed after the standard reboot would have happened
      if (!SSticker.delayEnd) SSticker.standardReboot();
      break;
    }
    case "ctf_toggle":
      if (!secretsHooks.toggleCtf) {
        p.toChat("Capture the flag isn't available.");
        return;
      }
      secretsHooks.toggleCtf(p);
      break;
    case "check_teams":
      await checkTeams(p);
      return;
    case "rebootworld":
      if (p.mob && (await prompts.alert(p.mob, "Are you sure you want to reboot the server?", "Confirm Reboot", ["Yes", "No"])) === "Yes") await restartWorld(p);
      return;
    default:
      return;
  }
  checkAntagonists(p);
});

addVerb({ name: "check_antagonists", label: "Check Antagonists", category: "Admin", rights: R_ADMIN, run: (p) => {
  checkAntagonists(p);
  log(LogCategory.Admin, `${p.key} checked antagonists.`);
  if (!(p.mob instanceof Observer) && (SSticker.phase === "playing" || SSticker.phase === "ending")) messageAdmins(`${p.key} checked antagonists.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Check Antagonists");
} });

const RESTART_OPTIONS = ["Regular Restart", "Hard Restart (No Delay/Feeback Reason)", "Hardest Restart (No actions, just reboot)"];

/**
 * restart(): Reboot World. A regular restart goes through the ticker's reboot after a second; the original's hard
 * restart option is listed under a different name than it checks for, so picking it does nothing
 */
export async function restartWorld(p: Player) {
  const usr = p.mob;
  if (!usr || !p.isAdmin()) return;
  if (SSticker.adminDelayNotice && (await prompts.alert(usr, `Are you sure? An admin has already delayed the round end for the following reason: ${SSticker.adminDelayNotice}`, "Confirmation", ["Yes", "No"])) !== "Yes") return;
  const result = await prompts.choose(usr, "World Reboot: Select reboot method", RESTART_OPTIONS);
  if (!result) return;
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Reboot World");
  const initBy = `Initiated by ${p.key}.`;
  switch (result) {
    case "Regular Restart":
      void SSticker.reboot(initBy, `admin reboot - by ${p.key} `, 10, true);
      break;
    case "Hard Restart (No Delay, No Feeback Reason)":
      world.broadcast(`World reboot - ${e(initBy)}`);
      reboot();
      break;
    case "Hardest Restart (No actions, just reboot)":
      world.broadcast(`Hard world reboot - ${e(initBy)}`);
      reboot(true);
      break;
  }
}
