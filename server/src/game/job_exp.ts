// Playtime ("exp") tracking and the playtime locks on jobs, ported from modules/jobs/job_exp.dm and the exp maps in
// modules/jobs/jobs.dm. Every minute each player who isn't AFK earns time as Living (plus their job, ghost role or
// antagonist role) or as Ghost (or Admin, for a dead admin). Jobs with exp requirements stay locked until the player
// has enough time in the job's exp type: crew time, or department time for heads under USE_EXP_RESTRICTIONS_HEADS_DEPARTMENT.
import { settings } from "../config";
import { db } from "../database/db";
import { Stat } from "../engine/mob";
import type { Player } from "../net/player";
import { Living } from "./mobs/living";
import { Observer } from "./mobs/observer";
import {
  JOBS, COMMAND_POSITIONS, ENGINEERING_POSITIONS, MEDICAL_POSITIONS, SCIENCE_POSITIONS, SUPPLY_POSITIONS, SECURITY_POSITIONS,
  CIVILIAN_POSITIONS, type Job,
} from "./jobs";

/** EXP_TYPE_*: the playtime categories */
export enum ExpType {
  Living = "Living",
  Crew = "Crew",
  Command = "Command",
  Engineering = "Engineering",
  Medical = "Medical",
  Science = "Science",
  Supply = "Supply",
  Security = "Security",
  Silicon = "Silicon",
  Service = "Service",
  Antag = "Antag",
  Special = "Special",
  Ghost = "Ghost",
  Admin = "Admin",
}

/** DB_FLAG_EXEMPT: the player's jobs are all unlocked whatever their playtime */
export const DB_FLAG_EXEMPT = 1;

const SILICON_TITLES: readonly string[] = ["AI", "Cyborg"];

/** GLOB.exp_jobsmap: the job titles whose time counts toward each department type */
const expJobsmap = (): Partial<Record<ExpType, readonly string[]>> => ({
  [ExpType.Crew]: [...new Set([...COMMAND_POSITIONS, ...ENGINEERING_POSITIONS, ...MEDICAL_POSITIONS, ...SCIENCE_POSITIONS, ...SUPPLY_POSITIONS, ...SECURITY_POSITIONS, ...CIVILIAN_POSITIONS, ...SILICON_TITLES])],
  [ExpType.Command]: COMMAND_POSITIONS,
  [ExpType.Engineering]: ENGINEERING_POSITIONS,
  [ExpType.Medical]: MEDICAL_POSITIONS,
  [ExpType.Science]: SCIENCE_POSITIONS,
  [ExpType.Supply]: SUPPLY_POSITIONS,
  [ExpType.Security]: SECURITY_POSITIONS,
  [ExpType.Silicon]: SILICON_TITLES,
  [ExpType.Service]: CIVILIAN_POSITIONS,
});

/** GLOB.exp_specialmap: the categories that aren't jobs. Special lists the ghost roles that are tracked by name */
const EXP_SPECIALMAP: Partial<Record<ExpType, readonly string[]>> = {
  [ExpType.Living]: [],
  [ExpType.Antag]: [],
  [ExpType.Special]: ["Lifebringer", "Ash Walker", "Exile", "Servant Golem", "Free Golem", "Hermit", "Translocated Vet", "Escaped Prisoner", "Hotel Staff", "SuperFriend", "Space Syndicate", "Ancient Crew", "Space Doctor", "Space Bartender", "Beach Bum", "Skeleton", "Zombie", "Space Bar Patron", "Lavaland Syndicate", "Ghost Role", "Space Merchant"],
  [ExpType.Ghost]: [],
};

const isHeadOrAI = (title: string) => COMMAND_POSITIONS.includes(title) || title === "AI";

/** job_is_xp_locked(): whether the config locks this job behind playtime at all */
function jobIsXpLocked(title: string): boolean {
  if (!settings.game.useExpRestrictionsHeads && isHeadOrAI(title)) return false;
  if (!settings.game.useExpRestrictionsOther && !isHeadOrAI(title)) return false;
  return true;
}

/** job/get_exp_req_amount(): minutes needed, overridden for heads by USE_EXP_RESTRICTIONS_HEADS_HOURS */
function getExpReqAmount(job: Job): number {
  if (isHeadOrAI(job.title) && settings.game.useExpRestrictionsHeadsHours) return settings.game.useExpRestrictionsHeadsHours * 60;
  return job.expRequirements;
}

