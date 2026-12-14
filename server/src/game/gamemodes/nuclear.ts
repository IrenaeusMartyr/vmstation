// The nuclear emergency modes, ported from gamemodes/nuclear/nuclear.dm and gamemodes/clown_ops/clown_ops.dm: a
// Syndicate strike team comes for the station's authentication disk, to arm their nuke with it.
import type { Mind } from "../mind";
import { world } from "../../engine/world";
import { ClownOperative, ClownOperativeLeader, Nuke, NukeOp, NukeOpLeader, NukeResult, OperativeRole, nuclearRound, nukeopStart, type NuclearTeam } from "../antag/nukeops";
import { BananiumBomb } from "../antag/clownops";
import { SpecialRole } from "../antag/roles";
import { log, LogCategory } from "../../log";
import { pickNTake } from "../util";
import { GameMode, NewsReport, registerGameMode, type RoundResult } from "./game_mode";

/** One operative for every this many players */
const PLAYERS_PER_OPERATIVE = 10;

/** /datum/game_mode/nuclear */
export class NuclearMode extends GameMode {
  readonly name: string = "nuclear emergency";
  override type = "/datum/game_mode/nuclear";
  readonly configTag: string = "nuclear";
  override reportType = "nuclear";
  override falseReportWeight = 10;
  // 30 players - 3 players to be the nuke ops = 27 players remaining
  override requiredPlayers = 30;
  override requiredEnemies = 2;
  override recommendedEnemies = 5;
  override antagFlag = SpecialRole.Operative;
  override enemyMinimumAge = 14;
  override announceSpan = "danger";
  override announceText = "Syndicate forces are approaching the station in an attempt to destroy it!\n<span class='danger'>Operatives</span>: Secure the nuclear authentication disk and use your nuke to destroy the station.\n<span class='notice'>Crew</span>: Defend the nuclear authentication disk and ensure that it leaves with you on the emergency shuttle.";

  private static readonly AGENTS_POSSIBLE = 5;
  /** Call 3714-PRAY right now and order more nukes! Limited offer! */
  private nukesLeft = 1;
  protected readonly preNukeops: Mind[] = [];
  private nukeTeam: NuclearTeam | null = null;

  protected createOperative(): NukeOp {
    return new NukeOp();
  }

  protected createLeader(): NukeOpLeader {
    return new NukeOpLeader();
  }

  override preSetup(): boolean {
    const nAgents = Math.min(Math.floor(this.numPlayers() / PLAYERS_PER_OPERATIVE), this.antagCandidates.length, NuclearMode.AGENTS_POSSIBLE);
    if (nAgents < this.requiredEnemies) {
      this.setupError = "Not enough nuke op candidates";
      return false;
    }
    let starts: ReturnType<typeof nukeopStart> = [];
    for (let i = 0; i < nAgents; i++) {
      const newOp = pickNTake(this.antagCandidates);
      if (!newOp) break;
      this.preNukeops.push(newOp);
      newOp.assignedRole = OperativeRole.Nuclear;
      newOp.specialRole = OperativeRole.Nuclear;
      log(LogCategory.Game, `${newOp.userkey} has been selected as a nuclear operative`);
      // Operatives have no job: they wait at the base until their datum sends them to their spawn
      if (!starts.length) starts = nukeopStart();
      const start = pickNTake(starts);
      if (start) this.preassignedSpawns.set(newOp, start);
    }
    return true;
  }

  override postSetup(): boolean {
    const [leaderMind, ...operatives] = this.preNukeops;
    const leader = leaderMind?.addAntagDatum(this.createLeader());
    this.nukeTeam = leader?.nukeTeam ?? null;
    nuclearRound.team = this.nukeTeam;
    for (const nukeMind of operatives) nukeMind.addAntagDatum(this.createOperative(), this.nukeTeam);
    return super.postSetup();
  }

  override onNukeExplosion(offStation: number): void {
    super.onNukeExplosion(offStation);
    this.nukesLeft--;
  }

