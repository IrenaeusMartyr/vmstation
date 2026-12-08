// SSticker. The round lifecycle: lobby countdown -> setup -> playing -> round end -> reboot
import { dataCore } from "./datacore";
import { collectRoundtype } from "./gamemodes/recent_modes";
import { rollSyndicateCodewords } from "./antag/codewords";
import { setUplinkModeSource } from "./uplink/uplink_items";
import { stationName } from "./station_name";
import { S2C, type LobbyPacket } from "@vmstation/shared";
import { cluwnify } from "./cluwne";
import type { Mob } from "../engine/mob";
import { Subsystem, Master } from "../controllers/master";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import fs from "node:fs";
import path from "node:path";
import { DATA, settings } from "../config";
import { maprotate } from "./map_config";
import { log, info, setRoundLog, LogCategory } from "../log";
import type { Player } from "../net/player";
import { divideOccupations, JOBS, jobList, jobAvailableTo, latejoinSpawnPoint, equipRank, resetJobs, validateRequiredJobs, SSjobHooks, sendToLateJoin, shuffleStartLandmarks, startLandmarksAfterRoundStart } from "./jobs";
import { Human } from "./mobs/human";
import type { Turf } from "../engine/turf";
import { makeObserver } from "./mobs/observer";
import { applyPrefsToHuman, forceRandomCharacter } from "./preferences";
import { englishList, pick, prob, timeText, displayTimeText } from "./util";
import { stringsFile } from "./strings";
import type { GameMode, NewsReport } from "./gamemodes/game_mode";
import { bindRoundState } from "./gamemodes/round_state";
import { Mind, minds } from "./mind";
import { gameOptions } from "./gamemodes/game_options";
import { SSshuttle, ShuttleMode, EMERGENCY_CALL_TIME } from "./shuttle/emergency";
import { prompts } from "./input";
import { db } from "../database/db";
import { deadchatBroadcast, toggleOoc, toggleDooc } from "./speech";

export type Phase = "lobby" | "setup" | "playing" | "ending";

class TickerSubsystem extends Subsystem {
  override name = "ticker";
  override wait = 10;
  override priority = 10;
  phase: Phase = "lobby";
  /** start_at: the world.time the lobby countdown ends */
  startAt = 0;
  /** timeLeft: deciseconds of lobby countdown left, null until the countdown starts; negative is delayed */
  private timeLeft: number | null = null;
  /** start_immediately: an admin started the round now */
  startImmediately = false;
  /** tipped: the tip of the round has been sent */
  tipped = false;
  /** selected_tip: the tip an admin picked */
  selectedTip: string | null = null;
  roundId = 0;
  roundStartedAt = 0;
  /** round_start_time: the world.time the round started */
  roundStartTime = 0;
  mode: GameMode | null = null;
  /** GLOB.master_mode: a mode's config tag, or "secret"; load_mode() sets it at boot */
  modeChoice = "secret";
  /** check_maprotate() has rolled this round */
  private maprotatechecked = false;
  /** A secret round reveals nothing about its mode (hide_mode) */
  hideMode = false;
  /** An admin ended the round (force_ending) */
  forceEnding = false;
  /** roundend_check_paused: a nuke is about to go off, so the mode's end check waits */
  roundendCheckPaused = false;
  /** GLOB.enter_allowed: latejoining is open (a detonated nuke closes it) */
  enterAllowed = true;
  /** SSticker.setup_done: the mode's post_setup() has run */
  setupDone = false;
  /** round_start_events: callbacks waiting for the round to start */
  private roundStartEvents: (() => void)[] = [];
  /** SSticker.mode_result and news_report, set as the round ends */
  modeResult = "undefined";
  newsReport: NewsReport | null = null;
  /** GLOB.joined_player_list: the ckeys of everyone who joined the round */
  readonly joinedPlayers = new Set<string>();
  /** delay_end: an admin is holding the reboot */
  delayEnd = false;
  /** ready_for_reboot: the round end report is done */
  private readyForReboot = false;
  /** end_state: why the world rebooted, for the round's record */
  endState = "undefined";
  /** admin_delay_notice: why an admin delayed the round end */
  adminDelayNotice: string | null = null;
  /** The title screen image url (admins can swap it) */
  titleScreen: string | null = null;

