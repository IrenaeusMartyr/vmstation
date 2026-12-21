// The lobby: the original's /mob/dead/new_player. Ready up, observe, join late, open character setup
import { dataCore } from "./datacore";
import type { Player } from "../net/player";
import { S2C, type LobbyPacket } from "@vmstation/shared";
import { SSticker } from "./ticker";
import { showChoices } from "./preferences";
import { openPolls, refreshNewPolls } from "./polls";
import { escapeHtml } from "../engine/atom";
import { world } from "../engine/world";
import { Stat } from "../engine/mob";
import { settings } from "../config";
import { registerUI } from "./ui";
import { prompts } from "./input";
import { makeObserver } from "./mobs/observer";
import { SSshuttle, ShuttleMode } from "./shuttle/emergency";
import { displayTimeText } from "./util";
import { frontierGame, isFrontier } from "./frontier/mode";
import { requiredPlaytimeRemaining } from "./job_exp";
import { daysUntilOldEnough } from "./player_age";
import {
  JOBS, jobState, isJobBanned, COMMAND_POSITIONS, ENGINEERING_POSITIONS, SUPPLY_POSITIONS, NONHUMAN_POSITIONS, CIVILIAN_POSITIONS, MEDICAL_POSITIONS,
  SCIENCE_POSITIONS, SECURITY_POSITIONS,
} from "./jobs";

/** JOB_AVAILABLE and the JOB_UNAVAILABLE_* reasons */
export enum JobAvailability {
  Available,
  Generic,
  Banned,
  Playtime,
  AccountAge,
  SlotFull,
}

/** get_job_unavailable_error_message() */
export function jobUnavailableErrorMessage(retval: JobAvailability, jobtitle: string): string {
  switch (retval) {
    case JobAvailability.Available:
      return `${jobtitle} is available.`;
    case JobAvailability.Generic:
      return `${jobtitle} is unavailable.`;
    case JobAvailability.Banned:
      return `You are currently banned from ${jobtitle}.`;
    case JobAvailability.Playtime:
      return `You do not have enough relevant playtime for ${jobtitle}.`;
    case JobAvailability.AccountAge:
      return `Your account is not old enough for ${jobtitle}.`;
    case JobAvailability.SlotFull:
      return `${jobtitle} is already filled to capacity.`;
  }
}

/**
 * IsJobUnavailable(). A full Assistant job stays open to players under two weeks old (everyone, without a database to
 * tell their age), and to the others once no other job has a slot left
 */
export function isJobUnavailable(p: Player, rank: string, latejoin = false): JobAvailability {
  const job = JOBS.get(rank);
  if (!job) return JobAvailability.Generic;
  if (job.currentPositions >= job.totalPositions && job.totalPositions !== -1) {
    if (job.title !== "Assistant") return JobAvailability.SlotFull;
    // Newbies can always be assistants
    if (p.playerAge <= 14) return JobAvailability.Available;
    for (const j of JOBS.values()) if (j !== job && j.currentPositions < j.totalPositions) return JobAvailability.SlotFull;
  }
  if (isJobBanned(p, rank)) return JobAvailability.Banned;
  if (daysUntilOldEnough(p, job.minimalPlayerAge)) return JobAvailability.AccountAge;
  if (requiredPlaytimeRemaining(job, p)) return JobAvailability.Playtime;
  if (latejoin && !job.specialCheckLatejoin(p)) return JobAvailability.Generic;
  return JobAvailability.Available;
}

/** living_player_count(): players in a living body */
export function livingPlayerCount(): number {
  let n = 0;
  for (const p of world.players) if (p.mob?.isType("/mob/living") && p.mob.stat !== Stat.Dead) n++;
  return n;
}

/** The population cap the join queue goes by: the lower of the hard and extreme caps when both are set */
export function relevantPopcap(): number {
  const { hardPopcap: hpc, extremePopcap: epc } = settings.game;
  return hpc && epc ? Math.min(hpc, epc) : Math.max(hpc, epc);
}

