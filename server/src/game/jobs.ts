// Jobs and outfits. The job list, slots, access and outfits come from the original /datum/job and
// /datum/outfit vars in the typetree. The "who gets what job" logic is ported from SSjob
import type { Trait } from "../engine/traits";
import { settings } from "../config";
import { subtypesOf, resolvedVars, typeExists } from "../engine/typetree";
import { world } from "../engine/world";
import type { Turf } from "../engine/turf";
import type { Item } from "../engine/item";
import { Stat, type Mob } from "../engine/mob";
import { Human, speciesPath, type SlotName } from "./mobs/human";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { shuffle, pick } from "./util";
import { allStationAccess, ACCESS } from "./access";
import { openAccount } from "./economy";
import { mindOf, type Mind } from "./mind";

export interface Job {
  id: string;
  title: string;
  department: string;
  departmentFlag: number;
  flag: number;
  faction: string;
  totalPositions: number;
  spawnPositions: number;
  /** The job's own slots, restored when it stops being the overflow role */
  initialTotalPositions: number;
  initialSpawnPositions: number;
  currentPositions: number;
  supervisors: string;
  selectionColor: string;
  outfit: string | null;
  access: number[];
  minimalAccess: number[];
  /** Hours of playtime needed */
  expRequirements: number;
  minimalPlayerAge: number;
  displayOrder: number;
  paycheck: number;
  isHead: boolean;
  silicon: boolean;
  /** Original department_head: who's your boss (titles). The ID console uses it for demotions */
  departmentHead: string[];
  /** Traits added to the mind of the mob assigned this job */
  mindTraits: Trait[];
}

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
export const jobState = { overflowRole: "Assistant" };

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

