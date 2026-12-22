// The muster board (a departure, docs/2026-12-21-frontier.md): how a player picks a faction and a post, in place of the
// lobby's ready button and the station's job lottery. Before the round a post is signed for, first come first served,
// and everyone sees who has signed for what, so that friends can make up a crew. Once the round is on, a post is
// taken and its holder is aboard at once.
import type { MusterPacket } from "@vmstation/shared";
import { world } from "../../engine/world";
import type { Player } from "../../net/player";
import { DEPARTMENTS, JOBS, isJobBanned, jobAvailableTo, jobList, type Job } from "../jobs";
import { SSmapping } from "../map_config";
import { hasStation } from "./mode";
import { OLD_STATION_NAME } from "./oldstation";
import { FACTIONS, FACTION_IDS, POST_KINDS, SHIP_SPECS, cutterSpec, factionOfMind, standings, type FactionId, type PostId } from "./factions";
import { Post, jobOf, validPost } from "./crew";
import { callingFor, callingList, chooseCalling } from "./callings";
import { openManual } from "./manual";
import { roundInfo } from "./round";
import { SSticker } from "../ticker";
import { shuffle } from "../util";

/** What the board calls the old station, which is nobody's crew: its jobs are the station game's own */
const STATION = "station";
/** Who has signed for what, by userkey, before the round */
const signed = new Map<string, { faction: FactionId | typeof STATION; post: string }>();
export const signedAs = (p: Player) => signed.get(p.userkey) ?? null;
/** The old station's job somebody has signed for, or null */
export const signedFor = (p: Player): string | null => {
  const s = signed.get(p.userkey);
  return s?.faction === STATION && stationJob(s.post) ? s.post : null;
};
export const clearMuster = () => signed.clear();

/** The players signed on with a faction before the round, or playing for it once it's on */
function crewOf(faction: FactionId): Player[] {
  const playing = SSticker.hasRoundStarted();
  return [...world.players].filter((p) => p.connected && (playing ? !p.inLobby && factionOfMind(p.mind ?? p.mob?.mind) === faction : p.inLobby && signed.get(p.userkey)?.faction === faction));
}

/** How far ahead of the smallest crew a faction may get: always enough for a group of friends to crew one ship */
export function leadAllowed(total: number) {
  return Math.max(4, Math.ceil(total / 5));
}
/** Why a faction isn't taking anyone on now, or null */
export function closedBecause(faction: FactionId, p: Player | null = null): string | null {
  const counts = FACTION_IDS.map((id) => crewOf(id).filter((x) => x !== p).length);
  const total = counts.reduce((a, b) => a + b, 0);
  const mine = counts[FACTION_IDS.indexOf(faction)];
  return mine - Math.min(...counts) >= leadAllowed(total) ? "Full crew: another ship needs you more." : null;
}

// ---- the old station's jobs ----
const stationJob = (title: unknown): Job | null => {
  const J = hasStation() && typeof title === "string" ? JOBS.get(title) : null;
  return J && !(J instanceof Post) ? J : null;
};
const DUTIES: Record<string, string> = { Command: "Runs the station", Security: "Keeps the peace", Engineering: "Keeps the lights on", Medical: "Keeps people alive", Science: "Finds things out", Supply: "Fetches and digs", Service: "Makes it bearable", Silicon: "Obeys, by law" };
function stationBoard(p: Player): MusterPacket["station"] {
  if (!hasStation()) return null;
  const playing = SSticker.hasRoundStarted();
  const there = [...world.players].filter((x) => x.connected && (playing ? !x.inLobby && !!stationJob((x.mind ?? x.mob?.mind)?.assignedRole) : x.inLobby && signed.get(x.userkey)?.faction === STATION));
  const seen = new Set<string>();
  return {
    name: OLD_STATION_NAME, plan: SSmapping.config.mapName, crew: there.length,
    departments: Object.entries(DEPARTMENTS).map(([name, titles]) => ({
      name,
      posts: titles.map(stationJob).filter((J): J is Job => !!J && !seen.has(J.title) && !!seen.add(J.title) && (playing ? J.totalPositions !== 0 && J.title !== "AI" : J.spawnPositions !== 0)).map((J) => {
        const holders = playing ? there.filter((x) => (x.mind ?? x.mob?.mind)?.assignedRole === J.title).map((x) => x.mob?.realName ?? x.key) : there.filter((x) => signed.get(x.userkey)?.post === J.title).map((x) => x.key);
        const slots = playing ? J.totalPositions : J.spawnPositions;
        return {
          id: J.title, title: J.title, duty: DUTIES[name] ?? name, brief: `You wake on the old station, not on a ship, and work for nobody's flag. You answer to ${J.supervisors || "whoever turns up"}.`, officer: name === "Command", slots,
          filled: playing ? J.currentPositions : holders.length, holders, banned: !!jobAvailableTo(J, p),
        };
      }),
    })).filter((D) => D.posts.length),
  };
}
function stationRefusal(p: Player, title: unknown): string | null {
  const J = stationJob(title);
  if (!J) return "That job isn't open.";
  const why = jobAvailableTo(J, p);
  if (why) return `${J.title}: ${why.toLowerCase()}.`;
  if (SSticker.hasRoundStarted()) return null;
  return J.spawnPositions >= 0 && [...signed].filter(([key, s]) => key !== p.userkey && s.faction === STATION && s.post === J.title).length >= J.spawnPositions ? "Somebody has that job already." : null;
}