/** close_spawn_windows() */
export function closeSpawnWindows(p: Player): void {
  for (const id of ["latechoices", "playersetup", "prefs:preferences_browser", "prefs:mob_occupation"]) p.closeWindow(id);
}

/** The end of new_player/Login(), after the message of the day and the admin notice: the soft popcap warning, and when
 * the game starts */
export function newPlayerLoginNotices(p: Player): void {
  const spc = settings.game.softPopcap;
  if (spc && livingPlayerCount() >= spc) p.toChat(`<span class='notice'><b>Server Notice:</b>\n \t ${escapeHtml(settings.game.softPopcapMessage)}</span>`);
  SSticker.scheduleLoginNotice(p);
  // Closed by the server schedule, the round waits for opening time
  if (SSticker.phase === "lobby" && !SSticker.scheduleHold()) {
    const tl = SSticker.getTimeLeft();
    const postfix = tl > 0 ? `in about ${displayTimeText(tl)}` : "soon";
    p.toChat(`Please set up your character and select "Ready". The game will start ${postfix}.`);
  }
}

/** Out of their mob and into the lobby, as a new /mob/dead/new_player with their userkey */
export function returnToLobby(p: Player): void {
  p.setMob(null);
  p.ready = false;
  p.mind = null;
  world.events.emit("enterLobby", p);
}

/** make_me_an_observer(): after a confirmation, an observer at the observer start, never to play this round */
async function makeMeAnObserver(p: Player): Promise<boolean> {
  if (!p.connected) {
    p.ready = false;
    return false;
  }
  const thisIsLikePlayingRight = await prompts.alert(p, "Are you sure you wish to observe? You will not be able to play this round!", "Player Setup", ["Yes", "No"]);
  if (!p.connected || !p.inLobby || thisIsLikePlayingRight !== "Yes") {
    p.ready = false;
    p.send(S2C.lobby, SSticker.lobbyPacket(p));
    return false;
  }
  closeSpawnWindows(p);
  p.toChat("<span class='notice'>Now teleporting.</span>");
  if (![...world.atoms.values()].some((a) => a.isType("/obj/effect/landmark/observer_start"))) p.toChat("<span class='notice'>Teleporting failed. Ahelp an admin please</span>");
  makeObserver(p);
  p.inLobby = false;
  p.mind = null;
  return true;
}

/** The departments of the latejoin menu, in the original's order, without the pAI */
const lateCategories = (): readonly (readonly string[])[] => [
  COMMAND_POSITIONS, ENGINEERING_POSITIONS, SUPPLY_POSITIONS, NONHUMAN_POSITIONS.filter((t) => t !== "pAI"), CIVILIAN_POSITIONS, MEDICAL_POSITIONS,
  SCIENCE_POSITIONS, SECURITY_POSITIONS,
];

/**
 * LateChoices(): the round's duration, the evacuation notice, and each department's open jobs, coloured and named
 * after the first job in it (so the supply jobs, led by the Head of Personnel, show the Head of Personnel's colour)
 */
export function lateChoicesData(p: Player): NonNullable<LobbyPacket["lateJoin"]> {
  let notice: string | null = null;
  if (SSshuttle.emergency) {
    if (SSshuttle.mode === ShuttleMode.Escape) notice = "The station has been evacuated.";
    else if (SSshuttle.mode === ShuttleMode.Call && !SSshuttle.canRecall()) notice = "The station is currently undergoing evacuation procedures.";
  }
  for (const prioritizedJob of [...jobState.prioritizedJobs]) if (prioritizedJob.currentPositions >= prioritizedJob.totalPositions) jobState.prioritizedJobs.delete(prioritizedJob);
  return {
    roundDuration: displayTimeText(world.time - SSticker.roundStartTime),
    notice,
    categories: lateCategories().map((category) => {
      const head = JOBS.get(category[0]);
      return {
        name: head?.expTypeDepartment ?? "",
        color: head?.selectionColor ?? "#ffffff",
        jobs: category
          .map((t) => JOBS.get(t))
          .filter((j): j is NonNullable<typeof j> => !!j && isJobUnavailable(p, j.title, true) === JobAvailability.Available)
          .map((j) => ({ title: j.title, filled: j.currentPositions, command: COMMAND_POSITIONS.includes(j.title), priority: jobState.prioritizedJobs.has(j) })),
      };
    }),
  };
}