const DEPARTMENTS: Record<string, string[]> = {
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
  for (const p of subtypesOf("/datum/job")) {
    const v = resolvedVars(p);
    const title = String(v.title ?? "");
    if (!title || title === "NOPE") continue;
    const num = (x: unknown) => (Array.isArray(x) ? x.filter((n) => typeof n === "number") as number[] : []);
    const job: Job = {
      id: p.split("/").pop()!,
      title,
      department: departmentOf(title),
      departmentFlag: Number(v.departmentFlag ?? 0),
      flag: Number(v.flag ?? 0),
      faction: String(v.faction ?? "Station"),
      totalPositions: Number(v.totalPositions ?? 0),
      spawnPositions: Number(v.spawnPositions ?? 0),
      initialTotalPositions: Number(v.totalPositions ?? 0),
      initialSpawnPositions: Number(v.spawnPositions ?? 0),
      currentPositions: 0,
      supervisors: String(v.supervisors ?? ""),
      selectionColor: String(v.selectionColor ?? "#ffffff"),
      outfit: (v.outfit as any)?.$type ?? null,
      access: num(v.access),
      minimalAccess: num(v.minimalAccess),
      expRequirements: Number(v.expRequirements ?? 0),
      minimalPlayerAge: Number(v.minimalPlayerAge ?? 0),
      displayOrder: Number(v.displayOrder ?? 0),
      paycheck: Number(v.paycheck ?? 5),
      isHead: DEPARTMENTS.Command.includes(title),
      silicon: title === "AI" || title === "Cyborg",
      departmentHead: (Array.isArray(v.departmentHead) ? v.departmentHead : []).map(String),
      mindTraits: (Array.isArray(v.mindTraits) ? v.mindTraits : []).map((t) => String(t) as Trait),
    };
    // The captain's access was a proc call (get_all_accesses) so the typetree couldn't see it
    if (title === "Captain") job.access = job.minimalAccess = allStationAccess();
    if (title === "Head of Personnel" && !job.access.length) job.access = job.minimalAccess = allStationAccess().filter((a) => a !== ACCESS.captain);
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

export function resetJobs() {
  for (const j of JOBS.values()) j.currentPositions = 0;
}

function hasOpenSlot(job: Job, roundstart: boolean) {
  const limit = roundstart ? job.spawnPositions : job.totalPositions;
  return limit < 0 || job.currentPositions < limit;
}

/** is this player allowed to be this job (bans, playtime) */
export function jobAvailableTo(job: Job, p: Player): string | null {
  const ban = p.roleBans.get(job.title) ?? p.roleBans.get(job.department);
  if (ban && (ban.until === 0 || ban.until > Date.now())) return ban.until ? `BANNED (${Math.ceil((ban.until - Date.now()) / 3600000)}h left)` : "BANNED";
  if (settings.game.jobPlaytimeRequirements && job.expRequirements && p.livingMinutes < job.expRequirements && !p.isAdmin()) return `${job.expRequirements - p.livingMinutes} more minutes`;
  return null;
}

/**
 * SSjob's DivideOccupations. Heads first, then high/medium/low prefs in passes, then assistants.
 * Returns player -> job title
 */
export function divideOccupations(players: Player[]): Map<Player, string> {
  resetJobs();
  const out = new Map<Player, string>();
  // Players the game mode already gave a role (wizards, operatives) don't take a station job
  const unassigned = shuffle(players.filter((p) => !p.mind?.assignedRole));
  // A job the game mode ruled out for this player's antagonist role
  const restricted = (p: Player, job: Job) => !!p.mind?.restrictedRoles.includes(job.title);
  const assign = (p: Player, job: Job) => {
    out.set(p, job.title);
    job.currentPositions++;
    unassigned.splice(unassigned.indexOf(p), 1);
  };
  const levels: ("high" | "medium" | "low")[] = ["high", "medium", "low"];
  // Pass 1: heads of staff, so the station always has someone in charge if anyone wants it
  for (const level of levels) {
    for (const job of jobList().filter((j) => j.isHead)) {
      const candidates = unassigned.filter((p) => p.prefs.jobPrefs[job.title] === level && !jobAvailableTo(job, p) && !restricted(p, job));
      if (candidates.length && hasOpenSlot(job, true)) assign(pick(candidates), job);
    }
  }
  // Pass 2: everyone else
  for (const level of levels) {
    for (const job of shuffle(jobList().filter((j) => !j.isHead && j.title !== jobState.overflowRole))) {
      for (const p of [...unassigned]) {
        if (!hasOpenSlot(job, true)) break;
        if (p.prefs.jobPrefs[job.title] === level && !jobAvailableTo(job, p) && !restricted(p, job)) assign(p, job);
      }
    }
  }
  // Leftovers get the overflow role (or go back to the lobby if they said so)
  const asst = JOBS.get(jobState.overflowRole)!;
  for (const p of [...unassigned]) {
    if (p.prefs.joinAsAssistant || p.prefs.jobPrefs[asst.title]) assign(p, asst);
  }
  // Antagonists can't back out to the lobby: they get a random open job, or the overflow role
  for (const p of [...unassigned]) {
    if (!p.mind?.specialRole) continue;
    const open = shuffle(jobList().filter((j) => !j.isHead && j !== asst && hasOpenSlot(j, true) && !jobAvailableTo(j, p) && !restricted(p, j)));
    assign(p, open[0] ?? asst);
  }
  return out;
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

/** Where should a job spawn. roundstart: the job's start landmark. latejoin: the arrivals shuttle like
 * SSjob.SendToLateJoin, falling back to latejoin landmarks, then start landmarks if the map has neither */
export function spawnPointFor(title: string, latejoin: boolean): Turf | null {
  const starts = landmarks("/obj/effect/landmark/start");
  const clear = (t: Turf | null) => !!t && !t.isBlocked();
  // Silicons have their own spots: the ai core, and cyborgs start at their landmark or robotics
  if (title === "AI") {
    const ai = landmarks("/obj/effect/landmark/start/ai").find((l) => !(l as any).used);
    if (ai) {
      (ai as any).used = true;
      return ai.getTurf();
    }
  }
  if (!latejoin) {
    const marks = starts.filter((l) => l.name === title && !(l as any).used);
    if (marks.length) {
      const m = pick(marks);
      (m as any).used = true;
      return m.getTurf();
    }
  }
  // Wherever the shuttle is right now, docked or out in hyperspace
  const arrivals = [...world.areas.values()].filter((a) => a.type.startsWith("/area/shuttle/arrival") && a.turfs.length);
  const seats = arrivals.flatMap((a) => a.turfs).filter((t) => clear(t) && t.contents.some((c) => c.isType("/obj/structure/chair")));
  if (seats.length) return pick(seats);
  const arrivalFloor = arrivals.flatMap((a) => a.turfs).filter(clear);
  if (arrivalFloor.length) return pick(arrivalFloor);
  const late = landmarks("/obj/effect/landmark/latejoin");
  if (late.length) return pick(late).getTurf();
  const own = starts.filter((l) => l.name === title);
  if (own.length) return pick(own).getTurf();
  const any = starts.filter((l) => l.name === "Assistant");
  if (any.length) return pick(any).getTurf();
  if (starts.length) return pick(starts).getTurf();
  return world.turfAt(128, 128, world.stationZ);
}

const landmarkCache = new Map<string, import("../engine/atom").Atom[]>();
/** All landmarks of a type on the map. Cached because walking 140k atoms every latejoin is a bit much */
export function landmarks(type: string) {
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

/** Dress a human in an outfit datum from the typetree. used for jobs and admin "select equipment" */
/** give_important_for_life(): the outfit a species needs to stay alive, like a plasmaman's envirosuit */
export function giveImportantForLife(h: Human): void {
  const species = speciesPath(h.speciesId);
  const outfit = species ? resolvedVars(species).outfitImportantForLife : null;
  const path = typeof outfit === "string" ? outfit : (outfit as { $type?: string } | null)?.$type;
  if (path) equipOutfit(h, path);
}

export function equipOutfit(h: Human, outfitPath: string, opts: { backpack?: string; jobTitle?: string; visualsOnly?: boolean } = {}) {
  if (!typeExists(outfitPath)) return false;
  const v = resolvedVars(outfitPath);
  const path = (x: unknown) => (typeof x === "string" ? x : (x as any)?.$type ?? null) as string | null;
  // backpack pref
  let back = path(v.back);
  if (back && opts.backpack === "Satchel" && path(v.satchel)) back = path(v.satchel);
  if (back && opts.backpack === "Duffel Bag" && path(v.duffelbag)) back = path(v.duffelbag);
  if (back && back === "/obj/item/storage/backpack" && path(v.backpack)) back = path(v.backpack);
  for (const [key, slot] of OUTFIT_SLOTS) {
    const t = key === "back" ? back : path(v[key]);
    if (!t || !typeExists(t) || t.startsWith("/obj/item/modular_computer")) continue;
    const item = world.spawn<Item>(t, null);
    if (slot === "l_hand" || slot === "r_hand") h.putInHand(item, slot === "l_hand" ? 0 : 1);
    else if (!h.equipToSlot(item, slot, true)) item.forceMove(h.getTurf());
  }
  // The survival box + backpack contents
  const bag = h.slots.back as any;
  const box = path(v.box);
  if (bag?.storageInsert && box && typeExists(box)) bag.storageInsert(world.spawn(box, null), null, true);
  const contents = v.backpackContents;
  if (bag?.storageInsert && contents && typeof contents === "object") {
    for (const [t, n] of Object.entries(contents as Record<string, number>)) {
      if (!typeExists(t)) continue;
      for (let i = 0; i < (Number(n) || 1); i++) bag.storageInsert(world.spawn(t, null), null, true);
    }
  }
  // Original outfit implants (sec and heads get mindshields). items/implants.ts does the implanting
  const imps = Array.isArray(v.implants) ? (v.implants as unknown[]).map(path).filter((x): x is string => !!x && typeExists(x)) : [];
  if (imps.length) world.events.emit("outfitImplants", h, imps);
  // post_equip(): the outfit's own finishing touches
  for (let p: string | null = outfitPath; p && p !== "/datum/outfit"; p = p.slice(0, p.lastIndexOf("/")) || null) {
    const fn = POST_EQUIP.get(p);
    if (fn) {
      fn(h, opts.visualsOnly ?? false, outfitPath);
      break;
    }
  }
  return true;
}

/** Outfits' post_equip() procs, by outfit type; a subtype without its own uses its parent's */
type PostEquip = (h: Human, visualsOnly: boolean, outfit: string) => void;
const POST_EQUIP = new Map<string, PostEquip>();
export function registerPostEquip(outfit: string, fn: PostEquip) {
  POST_EQUIP.set(outfit, fn);
}

/** Gives a fresh human their job: outfit, id card with access, pda name */
export function equipForJob(h: Human, job: Job, p: Player | null) {
  h.job = job.title;
  const mind = mindOf(h);
  mind.assignedRole = job.title;
  for (const t of job.mindTraits) mind.traits.add(t);
  // ENFORCE_HUMAN_AUTHORITY: heads of staff must be human (or a species with qualifiesForCommand)
  if (settings.game.enforceHumanAuthority && job.isHead && !h.species.qualifiesForCommand) h.setSpecies("human");
  if (job.outfit) equipOutfit(h, job.outfit, { backpack: p?.prefs.backpack, jobTitle: job.title });
  const card = h.getIdCard();
  if (card) {
    card.access = [...(job.access.length ? job.access : job.minimalAccess)];
    card.registeredName = h.realName;
    card.assignment = job.title;
    card.updateLabel?.();
    card.account = openAccount(h.realName, job.title).id;
  }
  const pda = h.slots.belt as any;
  if (pda?.setOwner) pda.setOwner(h.realName, job.title);
  // job perks that aren't items (the cook's Close Quarters Cooking lives in combat/martial.ts)
  world.events.emit("jobEquipped", h, job.title);
  // Plasmamen QoL (issue #3): spawn sealed in an envirosuit with internals already running
  if (h.speciesId === "plasmaman") {
    // Taking off the jumpsuit drops whatever clips onto it, so hold onto those and put them back after
    const keep: [SlotName, Item][] = [];
    for (const slot of ["wear_id", "belt", "l_store", "r_store"] as SlotName[]) {
      const it = h.slots[slot];
      if (it) {
        h.unequip(it, true);
        keep.push([slot, it]);
      }
    }
    for (const slot of ["w_uniform", "head", "wear_mask"] as SlotName[]) {
      const old = h.slots[slot];
      if (!old) continue;
      h.unequip(old, true);
      old.qdel();
    }
    equipOutfit(h, "/datum/outfit/plasmaman");
    for (const [slot, it] of keep) if (!h.equipToSlot(it, slot, true)) h.putInHands(it);
    const tank = [h.getActiveHeld(), h.getInactiveHeld()].find((i) => i?.isType("/obj/item/tank"));
    if (tank) {
      h.unequip(tank, true);
      if (!h.equipToSlot(tank, "belt", true) && !h.equipToSlot(tank, "s_store", true)) h.putInHands(tank);
    }
    h.toggleInternals();
  }
  log(LogCategory.Game, `${p?.ckey ?? "?"} spawned as ${h.realName}, the ${job.title}`);
}
