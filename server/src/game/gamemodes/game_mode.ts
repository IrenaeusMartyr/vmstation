// Game modes, ported from gamemodes/game_mode.dm and the mode procs of controllers/configuration/configuration.dm.
//
// Only two things really depend on the game mode: the starting roles, equipment and preparations, and the
// conditions for finishing the round. Antagonists of every kind can turn up in any mode.
//
// The round start goes: canStart() with the ready players, preSetup() picks the antagonists (and marks the
// jobs they can't have), the jobs are divided, the crew is spawned, then postSetup() gives the antagonists their
// roles and starts the intercept report timer.
import { isBannedFrom } from "../ghost_poll";
import { checkPreferences } from "../jobs";
import type { AntagTeam } from "../antag/antag";
import { world } from "../../engine/world";
import { Datum } from "../../engine/datum";
import { Stat, type Mob } from "../../engine/mob";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";
import type { Mind } from "../mind";
import type { Human } from "../mobs/human";
import type { Turf } from "../../engine/turf";
import { messageAdmins, priorityAnnounce, security, setSecurityLevel } from "../announce";
import { printCommandReport } from "../machinery/comms";
import { stationName } from "../station_name";
import { SSshuttle, ShuttleMode, EMERGENCY_CALL_TIME } from "../shuttle/emergency";
import { GOAL_TYPES, stationGoals, type StationGoal } from "../station_goals/goals";
import { pick, rand, shuffle } from "../util";
import { toUserkey } from "../../auth/session";
import { antagRep, antagRepChange } from "../antag_rep";
import { repeatedModeWeight } from "./recent_modes";
import { gameOptions } from "./game_options";
import { reopenRoundstartSuicideRoles } from "./suicide_roles";
import type { SpecialRole } from "../antag/roles";

/** round_converted: where a continuous round is in swapping to a midround mode */
export enum RoundConversion {
  None = 0,
  Converting = 1,
  Converted = 2,
}

/** The intercept report arrives between one and three minutes into the round (waittime_l, waittime_h) */
const INTERCEPT_DELAY_MIN = 60000;
const INTERCEPT_DELAY_MAX = 180000;
/** STATION_GOAL_BUDGET */
const STATION_GOAL_BUDGET = 1;
/** ROUNDSTART_LOGOUT_REPORT_TIME: six minutes */
const ROUNDSTART_LOGOUT_REPORT_TIME = 600000;

import { currentRoundState } from "./round_state";
import { daysUntilOldEnough } from "../player_age";
import { escapeHtml } from "../../engine/atom";
export { bindRoundState, joinedPlayerCount, roundInProgress, roundSettingUp, roundStartTime, type RoundState } from "./round_state";

/** /datum/game_mode */
export abstract class GameMode extends Datum {
  override type = "/datum/game_mode";
  abstract readonly name: string;
  /** The id the config uses for this mode */
  abstract readonly configTag: string;
  votable = true;
  /** How often this shows up incorrectly in the intercept report */
  falseReportWeight = 0;
  /** Modes with the same report type never appear in the intercept report together */
  reportType = "invalid";
  stationWasNuked = false;
  /** traitors: every mind holding a traitor datum */
  traitors: Mind[] = [];
  /** brothers: every mind holding a blood brother datum */
  brothers: Mind[] = [];
  /** cult: every mind holding a cultist datum */
  cult: Mind[] = [];
  /** brother_teams: the teams traitor+brothers made at round start */
  brotherTeams: AntagTeam[] = [];
  /** exchange_red and exchange_blue: the two traitors set up to trade secret documents */
  exchangeRed: Mind | null = null;
  exchangeBlue: Mind | null = null;
  /** exchange_blue = -1: roundstart passed without an exchange, so latejoiners don't get one */
  exchangeBlocked = false;
  /** target_list: each internal affairs agent's mark */
  targetList = new Map<Mind, Mind>();
  /** Where the nuke went off: see onNukeExplosion() */
  nukeOffStation = 0;
  /** The "one against the station" antagonists: the round ends with them */
  roundEndsWithAntagDeath = false;
  /** Possible starting antagonists */
  antagCandidates: Mind[] = [];
  /** Jobs it doesn't make sense for the antagonist to have (a chaplain cultist, an AI cultist) */
  restrictedJobs: string[] = [];
  /** Jobs that can't be antagonists when PROTECT_ROLES_FROM_ANTAGONIST is on */
  protectedJobs: string[] = [];
  /** Alternative required job groups: [{Captain: 1}, {"Head of Security": 1}] is a captain or a head of security */
  requiredJobs: Record<string, number>[] = [];
  requiredPlayers = 0;
  /** -1 for no maximum; otherwise an overstaffed station won't get this mode */
  maximumPlayers = -1;
  requiredEnemies = 0;
  recommendedEnemies = 0;
  /** The special role preference a player needs to be picked as this mode's antagonist */
  antagFlag: SpecialRole | null = null;
  /** During a conversion, only these modes are in the running */
  rerollFriendly = false;
  /** How many days a player must have played before they can be this mode's antagonist */
  enemyMinimumAge = 7;
  /** The span the mode's name is announced in */
  announceSpan = "warning";
  announceText = "This gamemode forgot to set a descriptive text! Uh oh!";
  allowPersistenceSave = true;
  /** Set up and ready to start checking for ending conditions */
  gamemodeReady = false;
  /** What stopped the mode from setting up */
  setupError = "";
  replacementMode: GameMode | null = null;
  roundConverted = RoundConversion.None;