/** job/get_exp_req_type(): the type the time must be in, the department's for heads under USE_EXP_RESTRICTIONS_HEADS_DEPARTMENT */
function getExpReqType(job: Job): string {
  if (isHeadOrAI(job.title) && settings.game.useExpRestrictionsHeadsDepartment && job.expTypeDepartment) return job.expTypeDepartment;
  return job.expType;
}

/** client/calc_exp_type(): the player's minutes across a department type's jobs, or -1 for an unknown type */
function calcExpType(p: Player, exptype: string): number {
  const typelist = expJobsmap()[exptype as ExpType];
  if (!typelist) return -1;
  let amount = 0;
  for (const job of typelist) amount += p.exp[job] ?? 0;
  return amount;
}

/** job/required_playtime_remaining(): the minutes the player still needs for this job, 0 if it is open to them */
export function requiredPlaytimeRemaining(job: Job, p: Player | null): number {
  if (!p) return 0;
  if (!settings.game.useExpTracking) return 0;
  if (!job.expRequirements || !job.expType) return 0;
  if (!jobIsXpLocked(job.title)) return 0;
  if (settings.game.useExpRestrictionsAdminBypass && p.isAdmin()) return 0;
  if (p.dbFlags & DB_FLAG_EXEMPT) return 0;
  const myExp = calcExpType(p, getExpReqType(job));
  const jobRequirement = getExpReqAmount(job);
  return myExp >= jobRequirement ? 0 : jobRequirement - myExp;
}

/** The lock shown in the job list: the time still needed and what it has to be in */
export function playtimeLock(job: Job, p: Player): string | null {
  const remaining = requiredPlaytimeRemaining(job, p);
  return remaining ? `${getExpFormat(remaining)} as ${getExpReqType(job)}` : null;
}

/** get_exp_format(): whole hours over an hour, otherwise minutes */
export function getExpFormat(expnum: number): string {
  if (expnum > 60) return `${Math.floor(expnum / 60)}h`;
  if (expnum > 0) return `${expnum}m`;
  return "0h";
}

/** client/get_exp_living() */
export function getExpLiving(p: Player): string {
  return getExpFormat(p.exp[ExpType.Living] ?? 0);
}

/** client/set_exp_from_db(): the play records, with every job and special category present */
export async function setExpFromDb(p: Player): Promise<void> {
  if (!settings.game.useExpTracking) return;
  const playRecords: Record<string, number> = await db.playtime(p.userkey);
  for (const rtype of JOBS.keys()) playRecords[rtype] ??= 0;
  for (const rtype of Object.keys(EXP_SPECIALMAP)) playRecords[rtype] ??= 0;
  p.exp = playRecords;
}

/** client/get_exp_report(): time per category, exemption, and which playtime-locked jobs are open */
export async function getExpReport(p: Player): Promise<string> {
  if (!settings.game.useExpTracking) return "Tracking is disabled in the server configuration file.";
  if (!Object.keys(p.exp).length) {
    await setExpFromDb(p);
    if (!Object.keys(p.exp).length) return `${p.key} has no records.`;
  }
  const playRecords = p.exp;
  const out: string[] = ["<UL>"];
  const expData = new Map<string, number>();
  for (const category of JOBS.keys()) expData.set(category, playRecords[category] ?? 0);
  for (const [category, inner] of Object.entries(EXP_SPECIALMAP)) {
    if (category === ExpType.Special || category === ExpType.Antag) for (const innercat of inner) expData.set(innercat, playRecords[innercat] ?? 0);
    else expData.set(category, playRecords[category] ?? 0);
  }
  if (p.dbFlags & DB_FLAG_EXEMPT) out.push("<LI>Exempt (all jobs auto-unlocked)</LI>");
  const living = expData.get(ExpType.Living) ?? 0;
  for (const [dep, minutes] of expData) {
    if (minutes <= 0) continue;
    if (living > 0) out.push(`<LI>${dep} ${getExpFormat(minutes)} (${Math.round((minutes / living) * 100)}%)</LI>`);
    else out.push(`<LI>${dep} ${getExpFormat(minutes)} </LI>`);
  }
  if (settings.game.useExpRestrictionsAdminBypass && p.isAdmin()) out.push("<LI>Admin (all jobs auto-unlocked)</LI>");
  out.push("</UL>");
  const jobsLocked: string[] = [];
  const jobsUnlocked: string[] = [];
  for (const job of JOBS.values()) {
    if (!job.expRequirements || !job.expType) continue;
    if (!jobIsXpLocked(job.title)) continue;
    if (!requiredPlaytimeRemaining(job, p)) jobsUnlocked.push(job.title);
    else jobsLocked.push(`${job.title} ${getExpFormat(calcExpType(p, getExpReqType(job)))} / ${getExpFormat(getExpReqAmount(job))} as ${getExpReqType(job)})`);
  }
  if (jobsUnlocked.length) out.push(`<BR><BR>Jobs Unlocked:<UL><LI>${jobsUnlocked.join("</LI><LI>")}</LI></UL>`);
  if (jobsLocked.length) out.push(`<BR><BR>Jobs Not Unlocked:<UL><LI>${jobsLocked.join("</LI><LI>")}</LI></UL>`);
  return out.join("");
}

