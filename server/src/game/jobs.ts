// Jobs and outfits. The job list, slots, access and outfits come from the original /datum/job and
// /datum/outfit vars in the typetree. The "who gets what job" logic is ported from SSjob
import { stage } from "./events/stage";
import { getPolicy } from "./policy";
import type { Trait } from "../engine/traits";
import { settings } from "../config";
import { subtypesOf, resolvedVars, typeExists } from "../engine/typetree";
import { world } from "../engine/world";
import type { Turf } from "../engine/turf";
import type { StartLandmark } from "./effects/effects";
import { escapeHtml, type Atom } from "../engine/atom";
import type { Item } from "../engine/item";
import { Stat, type Mob } from "../engine/mob";
import { Human, type SlotName } from "./mobs/human";
import { speciesHooks } from "./mobs/species";
import { addFingerprint } from "./forensics";
import { Living } from "./mobs/living";
import { messageAdmins, messageAdminsHtml } from "./announce";
import { Backbag, type Player } from "../net/player";
import { JoblessRole } from "@vmstation/shared";
import { log, LogCategory } from "../log";
import { shuffle, pick } from "./util";
import { ACCESS } from "./access";
import { openAccount } from "./economy";
import { mindOf, type Mind } from "./mind";
import { IdCard } from "./items/items";
import { applyPrefName, CustomNameId } from "./mobs/naming";
import { SSmapping } from "./map_config";
import { playtimeLock } from "./job_exp";
import { hasStation, isFrontier } from "./frontier/mode";
import { addAntagRepChange, antagRepChange } from "./antag_rep";
import { gameOptions } from "./gamemodes/game_options";
import { SSblackbox, FeedbackType } from "./blackbox";
import { autoDeadmin } from "../admin/deadmin";
import type { Movable } from "../engine/movable";
import { daysUntilOldEnough } from "./player_age";
import type { Pda } from "./items/pda";

/** DEADMIN_POSITION_*: the positions whose holders the auto-deadmin settings and preferences can deadmin */
const enum DeadminPosition {
  Head = 1 << 17,
  Security = 1 << 18,
  Silicon = 1 << 19,
}

/** /datum/job: a station job, its slots, access and outfit, and what happens when someone spawns as it */
export class Job {
  readonly id: string;
  readonly title: string;
  readonly department: string;
  readonly departmentFlag: number;
  readonly flag: number;
  readonly faction: string;
  totalPositions: number;
  spawnPositions: number;
  /** The job's own slots, restored when it stops being the overflow role */
  readonly initialTotalPositions: number;
  readonly initialSpawnPositions: number;
  currentPositions = 0;
  readonly supervisors: string;
  readonly selectionColor: string;
  readonly outfit: string | null;
  access: number[];
  minimalAccess: number[];
  /** exp_requirements: minutes of playtime needed */
  readonly expRequirements: number;
  /** antag_rep: the reputation a round in this job banks, unless antag_rep.txt says otherwise */
  readonly antagRep: number;
  /** exp_type: the playtime type the requirement is counted in */
  readonly expType: string;
  /** exp_type_department: the department type heads are counted in under USE_EXP_RESTRICTIONS_HEADS_DEPARTMENT */
  readonly expTypeDepartment: string;
  readonly minimalPlayerAge: number;
  readonly displayOrder: number;
  readonly paycheck: number;
  /** paycheck_department: the budget the paycheck comes from; vending machines of that department are free */
  readonly paycheckDepartment: string;
  readonly isHead: boolean;
  readonly silicon: boolean;
  /** department_head: who's your boss (titles). The ID console uses it for demotions */
  readonly departmentHead: string[];
  /** head_announce: the channels told the new department head's name */
  readonly headAnnounce: string[];
  /** mind_traits: traits added to the mind of the mob assigned this job */
  readonly mindTraits: Trait[];
  /** auto_deadmin_role_flags */
  readonly autoDeadminRoleFlags: number;

  constructor(readonly path: string) {
    const v = resolvedVars(path);
    const num = (x: unknown) => (Array.isArray(x) ? (x.filter((n) => typeof n === "number") as number[]) : []);
    const strs = (x: unknown) => (Array.isArray(x) ? x.map(String) : []);
    this.id = path.split("/").pop()!;
    this.title = String(v.title ?? "");
    this.department = departmentOf(this.title);
    this.departmentFlag = Number(v.departmentFlag ?? 0);
    this.flag = Number(v.flag ?? 0);
    this.faction = String(v.faction ?? "Station");
    this.totalPositions = this.initialTotalPositions = Number(v.totalPositions ?? 0);
    this.spawnPositions = this.initialSpawnPositions = Number(v.spawnPositions ?? 0);
    this.supervisors = String(v.supervisors ?? "");
    this.selectionColor = String(v.selectionColor ?? "#ffffff");
    this.outfit = (v.outfit as { $type?: string } | null)?.$type ?? null;
    this.access = num(v.access);
    this.minimalAccess = num(v.minimalAccess);
    this.expRequirements = Number(v.expRequirements ?? 0);
    this.expType = String(v.expType ?? "");
    this.antagRep = Number(v.antagRep ?? 10);
    this.expTypeDepartment = String(v.expTypeDepartment ?? "");
    this.minimalPlayerAge = Number(v.minimalPlayerAge ?? 0);
    this.displayOrder = Number(v.displayOrder ?? 0);
    this.paycheck = Number(v.paycheck ?? 5);
    this.paycheckDepartment = String(v.paycheckDepartment ?? "CIV");
    this.isHead = COMMAND_POSITIONS.includes(this.title);
    this.silicon = NONHUMAN_POSITIONS.includes(this.title);
    this.departmentHead = strs(v.departmentHead);
    this.headAnnounce = strs(v.headAnnounce);
    this.mindTraits = strs(v.mindTraits) as Trait[];
    this.autoDeadminRoleFlags = Number(v.autoDeadminRoleFlags ?? 0);
  }

  /** after_spawn(): H is the new mob; messages go to the player, whose key may not have moved over yet */
  afterSpawn(H: Mob, _M: Player | null, _latejoin: boolean): void {
    const mind = H.mind;
    if (mind) for (const t of this.mindTraits) mind.traits.add(t);
  }

