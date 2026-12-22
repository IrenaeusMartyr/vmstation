// SSticker. The round lifecycle: lobby countdown -> setup -> playing -> round end -> reboot
import { frontierGame, isFrontier } from "./frontier/mode";
import { dataCore } from "./datacore";
import { collectRoundtype } from "./gamemodes/recent_modes";
import { rollSyndicateCodewords } from "./antag/codewords";
import { setUplinkModeSource } from "./uplink/uplink_items";
import { stationName } from "./station_name";
import { S2C, type LobbyPacket, type ServerScheduleInfo } from "@vmstation/shared";
import { cluwnify } from "./cluwne";
import type { Mob } from "../engine/mob";
import { Subsystem, Master } from "../controllers/master";
import { SStime_track } from "../controllers/time_track";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { messageAdminsHtml } from "./announce";
import fs from "node:fs";
import path from "node:path";
import { DATA, settings } from "../config";
import { maprotate } from "./map_config";
import { log, info, setRoundLog, LogCategory } from "../log";
import type { Player } from "../net/player";
import { divideOccupations, JOBS, jobList, jobAvailableTo, latejoinSpawnPoint, equipRank, resetJobs, validateRequiredJobs, SSjobHooks, sendToLateJoin, shuffleStartLandmarks, startLandmarksAfterRoundStart } from "./jobs";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import type { Turf } from "../engine/turf";
import { applyPrefsToHuman, forceRandomCharacter } from "./preferences";
import { englishList, pick, prob, displayTimeText, getAreaName, rand, stationClock, stationTimeTimestamp } from "./util";
import { stringsFile } from "./strings";
import type { GameMode, NewsReport } from "./gamemodes/game_mode";
import { bindRoundState } from "./gamemodes/round_state";
import { Mind, minds } from "./mind";
import { gameOptions } from "./gamemodes/game_options";
import { SSshuttle, ShuttleMode, EMERGENCY_CALL_TIME } from "./shuttle/emergency";
import { prompts } from "./input";
import { db } from "../database/db";
import { deadchatBroadcast, toggleOoc, toggleDooc, deadchatName } from "./speech";
import { closeSpawnWindows, isJobUnavailable, jobUnavailableErrorMessage, JobAvailability, lateChoices, lateChoicesData, livingPlayerCount, relevantPopcap } from "./lobby";
import { chatRoundRestart } from "./chat_output";
import { newPollsOf } from "./polls";
import { sleep, TimerFlag, globalProc } from "../engine/datum";

export type Phase = "lobby" | "setup" | "playing" | "ending";

class TickerSubsystem extends Subsystem {
  override name = "ticker";
  /** The default wait: two seconds */
  override wait = 20;
  override priority = 10;
  phase: Phase = "lobby";
  /** start_at: the world.time the lobby countdown ends */
  startAt = 0;
  /** timeLeft: deciseconds of lobby countdown left, null until the countdown starts; negative is delayed */
  private timeLeft: number | null = null;
  /** start_immediately: an admin started the round now */
  startImmediately = false;
  /** round_end_sound: music/jingle played when the world reboots */
  roundEndSound: string | null = null;
  /** triai: Global holder for Triumvirate */
  triai = false;
  /** tipped: the tip of the round has been sent */
  tipped = false;
  /** selected_tip: the tip an admin picked */
  selectedTip: string | null = null;
  roundId = 0;
  /** round_start_time: the world.time the round started */
  roundStartTime = 0;
  mode: GameMode | null = null;
  /** GLOB.master_mode: a mode's config tag, or "secret"; load_mode() sets it at boot */
  modeChoice = "secret";
  /** GLOB.secret_force_mode: if this is anything but "secret", the secret rotation will forceably choose this mode */
  secretForceMode = "secret";
  /** check_maprotate() has rolled this round */
  maprotatechecked = false;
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
  /** queued_players: who waits to join while the server is at its hard popcap, first in line first */
  queuedPlayers: Player[] = [];
  /** queue_delay: ticks since the queue was last checked for a free slot */
  queueDelay = 0;
  /** round_start_events: callbacks waiting for the round to start */
  private roundStartEvents: (() => void)[] = [];
  /** SSticker.mode_result and news_report, set as the round ends */
  modeResult = "undefined";
  newsReport: NewsReport | null = null;
  /** GLOB.joined_player_list: the userkeys of everyone who joined the round */
  readonly joinedPlayers = new Set<string>();
  /** delay_end: an admin is holding the reboot */
  delayEnd = false;
  /** totalPlayersReady: how many were ready when the round was set up */
  totalPlayersReady = 0;
  /** ready_for_reboot: the round end report is done */
  private readyForReboot = false;
  /** end_state: why the world rebooted, for the round's record */
  endState = "undefined";
  /** admin_delay_notice: why an admin delayed the round end */
  adminDelayNotice: string | null = null;
  /** The server schedule (server_schedule.ts): closed, so the lobby waits */
  scheduleHold: () => boolean = () => false;
  /** The server schedule for the lobby, when it has one */
  scheduleInfo: () => ServerScheduleInfo | undefined = () => undefined;
  /** The server schedule's word to a player joining the lobby */
  scheduleLoginNotice: (p: Player) => void = () => {};
  /** The title screen image url (admins can swap it) */
  titleScreen: string | null = null;

