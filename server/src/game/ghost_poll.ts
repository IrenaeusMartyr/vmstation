// A ghost poll: "do you want to be X?" with a volunteer link in every ghost's chat. After the time is up,
// the volunteers who are still ghosts come back for the caller to pick from (pollCandidatesForMob)
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import type { Player } from "../net/player";
import { Observer } from "./mobs/observer";
import { registerUI } from "./ui";

const polls = new Map<number, Set<Player>>();
let nextPoll = 1;
export function pollGhosts(question: string, seconds = 30): Promise<Player[]> {
  const id = nextPoll++;
  polls.set(id, new Set());
  for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>${e(question)} <a href='#' data-action='ui' data-ui='ghostpoll' data-act='volunteer' data-poll='${id}'>(Volunteer)</a></span>`);
  return new Promise((resolve) => setTimeout(() => {
    const out = [...(polls.get(id) ?? [])].filter((p) => p.mob instanceof Observer);
    polls.delete(id);
    resolve(out);
  }, seconds * (process.env.VMSTATION_ENV === "testing" ? 10 : 1000))); // tests don't wait half a minute
}
/** pollCandidates() with a group: ask these particular players a yes-or-no question */
const groupPolls = new Set<number>();
export function pollGroup(question: string, group: Player[], seconds = 30): Promise<Player[]> {
  const id = nextPoll++;
  polls.set(id, new Set());
  groupPolls.add(id);
  for (const p of group) p.toChat(`<span class='ghostalert'>${e(question)} <a href='#' data-action='ui' data-ui='ghostpoll' data-act='volunteer' data-poll='${id}'>(Yes)</a></span>`);
  return new Promise((resolve) => setTimeout(() => {
    const out = [...(polls.get(id) ?? [])].filter((p) => group.includes(p));
    polls.delete(id);
    groupPolls.delete(id);
    resolve(out);
  }, seconds * (process.env.VMSTATION_ENV === "testing" ? 100 : 1000)));
}
/** Answer a poll directly (tests and admin tools) */
export function answerPoll(p: Player, id: number) {
  polls.get(id)?.add(p);
}
registerUI("ghostpoll", (p, action, params) => {
  const set = polls.get(Number(params.poll));
  if (action !== "volunteer" || !set) return p.toChat("<span class='warning'>Too late.</span>");
  if (!(p.mob instanceof Observer) && !groupPolls.has(Number(params.poll))) return;
  set.add(p);
  p.toChat("<span class='notice'>You have volunteered.</span>");
});