  /** announce(): the new department head on their channels, once the round has started */
  announce(H: Mob): void {
    if (this.headAnnounce.length) SSjobHooks.onRoundstart(() => world.events.emit("announceNewHead", H, this.headAnnounce));
  }

  /** override_latejoin_spawn(): true when the job places latejoiners itself rather than on the arrivals shuttle */
  overrideLatejoinSpawn(): boolean {
    return false;
  }

  /** Not in the original: a job with a place of its own to start in (the frontier's crews, aboard their ships) puts them
   *  there itself, and says so */
  place(_H: Mob, _latejoin: boolean): boolean {
    return false;
  }

  /** special_check_latejoin(): a job-specific check on joining late */
  specialCheckLatejoin(_p: Player): boolean {
    return true;
  }

  /** GetAntagRep(): the ANTAG_REP config value for this job, or its own */
  getAntagRep(): number {
    return gameOptions.antagRep.get(this.title.toLowerCase()) ?? this.antagRep;
  }

  /** A new round: nobody has the job yet */
  resetRound(): void {
    this.currentPositions = 0;
  }

  /** config_check() */
  configCheck(): boolean {
    return true;
  }

  /**
   * equip(): the bank account, the human-authority species check, then the outfit. Jobs that turn the human into
   * something else (the AI and cyborgs) return the new mob
   */
  equip(H: Human, visualsOnly = false, announce = true, _latejoin = false, outfitOverride: string | null = null, p: Player | null = null): Mob {
    if (!visualsOnly) H.accountId = openAccount(H.realName, this.title).id;
    if (settings.game.enforceHumanAuthority && COMMAND_POSITIONS.includes(this.title) && H.speciesId !== "human") {
      H.setSpecies("human");
      applyPrefName(H, CustomNameId.Human, p);
    }
    H.species.beforeEquipJob(this.title, H, visualsOnly);
    const outfit = outfitOverride ?? this.outfit;
    if (outfit) equipOutfit(H, outfit, { visualsOnly, jobTitle: this.title });
    H.species.afterEquipJob(this.title, H);
    if (!visualsOnly && announce) this.announce(H);
    return H;
  }

  /** get_access(): minimal or full access by config, plus maintenance if everyone gets it */
  getAccess(): number[] {
    const L = [...(jobState.minimalAccess ? this.minimalAccess : this.access)];
    if (settings.game.everyoneHasMaintAccess && !L.includes(ACCESS.maint_tunnels)) L.push(ACCESS.maint_tunnels);
    // map_files/PubbyStation/job_changes.dm: its crematorium is security's
    if (SSmapping.config.mapName === "PubbyStation" && PUBBY_CREMATORIUM_JOBS.includes(this.title)) L.push(ACCESS.crematorium);
    return L;
  }

  /** check_config_for_sec_maint(): the warden and officers add this to their access */
  protected checkConfigForSecMaint(): number[] {
    return settings.game.securityHasMaintAccess ? [ACCESS.maint_tunnels] : [];
  }

  /** radio_help_message() */
  radioHelpMessage(M: Mob): void {
    M.toChat("<b>Prefix your message with :h to speak on your department's radio. To see other prefixes, look closely at your headset.</b>");
  }
}


const PUBBY_CREMATORIUM_JOBS: readonly string[] = ["Head of Security", "Warden", "Security Officer"];

/** Job classes by /datum/job path, for the jobs with procs of their own (game/job_types.ts and the like) */
const JOB_CLASSES = new Map<string, new (path: string) => Job>();
export function registerJob(path: string, cls: new (path: string) => Job) {
  JOB_CLASSES.set(path, cls);
}

/** SSticker.OnRoundstart(), which the ticker provides: run now if the round has started, otherwise once it does */
export const SSjobHooks = { onRoundstart: (fn: () => void) => fn() };

export const JOBS = new Map<string, Job>();

/** get_all_jobs() */
export const ALL_JOBS: readonly string[] = [
  "Assistant", "Captain", "Head of Personnel", "Bartender", "Cook", "Botanist", "Quartermaster", "Cargo Technician", "Shaft Miner", "Clown", "Mime",
  "Janitor", "Curator", "Lawyer", "Chaplain", "Chief Engineer", "Station Engineer", "Atmospheric Technician", "Chief Medical Officer", "Medical Doctor",
  "Chemist", "Geneticist", "Virologist", "Research Director", "Scientist", "Roboticist", "Head of Security", "Warden", "Detective", "Security Officer",
];

/** OVERFLOW_CAP: the overflow job's slots (-1 is unlimited) */
const OVERFLOW_CAP = -1;
/** SSjob.overflow_role: the job everyone left over gets (OVERFLOW_JOB) */
export const jobState = {
  overflowRole: "Assistant",
  /** CONFIG_GET(flag/jobs_have_minimal_access), which the minimal access threshold sets for each round */
  minimalAccess: settings.game.jobsHaveMinimalAccess,
  /** SSjob.prioritized_jobs: the jobs the ID console has asked new employees for */
  prioritizedJobs: new Set<Job>(),
};

/** set_overflow_role(): the new overflow job gets the overflow cap, the old one its own slots back */
export function setOverflowRole(newOverflowRole: string) {
  const newOverflow = JOBS.get(newOverflowRole);
  if (!newOverflow) return;
  newOverflow.spawnPositions = newOverflow.totalPositions = OVERFLOW_CAP;
  if (newOverflowRole !== jobState.overflowRole) {
    const old = JOBS.get(jobState.overflowRole);
    if (old) {
      old.spawnPositions = old.initialSpawnPositions;
      old.totalPositions = old.initialTotalPositions;
    }
    jobState.overflowRole = newOverflowRole;
    log(LogCategory.Game, `Overflow role set to : ${newOverflowRole}`);
  }
}