  /** OnRoundstart(): run now if the round has started, otherwise once it does */
  onRoundstart(fn: () => void): void {
    if (this.phase === "playing") fn();
    else this.roundStartEvents.push(fn);
  }

  override init() {
    // The automated tests work on a world nobody has joined, so its clock keeps running for them
    Master.idle = () => process.env.VMSTATION_ENV !== "testing" && this.holdEmptyLobby();
    this.modeChoice = loadMode();
    SSjobHooks.onRoundstart = (fn) => this.onRoundstart(fn);
    rollSyndicateCodewords();
    // Uplink stock depends on the round's game mode
    setUplinkModeSource(() => this.mode?.type ?? null);
    this.startAt = world.time + settings.server.lobbyCountdownSeconds * 10;
    // let them know lobby has opened up
    for (const p of world.players) p.windowFlash(true);
    const ticker = this;
    bindRoundState({
      get setupDone() {
        return ticker.setupDone;
      },
      settingUp: () => ticker.phase === "setup",
      roundInProgress: () => ticker.phase === "playing",
      joinedPlayers: this.joinedPlayers,
      roundStartTime: () => ticker.roundStartTime,
      forceEnding: () => ticker.forceEnding,
      stationWasNuked: () => !!ticker.mode?.stationWasNuked,
    });
  }

  override fire() {
    switch (this.phase) {
      case "lobby":
        this.broadcastLobby();
        // The server is closed: the countdown starts over once it opens, unless an admin starts the round or delayed it
        if (this.scheduleHold() && !this.startImmediately && (this.timeLeft ?? 0) >= 0) {
          this.startAt = world.time + settings.server.lobbyCountdownSeconds * 10;
          this.timeLeft = null;
          this.tipped = false;
          break;
        }
        this.timeLeft ??= Math.max(0, this.startAt - world.time);
        if (this.startImmediately) this.timeLeft = 0;
        // Delayed
        if (this.timeLeft < 0) break;
        // Nobody's here: the countdown starts over for the first player, unless an admin starts the round
        if (this.holdEmptyLobby()) break;
        this.timeLeft -= this.wait;
        if (this.timeLeft <= 300 && !this.tipped) {
          this.sendTipOfTheRound();
          this.tipped = true;
        }
        if (this.timeLeft <= 0) void this.setupRound();
        break;
      case "playing":
        this.mode?.process();
        this.checkQueue();
        this.checkMaprotate();
        if ((!this.roundendCheckPaused && this.mode?.checkFinished(this.forceEnding)) || this.forceEnding) this.endRound("The round has ended.");
        if (world.tick % 200 === 0) this.broadcastLobby();
        break;
    }
  }

