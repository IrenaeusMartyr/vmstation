// /datum/station_state (modules/antagonists/blob/blob_report.dm): a census of the station's floors, walls, windows,
// doors, grilles and machines. One is taken at round start and another at round end; the round-end report's
// Station Integrity is how much of the first survived in the second.
import { world } from "../engine/world";
import type { Turf } from "../engine/turf";
import { nukeState } from "./antag/nukeops";

export class StationState {
  floor = 0;
  wall = 0;
  rWall = 0;
  window = 0;
  door = 0;
  grille = 0;
  mach = 0;

  count() {
    this.floor = this.wall = this.rWall = this.window = this.door = this.grille = this.mach = 0;
    for (const level of world.levelsWithTrait("station")) {
      for (let x = 1; x <= level.width; x++) for (let y = 1; y <= level.height; y++) {
        const T = world.turfAt(x, y, level.z);
        if (T) this.countTurf(T);
      }
    }
  }

  private countTurf(T: Turf) {
    // Shuttles don't count, since they may have just left
    if ((T.area as { type?: string } | undefined)?.type?.startsWith("/area/shuttle")) return;
    if (T.isType("/turf/open/floor")) this.floor += (T as Turf & { burnt?: boolean }).burnt ? 1 : 12;
    if (T.isType("/turf/closed/wall")) this.wall += T.intact ? 2 : 1;
    if (T.isType("/turf/closed/wall/r_wall")) this.rWall += T.intact ? 2 : 1;
    for (const O of T.contents) {
      if (O.isType("/obj/structure/window")) this.window += 1;
      else if (O.isType("/obj/structure/grille")) {
        if (!(O as typeof O & { broken?: boolean }).broken) this.grille += 1;
      } else if (O.isType("/obj/machinery/door")) this.door += 1;
      else if (O.isType("/obj/machinery")) this.mach += 1;
    }
  }

  /** score(): the average, over each category, of how much of this state survives in `result` */
  score(result: StationState | null): number {
    if (!result) return 0;
    let output = 0;
    output += result.floor / Math.max(this.floor, 1);
    output += result.rWall / Math.max(this.rWall, 1);
    output += result.wall / Math.max(this.wall, 1);
    output += result.window / Math.max(this.window, 1);
    output += result.door / Math.max(this.door, 1);
    output += result.grille / Math.max(this.grille, 1);
    output += result.mach / Math.max(this.mach, 1);
    return output / 7;
  }
}

/** GLOB.start_state, counted when the round starts */
export let startState: StationState | null = null;

world.events.on("roundStart", () => {
  startState = new StationState();
  startState.count();
});

/** The round-end report's Station Integrity: PERCENT(start_state.score(end_state)), capped at 100 */
export function stationIntegrity(): number {
  if (!startState) return 100;
  const endState = new StationState();
  endState.count();
  return Math.min(Math.round(startState.score(endState) * 100 * 10) / 10, 100);
}

world.events.on("roundEndReport", (out: string[]) => {
  const destroyed = nukeState.detonated && nukeState.onStation;
  out.push(`&nbsp;&nbsp;&nbsp;&nbsp;Station Integrity: <B>${destroyed ? "<span class='redtext'>Destroyed</span>" : `${stationIntegrity()}%`}</B>`);
});