/** GLOB.command_positions: the heads of staff antagonists go after */
export const COMMAND_POSITIONS: readonly string[] = ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"];
/** GLOB.engineering_positions */
export const ENGINEERING_POSITIONS: readonly string[] = ["Chief Engineer", "Station Engineer", "Atmospheric Technician"];
/** GLOB.medical_positions */
export const MEDICAL_POSITIONS: readonly string[] = ["Chief Medical Officer", "Medical Doctor", "Geneticist", "Virologist", "Chemist"];
/** GLOB.science_positions */
export const SCIENCE_POSITIONS: readonly string[] = ["Research Director", "Scientist", "Roboticist"];
/** GLOB.supply_positions */
export const SUPPLY_POSITIONS: readonly string[] = ["Head of Personnel", "Quartermaster", "Cargo Technician", "Shaft Miner"];
/** GLOB.civilian_positions */
export const CIVILIAN_POSITIONS: readonly string[] = ["Bartender", "Botanist", "Cook", "Janitor", "Curator", "Lawyer", "Chaplain", "Clown", "Mime", "Assistant"];
/** GLOB.security_positions */
export const SECURITY_POSITIONS: readonly string[] = ["Head of Security", "Warden", "Detective", "Security Officer"];
/** GLOB.nonhuman_positions */
export const NONHUMAN_POSITIONS: readonly string[] = ["AI", "Cyborg", "pAI"];

/** The minds of the mobs whose assigned role is one of these jobs */
function mindsInRoles(roles: readonly string[], mobs: Iterable<Mob>, livingOnly: boolean): Mind[] {
  const found = new Set<Mind>();
  for (const M of mobs) {
    if (livingOnly && M.stat === Stat.Dead) continue;
    if (M.mind && roles.includes(M.mind.assignedRole ?? "")) found.add(M.mind);
  }
  return [...found];
}

/** SSjob.get_all_heads(): the mind of every mob holding a command job */
export function getAllHeads(): Mind[] {
  return mindsInRoles(COMMAND_POSITIONS, world.mobs, false);
}

/** SSjob.get_living_heads(): only living humans */
export function getLivingHeads(): Mind[] {
  return mindsInRoles(COMMAND_POSITIONS, world.instancesOf(Human), true);
}

/** SSjob.get_all_sec() */
export function getAllSec(): Mind[] {
  return mindsInRoles(SECURITY_POSITIONS, world.instancesOf(Human), false);
}

/** SSjob.get_living_sec() */
export function getLivingSec(): Mind[] {
  return mindsInRoles(SECURITY_POSITIONS, world.instancesOf(Human), true);
}

export const DEPARTMENTS: Record<string, string[]> = {
  Command: ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer", "Quartermaster"],
  Security: ["Head of Security", "Warden", "Detective", "Security Officer"],
  Engineering: ["Chief Engineer", "Station Engineer", "Atmospheric Technician"],
  Medical: ["Chief Medical Officer", "Medical Doctor", "Geneticist", "Virologist", "Chemist"],
  Science: ["Research Director", "Scientist", "Roboticist"],
  Supply: ["Head of Personnel", "Quartermaster", "Cargo Technician", "Shaft Miner"],
  Service: ["Head of Personnel", "Bartender", "Botanist", "Cook", "Janitor", "Curator", "Lawyer", "Chaplain", "Clown", "Mime", "Assistant"],
  Silicon: ["AI", "Cyborg"],
};

export function departmentOf(title: string): string {
  for (const [d, list] of Object.entries(DEPARTMENTS)) if (list.includes(title) && d !== "Command") return d;
  return "Service";
}

export function loadJobs() {
  JOBS.clear();
  for (const p of subtypesOf("/datum/job")) {
    // The frontier's posts, and the station's jobs only where there is a station (game/frontier/crew.ts, muster.ts)
    if (p.startsWith("/datum/job/frontier/") ? !isFrontier() : isFrontier() && !hasStation()) continue;
    const title = String(resolvedVars(p).title ?? "");
    if (!title || title === "NOPE") continue;
    const job = new (JOB_CLASSES.get(p) ?? Job)(p);
    if (!job.configCheck()) continue;
    JOBS.set(title, job);
  }
  // SSjob Initialize(): set_overflow_role(OVERFLOW_JOB)
  jobState.overflowRole = "";
  setOverflowRole("Assistant");
  return JOBS.size;
}

export function jobList(): Job[] {
  return [...JOBS.values()].sort((a, b) => a.displayOrder - b.displayOrder);
}

/** A new round: every job's own slots and nobody in them, as a world reboot leaves SSjob */
export function resetJobs() {
  jobState.prioritizedJobs.clear();
  for (const j of JOBS.values()) {
    j.totalPositions = j.initialTotalPositions;
    j.spawnPositions = j.initialSpawnPositions;
    j.resetRound();
  }
  const overflow = JOBS.get(jobState.overflowRole);
  if (overflow) overflow.spawnPositions = overflow.totalPositions = OVERFLOW_CAP;
  closeMapJobs();
  // ResetOccupations(): nobody in the lobby has banked anything this round yet
  for (const p of world.players) if (p.inLobby && p.mind) antagRepChange.set(p.userkey, 0);
}

/** vmstation: the jobs the station map has no place for get no slots, from the lobby on */
export function closeMapJobs() {
  for (const title of SSmapping.config.closedJobs) {
    const job = JOBS.get(title);
    if (job && title !== jobState.overflowRole) job.totalPositions = job.spawnPositions = 0;
  }
}

/** is_banned_from(userkey, rank): a ban from the job or its whole department */
export function isJobBanned(p: Player, title: string): boolean {
  const department = JOBS.get(title)?.department;
  const ban = p.roleBans.get(title) ?? (department ? p.roleBans.get(department) : undefined);
  return !!ban && (ban.until === 0 || ban.until > Date.now());
}

/** is this player allowed to be this job (bans, playtime) */
export function jobAvailableTo(job: Job, p: Player): string | null {
  if (isJobBanned(p, job.title)) {
    const ban = (p.roleBans.get(job.title) ?? p.roleBans.get(job.department))!;
    return ban.until ? `BANNED (${Math.ceil((ban.until - Date.now()) / 3600000)}h left)` : "BANNED";
  }
  const days = daysUntilOldEnough(p, job.minimalPlayerAge);
  return days ? `IN ${days} DAYS` : playtimeLock(job, p);
}

