// What goes wrong on the old station (a departure, docs/2026-12-21-frontier.md). The station's crew get the station game's
// rounds: when enough of them have signed on, one of the original's game modes is picked for them in secret, and its
// antagonists come from among them and nobody else. The round's mode is that mode, so everything of it works as it
// always has, with the frontier's clock, ending and report laid over it. Its events happen while anybody is there.
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";
import { pickMode, pickWeighted, runnableModes, type GameMode } from "../gamemodes/game_mode";
import { isStationLevel } from "../levels";
import { factionOfMind, factionOfMob } from "./factions";
import { signedFor } from "./muster";
import { FrontierMode } from "./round";

const works = (p: Player) => !!p.mind && signedFor(p) !== null;

/** The round's mode: the frontier alone, or with whatever has been picked for the station's crew under it */
export function chooseRound(ready: Player[], choice: string): GameMode {
  const F = new FrontierMode();
  const theirs = ready.filter(works);
  if (!theirs.length) return F;
  // They hold the jobs they signed for while the candidates are looked over, so nobody is picked who couldn't be
  const titles: Record<string, number> = {};
  for (const p of theirs) {
    const title = signedFor(p)!;
    p.mind!.assignedRole = title;
    titles[title] = (titles[title] ?? 0) + 1;
  }
  const staffed = (M: GameMode) => !M.requiredJobs.length || M.requiredJobs.some((need) => Object.entries(need).every(([job, n]) => (titles[job] ?? 0) >= n));
  let M: GameMode | null = null;
  if (choice !== "secret" && choice !== "random") {
    M = pickMode(choice);
    if (M instanceof FrontierMode || !M.canStart(theirs) || !staffed(M)) M = null;
  } else {
    const can = runnableModes(theirs).filter(([X]) => !(X instanceof FrontierMode) && staffed(X));
    if (can.length) M = pickWeighted(can);
  }
  M ??= pickMode("extended");
  M.canStart(theirs);
  for (const p of theirs) p.mind!.assignedRole = null;
  if (!M.preSetup()) {
    log(LogCategory.Game, `the station's ${M.name} failed pre_setup (${M.setupError}): it has a quiet day`);
    M.qdel();
    for (const p of theirs) Object.assign(p.mind!, { assignedRole: null, specialRole: null, restrictedRoles: [] });
    M = pickMode("extended");
    M.canStart(theirs);
    M.preSetup();
  }
  log(LogCategory.Game, `the station's crew of ${theirs.length} are in for ${M.name}`);
  return laidOver(M, F);
}

/** A station's mode, ending and reporting as the frontier does and touching nobody who came by ship */
function laidOver(M: GameMode, F: FrontierMode): GameMode {
  const own = { postSetup: M.postSetup.bind(M), process: M.process.bind(M), specialReport: M.specialReport.bind(M), makeAntagChance: M.makeAntagChance.bind(M) };
  M.preSetup = () => true;
  M.requiredJobs = [];
  M.announce = () => F.announce();
  M.postSetup = (...args) => {
    F.postSetup();
    return own.postSetup(...args);
  };
  M.process = () => {
    F.process();
    own.process();
  };
  M.checkFinished = (force) => F.checkFinished(force);
  M.specialReport = () => F.specialReport() + own.specialReport();
  M.setRoundResult = () => F.setRoundResult();
  M.makeAntagChance = (h) => {
    if (!factionOfMob(h)) own.makeAntagChance(h);
  };
  return M;
}

/** Whoever is living on the old station now, whoever's they are: its events are for them */
export const onStation = () => [...world.players].filter((p) => p.connected && p.mob && !p.inLobby && !p.mob.isType("/mob/dead") && !p.mob.stat && isStationLevel(p.mob.z));
/** The station's announcements reach its own crew wherever they are, the dead, and any visitor standing in it */
export const hearsStation = (p: Player) => !p.mob || p.mob.isType("/mob/dead") || isStationLevel(p.mob.z) || !factionOfMind(p.mind ?? p.mob.mind);
