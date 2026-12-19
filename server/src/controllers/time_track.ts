// SStime_track (controllers/subsystem/time_track.dm): every minute, how far the game's time has fallen behind real
// time (time dilation), averaged fast, normal and slow, into the blackbox
import { world } from "../engine/world";
import { TICK_LAG } from "../engine/datum";
import { Master, Subsystem } from "./master";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { sqlTime } from "../database/db";

/** MC_AVERAGE_FAST(), MC_AVERAGE() and MC_AVERAGE_SLOW() */
const mcAverageFast = (average: number, current: number) => 0.7 * average + 0.3 * current;
const mcAverage = (average: number, current: number) => 0.8 * average + 0.2 * current;
const mcAverageSlow = (average: number, current: number) => 0.9 * average + 0.1 * current;

class TimeTrackSubsystem extends Subsystem {
  /** The Status tab's line: the current time dilation and its fast, normal and slow averages, in whole percent */
  dilationText() {
    const r = (n: number) => Math.round(n);
    return `${r(this.timeDilationCurrent)}% AVG:(${r(this.timeDilationAvgFast)}%, ${r(this.timeDilationAvg)}%, ${r(this.timeDilationAvgSlow)}%)`;
  }

  override name = "Time Tracking";
  override wait = 600;
  private timeDilationCurrent = 0;
  private timeDilationAvgFast = 0;
  private timeDilationAvg = 0;
  private timeDilationAvgSlow = 0;
  private firstRun = true;
  private lastTickRealtime = 0;
  private lastTickByondTime = 0;
  private lastTickTickcount = 0;

  override fire() {
    // REALTIMEOFDAY, in deciseconds
    const currentRealtime = Date.now() / 100;
    const currentByondtime = world.time;
    const currentTickcount = world.time / TICK_LAG;
    if (!this.firstRun) {
      const tickDrift = Math.max(0, (currentRealtime - this.lastTickRealtime - (currentByondtime - this.lastTickByondTime)) / TICK_LAG);
      this.timeDilationCurrent = (tickDrift / (currentTickcount - this.lastTickTickcount)) * 100;
      this.timeDilationAvgFast = mcAverageFast(this.timeDilationAvgFast, this.timeDilationCurrent);
      this.timeDilationAvg = mcAverage(this.timeDilationAvg, this.timeDilationAvgFast);
      this.timeDilationAvgSlow = mcAverageSlow(this.timeDilationAvgSlow, this.timeDilationAvg);
    } else this.firstRun = false;
    this.lastTickRealtime = currentRealtime;
    this.lastTickByondTime = currentByondtime;
    this.lastTickTickcount = currentTickcount;
    SSblackbox.recordFeedback(FeedbackType.Associative, "time_dilation_current", 1, {
      [sqlTime(new Date())]: { current: String(this.timeDilationCurrent), avg_fast: String(this.timeDilationAvgFast), avg: String(this.timeDilationAvg), avg_slow: String(this.timeDilationAvgSlow) },
    });
  }
}

export const SStime_track = Master.add(new TimeTrackSubsystem());
