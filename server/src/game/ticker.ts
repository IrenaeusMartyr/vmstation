// SSticker. The round lifecycle: lobby countdown -> setup -> playing -> round end -> reboot
import { rollSyndicateCodewords } from "./antag/codewords";
import { setUplinkModeSource } from "./uplink/uplink_items";
import { stationName } from "./station_name";
import { S2C, type LobbyPacket, ChatType } from "@vmstation/shared";
import { cluwnify } from "./cluwne";
import { Subsystem, Master } from "../controllers/master";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { settings } from "../config";
import { log, info, setRoundLog, LogCategory } from "../log";
import type { Player } from "../net/player";
import { divideOccupations, JOBS, jobList, jobAvailableTo, spawnPointFor, equipForJob, resetJobs, validateRequiredJobs } from "./jobs";
import { Human } from "./mobs/human";
import type { Turf } from "../engine/turf";
import { makeObserver } from "./mobs/observer";
import { applyPrefsToHuman } from "./preferences";
import { englishList, pick, timeText } from "./util";
import { stringsFile } from "./strings";
import type { GameMode, NewsReport } from "./gamemodes/game_mode";
import { bindRoundState } from "./gamemodes/round_state";
import { Mind, minds } from "./mind";
import { gameOptions } from "./gamemodes/game_options";
import { SSshuttle } from "./shuttle/emergency";
import { db } from "../database/db";
import { antagReport } from "./antag/antag";
import { spawnSilicon } from "./mobs/silicon";
import { Stat } from "../engine/mob";
import { deadchatBroadcast } from "./speech";

export type Phase = "lobby" | "setup" | "playing" | "ending";

class TickerSubsystem extends Subsystem {
  override name = "ticker";
  override wait = 10;
  override priority = 10;
  phase: Phase = "lobby";
  /** ms when the round starts (lobby) */
  startAt = 0;
  roundId = 0;
  roundStartedAt = 0;
  mode: GameMode | null = null;
  /** What admins forced (a mode's config tag), or "secret" (GLOB.master_mode) */
  modeChoice = "secret";
  /** A secret round reveals nothing about its mode (hide_mode) */
  hideMode = false;
  /** An admin ended the round (force_ending) */
  forceEnding = false;
  /** SSticker.setup_done: the mode's post_setup() has run */
  setupDone = false;
  /** SSticker.mode_result and news_report, set as the round ends */
  modeResult = "undefined";
  newsReport: NewsReport | null = null;
  /** GLOB.joined_player_list: the ckeys of everyone who joined the round */
  readonly joinedPlayers = new Set<string>();
  delayed = false;
  /** admin_delay_notice: why an admin delayed the round end */
  adminDelayNotice: string | null = null;
  /** The title screen image url (admins can swap it) */
  titleScreen: string | null = null;
  tip = "";
  endedAt = 0;
  rebootAt = 0;
  manifest: { name: string; job: string; department: string }[] = [];

  override init() {
    rollSyndicateCodewords();
    // Uplink stock depends on the round's game mode
    setUplinkModeSource(() => this.mode?.type ?? null);
    this.startAt = Date.now() + settings.server.lobbyCountdownSeconds * 1000;
    this.tip = randomTip();
    const ticker = this;
    bindRoundState({
      get setupDone() {
        return ticker.setupDone;
      },
      settingUp: () => ticker.phase === "setup",
      roundInProgress: () => ticker.phase === "playing",
      joinedPlayers: this.joinedPlayers,
      roundStartTime: () => ticker.roundStartedAt,
      forceEnding: () => ticker.forceEnding,
      stationWasNuked: () => !!ticker.mode?.stationWasNuked,
    });
  }

  override fire() {
    const now = Date.now();
    switch (this.phase) {
      case "lobby":
        if (!this.delayed && now >= this.startAt) this.setupRound();
        this.broadcastLobby();
        break;
      case "playing":
        this.mode?.process();
        if (this.mode?.checkFinished(this.forceEnding)) this.endRound("The round has ended.");
        if (world.tick % 200 === 0) this.broadcastLobby();
        break;
      case "ending":
        if (now >= this.rebootAt && !this.delayed) reboot("Round ended");
        break;
    }
  }