/** HandleFeedbackGathering(): how many of the players waiting for a job want each one, at what level, or can't have it */
function handleFeedbackGathering(players: Player[]) {
  for (const job of JOBS.values()) {
    const counts = { high: 0, medium: 0, low: 0, never: 0, banned: 0, young: 0 };
    for (const player of players) {
      const ban = player.roleBans.get(job.title) ?? player.roleBans.get(job.department);
      if (ban && (ban.until === 0 || ban.until > Date.now())) counts.banned++;
      else if (daysUntilOldEnough(player, job.minimalPlayerAge) || playtimeLock(job, player)) counts.young++;
      else {
        const level = player.prefs.jobPrefs[job.title];
        if (level === "high" || level === "medium" || level === "low") counts[level]++;
        else counts.never++;
      }
    }
    for (const [level, n] of Object.entries(counts)) SSblackbox.recordFeedback(FeedbackType.NestedTally, "job_preferences", n, [job.title, level]);
  }
}

/** The round start job lottery's state: the players still waiting for a job, and how many there were */
const assignment = {
  unassigned: [] as Player[],
  initialPlayersToAssign: 0,
  /** The jobs handed out so far, for the ticker to spawn */
  assigned: new Map<Player, string>(),
};

const JOB_LEVELS = ["high", "medium", "low"] as const;
type JobLevel = (typeof JOB_LEVELS)[number];

/** The checks every step of the lottery makes: bans, playtime, and the jobs the game mode ruled out for an antagonist */
function eligible(p: Player, job: Job): boolean {
  return !jobAvailableTo(job, p) && !p.mind?.restrictedRoles.includes(job.title);
}

/** AssignRole(): the player takes the job whether or not it has a slot left; the callers check the slots */
function assignRole(p: Player, rank: string): boolean {
  const job = JOBS.get(rank);
  if (!p.mind || !job || jobAvailableTo(job, p)) return false;
  p.mind.assignedRole = rank;
  assignment.assigned.set(p, rank);
  assignment.unassigned = assignment.unassigned.filter((x) => x !== p);
  job.currentPositions++;
  return true;
}

/** FindOccupationCandidates(): the players still waiting who want this job at this level */
function findOccupationCandidates(job: Job, level: JobLevel): Player[] {
  return assignment.unassigned.filter((p) => eligible(p, job) && p.prefs.jobPrefs[job.title] === level);
}

/** GiveRandomJob(): any job with a free slot, except the overflow role and the heads of staff */
function giveRandomJob(p: Player): boolean {
  for (const job of shuffle([...JOBS.values()])) {
    if (job.title === jobState.overflowRole || COMMAND_POSITIONS.includes(job.title)) continue;
    if (!eligible(p, job)) continue;
    if ((job.currentPositions < job.spawnPositions || job.spawnPositions === -1) && assignRole(p, job.title)) return true;
  }
  return false;
}

/** A head of staff job with room left, judged by its total rather than its roundstart slots */
const headHasRoom = (job: Job) => job.currentPositions < job.totalPositions || job.totalPositions === -1;

/** FillHeadPosition(): before anything else, one head of staff from whoever wants any head job most */
function fillHeadPosition(): boolean {
  for (const level of JOB_LEVELS) {
    for (const commandPosition of COMMAND_POSITIONS) {
      const job = JOBS.get(commandPosition);
      if (!job || !headHasRoom(job)) continue;
      const candidates = findOccupationCandidates(job, level);
      if (candidates.length && assignRole(pick(candidates), commandPosition)) return true;
    }
  }
  return false;
}

/** CheckHeadPositions(): at the start of each level, a candidate for every head job that wants it at that level */
function checkHeadPositions(level: JobLevel) {
  for (const commandPosition of COMMAND_POSITIONS) {
    const job = JOBS.get(commandPosition);
    if (!job || !headHasRoom(job)) continue;
    const candidates = findOccupationCandidates(job, level);
    if (candidates.length) assignRole(pick(candidates), commandPosition);
  }
}

/** FillAIPosition(): one pass over the levels for each AI slot */
function fillAIPosition(): boolean {
  const job = JOBS.get("AI");
  if (!job) return false;
  let aiSelected = 0;
  for (let i = job.totalPositions; i > 0; i--) {
    for (const level of JOB_LEVELS) {
      const candidates = findOccupationCandidates(job, level);
      if (candidates.length && assignRole(pick(candidates), "AI")) {
        aiSelected++;
        break;
      }
    }
  }
  return aiSelected > 0;
}

/** PopcapReached(): the hard or extreme population cap, counted in players already given a job */
function popcapReached(): boolean {
  const { hardPopcap, extremePopcap } = settings.game;
  if (!hardPopcap && !extremePopcap) return false;
  return assignment.initialPlayersToAssign - assignment.unassigned.length >= Math.max(hardPopcap, extremePopcap);
}

/** RejectPlayer(): back to the lobby, unreadied. Antagonists can't be turned away */
function rejectPlayer(p: Player) {
  if (p.mind?.specialRole) return;
  p.toChat("<b>You have failed to qualify for any job you desired.</b>");
  assignment.unassigned = assignment.unassigned.filter((x) => x !== p);
  p.ready = false;
}

/** HandleUnassigned(): a player none of whose preferences came up, by their jobless role preference */
function handleUnassigned(p: Player) {
  if (popcapReached()) rejectPlayer(p);
  else if (p.prefs.joblessRole === JoblessRole.BeOverflow) {
    if (isJobBanned(p, jobState.overflowRole) || !assignRole(p, jobState.overflowRole)) rejectPlayer(p);
  } else if (p.prefs.joblessRole === JoblessRole.BeRandomJob) {
    if (!giveRandomJob(p)) rejectPlayer(p);
  } else rejectPlayer(p);
}

/**
 * check_preferences(): a readied player with no jobs enabled who would rather return to the lobby can't get any
 * role, so they are unreadied; with antagonist preferences on, that looks like antag rolling, and the admins hear of it
 */
export function checkPreferences(p: Player): boolean {
  // On the frontier they have signed for a job by name
  if (isFrontier()) return true;
  if (p.prefs.joblessRole !== JoblessRole.ReturnToLobby) return true;
  if (Object.keys(p.prefs.jobPrefs).length) return true;
  if (!p.ineligibleForRoles) {
    p.toChat("<span class='danger'>You have no jobs enabled, along with return to lobby if job is unavailable. This makes you ineligible for any round start role, please update your job preferences.</span>");
  }
  p.ineligibleForRoles = true;
  p.ready = false;
  if (p.prefs.beSpecial.length) {
    log(LogCategory.Admin, `${p.userkey} just got booted back to lobby with no jobs, but antags enabled.`);
    messageAdminsHtml(`${escapeHtml(p.userkey)} just got booted back to lobby with no jobs enabled, but antag rolling enabled. Likely antag rolling abuse.`);
  }
  return false;
}