  override checkWin(): boolean {
    if (this.nukesLeft === 0) return true;
    return super.checkWin();
  }

  override checkFinished(forceEnding = false): boolean {
    // Keep the round going if the ops are dead but the bomb is ticking
    if (this.nukeTeam?.operativesDead()) {
      for (const N of world.instancesOf(Nuke)) if (N.properBomb && (N.timing || N.exploding)) return false;
    }
    return super.checkFinished(forceEnding);
  }

  override setRoundResult(): RoundResult {
    const result = super.setRoundResult();
    const [modeResult, newsReport] = NUCLEAR_RESULTS.get(this.nukeTeam?.getResult() ?? null) ?? ["halfwin - interrupted", NewsReport.OperativeSkirmish];
    result.modeResult = modeResult;
    result.newsReport = newsReport;
    return result;
  }

  override generateReport(): string {
    return "One of Central Command's trading routes was recently disrupted by a raid carried out by the Gorlex Marauders. They seemed to only be after one ship - a highly-sensitive transport containing a nuclear fission explosive, although it is useless without the proper code and authorization disk. While the code was likely found in minutes, the only disk that can activate this explosive is on your station. Ensure that it is protected at all times, and remain alert for possible intruders.";
  }
}

/** The mode result and news report each outcome of the nuclear round ends with */
const NUCLEAR_RESULTS: ReadonlyMap<NukeResult | null, readonly [string, NewsReport]> = new Map([
  [NukeResult.Fluke, ["loss - syndicate nuked - disk secured", NewsReport.NukeSyndicateBase]],
  [NukeResult.NukeWin, ["win - syndicate nuke", NewsReport.StationNuked]],
  [NukeResult.NoSurvivors, ["halfwin - syndicate nuke - did not evacuate in time", NewsReport.StationNuked]],
  [NukeResult.WrongStation, ["halfwin - blew wrong station", NewsReport.NukeMiss]],
  [NukeResult.WrongStationDead, ["halfwin - blew wrong station - did not evacuate in time", NewsReport.NukeMiss]],
  [NukeResult.CrewWinSyndiesDead, ["loss - evacuation - disk secured - syndi team dead", NewsReport.OperativesKilled]],
  [NukeResult.CrewWin, ["loss - evacuation - disk secured", NewsReport.OperativesKilled]],
  [NukeResult.DiskLost, ["halfwin - evacuation - disk not secured", NewsReport.OperativeSkirmish]],
  [NukeResult.DiskStolen, ["halfwin - detonation averted", NewsReport.OperativeSkirmish]],
] as const);

/** /datum/game_mode/nuclear/clown_ops: the same, with clowns and a bananium bomb */
export class ClownOpsMode extends NuclearMode {
  override readonly name = "clown ops";
  override type = "/datum/game_mode/nuclear/clown_ops";
  override readonly configTag = "clownops";
  override announceSpan = "danger";
  override announceText = "Clown empire forces are approaching the station in an attempt to HONK it!\n<span class='danger'>Operatives</span>: Secure the nuclear authentication disk and use your bananium fission explosive to HONK the station.\n<span class='notice'>Crew</span>: Defend the nuclear authentication disk and ensure that it leaves with you on the emergency shuttle.";

  protected override createOperative(): NukeOp {
    return new ClownOperative();
  }

  protected override createLeader(): NukeOpLeader {
    return new ClownOperativeLeader();
  }

  override preSetup(): boolean {
    if (!super.preSetup()) return false;
    for (const S of [...world.instancesOf(Nuke)]) {
      if (!S.isType("/obj/machinery/nuclearbomb/syndicate") || S instanceof BananiumBomb) continue;
      const T = S.getTurf();
      if (!T) continue;
      S.qdel();
      world.spawn("/obj/machinery/nuclearbomb/syndicate/bananium", T);
    }
    for (const op of this.preNukeops) {
      op.assignedRole = OperativeRole.Clown;
      op.specialRole = OperativeRole.Clown;
    }
    return true;
  }
}

registerGameMode(NuclearMode);
registerGameMode(ClownOpsMode);