/**
 * client/update_exp_list(): this minute's time for a player, by what they are doing, saved to the database.
 * The original skips special roles an admin has var-edited; minds can't be var-edited here.
 */
export function updateExpList(p: Player, minutes: number, announceChanges = false): void {
  if (!settings.game.useExpTracking) return;
  const mob = p.mob;
  const playRecords: Record<string, number> = {};
  const add = (key: string) => (playRecords[key] = (playRecords[key] ?? 0) + minutes);
  if (mob instanceof Living) {
    if (mob.stat !== Stat.Dead) {
      let rolefound = false;
      add(ExpType.Living);
      if (announceChanges) p.toChat(`<span class='notice'>You got: ${minutes} Living EXP!</span>`);
      const assigned = mob.mind?.assignedRole;
      if (assigned) {
        if (JOBS.has(assigned)) {
          rolefound = true;
          add(assigned);
          if (announceChanges) p.toChat(`<span class='notice'>You got: ${minutes} ${assigned} EXP!</span>`);
        }
        if (!rolefound && EXP_SPECIALMAP[ExpType.Special]!.includes(assigned)) {
          rolefound = true;
          add(assigned);
          if (announceChanges) mob.toChat(`<span class='notice'>You got: ${minutes} ${assigned} EXP!</span>`);
        }
        const trackedrole = mob.mind?.specialRole;
        if (trackedrole) {
          add(trackedrole);
          if (announceChanges) p.toChat(`<span class='notice'>You got: ${minutes} ${trackedrole} EXP!</span>`);
        }
      }
      if (!rolefound) add("Unknown");
    } else if (p.isAdmin()) {
      add(ExpType.Admin);
      if (announceChanges) p.toChat(`<span class='notice'>You got: ${minutes} Admin EXP!</span>`);
    } else {
      add(ExpType.Ghost);
      if (announceChanges) p.toChat(`<span class='notice'>You got: ${minutes} Ghost EXP!</span>`);
    }
  } else if (mob instanceof Observer) {
    add(ExpType.Ghost);
    if (announceChanges) p.toChat(`<span class='notice'>You got: ${minutes} Ghost EXP!</span>`);
  } else return;
  for (const [jtype, jvalue] of Object.entries(playRecords)) {
    if (!jvalue) continue;
    void db.addPlaytime(p.userkey, jtype, jvalue);
    p.exp[jtype] = (p.exp[jtype] ?? 0) + jvalue;
  }
}

/** SSblackbox.update_exp(): a minute for every player who isn't AFK */
export function updateExp(players: Iterable<Player>, mins: number, ann = false): void {
  for (const L of players) {
    if (!L.connected || L.isAfk()) continue;
    updateExpList(L, mins, ann);
  }
}

/** client/set_db_player_flags(): the player's flags from the database */
export async function setDbPlayerFlags(p: Player): Promise<boolean> {
  const flags = await db.playerFlags(p.userkey);
  if (flags === null) return false;
  p.dbFlags = flags;
  return true;
}

/** client/update_flag_db(): switches a player flag and saves it. False when it could not be saved */
export async function updateFlagDb(p: Player, newflag: number, state = false): Promise<boolean> {
  if (!(await setDbPlayerFlags(p))) return false;
  if (p.dbFlags & newflag && !state) p.dbFlags &= ~newflag;
  else p.dbFlags |= newflag;
  return db.setPlayerFlags(p.userkey, p.dbFlags);
}