  /** The players readied up in the lobby, given to canStart() */
  protected readyPlayers: Player[] = [];
  /**
   * Where the minds this mode gave a role in pre_setup() come into the world. The original moved their lobby
   * mob there, so the character made from it started in the same place.
   */
  protected readonly preassignedSpawns = new Map<Mind, Turf>();
  private livingAntagPlayer: Mob | null = null;
  protected continuousSanityChecked = false;

  /** The weight secret gives this mode (PROBABILITY) */
  get probability(): number {
    return gameOptions.probabilities.get(this.configTag) ?? 0;
  }

  /** announce(): the mode's name and a short description */
  announce(): void {
    world.broadcast(`<b>The gamemode is: <span class='${this.announceSpan}'>${escapeHtml(this.name)}</span>!</b>`);
    world.broadcast(`<b>${this.announceText.replace(/\n/g, "<br>")}</b>`);
  }

  /** can_start(): enough players readied up, and enough of them want to be this mode's antagonist */
  canStart(readyPlayers: Player[]): boolean {
    this.readyPlayers = readyPlayers;
    const playerCount = this.numPlayers();
    if (playerCount < this.requiredPlayers || (this.maximumPlayers >= 0 && playerCount > this.maximumPlayers)) return false;
    this.antagCandidates = this.antagFlag ? this.getPlayersForRole(this.antagFlag) : [];
    return this.antagCandidates.length >= this.requiredEnemies;
  }

  /** The spawn point pre_setup() picked for a mind with a preassigned role, if any */
  preassignedSpawnPoint(mind: Mind): Turf | null {
    return this.preassignedSpawns.get(mind) ?? null;
  }

  /** pre_setup(): choose the antagonists. False (with setupError) sends everyone back to the lobby */
  preSetup(): boolean {
    return true;
  }

  /** The PROTECT_ROLES_FROM_ANTAGONIST and PROTECT_ASSISTANT_FROM_ANTAGONIST options most pre_setup()s start with */
  protected restrictProtectedJobs(): void {
    if (gameOptions.protectRolesFromAntagonist) this.restrictedJobs.push(...this.protectedJobs);
    if (gameOptions.protectAssistantFromAntagonist) this.restrictedJobs.push("Assistant");
  }

  /** Marks a mind picked in pre_setup(): its role name, and the jobs it can't be given */
  protected markAntagonist(mind: Mind, specialRole: string): void {
    mind.specialRole = specialRole;
    mind.restrictedRoles = [...this.restrictedJobs];
    log(LogCategory.Game, `${mind.userkey} has been selected as a ${specialRole}`);
  }

