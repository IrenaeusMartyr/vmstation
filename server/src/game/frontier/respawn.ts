// The dead of the frontier (a departure, docs/2026-12-21-frontier.md): there is no evacuation to wait for and a crew is
// few, so a few minutes after dying a player may sign on again as somebody new, with any faction that has a place. The
// body stays where it fell, and a doctor who gets to it first may still bring them back.
import { world } from "../../engine/world";
import { Stat, type Mob } from "../../engine/mob";
import type { Player } from "../../net/player";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";
import { Observer } from "../mobs/observer";
import { Living } from "../mobs/living";
import { returnToLobby } from "../lobby";
import { displayTimeText } from "../util";
import { JOBS } from "../jobs";
import { addVerb } from "../verbs";
import { isFrontier } from "./mode";
import { postOfTitle } from "./factions";

/** When each player last died, by userkey, and whether they have been told they may sign on again */
const died = new Map<string, { at: number; told: boolean }>();

const LINK = "<a href='#' data-action='ui' data-ui='frontier' data-act='signon'>Sign on again</a>";
export const signOnWait = () => settings.game.frontierRespawnMinutes * 600;

/** How long until they may, in deciseconds: nothing for those who only came to watch */
export function waitLeft(p: Player): number {
  const d = died.get(p.userkey);
  return d ? Math.max(0, d.at + signOnWait() - world.time) : 0;
}
const isDead = (p: Player) => (p.mob instanceof Observer ? true : p.mob instanceof Living && p.mob.stat === Stat.Dead);

/** Somebody who had a post and is a ghost, whichever way it came about: the wait starts from when that is noticed */
function departed(p: Player) {
  if (died.has(p.userkey) || !postOfTitle((p.mind ?? p.mob?.mind)?.assignedRole ?? "")) return;
  died.set(p.userkey, { at: world.time, told: false });
}
/** Back to the muster board. False with a word about why when it can't be yet */
export function signOnAgain(p: Player): boolean {
  if (p.inLobby || !p.mob) return false;
  if (!isDead(p)) {
    p.toChat("<span class='warning'>You are still alive, and your crew is counting on it.</span>");
    return false;
  }
  departed(p);
  const wait = waitLeft(p);
  if (wait > 0) {
    p.toChat(`<span class='notice'>You can sign on with a crew again in ${displayTimeText(wait)}.</span>`);
    return false;
  }
  // Their post is open again: a ship can't go the rest of the round without a captain
  const role = (p.mind ?? p.mob.mind)?.assignedRole;
  const job = role && postOfTitle(role) ? JOBS.get(role) : null;
  if (job && died.has(p.userkey) && job.currentPositions > 0) job.currentPositions--;
  died.delete(p.userkey);
  log(LogCategory.Game, `${p.userkey} signs on again after dying as ${p.mob.name}`);
  const ghost = p.mob;
  returnToLobby(p);
  if (ghost instanceof Observer && !ghost.destroyed) ghost.qdel();
  return true;
}

/** Once every couple of seconds: tells the dead when their wait is up */
export function tickDead() {
  for (const p of world.players) {
    if (p.inLobby || !p.connected || !p.mob) continue;
    if (!isDead(p)) {
      died.delete(p.userkey);
      continue;
    }
    departed(p);
    const d = died.get(p.userkey);
    if (!d || d.told) continue;
    if (waitLeft(p) > 0) continue;
    d.told = true;
    p.toChat(`<span class='ghostalert'>You can sign on with a crew again, as somebody new. ${LINK}</span>`);
    p.windowFlash();
  }
}

if (isFrontier()) {
  world.events.on("mobDeath", (M: Mob) => {
    const p = M.client;
    if (!p || !postOfTitle(M.mind?.assignedRole ?? "")) return;
    died.set(p.userkey, { at: world.time, told: false });
    p.toChat(`<span class='notice'>You can sign on with a crew again in ${displayTimeText(signOnWait())}, unless a doctor gets to you first. ${LINK}</span>`);
  });
  addVerb({ name: "sign_on_again", label: "Sign On Again", category: "OOC", available: (p) => !p.inLobby && isDead(p), run: (p) => void signOnAgain(p) });
}
