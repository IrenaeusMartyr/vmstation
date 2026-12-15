// verbs/adminjump.dm: admins jumping to areas, turfs, mobs, coordinates and players, and bringing mobs and players
// to themselves or sending them to an area
import { world } from "../engine/world";
import { Mob } from "../engine/mob";
import type { Turf } from "../engine/turf";
import type { Area } from "../engine/area";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { prompts } from "../game/input";
import { addVerb, adminContextItems } from "../game/verbs";
import { messageAdmins } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { pick } from "../game/util";
import { adminTicketLog } from "./ahelp";
import { R_ADMIN } from "./rights";
import { SSblackbox, FeedbackType } from "../game/blackbox";

const adminLog = (text: string) => log(LogCategory.Admin, text);
const usr = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);

/** safepick() */
const safepick = <T,>(list: readonly T[]): T | null => (list.length ? pick(list) : null);

/** GLOB.sortedAreas: every area, by name */
const sortedAreas = () => [...world.areas.values()].sort((a, b) => a.name.localeCompare(b.name));

/** input() as anything in GLOB.sortedAreas */
async function pickArea(p: Player, message: string): Promise<Area | null> {
  if (!p.mob) return null;
  const areas = sortedAreas();
  const labels = areas.map((a, i) => `${a.name} [${i}]`);
  const choice = await prompts.choose(p.mob, message, labels);
  return choice === null ? null : (areas[labels.indexOf(choice)] ?? null);
}

/** input() as anything in sortKey(clients): pick a player in the game */
async function pickKey(p: Player): Promise<Player | null> {
  if (!p.mob) return null;
  const keys = [...world.players].filter((P) => P.mob && P.connected).sort((a, b) => a.key.localeCompare(b.key));
  const choice = await prompts.choose(p.mob, "Please, select a player!", keys.map((P) => P.key));
  return keys.find((P) => P.key === choice) ?? null;
}

/** The mob argument: what was right clicked, or a pick from the mob list */
async function mobArg(p: Player, args: Record<string, unknown>, title: string): Promise<Mob | null> {
  if (args.id !== undefined) {
    const M = world.get(Number(args.id));
    return M instanceof Mob ? M : null;
  }
  if (!p.mob) return null;
  const mobs = [...world.mobs].filter((m) => !m.destroyed).sort((a, b) => a.name.localeCompare(b.name));
  const labels = mobs.map((m) => `${m.name}${m.userkey ? ` (${m.userkey})` : ""} [${m.id}]`);
  const choice = await prompts.choose(p.mob, title, labels);
  return choice === null ? null : (mobs[labels.indexOf(choice)] ?? null);
}