/**
 * DivideOccupations(): hands out the round start jobs, setting each mind's assigned role. Those who want the overflow
 * role get it first, then one head of staff and the AI are filled, then each preference level in turn has the heads
 * checked and every player offered their jobs in a shuffled order. Whoever is left goes by their jobless role, and
 * antagonists who can't go back to the lobby get a random job or the overflow role. Returns the players' jobs, or null
 * when a forced antagonist couldn't be placed and the round must be set up again
 */
export function divideOccupations(players: Player[], triai = false): Map<Player, string> | null {
  // Holder for Triumvirate is stored in the SSticker, this just processes it
  if (triai) {
    const A = JOBS.get("AI");
    if (A) A.spawnPositions = 3;
    for (const S of world.atoms.values()) if (S.isType("/obj/effect/landmark/start/ai/secondary")) (S as StartLandmark).latejoinOverride = true;
  }
  assignment.assigned = new Map();
  assignment.unassigned = players.filter((p) => p.ready && checkPreferences(p) && p.mind && !p.mind.assignedRole);
  assignment.initialPlayersToAssign = assignment.unassigned.length;
  if (!assignment.unassigned.length) return assignment.assigned;
  // Scale the number of open security officer slots to the population, and pick the round's access level
  setupOfficerPositions(assignment.unassigned.length);
  applyMinimalAccessThreshold(assignment.unassigned.length);
  assignment.unassigned = shuffle(assignment.unassigned);
  handleFeedbackGathering(assignment.unassigned);
  // Everyone who wants the overflow role gets it, whatever its slots
  const overflow = JOBS.get(jobState.overflowRole)!;
  for (const p of findOccupationCandidates(overflow, "low")) assignRole(p, jobState.overflowRole);
  fillHeadPosition();
  fillAIPosition();
  const shuffledOccupations = shuffle([...JOBS.values()]);
  for (const level of JOB_LEVELS) {
    checkHeadPositions(level);
    for (const p of [...assignment.unassigned]) {
      // The original turns the player away here, then still offers them their jobs
      if (popcapReached()) rejectPlayer(p);
      for (const job of shuffledOccupations) {
        if (!eligible(p, job) || p.prefs.jobPrefs[job.title] !== level) continue;
        if (job.currentPositions < job.spawnPositions || job.spawnPositions === -1) {
          assignRole(p, job.title);
          break;
        }
      }
    }
  }
  for (const p of [...assignment.unassigned]) handleUnassigned(p);
  // Antagonists who wanted to back out but can't: a random job, or the overflow role, or the round is set up again
  for (const p of [...assignment.unassigned]) {
    if (!giveRandomJob(p) && !assignRole(p, jobState.overflowRole)) return null;
  }
  return assignment.assigned;
}

/**
 * validate_required_jobs(): a game mode's alternative job groups. [{Captain: 1}, {"Head of Security": 1}] is
 * satisfied by a captain or a head of security. Returns the setup error, or null when a group is filled
 */
export function validateRequiredJobs(requiredJobs: readonly Readonly<Record<string, number>>[]): string | null {
  if (!requiredJobs.length) return null;
  for (const group of requiredJobs) {
    let groupOk = true;
    for (const [rank, amount] of Object.entries(group)) {
      const job = JOBS.get(rank);
      if (!job) return `Invalid job ${rank} in gamemode required jobs.`;
      if (job.currentPositions < amount) {
        groupOk = false;
        break;
      }
    }
    if (groupOk) return null;
  }
  return "Required jobs not present.";
}

/** A spot for someone arriving mid-round outside the job system: the arrivals shuttle's seats or floor, the latejoin
 * landmarks, then any start landmark */
export function latejoinSpawnPoint(): Turf | null {
  const floors = stage()?.floors();
  if (floors?.length) return pick(floors);
  const clear = (t: Turf | null) => !!t && !t.isBlocked();
  // Wherever the shuttle is right now, docked or out in hyperspace
  const arrivals = [...world.areas.values()].filter((a) => a.type.startsWith("/area/shuttle/arrival") && a.turfs.length);
  const seats = arrivals.flatMap((a) => a.turfs).filter((t) => clear(t) && t.contents.some((c) => c.isType("/obj/structure/chair")));
  if (seats.length) return pick(seats);
  const arrivalFloor = arrivals.flatMap((a) => a.turfs).filter(clear);
  if (arrivalFloor.length) return pick(arrivalFloor);
  const late = landmarks("/obj/effect/landmark/latejoin");
  if (late.length) return pick(late).getTurf();
  const starts = landmarks("/obj/effect/landmark/start");
  const any = starts.filter((l) => l.name === "Assistant");
  if (any.length) return pick(any).getTurf();
  if (starts.length) return pick(starts).getTurf();
  return world.turfAt(128, 128, world.stationZ);
}

/** GLOB.start_landmarks_list, shuffled as the round is set up so the crew don't always fill the spots in map order */
let startLandmarksList: StartLandmark[] = [];

export function shuffleStartLandmarks(): void {
  startLandmarksList = shuffle(landmarks("/obj/effect/landmark/start") as StartLandmark[]);
}

/** PostSetup(): every start landmark's after_round_start() */
export function startLandmarksAfterRoundStart(): void {
  for (const S of landmarks("/obj/effect/landmark/start") as StartLandmark[]) S.afterRoundStart();
}

/** GLOB.jobspawn_overrides[rank] */
const jobspawnOverrides = (rank: string) => (landmarks("/obj/effect/landmark/start") as StartLandmark[]).filter((l) => l.jobspawnOverride && l.name === rank);

/**
 * EquipRank()'s roundstart placement: the first free start landmark named for the job, or else the last other
 * landmark passed over on the way; a jobspawn override wins over both, and with no landmark at all, the latejoin spots
 */