  lobbyPacket(p: Player): LobbyPacket {
    return {
      phase: this.phase,
      timeLeft: this.phase === "lobby" ? Math.max(0, Math.round((this.startAt - Date.now()) / 1000)) : 0,
      players: [...world.players].filter((x) => x.connected).length,
      ready: p.ready,
      readyState: p.ready ? "ready" : p.readyObserve ? "observe" : "notready",
      lateJoin: this.phase === "playing" ? lateJoinData(p, this.roundStartedAt) : undefined,
      roundId: this.roundId,
      map: world.levelsWithTrait("station")[0]?.name ?? "?",
      mode: this.phase === "lobby" || this.hideMode || !this.mode ? "secret" : this.mode.name,
      titleScreen: this.titleScreen ?? undefined,
      canJoinLate: this.phase === "playing",
      jobs: this.phase === "playing"
        ? jobList().filter((j) => !j.silicon || j.title === "Cyborg").map((j) => ({
            id: j.title, title: j.title, slots: j.totalPositions, filled: j.currentPositions, department: j.department, banned: jobAvailableTo(j, p) ?? undefined,
          }))
        : undefined,
    };
  }

  broadcastLobby() {
    for (const p of world.players) if (p.inLobby && p.connected) p.send(S2C.lobby, this.lobbyPacket(p));
  }

  async setupRound() {
    this.phase = "setup";
    // players who chose Observe in the lobby become observers as the round starts
    for (const p of [...world.players]) if (p.inLobby && p.readyObserve && p.connected) {
      p.readyObserve = false;
      this.observe(p);
    }
    const ready = [...world.players].filter((p) => p.inLobby && p.ready && p.connected);
    // new_player/Login(): every readied player has a mind for the mode to give roles to
    for (const p of ready) {
      if (p.mind) continue;
      p.mind = new Mind(p.ckey);
      minds.push(p.mind);
    }
    world.broadcast(`<span class='boldannounce'>Starting game...</span>`);
    // Loaded here rather than with the ticker: the modes bring in most of the game
    const modes = await import("./gamemodes/game_mode");
    const runnable = modes.runnableModes(ready);
    const mode = this.chooseMode(ready, runnable, modes);
    if (!mode) return this.revertToLobby(ready);
    this.mode = mode;
    // Choose the antagonists, then hand out the jobs
    let canContinue = mode.preSetup();
    const jobs = divideOccupations(ready);
    const jobError = validateRequiredJobs(mode.requiredJobs);
    if (jobError) {
      mode.setupError = jobError;
      canContinue = false;
    }
    if (!canContinue) {
      log(LogCategory.Game, `${mode.name} failed pre_setup, cause: ${mode.setupError}`);
      world.broadcast(`<b>Error setting up ${escapeHtml(this.modeChoice)}.</b> Reverting to pre-game lobby.`);
      mode.qdel();
      this.mode = null;
      return this.revertToLobby(ready);
    }
    this.roundId = (await db.newRound()) || this.roundId + 1;
    setRoundLog(this.roundId);
    info(`setting up round ${this.roundId} with ${ready.length} ready players, mode ${mode.name}`);
    log(LogCategory.Game, `round ${this.roundId} starting, mode ${mode.name}`);
    if (this.hideMode) {
      const possibilities = [...new Set(runnable.map(([M]) => M.name))].sort();
      world.broadcast(`<b>The gamemode is: secret!<br>Possibilities:</b> ${escapeHtml(englishList(possibilities))}`);
    } else mode.announce();
    for (const [p, title] of jobs) this.spawnCrew(p, title, false);
    // Players the mode gave a role of its own (wizards, operatives) start where it put them
    for (const p of ready) {
      const mind = p.mind;
      if (jobs.has(p) || !mind?.assignedRole) continue;
      this.spawnPreassigned(p, mode.preassignedSpawnPoint(mind) ?? spawnPointFor("Assistant", true));
    }
    for (const p of ready) {
      if (!p.inLobby) continue;
      p.mind = null;
      p.toChat("<span class='warning'>You couldn't get any of your preferred jobs, so you're staying in the lobby.</span>");
    }
    this.phase = "playing";
    this.roundStartedAt = Date.now();
    world.events.emit("roundStart");
    world.broadcast(`<span class='notice'><b>Welcome to ${escapeHtml(stationName())}, enjoy your stay!</b></span>`);
    // PostSetup()
    mode.postSetup();
    this.setupDone = true;
    this.broadcastLobby();
  }