  /**
   * The latejoin checks every make_antag_chance() repeats: the role preference, no ban, old enough, and a job
   * the mode allows
   */
  protected latejoinEligible(character: Human, role: SpecialRole): boolean {
    const client = character.client;
    if (!client || character.destroyed) return false;
    if (!client.prefs.beSpecial.includes(role) || isBannedFrom(client, role)) return false;
    return this.ageCheck(client) && !this.restrictedJobs.includes(character.job ?? "");
  }



  /** post_setup(): everyone is on the station with their normal gear; the antagonists get their extras here */
  postSetup(report = !gameOptions.noInterceptReport): boolean {
    this.addTimer(() => displayRoundstartLogoutReport(), ROUNDSTART_LOGOUT_REPORT_TIME);
    if (gameOptions.reopenRoundstartSuicideRoles) this.addTimer(() => reopenRoundstartSuicideRoles(), Math.max(gameOptions.reopenRoundstartSuicideRolesDelay, 30) * 1000);
    if (report) this.addTimer(() => this.sendIntercept(), rand(INTERCEPT_DELAY_MIN, INTERCEPT_DELAY_MAX));
    this.generateStationGoals();
    this.gamemodeReady = true;
    return true;
  }

  /** make_antag_chance(): a latejoiner might become an antagonist */
  makeAntagChance(character: Human): void {
    if (this.replacementMode && this.roundConverted === RoundConversion.Converted) this.replacementMode.makeAntagChance(character);
  }

  /** process(): called by the ticker every tick of the round */
  process(): void {}

  /** are_special_antags_dead(): for the antagonists that don't die easily */
  areSpecialAntagsDead(): boolean {
    return true;
  }

  /** check_finished(): whether the round should end now */
  checkFinished(forceEnding = false): boolean {
    if (!currentRoundState().setupDone || !this.gamemodeReady) return false;
    if (this.replacementMode && this.roundConverted === RoundConversion.Converted) return this.replacementMode.checkFinished();
    if (SSshuttle.mode === ShuttleMode.Endgame) return true;
    if (this.stationWasNuked) return true;
    const continuous = gameOptions.continuous.has(this.configTag);
    const midround = gameOptions.midroundAntag.has(this.configTag);
    // Non-continuous, or continuous with replacement antagonists
    if (this.roundConverted !== RoundConversion.None || (continuous && !midround)) return false;
    if (!this.continuousSanityChecked) {
      // Make sure there are antagonists to be checking in the first place
      for (const M of world.mobs) {
        if (!M.mind?.isAntag()) continue;
        this.continuousSanityChecked = true;
        return false;
      }
      messageAdmins(`The roundtype (${this.configTag}) has no antagonists, continuous round has been defaulted to on and midround_antag has been defaulted to off.`);
      gameOptions.continuous.add(this.configTag);
      gameOptions.midroundAntag.delete(this.configTag);
      SSshuttle.clearHostileEnvironment(this);
      return false;
    }
    // Once we find someone who has to die for all the antagonists to be dead, keep checking them
    const mark = this.livingAntagPlayer;
    if (mark && isLivingAntag(mark)) return false;
    for (const M of world.mobs) {
      if (!isLivingAntag(M) || !M.client) continue;
      if (M.mind!.antagDatums.some((a) => a.preventRoundtypeConversion)) {
        this.livingAntagPlayer = M;
        return false;
      }
    }
    if (!this.areSpecialAntagsDead()) return false;
    if (!continuous || forceEnding) return true;
    void this.convertRoundtype().then((converted) => {
      this.roundConverted = converted;
      if (converted === RoundConversion.None && !this.roundEndsWithAntagDeath) gameOptions.midroundAntag.delete(this.configTag);
    });
    this.roundConverted = RoundConversion.Converting;
    return false;
  }

  /** check_win(): a universal trigger for mob deaths, nuke explosions and the like */
  checkWin(): boolean {
    return false;
  }

