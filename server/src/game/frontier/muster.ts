// The muster board (a departure, docs/2026-12-21-frontier.md): how a player picks a faction and a post, in place of the
// lobby's ready button and the station's job lottery. Before the round a post is signed for, first come first served,
// and everyone sees who has signed for what, so that friends can make up a crew. Once the round is on, a post is
// taken and its holder is aboard at once.
import type { MusterPacket } from "@vmstation/shared";
import { world } from "../../engine/world";
import type { Player } from "../../net/player";
import { isJobBanned } from "../jobs";
import { FACTIONS, FACTION_IDS, POST_KINDS, SHIP_SPECS, factionOfMind, standings, type FactionId, type PostId } from "./factions";
import { jobOf, validPost } from "./crew";
import { openManual } from "./manual";
import { roundInfo } from "./round";
import { SSticker } from "../ticker";

/** Who has signed for what, by userkey, before the round */
const signed = new Map<string, { faction: FactionId; post: PostId }>();
export const signedAs = (p: Player) => signed.get(p.userkey) ?? null;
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

export function musterPacket(p: Player): MusterPacket {
  const playing = SSticker.hasRoundStarted();
  const mine = signed.get(p.userkey) ?? null;
  return {
    mine: playing ? null : mine,
    ...roundInfo(),
    factions: FACTION_IDS.map((id) => {
      const F = FACTIONS[id];
      const crew = crewOf(id);
      const ship = SHIP_SPECS.find((S) => S.faction === id && S.flagship)!;
      const cutter = SHIP_SPECS.find((S) => S.faction === id && !S.flagship)!;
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
    if (s && !isJobBanned(p, FACTIONS[s.faction].titles[s.post])) give(p, s.faction, s.post);
  }
  for (const p of ready) {
    if (out.has(p)) continue;
    const smallest = [...FACTION_IDS].sort((a, b) => count.get(a)! - count.get(b)!)[0];
    give(p, smallest, "hand");
  }
  signed.clear();
  return out;
}