function joinRoundstartPoint(H: Mob, rank: string): void {
  let S: StartLandmark | null = null;
  for (const sloc of startLandmarksList) {
    if (sloc.destroyed) continue;
    if (sloc.name !== rank) {
      S = sloc;
      continue;
    }
    if (sloc.loc?.contents.some((m) => m instanceof Living)) continue;
    S = sloc;
    sloc.used = true;
    break;
  }
  const overrides = jobspawnOverrides(rank);
  if (overrides.length) S = pick(overrides);
  if (S) joinPlayerHere(S, H, false);
  else {
    log(LogCategory.Game, `Couldn't find a round start spawn point for ${rank}`);
    sendToLateJoin(H);
  }
}

/** JoinPlayerHere(): onto the spot, buckled in if it is a chair and that was asked for */
function joinPlayerHere(dest: Atom, M: Mob, buckle: boolean): void {
  // No location check, and no message
  if (buckle && M instanceof Living && dest.isType("/obj/structure/chair") && (dest as Movable).buckleMob(M, false, false)) return;
  M.forceMove(dest.getTurf()!);
}

/** SSjob.latejoin_trackers: the arrivals shuttle's seats when it has any, otherwise the latejoin landmarks' turfs */
export const SSjobLatejoin = { arrivalSeats: (): Atom[] => [] };

function latejoinTrackers(): Atom[] {
  const seats = SSjobLatejoin.arrivalSeats().filter((C) => !C.destroyed && C.loc);
  return seats.length ? seats : landmarks("/obj/effect/landmark/latejoin").map((L) => L.getTurf()!).filter(Boolean);
}

/**
 * SSjob.SendToLateJoin(): a jobspawn override for the mind's job, a latejoin tracker, or a chair on the arrivals
 * shuttle, or an open spot on it
 */
export function sendToLateJoin(M: Mob, buckle = true): void {
  const role = M.mind?.assignedRole;
  const overrides = role ? jobspawnOverrides(role) : [];
  if (overrides.length) return joinPlayerHere(pick(overrides), M, false);
  const trackers = latejoinTrackers();
  if (trackers.length) return joinPlayerHere(pick(trackers), M, buckle);
  const A = [...world.areas.values()].find((a) => a.type === "/area/shuttle/arrival");
  if (A) {
    const C = A.turfs.flatMap((t) => t.contents).find((c) => c.isType("/obj/structure/chair"));
    if (C) return joinPlayerHere(C, M, buckle);
    const avail = A.turfs.filter((t) => !t.isBlocked());
    if (avail.length) return joinPlayerHere(pick(avail), M, false);
  }
  const arrivalsTurfs = shuffle([...world.areas.values()].filter((a) => a.isType("/area/shuttle/arrival")).flatMap((a) => a.turfs));
  if (arrivalsTurfs.length) return joinPlayerHere(arrivalsTurfs.find((t) => !t.isBlocked()) ?? arrivalsTurfs[0], M, false);
  const msg = `Unable to send mob ${M.name} to late join!`;
  messageAdmins(msg);
  log(LogCategory.Game, msg);
}

const landmarkCache = new Map<string, import("../engine/atom").Atom[]>();
/** All landmarks of a type on the map. Cached because walking 140k atoms every latejoin is a bit much */
export function landmarks(type: string) {
  // An event aboard ship has any clear floor for a landmark
  const floors = stage()?.floors();
  if (floors) return shuffle([...floors]).slice(0, 24).map((T) => ({ loc: T, destroyed: false, getTurf: () => T }) as unknown as Atom);
  let list = landmarkCache.get(type);
  if (!list) {
    list = [];
    for (const a of world.atoms.values()) if (a.isType(type) && a.loc) list.push(a);
    landmarkCache.set(type, list);
  }
  return list.filter((a) => !a.destroyed && a.loc);
}

const OUTFIT_SLOTS: [string, SlotName | "l_hand" | "r_hand"][] = [
  ["uniform", "w_uniform"], ["suit", "wear_suit"], ["back", "back"], ["belt", "belt"], ["gloves", "gloves"], ["shoes", "shoes"],
  ["head", "head"], ["mask", "wear_mask"], ["neck", "neck"], ["ears", "ears"], ["glasses", "glasses"], ["id", "wear_id"],
  ["suitStore", "s_store"], ["lPocket", "l_store"], ["rPocket", "r_store"], ["lHand", "l_hand"], ["rHand", "r_hand"],
];


/** An outfit's vars for one equip: pre_equip() may change them before anything is spawned */
export type OutfitVars = Record<string, unknown>;
/** A typepath out of an outfit var, which the typetree gives as a path or a { $type } */
export const outfitPath = (x: unknown) => (typeof x === "string" ? x : ((x as { $type?: string } | null)?.$type ?? null));

export interface EquipOptions {
  jobTitle?: string;
  visualsOnly?: boolean;
  /** Changes made to this outfit instance before it's put on (a zombie's outfit without its hand items) */
  outfitVars?: Partial<OutfitVars>;
}