  /** The mode secret or an admin picked, or null when none can start */
  private chooseMode(ready: Player[], runnable: [GameMode, number][], modes: typeof import("./gamemodes/game_mode")): GameMode | null {
    this.hideMode = this.modeChoice === "secret";
    if (this.hideMode) {
      if (!runnable.length) {
        world.broadcast("<b>Unable to choose playable game mode.</b> Reverting to pre-game lobby.");
        return null;
      }
      return modes.pickWeighted(runnable);
    }
    const mode = modes.pickMode(this.modeChoice);
    if (mode.canStart(ready)) return mode;
    world.broadcast(`<b>Unable to start ${escapeHtml(mode.name)}.</b> Not enough players, ${mode.requiredPlayers} players and ${mode.requiredEnemies} eligible antagonists needed. Reverting to pre-game lobby.`);
    mode.qdel();
    return null;
  }

  /** Setup failed: everyone keeps waiting in the lobby for another countdown */
  private revertToLobby(ready: Player[]): void {
    resetJobs();
    for (const p of ready) p.mind = null;
    this.phase = "lobby";
    this.startAt = Date.now() + settings.server.lobbyCountdownSeconds * 1000;
    this.broadcastLobby();
  }

  /** A player whose role came from the game mode rather than a job: a plain body at the mode's spawn point */
  private spawnPreassigned(p: Player, t: Turf | null): Human | null {
    if (!t) return null;
    const h = world.spawn<Human>("/mob/living/carbon/human", t);
    applyPrefsToHuman(h, p);
    p.inLobby = false;
    p.ready = false;
    this.joinedPlayers.add(p.ckey);
    p.setMob(h);
    h.updateName();
    p.send(S2C.lobby, this.lobbyPacket(p));
    return h;
  }

  /** spawn a player as a crewmember. Used at roundstart and for latejoin */
  spawnCrew(p: Player, title: string, latejoin: boolean): Human | null {
    const job = JOBS.get(title);
    if (!job) return null;
    // cluwne banned folks always come in on the arrivals shuttle, whatever job they rolled
    const cluwne = p.cluwneUntil > Date.now();
    const t = cluwne ? spawnPointFor(title, true) : spawnPointFor(title, latejoin);
    if (job.silicon && !cluwne) {
      if (!t) return null;
      // special_check_latejoin(): an AI joining late needs a networked core to download into
      if (latejoin && title === "AI" && !aiLatejoinPossible()) return null;
      p.inLobby = false;
      p.ready = false;
      this.joinedPlayers.add(p.ckey);
      const s = spawnSilicon(p, title, t);
      if (latejoin && title === "AI") world.events.emit("aiLatejoined", s);
      job.currentPositions += latejoin ? 1 : 0;
      this.manifest.push({ name: p.mob?.name ?? title, job: title, department: job.department });
      p.send(S2C.lobby, this.lobbyPacket(p));
      return null;
    }
    if (!t) return null;
    const h = world.spawn<Human>("/mob/living/carbon/human", t);
    applyPrefsToHuman(h, p);
    p.inLobby = false;
    p.ready = false;
    this.joinedPlayers.add(p.ckey);
    p.setMob(h);
    if (p.cluwneUntil > Date.now()) {
      // cluwne banned. No job for you. Only honk
      cluwnify(h, p);
    } else {
      equipForJob(h, job, p);
      if (latejoin) job.currentPositions++;
    }
    h.updateName();
    this.manifest.push({ name: h.realName, job: title, department: job.department });
    // data_core.manifest_inject(): the crew records objectives pick their targets from
    if (h.mind) {
      h.mind.hasCrewRecord = true;
      h.mind.lateJoiner = latejoin;
    }
    p.toChat(`<b>You are the ${escapeHtml(title)}.</b><br><b>As the ${escapeHtml(title)} you answer directly to ${escapeHtml(job.supervisors)}. Special circumstances may change this.</b>`);
    if (latejoin) {
      world.events.emit("latejoin", h, job);
      // QueueAnnounce(): held until the arrivals shuttle docks (shuttle/arrivals.ts)
      world.events.emit("queueArrivalAnnounce", h, title, job.isHead);
      this.latejoinAntagChance(h);
    }
    p.send(S2C.lobby, this.lobbyPacket(p));
    return h;
  }