  /** OnRoundstart(): run now if the round has started, otherwise once it does */
  onRoundstart(fn: () => void): void {
    if (this.phase === "playing") fn();
    else this.roundStartEvents.push(fn);
  }

  override init() {
    this.modeChoice = loadMode();
    SSjobHooks.onRoundstart = (fn) => this.onRoundstart(fn);
    rollSyndicateCodewords();
    // Uplink stock depends on the round's game mode
    setUplinkModeSource(() => this.mode?.type ?? null);
    this.startAt = world.time + settings.server.lobbyCountdownSeconds * 10;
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
    switch (this.phase) {
      case "lobby":
        this.broadcastLobby();
        this.timeLeft ??= Math.max(0, this.startAt - world.time);
        if (this.startImmediately) this.timeLeft = 0;
        // Delayed
        if (this.timeLeft < 0) break;
        this.timeLeft -= this.wait;
        if (this.timeLeft <= 300 && !this.tipped) {
          this.sendTipOfTheRound();
          this.tipped = true;
        }
        if (this.timeLeft <= 0) void this.setupRound();
        break;
      case "playing":
        this.mode?.process();
        this.checkMaprotate();
        if ((!this.roundendCheckPaused && this.mode?.checkFinished(this.forceEnding)) || this.forceEnding) this.endRound("The round has ended.");
        if (world.tick % 200 === 0) this.broadcastLobby();
        break;
    }
  }