export function musterPacket(p: Player): MusterPacket {
  const playing = SSticker.hasRoundStarted();
  const mine = signed.get(p.userkey) ?? null;
  return {
    mine: playing ? null : mine,
    ...roundInfo(),
    station: stationBoard(p),
    calling: callingFor(p),
    callings: callingList(),
    factions: FACTION_IDS.map((id) => {
      const F = FACTIONS[id];
      const crew = crewOf(id);
      const ship = SHIP_SPECS.find((S) => S.faction === id && S.flagship)!;
      const cutter = cutterSpec(id);
      return {
        id, name: F.name, color: F.color, motto: F.motto, desc: F.desc,
        ship: { id: ship.id, name: ship.name, hull: ship.hull, desc: ship.desc, integrity: ship.integrity, shields: ship.shields, sensors: ship.sensors, quiet: ship.signature < 1 },
        cutter: { name: cutter.name, hull: cutter.hull },
        crew: crew.length,
        influence: Math.floor(standings[id].influence),
        closed: mine?.faction === id ? null : closedBecause(id, p),
        posts: POST_KINDS.map((P) => {
          const job = jobOf(id, P.id);
          const holders = playing
            ? crew.filter((x) => (x.mind ?? x.mob?.mind)?.assignedRole === F.titles[P.id]).map((x) => x.mob?.mind?.name ?? x.mob?.realName ?? x.key)
            : crew.filter((x) => signed.get(x.userkey)?.post === P.id).map((x) => x.key);
          return {
            id: P.id, title: F.titles[P.id], duty: P.duty, brief: P.brief, officer: P.officer, slots: P.slots,
            filled: playing ? (job?.currentPositions ?? 0) : holders.length, holders, banned: isJobBanned(p, F.titles[P.id]),
          };
        }),
      };
    }),
  };
}

/** Whether a post can be had now, and if not why */
export function refusal(p: Player, faction: FactionId, post: PostId): string | null {
  const job = jobOf(faction, post);
  if (!job) return "That post isn't open.";
  if (isJobBanned(p, job.title)) return `You are banned from being ${job.title}.`;
  if (signed.get(p.userkey)?.faction !== faction) {
    const why = closedBecause(faction, p);
    if (why) return why;
  }
  if (job.totalPositions < 0) return null;
  const filled = SSticker.hasRoundStarted() ? job.currentPositions : [...signed].filter(([key, s]) => key !== p.userkey && s.faction === faction && s.post === post).length;
  return filled >= job.totalPositions ? "Somebody has that post already." : null;
}

/** A click on the board. True when it was one */
export function musterAction(p: Player, action: string, payload: Record<string, unknown>): boolean {
  switch (action) {
    case "muster": {
      if (payload.faction === STATION) {
        const no = stationRefusal(p, payload.post);
        if (no) p.toChat(`<span class='warning'>${no}</span>`);
        else if (SSticker.phase === "playing") void SSticker.joinLate(p, String(payload.post));
        else if (SSticker.phase === "lobby") {
          signed.set(p.userkey, { faction: STATION, post: String(payload.post) });
          p.ready = true;
          SSticker.broadcastLobby();
        }
        return true;
      }
      const want = validPost(payload.faction, payload.post);
      if (!want) return true;
      const why = refusal(p, want.faction, want.post);
      if (why) {
        p.toChat(`<span class='warning'>${why}</span>`);
        return true;
      }
      if (SSticker.phase === "playing") {
        void SSticker.joinLate(p, FACTIONS[want.faction].titles[want.post]);
        return true;
      }
      if (SSticker.phase !== "lobby") return true;
      signed.set(p.userkey, want);
      p.ready = true;
      SSticker.broadcastLobby();
      return true;
    }
    case "muster_calling":
      chooseCalling(p, payload.job);
      SSticker.broadcastLobby();
      return true;
    case "manual":
      openManual(p);
      return true;
    case "muster_leave":
      signed.delete(p.userkey);
      p.ready = false;
      SSticker.broadcastLobby();
      return true;
  }
  return false;
}
world.events.on("playerDisconnected", (p: Player) => {
  if (SSticker.phase === "lobby") signed.delete(p.userkey);
});

/** The round starts: everyone who signed gets their post, and whoever is ready without one joins the smallest crew */
export function assignPosts(ready: Player[]): Map<Player, string> {
  const out = new Map<Player, string>();
  const count = new Map<FactionId, number>(FACTION_IDS.map((id) => [id, 0]));
  const give = (p: Player, faction: FactionId, post: PostId) => {
    const job = jobOf(faction, post);
    if (!job || !p.mind) return;
    p.mind.assignedRole = job.title;
    job.currentPositions++;
    count.set(faction, count.get(faction)! + 1);
    out.set(p, job.title);
  };
  for (const p of ready) {
    const s = signed.get(p.userkey);
    const J = s?.faction === STATION ? stationJob(s.post) : null;
    if (J && p.mind) {
      // A role that comes with a place of its own: the ticker puts them there
      if (p.mind.assignedRole) out.set(p, "");
      else {
        // The mode may have use for them that doesn't go with the job they signed for
        const fits = [J, stationJob("Assistant"), ...shuffle(jobList())].find((X): X is Job => !!X && !!stationJob(X.title) && !X.silicon && !p.mind!.restrictedRoles.includes(X.title) && (X.currentPositions < X.spawnPositions || X.spawnPositions < 0)) ?? J;
        p.mind.assignedRole = fits.title;
        fits.currentPositions++;
        out.set(p, fits.title);
      }
    } else if (s && s.faction !== STATION && !isJobBanned(p, FACTIONS[s.faction].titles[s.post as PostId])) give(p, s.faction, s.post as PostId);
  }
  for (const p of ready) {
    if (out.has(p)) continue;
    const smallest = [...FACTION_IDS].sort((a, b) => count.get(a)! - count.get(b)!)[0];
    give(p, smallest, "hand");
  }
  signed.clear();
  for (const [p, title] of out) if (!title) out.delete(p);
  return out;
}