  /** Latejoiners may become antagonists, unless the shuttle is more than halfway here */
  private latejoinAntagChance(h: Human): void {
    if (!gameOptions.allowLatejoinAntagonists || !this.mode) return;
    const shuttle = SSshuttle.mode;
    if (shuttle === "recalled" || shuttle === "idle") this.mode.makeAntagChance(h);
    else if (shuttle === "called" && SSshuttle.timeLeft() * 10 > SSshuttle.callTime() * 0.5) this.mode.makeAntagChance(h);
  }

  joinLate(p: Player, title: string) {
    if (this.phase !== "playing") {
      p.toChat("<span class='warning'>The round hasn't started yet!</span>");
      return;
    }
    if (!p.inLobby) return;
    const job = JOBS.get(title);
    if (!job) return;
    const why = jobAvailableTo(job, p);
    if (why) {
      p.toChat(`<span class='warning'>You can't join as ${escapeHtml(title)}: ${escapeHtml(why)}</span>`);
      return;
    }
    if (job.totalPositions >= 0 && job.currentPositions >= job.totalPositions) {
      p.toChat(`<span class='warning'>${escapeHtml(title)} is full!</span>`);
      return;
    }
    const crew = this.spawnCrew(p, title, true);
    if (crew) deadchatBroadcast(` (${title}) has arrived on the station at ${crew.getTurf()?.area.name ?? "?"}.`, crew.realName, { follow: crew, type: "arrivalrattle" });
  }

  observe(p: Player) {
    if (!p.inLobby) return;
    p.toChat("<span class='notice'>Now teleporting.</span>");
    makeObserver(p);
    p.inLobby = false;
  }

  endRound(reason: string) {
    if (this.phase === "ending") return;
    this.phase = "ending";
    this.endedAt = Date.now();
    this.rebootAt = Date.now() + 60_000;
    log(LogCategory.Game, `round ${this.roundId} ended: ${reason}`);
    // set_round_result(): how the round went, and the news report it makes
    if (this.mode) {
      const result = this.mode.setRoundResult();
      this.modeResult = result.modeResult;
      this.newsReport = result.newsReport;
      log(LogCategory.Game, `round ${this.roundId} result: ${result.modeResult} (news: ${result.newsReport ?? "none"})`);
    }
    world.events.emit("roundEnd");
    const report = this.roundEndReport(reason);
    world.broadcast(report, ChatType.RoundEnd);
    for (const p of world.players) p.openWindow({ id: "roundend", kind: "html", title: "Round End Report", width: 600, height: 600, data: { html: report } });
    world.broadcast(`<span class='boldannounce'>Rebooting World in 60 seconds. Thanks for playing!</span>`);
    db.endRound(this.roundId).catch(() => {});
  }

  roundEndReport(reason: string) {
    const lines = [`<div class='roundend'><h2>The round has ended.</h2><p>${escapeHtml(reason)}</p>`];
    lines.push(`<p>Round duration: ${timeText(Date.now() - this.roundStartedAt)}</p>`);
    let alive = 0, dead = 0;
    for (const m of world.mobs) if (m instanceof Human && m.ckey) m.stat === Stat.Dead ? dead++ : alive++;
    lines.push(`<p>Survivors: ${alive}, Casualties: ${dead}</p>`);
    if (this.mode) lines.push(this.mode.specialReport());
    lines.push(antagReport());
    // Other parts of the round add their sections (medal commendations, ...)
    const extra: string[] = [];
    world.events.emit("roundEndReport", extra);
    if (extra.length) lines.push(`<p>${extra.join("<br>")}</p>`);
    lines.push("</div>");
    return lines.join("");
  }