  /**
   * convert_roundtype(): the round's premise fell through, so a mode that tolerates it is picked and some of
   * the living crew become its antagonists one to three minutes later (mulligan antagonists)
   */
  async convertRoundtype(): Promise<RoundConversion> {
    const livingCrew = [...world.mobs].filter((M) => M.mind && M.stat !== Stat.Dead && !M.isType("/mob/living/brain") && !!M.client);
    const lifeCheck = gameOptions.midroundAntagLifeCheck;
    const joined = currentRoundState().joinedPlayers.size;
    if (joined && livingCrew.length / joined <= lifeCheck) {
      messageAdmins(`Convert_roundtype failed due to too many dead people. Limit is ${lifeCheck * 100}% living crew`);
      return RoundConversion.None;
    }
    const usable = runnableMidroundModes(livingCrew.length, this).filter(([M]) => M.rerollFriendly && livingCrew.length >= M.requiredPlayers);
    if (!usable.length) {
      messageAdmins("Convert_roundtype failed due to no valid modes to convert to. Please report this error to the Coders.");
      return RoundConversion.None;
    }
    const replacement = pickWeighted(usable);
    this.replacementMode = replacement;
    // Rounds on the verge of ending don't get new antagonists, they just run out
    if (SSshuttle.mode === ShuttleMode.Escape) return RoundConversion.Converting;
    if (SSshuttle.mode === ShuttleMode.Call && SSshuttle.timeLeft(1) < EMERGENCY_CALL_TIME * 0.5) return RoundConversion.Converting;
    const timeCheck = gameOptions.midroundAntagTimeCheck;
    if (world.time >= timeCheck * 60_000) {
      messageAdmins(`Convert_roundtype failed due to round length. Limit is ${timeCheck} minutes.`);
      return RoundConversion.None;
    }
    const candidates = shuffle(livingCrew.filter((H): H is Human => H.isType("/mob/living/carbon/human") && !!H.client?.prefs.allowMidroundAntag && !isCentcomLevel(H.z)));
    if (!candidates.length) {
      messageAdmins("Convert_roundtype failed due to no antag candidates.");
      return RoundConversion.None;
    }
    if (gameOptions.protectRolesFromAntagonist) replacement.restrictedJobs.push(...replacement.protectedJobs);
    if (gameOptions.protectAssistantFromAntagonist) replacement.restrictedJobs.push("Assistant");
    messageAdmins("The roundtype will be converted. If you have other plans for the station or feel the station is too messed up to inhabit, stop the creation of antags or end the round now.");
    log(LogCategory.Game, `Roundtype converted to ${replacement.name}`);
    // Somewhere between one and three minutes from now
    await new Promise<void>((resolve) => this.addTimer(resolve, rand(600, 1800) * 100));
    if (!currentRoundState().roundInProgress()) {
      messageAdmins("Roundtype conversion cancelled, the game appears to have finished!");
      return RoundConversion.None;
    }
    if (!gameOptions.midroundAntag.has(this.configTag)) return RoundConversion.Converting;
    for (const H of candidates) if (H.client) replacement.makeAntagChance(H);
    // Not the standard setup, so the replacement is ready straight away
    replacement.gamemodeReady = true;
    messageAdmins(`-- IMPORTANT: The roundtype has been converted to ${replacement.name}, antagonists may have been created! --`);
    return RoundConversion.Converted;
  }

  /** send_intercept(): Central Command's status summary, with the real threat hidden among false ones */
  sendIntercept(): void {
    let text = "***Central Command Status Summary***\n---\n";
    text += "**Central Command has intercepted and partially decoded a Syndicate transmission with vital information regarding their movements. The following report outlines the most likely threats to appear in your sector.**";
    const { reports, falseReportWeights } = modeReports();
    // The current mode is never picked as a false report
    const weights = new Map(falseReportWeights);
    weights.set(this.reportType, 0);
    const picked: string[] = [];
    let count = 0;
    // 65% of the time the real mode is on the list
    if (Math.random() < 0.65) {
      picked.push(reports.get(this.reportType) ?? this.generateReport());
      count++;
    }
    // Between three and five wrong entries
    for (let i = count, last = rand(3, 5); i <= last; i++) {
      const falseType = pickWeightAllowZero(weights);
      if (falseType === null) break;
      weights.set(falseType, 0);
      picked.push(reports.get(falseType) ?? "");
    }
    for (const report of shuffle(picked)) text += `\n---\n${report}`;
    if (stationGoals.length) {
      text += `\n---\n**Special Orders for ${stationName()}:**`;
      for (const G of stationGoals) {
        G.onReport();
        text += G.getReport();
      }
    }
    printCommandReport(text, "Central Command Status Summary", false);
    priorityAnnounce("A summary has been copied and printed to all communications consoles.", "Enemy communication intercepted. Security level elevated.", "sound/ai/intercept");
    if (security.level === "green") setSecurityLevel("blue");
  }