/** jumptoarea(): a random open turf in the area */
async function jumpToArea(p: Player): Promise<void> {
  const A = await pickArea(p, "Area to jump to");
  if (!A || !p.mob) return;
  const T = safepick(A.turfs.filter((t) => !t.density));
  if (!T) {
    p.toChat("Nowhere to jump to!");
    return;
  }
  p.mob.forceMove(T);
  // AREACOORD(A): the area's own coordinates, those of its first turf
  const where = areaCoord(A.turfs[0] ?? null);
  adminLog(`${usr(p)} jumped to ${where}`);
  messageAdmins(`${usr(p)} jumped to ${where}`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Jump To Area");
}

/** jumptoturf() */
function jumpToTurf(p: Player, T: Turf): void {
  adminLog(`${usr(p)} jumped to ${areaCoord(T)}`);
  messageAdmins(`${usr(p)} jumped to ${areaCoord(T)}`);
  p.mob?.forceMove(T);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Jump To Turf");
}

/** jumptomob() */
function jumpToMob(p: Player, M: Mob): void {
  adminLog(`${usr(p)} jumped to ${keyName(M)}`);
  messageAdmins(`${usr(p)} jumped to ${keyName(M)} at ${areaCoord(M)}`);
  const A = p.mob;
  if (!A) return;
  if (M.getTurf() && M.loc) {
    SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Jump To Mob");
    A.forceMove(M.loc);
  } else A.toChat("This mob is not located in the game world.");
}

/** jumptocoord(): asks for the coordinates it isn't given (a chat link's) */
async function jumpToCoord(p: Player, a: Record<string, unknown>): Promise<void> {
  if (!p.mob) return;
  const coordinate = async (name: "x" | "y" | "z") => (typeof a[name] === "number" && Number.isInteger(a[name]) ? a[name] : p.mob && (await prompts.num(p.mob, "Jump to Coordinate", `t${name}`)));
  const tx = await coordinate("x");
  if (tx === null) return;
  const ty = await coordinate("y");
  if (ty === null) return;
  const tz = await coordinate("z");
  if (tz === null) return;
  const T = world.turfAt(tx, ty, tz);
  if (T) p.mob.forceMove(T);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Jump To Coordiate");
  messageAdmins(`${usr(p)} jumped to coordinates ${tx}, ${ty}, ${tz}`);
}

/** jumptokey() */
async function jumpToKey(p: Player): Promise<void> {
  const selection = await pickKey(p);
  if (!selection?.mob) {
    p.toChat("No keys found.");
    return;
  }
  const M = selection.mob;
  adminLog(`${usr(p)} jumped to ${keyName(M)}`);
  messageAdmins(`${usr(p)} jumped to ${keyName(M)}`);
  if (M.loc) p.mob?.forceMove(M.loc);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Jump To Key");
}

/** Getmob(): the mob comes to the admin */
function getMob(p: Player, M: Mob): void {
  const loc = p.mob?.getTurf();
  if (!loc) return;
  adminLog(`${usr(p)} teleported ${keyName(M)} to ${areaCoord(loc)}`);
  const msg = `${usr(p)} teleported ${keyName(M)} to ${areaCoord(loc)}`;
  messageAdmins(msg);
  if (M.userkey) adminTicketLog(M.userkey, msg);
  M.forceMove(loc);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Get Mob");
}

/** Getkey(): a player comes to the admin, and the admin steps onto them */
async function getKey(p: Player): Promise<void> {
  const selection = await pickKey(p);
  const M = selection?.mob;
  if (!M || !p.mob) return;
  adminLog(`${usr(p)} teleported ${keyName(M)}`);
  const msg = `${usr(p)} teleported ${keyName(M)}`;
  messageAdmins(msg);
  if (M.userkey) adminTicketLog(M.userkey, msg);
  const T = p.mob.getTurf();
  if (T) M.forceMove(T);
  if (M.loc) p.mob.forceMove(M.loc);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Get Key");
}

/** sendmob(): the mob to a random turf of an area */
async function sendMob(p: Player, M: Mob): Promise<void> {
  const A = await pickArea(p, "Pick an area.");
  if (!A) return;
  const T = safepick(A.turfs);
  if (T && M.forceMove(T)) {
    adminLog(`${usr(p)} teleported ${keyName(M)} to ${areaCoord(T)}`);
    const msg = `${usr(p)} teleported ${keyName(M)} to ${areaCoord(T)}`;
    messageAdmins(msg);
    if (M.userkey) adminTicketLog(M.userkey, msg);
  } else p.toChat("Failed to move mob to a valid location.");
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Send Mob");
}

addVerb({ name: "admin_jumptoarea", label: "Jump to Area", category: "Admin", rights: R_ADMIN, run: (p) => void jumpToArea(p) });
addVerb({ name: "admin_jumptoturf", label: "Jump to Turf", category: "hidden", rights: R_ADMIN, run: (p, a) => {
  const T = world.get(Number(a.id))?.getTurf();
  if (T) jumpToTurf(p, T);
} });
addVerb({ name: "admin_jumptomob", label: "Jump to Mob", category: "Admin", rights: R_ADMIN, run: async (p, a) => {
  const M = await mobArg(p, a, "Jump to Mob");
  if (M) jumpToMob(p, M);
} });
addVerb({ name: "admin_jumptocoord", label: "Jump to Coordinate", category: "Admin", rights: R_ADMIN, run: (p, a) => void jumpToCoord(p, a) });
addVerb({ name: "admin_jumptokey", label: "Jump to Key", category: "Admin", rights: R_ADMIN, run: (p) => void jumpToKey(p) });
addVerb({ name: "admin_getmob", label: "Get Mob", category: "Admin", rights: R_ADMIN, run: async (p, a) => {
  const M = await mobArg(p, a, "Mob to teleport");
  if (M) getMob(p, M);
} });
addVerb({ name: "admin_getkey", label: "Get Key", category: "Admin", rights: R_ADMIN, run: (p) => void getKey(p) });
addVerb({ name: "admin_sendmob", label: "Send Mob", category: "Admin", rights: R_ADMIN, run: async (p, a) => {
  const M = await mobArg(p, a, "Send Mob");
  if (M) await sendMob(p, M);
} });

// The right click menu: a turf to jump to, a mob to fetch or send away
adminContextItems.push((p, target) => {
  const items: { label: string; verb: string; args: Record<string, unknown> }[] = [];
  if (!p.checkRights(R_ADMIN)) return items;
  if (target.isTurf()) items.push({ label: "Jump to Turf", verb: "admin_jumptoturf", args: { id: target.id } });
  if (target instanceof Mob) items.push({ label: "Get Mob", verb: "admin_getmob", args: { id: target.id } }, { label: "Send Mob", verb: "admin_sendmob", args: { id: target.id } });
  return items;
});