  statLines(): [string, string][] {
    const out: [string, string][] = [];
    out.push(["Map", world.levelsWithTrait("station")[0]?.name ?? "?"]);
    out.push(["Round ID", String(this.roundId || "N/A")]);
    if (this.phase === "lobby") out.push(["Time To Start", this.delayed ? "DELAYED" : `${Math.max(0, Math.round((this.startAt - Date.now()) / 1000))}s`]);
    if (this.phase === "playing") out.push(["Round Time", timeText(Date.now() - this.roundStartedAt)]);
    return out;
  }
}

export const SSticker = Master.add(new TickerSubsystem());

export function randomTip() {
  const tips = [...stringsFile("tips.txt"), ...stringsFile("sillytips.txt"), ...stringsFile("../vm/tips.txt")];
  return tips.length ? pick(tips) : "Robust.";
}

/** "reboot the world". the run script restarts us when we exit with code 77 */
export function reboot(reason: string) {
  log(LogCategory.Game, `rebooting: ${reason}`);
  world.broadcast(`<span class='boldannounce'>Rebooting world...</span>`);
  // SSticker/Shutdown(): a jingle as the world goes down (round_end_sound, or one of these)
  const jingle = pick(["newroundsexy", "apcdestroyed", "bangindonk", "leavingtg", "its_only_game", "yeehaw", "disappointed", "scrunglartiy"]);
  for (const p of world.players) p.sendSound({ file: `sound/roundend/${jingle}`, volume: 100 });
  for (const p of world.players) p.send(S2C.kicked, { reason: "reboot", reconnect: true });
  setTimeout(() => process.exit(77), 1500);
}


// LateChoices(): command, engineering, supply, silicon, service, medical, science, security, each
// coloured like the first job in it (the department head), listing only the jobs this player can take
const LATE_ORDER: [string, string[]][] = [
  ["Command", ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"]],
  ["Engineering", ["Chief Engineer", "Station Engineer", "Atmospheric Technician"]],
  ["Supply", ["Head of Personnel", "Quartermaster", "Cargo Technician", "Shaft Miner"]],
  ["Silicon", ["AI", "Cyborg"]],
  ["Service", ["Head of Personnel", "Bartender", "Botanist", "Cook", "Janitor", "Curator", "Lawyer", "Chaplain", "Clown", "Mime", "Assistant"]],
  ["Medical", ["Chief Medical Officer", "Medical Doctor", "Geneticist", "Virologist", "Chemist"]],
  ["Science", ["Research Director", "Scientist", "Roboticist"]],
  ["Security", ["Head of Security", "Warden", "Detective", "Security Officer"]],
];
/** The AI job's special_check_latejoin(), answered by the networked AI cores (silicon/aicore.ts) */
function aiLatejoinPossible() {
  const out = { available: false };
  world.events.emit("aiLatejoinCheck", out);
  return out.available;
}

function lateJoinData(p: Player, startedAt: number): LobbyPacket["lateJoin"] {
  const sh = SSshuttleRef();
  const notice = sh?.mode === "escape" || sh?.mode === "endgame" ? "The station has been evacuated."
    : sh?.mode === "called" && !sh.canRecall ? "The station is currently undergoing evacuation procedures." : null;
  return {
    roundDuration: timeText(Date.now() - startedAt),
    notice,
    categories: LATE_ORDER.map(([name, titles]) => ({
      name,
      color: JOBS.get(titles[0])?.selectionColor ?? "#ffffff",
      jobs: titles.map((t) => JOBS.get(t)).filter((j): j is NonNullable<typeof j> => !!j && !jobAvailableTo(j, p) && (j.totalPositions < 0 || j.currentPositions < j.totalPositions) && (j.title !== "AI" || aiLatejoinPossible()))
        .map((j) => ({ title: j.title, filled: j.currentPositions, command: LATE_ORDER[0][1].includes(j.title) })),
    })),
  };
}
let shuttleMod: { SSshuttle: { mode: string; canRecall: boolean } } | null = null;
void import("./shuttle/emergency").then((m) => (shuttleMod = m as unknown as typeof shuttleMod));
function SSshuttleRef() {
  return shuttleMod?.SSshuttle ?? null;
}