  /**
   * antag_pick(): a raffle where everyone starts with the same number of tickets. With antagonist reputation
   * (USE_ANTAG_REP) players can spend up to MAX_TICKETS_PER_ROLL extra tickets to improve their odds
   */
  antagPick(candidates: Mind[]): Mind {
    if (!gameOptions.useAntagRep) return pick(candidates);
    // Tickets start at DEFAULT_ANTAG_TICKETS, and up to MAX_TICKETS_PER_ROLL more come out of the bank
    const defaultTickets = gameOptions.defaultAntagTickets;
    const maxTicketsPerRoll = gameOptions.maxTicketsPerRoll + defaultTickets;
    const tickets = (mind: Mind) => Math.min((antagRep.get(toUserkey(mind.userkey ?? "")) ?? 0) + defaultTickets, maxTicketsPerRoll);
    let totalTickets = 0;
    for (const mind of candidates) totalTickets += tickets(mind);
    const antagSelect = rand(1, totalTickets);
    let current = 1;
    for (const mind of candidates) {
      const previous = current;
      const spend = tickets(mind);
      current += spend;
      if (antagSelect >= previous && antagSelect <= current - 1) {
        antagRepChange.set(toUserkey(mind.userkey ?? ""), -(spend - defaultTickets));
        return mind;
      }
    }
    log(LogCategory.Game, "Something has gone terribly wrong. /datum/game_mode/proc/antag_pick failed to select a candidate. Falling back to pick()");
    return pick(candidates);
  }

  /**
   * get_players_for_role(): the ready players who want to be this role and aren't banned from it, topped up to
   * recommended_enemies with players who don't if there aren't enough
   */
  getPlayersForRole(role: SpecialRole): Mind[] {
    const players = shuffle(this.readyPlayers.filter((p) => p.connected && p.ready && checkPreferences(p) && p.mind));
    const restricted = (m: Mind) => this.restrictedJobs.includes(m.assignedRole ?? "");
    const banned = (p: Player) => isBannedFrom(p, role);
    let candidates = players.filter((p) => p.prefs.beSpecial.includes(role) && !banned(p) && this.ageCheck(p)).map((p) => p.mind!);
    candidates = candidates.filter((m) => !restricted(m));
    if (candidates.length < this.recommendedEnemies) {
      const drafted = shuffle(players.filter((p) => !p.prefs.beSpecial.includes(role) && !banned(p)).map((p) => p.mind!).filter((m) => !restricted(m)));
      while (candidates.length < this.recommendedEnemies && drafted.length) candidates.push(drafted.splice(Math.floor(Math.random() * drafted.length), 1)[0]);
    }
    return candidates;
  }

  /** num_players(): ready players in the lobby */
  numPlayers(): number {
    return this.readyPlayers.filter((p) => p.connected && p.ready).length;
  }

  /** age_check(): old enough (in days played) to be this antagonist */
  ageCheck(p: Player): boolean {
    return this.getRemainingDays(p) === 0;
  }

  /** get_remaining_days() */
  protected getRemainingDays(p: Player): number {
    return daysUntilOldEnough(p, this.enemyMinimumAge);
  }

  /** generate_station_goals(): pick goals until the budget is spent */
  generateStationGoals(): void {
    const possible = GOAL_TYPES.filter((G) => !new G().gamemodeBlacklist.includes(this.configTag));
    let weights = 0;
    while (possible.length && weights < STATION_GOAL_BUDGET) {
      const picked = possible.splice(Math.floor(Math.random() * possible.length), 1)[0];
      const goal: StationGoal = new picked();
      weights += goal.weight;
      stationGoals.push(goal);
    }
  }

  /** generate_report(): this mode's blurb in the intercept report */
  generateReport(): string {
    return `Gamemode report for ${this.name} not set.  Contact a coder.`;
  }