/** equipOutfit() / datum/outfit/equip(): pre_equip, every slot, the box and backpack contents, implants, post_equip */
export function equipOutfit(h: Human, outfitPath_: string, opts: EquipOptions = {}) {
  if (!typeExists(outfitPath_)) return false;
  const v: OutfitVars = { ...resolvedVars(outfitPath_), ...opts.outfitVars };
  const visualsOnly = opts.visualsOnly ?? false;
  // A pre_equip() that runtimes in the original stops the whole equip
  if (outfitHandler(PRE_EQUIP, outfitPath_)?.(h, v, visualsOnly, opts) === false) return false;
  for (const [key, slot] of OUTFIT_SLOTS) {
    const t = outfitPath(v[key]);
    if (!t || !typeExists(t)) continue;
    // What's in the pockets doesn't show
    if (visualsOnly && (slot === "l_store" || slot === "r_store")) continue;
    const item = world.spawn<Item>(t, null);
    if (slot === "l_hand" || slot === "r_hand") h.putInHand(item, slot === "l_hand" ? 0 : 1);
    // A plasmaman's tank already hangs in suit storage: the job's item goes in the backpack, or a hand
    else if (slot === "s_store" && h.slots.s_store) {
      const bag = h.slots.back as (Item & { storageInsert?(I: Atom, user: Mob | null, silent: boolean): boolean }) | null;
      if (!bag?.storageInsert?.(item, null, true) && !h.putInHands(item, false)) item.qdel();
    }
    // equip_to_slot_or_del(): what the species (or a missing limb) can't wear is left out
    else if (!h.canEquip(item, slot, true) || !h.equipToSlot(item, slot, true)) item.qdel();
  }
  const accessory = outfitPath(v.accessory);
  if (accessory && typeExists(accessory)) {
    const U = h.slots.w_uniform as (Item & { attachAccessory?(a: Item, user: Mob | null, notify?: boolean): boolean }) | null | undefined;
    const I = world.spawn<Item>(accessory, null);
    if (!U?.attachAccessory?.(I, null, false)) I.qdel();
  }
  if (!visualsOnly) {
    // The survival box and the backpack contents
    const bag = h.slots.back as (Item & { storageInsert?(I: Atom, user: Mob | null, silent: boolean): boolean }) | null;
    const box = outfitPath(v.box);
    // new path(H): what fills itself when made looks at whose it is (plasmamen's survival boxes)
    const pack = (t: string) => {
      const I = world.spawn<Item>(t, h);
      if (!bag?.storageInsert?.(I, null, true)) I.qdel();
    };
    if (box && typeExists(box)) pack(box);
    const contents = v.backpackContents;
    if (contents && typeof contents === "object") {
      for (const [t, n] of Object.entries(contents as Record<string, number>)) {
        if (!typeExists(t)) continue;
        for (let i = 0; i < (Number(n) || 1); i++) pack(t);
      }
    }
  }
  // An outfit's undershirt sprite accessory
  const undershirt = outfitPath(v.undershirt);
  if (undershirt && typeExists(undershirt)) h.undershirt = String(resolvedVars(undershirt).name ?? h.undershirt);
  if (!h.slots.head && v.toggleHelmet && h.slots.wear_suit?.isType("/obj/item/clothing/suit/space/hardsuit")) {
    (h.slots.wear_suit as Item & { toggleHelmet(): void }).toggleHelmet();
  }
  outfitHandler(POST_EQUIP, outfitPath_)?.(h, v, visualsOnly, opts);
  if (!visualsOnly) {
    applyFingerprints(h);
    const tankSlot = POCKET_SLOTS[Number(v.internalsSlot)];
    if (tankSlot) {
      h.internal = h.slots[tankSlot] ?? null;
      h.updateHud();
    }
    // Implants (sec and heads get mindshields). items/implants.ts does the implanting
    const imps = Array.isArray(v.implants) ? (v.implants as unknown[]).map(outfitPath).filter((x): x is string => !!x && typeExists(x)) : [];
    if (imps.length) world.events.emit("outfitImplants", h, imps);
  }
  h.updateIcon();
  return true;
}

/** The slots internals_slot and pda_slot name: the pockets and suit storage (SLOT_L_STORE, SLOT_R_STORE, SLOT_S_STORE) */
const POCKET_SLOTS: Record<number, SlotName> = { 15: "l_store", 16: "r_store", 17: "s_store" };

/** apply_fingerprints(): everyone's prints are on what they start with, gloves or not */
function applyFingerprints(h: Human) {
  for (const I of [...h.getAllSlots(), ...h.held]) if (I) addFingerprint(I, h, true);
  for (const bag of [h.slots.back, h.slots.belt]) for (const I of bag?.contents ?? []) if (I.isType("/obj/item")) addFingerprint(I, h, true);
}

/** An outfit's pre_equip() or post_equip(), by outfit type; a subtype without its own uses its parent's */
type OutfitProc = (h: Human, v: OutfitVars, visualsOnly: boolean, opts: EquipOptions) => void | false;
const PRE_EQUIP = new Map<string, OutfitProc>();
const POST_EQUIP = new Map<string, OutfitProc>();
function outfitHandler(table: Map<string, OutfitProc>, outfit: string): OutfitProc | null {
  for (let p: string | null = outfit; p && p !== "/datum/outfit"; p = p.slice(0, p.lastIndexOf("/")) || null) {
    const fn = table.get(p);
    if (fn) return fn;
  }
  return null;
}
/** An outfit's post_equip(). The handler for a subtype replaces its parent's, so it calls the parent's itself */
export function registerPostEquip(outfit: string, fn: (h: Human, visualsOnly: boolean, outfit: string, v: OutfitVars) => void) {
  POST_EQUIP.set(outfit, (h, v, visualsOnly) => fn(h, visualsOnly, outfit, v));
}
/** An outfit's pre_equip(), which can change the outfit's slots before anything is worn. Returning false stops the
 * equip where the original runtimes */
export function registerPreEquip(outfit: string, fn: (h: Human, v: OutfitVars) => void | false) {
  PRE_EQUIP.set(outfit, (h, v) => fn(h, v));
}
/** A job outfit's pre_equip() and post_equip(), each run after /datum/outfit/job's own as the original's ..() does */
export function registerJobOutfit(outfit: string, procs: { pre?: OutfitProc; post?: OutfitProc }) {
  const pre = procs.pre;
  const post = procs.post;
  if (pre) PRE_EQUIP.set(outfit, (h, v, visualsOnly, opts) => (jobOutfitPreEquip(h, v, visualsOnly, opts), pre(h, v, visualsOnly, opts)));
  if (post) POST_EQUIP.set(outfit, (h, v, visualsOnly, opts) => (jobOutfitPostEquip(h, v, visualsOnly, opts), post(h, v, visualsOnly, opts)));
}


/** /datum/outfit/job/pre_equip(): the bag the player prefers */
function jobOutfitPreEquip(H: Human, v: OutfitVars, _visualsOnly: boolean, _opts: EquipOptions) {
  switch (H.backbag) {
    case Backbag.GreyBackpack:
      v.back = "/obj/item/storage/backpack";
      break;
    case Backbag.GreySatchel:
      v.back = "/obj/item/storage/backpack/satchel";
      break;
    case Backbag.GreyDuffelBag:
      v.back = "/obj/item/storage/backpack/duffelbag";
      break;
    case Backbag.LeatherSatchel:
      v.back = "/obj/item/storage/backpack/satchel/leather";
      break;
    case Backbag.DepartmentSatchel:
      v.back = v.satchel;
      break;
    case Backbag.DepartmentDuffelBag:
      v.back = v.duffelbag;
      break;
    default:
      v.back = v.backpack;
  }
}