/** Opens the latejoin menu */
export function lateChoices(p: Player): void {
  p.send(S2C.lobby, { ...SSticker.lobbyPacket(p), openLateChoices: true });
}

/** Topic()'s late_join: the round must be under way, and past the popcap there's a queue, admins excepted */
function lateJoin(p: Player, override: boolean): void {
  if (SSticker.phase !== "playing") {
    p.toChat("<span class='danger'>The round is either not ready, or has already finished...</span>");
    return;
  }
  // late_join=override is the link the queue sends to whoever is at its front: from anyone else it is only a late_join
  if (override && (p.isAdmin() || p === SSticker.queuedPlayers[0])) return lateChoices(p);
  const relevantCap = relevantPopcap();
  if (SSticker.queuedPlayers.length || (relevantCap && livingPlayerCount() >= relevantCap && !p.isAdmin())) {
    p.toChat(`<span class='danger'>${escapeHtml(settings.game.hardPopcapMessage)}</span>`);
    const queuePosition = SSticker.queuedPlayers.indexOf(p) + 1;
    if (queuePosition === 1) p.toChat("<span class='notice'>You are next in line to join the game. You will be notified when a slot opens up.</span>");
    else if (queuePosition) p.toChat(`<span class='notice'>There are ${queuePosition - 1} players in front of you in the queue to join the game.</span>`);
    else {
      SSticker.queuedPlayers.push(p);
      p.toChat(`<span class='notice'>You have been added to the queue to join the game. Your position in queue is ${SSticker.queuedPlayers.length}.</span>`);
    }
    return;
  }
  lateChoices(p);
}

export function lobbyAction(p: Player, action: string, payload: Record<string, unknown>) {
  if (!p.inLobby) return;
  // new_player_panel() runs its new polls query again on every Topic
  void refreshNewPolls(p);
  if (isFrontier() && frontierGame.musterAction(p, action, payload)) return;
  switch (action) {
    case "ready": {
      // Ready and Not Ready only count before the round; Observe goes straight to the observer's confirmation
      const state = payload.state === "ready" || payload.state === "observe" ? payload.state : "notready";
      if (SSticker.phase === "lobby") p.ready = state === "ready";
      if (state === "observe") {
        p.ready = false;
        void makeMeAnObserver(p);
        return;
      }
      p.send(S2C.lobby, SSticker.lobbyPacket(p));
      return;
    }
    case "late_join":
      lateJoin(p, payload.override === true);
      return;
    case "join":
      // The muster board is the only way aboard on the frontier: it keeps the crews even
      if (isFrontier()) return;
      if (typeof payload.job === "string") void SSticker.joinLate(p, payload.job);
      return;
    case "setup":
      showChoices(p);
      return;
    case "manifest":
      p.openWindow({
        id: "manifest",
        kind: "html",
        title: "Crew Manifest",
        width: 387,
        height: 420,
        data: { html: `<html><body><h4>Crew Manifest</h4>${dataCore.getManifest(false, true)}` },
      });
      return;
    case "polls":
      void openPolls(p);
      return;
    case "refresh":
      p.send(S2C.lobby, SSticker.lobbyPacket(p));
      return;
  }
}

// The queue's ">>Join Game<<" chat link
registerUI("newplayer", (p, action, params) => lobbyAction(p, action, params));