  /** OnNukeExplosion(): by default the nuke just ends the round */
  onNukeExplosion(offStation: number): void {
    this.nukeOffStation = offStation;
    if (offStation < 2) this.stationWasNuked = true;
  }

  /** special_report(): an extra section in the round end report */
  specialReport(): string {
    return "";
  }

  /** set_round_result(): the result and the news report */
  setRoundResult(): RoundResult {
    const result: RoundResult = { modeResult: "undefined", newsReport: null };
    if (this.stationWasNuked) result.newsReport = NewsReport.StationDestroyedNuke;
    if (SSshuttle.mode === ShuttleMode.Escape || SSshuttle.mode === ShuttleMode.Endgame) {
      result.newsReport = NewsReport.StationEvacuated;
      if (SSshuttle.isHijacked()) result.newsReport = NewsReport.ShuttleHijack;
    }
    return result;
  }
}

/** The endgame results: the news report the round ends with */
export enum NewsReport {
  NukeNearMiss = "nuke_near_miss",
  NukeMissStation = "nuke_miss_station",
  NukeSyndicateBase = "nuke_syndicate_base",
  StationDestroyedNuke = "station_destroyed_nuke",
  StationEvacuated = "station_evacuated",
  BlobWin = "blob_win",
  BlobNuke = "blob_nuke",
  BlobDestroyed = "blob_destroyed",
  CultEscape = "cult_escape",
  CultFailure = "cult_failure",
  CultSummon = "cult_summon",
  NukeMiss = "nuke_miss",
  OperativesKilled = "operatives_killed",
  OperativeSkirmish = "operative_skirmish",
  RevsWin = "revs_win",
  RevsLose = "revs_lose",
  WizardKilled = "wizard_killed",
  StationNuked = "station_nuked",
  ClockSummon = "clock_summon",
  ClockSilicons = "clock_silicons",
  ClockProselytization = "clock_proselytization",
  ShuttleHijack = "shuttle_hijack",
}

export interface RoundResult {
  modeResult: string;
  newsReport: NewsReport | null;
}

type GameModeClass = new () => GameMode;
/** config.gamemode_cache: every mode, by config tag */
const modeTypes = new Map<string, GameModeClass>();

export function registerGameMode(type: GameModeClass): void {
  const tag = new type().configTag;
  modeTypes.set(tag, type);
}

/** config.modes: the config tags of every registered mode */
export function modeTags(): string[] {
  return [...modeTypes.keys()];
}

/** config.votable_modes: every mode marked votable, and secret */
export function votableModes(): string[] {
  const out: string[] = [];
  for (const [tag, type] of modeTypes) if (new type().votable && !out.includes(tag)) out.push(tag);
  out.push("secret");
  return out;
}

/** config.pick_mode(): the mode with this config tag, or extended */
export function pickMode(tag: string): GameMode {
  const type = modeTypes.get(tag) ?? modeTypes.get("extended");
  if (!type) throw new Error("no extended game mode registered");
  return new type();
}

/** Applies MIN_POP and MAX_POP to a freshly made mode */
function applyPopulationLimits(M: GameMode): void {
  const min = gameOptions.minPop.get(M.configTag);
  const max = gameOptions.maxPop.get(M.configTag);
  if (min) M.requiredPlayers = min;
  if (max) M.maximumPlayers = max;
}

/** config.get_runnable_modes(): every mode secret could pick right now, with its weight */
export function runnableModes(readyPlayers: Player[]): [GameMode, number][] {
  const out: [GameMode, number][] = [];
  for (const type of modeTypes.values()) {
    const M = new type();
    if (M.probability <= 0) continue;
    applyPopulationLimits(M);
    if (M.canStart(readyPlayers)) out.push([M, repeatedModeWeight(M.configTag, M.probability)]);
  }
  return out;
}

/** The config tags of the modes this many ready players are enough, and not too many, for */
export function gameModesForPopulation(players: number): Set<string> {
  const out = new Set<string>();
  for (const type of modeTypes.values()) {
    const M = new type();
    applyPopulationLimits(M);
    if (M.requiredPlayers <= players && (M.maximumPlayers < 0 || M.maximumPlayers >= players)) out.add(M.configTag);
  }
  return out;
}