/** /datum/outfit/job/post_equip(): the ID card gets the job's access and the bank account, the PDA its owner */
function jobOutfitPostEquip(h: Human, v: OutfitVars, visualsOnly: boolean, opts: EquipOptions) {
  if (visualsOnly) return;
  const jobtype = outfitPath(v.jobtype);
  const J = [...JOBS.values()].find((j) => j.path === jobtype) ?? JOBS.get(h.job ?? opts.jobTitle ?? "");
  if (!J) return;
  const C = h.slots.wear_id;
  if (C instanceof IdCard) {
    C.access = shuffle(J.getAccess());
    C.registeredName = h.realName;
    C.assignment = J.title;
    C.updateLabel();
    if (h.accountId !== null) C.account = h.accountId;
  }
  const PDA = h.slots[POCKET_SLOTS[Number(v.pdaSlot)] ?? "belt"] as Pda | null;
  if (PDA?.isType("/obj/item/pda")) {
    PDA.owner = h.realName;
    PDA.ownjob = J.title;
    PDA.updateLabel();
  }
}
PRE_EQUIP.set("/datum/outfit/job", jobOutfitPreEquip);
/** /datum/outfit/job/post_equip(), for a subtype's registerPostEquip() handler to run first as the original's ..() does */
export function runJobOutfitPost(h: Human, visualsOnly: boolean, outfit: string) {
  jobOutfitPostEquip(h, { ...resolvedVars(outfit) }, visualsOnly, { jobTitle: h.job ?? undefined });
}
POST_EQUIP.set("/datum/outfit/job", jobOutfitPostEquip);

/** handle_auto_deadmin_roles(): deadmin those taking a position the settings or their preferences deadmin for */
function handleAutoDeadminRoles(p: Player, rank: string) {
  const job = JOBS.get(rank);
  if (!p.rank || !job) return;
  const flags = job.autoDeadminRoleFlags;
  if (flags & DeadminPosition.Head && (settings.game.autoDeadminHeads || p.prefs.deadminHead)) autoDeadmin(p);
  else if (flags & DeadminPosition.Security && (settings.game.autoDeadminSecurity || p.prefs.deadminSecurity)) autoDeadmin(p);
  else if (flags & DeadminPosition.Silicon && (settings.game.autoDeadminSilicons || p.prefs.deadminSilicon)) autoDeadmin(p);
}

/** SSjob.EquipRank(): the job's gear, the welcome messages, then after_spawn(). Returns the mob, which may be a new one */
export function equipRank(H: Human, rank: string, latejoin: boolean, p: Player | null): Mob {
  const job = JOBS.get(rank);
  H.job = rank;
  const mind = mindOf(H);
  mind.assignedRole = rank;
  // At roundstart the crew are placed at their workstations
  const placed = job?.place(H, latejoin) ?? false;
  if (!latejoin && !placed) joinRoundstartPoint(H, rank);
  let M: Mob = H;
  if (job) M = job.equip(H, false, true, latejoin, null, p);
  M.toChat(`<b>You are the ${escapeHtml(rank)}.</b>`);
  if (job) {
    M.toChat(`<b>As the ${escapeHtml(rank)} you answer directly to ${escapeHtml(job.supervisors)}. Special circumstances may change this.</b>`);
    job.radioHelpMessage(M);
    if (settings.game.minimalAccessThreshold && !isFrontier()) M.toChat(`<span class='notice'><B>As this station was initially staffed with a ${jobState.minimalAccess ? "full crew, only your job's necessities" : "skeleton crew, additional access may"} have been added to your ID card.</B></span>`);
  }
  const relatedPolicy = getPolicy(rank);
  if (relatedPolicy) M.toChat(relatedPolicy);
  if (job && p) addAntagRepChange(p.userkey, job.getAntagRep());
  if (p?.rank) {
    if (settings.game.autoDeadminPlayers || p.prefs.deadminAlways) autoDeadmin(p);
    else handleAutoDeadminRoles(p, rank);
  }
  if (M instanceof Human && M.accountId !== null) M.mind?.storeMemory(`Your account ID is ${M.accountId}.`);
  // Note: this happens before the mob has a key in the original, so messages go to the player
  job?.afterSpawn(M, p, latejoin);
  log(LogCategory.Game, `${p?.userkey ?? "?"} spawned as ${M.realName}, the ${rank}`);
  return M;
}

/** SSjob.setup_officer_positions(): officer slots scale with the crew, and big teams get extra lockers */
export function setupOfficerPositions(unassigned: number) {
  const J = JOBS.get("Security Officer");
  if (!J) return;
  const ssc = settings.game.securityScalingCoeff;
  if (ssc > 0 && J.spawnPositions > 0) {
    const officerPositions = Math.min(12, Math.max(J.spawnPositions, Math.floor(unassigned / ssc)));
    log(LogCategory.Game, `Setting open security officer positions to ${officerPositions}`);
    J.totalPositions = officerPositions;
    J.spawnPositions = officerPositions;
  }
  // Spawn some extra equipment lockers if we have more than 5 officers
  const equipNeeded = J.totalPositions < 0 ? 12 : J.totalPositions;
  const spots = landmarks("/obj/effect/landmark/secequipment");
  for (let i = equipNeeded - 5; i > 0; i--) {
    const spawnloc = spots.shift();
    // We ran out of spare locker spawns!
    if (!spawnloc) break;
    world.spawn("/obj/structure/closet/secure_closet/security/sec", spawnloc.getTurf());
    spawnloc.qdel();
  }
}

/** The minimal access threshold: a full crew gets only what their job needs */
export function applyMinimalAccessThreshold(unassigned: number) {
  const mat = settings.game.minimalAccessThreshold;
  if (mat) jobState.minimalAccess = mat <= unassigned;
}

speciesHooks.equipOutfit = (H, path, visualsOnly) => void equipOutfit(H, path, { visualsOnly });