  lobbyPacket(p: Player): LobbyPacket {
    return {
      inLobby: p.inLobby,
      phase: this.phase,
      timeLeft: this.phase === "lobby" ? Math.max(0, Math.round(this.getTimeLeft() / 10)) : 0,
      players: [...world.players].filter((x) => x.connected).length,
      ready: p.ready,
      readyState: p.ready ? "ready" : "notready",
      lateJoin: this.phase === "playing" ? lateChoicesData(p) : undefined,
      roundId: this.roundId,
      map: world.levelsWithTrait("station")[0]?.name ?? "?",
      mode: this.phase === "lobby" || this.hideMode || !this.mode ? "secret" : this.mode.name,
      titleScreen: this.titleScreen ?? undefined,
      canJoinLate: this.phase === "playing",
      newPolls: newPollsOf(p),
      schedule: this.scheduleInfo(),
      muster: isFrontier() ? frontierGame.musterPacket(p) : undefined,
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

  /**
   * setup(): the round's setup, which can't be left half done in "setup", where the ticker waits for ever. If it
   * throws before anyone is on the station, everyone goes back to the lobby; after that the round goes on
   */
  async setupRound() {
    this.phase = "setup";
    const ready = [...world.players].filter((p) => p.inLobby && p.ready && p.connected);
    try {
      await this.setupRoundSteps(ready);
    } catch (e) {
      const why = (e as Error).stack ?? String(e);
      log(LogCategory.Game, `setting up round ${this.roundId} failed: ${why}`);
      messageAdminsHtml(`<span class='adminnotice'>Setting up the round failed: ${escapeHtml((e as Error).message ?? String(e))}</span>`);
      if (ready.some((p) => !p.inLobby)) {
        this.phase = "playing";
        this.setupDone = true;
        this.broadcastLobby();
        return;
      }
      world.broadcast("<b>Error setting up the round.</b> Reverting to pre-game lobby.");
      this.mode?.qdel();
      this.mode = null;
      this.revertToLobby(ready);
    }
  }

  private async setupRoundSteps(ready: Player[]) {
    this.totalPlayersReady = ready.length;
    // new_player/Login(): every readied player has a mind for the mode to give roles to
    for (const p of ready) {
      if (p.mind) continue;
      p.mind = new Mind(p.userkey);
      minds.push(p.mind);
    }
    world.broadcast(`<span class='boldannounce'>Starting game...</span>`);
    // Loaded here rather than with the ticker: the modes bring in most of the game
    const modes = await import("./gamemodes/game_mode");
    const runnable = isFrontier() ? [] : modes.runnableModes(ready);
    const mode = isFrontier() ? (frontierGame.chooseRound(ready, this.modeChoice) ?? modes.pickMode("frontier")) : this.chooseMode(ready, runnable, modes);
    if (!mode) return this.revertToLobby(ready);
    this.mode = mode;
    // Choose the antagonists, then hand out the jobs
    let canContinue = mode.preSetup();
    // The frontier's crews signed for their posts on the muster board: there is no lottery
    const jobs = canContinue ? (isFrontier() ? frontierGame.assignPosts(ready) : divideOccupations(ready, this.triai)) : null;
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
    void db.pruneOldRounds();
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
    if (!isFrontier() && ![...jobs.values()].includes("Captain")) for (const p of joined) p.toChat("Captainship not forced on anyone.");
    // Those turned away by the job lottery stay in the lobby, unreadied
    for (const p of ready) if (p.inLobby) p.mind = null;
    // transfer_characters(): the new crew fade in from the splash screen, held still for three seconds
    const livings = joined.map((p) => p.mob).filter((m): m is Mob => !!m);
    for (const L of livings) {
      L.notransform = true;
      L.client?.sendFx({ kind: "splash", duration: 3000 });
    }
    if (livings.length) globalProc.addTimer(() => livings.forEach((L) => (L.notransform = false)), 30, TimerFlag.ClientTime);
    for (const fn of this.roundStartEvents.splice(0)) fn();
    this.roundStartTime = stationClock.roundStart = world.time;
    if (gameOptions.randomizeShiftTime) stationClock.offset = rand(0, 23) * 36000;
    else if (gameOptions.shiftTimeRealtime) stationClock.offset = new Date().getHours() * 36000 + new Date().getMinutes() * 600;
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
    if (this.hideMode || this.modeChoice === "random") {
      if (this.hideMode && this.secretForceMode !== "secret") {
        const smode = modes.pickMode(this.secretForceMode);
        if (!smode.canStart(ready)) messageAdminsHtml(`<span class='notice'>Unable to force secret ${escapeHtml(this.secretForceMode)}. ${smode.requiredPlayers} players and ${smode.requiredEnemies} eligible antagonists needed.</span>`);
        else return smode;
      }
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
    this.joinedPlayers.add(p.userkey);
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
    // A ban's expiry is a date, not game time
    const cluwne = p.cluwneUntil > Date.now();
    if (latejoin && !cluwne && !job.specialCheckLatejoin(p)) return null;
    // create_character(): the body starts nowhere, and EquipRank() or SendToLateJoin() puts it in place
    const h = world.spawn<Human>("/mob/living/carbon/human", null);
    forceRandomCharacter(p);
    applyPrefsToHuman(h, p);
    p.inLobby = false;
    p.ready = false;
    this.joinedPlayers.add(p.userkey);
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
      if (latejoin) {
        // AttemptLateSpawn(): the records, the arrival announcement (held until the arrivals shuttle docks), the
        // employment contract and the wizards' and admins' round effects, the antagonist chance, then the quirks
        dataCore.manifestInject(character);
        // A ship's crew are welcomed aboard their ship: the station has no arrivals to announce
        if (!job.path.startsWith("/datum/job/frontier/")) world.events.emit("queueArrivalAnnounce", character, title);
        world.events.emit("latejoin", character, job, arrivalsDocked);
        this.latejoinAntagChance(character);
        world.events.emit("jobEquipped", character, title);
      } else {
        // equip_characters() runs AssignQuirks(), then the data core's manifest()
        world.events.emit("jobEquipped", character, title);
        dataCore.manifestInject(character, p);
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

  /**
   * Topic()'s SelectedJob and AttemptLateSpawn(): the entry lock and the join queue, the job's availability, the
   * arrivals shuttle's state, then a character on the arrivals shuttle
   */
  async joinLate(p: Player, rank: string) {
    if (!p.inLobby) return;
    if (!this.enterAllowed) {
      p.toChat("<span class='notice'>There is an administrative lock on entering the game!</span>");
      return;
    }
    if (!p.isAdmin()) {
      // The cap holds whether or not anyone is queued: a join sent straight to the server skips the queue's own check
      const cap = relevantPopcap();
      if ((cap && livingPlayerCount() >= cap) || (this.queuedPlayers.length && p !== this.queuedPlayers[0])) {
        p.toChat("<span class='warning'>Server is full.</span>");
        return;
      }
    }
    const error = isJobUnavailable(p, rank);
    if (error !== JobAvailability.Available) {
      await prompts.alert(p, jobUnavailableErrorMessage(error, rank), "", ["OK"]);
      return;
    }
    let arrivalsDocked = true;
    // A ship's crew don't come by the arrivals shuttle
    const A = JOBS.get(rank)?.overrideLatejoinSpawn() ? null : SSshuttle.arrivals;
    if (A) {
      closeSpawnWindows(p);
      if (A.damaged && settings.game.arrivalsShuttleRequireSafeLatejoin) {
        await prompts.alert(p, "The arrivals shuttle is currently malfunctioning! You cannot join.", "", ["OK"]);
        return;
      }
      if (settings.game.arrivalsShuttleRequireUndocked) await A.requireUndocked(p);
      arrivalsDocked = A.mode !== ShuttleMode.Call;
    }
    // Out of the join queue, and the next in line waits a little longer
    this.queuedPlayers = this.queuedPlayers.filter((x) => x !== p);
    this.queueDelay = 4;
    const crew = this.spawnCrew(p, rank, true, arrivalsDocked);
    if (crew) deadchatBroadcast(` has arrived at ${isFrontier() ? "the Reach" : "the station"} at ${deadchatName(getAreaName(crew))}.`, `<span class='game'>${deadchatName(crew.realName)} (${escapeHtml(rank)})`, { follow: crew, type: "arrivalrattle" });
  }

  /** check_queue(): with the hard popcap gone everyone queued may join; otherwise the first in line is offered a free slot */
  private checkQueue(): void {
    if (!this.queuedPlayers.length) return;
    const hpc = settings.game.hardPopcap;
    const joinLink = (p: Player) => `<a href='#' data-action='ui' data-ui='newplayer' data-act='late_join' data-p='${escapeHtml(JSON.stringify({ override: true }))}'>${escapeHtml(">>Join Game<<")}</a>`;
    if (!hpc) {
      for (const NP of this.queuedPlayers.filter((x) => x.connected && x.inLobby)) {
        NP.toChat(`<span class='userdanger'>The alive players limit has been released!<br>${joinLink(NP)}</span>`);
        NP.sendSound({ file: "sound/misc/notice1", volume: 100 });
        lateChoices(NP);
      }
      this.queuedPlayers = [];
      this.queueDelay = 0;
      return;
    }
    this.queueDelay++;
    const nextInLine = this.queuedPlayers[0];
    if (this.queueDelay === 5) {
      // Every five ticks, check for a free slot
      this.queuedPlayers = this.queuedPlayers.filter((x) => x.connected || x === nextInLine);
      if (livingPlayerCount() < hpc) {
        if (nextInLine.connected && nextInLine.inLobby) {
          nextInLine.toChat(`<span class='userdanger'>A slot has opened! You have approximately 20 seconds to join. ${joinLink(nextInLine)}</span>`);
          nextInLine.sendSound({ file: "sound/misc/notice1", volume: 100 });
          lateChoices(nextInLine);
          return;
        }
        // Disconnected: out of the line
        this.queuedPlayers = this.queuedPlayers.filter((x) => x !== nextInLine);
      }
      // No vacancy: start counting again
      this.queueDelay = 0;
    } else if (this.queueDelay >= 25) {
      // The next in line never answered when there was a slot
      nextInLine.toChat("<span class='danger'>No response received. You have been removed from the line.</span>");
      this.queuedPlayers = this.queuedPlayers.filter((x) => x !== nextInLine);
      this.queueDelay = 0;
    }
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
    toggleOoc(true);
    toggleDooc(true);
    // The reboot is set first: nothing that goes wrong below keeps the server in "ending"
    globalProc.addTimer(() => {
      this.readyForReboot = true;
      this.standardReboot();
    }, 50);
    // round_end_events, then declare_completion() (game/roundend.ts)
    emitEach("roundEnd");
    emitEach("declareCompletion");
    // SSpersistence.CollectData()
    if (this.mode?.allowPersistenceSave ?? true) {
      try {
        if (this.mode) collectRoundtype(this.mode.configTag);
      } catch (e) {
        log(LogCategory.Game, `saving the round type failed: ${(e as Error).stack ?? e}`);
      }
      emitEach("collectData");
    }
    db.endRound(this.roundId).catch(() => {});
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
    await sleep(delay);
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

  /**
   * Nobody is in the lobby, and no admin has started the round: the countdown goes back to its full length and the
   * world waits, so the station hasn't run itself down by the time someone comes. Not in the original, whose lobby
   * counts down whoever is there
   */
  holdEmptyLobby(): boolean {
    if (this.phase !== "lobby" || this.startImmediately || this.hasPlayers()) return false;
    if ((this.timeLeft ?? 0) >= 0) {
      this.startAt = world.time + settings.server.lobbyCountdownSeconds * 10;
      this.timeLeft = null;
      this.tipped = false;
    }
    return true;
  }

  /** Somebody is connected to the game itself, and not only to the web admin panel */
  private hasPlayers(): boolean {
    return [...world.players].some((p) => p.connected && !p.inPanel);
  }

  /** GetTimeLeft(): deciseconds until the round starts, negative when delayed */
  getTimeLeft(): number {
    return this.timeLeft ?? Math.max(0, this.startAt - world.time);
  }

  /** The lobby's Time To Start: overdue, it's only waiting for players */
  private startsIn(): string {
    const left = this.getTimeLeft();
    return left > 0 ? `${Math.round(left / 10)}s` : left < 0 ? "DELAYED" : "SOON";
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
      const randomtips = isFrontier() ? stringsFile("../vm/frontier_tips.txt") : [...stringsFile("tips.txt"), ...stringsFile("../vm/tips.txt")];
      const memetips = isFrontier() ? [] : stringsFile("sillytips.txt");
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

  statLines(p: Player | null = null): [string, string][] {
    const out: [string, string][] = [];
    if (isFrontier()) out.push(...frontierGame.statLines(p));
    const map = world.levelsWithTrait("station")[0]?.name;
    if (map || !isFrontier()) out.push([isFrontier() ? "The old station" : "Map", map ?? "?"]);
    out.push(["Round ID", String(this.roundId || "N/A")]);
    // mob/dead/Stat(): the mode, Secret while it's hidden. The original shows it to the lobby and the dead only; here
    // everyone sees it, the living too (a departure). Before the round, how many are in the lobby, and for admins how
    // many of them are ready
    const dead = !!p && (p.inLobby || !p.mob || p.mob.isType("/mob/dead"));
    out.push(["Game Mode", isFrontier() ? "the Lantern Reach" : this.hideMode ? "Secret" : this.modeChoice]);
    if (this.phase === "lobby") out.push(["Time To Start", this.startsIn()]);
    if (dead && !this.hasRoundStarted()) {
      const lobby = [...world.players].filter((x) => x.connected && x.inLobby && !x.inPanel);
      out.push(["Players", String(lobby.length)]);
      if (p.isAdmin()) out.push(["Players Ready", String(lobby.filter((x) => x.ready).length)]);
    }
    // mob/Stat(): the server's clock, the game's (worldtime2text()), the station's, and how far the game lags behind
    const pad = (n: number) => String(n).padStart(2, "0");
    const now = new Date();
    out.push(["Server Time", `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`]);
    const t = Math.floor(world.time / 10);
    out.push(["Round Time", `${pad(Math.floor(t / 3600) % 24)}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`]);
    out.push([isFrontier() ? "Ship's Time" : "Station Time", stationTimeTimestamp(world.time)]);
    out.push(["Time Dilation", SStime_track.dilationText()]);
    return out;
  }
}


/** Each listener of a round-end event on its own: one that throws is logged and the others still run */
function emitEach(event: string) {
  for (const listener of world.events.listeners(event)) {
    try {
      (listener as () => void)();
    } catch (e) {
      log(LogCategory.Game, `a ${event} listener failed: ${(e as Error).stack ?? e}`);
    }
  }
}
export const SSticker = Master.add(new TickerSubsystem());
Living.hasRoundStarted = () => SSticker.hasRoundStarted();
Living.checkWin = () => void SSticker.mode?.checkWin();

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
    const roundEndSound = SSticker.roundEndSound ?? `sound/roundend/${pick(["newroundsexy", "apcdestroyed", "bangindonk", "leavingtg", "its_only_game", "yeehaw", "disappointed", "scrunglartiy"])}`;
    // In place of the title music that plays at the round's end, not over it
    for (const p of world.players) p.sendSound({ file: roundEndSound, volume: 100, channel: "lobby" });
  }
  log(LogCategory.Game, "World rebooted");
  // SSserver_maint's Shutdown(): the chats told the server is restarting
  chatRoundRestart();
  for (const p of world.clients()) p.send(S2C.kicked, { reason: "reboot", reconnect: true });
  setTimeout(() => process.exit(77), 1500);
}