/** config.get_runnable_midround_modes(): the modes a round could convert to */
function runnableMidroundModes(crew: number, current: GameMode): [GameMode, number][] {
  const out: [GameMode, number][] = [];
  for (const type of modeTypes.values()) {
    if (current instanceof type && current.constructor === type) continue;
    const M = new type();
    if (M.probability <= 0) continue;
    applyPopulationLimits(M);
    if (M.requiredPlayers > crew) continue;
    if (M.maximumPlayers >= 0 && M.maximumPlayers < crew) continue;
    out.push([M, M.probability]);
  }
  return out;
}

/** config.mode_reports and config.mode_false_report_weight, keyed by report type */
function modeReports(): { reports: Map<string, string>; falseReportWeights: Map<string, number> } {
  const reports = new Map<string, string>();
  const falseReportWeights = new Map<string, number>();
  for (const type of modeTypes.values()) {
    const M = new type();
    reports.set(M.reportType, M.generateReport());
    falseReportWeights.set(M.reportType, M.falseReportWeight);
  }
  return { reports, falseReportWeights };
}

/** pickweight(): a random entry, weighted */
export function pickWeighted<T>(entries: [T, number][]): T {
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = Math.random() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return entries[entries.length - 1][0];
}

/** pickweightAllowZero(): like pickweight, but null once every weight is zero */
function pickWeightAllowZero(weights: Map<string, number>): string | null {
  const entries = [...weights].filter(([, w]) => w > 0);
  return entries.length ? pickWeighted(entries) : null;
}


/** is_centcom_level() */
function isCentcomLevel(z: number): boolean {
  return world.levelsWithTrait("centcom").some((l) => l.z === z);
}

/** Alive, not a brain, and holding an antagonist role */
function isLivingAntag(M: Mob): boolean {
  return !M.destroyed && M.stat !== Stat.Dead && !M.isType("/mob/dead") && !M.isType("/mob/living/brain") && !!M.mind?.isAntag();
}

/** display_roundstart_logout_report(): admins hear who disconnected, died or ghosted in the first minutes */
function displayRoundstartLogoutReport(): void {
  const lines = ["<span class='boldnotice'>Roundstart logout report</span>"];
  for (const L of world.mobs) {
    if (!L.isType("/mob/living") || !L.userkey || !L.mind) continue;
    const job = (L as Mob & { job?: string | null }).job ?? "";
    const who = `<b>${L.name}</b> (${L.userkey}), the ${job}`;
    const client = L.client;
    if (!client) {
      const ghost = [...world.mobs].find((g) => g.isType("/mob/dead/observer") && g.mind === L.mind);
      if (!ghost) lines.push(`${who} (<font color='#ffcc00'><b>Disconnected</b></font>)`);
      else if (L.stat === Stat.Dead) lines.push(`${who} (${(L as Mob & { suiciding?: boolean }).suiciding ? "<span class='boldannounce'>Suicide</span>" : "Dead"})`);
      else if (!(ghost as Mob & { canReenter?: boolean }).canReenter) lines.push(`${who} (<span class='boldannounce'>Ghosted</span>)`);
      continue;
    }
    let failed = true;
    if (client.isAfk(ROUNDSTART_LOGOUT_REPORT_TIME * 50)) lines.push(`${who} (<font color='#ffcc00'><b>Connected, Inactive</b></font>)`);
    else if (L.stat && (L as Mob & { suiciding?: boolean }).suiciding) lines.push(`${who} (<span class='boldannounce'>Suicide</span>)`);
    else if (L.stat === Stat.Unconscious) lines.push(`${who} (Dying)`);
    else if (L.stat === Stat.Dead) lines.push(`${who} (Dead)`);
    else failed = false;
    // People who died or left gain no reputation; people who rolled antagonist still lose theirs
    if (failed && (antagRepChange.get(client.userkey) ?? 0) > 0) antagRepChange.set(client.userkey, 0);
  }
  for (const p of world.clients()) if (p.isAdmin()) p.toChat(lines.join("<br>"));
}