  lobbyPacket(p: Player): LobbyPacket {
    return {
      phase: this.phase,
      timeLeft: this.phase === "lobby" ? Math.max(0, Math.round(this.getTimeLeft() / 10)) : 0,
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
    const jobs = canContinue ? divideOccupations(ready) : null;
    if (canContinue) {
      const jobError = jobs ? validateRequiredJobs(mode.requiredJobs) : null;
      if (jobError) mode.setupError = jobError;
      canContinue = !!jobs && !jobError;
    }
    if (!canContinue || !jobs) {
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
    if (!gameOptions.oocDuringRound) toggleOoc(false);
    shuffleStartLandmarks();
    // create_characters() and equip_characters()
    for (const [p, title] of jobs) this.spawnCrew(p, title, false);
    // Players the mode gave a role of its own (wizards, operatives) start where it put them
    for (const p of ready) {
      const mind = p.mind;
      if (jobs.has(p) || !mind?.assignedRole) continue;
      this.spawnPreassigned(p, mode.preassignedSpawnPoint(mind) ?? latejoinSpawnPoint());
    }
    const joined = ready.filter((p) => !p.inLobby);
    if (![...jobs.values()].includes("Captain")) for (const p of joined) p.toChat("Captainship not forced on anyone.");
    // Those turned away by the job lottery stay in the lobby, unreadied
    for (const p of ready) if (p.inLobby) p.mind = null;
    // transfer_characters(): the new crew fade in from the splash screen, held still for three seconds
    const livings = joined.map((p) => p.mob).filter((m): m is Mob => !!m);
    for (const L of livings) {
      L.notransform = true;
      L.client?.sendFx({ kind: "splash", duration: 3000 });
    }
    if (livings.length) setTimeout(() => livings.forEach((L) => (L.notransform = false)), 3000);
    for (const fn of this.roundStartEvents.splice(0)) fn();
    this.roundStartedAt = Date.now();
    this.roundStartTime = world.time;
    world.broadcast(`<span class='notice'><b>Welcome to ${escapeHtml(stationName())}, enjoy your stay!</b></span>`);
    this.phase = "playing";
    // The welcome sound, the holiday greetings and the station's starting state
    world.events.emit("roundStart");
    // PostSetup()
    mode.postSetup();
    this.setupDone = true;
    startLandmarksAfterRoundStart();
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
    this.roundStartEvents = [];
    for (const p of ready) p.mind = null;
    this.phase = "lobby";
    this.startAt = world.time + settings.server.lobbyCountdownSeconds * 10;
    this.timeLeft = null;
    this.startImmediately = false;
    this.broadcastLobby();
  }

  /** A player whose role came from the game mode rather than a job: a plain body at the mode's spawn point */
  private spawnPreassigned(p: Player, t: Turf | null): Human | null {
    if (!t) return null;
    const h = world.spawn<Human>("/mob/living/carbon/human", t);
    forceRandomCharacter(p);
    applyPrefsToHuman(h, p);
    p.inLobby = false;
    p.ready = false;
    this.joinedPlayers.add(p.ckey);
    p.setMob(h);
    h.updateName();
    p.send(S2C.lobby, this.lobbyPacket(p));
    return h;
  }

  /** A player as a crewmember (create_character() and EquipRank()), at roundstart or joining late */
  spawnCrew(p: Player, title: string, latejoin: boolean, arrivalsDocked = true): Mob | null {
    const job = JOBS.get(title);
    if (!job) return null;
    // Cluwne banned folks always come in on the arrivals shuttle, whatever job they rolled
    const cluwne = p.cluwneUntil > Date.now();
    if (latejoin && !cluwne && !job.specialCheckLatejoin(p)) return null;
    // create_character(): the body starts nowhere, and EquipRank() or SendToLateJoin() puts it in place
    const h = world.spawn<Human>("/mob/living/carbon/human", null);
    forceRandomCharacter(p);
    applyPrefsToHuman(h, p);
    p.inLobby = false;
    p.ready = false;
    this.joinedPlayers.add(p.ckey);
    p.setMob(h);
    let character: Mob = h;
    if (cluwne) {
      // Cluwne banned. No job for you. Only honk
      sendToLateJoin(h);
      cluwnify(h, p);
    } else {
      character = equipRank(h, title, latejoin, p);
      if (latejoin) {
        job.currentPositions++;
        if (!job.overrideLatejoinSpawn()) sendToLateJoin(character);
      }
    }
    if (character instanceof Human) {
      character.updateName();
      if (character.mind) character.mind.lateJoiner = latejoin;
      // A latejoiner's records are written before AssignQuirks(), the roundstart crew's after equip_characters()
      if (latejoin) dataCore.manifestInject(character);
      // AssignQuirks()
      world.events.emit("jobEquipped", character, title);
      if (!latejoin) dataCore.manifestInject(character, p);
      if (latejoin) {
        world.events.emit("latejoin", character, job, arrivalsDocked);
        // QueueAnnounce(): held until the arrivals shuttle docks (shuttle/arrivals.ts)
        world.events.emit("queueArrivalAnnounce", character, title);
        this.latejoinAntagChance(character);
      }
    }
    p.send(S2C.lobby, this.lobbyPacket(p));
    return character;
  }

  /** Latejoiners may become antagonists, unless the shuttle is more than halfway here */
  private latejoinAntagChance(h: Human): void {
    if (!gameOptions.allowLatejoinAntagonists || !this.mode) return;
    const shuttle = SSshuttle.mode;
    if (shuttle === ShuttleMode.Recall || shuttle === ShuttleMode.Idle) this.mode.makeAntagChance(h);
    else if (shuttle === ShuttleMode.Call && SSshuttle.timeLeft(1) > EMERGENCY_CALL_TIME * 0.5) this.mode.makeAntagChance(h);
  }

  async joinLate(p: Player, title: string) {
    if (this.phase !== "playing") {
      p.toChat("<span class='warning'>The round hasn't started yet!</span>");
      return;
    }
    if (!p.inLobby) return;
    if (!this.enterAllowed) {
      p.toChat("<span class='notice'>There is an administrative lock on entering the game!</span>");
      return;
    }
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
    if (!job.specialCheckLatejoin(p)) {
      p.toChat(`<span class='warning'>${escapeHtml(title)} is unavailable.</span>`);
      return;
    }
    // The arrivals shuttle may refuse late joiners while depressurised, or make them wait for it to be in flight
    let arrivalsDocked = true;
    const A = SSshuttle.arrivals;
    if (A) {
      if (A.damaged && settings.game.arrivalsShuttleRequireSafeLatejoin) {
        if (p.mob) void prompts.alert(p.mob, "The arrivals shuttle is currently malfunctioning! You cannot join.", "", ["OK"]);
        return;
      }
      if (settings.game.arrivalsShuttleRequireUndocked && p.mob) await A.requireUndocked(p.mob);
      arrivalsDocked = A.mode !== ShuttleMode.Call;
    }
    const crew = this.spawnCrew(p, title, true, arrivalsDocked);
    if (crew) deadchatBroadcast(` (${title}) has arrived on the station at ${crew.getTurf()?.area.name ?? "?"}.`, crew.realName, { follow: crew, type: "arrivalrattle" });
  }

  observe(p: Player) {
    if (!p.inLobby) return;
    p.toChat("<span class='notice'>Now teleporting.</span>");
    makeObserver(p);
    p.inLobby = false;
  }

  /** HasRoundStarted() */
  hasRoundStarted(): boolean {
    return this.phase === "playing" || this.phase === "ending";
  }

  /** check_maprotate(): once the shuttle has left, a chance growing with the round's length to rotate the map */
  private checkMaprotate(): void {
    if (!settings.game.maprotation) return;
    // canRecall() needs a called shuttle, so only an escaping one gets past this
    if (SSshuttle.emergency && SSshuttle.mode !== ShuttleMode.Escape) return;
    if (this.maprotatechecked) return;
    this.maprotatechecked = true;
    if (!prob((world.time / 600) * settings.game.maprotateChanceDelta)) return;
    maprotate();
  }

  endRound(reason: string) {
    if (this.phase === "ending") return;
    this.phase = "ending";
    log(LogCategory.Game, `round ${this.roundId} ended: ${reason}`);
    // SSpersistence.CollectRoundtype(), with the rest of CollectData()
    if (this.mode) collectRoundtype(this.mode.configTag);
    toggleOoc(true);
    toggleDooc(true);
    // round_end_events, then declare_completion() (game/roundend.ts)
    world.events.emit("roundEnd");
    world.events.emit("declareCompletion");
    db.endRound(this.roundId).catch(() => {});
    setTimeout(() => {
      this.readyForReboot = true;
      this.standardReboot();
    }, 5000);
  }

  /** standard_reboot() */
  standardReboot(): void {
    if (!this.readyForReboot) return;
    if (this.mode?.stationWasNuked) void this.reboot("Station destroyed by Nuclear Device.", "nuke");
    else void this.reboot("Round ended.", "proper completion");
  }

  /** Reboot(): after the delay, unless an admin holds the round end; admins rebooting skip the hold */
  async reboot(reason: string, endString: string | null, delay = settings.server.roundEndCountdown * 10, skipDelay = false): Promise<void> {
    if (this.delayEnd && !skipDelay) {
      world.broadcast("<span class='boldannounce'>An admin has delayed the round end.</span>");
      return;
    }
    world.broadcast(`<span class='boldannounce'>Rebooting World in ${displayTimeText(delay)}. ${escapeHtml(reason)}</span>`);
    await new Promise((resolve) => setTimeout(resolve, delay * 100));
    if (this.delayEnd && !skipDelay) {
      world.broadcast("<span class='boldannounce'>Reboot was cancelled by an admin.</span>");
      return;
    }
    if (endString) this.endState = endString;
    const { roundStatsUrl, gameLogUrl } = settings.server;
    if (roundStatsUrl) world.broadcast(`<span class='info'>Round statistics and logs can be viewed <a href="${escapeHtml(roundStatsUrl)}${this.roundId}">at this website!</a></span>`);
    else if (gameLogUrl) world.broadcast(`<span class='info'>Round logs can be located <a href="${escapeHtml(gameLogUrl)}">at this website!</a></span>`);
    log(LogCategory.Game, `Rebooting World. ${reason}`);
    reboot();
  }

  /** GetTimeLeft(): deciseconds until the round starts, negative when delayed */
  getTimeLeft(): number {
    return this.timeLeft ?? Math.max(0, this.startAt - world.time);
  }

  /** SetTimeLeft() */
  setTimeLeft(newtime: number): void {
    if (newtime >= 0 && this.timeLeft === null) this.startAt = world.time + newtime;
    else this.timeLeft = newtime;
  }

  /** send_tip_of_the_round(): the admins' tip, or a random one (one in twenty from the silly tips) */
  sendTipOfTheRound(): void {
    let m = this.selectedTip;
    if (!m) {
      const randomtips = [...stringsFile("tips.txt"), ...stringsFile("../vm/tips.txt")];
      const memetips = stringsFile("sillytips.txt");
      if (randomtips.length && prob(95)) m = pick(randomtips);
      else if (memetips.length) m = pick(memetips);
    }
    if (m) world.broadcast(`<span class='purple'><b>Tip of the round: </b>${escapeHtml(m)}</span>`);
  }

  /** set_round_result(): how the round went, and the news report it makes */
  recordRoundResult() {
    if (!this.mode) return;
    const result = this.mode.setRoundResult();
    this.modeResult = result.modeResult;
    this.newsReport = result.newsReport;
    log(LogCategory.Game, `round ${this.roundId} result: ${result.modeResult} (news: ${result.newsReport ?? "none"})`);
  }

  statLines(): [string, string][] {
    const out: [string, string][] = [];
    out.push(["Map", world.levelsWithTrait("station")[0]?.name ?? "?"]);
    out.push(["Round ID", String(this.roundId || "N/A")]);
    if (this.phase === "lobby") out.push(["Time To Start", this.getTimeLeft() >= 0 ? `${Math.round(this.getTimeLeft() / 10)}s` : "DELAYED"]);
    if (this.phase === "playing") out.push(["Round Time", timeText(Date.now() - this.roundStartedAt)]);
    return out;
  }
}

export const SSticker = Master.add(new TickerSubsystem());

const MODE_FILE = path.join(DATA, "runtime/mode.txt");

/** load_mode(): the mode saved by the last vote or admin, or extended */
export function loadMode(): string {
  let mode = "";
  try {
    mode = fs.readFileSync(MODE_FILE, "utf8").trim();
  } catch {
    mode = "";
  }
  const masterMode = mode || "extended";
  log(LogCategory.Game, `Saved mode is '${masterMode}'`);
  return masterMode;
}

/** save_mode(): the mode the server starts with from now on */
export function saveMode(theMode: string): void {
  fs.mkdirSync(path.dirname(MODE_FILE), { recursive: true });
  fs.writeFileSync(MODE_FILE, theMode);
}

/**
 * world/Reboot(): the run script restarts us when we exit with code 77. A fast track reboot skips the subsystems'
 * shutdown (the newscaster log, the jingle)
 */
export function reboot(fastTrack = false) {
  if (fastTrack) world.broadcast("<span class='boldannounce'>Rebooting World immediately due to host request</span>");
  else {
    world.broadcast("<span class='boldannounce'>Rebooting world...</span>");
    // SSticker/Shutdown(): what has to be saved before the world goes down, and a jingle as it does
    world.events.emit("shutdown");
    const jingle = pick(["newroundsexy", "apcdestroyed", "bangindonk", "leavingtg", "its_only_game", "yeehaw", "disappointed", "scrunglartiy"]);
    for (const p of world.players) p.sendSound({ file: `sound/roundend/${jingle}`, volume: 100 });
  }
  log(LogCategory.Game, "World rebooted");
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
      jobs: titles.map((t) => JOBS.get(t)).filter((j): j is NonNullable<typeof j> => !!j && !jobAvailableTo(j, p) && (j.totalPositions < 0 || j.currentPositions < j.totalPositions) && j.specialCheckLatejoin(p))
        .map((j) => ({ title: j.title, filled: j.currentPositions, command: LATE_ORDER[0][1].includes(j.title) })),
    })),
  };
}
let shuttleMod: { SSshuttle: { mode: string; canRecall: boolean } } | null = null;
void import("./shuttle/emergency").then((m) => (shuttleMod = m as unknown as typeof shuttleMod));
function SSshuttleRef() {
  return shuttleMod?.SSshuttle ?? null;
}
